import { EarlierReportPictures, ReportPictures, RemotePictures } from './RemotePictures';
import { pictureScopes } from '../utils/picture-scopes';
import { StreamRetryStatus } from './StreamRetryStatus';
import { opensTurn } from '../../shared/turn-boundary';
import { designStyleTags } from '../../shared/design-style-ref';
import { findClaudeRewindAnchor } from '../../shared/claude-rewind-anchor';
import { EnvironmentChatSurface } from './environment/EnvironmentPanelLayout';
import { WorkstreamDisclosureRegistry } from './WorkstreamDisclosureState';
import { ImageStudioComposerHome } from './ImageStudioComposerDock';
import { ImageStudioSessionContext, SessionSourcesHostContext } from '../lib/image-studio';
import { getAssistantPhase } from '../../shared/assistant-phase';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as DropdownMenu from '@/ui/components/ui/dropdown-menu';
import * as Dialog from '@/ui/components/ui/dialog';
import { Check, ChevronDown, GitBranch, GitFork, Loader2, MessageCircle, Monitor, X } from './icons';
import { toast } from 'sonner';
import { sendEvent } from '../hooks/useIPC';
import { useAppStore } from '../store/useAppStore';
import { useShallow } from 'zustand/react/shallow';
import {
  createStreamingWorkstreamModel,
  groupSubagentMessagesByParent,
  hasUnresolvedActiveTurnTasks,
  sessionTaskCalls as collectSessionTaskCalls,
} from '../utils/workstream';
import { evaluateAutoFill, initialAutoFillState } from '../../shared/history-autofill';
import { deriveTurnPhase, hasRunningToolInMessages } from '../utils/turn-utils';
import {
  getMessageContentBlocks,
  normalizeToolResultBlock,
  normalizeToolUseBlock,
} from '../utils/message-content';
import { deriveTranscriptTimelineItems, findActiveTurnStartIndex } from '../utils/transcript-timeline';
import { resolveCodexModel } from '../utils/codex-model';
import { AssistantCopyAction, MessageCard, getAssistantMarkdownToCopy } from './MessageCard';
import { ChatOutlineRail } from './ChatOutlineRail';
import { JumpToLatestButton } from './JumpToLatestButton';
import { SessionTitleActions } from './SessionTitleActions';
import { buildSessionUserPromptSummaries } from '../../shared/outline-summary';
import { ToolExecutionBatch, WorkstreamDisclosure, type WorkstreamReveal } from './ToolExecutionBatch';
import { GeneratedMediaGallery } from './GeneratedMediaGallery';
import { EMPTY_GENERATED_MEDIA, extractGeneratedMediaFromMessages } from '../utils/generated-media';
import { StructuredResponse } from './StructuredResponse';
import { LiveWidgetDrafts, WorkingFooter } from './AssistantWorkstream';
import { CodexAttentionPanel } from './CodexAttentionPanel';
import { PromptInput } from './PromptInput';
import { NEW_TASK_PLACEHOLDER, NewThreadLanding } from './NewThreadLanding';
import { enterComposer } from '../utils/composer-handoff';
import { openNoProjectChat, openProjectNewChat } from '../utils/project-new-chat';
import { SessionHandoffProviderRoute } from './SessionHandoffIndicator';
import { ComposerContextPills } from './ComposerContextPills';
import { InSessionSearch } from './search/InSessionSearch';
import { ComposerPendingPermissionPanel } from './ComposerPendingPermissionPanel';
import { ComputerUseGrantBadge, ComputerUseLiveHud } from './ComputerUseLiveHud';
import { ErrorBoundary } from './ErrorBoundary';
import { TurnChangesCard } from './TurnChangesCard';
import { DesignChatCard } from './design/DesignChatCard';
import { DesignBoardLinksContext, DesignLinkSessionContext, designBoardLinksOf } from '../utils/design-board-links';
import { designChangesInMessages, type DesignTurnChange } from '../utils/design-entries';
import { pageChangesInMessages, type PageTurnChange } from '../utils/page-entries';
import { PageChatCard } from './pages/PageChatCard';
import { followUpCallsInMessages, type FollowUpCall } from '../utils/follow-up-entries';
import { isMainBotQuietWork, taskCardCallsInMessages, type TaskCardCall } from '../utils/follow-up-entries';
import { isDeliveredResultLabel, isStartSessionToolName } from '../../shared/follow-up';
import { SubSessionCard } from './follow-up/SubSessionCard';
import { MainBotTaskLine } from './main-bot/MainBotTaskLine';
import { MainBotTaskChip } from './main-bot/MainBotTaskChip';
import { MainBotWorkflowCards } from './main-bot/MainBotWorkflowCards';
import { MainBotWaitsRefresh, foldMainBotWaitCards } from './main-bot/MainBotWaits';
import { DayDivider } from './main-bot/DayDivider';
import { MainBotAgentSetup, MainBotSwitchAgentButton } from './main-bot/MainBotAgent';
import { subscribeAppPreferences, useAppPreferences, useAppPreferencesLoaded } from '../store/useAppPreferences';
import { ensureBotsLoaded, useBotOfSession, useBotOfTask, useBotStore } from '../store/useBotStore';
import { botReplies } from '../utils/bot-replies';
import { manager, ReplyActionSpace, ReplyAuthor, ReplyBody, ReplySources } from './bots/BotReply';
import { useWindowInFront } from '../utils/window-focus';
import { changeSessionOrganization, useSessionOrganizationStore } from '../store/useSessionOrganizationStore';
import { BotTaskGiverLine } from './bots/BotTaskGiverLine';
import { timeStarts } from '../utils/conversation-days';
import { MAIN_BOT_ROLE, mainBotToolKind } from '../../shared/main-bot';
import { TaskCardsAfterAnswerProvider } from './AssistantWorkstream';
import { findProposalForChild, useFollowUpStore } from '../store/useFollowUpStore';
import { workDisclosureScope, type WorkDisclosureScope } from '../utils/work-disclosure-scope';
import { findTimelineItemWithToolCall, findToolCallMessage, findWorkGroupWithToolCall } from '../utils/tool-call-lookup';
import { FollowUpCard } from './follow-up/FollowUpCard';
import { TurnDiffContext, type TurnDiffContextValue } from './TurnDiffContext';
import { CodexActivePlanCard } from './CodexActivePlanCard';
import { RewindDialog, type RewindTarget } from './ClaudeRewindDialog';
import {
  buildTurnChangeContext,
  type TurnChangeSummary,
} from '../utils/turn-change-records';
import { buildReviewTurnSelection } from '../utils/review-diff-selection';
import type { ChangeRecord } from '../utils/change-records';
import type {
  ContentBlock,
  PermissionResult,
  SessionUserPromptSummary,
  SessionView,
  StreamMessage,
  ToolStatus,
} from '../types';
import type { GitBranchInfo } from '../../shared/types';

type ToolResultBlock = ContentBlock & { type: 'tool_result' };
type ChatScrollPosition = { scrollTop: number; stickToBottom: boolean };
type PendingStopWorkspaceAction =
  | { kind: 'branch'; entry: GitBranchInfo }
  | { kind: 'local' }
  | { kind: 'new-worktree' };

const CHAT_SCROLL_BOTTOM_THRESHOLD_PX = 120;
const chatPaneScrollPositions = new Map<string, ChatScrollPosition>();

// Key scroll memory on the session, not the pane id: with the recursive tiling
// layout a session can move between leaves (split/unsplit, move) and should keep
// its scroll position.
function getChatScrollPositionKey(_paneId: string, sessionId: string): string {
  return `session:${sessionId}`;
}

function isNearScrollBottom(container: HTMLDivElement): boolean {
  return (
    container.scrollHeight - container.scrollTop - container.clientHeight <
    CHAT_SCROLL_BOTTOM_THRESHOLD_PX
  );
}

function rememberChatScrollPosition(key: string, container: HTMLDivElement): void {
  chatPaneScrollPositions.set(key, {
    scrollTop: container.scrollTop,
    stickToBottom: isNearScrollBottom(container),
  });
}

function restoreChatScrollPosition(key: string, container: HTMLDivElement): void {
  const savedPosition = chatPaneScrollPositions.get(key);
  if (savedPosition) {
    if (savedPosition.stickToBottom) {
      container.scrollTop = container.scrollHeight;
      return;
    }

    const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
    container.scrollTop = Math.min(savedPosition.scrollTop, maxScrollTop);
    return;
  }

  container.scrollTop = container.scrollHeight;
}

function buildAegisWorktreeBranch(baseBranch: string): string {
  const suffix = Date.now().toString(36);
  if (baseBranch === 'HEAD') {
    return `aegis/worktree-${suffix}`;
  }
  const sanitized = baseBranch
    .replace(/[^a-zA-Z0-9._/-]+/g, '-')
    .replace(/[\\/]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `aegis/${sanitized || 'worktree'}-${suffix}`;
}

export function SessionWorkspaceControl({
  session,
  sessionId,
  currentBranch,
  onWorkspaceGitChanged,
  variant = 'header',
}: {
  session: SessionView;
  sessionId: string;
  onWorkspaceGitChanged?: () => Promise<void>;
  variant?: 'header' | 'panel';
  currentBranch: string | null;
}) {
  const createDraftSession = useAppStore((state) => state.createDraftSession);
  const projectCwd = session.projectCwd || session.cwd || null;
  const agentWorktree = session.agentWorktreePath || null;
  const effectiveCwd = agentWorktree || session.worktreePath || session.cwd || projectCwd;
  const isWorktree = session.envMode === 'worktree' && Boolean(session.worktreePath);
  // A sub-session in the folder of the session that started it.
  const sharedWith = useFollowUpStore((state) => {
    const link = findProposalForChild(state.proposals, session.id);
    return link && link.place === 'shared' && link.detachedAt === null ? link.parentSessionId : null;
  });
  const sharedWithTitle = useAppStore((state) => (sharedWith ? state.sessions[sharedWith]?.title : undefined));
  const isRunning = session.status === 'running';
  const [branches, setBranches] = useState<GitBranchInfo[]>([]);
  const [branchesError, setBranchesError] = useState<string | null>(null);
  const [branchesLoading, setBranchesLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<'local' | 'worktree' | 'branch' | null>(null);
  // worktree 收尾动作（Environment 卡片 / Workspace 下拉里）："收下"或"扔掉"
  const [worktreeActionBusy, setWorktreeActionBusy] = useState(false);

  const handleSquashMerge = async () => {
    setWorktreeActionBusy(true);
    try {
      const result = await window.electron.applyWorktreeChanges(session.id);
      if (result.ok) {
        toast.success('Squash-merged — changes are staged in your project for review.');
        await onWorkspaceGitChanged?.();
      } else {
        toast.error(result.message || 'Squash-merge failed.');
      }
    } finally {
      setWorktreeActionBusy(false);
    }
  };

  const handleDiscardWorktree = async () => {
    const branch = session.associatedWorktreeBranch;
    if (
      !window.confirm(
        `Remove this worktree${branch ? ` and delete branch ${branch}` : ''}? All uncommitted changes in it are lost. The conversation stays.`
      )
    ) {
      return;
    }
    setWorktreeActionBusy(true);
    try {
      const result = await window.electron.discardWorktreeChanges(session.id);
      if (result.ok) {
        toast.success('Worktree removed — thread is back on the project.');
        await onWorkspaceGitChanged?.();
      } else {
        toast.error(result.message || 'Could not remove the worktree.');
      }
    } finally {
      setWorktreeActionBusy(false);
    }
  };
  const [worktreeDialogOpen, setWorktreeDialogOpen] = useState(false);
  const [localDialogOpen, setLocalDialogOpen] = useState(false);
  const [branchDialog, setBranchDialog] = useState<{
    entry: GitBranchInfo;
    reason: 'running' | 'dirty';
    dirtyCount?: number | null;
  } | null>(null);
  const [pendingStopAction, setPendingStopAction] = useState<PendingStopWorkspaceAction | null>(null);
  const [stopConfirmAction, setStopConfirmAction] = useState<PendingStopWorkspaceAction | null>(null);
  const [worktreeChanges, setWorktreeChanges] = useState<{
    loading: boolean;
    totalChanges: number | null;
    error: string | null;
  }>({ loading: false, totalChanges: null, error: null });

  const refreshBranches = useCallback(async () => {
    const cwd = effectiveCwd || projectCwd;
    if (!cwd) return;
    setBranchesLoading(true);
    try {
      const result = await window.electron.getGitBranches(cwd);
      if (!result.ok) {
        setBranches([]);
        setBranchesError(result.error || 'Unable to read branches.');
        return;
      }
      setBranches(result.entries);
      setBranchesError(null);
    } catch (error) {
      setBranches([]);
      setBranchesError(error instanceof Error ? error.message : 'Unable to read branches.');
    } finally {
      setBranchesLoading(false);
    }
  }, [effectiveCwd, projectCwd]);

  const refreshWorkspaceGit = useCallback(async () => {
    await refreshBranches();
    await onWorkspaceGitChanged?.();
  }, [onWorkspaceGitChanged, refreshBranches]);

  const branchOptions = useMemo(() => {
    const byName = new Map<string, GitBranchInfo>();
    for (const entry of branches) {
      if (!entry.name) continue;
      const existing = byName.get(entry.name);
      if (!existing || (existing.remote && !entry.remote) || (!existing.worktreePath && entry.worktreePath)) {
        byName.set(entry.name, entry);
      }
    }
    return Array.from(byName.values()).sort((a, b) => {
      if (a.current !== b.current) return a.current ? -1 : 1;
      if (Boolean(a.worktreePath) !== Boolean(b.worktreePath)) return a.worktreePath ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }, [branches]);

  useEffect(() => {
    if (!worktreeDialogOpen) return;
    if (isRunning) return;
    const cwd = effectiveCwd || projectCwd;
    if (!cwd) return;
    let cancelled = false;
    setWorktreeChanges({ loading: true, totalChanges: null, error: null });
    void window.electron.getGitOverview(cwd)
      .then((result) => {
        if (cancelled) return;
        if (!result.ok) {
          setWorktreeChanges({
            loading: false,
            totalChanges: null,
            error: result.error || 'Unable to inspect current changes.',
          });
          return;
        }
        setWorktreeChanges({ loading: false, totalChanges: result.totalChanges, error: null });
      })
      .catch((error) => {
        if (cancelled) return;
        setWorktreeChanges({
          loading: false,
          totalChanges: null,
          error: error instanceof Error ? error.message : 'Unable to inspect current changes.',
        });
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveCwd, isRunning, projectCwd, worktreeDialogOpen]);

  const runHandoff = useCallback(async (
    targetMode: 'local' | 'worktree',
    branch?: string | null,
    worktreePath?: string | null,
    includeChanges?: boolean
  ) => {
    setBusyAction(targetMode);
    try {
      const result = await window.electron.gitSessionHandoff({
        sessionId,
        targetMode,
        branch: branch || null,
        worktreePath: worktreePath || null,
        includeChanges,
      });
      if (!result.ok) {
        toast.error(result.message || 'Workspace switch failed.');
        return;
      }
      toast.success(targetMode === 'worktree' ? 'Session moved to worktree.' : 'Session moved to local workspace.');
      await refreshWorkspaceGit();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Workspace switch failed.');
    } finally {
      setBusyAction(null);
    }
  }, [refreshWorkspaceGit, sessionId]);

  const openDraftInWorkspace = useCallback((input: {
    cwd: string;
    projectCwd: string;
    envMode: 'local' | 'worktree';
    worktreePath?: string | null;
    branch?: string | null;
    title?: string;
  }) => {
    createDraftSession(input.cwd, session.channelId || null, {
      title: input.title || `New Chat - ${input.branch || (input.envMode === 'worktree' ? 'Worktree' : 'Local')}`,
      projectCwd: input.projectCwd,
      envMode: input.envMode,
      worktreePath: input.worktreePath ?? null,
      associatedWorktreePath: input.worktreePath ?? null,
      associatedWorktreeBranch: input.branch ?? null,
      associatedWorktreeRef: input.branch ?? null,
    });
  }, [createDraftSession, session.channelId]);

  const openExistingWorktreeInNewThread = useCallback((entry: GitBranchInfo) => {
    if (!projectCwd || !entry.worktreePath) return;
    openDraftInWorkspace({
      cwd: entry.worktreePath,
      projectCwd,
      envMode: 'worktree',
      worktreePath: entry.worktreePath,
      branch: entry.name,
      title: `New Chat - ${entry.name}`,
    });
    toast.success(`Opened ${entry.name} in a new thread.`);
  }, [openDraftInWorkspace, projectCwd]);

  const openLocalInNewThread = useCallback(() => {
    if (!projectCwd) return;
    openDraftInWorkspace({
      cwd: projectCwd,
      projectCwd,
      envMode: 'local',
      title: 'New Chat - Local',
    });
    toast.success('Opened Local in a new thread.');
  }, [openDraftInWorkspace, projectCwd]);

  const createWorktreeAndOpenThread = useCallback(async (
    branch: string,
    options?: { newBranch?: string | null }
  ) => {
    if (!projectCwd) return;
    setBusyAction('worktree');
    try {
      const result = await window.electron.gitCreateWorktree({
        cwd: projectCwd,
        branch,
        newBranch: options?.newBranch ?? null,
      });
      if (!result.ok || !result.worktree) {
        toast.error(result.message || 'Worktree creation failed.');
        return;
      }
      openDraftInWorkspace({
        cwd: result.worktree.path,
        projectCwd,
        envMode: 'worktree',
        worktreePath: result.worktree.path,
        branch: result.worktree.branch || branch,
        title: `New Chat - ${result.worktree.branch || branch}`,
      });
      toast.success(`Created worktree for ${branch}.`);
      await refreshWorkspaceGit();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Worktree creation failed.');
    } finally {
      setBusyAction(null);
    }
  }, [openDraftInWorkspace, projectCwd, refreshWorkspaceGit]);

  const requestStopThenSwitch = useCallback((action: PendingStopWorkspaceAction) => {
    setBranchDialog(null);
    setLocalDialogOpen(false);
    setWorktreeDialogOpen(false);
    setPendingStopAction(action);
    sendEvent({ type: 'session.stop', payload: { sessionId } });
    toast.info('Stopping current task before switching workspace.');
  }, [sessionId]);

  const createNewWorktree = useCallback((includeChanges: boolean) => {
    if (!currentBranch) return;
    setWorktreeDialogOpen(false);
    if (isRunning) {
      void createWorktreeAndOpenThread(currentBranch, {
        newBranch: buildAegisWorktreeBranch(currentBranch),
      });
      return;
    }
    void runHandoff('worktree', currentBranch, null, includeChanges);
  }, [createWorktreeAndOpenThread, currentBranch, isRunning, runHandoff]);

  const runBranchCheckout = useCallback(async (entry: GitBranchInfo) => {
    const cwd = effectiveCwd || projectCwd;
    if (!cwd) return;
    setBusyAction('branch');
    try {
      const result = await window.electron.gitCheckoutBranch({
        cwd,
        branch: entry.name,
        sessionId,
      });
      if (!result.ok) {
        toast.error(result.message || 'Branch checkout failed.');
        return;
      }
      toast.success(`Checked out ${entry.name}.`);
      await refreshWorkspaceGit();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Branch checkout failed.');
    } finally {
      setBusyAction(null);
    }
  }, [effectiveCwd, projectCwd, refreshWorkspaceGit, sessionId]);

  const handleSelectBranch = useCallback(async (entry: GitBranchInfo) => {
    const cwd = effectiveCwd || projectCwd;
    if (!cwd) return;
    if (entry.current && (!entry.worktreePath || entry.worktreePath === cwd)) {
      return;
    }
    if (isRunning) {
      setBranchDialog({ entry, reason: 'running' });
      return;
    }
    if (entry.worktreePath && entry.worktreePath !== cwd) {
      await runHandoff('worktree', entry.name, entry.worktreePath, false);
      return;
    }
    setBusyAction('branch');
    try {
      const overview = await window.electron.getGitOverview(cwd);
      if (overview.ok && overview.totalChanges > 0) {
        setBranchDialog({ entry, reason: 'dirty', dirtyCount: overview.totalChanges });
        return;
      }
      await runBranchCheckout(entry);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to inspect git status.');
    } finally {
      setBusyAction(null);
    }
  }, [effectiveCwd, isRunning, projectCwd, runBranchCheckout, runHandoff]);

  useEffect(() => {
    if (!pendingStopAction || isRunning) return;
    const action = pendingStopAction;
    setPendingStopAction(null);
    if (action.kind === 'branch') {
      void handleSelectBranch(action.entry);
    } else if (action.kind === 'local') {
      setLocalDialogOpen(true);
    } else {
      setWorktreeDialogOpen(true);
    }
  }, [handleSelectBranch, isRunning, pendingStopAction]);

  if (session.isDraft || session.isChat || session.scope === 'dm' || !projectCwd || !effectiveCwd) {
    return null;
  }

  // Only real switch operations replace the workspace icon; the silent
  // branch-list refresh on dropdown open must not flash it into a spinner.
  const BusyIcon = busyAction ? Loader2 : null;
  const panelVariant = variant === 'panel';
  const wrapperClass = panelVariant ? 'flex flex-col gap-0.5' : 'flex min-w-0 items-center gap-1';
  const rowButtonClass = panelVariant
    ? 'environment-summary-row'
    : 'inline-flex h-6 max-w-[112px] items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-[var(--text-muted)] transition-colors hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]';
  const branchButtonClass = panelVariant
    ? 'environment-summary-row'
    : 'inline-flex h-6 max-w-[150px] items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-[var(--text-muted)] transition-colors hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]';
  const environmentHubLayerProps = panelVariant ? { 'data-environment-hub-layer': true } : {};

  return (
    <div className={wrapperClass}>
      <DropdownMenu.Root modal={!panelVariant} onOpenChange={(open) => { if (open) void refreshBranches(); }}>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            className={rowButtonClass}
            disabled={busyAction !== null || !currentBranch}
            title={agentWorktree || `${isWorktree ? session.worktreePath || 'Worktree' : projectCwd}${sharedWith ? ` · shared with ${sharedWithTitle || 'the session that started this one'}` : ''}`}
          >
            {BusyIcon ? <BusyIcon className="h-3.5 w-3.5 animate-spin" /> : agentWorktree || isWorktree ? <GitFork className="h-3.5 w-3.5" /> : <Monitor className="h-3.5 w-3.5" />}
            <span className="min-w-0 flex-1 truncate text-left">{agentWorktree ? agentWorktree.split('/').filter(Boolean).pop() : sharedWith ? 'Shared folder' : isWorktree ? 'Worktree' : 'Local'}</span>
            <ChevronDown className="h-3 w-3 shrink-0" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            {...environmentHubLayerProps}
            align="start"
            sideOffset={6}
            className="z-[9999] min-w-[190px] rounded-[var(--popover-radius)] border border-[var(--popover-border)] bg-[var(--popover-bg)] p-1 shadow-[var(--popover-shadow)]"
          >
            {agentWorktree ? (
              <DropdownMenu.Item
                onSelect={() => void window.electron.clearAgentWorktree(sessionId)}
                title={session.worktreePath || projectCwd}
                className="flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-[var(--text-primary)] outline-none data-[highlighted]:bg-[var(--sidebar-item-hover)]"
              >
                {isWorktree ? <GitFork className="h-3.5 w-3.5 text-[var(--text-muted)]" /> : <Monitor className="h-3.5 w-3.5 text-[var(--text-muted)]" />}
                <span className="flex-1">{isWorktree ? 'Back to Worktree' : 'Back to Local'}</span>
              </DropdownMenu.Item>
            ) : <>
            <DropdownMenu.Item
              disabled={!isWorktree || busyAction !== null}
              onSelect={(event) => {
                event.preventDefault();
                setLocalDialogOpen(true);
              }}
              className="flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-[var(--text-primary)] outline-none data-[disabled]:opacity-45 data-[highlighted]:bg-[var(--sidebar-item-hover)]"
            >
              <Monitor className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              <span className="flex-1">Local</span>
              {!isWorktree ? <Check className="h-3.5 w-3.5" /> : null}
            </DropdownMenu.Item>
            <DropdownMenu.Item
              disabled={busyAction !== null}
              onSelect={(event) => {
                event.preventDefault();
                setWorktreeDialogOpen(true);
              }}
              className="flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-[var(--text-primary)] outline-none data-[disabled]:opacity-45 data-[highlighted]:bg-[var(--sidebar-item-hover)]"
            >
              <GitFork className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              <span className="flex-1">New worktree</span>
            </DropdownMenu.Item>
            {isWorktree ? (
              <>
                <div className="my-1 h-px bg-[var(--border)]" />
                <div
                  className="truncate px-2 py-1 font-mono text-[11px] text-[var(--text-muted)]"
                  title={session.worktreePath || undefined}
                >
                  {session.associatedWorktreeBranch || 'worktree'}
                </div>
                <DropdownMenu.Item
                  disabled={isRunning || worktreeActionBusy}
                  onSelect={(event) => {
                    event.preventDefault();
                    void handleSquashMerge();
                  }}
                  className="flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-[var(--text-primary)] outline-none data-[disabled]:opacity-45 data-[highlighted]:bg-[var(--sidebar-item-hover)]"
                  title="git merge --squash into your project — the result lands in the staging area for review"
                >
                  <GitBranch className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  <span className="flex-1">Squash-merge into project</span>
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  disabled={isRunning || worktreeActionBusy}
                  onSelect={(event) => {
                    event.preventDefault();
                    void handleDiscardWorktree();
                  }}
                  className="flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-[var(--text-primary)] outline-none data-[disabled]:opacity-45 data-[highlighted]:bg-[var(--sidebar-item-hover)] data-[highlighted]:text-rose-500"
                  title="Remove the worktree and delete its branch"
                >
                  <X className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  <span className="flex-1">Discard worktree…</span>
                </DropdownMenu.Item>
              </>
            ) : null}
            </>}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>

      <Dialog.Root open={localDialogOpen} onOpenChange={setLocalDialogOpen}>
        <Dialog.Portal>
          <Dialog.Overlay {...environmentHubLayerProps} className="fixed inset-0 z-[90] bg-black/20 backdrop-blur-[1px]" />
          <Dialog.Content {...environmentHubLayerProps} className="fixed left-1/2 top-1/2 z-[100] w-[min(420px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-[var(--radius-xl)] border border-[var(--border)] bg-[var(--bg-primary)] shadow-[0_24px_60px_rgba(15,23,42,0.18)] outline-none">
            <div className="border-b border-[var(--border)] px-4 py-3">
              <Dialog.Title className="text-[14px] font-semibold text-[var(--text-primary)]">
                Switch to Local
              </Dialog.Title>
              <Dialog.Description className="mt-1 text-[12px] leading-5 text-[var(--text-muted)]">
                {isRunning
                  ? 'The current task is running. Open Local in a new thread or stop the task before moving this session.'
                  : 'Uncommitted changes in the worktree will stay in the worktree unless you choose to bring them.'}
              </Dialog.Description>
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-[var(--border)] px-4 py-3">
              <button
                type="button"
                onClick={() => setLocalDialogOpen(false)}
                className="rounded-md px-3 py-1.5 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]"
              >
                Cancel
              </button>
              {isRunning ? (
                <>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => {
                      setLocalDialogOpen(false);
                      openLocalInNewThread();
                    }}
                    className="rounded-md border border-[var(--border)] bg-[var(--bg-secondary)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--sidebar-item-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Open Local in new thread
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => setStopConfirmAction({ kind: 'local' })}
                    className="rounded-md bg-[var(--error)] px-3 py-1.5 text-[12px] font-semibold text-white transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Stop task and switch
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => {
                      setLocalDialogOpen(false);
                      void runHandoff('local', null, null, false);
                    }}
                    className="rounded-md border border-[var(--border)] bg-[var(--bg-secondary)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--sidebar-item-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Switch only
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => {
                      setLocalDialogOpen(false);
                      void runHandoff('local', null, null, true);
                    }}
                    className="rounded-md bg-[var(--accent)] px-3 py-1.5 text-[12px] font-semibold text-[var(--accent-foreground)] transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Bring changes to Local
                  </button>
                </>
              )}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <Dialog.Root open={worktreeDialogOpen} onOpenChange={setWorktreeDialogOpen}>
        <Dialog.Portal>
          <Dialog.Overlay {...environmentHubLayerProps} className="fixed inset-0 z-[90] bg-black/20 backdrop-blur-[1px]" />
          <Dialog.Content {...environmentHubLayerProps} className="fixed left-1/2 top-1/2 z-[100] w-[min(420px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-[var(--radius-xl)] border border-[var(--border)] bg-[var(--bg-primary)] shadow-[0_24px_60px_rgba(15,23,42,0.18)] outline-none">
            <div className="border-b border-[var(--border)] px-4 py-3">
              <Dialog.Title className="text-[14px] font-semibold text-[var(--text-primary)]">
                Create isolated worktree
              </Dialog.Title>
              <Dialog.Description className="mt-1 text-[12px] leading-5 text-[var(--text-muted)]">
                {isRunning
                  ? 'The current task is running. Create a separate worktree in a new thread or stop the task before moving this session.'
                  : 'Aegis will create a separate working directory for this session. It will not commit anything.'}
              </Dialog.Description>
            </div>
            <div className="space-y-3 px-4 py-4 text-[12px] text-[var(--text-secondary)]">
              <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] px-3 py-2.5">
                <div className="flex items-center gap-2 text-[var(--text-primary)]">
                  <GitBranch className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  <span className="min-w-0 truncate">{currentBranch}</span>
                </div>
                <div className="mt-1 text-[11px] text-[var(--text-muted)]">
                  New worktree branch will be created from this branch.
                </div>
              </div>
              {!isRunning ? <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] px-3 py-2.5">
                {worktreeChanges.loading ? (
                  <div className="flex items-center gap-2 text-[var(--text-muted)]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Checking current changes...</span>
                  </div>
                ) : worktreeChanges.error ? (
                  <div className="text-[var(--text-muted)]">{worktreeChanges.error}</div>
                ) : worktreeChanges.totalChanges && worktreeChanges.totalChanges > 0 ? (
                  <div>
                    <div className="font-medium text-[var(--text-primary)]">
                      {worktreeChanges.totalChanges} uncommitted file{worktreeChanges.totalChanges === 1 ? '' : 's'} found
                    </div>
                    <div className="mt-1 leading-5 text-[var(--text-muted)]">
                      Choose whether to leave them here or temporarily stash and copy them into the new worktree.
                    </div>
                  </div>
                ) : (
                  <div className="text-[var(--text-muted)]">
                    No uncommitted changes found. A clean worktree will be created.
                  </div>
                )}
              </div> : null}
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-[var(--border)] px-4 py-3">
              <button
                type="button"
                onClick={() => setWorktreeDialogOpen(false)}
                className="rounded-md px-3 py-1.5 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]"
              >
                Cancel
              </button>
              {isRunning ? (
                <>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => createNewWorktree(false)}
                    className="rounded-md border border-[var(--border)] bg-[var(--bg-secondary)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--sidebar-item-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Create worktree + new thread
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => setStopConfirmAction({ kind: 'new-worktree' })}
                    className="rounded-md bg-[var(--error)] px-3 py-1.5 text-[12px] font-semibold text-white transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Stop task and switch
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={busyAction !== null || worktreeChanges.loading}
                    onClick={() => createNewWorktree(false)}
                    className="rounded-md border border-[var(--border)] bg-[var(--bg-secondary)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--sidebar-item-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Create clean worktree
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null || worktreeChanges.loading || !worktreeChanges.totalChanges}
                    onClick={() => createNewWorktree(true)}
                    className="rounded-md bg-[var(--accent)] px-3 py-1.5 text-[12px] font-semibold text-[var(--accent-foreground)] transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Bring current changes
                  </button>
                </>
              )}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <Dialog.Root open={branchDialog !== null} onOpenChange={(open) => { if (!open) setBranchDialog(null); }}>
        <Dialog.Portal>
          <Dialog.Overlay {...environmentHubLayerProps} className="fixed inset-0 z-[90] bg-black/20 backdrop-blur-[1px]" />
          <Dialog.Content {...environmentHubLayerProps} className="fixed left-1/2 top-1/2 z-[100] w-[min(440px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-[var(--radius-xl)] border border-[var(--border)] bg-[var(--bg-primary)] shadow-[0_24px_60px_rgba(15,23,42,0.18)] outline-none">
            <div className="border-b border-[var(--border)] px-4 py-3">
              <Dialog.Title className="text-[14px] font-semibold text-[var(--text-primary)]">
                {branchDialog?.reason === 'running' ? 'Open branch safely' : 'Uncommitted changes'}
              </Dialog.Title>
              <Dialog.Description className="mt-1 text-[12px] leading-5 text-[var(--text-muted)]">
                {branchDialog?.reason === 'running'
                  ? 'The current task is running. Use a separate worktree/thread or stop the task before switching this session.'
                  : `${branchDialog?.dirtyCount ?? 'Some'} uncommitted file${branchDialog?.dirtyCount === 1 ? '' : 's'} found. Switching branches may carry these changes to the target branch or fail if files conflict.`}
              </Dialog.Description>
            </div>
            {branchDialog ? (
              <div className="px-4 py-3 text-[12px] text-[var(--text-secondary)]">
                <div className="flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] px-3 py-2.5 text-[var(--text-primary)]">
                  <GitBranch className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  <span className="min-w-0 truncate">{branchDialog.entry.name}</span>
                  {branchDialog.entry.worktreePath ? <GitFork className="h-3.5 w-3.5 text-[var(--text-muted)]" /> : null}
                </div>
              </div>
            ) : null}
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border)] px-4 py-3">
              <button
                type="button"
                onClick={() => setBranchDialog(null)}
                className="rounded-md px-3 py-1.5 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]"
              >
                Cancel
              </button>
              {branchDialog?.reason === 'running' ? (
                <>
                  {branchDialog.entry.worktreePath ? (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => {
                        const entry = branchDialog.entry;
                        setBranchDialog(null);
                        openExistingWorktreeInNewThread(entry);
                      }}
                      className="rounded-md border border-[var(--border)] bg-[var(--bg-secondary)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--sidebar-item-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Open in new thread
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => {
                        const entry = branchDialog.entry;
                        setBranchDialog(null);
                        void createWorktreeAndOpenThread(entry.name);
                      }}
                      className="rounded-md border border-[var(--border)] bg-[var(--bg-secondary)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--sidebar-item-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Create worktree + new thread
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => setStopConfirmAction({ kind: 'branch', entry: branchDialog.entry })}
                    className="rounded-md bg-[var(--error)] px-3 py-1.5 text-[12px] font-semibold text-white transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Stop task and switch
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={busyAction !== null || !branchDialog}
                    onClick={() => {
                      const entry = branchDialog?.entry;
                      setBranchDialog(null);
                      if (entry) void runBranchCheckout(entry);
                    }}
                    className="rounded-md border border-[var(--border)] bg-[var(--bg-secondary)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--sidebar-item-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Continue checkout
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null || !branchDialog}
                    onClick={() => {
                      const entry = branchDialog?.entry;
                      setBranchDialog(null);
                      if (entry) void runHandoff('worktree', entry.name, null, false);
                    }}
                    className="rounded-md bg-[var(--accent)] px-3 py-1.5 text-[12px] font-semibold text-[var(--accent-foreground)] transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Create worktree instead
                  </button>
                </>
              )}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <Dialog.Root open={stopConfirmAction !== null} onOpenChange={(open) => { if (!open) setStopConfirmAction(null); }}>
        <Dialog.Portal>
          <Dialog.Overlay {...environmentHubLayerProps} className="fixed inset-0 z-[110] bg-black/20 backdrop-blur-[1px]" />
          <Dialog.Content {...environmentHubLayerProps} className="fixed left-1/2 top-1/2 z-[120] w-[min(400px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-[var(--radius-xl)] border border-[var(--border)] bg-[var(--bg-primary)] shadow-[0_24px_60px_rgba(15,23,42,0.18)] outline-none">
            <div className="border-b border-[var(--border)] px-4 py-3">
              <Dialog.Title className="text-[14px] font-semibold text-[var(--text-primary)]">
                Stop current task?
              </Dialog.Title>
              <Dialog.Description className="mt-1 text-[12px] leading-5 text-[var(--text-muted)]">
                This will stop the running task first. After it is idle, Aegis will continue with the workspace switch you selected.
              </Dialog.Description>
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-[var(--border)] px-4 py-3">
              <button
                type="button"
                onClick={() => setStopConfirmAction(null)}
                className="rounded-md px-3 py-1.5 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => {
                  const action = stopConfirmAction;
                  setStopConfirmAction(null);
                  if (action) requestStopThenSwitch(action);
                }}
                className="rounded-md bg-[var(--error)] px-3 py-1.5 text-[12px] font-semibold text-white transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Stop task
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {currentBranch ? <DropdownMenu.Root modal={!panelVariant} onOpenChange={(open) => { if (open) void refreshBranches(); }}>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            className={branchButtonClass}
            disabled={busyAction !== null}
            title={currentBranch}
          >
            <GitBranch className="h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 flex-1 truncate text-left">{currentBranch === 'HEAD' ? 'Detached HEAD' : currentBranch}</span>
            {BusyIcon ? <BusyIcon className="h-3 w-3 shrink-0 animate-spin" /> : <ChevronDown className="h-3 w-3 shrink-0" />}
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            {...environmentHubLayerProps}
            align="start"
            sideOffset={6}
            className="scrollbar-slim z-[9999] max-h-[320px] min-w-[240px] overflow-y-auto rounded-[var(--popover-radius)] border border-[var(--popover-border)] bg-[var(--popover-bg)] p-1 shadow-[var(--popover-shadow)]"
          >
            {branchesError ? (
              <div className="px-2 py-1.5 text-xs text-[var(--text-muted)]">{branchesError}</div>
            ) : branchOptions.length === 0 ? (
              <div className="px-2 py-1.5 text-xs text-[var(--text-muted)]">
                {branchesLoading ? 'Loading branches…' : 'No branches'}
              </div>
            ) : (
              branchOptions.map((entry) => (
                <DropdownMenu.Item
                  key={`${entry.fullRef}:${entry.worktreePath || ''}`}
                  // Picking a branch in another worktree moves the session there.
                  disabled={busyAction !== null || Boolean(agentWorktree && entry.worktreePath && entry.worktreePath !== agentWorktree)}
                  onSelect={(event) => {
                    event.preventDefault();
                    void handleSelectBranch(entry);
                  }}
                  className="flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-[var(--text-primary)] outline-none data-[disabled]:opacity-45 data-[highlighted]:bg-[var(--sidebar-item-hover)]"
                >
                  <GitBranch className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                  <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                  {entry.worktreePath ? <GitFork className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" /> : null}
                  {entry.current ? <Check className="h-3.5 w-3.5 shrink-0" /> : null}
                </DropdownMenu.Item>
              ))
            )}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root> : null}
    </div>
  );
}

export function ChatPane({
  paneId,
  sessionId,
  isActive,
  onActivate,
  codexModelConfig,
  dropHint,
  onDropSession,
  onClose,
  headerActions,
  showHeader = true,
  onWorkspaceGitChanged,
  approvalsOnly = false,
  composerControls,
}: {
  paneId: string;
  sessionId: string | null;
  isActive: boolean;
  onActivate: () => void;
  codexModelConfig: import('../types').CodexModelConfig;
  dropHint?: string | null;
  onDropSession?: (sessionId: string) => void;
  onClose?: () => void;
  headerActions?: ReactNode;
  showHeader?: boolean;
  onWorkspaceGitChanged?: () => Promise<void>;
  /** Workflow member logs: show pending permission cards but no composer (the workflow drives the session). */
  approvalsOnly?: boolean;
  /** Extra controls in the conversation's composer, after the attach button (the design dock's style and variations). */
  composerControls?: ReactNode;
}) {
  // P2: shallow-picked subscription + a session-scoped selector. A pane must
  // re-render for ITS session's updates only — with the old whole-store
  // subscription every streaming delta re-rendered every mounted pane.
  const {
    historyNavigationTarget,
    loadOlderSessionHistory,
    requestSessionHydration,
    retrySessionHydration,
    setHistoryNavigationTarget,
    removePermissionRequest,
    openReviewDiff,
    requestChatInjection,
    draftStartMode,
    setDraftStartMode,
  } = useAppStore(
    useShallow((s) => ({
      historyNavigationTarget: s.historyNavigationTarget,
      loadOlderSessionHistory: s.loadOlderSessionHistory,
      requestSessionHydration: s.requestSessionHydration,
      retrySessionHydration: s.retrySessionHydration,
      setHistoryNavigationTarget: s.setHistoryNavigationTarget,
      removePermissionRequest: s.removePermissionRequest,
      openReviewDiff: s.openReviewDiff,
      requestChatInjection: s.requestChatInjection,
      draftStartMode: s.draftStartMode,
      setDraftStartMode: s.setDraftStartMode,
    }))
  );
  const session = useAppStore((s) => (sessionId ? s.sessions[sessionId] ?? null : null));
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const pendingStart = useAppStore((s) => s.pendingStart);
  const computerUsePreviewSessionId = useAppStore((s) => s.computerUsePreviewSessionId);
  const scrollPositionKey = sessionId ? getChatScrollPositionKey(paneId, sessionId) : null;
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const scrollUpdateStateRef = useRef<{ key: string; messageCount: number; bottom: number } | null>(null);
  const shouldStickToBottomRef = useRef(true);
  const scrollHeightBeforeLoadRef = useRef<number>(0);
  const historyHighlightTimerRef = useRef<number | null>(null);
  const [highlightedHistoryAnchor, setHighlightedHistoryAnchor] = useState<string | null>(null);
  // A tool call to open inside the work group that holds it. Named by session
  // and tool call, not by position, and dropped once the group has run it.
  const [workReveal, setWorkReveal] = useState<{ sessionId: string; toolUseId: string; nonce: number } | null>(null);
  const permissionQueue = session?.permissionRequests || [];
  const activePermissionRequest = permissionQueue[0] || null;
  const attention = session?.provider === 'codex' && !session.isDraft && !session.device &&
    !session.readOnly && !approvalsOnly ? session.codexAttention : undefined;
  const [selection, select] = useState<{ uuid: string; collapsed: boolean }>();
  const selected = attention?.find(item => item.uuid === selection?.uuid);
  const current = selected ?? attention?.find(item => item.question.turnId === session?.activeCodexTurnId)
    ?? attention?.[0];
  const collapsed = !!selected && !!selection?.collapsed;
  const displayedQuestionId = activePermissionRequest || collapsed ? undefined : current?.uuid;
  const newest = attention?.at(-1)?.uuid;
  const previousNewest = useRef(newest);
  useLayoutEffect(() => {
    // A collapsed panel must not hide a new request. Leave an expanded
    // answer in place while the person may be typing in it.
    if (collapsed && newest && newest !== previousNewest.current) select({ uuid: newest, collapsed: false });
    previousNewest.current = newest;
  }, [collapsed, newest]);
  const target = useAppStore(s => s.attentionTarget);
  useLayoutEffect(() => {
    if (!target || target.sessionId !== sessionId || !isActive || approvalsOnly) return;
    if (!attention?.some(item => item.uuid === target.messageId)) return;
    select({ uuid: target.messageId, collapsed: false });
    useAppStore.setState({ attentionTarget: undefined });
  }, [target, sessionId, isActive, approvalsOnly, attention]);

  const activePlanMessage = useMemo(() => {
    if (!session || session.provider !== 'codex' || session.status !== 'running') {
      return null;
    }
    // Plans are turn-scoped: only the running turn's plan may dock on the
    // composer. Matching against the active turn id (recorded from
    // `turn/started`) keeps a steered turn's plan alive while evicting the
    // previous turn's completed plan the moment a new turn begins.
    const activeTurnId = session.activeCodexTurnId;
    if (!activeTurnId) {
      return null;
    }
    for (let index = session.messages.length - 1; index >= 0; index -= 1) {
      const message = session.messages[index];
      if (
        message?.type === 'plan_update' &&
        message.steps.length > 0 &&
        message.turnId === activeTurnId
      ) {
        return message;
      }
    }
    return null;
  }, [session?.messages, session?.provider, session?.status, session?.activeCodexTurnId]);

  useEffect(ensureBotsLoaded, []);
  const bot = useBotOfSession(sessionId);
  const owner = useBotOfTask(sessionId);
  const loadingBots = useBotStore(state => !state.loaded);
  const isMainBotChat = useAppStore(state => Boolean(sessionId) && state.mainBotSessionId === sessionId)
    || session?.botConversationId === MAIN_BOT_ROLE;
  const isBotChat = Boolean(bot || (loadingBots && session?.botConversationId && !isMainBotChat));
  const author = isMainBotChat ? manager : bot ?? owner ?? (loadingBots ? session?.replyBot : undefined);
  const pendingText = author && session?.status === 'running' ? session.streaming.pendingText : undefined;

  const { partialMessage, partialThinking, isStreaming: showPartialMessage } = useMemo(() => {
    if (!session) {
      return { partialMessage: '', partialThinking: '', isStreaming: false };
    }

    return {
      partialMessage: session.streaming.text || pendingText || '',
      partialThinking: session.streaming.thinking,
      isStreaming: session.streaming.isStreaming || Boolean(pendingText),
    };
  }, [session?.streaming.text, session?.streaming.thinking, session?.streaming.isStreaming, pendingText]);

  const streamingAssistantText = useMemo(() => {
    if (!session) return '';
    for (let i = session.messages.length - 1; i >= 0; i -= 1) {
      const message = session.messages[i];
      if (message.type !== 'assistant' || message.streaming !== true || message.parentToolUseId) {
        continue;
      }
      return getMessageContentBlocks(message)
        .filter((block): block is ContentBlock & { type: 'text' } => block.type === 'text')
        .map((block) => block.text || '')
        .join('\n');
    }
    return '';
  }, [session?.messages]);

  const { toolStatusMap, toolResultsMap } = useMemo(() => {
    const statusMap = new Map<string, ToolStatus>();
    const resultsMap = new Map<string, ToolResultBlock>();
    if (!session) return { toolStatusMap: statusMap, toolResultsMap: resultsMap };

    for (const msg of session.messages) {
      if (msg.type !== 'assistant' && msg.type !== 'user') continue;
      for (const block of getMessageContentBlocks(msg)) {
        const normalizedUse = normalizeToolUseBlock(block);
        if (normalizedUse) {
          if (!statusMap.has(normalizedUse.id)) {
            statusMap.set(normalizedUse.id, 'pending');
          }
          continue;
        }
        const normalizedResult = normalizeToolResultBlock(block);
        if (normalizedResult) {
          statusMap.set(
            normalizedResult.tool_use_id,
            normalizedResult.is_error ? 'error' : 'success'
          );
          resultsMap.set(normalizedResult.tool_use_id, {
            type: 'tool_result',
            tool_use_id: normalizedResult.tool_use_id,
            content: normalizedResult.content,
            displayContent: normalizedResult.displayContent,
            is_error: normalizedResult.is_error,
            execution: {
              ...(msg.createdAt != null ? { completedAt: msg.createdAt } : {}),
              ...normalizedResult.execution,
            },
            ...(normalizedResult.images ? { images: normalizedResult.images } : {}),
            ...(normalizedResult.mediaRefs ? { mediaRefs: normalizedResult.mediaRefs } : {}),
          });
        }
      }
    }

    return { toolStatusMap: statusMap, toolResultsMap: resultsMap };
  }, [session?.messages]);

  const toolLiveOutputMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const [id, text] of Object.entries(session?.toolLiveOutput || {})) {
      map.set(id, text);
    }
    return map;
  }, [session?.toolLiveOutput]);

  const subagentMessagesByParent = useMemo(
    () => (session ? groupSubagentMessagesByParent(session.messages) : new Map<string, StreamMessage[]>()),
    [session?.messages]
  );

  // Design messages name their style where it first applies and where it changes.
  const designStyleLabels = useMemo(() => {
    const labels = new Map<StreamMessage, string>();
    if (!session) return labels;
    for (const [index, label] of designStyleTags(session.messages)) labels.set(session.messages[index], label);
    return labels;
  }, [session?.messages]);

  // Claude's task calls across the main thread, so a turn that only updates
  // tasks created earlier still shows the whole list.
  const sessionTaskCalls = useMemo(
    () => (session ? collectSessionTaskCalls(
            session.messages.filter(
              (message): message is Extract<StreamMessage, { type: 'assistant' }> =>
                message.type === 'assistant' && !message.parentToolUseId
            )
          ) : []),
    [session?.messages]
  );

  const hasRunningTool = useMemo(
    () => (session ? hasRunningToolInMessages(session.messages, toolStatusMap) : false),
    [session?.messages, toolStatusMap]
  );

  const turnPhase = useMemo(() => {
    if (!session) return 'complete' as const;

    const isRunning = session.status === 'running';
    const isStreaming = showPartialMessage || streamingAssistantText.length > 0;

    return deriveTurnPhase(session.messages, isRunning, hasRunningTool, isStreaming);
  }, [session?.messages, session?.status, hasRunningTool, showPartialMessage, streamingAssistantText]);

  // The latest prompt bubble, steered or not: the transcript splits the work
  // at every bubble, so the live segment starts here.
  const lastUserPromptIndex = useMemo(() => {
    if (!session) return -1;
    for (let i = session.messages.length - 1; i >= 0; i -= 1) {
      if (session.messages[i]?.type === 'user_prompt') {
        return i;
      }
    }
    return -1;
  }, [session?.messages]);

  // The prompt that opened the latest turn (a steered prompt joins that
  // turn): the one Edit replaces.
  const lastTurnOpenerIndex = useMemo(() => {
    if (!session) return -1;
    for (let i = session.messages.length - 1; i >= 0; i -= 1) {
      if (opensTurn(session.messages[i])) {
        return i;
      }
    }
    return -1;
  }, [session?.messages]);

  const hasStartedFinalAnswer = useMemo(() =>
    session?.messages.slice(lastUserPromptIndex + 1).some((message) =>
      message.type === 'assistant' && !message.parentToolUseId && getAssistantPhase(message) === 'final_answer'
    ) ?? false,
  [session?.messages, lastUserPromptIndex]);

  // Fallback for providers whose manual command precedes the start hook.
  // Once a compaction activity arrives, the timeline owns its live status.
  const isCompacting = useMemo(() => {
    if (!session || session.status !== 'running') return false;
    for (let i = session.messages.length - 1; i >= 0; i -= 1) {
      const message = session.messages[i];
      if (!message) continue;
      if (message.type === 'system' && message.subtype === 'compact_status') {
        return message.status === 'started';
      }
      if (message.type === 'system' && message.subtype === 'compact_boundary') {
        return false;
      }
      if (message.type === 'user_prompt') {
        if (message.steer) continue;
        return /^\/compact\b/.test((message.prompt || '').trim());
      }
    }
    return false;
  }, [session?.messages, session?.status]);

  // Retry status is independent of the trace/footer and clears on actual output,
  // not on a transport start/stop event or interleaved subagent activity.
  const apiRetry = session?.status === 'running' ? session.streaming.retry : undefined;
  const workingLabel = isCompacting ? 'Compacting context' : 'Working';

  // ── Rewind (claude + bubble) ────────────────────────────────────────────
  const [rewindTarget, setRewindTarget] = useState<RewindTarget | null>(null);

  // Resolve the display user_prompt to a provider rewind anchor. Claude uses
  // the SDK user message (uuid-bearing) that follows the user_prompt; Bubble
  // uses the user_prompt's ordinal among user prompts (the SDK anchors by the
  // same chronological order).
  const resolveRewindTarget = useCallback(
    (userPromptIndex: number): RewindTarget | null => {
      if (!sessionId || !session) return null;
      const promptMessage = session.messages[userPromptIndex];
      // A steered prompt joined a running turn: no checkpoint opens there.
      if (promptMessage?.type !== 'user_prompt' || promptMessage.steer) return null;
      // The main bot's agent may have started afresh mid-conversation, and what it handed out is not taken back.
      if (useAppStore.getState().mainBotSessionId === sessionId) return null;

      if (session.provider === 'bubble') {
        let ordinal = 0;
        for (let index = 0; index <= userPromptIndex; index += 1) {
          if (session.messages[index]?.type === 'user_prompt') ordinal += 1;
        }
        return {
          sessionId,
          provider: 'bubble',
          anchorIndex: ordinal - 1,
          anchorPrompt: promptMessage.prompt || '',
          promptPreview: promptMessage.prompt || '',
        };
      }

      if (session.provider !== 'claude') return null;
      const anchorMessageId = findClaudeRewindAnchor(session.messages, userPromptIndex);
      return anchorMessageId
        ? { sessionId, provider: 'claude', anchorMessageId, promptPreview: promptMessage.prompt || '' }
        : null;
    },
    [session, sessionId]
  );

  // `/rewind` in the composer opens the dialog for the latest user message.
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ sessionId?: string }>).detail;
      if (!detail || detail.sessionId !== sessionId) return;
      if (!session || session.status === 'running') return;
      for (let index = session.messages.length - 1; index >= 0; index -= 1) {
        if (!opensTurn(session.messages[index])) continue;
        const target = resolveRewindTarget(index);
        if (target) {
          setRewindTarget(target);
          return;
        }
      }
      toast.error('No rewindable message found in this session.');
    };
    window.addEventListener('aegis-rewind-open', handler);
    return () => window.removeEventListener('aegis-rewind-open', handler);
  }, [resolveRewindTarget, session, sessionId]);
  // Where the turn that may be running begins: the latest prompt bubble, or
  // the start of a turn the agent took up by itself after it. The live trace
  // and its timer count from there, not from a prompt answered long before.
  const activeTurnStartIndex = useMemo(
    () => (session ? findActiveTurnStartIndex(session.messages) : -1),
    [session?.messages]
  );
  const activeTurnStartedAt = useMemo(() => {
    if (!session || activeTurnStartIndex < 0) {
      return undefined;
    }
    const createdAt = (session.messages[activeTurnStartIndex] as { createdAt?: unknown })?.createdAt;
    return typeof createdAt === 'number' && Number.isFinite(createdAt) ? createdAt : undefined;
  }, [activeTurnStartIndex, session?.messages]);

  // Keep delta text outside the expensive history projection. Once a
  // snapshot arrives, render it in the same column until the provider
  // reports a tool, explicit commentary or the end of this turn.
  const liveBotProse = author && session?.status === 'running' && !hasRunningTool &&
    !partialThinking && !apiRetry && !permissionQueue.length && !hasStartedFinalAnswer
    ? partialMessage.trim() ? 'draft' : 'message'
    : undefined;
  const timelineItems = useMemo(
    () =>
      session
        ? deriveTranscriptTimelineItems(session.messages, {
            activeTurnStartIndex,
            liveBotProse,
            displayedQuestionId,
            sessionRunning: session.status === 'running',
            groupAntigravityContinuations: session.provider === 'antigravity',
          })
        : [],
    [activeTurnStartIndex, liveBotProse, displayedQuestionId, session?.messages, session?.provider, session?.status]
  );
  // Each work group's disclosure names, recomputed only when the transcript changes.
  const disclosureScopes = useMemo(() => {
    const scopes = new Map<string, WorkDisclosureScope>();
    const messages = session?.messages;
    if (!messages) return scopes;
    for (const item of timelineItems) {
      if (item.type === 'work') scopes.set(item.group.id, workDisclosureScope(sessionId, messages, item.group.originalIndices));
    }
    return scopes;
  }, [session?.messages, sessionId, timelineItems]);
  // The turn's trace before any of its messages land shares the scope it gets once they do,
  // so a fold the reader opened stays open.
  const streamingDisclosureScope = useMemo(
    () => (session?.messages && lastUserPromptIndex >= 0
      ? workDisclosureScope(sessionId, session.messages, [lastUserPromptIndex]).scope
      : `${sessionId}:${lastUserPromptIndex}`),
    [lastUserPromptIndex, session?.messages, sessionId]
  );
  const activeTimelineWorkId = useMemo(() => {
    for (let index = timelineItems.length - 1; index >= 0; index -= 1) {
      const item = timelineItems[index];
      if (item?.type === 'work' && item.active) {
        return item.group.id;
      }
    }
    return null;
  }, [timelineItems]);
  const hasActiveTimelineWork = useMemo(
    () => Boolean(activeTimelineWorkId),
    [activeTimelineWorkId]
  );

  const pictureScope = useMemo(() => pictureScopes(session?.messages ?? [], isMainBotChat), [session?.messages, isMainBotChat]);
  const sessionHasGeneratedMedia = useMemo(
    () => (session ? extractGeneratedMediaFromMessages(session.messages).length > 0 : false),
    [session?.messages]
  );

  const { turns, changeRecordByToolUseId, changeRecordsByToolUseId } = useMemo(
    () =>
      session
        ? buildTurnChangeContext(session.messages, [session.cwd, session.agentWorktreePath])
        : {
            turns: [] as TurnChangeSummary[],
            changeRecordByToolUseId: new Map<string, ChangeRecord>(),
            changeRecordsByToolUseId: new Map<string, ChangeRecord[]>(),
          },
    [session?.messages, session?.cwd, session?.agentWorktreePath]
  );

  // Defer the ACTIVE turn's changes card while a background subagent Task from
  // that turn is still unresolved — its edits are still streaming in, so the
  // card would be premature (and would double once the Task lands). Historical
  // turns are complete by definition and render as always; a stopped/errored
  // session renders too (its pending Tasks are dead — see
  // hasUnresolvedActiveTurnTasks). Shares the predicate with the composer's
  // effectively-busy state.
  const activeTurnHasPendingTasks = useMemo(
    () => (session ? hasUnresolvedActiveTurnTasks(session.status, session.messages) : false),
    [session?.status, session?.messages]
  );

  // Every turn's message range, one per user prompt (turns above only lists
  // those that changed files).
  const turnRanges = useMemo(() => {
    const ranges: { firstMessageIndex: number; lastMessageIndex: number }[] = [];
    const messages = session?.messages ?? [];
    let start = 0;
    messages.forEach((message, index) => {
      if (opensTurn(message) && index > start) {
        ranges.push({ firstMessageIndex: start, lastMessageIndex: index - 1 });
        start = index;
      }
    });
    if (messages.length > start) ranges.push({ firstMessageIndex: start, lastMessageIndex: messages.length - 1 });
    return ranges;
  }, [session?.messages]);

  // The main bot's conversation draws handed-out work its own way: a chip per
  // started task under the message that opened the turn (while the turn runs
  // and after), and no trace row for what the bot does on the way to its
  // answer (isMainBotQuietWork): it reads as a chat, not as an agent's trace.
  /** Keyed by the index of the message that opens the turn; -1 when that message is not loaded. */
  const taskChipsByOpener = useMemo(() => {
    const map = new Map<number, TaskCardCall[]>();
    if (!session || !isMainBotChat) return map;
    for (const turn of turnRanges) {
      const started = taskCardCallsInMessages(
        session.messages.slice(turn.firstMessageIndex, turn.lastMessageIndex + 1),
        toolResultsMap
      ).filter((call) => mainBotToolKind(call.toolName) === 'start' && !call.failed);
      if (!started.length) continue;
      const opener = opensTurn(session.messages[turn.firstMessageIndex]) ? turn.firstMessageIndex : -1;
      map.set(opener, [...(map.get(opener) ?? []), ...started]);
    }
    return map;
  }, [isMainBotChat, session?.messages, toolResultsMap, turnRanges]);
  const quietWork = useMemo(() => {
    const ids = new Set<string>();
    if (!isMainBotChat) return ids;
    for (const item of timelineItems) {
      const group = item.type === 'work' ? item.group : item.inlineWorkGroup;
      if (group && isMainBotQuietWork(group.messages, toolResultsMap)) ids.add(group.id);
    }
    return ids;
  }, [isMainBotChat, timelineItems, toolResultsMap]);
  // The main bot's conversation is the one that is never left for a new one,
  // and so is a bot's own: they run on for days, and a divider names the day
  // and the time above the first thing drawn on each day, and again where the
  // conversation picks up after a quiet hour. Rows that draw nothing name none.
  const replies = useMemo(
    () => author && session ? botReplies(session.messages, timelineItems, isMainBotChat, session.status === 'running', session.updatedAt) : null,
    [author, session?.messages, session?.status, session?.updatedAt, timelineItems, isMainBotChat]
  );

  // Reading a utility tab does not activate its session in the main workspace.
  const inFront = useWindowInFront();
  const unread = useSessionOrganizationStore(s => sessionId && s.sessions[sessionId]?.unread);
  useEffect(() => {
    if (!paneId.startsWith('task:') || !sessionId || !isActive || !inFront || !session?.hydrated || !unread) return;
    void changeSessionOrganization({ kind: 'unread', sessionId, unread: false }).catch(error => toast.error(String(error)));
  }, [paneId, sessionId, isActive, inFront, session?.hydrated, unread]);
  const dayByTimelineIndex = useMemo(() => {
    if (!isMainBotChat && !isBotChat) return new Map<number, number>();
    return timeStarts(timelineItems.map((item, index) => {
      if (item.type === 'work') return quietWork.has(item.group.id) && !item.active ? undefined : item.group.messages[0]?.createdAt;
      const message = item.message;
      if (message.type === 'assistant') return message.createdAt;
      if (message.type === 'system') return message.subtype === 'context_refreshed' ? message.createdAt : undefined;
      if (message.type !== 'user_prompt' || message.workflowPrompt === 'event') return undefined;
      return message.workflowPrompt === 'follow-up' && isDeliveredResultLabel(message.prompt) && !replies?.after.has(index) ? undefined : message.createdAt;
    }));
  }, [isMainBotChat, isBotChat, timelineItems, quietWork, replies]);
  const firstDayIndex = dayByTimelineIndex.keys().next().value;
  // The first message of a task: when a bot does the task, the line above it says who gave it.
  const firstPromptIndex = useMemo(() => {
    const first = timelineItems.find((item) => item.type !== 'work' && item.message.type === 'user_prompt' && !item.message.workflowPrompt);
    return first && first.type !== 'work' ? first.originalIndex : -1;
  }, [timelineItems]);

  // Where each finished turn ends in the timeline: its result cards (files
  // changed, designs written) go there, after the final reply.
  const turnEndByTimelineIndex = useMemo(() => {
    const map = new Map<number, { firstMessageIndex: number; lastMessageIndex: number }>();
    if (turnRanges.length === 0 || timelineItems.length === 0) {
      return map;
    }

    // Only the final turn summary can be the active turn: buildTurnChangeContext
    // flushes it through the last message, while historical turns end just
    // before the next user_prompt.
    const lastMessageIndex = (session?.messages.length ?? 0) - 1;

    let activeWorkLastMessageIndex: number | null = null;
    if (activeTimelineWorkId) {
      for (const item of timelineItems) {
        if (item.type === 'work' && item.group.id === activeTimelineWorkId) {
          const indices = item.group.originalIndices;
          activeWorkLastMessageIndex = indices[indices.length - 1] ?? null;
          break;
        }
      }
    }

    for (const turn of turnRanges) {
      if (activeTurnHasPendingTasks && turn.lastMessageIndex >= lastMessageIndex) {
        continue;
      }
      if (
        activeWorkLastMessageIndex !== null &&
        turn.lastMessageIndex >= activeWorkLastMessageIndex
      ) {
        continue;
      }
      let lastIdx = -1;
      for (let i = 0; i < timelineItems.length; i += 1) {
        const item = timelineItems[i];
        const lastOrig =
          item.type === 'work'
            ? item.group.originalIndices[item.group.originalIndices.length - 1]
            : item.originalIndex;
        if (lastOrig <= turn.lastMessageIndex) {
          lastIdx = i;
        } else {
          break;
        }
      }
      if (lastIdx >= 0) {
        map.set(lastIdx, turn);
      }
    }
    return map;
  }, [turnRanges, timelineItems, activeTimelineWorkId, activeTurnHasPendingTasks, session?.messages.length]);
  // Antigravity announces a resumed run before its trace or reply reaches the
  // timeline. The cumulative diff belongs below that reply once the run ends.
  const pendingDiffEndIndex = session?.provider === 'antigravity'
    && (session.status === 'running' || session.status === 'stopping')
    ? session.messages.length - 1
    : null;
  const turnCardByTimelineIndex = useMemo(() => {
    const map = new Map<number, TurnChangeSummary>();
    for (const [index, range] of turnEndByTimelineIndex) {
      if (range.lastMessageIndex === pendingDiffEndIndex) continue;
      const turn = turns.find((t) => t.lastMessageIndex === range.lastMessageIndex);
      if (turn && turn.totalFiles > 0) map.set(index, turn);
    }
    return map;
  }, [turnEndByTimelineIndex, turns, pendingDiffEndIndex]);
  const designCardsByTimelineIndex = useMemo(() => {
    // What a turn made on the design canvas and in the person's pages: both lead its answer.
    const map = new Map<number, { designs: DesignTurnChange[]; pages: PageTurnChange[] }>();
    if (!session) return map;
    for (const [index, turn] of turnEndByTimelineIndex) {
      const turnMessages = session.messages.slice(turn.firstMessageIndex, turn.lastMessageIndex + 1);
      const changes = designChangesInMessages(turnMessages, toolResultsMap);
      const pageChanges = pageChangesInMessages(turnMessages, toolResultsMap);
      if (!changes.length && !pageChanges.length) continue;
      // The row leads the turn's answer, which may be followed by its result message.
      let at = index;
      for (let i = index; i >= 0; i -= 1) {
        const item = timelineItems[i];
        if (item.type !== 'message') continue;
        if (item.originalIndex < turn.firstMessageIndex) break;
        if (item.assistantPresentation === 'answer') {
          at = i;
          break;
        }
      }
      map.set(at, { designs: changes, pages: pageChanges });
    }
    return map;
  }, [turnEndByTimelineIndex, timelineItems, session?.messages, toolResultsMap]);

  // Follow-up tasks a finished turn proposed: shown after its answer, not where the call was made.
  const followUpCardsByTimelineIndex = useMemo(() => {
    const map = new Map<number, FollowUpCall[]>();
    if (!session) return map;
    for (const [index, turn] of turnEndByTimelineIndex) {
      const calls = followUpCallsInMessages(
        session.messages.slice(turn.firstMessageIndex, turn.lastMessageIndex + 1),
        toolResultsMap
      );
      if (calls.length) map.set(index, calls);
    }
    return map;
  }, [turnEndByTimelineIndex, session?.messages, toolResultsMap]);

  // Work a finished turn handed to sessions: its rows go after the answer too,
  // so they sit between "handed out" and the result that comes back.
  const taskCardsByTimelineIndex = useMemo(() => {
    const map = new Map<number, TaskCardCall[]>();
    if (!session) return map;
    for (const [index, turn] of turnEndByTimelineIndex) {
      const calls = taskCardCallsInMessages(
        session.messages.slice(turn.firstMessageIndex, turn.lastMessageIndex + 1),
        toolResultsMap
      );
      if (calls.length) map.set(index, calls);
    }
    return map;
  }, [turnEndByTimelineIndex, session?.messages, toolResultsMap]);
  // A delta is drawn after the timeline, then becomes a message inside it.
  // Keep the latest turn's status receipts in one slot after both, even when
  // a result advances the timeline end again. Keep mixed actions in order.
  const lastIndex = timelineItems.length - 1;
  const trailingStatusIndex = isMainBotChat &&
    turnEndByTimelineIndex.get(lastIndex)?.lastMessageIndex === (session?.messages.length ?? 0) - 1 &&
    taskCardsByTimelineIndex.get(lastIndex)?.some(call => mainBotToolKind(call.toolName) === 'status')
    ? lastIndex : -1;

  function renderTurnActions(index: number) {
    const calls = taskCardsByTimelineIndex.get(index);
    const followUps = followUpCardsByTimelineIndex.get(index);
    if (!calls && !followUps) return null;
    return (
      <>
        {calls && foldMainBotWaitCards(calls, (call) =>
          isStartSessionToolName(call.toolName) ? (
            <SubSessionCard key={call.toolUseId} toolUseId={call.toolUseId} input={call.input}
              resultText={call.resultText} failed={call.failed} />
          ) : (
            <MainBotTaskLine key={call.toolUseId} toolName={call.toolName} input={call.input}
              resultText={call.resultText} failed={call.failed} pending={call.resultText === null && !call.failed} />
          )
        )}
        {followUps?.map((call) => <FollowUpCard key={call.toolUseId} {...call} />)}
      </>
    );
  }

  const finishedTurns = useMemo(() => [...turnEndByTimelineIndex.values()], [turnEndByTimelineIndex]);
  /** The finished turns that have such rows, by where each ends in the timeline. */
  const taskCardTurns = useMemo(
    () => [...turnEndByTimelineIndex].filter(([index]) => taskCardsByTimelineIndex.has(index)),
    [turnEndByTimelineIndex, taskCardsByTimelineIndex],
  );

  const copyPlacementByTimelineIndex = useMemo(() => {
    const actionTextByCardIndex = new Map<number, string>();
    const hiddenMessageIndices = new Set<number>();

    for (const [cardIndex, turn] of turnCardByTimelineIndex) {
      for (let index = cardIndex; index >= 0; index -= 1) {
        const item = timelineItems[index];
        if (!item) continue;

        const originalIndices =
          item.type === 'work'
            ? item.group.originalIndices
            : [item.originalIndex];
        const itemIsInTurn = originalIndices.some(
          (originalIndex) =>
            originalIndex >= turn.firstMessageIndex &&
            originalIndex <= turn.lastMessageIndex
        );
        if (!itemIsInTurn) {
          continue;
        }
        if (item.type !== 'message' || item.message.type !== 'assistant') {
          continue;
        }
        if (item.assistantPresentation === 'progress' || item.message.streaming === true) {
          continue;
        }

        const markdownToCopy = getAssistantMarkdownToCopy(item.message);
        if (!markdownToCopy.trim() || item.completedGoals?.length) {
          continue;
        }

        actionTextByCardIndex.set(cardIndex, markdownToCopy);
        hiddenMessageIndices.add(index);
        break;
      }
    }

    // A turn that handed work to sessions is not the last word on it: the
    // result comes back under the rows. No copy button between the two.
    for (const [cardIndex, turn] of taskCardTurns) {
      actionTextByCardIndex.delete(cardIndex);
      for (let index = cardIndex; index >= 0; index -= 1) {
        const item = timelineItems[index];
        if (!item) continue;
        const first = item.type === 'work' ? item.group.originalIndices[0] : item.originalIndex;
        if (first < turn.firstMessageIndex) break;
        if (item.type === 'message' && item.message.type === 'assistant') hiddenMessageIndices.add(index);
      }
    }

    // The main bot answering one report after another, with nothing typed in
    // between, reads as one stretch: the copy button comes after its last word.
    if (isMainBotChat) {
      let lastAnswer = -1;
      for (let index = 0; index < timelineItems.length; index += 1) {
        const item = timelineItems[index];
        if (item.type !== 'message') continue;
        if (item.message.type === 'assistant') {
          if (item.assistantPresentation !== 'progress') lastAnswer = index;
        } else if (item.message.type === 'user_prompt') {
          if (lastAnswer >= 0 && item.message.workflowPrompt === 'follow-up' && isDeliveredResultLabel(item.message.prompt)) hiddenMessageIndices.add(lastAnswer);
          lastAnswer = -1;
        }
      }
    }

    return { actionTextByCardIndex, hiddenMessageIndices };
  }, [timelineItems, turnCardByTimelineIndex, taskCardTurns, isMainBotChat]);

  const handleOpenDiff = useCallback((
    record: ChangeRecord,
    scope?: { records: ChangeRecord[]; label?: string; turnKey?: string }
  ) => {
    const turn = turns.find((entry) => entry.records.some((candidate) => candidate.id === record.id));
    if (turn) {
      openReviewDiff(buildReviewTurnSelection(turn, sessionId, record));
      return;
    }

    openReviewDiff({
      source: {
        kind: 'turn',
        turnKey: scope?.turnKey || `record:${record.id}`,
        label: scope?.label || 'Selected file changes',
        sessionId,
      },
      records: scope?.records || [record],
      selectedRecordId: record.id,
      selectedFilePath: record.filePath,
    });
  }, [openReviewDiff, sessionId, turns]);

  const turnDiffContextValue = useMemo<TurnDiffContextValue>(
    () => ({
      changeRecordByToolUseId,
      changeRecordsByToolUseId,
      onOpenDiff: handleOpenDiff,
    }),
    [changeRecordByToolUseId, changeRecordsByToolUseId, handleOpenDiff]
  );

  // Loaded turns feeding the outline rail; the rail merges these with its
  // full-history index so fresh prompts, streaming replies, and just-edited
  // files show up without a refetch. The main bot's conversation never ends,
  // so a tick per prompt would pack into a solid bar: it has no outline.
  const showOutline = !isMainBotChat;
  const outlineLivePrompts = useMemo<SessionUserPromptSummary[]>(
    () => (showOutline ? buildSessionUserPromptSummaries(session?.messages || []) : []),
    [session?.messages, showOutline]
  );

  // A target naming a tool call lands on the work group that holds the call.
  const historyNavigationWorkGroupId = useMemo(() => {
    const toolUseId = historyNavigationTarget?.toolUseId;
    if (!sessionId || !toolUseId || historyNavigationTarget.sessionId !== sessionId) return null;
    return findWorkGroupWithToolCall(timelineItems, toolUseId)?.group.id ?? null;
  }, [historyNavigationTarget, sessionId, timelineItems]);

  const historyNavigationAnchor = useMemo(() => {
    if (!sessionId || !historyNavigationTarget || historyNavigationTarget.sessionId !== sessionId) {
      return null;
    }

    if (historyNavigationTarget.messageId) {
      const match = timelineItems.find(item => item.type === 'message' && item.message.type === 'assistant' &&
        item.message.uuid === historyNavigationTarget.messageId);
      return match?.type === 'message' ? String(match.originalIndex) : null;
    }
    if (historyNavigationTarget.toolUseId) {
      const item = findTimelineItemWithToolCall(timelineItems, historyNavigationTarget.toolUseId);
      if (item) return String(item.type === 'work' ? item.group.originalIndices[0] : item.originalIndex);
    }

    const { messageCreatedAt } = historyNavigationTarget;
    if (typeof messageCreatedAt !== 'number') return null;
    for (const item of timelineItems) {
      if (item.type === 'message' && item.message.createdAt === messageCreatedAt) {
        return String(item.originalIndex);
      }

      if (
        item.type === 'work' &&
        item.group.messages.some((message) => message.createdAt === messageCreatedAt)
      ) {
        return String(item.group.originalIndices[0]);
      }
    }

    return null;
  }, [historyNavigationTarget, sessionId, timelineItems]);

  // The group the pending reveal belongs to; a reveal for another session, or
  // for a call no group holds any more, has nothing to run.
  const workRevealGroupId = useMemo(() => {
    if (!workReveal || workReveal.sessionId !== sessionId) return null;
    return findWorkGroupWithToolCall(timelineItems, workReveal.toolUseId)?.group.id ?? null;
  }, [sessionId, timelineItems, workReveal]);
  useEffect(() => {
    if (workReveal && !workRevealGroupId) setWorkReveal(null);
  }, [workReveal, workRevealGroupId]);
  const settleWorkReveal = useCallback((nonce: number) => {
    setWorkReveal((current) => (current?.nonce === nonce ? null : current));
  }, []);

  const historyNavigationPending =
    !!historyNavigationTarget &&
    historyNavigationTarget.sessionId === sessionId &&
    !historyNavigationAnchor;

  const streamingWorkstreamModel = useMemo(
    () => {
      if (hasActiveTimelineWork || hasStartedFinalAnswer) {
        return null;
      }
      return createStreamingWorkstreamModel({
        // Plain Bot deltas share the answer column. Tool and thinking
        // traces still own their native status line.
        partialText: liveBotProse ? '' : partialMessage,
        partialThinking,
        retrying: Boolean(apiRetry),
        phase: turnPhase,
        startedAt: activeTurnStartedAt,
        permissionRequests: session?.permissionRequests || [],
      });
    },
    [
      liveBotProse,
      activeTurnStartedAt,
      hasActiveTimelineWork,
      hasStartedFinalAnswer,
      partialMessage,
      partialThinking,
      apiRetry,
      session?.permissionRequests,
      turnPhase,
    ]
  );
  const activeLiveTrace = useMemo(
    () => ({
      partialText: partialMessage,
      partialThinking,
      retrying: Boolean(apiRetry),
      permissionRequests: session?.permissionRequests || [],
    }),
    [partialMessage, partialThinking, apiRetry, session?.permissionRequests]
  );
  const shouldRenderStandalonePartial =
    !hasStartedFinalAnswer &&
    !hasActiveTimelineWork &&
    !streamingWorkstreamModel &&
    showPartialMessage &&
    (author ? Boolean(partialMessage.trim()) : partialMessage.length > 0);

  useEffect(() => {
    if (!sessionId || !session) {
      return;
    }

    if (!session.hydrated) {
      // Store-owned dedupe/retry (hydrationPending + bounded attempts) — a
      // per-component ref here never retried a failed request and left the
      // session unhydrated for the whole app run.
      requestSessionHydration(sessionId);
    }
  }, [session, sessionId, requestSessionHydration]);

  useLayoutEffect(() => {
    const container = scrollContainerRef.current;
    const count = session?.messages.length ?? 0;
    if (!container || !scrollPositionKey) {
      scrollUpdateStateRef.current = null;
      return;
    }

    const previous = scrollUpdateStateRef.current;
    const isNewScrollTarget = previous?.key !== scrollPositionKey;
    if (isNewScrollTarget) {
      restoreChatScrollPosition(scrollPositionKey, container);
      scrollHeightBeforeLoadRef.current = 0;
    } else if (count > previous.messageCount && scrollHeightBeforeLoadRef.current > 0) {
      const delta = container.scrollHeight - scrollHeightBeforeLoadRef.current;
      if (delta > 0) {
        container.scrollTop += delta;
      }
      scrollHeightBeforeLoadRef.current = 0;
    } else if (shouldStickToBottomRef.current) {
      // A tool event can commit before the browser dispatches the reader's
      // scroll event. Measure against the previous bottom so a tall incoming
      // reply alone never looks like the reader scrolled up.
      const movedAway = author && previous.bottom - container.scrollTop >= CHAT_SCROLL_BOTTOM_THRESHOLD_PX;
      if (!movedAway) container.scrollTop = container.scrollHeight;
    }

    rememberChatScrollPosition(scrollPositionKey, container);
    shouldStickToBottomRef.current = isNearScrollBottom(container);
    // The prepend anchor is cleared only by the branches that consumed or
    // invalidated it: this effect also re-runs on streaming deltas, and an
    // unconditional clear here wiped a pending anchor while its page load
    // was still in flight (the compensation then never ran).
    scrollUpdateStateRef.current = {
      key: scrollPositionKey,
      messageCount: count,
      bottom: container.scrollHeight - container.clientHeight,
    };
  }, [
    scrollPositionKey,
    session?.messages.length,
    session?.pendingPrompts?.length,
    // A status event can mount the signature and Working after the prompt.
    // Follow it only when this reader was already following the bottom.
    author ? session?.status : undefined,
    session?.streaming.isStreaming,
    partialMessage,
    partialThinking,
    streamingAssistantText,
    showPartialMessage,
  ]);

  const autoFillStateRef = useRef(initialAutoFillState());
  // Manual Load-earlier feedback: a prepended page can render zero new rows
  // (it merges into an existing collapsed work group), which would make the
  // button look broken — report the raw prepended count instead.
  const manualLoadBaselineRef = useRef<number | null>(null);
  const [manualLoadFeedback, setManualLoadFeedback] = useState<string | null>(null);

  useEffect(() => {
    scrollHeightBeforeLoadRef.current = 0;
    setHighlightedHistoryAnchor(null);
    autoFillStateRef.current = initialAutoFillState();
    manualLoadBaselineRef.current = null;
    setManualLoadFeedback(null);
  }, [sessionId]);

  useEffect(() => {
    if (session?.loadingMoreHistory) return;
    const baseline = manualLoadBaselineRef.current;
    if (baseline === null || !session) return;
    manualLoadBaselineRef.current = null;
    const added = session.messages.length - baseline;
    if (added > 0) {
      setManualLoadFeedback(`Loaded ${added} earlier ${added === 1 ? 'message' : 'messages'}`);
      const timer = window.setTimeout(() => setManualLoadFeedback(null), 2500);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [session, session?.loadingMoreHistory, session?.messages.length]);

  // Viewport fill: a page of tool-heavy history collapses into a few
  // "Show work" rows and can render shorter than the viewport — no
  // scrollbar means the scroll-driven loader below is unreachable. Keep
  // loading older pages until the transcript overflows, within the pure
  // helper's page/stall caps (past them the Load-earlier button takes over).
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || !sessionId || !session) return;
    const { load, nextState } = evaluateAutoFill(autoFillStateRef.current, {
      hydrated: session.hydrated,
      hasMoreHistory: session.hasMoreHistory === true,
      loadingMoreHistory: session.loadingMoreHistory === true,
      scrollHeight: container.scrollHeight,
      clientHeight: container.clientHeight,
      messageCount: session.messages.length,
      historyCursor: session.historyCursor ?? null,
    });
    autoFillStateRef.current = nextState;
    if (load) {
      scrollHeightBeforeLoadRef.current = container.scrollHeight;
      loadOlderSessionHistory(sessionId);
    }
  }, [
    sessionId,
    session,
    session?.hydrated,
    session?.messages.length,
    session?.hasMoreHistory,
    session?.loadingMoreHistory,
    session?.historyCursor,
    loadOlderSessionHistory,
  ]);

  const handleScroll = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container || !sessionId) return;

    if (scrollPositionKey) {
      rememberChatScrollPosition(scrollPositionKey, container);
      shouldStickToBottomRef.current = isNearScrollBottom(container);
    }

    if (!session?.hasMoreHistory || session?.loadingMoreHistory) return;
    if (container.scrollTop < 200) {
      scrollHeightBeforeLoadRef.current = container.scrollHeight;
      loadOlderSessionHistory(sessionId);
    }
  }, [
    loadOlderSessionHistory,
    scrollPositionKey,
    session?.hasMoreHistory,
    session?.loadingMoreHistory,
    sessionId,
  ]);

  const jumpToLatestTurn = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container || !scrollPositionKey) return;
    // An explicit jump supersedes a pending history lookup/prepend anchor.
    if (historyNavigationTarget?.sessionId === sessionId) {
      setHistoryNavigationTarget(null);
    }
    scrollHeightBeforeLoadRef.current = 0;
    shouldStickToBottomRef.current = true;
    container.scrollTo({ top: container.scrollHeight, behavior: 'instant' });
    rememberChatScrollPosition(scrollPositionKey, container);
  }, [historyNavigationTarget, scrollPositionKey, sessionId, setHistoryNavigationTarget]);


  useEffect(() => {
    if (!historyNavigationTarget || !sessionId || historyNavigationTarget.sessionId !== sessionId) {
      return;
    }

    if (!session?.hydrated) {
      return;
    }

    if (!historyNavigationAnchor) {
      // A call a subagent made (now loaded) lives in that subagent's trace.
      const { toolUseId } = historyNavigationTarget;
      const owningTask = toolUseId ? findToolCallMessage(session.messages, toolUseId)?.parentToolUseId : null;
      if (owningTask) {
        // A member call may only become available after paging in older history.
        // A trace tab would resolve against the main chat, not this member.
        if (approvalsOnly) {
          const seen = new Set([toolUseId]);
          let owner = owningTask;
          while (!seen.has(owner)) {
            seen.add(owner);
            const parent = findToolCallMessage(session.messages, owner)?.parentToolUseId;
            if (!parent) {
              setHistoryNavigationTarget({ sessionId, nonce: historyNavigationTarget.nonce, toolUseId: owner });
              return;
            }
            owner = parent;
          }
          setHistoryNavigationTarget(null);
          return;
        }
        setHistoryNavigationTarget(null);
        useAppStore.getState().openSubagentPanel(owningTask);
        return;
      }
      if (session.hasMoreHistory && !session.loadingMoreHistory) {
        if (scrollContainerRef.current) {
          scrollHeightBeforeLoadRef.current = scrollContainerRef.current.scrollHeight;
        }
        loadOlderSessionHistory(sessionId);
        return;
      }

      if (!session.hasMoreHistory && !session.loadingMoreHistory) {
        toast.error('Could not locate the selected message in session history.');
        setHistoryNavigationTarget(null);
      }
      return;
    }

    const selector = `[data-message-index="${historyNavigationAnchor}"]`;
    const messageEl = scrollContainerRef.current?.querySelector(selector);
    if (!messageEl) {
      return;
    }

    const { toolUseId } = historyNavigationTarget;
    if (toolUseId && historyNavigationWorkGroupId) {
      // The work group opens onto the call and points at it itself.
      setHistoryNavigationTarget(null);
      setWorkReveal({ sessionId, toolUseId, nonce: historyNavigationTarget.nonce });
      return;
    }

    messageEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const wantsHighlight = historyNavigationTarget.highlight !== false;
    setHistoryNavigationTarget(null);
    if (!wantsHighlight) {
      return;
    }
    setHighlightedHistoryAnchor(historyNavigationAnchor);

    if (historyHighlightTimerRef.current !== null) {
      window.clearTimeout(historyHighlightTimerRef.current);
    }

    historyHighlightTimerRef.current = window.setTimeout(() => {
      setHighlightedHistoryAnchor((current) => (current === historyNavigationAnchor ? null : current));
      historyHighlightTimerRef.current = null;
    }, 2400);
  }, [
    approvalsOnly,
    historyNavigationAnchor,
    historyNavigationWorkGroupId,
    historyNavigationTarget,
    loadOlderSessionHistory,
    session?.hasMoreHistory,
    session?.hydrated,
    session?.loadingMoreHistory,
    sessionId,
    setHistoryNavigationTarget,
  ]);

  useEffect(() => {
    return () => {
      if (historyHighlightTimerRef.current !== null) {
        window.clearTimeout(historyHighlightTimerRef.current);
      }
    };
  }, []);

  const handlePermissionResult = (toolUseId: string, result: PermissionResult) => {
    if (!sessionId) return;

    sendEvent({
      type: 'permission.response',
      payload: {
        sessionId,
        toolUseId,
        result,
      },
    });

    removePermissionRequest(sessionId, toolUseId);
  };

  // Stopping an async question's turn does not answer or decline it.
  const stopTurn = useCallback(() => {
    if (sessionId) sendEvent({ type: 'session.stop', payload: { sessionId } });
  }, [sessionId]);

  // Side chat panes (right-panel forks) are direct-conversation surfaces, not
  // new-task surfaces — they never use the New Thread landing.
  const isSideChatPane = paneId.startsWith('sidechat:');
  // Panes the workspace lays out have plain ids; a hosted one names its host.
  const isHostedPane = /^(sidechat|task|workflow-member|design-dock):/.test(paneId);
  // A freshly created draft thread with no messages shows the centered landing
  // (the composer alone, above the middle), matching the first-entry screen.
  // The main bot works across projects: its conversation has none to pick or change.
  const isMainBotPane = useAppStore((state) => Boolean(sessionId) && state.mainBotSessionId === sessionId);
  // Aegis's and every other bot's: a long chat, with no project to pick.
  const isBotPane = isMainBotPane || isBotChat;
  // Aegis's empty conversation asks once which agent it runs on, before its landing.
  useEffect(() => (isMainBotPane ? subscribeAppPreferences() : undefined), [isMainBotPane]);
  const mainBotAgentChosen = useAppPreferences((state) => state.mainBotAgentChosen);
  const preferencesLoaded = useAppPreferencesLoaded((state) => state.loaded);
  const showThreadStarter = Boolean(
    session &&
      !isSideChatPane &&
      session.scope !== 'dm' &&
      session.messages.length === 0 &&
      // Only treat an empty session as a fresh thread once we know it's actually
      // empty. Drafts/new sessions are created hydrated; an existing session that
      // hasn't loaded its history yet is hydrated=false with messages=[], and must
      // not flash the New Thread landing while its history is still loading (e.g.
      // right after dropping it into the Side Chat).
      session.hydrated &&
      session.status !== 'running' &&
      !session.readOnly &&
      !activePermissionRequest
  );
  // Observe actual layout, including hidden task tabs and visible split panes.
  const showSettings = useAppStore(s => s.showSettings);
  useLayoutEffect(() => {
    const node = scrollContainerRef.current;
    if (!node || !sessionId || approvalsOnly || showSettings || session?.readOnly || session?.provider !== 'codex') return;
    const update = (id: string | null) => window.electron.setCodexChatVisibility?.(paneId, id);
    let mounted = true;
    const observer = new IntersectionObserver(([entry]) => {
      if (mounted) update(entry.isIntersecting && node.checkVisibility({ visibilityProperty: true }) ? sessionId : null);
    });
    observer.observe(node);
    return () => { mounted = false; observer.disconnect(); update(null); };
  }, [sessionId, paneId, approvalsOnly, showSettings, session?.readOnly, session?.provider, showThreadStarter, isActive]);
  const showMainBotAgentSetup = isMainBotPane && showThreadStarter && preferencesLoaded && !mainBotAgentChosen;
  // Codex parity: an empty side chat shows a small centered ephemeral-chat
  // notice (icon + title + one-liner) above the always-pinned bottom composer
  // — the direct-chat empty state, not the New Task landing.
  const showSideChatEmptyState = Boolean(
    session &&
      isSideChatPane &&
      session.messages.length === 0 &&
      session.hydrated &&
      !activePermissionRequest
  );
  const threadStarterCwd = session?.projectCwd || session?.cwd || '';
  const threadStarterProject = threadStarterCwd
    ? threadStarterCwd.split('/').filter(Boolean).pop() || threadStarterCwd
    : '';
  // Both project controls retain this draft and its composer state.
  const switchDraftFolder = useCallback(
    (dir: string) => {
      if (!dir || dir === threadStarterCwd || !sessionId) return;
      openProjectNewChat(dir, sessionId);
    },
    [threadStarterCwd, sessionId]
  );
  const switchDraftToChat = useCallback(() => openNoProjectChat(sessionId), [sessionId]);
  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    const droppedSessionId = event.dataTransfer.getData('application/x-aegis-session-id');
    if (!droppedSessionId || !onDropSession) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    onDropSession(droppedSessionId);
  };

  return (
    <DesignLinkSessionContext.Provider value={sessionId}>
    <SessionSourcesHostContext.Provider value={!isHostedPane}>
    <div
      className={`relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden transition-colors ${
        isActive ? 'bg-[var(--chat-pane-surface)]' : 'bg-[var(--chat-pane-surface-muted)]'
      }`}
      onMouseDown={() => {
        if (!isActive && (sessionId || !onDropSession)) {
          onActivate();
        }
      }}
      onDragOver={(event) => {
        if (onDropSession) {
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
        }
      }}
      onDrop={handleDrop}
    >
      {dropHint ? (
        <div className="pointer-events-none absolute inset-6 z-10 flex items-center justify-center rounded-[var(--radius-2xl)] border-2 border-dashed border-[color-mix(in_srgb,var(--accent)_30%,transparent)] bg-[color-mix(in_srgb,var(--accent-light)_75%,transparent)] text-sm font-medium text-[var(--text-primary)]">
          {dropHint}
        </div>
      ) : null}

      {!session ? (
        <div className="flex flex-1 items-center justify-center p-8 text-center">
          <div className="max-w-sm">
            <div className="text-sm font-medium text-[var(--text-primary)]">Drop a conversation here</div>
            <div className="mt-2 text-sm text-[var(--text-muted)]">
              Drag a thread from the sidebar to open it in this pane.
            </div>
          </div>
        </div>
      ) : (
        <>
          {showHeader ? (
            <div className="flex h-9 items-center justify-between bg-[var(--bg-primary)] px-3">
              <div className="flex min-w-0 flex-1 items-center gap-2 text-[12px] text-[var(--text-secondary)]">
                {session.handoffSourceProvider ? (
                  <SessionHandoffProviderRoute
                    sourceProvider={session.handoffSourceProvider}
                    targetProvider={session.provider ?? 'claude'}
                  />
                ) : null}
                <SessionTitleActions session={session} className="font-medium text-[var(--text-primary)]" />
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {headerActions}
                {onClose ? (
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      onClose();
                    }}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]"
                    aria-label="Close pane"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
          {showMainBotAgentSetup ? (
            <MainBotAgentSetup />
          ) : showThreadStarter ? (
            <NewThreadLanding bot={isBotPane}>
              {/* One composer per draft: a draft's unsent or starting message is its own. */}
              <PromptInput
                key={sessionId ?? 'draft'}
                sessionId={sessionId}
                menuSide={isBotPane ? 'top' : 'bottom'}
                composerSurface="landing"
                leadingControls={composerControls}
                idlePlaceholder={isBotPane ? undefined : NEW_TASK_PLACEHOLDER}
                footer={isBotPane ? undefined : (
                  <ComposerContextPills
                    isNewTask={session.isDraft}
                    cwd={threadStarterCwd || null}
                    projectName={threadStarterProject}
                    hasSelectedCwd={Boolean(threadStarterCwd)}
                    disabled={pendingStart}
                    onSelectRecent={switchDraftFolder}
                    onSelectNoProject={switchDraftToChat}
                    sessionId={sessionId}
                    startMode={sessionId ? draftStartMode[sessionId] || 'local' : 'local'}
                    onStartModeChange={(mode) => {
                      if (sessionId) setDraftStartMode(sessionId, mode);
                    }}
                  />
                )}
              />
            </NewThreadLanding>
          ) : (
          <EnvironmentChatSurface active={isActive}>
          <div className="@container relative flex min-h-0 flex-1 flex-col">
          {sessionId ? (
            <ComputerUseLiveHud
              sessionId={sessionId}
              frame={session?.computerUseLive || null}
              isForeground={isActive && activeSessionId === sessionId}
              detached={computerUsePreviewSessionId === sessionId}
              hasSidebar={!isMainBotPane}
            />
          ) : null}
          {sessionId && showOutline ? (
            <ChatOutlineRail
              sessionId={sessionId}
              livePrompts={outlineLivePrompts}
              onNavigate={(createdAt) =>
                setHistoryNavigationTarget({
                  sessionId,
                  messageCreatedAt: createdAt,
                  nonce: Date.now(),
                  highlight: false,
                })
              }
            />
          ) : null}
          {isMainBotChat ? <MainBotWaitsRefresh messageCount={session.messages.length} busy={session.status === 'running'} /> : null}
          <div
            ref={scrollContainerRef}
            data-chat-scroll-container
            onScroll={handleScroll}
            className="flex-1 overflow-auto p-4 relative"
          >
            {isActive ? <InSessionSearch /> : null}

            {showSideChatEmptyState ? (
              <div className="pointer-events-none absolute inset-0 flex select-none flex-col items-center justify-center gap-2 px-6 text-center">
                <div className="flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg-secondary)] text-[var(--text-muted)]">
                  <MessageCircle className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="text-[13px] font-medium text-[var(--text-secondary)]">Side chat</div>
                <div className="max-w-[280px] text-[12px] leading-relaxed text-[var(--text-muted)]">
                  Side chats are temporary and disappear when you close the app.
                </div>
              </div>
            ) : null}

            {session.readOnly && (
              <div className="mb-4 flex justify-center">
                <div className="max-w-[760px] rounded-[var(--radius-xl)] border border-[var(--border)] bg-[var(--bg-secondary)] px-4 py-3 text-sm text-[var(--text-secondary)]">
                  This conversation is read-only in Aegis.
                </div>
              </div>
            )}

            <div className="message-container">
              {historyNavigationPending && (
                <div className="mb-4 flex justify-center">
                  <div className="rounded-full border border-[var(--border)] bg-[var(--bg-secondary)] px-4 py-2 text-sm text-[var(--text-secondary)]">
                    {session.loadingMoreHistory ? 'Loading matched message from older history…' : 'Locating matched message…'}
                  </div>
                </div>
              )}

              {(session.hasMoreHistory || session.hydrationError) && (
                <div className="mb-4 flex flex-col items-center gap-1">
                  <button
                    type="button"
                    disabled={session.loadingMoreHistory}
                    onClick={() => {
                      if (!sessionId) return;
                      if (session.hydrationError && !session.hydrated) {
                        retrySessionHydration(sessionId);
                        return;
                      }
                      const container = scrollContainerRef.current;
                      if (container) {
                        scrollHeightBeforeLoadRef.current = container.scrollHeight;
                      }
                      manualLoadBaselineRef.current = session.messages.length;
                      loadOlderSessionHistory(sessionId);
                    }}
                    className="flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--bg-secondary)] px-4 py-2 text-sm text-[var(--text-secondary)] transition-colors duration-150 hover:text-[var(--text-primary)] disabled:opacity-70"
                  >
                    {session.loadingMoreHistory ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Loading earlier messages…
                      </>
                    ) : session.hydrationError && !session.hydrated ? (
                      'Retry loading history'
                    ) : (
                      'Load earlier messages'
                    )}
                  </button>
                  {manualLoadFeedback && !session.loadingMoreHistory ? (
                    <span className="text-[11px] text-[var(--text-muted)]">{manualLoadFeedback}</span>
                  ) : null}
                </div>
              )}

              <WorkstreamDisclosureRegistry key={sessionId}>
              <ImageStudioSessionContext.Provider value={sessionId}>
              <TurnDiffContext.Provider value={turnDiffContextValue}>
                {taskChipsByOpener.has(-1) ? (
                  <div className="-ml-2 my-2 flex flex-wrap gap-x-1 gap-y-0.5" data-main-bot-task-chips>
                    {taskChipsByOpener.get(-1)!.map((call) => <MainBotTaskChip key={call.toolUseId} input={call.input} resultText={call.resultText} />)}
                  </div>
                ) : null}
                {timelineItems.map((item, idx) => {
                  const nextItem = timelineItems[idx + 1];
                  const previousItem = timelineItems[idx - 1];
                  const workStillActive = previousItem?.type === 'work' && previousItem.active;
                  const answerFollows = nextItem?.type === 'message'
                    && nextItem.assistantPresentation === 'answer';
                  const needsWorkMedia = item.type === 'work' && (item.active || !answerFollows);
                  const needsAnswerMedia = item.type === 'message'
                    && item.assistantPresentation === 'answer'
                    && !workStillActive;
                  let turnMedia = EMPTY_GENERATED_MEDIA;
                  if (sessionHasGeneratedMedia && (needsWorkMedia || needsAnswerMedia)) {
                    const turnEndIndex = item.type === 'work'
                      ? Math.max(...item.group.originalIndices)
                      : item.originalIndex;
                    let turnStartIndex = 0;
                    for (let cursor = turnEndIndex; cursor >= 0; cursor -= 1) {
                      if (session.messages[cursor]?.type === 'user_prompt') {
                        turnStartIndex = cursor;
                        break;
                      }
                    }
                    const turnMessages = session.messages.slice(turnStartIndex, turnEndIndex + 1);
                    turnMedia = extractGeneratedMediaFromMessages(turnMessages, session.device ? { identity: 'path' } : undefined);
                  }
                  // One gallery only: keep it in the live workstream until that
                  // trace is no longer active, then move it above the answer.
                  const reportIndex = item.type === 'work' ? item.group.originalIndices[0] : item.originalIndex;
                  const workMedia = needsWorkMedia && (session.device || !pictureScope.has(reportIndex)) ? turnMedia : EMPTY_GENERATED_MEDIA;
                  const answerMedia = needsAnswerMedia ? turnMedia : EMPTY_GENERATED_MEDIA;
                  const turnMediaGallery = answerMedia.length > 0
                    ? <GeneratedMediaGallery items={answerMedia} cwd={session.cwd ?? null} />
                    : null;
                  const turnCard = turnCardByTimelineIndex.get(idx);
                  const turnMade = designCardsByTimelineIndex.get(idx);
                  const designChanges = turnMade?.designs;
                  const designCards = turnMade && sessionId
                    ? [
                        ...turnMade.designs.map((change) => (
                          <DesignChatCard key={change.documentId} sessionId={sessionId} change={change} />
                        )),
                        ...turnMade.pages.map((change) => (
                          <PageChatCard key={change.pageId} sessionId={sessionId} change={change} />
                        )),
                      ]
                    : null;
                  const before = replies?.before.get(idx);
                  const after = replies?.after.get(idx);
                  const day = dayByTimelineIndex.get(idx);
                  const dayDivider = day === undefined ? null : <DayDivider at={day} first={idx === firstDayIndex} />;
                  if (item.type === 'work') {
                    // A finished turn's task rows are drawn at its end (taskCards), not in its trace.
                    const firstMessage = item.group.originalIndices[0];
                    const cardsAfterAnswer = finishedTurns.some((turn) => firstMessage >= turn.firstMessageIndex && firstMessage <= turn.lastMessageIndex);
                    const anchor = String(item.group.originalIndices[0]);
                    const disclosure = disclosureScopes.get(item.group.id) ?? workDisclosureScope(sessionId, session.messages, item.group.originalIndices);
                    const highlighted = highlightedHistoryAnchor === anchor;
                    const copyActionText = turnCard
                      ? copyPlacementByTimelineIndex.actionTextByCardIndex.get(idx) || ''
                      : '';
                    return (
                      <div key={item.group.id} className={copyActionText ? 'group' : undefined}>
                        {dayDivider}
                        {author && before && <ReplyAuthor author={author} reply={before} />}
                        <div
                          data-message-index={item.group.originalIndices[0]}
                          className={[highlighted && 'rounded-2xl transition-colors duration-300', replies?.work.has(idx) && 'ml-[30px]'].filter(Boolean).join(' ')}
                          style={
                            highlighted
                              ? {
                                  backgroundColor: 'color-mix(in srgb, var(--accent-light) 70%, transparent)',
                                  boxShadow: '0 0 0 2px color-mix(in srgb, var(--accent) 22%, transparent)',
                                }
                              : undefined
                          }
                        >
                          {cardsAfterAnswer && !item.active && quietWork.has(item.group.id) ? null : (
                          <ReportPictures.Provider value={pictureScope.get(reportIndex) ?? null}>
                          <TaskCardsAfterAnswerProvider value={cardsAfterAnswer}>
                          <ToolExecutionBatch
                            // Mount the folded trace at its settled height before the first
                            // word. Manual toggles keep their normal collapse animation.
                            key={author && item.active ? 'live' : undefined}
                            messages={item.group.messages}
                            toolStatusMap={toolStatusMap}
                            toolResultsMap={toolResultsMap}
                            isSessionRunning={session.status === 'running'}
                            isLastBatch={item.active}
                            startedAt={item.active ? activeTurnStartedAt : undefined}
                            durationMs={item.group.durationMs}
                            subagentMessagesByParent={subagentMessagesByParent}
                            liveTrace={item.group.id === activeTimelineWorkId ? activeLiveTrace : undefined}
                            toolLiveOutputMap={item.active ? toolLiveOutputMap : undefined}
                            sessionTaskCalls={sessionTaskCalls}
                            defaultExpanded={item.defaultExpanded}
                            canCollapse={item.canCollapse}
                            isStopped={session.status !== 'running' && session.status !== 'stopping' && session.status !== 'error' && !item.canCollapse}
                            resetKey={disclosure.scope}
                            disclosureAliases={disclosure.aliases}
                            generatedMedia={workMedia}
                            mediaCwd={session.cwd ?? null}
                            reveal={workReveal && workRevealGroupId === item.group.id ? workReveal : null}
                            onRevealSettled={settleWorkReveal}
                            foldWhileRunning
                          />
                          </TaskCardsAfterAnswerProvider>
                          </ReportPictures.Provider>
                          )}
                        </div>
                        {designCards}
                        {idx !== trailingStatusIndex && renderTurnActions(idx)}
                        {copyActionText ? <AssistantCopyAction text={copyActionText} /> : null}
                      </div>
                    );
                  }

                  const anchor = String(item.originalIndex);
                  const highlighted = highlightedHistoryAnchor === anchor;
                  // The tasks this turn started hang under the message that asked for them;
                  // a turn nobody typed (a report came back) has them on the left, above its answer.
                  const chipCalls = item.message.type === 'user_prompt' ? taskChipsByOpener.get(item.originalIndex) : undefined;
                  const taskChips = chipCalls
                    ? chipCalls.map((call) => <MainBotTaskChip key={call.toolUseId} input={call.input} resultText={call.resultText} />)
                    : null;
                  const chipsUnderPrompt = item.message.type === 'user_prompt' && !item.message.workflowPrompt && !item.message.design;
                  const inlineTurnFinished = finishedTurns.some((turn) => item.originalIndex >= turn.firstMessageIndex && item.originalIndex <= turn.lastMessageIndex);
                  const copyActionText = turnCard
                    ? copyPlacementByTimelineIndex.actionTextByCardIndex.get(idx) || ''
                    : '';
                  const hideAssistantCopyBar = copyPlacementByTimelineIndex.hiddenMessageIndices.has(idx);
                  const showTurnChangesCard = Boolean(turnCard) && !item.inlineWorkGroup;
                  // The design row leads the answer, which links the boards it names.
                  const reply = replies?.rows.get(idx);
                  const answerFollowsDesign = item.assistantPresentation === 'answer';
                  const designBoardLinks = answerFollowsDesign && designChanges?.length
                    ? JSON.stringify(designBoardLinksOf(designChanges))
                    : '';
                  return (
                    <div key={`message-${item.originalIndex}`} className={copyActionText ? 'group' : undefined}>
                      {dayDivider}
                      {sessionId && item.originalIndex === firstPromptIndex ? <BotTaskGiverLine sessionId={sessionId} /> : null}
                      <div
                        data-message-index={item.originalIndex}
                        data-outline-created-at={
                          item.message.type === 'user_prompt' ? item.message.createdAt : undefined
                        }
                        className={highlighted ? 'rounded-2xl transition-colors duration-300' : undefined}
                        style={
                          highlighted
                            ? {
                                backgroundColor: 'color-mix(in srgb, var(--accent-light) 70%, transparent)',
                                boxShadow: '0 0 0 2px color-mix(in srgb, var(--accent) 22%, transparent)',
                              }
                            : undefined
                        }
                      >
                        {answerFollowsDesign ? designCards : null}
                        <ReportPictures.Provider value={pictureScope.get(item.originalIndex) ?? null}>
                        {item.message.reportSources?.map(source =>
                          <EarlierReportPictures key={source.sessionId + source.before} source={source} />)}
                        {item.message.remotePictures?.length
                          ? <RemotePictures items={item.message.remotePictures.filter(p => p.attachmentId?.startsWith('pic:'))} /> : null}
                        {author && before && <ReplyAuthor author={author} reply={before} />}
                        <ReplyBody signed={Boolean(reply)}>
                        {turnMediaGallery}
                        <DesignBoardLinksContext.Provider value={designBoardLinks}>
                        <MessageCard
                          sessionId={sessionId}
                          message={item.message}
                          toolStatusMap={toolStatusMap}
                          toolResultsMap={toolResultsMap}
                          subagentMessagesByParent={subagentMessagesByParent}
                          assistantPresentation={item.assistantPresentation}
                          assistantFooter={reply?.showSources ? <ReplySources tasks={reply.sources} /> :
                            reply && item.message.type === 'assistant' && item.message.streaming ?
                              <ReplyActionSpace sources={reply.sources} hideCopy={hideAssistantCopyBar} /> : null}
                          hideAssistantCopyBar={hideAssistantCopyBar}
                          completedGoals={item.completedGoals}
                          userPromptFooter={chipsUnderPrompt ? taskChips : undefined}
                          designStyleLabel={designStyleLabels.get(item.message)}
                          userPromptActions={
                            item.message.type === 'user_prompt' &&
                            session.readOnly !== true &&
                            (session.provider === 'claude' ||
                              session.provider === 'codex' ||
                              session.provider === 'opencode' ||
                              session.provider === 'pi' ||
                              session.provider === 'qoder' ||
                              session.provider === 'bubble')
                              ? {
                                  canEditAndRetry: item.originalIndex === lastTurnOpenerIndex,
                                  isSessionRunning: session.status === 'running',
                                  onRewind:
                                    (session.provider === 'claude' || session.provider === 'bubble') &&
                                    resolveRewindTarget(item.originalIndex)
                                      ? () => {
                                          const target = resolveRewindTarget(item.originalIndex);
                                          if (target) setRewindTarget(target);
                                        }
                                      : undefined,
                                  onResend: (prompt: string, attachments, directoryReferences) => {
                                    if (!sessionId) return;
                                    if (!prompt.trim() && !attachments?.length && !directoryReferences?.length) return;
                                    if (session.status === 'running') return;

                                    sendEvent({
                                      type: 'session.editLatestPrompt',
                                      payload: {
                                        sessionId,
                                        prompt: prompt.trim(),
                                        attachments: attachments && attachments.length > 0 ? attachments : undefined,
                                        directoryReferences,
                                        provider: session.provider,
                                        model:
                                          session.provider === 'codex'
                                            ? resolveCodexModel(session.model, codexModelConfig) || undefined
                                            : session.model,
                                        betas: session.betas,
                                        claudeAccessMode:
                                          session.provider === 'claude'
                                            ? session.claudeAccessMode || 'default'
                                            : undefined,
                                        claudeExecutionMode:
                                          session.provider === 'claude'
                                            ? session.claudeExecutionMode || 'execute'
                                            : undefined,
                                        codexExecutionMode:
                                          session.provider === 'codex'
                                            ? session.codexExecutionMode || 'execute'
                                            : undefined,
                                        codexPermissionMode:
                                          session.provider === 'codex'
                                            ? session.codexPermissionMode || 'defaultPermissions'
                                            : undefined,
                                        codexReasoningEffort:
                                          session.provider === 'codex' ? session.codexReasoningEffort : undefined,
                                        codexFastMode:
                                          session.provider === 'codex' ? session.codexFastMode === true : undefined,
                                        opencodePermissionMode:
                                          session.provider === 'opencode'
                                            ? session.opencodePermissionMode || 'defaultPermissions'
                                            : undefined,
                                      },
                                    });
                                  },
                                }
                              : undefined
                          }
                        />
                        </DesignBoardLinksContext.Provider>
                        </ReplyBody>
                        {item.message.type === 'user_prompt' && !item.message.steer && item.message.reportPictures?.length
                          ? <RemotePictures items={item.message.reportPictures} /> : null}
                        {taskChips && !chipsUnderPrompt ? (
                          <div className="-ml-2 my-2 flex flex-wrap gap-x-1 gap-y-0.5" data-main-bot-task-chips>{taskChips}</div>
                        ) : null}
                        {item.inlineWorkGroup && !(inlineTurnFinished && quietWork.has(item.inlineWorkGroup.id)) ? (
                          <div className="-mt-1 pl-1">
                            <TaskCardsAfterAnswerProvider value={inlineTurnFinished}>
                            <ToolExecutionBatch
                              messages={item.inlineWorkGroup.messages}
                              toolStatusMap={toolStatusMap}
                              toolResultsMap={toolResultsMap}
                              isSessionRunning={false}
                              durationMs={item.inlineWorkGroup.durationMs}
                              subagentMessagesByParent={subagentMessagesByParent}
                              sessionTaskCalls={sessionTaskCalls}
                              defaultExpanded={false}
                            />
                            </TaskCardsAfterAnswerProvider>
                          </div>
                        ) : null}
                        </ReportPictures.Provider>
                      </div>
                      {answerFollowsDesign ? null : designCards}
                      {showTurnChangesCard && turnCard ? <TurnChangesCard summary={turnCard} /> : null}
                      {idx !== trailingStatusIndex && renderTurnActions(idx)}
                      {copyActionText ? <AssistantCopyAction text={copyActionText} /> : null}
                      {author && after && <ReplyAuthor author={author} reply={after} />}
                    </div>
                  );
                })}
              </TurnDiffContext.Provider>

              {author && replies?.pending && <ReplyAuthor author={author} reply={replies.pending} />}
              {(streamingWorkstreamModel || shouldRenderStandalonePartial) && (
                <ReportPictures.Provider value={pictureScope.get(session.messages.length - 1) ?? null}>
                <div className={author ? 'my-2 ml-[30px] min-w-0' : 'my-2 min-w-0 overflow-x-auto streaming-content'}>
                  {streamingWorkstreamModel ? (
                    <WorkstreamDisclosure
                      model={streamingWorkstreamModel}
                      isRunning={turnPhase !== 'complete'}
                      defaultExpanded={turnPhase !== 'complete'}
                      resetKey={streamingDisclosureScope}
                      foldWhileRunning
                    />
                  ) : null}
                  {shouldRenderStandalonePartial ? (
                    <ErrorBoundary
                      resetKey={partialMessage}
                      fallback={
                        <div className="rounded bg-gray-800 p-3">
                          <pre className="whitespace-pre-wrap break-words text-sm text-gray-300">
                            {partialMessage}
                          </pre>
                        </div>
                      }
                    >
                      {author ? (
                        <div className="mt-2 mb-3 min-w-0">
                          <div className="overflow-x-auto"><StructuredResponse content={partialMessage} streaming /></div>
                          <ReplyActionSpace sources={replies?.sources} hideCopy={trailingStatusIndex >= 0} />
                        </div>
                      ) : <StructuredResponse content={partialMessage} streaming />}
                    </ErrorBoundary>
                  ) : null}
                </div>
                </ReportPictures.Provider>
              )}
              {trailingStatusIndex >= 0 && renderTurnActions(trailingStatusIndex)}
              {/* A widget being written before anything else in the turn. */}
              {session.status === 'running' && !hasActiveTimelineWork && !streamingWorkstreamModel ? <LiveWidgetDrafts /> : null}
              {/* The live turn too: its widgets need the session they belong to. */}
              </ImageStudioSessionContext.Provider>

              </WorkstreamDisclosureRegistry>
              {session.status === 'error' && <div role="status" data-turn-failure className="my-3 text-[13px] text-[var(--text-secondary)]">
                <div className="text-[var(--error)]">This turn did not finish.</div>
                <div><LinkifiedText text={session.lastTurnError || 'The connection ended before completion. Send a message to continue.'} /></div>
                {isMainBotChat ? <MainBotSwitchAgentButton /> : null}
              </div>}

              {apiRetry ? <StreamRetryStatus retry={apiRetry} /> : null}

              {/* Workflows its tasks prepared that wait to be started: answered here, under its last word. */}
              {isMainBotChat ? <MainBotWorkflowCards messageCount={session.messages.length} busy={session.status === 'running'} /> : null}

              {/* Only show the idle activity label when no trace or final answer owns it. */}
              {(() => {
                if (session.status !== 'running' || apiRetry) return null;
                if (streamingWorkstreamModel) return null;
                if (hasActiveTimelineWork) return null;
                if (turnPhase === 'complete') return null;
                if (hasStartedFinalAnswer) return null;
                if (replies && (replies.ended || replies.activeAnswer || shouldRenderStandalonePartial)) return null;
                if (!author) return <WorkingFooter label={workingLabel} />;
                return (
                  <div className="ml-[30px] mt-2 mb-3">
                    {/* Match one markdown line and its paragraph margins. */}
                    <div className="flow-root h-[calc(1.5em+0.84rem)]"><WorkingFooter label={workingLabel} /></div>
                    <ReplyActionSpace sources={replies?.sources} />
                  </div>
                );
              })()}

              {/* Sent into the running turn, not read by Claude yet: each waits
                  at the bottom and takes its place in the transcript, as a
                  steer or as the next turn's prompt, when Claude reads it. */}
              {session.pendingPrompts?.map((message) => (
                <div key={`pending-${message.promptId ?? message.createdAt}`} data-pending-prompt>
                  <MessageCard
                    sessionId={sessionId}
                    message={message}
                    toolStatusMap={toolStatusMap}
                    toolResultsMap={toolResultsMap}
                  />
                </div>
              ))}

              <div />
            </div>
          </div>
          <JumpToLatestButton
            key={scrollPositionKey}
            scrollContainerRef={scrollContainerRef}
            threshold={CHAT_SCROLL_BOTTOM_THRESHOLD_PX}
            onJump={jumpToLatestTurn}
            working={session.status === 'running'}
          />
          </div>

          {session.readOnly ? null : approvalsOnly ? (
            activePermissionRequest ? (
              <div className="aegis-chat-composer px-8 pb-4">
                <ComposerPendingPermissionPanel request={activePermissionRequest} pendingCount={permissionQueue.length} onSubmit={handlePermissionResult} onStop={stopTurn} />
              </div>
            ) : null
          ) : (
            <ImageStudioComposerHome sessionId={sessionId!}>
            <div ref={enterComposer} className="aegis-chat-composer px-8 pb-4">
              {sessionId && session.computerUseLive && !session.computerUseLive.media && (
                <button type="button" className="mb-1 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  onClick={() => void window.electron.stopComputerUse(sessionId)}>Stop Computer Use</button>
              )}
              {sessionId ? <ComputerUseGrantBadge sessionId={sessionId} grants={session?.computerUseGrants || []} /> : null}
              {!activePermissionRequest && !current && activePlanMessage ? <CodexActivePlanCard explanation={activePlanMessage.explanation} steps={activePlanMessage.steps} /> : null}
              {current && attention && <CodexAttentionPanel key={session.id} items={attention} current={current}
                hidden={!!activePermissionRequest} collapsed={collapsed} select={select}
                author={author ?? session.replyBot} status={session.status} activeTurn={session.activeCodexTurnId}
                onStop={session.status === 'running' ? stopTurn : undefined} />}
              <PromptInput sessionId={sessionId} approvalPending={!!activePermissionRequest} leadingControls={composerControls}
                approvalPanel={activePermissionRequest && <ComposerPendingPermissionPanel request={activePermissionRequest}
                  pendingCount={permissionQueue.length} onSubmit={handlePermissionResult} onStop={stopTurn} />} />
            </div>
            </ImageStudioComposerHome>
          )}
          </EnvironmentChatSurface>
          )}

          <RewindDialog
            target={rewindTarget}
            onClose={() => setRewindTarget(null)}
            onRewound={(removedPrompt) => {
              if (removedPrompt && sessionId) {
                window.dispatchEvent(
                  new CustomEvent('aegis-composer-set-prompt', {
                    detail: { sessionId, text: removedPrompt },
                  })
                );
              }
            }}
          />
        </>
      )}
    </div>
    </SessionSourcesHostContext.Provider>
    </DesignLinkSessionContext.Provider>
  );
}

/** Plain text whose http(s) URLs open in the browser (e.g. a provider's usage settings). */
function LinkifiedText({ text }: { text: string }) {
  return <>{text.split(/(https?:\/\/[^\s]+)/).map((part, index) => index % 2 === 1 ? (
    <a
      key={index}
      href={part}
      className="text-[var(--accent)] underline-offset-2 hover:underline"
      onClick={(event) => {
        event.preventDefault();
        void window.electron.openExternalUrl(part).then((result) => { if (!result.ok) toast.error(result.message || 'Could not open the link.'); });
      }}
    >{part}</a>
  ) : part)}</>;
}
