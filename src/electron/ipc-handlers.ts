import { pictureOutbox, offerPictureOutbox } from './remote/picture-files';
import { remoteLookupEvidence, scopeReportPage } from './libs/main-bot/report-images';
import { withDirectoryReferences, REMOTE_DIRECTORY_ERROR, type DirectoryReference } from '../shared/directory-references';
import { parseRemoteProjectPath } from '../shared/remote/remote-path';
import { validateDirectoryReferences } from './libs/file-attachments';
import { captureRemoteEvent, setRemoteWorkflows, setupRemoteIPC, closeRemoteGateway, remoteListChanged, remoteTaskPayload, codexLevelHere, sessionTaskSettings, codexReferences, setupRemoteHosts, remoteHostSessions, handleRemoteHostEvent, isRemoteSessionId, loadOlderRemoteHistory } from './remote/integration';
import {
  getWorkflowSessionPolicy,
  observeTurnMessage,
  recordDeniedTool,
  requestsBackgroundExecution,
  settleTurn as settleWorkflowMemberTurn,
} from './libs/workflow/session-hooks';
import { setupFollowUpIPC } from './ipc/follow-up';
import { setupPagesIPC } from './ipc/pages';
import { pageFilesRoot, setPagesChangedListener } from './libs/pages';
import { setPageEditorSource, setPageMediaRoot } from './libs/pages/tools';
import { isGrantedCommentWrite, moveCommentGrants, movePageFocus, pageContextText } from './libs/pages/focus';
import { PAGE_EDITOR_MAIN_BOT, isPageReadTool } from '../shared/pages';
import { isMainBotSession } from './libs/main-bot/tools';
import { broadcastSessionOrganization } from './ipc/session-organization';
import { FollowUpService } from './libs/follow-up/service';
import { FollowUpStore } from './libs/follow-up/store';
import { setFollowUpSessionCheck } from './libs/follow-up/registry';
import { setFollowUpToolEntry } from './libs/follow-up/tool';
import { setTurnReportEntry } from './libs/turn-report-tool';
import { parseTurnReport, type TurnReport } from '../shared/turn-report';
import { hasLiveWidgetBlock } from '../shared/live-widget';
import { setShortcutCaptureActive } from './libs/keyboard-shortcuts';
import { getSystemFonts, getSystemFontFamilies } from './libs/system-fonts';
import { getAppPreferences, setAppPreferences, getTerminalShellOptions, trackTaskPowerState } from './libs/app-preferences';
import { replyToCodexQuestion } from './ipc/codex-question';
import type { CodexQuestionReply } from '../shared/codex-async-questions';
import { CodexAdapter } from './libs/provider/codex-adapter';
import { setupSessionGoalIPC, getCachedSessionGoal, publishSessionGoal, rejectSessionGoalStart } from './ipc/session-goal';
import { setupWorkflowIPC } from './ipc/workflows';
import { WorkflowService } from './libs/workflow/workflow-service';
import { catalogEffortLevels } from './libs/workflow/model-catalogs';
import { CLAUDE_REASONING_EFFORT_OPTIONS } from '../shared/claude-reasoning';
import { findPendingStartWorkflowCall, setWorkflowChatEntry, workflowTargetFolder } from './libs/workflow/chat-entry';
import { isFullAccessMode } from '../shared/workflow';
import type { GoalAction } from '../shared/session-goal';
import { kimiGoalStartPrompt, parseGoalInput } from '../shared/session-goal';
import { siteRootPathCandidates } from '../shared/site-root-path';
import { supportsSessionReferences } from '../shared/session-links';
import { findProjectFileByName, findProjectMediaPaths } from './libs/project-file-index';
import { ClaudeGoalWithdrawnError, getClaudeGoalController, readClaudeGoalState, awaitClaudeGoalSet, removeClaudeGoalState } from './libs/claude-goal-manager';
import { validateClaudeGoalObjective } from './libs/claude-goal';
import { canonicalProjectPath } from './libs/project-paths';
import { setupSessionProjectIPC } from './ipc/session-project';
import { broadcastSessionEvent } from './ipc/session-windows';
import { getGitPullRequestInfo, parseGitHubRepoFromRemote } from './libs/git-pull-requests';
import { notifySessionPullRequestsChanged, setupSessionPullRequestsIPC } from './ipc/session-pull-requests';
import { attachAgentPullRequest, pullRequestCreatedBy, pullRequestStateChangedBy } from './libs/agent-pull-requests';
import { refreshSidebarPullRequestsNow } from './libs/session-pull-requests';
import { observeAgentWorktree } from './libs/agent-worktrees';
import { registerDesignIpc } from './design/ipc';
import { deleteSessionDesigns, markDesignCommentSent, moveSessionDesigns, settleDesignTurn } from './design/service';
import { sanitizeDesignPromptRef } from '../shared/design-comment';
import { sanitizeDesignSelectionRef } from '../shared/design-selection';
import { DESIGN_CANVAS_TOOL_NAMES, designToolNameOf } from '../shared/design-tools';
import { sanitizeReviewComments, type ReviewComment } from '../shared/review-comments';
import { designContextText, designEmbeddedResource } from './design/focus';
import { beginDesignTurn, setDesignDraftRoot } from './design/styles';
import { sanitizeDesignStyleRef } from '../shared/design-style-ref';
import { chatFolderInstructions, chatsFolderInfo, chatsRoot, createChatFolder, noteChatFolderInstructionsDelivered, takeChatFolderInstructions } from './libs/chat-folders';
import { startTaskSession } from './libs/main-bot/start';
import { withoutPlanMode, cancelMainBotWait, decideMainBotWorkflowCard, deliverMainBotPending, ensureMainBotSession, handOffMainBot, isMainBotHandingOff, mainBotHandoffDone, mainBotSession, mainBotTurnBeganWithWait, mainBotTurnContext, mainBotWaits, mainBotWorkflowCards, noteMainBotContextUsage, noteMainBotHandoffMessage, noteMainBotProviderChanged, noteMainBotRemoteChange, noteMainBotResume, noteMainBotTurnEnded, noteMainBotWorkflowChange, prepareMainBotTurn, refreshMainBotContext, setupMainBot } from './libs/main-bot';
import { MAIN_BOT_ROLE, isMainBotHandoffPromptMessage, stripMainBotHandoffTurns, type MainBotWaitView } from '../shared/main-bot';
import { setDesignProjectRoot } from './design/styles';
import { setDesignAgentNamer, setDesignPromptSource } from './design/tools';
import { setDesignCanFollowUp, setDesignFollowUp } from './design/project/tools';
import { initializeToolCallerAttribution } from './libs/tool-caller-attribution';
import { PROVIDER_LABELS, PROVIDERS as AGENT_PROVIDERS, readDesktopPreferences, resolveAgent } from './feishu/agent-settings';
import { disposeSessionHttpServer, primeSessionToken, releaseKimiWidgetEntrySync, writeKimiWidgetEntry } from './libs/session-http-server';
import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeImage, powerMonitor, shell, systemPreferences } from 'electron';
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'http';
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, watch, writeFileSync, type FSWatcher, promises as fsPromises } from 'fs';
import { execFile } from 'child_process';
import type { AddressInfo } from 'net';
import { promisify } from 'util';
import { homedir, tmpdir } from 'os';
import { fileURLToPath } from 'url';
import { basename, dirname, extname, resolve, relative, isAbsolute, join } from 'path';
import { v4 as uuidv4 } from 'uuid';
import * as sessions from './libs/session-store';
import { setupSessionLinksIPC, openSessionLink, flushSessionLink } from './ipc/session-links';
import { appendSessionReferences } from './libs/session-reference';
import { buildHandoffBrief, collectHandoffTurns, readHandoffWorkspace } from './libs/session-handoff';
import { extractAssistantText, isLocalUtilityAssistantText } from './libs/transcript-text';
import { setupSessionTitleIPC } from './ipc/session-title';
import { syncKimiSessionTitle } from './libs/kimi-title-sync';
import { generateTaskTitle } from './libs/session-title-generator';
import { generateSessionTitleLocally } from '../shared/session-title';
import { getAssistantPhase } from '../shared/assistant-phase';
import { setupAttachmentIPC } from './ipc/attachments';
import { ATTACHMENT_MIME_TYPES, MAX_ATTACHMENT_BYTES, attachmentSizeLimit } from '../shared/attachment-policy';
import { runCodexOneShot, runOpenCodeOneShot } from './libs/codex-runner';
import { StreamRetryTracker } from './libs/stream-retry-tracker';
import {
  forkClaudeAgentSession,
  generateWorktreeBranchSlug,
  runClaudeOneShot,
  runClaudeTitleOneShot,
} from './libs/util';
import { ensureProviderService, runAgentLoop } from './libs/agent-loop';
import { browserManager } from './browserManager';
import { getHtmlPreviewUrl } from './libs/html-preview';
import { watchProjectTree, unwatchProjectTree, invalidateProjectTree, disposeProjectTreeWatches } from './libs/project-tree-subscriptions';
import { readProjectTree } from './libs/project-tree';
import {
  installClaudePlugin,
  listClaudePlugins,
  readClaudePlugin,
  uninstallClaudePlugin,
} from './libs/claude-plugins';
import {
  isTextLikeForOpenWith,
  openWithDisplayName,
  rankOpenWithAppPaths,
} from './libs/open-with-ranking';
import { isSameClaudeModelSelection, normalizeClaudeRequestedModel, reconcileClaudeDisplayModel } from './libs/claude-model-selection';
import { loadClaudeSettings, getClaudeSettings, getClaudeModelConfigWithCatalog, getMcpServers, getGlobalMcpServers, getProjectMcpServers, saveMcpServers, saveProjectMcpServers, type McpServerConfig } from './libs/claude-settings';
import { getCodexMcpServers, saveCodexMcpServers } from './libs/codex-mcp-settings';
import { codexProcessFitsComputerUse, computerUseReadsAskAegis, resolveComputerUseArtifact } from './libs/codex-computer-use';
import { computerUseGrants } from './libs/codex-computer-use-grants';
import {
  disposeComputerUseMcpBridge,
  getComputerUseDriverStatus,
  getComputerUseGateway,
  initializeComputerUseGateway,
} from './libs/computer-use';
import { isComputerUsePlanMode } from './libs/computer-use/session-modes';
import { forgetComputerUseMcpSession } from './libs/computer-use/provider-mcp';
import {
  getComputerUseSettings,
  isComputerUseEnabled,
  isComputerUseForcedOn,
  isComputerUsePlatformSupported,
  setComputerUseDriverPath,
  setComputerUseEnabled,
} from './libs/computer-use/settings';
import {
  activeGatewayPreviewSessions,
  clearComputerUseLive,
  attachComputerUsePreviewHost,
  closeComputerUsePreviewWindow,
  getComputerUsePreviewSnapshot,
  openComputerUsePreviewWindow,
  rememberComputerUseLive,
  fitComputerUsePreview,
} from './libs/computer-use-preview-window';
import {
  getDelegateMirrorTarget,
  hasActiveDelegationForParent,
  initializeDelegateService,
  isDelegateExecutionSession,
  mirrorDelegateMessage,
  recordDelegateExecutionError,
  stopDelegationsForParent,
  type DelegateAgentModel,
} from './libs/delegate-service';
import { disposeDelegateHttpServer, retireDelegateMcpEntries } from './libs/delegate-http-server';
import {
  ensureBrowserUseHttpServer,
  disposeBrowserUseHttpServer,
  primeBrowserUseToken,
  releaseBrowserUseKimiEntrySync,
} from './libs/browser-use-http-server';
import {
  BROWSER_USE_SERVER_NAME,
  finishBrowserUseTurn,
  forgetBrowserUseScreenshots,
  setBrowserUsePanelOpener,
} from './libs/browser-use';
import { forgetBrowserUseApprovals, initializeBrowserUseConsent } from './libs/browser-use-consent';
import { registerIosSimulatorIpc } from './ios-simulator-ipc';
import { releaseSessionDevices } from './libs/ios-simulator/service';
import { IOS_SIMULATOR_TOOL_NAME, setIosSimulatorConsent, setIosSimulatorSessionFolder } from './libs/ios-simulator/tool';
import {
  getBrowserUsePermissionSettings,
  setBrowserUseOriginPolicy,
  setBrowserUseDefaultPolicy,
  setBrowserUseEnabled,
  isBrowserUseEnabled,
} from './libs/browser-use-permissions';
import {
  clearImportedChromeCookies,
  getChromeCookieImportStatus,
  importChromeCookies,
  listChromeCookieDomains,
  listChromeCookieProfilesWithRunning,
} from './libs/chrome-cookie-import';
import { saveQoderMcpServers, getQoderMcpServers } from './libs/qoder-mcp-settings';
import {
  getOpencodeMcpServers,
  saveOpencodeMcpServers,
  getOpencodeProjectMcpServers,
  saveOpencodeProjectMcpServers,
} from './libs/opencode-mcp-settings';
import { getKimiMcpServers, saveKimiMcpServers, getKimiProjectMcpServers, saveKimiProjectMcpServers } from './libs/kimi-mcp-settings';
import { getBubbleMcpServers, saveBubbleMcpServers } from './libs/bubble-mcp-settings';
import {
  getDeepseekGlobalMcpServers,
  getDeepseekProjectMcpServers,
  saveDeepseekGlobalMcpServers,
  saveDeepseekProjectMcpServers,
} from './libs/deepseek-mcp-settings';
import { generateWechatMarkdownHtml } from './libs/wechat-html-generator';
import {
  loadWechatHtmlGeneratorConfig,
  saveWechatHtmlGeneratorConfig,
} from './libs/wechat-html-generator-config';
import {
  deleteImportedFont,
  getFontSettings,
  importFontFile,
  listSystemFonts,
  saveFontSelections,
} from './libs/font-settings';
import { getUserProfile, saveUserProfile } from './libs/user-profile';
import { checkAgentRuntime, getAgentRuntimeDirectory, installAgentRuntime, probeAgentRuntime } from './libs/agent-runtime-directory';
import { machineName } from './remote/relay-auth';
import type { RemoteTaskSettings } from '../shared/remote/protocol';
import {
  addPullRequestComment,
  getPullRequestCommits,
  getPullRequestDetail,
  getPullRequestDiff,
  listPullRequests,
  mergePullRequest,
  setPullRequestDraft,
} from './libs/pull-requests';
import {
  getCodexModelConfig,
  saveCodexModelVisibility,
  setCodexRuntimeModelCatalog,
} from './libs/codex-settings';
import { normalizeCodexReasoningEffort as normalizeCodexReasoningEffortShared } from '../shared/codex-reasoning';
import { normalizeDeepseekAgentPreset } from '../shared/deepseek-agent-preset';
import { buildWarmSendOptions } from './libs/warm-send-options';
import { findMachineQoderCli } from './libs/provider/qoder-sdk-loader';
import { codexSignedOut, getCodexRuntimeStatus } from './libs/codex-runtime-status';
import { getClaudePlanUsage } from './libs/claude-plan-usage';
import { getDevinPlanUsage } from './libs/devin-plan-usage';
import { getMinimaxPlanUsage } from './libs/minimax-plan-usage';
import { getGrokPlanUsage } from './libs/grok-plan-usage';
import { getAntigravityPlanUsage, invalidateAntigravityPlanUsageCache } from './libs/antigravity-plan-usage';
import { getDeepseekBalance } from './libs/deepseek-balance';
import { getOpencodeModelConfig, saveOpencodeModelVisibility } from './libs/opencode-settings';
import { getOpencodeRuntimeStatus } from './libs/opencode-runtime-status';
import { getOpenCodeServeManager } from './libs/provider/opencode-serve-manager';
import { getKimiModelConfig, mergeKimiServerModelMetadata } from './libs/kimi-settings';
import { getGrokModelConfig } from './libs/grok-settings';
import { resolveGrokSessionRelativeFile } from './libs/grok-session-files';
import { getPiModelConfig } from './libs/pi-settings';
import {
  getBubbleModelConfig,
  getBubbleProvidersConfig,
  getBubbleProviderKey,
  refreshBubbleModelCatalog,
  setBubbleProviderKey,
  removeBubbleProvider,
  setBubbleDefaultProvider,
  setBubbleProviderEnabled,
} from './libs/bubble-settings';
import { formatKimiRuntimeBlockingMessage, getKimiRuntimeStatus } from './libs/kimi-runtime-status';
import { formatGrokRuntimeBlockingMessage, getGrokRuntimeStatus } from './libs/grok-runtime-status';
import {
  clearStoredDeepseekApiKey,
  formatDeepseekRuntimeBlockingMessage,
  getDeepseekKeyStatus,
  getDeepseekModelConfig,
  getDeepseekRuntimeStatus,
  resolveDeepseekApiKey,
  setStoredDeepseekApiKey,
} from './libs/deepseek-cli';
import {
  formatDevinRuntimeBlockingMessage,
  getDevinModelConfig,
  getDevinRuntimeStatus,
  getDevinThoughtLevels,
} from './libs/devin-cli';
import { normalizeDevinPermissionMode, normalizeDevinThoughtLevel } from './libs/provider/devin-acp-adapter';
import { formatMimoRuntimeBlockingMessage, getMimoModelConfig, getMimoRuntimeStatus } from './libs/mimo-cli';
import { normalizeMimoPermissionMode, normalizeMimoReasoningEffort } from './libs/provider/mimo-acp-adapter';
import {
  formatMinimaxRuntimeBlockingMessage,
  getMinimaxModelConfig,
  getMinimaxRuntimeStatus,
  getMinimaxThinkingEfforts,
  minimaxNamesItsSessions,
} from './libs/minimax-cli';
import { normalizeMinimaxPermissionMode, normalizeMinimaxThinkingEffort } from './libs/provider/minimax-acp-adapter';
import {
  describeAntigravityCliPathProblem,
  formatAntigravityRuntimeBlockingMessage,
  getAntigravityModelConfig,
  getAntigravityRuntimeStatus,
  getAntigravityThoughtLevels,
  setAntigravityCliPathSource,
} from './libs/antigravity-cli';
import { normalizeAntigravityPermissionMode, normalizeAntigravityThoughtLevel } from './libs/provider/antigravity-acp-adapter';
import { humanDrivenOnlyRefusal, humanDrivenProviderLabel, isHumanDrivenOnlyProvider, type PromptOrigin } from '../shared/human-driven-providers';
import { READ_ONLY_COMMAND_REFUSAL, readOnlyToolRefusal } from '../shared/read-only-commands';
import { bots, botTurnContext, noteBotContextUsage, noteBotSessionDeleted, noteBotTurnEnded, setupBots } from './libs/bots';
import { botDefaults, withBotDefaults } from './libs/bots/defaults';
import { startPersonBotTask } from './libs/bots/start-person-task';
import type { PersonBotTaskDraft, BotCreateDraft, BotDraft, BotInfo, BotNoteInfo, BotResult, BotTaskInfo } from '../shared/bots';
import { describeAutomationSchedule } from '../shared/automations';
import type { MainBotBot, MainBotBots } from './libs/main-bot/service';
import { AutomationScheduler, type AutomationBotRun } from './libs/automation-scheduler';
import { recycleSessionWorktree } from './libs/worktree-hygiene';
import {
  applyIsolatedWorkspace,
  assignIsolatedWorkspace,
  branchSlugFromHint,
  discardIsolatedWorkspace,
  provisionIsolatedWorkspace,
  type IsolatedWorkspaceProvision,
} from './libs/worktree-threads';
import {
  configureNotifications,
  getNotificationSettings,
  notifySessionDone,
  notifySessionInput,
  notifyCodexAttention,
  notifyWaitOver,
  isQuestionRequest,
  setNotificationSettings,
} from './libs/notifications';
import { expandClaudeSkillPrompt, listClaudeSkills } from './libs/claude-skills';
import { captureFeishuEvent, closeFeishu, setupFeishu } from './feishu/integration';
import { getMemoryWorkspace, saveMemoryDocument } from './libs/memory-store';
import { formatClaudeRuntimeBlockingMessage, getClaudeRuntimeStatus, getClaudeRuntimeStatusCached, invalidateClaudeRuntimeCache } from './libs/claude-runtime-status';
import { noteClaudeBackgroundTasks, selectClaudeRunnersToReap, type ClaudeRunnerSnapshot } from './libs/claude-runner-pool';
import { openSelfStartedTurn, settleClaudeResult, withdrawClaudePrompts } from './libs/claude-turn-accounting';
import {
  markClaudePromptDispatched,
  markClaudeInit,
  markClaudeFirstOutput,
  clearClaudeTurnMetrics,
} from './libs/claude-turn-metrics';
import {
  classifyResultForStop,
  isStoppedTurnDrainMessage,
  markTurnsStopped,
  resolveStopFallbackAction,
  shouldAutoDenyPermission,
  shouldDropRunnerErrorSilently,
  type StopStateSnapshot,
} from './libs/claude-stop-reconcile';
import { planClaudeSend } from './libs/claude-steer';
import { claudeSortKey } from './libs/claude-session-clock';
import { opensTurn } from '../shared/turn-boundary';
import {
  getSkillMarketDetail,
  getSkillMarketHot,
  installSkillFromMarket,
  searchSkillMarket,
} from './libs/skill-market';
import * as folderConfig from './libs/folder-config';
import { ipcMainHandle, ipcMainOn, isDev, normalizeExternalUrl } from './util';
import { getHistorySourceForSession, toUnifiedSessionRecord } from './libs/history/registry';
import type { SessionHistorySource, UnifiedHistoryPage, UnifiedSessionRecord } from './libs/history/types';
import { DEFAULT_WORKSPACE_CHANNEL_ID } from '../shared/types';
import type {
  ClientEvent,
  ServerEvent,
  SessionInfo,
  StreamMessage,
  RunnerHandle,
  SessionState,
  PermissionResult,
  SessionStartPayload,
  SessionContinuePayload,
  PermissionRequestInput,
  PermissionResponsePayload,
  Attachment,
  SessionStatus,
} from './types';
import type {
  ClaudeUsageRangeDays,
  FolderConfig,
  FontSettingsPayload,
  UserProfileUpdate,
  ProviderInputReference,
  SessionTeamMode,
  ProviderListPluginsInput,
  ProviderListSkillsInput,
  ProviderInstallPluginInput,
  ProviderPluginDescriptor,
  ProviderReadPluginInput,
  ProviderSkillDescriptor,
  ProviderUninstallPluginInput,
  GitCheckoutBranchInput,
  GitCommitListResult,
  GitCommitPatchResult,
  GitCommitSummary,
  GitCreateBranchInput,
  GitCreateWorktreeInput,
  GitPatchResult,
  GitPatchScope,
  GitSessionHandoffInput,
  OpenInEditorInput,
  EnvironmentEditorId,
  EnvironmentEditorLauncher,
  UpsertAutomationInput,
  AutomationDefinition,
  WechatClipboardHtmlWriteInput,
  WechatMarkdownHtmlGenerationInput,
  WechatMarkdownHtmlGeneratorConfig,
  AgentProvider,
  BubbleRewindInput,
  ClaudeRewindInput,
  ClaudeRewindFilesOutcome,
  ClaudeRewindResult,
  WithdrawnPrompt,
} from '../shared/types';
import { buildSessionUserPromptSummaries } from '../shared/outline-summary';
import { collectSessionSources, type SessionSourcePreview } from '../shared/session-sources';
import { normalizeCodexFastMode, normalizeProviderModel, resolveContinueModel } from './libs/continue-model';
import { getProviderService } from './libs/provider/service';
import { isKimiServerRuntimeConfirmed, warmKimiCapabilityProbe } from './libs/provider/kimi-adapter-facade';
import { disposeTerminalRuntime, terminalManager } from './libs/terminal-runtime';
import { disposeTerminalTransportServer } from './libs/terminal-transport-server';
import { startupMark } from './libs/startup-trace';

// === IPC 模块导入（从 ipc-handlers.ts 拆分） ===
import { register as registerTerminal } from './ipc/terminal'
import { register as registerMemory } from './ipc/memory'
import { register as registerFont } from './ipc/font'
import { register as registerSkillMarket } from './ipc/skill-market'
import {
  applyStash,
  checkoutBranch,
  createBranch,
  createWorktree,
  dropStash,
  getChangeStatsSince,
  getCurrentBranch,
  getGitTopLevel,
  getUncommittedChangeStats,
  getUntrackedPatch,
  getWorkingTreeStatus,
  assertGitRepo,
  commitStagedChanges,
  getShortStatus,
  listBranches as listGitBranches,
  removeWorktree,
  resolveBranchBase,
  scanWorkingTree,
  stageAllChanges,
  stashWorkingTree,
  type GitStatusRecord,
} from './libs/git-service';

const MAX_FILE_PREVIEW_BYTES = 5 * 1024 * 1024; // 5MB

/** Read at most maxBytes of a file, however large it is on disk. */
async function readFileUpTo(filePath: string, maxBytes: number): Promise<Buffer> {
  const handle = await fsPromises.open(filePath, 'r');
  try {
    // Read in chunks so small files don't pay for a maxBytes allocation.
    const chunks: Buffer[] = [];
    let length = 0;
    while (length < maxBytes) {
      const chunk = Buffer.allocUnsafe(Math.min(256 * 1024, maxBytes - length));
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, length);
      if (bytesRead === 0) break;
      chunks.push(chunk.subarray(0, bytesRead));
      length += bytesRead;
    }
    return Buffer.concat(chunks, length);
  } finally {
    await handle.close();
  }
}
const MAX_STREAMING_PDF_PREVIEW_BYTES = 200 * 1024 * 1024; // 200MB
const DIRECT_EDIT_BOOTSTRAP_MAX_TRANSCRIPT_CHARS = 20_000;

const MAX_SKIN_IMAGE_BYTES = 24 * 1024 * 1024; // 24MB
const SKIN_IMAGE_MIME_BY_EXTENSION: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
};

function getSkinsDir(): string {
  return join(app.getPath('userData'), 'skins');
}

function normalizeWorkspaceChannelId(value?: string | null): string {
  const trimmed = value?.trim();
  return trimmed || DEFAULT_WORKSPACE_CHANNEL_ID;
}

function normalizeSessionScope(value?: string | null): SessionInfo['scope'] {
  return value === 'dm' ? 'dm' : 'project';
}

function normalizeSessionTeamMode(value?: string | null): SessionTeamMode {
  return value === 'solo' || value === 'team' || value === 'manual'
    ? value
    : 'channel_default';
}

function getDirectMessageRuntimeCwd(): string {
  const runtimeCwd = join(app.getPath('userData'), 'direct-message-runtime');
  if (!existsSync(runtimeCwd)) {
    mkdirSync(runtimeCwd, { recursive: true });
  }
  return runtimeCwd;
}

const MARKDOWN_IMAGE_MIME_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

const LOCAL_PREVIEW_MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.pdf': 'application/pdf',
};

const PROJECT_TREE_DELETE_SETTLE_TIMEOUT_MS = 2500;
const PROJECT_TREE_DELETE_SETTLE_INTERVAL_MS = 50;

function isMissingPathError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

function wait(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

async function waitForPathToDisappear(filePath: string): Promise<boolean> {
  const deadline = Date.now() + PROJECT_TREE_DELETE_SETTLE_TIMEOUT_MS;
  while (Date.now() <= deadline) {
    try {
      await fsPromises.lstat(filePath);
    } catch (error) {
      if (isMissingPathError(error)) return true;
      throw error;
    }

    if (Date.now() >= deadline) break;
    await wait(PROJECT_TREE_DELETE_SETTLE_INTERVAL_MS);
  }
  return false;
}

const projectFileWatchers = new Map<
  string,
  { watcher: FSWatcher; timer?: NodeJS.Timeout; cwd: string; filePath: string; base: string }
>();

function projectFileWatchKey(cwd: string, filePath: string): string {
  return `${resolve(cwd || '.')}\u0000${resolve(cwd || '.', filePath || '')}`;
}

function closeProjectFileWatcher(key: string): void {
  const entry = projectFileWatchers.get(key);
  if (!entry) return;
  if (entry.timer) {
    clearTimeout(entry.timer);
  }
  try {
    entry.watcher.close();
  } catch {
    // watcher may already be closed
  }
  projectFileWatchers.delete(key);
}

async function writeTextFileAtomic(filePath: string, content: string, mode: number): Promise<void> {
  const tempPath = join(
    dirname(filePath),
    `.${basename(filePath)}.${process.pid}.${Date.now()}.${Math.random()
      .toString(36)
      .slice(2)}.tmp`
  );

  try {
    await fsPromises.writeFile(tempPath, content, { encoding: 'utf8', mode });
    await fsPromises.rename(tempPath, filePath);
  } catch (error) {
    try {
      await fsPromises.unlink(tempPath);
    } catch {
      // ignore cleanup failures
    }
    throw error;
  }
}

async function isReadableDirectory(path: string): Promise<boolean> {
  try {
    const stat = await fsPromises.stat(path);
    return stat.isDirectory();
  } catch {
    return false;
  }
}

const localPreviewServers = new Map<string, {
  server: HttpServer;
  port: number;
  token: string;
}>();
function normalizeShellPath(filePath: string): string {
  const trimmed = filePath.trim();
  if (!trimmed) {
    return trimmed;
  }

  if (trimmed === '~') {
    return app.getPath('home');
  }

  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return join(app.getPath('home'), trimmed.slice(2));
  }

  return trimmed;
}

function normalizeCodexPermissionMode(
  value?: string | null
): import('../shared/types').CodexPermissionMode {
  if (value === 'fullAccess' || value === 'fullAuto') return 'fullAccess';
  // 'auto' is a real protocol mode (approvalsReviewer: auto_review) — this
  // normalizer used to silently downgrade it to defaultPermissions (P0-2).
  if (value === 'auto' || value === 'autoReview') return 'auto';
  return 'defaultPermissions';
}

function normalizeCodexExecutionMode(
  value?: string | null
): import('../shared/types').CodexExecutionMode {
  return value === 'plan' ? 'plan' : 'execute';
}

// Thin shim over the shared open-vocabulary normalizer: every call site in
// this file expects `undefined` (not `null`) for "no effort" — the DB persist
// path applies its own `|| null` — so the shim only adapts the empty case.
const normalizeCodexReasoningEffort = (
  value?: string | null
): import('../shared/types').CodexReasoningEffort | undefined =>
  normalizeCodexReasoningEffortShared(value) ?? undefined;

function normalizeOpenCodePermissionMode(
  value?: string | null
): import('../shared/types').OpenCodePermissionMode {
  if (value === 'plan') {
    return 'plan';
  }

  return value === 'fullAccess' || value === 'fullAuto'
    ? 'fullAccess'
    : 'defaultPermissions';
}

function normalizeKimiPermissionMode(
  value?: string | null
): import('../shared/types').KimiPermissionMode {
  return value === 'plan' || value === 'auto' || value === 'yolo' ? value : 'default';
}

function normalizeQoderPermissionMode(
  value?: string | null
): import('../shared/types').QoderPermissionMode | undefined {
  return value === 'default' ||
    value === 'acceptEdits' ||
    value === 'bypassPermissions' ||
    value === 'yolo' ||
    value === 'plan' ||
    value === 'dontAsk' ||
    value === 'auto'
    ? value
    : undefined;
}

function normalizeBubblePermissionMode(
  value?: string | null
): import('../shared/types').BubblePermissionMode | undefined {
  return value === 'default' || value === 'plan' || value === 'bypassPermissions'
    ? value
    : undefined;
}

function normalizeBubblePlanExitMode(value?: string | null): 'default' | 'bypassPermissions' | undefined {
  return value === 'default' || value === 'bypassPermissions' ? value : undefined;
}

// Bubble thinking levels are the SDK's fixed THINKING_LEVELS union
// (off/minimal/low/medium/high/xhigh/max/ultra); per-model validity against
// the catalog's reasoningLevels is the composer's job.
const BUBBLE_THINKING_LEVELS = [
  'off',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultra',
] as const;

function normalizeBubbleThinkingLevel(value?: string | null): string | undefined {
  const trimmed = value?.trim().toLowerCase();
  return trimmed && (BUBBLE_THINKING_LEVELS as readonly string[]).includes(trimmed)
    ? trimmed
    : undefined;
}

// Qoder model catalog disk cache: the live catalog only exists after a
// session boots (lazy CLI init), so the last refresh is persisted and served
// until the first session of a launch lands a fresh one.
function qoderModelCatalogCachePath(): string {
  return join(app.getPath('userData'), 'qoder-model-catalog.json');
}

function getQoderModelConfig(): import('../shared/types').QoderModelConfig {
  // Live catalog lives in the adapter (populated from initializationResult()
  // at session start); fall back to the disk cache from the last refresh so
  // the picker has the full list before any session boots this launch.
  ensureProviderService();
  const adapter = getProviderService().getAdapter('qoder') as
    | {
        getModelCatalog?: () => import('../shared/types').QoderModelConfig | null;
        warmCatalogDetached?: () => Promise<void>;
      }
    | undefined;
  const catalog = adapter?.getModelCatalog?.() ?? readQoderModelCatalogCache();
  if (!catalog && findMachineQoderCli()) {
    // Fresh install, no session yet: kick a single background probe (the
    // adapter single-flights it, once per launch) instead of blocking this
    // invoke for a ~7s CLI spawn. The probe lands through the same
    // model_catalog_updated event as session starts, which persists the
    // disk cache and broadcasts qoder.modelConfigUpdated to the picker.
    // The machine-CLI gate keeps qoder-less machines spawn-free.
    void adapter?.warmCatalogDetached?.();
  }
  return catalog ?? { defaultModel: null, options: [], models: [] };
}

/** A provider's model config, read the way its composer picker reads it. */
async function workflowModelCatalog(provider: string): Promise<unknown> {
  switch (provider) {
    case 'claude': return getClaudeModelConfigWithCatalog();
    case 'codex': return getCodexModelConfig();
    case 'opencode': return getOpencodeModelConfig();
    case 'kimi': return getKimiModelConfig();
    case 'grok': return getGrokModelConfig();
    case 'deepseek': return getDeepseekModelConfig();
    case 'devin': return getDevinModelConfig();
    case 'mimo': return getMimoModelConfig();
    case 'minimax': return getMinimaxModelConfig();
    case 'antigravity': return getAntigravityModelConfig();
    case 'pi': return getPiModelConfig();
    case 'bubble': return getBubbleModelConfig();
    case 'qoder': return getQoderModelConfig();
    default: return null;
  }
}

/** Effort levels one model offers, from the same source as its composer picker; null when unknown. */
async function workflowEffortLevels(provider: string, model: string | null): Promise<string[] | null> {
  switch (provider) {
    case 'claude': return [...CLAUDE_REASONING_EFFORT_OPTIONS];
    case 'devin':
    case 'minimax':
    case 'antigravity': {
      const read =
        provider === 'devin'
          ? await getDevinThoughtLevels(model)
          : provider === 'minimax'
            ? await getMinimaxThinkingEfforts(model)
            : await getAntigravityThoughtLevels(model);
      return read.failed ? null : read.levels.map((level) => level.id);
    }
    default: return catalogEffortLevels(provider, await workflowModelCatalog(provider), model);
  }
}

function readQoderModelCatalogCache(): import('../shared/types').QoderModelConfig | null {
  try {
    const raw = readFileSync(qoderModelCatalogCachePath(), 'utf8');
    const parsed = JSON.parse(raw) as import('../shared/types').QoderModelConfig;
    if (!parsed || !Array.isArray(parsed.models) || parsed.models.length === 0) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeQoderModelCatalogCache(config: import('../shared/types').QoderModelConfig): void {
  try {
    mkdirSync(app.getPath('userData'), { recursive: true });
    writeFileSync(qoderModelCatalogCachePath(), JSON.stringify(config, null, 2), 'utf8');
  } catch (error) {
    console.warn('[Qoder] failed to persist model catalog cache:', error);
  }
}

/**
 * Effort tiers are an OPEN per-model set validated server-side — pass any
 * non-empty tier through. Unset means "server's per-model default".
 */
function normalizeKimiThinking(
  value?: string | null
): import('../shared/types').KimiThinking | undefined {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return trimmed ? trimmed : undefined;
}

function normalizeGrokPermissionMode(
  value?: string | null
): import('../shared/types').GrokPermissionMode | undefined {
  return value === 'plan' || value === 'auto' || value === 'yolo' || value === 'default'
    ? value
    : undefined;
}

function normalizeDeepseekPermissionMode(
  value?: string | null
): import('../shared/types').DeepseekPermissionMode | undefined {
  return value === 'workspace-write' || value === 'danger-full-access' ? value : undefined;
}

function normalizeDeepseekReasoningEffort(
  value?: string | null
): import('../shared/types').DeepseekReasoningEffort | undefined {
  return value === 'off' || value === 'low' || value === 'high' || value === 'max' ? value : undefined;
}

function normalizeGrokReasoningEffort(
  value?: string | null
): import('../shared/types').GrokReasoningEffort | undefined {
  switch ((value || '').trim().toLowerCase()) {
    case 'none':
    case 'minimal':
    case 'low':
    case 'medium':
    case 'high':
    case 'xhigh':
      return value!.trim().toLowerCase() as import('../shared/types').GrokReasoningEffort;
    default:
      return undefined;
  }
}

function normalizeClaudeAccessMode(
  value?: string | null
): import('../shared/types').ClaudeAccessMode {
  switch ((value || '').trim()) {
    case 'fullAccess':
    case 'bypassPermissions':
      return 'bypassPermissions';
    case 'acceptEdits':
    case 'plan':
    case 'dontAsk':
    case 'auto':
      return value as import('../shared/types').ClaudeAccessMode;
    default:
      return 'default';
  }
}

function normalizeClaudeExecutionMode(
  value?: string | null,
  accessMode?: string | null
): import('../shared/types').ClaudeExecutionMode {
  if (normalizeClaudeAccessMode(accessMode) === 'plan') {
    return 'plan';
  }
  return value === 'plan' ? 'plan' : 'execute';
}

function normalizeClaudeReasoningEffort(
  value?: string | null
): import('../shared/types').ClaudeReasoningEffort {
  switch ((value || '').trim().toLowerCase()) {
    case 'low':
    case 'medium':
    case 'high':
    case 'xhigh':
    case 'max':
      return value!.trim().toLowerCase() as import('../shared/types').ClaudeReasoningEffort;
    default:
      return 'high';
  }
}

type ProjectFilePreview =
  | {
      kind: 'text' | 'markdown' | 'html';
      path: string;
      name: string;
      ext: string;
      size: number;
      mtimeMs: number;
      text: string;
      editable: boolean;
    }
  | {
      kind: 'image';
      path: string;
      name: string;
      ext: string;
      size: number;
      dataUrl: string;
    }
  | {
      kind: 'video';
      path: string;
      name: string;
      ext: string;
      size: number;
      previewUrl: string;
    }
  | {
      kind: 'pdf';
      path: string;
      name: string;
      ext: string;
      size: number;
      previewUrl?: string;
      dataBase64?: string;
      dataUrl?: string;
    }
  | {
      kind: 'pptx';
      path: string;
      name: string;
      ext: string;
      size: number;
      dataBase64: string;
    }
  | {
      kind: 'csv';
      path: string;
      name: string;
      ext: string;
      size: number;
      mtimeMs: number;
      text: string;
    }
  | {
      kind: 'xlsx';
      path: string;
      name: string;
      ext: string;
      size: number;
      dataBase64: string;
    }
  | {
      kind: 'binary' | 'unsupported';
      path: string;
      name: string;
      ext: string;
      size: number;
    }
  | {
      kind: 'too_large';
      path: string;
      name: string;
      ext: string;
      size: number;
      maxBytes: number;
    }
  | {
      kind: 'error';
      path: string;
      name: string;
      ext: string;
      message: string;
    };

function isPathWithinRoot(rootPath: string, filePath: string): boolean {
  const root = resolve(rootPath);
  const target = resolve(filePath);
  const rel = relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

async function validateProjectFilePath(
  cwd: string,
  filePath: string
): Promise<{ ok: true; rootReal: string; targetReal: string } | { ok: false; message: string }> {
  if (!cwd || !filePath) {
    return { ok: false, message: 'Missing cwd or file path' };
  }

  if (!isPathWithinRoot(cwd, filePath)) {
    return { ok: false, message: 'File is outside the selected project folder' };
  }

  try {
    const [rootReal, targetReal] = await Promise.all([
      fsPromises.realpath(cwd),
      fsPromises.realpath(filePath),
    ]);
    if (!isPathWithinRoot(rootReal, targetReal)) {
      return { ok: false, message: 'File is outside the selected project folder' };
    }
    return { ok: true, rootReal, targetReal };
  } catch (error) {
    // realpath fails if file is missing; still keep the basic path containment check above.
    return { ok: true, rootReal: resolve(cwd), targetReal: resolve(filePath) };
  }
}

function validateProjectEntryName(name: string): { ok: true; name: string } | { ok: false; message: string } {
  const trimmed = name.trim();
  if (!trimmed) {
    return { ok: false, message: 'Name is required.' };
  }
  if (trimmed === '.' || trimmed === '..') {
    return { ok: false, message: 'Name cannot be "." or "..".' };
  }
  if (trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('\0') || basename(trimmed) !== trimmed) {
    return { ok: false, message: 'Name cannot contain path separators.' };
  }
  return { ok: true, name: trimmed };
}

async function createProjectEntry(
  cwd: string,
  parentPath: string,
  name: string,
  kind: 'file' | 'folder'
): Promise<{ ok: true; path: string; tree: NonNullable<Awaited<ReturnType<typeof readProjectTree>>> } | { ok: false; message: string }> {
  if (!cwd) {
    return { ok: false, message: 'Missing project folder.' };
  }

  const nameValidation = validateProjectEntryName(name);
  if (!nameValidation.ok) {
    return nameValidation;
  }

  const projectRoot = resolve(cwd);
  const parentResolved = resolve(projectRoot, parentPath || projectRoot);
  if (!isPathWithinRoot(projectRoot, parentResolved)) {
    return { ok: false, message: 'Parent folder is outside the selected project folder.' };
  }

  let rootReal: string;
  let parentReal: string;
  try {
    [rootReal, parentReal] = await Promise.all([
      fsPromises.realpath(projectRoot),
      fsPromises.realpath(parentResolved),
    ]);
  } catch {
    return { ok: false, message: 'Parent folder was not found.' };
  }

  if (!isPathWithinRoot(rootReal, parentReal)) {
    return { ok: false, message: 'Parent folder is outside the selected project folder.' };
  }

  let parentStat;
  try {
    parentStat = await fsPromises.stat(parentResolved);
  } catch {
    return { ok: false, message: 'Parent folder was not found.' };
  }
  if (!parentStat.isDirectory()) {
    return { ok: false, message: 'Parent path is not a folder.' };
  }

  const targetPath = resolve(parentResolved, nameValidation.name);
  if (!isPathWithinRoot(projectRoot, targetPath)) {
    return { ok: false, message: 'Target path is outside the selected project folder.' };
  }

  try {
    await fsPromises.lstat(targetPath);
    return { ok: false, message: 'A file or folder with that name already exists.' };
  } catch {
    // Missing is the expected state before creating a new entry.
  }

  try {
    if (kind === 'folder') {
      await fsPromises.mkdir(targetPath);
    } else {
      const handle = await fsPromises.open(targetPath, 'wx');
      await handle.close();
    }
    const tree = await readProjectTree(projectRoot);
    if (!tree) {
      return { ok: false, message: 'Project folder was not found.' };
    }
    return { ok: true, path: targetPath, tree };
  } catch (error) {
    return {
      ok: false,
      message: `Failed to create ${kind === 'folder' ? 'folder' : 'file'}: ${String(error)}`,
    };
  }
}

async function moveProjectEntry(
  cwd: string,
  sourcePath: string,
  targetParentPath: string
): Promise<{ ok: true; path: string; tree: NonNullable<Awaited<ReturnType<typeof readProjectTree>>> } | { ok: false; message: string }> {
  if (!cwd || !sourcePath || !targetParentPath) {
    return { ok: false, message: 'Missing project folder or file path.' };
  }

  const projectRoot = resolve(cwd);
  const sourceResolved = resolve(projectRoot, sourcePath);
  const targetParentResolved = resolve(projectRoot, targetParentPath);

  if (!isPathWithinRoot(projectRoot, sourceResolved) || sourceResolved === projectRoot) {
    return { ok: false, message: 'Source is outside the selected project folder.' };
  }
  if (!isPathWithinRoot(projectRoot, targetParentResolved)) {
    return { ok: false, message: 'Target folder is outside the selected project folder.' };
  }

  let rootReal: string;
  let sourceReal: string;
  let targetParentReal: string;
  try {
    [rootReal, sourceReal, targetParentReal] = await Promise.all([
      fsPromises.realpath(projectRoot),
      fsPromises.realpath(sourceResolved),
      fsPromises.realpath(targetParentResolved),
    ]);
  } catch {
    return { ok: false, message: 'Source file or target folder was not found.' };
  }

  if (!isPathWithinRoot(rootReal, sourceReal) || sourceReal === rootReal) {
    return { ok: false, message: 'Source is outside the selected project folder.' };
  }
  if (!isPathWithinRoot(rootReal, targetParentReal)) {
    return { ok: false, message: 'Target folder is outside the selected project folder.' };
  }

  let sourceStat;
  let targetParentStat;
  try {
    [sourceStat, targetParentStat] = await Promise.all([
      fsPromises.lstat(sourceResolved),
      fsPromises.stat(targetParentReal),
    ]);
  } catch {
    return { ok: false, message: 'Source file or target folder was not found.' };
  }

  if (!targetParentStat.isDirectory()) {
    return { ok: false, message: 'Target path is not a folder.' };
  }

  if (sourceStat.isDirectory() && isPathWithinRoot(sourceReal, targetParentReal)) {
    return { ok: false, message: 'Cannot move a folder into itself.' };
  }

  if (resolve(dirname(sourceResolved)) === resolve(targetParentReal)) {
    return { ok: false, message: 'File is already in that folder.' };
  }

  const targetPath = resolve(targetParentReal, basename(sourceResolved));
  if (!isPathWithinRoot(rootReal, targetPath)) {
    return { ok: false, message: 'Target path is outside the selected project folder.' };
  }

  try {
    await fsPromises.lstat(targetPath);
    return { ok: false, message: 'A file or folder with that name already exists in the target folder.' };
  } catch {
    // Missing is the expected state before moving an entry.
  }

  try {
    try {
      await fsPromises.rename(sourceResolved, targetPath);
    } catch (renameError) {
      const code = (renameError as NodeJS.ErrnoException)?.code;
      if (code !== 'EXDEV') throw renameError;
      // Cross-device move: copy then remove. cp handles both files and directories recursively.
      await fsPromises.cp(sourceResolved, targetPath, {
        recursive: true,
        errorOnExist: true,
        force: false,
      });
      try {
        await fsPromises.rm(sourceResolved, { recursive: true, force: false });
      } catch (cleanupError) {
        // The copy succeeded; surface the cleanup failure so the user knows the source still exists.
        return {
          ok: false,
          message: `Copied to target but failed to remove source: ${String(cleanupError)}`,
        };
      }
    }
    const tree = await readProjectTree(projectRoot);
    if (!tree) {
      return { ok: false, message: 'Project folder was not found.' };
    }
    return { ok: true, path: targetPath, tree };
  } catch (error) {
    return { ok: false, message: `Failed to move file: ${String(error)}` };
  }
}

async function deleteProjectEntry(
  cwd: string,
  targetPath: string
): Promise<{ ok: true; tree: NonNullable<Awaited<ReturnType<typeof readProjectTree>>> } | { ok: false; message: string }> {
  if (!cwd || !targetPath) {
    return { ok: false, message: 'Missing project folder or file path.' };
  }

  const projectRoot = resolve(cwd);
  const targetResolved = resolve(projectRoot, targetPath);

  if (!isPathWithinRoot(projectRoot, targetResolved) || targetResolved === projectRoot) {
    return { ok: false, message: 'Target is outside the selected project folder.' };
  }

  let rootReal: string;
  let targetReal: string;
  try {
    [rootReal, targetReal] = await Promise.all([
      fsPromises.realpath(projectRoot),
      fsPromises.realpath(targetResolved),
    ]);
  } catch {
    return { ok: false, message: 'File or folder was not found.' };
  }

  if (!isPathWithinRoot(rootReal, targetReal) || targetReal === rootReal) {
    return { ok: false, message: 'Target is outside the selected project folder.' };
  }

  invalidateProjectTree(projectRoot);
  try {
    // Move to OS trash for safety/recoverability. shell.trashItem works for files and folders.
    await shell.trashItem(targetResolved);
    const removed = await waitForPathToDisappear(targetResolved);
    if (!removed) {
      return { ok: false, message: 'File still exists after moving to Trash.' };
    }
  } catch (error) {
    return { ok: false, message: `Failed to delete: ${String(error)}` };
  } finally {
    invalidateProjectTree(projectRoot);
  }

  const tree = await readProjectTree(projectRoot);
  if (!tree) {
    return { ok: false, message: 'Project folder was not found.' };
  }
  return { ok: true, tree };
}

function decodeMarkdownAssetPath(assetPath: string): string {
  try {
    return decodeURI(assetPath);
  } catch {
    return assetPath;
  }
}

function getMarkdownImageExtension(fileName: string, mimeType?: string): string | null {
  const ext = extname(fileName || '').toLowerCase();
  if (MARKDOWN_IMAGE_MIME_TYPES[ext]) return ext;

  switch ((mimeType || '').toLowerCase()) {
    case 'image/png':
      return '.png';
    case 'image/jpeg':
      return '.jpg';
    case 'image/gif':
      return '.gif';
    case 'image/webp':
      return '.webp';
    case 'image/svg+xml':
      return '.svg';
    default:
      return null;
  }
}

function toIpcBuffer(data: unknown): Buffer | null {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof Uint8Array) return Buffer.from(data);
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (Array.isArray(data)) return Buffer.from(data);
  return null;
}

async function createMarkdownImageAsset(
  cwd: string,
  markdownFilePath: string,
  sourceFileName: string,
  mimeType: string | undefined,
  data: unknown
): Promise<{ ok: true; relativePath: string; name: string } | { ok: false; message: string }> {
  if (!cwd || !markdownFilePath) {
    return { ok: false, message: 'Missing project or Markdown file path.' };
  }

  const buffer = toIpcBuffer(data);
  if (!buffer || buffer.length === 0) {
    return { ok: false, message: 'Missing image data.' };
  }
  if (buffer.length > MAX_ATTACHMENT_BYTES) {
    return { ok: false, message: 'Selected image is too large.' };
  }

  const ext = getMarkdownImageExtension(sourceFileName, mimeType);
  if (!ext) {
    return { ok: false, message: 'Only image files can be inserted.' };
  }

  return writeMarkdownAsset(cwd, markdownFilePath, sourceFileName, ext, 'image', (target) =>
    fsPromises.writeFile(target, buffer)
  );
}

/**
 * Writes a pasted or dropped file into the Markdown file's `<name>.assets/`
 * folder under a safe, unused name and returns its path relative to the file.
 */
async function writeMarkdownAsset(
  cwd: string,
  markdownFilePath: string,
  sourceFileName: string,
  ext: string,
  kind: 'image' | 'video',
  write: (targetPath: string) => Promise<void>
): Promise<{ ok: true; relativePath: string; name: string } | { ok: false; message: string }> {
  const label = kind === 'image' ? 'Image' : 'Video';
  const resolvedMarkdown = resolve(cwd || '.', markdownFilePath || '');
  const markdownValidation = await validateProjectFilePath(cwd, resolvedMarkdown);
  if (!markdownValidation.ok) {
    return { ok: false, message: markdownValidation.message };
  }

  const markdownDir = resolve(markdownValidation.targetReal, '..');
  const markdownBase = basename(markdownValidation.targetReal).replace(/\.(md|markdown)$/i, '') || 'document';
  const assetDir = resolve(markdownDir, `${markdownBase}.assets`);
  if (!isPathWithinRoot(cwd, assetDir)) {
    return { ok: false, message: `${label} asset directory is outside the project.` };
  }

  const safeBaseName = basename(sourceFileName || kind, ext)
    .replace(/[^\w.-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 72) || kind;

  let fileName = `${safeBaseName}${ext}`;
  let targetPath = resolve(assetDir, fileName);
  let suffix = 2;
  while (existsSync(targetPath)) {
    fileName = `${safeBaseName}-${suffix}${ext}`;
    targetPath = resolve(assetDir, fileName);
    suffix += 1;
  }

  if (!isPathWithinRoot(cwd, targetPath)) {
    return { ok: false, message: `${label} asset target is outside the project.` };
  }

  try {
    await fsPromises.mkdir(assetDir, { recursive: true });
    await write(targetPath);
  } catch (error) {
    return { ok: false, message: `Failed to write ${kind}: ${String(error)}` };
  }

  const relativePath = relative(markdownDir, targetPath).replace(/\\/g, '/');
  return { ok: true, relativePath, name: fileName };
}

const MARKDOWN_VIDEO_MIME_EXTENSIONS: Record<string, string> = {
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
};

/**
 * A pasted or dropped video. A file from disk (Finder, screen recorders) is
 * copied by path, so a large video never crosses IPC; raw clipboard video
 * data is written from bytes within the attachment size limit.
 */
async function createMarkdownVideoAsset(
  cwd: string,
  markdownFilePath: string,
  sourceFileName: string,
  mimeType: string | undefined,
  sourcePath: string | undefined,
  data: unknown
): Promise<{ ok: true; relativePath: string; name: string } | { ok: false; message: string }> {
  if (!cwd || !markdownFilePath) {
    return { ok: false, message: 'Missing project or Markdown file path.' };
  }
  const nameExt = extname(sourceFileName || sourcePath || '').toLowerCase();
  const ext = ['.mp4', '.webm', '.mov'].includes(nameExt)
    ? nameExt
    : MARKDOWN_VIDEO_MIME_EXTENSIONS[(mimeType || '').toLowerCase()];
  if (!ext) {
    return { ok: false, message: 'Only MP4, WebM and MOV videos can be inserted.' };
  }
  if (sourcePath) {
    try {
      if (!(await fsPromises.stat(sourcePath)).isFile()) return { ok: false, message: 'The video is not a file.' };
    } catch {
      return { ok: false, message: 'The video file could not be found.' };
    }
    return writeMarkdownAsset(cwd, markdownFilePath, sourceFileName || basename(sourcePath), ext, 'video', (target) =>
      fsPromises.copyFile(sourcePath, target)
    );
  }
  const buffer = toIpcBuffer(data);
  if (!buffer || buffer.length === 0) {
    return { ok: false, message: 'Missing video data.' };
  }
  if (buffer.length > MAX_ATTACHMENT_BYTES) {
    return { ok: false, message: 'This video is too large to paste as data; drop or paste the video file instead.' };
  }
  return writeMarkdownAsset(cwd, markdownFilePath, sourceFileName, ext, 'video', (target) =>
    fsPromises.writeFile(target, buffer)
  );
}

async function readMarkdownImageAsset(
  cwd: string,
  markdownFilePath: string,
  imageSrc: string
): Promise<{ ok: true; dataUrl: string } | { ok: false; message: string }> {
  const resolved = await resolveMarkdownImageAssetFile(cwd, markdownFilePath, imageSrc);
  if (!resolved.ok) return resolved;

  try {
    const buffer = await fsPromises.readFile(resolved.targetReal);
    return {
      ok: true,
      dataUrl: `data:${resolved.mimeType};base64,${buffer.toString('base64')}`,
    };
  } catch (error) {
    return { ok: false, message: `Failed to read image: ${String(error)}` };
  }
}

async function resolveMarkdownImageAssetFile(
  cwd: string,
  markdownFilePath: string,
  imageSrc: string
): Promise<{
  ok: true;
  rootReal: string;
  targetReal: string;
  mimeType: string;
  size: number;
  mtimeMs: number;
} | { ok: false; message: string }> {
  const trimmedSrc = imageSrc.trim();
  if (!cwd || !markdownFilePath || !trimmedSrc) {
    return { ok: false, message: 'Missing project, Markdown file, or image path.' };
  }

  if (/^(https?:|data:|blob:|mailto:)/i.test(trimmedSrc)) {
    return { ok: false, message: 'Remote or inline images do not need local resolution.' };
  }

  const markdownResolved = resolve(cwd || '.', markdownFilePath || '');
  const markdownValidation = await validateProjectFilePath(cwd, markdownResolved);
  if (!markdownValidation.ok) {
    return { ok: false, message: markdownValidation.message };
  }

  let imagePaths: string[];
  if (/^file:/i.test(trimmedSrc)) {
    try {
      imagePaths = [fileURLToPath(trimmedSrc)];
    } catch {
      return { ok: false, message: 'Invalid file URL for image.' };
    }
  } else {
    const normalizedSrc = decodeMarkdownAssetPath(trimmedSrc).replace(/\\/g, '/');
    imagePaths = isAbsolute(normalizedSrc)
      ? siteRootPathCandidates(cwd, normalizedSrc)
      : [resolve(dirname(markdownValidation.targetReal), normalizedSrc)];
  }

  // Take the first in-project candidate that exists; otherwise report on the first in-project one.
  let imageValidation: Awaited<ReturnType<typeof validateProjectFilePath>> | undefined;
  for (const candidate of imagePaths) {
    const validation = await validateProjectFilePath(cwd, candidate);
    if (validation.ok && existsSync(validation.targetReal)) {
      imageValidation = validation;
      break;
    }
    if (!imageValidation || (!imageValidation.ok && validation.ok)) imageValidation = validation;
  }
  // A bare name that is not next to the note may live elsewhere in the vault.
  const bareName = !/^file:/i.test(trimmedSrc) && !/[\\/]/.test(decodeMarkdownAssetPath(trimmedSrc));
  if (bareName && !(imageValidation?.ok && existsSync(imageValidation.targetReal))) {
    const found = await findProjectFileByName(cwd, decodeMarkdownAssetPath(trimmedSrc));
    if (found) imageValidation = await validateProjectFilePath(cwd, found);
  }
  if (!imageValidation?.ok) {
    return { ok: false, message: imageValidation?.message ?? 'Missing image path.' };
  }

  const ext = extname(imageValidation.targetReal).toLowerCase();
  const mimeType = MARKDOWN_IMAGE_MIME_TYPES[ext];
  if (!mimeType) {
    return { ok: false, message: 'Only image files can be rendered in Markdown.' };
  }

  let stat;
  try {
    stat = await fsPromises.stat(imageValidation.targetReal);
  } catch {
    return { ok: false, message: 'Image file was not found.' };
  }
  if (!stat.isFile()) {
    return { ok: false, message: 'Image path is not a file.' };
  }
  if (stat.size > MAX_ATTACHMENT_BYTES) {
    return { ok: false, message: 'Image is too large to preview inline.' };
  }

  return {
    ok: true,
    rootReal: imageValidation.rootReal,
    targetReal: imageValidation.targetReal,
    mimeType,
    size: stat.size,
    mtimeMs: stat.mtimeMs,
  };
}

async function resolveMarkdownImageAssetUrl(
  cwd: string,
  markdownFilePath: string,
  imageSrc: string
): Promise<{ ok: true; url: string; size: number; mtimeMs: number } | { ok: false; message: string }> {
  const resolved = await resolveMarkdownImageAssetFile(cwd, markdownFilePath, imageSrc);
  if (!resolved.ok) return resolved;

  try {
    const preview = await getLocalPreviewUrl(resolved.rootReal, resolved.targetReal);
    if (!preview.ok) return preview;
    const version = `${Math.round(resolved.mtimeMs)}-${resolved.size}`;
    const url = new URL(preview.url);
    url.searchParams.set('aegis-cache', 'markdown-image');
    url.searchParams.set('v', version);
    return {
      ok: true,
      url: url.toString(),
      size: resolved.size,
      mtimeMs: resolved.mtimeMs,
    };
  } catch (error) {
    return { ok: false, message: `Failed to create image preview URL: ${String(error)}` };
  }
}

function getLocalPreviewMimeType(filePath: string): string {
  return LOCAL_PREVIEW_MIME_TYPES[extname(filePath).toLowerCase()] || 'application/octet-stream';
}

function toPreviewUrlPath(filePath: string): string {
  const normalized = filePath.replaceAll('\\', '/');
  const segments = normalized.split('/').filter(Boolean).map((segment) => encodeURIComponent(segment));
  return `/${segments.join('/')}`;
}

function sendPreviewResponse(
  res: ServerResponse,
  statusCode: number,
  body: string,
  contentType = 'text/plain; charset=utf-8'
): void {
  res.writeHead(statusCode, {
    'Content-Type': contentType,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

type LocalPreviewCacheMode = 'default' | 'markdown-image';

function parsePreviewByteRange(
  rangeHeader: string | string[] | undefined,
  size: number
): { start: number; end: number } | 'invalid' | null {
  const header = Array.isArray(rangeHeader) ? rangeHeader[0] : rangeHeader;
  if (!header) {
    return null;
  }

  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || (match[1] === '' && match[2] === '') || size <= 0) {
    return 'invalid';
  }

  if (match[1] === '') {
    const suffixLength = Number(match[2]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
      return 'invalid';
    }
    return {
      start: Math.max(size - suffixLength, 0),
      end: size - 1,
    };
  }

  const start = Number(match[1]);
  const requestedEnd = match[2] === '' ? size - 1 : Number(match[2]);
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(requestedEnd) ||
    start < 0 ||
    requestedEnd < start ||
    start >= size
  ) {
    return 'invalid';
  }

  return {
    start,
    end: Math.min(requestedEnd, size - 1),
  };
}

function streamPreviewFile(
  req: IncomingMessage,
  res: ServerResponse,
  filePath: string,
  size: number,
  cacheMode: LocalPreviewCacheMode = 'default'
): void {
  const mimeType = getLocalPreviewMimeType(filePath);
  const range = parsePreviewByteRange(req.headers.range, size);
  const cacheControl = cacheMode === 'markdown-image' && mimeType.startsWith('image/')
    ? 'private, max-age=300'
    : 'no-store';

  if (range === 'invalid') {
    res.writeHead(416, {
      'Content-Range': `bytes */${size}`,
      'Cache-Control': cacheControl,
      'Accept-Ranges': 'bytes',
    });
    res.end();
    return;
  }

  const start = range ? range.start : 0;
  const end = range ? range.end : Math.max(size - 1, 0);
  const contentLength = range ? end - start + 1 : size;
  const headers: Record<string, string> = {
    'Content-Type': mimeType,
    'Content-Length': String(contentLength),
    'Cache-Control': cacheControl,
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
  };

  if (range) {
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }

  res.writeHead(range ? 206 : 200, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }

  if (size === 0) {
    res.end();
    return;
  }

  const stream = createReadStream(filePath, { start, end });
  stream.on('error', (error) => {
    if (!res.headersSent) {
      sendPreviewResponse(res, 500, `Failed to read preview file: ${String(error)}`);
      return;
    }
    res.destroy(error);
  });
  stream.pipe(res);
}

async function resolvePreviewRequestFile(rootReal: string, requestPathname: string): Promise<string | null> {
  const relativePath = requestPathname.replace(/^\/+/, '');
  let targetPath = resolve(rootReal, relativePath || '.');
  if (!isPathWithinRoot(rootReal, targetPath)) {
    return null;
  }

  try {
    targetPath = await fsPromises.realpath(targetPath);
  } catch {
    // keep resolved path for regular files that may not need realpath normalization
  }

  if (!isPathWithinRoot(rootReal, targetPath)) {
    return null;
  }

  let stat;
  try {
    stat = await fsPromises.stat(targetPath);
  } catch {
    return null;
  }

  if (stat.isDirectory()) {
    const indexPath = resolve(targetPath, 'index.html');
    if (!isPathWithinRoot(rootReal, indexPath)) {
      return null;
    }
    try {
      const indexReal = await fsPromises.realpath(indexPath).catch(() => indexPath);
      if (!isPathWithinRoot(rootReal, indexReal)) {
        return null;
      }
      const indexStat = await fsPromises.stat(indexReal);
      return indexStat.isFile() ? indexReal : null;
    } catch {
      return null;
    }
  }

  return stat.isFile() ? targetPath : null;
}

async function handleLocalPreviewRequest(
  rootReal: string,
  token: string,
  req: IncomingMessage,
  res: ServerResponse,
  exactFile = false
): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendPreviewResponse(res, 405, 'Method not allowed');
    return;
  }

  let pathname = '/';
  let cacheMode: LocalPreviewCacheMode = 'default';
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    pathname = decodeURIComponent(url.pathname);
    cacheMode = url.searchParams.get('aegis-cache') === 'markdown-image'
      ? 'markdown-image'
      : 'default';
  } catch {
    sendPreviewResponse(res, 400, 'Invalid request path');
    return;
  }

  const segments = pathname.split('/').filter(Boolean);
  if (segments[0] !== token) {
    sendPreviewResponse(res, 404, 'Not found');
    return;
  }

  // Explicit task attachments may live outside the project (e.g. CleanShot).
  // Their token serves only that file, never its parent directory.
  const filePath = exactFile
    ? (segments.length === 1 ? rootReal : null)
    : await resolvePreviewRequestFile(rootReal, `/${segments.slice(1).join('/')}`);
  if (!filePath) {
    sendPreviewResponse(res, 404, 'Not found');
    return;
  }

  try {
    const stat = await fsPromises.stat(filePath);
    if (!stat.isFile()) {
      sendPreviewResponse(res, 404, 'Not found');
      return;
    }
    streamPreviewFile(req, res, filePath, stat.size, cacheMode);
  } catch (error) {
    sendPreviewResponse(res, 500, `Failed to read preview file: ${String(error)}`);
  }
}

async function ensureLocalPreviewServer(rootReal: string, exactFile = false): Promise<{ port: number; token: string }> {
  const serverKey = exactFile ? `attachment:${rootReal}` : rootReal;
  const existing = localPreviewServers.get(serverKey);
  if (existing) {
    return { port: existing.port, token: existing.token };
  }

  const token = uuidv4();
  const server = createServer((req, res) => {
    void handleLocalPreviewRequest(rootReal, token, req, res, exactFile);
  });

  const port = await new Promise<number>((resolvePort, reject) => {
    const handleError = (error: Error) => {
      server.removeListener('listening', handleListening);
      reject(error);
    };
    const handleListening = () => {
      server.removeListener('error', handleError);
      const address = server.address() as AddressInfo | null;
      if (!address || typeof address.port !== 'number') {
        reject(new Error('Failed to determine preview server port'));
        return;
      }
      resolvePort(address.port);
    };

    server.once('error', handleError);
    server.once('listening', handleListening);
    server.listen(0, '127.0.0.1');
  });

  server.unref();
  server.once('close', () => {
    localPreviewServers.delete(serverKey);
  });
  localPreviewServers.set(serverKey, { server, port, token });
  return { port, token };
}

async function getLocalPreviewUrl(
  rootReal: string,
  targetReal: string
): Promise<{ ok: true; url: string } | { ok: false; message: string }> {
  const { port, token } = await ensureLocalPreviewServer(rootReal);
  const relativePath = relative(rootReal, targetReal);
  return {
    ok: true,
    url: `http://127.0.0.1:${port}/${token}${toPreviewUrlPath(relativePath)}`,
  };
}

function getAttachmentSpec(filePath: string): { kind: Attachment['kind']; mimeType: string } | null {
  const ext = extname(filePath).toLowerCase();
  const mimeType = ATTACHMENT_MIME_TYPES[ext];
  if (!mimeType) {
    return null;
  }

  const kind: Attachment['kind'] = ext === '.png' || ext === '.jpg' || ext === '.jpeg' ? 'image' : 'file';
  return { kind, mimeType };
}


function normalizeModel(model?: string | null): string | undefined {
  return normalizeClaudeRequestedModel(model);
}

function normalizeBetas(betas?: string[] | null): string[] | undefined {
  if (!Array.isArray(betas)) {
    return undefined;
  }

  const normalized = betas
    .map((beta) => (typeof beta === 'string' ? beta.trim() : ''))
    .filter(Boolean);

  return normalized.length > 0 ? Array.from(new Set(normalized)) : undefined;
}

function parseStoredBetas(raw?: string | null): string[] | undefined {
  if (!raw) {
    return undefined;
  }

  try {
    const parsed = JSON.parse(raw);
    return normalizeBetas(Array.isArray(parsed) ? parsed : undefined);
  } catch {
    return undefined;
  }
}

function parseSlashCommand(prompt: string): { name: string; args: string } | null {
  const trimmed = prompt.trim();
  const match = trimmed.match(/^\/([^\s]+)(?:\s+(.+))?$/);
  if (!match) return null;
  return {
    name: match[1].toLowerCase(),
    args: match[2]?.trim() || '',
  };
}

async function buildRunnerPromptWithMemory(
  _provider: SessionInfo['provider'],
  prompt: string,
  _cwd?: string
): Promise<string> {
  // Memory context and tool guidance are now injected via systemPrompt.append
  // in runner.ts (in-process MCP approach). No longer pollute the user prompt.
  return prompt.trim();
}

const LIVE_WIDGET_VISUAL_PATTERN =
  /(?:\bwidget\b|\bdashboard\b|\bchart\b|\bdiagram\b|\bprototype\b|\banimation\b|\binteractive\b|\blanding page\b|\bweb page\b|\bhero section\b|网页|页面|前端|组件|动画|交互|可视化|图表|仪表盘|原型|落地页)/i;
const LIVE_WIDGET_PREVIEW_INTENT_PATTERN =
  /(?:live preview|inline preview|render (?:it|this|that)? ?(?:in|inside)? ?chat|show (?:it|this|that)? ?(?:in|inside)? ?chat|preview (?:it|this|that)? ?(?:in|inside)? ?chat|display (?:it|this|that)? ?(?:in|inside)? ?chat|direct preview|render it here|show it here|preview it here|直接预览|实时预览|聊天里预览|在聊天里预览|直接展示|聊天里展示|在聊天里展示|直接渲染|实时渲染|聊天内渲染|在聊天中渲染|直接在回复里展示|直接在回复里预览|直接在对话里预览|直接在对话里展示)/i;
const LIVE_WIDGET_FOLLOWUP_PATTERN =
  /(?:continue|iterate|refine|tweak|adjust|improve|polish|update|modify|继续|接着|再改|优化|调整|微调|完善).*(?:widget|preview|component|demo|card|这个预览|这个组件|这个卡片)|(?:widget|preview|component|demo|card|这个预览|这个组件|这个卡片).*(?:continue|iterate|refine|tweak|adjust|improve|polish|update|modify|继续|接着|再改|优化|调整|微调|完善)/i;

// A conversation has a live preview once a message holds a finished block.
// The tag's name alone is not one: a reply that explains the feature, or a
// tool result that read its source, would otherwise count as history.
function streamMessageContainsLiveWidget(message: StreamMessage): boolean {
  if (message.type === 'user_prompt') {
    return hasLiveWidgetBlock(message.prompt);
  }

  if (message.type === 'assistant' || message.type === 'user') {
    return message.message.content.some((block) => block.type === 'text' && hasLiveWidgetBlock(block.text));
  }

  return false;
}

function augmentPromptForLiveWidgetProtocol(
  prompt: string,
  history?: StreamMessage[]
): string {
  if (!prompt.trim()) {
    return prompt;
  }

  if (prompt.includes('<aegis-widget')) {
    return prompt;
  }

  const hasWidgetHistory = history ? history.some((message) => streamMessageContainsLiveWidget(message)) : false;
  const hasExplicitPreviewIntent = LIVE_WIDGET_PREVIEW_INTENT_PATTERN.test(prompt);
  const isVisualRequest = LIVE_WIDGET_VISUAL_PATTERN.test(prompt);
  const isWidgetFollowup = hasWidgetHistory && LIVE_WIDGET_FOLLOWUP_PATTERN.test(prompt);
  const shouldInject =
    (hasExplicitPreviewIntent && isVisualRequest) ||
    (hasExplicitPreviewIntent && hasWidgetHistory) ||
    isWidgetFollowup;

  if (!shouldInject) {
    return prompt;
  }

  return [
    prompt.trim(),
    '',
    'If a live visual preview would help, you may embed exactly one self-contained widget block using this format:',
    '<aegis-widget title="short title">',
    '<!doctype html><html><body>...</body></html>',
    '</aegis-widget>',
    'Rules: keep it self-contained, responsive, inline CSS/JS only, no external network fetches, and keep all explanation outside the widget block.',
  ].join('\n');
}

function formatInteger(value: number): string {
  return new Intl.NumberFormat('en-US').format(value);
}

function formatProviderLabel(provider: SessionInfo['provider']): string {
  if (provider === 'codex') return 'Codex';
  if (provider === 'opencode') return 'OpenCode';
  if (provider === 'kimi') return 'Kimi Code';
  if (provider === 'grok') return 'Grok Build';
  if (provider === 'pi') return 'Pi';
  if (provider === 'qoder') return 'Qoder';
  if (provider === 'bubble') return 'Bubble';
  if (provider === 'deepseek') return 'DeepSeek Harness';
  if (provider === 'devin') return 'Devin';
  if (provider === 'mimo') return 'MiMo Code';
  if (provider === 'minimax') return 'MiniMax Code';
  if (provider === 'antigravity') return 'Antigravity';
  return 'Claude Code';
}

function buildLocalAssistantMessage(text: string): StreamMessage {
  return {
    type: 'assistant',
    uuid: uuidv4(),
    message: {
      content: [{ type: 'text', text }],
    },
  };
}

function shouldPersistProviderMessage(message: StreamMessage): boolean {
  if (message.type === 'stream_event' || message.type === 'widget_draft' || message.type === 'design_draft') {
    return false;
  }
  // Turn-scope marker for the renderer's active plan card; meaningless in a
  // rebuilt transcript.
  if (message.type === 'turn_started') {
    return false;
  }
  // Live state for the composer (context window, background tasks); the
  // next report replaces it.
  if (message.type === 'system' && (message.subtype === 'context_usage' || message.subtype === 'background_tasks')) {
    return false;
  }
  if (message.type === 'assistant' && message.streaming === true) {
    return false;
  }
  return true;
}

function createAgentRunId(agentId?: string | null, kind = 'turn'): string | null {
  const normalizedAgentId = agentId?.trim();
  if (!normalizedAgentId) {
    return null;
  }

  const safeAgentId = normalizedAgentId.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return `agent-run:${safeAgentId || 'agent'}:${kind}:${uuidv4()}`;
}

function withAgentAttribution(
  message: StreamMessage,
  agentId?: string | null,
  agentRunId?: string | null
): StreamMessage {
  const normalizedAgentId = agentId?.trim();
  const normalizedAgentRunId = agentRunId?.trim();
  if (message.type !== 'assistant' || (!normalizedAgentId && !normalizedAgentRunId)) {
    return message;
  }
  return {
    ...message,
    ...(normalizedAgentId ? { agentId: normalizedAgentId } : {}),
    ...(normalizedAgentRunId ? { agentRunId: normalizedAgentRunId } : {}),
  };
}

function buildSessionCostSummary(session: ReturnType<typeof sessions.getSession>): string {
  if (!session) {
    return 'No active session found.';
  }

  // Turns that came with copied history (fork, handoff) are counted in the task they ran in.
  const history = sessions.getSessionHistory(session.id);
  const resultMessages = history.filter(
    (message): message is StreamMessage & { type: 'result' } =>
      message.type === 'result' && !sessions.isCopiedUsage(message)
  );
  // Stopped turns' incurred usage counts toward tokens and cost, not turns.
  const usageMessages = [
    ...resultMessages,
    ...sessions.getSessionUsageRecords(session.id).filter((message) => !sessions.isCopiedUsage(message)),
  ];

  if (usageMessages.length === 0) {
    return [
      '**Session usage**',
      '',
      `- Provider: ${formatProviderLabel(session.provider)}`,
      `- Model: ${session.model || 'Unknown'}`,
      '- No completed turns with usage data yet.',
    ].join('\n');
  }

  const totalInputTokens = usageMessages.reduce(
    (sum, message) => sum + (message.usage?.input_tokens || 0),
    0
  );
  const totalOutputTokens = usageMessages.reduce(
    (sum, message) => sum + (message.usage?.output_tokens || 0),
    0
  );
  const totalTokens = totalInputTokens + totalOutputTokens;
  // The same accounting as Settings > Usage: a Claude result's cost is a running total.
  const totalCostUsd = sessions.sumUsageCostUsd(session.provider, usageMessages, session.model);
  const totalDurationMs = usageMessages.reduce(
    (sum, message) => sum + (message.duration_ms || 0),
    0
  );

  return [
    '**Session usage**',
    '',
    `- Provider: ${formatProviderLabel(session.provider)}`,
    `- Model: ${session.model || 'Unknown'}`,
    `- Completed turns: ${formatInteger(resultMessages.length)}`,
    `- Input tokens: ${formatInteger(totalInputTokens)}`,
    `- Output tokens: ${formatInteger(totalOutputTokens)}`,
    `- Total tokens: ${formatInteger(totalTokens)}`,
    `- Total duration: ${(totalDurationMs / 1000).toFixed(1)}s`,
    `- Total cost: $${totalCostUsd.toFixed(4)}`,
  ].join('\n');
}

function buildUnsupportedSlashCommandMessage(commandName: string): string {
  return [
    `\`/${commandName}\` is not implemented in Aegis yet.`,
    '',
    'This command is advertised from Claude Code slash commands, but this desktop app does not execute that built-in command yet.',
  ].join('\n');
}

function findLatestProposedPlan(history: StreamMessage[]): string | null {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const message = history[index];
    if (message?.type === 'proposed_plan') {
      const planMarkdown = message.planMarkdown.trim();
      if (planMarkdown) {
        return planMarkdown;
      }
    }
  }

  return null;
}

function buildPlanImplementationPrompt(planMarkdown: string): string {
  return `PLEASE IMPLEMENT THIS PLAN:\n${planMarkdown.trim()}`;
}

function isPlanImplementationConfirmation(prompt: string): boolean {
  const compact = prompt.trim().replace(/\s+/g, ' ');
  if (!compact) {
    return true;
  }

  const lower = compact.toLowerCase();
  if (/^(ok|okay|yes|approved|approve|accepted|accept|go ahead|looks good|ship it)[.!?, ]*$/i.test(compact)) {
    return true;
  }

  if (/\b(implement|execute|apply|proceed with|start|continue)\b.*\b(plan|proposal)\b/i.test(lower)) {
    return true;
  }

  if (/^(同意|批准|可以|好|好的|行|没问题|确认)(这个|该|这份)?(计划|方案)?[。！!，,. ]*$/.test(compact)) {
    return true;
  }

  return /(执行|实现|开始|继续|按|照).*(这个|该|这份)?(计划|方案)/.test(compact);
}

function maybeBuildPlanImplementationPrompt(prompt: string, planMarkdown: string | null): string | null {
  if (!planMarkdown || !isPlanImplementationConfirmation(prompt)) {
    return null;
  }

  return buildPlanImplementationPrompt(planMarkdown);
}

function normalizeSlashName(name: string): string {
  return name.replace(/^\//, '').trim().toLowerCase();
}

function isZeroTokenResult(message: Extract<StreamMessage, { type: 'result' }>): boolean {
  return (
    (message.usage?.input_tokens || 0) === 0 &&
    (message.usage?.output_tokens || 0) === 0 &&
    (message.usage?.cache_creation_input_tokens || 0) === 0 &&
    (message.usage?.cache_read_input_tokens || 0) === 0
  );
}

function buildUnavailableClaudeSkillMessage(
  skillName: string,
  source: import('../shared/types').ClaudeSkillSummary['source']
): string {
  const sourceLabel =
    source === 'project'
      ? 'workspace'
      : source === 'plugin'
        ? 'plugin'
        : 'user-level';

  return [
    `\`/${skillName}\` was entered as a Claude skill, but this session did not load that ${sourceLabel} skill.`,
    '',
    'Aegis sent the prompt, but Claude initialized without the matching skill, so the command exited without producing a reply.',
    'Retry in a fresh Claude session. If it happens again, the skill list and the Claude runtime settings are out of sync.',
  ].join('\n');
}

function buildUnavailableSessionSlashMessage(commandName: string): string {
  return [
    `\`/${commandName}\` was interpreted as a slash command, but Claude did not load a matching command or skill for this session.`,
    '',
    'Use plain language instead, or pick a command or skill from the current slash menu before sending.',
  ].join('\n');
}

function detectSilentSlashCommandFailure(
  prompt: string,
  initMessage: Extract<StreamMessage, { type: 'system'; subtype: 'init' }> | null,
  resultMessage: Extract<StreamMessage, { type: 'result' }>,
  sawTurnOutput: boolean,
  cwd?: string | null
): string | null {
  if (resultMessage.subtype !== 'success' || sawTurnOutput || !isZeroTokenResult(resultMessage)) {
    return null;
  }

  const parsed = parseSlashCommand(prompt);
  if (!parsed) {
    return null;
  }

  const loadedCommands = new Set((initMessage?.slash_commands || []).map(normalizeSlashName));
  const loadedSkills = new Set((initMessage?.skills || []).map(normalizeSlashName));
  if (loadedCommands.has(parsed.name) || loadedSkills.has(parsed.name)) {
    return null;
  }

  const { userSkills, projectSkills } = listClaudeSkills(cwd ?? undefined);
  const matchingSkill = [...projectSkills, ...userSkills].find(
    (skill) => normalizeSlashName(skill.name) === parsed.name
  );
  if (matchingSkill) {
    return buildUnavailableClaudeSkillMessage(matchingSkill.name, matchingSkill.source);
  }

  return buildUnavailableSessionSlashMessage(parsed.name);
}

function detectLocalRunnerFailureMessage(text: string): string | null {
  const normalized = text.trim();
  if (!normalized) {
    return null;
  }

  if (/Failed to authenticate/i.test(normalized) && /Request not allowed/i.test(normalized)) {
    return normalized;
  }

  if (/API Error:\s*403/i.test(normalized) && /Request not allowed/i.test(normalized)) {
    return normalized;
  }

  return null;
}

function isInvalidThinkingBlock(block: unknown): boolean {
  if (!block || typeof block !== 'object' || Array.isArray(block)) {
    return false;
  }

  const candidate = block as { type?: unknown; signature?: unknown };
  return (
    candidate.type === 'thinking' &&
    (typeof candidate.signature !== 'string' || candidate.signature.trim().length === 0)
  );
}

function sanitizeClaudeAssistantMessage(message: StreamMessage): {
  message: StreamMessage | null;
  removedInvalidThinking: boolean;
} {
  if (message.type !== 'assistant') {
    return { message, removedInvalidThinking: false };
  }

  const content = (message.message as { content?: unknown }).content;
  if (!Array.isArray(content)) {
    return { message, removedInvalidThinking: false };
  }

  let removedInvalidThinking = false;
  const nextContent = content.filter((block) => {
    const shouldKeep = !isInvalidThinkingBlock(block);
    if (!shouldKeep) {
      removedInvalidThinking = true;
    }
    return shouldKeep;
  });

  if (!removedInvalidThinking) {
    return { message, removedInvalidThinking: false };
  }

  if (nextContent.length === 0) {
    return { message: null, removedInvalidThinking: true };
  }

  return {
    message: {
      ...message,
      message: {
        ...message.message,
        content: nextContent as typeof message.message.content,
      },
    },
    removedInvalidThinking: true,
  };
}

function sanitizeClaudeHistory(messages: StreamMessage[]): {
  messages: StreamMessage[];
  hadInvalidThinking: boolean;
  changed: boolean;
} {
  let hadInvalidThinking = false;
  let changed = false;
  const nextMessages: StreamMessage[] = [];

  for (const message of messages) {
    // Subagent (Task) messages never enter rebuilt transcripts, so their
    // unsigned thinking is harmless — keep it intact for the nested traces
    // and don't let it trigger a history rewrite or session-id reset.
    if (message.parentToolUseId) {
      nextMessages.push(message);
      continue;
    }
    const sanitized = sanitizeClaudeAssistantMessage(message);
    if (sanitized.removedInvalidThinking) {
      hadInvalidThinking = true;
      changed = true;
    }
    if (sanitized.message) {
      nextMessages.push(sanitized.message);
    }
  }

  return {
    messages: changed ? nextMessages : messages,
    hadInvalidThinking,
    changed,
  };
}

function sanitizeStoredClaudeHistory(sessionId: string, messages: StreamMessage[]): {
  messages: StreamMessage[];
  hadInvalidThinking: boolean;
} {
  const sanitized = sanitizeClaudeHistory(messages);
  if (sanitized.changed) {
    // CALLERS MUST PASS THE FULL STORED HISTORY: replaceSessionHistory
    // deletes every message row (and unreferenced artifacts) before
    // reinserting what it is given — persisting a page slice here would
    // permanently truncate the session to that page. Paged call sites use
    // sanitizeStoredClaudeHistoryPage instead.
    sessions.replaceSessionHistory(sessionId, sanitized.messages);
    sessions.setClaudeSessionId(sessionId, null);
  }

  return {
    messages: sanitized.messages,
    hadInvalidThinking: sanitized.hadInvalidThinking,
  };
}

/**
 * Page-safe variant for the paged history endpoints (hydrate, load-older,
 * load-around): sanitizes only the returned slice, never persists it. When
 * the slice reveals invalid thinking, the repair runs over the FULL stored
 * history — persisting the cleaned transcript and resetting
 * claude_session_id exactly like the full-history sites do (prewarm depends
 * on that hydrate-time reset to avoid resuming a poisoned CLI session).
 */
function sanitizeStoredClaudeHistoryPage(
  sessionId: string,
  pageMessages: StreamMessage[]
): StreamMessage[] {
  const sanitized = sanitizeClaudeHistory(pageMessages);
  if (sanitized.changed) {
    sanitizeStoredClaudeHistory(sessionId, sessions.getSessionHistory(sessionId));
  }
  return sanitized.messages;
}

function buildHistoryTranscript(history: StreamMessage[]): string {
  const entries: string[] = [];

  for (const message of history) {
    // Subagent (Task) messages are internal to their Task; labeling them
    // [assistant] would corrupt rebuilt/continuation context.
    if (message.parentToolUseId) continue;
    if (message.type === 'user_prompt') {
      const prompt = message.prompt.trim();
      if (prompt) {
        entries.push(`[user]\n${prompt}`);
      }
      continue;
    }

    const assistantText = extractAssistantText(message);
    if (assistantText && !isLocalUtilityAssistantText(assistantText)) {
      entries.push(`[assistant]\n${assistantText}`);
    }
  }

  return entries.join('\n\n').trim();
}


function buildLatestEditSummaryPrompt(history: StreamMessage[]): string {
  const transcript = buildHistoryTranscript(history);
  const lines = [
    'You are helping Aegis rebuild a Claude Code conversation before the latest edited user turn.',
    'Do not continue the task. Do not ask questions. Do not use tools.',
    'Summarize the conversation state so a fresh Claude session can continue from this exact point.',
    '',
    'Preserve:',
    '- the user goal and expected deliverable',
    '- completed work and intermediate findings',
    '- important decisions, preferences, and constraints',
    '- relevant files, commands, and technical details',
    '- unresolved questions and next steps',
    '',
    'Conversation transcript:',
    transcript || '[No prior conversation context]',
    '',
    'Return only a summary wrapped in <summary></summary>.',
    'Do not include any text outside the summary tags.',
  ];

  return lines.join('\n');
}

function buildLatestEditSummaryPromptForProvider(
  providerLabel: string,
  history: StreamMessage[]
): string {
  const transcript = buildHistoryTranscript(history);
  const lines = [
    `You are helping Aegis rebuild a ${providerLabel} conversation before the latest edited user turn.`,
    'Do not continue the task. Do not ask questions. Do not use tools.',
    'Summarize the conversation state so a fresh session can continue from this exact point.',
    '',
    'Preserve:',
    '- the user goal and expected deliverable',
    '- completed work and intermediate findings',
    '- important decisions, preferences, and constraints',
    '- relevant files, commands, and technical details',
    '- unresolved questions and next steps',
    '',
    'Conversation transcript:',
    transcript || '[No prior conversation context]',
    '',
    'Return only a summary wrapped in <summary></summary>.',
    'Do not include any text outside the summary tags.',
  ];

  return lines.join('\n');
}

function buildDirectEditBootstrapPrompt(params: {
  transcript: string;
  cwd?: string | null;
}): string {
  const lines = [
    'You are resuming an Aegis Claude Code conversation after the latest user message was edited.',
    'Treat the following transcript as the conversation state immediately before the edited user turn.',
    'Absorb the context so future turns can continue naturally from this point.',
    'Do not continue the task yet. Do not ask questions. Do not use tools.',
  ];

  if (params.cwd) {
    lines.push(`Project working directory: ${params.cwd}`);
  }

  lines.push(
    '',
    'Conversation transcript:',
    params.transcript || '[No prior conversation context]',
    '',
    'Do not repeat the transcript or summarize it back.',
    'Reply with exactly READY.'
  );

  return lines.join('\n');
}

function buildDirectEditBootstrapPromptForProvider(params: {
  providerLabel: string;
  transcript: string;
  cwd?: string | null;
}): string {
  const lines = [
    `You are resuming an Aegis ${params.providerLabel} conversation after the latest user message was edited.`,
    'Treat the following transcript as the conversation state immediately before the edited user turn.',
    'Absorb the context so future turns can continue naturally from this point.',
    'Do not continue the task yet. Do not ask questions. Do not use tools.',
  ];

  if (params.cwd) {
    lines.push(`Project working directory: ${params.cwd}`);
  }

  lines.push(
    '',
    'Conversation transcript:',
    params.transcript || '[No prior conversation context]',
    '',
    'Do not repeat the transcript or summarize it back.',
    'Reply with exactly READY.'
  );

  return lines.join('\n');
}

async function bootstrapClaudeSessionFromHistory(params: {
  history: StreamMessage[];
  cwd?: string | null;
  model?: string | null;
  betas?: string[];
  claudeReasoningEffort?: import('../shared/types').ClaudeReasoningEffort;
}): Promise<{ sessionId: string; model?: string | null }> {
  const transcript = buildHistoryTranscript(params.history);
  const canDirectBootstrap =
    transcript.length > 0 &&
    transcript.length <= DIRECT_EDIT_BOOTSTRAP_MAX_TRANSCRIPT_CHARS;

  const bootstrapResult = canDirectBootstrap
    ? await runClaudeOneShot({
        prompt: buildDirectEditBootstrapPrompt({
          transcript,
          cwd: params.cwd,
        }),
        cwd: params.cwd ?? undefined,
        model: params.model || undefined,
        betas: params.betas,
        claudeReasoningEffort: params.claudeReasoningEffort,
      })
    : await (async () => {
        const summaryResult = await runClaudeOneShot({
          prompt: buildLatestEditSummaryPrompt(params.history),
          cwd: params.cwd ?? undefined,
          model: params.model || undefined,
          betas: params.betas,
          claudeReasoningEffort: params.claudeReasoningEffort,
        });
        const summary = extractSummaryContent(summaryResult.text);
        if (!summary) {
          throw new Error('Claude returned an empty bootstrap summary.');
        }

        return runClaudeOneShot({
          prompt: buildCompactBootstrapPrompt({
            summary,
            cwd: params.cwd,
            recentConversation: buildRecentConversationContext(params.history),
          }),
          cwd: params.cwd ?? undefined,
          model: summaryResult.model || params.model || undefined,
          betas: params.betas,
          claudeReasoningEffort: params.claudeReasoningEffort,
        });
      })();

  if (!bootstrapResult.sessionId) {
    throw new Error('Claude did not return a bootstrap session id.');
  }

  return {
    sessionId: bootstrapResult.sessionId,
    model: normalizeModel(bootstrapResult.model || params.model || undefined),
  };
}

async function bootstrapCodexSessionFromHistory(params: {
  history: StreamMessage[];
  cwd?: string | null;
  model?: string | null;
  codexPermissionMode?: import('../shared/types').CodexPermissionMode;
  codexReasoningEffort?: import('../shared/types').CodexReasoningEffort;
  codexFastMode?: boolean;
}): Promise<{ sessionId: string; model?: string | null }> {
  const transcript = buildHistoryTranscript(params.history);
  const canDirectBootstrap =
    transcript.length > 0 &&
    transcript.length <= DIRECT_EDIT_BOOTSTRAP_MAX_TRANSCRIPT_CHARS;

  const bootstrapResult = canDirectBootstrap
    ? await runCodexOneShot({
        prompt: buildDirectEditBootstrapPromptForProvider({
          providerLabel: 'Codex',
          transcript,
          cwd: params.cwd,
        }),
        cwd: params.cwd ?? undefined,
        model: params.model || undefined,
        codexPermissionMode: params.codexPermissionMode,
        codexReasoningEffort: params.codexReasoningEffort,
        codexFastMode: params.codexFastMode,
      })
    : await (async () => {
        const summaryResult = await runCodexOneShot({
          prompt: buildLatestEditSummaryPromptForProvider('Codex', params.history),
          cwd: params.cwd ?? undefined,
          model: params.model || undefined,
          codexPermissionMode: params.codexPermissionMode,
          codexReasoningEffort: params.codexReasoningEffort,
          codexFastMode: params.codexFastMode,
        });
        const summary = extractSummaryContent(summaryResult.text);
        if (!summary) {
          throw new Error('Codex returned an empty bootstrap summary.');
        }

        return runCodexOneShot({
          prompt: buildCompactBootstrapPrompt({
            summary,
            cwd: params.cwd,
            recentConversation: buildRecentConversationContext(params.history),
          }),
          cwd: params.cwd ?? undefined,
          model: summaryResult.model || params.model || undefined,
          codexPermissionMode: params.codexPermissionMode,
          codexReasoningEffort: params.codexReasoningEffort,
          codexFastMode: params.codexFastMode,
        });
      })();

  if (!bootstrapResult.sessionId) {
    throw new Error('Codex did not return a bootstrap session id.');
  }

  return {
    sessionId: bootstrapResult.sessionId,
    model: normalizeModel(bootstrapResult.model || params.model || undefined),
  };
}

async function bootstrapOpenCodeSessionFromHistory(params: {
  history: StreamMessage[];
  cwd?: string | null;
  model?: string | null;
  opencodePermissionMode?: import('../shared/types').OpenCodePermissionMode;
}): Promise<{ sessionId: string; model?: string | null }> {
  const transcript = buildHistoryTranscript(params.history);
  const canDirectBootstrap =
    transcript.length > 0 &&
    transcript.length <= DIRECT_EDIT_BOOTSTRAP_MAX_TRANSCRIPT_CHARS;

  const bootstrapResult = canDirectBootstrap
    ? await runOpenCodeOneShot({
        prompt: buildDirectEditBootstrapPromptForProvider({
          providerLabel: 'OpenCode',
          transcript,
          cwd: params.cwd,
        }),
        cwd: params.cwd ?? undefined,
        model: params.model || undefined,
        opencodePermissionMode: params.opencodePermissionMode,
      })
    : await (async () => {
        const summaryResult = await runOpenCodeOneShot({
          prompt: buildLatestEditSummaryPromptForProvider('OpenCode', params.history),
          cwd: params.cwd ?? undefined,
          model: params.model || undefined,
          opencodePermissionMode: params.opencodePermissionMode,
        });
        const summary = extractSummaryContent(summaryResult.text);
        if (!summary) {
          throw new Error('OpenCode returned an empty bootstrap summary.');
        }

        return runOpenCodeOneShot({
          prompt: buildCompactBootstrapPrompt({
            summary,
            cwd: params.cwd,
            recentConversation: buildRecentConversationContext(params.history),
          }),
          cwd: params.cwd ?? undefined,
          model: summaryResult.model || params.model || undefined,
          opencodePermissionMode: params.opencodePermissionMode,
        });
      })();

  if (!bootstrapResult.sessionId) {
    throw new Error('OpenCode did not return a bootstrap session id.');
  }

  return {
    sessionId: bootstrapResult.sessionId,
    model: normalizeModel(bootstrapResult.model || params.model || undefined),
  };
}

function extractSummaryContent(text: string): string {
  const match = text.match(/<summary>([\s\S]*?)<\/summary>/i);
  return (match ? match[1] : text).trim();
}

// The brief links the source conversation; if it was deleted or hidden since,
// the handoff session's own copied transcript is the fallback.
function resolveHandoffReferenceSessionId(session: import('./types').SessionRow): string {
  const source = session.handoff_source_session_id ? sessions.getSession(session.handoff_source_session_id) : null;
  return source && !source.hidden_from_threads ? source.id : session.id;
}

function readHandoffGoal(session: import('./types').SessionRow): { objective: string; status: string } | null {
  const goal = session.handoff_source_session_id ? getCachedSessionGoal(session.handoff_source_session_id)?.goal : null;
  return goal ? { objective: goal.displayObjective ?? goal.objective, status: goal.status } : null;
}

function buildRecentConversationContext(history: StreamMessage[]): string {
  const recentEntries: string[] = [];

  for (let index = history.length - 1; index >= 0 && recentEntries.length < 4; index -= 1) {
    const message = history[index];
    if (message.parentToolUseId) continue;
    if (message.type === 'user_prompt') {
      const prompt = message.prompt.trim();
      if (prompt && !prompt.startsWith('/')) {
        recentEntries.unshift(`[user]\n${prompt}`);
      }
      continue;
    }

    const assistantText = extractAssistantText(message);
    if (assistantText && !isLocalUtilityAssistantText(assistantText)) {
      recentEntries.unshift(`[assistant]\n${assistantText}`);
    }
  }

  return recentEntries.join('\n\n').trim();
}

function buildCompactBootstrapPrompt(params: {
  summary: string;
  cwd?: string | null;
  recentConversation?: string;
}): string {
  const lines = [
    'You are resuming an Aegis Claude Code conversation after local compaction.',
    'Adopt the following summary as the current session context and continue from it on future turns.',
  ];

  if (params.cwd) {
    lines.push(`Project working directory: ${params.cwd}`);
  }

  lines.push('', '<summary>', params.summary, '</summary>');

  if (params.recentConversation) {
    lines.push(
      '',
      'Recent verbatim turns to preserve if useful:',
      params.recentConversation
    );
  }

  lines.push(
    '',
    'Do not repeat the summary back to the user.',
    'Do not start working yet.',
    'Reply with exactly READY.'
  );

  return lines.join('\n');
}


async function handleEditLatestPrompt(
  mainWindow: BrowserWindow,
  payload: SessionContinuePayload
): Promise<void> {
  const {
    sessionId,
    prompt,
    attachments,
    model,
    betas,
    claudeAccessMode,
    claudeExecutionMode,
    claudeReasoningEffort,
    codexExecutionMode,
    codexPermissionMode,
    codexReasoningEffort,
    codexFastMode,
  } = payload;
  const session = sessions.getSession(sessionId);
  if (!session) {
    broadcast(mainWindow, {
      type: 'runner.error',
      payload: { message: 'Unknown session', sessionId },
    });
    return;
  }

  const nextPromptText = prompt.trim();
  const nextAttachments = (attachments ?? []).filter((attachment) => !!attachment?.path);

  if (session.provider === 'codex') {
    await handleEditLatestCodexPrompt(mainWindow, {
      sessionId,
      prompt: nextPromptText,
      attachments: nextAttachments,
      directoryReferences: payload.directoryReferences,
      model,
      codexExecutionMode,
      codexPermissionMode,
      codexReasoningEffort,
      codexFastMode,
    }, session);
    return;
  }

  if (session.provider === 'opencode') {
    await handleEditLatestOpenCodePrompt(mainWindow, {
      sessionId,
      prompt: nextPromptText,
      attachments: nextAttachments,
      directoryReferences: payload.directoryReferences,
      model,
      opencodePermissionMode: payload.opencodePermissionMode,
    }, session);
    return;
  }

  if (session.provider !== 'claude') {
    broadcast(mainWindow, {
      type: 'runner.error',
      payload: { message: 'Editing the latest sent message is currently available only for Claude, Codex, and OpenCode sessions.', sessionId },
    });
    return;
  }

  const existingEntry = runnerHandles.get(sessionId);
  if (existingEntry) {
    // Abort even when idle: a kept-alive Claude runner still holds the
    // pre-edit context, and startRunner overwriting the map entry would
    // otherwise orphan its CLI process.
    existingEntry.handle.abort();
    runnerHandles.delete(sessionId);
  }

  const history = sanitizeStoredClaudeHistory(sessionId, sessions.getSessionHistory(sessionId)).messages;
  const previousStatus = (session.status as SessionStatus) || 'completed';
  const previousClaudeSessionId = session.claude_session_id || null;
  const previousModel = session.model || null;
  const previousBetas = parseStoredBetas(session.betas);
  const previousClaudeAccessMode = normalizeClaudeAccessMode(session.claude_access_mode);
  const previousClaudeExecutionMode = normalizeClaudeExecutionMode(
    session.claude_execution_mode,
    previousClaudeAccessMode
  );
  const previousClaudeReasoningEffort = normalizeClaudeReasoningEffort(session.claude_reasoning_effort);
  // The prompt that opened the latest turn: prompts steered into that turn
  // are dropped with it.
  let latestUserPromptIndex = -1;
  for (let index = history.length - 1; index >= 0; index -= 1) {
    if (opensTurn(history[index])) {
      latestUserPromptIndex = index;
      break;
    }
  }

  if (latestUserPromptIndex === -1) {
    broadcast(mainWindow, {
      type: 'runner.error',
      payload: { message: 'No editable user prompt found for this session.', sessionId },
    });
    return;
  }
  const previousEditablePrompt = history[latestUserPromptIndex];
  if (!previousEditablePrompt || previousEditablePrompt.type !== 'user_prompt') {
    broadcast(mainWindow, {
      type: 'runner.error',
      payload: { message: 'Failed to resolve the editable user prompt for this session.', sessionId },
    });
    return;
  }

  const preservedHistory = history.slice(0, latestUserPromptIndex);
  const requestedModel = normalizeModel(model ?? session.model ?? undefined);
  const requestedBetas = normalizeBetas(betas ?? parseStoredBetas(session.betas));
  const nextPrompt = nextPromptText.trim();
  const nextClaudeAccessMode = normalizeClaudeAccessMode(claudeAccessMode || previousClaudeAccessMode);
  const nextClaudeExecutionMode = normalizeClaudeExecutionMode(
    claudeExecutionMode || previousClaudeExecutionMode,
    nextClaudeAccessMode
  );
  const nextClaudeReasoningEffort = normalizeClaudeReasoningEffort(
    claudeReasoningEffort || previousClaudeReasoningEffort
  );
  const createdAt = Date.now();
  const editedUserPrompt: StreamMessage = {
    type: 'user_prompt',
    prompt: nextPrompt,
    directoryReferences: payload.directoryReferences,
    attachments: nextAttachments,
    createdAt,
  };
  const rewrittenHistory = [...preservedHistory, editedUserPrompt];
  let nextClaudeSessionId: string | undefined;
  let resolvedModel = requestedModel;

  // Optimistically update the visible history before the expensive
  // summary/bootstrap round-trip so the edited prompt changes immediately.
  sessions.replaceSessionHistory(sessionId, rewrittenHistory);
  sessions.updateSessionStatus(sessionId, 'running');
  sessions.updateLastPrompt(sessionId, nextPrompt);
  sessions.setClaudeSessionId(sessionId, null);
  sessions.updateSessionModel(sessionId, requestedModel || null);
  sessions.updateSessionBetas(sessionId, requestedBetas || null);
  sessions.updateSessionClaudeAccessMode(sessionId, nextClaudeAccessMode);
  sessions.updateSessionClaudeExecutionMode(sessionId, nextClaudeExecutionMode);
  sessions.updateSessionClaudeReasoningEffort(sessionId, nextClaudeReasoningEffort);

  broadcast(mainWindow, {
    type: 'session.history',
    payload: {
      sessionId,
      status: 'running',
      messages: rewrittenHistory,
    },
  });

  broadcast(mainWindow, {
    type: 'session.status',
    payload: {
      sessionId,
      status: 'running',
      provider: session.provider || 'claude',
      model: requestedModel || undefined,
      betas: requestedBetas,
      claudeAccessMode: nextClaudeAccessMode,
      claudeExecutionMode: nextClaudeExecutionMode,
      claudeReasoningEffort: nextClaudeReasoningEffort,
      hiddenFromThreads: session.hidden_from_threads === 1,
    },
  });

  try {
    if (preservedHistory.length > 0) {
      const bootstrap = await bootstrapClaudeSessionFromHistory({
        history: preservedHistory,
        cwd: session.cwd,
        model: requestedModel,
        betas: requestedBetas,
        claudeReasoningEffort: nextClaudeReasoningEffort,
      });
      nextClaudeSessionId = bootstrap.sessionId;
      resolvedModel = normalizeModel(bootstrap.model || requestedModel || undefined);
    }
  } catch (error) {
    sessions.replaceSessionHistory(sessionId, history);
    sessions.updateSessionStatus(sessionId, previousStatus);
    sessions.updateLastPrompt(sessionId, previousEditablePrompt.prompt);
    sessions.setClaudeSessionId(sessionId, previousClaudeSessionId);
    sessions.updateSessionModel(sessionId, previousModel);
    sessions.updateSessionBetas(sessionId, previousBetas || null);
    sessions.updateSessionClaudeAccessMode(sessionId, previousClaudeAccessMode);
    sessions.updateSessionClaudeReasoningEffort(sessionId, previousClaudeReasoningEffort);
    sessions.updateSessionClaudeExecutionMode(sessionId, previousClaudeExecutionMode);

    broadcast(mainWindow, {
      type: 'session.history',
      payload: {
        sessionId,
        status: previousStatus,
        messages: history,
      },
    });

    broadcast(mainWindow, {
      type: 'session.status',
      payload: {
        sessionId,
        status: previousStatus,
        provider: session.provider || 'claude',
        model: previousModel || undefined,
        betas: previousBetas,
        claudeAccessMode: previousClaudeAccessMode,
        claudeExecutionMode: previousClaudeExecutionMode,
        claudeReasoningEffort: previousClaudeReasoningEffort,
        hiddenFromThreads: session.hidden_from_threads === 1,
      },
    });

    const message = error instanceof Error ? error.message : String(error);
    broadcast(mainWindow, {
      type: 'runner.error',
      payload: { message: `Failed to edit latest message: ${message}`, sessionId },
    });
    return;
  }
  sessions.setClaudeSessionId(sessionId, nextClaudeSessionId || null);
  sessions.updateSessionModel(sessionId, resolvedModel || null);
  sessions.updateSessionBetas(sessionId, requestedBetas || null);
  sessions.updateSessionClaudeAccessMode(sessionId, nextClaudeAccessMode);
  sessions.updateSessionClaudeExecutionMode(sessionId, nextClaudeExecutionMode);
  sessions.updateSessionClaudeReasoningEffort(sessionId, nextClaudeReasoningEffort);

  const refreshedSession = sessions.getSession(sessionId);
  if (!refreshedSession) {
    broadcast(mainWindow, {
      type: 'runner.error',
      payload: { message: 'Failed to refresh session after editing the latest message.', sessionId },
    });
    return;
  }

  broadcast(mainWindow, {
    type: 'session.status',
    payload: {
      sessionId,
      status: 'running',
      provider: refreshedSession.provider,
      model: resolvedModel || undefined,
      betas: requestedBetas,
      claudeAccessMode: nextClaudeAccessMode,
      claudeExecutionMode: nextClaudeExecutionMode,
      claudeReasoningEffort: nextClaudeReasoningEffort,
      hiddenFromThreads: refreshedSession.hidden_from_threads === 1,
    },
  });

  startRunner(
    mainWindow,
    refreshedSession,
    withDirectoryReferences(nextPrompt, payload.directoryReferences),
    nextClaudeSessionId,
    nextAttachments,
    'claude',
    resolvedModel || undefined,
    requestedBetas,
    nextClaudeAccessMode,
    nextClaudeExecutionMode,
    nextClaudeReasoningEffort
  );
}

async function handleEditLatestOpenCodePrompt(
  mainWindow: BrowserWindow,
  payload: {
    sessionId: string;
    prompt: string;
    attachments?: Attachment[];
    directoryReferences?: DirectoryReference[];
    model?: string;
    opencodePermissionMode?: import('../shared/types').OpenCodePermissionMode;
  },
  session: ReturnType<typeof sessions.getSession>
): Promise<void> {
  const { sessionId, prompt, attachments, model, opencodePermissionMode } = payload;
  if (!session) {
    return;
  }

  const existingEntry = runnerHandles.get(sessionId);
  if (existingEntry) {
    // Abort even when idle: the kept-alive service session still holds the
    // pre-edit thread, and the replacement start would otherwise race the
    // stale handle's stop under the same threadId.
    existingEntry.handle.abort();
    runnerHandles.delete(sessionId);
  }

  const history = sessions.getSessionHistory(sessionId);
  const previousStatus = (session.status as SessionStatus) || 'completed';
  const previousOpenCodeSessionId = session.opencode_session_id || null;
  const previousModel = session.model || null;
  const previousOpenCodePermissionMode = normalizeOpenCodePermissionMode(session.opencode_permission_mode);
  // The prompt that opened the latest turn: prompts steered into that turn
  // are dropped with it.
  let latestUserPromptIndex = -1;
  for (let index = history.length - 1; index >= 0; index -= 1) {
    if (opensTurn(history[index])) {
      latestUserPromptIndex = index;
      break;
    }
  }

  if (latestUserPromptIndex === -1) {
    broadcast(mainWindow, {
      type: 'runner.error',
      payload: { message: 'No editable user prompt found for this session.', sessionId },
    });
    return;
  }

  const previousEditablePrompt = history[latestUserPromptIndex];
  if (!previousEditablePrompt || previousEditablePrompt.type !== 'user_prompt') {
    broadcast(mainWindow, {
      type: 'runner.error',
      payload: { message: 'Failed to resolve the editable user prompt for this session.', sessionId },
    });
    return;
  }

  const preservedHistory = history.slice(0, latestUserPromptIndex);
  const requestedModel = normalizeModel(model ?? session.model ?? undefined);
  const nextPrompt = prompt.trim();
  const nextOpenCodePermissionMode = normalizeOpenCodePermissionMode(
    opencodePermissionMode || previousOpenCodePermissionMode
  );
  const createdAt = Date.now();
  const editedUserPrompt: StreamMessage = {
    type: 'user_prompt',
    prompt: nextPrompt,
    directoryReferences: payload.directoryReferences,
    attachments,
    createdAt,
  };
  const rewrittenHistory = [...preservedHistory, editedUserPrompt];
  let nextOpenCodeSessionId: string | undefined;
  let resolvedModel = requestedModel;

  sessions.replaceSessionHistory(sessionId, rewrittenHistory);
  sessions.updateSessionStatus(sessionId, 'running');
  sessions.updateLastPrompt(sessionId, nextPrompt);
  sessions.setOpencodeSessionId(sessionId, null);
  sessions.updateSessionModel(sessionId, requestedModel || null);
  sessions.updateSessionOpenCodePermissionMode(sessionId, nextOpenCodePermissionMode);

  broadcast(mainWindow, {
    type: 'session.history',
    payload: {
      sessionId,
      status: 'running',
      messages: rewrittenHistory,
    },
  });

  broadcast(mainWindow, {
    type: 'session.status',
    payload: {
      sessionId,
      status: 'running',
      provider: 'opencode',
      model: requestedModel || undefined,
      opencodePermissionMode: nextOpenCodePermissionMode,
      hiddenFromThreads: session.hidden_from_threads === 1,
    },
  });

  try {
    if (preservedHistory.length > 0) {
      const bootstrap = await bootstrapOpenCodeSessionFromHistory({
        history: preservedHistory,
        cwd: session.cwd,
        model: requestedModel,
        opencodePermissionMode: nextOpenCodePermissionMode,
      });
      nextOpenCodeSessionId = bootstrap.sessionId;
      resolvedModel = normalizeModel(bootstrap.model || requestedModel || undefined);
    }
  } catch (error) {
    sessions.replaceSessionHistory(sessionId, history);
    sessions.updateSessionStatus(sessionId, previousStatus);
    sessions.updateLastPrompt(sessionId, previousEditablePrompt.prompt);
    sessions.setOpencodeSessionId(sessionId, previousOpenCodeSessionId);
    sessions.updateSessionModel(sessionId, previousModel);
    sessions.updateSessionOpenCodePermissionMode(sessionId, previousOpenCodePermissionMode);

    broadcast(mainWindow, {
      type: 'session.history',
      payload: {
        sessionId,
        status: previousStatus,
        messages: history,
      },
    });

    broadcast(mainWindow, {
      type: 'session.status',
      payload: {
        sessionId,
        status: previousStatus,
        provider: session.provider || 'opencode',
        model: previousModel || undefined,
        opencodePermissionMode: previousOpenCodePermissionMode,
        hiddenFromThreads: session.hidden_from_threads === 1,
      },
    });

    const message = error instanceof Error ? error.message : String(error);
    broadcast(mainWindow, {
      type: 'runner.error',
      payload: { message: `Failed to edit latest message: ${message}`, sessionId },
    });
    return;
  }

  sessions.setOpencodeSessionId(sessionId, nextOpenCodeSessionId || null);
  sessions.updateSessionModel(sessionId, resolvedModel || null);
  sessions.updateSessionOpenCodePermissionMode(sessionId, nextOpenCodePermissionMode);

  const refreshedSession = sessions.getSession(sessionId);
  if (!refreshedSession) {
    broadcast(mainWindow, {
      type: 'runner.error',
      payload: { message: 'Failed to refresh session after editing the latest message.', sessionId },
    });
    return;
  }

  broadcast(mainWindow, {
    type: 'session.status',
    payload: {
      sessionId,
      status: 'running',
      provider: refreshedSession.provider,
      model: resolvedModel || undefined,
      opencodePermissionMode: nextOpenCodePermissionMode,
      hiddenFromThreads: refreshedSession.hidden_from_threads === 1,
    },
  });

  startRunner(
    mainWindow,
    refreshedSession,
    withDirectoryReferences(nextPrompt, payload.directoryReferences),
    nextOpenCodeSessionId,
    attachments,
    'opencode',
    resolvedModel || undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    nextOpenCodePermissionMode
  );
}

async function handleEditLatestCodexPrompt(
  mainWindow: BrowserWindow,
  payload: {
    sessionId: string;
    prompt: string;
    attachments?: Attachment[];
    directoryReferences?: DirectoryReference[];
    model?: string;
    codexExecutionMode?: import('../shared/types').CodexExecutionMode;
    codexPermissionMode?: import('../shared/types').CodexPermissionMode;
    codexReasoningEffort?: import('../shared/types').CodexReasoningEffort;
    codexFastMode?: boolean;
  },
  session: ReturnType<typeof sessions.getSession>
): Promise<void> {
  const {
    sessionId,
    prompt,
    attachments,
    model,
    codexExecutionMode,
    codexPermissionMode,
    codexReasoningEffort,
    codexFastMode,
  } = payload;
  if (!session) {
    return;
  }

  const existingEntry = runnerHandles.get(sessionId);
  if (existingEntry) {
    // Abort even when idle: the kept-alive service session still holds the
    // pre-edit thread, and the replacement start would otherwise race the
    // stale handle's stop under the same threadId.
    existingEntry.handle.abort();
    runnerHandles.delete(sessionId);
  }

  const history = sessions.getSessionHistory(sessionId);
  const previousStatus = (session.status as SessionStatus) || 'completed';
  const previousCodexSessionId = session.codex_session_id || null;
  const previousModel = session.model || null;
  const previousCodexExecutionMode = normalizeCodexExecutionMode(session.codex_execution_mode);
  const previousCodexPermissionMode = normalizeCodexPermissionMode(session.codex_permission_mode);
  const previousCodexReasoningEffort = normalizeCodexReasoningEffort(session.codex_reasoning_effort);
  const previousCodexFastMode = normalizeCodexFastMode(session.codex_fast_mode);
  // The prompt that opened the latest turn: prompts steered into that turn
  // are dropped with it.
  let latestUserPromptIndex = -1;
  for (let index = history.length - 1; index >= 0; index -= 1) {
    if (opensTurn(history[index])) {
      latestUserPromptIndex = index;
      break;
    }
  }

  if (latestUserPromptIndex === -1) {
    broadcast(mainWindow, {
      type: 'runner.error',
      payload: { message: 'No editable user prompt found for this session.', sessionId },
    });
    return;
  }

  const previousEditablePrompt = history[latestUserPromptIndex];
  if (!previousEditablePrompt || previousEditablePrompt.type !== 'user_prompt') {
    broadcast(mainWindow, {
      type: 'runner.error',
      payload: { message: 'Failed to resolve the editable user prompt for this session.', sessionId },
    });
    return;
  }

  const preservedHistory = history.slice(0, latestUserPromptIndex);
  const requestedModel = normalizeModel(model ?? session.model ?? undefined);
  const nextPrompt = prompt.trim();
  const nextCodexExecutionMode = normalizeCodexExecutionMode(
    codexExecutionMode || previousCodexExecutionMode
  );
  const nextCodexPermissionMode = normalizeCodexPermissionMode(
    codexPermissionMode || previousCodexPermissionMode
  );
  const nextCodexReasoningEffort = normalizeCodexReasoningEffort(
    codexReasoningEffort || previousCodexReasoningEffort
  );
  const nextCodexFastMode = normalizeCodexFastMode(codexFastMode ?? previousCodexFastMode);
  const createdAt = Date.now();
  const editedUserPrompt: StreamMessage = {
    type: 'user_prompt',
    prompt: nextPrompt,
    directoryReferences: payload.directoryReferences,
    attachments,
    createdAt,
  };
  const rewrittenHistory = [...preservedHistory, editedUserPrompt];
  let nextCodexSessionId: string | undefined;
  let resolvedModel = requestedModel;

  sessions.replaceSessionHistory(sessionId, rewrittenHistory);
  sessions.updateSessionStatus(sessionId, 'running');
  sessions.updateLastPrompt(sessionId, nextPrompt);
  sessions.setCodexSessionId(sessionId, null);
  sessions.updateSessionModel(sessionId, requestedModel || null);
  sessions.updateSessionCodexExecutionMode(sessionId, nextCodexExecutionMode);
  sessions.updateSessionCodexPermissionMode(sessionId, nextCodexPermissionMode);
  sessions.updateSessionCodexReasoningEffort(sessionId, nextCodexReasoningEffort || null);
  sessions.updateSessionCodexFastMode(sessionId, nextCodexFastMode);

  broadcast(mainWindow, {
    type: 'session.history',
    payload: {
      sessionId,
      status: 'running',
      messages: rewrittenHistory,
      codexThreadId: null,
    },
  });

  broadcast(mainWindow, {
    type: 'session.status',
    payload: {
      sessionId,
      status: 'running',
      provider: 'codex',
      model: requestedModel || undefined,
      codexExecutionMode: nextCodexExecutionMode,
      codexPermissionMode: nextCodexPermissionMode,
      codexReasoningEffort: nextCodexReasoningEffort,
      codexFastMode: nextCodexFastMode,
      hiddenFromThreads: session.hidden_from_threads === 1,
    },
  });

  try {
    if (preservedHistory.length > 0) {
      const bootstrap = await bootstrapCodexSessionFromHistory({
        history: preservedHistory,
        cwd: session.cwd,
        model: requestedModel,
        codexPermissionMode: nextCodexPermissionMode,
        codexReasoningEffort: nextCodexReasoningEffort,
        codexFastMode: nextCodexFastMode,
      });
      nextCodexSessionId = bootstrap.sessionId;
      resolvedModel = normalizeModel(bootstrap.model || requestedModel || undefined);
    }
  } catch (error) {
    sessions.replaceSessionHistory(sessionId, history);
    sessions.updateSessionStatus(sessionId, previousStatus);
    sessions.updateLastPrompt(sessionId, previousEditablePrompt.prompt);
    sessions.setCodexSessionId(sessionId, previousCodexSessionId);
    sessions.updateSessionModel(sessionId, previousModel);
    sessions.updateSessionCodexExecutionMode(sessionId, previousCodexExecutionMode);
    sessions.updateSessionCodexPermissionMode(sessionId, previousCodexPermissionMode);
    sessions.updateSessionCodexReasoningEffort(sessionId, previousCodexReasoningEffort || null);
    sessions.updateSessionCodexFastMode(sessionId, previousCodexFastMode);

    broadcast(mainWindow, {
      type: 'session.history',
      payload: {
        sessionId,
        status: previousStatus,
        messages: history,
        codexThreadId: previousCodexSessionId,
      },
    });

    broadcast(mainWindow, {
      type: 'session.status',
      payload: {
        sessionId,
        status: previousStatus,
        provider: session.provider || 'codex',
        model: previousModel || undefined,
        codexExecutionMode: previousCodexExecutionMode,
        codexPermissionMode: previousCodexPermissionMode,
        codexReasoningEffort: previousCodexReasoningEffort,
        codexFastMode: previousCodexFastMode,
        hiddenFromThreads: session.hidden_from_threads === 1,
      },
    });

    const message = error instanceof Error ? error.message : String(error);
    broadcast(mainWindow, {
      type: 'runner.error',
      payload: { message: `Failed to edit latest message: ${message}`, sessionId },
    });
    return;
  }

  sessions.setCodexSessionId(sessionId, nextCodexSessionId || null);
  sessions.updateSessionModel(sessionId, resolvedModel || null);
  sessions.updateSessionCodexExecutionMode(sessionId, nextCodexExecutionMode);
  sessions.updateSessionCodexPermissionMode(sessionId, nextCodexPermissionMode);
  sessions.updateSessionCodexReasoningEffort(sessionId, nextCodexReasoningEffort || null);
  sessions.updateSessionCodexFastMode(sessionId, nextCodexFastMode);

  const refreshedSession = sessions.getSession(sessionId);
  if (!refreshedSession) {
    broadcast(mainWindow, {
      type: 'runner.error',
      payload: { message: 'Failed to refresh session after editing the latest message.', sessionId },
    });
    return;
  }

  broadcast(mainWindow, {
    type: 'session.status',
    payload: {
      sessionId,
      status: 'running',
      provider: refreshedSession.provider,
      model: resolvedModel || undefined,
      codexExecutionMode: nextCodexExecutionMode,
      codexPermissionMode: nextCodexPermissionMode,
      codexReasoningEffort: nextCodexReasoningEffort,
      codexFastMode: nextCodexFastMode,
      hiddenFromThreads: refreshedSession.hidden_from_threads === 1,
    },
  });

  startRunner(
    mainWindow,
    refreshedSession,
    withDirectoryReferences(nextPrompt, payload.directoryReferences),
    nextCodexSessionId,
    attachments,
    'codex',
    resolvedModel || undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    nextCodexExecutionMode,
    nextCodexPermissionMode,
    nextCodexReasoningEffort || undefined,
    nextCodexFastMode,
    undefined
  );
}

async function maybeHandleLocalSlashCommand(
  mainWindow: BrowserWindow,
  session: ReturnType<typeof sessions.getSession>,
  prompt: string,
  attachments?: Attachment[]
): Promise<boolean> {
  if (!session) return false;

  const parsed = parseSlashCommand(prompt);
  if (!parsed) return false;

  let responseText: string | null = null;

  if (parsed.name === 'cost') {
    responseText = buildSessionCostSummary(session);
  } else if (parsed.name === 'plan') {
    responseText = buildUnsupportedSlashCommandMessage(parsed.name);
  }

  if (!responseText) {
    return false;
  }

  const createdAt = Date.now();
  sessions.updateLastPrompt(session.id, prompt);

  broadcast(mainWindow, {
    type: 'stream.user_prompt',
    payload: { sessionId: session.id, prompt, attachments, createdAt },
  });
  sessions.addMessage(session.id, { type: 'user_prompt', prompt, attachments, createdAt });

  const assistantMessage = buildLocalAssistantMessage(responseText);
  sessions.addMessage(session.id, assistantMessage);
  broadcast(mainWindow, {
    type: 'stream.message',
    payload: { sessionId: session.id, message: assistantMessage },
  });

  return true;
}

function toAttachment(filePath: string): Attachment | null {
  const spec = getAttachmentSpec(filePath);
  if (!spec) {
    return null;
  }

  try {
    const stat = statSync(filePath);
    if (!stat.isFile()) {
      return null;
    }
    if (stat.size > attachmentSizeLimit(filePath)) {
      return null;
    }

    return {
      id: uuidv4(),
      path: filePath,
      name: basename(filePath),
      size: stat.size,
      mimeType: spec.mimeType,
      kind: spec.kind,
    };
  } catch {
    return null;
  }
}

async function toProjectAttachment(cwd: string, filePath: string): Promise<Attachment | null> {
  const resolved = resolve(cwd || '.', filePath || '');
  const validation = await validateProjectFilePath(cwd, resolved);
  if (!validation.ok) {
    return null;
  }

  try {
    const stat = await fsPromises.stat(validation.targetReal);
    if (!stat.isFile() || stat.size > attachmentSizeLimit(filePath)) {
      return null;
    }

    const ext = extname(validation.targetReal).toLowerCase();
    const isImage = ATTACHMENT_MIME_TYPES[ext]?.startsWith('image/') === true;

    return {
      id: uuidv4(),
      path: validation.targetReal,
      name: basename(validation.targetReal),
      size: stat.size,
      mimeType: ATTACHMENT_MIME_TYPES[ext] || (isImage ? 'image/png' : 'application/octet-stream'),
      kind: isImage ? 'image' : 'file',
    };
  } catch {
    return null;
  }
}

async function createInlineImageAttachment(
  mimeType: string,
  data: Uint8Array | ArrayBuffer | Buffer
): Promise<Attachment | null> {
  const normalizedMime = (mimeType || '').toLowerCase();
  let ext: string;
  if (normalizedMime === 'image/png') {
    ext = '.png';
  } else if (normalizedMime === 'image/jpeg' || normalizedMime === 'image/jpg') {
    ext = '.jpg';
  } else if (normalizedMime === 'image/webp') {
    ext = '.webp';
  } else if (normalizedMime === 'image/gif') {
    ext = '.gif';
  } else {
    return null;
  }

  let buffer: Buffer;
  if (Buffer.isBuffer(data)) {
    buffer = data;
  } else if (data instanceof Uint8Array) {
    buffer = Buffer.from(data);
  } else if (data instanceof ArrayBuffer) {
    buffer = Buffer.from(new Uint8Array(data));
  } else {
    return null;
  }

  if (buffer.length === 0 || buffer.length > MAX_ATTACHMENT_BYTES) {
    return null;
  }

  const baseDir = resolve(app.getPath('temp'), 'aegis-pasted-images');
  const fileName = `pasted-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`;
  const targetPath = resolve(baseDir, fileName);

  try {
    await fsPromises.mkdir(baseDir, { recursive: true });
    await fsPromises.writeFile(targetPath, buffer);
  } catch {
    return null;
  }

  return toAttachment(targetPath);
}

// Runner 句柄映射（带 Provider）
/** Tasks their agent is still naming (generateTaskTitle); lists show them as loading. */
const titlePendingSessions = new Set<string>();

const runnerHandles = new Map<
  string,
  {
    handle: RunnerHandle;
    provider: 'claude' | 'codex' | 'opencode' | 'kimi' | 'grok' | 'pi' | 'qoder' | 'bubble' | 'deepseek' | 'devin' | 'mimo' | 'minimax' | 'antigravity';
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
    opencodePermissionMode?: import('../shared/types').OpenCodePermissionMode;
    qoderPermissionMode?: import('../shared/types').QoderPermissionMode;
    bubblePermissionMode?: import('../shared/types').BubblePermissionMode;
    activeAgentId?: string | null;
    activeAgentRunId?: string | null;
    onTurnDone?: (status: SessionStatus, message?: string) => void;
    /** Turns dispatched into this runner that have not yet produced a `result`. */
    inFlightTurns?: number;
    /** Wall-clock time of the latest `result` — the idle anchor for the reaper. */
    lastTurnEndedAt?: number;
    /** Background tasks running in the CLI (latest `background_tasks` snapshot). */
    runningBackgroundTasks?: number;
    /**
     * The running turn is one the CLI started on its own — a finished
     * background task woke the agent (runner onSelfStartedTurn). It counts in
     * inFlightTurns like a sent prompt (stop, reaper and status treat it as a
     * live turn) but has no entry in pendingTurnPrompts; its `result` clears
     * the flag.
     */
    selfStartedTurn?: boolean;
    /** Live context is stale or poisoned; abort at the next `result` instead of reusing. */
    doomed?: boolean;
    /**
     * Composer config changed while a steer joined the live turn. Retire once
     * drained so the next turn respawns with it; unlike `doomed`, further
     * steers may still join the live turn.
     */
    staleConfig?: boolean;
    /** The model this Claude runner was last handed (spawn or warm send). */
    claudeModel?: string;
    /**
     * Whether this Codex runner's process was started with Computer use
     * reads that ask Aegis. Fixed for the life of the process: a later send
     * (a steer too) changes the modes above, never this.
     */
    codexComputerUseReadsAsk?: boolean;
    /** Automation runners auto-approve permissions; never reuse them for human turns. */
    autoApprove?: boolean;
    /**
     * Spawned speculatively before any user prompt (P3 prewarm). Cleared on
     * the first real dispatch. Prewarmed entries are evicted first by the
     * idle reaper's cap pass so they never displace a runner with real
     * conversation context.
     */
    prewarmed?: boolean;
    /**
     * Prompts dispatched into this runner whose `result` has not arrived yet
     * (FIFO — results come back in dispatch order on the single CLI stream).
     * Feeds the slash-command failure check for the turn each result closes;
     * a single shared slot would misattribute queued prompts. Kept aligned
     * with inFlightTurns: every result shifts one entry per prompt it
     * answers — Claude folds prompts queued mid-turn into that turn
     * (answeredPrompts) — stopped and suppressed results included, and
     * prompts cancelled before dispatch
     * are trimmed from the tail alongside their in-flight count.
     */
    pendingTurnPrompts?: Array<{ prompt: string; promptId?: string }>;
    /**
     * User-stopped (interrupted) turns whose `result` has not landed yet.
     * Their results must report 'idle' (not error), must not trigger failure
     * detection, and — with a follow-up turn in flight — must not clobber the
     * live turn's status. Always ≤ inFlightTurns; see claude-stop-reconcile.
     */
    stoppedTurns?: number;
    /** Hard-abort fallback in case an interrupted turn's result never lands. */
    stopFallbackTimer?: NodeJS.Timeout;
    /** How many times the fallback fired for the current unreconciled stop. */
    stopFallbackAttempts?: number;
    /** Working directory the runner was spawned with — reuse must match it. */
    cwd?: string | null;
    /** Internal silent main-bot handoff turn: suppresses chat persistence and UI broadcasts. */
    silentHandoff?: boolean;
  }
>();

let automationScheduler: AutomationScheduler | null = null;

type RunnerEntry = NonNullable<ReturnType<typeof runnerHandles.get>>;

/**
 * Handles the user pressed stop on. A stopped runner can be replaced before
 * its stream finishes tearing down (e.g. a follow-up that cannot reuse it);
 * the replaced handle's late onError is then teardown noise that must never
 * mark the session — now owned by a different runner — as failed.
 */
const userStoppedRunnerHandles = new WeakSet<object>();

// Codex two-phase stop windows (P0-6): sessionId → the stop-initiating handle
// and the settle promise. While present: streaming deltas freeze, the
// interrupted turn's result writes no status, and follow-up sends hold until
// settle. Never persisted — 'stopping' is a broadcast-only status.
const stoppingCodexSessions = new Map<
  string,
  { handle: RunnerHandle; settlePromise: Promise<{ confirmed: boolean }> }
>();

/**
 * Providers whose adapter confirms interrupts via `stop_settled` (codex
 * app-server; kimi — both runtimes: the server runtime settles on
 * `turn.ended {cancelled}`, the ACP facade settles synthetically).
 */
function isTwoPhaseStopProvider(provider: string | null | undefined): boolean {
  return provider === 'codex' || provider === 'kimi';
}

/** The entry's stop bookkeeping as the pure reconcile policy consumes it. */
function stopStateOf(entry: RunnerEntry): StopStateSnapshot {
  return {
    inFlightTurns: entry.inFlightTurns ?? 0,
    stoppedTurns: entry.stoppedTurns ?? 0,
  };
}

/**
 * Interrupt the active turn of a runner whose stop has not settled, and
 * (re)arm the hard-abort fallback in case the interrupt goes unanswered.
 * interrupt() only ever cancels the ACTIVE turn, so a stopped turn that
 * becomes active later needs its own call.
 */
function interruptStoppedTurn(mainWindow: BrowserWindow, sessionId: string, entry: RunnerEntry): void {
  if (typeof entry.handle.interrupt !== 'function') return;
  entry.handle.interrupt().catch(() => resolveStopFallback(mainWindow, sessionId, entry));
  clearStopFallbackTimer(entry);
  entry.stopFallbackAttempts = undefined;
  entry.stopFallbackTimer = setTimeout(
    () => resolveStopFallback(mainWindow, sessionId, entry),
    STOP_INTERRUPT_FALLBACK_MS
  );
  entry.stopFallbackTimer.unref?.();
}

/**
 * Drop the soft-stop hard-abort fallback. Must run whenever an entry is
 * aborted/deleted through any path so no stale timer outlives its runner.
 */
function clearStopFallbackTimer(entry: RunnerEntry): void {
  if (entry.stopFallbackTimer) {
    clearTimeout(entry.stopFallbackTimer);
    entry.stopFallbackTimer = undefined;
  }
}

// 会话状态映射（包含 pending permissions）
const sessionStates = new Map<string, SessionState>();

// ── Claude runner pool ───────────────────────────────────────────────────────
// Claude runners stay alive between turns (streaming-input reuse) so follow-up
// messages skip the CLI cold start + resume replay. Idle runners are reaped on
// a timer per the policy in claude-runner-pool.ts.

const CLAUDE_RUNNER_REAP_INTERVAL_MS = 60_000;
let claudeRunnerReapTimer: NodeJS.Timeout | null = null;

function snapshotClaudeRunners(): ClaudeRunnerSnapshot[] {
  const snapshots: ClaudeRunnerSnapshot[] = [];
  for (const [sessionId, entry] of runnerHandles) {
    // Claude runners plus every speculative runner: a prewarm the user never
    // sent to must not hold its process forever. Idle non-claude runners the
    // user actually used keep their handle for connection reuse.
    if (entry.provider !== 'claude' && entry.prewarmed !== true) continue;
    snapshots.push({
      sessionId,
      inFlightTurns: entry.inFlightTurns ?? 0,
      lastTurnEndedAt: entry.lastTurnEndedAt,
      hasPendingPermissions:
        (sessionStates.get(sessionId)?.pendingPermissions.size ?? 0) > 0,
      hasBackgroundWork: hasClaudeBackgroundWork(entry),
      prewarmed: entry.prewarmed === true,
    });
  }
  return snapshots;
}

function hasClaudeBackgroundWork(entry: RunnerEntry): boolean {
  return (entry.runningBackgroundTasks ?? 0) > 0;
}

/** A runner that retires as soon as its last turn lands; its tasks die with it. */
function claudeRunnerRetiresWhenDrained(entry: RunnerEntry): boolean {
  return !!(entry.doomed || entry.staleConfig || entry.autoApprove);
}

/** Whether a live runner holds a task that will wake this session when it ends. */
function hasSessionBackgroundWork(sessionId: string): boolean {
  const entry = runnerHandles.get(sessionId);
  return !!entry && !claudeRunnerRetiresWhenDrained(entry) && hasClaudeBackgroundWork(entry);
}

function sweepIdleClaudeRunners(): void {
  const victims = selectClaudeRunnersToReap(snapshotClaudeRunners(), Date.now());
  for (const sessionId of victims) {
    const entry = runnerHandles.get(sessionId);
    // Re-check liveness: a turn may have been dispatched since the snapshot.
    if (!entry || (entry.provider !== 'claude' && entry.prewarmed !== true)) continue;
    if ((entry.inFlightTurns ?? 0) > 0 || hasClaudeBackgroundWork(entry)) continue;
    entry.handle.abort();
    runnerHandles.delete(sessionId);
  }
}

function ensureClaudeRunnerReaper(): void {
  if (claudeRunnerReapTimer) return;
  claudeRunnerReapTimer = setInterval(sweepIdleClaudeRunners, CLAUDE_RUNNER_REAP_INTERVAL_MS);
  claudeRunnerReapTimer.unref?.();
}

function stopClaudeRunnerReaper(): void {
  if (claudeRunnerReapTimer) {
    clearInterval(claudeRunnerReapTimer);
    claudeRunnerReapTimer = null;
  }
}

/**
 * Config/workspace changes invalidate the environment a live runner captured
 * at spawn (API keys, endpoints, MCP servers, cwd). Idle
 * runners are killed immediately; busy ones are doomed and reaped at their
 * next `result` so they can never serve another turn with stale state.
 */
function flushClaudeRunners(sessionId?: string): void {
  for (const [id, entry] of runnerHandles) {
    if (entry.provider !== 'claude') continue;
    if (sessionId && id !== sessionId) continue;
    if ((entry.inFlightTurns ?? 0) > 0) {
      entry.doomed = true;
    } else {
      entry.handle.abort();
      runnerHandles.delete(id);
    }
  }
}

/**
 * A kept-alive Claude runner has no turn left in flight (its last result
 * landed, or Stop withdrew the prompts still queued). A doomed, staleConfig
 * or automation runner retires now; any other stays warm for the next send.
 */
function finishDrainedClaudeRunner(sessionId: string, entry: RunnerEntry): void {
  if (claudeRunnerRetiresWhenDrained(entry)) {
    clearStopFallbackTimer(entry);
    entry.handle.abort();
    runnerHandles.delete(sessionId);
  } else {
    entry.lastTurnEndedAt = Date.now();
    sweepIdleClaudeRunners();
  }
  // Close the latency window only when the live runner has drained its LAST
  // turn — clearing on every result would delete a fast follow-up's fresh
  // window (dispatched after this turn's first output, before its result)
  // before it can log. A no-output stop/interrupt still lands a result and
  // drains, so a wedged window is released here too.
  clearClaudeTurnMetrics(sessionId);
}

/**
 * Claude prompts sent into a busy runner, not stored yet: a prompt's place in
 * history is where the CLI actually took it (folded into the running turn,
 * opening a turn, or joining a batch), so it is stored when the runner
 * reports that — or never, if Stop withdrew it or the runner went away first
 * (Claude never read it; it goes back to the composer queue). Keyed by the
 * prompt's id, independent of the runner entry that sent it.
 */
const deferredClaudePrompts = new Map<string, {
  sessionId: string;
  /** What the transcript shows (absent for a hidden /goal prompt). */
  message?: Extract<StreamMessage, { type: 'user_prompt' }>;
  /** How it looked in the composer, to hand it back. */
  draft?: WithdrawnPrompt;
}>();

/** The pending prompts of a session, in send order (history shows them at its end until stored). */
function deferredClaudePromptsOf(sessionId: string): StreamMessage[] {
  return [...deferredClaudePrompts.values()].flatMap((item) => (item.sessionId === sessionId && item.message ? [item.message] : []));
}

/**
 * The CLI took a prompt sent into a busy runner: store it here, in stream
 * order — before its host echo and anything of its turn. One folded into the
 * running turn or joining a batch is a steer of that turn; one that opened a
 * turn is that turn's ordinary opening prompt.
 */
function storeStartedClaudePrompt(
  mainWindow: BrowserWindow,
  sessionId: string,
  started: { promptId: string; mode: 'folded' | 'opened' | 'joined' }
): void {
  const deferred = deferredClaudePrompts.get(started.promptId);
  if (!deferred || deferred.sessionId !== sessionId) return;
  deferredClaudePrompts.delete(started.promptId);
  // A queued prompt only now starts or joins a turn. The session never left
  // 'running' in between, so a report the previous turn filed after the send
  // would otherwise describe this one.
  clearTurnReport(mainWindow, sessionId);
  if (!deferred.message) return;
  const steer = started.mode !== 'opened';
  const { steer: _steer, ...ordinary } = deferred.message;
  const startedAt = claudeSortKey(sessionId);
  sessions.addMessage(sessionId, { ...ordinary, ...(steer ? { steer: true } : {}), startedAt }, { sortKey: startedAt });
  broadcast(mainWindow, { type: 'stream.prompt_started', payload: { sessionId, promptId: started.promptId, steer, startedAt } });
}

/**
 * Claude prompts the CLI will never take: Stop withdrew them (settled from
 * the CLI's own frame, in stream order), or the runner went away with them
 * still queued. They were never stored. Settle the ones this runner still
 * counts in its turn ledger (counted, and stopped, at dispatch) and hand the
 * visible ones back to the composer queue.
 */
function settleWithdrawnClaudePrompts(
  mainWindow: BrowserWindow,
  sessionId: string,
  handle: RunnerHandle,
  promptIds: string[]
): void {
  promptIds = promptIds.filter((id) => deferredClaudePrompts.get(id)?.sessionId === sessionId);
  if (promptIds.length === 0) return;
  const prompts = promptIds.flatMap((id) => {
    const draft = deferredClaudePrompts.get(id)?.draft;
    deferredClaudePrompts.delete(id);
    return draft ? [draft] : [];
  });
  const entry = runnerHandles.get(sessionId);
  if (entry && entry.handle === handle) {
    const counted = new Set(entry.pendingTurnPrompts?.flatMap((item) => (item.promptId ? [item.promptId] : [])));
    const settled = new Set(promptIds.filter((id) => counted.has(id)));
    if (settled.size > 0) {
      const ledger = withdrawClaudePrompts(
        { inFlightTurns: entry.inFlightTurns ?? 0, stoppedTurns: entry.stoppedTurns ?? 0 },
        settled.size
      );
      entry.inFlightTurns = ledger.inFlightTurns;
      entry.stoppedTurns = ledger.stoppedTurns || undefined;
      entry.pendingTurnPrompts = entry.pendingTurnPrompts?.filter((item) => !item.promptId || !settled.has(item.promptId));
      if (entry.inFlightTurns === 0) {
        clearStopFallbackTimer(entry);
        entry.stopFallbackAttempts = undefined;
        finishDrainedClaudeRunner(sessionId, entry);
      }
    }
  }
  broadcast(mainWindow, { type: 'stream.prompts_withdrawn', payload: { sessionId, promptIds, prompts } });
}

/** Retire DeepSeek runtimes that captured an older per-workspace MCP graph. */
function flushDeepseekRunners(): void {
  for (const [id, entry] of runnerHandles) {
    if (entry.provider !== 'deepseek') continue;
    if (sessions.getSession(id)?.status === 'running') {
      entry.doomed = true;
    } else {
      entry.handle.abort();
      runnerHandles.delete(id);
    }
  }
}

/**
 * Providers whose runtime is handed the Computer use tools when it starts
 * (an MCP entry, or custom tools) and keeps that list for its whole life.
 * OpenCode's shared server refreshes once its last bound session drains.
 * Bubble takes its tools per turn. Codex uses its own client.
 */
const COMPUTER_USE_FIXED_AT_START: ReadonlySet<string> = new Set([
  'claude', 'deepseek', 'devin', 'grok', 'mimo', 'minimax', 'opencode', 'pi', 'qoder',
]);

/**
 * The Computer use switch or its driver changed: runtimes that were started
 * with the other answer are retired, so each session's next turn starts one
 * with the tools it should have now. A session in the middle of a turn keeps
 * its runtime until the turn ends. The gateway checks the switch on every call.
 */
function flushComputerUseRunners(): void {
  for (const [id, entry] of runnerHandles) {
    if (!COMPUTER_USE_FIXED_AT_START.has(entry.provider)) continue;
    const running = entry.provider === 'claude'
      ? (entry.inFlightTurns ?? 0) > 0
      : sessions.getSession(id)?.status === 'running';
    if (running) {
      entry.doomed = true;
      continue;
    }
    clearStopFallbackTimer(entry);
    if (entry.handle.dispose) entry.handle.dispose();
    else entry.handle.abort();
    runnerHandles.delete(id);
  }
}

/**
 * Retire a session's kept-alive runner regardless of provider. Every provider
 * keeps its handle between turns (connection reuse) and every live session is
 * bound to the cwd it started with, so a workspace change (handoff, worktree
 * move) must drop the handle for ALL providers — flushing only Claude would
 * let a Codex/OpenCode/Kimi/Grok/Pi runner serve the next turn against the
 * old checkout. Callers gate on DB status, so the handle is idle; a Claude
 * runner with an in-flight turn (defensive) is doomed like flushClaudeRunners.
 */
const staleProjectSourceSessions = new Set<string>();

function retireSessionRunner(sessionId: string, force = false): void {
  const entry = runnerHandles.get(sessionId);
  if (!entry) return;
  if (!force && entry.provider === 'claude' && (entry.inFlightTurns ?? 0) > 0) {
    entry.doomed = true;
    return;
  }
  clearStopFallbackTimer(entry);
  // A forced retire may cut a turn short: whatever that runner still emits
  // while it tears down is no longer this session's.
  if (force) userStoppedRunnerHandles.add(entry.handle);
  entry.handle.abort();
  runnerHandles.delete(sessionId);
}

function isPathAtOrUnder(child: string, root: string): boolean {
  try {
    const rel = relative(resolve(root), resolve(child));
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
  } catch {
    return false;
  }
}

/**
 * Retire every kept-alive runner (any provider, any session) anchored at or
 * inside `dirPath`. Used when a directory runners spawned in is deleted —
 * worktree apply/discard force-remove the checkout even when sibling sessions
 * still point at it — so a live process would otherwise linger on a dead cwd.
 * Runners of RUNNING sessions are never touched: aborting one mid-turn would
 * strand the session as 'running' with no terminal event. Callers block on
 * running siblings up front; this guard covers races.
 */
function retireRunnersUnderPath(dirPath: string): void {
  for (const [sessionId, entry] of Array.from(runnerHandles.entries())) {
    if (!entry.cwd || !isPathAtOrUnder(entry.cwd, dirPath)) continue;
    if (sessions.getSession(sessionId)?.status === 'running') continue;
    retireSessionRunner(sessionId);
  }
}

/**
 * A RUNNING session (other than `excludedSessionId`) whose checkout sits at
 * or under `dirPath`, or null. Deleting a directory under a running agent
 * corrupts its turn — callers must block the operation instead.
 */
function findRunningSessionUnderPath(
  dirPath: string,
  excludedSessionId?: string | null
): NonNullable<ReturnType<typeof sessions.getSession>> | null {
  for (const row of sessions.listRunningSessions()) {
    if (excludedSessionId && row.id === excludedSessionId) continue;
    const rowCwd = row.worktree_path || row.cwd;
    if (rowCwd && isPathAtOrUnder(rowCwd, dirPath)) return row;
  }
  return null;
}

/**
 * The working directory a runner for this session would spawn with — the
 * same fallback startRunner applies for DM sessions. Reuse decisions compare
 * against this so a session whose workspace moved never reuses a live runner
 * bound to the old checkout.
 */
function effectiveRunnerCwd(
  session: NonNullable<ReturnType<typeof sessions.getSession>>
): string | null {
  if (session.conversation_scope === 'dm' && !session.cwd) {
    return getDirectMessageRuntimeCwd();
  }
  return session.cwd || null;
}

const runnerGenerations = new WeakMap<object, number>();
let runnerGenerationCount = 0;

/** A number that names one runner handle: a session whose runner was rebuilt gets another. */
function runnerGeneration(handle: object): number {
  let generation = runnerGenerations.get(handle);
  if (generation === undefined) {
    generation = ++runnerGenerationCount;
    runnerGenerations.set(handle, generation);
  }
  return generation;
}

// 获取或创建会话状态
function getSessionState(sessionId: string): SessionState {
  let state = sessionStates.get(sessionId);
  if (!state) {
    state = { pendingPermissions: new Map() };
    sessionStates.set(sessionId, state);
  }
  return state;
}

// 广播事件到渲染进程
function sendSessionReply(win: BrowserWindow, event: ServerEvent): void {
  if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('server-event', JSON.stringify(event));
}

type HostPermissionRequest = {
  toolName: string;
  input: import('../shared/types').PermissionRequestInput;
  label: string;
  timeoutMs: number;
  idPrefix: string;
  signal?: AbortSignal;
};

/**
 * Ask the user through the session's permission card for something a host
 * tool does (browser navigation, a simulator device). Resolves true when
 * allowed; rejects when the card times out or the call is cancelled.
 */
function requestHostPermission(
  mainWindow: BrowserWindow,
  sessionId: string,
  request: HostPermissionRequest
): Promise<boolean> {
  return requestHostPermissionResult(mainWindow, sessionId, request).then((result) => result.behavior === 'allow');
}

/** The same card, with the user's whole answer (Computer use reads the "until revoked" choice from it). */
function requestHostPermissionResult(
  mainWindow: BrowserWindow,
  sessionId: string,
  request: HostPermissionRequest
): Promise<PermissionResult> {
  const { signal } = request;
  return new Promise<PermissionResult>((resolve, reject) => {
    const toolUseId = `${request.idPrefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const state = getSessionState(sessionId);
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      state.pendingPermissions.delete(toolUseId);
    };
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      callback();
    };
    const dismiss = () => {
      broadcast(mainWindow, {
        type: 'permission.dismissed',
        payload: { sessionId, toolUseId },
      });
    };
    const onAbort = () =>
      finish(() => {
        dismiss();
        reject(new Error(`${request.label} was cancelled.`));
      });
    const timer = setTimeout(() => {
      finish(() => {
        dismiss();
        reject(new Error(`${request.label} timed out after ${request.timeoutMs}ms.`));
      });
    }, request.timeoutMs);
    timer.unref?.();
    state.pendingPermissions.set(toolUseId, {
      resolve: (result) => finish(() => resolve(result)),
      reject: (error) => finish(() => reject(error)),
    });
    signal?.addEventListener('abort', onAbort, { once: true });
    broadcast(mainWindow, {
      type: 'permission.request',
      payload: { sessionId, toolUseId, toolName: request.toolName, input: request.input },
    });
    if (signal?.aborted) onAbort();
  });
}

function broadcast(mainWindow: BrowserWindow, event: ServerEvent): void {
  captureRemoteEvent(event);
  captureFeishuEvent(event);
  if (event.type === 'permission.request') {
    const row = sessions.getSession(event.payload.sessionId);
    if (row && row.hidden_from_threads !== 1) notifySessionInput(row, event.payload.toolUseId, isQuestionRequest(event.payload.toolName, event.payload.input));
  }
  broadcastSessionEvent(mainWindow, event);
}

function getAutomationSnapshot() {
  return {
    automations: sessions.listAutomations(),
    recentRuns: sessions.listAutomationRuns({ limit: 100 }),
  };
}

function broadcastAutomationChanged(mainWindow: BrowserWindow): void {
  broadcast(mainWindow, {
    type: 'automation.changed',
    payload: getAutomationSnapshot(),
  });
}

// worktree ↔ local 切换后同步 renderer 的 workspace 字段（cwd/envMode/worktree*）
/**
 * After a worktree is applied or discarded: the other conversations that
 * worked in it (a sub-session sharing its parent's folder, a local fork) move
 * back to the project with the one that owned it, instead of pointing at a
 * folder that no longer exists.
 */
function moveWorktreeSharersToProject(
  mainWindow: BrowserWindow,
  sharers: ReadonlyArray<NonNullable<ReturnType<typeof sessions.getSession>>>,
  projectCwd: string | null,
): void {
  for (const sharer of sharers) {
    sessions.updateSessionWorkspace(sharer.id, {
      envMode: 'local',
      projectCwd: sharer.project_cwd || projectCwd,
      worktreePath: null,
      associatedWorktreePath: null,
      associatedWorktreeBranch: null,
      associatedWorktreeRef: null,
    });
    retireSessionRunner(sharer.id);
    broadcastSessionWorkspace(mainWindow, sharer.id);
  }
}

/** Other conversations working in this worktree. */
function sessionsSharingWorktree(worktreePath: string | null, excludedSessionId: string) {
  if (!worktreePath) return [];
  return sessions
    .listSessions()
    .filter((row) => row.id !== excludedSessionId && row.env_mode === 'worktree' && row.worktree_path === worktreePath);
}

function broadcastSessionWorkspace(mainWindow: BrowserWindow, sessionId: string): void {
  const row = sessions.getSession(sessionId);
  if (!row) return;
  broadcast(mainWindow, {
    type: 'session.status',
    payload: {
      sessionId,
      status: (row.status || 'idle') as SessionStatus,
      cwd: row.cwd || undefined,
      projectCwd: row.project_cwd || row.cwd || null,
      isChat: row.is_chat === 1,
      envMode: row.env_mode === 'worktree' ? 'worktree' : 'local',
      worktreePath: row.worktree_path || null,
      associatedWorktreePath: row.associated_worktree_path || null,
      associatedWorktreeBranch: row.associated_worktree_branch || null,
      associatedWorktreeRef: row.associated_worktree_ref || null,
      agentWorktreePath: row.agent_worktree_path || null,
      hiddenFromThreads: row.hidden_from_threads === 1,
    },
  });
}

async function emitProjectFile(
  mainWindow: BrowserWindow,
  cwd: string,
  filePath: string
): Promise<void> {
  const resolved = resolve(cwd || '.', filePath || '');
  try {
    const stat = await fsPromises.stat(resolved);
    if (!stat.isFile()) return;
    const text = await fsPromises.readFile(resolved, 'utf8');
    broadcast(mainWindow, {
      type: 'project.file',
      payload: { cwd, filePath, text, mtimeMs: stat.mtimeMs, size: stat.size, exists: true },
    });
  } catch {
    broadcast(mainWindow, {
      type: 'project.file',
      payload: { cwd, filePath, text: '', mtimeMs: 0, size: 0, exists: false },
    });
  }
}

function scheduleProjectFile(mainWindow: BrowserWindow, key: string): void {
  const entry = projectFileWatchers.get(key);
  if (!entry) return;
  if (entry.timer) {
    clearTimeout(entry.timer);
  }
  entry.timer = setTimeout(() => {
    emitProjectFile(mainWindow, entry.cwd, entry.filePath);
  }, 150);
}

function mapGitChangeStatus(indexStatus: string, workStatus: string): {
  status: 'M' | 'A' | 'D' | 'R' | '?';
  staged: boolean;
} {
  if (indexStatus === '?' && workStatus === '?') {
    return { status: '?', staged: false };
  }

  // Prefer the worktree state when present so mixed porcelain states like AM/RM
  // still surface as modified in the Changes panel.
  if (workStatus === 'D') {
    return { status: 'D', staged: false };
  }
  if (workStatus === 'R') {
    return { status: 'R', staged: false };
  }
  if (workStatus === 'M') {
    return { status: 'M', staged: false };
  }

  if (indexStatus === 'D') {
    return { status: 'D', staged: workStatus === ' ' };
  }
  if (indexStatus === 'R') {
    return { status: 'R', staged: workStatus === ' ' };
  }
  if (indexStatus === 'M') {
    return { status: 'M', staged: workStatus === ' ' };
  }
  if (indexStatus === 'A') {
    return { status: 'A', staged: workStatus === ' ' };
  }

  return { status: 'M', staged: false };
}

function toGitChangeEntries(
  records: GitStatusRecord[]
): Array<{ filePath: string; status: 'M' | 'A' | 'D' | 'R' | '?'; staged: boolean }> {
  return records.map((record) => ({
    filePath: record.filePath,
    ...mapGitChangeStatus(record.index, record.worktree),
  }));
}

/** A diff for reading, not for applying: past the size bound, its start is enough. */
async function readGitDiffStart(cwd: string, args: string[], maxBuffer: number): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', args, { cwd, timeout: 10000, maxBuffer });
    return stdout;
  } catch (error) {
    if ((error as { code?: unknown }).code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw error;
    return String((error as { stdout?: unknown }).stdout ?? '');
  }
}

const execFileAsync = promisify(execFile);
const GIT_PATCH_MAX_BUFFER_BYTES = 16 * 1024 * 1024;
const GIT_PATCH_MAX_CHARS = 8 * 1024 * 1024;

// ── "Open with" (macOS Launch Services) ─────────────────────────────────────

interface OpenWithApp {
  name: string;
  appPath: string;
  iconDataUrl: string | null;
}

const computerUseAppIconByQuery = new Map<string, string | null>();
// App icons are stable per bundle path; cache the data URLs so repeated
// dropdown opens don't re-decode .icns files.
const openWithIconCache = new Map<string, string | null>();

// Query Launch Services for every app that can open `targetPath`, default
// first. For text-like files a second query against a plain-text probe file
// separates real editors from extension-collision handlers (see
// open-with-ranking.ts). URLsForApplicationsToOpenURL requires macOS 12+; on
// older systems the JXA throws and the caller degrades to an empty list. The
// paths are passed via argv ($.NSProcessInfo arguments), never interpolated
// into the script.
async function queryLaunchServicesApps(
  targetPath: string
): Promise<{ fileApps: string[]; textApps: string[] }> {
  const script = `
    ObjC.import('AppKit');
    function run(argv) {
      const ws = $.NSWorkspace.sharedWorkspace;
      const collect = (path, includeDefault) => {
        if (!path) return [];
        const url = $.NSURL.fileURLWithPath(path);
        const ordered = [];
        const seen = {};
        const push = (p) => { if (p && !seen[p]) { seen[p] = true; ordered.push(p); } };
        if (includeDefault) {
          const def = ws.URLForApplicationToOpenURL(url);
          if (def && !def.isNil()) push(def.path.js);
        }
        const arr = ws.URLsForApplicationsToOpenURL(url);
        if (arr && !arr.isNil()) {
          for (let i = 0; i < arr.count; i++) push(arr.objectAtIndex(i).path.js);
        }
        return ordered;
      };
      return JSON.stringify({
        fileApps: collect(argv[0], true),
        textApps: collect(argv[1], false),
      });
    }
  `;

  let probePath = '';
  if (isTextLikeForOpenWith(targetPath)) {
    probePath = join(tmpdir(), 'aegis-open-with-probe.txt');
    try {
      await fsPromises.writeFile(probePath, '', { flag: 'wx' });
    } catch {
      // Already exists (or unwritable — the query then degrades gracefully).
    }
  }

  const { stdout } = await execFileAsync(
    'osascript',
    ['-l', 'JavaScript', '-e', script, targetPath, probePath],
    { timeout: 5000, maxBuffer: 1024 * 1024 }
  );
  const parsed = JSON.parse(stdout.trim() || '{}') as {
    fileApps?: unknown;
    textApps?: unknown;
  };
  const asPaths = (value: unknown): string[] =>
    Array.isArray(value)
      ? value.filter((p): p is string => typeof p === 'string' && !!p)
      : [];
  return { fileApps: asPaths(parsed.fileApps), textApps: asPaths(parsed.textApps) };
}

// Electron's app.getFileIcon resolves icons by file EXTENSION, so on macOS
// every .app bundle yields the same generic icon. Render the real per-app
// icons through NSWorkspace.iconForFile instead — one osascript call extracts
// the whole batch as 32pt PNGs (covers .icns and Assets.car apps alike).
async function extractAppIconDataUrls(appPaths: string[]): Promise<void> {
  const pending = appPaths.filter((appPath) => !openWithIconCache.has(appPath));
  if (pending.length === 0) return;

  const script = `
    ObjC.import('AppKit');
    function run(argv) {
      const outDir = argv[0];
      const written = [];
      for (let i = 1; i < argv.length; i++) {
        let out = null;
        try {
          const img = $.NSWorkspace.sharedWorkspace.iconForFile(argv[i]);
          const small = $.NSImage.alloc.initWithSize($.NSMakeSize(32, 32));
          small.lockFocus;
          img.drawInRectFromRectOperationFraction(
            $.NSMakeRect(0, 0, 32, 32), $.NSZeroRect, $.NSCompositingOperationSourceOver, 1.0);
          small.unlockFocus;
          const rep = $.NSBitmapImageRep.imageRepWithData(small.TIFFRepresentation);
          const png = rep.representationUsingTypeProperties(4 /* PNG */, $.NSDictionary.dictionary);
          const file = outDir + '/' + (i - 1) + '.png';
          if (png && !png.isNil() && png.writeToFileAtomically(file, true)) out = file;
        } catch (e) { out = null; }
        written.push(out);
      }
      return JSON.stringify(written);
    }
  `;

  let outDir: string | null = null;
  let files: (string | null)[] = [];
  try {
    outDir = await fsPromises.mkdtemp(join(tmpdir(), 'aegis-open-with-'));
    const { stdout } = await execFileAsync(
      'osascript',
      ['-l', 'JavaScript', '-e', script, outDir, ...pending],
      { timeout: 10000, maxBuffer: 1024 * 1024 }
    );
    const parsed = JSON.parse(stdout.trim() || '[]');
    files = Array.isArray(parsed) ? parsed : [];
  } catch {
    files = [];
  }

  try {
    await Promise.all(
      pending.map(async (appPath, i) => {
        let dataUrl: string | null = null;
        const file = typeof files[i] === 'string' ? files[i] : null;
        if (file) {
          try {
            const png = await fsPromises.readFile(file);
            dataUrl = `data:image/png;base64,${png.toString('base64')}`;
          } catch {
            dataUrl = null;
          }
        }
        if (!dataUrl) {
          // Fallback: .icns extraction via sips (misses Assets.car-only apps).
          dataUrl = (await getNativeIconDataUrl(appPath)) ?? null;
        }
        openWithIconCache.set(appPath, dataUrl);
      })
    );
  } finally {
    if (outDir) {
      void fsPromises.rm(outDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

// The dropdown shows at most a handful of apps; don't extract icons for the
// long tail Launch Services returns.
const OPEN_WITH_APP_LIMIT = 8;

async function listOpenWithApps(targetPath: string): Promise<OpenWithApp[]> {
  const { fileApps, textApps } = await queryLaunchServicesApps(targetPath);
  const appPaths = rankOpenWithAppPaths({ fileApps, textApps, limit: OPEN_WITH_APP_LIMIT });
  await extractAppIconDataUrls(appPaths);
  return appPaths.map((appPath) => ({
    name: openWithDisplayName(appPath),
    appPath,
    iconDataUrl: openWithIconCache.get(appPath) ?? null,
  }));
}

function parseGitNumstat(stdout: string): { insertions: number; deletions: number } {
  let insertions = 0;
  let deletions = 0;

  for (const line of stdout.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const [addedRaw, removedRaw] = trimmed.split('\t');
    const added = Number(addedRaw);
    const removed = Number(removedRaw);

    if (Number.isFinite(added)) {
      insertions += added;
    }
    if (Number.isFinite(removed)) {
      deletions += removed;
    }
  }

  return { insertions, deletions };
}

function normalizeGitPatchScope(value: unknown): GitPatchScope {
  if (
    value === 'working-tree' ||
    value === 'unstaged' ||
    value === 'staged' ||
    value === 'branch'
  ) {
    return value;
  }
  return 'working-tree';
}

function normalizePatchResult(
  scope: GitPatchScope,
  patch: string,
  repoRoot: string | null,
  baseRef?: string | null,
  incomplete = false
): GitPatchResult {
  const truncated = incomplete || patch.length > GIT_PATCH_MAX_CHARS;
  return {
    ok: true,
    error: null,
    scope,
    patch: truncated
      ? `${patch.slice(0, GIT_PATCH_MAX_CHARS)}\n\ndiff --git a/.aegis-truncated b/.aegis-truncated\n--- a/.aegis-truncated\n+++ b/.aegis-truncated\n@@ -1 +1 @@\n-Patch truncated.\n+Patch truncated. Narrow the review scope to inspect the remaining changes.\n`
      : patch,
    repoRoot,
    baseRef,
    truncated,
  };
}

async function runGitDiff(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync(
    'git',
    ['-c', 'core.quotepath=false', 'diff', '--no-color', '--no-ext-diff', '--unified=3', ...args],
    {
      cwd,
      timeout: 15000,
      maxBuffer: GIT_PATCH_MAX_BUFFER_BYTES,
    }
  );
  return stdout;
}

function humanizeCommitTarget(value: string): string {
  return value
    .replace(/\.[^.]+$/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_]+/g, ' ')
    .replace(/\b(ui|ipc|api|pr|md|tsx?|jsx?)\b/gi, (match) => match.toUpperCase())
    .toLowerCase()
    .trim();
}

function inferCommitTarget(files: string[], diffText: string): string {
  const haystack = `${files.join('\n')}\n${diffText}`.toLowerCase();

  if (/generate[-\s]?commit[-\s]?message|gitgeneratecommitmessage/.test(haystack)) {
    return 'commit message generation';
  }
  if (/commit/.test(haystack) && /dialog|modal|textarea|commit changes/.test(haystack)) {
    return 'commit dialog';
  }
  if (haystack.includes('foldertreeview')) return 'folder tree';
  if (haystack.includes('projecttreepanel')) return 'project tree';
  if (haystack.includes('promptinput')) return 'composer';
  if (haystack.includes('settings')) return 'settings';
  if (haystack.includes('browserpanel')) return 'browser panel';

  const componentPath = files.find((filePath) => filePath.includes('/components/'));
  if (componentPath) {
    return humanizeCommitTarget(basename(componentPath));
  }

  if (files.every((filePath) => /\.(md|mdx|txt)$/i.test(filePath))) return 'docs';
  if (files.every((filePath) => /\.(test|spec)\.[jt]sx?$/i.test(filePath) || filePath.includes('__tests__'))) {
    return 'tests';
  }
  if (files.every((filePath) => /\.(css|scss|sass|less)$/i.test(filePath))) return 'styles';
  if (files.some((filePath) => filePath.startsWith('src/ui/'))) return 'UI';
  if (files.some((filePath) => filePath.startsWith('src/electron/'))) return 'electron';
  if (files.length === 1) return humanizeCommitTarget(basename(files[0]));

  return 'project files';
}

function inferCommitType(entries: Array<{ filePath: string; status: string }>, diffText: string): string {
  const files = entries.map((entry) => entry.filePath);
  const lowerDiff = diffText.toLowerCase();

  if (files.length > 0 && files.every((filePath) => /\.(md|mdx|txt)$/i.test(filePath))) return 'docs';
  if (
    files.length > 0 &&
    files.every((filePath) => /\.(test|spec)\.[jt]sx?$/i.test(filePath) || filePath.includes('__tests__'))
  ) {
    return 'test';
  }
  if (files.length > 0 && files.every((filePath) => /\.(css|scss|sass|less)$/i.test(filePath))) return 'style';
  if (/generate[-\s]?commit[-\s]?message|gitgeneratecommitmessage/.test(`${files.join('\n')}\n${lowerDiff}`)) {
    return 'feat';
  }
  if (entries.some((entry) => entry.status === '?' || entry.status === 'A')) return 'feat';
  if (lowerDiff.includes('classname') && /text-\[|font-|px-|py-|rounded-|gap-/.test(diffText)) return 'style';
  if (/fix|bug|error|failed|failure|crash|overflow|covered|invalid|missing|permission/.test(lowerDiff)) return 'fix';
  if (files.some((filePath) => /(^|\/)(package-lock\.json|package\.json|tsconfig\.json|vite\.config\.ts)$/.test(filePath))) {
    return 'chore';
  }

  return 'chore';
}

function trimCommitSubject(subject: string): string {
  const clean = subject.replace(/[.!?。！？]+$/g, '').trim();
  if (clean.length <= 72) return clean;
  return clean.slice(0, 72).replace(/\s+\S*$/, '').replace(/[.!?。！？]+$/g, '').trim();
}

function generateCommitMessageFromGitChanges(
  entries: Array<{ filePath: string; status: string }>,
  diffText: string
): string {
  const files = entries.map((entry) => entry.filePath);
  const type = inferCommitType(entries, diffText);
  const target = inferCommitTarget(files, diffText);
  const verbByType: Record<string, string> = {
    feat: 'add',
    fix: 'fix',
    refactor: 'refactor',
    chore: 'update',
    style: 'adjust',
    docs: 'update',
    test: 'update',
  };
  const verb = verbByType[type] || 'update';

  return trimCommitSubject(`${type}: ${verb} ${target}`);
}

/** owner/repo of a session's origin remote, looked up once per session and cwd. */
const sessionGitHubRepos = new Map<string, Promise<string | null>>();
function sessionGitHubRepo(sessionId: string): Promise<string | null> {
  const session = sessions.getSession(sessionId);
  const cwd = session?.worktree_path || session?.cwd || session?.project_cwd;
  if (!cwd) return Promise.resolve(null);
  const key = `${sessionId}\n${cwd}`;
  let repo = sessionGitHubRepos.get(key);
  if (!repo) {
    repo = getGitOriginRemote(cwd).then((remote) => {
      const parsed = remote ? parseGitHubRepoFromRemote(remote) : null;
      return parsed ? `${parsed.owner}/${parsed.repo}` : null;
    });
    sessionGitHubRepos.set(key, repo);
  }
  return repo;
}

async function getGitOriginRemote(cwd: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('git', ['remote', 'get-url', 'origin'], {
      cwd,
      timeout: 5000,
    });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

async function getGitUpstreamRef(cwd: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(
      'git',
      ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'],
      {
        cwd,
        timeout: 5000,
      }
    );
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

async function getGitAheadBehindCounts(
  cwd: string,
  upstreamRef: string | null
): Promise<{ aheadCount: number; behindCount: number }> {
  if (!upstreamRef) {
    return { aheadCount: 0, behindCount: 0 };
  }

  try {
    const { stdout } = await execFileAsync('git', ['rev-list', '--left-right', '--count', `HEAD...${upstreamRef}`], {
      cwd,
      timeout: 5000,
    });
    const [aheadRaw, behindRaw] = stdout.trim().split('\t');
    return {
      aheadCount: Number(aheadRaw) || 0,
      behindCount: Number(behindRaw) || 0,
    };
  } catch {
    return { aheadCount: 0, behindCount: 0 };
  }
}

async function getGitDefaultBranch(cwd: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('git', ['symbolic-ref', 'refs/remotes/origin/HEAD', '--short'], {
      cwd,
      timeout: 5000,
    });
    const fullRef = stdout.trim();
    const slashIndex = fullRef.indexOf('/');
    return slashIndex >= 0 ? fullRef.slice(slashIndex + 1) : fullRef || null;
  } catch {
    return null;
  }
}

async function commandExists(command: string): Promise<boolean> {
  try {
    await execFileAsync(process.platform === 'win32' ? 'where' : 'which', [command], {
      timeout: 5000,
    });
    return true;
  } catch {
    return false;
  }
}

// A shell command can be claimed by a different editor: Cursor's "install
// 'code' command" points /usr/local/bin/code into Cursor.app, which would make
// VS Code look installed after it was removed. When the command resolves into
// an app bundle, that bundle must be one of the candidate's own apps.
async function commandBelongsToCandidate(command: string, candidate: EditorCandidate): Promise<boolean> {
  if (process.platform !== 'darwin') return commandExists(command);
  let resolved: string;
  try {
    const { stdout } = await execFileAsync('which', [command], { timeout: 5000 });
    const commandPath = stdout.trim().split('\n')[0];
    if (!commandPath) return false;
    resolved = await fsPromises.realpath(commandPath);
  } catch {
    return false;
  }
  const bundle = resolved.match(/\/([^/]+)\.app\//)?.[1];
  if (!bundle || !candidate.appNames?.length) return true;
  return candidate.appNames.includes(bundle);
}

interface EditorCandidate {
  id: EnvironmentEditorId;
  label: string;
  appNames?: string[];
  commands?: string[];
}

const EDITOR_CANDIDATES: EditorCandidate[] = [
  { id: 'cursor', label: 'Cursor', appNames: ['Cursor'], commands: ['cursor'] },
  { id: 'vscode', label: 'VS Code', appNames: ['Visual Studio Code'], commands: ['code'] },
  { id: 'windsurf', label: 'Windsurf', appNames: ['Windsurf'], commands: ['windsurf'] },
  { id: 'zed', label: 'Zed', appNames: ['Zed'], commands: ['zed'] },
  { id: 'trae', label: 'Trae', appNames: ['Trae'], commands: ['trae'] },
  { id: 'intellij', label: 'IntelliJ IDEA', appNames: ['IntelliJ IDEA', 'IntelliJ IDEA CE'], commands: ['idea'] },
  { id: 'webstorm', label: 'WebStorm', appNames: ['WebStorm'], commands: ['webstorm'] },
  { id: 'sublime', label: 'Sublime Text', appNames: ['Sublime Text'], commands: ['subl'] },
  { id: 'xcode', label: 'Xcode', appNames: ['Xcode'], commands: ['xed'] },
  { id: 'terminal', label: 'Terminal', appNames: ['Terminal'] },
  { id: 'iterm', label: 'iTerm2', appNames: ['iTerm'] },
  { id: 'ghostty', label: 'Ghostty', appNames: ['Ghostty'] },
  { id: 'warp', label: 'Warp', appNames: ['Warp'] },
];

function getDarwinAppPath(appName: string): string | null {
  if (process.platform !== 'darwin') return null;
  const candidates = [
    `/Applications/${appName}.app`,
    join(homedir(), 'Applications', `${appName}.app`),
    // System apps (Terminal.app lives under /System/Applications/Utilities).
    `/System/Applications/${appName}.app`,
    `/System/Applications/Utilities/${appName}.app`,
  ];
  return candidates.find((appPath) => existsSync(appPath)) ?? null;
}

function isSafeComputerUseAppQuery(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 80) return false;
  if (trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('\0') || trimmed.includes('\n')) {
    return false;
  }
  return true;
}

function looksLikeBundleId(value: string): boolean {
  return value.includes('.') && !value.endsWith('.app');
}

async function resolveDarwinApplicationPath(appQuery: string): Promise<string | null> {
  if (process.platform !== 'darwin' || !isSafeComputerUseAppQuery(appQuery)) return null;
  if (!looksLikeBundleId(appQuery)) {
    const known = getDarwinAppPath(appQuery);
    if (known) return known;
  }

  const script = `
    ObjC.import('AppKit');
    function run(argv) {
      const query = argv[0];
      const ws = $.NSWorkspace.sharedWorkspace;
      try {
        const url = ws.URLForApplicationWithBundleIdentifier(query);
        if (url && !url.isNil()) return ObjC.unwrap(url.path);
      } catch (e) {}
      try {
        const path = ws.fullPathForApplication(query);
        if (path && !path.isNil()) return ObjC.unwrap(path);
      } catch (e) {}
      return '';
    }
  `;
  try {
    const { stdout } = await execFileAsync(
      'osascript',
      ['-l', 'JavaScript', '-e', script, appQuery],
      { timeout: 4000 }
    );
    const resolved = stdout.trim();
    if (resolved && resolved.endsWith('.app') && existsSync(resolved)) return resolved;
  } catch {
    // Fall through.
  }
  return null;
}

async function readComputerUseAppIconDataUrl(appQuery: string): Promise<string | null> {
  const key = appQuery.trim();
  if (!key) return null;
  if (computerUseAppIconByQuery.has(key)) return computerUseAppIconByQuery.get(key) ?? null;
  const appPath = await resolveDarwinApplicationPath(key);
  if (!appPath) {
    computerUseAppIconByQuery.set(key, null);
    return null;
  }
  await extractAppIconDataUrls([appPath]);
  const dataUrl = openWithIconCache.get(appPath) ?? null;
  computerUseAppIconByQuery.set(key, dataUrl);
  return dataUrl;
}

async function getNativeIconDataUrl(appPath: string | null): Promise<string | undefined> {
  if (!appPath || process.platform !== 'darwin') return undefined;

  let outputPath: string | null = null;
  try {
    const plistPath = join(appPath, 'Contents', 'Info.plist');
    const { stdout } = await execFileAsync('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleIconFile', plistPath], {
      timeout: 3000,
    });
    const iconFile = stdout.trim();
    if (!iconFile) return undefined;

    const iconFileName = iconFile.endsWith('.icns') ? iconFile : `${iconFile}.icns`;
    const iconPath = join(appPath, 'Contents', 'Resources', iconFileName);
    if (!existsSync(iconPath)) return undefined;

    outputPath = join(tmpdir(), `aegis-app-icon-${uuidv4()}.png`);
    await execFileAsync('sips', ['-s', 'format', 'png', '-z', '128', '128', iconPath, '--out', outputPath], {
      timeout: 5000,
    });
    const png = await fsPromises.readFile(outputPath);
    return `data:image/png;base64,${png.toString('base64')}`;
  } catch {
    return undefined;
  } finally {
    if (outputPath) {
      void fsPromises.unlink(outputPath).catch(() => undefined);
    }
  }
}

async function getAvailableEditorCandidate(candidate: EditorCandidate): Promise<EnvironmentEditorLauncher | null> {
  const appPath = candidate.appNames?.map(getDarwinAppPath).find((path): path is string => Boolean(path));
  const appName = candidate.appNames?.find((name) => getDarwinAppPath(name));
  const commandChecks = await Promise.all((candidate.commands ?? []).map(async (command) => ({
    command,
    available: await commandBelongsToCandidate(command, candidate),
  })));
  const command = commandChecks.find((check) => check.available)?.command;

  if (!appPath && !command) return null;

  return {
    id: candidate.id,
    label: candidate.label,
    available: true,
    appName,
    appPath,
    command,
    iconDataUrl: await getNativeIconDataUrl(appPath ?? null),
  };
}

async function getEnvironmentEditorLaunchers(): Promise<EnvironmentEditorLauncher[]> {
  const discoveredEditors = (await Promise.all(EDITOR_CANDIDATES.map(getAvailableEditorCandidate))).filter(
    (editor): editor is EnvironmentEditorLauncher => editor !== null,
  );

  const finderAppPath = process.platform === 'darwin' ? '/System/Library/CoreServices/Finder.app' : null;

  return [
    {
      id: 'finder',
      label: process.platform === 'darwin' ? 'Finder' : 'Files',
      available: true,
      appName: process.platform === 'darwin' ? 'Finder' : undefined,
      appPath: finderAppPath ?? undefined,
      iconDataUrl: await getNativeIconDataUrl(finderAppPath),
    },
    ...discoveredEditors,
  ];
}

async function openInEnvironmentEditor(input: OpenInEditorInput): Promise<{ ok: boolean; message?: string }> {
  const cwd = typeof input?.cwd === 'string' ? normalizeShellPath(input.cwd) : '';
  let editorId: string = input?.editorId || getAppPreferences().defaultEditor;
  if (!cwd || !(await isReadableDirectory(cwd))) {
    return { ok: false, message: 'Workspace path is not readable.' };
  }

  try {
    if (editorId === 'auto') {
      const launchers = await getEnvironmentEditorLaunchers();
      editorId = launchers.find(editor => editor.available && editor.id !== 'finder')?.id || 'finder';
    }
    if (editorId === 'finder') {
      shell.showItemInFolder(cwd);
      return { ok: true };
    }

    if (editorId === 'system') {
      const errMsg = await shell.openPath(cwd);
      return errMsg ? { ok: false, message: errMsg } : { ok: true };
    }

    const candidate = EDITOR_CANDIDATES.find((editor) => editor.id === editorId);
    if (!candidate) {
      return { ok: false, message: 'Unsupported editor.' };
    }

    const appName = candidate.appNames?.find((name) => getDarwinAppPath(name));
    if (appName) {
      await execFileAsync('open', ['-a', appName, cwd], { timeout: 10000 });
      return { ok: true };
    }

    // Checked again at launch: the menu may have listed this editor before
    // another app took over its shell command.
    const commandChecks = await Promise.all((candidate.commands ?? []).map(async (command) => ({
      command,
      available: await commandBelongsToCandidate(command, candidate),
    })));
    const command = commandChecks.find((check) => check.available)?.command;
    if (command) {
      await execFileAsync(command, [cwd], { timeout: 10000 });
      return { ok: true };
    }

    return { ok: false, message: `${candidate.label} is not available.` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}


// 初始化 IPC 处理器
/** App-level agent workflows (docs/collaboration/README.md): member sessions run through the normal session path. */
function setupWorkflows(mainWindow: BrowserWindow): void {
  const service = (workflowRuns = new WorkflowService({
    bridge: {
      start: (payload, onCreated) => handleSessionStart(mainWindow, payload, onCreated),
      continue: (payload) => handleSessionContinue(mainWindow, payload),
      stop: (sessionId) => handleSessionStop(mainWindow, sessionId),
      sessionCwd: (sessionId) => sessions.getSession(sessionId)?.cwd ?? null,
      isBusy: (sessionId) => sessions.getSession(sessionId)?.status === 'running',
      grantFolder: (sessionId, folder) => sessions.grantSessionFolder(sessionId, folder),
    },
    reportToParent: async (sessionId, display, prompt) => {
      // The chat session finishes whatever it is doing first.
      const deadline = Date.now() + 30 * 60_000;
      while (sessions.getSession(sessionId)?.status === 'running') {
        if (Date.now() > deadline) return false;
        await new Promise((resolve) => setTimeout(resolve, 1_000));
      }
      const session = sessions.getSession(sessionId);
      if (!session) return false;
      return handleSessionContinue(mainWindow, {
        sessionId,
        prompt: display,
        effectivePrompt: prompt,
        workflowPrompt: 'event',
        provider: (session.provider || 'claude') as AgentProvider,
      });
    },
    broadcast: (view) => {
      broadcast(mainWindow, { type: 'workflow.updated', payload: view });
      // The main bot may be waiting on the chat that started it.
      noteMainBotWorkflowChange(view.parent?.sessionId, view.status);
    },
    userDataDir: app.getPath('userData'),
    appGeneration: `${process.pid}-${Date.now()}`,
    provisionIsolated: (projectCwd, label) => provisionIsolatedWorkspace(projectCwd, label),
    applyIsolated: (sessionId) => applyIsolatedWorkspace(sessionId),
    discardIsolated: (sessionId) => discardIsolatedWorkspace(sessionId),
    modelCatalog: workflowModelCatalog,
    effortLevels: workflowEffortLevels,
  }));
  setupWorkflowIPC(service);
  // Phones see the workflows their chats started, and open their members' sessions.
  setRemoteWorkflows(service);
  // Workflow sessions are hidden from the thread list, so the board loads
  // one on demand when the user opens it in the right panel.
  ipcMainHandle('workflow-session-info', (_event, sessionId: string) => {
    if (typeof sessionId !== 'string' || !service.ownsHiddenSession(sessionId)) return null;
    const row = sessions.getSession(sessionId);
    return row ? buildSessionInfoFromRow(row, sessions.getLatestClaudeModelUsageBySession()[sessionId]) : null;
  });
  service.recoverOnStartup();

  const claimed = new Set<string>();
  setWorkflowChatEntry(async ({ callerSessionId, ...input }) => {
    // HTTP MCP calls do not say who is calling: find the session whose
    // history holds this pending call (the tool_use may land a moment later).
    let parentSessionId: string | null = null;
    let toolUseId: string | null = null;
    const deadline = Date.now() + 5_000;
    for (;;) {
      const candidates = callerSessionId ? [callerSessionId] : [...runnerHandles.keys()];
      for (const id of candidates) {
        const found = findPendingStartWorkflowCall(sessions.getSessionHistory(id), input, claimed);
        if (found) {
          parentSessionId = id;
          toolUseId = found;
          break;
        }
      }
      if (toolUseId || Date.now() >= deadline) break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    parentSessionId ??= callerSessionId;
    if (!parentSessionId) return { ok: false, error: 'Could not tell which conversation made this call. Try again.' };
    if (toolUseId) claimed.add(toolUseId);
    if (service.isWorkflowSession(parentSessionId) || getWorkflowSessionPolicy(parentSessionId)) {
      return { ok: false, error: 'A workflow member cannot start another workflow.' };
    }
    const session = sessions.getSession(parentSessionId);
    if (!session?.cwd) return { ok: false, error: 'This conversation has no project folder.' };
    const target = await workflowTargetFolder(session.cwd, input.cwd);
    if (!target.ok) return target;
    let available: string[] = [];
    try {
      available = (await getAgentRuntimeDirectory(false)).entries.filter((e) => e.state === 'ready').map((e) => e.provider);
    } catch {
      available = [];
    }
    const provider = session.provider || 'claude';
    // Claude, Codex and OpenCode keep the mode on the session; the others run
    // with the composer's current setting.
    const mode =
      provider === 'claude'
        ? session.claude_access_mode
        : provider === 'codex'
          ? session.codex_permission_mode
          : provider === 'opencode'
            ? session.opencode_permission_mode
            : service.defaultPermissionMode(provider);
    const result = await service.startFromChat({
      parent: { sessionId: parentSessionId, toolUseId, provider, fullAccess: isFullAccessMode(provider, mode), cwd: session.cwd },
      ...input,
      cwd: target.cwd,
      availableAgents: available,
    });
    if (!result.ok) return { ok: false, error: result.error };
    return {
      ok: true,
      runId: result.run.id,
      text: JSON.stringify({
        workflowId: result.run.id,
        status: result.run.status,
        cwd: target.cwd,
        note:
          'The workflow is running in the background and its progress is shown in this conversation. ' +
          'End your turn now. Fix requests and the final result will arrive as follow-up messages.',
      }),
    };
  });
}

let followUps: FollowUpService | null = null;
let workflowRuns: WorkflowService | null = null;

type RunnerSettings = Pick<
  NonNullable<ReturnType<typeof runnerHandles.get>>,
  | 'kimiPermissionMode' | 'kimiThinking' | 'grokPermissionMode' | 'grokReasoningEffort'
  | 'deepseekPermissionMode' | 'deepseekReasoningEffort' | 'devinPermissionMode' | 'devinThoughtLevel'
  | 'mimoPermissionMode' | 'mimoReasoningEffort' | 'minimaxPermissionMode' | 'minimaxThinkingEffort'
  | 'antigravityPermissionMode' | 'antigravityThoughtLevel'
  | 'qoderPermissionMode' | 'bubblePermissionMode'
>;

/**
 * What a task keeps from the session that started it, for agents other than
 * Claude: the settings stored on the session, and what its runner holds of the
 * rest (the composer sends those with each message).
 */
function providerSettingsOf(
  row: import('./types').SessionRow,
  provider: AgentProvider,
  runner: RunnerSettings | undefined,
): Partial<SessionStartPayload> {
  switch (provider) {
    case 'codex':
      return {
        codexExecutionMode: normalizeCodexExecutionMode(row.codex_execution_mode),
        codexPermissionMode: normalizeCodexPermissionMode(row.codex_permission_mode),
        codexReasoningEffort: normalizeCodexReasoningEffort(row.codex_reasoning_effort),
        codexFastMode: normalizeCodexFastMode(row.codex_fast_mode),
      };
    case 'opencode':
      return { opencodePermissionMode: normalizeOpenCodePermissionMode(row.opencode_permission_mode) };
    case 'kimi':
      return { kimiPermissionMode: runner?.kimiPermissionMode, kimiThinking: runner?.kimiThinking };
    case 'grok':
      return { grokPermissionMode: runner?.grokPermissionMode, grokReasoningEffort: runner?.grokReasoningEffort };
    case 'deepseek':
      return {
        deepseekPermissionMode: runner?.deepseekPermissionMode,
        deepseekAgentPreset: row.deepseek_agent_preset ?? undefined,
        deepseekReasoningEffort: runner?.deepseekReasoningEffort,
      };
    case 'devin':
      return { devinPermissionMode: runner?.devinPermissionMode, devinThoughtLevel: runner?.devinThoughtLevel };
    case 'mimo':
      return { mimoPermissionMode: runner?.mimoPermissionMode, mimoReasoningEffort: runner?.mimoReasoningEffort };
    case 'minimax':
      return { minimaxPermissionMode: runner?.minimaxPermissionMode, minimaxThinkingEffort: runner?.minimaxThinkingEffort };
    case 'antigravity':
      return { antigravityPermissionMode: runner?.antigravityPermissionMode, antigravityThoughtLevel: runner?.antigravityThoughtLevel };
    case 'qoder':
      return { qoderPermissionMode: runner?.qoderPermissionMode };
    case 'bubble':
      return { bubblePermissionMode: runner?.bubblePermissionMode };
    default:
      return {};
  }
}

function isPlanningSession(row: import('./types').SessionRow, runner: RunnerSettings | undefined): boolean {
  if (row.provider === 'codex') return row.codex_execution_mode === 'plan';
  return Object.values(providerSettingsOf(row, (row.provider || 'claude') as AgentProvider, runner)).includes('plan');
}

/**
 * A sub-session in the folder of the session that started it does not own
 * that worktree: applying or discarding it would take the parent's work too.
 */
function sharedWorktreeRefusal(sessionId: string): { ok: false; message: string } | null {
  const owner = followUps?.sharedWorkspaceOwner(sessionId);
  if (!owner) return null;
  const row = sessions.getSession(sessionId);
  if (row?.env_mode !== 'worktree' || !row.worktree_path) return null;
  return {
    ok: false,
    message: `This conversation shares its worktree with “${owner.title || 'the session that started it'}”. Apply or discard it from there.`,
  };
}

/** Turn-end observers: workflow members, and follow-up sessions reporting back to their parent. */
function settleWorkflowTurn(
  sessionId: string,
  status: 'completed' | 'error' | 'stopped',
  error?: string,
  options?: { handoff?: boolean },
): void {
  settleWorkflowMemberTurn(sessionId, status, error);
  // The main bot hears of its own turn ending, and of a task's it waits on.
  noteMainBotTurnEnded(sessionId, status, error, options);
  // A bot's own conversation whose context is full starts afresh before its next turn.
  noteBotTurnEnded(sessionId);
  const service = followUps;
  if (!service) return;
  try {
    service.onTurnSettled(sessionId, status, error);
  } catch (failure) {
    console.error('[follow-up] could not record a turn result:', failure);
  }
  // After the rest of this turn's teardown, so the parent reads as idle only once it is.
  setTimeout(() => {
    service.deliverAfterTurn(sessionId, status).catch((failure) => {
      console.error('[follow-up] could not deliver a result:', failure);
    });
  }, 0);
}

/**
 * The person's bots as the main bot manages them: who each is and what it is
 * working on, making one, and a task being a bot's. Read through `bots()` at
 * each call, since the bots are set up after the main bot is.
 */
function mainBotBots(): MainBotBots {
  const brief = (bot: BotInfo): MainBotBot => {
    const row = sessions.getSession(bot.sessionId);
    const provider = row?.provider || 'claude';
    const remote = remoteHostSessions();
    const working = (bots()?.tasks() ?? [])
      .filter((task) => task.botId === bot.id)
      .map((task) => sessions.getSession(task.sessionId) ?? remote.find((entry) => entry.id === task.sessionId))
      .filter((task) => task?.status === 'running')
      .map((task) => task!.title);
    return {
      id: bot.id,
      name: bot.name,
      role: bot.role,
      instructions: bot.instructions,
      agent: provider,
      agentLabel: PROVIDER_LABELS[provider] ?? provider,
      // The model set for its tasks; none set, its conversation's, as before defaults.
      model: bot.defaultModel !== null ? bot.defaultModel || null : row?.model ?? null,
      defaults: botDefaults(bot),
      sessionId: bot.sessionId,
      working,
    };
  };
  return {
    list: () => (bots()?.list() ?? []).map(brief),
    create: async (input) => {
      const service = bots();
      if (!service) return { error: 'Bots are not available.' };
      const made = await service.create({ name: input.name, role: input.role, instructions: input.instructions, provider: input.agent, madeByMainBot: { brief: input.brief } });
      return made.ok ? { bot: brief(made.bot) } : { error: made.error };
    },
    taskContext: (botId, elsewhere) => bots()?.taskContext(botId, undefined, elsewhere) ?? '',
    assign: (botId, taskId) => {
      const result = bots()?.assignTask(botId, taskId, 'aegis', { elsewhere: isRemoteSessionId(taskId) });
      if (result && !result.ok) console.error('[bots] a task could not be listed under its bot:', result.error);
    },
    ofTask: (taskId) => bots()?.ofTask(taskId)?.id ?? null,
  };
}

/**
 * The bot of an automation a bot runs, for the run the scheduler is about to
 * start: the agent and model of the bot's own conversation (never plan mode),
 * its folder, what its agent reads besides the prompt, and the run becoming a
 * task of the bot's. Read through `bots()` at each run.
 */
function automationBotRun(automation: AutomationDefinition): AutomationBotRun | { error: string } {
  const service = bots();
  const bot = automation.botId ? service?.list().find((entry) => entry.id === automation.botId) : null;
  if (!service || !bot) return { error: 'The bot that ran this automation no longer exists.' };
  if (!sessions.getSession(bot.sessionId)) return { error: `${bot.name}'s conversation no longer exists.` };
  try {
    mkdirSync(bot.folder, { recursive: true });
  } catch (failure) {
    return { error: `${bot.name}'s folder could not be made: ${failure instanceof Error ? failure.message : String(failure)}` };
  }
  return {
    options: withoutPlanMode(inheritedStartOptions(bot.sessionId, true)),
    folder: bot.folder,
    context: service.taskContext(bot.id, { automation: automation.name }),
    assign: (sessionId) => {
      const result = service.assignTask(bot.id, sessionId, 'automation', { automation: automation.name });
      if (!result.ok) console.error('[automations] a run could not be listed under its bot:', result.error);
    },
  };
}

/** Set while Aegis is moved to another agent, handoff included: a second move waits for the first. */
let mainBotSwitching = false;
let mainBotSwitchPromise: Promise<void> | null = null;
let waitingMainBotSends = 0;

/**
 * Switches Aegis (the main bot) to another agent engine in place. When the
 * engine changes and there is a conversation, the agent it leaves first
 * writes the next one a handoff in a turn of its own (handOffMainBot); one
 * that cannot (out of quota, signed out) is moved without it. Then it updates
 * the preference, retires any live idle runner on the old provider, clears its
 * thread id, and marks the main bot context so the new engine gets a recap of
 * the conversation, handoff first, on its next turn. Never modifies any user
 * local agent config.
 */
async function switchMainBotProvider(
  mainWindow: BrowserWindow,
  nextProvider: string,
  nextModel?: string | null,
): Promise<{ ok: true; session: SessionInfo | null } | { ok: false; error: string }> {
  if (!AGENT_PROVIDERS.includes(nextProvider as AgentProvider)) {
    return { ok: false, error: `"${nextProvider}" is not a supported agent.` };
  }
  const provider = nextProvider as AgentProvider;
  if (isHumanDrivenOnlyProvider(provider)) {
    return { ok: false, error: `${PROVIDER_LABELS[provider] ?? provider} only takes messages you type directly.` };
  }
  if (mainBotSwitching) {
    return { ok: false, error: 'Aegis is already switching its agent.' };
  }
  const before = mainBotSession();
  if (before && (before.status === 'running' || sessionDispatchLeases.has(before.id))) {
    return { ok: false, error: 'Wait for Aegis to finish its current reply before switching its agent.' };
  }
  mainBotSwitching = true;
  let releaseSwitch: () => void = () => {};
  mainBotSwitchPromise = new Promise<void>((resolve) => {
    releaseSwitch = resolve;
  });
  try {
    if (before && (before.provider || 'bubble') !== provider) {
      await handOffMainBot(PROVIDER_LABELS[provider] ?? provider);
    }
    return applyMainBotProvider(mainWindow, provider, nextModel);
  } finally {
    mainBotHandoffDone({ deferDeliver: waitingMainBotSends > 0 });
    mainBotSwitching = false;
    mainBotSwitchPromise = null;
    releaseSwitch();
  }
}

function applyMainBotProvider(
  mainWindow: BrowserWindow,
  provider: AgentProvider,
  nextModel?: string | null,
): { ok: true; session: SessionInfo | null } | { ok: false; error: string } {
  const existing = mainBotSession();
  setAppPreferences({ mainBotProvider: provider, mainBotAgentChosen: true });
  if (!existing) {
    return { ok: true, session: null };
  }
  const providerChanged = (existing.provider || 'bubble') !== provider;
  const resolvedModel = nextModel !== undefined
    ? (typeof nextModel === 'string' && nextModel.trim() ? nextModel.trim() : null)
    : providerChanged
      ? null
      : (existing.model ?? null);
  if (providerChanged) {
    retireSessionRunner(existing.id, true);
    sessions.clearAgentThread(existing.id);
    sessions.updateSessionProvider(existing.id, provider);
    sessions.updateSessionModel(existing.id, resolvedModel);
    if (existing.status === 'running' || existing.status === 'error') {
      sessions.updateSessionStatus(existing.id, 'idle');
    }
    const hasHistory = stripMainBotHandoffTurns(sessions.getSessionHistory(existing.id)).some((message) => message.type === 'user_prompt');
    noteMainBotProviderChanged(hasHistory);
  } else if (nextModel !== undefined) {
    sessions.updateSessionModel(existing.id, resolvedModel);
  }
  const updated = sessions.getSession(existing.id) ?? existing;
  const info = buildSessionInfoFromRow(updated);
  broadcast(mainWindow, {
    type: 'session.status',
    payload: {
      sessionId: updated.id,
      status: info.status,
      scope: normalizeSessionScope(updated.conversation_scope),
      cwd: updated.cwd || undefined,
      projectCwd: updated.project_cwd || updated.cwd || null,
      ...(updated.is_chat === 1 ? { isChat: true } : {}),
      provider: info.provider,
      model: info.model ?? '',
    },
  });
  return { ok: true, session: info };
}

/**
 * The main bot (libs/main-bot): one conversation that starts, messages and
 * stops tasks through the same entry points the composer and the phone use.
 */
function setupMainBotEntry(mainWindow: BrowserWindow): void {
  setupMainBot({
    picturesChanged: payload => broadcast(mainWindow, { type: 'stream.task_pictures', payload }),
    userDataDir: app.getPath('userData'),
    bots: mainBotBots(),
    // Answered once the session exists; the agent's startup follows. One that fails then reaches the bot as that task's turn ending in an error.
    start: (payload) =>
      startTaskSession(
        (onCreated) => handleSessionStart(mainWindow, payload, onCreated),
        (sessionId, error) => noteMainBotTurnEnded(sessionId, 'error', error),
      ),
    continue: (payload, options) =>
      handleSessionContinue(
        mainWindow,
        payload,
        options,
      ),
    stop: (sessionId, options) => handleSessionStop(mainWindow, sessionId, options?.silentHandoff === true),
    hasAgentThread: (sessionId) => {
      const row = sessions.getSession(sessionId);
      return Boolean((row && agentThreadIdOf(row)) || runnerHandles.has(sessionId));
    },
    // The same change the Change status menu makes, told to every window.
    setTaskStatus: (sessionId, status) => broadcastSessionOrganization(sessions.changeSessionOrganization({ kind: 'status', sessionId, status })),
    waitsForApproval: (sessionId) => (sessionStates.get(sessionId)?.pendingPermissions.size ?? 0) > 0,
    reportsTo: (sessionId) => followUps?.reportsTo(sessionId) ?? null,
    awaitsResults: (sessionId) => followUps?.awaitsResults(sessionId) ?? false,
    sessionsRunningWorkflow: () => workflowRuns?.sessionsWithActiveRun() ?? [],
    workflowsWaiting: () => workflowRuns?.waitingOnUser() ?? [],
    decideWorkflow: async (sessionId, start, run) => workflowRuns?.decideWaiting(sessionId, start, run) ?? { ok: false, error: 'Workflows are not available.' },
    isGitRepo: (cwd) => assertGitRepo(cwd).then(() => true, () => false),
    startExtras: async (provider, prompt, cwd) => (provider === 'codex' ? codexReferences(prompt, cwd) : {}),
    freshThread: (sessionId, entering, automatic) => startFreshAgentThread(mainWindow, sessionId, entering, automatic),
    waitOver: notifyWaitOver,
  });
  // Timers stand still while the Mac sleeps: its waits are looked at again when it wakes.
  powerMonitor.removeListener('resume', noteMainBotResume);
  powerMonitor.on('resume', noteMainBotResume);
  ipcMainHandle('main-bot-waits', async (): Promise<MainBotWaitView[]> => mainBotWaits());
  ipcMainHandle('main-bot-cancel-wait', async (_event, id: string) =>
    typeof id === 'string' ? cancelMainBotWait(id) : { ok: false as const, error: 'Bad request.' });
  ipcMainHandle('main-bot-refresh-context', async (): Promise<'done' | 'pending' | 'unavailable'> => refreshMainBotContext());
  ipcMainHandle('main-bot-open', async (): Promise<SessionInfo> => buildSessionInfoFromRow(ensureMainBotSession(getAppPreferences().mainBotProvider)));
  ipcMainHandle('main-bot-set-provider', async (_event, provider: string, model?: string | null) =>
    typeof provider === 'string'
      ? switchMainBotProvider(mainWindow, provider, model)
      : { ok: false as const, error: 'Bad request.' });
  ipcMainHandle('main-bot-session-id', async (): Promise<string | null> => mainBotSession()?.id ?? null);
  ipcMainHandle('main-bot-workflow-cards', async (): Promise<{ tasks: string[]; held: boolean }> => mainBotWorkflowCards());
  ipcMainHandle('main-bot-decide-workflow', async (_event, taskId: string, run: { id: string; revision: number }, start: boolean) =>
    typeof taskId === 'string' && typeof run?.id === 'string' && Number.isInteger(run.revision) && typeof start === 'boolean'
      ? decideMainBotWorkflowCard(taskId, { id: run.id, revision: run.revision }, start)
      : { ok: false as const, error: 'Bad request.' });
}

/**
 * Put a conversation's agent on an empty thread: the main bot's, or a bot's
 * (libs/bots), whichever agent it runs on. The conversation stays as the
 * person sees it, with a line where the agent's memory of it ends; what the
 * bot keeps outside it (its notes, what it handed out) carries it over. Only
 * between turns: a turn being started would run on the old thread and write
 * its id back. `entering`: the caller is the send of the conversation's next
 * turn and holds its lease.
 */
function startFreshAgentThread(mainWindow: BrowserWindow, sessionId: string, entering: boolean, automatic: boolean): boolean {
  const session = sessions.getSession(sessionId);
  if (!session || session.status === 'running') return false;
  if (!entering && sessionDispatchLeases.has(sessionId)) return false;
  // No thread yet: nothing to leave behind.
  if (!agentThreadIdOf(session) && !runnerHandles.has(sessionId)) return true;
  // A kept-alive runner goes on with the thread it has, whatever the session row says.
  retireSessionRunner(sessionId);
  sessions.clearAgentThread(sessionId);
  const divider: StreamMessage = { type: 'system', subtype: 'context_refreshed', uuid: uuidv4(), session_id: sessionId, trigger: automatic ? 'auto' : 'manual', createdAt: Date.now() };
  sessions.addMessage(sessionId, divider);
  broadcast(mainWindow, { type: 'stream.message', payload: { sessionId, message: divider } });
  return true;
}

/**
 * What a conversation's agent still has of it: everything since its context
 * was last started afresh (the whole of it when it never was). A thread
 * rebuilt from the conversation is rebuilt from this, not from what the
 * fresh context left behind.
 */
function historySinceFreshContext(history: StreamMessage[]): StreamMessage[] {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const message = history[index];
    if (message.type === 'system' && message.subtype === 'context_refreshed') return history.slice(index + 1);
  }
  return history;
}

function filterMainBotHistoryPage(
  session: { id: string; session_role?: string | null },
  messages: StreamMessage[],
  cursor: string | null,
  renderableCache?: { value?: StreamMessage[] },
): StreamMessage[] {
  if (session.session_role !== 'main' || messages.length === 0) return messages;
  let startsInHandoff = false;
  let preceding: StreamMessage | undefined;
  const first = messages[0];
  const cursorOffset = cursor !== null ? Number(cursor) : 0;
  if (
    Number.isFinite(cursorOffset) &&
    cursorOffset > 0 &&
    !opensTurn(first) &&
    !(first.type === 'system' && first.subtype === 'context_refreshed')
  ) {
    // Only when pagination cuts mid-turn: inspect the preceding turn opener so
    // an orphaned legacy handoff reply at the start of a page is also hidden.
    const renderable =
      renderableCache?.value ??
      sessions.getSessionHistory(session.id).filter((message) => message.type !== 'stream_event');
    if (renderableCache) renderableCache.value = renderable;
    let sawRemoteLookup = false;
    let turnEnded = false;
    for (let index = Math.min(cursorOffset, renderable.length) - 1; index >= 0; index -= 1) {
      const candidate = renderable[index];
      if (opensTurn(candidate)) {
        preceding = sawRemoteLookup && candidate.reportPictures == null ? { ...candidate, reportPictures: [] } : candidate;
        if (turnEnded) preceding = { ...preceding, reportTasks: [] };
        startsInHandoff = isMainBotHandoffPromptMessage(candidate);
        break;
      }
      if (!candidate.parentToolUseId && candidate.type === 'result') turnEnded = true;
      sawRemoteLookup ||= remoteLookupEvidence(candidate);
      if (candidate.type === 'system' && candidate.subtype === 'context_refreshed') {
        break;
      }
    }
  }
  const priorRemote = cursorOffset > 0 && sessions.mainBotHasRemoteContext(session.id, first.createdAt ?? Date.now());
  return scopeReportPage(sessions.getDatabase(), stripMainBotHandoffTurns(messages, startsInHandoff), preceding, priorRemote);
}

export async function loadVisibleSessionHistoryPage(
  session: { id: string; session_role?: string | null },
  source: Pick<SessionHistorySource, 'loadLatest' | 'loadBefore'>,
  unifiedSession: UnifiedSessionRecord,
  cursor: string | null,
  limit: number,
): Promise<UnifiedHistoryPage> {
  const renderableCache: { value?: StreamMessage[] } = {};
  let page =
    cursor === null
      ? await source.loadLatest(unifiedSession, limit)
      : await source.loadBefore(unifiedSession, cursor, limit);
  let visible = filterMainBotHistoryPage(session, page.messages, page.cursor, renderableCache);
  while (
    session.session_role === 'main' &&
    visible.length === 0 &&
    page.hasMore &&
    page.cursor !== null
  ) {
    const previousCursor = page.cursor;
    const older = await source.loadBefore(unifiedSession, previousCursor, limit);
    if (older.messages.length === 0 || older.cursor === previousCursor) {
      page = { messages: [], cursor: null, hasMore: false };
      break;
    }
    page = older;
    visible = filterMainBotHistoryPage(session, page.messages, page.cursor, renderableCache);
  }
  return {
    messages: visible,
    cursor: page.cursor,
    hasMore: page.hasMore,
  };
}

/** The thread a session's agent would go on from, if it has one. */
function agentThreadIdOf(session: NonNullable<ReturnType<typeof sessions.getSession>>): string | null {
  const row = session as unknown as Record<string, unknown>;
  const id = row[`${session.provider || 'claude'}_session_id`];
  return typeof id === 'string' && id ? id : null;
}

/** Follow-up proposals (docs/collaboration/follow-up-sessions.md): Claude sessions propose, the user starts. */
/**
 * Bots (libs/bots): conversations given a name, a job and notes. They run on
 * whatever agent their conversation runs on, through the same entry points
 * the composer uses. What a bot does on a schedule is an automation it runs.
 */
/**
 * Why an agent of this Mac cannot take a task another device starts here;
 * null when it can, or when this Mac cannot tell. Judged on the model the
 * start itself will run (remoteTaskPayload, as `start` uses it), and for that
 * agent alone, so the answer comes well before the other side stops waiting.
 * A no is looked at again past what the checks keep: someone may just have
 * signed in, having been asked to.
 */
export async function remoteStartRefusal(provider: string, settings?: RemoteTaskSettings): Promise<string | null> {
  if (!AGENT_PROVIDERS.includes(provider as AgentProvider)) return null;
  const model = remoteTaskPayload(provider, { settings }).model;
  const why = async (force: boolean): Promise<string | null> => {
    if (provider === 'claude') {
      if (force) invalidateClaudeRuntimeCache();
      // The check a Claude start makes, on the same model.
      const status = await getClaudeRuntimeStatusCached(normalizeProviderModel('claude', model) || null);
      return status.ready ? null : status.kind === 'login_required' ? 'not signed in' : status.summary || 'not ready';
    }
    const entry = await probeAgentRuntime(provider as AgentProvider, force);
    if (entry.state === 'not_installed') return 'not installed';
    // Codex's directory entry asks for a config in ~/.codex, not whether it can sign in: with the CLI
    // running, Codex itself answers that (another CODEX_HOME, an API key, the keychain).
    if (provider === 'codex' && entry.state !== 'error') return (await codexSignedOut()) ? 'not signed in' : null;
    if (entry.state === 'login_required') return 'not signed in';
    if (entry.state !== 'ready') return entry.summary || 'not working';
    return null;
  };
  const reason = (await why(false).catch(() => null)) && (await why(true).catch(() => null));
  return reason ? `${PROVIDER_LABELS[provider as AgentProvider] ?? provider} can't take work on ${machineName()} now: ${reason}.` : null;
}

function setupBotsEntry(mainWindow: BrowserWindow): void {
  const service = setupBots({
    db: sessions.getDatabase(),
    botsRoot: () => join(chatsRoot(), 'Bots'),
    session: (sessionId) => {
      const row = sessions.getSession(sessionId);
      if (row) return { id: row.id, title: row.title, provider: row.provider || 'claude', model: row.model ?? null, number: row.task_number ?? null, cwd: row.cwd ?? null, busy: row.status === 'running', hidden: row.hidden_from_threads === 1 };
      // A task a bot does on another Mac.
      const remote = isRemoteSessionId(sessionId) ? remoteHostSessions().find((entry) => entry.id === sessionId) : undefined;
      return remote
        ? { id: remote.id, title: remote.title, provider: remote.provider || 'claude', model: remote.model ?? null, number: null, cwd: null, busy: remote.status === 'running', hidden: false, device: remote.device?.name ?? null }
        : null;
    },
    ineligible: (sessionId) => {
      const row = sessions.getSession(sessionId);
      if (!row) return 'This conversation could not be found.';
      if (row.session_role === 'main') return 'Aegis is already your main bot.';
      if (row.hidden_from_threads === 1 || getWorkflowSessionPolicy(sessionId)) return 'This conversation is run by Aegis, so it cannot be a bot.';
      // Aegis adds nothing to what the person types to such an agent, so it could not be told it is a bot.
      if (isHumanDrivenOnlyProvider(row.provider)) {
        return `${humanDrivenProviderLabel(row.provider as string)} only takes what you type, with nothing added, so its conversations cannot be bots.`;
      }
      return null;
    },
    agentRefusal: (provider) => {
      if (!AGENT_PROVIDERS.includes(provider as AgentProvider)) return `"${provider}" is not an agent Aegis knows.`;
      // Aegis adds nothing to what the person types to such an agent, so it could not be told it is a bot.
      if (isHumanDrivenOnlyProvider(provider)) return `${humanDrivenProviderLabel(provider)} only takes what you type, with nothing added, so a bot cannot run on it.`;
      return null;
    },
    // The model, permission mode and effort the composer would start this agent with; never plan mode.
    agentDefaults: (provider, model) => withoutPlanMode(resolveAgent({ provider, ...(model ? { model } : {}) }, readDesktopPreferences(join(app.getPath('userData'), 'renderer-state.json'))).payload),
    freshThread: (sessionId, automatic) => startFreshAgentThread(mainWindow, sessionId, false, automatic),
    // What a bot's agent is told of its conversation once it starts on an empty thread.
    conversation: (sessionId) =>
      sessions.getSessionHistory(sessionId).flatMap((message): Array<{ who: 'person' | 'bot' | 'aegis'; text: string }> => {
        if (message.type === 'user_prompt') {
          const text = message.prompt.trim();
          return text ? [{ who: message.workflowPrompt ? 'aegis' : 'person', text }] : [];
        }
        if (message.type !== 'assistant' || message.parentToolUseId) return [];
        const text = extractAssistantText(message).trim();
        return text ? [{ who: 'bot', text }] : [];
      }),
    start: (payload, onCreated) => handleSessionStart(mainWindow, payload, onCreated),
    projects: () => sessions.listProjects().filter((project) => existsSync(project)),
    automations: (botId) =>
      sessions
        .listAutomations()
        .filter((automation) => automation.botId === botId)
        .map((automation) => ({ name: automation.name, schedule: describeAutomationSchedule(automation.schedule), enabled: automation.enabled })),
    removeAutomations: (botId) => {
      if (sessions.deleteAutomationsOfBot(botId) > 0) broadcastAutomationChanged(mainWindow);
    },
    // A routine from before automations took routines over: the same name, prompt and times, run by its bot.
    adoptRoutine: (routine) => {
      sessions.saveAutomation({
        name: routine.name,
        prompt: routine.prompt,
        botId: routine.botId,
        enabled: routine.enabled,
        schedule:
          routine.schedule.kind === 'interval'
            ? { kind: 'interval', intervalMinutes: routine.schedule.minutes }
            : routine.schedule.kind === 'weekly'
              ? { kind: 'weekly', dayOfWeek: routine.schedule.day, timeOfDay: routine.schedule.time }
              : { kind: 'daily', timeOfDay: routine.schedule.time },
      });
      broadcastAutomationChanged(mainWindow);
    },
    removeSession: (sessionId) => handleSessionDelete(mainWindow, sessionId),
    changed: () => {
      broadcast(mainWindow, { type: 'bots.changed', payload: { at: Date.now() } });
      // Phones list the bots and whose each task is.
      remoteListChanged();
    },
  });
  // A bot made from nothing lives in its own folder, which belongs to no project.
  // One made before that was recorded gets it now, or its conversation shows the
  // Git state of whatever repository its folder happens to lie inside.
  try {
    sessions
      .getDatabase()
      .prepare('UPDATE sessions SET is_chat = 1 WHERE COALESCE(is_chat, 0) = 0 AND id IN (SELECT session_id FROM bots WHERE bots.folder = sessions.cwd)')
      .run();
  } catch (failure) {
    console.error('[bots] could not mark the bots\' own folders as no project:', failure);
  }
  const gone = { ok: false as const, error: 'Bots are not available.' };
  const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
  ipcMainHandle('bots-list', async (): Promise<BotInfo[]> => service.list());
  ipcMainHandle('bots-tasks', async (): Promise<BotTaskInfo[]> => bots()?.tasks() ?? []);
  ipcMainHandle('bot-start-task', async (_event, draft: PersonBotTaskDraft) =>
    startPersonBotTask(service, draft, {
      options: (id) => sessions.getSession(id) ? withoutPlanMode(inheritedStartOptions(id, true)) : null,
      localProject: (path) => sessions.listProjects().includes(path) && statSync(path, { throwIfNoEntry: false })?.isDirectory() === true,
      start: (payload, onCreated) => handleSessionStart(mainWindow, payload, onCreated),
      discardUnstarted: (id) => sessions.deleteSession(id),
    }));
  ipcMainHandle('bot-make', async (_event, sessionId: string, draft: BotDraft): Promise<BotResult<{ bot: BotInfo }>> =>
    text(sessionId) && draft && typeof draft === 'object' ? (bots()?.make(sessionId, draft) ?? gone) : { ok: false, error: 'Bad request.' });
  ipcMainHandle('bot-set-defaults', async (_event, botId: string, draft: { model?: unknown; effort?: unknown }): Promise<BotResult<{ bot: BotInfo }>> =>
    text(botId) && draft && typeof draft === 'object' ? (bots()?.setDefaults(botId, draft) ?? gone) : { ok: false, error: 'Bad request.' });
  ipcMainHandle('bot-update', async (_event, botId: string, draft: BotDraft): Promise<BotResult<{ bot: BotInfo }>> =>
    text(botId) && draft && typeof draft === 'object' ? (bots()?.update(botId, draft) ?? gone) : { ok: false, error: 'Bad request.' });
  ipcMainHandle('bot-create', async (_event, draft: BotCreateDraft): Promise<BotResult<{ bot: BotInfo; started: boolean }>> =>
    draft && typeof draft === 'object' ? ((await bots()?.create(draft)) ?? gone) : { ok: false, error: 'Bad request.' });
  ipcMainHandle('bot-fresh-context', async (_event, botId: string): Promise<BotResult<Record<never, never>>> =>
    text(botId) ? (bots()?.freshContext(botId) ?? gone) : { ok: false, error: 'Bad request.' });
  ipcMainHandle('bot-remove', async (_event, botId: string): Promise<BotResult<{ sessionId: string }>> =>
    text(botId) ? (bots()?.remove(botId) ?? gone) : { ok: false, error: 'Bad request.' });
  ipcMainHandle('bot-notes', async (_event, botId: string): Promise<BotNoteInfo[]> => (text(botId) ? (bots()?.notes(botId) ?? []) : []));
}

/** The agent, model and permission settings of a session, for one started on its behalf. */
/**
 * What a session started from `parentSessionId` takes of it. `forBot`: the
 * session is a task given to the bot whose conversation that is (asked of it
 * by another bot, or an automation it runs), so it takes what was set for its
 * tasks; any other session started from there goes on as its parent does.
 */
function inheritedStartOptions(parentSessionId: string, forBot = false): Partial<SessionStartPayload> {
  const row = sessions.getSession(parentSessionId);
  if (!row) return {};
  const provider = (row.provider || 'claude') as AgentProvider;
  const options = sessionStartOptionsOf(row, provider, parentSessionId);
  if (!forBot) return options;
  const composer = (model: string | undefined) =>
    resolveAgent({ provider, ...(model ? { model } : {}) }, readDesktopPreferences(join(app.getPath('userData'), 'renderer-state.json'))).payload;
  return withBotDefaults(options, provider, botDefaults(bots()?.ofSession(parentSessionId)), composer);
}

function sessionStartOptionsOf(row: import('./types').SessionRow, provider: AgentProvider, parentSessionId: string): Partial<SessionStartPayload> {
  return {
    provider,
    ...(row.model ? { model: row.model } : {}),
    channelId: row.workspace_channel_id ?? undefined,
    ...(provider === 'claude'
      ? {
          betas: parseStoredBetas(row.betas),
          claudeAccessMode: normalizeClaudeAccessMode(row.claude_access_mode),
          claudeExecutionMode: normalizeClaudeExecutionMode(
            row.claude_execution_mode,
            normalizeClaudeAccessMode(row.claude_access_mode),
          ),
          claudeReasoningEffort: normalizeClaudeReasoningEffort(row.claude_reasoning_effort),
        }
      : {}),
    ...providerSettingsOf(row, provider, runnerHandles.get(parentSessionId)),
  };
}

function setupFollowUps(mainWindow: BrowserWindow): void {
  const service = new FollowUpService(new FollowUpStore(sessions.getDatabase()), {
    start: (payload, onCreated) => handleSessionStart(mainWindow, payload, onCreated),
    continue: (payload) => handleSessionContinue(mainWindow, payload),
    isBusy: (sessionId) => sessions.getSession(sessionId)?.status === 'running',
    getSession: (sessionId) => {
      const row = sessions.getSession(sessionId);
      return row
        ? {
            title: row.title,
            cwd: row.cwd,
            provider: row.provider || 'claude',
            model: row.model ?? null,
            status: row.status,
            projectCwd: row.project_cwd ?? null,
            inWorktree: row.env_mode === 'worktree' && Boolean(row.worktree_path),
            isChat: Boolean(row.is_chat),
            workflowMember: Boolean(getWorkflowSessionPolicy(sessionId)),
            planning: isPlanningSession(row, runnerHandles.get(sessionId)),
          }
        : null;
    },
    history: (sessionId) => sessions.getSessionHistory(sessionId),
    inheritedOptions: (parentSessionId, forBot) => inheritedStartOptions(parentSessionId, forBot === true),
    permissionMode: (parentSessionId) => {
      const row = sessions.getSession(parentSessionId);
      if (!row) return null;
      const provider = (row.provider || 'claude') as AgentProvider;
      if (provider === 'claude') return row.claude_access_mode ?? null;
      const settings = providerSettingsOf(row, provider, runnerHandles.get(parentSessionId));
      const mode = Object.entries(settings).find(([key]) => key.endsWith('PermissionMode'))?.[1];
      return typeof mode === 'string' ? mode : null;
    },
    sharedWorkspace: (parentSessionId) => {
      const row = sessions.getSession(parentSessionId);
      if (!row?.cwd) return null;
      const inWorktree = row.env_mode === 'worktree' && Boolean(row.worktree_path);
      return {
        cwd: row.cwd,
        projectCwd: row.project_cwd ?? null,
        envMode: inWorktree ? 'worktree' : 'local',
        ...(inWorktree
          ? {
              worktreePath: row.worktree_path,
              associatedWorktreePath: row.associated_worktree_path ?? row.worktree_path,
              associatedWorktreeBranch: row.associated_worktree_branch ?? null,
              associatedWorktreeRef: row.associated_worktree_ref ?? null,
            }
          : {}),
      };
    },
    provision: (projectCwd, label) => provisionIsolatedWorkspace(projectCwd, label),
    worktreeExists: (worktreePath) => existsSync(worktreePath),
    listProjects: () => sessions.listProjects().filter((project) => existsSync(project)),
    isGitRepo: (cwd) => assertGitRepo(cwd).then(() => true, () => false),
    uncommitted: (cwd) => getShortStatus(cwd),
    // One bot asking another (start_session with bot). Read through `bots()` at each call: the bots are set up later.
    bots: {
      of: (sessionId) => {
        const bot = bots()?.ofSession(sessionId) ?? bots()?.ofTask(sessionId) ?? null;
        return bot ? { id: bot.id, name: bot.name, sessionId: bot.sessionId, folder: bot.folder } : null;
      },
      find: (ref) => {
        const wanted = ref.trim().toLowerCase();
        const bot = (bots()?.list() ?? []).find((entry) => entry.id === ref.trim() || entry.name.toLowerCase() === wanted) ?? null;
        return bot ? { id: bot.id, name: bot.name, sessionId: bot.sessionId, folder: bot.folder } : null;
      },
      names: () => (bots()?.list() ?? []).map((bot) => bot.name),
      taskContext: (botId) => bots()?.taskContext(botId) ?? '',
      assign: (botId, taskSessionId, askedByBotId) => {
        const result = bots()?.assignTask(botId, taskSessionId, 'bot', { botId: askedByBotId });
        if (result && !result.ok) console.error('[bots] a task could not be listed under its bot:', result.error);
      },
    },
    broadcast: (view) => {
      broadcast(mainWindow, { type: 'follow-up.updated', payload: view });
      // A session a bot started, or one taken out from under it: phones show whose it is.
      remoteListChanged();
    },
  });
  service.recoverOnStartup();
  followUps = service;
  setFollowUpSessionCheck((sessionId) => service.isFollowUpSession(sessionId));
  setFollowUpToolEntry({
    propose: (callerSessionId, toolUseId, args) => service.propose(callerSessionId, toolUseId, args),
    startSession: (callerSessionId, toolUseId, args) => service.startSession(callerSessionId, toolUseId, args),
    withdraw: (callerSessionId, proposalId) => service.withdraw(callerSessionId, proposalId),
    history: (sessionId) => sessions.getSessionHistory(sessionId),
  });
  setupFollowUpIPC(service);
}

/** Stores the agent's report of how its turn ends and shows it at once. */
function recordTurnReport(mainWindow: BrowserWindow, sessionId: string, report: TurnReport | null): void {
  sessions.setSessionTurnReport(sessionId, report);
  broadcast(mainWindow, { type: 'session.turn_report', payload: { sessionId, report } });
}

/** A new message starts a new turn; the last report described the old one. */
function clearTurnReport(mainWindow: BrowserWindow, sessionId: string): void {
  if (sessions.getSession(sessionId)?.turn_report) recordTurnReport(mainWindow, sessionId, null);
}

function setupTurnReports(mainWindow: BrowserWindow): void {
  setTurnReportEntry({
    history: (sessionId) => sessions.getSessionHistory(sessionId),
    record: (sessionId, report) => {
      const row = sessions.getSession(sessionId);
      if (!row) return 'This conversation no longer exists.';
      // Workflow members and other hidden runs report through their own owner.
      if (row.hidden_from_threads === 1) return null;
      recordTurnReport(mainWindow, sessionId, report);
      return null;
    },
  });
}

export function setupIPCHandlers(mainWindow: BrowserWindow): void {
  // 初始化数据库
  sessions.initialize();
  startupMark('session store initialized');
  setupTurnReports(mainWindow);
  setupRemoteHosts(
    (event) => {
      broadcastSessionEvent(mainWindow, event);
      // A task on another Mac the main bot waits on may have finished its turn.
      if (event.type === 'session.status') noteMainBotRemoteChange();
    },
    () => {
      handleSessionList(mainWindow);
      noteMainBotRemoteChange();
    },
  );
  setupRemoteIPC(mainWindow, {
    hasBackgroundWork: hasSessionBackgroundWork,
    bots: () => {
      const service = bots();
      if (!service) return null;
      return {
        bots: service.list(),
        tasks: service.tasks(),
        parents: followUps?.parents() ?? new Map(),
        mainBotSessionId: mainBotSession()?.id ?? null,
        waits: mainBotWaits(),
        workflowCards: mainBotWorkflowCards().tasks,
      };
    },
    start: async (project, provider, prompt, extras) => {
      const payload: SessionStartPayload = {
        cwd: project.path, projectCwd: project.path, provider, prompt, title: extras?.title || prompt.slice(0, 60), skipTitleGeneration: true,
        ...(extras?.brief ? { effectivePrompt: extras.brief } : {}),
        remotePictureOutbox: true,
        envMode: 'local', createIsolatedWorkspace: extras?.worktree || undefined, scope: 'project', teamMode: 'solo', teamId: null,
        ...remoteTaskPayload(provider, extras),
        ...(provider === 'codex' ? await codexReferences(prompt, project.path) : {}),
      };
      // A level the sender could not check against this Mac's models: kept only when the model here takes it.
      if (provider === 'codex' && payload.codexReasoningEffort) {
        payload.codexReasoningEffort = codexLevelHere(payload.codexReasoningEffort, payload.model, getCodexModelConfig());
      }
      // Answer the phone once the session exists. Runtime checks and the agent's
      // startup follow (seconds for some agents); their errors land in the session.
      return new Promise<string | null>((resolve, reject) => {
        handleSessionStart(mainWindow, payload, resolve).then(resolve, reject);
      });
    },
    refuseStart: (provider, settings) => remoteStartRefusal(provider, settings),
    send: async (sessionId, prompt, extras) => {
      const session = sessions.getSession(sessionId);
      const provider = session?.provider || 'claude';
      return handleSessionContinue(mainWindow, {
        // A mode the message leaves out stays what the session has.
        sessionId, prompt, ...remoteTaskPayload(provider, extras, session ? sessionTaskSettings(session) : {}),
        ...(provider === 'codex' && session?.cwd ? await codexReferences(prompt, session.cwd) : {}),
      });
    },
    stop: sessionId => handleSessionStop(mainWindow, sessionId),
    // No updatedInput on a plain allow: the request input is the approval card, not the tool's arguments.
    // Questions and plans come resolved like the desktop card resolves them.
    permission: (request, decision, resolution, scope) => {
      const behavior = resolution?.behavior ?? decision;
      const answered = handlePermissionResponse({ sessionId: request.sessionId, toolUseId: request.toolUseId, result: { scope: scope ?? 'once', ...resolution, behavior, ...(behavior === 'allow' ? {} : { message: 'Declined from another device' }) } });
      // This window has no way to know it was answered elsewhere; its card would stay until a reload.
      if (answered) broadcast(mainWindow, { type: 'permission.dismissed', payload: { sessionId: request.sessionId, toolUseId: request.toolUseId } });
      return answered;
    },
    hasPermission: (sessionId, toolUseId) => sessionStates.get(sessionId)?.pendingPermissions.has(toolUseId) ?? false,
  });
  attachComputerUsePreviewHost(mainWindow);
  computerUseGrants.on('change', ({ threadId, grants, reason }) => {
    broadcast(mainWindow, {
      type: 'computerUse.grants',
      payload: { sessionId: threadId, grants, reason },
    });
  });

  // 加载 Claude 配置
  loadClaudeSettings();

  // Sessions serialized before the kimi capability probe settles report the
  // conservative 'legacy' runtime default — push a refreshed list once the
  // probe resolves so server machines get their steer UI without a re-fetch.
  void warmKimiCapabilityProbe().then(() => {
    try {
      handleSessionList(mainWindow);
    } catch {
      // window may be gone during shutdown
    }
  });

  setupFeishu({
    start: (payload, onCreated) => handleSessionStart(mainWindow, payload, onCreated),
    send: (sessionId, prompt, attachments) => handleSessionContinue(mainWindow, { sessionId, prompt, attachments }),
    stop: (sessionId) => handleSessionStop(mainWindow, sessionId),
    respond: (sessionId, toolUseId, result) => handlePermissionResponse({ sessionId, toolUseId, result }),
  });

  // 启动期清算必须先于任何 runner/scheduler 启动：app 崩溃/强退后残留的
  // running session 没有任何 runner 句柄，不清算会永远卡在 running。
  const sweptSessions = sessions.sweepOrphanRunningSessions();
  if (sweptSessions > 0) {
    console.log(`[Sessions] swept ${sweptSessions} orphan running session(s) on boot`);
  }

  // Process-scoped provider events have no per-runner owner, so they ride a
  // DIRECT service.events subscription (the per-runner forwarder filters by
  // threadId and dies with abort). Currently: the codex model catalog push —
  // it feeds fast-mode eligibility enrichment (P0-3).
  ensureProviderService();
  // The agy executable the user chose in Settings, if any.
  setAntigravityCliPathSource(() => getAppPreferences().antigravityCliPath);
  getProviderService().events.on('event', (event) => {
    if (event.type === 'goal_changed') publishSessionGoal(event.threadId, event.goal, true, event.resumeConfirmation);
    // A stopped turn's incurred usage: an accounting-only usage_record that
    // the Usage report and /cost count, outside the transcript and turn state.
    if (event.type === 'usage_unreported') sessions.addUsageRecord(event.threadId, event.message);
    // The agent's own title for its session replaces the first-sentence
    // title, unless the task was renamed meanwhile.
    if (event.type === 'session_title') {
      const placeholder = agentTitlePlaceholders.get(event.threadId);
      const title = event.title.trim().slice(0, 120);
      if (placeholder !== undefined && title) {
        agentTitlePlaceholders.delete(event.threadId);
        if (title !== placeholder && sessions.updateSessionTitle(event.threadId, title, placeholder)) {
          const row = sessions.getSession(event.threadId);
          if (row) {
            broadcast(mainWindow, {
              type: 'session.status',
              payload: {
                sessionId: event.threadId,
                status: (row.status || 'running') as SessionStatus,
                title: row.title,
                titlePending: false,
                scope: normalizeSessionScope(row.conversation_scope),
                agentId: row.agent_id || null,
                hiddenFromThreads: row.hidden_from_threads === 1,
              },
            });
          }
        }
      }
    }
    // Antigravity changed its own mode (`/plan`, an approved plan): the
    // session keeps it and the composer follows.
    if (event.type === 'permission_mode_changed' && event.provider === 'antigravity') {
      const mode = normalizeAntigravityPermissionMode(event.mode);
      const row = sessions.getSession(event.threadId);
      if (mode && row?.provider === 'antigravity') {
        const entry = runnerHandles.get(event.threadId);
        if (entry) entry.antigravityPermissionMode = mode;
        sessions.updateSessionAgentPermissionMode(event.threadId, 'antigravity', mode);
        broadcast(mainWindow, {
          type: 'session.status',
          payload: {
            sessionId: event.threadId,
            status: (row.status || 'running') as SessionStatus,
            provider: 'antigravity',
            antigravityPermissionMode: mode,
          },
        });
      }
    }
    if (event.type === 'status_change' && event.status === 'running' && getCachedSessionGoal(event.threadId)?.goal?.status === 'active') {
      sessions.updateSessionStatus(event.threadId, 'running');
      broadcast(mainWindow, { type: 'session.status', payload: { sessionId: event.threadId, status: 'running' } });
    }
    if (event.type === 'model_catalog_updated') {
      if (event.provider === 'qoder') {
        // Qoder's catalog only exists after a session boots; persist it so
        // later launches (and the model picker before any session starts)
        // have the full list immediately.
        writeQoderModelCatalogCache({
          defaultModel: event.defaultModel ?? null,
          options: (event.models as Array<{ value?: string }>)
            .map((model) => model?.value?.trim())
            .filter((value): value is string => Boolean(value)),
          models: event.models,
        });
        if (!mainWindow.isDestroyed()) {
          broadcast(mainWindow, { type: 'qoder.modelConfigUpdated', payload: {} });
        }
        return;
      }
      setCodexRuntimeModelCatalog(event.models);
      if (!mainWindow.isDestroyed()) {
        broadcast(mainWindow, { type: 'codex.modelCatalogUpdated', payload: {} });
      }
    }
    if (event.type === 'mcp_oauth_login_completed' && !mainWindow.isDestroyed()) {
      broadcast(mainWindow, {
        type: 'codex.mcpOauthLoginCompleted',
        payload: {
          serverName: event.serverName,
          success: event.success,
          error: event.error,
        },
      });
    }
  });

  // Multiple panes can display a task, including a bot's side panel.
  const visibleChats = new WeakMap<Electron.WebContents, Map<string, string>>();
  ipcMain.removeAllListeners('codex-chat-visibility');
  ipcMainOn('codex-chat-visibility', ({ sender }, pane: string, sessionId: string | null) => {
    let panes = visibleChats.get(sender);
    if (!panes) {
      panes = new Map();
      visibleChats.set(sender, panes);
      sender.on('did-start-loading', () => panes?.clear());
    }
    if (sessionId) panes.set(pane, sessionId);
    else panes.delete(pane);
  });

  configureNotifications({
    isSessionVisible: id => BrowserWindow.getAllWindows().some(win =>
      !win.isDestroyed() && win.isVisible() && win.isFocused() &&
      Array.from(visibleChats.get(win.webContents)?.values() ?? []).includes(id)),
    isWindowFocused: () =>
      BrowserWindow.getAllWindows().some(win => !win.isDestroyed() && win.isVisible() && win.isFocused()),
    onActivate: (target) => {
      if (!mainWindow.isDestroyed()) {
        mainWindow.show();
        mainWindow.focus();
        (target.messageId ? sendSessionReply : broadcast)(mainWindow, {
          type: 'app.focusSession',
          payload: { sessionId: target.sessionId, messageId: target.messageId },
        });
      }
    },
  });

  // 全局 session 状态监听：session 完成/失败时发系统通知
  sessions.setSessionStatusListener((row, previousStatus) => {
    trackTaskPowerState(row.id, sessions.getSession(row.id)?.status === 'running');
    // A run opens the task until you close it, and takes over from a status set by hand.
    if (row.status === 'running' && previousStatus !== 'running' && sessions.reopenSessionTask(row.id)) {
      broadcastSessionOrganization();
    }
    if (
      previousStatus === 'running' &&
      row.status !== 'running' &&
      row.hidden_from_threads !== 1
    ) {
      notifySessionDone(row, { backgroundWork: hasSessionBackgroundWork(row.id), announced: mainBotTurnBeganWithWait(row.id) });
    }
  });

  automationScheduler?.stop();
  // Started below, once the bots are set up: an automation a bot runs may be due at once.
  automationScheduler = new AutomationScheduler(
    (payload, onCreated) => handleSessionStart(mainWindow, payload, onCreated),
    () => broadcastAutomationChanged(mainWindow),
    automationBotRun
  );

  // Cross-agent delegation (docs/delegate-mcp-plan.md): the delegate MCP
  // server runs hidden execution sessions through the normal session
  // pipeline and mirrors their messages into the parent transcript.
  initializeDelegateService({
    startSession: (payload) => handleSessionStart(mainWindow, payload),
    stopSession: (sessionId) => handleSessionStop(mainWindow, sessionId),
    getSession: (sessionId) => sessions.getSession(sessionId) ?? null,
    getSessionHistory: (sessionId) => sessions.getSessionHistory(sessionId),
    listRunningSessionIds: () => [...runnerHandles.keys()],
    addMessageToSession: (sessionId, message) => {
      // Same contract as the normal message path: streaming partial
      // snapshots broadcast for live rendering but never persist (each kimi
      // delta re-emits the whole segment — persisting would mean one
      // SQL+FTS write per delta).
      if (shouldPersistProviderMessage(message)) {
        sessions.addMessage(sessionId, message);
      }
      // Widget drafts go to the app's windows only (see below).
      (message.type === 'widget_draft' || message.type === 'design_draft' ? broadcastSessionEvent : broadcast)(mainWindow, {
        type: 'stream.message',
        payload: { sessionId, message },
      });
    },
    // Model catalogs for fuzzy delegate model resolution. Sourced from the
    // same configs the pickers use — never hardcoded lists. Providers
    // without a catalog return [] and requested models pass through as-is.
    listAgentModels: async (agent): Promise<DelegateAgentModel[]> => {
      try {
        if (agent === 'codex') {
          return getCodexModelConfig().availableModels.map((model) => ({
            id: model.name,
            label: model.label ?? null,
          }));
        }
        if (agent === 'kimi') {
          const config = await getKimiModelConfig();
          try {
            ensureProviderService();
            const kimiAdapter = getProviderService().getAdapter('kimi') as {
              peekServerModels?: () => Array<Record<string, unknown>> | null;
            } | null;
            const cached = kimiAdapter?.peekServerModels?.();
            if (cached) {
              const merged = mergeKimiServerModelMetadata(config, cached);
              return merged.availableModels.map((model) => ({
                id: model.name,
                label: model.label ?? null,
              }));
            }
          } catch {
            // fall through to CLI config
          }
          return config.availableModels.map((model) => ({
            id: model.name,
            label: model.label ?? null,
          }));
        }
        if (agent === 'claude') {
          const config = await getClaudeModelConfigWithCatalog();
          return config.options.map((id) => ({ id }));
        }
      } catch (error) {
        console.warn('Delegate model catalog lookup failed:', error);
      }
      return [];
    },
  });
  // Loopback HTTP transport for non-Claude leads (v1: codex). Failure is
  // non-fatal — Claude leads work without it.
  // The aegis-delegate MCP is retired for new calls (workflows replace it):
  // no server is started, and the entry Aegis wrote into its own private
  // Codex catalog is removed. ~/.kimi/mcp.json is user configuration and is
  // left untouched; its stale entry fails fast without a live server.
  retireDelegateMcpEntries();

  // Browser Use (Codex parity): the same loopback HTTP MCP pattern, so
  // codex/kimi/qoder/opencode sessions can drive their session browser panel.
  // Consent attribution scans running sessions' pending browser_use calls and
  // routes the approval card through the session's existing permission state.
  // Browser-use panel opener: main asks the renderer to reveal the session's
  // Browser panel (agent actions auto-open it, Codex parity).
  setBrowserUsePanelOpener(async (sessionId, tab) => {
    broadcast(mainWindow, {
      type: 'browser.open-panel',
      payload: { sessionId, tab },
    } as Parameters<typeof broadcast>[1]);
  });
  // HTTP session tools without a session header find their caller this way.
  initializeToolCallerAttribution({
    getSessionHistory: (sessionId) => sessions.getSessionHistory(sessionId),
    listRunningSessionIds: () => [...runnerHandles.keys()],
  });
  // A design's style can be the project's own DESIGN.md.
  setDesignProjectRoot((sessionId) => {
    const row = sessions.getSession(sessionId);
    return row?.project_cwd || row?.cwd || null;
  });
  // A design version remembers the message that asked for it.
  setDesignPromptSource((sessionId) => {
    const history = sessions.getSessionHistory(sessionId);
    for (let i = history.length - 1; i >= 0; i -= 1) {
      const message = history[i];
      if (message.type === 'user_prompt' && !message.workflowPrompt && message.prompt.trim()) {
        return { prompt: message.prompt, id: `${sessionId}:${message.createdAt ?? i}` };
      }
    }
    return undefined;
  });
  // A design project's background review reports problems back to the chat
  // that delivered the page, once that chat is idle.
  setDesignFollowUp(async (sessionId, display, prompt) => {
    const deadline = Date.now() + 30 * 60_000;
    while (sessions.getSession(sessionId)?.status === 'running') {
      if (Date.now() > deadline) return false;
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
    const session = sessions.getSession(sessionId);
    if (!session || isHumanDrivenOnlyProvider(session.provider)) return false;
    return handleSessionContinue(mainWindow, {
      sessionId,
      prompt: display,
      effectivePrompt: prompt,
      workflowPrompt: 'event',
      provider: (session.provider || 'claude') as AgentProvider,
    });
  });
  setDesignCanFollowUp((sessionId) => !isHumanDrivenOnlyProvider(sessions.getSession(sessionId)?.provider));
  // Design history names the agent that made a version.
  // A page changed by an agent's tool names the agent: its provider id.
  // A page the main bot made says so: the bot, not the agent it runs on.
  setPageEditorSource((sessionId) => (isMainBotSession(sessionId) ? PAGE_EDITOR_MAIN_BOT : sessions.getSession(sessionId)?.provider || undefined));
  setPageMediaRoot(pageFilesRoot);
  setDesignAgentNamer((sessionId) => {
    const provider = sessions.getSession(sessionId)?.provider;
    return provider ? (PROVIDER_LABELS[provider] ?? (isHumanDrivenOnlyProvider(provider) ? humanDrivenProviderLabel(provider) : undefined)) : undefined;
  });
  const isSessionFullAccess = (sessionId: string): boolean => {
    const row = sessions.getSession(sessionId);
    if (!row) return false;
    if (row.provider === 'claude') {
      return row.claude_access_mode === 'fullAccess';
    }
    if (row.provider === 'codex') {
      return row.codex_permission_mode === 'fullAccess';
    }
    const runner = runnerHandles.get(sessionId);
    if (row.provider === 'deepseek' && runner?.provider === 'deepseek') {
      return runner.deepseekPermissionMode === 'danger-full-access';
    }
    if (row.provider === 'devin' && runner?.provider === 'devin') {
      return runner.devinPermissionMode === 'bypass';
    }
    if (row.provider === 'mimo' && runner?.provider === 'mimo') {
      return runner.mimoPermissionMode === 'build';
    }
    if (row.provider === 'minimax' && runner?.provider === 'minimax') {
      return runner.minimaxPermissionMode === 'bypassPermissions';
    }
    if (row.provider === 'qoder' && runner?.provider === 'qoder') {
      return runner.qoderPermissionMode === 'bypassPermissions';
    }
    if (row.provider === 'bubble' && runner?.provider === 'bubble') {
      return runner.bubblePermissionMode === 'bypassPermissions';
    }
    return false;
  };
  initializeBrowserUseConsent({
    getSessionHistory: (sessionId) => sessions.getSessionHistory(sessionId),
    listRunningSessionIds: () => [...runnerHandles.keys()],
    isSessionFullAccess,
    requestPermission: (sessionId, question, url, signal) =>
      requestHostPermission(mainWindow, sessionId, {
        toolName: 'browser_use',
        input: {
          kind: 'browser-navigation',
          question,
          url,
          toolName: 'browser_use',
        } as unknown as import('../shared/types').PermissionRequestInput,
        label: 'Browser navigation approval',
        timeoutMs: 20_000,
        idPrefix: 'browser-use-nav',
        signal,
      }),
  });
  // Computer use through cua-driver, for every provider that is wired to the
  // gateway (Bubble with host tools, the others over the gateway's MCP
  // bridge; Codex keeps its own client). The gateway asks here for what it
  // needs to know about a session and for the COMPUTER USE card. It starts no
  // process until a tool is called.
  initializeComputerUseGateway(
    {
      getSession: (sessionId) => {
        const row = sessions.getSession(sessionId);
        const runner = runnerHandles.get(sessionId);
        // Only a session with a live runner can be calling a tool.
        if (!row || !runner) return null;
        const workflowPolicy = getWorkflowSessionPolicy(sessionId);
        return {
          // Each provider says "Plan" in its own field (session-modes.ts).
          planMode: isComputerUsePlanMode(runner),
          fullAccess: isSessionFullAccess(sessionId),
          readOnlyWorkflowRole: workflowPolicy?.readOnly ? workflowPolicy.role : null,
          // A rebuilt runner is another runtime: grants and calls of the old one end with it.
          generation: runnerGeneration(runner.handle),
        };
      },
      requestApproval: async (sessionId, input, signal) => {
        const result = await requestHostPermissionResult(mainWindow, sessionId, {
          toolName: input.toolName,
          input,
          label: 'Computer use approval',
          // A person reads what the agent is about to do; not a 20 s decision.
          timeoutMs: 10 * 60_000,
          idPrefix: 'computer-use',
          signal,
        });
        return {
          allow: result.behavior === 'allow',
          untilRevoked: result.behavior === 'allow' && result.computerUseGrant === 'until-revoked',
        };
      },
      emitLive: (sessionId, frame) => {
        rememberComputerUseLive(sessionId, frame);
        broadcast(mainWindow, { type: 'computerUse.live', payload: { sessionId, frame } });
      },
      userDataDir: () => app.getPath('userData'),
      ownProcessIds: () => [process.pid, ...app.getAppMetrics().map((metric) => metric.pid)],
      onRefused: (sessionId, toolName) => recordDeniedTool(sessionId, toolName),
    },
    // What macOS calls this app: the packaged id, or Electron's in development.
    { hostBundleId: app.isPackaged ? 'com.aegis.desktop' : 'com.github.Electron' }
  );
  const computerUseSettingsView = (): import('../shared/computer-use').ComputerUseSettingsView => {
    const settings = getComputerUseSettings();
    return {
      // What is in effect, not what is stored: the two differ when the
      // environment turns Computer use on for a development run.
      enabled: isComputerUseEnabled(),
      enabledByEnvironment: isComputerUseForcedOn(),
      driverPath: settings.driverPath,
      driver: getComputerUseDriverStatus(),
      permissions: isComputerUsePlatformSupported()
        ? {
            accessibility: systemPreferences.isTrustedAccessibilityClient(false),
            screenRecording: systemPreferences.getMediaAccessStatus('screen') === 'granted',
          }
        : null,
    };
  };
  ipcMainHandle('get-computer-use-settings', async () => computerUseSettingsView());
  ipcMainHandle('set-computer-use-enabled', async (_event, enabled: boolean) => {
    setComputerUseEnabled(enabled === true);
    // Off means off: calls on their way and open approval cards end, the
    // driver stops and the gateway's grants go. (Not when the environment
    // keeps it on: then nothing was turned off.)
    if (!isComputerUseEnabled()) {
      const closing = getComputerUseGateway()?.shutdown('disabled');
      for (const id of activeGatewayPreviewSessions()) finishComputerUseUi(mainWindow, id);
      await closing;
    }
    // Most runtimes are handed their tools when they start: the switch
    // reaches a session with its next turn.
    flushComputerUseRunners();
    return computerUseSettingsView();
  });
  ipcMainHandle('set-computer-use-driver-path', async (_event, driverPath: string) => {
    setComputerUseDriverPath(typeof driverPath === 'string' ? driverPath : '');
    // Another binary is another driver: what stood on the old one (calls,
    // approval cards, grants) ends, and the next call starts the new one.
    const closing = getComputerUseGateway()?.shutdown('driver-changed');
    for (const id of activeGatewayPreviewSessions()) finishComputerUseUi(mainWindow, id);
    await closing;
    // A driver that is there now, or no longer: the tools follow.
    flushComputerUseRunners();
    return computerUseSettingsView();
  });
  ipcMainHandle('open-computer-use-permission-settings', async (_event, pane: string) => {
    const anchor = pane === 'screen-recording' ? 'Privacy_ScreenCapture' : 'Privacy_Accessibility';
    await shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?${anchor}`);
    return { ok: true };
  });
  // iOS Simulator pane: frames and input over its own channels; the agent
  // tool opens the pane and asks once per device through the permission card.
  registerIosSimulatorIpc(mainWindow, (sessionId, udid) => {
    broadcast(mainWindow, {
      type: 'ios-simulator.open-panel',
      payload: { sessionId, udid },
    });
  });
  // build_and_run builds the app in the folder the chat's agent works in.
  setIosSimulatorSessionFolder((sessionId) => {
    const session = sessions.getSession(sessionId);
    return session?.cwd || session?.project_cwd || null;
  });
  setIosSimulatorConsent((sessionId, device, signal) =>
    requestHostPermission(mainWindow, sessionId, {
      toolName: IOS_SIMULATOR_TOOL_NAME,
      input: {
        kind: 'ios-simulator-device',
        question: `Allow the agent to use the ${device.name} simulator? It can tap, type and take screenshots on this device.`,
        device: `${device.name} · ${device.runtime}`,
      },
      label: 'Simulator access approval',
      timeoutMs: 40_000,
      idPrefix: 'ios-simulator-device',
      signal,
    })
  );
  // All six HTTP-config providers (codex/kimi/bubble/qoder/opencode/deepseek) get
  // their entry written inside ensureBrowserUseHttpServer; disabled boots
  // clean their entries instead.
  // Before any provider process starts: a Kimi daemon inherits the token
  // variable its mcp.json entry names.
  primeBrowserUseToken();
  primeSessionToken();
  // Kimi's show_widget lives in its global mcp.json (see writeKimiWidgetEntry).
  if (process.env.AEGIS_BROWSER_USE_TEST_MODE !== '1') {
    void writeKimiWidgetEntry().catch((error) => console.warn('Failed to write the kimi widget MCP entry:', error));
  }
  void ensureBrowserUseHttpServer()
    .then(() => {
      // Close the startup race where a DeepSeek runtime could capture the
      // previous app run's loopback URL before this run writes its fresh one.
      flushDeepseekRunners();
    })
    .catch((error) => {
      if (isBrowserUseEnabled()) {
        console.warn('Failed to start the browser-use MCP HTTP server:', error);
      }
    });

  ipcMainHandle('get-browser-use-permissions', async () => {
    return getBrowserUsePermissionSettings();
  });

  ipcMainHandle('set-browser-use-enabled', async (_event, enabled: boolean) => {
    setBrowserUseEnabled(enabled === true);
    if (enabled) {
      await ensureBrowserUseHttpServer();
    } else {
      disposeBrowserUseHttpServer();
    }
    // DeepSeek captures its MCP graph when the Cordis runtime starts.
    // Retire any stale runtime so the toggle takes effect on the next turn.
    flushDeepseekRunners();
    return getBrowserUsePermissionSettings();
  });

  ipcMainHandle('set-browser-use-origin-policy', async (_event, origin: string, policy: string | null) => {
    if (policy !== null && policy !== 'allow' && policy !== 'block' && policy !== 'ask') {
      throw new Error('Invalid policy.');
    }
    setBrowserUseOriginPolicy(origin, policy);
    return getBrowserUsePermissionSettings();
  });

  ipcMainHandle('set-browser-use-default-policy', async (_event, policy: string) => {
    if (policy !== 'allow' && policy !== 'block' && policy !== 'ask') {
      throw new Error('Invalid policy.');
    }
    setBrowserUseDefaultPolicy(policy);
    return getBrowserUsePermissionSettings();
  });

  ipcMainHandle('list-chrome-cookie-profiles', async () => {
    return listChromeCookieProfilesWithRunning();
  });

  ipcMainHandle('list-chrome-cookie-domains', async (_event, profilePath: string) => {
    if (typeof profilePath !== 'string' || !profilePath.trim()) {
      throw new Error('Select a Chrome profile first.');
    }
    return listChromeCookieDomains(profilePath);
  });

  ipcMainHandle('import-chrome-cookies', async (_event, request: { profilePath?: string; domains?: string[] }) => {
    if (!request || typeof request.profilePath !== 'string') {
      throw new Error('Select a Chrome profile first.');
    }
    const domains = Array.isArray(request.domains) ? request.domains.filter((item) => typeof item === 'string') : [];
    return importChromeCookies({ profilePath: request.profilePath, domains });
  });

  ipcMainHandle('get-chrome-cookie-import-status', async () => {
    return getChromeCookieImportStatus();
  });

  ipcMainHandle('clear-imported-chrome-cookies', async () => {
    return clearImportedChromeCookies();
  });

  ipcMainHandle('set-shortcut-capture-active', (event, active) => setShortcutCaptureActive(event.sender, active));
  ipcMainHandle('get-app-preferences', () => getAppPreferences());
  ipcMainHandle('set-app-preferences', async (_, patch) => {
    if (patch && typeof patch === 'object' && typeof (patch as Record<string, unknown>).mainBotProvider === 'string') {
      const switched = await switchMainBotProvider(mainWindow, String((patch as Record<string, unknown>).mainBotProvider));
      if (!switched.ok) throw new Error(switched.error);
      const rest = { ...(patch as Record<string, unknown>) };
      delete rest.mainBotProvider;
      return Object.keys(rest).length > 0 ? setAppPreferences(rest) : getAppPreferences();
    }
    return setAppPreferences(patch);
  });
  ipcMainHandle('get-terminal-shell-options', () => getTerminalShellOptions());
  ipcMainHandle('get-chats-folder', () => chatsFolderInfo());
  ipcMainHandle('get-system-fonts', () => getSystemFonts());
  ipcMainHandle('get-system-font-families', () => getSystemFontFamilies());

  ipcMainHandle('get-notification-settings', async () => getNotificationSettings());

  ipcMainHandle(
    'set-notification-settings',
    async (_event, next: Partial<import('./libs/notifications').NotificationSettings>) =>
      setNotificationSettings(next)
  );

  // 处理客户端事件
  ipcMain.removeAllListeners('client-event');
  ipcMainOn('client-event', async (request, eventJson: string) => {
    try {
      const event: ClientEvent = JSON.parse(eventJson);
      await handleClientEvent(mainWindow, event, BrowserWindow.fromWebContents(request.sender) ?? mainWindow);
    } catch (error) {
      console.error('Error handling client event:', error);
      broadcast(mainWindow, {
        type: 'runner.error',
        payload: { message: String(error) },
      });
    }
  });

  setupSessionPullRequestsIPC();
  registerDesignIpc();
  setupWorkflows(mainWindow);
  setupFollowUps(mainWindow);
  setupMainBotEntry(mainWindow);
  setupBotsEntry(mainWindow);
  // Pages: the person's documents. A change by an agent's tool or by a window reaches every window.
  setPagesChangedListener((pageId) => broadcast(mainWindow, { type: 'pages.changed', payload: { pageId, at: Date.now() } }));
  setupPagesIPC();
  automationScheduler.start();
  ipcMainHandle('reply-to-codex-question', (_, reply: CodexQuestionReply) =>
    replyToCodexQuestion(reply, {
      blocked: id => sessionDispatchLeases.has(id) || stoppingCodexSessions.has(id) ||
        hasActiveDelegationForParent(id) || Boolean(sessionStates.get(id)?.pendingPermissions.size) ||
        Boolean(mainBotSwitchPromise && mainBotSession()?.id === id),
      start: (sessionId, prompt, question) => handleSessionContinue(mainWindow,
        { sessionId, prompt, provider: 'codex' }, { questionThreadId: question.threadId }, 'user'),
      emit: event => broadcast(mainWindow, event),
    }));
  setupSessionGoalIPC({
    changeClaudeGoal: async (sessionId, action, settings) => {
      const session = sessions.getSession(sessionId);
      if (!session || session.provider !== 'claude') throw new Error('Claude task not found.');
      if (action.type === 'set' && action.tokenBudget != null)
        throw new Error('Claude Goal mode does not support a token budget.');
      const saved = readClaudeGoalState(sessionId);
      const objective = action.type === 'set' && action.status !== 'paused'
        ? validateClaudeGoalObjective(action.objective ?? saved.goal?.displayObjective ?? saved.goal?.objective ?? '') : undefined;
      if (action.type === 'clear' && !saved.goal && !session.claude_session_id) return saved;

      // Use the existing stop bookkeeping so an interrupted result belongs to
      // the old turn and cannot finish a subsequently resumed goal.
      const entry = runnerHandles.get(sessionId);
      if (entry?.provider === 'claude' && (entry.inFlightTurns ?? 0) > 0) {
        handleSessionStop(mainWindow, sessionId);
      }
      let controller = getClaudeGoalController(sessionId);
      if (controller && entry && (entry.inFlightTurns ?? 0) > 0) {
        try {
          await controller.change({ type: 'set', status: 'paused' });
        } catch (error) {
          // Some CLI versions close the SDK stream when a queued turn is
          // interrupted. Reopen only for the local clear preflight, never
          // retry an inference turn or silently reactivate its old goal.
          if (!controller.isClosed) throw error;
          retireSessionRunner(sessionId);
          controller = undefined;
        }
      }

      if (objective !== undefined) {
        try { return await awaitClaudeGoalSet(sessionId, objective, async () => {
          const started = await handleSessionContinue(mainWindow, {
            sessionId, prompt: `/goal ${objective}`, provider: 'claude',
            model: settings.model || session.model || undefined,
            claudeAccessMode: settings.claudeAccessMode || normalizeClaudeAccessMode(session.claude_access_mode),
            claudeExecutionMode: 'execute',
            claudeReasoningEffort: settings.claudeReasoningEffort || normalizeClaudeReasoningEffort(session.claude_reasoning_effort),
          }, { hideGoalPrompt: !settings.appendTranscript });
          if (!started) throw new Error('Claude could not start this goal.');
        }); } catch (error) {
          // A goal withdrawn on Stop never reached Claude: the Stop already
          // ended the turn, and stopping again could hit work sent since.
          if (!(error instanceof ClaudeGoalWithdrawnError)) handleSessionStop(mainWindow, sessionId);
          throw error;
        }
      }
      if (!controller) {
        // Empty prewarm: only the native clear command runs, without inference.
        startRunner(mainWindow, session, '', session.claude_session_id || undefined,
          undefined, 'claude', session.model || undefined,
          parseStoredBetas(session.betas), normalizeClaudeAccessMode(session.claude_access_mode),
          normalizeClaudeExecutionMode(session.claude_execution_mode), normalizeClaudeReasoningEffort(session.claude_reasoning_effort),
          undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
          undefined, undefined, undefined, undefined, undefined, false, true);
        controller = getClaudeGoalController(sessionId);
      }
      if (!controller) throw new Error('Claude runtime is not available.');
      await controller.change(action);
      return controller.snapshot;
    },
    startGoalRunner: (session, action, settings) => {
      startRunner(mainWindow, session, '', session.codex_session_id || undefined, undefined, 'codex',
        settings.model || session.model || undefined, undefined, undefined, undefined, undefined,
        'execute', settings.codexPermissionMode || normalizeCodexPermissionMode(session.codex_permission_mode),
        settings.codexReasoningEffort || normalizeCodexReasoningEffort(session.codex_reasoning_effort),
        settings.codexFastMode ?? normalizeCodexFastMode(session.codex_fast_mode),
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        false, false, undefined, undefined, undefined, undefined, undefined, undefined, action);
    },
    sendKimiGoalPrompt: (session, prompt, kimiPermissionMode) =>
      handleSessionContinue(mainWindow, { sessionId: session.id, prompt, provider: 'kimi', kimiPermissionMode }),
    broadcast: event => broadcast(mainWindow, event),
  });
  setupSessionTitleIPC((event) => broadcast(mainWindow, event));
  setupSessionLinksIPC((event) => {
    if (event.type === 'session.open') handleSessionList(mainWindow);
    broadcast(mainWindow, event);
  });
  setupAttachmentIPC(mainWindow);

  // Board/background starts need the real persisted session id without
  // routing through a renderer draft. `handleSessionStart` can still return
  // null when runtime setup fails after the row is created, so capture the id
  // at creation time and report both facts to the caller.
  ipcMainHandle('session-start-background', async (_, payload: SessionStartPayload) => {
    let createdSessionId: string | null = null;
    const startedSessionId = await handleSessionStart(mainWindow, payload, (sessionId) => {
      createdSessionId = sessionId;
    });
    return {
      ok: Boolean(startedSessionId),
      sessionId: startedSessionId || createdSessionId,
    };
  });

  // Fork a codex/opencode/kimi/minimax conversation: fork the provider-side
  // thread through the adapter (codex `thread/fork`, opencode `session.fork`,
  // kimi server `:fork`, MiniMax Code ACP `session/fork`), then mirror the
  // Aegis session row and transcript so both branches continue independently.
  // The provider-side fork carries the full conversation history itself
  // (probed for kimi and mcode), so the local transcript copy is display-only
  // — nothing is ever re-submitted into the fork.
  async function forkProviderThreadSession(
    source: import('./types').SessionRow,
    provider: 'codex' | 'opencode' | 'kimi' | 'minimax',
    options?: { hiddenFromThreads?: boolean; copyHistory?: boolean }
  ): Promise<{ ok: true; session: SessionInfo } | { ok: false; message: string }> {
    const providerThreadId =
      provider === 'codex'
        ? source.codex_session_id
        : provider === 'opencode'
          ? source.opencode_session_id
          : provider === 'minimax'
            ? source.minimax_session_id
            : source.kimi_session_id;
    if (!providerThreadId) {
      return {
        ok: false as const,
        message: 'Send a message first — there is no conversation to fork yet.',
      };
    }

    // Kimi provenance: only server-runtime threads (`server:` ids) can fork.
    // Legacy-runtime session spaces are disjoint and have no fork mechanism;
    // return the friendly error here instead of letting the facade throw.
    if (provider === 'kimi' && !providerThreadId.startsWith('server:')) {
      return {
        ok: false as const,
        message:
          'This thread runs on the legacy Kimi runtime, which cannot fork — start a new Kimi thread to get forking.',
      };
    }

    // Adapters register lazily on the first agent run; make sure they exist
    // even when forking is the first provider interaction after launch.
    ensureProviderService();
    const adapter = getProviderService().getAdapter(provider);
    if (!adapter?.forkThread) {
      return { ok: false as const, message: `Forking is not available for ${provider}.` };
    }

    const forkedThreadId = await adapter.forkThread({
      cwd: source.cwd || process.cwd(),
      providerThreadId,
    });

    const fork = sessions.createSession({
      title: `${source.title} (fork)`,
      cwd: source.cwd || undefined,
      projectCwd: source.project_cwd ?? source.cwd ?? null,
      // From the captured source: the chat may be moved into a project meanwhile.
      isChat: source.is_chat === 1,
      envMode: source.env_mode === 'worktree' ? 'worktree' : 'local',
      worktreePath: source.worktree_path ?? null,
      associatedWorktreePath: source.associated_worktree_path ?? null,
      associatedWorktreeBranch: source.associated_worktree_branch ?? null,
      associatedWorktreeRef: source.associated_worktree_ref ?? null,
      provider,
      model: source.model || undefined,
      scope: normalizeSessionScope(source.conversation_scope),
      agentId: source.agent_id || null,
      codexExecutionMode: normalizeCodexExecutionMode(source.codex_execution_mode),
      codexPermissionMode: normalizeCodexPermissionMode(source.codex_permission_mode),
      codexReasoningEffort: normalizeCodexReasoningEffort(source.codex_reasoning_effort),
      codexFastMode: normalizeCodexFastMode(source.codex_fast_mode),
      opencodePermissionMode: normalizeOpenCodePermissionMode(source.opencode_permission_mode),
      channelId: normalizeWorkspaceChannelId(source.workspace_channel_id),
      teamMode: normalizeSessionTeamMode(source.team_mode),
      teamId: source.team_id || null,
      hiddenFromThreads: options?.hiddenFromThreads === true,
    });

    if (provider === 'codex') {
      sessions.updateCodexSessionId(fork.id, forkedThreadId);
    } else if (provider === 'kimi') {
      // Stored verbatim including the `server:` provenance prefix the facade
      // stamps — resume routing depends on it.
      sessions.updateKimiSessionId(fork.id, forkedThreadId);
    } else if (provider === 'minimax') {
      sessions.updateMinimaxSessionId(fork.id, forkedThreadId);
      // The fork starts in the mode its source runs in.
      sessions.updateSessionAgentPermissionMode(fork.id, 'minimax', normalizeMinimaxPermissionMode(source.minimax_permission_mode) ?? null);
    } else {
      sessions.updateOpencodeSessionId(fork.id, forkedThreadId);
    }

    // Copy the transcript (re-keyed) so the forked pane shows the conversation.
    // The provider-side fork already carries the model context — this copy is
    // display-only, so callers that want a visually clean fork (side chats)
    // can skip it without losing context.
    if (options?.copyHistory !== false) {
      sessions.copySessionHistory(source.id, fork.id);
    }

    const row = sessions.getSession(fork.id);
    if (!row) {
      return { ok: false as const, message: 'Failed to read the forked session.' };
    }
    return { ok: true as const, session: buildSessionInfoFromRow(row) };
  }

  // Fork a Claude conversation into a new session (branch the transcript).
  async function forkSessionInternal(
    sourceSessionId: string,
    options?: { hiddenFromThreads?: boolean; copyHistory?: boolean }
  ): Promise<{ ok: true; session: SessionInfo } | { ok: false; message: string }> {
    try {
      const source = sessions.getSession(sourceSessionId);
      if (!source) {
        return { ok: false as const, message: 'Session not found.' };
      }
      const sourceProvider = (source.provider || 'claude') as AgentProvider;
      if (sourceProvider === 'codex' || sourceProvider === 'opencode' || sourceProvider === 'kimi' || sourceProvider === 'minimax') {
        // `await` matters: a bare `return` would let adapter rejections skip
        // this function's catch and surface as an unhandled renderer
        // rejection instead of the {ok:false} toast.
        return await forkProviderThreadSession(source, sourceProvider, options);
      }
      if (sourceProvider !== 'claude') {
        return {
          ok: false as const,
          message: 'Forking is only supported for Claude, Codex, OpenCode, Kimi, and MiniMax Code sessions.',
        };
      }
      // The app doesn't always persist claude_session_id (it can resume by
      // rebuilding from history). If it's missing, bootstrap a resumable
      // session from the transcript first, then fork that.
      let sourceClaudeId = source.claude_session_id || undefined;
      if (!sourceClaudeId) {
        const sourceHistory = sessions.getSessionHistory(sourceSessionId);
        if (sourceHistory.length === 0) {
          return {
            ok: false as const,
            message: 'Send a message first — there is no conversation to fork yet.',
          };
        }
        const bootstrap = await bootstrapClaudeSessionFromHistory({
          history: sourceHistory,
          cwd: source.cwd,
          model: source.model,
          betas: parseStoredBetas(source.betas),
          claudeReasoningEffort: normalizeClaudeReasoningEffort(source.claude_reasoning_effort),
        });
        sourceClaudeId = bootstrap.sessionId;
        // Persist so future forks/resumes of the source are instant.
        sessions.setClaudeSessionId(sourceSessionId, sourceClaudeId);
      }

      const forkedClaudeId = await forkClaudeAgentSession(sourceClaudeId, source.cwd || undefined);

      const fork = sessions.createSession({
        title: `${source.title} (fork)`,
        cwd: source.cwd || undefined,
        projectCwd: source.project_cwd ?? source.cwd ?? null,
        // From the captured source: the chat may be moved into a project meanwhile.
        isChat: source.is_chat === 1,
        envMode: source.env_mode === 'worktree' ? 'worktree' : 'local',
        worktreePath: source.worktree_path ?? null,
        associatedWorktreePath: source.associated_worktree_path ?? null,
        associatedWorktreeBranch: source.associated_worktree_branch ?? null,
        associatedWorktreeRef: source.associated_worktree_ref ?? null,
        provider: 'claude',
        model: source.model || undefined,
        scope: normalizeSessionScope(source.conversation_scope),
        agentId: source.agent_id || null,
        betas: parseStoredBetas(source.betas),
        claudeAccessMode: normalizeClaudeAccessMode(source.claude_access_mode),
        claudeExecutionMode: normalizeClaudeExecutionMode(
          source.claude_execution_mode,
          source.claude_access_mode
        ),
        claudeReasoningEffort: normalizeClaudeReasoningEffort(source.claude_reasoning_effort),
        channelId: normalizeWorkspaceChannelId(source.workspace_channel_id),
        teamMode: normalizeSessionTeamMode(source.team_mode),
        teamId: source.team_id || null,
        hiddenFromThreads: options?.hiddenFromThreads === true,
      });

      sessions.setClaudeSessionId(fork.id, forkedClaudeId);

      // Copy the transcript (re-keyed) so the forked pane shows the conversation.
      // Display-only (the forked agent session carries the model context);
      // side chats skip it to start visually clean, Codex-style.
      if (options?.copyHistory !== false) {
        sessions.copySessionHistory(sourceSessionId, fork.id);
      }

      const row = sessions.getSession(fork.id);
      if (!row) {
        return { ok: false as const, message: 'Failed to read the forked session.' };
      }
      return { ok: true as const, session: buildSessionInfoFromRow(row) };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false as const, message };
    }
  }

  ipcMainHandle('fork-session', async (_event, sourceSessionId: string, options?: { hiddenFromThreads?: boolean; copyHistory?: boolean }) => {
    const result = await forkSessionInternal(sourceSessionId, options);
    if (result.ok) handleSessionList(mainWindow);
    return result;
  });

  // Provider handoff: sessions are locked to one agent; switching creates a
  // new session for the target provider with the transcript copied for
  // display, and the first prompt carries a handoff brief (libs/session-handoff).
  ipcMainHandle(
    'session-handoff',
    async (
      _event,
      payload: { sessionId: string; targetProvider: AgentProvider }
    ): Promise<{ ok: true; session: SessionInfo } | { ok: false; message: string }> => {
      try {
        const source = sessions.getSession(payload?.sessionId || '');
        if (!source) {
          return { ok: false as const, message: 'Session not found.' };
        }
        const sourceProvider = (source.provider || 'claude') as AgentProvider;
        const targetProvider = payload?.targetProvider;
        if (!targetProvider || targetProvider === sourceProvider) {
          return { ok: false as const, message: 'Pick a different agent to hand off to.' };
        }
        // A handoff opens the new agent with a brief Aegis wrote from the transcript.
        if (isHumanDrivenOnlyProvider(targetProvider)) {
          return {
            ok: false as const,
            message: `${formatProviderLabel(targetProvider)} only takes messages you type. Start a new ${formatProviderLabel(targetProvider)} task instead.`,
          };
        }
        const history = sessions.getSessionHistory(source.id);
        if (collectHandoffTurns(history).length === 0) {
          return {
            ok: false as const,
            message: 'Send a message first — there is no conversation to hand off yet.',
          };
        }

        const handoff = sessions.createSession({
          title: source.title,
          cwd: source.cwd || undefined,
          projectCwd: source.project_cwd ?? source.cwd ?? null,
          // From the captured source: the chat may be moved into a project meanwhile.
          isChat: source.is_chat === 1,
          envMode: source.env_mode === 'worktree' ? 'worktree' : 'local',
          worktreePath: source.worktree_path ?? null,
          associatedWorktreePath: source.associated_worktree_path ?? null,
          associatedWorktreeBranch: source.associated_worktree_branch ?? null,
          associatedWorktreeRef: source.associated_worktree_ref ?? null,
          provider: targetProvider,
          scope: normalizeSessionScope(source.conversation_scope),
          agentId: source.agent_id || null,
          channelId: normalizeWorkspaceChannelId(source.workspace_channel_id),
          teamMode: normalizeSessionTeamMode(source.team_mode),
          teamId: source.team_id || null,
        });

        // Copy the transcript so the handoff pane shows the conversation; the
        // pending flag makes the first prompt carry the brief as <handoff_context>.
        sessions.copySessionHistory(source.id, handoff.id);
        sessions.setSessionHandoff(handoff.id, sourceProvider, source.id);

        const row = sessions.getSession(handoff.id);
        if (!row) {
          return { ok: false as const, message: 'Failed to read the handoff session.' };
        }
        return { ok: true as const, session: buildSessionInfoFromRow(row) };
      } catch (error) {
        return {
          ok: false as const,
          message: error instanceof Error ? error.message : 'Failed to create the handoff session.',
        };
      }
    }
  );

  // Claude rewind: restore files (SDK checkpoint) and/or truncate the
  // conversation back to the state before a given user message ran.
  ipcMainHandle('claude-rewind', async (_event, input: ClaudeRewindInput): Promise<ClaudeRewindResult> => {
    const { sessionId, anchorMessageId, scope, dryRun } = input || ({} as ClaudeRewindInput);
    const session = sessions.getSession(sessionId);
    if (!session) {
      return { ok: false, message: 'Session not found.', filesAvailable: false };
    }
    if (session.provider !== 'claude') {
      return { ok: false, message: 'Rewind is only available for Claude sessions.', filesAvailable: false };
    }
    if (!anchorMessageId) {
      return { ok: false, message: 'Missing rewind anchor.', filesAvailable: false };
    }

    const entry = runnerHandles.get(sessionId);
    const rewindFilesFn = entry?.provider === 'claude' ? entry.handle.rewindFiles : undefined;
    const filesAvailable = typeof rewindFilesFn === 'function';

    const runFilesRewind = async (isDryRun: boolean): Promise<ClaudeRewindFilesOutcome> => {
      try {
        return await rewindFilesFn!(anchorMessageId, { dryRun: isDryRun });
      } catch (error) {
        return { canRewind: false, error: error instanceof Error ? error.message : String(error) };
      }
    };

    if (dryRun) {
      return {
        ok: true,
        filesAvailable,
        files: filesAvailable ? await runFilesRewind(true) : null,
      };
    }

    // A steered prompt joined a turn already running: its echo is no
    // checkpoint to rewind to (the UI offers none; refuse a stale request).
    if (sessions.getSessionHistory(sessionId).some((message) =>
      message.type === 'user_prompt' && message.steer && message.promptId === anchorMessageId
    )) {
      return { ok: false, message: 'A message sent into a running turn is not a rewind point.', filesAvailable };
    }

    let filesOutcome: ClaudeRewindFilesOutcome | null = null;
    if (scope === 'files' || scope === 'both') {
      if (!filesAvailable) {
        if (scope === 'files') {
          return {
            ok: false,
            message: 'File rewind needs a live Claude runtime. Send any message in this session first, then retry.',
            filesAvailable,
          };
        }
      } else {
        filesOutcome = await runFilesRewind(false);
        if (!filesOutcome.canRewind && scope === 'files') {
          return {
            ok: false,
            message: filesOutcome.error || 'Files could not be rewound to this checkpoint.',
            filesAvailable,
            files: filesOutcome,
          };
        }
      }
    }

    let removedPrompt: string | null = null;
    if (scope === 'conversation' || scope === 'both') {
      const history = sanitizeStoredClaudeHistory(sessionId, sessions.getSessionHistory(sessionId)).messages;
      const anchorIndex = history.findIndex(
        (message) => (message as { uuid?: string }).uuid === anchorMessageId
      );
      if (anchorIndex === -1) {
        return {
          ok: false,
          message: 'The rewind anchor was not found in this session history.',
          filesAvailable,
          files: filesOutcome,
        };
      }

      // The checkpoint semantics are "before this user message ran": drop the
      // SDK user message, everything after it, and the synthesized user_prompt
      // that immediately precedes it (so its text can go back to the composer).
      let cutIndex = anchorIndex;
      for (let index = anchorIndex - 1; index >= 0; index -= 1) {
        const type = history[index]?.type;
        if (type === 'user_prompt') {
          cutIndex = index;
          break;
        }
        if (type === 'assistant' || type === 'result' || type === 'user') {
          break;
        }
      }
      const cutMessage = history[cutIndex];
      if (cutMessage?.type === 'user_prompt') {
        removedPrompt = cutMessage.prompt;
      }
      const preservedHistory = history.slice(0, cutIndex);

      if (entry) {
        entry.handle.abort();
        runnerHandles.delete(sessionId);
      }

      let lastPrompt = '';
      for (let index = preservedHistory.length - 1; index >= 0; index -= 1) {
        const message = preservedHistory[index];
        if (message?.type === 'user_prompt') {
          lastPrompt = message.prompt;
          break;
        }
      }

      sessions.replaceSessionHistory(sessionId, preservedHistory);
      sessions.updateSessionStatus(sessionId, 'completed');
      sessions.updateLastPrompt(sessionId, lastPrompt);
      sessions.setClaudeSessionId(sessionId, null);

      broadcast(mainWindow, {
        type: 'session.history',
        payload: { sessionId, status: 'completed', messages: preservedHistory },
      });
      broadcast(mainWindow, {
        type: 'session.status',
        payload: {
          sessionId,
          status: 'completed',
          provider: 'claude',
          hiddenFromThreads: session.hidden_from_threads === 1,
        },
      });

      if (preservedHistory.length > 0) {
        try {
          const bootstrap = await bootstrapClaudeSessionFromHistory({
            history: preservedHistory,
            cwd: session.cwd,
            model: normalizeModel(session.model ?? undefined),
            betas: parseStoredBetas(session.betas),
            claudeReasoningEffort: normalizeClaudeReasoningEffort(session.claude_reasoning_effort),
          });
          sessions.setClaudeSessionId(sessionId, bootstrap.sessionId || null);
        } catch (error) {
          // History is already truncated; without a bootstrap the next prompt
          // simply starts a fresh CLI session over the truncated visible
          // history instead of resuming, so this is safe to only log.
          console.warn('[claude-rewind] context rebuild failed:', error);
        }
      }
    }

    return { ok: true, filesAvailable, files: filesOutcome, removedPrompt };
  });

  // Bubble rewind: restore files (SDK checkpoint) and/or truncate the
  // conversation back to the state before a given user message ran. Mirrors
  // claude-rewind's interaction; the anchor is a user-turn entry id resolved
  // from the display user_prompt's ordinal (and, when it matches, its text).
  ipcMainHandle('bubble-rewind', async (_event, input: BubbleRewindInput): Promise<ClaudeRewindResult> => {
    const { sessionId, anchorIndex, anchorPrompt, scope, dryRun } = input || ({} as BubbleRewindInput);
    const session = sessions.getSession(sessionId);
    if (!session) {
      return { ok: false, message: 'Session not found.', filesAvailable: false };
    }
    if (session.provider !== 'bubble') {
      return { ok: false, message: 'Rewind is only available for Bubble sessions.', filesAvailable: false };
    }
    // Its agent's thread can start afresh mid-conversation, so the prompts on
    // screen no longer line up with the thread's; and what it handed out would
    // not be taken back.
    if (session.session_role === 'main') {
      return { ok: false, message: "Rewind is not available in Aegis's own conversation.", filesAvailable: false };
    }

    ensureProviderService();
    const service = getProviderService();
    const anchors = await service.listRewindAnchors(sessionId);

    // Resolve the Aegis user_prompt ordinal (plus optional prompt text) to the
    // SDK user-turn entry id that anchors the rewind. Ordinal matching holds
    // because both lists are chronological and 1:1 in normal flow.
    let anchorId: string | null = null;
    const normalizedPrompt = anchorPrompt?.trim();
    if (normalizedPrompt) {
      anchorId = anchors.find((anchor) => anchor.text.trim() === normalizedPrompt)?.id ?? null;
    }
    if (!anchorId && Number.isInteger(anchorIndex) && anchorIndex >= 0 && anchorIndex < anchors.length) {
      anchorId = anchors[anchorIndex].id;
    }
    if (!anchorId) {
      return { ok: false, message: 'No rewindable message found in this Bubble session.', filesAvailable: true };
    }

    const result = await service.rewind(sessionId, anchorId, scope, dryRun);
    if (dryRun || !result.ok || scope === 'files') {
      return result;
    }

    // Conversation truncation on the Aegis transcript. Unlike Claude there is
    // no separate SDK user-message uuid in the transcript, so the display
    // user_prompt at `anchorIndex` is the cut point (drop it and everything
    // after, restoring its text to the composer).
    const history = sessions.getSessionHistory(sessionId);
    let cutPosition = -1;
    let seenUserPrompts = 0;
    for (let index = 0; index < history.length; index += 1) {
      if (history[index]?.type === 'user_prompt') {
        if (seenUserPrompts === anchorIndex) {
          cutPosition = index;
          break;
        }
        seenUserPrompts += 1;
      }
    }
    if (cutPosition < 0) {
      return {
        ok: false,
        message: 'The rewind anchor was not found in this session history.',
        filesAvailable: result.filesAvailable,
        files: result.files,
      };
    }

    const cutMessage = history[cutPosition];
    const removedPrompt = cutMessage?.type === 'user_prompt' ? cutMessage.prompt : null;
    const preservedHistory = history.slice(0, cutPosition);

    let lastPrompt = '';
    for (let index = preservedHistory.length - 1; index >= 0; index -= 1) {
      const message = preservedHistory[index];
      if (message?.type === 'user_prompt') {
        lastPrompt = message.prompt;
        break;
      }
    }

    sessions.replaceSessionHistory(sessionId, preservedHistory);
    sessions.updateSessionStatus(sessionId, 'completed');
    sessions.updateLastPrompt(sessionId, lastPrompt);

    broadcast(mainWindow, {
      type: 'session.history',
      payload: { sessionId, status: 'completed', messages: preservedHistory },
    });
    broadcast(mainWindow, {
      type: 'session.status',
      payload: {
        sessionId,
        status: 'completed',
        provider: 'bubble',
        hiddenFromThreads: session.hidden_from_threads === 1,
      },
    });

    return { ok: true, filesAvailable: result.filesAvailable, files: result.files, removedPrompt };
  });

  const movesInFlight = new Set<string>();
  setupSessionProjectIPC({
    isMoving: id => movesInFlight.has(id),
    retireRunner: retireSessionRunner,
    changed: id => broadcastSessionWorkspace(mainWindow, id),
    sourcesChanged: projectCwd => {
      for (const row of sessions.listSessions()) {
        const cwd = row.project_cwd || row.cwd;
        if (cwd && canonicalProjectPath(cwd) === projectCwd) {
          if (row.status === 'running') staleProjectSourceSessions.add(row.id);
          else retireSessionRunner(row.id);
        }
      }
    },
  });

  // 同一个会话继续聊，只是 cwd 换成隔离检出。
  ipcMainHandle('move-session-to-worktree', async (_event, sessionId: string) => {
    const row = sessions.getSession(sessionId);
    if (!row) return { ok: false, message: 'Session not found.' };
    // 只信 DB status：非 Claude 的 runner 句柄在 turn 结束后仍驻留（连接复用），
    // runnerHandles.has() 不代表正在跑
    if (row.status === 'running') {
      return { ok: false, message: 'Wait for the agent to finish before moving the thread.' };
    }
    if (row.env_mode === 'worktree' && row.worktree_path) {
      return { ok: false, message: 'This thread is already in a worktree.' };
    }
    // 起名期间重复触发会各建一个 worktree，后写的赢、先建的成孤儿——在源头拒绝
    if (movesInFlight.has(sessionId)) {
      return { ok: false, message: 'This thread is already being moved.' };
    }
    movesInFlight.add(sessionId);
    try {
      // Moving the thread changes its cwd; retire any kept-alive runner (any
      // provider) that captured the old directory at spawn.
      retireSessionRunner(sessionId);
      // 标题能产出合法分支名就直接用（标题通常已是 LLM 起的），move 保持秒级；
      // slug 化失败（如中文标题）才请该 thread 的 provider 起英文名，失败退回本地命名
      const labelHint = row.title || row.last_prompt || 'worktree';
      const nameHint = branchSlugFromHint(labelHint)
        ? labelHint
        : await generateWorktreeBranchSlug({
            prompt: labelHint,
            cwd: row.project_cwd || row.cwd || undefined,
            provider: (row.provider || 'claude') as AgentProvider,
            model: row.model || undefined,
          });
      const result = await assignIsolatedWorkspace(sessionId, nameHint);
      if (result.ok) broadcastSessionWorkspace(mainWindow, sessionId);
      return result;
    } finally {
      movesInFlight.delete(sessionId);
    }
  });

  ipcMainHandle('apply-worktree-changes', async (_event, sessionId: string) => {
    const shared = sharedWorktreeRefusal(sessionId);
    if (shared) return shared;
    // Capture before the apply: on success the row's worktree fields are
    // cleared and the directory is force-removed.
    const row = sessions.getSession(sessionId);
    const worktreePath = row?.worktree_path || null;
    const projectCwd = row?.project_cwd || null;
    const sharers = sessionsSharingWorktree(worktreePath, sessionId);
    // The worktree is force-removed without a reference check — a sibling
    // session running inside it would lose its checkout mid-turn.
    const runningSibling = worktreePath ? findRunningSessionUnderPath(worktreePath, sessionId) : null;
    if (runningSibling) {
      return {
        ok: false,
        message: `Another running session is using this worktree: ${runningSibling.title || runningSibling.id}. Wait for it to finish first.`,
      };
    }
    const result = await applyIsolatedWorkspace(sessionId);
    if (result.ok) {
      moveWorktreeSharersToProject(mainWindow, sharers, projectCwd);
      // The worktree directory is gone and the session moved back to the
      // project folder — retire its kept-alive runner plus any other runner
      // anchored inside the removed checkout.
      retireSessionRunner(sessionId);
      if (worktreePath) retireRunnersUnderPath(worktreePath);
      // The squash-merge also rewrote files in the project checkout; idle
      // runners anchored there hold stale context, same as a branch switch.
      if (projectCwd) await flushRunnersSharingGitRoot(projectCwd);
      broadcastSessionWorkspace(mainWindow, sessionId);
    }
    return result;
  });

  ipcMainHandle('discard-worktree-changes', async (_event, sessionId: string) => {
    const shared = sharedWorktreeRefusal(sessionId);
    if (shared) return shared;
    const discarding = sessions.getSession(sessionId);
    const worktreePath = discarding?.worktree_path || null;
    const sharers = sessionsSharingWorktree(worktreePath, sessionId);
    const runningSibling = worktreePath ? findRunningSessionUnderPath(worktreePath, sessionId) : null;
    if (runningSibling) {
      return {
        ok: false,
        message: `Another running session is using this worktree: ${runningSibling.title || runningSibling.id}. Wait for it to finish first.`,
      };
    }
    const result = await discardIsolatedWorkspace(sessionId);
    if (result.ok) {
      moveWorktreeSharersToProject(mainWindow, sharers, discarding?.project_cwd || null);
      // Same as apply: the checkout was force-removed; no live runner may
      // keep the dead cwd. (No project-root flush here — discard does not
      // touch the project checkout's contents.)
      retireSessionRunner(sessionId);
      if (worktreePath) retireRunnersUnderPath(worktreePath);
      broadcastSessionWorkspace(mainWindow, sessionId);
    }
    return result;
  });

  // RPC: 获取最近工作目录
  ipcMainHandle('get-recent-cwds', async (_, limit?: number) => {
    return sessions.listRecentCwds(limit);
  });

  ipcMainHandle('get-automations', async () => {
    return getAutomationSnapshot();
  });

  ipcMainHandle('save-automation', async (_event, input: UpsertAutomationInput) => {
    if (input?.botId && !bots()?.list().some((bot) => bot.id === input.botId)) throw new Error('This bot no longer exists.');
    const automation = sessions.saveAutomation(input);
    broadcastAutomationChanged(mainWindow);
    return automation;
  });

  ipcMainHandle('delete-automation', async (_event, automationId: string) => {
    const ok = sessions.deleteAutomation(automationId);
    broadcastAutomationChanged(mainWindow);
    return { ok };
  });

  ipcMainHandle('set-automation-enabled', async (_event, automationId: string, enabled: boolean) => {
    const automation = sessions.setAutomationEnabled(automationId, enabled);
    broadcastAutomationChanged(mainWindow);
    return automation;
  });

  ipcMainHandle('run-automation-now', async (_event, automationId: string) => {
    if (!automationScheduler) {
      return { ok: false, message: 'Automation scheduler is not running.' };
    }
    const result = await automationScheduler.runNow(automationId);
    broadcastAutomationChanged(mainWindow);
    return result;
  });

  ipcMainHandle('set-window-min-size', async (_event, width: number, height: number) => {
    const safeWidth = Number.isFinite(width) ? Math.max(400, Math.round(width)) : 800;
    const safeHeight = Number.isFinite(height) ? Math.max(400, Math.round(height)) : 600;

    mainWindow.setMinimumSize(safeWidth, safeHeight);

    const [currentWidth, currentHeight] = mainWindow.getSize();
    const nextWidth = Math.max(currentWidth, safeWidth);
    const nextHeight = Math.max(currentHeight, safeHeight);
    if (nextWidth !== currentWidth || nextHeight !== currentHeight) {
      mainWindow.setSize(nextWidth, nextHeight);
    }

    return { ok: true };
  });

  ipcMainHandle('search-chat-messages', async (_event, query: string, limit?: number) => {
    return sessions.searchChatMessages(query, limit);
  });

  ipcMainHandle('read-command-output', async (_event, sessionId: string, messageId: string, toolUseId: string) => {
    if (![sessionId, messageId, toolUseId].every(id => typeof id === 'string' && id.length > 0)) return null;
    return sessions.readCommandOutput(sessionId, messageId, toolUseId);
  });

  ipcMainHandle('load-older-session-history', async (_event, sessionId: string, cursor: string, limit?: number) => {
    if (isRemoteSessionId(sessionId)) return loadOlderRemoteHistory(sessionId, cursor);
    const session = sessions.getSession(sessionId);
    if (!session) {
      throw new Error('Unknown session');
    }

    const unifiedSession = toUnifiedSessionRecord(session);
    const source = getHistorySourceForSession(unifiedSession);
    const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit || 100)));
    const page = await loadVisibleSessionHistoryPage(session, source, unifiedSession, cursor, safeLimit);
    const visibleMessages = page.messages;
    const finalMessages =
      session.provider === 'claude' && session.session_origin === 'aegis'
        ? sanitizeStoredClaudeHistoryPage(sessionId, visibleMessages)
        : visibleMessages;

    return {
      sessionId,
      status: session.status as SessionInfo['status'],
      messages: finalMessages,
      cursor: page.cursor,
      hasMore: page.hasMore,
    };
  });

  // Full-history index of user prompts for the chat outline rail. Kept
  // lightweight (truncated texts + file/attachment names) so long sessions do
  // not ship their entire transcripts to the renderer twice.
  ipcMainHandle('get-session-user-prompts', async (_event, sessionId: string) => {
    const session = sessions.getSession(sessionId);
    if (!session) {
      throw new Error('Unknown session');
    }

    const unifiedSession = toUnifiedSessionRecord(session);
    const source = getHistorySourceForSession(unifiedSession);
    const messages = await (source.loadOutlineMessages
      ? source.loadOutlineMessages(unifiedSession)
      : source.loadAll(unifiedSession));
    return buildSessionUserPromptSummaries(
      session.session_role === 'main' ? stripMainBotHandoffTurns(messages) : messages
    );
  });

  const loadSessionSources = async (sessionId: string) => {
    const session = sessions.getSession(sessionId);
    if (!session) throw new Error('Unknown session');
    const unified = toUnifiedSessionRecord(session);
    const source = getHistorySourceForSession(unified);
    return collectSessionSources(
      await (source.loadUserPrompts ? source.loadUserPrompts(unified) : source.loadAll(unified))
    );
  };
  ipcMainHandle('get-session-sources', (_event, sessionId: string) => loadSessionSources(sessionId));
  ipcMainHandle('preview-session-source', async (_event, sessionId: string, filePath: string): Promise<SessionSourcePreview> => {
    try {
      const source = (await loadSessionSources(sessionId)).find(item => item.path === filePath);
      if (!source) return { kind: 'error', message: 'This attachment does not belong to this task.' };
      const target = await fsPromises.realpath(source.path);
      const stat = await fsPromises.stat(target);
      if (!stat.isFile()) return { kind: 'error', message: 'Attachment is not a file.' };
      const mime = ATTACHMENT_MIME_TYPES[extname(source.path).toLowerCase()] || '';
      const kind = mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video'
        : mime.startsWith('audio/') ? 'audio' : mime === 'application/pdf' ? 'pdf' : null;
      if (kind) {
        const { port, token } = await ensureLocalPreviewServer(target, true);
        return { kind, url: `http://127.0.0.1:${port}/${token}` };
      }
      if ((mime.startsWith('text/') || mime === 'application/json') && stat.size <= 1024 * 1024) {
        return { kind: 'text', text: await fsPromises.readFile(target, 'utf8') };
      }
      return { kind: 'file' };
    } catch {
      return { kind: 'error', message: 'Attachment is missing or could not be read.' };
    }
  });

  ipcMainHandle(
    'load-session-history-around',
    async (_event, sessionId: string, messageCreatedAt: number, before?: number, after?: number) => {
      const session = sessions.getSession(sessionId);
      if (!session) {
        throw new Error('Unknown session');
      }

      const unifiedSession = toUnifiedSessionRecord(session);
      const source = getHistorySourceForSession(unifiedSession);
      const page = await source.loadAround(
        unifiedSession,
        messageCreatedAt,
        Math.max(0, Math.min(200, Math.trunc(before ?? 30))),
        Math.max(0, Math.min(200, Math.trunc(after ?? 30)))
      );
      const visibleMessages = filterMainBotHistoryPage(session, page.messages, page.cursor);
      if (
        session.session_role === 'main' &&
        !visibleMessages.some((message) => message.createdAt === messageCreatedAt)
      ) {
        throw new Error('Target message not found in session history.');
      }
      const finalMessages =
        session.provider === 'claude' && session.session_origin === 'aegis'
          ? sanitizeStoredClaudeHistoryPage(sessionId, visibleMessages)
          : visibleMessages;

      return {
        sessionId,
        status: session.status as SessionInfo['status'],
        messages: finalMessages,
        cursor: page.cursor,
        hasMore: page.hasMore,
      };
    }
  );

  // RPC: 获取 Claude 模型配置(官方目录优先,本地记录兜底)
  ipcMainHandle('get-claude-model-config', async () => {
    return getClaudeModelConfigWithCatalog();
  });

  ipcMainHandle('get-wechat-html-generator-config', async () => {
    return loadWechatHtmlGeneratorConfig();
  });

  ipcMainHandle('save-wechat-html-generator-config', async (_, config: WechatMarkdownHtmlGeneratorConfig) => {
    return saveWechatHtmlGeneratorConfig(config);
  });

  ipcMainHandle('generate-wechat-markdown-html', async (_, input: WechatMarkdownHtmlGenerationInput) => {
    return generateWechatMarkdownHtml(input);
  });

  ipcMainHandle('write-wechat-clipboard-html', async (_, input: WechatClipboardHtmlWriteInput) => {
    try {
      const html = typeof input?.html === 'string' ? input.html : '';
      if (!html.trim()) {
        return { ok: false, error: 'HTML 内容为空' };
      }
      clipboard.writeHTML(html);
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });

  // RPC: 获取 Claude usage 报表
  ipcMainHandle('get-claude-usage-report', async (_, days?: ClaudeUsageRangeDays) => {
    return sessions.getClaudeUsageReport(days);
  });

  ipcMainHandle('get-codex-usage-report', async (_, days?: ClaudeUsageRangeDays) => {
    return sessions.getCodexUsageReport(days);
  });

  ipcMainHandle('get-opencode-usage-report', async (_, days?: ClaudeUsageRangeDays) => {
    return sessions.getOpencodeUsageReport(days);
  });

  // RPC: 任意 provider 的 usage 报表(kimi/grok/pi 走 Claude 协议报表)
  ipcMainHandle('get-agent-usage-report', async (_, provider: AgentProvider, days?: ClaudeUsageRangeDays) => {
    return sessions.getAgentUsageReport(provider, days);
  });

  // RPC: 获取 Codex 模型配置
  ipcMainHandle('get-codex-model-config', async () => {
    return getCodexModelConfig();
  });

  ipcMainHandle('save-codex-model-visibility', async (_event, enabledModels: string[]) => {
    return saveCodexModelVisibility(enabledModels);
  });

  ipcMainHandle('get-codex-runtime-status', async () => {
    return getCodexRuntimeStatus();
  });

  ipcMainHandle('get-codex-rate-limits', async () => {
    ensureProviderService();
    const rateLimits = await getProviderService().getRateLimits('codex');
    if (!rateLimits) {
      throw new Error('Codex rate limits are not available from this runtime.');
    }
    return rateLimits;
  });

  ipcMainHandle('get-claude-plan-usage', async () => {
    return getClaudePlanUsage();
  });

  ipcMainHandle('get-devin-plan-usage', async () => {
    return getDevinPlanUsage();
  });

  ipcMainHandle('get-grok-plan-usage', async () => {
    return getGrokPlanUsage();
  });

  // Read with mcode's own sign-in; the token stays in the main process.
  ipcMainHandle('get-minimax-plan-usage', async () => {
    return getMinimaxPlanUsage();
  });

  ipcMainHandle('get-antigravity-plan-usage', async () => {
    return getAntigravityPlanUsage();
  });

  // The query runs here with the Harness's own key; only the balance crosses to the renderer.
  ipcMainHandle('get-deepseek-balance', async () => {
    return getDeepseekBalance();
  });

  ipcMainHandle('get-qoder-plan-usage', async () => {
    ensureProviderService();
    return getProviderService().getPlanUsage('qoder');
  });

  ipcMainHandle('codex-get-composer-capabilities', async () => {
    ensureProviderService();
    return getProviderService().getComposerCapabilities('codex');
  });

  // Local marketplaces (bundled runtimes, personal plugins) ship logos as
  // absolute file paths, which the renderer cannot load under its CSP —
  // inline the image files as data URLs into `logoUrl` instead. Oversized
  // raster logos (bundled app icons ship at ~1MB) are downscaled first so
  // list payloads stay small.
  const PLUGIN_LOGO_INLINE_MAX_BYTES = 512 * 1024;
  const PLUGIN_LOGO_SOURCE_MAX_BYTES = 4 * 1024 * 1024;
  const PLUGIN_LOGO_RESIZE_PX = 128;
  const PLUGIN_LOGO_MIME: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
  };
  const pluginLogoDataUrls = new Map<string, string | null>();

  const localPluginImageToDataUrl = (filePath: string | undefined): string | null => {
    if (!filePath || !isAbsolute(filePath)) return null;
    const mime = PLUGIN_LOGO_MIME[extname(filePath).toLowerCase()];
    if (!mime) return null;
    try {
      const stat = statSync(filePath);
      if (!stat.isFile() || stat.size > PLUGIN_LOGO_SOURCE_MAX_BYTES) return null;
      const cacheKey = `${filePath}:${stat.mtimeMs}`;
      const cached = pluginLogoDataUrls.get(cacheKey);
      if (cached !== undefined) return cached;

      let dataUrl: string | null = null;
      if (stat.size <= PLUGIN_LOGO_INLINE_MAX_BYTES) {
        dataUrl = `data:${mime};base64,${readFileSync(filePath).toString('base64')}`;
      } else if (mime === 'image/png' || mime === 'image/jpeg') {
        const image = nativeImage.createFromPath(filePath);
        if (!image.isEmpty()) {
          const resized = image.resize({
            width: PLUGIN_LOGO_RESIZE_PX,
            height: PLUGIN_LOGO_RESIZE_PX,
          });
          dataUrl = `data:image/png;base64,${resized.toPNG().toString('base64')}`;
        }
      }
      pluginLogoDataUrls.set(cacheKey, dataUrl);
      return dataUrl;
    } catch {
      return null;
    }
  };

  const inlineLocalPluginLogo = (plugin: ProviderPluginDescriptor): ProviderPluginDescriptor => {
    const pluginInterface = plugin.interface;
    if (!pluginInterface || pluginInterface.logoUrl) return plugin;
    const dataUrl =
      localPluginImageToDataUrl(pluginInterface.logo) ??
      localPluginImageToDataUrl(pluginInterface.composerIcon);
    if (!dataUrl) return plugin;
    return { ...plugin, interface: { ...pluginInterface, logoUrl: dataUrl } };
  };

  // Skills discover icons by convention from their assets/ directory; the
  // descriptor carries them as local file paths, inlined here the same way.
  const inlineLocalSkillIcons = (skill: ProviderSkillDescriptor): ProviderSkillDescriptor => {
    const skillInterface = skill.interface;
    if (!skillInterface || (!skillInterface.iconSmall && !skillInterface.iconLarge)) return skill;
    const iconLarge = localPluginImageToDataUrl(skillInterface.iconLarge ?? undefined);
    const iconSmall = localPluginImageToDataUrl(skillInterface.iconSmall ?? undefined);
    if (!iconLarge && !iconSmall) return skill;
    return {
      ...skill,
      interface: {
        ...skillInterface,
        ...(iconLarge ? { iconLarge } : {}),
        ...(iconSmall ? { iconSmall } : {}),
      },
    };
  };

  // Skill detail renders the SKILL.md body; paths come from skills/list.
  ipcMainHandle('codex-read-skill-content', async (_event, skillPath: string) => {
    if (!isAbsolute(skillPath) || extname(skillPath).toLowerCase() !== '.md') {
      return { ok: false as const, message: 'Not a skill markdown file.' };
    }
    try {
      const stat = statSync(skillPath);
      if (!stat.isFile() || stat.size > 1024 * 1024) {
        return { ok: false as const, message: 'Skill file is missing or too large.' };
      }
      return { ok: true as const, content: readFileSync(skillPath, 'utf8') };
    } catch (error) {
      return {
        ok: false as const,
        message: error instanceof Error ? error.message : 'Failed to read skill file.',
      };
    }
  });

  ipcMainHandle('codex-mcp-status-list', async () => {
    ensureProviderService();
    const adapter = getProviderService().getAdapter('codex');
    if (!adapter?.listMcpServerStatus) {
      return { ok: false as const, message: 'Codex adapter is not available.', servers: [] };
    }
    try {
      const servers = await adapter.listMcpServerStatus();
      return { ok: true as const, servers };
    } catch (error) {
      return { ok: false as const, message: String(error), servers: [] };
    }
  });

  ipcMainHandle('codex-mcp-oauth-login', async (_event, serverName: string) => {
    ensureProviderService();
    const adapter = getProviderService().getAdapter('codex');
    if (!adapter?.startMcpOauthLogin || typeof serverName !== 'string' || !serverName.trim()) {
      return { ok: false as const, message: 'Codex adapter is not available.' };
    }
    try {
      const { authorizationUrl } = await adapter.startMcpOauthLogin(serverName);
      // Open the provider's consent page directly — the renderer only needs
      // the outcome, which arrives as codex.mcpOauthLoginCompleted.
      await shell.openExternal(authorizationUrl);
      return { ok: true as const, authorizationUrl };
    } catch (error) {
      return { ok: false as const, message: String(error) };
    }
  });

  ipcMainHandle('codex-list-skills', async (_event, input?: Omit<ProviderListSkillsInput, 'provider'>) => {
    ensureProviderService();
    const result = await getProviderService().listSkills({
      provider: 'codex',
      cwd: input?.cwd,
      threadId: input?.threadId,
      forceReload: input?.forceReload,
    });
    return {
      ...result,
      skills: result.skills.map(inlineLocalSkillIcons),
    };
  });

  ipcMainHandle('kimi-list-skills', async (_event, input?: Omit<ProviderListSkillsInput, 'provider'>) => {
    ensureProviderService();
    return getProviderService().listSkills({
      provider: 'kimi',
      cwd: input?.cwd,
      threadId: input?.threadId,
      forceReload: input?.forceReload,
    });
  });

  ipcMainHandle('qoder-list-skills', async (_event, input?: Omit<ProviderListSkillsInput, 'provider'>) => {
    ensureProviderService();
    return getProviderService().listSkills({
      provider: 'qoder',
      cwd: input?.cwd,
      threadId: input?.threadId,
      forceReload: input?.forceReload,
    });
  });

  ipcMainHandle('bubble-list-skills', async (_event, input?: Omit<ProviderListSkillsInput, 'provider'>) => {
    ensureProviderService();
    return getProviderService().listSkills({
      provider: 'bubble',
      cwd: input?.cwd,
      threadId: input?.threadId,
      forceReload: input?.forceReload,
    });
  });

  ipcMainHandle('grok-list-skills', async (_event, input?: Omit<ProviderListSkillsInput, 'provider'>) => {
    ensureProviderService();
    return getProviderService().listSkills({
      provider: 'grok',
      cwd: input?.cwd,
      threadId: input?.threadId,
      forceReload: input?.forceReload,
    });
  });

  ipcMainHandle('devin-list-skills', async (_event, input?: Omit<ProviderListSkillsInput, 'provider'>) => {
    ensureProviderService();
    return getProviderService().listSkills({
      provider: 'devin',
      cwd: input?.cwd,
      threadId: input?.threadId,
      forceReload: input?.forceReload,
    });
  });

  ipcMainHandle('mimo-list-skills', async (_event, input?: Omit<ProviderListSkillsInput, 'provider'>) => {
    ensureProviderService();
    return getProviderService().listSkills({
      provider: 'mimo',
      cwd: input?.cwd,
      threadId: input?.threadId,
      forceReload: input?.forceReload,
    });
  });

  ipcMainHandle('deepseek-list-skills', async (_event, input?: Omit<ProviderListSkillsInput, 'provider'>) => {
    ensureProviderService();
    return getProviderService().listSkills({
      provider: 'deepseek',
      cwd: input?.cwd,
      threadId: input?.threadId,
      forceReload: input?.forceReload,
    });
  });

  ipcMainHandle('codex-list-plugins', async (_event, input?: Omit<ProviderListPluginsInput, 'provider'>) => {
    ensureProviderService();
    const result = await getProviderService().listPlugins({
      provider: 'codex',
      cwd: input?.cwd,
      threadId: input?.threadId,
      forceReload: input?.forceReload,
      forceRemoteSync: input?.forceRemoteSync,
    });
    return {
      ...result,
      marketplaces: result.marketplaces.map((marketplace) => ({
        ...marketplace,
        plugins: marketplace.plugins.map(inlineLocalPluginLogo),
      })),
    };
  });

  ipcMainHandle('codex-read-plugin', async (_event, input: Omit<ProviderReadPluginInput, 'provider'>) => {
    ensureProviderService();
    const result = await getProviderService().readPlugin({
      provider: 'codex',
      marketplacePath: input.marketplacePath,
      remoteMarketplaceName: input.remoteMarketplaceName,
      pluginName: input.pluginName,
    });
    return {
      ...result,
      plugin: {
        ...result.plugin,
        summary: inlineLocalPluginLogo(result.plugin.summary),
      },
    };
  });

  ipcMainHandle('codex-install-plugin', async (_event, input: Omit<ProviderInstallPluginInput, 'provider'>) => {
    ensureProviderService();
    return getProviderService().installPlugin({
      provider: 'codex',
      marketplacePath: input.marketplacePath,
      remoteMarketplaceName: input.remoteMarketplaceName,
      pluginName: input.pluginName,
    });
  });

  ipcMainHandle('codex-uninstall-plugin', async (_event, input: Omit<ProviderUninstallPluginInput, 'provider'>) => {
    ensureProviderService();
    return getProviderService().uninstallPlugin({
      provider: 'codex',
      pluginId: input.pluginId,
    });
  });

  // Claude plugins are managed from local files (~/.claude/plugins) and the
  // claude CLI — no provider adapter involved.
  ipcMainHandle('opencode-list-skills', async (_event, input?: Omit<ProviderListSkillsInput, 'provider'>) => {
    ensureProviderService();
    return getProviderService().listSkills({
      provider: 'opencode',
      cwd: input?.cwd,
      forceReload: input?.forceReload,
    });
  });

  ipcMainHandle('claude-list-plugins', async () => {
    const result = listClaudePlugins();
    return {
      ...result,
      marketplaces: result.marketplaces.map((marketplace) => ({
        ...marketplace,
        plugins: marketplace.plugins.map(inlineLocalPluginLogo),
      })),
    };
  });

  ipcMainHandle('claude-read-plugin', async (_event, pluginId: string) => {
    const result = readClaudePlugin(pluginId);
    return {
      ...result,
      plugin: {
        ...result.plugin,
        summary: inlineLocalPluginLogo(result.plugin.summary),
      },
    };
  });

  ipcMainHandle('claude-install-plugin', async (_event, pluginId: string) => {
    return installClaudePlugin(pluginId);
  });

  ipcMainHandle('claude-uninstall-plugin', async (_event, pluginId: string) => {
    return uninstallClaudePlugin(pluginId);
  });

  ipcMainHandle('get-opencode-model-config', async () => {
    return getOpencodeModelConfig();
  });

  ipcMainHandle('save-opencode-model-visibility', async (_event, enabledModels: string[]) => {
    return saveOpencodeModelVisibility(enabledModels);
  });

  ipcMainHandle('get-opencode-runtime-status', async () => {
    return getOpencodeRuntimeStatus();
  });

  ipcMainHandle('get-kimi-model-config', async () => {
    const config = await getKimiModelConfig();
    // Thinking effort tiers (k3-class `support_efforts`) only exist in the
    // server's model metadata. NEVER block this call on daemon I/O — the
    // composer resolves its model selection from this config, and a slow
    // response paints raw model ids / stale defaults that later snap to the
    // real labels (visible flicker). Merge synchronously from the cache;
    // otherwise return the CLI config now, warm the cache in the background,
    // and nudge the renderer to refetch (which then hits the cache).
    try {
      ensureProviderService();
      const kimiAdapter = getProviderService().getAdapter('kimi') as
        | {
            peekServerModels?: () => Array<Record<string, unknown>> | null;
            getServerModels?: () => Promise<Array<Record<string, unknown>> | null>;
          }
        | null;
      const cachedModels = kimiAdapter?.peekServerModels?.();
      if (cachedModels) {
        return mergeKimiServerModelMetadata(config, cachedModels);
      }
      void kimiAdapter
        ?.getServerModels?.()
        .then((serverModels) => {
          if (serverModels && !mainWindow.isDestroyed()) {
            broadcast(mainWindow, { type: 'kimi.modelConfigUpdated', payload: {} });
          }
        })
        .catch(() => {});
    } catch (error) {
      console.warn('[Kimi] server model metadata enrichment failed:', error);
    }
    return config;
  });

  ipcMainHandle('get-kimi-runtime-status', async () => {
    return getKimiRuntimeStatus();
  });

  ipcMainHandle('get-grok-runtime-status', async () => {
    return getGrokRuntimeStatus();
  });

  ipcMainHandle('get-grok-model-config', async () => {
    return getGrokModelConfig();
  });

  ipcMainHandle('get-deepseek-model-config', async () => {
    return getDeepseekModelConfig();
  });

  ipcMainHandle('get-devin-model-config', async () => {
    return getDevinModelConfig();
  });

  ipcMainHandle('get-devin-runtime-status', async () => {
    return getDevinRuntimeStatus();
  });

  ipcMainHandle('get-devin-thought-levels', async (_event, model?: string | null) => {
    return getDevinThoughtLevels(typeof model === 'string' ? model : null);
  });

  ipcMainHandle('get-mimo-model-config', async () => {
    return getMimoModelConfig();
  });

  ipcMainHandle('get-mimo-runtime-status', async () => {
    return getMimoRuntimeStatus();
  });

  ipcMainHandle('get-minimax-model-config', async () => {
    return getMinimaxModelConfig();
  });

  ipcMainHandle('get-minimax-runtime-status', async () => {
    return getMinimaxRuntimeStatus();
  });

  ipcMainHandle('get-minimax-thinking-efforts', async (_event, model?: string | null) => {
    return getMinimaxThinkingEfforts(typeof model === 'string' ? model : null);
  });

  // Antigravity: everything here is read over ACP from `agy acp` itself.
  ipcMainHandle('get-antigravity-model-config', async (_event, maxAgeMs?: number) => {
    return getAntigravityModelConfig(typeof maxAgeMs === 'number' ? { maxAgeMs } : {});
  });

  ipcMainHandle('get-antigravity-runtime-status', async (_event, refresh?: boolean) => {
    if (refresh === true) invalidateAntigravityPlanUsageCache();
    return getAntigravityRuntimeStatus(refresh === true);
  });

  ipcMainHandle('get-antigravity-thought-levels', async (_event, model?: string | null) => {
    return getAntigravityThoughtLevels(typeof model === 'string' ? model : null);
  });

  // The executable override: a path the user chose, run as is.
  ipcMainHandle('set-antigravity-cli-path', async (_event, value?: string | null) => {
    const next = typeof value === 'string' ? value.trim() : '';
    const problem = describeAntigravityCliPathProblem(next);
    if (problem) return { ok: false as const, message: problem };
    setAppPreferences({ antigravityCliPath: next });
    invalidateAntigravityPlanUsageCache();
    return { ok: true as const, status: await getAntigravityRuntimeStatus(true) };
  });

  ipcMainHandle('get-pi-model-config', async () => {
    return getPiModelConfig();
  });

  ipcMainHandle('get-bubble-model-config', async () => {
    // Local-only fast path returns immediately; live provider discovery runs
    // in the background and, when it changes the catalog, notifies the
    // renderer to refetch (the refetch reads the refreshed disk cache).
    const result = await getBubbleModelConfig();
    void refreshBubbleModelCatalog().then((changed) => {
      if (changed && !mainWindow.isDestroyed()) {
        broadcast(mainWindow, { type: 'bubble.modelCatalogUpdated', payload: {} });
      }
    });
    return result;
  });

  ipcMainHandle('get-bubble-providers-config', async () => {
    return getBubbleProvidersConfig();
  });

  ipcMainHandle('get-bubble-provider-key', async (_event, providerId: string) => {
    return getBubbleProviderKey(providerId);
  });

  ipcMainHandle('set-bubble-provider-key', async (_event, providerId: string, apiKey: string) => {
    return setBubbleProviderKey(providerId, apiKey);
  });

  ipcMainHandle('remove-bubble-provider', async (_event, providerId: string) => {
    return removeBubbleProvider(providerId);
  });

  ipcMainHandle('set-bubble-default-provider', async (_event, providerId: string) => {
    return setBubbleDefaultProvider(providerId);
  });

  ipcMainHandle('set-bubble-provider-enabled', async (_event, providerId: string, enabled: boolean) => {
    return setBubbleProviderEnabled(providerId, enabled);
  });

  ipcMainHandle('get-deepseek-key-status', async () => {
    return getDeepseekKeyStatus();
  });

  // Full effective key, fetched on demand when the settings-page editor opens
  // so the input can be prefilled behind the password mask (the Bubble
  // getBubbleProviderKey pattern). The bulk status never carries keys.
  ipcMainHandle('get-deepseek-api-key', async () => {
    return resolveDeepseekApiKey() ?? '';
  });

  ipcMainHandle('set-deepseek-api-key', async (_event, apiKey: string) => {
    setStoredDeepseekApiKey(apiKey);
    return getDeepseekKeyStatus();
  });

  ipcMainHandle('clear-deepseek-api-key', async () => {
    clearStoredDeepseekApiKey();
    return getDeepseekKeyStatus();
  });

  ipcMainHandle('get-qoder-model-config', async () => getQoderModelConfig());

  ipcMainHandle('get-claude-runtime-status', async (_event, model?: string | null) => {
    return getClaudeRuntimeStatus(model);
  });

  ipcMainHandle('get-skill-market-hot', async (_event, limit?: number) => {
    return getSkillMarketHot(limit);
  });

  ipcMainHandle('search-skill-market', async (_event, query: string, limit?: number) => {
    return searchSkillMarket(query, limit);
  });

  ipcMainHandle('get-skill-market-detail', async (_event, id: string) => {
    return getSkillMarketDetail(id);
  });

  ipcMainHandle('install-skill-from-market', async (_event, id: string) => {
    const result = await installSkillFromMarket(id);
    if (result.ok) {
      // A live Claude runner fixed its skill list at spawn; retire kept-alive
      // runners (doom busy ones) so `/<new-skill>` works on the next turn.
      // (The ipc/skill-market module registration shadows this handler and
      // does the same via ctx.onClaudeSkillsChanged — keep them in sync.)
      flushClaudeRunners();
    }
    return result;
  });

  ipcMainHandle(
    'expand-claude-skill-prompt',
    async (_event, skillFilePath: string, skillName: string, userPrompt: string) => {
      try {
        return {
          ok: true,
          prompt: expandClaudeSkillPrompt({
            skillFilePath,
            skillName,
            userPrompt,
          }),
        };
      } catch (error) {
        return {
          ok: false,
          message: error instanceof Error ? error.message : String(error),
        };
      }
    }
  );

  ipcMainHandle('get-memory-workspace', async (_event, projectCwd?: string | null) => {
    return getMemoryWorkspace(projectCwd);
  });

  ipcMainHandle('save-memory-document', async (_event, filePath: string, content: string) => {
    return saveMemoryDocument(filePath, content);
  });

  // RPC: 本机 agent 运行时检测目录(onboarding / provider 状态)
  ipcMainHandle('get-agent-runtime-directory', async (_event, force?: boolean) => {
    return getAgentRuntimeDirectory(force === true);
  });

  ipcMainHandle('check-agent-runtime', async (_event, provider: AgentProvider) => {
    return checkAgentRuntime(provider);
  });

  ipcMainHandle('install-agent-runtime', async (_event, provider: AgentProvider) => {
    return installAgentRuntime(provider);
  });

  // RPC: GitHub pull-request directory (gh CLI backed)
  ipcMainHandle('pull-requests-list', async (_event, forceReload?: boolean) => {
    return listPullRequests(forceReload === true);
  });

  ipcMainHandle(
    'pull-requests-detail',
    async (_event, input: { repo: string; number: number; forceReload?: boolean }) => {
      return getPullRequestDetail(input.repo, input.number, input.forceReload === true);
    }
  );

  ipcMainHandle(
    'pull-requests-merge',
    async (_event, input: { repo: string; number: number; method: 'merge' | 'squash' | 'rebase' }) => {
      return mergePullRequest(input);
    }
  );

  ipcMainHandle(
    'pull-requests-comment',
    async (_event, input: { repo: string; number: number; body: string }) => {
      return addPullRequestComment(input);
    }
  );

  ipcMainHandle(
    'pull-requests-diff',
    async (_event, input: { repo: string; number: number; forceReload?: boolean }) => {
      return getPullRequestDiff(input.repo, input.number, input.forceReload === true);
    }
  );

  ipcMainHandle(
    'pull-requests-commits',
    async (_event, input: { repo: string; number: number; forceReload?: boolean }) => {
      return getPullRequestCommits(input.repo, input.number, input.forceReload === true);
    }
  );

  ipcMainHandle(
    'pull-requests-set-draft',
    async (_event, input: { repo: string; number: number; draft: boolean }) => {
      return setPullRequestDraft(input);
    }
  );

  // RPC: 用户资料(展示名/handle,用于 Usage 档案头)
  ipcMainHandle('get-user-profile', async () => {
    return getUserProfile();
  });

  ipcMainHandle('save-user-profile', async (_event, update: UserProfileUpdate) => {
    return saveUserProfile(update);
  });

  // RPC: 获取字体设置
  ipcMainHandle('get-font-settings', async () => {
    return getFontSettings();
  });

  // RPC: 保存字体选择
  ipcMainHandle('save-font-selections', async (_event, selections: FontSettingsPayload['selections']) => {
    return saveFontSelections(selections);
  });

  // RPC: 列出系统字体
  ipcMainHandle('list-system-fonts', async () => {
    return listSystemFonts();
  });

  // RPC: 导入字体文件
  ipcMainHandle('import-font-file', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      filters: [
        {
          name: 'Fonts',
          extensions: ['ttf', 'otf', 'woff', 'woff2'],
        },
      ],
    });

    if (result.canceled || !result.filePaths[0]) {
      return null;
    }

    return importFontFile(result.filePaths[0]);
  });

  // RPC: 删除导入字体
  ipcMainHandle('delete-imported-font', async (_event, fontId: string) => {
    return deleteImportedFont(fontId);
  });

  // RPC: 选择目录
  ipcMainHandle('select-directory', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory'],
    });
    return result.canceled ? null : result.filePaths[0];
  });

  // RPC: 选择附件（文件/图片）
  ipcMainHandle('select-attachments', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'Supported',
          extensions: ['txt', 'md', 'json', 'log', 'pdf', 'docx', 'png', 'jpg', 'jpeg'],
        },
      ],
    });

    if (result.canceled) {
      return [] as Attachment[];
    }

    const attachments: Attachment[] = [];
    let skipped = 0;

    for (const filePath of result.filePaths) {
      const attachment = toAttachment(filePath);
      if (attachment) {
        attachments.push(attachment);
      } else {
        skipped += 1;
      }
    }

    if (skipped > 0) {
      broadcast(mainWindow, {
        type: 'runner.error',
        payload: {
          message: `Skipped ${skipped} file(s): only .txt/.md/.json/.log/.pdf/.docx/.png/.jpg are supported (<=10MB).`,
        },
      });
    }

    return attachments;
  });

  // RPC: 读取图片预览（data URL）
  ipcMainHandle('read-computer-use-artifact', async (_event, sessionId: string, sha256: string) => {
    const artifact = resolveComputerUseArtifact(app.getPath('userData'), sessionId, sha256);
    if (!artifact) return null;
    return `data:${artifact.mimeType};base64,${artifact.bytes.toString('base64')}`;
  });

  ipcMainHandle('read-computer-use-app-icon', async (_event, appQuery: string) => {
    return readComputerUseAppIconDataUrl(typeof appQuery === 'string' ? appQuery : '');
  });

  ipcMainHandle('open-computer-use-preview', async (_event, input: import('../shared/computer-use').ComputerUsePreviewOpenInput) => {
    return openComputerUsePreviewWindow(input);
  });

  ipcMainHandle('close-computer-use-preview', async () => {
    closeComputerUsePreviewWindow();
    return { ok: true, open: false };
  });

  ipcMainHandle('get-computer-use-preview-state', async () => {
    return getComputerUsePreviewSnapshot();
  });

  ipcMainOn('fit-computer-use-preview', (event, width: number, height: number) => {
    fitComputerUsePreview(event.sender.id, width, height);
  });


  ipcMainHandle('stop-computer-use', async (_event, sessionId: string) => {
    stopComputerUseSession(mainWindow, sessionId);
    return { ok: true };
  });

  ipcMainHandle('read-attachment-preview', async (_event, filePath: string) => {
    const spec = getAttachmentSpec(filePath);
    if (!spec || spec.kind !== 'image') {
      return null;
    }

    try {
      const stat = statSync(filePath);
      if (!stat.isFile() || stat.size > MAX_ATTACHMENT_BYTES) {
        return null;
      }
      const buffer = readFileSync(filePath);
      return `data:${spec.mimeType};base64,${buffer.toString('base64')}`;
    } catch {
      return null;
    }
  });

  // RPC: 将附件下载到系统 Downloads 目录，重名时自动添加序号。
  ipcMainHandle('download-attachment', async (_event, filePath: string, suggestedName?: string) => {
    const spec = getAttachmentSpec(filePath);
    if (!spec || !existsSync(filePath) || !statSync(filePath).isFile()) {
      return { filePath: null, error: 'Attachment is no longer available.' };
    }

    const downloadsDir = app.getPath('downloads');
    const safeName = basename(suggestedName?.trim() || basename(filePath));
    const extension = extname(safeName);
    const stem = extension ? safeName.slice(0, -extension.length) : safeName;
    let targetPath = join(downloadsDir, safeName);
    let suffix = 2;
    while (existsSync(targetPath)) {
      targetPath = join(downloadsDir, `${stem} (${suffix})${extension}`);
      suffix += 1;
    }

    await fsPromises.copyFile(filePath, targetPath);
    return { filePath: targetPath };
  });

  // RPC: 获取项目文件树
  ipcMainHandle('get-project-tree', async (_event, cwd: string) => {
    if (!cwd) {
      return null;
    }
    return readProjectTree(cwd);
  });

  ipcMainHandle('create-project-attachment', async (_event, cwd: string, filePath: string) => {
    if (!cwd || !filePath) {
      return null;
    }

    return toProjectAttachment(cwd, filePath);
  });

  ipcMainHandle('create-project-file', async (_event, cwd: string, parentPath: string, name: string) => {
    return createProjectEntry(cwd, parentPath, name, 'file');
  });

  ipcMainHandle('create-project-folder', async (_event, cwd: string, parentPath: string, name: string) => {
    return createProjectEntry(cwd, parentPath, name, 'folder');
  });

  ipcMainHandle('move-project-entry', async (_event, cwd: string, sourcePath: string, targetParentPath: string) => {
    return moveProjectEntry(cwd, sourcePath, targetParentPath);
  });

  ipcMainHandle('delete-project-entry', async (_event, cwd: string, targetPath: string) => {
    return deleteProjectEntry(cwd, targetPath);
  });

  ipcMainHandle(
    'select-markdown-image-asset',
    async (
      _event,
      cwd: string,
      markdownFilePath: string
    ): Promise<{ ok: true; relativePath: string; name: string } | { ok: false; message: string } | null> => {
      if (!cwd || !markdownFilePath) {
        return { ok: false, message: 'Missing project or Markdown file path.' };
      }

      const resolvedMarkdown = resolve(cwd || '.', markdownFilePath || '');
      const markdownValidation = await validateProjectFilePath(cwd, resolvedMarkdown);
      if (!markdownValidation.ok) {
        return { ok: false, message: markdownValidation.message };
      }

      const result = await dialog.showOpenDialog(mainWindow, {
        properties: ['openFile'],
        filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'] }],
      });

      if (result.canceled || !result.filePaths[0]) {
        return null;
      }

      const sourcePath = result.filePaths[0];
      const ext = extname(sourcePath).toLowerCase();
      if (!['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'].includes(ext)) {
        return { ok: false, message: 'Only image files can be inserted.' };
      }

      let sourceStat;
      try {
        sourceStat = await fsPromises.stat(sourcePath);
      } catch {
        return { ok: false, message: 'Selected image was not found.' };
      }

      if (!sourceStat.isFile()) {
        return { ok: false, message: 'Selected image is not a file.' };
      }
      if (sourceStat.size > MAX_ATTACHMENT_BYTES) {
        return { ok: false, message: 'Selected image is too large.' };
      }

      const markdownDir = resolve(markdownValidation.targetReal, '..');
      const markdownBase = basename(markdownValidation.targetReal).replace(/\.(md|markdown)$/i, '') || 'document';
      const assetDir = resolve(markdownDir, `${markdownBase}.assets`);
      if (!isPathWithinRoot(cwd, assetDir)) {
        return { ok: false, message: 'Image asset directory is outside the project.' };
      }

      const safeBaseName = basename(sourcePath, ext)
        .replace(/[^\w.-]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 72) || 'image';

      let fileName = `${safeBaseName}${ext}`;
      let targetPath = resolve(assetDir, fileName);
      let suffix = 2;
      while (existsSync(targetPath)) {
        fileName = `${safeBaseName}-${suffix}${ext}`;
        targetPath = resolve(assetDir, fileName);
        suffix += 1;
      }

      if (!isPathWithinRoot(cwd, targetPath)) {
        return { ok: false, message: 'Image asset target is outside the project.' };
      }

      try {
        await fsPromises.mkdir(assetDir, { recursive: true });
        await fsPromises.copyFile(sourcePath, targetPath);
      } catch (error) {
        return { ok: false, message: `Failed to copy image: ${String(error)}` };
      }

      const relativePath = relative(markdownDir, targetPath).replace(/\\/g, '/');
      return { ok: true, relativePath, name: fileName };
    }
  );

  // RPC: 选择皮肤壁纸图片,拷贝到 userData/skins 并返回 data URL。
  ipcMainHandle(
    'select-skin-image',
    async (): Promise<{ ok: true; fileName: string; dataUrl: string } | { ok: false; message: string } | null> => {
      const result = await dialog.showOpenDialog(mainWindow, {
        properties: ['openFile'],
        filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }],
      });

      if (result.canceled || !result.filePaths[0]) {
        return null;
      }

      const sourcePath = result.filePaths[0];
      const ext = extname(sourcePath).toLowerCase();
      const mimeType = SKIN_IMAGE_MIME_BY_EXTENSION[ext];
      if (!mimeType) {
        return { ok: false, message: 'Only PNG, JPG, GIF, or WebP images are supported.' };
      }

      let sourceStat;
      try {
        sourceStat = await fsPromises.stat(sourcePath);
      } catch {
        return { ok: false, message: 'Selected image was not found.' };
      }
      if (!sourceStat.isFile()) {
        return { ok: false, message: 'Selected image is not a file.' };
      }
      if (sourceStat.size > MAX_SKIN_IMAGE_BYTES) {
        return { ok: false, message: 'Skin images must be 24MB or smaller.' };
      }

      const skinsDir = getSkinsDir();
      const fileName = `skin-${Date.now()}${ext}`;
      try {
        await fsPromises.mkdir(skinsDir, { recursive: true });
        for (const entry of await fsPromises.readdir(skinsDir)) {
          await fsPromises.unlink(join(skinsDir, entry)).catch(() => {});
        }
        await fsPromises.copyFile(sourcePath, join(skinsDir, fileName));
      } catch (error) {
        return { ok: false, message: `Failed to save skin image: ${String(error)}` };
      }

      const buffer = await fsPromises.readFile(join(skinsDir, fileName));
      return { ok: true, fileName, dataUrl: `data:${mimeType};base64,${buffer.toString('base64')}` };
    }
  );

  // RPC: 按文件名读取已保存的皮肤壁纸(data URL);文件缺失返回 null。
  ipcMainHandle('read-skin-image', async (_event, fileName: string): Promise<string | null> => {
    if (!fileName || typeof fileName !== 'string') {
      return null;
    }
    const safeName = basename(fileName);
    const mimeType = SKIN_IMAGE_MIME_BY_EXTENSION[extname(safeName).toLowerCase()];
    if (!mimeType) {
      return null;
    }
    try {
      const filePath = join(getSkinsDir(), safeName);
      const stat = await fsPromises.stat(filePath);
      if (!stat.isFile() || stat.size > MAX_SKIN_IMAGE_BYTES) {
        return null;
      }
      const buffer = await fsPromises.readFile(filePath);
      return `data:${mimeType};base64,${buffer.toString('base64')}`;
    } catch {
      return null;
    }
  });

  // RPC: 删除已保存的皮肤壁纸文件。
  ipcMainHandle('clear-skin-image', async (): Promise<boolean> => {
    try {
      const skinsDir = getSkinsDir();
      for (const entry of await fsPromises.readdir(skinsDir)) {
        await fsPromises.unlink(join(skinsDir, entry)).catch(() => {});
      }
    } catch {
      // Directory may not exist yet — nothing to clear.
    }
    return true;
  });

  ipcMainHandle(
    'read-markdown-image-asset',
    async (
      _event,
      cwd: string,
      markdownFilePath: string,
      imageSrc: string
    ): Promise<{ ok: true; dataUrl: string } | { ok: false; message: string }> => {
      return readMarkdownImageAsset(cwd, markdownFilePath, imageSrc);
    }
  );

  ipcMainHandle(
    'resolve-markdown-image-asset-url',
    async (
      _event,
      cwd: string,
      markdownFilePath: string,
      imageSrc: string
    ): Promise<{ ok: true; url: string; size: number; mtimeMs: number } | { ok: false; message: string }> => {
      return resolveMarkdownImageAssetUrl(cwd, markdownFilePath, imageSrc);
    }
  );

  ipcMainHandle(
    'create-markdown-image-asset',
    async (
      _event,
      cwd: string,
      markdownFilePath: string,
      fileName: string,
      mimeType: string | undefined,
      data: unknown
    ): Promise<{ ok: true; relativePath: string; name: string } | { ok: false; message: string }> => {
      return createMarkdownImageAsset(cwd, markdownFilePath, fileName, mimeType, data);
    }
  );

  ipcMainHandle(
    'create-markdown-video-asset',
    async (
      _event,
      cwd: string,
      markdownFilePath: string,
      fileName: string,
      mimeType: string | undefined,
      sourcePath: string | undefined,
      data: unknown
    ): Promise<{ ok: true; relativePath: string; name: string } | { ok: false; message: string }> => {
      return createMarkdownVideoAsset(cwd, markdownFilePath, fileName, mimeType, sourcePath || undefined, data);
    }
  );

  // RPC: 把剪贴板中的图片（PNG/JPEG 二进制）写入临时文件并返回 Attachment
  ipcMainHandle(
    'create-inline-image-attachment',
    async (_event, mimeType: string, data: Uint8Array | ArrayBuffer) => {
      if (!mimeType || !data) {
        return null;
      }
      return createInlineImageAttachment(mimeType, data);
    }
  );

  ipcMainHandle('find-project-media-paths', (_event, cwd: string, path: string) => findProjectMediaPaths(cwd, path));

  ipcMainHandle(
    'find-project-file-by-name',
    async (_event, cwd: string, fileName: string): Promise<string | null> => findProjectFileByName(cwd, fileName)
  );

  ipcMainHandle(
    'resolve-grok-session-file',
    async (_event, cwd: string, relativePath: string): Promise<string | null> => {
      if (!cwd || !relativePath) return null;
      return resolveGrokSessionRelativeFile(cwd, relativePath);
    }
  );

  // RPC: 读取项目文件预览（安全：仅允许 cwd 内的文件；PDF 走本地流式预览）
  ipcMainHandle(
    'read-project-file-preview',
    async (_event, cwd: string, filePath: string): Promise<ProjectFilePreview> => {
      const resolved = resolve(cwd || '.', filePath || '');
      const name = basename(resolved) || resolved;
      const ext = extname(resolved).toLowerCase();

      const validation = await validateProjectFilePath(cwd, resolved);
      if (!validation.ok) {
        return { kind: 'error', path: resolved, name, ext, message: validation.message };
      }

      let stat;
      try {
        stat = await fsPromises.stat(validation.targetReal);
      } catch (error) {
        return { kind: 'error', path: validation.targetReal, name, ext, message: 'File not found' };
      }

      if (!stat.isFile()) {
        return { kind: 'error', path: validation.targetReal, name, ext, message: 'Not a file' };
      }

      if (ext === '.pdf') {
        if (stat.size > MAX_STREAMING_PDF_PREVIEW_BYTES) {
          return {
            kind: 'too_large',
            path: validation.targetReal,
            name,
            ext,
            size: stat.size,
            maxBytes: MAX_STREAMING_PDF_PREVIEW_BYTES,
          };
        }

        try {
          const preview = await getLocalPreviewUrl(validation.rootReal, validation.targetReal);
          if (!preview.ok) {
            return {
              kind: 'error',
              path: validation.targetReal,
              name,
              ext,
              message: preview.message,
            };
          }

          return {
            kind: 'pdf',
            path: validation.targetReal,
            name,
            ext,
            size: stat.size,
            previewUrl: preview.url,
          };
        } catch (error) {
          return {
            kind: 'error',
            path: validation.targetReal,
            name,
            ext,
            message: `Failed to create PDF preview: ${String(error)}`,
          };
        }
      }

      // Videos stream from the local preview server (with range requests), so
      // the in-memory preview size cap does not apply to them.
      if (ext === '.mp4' || ext === '.webm' || ext === '.mov') {
        try {
          const preview = await getLocalPreviewUrl(validation.rootReal, validation.targetReal);
          if (!preview.ok) {
            return {
              kind: 'error',
              path: validation.targetReal,
              name,
              ext,
              message: preview.message,
            };
          }
          return {
            kind: 'video',
            path: validation.targetReal,
            name,
            ext,
            size: stat.size,
            previewUrl: preview.url,
          };
        } catch (error) {
          return {
            kind: 'error',
            path: validation.targetReal,
            name,
            ext,
            message: `Failed to create video preview: ${String(error)}`,
          };
        }
      }

      if (stat.size > MAX_FILE_PREVIEW_BYTES) {
        return {
          kind: 'too_large',
          path: validation.targetReal,
          name,
          ext,
          size: stat.size,
          maxBytes: MAX_FILE_PREVIEW_BYTES,
        };
      }

      // Images
      if (ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.gif' || ext === '.webp') {
        try {
          const buffer = await fsPromises.readFile(validation.targetReal);
          const mimeType = LOCAL_PREVIEW_MIME_TYPES[ext] || ATTACHMENT_MIME_TYPES[ext] || 'application/octet-stream';
          return {
            kind: 'image',
            path: validation.targetReal,
            name,
            ext,
            size: stat.size,
            dataUrl: `data:${mimeType};base64,${buffer.toString('base64')}`,
          };
        } catch (error) {
          return {
            kind: 'error',
            path: validation.targetReal,
            name,
            ext,
            message: `Failed to read image: ${String(error)}`,
          };
        }
      }

      // Markdown + text-like preview
      if (
        ext === '.md' ||
        ext === '.mdx' ||
        ext === '.txt' ||
        ext === '.json' ||
        ext === '.log' ||
        ext === '.html' ||
        ext === '.htm' ||
        ext === '.css' ||
        ext === '.scss' ||
        ext === '.js' ||
        ext === '.jsx' ||
        ext === '.ts' ||
        ext === '.tsx' ||
        ext === '.yml' ||
        ext === '.yaml' ||
        ext === '.xml' ||
        ext === '.py' ||
        ext === '.rb' ||
        ext === '.go' ||
        ext === '.rs' ||
        ext === '.java' ||
        ext === '.kt' ||
        ext === '.swift' ||
        ext === '.sh' ||
        ext === '.sql' ||
        ext === '.toml' ||
        ext === '.ini'
      ) {
        try {
          const text = await fsPromises.readFile(validation.targetReal, 'utf8');
          return {
            // MDX must stay on the raw text path: the Markdown rich editor
            // serializes CommonMark/GFM and can rewrite MDX source.
            kind: ext === '.md' ? 'markdown' : ext === '.html' || ext === '.htm' ? 'html' : 'text',
            path: validation.targetReal,
            name,
            ext,
            size: stat.size,
            mtimeMs: stat.mtimeMs,
            text,
            editable: ext === '.txt' || ext === '.md' || ext === '.mdx',
          };
        } catch (error) {
          return {
            kind: 'error',
            path: validation.targetReal,
            name,
            ext,
            message: `Failed to read file: ${String(error)}`,
          };
        }
      }

      if (ext === '.csv' || ext === '.tsv') {
        try {
          const text = await fsPromises.readFile(validation.targetReal, 'utf8');
          return {
            kind: 'csv',
            path: validation.targetReal,
            name,
            ext,
            size: stat.size,
            mtimeMs: stat.mtimeMs,
            text,
          };
        } catch (error) {
          return {
            kind: 'error',
            path: validation.targetReal,
            name,
            ext,
            message: `Failed to read file: ${String(error)}`,
          };
        }
      }

      if (ext === '.ppt' || ext === '.pptx' || ext === '.key') {
        try {
          const buffer = await fsPromises.readFile(validation.targetReal);
          return {
            kind: 'pptx',
            path: validation.targetReal,
            name,
            ext,
            size: stat.size,
            dataBase64: buffer.toString('base64'),
          };
        } catch (error) {
          return {
            kind: 'error',
            path: validation.targetReal,
            name,
            ext,
            message: `Failed to read presentation: ${String(error)}`,
          };
        }
      }

      if (ext === '.xlsx') {
        try {
          const buffer = await fsPromises.readFile(validation.targetReal);
          return {
            kind: 'xlsx',
            path: validation.targetReal,
            name,
            ext,
            size: stat.size,
            dataBase64: buffer.toString('base64'),
          };
        } catch (error) {
          return {
            kind: 'error',
            path: validation.targetReal,
            name,
            ext,
            message: `Failed to read workbook: ${String(error)}`,
          };
        }
      }

      // Binary files (open only). Legacy .xls is a binary format exceljs
      // cannot parse; route it to the system viewer instead of 'unsupported'.
      if (ext === '.docx' || ext === '.xls') {
        return { kind: 'binary', path: validation.targetReal, name, ext, size: stat.size };
      }

      // Anything else that reads as UTF-8 text (.mjs, .cjs, .c, Dockerfile,
      // LICENSE, dotfiles…) previews as plain text instead of 'unsupported'.
      try {
        const buffer = await readFileUpTo(validation.targetReal, MAX_FILE_PREVIEW_BYTES + 1);
        if (buffer.length > MAX_FILE_PREVIEW_BYTES) {
          // Grew past the cap after the stat check above.
          return {
            kind: 'too_large',
            path: validation.targetReal,
            name,
            ext,
            size: buffer.length,
            maxBytes: MAX_FILE_PREVIEW_BYTES,
          };
        }
        if (!buffer.includes(0)) {
          const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
          return {
            kind: 'text',
            path: validation.targetReal,
            name,
            ext,
            size: stat.size,
            mtimeMs: stat.mtimeMs,
            text,
            editable: false,
          };
        }
      } catch {
        // Not valid UTF-8 (or unreadable): fall through to 'unsupported'.
      }

      return { kind: 'unsupported', path: validation.targetReal, name, ext, size: stat.size };
    }
  );

  // RPC: 写入项目文本文件（当前允许写 .txt / .md / .mdx，安全：cwd 内，<=5MB）
  ipcMainHandle(
    'write-project-text-file',
    async (
      _event,
      cwd: string,
      filePath: string,
      content: string
    ): Promise<{ ok: true; size: number; mtimeMs: number } | { ok: false; message: string }> => {
      const resolved = resolve(cwd || '.', filePath || '');
      const ext = extname(resolved).toLowerCase();

      if (ext !== '.txt' && ext !== '.md' && ext !== '.mdx') {
        return { ok: false, message: 'Only .txt, .md, and .mdx files are editable right now.' };
      }

      const validation = await validateProjectFilePath(cwd, resolved);
      if (!validation.ok) {
        return { ok: false, message: validation.message };
      }

      let stat;
      try {
        stat = await fsPromises.stat(validation.targetReal);
      } catch {
        return { ok: false, message: 'File not found' };
      }

      if (!stat.isFile()) {
        return { ok: false, message: 'Not a file' };
      }

      const bytes = Buffer.byteLength(content ?? '', 'utf8');
      if (bytes > MAX_FILE_PREVIEW_BYTES) {
        return { ok: false, message: 'File content is too large to save (max 5MB).' };
      }

      try {
        await writeTextFileAtomic(validation.targetReal, content ?? '', stat.mode);
        const savedStat = await fsPromises.stat(validation.targetReal);
        return { ok: true, size: savedStat.size, mtimeMs: savedStat.mtimeMs };
      } catch (error) {
        return { ok: false, message: `Failed to save file: ${String(error)}` };
      }
    }
  );

  // RPC: 用系统默认应用打开文件
  ipcMainHandle('open-path', async (_event, filePath: string) => {
    try {
      const errMsg = await shell.openPath(normalizeShellPath(filePath));
      return errMsg ? { ok: false, message: errMsg } : { ok: true };
    } catch (error) {
      return { ok: false, message: String(error) };
    }
  });

  ipcMainHandle(
    'preview-artifact-path',
    async (
      _event,
      cwd: string,
      filePath: string,
      _options?: { openInBrowser?: boolean }
    ): Promise<{ ok: boolean; url?: string; message?: string }> => {
      // HTML artifact previews are routed to the in-app browser panel from the
      // renderer. This handler only resolves the local document URL — it
      // must NOT open the system default browser, even if a legacy caller still
      // passes `{ openInBrowser: true }`. Callers that genuinely need to open a
      // URL externally should invoke `open-external-url` explicitly.
      try {
        const preview = await getHtmlPreviewUrl(cwd, filePath, getLocalPreviewUrl);
        if (!preview.ok) {
          return preview;
        }
        return { ok: true, url: preview.url };
      } catch (error) {
        return { ok: false, message: String(error) };
      }
    }
  );

  // RPC: 在文件管理器中展示文件
  ipcMainHandle('reveal-path', async (_event, filePath: string) => {
    try {
      shell.showItemInFolder(normalizeShellPath(filePath));
      return { ok: true };
    } catch (error) {
      return { ok: false, message: String(error) };
    }
  });

  // RPC: 列出可以打开该文件的本地应用（"打开方式"）。仅 macOS 支持。
  ipcMainHandle(
    'list-open-with-apps',
    async (
      _event,
      cwd: string,
      filePath: string
    ): Promise<{ ok: boolean; apps?: OpenWithApp[]; message?: string }> => {
      if (process.platform !== 'darwin') {
        // Feature is macOS-only (Launch Services). Renderer hides the button
        // when the list comes back empty.
        return { ok: true, apps: [] };
      }
      const validation = await validateProjectFilePath(cwd, filePath);
      if (!validation.ok) {
        return { ok: false, message: validation.message };
      }
      try {
        const apps = await listOpenWithApps(validation.targetReal);
        return { ok: true, apps };
      } catch (error) {
        // Launch Services / osascript failures degrade to an empty list, not
        // an error toast — the feature simply hides.
        return { ok: true, apps: [] };
      }
    }
  );

  // RPC: "Save as…" — copies a previewed file to a place the user picks.
  ipcMainHandle(
    'save-file-copy',
    async (
      event,
      cwd: string,
      filePath: string
    ): Promise<{ ok: boolean; filePath?: string; canceled?: boolean; message?: string }> => {
      const validation = await validateProjectFilePath(cwd, filePath);
      if (!validation.ok) {
        return { ok: false, message: validation.message };
      }
      try {
        if (!(await fsPromises.stat(validation.targetReal)).isFile()) {
          return { ok: false, message: 'Only files can be saved.' };
        }
        const owner = BrowserWindow.fromWebContents(event.sender);
        const options = { defaultPath: join(app.getPath('downloads'), basename(validation.targetReal)) };
        const result = owner
          ? await dialog.showSaveDialog(owner, options)
          : await dialog.showSaveDialog(options);
        if (result.canceled || !result.filePath) {
          return { ok: true, canceled: true };
        }
        // Saving over the source would truncate it mid-copy.
        if (resolve(result.filePath) !== validation.targetReal) {
          await fsPromises.copyFile(validation.targetReal, result.filePath);
        }
        return { ok: true, filePath: result.filePath };
      } catch (error) {
        return { ok: false, message: 'The file could not be saved.' };
      }
    }
  );

  // RPC: 用指定应用打开文件（"打开方式 › 某个 App"）。
  ipcMainHandle(
    'open-file-with-app',
    async (
      _event,
      cwd: string,
      filePath: string,
      appPath: string
    ): Promise<{ ok: boolean; message?: string }> => {
      if (process.platform !== 'darwin') {
        return { ok: false, message: 'Open-with is only supported on macOS.' };
      }
      const validation = await validateProjectFilePath(cwd, filePath);
      if (!validation.ok) {
        return { ok: false, message: validation.message };
      }
      if (typeof appPath !== 'string' || !appPath.toLowerCase().endsWith('.app')) {
        return { ok: false, message: 'Invalid application path.' };
      }
      try {
        // Pass path + app via argv, never string interpolation, so spaces and
        // shell metacharacters in the file/app path can't break out.
        await execFileAsync('open', ['-a', appPath, validation.targetReal]);
        return { ok: true };
      } catch (error) {
        return { ok: false, message: String(error) };
      }
    }
  );

  // RPC: 订阅项目文件树更新
  ipcMainHandle('watch-project-tree', (_event, cwd: string) =>
    watchProjectTree(cwd, tree => broadcast(mainWindow, { type: 'project.tree', payload: { cwd, tree } }))
  );

  // RPC: 取消订阅项目文件树更新
  ipcMainHandle('unwatch-project-tree', (_event, cwd: string) => {
    unwatchProjectTree(cwd);
    return true;
  });

  // RPC: 订阅单个可编辑文件的磁盘变化（用于编辑器同步外部改动）
  ipcMainHandle('watch-project-file', async (_event, cwd: string, filePath: string) => {
    if (!cwd || !filePath) {
      return false;
    }
    const resolved = resolve(cwd, filePath);
    const ext = extname(resolved).toLowerCase();
    if (ext !== '.md' && ext !== '.mdx' && ext !== '.txt') {
      return false;
    }
    const validation = await validateProjectFilePath(cwd, resolved);
    if (!validation.ok) {
      return false;
    }

    const key = projectFileWatchKey(cwd, filePath);
    const base = basename(resolved);
    // Close any stale watcher pointing at a different file under the same key bucket.
    const existing = projectFileWatchers.get(key);
    if (existing) {
      return true;
    }

    try {
      // Watch the parent directory (not the file) so atomic saves that rename
      // the file into place still surface changes.
      const watcher = watch(dirname(resolved), (_eventType, changed) => {
        if (changed && basename(String(changed)) !== base) return;
        scheduleProjectFile(mainWindow, key);
      });
      projectFileWatchers.set(key, { watcher, cwd, filePath, base });
      return true;
    } catch (error) {
      console.error('Failed to watch project file:', error);
      return false;
    }
  });

  // RPC: 取消订阅单个文件的磁盘变化
  ipcMainHandle('unwatch-project-file', async (_event, cwd: string, filePath: string) => {
    closeProjectFileWatcher(projectFileWatchKey(cwd, filePath));
    return true;
  });

  // ── Git Changes ──

  ipcMainHandle('get-git-changes', async (_event, cwd: string) => {
    if (!cwd) return { ok: false, error: 'no-cwd', entries: [] };

    // Check if inside a git repo first
    try {
      await execFileAsync('git', ['rev-parse', '--git-dir'], { cwd, timeout: 5000 });
    } catch {
      return { ok: false, error: 'not-a-repo', entries: [] };
    }

    try {
      const status = await getWorkingTreeStatus(cwd);
      return {
        ok: true,
        error: null,
        entries: toGitChangeEntries(status.entries),
        folded: status.folded,
        truncated: status.truncated,
      };
    } catch {
      return { ok: false, error: 'git-error', entries: [] };
    }
  });

  ipcMainHandle('git-generate-commit-message', async (_event, cwd: string) => {
    if (!cwd) return { ok: false, message: 'Missing cwd.' };

    try {
      await execFileAsync('git', ['rev-parse', '--git-dir'], { cwd, timeout: 5000 });
    } catch {
      return { ok: false, message: 'Current folder is not a git repository.' };
    }

    try {
      const entries = toGitChangeEntries((await getWorkingTreeStatus(cwd)).entries);
      if (entries.length === 0) {
        return { ok: false, message: 'No local changes to summarize.' };
      }

      const [stagedDiff, unstagedDiff] = await Promise.all([
        readGitDiffStart(cwd, ['diff', '--cached', '--unified=0', '--'], 2 * 1024 * 1024),
        readGitDiffStart(cwd, ['diff', '--unified=0', '--'], 2 * 1024 * 1024),
      ]);
      const diffText = `${stagedDiff}\n${unstagedDiff}`;

      return {
        ok: true,
        message: generateCommitMessageFromGitChanges(entries, diffText),
      };
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : 'Failed to generate commit message.',
      };
    }
  });

  ipcMainHandle('get-git-working-tree-summary', async (_event, cwd: string) => {
    if (!cwd) {
      return { ok: false, error: 'no-cwd', insertions: 0, deletions: 0 };
    }

    try {
      await execFileAsync('git', ['rev-parse', '--git-dir'], { cwd, timeout: 5000 });
    } catch {
      return { ok: false, error: 'not-a-repo', insertions: 0, deletions: 0 };
    }

    try {
      const [trackedDiff, untrackedFiles] = await Promise.all([
        execFileAsync('git', ['diff', '--numstat', 'HEAD', '--'], {
          cwd,
          timeout: 10000,
          maxBuffer: 2 * 1024 * 1024,
        }),
        execFileAsync('git', ['ls-files', '--others', '--exclude-standard', '-z'], {
          cwd,
          timeout: 10000,
          maxBuffer: 2 * 1024 * 1024,
        }),
      ]);

      let { insertions, deletions } = parseGitNumstat(trackedDiff.stdout);
      const untrackedPaths = untrackedFiles.stdout.split('\0').map((item) => item.trim()).filter(Boolean);

      for (const filePath of untrackedPaths) {
        try {
          await execFileAsync('git', ['diff', '--no-index', '--numstat', '/dev/null', filePath], {
            cwd,
            timeout: 10000,
            maxBuffer: 2 * 1024 * 1024,
          });
        } catch (error: unknown) {
          const stdout =
            error && typeof error === 'object' && 'stdout' in error
              ? String((error as { stdout?: unknown }).stdout ?? '')
              : '';
          const stats = parseGitNumstat(stdout);
          insertions += stats.insertions;
          deletions += stats.deletions;
        }
      }

      return { ok: true, error: null, insertions, deletions };
    } catch {
      return { ok: false, error: 'git-error', insertions: 0, deletions: 0 };
    }
  });

  ipcMainHandle('get-git-overview', async (_event, cwd: string) => {
    if (!cwd) {
      return {
        ok: false,
        error: 'no-cwd',
        hasRepo: false,
        repoRoot: null,
        repository: null,
        branch: null,
        upstream: null,
        hasUpstream: false,
        aheadCount: 0,
        behindCount: 0,
        hasOriginRemote: false,
        isGitHubRemote: false,
        isDefaultBranch: false,
        totalChanges: 0,
        insertions: 0,
        deletions: 0,
        branchChanges: null,
        prStatus: 'not_found',
        pr: null,
      };
    }

    try {
      await execFileAsync('git', ['rev-parse', '--git-dir'], { cwd, timeout: 5000 });
    } catch {
      return {
        ok: false,
        error: 'not-a-repo',
        hasRepo: false,
        repoRoot: null,
        repository: null,
        branch: null,
        upstream: null,
        hasUpstream: false,
        aheadCount: 0,
        behindCount: 0,
        hasOriginRemote: false,
        isGitHubRemote: false,
        isDefaultBranch: false,
        totalChanges: 0,
        insertions: 0,
        deletions: 0,
        branchChanges: null,
        prStatus: 'not_found',
        pr: null,
      };
    }

    try {
      // Untracked files are part of the change count and of both the uncommitted
      // and the branch totals, so one walk serves all three. Its failure
      // surfaces through the awaits below.
      const { changeCount, untracked: untrackedStats } = scanWorkingTree(cwd);
      const [summary, untracked, branchResult, changes, originRemote, upstreamRef, defaultBranch, repoRoot] =
        await Promise.all([
          getUncommittedChangeStats(cwd, untrackedStats),
          untrackedStats,
          execFileAsync('git', ['branch', '--show-current'], { cwd, timeout: 5000 }),
          changeCount,
          getGitOriginRemote(cwd),
          getGitUpstreamRef(cwd),
          getGitDefaultBranch(cwd),
          getGitTopLevel(cwd).catch(() => null),
        ]);

      const branch = branchResult.stdout.trim() || 'HEAD';
      const hasOriginRemote = !!originRemote;
      const originRepo = originRemote ? parseGitHubRepoFromRemote(originRemote) : null;
      const isGitHubRemote = !!originRepo;
      const hasUpstream = !!upstreamRef;
      const [{ aheadCount, behindCount }, prLookup, branchChanges] = await Promise.all([
        getGitAheadBehindCounts(cwd, upstreamRef),
        getGitPullRequestInfo({ cwd, branch, originRepo }),
        (async () => {
          try {
            const base = await resolveBranchBase(cwd, { defaultBranch, upstreamRef });
            if (!base) return null;
            const { files, insertions, deletions } = await getChangeStatsSince(cwd, base.mergeBase, untrackedStats);
            return { baseRef: base.baseRef, files, insertions, deletions };
          } catch {
            // The card falls back to the uncommitted totals.
            return null;
          }
        })(),
      ]);
      const repository = {
        root: repoRoot || null,
        originUrl: originRemote,
        owner: originRepo?.owner || null,
        name: originRepo?.repo || null,
        fullName: originRepo ? `${originRepo.owner}/${originRepo.repo}` : null,
        webUrl: originRepo ? `https://github.com/${originRepo.owner}/${originRepo.repo}` : null,
        defaultBranch: defaultBranch || null,
      };

      return {
        ok: true,
        error: null,
        hasRepo: true,
        repoRoot: repoRoot || null,
        repository,
        branch,
        upstream: upstreamRef,
        hasUpstream,
        aheadCount,
        behindCount,
        hasOriginRemote,
        isGitHubRemote,
        isDefaultBranch: !!defaultBranch && branch === defaultBranch,
        totalChanges: changes.total,
        totalChangesAtLeast: changes.atLeast,
        insertions: summary.insertions,
        deletions: summary.deletions,
        branchChanges,
        changesIncomplete: summary.incomplete === true,
        untrackedInsertions: untracked.insertions,
        untrackedInsertionsUnsettled: untracked.unsettled === true,
        prStatus: prLookup.status,
        pr: prLookup.pr,
      };
    } catch {
      return {
        ok: false,
        error: 'git-error',
        hasRepo: false,
        repoRoot: null,
        repository: null,
        branch: null,
        upstream: null,
        hasUpstream: false,
        aheadCount: 0,
        behindCount: 0,
        hasOriginRemote: false,
        isGitHubRemote: false,
        isDefaultBranch: false,
        totalChanges: 0,
        insertions: 0,
        deletions: 0,
        branchChanges: null,
        prStatus: 'unknown',
        pr: null,
      };
    }
  });

  ipcMainHandle('get-git-patch', async (_event, cwd: string, scopeInput?: unknown): Promise<GitPatchResult> => {
    const scope = normalizeGitPatchScope(scopeInput);
    if (!cwd) {
      return {
        ok: false,
        error: 'no-cwd',
        scope,
        patch: '',
        repoRoot: null,
        truncated: false,
      };
    }

    let repoRoot: string | null = null;
    try {
      await execFileAsync('git', ['rev-parse', '--git-dir'], { cwd, timeout: 5000 });
      repoRoot = await getGitTopLevel(cwd).catch(() => null);
    } catch {
      return {
        ok: false,
        error: 'not-a-repo',
        scope,
        patch: '',
        repoRoot: null,
        truncated: false,
      };
    }

    try {
      if (scope === 'staged') {
        const patch = await runGitDiff(cwd, ['--cached', '--']);
        return normalizePatchResult(scope, patch, repoRoot);
      }

      if (scope === 'branch') {
        const [defaultBranch, upstreamRef] = await Promise.all([getGitDefaultBranch(cwd), getGitUpstreamRef(cwd)]);
        const base = await resolveBranchBase(cwd, { defaultBranch, upstreamRef });
        if (!base) {
          return {
            ok: false,
            error: 'branch-base-unavailable',
            scope,
            patch: '',
            repoRoot,
            baseRef: null,
            truncated: false,
          };
        }
        // The same span as the Environment card's branch totals: commits since
        // the merge-base, plus whatever is still uncommitted or untracked.
        const [trackedPatch, untracked] = await Promise.all([
          runGitDiff(cwd, [base.mergeBase, '--']),
          getUntrackedPatch(cwd, { maxBytes: GIT_PATCH_MAX_BUFFER_BYTES }),
        ]);
        return normalizePatchResult(
          scope,
          [trackedPatch, untracked.patch].filter((patch) => patch.trim()).join('\n'),
          repoRoot,
          base.baseRef,
          untracked.incomplete
        );
      }

      const unstagedPatch = await runGitDiff(cwd, ['--']);
      const untracked = await getUntrackedPatch(cwd, { maxBytes: GIT_PATCH_MAX_BUFFER_BYTES });
      if (scope === 'unstaged') {
        return normalizePatchResult(
          scope,
          [unstagedPatch, untracked.patch].filter((patch) => patch.trim()).join('\n'),
          repoRoot,
          undefined,
          untracked.incomplete
        );
      }

      const stagedPatch = await runGitDiff(cwd, ['--cached', '--']);
      return normalizePatchResult(
        scope,
        [stagedPatch, unstagedPatch, untracked.patch].filter((patch) => patch.trim()).join('\n'),
        repoRoot,
        undefined,
        untracked.incomplete
      );
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'git-error',
        scope,
        patch: '',
        repoRoot,
        truncated: false,
      };
    }
  });

  ipcMainHandle('get-git-commits', async (_event, cwd: string, limitInput?: unknown): Promise<GitCommitListResult> => {
    const limit = typeof limitInput === 'number' && Number.isFinite(limitInput)
      ? Math.min(100, Math.max(1, Math.floor(limitInput)))
      : 20;
    if (!cwd) {
      return { ok: false, error: 'no-cwd', commits: [] };
    }
    try {
      const { stdout } = await execFileAsync(
        'git',
        ['log', '-n', String(limit), '--format=%H%x00%h%x00%s%x00%cI'],
        { cwd, timeout: 10000, maxBuffer: 4 * 1024 * 1024 }
      );
      const commits: GitCommitSummary[] = stdout
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const [sha, shortSha, subject, committedAt] = line.split('\0');
          return { sha: sha || '', shortSha: shortSha || '', subject: subject || '', committedAt: committedAt || '' };
        })
        .filter((commit) => commit.sha);
      return { ok: true, error: null, commits };
    } catch (error) {
      // An empty repository (no commits yet) is a normal state, not an error.
      const message = error instanceof Error ? error.message : 'git-error';
      if (/does not have any commits yet|bad default revision/i.test(message)) {
        return { ok: true, error: null, commits: [] };
      }
      return { ok: false, error: message, commits: [] };
    }
  });

  ipcMainHandle('get-git-commit-patch', async (_event, cwd: string, shaInput?: unknown): Promise<GitCommitPatchResult> => {
    const sha = typeof shaInput === 'string' ? shaInput.trim() : '';
    if (!cwd || !/^[0-9a-f]{7,40}$/i.test(sha)) {
      return { ok: false, error: !cwd ? 'no-cwd' : 'invalid-sha', sha, patch: '', repoRoot: null, truncated: false };
    }
    const repoRoot = await getGitTopLevel(cwd).catch(() => null);
    try {
      // `git show` handles root commits (no parent) where `diff sha^..sha` cannot.
      const { stdout } = await execFileAsync(
        'git',
        ['-c', 'core.quotepath=false', 'show', sha, '--format=', '--no-color', '--no-ext-diff', '--unified=3'],
        { cwd, timeout: 15000, maxBuffer: GIT_PATCH_MAX_BUFFER_BYTES }
      );
      const truncated = stdout.length > GIT_PATCH_MAX_CHARS;
      return {
        ok: true,
        error: null,
        sha,
        patch: truncated ? stdout.slice(0, GIT_PATCH_MAX_CHARS) : stdout,
        repoRoot,
        truncated,
      };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'git-error',
        sha,
        patch: '',
        repoRoot,
        truncated: false,
      };
    }
  });

  ipcMainHandle('get-git-diff', async (_event, cwd: string, filePath: string) => {
    if (!cwd || !filePath) return '';
    try {
      // Unstaged
      const unstaged = await execFileAsync('git', ['diff', '--unified=3', '--', filePath], {
        cwd, maxBuffer: 2 * 1024 * 1024, timeout: 10000,
      });
      if (unstaged.stdout.trim()) return unstaged.stdout;

      // Staged
      const staged = await execFileAsync('git', ['diff', '--cached', '--unified=3', '--', filePath], {
        cwd, maxBuffer: 2 * 1024 * 1024, timeout: 10000,
      });
      if (staged.stdout.trim()) return staged.stdout;

      // Untracked (diff against /dev/null)
      try {
        const untracked = await execFileAsync('git', ['diff', '--no-index', '--unified=3', '/dev/null', filePath], {
          cwd, maxBuffer: 2 * 1024 * 1024, timeout: 10000,
        });
        return untracked.stdout;
      } catch (err: unknown) {
        // git diff --no-index exits 1 when differences exist
        if (err && typeof err === 'object' && 'stdout' in err) return (err as { stdout: string }).stdout;
      }
      return '';
    } catch {
      return '';
    }
  });

  ipcMainHandle('get-git-branch', async (_event, cwd: string) => {
    if (!cwd) return { ok: false, branch: null, message: 'no-cwd' };
    try {
      const { stdout } = await execFileAsync('git', ['branch', '--show-current'], {
        cwd,
        timeout: 5000,
      });
      return { ok: true, branch: stdout.trim() || 'HEAD' };
    } catch (error) {
      return {
        ok: false,
        branch: null,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  });

  /**
   * Board cards need "which repo / which base" without the network round
   * trips of get-git-overview. Pure local git, safe to call per project.
   */
  ipcMainHandle('get-git-repo-brief', async (_event, cwd: string) => {
    if (!cwd) return { ok: false, root: null, fullName: null, defaultBranch: null, branch: null };
    try {
      const [branchResult, originRemote, defaultBranch, root] = await Promise.all([
        execFileAsync('git', ['branch', '--show-current'], { cwd, timeout: 5000 }),
        getGitOriginRemote(cwd),
        getGitDefaultBranch(cwd),
        getGitTopLevel(cwd).catch(() => null),
      ]);
      const originRepo = originRemote ? parseGitHubRepoFromRemote(originRemote) : null;
      return {
        ok: true,
        root: root || null,
        fullName: originRepo ? `${originRepo.owner}/${originRepo.repo}` : null,
        defaultBranch: defaultBranch || null,
        branch: branchResult.stdout.trim() || null,
      };
    } catch {
      return { ok: false, root: null, fullName: null, defaultBranch: null, branch: null };
    }
  });

  /**
   * What a task's branch changed relative to its base: committed work plus
   * whatever is still in the working tree, measured from the merge-base so
   * the base branch moving on does not count against the task.
   */
  ipcMainHandle('get-git-branch-changes', async (_event, cwd: string, baseRef: string) => {
    if (!cwd || !baseRef) return { ok: false, files: 0, insertions: 0, deletions: 0 };
    try {
      // A worktree usually only has the remote-tracking base; prefer it.
      let mergeBase: string | null = null;
      for (const candidate of [`origin/${baseRef}`, baseRef]) {
        try {
          const { stdout } = await execFileAsync('git', ['merge-base', candidate, 'HEAD'], {
            cwd,
            timeout: 5000,
          });
          if (stdout.trim()) {
            mergeBase = stdout.trim();
            break;
          }
        } catch {
          // Try the next candidate.
        }
      }
      if (!mergeBase) return { ok: false, files: 0, insertions: 0, deletions: 0 };
      const [tracked, untracked] = await Promise.all([
        execFileAsync('git', ['diff', '--numstat', mergeBase], {
          cwd,
          timeout: 10000,
          maxBuffer: 2 * 1024 * 1024,
        }),
        execFileAsync('git', ['ls-files', '--others', '--exclude-standard', '-z'], {
          cwd,
          timeout: 10000,
          maxBuffer: 2 * 1024 * 1024,
        }),
      ]);
      const trackedLines = tracked.stdout.split('\n').filter((line) => line.trim());
      const totals = parseGitNumstat(tracked.stdout);
      const untrackedPaths = untracked.stdout.split('\0').map((item) => item.trim()).filter(Boolean);
      let files = trackedLines.length + untrackedPaths.length;
      let insertions = totals.insertions;
      for (const filePath of untrackedPaths) {
        try {
          await execFileAsync('git', ['diff', '--no-index', '--numstat', '/dev/null', filePath], {
            cwd,
            timeout: 10000,
            maxBuffer: 2 * 1024 * 1024,
          });
        } catch (error: unknown) {
          const stdout =
            error && typeof error === 'object' && 'stdout' in error
              ? String((error as { stdout?: unknown }).stdout ?? '')
              : '';
          insertions += parseGitNumstat(stdout).insertions;
        }
      }
      return { ok: true, files, insertions, deletions: totals.deletions };
    } catch {
      return { ok: false, files: 0, insertions: 0, deletions: 0 };
    }
  });

  const normalizeGitCheckoutInput = (
    input: GitCheckoutBranchInput | string,
    branchArg?: string
  ): GitCheckoutBranchInput => {
    if (typeof input === 'string') {
      return { cwd: input, branch: branchArg || '' };
    }
    return input;
  };

  // Busy means the DB says 'running'. Runner-handle presence is NOT a busy
  // signal: handles persist between turns for connection reuse (all providers,
  // including Claude), so keying gates on the map would block git/workspace
  // actions from perfectly idle sessions.
  const getRunningSessionRows = (): Array<NonNullable<ReturnType<typeof sessions.getSession>>> =>
    sessions.listRunningSessions();

  const findRunningSessionSharingGitRoot = async (
    cwd: string,
    excludedSessionId?: string | null
  ): Promise<NonNullable<ReturnType<typeof sessions.getSession>> | null> => {
    const targetRoot = resolve(await getGitTopLevel(cwd));
    for (const row of getRunningSessionRows()) {
      if (excludedSessionId && row.id === excludedSessionId) {
        continue;
      }
      const rowCwd = row.cwd || row.project_cwd;
      if (!rowCwd) {
        continue;
      }
      try {
        const rowRoot = resolve(await getGitTopLevel(rowCwd));
        if (rowRoot === targetRoot) {
          return row;
        }
      } catch {
        continue;
      }
    }
    return null;
  };

  // A branch mutation rewrites the files under every session cwd sharing the
  // git root. Kept-alive runners (any provider) hold live context and file
  // state from the pre-mutation checkout — retire them so the next turn
  // spawns fresh against the new checkout. The mutation gate already ensured
  // none of these sessions is running.
  const flushRunnersSharingGitRoot = async (cwd: string): Promise<void> => {
    let targetRoot: string;
    try {
      targetRoot = resolve(await getGitTopLevel(cwd));
    } catch {
      return;
    }
    for (const sessionId of Array.from(runnerHandles.keys())) {
      const row = sessions.getSession(sessionId);
      const rowCwd = row?.cwd || row?.project_cwd;
      if (!rowCwd) continue;
      try {
        if (resolve(await getGitTopLevel(rowCwd)) === targetRoot) {
          retireSessionRunner(sessionId);
        }
      } catch {
        continue;
      }
    }
  };

  const getGitBranchMutationBlockMessage = async (
    cwd: string,
    sessionId?: string | null
  ): Promise<string | null> => {
    const session = sessionId ? sessions.getSession(sessionId) : null;
    if (session && session.status === 'running') {
      return 'Stop the current task before switching branches.';
    }

    const blockingSession = await findRunningSessionSharingGitRoot(cwd, sessionId || null);
    if (blockingSession) {
      return `Another running session is using this workspace: ${blockingSession.title || blockingSession.id}. Open a worktree/new thread or wait for it to finish before switching branches.`;
    }

    return null;
  };

  ipcMainHandle('get-git-branches', async (_event, cwd: string) => {
    if (!cwd) return { ok: false, error: 'no-cwd', detachedHead: false, headShortHash: null, entries: [] };

    try {
      const { detachedHead, headShortHash, entries } = await listGitBranches(cwd);
      return { ok: true, error: null, detachedHead, headShortHash, entries };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/not a git repository/i.test(message)) {
        return { ok: false, error: 'not-a-repo', detachedHead: false, headShortHash: null, entries: [] };
      }
      return { ok: false, error: 'git-error', detachedHead: false, headShortHash: null, entries: [] };
    }
  });

  ipcMainHandle('git-checkout-branch', async (_event, rawInput: GitCheckoutBranchInput | string, branchArg?: string) => {
    const input = normalizeGitCheckoutInput(rawInput, branchArg);
    const cwd = input.cwd?.trim();
    const branch = input.branch?.trim();
    if (!cwd || !branch) {
      return { ok: false, message: 'Branch checkout requires a workspace and branch.' };
    }
    try {
      const blockMessage = await getGitBranchMutationBlockMessage(cwd, input.sessionId || null);
      if (blockMessage) {
        return { ok: false, message: blockMessage };
      }
      await flushRunnersSharingGitRoot(cwd);

      const output = await checkoutBranch({ cwd, branch });
      return { ok: true, output };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMainHandle('git-create-branch', async (_event, input: GitCreateBranchInput) => {
    const cwd = input.cwd?.trim();
    const branch = input.branch?.trim();
    if (!cwd || !branch) {
      return { ok: false, message: 'Creating a branch requires a workspace and branch name.' };
    }
    try {
      const blockMessage = await getGitBranchMutationBlockMessage(cwd, input.sessionId || null);
      if (blockMessage) {
        return { ok: false, message: blockMessage };
      }
      await flushRunnersSharingGitRoot(cwd);

      const output = await createBranch({ cwd, branch });
      return { ok: true, output };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMainHandle('git-create-worktree', async (_event, input: GitCreateWorktreeInput) => {
    const cwd = input.cwd?.trim();
    const branch = input.branch?.trim();
    if (!cwd || !branch) {
      return { ok: false, message: 'Creating a worktree requires a workspace and branch.', worktree: null };
    }
    try {
      const worktree = await createWorktree({
        cwd,
        branch,
        newBranch: input.newBranch ?? null,
        path: input.path ?? null,
        bootstrap: getAppPreferences().copyWorktreeEnvironment,
      });
      return { ok: true, worktree };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error), worktree: null };
    }
  });

  // The user going back to the session's folder, or the agent's worktree gone.
  ipcMainHandle('clear-agent-worktree', (_event, sessionId: string, onlyIfGone?: boolean) => {
    const path = sessions.getSession(sessionId)?.agent_worktree_path;
    if (!path || (onlyIfGone && existsSync(path))) return;
    sessions.setSessionAgentWorktree(sessionId, null);
    broadcast(mainWindow, { type: 'session.agentWorktree', payload: { sessionId, path: null } });
  });

  ipcMainHandle(
    'git-session-handoff',
    async (_event, input: GitSessionHandoffInput) => {
      const session = sessions.getSession(input.sessionId);
      if (!session) return { ok: false, message: 'Unknown session.' };
      const projectCwd = session.project_cwd || session.cwd;
      if (!projectCwd) return { ok: false, message: 'Session has no project folder.' };
      const broadcastWorkspaceStatus = (updated: ReturnType<typeof sessions.getSession>) => {
        if (!updated) return;
        broadcast(mainWindow, {
          type: 'session.status',
          payload: {
            sessionId: updated.id,
            status: updated.status as SessionStatus,
            cwd: updated.cwd || undefined,
            projectCwd: updated.project_cwd || updated.cwd || null,
            envMode: updated.env_mode === 'worktree' ? 'worktree' : 'local',
            worktreePath: updated.worktree_path || null,
            associatedWorktreePath: updated.associated_worktree_path || null,
            associatedWorktreeBranch: updated.associated_worktree_branch || null,
            associatedWorktreeRef: updated.associated_worktree_ref || null,
            agentWorktreePath: updated.agent_worktree_path || null,
          },
        });
      };
      try {
        if (session.status === 'running') {
          return { ok: false, message: 'Stop the current task before switching workspaces.' };
        }
        // The handoff changes this session's workspace (cwd). A kept-alive
        // runner (any provider) captured the old cwd at spawn and must not
        // serve another turn against the wrong checkout.
        retireSessionRunner(input.sessionId);

        if (input.targetMode === 'local') {
          const sourceCwd = session.worktree_path || session.cwd || projectCwd;
          const sourceIsWorktree = resolve(sourceCwd) !== resolve(projectCwd);
          const includeChanges = input.includeChanges === true;
          const targetBranch = input.branch?.trim() || null;

          if (!includeChanges && !targetBranch) {
            sessions.updateSessionWorkspace(input.sessionId, {
              projectCwd,
              envMode: 'local',
              worktreePath: null,
            });
            const updated = sessions.getSession(input.sessionId);
            broadcastWorkspaceStatus(updated);
            return { ok: true, session: updated, worktree: null };
          }

          let sourceStash: { created: boolean; stashSha: string | null; output: string } = {
            created: false,
            stashSha: null,
            output: '',
          };
          let localStash: { created: boolean; stashSha: string | null; output: string } = {
            created: false,
            stashSha: null,
            output: '',
          };
          try {
            const currentLocalBranch = targetBranch
              ? await getCurrentBranch(projectCwd).catch(() => null)
              : null;
            const willCheckoutLocalBranch = Boolean(targetBranch && currentLocalBranch !== targetBranch);
            if (includeChanges || willCheckoutLocalBranch) {
              const blockingSession = await findRunningSessionSharingGitRoot(projectCwd, input.sessionId);
              if (blockingSession) {
                throw new Error(`Another running session is using the local workspace: ${blockingSession.title || blockingSession.id}.`);
              }
              // The stash-apply and/or branch checkout below rewrite files in
              // the project checkout; idle kept-alive runners of OTHER
              // sessions anchored there must not serve another turn against
              // the mutated files — same invariant as git-checkout-branch.
              await flushRunnersSharingGitRoot(projectCwd);
            }
            sourceStash = includeChanges && sourceIsWorktree
              ? await stashWorkingTree({
                  cwd: sourceCwd,
                  message: `Aegis handoff to local ${new Date().toISOString()}`,
                })
              : sourceStash;
            localStash = includeChanges
              ? await stashWorkingTree({
                  cwd: projectCwd,
                  message: `Aegis preserve local workspace ${new Date().toISOString()}`,
                })
              : localStash;
            if (targetBranch) {
              if (currentLocalBranch !== targetBranch) {
                await checkoutBranch({ cwd: projectCwd, branch: targetBranch });
              }
            }
            if (sourceStash.created && sourceStash.stashSha) {
              await applyStash({ cwd: projectCwd, stashSha: sourceStash.stashSha });
            }
            if (localStash.created && localStash.stashSha) {
              await applyStash({ cwd: projectCwd, stashSha: localStash.stashSha });
            }
            sessions.updateSessionWorkspace(input.sessionId, {
              projectCwd,
              envMode: 'local',
              worktreePath: null,
            });
            const updated = sessions.getSession(input.sessionId);
            broadcastWorkspaceStatus(updated);
            if (sourceStash.created && sourceStash.stashSha) {
              await dropStash({ cwd: sourceCwd, stashSha: sourceStash.stashSha }).catch(() => undefined);
            }
            if (localStash.created && localStash.stashSha) {
              await dropStash({ cwd: projectCwd, stashSha: localStash.stashSha }).catch(() => undefined);
            }
            return { ok: true, session: updated, worktree: null };
          } catch (error) {
            const preserved = [
              sourceStash.created && sourceStash.stashSha
                ? `worktree changes: ${sourceStash.stashSha}`
                : null,
              localStash.created && localStash.stashSha
                ? `local changes: ${localStash.stashSha}`
                : null,
            ].filter(Boolean);
            const detail = error instanceof Error ? error.message : String(error);
            throw new Error(
              `Unable to bring changes to Local.${preserved.length > 0 ? ` Preserved stash refs: ${preserved.join(', ')}.` : ''}${detail ? `\n\n${detail}` : ''}`
            );
          }
        }
        const sourceCwd = session.cwd || projectCwd;
        const includeChanges = input.includeChanges === true;
        let sourceStash: { created: boolean; stashSha: string | null; output: string } = {
          created: false,
          stashSha: null,
          output: '',
        };
        let createdWorktreePath: string | null = null;
        let worktree: Awaited<ReturnType<typeof createWorktree>> | null = null;
        try {
          sourceStash = includeChanges
            ? await stashWorkingTree({
                cwd: sourceCwd,
                message: `Aegis handoff to worktree ${new Date().toISOString()}`,
              })
            : sourceStash;
          const branch = input.branch || (await getCurrentBranch(projectCwd)) || 'HEAD';
          const defaultNewBranch =
            branch === 'HEAD'
              ? `aegis/worktree-${Date.now().toString(36)}`
              : `aegis/${branch.replace(/[^a-zA-Z0-9._/-]+/g, '-').replace(/[\\/]+/g, '-')}-${Date.now().toString(36)}`;
          const newBranch = input.newBranch?.trim() || defaultNewBranch;
          worktree = input.worktreePath
            ? {
                path: input.worktreePath,
                branch: (await getCurrentBranch(input.worktreePath).catch(() => null)) || newBranch || branch,
                head: null,
                detached: false,
                locked: false,
                prunable: false,
                current: false,
              }
            : await createWorktree({
                cwd: projectCwd,
                branch,
                newBranch,
                bootstrap: getAppPreferences().copyWorktreeEnvironment,
              });
          if (!input.worktreePath) {
            createdWorktreePath = worktree.path;
          }
          if (sourceStash.created && sourceStash.stashSha) {
            await applyStash({ cwd: worktree.path, stashSha: sourceStash.stashSha });
          }
          sessions.updateSessionWorkspace(input.sessionId, {
            projectCwd,
            envMode: 'worktree',
            worktreePath: worktree.path,
            associatedWorktreePath: worktree.path,
            associatedWorktreeBranch: worktree.branch || newBranch || branch,
            associatedWorktreeRef: worktree.branch || newBranch || branch,
          });
          const updated = sessions.getSession(input.sessionId);
          broadcastWorkspaceStatus(updated);
          if (sourceStash.created && sourceStash.stashSha) {
            await dropStash({ cwd: sourceCwd, stashSha: sourceStash.stashSha }).catch(() => undefined);
          }
          return { ok: true, session: updated, worktree };
        } catch (error) {
          const preserved = sourceStash.created && sourceStash.stashSha
            ? `current changes: ${sourceStash.stashSha}`
            : null;
          if (preserved) {
            await applyStash({ cwd: sourceCwd, stashSha: sourceStash.stashSha! }).catch(() => undefined);
          }
          if (createdWorktreePath) {
            await removeWorktree({ cwd: projectCwd, path: createdWorktreePath, force: true }).catch(() => undefined);
          }
          const detail = error instanceof Error ? error.message : String(error);
          throw new Error(
            `Unable to bring current changes into the worktree.${preserved ? ` Preserved stash refs: ${preserved}.` : ''} The new worktree was cancelled when possible.${detail ? `\n\n${detail}` : ''}`
          );
        }
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : String(error) };
      }
    }
  );

  ipcMainHandle('get-git-history', async (_event, cwd: string) => {
    if (!cwd) return { ok: false, error: 'no-cwd', entries: [] };

    try {
      await execFileAsync('git', ['rev-parse', '--git-dir'], { cwd, timeout: 5000 });
    } catch {
      return { ok: false, error: 'not-a-repo', entries: [] };
    }

    try {
      const { stdout } = await execFileAsync(
        'git',
        [
          'log',
          '--max-count=12',
          '--date=iso-strict',
          '--pretty=format:%H%x1f%h%x1f%an%x1f%aI%x1f%ar%x1f%s%x1e',
        ],
        {
          cwd,
          timeout: 10000,
          maxBuffer: 2 * 1024 * 1024,
        }
      );

      const entries = stdout
        .split('\x1e')
        .map((record) => record.trim())
        .filter(Boolean)
        .map((record) => {
          const [hash, shortHash, authorName, authoredAt, relativeTime, subject] = record.split('\x1f');
          return {
            hash: hash?.trim() || '',
            shortHash: shortHash?.trim() || '',
            authorName: authorName?.trim() || 'Unknown author',
            authoredAt: authoredAt?.trim() || '',
            relativeTime: relativeTime?.trim() || '',
            subject: subject?.trim() || '(no commit message)',
          };
        })
        .filter((entry) => entry.hash && entry.shortHash);

      return { ok: true, error: null, entries };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/does not have any commits yet|your current branch .* does not have any commits yet/i.test(message)) {
        return { ok: true, error: null, entries: [] };
      }
      return { ok: false, error: 'git-error', entries: [] };
    }
  });

  ipcMainHandle('git-stage-path', async (_event, cwd: string, filePath: string) => {
    if (!cwd || !filePath) return { ok: false, message: 'Missing cwd or file path.' };
    try {
      await execFileAsync('git', ['add', '--', filePath], {
        cwd,
        timeout: 10000,
        maxBuffer: 2 * 1024 * 1024,
      });
      return { ok: true };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMainHandle('git-stage-all', async (_event, cwd: string) => {
    if (!cwd) return { ok: false, message: 'Missing cwd.' };
    try {
      await stageAllChanges(cwd);
      return { ok: true };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMainHandle('git-unstage-path', async (_event, cwd: string, filePath: string) => {
    if (!cwd || !filePath) return { ok: false, message: 'Missing cwd or file path.' };
    try {
      await execFileAsync('git', ['restore', '--staged', '--', filePath], {
        cwd,
        timeout: 10000,
        maxBuffer: 2 * 1024 * 1024,
      });
      return { ok: true };
    } catch {
      try {
        await execFileAsync('git', ['reset', 'HEAD', '--', filePath], {
          cwd,
          timeout: 10000,
          maxBuffer: 2 * 1024 * 1024,
        });
        return { ok: true };
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : String(error) };
      }
    }
  });

  ipcMainHandle('git-discard-path', async (_event, cwd: string, filePath: string, status?: string) => {
    if (!cwd || !filePath) return { ok: false, message: 'Missing cwd or file path.' };

    try {
      if (status === '?') {
        await execFileAsync('git', ['clean', '-f', '--', filePath], {
          cwd,
          timeout: 10000,
          maxBuffer: 2 * 1024 * 1024,
        });
        return { ok: true };
      }

      try {
        await execFileAsync('git', ['restore', '--staged', '--worktree', '--', filePath], {
          cwd,
          timeout: 10000,
          maxBuffer: 2 * 1024 * 1024,
        });
      } catch {
        await execFileAsync('git', ['reset', 'HEAD', '--', filePath], {
          cwd,
          timeout: 10000,
          maxBuffer: 2 * 1024 * 1024,
        });
        await execFileAsync('git', ['checkout', '--', filePath], {
          cwd,
          timeout: 10000,
          maxBuffer: 2 * 1024 * 1024,
        });
      }

      return { ok: true };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMainHandle('git-commit', async (_event, cwd: string, message: string) => {
    const trimmed = message.trim();
    if (!cwd || !trimmed) return { ok: false, message: 'Commit message cannot be empty.' };
    try {
      return { ok: true, output: await commitStagedChanges(cwd, trimmed) };
    } catch (error) {
      return { ok: false, message: (error instanceof Error && error.message.trim()) || 'git commit failed.' };
    }
  });

  ipcMainHandle('git-push', async (_event, cwd: string) => {
    if (!cwd) return { ok: false, message: 'Missing cwd.' };
    try {
      let pushArgs = ['push'];
      let hasUpstream = false;

      try {
        const { stdout: upstreamStdout } = await execFileAsync(
          'git',
          ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'],
          {
            cwd,
            timeout: 5000,
          }
        );
        const upstreamRef = upstreamStdout.trim();
        const upstreamMatch = upstreamRef.match(/^([^/]+)\/(.+)$/);
        if (upstreamMatch) {
          hasUpstream = true;
          const [, remoteName, remoteBranchName] = upstreamMatch;
          pushArgs = ['push', remoteName, `HEAD:${remoteBranchName}`];
        }
      } catch {
        hasUpstream = false;
      }

      if (!hasUpstream) {
        const [{ stdout: branchStdout }, originRemote] = await Promise.all([
          execFileAsync('git', ['branch', '--show-current'], { cwd, timeout: 5000 }),
          getGitOriginRemote(cwd),
        ]);
        const branch = branchStdout.trim();
        if (!originRemote) {
          return { ok: false, message: 'No origin remote is configured for this repository.' };
        }
        if (!branch || branch === 'HEAD') {
          return { ok: false, message: 'Cannot publish a detached HEAD. Create or checkout a branch first.' };
        }
        pushArgs = ['push', '-u', 'origin', `HEAD:${branch}`];
      }

      const { stdout, stderr } = await execFileAsync('git', pushArgs, {
        cwd,
        timeout: 120000,
        maxBuffer: 4 * 1024 * 1024,
      });
      return { ok: true, output: `${stdout}${stderr}`.trim() };
    } catch (error) {
      const err = error as { stdout?: string; stderr?: string; message?: string };
      const combined = [err.stderr, err.stdout, err.message].filter(Boolean).join('\n').trim();
      return { ok: false, message: combined || 'git push failed.' };
    }
  });

  ipcMainHandle('git-sync', async (_event, cwd: string) => {
    if (!cwd) return { ok: false, message: 'Missing cwd.' };
    try {
      const { stdout, stderr } = await execFileAsync('git', ['pull', '--ff-only'], {
        cwd,
        timeout: 120000,
        maxBuffer: 4 * 1024 * 1024,
      });
      return { ok: true, output: `${stdout}${stderr}`.trim() };
    } catch (error) {
      const err = error as { stdout?: string; stderr?: string; message?: string };
      const combined = [err.stderr, err.stdout, err.message].filter(Boolean).join('\n').trim();
      return { ok: false, message: combined || 'git sync failed.' };
    }
  });

  ipcMainHandle('git-create-pr', async (_event, cwd: string) => {
    if (!cwd) return { ok: false, message: 'Missing cwd.' };
    try {
      const { stdout, stderr } = await execFileAsync('gh', ['pr', 'create', '--fill'], {
        cwd,
        timeout: 120000,
        maxBuffer: 4 * 1024 * 1024,
      });
      const combined = `${stdout}\n${stderr}`.trim();
      const url = combined
        .split('\n')
        .map((line) => line.trim())
        .find((line) => /^https:\/\/github\.com\/.+\/pull\/\d+$/i.test(line));
      if (!url) {
        return { ok: false, message: combined || 'gh pr create did not return a pull request URL.' };
      }
      return { ok: true, url };
    } catch (error) {
      const err = error as { stdout?: string; stderr?: string; message?: string };
      const combined = [err.stderr, err.stdout, err.message].filter(Boolean).join('\n').trim();
      return { ok: false, message: combined || 'gh pr create failed.' };
    }
  });

  ipcMainHandle('get-environment-editor-launchers', async () => {
    return getEnvironmentEditorLaunchers();
  });

  ipcMainHandle('open-in-editor', async (_event, input: OpenInEditorInput) => {
    return openInEnvironmentEditor(input);
  });

  // The composer's background task peek: a running command's output tail,
  // plus the session's GitHub repo so `gh run watch <id>` can link its run.
  ipcMainHandle('session-background-task-output', async (_event, sessionId: unknown, taskId: unknown) => {
    if (typeof sessionId !== 'string' || typeof taskId !== 'string') return null;
    const output = await runnerHandles.get(sessionId)?.handle.readTaskOutput?.(taskId);
    if (!output) return null;
    const repo = await sessionGitHubRepo(sessionId);
    return repo ? { ...output, repo } : output;
  });

  ipcMainHandle('open-external-url', async (_event, url: string) => {
    try { if (openSessionLink(url)) return { ok: true }; }
    catch (error) { return { ok: false, message: String(error) }; }
    const externalUrl = normalizeExternalUrl(url);
    if (!externalUrl) {
      return { ok: false, message: 'Only HTTP, HTTPS, and mailto links can be opened.' };
    }
    try {
      await shell.openExternal(externalUrl);
      return { ok: true };
    } catch (error) {
      return { ok: false, message: String(error) };
    }
  });

  // === IPC 模块注册（从 ipc-handlers.ts 拆分） ===
  const ipcCtx: any = {
    mainWindow,
    localPreviewServers,
    runnerHandles,
    sessionStates,
    broadcast,
    broadcastFolderChanged,
    ATTACHMENT_MIME_TYPES,
    LOCAL_PREVIEW_MIME_TYPES,
    // Skill installs change what a Claude CLI process loaded at spawn;
    // kept-alive runners must be retired so the next turn sees the new skill.
    onClaudeSkillsChanged: () => flushClaudeRunners(),
  }
  registerTerminal(ipcCtx)
  registerFont(ipcCtx)
  registerMemory(ipcCtx)
  registerSkillMarket(ipcCtx)
}

// 处理客户端事件
async function handleClientEvent(
  mainWindow: BrowserWindow,
  event: ClientEvent,
  replyWindow: BrowserWindow = mainWindow
): Promise<void> {
  // A queued/restored composer can outlive its original target. Check before
  // forwarding anything to a remote host, and before any destructive retry.
  if ((event.type === 'session.start' || event.type === 'session.continue' || event.type === 'session.editLatestPrompt')
    && event.payload.directoryReferences?.length) {
    const remote = event.type === 'session.start'
      ? parseRemoteProjectPath(event.payload.cwd) || event.payload.remoteSettings
      : isRemoteSessionId(event.payload.sessionId) || event.payload.remoteSettings;
    try {
      if (remote) throw new Error(REMOTE_DIRECTORY_ERROR);
      await validateDirectoryReferences(event.payload.directoryReferences);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Cannot reference this folder.';
      const target = event.type === 'session.start' ? { startId: event.payload.startId } : { sessionId: event.payload.sessionId };
      // Only the sending window owns this draft. Never publish it to other devices.
      const rejectedFollowUp = !remote && event.type === 'session.continue' ? event.payload : undefined;
      sendSessionReply(replyWindow, { type: 'runner.error', payload: { message, ...target, rejectedFollowUp } });
      return;
    }
  }
  if (handleRemoteHostEvent(event)) return;
  switch (event.type) {
    case 'session.list':
      handleSessionList(replyWindow, true);
      flushSessionLink();
      break;

    // The one place a prompt is known to come from a person: the composers
    // of this app's own windows send these two events and nothing else does.
    case 'session.start':
      await handleSessionStart(mainWindow, event.payload, undefined, 'user');
      break;

    case 'session.continue':
      await handleSessionContinue(mainWindow, event.payload, undefined, 'user');
      break;

    case 'session.editLatestPrompt':
      await handleEditLatestPrompt(mainWindow, event.payload);
      break;

    case 'session.history':
      handleSessionHistory(replyWindow, event.payload.sessionId, true);
      break;

    case 'session.stop':
      handleSessionStop(mainWindow, event.payload.sessionId);
      break;

    case 'session.stopBackgroundTask': {
      // One background task; the turn and other tasks keep running.
      const entry = runnerHandles.get(event.payload.sessionId);
      void entry?.handle.stopTask?.(event.payload.taskId).catch((error: unknown) => {
        console.warn('[Background task] stop failed:', error);
      });
      break;
    }

    case 'runner.prewarm':
      // Fire-and-forget speculation; failures must never surface to the user.
      void handleRunnerPrewarm(mainWindow, event.payload).catch((error) => {
        if (isDev()) {
          console.warn('[Runner Prewarm] failed:', error);
        }
      });
      break;

    case 'session.delete':
      handleSessionDelete(mainWindow, event.payload.sessionId);
      break;

    case 'permission.response':
      handlePermissionResponse(event.payload);
      break;

    case 'computerUse.revoke':
      computerUseGrants.revoke(event.payload.sessionId, event.payload.grantKey);
      finishComputerUseUi(mainWindow, event.payload.sessionId);
      break;

    case 'computerUse.stop':
      stopComputerUseSession(mainWindow, event.payload.sessionId);
      break;

    case 'mcp.get-config':
      handleMcpGetConfig(mainWindow, event.payload?.projectPath);
      break;

    case 'mcp.save-config':
      handleMcpSaveConfig(mainWindow, event.payload);
      break;

    case 'skills.list':
      handleSkillsList(mainWindow, event.payload?.projectPath);
      break;

    case 'session.togglePin':
      handleSessionTogglePin(mainWindow, event.payload);
      break;

    case 'folder.list':
      handleFolderList(mainWindow);
      break;

    case 'folder.create':
      handleFolderCreate(mainWindow, event.payload);
      break;

    case 'folder.update':
      handleFolderUpdate(mainWindow, event.payload);
      break;

    case 'folder.delete':
      handleFolderDelete(mainWindow, event.payload);
      break;

    case 'folder.move':
      handleFolderMove(mainWindow, event.payload);
      break;

    case 'session.setFolder':
      handleSessionSetFolder(mainWindow, event.payload);
      break;

    case 'session.setChannel':
      handleSessionSetChannel(mainWindow, event.payload);
      break;

    case 'session.setTeam':
      handleSessionSetTeam(mainWindow, event.payload);
      break;

    case 'session.setClaudeMode':
      await handleSessionSetClaudeMode(mainWindow, event.payload);
      break;
  }
}

// Map a stored session row to the renderer-facing SessionInfo shape.
function buildSessionInfoFromRow(
  row: ReturnType<typeof sessions.listSessions>[number],
  latestClaudeModelUsage?: ReturnType<typeof sessions.getLatestClaudeModelUsageBySession>[string],
  speakers?: ReadonlyMap<string, BotInfo>
): SessionInfo {
  const speaker = speakers ? speakers.get(row.id) : bots()?.ofSession(row.id) ?? bots()?.ofTask(row.id);
  const botConversationId = row.session_role === MAIN_BOT_ROLE
    ? MAIN_BOT_ROLE
    : speaker?.sessionId === row.id ? speaker.id : undefined;
  return {
    id: row.id,
    ...(botConversationId ? { botConversationId } : {}),
    ...(speaker ? {
      replyBot: {
        id: speaker.id,
        name: speaker.name,
        avatarColor: speaker.avatarColor,
        avatarShape: speaker.avatarShape,
      },
    } : {}),
    title: row.title,
    ...(titlePendingSessions.has(row.id) ? { titlePending: true } : {}),
    status: row.status as SessionInfo['status'],
    scope: normalizeSessionScope(row.conversation_scope),
    agentId: row.agent_id || null,
    source:
      row.session_origin === 'claude_remote'
        ? 'claude_remote'
        : row.provider === 'codex'
          ? 'codex_local'
          : row.provider === 'opencode'
            ? 'opencode_local'
            : row.provider === 'kimi'
              ? 'kimi_local'
              : row.provider === 'grok'
                ? 'grok_local'
                : row.provider === 'pi'
                  ? 'pi_local'
                  : row.provider === 'qoder'
                    ? 'qoder_local'
                    : row.provider === 'bubble'
                      ? 'bubble_local'
                      : row.provider === 'deepseek'
                        ? 'deepseek_local'
                        : row.provider === 'devin'
                          ? 'devin_local'
                          : row.provider === 'mimo'
                            ? 'mimo_local'
                            : row.provider === 'minimax'
                              ? 'minimax_local'
                              : row.provider === 'antigravity'
                                ? 'antigravity_local'
                                : 'aegis',
    readOnly: row.session_origin === 'claude_remote',
    cwd: row.cwd || undefined,
    projectCwd: row.project_cwd || row.cwd || null,
    ...(row.is_chat === 1 ? { isChat: true } : {}),
    envMode: row.env_mode === 'worktree' ? 'worktree' : 'local',
    worktreePath: row.worktree_path || null,
    associatedWorktreePath: row.associated_worktree_path || null,
    associatedWorktreeBranch: row.associated_worktree_branch || null,
    associatedWorktreeRef: row.associated_worktree_ref || null,
    agentWorktreePath: row.agent_worktree_path || null,
    claudeSessionId: row.claude_session_id || undefined,
    provider: row.provider || 'claude',
    model: row.model || undefined,
    betas: parseStoredBetas(row.betas),
    claudeAccessMode: normalizeClaudeAccessMode(row.claude_access_mode),
    claudeExecutionMode: normalizeClaudeExecutionMode(row.claude_execution_mode, row.claude_access_mode),
    claudeReasoningEffort: normalizeClaudeReasoningEffort(row.claude_reasoning_effort),
    codexExecutionMode: normalizeCodexExecutionMode(row.codex_execution_mode),
    codexPermissionMode: normalizeCodexPermissionMode(row.codex_permission_mode),
    codexReasoningEffort: normalizeCodexReasoningEffort(row.codex_reasoning_effort),
    codexFastMode: normalizeCodexFastMode(row.codex_fast_mode),
    opencodePermissionMode: normalizeOpenCodePermissionMode(row.opencode_permission_mode),
    deepseekAgentPreset:
      row.provider === 'deepseek'
        ? normalizeDeepseekAgentPreset(row.deepseek_agent_preset)
        : undefined,
    kimiRuntime:
      row.provider === 'kimi'
        ? row.kimi_session_id
          ? row.kimi_session_id.startsWith('server:')
            ? ('server' as const)
            : ('legacy' as const)
          : // Id-less rows wait for the probe, not blanket optimism: 'server'
            // here enables the steer UI, which needs a confirmed runtime.
            isKimiServerRuntimeConfirmed()
            ? ('server' as const)
            : ('legacy' as const)
        : undefined,
    pinned: row.pinned === 1,
    folderPath: row.folder_path || null,
    hiddenFromThreads: row.hidden_from_threads === 1,
    ...(row.task_number ? { number: row.task_number } : {}),
    channelId: normalizeWorkspaceChannelId(row.workspace_channel_id),
    teamMode: normalizeSessionTeamMode(row.team_mode),
    teamId: row.team_id || null,
    handoffSourceProvider: (row.handoff_source_provider as AgentProvider | null) || null,
    turnReport: parseTurnReport(row.turn_report),
    lastAssistantPreview: row.last_assistant_preview?.trim() || null,
    latestClaudeModelUsage,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** The task's runner once it is up (it may still be starting, or never start when its runtime is missing). */
async function waitForRunnerHandle(sessionId: string, timeoutMs = 15_000): Promise<RunnerHandle | undefined> {
  let handle = runnerHandles.get(sessionId)?.handle;
  for (let waited = 0; !handle && waited < timeoutMs; waited += 200) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    handle = runnerHandles.get(sessionId)?.handle;
  }
  return handle;
}

/**
 * Tasks still carrying their first-sentence title, for agents that title
 * their own session (Antigravity, MiniMax Code): that title replaces this one, once.
 */
const agentTitlePlaceholders = new Map<string, string>();

/**
 * Name a new task with the agent that runs it: Claude's live session titles
 * itself (the runner may still be starting, or never start when the runtime
 * is missing); every other agent answers in a throwaway one-shot its adapter
 * keeps off the agent's own history. A name typed meanwhile wins.
 */
function nameTaskWithItsAgent(
  mainWindow: BrowserWindow,
  session: NonNullable<ReturnType<typeof sessions.getSession>>,
  params: { request: string; provider: AgentProvider; cwd?: string; model?: string; betas?: string[] }
): void {
  const placeholder = session.title;
  titlePendingSessions.add(session.id);
  const live = params.provider === 'claude'
    ? async (description: string) => {
        const handle = await waitForRunnerHandle(session.id);
        if (!handle?.generateTitle) throw new Error('The session did not start.');
        return handle.generateTitle(description);
      }
    : undefined;
  const oneShot = async (prompt: string, signal: AbortSignal) => {
    if (params.provider === 'claude') {
      return runClaudeTitleOneShot({ prompt, cwd: params.cwd, model: params.model, betas: params.betas, signal });
    }
    ensureProviderService();
    // Qoder titles the task's live query when it has one, found by the task's
    // thread (its fallback query is never registered, so the thread is safe to share).
    if (params.provider === 'qoder') await waitForRunnerHandle(session.id);
    const threadId = params.provider === 'qoder' ? session.id : `title-${uuidv4()}`;
    const result = await getProviderService().runOneShot(
      { provider: params.provider, threadId, cwd: params.cwd || process.cwd(), prompt, model: params.model, ephemeral: true },
      { signal }
    );
    return result.text;
  };
  void generateTaskTitle({ request: params.request, live, oneShot }).then((title) => {
    titlePendingSessions.delete(session.id);
    const latest = sessions.getSession(session.id);
    if (!latest) return;
    if (title && title !== placeholder && sessions.updateSessionTitle(session.id, title, placeholder)) {
      syncKimiSessionTitle(session.id, title);
    }
    const current = sessions.getSession(session.id) ?? latest;
    broadcast(mainWindow, {
      type: 'session.status',
      payload: {
        sessionId: session.id,
        status: (current.status || 'running') as SessionStatus,
        title: current.title,
        titlePending: false,
        scope: normalizeSessionScope(current.conversation_scope),
        agentId: current.agent_id || null,
        hiddenFromThreads: current.hidden_from_threads === 1,
      },
    });
  });
}

// 会话列表
function handleSessionList(mainWindow: BrowserWindow, replyOnly = false): void {
  const emit = replyOnly ? sendSessionReply : broadcast;
  const rows = sessions.listSessions();
  const latestClaudeModelUsageBySession = sessions.getLatestClaudeModelUsageBySession();
  const directory = bots()?.list() ?? [];
  const speakers = new Map(directory.map(bot => [bot.sessionId, bot]));
  const byId = new Map(directory.map(bot => [bot.id, bot]));
  for (const task of bots()?.tasks() ?? []) {
    const bot = byId.get(task.botId);
    if (bot && !speakers.has(task.sessionId)) speakers.set(task.sessionId, bot);
  }
  const attention = sessions.pendingCodexAttention();
  const sessionInfos: SessionInfo[] = rows.map((row) => ({
    ...buildSessionInfoFromRow(row, latestClaudeModelUsageBySession[row.id], speakers),
    // An empty list is authoritative too. Old history may belong to a
    // previous provider binding and must not resurrect its questions.
    codexAttention: row.provider === 'codex' ? attention.get(row.id) ?? [] : undefined,
  }));

  emit(mainWindow, {
    type: 'session.list',
    payload: { sessions: [...sessionInfos, ...remoteHostSessions()] },
  });

  // 同时发送文件夹列表
  const folders = folderConfig.listFolders();
  emit(mainWindow, {
    type: 'folder.list',
    payload: { folders },
  });
}

/**
 * A message is shown, the task is set running, and its agent turns out not to
 * be ready: the task failed. The window is told so here; the `runner.error`
 * that follows gives the reason and does not change the status it shows, so
 * that alone left the task shown as running while it was stored as failed.
 */
function failSendNotReady(
  mainWindow: BrowserWindow,
  session: { id: string; hidden_from_threads?: number | null },
  silent = false
): void {
  sessions.updateSessionStatus(session.id, 'error');
  if (!silent) {
    broadcast(mainWindow, {
      type: 'session.status',
      payload: { sessionId: session.id, status: 'error', hiddenFromThreads: session.hidden_from_threads === 1 },
    });
  }
}

// 新建会话
async function handleSessionStart(
  mainWindow: BrowserWindow,
  payload: SessionStartPayload,
  onCreated?: (sessionId: string) => void,
  /** Who wrote the prompt. Only the composer's client event says `user`. */
  origin: PromptOrigin = 'app'
): Promise<string | null> {
  // An agent that only a person may drive takes no start from anything else:
  // refused here, before a session exists, whoever the caller is.
  const refusal = humanDrivenOnlyRefusal(
    payload.provider || 'claude',
    origin,
    Boolean(payload.workflowPrompt || payload.automationRunId)
  );
  if (refusal) {
    if (payload.automationRunId) {
      sessions.finishAutomationRun(payload.automationRunId, 'failed', refusal);
      broadcastAutomationChanged(mainWindow);
    }
    broadcast(mainWindow, { type: 'runner.error', payload: { message: refusal, startId: payload.startId } });
    return null;
  }
  // A composer's start (it sends a startId) must hear about any failure, so it
  // can give the user's message back. Once the session's status carried the
  // startId the composer has let the message go, and this error only reports.
  if (!payload.startId) return startSession(mainWindow, payload, onCreated);
  try {
    return await startSession(mainWindow, payload, onCreated);
  } catch (error) {
    console.error('[Session Start] failed:', error);
    broadcast(mainWindow, {
      type: 'runner.error',
      payload: { message: error instanceof Error ? error.message : String(error), startId: payload.startId },
    });
    return null;
  }
}

async function startSession(
  mainWindow: BrowserWindow,
  payload: SessionStartPayload,
  onCreated?: (sessionId: string) => void
): Promise<string | null> {
  const {
    title,
    prompt,
    effectivePrompt,
    workflowPrompt,
    automationRunId,
    skipTitleGeneration,
    cwd,
    projectCwd,
    envMode,
    worktreePath,
    associatedWorktreePath,
    associatedWorktreeBranch,
    associatedWorktreeRef,
    scope,
    agentId,
    allowedTools,
    attachments,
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
    codexSkills,
    codexMentions,
    kimiPermissionMode,
    kimiThinking,
    grokPermissionMode,
    grokReasoningEffort,
    deepseekPermissionMode,
    deepseekAgentPreset,
    deepseekReasoningEffort,
    devinPermissionMode,
    devinThoughtLevel,
    mimoPermissionMode,
    mimoReasoningEffort,
    minimaxPermissionMode,
    minimaxThinkingEffort,
    antigravityPermissionMode,
    antigravityThoughtLevel,
    opencodePermissionMode,
    qoderPermissionMode,
    bubblePermissionMode,
    bubblePlanExitMode,
    bubbleThinkingLevel,
    teamMode,
    teamId,
    hiddenFromThreads,
    channelId,
    createIsolatedWorkspace,
    chat,
  } = payload;
  const sessionScope = normalizeSessionScope(scope);
  const sessionAgentId = sessionScope === 'dm' ? agentId?.trim() || null : null;
  let sessionCwd = cwd?.trim() || undefined;
  // No project: the chat gets a folder of its own before anything runs.
  const startsChat = sessionScope !== 'dm' && !sessionCwd && chat === true;
  if (startsChat) {
    try {
      sessionCwd = createChatFolder(prompt);
    } catch (error) {
      broadcast(mainWindow, {
        type: 'runner.error',
        payload: { message: `Could not create a folder for this chat. ${error instanceof Error ? error.message : String(error)}`, startId: payload.startId },
      });
      return null;
    }
  }
  // A folder handed over as a chat's own (a bot's) is one too, wherever it lies.
  const isChat = startsChat || Boolean(sessionCwd && sessionScope !== 'dm' && (chat === true || sessions.isChatFolder(sessionCwd)));
  if (sessionScope !== 'dm' && !sessionCwd) {
    broadcast(mainWindow, {
      type: 'runner.error',
      payload: { message: 'Select a project folder before starting a task.', startId: payload.startId },
    });
    return null;
  }
  const referenceContext = appendSessionReferences('', prompt, undefined, provider || 'claude');
  // The canvas selection the composer showed; it describes this message only.
  const designSelection = payload.draftSessionId ? sanitizeDesignSelectionRef(payload.designSelection) : undefined;
  // The style the design composer showed: this turn runs with it, and the message records it.
  // The draft has no session row yet, so its project folder comes from this message ("This project" resolves against it).
  if (payload.draftSessionId) setDesignDraftRoot(payload.draftSessionId, projectCwd?.trim() || sessionCwd || null);
  const designStyle = payload.draftSessionId ? beginDesignTurn(payload.draftSessionId, sanitizeDesignStyleRef(payload.designStyle)) : undefined;
  const chosenProvider = provider || 'claude';
  const normalizedProjectCwd = projectCwd?.trim() || sessionCwd || null;
  const normalizedEnvMode = envMode === 'worktree' ? 'worktree' : 'local';
  const normalizedWorktreePath = worktreePath?.trim() || null;

  // "在隔离副本中运行"：开跑前建好 worktree（session 的 cwd 会指向它），
  // 建不出来（非 git 仓库等）直接明确报错，不静默降级到项目本体。
  let isolated: IsolatedWorkspaceProvision | null = null;
  if (createIsolatedWorkspace && sessionCwd) {
    try {
      // 提示词本地能 slug 化就直接用，起跑不等 LLM；slug 化失败（如中文提示词）
      // 才让选定的 provider 用英文概括任务当分支名（超时/失败静默退回本地 slug/哈希）
      const promptHint = prompt.slice(0, 80);
      const llmSlug = branchSlugFromHint(promptHint)
        ? null
        : await generateWorktreeBranchSlug({
            prompt,
            cwd: sessionCwd,
            provider: chosenProvider,
            model: normalizeProviderModel(chosenProvider, model),
            betas: chosenProvider === 'claude' ? normalizeBetas(betas) : undefined,
          });
      isolated = await provisionIsolatedWorkspace(sessionCwd, llmSlug || promptHint);
    } catch (error) {
      broadcast(mainWindow, {
        type: 'runner.error',
        payload: {
          message: `Could not create a worktree — this needs a git repository with at least one commit. ${
            error instanceof Error ? error.message : String(error)
          }`,
          startId: payload.startId,
        },
      });
      return null;
    }
  }
  const sourcePrompt = prompt.trim();
  const outgoingPrompt = sourcePrompt;
  const outgoingAttachments = (attachments ?? []).filter((attachment) => !!attachment?.path);
  const effectiveRunnerPrompt = withDirectoryReferences((effectivePrompt ?? sourcePrompt).trim(), payload.directoryReferences);
  const startGoal = parseGoalInput(sourcePrompt, false);
  // A Kimi goal starts with its own `/goal -- <objective>` command, sent as is
  // (the composer's raw text lacks `/goal` when the objective was drafted).
  const sendsGoalAsIs = (chosenProvider === 'claude' && startGoal.isGoal)
    || (chosenProvider === 'kimi' && startGoal.isGoal && Boolean(startGoal.objective));
  const usesEmbeddedDesign = chosenProvider === 'antigravity' || isHumanDrivenOnlyProvider(chosenProvider);
  // A goal command goes out verbatim, so a chat's folder note waits for the next message.
  const sendsChatNote = isChat && Boolean(sessionCwd) && !sendsGoalAsIs && !isHumanDrivenOnlyProvider(chosenProvider);
  // An agent only a person may drive gets the message as typed: no notes or
  // effectivePrompt instructions of Aegis's; factual UI selection/canvas state
  // travels only as ACP embeddedResources. Antigravity also receives design
  // canvas state via ACP embeddedResources instead of inline <design_context>.
  const runnerPrompt = isHumanDrivenOnlyProvider(chosenProvider) ? sourcePrompt
    : chosenProvider === 'claude' && startGoal.isGoal ? withDirectoryReferences(sourcePrompt, payload.directoryReferences)
    : chosenProvider === 'kimi' && startGoal.isGoal && startGoal.objective
      ? kimiGoalStartPrompt(withDirectoryReferences(startGoal.objective, payload.directoryReferences))
      : augmentPromptForLiveWidgetProtocol(
    await buildRunnerPromptWithMemory(chosenProvider, effectiveRunnerPrompt + referenceContext + (!usesEmbeddedDesign && payload.draftSessionId ? designContextText(payload.draftSessionId, designSelection) : '') + pageContextText(payload.draftSessionId) + sessions.buildProjectSourcesContext(normalizedProjectCwd, isolated?.worktreePath || normalizedWorktreePath || sessionCwd, Boolean(isolated) || normalizedEnvMode === 'worktree') + (sendsChatNote && sessionCwd ? `\n\n${chatFolderInstructions(sessionCwd)}` : ''), sessionCwd),
  );
  const selectedModel = normalizeProviderModel(chosenProvider, model);
  const selectedBetas = chosenProvider === 'claude' ? normalizeBetas(betas) : undefined;
  const selectedClaudeAccessMode =
    chosenProvider === 'claude' ? normalizeClaudeAccessMode(claudeAccessMode) : undefined;
  const selectedClaudeExecutionMode =
    chosenProvider === 'claude'
      ? normalizeClaudeExecutionMode(claudeExecutionMode, selectedClaudeAccessMode)
      : undefined;
  const selectedClaudeReasoningEffort =
    chosenProvider === 'claude' ? normalizeClaudeReasoningEffort(claudeReasoningEffort) : undefined;
  const selectedKimiPermissionMode =
    chosenProvider === 'kimi' ? normalizeKimiPermissionMode(kimiPermissionMode) : undefined;
  const selectedKimiThinking =
    chosenProvider === 'kimi' ? normalizeKimiThinking(kimiThinking) : undefined;
  // Composer currently reuses the kimi permission control for Grok; accept either field.
  const selectedGrokPermissionMode =
    chosenProvider === 'grok'
      ? normalizeGrokPermissionMode(grokPermissionMode || kimiPermissionMode)
      : undefined;
  const selectedGrokReasoningEffort =
    chosenProvider === 'grok' ? normalizeGrokReasoningEffort(grokReasoningEffort) : undefined;
  const selectedQoderPermissionMode =
    chosenProvider === 'qoder' ? normalizeQoderPermissionMode(qoderPermissionMode) : undefined;
  const selectedBubblePermissionMode =
    chosenProvider === 'bubble' ? normalizeBubblePermissionMode(bubblePermissionMode) : undefined;
  const selectedBubblePlanExitMode = chosenProvider === 'bubble'
    ? normalizeBubblePlanExitMode(bubblePlanExitMode)
    : undefined;
  const selectedBubbleThinkingLevel =
    chosenProvider === 'bubble' ? normalizeBubbleThinkingLevel(bubbleThinkingLevel) : undefined;
  const selectedDeepseekPermissionMode =
    chosenProvider === 'deepseek' ? normalizeDeepseekPermissionMode(deepseekPermissionMode) : undefined;
  const selectedDeepseekAgentPreset =
    chosenProvider === 'deepseek' ? normalizeDeepseekAgentPreset(deepseekAgentPreset) : undefined;
  const selectedDeepseekReasoningEffort =
    chosenProvider === 'deepseek' ? normalizeDeepseekReasoningEffort(deepseekReasoningEffort) : undefined;
  const selectedDevinPermissionMode =
    chosenProvider === 'devin' ? normalizeDevinPermissionMode(devinPermissionMode) : undefined;
  const selectedDevinThoughtLevel =
    chosenProvider === 'devin' ? normalizeDevinThoughtLevel(devinThoughtLevel) : undefined;
  const selectedMimoPermissionMode =
    chosenProvider === 'mimo' ? normalizeMimoPermissionMode(mimoPermissionMode) : undefined;
  const selectedMimoReasoningEffort =
    chosenProvider === 'mimo' ? normalizeMimoReasoningEffort(mimoReasoningEffort) : undefined;
  const selectedMinimaxPermissionMode =
    chosenProvider === 'minimax' ? normalizeMinimaxPermissionMode(minimaxPermissionMode) : undefined;
  const selectedMinimaxThinkingEffort =
    chosenProvider === 'minimax' ? normalizeMinimaxThinkingEffort(minimaxThinkingEffort) : undefined;
  const selectedAntigravityPermissionMode =
    chosenProvider === 'antigravity' ? normalizeAntigravityPermissionMode(antigravityPermissionMode) : undefined;
  const selectedAntigravityThoughtLevel =
    chosenProvider === 'antigravity' ? normalizeAntigravityThoughtLevel(antigravityThoughtLevel) : undefined;
  const normalizedTeamMode = normalizeSessionTeamMode(teamMode);
  const normalizedTeamId =
    normalizedTeamMode === 'team' || normalizedTeamMode === 'manual'
      ? teamId?.trim() || null
      : null;

  // 运行时状态检查已移动到会话创建和状态广播之后，以便前端立即显示 spinning 效果

  if (isDev()) {
    console.log('[Session Start]', {
      provider: chosenProvider,
      model: selectedModel,
      scope: sessionScope,
      agentId: sessionAgentId || undefined,
      cwd: sessionCwd,
    });
  }

  // The task's agent names it in the background; meanwhile the first sentence
  // stands in (and stays, should naming fail), shown as loading.
  const namesItself = sessionScope !== 'dm' && !skipTitleGeneration && Boolean(sourcePrompt);
  // Antigravity names its own sessions over ACP (`session_info_update`), so
  // skipping a separate naming one-shot avoids spawning an extra agy process
  // and spending extra quota; human-driven-only providers also skip one-shots.
  // MiniMax Code does the same from mcode 0.7.8 (an older one gets the
  // one-shot): its one-shot would also stay in mcode's own session list,
  // which has no way to delete a session over ACP.
  const titlesOwnSession = chosenProvider === 'antigravity' || (chosenProvider === 'minimax' && minimaxNamesItsSessions());
  const namedByOneShot = namesItself && !titlesOwnSession && !isHumanDrivenOnlyProvider(chosenProvider);
  const session = sessions.createSession({
    title: (namesItself && generateSessionTitleLocally(sourcePrompt)) || title,
    cwd: sessionCwd,
    projectCwd: isolated ? isolated.repoRoot : normalizedProjectCwd,
    envMode: isolated ? 'worktree' : normalizedEnvMode,
    worktreePath: isolated ? isolated.worktreePath : normalizedWorktreePath,
    associatedWorktreePath: isolated
      ? isolated.worktreePath
      : associatedWorktreePath?.trim() || normalizedWorktreePath,
    associatedWorktreeBranch: isolated ? isolated.branch : associatedWorktreeBranch?.trim() || null,
    associatedWorktreeRef: isolated
      ? isolated.baseRef
      : associatedWorktreeRef?.trim() || associatedWorktreeBranch?.trim() || null,
    scope: sessionScope,
    agentId: sessionAgentId,
    allowedTools,
    prompt: outgoingPrompt,
    provider: chosenProvider,
    model: selectedModel,
    betas: selectedBetas,
    claudeAccessMode: selectedClaudeAccessMode,
    claudeExecutionMode: selectedClaudeExecutionMode,
    claudeReasoningEffort: selectedClaudeReasoningEffort,
    codexExecutionMode:
      chosenProvider === 'codex' ? normalizeCodexExecutionMode(codexExecutionMode) : undefined,
    codexPermissionMode: chosenProvider === 'codex' ? normalizeCodexPermissionMode(codexPermissionMode) : undefined,
    codexReasoningEffort:
      chosenProvider === 'codex' ? normalizeCodexReasoningEffort(codexReasoningEffort) : undefined,
    codexFastMode: chosenProvider === 'codex' ? normalizeCodexFastMode(codexFastMode) : undefined,
    opencodePermissionMode:
      chosenProvider === 'opencode' ? normalizeOpenCodePermissionMode(opencodePermissionMode) : undefined,
    deepseekAgentPreset: selectedDeepseekAgentPreset,
    hiddenFromThreads: hiddenFromThreads === true,
    channelId: normalizeWorkspaceChannelId(channelId),
    teamMode: normalizedTeamMode,
    teamId: normalizedTeamId,
    isChat,
  });
  sessions.rememberSessionPermissionMode(session.id, chosenProvider, {
    bubble: selectedBubblePermissionMode,
    bubblePlanExit: selectedBubblePlanExitMode,
    devin: selectedDevinPermissionMode,
    mimo: selectedMimoPermissionMode,
    minimax: selectedMinimaxPermissionMode,
    antigravity: selectedAntigravityPermissionMode,
  });
  onCreated?.(session.id);
  // Pages opened while it was a draft now belong to the real chat.
  if (payload.draftSessionId) browserManager.rekeyChat(payload.draftSessionId, session.id);
  // Terminals opened on the draft keep running under the real chat.
  if (payload.draftSessionId) terminalManager.adoptOwner(payload.draftSessionId, session.id);
  // So do designs drawn on the draft's canvas.
  if (payload.draftSessionId) moveSessionDesigns(payload.draftSessionId, session.id);
  if (payload.draftSessionId) setDesignDraftRoot(payload.draftSessionId, null);
  if (payload.draftSessionId) movePageFocus(payload.draftSessionId, session.id);
  if (payload.draftSessionId) moveCommentGrants(payload.draftSessionId, session.id);
  const startEmbeddedResources = usesEmbeddedDesign
    ? buildHumanDrivenEmbeddedResources(session.id, { selection: designSelection })
    : undefined;

  // 更新状态为 running
  sessions.updateSessionStatus(session.id, 'running');
  if (automationRunId) {
    sessions.setAutomationRunSession(automationRunId, session.id);
    broadcastAutomationChanged(mainWindow);
  }

  // 立即广播状态 -> 界面跳转（background 的只进侧栏，不跳转）
  broadcast(mainWindow, {
    type: 'session.status',
    payload: {
      sessionId: session.id,
      status: 'running',
      ...(payload.background ? { background: true } : {}),
      ...(payload.startId ? { startId: payload.startId } : {}),
      ...(payload.startId && payload.draftSessionId ? { draftSessionId: payload.draftSessionId } : {}),
      title: session.title,
      scope: normalizeSessionScope(session.conversation_scope),
      agentId: session.agent_id || null,
      cwd: session.cwd || undefined,
      projectCwd: session.project_cwd || session.cwd || null,
      ...(session.is_chat === 1 ? { isChat: true } : {}),
      envMode: session.env_mode === 'worktree' ? 'worktree' : 'local',
      worktreePath: session.worktree_path || null,
      associatedWorktreePath: session.associated_worktree_path || null,
      associatedWorktreeBranch: session.associated_worktree_branch || null,
      associatedWorktreeRef: session.associated_worktree_ref || null,
      provider: chosenProvider,
      model: selectedModel,
      betas: selectedBetas,
      claudeAccessMode: selectedClaudeAccessMode,
      claudeExecutionMode: selectedClaudeExecutionMode,
      claudeReasoningEffort: selectedClaudeReasoningEffort,
      codexExecutionMode:
        chosenProvider === 'codex' ? normalizeCodexExecutionMode(codexExecutionMode) : undefined,
      codexPermissionMode: chosenProvider === 'codex' ? normalizeCodexPermissionMode(codexPermissionMode) : undefined,
      codexReasoningEffort:
        chosenProvider === 'codex' ? normalizeCodexReasoningEffort(codexReasoningEffort) : undefined,
      codexFastMode: chosenProvider === 'codex' ? normalizeCodexFastMode(codexFastMode) : undefined,
      kimiPermissionMode: selectedKimiPermissionMode,
      opencodePermissionMode:
        chosenProvider === 'opencode' ? normalizeOpenCodePermissionMode(opencodePermissionMode) : undefined,
      qoderPermissionMode: selectedQoderPermissionMode,
      bubblePermissionMode: selectedBubblePermissionMode,
      deepseekPermissionMode: selectedDeepseekPermissionMode,
      deepseekAgentPreset: selectedDeepseekAgentPreset,
      devinPermissionMode: selectedDevinPermissionMode,
      mimoPermissionMode: selectedMimoPermissionMode,
      minimaxPermissionMode: selectedMinimaxPermissionMode,
      antigravityPermissionMode: selectedAntigravityPermissionMode,
      hiddenFromThreads: session.hidden_from_threads === 1,
      channelId: normalizeWorkspaceChannelId(session.workspace_channel_id),
      teamMode: normalizeSessionTeamMode(session.team_mode),
      teamId: session.team_id || null,
      ...(namedByOneShot ? { titlePending: true } : {}),
    },
  });
  if (namesItself && !namedByOneShot) agentTitlePlaceholders.set(session.id, session.title);
  if (namedByOneShot) {
    nameTaskWithItsAgent(mainWindow, session, {
      request: sourcePrompt,
      provider: chosenProvider,
      cwd: sessionCwd,
      model: selectedModel,
      betas: selectedBetas,
    });
  }

  // 广播用户 prompt（在运行时检查之前，让用户消息立即显示）
  const createdAt = Date.now();
  broadcast(mainWindow, {
    type: 'stream.user_prompt',
    payload: {
      sessionId: session.id,
      prompt: outgoingPrompt,
      attachments: outgoingAttachments,
      directoryReferences: payload.directoryReferences,
      createdAt,
      ...(workflowPrompt ? { workflowPrompt } : {}),
      ...(designSelection ? { designSelection } : {}),
      ...(designStyle ? { designStyle } : {}),
    },
  });

  // 保存 user_prompt
  sessions.addMessage(session.id, {
    type: 'user_prompt',
    prompt: outgoingPrompt,
    attachments: outgoingAttachments,
    directoryReferences: payload.directoryReferences,
    createdAt,
    ...(workflowPrompt ? { workflowPrompt } : {}),
    ...(designSelection ? { designSelection } : {}),
    ...(designStyle ? { designStyle } : {}),
  });

  // 检查运行时状态（在会话状态已设为 running 之后，以便前端立即显示 spinning 效果）
  if (chosenProvider === 'claude') {
    const runtimeStatus = await getClaudeRuntimeStatusCached(selectedModel || null);
    if (!runtimeStatus.ready) {
      failSendNotReady(mainWindow, session);
      if (automationRunId) {
        sessions.finishAutomationRun(automationRunId, 'failed', formatClaudeRuntimeBlockingMessage(runtimeStatus));
        broadcastAutomationChanged(mainWindow);
      }
      broadcast(mainWindow, {
        type: 'runner.error',
        payload: {
          message: formatClaudeRuntimeBlockingMessage(runtimeStatus),
        },
      });
      return null;
    }
  } else if (chosenProvider === 'opencode') {
    const runtimeStatus = await getOpencodeRuntimeStatus();
    if (!runtimeStatus.ready) {
      failSendNotReady(mainWindow, session);
      if (automationRunId) {
        sessions.finishAutomationRun(automationRunId, 'failed', 'OpenCode SDK is not ready. Check Settings > Providers.');
        broadcastAutomationChanged(mainWindow);
      }
      broadcast(mainWindow, {
        type: 'runner.error',
        payload: {
          message: 'OpenCode SDK is not ready. Check Settings > Providers.',
        },
      });
      return null;
    }
  } else if (chosenProvider === 'kimi') {
    const runtimeStatus = await getKimiRuntimeStatus();
    if (!runtimeStatus.ready) {
      failSendNotReady(mainWindow, session);
      if (automationRunId) {
        sessions.finishAutomationRun(automationRunId, 'failed', formatKimiRuntimeBlockingMessage(runtimeStatus));
        broadcastAutomationChanged(mainWindow);
      }
      broadcast(mainWindow, {
        type: 'runner.error',
        payload: {
          message: formatKimiRuntimeBlockingMessage(runtimeStatus),
        },
      });
      return null;
    }
  } else if (chosenProvider === 'grok') {
    const runtimeStatus = await getGrokRuntimeStatus();
    if (!runtimeStatus.ready) {
      failSendNotReady(mainWindow, session);
      if (automationRunId) {
        sessions.finishAutomationRun(automationRunId, 'failed', formatGrokRuntimeBlockingMessage(runtimeStatus));
        broadcastAutomationChanged(mainWindow);
      }
      broadcast(mainWindow, {
        type: 'runner.error',
        payload: {
          message: formatGrokRuntimeBlockingMessage(runtimeStatus),
        },
      });
      return null;
    }
  } else if (chosenProvider === 'deepseek') {
    const runtimeStatus = getDeepseekRuntimeStatus();
    if (!runtimeStatus.ready) {
      failSendNotReady(mainWindow, session);
      if (automationRunId) {
        sessions.finishAutomationRun(automationRunId, 'failed', formatDeepseekRuntimeBlockingMessage(runtimeStatus));
        broadcastAutomationChanged(mainWindow);
      }
      broadcast(mainWindow, {
        type: 'runner.error',
        payload: {
          message: formatDeepseekRuntimeBlockingMessage(runtimeStatus),
        },
      });
      return null;
    }
  } else if (chosenProvider === 'devin') {
    const runtimeStatus = await getDevinRuntimeStatus();
    if (!runtimeStatus.ready) {
      failSendNotReady(mainWindow, session);
      if (automationRunId) {
        sessions.finishAutomationRun(automationRunId, 'failed', formatDevinRuntimeBlockingMessage(runtimeStatus));
        broadcastAutomationChanged(mainWindow);
      }
      broadcast(mainWindow, {
        type: 'runner.error',
        payload: {
          message: formatDevinRuntimeBlockingMessage(runtimeStatus),
        },
      });
      return null;
    }
  } else if (chosenProvider === 'mimo') {
    const runtimeStatus = await getMimoRuntimeStatus();
    if (!runtimeStatus.ready) {
      failSendNotReady(mainWindow, session);
      if (automationRunId) {
        sessions.finishAutomationRun(automationRunId, 'failed', formatMimoRuntimeBlockingMessage(runtimeStatus));
        broadcastAutomationChanged(mainWindow);
      }
      broadcast(mainWindow, {
        type: 'runner.error',
        payload: {
          message: formatMimoRuntimeBlockingMessage(runtimeStatus),
        },
      });
      return null;
    }
  } else if (chosenProvider === 'minimax') {
    const runtimeStatus = await getMinimaxRuntimeStatus();
    if (!runtimeStatus.ready) {
      failSendNotReady(mainWindow, session);
      if (automationRunId) {
        sessions.finishAutomationRun(automationRunId, 'failed', formatMinimaxRuntimeBlockingMessage(runtimeStatus));
        broadcastAutomationChanged(mainWindow);
      }
      broadcast(mainWindow, {
        type: 'runner.error',
        payload: {
          message: formatMinimaxRuntimeBlockingMessage(runtimeStatus),
        },
      });
      return null;
    }
  } else if (chosenProvider === 'antigravity') {
    const runtimeStatus = await getAntigravityRuntimeStatus();
    if (!runtimeStatus.ready) {
      failSendNotReady(mainWindow, session);
      broadcast(mainWindow, {
        type: 'runner.error',
        payload: {
          message: formatAntigravityRuntimeBlockingMessage(runtimeStatus),
        },
      });
      return null;
    }
  }

  // The folder note is in this first message; a start that stopped earlier
  // (runtime not ready) leaves it for the next one.
  if (sendsChatNote) noteChatFolderInstructionsDelivered(session.id);
  // 启动 Runner
  startRunner(
    mainWindow,
    session,
    payload.remotePictureOutbox && !isHumanDrivenOnlyProvider(chosenProvider) && !sourcePrompt.startsWith('/') &&
      offerPictureOutbox(chosenProvider,
        chosenProvider === 'codex' ? normalizeCodexPermissionMode(codexPermissionMode) : selectedClaudeAccessMode,
        chosenProvider === 'codex' ? normalizeCodexExecutionMode(codexExecutionMode) : selectedClaudeExecutionMode)
      ? runnerPrompt + '\n\n<aegis_task_images>For new images this task produces for the user, you may save a copy directly in '
        + JSON.stringify(pictureOutbox(join(app.getPath('userData'), 'task-pictures'), session.id))
        + ' (create the directory if needed, unique filenames, PNG/JPEG/GIF/WebP up to 10 MB each). Link each copy as [caption](<absolute path>) for preview on paired devices. Only share images intended for this task. Respect read-only instructions.</aegis_task_images>'
      : runnerPrompt,
    undefined,
    outgoingAttachments,
    chosenProvider,
    selectedModel,
    selectedBetas,
    selectedClaudeAccessMode,
    selectedClaudeExecutionMode,
    selectedClaudeReasoningEffort,
    chosenProvider === 'codex' ? normalizeCodexExecutionMode(codexExecutionMode) : undefined,
    chosenProvider === 'codex' ? normalizeCodexPermissionMode(codexPermissionMode) : undefined,
    chosenProvider === 'codex' ? normalizeCodexReasoningEffort(codexReasoningEffort) : undefined,
    chosenProvider === 'codex' ? normalizeCodexFastMode(codexFastMode) : undefined,
    chosenProvider === 'opencode' ? normalizeOpenCodePermissionMode(opencodePermissionMode) : undefined,
    selectedKimiPermissionMode,
    selectedGrokPermissionMode,
    selectedGrokReasoningEffort,
    chosenProvider === 'codex' ? codexSkills : undefined,
    chosenProvider === 'codex' ? codexMentions : undefined,
    sessionAgentId,
    automationRunId
      ? (status, failureMessage) => {
          const runStatus = status === 'completed' ? 'completed' : 'failed';
          const message =
            status === 'completed' ? null : failureMessage || `Automation session ended with ${status}.`;
          sessions.finishAutomationRun(automationRunId, runStatus, message);
          broadcastAutomationChanged(mainWindow);
        }
      : undefined,
    undefined,
    Boolean(automationRunId),
    false,
    selectedKimiThinking,
    selectedQoderPermissionMode,
    selectedBubblePermissionMode,
    selectedDeepseekPermissionMode,
    selectedDeepseekReasoningEffort,
    selectedBubbleThinkingLevel,
    payload.codexGoal,
    selectedBubblePlanExitMode,
    selectedDevinPermissionMode,
    selectedDevinThoughtLevel,
    selectedMimoPermissionMode,
    selectedMimoReasoningEffort,
    selectedMinimaxPermissionMode,
    selectedMinimaxThinkingEffort,
    undefined,
    selectedAntigravityPermissionMode,
    selectedAntigravityThoughtLevel,
    startEmbeddedResources
  );
  return session.id;
}

function buildHumanDrivenEmbeddedResources(
  sessionId: string,
  options: {
    selection?: import('../shared/types').DesignSelectionRef;
    comment?: import('../shared/types').DesignPromptRef;
    reviewComments?: ReviewComment[];
  } = {}
): import('./libs/provider/types').ProviderEmbeddedResource[] | undefined {
  const resources: import('./libs/provider/types').ProviderEmbeddedResource[] = [];
  const designResource = designEmbeddedResource(sessionId, {
    selection: options.selection,
    comment: options.comment,
  });
  if (designResource) resources.push(designResource);
  if (options.reviewComments?.length) {
    resources.push({
      uri: 'aegis://review/comments',
      mimeType: 'application/json',
      text: JSON.stringify({ comments: options.reviewComments }),
    });
  }
  return resources.length > 0 ? resources : undefined;
}

// 继续会话
const sessionDispatchLeases = new Set<string>();
/**
 * Tasks whose message, already shown, was stopped before it was sent: Stop
 * came while handleSessionContinue awaited its last checks. The send ends
 * there. Without this it found its runner gone, took that for a runner in
 * need of a restart, and ran the stopped message on a new one.
 */
const stoppedDispatches = new Set<string>();
interface ContinueOptions {
  /** Only the internal dispatch service can bind a report to a task. */
  reportTasks?: import('../shared/types').ReportTask[];
  hideGoalPrompt?: boolean;
  silentHandoff?: boolean;
  /** A reply to a finished question may start a turn but never steer. */
  questionThreadId?: string;
}

async function handleSessionContinue(
  mainWindow: BrowserWindow,
  payload: SessionContinuePayload,
  internal?: ContinueOptions,
  /** Who wrote the prompt. Only the composer's client event says `user`. */
  origin: PromptOrigin = 'app',
): Promise<boolean> {
  const isSilentHandoffSend = internal?.silentHandoff === true;
  let deferredMainBotDeliver = false;
  if (!isSilentHandoffSend && mainBotSwitchPromise && mainBotSession()?.id === payload.sessionId) {
    // Hold real user or external prompts until Aegis's in-flight silent handoff
    // finishes so they run visibly on the new agent instead of steering into
    // (or being swallowed by) the outgoing handoff turn.
    waitingMainBotSends += 1;
    deferredMainBotDeliver = true;
    try {
      await mainBotSwitchPromise;
    } finally {
      waitingMainBotSends = Math.max(0, waitingMainBotSends - 1);
    }
  }
  let sent = false;
  try {
    // An agent that only a person may drive takes no turn from anything else.
    // Checked against the agent the turn would run on: the session's own, or
    // the one this message moves it to.
    const refusal = humanDrivenOnlyRefusal(
      payload.provider || sessions.getSession(payload.sessionId)?.provider || 'claude',
      origin,
      Boolean(payload.workflowPrompt)
    );
    if (refusal) {
      broadcast(mainWindow, { type: 'runner.error', payload: { sessionId: payload.sessionId, message: refusal } });
      return false;
    }
    if (sessionDispatchLeases.has(payload.sessionId)) {
      broadcast(mainWindow, { type: 'runner.error', payload: { sessionId: payload.sessionId, message: 'A message is already being submitted. Please wait.' } });
      return false;
    }
    sessionDispatchLeases.add(payload.sessionId);
    // Aegis stays on the agent it was set to: a message never moves it. Only
    // Settings → Bots and a failed turn's "Switch Aegis's agent…" do, through
    // switchMainBotProvider (handoff included); its model may change here.
    const mainBotRow = mainBotSession();
    if (mainBotRow?.id === payload.sessionId && payload.provider && payload.provider !== (mainBotRow.provider || 'bubble')) {
      payload = { ...payload, provider: (mainBotRow.provider || 'bubble') as AgentProvider, model: undefined };
    }
    // A bot is the agent it was made on, for good: only its model changes.
    if (payload.provider && bots()?.ofSession(payload.sessionId)) {
      const own = sessions.getSession(payload.sessionId)?.provider || 'claude';
      if (payload.provider !== own) payload = { ...payload, provider: own as AgentProvider, model: undefined };
    }
    try {
      // Before the session row is read: a fresh context asked for mid-turn starts with this one.
      if (!isSilentHandoffSend) {
        prepareMainBotTurn(payload.sessionId, !payload.workflowPrompt);
      }
      sent = await handleSessionContinueImpl(mainWindow, payload, internal);
      return sent;
    }
    finally {
      sessionDispatchLeases.delete(payload.sessionId);
      stoppedDispatches.delete(payload.sessionId);
    }
  } finally {
    if (deferredMainBotDeliver && !sent && waitingMainBotSends === 0) {
      deliverMainBotPending();
    }
  }
}

async function handleSessionContinueImpl(
  mainWindow: BrowserWindow,
  payload: SessionContinuePayload,
  internal?: ContinueOptions,
): Promise<boolean> {
  const {
    sessionId,
    prompt,
    effectivePrompt,
    workflowPrompt,
    attachments,
    provider,
    betas,
    claudeAccessMode,
    claudeExecutionMode,
    claudeReasoningEffort,
    codexExecutionMode,
    codexPermissionMode,
    codexSkills,
    codexMentions,
    kimiPermissionMode,
    kimiThinking,
    grokPermissionMode,
    grokReasoningEffort,
    deepseekPermissionMode,
    deepseekReasoningEffort,
    devinPermissionMode,
    devinThoughtLevel,
    mimoPermissionMode,
    mimoReasoningEffort,
    minimaxPermissionMode,
    minimaxThinkingEffort,
    antigravityPermissionMode,
    antigravityThoughtLevel,
    opencodePermissionMode,
    qoderPermissionMode,
    bubblePermissionMode,
    bubblePlanExitMode,
    bubbleThinkingLevel,
    teamMode,
    teamId,
  } = payload;

  const session = sessions.getSession(sessionId);
  if (!session) {
    broadcast(mainWindow, {
      type: 'runner.error',
      payload: { message: 'Unknown session', sessionId },
    });
    return false;
  }

  // Validate references before altering handoff/workspace state.
  const referenceContext = appendSessionReferences('', prompt, sessionId, provider || session.provider || 'claude');
  // The canvas selection the composer showed; it describes this message only.
  const designSelection = sanitizeDesignSelectionRef(payload.designSelection);
  // A design comment's row links back to its thread on the canvas.
  const design = sanitizeDesignPromptRef(payload.design);
  // Comments on diff lines: the renderer wrote them into effectivePrompt; these draw the message's pills.
  const reviewComments = sanitizeReviewComments(payload.reviewComments);

  // Steer lock (docs/delegate-mcp-plan.md): while a delegated agent runs in
  // this session's working directory, "lead blocked on the tool call = single
  // writer" must hold — refuse mid-turn sends. This is the chokepoint every
  // renderer path (composer send, Steer chip, queue auto-flush) funnels
  // through.
  if (session.status === 'running' && hasActiveDelegationForParent(sessionId)) {
    broadcast(mainWindow, {
      type: 'runner.error',
      payload: {
        message: 'Steering is locked while a delegated agent is working. Stop the session or wait for the delegate to finish.',
        sessionId,
      },
    });
    return false;
  }

  const outgoingPrompt = prompt.trim();
  const outgoingAttachments = (attachments ?? []).filter((attachment) => !!attachment?.path);
  let effectiveRunnerPrompt = withDirectoryReferences((effectivePrompt ?? outgoingPrompt).trim(), payload.directoryReferences);

  if (!payload.directoryReferences?.length && await maybeHandleLocalSlashCommand(mainWindow, session, outgoingPrompt, outgoingAttachments)) {
    return true;
  }
  // The style the design composer showed when this was sent (a queued message brings its own): this turn runs with it,
  // and the message records it. Settled only here, once the message is going to the agent: one refused above
  // (steering locked) or answered locally must leave the running turn's style alone.
  const designStyle = beginDesignTurn(sessionId, sanitizeDesignStyleRef(payload.designStyle));

  const sanitizedHistoryResult =
    session.provider === 'claude'
      ? sanitizeStoredClaudeHistory(sessionId, sessions.getSessionHistory(sessionId))
      : { messages: sessions.getSessionHistory(sessionId), hadInvalidThinking: false };
  const historyBeforeContinue = sanitizedHistoryResult.messages;

  // Codex two-phase stop hold (P0-6): a send landing inside the stopping
  // window waits for the stop to settle (≤10s + safety margin), then runs as
  // a fresh turn/start — never a steer into the turn being killed. The
  // runner entry is snapshotted AFTER the hold: settle retires the stopped
  // entry, so the flow below naturally falls into the fresh-spawn path (the
  // handle-identity re-check downstream stays as backstop).
  {
    const stoppingEntry = stoppingCodexSessions.get(sessionId);
    if (stoppingEntry && isTwoPhaseStopProvider(provider || session.provider)) {
      await stoppingEntry.settlePromise.catch(() => undefined);
    }
  }

  // Apply new shared roots on the next idle turn without interrupting live work.
  if (staleProjectSourceSessions.has(sessionId) && sessions.getSession(sessionId)?.status !== 'running') {
    retireSessionRunner(sessionId);
    staleProjectSourceSessions.delete(sessionId);
  }
  const existingEntry = runnerHandles.get(sessionId);
  const previousProvider = session.provider || 'claude';
  const nextProvider = provider || previousProvider;
  const sessionAgentId = session.agent_id || null;
  const { nextModel, nextCodexReasoningEffort, nextCodexFastMode } = resolveContinueModel(nextProvider, payload, session);
  const previousBetas = parseStoredBetas(session.betas);
  const nextBetas = nextProvider === 'claude'
    ? normalizeBetas(betas ?? previousBetas)
    : undefined;
  const previousModel = normalizeProviderModel(previousProvider, session.model ?? undefined);
  const providerChanged = nextProvider !== previousProvider;
  // Claude compares alias-aware: init records the concrete model id the CLI
  // resolved a family alias to, while the composer keeps sending the alias —
  // a raw string comparison read that as a model change on EVERY follow-up,
  // aborting the warm runner (cold respawn + an "Operation aborted" error
  // toast from the torn-down stream) each message.
  const modelChanged =
    nextProvider === 'claude'
      ? !isSameClaudeModelSelection(nextModel, previousModel)
      : nextModel !== previousModel;
  const betasChanged = JSON.stringify(nextBetas || []) !== JSON.stringify(previousBetas || []);
  const previousClaudeAccessMode = normalizeClaudeAccessMode(session.claude_access_mode);
  const nextClaudeAccessMode =
    nextProvider === 'claude'
      ? normalizeClaudeAccessMode(claudeAccessMode || previousClaudeAccessMode)
      : undefined;
  const previousClaudeExecutionMode = normalizeClaudeExecutionMode(
    session.claude_execution_mode,
    previousClaudeAccessMode
  );
  const nextClaudeExecutionMode =
    nextProvider === 'claude'
      ? normalizeClaudeExecutionMode(claudeExecutionMode || previousClaudeExecutionMode, nextClaudeAccessMode)
      : undefined;
  const previousClaudeReasoningEffort = normalizeClaudeReasoningEffort(session.claude_reasoning_effort);
  const nextClaudeReasoningEffort =
    nextProvider === 'claude'
      ? normalizeClaudeReasoningEffort(claudeReasoningEffort || previousClaudeReasoningEffort)
      : undefined;
  const previousCodexPermissionMode = normalizeCodexPermissionMode(session.codex_permission_mode);
  const previousCodexExecutionMode = normalizeCodexExecutionMode(session.codex_execution_mode);
  const nextCodexExecutionMode = nextProvider === 'codex'
    ? normalizeCodexExecutionMode(codexExecutionMode || previousCodexExecutionMode)
    : undefined;
  const nextCodexPermissionMode = nextProvider === 'codex'
    ? normalizeCodexPermissionMode(codexPermissionMode || previousCodexPermissionMode)
    : undefined;
  const previousCodexReasoningEffort = normalizeCodexReasoningEffort(session.codex_reasoning_effort);
  const previousCodexFastMode = normalizeCodexFastMode(session.codex_fast_mode);
  const planImplementationPrompt =
    nextProvider === 'codex' && nextCodexExecutionMode === 'execute'
      ? maybeBuildPlanImplementationPrompt(effectiveRunnerPrompt, findLatestProposedPlan(historyBeforeContinue))
      : null;
  if (planImplementationPrompt) {
    effectiveRunnerPrompt = planImplementationPrompt;
  }
  // First prompt of a provider-handoff session: inject the handoff brief so
  // the new agent knows where the work stands and how to read the rest.
  const handoffContextText =
    session.handoff_pending === 1 && !isHumanDrivenOnlyProvider(nextProvider)
      ? buildHandoffBrief({
          history: historyBeforeContinue,
          title: session.title,
          sourceProvider: session.handoff_source_provider || previousProvider,
          referenceSessionId: supportsSessionReferences(nextProvider)
            ? resolveHandoffReferenceSessionId(session)
            : null,
          goal: readHandoffGoal(session),
          workspace: await readHandoffWorkspace(session.cwd),
        })
      : null;
  if (handoffContextText) {
    effectiveRunnerPrompt = `<handoff_context>\n${handoffContextText}\n</handoff_context>\n\n<latest_user_message>\n${effectiveRunnerPrompt}\n</latest_user_message>`;
  }
  if (session.handoff_pending === 1) {
    sessions.clearSessionHandoffPending(sessionId);
  }
  const usesEmbeddedDesign = nextProvider === 'antigravity' || isHumanDrivenOnlyProvider(nextProvider);
  // Goal commands reach the agent verbatim: Claude's, and Kimi's `/goal --`
  // start prompt (context appended would become part of the objective).
  // An agent only a person may drive gets the message as typed: no notes or
  // effectivePrompt instructions of Aegis's; factual UI selection/canvas state
  // travels only as ACP embeddedResources. Antigravity also receives design
  // canvas and design comment state via ACP embeddedResources.
  const continueBasePrompt = usesEmbeddedDesign && design?.kind === 'design-comment'
    ? outgoingPrompt
    : effectiveRunnerPrompt;
  const runnerPrompt = isHumanDrivenOnlyProvider(nextProvider) ? outgoingPrompt
    : (nextProvider === 'claude' || nextProvider === 'kimi') && parseGoalInput(prompt, false).isGoal ? withDirectoryReferences(prompt.trim(), payload.directoryReferences) : augmentPromptForLiveWidgetProtocol(
    await buildRunnerPromptWithMemory(nextProvider, continueBasePrompt + referenceContext + (usesEmbeddedDesign ? '' : designContextText(sessionId, designSelection)) + pageContextText(sessionId) + sessions.buildProjectSourcesContext(session.project_cwd || session.cwd, session.cwd, session.env_mode === 'worktree' && Boolean(session.worktree_path)) + (session.session_role === 'main' ? mainBotTurnContext(sessionId, { includeRole: nextProvider !== 'bubble' && nextProvider !== 'claude' && nextProvider !== 'codex' }) : takeChatFolderInstructions(sessionId, session.cwd, session.is_chat === 1) + botTurnContext(sessionId)), session.cwd || undefined),
    historyBeforeContinue
  );
  const previousOpenCodePermissionMode = normalizeOpenCodePermissionMode(session.opencode_permission_mode);
  const nextOpenCodePermissionMode = nextProvider === 'opencode'
    ? normalizeOpenCodePermissionMode(opencodePermissionMode || previousOpenCodePermissionMode)
    : undefined;
  const nextKimiPermissionMode = nextProvider === 'kimi'
    ? normalizeKimiPermissionMode(kimiPermissionMode)
    : undefined;
  const nextQoderPermissionMode = nextProvider === 'qoder'
    ? normalizeQoderPermissionMode(qoderPermissionMode)
    : undefined;
  // A message that names no mode (the main bot's, one from another device)
  // keeps the session's own, also once the runner that held it is gone.
  const { permissionMode: nextBubblePermissionMode, planExitMode: nextBubblePlanExitMode } = nextProvider === 'bubble'
    ? sessions.bubbleModesForTurn({ permissionMode: bubblePermissionMode, planExitMode: bubblePlanExitMode }, session)
    : { permissionMode: undefined, planExitMode: undefined };
  // Said against what the session has, before this message is written to it.
  // Into a running turn, a mode that differs from the session's is a choice
  // for what comes next: the adapter keeps that turn from undoing it.
  const nextBubbleNamesAnotherMode = (nextProvider === 'bubble'
    && sessions.namesAnotherBubbleMode({ permissionMode: bubblePermissionMode, planExitMode: bubblePlanExitMode }, session))
    || undefined;
  const nextBubbleThinkingLevel = nextProvider === 'bubble'
    ? normalizeBubbleThinkingLevel(bubbleThinkingLevel)
    : undefined;
  const nextKimiThinking = nextProvider === 'kimi'
    ? normalizeKimiThinking(kimiThinking)
    : undefined;
  const nextGrokPermissionMode = nextProvider === 'grok'
    ? normalizeGrokPermissionMode(grokPermissionMode || kimiPermissionMode)
    : undefined;
  const nextGrokReasoningEffort = nextProvider === 'grok'
    ? normalizeGrokReasoningEffort(grokReasoningEffort)
    : undefined;
  const nextDeepseekPermissionMode = nextProvider === 'deepseek'
    ? normalizeDeepseekPermissionMode(deepseekPermissionMode)
    : undefined;
  const nextDeepseekReasoningEffort = nextProvider === 'deepseek'
    ? normalizeDeepseekReasoningEffort(deepseekReasoningEffort)
    : undefined;
  const nextDevinPermissionMode = nextProvider === 'devin'
    ? normalizeDevinPermissionMode(devinPermissionMode)
    : undefined;
  const nextDevinThoughtLevel = nextProvider === 'devin'
    ? normalizeDevinThoughtLevel(devinThoughtLevel)
    : undefined;
  const nextMimoPermissionMode = nextProvider === 'mimo'
    ? normalizeMimoPermissionMode(mimoPermissionMode)
    : undefined;
  const nextMimoReasoningEffort = nextProvider === 'mimo'
    ? normalizeMimoReasoningEffort(mimoReasoningEffort)
    : undefined;
  const nextMinimaxPermissionMode = nextProvider === 'minimax'
    ? normalizeMinimaxPermissionMode(minimaxPermissionMode)
    : undefined;
  const nextMinimaxThinkingEffort = nextProvider === 'minimax'
    ? normalizeMinimaxThinkingEffort(minimaxThinkingEffort)
    : undefined;
  const nextAntigravityPermissionMode = nextProvider === 'antigravity'
    ? normalizeAntigravityPermissionMode(antigravityPermissionMode)
    : undefined;
  const nextAntigravityThoughtLevel = nextProvider === 'antigravity'
    ? normalizeAntigravityThoughtLevel(antigravityThoughtLevel)
    : undefined;
  const nextTeamMode = teamMode !== undefined
    ? normalizeSessionTeamMode(teamMode)
    : normalizeSessionTeamMode(session.team_mode);
  const nextTeamId =
    nextTeamMode === 'team' || nextTeamMode === 'manual'
      ? teamId?.trim() || session.team_id || null
      : null;
  const accessModeChanged =
    nextProvider === 'claude' &&
    normalizeClaudeAccessMode(runnerHandles.get(sessionId)?.claudeAccessMode || previousClaudeAccessMode) !==
      nextClaudeAccessMode;
  const executionModeChanged =
    nextProvider === 'claude' &&
    normalizeClaudeExecutionMode(
      runnerHandles.get(sessionId)?.claudeExecutionMode || previousClaudeExecutionMode,
      runnerHandles.get(sessionId)?.claudeAccessMode || previousClaudeAccessMode
    ) !== nextClaudeExecutionMode;
  const claudeReasoningEffortChanged =
    nextProvider === 'claude' &&
    normalizeClaudeReasoningEffort(
      runnerHandles.get(sessionId)?.claudeReasoningEffort || previousClaudeReasoningEffort
    ) !== nextClaudeReasoningEffort;
  const codexPermissionModeChanged =
    nextProvider === 'codex' &&
    normalizeCodexPermissionMode(runnerHandles.get(sessionId)?.codexPermissionMode || previousCodexPermissionMode) !== nextCodexPermissionMode;
  const codexExecutionModeChanged =
    nextProvider === 'codex' &&
    normalizeCodexExecutionMode(runnerHandles.get(sessionId)?.codexExecutionMode || previousCodexExecutionMode) !== nextCodexExecutionMode;
  // Whether a Computer use read asks Aegis is fixed when the Codex process
  // starts, and who answers is decided per turn (Aegis, or Codex's own
  // reviewer in Auto outside Plan). Compared with what the process was
  // started with, not with the modes last sent: a steer into a running turn
  // changes those without changing the process.
  const codexComputerUseProcessStale =
    nextProvider === 'codex' &&
    !codexProcessFitsComputerUse(
      runnerHandles.get(sessionId)?.codexComputerUseReadsAsk,
      nextCodexPermissionMode,
      nextCodexExecutionMode
    );
  const codexReasoningEffortChanged =
    nextProvider === 'codex' &&
    normalizeCodexReasoningEffort(
      runnerHandles.get(sessionId)?.codexReasoningEffort || previousCodexReasoningEffort
    ) !== nextCodexReasoningEffort;
  const codexFastModeChanged =
    nextProvider === 'codex' &&
    normalizeCodexFastMode(runnerHandles.get(sessionId)?.codexFastMode ?? previousCodexFastMode) !==
      nextCodexFastMode;
  const grokReasoningEffortChanged =
    nextProvider === 'grok' &&
    normalizeGrokReasoningEffort(runnerHandles.get(sessionId)?.grokReasoningEffort) !==
      nextGrokReasoningEffort;
  // DeepSeek pins sandbox mode via env at server spawn; a mode change (when
  // explicitly sent) needs a respawn, not a warm send.
  const deepseekPermissionModeChanged =
    nextProvider === 'deepseek' &&
    nextDeepseekPermissionMode !== undefined &&
    runnerHandles.get(sessionId)?.deepseekPermissionMode !== nextDeepseekPermissionMode;
  const deepseekReasoningEffortChanged =
    nextProvider === 'deepseek' &&
    nextDeepseekReasoningEffort !== undefined &&
    runnerHandles.get(sessionId)?.deepseekReasoningEffort !== nextDeepseekReasoningEffort;
  const opencodePermissionModeChanged =
    nextProvider === 'opencode' &&
    normalizeOpenCodePermissionMode(
      runnerHandles.get(sessionId)?.opencodePermissionMode || previousOpenCodePermissionMode
    ) !== nextOpenCodePermissionMode;
  // Qoder takes its permission mode at spawn only (sendTurn ignores it), so
  // a changed pick needs a fresh runner, resumed on the same Qoder session.
  // Qoder cannot be steered mid-turn, so a send never meets a running one.
  const qoderPermissionModeChanged =
    nextProvider === 'qoder' &&
    nextQoderPermissionMode !== undefined &&
    normalizeQoderPermissionMode(runnerHandles.get(sessionId)?.qoderPermissionMode) !== nextQoderPermissionMode;
  // Every live runner is bound to the cwd it spawned with. If the session's
  // workspace moved since (handoff, worktree move, external mutation), the
  // handle must never be reused — for any provider — or the next turn would
  // execute against the old checkout.
  const runnerCwdChanged =
    existingEntry !== undefined && (existingEntry.cwd ?? null) !== effectiveRunnerCwd(session);
  // A send into a live Claude turn steers it (see claude-steer.ts). The plan
  // is read from the LIVE entry and acted on by the reuse branch below with
  // no await in between — nothing the runner emits can change its lifecycle
  // (doom, background wake, drain) between this decision and the dispatch.
  // An entry retired or replaced during the awaits above gets no plan and
  // falls through to a fresh spawn.
  const claudePlan =
    nextProvider === 'claude' &&
    existingEntry?.provider === 'claude' &&
    runnerHandles.get(sessionId) === existingEntry
      ? planClaudeSend(existingEntry, {
          configDrift:
            modelChanged ||
            betasChanged ||
            accessModeChanged ||
            executionModeChanged ||
            claudeReasoningEffortChanged,
          hadInvalidThinking: sanitizedHistoryResult.hadInvalidThinking,
          model: nextModel,
        })
      : null;
  // The send joins the live turn instead of starting one (the reuse branch
  // below keeps the runner): its echo must not reset that turn's streaming
  // text, thinking or retry state.
  const claudeSteer =
    claudePlan !== null &&
    claudePlan.midTurn &&
    !claudePlan.respawn &&
    !providerChanged &&
    !runnerCwdChanged;
  // A send into a busy runner (a live turn, or a stopped one still draining)
  // waits in the CLI's queue: it is stored where the CLI actually takes it
  // (storeStartedClaudePrompt), or never, if Stop withdraws it first. Only
  // for runners that report prompt lifecycle frames; the rest store at send.
  const claudeDeferred =
    claudePlan !== null &&
    !claudePlan.respawn &&
    !providerChanged &&
    !runnerCwdChanged &&
    (existingEntry?.inFlightTurns ?? 0) > 0 &&
    existingEntry?.handle.tracksPromptIdentity?.() === true;
  // 运行时状态检查已移动到会话状态广播之后，以便前端立即显示 spinning 效果

  if (isDev()) {
    console.log('[Session Continue]', {
      sessionId,
      payloadProvider: provider,
      previousProvider,
      nextProvider,
      nextModel,
      previousModel,
      nextBetas,
      providerChanged,
      modelChanged,
      betasChanged,
      accessModeChanged,
      executionModeChanged,
      claudeReasoningEffortChanged,
      runnerCwdChanged,
      entryDoomed: existingEntry?.doomed === true,
      entryAutoApprove: existingEntry?.autoApprove === true,
      codexExecutionModeChanged,
      codexPermissionModeChanged,
      codexReasoningEffortChanged,
      codexFastModeChanged,
      kimiPermissionMode: nextKimiPermissionMode,
      opencodePermissionModeChanged,
      hasExistingRunner: !!existingEntry,
    });
  }

  if (internal?.questionThreadId) {
    const current = sessions.getSession(sessionId);
    const adapter = getProviderService().getAdapter('codex');
    if (nextProvider !== 'codex' || current?.provider !== 'codex' ||
        current.codex_session_id !== internal.questionThreadId || current.status === 'running' ||
        stoppingCodexSessions.has(sessionId) || stoppedDispatches.has(sessionId) ||
        (adapter instanceof CodexAdapter && adapter.hasActiveGoalTurn(sessionId))) return false;
  }

  if (providerChanged) {
    sessions.updateSessionProvider(sessionId, nextProvider);
  }
  sessions.updateSessionModel(sessionId, nextModel || null);
  sessions.updateSessionBetas(sessionId, nextBetas || null);
  if (nextProvider === 'claude') {
    sessions.updateSessionClaudeAccessMode(sessionId, nextClaudeAccessMode || 'default');
    sessions.updateSessionClaudeExecutionMode(sessionId, nextClaudeExecutionMode || 'execute');
    sessions.updateSessionClaudeReasoningEffort(sessionId, nextClaudeReasoningEffort || 'high');
  }
  if (nextProvider === 'codex') {
    sessions.updateSessionCodexExecutionMode(sessionId, nextCodexExecutionMode || 'execute');
    sessions.updateSessionCodexPermissionMode(sessionId, nextCodexPermissionMode || 'defaultPermissions');
    sessions.updateSessionCodexReasoningEffort(sessionId, nextCodexReasoningEffort || null);
    sessions.updateSessionCodexFastMode(sessionId, nextCodexFastMode === true);
  }
  if (nextProvider === 'opencode') {
    sessions.updateSessionOpenCodePermissionMode(
      sessionId,
      nextOpenCodePermissionMode || 'defaultPermissions'
    );
  }
  sessions.rememberSessionPermissionMode(sessionId, nextProvider, {
    bubble: nextBubblePermissionMode,
    bubblePlanExit: nextBubblePlanExitMode,
    devin: nextDevinPermissionMode,
    mimo: nextMimoPermissionMode,
    minimax: nextMinimaxPermissionMode,
    antigravity: nextAntigravityPermissionMode,
  });
  if (teamMode !== undefined || teamId !== undefined) {
    sessions.updateSessionTeam(sessionId, nextTeamMode, nextTeamId);
  }

  // Antigravity can be at work by itself when the message is sent (a
  // background command just ended). That work ends here, before the prompt is
  // stored and shown: its words go above the prompt, and its result cannot
  // arrive while the checks below are awaited and mark this turn finished.
  if (session.provider === 'antigravity' && nextProvider === 'antigravity') {
    getProviderService().yieldToPrompt(sessionId);
  }
  // From here the message is shown, and a Stop is a Stop of this message. One
  // pressed earlier stopped the turn before it.
  stoppedDispatches.delete(sessionId);

  // 更新状态
  const isSilentHandoff = Boolean(internal?.silentHandoff && session.session_role === 'main');
  sessions.updateSessionStatus(sessionId, 'running');
  const hideGoalPrompt = internal?.hideGoalPrompt && nextProvider === 'claude' && parseGoalInput(prompt, false).isGoal;
  // Question replies are echoed by their IPC handler after Codex accepts
  // them. A rejected start must not leave a phantom reply in the transcript.
  const echoPrompt = !hideGoalPrompt && !isSilentHandoff && !internal?.questionThreadId;
  if (echoPrompt) sessions.updateLastPrompt(sessionId, outgoingPrompt);
  // Claude: a deferred prompt's id on the SDK wire (its uuid, echoed by the
  // runner): how the CLI's lifecycle frames and the turn ledger name it.
  const nextClaudePromptId = claudeDeferred ? uuidv4() : undefined;

  // 广播状态
  if (!isSilentHandoff) {
    broadcast(mainWindow, {
      type: 'session.status',
      payload: {
        sessionId,
        status: 'running',
        scope: normalizeSessionScope(session.conversation_scope),
        agentId: session.agent_id || null,
        cwd: session.cwd || undefined,
        projectCwd: session.project_cwd || session.cwd || null,
        ...(session.is_chat === 1 ? { isChat: true } : {}),
        envMode: session.env_mode === 'worktree' ? 'worktree' : 'local',
        worktreePath: session.worktree_path || null,
        associatedWorktreePath: session.associated_worktree_path || null,
        associatedWorktreeBranch: session.associated_worktree_branch || null,
        associatedWorktreeRef: session.associated_worktree_ref || null,
        provider: nextProvider,
        model: nextModel ?? '',
        betas: nextBetas,
        claudeAccessMode: nextProvider === 'claude' ? nextClaudeAccessMode : undefined,
        claudeExecutionMode: nextProvider === 'claude' ? nextClaudeExecutionMode : undefined,
        claudeReasoningEffort: nextProvider === 'claude' ? nextClaudeReasoningEffort : undefined,
        codexExecutionMode: nextProvider === 'codex' ? (nextCodexExecutionMode || 'execute') : undefined,
        codexPermissionMode: nextProvider === 'codex' ? (nextCodexPermissionMode || 'defaultPermissions') : undefined,
        codexReasoningEffort: nextProvider === 'codex' ? nextCodexReasoningEffort : undefined,
        codexFastMode: nextProvider === 'codex' ? nextCodexFastMode : undefined,
        kimiPermissionMode: nextKimiPermissionMode,
        opencodePermissionMode:
          nextProvider === 'opencode' ? (nextOpenCodePermissionMode || 'defaultPermissions') : undefined,
        hiddenFromThreads: session.hidden_from_threads === 1,
        teamMode: nextTeamMode,
        teamId: nextTeamId,
      },
    });

    clearTurnReport(mainWindow, sessionId);
  }

  // 广播用户 prompt（在运行时检查之前，让用户消息立即显示）
  let persistedUserPrompt: Extract<StreamMessage, { type: 'user_prompt' }> | undefined;
  if (echoPrompt) {
    const createdAt = Date.now();
    // Ordinary replies can quote a report from context without any lookup.
    // Only a trusted delivery or a bound tool result can add picture references.
    const delivery = workflowPrompt
      ? {
          workflowPrompt,
          ...(payload.reportPictures !== undefined ? { reportPictures: payload.reportPictures } : {}),
          ...(session.session_role === 'main' && workflowPrompt === 'follow-up' && internal?.reportTasks?.length
            ? { reportTasks: internal.reportTasks } : {}),
        }
      : session.session_role === 'main' && !claudeSteer && sessions.mainBotHasRemoteContext(sessionId, createdAt)
        ? { reportPictures: [] } : {};
    broadcast(mainWindow, {
      type: 'stream.user_prompt',
      payload: {
        sessionId,
        prompt: outgoingPrompt,
        attachments: outgoingAttachments,
        directoryReferences: payload.directoryReferences,
        createdAt,
        ...delivery,
        ...(design ? { design } : {}),
        ...(designSelection ? { designSelection } : {}),
        ...(designStyle ? { designStyle } : {}),
        ...(reviewComments ? { reviewComments } : {}),
        ...(claudeSteer ? { steer: true } : {}),
        ...(nextClaudePromptId ? { promptId: nextClaudePromptId, deferred: true } : {}),
      },
    });

    // 保存 user_prompt
    persistedUserPrompt = {
      type: 'user_prompt',
      prompt: outgoingPrompt,
      attachments: outgoingAttachments,
      directoryReferences: payload.directoryReferences,
      createdAt,
      ...delivery,
      ...(design ? { design } : {}),
      ...(designSelection ? { designSelection } : {}),
      ...(designStyle ? { designStyle } : {}),
      ...(reviewComments ? { reviewComments } : {}),
      ...(claudeSteer ? { steer: true } : {}),
      ...(nextClaudePromptId ? { promptId: nextClaudePromptId } : {}),
    };
    if (nextClaudePromptId) {
      const draftDesign = sanitizeDesignPromptRef(payload.design);
      deferredClaudePrompts.set(nextClaudePromptId, {
        sessionId,
        message: persistedUserPrompt,
        draft: {
          promptId: nextClaudePromptId,
          prompt: outgoingPrompt,
          effectivePrompt: (effectivePrompt ?? outgoingPrompt).trim(),
          attachments: outgoingAttachments,
          directoryReferences: payload.directoryReferences,
          sentAt: createdAt,
          ...(draftDesign ? { design: draftDesign } : {}),
          ...(designSelection ? { designSelection } : {}),
          ...(designStyle ? { designStyle } : {}),
          ...(reviewComments ? { reviewComments } : {}),
        },
      });
    } else {
      sessions.addMessage(
        sessionId,
        persistedUserPrompt,
        nextProvider === 'claude' ? { sortKey: claudeSortKey(sessionId, createdAt) } : undefined
      );
    }
    // The thread is now in progress from the design's current version.
    if (design) markDesignCommentSent(sessionId, design, createdAt);
  }
  const nextEmbeddedResources = usesEmbeddedDesign
    ? buildHumanDrivenEmbeddedResources(sessionId, { selection: designSelection, comment: design, reviewComments })
    : undefined;
  // A hidden /goal prompt has no row, but the ledger still names it.
  if (nextClaudePromptId && hideGoalPrompt) deferredClaudePrompts.set(nextClaudePromptId, { sessionId });

  // 检查运行时状态（在会话状态已设为 running 之后，以便前端立即显示 spinning 效果）
  // Claude's check guards spawning only (below the reuse branch): a live
  // runner already proves its runtime, and the warm path must not await
  // between planning and dispatch (see claudePlan).
  const notifyRuntimeNotReady = (message: string) => {
    failSendNotReady(mainWindow, session, isSilentHandoff);
    if (!isSilentHandoff) {
      broadcast(mainWindow, {
        type: 'runner.error',
        payload: { message, sessionId },
      });
    }
  };
  if (nextProvider === 'opencode') {
    const runtimeStatus = await getOpencodeRuntimeStatus();
    if (!runtimeStatus.ready && !stoppedDispatches.has(sessionId)) {
      notifyRuntimeNotReady('OpenCode SDK is not ready. Check Settings > Providers.');
      return false;
    }
  } else if (nextProvider === 'kimi') {
    const runtimeStatus = await getKimiRuntimeStatus();
    if (!runtimeStatus.ready && !stoppedDispatches.has(sessionId)) {
      notifyRuntimeNotReady(formatKimiRuntimeBlockingMessage(runtimeStatus));
      return false;
    }
  } else if (nextProvider === 'grok') {
    const runtimeStatus = await getGrokRuntimeStatus();
    if (!runtimeStatus.ready && !stoppedDispatches.has(sessionId)) {
      notifyRuntimeNotReady(formatGrokRuntimeBlockingMessage(runtimeStatus));
      return false;
    }
  } else if (nextProvider === 'deepseek') {
    const runtimeStatus = getDeepseekRuntimeStatus();
    if (!runtimeStatus.ready && !stoppedDispatches.has(sessionId)) {
      notifyRuntimeNotReady(formatDeepseekRuntimeBlockingMessage(runtimeStatus));
      return false;
    }
  } else if (nextProvider === 'devin') {
    const runtimeStatus = await getDevinRuntimeStatus();
    if (!runtimeStatus.ready && !stoppedDispatches.has(sessionId)) {
      notifyRuntimeNotReady(formatDevinRuntimeBlockingMessage(runtimeStatus));
      return false;
    }
  } else if (nextProvider === 'mimo') {
    const runtimeStatus = await getMimoRuntimeStatus();
    if (!runtimeStatus.ready && !stoppedDispatches.has(sessionId)) {
      notifyRuntimeNotReady(formatMimoRuntimeBlockingMessage(runtimeStatus));
      return false;
    }
  } else if (nextProvider === 'minimax') {
    const runtimeStatus = await getMinimaxRuntimeStatus();
    if (!runtimeStatus.ready && !stoppedDispatches.has(sessionId)) {
      notifyRuntimeNotReady(formatMinimaxRuntimeBlockingMessage(runtimeStatus));
      return false;
    }
  } else if (nextProvider === 'antigravity') {
    const runtimeStatus = await getAntigravityRuntimeStatus();
    if (!runtimeStatus.ready && !stoppedDispatches.has(sessionId)) {
      // The prompt announced above is not coming. If agy is at work by
      // itself, that turn goes on and the task with it: its result will set
      // the status, and writing `error` here would leave the row and the
      // window telling different things. Otherwise the task failed, and the
      // window is told so; the error alone leaves it showing as running.
      if (!getProviderService().promptWithdrawn(sessionId)) {
        failSendNotReady(mainWindow, session, isSilentHandoff);
      }
      if (!isSilentHandoff) {
        broadcast(mainWindow, {
          type: 'runner.error',
          payload: {
            message: formatAntigravityRuntimeBlockingMessage(runtimeStatus),
            sessionId,
          },
        });
      }
      return false;
    }
  }

  // Stop was pressed while the check above was awaited. It ended the task's
  // run and set its status; the message stays shown and is not sent. A check
  // that failed meanwhile does not turn the Stop's `idle` into `error`.
  if (stoppedDispatches.has(sessionId)) return false;

  // Codex takes effort and Fast mode (serviceTier) on each turn/start.
  // Changing either keeps the process and its thread. A turn/steer only
  // adds input to the live turn; new settings apply on the next turn/start.
  // Defer even process-bound changes while steering so we don't kill it.
  const codexMidTurn = nextProvider === 'codex' && session.status === 'running';
  // Same rule for kimi SERVER-runtime threads: the runtime takes `model` per
  // prompt, so a steered/queued send carries the new model natively — an
  // abort here would kill the streaming turn. Scoped to server provenance:
  // a legacy thread has not been adopted onto the server yet, so config drift
  // there keeps the abort-and-respawn behavior. Id-less rows wait for the
  // probe (matching the serializer's steer gate).
  const kimiMidTurn =
    nextProvider === 'kimi' &&
    session.status === 'running' &&
    (session.kimi_session_id
      ? session.kimi_session_id.startsWith('server:')
      : isKimiServerRuntimeConfirmed());
  // DeepSeek steers mid-turn through the runtime's inbox (client.prompt);
  // config drift while streaming must not abort the live runtime either.
  const deepseekMidTurn = nextProvider === 'deepseek' && session.status === 'running';
  // Bubble steers too (sdk.steer): the message reaches the running turn at
  // its next model call. A model picked meanwhile must not abort that turn;
  // it runs on with what it started with, and the next turn takes the new
  // model from its own send. (Mode and thinking level never abort a Bubble
  // runner: each turn is started with the ones its send carries.)
  const bubbleMidTurn = nextProvider === 'bubble' && session.status === 'running';
  // A kimi runner whose adapter session was released while idle (daemon
  // exit, session_gone) is a zombie: reusing its handle throws "No Kimi
  // session found" at send time with a toast and a dropped message. Respawn
  // instead — the fresh start resumes via the stored kimi_session_id.
  const kimiSessionReleased =
    nextProvider === 'kimi' &&
    Boolean(existingEntry) &&
    // Not while 'running': a rapidly-followed-up send can land before the
    // starting runner has registered its adapter session — that is a
    // mid-start window, not a zombie. (Mid-turn daemon death retires the
    // entry via onError, so the zombie shape is always non-running.)
    session.status !== 'running' &&
    !(getProviderService().getAdapter('kimi')?.hasSession(sessionId) ?? false);

  if (existingEntry && !providerChanged && existingEntry.provider === nextProvider) {
    if (
      runnerCwdChanged ||
      kimiSessionReleased ||
      (((nextProvider === 'codex' && !codexMidTurn) || nextProvider === 'opencode' || (nextProvider === 'kimi' && !kimiMidTurn) || nextProvider === 'grok' || nextProvider === 'pi' || (nextProvider === 'bubble' && !bubbleMidTurn) || (nextProvider === 'deepseek' && !deepseekMidTurn)) && modelChanged) ||
      (nextProvider === 'codex' && !codexMidTurn && codexPermissionModeChanged) ||
      (nextProvider === 'codex' && !codexMidTurn && codexComputerUseProcessStale) ||
      (nextProvider === 'grok' && grokReasoningEffortChanged) ||
      (!deepseekMidTurn && deepseekPermissionModeChanged) ||
      (!deepseekMidTurn && deepseekReasoningEffortChanged) ||
      (nextProvider === 'opencode' && opencodePermissionModeChanged) ||
      qoderPermissionModeChanged ||
      // Never reuse a doomed runner, an auto-approving automation runner for
      // a human turn, or one whose config drifted — except that a steer
      // defers drift to the drain instead of killing the live turn.
      claudePlan?.respawn === true
    ) {
      clearStopFallbackTimer(existingEntry);
      existingEntry.handle.abort();
      runnerHandles.delete(sessionId);
    } else if (runnerHandles.get(sessionId)?.handle !== existingEntry.handle) {
      // A reaper tick or config flush retired the entry while the awaits
      // above ran — fall through to a fresh spawn.
    } else {
      // A steer joins the run already going: its replies keep that run's id,
      // or the transcript would split the one turn at the steer.
      existingEntry.silentHandoff = isSilentHandoff;
      if (!(claudeSteer && existingEntry.activeAgentRunId && existingEntry.activeAgentId === sessionAgentId)) {
        existingEntry.activeAgentId = sessionAgentId;
        existingEntry.activeAgentRunId = createAgentRunId(sessionAgentId, 'continue');
      }
      if (nextProvider === 'claude') {
        // Only a dispatch into an IDLE runner opens a latency window. A turn
        // queued while a previous one is still streaming can't be timed with
        // a session-keyed window — the earlier turn's ongoing deltas would
        // satisfy its first-output instantly. The metric targets the
        // idle→busy startup latency (cold / warm-reuse / prewarm-hit), which
        // is exactly the idle-dispatch case.
        const wasIdle = (existingEntry.inFlightTurns ?? 0) === 0;
        // A steer carrying new composer config runs on the live runner's
        // config; the drained result retires it so the next turn respawns.
        if (claudePlan?.markStaleConfig) existingEntry.staleConfig = true;
        // Count the dispatched turn BEFORE send so the reaper can never see
        // this entry as idle between dispatch and the first stream message.
        existingEntry.inFlightTurns = (existingEntry.inFlightTurns ?? 0) + 1;
        (existingEntry.pendingTurnPrompts ??= []).push({ prompt: runnerPrompt, promptId: nextClaudePromptId });
        if (wasIdle) {
          markClaudePromptDispatched(
            sessionId,
            existingEntry.prewarmed ? 'prewarm-hit' : 'warm-reuse',
            false
          );
        }
        existingEntry.prewarmed = false;
      }
      // Unconditional full envelope — per-provider assembly here is how
      // grok's permission-mode switch got silently dropped. Non-active
      // providers' fields are undefined by construction of the next* locals.
      const nextCodexQuestionThreadId = internal?.questionThreadId;
      const sendOptions = buildWarmSendOptions({
        codexQuestionThreadId: nextCodexQuestionThreadId,
        codexExecutionMode: nextCodexExecutionMode,
        codexPermissionMode: nextCodexPermissionMode,
        codexReasoningEffort: nextCodexReasoningEffort,
        codexFastMode: nextCodexFastMode,
        kimiPermissionMode: nextKimiPermissionMode,
        kimiThinking: nextKimiThinking,
        grokPermissionMode: nextGrokPermissionMode,
        grokReasoningEffort: nextGrokReasoningEffort,
        deepseekPermissionMode: nextDeepseekPermissionMode,
        deepseekReasoningEffort: nextDeepseekReasoningEffort,
        devinPermissionMode: nextDevinPermissionMode,
        devinThoughtLevel: nextDevinThoughtLevel,
        mimoPermissionMode: nextMimoPermissionMode,
        mimoReasoningEffort: nextMimoReasoningEffort,
        minimaxPermissionMode: nextMinimaxPermissionMode,
        minimaxThinkingEffort: nextMinimaxThinkingEffort,
        antigravityPermissionMode: nextAntigravityPermissionMode,
        antigravityThoughtLevel: nextAntigravityThoughtLevel,
        embeddedResources: nextEmbeddedResources,
        opencodePermissionMode: nextOpenCodePermissionMode,
        qoderPermissionMode: nextQoderPermissionMode,
        bubblePermissionMode: nextBubblePermissionMode,
        bubbleThinkingLevel: nextBubbleThinkingLevel,
        bubblePlanExitMode: nextBubblePlanExitMode,
        bubbleNamesAnotherMode: nextBubbleNamesAnotherMode,
        claudePromptId: nextClaudePromptId,
      });
      // A steer keeps the live turn on the model it started with.
      const sendModel = claudePlan ? claudePlan.sendModel : nextModel;
      if (claudePlan) existingEntry.claudeModel = sendModel;
      const dispatched = existingEntry.handle.send(
        runnerPrompt,
        outgoingAttachments,
        sendModel,
        nextProvider === 'codex' ? codexSkills : undefined,
        nextProvider === 'codex' ? codexMentions : undefined,
        sendOptions
      );
      if (nextCodexQuestionThreadId && !(await dispatched)) return false;
      if (nextProvider === 'codex') {
        existingEntry.codexExecutionMode = nextCodexExecutionMode;
        existingEntry.codexPermissionMode = nextCodexPermissionMode;
        existingEntry.codexReasoningEffort = nextCodexReasoningEffort || undefined;
        existingEntry.codexFastMode = nextCodexFastMode;
      }
      if (nextProvider === 'kimi') {
        existingEntry.kimiPermissionMode = nextKimiPermissionMode;
        existingEntry.kimiThinking = nextKimiThinking;
      }
      if (nextProvider === 'grok') {
        existingEntry.grokPermissionMode = nextGrokPermissionMode;
        existingEntry.grokReasoningEffort = nextGrokReasoningEffort;
      }
      if (nextProvider === 'deepseek' && !deepseekMidTurn) {
        if (nextDeepseekPermissionMode !== undefined) {
          existingEntry.deepseekPermissionMode = nextDeepseekPermissionMode;
        }
        if (nextDeepseekReasoningEffort !== undefined) {
          existingEntry.deepseekReasoningEffort = nextDeepseekReasoningEffort;
        }
      }
      // Bubble starts each turn in the mode its send carries. A message that
      // joins a running turn leaves that turn's mode alone; the mode it named
      // is kept on the session and the next turn starts with it.
      if (nextProvider === 'bubble' && !bubbleMidTurn && nextBubblePermissionMode !== undefined) {
        existingEntry.bubblePermissionMode = nextBubblePermissionMode;
      }
      // Devin applies model and mode live (set_config_option / set_mode)
      // before the next prompt, so neither forces a respawn.
      if (nextProvider === 'devin' && nextDevinPermissionMode !== undefined) {
        existingEntry.devinPermissionMode = nextDevinPermissionMode;
      }
      if (nextProvider === 'devin' && nextDevinThoughtLevel !== undefined) {
        existingEntry.devinThoughtLevel = nextDevinThoughtLevel;
      }
      // MiMo too: model + variant via set_config_option, mode via set_mode.
      if (nextProvider === 'mimo' && nextMimoPermissionMode !== undefined) {
        existingEntry.mimoPermissionMode = nextMimoPermissionMode;
      }
      if (nextProvider === 'mimo' && nextMimoReasoningEffort !== undefined) {
        existingEntry.mimoReasoningEffort = nextMimoReasoningEffort;
      }
      // MiniMax Code: model, effort and permission via set_config_option, plan via set_mode.
      if (nextProvider === 'minimax' && nextMinimaxPermissionMode !== undefined) {
        existingEntry.minimaxPermissionMode = nextMinimaxPermissionMode;
      }
      if (nextProvider === 'minimax' && nextMinimaxThinkingEffort !== undefined) {
        existingEntry.minimaxThinkingEffort = nextMinimaxThinkingEffort;
      }
      // Antigravity: model and thinking level via set_config_option, mode via set_mode.
      if (nextProvider === 'antigravity' && nextAntigravityPermissionMode !== undefined) {
        existingEntry.antigravityPermissionMode = nextAntigravityPermissionMode;
      }
      if (nextProvider === 'antigravity' && nextAntigravityThoughtLevel !== undefined) {
        existingEntry.antigravityThoughtLevel = nextAntigravityThoughtLevel;
      }
      return true;
    }
  }

  if (nextProvider === 'claude') {
    const runtimeStatus = await getClaudeRuntimeStatusCached(nextModel || null);
    // Stop pressed during the check: nothing after it runs, not the rebuild
    // of the conversation below either, and a failed check stays the Stop's idle.
    if (stoppedDispatches.has(sessionId)) return false;
    if (!runtimeStatus.ready) {
      notifyRuntimeNotReady(formatClaudeRuntimeBlockingMessage(runtimeStatus));
      return false;
    }
  }

  if (existingEntry && providerChanged) {
    clearStopFallbackTimer(existingEntry);
    existingEntry.handle.abort();
    runnerHandles.delete(sessionId);
  }

  let startModel = nextModel;

  // 启动 Runner（带 resume）
  const resumeSessionId =
    providerChanged
      ? undefined
      : nextProvider === 'claude'
        ? sessions.getSession(sessionId)?.claude_session_id ?? undefined
        : nextProvider === 'codex'
          ? session.codex_session_id ?? undefined
          : nextProvider === 'opencode'
            ? session.opencode_session_id ?? undefined
            : nextProvider === 'kimi'
              ? session.kimi_session_id ?? undefined
              : nextProvider === 'grok'
                ? session.grok_session_id ?? undefined
                : nextProvider === 'pi'
                  ? session.pi_session_id ?? undefined
                  : nextProvider === 'qoder'
                    ? session.qoder_session_id ?? undefined
                    : nextProvider === 'bubble'
                      ? session.bubble_session_id ?? undefined
                      : nextProvider === 'deepseek'
                        ? session.deepseek_session_id ?? undefined
                        : nextProvider === 'devin'
                          ? session.devin_session_id ?? undefined
                          : nextProvider === 'mimo'
                            ? session.mimo_session_id ?? undefined
                            : nextProvider === 'minimax'
                              ? session.minimax_session_id ?? undefined
                              : nextProvider === 'antigravity'
                                ? session.antigravity_session_id ?? undefined
                                : undefined;
  let nextResumeSessionId = resumeSessionId;

  const bootstrapHistory = session.session_role === 'main'
    ? stripMainBotHandoffTurns(historySinceFreshContext(historyBeforeContinue))
    : historySinceFreshContext(historyBeforeContinue);
  if (
    nextProvider === 'claude' &&
    !providerChanged &&
    !nextResumeSessionId &&
    // A pending handoff carries the transcript inside the prompt itself; the
    // copied history must not also be replayed into a bootstrap session.
    !handoffContextText &&
    historyBeforeContinue.length > 0 &&
    // Nor what was said before a fresh context: leaving it behind is the point.
    bootstrapHistory.length > 0
  ) {
    try {
      const bootstrap = await bootstrapClaudeSessionFromHistory({
        history: bootstrapHistory,
        cwd: session.cwd,
        model: nextModel,
        betas: nextBetas,
        claudeReasoningEffort: nextClaudeReasoningEffort,
      });
      nextResumeSessionId = bootstrap.sessionId;
      startModel = normalizeModel(bootstrap.model || nextModel || undefined);
    } catch (error) {
      // Stopped while the conversation was rebuilt: its failure is not the task's.
      if (stoppedDispatches.has(sessionId)) return false;
      const message = error instanceof Error ? error.message : String(error);
      sessions.updateSessionStatus(sessionId, 'error');
      if (!isSilentHandoff) {
        broadcast(mainWindow, {
          type: 'session.status',
          payload: {
            sessionId,
            status: 'error',
            provider: nextProvider,
            hiddenFromThreads: session.hidden_from_threads === 1,
          },
        });
        broadcast(mainWindow, {
          type: 'runner.error',
          payload: {
            message: `Failed to rebuild Claude conversation context: ${message}`,
            sessionId,
          },
        });
      }
      return false;
    }
  }

  // The same for a Stop pressed while Claude's conversation was rebuilt.
  if (stoppedDispatches.has(sessionId)) return false;

  startRunner(
    mainWindow,
    sessions.getSession(sessionId),
    runnerPrompt,
    nextResumeSessionId,
    outgoingAttachments,
    nextProvider,
    startModel,
    nextBetas,
    nextClaudeAccessMode,
    nextClaudeExecutionMode,
    nextProvider === 'claude' ? nextClaudeReasoningEffort : undefined,
    nextProvider === 'codex' ? (nextCodexExecutionMode || 'execute') : undefined,
    nextProvider === 'codex' ? (nextCodexPermissionMode || 'defaultPermissions') : undefined,
    nextProvider === 'codex' ? nextCodexReasoningEffort : undefined,
    nextProvider === 'codex' ? nextCodexFastMode : undefined,
    nextProvider === 'opencode' ? (nextOpenCodePermissionMode || 'defaultPermissions') : undefined,
    nextProvider === 'kimi' ? nextKimiPermissionMode : undefined,
    nextProvider === 'grok' ? nextGrokPermissionMode : undefined,
    nextProvider === 'grok' ? nextGrokReasoningEffort : undefined,
    nextProvider === 'codex' ? codexSkills : undefined,
    nextProvider === 'codex' ? codexMentions : undefined,
    sessionAgentId,
    undefined,
    undefined,
    false,
    false,
    nextKimiThinking,
    nextQoderPermissionMode,
    nextBubblePermissionMode,
    nextDeepseekPermissionMode,
    nextDeepseekReasoningEffort,
    nextBubbleThinkingLevel,
    undefined,
    nextBubblePlanExitMode,
    // A fresh runner knows nothing of the mode the last one ran in: a message
    // that names none starts it in the one the session has. (A runner still
    // alive is left alone above: the agent may have changed mode itself since.)
    nextDevinPermissionMode ?? (nextProvider === 'devin' ? normalizeDevinPermissionMode(session.devin_permission_mode) : undefined),
    nextDevinThoughtLevel,
    nextMimoPermissionMode ?? (nextProvider === 'mimo' ? normalizeMimoPermissionMode(session.mimo_permission_mode) : undefined),
    nextMimoReasoningEffort,
    nextMinimaxPermissionMode ?? (nextProvider === 'minimax' ? normalizeMinimaxPermissionMode(session.minimax_permission_mode) : undefined),
    nextMinimaxThinkingEffort,
    nextClaudePromptId,
    nextAntigravityPermissionMode ?? (nextProvider === 'antigravity' ? normalizeAntigravityPermissionMode(session.antigravity_permission_mode) : undefined),
    nextAntigravityThoughtLevel,
    nextEmbeddedResources,
    isSilentHandoff,
    internal?.questionThreadId
  );
  if (internal?.questionThreadId) return (await runnerHandles.get(sessionId)?.handle.questionAccepted) === true;
  return true;
}

// 启动 Runner
function startRunner(
  mainWindow: BrowserWindow,
  session: ReturnType<typeof sessions.getSession>,
  prompt: string,
  resumeSessionId?: string,
  attachments?: Attachment[],
  providerOverride?: 'claude' | 'codex' | 'opencode' | 'kimi' | 'grok' | 'pi' | 'qoder' | 'bubble' | 'deepseek' | 'devin' | 'mimo' | 'minimax' | 'antigravity',
  modelOverride?: string,
  betasOverride?: string[],
  claudeAccessMode?: import('../shared/types').ClaudeAccessMode,
  claudeExecutionMode?: import('../shared/types').ClaudeExecutionMode,
  claudeReasoningEffort?: import('../shared/types').ClaudeReasoningEffort,
  codexExecutionMode?: import('../shared/types').CodexExecutionMode,
  codexPermissionMode?: import('../shared/types').CodexPermissionMode,
  codexReasoningEffort?: import('../shared/types').CodexReasoningEffort,
  codexFastMode?: boolean,
  opencodePermissionMode?: import('../shared/types').OpenCodePermissionMode,
  kimiPermissionMode?: import('../shared/types').KimiPermissionMode,
  grokPermissionMode?: import('../shared/types').GrokPermissionMode,
  grokReasoningEffort?: import('../shared/types').GrokReasoningEffort,
  codexSkills?: ProviderInputReference[],
  codexMentions?: ProviderInputReference[],
  activeAgentId?: string | null,
  onTurnDone?: (status: SessionStatus, message?: string) => void,
  activeAgentRunId?: string | null,
  autoApprovePermissions = false,
  // P3: spawn speculatively with an EMPTY prompt. runClaude's enqueuePrompt
  // drops empty prompts before they reach the input queue, but the SDK's
  // query() spawns the CLI and completes its initialize handshake (settings,
  // slash-command scan, MCP connections) eagerly — so the expensive boot
  // happens while the user is still typing. (The SDK's startup()/WarmQuery
  // primitive was evaluated for this: it pre-warms the same way but requires
  // splitting runClaude into a warm phase and a query phase, with canUseTool
  // and the full option set bound at warm time — the empty-prompt path gets
  // identical behavior through the existing runner plumbing.)
  prewarmRunner = false,
  kimiThinking?: import('../shared/types').KimiThinking,
  qoderPermissionMode?: import('../shared/types').QoderPermissionMode,
  bubblePermissionMode?: import('../shared/types').BubblePermissionMode,
  deepseekPermissionMode?: import('../shared/types').DeepseekPermissionMode,
  deepseekReasoningEffort?: import('../shared/types').DeepseekReasoningEffort,
  bubbleThinkingLevel?: string,
  codexGoal?: GoalAction,
  bubblePlanExitMode?: 'default' | 'bypassPermissions',
  devinPermissionMode?: import('../shared/types').DevinPermissionMode,
  devinThoughtLevel?: string,
  mimoPermissionMode?: import('../shared/types').MimoPermissionMode,
  mimoReasoningEffort?: string,
  minimaxPermissionMode?: import('../shared/types').MinimaxPermissionMode,
  minimaxThinkingEffort?: string,
  claudePromptId?: string,
  antigravityPermissionMode?: import('../shared/types').AntigravityPermissionMode,
  antigravityThoughtLevel?: string,
  embeddedResources?: import('./libs/provider/types').ProviderEmbeddedResource[],
  silentHandoff = false,
  codexQuestionThreadId?: string
): void {
  if (!session) return;

  const runnerSession =
    session.conversation_scope === 'dm' && !session.cwd
      ? { ...session, cwd: getDirectMessageRuntimeCwd() }
      : session;
  const sessionState = getSessionState(session.id);
  const provider = providerOverride || session.provider || 'claude';
  const resolvedModelOverride = normalizeProviderModel(provider, modelOverride);
  const normalizedDeepseekAgentPreset =
    provider === 'deepseek'
      ? normalizeDeepseekAgentPreset(session.deepseek_agent_preset)
      : undefined;
  if (provider === 'claude' && prompt.trim().length > 0) {
    markClaudePromptDispatched(session.id, 'cold-start', Boolean(resumeSessionId));
  }
  const normalizedActiveAgentId = activeAgentId?.trim() || session.agent_id || null;
  const normalizedActiveAgentRunId =
    activeAgentRunId?.trim() || createAgentRunId(normalizedActiveAgentId, 'direct');
  const normalizedClaudeAccessMode =
    provider === 'claude'
      ? normalizeClaudeAccessMode(claudeAccessMode || session.claude_access_mode)
      : undefined;
  const normalizedClaudeExecutionMode =
    provider === 'claude'
      ? normalizeClaudeExecutionMode(
          claudeExecutionMode || session.claude_execution_mode,
          normalizedClaudeAccessMode
        )
      : undefined;

  if (isDev()) {
    console.log('[Runner Select]', {
      sessionId: session.id,
      provider,
      runner:
        provider === 'claude'
          ? 'claude-agent-sdk'
          : provider === 'codex'
          ? 'codex-app-server'
          : provider === 'kimi'
            ? 'kimi acp'
            : provider === 'devin' || provider === 'mimo' || provider === 'minimax'
              ? `${provider} acp`
            : provider === 'antigravity'
              ? 'agy acp'
              : 'opencode sdk',
      model: resolvedModelOverride,
      cwd: runnerSession.cwd || process.cwd(),
      scope: normalizeSessionScope(session.conversation_scope),
      hasResume: !!resumeSessionId,
    });
  }

  let initMessage: Extract<StreamMessage, { type: 'system'; subtype: 'init' }> | null = null;
  let sawTurnOutput = false;
  let sawMainBotReply = false;
  let localFailureMessage: string | null = null;
  const retryTracker = new StreamRetryTracker();
  const isSilentHandoffTurn = () => {
    const current = runnerHandles.get(session.id);
    if (current?.handle === handle) return current.silentHandoff === true;
    return silentHandoff;
  };

  // Never orphan a previous runner: overwriting the map entry would leave its
  // CLI process alive with no owner able to abort it. Abort BEFORE creating
  // the replacement — provider-service aborts stop by threadId (the session
  // id), so a stop issued after the new session started could kill it. The
  // agent loop additionally serializes its start behind any pending stop for
  // the same thread.
  const staleEntry = runnerHandles.get(session.id);
  if (staleEntry) {
    clearStopFallbackTimer(staleEntry);
    // Quarantine before abort: the replacement below becomes the session's
    // owner, so any late message from the retired handle must be dropped by
    // the onMessage stale-handle guard rather than mutate the new runner's
    // session id/model. Covers the prewarm-vs-send race where a booting
    // prewarm entry is installed after the send captured an empty slot and
    // is torn down here as the stale entry.
    userStoppedRunnerHandles.add(staleEntry.handle);
    staleEntry.handle.abort();
    runnerHandles.delete(session.id);
  }

  const handle = runAgentLoop({
    codexQuestionThreadId,
    codexGoal: provider === 'codex' ? codexGoal : undefined,
    prompt,
    claudePromptId: provider === 'claude' ? claudePromptId : undefined,
    attachments,
    session: runnerSession,
    resumeSessionId,
    model: resolvedModelOverride,
    betas: provider === 'claude' ? betasOverride || parseStoredBetas(session.betas) : undefined,
    claudeAccessMode: normalizedClaudeAccessMode,
    claudeExecutionMode: normalizedClaudeExecutionMode,
    claudeReasoningEffort,
    codexExecutionMode,
    codexPermissionMode,
    codexReasoningEffort,
    codexFastMode,
    kimiPermissionMode,
    kimiThinking,
    grokPermissionMode,
    grokReasoningEffort,
    deepseekPermissionMode,
    deepseekAgentPreset: normalizedDeepseekAgentPreset,
    deepseekReasoningEffort,
    devinPermissionMode,
    devinThoughtLevel,
    mimoPermissionMode,
    mimoReasoningEffort,
    minimaxPermissionMode,
    minimaxThinkingEffort,
    antigravityPermissionMode,
    antigravityThoughtLevel,
    embeddedResources,
    codexSkills: provider === 'codex' ? codexSkills : undefined,
    codexMentions: provider === 'codex' ? codexMentions : undefined,
    opencodePermissionMode,
    qoderPermissionMode,
    bubblePermissionMode,
    bubblePlanExitMode,
    bubbleThinkingLevel,
    workflowPolicy: getWorkflowSessionPolicy(session.id),
    onMessage: (message) => {
      // The composer's background task chips belong to the session's current
      // runner. A retired one (restarted, reaped, stopped) may only clear
      // them, and only when nothing replaced it: its tasks died with it and
      // no new process will clear them, while a successor's would be wiped.
      if (message.type === 'system' && message.subtype === 'background_tasks') {
        const owner = runnerHandles.get(session.id)?.handle;
        if (owner !== handle) {
          if (!owner && message.tasks.length === 0) {
            broadcastSessionEvent(mainWindow, { type: 'stream.message', payload: { sessionId: session.id, message } });
          }
          return;
        }
      }
      // A runner the user stopped that has since been retired or replaced is
      // dead to this session: NOTHING it emits may touch session state again
      // — not its drain, not its interrupted result, and especially not a
      // late `system init`, which would overwrite the replacement runner's
      // session id/model and broadcast stale status over the new run.
      if (userStoppedRunnerHandles.has(handle) && runnerHandles.get(session.id)?.handle !== handle) {
        return;
      }
      observeTurnMessage(session.id, message);

      // Running background tasks keep the runner alive: the idle reaper must
      // not kill them. A task that just finished is about to wake the agent
      // (onSelfStartedTurn), so it restarts the idle clock: the reaper must
      // not retire the runner in the moment before that turn's first frame.
      if (provider === 'claude' && message.type === 'system' && message.subtype === 'background_tasks') {
        const workEntry = runnerHandles.get(session.id);
        if (workEntry?.handle === handle) {
          const next = noteClaudeBackgroundTasks(
            {
              inFlightTurns: workEntry.inFlightTurns ?? 0,
              runningBackgroundTasks: workEntry.runningBackgroundTasks ?? 0,
              lastTurnEndedAt: workEntry.lastTurnEndedAt,
            },
            message.tasks.length,
            Date.now()
          );
          workEntry.runningBackgroundTasks = next.runningBackgroundTasks;
          workEntry.lastTurnEndedAt = next.lastTurnEndedAt;
        }
      }

      // 提取并保存 claude session id
      if (message.type === 'system' && message.subtype === 'init') {
        initMessage = message;
        if (provider === 'codex') {
          sessions.updateCodexSessionId(session.id, message.session_id);
          if (message.model) {
            sessions.updateSessionModel(session.id, message.model);
          }
        } else if (provider === 'opencode') {
          sessions.updateOpencodeSessionId(session.id, message.session_id);
          if (message.model) {
            sessions.updateSessionModel(session.id, message.model);
          }
        } else if (provider === 'kimi') {
          sessions.updateKimiSessionId(session.id, message.session_id);
          // Every bind (the daemon runs now) carries the title over, so one
          // generated or renamed while Kimi was down still reaches it.
          const currentTitle = sessions.getSession(session.id)?.title;
          if (currentTitle) syncKimiSessionTitle(session.id, currentTitle);
          if (message.model) {
            sessions.updateSessionModel(session.id, message.model);
          }
        } else if (provider === 'grok') {
          sessions.updateGrokSessionId(session.id, message.session_id);
          if (message.model) {
            sessions.updateSessionModel(session.id, message.model);
          }
        } else if (provider === 'pi') {
          sessions.updatePiSessionId(session.id, message.session_id);
          if (message.model) {
            sessions.updateSessionModel(session.id, message.model);
          }
        } else if (provider === 'qoder') {
          sessions.updateQoderSessionId(session.id, message.session_id);
          if (message.model) {
            sessions.updateSessionModel(session.id, message.model);
          }
        } else if (provider === 'bubble') {
          sessions.updateBubbleSessionId(session.id, message.session_id);
          if (message.model) {
            sessions.updateSessionModel(session.id, message.model);
          }
        } else if (provider === 'deepseek') {
          sessions.updateDeepseekSessionId(session.id, message.session_id);
          if (message.model) {
            sessions.updateSessionModel(session.id, message.model);
          }
        } else if (provider === 'devin') {
          sessions.updateDevinSessionId(session.id, message.session_id);
          if (message.model) {
            sessions.updateSessionModel(session.id, message.model);
          }
        } else if (provider === 'mimo') {
          sessions.updateMimoSessionId(session.id, message.session_id);
          if (message.model) {
            sessions.updateSessionModel(session.id, message.model);
          }
        } else if (provider === 'minimax') {
          sessions.updateMinimaxSessionId(session.id, message.session_id);
          if (message.model) {
            sessions.updateSessionModel(session.id, message.model);
          }
        } else if (provider === 'antigravity') {
          sessions.updateAntigravitySessionId(session.id, message.session_id);
          if (message.model) {
            sessions.updateSessionModel(session.id, message.model);
          }
          // agy took up work by itself (a background command finished): the
          // task runs again until that turn's result, as after a prompt. The
          // status sent below is read from the row.
          if (message.selfStarted) {
            sessions.updateSessionStatus(session.id, 'running');
          }
        } else {
          markClaudeInit(session.id);
          sessions.updateClaudeSessionId(session.id, message.session_id);
          const resolvedDisplayModel = reconcileClaudeDisplayModel(
            resolvedModelOverride || session.model,
            message.model
          );
          if (resolvedDisplayModel) {
            sessions.updateSessionModel(session.id, resolvedDisplayModel);
          }
        }

        if (!isSilentHandoffTurn()) broadcast(mainWindow, {
          type: 'session.status',
          payload: {
            sessionId: session.id,
            status: (sessions.getSession(session.id)?.status || 'running') as SessionStatus,
            scope: normalizeSessionScope(sessions.getSession(session.id)?.conversation_scope),
            agentId: sessions.getSession(session.id)?.agent_id || null,
            provider,
            model:
              provider === 'claude'
                ? reconcileClaudeDisplayModel(resolvedModelOverride || session.model, message.model)
                : message.model || resolvedModelOverride || undefined,
            betas:
              provider === 'claude'
                ? betasOverride || parseStoredBetas(sessions.getSession(session.id)?.betas)
                : undefined,
            claudeAccessMode:
              provider === 'claude'
                ? normalizeClaudeAccessMode(
                    sessions.getSession(session.id)?.claude_access_mode || normalizedClaudeAccessMode
                  )
                : undefined,
            claudeExecutionMode:
              provider === 'claude'
                ? normalizeClaudeExecutionMode(
                    sessions.getSession(session.id)?.claude_execution_mode || normalizedClaudeExecutionMode,
                    sessions.getSession(session.id)?.claude_access_mode || normalizedClaudeAccessMode
                  )
                : undefined,
            claudeReasoningEffort:
              provider === 'claude'
                ? normalizeClaudeReasoningEffort(
                    sessions.getSession(session.id)?.claude_reasoning_effort || claudeReasoningEffort
                  )
                : undefined,
            codexExecutionMode:
              provider === 'codex'
                ? normalizeCodexExecutionMode(
                    sessions.getSession(session.id)?.codex_execution_mode || codexExecutionMode
                  )
                : undefined,
            codexPermissionMode:
              provider === 'codex'
                ? normalizeCodexPermissionMode(sessions.getSession(session.id)?.codex_permission_mode || codexPermissionMode)
                : undefined,
            codexReasoningEffort:
              provider === 'codex'
                ? normalizeCodexReasoningEffort(
                    sessions.getSession(session.id)?.codex_reasoning_effort || codexReasoningEffort
                  )
                : undefined,
            codexFastMode:
              provider === 'codex'
                ? normalizeCodexFastMode(sessions.getSession(session.id)?.codex_fast_mode ?? codexFastMode)
                : undefined,
            opencodePermissionMode:
              provider === 'opencode'
                ? normalizeOpenCodePermissionMode(
                    sessions.getSession(session.id)?.opencode_permission_mode || opencodePermissionMode
                  )
                : undefined,
            hiddenFromThreads: sessions.getSession(session.id)?.hidden_from_threads === 1,
          },
        });
      }

      if (message.type !== 'system' && message.type !== 'result') {
        sawTurnOutput = true;
      }
      // First-output latency must measure the model's first VISIBLE token, not
      // the host-minted `type: 'user'` prompt echo (emitted at prompt-enqueue
      // time), nor non-visible stream events (content_block_start, signature
      // deltas, or filtered subagent deltas) that precede the first rendered
      // text/thinking. Count a top-level assistant message or a top-level
      // text/thinking content_block_delta only.
      if (provider === 'claude' && !message.parentToolUseId) {
        const isVisibleDelta =
          message.type === 'stream_event' &&
          message.event.type === 'content_block_delta' &&
          (message.event.delta?.type === 'text_delta' ||
            message.event.delta?.type === 'thinking_delta');
        if (message.type === 'assistant' || isVisibleDelta) {
          markClaudeFirstOutput(session.id);
        }
      }

      const sanitizedStreamMessage =
        // Subagent (Task) messages are excluded from every rebuilt transcript,
        // so unsigned thinking in them cannot poison a resume. Skip
        // sanitization entirely to keep that thinking visible in the nested
        // Task traces instead of stripping it (or the whole message).
        provider === 'claude' && !message.parentToolUseId
          ? sanitizeClaudeAssistantMessage(message)
          : { message, removedInvalidThinking: false };
      if (provider === 'claude' && sanitizedStreamMessage.removedInvalidThinking) {
        sessions.setClaudeSessionId(session.id, null);
        // The live CLI context still contains the invalid thinking block this
        // workaround strips; reusing the runner would replay the same API
        // failure. Doom it so the result handler retires it.
        const poisonedEntry = runnerHandles.get(session.id);
        if (poisonedEntry?.handle === handle) {
          poisonedEntry.doomed = true;
        }
      }

      // A user-interrupted turn ends with a non-success result by design; it
      // must read as 'idle', not as a failure. Results land oldest-turn
      // first, so the arriving result is a stopped turn's iff stopped turns
      // are still owed a result (see claude-stop-reconcile.ts). Classified
      // BEFORE the generic persist path: a stopped turn's terminal result
      // stays out of the transcript entirely — a hard-aborted turn never
      // produced one, and with a follow-up prompt already persisted it would
      // be recorded under the wrong turn.
      // Messages from a REPLACED stopped runner never get here — the guard
      // at the top of onMessage drops the whole stale handle — so the stop
      // classification only needs the live entry's counters.
      const entryForStop = runnerHandles.get(session.id);
      const stopStateForMessage =
        entryForStop?.handle === handle ? stopStateOf(entryForStop) : null;
      // Codex two-phase stop window (P0-6): while stopping, the interrupted
      // turn's result must not write/broadcast a status (the settle path owns
      // the final 'idle'), and its terminal result stays out of the
      // transcript — same semantics as Claude's stopped turns.
      const codexStopping =
        isTwoPhaseStopProvider(provider) && stoppingCodexSessions.get(session.id)?.handle === handle;
      const stopClassification =
        codexStopping && message.type === 'result'
          ? { stoppedByUser: true, suppressStatusBroadcast: true }
          : message.type === 'result' && stopStateForMessage
            ? classifyResultForStop(stopStateForMessage)
            : { stoppedByUser: false, suppressStatusBroadcast: false };
      // The SDK keeps draining the interrupted turn (truncated assistant
      // output, tool results, stream events) between interrupt() and its
      // result. That drain is canceled work and — after a follow-up dispatch
      // — would be persisted and attributed under the follow-up's turn, so
      // it stays out of the transcript too. Serial-stream contract: nothing
      // from a follow-up turn can arrive before the stopped result lands;
      // the follow-up's own prompt echo is exempted by shape.
      const isStoppedTurnDrain =
        stopStateForMessage !== null &&
        stopStateForMessage.stoppedTurns > 0 &&
        isStoppedTurnDrainMessage(message);
      if (isStoppedTurnDrain || stopClassification.stoppedByUser) retryTracker.reset();

      // Delegate execution sessions don't persist under their own id: their
      // messages mirror into the parent session's stream tagged with the
      // delegate call's tool_use id (docs/delegate-mcp-plan.md), where the
      // SubagentPanel machinery picks them up. stream_events are swallowed —
      // committed messages are all the panel consumes.
      if (
        sanitizedStreamMessage.message &&
        getDelegateMirrorTarget(session.id) &&
        mirrorDelegateMessage(session.id, sanitizedStreamMessage.message)
      ) {
        // fall through to the result/status handling below — the hidden
        // session's lifecycle (status transitions, runner retirement) must
        // still run; only transcript persistence/broadcast is redirected.
      } else if (
        sanitizedStreamMessage.message &&
        !stopClassification.stoppedByUser &&
        !isStoppedTurnDrain
      ) {
        const activeEntry = runnerHandles.get(session.id);
        const turnAgentId =
          activeEntry?.activeAgentId ||
          activeAgentId ||
          session.agent_id ||
          null;
        const turnAgentRunId =
          activeEntry?.activeAgentRunId ||
          activeAgentRunId ||
          null;
        const tracked = provider === 'claude'
          ? retryTracker.observe(sanitizedStreamMessage.message, { agentId: turnAgentId, agentRunId: turnAgentRunId })
          : { message: sanitizedStreamMessage.message, resolved: undefined };
        const silentHandoff = isSilentHandoffTurn();
        // Persist the recovery boundary too: deltas themselves are intentionally
        // ephemeral, so history otherwise cannot distinguish waiting from resumed.
        if (tracked.resolved && !silentHandoff) {
          const resolved = tracked.resolved;
          sessions.addMessage(session.id, resolved, provider === 'claude' ? { sortKey: claudeSortKey(session.id) } : undefined);
          broadcast(mainWindow, {
            type: 'stream.message', payload: { sessionId: session.id, message: resolved },
          });
        }
        // Some providers omit timestamps. Give the live reply and its stored copy the same clock.
        const attributedMessage = withAgentAttribution(
          tracked.message.type === 'assistant' && tracked.message.createdAt == null
            ? { ...tracked.message, createdAt: Date.now() } : tracked.message,
          turnAgentId,
          turnAgentRunId
        );
        const shouldPersistMessage = shouldPersistProviderMessage(attributedMessage);
        // Subagent output belongs to its Task result. It cannot fail the
        // entire session or count as a reply from the main bot.
        if (!attributedMessage.parentToolUseId) {
          const text = extractAssistantText(attributedMessage);
          localFailureMessage ||= detectLocalRunnerFailureMessage(text);
          if (session.session_role === 'main' && !silentHandoff && shouldPersistMessage && text && getAssistantPhase(attributedMessage) !== 'commentary') {
            sawMainBotReply = true;
          }
        }
        if (silentHandoff) {
          if (shouldPersistMessage) {
            noteMainBotHandoffMessage(session.id, attributedMessage);
          }
        } else {
          // The main bot's context starts afresh by itself once it fills up (libs/main-bot), on whichever agent it runs.
          if (session.session_role === 'main' && attributedMessage.type === 'system' && !attributedMessage.parentToolUseId) {
            if (attributedMessage.subtype === 'token_usage') noteMainBotContextUsage(session.id, attributedMessage.usage.totalTokens, attributedMessage.usage.contextWindow);
            else if (attributedMessage.subtype === 'context_usage') noteMainBotContextUsage(session.id, attributedMessage.contextUsage.totalTokens, attributedMessage.contextUsage.maxTokens);
          }
          // So does a bot's own conversation (libs/bots), on whichever agent it runs: Claude and Qoder say it one way, the others another.
          if (session.session_role !== 'main' && attributedMessage.type === 'system' && !attributedMessage.parentToolUseId) {
            if (attributedMessage.subtype === 'token_usage') noteBotContextUsage(session.id, attributedMessage.usage.totalTokens, attributedMessage.usage.contextWindow);
            else if (attributedMessage.subtype === 'context_usage') noteBotContextUsage(session.id, attributedMessage.contextUsage.totalTokens, attributedMessage.contextUsage.maxTokens);
          }
          if (shouldPersistMessage) {
            // 保存消息. Stored Claude messages reload in the order they arrived.
            sessions.addMessage(
              session.id,
              attributedMessage,
              provider === 'claude' ? { sortKey: claudeSortKey(session.id, attributedMessage.createdAt ?? Date.now()) } : undefined
            );
            if (attributedMessage.type === 'assistant' && attributedMessage.codexQuestion &&
                !attributedMessage.parentToolUseId && session.hidden_from_threads !== 1) {
              notifyCodexAttention(session, attributedMessage.uuid, !!attributedMessage.codexQuestion.questions.length);
            }
          }
          // A PR the agent opened with `gh pr create` belongs to this session,
          // as if it had been made with the Create PR button.
          const createdPullRequest = pullRequestCreatedBy(session.id, attributedMessage);
          if (createdPullRequest) {
            void attachAgentPullRequest(session.id, createdPullRequest)
              .then((created) => { if (created) notifySessionPullRequestsChanged(session.id); })
              .catch(() => undefined);
          }
          // After the agent merges or closes a PR, show it in the sidebar now
          // rather than at the next poll. The PR may belong to another session.
          if (pullRequestStateChangedBy(session.id, attributedMessage)) {
            void refreshSidebarPullRequestsNow()
              .then((changed) => { if (changed) notifySessionPullRequestsChanged(session.id); })
              .catch(() => undefined);
          }
          observeAgentWorktree(session.id, attributedMessage, (path) => {
            broadcast(mainWindow, { type: 'session.agentWorktree', payload: { sessionId: session.id, path } });
          });

          // Subagent stream_events have no renderer consumer: the store drops
          // them before touching state (they never enter messages or the
          // streaming buffer), so broadcasting them is pure IPC/parse waste —
          // during parallel Task runs they dominate delta traffic. Subagent
          // assistant/user messages still flow (nested traces need them).
          const isSubagentStreamEvent =
            attributedMessage.type === 'stream_event' && Boolean(attributedMessage.parentToolUseId);
          // Freeze the UI at the stop click: streaming deltas of a codex turn
          // being interrupted are not broadcast (they're never persisted, so
          // nothing is lost — the finalize message still lands below).
          const isCodexStoppingDelta =
            codexStopping && attributedMessage.type === 'stream_event';
          if (!isSubagentStreamEvent && !isCodexStoppingDelta) {
            // 广播消息. Widget drafts (a show_widget call's HTML while it is
            // written, several per second) go to the app's windows only: the
            // remote and Feishu mirrors would treat each as a history change.
            (attributedMessage.type === 'widget_draft' ||
            attributedMessage.type === 'design_draft' ||
            (attributedMessage.type === 'system' &&
              (attributedMessage.subtype === 'context_usage' || attributedMessage.subtype === 'background_tasks'))
              ? broadcastSessionEvent
              : broadcast)(mainWindow, {
              type: 'stream.message',
              payload: { sessionId: session.id, message: attributedMessage },
            });
          }
        }
      }

      // 检查是否为 result 消息，更新状态
      if (message.type === 'result') {
        // A reused runner serves many prompts; pop the one this turn ran
        // from the FIFO (results arrive in dispatch order), not the prompt
        // the runner was created with. A queued second prompt must never be
        // checked against the first turn's result.
        const entryForPrompt = runnerHandles.get(session.id);
        const ownsEntry = entryForPrompt?.handle === handle;
        // What this result settles: Claude Code folds prompts queued during a
        // turn into that turn, so one result can answer several sends (it
        // names them), and a turn the CLI started itself answers only the
        // prompts folded into it, often none. Applied to the counters below.
        const closesSelfStartedTurn = provider === 'claude' && ownsEntry && entryForPrompt.selfStartedTurn === true;
        const settlement = settleClaudeResult(
          {
            inFlightTurns: entryForPrompt?.inFlightTurns ?? 1,
            stoppedTurns: entryForPrompt?.stoppedTurns ?? 0,
            selfStartedTurn: closesSelfStartedTurn,
          },
          message.answeredPrompts
        );
        // Shift once per answered host prompt — stopped and suppressed results
        // included — or the FIFO skews against inFlightTurns. A stale
        // handle's result must NOT shift the replacement entry's queue.
        const queuedTurnPrompt =
          ownsEntry && settlement.hostPrompts > 0 ? entryForPrompt.pendingTurnPrompts?.shift()?.prompt : undefined;
        if (ownsEntry) {
          for (let extra = 1; extra < settlement.hostPrompts; extra += 1) entryForPrompt.pendingTurnPrompts?.shift();
        }
        const turnPrompt = closesSelfStartedTurn ? queuedTurnPrompt || '' : queuedTurnPrompt || prompt;
        const stoppedByUser = stopClassification.stoppedByUser;
        const slashFailureMessage =
          provider === 'claude' && !stoppedByUser
            ? detectSilentSlashCommandFailure(
                turnPrompt,
                initMessage,
                message,
                sawTurnOutput,
                session.cwd
              )
            : null;

        if (slashFailureMessage && !isSilentHandoffTurn()) {
          const activeEntry = runnerHandles.get(session.id);
          // The live CLI fixed its command/skill list at init and this turn
          // proved the list is stale (e.g. a user/project skill added after
          // spawn). Doom the runner so the retry respawns with a fresh scan —
          // keeping it would fail every retry the same way until the reaper.
          if (activeEntry?.handle === handle) {
            activeEntry.doomed = true;
          }
          const assistantMessage = withAgentAttribution(
            buildLocalAssistantMessage(slashFailureMessage),
            activeEntry?.activeAgentId || activeAgentId || session.agent_id || null,
            activeEntry?.activeAgentRunId || activeAgentRunId || null
          );
          sessions.addMessage(session.id, assistantMessage);
          broadcast(mainWindow, {
            type: 'stream.message',
            payload: { sessionId: session.id, message: assistantMessage },
          });
        }

        const explicitFailureMessage = localFailureMessage || slashFailureMessage;
        // This turn's terminal outcome…
        const turnStatus: SessionStatus =
          explicitFailureMessage || message.subtype !== 'success' ? 'error' : 'completed';
        // …but with another prompt still queued on this runner the session is
        // NOT done: a terminal DB status here would open the git/workspace
        // gates (which trust DB status alone) under a running agent. The last
        // queued result settles the session status.
        const hasQueuedTurns = provider === 'claude' && ownsEntry && settlement.inFlightTurns > 0;
        const pursuingGoal = provider === 'codex' && turnStatus === 'completed' && getCachedSessionGoal(session.id)?.goal?.status === 'active';
        const liveStatus: SessionStatus = hasQueuedTurns || pursuingGoal ? 'running' : turnStatus;
        // A goal runs its next turn without leaving 'running' or a new prompt.
        if (pursuingGoal) clearTurnReport(mainWindow, session.id);
        const status: SessionStatus = stoppedByUser ? 'idle' : liveStatus;
        // A user-stopped turn's result writes and broadcasts NO status at
        // all: the stop already reported 'idle' synchronously, and anything
        // written since (a follow-up now running under the queued-turn hold,
        // a failed pre-dispatch send that set 'error') must not be
        // overwritten by this late result. Live results follow the
        // queued-turn rule above.
        const suppressStatusBroadcast = stopClassification.suppressStatusBroadcast;
        if (!suppressStatusBroadcast) {
          sessions.updateSessionStatus(session.id, status);
          // Only a successful reply in Aegis's own chat. The window actually
          // showing it clears unread, including when returning from My Tasks.
          if (sawMainBotReply && status === 'completed' && !isSilentHandoffTurn()) {
            try {
              broadcastSessionOrganization(sessions.changeSessionOrganization({ kind: 'unread', sessionId: session.id, unread: true }));
            } catch (error) {
              console.warn('[main-bot] Could not mark the reply unread', error);
            }
          }
        }

        if (!suppressStatusBroadcast && !isSilentHandoffTurn()) broadcast(mainWindow, {
          type: 'session.status',
          payload: {
            sessionId: session.id,
            status,
            scope: normalizeSessionScope(sessions.getSession(session.id)?.conversation_scope),
            agentId: sessions.getSession(session.id)?.agent_id || null,
            provider,
            model: sessions.getSession(session.id)?.model || resolvedModelOverride || undefined,
            betas:
              provider === 'claude'
                ? betasOverride || parseStoredBetas(sessions.getSession(session.id)?.betas)
                : undefined,
            claudeAccessMode:
              provider === 'claude'
                ? normalizeClaudeAccessMode(
                    sessions.getSession(session.id)?.claude_access_mode || normalizedClaudeAccessMode
                  )
                : undefined,
            claudeExecutionMode:
              provider === 'claude'
                ? normalizeClaudeExecutionMode(
                    sessions.getSession(session.id)?.claude_execution_mode || normalizedClaudeExecutionMode,
                    sessions.getSession(session.id)?.claude_access_mode || normalizedClaudeAccessMode
                  )
                : undefined,
            claudeReasoningEffort:
              provider === 'claude'
                ? normalizeClaudeReasoningEffort(
                    sessions.getSession(session.id)?.claude_reasoning_effort || claudeReasoningEffort
                  )
                : undefined,
            codexExecutionMode:
              provider === 'codex'
                ? normalizeCodexExecutionMode(
                    sessions.getSession(session.id)?.codex_execution_mode || codexExecutionMode
                  )
                : undefined,
            codexPermissionMode:
              provider === 'codex'
                ? normalizeCodexPermissionMode(sessions.getSession(session.id)?.codex_permission_mode || codexPermissionMode)
                : undefined,
            codexReasoningEffort:
              provider === 'codex'
                ? normalizeCodexReasoningEffort(
                    sessions.getSession(session.id)?.codex_reasoning_effort || codexReasoningEffort
                  )
                : undefined,
            codexFastMode:
              provider === 'codex'
                ? normalizeCodexFastMode(sessions.getSession(session.id)?.codex_fast_mode ?? codexFastMode)
                : undefined,
            opencodePermissionMode:
              provider === 'opencode'
                ? normalizeOpenCodePermissionMode(
                    sessions.getSession(session.id)?.opencode_permission_mode || opencodePermissionMode
                  )
                : undefined,
            hiddenFromThreads: sessions.getSession(session.id)?.hidden_from_threads === 1,
          },
        });
        const currentEntry = runnerHandles.get(session.id);
        if (currentEntry?.handle === handle) {
          const turnDone = currentEntry.onTurnDone;
          currentEntry.onTurnDone = undefined;
          // onTurnDone consumers (automation runs) want the turn's own
          // terminal outcome, not the still-running session status.
          turnDone?.(turnStatus, explicitFailureMessage || undefined);
          settleWorkflowTurn(
            session.id,
            stoppedByUser ? 'stopped' : turnStatus === 'error' ? 'error' : 'completed',
            explicitFailureMessage || undefined,
            { handoff: isSilentHandoffTurn() }
          );
          // The turn is over: the agent's browser tabs go back to the panel.
          finishBrowserUseTurn(browserManager, session.id);
          // And the desktop is free for another session.
          getComputerUseGateway()?.finishTurn(session.id);
          clearComputerUseLive(session.id);
          // Design comments the turn worked on are answered or reopened.
          settleDesignTurn(session.id, PROVIDER_LABELS[provider] ?? (isHumanDrivenOnlyProvider(provider) ? humanDrivenProviderLabel(provider) : undefined));
          if (provider === 'claude') {
            // Settle the obligations this result closed — stopped ones first,
            // as many as it closed — before deciding whether another
            // interrupted turn remains; the hard-abort fallback stands down
            // once none do.
            const hadStoppedTurns = (currentEntry.stoppedTurns ?? 0) > 0;
            currentEntry.selfStartedTurn = undefined;
            currentEntry.inFlightTurns = settlement.inFlightTurns;
            currentEntry.stoppedTurns = settlement.stoppedTurns || undefined;
            if (hadStoppedTurns) {
              if (!currentEntry.stoppedTurns) {
                clearStopFallbackTimer(currentEntry);
                currentEntry.stopFallbackAttempts = undefined;
              } else {
                // Another user-stopped turn was queued behind the one that
                // just settled and is becoming active now. interrupt() only
                // ever cancels the ACTIVE turn, so the stop press that marked
                // it could not reach it — re-issue the interrupt for it here.
                // A runner that tracks prompt identity does this itself, for
                // exactly the stopped prompts the Stop could not reach (by
                // count, the turn starting now might be one sent after Stop).
                if (!currentEntry.handle.tracksPromptIdentity?.()) {
                  interruptStoppedTurn(mainWindow, session.id, currentEntry);
                }
              }
            }
            // Keep the runner alive for follow-up turns (streaming-input
            // reuse) — unless its live context is stale/poisoned (doomed) or
            // it is a one-shot auto-approving automation runner. A doomed
            // runner is only retired once NO turns remain in flight: a
            // stopped turn's result can land while a live follow-up is still
            // running here, and aborting then would kill that follow-up. The
            // reuse guard already refuses to dispatch new turns into a
            // doomed entry, so deferring loses nothing.
            // Retire only once every queued turn has produced its result:
            // aborting earlier would drop a queued prompt that is already
            // persisted and counted, leaving the session without an ending
            // — or kill a live follow-up whose status update a stopped
            // result just suppressed.
            if ((currentEntry.inFlightTurns ?? 0) === 0) finishDrainedClaudeRunner(session.id, currentEntry);
          } else if (currentEntry.doomed && COMPUTER_USE_FIXED_AT_START.has(provider)) {
            // Startup-bound tools are refreshed once the current turn has drained.
            // A drained adapter owns no current turn. Release it without sending
            // a late interrupt to the session the next runner will resume.
            if (currentEntry.handle.dispose) currentEntry.handle.dispose();
            else currentEntry.handle.abort();
            runnerHandles.delete(session.id);
          }
        }
        // Reset per-turn detection state: the runner survives into the next
        // turn and turn-1 leftovers would otherwise misclassify it (a sticky
        // localFailureMessage marks every later turn as failed).
        localFailureMessage = null;
        sawTurnOutput = false;
        sawMainBotReply = false;
      }
    },
    onPromptsWithdrawn: (promptIds) => settleWithdrawnClaudePrompts(mainWindow, session.id, handle, promptIds),
    onPromptStarted: (started) => storeStartedClaudePrompt(mainWindow, session.id, started),
    onSelfStartedTurn: () => {
      // A finished background task woke the agent: count the turn as an
      // obligation so the session shows running, Stop interrupts it and the
      // reaper spares it. Its result settles it (settleClaudeResult). Under a
      // stop that has not settled yet it is stopped too (openSelfStartedTurn).
      const entry = runnerHandles.get(session.id);
      if (entry?.handle !== handle) return;
      const opened = openSelfStartedTurn({
        inFlightTurns: entry.inFlightTurns ?? 0,
        stoppedTurns: entry.stoppedTurns ?? 0,
        selfStartedTurn: entry.selfStartedTurn === true,
      });
      entry.inFlightTurns = opened.inFlightTurns;
      entry.stoppedTurns = opened.stoppedTurns || undefined;
      entry.selfStartedTurn = true;
      if (opened.interrupt) {
        interruptStoppedTurn(mainWindow, session.id, entry);
        return;
      }
      if (sessions.getSession(session.id)?.status === 'running') return;
      sessions.updateSessionStatus(session.id, 'running');
      if (!isSilentHandoffTurn()) {
        broadcast(mainWindow, {
          type: 'session.status',
          payload: {
            sessionId: session.id,
            status: 'running',
            hiddenFromThreads: sessions.getSession(session.id)?.hidden_from_threads === 1,
          },
        });
      }
    },
    onError: (error) => {
      if (codexGoal) rejectSessionGoalStart(session.id, error instanceof Error ? error : new Error(String(error)));
      const message = error instanceof Error ? error.message : String(error);
      console.error('Runner error:', error);
      // Delegate executions surface their failure reason to the lead through
      // the tool-result summary — record it before any silent-drop path.
      if (isDelegateExecutionSession(session.id)) {
        recordDelegateExecutionError(session.id, message);
      }
      // A hard error may end the turn without a result — close the latency
      // window so it doesn't wedge the session's future measurements.
      if (provider === 'claude') {
        clearClaudeTurnMetrics(session.id);
      }

      // An idle (between-turns) Claude runner dying — OOM, external kill —
      // must not flip a completed session to error with a toast, and a turn
      // the user just stopped must not surface its teardown as a failure.
      // Drop the entry silently; the next send simply respawns. This silent
      // drop is only allowed while nothing live is lost: with a follow-up
      // turn dispatched after the stop, the error must surface normally or
      // that turn would vanish with the session stuck on 'running'.
      // A speculative runner that failed before the user ever sent to it owes
      // nothing: flipping the session to error and toasting would report a
      // failure for an action the user did not take. `prewarmed` is cleared
      // the moment a real send reuses the entry, so a live turn still
      // surfaces its errors normally.
      const mappedEntry = runnerHandles.get(session.id);
      if (
        mappedEntry?.handle === handle &&
        mappedEntry.prewarmed === true &&
        (mappedEntry.inFlightTurns ?? 0) === 0
      ) {
        clearStopFallbackTimer(mappedEntry);
        mappedEntry.handle.abort();
        runnerHandles.delete(session.id);
        return;
      }

      if (
        provider === 'claude' &&
        mappedEntry?.handle === handle &&
        shouldDropRunnerErrorSilently(stopStateOf(mappedEntry))
      ) {
        clearStopFallbackTimer(mappedEntry);
        mappedEntry.handle.abort();
        runnerHandles.delete(session.id);
        return;
      }

      // A stale handle — this runner was already retired or replaced for ANY
      // reason (user stop, model/config change, provider switch, reaper) —
      // tearing down late is never the live session's failure: the session
      // is owned by its replacement runner, or by no runner at all. Only the
      // handle the map currently points at may flip the session to error;
      // surfacing a replaced runner's abort noise here was wrongly failing
      // healthy sessions on every reuse-rejected follow-up.
      if (mappedEntry?.handle !== handle) {
        return;
      }

      sessions.updateSessionStatus(session.id, 'error');
      if (!isSilentHandoffTurn()) {
        broadcast(mainWindow, {
          type: 'session.status',
          payload: {
            sessionId: session.id,
            status: 'error',
            scope: normalizeSessionScope(session.conversation_scope),
            agentId: session.agent_id || null,
            hiddenFromThreads: session.hidden_from_threads === 1,
          },
        });
        broadcast(mainWindow, {
          type: 'runner.error',
          payload: { message, sessionId: session.id },
        });
      }

      if (runnerHandles.get(session.id)?.handle === handle) {
        const currentEntry = runnerHandles.get(session.id);
        const turnDone = currentEntry?.onTurnDone;
        if (currentEntry) {
          currentEntry.onTurnDone = undefined;
          clearStopFallbackTimer(currentEntry);
        }
        turnDone?.('error', message);
        settleWorkflowTurn(session.id, 'error', message, { handoff: isSilentHandoffTurn() });
        finishBrowserUseTurn(browserManager, session.id);
        getComputerUseGateway()?.finishTurn(session.id);
        clearComputerUseLive(session.id);
        settleDesignTurn(session.id, PROVIDER_LABELS[provider] ?? (isHumanDrivenOnlyProvider(provider) ? humanDrivenProviderLabel(provider) : undefined));
        // dispose, not abort: the session already errored, so a stopSession
        // here would emit a spurious stop_settled — but plain detach leaks
        // the adapter session's local resources (a live SSE loop double-fed
        // every event into the respawned thread; qoder leaked a CLI process
        // per errored turn). dispose = detach + quiet adapter teardown.
        handle.dispose?.();
        runnerHandles.delete(session.id);
      }
    },
    onBubblePermissionModeChange: (mode, supersededBy) => {
      // Keep the live entry in sync so later warm sends see the agent's own
      // switch, then let the composer's plan pill follow it (Claude-style).
      const entry = runnerHandles.get(session.id);
      if (entry) {
        entry.bubblePermissionMode = mode;
      }
      // And for the session: a later message, or another device, finds the
      // mode the agent moved to (an approved plan leaves plan mode). Not when
      // a later turn waits behind this one: the session is set to that turn's
      // mode, and only that turn's own changes move it.
      if (provider === 'bubble' && supersededBy !== 'turn') {
        sessions.rememberBubbleModeSwitch(session.id, mode, supersededBy === 'message');
      }
      const current = sessions.getSession(session.id);
      // The composer shows, and sends with its next message, the mode the
      // session is set to: that is what was just written (or left) above. A
      // turn whose change no longer speaks for the session (a plan approved
      // while another plan waits behind it) must not take the composer out of
      // Plan, or its next message would leave the plan that was never approved.
      const sessionMode = provider === 'bubble'
        ? normalizeBubblePermissionMode(current?.bubble_permission_mode) ?? mode
        : undefined;
      if (!isSilentHandoffTurn()) {
        broadcast(mainWindow, {
          type: 'session.status',
          payload: {
            sessionId: session.id,
            status: (current?.status || 'running') as SessionStatus,
            provider,
            bubblePermissionMode: sessionMode,
          },
        });
      }
    },
    onClaudeExecutionModeChange: (mode, permissionMode) => {
      sessions.updateSessionClaudeAccessMode(session.id, permissionMode);
      sessions.updateSessionClaudeExecutionMode(session.id, mode);

      const current = sessions.getSession(session.id);
      const entry = runnerHandles.get(session.id);
      if (entry) {
        entry.claudeAccessMode = permissionMode;
        entry.claudeExecutionMode = mode;
      }

      if (!isSilentHandoffTurn()) broadcast(mainWindow, {
        type: 'session.status',
        payload: {
          sessionId: session.id,
          status: (current?.status || 'running') as SessionStatus,
          provider,
          model: current?.model || resolvedModelOverride || undefined,
          betas:
            provider === 'claude'
              ? betasOverride || parseStoredBetas(current?.betas)
              : undefined,
          claudeAccessMode:
            provider === 'claude'
              ? normalizeClaudeAccessMode(permissionMode || current?.claude_access_mode || normalizedClaudeAccessMode)
              : undefined,
          claudeExecutionMode: provider === 'claude' ? mode : undefined,
          claudeReasoningEffort:
            provider === 'claude'
              ? normalizeClaudeReasoningEffort(current?.claude_reasoning_effort || claudeReasoningEffort)
              : undefined,
          codexExecutionMode:
            provider === 'codex'
              ? normalizeCodexExecutionMode(current?.codex_execution_mode || codexExecutionMode)
              : undefined,
          codexPermissionMode:
            provider === 'codex'
              ? normalizeCodexPermissionMode(current?.codex_permission_mode || codexPermissionMode)
              : undefined,
          codexReasoningEffort:
            provider === 'codex'
              ? normalizeCodexReasoningEffort(
                  current?.codex_reasoning_effort || codexReasoningEffort
                )
              : undefined,
          codexFastMode:
            provider === 'codex'
              ? normalizeCodexFastMode(current?.codex_fast_mode ?? codexFastMode)
              : undefined,
          opencodePermissionMode:
            provider === 'opencode'
              ? normalizeOpenCodePermissionMode(
                  current?.opencode_permission_mode || opencodePermissionMode
                )
              : undefined,
          hiddenFromThreads: current?.hidden_from_threads === 1,
        },
      });
    },
    onPermissionRequest: async (toolUseId, toolName, input, card) => {
      if (isSilentHandoffTurn()) {
        return {
          behavior: 'deny',
          message: 'Aegis is handing off to another agent; write the plain-text handoff directly without asking for approval or input.',
        };
      }
      // Workflow members (plan §6.2–6.3): read-only roles may not write, run
      // commands or call MCP tools, and nobody may start work that outlives
      // the turn. These are answered here, never shown to the user.
      const workflowPolicy = getWorkflowSessionPolicy(session.id);
      // A read-only session that may run commands that only read: its agent
      // asked because it runs in a mode that asks, and nobody is there to
      // answer. Anything else it asks for is refused.
      if (workflowPolicy?.readOnly && workflowPolicy.readCommands && !requestsBackgroundExecution(input)) {
        const refusal = readOnlyToolRefusal(toolName, input);
        if (!refusal) {
          return {
            behavior: 'allow',
            updatedInput: input && typeof input === 'object' && !Array.isArray(input) ? { ...(input as Record<string, unknown>) } : undefined,
          };
        }
        recordDeniedTool(session.id, toolName);
        return { behavior: 'deny', message: `${READ_ONLY_COMMAND_REFUSAL} (${refusal})` };
      }
      if (workflowPolicy && (workflowPolicy.readOnly || requestsBackgroundExecution(input))) {
        recordDeniedTool(session.id, toolName);
        return {
          behavior: 'deny',
          message: workflowPolicy.readOnly
            ? `This workflow ${workflowPolicy.role} is read-only; ${toolName} is not allowed. Report what you need in your result instead.`
            : 'Background execution is disabled in workflows: run the command in the foreground so it finishes within this turn.',
        };
      }
      const canvasTool = designToolNameOf(toolName);
      const isInAppCanvasTool = Boolean(
        canvasTool && (DESIGN_CANVAS_TOOL_NAMES as readonly string[]).includes(canvasTool)
      );
      // Looking at the person's pages changes nothing; changing one asks like any other write,
      // unless the person sent this conversation a comment on that page (the change still
      // waits in the page for them to accept).
      if (autoApprovePermissions || isInAppCanvasTool || isPageReadTool(toolName) || isGrantedCommentWrite(session.id, toolName, input)) {
        return {
          behavior: 'allow',
          updatedInput:
            input && typeof input === 'object' && !Array.isArray(input)
              ? { ...(input as Record<string, unknown>) }
              : undefined,
          ...(autoApprovePermissions ? { scope: 'session' as const } : {}),
        };
      }
      // A permission request arriving AFTER the user stopped the turn it
      // belongs to must never surface a modal. Requests can only come from
      // the executing (oldest in-flight) turn, and while stopped turns still
      // owe results that turn is user-stopped and draining toward its
      // interrupt — deny with the same answer the stop path gives requests
      // that were already pending. A request from a stopped handle that has
      // since been replaced is equally dead.
      const permissionEntry = runnerHandles.get(session.id);
      if (
        (permissionEntry?.handle === handle &&
          shouldAutoDenyPermission(stopStateOf(permissionEntry))) ||
        (permissionEntry?.handle !== handle && userStoppedRunnerHandles.has(handle))
      ) {
        return { behavior: 'deny', message: 'The user stopped this turn.' };
      }
      // Delegate execution sessions have no composer of their own: route the
      // prompt to the parent session's composer (park the promise under the
      // parent's state so permission.response finds it there).
      const delegateTarget = getDelegateMirrorTarget(session.id);
      const permissionSessionId = delegateTarget?.parentSessionId ?? session.id;
      const permissionState = delegateTarget
        ? getSessionState(permissionSessionId)
        : sessionState;
      // 广播权限请求
      broadcast(mainWindow, {
        type: 'permission.request',
        payload: {
          sessionId: permissionSessionId,
          toolUseId,
          toolName,
          input: input as PermissionRequestInput,
          // A delegate asks in its parent's composer; the card names the delegate.
          ...(delegateTarget ? { provider } : {}),
          ...(card ? { card } : {}),
        },
      });

      // 等待用户响应
      return new Promise<PermissionResult>((resolve, reject) => {
        permissionState.pendingPermissions.set(toolUseId, { resolve, reject });
      });
    },
    onPermissionDismissed: (toolUseId) => {
      // The provider resolved/abandoned the request itself (process death,
      // stop, serverRequest/resolved): settle the pending promise quietly and
      // drop the renderer card (P0-7). Delegate executions parked/broadcast
      // their requests under the parent session — dismiss there too.
      const dismissTarget = getDelegateMirrorTarget(session.id);
      const dismissSessionId = dismissTarget?.parentSessionId ?? session.id;
      const dismissState = dismissTarget ? getSessionState(dismissSessionId) : sessionState;
      const pending = dismissState.pendingPermissions.get(toolUseId);
      if (pending) {
        pending.resolve({ behavior: 'deny', message: 'The request is no longer pending.' });
        dismissState.pendingPermissions.delete(toolUseId);
      }
      broadcast(mainWindow, {
        type: 'permission.dismissed',
        payload: { sessionId: dismissSessionId, toolUseId },
      });
    },
    onComputerUseLive: (frame) => {
      if (userStoppedRunnerHandles.has(handle) && runnerHandles.get(session.id)?.handle !== handle) {
        return;
      }
      rememberComputerUseLive(session.id, frame);
      broadcast(mainWindow, {
        type: 'computerUse.live',
        payload: { sessionId: session.id, frame },
      });
    },
    onComputerUseGrants: (grants, reason) => {
      broadcast(mainWindow, {
        type: 'computerUse.grants',
        payload: { sessionId: session.id, grants, reason },
      });
    },
    onToolOutputDelta: (toolUseId, delta) => {
      // Same stale-runner guard as onMessage: a stopped/replaced runner must
      // not paint live output over the replacement run's cards.
      if (userStoppedRunnerHandles.has(handle) && runnerHandles.get(session.id)?.handle !== handle) {
        return;
      }
      broadcast(mainWindow, {
        type: 'stream.tool_output_delta',
        payload: { sessionId: session.id, toolUseId, delta },
      });
    },
  });

  runnerHandles.set(session.id, {
    handle,
    provider,
    claudeAccessMode: provider === 'claude' ? normalizedClaudeAccessMode : undefined,
    claudeExecutionMode: provider === 'claude' ? normalizedClaudeExecutionMode : undefined,
    claudeReasoningEffort:
      provider === 'claude' ? normalizeClaudeReasoningEffort(claudeReasoningEffort) : undefined,
    claudeModel: provider === 'claude' ? resolvedModelOverride : undefined,
    codexExecutionMode: provider === 'codex' ? normalizeCodexExecutionMode(codexExecutionMode) : undefined,
    codexPermissionMode: provider === 'codex' ? normalizeCodexPermissionMode(codexPermissionMode) : undefined,
    codexComputerUseReadsAsk:
      provider === 'codex'
        ? computerUseReadsAskAegis(
            normalizeCodexPermissionMode(codexPermissionMode),
            normalizeCodexExecutionMode(codexExecutionMode)
          )
        : undefined,
    codexReasoningEffort:
      provider === 'codex' ? normalizeCodexReasoningEffort(codexReasoningEffort) : undefined,
    codexFastMode:
      provider === 'codex' ? normalizeCodexFastMode(codexFastMode) : undefined,
    opencodePermissionMode:
      provider === 'opencode' ? normalizeOpenCodePermissionMode(opencodePermissionMode) : undefined,
    kimiPermissionMode: provider === 'kimi' ? normalizeKimiPermissionMode(kimiPermissionMode) : undefined,
    kimiThinking: provider === 'kimi' ? normalizeKimiThinking(kimiThinking) : undefined,
    qoderPermissionMode: provider === 'qoder' ? normalizeQoderPermissionMode(qoderPermissionMode) : undefined,
    bubblePermissionMode: provider === 'bubble' ? normalizeBubblePermissionMode(bubblePermissionMode) : undefined,
    grokPermissionMode:
      provider === 'grok' ? normalizeGrokPermissionMode(grokPermissionMode) : undefined,
    grokReasoningEffort:
      provider === 'grok' ? normalizeGrokReasoningEffort(grokReasoningEffort) : undefined,
    deepseekPermissionMode:
      provider === 'deepseek' ? normalizeDeepseekPermissionMode(deepseekPermissionMode) : undefined,
    deepseekAgentPreset: normalizedDeepseekAgentPreset,
    deepseekReasoningEffort:
      provider === 'deepseek' ? normalizeDeepseekReasoningEffort(deepseekReasoningEffort) : undefined,
    devinPermissionMode: provider === 'devin' ? normalizeDevinPermissionMode(devinPermissionMode) : undefined,
    devinThoughtLevel: provider === 'devin' ? normalizeDevinThoughtLevel(devinThoughtLevel) : undefined,
    mimoPermissionMode: provider === 'mimo' ? normalizeMimoPermissionMode(mimoPermissionMode) : undefined,
    mimoReasoningEffort: provider === 'mimo' ? normalizeMimoReasoningEffort(mimoReasoningEffort) : undefined,
    minimaxPermissionMode: provider === 'minimax' ? normalizeMinimaxPermissionMode(minimaxPermissionMode) : undefined,
    minimaxThinkingEffort: provider === 'minimax' ? normalizeMinimaxThinkingEffort(minimaxThinkingEffort) : undefined,
    antigravityPermissionMode: provider === 'antigravity' ? normalizeAntigravityPermissionMode(antigravityPermissionMode) : undefined,
    antigravityThoughtLevel: provider === 'antigravity' ? normalizeAntigravityThoughtLevel(antigravityThoughtLevel) : undefined,
    activeAgentId: normalizedActiveAgentId,
    activeAgentRunId: normalizedActiveAgentRunId,
    onTurnDone,
    // A prewarmed runner has NO dispatched turn: the FIFO must stay aligned
    // with inFlightTurns (a phantom '' entry would let the first real result
    // shift the wrong prompt into slash-failure detection), and the idle
    // anchor is stamped now so the reaper's prewarm TTL applies — without it
    // the entry would never be a reap candidate and would leak.
    inFlightTurns: prewarmRunner ? 0 : 1,
    pendingTurnPrompts: prewarmRunner ? [] : [{ prompt, ...(claudePromptId ? { promptId: claudePromptId } : {}) }],
    lastTurnEndedAt: prewarmRunner ? Date.now() : undefined,
    prewarmed: prewarmRunner || undefined,
    autoApprove: autoApprovePermissions || undefined,
    cwd: runnerSession.cwd || null,
    silentHandoff,
  });
  // A new runner owns the session with no background tasks. Its predecessor's
  // closing snapshot, if late, is no longer the owner's and gets dropped — and
  // only Claude runners report tasks at all — so clear the chips here.
  broadcastSessionEvent(mainWindow, {
    type: 'stream.message',
    payload: {
      sessionId: session.id,
      message: { type: 'system', subtype: 'background_tasks', uuid: uuidv4(), session_id: session.id, tasks: [] },
    },
  });

  if (provider === 'claude') {
    ensureClaudeRunnerReaper();
  }
}

/** At most this many idle prewarmed runners may exist at once. */
const MAX_PREWARMED_RUNNERS = 2;

function countIdlePrewarmedRunners(): { count: number; oldest: string | null } {
  let count = 0;
  let oldest: string | null = null;
  let oldestAt = Number.POSITIVE_INFINITY;
  for (const [sessionId, entry] of runnerHandles) {
    // The cap covers every speculative runner, whatever its provider: each one
    // is a real process tree that the user never asked for.
    if (entry.prewarmed !== true) continue;
    if ((entry.inFlightTurns ?? 0) > 0) continue;
    count += 1;
    const anchor = entry.lastTurnEndedAt ?? 0;
    if (anchor < oldestAt) {
      oldestAt = anchor;
      oldest = sessionId;
    }
  }
  return { count, oldest };
}

/**
 * Grok prewarm: the ACP handshake plus session/new costs ~3.2s, and the send
 * path pays it in front of the first message of every thread. Boot it while
 * the user is still typing instead.
 *
 * The reuse check for grok aborts a live runner when the model or reasoning
 * effort changed, so a prewarm booted with anything else is a net loss (a
 * wasted spawn AND the cold start). Only prewarm when the composer's values
 * match the row the send will compare against.
 */
async function prewarmGrokRunner(
  mainWindow: BrowserWindow,
  sessionId: string,
  payload: import('../shared/types').RunnerPrewarmPayload
): Promise<void> {
  const runtimeStatus = await getGrokRuntimeStatus();
  if (!runtimeStatus.ready) return;

  // SYNC re-check after the await: a real send may have started meanwhile,
  // and startRunner would abort it. Nothing below may await before startRunner.
  const session = sessions.getSession(sessionId);
  if (!session || session.status === 'running') return;
  if (runnerHandles.has(sessionId)) return;

  // The send's model check compares against the session ROW, so an unsaved
  // model change in the composer would abort this runner on the first send —
  // a wasted spawn on top of the cold start. Reasoning effort has no row: the
  // send compares it against the runner entry, so booting with the composer's
  // current value is what makes the runner reusable.
  const rowModel = normalizeProviderModel('grok', session.model ?? undefined);
  const nextModel = normalizeProviderModel('grok', payload.model ?? session.model ?? undefined);
  if (nextModel !== rowModel) {
    return;
  }
  const nextEffort = normalizeGrokReasoningEffort(payload.grokReasoningEffort);

  const { count, oldest } = countIdlePrewarmedRunners();
  if (count >= MAX_PREWARMED_RUNNERS && oldest) {
    const evicted = runnerHandles.get(oldest);
    if (evicted) {
      clearStopFallbackTimer(evicted);
      userStoppedRunnerHandles.add(evicted.handle);
      evicted.handle.abort();
      runnerHandles.delete(oldest);
    }
  }

  if (isDev()) {
    console.log('[Runner Prewarm] grok', { sessionId, model: nextModel, effort: nextEffort });
  }

  startRunner(
    mainWindow,
    session,
    '', // empty prompt — creates the ACP session without dispatching a turn
    session.grok_session_id ?? undefined,
    undefined,
    'grok',
    nextModel,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    normalizeGrokPermissionMode(payload.grokPermissionMode) ?? undefined,
    nextEffort ?? undefined,
    undefined,
    undefined,
    null,
    undefined,
    null,
    false,
    true // prewarmRunner
  );
  // Speculative runners are reaped on an idle TTL — without the sweeper a
  // grok prewarm the user never sends to would hold its process until quit.
  ensureClaudeRunnerReaper();
}

// 预热 Claude runner(P3):在用户开始输入时投机启动 CLI,把 spawn +
// settings/插件加载 + MCP 连接的冷启动成本移出首条消息的关键路径。
async function handleRunnerPrewarm(
  mainWindow: BrowserWindow,
  payload: import('../shared/types').RunnerPrewarmPayload
): Promise<void> {
  const sessionId = payload.sessionId?.trim();
  if (!sessionId) return;

  const initial = sessions.getSession(sessionId);
  if (!initial) return;
  const prewarmProvider = initial.provider || 'claude';
  // The composer can carry an unsaved provider switch. The send routes on the
  // payload's provider, so warming the row's would be aborted on the first
  // send — a wasted spawn on top of the cold start it was meant to hide.
  if (payload.provider && payload.provider !== prewarmProvider) return;
  // Claude and Grok only. Both pay a cold start the user waits on (CLI boot /
  // ACP initialize + session/new); the rest either boot cheaply or have
  // lifecycles a speculative session would disturb.
  if (prewarmProvider !== 'claude' && prewarmProvider !== 'grok') return;
  // External Claude sessions are read-only; never spawn for them.
  if (initial.session_origin === 'claude_remote') return;
  if (initial.status === 'running') return;
  if (runnerHandles.has(sessionId)) return;

  if (prewarmProvider === 'grok') {
    await prewarmGrokRunner(mainWindow, sessionId, payload);
    return;
  }

  // History-bootstrap guard: a session WITH recorded history but WITHOUT a
  // live claude_session_id relies on the send path's
  // bootstrapClaudeSessionFromHistory fall-through. A prewarmed entry would
  // short-circuit that path and the model would answer with empty context —
  // silent data loss. Skip those sessions entirely.
  const resumeCandidate = initial.claude_session_id ?? undefined;
  if (!resumeCandidate && sessions.getSessionHistory(sessionId).length > 0) {
    return;
  }

  const runtimeStatus = await getClaudeRuntimeStatusCached(payload.model || null);
  if (!runtimeStatus.ready) return;

  // ── SYNC re-check. The await above yielded; a real send may have started a
  // runner for this session in the meantime, and startRunner unconditionally
  // aborts an existing entry — prewarming now would KILL the user's live
  // turn. Nothing below this line may await before startRunner.
  const session = sessions.getSession(sessionId);
  if (!session || session.status === 'running') return;
  if (runnerHandles.has(sessionId)) return;
  const resumeSessionId = session.claude_session_id ?? undefined;
  if (!resumeSessionId && resumeCandidate) {
    // claude_session_id was cleared while we awaited (history sanitize) —
    // the bootstrap guard above no longer holds. Bail.
    return;
  }

  // Cap the speculative fleet: each prewarmed runner is a full CLI process
  // tree with every global MCP server. Evict the oldest prewarmed entry
  // (never a real warm runner) to make room.
  const { count, oldest } = countIdlePrewarmedRunners();
  if (count >= MAX_PREWARMED_RUNNERS && oldest) {
    const evicted = runnerHandles.get(oldest);
    if (evicted) {
      clearStopFallbackTimer(evicted);
      // Quarantine the handle before aborting: if this booting prewarm ever
      // emits a late message (e.g. an init racing the abort) after a real
      // runner has taken over that session, the onMessage stale-handle guard
      // must drop it so it can't overwrite the live runner's session id/model.
      // (A promptless prewarm emits no init today — this is a hard invariant,
      // not a live race.)
      userStoppedRunnerHandles.add(evicted.handle);
      evicted.handle.abort();
      runnerHandles.delete(oldest);
    }
  }

  // Merge payload over the session row with the SAME expressions the
  // session.continue path uses (7849-7866) — the reuse check compares the
  // entry's normalized values against merged-and-normalized send payloads,
  // and any asymmetry here turns the prewarm into a net loss (abort + second
  // cold start on the first real send).
  const nextModel = normalizeModel(payload.model ?? session.model ?? undefined);
  const nextBetas = normalizeBetas(payload.betas ?? parseStoredBetas(session.betas));
  const previousAccessMode = normalizeClaudeAccessMode(session.claude_access_mode);
  const nextAccessMode = normalizeClaudeAccessMode(payload.claudeAccessMode || previousAccessMode);
  const previousExecutionMode = normalizeClaudeExecutionMode(
    session.claude_execution_mode,
    previousAccessMode
  );
  const nextExecutionMode = normalizeClaudeExecutionMode(
    payload.claudeExecutionMode || previousExecutionMode,
    nextAccessMode
  );
  const nextReasoningEffort = normalizeClaudeReasoningEffort(
    payload.claudeReasoningEffort || normalizeClaudeReasoningEffort(session.claude_reasoning_effort)
  );

  // The send-path reuse check compares model / betas against the SESSION ROW
  // (not the runner entry — unlike access/execution/effort, which read the
  // entry). So if the composer carries an unsaved change to either, the first
  // real send would see it as a change and abort this prewarmed runner, paying
  // a wasted spawn on top of the cold start. Skip prewarm entirely in that
  // case — the send then cold-starts exactly once, as it would with no
  // prewarm. Uses the same comparators the reuse check uses so the two
  // decisions stay symmetric.
  const rowModel = normalizeModel(session.model ?? undefined);
  const rowBetas = normalizeBetas(parseStoredBetas(session.betas));
  const configDivergesFromRow =
    !isSameClaudeModelSelection(nextModel, rowModel) ||
    JSON.stringify(nextBetas || []) !== JSON.stringify(rowBetas || []);
  if (configDivergesFromRow) {
    return;
  }

  if (isDev()) {
    console.log('[Runner Prewarm]', {
      sessionId,
      hasResume: Boolean(resumeSessionId),
      model: nextModel,
    });
  }

  startRunner(
    mainWindow,
    session,
    '', // empty prompt — boots the CLI without dispatching a turn
    resumeSessionId,
    undefined,
    'claude',
    nextModel,
    nextBetas,
    nextAccessMode,
    nextExecutionMode,
    nextReasoningEffort,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    null,
    undefined,
    null,
    false,
    true // prewarmRunner
  );
}

// 获取会话历史
function handleSessionHistory(mainWindow: BrowserWindow, sessionId: string, replyOnly = false): void {
  const emit = replyOnly ? sendSessionReply : broadcast;
  const session = sessions.getSession(sessionId);
  if (!session) {
    emit(mainWindow, {
      type: 'runner.error',
      payload: { message: 'Unknown session', sessionId },
    });
    return;
  }

  void (async () => {
    const unifiedSession = toUnifiedSessionRecord(session);
    const source = getHistorySourceForSession(unifiedSession);
    const page = await loadVisibleSessionHistoryPage(session, source, unifiedSession, null, 100);
    const messages = page.messages;
    const finalMessages =
      session.provider === 'claude' && session.session_origin === 'aegis'
        ? [
            ...sanitizeStoredClaudeHistoryPage(sessionId, messages),
            // Prompts sent into the busy runner that the CLI has not taken
            // yet: shown at the end, as when they were sent.
            ...deferredClaudePromptsOf(sessionId),
          ]
        : messages;

    emit(mainWindow, {
      type: 'session.history',
      payload: {
        sessionId,
        status: session.status as SessionInfo['status'],
        messages: finalMessages,
        codexThreadId: session.provider === 'codex' ? session.codex_session_id ?? null : undefined,
        cursor: page.cursor,
        hasMore: page.hasMore,
      },
    });
  })().catch((error) => {
    emit(mainWindow, {
      type: 'runner.error',
      payload: {
        message: error instanceof Error ? error.message : 'Failed to load session history.',
        sessionId,
      },
    });
  });
}

// 停止会话
function hardStopClaudeRunner(sessionId: string, entry: RunnerEntry): void {
  if (runnerHandles.get(sessionId) !== entry) return;
  clearStopFallbackTimer(entry);
  entry.handle.abort();
  runnerHandles.delete(sessionId);
}

/**
 * A soft stop failed to reconcile — `interrupt()` rejected, or the
 * interrupted turn's result never landed within the fallback window. Only
 * hard-abort silently when every in-flight turn is a stopped one; a follow-up
 * turn the user dispatched after the stop shares this runner and must never
 * be killed quietly. While a follow-up is live the fallback re-arms (keeping
 * the stop attribution so a slow interrupted result still maps to idle), and
 * once the escalation budget is spent — the serial stream is wedged and the
 * queued follow-up can never complete — it reclaims the runner and SURFACES
 * the failure so the session never sticks on 'running' with no way out.
 */
function resolveStopFallback(mainWindow: BrowserWindow, sessionId: string, entry: RunnerEntry): void {
  if (runnerHandles.get(sessionId) !== entry) return;
  const attempt = (entry.stopFallbackAttempts ?? 0) + 1;
  entry.stopFallbackAttempts = attempt;
  const action = resolveStopFallbackAction(stopStateOf(entry), attempt);
  switch (action) {
    case 'stand-down':
      clearStopFallbackTimer(entry);
      entry.stopFallbackAttempts = undefined;
      return;
    case 'hard-abort':
      // Nothing live on this runner: the stop already reported 'idle'.
      hardStopClaudeRunner(sessionId, entry);
      return;
    case 're-arm':
      clearStopFallbackTimer(entry);
      entry.stopFallbackTimer = setTimeout(
        () => resolveStopFallback(mainWindow, sessionId, entry),
        STOP_INTERRUPT_FALLBACK_MS
      );
      entry.stopFallbackTimer.unref?.();
      return;
    case 'reclaim-and-surface': {
      hardStopClaudeRunner(sessionId, entry);
      const session = sessions.getSession(sessionId);
      sessions.updateSessionStatus(sessionId, 'error');
      broadcast(mainWindow, {
        type: 'session.status',
        payload: {
          sessionId,
          status: 'error',
          scope: normalizeSessionScope(session?.conversation_scope),
          agentId: session?.agent_id || null,
          hiddenFromThreads: session?.hidden_from_threads === 1,
        },
      });
      broadcast(mainWindow, {
        type: 'runner.error',
        payload: {
          message:
            'The stopped turn never finished shutting down, so the runner was closed before your queued message could run. Please send it again.',
          sessionId,
        },
      });
      return;
    }
  }
}

/** How long to wait for an interrupted turn's result before hard-aborting. */
const STOP_INTERRUPT_FALLBACK_MS = 8_000;

function finishComputerUseUi(mainWindow: BrowserWindow, sessionId: string): void {
  // Clear live + detached in one renderer update before closing the child
  // window. Closing the preview first emits computerUse.preview(open:false)
  // while live is still set, which docks the HUD back into the chat.
  broadcast(mainWindow, {
    type: 'computerUse.stopped',
    payload: { sessionId },
  });
  clearComputerUseLive(sessionId);
}

function stopComputerUseSession(mainWindow: BrowserWindow, sessionId: string): void {
  const gateway = getComputerUseGateway();
  const session = sessions.getSession(sessionId);
  if (!session) return;
  if (gateway && session.provider !== 'codex') {
    gateway.stopForTurn(sessionId, session.status === 'running');
    finishComputerUseUi(mainWindow, sessionId);
    return;
  }
  handleSessionStop(mainWindow, sessionId);
}

function handleSessionStop(mainWindow: BrowserWindow, sessionId: string, silent = false): void {
  // A message of this task is between being shown and being sent: it is not sent.
  if (sessionDispatchLeases.has(sessionId)) stoppedDispatches.add(sessionId);
  const session = sessions.getSession(sessionId);
  const entry = runnerHandles.get(sessionId);
  const isSilentStop =
    silent ||
    entry?.silentHandoff === true ||
    (session?.session_role === 'main' && isMainBotHandingOff(sessionId));
  if (!isSilentStop) {
    finishComputerUseUi(mainWindow, sessionId);
  } else {
    clearComputerUseLive(sessionId);
  }
  finishBrowserUseTurn(browserManager, sessionId);
  getComputerUseGateway()?.forgetSession(sessionId, 'stop');
  // Stop-cascade: stopping the parent also stops every delegated agent
  // running under it (their runners are separate entries keyed by their
  // hidden execution session ids).
  stopDelegationsForParent(sessionId);
  let softStopped = false;
  if (entry) {
    const turnDone = entry.onTurnDone;
    entry.onTurnDone = undefined;
    turnDone?.('idle');
    const canSoftInterrupt =
      !isSilentStop &&
      entry.provider === 'claude' &&
      typeof entry.handle.interrupt === 'function' &&
      (entry.inFlightTurns ?? 0) > 0;
    // A stopped handle may finish tearing down only after it has been
    // replaced; remember it so its late onError noise stays silent.
    userStoppedRunnerHandles.add(entry.handle);
    softStopped = canSoftInterrupt;

    // Codex two-phase stop (P0-6): request the interrupt and settle on the
    // provider's confirmation ('turn/completed(interrupted)') instead of
    // pretending the turn stopped the moment the button was clicked.
    // A silent handoff timeout is tearing down the outgoing provider's thread,
    // so it hard-aborts quietly without broadcasting 'stopping' or persisting
    // an unconfirmed-stop warning message in chat.
    const canCodexTwoPhase =
      !isSilentStop &&
      isTwoPhaseStopProvider(entry.provider) &&
      typeof entry.handle.interruptAndSettle === 'function' &&
      !stoppingCodexSessions.has(sessionId);
    if (canCodexTwoPhase) {
      const stopHandle = entry.handle;
      const settlePromise = stopHandle.interruptAndSettle!();
      stoppingCodexSessions.set(sessionId, { handle: stopHandle, settlePromise });

      // Pending permission promises resolve as a clean deny (the provider
      // declines+dismisses its own pending approvals at settle).
      const codexState = sessionStates.get(sessionId);
      if (codexState) {
        for (const [, pending] of codexState.pendingPermissions) {
          pending.resolve({ behavior: 'deny', message: 'The user stopped this turn.' });
        }
        codexState.pendingPermissions.clear();
      }

      // Broadcast-only 'stopping' — the DB stays 'running' until settle
      // (persisting it would open git/workspace gates mid-turn and strand
      // the session after a crash; the boot sweep only resets 'running').
      broadcast(mainWindow, {
        type: 'session.status',
        payload: {
          sessionId,
          status: 'stopping',
          hiddenFromThreads: session?.hidden_from_threads === 1,
        },
      });

      void settlePromise.then(({ confirmed }) => {
        stoppingCodexSessions.delete(sessionId);
        // The settled runner is done on every exit path below (initiator,
        // replacement-live, or entry already deleted) — detach it so its
        // event listener can't linger and auto-deny the replacement
        // runner's permission requests via the stale-handle guard.
        stopHandle.detach?.();
        // Retire the runner entry (staleness-guarded: a replacement runner
        // may already own this session key).
        const currentEntry = runnerHandles.get(sessionId);
        const isStopInitiator = currentEntry?.handle === stopHandle;
        if (isStopInitiator) {
          clearStopFallbackTimer(currentEntry);
          runnerHandles.delete(sessionId);
        } else if (currentEntry) {
          // A replacement is live — do not touch its status. The stop of the
          // old turn is complete as far as this session is concerned.
          return;
        }

        sessions.updateSessionStatus(sessionId, 'idle');
        broadcast(mainWindow, {
          type: 'session.status',
          payload: {
            sessionId,
            status: 'idle',
            hiddenFromThreads: sessions.getSession(sessionId)?.hidden_from_threads === 1,
          },
        });

        if (!confirmed) {
          const providerLabel = entry.provider === 'kimi' ? 'Kimi' : entry.provider === 'codex' ? 'Codex' : 'The agent';
          const warning = buildLocalAssistantMessage(
            `${providerLabel} did not confirm the stop; the turn may still be finishing server-side.`
          );
          sessions.addMessage(sessionId, warning);
          broadcast(mainWindow, {
            type: 'stream.message',
            payload: { sessionId, message: warning },
          });
        }
      });
      return;
    }

    if (canSoftInterrupt) {
      // A prompt still being prepared (async attachment reads) must never
      // start a turn after the stop: drop it before it reaches the input
      // queue and remove it from the turn accounting — a cancelled prompt
      // never produces a result the reconcile bookkeeping could wait for.
      // The prompt FIFO is trimmed in lockstep: cancelled prompts are the
      // most recent dispatches (the tail), and leaving them would skew the
      // per-result shift against inFlightTurns, misattributing every later
      // turn's slash-failure prompt.
      const cancelledPrompts = entry.handle.cancelPendingPrompts?.() ?? 0;
      if (cancelledPrompts > 0) {
        entry.inFlightTurns = Math.max(0, (entry.inFlightTurns ?? 0) - cancelledPrompts);
        entry.pendingTurnPrompts?.splice(-cancelledPrompts);
      }
      if ((entry.inFlightTurns ?? 0) === 0) {
        // Everything the stop caught was still being prepared — nothing
        // reached the CLI, so there is no turn to interrupt and no result
        // to await. The runner stays warm and idle for the next send.
        clearStopFallbackTimer(entry);
        entry.stoppedTurns = undefined;
        entry.stopFallbackAttempts = undefined;
        entry.lastTurnEndedAt = Date.now();
        // A cancelled-before-dispatch turn produces no result, so close its
        // latency window here — otherwise it stays half-open and blocks every
        // later measurement for the session.
        if (entry.provider === 'claude') {
          clearClaudeTurnMetrics(sessionId);
        }
      } else {
        // Soft stop: interrupt the in-flight turn but keep the runner (and
        // its warm context) alive so the next send skips the cold respawn.
        // The interrupted turn still emits a result; the stopped-turn count
        // makes the result handler report 'idle' instead of an error.
        // Failures to reconcile go through resolveStopFallback, which never
        // silently destroys a runner that carries a live follow-up turn.
        entry.stoppedTurns = markTurnsStopped(stopStateOf(entry));
        entry.stopFallbackAttempts = undefined;
        // The runner's Stop also takes back the steers still queued behind
        // the live turn (cancelled before the interrupt, in this tick); they
        // settle from the CLI's own frames (settleWithdrawnClaudePrompts).
        const stopTurn = entry.handle.stopTurn ?? entry.handle.interrupt!;
        stopTurn().catch(() => resolveStopFallback(mainWindow, sessionId, entry));
        if (entry.stopFallbackTimer) {
          clearTimeout(entry.stopFallbackTimer);
        }
        entry.stopFallbackTimer = setTimeout(
          () => resolveStopFallback(mainWindow, sessionId, entry),
          STOP_INTERRUPT_FALLBACK_MS
        );
        entry.stopFallbackTimer.unref?.();
      }
    } else {
      clearStopFallbackTimer(entry);
      entry.handle.abort();
      runnerHandles.delete(sessionId);
      // Hard abort: no result is coming for any open latency window on this
      // session — close it so it can't wedge later measurements.
      if (entry.provider === 'claude') {
        clearClaudeTurnMetrics(sessionId);
      }
    }
  }

  // Settle all pending permissions. On the soft-stop path the runner stays
  // alive, so the awaited promise must RESOLVE as a clean deny: the SDK's
  // canUseTool consumes it and answers the CLI's permission control request,
  // and interrupt() then ends the turn without an error. A rejection would
  // instead surface through the SDK as an error control response — teardown
  // noise the warm runner (and any queued follow-up) must not eat. Rejection
  // stays only on the hard-abort path, where the process dies anyway.
  const state = sessionStates.get(sessionId);
  if (state) {
    for (const [, pending] of state.pendingPermissions) {
      if (softStopped) {
        pending.resolve({ behavior: 'deny', message: 'The user stopped this turn.' });
      } else {
        pending.reject(new Error('Session aborted'));
      }
    }
    state.pendingPermissions.clear();
  }

  // 更新状态为 idle（stop 不算 error）
  sessions.updateSessionStatus(sessionId, 'idle');
  settleWorkflowTurn(sessionId, 'stopped', undefined, isSilentStop ? { handoff: true } : undefined);

  if (!isSilentStop) {
    broadcast(mainWindow, {
      type: 'session.status',
      payload: {
        sessionId,
        status: 'idle',
        hiddenFromThreads: session?.hidden_from_threads === 1,
      },
    });
  }
}

// 删除会话
function handleSessionDelete(mainWindow: BrowserWindow, sessionId: string): void {
  finishBrowserUseTurn(browserManager, sessionId);
  getComputerUseGateway()?.forgetSession(sessionId, 'deleted');
  forgetComputerUseMcpSession(sessionId);
  const session = sessions.getSession(sessionId);
  if (session?.session_origin === 'claude_remote') {
    broadcast(mainWindow, {
      type: 'runner.error',
      payload: { message: 'External Claude sessions are read-only in Aegis.', sessionId },
    });
    return;
  }
  forgetBrowserUseApprovals(sessionId);
  browserManager.closeChat(sessionId);
  // The session's terminals go with it: shells, what runs in them, and their history.
  terminalManager.closeOwner(sessionId);
  void releaseSessionDevices(sessionId).catch(() => {});
  void forgetBrowserUseScreenshots(sessionId).catch(() => {});

  // 先停止运行中的会话
  const entry = runnerHandles.get(sessionId);
  if (entry) {
    const turnDone = entry.onTurnDone;
    entry.onTurnDone = undefined;
    turnDone?.('idle');
    clearStopFallbackTimer(entry);
    entry.handle.abort();
    runnerHandles.delete(sessionId);
  }

  // 清理状态
  sessionStates.delete(sessionId);
  clearClaudeTurnMetrics(sessionId);

  // 删除数据库记录
  sessions.deleteSession(sessionId);
  noteBotSessionDeleted(sessionId);
  deleteSessionDesigns(sessionId);
  trackTaskPowerState(sessionId, false);
  removeClaudeGoalState(sessionId);

  // worktree 回收（clean 且无其它 session 引用才回收，dirty 保留）
  if (session?.worktree_path) {
    void recycleSessionWorktree(session);
  }

  // 广播删除事件（幂等）
  clearComputerUseLive(sessionId);
  broadcast(mainWindow, {
    type: 'session.deleted',
    payload: { sessionId },
  });
}

// 处理权限响应
function handlePermissionResponse(
  payload: PermissionResponsePayload
): boolean {
  const { sessionId, toolUseId, result } = payload;

  const state = sessionStates.get(sessionId);
  if (!state) return false;

  const pending = state.pendingPermissions.get(toolUseId);
  if (pending) {
    pending.resolve(result);
    state.pendingPermissions.delete(toolUseId);
    return true;
  }
  return false;
}

// 获取 MCP 配置（返回全局和项目级分开，同时包含 Codex 的 MCP 配置）
function handleMcpGetConfig(mainWindow: BrowserWindow, projectPath?: string): void {
  const globalServers = getGlobalMcpServers();
  const projectServers = projectPath ? getProjectMcpServers(projectPath) : {};
  const codexGlobalServers = getCodexMcpServers();
  const opencodeGlobalServers = getOpencodeMcpServers();
  const opencodeProjectServers = projectPath ? getOpencodeProjectMcpServers(projectPath) : {};
  const kimiGlobalServers = getKimiMcpServers();
  const kimiProjectServers = projectPath ? getKimiProjectMcpServers(projectPath) : {};
  const qoderGlobalServers = getQoderMcpServers();
  const bubbleGlobalServers = getBubbleMcpServers();
  const deepseekGlobalServers = getDeepseekGlobalMcpServers();
  const deepseekProjectServers = projectPath ? getDeepseekProjectMcpServers(projectPath) : {};

  // 合并用于向后兼容
  const mergedServers = { ...globalServers, ...projectServers };

  broadcast(mainWindow, {
    type: 'mcp.config',
    payload: {
      servers: mergedServers,  // 向后兼容
      globalServers,
      projectServers,
      codexGlobalServers,
      opencodeGlobalServers,
      opencodeProjectServers,
      kimiGlobalServers,
      kimiProjectServers,
      qoderGlobalServers,
      bubbleGlobalServers,
      deepseekGlobalServers,
      deepseekProjectServers,
    },
  });
}

// 保存 MCP 配置
function handleMcpSaveConfig(
  mainWindow: BrowserWindow,
  payload: {
    servers?: Record<string, McpServerConfig>;
    globalServers?: Record<string, McpServerConfig>;
    projectServers?: Record<string, McpServerConfig>;
    codexGlobalServers?: Record<string, McpServerConfig>;
    opencodeGlobalServers?: Record<string, McpServerConfig>;
    opencodeProjectServers?: Record<string, McpServerConfig>;
    kimiGlobalServers?: Record<string, McpServerConfig>;
    kimiProjectServers?: Record<string, McpServerConfig>;
    qoderGlobalServers?: Record<string, McpServerConfig>;
    bubbleGlobalServers?: Record<string, McpServerConfig>;
    deepseekGlobalServers?: Record<string, McpServerConfig>;
    deepseekProjectServers?: Record<string, McpServerConfig>;
    projectPath?: string;
  }
): void {
  // A file Aegis refused to write (unparseable, unwritable) is reported back
  // so the settings page can say so instead of only logging it here.
  const saveErrors: string[] = [];
  const noteSaveError = (label: string, error: unknown) => {
    console.warn(`Failed to save ${label} MCP servers:`, error);
    saveErrors.push(error instanceof Error ? error.message : String(error));
  };

  // 保存 Claude 全局配置
  let claudeMcpChanged = false;
  const claudeGlobalServers = payload.globalServers ?? payload.servers; // servers：向后兼容
  if (claudeGlobalServers !== undefined) {
    try {
      saveMcpServers(claudeGlobalServers);
      claudeMcpChanged = true;
    } catch (error) {
      noteSaveError('Claude', error);
    }
  }

  // 保存 Claude 项目级配置
  if (payload.projectPath && payload.projectServers !== undefined) {
    try {
      saveProjectMcpServers(payload.projectPath, payload.projectServers);
      claudeMcpChanged = true;
    } catch (error) {
      noteSaveError('Claude project', error);
    }
  }

  if (claudeMcpChanged) {
    // Live runners spawned their MCP children from the previous config;
    // retire them so the next turn connects to the updated servers.
    flushClaudeRunners();
  }

  // 保存 Aegis 专用的 Codex MCP 配置（不修改 ~/.codex/config.toml）
  if (payload.codexGlobalServers !== undefined) {
    try {
      saveCodexMcpServers(payload.codexGlobalServers);
    } catch (error) {
      noteSaveError('Codex', error);
    }
  }

  // 保存 OpenCode 全局配置（写入 ~/.config/opencode/opencode.json）
  if (payload.opencodeGlobalServers !== undefined) {
    try {
      // Browser Use reaches OpenCode through Aegis's own server config;
      // never persist the reserved name in the user's opencode.json.
      const incoming = { ...payload.opencodeGlobalServers };
      delete incoming[BROWSER_USE_SERVER_NAME];
      saveOpencodeMcpServers(incoming);
    } catch (error) {
      noteSaveError('OpenCode', error);
    }
  }

  // 保存 OpenCode 项目级配置（写入 <项目根>/opencode.json）
  if (payload.projectPath && payload.opencodeProjectServers !== undefined) {
    try {
      saveOpencodeProjectMcpServers(payload.projectPath, payload.opencodeProjectServers);
    } catch (error) {
      noteSaveError('OpenCode project', error);
    }
  }

  // 保存 Kimi 全局配置（写入 ~/.kimi/mcp.json）
  if (payload.kimiGlobalServers !== undefined) {
    try {
      saveKimiMcpServers(payload.kimiGlobalServers);
    } catch (error) {
      noteSaveError('Kimi', error);
    }
  }

  // 保存 Kimi 项目级配置（写入 <项目根>/.kimi-code/mcp.json）
  if (payload.projectPath && payload.kimiProjectServers !== undefined) {
    try {
      saveKimiProjectMcpServers(payload.projectPath, payload.kimiProjectServers);
    } catch (error) {
      noteSaveError('Kimi project', error);
    }
  }

  // 保存 Qoder 全局配置（写入 ~/.qoder/mcp.json）
  if (payload.qoderGlobalServers !== undefined) {
    try {
      // Browser Use reaches Qoder in-process per session; never persist the
      // reserved name in its global config.
      const incoming = { ...payload.qoderGlobalServers };
      delete incoming[BROWSER_USE_SERVER_NAME];
      saveQoderMcpServers(incoming);
    } catch (error) {
      noteSaveError('Qoder', error);
    }
  }

  // 保存 Bubble 全局配置（写入 ~/.bubble/settings.json 的 mcpServers 块）
  if (payload.bubbleGlobalServers !== undefined) {
    try {
      // Browser Use reaches Bubble as a per-session host tool; never persist
      // the reserved name in its global settings.
      const incoming = { ...payload.bubbleGlobalServers };
      delete incoming[BROWSER_USE_SERVER_NAME];
      saveBubbleMcpServers(incoming);
    } catch (error) {
      noteSaveError('Bubble', error);
    }
  }

  let deepseekMcpChanged = false;
  if (payload.deepseekGlobalServers !== undefined) {
    // Browser Use is injected into DeepSeek's temporary runtime config with a
    // session capability. Never persist the app bearer token in global config.
    const incoming = { ...payload.deepseekGlobalServers };
    delete incoming[BROWSER_USE_SERVER_NAME];
    saveDeepseekGlobalMcpServers(incoming);
    deepseekMcpChanged = true;
  }
  if (payload.projectPath && payload.deepseekProjectServers !== undefined) {
    // The loopback browser endpoint is app-owned and global. Never let a
    // project entry with the reserved name shadow its fresh port/token.
    const incoming = { ...payload.deepseekProjectServers };
    delete incoming[BROWSER_USE_SERVER_NAME];
    saveDeepseekProjectMcpServers(payload.projectPath, incoming);
    deepseekMcpChanged = true;
  }
  if (deepseekMcpChanged) {
    flushDeepseekRunners();
  }

  // 返回更新后的配置
  const globalServers = getGlobalMcpServers();
  const projectServers = payload.projectPath ? getProjectMcpServers(payload.projectPath) : {};
  const codexGlobalServers = getCodexMcpServers();
  const opencodeGlobalServers = getOpencodeMcpServers();
  const opencodeProjectServers = payload.projectPath ? getOpencodeProjectMcpServers(payload.projectPath) : {};
  const kimiGlobalServers = getKimiMcpServers();
  const kimiProjectServers = payload.projectPath ? getKimiProjectMcpServers(payload.projectPath) : {};
  const qoderGlobalServers = getQoderMcpServers();
  const bubbleGlobalServers = getBubbleMcpServers();
  const deepseekGlobalServers = getDeepseekGlobalMcpServers();
  const deepseekProjectServers = payload.projectPath
    ? getDeepseekProjectMcpServers(payload.projectPath)
    : {};

  broadcast(mainWindow, {
    type: 'mcp.config',
    payload: {
      servers: globalServers,
      globalServers,
      projectServers,
      codexGlobalServers,
      opencodeGlobalServers,
      opencodeProjectServers,
      kimiGlobalServers,
      kimiProjectServers,
      qoderGlobalServers,
      bubbleGlobalServers,
      deepseekGlobalServers,
      deepseekProjectServers,
      ...(saveErrors.length > 0 ? { saveErrors } : {}),
    },
  });
}

function handleSkillsList(mainWindow: BrowserWindow, projectPath?: string): void {
  broadcast(mainWindow, {
    type: 'skills.list',
    payload: listClaudeSkills(projectPath),
  });
}

// 切换会话置顶状态
function handleSessionTogglePin(
  mainWindow: BrowserWindow,
  payload: { sessionId: string }
): void {
  const newPinned = sessions.toggleSessionPinned(payload.sessionId);
  broadcast(mainWindow, {
    type: 'session.pinned',
    payload: { sessionId: payload.sessionId, pinned: newPinned },
  });
}

// 文件夹列表
function handleFolderList(mainWindow: BrowserWindow): void {
  const folders = folderConfig.listFolders();
  broadcast(mainWindow, {
    type: 'folder.list',
    payload: { folders },
  });
}

// 创建文件夹
function handleFolderCreate(
  mainWindow: BrowserWindow,
  payload: { path: string; displayName?: string }
): void {
  try {
    folderConfig.createFolder(payload.path, payload.displayName);
    broadcastFolderChanged(mainWindow);
  } catch (error) {
    broadcast(mainWindow, {
      type: 'runner.error',
      payload: { message: `Failed to create folder: ${String(error)}` },
    });
  }
}

// 更新文件夹
function handleFolderUpdate(
  mainWindow: BrowserWindow,
  payload: { path: string; updates: Partial<FolderConfig> }
): void {
  try {
    folderConfig.updateFolder(payload.path, payload.updates);
    broadcastFolderChanged(mainWindow);
  } catch (error) {
    broadcast(mainWindow, {
      type: 'runner.error',
      payload: { message: `Failed to update folder: ${String(error)}` },
    });
  }
}

// 删除文件夹
function handleFolderDelete(
  mainWindow: BrowserWindow,
  payload: { path: string }
): void {
  try {
    folderConfig.deleteFolder(payload.path);
    // 清除该文件夹下所有 session 的文件夹路径
    sessions.clearSessionsFolderPath(payload.path);
    broadcastFolderChanged(mainWindow);
    // 重新发送 session 列表以更新 folderPath
    handleSessionList(mainWindow);
  } catch (error) {
    broadcast(mainWindow, {
      type: 'runner.error',
      payload: { message: `Failed to delete folder: ${String(error)}` },
    });
  }
}

// 移动/重命名文件夹
function handleFolderMove(
  mainWindow: BrowserWindow,
  payload: { oldPath: string; newPath: string }
): void {
  try {
    const { oldPaths, newPaths } = folderConfig.moveFolder(payload.oldPath, payload.newPath);
    // 更新 session 的文件夹路径
    for (let i = 0; i < oldPaths.length; i++) {
      sessions.updateSessionsInFolder(oldPaths[i], newPaths[i]);
    }
    broadcastFolderChanged(mainWindow);
    // 重新发送 session 列表以更新 folderPath
    handleSessionList(mainWindow);
  } catch (error) {
    broadcast(mainWindow, {
      type: 'runner.error',
      payload: { message: `Failed to move folder: ${String(error)}` },
    });
  }
}

// 设置 session 文件夹
function handleSessionSetFolder(
  mainWindow: BrowserWindow,
  payload: { sessionId: string; folderPath: string | null }
): void {
  try {
    // 如果设置了文件夹路径，确保文件夹存在
    if (payload.folderPath) {
      folderConfig.ensureFolderExists(payload.folderPath);
    }
    sessions.updateSessionFolderPath(payload.sessionId, payload.folderPath);
    broadcast(mainWindow, {
      type: 'session.folderChanged',
      payload: { sessionId: payload.sessionId, folderPath: payload.folderPath },
    });
    // 如果创建了新文件夹，广播文件夹变更
    if (payload.folderPath) {
      broadcastFolderChanged(mainWindow);
    }
  } catch (error) {
    broadcast(mainWindow, {
      type: 'runner.error',
      payload: { message: `Failed to set session folder: ${String(error)}` },
    });
  }
}

// 设置 session 所属 channel
function handleSessionSetChannel(
  mainWindow: BrowserWindow,
  payload: { sessionId: string; channelId: string }
): void {
  try {
    const channelId = normalizeWorkspaceChannelId(payload.channelId);
    sessions.updateSessionChannelId(payload.sessionId, channelId);
    broadcast(mainWindow, {
      type: 'session.channelChanged',
      payload: { sessionId: payload.sessionId, channelId },
    });
  } catch (error) {
    broadcast(mainWindow, {
      type: 'runner.error',
      payload: { message: `Failed to set session channel: ${String(error)}` },
    });
  }
}

// The composer's Claude permission picker, changed without a send. A live
// runner switches its SDK query now (mid-turn included) and reports back
// through onClaudeExecutionModeChange, which persists and broadcasts the
// mode; its handle entry is updated so the next send reuses it instead of
// respawning for config drift. Without a live runner the row alone changes:
// the next turn spawns with it. Nothing is broadcast here — the renderer
// already shows the pick — so a turn-end status (which carries the stored
// mode) no longer reverts it.
async function handleSessionSetClaudeMode(
  mainWindow: BrowserWindow,
  payload: Extract<ClientEvent, { type: 'session.setClaudeMode' }>['payload']
): Promise<void> {
  const session = sessions.getSession(payload.sessionId);
  if (!session || session.provider !== 'claude') return;
  const accessMode = normalizeClaudeAccessMode(payload.claudeAccessMode);
  const executionMode = normalizeClaudeExecutionMode(payload.claudeExecutionMode, accessMode);
  sessions.updateSessionClaudeAccessMode(payload.sessionId, accessMode);
  sessions.updateSessionClaudeExecutionMode(payload.sessionId, executionMode);
  const entry = runnerHandles.get(payload.sessionId);
  if (!entry || entry.provider !== 'claude' || !entry.handle.setClaudePermissionMode) return;
  try {
    await entry.handle.setClaudePermissionMode(accessMode, executionMode);
    if (runnerHandles.get(payload.sessionId) === entry) {
      entry.claudeAccessMode = accessMode;
      entry.claudeExecutionMode = executionMode;
    }
  } catch (error) {
    // The row holds the mode; the next send sees the drift and respawns.
    console.warn('[Session] live Claude permission switch failed:', error);
    broadcast(mainWindow, {
      type: 'runner.error',
      payload: { sessionId: payload.sessionId, message: `Permission mode applies to the next turn: ${String(error)}` },
    });
  }
}

function handleSessionSetTeam(
  mainWindow: BrowserWindow,
  payload: { sessionId: string; teamMode: SessionTeamMode; teamId?: string | null }
): void {
  try {
    const teamMode = normalizeSessionTeamMode(payload.teamMode);
    const teamId = teamMode === 'team' || teamMode === 'manual'
      ? payload.teamId?.trim() || null
      : null;
    sessions.updateSessionTeam(payload.sessionId, teamMode, teamId);
    broadcast(mainWindow, {
      type: 'session.teamChanged',
      payload: { sessionId: payload.sessionId, teamMode, teamId },
    });
  } catch (error) {
    broadcast(mainWindow, {
      type: 'runner.error',
      payload: { message: `Failed to set session team: ${String(error)}` },
    });
  }
}

// 广播文件夹变更
function broadcastFolderChanged(mainWindow: BrowserWindow): void {
  const folders = folderConfig.listFolders();
  broadcast(mainWindow, {
    type: 'folder.changed',
    payload: { folders },
  });
}

// 清理资源
export function cleanup(): void {
  disposeProjectTreeWatches();
  // Our Kimi browser-use entry would point at a dead port after quit.
  releaseBrowserUseKimiEntrySync();
  releaseKimiWidgetEntrySync();
  closeRemoteGateway();
  void closeFeishu();
  ipcMain.removeAllListeners('client-event');
  automationScheduler?.stop();
  automationScheduler = null;
  stopClaudeRunnerReaper();
  disposeTerminalTransportServer();
  disposeDelegateHttpServer();
  disposeSessionHttpServer();
  disposeTerminalRuntime();
  getComputerUseGateway()?.shutdownSync();
  disposeComputerUseMcpBridge();
  // 停止所有运行中的 runner
  for (const [, entry] of runnerHandles) {
    entry.handle.abort();
  }
  runnerHandles.clear();
  // The kimi server daemon is an HTTP child that won't die on stdio EOF like
  // ACP children — kill it synchronously here (only if we spawned it).
  try {
    const kimiAdapter = getProviderService().getAdapter('kimi') as
      | { killServerDaemonSync?: () => void }
      | null;
    kimiAdapter?.killServerDaemonSync?.();
  } catch {
    // provider service may not be initialized in some teardown paths
  }
  // The OpenCode server exits with our stdin, but a turn it is still running
  // would be resumed later by the user's background OpenCode service — so
  // interrupt such turns synchronously before quitting.
  getOpenCodeServeManager().interruptActiveExecutionsSync();
  sessionStates.clear();
  for (const [, entry] of localPreviewServers) {
    entry.server.close();
  }
  localPreviewServers.clear();

  // 关闭数据库
  sessions.close();
}
