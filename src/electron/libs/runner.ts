import { getSessionProjectSources } from './session-store';
import { createClaudeGoalController, nextClaudeGoalSend, releaseClaudeGoalController, rejectClaudeGoalSet } from './claude-goal-manager';
import { createPromptHandBack, isGoalSetPrompt } from './claude-prompt-handback';
import { isWithinProjectPath } from './project-paths';
import { createSessionSdkMcpServer, SESSION_MCP_SERVER_NAME } from './session-mcp';
import { isStartWorkflowToolName } from '../../shared/workflow';
import { isShowWidgetToolName, isWidgetGuideToolName } from '../../shared/widget';
import { isReportStatusToolName } from '../../shared/turn-report';
import { markNarrationBlocks } from '../../shared/narration-block';
import { designToolNameOf } from '../../shared/design-tools';
import { isPageReadTool, isPageWriteTool, pageWriteScope } from '../../shared/pages';
import { getPageStore } from './pages';
import { pageWriteTarget } from './pages/tools';
import { isGrantedCommentWrite } from './pages/focus';
import { isMainBotToolName, MAIN_BOT_INSTRUCTIONS } from '../../shared/main-bot';
import { isMainBotSession } from './main-bot/tools';
import { WidgetDraftTracker, trackMessagesStreamEvent } from './widget-draft';
import { toClaudeContentBlocks } from './claude-message-content';
import type {
  McpServerConfig as SDKMcpServerConfig,
  PermissionMode as ClaudeSdkPermissionMode,
  Query as ClaudeQuery,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import { createClaudePermissionSwitcher } from './claude-permission-switch';
import { readFile } from 'fs/promises';
import * as path from 'path';
import { v4 as uuidv4 } from 'uuid';
import type { Base64ImageSource, ContentBlockParam } from '@anthropic-ai/sdk/resources/messages';
import type { RunnerOptions, RunnerHandle, StreamMessage, PermissionResult, Attachment } from '../types';
import type {
  ClaudeAccessMode,
  ClaudeExecutionMode,
  ClaudeModelUsage,
  ClaudeReasoningEffort,
} from '../../shared/types';
import { getClaudeEnv, getMcpServers, sanitizeOfficialClaudeEnv } from './claude-settings';
import {
  reconcileClaudeDisplayModel,
  toClaudeCodeRuntimeModel,
} from './claude-model-selection';
import { getRequiredClaudeCodeRuntime } from './claude-runtime';
import { createPromptCancellation } from './claude-prompt-cancellation';
import { ClaudeTurnOriginTracker } from './claude-turn-origin';
import { ClaudePromptLifecycle } from './claude-prompt-lifecycle';
import { captureGitTreeSnapshot, diffGitTreeSnapshots } from './git-turn-snapshot';
import { createAgentWorktreeTurns } from './agent-worktrees';
import { createAegisMemoryMcpServer, buildMemoryContext, MEMORY_SYSTEM_PROMPT } from './memory-mcp';
import { isDelegateExecutionSession } from './delegate-service';
import { isFollowUpSession } from './follow-up/registry';
import { isStartSessionToolName } from '../../shared/follow-up';
import { BROWSER_USE_SERVER_NAME, createBrowserUseMcpServer } from './browser-use-mcp';
import { setBrowserUseSessionFullAccess } from './browser-use-consent';
import { AEGIS_COMPUTER_USE_SERVER_NAME } from '../../shared/computer-use';
import { createComputerUseSessionEntry, releaseComputerUseSessionEntry } from './computer-use/provider-mcp';
import type { ComputerUseMcpDescriptor } from './computer-use/mcp-bridge';
import { isBrowserUseEnabled } from './browser-use-permissions';
import { browserManager } from '../browserManager';
import { ClaudeBackgroundTasks, type BackgroundTaskEvent } from './claude-background-tasks';
import { readBackgroundOutputTail } from './background-task-output-file';
import { READ_ONLY_COMMAND_REFUSAL, readOnlyCommandRefusal } from '../../shared/read-only-commands';
import { shouldExtractMemory, hasMemoryWritesInTurn, extractMemories } from './memory-extractor';
import {
  AEGIS_BLOCKED_BROWSER_OPEN_MESSAGE,
  shouldBlockSystemBrowserPreviewOpen,
} from './browser-preview-policy';

type ClaudeSettingSource = 'user' | 'project' | 'local';
const OFFICIAL_CLAUDE_SETTING_SOURCES: ClaudeSettingSource[] = ['user', 'project', 'local'];
const ENABLE_AEGIS_MEMORY_FOR_NATIVE_PROVIDERS = false;

// Persistent store for memory extraction messages (survives across runClaude calls)
const _memoryMessageStore = new Map<string, Array<{ role: string; content: string }>>();

// MCP 服务器状态
interface McpServerStatus {
  name: string;
  status: 'connected' | 'failed' | 'pending';
  error?: string;
  tool?: 'claude' | 'codex' | 'opencode' | 'kimi' | 'grok' | 'pi' | 'bubble';
}

// SDK 消息类型定义
interface SDKMessage {
  type: string;
  subtype?: string;
  uuid?: string;
  session_id?: string;
  message?: {
    content: ContentBlock[] | string;
  };
  duration_ms?: number;
  total_cost_usd?: number;
  usage?: {
    input_tokens: number;
    output_tokens: number;
    cache_creation_input_tokens?: number | null;
    cache_read_input_tokens?: number | null;
  };
  modelUsage?: Record<string, {
    inputTokens?: number;
    outputTokens?: number;
    cacheReadInputTokens?: number;
    cacheCreationInputTokens?: number;
    costUSD?: number;
    contextWindow?: number;
    maxOutputTokens?: number;
    webSearchRequests?: number;
  }>;
  cwd?: string;
  model?: string;
  permissionMode?: string;
  tools?: string[];
  slash_commands?: string[];
  skills?: string[];
  mcp_servers?: McpServerStatus[];
  compact_metadata?: {
    trigger?: 'manual' | 'auto';
    pre_tokens?: number;
    post_tokens?: number;
  };
  attempt?: number;
  max_retries?: number;
  retry_delay_ms?: number;
  error_status?: number | null;
  result?: string;
  event?: {
    type?: string;
    index?: number;
    delta?: {
      type?: string;
      text?: string;
      thinking?: string;
      signature?: string;
    };
  };
}

interface ContentBlock {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  input?: unknown;
  thinking?: string;
  signature?: string;
  durationMs?: number;
}

type StreamEventType =
  | 'content_block_start'
  | 'content_block_delta'
  | 'content_block_stop';

const DEFAULT_CLAUDE_REASONING_EFFORT: ClaudeReasoningEffort = 'high';
type ClaudeAgentSdkModule = typeof import('@anthropic-ai/claude-agent-sdk');

const CLAUDE_PERMISSIONED_TOOLS = new Set([
  'Bash',
  'Write',
  'Edit',
  'MultiEdit',
  'NotebookEdit',
  'Delete',
]);
const CLAUDE_EDIT_TOOLS = new Set([
  'Write',
  'Edit',
  'MultiEdit',
  'NotebookEdit',
]);
const CLAUDE_FILE_TOOLS = new Set([
  'Write',
  'Edit',
  'MultiEdit',
  'NotebookEdit',
  'Read',
]);

function shouldPromptForClaudeTool(
  toolName: string,
  permissionMode: ClaudeSdkPermissionMode
): boolean {
  // A page write is an edit: asked about by default, not once edits are accepted.
  if (isPageWriteTool(toolName)) {
    return permissionMode === 'default';
  }
  if (!CLAUDE_PERMISSIONED_TOOLS.has(toolName)) {
    return false;
  }
  if (permissionMode === 'default') {
    return true;
  }
  if (permissionMode === 'acceptEdits') {
    return !CLAUDE_EDIT_TOOLS.has(toolName);
  }
  return false;
}

function shouldDenyClaudeToolWithoutPrompt(
  toolName: string,
  permissionMode: ClaudeSdkPermissionMode
): boolean {
  return permissionMode === 'dontAsk' && (CLAUDE_PERMISSIONED_TOOLS.has(toolName) || isPageWriteTool(toolName));
}

function buildClaudeToolApprovalKey(toolName: string, input: Record<string, unknown>): string {
  const command = typeof input.command === 'string' ? input.command : '';
  const filePath = typeof input.file_path === 'string' ? input.file_path : '';
  return `${toolName}:${command || filePath || '*'}`;
}

/** What Claude Code says about an ask (CanUseTool options): its own prompt text and guards. */
type ClaudeAskHints = {
  title?: string;
  description?: string;
  /** Open on the decline option; no one-key approval. */
  defaultToNo?: boolean;
  /** Offer no persistent "always allow": the rule would grant more than this ask. */
  suppressAlwaysAllowRule?: boolean;
};

function buildClaudeToolApprovalInput(
  toolName: string,
  input: Record<string, unknown>,
  cwd?: string | null,
  hints: ClaudeAskHints = {}
): Record<string, unknown> {
  const command = typeof input.command === 'string' ? input.command : null;
  const filePath = typeof input.file_path === 'string' ? input.file_path : null;
  const approvalKind = toolName === 'Bash'
    ? 'command'
    : filePath
      ? 'file-change'
      : 'tool';
  return {
    kind: 'codex-approval',
    approvalKind,
    method: 'claude.canUseTool',
    question: hints.title?.trim() || (command
      ? `Allow Claude to run this command?`
      : filePath
        ? `Allow Claude to use ${toolName} on this file?`
        : `Allow Claude to use ${toolName}?`),
    title: `Claude ${toolName} approval`,
    toolName,
    command,
    cwd: cwd || null,
    filePath,
    ...(hints.description?.trim() ? { permissionSummary: [hints.description.trim()] } : {}),
    canAllowForSession: !hints.suppressAlwaysAllowRule,
    // Matches buildClaudeToolApprovalKey: the remembered approval is keyed
    // on this command (or file), held by this task's runner.
    rememberScope: command
      ? 'Only this exact command, in this task'
      : filePath
        ? `Only ${toolName} on this file, in this task`
        : pageWriteScope(toolName) ?? `Every ${toolName} call, in this task`,
    // Claude reads a deny's message as the tool result.
    acceptsDeclineMessage: true,
    ...(hints.defaultToNo ? { defaultToNo: true } : {}),
  };
}

let _claudeAgentSdkPromise: Promise<ClaudeAgentSdkModule> | null = null;

async function loadClaudeAgentSdk(): Promise<ClaudeAgentSdkModule> {
  if (!_claudeAgentSdkPromise) {
    const dynamicImport = new Function(
      'specifier',
      'return import(specifier);'
    ) as (specifier: string) => Promise<ClaudeAgentSdkModule>;
    _claudeAgentSdkPromise = dynamicImport('@anthropic-ai/claude-agent-sdk');
  }
  return _claudeAgentSdkPromise;
}

/**
 * Claude Code tells SDK sessions "This session is non-interactive" when an MCP
 * server still needs OAuth (it means the browser sign-in can't run here), and
 * agents then stop asking the user anything. An Aegis chat is interactive.
 */
const AEGIS_INTERACTIVE_NOTE =
  'This is an Aegis chat, and it is interactive: the user reads your replies, and questions you ask with AskUserQuestion reach them as a card they answer. Only an MCP server\'s OAuth sign-in cannot run here; that never means you cannot ask the user.';

/**
 * Warm the Claude Agent SDK module at app startup so the first session does
 * not pay the dynamic-import cost on its first message. Fire-and-forget; a
 * failure here is non-fatal (runClaude will retry the import and surface the
 * real error on use).
 */
export function preloadClaudeAgentSdk(): void {
  void loadClaudeAgentSdk().catch(() => {
    _claudeAgentSdkPromise = null;
  });
}

function resolveExplicitMaxThinkingTokens(): number | null {
  const raw = process.env.CLAUDE_CODE_MAX_THINKING_TOKENS;
  if (!raw) {
    return null;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return null;
  }
  return Math.floor(parsed);
}

function normalizeClaudeReasoningEffort(
  value?: string | null
): ClaudeReasoningEffort {
  switch ((value || '').trim().toLowerCase()) {
    case 'low':
    case 'medium':
    case 'high':
    case 'xhigh':
    case 'max':
      return value!.trim().toLowerCase() as ClaudeReasoningEffort;
    default:
      return DEFAULT_CLAUDE_REASONING_EFFORT;
  }
}

function buildClaudeThinkingOptions(params: {
  effort?: ClaudeReasoningEffort;
}): {
  queryOptions: {
    thinking?: { type: 'adaptive' | 'enabled'; budgetTokens?: number; display?: 'summarized' };
    effort?: ClaudeReasoningEffort;
  };
} {
  const explicitMaxThinkingTokens = resolveExplicitMaxThinkingTokens();
  if (explicitMaxThinkingTokens) {
    return {
      queryOptions: {
        thinking: {
          type: 'enabled',
          budgetTokens: explicitMaxThinkingTokens,
          display: 'summarized',
        },
      },
    };
  }

  return {
    queryOptions: {
      thinking: { type: 'adaptive', display: 'summarized' },
      effort: normalizeClaudeReasoningEffort(params.effort),
    },
  };
}

function normalizeToolFilePath(cwd: string, filePath: string): { resolved: string; isWithin: boolean } | null {
  const raw = filePath.trim();
  if (!raw) {
    return null;
  }

  let expanded = raw;
  if (raw.startsWith('~/')) {
    const home = process.env.HOME;
    if (home) {
      expanded = path.join(home, raw.slice(2));
    }
  }

  const resolvedPath = path.isAbsolute(expanded) ? path.normalize(expanded) : path.resolve(cwd, expanded);
  const resolvedCwd = path.resolve(cwd);
  const isWithin =
    resolvedPath === resolvedCwd || resolvedPath.startsWith(`${resolvedCwd}${path.sep}`);

  return { resolved: resolvedPath, isWithin };
}

function isStreamEventType(value: string): value is StreamEventType {
  return (
    value === 'content_block_start' ||
    value === 'content_block_delta' ||
    value === 'content_block_stop'
  );
}

function normalizeModelUsage(
  modelUsage?: SDKMessage['modelUsage']
): Record<string, ClaudeModelUsage> | undefined {
  if (!modelUsage) {
    return undefined;
  }

  const entries = Object.entries(modelUsage);
  if (entries.length === 0) {
    return undefined;
  }

  return Object.fromEntries(
    entries.map(([model, usage]) => [
      model,
      {
        inputTokens: usage.inputTokens || 0,
        outputTokens: usage.outputTokens || 0,
        cacheReadInputTokens: usage.cacheReadInputTokens || 0,
        cacheCreationInputTokens: usage.cacheCreationInputTokens || 0,
        costUSD: usage.costUSD || 0,
        contextWindow: usage.contextWindow || 0,
        maxOutputTokens: usage.maxOutputTokens || 0,
        webSearchRequests: usage.webSearchRequests || 0,
      },
    ])
  );
}

class AsyncMessageQueue<T> implements AsyncIterable<T> {
  private readonly queue: T[] = [];
  private readonly resolvers: Array<(result: IteratorResult<T>) => void> = [];
  private closed = false;

  push(value: T): void {
    if (this.closed) {
      return;
    }

    const resolver = this.resolvers.shift();
    if (resolver) {
      resolver({ value, done: false });
      return;
    }

    this.queue.push(value);
  }

  close(): void {
    if (this.closed) {
      return;
    }

    this.closed = true;
    while (this.resolvers.length > 0) {
      const resolver = this.resolvers.shift();
      if (resolver) {
        resolver({ value: undefined as unknown as T, done: true });
      }
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: () => {
        if (this.queue.length > 0) {
          const value = this.queue.shift() as T;
          return Promise.resolve({ value, done: false });
        }

        if (this.closed) {
          return Promise.resolve({ value: undefined as unknown as T, done: true });
        }

        return new Promise<IteratorResult<T>>((resolve) => {
          this.resolvers.push(resolve);
        });
      },
    };
  }
}

async function buildUserMessage(
  prompt: string,
  sessionId: string,
  attachments?: Attachment[]
): Promise<SDKUserMessage> {
  const allAttachments = attachments?.filter((a) => a && a.path) || [];
  const textLines = prompt ? [prompt] : [];
  if (allAttachments.length > 0) {
    if (textLines.length > 0) {
      textLines.push('');
    }
    textLines.push('Attachments:', ...allAttachments.map((a) => `- ${a.name}: ${a.path}`));
  }

  const content: ContentBlockParam[] = [
    {
      type: 'text',
      text: textLines.join('\n'),
    },
  ];

  const imageAttachments = allAttachments.filter((a) => a.kind === 'image');
  for (const image of imageAttachments) {
    try {
      const buffer = await readFile(image.path);
      const mediaType: Base64ImageSource['media_type'] =
        image.mimeType === 'image/jpeg' ? 'image/jpeg' : 'image/png';
      content.push({
        type: 'image',
        source: {
          type: 'base64',
          media_type: mediaType,
          data: buffer.toString('base64'),
        },
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      console.error('Failed to read image attachment:', image.path, reason);
      throw new Error(`Failed to prepare image attachment "${image.name}": ${reason}`);
    }
  }

  return {
    type: 'user',
    // Mint the message uuid host-side: the CLI adopts it as the transcript id,
    // which is the anchor /rewind (Query.rewindFiles + history truncation)
    // needs. Streaming-input prompts are never echoed back by the SDK, so
    // without this the host would have no way to reference the message.
    uuid: uuidv4() as SDKUserMessage['uuid'],
    session_id: sessionId,
    parent_tool_use_id: null,
    message: { role: 'user', content },
  };
}

// 运行 Claude Agent
/** Built-in tools a read-only workflow member may use (reviewer, advisor, planner). */
const WORKFLOW_READ_ONLY_TOOLS = ['Read', 'Glob', 'Grep'];
/**
 * Built-in tools a workflow implementer may use. An allowlist on purpose: the
 * SDK keeps adding tools that spawn or defer work (Agent, Workflow, Monitor,
 * CronCreate, ScheduleWakeup, RemoteTrigger, REPL, …) and a denylist would
 * silently let each new one through.
 */
// Claude Code's task list tools: TodoWrite on older CLIs, TaskCreate / Get /
// Update / List since. Opus 4.8, Sonnet 5, Fable 5 and newer leave them out
// of the default tools, so sessions name them to keep the todo progress card.
const CLAUDE_TASK_LIST_TOOLS = ['TodoWrite', 'TaskCreate', 'TaskGet', 'TaskUpdate', 'TaskList'];
const WORKFLOW_IMPLEMENTER_TOOLS = ['Read', 'Glob', 'Grep', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'Bash', ...CLAUDE_TASK_LIST_TOOLS];

/** The built-in tools a session held to a workflow policy gets. */
function workflowPolicyTools(policy: import('../../shared/workflow').WorkflowSessionPolicy): string[] {
  if (!policy.readOnly) return WORKFLOW_IMPLEMENTER_TOOLS;
  // A run that may look around also gets the shell, held to commands that only read (workflowToolDenial).
  return policy.readCommands ? [...WORKFLOW_READ_ONLY_TOOLS, 'Bash'] : WORKFLOW_READ_ONLY_TOOLS;
}

function workflowToolDenial(
  policy: import('../../shared/workflow').WorkflowSessionPolicy,
  toolName: string,
  toolInput: unknown
): string | null {
  const allowed = workflowPolicyTools(policy);
  if (!allowed.includes(toolName)) {
    return policy.readCommands
      ? `${toolName} is not available to a run that can only read. Say what should be done as a next step instead.`
      : `${toolName} is not available to a workflow ${policy.role}. Report what you need in your result instead.`;
  }
  const input = (toolInput ?? {}) as Record<string, unknown>;
  if (policy.readOnly && policy.readCommands && toolName === 'Bash') {
    const refusal = readOnlyCommandRefusal(input.command);
    if (refusal) return `${READ_ONLY_COMMAND_REFUSAL} (${refusal})`;
  }
  if (input.run_in_background === true) {
    return 'Background execution is disabled in workflows: run the command in the foreground so it finishes within this turn.';
  }
  return null;
}

export function runClaude(options: RunnerOptions): RunnerHandle {
  const {
    prompt,
    attachments,
    session,
    resumeSessionId,
    model,
    betas,
    claudeAccessMode,
    claudeExecutionMode,
    claudeReasoningEffort,
    onMessage,
    onSelfStartedTurn,
    onPromptsWithdrawn,
    onPromptStarted,
    claudePromptId: initialPromptId,
    onPermissionRequest,
    onClaudeExecutionModeChange,
    onError,
    workflowPolicy,
  } = options;

  const abortController = new AbortController();
  const goalController = createClaudeGoalController(session.id, Boolean(resumeSessionId));
  const inputQueue = new AsyncMessageQueue<SDKUserMessage>();
  let currentSessionId = resumeSessionId || '';
  let enqueueChain: Promise<void> = Promise.resolve();
  let currentModel = typeof model === 'string' && model.trim().length > 0 ? model.trim() : undefined;
  let currentRuntimeModel = toClaudeCodeRuntimeModel(currentModel, betas);
  let activeQuery: ClaudeQuery | null = null;
  // The prompts this runner sent for the host, frame by frame (hidden goal
  // control sends are not among them): which a turn took, which still wait
  // queued, which Stop withdrew (claude-prompt-lifecycle).
  const promptLifecycle = new ClaudePromptLifecycle();
  // Which of them set a goal, by send number: withdrawing one must end the
  // goal start that is waiting for it (and no later one).
  const goalPromptUuids = new Map<string, number>();
  // The next interrupt issued is the Stop's (this Stop number): its receipt
  // says which stopped prompts it could not reach (the /goal controller may
  // issue it for us).
  let stopInterruptGeneration: number | null = null;
  // Host echoes waiting for the CLI to take their prompt.
  const pendingEchoes = new Map<string, StreamMessage>();
  const backgroundTasks = new ClaudeBackgroundTasks();
  const emitBackgroundTaskEvent = (event: BackgroundTaskEvent) => {
    onMessage(
      event.kind === 'tasks'
        ? { type: 'system', subtype: 'background_tasks', uuid: uuidv4(), session_id: currentSessionId, tasks: event.tasks }
        : { type: 'system', subtype: 'background_task_ended', uuid: uuidv4(), session_id: currentSessionId, outcome: event.outcome }
    );
  };
  const sessionApprovedExternalAccess = new Set<string>();
  const sessionApprovedToolAccess = new Set<string>();
  // Permission mode: switches are serialized (the composer's picker and
  // ExitPlanMode share the queue), the newest request wins, and the host
  // hears only the mode that finally landed (claude-permission-switch).
  const permission = createClaudePermissionSwitcher({
    accessMode: claudeAccessMode,
    executionMode: claudeExecutionMode,
    readOnly: workflowPolicy?.readOnly,
    apply: async (nextMode) => {
      if (activeQuery) {
        await activeQuery.setPermissionMode(nextMode);
      }
    },
    onChanged: (nextExecutionMode, nextAccessMode) => {
      // Full Access toggles silent browser-use navigation too.
      setBrowserUseSessionFullAccess(session.id, permission.mode === 'bypassPermissions');
      onClaudeExecutionModeChange?.(nextExecutionMode, nextAccessMode);
    },
  });

  // Prompt sequencing for stop cancellation: preparing a prompt is async
  // (image attachments are read from disk), so the user can press stop while
  // a send is still ahead of the input queue. cancelPendingPrompts() marks
  // every enqueue issued so far as cancelled; the enqueue re-checks the mark
  // after each await so a cancelled prompt is never pushed to the CLI, and
  // every long step (attachment prep AND the setModel round-trip) races
  // against cancellation so the serial chain settles immediately — a
  // follow-up send must never wait on the very work the user just stopped,
  // and after a zero-turn stop the warm runner has no fallback armed to
  // reclaim a chain wedged on an abandoned control request.
  const promptCancellation = createPromptCancellation();

  // The CLI's model is NOT a settled scalar once switches can be abandoned
  // mid round-trip: currentModel/currentRuntimeModel describe the CLI only
  // while modelState is 'confirmed'.
  //   'confirmed' — bookkeeping matches the CLI; equal models may skip.
  //   'pending'   — a switch is in flight (possibly cancelled-and-abandoned);
  //                 its outcome is not known yet, so NO link may trust the
  //                 scalar comparison: it must issue its own switch. Requests
  //                 are served in order on the single stream, so the switch
  //                 issued last always describes the CLI's final state.
  //   'unknown'   — the most recently issued switch REJECTED; the CLI's
  //                 model is uncertain until an explicit switch confirms it.
  // Only the outcome of the most recently issued switch may transition the
  // state: an older switch that settles late — success or failure — is
  // superseded and must not clobber newer bookkeeping.
  let modelState: 'confirmed' | 'pending' | 'unknown' = 'confirmed';
  let modelSwitchSeq = 0;

  const issueModelSwitch = (
    targetDisplayModel: string | undefined,
    targetRuntimeModel: string | undefined
  ): Promise<void> => {
    const switchSeq = ++modelSwitchSeq;
    modelState = 'pending';
    const modelSwitch = activeQuery!.setModel(targetRuntimeModel);
    // Attached at issue time so the outcome is recorded no matter which
    // prompt abandoned it, and so an abandoned rejection can never become an
    // unhandled rejection (the live link still observes it via its own
    // raced await on the same promise).
    modelSwitch.then(
      () => {
        if (switchSeq === modelSwitchSeq) {
          currentModel = targetDisplayModel;
          currentRuntimeModel = targetRuntimeModel;
          modelState = 'confirmed';
        }
      },
      () => {
        if (switchSeq === modelSwitchSeq) {
          modelState = 'unknown';
        }
      }
    );
    return modelSwitch;
  };

  const enqueuePrompt = (
    text: string,
    promptAttachments?: Attachment[],
    requestedModel?: string,
    promptId?: string
  ) => {
    const trimmed = text.trim();
    const hasAttachments = (promptAttachments?.filter((a) => a && a.path).length || 0) > 0;
    if (!trimmed && !hasAttachments) {
      return;
    }

    const normalizedModel =
      typeof requestedModel === 'string' && requestedModel.trim().length > 0
        ? requestedModel.trim()
        : undefined;

    const seq = promptCancellation.issueSeq();
    // Whether the prompt reached the CLI. A host prompt that never does —
    // Stop cancelled it while it was still being prepared, the runner went
    // away, preparing it failed — goes back to the host like a withdrawal.
    let handedOver = false;
    // A /goal prompt's send number: its withdrawal only fails goal starts
    // that began waiting before it was sent.
    const goalSend = isGoalSetPrompt(trimmed) ? nextClaudeGoalSend() : undefined;
    enqueueChain = enqueueChain
      .then(async () => {
        if (await promptCancellation.race(goalController.ready.then(() => true)) === null) return;
        if (abortController.signal.aborted || promptCancellation.isCancelled(seq)) {
          return;
        }
        // Equal display models may only short-circuit while the bookkeeping
        // is CONFIRMED: with a switch pending (possibly abandoned by a stop)
        // or after a rejected one, the scalar comparison lies about the CLI.
        if (activeQuery && (normalizedModel !== currentModel || modelState !== 'confirmed')) {
          const nextRuntimeModel = toClaudeCodeRuntimeModel(normalizedModel, betas);
          // Only touch the live query when the RESOLVED runtime model actually
          // changes — a display-model spelling (e.g. the reconciled name the
          // init handler stores) must not trigger a spurious switch on reuse —
          // or when the CLI's model is not confirmed, in which case this link
          // must issue its own switch: it is the last one issued, so its
          // outcome describes the CLI's final state no matter what an
          // abandoned earlier switch does.
          if (nextRuntimeModel !== currentRuntimeModel || modelState !== 'confirmed') {
            // Raced against cancellation: a stop that cancels this prompt
            // must never leave the serial chain parked behind a wedged
            // control request — after a zero-turn stop the runner stays warm
            // with no fallback armed, so nothing else would ever release a
            // follow-up send queued behind it. The state machine attached at
            // issue time records the outcome (confirmed / unknown) whenever
            // the round-trip settles, cancelled or not.
            const modelSwitch = issueModelSwitch(normalizedModel, nextRuntimeModel);
            const switched = await promptCancellation.race(
              modelSwitch.then(() => true as const)
            );
            if (switched === null) {
              return;
            }
          } else {
            // Display-spelling refresh only; the CLI model is unchanged.
            currentModel = normalizedModel;
            currentRuntimeModel = nextRuntimeModel;
          }
        }
        // Cancellation can land in the same tick the model round-trip
        // resolves (the work may win the race even though the stop already
        // marked this prompt). Re-check before starting the attachment prep:
        // cancelPendingPrompts minted a FRESH signal, so a build started now
        // could no longer be released by the race — the abandoned work would
        // block the serial chain and delay the user's immediate resend.
        if (abortController.signal.aborted || promptCancellation.isCancelled(seq)) {
          return;
        }
        const message = await promptCancellation.race(
          buildUserMessage(trimmed, currentSessionId, promptAttachments)
        );
        if (
          message === null ||
          abortController.signal.aborted ||
          promptCancellation.isCancelled(seq)
        ) {
          return;
        }
        const prepared = await promptCancellation.race(goalController.prepare(trimmed));
        if (prepared === null || abortController.signal.aborted || promptCancellation.isCancelled(seq)) return;
        if (/^\s*\/goal(?:\s|$)/i.test(trimmed)) message.message.content = [{ type: 'text', text: prepared }];
        if (promptId) message.uuid = promptId as SDKUserMessage['uuid'];
        goalController.submitted(prepared);
        if (message.uuid) {
          // Only a prompt the host knows by id can be withdrawn and settled.
          promptLifecycle.sent(message.uuid as string, Boolean(promptId));
          if (goalSend !== undefined) goalPromptUuids.set(message.uuid as string, goalSend);
        }
        inputQueue.push(message);
        handedOver = true;

        // The SDK does not echo streaming-input user prompts back on the
        // message stream, so emit the echo ourselves. Persisting it (keyed by
        // the minted uuid) is what lets /rewind anchor to this prompt later —
        // resume replays emit the same shape, so downstream handling is shared.
        // With lifecycle frames the echo waits for the CLI to take the prompt,
        // so it is stored where the prompt actually ran (right behind it).
        const echo = {
          type: 'user',
          uuid: message.uuid as string,
          message: { content: [{ type: 'text', text: trimmed }] },
          hostEcho: true,
        } as StreamMessage;
        if (promptLifecycle.tracksIdentity && message.uuid) pendingEchoes.set(message.uuid as string, echo);
        else onMessage?.(echo);

        // Record the actual user prompt text here. Claude "user" stream events can
        // also represent tool results, so the stream alone is not a reliable source
        // for turn-level memory extraction history.
        const sessionKey = session.id || currentSessionId || 'default';
        if (!_memoryMessageStore.has(sessionKey)) {
          _memoryMessageStore.set(sessionKey, []);
        }
        const recentMessages = _memoryMessageStore.get(sessionKey)!;
        if (trimmed) {
          recentMessages.push({ role: 'user', content: trimmed });
          while (recentMessages.length > 10) recentMessages.shift();
        }
      })
      .catch((error) => {
        const err = error instanceof Error ? error : new Error(String(error));
        rejectClaudeGoalSet(session.id, err);
        onError?.(err);
      })
      .finally(() => {
        // The enqueue settled (pushed, cancelled, aborted, or failed) — it is
        // no longer "pending" for cancelPendingPrompts accounting.
        promptCancellation.settle(seq);
        if (!handedOver && (promptId || goalSend !== undefined)) handBack(promptId, { submitted: false, goalSend });
      });
  };

  // Every interrupt goes through here, so the Stop's receipt is seen even
  // when the /goal controller issues it. A stopped prompt the Stop could not
  // reach that already opened the running turn is interrupted at once.
  const interruptQuery = async (): Promise<void> => {
    const query = activeQuery;
    if (!query) return;
    const generation = stopInterruptGeneration;
    stopInterruptGeneration = null;
    const receipt = (await query.interrupt()) as { still_queued?: unknown } | undefined | void;
    if (generation === null) return;
    const stillQueued = receipt && Array.isArray(receipt.still_queued) ? receipt.still_queued : undefined;
    if (promptLifecycle.stopReceipt(generation, stillQueued)) await query.interrupt();
  };

  // Every host prompt that will never get a turn leaves through here
  // (claude-prompt-handback): goal work, the goal-start wait, the host.
  const handBack = createPromptHandBack({
    goal: goalController,
    rejectGoalStart: (error, goalSend) => rejectClaudeGoalSet(session.id, error, goalSend),
    report: (promptIds) => onPromptsWithdrawn?.(promptIds),
  });
  // A prompt the CLI took and then lost (cancelled before it started, or
  // still queued when the runner ends): it was submitted.
  const promptWithdrawn = (uuid: string) => {
    pendingEchoes.delete(uuid);
    const goalSend = goalPromptUuids.get(uuid);
    goalPromptUuids.delete(uuid);
    handBack(uuid, { submitted: true, goalSend });
  };

  // The runtime won't emit init until it has an initial prompt to process.
  // Queue the first prompt immediately so the session can start.
  enqueuePrompt(prompt, attachments, currentModel, initialPromptId);

  // 异步执行
  /** The Computer use entry this runner's CLI was handed, if any. */
  let computerUseEntry: ComputerUseMcpDescriptor | null = null;

  (async () => {
    try {
      const sdk = await loadClaudeAgentSdk();
      const env = sanitizeOfficialClaudeEnv({
        ...process.env,
        ...getClaudeEnv(),
      });
      const { executable, executableArgs, env: runtimeEnv, pathToClaudeCodeExecutable } = getRequiredClaudeCodeRuntime();
      Object.assign(env, runtimeEnv);
      // claude.ai connectors stay off in Aegis's Claude sessions (the user's own
      // settings are untouched): unauthenticated ones make Claude Code tell the
      // model the session is non-interactive, and it stops asking the user.
      // An explicit ENABLE_CLAUDEAI_MCP_SERVERS still wins.
      env.ENABLE_CLAUDEAI_MCP_SERVERS ??= 'false';

      // 调试日志
      console.log('[Runner Debug]', {
        executable,
        executableArgs,
        pathToClaudeCodeExecutable,
        hasApiKey: !!env.ANTHROPIC_API_KEY,
        apiKeyPrefix: env.ANTHROPIC_API_KEY?.substring(0, 10),
        hasAuthToken: !!env.ANTHROPIC_AUTH_TOKEN,
        baseUrl: env.ANTHROPIC_BASE_URL,
        requestedModel: currentModel,
        runtimeModel: currentRuntimeModel,
        cwd: session.cwd || process.cwd(),
        PATH: env.PATH?.split(':').slice(0, 5),
        isPackaged: !process.defaultApp,
        resourcesPath: process.resourcesPath,
      });

      const thinkingOptions = buildClaudeThinkingOptions({
        effort: claudeReasoningEffort,
      });

      const sessionCwd = session.cwd || process.cwd();
      // Kick off the turn-boundary git snapshot in parallel with SDK init:
      // the first turn's "before" tree must predate any agent file edits.
      // Uses a throwaway GIT_INDEX_FILE, so the repo's real index is never
      // touched. Resolves to null outside a git repo (turn diffs then fall
      // back to tool-change records).
      const initialTurnTreePromise = captureGitTreeSnapshot(sessionCwd);
      // The same for a worktree the agent already moved its work into.
      const agentWorktreeTurns = createAgentWorktreeTurns(session.id);
      const agentWorktreeStart = agentWorktreeTurns.start();
      const memoryAppend = [
        AEGIS_INTERACTIVE_NOTE,
        ...(ENABLE_AEGIS_MEMORY_FOR_NATIVE_PROVIDERS ? [await buildMemoryContext(session.cwd ?? undefined), MEMORY_SYSTEM_PROMPT] : []),
      ].filter(Boolean).join('\n\n');
      const providerMcpServers = getMcpServers(session.cwd ?? undefined);
      const mcpServers = ENABLE_AEGIS_MEMORY_FOR_NATIVE_PROVIDERS
        ? {
            ...providerMcpServers,
            'aegis-memory': await createAegisMemoryMcpServer(session.cwd ?? undefined),
          }
        : providerMcpServers;
      const offersWorkflows = !workflowPolicy && !isDelegateExecutionSession(session.id);
      (mcpServers as Record<string, unknown>)[SESSION_MCP_SERVER_NAME] = await createSessionSdkMcpServer({
        callerSessionId: session.id,
        workflows: offersWorkflows,
        followUps: offersWorkflows && !isFollowUpSession(session.id),
        subSessions: offersWorkflows,
        turnReports: offersWorkflows,
      });
      if (workflowPolicy?.readOnly) {
        for (const name of Object.keys(mcpServers)) delete (mcpServers as Record<string, unknown>)[name];
      }
      // The aegis-delegate MCP is retired for new calls: multi-agent work runs
      // as app-level workflows (docs/collaboration/README.md). Old delegate
      // history stays readable.
      if (!isDelegateExecutionSession(session.id) && !workflowPolicy) {
        // Browser Use (Codex parity): drives the session's built-in browser
        // panel. Built-in feature gated by the settings toggle; consent rides
        // the SAME permission card pipeline every other tool uses.
        if (isBrowserUseEnabled()) {
          (mcpServers as Record<string, unknown>)[BROWSER_USE_SERVER_NAME] =
            await createBrowserUseMcpServer(session.id, browserManager, async (toolUseId, toolName, input) => {
              const result = await onPermissionRequest(toolUseId, toolName, input);
              return { behavior: result.behavior, message: result.message };
            });
          // Seed the navigation-consent shortcut from the session's starting mode.
          setBrowserUseSessionFullAccess(session.id, permission.mode === 'bypassPermissions');
        }
        // Computer use, when it is on: the gateway's tools over its loopback
        // MCP server, bound to this session. A server the user configured
        // under the name is never handed over, so a tool called
        // mcp__aegis-computer-use__… is always the gateway's. The gateway
        // asks with its own card; canUseTool lets MCP tools through.
        delete (mcpServers as Record<string, unknown>)[AEGIS_COMPUTER_USE_SERVER_NAME];
        computerUseEntry = await createComputerUseSessionEntry(session.id, { images: 'inline' });
        if (computerUseEntry) {
          (mcpServers as Record<string, unknown>)[AEGIS_COMPUTER_USE_SERVER_NAME] = {
            type: 'http',
            url: computerUseEntry.url,
            headers: computerUseEntry.headers,
          };
        }
      } else {
        delete (mcpServers as Record<string, unknown>)[AEGIS_COMPUTER_USE_SERVER_NAME];
      }

      const mainBotSystemAppend = isMainBotSession(session.id)
        ? [MAIN_BOT_INSTRUCTIONS, memoryAppend].filter(Boolean).join('\n\n')
        : memoryAppend;
      const result = sdk.query({
        prompt: inputQueue,
        options: {
          systemPrompt: mainBotSystemAppend
            ? { type: 'preset', preset: 'claude_code', append: mainBotSystemAppend }
            : { type: 'preset', preset: 'claude_code' },
          cwd: sessionCwd,
          additionalDirectories: getSessionProjectSources(session.id, sessionCwd).slice(1),
          resume: resumeSessionId,
          abortController,
          includePartialMessages: true,
          // Without this the SDK only forwards subagent tool_use/tool_result
          // blocks; text and thinking stay inside the subagent. The nested
          // Task traces / parallel board render the full subagent transcript,
          // so ask for it explicitly. SDK limitation: once a Task backgrounds
          // itself, the CLI stops forwarding its messages entirely — traces
          // for backgrounded subagents freeze at that point.
          forwardSubagentText: true,
          // Aegis shows each background task with its own Stop (the composer's
          // background task list, wired to stopTask), so the session's Stop
          // ends only the turn and spares running background tasks.
          perTaskStopAffordance: true,
          // Snapshot files before edits so /rewind can restore them to their
          // state at any user message via RunnerHandle.rewindFiles.
          enableFileCheckpointing: true,
          ...thinkingOptions.queryOptions,
          betas: betas as Array<'context-1m-2025-08-07'> | undefined,
          permissionMode: permission.mode,
          // Unlocks bypassPermissions as a mode this query may take later
          // (the composer's picker mid-turn, setClaudePermissionMode); the
          // query still starts in permissionMode. Without it the CLI refuses
          // a live switch to Full Access (bypass_not_launched). Read-only
          // workflow members never leave 'default'.
          allowDangerouslySkipPermissions: !workflowPolicy?.readOnly,
          env,
          model: currentRuntimeModel,
          settings: currentRuntimeModel ? { model: currentRuntimeModel } : undefined,
          executable: executable as unknown as 'node',
          executableArgs,
          pathToClaudeCodeExecutable,
          settingSources: OFFICIAL_CLAUDE_SETTING_SOURCES,
          // Workflow members: built-in tools by allowlist (new SDK tools that
          // spawn or defer work stay out), and only the MCP servers given here.
          ...(workflowPolicy
            ? {
                tools: workflowPolicyTools(workflowPolicy),
                strictMcpConfig: true,
              }
            : {
                // Naming them turns the task list tools on for every model;
                // they only record a list, so they need no approval either way.
                allowedTools: CLAUDE_TASK_LIST_TOOLS,
              }),
          mcpServers: mcpServers as Record<string, SDKMcpServerConfig>,
          // Compaction runs silently (no stream messages until the boundary),
          // so surface its start to the UI for a live "Compacting…" status.
          hooks: {
            ...(workflowPolicy
              ? {
                  // Enforced regardless of permission mode or user allow
                  // rules, which canUseTool would not see (plan §6.3).
                  PreToolUse: [
                    {
                      hooks: [
                        async (input) => {
                          if (input.hook_event_name !== 'PreToolUse') return { continue: true };
                          const denial = workflowToolDenial(workflowPolicy, input.tool_name, input.tool_input);
                          if (!denial) return { continue: true };
                          return {
                            hookSpecificOutput: {
                              hookEventName: 'PreToolUse' as const,
                              permissionDecision: 'deny' as const,
                              permissionDecisionReason: denial,
                            },
                          };
                        },
                      ],
                    },
                  ],
                }
              : {}),
            UserPromptSubmit: [{ hooks: [async (input) => {
              if (input.hook_event_name === 'UserPromptSubmit')
                await goalController.attachTranscript(input.transcript_path);
              return { continue: true };
            }] }],
            PreCompact: [
              {
                hooks: [
                  async (input) => {
                    if (input.hook_event_name === 'PreCompact') {
                      onMessage?.({
                        type: 'system',
                        subtype: 'compact_status',
                        uuid: uuidv4(),
                        createdAt: Date.now(),
                        session_id: currentSessionId,
                        status: 'started',
                        trigger: input.trigger === 'manual' ? 'manual' : 'auto',
                      } as StreamMessage);
                    }
                    return { continue: true };
                  },
                ],
              },
            ],
          },
          // 自定义工具权限处理
          canUseTool: async (toolName: string, input: Record<string, unknown>, askOptions?: ClaudeAskHints) => {
            const memoryTools = ['remember_search', 'remember_get', 'remember_write', 'remember_recent'];
            const isMemoryTool = memoryTools.some(t => toolName === t || toolName.endsWith(`__${t}`));

            if (toolName === 'ExitPlanMode') {
              const approvalToolUseId = uuidv4();
              const result = await onPermissionRequest(approvalToolUseId, 'ExitPlanMode', {
                questions: [
                  {
                    header: 'Plan approval',
                    question: 'Approve this plan and let Claude start implementing it?',
                    options: [
                      {
                        label: 'Approve and execute',
                        description: 'Exit plan mode and continue with implementation.',
                      },
                      {
                        label: 'Stay in plan mode',
                        description: 'Keep planning without executing tools yet.',
                      },
                    ],
                  },
                ],
              });

              if (result.behavior !== 'allow') {
                return {
                  behavior: 'deny' as const,
                  message: result.message || 'Plan approval was denied.',
                };
              }

              const selectedAnswer =
                typeof result.updatedInput?.answers === 'object' && result.updatedInput?.answers
                  ? Object.values(result.updatedInput.answers as Record<string, unknown>).find(
                      (value): value is string => typeof value === 'string' && value.trim().length > 0
                    ) || ''
                  : '';

              if (selectedAnswer !== 'Approve and execute') {
                return {
                  behavior: 'deny' as const,
                  message: 'User chose to stay in plan mode.',
                };
              }

              await permission.exitPlan();
              return {
                behavior: 'allow' as const,
                updatedInput: input,
              };
            }

            if (
              permission.mode === 'plan' &&
              (
                CLAUDE_PERMISSIONED_TOOLS.has(toolName) ||
                isPageWriteTool(toolName) ||
                (
                  ENABLE_AEGIS_MEMORY_FOR_NATIVE_PROVIDERS &&
                  (toolName === 'remember_write' || toolName.endsWith('__remember_write'))
                )
              )
            ) {
              return {
                behavior: 'deny' as const,
                message: 'This session is in plan mode, so Claude cannot execute edits or commands.',
              };
            }

            if (ENABLE_AEGIS_MEMORY_FOR_NATIVE_PROVIDERS && isMemoryTool) {
              return { behavior: 'allow' as const, updatedInput: input };
            }

            // The app's own workflow entry only hands the request to the
            // workflow engine; the plan card is where the user approves
            // anything that needs it (unrequested members, commands).
            if (isStartWorkflowToolName(toolName)) {
              return { behavior: 'allow' as const, updatedInput: input };
            }
            // The user asked for the session in words; the service refuses a
            // request that did not come from them. Not while planning.
            if (isStartSessionToolName(toolName)) {
              return permission.mode === 'plan'
                ? { behavior: 'deny' as const, message: 'This session is in plan mode. Start the session once the plan is approved.' }
                : { behavior: 'allow' as const, updatedInput: input };
            }
            // A status report only updates Aegis's record of the turn: nothing
            // to approve, plan mode included.
            if (isReportStatusToolName(toolName)) {
              return { behavior: 'allow' as const, updatedInput: input };
            }
            // A widget only draws in the chat: nothing to approve, plan mode included.
            if (isShowWidgetToolName(toolName) || isWidgetGuideToolName(toolName)) {
              return { behavior: 'allow' as const, updatedInput: input };
            }
            // Design tools change only this session's designs, which keep every
            // version: no project files, so plan mode included.
            if (designToolNameOf(toolName)) {
              return { behavior: 'allow' as const, updatedInput: input };
            }
            // Looking at the person's pages changes nothing. Changing one is a
            // write like any other and follows the permission mode.
            if (isPageReadTool(toolName)) {
              return { behavior: 'allow' as const, updatedInput: input };
            }
            // Main bot tools act only on Aegis's own state; every task keeps its own permission mode.
            if (isMainBotSession(session.id) && isMainBotToolName(toolName)) {
              return { behavior: 'allow' as const, updatedInput: input };
            }

            if (toolName === 'Bash') {
              const command = input.command as string | undefined;
              if (command && shouldBlockSystemBrowserPreviewOpen(command)) {
                return {
                  behavior: 'deny' as const,
                  message: AEGIS_BLOCKED_BROWSER_OPEN_MESSAGE,
                };
              }
            }

            const isFullAccess = permission.mode === 'bypassPermissions';
            let updatedInput = input;
            if (session.cwd) {
              // 文件操作工具的路径修正
              if (CLAUDE_FILE_TOOLS.has(toolName)) {
                const filePath = updatedInput.file_path as string | undefined;
                if (filePath) {
                  const normalized = normalizeToolFilePath(session.cwd, filePath);
                  if (normalized && toolName === 'Read' && goalController.ownsObjectiveFile(normalized.resolved)) {
                    return { behavior: 'allow' as const, updatedInput: { ...updatedInput, file_path: normalized.resolved } };
                  }
                  if (normalized && !getSessionProjectSources(session.id, session.cwd).some(root => isWithinProjectPath(normalized.resolved, root))) {
                    if (isFullAccess) {
                      return {
                        behavior: 'allow' as const,
                        updatedInput: { ...updatedInput, file_path: normalized.resolved },
                      };
                    }

                    const accessKey = `${toolName}:${normalized.resolved}`;
                    if (sessionApprovedExternalAccess.has(accessKey)) {
                      return {
                        behavior: 'allow' as const,
                        updatedInput: { ...updatedInput, file_path: normalized.resolved },
                      };
                    }

                    if (permission.mode === 'dontAsk') {
                      return {
                        behavior: 'deny' as const,
                        message: `${toolName} requested an external file, and this session is in Don't Ask mode.`,
                      };
                    }

                    const toolUseId = uuidv4();
                    const permResult = await onPermissionRequest(toolUseId, toolName, {
                      kind: 'external-file-access',
                      question: `${toolName} this external file?`,
                      filePath: normalized.resolved,
                      cwd: session.cwd,
                      toolName,
                    });

                    if (permResult.behavior === 'allow') {
                      if (permResult.scope === 'session') {
                        sessionApprovedExternalAccess.add(accessKey);
                      }
                      return {
                        behavior: 'allow' as const,
                        updatedInput: { ...updatedInput, file_path: normalized.resolved },
                      };
                    }

                    return {
                      behavior: 'deny' as const,
                      message: permResult.message || `File path must be inside the working directory: ${session.cwd}`,
                    };
                  }
                  if (normalized && normalized.resolved !== filePath) {
                    console.log(`[CWD Fix] ${toolName}: ${filePath} -> ${normalized.resolved}`);
                    updatedInput = { ...updatedInput, file_path: normalized.resolved };
                  }
                }
              }

              // Bash 命令前置 cd
              if (toolName === 'Bash') {
                const command = updatedInput.command as string | undefined;
                if (command) {
                  const cdPrefix = `cd "${session.cwd}" && `;
                  if (!command.startsWith(cdPrefix) && !command.startsWith('cd ')) {
                    console.log(`[CWD Fix] Bash: prepending cd to command`);
                    updatedInput = { ...updatedInput, command: cdPrefix + command };
                  }
                }
              }
            }

            // AskUserQuestion 用户交互处理
            if (toolName === 'AskUserQuestion') {
              const toolUseId = uuidv4();
              const permResult = await onPermissionRequest(toolUseId, toolName, updatedInput);

              if (permResult.behavior === 'allow') {
                return {
                  behavior: 'allow' as const,
                  updatedInput: (permResult.updatedInput || updatedInput) as Record<string, unknown>,
                };
              } else {
                return {
                  behavior: 'deny' as const,
                  message: permResult.message || 'User denied the request',
                };
              }
            }

            if (shouldDenyClaudeToolWithoutPrompt(toolName, permission.mode)) {
              return {
                behavior: 'deny' as const,
                message: `${toolName} requires permission, and this session is in Don't Ask mode.`,
              };
            }

            // The person sent this conversation a comment on the page: changing it and replying
            // there go ahead in a mode that would ask (the change still waits in the page for them to accept).
            if (isGrantedCommentWrite(session.id, toolName, updatedInput)) {
              return { behavior: 'allow' as const, updatedInput };
            }

            const approvalKey = buildClaudeToolApprovalKey(toolName, updatedInput);
            // An ask that may not be always-allowed is never answered from an
            // earlier session approval either.
            if (!askOptions?.suppressAlwaysAllowRule && sessionApprovedToolAccess.has(approvalKey)) {
              return {
                behavior: 'allow' as const,
                updatedInput,
              };
            }

            if (shouldPromptForClaudeTool(toolName, permission.mode)) {
              const toolUseId = uuidv4();
              const permResult = await onPermissionRequest(
                toolUseId,
                toolName,
                buildClaudeToolApprovalInput(toolName, updatedInput, session.cwd, {
                  ...askOptions,
                  // The card says what is asked; which page is its subject.
                  title: (isPageWriteTool(toolName) ? pageWriteTarget(getPageStore(), toolName, updatedInput) : null) ?? askOptions?.title,
                })
              );

              if (permResult.behavior === 'allow') {
                if (permResult.scope === 'session' && !askOptions?.suppressAlwaysAllowRule) {
                  sessionApprovedToolAccess.add(approvalKey);
                }
                return {
                  behavior: 'allow' as const,
                  updatedInput: (permResult.updatedInput || updatedInput) as Record<string, unknown>,
                };
              }

              return {
                behavior: 'deny' as const,
                message: permResult.message || 'User declined tool execution.',
              };
            }

            // 其他工具默认允许
            return {
              behavior: 'allow' as const,
              updatedInput,
            };
          },
        },
      });
      activeQuery = result;
      // Initialization and stream consumption must proceed together: a resumed
      // session's hidden /goal clear waits for its result on this same stream.
      void goalController.initialize({
        commands: () => result.supportedCommands(),
        send: (text) => inputQueue.push({ type: 'user', uuid: uuidv4() as SDKUserMessage['uuid'], session_id: currentSessionId,
          parent_tool_use_id: null, message: { role: 'user', content: text } }),
        interrupt: () => interruptQuery(),
        abort: () => { abortController.abort(); inputQueue.close(); },
      }).catch(error => { rejectClaudeGoalSet(session.id, error); onError?.(error); });

      // Track recent messages and assistant text for memory extraction
      // Use a persistent map so messages accumulate across runClaude calls for the same session
      const sessionKey = session.id || currentSessionId || 'default';
      if (!_memoryMessageStore.has(sessionKey)) {
        _memoryMessageStore.set(sessionKey, []);
      }
      const recentMessages = _memoryMessageStore.get(sessionKey)!;
      let currentAssistantText = '';
      let currentTurnHasMemoryWrite = false;

      // Track per-content-block thinking duration so the UI can show
      // "Thinking · Ns" on the collapsed trace after the turn completes.
      // Keyed by the stream-event `index`, which matches the array position
      // of the block inside the `assistant` message's content[].
      const thinkingStartByIndex = new Map<number, number>();
      // show_widget calls drawn while Claude writes them: tool_use block
      // index → call id, fed with the input_json_delta pieces.
      const widgetDrafts = new WidgetDraftTracker((draft) => onMessage(draft));
      const widgetDraftBlocks = new Map<number, string>();
      const thinkingDurationByIndex = new Map<number, number>();

      // Turn-boundary git snapshots: chained end-to-end (each turn's "before"
      // is the previous turn's "after"), so queued prompts attribute changes
      // to the turn that actually ran, not the one that was enqueued first.
      let previousTurnTree = await initialTurnTreePromise;
      await agentWorktreeStart;

      // Before the goal controller: it swallows its control turns' frames.
      const turnOrigin = new ClaudeTurnOriginTracker();

      // 流式处理消息
      for await (const message of result) {
        if (abortController.signal.aborted) {
          break;
        }
        const selfStartedTurn = turnOrigin.observe(message as Parameters<typeof turnOrigin.observe>[0]);
        if (selfStartedTurn) onSelfStartedTurn?.();
        // Background tasks: the composer lists the running ones, each with
        // its own Stop; one that ends leaves a row in the transcript. Seen
        // before the /goal controller, which swallows frames while its own
        // control command runs.
        const taskFrame = backgroundTasks.observe(message as Parameters<typeof backgroundTasks.observe>[0]);
        for (const event of taskFrame.events) emitBackgroundTaskEvent(event);
        // Which host prompts a turn took and which still wait queued. Seen
        // before the /goal controller, which swallows its control turns'
        // frames. A turn that picked up prompts queued while it ran answers
        // all of them with this one result: the count of the host's own it
        // names lets the host (and the /goal controller) settle each send.
        // CLIs without the field leave it unset; a woken turn may name none.
        const promptFrame = promptLifecycle.observe(message as Parameters<typeof promptLifecycle.observe>[0]);
        const answeredPrompts = promptFrame.answered;
        if (promptFrame.withdrawn) promptWithdrawn(promptFrame.withdrawn);
        if (promptFrame.started) {
          // A /goal prompt the CLI took is the goal controller's from here.
          goalPromptUuids.delete(promptFrame.started.promptId);
          // The host stores a prompt sent into a busy turn here; its echo
          // follows right behind it.
          onPromptStarted?.(promptFrame.started);
          const echo = pendingEchoes.get(promptFrame.started.promptId);
          pendingEchoes.delete(promptFrame.started.promptId);
          if (echo) onMessage(echo);
        }
        if (promptFrame.interrupt) void interruptQuery().catch(() => undefined);
        if (await goalController.receive(message as unknown as Parameters<typeof goalController.receive>[0], answeredPrompts)) continue;
        if (taskFrame.consumed) continue;

        trackClaudeWidgetDraft(message as SDKMessage, widgetDrafts, widgetDraftBlocks);

        // 转换 SDK 消息为内部格式并发送
        const streamMessage = convertSDKMessage(message as SDKMessage);
        // The transcript starts a new turn at a woken turn's init: no prompt does.
        if (selfStartedTurn && streamMessage?.type === 'system' && streamMessage.subtype === 'init') {
          streamMessage.selfStarted = true;
        }
        if (streamMessage?.type === 'result' && answeredPrompts !== undefined) {
          streamMessage.answeredPrompts = answeredPrompts;
        }
        if (streamMessage) {
          // Subagent (Task) activity streams interleaved with the top-level
          // turn. Keep the thinking-duration bookkeeping scoped to the main
          // agent: subagent stream events share content-block indices with the
          // parent and would otherwise corrupt the per-index timers.
          const isSubagentMessage = Boolean(streamMessage.parentToolUseId);

          if (streamMessage.type === 'stream_event' && !isSubagentMessage) {
            const event = streamMessage.event;
            if (
              event.type === 'content_block_delta' &&
              event.delta?.type === 'thinking_delta' &&
              typeof event.index === 'number'
            ) {
              const i = event.index;
              // A brand-new block arriving at a previously-completed index
              // means we've rolled into a new turn (same stream, new Claude
              // message). Drop the old timing so we measure fresh.
              if (thinkingDurationByIndex.has(i)) {
                thinkingStartByIndex.delete(i);
                thinkingDurationByIndex.delete(i);
              }
              if (!thinkingStartByIndex.has(i)) {
                thinkingStartByIndex.set(i, Date.now());
              }
            } else if (
              event.type === 'content_block_stop' &&
              typeof event.index === 'number' &&
              thinkingStartByIndex.has(event.index) &&
              !thinkingDurationByIndex.has(event.index)
            ) {
              thinkingDurationByIndex.set(
                event.index,
                Date.now() - thinkingStartByIndex.get(event.index)!
              );
            }
          }

          if (streamMessage.type === 'assistant' && !isSubagentMessage && streamMessage.message?.content) {
            // Annotate thinking blocks in-place with the measured duration.
            // Partial assistant messages may arrive before the block's stop
            // event; in that case durationMs stays undefined and a later
            // re-emission of the same UUID will fill it in.
            const blocks = streamMessage.message.content as ContentBlock[];
            for (let i = 0; i < blocks.length; i++) {
              const block = blocks[i];
              if (block.type === 'thinking' && block.durationMs === undefined) {
                const duration = thinkingDurationByIndex.get(i);
                if (typeof duration === 'number' && duration >= 0) {
                  block.durationMs = duration;
                }
              }
            }
          }

          if (streamMessage.type === 'system' && streamMessage.subtype === 'init') {
            currentSessionId = streamMessage.session_id || currentSessionId;
            const initializedDisplayModel = reconcileClaudeDisplayModel(
              currentModel,
              streamMessage.model
            );
            if (currentRuntimeModel && streamMessage.model && initializedDisplayModel !== currentModel) {
              try {
                await result.setModel(currentRuntimeModel);
              } catch (error) {
                console.warn('Failed to re-apply requested model after init:', error);
              }
            }
          }

          if (
            ENABLE_AEGIS_MEMORY_FOR_NATIVE_PROVIDERS &&
            streamMessage.type === 'assistant' &&
            !isSubagentMessage &&
            streamMessage.message?.content
          ) {
            const textParts = (streamMessage.message.content as ContentBlock[])
              .filter(b => b.type === 'text' && b.text)
              .map(b => b.text!);
            if (textParts.length > 0) {
              currentAssistantText = textParts.join('');
            }
          }

          // Track if remember_write was called in this turn
          if (
            ENABLE_AEGIS_MEMORY_FOR_NATIVE_PROVIDERS &&
            streamMessage.type === 'assistant' &&
            streamMessage.message?.content
          ) {
            const raw = JSON.stringify(streamMessage.message.content);
            if (hasMemoryWritesInTurn(raw)) {
              currentTurnHasMemoryWrite = true;
            }
          }

          // On result (turn complete), trigger memory extraction
          if (ENABLE_AEGIS_MEMORY_FOR_NATIVE_PROVIDERS && streamMessage.type === 'result') {
            if (currentAssistantText) {
              recentMessages.push({ role: 'assistant', content: currentAssistantText });
              // Cap at last 10 messages to avoid unbounded growth
              while (recentMessages.length > 10) recentMessages.shift();
            }
            if (
              !currentTurnHasMemoryWrite &&
              shouldExtractMemory(sessionKey) &&
              recentMessages.length >= 2
            ) {
              // Fire-and-forget: don't block the stream
              extractMemories(recentMessages.slice(), sessionCwd).catch(err =>
                console.warn('[runner] Memory extraction failed:', err)
              );
            }
            currentAssistantText = '';
            currentTurnHasMemoryWrite = false;
          }

          onMessage(streamMessage);

          // Turn complete: diff the working tree against the turn-start
          // snapshot and surface it as a `turn_changes` transcript message.
          // This captures edits made outside Edit/Write tools (MCP servers,
          // Bash) that tool-change records never see. Runs after onMessage so
          // the result lands in the transcript first. A null previousTurnTree
          // means "not a git repo" and stays sticky; a transient snapshot
          // failure keeps the old baseline so the changes roll into the next
          // turn's diff instead of being lost. Edits in a worktree the agent
          // moved its work into join the same patch.
          if (streamMessage.type === 'result') {
            let patch = '';
            let truncated = false;
            const afterTree = previousTurnTree ? await captureGitTreeSnapshot(sessionCwd) : null;
            if (previousTurnTree && afterTree) {
              ({ patch, truncated } = await diffGitTreeSnapshots(sessionCwd, previousTurnTree, afterTree));
              previousTurnTree = afterTree;
            }
            const worktreeDiff = await agentWorktreeTurns.end(Boolean(patch.trim()));
            if (worktreeDiff) {
              patch = patch.trim() ? `${patch.replace(/\n*$/, '\n')}${worktreeDiff.patch}` : worktreeDiff.patch;
              truncated ||= worktreeDiff.truncated;
            }
            if (patch.trim()) {
              onMessage({
                type: 'system',
                subtype: 'turn_changes',
                uuid: uuidv4(),
                session_id: currentSessionId,
                turnChanges: { patch, truncated },
              });
            }
          }

          // Claude Code's own view of the context window, for the composer's
          // context ring. 'summary' answers from the last response's usage and
          // local estimates: no extra API calls. Not awaited, so the stream
          // keeps flowing; an older CLI without the request is ignored.
          if (streamMessage.type === 'result' && !isSubagentMessage) {
            void result
              .getContextUsage({ detail: 'summary' })
              .then((usage) => {
                if (abortController.signal.aborted || !usage || !(usage.maxTokens > 0)) return;
                onMessage({
                  type: 'system',
                  subtype: 'context_usage',
                  uuid: uuidv4(),
                  session_id: currentSessionId,
                  contextUsage: {
                    model: usage.model,
                    totalTokens: usage.totalTokens,
                    maxTokens: usage.maxTokens,
                    percentage: usage.percentage,
                    categories: usage.categories.map(({ name, tokens, kind }) => ({ name, tokens, kind })),
                    counts: {
                      mcpTools: usage.mcpTools?.filter((tool) => tool.isLoaded !== false).length,
                      memoryFiles: usage.memoryFiles?.length,
                      agents: usage.agents?.length,
                      skills: usage.skills?.includedSkills,
                    },
                  },
                });
              })
              .catch(() => undefined);
          }
        }
      }
    } catch (error: unknown) {
      // Deliberate aborts are teardown, not failures. The SDK does not
      // always throw DOMException-style AbortErrors: its transport throws a
      // plain `Error` subclass with message "Operation aborted" (minified
      // `ot`), whose name is just 'Error' — and once OUR abort() fired, any
      // error surfacing from the dying stream is abort noise by definition.
      if (
        abortController.signal.aborted ||
        (error instanceof Error &&
          (error.name === 'AbortError' || /operation aborted/i.test(error.message)))
      ) {
        return;
      }
      const err = error instanceof Error ? error : new Error(String(error));
      rejectClaudeGoalSet(session.id, err);
      onError?.(err);
    } finally {
      releaseClaudeGoalController(session.id, goalController);
      inputQueue.close();
      // The CLI is gone: its Computer use entry names nobody from here on.
      releaseComputerUseSessionEntry(session.id, computerUseEntry);
      // Background tasks end with the process.
      for (const event of backgroundTasks.end()) emitBackgroundTaskEvent(event);
      // Prompts sent into a busy turn that the CLI never took: they go back
      // to the host like a withdrawal (Claude never read them).
      for (const uuid of promptLifecycle.unstarted()) promptWithdrawn(uuid);
      // A /goal prompt the host does not know by id that the CLI never took
      // (stored at send, it stays): its goal start still ends here.
      for (const goalSend of goalPromptUuids.values()) handBack(undefined, { submitted: true, goalSend });
      goalPromptUuids.clear();
    }
  })();

  return {
    abort: () => {
      abortController.abort();
      releaseClaudeGoalController(session.id, goalController);
      inputQueue.close();
    },
    send: (text, promptAttachments, requestedModel, _codexSkills, _codexMentions, sendOptions) =>
      enqueuePrompt(text, promptAttachments, requestedModel, sendOptions?.claudePromptId),
    interrupt: async () => {
      if (!activeQuery) {
        throw new Error('Session is not active.');
      }
      if (goalController.snapshot.goal && goalController.snapshot.goal?.status !== 'complete')
        await goalController.interrupt();
      else await interruptQuery();
    },
    // Stop: cancel every queued host prompt by uuid, then interrupt — all
    // written in this tick, ahead of anything the user sends after Stop.
    // Withdrawals settle from the CLI's own frames (onPromptsWithdrawn).
    stopTurn: async () => {
      const query = activeQuery as (ClaudeQuery & { cancelAsyncMessage?: (uuid: string) => Promise<boolean> }) | null;
      if (!query) {
        throw new Error('Session is not active.');
      }
      const cancel = typeof query.cancelAsyncMessage === 'function' ? query.cancelAsyncMessage.bind(query) : undefined;
      const stop = promptLifecycle.beginStop();
      if (cancel) for (const uuid of stop.cancel) void cancel(uuid).catch(() => undefined);
      stopInterruptGeneration = stop.generation;
      if (goalController.snapshot.goal && goalController.snapshot.goal?.status !== 'complete')
        await goalController.interrupt();
      else await interruptQuery();
    },
    tracksPromptIdentity: () => promptLifecycle.tracksIdentity,
    // The CLI titles its own session (what Claude Desktop does), persist:false
    // so the name stays Aegis's to save. The query exists once the CLI is up.
    generateTitle: async (description: string) => {
      for (let waited = 0; !activeQuery && waited < 15_000 && !abortController.signal.aborted; waited += 100) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const query = activeQuery as (ClaudeQuery & {
        generateSessionTitle?: (description: string, options?: { persist?: boolean }) => Promise<string | undefined>;
      }) | null;
      if (typeof query?.generateSessionTitle !== 'function') throw new Error('This Claude Code cannot title a session.');
      return query.generateSessionTitle(description, { persist: false });
    },
    stopTask: async (taskId: string) => {
      if (!activeQuery) {
        throw new Error('Session is not active.');
      }
      await activeQuery.stopTask(taskId);
    },
    readTaskOutput: async (taskId: string) => {
      const file = backgroundTasks.outputFile(taskId);
      return file ? readBackgroundOutputTail(file) : null;
    },
    cancelPendingPrompts: () => {
      // Everything issued so far that has not settled is dropped before it
      // reaches the input queue, in-flight prepares are released so the
      // serial enqueue chain settles immediately (a follow-up send must not
      // wait on the cancelled work), and the count is reported so the caller
      // can remove the prompts from its turn accounting — they never produce
      // a result.
      return promptCancellation.cancelPending();
    },
    rewindFiles: async (userMessageId, options) => {
      if (!activeQuery) {
        return { canRewind: false, error: 'Session is not active.' };
      }
      return activeQuery.rewindFiles(userMessageId, { dryRun: options?.dryRun });
    },
    setClaudePermissionMode: async (accessMode, executionMode) => {
      // Workflow members keep their policy whatever the composer shows.
      await permission.set(accessMode, executionMode);
    },
  };
}

// 转换 SDK 消息为内部 StreamMessage 格式
function convertSDKMessage(message: SDKMessage): StreamMessage | null {
  switch (message.type) {
    case 'system':
      if (message.subtype === 'init') {
        return {
          type: 'system',
          subtype: 'init',
          session_id: message.session_id || '',
          model: message.model || '',
          permissionMode: message.permissionMode || '',
          cwd: message.cwd || '',
          tools: message.tools || [],
          slash_commands: message.slash_commands,
          skills: message.skills,
          mcp_servers: message.mcp_servers,
        };
      }
      if (message.subtype === 'api_retry' && message.uuid && message.session_id) {
        return {
          type: 'system',
          subtype: 'api_retry',
          uuid: message.uuid,
          session_id: message.session_id,
          // Stamped here so the UI can anchor the "next attempt" countdown.
          createdAt: Date.now(),
          attempt: message.attempt || 0,
          maxRetries: message.max_retries || 0,
          delayMs: message.retry_delay_ms || 0,
          errorStatus: typeof message.error_status === 'number' ? message.error_status : null,
        };
      }
      if (message.subtype === 'compact_boundary' && message.uuid && message.session_id) {
        return {
          type: 'system',
          subtype: 'compact_boundary',
          uuid: message.uuid,
          session_id: message.session_id,
          compactMetadata: {
            trigger: message.compact_metadata?.trigger === 'manual' ? 'manual' : 'auto',
            preTokens: message.compact_metadata?.pre_tokens || 0,
            postTokens:
              typeof message.compact_metadata?.post_tokens === 'number'
                ? message.compact_metadata.post_tokens
                : undefined,
          },
        };
      }
      return null;

    case 'assistant':
      return {
        type: 'assistant',
        uuid: message.uuid || uuidv4(),
        parentToolUseId: getParentToolUseId(message),
        message: markNarrationBlocks(
          message.message || { content: [] },
          (message as { narration_block_indexes?: unknown }).narration_block_indexes
        ) as any,
      };

    case 'user':
      return {
        type: 'user',
        uuid: message.uuid || uuidv4(),
        parentToolUseId: getParentToolUseId(message),
        message: { ...message.message, content: toClaudeContentBlocks(message.message?.content) } as any,
      };

    case 'result':
      return {
        type: 'result',
        subtype: message.subtype || 'success',
        duration_ms: message.duration_ms || 0,
        total_cost_usd: message.total_cost_usd || 0,
        usage: message.usage || { input_tokens: 0, output_tokens: 0 },
        modelUsage: normalizeModelUsage(message.modelUsage),
      };

    case 'stream_event': {
      const rawEvent = message.event;
      if (!rawEvent || typeof rawEvent.type !== 'string') {
        return null;
      }

      if (!isStreamEventType(rawEvent.type)) {
        return null;
      }

      const eventType = rawEvent.type;
      const event = {
        type: eventType,
        index: typeof rawEvent.index === 'number' ? rawEvent.index : undefined,
        delta:
          eventType === 'content_block_delta' && rawEvent.delta
            ? {
                type: typeof rawEvent.delta.type === 'string' ? rawEvent.delta.type : '',
                text: typeof rawEvent.delta.text === 'string' ? rawEvent.delta.text : undefined,
                thinking:
                  typeof rawEvent.delta.thinking === 'string'
                    ? rawEvent.delta.thinking
                    : undefined,
                signature:
                  typeof rawEvent.delta.signature === 'string'
                    ? rawEvent.delta.signature
                    : undefined,
              }
            : undefined,
      };

      return {
        type: 'stream_event',
        parentToolUseId: getParentToolUseId(message),
        event,
      };
    }

    default:
      return null;
  }
}

// Subagent messages (emitted while a Task tool call runs) carry the parent
// Task's tool_use id. The UI uses this to nest them under the Task row and to
// keep subagent deltas out of the top-level streaming buffer.
/** Feed a top-level stream event's tool-input pieces to the widget drafts. */
function trackClaudeWidgetDraft(message: SDKMessage, drafts: WidgetDraftTracker, blocks: Map<number, string>): void {
  if (message.type !== 'stream_event' || getParentToolUseId(message)) return;
  trackMessagesStreamEvent((message as { event?: Record<string, unknown> }).event, drafts, blocks);
}

function getParentToolUseId(message: SDKMessage): string | null {
  const raw = (message as { parent_tool_use_id?: unknown }).parent_tool_use_id;
  return typeof raw === 'string' && raw.length > 0 ? raw : null;
}
