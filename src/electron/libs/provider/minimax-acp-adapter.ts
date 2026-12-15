import { splitJoinedAnswer } from '../../../shared/question-answers';
import { getWorkflowSessionPolicy } from '../workflow/session-hooks';
import { getSessionReaderHttpConfig, SESSION_MCP_SERVER_NAME } from '../session-http-server';
import { isMainBotToolName } from '../../../shared/main-bot';
import { isMainBotSession } from '../main-bot/tools';
import { createBrowserUseSessionMcpDescriptor } from '../browser-use-http-server';
import { BROWSER_USE_SERVER_NAME, finishBrowserUseTurn } from '../browser-use';
import { isBrowserUseEnabled } from '../browser-use-permissions';
import { setBrowserUseSessionFullAccess } from '../browser-use-consent';
import { browserManager } from '../../browserManager';
import { createGrokAcpHttpMcpServer } from './grok-acp-mcp';
import { createComputerUseAcpEntry, gatewayApprovalOption } from '../computer-use/provider-mcp';
import type { ComputerUseMcpDescriptor } from '../computer-use/mcp-bridge';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { EventEmitter } from 'events';
import { readdirSync, readFileSync, statSync } from 'fs';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { buildMinimaxEnv, getMinimaxModelConfig, minimaxDataDir, resolveMinimaxBinary } from '../minimax-cli';
import { addAgentCost, costFields, emptyCostDetails } from '../agent-cost';
import { AcpJsonRpcClient, type AcpJsonRpcIncomingRequest } from './acp-json-rpc-client';
import { aegisAcpClientInfo } from './acp-client-info';
import { matchMinimaxModelId, parseMinimaxModelId } from '../../../shared/minimax-model';
import type {
  ProviderAdapter,
  ProviderAdapterCapabilities,
  ProviderKind,
  ProviderRuntimeEvent,
  ProviderSendTurnInput,
  ProviderSession,
  ProviderSessionStartInput,
  ProviderSessionStatus,
} from './types';
import type {
  AcpPermissionInput,
  AcpPermissionOption,
  AskUserQuestionInput,
  Attachment,
  MinimaxPermissionMode,
  PermissionResult,
  PlanStepStatus,
  ProviderComposerCapabilities,
  ProviderCostDetails,
  ProviderListSkillsInput,
  ProviderListSkillsResult,
  QuestionAnswerSelection,
} from '../../../shared/types';

/**
 * MiniMax Code over ACP (`mcode acp`, JSON-RPC on stdio). Verified against
 * mcode 0.6.12 and 0.8.4:
 * - The client advertises no fs/terminal capabilities, so mcode reads, edits
 *   and runs commands itself and reports each call as tool_call updates
 *   (followed by a burst of empty updates while the input streams).
 * - Model, thinking effort and permission mode are session config options;
 *   plan is the `plan` session mode. All apply live, without a respawn. The
 *   permission mode is process-scoped, which is one session here.
 * - session/resume reattaches without replaying the transcript.
 * - A tool approval's toolCall carries its own id (`perm_…`), not the id of
 *   the tool_call it gates; its name, title and rawInput are self-contained.
 * - Questions (and plan-mode plan reviews) arrive as form elicitations.
 * - Steering a running turn is the `mcode/session/steer` extension (text only).
 * - Prompt results carry the turn's token usage from 0.7.6 on, and none
 *   before: then, for a stopped turn, and always for the cost (priced request
 *   by request), tokens are summed from the session's messages.jsonl.
 *   usage_update only reports context occupancy.
 * - A model is named `m:<provider>:<model>:v:<variant>` up to 0.8.2 and
 *   `<provider>/<model>[#<variant>]` from 0.8.3, which still takes the old
 *   spelling as input. Either may be asked of either mcode.
 * - mcode names a session after its first reply (`session_info_update.title`,
 *   which lands a moment after the prompt response).
 * - A subagent (`task` tool) runs in a session of its own. Clients that opt in
 *   to mcode's extensions get the member list as `mcode/session/delegation_update`;
 *   0.7.8+ serves a member's transcript (`mcode/session/delegation/transcript`,
 *   newest page first, at most 100 messages a page). A finished `task` call
 *   names its session in `rawOutput.details.sub_session_id`.
 * - A replaced model is announced as an ordinary answer chunk (`Model
 *   replacement: requested …, served by …`); the prompt response names the
 *   model that answered.
 * - session/fork copies a stored session into a new one that outlives the
 *   process that made it.
 */

type PromptBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; mimeType: string; data: string };

type MinimaxSessionUpdate = Record<string, unknown> & { sessionUpdate?: unknown };

interface MinimaxToolCall {
  name: string;
  title: string;
  input: Record<string, unknown>;
  createdAt: number;
  output: string;
  settled: boolean;
}

interface MinimaxTurn {
  startedAt: number;
  /** Size of the session's messages.jsonl when the prompt went out: the turn's records follow it. */
  logOffset: number;
  /** A stop already counted this turn's logged usage as unreported. */
  accounted?: boolean;
  /** Set once session/prompt is written; only then can mcode take a steer. */
  promptSent: boolean;
  /** What the prompt response reported for the turn (mcode 0.7.6+). */
  reported?: MinimaxPromptUsage;
  refused: boolean;
  error?: Error;
  done: Promise<void>;
  resolveDone: () => void;
}

interface ActiveMinimaxSession {
  threadId: string;
  providerSessionId: string;
  status: ProviderSessionStatus;
  cwd: string;
  model?: string;
  /**
   * The model a fresh ACP session starts on: what an empty (Default) request
   * returns to. A resumed session reports its saved model instead, so its
   * default comes from the catalog; null once that read came back empty.
   */
  defaultModel?: string | null;
  /** Model values this session's config select offers (empty until known). */
  modelIds: Set<string>;
  /** Last requested model the session rejected; not retried every turn. */
  rejectedModel?: string;
  /** Current `thinkingEffort` and the efforts the current model offers. */
  effort?: string;
  effortIds: Set<string>;
  /** Effort the composer asked for; reconciled before every turn. */
  requestedEffort?: string;
  /** Session mode (`default` | `plan`) and permission config mcode last reported. */
  currentMode?: string;
  currentPermission?: string;
  /** Mode the composer asked for; reconciled before every turn. */
  permissionMode?: MinimaxPermissionMode;
  imagePrompts: boolean;
  proc: ChildProcessWithoutNullStreams;
  rpc: AcpJsonRpcClient;
  disposeMcp: () => void;
  currentAssistant?: { uuid: string; text: string; createdAt: number; blockIndex: number };
  currentThinking?: { uuid: string; thinking: string; createdAt: number; blockIndex: number };
  nextBlockIndex: number;
  lastCommandsSignature?: string;
  toolCalls: Map<string, MinimaxToolCall>;
  turn?: MinimaxTurn;
  /** Settles when the latest queued turn has ended; turns never overlap. */
  turnChain: Promise<void>;
  /** A plan_update arrived: the next elicitation is that plan's review. */
  pendingPlan?: string;
  /** Last plan shown in the transcript; mcode may resend it unchanged. */
  lastPlan?: string;
  /** Last session title mcode reported. */
  lastTitle?: string;
  /** The model that answered the latest turn, when mcode replaced the one asked for. */
  servedModel?: string;
  /** This mcode serves a subagent's transcript (`mcode/session/delegation/transcript`). */
  transcripts: boolean;
  /** When this adapter session began: subagents older than it ran in earlier, counted turns. */
  attachedAt: number;
  /** Subagent sessions of this session, by their own session id. */
  delegates: Map<string, MinimaxDelegate>;
  /** Task calls a subagent session is already shown under. */
  boundTaskCalls: Set<string>;
  /** Resolved messages.jsonl of this session (usage source). */
  messagesFile?: string;
  /** mcode exited outside a stop; the next turn reconnects and resumes. */
  dead?: boolean;
  /** Sends waiting behind the running turn (not steered into it). */
  queued: number;
  /** Steer requests awaiting mcode's answer; a rejected one queues a turn. */
  steering: number;
  /** An ended turn whose usage is still being read: a stop accounts for it. */
  finalizing?: MinimaxTurn;
  /** The process a reconnect is starting, so a stop can kill it mid-start. */
  connectingProc?: ChildProcessWithoutNullStreams;
  /**
   * The batch of turns not yet reported: each ending turn adds its own usage,
   * and the batch's one result goes out once no turn runs, is queued or may
   * still queue (a steer awaiting mcode). The session never reads idle while
   * a queued turn runs.
   */
  carry?: { startedAt: number; refused: boolean; error?: Error; usage: MinimaxTurnUsage | null };
}

/** A subagent's session (a member of the session's delegation). */
interface MinimaxDelegate {
  sessionId: string;
  parentSessionId: string;
  agentName: string;
  task: string;
  status: string;
  /** The Task tool_use it runs for, once that is known: its trace nests there. */
  toolUseId?: string;
  /** Transcript items already in the trace, by key: what was shown, and when. */
  shown: Map<string, { value: string; createdAt: number }>;
  /** Task calls in its own transcript: its own subagents nest under these. */
  taskCalls: Map<string, { description: string; agentName: string }>;
  lastCreatedAt: number;
  polling: boolean;
  repoll: boolean;
  /** When mcode says it was created (0 when only its Task result named it). */
  createdAtMs: number;
  /** Reads in a row that brought nothing new: a quiet subagent is read less often. */
  quietPolls: number;
  /** Reads in a row that failed: after a few, its transcript is left alone. */
  failedPolls: number;
  /** From an earlier run of the session: its log is counted from where it stands once found. */
  baseline: boolean;
  timer?: ReturnType<typeof setTimeout>;
  /** Its messages.jsonl and how much of it is already counted as usage. */
  messagesFile?: string;
  lookedForLogAt?: number;
  logOffset: number;
}

/** An in-flight startSession; stop/dispose cancel it and kill its process. */
interface PendingStart {
  cancelled: boolean;
  proc?: ChildProcessWithoutNullStreams;
}

interface MinimaxConnection {
  proc: ChildProcessWithoutNullStreams;
  rpc: AcpJsonRpcClient;
  binding: SessionBinding;
  disposeMcp: () => void;
  imagePrompts: boolean;
  /** mcode serves subagent transcripts. */
  transcripts: boolean;
  providerSessionId: string;
  sessionRecord: Record<string, unknown> | null;
  /** Opened with session/new (not session/resume). */
  fresh: boolean;
}

/** Startup state that arrives before the session is bound, applied once it is. */
interface SessionBinding {
  session?: ActiveMinimaxSession;
  /**
   * The Computer use entry this process was handed for its session, if any:
   * what shows that a tool it calls `aegis-computer-use` is the gateway's.
   */
  computerUse?: ComputerUseMcpDescriptor;
  commands?: MinimaxSessionUpdate;
  usage?: MinimaxSessionUpdate;
}

const CAPABILITIES: ProviderAdapterCapabilities = {
  sessionModelSwitch: true,
  skillDiscovery: false,
  pluginDiscovery: false,
  mcpServers: false,
  imageAttachments: true,
  forkThread: true,
  compactThread: false,
  planMode: true,
};

const MINIMAX_PERMISSION_MODES: ReadonlyArray<MinimaxPermissionMode> = ['default', 'auto', 'bypassPermissions', 'plan'];

/** mcode's extension set, and the methods of it used here. */
const MINIMAX_EXTENSIONS = 'minimax-code/extensions';
const DELEGATION_UPDATE = 'mcode/session/delegation_update';
const DELEGATION_TRANSCRIPT = 'mcode/session/delegation/transcript';
/** A page is at most 100 messages (mcode rejects more). */
const DELEGATE_PAGE_SIZE = 100;
/** Pages read back when a subagent's trace starts late; later reads take the newest only. */
const DELEGATE_MAX_PAGES = 5;
/** How often a running subagent's transcript is read again, and once it has been quiet for a while. */
const DELEGATE_POLL_MS = 1500;
const DELEGATE_QUIET_POLL_MS = 10_000;
const DELEGATE_QUIET_AFTER = 20;
/** A subagent that stays "running" and silent this many reads on is no longer read (about half an hour). */
const DELEGATE_GIVE_UP_AFTER = 200;
/** Failed reads in a row after which a subagent's transcript is left alone. */
const DELEGATE_MAX_FAILED_POLLS = 5;
/** A subagent is created once its Task call runs; mcode's clock and this one are the same machine's. */
const DELEGATE_BIND_SLACK_MS = 5000;
/** How long a subagent log that was not found is left before it is looked for again. */
const DELEGATE_LOG_LOOKUP_MS = 5000;
/**
 * mcode asks for a plan review from inside the turn that wrote the plan, and
 * ends that turn about 100 ms later. An approval that reaches mcode 0.8.4
 * before then leaves its follow-up ("Implement this plan") queued and never
 * run, with the prompt open until mcode's own ten-minute limit (observed
 * live; an answer a few seconds later runs it at once). No person answers
 * that fast, but an automatic answer can.
 */
const PLAN_REVIEW_SETTLE_MS = 1200;
/** A fork is a local copy; a cold mcode start is most of the wait. */
const FORK_TIMEOUT_MS = 60_000;
/** How mcode words a replaced model inside the answer (0.7.8+). */
const MODEL_REPLACEMENT = /^Model replacement: requested (\S+), served by (\S+?)(?: \(.+\))?\.$/;

/**
 * mcode's builtin tools mapped to the Claude-shaped names the transcript
 * renders richly; their arguments are adapted in minimaxToolInput.
 */
const MINIMAX_TOOL_NAMES: Record<string, string> = {
  bash: 'Bash',
  read: 'Read',
  write: 'Write',
  edit: 'Edit',
  grep: 'Grep',
  glob: 'Glob',
  todowrite: 'TodoWrite',
  task: 'Task',
  web_search: 'WebSearch',
  web_fetch: 'WebFetch',
};

/** Fallback by ACP tool kind for tools mcode names differently. */
const ACP_KIND_TOOL_NAMES: Record<string, string> = {
  execute: 'Bash',
  read: 'Read',
  edit: 'Edit',
  search: 'Grep',
  fetch: 'WebFetch',
};

// ── Helpers ────────────────────────────────────────────────────────────────

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function getRecord(value: unknown): Record<string, unknown> | null {
  return isObject(value) ? value : null;
}

function getString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function getArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function getNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** Open set: valid efforts differ per model and come from mcode itself. */
export function normalizeMinimaxThinkingEffort(value: unknown): string | undefined {
  return typeof value === 'string' && /^[a-z0-9_-]{1,32}$/i.test(value.trim()) ? value.trim() : undefined;
}

export function normalizeMinimaxPermissionMode(value: unknown): MinimaxPermissionMode | undefined {
  return typeof value === 'string' && MINIMAX_PERMISSION_MODES.includes(value as MinimaxPermissionMode)
    ? (value as MinimaxPermissionMode)
    : undefined;
}

function findConfigOption(configOptions: unknown, id: string, category: string): Record<string, unknown> | null {
  for (const option of getArray(configOptions)) {
    const record = getRecord(option);
    if (record && (getString(record.id) === id || getString(record.category) === category)) return record;
  }
  return null;
}

function extractConfigValue(configOptions: unknown, id: string, category = id): string | undefined {
  return getString(findConfigOption(configOptions, id, category)?.currentValue) || undefined;
}

function extractOptionValues(option: Record<string, unknown> | null): Set<string> {
  const ids = new Set<string>();
  const visit = (entries: unknown): void => {
    for (const entry of getArray(entries)) {
      const record = getRecord(entry);
      if (!record) continue;
      if (Array.isArray(record.options)) visit(record.options);
      else if (getString(record.value)) ids.add(getString(record.value));
    }
  };
  visit(option?.options);
  return ids;
}

function extractModelIds(configOptions: unknown): Set<string> {
  return extractOptionValues(findConfigOption(configOptions, 'model', 'model'));
}

/** `found: false` in a full option list means the model has no effort control. */
function extractEfforts(configOptions: unknown): { found: boolean; current?: string; ids: Set<string> } {
  const option = findConfigOption(configOptions, 'thinkingEffort', 'thought_level');
  if (!option) return { found: false, ids: new Set() };
  return { found: true, current: getString(option.currentValue) || undefined, ids: extractOptionValues(option) };
}

function extractTextContent(content: unknown): string {
  if (typeof content === 'string') return content;
  const record = getRecord(content);
  if (!record) return '';
  if (typeof record.text === 'string') return record.text;
  const nested = getRecord(record.content);
  return typeof nested?.text === 'string' ? nested.text : '';
}

/**
 * Tool output: rawOutput.content is what the tool returned. ACP `content`
 * holds previews instead (a write's file text), so it is only a fallback.
 */
function extractToolOutput(update: MinimaxSessionUpdate): string {
  const raw = getArray(getRecord(update.rawOutput)?.content)
    .map((item) => extractTextContent(item))
    .filter(Boolean)
    .join('\n');
  if (raw) return raw;
  return getArray(update.content)
    .map((item) => {
      const record = getRecord(item);
      return record?.type === 'content' ? extractTextContent(record.content) : '';
    })
    .filter(Boolean)
    .join('\n');
}

export function minimaxToolName(update: Record<string, unknown>): string {
  const name = getString(update.name).trim();
  if (name) return MINIMAX_TOOL_NAMES[name] || name;
  return ACP_KIND_TOOL_NAMES[getString(update.kind)] || getString(update.title) || 'MiniMaxTool';
}

/**
 * mcode's arguments → the field names the Claude-shaped cards read. Files are
 * `path` (cards read file_path); an edit is `{ path, edits: [{ oldText, newText }] }`,
 * whose single-replacement form also gets old_string/new_string.
 */
export function minimaxToolInput(name: string, rawInput: Record<string, unknown>): Record<string, unknown> {
  const input: Record<string, unknown> = { ...rawInput };
  if ((name === 'Read' || name === 'Write' || name === 'Edit') && typeof input.path === 'string' && input.file_path === undefined) {
    input.file_path = input.path;
  }
  if (name === 'Edit' && Array.isArray(input.edits) && input.edits.length === 1) {
    const edit = getRecord(input.edits[0]);
    if (edit && typeof edit.oldText === 'string' && typeof edit.newText === 'string') {
      input.old_string = edit.oldText;
      input.new_string = edit.newText;
    }
  }
  // The trace names a subagent by `subagent_type`; mcode calls it `agent_name`.
  if (name === 'Task' && typeof input.agent_name === 'string' && input.agent_name.trim() && input.subagent_type === undefined) {
    input.subagent_type = input.agent_name;
  }
  if (name === 'TodoWrite' && Array.isArray(input.todos)) {
    input.todos = input.todos.map((todo) => {
      const record = getRecord(todo);
      if (!record) return todo;
      // Claude's statuses have no "cancelled"; a dropped task reads as done.
      const status = getString(record.status) === 'cancelled' ? 'completed' : record.status;
      return { ...record, status, activeForm: record.activeForm ?? record.content };
    });
  }
  return input;
}

// ── Elicitation (questionnaire / plan review) ──────────────────────────────

interface MinimaxElicitationQuestion {
  /** Property key in requestedSchema — the reply's content key. */
  key: string;
  /** Unique within the request: the card returns answers keyed by it. */
  question: string;
  header?: string;
  /** label = what the card shows; value = the option id sent back (schema const). */
  options: Array<{ label: string; value: string; description?: string }>;
  multiSelect: boolean;
  /** `<key>__other` free-text field accompanying a choice question. */
  otherKey?: string;
  valueType: 'string' | 'boolean' | 'number';
}

export interface MinimaxElicitation {
  message: string;
  questions: MinimaxElicitationQuestion[];
}

function schemaChoices(schema: Record<string, unknown> | null): MinimaxElicitationQuestion['options'] {
  const listed = getArray(schema?.oneOf).length ? getArray(schema?.oneOf) : getArray(schema?.anyOf);
  const choices = listed
    .map((entry) => {
      const record = getRecord(entry);
      const value = record && record.const !== undefined ? String(record.const) : '';
      if (!value) return null;
      const label = getString(record?.title).trim() || value;
      const description = getString(record?.description).trim();
      return { label, value, ...(description ? { description } : {}) };
    })
    .filter((choice): choice is MinimaxElicitationQuestion['options'][number] => Boolean(choice));
  if (choices.length > 0) return choices;
  return getArray(schema?.enum).map((value) => ({ label: String(value), value: String(value) }));
}

/**
 * ACP form elicitation → card questions. mcode sends one property per step:
 * single choice as a string with oneOf (const = option id, title = label),
 * multi-select as an array whose items list anyOf, free text as a bare
 * string, and a choice that also takes free text gets a `<key>__other` field.
 */
export function parseMinimaxElicitation(params: unknown): MinimaxElicitation | null {
  const record = getRecord(params);
  if (!record || (record.mode !== undefined && record.mode !== 'form')) return null;
  const properties = getRecord(getRecord(record.requestedSchema)?.properties);
  if (!properties) return null;
  const message = getString(record.message).trim();
  const keys = Object.keys(properties);
  // mcode names it `<key>__other`, padded with `_` if that key is taken.
  const baseOf = (key: string) => /^(.+?)__other_*$/.exec(key)?.[1];
  const otherKeys = new Set(keys.filter((key) => {
    const base = baseOf(key);
    return base !== undefined && keys.includes(base);
  }));
  const used = new Set<string>();
  const questions: MinimaxElicitationQuestion[] = [];
  for (const key of keys) {
    if (otherKeys.has(key)) continue;
    const schema = getRecord(properties[key]);
    if (!schema) continue;
    const type = getString(schema.type);
    const title = getString(schema.title).trim();
    let question = title || getString(schema.description).trim() || message || key;
    if (used.has(question)) question = `${question} (${key})`;
    used.add(question);
    const multiSelect = type === 'array';
    const options =
      type === 'boolean'
        ? [{ label: 'Yes', value: 'true' }, { label: 'No', value: 'false' }]
        : schemaChoices(multiSelect ? getRecord(schema.items) : schema);
    const otherKey = keys.find((candidate) => otherKeys.has(candidate) && baseOf(candidate) === key);
    questions.push({
      key,
      question,
      ...(title && message && message !== title ? { header: message } : {}),
      options,
      multiSelect,
      ...(otherKey ? { otherKey } : {}),
      valueType: type === 'boolean' ? 'boolean' : type === 'number' || type === 'integer' ? 'number' : 'string',
    });
  }
  return questions.length > 0 ? { message, questions } : null;
}

/**
 * Card answers (keyed by question text; multi-select and "Other" text
 * comma-joined) → the reply's typed content. Option labels map back to their
 * ids; what remains is the user's own text, which goes to the question's
 * `__other` field when it has one.
 */
/**
 * Card answers → the reply's typed content. `structured` (the card's
 * questionAnswers) carries the exact option labels and the "Other" text, so
 * either may contain commas; without it, the comma-joined `answers` string is
 * split back (splitJoinedAnswer).
 */
export function buildMinimaxElicitationContent(
  elicitation: MinimaxElicitation,
  answers: Record<string, string>,
  structured?: Record<string, QuestionAnswerSelection>
): Record<string, string | string[] | boolean | number> {
  const content: Record<string, string | string[] | boolean | number> = {};
  for (const question of elicitation.questions) {
    const picked = structured?.[question.question];
    const raw = picked
      ? [...picked.selected, ...(picked.other ? [picked.other] : [])].join(',').trim()
      : (answers[question.question] || '').trim();
    if (!raw) continue;
    if (question.valueType === 'boolean') {
      content[question.key] = /^(yes|true)$/i.test(picked ? picked.selected[0] ?? picked.other ?? '' : raw);
      continue;
    }
    if (question.options.length === 0) {
      const text = picked ? (picked.other ?? picked.selected.join(',')).trim() : raw;
      const asNumber = Number(text);
      content[question.key] = question.valueType === 'number' && Number.isFinite(asNumber) ? asNumber : text;
      continue;
    }
    const byLabel = new Map(question.options.map((option) => [option.label, option.value]));
    const answer = picked
      ? { selected: picked.selected.filter((label) => byLabel.has(label)), other: picked.other?.trim() || '' }
      : splitJoinedAnswer(raw, [...byLabel.keys()]);
    const selected = answer.selected.map((label) => byLabel.get(label) as string);
    const custom = answer.other;
    if (question.multiSelect) {
      content[question.key] = selected;
    } else if (selected[0]) {
      content[question.key] = selected[0];
    }
    if (custom) {
      if (question.otherKey) content[question.otherKey] = custom;
      else if (!question.multiSelect && content[question.key] === undefined) content[question.key] = custom;
    }
  }
  return content;
}

function attachmentText(attachment: Attachment): string {
  return attachment.previewText?.trim()
    ? `Attachment: ${attachment.name}\nPath: ${attachment.path}\n\n${attachment.previewText}`
    : `Attachment available on disk: ${attachment.path}`;
}

function buildPromptBlocks(prompt: string, attachments: Attachment[] | undefined, imagePrompts: boolean): PromptBlock[] {
  const blocks: PromptBlock[] = [];
  if (prompt.trim()) {
    blocks.push({ type: 'text', text: prompt });
  }
  for (const attachment of attachments || []) {
    if (attachment.kind === 'image' && imagePrompts) {
      try {
        blocks.push({
          type: 'image',
          mimeType: attachment.mimeType || 'image/png',
          data: readFileSync(attachment.path).toString('base64'),
        });
      } catch {
        blocks.push({ type: 'text', text: `Image attachment could not be read: ${attachment.path}` });
      }
      continue;
    }
    blocks.push({ type: 'text', text: attachmentText(attachment) });
  }
  return blocks;
}

/** A steer is text only: attachments ride along as their on-disk paths. */
function buildSteerText(prompt: string, attachments?: Attachment[]): string {
  return [prompt.trim(), ...(attachments || []).map(attachmentText)].filter(Boolean).join('\n\n');
}

/** mcode stores a session under `<date>/<time>-session_<base64url(sessionId)>/`. */
export function findMinimaxMessagesFile(sessionId: string, root = path.join(minimaxDataDir(), 'v2', 'sessions')): string | null {
  const suffix = `-session_${Buffer.from(sessionId).toString('base64url')}`;
  const list = (dir: string): string[] => {
    try {
      return readdirSync(dir).sort().reverse();
    } catch {
      return [];
    }
  };
  for (const year of list(root)) {
    for (const month of list(path.join(root, year))) {
      for (const day of list(path.join(root, year, month))) {
        const dayDir = path.join(root, year, month, day);
        const match = list(dayDir).find((name) => name.endsWith(suffix));
        if (match) return path.join(dayDir, match, 'messages.jsonl');
      }
    }
  }
  return null;
}

export interface MinimaxTurnUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalTokens: number;
  cost: ProviderCostDetails;
  model?: string;
  /** The last logged request ended the turn (not a tool-use step). */
  settled: boolean;
}

/**
 * Sums every assistant message of the turn (those stamped at or after its
 * start). Each message is one model request and is priced on its own, so
 * M3's per-request 512K tier applies correctly. mcode prices requests from
 * its local model config, which carries no rates for MiniMax's own models
 * (`cost.total` is 0), so only a positive cost counts as reported; the rest
 * is estimated from MiniMax's list price. Models served by a custom provider
 * are never priced as MiniMax's.
 */
export function sumMinimaxTurnUsage(jsonl: string, since: number): MinimaxTurnUsage | null {
  const usage: MinimaxTurnUsage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    totalTokens: 0,
    cost: emptyCostDetails(),
    settled: false,
  };
  let found = false;
  for (const line of jsonl.split('\n')) {
    if (!line.trim()) continue;
    let message: Record<string, unknown> | null = null;
    try {
      message = getRecord(getRecord(JSON.parse(line))?.message);
    } catch {
      continue;
    }
    if (!message || message.role !== 'assistant' || getNumber(message.timestamp) < since) continue;
    const reported = getRecord(message.usage);
    if (!reported) continue;
    found = true;
    usage.inputTokens += getNumber(reported.input);
    usage.outputTokens += getNumber(reported.output);
    usage.cacheReadTokens += getNumber(reported.cacheRead);
    usage.cacheWriteTokens += getNumber(reported.cacheWrite);
    usage.totalTokens +=
      getNumber(reported.totalTokens) ||
      getNumber(reported.input) + getNumber(reported.output) + getNumber(reported.cacheRead) + getNumber(reported.cacheWrite);
    const reportedCost = getNumber(getRecord(reported.cost)?.total);
    const official = /^minimax/i.test(getString(message.provider));
    addAgentCost(usage.cost, 'minimax', official ? getString(message.model) : '', {
      input_tokens: getNumber(reported.input),
      output_tokens: getNumber(reported.output),
      cache_read_input_tokens: getNumber(reported.cacheRead),
      cache_creation_input_tokens: getNumber(reported.cacheWrite),
    }, reportedCost > 0 ? reportedCost : undefined, getNumber(message.timestamp), true);
    if (getString(message.model)) usage.model = getString(message.model);
    usage.settled = !/^tool/i.test(getString(message.stopReason));
  }
  return found ? usage : null;
}

/** Sums two turns' usage (either may be absent) into the batch's. */
export function addMinimaxTurnUsage(total: MinimaxTurnUsage | null, turn: MinimaxTurnUsage | null): MinimaxTurnUsage | null {
  if (!turn) return total;
  if (!total) return { ...turn, cost: { ...turn.cost } };
  return {
    inputTokens: total.inputTokens + turn.inputTokens,
    outputTokens: total.outputTokens + turn.outputTokens,
    cacheReadTokens: total.cacheReadTokens + turn.cacheReadTokens,
    cacheWriteTokens: total.cacheWriteTokens + turn.cacheWriteTokens,
    totalTokens: total.totalTokens + turn.totalTokens,
    cost: {
      reportedUsd: total.cost.reportedUsd + turn.cost.reportedUsd,
      estimatedUsd: total.cost.estimatedUsd + turn.cost.estimatedUsd,
      reportedCount: total.cost.reportedCount + turn.cost.reportedCount,
      estimatedCount: total.cost.estimatedCount + turn.cost.estimatedCount,
      unpricedCount: total.cost.unpricedCount + turn.cost.unpricedCount,
      unpricedTokens: (total.cost.unpricedTokens ?? 0) + (turn.cost.unpricedTokens ?? 0),
    },
    model: turn.model ?? total.model,
    settled: turn.settled,
  };
}

/** What a prompt response says of its turn (mcode 0.7.6+): its tokens and the model that answered. */
export interface MinimaxPromptUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalTokens: number;
  /** The model that answered (`MiniMax-M4`) and the provider serving it. */
  model?: string;
  providerId?: string;
}

/** The model a prompt response says answered, as `<provider>/<model>`. */
export function minimaxServedModel(result: unknown): { providerId: string; modelId: string } | null {
  const model = getRecord(getRecord(getRecord(getRecord(result)?._meta)?.['minimax-code/turn'])?.model);
  const providerId = getString(model?.providerId).trim();
  const modelId = getString(model?.modelId).trim();
  return providerId && modelId ? { providerId, modelId } : null;
}

/**
 * The usage in a prompt response. Null from an mcode that reports none
 * (before 0.7.6), and when mcode itself marks the figures incomplete: the
 * session log is then the only source.
 */
export function parseMinimaxPromptUsage(result: unknown): MinimaxPromptUsage | null {
  const record = getRecord(result);
  const usage = getRecord(record?.usage);
  const turn = getRecord(getRecord(record?._meta)?.['minimax-code/turn']);
  if (!usage || turn?.usageIncomplete === true) return null;
  if (typeof usage.inputTokens !== 'number' || typeof usage.outputTokens !== 'number') return null;
  const inputTokens = getNumber(usage.inputTokens);
  const outputTokens = getNumber(usage.outputTokens);
  const cacheReadTokens = getNumber(usage.cachedReadTokens);
  const cacheWriteTokens = getNumber(usage.cachedWriteTokens);
  const served = minimaxServedModel(result);
  return {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    totalTokens: getNumber(usage.totalTokens) || inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens,
    ...(served ? { model: served.modelId, providerId: served.providerId } : {}),
  };
}

/** What the report counts beyond the log, by kind of token (negative where the log holds more). */
function unloggedTokens(reported: MinimaxPromptUsage, logged: MinimaxTurnUsage | null) {
  return {
    input_tokens: reported.inputTokens - (logged?.inputTokens ?? 0),
    output_tokens: reported.outputTokens - (logged?.outputTokens ?? 0),
    cache_read_input_tokens: reported.cacheReadTokens - (logged?.cacheReadTokens ?? 0),
    cache_creation_input_tokens: reported.cacheWriteTokens - (logged?.cacheWriteTokens ?? 0),
  };
}

/** The log holds every token the response reported for the turn. */
function logCovers(reported: MinimaxPromptUsage, logged: MinimaxTurnUsage | null): boolean {
  return Boolean(logged) && Object.values(unloggedTokens(reported, logged)).every((count) => count <= 0);
}

/**
 * A turn's usage from its two sources: what mcode reported for it in the
 * prompt response, and the requests its session log holds. The cost needs
 * every request on its own (M3's rate depends on one request's size), which
 * only the log has. So when the log holds all the response reported (or more:
 * a request mcode made in the session without counting it to the turn), the
 * log is the answer as it stands; when it trails, the tokens are the reported
 * ones, its requests keep their price and the rest is priced as one request;
 * when the two disagree otherwise, the reported total is priced as one.
 */
export function resolveMinimaxTurnUsage(reported: MinimaxPromptUsage | null, logged: MinimaxTurnUsage | null): MinimaxTurnUsage | null {
  if (!reported) return logged;
  if (logCovers(reported, logged)) return logged;
  const priced = reported.providerId && /^minimax/i.test(reported.providerId) ? reported.model ?? '' : '';
  const rest = unloggedTokens(reported, logged);
  const trails = Boolean(logged) && Object.values(rest).every((count) => count >= 0);
  const cost = trails && logged ? { ...logged.cost } : emptyCostDetails();
  addAgentCost(
    cost,
    'minimax',
    priced,
    trails
      ? rest
      : {
          input_tokens: reported.inputTokens,
          output_tokens: reported.outputTokens,
          cache_read_input_tokens: reported.cacheReadTokens,
          cache_creation_input_tokens: reported.cacheWriteTokens,
        },
    undefined,
    Date.now(),
    false
  );
  return {
    inputTokens: reported.inputTokens,
    outputTokens: reported.outputTokens,
    cacheReadTokens: reported.cacheReadTokens,
    cacheWriteTokens: reported.cacheWriteTokens,
    totalTokens: reported.totalTokens,
    cost,
    model: reported.model ?? logged?.model,
    settled: true,
  };
}

function terminateProcess(proc: ChildProcessWithoutNullStreams): void {
  if (proc.exitCode !== null || proc.signalCode !== null) return;
  proc.kill('SIGTERM');
  const killTimer = setTimeout(() => {
    if (proc.exitCode === null && proc.signalCode === null) {
      proc.kill('SIGKILL');
    }
  }, 500);
  killTimer.unref?.();
  proc.once('exit', () => clearTimeout(killTimer));
}

// ── Adapter ────────────────────────────────────────────────────────────────

export class MinimaxAcpAdapter implements ProviderAdapter {
  readonly provider: ProviderKind = 'minimax';
  readonly displayName = 'MiniMax Code';
  readonly capabilities = CAPABILITIES;
  readonly events = new EventEmitter();

  private sessions = new Map<string, ActiveMinimaxSession>();
  /** The account's default model, for sessions mcode resumed. A parameter so tests need no probe. */
  private readonly readDefaultModel: () => Promise<string | null>;
  /** Tool approvals and questions (elicitation/create) awaiting the UI. */
  private pendingPermissions = new Map<
    string,
    {
      threadId: string;
      rpc: AcpJsonRpcClient;
      request: AcpJsonRpcIncomingRequest;
    } & (
      | { kind: 'permission'; options: AcpPermissionOption[] }
      | { kind: 'elicitation'; elicitation: MinimaxElicitation; planReview: boolean; receivedAt: number }
    )
  >();
  /** The least time a plan review stays unanswered (see respondToRequest). */
  private readonly planReviewSettleMs: number;

  private starting = new Map<string, PendingStart>();

  constructor(options: { readDefaultModel?: () => Promise<string | null>; planReviewSettleMs?: number } = {}) {
    this.readDefaultModel = options.readDefaultModel ?? (async () => (await getMinimaxModelConfig()).defaultModel);
    this.planReviewSettleMs = options.planReviewSettleMs ?? PLAN_REVIEW_SETTLE_MS;
  }

  /**
   * Spawns `mcode acp`, initializes it and opens (or resumes) the ACP session.
   * `guard` runs after every await and throws once the start was cancelled;
   * every failure path kills the process it spawned.
   */
  private async connect(
    threadId: string,
    cwd: string,
    resumeSessionId: string | undefined,
    guard: (proc?: ChildProcessWithoutNullStreams) => void
  ): Promise<MinimaxConnection> {
    const binary = await resolveMinimaxBinary();
    guard();
    if (!binary) {
      throw new Error('MiniMax Code CLI was not found. Install MiniMax Code or set MINIMAX_CLI_PATH.');
    }

    const proc = spawn(binary, ['acp'], {
      cwd,
      env: buildMinimaxEnv(),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (chunk) => {
      const text = String(chunk).trim();
      if (text) console.warn('[MiniMax Code ACP]', text);
    });

    const binding: SessionBinding = {};
    let rpc!: AcpJsonRpcClient;
    rpc = new AcpJsonRpcClient(
      proc,
      (method, params) => this.handleNotification(binding, method, params),
      (request) => this.handleRequest(binding, rpc, request),
      (line, error) => {
        console.warn('[MiniMax Code ACP] failed to parse stdout line', { line, error: error.message });
      }
    );

    let disposeMcp = () => {};
    const fail = (error: unknown): never => {
      disposeMcp();
      terminateProcess(proc);
      throw error instanceof Error ? error : new Error(String(error));
    };
    const step = async <T>(work: Promise<T>): Promise<T> => {
      let value: T;
      try {
        value = await work;
      } catch (error) {
        return fail(error);
      }
      try {
        guard(proc);
      } catch (error) {
        return fail(error);
      }
      return value;
    };
    await step(Promise.resolve());

    const initialized = getRecord(
      await step(
        rpc.request('initialize', {
          protocolVersion: 1,
          clientInfo: aegisAcpClientInfo(),
          // No fs/terminal: mcode runs its own file and shell tools. Form
          // elicitation carries its questions and plan reviews; `plan` makes
          // it send the plan markdown under review. Opting in to mcode's
          // extensions brings its notifications (the subagent list).
          clientCapabilities: { elicitation: { form: {} }, plan: {}, _meta: { [MINIMAX_EXTENSIONS]: true } },
        })
      )
    );
    const imagePrompts =
      getRecord(getRecord(getRecord(initialized?.agentCapabilities)?.promptCapabilities))?.image === true;
    const transcripts = getArray(getRecord(getRecord(initialized?._meta)?.[MINIMAX_EXTENSIONS])?.methods).includes(
      DELEGATION_TRANSCRIPT
    );

    // Aegis's session tools (read_session, start_workflow) and the built-in
    // browser for chat sessions; workflow members get none.
    const mcpServers: unknown[] = [];
    if (!getWorkflowSessionPolicy(threadId)) {
      mcpServers.push(
        createGrokAcpHttpMcpServer(SESSION_MCP_SERVER_NAME, await step(getSessionReaderHttpConfig({ sessionId: threadId })))
      );
      if (isBrowserUseEnabled()) {
        const descriptor = await createBrowserUseSessionMcpDescriptor(threadId).catch(fail);
        // Adopt it before the cancellation check, so a cancelled start disposes it.
        disposeMcp = descriptor.dispose;
        await step(Promise.resolve());
        mcpServers.push(createGrokAcpHttpMcpServer(BROWSER_USE_SERVER_NAME, descriptor));
      }
      // Computer use, when it is on: the gateway's tools, bound to this
      // session for as long as this process lives.
      const computerUse = await step(createComputerUseAcpEntry(threadId, proc));
      if (computerUse) {
        mcpServers.push(computerUse.server);
        binding.computerUse = computerUse.entry;
      }
    }

    let sessionRecord: Record<string, unknown> | null = null;
    let providerSessionId = '';
    if (resumeSessionId) {
      try {
        sessionRecord = getRecord(await rpc.request('session/resume', { sessionId: resumeSessionId, cwd, mcpServers }));
        providerSessionId = resumeSessionId;
      } catch (error) {
        // A session mcode no longer has (deleted, other machine) must not
        // brick the thread: continue in a fresh session.
        console.warn('[MiniMax Code ACP] session/resume failed; starting a new session:', error instanceof Error ? error.message : error);
        binding.commands = undefined;
        binding.usage = undefined;
      }
      await step(Promise.resolve());
    }
    if (!providerSessionId) {
      sessionRecord = getRecord(await step(rpc.request('session/new', { cwd, mcpServers })));
      providerSessionId = getString(sessionRecord?.sessionId);
      if (!providerSessionId) {
        fail(new Error('MiniMax Code ACP did not return a sessionId.'));
      }
    }
    return {
      proc,
      rpc,
      binding,
      disposeMcp,
      imagePrompts,
      transcripts,
      providerSessionId,
      sessionRecord,
      fresh: providerSessionId !== resumeSessionId,
    };
  }

  /** Session config as the (re)opened ACP session reports it. */
  private adoptSessionRecord(session: ActiveMinimaxSession, connection: MinimaxConnection): void {
    const record = connection.sessionRecord;
    const efforts = extractEfforts(record?.configOptions);
    session.model = extractConfigValue(record?.configOptions, 'model');
    if (connection.fresh) session.defaultModel = session.model;
    session.modelIds = extractModelIds(record?.configOptions);
    session.rejectedModel = undefined;
    session.effort = efforts.current;
    session.effortIds = efforts.ids;
    session.currentMode = getString(getRecord(record?.modes)?.currentModeId) || undefined;
    session.currentPermission = extractConfigValue(record?.configOptions, 'permissionMode', '_permission');
  }

  /** Binds a connection to its session: routing, exit handling, startup state. */
  private bindConnection(session: ActiveMinimaxSession, connection: MinimaxConnection): void {
    const { proc, binding } = connection;
    session.proc = proc;
    session.rpc = connection.rpc;
    session.disposeMcp = connection.disposeMcp;
    session.imagePrompts = connection.imagePrompts;
    session.transcripts = connection.transcripts;
    session.dead = false;
    binding.session = session;

    proc.on('exit', () => {
      if (this.sessions.get(session.threadId) !== session || session.proc !== proc) return;
      // Not a stop (that removes the session first): mcode exited on its own.
      // A running turn fails through its rejected RPC; the next send
      // reconnects and resumes rather than writing into a dead pipe.
      session.dead = true;
      session.disposeMcp();
      this.stopDelegatePolls(session);
      this.dismissPermissions(session.threadId);
    });

    if (binding.commands) {
      this.emitAvailableCommands(session, binding.commands);
    }
    if (binding.usage) {
      this.emitTokenUsage(session, binding.usage);
    }
    binding.commands = undefined;
    binding.usage = undefined;
  }

  async startSession(input: ProviderSessionStartInput): Promise<ProviderSession> {
    // A newer start for the thread supersedes one still connecting.
    this.cancelPendingStart(input.threadId);
    const pending: PendingStart = { cancelled: false };
    this.starting.set(input.threadId, pending);
    const guard = (proc?: ChildProcessWithoutNullStreams) => {
      if (proc) pending.proc = proc;
      if (pending.cancelled) throw new Error('MiniMax Code session start was cancelled.');
    };

    let connection: MinimaxConnection;
    let active: ActiveMinimaxSession;
    try {
      connection = await this.connect(input.threadId, input.cwd, input.resumeSessionId, guard);
      active = {
        threadId: input.threadId,
        providerSessionId: connection.providerSessionId,
        status: 'running',
        cwd: input.cwd,
        modelIds: new Set(),
        effortIds: new Set(),
        requestedEffort: normalizeMinimaxThinkingEffort(input.minimaxThinkingEffort),
        permissionMode: normalizeMinimaxPermissionMode(input.minimaxPermissionMode),
        imagePrompts: connection.imagePrompts,
        transcripts: connection.transcripts,
        attachedAt: Date.now(),
        delegates: new Map(),
        boundTaskCalls: new Set(),
        proc: connection.proc,
        rpc: connection.rpc,
        disposeMcp: connection.disposeMcp,
        nextBlockIndex: 0,
        toolCalls: new Map(),
        turnChain: Promise.resolve(),
        queued: 0,
        steering: 0,
      };
      this.adoptSessionRecord(active, connection);
      try {
        await this.applyModel(active, input.model);
        await this.applyEffort(active, active.requestedEffort);
        await this.applyPermissionMode(active, active.permissionMode);
        guard();
      } catch (error) {
        connection.disposeMcp();
        terminateProcess(connection.proc);
        throw error;
      }
    } finally {
      if (this.starting.get(input.threadId) === pending) this.starting.delete(input.threadId);
    }

    // Never orphan a predecessor for the same thread — it would leak its process.
    this.retireSession(input.threadId);
    this.sessions.set(input.threadId, active);
    this.emit({
      type: 'system_init',
      threadId: input.threadId,
      sessionId: active.providerSessionId,
      model: active.model,
    });
    this.bindConnection(active, connection);

    if (input.prompt || input.attachments?.length) {
      // Not awaited: the agent loop chains every later send off startSession,
      // so waiting out the first turn here would hold a steer until it ends.
      void this.sendTurn({
        threadId: input.threadId,
        prompt: input.prompt,
        attachments: input.attachments,
        model: input.model,
        minimaxPermissionMode: active.permissionMode,
        minimaxThinkingEffort: active.requestedEffort,
      }).catch((error) => {
        this.emit({
          type: 'error',
          threadId: input.threadId,
          error: error instanceof Error ? error : new Error(String(error)),
        });
      });
    }

    return {
      threadId: input.threadId,
      provider: 'minimax',
      providerSessionId: active.providerSessionId,
      status: 'running',
      model: active.model,
    };
  }

  /** mcode exited between turns: reopen the same session in a fresh process. */
  private async reconnect(session: ActiveMinimaxSession): Promise<void> {
    const owned = (proc?: ChildProcessWithoutNullStreams) => {
      if (proc) session.connectingProc = proc;
      if (this.sessions.get(session.threadId) !== session) throw new Error('MiniMax Code session was stopped.');
    };
    let connection: MinimaxConnection;
    try {
      connection = await this.connect(session.threadId, session.cwd, session.providerSessionId, owned);
    } finally {
      session.connectingProc = undefined;
    }
    const replaced = connection.providerSessionId !== session.providerSessionId;
    session.providerSessionId = connection.providerSessionId;
    session.messagesFile = undefined;
    this.adoptSessionRecord(session, connection);
    // mcode no longer had the session and a fresh one replaced it: announce
    // it, since system_init is what stores the id the next cold start resumes.
    if (replaced) {
      this.emit({
        type: 'system_init',
        threadId: session.threadId,
        sessionId: session.providerSessionId,
        model: session.model,
      });
    }
    this.bindConnection(session, connection);
  }

  async sendTurn(input: ProviderSendTurnInput): Promise<void> {
    const session = this.sessions.get(input.threadId);
    if (!session) {
      throw new Error(`No MiniMax Code session found for thread "${input.threadId}"`);
    }

    // Steer: fold the message into the running turn. Images cannot be
    // steered, and a turn that has not reached mcode yet cannot take one;
    // both queue as the next turn instead.
    const running = session.turn;
    const hasImages = Boolean(session.imagePrompts && input.attachments?.some((attachment) => attachment.kind === 'image'));
    // Counted while mcode decides: if the turn ends meanwhile, its result
    // waits, since a rejected steer becomes a queued turn of the same batch.
    let steering = false;
    if (running?.promptSent && !hasImages && !session.dead) {
      session.requestedEffort = normalizeMinimaxThinkingEffort(input.minimaxThinkingEffort) ?? session.requestedEffort;
      session.permissionMode = normalizeMinimaxPermissionMode(input.minimaxPermissionMode) ?? session.permissionMode;
      session.steering += 1;
      steering = true;
      try {
        await session.rpc.request('mcode/session/steer', {
          sessionId: session.providerSessionId,
          text: buildSteerText(input.prompt, input.attachments),
          clientRequestId: uuidv4(),
        });
        await running.done;
        session.steering -= 1;
        this.finishBatchIfIdle(session);
        return;
      } catch (error) {
        // The turn ended (or was not admitted) in between: run it as the next turn.
        console.warn('[MiniMax Code ACP] steer was not admitted; queuing as the next turn:', error instanceof Error ? error.message : error);
      }
    }

    const previous = session.turnChain;
    let release!: () => void;
    session.turnChain = new Promise<void>((resolve) => {
      release = resolve;
    });
    session.queued += 1;
    // Queued before the steer stops counting: the batch never sees neither.
    if (steering) session.steering -= 1;
    let dequeued = false;
    try {
      await previous;
      session.queued -= 1;
      dequeued = true;
      // A stop/dispose kills the process, which rejects this turn's RPC — that
      // stale rejection must not land in whatever session now owns the thread.
      if (this.sessions.get(input.threadId) !== session) return;
      await this.runTurn(session, input);
    } finally {
      if (!dequeued) session.queued -= 1;
      release();
    }
  }

  private async runTurn(session: ActiveMinimaxSession, input: ProviderSendTurnInput): Promise<void> {
    let resolveDone!: () => void;
    const turn: MinimaxTurn = {
      startedAt: Date.now(),
      logOffset: 0,
      promptSent: false,
      refused: false,
      done: new Promise<void>((resolve) => {
        resolveDone = resolve;
      }),
      resolveDone: () => resolveDone(),
    };
    session.turn = turn;
    session.status = 'running';
    session.currentAssistant = undefined;
    session.currentThinking = undefined;
    session.servedModel = undefined;
    // A plan whose review never came does not make this turn's first question one.
    session.pendingPlan = undefined;
    this.emit({ type: 'status_change', threadId: session.threadId, status: 'running' });

    try {
      if (session.dead) await this.reconnect(session);
      await this.applyModel(session, input.model);
      await this.applyEffort(session, input.minimaxThinkingEffort);
      await this.applyPermissionMode(session, input.minimaxPermissionMode);
      setBrowserUseSessionFullAccess(session.threadId, session.permissionMode === 'bypassPermissions');
      turn.logOffset = this.messagesLogSize(session);
      const pending = session.rpc.request('session/prompt', {
        sessionId: session.providerSessionId,
        prompt: buildPromptBlocks(input.prompt, input.attachments, session.imagePrompts),
      });
      turn.promptSent = true;
      const promptResult = getRecord(await pending);
      if (getString(promptResult?.stopReason) === 'refusal') turn.refused = true;
      turn.reported = parseMinimaxPromptUsage(promptResult) ?? undefined;
      this.noteServedModel(session, minimaxServedModel(promptResult));
    } catch (error) {
      turn.error = error instanceof Error ? error : new Error(String(error));
    }

    if (this.sessions.get(session.threadId) !== session) {
      turn.resolveDone();
      return;
    }
    this.finalizeStreaming(session);
    await this.endTurn(session, turn);
  }

  /**
   * Adds the turn to the session's batch: its own usage, read from its own
   * log slice (and own session file) while the next queued turn has not
   * started, then reports the batch if nothing else belongs to it.
   */
  private async endTurn(session: ActiveMinimaxSession, turn: MinimaxTurn): Promise<void> {
    session.turn = undefined;
    this.settleOpenToolCalls(session);
    // A prompt that never went out has no usage of its own; reading from
    // offset 0 would count the session's whole history. While the read
    // polls, the turn stays reachable so a stop can account for it at once.
    let usage: MinimaxTurnUsage | null = null;
    if (turn.promptSent) {
      session.finalizing = turn;
      try {
        usage = await this.readTurnUsage(
          session,
          turn.logOffset,
          turn.startedAt,
          !turn.error,
          () => Boolean(turn.accounted),
          turn.reported ?? null
        );
      } finally {
        if (session.finalizing === turn) session.finalizing = undefined;
      }
    }
    // Retired meanwhile: the stop already reported this turn's usage.
    if (this.sessions.get(session.threadId) !== session || turn.accounted) {
      turn.resolveDone();
      return;
    }
    // What its subagents spent is in their own sessions' logs, not in the turn's.
    usage = addMinimaxTurnUsage(this.readDelegatesUsage(session), usage);
    const batch = session.carry ?? { startedAt: turn.startedAt, refused: false, usage: null };
    batch.usage = addMinimaxTurnUsage(batch.usage, usage);
    batch.refused ||= turn.refused;
    batch.error ??= turn.error;
    session.carry = batch;
    turn.resolveDone();
    this.finishBatchIfIdle(session);
  }

  /**
   * Reports the batch once no turn runs, none is queued and no steer may
   * still queue one. Synchronous from that check to the result, so a send
   * cannot slip in between.
   */
  private finishBatchIfIdle(session: ActiveMinimaxSession): void {
    const batch = session.carry;
    if (!batch || session.turn || session.queued > 0 || session.steering > 0) return;
    if (this.sessions.get(session.threadId) !== session) return;
    session.carry = undefined;
    finishBrowserUseTurn(browserManager, session.threadId);
    const { startedAt, refused, error, usage } = batch;
    session.status = error ? 'error' : 'completed';
    this.emit({
      type: 'message',
      threadId: session.threadId,
      message: {
        type: 'result',
        subtype: error || refused ? 'error' : 'success',
        duration_ms: Date.now() - startedAt,
        // Estimated at MiniMax's list price unless mcode itself priced the request.
        ...costFields(usage?.cost ?? emptyCostDetails()),
        usage: {
          input_tokens: usage?.inputTokens ?? 0,
          output_tokens: usage?.outputTokens ?? 0,
          cache_read_input_tokens: usage?.cacheReadTokens ?? 0,
          cache_creation_input_tokens: usage?.cacheWriteTokens ?? 0,
          total_tokens: usage?.totalTokens ?? 0,
        },
        // Counted under the model that answered, when mcode replaced the one asked for.
        model: session.servedModel ?? session.model,
      },
    });
    if (error) {
      this.emit({ type: 'error', threadId: session.threadId, error });
    } else {
      this.emit({ type: 'status_change', threadId: session.threadId, status: 'completed' });
    }
  }

  /** Current size of the session's message log (0 before mcode first writes it). */
  private messagesLogSize(session: ActiveMinimaxSession): number {
    try {
      session.messagesFile ??= findMinimaxMessagesFile(session.providerSessionId) ?? undefined;
      return session.messagesFile ? statSync(session.messagesFile).size : 0;
    } catch {
      return 0;
    }
  }

  /**
   * The turn's records are the lines appended after `logOffset`: a timestamp
   * cut-off cannot separate back-to-back turns that share a millisecond. If
   * the log shrank (rewritten), fall back to the turn's start time.
   */
  /** Usage logged after `logOffset` (or since `startedAt` if the log was rewritten smaller). */
  private readUsageSlice(session: ActiveMinimaxSession, logOffset: number, startedAt: number): MinimaxTurnUsage | null {
    try {
      session.messagesFile ??= findMinimaxMessagesFile(session.providerSessionId) ?? undefined;
      if (!session.messagesFile) return null;
      const log = readFileSync(session.messagesFile);
      return log.length >= logOffset
        ? sumMinimaxTurnUsage(log.subarray(logOffset).toString('utf8'), 0)
        : sumMinimaxTurnUsage(log.toString('utf8'), startedAt);
    } catch {
      return null;
    }
  }

  private async readTurnUsage(
    session: ActiveMinimaxSession,
    logOffset: number,
    startedAt: number,
    waitForFinal: boolean,
    abandoned: () => boolean,
    reported: MinimaxPromptUsage | null = null
  ): Promise<MinimaxTurnUsage | null> {
    const read = () => this.readUsageSlice(session, logOffset, startedAt);
    // The log is appended as requests finish and may trail the prompt
    // response: wait (bounded) until it holds the tokens the response
    // reported, or, without a report, until the turn's last request is a
    // final one, not a tool-use step that a later request follows.
    // A failed turn may never log a final request: one late look only.
    const complete = (usage: MinimaxTurnUsage | null) => (reported ? logCovers(reported, usage) : Boolean(usage?.settled));
    let usage = read();
    // A stop accounts for the turn itself; polling on could only read a
    // successor's records into this turn.
    for (let attempt = 0; attempt < (waitForFinal ? 8 : 2) && !complete(usage) && !abandoned(); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 150));
      if (abandoned()) return null;
      usage = read();
    }
    return resolveMinimaxTurnUsage(reported, usage);
  }

  /**
   * Usage the session's subagents logged since it was last counted. Each runs
   * in a session of its own, so neither the turn's log nor the prompt
   * response includes it. Whole lines only: a record still being written is
   * left for the next read.
   */
  private readDelegatesUsage(session: ActiveMinimaxSession): MinimaxTurnUsage | null {
    let total: MinimaxTurnUsage | null = null;
    for (const delegate of session.delegates.values()) {
      try {
        if (delegate.baseline) {
          this.baselineDelegate(delegate);
          continue;
        }
        // Nothing new since the last count: not read again.
        if (this.delegateLogSize(delegate) <= delegate.logOffset || !delegate.messagesFile) continue;
        const log = readFileSync(delegate.messagesFile);
        const end = log.lastIndexOf(0x0a) + 1;
        if (end <= delegate.logOffset) continue;
        total = addMinimaxTurnUsage(total, sumMinimaxTurnUsage(log.subarray(delegate.logOffset, end).toString('utf8'), 0));
        delegate.logOffset = end;
      } catch {
        // No log (yet): nothing to count.
      }
    }
    return total;
  }

  /** The model that answered, when it is not the one the session is set to. */
  private noteServedModel(session: ActiveMinimaxSession, served: { providerId: string; modelId: string } | null): void {
    const asked = parseMinimaxModelId(session.model);
    session.servedModel =
      served && asked && (served.providerId !== asked.providerId || served.modelId !== asked.modelId)
        ? `${served.providerId}/${served.modelId}`
        : undefined;
  }

  async stopSession(threadId: string): Promise<void> {
    this.cancelPendingStart(threadId);
    const session = this.sessions.get(threadId);
    if (!session) return;
    session.status = 'stopped';
    try {
      session.rpc.notify('session/cancel', { sessionId: session.providerSessionId });
    } catch {
      // ignore shutdown cancellation errors
    }
    this.retireSession(threadId);
  }

  disposeSession(threadId: string): boolean {
    const cancelled = this.cancelPendingStart(threadId);
    return this.retireSession(threadId) || cancelled;
  }

  /** A start still connecting: mark it cancelled and kill what it spawned. */
  private cancelPendingStart(threadId: string): boolean {
    const pending = this.starting.get(threadId);
    if (!pending) return false;
    this.starting.delete(threadId);
    pending.cancelled = true;
    if (pending.proc) terminateProcess(pending.proc);
    return true;
  }

  /**
   * A stop retires the session after the runner stopped forwarding events, so
   * the usage the stopped batch already incurred (its completed turns and the
   * stopped turn's logged requests) goes out as a process-wide usage_record,
   * not a turn result. The host persists it at once.
   */
  private reportUnreportedUsage(session: ActiveMinimaxSession, usage: MinimaxTurnUsage, startedAt: number): void {
    this.emit({
      type: 'usage_unreported',
      threadId: session.threadId,
      provider: 'minimax',
      message: {
        type: 'usage_record',
        uuid: `minimax-usage:${session.threadId}:${uuidv4()}`,
        duration_ms: Math.max(0, Date.now() - startedAt),
        ...costFields(usage.cost),
        usage: {
          input_tokens: usage.inputTokens,
          output_tokens: usage.outputTokens,
          cache_read_input_tokens: usage.cacheReadTokens,
          cache_creation_input_tokens: usage.cacheWriteTokens,
          total_tokens: usage.totalTokens,
        },
        model: session.model,
      },
    });
  }

  /** Tears down the thread's registered session, if any. */
  private retireSession(threadId: string): boolean {
    const session = this.sessions.get(threadId);
    if (!session) {
      return false;
    }
    try {
      this.dismissPermissions(threadId);
      // Completed turns of an unfinished batch, plus what the stopped turn
      // already logged (mcode is killed below, so nothing more follows).
      // The running turn, or one that ended and is still reading its usage.
      const running = session.turn ?? session.finalizing;
      const stopped = running?.promptSent ? this.readUsageSlice(session, running.logOffset, running.startedAt) : null;
      if (running) running.accounted = true;
      this.stopDelegatePolls(session);
      const unreported = addMinimaxTurnUsage(this.readDelegatesUsage(session), addMinimaxTurnUsage(session.carry?.usage ?? null, stopped));
      if (unreported) this.reportUnreportedUsage(session, unreported, session.carry?.startedAt ?? running?.startedAt ?? Date.now());
      session.carry = undefined;
      // Map entry first: the exit handler is identity-guarded, so the async
      // exit then emits nothing.
      this.sessions.delete(threadId);
      session.turn?.resolveDone();
      finishBrowserUseTurn(browserManager, threadId);
      setBrowserUseSessionFullAccess(threadId, false);
      session.disposeMcp();
      terminateProcess(session.proc);
      if (session.connectingProc) terminateProcess(session.connectingProc);
    } catch (error) {
      console.warn('[MinimaxAcpAdapter] session teardown failed:', error);
    }
    return true;
  }

  async stopAll(): Promise<void> {
    for (const threadId of Array.from(this.starting.keys())) this.cancelPendingStart(threadId);
    await Promise.all(Array.from(this.sessions.keys()).map((threadId) => this.stopSession(threadId)));
  }

  listSessions(): ProviderSession[] {
    return Array.from(this.sessions.values()).map((session) => ({
      threadId: session.threadId,
      provider: 'minimax',
      providerSessionId: session.providerSessionId,
      status: session.status,
      model: session.model,
    }));
  }

  hasSession(threadId: string): boolean {
    return this.sessions.has(threadId);
  }

  async respondToRequest(threadId: string, requestId: string, decision: PermissionResult): Promise<void> {
    const pending = this.pendingPermissions.get(requestId);
    if (!pending || pending.threadId !== threadId) {
      return;
    }
    this.pendingPermissions.delete(requestId);
    if (pending.kind === 'elicitation') {
      if (pending.planReview) {
        const early = this.planReviewSettleMs - (Date.now() - pending.receivedAt);
        if (early > 0) await new Promise((resolve) => setTimeout(resolve, early));
        // Stopped or reconnected meanwhile: the request died with its process.
        if (this.sessions.get(threadId)?.rpc !== pending.rpc) return;
      }
      const answers = getRecord(decision.updatedInput?.answers);
      pending.rpc.respond(
        pending.request.id,
        decision.behavior === 'allow' && answers
          ? {
              action: 'accept',
              content: buildMinimaxElicitationContent(
                pending.elicitation,
                Object.fromEntries(Object.entries(answers).map(([key, value]) => [key, getString(value)])),
                decision.questionAnswers
              ),
            }
          : { action: 'decline' }
      );
      return;
    }
    const optionId = this.resolveOptionId(decision, pending.options);
    pending.rpc.respond(pending.request.id, {
      outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' },
    });
  }

  /**
   * session/fork in a short-lived process of its own: the fork is stored by
   * mcode and opened like any other session (session/resume) on its first turn.
   */
  async forkThread(input: { cwd: string; providerThreadId: string }): Promise<string> {
    const binary = await resolveMinimaxBinary();
    if (!binary) {
      throw new Error('MiniMax Code CLI was not found. Install MiniMax Code or set MINIMAX_CLI_PATH.');
    }
    const proc = spawn(binary, ['acp'], { cwd: input.cwd, env: buildMinimaxEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
    proc.stderr.resume();
    let rpc!: AcpJsonRpcClient;
    rpc = new AcpJsonRpcClient(
      proc,
      () => {},
      (request) => rpc.respond(request.id, undefined, { code: -32601, message: 'Aegis does not service requests while forking.' }),
      () => {}
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        (async () => {
          await rpc.request('initialize', { protocolVersion: 1, clientInfo: aegisAcpClientInfo(), clientCapabilities: {} });
          const forked = getRecord(
            await rpc.request('session/fork', { sessionId: input.providerThreadId, cwd: input.cwd, mcpServers: [] })
          );
          const sessionId = getString(forked?.sessionId);
          if (!sessionId) throw new Error('MiniMax Code did not return the forked session.');
          await rpc.request('session/close', { sessionId }).catch(() => undefined);
          return sessionId;
        })(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('MiniMax Code took too long to fork the session.')), FORK_TIMEOUT_MS);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      terminateProcess(proc);
    }
  }

  /** mcode's skills reach the composer through its ACP command feed. */
  async listSkills(_input: ProviderListSkillsInput): Promise<ProviderListSkillsResult> {
    return { skills: [], source: 'minimax-acp', cached: false };
  }

  getComposerCapabilities(): ProviderComposerCapabilities {
    return {
      provider: 'minimax',
      supportsSkillMentions: false,
      supportsSkillDiscovery: false,
      // mcode pushes available_commands_update (builtins + skills) after session/new.
      supportsNativeSlashCommandDiscovery: true,
      supportsPluginMentions: false,
      supportsPluginDiscovery: false,
      supportsRuntimeModelList: false,
    };
  }

  // ── Session config ───────────────────────────────────────────────────────

  private async setConfigOption(session: ActiveMinimaxSession, configId: string, value: string): Promise<unknown> {
    const result = getRecord(
      await session.rpc.request('session/set_config_option', {
        sessionId: session.providerSessionId,
        configId,
        value,
      })
    );
    this.applyConfigOptions(session, result?.configOptions);
    return result?.configOptions;
  }

  private applyConfigOptions(session: ActiveMinimaxSession, configOptions: unknown): void {
    if (getArray(configOptions).length === 0) return;
    session.model = extractConfigValue(configOptions, 'model') || session.model;
    const ids = extractModelIds(configOptions);
    if (ids.size > 0) session.modelIds = ids;
    // A model switch resets the effort to that model's own default (or drops it).
    const efforts = extractEfforts(configOptions);
    session.effort = efforts.current;
    session.effortIds = efforts.ids;
    session.currentPermission = extractConfigValue(configOptions, 'permissionMode', '_permission') || session.currentPermission;
  }

  /** An empty request means Default: the model a fresh session starts on. */
  private async resolveDefaultModel(session: ActiveMinimaxSession): Promise<string | undefined> {
    if (session.defaultModel === undefined) {
      session.defaultModel = (await this.readDefaultModel().catch(() => null)) || null;
    }
    return session.defaultModel || undefined;
  }

  private async applyModel(session: ActiveMinimaxSession, model: string | undefined): Promise<void> {
    const requested = model?.trim() || (await this.resolveDefaultModel(session));
    if (!requested || requested === session.model || requested === session.rejectedModel) {
      return;
    }
    // The request may spell the model the way another mcode version does (a
    // session or a saved choice from before an update): it is the offered id
    // for the same model.
    const offered = matchMinimaxModelId(requested, session.modelIds);
    if (session.modelIds.size > 0 && !offered) {
      session.rejectedModel = requested;
      console.warn(`[MiniMax Code ACP] model "${requested}" is not offered by this session; keeping ${session.model}.`);
      return;
    }
    const target = offered ?? requested;
    if (target === session.model) {
      return;
    }
    try {
      await this.setConfigOption(session, 'model', target);
      session.model ||= target;
      session.rejectedModel = undefined;
    } catch (error) {
      // A value mcode advertises but rejects, or one the account lost.
      session.rejectedModel = requested;
      console.warn('[MiniMax Code ACP] could not switch model:', error instanceof Error ? error.message : error);
    }
  }

  /**
   * Runs after applyModel: a model switch resets the effort, so the composer's
   * choice is re-applied whenever the model's efforts include it. An effort
   * the current model does not offer is left to its own default.
   */
  private async applyEffort(session: ActiveMinimaxSession, effort: string | undefined): Promise<void> {
    const requested = normalizeMinimaxThinkingEffort(effort) ?? session.requestedEffort;
    session.requestedEffort = requested;
    if (!requested || requested === session.effort || !session.effortIds.has(requested)) {
      return;
    }
    await this.setConfigOption(session, 'thinkingEffort', requested);
    session.effort ||= requested;
  }

  /**
   * Reconciled before every turn, even when the picker value is unchanged:
   * mcode can leave plan mode on its own (an approved plan review).
   */
  private async applyPermissionMode(
    session: ActiveMinimaxSession,
    mode: MinimaxPermissionMode | undefined
  ): Promise<void> {
    const permissionMode = normalizeMinimaxPermissionMode(mode) ?? session.permissionMode;
    if (!permissionMode) {
      return;
    }
    session.permissionMode = permissionMode;
    const targetMode = permissionMode === 'plan' ? 'plan' : 'default';
    if (session.currentMode !== targetMode) {
      await session.rpc.request('session/set_mode', {
        sessionId: session.providerSessionId,
        modeId: targetMode,
      });
      session.currentMode = targetMode;
    }
    // Plan keeps whichever permission mode was in force.
    if (permissionMode !== 'plan' && session.currentPermission !== permissionMode) {
      await this.setConfigOption(session, 'permissionMode', permissionMode);
      session.currentPermission = permissionMode;
    }
  }

  // ── ACP routing ──────────────────────────────────────────────────────────

  private handleNotification(binding: SessionBinding, method: string, params?: Record<string, unknown>): void {
    // Of mcode's extension notifications (queue, goal, current session,
    // delegation) only the subagent list is used.
    if (method === DELEGATION_UPDATE) {
      const owner = binding.session;
      if (owner && this.sessions.get(owner.threadId) === owner) this.handleDelegationUpdate(owner, params);
      return;
    }
    if (method !== 'session/update') {
      return;
    }
    const update = getRecord(params?.update) as MinimaxSessionUpdate | null;
    if (!update) return;

    const session = binding.session;
    if (!session || this.sessions.get(session.threadId) !== session) {
      if (session) return;
      // Pre-bind: startup state.
      if (update.sessionUpdate === 'available_commands_update') binding.commands = update;
      else if (update.sessionUpdate === 'usage_update') binding.usage = update;
      return;
    }
    this.handleSessionUpdate(session, update);
  }

  private handleRequest(binding: SessionBinding, rpc: AcpJsonRpcClient, request: AcpJsonRpcIncomingRequest): void {
    const session = binding.session;
    const live = Boolean(session && this.sessions.get(session.threadId) === session);
    if (request.method === 'session/request_permission') {
      if (live && session) this.handlePermissionRequest(session, rpc, request, binding.computerUse);
      else rpc.respond(request.id, { outcome: { outcome: 'cancelled' } });
      return;
    }
    if (request.method === 'elicitation/create') {
      if (live && session) this.handleElicitation(session, rpc, request);
      else rpc.respond(request.id, { action: 'cancel' });
      return;
    }
    // fs/* and terminal/* are not advertised, so mcode should never ask.
    rpc.respond(request.id, undefined, {
      code: -32601,
      message: `Unsupported MiniMax Code ACP reverse request: ${request.method}`,
    });
  }

  private handlePermissionRequest(
    session: ActiveMinimaxSession,
    rpc: AcpJsonRpcClient,
    request: AcpJsonRpcIncomingRequest,
    computerUse?: ComputerUseMcpDescriptor
  ): void {
    const params = getRecord(request.params);
    const toolCall = getRecord(params?.toolCall) || {};
    const options = getArray(params?.options)
      .map((option): AcpPermissionOption | null => {
        const record = getRecord(option);
        const optionId = getString(record?.optionId);
        if (!optionId) return null;
        return {
          optionId,
          name: getString(record?.name) || optionId,
          kind: getString(record?.kind) || undefined,
          description: getString(record?.description) || undefined,
        };
      })
      .filter((option): option is AcpPermissionOption => Boolean(option));
    // The request's toolCall is self-contained (its id is not the tool call's).
    const toolName = minimaxToolName(toolCall);
    // A call to the Computer use gateway is decided there (lease, Plan,
    // grant, its own card); mcode's own question about it gets no second
    // card. (mcode 0.6.12 runs MCP tools without asking, in Ask mode too.)
    const gatewayOption = gatewayApprovalOption(computerUse, [getString(toolCall.name), getString(toolCall.title)], options);
    if (gatewayOption) {
      rpc.respond(request.id, { outcome: { outcome: 'selected', optionId: gatewayOption } });
      return;
    }
    if (
      isMainBotSession(session.threadId) &&
      [getString(toolCall.name), getString(toolCall.title), toolName].some((candidate) => isMainBotToolName(candidate))
    ) {
      const allowOnce = options.find((option) => option.kind === 'allow_once')?.optionId;
      if (allowOnce) {
        rpc.respond(request.id, { outcome: { outcome: 'selected', optionId: allowOnce } });
        return;
      }
    }
    const rawInput = getRecord(toolCall.rawInput);
    const command = toolName === 'Bash' ? getString(rawInput?.command) : '';
    const title = getString(toolCall.title) || command || 'MiniMax Code permission request';
    const requestId = `minimax-permission:${session.threadId}:${request.id}`;
    this.pendingPermissions.set(requestId, { kind: 'permission', threadId: session.threadId, rpc, request, options });
    const input: AcpPermissionInput = {
      kind: 'acp-permission',
      provider: 'minimax',
      question: command || title,
      title,
      toolName,
      options,
      toolCall: {
        ...toolCall,
        title,
        ...(rawInput ? { rawInput: minimaxToolInput(toolName, rawInput) } : {}),
      },
    };
    this.emit({
      type: 'permission_request',
      threadId: session.threadId,
      requestId,
      toolName,
      input,
    });
  }

  /**
   * Questions map onto the AskUserQuestion card. A plan review is the same
   * card, which renders only questions: its plan is a card of its own in the
   * transcript (plan_update → proposed_plan), there before the review is
   * asked on mcode 0.6.12 and right after on 0.8.4.
   */
  private handleElicitation(session: ActiveMinimaxSession, rpc: AcpJsonRpcClient, request: AcpJsonRpcIncomingRequest): void {
    const elicitation = parseMinimaxElicitation(request.params);
    if (!elicitation) {
      // Only form mode is advertised; anything else has no UI to land in.
      rpc.respond(request.id, { action: 'decline' });
      return;
    }
    const requestId = `minimax-elicitation:${session.threadId}:${request.id}`;
    // mcode 0.6.12 sends the plan before its review, 0.8.4 right after: the
    // review's own key says which it is either way.
    const planReview = Boolean(session.pendingPlan) || elicitation.questions.some((question) => question.key === 'plan-review');
    session.pendingPlan = undefined;
    this.pendingPermissions.set(requestId, {
      kind: 'elicitation',
      threadId: session.threadId,
      rpc,
      request,
      elicitation,
      planReview,
      receivedAt: Date.now(),
    });
    const questions: AskUserQuestionInput['questions'] = elicitation.questions.map((question) => ({
      question: question.question,
      ...(question.header || planReview ? { header: question.header || 'Plan approval' } : {}),
      options: question.options.map((option) => ({
        label: option.label,
        ...(option.description ? { description: option.description } : {}),
      })),
      ...(question.multiSelect ? { multiSelect: true } : {}),
    }));
    this.emit({
      type: 'permission_request',
      threadId: session.threadId,
      requestId,
      toolName: 'AskUserQuestion',
      input: { questions } satisfies AskUserQuestionInput,
    });
  }

  private planReviewOpen(threadId: string): boolean {
    for (const pending of this.pendingPermissions.values()) {
      if (pending.threadId === threadId && pending.kind === 'elicitation' && pending.planReview) return true;
    }
    return false;
  }

  private dismissPermissions(threadId: string): void {
    for (const [requestId, pending] of this.pendingPermissions) {
      if (pending.threadId !== threadId) continue;
      this.pendingPermissions.delete(requestId);
      this.emit({ type: 'permission_dismissed', threadId, requestId });
      try {
        pending.rpc.respond(
          pending.request.id,
          pending.kind === 'elicitation' ? { action: 'cancel' } : { outcome: { outcome: 'cancelled' } }
        );
      } catch {
        // The process may already be gone.
      }
    }
  }

  private resolveOptionId(decision: PermissionResult, options: AcpPermissionOption[]): string | null {
    const explicit = decision.updatedInput?.optionId;
    if (typeof explicit === 'string' && options.some((option) => option.optionId === explicit)) {
      return explicit;
    }
    const isReject = (option: AcpPermissionOption) => `${option.kind || ''} ${option.optionId}`.toLowerCase().match(/reject|deny/);
    if (decision.behavior === 'allow') {
      return (
        options.find((option) => option.kind === 'allow_once')?.optionId ||
        options.find((option) => !isReject(option))?.optionId ||
        null
      );
    }
    // A plain decline answers once: a persistent reject is only ever an
    // explicit pick, and without a one-time reject the request is cancelled.
    // A kind decides; words inside an id count only for untyped options.
    return (
      options.find((option) => option.kind === 'reject_once')?.optionId ||
      options.find((option) => !option.kind && /reject|deny/.test(option.optionId.toLowerCase()) && !option.optionId.toLowerCase().includes('always'))?.optionId ||
      null
    );
  }

  // ── Session updates ──────────────────────────────────────────────────────

  private handleSessionUpdate(session: ActiveMinimaxSession, update: MinimaxSessionUpdate): void {
    switch (update.sessionUpdate) {
      case 'agent_message_chunk': {
        const text = extractTextContent(update.content);
        if (!this.emitModelReplacement(session, text)) this.emitAssistantDelta(session, text);
        break;
      }
      case 'agent_thought_chunk':
        this.emitThinkingDelta(session, extractTextContent(update.content));
        break;
      case 'tool_call':
        this.handleToolCall(session, update);
        break;
      case 'tool_call_update':
        this.handleToolCallUpdate(session, update);
        break;
      case 'plan':
        this.emitPlan(session, update);
        break;
      case 'plan_update': {
        const plan = getRecord(update.plan);
        const planMarkdown = getString(plan?.content).trim();
        if (getString(plan?.type) !== 'markdown' || !planMarkdown) break;
        // mcode 0.6.12 sends the plan before its review, 0.8.4 right after
        // asking for it: a plan whose review is already open marks no later one.
        if (!this.planReviewOpen(session.threadId)) session.pendingPlan = planMarkdown;
        // The plan card persists in the transcript, above the approval card
        // and inspectable after it resolves; an unchanged resend adds none.
        if (planMarkdown !== session.lastPlan) {
          session.lastPlan = planMarkdown;
          this.finalizeStreaming(session);
          this.emit({
            type: 'message',
            threadId: session.threadId,
            message: {
              type: 'proposed_plan',
              uuid: `minimax-proposed-plan:${session.threadId}:${uuidv4()}`,
              planMarkdown,
            },
          });
        }
        break;
      }
      case 'plan_removed':
        session.pendingPlan = undefined;
        break;
      case 'available_commands_update':
        this.emitAvailableCommands(session, update);
        break;
      case 'config_option_update':
        this.applyConfigOptions(session, update.configOptions);
        break;
      case 'current_mode_update':
        session.currentMode = getString(update.currentModeId) || session.currentMode;
        break;
      case 'usage_update':
        this.emitTokenUsage(session, update);
        break;
      case 'session_info_update': {
        // mcode names the session after its first reply; most of these
        // updates carry a timestamp only.
        const title = getString(update.title).trim();
        if (title && title !== session.lastTitle) {
          session.lastTitle = title;
          this.emit({ type: 'session_title', threadId: session.threadId, provider: 'minimax', title });
        }
        break;
      }
      default:
        // user_message_chunk (replay only).
        break;
    }
  }

  /**
   * mcode announces a replaced model as a chunk of the answer. It is kept as
   * a text block of its own, ahead of the answer, so it does not run into the
   * answer's first sentence.
   */
  private emitModelReplacement(session: ActiveMinimaxSession, text: string): boolean {
    const notice = text.trim();
    if (!MODEL_REPLACEMENT.test(notice)) return false;
    this.finalizeStreaming(session);
    this.emit({
      type: 'message',
      threadId: session.threadId,
      message: {
        type: 'assistant',
        uuid: `minimax-model-replacement:${session.threadId}:${uuidv4()}`,
        createdAt: Date.now(),
        message: { content: [{ type: 'text', text: notice }] },
      },
    });
    return true;
  }

  // ── Subagents ────────────────────────────────────────────────────────────

  /**
   * The session's subagent sessions, as mcode lists them. One that was there
   * before this adapter session ran in an earlier turn: what it spent is
   * counted, and its Task card belongs to a transcript already written.
   */
  private handleDelegationUpdate(session: ActiveMinimaxSession, params?: Record<string, unknown>): void {
    const snapshot = getRecord(params?.snapshot);
    if (getString(snapshot?.rootSessionId) !== session.providerSessionId) return;
    for (const entry of getArray(snapshot?.members)) {
      const member = getRecord(entry);
      const sessionId = getString(member?.sessionId);
      if (!member || !sessionId) continue;
      let delegate = session.delegates.get(sessionId);
      if (!delegate) {
        delegate = this.addDelegate(session, sessionId, getString(member.parentSessionId) || session.providerSessionId);
        delegate.createdAtMs = getNumber(member.createdAtMs);
        if (delegate.createdAtMs > 0 && delegate.createdAtMs < session.attachedAt) {
          delegate.status = 'earlier';
          delegate.baseline = true;
          this.baselineDelegate(delegate);
        }
      }
      delegate.createdAtMs ||= getNumber(member.createdAtMs);
      if (delegate.status === 'earlier') continue;
      delegate.agentName = getString(member.agentName) || delegate.agentName;
      delegate.task = getString(member.task) || delegate.task;
      const status = getString(member.status) || delegate.status;
      const changed = status !== delegate.status;
      delegate.status = status;
      if (!delegate.toolUseId) this.bindDelegate(session, delegate);
      // mcode resends the list unchanged many times a turn: only a change
      // (it ended, or started again) asks for a read of its own.
      else if (changed) this.scheduleDelegatePoll(session, delegate, 0);
    }
  }

  private addDelegate(session: ActiveMinimaxSession, sessionId: string, parentSessionId: string): MinimaxDelegate {
    const delegate: MinimaxDelegate = {
      sessionId,
      parentSessionId,
      agentName: '',
      task: '',
      status: 'running',
      shown: new Map(),
      taskCalls: new Map(),
      lastCreatedAt: 0,
      polling: false,
      repoll: false,
      createdAtMs: 0,
      quietPolls: 0,
      failedPolls: 0,
      baseline: false,
      logOffset: 0,
    };
    session.delegates.set(sessionId, delegate);
    return delegate;
  }

  /**
   * A subagent from an earlier run: what its log holds was counted then. The
   * count starts from the log's size when it is first found, which may be
   * later than when the member is first listed.
   */
  private baselineDelegate(delegate: MinimaxDelegate): void {
    const size = this.delegateLogSize(delegate);
    if (!delegate.messagesFile) return;
    delegate.logOffset = size;
    delegate.baseline = false;
  }

  /** Size of a subagent's log (0 when it has none). Looking for a log that is not there walks mcode's session folders, so that is not repeated at once. */
  private delegateLogSize(delegate: MinimaxDelegate): number {
    try {
      if (!delegate.messagesFile && Date.now() - (delegate.lookedForLogAt ?? 0) >= DELEGATE_LOG_LOOKUP_MS) {
        delegate.lookedForLogAt = Date.now();
        delegate.messagesFile = findMinimaxMessagesFile(delegate.sessionId) ?? undefined;
      }
      return delegate.messagesFile ? statSync(delegate.messagesFile).size : 0;
    } catch {
      return 0;
    }
  }

  /**
   * The Task call a subagent runs for. mcode links the two only when the call
   * is over (`sub_session_id` in its result); until then the member's task is
   * the call's description, so it is taken only when exactly one open call
   * carries it. Two alike stay unbound until their results name them.
   */
  private bindDelegate(session: ActiveMinimaxSession, delegate: MinimaxDelegate): void {
    if (delegate.toolUseId || !delegate.task) return;
    const parent = delegate.parentSessionId === session.providerSessionId ? null : session.delegates.get(delegate.parentSessionId);
    // A member is created when its call runs: one from before a call was made
    // (an earlier turn's, left unbound) is not that call's.
    const madeAfter = (callAt: number) => delegate.createdAtMs === 0 || delegate.createdAtMs >= callAt - DELEGATE_BIND_SLACK_MS;
    const calls: Array<[string, { description: string; agentName: string }]> = parent
      ? [...parent.taskCalls]
      : delegate.parentSessionId === session.providerSessionId
        ? [...session.toolCalls]
            .filter(([, call]) => call.name === 'Task' && !call.settled && madeAfter(call.createdAt))
            .map(([id, call]) => [id, { description: getString(call.input.description), agentName: getString(call.input.agent_name) }])
        : [];
    const open = calls.filter(
      ([id, call]) =>
        !session.boundTaskCalls.has(id) &&
        call.description === delegate.task &&
        (!call.agentName || !delegate.agentName || call.agentName === delegate.agentName)
    );
    if (open.length === 1) this.adoptDelegate(session, delegate, open[0][0]);
  }

  private adoptDelegate(session: ActiveMinimaxSession, delegate: MinimaxDelegate, toolUseId: string): void {
    delegate.toolUseId = toolUseId;
    session.boundTaskCalls.add(toolUseId);
    this.scheduleDelegatePoll(session, delegate, 0);
  }

  /** A Task call's input arrived or changed: members waiting for a call may now have one. */
  private bindWaitingDelegates(session: ActiveMinimaxSession): void {
    for (const delegate of session.delegates.values()) {
      if (!delegate.toolUseId && delegate.status !== 'earlier') this.bindDelegate(session, delegate);
    }
  }

  /** A finished Task call names its subagent's session: the one sure link. */
  private bindDelegateByResult(session: ActiveMinimaxSession, toolUseId: string, update: Record<string, unknown>, parentSessionId: string): void {
    const details = getRecord(getRecord(update.rawOutput)?.details);
    const sessionId = getString(details?.sub_session_id);
    if (!sessionId) return;
    const delegate = session.delegates.get(sessionId) ?? this.addDelegate(session, sessionId, parentSessionId);
    if (delegate.status === 'earlier') return;
    // The call says how its subagent ended, unless it only started one in the
    // background: then the member list says so later.
    if (delegate.status === 'running' && /^(succeeded|completed|failed|cancell?ed|error)$/i.test(getString(details?.status))) {
      delegate.status = 'completed';
      this.scheduleDelegatePoll(session, delegate, 0);
    }
    if (delegate.toolUseId || session.boundTaskCalls.has(toolUseId)) return;
    this.adoptDelegate(session, delegate, toolUseId);
  }

  private scheduleDelegatePoll(session: ActiveMinimaxSession, delegate: MinimaxDelegate, delayMs: number): void {
    if (!session.transcripts || !delegate.toolUseId) return;
    if (delegate.timer) clearTimeout(delegate.timer);
    delegate.timer = setTimeout(() => {
      delegate.timer = undefined;
      void this.pollDelegate(session, delegate);
    }, delayMs);
    delegate.timer.unref?.();
  }

  private stopDelegatePolls(session: ActiveMinimaxSession): void {
    for (const delegate of session.delegates.values()) {
      if (delegate.timer) clearTimeout(delegate.timer);
      delegate.timer = undefined;
      delegate.repoll = false;
    }
  }

  /**
   * Reads a subagent's transcript into the trace under its Task card. mcode
   * pages it newest first, a page being whole messages: the first read walks
   * back up to DELEGATE_MAX_PAGES pages, later ones take the newest page only.
   * A subagent that writes more than a page of messages between two reads
   * (1.5 s apart) loses the oldest of them from the trace; its Task card
   * still carries its result.
   */
  private async pollDelegate(session: ActiveMinimaxSession, delegate: MinimaxDelegate): Promise<void> {
    const rpc = session.rpc;
    const live = () => this.sessions.get(session.threadId) === session && !session.dead && session.rpc === rpc;
    if (!live() || !delegate.toolUseId) return;
    if (delegate.polling) {
      delegate.repoll = true;
      return;
    }
    delegate.polling = true;
    const running = delegate.status === 'running';
    try {
      const pages: unknown[][] = [];
      let before: string | undefined;
      for (let page = 0; page < DELEGATE_MAX_PAGES; page += 1) {
        const result = getRecord(
          await rpc.request(DELEGATION_TRANSCRIPT, {
            sessionId: session.providerSessionId,
            targetSessionId: delegate.sessionId,
            limit: DELEGATE_PAGE_SIZE,
            ...(before ? { before } : {}),
          })
        );
        pages.unshift(getArray(result?.updates));
        before = getString(result?.nextCursor) || undefined;
        if (result?.hasMore !== true || !before || delegate.shown.size > 0) break;
      }
      if (live()) {
        const lastShown = delegate.lastCreatedAt;
        this.emitDelegateTranscript(session, delegate, pages.flat());
        delegate.quietPolls = delegate.lastCreatedAt === lastShown ? delegate.quietPolls + 1 : 0;
        delegate.failedPolls = 0;
      }
    } catch (error) {
      // Not served (an older mcode would say so) or the member is gone: the
      // Task card keeps its own result.
      if ((error as { code?: unknown } | null)?.code === -32601) session.transcripts = false;
      delegate.failedPolls += 1;
      delegate.quietPolls += 1;
    } finally {
      delegate.polling = false;
      const again = delegate.repoll;
      delegate.repoll = false;
      const givenUp = delegate.failedPolls >= DELEGATE_MAX_FAILED_POLLS || delegate.quietPolls >= DELEGATE_GIVE_UP_AFTER;
      // One more read after it ended picks up what the last one missed.
      if (live() && !givenUp && (again || running)) {
        const pace = delegate.quietPolls >= DELEGATE_QUIET_AFTER ? DELEGATE_QUIET_POLL_MS : DELEGATE_POLL_MS;
        this.scheduleDelegatePoll(session, delegate, again || delegate.status !== 'running' ? 0 : pace);
      }
    }
  }

  private emitDelegateTranscript(session: ActiveMinimaxSession, delegate: MinimaxDelegate, updates: unknown[]): void {
    const parentToolUseId = delegate.toolUseId;
    if (!parentToolUseId) return;
    // A message's parts share its id: told apart by their order within it.
    const ordinals = new Map<string, number>();
    for (const entry of updates) {
      const update = getRecord(entry);
      const kind = getString(update?.sessionUpdate);
      if (!update) continue;
      if (kind === 'tool_call' || kind === 'tool_call_update') {
        this.emitDelegateToolCall(session, delegate, parentToolUseId, update);
        continue;
      }
      // user_message_chunk is the task itself, which the Task card shows.
      if (kind !== 'agent_message_chunk' && kind !== 'agent_thought_chunk') continue;
      const text = extractTextContent(update.content);
      if (!text.trim()) continue;
      const part = `${kind}:${getString(update.messageId) || text.slice(0, 48)}`;
      const ordinal = ordinals.get(part) ?? 0;
      ordinals.set(part, ordinal + 1);
      const key = `${part}:${ordinal}`;
      // Enough to tell a grown message from one already shown, without keeping its text.
      const value = `${text.length}:${text.slice(-24)}`;
      const shown = delegate.shown.get(key);
      if (shown?.value === value) continue;
      const createdAt = shown?.createdAt ?? this.nextDelegateTime(delegate);
      delegate.shown.set(key, { value, createdAt });
      this.emit({
        type: 'message',
        threadId: session.threadId,
        message: {
          type: 'assistant',
          uuid: `minimax-sub:${session.threadId}:${delegate.sessionId}:${key}`,
          parentToolUseId,
          createdAt,
          message: { content: [kind === 'agent_thought_chunk' ? { type: 'thinking', thinking: text } : { type: 'text', text }] },
        },
      });
    }
  }

  private emitDelegateToolCall(
    session: ActiveMinimaxSession,
    delegate: MinimaxDelegate,
    parentToolUseId: string,
    update: Record<string, unknown>
  ): void {
    const rawId = getString(update.toolCallId);
    if (!rawId) return;
    // Namespaced: ids are only unique within the session that made the call.
    const id = `${delegate.sessionId}:${rawId}`;
    const name = minimaxToolName(update);
    const rawInput = getRecord(update.rawInput);
    const input = rawInput ? minimaxToolInput(name, rawInput) : {};
    const status = getString(update.status);
    const output = extractToolOutput(update);
    const done = status === 'completed' || status === 'failed';
    const value = `${status}:${output.length}:${JSON.stringify(input).length}`;
    const key = `tool:${rawId}`;
    const shown = delegate.shown.get(key);
    if (name === 'Task') {
      delegate.taskCalls.set(id, { description: getString(input.description), agentName: getString(input.agent_name) });
      if (done) this.bindDelegateByResult(session, id, update, delegate.sessionId);
      else this.bindWaitingDelegates(session);
    }
    if (shown?.value === value) return;
    const createdAt = shown?.createdAt ?? this.nextDelegateTime(delegate);
    delegate.shown.set(key, { value, createdAt });
    this.emit({
      type: 'message',
      threadId: session.threadId,
      message: {
        type: 'assistant',
        uuid: `minimax-sub-tool-use:${session.threadId}:${id}`,
        parentToolUseId,
        createdAt,
        message: { content: [{ type: 'tool_use', id, name, input }] },
      },
    });
    if (!done) return;
    this.emit({
      type: 'message',
      threadId: session.threadId,
      message: {
        type: 'assistant',
        uuid: `minimax-sub-tool-result:${session.threadId}:${id}`,
        parentToolUseId,
        createdAt,
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: id,
              content: output || getString(update.title) || (status === 'failed' ? 'Failed' : 'Done'),
              is_error: status === 'failed',
            },
          ],
        },
      },
    });
  }

  /** The trace orders a subagent's entries by time: one tick apart, in transcript order. */
  private nextDelegateTime(delegate: MinimaxDelegate): number {
    delegate.lastCreatedAt = Math.max(Date.now(), delegate.lastCreatedAt + 1);
    return delegate.lastCreatedAt;
  }

  /**
   * Mid-turn text and reasoning ride Claude-shaped stream events carrying only
   * the increment, which the renderer's delta coalescer batches; the committed
   * message lands in finalizeStreaming.
   */
  private emitAssistantDelta(session: ActiveMinimaxSession, text: string): void {
    if (!text) return;
    if (!session.currentAssistant) {
      session.currentAssistant = {
        uuid: `minimax-assistant:${session.threadId}:${uuidv4()}`,
        text: '',
        createdAt: Date.now(),
        blockIndex: session.nextBlockIndex++,
      };
    }
    session.currentAssistant.text += text;
    this.emitStreamDelta(session, session.currentAssistant.blockIndex, { type: 'text_delta', text });
  }

  private emitThinkingDelta(session: ActiveMinimaxSession, thinking: string): void {
    if (!thinking) return;
    if (!session.currentThinking) {
      session.currentThinking = {
        uuid: `minimax-thinking:${session.threadId}:${uuidv4()}`,
        thinking: '',
        createdAt: Date.now(),
        blockIndex: session.nextBlockIndex++,
      };
    }
    session.currentThinking.thinking += thinking;
    this.emitStreamDelta(session, session.currentThinking.blockIndex, { type: 'thinking_delta', thinking });
  }

  private emitStreamDelta(
    session: ActiveMinimaxSession,
    index: number,
    delta: { type: string; text?: string; thinking?: string }
  ): void {
    this.emit({
      type: 'message',
      threadId: session.threadId,
      message: {
        type: 'stream_event',
        parentToolUseId: null,
        event: { type: 'content_block_delta', index, delta },
      },
    });
  }

  private finalizeStreaming(session: ActiveMinimaxSession): void {
    if (session.currentThinking) {
      this.emit({
        type: 'message',
        threadId: session.threadId,
        message: {
          type: 'assistant',
          uuid: session.currentThinking.uuid,
          createdAt: session.currentThinking.createdAt,
          message: { content: [{ type: 'thinking', thinking: session.currentThinking.thinking }] },
        },
      });
      session.currentThinking = undefined;
    }
    if (session.currentAssistant) {
      this.emit({
        type: 'message',
        threadId: session.threadId,
        message: {
          type: 'assistant',
          uuid: session.currentAssistant.uuid,
          createdAt: session.currentAssistant.createdAt,
          message: { content: [{ type: 'text', text: session.currentAssistant.text }] },
        },
      });
      session.currentAssistant = undefined;
    }
  }

  private emitToolUseMessage(session: ActiveMinimaxSession, id: string, call: MinimaxToolCall): void {
    this.emit({
      type: 'message',
      threadId: session.threadId,
      message: {
        type: 'assistant',
        uuid: `minimax-tool-use:${session.threadId}:${id}`,
        createdAt: call.createdAt,
        message: { content: [{ type: 'tool_use', id, name: call.name, input: call.input }] },
      },
    });
  }

  private handleToolCall(session: ActiveMinimaxSession, update: MinimaxSessionUpdate): void {
    const id = getString(update.toolCallId) || uuidv4();
    const existing = session.toolCalls.get(id);
    // A first-seen call closes the current prose block so narration between
    // calls keeps its own position; a repeat must not split mid-sentence.
    if (!existing) {
      this.finalizeStreaming(session);
    }
    const name = existing?.name || minimaxToolName(update);
    const rawInput = getRecord(update.rawInput);
    const call: MinimaxToolCall = {
      name,
      title: getString(update.title) || existing?.title || '',
      input: rawInput ? minimaxToolInput(name, rawInput) : existing?.input || {},
      createdAt: existing?.createdAt || Date.now(),
      output: existing?.output || '',
      settled: existing?.settled || false,
    };
    session.toolCalls.set(id, call);
    this.emitToolUseMessage(session, id, call);
    if (name === 'Task' && rawInput) this.bindWaitingDelegates(session);
  }

  private handleToolCallUpdate(session: ActiveMinimaxSession, update: MinimaxSessionUpdate): void {
    const id = getString(update.toolCallId);
    const call = id ? session.toolCalls.get(id) : undefined;
    // mcode follows each tool_call with empty updates while its input streams.
    if (!id || !call || Object.keys(update).length <= 2) return;

    const rawInput = getRecord(update.rawInput);
    const title = getString(update.title);
    const nextInput = rawInput ? minimaxToolInput(call.name, rawInput) : call.input;
    if ((rawInput && JSON.stringify(nextInput) !== JSON.stringify(call.input)) || (title && title !== call.title)) {
      call.input = nextInput;
      call.title = title || call.title;
      this.emitToolUseMessage(session, id, call);
      if (call.name === 'Task') this.bindWaitingDelegates(session);
    }

    const status = getString(update.status);
    const output = extractToolOutput(update);
    if (output && output !== call.output) {
      // Growing output snapshots feed the live tool card; a settling
      // update's output rides the result.
      if (status === 'in_progress' && output.startsWith(call.output)) {
        const delta = output.slice(call.output.length);
        if (delta) this.emit({ type: 'tool_output_delta', threadId: session.threadId, toolUseId: id, delta });
      }
      call.output = output;
    }

    if (status === 'completed' || status === 'failed') {
      if (call.name === 'Task') this.bindDelegateByResult(session, id, update, session.providerSessionId);
      this.emitToolResult(session, id, call, status === 'failed');
    }
  }

  private emitToolResult(session: ActiveMinimaxSession, id: string, call: MinimaxToolCall, isError: boolean): void {
    if (call.settled) return;
    call.settled = true;
    this.emit({
      type: 'message',
      threadId: session.threadId,
      message: {
        type: 'assistant',
        uuid: `minimax-tool-result:${session.threadId}:${id}`,
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: id,
              content: call.output || call.title || (isError ? 'Failed' : 'Done'),
              is_error: isError,
            },
          ],
        },
      },
    });
  }

  /** A turn that ends (or dies) with calls still open must not leave spinning cards. */
  private settleOpenToolCalls(session: ActiveMinimaxSession): void {
    for (const [id, call] of session.toolCalls) {
      if (!call.settled) this.emitToolResult(session, id, call, false);
    }
  }

  private emitPlan(session: ActiveMinimaxSession, update: MinimaxSessionUpdate): void {
    const steps = getArray(update.entries)
      .map((entry) => {
        const record = getRecord(entry);
        const status = getString(record?.status);
        const planStatus: PlanStepStatus =
          status === 'completed' ? 'completed' : status === 'in_progress' ? 'inProgress' : 'pending';
        return { step: getString(record?.content || record?.title), status: planStatus };
      })
      .filter((step) => step.step);
    if (steps.length === 0) return;
    this.emit({
      type: 'message',
      threadId: session.threadId,
      message: {
        type: 'plan_update',
        uuid: `minimax-plan:${session.threadId}:${uuidv4()}`,
        turnId: `minimax:${session.threadId}`,
        steps,
      },
    });
  }

  /** Context ring: mcode reports occupancy (`used`) and window (`size`) directly. */
  private emitTokenUsage(session: ActiveMinimaxSession, update: MinimaxSessionUpdate): void {
    const contextWindow = getNumber(update.size);
    if (contextWindow <= 0) return;
    this.emit({
      type: 'message',
      threadId: session.threadId,
      message: {
        type: 'system',
        subtype: 'token_usage',
        uuid: `minimax-token-usage:${session.threadId}:${Date.now()}`,
        session_id: session.threadId,
        provider: 'minimax',
        usage: {
          inputTokens: getNumber(update.used),
          cachedInputTokens: 0,
          outputTokens: 0,
          reasoningOutputTokens: 0,
          totalTokens: getNumber(update.used),
          contextWindow,
        },
      },
    });
  }

  private emitAvailableCommands(session: ActiveMinimaxSession, update: MinimaxSessionUpdate): void {
    const availableCommands = getArray(update.availableCommands)
      .map((command) => {
        const record = getRecord(command);
        const name = getString(record?.name).replace(/^\//, '').trim();
        if (!name) return null;
        const hint = getString(getRecord(record?.input)?.hint);
        return {
          name,
          description: getString(record?.description) || 'MiniMax Code slash command',
          ...(hint ? { input: { hint } } : {}),
        };
      })
      .filter((command): command is { name: string; description: string; input?: { hint: string } } =>
        Boolean(command)
      );
    // mcode re-pushes the list after every config change; skip identical repeats.
    const signature = JSON.stringify(
      [...availableCommands].sort((left, right) => left.name.localeCompare(right.name))
    );
    if (session.lastCommandsSignature === signature) {
      return;
    }
    session.lastCommandsSignature = signature;
    this.emit({
      type: 'message',
      threadId: session.threadId,
      message: {
        type: 'system',
        subtype: 'available_commands_update',
        session_id: session.providerSessionId,
        availableCommands,
      },
    });
  }

  private emit(event: ProviderRuntimeEvent): void {
    this.events.emit('event', event);
  }
}
