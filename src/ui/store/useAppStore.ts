import { codexAttention } from '../../shared/codex-async-questions';
import { useWorkflowStore } from './useWorkflowStore';
import { startFailed, startSucceeded } from '../utils/start-lease';
import { clearDraftComposer } from '../utils/draft-composer';
import { useFollowUpStore } from './useFollowUpStore';
import { useBotStore } from './useBotStore';
import { usePageStore } from './usePageStore';
import { useSessionOrganizationStore, changeSessionOrganization } from './useSessionOrganizationStore';
import { create } from 'zustand';
import { opensTurn } from '../../shared/turn-boundary';
import { MAIN_BOT_NAME } from '../../shared/main-bot';
import { createJSONStorage, persist } from 'zustand/middleware';
import { rendererStateStorage } from '../utils/renderer-state-storage';
import { toast } from 'sonner';
import { agentBrowserRevealDecision } from '../utils/agent-browser-reveal';
import { normalizeSessionTitleInput } from '../../shared/session-rename';
import {
  extractAssistantPreviewFromMessage,
  extractLatestAssistantPreview,
} from '../../shared/assistant-preview';
import * as tree from './layout-tree';
import type { PaneId, SplitEdge, WorkspaceLayout } from './layout-tree';
import {
  deriveLegacyFields,
  legacyPaneToLeafId,
  repairLayout,
  resolveWorkspaceLayout,
  WORKSPACE_LAYOUT_SCHEMA_VERSION,
} from './layout-adapter';
import type {
  ActiveWorkspace,
  AgentProvider,
  AppState,
  AppActions,
  ChatLayoutMode,
  ChatPaneId,
  ChatPaneState,
  ChatSidebarView,
  WorkspaceSurface,
  ProjectUtilityPanelKind,
  ProjectUtilityPanelTarget,
  ProjectFileOpenInput,
  ReviewDiffSelection,
  ReviewDiffSelectionInput,
  SessionRightPanelFileState,
  SessionView,
  ServerEvent,
  SessionInfo,
  StreamMessage,
  ContentBlock,
  Attachment,
  SearchFilters,
  SearchMatch,
  SettingsTab,
  McpSettingsRuntime,
  UsageSettingsProvider,
  FolderConfig,
  Theme,
  ThemeTypefaces,
  AppearanceState,
  ThemeVariant,
  ThemeRecipe,
  WorkspaceChannel,
  SessionTeamMode,
  McpServerStatus,
} from '../types';
import {
  DEFAULT_APPEARANCE,
  applyPreset,
  migrateLegacyFonts,
  normalizeAppearance,
  patchRecipe,
  patchTypefaces,
  renderAppearance,
  resetVariant,
} from '../theme/themes';
import { DEFAULT_WORKSPACE_CHANNEL_ID, type WorkflowPromptKind } from '../../shared/types';
import {
  appendComputerUseLiveFrame,
  hydrateComputerUseFramesFromMessages,
  mergeComputerUseLiveFrame,
  mergeHydratedComputerUseFrames,
  shouldAcceptComputerUseLive,
} from '../../shared/computer-use';
import { getMessageContentBlocks } from '../utils/message-content';
import { loadNewTaskProvider } from '../utils/composer-agents';
import {
  DEFAULT_SIDEBAR_WIDTH,
  SIDEBAR_WIDTH_VERSION,
  restorePersistedSidebarWidth,
  sanitizeSidebarWidth,
} from '../utils/sidebar-width';
import { StreamDeltaCoalescer } from '../utils/stream-delta-coalescer';
import { archiveRetryStream, restoreRetryHistory } from '../utils/stream-retry';
import { resolvesStreamRetry } from '../../shared/stream-retry';
import { useComposerQueueStore } from './useComposerQueueStore';
import { applySessionAgentSelection } from '../utils/session-model';
import { useBrowserStateStore } from './useBrowserStateStore';
import { useWidgetDraftStore } from './useWidgetDraftStore';
import { useDesignDraftStore } from './useDesignDraftStore';
import { terminalTabs } from '../terminal/terminal-tabs';
import {
  SIDE_CHAT_PENDING_TAB,
  SIMULATOR_PICK_TAB,
  addRightUtilityTab,
  getRightUtilityTabKind,
  isRightUtilityBrowserTab,
  isRightUtilityFileTab,
  resolveRightUtilityTabOpen,
  resolveRightUtilityTabOpenPreservingActive,
  workflowMemberTab,
  taskTab,
  createLauncherTabId,
  replaceLauncherTab,
} from '../utils/right-utility-tabs';
import { iosSimulatorTabId } from '../../shared/ios-simulator';
import {
  captureLiveRightPanel,
  emptyRightPanelSnapshot,
  liveFieldsFromRightPanel,
  liveRightPanelEquals,
  migrateRightPanelSessionId,
  parseRightPanelBySessionId,
  persistRightPanelBySessionId,
  pruneRightPanelBySessionId,
  rightPanelSessionKey,
  sanitizeRightPanelSnapshot,
  switchSessionRightPanel,
  withFileTabsForUtilityTab,
} from '../utils/session-right-panel';

// P1: renderer-side coalescing of streaming text/thinking deltas. Lives at
// module scope (one per renderer); the emitter is bound inside
// handleServerEvent where set/get are in scope.
const streamDeltaCoalescer = new StreamDeltaCoalescer();

const DEFAULT_SKIN_OPACITY = 0.3;

// Clamp so a bad persisted value can't fully hide the wallpaper or drown the UI.
function sanitizeSkinOpacity(value: unknown): number {
  const numeric = typeof value === 'number' && Number.isFinite(value) ? value : DEFAULT_SKIN_OPACITY;
  return Math.min(0.8, Math.max(0.05, numeric));
}

function applyAppearance({
  theme,
  themeState,
  uiFontFamily,
  chatCodeFontFamily,
}: {
  theme: Theme;
  themeState: AppearanceState;
  uiFontFamily: string;
  chatCodeFontFamily: string;
}) {
  renderAppearance({ mode: theme, state: themeState, uiFontFamily, codeFontFamily: chatCodeFontFamily });
}

type Store = AppState & AppActions;
type SetState = (
  partial: Store | Partial<Store> | ((state: Store) => Store | Partial<Store>)
) => void;
const runtimeNoticeClearTimers = new Map<string, number>();
let projectFileOpenRequestCounter = 0;

type RightPanelFullscreen = Store['rightPanelFullscreen'];
const FULLSCREEN_TAB_KINDS = new Set<string>(['browser', 'files', 'review', 'images', 'design', 'terminal', 'task']);

/**
 * Fullscreen belongs to the right panel, not to one tab: opening or switching
 * tabs keeps it. It follows the active tab when that kind has its own
 * fullscreen view; other kinds (sources, side chats…) keep the current value so
 * the panel stays full-width.
 */
function fullscreenFollowingTab(
  current: RightPanelFullscreen,
  target: ProjectUtilityPanelTarget | null | undefined
): RightPanelFullscreen {
  if (!current || !target) return current;
  const kind = getRightUtilityTabKind(target);
  return FULLSCREEN_TAB_KINDS.has(kind) ? (kind as RightPanelFullscreen) : current;
}

function pickLiveRightPanel(state: Pick<
  Store,
  | 'rightUtilityTabs'
  | 'activeRightUtilityTab'
  | 'rightUtilityPanelHidden'
  | 'rightPanelFullscreen'
  | 'reviewDiffSelection'
>) {
  return {
    rightUtilityTabs: state.rightUtilityTabs,
    activeRightUtilityTab: state.activeRightUtilityTab,
    rightUtilityPanelHidden: state.rightUtilityPanelHidden,
    rightPanelFullscreen: state.rightPanelFullscreen,
    reviewDiffSelection: state.reviewDiffSelection,
  };
}

function normalizeReviewDiffSelection(selection: ReviewDiffSelectionInput): ReviewDiffSelection {
  return {
    ...selection,
    records: selection.records ? selection.records.map((record) => ({ ...record })) : undefined,
    requestedAt: selection.requestedAt ?? Date.now(),
  };
}

function getProjectChannelKey(cwd?: string | null): string {
  return cwd?.trim() || '__no_project__';
}

function normalizeWorkspaceChannelId(value?: string | null): string {
  const trimmed = value?.trim();
  return trimmed || DEFAULT_WORKSPACE_CHANNEL_ID;
}

function normalizeWorkspaceChannelName(value: string): string {
  return value
    .trim()
    .replace(/^#+/, '')
    .replace(/\s+/g, '-')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .toLowerCase();
}

function createDefaultWorkspaceChannel(projectCwd?: string | null): WorkspaceChannel {
  const now = Date.now();
  return {
    id: DEFAULT_WORKSPACE_CHANNEL_ID,
    projectCwd: projectCwd?.trim() || '',
    name: 'all',
    createdAt: now,
    updatedAt: now,
  };
}

function ensureDefaultWorkspaceChannel(
  channels: WorkspaceChannel[] | undefined,
  projectCwd?: string | null
): WorkspaceChannel[] {
  const existing = channels || [];
  if (existing.some((channel) => channel.id === DEFAULT_WORKSPACE_CHANNEL_ID)) {
    return existing;
  }
  return [createDefaultWorkspaceChannel(projectCwd), ...existing];
}

function resolveActiveChannelIdForProject(
  activeChannelByProject: Record<string, string>,
  cwd?: string | null
): string {
  return normalizeWorkspaceChannelId(activeChannelByProject[getProjectChannelKey(cwd)]);
}

function applyActiveProjectChannel(
  activeChannelByProject: Record<string, string>,
  session?: Pick<SessionView, 'scope' | 'cwd' | 'channelId'> | null
): Record<string, string> {
  if (!session || session.scope === 'dm') {
    return activeChannelByProject;
  }

  return {
    ...activeChannelByProject,
    [getProjectChannelKey(session.cwd)]: normalizeWorkspaceChannelId(session.channelId),
  };
}

function normalizeSessionTeamMode(value: unknown): SessionTeamMode {
  return value === 'solo' || value === 'team' || value === 'manual'
    ? value
    : 'channel_default';
}

type AssistantStreamMessage = StreamMessage & { type: 'assistant' };

function clearRuntimeNoticeTimer(sessionId: string): void {
  const timer = runtimeNoticeClearTimers.get(sessionId);
  if (timer !== undefined) {
    window.clearTimeout(timer);
    runtimeNoticeClearTimers.delete(sessionId);
  }
}

function scheduleRuntimeNoticeClear(sessionId: string, set: SetState): void {
  clearRuntimeNoticeTimer(sessionId);
  const timer = window.setTimeout(() => {
    runtimeNoticeClearTimers.delete(sessionId);
    set((state) => {
      const session = state.sessions[sessionId];
      if (!session || state.activeSessionId !== sessionId || !session.runtimeNotice) {
        return state;
      }

      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...session,
            runtimeNotice: undefined,
          },
        },
      };
    });
  }, 2000);

  runtimeNoticeClearTimers.set(sessionId, timer);
}

function isAssistantStreamMessage(message: StreamMessage): message is AssistantStreamMessage {
  return message.type === 'assistant';
}

function getAssistantText(message: AssistantStreamMessage): string {
  return message.message.content
    .filter((block): block is ContentBlock & { type: 'text' } => block.type === 'text')
    .map((block) => block.text || '')
    .join('');
}

function mergeAssistantText(existingText: string, incomingText: string, incomingStreaming: boolean): string {
  if (incomingStreaming || incomingText.length === 0) {
    return `${existingText}${incomingText}`;
  }
  if (incomingText.startsWith(existingText)) {
    return incomingText;
  }
  if (existingText.startsWith(incomingText)) {
    return existingText;
  }
  return `${existingText}${incomingText}`;
}

function mergeCodexAssistantMessage(
  existing: AssistantStreamMessage,
  incoming: AssistantStreamMessage
): AssistantStreamMessage {
  const existingText = getAssistantText(existing);
  const incomingText = getAssistantText(incoming);
  const nextText = mergeAssistantText(existingText, incomingText, incoming.streaming === true);
  const existingNonText = existing.message.content.filter((block) => block.type !== 'text');
  const incomingNonText = incoming.message.content.filter((block) => block.type !== 'text');
  const nextNonText = incomingNonText.length > 0 ? incomingNonText : existingNonText;
  const nextContent: ContentBlock[] = [
    ...nextNonText,
    ...(nextText ? [{ type: 'text' as const, text: nextText }] : []),
  ];

  return {
    ...incoming,
    createdAt: existing.createdAt,
    message: {
      ...incoming.message,
      content: nextContent,
    },
  };
}

function shouldPreserveStreamingStateForMessage(
  provider: SessionInfo['provider'],
  message: StreamMessage
): boolean {
  // Subagent (Task) messages commit while the top-level agent may still be
  // streaming its own partial — they must not reset that buffer. Neither may
  // a background task ending: the CLI reports it between stream deltas.
  // Nor may the host's echo of a prompt it sent: a steer's echo lands while
  // the turn is still streaming (a new turn's prompt already reset it).
  if (
    message.parentToolUseId ||
    (message.type === 'user' && message.hostEcho) ||
    message.type === 'goal_completed' ||
    (message.type === 'system' && (message.subtype === 'background_task_ended' || message.subtype === 'approval_review'))
  ) {
    return true;
  }
  // Grok interleaves tool calls, tool results and command-list pushes with the
  // text it is still streaming. Only the COMMIT of that text (or of the
  // reasoning) may clear the buffer — anything else arriving mid-answer would
  // wipe the visible partial, leaving the trace alone until the turn ends and
  // the committed message re-rendered the answer from scratch.
  if (provider === 'grok') {
    return !isGrokStreamCommit(message);
  }
  // DeepSeek (SDK session events) interleaves tool calls/results with live
  // reasoning/text deltas exactly like Grok: only a committed text/thinking
  // message may clear the buffer.
  if (provider === 'deepseek') {
    return !isGrokStreamCommit(message);
  }
  // Devin, MiMo, MiniMax Code and Antigravity (ACP) narrate between tool calls the same way.
  if (provider === 'devin' || provider === 'mimo' || provider === 'minimax' || provider === 'antigravity') {
    return !isGrokStreamCommit(message);
  }

  return (
    (provider === 'codex' &&
      ((message.type === 'assistant' && message.streaming === true) ||
        (message.type === 'system' && message.subtype === 'token_usage'))) ||
    // Kimi and Bubble emit token_usage mid-turn between steps; it must
    // not reset the in-flight streaming buffer either.
    ((provider === 'kimi' || provider === 'bubble') && message.type === 'system' && message.subtype === 'token_usage')
  );
}

/** The non-streaming assistant message that lands a finished text/thinking block. */
function isGrokStreamCommit(message: StreamMessage): boolean {
  if (message.type !== 'assistant' || message.streaming === true) {
    return false;
  }
  return getMessageContentBlocks(message).some(
    (block) => block.type === 'text' || block.type === 'thinking'
  );
}

function sanitizeChatSplitRatio(ratio: number | undefined, fallback = 0.5): number {
  if (typeof ratio !== 'number' || Number.isNaN(ratio)) return fallback;
  return Math.min(0.65, Math.max(0.35, ratio));
}

function createDefaultChatPanes(activeSessionId: string | null): Record<ChatPaneId, ChatPaneState> {
  return {
    primary: { id: 'primary', sessionId: activeSessionId, surface: 'chat' },
    secondary: { id: 'secondary', sessionId: null, surface: 'chat' },
  };
}

function normalizeActivePaneId(value: unknown): ChatPaneId {
  return value === 'secondary' ? 'secondary' : 'primary';
}

function normalizeChatLayoutMode(value: unknown): ChatLayoutMode {
  return value === 'split' ? 'split' : 'single';
}

function normalizeChatPanes(
  panes: import('../../shared/types').UiResumeState['chatPanes'] | undefined,
  fallbackSessionId: string | null,
  layoutMode: ChatLayoutMode
): Record<ChatPaneId, ChatPaneState> {
  return {
    primary: {
      id: 'primary',
      sessionId: panes?.primary?.sessionId ?? fallbackSessionId,
      surface: 'chat',
    },
    secondary: {
      id: 'secondary',
      // The secondary pane (Side Chat) only holds a session while the split is
      // active. Persisted state can carry a stale secondary sessionId from
      // before this invariant was enforced; drop it unless we're in split mode
      // so the Side Chat restores to its empty "Drop a conversation here" state.
      sessionId: layoutMode === 'split' ? panes?.secondary?.sessionId ?? null : null,
      surface: 'chat',
    },
  };
}

function getInitialRightUtilityTab(
  resumeState: import('../../shared/types').UiResumeState | null
): ProjectUtilityPanelTarget | null {
  if (resumeState?.projectTreeCollapsed === false) {
    return normalizeProjectPanelView(resumeState.projectPanelView) === 'changes'
      ? 'review'
      : 'files';
  }
  return null;
}

function persistUiResumeStateSnapshot(state: Pick<
  AppState,
  | 'activeSessionId'
  | 'showNewSession'
  | 'projectCwd'
  | 'projectTreeCollapsed'
  | 'projectPanelView'
  | 'workspaceLayout'
  | 'chatLayoutMode'
  | 'savedSplitVisible'
  | 'activePaneId'
  | 'chatPanes'
  | 'chatSplitRatio'
>): void {
  if (typeof window === 'undefined' || !window.electron?.saveUiResumeState) {
    return;
  }

  void window.electron.saveUiResumeState({
    schemaVersion: WORKSPACE_LAYOUT_SCHEMA_VERSION,
    workspaceLayout: state.workspaceLayout,
    activeSessionId: state.activeSessionId,
    showNewSession: state.showNewSession,
    projectCwd: state.projectCwd,
    projectTreeCollapsed: state.projectTreeCollapsed,
    projectPanelView: state.projectPanelView,
    // Legacy two-pane fields kept in the blob as a compat shadow so an older
    // app version can still restore a (collapsed) layout after a downgrade.
    chatLayoutMode: state.chatLayoutMode,
    savedSplitVisible: state.savedSplitVisible,
    activePaneId: state.activePaneId,
    chatPanes: {
      primary: { ...state.chatPanes.primary, id: 'primary' },
      secondary: { ...state.chatPanes.secondary, id: 'secondary' },
    },
    chatSplitRatio: state.chatSplitRatio,
  });
}

function getInitialUiResumeState(): import('../../shared/types').UiResumeState | null {
  if (typeof window === 'undefined' || !window.electron?.getUiResumeStateSync) {
    return null;
  }

  try {
    return window.electron.getUiResumeStateSync();
  } catch {
    return null;
  }
}

const initialUiResumeState = getInitialUiResumeState();
const initialRightUtilityTab = getInitialRightUtilityTab(initialUiResumeState);
const initialWorkspaceLayout = repairLayout(
  resolveWorkspaceLayout(initialUiResumeState as Parameters<typeof resolveWorkspaceLayout>[0])
);
const initialLegacyPaneFields = deriveLegacyFields(initialWorkspaceLayout);

// Build the legacy pane patch (chatPanes/chatLayoutMode/activePaneId/...) from a
// layout tree. workspaceLayout is the source of truth; these fields are derived
// after every layout mutation so existing two-pane consumers keep working.
function layoutPatch(layout: WorkspaceLayout) {
  const legacy = deriveLegacyFields(layout);
  return {
    workspaceLayout: layout,
    chatLayoutMode: legacy.chatLayoutMode,
    savedSplitVisible: legacy.savedSplitVisible,
    activePaneId: legacy.activePaneId,
    chatPanes: {
      primary: {
        id: 'primary' as const,
        sessionId: legacy.chatPanes.primary.sessionId,
        surface: legacy.chatPanes.primary.surface ?? ('chat' as const),
      },
      secondary: {
        id: 'secondary' as const,
        sessionId: legacy.chatPanes.secondary.sessionId,
        surface: legacy.chatPanes.secondary.surface ?? ('chat' as const),
      },
    },
    chatSplitRatio: legacy.chatSplitRatio,
    activeSessionId: tree.activeSessionId(layout),
  };
}

// Build a fresh (unhydrated) SessionView from a server SessionInfo — used when a
// session appears outside the normal session.list flow (e.g. forking). History
// is loaded lazily by ChatPane once the pane mounts.
/**
 * A time the main process named, or undefined when it named none: a row from
 * before the time was kept, a list from an older Mac. Zero and NaN are no time.
 */
function knownTime(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

function freshSessionViewFromInfo(info: import('../../shared/types').SessionInfo): SessionView {
  return {
    id: info.id,
    title: info.title,
    titlePending: info.titlePending === true,
    number: info.number,
    status: info.status,
    scope: info.scope,
    agentId: info.agentId || null,
    source: info.source || 'aegis',
    readOnly: info.readOnly === true,
    cwd: info.cwd,
    projectCwd: info.projectCwd ?? info.cwd ?? null,
    isChat: info.isChat,
    botConversationId: info.botConversationId,
    replyBot: info.replyBot,
    envMode: info.envMode ?? (info.worktreePath ? 'worktree' : 'local'),
    worktreePath: info.worktreePath ?? null,
    associatedWorktreePath: info.associatedWorktreePath ?? null,
    associatedWorktreeBranch: info.associatedWorktreeBranch ?? null,
    associatedWorktreeRef: info.associatedWorktreeRef ?? null,
    agentWorktreePath: info.agentWorktreePath ?? null,
    claudeSessionId: info.claudeSessionId,
    provider: info.provider || 'claude',
    model: info.model,
    betas: info.betas,
    claudeAccessMode: normalizeClaudeAccessMode(info.claudeAccessMode),
    claudeExecutionMode: normalizeClaudeExecutionMode(info.claudeExecutionMode, info.claudeAccessMode),
    claudeReasoningEffort: normalizeClaudeReasoningEffort(info.claudeReasoningEffort),
    codexExecutionMode: normalizeCodexExecutionMode(info.codexExecutionMode),
    codexPermissionMode: info.codexPermissionMode,
    codexReasoningEffort: info.codexReasoningEffort,
    codexFastMode: info.codexFastMode,
    kimiPermissionMode: info.kimiPermissionMode,
    kimiRuntime: info.kimiRuntime,
    grokPermissionMode: info.grokPermissionMode,
    grokReasoningEffort: info.grokReasoningEffort,
    deepseekAgentPreset: info.deepseekAgentPreset,
    opencodePermissionMode: info.opencodePermissionMode,
    bubblePermissionMode: info.bubblePermissionMode,
    pinned: info.pinned || false,
    folderPath: info.folderPath || null,
    hiddenFromThreads: info.hiddenFromThreads === true,
    channelId: normalizeWorkspaceChannelId(info.channelId),
    teamMode: normalizeSessionTeamMode(info.teamMode),
    teamId: info.teamId || null,
    handoffSourceProvider: info.handoffSourceProvider || null,
    device: info.device,
    remoteSettings: info.remoteSettings,
    codexAttention: info.codexAttention,
    turnReport: info.turnReport ?? null,
    lastAssistantPreview: info.lastAssistantPreview ?? null,
    latestClaudeModelUsage: info.latestClaudeModelUsage,
    messages: [],
    hydrated: false,
    historyCursor: null,
    hasMoreHistory: false,
    loadingMoreHistory: false,
    permissionRequests: [],
    computerUseLive: null,
    computerUseFrames: [],
    computerUseGrants: [],
    streaming: createEmptyStreamingState(),
    createdAt: info.createdAt,
    updatedAt: info.updatedAt,
  };
}

function createEmptyStreamingState() {
  return {
    isStreaming: false,
    text: '',
    thinking: '',
  };
}

function createDraftSessionView(
  cwd?: string | null,
  channelId?: string | null,
  options?: Partial<Pick<
    SessionView,
    | 'title'
    | 'scope'
    | 'agentId'
    | 'provider'
    | 'model'
    | 'claudeAccessMode'
    | 'claudeExecutionMode'
    | 'claudeReasoningEffort'
    | 'codexExecutionMode'
    | 'codexPermissionMode'
    | 'codexReasoningEffort'
    | 'codexFastMode'
    | 'kimiPermissionMode'
    | 'deepseekAgentPreset'
    | 'opencodePermissionMode'
    | 'teamMode'
    | 'teamId'
    | 'projectCwd'
    | 'envMode'
    | 'worktreePath'
    | 'associatedWorktreePath'
    | 'associatedWorktreeBranch'
    | 'associatedWorktreeRef'
  >>
): SessionView {
  const now = Date.now();
  const id = `draft-${now}-${Math.random().toString(36).slice(2, 8)}`;

  return {
    id,
    title: options?.title || 'New Chat',
    status: 'idle',
    scope: options?.scope || 'project',
    agentId: options?.agentId || null,
    source: 'aegis',
    readOnly: false,
    isDraft: true,
    cwd: cwd || undefined,
    projectCwd: options?.projectCwd !== undefined ? options.projectCwd : cwd || null,
    envMode: options?.envMode || 'local',
    worktreePath: options?.worktreePath ?? null,
    associatedWorktreePath: options?.associatedWorktreePath ?? null,
    associatedWorktreeBranch: options?.associatedWorktreeBranch ?? null,
    associatedWorktreeRef: options?.associatedWorktreeRef ?? null,
    channelId: normalizeWorkspaceChannelId(channelId),
    teamMode: options?.teamMode || 'channel_default',
    teamId: options?.teamId || null,
    provider: options?.provider || loadNewTaskProvider(),
    model: options?.model,
    claudeAccessMode: options?.claudeAccessMode,
    claudeExecutionMode: options?.claudeExecutionMode || 'execute',
    claudeReasoningEffort: options?.claudeReasoningEffort || 'high',
    codexExecutionMode: options?.codexExecutionMode,
    codexPermissionMode: options?.codexPermissionMode,
    codexReasoningEffort: options?.codexReasoningEffort,
    codexFastMode: options?.codexFastMode,
    kimiPermissionMode: options?.kimiPermissionMode,
    deepseekAgentPreset: options?.deepseekAgentPreset,
    opencodePermissionMode: options?.opencodePermissionMode,
    hiddenFromThreads: false,
    messages: [],
    hydrated: true,
    historyCursor: null,
    hasMoreHistory: false,
    loadingMoreHistory: false,
    permissionRequests: [],
    streaming: createEmptyStreamingState(),
    runtimeNotice: undefined,
    createdAt: now,
    updatedAt: now,
  };
}

function normalizeProjectPanelView(
  value: import('../../shared/types').UiResumeState['projectPanelView'] | 'git' | null | undefined
): import('../types').ProjectPanelView {
  if (value === 'changes') {
    return value;
  }
  return 'files';
}

function normalizeClaudeAccessMode(value: unknown): import('../types').ClaudeAccessMode {
  switch (typeof value === 'string' ? value.trim() : '') {
    case 'fullAccess':
    case 'bypassPermissions':
      return 'bypassPermissions';
    case 'acceptEdits':
    case 'plan':
    case 'dontAsk':
    case 'auto':
      return value as import('../types').ClaudeAccessMode;
    default:
      return 'default';
  }
}

function normalizeClaudeExecutionMode(
  value: unknown,
  accessMode?: unknown
): import('../types').ClaudeExecutionMode {
  if (normalizeClaudeAccessMode(accessMode) === 'plan') {
    return 'plan';
  }
  return value === 'plan' ? 'plan' : 'execute';
}

function normalizeClaudeReasoningEffort(value: unknown): import('../types').ClaudeReasoningEffort {
  if (typeof value !== 'string') {
    return 'high';
  }
  switch (value.trim().toLowerCase()) {
    case 'low':
    case 'medium':
    case 'high':
    case 'xhigh':
    case 'max':
      return value.trim().toLowerCase() as import('../types').ClaudeReasoningEffort;
    default:
      return 'high';
  }
}

function normalizeCodexExecutionMode(value: unknown): import('../types').CodexExecutionMode {
  return value === 'plan' ? 'plan' : 'execute';
}

function sanitizeHistoryMessages(messages: StreamMessage[]): StreamMessage[] {
  return messages.filter((message) => message.type !== 'stream_event');
}

function framesFromComputerUseHistory(
  sessionId: string,
  current: import('../../shared/computer-use').ComputerUseLiveFrame[] | null | undefined,
  messages: StreamMessage[]
): import('../../shared/computer-use').ComputerUseLiveFrame[] {
  return mergeHydratedComputerUseFrames(
    current,
    hydrateComputerUseFramesFromMessages({ sessionId, messages })
  );
}

function extractLatestClaudeModelUsage(
  messages: StreamMessage[],
  preferredModel?: string | null
): import('../../shared/types').LatestClaudeModelUsage | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.type !== 'result' || !message.modelUsage) {
      continue;
    }

    const entries = Object.entries(message.modelUsage);
    if (entries.length === 0) {
      continue;
    }

    const preferred = preferredModel?.trim().toLowerCase();
    const chosen =
      (preferred
        ? entries.find(([model]) => model.trim().toLowerCase() === preferred)
        : undefined) ||
      entries.sort((left, right) => {
        const leftTokens = (left[1].inputTokens || 0) + (left[1].outputTokens || 0);
        const rightTokens = (right[1].inputTokens || 0) + (right[1].outputTokens || 0);
        return rightTokens - leftTokens;
      })[0];

    if (!chosen || !chosen[1].contextWindow) {
      continue;
    }

    return {
      model: chosen[0],
      usage: chosen[1],
    };
  }

  return undefined;
}

/** The MCP settings page confirms a save before the main process answers; a
 * save that left a file unchanged replaces that toast instead of following it. */
export const MCP_SAVE_TOAST_ID = 'mcp-save';

export const useAppStore = create<Store>()(
  persist<Store, [], [], unknown>(
    (set, get) => ({
      // 状态
      connected: false,
      sessions: {},
      workspaceChannelsByProject: {},
      activeChannelByProject: {},
      activeSessionId: initialUiResumeState?.activeSessionId ?? null,
      mainBotSessionId: null,
      activeWorkspace: 'chat' as ActiveWorkspace,
      chatSidebarView: 'threads' as ChatSidebarView,
      workspaceLayout: initialWorkspaceLayout,
      chatLayoutMode: initialLegacyPaneFields.chatLayoutMode,
      savedSplitVisible: initialLegacyPaneFields.savedSplitVisible,
      activePaneId: initialLegacyPaneFields.activePaneId,
      chatPanes: {
        primary: {
          id: 'primary',
          sessionId: initialLegacyPaneFields.chatPanes.primary.sessionId,
          surface: initialLegacyPaneFields.chatPanes.primary.surface ?? 'chat',
        },
        secondary: {
          id: 'secondary',
          sessionId: initialLegacyPaneFields.chatPanes.secondary.sessionId,
          surface: initialLegacyPaneFields.chatPanes.secondary.surface ?? 'chat',
        },
      },
      chatSplitRatio: initialLegacyPaneFields.chatSplitRatio,
      showNewSession: initialUiResumeState?.showNewSession ?? true,
      newSessionKey: 0,
      sidebarCollapsed: false,
      reviewSidebarCollapsed: false,
      sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
      sidebarWidthVersion: SIDEBAR_WIDTH_VERSION,
      globalError: null,
      pendingStart: false,
      pendingDraftSessionId: null,
      draftPromotion: null,
      // Hydration lives in the store (single owner): components used to keep
      // per-instance "already requested" refs that never retried on failure
      // and double-requested across App/ChatPane — a failed first request
      // left the session permanently unhydrated for the app run.
      requestSessionHydration: (sessionId) => {
        const session = get().sessions[sessionId];
        if (!session || session.hydrated || session.hydrationPending) {
          return;
        }
        set((state) => {
          const current = state.sessions[sessionId];
          if (!current) return state;
          return {
            sessions: {
              ...state.sessions,
              [sessionId]: {
                ...current,
                hydrationPending: true,
                hydrationAttempts: (current.hydrationAttempts ?? 0) + 1,
              },
            },
          };
        });
        // Direct call (not useIPC's sendEvent) — useIPC imports this store.
        window.electron.sendClientEvent({ type: 'session.history', payload: { sessionId } });
      },

      retrySessionHydration: (sessionId) => {
        set((state) => {
          const current = state.sessions[sessionId];
          if (!current) return state;
          return {
            sessions: {
              ...state.sessions,
              [sessionId]: { ...current, hydrationError: false, hydrationAttempts: 0 },
            },
          };
        });
        get().requestSessionHydration(sessionId);
      },

      loadOlderSessionHistory: (sessionId) => {
        const session = get().sessions[sessionId];
        if (!session?.historyCursor || session.loadingMoreHistory) {
          return;
        }

        set((state) => {
          const current = state.sessions[sessionId];
          if (!current) return state;
          return {
            sessions: {
              ...state.sessions,
              [sessionId]: {
                ...current,
                loadingMoreHistory: true,
              },
            },
          };
        });

        window.electron
          .loadOlderSessionHistory(sessionId, session.historyCursor, 100)
          .then((payload) => {
            set((state) => {
              const current = state.sessions[sessionId];
              if (!current) return state;
              const sanitizedMessages = sanitizeHistoryMessages(payload.messages);
              const nextMessages = restoreRetryHistory(
                [...sanitizedMessages, ...current.messages], current.status
              ).messages;
              return {
                sessions: {
                  ...state.sessions,
                  [sessionId]: {
                    ...current,
                    messages: nextMessages,
                    historyCursor: payload.cursor ?? null,
                    hasMoreHistory: payload.hasMore === true,
                    loadingMoreHistory: false,
                    computerUseFrames: framesFromComputerUseHistory(
                      sessionId,
                      current.computerUseFrames,
                      nextMessages
                    ),
                    latestClaudeModelUsage:
                      extractLatestClaudeModelUsage(nextMessages, current.model),
                  },
                },
              };
            });
          })
          .catch((error) => {
            console.error('Failed to load older session history:', error);
            set((state) => {
              const current = state.sessions[sessionId];
              if (!current) return state;
              return {
                sessions: {
                  ...state.sessions,
                  [sessionId]: {
                    ...current,
                    loadingMoreHistory: false,
                  },
                },
              };
            });
          });
      },
      projectCwd: initialUiResumeState?.projectCwd ?? null,
      projectTreeCwd: null,
      projectTree: null,
      // No resume state (first launch): the right panel starts closed, and must
      // be persisted as closed too, or the next launch reopens an empty Files tab.
      projectTreeCollapsed: initialUiResumeState?.projectTreeCollapsed ?? true,
      projectPanelView: normalizeProjectPanelView(initialUiResumeState?.projectPanelView),
      rightUtilityTabs: initialRightUtilityTab ? [initialRightUtilityTab] : [],
      activeRightUtilityTab: initialRightUtilityTab,
      rightUtilityPanelHidden: false,
      rightPanelBySessionId: initialRightUtilityTab
        ? {
            [rightPanelSessionKey(initialUiResumeState?.activeSessionId ?? null)]: {
              ...emptyRightPanelSnapshot(),
              tabs: [initialRightUtilityTab],
              activeTab: initialRightUtilityTab,
            },
          }
        : {},
      // Ephemeral by design: side chats never survive a reload — the forked
      // sessions are hidden from the sidebar and die with their tabs.
      sideChats: {},
      rightUtilityInstantRevealPending: false,
      pendingProjectFileOpen: null,
      reviewDiffSelection: null,
      browserPanelOpen: false,
      rightPanelFullscreen: null,
      rightPanelFullscreenChat: false,
      sessionsLoaded: false,
      // 搜索状态
      sidebarSearchQuery: '',
      activeFilters: { timeRange: 'all' },
      inSessionSearchOpen: false,
      inSessionSearchQuery: '',
      inSessionSearchResults: [],
      inSessionSearchCurrentIndex: 0,
      searchPaletteOpen: false,
      historyNavigationTarget: null,
      // MCP 状态
      mcpServers: {},
      mcpGlobalServers: {},
      mcpProjectServers: {},
      mcpCodexGlobalServers: {},
      mcpOpencodeGlobalServers: {},
      mcpOpencodeProjectServers: {},
      mcpKimiGlobalServers: {},
      mcpKimiProjectServers: {},
      mcpQoderGlobalServers: {},
      mcpBubbleGlobalServers: {},
      mcpDeepseekGlobalServers: {},
      mcpDeepseekProjectServers: {},
      mcpServerStatus: [],
      claudeUserSkills: [],
      claudeProjectSkills: [],
      claudeSkillsUserRoot: '',
      claudeSkillsProjectRoot: undefined,
      // Settings 状态
      showSettings: false,
      draftStartMode: {},
      activeSettingsTab: 'general' as SettingsTab,
      usageSettingsProvider: 'all' as UsageSettingsProvider,
      mcpSettingsRuntime: 'claude' as McpSettingsRuntime,
      agentSetupOpen: false,
      agentSetupDismissedAt: null,
      agentSetupCompletedAt: null,
      updateStatus: {
        available: false,
        version: null,
        autoDetected: false,
        phase: 'idle',
        progress: null,
        error: null,
      },
      pendingChatInjection: null,
      // 文件夹
      folderConfigs: [],
      // 主题
      theme: 'system' as const,
      themeState: DEFAULT_APPEARANCE,
      uiFontFamily: '',
      chatCodeFontFamily: '',
      // 皮肤壁纸
      skinImage: null,
      skinImageData: null,
      skinOpacity: DEFAULT_SKIN_OPACITY,
      computerUsePreviewSessionId: null,

  // Actions
  setConnected: (connected) => set({ connected }),

  renameSession: async (sessionId, value) => {
    const title = normalizeSessionTitleInput(value);
    const session = get().sessions[sessionId];
    if (!session) throw new Error('This conversation is no longer available.');
    if (title === session.title) return;
    const result = session.isDraft
      ? { title, updatedAt: Date.now() }
      : await window.electron.renameSession(sessionId, title);
    get().handleServerEvent({ type: 'session.renamed', payload: { sessionId, ...result } });
  },

  handleServerEvent: (event: ServerEvent) => {
    // Streaming deltas are coalesced before they hit the store (P1). The
    // emitter is rebound on every dispatch — set/get are stable, this just
    // keeps the coalescer decoupled from store construction order.
    streamDeltaCoalescer.setEmitter((payload) => handleStreamMessage(payload, set, get));
    switch (event.type) {
      case 'session.open':
        get().setActiveWorkspace('chat');
        get().setActiveSession(event.payload.sessionId);
        break;

      case 'session.list':
        handleSessionList(event.payload.sessions, set, get);
        break;

      case 'session.renamed':
        set((state) => {
          const { sessionId, title, updatedAt } = event.payload;
          const session = state.sessions[sessionId];
          if (!session) return state;
          return { sessions: { ...state.sessions, [sessionId]: {
            ...session, title, updatedAt,
            ...(session.isDraft ? { draftTitleEdited: true } : {}),
          } } };
        });
        break;

      case 'session.status':
        // A non-running status clears the streaming bubble (stop/idle/error).
        // A buffered tail flushed AFTER that clear would revive a ghost
        // bubble nothing ever cleans up — drop it instead. For running
        // statuses flush first so ordering matches the unbatched world.
        if (event.payload.status === 'running') {
          streamDeltaCoalescer.flushSession(event.payload.sessionId);
        } else {
          streamDeltaCoalescer.discardSession(event.payload.sessionId);
          useWidgetDraftStore.getState().clear(event.payload.sessionId);
          useDesignDraftStore.getState().clear(event.payload.sessionId);
          // Live tool output only makes sense while the run is in flight.
          set((state) => {
            const session = state.sessions[event.payload.sessionId];
            if (!session?.toolLiveOutput || Object.keys(session.toolLiveOutput).length === 0) {
              return state;
            }
            return {
              ...state,
              sessions: {
                ...state.sessions,
                [event.payload.sessionId]: { ...session, toolLiveOutput: undefined },
              },
            };
          });
        }
        startSucceeded(event.payload.startId);
        handleSessionStatus(event.payload, set, get);
        break;

      case 'session.history':
        // History reload (rewind/refresh) rebuilds messages and streaming
        // state — a stale buffered tail must not be appended afterwards.
        streamDeltaCoalescer.discardSession(event.payload.sessionId);
        handleSessionHistory(event.payload, set);
        break;

      case 'session.agentWorktree':
        set((state) => {
          const session = state.sessions[event.payload.sessionId];
          if (!session) return state;
          return { sessions: { ...state.sessions, [session.id]: { ...session, agentWorktreePath: event.payload.path } } };
        });
        break;

      case 'session.deleted':
        // Its terminals were kept alive across session switches; they end here.
        terminalTabs.dropOwner(event.payload.sessionId);
        streamDeltaCoalescer.discardSession(event.payload.sessionId);
        useWidgetDraftStore.getState().clear(event.payload.sessionId);
        useDesignDraftStore.getState().clear(event.payload.sessionId);
        // What was typed for it and never sent goes with it.
        clearDraftComposer(event.payload.sessionId);
        handleSessionDeleted(event.payload.sessionId, set, get);
        break;

      case 'stream.task_pictures': {
        const { sessionId, createdAt, reportPictures } = event.payload;
        set(state => {
          const session = state.sessions[sessionId];
          if (!session?.messages.length) return state;
          const messages = session.messages.slice();
          // The live turn may be longer than the loaded history window.
          const opener = messages.findLastIndex(opensTurn);
          if (opener >= 0 && messages[opener].createdAt !== createdAt) return state;
          const index = Math.max(opener, 0);
          messages[index] = { ...messages[index], reportPictures };
          return { sessions: { ...state.sessions, [sessionId]: { ...session, messages } } };
        });
        break;
      }

      case 'stream.user_prompt':
        // The prompt echo resets the streaming buffer; deltas buffered from
        // before the echo belong to the pre-echo world — drop them (same
        // visible result as today, where the echo wipes them an instant
        // after they rendered). A steer joins the live turn instead: its
        // buffered deltas are still that turn's output.
        if (event.payload.steer || event.payload.deferred) {
          streamDeltaCoalescer.flushSession(event.payload.sessionId);
        } else {
          streamDeltaCoalescer.discardSession(event.payload.sessionId);
        }
        handleUserPrompt(event.payload, set);
        break;

      case 'stream.prompts_withdrawn':
        handlePromptsWithdrawn(event.payload, set);
        break;

      case 'stream.prompt_started':
        handlePromptStarted(event.payload, set);
        break;

      case 'stream.message':
        if (event.payload.message.type === 'assistant' && event.payload.message.codexQuestion) {
          const { sessionId, message } = event.payload;
          const item = codexAttention(message, sessionId);
          if (item) set(state => {
            const session = state.sessions[sessionId];
            if (!session || session.codexAttention?.some(entry => entry.uuid === item.uuid)) return state;
            return { sessions: { ...state.sessions, [sessionId]: {
              ...session, codexAttention: [...(session.codexAttention ?? []), item],
            } } };
          });
        }
        if (event.payload.message.type === 'widget_draft') {
          // A show_widget call still being written: drawn live, never kept.
          useWidgetDraftStore.getState().put(event.payload.sessionId, event.payload.message);
          break;
        }
        if (event.payload.message.type === 'design_draft') {
          // Boards still being written: drawn on the canvas, never kept.
          useDesignDraftStore.getState().put(event.payload.sessionId, event.payload.message);
          break;
        }
        if (event.payload.message.type === 'user' || event.payload.message.type === 'assistant') {
          const { message, sessionId } = event.payload;
          const drafts = useDesignDraftStore.getState();
          if (drafts.drafts[sessionId] && Array.isArray(message.message.content)) {
            for (const block of message.message.content) {
              if (block.type === 'tool_result') drafts.finish(sessionId, block.tool_use_id);
            }
          }
        }
        if (event.payload.message.type === 'system' && event.payload.message.subtype === 'background_tasks') {
          // The running background tasks, replaced whole: live state, not
          // transcript. Every turn opens with an init, so the list must not
          // follow inits; the runner clears it when a process starts or ends.
          const { sessionId, message } = event.payload;
          set((state) => {
            const session = state.sessions[sessionId];
            if (!session) return state;
            const previous = new Map(session.backgroundTasks?.map(task => [task.taskId, task.firstSeenAt]));
            const now = Date.now();
            const backgroundTasks = message.tasks.map(task => ({ ...task, firstSeenAt: previous.get(task.taskId) ?? now }));
            return { sessions: { ...state.sessions, [sessionId]: { ...session, backgroundTasks } } };
          });
          break;
        }
        if (event.payload.message.type === 'system' && event.payload.message.subtype === 'context_usage') {
          // Claude Code's own context window figures: live state, not transcript.
          const { sessionId, message } = event.payload;
          set((state) => {
            const session = state.sessions[sessionId];
            if (!session) return state;
            return {
              ...state,
              sessions: { ...state.sessions, [sessionId]: { ...session, claudeContextUsage: message.contextUsage } },
            };
          });
          break;
        }
        if (!streamDeltaCoalescer.push(event.payload)) {
          handleStreamMessage(event.payload, set, get);
        }
        break;

      case 'stream.tool_output_delta':
        set((state) => {
          const session = state.sessions[event.payload.sessionId];
          if (!session) return state;
          const prev = session.toolLiveOutput?.[event.payload.toolUseId] || '';
          // Keep only a bounded tail — the card renders the last few lines
          // and the authoritative full output arrives with the tool result.
          const next = (prev + event.payload.delta).slice(-16000);
          return {
            ...state,
            sessions: {
              ...state.sessions,
              [event.payload.sessionId]: {
                ...session,
                toolLiveOutput: { ...session.toolLiveOutput, [event.payload.toolUseId]: next },
              },
            },
          };
        });
        break;

      case 'codex.question.resolved': {
        const { sessionId, messageId, resolution } = event.payload;
        set(state => {
          const session = state.sessions[sessionId];
          if (!session) return state;
          const messages = session.messages.map(message =>
            message.type === 'assistant' && message.uuid === messageId && message.codexQuestion
              ? { ...message, codexQuestion: { ...message.codexQuestion, resolution } }
              : message);
          return { sessions: { ...state.sessions, [sessionId]: {
            ...session, messages, codexAttention: session.codexAttention?.filter(entry => entry.uuid !== messageId),
          } } };
        });
        break;
      }

      case 'permission.request':
        handlePermissionRequest(event.payload, set);
        break;

      case 'workflow.updated':
        useWorkflowStore.getState().upsert(event.payload);
        break;

      case 'follow-up.updated':
        useFollowUpStore.getState().upsert(event.payload);
        break;

      case 'bots.changed':
        void useBotStore.getState().refresh();
        break;

      case 'pages.changed':
        usePageStore.getState().noteChanged(event.payload.pageId, event.payload.at);
        break;

      case 'session.turn_report':
        set((state) => {
          const session = state.sessions[event.payload.sessionId];
          if (!session) return state;
          return {
            ...state,
            sessions: {
              ...state.sessions,
              [event.payload.sessionId]: { ...session, turnReport: event.payload.report },
            },
          };
        });
        break;

      case 'permission.dismissed':
        set((state) => {
          const session = state.sessions[event.payload.sessionId];
          if (!session) return state;
          const remaining = session.permissionRequests.filter(
            (request) => request.toolUseId !== event.payload.toolUseId
          );
          if (remaining.length === session.permissionRequests.length) return state;
          return {
            ...state,
            sessions: {
              ...state.sessions,
              [event.payload.sessionId]: { ...session, permissionRequests: remaining },
            },
          };
        });
        break;

      case 'computerUse.live':
        set((state) => {
          const session = state.sessions[event.payload.sessionId];
          if (!session || !shouldAcceptComputerUseLive(session.status)) return state;
          const frame = event.payload.frame;
          const previous = session.computerUseFrames || [];
          return {
            ...state,
            sessions: {
              ...state.sessions,
              [event.payload.sessionId]: {
                ...session,
                computerUseLive: mergeComputerUseLiveFrame(session.computerUseLive || null, frame),
                computerUseFrames: appendComputerUseLiveFrame(previous, frame),
              },
            },
          };
        });
        break;

      case 'computerUse.grants':
        set((state) => {
          const session = state.sessions[event.payload.sessionId];
          if (!session) return state;
          return {
            ...state,
            sessions: {
              ...state.sessions,
              [event.payload.sessionId]: { ...session, computerUseGrants: event.payload.grants },
            },
          };
        });
        break;

      case 'computerUse.preview':
        set({
          computerUsePreviewSessionId: event.payload.open ? event.payload.sessionId : null,
        });
        break;

      case 'computerUse.stopped':
        set((state) => {
          const session = state.sessions[event.payload.sessionId];
          if (!session && state.computerUsePreviewSessionId !== event.payload.sessionId) return state;
          return {
            ...state,
            computerUsePreviewSessionId:
              state.computerUsePreviewSessionId === event.payload.sessionId
                ? null
                : state.computerUsePreviewSessionId,
            sessions: session
              ? {
                  ...state.sessions,
                  [event.payload.sessionId]: { ...session, computerUseLive: null },
                }
              : state.sessions,
          };
        });
        break;

      case 'runner.error': {
        const rejected = event.payload.rejectedFollowUp;
        if (rejected) {
          useComposerQueueStore.getState().enqueue(rejected.sessionId, {
            id: crypto.randomUUID(),
            needsEdit: true,
            displayPrompt: rejected.prompt,
            effectivePrompt: rejected.effectivePrompt ?? rejected.prompt,
            attachments: rejected.attachments ?? [],
            directoryReferences: rejected.directoryReferences,
            reviewComments: rejected.reviewComments,
            references: {},
          });
          set({ globalError: event.payload.message });
          break;
        }
        // A composer's start that failed before its session existed gives the message back.
        startFailed(event.payload.startId);
        set({ globalError: event.payload.message, pendingStart: false, pendingDraftSessionId: null });
        // Session-scoped hydration failure: retry once automatically, then
        // surface the manual Retry affordance. Gated on hydrationPending so
        // unrelated runner errors don't consume hydration attempts.
        const errorSessionId = (event.payload as { sessionId?: string }).sessionId;
        if (errorSessionId) {
          const failed = get().sessions[errorSessionId];
          if (failed?.hydrated) set(state => ({ sessions: { ...state.sessions, [errorSessionId]: { ...state.sessions[errorSessionId], lastTurnError: event.payload.message } } }));
          if (failed && !failed.hydrated && failed.hydrationPending) {
            const attempts = failed.hydrationAttempts ?? 1;
            set((state) => {
              const current = state.sessions[errorSessionId];
              if (!current) return state;
              return {
                sessions: {
                  ...state.sessions,
                  [errorSessionId]: {
                    ...current,
                    hydrationPending: false,
                    hydrationError: attempts >= 2,
                  },
                },
              };
            });
            if (attempts < 2) {
              get().requestSessionHydration(errorSessionId);
            }
          }
        }
        break;
      }

      case 'codex.modelCatalogUpdated':
        // The app-server pushed the authoritative model catalog; the codex
        // model-config hook re-fetches (fast-mode eligibility may change).
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('codex-model-config-updated'));
        }
        break;
      case 'codex.mcpOauthLoginCompleted':
        // An MCP OAuth flow finished — the MCP settings panel listens and
        // refreshes runtime status / shows the outcome.
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('codex-mcp-oauth-completed', { detail: event.payload })
          );
        }
        break;

      case 'bubble.modelCatalogUpdated':
        // Background live discovery merged new models into the disk cache;
        // the bubble model-config hook re-fetches (instant local read).
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('bubble-model-config-updated'));
        }
        break;

      case 'kimi.modelConfigUpdated':
        // Background server-metadata enrichment finished (thinking tiers);
        // the kimi model-config hook re-fetches and hits the warm cache.
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('kimi-model-config-updated'));
        }
        break;

      case 'qoder.modelConfigUpdated':
        // The qoder adapter refreshed its catalog after a session boot (or a
        // setModel re-init); the qoder model-config hook re-fetches so the
        // picker shows the full model list.
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('qoder-model-config-updated'));
        }
        break;

      case 'project.tree':
        set({
          projectTreeCwd: event.payload.cwd,
          projectTree: event.payload.tree,
        });
        break;

      case 'project.file':
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('aegis:project-file-changed', { detail: event.payload })
          );
        }
        break;

      case 'app.update':
        set({ updateStatus: event.payload });
        break;

      case 'mcp.config':
        set({
          mcpServers: event.payload.servers,
          mcpGlobalServers: event.payload.globalServers || event.payload.servers,
          mcpProjectServers: event.payload.projectServers || {},
          mcpCodexGlobalServers: event.payload.codexGlobalServers || {},
          mcpOpencodeGlobalServers: event.payload.opencodeGlobalServers || {},
          mcpOpencodeProjectServers: event.payload.opencodeProjectServers || {},
          mcpKimiGlobalServers: event.payload.kimiGlobalServers || {},
          mcpKimiProjectServers: event.payload.kimiProjectServers || {},
          mcpQoderGlobalServers: event.payload.qoderGlobalServers || {},
          mcpBubbleGlobalServers: event.payload.bubbleGlobalServers || {},
          mcpDeepseekGlobalServers: event.payload.deepseekGlobalServers || {},
          mcpDeepseekProjectServers: event.payload.deepseekProjectServers || {},
        });
        if (event.payload.saveErrors?.length) {
          toast.error(event.payload.saveErrors.join('\n'), { id: MCP_SAVE_TOAST_ID });
        }
        break;

      case 'mcp.status':
        set({ mcpServerStatus: event.payload.servers });
        break;

      case 'skills.list':
        set({
          claudeUserSkills: event.payload.userSkills,
          claudeProjectSkills: event.payload.projectSkills,
          claudeSkillsUserRoot: event.payload.userRoot,
          claudeSkillsProjectRoot: event.payload.projectRoot,
        });
        break;

      case 'session.pinned':
        handleSessionPinned(event.payload, set, get);
        break;

      case 'folder.list':
      case 'folder.changed':
        set({ folderConfigs: event.payload.folders });
        break;

      case 'session.folderChanged':
        handleSessionFolderChanged(event.payload, set, get);
        break;

      case 'session.channelChanged':
        handleSessionChannelChanged(event.payload, set, get);
        break;

      case 'session.teamChanged':
        handleSessionTeamChanged(event.payload, set, get);
        break;

      // 系统通知点击回位
      case 'app.focusSession': {
        const { sessionId, messageId } = event.payload;
        get().setActiveSession(sessionId);
        set({ showSettings: false });
        if (messageId) {
          get().setRightPanelFullscreen(null);
          get().setChatSidebarView('threads');
          const pending = get().sessions[sessionId]?.codexAttention?.some(item => item.uuid === messageId);
          set({
            attentionTarget: pending ? { sessionId, messageId } : undefined,
            historyNavigationTarget: pending ? null : { sessionId, messageId, nonce: Date.now() },
          });
        }
        break;
      }

      // Browser Use：agent 动作自动打开会话浏览器面板（Codex parity）
      case 'browser.open-panel': {
        // An agent acting on an extra browser tab reveals that tab.
        const tab = event.payload.tab;
        const target: ProjectUtilityPanelTarget =
          tab && tab.startsWith('browser:') ? (tab as ProjectUtilityPanelTarget) : 'browser';
        const reveal = () => {
          if (event.payload.sessionId !== get().activeSessionId) get().setActiveSession(event.payload.sessionId);
          set({ showSettings: false });
          get().openRightUtilityTab(target, { instantReveal: true });
        };
        const decision = agentBrowserRevealDecision({
          sessionId: event.payload.sessionId,
          activeSessionId: get().activeSessionId,
          browserTabShown: get().activeRightUtilityTab === target && !get().rightUtilityPanelHidden,
          settingsOpen: get().showSettings,
          now: Date.now(),
        });
        if (decision === 'reveal') reveal();
        break;
      }

      // An agent booted a simulator or launched its app: show the device in
      // the chat's pane, in place of a pane still waiting for a device.
      case 'ios-simulator.open-panel': {
        const target = iosSimulatorTabId(event.payload.udid) as ProjectUtilityPanelTarget;
        const decision = agentBrowserRevealDecision({
          sessionId: event.payload.sessionId,
          activeSessionId: get().activeSessionId,
          browserTabShown: get().activeRightUtilityTab === target && !get().rightUtilityPanelHidden,
          settingsOpen: get().showSettings,
          now: Date.now(),
        });
        if (decision !== 'reveal') break;
        const waiting = get().rightUtilityTabs.includes(SIMULATOR_PICK_TAB) ? SIMULATOR_PICK_TAB : undefined;
        get().openRightUtilityTab(target, { instantReveal: true, ...(waiting ? { replace: waiting } : {}) });
        break;
      }
    }
  },

  setActiveSession: (sessionId) => {
    // MainBotRow acknowledges a reply only when the chat is visible in the front window.
    if (sessionId && sessionId !== get().mainBotSessionId && useSessionOrganizationStore.getState().sessions[sessionId]?.unread) {
      void changeSessionOrganization({ kind: 'unread', sessionId, unread: false }).catch(error => toast.error(String(error)));
    }
    // Load the session into the focused leaf (works for single or N-pane).
    set((state) => {
      const active = tree.getActiveLeaf(state.workspaceLayout);
      const layout = tree.placeSession(state.workspaceLayout, active.id, sessionId);
      const session = sessionId ? state.sessions[sessionId] : null;
      return {
        ...layoutPatch(layout),
        activeWorkspace: 'chat',
        // Forcing a session shows it; clearing leaves the new-session flag as-is.
        showNewSession: sessionId ? false : state.showNewSession,
        activeChannelByProject: session
          ? applyActiveProjectChannel(state.activeChannelByProject, session)
          : state.activeChannelByProject,
      };
    });

    persistUiResumeStateSnapshot(get());

    if (sessionId && get().sessions[sessionId]?.runtimeNotice) {
      scheduleRuntimeNoticeClear(sessionId, set);
    }
  },


  setActiveWorkspace: (activeWorkspace) =>
    set((state) => {
      const visibleSessionIds = Object.values(state.sessions)
        .filter((session) => !session.hiddenFromThreads)
        .sort((left, right) => right.updatedAt - left.updatedAt)
        .map((session) => session.id);
      const nextActiveSessionId =
        state.activeSessionId && state.sessions[state.activeSessionId] && !state.sessions[state.activeSessionId].hiddenFromThreads
          ? state.activeSessionId
          : visibleSessionIds[0] || null;

      return {
        activeWorkspace,
        ...layoutPatch(
          tree.placeSession(
            state.workspaceLayout,
            tree.getActiveLeaf(state.workspaceLayout).id,
            nextActiveSessionId
          )
        ),
        activeChannelByProject: nextActiveSessionId && state.sessions[nextActiveSessionId]
          ? applyActiveProjectChannel(state.activeChannelByProject, state.sessions[nextActiveSessionId])
          : state.activeChannelByProject,
      };
    }),

  setChatSidebarView: (chatSidebarView) => set({ chatSidebarView }),

  createWorkspaceChannel: (projectCwd, name) => {
    const projectKey = getProjectChannelKey(projectCwd);
    const channelId = normalizeWorkspaceChannelName(name);
    if (!channelId || channelId === DEFAULT_WORKSPACE_CHANNEL_ID) {
      return null;
    }

    const now = Date.now();
    set((state) => {
      const currentChannels = ensureDefaultWorkspaceChannel(
        state.workspaceChannelsByProject[projectKey],
        projectCwd
      );
      if (currentChannels.some((channel) => channel.id === channelId)) {
        return {
          activeChannelByProject: {
            ...state.activeChannelByProject,
            [projectKey]: channelId,
          },
        };
      }

      return {
        workspaceChannelsByProject: {
          ...state.workspaceChannelsByProject,
          [projectKey]: [
            ...currentChannels,
            {
              id: channelId,
              projectCwd,
              name: channelId,
              createdAt: now,
              updatedAt: now,
            },
          ],
        },
        activeChannelByProject: {
          ...state.activeChannelByProject,
          [projectKey]: channelId,
        },
      };
    });

    return channelId;
  },

  renameWorkspaceChannel: (projectCwd, channelId, newName) => {
    if (channelId === DEFAULT_WORKSPACE_CHANNEL_ID) return false;

    const projectKey = getProjectChannelKey(projectCwd);
    const normalizedName = normalizeWorkspaceChannelName(newName);
    if (!normalizedName || normalizedName === DEFAULT_WORKSPACE_CHANNEL_ID) {
      return false;
    }

    const now = Date.now();
    let renamed = false;
    set((state) => {
      const currentChannels = state.workspaceChannelsByProject[projectKey];
      if (!currentChannels) return {};

      const nextChannels = currentChannels.map((channel) => {
        if (channel.id === channelId) {
          renamed = true;
          return { ...channel, name: normalizedName, updatedAt: now };
        }
        return channel;
      });

      if (!renamed) return {};

      return {
        workspaceChannelsByProject: {
          ...state.workspaceChannelsByProject,
          [projectKey]: nextChannels,
        },
      };
    });

    return renamed;
  },

  setActiveChannelForProject: (projectCwd, channelId) =>
    set((state) => ({
      activeChannelByProject: {
        ...state.activeChannelByProject,
        [getProjectChannelKey(projectCwd)]: normalizeWorkspaceChannelId(channelId),
      },
    })),

  setSessionChannel: (sessionId, channelId) =>
    set((state) => {
      const session = state.sessions[sessionId];
      if (!session) {
        return state;
      }

      const normalizedChannelId = normalizeWorkspaceChannelId(channelId);
      if (session.scope === 'dm') {
        return {
          sessions: {
            ...state.sessions,
            [sessionId]: {
              ...session,
              channelId: normalizedChannelId,
              updatedAt: Date.now(),
            },
          },
        };
      }

      const projectKey = getProjectChannelKey(session.cwd);
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...session,
            channelId: normalizedChannelId,
            updatedAt: Date.now(),
          },
        },
        activeChannelByProject: {
          ...state.activeChannelByProject,
          [projectKey]: normalizedChannelId,
        },
      };
    }),

  setSessionTeam: (sessionId, teamMode, teamId) =>
    set((state) => {
      const session = state.sessions[sessionId];
      if (!session) return state;
      const normalizedMode = normalizeSessionTeamMode(teamMode);
      const normalizedTeamId =
        normalizedMode === 'team' || normalizedMode === 'manual'
          ? teamId?.trim() || null
          : null;
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...session,
            teamMode: normalizedMode,
            teamId: normalizedTeamId,
            updatedAt: Date.now(),
          },
        },
      };
    }),

  setActivePane: (activePaneId) => {
    set((state) => ({
      ...layoutPatch(
        tree.setActivePane(state.workspaceLayout, legacyPaneToLeafId(state.workspaceLayout, activePaneId))
      ),
      activeWorkspace: 'chat',
    }));
    persistUiResumeStateSnapshot(get());
  },

  setActivePaneById: (leafId) => {
    set((state) => ({
      ...layoutPatch(tree.setActivePane(state.workspaceLayout, leafId)),
      activeWorkspace: 'chat',
    }));
    persistUiResumeStateSnapshot(get());
  },

  setChatLayoutMode: (chatLayoutMode) => {
    set((state) => {
      if (chatLayoutMode === 'single') {
        const active = tree.getActiveLeaf(state.workspaceLayout);
        return layoutPatch(
          tree.singleLayout(tree.makeLeaf(active.id, active.sessionId, active.surface))
        );
      }
      if (tree.isSplit(state.workspaceLayout)) return {};
      const active = tree.getActiveLeaf(state.workspaceLayout);
      return layoutPatch(tree.splitPane(state.workspaceLayout, active.id, 'right', null));
    });
    persistUiResumeStateSnapshot(get());
  },

  // savedSplitVisible is derived from workspaceLayout; retained as a no-op.
  setSavedSplitVisible: () => {},

  setChatPaneSession: (paneId, sessionId) => {
    set((state) => ({
      ...layoutPatch(
        tree.placeSession(state.workspaceLayout, legacyPaneToLeafId(state.workspaceLayout, paneId), sessionId)
      ),
      activeWorkspace: 'chat',
      showNewSession: sessionId === null,
    }));
    persistUiResumeStateSnapshot(get());
  },

  setChatPaneSurface: (paneId, surface) => {
    set((state) => ({
      ...layoutPatch(
        tree.setPaneSurface(state.workspaceLayout, legacyPaneToLeafId(state.workspaceLayout, paneId), surface)
      ),
      activeWorkspace: 'chat',
    }));
    persistUiResumeStateSnapshot(get());
  },

  setChatSplitRatio: (chatSplitRatio) => {
    set((state) => {
      const ratio = sanitizeChatSplitRatio(chatSplitRatio);
      const root = state.workspaceLayout.root;
      if (root.type !== 'split' || root.children.length !== 2) {
        return { chatSplitRatio: ratio };
      }
      return layoutPatch(tree.resizeSplit(state.workspaceLayout, root.id, [ratio, 1 - ratio]));
    });
    persistUiResumeStateSnapshot(get());
  },

  resizeSplitById: (splitId, sizes) => {
    set((state) => layoutPatch(tree.resizeSplit(state.workspaceLayout, splitId, sizes)));
    persistUiResumeStateSnapshot(get());
  },

  splitPaneAt: (leafId, edge, sessionId) => {
    set((state) => {
      const targetSession = sessionId ? state.sessions[sessionId] : null;
      return {
        ...layoutPatch(tree.splitPane(state.workspaceLayout, leafId, edge, sessionId)),
        activeChannelByProject: applyActiveProjectChannel(state.activeChannelByProject, targetSession),
        activeWorkspace: 'chat',
        showNewSession: sessionId === null,
      };
    });
    persistUiResumeStateSnapshot(get());
  },

  placeSessionInPane: (leafId, sessionId) => {
    set((state) => {
      const targetSession = sessionId ? state.sessions[sessionId] : null;
      return {
        ...layoutPatch(tree.placeSession(state.workspaceLayout, leafId, sessionId)),
        activeChannelByProject: applyActiveProjectChannel(state.activeChannelByProject, targetSession),
        activeWorkspace: 'chat',
        showNewSession: sessionId === null,
      };
    });
    persistUiResumeStateSnapshot(get());
  },

  closePaneById: (leafId) => {
    set((state) => layoutPatch(tree.closePane(state.workspaceLayout, leafId)));
    persistUiResumeStateSnapshot(get());
  },

  movePaneTo: (leafId, targetLeafId, edge) => {
    set((state) => layoutPatch(tree.movePane(state.workspaceLayout, leafId, targetLeafId, edge)));
    persistUiResumeStateSnapshot(get());
  },

  forkSessionToPane: async (sessionId, destination = 'pane') => {
    const result = await window.electron.forkSession(sessionId);
    if (!result?.ok || !result.session) {
      if (result?.message) toast.error(result.message);
      return;
    }
    const view = freshSessionViewFromInfo(result.session);
    set((state) => ({ sessions: { ...state.sessions, [view.id]: view } }));
    if (destination !== 'pane') {
      get().setActiveSession(view.id);
      if (destination === 'worktree') {
        try {
          const moved = await window.electron.moveSessionToWorktree(view.id);
          if (!moved.ok) throw new Error(moved.message || 'Could not create worktree');
        } catch (error) {
          toast.error(`Fork created locally, but worktree creation failed: ${error instanceof Error ? error.message : error}`);
          return;
        }
      }
      toast.success(destination === 'worktree' ? 'Forked into a new worktree' : 'Conversation forked');
      return;
    }
    // Open the fork beside the focused pane (or fill it if the pane is empty).
    const active = tree.getActiveLeaf(get().workspaceLayout);
    if (active.sessionId === null) {
      get().placeSessionInPane(active.id, view.id);
    } else {
      get().splitPaneAt(active.id, 'right', view.id);
    }
    toast.success('Forked into a new pane');
  },

  setMainBotSessionId: (sessionId) => set({ mainBotSessionId: sessionId }),

  openMainBot: async () => {
    let info: import('../../shared/types').SessionInfo;
    try {
      info = await window.electron.openMainBot();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : `${MAIN_BOT_NAME} could not be opened.`);
      return;
    }
    set((state) => ({
      mainBotSessionId: info.id,
      sessions: state.sessions[info.id] ? state.sessions : { ...state.sessions, [info.id]: freshSessionViewFromInfo(info) },
    }));
    const store = get();
    store.setShowSettings(false);
    store.setActiveSession(info.id);
    if (get().rightPanelFullscreen) store.setRightPanelFullscreenChat(true);
    store.setShowNewSession(false);
    store.setActiveWorkspace('chat');
    store.setChatSidebarView('threads');
  },

  handoffSessionToProvider: async (sessionId, targetProvider) => {
    const result = await window.electron.sessionHandoff({ sessionId, targetProvider });
    if (!result?.ok || !result.session) {
      if (result?.message) toast.error(result.message);
      return;
    }
    const view = freshSessionViewFromInfo(result.session);
    set((state) => ({ sessions: { ...state.sessions, [view.id]: view } }));
    // Handoff continues the same work — take over the focused pane.
    const active = tree.getActiveLeaf(get().workspaceLayout);
    get().placeSessionInPane(active.id, view.id);
    toast.success('Handed off to a new session — context carries over on your next message.');
  },


  closeSplitChat: () => {
    // Collapse the whole tree down to a single pane showing the focused session.
    set((state) => {
      const active = tree.getActiveLeaf(state.workspaceLayout);
      const collapsed = tree.singleLayout(tree.makeLeaf(active.id, active.sessionId, active.surface));
      return { ...layoutPatch(collapsed), showNewSession: active.sessionId === null };
    });
    persistUiResumeStateSnapshot(get());
  },

  swapChatPanes: () => {
    set((state) => {
      const leaves = tree.allLeaves(state.workspaceLayout.root);
      if (leaves.length < 2) return {};
      return layoutPatch(tree.swapLeaves(state.workspaceLayout, leaves[0].id, leaves[1].id));
    });
    persistUiResumeStateSnapshot(get());
  },

  setShowNewSession: (show) => {
    set((state) => {
      if (!show) {
        return { showNewSession: false, activeWorkspace: 'chat' };
      }
      const active = tree.getActiveLeaf(state.workspaceLayout);
      return {
        ...layoutPatch(tree.placeSession(state.workspaceLayout, active.id, null)),
        activeWorkspace: 'chat',
        newSessionKey: state.newSessionKey + 1,
        showNewSession: true,
      };
    });
    persistUiResumeStateSnapshot(get());
  },

  setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),


  setSidebarWidth: (width) => set((state) => ({
    sidebarWidth: sanitizeSidebarWidth(width, state.sidebarWidth),
  })),

  setProjectCwd: (cwd) => {
    set({ projectCwd: cwd });
    persistUiResumeStateSnapshot(get());
  },

  setProjectTree: (cwd, tree) => set({ projectTreeCwd: cwd, projectTree: tree }),

  setProjectTreeCollapsed: (collapsed) => {
    set((state) => {
      // Another tab kind became active; fullscreen stays with the panel.
      if (collapsed) return { projectTreeCollapsed: true };

      const target = state.projectPanelView === 'changes' ? 'review' : 'files';
      const opened = resolveRightUtilityTabOpenPreservingActive(
        state.rightUtilityTabs,
        target,
        state.activeRightUtilityTab
      );
      return {
        projectTreeCollapsed: false,
        rightUtilityTabs: opened.tabs,
        activeRightUtilityTab: opened.activeTab,
        rightUtilityPanelHidden: false,
        rightPanelFullscreen: state.rightPanelFullscreen,
      };
    });
    persistUiResumeStateSnapshot(get());
  },

  setProjectPanelView: (projectPanelView) => {
    set((state) => {
      const target = projectPanelView === 'changes' ? 'review' : 'files';
      const opened = state.projectTreeCollapsed
        ? null
        : resolveRightUtilityTabOpenPreservingActive(
            state.rightUtilityTabs,
            target,
            state.activeRightUtilityTab
          );
      return {
        projectPanelView,
        rightUtilityTabs: opened ? opened.tabs : state.rightUtilityTabs,
        activeRightUtilityTab: opened ? opened.activeTab : state.activeRightUtilityTab,
        rightUtilityPanelHidden: opened ? false : state.rightUtilityPanelHidden,
      };
    });
    persistUiResumeStateSnapshot(get());
  },

  setActiveRightUtilityTab: (target) => {
    set((state) => ({
      activeRightUtilityTab: target,
      rightPanelFullscreen: fullscreenFollowingTab(state.rightPanelFullscreen, target),
      rightPanelFullscreenChat: false,
      rightUtilityTabs: target ? addRightUtilityTab(state.rightUtilityTabs, target) : state.rightUtilityTabs,
      rightUtilityPanelHidden: target ? false : state.rightUtilityPanelHidden,
    }));
  },

  openRightUtilityTab: (target, options) => {
    set((state) => {
      const opened = resolveRightUtilityTabOpen(state.rightUtilityTabs, target, options);
      const activeKind = getRightUtilityTabKind(opened.activeTab);
      const patch: Partial<Store> = {
        rightUtilityTabs: options?.replace
          ? replaceLauncherTab(state.rightUtilityTabs, opened.tabs, opened.activeTab, options.replace)
          : opened.tabs,
        activeRightUtilityTab: opened.activeTab,
        rightUtilityPanelHidden: false,
        rightPanelFullscreen: fullscreenFollowingTab(state.rightPanelFullscreen, opened.activeTab),
        rightPanelFullscreenChat: false,
      };

      // Only a reveal has a width tween to skip: the panel is currently
      // hidden, or not mounted at all (no tabs / no active tab).
      const isReveal =
        state.rightUtilityPanelHidden ||
        state.rightUtilityTabs.length === 0 ||
        !state.activeRightUtilityTab;
      if (options?.instantReveal && isReveal) {
        patch.rightUtilityInstantRevealPending = true;
      }

      if (activeKind === 'files' || activeKind === 'review') {
        patch.projectPanelView = activeKind === 'review' ? 'changes' : 'files';
        patch.projectTreeCollapsed = false;
        patch.browserPanelOpen = false;
      } else if (activeKind === 'browser') {
        patch.browserPanelOpen = true;
        patch.projectTreeCollapsed = true;
      } else {
        patch.browserPanelOpen = false;
        patch.projectTreeCollapsed = true;
      }

      return patch;
    });
  },

  openRightUtilityLauncherTab: () => {
    set((state) => {
      const tab = createLauncherTabId();
      return {
        rightUtilityTabs: [...state.rightUtilityTabs, tab],
        activeRightUtilityTab: tab,
        rightUtilityPanelHidden: false,
        // A New tab opened in a fullscreen panel stays fullscreen.
        rightPanelFullscreenChat: false,
        browserPanelOpen: false,
        projectTreeCollapsed: true,
      };
    });
  },

  openProjectFileInRightPanel: (request: ProjectFileOpenInput) => {
    set((state) => {
      const opened = resolveRightUtilityTabOpen(state.rightUtilityTabs, 'files');
      const isReveal =
        state.rightUtilityPanelHidden ||
        state.rightUtilityTabs.length === 0 ||
        !state.activeRightUtilityTab;
      projectFileOpenRequestCounter += 1;
      return {
        rightUtilityTabs: opened.tabs,
        activeRightUtilityTab: opened.activeTab,
        rightUtilityPanelHidden: false,
        rightUtilityInstantRevealPending:
          isReveal || state.rightUtilityInstantRevealPending,
        projectPanelView: 'files',
        projectTreeCollapsed: false,
        browserPanelOpen: false,
        rightPanelFullscreen: fullscreenFollowingTab(state.rightPanelFullscreen, opened.activeTab),
        rightPanelFullscreenChat: false,
        pendingProjectFileOpen: {
          ...request,
          id: projectFileOpenRequestCounter,
          tabId: opened.activeTab,
        },
      };
    });
  },

  clearPendingProjectFileOpen: (requestId) => {
    set((state) =>
      state.pendingProjectFileOpen?.id === requestId
        ? { pendingProjectFileOpen: null }
        : state
    );
  },

  clearRightUtilityInstantReveal: () => {
    set((state) =>
      state.rightUtilityInstantRevealPending
        ? { rightUtilityInstantRevealPending: false }
        : state
    );
  },

  setReviewDiffSelection: (selection) => {
    set({
      reviewDiffSelection: selection ? normalizeReviewDiffSelection(selection) : null,
    });
  },

  openReviewDiff: (selection) => {
    set((state) => {
      const opened = resolveRightUtilityTabOpen(state.rightUtilityTabs, 'review');
      return {
        reviewDiffSelection: normalizeReviewDiffSelection(selection),
        rightUtilityTabs: opened.tabs,
        activeRightUtilityTab: opened.activeTab,
        rightUtilityPanelHidden: false,
        projectPanelView: 'changes',
        projectTreeCollapsed: false,
        browserPanelOpen: false,
        rightPanelFullscreen: fullscreenFollowingTab(state.rightPanelFullscreen, opened.activeTab),
        rightPanelFullscreenChat: false,
      };
    });
  },

  openSubagentPanel: (subagentId) => {
    // User-initiated (clicking a subagent in the inline board or env list):
    // open/focus that subagent's OWN top-level tab (`subagent:<id>` — there is
    // no wrapper tab). This is NOT the auto-steal-on-launch behavior the
    // review rejected — it only fires on an explicit click.
    set((state) => {
      const target: ProjectUtilityPanelTarget = `subagent:${subagentId}`;
      return {
        rightUtilityTabs: addRightUtilityTab(state.rightUtilityTabs, target),
        activeRightUtilityTab: target,
        rightUtilityPanelHidden: false,
        rightPanelFullscreenChat: false,
        projectTreeCollapsed: true,
        browserPanelOpen: false,
      };
    });
  },

  openWorkflowMemberPanel: (sessionId) => {
    // Member sessions are hidden from the thread list, so they are not in the
    // store until first opened; ChatPane hydrates the history once it is.
    if (!get().sessions[sessionId]) {
      void window.electron.workflows
        .sessionInfo(sessionId)
        .then((info) => {
          if (!info || get().sessions[sessionId]) return;
          set((state) => ({ sessions: { ...state.sessions, [sessionId]: freshSessionViewFromInfo(info) } }));
        })
        .catch(() => {});
    }
    set((state) => {
      const target = workflowMemberTab(sessionId);
      return {
        rightUtilityTabs: addRightUtilityTab(state.rightUtilityTabs, target),
        activeRightUtilityTab: target,
        rightUtilityPanelHidden: false,
        rightPanelFullscreenChat: false,
        projectTreeCollapsed: true,
        browserPanelOpen: false,
      };
    });
  },

  openTaskPanel: (sessionId) => {
    set((state) => {
      const target = taskTab(sessionId);
      return {
        rightUtilityTabs: addRightUtilityTab(state.rightUtilityTabs, target),
        activeRightUtilityTab: target,
        rightUtilityPanelHidden: false,
        rightPanelFullscreen: null,
        rightPanelFullscreenChat: false,
        projectTreeCollapsed: true,
        browserPanelOpen: false,
      };
    });
  },

  closeRightUtilityTab: (target) => {
    set((state) => {
      const targetIndex = state.rightUtilityTabs.indexOf(target);
      const nextTabs = state.rightUtilityTabs.filter((tab) => tab !== target);
      const nextActiveTab =
        state.activeRightUtilityTab === target
          ? nextTabs[Math.max(0, targetIndex - 1)] ?? nextTabs[0] ?? null
          : state.activeRightUtilityTab;
      const patch: Partial<Store> = {
        rightUtilityTabs: nextTabs,
        activeRightUtilityTab: nextActiveTab,
      };

      if (state.activeRightUtilityTab === target && nextActiveTab) {
        const nextActiveKind = getRightUtilityTabKind(nextActiveTab);
        if (nextActiveKind === 'files' || nextActiveKind === 'review') {
          patch.projectPanelView = nextActiveKind === 'review' ? 'changes' : 'files';
          patch.projectTreeCollapsed = false;
          patch.browserPanelOpen = false;
        } else if (nextActiveKind === 'browser') {
          patch.projectTreeCollapsed = true;
          patch.browserPanelOpen = true;
        } else {
          patch.projectTreeCollapsed = true;
          patch.browserPanelOpen = false;
        }
      } else if (!nextActiveTab) {
        patch.projectTreeCollapsed = true;
        patch.browserPanelOpen = false;
        patch.rightPanelFullscreen = null;
        patch.rightUtilityPanelHidden = false;
      }
      if (nextActiveTab) {
        // The panel stays fullscreen on the tab that takes over, as long as a
        // tab that can be fullscreen is left.
        const next = fullscreenFollowingTab(state.rightPanelFullscreen, nextActiveTab);
        patch.rightPanelFullscreen =
          next && nextTabs.some((tab) => getRightUtilityTabKind(tab) === next) ? next : null;
      }

      return patch;
    });
  },

  // Codex-style side chat: fork the source conversation (hidden from the
  // sidebar — it lives and dies with its tab) and dock it as a right-panel
  // tab. Every open forks a NEW side conversation, like Codex's numbered
  // "Side chat / Side chat 2" tabs.
  openSideChat: async (sourceSessionId) => {
    if (!sourceSessionId) {
      toast.error('Select or start a conversation first — side chat forks the active thread.');
      return;
    }
    const source = get().sessions[sourceSessionId];
    if (source?.isDraft) {
      toast.error('Send a message first — there is no conversation to fork yet.');
      return;
    }
    // Dock a non-closable loading tab SYNCHRONOUSLY (Codex parity): the fork
    // takes hundreds of ms, and without an intermediate tab the panel would
    // have no active tab the moment the launcher closes — collapse animation,
    // then re-expand when the fork lands. The pending tab keeps the panel
    // open throughout.
    if (get().rightUtilityTabs.includes(SIDE_CHAT_PENDING_TAB)) return;
    const previousActiveTab = get().activeRightUtilityTab;
    set((state) => ({
      rightUtilityTabs: [...state.rightUtilityTabs, SIDE_CHAT_PENDING_TAB],
      activeRightUtilityTab: SIDE_CHAT_PENDING_TAB,
      rightUtilityPanelHidden: false,
    }));

    // copyHistory:false — the provider-side fork already carries the model
    // context; the transcript copy is display-only, and side chats start
    // visually clean like Codex's.
    const result = await window.electron.forkSession(sourceSessionId, {
      hiddenFromThreads: true,
      copyHistory: false,
    });
    if (!result?.ok || !result.session) {
      set((state) => ({
        rightUtilityTabs: state.rightUtilityTabs.filter((tab) => tab !== SIDE_CHAT_PENDING_TAB),
        activeRightUtilityTab:
          state.activeRightUtilityTab === SIDE_CHAT_PENDING_TAB
            ? previousActiveTab
            : state.activeRightUtilityTab,
      }));
      toast.error(result?.message || 'Failed to open side chat');
      return;
    }
    const view = freshSessionViewFromInfo(result.session);
    const tabId = `side-chat:${view.id}` as const;
    set((state) => ({
      sessions: { ...state.sessions, [view.id]: view },
      sideChats: {
        ...state.sideChats,
        [view.id]: {
          sessionId: view.id,
          sourceSessionId,
          constraintPending: true,
          userTurns: 0,
          createdAt: Date.now(),
        },
      },
      rightUtilityTabs: [
        ...state.rightUtilityTabs.filter((tab) => tab !== SIDE_CHAT_PENDING_TAB),
        tabId,
      ],
      activeRightUtilityTab: tabId,
      rightUtilityPanelHidden: false,
    }));
  },

  // Destructive: kills the forked session for good. The confirmation gate
  // (userTurns > 0 → dialog) lives in the UI layer; this is the executor.
  destroySideChat: (sessionId) => {
    const tabId = `side-chat:${sessionId}` as const;
    set((state) => {
      const targetIndex = state.rightUtilityTabs.indexOf(tabId);
      const nextTabs = state.rightUtilityTabs.filter((tab) => tab !== tabId);
      const nextActiveTab =
        state.activeRightUtilityTab === tabId
          ? nextTabs[Math.max(0, targetIndex - 1)] ?? nextTabs[0] ?? null
          : state.activeRightUtilityTab;
      const sideChats = { ...state.sideChats };
      delete sideChats[sessionId];
      return {
        rightUtilityTabs: nextTabs,
        activeRightUtilityTab: nextActiveTab,
        sideChats,
      };
    });
    // Direct call (not useIPC's sendEvent) — useIPC imports this store.
    window.electron.sendClientEvent({
      type: 'session.delete',
      payload: { sessionId },
    });
  },

  noteSideChatUserTurn: (sessionId) => {
    set((state) => {
      const entry = state.sideChats[sessionId];
      if (!entry) return {};
      return {
        sideChats: {
          ...state.sideChats,
          [sessionId]: {
            ...entry,
            constraintPending: false,
            userTurns: entry.userTurns + 1,
          },
        },
      };
    });
  },

  closeRightUtilityPanels: () => {
    // Keep the tab list and active tab so re-opening the panel restores the
    // previous layout; only the visibility flag flips.
    set({
      rightUtilityPanelHidden: true,
      projectTreeCollapsed: true,
      browserPanelOpen: false,
      rightPanelFullscreen: null,
      rightPanelFullscreenChat: false,
    });
    persistUiResumeStateSnapshot(get());
  },

  showRightUtilityPanels: () => {
    set((state) => {
      if (state.rightUtilityTabs.length === 0) {
        return { rightUtilityPanelHidden: false };
      }
      const activeTab = state.activeRightUtilityTab ?? state.rightUtilityTabs[0];
      const activeKind = getRightUtilityTabKind(activeTab);
      return {
        rightUtilityPanelHidden: false,
        activeRightUtilityTab: activeTab,
        projectTreeCollapsed: !(activeKind === 'files' || activeKind === 'review'),
        projectPanelView:
          activeKind === 'review' ? 'changes' : activeKind === 'files' ? 'files' : state.projectPanelView,
        browserPanelOpen: activeKind === 'browser',
      };
    });
    persistUiResumeStateSnapshot(get());
  },

  syncSessionFileTabs: (sessionId, utilityTabId, fileState) => {
    set((state) => {
      const live =
        rightPanelSessionKey(sessionId) === rightPanelSessionKey(state.activeSessionId)
          ? pickLiveRightPanel(state)
          : undefined;
      return {
        rightPanelBySessionId: withFileTabsForUtilityTab(
          state.rightPanelBySessionId,
          sessionId,
          utilityTabId,
          fileState,
          live
        ),
      };
    });
  },

  setBrowserPanelOpen: (browserPanelOpen) => {
    set((state) => {
      const activeBrowserTab = isRightUtilityBrowserTab(state.activeRightUtilityTab)
        ? state.activeRightUtilityTab
        : null;
      const browserTab = activeBrowserTab ?? 'browser';
      return {
        browserPanelOpen,
        rightUtilityTabs: browserPanelOpen
          ? addRightUtilityTab(state.rightUtilityTabs, browserTab)
          : state.rightUtilityTabs,
        activeRightUtilityTab: browserPanelOpen ? browserTab : state.activeRightUtilityTab,
        rightUtilityPanelHidden: browserPanelOpen ? false : state.rightUtilityPanelHidden,
        rightPanelFullscreen: browserPanelOpen
          ? fullscreenFollowingTab(state.rightPanelFullscreen, browserTab)
          : state.rightPanelFullscreen === 'browser' ? null : state.rightPanelFullscreen,
      };
    });
  },

  setRightPanelFullscreen: (target) => {
    // These just take the whole window; the panel stays shown.
    if (target === 'images' || target === 'design' || target === 'review' || target === 'terminal' || target === 'task' || target === 'launcher') {
      set({
        rightPanelFullscreen: target,
        rightPanelFullscreenChat: false,
        rightUtilityPanelHidden: false,
        browserPanelOpen: false,
      });
      return;
    }
    if (target === 'browser') {
      set((state) => ({
        rightPanelFullscreen: 'browser',
        rightPanelFullscreenChat: false,
        browserPanelOpen: true,
        projectTreeCollapsed: true,
        rightUtilityTabs: addRightUtilityTab(
          state.rightUtilityTabs,
          isRightUtilityBrowserTab(state.activeRightUtilityTab)
            ? state.activeRightUtilityTab
            : 'browser'
        ),
        activeRightUtilityTab: isRightUtilityBrowserTab(state.activeRightUtilityTab)
          ? state.activeRightUtilityTab
          : 'browser',
        rightUtilityPanelHidden: false,
      }));
      return;
    }
    if (target === 'files') {
      set((state) => {
        const opened = resolveRightUtilityTabOpen(state.rightUtilityTabs, 'files');
        return {
          rightPanelFullscreen: 'files',
          rightPanelFullscreenChat: false,
          projectTreeCollapsed: false,
          browserPanelOpen: false,
          rightUtilityTabs: opened.tabs,
          activeRightUtilityTab: opened.activeTab,
          rightUtilityPanelHidden: false,
        };
      });
      return;
    }
    set({ rightPanelFullscreen: null, rightPanelFullscreenChat: false });
  },

  setRightPanelFullscreenChat: (active) => {
    set((state) =>
      state.rightPanelFullscreenChat === active ? state : { rightPanelFullscreenChat: active }
    );
  },

  applyUiResumeState: (resumeState) =>
    set((state) => {
      if (!resumeState) {
        return { sessionsLoaded: false };
      }

      const chatLayoutMode = normalizeChatLayoutMode(resumeState.chatLayoutMode);
      const savedSplitVisible = resumeState.savedSplitVisible ?? state.savedSplitVisible;
      const activePaneId = normalizeActivePaneId(resumeState.activePaneId);
      const chatPanes = normalizeChatPanes(resumeState.chatPanes, resumeState.activeSessionId, chatLayoutMode);
      const activeSessionId = chatPanes[activePaneId].sessionId ?? resumeState.activeSessionId;

      return {
        activeSessionId,
        showNewSession: resumeState.showNewSession,
        projectCwd: resumeState.projectCwd ?? null,
        projectTreeCollapsed: resumeState.projectTreeCollapsed,
        projectPanelView: normalizeProjectPanelView(resumeState.projectPanelView),
        chatLayoutMode,
        savedSplitVisible,
        activePaneId,
        chatPanes,
        chatSplitRatio: sanitizeChatSplitRatio(resumeState.chatSplitRatio, state.chatSplitRatio),
        activeWorkspace: 'chat',
        sessionsLoaded: false,
      };
    }),


  clearGlobalError: () => set({ globalError: null }),

  setPendingStart: (pending) => set({ pendingStart: pending }),

  setSessionAgentSelection: (sessionId, selection) =>
    set((state) => {
      const session = state.sessions[sessionId];
      if (!session) {
        return state;
      }
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: applySessionAgentSelection(session, selection),
        },
      };
    }),

  setSessionClaudeMode: (sessionId, claudeAccessMode, claudeExecutionMode) =>
    set((state) => {
      const session = state.sessions[sessionId];
      if (!session || session.provider !== 'claude') {
        return state;
      }
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...session,
            claudeAccessMode,
            claudeExecutionMode,
          },
        },
      };
    }),

  setSessionCodexExecutionMode: (sessionId, codexExecutionMode) =>
    set((state) => {
      const session = state.sessions[sessionId];
      if (!session || session.provider !== 'codex') {
        return state;
      }
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...session,
            codexExecutionMode,
          },
        },
      };
    }),

  setSessionBubblePermissionMode: (sessionId, bubblePermissionMode) =>
    set((state) => {
      const session = state.sessions[sessionId];
      if (!session || session.provider !== 'bubble') {
        return state;
      }
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...session,
            bubblePermissionMode,
          },
        },
      };
    }),

  createDraftSession: (cwd, channelId, workspace) => {
    const draftCwd = cwd ?? get().projectCwd;
    const draftProjectCwd = workspace?.projectCwd ?? draftCwd;
    const draftChannelId =
      channelId ?? resolveActiveChannelIdForProject(get().activeChannelByProject, draftProjectCwd);
    const draft = createDraftSessionView(draftCwd, draftChannelId, workspace);
    set((state) => ({
      sessions: {
        ...state.sessions,
        [draft.id]: draft,
      },
      activeChannelByProject: {
        ...state.activeChannelByProject,
        [getProjectChannelKey(draftProjectCwd)]: normalizeWorkspaceChannelId(draftChannelId),
      },
      // A new chat starts with its own empty panel; the previous chat keeps
      // its tabs (and browser pages) for when the user switches back.
      rightPanelBySessionId: {
        ...state.rightPanelBySessionId,
        [draft.id]: emptyRightPanelSnapshot(),
      },
      ...layoutPatch(
        tree.placeSession(state.workspaceLayout, tree.getActiveLeaf(state.workspaceLayout).id, draft.id)
      ),
      activeWorkspace: 'chat',
      showNewSession: false,
    }));
    persistUiResumeStateSnapshot(get());
    return draft.id;
  },

  openDraftSession: (cwd, channelId, workspace) => {
    const state = get();
    const folder = (cwd ?? state.projectCwd ?? '').trim();
    const unsent = Object.values(state.sessions)
      .filter(
        (session) =>
          session.isDraft &&
          !session.hiddenFromThreads &&
          !session.detachedDraft &&
          session.messages.length === 0 &&
          session.id !== state.pendingDraftSessionId &&
          !session.worktreePath &&
          (session.cwd ?? '').trim() === folder
      )
      .sort((left, right) => right.updatedAt - left.updatedAt)[0];
    if (!unsent) return get().createDraftSession(cwd, channelId, workspace);
    get().setActiveSession(unsent.id);
    return unsent.id;
  },

  moveUnsentDraftsOffAgent: (provider) => {
    const next = loadNewTaskProvider();
    const { sessions, pendingDraftSessionId, setSessionAgentSelection } = get();
    for (const session of Object.values(sessions)) {
      if (!session.isDraft || session.provider !== provider || next === provider) continue;
      if (session.messages.length > 0 || session.id === pendingDraftSessionId) continue;
      setSessionAgentSelection(session.id, { provider: next, model: null });
    }
  },

  createDetachedDraftSession: (cwd, title) => {
    const draft = createDraftSessionView(cwd ?? get().projectCwd, resolveActiveChannelIdForProject(get().activeChannelByProject, cwd ?? get().projectCwd), { title });
    // Not placed in a chat pane and not made active: the view that asked for
    // it (the Design section) shows it on its own.
    set((state) => ({
      sessions: { ...state.sessions, [draft.id]: { ...draft, detachedDraft: true } },
      rightPanelBySessionId: { ...state.rightPanelBySessionId, [draft.id]: emptyRightPanelSnapshot() },
    }));
    return draft.id;
  },

  removeDraftSession: (sessionId) => {
    set((state) => {
      const session = state.sessions[sessionId];
      if (!session?.isDraft) {
        return state;
      }
      // A thrown-away draft takes its terminals with it.
      terminalTabs.dropOwner(sessionId);

      const { [sessionId]: _removed, ...rest } = state.sessions;
      // Vacate every leaf holding the removed draft (it stays as an empty pane).
      let layout = tree.clearMissingSessions(state.workspaceLayout, (sid) => sid in rest);
      // If the focused pane is now empty because it held the removed-and-active
      // draft, backfill it with the most recent remaining session.
      const activeLeaf = tree.getActiveLeaf(layout);
      if (activeLeaf.sessionId === null && state.activeSessionId === sessionId) {
        const fallback = Object.values(rest)
          .filter((item) => !item.hiddenFromThreads)
          .sort((left, right) => right.updatedAt - left.updatedAt)
          .map((item) => item.id)[0];
        if (fallback) {
          layout = tree.placeSession(layout, activeLeaf.id, fallback);
        }
      }

      return {
        ...state,
        sessions: rest,
        ...layoutPatch(layout),
        showNewSession: tree.activeSessionId(layout) === null,
        pendingDraftSessionId:
          state.pendingDraftSessionId === sessionId ? null : state.pendingDraftSessionId,
      };
    });
    persistUiResumeStateSnapshot(get());
  },

  removePermissionRequest: (sessionId, toolUseId) => {
    set((state) => {
      const session = state.sessions[sessionId];
      if (!session) return state;

      return {
        ...state,
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...session,
            permissionRequests: session.permissionRequests.filter(
              (r) => r.toolUseId !== toolUseId
            ),
          },
        },
      };
    });
  },

  // 搜索 Actions
  setSidebarSearchQuery: (query) => set({ sidebarSearchQuery: query }),

  setActiveFilters: (filters) =>
    set((state) => ({
      activeFilters: { ...state.activeFilters, ...filters },
    })),

  clearFilters: () => set({ activeFilters: { timeRange: 'all' } }),

  openInSessionSearch: () => set({ inSessionSearchOpen: true }),

  closeInSessionSearch: () =>
    set({
      inSessionSearchOpen: false,
      inSessionSearchQuery: '',
      inSessionSearchResults: [],
      inSessionSearchCurrentIndex: 0,
    }),

  setInSessionSearchQuery: (query) => set({ inSessionSearchQuery: query }),

  setInSessionSearchResults: (results) =>
    set({ inSessionSearchResults: results, inSessionSearchCurrentIndex: 0 }),

  navigateSearchResult: (direction) =>
    set((state) => {
      const total = state.inSessionSearchResults.length;
      if (total === 0) return state;

      let newIndex = state.inSessionSearchCurrentIndex;
      if (direction === 'next') {
        newIndex = (newIndex + 1) % total;
      } else {
        newIndex = (newIndex - 1 + total) % total;
      }
      return { inSessionSearchCurrentIndex: newIndex };
    }),

  setSearchPaletteOpen: (open) => set({ searchPaletteOpen: open }),

  toggleSearchPalette: () =>
    set((state) => ({ searchPaletteOpen: !state.searchPaletteOpen })),

  setHistoryNavigationTarget: (historyNavigationTarget) => set({ historyNavigationTarget }),

  // MCP Actions
  setMcpServers: (servers) => set({ mcpServers: servers }),
  setMcpServerStatus: (status) => set({ mcpServerStatus: status }),
  // Settings Actions
  setShowSettings: (show) => set({ showSettings: show }),

  setDraftStartMode: (sessionId, mode) =>
    set((state) => ({ draftStartMode: { ...state.draftStartMode, [sessionId]: mode } })),

  setActiveSettingsTab: (tab) => set({ activeSettingsTab: tab }),
  setUsageSettingsProvider: (provider) => set({ usageSettingsProvider: provider }),
  setMcpSettingsRuntime: (runtime) => set({ mcpSettingsRuntime: runtime }),
  setAgentSetupOpen: (open) => set({ agentSetupOpen: open }),
  dismissAgentSetup: () =>
    set({
      agentSetupOpen: false,
      agentSetupDismissedAt: Date.now(),
    }),
  completeAgentSetup: () =>
    set({
      agentSetupOpen: false,
      agentSetupCompletedAt: Date.now(),
    }),
  requestChatInjection: (request) =>
    set((state) => {
      const pending = state.pendingChatInjection;
      const mode = request.mode ?? 'append';
      // The slot is single-entry; two quick append-mode injections for the
      // same session (e.g. two design-mode annotations before the composer
      // consumed the first) must MERGE, not silently overwrite the first.
      if (
        pending &&
        !request.submit &&
        !pending.submit &&
        mode === 'append' &&
        pending.mode === 'append' &&
        (pending.sessionId ?? null) === (request.sessionId ?? null)
      ) {
        return {
          pendingChatInjection: {
            ...pending,
            text: [pending.text, request.text].filter(Boolean).join('\n\n'),
            attachments: [...(pending.attachments ?? []), ...(request.attachments ?? [])],
            nonce: Date.now(),
          },
        };
      }
      return {
        pendingChatInjection: {
          sessionId: request.sessionId ?? null,
          text: request.text,
          attachments: request.attachments,
          mode,
          ...(request.submit ? { submit: true } : {}),
          ...(request.submit && request.effectivePrompt ? { effectivePrompt: request.effectivePrompt } : {}),
          ...(request.submit && request.design ? { design: request.design } : {}),
          ...(request.submit && request.startDraft ? { startDraft: true } : {}),
          source: request.source,
          nonce: Date.now(),
        },
      };
    }),

  consumeChatInjection: (nonce) =>
    set((state) => {
      if (!state.pendingChatInjection || state.pendingChatInjection.nonce !== nonce) {
        return state;
      }
      return { pendingChatInjection: null };
    }),

  // 文件夹 Actions
  setFolderConfigs: (configs) => set({ folderConfigs: configs }),

  // 主题
  setTheme: (theme) => {
    set({ theme });
    const { themeState, uiFontFamily, chatCodeFontFamily } = get();
    applyAppearance({ theme, themeState, uiFontFamily, chatCodeFontFamily });
  },

  setThemeState: (themeState) => {
    const normalized = normalizeAppearance(themeState);
    set({ themeState: normalized });
    const { theme, uiFontFamily, chatCodeFontFamily } = get();
    applyAppearance({ theme, themeState: normalized, uiFontFamily, chatCodeFontFamily });
  },

  updateThemeVariant: (variant, patch) => {
    const nextThemeState = patchRecipe(get().themeState, variant, patch);
    set({ themeState: nextThemeState });
    const { theme, uiFontFamily, chatCodeFontFamily } = get();
    applyAppearance({ theme, themeState: nextThemeState, uiFontFamily, chatCodeFontFamily });
  },

  setThemeVariantCodeThemeId: (variant, codeThemeId) => {
    const nextThemeState = applyPreset(get().themeState, variant, codeThemeId);
    set({ themeState: nextThemeState });
    const { theme, uiFontFamily, chatCodeFontFamily } = get();
    applyAppearance({ theme, themeState: nextThemeState, uiFontFamily, chatCodeFontFamily });
  },

  setThemeVariantFonts: (variant, patch) => {
    const nextThemeState = patchTypefaces(get().themeState, variant, patch);
    set({ themeState: nextThemeState });
    const { theme, uiFontFamily, chatCodeFontFamily } = get();
    applyAppearance({ theme, themeState: nextThemeState, uiFontFamily, chatCodeFontFamily });
  },

  resetThemeVariant: (variant) => {
    const nextThemeState = resetVariant(get().themeState, variant);
    set({ themeState: nextThemeState });
    const { theme, uiFontFamily, chatCodeFontFamily } = get();
    applyAppearance({ theme, themeState: nextThemeState, uiFontFamily, chatCodeFontFamily });
  },

  setUiFontFamily: (uiFontFamily) => {
    set({ uiFontFamily });
    const { theme, themeState, chatCodeFontFamily } = get();
    applyAppearance({ theme, themeState, uiFontFamily, chatCodeFontFamily });
  },

  setChatCodeFontFamily: (chatCodeFontFamily) => {
    set({ chatCodeFontFamily });
    const { theme, themeState, uiFontFamily } = get();
    applyAppearance({ theme, themeState, uiFontFamily, chatCodeFontFamily });
  },

  setSkinImage: (fileName, dataUrl) => {
    set({ skinImage: fileName, skinImageData: dataUrl });
  },

  setSkinOpacity: (opacity) => {
    set({ skinOpacity: sanitizeSkinOpacity(opacity) });
  },

  clearSkin: () => {
    set({ skinImage: null, skinImageData: null });
  },
    }),
    {
      name: 'cowork-app-storage',
      // Origin-independent storage: localStorage is per-origin, and the dev
      // server ↔ file:// fallback origin flip silently reset drafts/flags.
      storage: createJSONStorage(() => rendererStateStorage),
      partialize: (state) => ({
        activeWorkspace: state.activeWorkspace,
        workspaceChannelsByProject: state.workspaceChannelsByProject,
        activeChannelByProject: state.activeChannelByProject,
        agentSetupDismissedAt: state.agentSetupDismissedAt,
        agentSetupCompletedAt: state.agentSetupCompletedAt,
        chatSidebarView: state.chatSidebarView,
        schemaVersion: WORKSPACE_LAYOUT_SCHEMA_VERSION,
        workspaceLayout: state.workspaceLayout,
        chatLayoutMode: state.chatLayoutMode,
        savedSplitVisible: state.savedSplitVisible,
        activePaneId: state.activePaneId,
        chatPanes: state.chatPanes,
        chatSplitRatio: state.chatSplitRatio,
        sidebarCollapsed: state.sidebarCollapsed,
        sidebarWidth: state.sidebarWidth,
        sidebarWidthVersion: state.sidebarWidthVersion,
        projectTreeCollapsed: state.projectTreeCollapsed,
        projectPanelView: state.projectPanelView,
        rightPanelBySessionId: persistRightPanelBySessionId({
          ...state.rightPanelBySessionId,
          [rightPanelSessionKey(state.activeSessionId)]: captureLiveRightPanel(
            pickLiveRightPanel(state),
            state.rightPanelBySessionId,
            state.activeSessionId
          ),
        }),
        theme: state.theme,
        themeState: state.themeState,
        uiFontFamily: state.uiFontFamily,
        chatCodeFontFamily: state.chatCodeFontFamily,
        skinImage: state.skinImage,
        skinOpacity: state.skinOpacity,
        draftSessions: Object.fromEntries(
          Object.entries(state.sessions).filter(([, session]) => session.isDraft)
        ),
      }),
      merge: (persistedState: unknown, currentState: Store) => {
        const persisted = persistedState as {
          activeWorkspace?: ActiveWorkspace;
          workspaceChannelsByProject?: Record<string, WorkspaceChannel[]>;
          activeChannelByProject?: Record<string, string>;
          agentSetupDismissedAt?: number | null;
          agentSetupCompletedAt?: number | null;
          chatSidebarView?: ChatSidebarView;
          schemaVersion?: number;
          workspaceLayout?: unknown;
          chatLayoutMode?: ChatLayoutMode;
          savedSplitVisible?: boolean;
          activePaneId?: ChatPaneId;
          chatPanes?: Record<ChatPaneId, ChatPaneState>;
          chatSplitRatio?: number;
          sidebarCollapsed?: boolean;
          sidebarWidth?: number;
          sidebarWidthVersion?: number;
          projectTreeCollapsed?: boolean;
          projectPanelView?: import('../types').ProjectPanelView;
          rightPanelBySessionId?: unknown;
          theme?: Theme;
          themeState?: AppearanceState;
          uiFontFamily?: string;
          chatCodeFontFamily?: string;
          skinImage?: string | null;
          skinOpacity?: number;
          draftSessions?: Record<string, SessionView>;
        } | undefined;
        const theme = persisted?.theme || currentState.theme;
        const themeState = migrateLegacyFonts(
          normalizeAppearance(persisted?.themeState || currentState.themeState),
          persisted?.uiFontFamily ?? '', persisted?.chatCodeFontFamily ?? ''
        );
        const uiFontFamily = '';
        const chatCodeFontFamily = '';
        // workspaceLayout is the source of truth; derive the legacy pane fields.
        const workspaceLayout = repairLayout(
          resolveWorkspaceLayout(persisted as Parameters<typeof resolveWorkspaceLayout>[0])
        );
        const derivedPaneFields = deriveLegacyFields(workspaceLayout);
        const chatLayoutMode = derivedPaneFields.chatLayoutMode;
        const savedSplitVisible = derivedPaneFields.savedSplitVisible;
        const activePaneId = derivedPaneFields.activePaneId;
        const chatPanes: Record<ChatPaneId, ChatPaneState> = {
          primary: {
            id: 'primary',
            sessionId: derivedPaneFields.chatPanes.primary.sessionId,
            surface: derivedPaneFields.chatPanes.primary.surface ?? 'chat',
          },
          secondary: {
            id: 'secondary',
            sessionId: derivedPaneFields.chatPanes.secondary.sessionId,
            surface: derivedPaneFields.chatPanes.secondary.surface ?? 'chat',
          },
        };
        const draftSessions = Object.fromEntries(
          Object.entries(persisted?.draftSessions || {}).filter(([, session]) => session?.isDraft)
        ) as Record<string, SessionView>;
        applyAppearance({
          theme,
          themeState,
          uiFontFamily,
          chatCodeFontFamily,
        });
        const activeWorkspace =
          persisted?.activeWorkspace === 'skills' ||
          persisted?.activeWorkspace === 'pages' ||
          persisted?.activeWorkspace === 'automations'
            ? persisted.activeWorkspace
            : 'chat';
        const sidebarView = persisted?.chatSidebarView === 'skills' ? 'skills' : 'threads';
        const rightPanelBySessionId = parseRightPanelBySessionId(persisted?.rightPanelBySessionId);
        const restoredActivePanel = rightPanelBySessionId[rightPanelSessionKey(currentState.activeSessionId)];
        const restoredLive = restoredActivePanel
          ? liveFieldsFromRightPanel(sanitizeRightPanelSnapshot(restoredActivePanel))
          : null;

        return {
          ...currentState,
          sessions: {
            ...currentState.sessions,
            ...draftSessions,
          },
          activeWorkspace,
          workspaceChannelsByProject:
            persisted?.workspaceChannelsByProject || currentState.workspaceChannelsByProject,
          activeChannelByProject: persisted?.activeChannelByProject || currentState.activeChannelByProject,
          agentSetupOpen: false,
          agentSetupDismissedAt: persisted?.agentSetupDismissedAt ?? currentState.agentSetupDismissedAt,
          agentSetupCompletedAt: persisted?.agentSetupCompletedAt ?? currentState.agentSetupCompletedAt,
          chatSidebarView: sidebarView,
          workspaceLayout,
          chatLayoutMode,
          savedSplitVisible,
          activePaneId,
          chatPanes,
          chatSplitRatio: derivedPaneFields.chatSplitRatio,
          sidebarCollapsed: persisted?.sidebarCollapsed ?? currentState.sidebarCollapsed,
          sidebarWidth: restorePersistedSidebarWidth(
            persisted?.sidebarWidth,
            persisted?.sidebarWidthVersion,
            currentState.sidebarWidth
          ),
          sidebarWidthVersion: SIDEBAR_WIDTH_VERSION,
          ...(restoredLive ?? {
            projectTreeCollapsed: persisted?.projectTreeCollapsed ?? currentState.projectTreeCollapsed,
            projectPanelView: normalizeProjectPanelView(
              (persisted?.projectPanelView as import('../types').ProjectPanelView | 'git' | undefined) ||
                currentState.projectPanelView
            ),
          }),
          rightPanelBySessionId:
            Object.keys(rightPanelBySessionId).length > 0
              ? rightPanelBySessionId
              : currentState.rightPanelBySessionId,
          theme,
          themeState,
          uiFontFamily,
          chatCodeFontFamily,
          skinImage: typeof persisted?.skinImage === 'string' ? persisted.skinImage : null,
          skinOpacity: sanitizeSkinOpacity(persisted?.skinOpacity),
        };
      },
    }
  )
);

useAppStore.subscribe((state, prev) => {
  if (state.activeSessionId !== prev.activeSessionId) {
    const patch = switchSessionRightPanel({
      prevSessionId: prev.activeSessionId,
      nextSessionId: state.activeSessionId,
      live: pickLiveRightPanel(state),
      rightPanelBySessionId: state.rightPanelBySessionId,
      sessions: state.sessions,
    });
    const liveUnchanged = liveRightPanelEquals(state, patch);
    const rightPanelUnchanged =
      liveUnchanged && patch.rightPanelBySessionId === state.rightPanelBySessionId;

    if (rightPanelUnchanged) {
      return;
    }

    useAppStore.setState(
      liveUnchanged ? { rightPanelBySessionId: patch.rightPanelBySessionId } : patch
    );
    return;
  }

  if (
    liveRightPanelEquals(state, prev) &&
    state.reviewDiffSelection === prev.reviewDiffSelection
  ) {
    return;
  }

  const key = rightPanelSessionKey(state.activeSessionId);
  const snapshot = captureLiveRightPanel(
    pickLiveRightPanel(state),
    state.rightPanelBySessionId,
    state.activeSessionId
  );
  const existing = state.rightPanelBySessionId[key];
  if (
    existing &&
    liveRightPanelEquals(
      {
        rightUtilityTabs: existing.tabs,
        activeRightUtilityTab: existing.activeTab,
        rightUtilityPanelHidden: existing.hidden,
        rightPanelFullscreen: existing.fullscreen,
      },
      {
        rightUtilityTabs: snapshot.tabs,
        activeRightUtilityTab: snapshot.activeTab,
        rightUtilityPanelHidden: snapshot.hidden,
        rightPanelFullscreen: snapshot.fullscreen,
      }
    ) &&
    existing.reviewDiffSelection === snapshot.reviewDiffSelection
  ) {
    return;
  }
  useAppStore.setState({
    rightPanelBySessionId: {
      ...state.rightPanelBySessionId,
      [key]: snapshot,
    },
  });
});

// 皮肤壁纸只持久化文件名;启动时按文件名把 data URL 读回内存。
if (typeof window !== 'undefined' && typeof window.electron?.readSkinImage === 'function') {
  const { skinImage, skinImageData } = useAppStore.getState();
  if (skinImage && !skinImageData) {
    window.electron
      .readSkinImage(skinImage)
      .then((dataUrl) => {
        const state = useAppStore.getState();
        if (state.skinImage !== skinImage) return;
        if (dataUrl) {
          useAppStore.setState({ skinImageData: dataUrl });
        } else {
          // The saved file is gone — drop the stale reference.
          useAppStore.setState({ skinImage: null, skinImageData: null });
        }
      })
      .catch(() => {});
  }
}

// 监听系统主题变化
if (typeof window !== 'undefined') {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    const { theme, themeState, uiFontFamily, chatCodeFontFamily } = useAppStore.getState();
    if (theme === 'system') {
      applyAppearance({
        theme: 'system',
        themeState,
        uiFontFamily,
        chatCodeFontFamily,
      });
    }
  });
}

// 处理会话列表
function handleSessionList(
  sessions: SessionInfo[],
  set: SetState,
  get: () => Store
) {
  const sessionsMap: Record<string, SessionView> = {};
  const nextActiveChannelByProject = { ...get().activeChannelByProject };
  const nextWorkspaceChannelsByProject = { ...get().workspaceChannelsByProject };

  for (const session of sessions) {
    const existing = get().sessions[session.id];
    const channelId = normalizeWorkspaceChannelId(session.channelId);
    const sessionScope = session.scope || 'project';
    if (sessionScope !== 'dm') {
      const projectKey = getProjectChannelKey(session.cwd);
      const projectChannels = ensureDefaultWorkspaceChannel(
        nextWorkspaceChannelsByProject[projectKey],
        session.cwd
      );
      if (!projectChannels.some((channel) => channel.id === channelId)) {
        const now = Date.now();
        nextWorkspaceChannelsByProject[projectKey] = [
          ...projectChannels,
          {
            id: channelId,
            projectCwd: session.cwd || '',
            name: channelId,
            createdAt: now,
            updatedAt: now,
          },
        ];
      } else {
        nextWorkspaceChannelsByProject[projectKey] = projectChannels;
      }
      if (!nextActiveChannelByProject[projectKey]) {
        nextActiveChannelByProject[projectKey] = channelId;
      }
    }
    sessionsMap[session.id] = {
      id: session.id,
      title: session.title,
      titlePending: session.titlePending === true,
      number: session.number,
      status: session.status,
      scope: sessionScope,
      agentId: session.agentId || null,
      source: session.source || 'aegis',
      readOnly: session.readOnly === true,
      cwd: session.cwd,
      projectCwd: session.projectCwd ?? session.cwd ?? null,
      isChat: session.isChat,
      botConversationId: session.botConversationId,
      replyBot: session.replyBot,
      envMode: session.envMode ?? (session.worktreePath ? 'worktree' : 'local'),
      worktreePath: session.worktreePath ?? null,
      associatedWorktreePath: session.associatedWorktreePath ?? null,
      associatedWorktreeBranch: session.associatedWorktreeBranch ?? null,
      associatedWorktreeRef: session.associatedWorktreeRef ?? null,
      agentWorktreePath: session.agentWorktreePath ?? null,
      claudeSessionId: session.claudeSessionId,
      provider: session.provider || 'claude',
      model: session.model,
      betas: session.betas,
      claudeAccessMode: normalizeClaudeAccessMode(session.claudeAccessMode),
      claudeExecutionMode: normalizeClaudeExecutionMode(session.claudeExecutionMode, session.claudeAccessMode),
      claudeReasoningEffort: normalizeClaudeReasoningEffort(session.claudeReasoningEffort),
      codexExecutionMode: normalizeCodexExecutionMode(session.codexExecutionMode),
      codexPermissionMode: session.codexPermissionMode,
      codexReasoningEffort: session.codexReasoningEffort,
      codexFastMode: session.codexFastMode,
      kimiPermissionMode: session.kimiPermissionMode,
      kimiRuntime: session.kimiRuntime,
      grokPermissionMode: session.grokPermissionMode,
      grokReasoningEffort: session.grokReasoningEffort,
      deepseekAgentPreset: session.deepseekAgentPreset,
      opencodePermissionMode: session.opencodePermissionMode,
      bubblePermissionMode: session.bubblePermissionMode,
      pinned: session.pinned || false,
      folderPath: session.folderPath || null,
      hiddenFromThreads: session.hiddenFromThreads === true,
      channelId,
      teamMode: normalizeSessionTeamMode(session.teamMode),
      teamId: session.teamId || null,
      handoffSourceProvider: session.handoffSourceProvider || null,
      device: session.device,
      remoteSettings: session.remoteSettings,
      codexAttention: session.codexAttention,
      activeCodexTurnId: existing?.activeCodexTurnId,
      turnReport: session.turnReport ?? null,
      lastAssistantPreview:
        session.lastAssistantPreview !== undefined
          ? session.lastAssistantPreview
          : existing?.lastAssistantPreview ?? null,
      backgroundTasks: existing?.backgroundTasks,
      latestClaudeModelUsage: session.latestClaudeModelUsage,
      messages: existing?.messages || [],
      // Sent into the running turn and not read yet: only here until the agent takes them.
      pendingPrompts: existing?.pendingPrompts,
      hydrated: existing?.hydrated || false,
      historyCursor: existing?.historyCursor ?? null,
      hasMoreHistory: existing?.hasMoreHistory ?? false,
      loadingMoreHistory: false,
      hydrationPending: existing?.hydrationPending ?? false,
      hydrationError: existing?.hydrationError ?? false,
      hydrationAttempts: existing?.hydrationAttempts ?? 0,
      permissionRequests: existing?.permissionRequests || [],
      computerUseLive: existing?.computerUseLive ?? null,
      computerUseFrames: existing?.computerUseFrames || [],
      computerUseGrants: existing?.computerUseGrants || [],
      streaming: existing?.streaming || createEmptyStreamingState(),
      runtimeNotice: existing?.runtimeNotice,
      // When it was made: it settles the sidebar's order between tasks that changed
      // at the same moment, and lists sorted by creation go by it. An entry that
      // names no time keeps the one this window already has, and a session nobody
      // has a time for stays without one.
      createdAt: knownTime(session.createdAt) ?? existing?.createdAt,
      // The last change, which rows show as an age and the sidebar orders by,
      // never goes back when the list is read again: a list drawn up before a
      // change this window already heard of (a task on another device, whose list
      // lags its statuses) must not put the task back where it stood.
      updatedAt: Math.max(knownTime(session.updatedAt) ?? 0, knownTime(existing?.updatedAt) ?? 0) || session.updatedAt,
    };
  }

  for (const existing of Object.values(get().sessions)) {
    if ((existing.hiddenFromThreads || existing.isDraft) && !sessionsMap[existing.id]) {
      sessionsMap[existing.id] = existing;
    }
  }

  const visibleSessionIds = Object.values(sessionsMap)
    .filter((session) => !session.hiddenFromThreads)
    .sort((left, right) => right.updatedAt - left.updatedAt)
    .map((session) => session.id);
  const hasVisibleSessions = visibleSessionIds.length > 0;

  // 如果当前 UI 明确恢复到新建页，则不要在会话列表返回时把它覆盖回旧会话
  const showNewSession = get().showNewSession && !hasVisibleSessions;

  const keepNewSessionOpen = get().showNewSession;

  // 默认选中最新更新的会话，但如果当前明确停留在 New Thread，就不要偷偷回填旧会话
  let activeSessionId = keepNewSessionOpen ? null : get().activeSessionId;
  if (
    !keepNewSessionOpen &&
    hasVisibleSessions &&
    (!activeSessionId || !sessionsMap[activeSessionId] || sessionsMap[activeSessionId].hiddenFromThreads)
  ) {
    activeSessionId = visibleSessionIds[0] || null;
  }

  // Reconcile every pane in the tree: drop sessions that no longer exist or are
  // hidden, then backfill the focused pane with the resolved active session.
  let layout = tree.clearMissingSessions(
    get().workspaceLayout,
    (sid) => Boolean(sessionsMap[sid]) && !sessionsMap[sid].hiddenFromThreads
  );
  if (!keepNewSessionOpen && activeSessionId) {
    const activeLeaf = tree.getActiveLeaf(layout);
    if (activeLeaf.sessionId === null) {
      layout = tree.placeSession(layout, activeLeaf.id, activeSessionId);
    }
  }

  set({
    sessions: sessionsMap,
    workspaceChannelsByProject: nextWorkspaceChannelsByProject,
    activeChannelByProject: nextActiveChannelByProject,
    ...layoutPatch(layout),
    // Honor an explicit "stay on New Thread" even if a pane still holds a session.
    activeSessionId: keepNewSessionOpen ? null : tree.activeSessionId(layout),
    showNewSession,
    sessionsLoaded: true,
    rightPanelBySessionId: pruneRightPanelBySessionId(
      get().rightPanelBySessionId,
      Object.keys(sessionsMap)
    ),
  });
}

// 处理会话状态更新
function handleSessionStatus(
  payload: {
    sessionId: string;
    status: SessionInfo['status'];
    title?: string;
    titlePending?: boolean;
    number?: number;
    scope?: SessionInfo['scope'];
    agentId?: SessionInfo['agentId'];
    /** A new session started in the background: list it without focusing it. */
    background?: boolean;
    /** When the session was made; the main process puts it on every status it sends a window. */
    createdAt?: number;
    device?: SessionInfo['device'];
    remoteSettings?: SessionInfo['remoteSettings'];
    cwd?: string;
    projectCwd?: SessionInfo['projectCwd'];
    isChat?: boolean;
    startId?: string;
    draftSessionId?: string;
    envMode?: SessionInfo['envMode'];
    worktreePath?: SessionInfo['worktreePath'];
    associatedWorktreePath?: SessionInfo['associatedWorktreePath'];
    associatedWorktreeBranch?: SessionInfo['associatedWorktreeBranch'];
    associatedWorktreeRef?: SessionInfo['associatedWorktreeRef'];
    agentWorktreePath?: SessionInfo['agentWorktreePath'];
    provider?: SessionInfo['provider'];
    model?: SessionInfo['model'];
    betas?: SessionInfo['betas'];
    claudeAccessMode?: SessionInfo['claudeAccessMode'];
    claudeExecutionMode?: SessionInfo['claudeExecutionMode'];
    claudeReasoningEffort?: SessionInfo['claudeReasoningEffort'];
    codexExecutionMode?: SessionInfo['codexExecutionMode'];
    codexPermissionMode?: SessionInfo['codexPermissionMode'];
    codexReasoningEffort?: SessionInfo['codexReasoningEffort'];
    codexFastMode?: SessionInfo['codexFastMode'];
    kimiPermissionMode?: SessionInfo['kimiPermissionMode'];
    grokPermissionMode?: SessionInfo['grokPermissionMode'];
    grokReasoningEffort?: SessionInfo['grokReasoningEffort'];
    deepseekAgentPreset?: SessionInfo['deepseekAgentPreset'];
    opencodePermissionMode?: SessionInfo['opencodePermissionMode'];
    bubblePermissionMode?: SessionInfo['bubblePermissionMode'];
    hiddenFromThreads?: boolean;
    channelId?: string;
    teamMode?: SessionInfo['teamMode'];
    teamId?: SessionInfo['teamId'];
  },
  set: SetState,
  get: () => Store
) {
  const {
    sessionId,
    status,
    title,
    scope,
    agentId,
    cwd,
    projectCwd,
    isChat,
    startId,
    draftSessionId,
    envMode,
    worktreePath,
    associatedWorktreePath,
    associatedWorktreeBranch,
    associatedWorktreeRef,
    agentWorktreePath,
    provider,
    model,
    betas,
    claudeAccessMode,
    claudeExecutionMode,
    claudeReasoningEffort,
    codexExecutionMode,
    codexPermissionMode,
    codexReasoningEffort,
    codexFastMode,
    kimiPermissionMode,
    grokPermissionMode,
    grokReasoningEffort,
    deepseekAgentPreset,
    opencodePermissionMode,
    bubblePermissionMode,
    hiddenFromThreads,
    channelId,
    teamMode,
    teamId,
    background,
  } = payload;
  const state = get();
  const session = state.sessions[sessionId];

  if (session) {
    const nextRuntimeNotice =
      sessionId === state.activeSessionId
        ? undefined
        : status === 'running'
          ? session.runtimeNotice
          : session.status === 'running' && status === 'completed'
            ? 'completed'
            : session.status === 'running' && status === 'error'
              ? 'error'
              : session.runtimeNotice;

    // 更新现有会话
    if (
      !shouldAcceptComputerUseLive(status) &&
      state.computerUsePreviewSessionId === sessionId &&
      typeof window !== 'undefined' &&
      window.electron?.closeComputerUsePreview
    ) {
      void window.electron.closeComputerUsePreview();
    }
    set({
      computerUsePreviewSessionId:
        !shouldAcceptComputerUseLive(status) && state.computerUsePreviewSessionId === sessionId
          ? null
          : state.computerUsePreviewSessionId,
      sessions: {
        ...state.sessions,
        [sessionId]: {
          ...session,
          status,
          lastTurnError: status === 'running' ? undefined : session.lastTurnError,
          // A fresh turn is starting: drop the previous turn's id NOW so the
          // old plan card can't resurface in the window before codex sends
          // `turn/started`. Mid-turn running re-broadcasts (and steers, which
          // never leave the running state) keep the id.
          activeCodexTurnId:
            status === 'running' && session.status !== 'running'
              ? null
              : session.activeCodexTurnId ?? null,
          // The live HUD is only for an in-flight turn. Screenshot history
          // stays in computerUseFrames / Environment after the turn settles.
          computerUseLive: shouldAcceptComputerUseLive(status) ? session.computerUseLive : null,
          title: title || session.title,
          ...(payload.titlePending !== undefined ? { titlePending: payload.titlePending } : {}),
          ...(payload.number !== undefined ? { number: payload.number } : {}),
          scope: scope || session.scope || 'project',
          agentId:
            agentId !== undefined
              ? agentId || null
              : session.agentId ?? null,
          cwd: cwd || session.cwd,
          projectCwd:
            projectCwd !== undefined ? projectCwd : session.projectCwd ?? cwd ?? session.cwd ?? null,
          isChat: isChat ?? session.isChat,
          envMode: envMode ?? session.envMode ?? (worktreePath || session.worktreePath ? 'worktree' : 'local'),
          worktreePath: worktreePath !== undefined ? worktreePath : session.worktreePath ?? null,
          associatedWorktreePath:
            associatedWorktreePath !== undefined
              ? associatedWorktreePath
              : session.associatedWorktreePath ?? null,
          associatedWorktreeBranch:
            associatedWorktreeBranch !== undefined
              ? associatedWorktreeBranch
              : session.associatedWorktreeBranch ?? null,
          associatedWorktreeRef:
            associatedWorktreeRef !== undefined
              ? associatedWorktreeRef
              : session.associatedWorktreeRef ?? null,
          agentWorktreePath: agentWorktreePath !== undefined ? agentWorktreePath : session.agentWorktreePath ?? null,
          provider: provider || session.provider,
          codexAttention: (provider || session.provider) === 'codex' ? session.codexAttention : undefined,
          model: model !== undefined ? (model || undefined) : session.model,
          betas: betas !== undefined ? betas : session.betas,
          claudeAccessMode:
            claudeAccessMode !== undefined
              ? normalizeClaudeAccessMode(claudeAccessMode)
              : normalizeClaudeAccessMode(session.claudeAccessMode),
          claudeExecutionMode:
            claudeExecutionMode !== undefined
              ? normalizeClaudeExecutionMode(claudeExecutionMode, claudeAccessMode)
              : normalizeClaudeExecutionMode(session.claudeExecutionMode, session.claudeAccessMode),
          claudeReasoningEffort:
            claudeReasoningEffort !== undefined
              ? normalizeClaudeReasoningEffort(claudeReasoningEffort)
              : normalizeClaudeReasoningEffort(session.claudeReasoningEffort),
          codexExecutionMode:
            codexExecutionMode !== undefined
              ? normalizeCodexExecutionMode(codexExecutionMode)
              : normalizeCodexExecutionMode(session.codexExecutionMode),
          codexPermissionMode:
            codexPermissionMode !== undefined ? codexPermissionMode : session.codexPermissionMode,
          codexReasoningEffort:
            codexReasoningEffort !== undefined
              ? codexReasoningEffort
              : session.codexReasoningEffort,
          codexFastMode:
            codexFastMode !== undefined ? codexFastMode : session.codexFastMode,
          kimiPermissionMode:
            kimiPermissionMode !== undefined ? kimiPermissionMode : session.kimiPermissionMode,
          grokPermissionMode:
            grokPermissionMode !== undefined ? grokPermissionMode : session.grokPermissionMode,
          grokReasoningEffort:
            grokReasoningEffort !== undefined ? grokReasoningEffort : session.grokReasoningEffort,
          deepseekAgentPreset:
            deepseekAgentPreset !== undefined
              ? deepseekAgentPreset
              : session.deepseekAgentPreset,
          opencodePermissionMode:
            opencodePermissionMode !== undefined
              ? opencodePermissionMode
              : session.opencodePermissionMode,
          bubblePermissionMode:
            bubblePermissionMode !== undefined
              ? bubblePermissionMode
              : session.bubblePermissionMode,
          hiddenFromThreads:
            hiddenFromThreads !== undefined ? hiddenFromThreads : session.hiddenFromThreads,
          channelId:
            channelId !== undefined
              ? normalizeWorkspaceChannelId(channelId)
              : normalizeWorkspaceChannelId(session.channelId),
          teamMode: teamMode !== undefined ? normalizeSessionTeamMode(teamMode) : session.teamMode || 'channel_default',
          teamId:
            teamId !== undefined
              ? teamId || null
              : session.teamId || null,
          ...(payload.remoteSettings ? { remoteSettings: payload.remoteSettings } : {}),
          latestClaudeModelUsage: session.latestClaudeModelUsage,
          messages: status !== 'running' ? archiveRetryStream(session).messages : session.messages,
          streaming:
            status === 'running'
              ? session.streaming
              : createEmptyStreamingState(),
          runtimeNotice: nextRuntimeNotice,
          // A new run starts with no report (main clears it in the same write).
          turnReport: status === 'running' && session.status !== 'running' ? null : session.turnReport,
          // A status moves the last change, never when the session was made; the
          // main process's word on that replaces a time this window had to assume.
          createdAt: knownTime(payload.createdAt) ?? session.createdAt,
          updatedAt: Date.now(),
        },
      },
    });
  } else {
    // A background start (a follow-up card) never takes over the draft being written.
    // A composer start names its own draft (or none), so another draft that is
    // starting meanwhile is never taken for it; older starts use the pending one.
    const pendingDraftSessionId = background ? null
      : startId ? draftSessionId ?? null
        : state.pendingDraftSessionId;
    const nextSessions = { ...state.sessions };
    if (pendingDraftSessionId && nextSessions[pendingDraftSessionId]?.isDraft) {
      delete nextSessions[pendingDraftSessionId];
    }

    // 新建会话（来自 session.start）
    const newSession: SessionView = {
      id: sessionId,
      title: title || 'New Session',
      titlePending: payload.titlePending === true,
      number: payload.number,
      status,
      device: payload.device,
      remoteSettings: payload.remoteSettings,
      scope: scope || 'project',
      agentId: agentId || null,
      source: 'aegis',
      readOnly: false,
      cwd,
      projectCwd: projectCwd ?? cwd ?? null,
      isChat,
      envMode: envMode ?? (worktreePath ? 'worktree' : 'local'),
      worktreePath: worktreePath ?? null,
      associatedWorktreePath: associatedWorktreePath ?? null,
      associatedWorktreeBranch: associatedWorktreeBranch ?? null,
      associatedWorktreeRef: associatedWorktreeRef ?? null,
      agentWorktreePath: agentWorktreePath ?? null,
      provider: provider || 'claude',
      model,
      betas,
      claudeAccessMode: normalizeClaudeAccessMode(claudeAccessMode),
      claudeExecutionMode: normalizeClaudeExecutionMode(claudeExecutionMode, claudeAccessMode),
      claudeReasoningEffort: normalizeClaudeReasoningEffort(claudeReasoningEffort),
      codexExecutionMode: normalizeCodexExecutionMode(codexExecutionMode),
      codexPermissionMode,
      codexReasoningEffort,
      codexFastMode,
      kimiPermissionMode,
      grokPermissionMode,
      grokReasoningEffort,
      deepseekAgentPreset,
      opencodePermissionMode,
      hiddenFromThreads: hiddenFromThreads === true,
      channelId: normalizeWorkspaceChannelId(channelId),
      teamMode: teamMode !== undefined ? normalizeSessionTeamMode(teamMode) : 'channel_default',
      teamId: teamId || null,
      latestClaudeModelUsage: undefined,
      messages: [],
      hydrated: true, // 新会话不需要 hydration
      historyCursor: null,
      hasMoreHistory: false,
      loadingMoreHistory: false,
      permissionRequests: [],
      streaming: createEmptyStreamingState(),
      runtimeNotice: undefined,
      // A session first heard of through a status was made just now, unless the main process says when.
      createdAt: knownTime(payload.createdAt) ?? Date.now(),
      updatedAt: Date.now(),
    };

    const shouldFocusNewSession = state.activeWorkspace === 'chat' && hiddenFromThreads !== true && !background;
    const sessionsAfter = {
      ...nextSessions,
      [sessionId]: newSession,
    };

    // Update the workspace layout tree (source of truth), not just legacy
    // chatPanes. The pending draft was just removed from sessions, so vacate any
    // leaf still holding it; then place the new real session into the focused
    // pane. Without this the active leaf keeps the dead draft id and renders the
    // empty "Drop a conversation here" state even though the session exists.
    let layout = state.workspaceLayout;
    if (pendingDraftSessionId) {
      layout = tree.clearMissingSessions(layout, (sid) => sid in sessionsAfter);
    }
    if (shouldFocusNewSession) {
      layout = tree.placeSession(layout, tree.getActiveLeaf(layout).id, sessionId);
    }

    let rightPanelBySessionId = state.rightPanelBySessionId;
    if (pendingDraftSessionId) {
      const seeded =
        state.activeSessionId === pendingDraftSessionId
          ? {
              ...state.rightPanelBySessionId,
              [pendingDraftSessionId]: captureLiveRightPanel(
                pickLiveRightPanel(state),
                state.rightPanelBySessionId,
                pendingDraftSessionId
              ),
            }
          : state.rightPanelBySessionId;
      rightPanelBySessionId = migrateRightPanelSessionId(
        seeded,
        pendingDraftSessionId,
        sessionId
      );
      // The main process moved the draft's browser pages already; follow it.
      useBrowserStateStore.getState().rekeyChat(pendingDraftSessionId, sessionId);
      // Terminals opened on the draft stay with the session it became.
      terminalTabs.adoptOwner(pendingDraftSessionId, sessionId);
    }

    set({
      sessions: sessionsAfter,
      activeChannelByProject: applyActiveProjectChannel(state.activeChannelByProject, newSession),
      ...layoutPatch(layout),
      activeSessionId: shouldFocusNewSession ? sessionId : state.activeSessionId,
      ...(background ? {} : {
        showNewSession: false,
        pendingStart: false,
        // Another draft's start that is still in progress keeps its claim.
        pendingDraftSessionId: startId && state.pendingDraftSessionId !== pendingDraftSessionId ? state.pendingDraftSessionId : null,
      }),
      rightPanelBySessionId,
      ...(pendingDraftSessionId ? { draftPromotion: { from: pendingDraftSessionId, to: sessionId } } : {}),
    });
  }
}

// 处理会话历史
function handleSessionHistory(
  payload: import('../../shared/types').SessionHistoryPayload,
  set: SetState
) {
  const { sessionId, status, messages, cursor, hasMore, codexThreadId } = payload;
  const restored = restoreRetryHistory(sanitizeHistoryMessages(messages), status);
  const sanitizedMessages = restored.messages;

  set((state) => {
    const session = state.sessions[sessionId];
    if (!session) return state;

    // A page can omit older pending items. A full replacement (including
    // prompt edits and rollbacks) supersedes the previous index entirely.
    let attention = session.codexAttention;
    if (session.provider !== 'codex') attention = undefined;
    else if (!hasMore || !attention) {
      attention = sanitizedMessages.flatMap(message => {
        const item = codexAttention(message, sessionId);
        return item && (codexThreadId === undefined || item.question.threadId === codexThreadId) ? [item] : [];
      });
    }

    return {
      ...state,
      sessions: {
        ...state.sessions,
        [sessionId]: {
          ...session,
          status,
          messages: sanitizedMessages,
          codexAttention: attention,
          lastAssistantPreview:
            extractLatestAssistantPreview(sanitizedMessages) ??
            (hasMore === true ? session.lastAssistantPreview ?? null : null),
          latestClaudeModelUsage: extractLatestClaudeModelUsage(sanitizedMessages, session.model),
          hydrated: true,
          historyCursor: cursor ?? null,
          hasMoreHistory: hasMore === true,
          loadingMoreHistory: false,
          hydrationPending: false,
          hydrationError: false,
          hydrationAttempts: 0,
          streaming: restored.streaming,
          computerUseFrames: framesFromComputerUseHistory(
            sessionId,
            session.computerUseFrames,
            sanitizedMessages
          ),
        },
      },
    };
  });
}

// 处理会话删除
function handleSessionDeleted(
  sessionId: string,
  set: SetState,
  get: () => Store
) {
  const state = get();
  const { [sessionId]: _deleted, ...rest } = state.sessions;

  // Vacate every pane holding the deleted session; backfill the focused pane if
  // it was showing the deleted (active) session.
  let layout = tree.clearMissingSessions(state.workspaceLayout, (sid) => sid in rest);
  if (state.activeSessionId === sessionId) {
    const activeLeaf = tree.getActiveLeaf(layout);
    if (activeLeaf.sessionId === null) {
      const fallback = Object.keys(rest)[0];
      if (fallback) layout = tree.placeSession(layout, activeLeaf.id, fallback);
    }
  }

  set({
    sessions: rest,
    ...layoutPatch(layout),
    showNewSession: Object.keys(rest).length === 0,
    rightPanelBySessionId: pruneRightPanelBySessionId(
      state.rightPanelBySessionId,
      Object.keys(rest)
    ),
  });
}

// 处理用户 prompt
function handleUserPrompt(
  payload: { sessionId: string; prompt: string; attachments?: Attachment[]; directoryReferences?: import('../../shared/directory-references').DirectoryReference[]; createdAt?: number; reportTasks?: import('../../shared/types').ReportTask[]; reportPictures?: import('../../shared/remote/pictures').TaskPicture[] | null; workflowPrompt?: WorkflowPromptKind; design?: import('../../shared/types').DesignPromptRef; designSelection?: import('../../shared/types').DesignSelectionRef; designStyle?: import('../../shared/types').DesignStyleRef; reviewComments?: import('../../shared/review-comments').ReviewComment[]; steer?: boolean; promptId?: string; deferred?: boolean },
  set: SetState
) {
  const { sessionId, prompt, attachments, createdAt, workflowPrompt, design, designSelection, designStyle, reviewComments, steer, promptId, deferred } = payload;

  set((state) => {
    const session = state.sessions[sessionId];
    if (!session) return state;

    const userMessage: StreamMessage = {
      type: 'user_prompt',
      prompt,
      attachments,
      directoryReferences: payload.directoryReferences,
      createdAt: typeof createdAt === 'number' ? createdAt : Date.now(),
      ...(workflowPrompt ? { workflowPrompt } : {}),
      ...(payload.reportTasks ? { reportTasks: payload.reportTasks } : {}),
      ...(payload.reportPictures !== undefined ? { reportPictures: payload.reportPictures } : {}),
      ...(design ? { design } : {}),
      ...(designSelection ? { designSelection } : {}),
      ...(designStyle ? { designStyle } : {}),
      ...(reviewComments?.length ? { reviewComments } : {}),
      ...(steer ? { steer: true } : {}),
      ...(promptId ? { promptId } : {}),
    };

    // Not read by the CLI yet: it waits below the transcript, and the live
    // turn's output keeps streaming above it.
    if (deferred && userMessage.type === 'user_prompt') {
      return {
        ...state,
        sessions: {
          ...state.sessions,
          [sessionId]: { ...session, pendingPrompts: [...(session.pendingPrompts ?? []), userMessage] },
        },
      };
    }

    return {
      ...state,
      sessions: {
        ...state.sessions,
        [sessionId]: steer
          // Steered into the live turn: its partial text, thinking and any
          // pending retry keep going.
          ? { ...session, messages: [...session.messages, userMessage] }
          : {
              ...session,
              messages: [...archiveRetryStream(session).messages, userMessage],
              streaming: createEmptyStreamingState(),
            },
      },
    };
  });
}

// The CLI took a prompt sent into a busy runner: it stands where the agent
// actually read it — the end of the stream right now — as a steer of the
// running turn or the opening prompt of a new one (its host echo follows).
// The stored history says the same after a reload.
function handlePromptStarted(
  payload: { sessionId: string; promptId: string; steer: boolean; startedAt?: number },
  set: SetState
) {
  const { sessionId, promptId, steer, startedAt } = payload;
  set((state) => {
    const session = state.sessions[sessionId];
    if (!session) return state;
    const prompt = session.pendingPrompts?.find((message) => message.promptId === promptId)
      ?? session.messages.find((message) => message.type === 'user_prompt' && message.promptId === promptId);
    if (prompt?.type !== 'user_prompt') return state;
    const { steer: _steer, ...ordinary } = prompt;
    const placed: StreamMessage = {
      ...ordinary,
      ...(steer ? { steer: true } : {}),
      ...(typeof startedAt === 'number' ? { startedAt } : {}),
    };
    const messages = [...session.messages.filter((message) => message !== prompt), placed];
    const pendingPrompts = session.pendingPrompts?.filter((message) => message !== prompt);
    return { ...state, sessions: { ...state.sessions, [sessionId]: { ...session, messages, pendingPrompts } } };
  });
}

// Stop withdrew prompts Claude never read (or the runner went away with them
// still queued): drop their bubbles and hand them back to the composer queue,
// in the order they were sent, ahead of anything queued since.
function handlePromptsWithdrawn(
  payload: { sessionId: string; promptIds: string[]; prompts: import('../../shared/types').WithdrawnPrompt[] },
  set: SetState
) {
  const { sessionId, promptIds, prompts } = payload;
  const withdrawn = new Set(promptIds);
  set((state) => {
    const session = state.sessions[sessionId];
    if (!session) return state;
    const messages = session.messages.filter((message) =>
      !(message.type === 'user_prompt' && message.promptId && withdrawn.has(message.promptId)) &&
      !(message.type === 'user' && withdrawn.has(message.uuid))
    );
    const pendingPrompts = (session.pendingPrompts ?? []).filter((message) => !(message.promptId && withdrawn.has(message.promptId)));
    if (messages.length === session.messages.length && pendingPrompts.length === (session.pendingPrompts ?? []).length) return state;
    return { ...state, sessions: { ...state.sessions, [sessionId]: { ...session, messages, pendingPrompts } } };
  });
  if (prompts.length === 0) return;
  useComposerQueueStore.getState().restore(sessionId, prompts.map((item) => ({
    id: crypto.randomUUID(),
    sentAt: item.sentAt,
    displayPrompt: item.prompt,
    effectivePrompt: item.effectivePrompt,
    attachments: item.attachments,
    directoryReferences: item.directoryReferences,
    references: {},
    ...(item.design ? { design: item.design } : {}),
    ...(item.designSelection ? { designSelection: item.designSelection } : {}),
    ...(item.designStyle ? { designStyle: item.designStyle } : {}),
    ...(item.reviewComments?.length ? { reviewComments: item.reviewComments } : {}),
  })));
}

// 处理流式消息
function mergeMcpServerStatus(
  current: McpServerStatus[],
  incoming: McpServerStatus[],
  tool?: McpServerStatus['tool']
): McpServerStatus[] {
  if (!tool) {
    // No tool tag: replace by name only (legacy behavior).
    const byName = new Map(incoming.map((s) => [s.name, s]));
    return [...current.filter((s) => !byName.has(s.name)), ...incoming];
  }
  // Replace only this tool's entries; keep other tools' entries intact so
  // Claude and Codex statuses coexist without cross-agent name collisions.
  const incomingNames = new Set(incoming.map((s) => s.name));
  return [
    ...current.filter((s) => s.tool !== tool || !incomingNames.has(s.name)),
    ...incoming,
  ];
}

function handleStreamMessage(
  payload: { sessionId: string; message: StreamMessage },
  set: SetState,
  get: () => Store
) {
  const { sessionId, message } = payload;
  const session = get().sessions[sessionId];
  // Update global MCP server status from init/mcp_status stream messages.
  // Claude reports status via system/init.mcp_servers; Codex via mcp_status.
  // OpenCode SDK and Codex can report MCP status; Kimi/Grok protocols stay Unknown.
  if (
    message.type === 'mcp_status' ||
    (message.type === 'system' &&
      message.subtype === 'init' &&
      Array.isArray(message.mcp_servers) &&
      message.mcp_servers.length > 0)
  ) {
    const provider = session?.provider;
    const tool: McpServerStatus['tool'] | undefined =
      provider === 'claude' ||
      provider === 'codex' ||
      provider === 'opencode' ||
      provider === 'kimi' ||
      provider === 'grok' ||
      provider === 'pi' ||
      provider === 'qoder' ||
      provider === 'bubble'
        ? provider
        : undefined;
    const incoming: McpServerStatus[] =
      message.type === 'mcp_status'
        ? message.servers
        : (message.mcp_servers ?? []).map((s) => ({
            name: s.name,
            status: s.status,
            ...(s.error ? { error: s.error } : {}),
          }));
    const tagged = incoming.map((s) => ({ ...s, tool: tool ?? s.tool }));
    set((state) => ({
      mcpServerStatus: mergeMcpServerStatus(state.mcpServerStatus, tagged, tool),
    }));
    // mcp_status is a status-only update, not a transcript message.
    if (message.type === 'mcp_status') return;
  }

  // Turn-scope marker (codex): record which turn is running so turn-scoped UI
  // can match plan_update turnIds against it. Not a transcript message.
  if (message.type === 'turn_started') {
    set((state) => {
      const currentSession = state.sessions[sessionId];
      if (!currentSession || currentSession.activeCodexTurnId === message.turnId) {
        return state;
      }
      return {
        ...state,
        sessions: {
          ...state.sessions,
          [sessionId]: { ...currentSession, activeCodexTurnId: message.turnId },
        },
      };
    });
    return;
  }

  set((state) => {
    let currentSession = state.sessions[sessionId];
    if (!currentSession) return state;

    // Subagent (Task) stream events must never touch the top-level streaming
    // buffer — otherwise subagent text/thinking deltas splice into the main
    // assistant bubble, and a subagent content_block_stop wipes an in-flight
    // top-level partial.
    if (message.type === 'stream_event' && message.parentToolUseId) {
      return state;
    }

    if (message.type === 'system' && message.subtype === 'api_retry' && !message.parentToolUseId) {
      const retry = { ...message, createdAt: message.createdAt ?? Date.now() };
      return {
        ...state,
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...currentSession,
            messages: [...currentSession.messages, retry],
            // Keep the same visible trace (and its disclosure/scroll state) while waiting.
            streaming: {
              ...currentSession.streaming,
              ...(retry.snapshot ? {
                thinking: retry.snapshot.thinking, text: retry.snapshot.text,
                isStreaming: Boolean(retry.snapshot.thinking || retry.snapshot.text),
              } : {}),
              retry,
            },
          },
        },
      };
    }

    if (currentSession.streaming.retry && !message.parentToolUseId) {
      const resolved = message.type === 'system' && message.subtype === 'api_retry_resolved'
        && message.retryId === currentSession.streaming.retry.uuid;
      if (resolved || resolvesStreamRetry(message)) {
        currentSession = archiveRetryStream(currentSession, message);
      } else if (message.type === 'stream_event') {
        // A start/stop/usage event is not proof the connection has recovered.
        return state;
      }
    }

    if (message.type === 'stream_event') {
      const event = message.event;
      const currentStreaming = currentSession.streaming || createEmptyStreamingState();

      if (event.type === 'content_block_delta' && event.delta) {
        const delta = event.delta;
        if (delta.type === 'text_delta' || delta.type === 'thinking_delta') {
          const key = delta.type === 'text_delta' ? 'text' : 'thinking';
          const value = delta.type === 'text_delta' ? delta.text : delta.thinking;
          const next = currentStreaming[key] + (typeof value === 'string' ? value : '');
          if (next === currentStreaming[key] && currentStreaming.isStreaming) return state;
          const streaming = { ...currentStreaming, isStreaming: true, [key]: next };
          delete streaming.pendingText;
          return {
            ...state,
            sessions: {
              ...state.sessions,
              [sessionId]: {
                ...currentSession,
                streaming,
              },
            },
          };
        }
      }

      if (event.type === 'content_block_stop' && currentStreaming.isStreaming) {
        // Reset the accumulator, but let Bot views bridge the gap to the
        // assistant snapshot. The next block, commit or status clears it.
        return {
          ...state,
          sessions: {
            ...state.sessions,
            [sessionId]: {
              ...currentSession,
              streaming: {
                ...createEmptyStreamingState(),
                ...(currentStreaming.text ? { pendingText: currentStreaming.text } : {}),
              },
            },
          },
        };
      }

      return state;
    }

    const incomingCreatedAt = (message as { createdAt?: unknown }).createdAt;
    const stampedMessage: StreamMessage =
      typeof incomingCreatedAt === 'number' && Number.isFinite(incomingCreatedAt)
        ? message
        : ({ ...(message as object), createdAt: Date.now() } as StreamMessage);

    // Claude Agent SDK may emit partial updates for the same message UUID.
    // Replace existing messages instead of appending duplicates.
    const maybeUuid = (stampedMessage as { uuid?: unknown }).uuid;
    if (typeof maybeUuid === 'string' && maybeUuid.length > 0) {
      const existingIndex = currentSession.messages.findIndex(
        (m) => (m as { uuid?: unknown }).uuid === maybeUuid
      );
      if (existingIndex >= 0) {
        const existingMessage = currentSession.messages[existingIndex];
        const existing = existingMessage as { createdAt?: number };
        const mergedMessage: StreamMessage =
          currentSession.provider === 'codex' &&
          existingMessage &&
          isAssistantStreamMessage(existingMessage) &&
          isAssistantStreamMessage(stampedMessage)
            ? mergeCodexAssistantMessage(existingMessage, stampedMessage)
            : typeof existing.createdAt === 'number' && Number.isFinite(existing.createdAt)
              ? ({ ...(stampedMessage as object), createdAt: existing.createdAt } as StreamMessage)
              : stampedMessage;
        const nextMessages = currentSession.messages.slice();
        nextMessages[existingIndex] = mergedMessage;
        const mergedPreview =
          mergedMessage.type === 'assistant' ? extractAssistantPreviewFromMessage(mergedMessage) : null;
        return {
          ...state,
          sessions: {
            ...state.sessions,
            [sessionId]: {
              ...currentSession,
              ...(mergedPreview ? { lastAssistantPreview: mergedPreview } : {}),
              latestClaudeModelUsage:
                mergedMessage.type === 'result' && currentSession.provider === 'claude' && mergedMessage.modelUsage
                  ? extractLatestClaudeModelUsage([mergedMessage], currentSession.model) || currentSession.latestClaudeModelUsage
                  : currentSession.latestClaudeModelUsage,
              messages: nextMessages,
              streaming: currentSession.streaming.retry || shouldPreserveStreamingStateForMessage(currentSession.provider, mergedMessage)
                ? currentSession.streaming
                : createEmptyStreamingState(),
            },
          },
        };
      }
    }

    const appendedPreview =
      stampedMessage.type === 'assistant' ? extractAssistantPreviewFromMessage(stampedMessage) : null;
    return {
      ...state,
      sessions: {
        ...state.sessions,
        [sessionId]: {
          ...currentSession,
          ...(appendedPreview ? { lastAssistantPreview: appendedPreview } : {}),
          latestClaudeModelUsage:
            stampedMessage.type === 'result' && currentSession.provider === 'claude' && stampedMessage.modelUsage
              ? extractLatestClaudeModelUsage([stampedMessage], currentSession.model) || currentSession.latestClaudeModelUsage
              : currentSession.latestClaudeModelUsage,
          messages: [...currentSession.messages, stampedMessage],
          streaming: currentSession.streaming.retry || shouldPreserveStreamingStateForMessage(currentSession.provider, stampedMessage)
            ? currentSession.streaming
            : createEmptyStreamingState(),
        },
      },
    };
  });
}

// 处理权限请求
function handlePermissionRequest(
  payload: {
    sessionId: string;
    toolUseId: string;
    toolName: string;
    input: unknown;
  },
  set: SetState
) {
  set((state) => {
    const session = state.sessions[payload.sessionId];
    if (!session) return state;

    return {
      ...state,
      sessions: {
        ...state.sessions,
        [payload.sessionId]: {
          ...session,
          permissionRequests: [
            ...session.permissionRequests,
            payload as typeof session.permissionRequests[0],
          ],
        },
      },
    };
  });
}

// 处理置顶状态变更
function handleSessionPinned(
  payload: { sessionId: string; pinned: boolean },
  set: SetState,
  get: () => Store
) {
  const { sessionId, pinned } = payload;
  const session = get().sessions[sessionId];
  if (!session) return;

  set({
    sessions: {
      ...get().sessions,
      [sessionId]: {
        ...session,
        pinned,
        updatedAt: Date.now(),
      },
    },
  });
}

// 处理 Session 文件夹变更
function handleSessionFolderChanged(
  payload: { sessionId: string; folderPath: string | null },
  set: SetState,
  get: () => Store
) {
  const { sessionId, folderPath } = payload;
  const session = get().sessions[sessionId];
  if (!session) return;

  set({
    sessions: {
      ...get().sessions,
      [sessionId]: {
        ...session,
        folderPath,
        updatedAt: Date.now(),
      },
    },
  });
}

// 处理 Session channel 变更
function handleSessionChannelChanged(
  payload: { sessionId: string; channelId: string },
  set: SetState,
  get: () => Store
) {
  const { sessionId, channelId } = payload;
  const session = get().sessions[sessionId];
  if (!session) return;

  const normalizedChannelId = normalizeWorkspaceChannelId(channelId);
  set({
    sessions: {
      ...get().sessions,
      [sessionId]: {
        ...session,
        channelId: normalizedChannelId,
        updatedAt: Date.now(),
      },
    },
    activeChannelByProject: {
      ...get().activeChannelByProject,
      [getProjectChannelKey(session.cwd)]: normalizedChannelId,
    },
  });
}

function handleSessionTeamChanged(
  payload: { sessionId: string; teamMode: SessionTeamMode; teamId: string | null },
  set: SetState,
  get: () => Store
) {
  const { sessionId, teamMode, teamId } = payload;
  const session = get().sessions[sessionId];
  if (!session) return;

  set({
    sessions: {
      ...get().sessions,
      [sessionId]: {
        ...session,
        teamMode: normalizeSessionTeamMode(teamMode),
        teamId: teamId || null,
        updatedAt: Date.now(),
      },
    },
  });
}
