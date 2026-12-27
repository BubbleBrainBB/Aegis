import { createPortal } from 'react-dom';
import { Popover } from '@base-ui-components/react/popover';
import { useEnvironmentPanelLayout } from './EnvironmentPanelLayout';
import { useAppPreferences } from '../../store/useAppPreferences';
import { useEnvironmentPanelStore } from '../../store/useEnvironmentPanelStore';
import { useSessionPullRequests } from './useSessionPullRequests';
import { EnvironmentPullRequestsSection } from './EnvironmentPullRequestsSection';
import './environment-summary.css';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import {
  BrandGithubFilled,
  ChevronDown,
  Code2,
  Copy,
  ExternalLink,
  FileDiff,
  MoreHorizontal,
} from '../icons';
import { SessionWorkspaceControl } from '../ChatPane';
import type { EnvironmentEditorLauncher, GitPatchScope } from '../../../shared/types';
import { useSessionEnvironmentContext, type ActiveEnvironmentContext } from './useActiveEnvironmentContext';
import { useGitEnvironment, type GitEnvironmentState } from './useGitEnvironment';
import { buildWorkspaceReviewSelection } from '../../utils/review-diff-selection';
import { EnvironmentGitActionsSection } from './EnvironmentGitActionsSection';
import { EnvironmentChatSection } from './EnvironmentChatSection';
import { EnvironmentBotSection, EnvironmentBotTaskSection } from '../bots/EnvironmentBotSection';
import { useBotOfSession } from '../../store/useBotStore';
import { EnvironmentComputerUseSection, environmentHasComputerUseSection } from './EnvironmentComputerUseSection';
import { useAppStore } from '../../store/useAppStore';
import { deriveSubagentSummaries } from '../../utils/subagent-registry';
import { SubagentAvatar } from '../SubagentAvatar';
import { backgroundRows, BackgroundTasksControl, openBackgroundTaskDetail } from '../BackgroundTasksControl';
import { Users, Paperclip } from '../icons';
import type { Attachment } from '../../types';
import { SourceRow } from '../SessionSourcesPanel';
import * as DropdownMenu from '../ui/dropdown-menu';
import { isImeComposing } from '../../utils/ime';

function EnvironmentListIcon() {
  return (
    <svg
      aria-hidden="true"
      className="h-4 w-4 shrink-0"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="5" cy="8" r="2" />
      <circle cx="5" cy="16" r="2" />
      <path d="M10 8h8" />
      <path d="M10 16h8" />
    </svg>
  );
}

function SectionRow({
  icon: Icon,
  iconClassName,
  label,
  detail,
  title,
  trailing,
  disabled,
  onClick,
}: {
  icon: typeof FileDiff;
  iconClassName?: string;
  label: string;
  detail?: string;
  title?: string;
  trailing?: ReactNode;
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      title={title}
      onClick={onClick}
      className="environment-summary-row"
    >
      <Icon className={`h-3.5 w-3.5 shrink-0 ${iconClassName ?? 'text-[var(--text-muted)]'}`} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {detail ? <span className="max-w-[96px] truncate text-[11px] text-[var(--text-muted)]">{detail}</span> : null}
      {trailing}
    </button>
  );
}

function VsCodeIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        fill="#22a6f2"
        d="M19.05 3.15 9.7 11.67 4.1 7.42a.72.72 0 0 0-.92.04L1.42 9.06a.72.72 0 0 0 0 1.07L6.28 14l-4.86 3.87a.72.72 0 0 0 0 1.07l1.76 1.6c.25.23.63.25.92.04l5.6-4.25 9.35 8.52A1.18 1.18 0 0 0 21 24V4a1.18 1.18 0 0 0-1.95-.85Z"
      />
      <path fill="#0078d4" d="M19.2 7.1 11.9 12l7.3 4.9V7.1Z" />
      <path fill="#0f5fb3" d="m4.1 7.42 5.6 4.25L6.28 14 1.42 10.13a.72.72 0 0 1 0-1.07l1.76-1.6c.25-.23.63-.25.92-.04Z" />
    </svg>
  );
}

function getEditorVisual(editor: EnvironmentEditorLauncher): { mark: ReactNode; tone: string } {
  switch (editor.id) {
    case 'cursor':
      return { mark: '◈', tone: 'bg-slate-950 text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.12)]' };
    case 'vscode':
      return { mark: <VsCodeIcon className="h-[18px] w-[18px]" />, tone: 'bg-[#eaf6ff] shadow-[inset_0_0_0_1px_rgba(0,120,212,0.18)]' };
    case 'windsurf':
      return { mark: 'W', tone: 'bg-cyan-50 text-cyan-700 shadow-[inset_0_0_0_1px_rgba(6,182,212,0.2)]' };
    case 'zed':
      return { mark: 'Z', tone: 'bg-zinc-950 text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.12)]' };
    case 'trae':
      return { mark: 'T', tone: 'bg-purple-50 text-purple-700 shadow-[inset_0_0_0_1px_rgba(147,51,234,0.18)]' };
    case 'intellij':
      return { mark: 'IJ', tone: 'bg-gradient-to-br from-pink-500 via-purple-600 to-blue-600 text-white' };
    case 'webstorm':
      return { mark: 'WS', tone: 'bg-gradient-to-br from-cyan-400 to-blue-700 text-white' };
    case 'sublime':
      return { mark: 'S', tone: 'bg-orange-50 text-orange-700 shadow-[inset_0_0_0_1px_rgba(249,115,22,0.2)]' };
    case 'xcode':
      return { mark: 'X', tone: 'bg-gradient-to-br from-sky-400 to-blue-600 text-white' };
    case 'terminal':
      return { mark: '>_', tone: 'bg-zinc-950 text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.12)]' };
    case 'iterm':
      return { mark: '>_', tone: 'bg-emerald-950 text-emerald-300 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.12)]' };
    case 'ghostty':
      return { mark: 'G', tone: 'bg-indigo-950 text-indigo-200 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.12)]' };
    case 'warp':
      return { mark: 'W', tone: 'bg-slate-950 text-sky-300 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.12)]' };
    case 'finder':
      return { mark: '⌘', tone: 'bg-gradient-to-br from-sky-100 to-blue-200 text-blue-700' };
    case 'system':
    default:
      return { mark: '↗', tone: 'bg-[var(--bg-tertiary)] text-[var(--text-secondary)]' };
  }
}

let cachedEditorLaunchers: EnvironmentEditorLauncher[] | null = null;
let editorLaunchersRequest: Promise<EnvironmentEditorLauncher[]> | null = null;

function loadEditorLaunchers(): Promise<EnvironmentEditorLauncher[]> {
  if (!editorLaunchersRequest) {
    editorLaunchersRequest = window.electron
      .getEnvironmentEditorLaunchers()
      .then((launchers) => launchers.filter((launcher) => launcher.id !== 'system'))
      .then((launchers) => {
        cachedEditorLaunchers = launchers;
        return launchers;
      })
      .finally(() => {
        editorLaunchersRequest = null;
      });
  }
  return editorLaunchersRequest;
}

export function EnvironmentEditorPicker({ context }: { context: ActiveEnvironmentContext }) {
  const defaultEditor = useAppPreferences(s => s.defaultEditor);
  const [editorLaunchers, setEditorLaunchers] = useState<EnvironmentEditorLauncher[]>(() => cachedEditorLaunchers ?? []);

  useEffect(() => {
    let cancelled = false;
    void loadEditorLaunchers().then((launchers) => {
      if (!cancelled) {
        setEditorLaunchers(launchers);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const primaryEditor =
    editorLaunchers.find(editor => editor.id === defaultEditor && editor.available)
    ??
    editorLaunchers.find((editor) => editor.available && editor.id !== 'finder')
    ?? editorLaunchers.find((editor) => editor.available)
    ?? editorLaunchers[0]
    ?? null;
  const primaryEditorVisual = primaryEditor ? getEditorVisual(primaryEditor) : null;

  const openEditor = async (editor: EnvironmentEditorLauncher) => {
    if (!context.effectiveCwd) return;
    const result = await window.electron.openInEditor({
      cwd: context.effectiveCwd,
      editorId: editor.id,
    });
    if (!result.ok) {
      toast.error(result.message || `Failed to open ${editor.label}.`);
    }
  };

  const disabled = !primaryEditor || !context.effectiveCwd;

  const triggerVisual = primaryEditor?.iconDataUrl ? (
    <img src={primaryEditor.iconDataUrl} alt="" className="h-4 w-4 shrink-0 rounded-[4px]" />
  ) : primaryEditorVisual ? (
    <span className={`flex h-4 w-4 items-center justify-center rounded-[4px] text-[9px] font-semibold ${primaryEditorVisual.tone}`}>
      {primaryEditorVisual.mark}
    </span>
  ) : (
    <Code2 className="h-[14px] w-[14px] shrink-0" />
  );

  return (
    <DropdownMenu.Root>
      <div
        className={`no-drag inline-flex h-6 overflow-hidden rounded-[9px] border border-[var(--border)] bg-[var(--chat-chrome-chip-surface)] [backdrop-filter:var(--chat-chrome-chip-backdrop)] text-[var(--text-secondary)] ${
          disabled ? 'opacity-45' : ''
        }`}
      >
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            if (primaryEditor) void openEditor(primaryEditor);
          }}
          className={`inline-flex h-full w-[26px] items-center justify-center transition-colors ${
            disabled ? 'cursor-not-allowed' : 'cursor-pointer hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]'
          }`}
          title={primaryEditor ? `Open in ${primaryEditor.label}` : 'No editor detected'}
          aria-label={primaryEditor ? `Open workspace in ${primaryEditor.label}` : 'No editor detected'}
        >
          {triggerVisual}
        </button>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            disabled={disabled}
            className={`inline-flex h-full w-[18px] items-center justify-center transition-colors ${
              disabled
                ? 'cursor-not-allowed'
                : 'cursor-pointer hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)] data-[popup-open]:bg-[var(--sidebar-item-active)] data-[popup-open]:text-[var(--text-primary)]'
            }`}
            title="Choose application"
            aria-label="Choose application to open workspace"
          >
            <ChevronDown className="h-3 w-3" />
          </button>
        </DropdownMenu.Trigger>
      </div>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          className="z-[9999] w-[200px] rounded-[14px] !border-0 bg-[var(--popover-bg)] [background-image:none] p-1.5 shadow-[0_18px_42px_-12px_rgba(15,23,42,0.16)]"
        >
          <DropdownMenu.Group>
            {editorLaunchers.map((editor) => {
            const visual = getEditorVisual(editor);
            const itemDisabled = !editor.available || !context.effectiveCwd;
            return (
              <DropdownMenu.Item
                key={editor.id}
                disabled={itemDisabled}
                onSelect={(event) => {
                  event.preventDefault();
                  void openEditor(editor);
                }}
                className="flex h-7 cursor-default items-center gap-2 rounded-lg px-2 text-[12px] text-[var(--text-primary)] outline-none transition-colors data-[disabled]:opacity-45 data-[highlighted]:bg-[var(--sidebar-item-hover)]"
              >
                {editor.iconDataUrl ? (
                  <img src={editor.iconDataUrl} alt="" className="h-4 w-4 shrink-0 rounded-[4px]" />
                ) : (
                  <span className={`flex h-4 w-4 items-center justify-center rounded-[4px] text-[8px] font-semibold ${visual.tone}`}>
                    {visual.mark}
                  </span>
                )}
                <span className="min-w-0 flex-1 truncate">{editor.label}</span>
                {!editor.available ? (
                  <span className="shrink-0 text-[10px] text-[var(--text-muted)]">not detected</span>
                ) : null}
              </DropdownMenu.Item>
            );
          })}
          </DropdownMenu.Group>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** A detached chat owns its workspace. Never fall back to the main pane's project. */
export function DockEnvironmentHub({ sessionId, approvalsOnly = false }: { sessionId: string; approvalsOnly?: boolean }) {
  const context = useSessionEnvironmentContext(sessionId, 'dock', null);
  const git = useGitEnvironment(context.unavailableReason || context.session?.isChat ? null : context.effectiveCwd, context.contextKey);
  if (!context.session || context.isDraft) return null;
  return <EnvironmentHub key={sessionId} context={context} git={git} approvalsOnly={approvalsOnly} onOpenProjectPanel={(view, scope) => {
    if (approvalsOnly) return;
    const app = useAppStore.getState();
    app.setActiveSession(sessionId);
    if (view === 'changes' && scope) app.setReviewDiffSelection(buildWorkspaceReviewSelection(scope));
    app.openRightUtilityTab(view === 'changes' ? 'review' : 'files');
  }} />;
}

export function EnvironmentHub({
  context,
  git,
  approvalsOnly = false,
  onOpenProjectPanel,
  sources = [],
  sourcesError = null,
  onOpenSources,
}: {
  context: ActiveEnvironmentContext;
  git: GitEnvironmentState;
  approvalsOnly?: boolean;
  /** `scope` is the diff the Changes row counted, so the panel can show the same one. */
  onOpenProjectPanel: (view: 'files' | 'changes', scope?: GitPatchScope) => void;
  sources?: Attachment[];
  sourcesError?: string | null;
  onOpenSources?: (path: string | null) => void;
}) {
  const prs = useSessionPullRequests(context, git);
  const detached = context.paneId === 'dock';
  const [dockOpen, setDockOpen] = useState(false);
  const isMainBot = useAppStore(s => Boolean(context.sessionId) && s.mainBotSessionId === context.sessionId);
  const tasks = useMemo(() => backgroundRows(context.session), [context.session?.messages, context.session?.backgroundTasks, context.session?.provider]);
  // A restored split pane can have an ID before the session list arrives.
  const panelSessionId = context.session && (!isMainBot || tasks.length) ? context.sessionId : null;
  const overlayOpen = useEnvironmentPanelStore(s => !!panelSessionId && !!s.overlayBySession[panelSessionId]);
  const setOverlayOpen = useEnvironmentPanelStore(s => s.setOverlayOpen);
  const dockedClosed = useEnvironmentPanelStore(s => panelSessionId ? s.dockedClosedBySession[panelSessionId] : undefined);
  const dockedOpen = !!panelSessionId && !dockedClosed;
  const setDockedOpen = useEnvironmentPanelStore(s => s.setDockedOpen);
  const setOpen = (value: boolean) => {
    if (detached) setDockOpen(value);
    else if (context.sessionId) setOverlayOpen(context.sessionId, value);
  };
  const parentLayout = useEnvironmentPanelLayout();
  const layout = detached ? null : parentLayout;
  const pinnedMode = !!layout?.surface && layout.mode !== 'overlay';
  const open = detached ? dockOpen : pinnedMode ? dockedOpen && !!layout?.visible : overlayOpen;
  const toggle = () => {
    if (!pinnedMode) { setOpen(!overlayOpen); return; }
    if (context.sessionId) setDockedOpen(context.sessionId, !open);
  };
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const overview = git.overview;
  // The Changes row counts what the branch holds on top of its base, so a
  // commit or a push does not empty it. Without a known base, only the
  // uncommitted work can be counted.
  const branchChanges = overview.branchChanges ?? null;
  const changeTotals = branchChanges ?? overview;
  // Some untracked files were left uncounted, so the added lines are a floor.
  const changesIncomplete = overview.changesIncomplete === true;
  const previewSessionId = useAppStore((s) => s.computerUsePreviewSessionId);
  const previewOpen = Boolean(context.sessionId) && previewSessionId === context.sessionId;
  const knownNonGit = (detached && !!context.unavailableReason) || (!context.unavailableReason && !overview.hasRepo && (overview.error === 'not-a-repo' || overview.ok));
  const connected = useAppStore(state => state.connected);
  const running = connected ? context.session?.backgroundTasks?.length ?? 0 : 0;
  const subagents = useMemo(() => {
    if (!context.session) return [];
    const backgroundIds = new Set(tasks.filter(task => task.taskType === 'local_agent').map(task => task.toolUseId));
    return deriveSubagentSummaries(context.session.messages).filter(agent => !backgroundIds.has(agent.id));
  }, [context.session?.messages, tasks]);
  const hasComputerUse = environmentHasComputerUseSection(context.session);


  useEffect(() => {
    if (!open || pinnedMode || detached) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      // Dialogs opened from panel sections (e.g. the commit dialog) render in a
      // portal outside panelRef; clicking them must not dismiss the panel.
      if (target instanceof Element && target.closest('[data-environment-hub-layer]')) return;
      // Navigating via tabs/sidebar must not dismiss the session being left.
      // Clicks inside the active chat still dismiss its narrow overlay.
      if (layout?.surface && !layout.surface.contains(target)) return;
      if (context.sessionId) setOverlayOpen(context.sessionId, false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || isImeComposing(event)) return;
      if (document.querySelector('[data-environment-hub-layer]')) return;
      if (context.sessionId) setOverlayOpen(context.sessionId, false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, pinnedMode, detached, context.sessionId, setOverlayOpen, layout?.surface]);


  useEffect(() => {
    if (!open || isMainBot) return;
    void git.refresh({ force: false });
  }, [context.contextKey, open, isMainBot, git.refresh]);

  // A chat without a project always has its outputs and sources to show.
  const chatSession = !context.unavailableReason && context.session?.isChat ? context.session : null;
  const bot = useBotOfSession(context.sessionId);
  const available = approvalsOnly
    ? overview.hasRepo || tasks.length > 0 || subagents.length > 0
    : tasks.length > 0 || (!isMainBot && (Boolean(chatSession) || Boolean(bot) || !knownNonGit || hasComputerUse || subagents.length > 0 || prs.items.length > 0 || !!prs.error || sources.length > 0 || !!sourcesError));
  const setRequested = layout?.setRequested;
  useLayoutEffect(() => {
    setRequested?.(available && dockedOpen);
    return () => setRequested?.(false);
  }, [available, dockedOpen, setRequested]);

  const copyPath = async (path: string | null) => {
    if (!path) return;
    try {
      await navigator.clipboard.writeText(path);
      toast.success('Path copied.');
    } catch {
      toast.error('Failed to copy path.');
    }
  };

  const openRepository = async () => {
    const url = overview.repository?.webUrl;
    if (!url) return;
    const result = await window.electron.openExternalUrl(url);
    if (!result.ok) toast.error(result.message || 'Failed to open repository.');
  };


  // A plain directory has no Git environment to summarize. Other task
  // sections remain available independently when they contain information.
  if (!available) return null;

  const navigateToSession = () => {
    setOpen(false);
    // Transcript and trace navigation resolve against the main chat.
    if (detached && !approvalsOnly && context.sessionId) useAppStore.getState().setActiveSession(context.sessionId);
  };
  const background = context.session && tasks.length > 0 ? (
    <BackgroundTasksControl key={context.session.id} session={context.session} tasks={tasks} approvalsOnly={approvalsOnly} onNavigate={navigateToSession} />
  ) : null;
  const card = open ? (
        <div
          ref={panelRef}
          data-environment-panel={pinnedMode ? 'pinned' : 'overlay'}
          className={`no-drag overflow-hidden rounded-[20px] bg-[var(--popover-bg)] shadow-[var(--popover-shadow-lg)] ${detached ? 'w-[300px] max-w-[calc(100vw-24px)]' : pinnedMode ? 'environment-panel-pinned' : 'absolute right-0 top-full z-[70] mt-1.5 max-h-[min(680px,calc(100vh-64px))] w-[300px] max-w-[calc(100vw-24px)]'}`}
        >
          <div className="scrollbar-slim max-h-[min(680px,calc(100vh-64px))] overflow-y-auto py-2.5">
            {approvalsOnly ? <>
              {/* A member's log is hosted by its workflow. Project panels and
                  trace tabs would promote it into a regular chat with a composer. */}
              {overview.hasRepo && <div className="environment-summary-row" title="Managed by the workflow">
                <FileDiff className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                Changes
                <span className="ml-auto font-mono text-[11px]">
                  {changesIncomplete && 'at least '}+{changeTotals.insertions} −{changeTotals.deletions}
                </span>
              </div>}
              {background}
              <EnvironmentSubagentSection session={context.session} summaries={subagents} onNavigate={navigateToSession} approvalsOnly />
            </> : isMainBot ? background : <>
            {bot && context.session ? <EnvironmentBotSection bot={bot} session={context.session} open={open} onNavigate={() => setOpen(false)} /> : null}
            {!bot && context.sessionId ? <EnvironmentBotTaskSection sessionId={context.sessionId} onNavigate={() => setOpen(false)} /> : null}
            {chatSession ? <>
              <EnvironmentChatSection session={chatSession} open={open} onOpenSources={onOpenSources} onNavigate={() => setOpen(false)} />
              {background}
              <EnvironmentComputerUseSection
                session={context.session}
                sessionId={context.sessionId}
                previewOpen={previewOpen}
              />
              <EnvironmentSubagentSection session={context.session} summaries={subagents} onNavigate={navigateToSession} />
            </> : <>
            {!knownNonGit ? <>
            <div className="flex items-center gap-2 px-3.5 pb-1">
              <div className="flex min-h-7 min-w-0 flex-1 items-center text-[12px] font-medium text-[var(--text-secondary)]">
                Environment
              </div>
              {!context.unavailableReason ? (
                <DropdownMenu.Root modal={false}>
                  <DropdownMenu.Trigger asChild>
                    <button
                      type="button"
                      aria-label="Environment options"
                      title="Environment options"
                      className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]"
                    >
                      <MoreHorizontal className="h-3.5 w-3.5" />
                    </button>
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Portal>
                    <DropdownMenu.Content data-environment-hub-layer align="end" sideOffset={6} className="min-w-[220px] max-w-[280px]">
                      <DropdownMenu.Item
                        disabled={!context.effectiveCwd}
                        onSelect={() => void copyPath(context.effectiveCwd)}
                        title={context.effectiveCwd || undefined}
                        className="flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-[var(--text-primary)] outline-none data-[highlighted]:bg-[var(--sidebar-item-hover)] data-[disabled]:opacity-45"
                      >
                        <Copy className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                        <span>Copy workspace path</span>
                      </DropdownMenu.Item>
                      {overview.repository?.webUrl ? (
                        <DropdownMenu.Item
                          onSelect={() => void openRepository()}
                          title={overview.repository.fullName || undefined}
                          className="flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-[var(--text-primary)] outline-none data-[highlighted]:bg-[var(--sidebar-item-hover)]"
                        >
                          <BrandGithubFilled className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                          <span className="min-w-0 flex-1 truncate">Open repository</span>
                          <ExternalLink className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                        </DropdownMenu.Item>
                      ) : null}
                    </DropdownMenu.Content>
                  </DropdownMenu.Portal>
                </DropdownMenu.Root>
              ) : null}
            </div>
            <div>
              {context.unavailableReason ? (
                <div className="px-3.5 py-2 text-[12px] leading-5 text-[var(--text-muted)]">
                  {context.unavailableReason}
                </div>
              ) : (
                <>
                  <section className="flex flex-col gap-0.5 px-1.5">
                    {overview.hasRepo ? (
                      <SectionRow
                        icon={FileDiff}
                        label="Changes"
                        title={`${branchChanges ? `Compared with ${branchChanges.baseRef}` : 'Uncommitted changes'}${changesIncomplete ? '. Some untracked files were not counted.' : ''}`}
                        onClick={() => onOpenProjectPanel('changes', branchChanges ? 'branch' : 'working-tree')}
                        trailing={changesIncomplete || changeTotals.insertions > 0 || changeTotals.deletions > 0 ? (
                          <span className="flex shrink-0 items-center gap-1 font-mono text-[11px] tabular-nums">
                            {changesIncomplete ? <span className="font-sans text-[var(--text-muted)]">at least</span> : null}
                            <span className="text-emerald-600">+{changeTotals.insertions}</span>
                            <span className="text-[var(--error)]">-{changeTotals.deletions}</span>
                          </span>
                        ) : undefined}
                      />
                    ) : null}
                    {overview.hasRepo && context.session && context.sessionId ? (
                      <SessionWorkspaceControl
                        key={context.contextKey}
                        session={context.session}
                        sessionId={context.sessionId}
                        currentBranch={overview.branch}
                        onWorkspaceGitChanged={git.refresh}
                        variant="panel"
                      />
                    ) : null}
                    {git.loading && !overview.hasRepo ? (
                      <div role="status" className="px-2 py-1 text-[12px] text-[var(--text-muted)]">Checking environment…</div>
                    ) : overview.error && overview.error !== 'not-a-repo' ? (
                      <div role="status" className="px-2 py-1 text-[12px] leading-5 text-[var(--text-muted)]">{overview.error === 'git-error' ? 'Unable to read Git status. Try refreshing.' : overview.error}</div>
                    ) : null}
                  </section>
                  {overview.hasRepo ? <EnvironmentGitActionsSection context={context} git={git} prs={prs} /> : null}

                </>
              )}
            </div>
            </> : null}
            {background}
            {(sources.length > 0 || sourcesError) && onOpenSources ? (
              <section className="environment-summary-section" aria-label="Sources">
                <div className="px-2 text-[11px] font-medium text-[var(--text-muted)]">Sources</div>
                {sources.slice(-3).map(source => <SourceRow key={source.path} source={source} onClick={() => { onOpenSources(source.path); setOpen(false); }} />)}
                <button type="button" className="environment-summary-row w-full" onClick={() => { onOpenSources(null); setOpen(false); }}>
                  <Paperclip className="h-3.5 w-3.5 shrink-0" />
                  <span>View all{sources.length ? ` (${sources.length})` : ''}</span>
                </button>
              </section>
            ) : null}
            {!context.unavailableReason || detached ? (
              <>
                <EnvironmentPullRequestsSection prs={prs} />
                <EnvironmentComputerUseSection
                  session={context.session}
                  sessionId={context.sessionId}
                  previewOpen={previewOpen}
                />
                <EnvironmentSubagentSection session={context.session} summaries={subagents} onNavigate={navigateToSession} />
              </>
            ) : null}
            </>}
            </>}
          </div>
        </div>
  ) : null;

  const trigger = (
      <button
        ref={triggerRef}
        type="button"
        onClick={detached ? undefined : toggle}
        className={`no-drag relative inline-flex h-7 w-7 items-center justify-center rounded-lg text-[11px] font-medium transition-colors ${
          open
            ? 'bg-[var(--sidebar-item-active)] text-[var(--text-primary)]'
            : 'text-[var(--text-secondary)] hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]'
        }`}
        title={!open && running ? `Environment · ${running} running` : 'Environment'}
        aria-label="Open environment panel"
        aria-expanded={open}
      >
        <EnvironmentListIcon />
        {!open && running > 0 && <span aria-hidden="true" className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />}
      </button>
  );
  // Dock headers clip their children and can sit at the bottom of the window.
  if (detached) return (
    <Popover.Root open={dockOpen} onOpenChange={setDockOpen}>
      <Popover.Trigger render={trigger} />
      <Popover.Portal>
        <Popover.Positioner align="end" sideOffset={6} className="z-[85]">
          <Popover.Popup aria-label="Environment" className="outline-none" onPointerDown={event => event.stopPropagation()}>
            {card}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
  return (
    <div className="relative">
      {trigger}
      {pinnedMode && layout?.surface ? createPortal(card, layout.surface) : card}
    </div>
  );
}

/**
 * Navigation index for this pane's subagents. Uses the same summaries as the
 * hub's visibility check, including when no Git environment section exists.
 */
function EnvironmentSubagentSection({ session, summaries, onNavigate, approvalsOnly = false }: {
  approvalsOnly?: boolean;
  session: ActiveEnvironmentContext['session'];
  summaries: ReturnType<typeof deriveSubagentSummaries>;
  onNavigate: () => void;
}) {
  const openSubagentPanel = useAppStore((s) => s.openSubagentPanel);

  if (summaries.length === 0) return null;

  return (
    <section className="environment-summary-section">
      <div className="flex items-center gap-1.5 px-2 text-[11px] font-medium text-[var(--text-muted)]">
        <Users className="h-3 w-3" />
        <span>Subagents</span>
        <span>· {summaries.length}</span>
      </div>
      {summaries.map((s) => {
        const running = s.status === 'pending' && session?.status === 'running';
        return (
          <button
            key={s.id}
            type="button"
            onClick={() => {
              onNavigate();
              if (!approvalsOnly) openSubagentPanel(s.id);
              else if (session) openBackgroundTaskDetail(session.id, { toolUseId: s.id }, true);
            }}
            title={s.persona.functionalName}
            className="environment-summary-row"
          >
            <SubagentAvatar id={s.id} hue={s.persona.colorHue} size={14} />
            <span className="shrink-0">{s.persona.persona}</span>
            <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--text-muted)]">
              {s.persona.functionalName}
            </span>
            {s.status === 'error' ? (
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: 'var(--error)' }} />
            ) : running ? (
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: 'var(--accent)' }} />
            ) : null}
          </button>
        );
      })}
    </section>
  );
}
