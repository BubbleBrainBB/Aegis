import { opensTurn } from '../shared/turn-boundary';
import { EnvironmentPanelProvider } from './components/environment/EnvironmentPanelLayout';
import { DotFieldBackdrop } from './components/DotFieldBackdrop';
import { GoalEditorPanel } from './components/SessionGoal';
import { Settings } from './components/settings/Settings';
import { Image as ImageStudioIcon } from './components/icons';
import { Palette as DesignIcon } from './components/icons';
import { FileText as PageIcon } from './components/icons';
import { useDesignStore, subscribeDesignChanges } from './store/useDesignStore';
import { subscribeAppPreferences, useAppPreferences } from './store/useAppPreferences';
import { shortcutLabel } from '../shared/keyboard-shortcuts';
import { TextInputDialogHost } from './components/ui/text-input-dialog';
import { BotDialogHost } from './components/bots/BotDialog';
import { MainBotAgentDialogHost } from './components/main-bot/MainBotAgent';
import { Activity, lazy, Suspense, useEffect, useRef, useMemo, useState, useCallback, type ReactNode } from 'react';
import * as Dialog from '@/ui/components/ui/dialog';
import * as DropdownMenu from '@/ui/components/ui/dropdown-menu';
import { ConfirmDialogHost } from '@/ui/components/ui/confirm-dialog';
import { ProjectFileMatchDialogHost } from '@/ui/components/ProjectFileMatchDialog';
import { Toaster, toast } from 'sonner';
import { motion } from 'motion/react';
import { SessionRightPanelPresence } from './components/SessionRightPanelPresence';
import {
  Check,
  CloudUpload,
  Copy,
  FileDiff,
  FolderClosed,
  FolderOpen,
  ExternalLink,
  GitBranch,
  GitCommit,
  GitPullRequest,
  CollapseDiagonal,
  ExpandDiagonal,
  Globe,
  MessageCircle,
  MessageSquare,
  Plus,
  Sparkles,
  SquareTerminal,
  Smartphone,
  Target,
  ChevronDown,
  RefreshCw,
  Search,
  Upload,
  Users,
  Workflow,
  X,
} from './components/icons';
import { RightPanelToggleIcon } from './components/RightPanelToggleIcon';
import { useAppStore } from './store/useAppStore';
import { useShallow } from 'zustand/react/shallow';
import { useIPC, sendEvent } from './hooks/useIPC';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { Sidebar } from './components/Sidebar';
import { MainSheet, MainTitlebarRow } from './components/MainSheet';
import { useTabsStore, type TabView } from './store/useTabsStore';
import { usePageStore } from './store/usePageStore';
import { NewSessionView } from './components/NewSessionView';
import { NewTabMenuButton, type NewTabMode } from './components/NewTabMenuButton';
import { parseRemoteProjectPath } from '../shared/remote/remote-path';
import { SessionTitleActions } from './components/SessionTitleActions';
import { SessionActionsMenu } from './components/SessionActionsMenu';
import { LogoShimmer } from './components/LogoShimmer';
import { SessionHandoffProviderRoute } from './components/SessionHandoffIndicator';
import { PromptInput } from './components/PromptInput';
import { InSessionSearch } from './components/search/InSessionSearch';
import { FileTypeIcon } from './components/FileTypeIcon';
import {
  BrowserNativeOverlayContext,
  useBrowserNativeOverlayRegistration,
} from './components/browser/browser-native-overlay';
import { closeRightTerminalPaneTab } from './terminal/terminal-tabs';
import { useIosSimulatorStore } from './store/useIosSimulatorStore';
import { iosSimulatorTabId, iosSimulatorTabUdid } from '../shared/ios-simulator';
import { SubagentAvatar } from './components/SubagentAvatar';
import { DesignAnnotateBridge } from './components/browser/DesignAnnotateBridge';
import { RemoteTaskStates } from './components/RemoteTaskStates';
import { RemoteAccent } from './components/RemoteAccent';
import { getSubagentPersona } from './utils/subagent-persona';
import { WorkspaceHost } from './components/WorkspaceHost';
import { ChatPane } from './components/ChatPane';
import { useBrowserStateStore, type RememberedPage } from './store/useBrowserStateStore';
import { DockEnvironmentHub, EnvironmentHub } from './components/environment/EnvironmentHub';
import { SessionSourcesPanel } from './components/SessionSourcesPanel';
import { useSessionSources } from './hooks/useSessionSources';
import {
  createTerminalTabId,
  getRightUtilityTabKind,
  isRightUtilityLauncherTab,
  isRightUtilitySimulatorTab,
  isRightUtilityTerminalTab,
  SIMULATOR_PICK_TAB,
  sessionSourceTabPath,
} from './utils/right-utility-tabs';
import { openSessionSource } from './lib/image-studio';
import { useImageStudioStore } from './store/useImageStudioStore';
import { Paperclip } from './components/icons';
import { useActiveEnvironmentContext } from './components/environment/useActiveEnvironmentContext';
import { useGitEnvironment } from './components/environment/useGitEnvironment';
import { ErrorBoundary } from './components/ErrorBoundary';
import { useCodexModelConfig } from './hooks/useCodexModelConfig';
import { renderAppearance, setWindowFullScreen } from './theme/themes';
import { extractLatestSuccessfulHtmlArtifactFromLatestTurn } from './utils/artifacts';
import { extractGeneratedMediaFromMessages } from './utils/generated-media';
import { openGeneratedMediaInFilesPanel } from './components/GeneratedMediaGallery';
import { openHtmlFileInBrowserTab } from './utils/html-preview';
import { getBrowserUtilitySessionId } from './utils/browser-utility';
import { openUrlInBrowserSession } from './utils/html-preview';
import { resolveAddress } from '../shared/browser-address';
import { AgentOnboardingView, useAgentOnboardingGate } from './components/onboarding/AgentOnboardingView';
import { resolveCodexModel } from './utils/codex-model';
import { startQueueAutoFlush } from './lib/queue-auto-flush';
import * as DialogPrimitive from '@/ui/components/ui/dialog';
import { getTaskTabSessionId, getWorkflowMemberSessionId, isSideChatPendingTab } from './utils/right-utility-tabs';
import { MainBotTaskStateIcon } from './components/main-bot/MainBotTaskChip';
import { openTask } from './utils/task-state';
import { followWindowFocus } from './utils/window-focus';
import { buildWorkspaceReviewSelection } from './utils/review-diff-selection';
import { useWorkflowStore, workflowSessionLabel } from './store/useWorkflowStore';
import { getDockedRightPanelMaxWidth, resolveDockedRightPanelWidth, RIGHT_PANEL_MIN_WIDTH } from './utils/right-panel-width';
import { ResizableRightPane } from './components/ResizableRightPane';
import type {
  SessionStatus,
  ProjectUtilityPanelKind,
  ProjectUtilityPanelTarget,
  ProjectUtilityTabDescriptor,
  GitPatchScope,
} from './types';

const COMMIT_GENERATION_MIN_VISIBLE_MS = 450;

// Secondary workspaces and the heavy right-pane tools (xterm, CodeMirror,
// @pierre/diffs, the design canvas) load when first shown, so a cold start
// parses the chat shell only. Settings and the goal editor are not here: the
// sidebar and the composer import their modules anyway, so a lazy import
// would split nothing.
const ImageStudioPanel = lazy(() => import('./components/ImageStudioPanel').then((m) => ({ default: m.ImageStudioPanel })));
const ImageStudioFileActions = lazy(() => import('./components/ImageStudioPanel').then((m) => ({ default: m.ImageStudioFileActions })));
const DesignPanel = lazy(() => import('./components/design/DesignPanel').then((m) => ({ default: m.DesignPanel })));
const AutomationsView = lazy(() => import('./components/AutomationsView').then((m) => ({ default: m.AutomationsView })));
const PagesView = lazy(() => import('./components/pages/PagesView').then((m) => ({ default: m.PagesView })));
const PagePanel = lazy(() => import('./components/pages/PagePanel').then((m) => ({ default: m.PagePanel })));
const TasksView = lazy(() => import('./components/TasksView').then((m) => ({ default: m.TasksView })));
const PullRequestsView = lazy(() => import('./components/PullRequestsView').then((m) => ({ default: m.PullRequestsView })));
const SkillMarketSettingsContent = lazy(() => import('./components/settings/SkillMarketSettings').then((m) => ({ default: m.SkillMarketSettingsContent })));
const ProjectTreePanel = lazy(() => import('./components/ProjectTreePanel').then((m) => ({ default: m.ProjectTreePanel })));
const AegisDiffPanel = lazy(() => import('./components/AegisDiffPanel').then((m) => ({ default: m.AegisDiffPanel })));
const BrowserPanel = lazy(() => import('./components/browser/BrowserPanel').then((m) => ({ default: m.BrowserPanel })));
const RightTerminalPanel = lazy(() => import('./components/RightTerminalPanel').then((m) => ({ default: m.RightTerminalPanel })));
const IosSimulatorPanel = lazy(() => import('./components/IosSimulatorPanel').then((m) => ({ default: m.IosSimulatorPanel })));
const SubagentPanel = lazy(() => import('./components/SubagentPanel').then((m) => ({ default: m.SubagentPanel })));

/** One lazily loaded right-pane panel: while its code arrives, only that panel is missing, not its neighbours. */
function LazyPanel({ children }: { children: ReactNode }) {
  return <Suspense fallback={null}>{children}</Suspense>;
}

const RIGHT_UTILITY_PANEL_WIDTH_STORAGE_KEY = 'cowork.rightUtilityPanelWidth';
const RIGHT_UTILITY_PANEL_DEFAULT_WIDTH = 820;
// Codex-parity “Don’t ask again” flag for destroying a side chat on close.
const SIDE_CHAT_CLOSE_CONFIRM_STORAGE_KEY = 'cowork.skipSideChatCloseConfirm';

function clampRightUtilityPanelWidth(width: number): number {
  return Math.max(RIGHT_PANEL_MIN_WIDTH, Math.round(width));
}

function isProjectUtilityFileTab(target: ProjectUtilityPanelTarget | null | undefined): boolean {
  return target === 'files' || Boolean(target?.startsWith('files:'));
}

function isProjectUtilityBrowserTab(target: ProjectUtilityPanelTarget | null | undefined): boolean {
  return target === 'browser' || Boolean(target?.startsWith('browser:'));
}

function isProjectUtilitySubagentTab(target: ProjectUtilityPanelTarget | null | undefined): boolean {
  return target === 'subagent' || Boolean(target?.startsWith('subagent:'));
}

function isProjectUtilitySideChatTab(target: ProjectUtilityPanelTarget | null | undefined): boolean {
  return Boolean(target?.startsWith('side-chat:'));
}

function getProjectUtilitySideChatSessionId(target: ProjectUtilityPanelTarget): string {
  return target.slice('side-chat:'.length);
}

function getProjectUtilitySubagentId(target: ProjectUtilityPanelTarget): string | null {
  return target.startsWith('subagent:') ? target.slice('subagent:'.length) : null;
}

function getProjectUtilityTabKind(target: ProjectUtilityPanelTarget): ProjectUtilityPanelKind {
  return getRightUtilityTabKind(target);
}

function getBrowserUtilityLabel(page: RememberedPage | null | undefined): string {
  const title = page?.title?.trim();
  if (title && title !== 'New tab' && title !== 'New page') return title;
  const url = page?.url?.trim();
  if (!url || url === 'about:blank') return 'Browser';
  try {
    return new URL(url).hostname || 'Browser';
  } catch {
    return url;
  }
}

function getDefaultRightUtilityPanelWidth(): number {
  if (typeof window === 'undefined') {
    return RIGHT_UTILITY_PANEL_DEFAULT_WIDTH;
  }
  const stored = window.localStorage.getItem(RIGHT_UTILITY_PANEL_WIDTH_STORAGE_KEY);
  const parsed = stored ? Number(stored) : Number.NaN;
  if (!Number.isFinite(parsed)) {
    return RIGHT_UTILITY_PANEL_DEFAULT_WIDTH;
  }
  return clampRightUtilityPanelWidth(parsed);
}

function wait(ms: number) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function getDefaultWindowShellRounded(): boolean {
  return typeof navigator !== 'undefined' && navigator.platform.toLowerCase().includes('mac');
}

export function App() {
  useEffect(subscribeAppPreferences, []);
  const electronAvailable =
    typeof window !== 'undefined' &&
    typeof window.electron !== 'undefined' &&
    typeof window.electron.onServerEvent === 'function';

  // Initialize IPC communication
  useIPC();

  // Initialize global keyboard shortcuts
  const codexModelConfig = useCodexModelConfig();
  const [windowShellRounded, setWindowShellRounded] = useState(getDefaultWindowShellRounded);
  // Session id of a side chat pending destructive-close confirmation.
  const [reviewSidebarHost, setReviewSidebarHost] = useState<HTMLDivElement | null>(null);
  const [sideChatCloseRequest, setSideChatCloseRequest] = useState<string | null>(null);
  const [rightUtilityPanelWidth, setRightUtilityPanelWidthState] = useState(getDefaultRightUtilityPanelWidth);
  const [browserNativeOverlaySources, setBrowserNativeOverlaySources] = useState<Set<string>>(
    () => new Set()
  );
  const skinHostRef = useRef<HTMLDivElement>(null);
  const [skinHostWidth, setSkinHostWidth] = useState(() =>
    typeof window === 'undefined' ? RIGHT_UTILITY_PANEL_DEFAULT_WIDTH : window.innerWidth
  );
  const [activeProjectFileTabs, setActiveProjectFileTabs] = useState<
    Record<string, { filePath: string; name: string } | null>
  >({});
  const browserSessionStates = useBrowserStateStore((s) => s.pages);
  const removeBrowserSessionState = useBrowserStateStore((s) => s.forget);

  // P2: subscribe with a shallow-picked selector instead of the whole store —
  // App must NOT re-render for unrelated store changes (most importantly:
  // streaming deltas of non-active sessions). `sessions` is deliberately NOT
  // picked here; the active session and the status-transition effect below
  // use narrower subscriptions.
  const {
    connected,
    activeSessionId,
    activeWorkspace,
    sidebarCollapsed,
    chatLayoutMode,
    savedSplitVisible,
    activePaneId,
    chatPanes,
    chatSplitRatio,
    showNewSession,
    newSessionKey,
    projectCwd,
    showSettings,
    projectTreeCollapsed,
    projectPanelView,
    rightUtilityTabs,
    activeRightUtilityTab,
    rightUtilityPanelHidden,
    rightUtilityInstantRevealPending,
    sideChats,
    pendingProjectFileOpen,
    rightPanelFullscreen,
    rightPanelFullscreenChat,
    sessionsLoaded,
    setProjectTreeCollapsed,
    setProjectPanelView,
    setBrowserPanelOpen,
    setActiveRightUtilityTab,
    openRightUtilityTab,
    openSideChat,
    destroySideChat,
    clearPendingProjectFileOpen,
    closeRightUtilityTab: closeRightUtilityTabInStore,
    closeRightUtilityPanels: closeRightUtilityPanelsInStore,
    showRightUtilityPanels,
    setRightPanelFullscreen,
    setRightPanelFullscreenChat,
    globalError,
    clearGlobalError,
    theme,
    themeState,
    uiFontFamily,
    chatCodeFontFamily,
    skinImageData,
    skinOpacity,
  } = useAppStore(
    useShallow((s) => ({
      connected: s.connected,
      activeSessionId: s.activeSessionId,
      activeWorkspace: s.activeWorkspace,
      sidebarCollapsed: s.sidebarCollapsed,
      chatLayoutMode: s.chatLayoutMode,
      savedSplitVisible: s.savedSplitVisible,
      activePaneId: s.activePaneId,
      chatPanes: s.chatPanes,
      chatSplitRatio: s.chatSplitRatio,
      showNewSession: s.showNewSession,
      newSessionKey: s.newSessionKey,
      projectCwd: s.projectCwd,
      showSettings: s.showSettings,
      projectTreeCollapsed: s.projectTreeCollapsed,
      projectPanelView: s.projectPanelView,
      rightUtilityTabs: s.rightUtilityTabs,
      activeRightUtilityTab: s.activeRightUtilityTab,
      rightUtilityPanelHidden: s.rightUtilityPanelHidden,
      rightUtilityInstantRevealPending: s.rightUtilityInstantRevealPending,
      sideChats: s.sideChats,
      pendingProjectFileOpen: s.pendingProjectFileOpen,
      rightPanelFullscreen: s.rightPanelFullscreen,
      rightPanelFullscreenChat: s.rightPanelFullscreenChat,
      sessionsLoaded: s.sessionsLoaded,
      setProjectTreeCollapsed: s.setProjectTreeCollapsed,
      setProjectPanelView: s.setProjectPanelView,
      setBrowserPanelOpen: s.setBrowserPanelOpen,
      setActiveRightUtilityTab: s.setActiveRightUtilityTab,
      openRightUtilityTab: s.openRightUtilityTab,
      openSideChat: s.openSideChat,
      destroySideChat: s.destroySideChat,
      clearPendingProjectFileOpen: s.clearPendingProjectFileOpen,
      closeRightUtilityTab: s.closeRightUtilityTab,
      closeRightUtilityPanels: s.closeRightUtilityPanels,
      showRightUtilityPanels: s.showRightUtilityPanels,
      setRightPanelFullscreen: s.setRightPanelFullscreen,
      setRightPanelFullscreenChat: s.setRightPanelFullscreenChat,
      globalError: s.globalError,
      clearGlobalError: s.clearGlobalError,
      theme: s.theme,
      themeState: s.themeState,
      uiFontFamily: s.uiFontFamily,
      chatCodeFontFamily: s.chatCodeFontFamily,
      skinImageData: s.skinImageData,
      skinOpacity: s.skinOpacity,
    }))
  );

  // Skin layout adapts to the image: portrait images pin right at full
  // height (subject stays uncropped), landscape images cover the whole area.
  // null = dimensions not known yet; skip rendering to avoid a one-frame
  // wrong layout.
  const [skinLayout, setSkinLayout] = useState<'cover' | 'portrait' | null>(null);
  useEffect(() => {
    if (!skinImageData) {
      setSkinLayout(null);
      return;
    }
    let cancelled = false;
    const image = new window.Image();
    image.onload = () => {
      if (cancelled) return;
      setSkinLayout(image.naturalHeight > image.naturalWidth ? 'portrait' : 'cover');
    };
    image.src = skinImageData;
    return () => {
      cancelled = true;
    };
  }, [skinImageData]);

  const sessionStatusSnapshotRef = useRef(new Map<string, SessionStatus>());
  const pendingAutoPreviewSessionsRef = useRef(new Set<string>());
  const autoPreviewedArtifactsRef = useRef(new Set<string>());
  // Narrow subscription: re-renders only when the ACTIVE session's object
  // changes. Background sessions' streaming deltas replace their own entry in
  // the sessions map but keep this reference intact.
  const activeSession = useAppStore((s) =>
    s.activeSessionId ? s.sessions[s.activeSessionId] ?? null : null
  );

  // Queue auto-flush must outlive any single pane: a queued message's turn
  // can complete while its session is shown nowhere.
  useEffect(() => {
    startQueueAutoFlush();
  }, []);

  const designVisible = !showSettings && activeWorkspace === 'design';
  // Reveal the library as soon as the chunk arrives. Suspending the new
  // Activity on its first render can hold the grid behind a fallback.
  const [designModule, setDesignModule] = useState<typeof import('./components/design/DesignSection')>();
  useEffect(() => {
    if (!designVisible || designModule) return;
    void import('./components/design/DesignSection').then(setDesignModule, () => toast.error('Could not load Design'));
  }, [designVisible, designModule]);

  // Tabs mirror: every in-app navigation (sidebar, back/forward)
  // lands here and is recorded on the active tab — as its current view and
  // as an entry in its back/forward history — so tab switching and
  // Back/Forward can replay it later. Settings is a modal surface, not a tab.
  const activePageId = usePageStore((state) => state.activePageId);
  const designSection = useDesignStore((state) => state.section);
  useEffect(() => {
    if (showSettings) return;
    let view: TabView;
    if (activeWorkspace === 'chat') {
      view = { kind: 'chat', sessionId: showNewSession ? null : activeSessionId };
    } else if (activeWorkspace === 'pages') {
      view = { kind: 'pages', pageId: activePageId };
    } else if (activeWorkspace === 'design') {
      view = { kind: 'design', section: designSection };
    } else if (
      activeWorkspace === 'tasks' ||
      activeWorkspace === 'automations' ||
      activeWorkspace === 'prs' ||
      activeWorkspace === 'skills'
    ) {
      view = { kind: activeWorkspace };
    } else {
      return;
    }
    useTabsStore.getState().setActiveTabView(view);
  }, [activeWorkspace, activeSessionId, activePageId, designSection, showNewSession, showSettings]);

  useEffect(() => {
    if (!electronAvailable) {
      return;
    }

    const unsubscribe = window.electron.onWindowShellState((state) => {
      setWindowShellRounded(state.rounded);
      setWindowFullScreen(state.fullScreen);
    });

    void window.electron.getWindowShellState().then((state) => {
      setWindowShellRounded(state.rounded);
      setWindowFullScreen(state.fullScreen);
    });
    const stopFollowingFocus = followWindowFocus();

    return () => {
      unsubscribe();
      stopFollowingFocus();
    };
  }, [electronAvailable]);

  const agentOnboarding = useAgentOnboardingGate(electronAvailable);

  if (!electronAvailable) {
    return (
      <div className="flex h-full items-center justify-center bg-[var(--bg-primary)] p-8">
        <div className="max-w-md text-center">
          <div className="text-lg font-semibold text-[var(--text-primary)]">Electron bridge unavailable</div>
          <div className="mt-2 text-sm text-[var(--text-secondary)]">
            The renderer started without the preload bridge. Restart the app from Electron instead of opening the Vite URL directly.
          </div>
        </div>
      </div>
    );
  }
  const environmentContext = useActiveEnvironmentContext();
  const sessionSources = useSessionSources(environmentContext.session);
  const openSources = useCallback((path: string | null) => {
    if (!environmentContext.sessionId) return;
    const source = path ? sessionSources.sources.find(source => source.path === path) : null;
    if (path && !source) return;
    openSessionSource(environmentContext.sessionId, source ?? null);
  }, [environmentContext.sessionId, sessionSources.sources]);
  const gitEnvironment = useGitEnvironment(environmentContext.effectiveCwd, environmentContext.contextKey);
  // The worktree the card followed is gone (agent removed it, cleaned up by hand).
  const followedAgentWorktreeGone = Boolean(environmentContext.session?.agentWorktreePath)
    && gitEnvironment.overview.error === 'not-a-repo';
  useEffect(() => {
    if (followedAgentWorktreeGone && environmentContext.sessionId) {
      void window.electron.clearAgentWorktree(environmentContext.sessionId, true);
    }
  }, [environmentContext.sessionId, followedAgentWorktreeGone]);
  const refreshEnvironmentGit = useCallback(async () => {
    await gitEnvironment.refresh();
  }, [gitEnvironment.refresh]);

  useEffect(() => {
    if (connected) {
      sendEvent({ type: 'session.list' });
      sendEvent({ type: 'mcp.get-config' });
    }
  }, [connected]);

  const prevGitContextKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const contextChanged = prevGitContextKeyRef.current !== environmentContext.contextKey;
    prevGitContextKeyRef.current = environmentContext.contextKey;
    // Switching tasks reuses the 60s cwd cache instead of spawning git on every
    // click; message/status updates within the same task force a fresh check.
    void gitEnvironment.refresh({ force: !contextChanged });
  }, [
    environmentContext.contextKey,
    environmentContext.session?.messages.length,
    environmentContext.session?.status,
    gitEnvironment.refresh,
  ]);

  useEffect(() => {
    void window.electron.saveUiResumeState({
      activeSessionId,
      showNewSession,
      projectCwd,
      projectTreeCollapsed,
      projectPanelView,
      chatLayoutMode,
      savedSplitVisible,
      activePaneId,
      chatPanes: {
        primary: {
          id: 'primary',
          sessionId: chatPanes.primary.sessionId,
          surface: chatPanes.primary.surface,
        },
        secondary: {
          id: 'secondary',
          sessionId: chatPanes.secondary.sessionId,
          surface: chatPanes.secondary.surface,
        },
      },
      chatSplitRatio,
    });
  }, [
    activePaneId,
    activeSessionId,
    chatLayoutMode,
    savedSplitVisible,
    chatPanes,
    chatSplitRatio,
    projectCwd,
    projectPanelView,
    projectTreeCollapsed,
    showNewSession,
  ]);

  const activateRightUtilityContent = useCallback((target: ProjectUtilityPanelTarget) => {
    const targetKind = getProjectUtilityTabKind(target);

    if (targetKind === 'files' || targetKind === 'review') {
      setBrowserPanelOpen(false);
      setProjectPanelView(targetKind === 'review' ? 'changes' : 'files');
      setProjectTreeCollapsed(false);
      return;
    }

    if (targetKind === 'browser') {
      setBrowserPanelOpen(true);
      setProjectTreeCollapsed(true);
      return;
    }

    setBrowserPanelOpen(false);
    setProjectTreeCollapsed(true);
  }, [
    setBrowserPanelOpen,
    setProjectPanelView,
    setProjectTreeCollapsed,
  ]);

  const openEnvironmentProjectPanel = useCallback((view: 'files' | 'changes', scope?: GitPatchScope) => {
    // The panel keeps its last source (often a turn); a row that shows totals
    // for one scope has to land on that scope.
    if (view === 'changes' && scope) {
      useAppStore.getState().setReviewDiffSelection(buildWorkspaceReviewSelection(scope));
    }
    openRightUtilityTab(view === 'changes' ? 'review' : 'files');
  }, [openRightUtilityTab]);

  const setRightUtilityPanelWidth = useCallback((width: number) => {
    const nextWidth = clampRightUtilityPanelWidth(width);
    setRightUtilityPanelWidthState(nextWidth);
    window.localStorage.setItem(RIGHT_UTILITY_PANEL_WIDTH_STORAGE_KEY, String(nextWidth));
  }, []);

  const setBrowserNativeOverlayOpen = useCallback((sourceId: string, open: boolean) => {
    setBrowserNativeOverlaySources((currentSources) => {
      if (currentSources.has(sourceId) === open) return currentSources;
      const nextSources = new Set(currentSources);
      if (open) {
        nextSources.add(sourceId);
      } else {
        nextSources.delete(sourceId);
      }
      return nextSources;
    });
  }, []);

  const browserNativeOverlayContextValue = useMemo(
    () => ({
      hidden: browserNativeOverlaySources.size > 0,
      setOverlayOpen: setBrowserNativeOverlayOpen,
    }),
    [browserNativeOverlaySources, setBrowserNativeOverlayOpen]
  );

  useEffect(() => {
    const skinHost = skinHostRef.current;
    if (!skinHost) return;

    const updateWidth = () => {
      const nextWidth = Math.round(skinHost.getBoundingClientRect().width);
      setSkinHostWidth((currentWidth) => currentWidth === nextWidth ? currentWidth : nextWidth);
    };

    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(skinHost);
    return () => observer.disconnect();
  }, []);

  const renderedRightUtilityPanelWidth = rightPanelFullscreen
    ? rightUtilityPanelWidth
    : resolveDockedRightPanelWidth(rightUtilityPanelWidth, skinHostWidth);

  // The panel the right pane has open, whether or not it is showing.
  const remoteSession = !!activeSession?.device || !!parseRemoteProjectPath(activeSession?.cwd);
  const openUtilityPanel = useMemo(() => {
    // Files, git and terminals here belong to this Mac; a session on another one has none of them yet.
    if (rightUtilityPanelHidden || remoteSession) return null;
    if (activeRightUtilityTab) return getProjectUtilityTabKind(activeRightUtilityTab);
    return null;
  }, [activeRightUtilityTab, rightUtilityPanelHidden, remoteSession]);

  // A fullscreen pane keeps the main session as its first tab; this is true
  // while that tab is the one showing.
  const fullscreenChatShown =
    rightPanelFullscreenChat &&
    rightPanelFullscreen !== null &&
    openUtilityPanel !== null &&
    !showSettings &&
    activeWorkspace === 'chat';

  // The panel the right pane is showing.
  const activeUtilityPanel = fullscreenChatShown ? null : openUtilityPanel;

  const activeLauncherTab =
    activeUtilityPanel === 'launcher' && activeRightUtilityTab ? activeRightUtilityTab : undefined;

  // A docked right pane continues the main view's sheet on its right edge.
  const rightPaneDocked =
    !showSettings && activeWorkspace === 'chat' && activeUtilityPanel !== null && rightPanelFullscreen === null;

  const closeRightUtilityPanels = useCallback(() => {
    closeRightUtilityPanelsInStore();
  }, [closeRightUtilityPanelsInStore]);

  const selectRightUtilityTab = useCallback((target: ProjectUtilityPanelTarget) => {
    if (target.startsWith('images:')) {
      const sessionId = target.slice(7);
      const studio = useImageStudioStore.getState().sessions[sessionId];
      const source = studio?.sourceAttachments?.[studio.activePath];
      if (source) { openSessionSource(sessionId, source); return; }
    }
    const source = sessionSources.sources.find(source => source.path === sessionSourceTabPath(target));
    if (source?.kind === 'image' && environmentContext.sessionId) {
      openSessionSource(environmentContext.sessionId, source);
      return;
    }
    setActiveRightUtilityTab(target);
    activateRightUtilityContent(target);
  }, [activateRightUtilityContent, setActiveRightUtilityTab, sessionSources.sources, environmentContext.sessionId]);

  const closeRightUtilityTab = useCallback((target: ProjectUtilityPanelTarget) => {
    const kind = getProjectUtilityTabKind(target);
    if (isSideChatPendingTab(target)) {
      // The loading tab is not closable (Codex parity) — it resolves into
      // the real tab or drops itself when the fork fails.
      return;
    }
    if (kind === 'side-chat' && isProjectUtilitySideChatTab(target)) {
      // Ephemeral by design (Codex parity): closing destroys the forked
      // conversation. Confirm first when the user actually said something in
      // it, unless they opted out; virgin forks go without a dialog.
      const sessionId = getProjectUtilitySideChatSessionId(target);
      const entry = sideChats[sessionId];
      if (!entry) {
        closeRightUtilityTabInStore(target);
        return;
      }
      const skipConfirm =
        entry.userTurns === 0 ||
        window.localStorage.getItem(SIDE_CHAT_CLOSE_CONFIRM_STORAGE_KEY) === 'skip';
      if (skipConfirm) {
        destroySideChat(sessionId);
      } else {
        setSideChatCloseRequest(sessionId);
      }
      return;
    }
    if (kind === 'browser') {
      // Removing a browser tab must also tear down its native WebContentsView.
      // The in-chrome close button does this; the tab-strip close used to only
      // drop the tab, leaving the page attached to the window where it floated
      // over whatever replaced the tab (e.g. the Side Chat). close() is
      // idempotent, so routing both close paths through here is safe. With no
      // chat open the tab belongs to the standalone browser session.
      const browserSessionId = getBrowserUtilitySessionId(activeSessionId, target);
      void window.electron.browser.close({ sessionId: browserSessionId }).catch(() => {});
      removeBrowserSessionState(browserSessionId);
    }
    if (kind === 'terminal') {
      // Leaving a terminal tab (another session, Settings) keeps its shells
      // running, so closing it is what ends them.
      closeRightTerminalPaneTab(activeSessionId, target);
    }
    closeRightUtilityTabInStore(target);
  }, [activeSessionId, closeRightUtilityTabInStore, destroySideChat, removeBrowserSessionState, sideChats]);

  const sourceImageLabel = useImageStudioStore(state => {
    const studio = state.sessions[environmentContext.sessionId ?? ''];
    return studio?.view === 'single' ? studio.sourceAttachments?.[studio.activePath]?.name : undefined;
  });
  const workflowRuns = useWorkflowStore((state) => state.runs);
  // Declared before the descriptors below, which read it while rendering.
  const workflowMemberRunningIds = useAppStore(
    useShallow((s) =>
      s.rightUtilityTabs
        .map((tab) => getWorkflowMemberSessionId(tab))
        .filter((id): id is string => Boolean(id) && s.sessions[id!]?.status === 'running')
    )
  );
  // A task tab is named after its task; one entry per tab, empty for the other kinds.
  const taskTabTitles = useAppStore(
    useShallow((s) =>
      s.rightUtilityTabs.map((tab) => {
        const id = getTaskTabSessionId(tab);
        return id ? s.sessions[id]?.title ?? '' : '';
      })
    )
  );
  useEffect(() => subscribeDesignChanges(useTabsStore.getState().forgetDesign), []);
  const designTitles = useDesignStore((s) => s.titles);
  const pageList = usePageStore((state) => state.pages);
  const pageTitles = useMemo(() => Object.fromEntries(pageList.map((page) => [page.id, page.title])), [pageList]);
  const simulatorViews = useIosSimulatorStore((s) => s.views);
  // New tab offers the simulator only in iOS app work.
  const simulatorCwd = activeSession?.cwd || projectCwd || '';
  const [iosProject, setIosProject] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setIosProject(false);
    if (!simulatorCwd || !window.electron?.iosSimulator) return;
    void window.electron.iosSimulator
      .project(simulatorCwd)
      .then((info) => {
        if (!cancelled) setIosProject(info.isIosProject);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [simulatorCwd]);
  const rightUtilityTabDescriptors = useMemo<ProjectUtilityTabDescriptor[]>(() => {
    const workspaceLeaf = getPathLeaf(activeSession?.cwd || projectCwd || '');
    return rightUtilityTabs.map((tab) => {
      const kind = getProjectUtilityTabKind(tab);
      if (kind === 'images') return { id: tab, kind, label: tab === `images:${environmentContext.sessionId}` && sourceImageLabel || 'Images' };
      if (kind === 'goal') return { id: tab, kind, label: 'Edit goal' };
      if (kind === 'design') return { id: tab, kind, label: tab.startsWith('design:') ? designTitles[tab.slice(7)] || 'Design' : 'Designs' };
      if (kind === 'page') return { id: tab, kind, label: pageTitles[tab.slice(5)] || 'Page' };
      if (kind === 'launcher') return { id: tab, kind, label: 'New tab' };
      if (kind === 'simulator') {
        const udid = iosSimulatorTabUdid(tab);
        return { id: tab, kind, label: (udid && simulatorViews[udid]?.device.name) || 'iOS Simulator' };
      }
      if (kind === 'workflow-member') {
        const memberSessionId = getWorkflowMemberSessionId(tab);
        return {
          id: tab,
          kind,
          label: memberSessionId ? workflowSessionLabel(workflowRuns, memberSessionId) : 'Workflow',
          running: memberSessionId ? workflowMemberRunningIds.includes(memberSessionId) : false,
        };
      }
      if (kind === 'task') return { id: tab, kind, label: taskTabTitles[rightUtilityTabs.indexOf(tab)] || 'Task' };
      if (kind === 'sources') return { id: tab, kind, label: sessionSourceTabPath(tab)?.split(/[\\/]/).pop() || 'Sources' };
      if (kind === 'terminal') {
        // Numbered from the second one on: Terminal, Terminal 2…
        const index = rightUtilityTabs.filter(isRightUtilityTerminalTab).indexOf(tab);
        return { id: tab, kind, label: index > 0 ? `Terminal ${index + 1}` : 'Terminal' };
      }
      if (kind === 'files') {
        return { id: tab, kind, label: activeProjectFileTabs[tab]?.name || 'Files' };
      }
      if (kind === 'review') {
        return { id: tab, kind, label: 'Changes' };
      }
      if (kind === 'browser') {
        // With no chat open the tab belongs to the standalone browser session.
        const remembered = browserSessionStates[getBrowserUtilitySessionId(activeSessionId, tab)] ?? null;
        return {
          id: tab,
          kind,
          label: getBrowserUtilityLabel(remembered),
          favicon: remembered?.favicon ?? null,
        };
      }
      if (kind === 'side-chat') {
        if (isSideChatPendingTab(tab)) {
          return { id: tab, kind, label: 'Side Chat', pending: true };
        }
        const sessionId = getProjectUtilitySideChatSessionId(tab);
        const sideChatIndex = sideChatUtilityTabs.indexOf(tab);
        return {
          id: tab,
          kind,
          label: sideChatIndex <= 0 ? 'Side Chat' : `Side Chat ${sideChatIndex + 1}`,
          running: sideChatRunningIds.includes(sessionId),
        };
      }
      if (kind === 'subagent') {
        // The tab IS the subagent: pixel avatar + persona short name.
        const subagentId = getProjectUtilitySubagentId(tab);
        return {
          id: tab,
          kind,
          label: subagentId ? getSubagentPersona(subagentId).persona : 'Subagent',
          subagentId: subagentId ?? undefined,
        };
      }
      return { id: tab, kind, label: workspaceLeaf || 'Terminal' };
    });
  }, [
    activeProjectFileTabs,
    simulatorViews,
    activeSession?.cwd,
    activeSessionId,
    browserSessionStates,
    designTitles,
    pageTitles,
    projectCwd,
    rightUtilityTabs,
    environmentContext.sessionId,
    sourceImageLabel,
    workflowRuns,
    workflowMemberRunningIds,
    taskTabTitles,
  ]);

  const updateProjectFileTabLabel = useCallback((
    tabId: ProjectUtilityPanelTarget,
    file: { filePath: string; name: string } | null
  ) => {
    setActiveProjectFileTabs((current) => {
      if (current[tabId]?.filePath === file?.filePath && current[tabId]?.name === file?.name) {
        return current;
      }
      return { ...current, [tabId]: file };
    });
  }, []);

  const toggleFilesPanelFullscreen = useCallback(() => {
    setRightPanelFullscreen(rightPanelFullscreen === 'files' ? null : 'files');
  }, [rightPanelFullscreen, setRightPanelFullscreen]);

  const toggleReviewPanelFullscreen = useCallback(() => {
    setRightPanelFullscreen(rightPanelFullscreen === 'review' ? null : 'review');
  }, [rightPanelFullscreen, setRightPanelFullscreen]);

  const toggleBrowserPanelFullscreen = useCallback(() => {
    setRightPanelFullscreen(rightPanelFullscreen === 'browser' ? null : 'browser');
  }, [rightPanelFullscreen, setRightPanelFullscreen]);

  const fileUtilityTabs = useMemo(
    () => rightUtilityTabs.filter(isProjectUtilityFileTab),
    [rightUtilityTabs]
  );
  const browserUtilityTabs = useMemo(
    () => rightUtilityTabs.filter(isProjectUtilityBrowserTab),
    [rightUtilityTabs]
  );
  const subagentUtilityTabs = useMemo(
    () => rightUtilityTabs.filter(isProjectUtilitySubagentTab),
    [rightUtilityTabs]
  );
  const workflowMemberUtilityTabs = useMemo(
    () => rightUtilityTabs.filter((tab) => tab.startsWith('workflow-member:')),
    [rightUtilityTabs]
  );
  const sideChatUtilityTabs = useMemo(
    () => rightUtilityTabs.filter(isProjectUtilitySideChatTab),
    [rightUtilityTabs]
  );
  // Narrow subscription: re-renders App only when a side chat STARTS or STOPS
  // streaming, not on every transcript delta.
  const sideChatRunningIds = useAppStore(
    useShallow((s) =>
      Object.keys(s.sideChats).filter((id) => s.sessions[id]?.status === 'running')
    )
  );

  // "+" and an empty pane's toggle add a Codex-style "New tab".
  const openRightUtilityLauncher = useCallback(() => {
    useAppStore.getState().openRightUtilityLauncherTab();
  }, []);

  const toggleRightUtilityPanel = useCallback(() => {
    if (openUtilityPanel) {
      closeRightUtilityPanels();
      return;
    }
    if (rightUtilityTabs.length > 0) {
      // Re-open with the previous tabs and active tab intact.
      showRightUtilityPanels();
      const target = activeRightUtilityTab ?? rightUtilityTabs[0];
      if (target) activateRightUtilityContent(target);
      return;
    }
    openRightUtilityLauncher();
  }, [
    activateRightUtilityContent,
    activeRightUtilityTab,
    openUtilityPanel,
    closeRightUtilityPanels,
    openRightUtilityLauncher,
    rightUtilityTabs,
    showRightUtilityPanels,
  ]);

  // Goes back to a New tab that is still open rather than piling up another.
  const openNewTab = useCallback((mode: NewTabMode) => {
    const store = useAppStore.getState();
    const retained = store.rightUtilityTabs.find(isRightUtilityLauncherTab);
    if (retained) store.setActiveRightUtilityTab(retained);
    else store.openRightUtilityLauncherTab();
    if (mode === 'full') store.setRightPanelFullscreen('launcher');
  }, []);

  useKeyboardShortcuts({
    toggleRightPanel: toggleRightUtilityPanel,
    toggleFullViewNewTab: () => {
      if (rightPanelFullscreen && !rightPanelFullscreenChat) setRightPanelFullscreen(null);
      else openNewTab('full');
    },
  });

  useEffect(() => {
    if (!activeRightUtilityTab || rightUtilityPanelHidden) return;
    activateRightUtilityContent(activeRightUtilityTab);
  }, [activeRightUtilityTab, activateRightUtilityContent, rightUtilityPanelHidden]);

  // Status-transition watcher (auto-preview of HTML artifacts). Subscribes to
  // a status fingerprint instead of the sessions map so streaming deltas —
  // which replace session objects without changing any status — never
  // re-render App through this path. Message contents are read lazily via
  // getState() at transition time.
  const sessionStatusFingerprint = useAppStore((s) => {
    let fingerprint = '';
    for (const session of Object.values(s.sessions)) {
      fingerprint += `${session.id}:${session.status};`;
    }
    return fingerprint;
  });

  useEffect(() => {
    const sessions = useAppStore.getState().sessions;
    const nextStatuses = new Map<string, SessionStatus>();

    for (const session of Object.values(sessions)) {
      nextStatuses.set(session.id, session.status);

      const previousStatus = sessionStatusSnapshotRef.current.get(session.id);
      if (previousStatus === 'running' && session.status === 'completed' && session.cwd) {
        pendingAutoPreviewSessionsRef.current.add(session.id);
      }

      if (session.status !== 'completed' || !session.cwd) {
        pendingAutoPreviewSessionsRef.current.delete(session.id);
        continue;
      }

      if (!pendingAutoPreviewSessionsRef.current.has(session.id)) {
        continue;
      }

      // Finishing a turn must not replace the user's open image workspace.
      const workspace = useAppStore.getState();
      if (!workspace.rightUtilityPanelHidden && workspace.activeRightUtilityTab === `images:${session.id}`) {
        pendingAutoPreviewSessionsRef.current.delete(session.id);
        continue;
      }

      const artifact = extractLatestSuccessfulHtmlArtifactFromLatestTurn(session.messages);
      if (artifact) {
        const previewKey = `${session.id}:${artifact.toolUseId}`;
        if (autoPreviewedArtifactsRef.current.has(previewKey)) {
          pendingAutoPreviewSessionsRef.current.delete(session.id);
          continue;
        }
        autoPreviewedArtifactsRef.current.add(previewKey);
        // Consume before starting async work. Session navigation must never
        // enqueue this completion again, including after an open failure.
        pendingAutoPreviewSessionsRef.current.delete(session.id);

        const sessionId = session.id;
        // Only auto-preview HTML artifacts for the active chat view; background
        // completions must not spin up browser pages or steal focus.
        if (
          workspace.activeSessionId !== sessionId ||
          workspace.activeWorkspace !== 'chat' ||
          workspace.showSettings
        ) {
          continue;
        }
        void openHtmlFileInBrowserTab({
          cwd: session.worktreePath || session.cwd,
          filePath: artifact.filePath,
          sessionId,
          refreshIfCurrent: true, // The agent just wrote a new version of this file.
        })
          .then(() => {
            const current = useAppStore.getState();
            const currentSession = current.sessions[sessionId];
            if (current.activeSessionId === sessionId && current.activeWorkspace === 'chat'
              && !current.showSettings && currentSession?.status === 'completed'
              && extractLatestSuccessfulHtmlArtifactFromLatestTurn(currentSession.messages)?.toolUseId === artifact.toolUseId) {
              openRightUtilityTab('browser');
            }
          })
          .catch((error) => {
            console.warn('[auto-preview] Could not open HTML artifact:', error);
            if (useAppStore.getState().activeSessionId === sessionId) {
              toast.error(`Failed to preview ${artifact.fileName}: ${error}`);
            }
          });
        continue;
      }

      let latestPromptIndex = -1;
      for (let index = session.messages.length - 1; index >= 0; index -= 1) {
        if (opensTurn(session.messages[index])) {
          latestPromptIndex = index;
          break;
        }
      }
      const generatedMedia = latestPromptIndex >= 0
        ? extractGeneratedMediaFromMessages(session.messages.slice(latestPromptIndex))
        : [];
      const latestMedia = generatedMedia[generatedMedia.length - 1];
      // Generated images stay in the transcript until the user opens them.
      // Keep the existing automatic file preview only for generated videos.
      if (!latestMedia || latestMedia.kind === 'image') {
        pendingAutoPreviewSessionsRef.current.delete(session.id);
        continue;
      }

      const mediaKey = `${session.id}:media:${latestMedia.path}`;
      if (autoPreviewedArtifactsRef.current.has(mediaKey)) {
        pendingAutoPreviewSessionsRef.current.delete(session.id);
        continue;
      }
      autoPreviewedArtifactsRef.current.add(mediaKey);
      if (session.id === activeSessionId) {
        openGeneratedMediaInFilesPanel(
          latestMedia,
          session.cwd,
          useAppStore.getState().openProjectFileInRightPanel
        );
      }
      pendingAutoPreviewSessionsRef.current.delete(session.id);
    }

    sessionStatusSnapshotRef.current = nextStatuses;
  }, [sessionStatusFingerprint, activeSessionId, openRightUtilityTab]);

  useEffect(() => {
    renderAppearance({ mode: theme, state: themeState, uiFontFamily, codeFontFamily: chatCodeFontFamily });
  }, [chatCodeFontFamily, theme, themeState, uiFontFamily]);

  // Global error notification
  useEffect(() => {
    if (globalError) {
      toast.error(globalError, {
        duration: 5000,
        onDismiss: clearGlobalError,
        onAutoClose: clearGlobalError,
      });
    }
  }, [globalError, clearGlobalError]);

  const chatSurfaceVisible =
    !showSettings &&
    activeWorkspace === 'chat' &&
    (chatLayoutMode === 'split' || Boolean(activeSession && !showNewSession));
  const skinVisible = chatSurfaceVisible && Boolean(skinImageData && skinLayout);

  // Session controls in the main view's title bar; a fullscreen pane's tab
  // strip carries them while its chat tab is showing.
  const sessionHeaderActions = (
    <>
      {activeSession ? <SessionActionsMenu session={activeSession} /> : null}
      <EnvironmentHub
        context={environmentContext}
        git={gitEnvironment}
        onOpenProjectPanel={openEnvironmentProjectPanel}
        sources={sessionSources.sources}
        sourcesError={sessionSources.error}
        onOpenSources={openSources}
      />
    </>
  );

  // The title bar's way into a closed right pane: it brings back tabs that are
  // still open, and otherwise offers a New tab.
  const closedPaneEntry = rightUtilityTabs.some((tab) => !isRightUtilityLauncherTab(tab)) ? (
    <PanelLauncher activePanel={null} onToggle={toggleRightUtilityPanel} />
  ) : (
    <NewTabMenuButton onNewTab={openNewTab} />
  );

  const chatTabLabel = activeSession?.title?.trim() || 'New chat';
  const fullscreenChatTab = {
    label: chatTabLabel,
    active: fullscreenChatShown,
    running: activeSession?.status === 'running',
    onSelect: () => setRightPanelFullscreenChat(true),
  };

  // The fullscreen pane's tab strip, shown above the main session while its
  // chat tab is active (the pane draws the same strip over its panels).
  const renderFullscreenTabStrip = (trailingActions?: ReactNode) => (
    <RightUtilityTabStrip
      className={fullscreenTabStripClass(sidebarCollapsed)}
      chatTab={fullscreenChatTab}
      trailingActions={trailingActions}
      tabs={rightUtilityTabDescriptors}
      activeTab={null}
      activePanel={openUtilityPanel}
      browserAvailable={true}
      fullscreen
      onSelectTab={selectRightUtilityTab}
      onCloseTab={closeRightUtilityTab}
      onOpenLauncher={openRightUtilityLauncher}
      onTogglePanel={toggleRightUtilityPanel}
      onToggleFullscreen={() => setRightPanelFullscreen(null)}
    />
  );

  return (
    <BrowserNativeOverlayContext.Provider value={browserNativeOverlayContextValue}>
    <div
      className={`aegis-window-shell flex h-full min-h-0 flex-col ${
        windowShellRounded ? 'aegis-window-shell--rounded' : ''
      }`}
    >
      {/* Themes with a backdrop paint it here, under every panel; it rests while an answer is being written. */}
      <DotFieldBackdrop />
      {/* Codex-style shell: every column starts with its own piece of the
          title-bar row; the sidebar, the main view and the right pane share
          one surface, divided by full-height hairlines. */}
      <div className="flex min-h-0 min-w-0 flex-1">
      <Sidebar reviewSidebarRef={setReviewSidebarHost} />

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {/* Shared chat surface: the wallpaper lives here so it spans both the
          conversation and the utility workspace (including fullscreen). */}
      <div
        ref={skinHostRef}
        className={`aegis-skin-host aegis-main-host relative flex min-h-0 min-w-0 flex-1 overflow-hidden ${
          skinVisible ? 'aegis-skin-host--active' : ''
        }`}
      >
        {skinVisible ? (
          <div aria-hidden className="aegis-skin-layer" style={{ opacity: skinOpacity }}>
            <img
              src={skinImageData!}
              alt=""
              draggable={false}
              className={
                skinLayout === 'portrait'
                  ? 'aegis-skin-layer__image--portrait'
                  : 'aegis-skin-layer__image--cover'
              }
            />
          </div>
        ) : null}

      {/* Main content area — hidden (display:none) when a right panel is fullscreened.
          Uses display:contents when visible so its children still participate as flex items
          of the shared chat surface (preserves existing layout). */}
      {/* The right pane shows only in Home; elsewhere its fullscreen hides nothing. */}
      <div
        className={
          rightPanelFullscreen && !fullscreenChatShown && activeWorkspace === 'chat' && !showSettings
            ? 'hidden'
            : 'contents'
        }
      >
      {!showSettings && activeWorkspace === 'chat' && !sessionsLoaded ? (
        // Held for a conversation or the new-task page, which have no line under the row.
        <MainSheet header={<span data-titlebar-seamless />}>
          <div className="flex-1 min-w-0 bg-[var(--chat-pane-surface)]" />
        </MainSheet>
      ) : showSettings ? (
        <MainSheet>
          <Settings />
        </MainSheet>
      ) : activeWorkspace === 'skills' ? (
        <MainSheet>
        <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-[var(--chat-pane-surface)]">
          <main className="min-w-0 flex-1 overflow-y-auto">
            <div className="mx-auto max-w-[1360px] px-8 py-8">
              <Suspense fallback={null}>
                <SkillMarketSettingsContent />
              </Suspense>
            </div>
          </main>
        </div>
        </MainSheet>
      ) : activeWorkspace === 'tasks' ? (
        <Suspense fallback={null}>
          <TasksView />
        </Suspense>
      ) : activeWorkspace === 'design' ? null : activeWorkspace === 'pages' ? (
        <Suspense fallback={null}>
          <PagesView codexModelConfig={codexModelConfig} />
        </Suspense>
      ) : activeWorkspace === 'automations' ? (
        <MainSheet>
          <Suspense fallback={null}>
            <AutomationsView />
          </Suspense>
        </MainSheet>
      ) : activeWorkspace === 'prs' ? (
        <MainSheet>
          <Suspense fallback={null}>
            <PullRequestsView sidebarHost={reviewSidebarHost} />
          </Suspense>
        </MainSheet>
      ) : chatLayoutMode === 'split' || (activeSession && !showNewSession) ? (
        <EnvironmentPanelProvider>
        <MainSheet
          joinedRight={rightPaneDocked}
          sheetClassName="bg-[var(--chat-pane-surface)]"
          header={
            fullscreenChatShown ? (
              renderFullscreenTabStrip(sessionHeaderActions)
            ) : (
            <div className="flex h-full min-w-0 flex-1 items-center justify-between">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-2 text-[13px]">
                  {activeSession?.handoffSourceProvider ? (
                    <SessionHandoffProviderRoute
                      sourceProvider={activeSession.handoffSourceProvider}
                      targetProvider={activeSession.provider ?? 'claude'}
                    />
                  ) : null}
                  <SessionTitleActions session={activeSession} showMenu={false} tasksCrumb className="text-[13px] font-medium text-[var(--text-primary)]" />
                </div>
              </div>
              <div className="flex shrink-0 items-center justify-end gap-1">
                {remoteSession ? null : sessionHeaderActions}
                {activeUtilityPanel === null && !remoteSession ? (
                  <>
                    <span aria-hidden="true" className="mx-1 h-4 w-px bg-[var(--border)]" />
                    {closedPaneEntry}
                  </>
                ) : null}
              </div>
            </div>
            )
          }
        >
          <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
            <WorkspaceHost
              codexModelConfig={codexModelConfig}
              onWorkspaceGitChanged={refreshEnvironmentGit}
            />
          </div>
        </MainSheet>
        </EnvironmentPanelProvider>
      ) : (
        <MainSheet
          joinedRight={rightPaneDocked}
          header={
            fullscreenChatShown ? (
              renderFullscreenTabStrip()
            ) : (
              // The new-task page runs up into its title bar: no line under the row.
              <div className="flex h-full min-w-0 flex-1 items-center justify-end" data-titlebar-seamless>
                {activeUtilityPanel === null ? closedPaneEntry : null}
              </div>
            )
          }
        >
          <NewSessionView key={newSessionKey} />
        </MainSheet>
      )}
      {/* Preserve the library's visible sandbox frames and scroll position
          across visits. Disconnect effects while hidden and drop editors. */}
      {designModule && (designVisible || !designSection) ? (
        <Activity mode={designVisible ? 'visible' : 'hidden'}>
          <designModule.DesignSection codexModelConfig={codexModelConfig} />
        </Activity>
      ) : designVisible ? (
        <MainSheet header={<h1 className="text-[13.5px] font-semibold text-[var(--text-primary)]" data-titlebar-seamless>Design</h1>}>
          <div aria-busy="true" />
        </MainSheet>
      ) : null}
      </div>

      <SessionRightPanelPresence
        sessionId={activeSessionId}
        active={!showSettings && activeWorkspace === 'chat' && !remoteSession}
      >
      {(ownerChanged) =>
      (openUtilityPanel !== null || (rightUtilityPanelHidden && rightUtilityTabs.length > 0)) ? (
        <RightUtilityWorkspace
          key="right-utility-workspace"
          hidden={activeUtilityPanel === null}
          instantReveal={rightUtilityInstantRevealPending || ownerChanged}
          activePanel={activeUtilityPanel}
          tabs={rightUtilityTabDescriptors}
          activeTab={
            activeRightUtilityTab ??
            (activeUtilityPanel !== 'launcher' ? activeUtilityPanel : null)
          }
          browserAvailable={true}
          width={renderedRightUtilityPanelWidth}
          onWidthChange={setRightUtilityPanelWidth}
          resizable
          maximumWidth={getDockedRightPanelMaxWidth(skinHostWidth)}
          fullscreen={rightPanelFullscreen !== null && !fullscreenChatShown}
          chatTab={rightPanelFullscreen !== null ? fullscreenChatTab : undefined}
          onSelectTab={selectRightUtilityTab}
          onCloseTab={closeRightUtilityTab}
          onOpenLauncher={openRightUtilityLauncher}
          onTogglePanel={toggleRightUtilityPanel}
          onToggleFullscreen={(() => {
            const target =
              activeRightUtilityTab ??
              (activeUtilityPanel !== 'launcher' ? activeUtilityPanel : null);
            const kind = rightUtilityTabDescriptors.find((tab) => tab.id === target)?.kind;
            if (kind === 'images') return () => setRightPanelFullscreen(rightPanelFullscreen === 'images' ? null : 'images');
            if (kind === 'design') return () => setRightPanelFullscreen(rightPanelFullscreen === 'design' ? null : 'design');
            if (kind === 'files') return toggleFilesPanelFullscreen;
            if (kind === 'review') return toggleReviewPanelFullscreen;
            if (kind === 'browser') return toggleBrowserPanelFullscreen;
            if (kind === 'terminal') return () => setRightPanelFullscreen(rightPanelFullscreen === 'terminal' ? null : 'terminal');
            if (kind === 'task') return () => setRightPanelFullscreen(rightPanelFullscreen ? null : 'task');
            if (kind === 'launcher') return () => setRightPanelFullscreen(rightPanelFullscreen ? null : 'launcher');
            // Kinds without a fullscreen view of their own can still leave it.
            if (rightPanelFullscreen) return () => setRightPanelFullscreen(null);
            return null;
          })()}
        >
          {/* One page serves every "New tab"; picking a tool there replaces
              the active New tab in place, like Codex. */}
          <RightPanelLauncherContent
            key={openUtilityPanel === 'launcher' ? activeRightUtilityTab ?? 'launcher' : 'launcher'}
            hidden={activeUtilityPanel !== 'launcher'}
            browserAvailable={true}
            onOpenFiles={() => openRightUtilityTab('files', { newTab: true, replace: activeLauncherTab })}
            onOpenSideChat={() => {
              const launcher = activeLauncherTab;
              void openSideChat(activeSessionId);
              if (launcher) closeRightUtilityTabInStore(launcher);
            }}
            onOpenBrowser={() => openRightUtilityTab('browser', { newTab: true, replace: activeLauncherTab })}
            onOpenReview={() => openRightUtilityTab('review', { replace: activeLauncherTab })}
            onOpenTerminal={() => openRightUtilityTab(createTerminalTabId(), { replace: activeLauncherTab })}
            onOpenDesign={() => openRightUtilityTab('design', { replace: activeLauncherTab })}
            onOpenSimulator={
              iosProject ? () => openRightUtilityTab(SIMULATOR_PICK_TAB, { replace: activeLauncherTab }) : undefined
            }
            onOpenUrl={(typed) => {
              openRightUtilityTab('browser', { newTab: true, replace: activeLauncherTab });
              const browserTab = useAppStore.getState().activeRightUtilityTab ?? 'browser';
              void openUrlInBrowserSession({
                sessionId: getBrowserUtilitySessionId(activeSessionId, browserTab),
                url: resolveAddress(typed),
              }).catch((reason) =>
                toast.error(`Could not open the page: ${reason instanceof Error ? reason.message : String(reason)}`)
              );
            }}
          />
          {fileUtilityTabs.map((tabId) => (
            <LazyPanel key={`${activeSessionId ?? 'new'}:${tabId}`}>
            <ProjectTreePanel
              embedded
              sessionId={activeSessionId}
              utilityTabId={tabId}
              collapsed={activeRightUtilityTab !== tabId}
              activeTab="files"
              onClose={() => closeRightUtilityTab(tabId)}
              onActiveFileTabChange={(file) => updateProjectFileTabLabel(tabId, file)}
              onOpenUtilityTab={openRightUtilityTab}
              openRequest={pendingProjectFileOpen?.tabId === tabId ? pendingProjectFileOpen : null}
              onOpenRequestConsumed={clearPendingProjectFileOpen}
              sharedPanelWidth={renderedRightUtilityPanelWidth}
              onSharedPanelWidthChange={setRightUtilityPanelWidth}
              isFullscreen={
                rightPanelFullscreen === 'files' && !fullscreenChatShown && activeRightUtilityTab === tabId
              }
              onToggleFullscreen={toggleFilesPanelFullscreen}
            />
            </LazyPanel>
          ))}
          {openUtilityPanel === 'sources' && environmentContext.sessionId ? (
            <SessionSourcesPanel
              key={environmentContext.sessionId}
              sessionId={environmentContext.sessionId}
              sources={sessionSources.sources}
              loading={sessionSources.loading}
              error={sessionSources.error}
              onRetry={sessionSources.refresh}
              selectedPath={sessionSourceTabPath(activeRightUtilityTab)}
              onSelect={openSources}
            />
          ) : null}
          {rightUtilityTabs.filter(tab => tab === 'design' || tab.startsWith('design:')).map(tab => (
            <LazyPanel key={`${activeSessionId}:${tab}`}>
              <DesignPanel
                sessionId={activeSessionId}
                documentId={tab.startsWith('design:') ? tab.slice(7) : undefined}
                hidden={activeUtilityPanel !== 'design' || activeRightUtilityTab !== tab}
              />
            </LazyPanel>
          ))}
          {rightUtilityTabs.filter(tab => tab.startsWith('page:')).map(tab => (
            <LazyPanel key={tab}>
              <PagePanel pageId={tab.slice(5)} hidden={activeUtilityPanel !== 'page' || activeRightUtilityTab !== tab} />
            </LazyPanel>
          ))}
          {rightUtilityTabs.filter(tab => tab.startsWith('images:')).map(tab => (
            <LazyPanel key={tab}>
              <ImageStudioPanel sessionId={tab.slice(7)} hidden={activeUtilityPanel === null || activeRightUtilityTab !== tab} fullscreen={rightPanelFullscreen === 'images'} />
            </LazyPanel>
          ))}
          {rightUtilityTabs.filter(tab => tab.startsWith('goal:')).map(tab => (
            <GoalEditorPanel key={tab} sessionId={tab.slice(5)} hidden={activeRightUtilityTab !== tab} />
          ))}
          {rightUtilityTabs.includes('review') ? (
            <LazyPanel key={`${activeSessionId ?? 'new'}:review`}>
            <AegisDiffPanel
              collapsed={activeRightUtilityTab !== 'review'}
              cwd={activeSession?.agentWorktreePath || activeSession?.cwd || projectCwd || null}
              session={activeSession}
              onClose={() => closeRightUtilityTab('review')}
              isFullscreen={
                rightPanelFullscreen === 'review' && !fullscreenChatShown && activeRightUtilityTab === 'review'
              }
              onToggleFullscreen={toggleReviewPanelFullscreen}
            />
            </LazyPanel>
          ) : null}
          {browserUtilityTabs.map((tabId) => (
            <LazyPanel key={`${activeSessionId ?? 'new'}:${tabId}`}>
            <BrowserPanel
              sessionId={activeSessionId}
              browserSessionId={getBrowserUtilitySessionId(activeSessionId, tabId)}
              collapsed={activeUtilityPanel !== 'browser' || activeRightUtilityTab !== tabId}
              width={renderedRightUtilityPanelWidth}
              isFullscreen={rightPanelFullscreen === 'browser' && !fullscreenChatShown}
              onToggleFullscreen={() =>
                setRightPanelFullscreen(rightPanelFullscreen === 'browser' ? null : 'browser')
              }
            />
            </LazyPanel>
          ))}
          {rightUtilityTabs.filter(isRightUtilityTerminalTab).map((tab) => (
            <LazyPanel key={`${activeSessionId ?? 'new'}:${tab}`}>
            <RightTerminalPanel
              embedded
              collapsed={activeUtilityPanel !== 'terminal' || activeRightUtilityTab !== tab}
              width={renderedRightUtilityPanelWidth}
              onWidthChange={setRightUtilityPanelWidth}
              onClose={() => closeRightUtilityTab(tab)}
              sessionId={activeSessionId}
              cwd={activeSession?.cwd || projectCwd || null}
              tabId={tab}
            />
            </LazyPanel>
          ))}
          {rightUtilityTabs.filter(isRightUtilitySimulatorTab).map((tab) => (
            <LazyPanel key={`${activeSessionId ?? 'new'}:${tab}`}>
            <IosSimulatorPanel
              sessionId={activeSessionId}
              udid={iosSimulatorTabUdid(tab)}
              hidden={activeUtilityPanel !== 'simulator' || activeRightUtilityTab !== tab}
              onSelectDevice={(udid) => {
                const next = udid === 'pick' ? SIMULATOR_PICK_TAB : iosSimulatorTabId(udid);
                if (next === tab) return;
                openRightUtilityTab(next, { replace: tab });
              }}
            />
            </LazyPanel>
          ))}
          {subagentUtilityTabs.map((tabId) => (
            <LazyPanel key={`${activeSessionId ?? 'new'}:${tabId}`}>
              <SubagentPanel
                collapsed={activeRightUtilityTab !== tabId}
                sessionId={activeSessionId}
                subagentId={getProjectUtilitySubagentId(tabId) ?? ''}
              />
            </LazyPanel>
          ))}
          {workflowMemberUtilityTabs.map((tabId) => {
            const memberSessionId = getWorkflowMemberSessionId(tabId) ?? '';
            const visible = activeRightUtilityTab === tabId;
            // The workflow drives this session: show its log and any pending
            // approvals, never a composer.
            return (
              <div
                key={`${activeSessionId ?? 'new'}:${tabId}`}
                className={visible ? 'absolute inset-0 z-20 flex min-h-0 min-w-0 flex-col' : 'hidden'}
              >
                <ChatPane
                  paneId={`workflow-member:${memberSessionId}`}
                  sessionId={memberSessionId}
                  isActive={visible}
                  onActivate={() => setActiveRightUtilityTab(tabId)}
                  codexModelConfig={codexModelConfig}
                  showHeader={false}
                  approvalsOnly
                />
              </div>
            );
          })}
          {rightUtilityTabs.filter((tab) => tab.startsWith('task:')).map((tabId) => {
            const taskSessionId = getTaskTabSessionId(tabId) ?? '';
            const visible = activeUtilityPanel === 'task' && activeRightUtilityTab === tabId;
            // A task the main bot handed out, beside the bot's conversation:
            // the whole task, with its composer and its approvals.
            return (
              <div
                key={`${activeSessionId ?? 'new'}:${tabId}`}
                className={visible ? 'absolute inset-0 z-20 flex min-h-0 min-w-0 flex-col' : 'hidden'}
                data-task-tab={taskSessionId}
              >
                <ChatPane
                  paneId={`task:${taskSessionId}`}
                  sessionId={taskSessionId}
                  isActive={visible}
                  onActivate={() => setActiveRightUtilityTab(tabId)}
                  codexModelConfig={codexModelConfig}
                  showHeader={false}
                />
              </div>
            );
          })}
          {sideChatUtilityTabs.map((tabId) => {
            const visible = activeRightUtilityTab === tabId;
            if (isSideChatPendingTab(tabId)) {
              // Fork in flight: Codex-style loading tab body. Not closable —
              // it swaps for the real tab or drops itself on failure.
              return (
                <div
                  key={`${activeSessionId ?? 'new'}:${tabId}`}
                  className={
                    visible
                      ? 'absolute inset-0 z-20 flex min-h-0 min-w-0 flex-col items-center justify-center gap-3'
                      : 'hidden'
                  }
                >
                  <LogoShimmer size={48} />
                  <span className="text-[12px] text-[var(--text-muted)]">Forking conversation…</span>
                </div>
              );
            }
            const sideChatSessionId = getProjectUtilitySideChatSessionId(tabId);
            return (
              <div
                key={`${activeSessionId ?? 'new'}:${tabId}`}
                className={
                  visible
                    ? 'absolute inset-0 z-20 flex min-h-0 min-w-0 flex-col'
                    : 'hidden'
                }
              >
                <ChatPane
                  paneId={`sidechat:${sideChatSessionId}`}
                  sessionId={sideChatSessionId}
                  isActive={visible}
                  onActivate={() => setActiveRightUtilityTab(tabId)}
                  codexModelConfig={codexModelConfig}
                  showHeader={false}
                  onWorkspaceGitChanged={refreshEnvironmentGit}
                />
              </div>
            );
          })}
        </RightUtilityWorkspace>
      ) : null}
      </SessionRightPanelPresence>

      </div>
      </div>
      </div>

      {/* Design-mode annotate delivery: app-level so a note submitted right
          before the browser panel closes still reaches the composer. */}
      <DesignAnnotateBridge />

      {/* Paired phones show each task's state as the sidebar works it out here, and the theme's accent. */}
      <RemoteTaskStates />
      <RemoteAccent />

      {/* Side chat destructive-close confirmation (Codex parity). */}
      {sideChatCloseRequest ? (
        <SideChatCloseConfirmDialog
          onClose={() => setSideChatCloseRequest(null)}
          onConfirm={(dontAskAgain) => {
            if (dontAskAgain) {
              window.localStorage.setItem(SIDE_CHAT_CLOSE_CONFIRM_STORAGE_KEY, 'skip');
            }
            destroySideChat(sideChatCloseRequest);
            setSideChatCloseRequest(null);
          }}
        />
      ) : null}

      {/* Themed replacement for window.confirm() — see confirmDialog() */}
      <ConfirmDialogHost />
      <TextInputDialogHost />
      <BotDialogHost />
      <MainBotAgentDialogHost />
      <ProjectFileMatchDialogHost />

      {/* First-run (or zero-agents) setup: a panel over the empty workspace,
          so the product stays visible while no agent is ready yet. */}
      {agentOnboarding.visible ? <AgentOnboardingView onComplete={agentOnboarding.dismiss} /> : null}

      {/* Toast notifications. A visible browser page is a native view that
          paints over the DOM, so toasts move clear of it: to the chat side,
          or above the page (tab strip and toolbar) when it fills the window. */}
      <Toaster
        position={
          activeUtilityPanel === 'browser'
            ? rightPanelFullscreen === 'browser'
              ? 'top-center'
              : 'bottom-left'
            : 'bottom-center'
        }
        toastOptions={{
          style: {
            background: 'var(--bg-secondary)',
            color: 'var(--text-primary)',
            border: '1px solid var(--border)',
          },
        }}
      />

    </div>
    </BrowserNativeOverlayContext.Provider>
  );
}

/** A browser tab's page favicon; the kind's icon when it fails to load. */
function TabFavicon({ src, fallback: Fallback }: { src: string; fallback: ReturnType<typeof getUtilityTabIcon> }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [src]);
  if (broken || !/^(https?:|data:image\/)/.test(src)) {
    return <Fallback className="h-3.5 w-3.5 flex-shrink-0 text-[var(--text-muted)]" aria-hidden="true" />;
  }
  return <img src={src} alt="" className="h-3.5 w-3.5 flex-shrink-0 rounded-[3px]" onError={() => setBroken(true)} />;
}

function getUtilityTabIcon(target: ProjectUtilityPanelKind) {
  if (target === 'sources') return Paperclip;
  if (target === 'images') return ImageStudioIcon;
  if (target === 'design') return DesignIcon;
  if (target === 'page') return PageIcon;
  if (target === 'goal') return Target;
  if (target === 'terminal') return SquareTerminal;
  if (target === 'simulator') return Smartphone;
  if (target === 'browser' || target === 'launcher') return Globe;
  if (target === 'side-chat') return MessageCircle;
  if (target === 'review') return FileDiff;
  if (target === 'subagent') return Users;
  if (target === 'workflow-member') return Workflow;
  if (target === 'task') return MessageSquare;
  return FolderClosed;
}

function RightUtilityWorkspace({
  hidden,
  instantReveal,
  activePanel,
  tabs,
  activeTab,
  browserAvailable,
  width,
  resizable,
  maximumWidth = 1200,
  fullscreen,
  chatTab,
  onWidthChange,
  onSelectTab,
  onCloseTab,
  onOpenLauncher,
  onTogglePanel,
  onToggleFullscreen,
  children,
}: {
  hidden: boolean;
  /**
   * Skip the width transition for this reveal. Content-driven opens (file links)
   * lay out in one step: animating layout width reflows the chat pane every
   * frame, which janks on heavy transcripts.
   */
  instantReveal: boolean;
  activePanel: PanelLauncherKind | null;
  tabs: ProjectUtilityTabDescriptor[];
  activeTab: ProjectUtilityPanelTarget | null;
  browserAvailable: boolean;
  width: number;
  resizable: boolean;
  maximumWidth?: number;
  fullscreen: boolean;
  /** The main session's tab, leading the strip while the pane is fullscreen. */
  chatTab?: FullscreenChatTab;
  onWidthChange: (width: number) => void;
  onSelectTab: (target: ProjectUtilityPanelTarget) => void;
  onCloseTab: (target: ProjectUtilityPanelTarget) => void;
  /** Show the new-tab page (the pane's tool launcher). */
  onOpenLauncher: () => void;
  onTogglePanel: () => void;
  /** Fullscreen toggle for the active tab; null when it has no fullscreen. */
  onToggleFullscreen: (() => void) | null;
  children: ReactNode;
}) {
  // Consume the instant-reveal flag once the reveal has painted; later
  // opens/closes animate normally again.
  useEffect(() => {
    if (!instantReveal) return;
    const raf = window.requestAnimationFrame(() => {
      useAppStore.getState().clearRightUtilityInstantReveal();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [instantReveal]);

  const sidebarCollapsed = useAppStore((state) => state.sidebarCollapsed);
  const stripProps = {
    tabs,
    activeTab,
    activePanel,
    browserAvailable,
    fullscreen,
    chatTab,
    onSelectTab,
    onCloseTab,
    onOpenLauncher,
    onTogglePanel,
    onToggleFullscreen,
  };

  return (
    <ResizableRightPane
      width={width}
      maximumWidth={maximumWidth}
      defaultWidth={RIGHT_UTILITY_PANEL_DEFAULT_WIDTH}
      hidden={hidden}
      instantReveal={instantReveal}
      fullscreen={fullscreen}
      resizable={resizable}
      activePanel={activePanel}
      onWidthChange={onWidthChange}
    >
      {/* The tab strip is the pane's piece of the title-bar row; the panels
          sit below it. Fullscreen, it takes the main view's title-bar row, so
          the tabs sit where they do over the chat tab. */}
      {fullscreen ? (
        <MainTitlebarRow>
          <RightUtilityTabStrip className={fullscreenTabStripClass(sidebarCollapsed)} {...stripProps} />
        </MainTitlebarRow>
      ) : (
        <RightUtilityTabStrip className="aegis-titlebar-row" {...stripProps} />
      )}

      <div
        className={`aegis-sheet aegis-sheet--pane relative min-h-0 flex-1 overflow-hidden ${
          fullscreen ? `aegis-sheet--pane-fullscreen ${sidebarCollapsed ? '' : 'aegis-sheet--join-left'}` : ''
        }`}
      >
        {children}
      </div>
    </ResizableRightPane>
  );
}

/**
 * Codex-parity confirmation before destroying a side chat with messages in
 * it: the conversation is deleted for good, so offer a "Don't ask again"
 * opt-out alongside the destructive confirm.
 */
function SideChatCloseConfirmDialog({
  onClose,
  onConfirm,
}: {
  onClose: () => void;
  onConfirm: (dontAskAgain: boolean) => void;
}) {
  const [dontAskAgain, setDontAskAgain] = useState(false);
  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[90] bg-black/18 backdrop-blur-[1px]" />
        <DialogPrimitive.Content className="fixed left-1/2 top-1/2 z-[100] w-[min(420px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-[var(--radius-xl)] border border-[var(--border)] bg-[var(--bg-primary)] shadow-[0_24px_60px_rgba(15,23,42,0.18)] outline-none">
          <div className="px-5 pt-5 pb-4">
                  <DialogPrimitive.Title className="text-[14px] font-semibold text-[var(--text-primary)]">
                    Close side chat?
                  </DialogPrimitive.Title>
            <p className="mt-1.5 text-[13px] leading-5 text-[var(--text-secondary)]">
              This side chat will be gone and can&rsquo;t be recovered. Are you sure?
            </p>
            <label className="mt-3 flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={dontAskAgain}
                onChange={(event) => setDontAskAgain(event.target.checked)}
                className="h-3.5 w-3.5 accent-[var(--accent)]"
              />
              Don&rsquo;t ask again
            </label>
          </div>
          <div className="flex justify-end gap-2 border-t border-[var(--border)] px-5 py-3.5">
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-lg border border-[var(--border)] px-3 text-[12px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-primary)]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => onConfirm(dontAskAgain)}
              className="h-8 rounded-lg bg-[var(--error)] px-3 text-[12px] font-medium text-white transition-opacity hover:opacity-90"
            >
              Close side chat
            </button>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/**
 * A fullscreen pane's strip fills the main view's title-bar row and cancels
 * its padding (the strip pads itself), except the left padding that clears
 * the sidebar controls while the sidebar is collapsed.
 */
function fullscreenTabStripClass(sidebarCollapsed: boolean): string {
  return `min-w-0 flex-1 -mr-2 ${sidebarCollapsed ? '' : '-ml-3'}`;
}

/**
 * A tab in the pane's strip. The current one is filled like the rail's
 * current section; a minimum width keeps a short label from making a stub.
 */
const UTILITY_TAB_CLASS = 'flex h-[30px] min-w-[128px] items-center rounded-[9px] text-[13px] transition-colors';
const UTILITY_TAB_ACTIVE = 'bg-[var(--sidebar-item-active)] text-[var(--text-primary)]';
const UTILITY_TAB_IDLE =
  'bg-transparent text-[var(--text-muted)] hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]';

type FullscreenChatTab = {
  label: string;
  active: boolean;
  running: boolean;
  onSelect: () => void;
};

function RightUtilityTabStrip({
  className = '',
  chatTab,
  trailingActions,
  tabs,
  activeTab,
  activePanel,
  browserAvailable,
  fullscreen,
  onSelectTab,
  onCloseTab,
  onOpenLauncher,
  onTogglePanel,
  onToggleFullscreen,
}: {
  className?: string;
  /** The main session as the first tab (fullscreen only); never closable. */
  chatTab?: FullscreenChatTab;
  /** Extra controls ahead of the fullscreen and panel toggles. */
  trailingActions?: ReactNode;
  tabs: ProjectUtilityTabDescriptor[];
  activeTab: ProjectUtilityPanelTarget | null;
  activePanel: PanelLauncherKind | null;
  browserAvailable: boolean;
  fullscreen: boolean;
  onSelectTab: (target: ProjectUtilityPanelTarget) => void;
  onCloseTab: (target: ProjectUtilityPanelTarget) => void;
  onOpenLauncher: () => void;
  onTogglePanel: () => void;
  onToggleFullscreen: (() => void) | null;
}) {
  const tabListRef = useRef<HTMLDivElement | null>(null);
  const dockSessionId = activeTab?.startsWith('side-chat:') && !isSideChatPendingTab(activeTab)
    ? getProjectUtilitySideChatSessionId(activeTab)
    : getTaskTabSessionId(activeTab) ?? getWorkflowMemberSessionId(activeTab);

  useEffect(() => {
    if (!activeTab) return;
    const tab = tabListRef.current?.querySelector<HTMLElement>(
      `[data-utility-tab="${CSS.escape(activeTab)}"]`
    );
    tab?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeTab, tabs.length]);

  return (
    <div
      // z-[80]: above the utility-panel surfaces (z-20) and resize shields
      // (z-[70]) but BELOW the modal layer band (overlays start at z-[90]),
      // so dialog backdrops dim this strip like everything else. The old
      // z-[120] predates the native launcher popup and let the strip float
      // above every dialog overlay.
      className={`drag-region relative z-[80] flex h-10 shrink-0 items-center gap-1 overflow-visible px-2 ${className}`}
    >
      <div
        ref={tabListRef}
        className="no-drag flex min-w-0 max-w-full items-center overflow-x-auto"
      >
        {chatTab ? (
          <div className="flex flex-shrink-0 items-center pr-0.5">
            <button
              type="button"
              data-utility-tab-kind="chat"
              aria-pressed={chatTab.active}
              onClick={chatTab.onSelect}
              className={`${UTILITY_TAB_CLASS} max-w-[220px] gap-1.5 px-2.5 text-left ${
                chatTab.active ? UTILITY_TAB_ACTIVE : UTILITY_TAB_IDLE
              }`}
              title={chatTab.label}
            >
              <MessageSquare className="h-3.5 w-3.5 flex-shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{chatTab.label}</span>
              {chatTab.running ? (
                <span
                  className="h-1.5 w-1.5 flex-shrink-0 animate-pulse rounded-full bg-[var(--accent)]"
                  aria-label="Generating"
                />
              ) : null}
            </button>
          </div>
        ) : null}
        {tabs.map((tab, index) => {
          const Icon = getUtilityTabIcon(tab.kind);
          const active = activeTab === tab.id;
          // File tabs are labeled with the open file's name; show its type icon
          // (like a real editor tab) instead of the generic folder.
          const useFileIcon = (tab.kind === 'files' || tab.id.startsWith('sources:')) && tab.label.includes('.');
          return (
            <div key={tab.id} className="flex flex-shrink-0 items-center pr-0.5">
              <div
                className={`group ${UTILITY_TAB_CLASS} max-w-[200px] ${active ? UTILITY_TAB_ACTIVE : UTILITY_TAB_IDLE}`}
              >
                <button
                  type="button"
                  data-utility-tab={tab.id}
                  data-utility-tab-kind={tab.kind}
                  onClick={() => onSelectTab(tab.id)}
                  className="flex min-w-0 flex-1 items-center gap-1.5 pl-2.5 pr-1 text-left"
                  title={tab.label}
                >
                  {tab.kind === 'task' ? (
                    <span className="flex h-3.5 w-3.5 flex-shrink-0 items-center justify-center [&>svg]:h-3.5 [&>svg]:w-3.5">
                      <MainBotTaskStateIcon sessionId={getTaskTabSessionId(tab.id) ?? ''} />
                    </span>
                  ) : tab.kind === 'subagent' && tab.subagentId ? (
                    <SubagentAvatar
                      id={tab.subagentId}
                      hue={getSubagentPersona(tab.subagentId).colorHue}
                      size={14}
                    />
                  ) : tab.kind === 'browser' && tab.favicon ? (
                    <TabFavicon src={tab.favicon} fallback={Icon} />

                  ) : useFileIcon ? (
                    <FileTypeIcon
                      name={tab.label}
                      className="h-3.5 w-3.5 flex-shrink-0"
                      fallbackClassName="h-3.5 w-3.5 flex-shrink-0 text-[var(--text-muted)]"
                    />
                  ) : (
                    <Icon className="h-3.5 w-3.5 flex-shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                  )}
                  <span className="min-w-0 flex-1 truncate">{tab.label}</span>
                  {tab.running ? (
                    <span
                      className="h-1.5 w-1.5 flex-shrink-0 animate-pulse rounded-full bg-[var(--accent)]"
                      aria-label="Generating"
                    />
                  ) : null}
                </button>
                <button
                  type="button"
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    onCloseTab(tab.id);
                  }}
                  className={`mr-1.5 flex h-4 w-4 flex-shrink-0 items-center justify-center rounded-[4px] text-[var(--text-muted)] transition-opacity hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-primary)] ${
                    active ? 'opacity-70' : 'opacity-0 group-hover:opacity-70'
                  }`}
                  aria-label={`Close ${tab.label}`}
                  title={`Close ${tab.label}`}
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
            </div>
          );
        })}
        <button
          type="button"
          onClick={onOpenLauncher}
          className="ml-1 inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[9px] text-[var(--text-muted)] transition-colors hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          aria-label="New tab"
          title="New tab"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
      <div className="min-w-4 flex-1 self-stretch" aria-hidden="true" />

      <div className="no-drag ml-1 flex h-full shrink-0 items-center gap-0.5">
        {dockSessionId && activePanel && !chatTab?.active && (
          <DockEnvironmentHub sessionId={dockSessionId} approvalsOnly={activePanel === 'workflow-member'} />
        )}
        {activeTab?.startsWith('images:') && (
          <Suspense fallback={null}>
            <ImageStudioFileActions sessionId={activeTab.slice(7)} />
          </Suspense>
        )}
        {activeTab?.startsWith('task:') ? (
          <button
            type="button"
            onClick={() => openTask(activeTab.slice('task:'.length))}
            className="no-drag inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]"
            title="Open as full task"
            aria-label="Open as full task"
            data-task-tab-open
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : null}
        {trailingActions ? (
          <>
            {trailingActions}
            <span aria-hidden="true" className="mx-1 h-4 w-px bg-[var(--border)]" />
          </>
        ) : null}
        {onToggleFullscreen ? (
          <button
            type="button"
            onClick={onToggleFullscreen}
            className="no-drag inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]"
            title={fullscreen ? 'Exit fullscreen (Esc)' : 'Fullscreen'}
            aria-label={fullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            aria-pressed={fullscreen}
          >
            {fullscreen ? (
              <CollapseDiagonal className="h-[14px] w-[14px]" />
            ) : (
              <ExpandDiagonal className="h-[14px] w-[14px]" />
            )}
          </button>
        ) : null}
        <PanelLauncher activePanel={activePanel} onToggle={onTogglePanel} />
      </div>
    </div>
  );
}

// 'subagent' is a valid active panel (opened programmatically from the inline
// board / environment list), but it is intentionally NOT offered in the
// launcher menu — it only exists when the main agent has spawned subagents.
type PanelLauncherKind = 'launcher' | ProjectUtilityPanelKind;

function PanelLauncher({
  activePanel,
  onToggle,
}: {
  activePanel: PanelLauncherKind | null;
  onToggle: () => void;
}) {
  const active = Boolean(activePanel);
  const shortcut = useAppPreferences((state) => shortcutLabel('rightPanel', state.keyboardShortcuts));
  const label = active ? 'Hide tabs' : 'Show tabs';

  return (
    <button
      type="button"
      // A click with the mouse leaves focus where it was.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onToggle}
      className={`no-drag inline-flex h-7 w-7 items-center justify-center rounded-lg text-[11px] font-medium transition-colors ${
        active
          ? 'bg-[var(--sidebar-item-active)] text-[var(--text-primary)]'
          : 'text-[var(--text-secondary)] hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]'
      }`}
      title={shortcut ? `${label} (${shortcut})` : label}
      aria-label={label}
      aria-expanded={active}
      aria-pressed={active}
    >
      <RightPanelToggleIcon />
    </button>
  );
}

type PanelLauncherItem = {
  id: Exclude<PanelLauncherKind, 'launcher'>;
  label: string;
  icon: typeof FolderClosed;
  onSelect: () => void;
  disabled?: boolean;
  disabledReason?: string;
};

function getPanelLauncherItems({
  browserAvailable,
  onOpenFiles,
  onOpenSideChat,
  onOpenBrowser,
  onOpenReview,
  onOpenTerminal,
  onOpenDesign,
  onOpenSimulator,
}: {
  browserAvailable: boolean;
  onOpenFiles: () => void;
  onOpenSideChat: () => void;
  onOpenBrowser: () => void;
  onOpenReview: () => void;
  onOpenTerminal: () => void;
  onOpenDesign: () => void;
  /** Only in iOS app work. */
  onOpenSimulator?: () => void;
}): PanelLauncherItem[] {
  const simulator: PanelLauncherItem[] = onOpenSimulator
    ? [{ id: 'simulator', label: 'iOS Simulator', icon: Smartphone, onSelect: onOpenSimulator }]
    : [];
  return [
    {
      id: 'files' as const,
      label: 'Files',
      icon: FolderClosed,
      onSelect: onOpenFiles,
    },
    {
      id: 'side-chat' as const,
      label: 'Side Chat',
      icon: MessageCircle,
      onSelect: onOpenSideChat,
    },
    {
      id: 'browser' as const,
      label: 'Browser',
      icon: Globe,
      onSelect: onOpenBrowser,
      disabled: !browserAvailable,
      disabledReason: 'Select a session first',
    },
    {
      id: 'review' as const,
      label: 'Review',
      icon: FileDiff,
      onSelect: onOpenReview,
    },
    {
      id: 'terminal' as const,
      label: 'Terminal',
      icon: SquareTerminal,
      onSelect: onOpenTerminal,
    },
    {
      id: 'design' as const,
      label: 'Design',
      icon: DesignIcon,
      onSelect: onOpenDesign,
    },
    ...simulator,
  ];
}

/**
 * The right pane's new-tab page, Codex-style: a centred column in the upper
 * third of the pane with a search box that opens the in-app browser, then the
 * pane's tools as a row of cards (four across at the pane's default width,
 * two in a narrow pane).
 */
function RightPanelLauncherContent({
  hidden,
  browserAvailable,
  onOpenFiles,
  onOpenSideChat,
  onOpenBrowser,
  onOpenReview,
  onOpenTerminal,
  onOpenDesign,
  onOpenSimulator,
  onOpenUrl,
}: {
  hidden: boolean;
  browserAvailable: boolean;
  onOpenFiles: () => void;
  onOpenSideChat: () => void;
  onOpenBrowser: () => void;
  onOpenReview: () => void;
  /** Opens a new terminal tab with its own shell. */
  onOpenTerminal: () => void;
  onOpenDesign: () => void;
  onOpenSimulator?: () => void;
  onOpenUrl: (typed: string) => void;
}) {
  const items = getPanelLauncherItems({
    browserAvailable,
    onOpenFiles,
    onOpenSideChat,
    onOpenBrowser,
    onOpenReview,
    onOpenTerminal,
    onOpenDesign,
    onOpenSimulator,
  });
  const [address, setAddress] = useState('');

  return (
    <div
      className={`absolute inset-0 min-h-0 min-w-0 overflow-y-auto ${hidden ? 'hidden' : 'flex flex-col'}`}
      aria-hidden={hidden}
      data-launcher-page
    >
      {/* Twice the space below as above puts the column in the upper third. */}
      <div className="min-h-6 flex-1" aria-hidden="true" />
      <div className="mx-auto w-full max-w-[628px] flex-shrink-0 px-6">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const typed = address.trim();
            if (!typed || !browserAvailable) return;
            onOpenUrl(typed);
            setAddress('');
          }}
        >
          <label className="aegis-launcher-search flex h-11 items-center gap-2.5 rounded-full pl-4 pr-4">
            <Search className="h-4 w-4 flex-shrink-0 text-[var(--text-muted)]" strokeWidth={1.6} aria-hidden="true" />
            <input
              type="text"
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              disabled={!browserAvailable}
              placeholder="Search or enter a URL"
              aria-label="Search or enter a URL"
              spellCheck={false}
              className="h-full min-w-0 flex-1 border-0 bg-transparent text-[13.5px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] disabled:opacity-50"
            />
          </label>
        </form>
        <div className="mb-2.5 mt-7 px-0.5 text-[13px] text-[var(--text-secondary)]">Tools</div>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(128px,1fr))] gap-2">
          {items.map((item) => {
            const Icon = item.icon;
            const disabled = item.disabled === true;
            return (
              <button
                key={item.id}
                type="button"
                disabled={disabled}
                onClick={item.onSelect}
                title={disabled ? item.disabledReason : item.label}
                data-launcher-item={item.id}
                className="aegis-launcher-card flex h-[88px] min-w-0 flex-col items-start justify-between rounded-[14px] px-4 pb-3.5 pt-4 text-left text-[13px] text-[var(--text-primary)] transition-colors disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Icon className="h-[18px] w-[18px] shrink-0 text-[var(--text-secondary)]" strokeWidth={1.6} />
                <span className="w-full min-w-0 truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>
      <div className="min-h-6 flex-[2]" aria-hidden="true" />
    </div>
  );
}

function InlineProjectPanelHeaderActions({
  onToggle,
  collapsed,
  activeTab,
  changeStats,
}: {
  onToggle: (view: 'files' | 'changes') => void;
  collapsed: boolean;
  activeTab: 'files' | 'changes';
  changeStats: { insertions: number; deletions: number };
}) {
  const items = [
    {
      id: 'files' as const,
      label: 'Files',
    },
    {
      id: 'changes' as const,
      label: 'Changes',
      icon: FileDiff,
    },
  ];

  return (
    <div className="no-drag flex flex-shrink-0 items-center gap-1">
      {items
        .filter(
          (item) =>
            item.id !== 'changes' ||
            changeStats.insertions > 0 ||
            changeStats.deletions > 0
        )
        .map((item) => {
        const active = !collapsed && activeTab === item.id;
        const Icon = item.id === 'files'
          ? active ? FolderOpen : FolderClosed
          : item.icon;

        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onToggle(item.id)}
            title={item.label}
            aria-label={`Open ${item.label} panel`}
            className={`inline-flex h-7 min-w-7 items-center justify-center gap-1 rounded-lg px-1.5 text-[11px] font-medium transition-colors ${
              active
                ? 'bg-[var(--sidebar-item-active)] text-[var(--text-primary)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]'
            }`}
          >
            {item.id === 'changes' ? (
              <span className="inline-flex items-center gap-1">
                {changeStats.insertions > 0 ? (
                  <span className="font-mono text-[10px] font-medium tabular-nums text-emerald-600">
                    +{changeStats.insertions}
                  </span>
                ) : null}
                {changeStats.deletions > 0 ? (
                  <span className="font-mono text-[10px] font-medium tabular-nums text-[var(--error)]">
                    -{changeStats.deletions}
                  </span>
                ) : null}
              </span>
            ) : (
              <Icon className="h-[13px] w-[13px] shrink-0" aria-hidden="true" />
            )}
          </button>
        );
      })}
    </div>
  );
}

function GitHeaderActions({
  cwd,
  state,
  onRefreshGitState,
}: {
  cwd: string | null;
      state: {
        hasRepo: boolean;
        branch: string | null;
        upstream: string | null;
        hasUpstream: boolean;
        aheadCount: number;
        behindCount: number;
        hasOriginRemote: boolean;
        isGitHubRemote: boolean;
        isDefaultBranch: boolean;
        totalChanges: number;
        insertions: number;
        deletions: number;
        pr: { number: number; title: string; state: 'open' | 'closed' | 'merged'; url: string } | null;
      };
  onRefreshGitState: () => Promise<void>;
}) {
  const [commitDialogOpen, setCommitDialogOpen] = useState(false);
  const [commitMessage, setCommitMessage] = useState('');
  const [commitMode, setCommitMode] = useState<'commit' | 'commit_push'>('commit');
  const [commitLoading, setCommitLoading] = useState(false);
  const [commitGenerating, setCommitGenerating] = useState(false);
  const [commitGenerationError, setCommitGenerationError] = useState<string | null>(null);
  const [commitGenerationNotice, setCommitGenerationNotice] = useState<string | null>(null);
  const [commitSuggestionSignature, setCommitSuggestionSignature] = useState<string | null>(null);
  const [pushLoading, setPushLoading] = useState(false);
  const [prLoading, setPrLoading] = useState(false);
  const [syncLoading, setSyncLoading] = useState(false);

  const commitChangeSignature = useMemo(
    () => `${cwd || ''}:${state.branch || 'HEAD'}:${state.totalChanges}:${state.insertions}:${state.deletions}`,
    [cwd, state.branch, state.totalChanges, state.insertions, state.deletions]
  );

  const createFallbackCommitMessage = useCallback(async () => {
    if (!cwd) return null;

    const changes = await window.electron.getGitChanges(cwd);
    if (!changes.ok || changes.entries.length === 0) return null;

    const files = changes.entries.map((entry) => entry.filePath);
    const allDocs = files.every((filePath) => /\.(md|mdx|txt)$/i.test(filePath));
    const allTests = files.every((filePath) => /\.(test|spec)\.[jt]sx?$/i.test(filePath) || filePath.includes('__tests__'));
    const allStyles = files.every((filePath) => /\.(css|scss|sass|less)$/i.test(filePath));
    const hasAdded = changes.entries.some((entry) => entry.status === '?' || entry.status === 'A');
    const type = allDocs ? 'docs' : allTests ? 'test' : allStyles ? 'style' : hasAdded ? 'feat' : 'chore';
    const target = files.some((filePath) => filePath.startsWith('src/ui/'))
      ? 'UI'
      : files.some((filePath) => filePath.startsWith('src/electron/'))
        ? 'electron'
        : files.length === 1
          ? files[0]
              .split('/')
              .pop()
              ?.replace(/\.[^.]+$/, '')
              .replace(/[-_]+/g, ' ')
              .toLowerCase()
              .trim() || 'project files'
          : 'project files';
    const verbByType: Record<string, string> = {
      docs: 'update',
      test: 'update',
      style: 'adjust',
      feat: 'add',
      chore: 'update',
    };

    return `${type}: ${verbByType[type] || 'update'} ${target}`;
  }, [cwd]);

  const handleGenerateCommitMessage = useCallback(async (
    signature = commitChangeSignature,
    options: { showUnchangedNotice?: boolean } = {}
  ) => {
    if (!cwd) return;

    const startedAt = Date.now();
    const previousMessage = commitMessage.trim();
    setCommitGenerating(true);
    setCommitGenerationError(null);
    setCommitGenerationNotice(null);
    setCommitSuggestionSignature(signature);
    try {
      const generateCommitMessage = window.electron.gitGenerateCommitMessage;
      if (typeof generateCommitMessage === 'function') {
        const result = await generateCommitMessage(cwd);
        if (result.ok && result.message) {
          setCommitMessage(result.message);
          if (options.showUnchangedNotice && result.message.trim() === previousMessage) {
            setCommitGenerationNotice('Commit message is already up to date for these changes.');
          }
          return;
        }

        throw new Error(result.message || 'Failed to generate commit message.');
      }

      throw new Error('Commit message generator is not available. Restart Aegis to load the latest preload.');
    } catch (error) {
      let fallbackMessage: string | null = null;
      try {
        fallbackMessage = await createFallbackCommitMessage();
      } catch {
        fallbackMessage = null;
      }

      if (fallbackMessage) {
        setCommitMessage(fallbackMessage);
        setCommitGenerationError('Used a basic local suggestion. Restart Aegis if the Generate button still cannot use the full generator.');
        return;
      }

      const message = error instanceof Error ? error.message : 'Failed to generate commit message.';
      setCommitGenerationError(message);
      toast.error(message);
    } finally {
      const elapsed = Date.now() - startedAt;
      if (elapsed < COMMIT_GENERATION_MIN_VISIBLE_MS) {
        await wait(COMMIT_GENERATION_MIN_VISIBLE_MS - elapsed);
      }
      setCommitGenerating(false);
    }
  }, [commitChangeSignature, commitMessage, createFallbackCommitMessage, cwd]);

  const openCommitDialog = useCallback((mode: 'commit' | 'commit_push') => {
    setCommitMode(mode);
    setCommitMessage('');
    setCommitGenerationError(null);
    setCommitGenerationNotice(null);
    setCommitSuggestionSignature(null);
    setCommitDialogOpen(true);
  }, []);

  useEffect(() => {
    if (!commitDialogOpen || !cwd || state.totalChanges === 0 || commitMessage.trim()) return;
    if (commitSuggestionSignature === commitChangeSignature) return;
    void handleGenerateCommitMessage(commitChangeSignature);
  }, [
    commitChangeSignature,
    commitDialogOpen,
    commitMessage,
    commitSuggestionSignature,
    cwd,
    handleGenerateCommitMessage,
    state.totalChanges,
  ]);

  if (!state.hasRepo || !cwd) {
    return null;
  }

  const hasPendingChanges = state.totalChanges > 0;
  const canPush = !!state.branch && state.hasOriginRemote;
  const canCreatePr = !!state.branch && state.hasOriginRemote && state.isGitHubRemote && !hasPendingChanges;

  const quickAction = state.pr?.state === 'open'
    ? { kind: 'open-pr' as const, label: 'View PR', icon: ExternalLink }
    : hasPendingChanges
      ? { kind: 'commit' as const, label: 'Commit', icon: GitCommit }
      : state.behindCount > 0
        ? { kind: 'sync' as const, label: 'Sync', icon: RefreshCw }
        : state.aheadCount > 0 && canCreatePr
          ? { kind: 'create-pr' as const, label: 'Create PR', icon: ExternalLink }
          : { kind: 'push' as const, label: 'Push', icon: Upload };

  const handlePush = async () => {
    setPushLoading(true);
    try {
      const result = await window.electron.gitPush(cwd);
      if (!result.ok) {
        toast.error(result.message || 'Push failed.');
        return;
      }
      toast.success('Push completed.');
      await onRefreshGitState();
    } finally {
      setPushLoading(false);
    }
  };

  const handleSync = async () => {
    setSyncLoading(true);
    try {
      const result = await window.electron.gitSync(cwd);
      if (!result.ok) {
        toast.error(result.message || 'Sync failed.');
        return;
      }
      toast.success('Remote synced.');
      await onRefreshGitState();
    } finally {
      setSyncLoading(false);
    }
  };

  const handleOpenPr = async () => {
    if (!state.pr?.url) return;
    const result = await window.electron.openExternalUrl(state.pr.url);
    if (!result.ok) {
      toast.error(result.message || 'Failed to open pull request.');
    }
  };

  const handleCreatePr = async () => {
    setPrLoading(true);
    try {
      const result = await window.electron.gitCreatePr(cwd);
      if (!result.ok || !result.url) {
        toast.error(result.message || 'Failed to create pull request.');
        return;
      }
      toast.success('Pull request created.');
      await window.electron.openExternalUrl(result.url);
      await onRefreshGitState();
    } finally {
      setPrLoading(false);
    }
  };

  const handleCommit = async () => {
    const message = commitMessage.trim();
    if (!message) {
      return;
    }

    setCommitLoading(true);
    try {
      // One `git add -A`, not one process per file: a large tree stages in one go.
      const stageResult = await window.electron.gitStageAll(cwd);
      if (!stageResult.ok) {
        toast.error(stageResult.message || 'Failed to stage changes.');
        return;
      }

      const result = await window.electron.gitCommit(cwd, message);
      if (!result.ok) {
        toast.error(result.message || 'Commit failed.');
        return;
      }

      if (commitMode === 'commit_push') {
        const pushResult = await window.electron.gitPush(cwd);
        if (!pushResult.ok) {
          toast.error(pushResult.message || 'Push failed.');
          return;
        }
      }

      toast.success(commitMode === 'commit_push' ? 'Commit and push completed.' : 'Commit created.');
      setCommitDialogOpen(false);
      setCommitMessage('');
      setCommitMode('commit');
      await onRefreshGitState();
    } finally {
      setCommitLoading(false);
    }
  };

  return (
    <div className="no-drag flex flex-shrink-0 items-center gap-2">
      <DropdownMenu.Root>
        <div className="inline-flex items-center overflow-hidden rounded-md border border-[var(--border)] bg-[var(--bg-secondary)]">
          <button
            type="button"
            onClick={() => openCommitDialog('commit')}
            disabled={state.totalChanges === 0 || commitLoading || pushLoading || prLoading || syncLoading}
            className="inline-flex h-6 items-center gap-1.5 px-2 text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-tertiary)] disabled:opacity-50"
          >
            <GitCommit className="h-3.5 w-3.5" />
            <span>Commit</span>
          </button>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              className="inline-flex h-6 items-center justify-center border-l border-[var(--border)]/60 px-1 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-primary)] data-[popup-open]:bg-[var(--bg-tertiary)] data-[popup-open]:text-[var(--text-primary)]"
              aria-label="Git actions"
            >
              <ChevronDown className="h-3 w-3" />
            </button>
          </DropdownMenu.Trigger>
        </div>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            sideOffset={6}
            className="popover-surface z-50 min-w-[180px] p-1.5"
          >
            <DropdownMenu.Item
              onSelect={() => openCommitDialog('commit')}
              disabled={state.totalChanges === 0 || commitLoading || pushLoading || prLoading || syncLoading}
              className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-[12px] text-[var(--text-primary)] outline-none transition-colors hover:bg-[var(--bg-tertiary)] disabled:opacity-50"
            >
              <GitCommit className="h-3.5 w-3.5" />
              <span>Commit</span>
            </DropdownMenu.Item>
            <DropdownMenu.Item
              onSelect={() => openCommitDialog('commit_push')}
              disabled={state.totalChanges === 0 || commitLoading || pushLoading || prLoading || syncLoading}
              className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-[12px] text-[var(--text-primary)] outline-none transition-colors hover:bg-[var(--bg-tertiary)] disabled:opacity-50"
            >
              <CloudUpload className="h-3.5 w-3.5" />
              <span>Commit & Push</span>
            </DropdownMenu.Item>
            <DropdownMenu.Item
              onSelect={() => void handleCreatePr()}
              disabled={!canCreatePr || prLoading || commitLoading || pushLoading || syncLoading}
              className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-[12px] text-[var(--text-primary)] outline-none transition-colors hover:bg-[var(--bg-tertiary)] disabled:opacity-50"
            >
              <GitHubMark className="h-3.5 w-3.5" />
              <span>{prLoading ? 'Creating…' : 'Create PR'}</span>
            </DropdownMenu.Item>
            {state.pr?.url ? (
              <DropdownMenu.Item
                onSelect={() => void handleOpenPr()}
                className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-[12px] text-[var(--text-primary)] outline-none transition-colors hover:bg-[var(--bg-tertiary)]"
              >
                <GitHubMark className="h-3.5 w-3.5" />
                <span>View PR</span>
              </DropdownMenu.Item>
            ) : null}
            <DropdownMenu.Item
              onSelect={() => void handleSync()}
              disabled={syncLoading || commitLoading || pushLoading || prLoading}
              className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-[12px] text-[var(--text-primary)] outline-none transition-colors hover:bg-[var(--bg-tertiary)] disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>{syncLoading ? 'Syncing…' : 'Sync'}</span>
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>

      <Dialog.Root open={commitDialogOpen} onOpenChange={setCommitDialogOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[90] bg-black/18 backdrop-blur-[1px]" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-[100] w-[min(392px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-[var(--radius-xl)] border border-[var(--border)] bg-[var(--bg-primary)] shadow-[0_24px_60px_rgba(15,23,42,0.18)] outline-none">
            <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-2.5">
              <Dialog.Title className="text-[14px] font-semibold text-[var(--text-primary)]">
                Commit changes
              </Dialog.Title>
              <button
                type="button"
                onClick={() => setCommitDialogOpen(false)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-[var(--radius-lg)] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="space-y-3 px-4 py-3.5">
              <div className="flex items-center justify-between gap-3 text-[12px]">
                <div className="text-[var(--text-secondary)]">Branch</div>
                <div className="flex items-center gap-2 font-medium text-[var(--text-primary)]">
                  <GitBranch className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                  <span>{state.branch || 'HEAD'}</span>
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 text-[12px]">
                <div className="text-[var(--text-secondary)]">Changes</div>
                <div className="flex items-center gap-3">
                  <span className="text-[var(--text-muted)]">{state.totalChanges} files</span>
                  <span className="font-medium text-emerald-600">+{state.insertions}</span>
                  <span className="font-medium text-[var(--error)]">-{state.deletions}</span>
                </div>
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="text-[12px] font-medium text-[var(--text-secondary)]">Message</div>
                <button
                  type="button"
                  onClick={() => void handleGenerateCommitMessage(commitChangeSignature, { showUnchangedNotice: true })}
                  disabled={commitGenerating || commitLoading}
                  className="inline-flex h-7 items-center gap-1.5 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--bg-secondary)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-tertiary)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {commitGenerating ? (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  <span>{commitGenerating ? 'Generating…' : 'Generate'}</span>
                </button>
              </div>

              <div className={`overflow-hidden rounded-[var(--radius-xl)] border bg-[var(--bg-secondary)]/92 ${commitGenerating ? 'border-[var(--accent)]/45' : 'border-[var(--border)]'}`}>
                <textarea
                  value={commitMessage}
                  onChange={(event) => setCommitMessage(event.target.value)}
                  placeholder={commitGenerating ? 'Generating commit message...' : 'Commit message...'}
                  rows={4}
                  className="w-full resize-none border-0 bg-transparent px-3 py-3 text-[13px] leading-5 text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
                />
              </div>
              {commitGenerating || commitGenerationError || commitGenerationNotice ? (
                <div className={`flex items-center gap-2 text-[11px] leading-4 ${commitGenerationError ? 'text-[var(--error)]' : 'text-[var(--text-muted)]'}`}>
                  {commitGenerating ? <RefreshCw className="h-3 w-3 animate-spin" /> : null}
                  <span>
                    {commitGenerating
                      ? 'Generating commit message...'
                      : commitGenerationError || commitGenerationNotice}
                  </span>
                </div>
              ) : null}

              <div className="space-y-1.5 rounded-[var(--radius-xl)] border border-[var(--border)] bg-[var(--bg-secondary)]/92 p-3">
                <label className="flex items-center gap-2.5 text-[13px] text-[var(--text-primary)]">
                  <input
                    type="radio"
                    checked={commitMode === 'commit'}
                    onChange={() => setCommitMode('commit')}
                  />
                  <span>Commit</span>
                </label>
                <label className="flex items-center gap-2.5 text-[13px] text-[var(--text-primary)]">
                  <input
                    type="radio"
                    checked={commitMode === 'commit_push'}
                    onChange={() => setCommitMode('commit_push')}
                  />
                  <span>Commit & Push</span>
                </label>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 border-t border-[var(--border)] px-4 py-3">
              <button
                type="button"
                onClick={() => setCommitDialogOpen(false)}
                className="inline-flex h-9 items-center justify-center rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--bg-secondary)] px-3.5 text-[13px] text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-tertiary)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleCommit()}
                disabled={commitLoading || commitGenerating || !commitMessage.trim()}
                className="inline-flex h-9 min-w-[118px] items-center justify-center rounded-[var(--radius-lg)] bg-[var(--accent)] px-3.5 text-[13px] font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {commitLoading ? 'Working…' : commitMode === 'commit_push' ? 'Commit & Push' : 'Commit'}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

function GitHubMark({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      viewBox="0 0 16 16"
      fill="currentColor"
    >
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M8 0a8 8 0 0 0-2.53 15.59c.4.07.55-.17.55-.38 0-.19-.01-.83-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.65 7.65 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.19 0 .21.15.46.55.38A8 8 0 0 0 8 0Z"
      />
    </svg>
  );
}

function getPathLeaf(path: string): string {
  const segments = path.split(/[\\/]+/).filter(Boolean);
  return segments.at(-1) || path;
}

// Copy button component
function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Copy failed
    }
  };

  return (
    <button
      onClick={handleCopy}
      className="p-1 rounded hover:bg-[var(--bg-tertiary)] transition-colors"
      title="Copy full path"
    >
      {copied ? (
        <Check className="w-3.5 h-3.5" />
      ) : (
        <Copy className="w-3.5 h-3.5" />
      )}
    </button>
  );
}
