import { MAIN_BOT_ROLE } from '../../shared/main-bot';
import { mergeDirectoryReferences, REMOTE_DIRECTORY_ERROR, type DirectoryReference } from '../../shared/directory-references';
import type { DesignPromptRef, DesignSelectionRef } from '../../shared/types';
import { acquireStart, markStartSent, releaseUnsentStart, startLeaseFor, useStartLease } from '../utils/start-lease';
import { clearDraftComposer, draftComposerSent, readDraftComposer, sameDraftComposer, saveDraftComposer, watchSentDraftComposer, type DraftComposerContent } from '../utils/draft-composer';
import { useImageStudioAttachments } from '../hooks/useImageStudioAttachments';
import { useImageStudioStore, EMPTY_IMAGE_STUDIO } from '../store/useImageStudioStore';
import { resolveImageStudioReferences } from '../lib/image-studio';
import { imageCommentPrompt, imageEditEffectivePrompt, supportsImageStudio } from '../utils/image-studio';
import { composerEnterAction } from '../../shared/app-preferences';
import { useAppPreferences } from '../store/useAppPreferences';
import { focusComposerFromSurface } from '../utils/composer-surface-focus';
import { deepseekImageInputError } from '../../shared/deepseek-images';
import { confirmDialog } from './ui/confirm-dialog';
import { useSessionGoal } from '../hooks/useSessionGoal';
import { GoalModePill, SessionGoal } from './SessionGoal';
import { buildGoalObjective, parseGoalInput, supportsGoalUI, isClaudeGoalClearObjective, kimiGoalControlWord } from '../../shared/session-goal';
import {
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  useMemo,
  useCallback,
  type KeyboardEvent as ReactKeyboardEvent,
  type MutableRefObject,
  type ReactNode,
} from 'react';
import { CornerDownRight, MousePointer, Plus, Square, Trash2 } from './icons';
import { toast } from 'sonner';
import { isHumanDrivenOnlyProvider } from '../../shared/human-driven-providers';
import { getSessionReferenceCapabilityError, supportsSessionReferences } from '../../shared/session-links';
import { useAppStore } from '../store/useAppStore';
import { useBotStore } from '../store/useBotStore';
import {
  useComposerQueueOwner,
  selectQueuedMessages,
  useComposerQueueStore,
} from '../store/useComposerQueueStore';
import { useShallow } from 'zustand/react/shallow';
import { sendEvent } from '../hooks/useIPC';
import type { Attachment } from '../types';
import { AttachmentChips } from './AttachmentChips';
import { DesignSelectionChip } from './design/DesignSelectionChip';
import { ReviewCommentsChip } from './ReviewComments';
import { getReviewComments, openReviewComment, useReviewCommentStore, useReviewComments } from '../store/useReviewCommentStore';
import { withReviewComments, type ReviewComment } from '../../shared/review-comments';
import { useDesignStore } from '../store/useDesignStore';
import { useAttachmentImport } from '../hooks/useAttachmentImport';
import { ClaudeSkillMenu } from './ClaudeSkillMenu';
import { ProjectFileMentionMenu } from './ProjectFileMentionMenu';
import { TaskMentionMenu } from './TaskMentionMenu';
import { TaskReferenceText } from './TaskReference';
import { RemoteModelControl, RemotePermissionControl, useRemoteSelection } from './RemoteAgentPicker';
import { useRemoteTarget } from '../hooks/useRemoteHosts';
import { ComposerPromptEditor, type ComposerPromptEditorHandle } from './ComposerPromptEditor';
import { NewThreadStarterSuggestions, type NewThreadStarterSuggestion } from './NewThreadStarterSuggestions';
import {
  EMPTY_PROMPT_HISTORY_NAV,
  collectPromptHistory,
  isCursorOnFirstLine,
  remapPromptHistoryNav,
  stepPromptHistory,
  type PromptHistoryNav,
  type PromptHistoryStep,
} from '../utils/prompt-history';
import { BackgroundTasksControl } from './BackgroundTasksControl';
import { ClaudeContextIndicator } from './ClaudeContextIndicator';
import { CodexContextIndicator } from './CodexContextIndicator';
import { OpenCodeContextIndicator } from './OpenCodeContextIndicator';
import { ComposerAgentModelPicker } from './ComposerAgentControls';
import { PROVIDERS } from '../utils/provider';
import type { AgentProvider } from '../types';
import {
  PermissionModePicker,
  BUBBLE_PERMISSION_MODE_OPTIONS,
  CLAUDE_PERMISSION_MODE_OPTIONS,
  CODEX_PERMISSION_MODE_OPTIONS,
  DEEPSEEK_PERMISSION_MODE_OPTIONS,
  DEVIN_PERMISSION_MODE_OPTIONS,
  MIMO_PERMISSION_MODE_OPTIONS,
  MINIMAX_PERMISSION_MODE_OPTIONS,
  KIMI_PERMISSION_MODE_OPTIONS,
  OPENCODE_PERMISSION_MODE_OPTIONS,
  QODER_PERMISSION_MODE_OPTIONS,
} from './PermissionModePicker';
import { ClaudePlanModePill } from './ClaudePlanModePill';
import { DeepseekAgentPresetPicker } from './DeepseekAgentPresetPicker';
import {
  useComposerAgentSelection,
  type ComposerAgentConfigurationChange,
  type ComposerModelOption,
} from '../hooks/useComposerAgentSelection';
import { recheckAntigravityModelConfig } from '../hooks/useAntigravityModelConfig';
import { useComposerCapabilityMenu } from '../hooks/useClaudeSkillAutocomplete';
import { useProjectFileMentions } from '../hooks/useProjectFileMentions';
import { useTaskMentions } from '../hooks/useTaskMentions';
import { qoderModelNameAlias } from '../../shared/qoder-models';
import { localReferenceError } from '../utils/task-mentions';
import { DEFAULT_WORKSPACE_CHANNEL_ID } from '../../shared/types';
import {
  buildCodexReferencePayload,
  type CodexReferencePayload,
} from '../utils/codex-composer';
import { insertProjectFileMention, type ProjectFileSuggestion } from '../utils/project-file-mentions';
import { isSessionEffectivelyBusy, latestTurnHasPendingDelegation } from '../utils/workstream';
import { buildPromptWithProjectFileMentions } from '../utils/project-file-mention-context';
import { buildSideChatEffectivePrompt } from '../utils/side-chat';
import { removeSelectedSlashCommandPrompt } from '../utils/claude-slash';
import {
  buildClaudeContextSnapshot,
  getLatestClaudeContextSnapshot,
  getLatestClaudeTurnUsage,
  getLatestCodexContextSnapshot,
  getLatestBubbleContextSnapshot,
  getLatestOpenCodeContextSnapshot,
  getLatestQoderContextSnapshot,
  isClaudeUsageModelMatch,
  withClaudeContextUsage,
} from '../utils/context-usage';

function isImeComposingEvent(
  event: ReactKeyboardEvent,
  isComposingRef: MutableRefObject<boolean>
): boolean {
  return (
    isComposingRef.current ||
    event.nativeEvent.isComposing === true ||
    (event.nativeEvent as KeyboardEvent).keyCode === 229
  );
}

/** What a submitted injection carries beyond its visible text. */
interface InjectedPromptExtras {
  effectivePrompt?: string;
  attachments?: Attachment[];
  design?: DesignPromptRef;
}

/** Messages sent from elsewhere that a composer has taken, by the request's nonce. */
const submittedInjections = new Set<number>();

export function PromptInput({
  sessionId,
  approvalPending = false,
  approvalPanel,
  menuSide = 'top',
  composerSurface = 'chat',
  footer,
  leadingControls,
  starterSuggestions,
  idlePlaceholder = 'message to agent',
}: {
  sessionId?: string | null;
  approvalPending?: boolean;
  approvalPanel?: ReactNode;
  /** Which side the model/permission menus open toward. The bottom-anchored
   * chat and new-thread composers both use 'top'. */
  menuSide?: 'top' | 'bottom';
  /** 'chat' is the bottom composer (large rounded pill, no tray). 'landing'
   * places the context controls (`footer`) above the input on an inset tray, matching
   * the new-thread first-entry composer. */
  composerSurface?: 'chat' | 'landing';
  /** Content rendered inside the inset tray, above the input (landing only) —
   * e.g. the project / branch context pills. */
  footer?: ReactNode;
  /** Extra controls after the attach button (the design dock's style and variations). */
  leadingControls?: ReactNode;
  /** Suggested prompts shown above a landing composer. */
  starterSuggestions?: NewThreadStarterSuggestion[];
  /** The empty composer's prompt when nothing else is going on. */
  idlePlaceholder?: string;
} = {}) {
  // P2: shallow-picked subscription (the composer must not re-render for
  // unrelated store changes); the session itself is a narrow selector below.
  const {
    activeSessionId,
    activeChannelByProject,
    pendingStart,
    setShowNewSession,
    setShowSettings,
    setActiveSettingsTab,
    setPendingStart,
    pendingChatInjection,
    consumeChatInjection,
    draftStartMode,
    handoffSessionToProvider,
    setSessionAgentSelection,
    setSessionClaudeMode,
    setSessionCodexExecutionMode,
    setSessionBubblePermissionMode,
  } = useAppStore(
    useShallow((s) => ({
      activeSessionId: s.activeSessionId,
      activeChannelByProject: s.activeChannelByProject,
      pendingStart: s.pendingStart,
      setShowNewSession: s.setShowNewSession,
      setShowSettings: s.setShowSettings,
      setActiveSettingsTab: s.setActiveSettingsTab,
      setPendingStart: s.setPendingStart,
      pendingChatInjection: s.pendingChatInjection,
      consumeChatInjection: s.consumeChatInjection,
      draftStartMode: s.draftStartMode,
      handoffSessionToProvider: s.handoffSessionToProvider,
      setSessionAgentSelection: s.setSessionAgentSelection,
      setSessionClaudeMode: s.setSessionClaudeMode,
      setSessionCodexExecutionMode: s.setSessionCodexExecutionMode,
      setSessionBubblePermissionMode: s.setSessionBubblePermissionMode,
    }))
  );
  const targetSessionId = sessionId ?? activeSessionId;
  // What is typed and not sent belongs to its conversation, by session id: a
  // task, the main bot's or a named bot's own conversation, a draft not started
  // yet. Two tasks of one bot (or on one agent) are two conversations.
  const [prompt, setPrompt] = useState(() => readDraftComposer(targetSessionId)?.prompt ?? '');
  // ArrowUp/ArrowDown history navigation. historyNavRef tracks the browsing
  // position + stashed draft; historyAppliedTextRef remembers the last text WE
  // put in the composer, so any user edit detectably exits history mode.
  const historyNavRef = useRef<PromptHistoryNav>(EMPTY_PROMPT_HISTORY_NAV);
  const historyAppliedTextRef = useRef<string | null>(null);
  const [attachments, setAttachments] = useState<Attachment[]>(() => readDraftComposer(targetSessionId)?.attachments ?? []);
  const [directoryReferences, setDirectoryReferences] = useState<DirectoryReference[]>(() => readDraftComposer(targetSessionId)?.directoryReferences ?? []);
  const [cursorIndex, setCursorIndex] = useState(() => prompt.length);
  // A pane is rebound to another conversation without remounting. The composer
  // changes hands during that render, so the old conversation's text is never
  // drawn (or sent) under the new one: it shows the new one's own unsent
  // content, or nothing. The old one's was kept as it was typed (below).
  const [draftOwner, setDraftOwner] = useState(targetSessionId ?? null);
  const editorRef = useRef<ComposerPromptEditorHandle | null>(null);
  /** The keyboard was in the editor when the pane changed hands: it stays there. */
  const keepEditorFocusRef = useRef(false);
  if (draftOwner !== (targetSessionId ?? null)) {
    keepEditorFocusRef.current = editorRef.current?.hasFocus() ?? false;
    const unsent = readDraftComposer(targetSessionId);
    setDraftOwner(targetSessionId ?? null);
    setPrompt(unsent?.prompt ?? '');
    setCursorIndex(unsent?.prompt.length ?? 0);
    setAttachments(unsent?.attachments ?? []);
    setDirectoryReferences(unsent?.directoryReferences ?? []);
  }
  const hasAttachments = attachments.length > 0 || directoryReferences.length > 0;
  const unsentRef = useRef<DraftComposerContent>({ prompt, attachments, directoryReferences });
  unsentRef.current = { prompt, attachments, directoryReferences };
  /** Set when the composer was emptied because its content went out: that content is no draft any more. */
  const sentRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);
  // Each conversation gets an editor element of its own (keyed below), so the
  // browser's undo cannot bring text typed or deleted in one conversation into
  // another. The new element takes the keyboard when the old one had it.
  useLayoutEffect(() => {
    if (!keepEditorFocusRef.current) return;
    keepEditorFocusRef.current = false;
    editorRef.current?.focus();
    editorRef.current?.setCursorIndex(unsentRef.current.prompt.length);
  }, [draftOwner]);
  const submitInjectedPromptRef = useRef<(text: string, extras?: InjectedPromptExtras) => void>(() => {});
  /** Starts a conversation that has not begun with a message sent from elsewhere; false when this one has begun. */
  const startInjectedDraftRef = useRef<(text: string) => boolean>(() => false);
  /** That message, from when it was put in the composer until it is sent from there. */
  const injectedDraftRef = useRef<string | null>(null);
  const isComposingRef = useRef(false);
  const imageStudio = useImageStudioStore(state => targetSessionId ? state.sessions[targetSessionId] || EMPTY_IMAGE_STUDIO : EMPTY_IMAGE_STUDIO);
  // What is selected on this chat's open design canvas; the next message is about it.
  const designSelection = useDesignStore(state => targetSessionId ? state.selections[targetSessionId] : undefined);
  // Comments written on diff lines in Changes; the next message takes them.
  const reviewComments = useReviewComments(targetSessionId);
  const imageAttachmentsLoading = useImageStudioAttachments(targetSessionId, imageStudio.selected, setAttachments);
  const goalTargetRef = useRef(targetSessionId);
  goalTargetRef.current = targetSessionId;
  const activeSession = useAppStore((s) =>
    targetSessionId ? s.sessions[targetSessionId] ?? null : null
  );

  // The session snapshot arrives before sidebar metadata on a cold start.
  // Once loaded, the live bot list also reflects conversions and removals.
  const isMainBotConversation = useAppStore((state) => Boolean(targetSessionId) && state.mainBotSessionId === targetSessionId)
    || activeSession?.botConversationId === MAIN_BOT_ROLE;
  const namedBotId = useBotStore((state) => state.loaded
    ? state.bots.find((bot) => bot.sessionId === targetSessionId)?.id
    : activeSession?.botConversationId);
  const botModelOwner = isMainBotConversation ? targetSessionId : namedBotId;

  const promptHistory = useMemo(
    () => collectPromptHistory(activeSession?.messages ?? []),
    [activeSession?.messages]
  );

  // Ends an active browse and restores the stashed draft (text AND
  // attachments) into the composer, mirroring the ArrowDown exit — the
  // recalled prompt must never strand in the composer with the draft
  // unrecoverable. Focus is intentionally not forced: these exits are not
  // always key-driven.
  const exitHistoryBrowse = useCallback((nav: PromptHistoryNav) => {
    historyNavRef.current = EMPTY_PROMPT_HISTORY_NAV;
    historyAppliedTextRef.current = null;
    if (nav.index === null) {
      return;
    }
    const draft = nav.draft ?? '';
    setPrompt(draft);
    setCursorIndex(draft.length);
    setAttachments(nav.draftAttachments ?? []);
    setDirectoryReferences(nav.draftDirectories ?? []);
  }, []);

  // Switching sessions ends history mode: the recalled prompt was the old
  // conversation's, whose own draft (the stashed one) is what was kept for it,
  // and the composer already holds the new conversation's. Editing the
  // recalled text exits too, keeping the edit.
  useEffect(() => {
    historyNavRef.current = EMPTY_PROMPT_HISTORY_NAV;
    historyAppliedTextRef.current = null;
    isComposingRef.current = false;
  }, [targetSessionId]);

  useEffect(() => {
    if (
      historyNavRef.current.index !== null &&
      historyAppliedTextRef.current !== null &&
      prompt !== historyAppliedTextRef.current
    ) {
      // Editing the recalled text turns it into a new message that
      // deliberately inherits nothing from the old draft (terminal
      // semantics): the stashed text AND attachments are discarded, matching
      // what sending the recalled entry does.
      historyNavRef.current = EMPTY_PROMPT_HISTORY_NAV;
      historyAppliedTextRef.current = null;
    }
  }, [prompt]);

  // Scrolling the chat pane up lazily PREPENDS older messages (and a rewind
  // can drop entries), shifting promptHistory under an active browse. Re-anchor
  // the stored index to the recalled entry so the next step lands on the right
  // neighbor instead of a drifted position; when the recalled entry vanished
  // entirely the browse exits and the draft comes back.
  useEffect(() => {
    const nav = historyNavRef.current;
    if (nav.index === null) {
      return;
    }
    const remapped = remapPromptHistoryNav(promptHistory, nav, historyAppliedTextRef.current);
    if (remapped.index === null) {
      exitHistoryBrowse(nav);
      return;
    }
    historyNavRef.current = remapped;
  }, [exitHistoryBrowse, promptHistory]);

  const applyPromptHistoryStep = (step: PromptHistoryStep) => {
    historyNavRef.current = step.nav;
    historyAppliedTextRef.current = step.nav.index === null ? null : step.text;
    if (step.clamped) {
      // Hit the oldest entry: the key is swallowed but nothing changed, so
      // leave the text and caret exactly where they are.
      return;
    }
    setPrompt(step.text);
    setCursorIndex(step.text.length);
    if (step.attachments) {
      // Cleared on entry (recalled entries are text-only, so a send never
      // attaches the old draft's files) and restored with the draft on exit.
      setAttachments(step.attachments);
      setDirectoryReferences(step.directoryReferences ?? []);
    }
    window.requestAnimationFrame(() => {
      editorRef.current?.focus();
      editorRef.current?.setCursorIndex(step.text.length);
    });
  };

  const handleSessionAgentSelectionChange = useCallback(
    (selection: import('../utils/session-model').AgentModelSelection) => {
      if (activeSession) {
        setSessionAgentSelection(activeSession.id, selection);
      }
    },
    [activeSession?.id, setSessionAgentSelection]
  );

  const agentSelection = useComposerAgentSelection({
    botModelOwner,
    selectionKey: activeSession?.id || targetSessionId || '__composer__',
    provider: activeSession?.provider || null,
    model: activeSession?.model || null,
    claudePermissionMode:
      activeSession?.provider === 'claude' ? activeSession.claudeAccessMode || null : null,
    claudeExecutionMode:
      activeSession?.provider === 'claude' ? activeSession.claudeExecutionMode || null : null,
    codexExecutionMode:
      activeSession?.provider === 'codex' ? activeSession.codexExecutionMode || null : null,
    codexPermissionMode:
      activeSession?.provider === 'codex' ? activeSession.codexPermissionMode || null : null,
    opencodePermissionMode:
      activeSession?.provider === 'opencode' ? activeSession.opencodePermissionMode || null : null,
    bubblePermissionMode:
      activeSession?.provider === 'bubble' ? activeSession.bubblePermissionMode || null : null,
    claudeReasoningEffort:
      activeSession?.provider === 'claude' ? activeSession.claudeReasoningEffort || null : null,
    codexReasoningEffort:
      activeSession?.provider === 'codex' ? activeSession.codexReasoningEffort || null : null,
    codexFastMode:
      activeSession?.provider === 'codex' ? activeSession.codexFastMode ?? null : null,
    grokReasoningEffort:
      activeSession?.provider === 'grok' ? activeSession.grokReasoningEffort || null : null,
    deepseekAgentPreset:
      activeSession?.provider === 'deepseek' ? activeSession.deepseekAgentPreset || null : null,
    onSelectionChange: handleSessionAgentSelectionChange,
  });
  const runtimeProvider = agentSelection.provider;
  const sessionGoal = useSessionGoal(activeSession?.id, supportsGoalUI(runtimeProvider), !activeSession?.isDraft);
  const [goalSubmitting, setGoalSubmitting] = useState(false);
  const selectedModel = agentSelection.model;

  // P3: speculative Claude runner prewarm. The first keystroke for an idle
  // Claude session boots the CLI (spawn + settings + MCP connect + resume
  // replay) while the user is still composing, so the eventual send reuses a
  // live runner instead of paying the cold start in front of the first
  // token. Fired at most once per session per composer mount; the payload
  // mirrors the `session.continue` fields so the main process's reuse check
  // normalizes both identically.
  const prewarmedSessionRef = useRef<string | null>(null);
  // Latest composer config, refreshed every render so the debounced prewarm
  // timer reads current values at fire time (see the effect below).
  const prewarmConfigRef = useRef({
    model: selectedModel,
    claudeAccessMode: agentSelection.claudePermissionMode,
    claudeExecutionMode: agentSelection.claudeExecutionMode,
    claudeReasoningEffort: agentSelection.claudeReasoningEffort,
    grokPermissionMode: agentSelection.kimiPermissionMode,
    grokReasoningEffort: agentSelection.grokReasoningEffort,
  });
  prewarmConfigRef.current = {
    model: selectedModel,
    claudeAccessMode: agentSelection.claudePermissionMode,
    claudeExecutionMode: agentSelection.claudeExecutionMode,
    claudeReasoningEffort: agentSelection.claudeReasoningEffort,
    grokPermissionMode: agentSelection.kimiPermissionMode,
    grokReasoningEffort: agentSelection.grokReasoningEffort,
  };
  const hasComposerActivity = prompt.trim().length > 0;
  useEffect(() => {
    if (!hasComposerActivity || !targetSessionId) return;
    // Grok pays the same shape of cold start (ACP initialize + session/new)
    // in front of a thread's first message.
    if (runtimeProvider !== 'claude' && runtimeProvider !== 'grok') return;
    if (!activeSession || activeSession.isDraft || activeSession.readOnly) return;
    if (activeSession.status === 'running') return;
    if (prewarmedSessionRef.current === targetSessionId) return;
    const timer = window.setTimeout(() => {
      prewarmedSessionRef.current = targetSessionId;
      // Read config from the ref, not the scheduling render's closure — if the
      // user changes model/mode during the 300ms debounce, the prewarm must
      // carry the LATEST values so the eventual send reuses it (or so the
      // main-process divergence guard skips a doomed prewarm) instead of
      // warming a stale-config runner that the send then aborts.
      const cfg = prewarmConfigRef.current;
      sendEvent({
        type: 'runner.prewarm',
        payload: {
          sessionId: targetSessionId,
          provider: runtimeProvider,
          model: cfg.model || undefined,
          ...(runtimeProvider === 'grok'
            ? {
                grokPermissionMode: cfg.grokPermissionMode,
                grokReasoningEffort: cfg.grokReasoningEffort || undefined,
              }
            : {
                claudeAccessMode: cfg.claudeAccessMode,
                claudeExecutionMode: cfg.claudeExecutionMode,
                claudeReasoningEffort: cfg.claudeReasoningEffort || undefined,
              }),
        },
      });
    }, 300);
    return () => window.clearTimeout(timer);
    // Config values are intentionally excluded from deps — they're read from
    // prewarmConfigRef at fire time (above), so a change during the debounce
    // does not need to reschedule.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    hasComposerActivity,
    targetSessionId,
    runtimeProvider,
    activeSession?.isDraft,
    activeSession?.readOnly,
    activeSession?.status,
  ]);

  // Sessions are locked to their agent once a conversation exists — switching
  // goes through an explicit handoff that opens a new session for the target
  // provider, briefed on the work so far.
  const handoffBusyRef = useRef(false);
  const sessionProviderLocked = Boolean(
    activeSession &&
      !activeSession.isDraft &&
      !activeSession.readOnly &&
      activeSession.provider &&
      (activeSession.messages.length > 0 || activeSession.hydrated === false)
  );
  const providerLabel = useCallback(
    (provider: AgentProvider | null | undefined) =>
      PROVIDERS.find((entry) => entry.id === provider)?.label || provider || 'the agent',
    []
  );
  const requestHandoff = useCallback(
    async (target: AgentProvider) => {
      if (!activeSession || handoffBusyRef.current) {
        return;
      }
      // A handoff opens the new agent with a brief Aegis wrote; an agent only
      // a person may drive does not take one.
      if (isHumanDrivenOnlyProvider(target)) {
        toast.error(`${providerLabel(target)} only takes messages you type. Start a new ${providerLabel(target)} task instead.`);
        return;
      }
      const confirmed = await confirmDialog({
        title: `Hand off to ${providerLabel(target)}?`,
        description: `This conversation is locked to ${providerLabel(activeSession.provider)}. Handing off creates a new session for ${providerLabel(target)} that carries the conversation over — your next message will include the context so the new agent can continue the work.`,
        confirmLabel: 'Hand off',
        tone: 'default',
      });
      if (!confirmed || handoffBusyRef.current) {
        return;
      }
      handoffBusyRef.current = true;
      try {
        await handoffSessionToProvider(activeSession.id, target);
      } finally {
        handoffBusyRef.current = false;
      }
    },
    [activeSession, handoffSessionToProvider, providerLabel]
  );
  // Aegis keeps the agent it was set to, like a bot: its composer lists that
  // agent's models only (onlyAgent), and nothing here moves it to another one.
  // Settings → Bots and a failed turn's "Switch Aegis's agent…" do.
  const handleAgentChange = useCallback(
    (nextProvider: AgentProvider) => {
      if (isMainBotConversation) return;
      if (sessionProviderLocked && activeSession?.provider && nextProvider !== activeSession.provider) {
        void requestHandoff(nextProvider);
        return;
      }
      agentSelection.selectAgent(nextProvider);
    },
    [activeSession?.provider, agentSelection, isMainBotConversation, requestHandoff, sessionProviderLocked]
  );
  const handleModelChange = useCallback(
    (option: ComposerModelOption, targetProvider: AgentProvider = runtimeProvider) => {
      if (isMainBotConversation && targetProvider !== runtimeProvider) return;
      if (
        sessionProviderLocked &&
        activeSession?.provider &&
        targetProvider !== activeSession.provider
      ) {
        void requestHandoff(targetProvider);
        return;
      }
      agentSelection.selectModel(option, targetProvider);
    },
    [activeSession?.provider, agentSelection, isMainBotConversation, requestHandoff, runtimeProvider, sessionProviderLocked]
  );
  const handleAgentConfigurationChange = useCallback(
    (change: ComposerAgentConfigurationChange) => {
      if (isMainBotConversation && change.provider !== runtimeProvider) return;
      if (
        sessionProviderLocked &&
        activeSession?.provider &&
        change.provider !== activeSession.provider
      ) {
        void requestHandoff(change.provider);
        return;
      }
      agentSelection.selectAgentConfiguration(change);
    },
    [activeSession?.provider, agentSelection, isMainBotConversation, requestHandoff, runtimeProvider, sessionProviderLocked]
  );
  const selectedModelLabel = agentSelection.selectedModelLabel;
  const modelSetupRequired = Boolean(agentSelection.modelSetup);
  const isClaudeContextVisible = runtimeProvider === 'claude' && activeSession?.provider === 'claude';
  const isCodexContextVisible = runtimeProvider === 'codex' && activeSession?.provider === 'codex';
  const isKimiContextVisible = runtimeProvider === 'kimi' && activeSession?.provider === 'kimi';
  const isOpenCodeContextVisible = runtimeProvider === 'opencode' && activeSession?.provider === 'opencode';
  const isPiContextVisible = runtimeProvider === 'pi' && activeSession?.provider === 'pi';
  const isBubbleContextVisible = runtimeProvider === 'bubble' && activeSession?.provider === 'bubble';
  const isQoderContextVisible = runtimeProvider === 'qoder' && activeSession?.provider === 'qoder';
  const isGrokContextVisible = runtimeProvider === 'grok' && activeSession?.provider === 'grok';
  const isDeepseekContextVisible = runtimeProvider === 'deepseek' && activeSession?.provider === 'deepseek';
  const isDevinContextVisible = runtimeProvider === 'devin' && activeSession?.provider === 'devin';
  const isMimoContextVisible = runtimeProvider === 'mimo' && activeSession?.provider === 'mimo';
  const isMinimaxContextVisible = runtimeProvider === 'minimax' && activeSession?.provider === 'minimax';
  const isAntigravityContextVisible = runtimeProvider === 'antigravity' && activeSession?.provider === 'antigravity';
  const claudeContextModel = isClaudeContextVisible ? selectedModel || activeSession?.model || null : null;
  const openCodeContextModel = isOpenCodeContextVisible ? selectedModel || activeSession?.model || null : null;
  const piContextModel = isPiContextVisible ? selectedModel || activeSession?.model || null : null;
  const bubbleContextModel = isBubbleContextVisible ? selectedModel || activeSession?.model || null : null;
  const qoderContextModel = isQoderContextVisible ? selectedModel || activeSession?.model || null : null;

  const codexContextSnapshot = useMemo(
    () =>
      isCodexContextVisible || isKimiContextVisible || isGrokContextVisible || isDeepseekContextVisible || isDevinContextVisible || isMimoContextVisible || isMinimaxContextVisible || isAntigravityContextVisible
        ? getLatestCodexContextSnapshot(activeSession.messages)
        : null,
    [activeSession?.messages, isCodexContextVisible, isKimiContextVisible, isGrokContextVisible, isDeepseekContextVisible, isDevinContextVisible, isMimoContextVisible, isMinimaxContextVisible, isAntigravityContextVisible]
  );
  const claudeContextSnapshot = useMemo(() => {
    if (!isClaudeContextVisible) {
      return null;
    }
    const latestUsage = activeSession.latestClaudeModelUsage;
    const estimated =
      getLatestClaudeContextSnapshot(activeSession.messages, claudeContextModel) ??
      (latestUsage && isClaudeUsageModelMatch(latestUsage.model, claudeContextModel)
        ? buildClaudeContextSnapshot(
            latestUsage.model,
            latestUsage.usage,
            getLatestClaudeTurnUsage(activeSession.messages, latestUsage.model)
          )
        : null);
    return withClaudeContextUsage(estimated, activeSession.claudeContextUsage, claudeContextModel);
  }, [
    claudeContextModel,
    activeSession?.latestClaudeModelUsage,
    activeSession?.claudeContextUsage,
    activeSession?.messages,
    isClaudeContextVisible,
  ]);
  const openCodeContextSnapshot = useMemo(
    () =>
      isOpenCodeContextVisible
        ? getLatestOpenCodeContextSnapshot(activeSession.messages, openCodeContextModel)
        : null,
    [activeSession?.messages, isOpenCodeContextVisible, openCodeContextModel]
  );
  const piContextSnapshot = useMemo(
    () =>
      isPiContextVisible
        ? getLatestOpenCodeContextSnapshot(activeSession.messages, piContextModel, 'Pi')
        : null,
    [activeSession?.messages, isPiContextVisible, piContextModel]
  );
  const bubbleContextSnapshot = useMemo(
    () =>
      isBubbleContextVisible
        ? getLatestBubbleContextSnapshot(activeSession.messages, bubbleContextModel)
        : null,
    [activeSession?.messages, isBubbleContextVisible, bubbleContextModel]
  );
  const qoderContextSnapshot = useMemo(
    () =>
      isQoderContextVisible
        ? getLatestQoderContextSnapshot(
            activeSession.messages,
            qoderContextModel,
            qoderModelNameAlias(agentSelection.qoderModels, qoderContextModel)
          )
        : null,
    [activeSession?.messages, isQoderContextVisible, qoderContextModel, agentSelection.qoderModels]
  );
  const isRunning = activeSession?.status === 'running';
  // Codex two-phase stop: 'stopping' is a broadcast-only transient while the
  // interrupt awaits confirmation. The stop button is gone (no double-stop);
  // sends stay allowed — the main process holds them until the stop settles.
  const isStopping = activeSession?.status === 'stopping';
  // Effectively running: the provider turn is live OR a background subagent
  // Task from the latest turn is still unresolved after the main result
  // flipped the session to 'completed' (Claude keeps streaming its messages).
  // Shared predicate with ChatPane's turn-card deferral. A stopped ('idle')
  // or errored session is never effectively running — its pending Tasks are
  // dead. Stop still works: the session.stop path hard-aborts the warm
  // runner, killing background tasks and settling status to 'idle'.
  const preferences = useAppPreferences();
  const isEffectivelyRunning = useMemo(
    () => isSessionEffectivelyBusy(activeSession?.status, activeSession?.messages ?? []),
    [activeSession?.status, activeSession?.messages]
  );
  // Keeps what this conversation's composer holds, as it changes and once more
  // when the composer leaves it (another conversation takes the pane, or the
  // pane closes), so it is there when the conversation is back on screen.
  // Declared after the history effect above: by now a browse belongs to this
  // conversation. Runs before the lease below, which takes precedence.
  useEffect(() => {
    if (!draftOwner) return;
    sentRef.current = false;
    // While a sent message is recalled, the draft is the one set aside for it.
    const browse = historyNavRef.current;
    const unsent: DraftComposerContent = browse.index !== null
      ? { prompt: browse.draft ?? '', attachments: browse.draftAttachments ?? [], directoryReferences: browse.draftDirectories ?? [] }
      : { prompt, attachments, directoryReferences };
    const keep = () => {
      // A start in progress (or failed) holds its own text; a sent, closed or deleted conversation keeps nothing.
      if (sentRef.current || startLeaseFor(draftOwner) || !useAppStore.getState().sessions[draftOwner]) {
        clearDraftComposer(draftOwner);
        return;
      }
      saveDraftComposer(draftOwner, unsent);
    };
    keep();
    return keep;
  }, [draftOwner, prompt, attachments, directoryReferences]);
  // A message of this conversation that went out from a composer no longer on
  // it (the pane had moved on mid-send): if this one still shows that message, it empties.
  useEffect(() => {
    if (!draftOwner) return;
    return watchSentDraftComposer(draftOwner, (sent) => {
      if (sameDraftComposer(unsentRef.current, sent)) resetComposer();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftOwner]);
  // A draft's first message stays in the composer, locked, until its
  // conversation exists; a failed start just unlocks it.
  const draftStartLocked = useStartLease(activeSession?.isDraft ? activeSession.id : null, {
    show: (sent) => {
      setPrompt(sent.prompt);
      setCursorIndex(sent.prompt.length);
      setAttachments(sent.attachments);
      setDirectoryReferences(sent.directoryReferences ?? []);
      if (sent.goal) sessionGoal.setDraft(true);
    },
    onCreated: () => {
      resetComposer();
    },
  });
  const isBusy = isEffectivelyRunning || isStopping || pendingStart || draftStartLocked || approvalPending;
  // A permission picker stays usable while the agent runs (a live Claude
  // turn switches at once; the others take the mode with the next send), but
  // not while a draft's first message is starting: that start carries the
  // mode it was sent with, and the row it changes is the draft, which the new
  // session replaces, so a pick then would show a mode the session never got.
  const startLocked = pendingStart || draftStartLocked;
  // Codex app-server supports turn/steer: a message sent while a turn is
  // streaming is injected into that turn instead of waiting for it to finish,
  // so the composer stays live for codex sessions while they run.
  // All providers can queue locally; steering requires a runtime that can
  // inject into a running turn.
  // Steer lock (docs/delegate-mcp-plan.md): while a delegated agent works in
  // this session's directory, mid-turn sends are refused so the "lead blocked
  // on the delegate call = single writer" invariant holds. The main process
  // enforces the same rule in handleSessionContinue; this keeps the UX honest.
  const delegationPending = useMemo(
    () => latestTurnHasPendingDelegation(activeSession?.messages ?? []),
    [activeSession?.messages]
  );
  // A session on another Mac: its agent, model and files are over there.
  const remoteTarget = useRemoteTarget(activeSession?.cwd);
  const remoteSelection = useRemoteSelection(
    activeSession?.id ?? '',
    remoteTarget?.catalog ?? [],
    activeSession?.isDraft ? undefined : activeSession?.provider,
    activeSession?.remoteSettings,
  );
  const remoteDevice = activeSession?.device;
  const hideLocalControls = !!remoteDevice || !!remoteTarget;
  const remoteOffline = !!remoteDevice && !remoteDevice.online && !remoteDevice.reconnecting;
  const canSteerWhileRunning =
    (runtimeProvider === 'codex' ||
      (runtimeProvider === 'kimi' && activeSession?.kimiRuntime !== 'legacy') ||
      // DeepSeek: mid-turn sends splice into the runtime's inbox and are
      // consumed before the activity settles (adapter steer path).
      runtimeProvider === 'deepseek' ||
      // Devin folds a session/prompt sent mid-turn into the running turn.
      runtimeProvider === 'devin' ||
      // MiniMax Code takes a text steer (mcode/session/steer) into the running turn.
      runtimeProvider === 'minimax' ||
      // Claude folds a streaming-input prompt into the running turn between
      // tool rounds; the turn's result lists it in user_message_uuids.
      runtimeProvider === 'claude' ||
      // Bubble takes a text steer (sdk.steer) at the running turn's next model
      // call; a message with images runs as the next turn of the same run.
      runtimeProvider === 'bubble') &&
    isRunning &&
    !approvalPending &&
    !delegationPending &&
    !modelSetupRequired;
  const canQueueWhileRunning = isRunning && !approvalPending && !delegationPending && !modelSetupRequired;
  const importBlocked = remoteOffline || startLocked || isStopping || approvalPending || (isEffectivelyRunning && !canQueueWhileRunning);
  const attachmentImport = useAttachmentImport(targetSessionId, importBlocked, (created) => {
    setAttachments((previous) => {
      const paths = new Set(previous.map(attachment => attachment.path));
      return [...previous, ...created.filter(attachment => {
        if (paths.has(attachment.path)) return false;
        paths.add(attachment.path);
        return true;
      })];
    });
  }, hideLocalControls, setDirectoryReferences);
  const queuedMessages = useComposerQueueStore((state) =>
    selectQueuedMessages(state, targetSessionId)
  );

  const capabilityMenu = useComposerCapabilityMenu({
    enabled: Boolean(activeSession),
    enableSkills: true,
    provider: runtimeProvider,
    prompt,
    cursorIndex,
    projectPath: activeSession?.cwd,
    sessionMessages: activeSession?.messages || [],
    setPrompt,
    setCursorIndex,
    onCommandSelect: (command, nextPrompt) => {
      if (command.name === 'goal' && supportsGoalUI(agentSelection.provider)) {
        if (agentSelection.provider === 'claude') agentSelection.setClaudeExecutionMode('execute');
        else if (agentSelection.provider === 'codex') agentSelection.setCodexExecutionMode('execute');
        sessionGoal.setDraft(true);
        const next = removeSelectedSlashCommandPrompt(nextPrompt, command.name);
        setPrompt(next.prompt);
        setCursorIndex(next.cursorIndex);
        return true;
      }

      if (command.name !== 'plan' || !activeSession) {
        return false;
      }

      sessionGoal.setDraft(false);
      if (runtimeProvider === 'claude') {
        agentSelection.setClaudeExecutionMode('plan');
        setSessionClaudeMode(activeSession.id, agentSelection.claudePermissionMode, 'plan');
      } else if (runtimeProvider === 'codex') {
        agentSelection.setCodexExecutionMode('plan');
        setSessionCodexExecutionMode(activeSession.id, 'plan');
      } else if (runtimeProvider === 'bubble') {
        agentSelection.setBubbleExecutionMode('plan');
        setSessionBubblePermissionMode(activeSession.id, 'plan');
      } else {
        return false;
      }
      const next = removeSelectedSlashCommandPrompt(nextPrompt, command.name);
      setPrompt(next.prompt);
      setCursorIndex(next.cursorIndex);
      return true;
    },
  });

  const projectFileMentions = useProjectFileMentions({
    allowAgents: !hideLocalControls,
    cwd: activeSession?.cwd,
    prompt,
    cursorIndex,
  });
  const taskMentions = useTaskMentions({
    prompt,
    cursorIndex,
    currentSessionId: activeSession?.id,
    // One menu has the input at a time: a file or command token keeps it. And
    // not for a task on another Mac, which could not read a task from this one.
    enabled: supportsSessionReferences(runtimeProvider) && !hideLocalControls && !projectFileMentions.hasMentionQuery && !capabilityMenu.hasSlashQuery,
    onInsert: (next) => {
      setPrompt(next.prompt);
      setCursorIndex(next.cursorIndex);
      window.requestAnimationFrame(() => {
        editorRef.current?.focus();
        editorRef.current?.setCursorIndex(next.cursorIndex);
      });
    },
  });


  const resetComposer = useCallback(() => {
    sentRef.current = true;
    if (goalTargetRef.current) clearDraftComposer(goalTargetRef.current);
    setPrompt('');
    setCursorIndex(0);
    setAttachments([]);
    setDirectoryReferences([]);
    const id = goalTargetRef.current;
    if (id) useImageStudioStore.getState().patch(id, { selected: [], comments: {}, feedback: undefined });
    window.requestAnimationFrame(() => {
      editorRef.current?.focus();
      editorRef.current?.setCursorIndex(0);
    });
  }, []);

  // A send that waited on something may finish after the pane moved on to
  // another conversation. The composer empties only if it is still the sending
  // conversation's; otherwise just the copy kept for that conversation goes,
  // and what is on screen (another conversation's draft) is left alone.
  const settleSent = useCallback((sentFrom: string | null | undefined, sent: DraftComposerContent) => {
    if (!sentFrom || (mountedRef.current && goalTargetRef.current === sentFrom)) resetComposer();
    else draftComposerSent(sentFrom, sent);
  }, [resetComposer]);

  const applyStarterSuggestion = useCallback((text: string) => {
    if (isBusy || prompt.trim() || hasAttachments || reviewComments.length > 0 || designSelection || sessionGoal.drafting) return;
    setPrompt(text);
    setCursorIndex(text.length);
    window.requestAnimationFrame(() => {
      editorRef.current?.focus();
      editorRef.current?.setCursorIndex(text.length);
    });
  }, [isBusy, prompt, hasAttachments, reviewComments.length, designSelection, sessionGoal.drafting]);

  const openModelSetup = useCallback(() => {
    const setup = agentSelection.modelSetup;
    if (!setup) {
      return;
    }
    setActiveSettingsTab(setup.settingsTab);
    setShowSettings(true);
  }, [agentSelection.modelSetup, setActiveSettingsTab, setShowSettings]);

  useEffect(() => {
    if (!pendingChatInjection) {
      return;
    }
    if (pendingChatInjection.sessionId && pendingChatInjection.sessionId !== targetSessionId) {
      return;
    }
    const injection = pendingChatInjection;
    if (injection.submit) {
      // A conversation two composers show is sent to once.
      if (injection.text?.trim() && !submittedInjections.has(injection.nonce)) {
        submittedInjections.add(injection.nonce);
        if (injection.startDraft && startInjectedDraftRef.current(injection.text)) {
          consumeChatInjection(injection.nonce);
          return;
        }
        submitInjectedPromptRef.current(injection.text, {
          effectivePrompt: injection.effectivePrompt,
          attachments: injection.attachments,
          design: injection.design,
        });
      }
      consumeChatInjection(injection.nonce);
      return;
    }
    if (injection.text) {
      setPrompt((current) => {
        if (injection.mode === 'replace' || !current.trim()) {
          return injection.text ?? '';
        }
        return `${current.trimEnd()}\n\n${injection.text}`;
      });
    }
    if (injection.attachments && injection.attachments.length > 0) {
      setAttachments((prev) => {
        const existing = new Set(prev.map((item) => item.id));
        const additions = (injection.attachments ?? []).filter((a) => !existing.has(a.id));
        return [...prev, ...additions];
      });
    }
    window.requestAnimationFrame(() => editorRef.current?.focus());
    consumeChatInjection(injection.nonce);
  }, [consumeChatInjection, pendingChatInjection, targetSessionId]);

  // After a conversation rewind, the rewound-away prompt is offered back to
  // the composer (matching Claude Code's /rewind behavior). Never clobber
  // text the user has already typed.
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ sessionId?: string; text?: string }>).detail;
      if (!detail?.text || detail.sessionId !== targetSessionId) return;
      setPrompt((current) => (current.trim() ? current : detail.text!));
      setCursorIndex(detail.text.length);
      window.requestAnimationFrame(() => editorRef.current?.focus());
    };
    window.addEventListener('aegis-composer-set-prompt', handler);
    return () => window.removeEventListener('aegis-composer-set-prompt', handler);
  }, [targetSessionId]);

  const buildDispatchPrompt = async (): Promise<string | null> => {
    const selectedSkillPrompt =
      capabilityMenu.selectedSkill && runtimeProvider === 'codex'
        ? capabilityMenu.selectedSkillRemainder.trim()
        : prompt.trim();

    const selectedImages = attachments.filter(item => item.id.startsWith('image-studio:'));
    const referenceImages = attachments.filter(item => item.kind === 'image');
    const imagePrompt = selectedImages.length && supportsImageStudio(runtimeProvider)
      ? imageEditEffectivePrompt(runtimeProvider as 'codex' | 'grok', imageCommentPrompt(
          referenceImages.map(item => item.id.startsWith('image-studio:') ? item.id.slice('image-studio:'.length) : item.path), imageStudio.comments, selectedSkillPrompt),
          referenceImages.map(item => item.path))
      : selectedSkillPrompt;
    return buildPromptWithProjectFileMentions({
      cwd: activeSession?.cwd || null,
      prompt: imagePrompt,
      ignoredMentionPaths: [],
    });
  };

  const handleSend = async (invertFollowUp = false) => {
    if (remoteOffline) return;
    if (hideLocalControls && directoryReferences.length) { toast.error(REMOTE_DIRECTORY_ERROR); return; }
    // What goes out, and from which conversation: both fixed before any await.
    const sent: DraftComposerContent = { prompt, attachments, directoryReferences };
    const sentFrom = targetSessionId;
    const goalInput = parseGoalInput(prompt, sessionGoal.drafting);
    const isGoal = supportsGoalUI(agentSelection.provider) && goalInput.isGoal;
    if (isGoal && (agentSelection.provider === 'claude' || agentSelection.provider === 'kimi') && isClaudeGoalClearObjective(goalInput.objective) && !hasAttachments) {
      if (goalSubmitting) return;
      setGoalSubmitting(true);
      try {
        if (activeSession && !activeSession.isDraft) await sessionGoal.change({ type: 'clear' });
        sessionGoal.setDraft(false);
        settleSent(sentFrom, sent);
      } catch (error) { toast.error(error instanceof Error ? error.message : 'Failed to clear goal'); }
      finally { setGoalSubmitting(false); }
      return;
    }
    if (isGoal && !goalInput.objective && !hasAttachments) {
      sessionGoal.setDraft(true);
      if (agentSelection.provider === 'claude') agentSelection.setClaudeExecutionMode('execute');
      else if (agentSelection.provider === 'codex') agentSelection.setCodexExecutionMode('execute');
      setPrompt(''); setCursorIndex(0);
      window.requestAnimationFrame(() => editorRef.current?.focus());
      return;
    }

    if (attachmentImport.pending.current > 0 || imageAttachmentsLoading) return;
    if (!prompt.trim() && !hasAttachments && reviewComments.length === 0) return;
    if (runtimeProvider === 'deepseek') {
      const imageError = deepseekImageInputError(attachments, agentSelection.model, agentSelection.deepseekModelConfig);
      if (imageError) { toast.error(imageError); return; }
    }
    // A reference made before the task's project moved to another Mac.
    const remoteReferenceError = hideLocalControls ? localReferenceError(prompt, useAppStore.getState().sessions) : null;
    if (remoteReferenceError) { toast.error(remoteReferenceError); return; }
    const referenceError = getSessionReferenceCapabilityError(prompt, runtimeProvider, activeSession?.id);
    if (referenceError) { toast.error(referenceError); return; }
    if (agentSelection.modelSetup) {
      toast.error(agentSelection.modelSetup.title);
      openModelSetup();
      return;
    }
    if (!activeSession) {
      setShowNewSession(true);
      return;
    }

    const trimmedImagine = prompt.trim();
    if (
      runtimeProvider === 'grok' &&
      !hasAttachments &&
      /^\/imagine(?:-video)?$/i.test(trimmedImagine)
    ) {
      toast.error(
        trimmedImagine.toLowerCase() === '/imagine-video'
          ? 'Add a description after /imagine-video.'
          : 'Add a description after /imagine.'
      );
      return;
    }

    // `/rewind` is a local UI command (checkpoint restore), not a prompt for
    // the model: open the rewind dialog instead of dispatching a turn.
    if (
      (runtimeProvider === 'claude' || runtimeProvider === 'bubble') &&
      prompt.trim().toLowerCase() === '/rewind' &&
      !hasAttachments &&
      activeSession.id
    ) {
      setPrompt('');
      setCursorIndex(0);
      window.dispatchEvent(
        new CustomEvent('aegis-rewind-open', { detail: { sessionId: activeSession.id } })
      );
      return;
    }

    // A draft's first message: take its lease before any await, so a second
    // Send cannot start another conversation while this one is prepared.
    const draftStartId = activeSession.isDraft
      ? acquireStart(
          activeSession.id,
          { prompt, attachments, directoryReferences, goal: sessionGoal.drafting },
          // Goal mode is kept outside the composer: end it on success even if it is gone.
          { onSucceeded: () => sessionGoal.setDraft(false) },
        )
      : null;
    if (activeSession.isDraft && !draftStartId) return;
    try {
      const displayPrompt = isGoal ? goalInput.objective : prompt.trim();
      const normalizedPrompt = await buildDispatchPrompt();
      if (normalizedPrompt === null) {
        return;
      }
      const outgoingPrompt = displayPrompt;
      // Side chats (Codex parity): the FIRST send carries the side-conversation
      // preamble on the effective prompt so the fork doesn't continue the
      // parent thread's task; the displayed prompt stays exactly what the user
      // typed. Subsequent sends are plain.
      const sideChatEntry = activeSession
        ? useAppStore.getState().sideChats[activeSession.id]
        : undefined;
      if (sideChatEntry?.constraintPending) {
        useAppStore.getState().noteSideChatUserTurn(activeSession.id);
      }
      const outgoingEffectivePrompt = sideChatEntry?.constraintPending
        ? buildSideChatEffectivePrompt(normalizedPrompt)
        : normalizedPrompt;
      const outgoingAttachments = attachments;
      // The canvas chip goes with this message: what the user saw is what the agent gets.
      const outgoingDesignSelection = useDesignStore.getState().selections[activeSession.id];
      const imageEdit = attachments.some(item => item.id.startsWith('image-studio:')) && supportsImageStudio(runtimeProvider);
      const codexReferences = runtimeProvider === 'codex'
        ? capabilityMenu.selectedSkill ? buildCodexReferencePayload(capabilityMenu.selectedSkill)
          : imageEdit ? await resolveImageStudioReferences(activeSession.cwd) : {}
        : {};
      if (isGoal && !activeSession.isDraft) {
        if (goalSubmitting) return;
        // Kimi's typed `/goal pause|resume` is a control: nothing is replaced.
        const kimiControl = agentSelection.provider === 'kimi' && kimiGoalControlWord(goalInput.objective) !== null;
        if (!kimiControl && sessionGoal.goal && sessionGoal.goal.status !== 'complete' && !(await confirmDialog({
          title: 'Replace current goal?',
          description: `This will keep the chat but replace the saved goal with your current composer text.\n\n${displayPrompt}`,
          confirmLabel: 'Replace goal', cancelLabel: 'Cancel', tone: 'default',
        }))) return;
        setGoalSubmitting(true);
        try {
          await sessionGoal.change({ type: 'set', status: 'active', objective: buildGoalObjective(parseGoalInput(normalizedPrompt, true).objective, outgoingAttachments) }, {
            appendTranscript: true,
            directoryReferences: directoryReferences.length ? directoryReferences : undefined,
            claudeAccessMode: agentSelection.claudePermissionMode, claudeReasoningEffort: agentSelection.claudeReasoningEffort || undefined,
            model: selectedModel || undefined, codexPermissionMode: agentSelection.codexPermissionMode,
            codexReasoningEffort: agentSelection.codexReasoningEffort || undefined, codexFastMode: agentSelection.codexFastMode,
            ...(agentSelection.provider === 'kimi' ? { kimiPermissionMode: agentSelection.kimiPermissionMode } : {}),
          });
          if (agentSelection.provider === 'claude') {
            agentSelection.setClaudeExecutionMode('execute');
            setSessionClaudeMode(activeSession.id, agentSelection.claudePermissionMode, 'execute');
          } else if (agentSelection.provider === 'codex') {
            agentSelection.setCodexExecutionMode('execute');
            setSessionCodexExecutionMode(activeSession.id, 'execute');
          }
          sessionGoal.setDraft(false);
          settleSent(activeSession.id, sent);
        } catch (error) { toast.error(error instanceof Error ? error.message : 'Failed to set goal'); }
        finally { setGoalSubmitting(false); }
        return;
      }
      if (activeSession.isDraft) {
        // No project: the main process makes the chat a folder of its own.
        const startsChat = !activeSession.cwd?.trim();
        const startId = draftStartId!;
        markStartSent(startId);
        setPendingStart(true);
        useAppStore.setState({ pendingDraftSessionId: activeSession.id });
        const projectKey = (activeSession.cwd || '').trim() || '__no_project__';
        const channelId =
          activeSession.channelId ||
          activeChannelByProject[projectKey] ||
          DEFAULT_WORKSPACE_CHANNEL_ID;
        sendEvent({
          type: 'session.start',
          payload: {
            startId,
            draftSessionId: activeSession.id,
            title: activeSession.title || 'New Chat',
            skipTitleGeneration: activeSession.draftTitleEdited || undefined,
            codexGoal: isGoal && agentSelection.provider === 'codex' ? { type: 'set', status: 'active', objective: buildGoalObjective(parseGoalInput(normalizedPrompt, true).objective, outgoingAttachments, directoryReferences) } : undefined,
            prompt: isGoal ? (runtimeProvider === 'claude' ? `/goal ${buildGoalObjective(parseGoalInput(normalizedPrompt, true).objective, outgoingAttachments)}` : `/goal ${outgoingPrompt}`) : outgoingPrompt,
            effectivePrompt: outgoingEffectivePrompt,
            cwd: activeSession.cwd || undefined,
            chat: startsChat || undefined,
            projectCwd: startsChat ? null : activeSession.projectCwd ?? activeSession.cwd ?? null,
            envMode: activeSession.envMode ?? 'local',
            worktreePath: activeSession.worktreePath ?? null,
            associatedWorktreePath: activeSession.associatedWorktreePath ?? null,
            associatedWorktreeBranch: activeSession.associatedWorktreeBranch ?? null,
            associatedWorktreeRef: activeSession.associatedWorktreeRef ?? null,
            scope: 'project',
            channelId,
            createIsolatedWorkspace:
              (!startsChat && draftStartMode[activeSession.id] === 'worktree') || undefined,
            attachments: outgoingAttachments.length > 0 ? outgoingAttachments : undefined,
            directoryReferences: directoryReferences.length ? directoryReferences : undefined,
            ...(outgoingDesignSelection ? { designSelection: outgoingDesignSelection } : {}),
            provider: (remoteTarget && remoteSelection.provider) || runtimeProvider,
            ...(remoteTarget ? { remoteSettings: remoteSelection.settings } : {}),
            model: selectedModel || undefined,
            claudeAccessMode:
              runtimeProvider === 'claude'
                ? agentSelection.claudePermissionMode
                : undefined,
            claudeExecutionMode:
              runtimeProvider === 'claude'
                ? (isGoal ? 'execute' : agentSelection.claudeExecutionMode)
                : undefined,
            claudeReasoningEffort:
              runtimeProvider === 'claude'
                ? agentSelection.claudeReasoningEffort || undefined
                : undefined,
            ...codexReferences,
            codexExecutionMode:
              runtimeProvider === 'codex' ? (isGoal ? 'execute' : agentSelection.codexExecutionMode) : undefined,
            codexPermissionMode:
              runtimeProvider === 'codex'
                ? agentSelection.codexPermissionMode
                : undefined,
            codexReasoningEffort:
              runtimeProvider === 'codex'
                ? agentSelection.codexReasoningEffort || undefined
                : undefined,
            codexFastMode:
              runtimeProvider === 'codex' ? agentSelection.codexFastMode : undefined,
            kimiPermissionMode:
              runtimeProvider === 'kimi' || runtimeProvider === 'grok'
                ? agentSelection.kimiPermissionMode
                : undefined,
            kimiThinking:
              runtimeProvider === 'kimi' ? agentSelection.kimiThinkingToSend : undefined,
            grokPermissionMode:
              runtimeProvider === 'grok'
                ? agentSelection.kimiPermissionMode
                : undefined,
            grokReasoningEffort:
              runtimeProvider === 'grok'
                ? agentSelection.grokReasoningEffort || undefined
                : undefined,
            opencodePermissionMode:
              runtimeProvider === 'opencode'
                ? agentSelection.opencodePermissionMode
                : undefined,
            qoderPermissionMode:
              runtimeProvider === 'qoder'
                ? agentSelection.qoderPermissionMode
                : undefined,
            deepseekPermissionMode:
              runtimeProvider === 'deepseek'
                ? agentSelection.deepseekPermissionMode
                : undefined,
            deepseekAgentPreset:
              runtimeProvider === 'deepseek'
                ? agentSelection.deepseekAgentPreset
                : undefined,
            deepseekReasoningEffort:
              runtimeProvider === 'deepseek'
                ? agentSelection.deepseekReasoningEffort
                : undefined,
            devinPermissionMode:
              runtimeProvider === 'devin'
                ? agentSelection.devinPermissionMode
                : undefined,
            devinThoughtLevel:
              runtimeProvider === 'devin'
                ? agentSelection.devinThoughtLevel || undefined
                : undefined,
            mimoPermissionMode:
              runtimeProvider === 'mimo'
                ? agentSelection.mimoPermissionMode
                : undefined,
            mimoReasoningEffort:
              runtimeProvider === 'mimo'
                ? agentSelection.mimoReasoningEffort || undefined
                : undefined,
            minimaxPermissionMode:
              runtimeProvider === 'minimax'
                ? agentSelection.minimaxPermissionMode
                : undefined,
            minimaxThinkingEffort:
              runtimeProvider === 'minimax'
                ? agentSelection.minimaxThinkingEffort || undefined
                : undefined,
            antigravityPermissionMode:
              runtimeProvider === 'antigravity'
                ? agentSelection.antigravityPermissionMode
                : undefined,
            antigravityThoughtLevel:
              runtimeProvider === 'antigravity'
                ? agentSelection.antigravityThoughtLevel || undefined
                : undefined,
            bubblePermissionMode:
              runtimeProvider === 'bubble'
                ? agentSelection.bubbleExecutionMode === 'plan'
                  ? 'plan'
                  : agentSelection.bubblePermissionMode
                : undefined,
            bubblePlanExitMode: runtimeProvider === 'bubble'
              ? agentSelection.bubblePermissionMode === 'bypassPermissions' ? 'bypassPermissions' : 'default'
              : undefined,
            bubbleThinkingLevel:
              runtimeProvider === 'bubble'
                ? agentSelection.bubbleThinkingLevel || undefined
                : undefined,
            teamMode: 'solo',
            teamId: null,
          },
        });
        // The text stays, locked, until the conversation exists (useStartLease).
        return;
      }

      // Comments on diff lines go with this message: as text the agent reads,
      // and as data for the pills above the bubble.
      const outgoingReviewComments = getReviewComments(activeSession.id);

      // Queue locally for all providers, or steer when the runtime supports it.
      // Queued messages auto-send after successful completion.
      const shouldSteer = !imageEdit && canSteerWhileRunning && ((preferences.followUpBehavior === 'steer') !== invertFollowUp);
      if (canQueueWhileRunning && !shouldSteer) {
        useComposerQueueStore.getState().enqueue(activeSession.id, {
          id: crypto.randomUUID(),
          displayPrompt: outgoingPrompt,
          effectivePrompt: withReviewComments(outgoingEffectivePrompt, outgoingReviewComments),
          attachments: outgoingAttachments,
          directoryReferences,
          references: codexReferences,
          exclusive: imageEdit,
          ...(outgoingDesignSelection ? { designSelection: outgoingDesignSelection } : {}),
          ...(outgoingReviewComments.length ? { reviewComments: outgoingReviewComments } : {}),
        });
        useReviewCommentStore.getState().clear(activeSession.id);
        settleSent(activeSession.id, sent);
        return;
      }

      sendContinueEvent(activeSession.id, {
        displayPrompt: outgoingPrompt,
        effectivePrompt: withReviewComments(outgoingEffectivePrompt, outgoingReviewComments),
        attachments: outgoingAttachments,
        directoryReferences,
        references: codexReferences,
        ...(outgoingDesignSelection ? { designSelection: outgoingDesignSelection } : {}),
        ...(outgoingReviewComments.length ? { reviewComments: outgoingReviewComments } : {}),
      });
      useReviewCommentStore.getState().clear(activeSession.id);
      settleSent(activeSession.id, sent);
    } finally {
      if (draftStartId) releaseUnsentStart(draftStartId);
    }
  };

  // One payload builder for all three continue paths: direct send, chip
  // "Steer" (mid-turn injection), and the queue auto-flush on turn end.
  const sendContinueEvent = (
    sessionId: string,
    outgoing: {
      displayPrompt: string;
      effectivePrompt: string;
      attachments: Attachment[];
      directoryReferences?: DirectoryReference[];
      references: CodexReferencePayload;
      design?: DesignPromptRef;
      designSelection?: DesignSelectionRef;
      reviewComments?: ReviewComment[];
    }
  ) => {
    sendEvent({
      type: 'session.continue',
      payload: {
        sessionId,
        prompt: outgoing.displayPrompt,
        effectivePrompt: outgoing.effectivePrompt,
        ...(outgoing.design ? { design: outgoing.design } : {}),
        ...(outgoing.designSelection ? { designSelection: outgoing.designSelection } : {}),
        ...(outgoing.reviewComments?.length ? { reviewComments: outgoing.reviewComments } : {}),
        attachments: outgoing.attachments.length > 0 ? outgoing.attachments : undefined,
        directoryReferences: outgoing.directoryReferences?.length ? outgoing.directoryReferences : undefined,
        ...(remoteTarget ? { remoteSettings: remoteSelection.settings } : {}),
        provider: runtimeProvider,
        ...agentSelection.continueSelection,
        claudeAccessMode:
          runtimeProvider === 'claude'
            ? agentSelection.claudePermissionMode
            : undefined,
        claudeExecutionMode:
          runtimeProvider === 'claude'
            ? agentSelection.claudeExecutionMode
            : undefined,
        claudeReasoningEffort:
          runtimeProvider === 'claude'
            ? agentSelection.claudeReasoningEffort || undefined
            : undefined,
        ...outgoing.references,
        codexExecutionMode:
          runtimeProvider === 'codex' ? agentSelection.codexExecutionMode : undefined,
        codexPermissionMode:
          runtimeProvider === 'codex'
            ? agentSelection.codexPermissionMode
            : undefined,
        kimiPermissionMode:
          runtimeProvider === 'kimi' || runtimeProvider === 'grok'
            ? agentSelection.kimiPermissionMode
            : undefined,
        kimiThinking:
          runtimeProvider === 'kimi' ? agentSelection.kimiThinkingToSend : undefined,
        grokPermissionMode:
          runtimeProvider === 'grok'
            ? agentSelection.kimiPermissionMode
            : undefined,
        grokReasoningEffort:
          runtimeProvider === 'grok'
            ? agentSelection.grokReasoningEffort || undefined
            : undefined,
        opencodePermissionMode:
          runtimeProvider === 'opencode'
            ? agentSelection.opencodePermissionMode
            : undefined,
        qoderPermissionMode:
          runtimeProvider === 'qoder'
            ? agentSelection.qoderPermissionMode
            : undefined,
        deepseekPermissionMode:
          runtimeProvider === 'deepseek'
            ? agentSelection.deepseekPermissionMode
            : undefined,
        deepseekReasoningEffort:
          runtimeProvider === 'deepseek'
            ? agentSelection.deepseekReasoningEffort
            : undefined,
        devinPermissionMode:
          runtimeProvider === 'devin'
            ? agentSelection.devinPermissionMode
            : undefined,
        devinThoughtLevel:
          runtimeProvider === 'devin'
            ? agentSelection.devinThoughtLevel || undefined
            : undefined,
        mimoPermissionMode:
          runtimeProvider === 'mimo'
            ? agentSelection.mimoPermissionMode
            : undefined,
        mimoReasoningEffort:
          runtimeProvider === 'mimo'
            ? agentSelection.mimoReasoningEffort || undefined
            : undefined,
        minimaxPermissionMode:
          runtimeProvider === 'minimax'
            ? agentSelection.minimaxPermissionMode
            : undefined,
        minimaxThinkingEffort:
          runtimeProvider === 'minimax'
            ? agentSelection.minimaxThinkingEffort || undefined
            : undefined,
        antigravityPermissionMode:
          runtimeProvider === 'antigravity'
            ? agentSelection.antigravityPermissionMode
            : undefined,
        antigravityThoughtLevel:
          runtimeProvider === 'antigravity'
            ? agentSelection.antigravityThoughtLevel || undefined
            : undefined,
        bubblePermissionMode:
          runtimeProvider === 'bubble'
            ? agentSelection.bubbleExecutionMode === 'plan'
              ? 'plan'
              : agentSelection.bubblePermissionMode
            : undefined,
        bubblePlanExitMode: runtimeProvider === 'bubble'
          ? agentSelection.bubblePermissionMode === 'bypassPermissions' ? 'bypassPermissions' : 'default'
          : undefined,
        bubbleThinkingLevel:
          runtimeProvider === 'bubble'
            ? agentSelection.bubbleThinkingLevel || undefined
            : undefined,
        teamMode: 'solo',
        teamId: null,
      },
    });
  };

  // A message a chat widget or a design comment sends: the same send path and
  // settings as typing it, queued while the agent works, and the user's draft
  // left alone.
  submitInjectedPromptRef.current = (text: string, extras?: InjectedPromptExtras) => {
    if (!activeSession || activeSession.isDraft || activeSession.readOnly) return;
    if (agentSelection.modelSetup) {
      toast.error(agentSelection.modelSetup.title);
      openModelSetup();
      return;
    }
    const outgoing = {
      displayPrompt: text,
      effectivePrompt: extras?.effectivePrompt || text,
      attachments: extras?.attachments ?? [],
      references: {},
      ...(extras?.design ? { design: extras.design } : {}),
    };
    const sessionId = activeSession.id;
    if (isRunning) {
      if (!canQueueWhileRunning) {
        toast.error('The agent is waiting for you. Answer it first, then try again.');
        return;
      }
      // A design comment keeps its thread link: it goes as its own turn.
      useComposerQueueStore.getState().enqueue(sessionId, {
        id: crypto.randomUUID(),
        ...outgoing,
        ...(outgoing.design ? { exclusive: true, dispatch: () => sendContinueEvent(sessionId, outgoing) } : {}),
      });
      return;
    }
    sendContinueEvent(sessionId, outgoing);
  };

  // A first message sent from elsewhere (a comment on a page handed to the
  // agent) goes the way a typed one does, so the conversation starts with the
  // agent, model and permissions picked here. What was typed here is set
  // aside for whoever shows this composer to offer back.
  startInjectedDraftRef.current = (text: string) => {
    if (!activeSession?.isDraft) return false;
    if (prompt.trim()) {
      window.dispatchEvent(new CustomEvent('aegis-composer-set-aside', { detail: { sessionId: activeSession.id, text: prompt } }));
    }
    injectedDraftRef.current = text;
    setPrompt(text);
    setCursorIndex(text.length);
    return true;
  };
  useEffect(() => {
    if (injectedDraftRef.current === null || injectedDraftRef.current !== prompt) return;
    injectedDraftRef.current = null;
    void handleSend();
    // Sent once the composer holds the message: handleSend reads what it holds.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prompt]);

  // Chip action: inject a queued message into the still-running turn.
  const steerQueuedMessage = (itemId: string) => {
    if (!targetSessionId) return;
    const queue = useComposerQueueStore.getState();
    const queued = queue.queues[targetSessionId]?.find(item => item.id === itemId);
    if (queued?.needsEdit) {
      if (prompt || hasAttachments || reviewComments.length || attachmentImport.pending.current) {
        toast.error('Clear the composer before restoring this message.');
        return;
      }
      queue.takeOne(targetSessionId, itemId);
      setPrompt(queued.displayPrompt);
      setCursorIndex(queued.displayPrompt.length);
      setAttachments(queued.attachments);
      setDirectoryReferences(queued.directoryReferences ?? []);
      for (const comment of queued.reviewComments ?? []) useReviewCommentStore.getState().add(targetSessionId, comment);
      editorRef.current?.focus();
      return;
    }
    if (approvalPending || (isRunning && !canSteerWhileRunning)) return;
    if (queued?.exclusive && isRunning) return;
    const item = queue.takeOne(targetSessionId, itemId);
    if (!item) return;
    if (item.dispatch) { item.dispatch(); return; }
    sendContinueEvent(targetSessionId, item);
  };

  const removeQueuedMessage = (itemId: string) => {
    if (!targetSessionId) return;
    useComposerQueueStore.getState().remove(targetSessionId, itemId);
  };

  useComposerQueueOwner(targetSessionId, botModelOwner, runtimeProvider, agentSelection.continueSelection);

  // Auto-flush: when the running turn finishes normally, queued messages are
  // sent as the next turn (in queue order, combined into one dispatch). An
  // error outcome keeps them queued so they aren't fired into a broken session.
  // Tracked per session — a pane switch from a running session to a completed
  // one must not read as a "turn just finished" transition.
  const prevStatusRef = useRef<{ sessionId: string | null; status: string | undefined }>({
    sessionId: targetSessionId ?? null,
    status: activeSession?.status,
  });
  useEffect(() => {
    const prev = prevStatusRef.current;
    const current = activeSession?.status;
    prevStatusRef.current = { sessionId: targetSessionId ?? null, status: current };
    if (!targetSessionId || prev.sessionId !== targetSessionId) return;
    if (prev.status !== 'running' || current !== 'completed') return;
    const items = useComposerQueueStore.getState().takeNextBatch(targetSessionId);
    if (items.length === 0) return;
    if (items[0].exclusive && items[0].dispatch) { items[0].dispatch(); return; }
    sendContinueEvent(targetSessionId, {
      displayPrompt: items.map((item) => item.displayPrompt).join('\n\n'),
      effectivePrompt: items.map((item) => item.effectivePrompt).join('\n\n'),
      attachments: items.flatMap((item) => item.attachments),
      directoryReferences: mergeDirectoryReferences(items.flatMap(item => item.directoryReferences ?? [])),
      references: {
        codexSkills: items.flatMap((item) => item.references.codexSkills ?? []),
        codexMentions: items.flatMap((item) => item.references.codexMentions ?? []),
      },
      // A batch shares one canvas selection (the queue splits where it changes).
      ...(items[0].designSelection ? { designSelection: items[0].designSelection } : {}),
      reviewComments: items.flatMap((item) => item.reviewComments ?? []),
    });
    // Config for the flushed turn is read from the CURRENT composer selection,
    // matching what a manual send at this moment would use.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSession?.status, targetSessionId]);

  const handleStop = () => {
    if (targetSessionId) {
      sendEvent({
        type: 'session.stop',
        payload: { sessionId: targetSessionId },
      });
    }
  };

  const handleAddAttachments = () => attachmentImport.choose();

  const handleSelectProjectFile = useCallback(
    async (file: ProjectFileSuggestion) => {
      const cwd = activeSession?.cwd;
      const mention = projectFileMentions.mention;
      // A page is the person's, whatever folder the chat is in, and in none.
      if ((!cwd && !file.page) || !mention) {
        return;
      }

      const next = insertProjectFileMention(
        prompt,
        mention,
        file
      );
      setPrompt(next.prompt);
      setCursorIndex(next.cursorIndex);
      window.requestAnimationFrame(() => {
        editorRef.current?.focus();
        editorRef.current?.setCursorIndex(next.cursorIndex);
      });
    },
    [activeSession?.cwd, projectFileMentions.mention, prompt]
  );

  const handlePromptChange = async (value: string, nextCursorIndex: number) => {
    setPrompt(value);
    setCursorIndex(nextCursorIndex);
  };

  const handlePasteImages = useCallback(async (
    images: { mimeType: string; data: Uint8Array; name?: string }[]
  ): Promise<boolean> => {
    if (isBusy || images.length === 0) return false;

    const pastedInto = goalTargetRef.current;
    const created: Attachment[] = [];
    let failed = 0;
    for (const image of images) {
      try {
        const attachment = await window.electron.createInlineImageAttachment(
          image.mimeType,
          image.data
        );
        if (attachment) {
          created.push(attachment);
        } else {
          failed += 1;
        }
      } catch {
        failed += 1;
      }
    }

    if (created.length > 0) {
      const add = (prev: Attachment[]) => {
        const existingPaths = new Set(prev.map((a) => a.path));
        const next = [...prev];
        for (const a of created) {
          if (!existingPaths.has(a.path)) {
            next.push(a);
          }
        }
        return next;
      };
      if (goalTargetRef.current === pastedInto) setAttachments(add);
      else if (pastedInto && useAppStore.getState().sessions[pastedInto]) {
        // The pane moved on while the image was read: it goes with the draft it was pasted into.
        const kept = readDraftComposer(pastedInto);
        saveDraftComposer(pastedInto, { prompt: kept?.prompt ?? '', directoryReferences: kept?.directoryReferences, attachments: add(kept?.attachments ?? []) });
      }
    }

    if (failed > 0) {
      toast.error(`Failed to paste ${failed} image(s). PNG, JPEG, WebP and GIF up to 10 MB are supported.`);
    }

    return created.length > 0;
  }, [isBusy]);

  // ArrowUp on the first visual line ENTERS history browsing; while a browse
  // is active the arrows always step (terminal-style) — recalled multiline
  // prompts leave the caret on their last line and must not require walking
  // it back up before browsing can continue. Editing the recalled text exits
  // the browse and returns the arrows to normal caret movement. Returns true
  // when the key was consumed.
  const handleHistoryArrowKey = (e: ReactKeyboardEvent): boolean => {
    if (
      (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') ||
      e.shiftKey || e.altKey || e.metaKey || e.ctrlKey
    ) {
      return false;
    }

    const caret = editorRef.current?.getCaretInfo();
    if (!caret || !caret.collapsed) {
      // With a non-collapsed selection the arrows keep their native
      // collapse/extend behavior instead of replacing the composer content.
      return false;
    }

    const browsing = historyNavRef.current.index !== null;
    if (!browsing) {
      if (e.key === 'ArrowDown') {
        return false;
      }
      // Entering requires the caret on the first visual row: the editor
      // soft-wraps, so a long logical line spans several rows and the lower
      // ones keep native caret movement. Rect information can be unavailable
      // (e.g. in tests) — fall back to newline scanning.
      const onFirstLine = caret.onFirstVisualLine ?? isCursorOnFirstLine(prompt, caret.index);
      if (!onFirstLine) {
        return false;
      }
    }

    const step = stepPromptHistory(
      promptHistory,
      historyNavRef.current,
      e.key === 'ArrowUp' ? 'prev' : 'next',
      prompt,
      attachments,
      directoryReferences
    );
    if (!step) {
      return false;
    }
    e.preventDefault();
    applyPromptHistoryStep(step);
    return true;
  };

  const handleKeyDown = (e: ReactKeyboardEvent) => {
    if (isImeComposingEvent(e, isComposingRef)) {
      return;
    }

    // While a history browse is active it owns the arrow keys even when the
    // recalled text re-opened the @-mention or slash menu — a recalled
    // "/rewind" must not trap ArrowUp/ArrowDown in the menu. When idle, the
    // menus keep priority and history only sees keys they did not consume.
    const historyBrowseActive = historyNavRef.current.index !== null;
    if (historyBrowseActive && handleHistoryArrowKey(e)) {
      return;
    }

    if (projectFileMentions.hasMentionQuery) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        projectFileMentions.dismiss();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        projectFileMentions.moveSelection(1);
        return;
      }

      if (e.key === 'ArrowUp') {
        e.preventDefault();
        projectFileMentions.moveSelection(-1);
        return;
      }

      if (
        (e.key === 'Enter' || e.key === 'Tab') &&
        projectFileMentions.suggestions.length > 0
      ) {
        e.preventDefault();
        const currentSuggestion = projectFileMentions.getCurrentSuggestion();
        if (currentSuggestion) {
          void handleSelectProjectFile(currentSuggestion);
        }
        return;
      }
    }

    if (taskMentions.handleKeyDown(e)) {
      return;
    }

    if (capabilityMenu.hasSlashQuery) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        capabilityMenu.moveSelection(1);
        return;
      }

      if (e.key === 'ArrowUp') {
        e.preventDefault();
        capabilityMenu.moveSelection(-1);
        return;
      }

      if (
        (e.key === 'Enter' || e.key === 'Tab') &&
        capabilityMenu.suggestions.length > 0
      ) {
        e.preventDefault();
        capabilityMenu.selectCurrentSuggestion();
        window.requestAnimationFrame(() => editorRef.current?.focus());
        return;
      }
    }

    if (!historyBrowseActive && handleHistoryArrowKey(e)) {
      return;
    }

    const enterAction = composerEnterAction(e, prompt, preferences.enterBehavior);
    if (enterAction.send) {
      e.preventDefault();
      if (isEffectivelyRunning) {
        // Steer-capable providers queue mid-turn (handleSend routes to the
        // queue); Enter on an empty composer keeps the old stop shortcut.
        if (canQueueWhileRunning && (prompt.trim() || hasAttachments)) {
          handleSend(enterAction.invert);
        } else {
          handleStop();
        }
      } else if (!isBusy && !modelSetupRequired) {
        handleSend(enterAction.invert);
      }
    }
  };

  const isLandingSurface = composerSurface === 'landing';
  // The landing shares the home composer's themed surface and utility rail.
  const composerOuterClass = isLandingSurface
    ? 'group relative aegis-new-thread-composer-tray'
    : 'group relative rounded-[24px] bg-transparent transition-shadow duration-200';
  const composerInnerClass = isLandingSurface
    ? 'aegis-new-thread-composer-surface'
    : 'aegis-composer-surface rounded-[22px] border transition-[border-color,box-shadow] duration-200';

  return (
    <div className="bg-transparent" data-composer-empty={!prompt && !hasAttachments}>
      <div className="mx-auto max-w-4xl">
        {activeSession?.backgroundTasks?.length ? (
          <BackgroundTasksControl sessionId={activeSession.id} tasks={activeSession.backgroundTasks} />
        ) : null}
        {queuedMessages.length > 0 ? (
          // Codex-Desktop-style queue bar: a card tucked BEHIND the composer
          // (the composer's top edge overlaps its extra bottom padding), one
          // row per queued message with trailing Steer and remove actions.
          <div className="-mb-4 mx-1.5 rounded-t-[18px] border border-b-0 border-[var(--border)] bg-[var(--bg-primary)] px-1.5 pb-5 pt-1 shadow-[0_-4px_16px_rgba(15,23,42,0.04)]">
            {queuedMessages.map((item) => (
              <div key={item.id} className="flex items-center gap-2.5 py-1 pl-2.5 pr-1">
                <span className="min-w-0 flex-1 truncate text-[13.5px] text-[var(--text-primary)]">
                  {item.needsEdit ? 'Folder unavailable · ' : null}
                  <TaskReferenceText text={item.displayPrompt || (item.needsEdit ? 'Not sent' : 'Queued message')} />
                </span>
                {item.designSelection ? (
                  <span className="flex max-w-[40%] flex-shrink-0 items-center gap-1 text-[11px] text-[var(--text-muted)]" title={`Selected on canvas: ${item.designSelection.label}`}>
                    <MousePointer size={11} aria-hidden="true" />
                    <span className="truncate">{item.designSelection.label}</span>
                  </span>
                ) : null}
                {item.reviewComments?.length ? (
                  <span className="flex-shrink-0 text-[11px] text-[var(--text-muted)]">
                    {item.reviewComments.length} comment{item.reviewComments.length > 1 ? 's' : ''}
                  </span>
                ) : null}
                {item.directoryReferences?.length ? (
                  <span className="max-w-[40%] truncate text-[11px] text-[var(--text-muted)]"
                    title={item.directoryReferences.map(ref => ref.path).join('\n')}>
                    {item.directoryReferences.map(ref => ref.name).join(', ')}
                  </span>
                ) : null}
                {item.attachments.length > 0 ? (
                  <span className="flex-shrink-0 text-[11px] text-[var(--text-muted)]">
                    +{item.attachments.length} file{item.attachments.length > 1 ? 's' : ''}
                  </span>
                ) : null}
                <button
                  type="button"
                  onClick={() => steerQueuedMessage(item.id)}
                  disabled={!item.needsEdit && (approvalPending || (isRunning && (!canSteerWhileRunning || item.exclusive)))}
                  title={
                    item.needsEdit
                      ? 'Restore this message to remove or replace an unavailable folder'
                      : item.exclusive && isRunning
                      ? 'Waits for the current turn to finish'
                      : delegationPending && isRunning
                      ? 'Locked while a delegated agent is working'
                      : canSteerWhileRunning
                        ? 'Send into the running turn now'
                        : 'Send as the next message'
                  }
                  className="flex flex-shrink-0 items-center gap-1.5 rounded-lg px-2 py-1 text-[13px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <CornerDownRight className="h-4 w-4" aria-hidden="true" />
                  {item.needsEdit ? 'Edit' : canSteerWhileRunning && !item.exclusive ? 'Steer' : 'Send'}
                </button>
                <button
                  type="button"
                  onClick={() => removeQueuedMessage(item.id)}
                  title="Remove from queue"
                  aria-label="Remove queued message"
                  className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-primary)]"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        ) : null}
        {sessionGoal.goal && sessionGoal.goal.status !== 'complete' && <SessionGoal key={activeSession?.id} sessionId={activeSession!.id} goal={sessionGoal.goal} resumeConfirmation={sessionGoal.snapshot?.resumeConfirmation} onDismissResume={sessionGoal.dismissResume} onChange={action => sessionGoal.change(action, {
          claudeAccessMode: agentSelection.claudePermissionMode, claudeReasoningEffort: agentSelection.claudeReasoningEffort || undefined,
          model: selectedModel || undefined, codexPermissionMode: agentSelection.codexPermissionMode,
          codexReasoningEffort: agentSelection.codexReasoningEffort || undefined, codexFastMode: agentSelection.codexFastMode,
        })} />}
        {isLandingSurface && starterSuggestions?.length ? (
          <NewThreadStarterSuggestions
            items={starterSuggestions}
            disabled={isBusy || Boolean(prompt.trim()) || hasAttachments || reviewComments.length > 0 || Boolean(designSelection) || sessionGoal.drafting}
            onSelect={applyStarterSuggestion}
          />
        ) : null}
        <div className={composerOuterClass}>
          {projectFileMentions.hasMentionQuery ? (
            <div className="absolute inset-x-0 bottom-full z-40">
              <ProjectFileMentionMenu
                suggestions={projectFileMentions.suggestions}
                selectedIndex={projectFileMentions.selectedIndex}
                loading={projectFileMentions.loading}
                onSelect={(suggestion) => {
                  void handleSelectProjectFile(suggestion);
                }}
              />
            </div>
          ) : taskMentions.open ? (
            <div className="absolute inset-x-0 bottom-full z-40">
              <TaskMentionMenu
                suggestions={taskMentions.suggestions}
                selectedIndex={taskMentions.selectedIndex}
                onSelect={taskMentions.select}
              />
            </div>
          ) : capabilityMenu.hasSlashQuery ? (
            <div className="absolute inset-x-0 bottom-full z-40">
              <ClaudeSkillMenu
                suggestions={capabilityMenu.suggestions}
                selectedIndex={capabilityMenu.selectedIndex}
                empty={capabilityMenu.suggestions.length === 0}
                title={capabilityMenu.menuTitle}
                emptyMessage={capabilityMenu.emptyMessage}
                onSelect={(suggestion) => {
                  capabilityMenu.selectSuggestion(suggestion);
                  window.requestAnimationFrame(() => editorRef.current?.focus());
                }}
                onHighlight={capabilityMenu.setSelectedIndex}
              />
            </div>
          ) : null}
          {footer && isLandingSurface ? footer : null}
          {approvalPending && approvalPanel ? (
            approvalPanel
          ) : (
          <div
            className={composerInnerClass}
            onMouseDown={isLandingSurface ? focusComposerFromSurface : undefined}
            data-composer-drop-zone
            {...attachmentImport.dropProps}
          >
          {remoteOffline && remoteDevice && (
            <div role="status" data-remote-offline className="flex items-center gap-2.5 border-b border-[var(--border)] py-2 pl-4 pr-2.5 text-[13px] text-[var(--text-secondary)]">
              <span className="min-w-0 flex-1">Can’t reach {remoteDevice.name}. Showing what it last reported.</span>
              <button
                type="button"
                className="flex-shrink-0 rounded-lg border border-[var(--border)] px-2.5 py-1 text-[13px] text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-tertiary)]"
                onClick={() => void window.electron.remoteHosts('retry', { id: remoteDevice.id })}
              >
                Try again
              </button>
            </div>
          )}
          {imageAttachmentsLoading && <span className="sr-only" role="status">Adding selected images…</span>}
          {hasAttachments && (
            <div className="px-5 pt-4">
              <AttachmentChips
                attachments={attachments}
                directoryReferences={directoryReferences}
                onRemove={(id) => {
                  setDirectoryReferences(prev => prev.filter(ref => ref.id !== id));
                  setAttachments((prev) => prev.filter((a) => a.id !== id));
                  if (targetSessionId && id.startsWith('image-studio:')) {
                    const path = id.slice('image-studio:'.length);
                    useImageStudioStore.getState().patch(targetSessionId, {
                      selected: imageStudio.selected.filter(item => item !== path),
                      comments: { ...imageStudio.comments, [path]: [] },
                    });
                  }
                }}
              />
            </div>
          )}

          {reviewComments.length > 0 && targetSessionId && (
            <div className="px-5 pt-4">
              <ReviewCommentsChip
                comments={reviewComments}
                onOpen={openReviewComment}
                onRemove={(comment) => useReviewCommentStore.getState().remove(targetSessionId, comment.id)}
                onRemoveAll={() => useReviewCommentStore.getState().clear(targetSessionId)}
              />
            </div>
          )}

          {designSelection && targetSessionId && (
            <div className="px-5 pt-3.5">
              <DesignSelectionChip
                label={designSelection.label}
                onRemove={() => useDesignStore.getState().requestClearSelection(targetSessionId)}
              />
            </div>
          )}

          <ComposerPromptEditor
            key={draftOwner ?? 'none'}
            ref={editorRef}
            value={capabilityMenu.displayPrompt}
            cursorIndex={cursorIndex}
            slashContext={capabilityMenu.slashContext}
            slashDisplayLabels={capabilityMenu.slashDisplayLabels}
            onChange={(value, nextCursorIndex) => {
              void handlePromptChange(value, nextCursorIndex);
            }}
            onPasteFiles={attachmentImport.files}
            onPasteNativeFiles={attachmentImport.pasteNative}
            onPasteImages={(images) => {
              void handlePasteImages(images);
            }}
            onCompositionStart={() => {
              isComposingRef.current = true;
            }}
            onCompositionEnd={() => {
              isComposingRef.current = false;
            }}
            onKeyDown={handleKeyDown}
            placeholder={
              sessionGoal.drafting
                ? 'Describe a goal to keep pursuing'
                : approvalPending
                ? 'Resolve this approval request to continue'
                : isStopping
                ? 'Stopping…'
                : canQueueWhileRunning
                ? 'Ask for follow-up changes'
                : isEffectivelyRunning
                ? 'Press Enter to stop...'
                : pendingStart
                ? 'Starting session...'
                : idlePlaceholder
            }
            disabled={pendingStart || draftStartLocked || approvalPending || remoteOffline}
            placeholderClassName={isLandingSurface ? 'inset-x-4 top-3 text-[14px] leading-[21px]' : undefined}
            className="w-full bg-transparent px-4 pt-3 pb-1 text-[14px] outline-none resize-none min-h-[56px] max-h-[200px] disabled:opacity-50"
            autoFocus={isLandingSurface}
          />

          <div className="aegis-composer-toolbar flex items-end justify-between gap-2 px-2.5 pb-2">
            <div className="aegis-composer-leading-controls flex min-w-0 flex-1 items-center gap-1 overflow-visible">
              <button
                type="button"
                onClick={() => {
                  void handleAddAttachments();
                }}
                disabled={isBusy}
                className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-secondary)] transition-all duration-150 hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:scale-100"
                title="Add files or photos"
                aria-label="Add files or photos"
              >
                <Plus className="h-4 w-4" />
              </button>
              {leadingControls}
              {(sessionGoal.drafting || (sessionGoal.goal && sessionGoal.goal.status !== 'complete')) && <GoalModePill onExit={() => {
                if (sessionGoal.snapshot?.goal) void sessionGoal.change({ type: 'clear' }).then(() => sessionGoal.setDraft(false)).catch(error => toast.error(String(error)));
                else sessionGoal.setDraft(false);
              }} disabled={goalSubmitting} />}
              {remoteTarget ? <RemotePermissionControl selection={remoteSelection} disabled={startLocked || remoteOffline} /> : null}
              {!hideLocalControls && (<>
              {agentSelection.provider === 'codex' && (
                <PermissionModePicker
                  provider={agentSelection.provider}
                  value={agentSelection.codexPermissionMode}
                  options={CODEX_PERMISSION_MODE_OPTIONS}
                  onChange={agentSelection.setCodexPermissionMode}
                  disabled={startLocked}
                  menuSide={menuSide}
                />
              )}
              {agentSelection.provider === 'codex' && agentSelection.codexExecutionMode === 'plan' && (
                <ClaudePlanModePill
                  onExit={() => {
                    agentSelection.setCodexExecutionMode('execute');
                    if (activeSession) {
                      setSessionCodexExecutionMode(activeSession.id, 'execute');
                    }
                  }}
                  disabled={isBusy}
                />
              )}
              {agentSelection.provider === 'claude' && (
                <PermissionModePicker
                  provider={agentSelection.provider}
                  value={agentSelection.claudePermissionMode}
                  options={CLAUDE_PERMISSION_MODE_OPTIONS}
                  onChange={(mode) => {
                    agentSelection.setClaudePermissionMode(mode);
                    if (activeSession) {
                      setSessionClaudeMode(activeSession.id, mode, agentSelection.claudeExecutionMode);
                      // A running turn switches now; otherwise the stored mode
                      // is what the next turn uses. Without this the turn-end
                      // status, which carries the stored mode, reverts the pick.
                      if (!activeSession.isDraft) {
                        sendEvent({
                          type: 'session.setClaudeMode',
                          payload: {
                            sessionId: activeSession.id,
                            claudeAccessMode: mode,
                            claudeExecutionMode: agentSelection.claudeExecutionMode,
                          },
                        });
                      }
                    }
                  }}
                  disabled={startLocked}
                  menuSide={menuSide}
                />
              )}
              {agentSelection.provider === 'claude' && agentSelection.claudeExecutionMode === 'plan' && (
                <ClaudePlanModePill
                  onExit={() => {
                    agentSelection.setClaudeExecutionMode('execute');
                    if (activeSession) {
                      setSessionClaudeMode(activeSession.id, agentSelection.claudePermissionMode, 'execute');
                    }
                  }}
                  disabled={isBusy}
                />
              )}
              {agentSelection.provider === 'opencode' && (
                <PermissionModePicker
                  provider={agentSelection.provider}
                  value={agentSelection.opencodePermissionMode}
                  options={OPENCODE_PERMISSION_MODE_OPTIONS}
                  onChange={agentSelection.setOpencodePermissionMode}
                  disabled={startLocked}
                  menuSide={menuSide}
                />
              )}
              {(agentSelection.provider === 'kimi' || agentSelection.provider === 'grok') && (
                <PermissionModePicker
                  provider={agentSelection.provider}
                  value={agentSelection.kimiPermissionMode}
                  options={KIMI_PERMISSION_MODE_OPTIONS}
                  onChange={agentSelection.setKimiPermissionMode}
                  disabled={startLocked}
                  menuSide={menuSide}
                />
              )}
              {agentSelection.provider === 'qoder' && (
                <PermissionModePicker
                  provider={agentSelection.provider}
                  value={agentSelection.qoderPermissionMode}
                  options={QODER_PERMISSION_MODE_OPTIONS}
                  onChange={agentSelection.setQoderPermissionMode}
                  disabled={startLocked}
                  menuSide={menuSide}
                />
              )}
              {agentSelection.provider === 'deepseek' && (
                <DeepseekAgentPresetPicker
                  value={agentSelection.deepseekAgentPreset}
                  onChange={agentSelection.setDeepseekAgentPreset}
                  disabled={isBusy}
                  readOnly={!activeSession?.isDraft}
                  menuSide={menuSide}
                />
              )}
              {agentSelection.provider === 'deepseek' && (
                <PermissionModePicker
                  provider={agentSelection.provider}
                  value={agentSelection.deepseekPermissionMode}
                  options={DEEPSEEK_PERMISSION_MODE_OPTIONS}
                  onChange={agentSelection.setDeepseekPermissionMode}
                  disabled={startLocked}
                  menuSide={menuSide}
                />
              )}
              {agentSelection.provider === 'devin' && (
                <PermissionModePicker
                  provider={agentSelection.provider}
                  value={agentSelection.devinPermissionMode}
                  options={DEVIN_PERMISSION_MODE_OPTIONS}
                  onChange={agentSelection.setDevinPermissionMode}
                  disabled={startLocked}
                  menuSide={menuSide}
                />
              )}
              {agentSelection.provider === 'mimo' && (
                <PermissionModePicker
                  provider={agentSelection.provider}
                  value={agentSelection.mimoPermissionMode}
                  options={MIMO_PERMISSION_MODE_OPTIONS}
                  onChange={agentSelection.setMimoPermissionMode}
                  disabled={startLocked}
                  menuSide={menuSide}
                />
              )}
              {agentSelection.provider === 'minimax' && (
                <PermissionModePicker
                  provider={agentSelection.provider}
                  value={agentSelection.minimaxPermissionMode}
                  options={MINIMAX_PERMISSION_MODE_OPTIONS}
                  onChange={agentSelection.setMinimaxPermissionMode}
                  disabled={startLocked}
                  menuSide={menuSide}
                />
              )}
              {agentSelection.provider === 'antigravity' && (
                <PermissionModePicker
                  provider={agentSelection.provider}
                  value={agentSelection.antigravityPermissionMode}
                  options={agentSelection.antigravityPermissionModeOptions}
                  onChange={agentSelection.setAntigravityPermissionMode}
                  onOpen={recheckAntigravityModelConfig}
                  disabled={startLocked}
                  menuSide={menuSide}
                />
              )}
              {agentSelection.provider === 'bubble' && (
                <PermissionModePicker
                  provider={agentSelection.provider}
                  value={agentSelection.bubblePermissionMode}
                  options={BUBBLE_PERMISSION_MODE_OPTIONS}
                  onChange={agentSelection.setBubblePermissionMode}
                  disabled={startLocked}
                  menuSide={menuSide}
                />
              )}
              {agentSelection.provider === 'bubble' && agentSelection.bubbleExecutionMode === 'plan' && (
                <ClaudePlanModePill
                  onExit={() => {
                    agentSelection.setBubbleExecutionMode('execute');
                    if (activeSession) {
                      setSessionBubblePermissionMode(activeSession.id, agentSelection.bubblePermissionMode);
                    }
                  }}
                  disabled={isBusy}
                />
              )}
              </>)}
            </div>

            <div className="aegis-composer-trailing-controls flex shrink-0 items-center gap-2">
              {preferences.showContextUsage && claudeContextSnapshot ? (
                <ClaudeContextIndicator
                  snapshot={claudeContextSnapshot}
                  modelLabel={selectedModelLabel || claudeContextModel}
                />
              ) : null}
              {preferences.showContextUsage && codexContextSnapshot ? (
                <CodexContextIndicator snapshot={codexContextSnapshot} modelLabel={selectedModelLabel} />
              ) : null}
              {preferences.showContextUsage && isOpenCodeContextVisible ? (
                <OpenCodeContextIndicator
                  snapshot={openCodeContextSnapshot}
                  modelLabel={selectedModelLabel || openCodeContextModel}
                />
              ) : null}
              {preferences.showContextUsage && isPiContextVisible ? (
                <OpenCodeContextIndicator
                  snapshot={piContextSnapshot}
                  modelLabel={selectedModelLabel || piContextModel}
                  providerLabel="Pi"
                />
              ) : null}
              {preferences.showContextUsage && isBubbleContextVisible ? (
                <OpenCodeContextIndicator
                  snapshot={bubbleContextSnapshot}
                  modelLabel={selectedModelLabel || bubbleContextModel}
                  providerLabel="Bubble"
                />
              ) : null}
              {preferences.showContextUsage && isQoderContextVisible ? (
                <OpenCodeContextIndicator
                  snapshot={qoderContextSnapshot}
                  modelLabel={selectedModelLabel || qoderContextModel}
                  providerLabel="Qoder"
                />
              ) : null}
              {remoteTarget ? (
                <RemoteModelControl
                  selection={remoteSelection}
                  catalog={remoteTarget.catalog}
                  canChangeAgent={activeSession?.isDraft}
                  disabled={isBusy || remoteOffline}
                />
              ) : (
              <ComposerAgentModelPicker
                agentProvider={runtimeProvider}
                modelLabel={agentSelection.selectedModelLabel}
                modelValue={selectedModel}
                modelValueByProvider={agentSelection.modelValueByProvider}
                allAgentModelOptions={agentSelection.allAgentModelOptions}
                onlyAgent={botModelOwner ? runtimeProvider : undefined}
                disabled={isBusy}
                onAgentChange={handleAgentChange}
                onModelChange={handleModelChange}
                codexModels={agentSelection.codexModels.length > 0 ? agentSelection.codexModels : undefined}
                grokModels={agentSelection.grokModels.length > 0 ? agentSelection.grokModels : undefined}
                bubbleModels={agentSelection.bubbleModels.length > 0 ? agentSelection.bubbleModels : undefined}
                claudeReasoningEffort={agentSelection.claudeReasoningEffort ?? undefined}
                onClaudeReasoningEffortChange={(effort) =>
                  handleAgentConfigurationChange({ provider: 'claude', claudeReasoningEffort: effort })
                }
                codexReasoningEffort={agentSelection.codexReasoningEffort ?? undefined}
                onCodexReasoningEffortChange={(effort) =>
                  handleAgentConfigurationChange({ provider: 'codex', codexReasoningEffort: effort })
                }
                grokReasoningEffort={agentSelection.grokReasoningEffort ?? undefined}
                onGrokReasoningEffortChange={(effort) =>
                  handleAgentConfigurationChange({ provider: 'grok', grokReasoningEffort: effort })
                }
                bubbleThinkingLevel={agentSelection.bubbleThinkingLevel ?? undefined}
                onBubbleThinkingLevelChange={(level) =>
                  handleAgentConfigurationChange({ provider: 'bubble', bubbleThinkingLevel: level })
                }
                deepseekReasoningEffort={agentSelection.deepseekReasoningEffort}
                onDeepseekReasoningEffortChange={agentSelection.setDeepseekReasoningEffort}
                devinThoughtLevels={agentSelection.devinThoughtLevels}
                devinThoughtLevel={agentSelection.devinThoughtLevel}
                onDevinThoughtLevelChange={agentSelection.setDevinThoughtLevel}
                onRequestMimoModels={agentSelection.loadMimoModels}
                mimoReasoningEfforts={agentSelection.mimoReasoningEfforts}
                mimoReasoningEffort={agentSelection.mimoReasoningEffort}
                onMimoReasoningEffortChange={agentSelection.setMimoReasoningEffort}
                minimaxThinkingEfforts={agentSelection.minimaxThinkingEfforts}
                minimaxThinkingEffort={agentSelection.minimaxThinkingEffort}
                onMinimaxThinkingEffortChange={agentSelection.setMinimaxThinkingEffort}
                antigravityThoughtLevels={agentSelection.antigravityThoughtLevels}
                antigravityThoughtLevel={agentSelection.antigravityThoughtLevel}
                onAntigravityThoughtLevelChange={agentSelection.setAntigravityThoughtLevel}
                codexFastMode={agentSelection.codexFastMode}
                onCodexFastModeChange={(enabled) =>
                  handleAgentConfigurationChange({ provider: 'codex', codexFastMode: enabled })
                }
                kimiThinkingOptions={agentSelection.kimiThinkingOptions}
                kimiThinkingChecked={agentSelection.kimiThinkingChecked}
                onKimiThinkingChange={agentSelection.setKimiThinking}
                menuSide={menuSide}
                bubbleModelsLoading={agentSelection.bubbleModelsLoading}
              />
              )}
              {/* While a steer-capable turn runs, the slot flips with composer
                  content: empty → stop square; typing → the normal send arrow
                  (which queues the follow-up), so the user sees they can send
                  without stopping the agent. */}
              {isEffectivelyRunning &&
              !approvalPending &&
              !(canQueueWhileRunning && (prompt.trim() || hasAttachments)) ? (
                <button
                  onClick={handleStop}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--text-primary)] text-[var(--bg-primary)] transition-all duration-150 hover:scale-105"
                  title="Stop"
                  aria-label="Stop"
                >
                  <Square className="h-2.5 w-2.5" fill="currentColor" />
                </button>
              ) : (
              <button
                onClick={() => void handleSend()}
                disabled={
                  goalSubmitting ||
                  attachmentImport.isImporting ||
                  (!prompt.trim() && !hasAttachments && reviewComments.length === 0) ||
                  modelSetupRequired ||
                  pendingStart ||
                  draftStartLocked ||
                  approvalPending ||
                  (isEffectivelyRunning && !canQueueWhileRunning)
                }
                className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--text-primary)] text-[var(--bg-primary)] transition-all duration-150 hover:scale-105 disabled:cursor-not-allowed disabled:opacity-20 disabled:hover:scale-100"
                title="Send"
                aria-label="Send"
              >
                  <ArrowUpIcon />
                </button>
              )}
            </div>
          </div>
          </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ArrowUpIcon() {
  return (
    <svg
      className="w-5 h-5"
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth={2.5}
      aria-hidden="true"
    >
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 19V5m0 0l-6 6m6-6l6 6" />
    </svg>
  );
}
