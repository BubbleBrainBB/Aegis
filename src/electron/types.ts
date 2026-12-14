// 主进程内部类型

// 从共享类型导入
export type {
  ClientEvent,
  ServerEvent,
  SessionInfo,
  SessionStatus,
  StreamMessage,
  Attachment,
  ProjectTreeNode,
  PermissionResult,
  AskUserQuestionInput,
  ExternalFilePermissionInput,
  PermissionRequestInput,
  ContentBlock,
  SessionStartPayload,
  SessionContinuePayload,
  PermissionResponsePayload,
} from '../shared/types';

// 数据库行类型
export interface SessionRow {
  id: string;
  title: string;
  claude_session_id: string | null;
  codex_session_id: string | null;
  opencode_session_id: string | null;
  kimi_session_id: string | null;
  grok_session_id: string | null;
  pi_session_id: string | null;
  bubble_session_id: string | null;
  qoder_session_id: string | null;
  deepseek_session_id: string | null;
  deepseek_agent_preset: import('../shared/types').DeepseekAgentPreset | null;
  devin_session_id: string | null;
  mimo_session_id: string | null;
  minimax_session_id: string | null;
  antigravity_session_id: string | null;
  provider: 'claude' | 'codex' | 'opencode' | 'kimi' | 'grok' | 'pi' | 'qoder' | 'bubble' | 'deepseek' | 'devin' | 'mimo' | 'minimax' | 'antigravity';
  model: string | null;
  conversation_scope: import('../shared/types').SessionScope | null;
  agent_id: string | null;
  betas: string | null;
  claude_access_mode: import('../shared/types').ClaudeAccessMode | null;
  claude_execution_mode: import('../shared/types').ClaudeExecutionMode | null;
  claude_reasoning_effort: import('../shared/types').ClaudeReasoningEffort | null;
  codex_execution_mode: import('../shared/types').CodexExecutionMode | null;
  codex_permission_mode: import('../shared/types').CodexPermissionMode | null;
  codex_reasoning_effort: import('../shared/types').CodexReasoningEffort | null;
  codex_fast_mode: number | null;
  opencode_permission_mode: import('../shared/types').OpenCodePermissionMode | null;
  /**
   * The mode the session last ran with, for agents whose runner is the only
   * other place that knows it. Null until a message said one: the agent's own
   * default then. Missing on rows read before the columns existed.
   */
  bubble_permission_mode?: string | null;
  /** Where Bubble goes when a plan is approved. */
  bubble_plan_exit_mode?: string | null;
  devin_permission_mode?: string | null;
  mimo_permission_mode?: string | null;
  minimax_permission_mode?: string | null;
  antigravity_permission_mode?: string | null;
  status: string;
  cwd: string | null;
  project_cwd: string | null;
  is_chat?: number | null;
  /** 'main': the main bot's conversation. */
  session_role?: string | null;
  env_mode: import('../shared/types').ThreadEnvironmentMode | null;
  worktree_path: string | null;
  associated_worktree_path: string | null;
  associated_worktree_branch: string | null;
  associated_worktree_ref: string | null;
  agent_worktree_path: string | null;
  handoff_source_provider: string | null;
  handoff_pending: number | null;
  /** JSON TurnReport (shared/turn-report.ts): how the agent says its latest turn ended. */
  turn_report?: string | null;
  /** Plain-text preview of the latest top-level assistant reply ('' = checked, none yet; NULL = not backfilled). */
  last_assistant_preview?: string | null;
  handoff_source_session_id: string | null;
  allowed_tools: string | null;
  last_prompt: string | null;
  todo_state: string | null;
  pinned: number | null;
  folder_path: string | null;
  hidden_from_threads: number | null;
  /** The task's short number (#128), counted per machine; null for sessions kept out of the lists. */
  task_number: number | null;
  workspace_channel_id: string | null;
  team_mode: import('../shared/types').SessionTeamMode | null;
  team_id: string | null;
  session_origin: import('../shared/types').SessionSource | null;
  external_file_path: string | null;
  external_file_mtime: number | null;
  created_at: number;
  updated_at: number;
}

export interface MessageRow {
  id: string;
  session_id: string;
  message_type: string | null;
  source_origin: import('../shared/types').SessionSource | null;
  search_text: string | null;
  sort_key: number | null;
  parent_turn_id: string | null;
  delegate_call_id: string | null;
  delegate_run_id: string | null;
  data: string; // JSON string of StreamMessage
  created_at: number;
}

export interface ArtifactRow {
  id: string;
  session_id: string;
  message_id: string | null;
  kind: string;
  file_path: string;
  mime_type: string | null;
  size_bytes: number | null;
  sha256: string | null;
  created_at: number;
}

export interface DerivedSummaryRow {
  id: string;
  session_id: string;
  message_id: string | null;
  scope: string;
  source_ids: string | null;
  summary: string;
  model: string | null;
  created_at: number;
  updated_at: number;
}

// Runner 相关类型
export interface RunnerOptions {
  codexQuestionThreadId?: string;
  codexGoal?: import('../shared/session-goal').GoalAction;
  prompt: string;
  attachments?: import('../shared/types').Attachment[];
  session: SessionRow;
  resumeSessionId?: string;
  model?: string;
  betas?: string[];
  claudeAccessMode?: import('../shared/types').ClaudeAccessMode;
  claudeExecutionMode?: import('../shared/types').ClaudeExecutionMode;
  claudeReasoningEffort?: import('../shared/types').ClaudeReasoningEffort;
  codexExecutionMode?: import('../shared/types').CodexExecutionMode;
  codexPermissionMode?: import('../shared/types').CodexPermissionMode;
  codexReasoningEffort?: import('../shared/types').CodexReasoningEffort;
  codexFastMode?: boolean;
  kimiPermissionMode?: import('../shared/types').KimiPermissionMode;
  kimiThinking?: import('../shared/types').KimiThinking;
  grokPermissionMode?: import('../shared/types').GrokPermissionMode;
  grokReasoningEffort?: import('../shared/types').GrokReasoningEffort;
  deepseekPermissionMode?: import('../shared/types').DeepseekPermissionMode;
  deepseekAgentPreset?: import('../shared/types').DeepseekAgentPreset;
  deepseekReasoningEffort?: import('../shared/types').DeepseekReasoningEffort;
  devinPermissionMode?: import('../shared/types').DevinPermissionMode;
  devinThoughtLevel?: string;
  mimoPermissionMode?: import('../shared/types').MimoPermissionMode;
  mimoReasoningEffort?: string;
  minimaxPermissionMode?: import('../shared/types').MinimaxPermissionMode;
  minimaxThinkingEffort?: string;
  antigravityPermissionMode?: import('../shared/types').AntigravityPermissionMode;
  antigravityThoughtLevel?: string;
  embeddedResources?: import('./libs/provider/types').ProviderEmbeddedResource[];
  /** Set when the session is a member of an app-level workflow (plan §6.3). */
  workflowPolicy?: import('../shared/workflow').WorkflowSessionPolicy;
  codexSkills?: import('../shared/types').ProviderInputReference[];
  codexMentions?: import('../shared/types').ProviderInputReference[];
  opencodePermissionMode?: import('../shared/types').OpenCodePermissionMode;
  qoderPermissionMode?: import('../shared/types').QoderPermissionMode;
  bubblePermissionMode?: import('../shared/types').BubblePermissionMode;
  bubblePlanExitMode?: 'default' | 'bypassPermissions';
  bubbleThinkingLevel?: string;
  onMessage: (message: import('../shared/types').StreamMessage) => void;
  /**
   * Claude: the CLI started a turn on its own (a finished background task
   * woke the agent). Called before that turn's first message.
   */
  onSelfStartedTurn?: () => void;
  /**
   * Claude: host prompts the CLI will never take — cancelled before they
   * started (Stop withdrew them; called in stream order, from the CLI's own
   * lifecycle frame, before the stopped turn's result and anything sent
   * after Stop), or still queued when the runner went away.
   */
  onPromptsWithdrawn?: (promptIds: string[]) => void;
  /**
   * Claude: the CLI took a host prompt — `folded` into the running turn,
   * `opened` a turn, or `joined` the batch `openerId` opened. Called in
   * stream order, before the prompt's echo and anything of its turn.
   */
  onPromptStarted?: (started: { promptId: string; mode: 'folded' | 'opened' | 'joined'; openerId?: string }) => void;
  /** Claude: the host's id for the initial prompt (its SDK uuid; see claudePromptId). */
  claudePromptId?: string;
  onError?: (error: Error) => void;
  onPermissionRequest: (
    toolUseId: string,
    toolName: string,
    input: unknown,
    /** Display-only hints for the permission card; never sent back to the agent. */
    card?: import('../shared/types').PermissionCardHints
  ) => Promise<import('../shared/types').PermissionResult>;
  /**
   * The provider resolved/abandoned a pending permission request itself
   * (process death, stop, server-side resolution) — clear the pending UI.
   */
  onPermissionDismissed?: (toolUseId: string) => void;
  /**
   * Incremental stdout/stderr from a still-running tool call. Transient
   * display data for the live tool card — not part of the transcript.
   */
  onToolOutputDelta?: (toolUseId: string, delta: string) => void;
  onComputerUseLive?: (frame: import('../shared/computer-use').ComputerUseLiveFrame) => void;
  onComputerUseGrants?: (
    grants: import('../shared/computer-use').ComputerUseGrantView[],
    reason: string
  ) => void;
  onClaudeExecutionModeChange?: (
    mode: import('../shared/types').ClaudeExecutionMode,
    permissionMode: import('../shared/types').ClaudeAccessMode
  ) => void;
  /**
   * The Bubble agent switched its own permission mode mid-turn (plan approval).
   * `supersededBy`: the session's mode is no longer that turn's to change (see
   * the provider event).
   */
  onBubblePermissionModeChange?: (
    mode: import('../shared/types').BubblePermissionMode,
    supersededBy?: 'turn' | 'message'
  ) => void;
}

export interface RewindFilesResult {
  canRewind: boolean;
  error?: string;
  filesChanged?: string[];
  insertions?: number;
  deletions?: number;
}

export interface RunnerHandle {
  /** Acceptance of an initial question reply, before retiring its card. */
  questionAccepted?: Promise<boolean>;
  abort: () => void;
  /**
   * Tear down this runner's event subscription and abort gate WITHOUT the
   * `stopSession` side effect `abort()` carries. Only legal where a stop was
   * already issued/settled (or a respawn will re-stop): retiring a runner
   * without detaching leaks its listener, which auto-denies the replacement
   * runner's permission requests via the stale-handle guard.
   */
  detach?: () => void;
  /**
   * detach + quiet release of the provider session's local resources (event
   * loops, child processes). For retiring an errored runner: never emits
   * status_change/stop_settled/synthesized results, never throws. Absent on
   * the Claude runner (its runtime owns process lifecycle).
   */
  dispose?: () => void;
  /**
   * Softly interrupt the in-flight turn while keeping the underlying process
   * and its context alive, so the next send reuses the warm session instead
   * of paying a cold respawn. Only the Claude runner provides this (SDK
   * streaming-input mode); absent on other providers.
   */
  interrupt?: () => Promise<void>;
  /**
   * Name the task from this live session without a turn and without writing
   * to its transcript (Claude Code's generate_session_title). Absent where the
   * agent cannot; the caller then asks in a conversation of its own.
   */
  generateTitle?: (description: string) => Promise<string | undefined>;
  /**
   * Claude: the Stop press. Cancels every queued host prompt by uuid, then
   * interrupts — written in one tick, ahead of anything sent later. The
   * withdrawals settle through onPromptsWithdrawn; stopped prompts the
   * interrupt could not reach are interrupted when their turn opens.
   */
  stopTurn?: () => Promise<void>;
  /**
   * Claude: the CLI reports prompt lifecycle frames, so the runner tracks
   * each prompt and handles Stop's follow-up interrupts itself.
   */
  tracksPromptIdentity?: () => boolean;
  /**
   * Two-phase stop (codex): request `turn/interrupt` and resolve once the
   * provider confirms the turn terminal (`turn/completed(interrupted)`) or
   * the confirmation window times out. `confirmed: false` means the stop was
   * never acknowledged — the turn may still be finishing server-side. Keeps
   * the event subscription alive for the duration; absent on other providers.
   */
  interruptAndSettle?: () => Promise<{ confirmed: boolean }>;
  /**
   * Drop every prompt handed to send() that has not reached the input queue
   * yet (preparing a prompt is async — attachments are read from disk).
   * Returns how many prompts were dropped so the caller can remove them from
   * its turn accounting: a cancelled prompt never starts a turn and never
   * produces a result. Only the Claude runner provides this.
   */
  cancelPendingPrompts?: () => number;
  /**
   * Stop one background task (a backgrounded subagent, workflow or command)
   * while the turn and every other task keep running. Only the Claude runner
   * provides this; it declares perTaskStopAffordance, so the session's Stop
   * spares background tasks and this is how the user stops one.
   */
  stopTask?: (taskId: string) => Promise<void>;
  /**
   * The end of a running background command's output, or null when the task
   * isn't a command whose output file this runner knows. Claude runner only.
   */
  readTaskOutput?: (taskId: string) => Promise<import('../shared/background-task-output').BackgroundTaskOutput | null>;
  /**
   * Rewind checkpointed files to their state at a specific SDK user message.
   * Only available while the underlying SDK query is alive (Claude runner with
   * file checkpointing enabled); absent on other providers.
   */
  rewindFiles?: (
    userMessageId: string,
    options?: { dryRun?: boolean }
  ) => Promise<RewindFilesResult>;
  /**
   * Claude: switch the permission mode of the live SDK query (mid-turn too),
   * the way the composer's picker asks for it. The runner reports the result
   * through onClaudeExecutionModeChange, which persists and broadcasts it.
   * Absent on other providers: they take their mode with the next send.
   */
  setClaudePermissionMode?: (
    accessMode: import('../shared/types').ClaudeAccessMode,
    executionMode: import('../shared/types').ClaudeExecutionMode
  ) => Promise<void>;
  send: (
    prompt: string,
    attachments?: import('../shared/types').Attachment[],
    model?: string,
    codexSkills?: import('../shared/types').ProviderInputReference[],
    codexMentions?: import('../shared/types').ProviderInputReference[],
    // The full per-turn option envelope (one named type across the dispatch
    // site, this handle, and agent-loop's merge — see warm-send-options.ts).
    options?: import('./libs/warm-send-options').WarmSendOptions
  ) => void | Promise<boolean>;
}

// 内部会话状态
export interface SessionState {
  pendingPermissions: Map<
    string,
    {
      resolve: (result: import('../shared/types').PermissionResult) => void;
      reject: (error: Error) => void;
    }
  >;
}
