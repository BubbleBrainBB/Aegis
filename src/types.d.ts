import type { SessionMenuRequest, SessionMenuAction } from './shared/session-menu';
import type {
  WorkflowAction,
  WorkflowActionResult,
  WorkflowRunView,
  WorkflowStartRequest,
} from './shared/workflow';
import type { FollowUpAction, FollowUpActionResult, FollowUpProposalView } from './shared/follow-up';
import type {
  IosDeviceChrome,
  IosSimulatorDevice,
  IosSimulatorFrameEvent,
  IosSimulatorInput,
  IosSimulatorProjectInfo,
  IosSimulatorSessionInput,
  IosSimulatorStatus,
  IosSimulatorTouch,
  IosSimulatorView,
} from './shared/ios-simulator';
// 全局类型声明（Window 扩展）
// 实际类型定义在 src/shared/types.ts

import type {
  AutomationDefinition,
  AutomationSnapshot,
  SessionInfo,
  SessionStartPayload,
  ClientEvent,
  ServerEvent,
  StatisticsData,
  StaticData,
  Attachment,
  ChatSessionSearchResult,
  FontSettingsPayload,
  MemoryDocument,
  MemoryWorkspace,
  ProjectTreeNode,
  SystemFontOption,
  ClaudeModelConfig,
  ClaudeUsageRangeDays,
  ClaudeUsageReport,
  CodexRateLimitReport,
  UpsertAutomationInput,
  CodexModelConfig,
  CodexRuntimeStatus,
  KimiModelConfig,
  GrokModelConfig,
  DeepseekModelConfig,
  DevinModelConfig,
  DevinRuntimeStatus,
  DevinThoughtLevels,
  MimoModelConfig,
  MimoRuntimeStatus,
  MinimaxModelConfig,
  MinimaxRuntimeStatus,
  MinimaxThinkingEfforts,
  AntigravityModelConfig,
  AntigravityRuntimeStatus,
  AntigravityThoughtLevels,
  DeepseekKeyStatus,
  BrowserUsePermissionSettings,
  PiModelConfig,
  BubbleModelConfig,
  BubbleProvidersConfig,
  QoderModelConfig,
  OpenCodeModelConfig,
  OpenCodeRuntimeStatus,
  KimiRuntimeStatus,
  GrokRuntimeStatus,
  ClaudeRuntimeStatus,
  UiResumeState,
  SkillMarketItem,
  SkillMarketDetail,
  SkillMarketInstallResult,
  FeishuStatus,
  AppUpdateStatus,
  ProviderComposerCapabilities,
  ProviderListPluginsInput,
  ProviderListPluginsResult,
  ProviderListSkillsInput,
  ProviderListSkillsResult,
  ProviderInstallPluginInput,
  ProviderReadPluginInput,
  ProviderUninstallPluginInput,
  ProviderReadPluginResult,
  WechatClipboardHtmlWriteInput,
  WechatClipboardHtmlWriteResult,
  WechatMarkdownHtmlGenerationInput,
  WechatMarkdownHtmlGenerationResult,
  WechatMarkdownHtmlGeneratorConfig,
} from './shared/types';
import type {
  BrowserCapturePageResult,
  BrowserNavigateInput,
  BrowserOpenInput,
  BrowserReadoutResult,
  BrowserSendSelectionEvent,
  BrowserSessionInput,
  BrowserSessionState,
  BrowserViewportInput,
} from './shared/browser-types';
import type {
  StartTerminalSessionResult,
  TerminalAgentKind,
  TerminalClearInput,
  TerminalCloseInput,
  TerminalEventPayload,
  TerminalOpenInput,
  TerminalOpenResult,
  TerminalResizeInput,
  TerminalRestartInput,
  TerminalTransportInfo,
  TerminalWriteInput,
} from './shared/terminal';

declare global {
  interface ElectronAPI {
    setCodexChatVisibility: (pane: string, id: string | null) => void;
    replyToCodexQuestion: (reply: import('./shared/codex-async-questions').CodexQuestionReply) => Promise<void>;
    getSessionGoal: (sessionId: string) => Promise<import('./shared/session-goal').SessionGoalSnapshot>;
    changeSessionGoal: (sessionId: string, action: import('./shared/session-goal').GoalAction, settings?: import('./shared/session-goal').GoalSettings) => Promise<import('./shared/session-goal').SessionGoalSnapshot>;
    onSessionGoalChanged: (callback: (snapshot: import('./shared/session-goal').SessionGoalSnapshot) => void) => () => void;

    onServerEvent: (callback: (event: ServerEvent) => void) => () => void;
    sendClientEvent: (event: ClientEvent) => void;
    onTerminalEvent: (callback: (event: TerminalEventPayload) => void) => () => void;
    terminal: {
      open: (input: TerminalOpenInput) => Promise<TerminalOpenResult>;
      write: (input: TerminalWriteInput) => Promise<{ ok: boolean; message?: string }>;
      resize: (input: TerminalResizeInput) => Promise<{ ok: boolean; message?: string }>;
      clear: (input: TerminalClearInput) => Promise<{ ok: boolean; message?: string }>;
      restart: (input: TerminalRestartInput) => Promise<TerminalOpenResult>;
      close: (input: TerminalCloseInput) => Promise<{ ok: boolean; message?: string }>;
      getTransportInfo: () => Promise<TerminalTransportInfo>;
      onEvent: (callback: (event: TerminalEventPayload) => void) => () => void;
    };
    onWindowShellState: (callback: (state: { rounded: boolean; fullScreen: boolean; focused?: boolean }) => void) => () => void;
    onTitlebarPointer: (
      callback: (event: { type: 'move'; x: number; y: number } | { type: 'leave' }) => void
    ) => () => void;
    registerProjectEditorFlushHandler: (
      callback: () => { ok: boolean; message?: string } | Promise<{ ok: boolean; message?: string }>
    ) => () => void;
    renameSession: (sessionId: string, title: string) => Promise<{ title: string; updatedAt: number }>;
    startBackgroundSession: (
      payload: SessionStartPayload
    ) => Promise<{ ok: boolean; sessionId: string | null }>;
    workflows: {
      start: (request: WorkflowStartRequest) => Promise<WorkflowActionResult>;
      act: (action: WorkflowAction) => Promise<WorkflowActionResult>;
      list: () => Promise<WorkflowRunView[]>;
      get: (runId: string) => Promise<WorkflowRunView | null>;
      setDefaults: (defaults: { permissionModes: Record<string, string> }) => Promise<void>;
      /** A workflow member or planner session (hidden from the thread list). */
      sessionInfo: (sessionId: string) => Promise<SessionInfo | null>;
    };
    followUps: {
      list: () => Promise<FollowUpProposalView[]>;
      act: (action: FollowUpAction) => Promise<FollowUpActionResult>;
      /** Send a follow-up's latest result to its parent conversation (a user action). */
      continueWithReport: (proposalId: string) => Promise<FollowUpActionResult>;
      /** Take a sub-session out from under the session that started it; it stops reporting back. */
      detach: (childSessionId: string) => Promise<FollowUpActionResult>;
    };
    forkSession: (
      sessionId: string,
      options?: { hiddenFromThreads?: boolean; copyHistory?: boolean }
    ) => Promise<{ ok: boolean; session?: SessionInfo; message?: string }>;
    /** The main bot's conversation, made on first use. */
    bots: {
      list: () => Promise<import('./shared/bots').BotInfo[]>;
      /** Every task a bot does: which bot, and who gave it. */
      tasks: () => Promise<import('./shared/bots').BotTaskInfo[]>;
      startTask: (draft: import('./shared/bots').PersonBotTaskDraft) => Promise<import('./shared/bots').BotResult<{ sessionId: string }>>;
      make: (sessionId: string, draft: import('./shared/bots').BotDraft) => Promise<import('./shared/bots').BotResult<{ bot: import('./shared/bots').BotInfo }>>;
      /** Make a bot from nothing, on the agent the draft names. `started`: its agent answered the first turn's start. */
      create: (draft: import('./shared/bots').BotCreateDraft) => Promise<import('./shared/bots').BotResult<{ bot: import('./shared/bots').BotInfo; started: boolean }>>;
      /** Put a bot's agent on an empty thread; refused while it works. The app does this by itself when the bot's context fills up, and offers it nowhere: this is for scripts that check it. */
      freshContext: (botId: string) => Promise<import('./shared/bots').BotResult<Record<never, never>>>;
      update: (botId: string, draft: import('./shared/bots').BotDraft) => Promise<import('./shared/bots').BotResult<{ bot: import('./shared/bots').BotInfo }>>;
      /** What a bot's new tasks run on: model null for its conversation's, '' for its agent's own; level null for the composer's. */
      setDefaults: (botId: string, defaults: import('./shared/bots').BotDefaults) => Promise<import('./shared/bots').BotResult<{ bot: import('./shared/bots').BotInfo }>>;
      remove: (botId: string) => Promise<import('./shared/bots').BotResult<{ sessionId: string }>>;
      notes: (botId: string) => Promise<import('./shared/bots').BotNoteInfo[]>;
    };
    /** The person's own documents: they belong to no project. Changes arrive as `pages.changed` server events. */
    pages: {
      list: () => Promise<import('./shared/pages').PageInfo[]>;
      /** How every page starts, for the cards that show pages at a glance. */
      previews: () => Promise<import('./shared/pages').PagePreview[]>;
      read: (pageId: string) => Promise<import('./shared/pages').PageDocument | null>;
      create: (draft?: import('./shared/pages').PageDraft) => Promise<import('./shared/pages').PageResult<{ page: import('./shared/pages').PageDocument }>>;
      /** With `expectedRevision`, a page changed since comes back as `conflict` and is left as it is. */
      update: (pageId: string, patch: import('./shared/pages').PagePatch) => Promise<import('./shared/pages').PageResult<{ page: import('./shared/pages').PageDocument }>>;
      /** The pages under it move up to where it was. */
      remove: (pageId: string) => Promise<import('./shared/pages').PageResult<Record<never, never>>>;
      search: (query: string) => Promise<import('./shared/pages').PageSearchHit[]>;
      /** A page's comment threads, oldest first. An agent's reply arrives as a `pages.changed` event for the page. */
      comments: (pageId: string) => Promise<import('./shared/pages').PageComment[]>;
      addComment: (pageId: string, draft: import('./shared/pages').PageCommentDraft) => Promise<import('./shared/pages').PageResult<{ comment: import('./shared/pages').PageComment }>>;
      replyToComment: (commentId: string, text: string) => Promise<import('./shared/pages').PageResult<{ comment: import('./shared/pages').PageComment }>>;
      resolveComment: (commentId: string, resolved: boolean) => Promise<import('./shared/pages').PageResult<{ comment: import('./shared/pages').PageComment }>>;
      removeComment: (commentId: string) => Promise<import('./shared/pages').PageResult<Record<never, never>>>;
      /** Where a page's pasted images and videos are kept: a folder, and the file in it that stands for the page. */
      files: (pageId: string) => Promise<{ cwd: string; filePath: string } | null>;
      /** Says which page a conversation floats over in Pages, so its agent is told with each message; null when none. */
      setFocus: (sessionId: string, pageId: string | null) => Promise<void>;
      /** The person sent the conversation a comment on the page: changing it and replying there need no approval in that conversation. */
      grantCommentWrites: (sessionId: string, pageId: string) => Promise<void>;
      /** Asks where, then saves the page there as a Markdown file. `ok` false without an error when the person backed out. */
      publishingImage: (url: string) => Promise<string>;
      adjustTemplate: (request: import('./shared/publishing').TemplateRequest) => Promise<import('./shared/publishing').TemplateTurn>;
      cancelTemplate: (id: string) => Promise<void>;
      exportCards: (title: string, cards: Uint8Array[]) => Promise<string | null>;
      exportMarkdown: (pageId: string) => Promise<{ ok: boolean; path?: string; error?: string }>;
      /** The states a page was in before someone else changed it, latest first. */
      history: (pageId: string) => Promise<import('./shared/pages').PageHistoryEntry[]>;
      earlier: (pageId: string, revision: number) => Promise<import('./shared/pages').PageEarlierState | null>;
      /** Puts an earlier state back; what the page held is kept as a version. */
      restore: (pageId: string, revision: number) => Promise<import('./shared/pages').PageResult<{ page: import('./shared/pages').PageDocument }>>;
    };
    openMainBot: () => Promise<SessionInfo>;
    /** Switch Aegis (the main bot) to another agent engine in place without altering local agent config. */
    setMainBotProvider: (
      provider: import('./shared/types').AgentProvider,
      model?: string | null,
    ) => Promise<{ ok: true; session: SessionInfo | null } | { ok: false; error: string }>;
    getMainBotSessionId: () => Promise<string | null>;
    /** Put the main bot's agent on an empty thread: done now, or with its next turn while one runs. */
    refreshMainBotContext: () => Promise<'done' | 'pending' | 'unavailable'>;
    /** The tasks whose workflow, waiting to be started, Ask Aegis offers to start from its conversation. */
    /** `held`: none are listed for now, since the bot is being told or writes; asked again when that is over. */
    mainBotWorkflowCards: () => Promise<{ tasks: string[]; held: boolean }>;
    /** Start or Cancel on such a card: for the run it shows, at the revision it shows. */
    decideMainBotWorkflow: (taskId: string, run: { id: string; revision: number }, start: boolean) => Promise<{ ok: true } | { ok: false; error: string }>;
    /** The waits Aegis keeps for Ask Aegis: the ones still waiting, and how the others ended. */
    mainBotWaits: () => Promise<import('./shared/main-bot').MainBotWaitView[]>;
    /** Cancel on a wait: it ends without waking the bot. */
    cancelMainBotWait: (id: string) => Promise<{ ok: true } | { ok: false; error: string }>;
    sessionHandoff: (payload: {
      sessionId: string;
      targetProvider: import('./shared/types').AgentProvider;
    }) => Promise<{ ok: boolean; session?: SessionInfo; message?: string }>;
    claudeRewind: (
      input: import('./shared/types').ClaudeRewindInput
    ) => Promise<import('./shared/types').ClaudeRewindResult>;
    bubbleRewind: (
      input: import('./shared/types').BubbleRewindInput
    ) => Promise<import('./shared/types').ClaudeRewindResult>;
    moveSessionToWorktree: (
      sessionId: string
    ) => Promise<{ ok: boolean; message?: string }>;
    applyWorktreeChanges: (
      sessionId: string
    ) => Promise<{ ok: boolean; message?: string; conflict?: boolean }>;
    discardWorktreeChanges: (sessionId: string) => Promise<{ ok: boolean; message?: string }>;
    getRecentCwds: (limit?: number) => Promise<string[]>;
    getAutomations: () => Promise<AutomationSnapshot>;
    saveAutomation: (input: UpsertAutomationInput) => Promise<AutomationDefinition>;
    deleteAutomation: (automationId: string) => Promise<{ ok: boolean }>;
    setAutomationEnabled: (automationId: string, enabled: boolean) => Promise<AutomationDefinition | null>;
    runAutomationNow: (automationId: string) => Promise<{ ok: boolean; sessionId?: string; message?: string }>;
    getAppPreferences: () => Promise<import('./shared/app-preferences').AppPreferences>;
    setShortcutCaptureActive: (active: boolean) => Promise<void>;
    setAppPreferences: (patch: Partial<import('./shared/app-preferences').AppPreferences>) => Promise<import('./shared/app-preferences').AppPreferences>;
    getSystemFonts: () => Promise<string[]>;
    getSystemFontFamilies: () => Promise<import('./shared/system-fonts').SystemFontFamily[]>;
    getTerminalShellOptions: () => Promise<{ value: string; label: string }[]>;
    getChatsFolder: () => Promise<{ path: string; display: string }>;
    onAppPreferencesChanged: (callback: (preferences: import('./shared/app-preferences').AppPreferences) => void) => () => void;
    getNotificationSettings: () => Promise<{ enabled: boolean; onlyWhenUnfocused: boolean; inputRequired?: boolean; approvalRequired?: boolean }>;
    setNotificationSettings: (next: {
      enabled?: boolean;
      onlyWhenUnfocused?: boolean;
      inputRequired?: boolean;
      approvalRequired?: boolean;
    }) => Promise<{ enabled: boolean; onlyWhenUnfocused: boolean; inputRequired?: boolean; approvalRequired?: boolean }>;
    startTerminalSession: (sessionId: string, cwd: string, cols?: number, rows?: number, agentKind?: TerminalAgentKind) => Promise<StartTerminalSessionResult>;
    writeTerminalSession: (sessionId: string, data: string) => Promise<{ ok: boolean; message?: string }>;
    resizeTerminalSession: (sessionId: string, cols: number, rows: number) => Promise<{ ok: boolean; message?: string }>;
    stopTerminalSession: (sessionId: string) => Promise<{ ok: boolean; message?: string }>;
    getTerminalTransportInfo: () => Promise<TerminalTransportInfo>;
    setWindowMinSize: (width: number, height: number) => Promise<{ ok: boolean }>;
    remoteCompanion: (action: string, payload?: unknown) => Promise<any>;
    remoteHosts: (action: string, payload?: unknown) => Promise<any>;
    /** Where each task stands, for paired phones; sent when it changes. */
    remoteTaskStates: (states: Record<string, string>) => Promise<void>;
    remoteAccent: (accent: { light: string; dark: string }) => Promise<void>;
    getAppVersion: () => Promise<string>;
    getWindowShellState: () => Promise<{ rounded: boolean; fullScreen: boolean; focused?: boolean }>;
    setTheme: (theme: 'light' | 'dark' | 'system', look?: { variant: 'light' | 'dark'; background: string; material?: 'glass' | 'solid' }) => Promise<{ ok: boolean }>;
    /** supported: this Mac can show glass; active: this window was opened able to show it. */
    getWindowGlassSync?: () => { supported: boolean; active: boolean };
    getUiResumeState: () => Promise<UiResumeState | null>;
    getUiResumeStateSync: () => UiResumeState | null;
    saveUiResumeState: (state: UiResumeState) => Promise<{ ok: boolean }>;
    rendererState: {
      getItem: (key: string) => string | null;
      setItem: (key: string, value: string) => void;
      removeItem: (key: string) => void;
    };
    updateProjectEditorDraft: (
      draft: { cwd: string; filePath: string; content: string } | null
    ) => void;
    commitProjectEditorDraftSync: (
      draft: { cwd: string; filePath: string; content: string } | null
    ) => void;
    writeProjectTextFileSync: (
      draft: { cwd: string; filePath: string; content: string }
    ) => void;
    readCommandOutput: (sessionId: string, messageId: string, toolUseId: string) => Promise<string | null>;
    loadOlderSessionHistory: (sessionId: string, cursor: string, limit?: number) => Promise<import('./shared/types').SessionHistoryPayload>;
    loadSessionHistoryAround: (
      sessionId: string,
      messageCreatedAt: number,
      before?: number,
      after?: number
    ) => Promise<import('./shared/types').SessionHistoryPayload>;
    checkForUpdates: () => Promise<{ ok: boolean }>;
    getUpdateStatus: () => Promise<AppUpdateStatus>;
    downloadUpdate: () => Promise<{ ok: boolean }>;
    installUpdate: () => Promise<{ ok: boolean }>;
    getClaudeModelConfig: () => Promise<ClaudeModelConfig>;
    getWechatHtmlGeneratorConfig: () => Promise<WechatMarkdownHtmlGeneratorConfig>;
    saveWechatHtmlGeneratorConfig: (config: WechatMarkdownHtmlGeneratorConfig) => Promise<WechatMarkdownHtmlGeneratorConfig>;
    generateWechatMarkdownHtml: (input: WechatMarkdownHtmlGenerationInput) => Promise<WechatMarkdownHtmlGenerationResult>;
    writeWechatClipboardHtml: (input: WechatClipboardHtmlWriteInput) => Promise<WechatClipboardHtmlWriteResult>;
    getClaudeUsageReport: (days?: ClaudeUsageRangeDays) => Promise<ClaudeUsageReport>;
    getCodexUsageReport: (days?: ClaudeUsageRangeDays) => Promise<ClaudeUsageReport>;
    getCodexRateLimits: () => Promise<CodexRateLimitReport>;
    getClaudePlanUsage: () => Promise<import('./shared/types').ClaudePlanUsageReport>;
    getDevinPlanUsage: () => Promise<import('./shared/types').DevinPlanUsageReport | null>;
    getGrokPlanUsage: () => Promise<import('./shared/types').GrokPlanUsageReport>;
    getMinimaxPlanUsage: () => Promise<import('./shared/types').MinimaxPlanUsageReport>;
    getAntigravityPlanUsage: () => Promise<import('./shared/types').AntigravityPlanUsageReport>;
    getQoderPlanUsage: () => Promise<import('./shared/types').QoderPlanUsageReport | null>;
    getDeepseekBalance: () => Promise<import('./shared/types').DeepseekBalanceReport>;
    getSessionUserPrompts: (
      sessionId: string
    ) => Promise<import('./shared/types').SessionUserPromptSummary[]>;
    getSessionSources: (sessionId: string) => Promise<import('./shared/types').Attachment[]>;
    previewSessionSource: (sessionId: string, path: string) => Promise<import('./shared/session-sources').SessionSourcePreview>;
    getOpencodeUsageReport: (days?: ClaudeUsageRangeDays) => Promise<ClaudeUsageReport>;
    getAgentUsageReport: (
      provider: import('./shared/types').AgentProvider,
      days?: ClaudeUsageRangeDays
    ) => Promise<ClaudeUsageReport>;
    searchChatMessages: (query: string, limit?: number) => Promise<ChatSessionSearchResult[]>;
    getCodexModelConfig: () => Promise<CodexModelConfig>;
    saveCodexModelVisibility: (enabledModels: string[]) => Promise<CodexModelConfig>;
    getCodexRuntimeStatus: () => Promise<CodexRuntimeStatus>;
    getCodexComposerCapabilities: () => Promise<ProviderComposerCapabilities>;
    listCodexMcpStatus: () => Promise<{
      ok: boolean;
      message?: string;
      servers: import('./shared/types').CodexMcpServerRuntimeStatus[];
    }>;
    startCodexMcpOauthLogin: (
      serverName: string
    ) => Promise<{ ok: boolean; message?: string; authorizationUrl?: string }>;
    listCodexSkills: (input: Omit<ProviderListSkillsInput, 'provider'>) => Promise<ProviderListSkillsResult>;
    listCodexPlugins: (input?: Omit<ProviderListPluginsInput, 'provider'>) => Promise<ProviderListPluginsResult>;
    listKimiSkills: (input: Omit<ProviderListSkillsInput, 'provider'>) => Promise<ProviderListSkillsResult>;
    listQoderSkills: (input: Omit<ProviderListSkillsInput, 'provider'>) => Promise<ProviderListSkillsResult>;
    listBubbleSkills: (input: Omit<ProviderListSkillsInput, 'provider'>) => Promise<ProviderListSkillsResult>;
    listGrokSkills: (input: Omit<ProviderListSkillsInput, 'provider'>) => Promise<ProviderListSkillsResult>;
    listDevinSkills: (input: Omit<ProviderListSkillsInput, 'provider'>) => Promise<ProviderListSkillsResult>;
    listMimoSkills: (input: Omit<ProviderListSkillsInput, 'provider'>) => Promise<ProviderListSkillsResult>;
    listDeepseekSkills: (input: Omit<ProviderListSkillsInput, 'provider'>) => Promise<ProviderListSkillsResult>;
    readCodexPlugin: (input: Omit<ProviderReadPluginInput, 'provider'>) => Promise<ProviderReadPluginResult>;
    readCodexSkillContent: (skillPath: string) => Promise<{ ok: boolean; content?: string; message?: string }>;
    installCodexPlugin: (input: Omit<ProviderInstallPluginInput, 'provider'>) => Promise<void>;
    uninstallCodexPlugin: (input: Omit<ProviderUninstallPluginInput, 'provider'>) => Promise<void>;
    listOpenCodeSkills: (input?: Omit<ProviderListSkillsInput, 'provider'>) => Promise<ProviderListSkillsResult>;
    listClaudePlugins: () => Promise<ProviderListPluginsResult>;
    readClaudePlugin: (pluginId: string) => Promise<ProviderReadPluginResult>;
    installClaudePlugin: (pluginId: string) => Promise<void>;
    uninstallClaudePlugin: (pluginId: string) => Promise<void>;
    getOpencodeModelConfig: () => Promise<OpenCodeModelConfig>;
    saveOpencodeModelVisibility: (enabledModels: string[]) => Promise<OpenCodeModelConfig>;
    getOpencodeRuntimeStatus: () => Promise<OpenCodeRuntimeStatus>; 
    getKimiModelConfig: () => Promise<KimiModelConfig>;
    getKimiRuntimeStatus: () => Promise<KimiRuntimeStatus>;
    getGrokRuntimeStatus: () => Promise<GrokRuntimeStatus>;
    getGrokModelConfig: () => Promise<GrokModelConfig>;
    getDeepseekModelConfig: () => Promise<DeepseekModelConfig>;
    getDevinModelConfig: () => Promise<DevinModelConfig>;
    getDevinRuntimeStatus: () => Promise<DevinRuntimeStatus>;
    getDevinThoughtLevels: (model: string | null) => Promise<DevinThoughtLevels>;
    getMimoModelConfig: () => Promise<MimoModelConfig>;
    getMimoRuntimeStatus: () => Promise<MimoRuntimeStatus>;
    getMinimaxModelConfig: () => Promise<MinimaxModelConfig>;
    getMinimaxRuntimeStatus: () => Promise<MinimaxRuntimeStatus>;
    getMinimaxThinkingEfforts: (model: string | null) => Promise<MinimaxThinkingEfforts>;
    /** `maxAgeMs`: take an answer no older than this (0 asks agy again now). */
    getAntigravityModelConfig: (maxAgeMs?: number) => Promise<AntigravityModelConfig>;
    getAntigravityRuntimeStatus: (refresh?: boolean) => Promise<AntigravityRuntimeStatus>;
    getAntigravityThoughtLevels: (model: string | null) => Promise<AntigravityThoughtLevels>;
    setAntigravityCliPath: (
      value: string | null
    ) => Promise<{ ok: true; status: AntigravityRuntimeStatus } | { ok: false; message: string }>;
    getDeepseekKeyStatus: () => Promise<DeepseekKeyStatus>;
    getDeepseekApiKey: () => Promise<string>;
    setDeepseekApiKey: (apiKey: string) => Promise<DeepseekKeyStatus>;
    clearDeepseekApiKey: () => Promise<DeepseekKeyStatus>;
    getBrowserUsePermissions: () => Promise<BrowserUsePermissionSettings>;
    setBrowserUseEnabled: (enabled: boolean) => Promise<BrowserUsePermissionSettings>;
    getComputerUseSettings: () => Promise<import('./shared/computer-use').ComputerUseSettingsView>;
    setComputerUseEnabled: (enabled: boolean) => Promise<import('./shared/computer-use').ComputerUseSettingsView>;
    setComputerUseDriverPath: (driverPath: string) => Promise<import('./shared/computer-use').ComputerUseSettingsView>;
    openComputerUsePermissionSettings: (pane: 'accessibility' | 'screen-recording') => Promise<{ ok: boolean }>;
    setBrowserUseOriginPolicy: (
      origin: string,
      policy: 'allow' | 'block' | 'ask' | null
    ) => Promise<BrowserUsePermissionSettings>;
    setBrowserUseDefaultPolicy: (
      policy: 'allow' | 'block' | 'ask'
    ) => Promise<BrowserUsePermissionSettings>;
    listChromeCookieProfiles: () => Promise<import('./shared/types').ChromeCookieProfilesResult>;
    listChromeCookieDomains: (profilePath: string) => Promise<import('./shared/types').ChromeCookieDomainsResult>;
    importChromeCookies: (
      request: import('./shared/types').ChromeCookieImportRequest
    ) => Promise<import('./shared/types').ChromeCookieImportResult>;
    getChromeCookieImportStatus: () => Promise<import('./shared/types').ChromeCookieImportStatus>;
    clearImportedChromeCookies: () => Promise<{ ok: boolean; removed: number; errorMessage?: string }>;
    getPiModelConfig: () => Promise<PiModelConfig>;
    getBubbleModelConfig: () => Promise<BubbleModelConfig>;
    getBubbleProvidersConfig: () => Promise<BubbleProvidersConfig>;
    getBubbleProviderKey: (providerId: string) => Promise<string>;
    setBubbleProviderKey: (providerId: string, apiKey: string) => Promise<BubbleProvidersConfig>;
    removeBubbleProvider: (providerId: string) => Promise<BubbleProvidersConfig>;
    setBubbleDefaultProvider: (providerId: string) => Promise<BubbleProvidersConfig>;
    setBubbleProviderEnabled: (providerId: string, enabled: boolean) => Promise<BubbleProvidersConfig>;
    getQoderModelConfig: () => Promise<QoderModelConfig>;
    getClaudeRuntimeStatus: (model?: string | null) => Promise<ClaudeRuntimeStatus>;
    getSkillMarketHot: (limit?: number) => Promise<SkillMarketItem[]>;
    searchSkillMarket: (query: string, limit?: number) => Promise<SkillMarketItem[]>;
    getSkillMarketDetail: (id: string) => Promise<SkillMarketDetail>;
    installSkillFromMarket: (id: string) => Promise<SkillMarketInstallResult>;
    expandClaudeSkillPrompt: (skillFilePath: string, skillName: string, userPrompt: string) => Promise<{ ok: boolean; prompt?: string; message?: string }>;
    getAgentRuntimeDirectory: (
      force?: boolean
    ) => Promise<import('./shared/types').AgentRuntimeDirectoryReport>;
    checkAgentRuntime: (
      provider: import('./shared/types').AgentProvider
    ) => Promise<import('./shared/types').AgentRuntimeEntry>;
    installAgentRuntime: (
      provider: import('./shared/types').AgentProvider
    ) => Promise<import('./shared/types').AgentRuntimeInstallResult>;
    listPullRequests: (
      forceReload?: boolean
    ) => Promise<import('./shared/types').PullRequestListResult>;
    getPullRequestDetail: (input: {
      repo: string;
      number: number;
      forceReload?: boolean;
    }) => Promise<import('./shared/types').PullRequestDetail>;
    mergePullRequest: (input: {
      repo: string;
      number: number;
      method: 'merge' | 'squash' | 'rebase';
    }) => Promise<{ ok: boolean; message?: string }>;
    addPullRequestComment: (input: {
      repo: string;
      number: number;
      body: string;
    }) => Promise<{ ok: boolean; message?: string }>;
    getPullRequestDiff: (input: {
      repo: string;
      number: number;
      forceReload?: boolean;
    }) => Promise<{ diff: string }>;
    getPullRequestCommits: (input: {
      repo: string;
      number: number;
      forceReload?: boolean;
    }) => Promise<{ commits: import('./shared/types').PullRequestCommit[] }>;
    setPullRequestDraft: (input: {
      repo: string;
      number: number;
      draft: boolean;
    }) => Promise<{ ok: boolean; message?: string }>;
    getUserProfile: () => Promise<import('./shared/types').UserProfile>;
    saveUserProfile: (
      update: import('./shared/types').UserProfileUpdate
    ) => Promise<import('./shared/types').UserProfile>;
    getFontSettings: () => Promise<FontSettingsPayload>;
    saveFontSelections: (selections: FontSettingsPayload['selections']) => Promise<FontSettingsPayload>;
    listSystemFonts: () => Promise<SystemFontOption[]>;
    importFontFile: () => Promise<FontSettingsPayload | null>;
    deleteImportedFont: (fontId: string) => Promise<FontSettingsPayload>;
    feishu: (action: string, payload?: Record<string, unknown>) => Promise<FeishuStatus>;
    getMemoryWorkspace: (projectCwd?: string | null) => Promise<MemoryWorkspace>;
    saveMemoryDocument: (filePath: string, content: string) => Promise<MemoryDocument>;
    selectDirectory: () => Promise<string | null>;
    getPathForFile: (file: File) => string;
    getClipboardFilePaths: () => string[];
    importComposerPaths: (paths: string[]) => Promise<import('./shared/attachment-policy').AttachmentImportResult>;
    getComposerFolderSummary: (ref: import('./shared/directory-references').DirectoryReference) => Promise<import('./shared/directory-references').DirectorySummary | null>;
    readComposerDocumentThumbnail: (id: string, name: string) => Promise<string | null>;
    importAttachments: (paths: string[]) => Promise<import('./shared/attachment-policy').AttachmentImportResult>;
    chooseAttachments: () => Promise<import('./shared/attachment-policy').AttachmentImportResult>;
    appendZipChunk: (key: string, name: string, index: number, total: number, data: Uint8Array) => Promise<Attachment | undefined>;
    cancelZipImport: (key: string) => Promise<void>;
    createFileAttachment: (name: string, data: Uint8Array) => Promise<Attachment>;
    selectAttachments: () => Promise<Attachment[]>;
    readAttachmentPreview: (filePath: string) => Promise<string | null>;
    readComputerUseArtifact: (sessionId: string, sha256: string) => Promise<string | null>;
    readComputerUseAppIcon: (app: string) => Promise<string | null>;
    openComputerUsePreview: (
      input: import('./shared/computer-use').ComputerUsePreviewOpenInput
    ) => Promise<{ ok: boolean; open: boolean; sessionId: string; message?: string }>;
    closeComputerUsePreview: () => Promise<{ ok: boolean; open: boolean }>;
    getComputerUsePreviewState: () => Promise<import('./shared/computer-use').ComputerUsePreviewSnapshot | null>;
    fitComputerUsePreview: (width: number, height: number) => void;
    stopComputerUse: (sessionId: string) => Promise<{ ok: boolean }>;
    onComputerUsePreviewState: (
      callback: (state: import('./shared/computer-use').ComputerUsePreviewSnapshot | null) => void
    ) => () => void;
    downloadAttachment: (filePath: string, suggestedName?: string) => Promise<{ filePath: string | null; error?: string }>;
    readProjectFilePreview: (cwd: string, filePath: string) => Promise<unknown>;
    resolveGrokSessionFile: (cwd: string, relativePath: string) => Promise<string | null>;
    createProjectAttachment: (cwd: string, filePath: string) => Promise<Attachment | null>;
    createProjectFile: (cwd: string, parentPath: string, name: string) => Promise<{ ok: boolean; path?: string; tree?: ProjectTreeNode; message?: string }>;
    createProjectFolder: (cwd: string, parentPath: string, name: string) => Promise<{ ok: boolean; path?: string; tree?: ProjectTreeNode; message?: string }>;
    moveProjectEntry: (cwd: string, sourcePath: string, targetParentPath: string) => Promise<{ ok: boolean; path?: string; tree?: ProjectTreeNode; message?: string }>;
    deleteProjectEntry: (cwd: string, targetPath: string) => Promise<{ ok: boolean; tree?: ProjectTreeNode; message?: string }>;
    selectMarkdownImageAsset: (cwd: string, markdownFilePath: string) => Promise<{ ok: boolean; relativePath?: string; name?: string; message?: string } | null>;
    selectSkinImage: () => Promise<{ ok: true; fileName: string; dataUrl: string } | { ok: false; message: string } | null>;
    readSkinImage: (fileName: string) => Promise<string | null>;
    clearSkinImage: () => Promise<boolean>;
    readMarkdownImageAsset: (cwd: string, markdownFilePath: string, imageSrc: string) => Promise<{ ok: boolean; dataUrl?: string; message?: string }>;
    /** First file with this exact name anywhere in the project (Obsidian-style embed lookup). */
    findProjectMediaPaths: (cwd: string, path: string) => Promise<string[]>;
    findProjectFileByName: (cwd: string, fileName: string) => Promise<string | null>;
    resolveMarkdownImageAssetUrl: (cwd: string, markdownFilePath: string, imageSrc: string) => Promise<{ ok: boolean; url?: string; size?: number; mtimeMs?: number; message?: string }>;
    createMarkdownImageAsset: (cwd: string, markdownFilePath: string, fileName: string, mimeType: string | undefined, data: Uint8Array) => Promise<{ ok: boolean; relativePath?: string; name?: string; message?: string }>;
    createMarkdownVideoAsset?: (cwd: string, markdownFilePath: string, fileName: string, mimeType: string | undefined, sourcePath: string | undefined, data?: Uint8Array) => Promise<{ ok: boolean; relativePath?: string; name?: string; message?: string }>;
    createInlineImageAttachment: (mimeType: string, data: Uint8Array) => Promise<Attachment | null>;
    writeProjectTextFile: (cwd: string, filePath: string, content: string) => Promise<{ ok: boolean; message?: string; size?: number; mtimeMs?: number }>;
    previewArtifactPath: (cwd: string, filePath: string, options?: { openInBrowser?: boolean }) => Promise<{ ok: boolean; url?: string; message?: string }>;
    /** Design canvases: session-bound HTML boards. */
    design: import('./shared/design-types').DesignAPI;
    /** Copy text for a chat widget (main-process clipboard: no focus needed). */
    copyWidgetText: (text: string) => Promise<boolean>;
    /** Codex `visualize` references: validate the fragment file and get its frame URL. */
    prepareCodexVisualization: (input: {
      path: string; roots: string[]; styleVariables: Record<string, string>; dark: boolean; state: unknown; title?: string;
    }) => Promise<{ ok: true; url: string } | { ok: false; message: string }>;
    openPath: (filePath: string) => Promise<{ ok: boolean; message?: string }>;
    revealPath: (filePath: string) => Promise<{ ok: boolean; message?: string }>;
    listOpenWithApps: (
      cwd: string,
      filePath: string
    ) => Promise<{ ok: boolean; apps?: Array<{ name: string; appPath: string; iconDataUrl: string | null }>; message?: string }>;
    openFileWithApp: (
      cwd: string,
      filePath: string,
      appPath: string
    ) => Promise<{ ok: boolean; message?: string }>;
    saveFileCopy: (
      cwd: string,
      filePath: string
    ) => Promise<{ ok: boolean; filePath?: string; canceled?: boolean; message?: string }>;
    getProjectTree: (cwd: string) => Promise<ProjectTreeNode | null>;
    watchProjectTree: (cwd: string) => Promise<boolean>;
    unwatchProjectTree: (cwd: string) => Promise<boolean>;
    watchProjectFile: (cwd: string, filePath: string) => Promise<boolean>;
    unwatchProjectFile: (cwd: string, filePath: string) => Promise<boolean>;
    /**
     * `folded`: with too many untracked files to list, a wholly untracked folder is one entry ending in `/`.
     * `truncated`: the list stopped at its bound.
     */
    getGitChanges: (cwd: string) => Promise<{ ok: boolean; error: string | null; entries: import('./shared/types').GitChangeEntry[]; folded?: boolean; truncated?: boolean }>;
    getGitWorkingTreeSummary: (cwd: string) => Promise<{ ok: boolean; error: string | null; insertions: number; deletions: number }>;
    clearAgentWorktree: (sessionId: string, onlyIfGone?: boolean) => Promise<void>;
    listSessionPullRequests: (sessionId: string, refresh?: boolean) => Promise<import('./shared/types').SessionPullRequestView[]>;
    listSidebarPullRequests: (refresh?: boolean) => Promise<Record<string, import('./shared/types').GitPullRequestSummary[]>>;
    listSettledWorktreeSessions: () => Promise<string[]>;
    attachSessionPullRequest: (input: import('./shared/types').AttachSessionPullRequestInput) => Promise<{ created: boolean; pr: import('./shared/types').SessionPullRequest }>;
    detachSessionPullRequest: (sessionId: string, url: string, attachedAt: number) => Promise<void>;
    onSessionPullRequestsChanged: (callback: (sessionId: string) => void) => () => void;
    getGitOverview: (cwd: string) => Promise<import('./shared/types').GitOverviewResult>;
    getGitPatch: (
      cwd: string,
      scope?: import('./shared/types').GitPatchScope
    ) => Promise<import('./shared/types').GitPatchResult>;
    getGitCommits: (
      cwd: string,
      limit?: number
    ) => Promise<import('./shared/types').GitCommitListResult>;
    getGitCommitPatch: (
      cwd: string,
      sha: string
    ) => Promise<import('./shared/types').GitCommitPatchResult>;
    getGitBranch: (cwd: string) => Promise<{ ok: boolean; branch: string | null; message?: string }>;
    getGitRepoBrief: (cwd: string) => Promise<{
      ok: boolean;
      root?: string | null;
      fullName: string | null;
      defaultBranch: string | null;
      branch: string | null;
    }>;
    getGitBranchChanges: (
      cwd: string,
      baseRef: string
    ) => Promise<{ ok: boolean; files: number; insertions: number; deletions: number }>;
    getGitBranches: (cwd: string) => Promise<{
      ok: boolean;
      error: string | null;
      detachedHead: boolean;
      headShortHash: string | null;
      entries: Array<{
        name: string;
        fullRef: string;
        current: boolean;
        remote: boolean;
        upstream: string | null;
        shortHash: string;
        worktreePath?: string | null;
      }>;
    }>;
    gitCheckoutBranch: (input: import('./shared/types').GitCheckoutBranchInput) => Promise<{ ok: boolean; output?: string; message?: string }>;
    gitCreateBranch: (input: import('./shared/types').GitCreateBranchInput) => Promise<{ ok: boolean; output?: string; message?: string }>;
    gitCreateWorktree: (input: import('./shared/types').GitCreateWorktreeInput) => Promise<{ ok: boolean; message?: string; worktree?: import('./shared/types').GitWorktree | null }>;
    gitSessionHandoff: (input: import('./shared/types').GitSessionHandoffInput) => Promise<{ ok: boolean; message?: string; worktree?: import('./shared/types').GitWorktree | null; session?: unknown }>;
    getGitHistory: (cwd: string) => Promise<{
      ok: boolean;
      error: string | null;
      entries: Array<{
        hash: string;
        shortHash: string;
        subject: string;
        authorName: string;
        authoredAt: string;
        relativeTime: string;
      }>;
    }>;
    getGitDiff: (cwd: string, filePath: string) => Promise<string>;
    gitStagePath: (cwd: string, filePath: string) => Promise<{ ok: boolean; message?: string }>;
    /** Stages every change with one `git add -A`. */
    gitStageAll: (cwd: string) => Promise<{ ok: boolean; message?: string }>;
    gitUnstagePath: (cwd: string, filePath: string) => Promise<{ ok: boolean; message?: string }>;
    gitDiscardPath: (cwd: string, filePath: string, status?: string) => Promise<{ ok: boolean; message?: string }>;
    gitCommit: (cwd: string, message: string) => Promise<{ ok: boolean; message?: string; output?: string }>;
    gitGenerateCommitMessage: (cwd: string) => Promise<{ ok: boolean; message?: string }>;
    gitPush: (cwd: string) => Promise<{ ok: boolean; message?: string; output?: string }>;
    gitSync: (cwd: string) => Promise<{ ok: boolean; message?: string; output?: string }>;
    gitCreatePr: (cwd: string) => Promise<{ ok: boolean; message?: string; url?: string }>;
    getEnvironmentEditorLaunchers: () => Promise<import('./shared/types').EnvironmentEditorLauncher[]>;
    openInEditor: (input: import('./shared/types').OpenInEditorInput) => Promise<{ ok: boolean; message?: string }>;
    getSessionOrganization: () => Promise<import('./shared/session-organization').SessionOrganizationSnapshot>;
    changeSessionOrganization: (change: import('./shared/session-organization').SessionOrganizationChange) => Promise<import('./shared/session-organization').SessionOrganizationSnapshot>;
    onSessionOrganizationChanged: (callback: (snapshot: import('./shared/session-organization').SessionOrganizationSnapshot) => void) => () => void;
    exportSessionMarkdown: (sessionId: string, share: boolean) => Promise<void>;
    copySessionMarkdown: (sessionId: string) => Promise<void>;
    moveSessionProject: (sessionId: string, cwd: string, approvalToken?: string) => Promise<import('./shared/session-project').SessionProjectMoveResult>;
    openSessionWindow: (sessionId: string) => Promise<void>;
    showSessionMenu: (request: SessionMenuRequest) => Promise<SessionMenuAction | null>;
    copySessionValue: (sessionId: string, target: 'link' | 'cwd') => Promise<void>;
    openExternalUrl: (url: string) => Promise<{ ok: boolean; message?: string }>;
    readBackgroundTaskOutput: (sessionId: string, taskId: string) => Promise<import('./shared/background-task-output').BackgroundTaskOutput | null>;
    subscribeStatistics: (callback: (data: StatisticsData) => void) => () => void;
    getStaticData: () => Promise<StaticData>;
    iosSimulator: {
      status: (options?: { fresh?: boolean }) => Promise<IosSimulatorStatus>;
      project: (cwd: string) => Promise<IosSimulatorProjectInfo>;
      devices: () => Promise<IosSimulatorDevice[]>;
      view: (udid: string) => Promise<IosSimulatorView>;
      boot: (input: IosSimulatorSessionInput) => Promise<IosSimulatorView>;
      shutdown: (udid: string) => Promise<void>;
      attach: (input: IosSimulatorSessionInput) => Promise<IosSimulatorView>;
      detach: (input: IosSimulatorSessionInput) => Promise<void>;
      input: (udid: string, input: IosSimulatorInput) => Promise<void>;
      touch: (touch: IosSimulatorTouch) => void;
      requestKeyFrame: (udid: string) => void;
      screenshot: (udid: string) => Promise<string>;
      chrome: (udid: string) => Promise<IosDeviceChrome | null>;
      setAgentAccess: (udid: string, allowed: boolean) => Promise<void>;
      onFrame: (callback: (event: IosSimulatorFrameEvent) => void) => () => void;
      onState: (callback: (view: IosSimulatorView) => void) => () => void;
    };
    browser: {
      open: (input: BrowserOpenInput) => Promise<BrowserSessionState>;
      close: (input: BrowserSessionInput) => Promise<BrowserSessionState>;
      hide: (input: BrowserSessionInput) => Promise<BrowserSessionState>;
      getState: (input: BrowserSessionInput) => Promise<BrowserSessionState>;
      setPanelBounds: (input: BrowserViewportInput) => Promise<BrowserSessionState>;
      navigate: (input: BrowserNavigateInput) => Promise<BrowserSessionState>;
      reload: (input: BrowserSessionInput) => Promise<BrowserSessionState>;
      goBack: (input: BrowserSessionInput) => Promise<BrowserSessionState>;
      goForward: (input: BrowserSessionInput) => Promise<BrowserSessionState>;
      openDevTools: (input: BrowserSessionInput) => Promise<BrowserSessionState>;
      capture: (input: BrowserSessionInput) => Promise<BrowserCapturePageResult>;
      /** A still frame of the page on screen (JPEG data URL), or null. */
      snapshot: (input: BrowserSessionInput) => Promise<string | null>;
      readPage: (input: BrowserSessionInput) => Promise<BrowserReadoutResult>;
      stop: (input: BrowserSessionInput) => Promise<BrowserSessionState>;
      find: (input: import('./shared/browser-types').BrowserFindInput) => Promise<void>;
      stopFind: (input: BrowserSessionInput) => Promise<void>;
      zoom: (input: import('./shared/browser-types').BrowserZoomInput) => Promise<BrowserSessionState>;
      setChromeFocus: (input: import('./shared/browser-types').BrowserChromeFocusInput) => Promise<void>;
      showMenu: (input: import('./shared/browser-types').BrowserMenuInput) => Promise<void>;
      onCommand: (callback: (event: import('./shared/browser-types').BrowserCommandEvent) => void) => () => void;
      onFindResult: (callback: (result: import('./shared/browser-types').BrowserFindResult) => void) => () => void;
      onState: (callback: (state: BrowserSessionState) => void) => () => void;
      onSendSelection: (callback: (event: BrowserSendSelectionEvent) => void) => () => void;
    };
    designMode: {
      enable: (
        input: import('./shared/design-mode-types').DesignModeTarget & { projectRoot: string }
      ) => Promise<import('./shared/design-mode-types').DesignEnableResult>;
      disable: (
        input: import('./shared/design-mode-types').DesignModeTarget & { token?: number }
      ) => Promise<void>;
      measureSelection: (
        input: import('./shared/design-mode-types').DesignModeTarget
      ) => Promise<{
        found: boolean;
        rect?: { x: number; y: number; w: number; h: number };
        viewport?: { w: number; h: number };
      }>;
      onEvent: (
        callback: (event: import('./shared/design-mode-types').DesignModeEvent) => void
      ) => () => void;
    };
  }

  interface Window {
    electron: ElectronAPI;
  }
}

export {};
