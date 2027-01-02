import type { DirectoryReference } from './directory-references';
import type { DesignAddPlacement, DesignPage } from './design-types';
import type { ComputerUseGrantView, ComputerUseLiveFrame, ComputerUseMediaRef } from './computer-use';
import type { ReviewComment, ReviewCommentSide } from './review-comments';
export type { ReviewComment, ReviewCommentSide };
import type { DesignStyleRef } from './design-style-ref';
export type { DesignStyleRef };

// 共享类型定义（可导出）

// ===== 文件夹配置 =====
export interface FolderConfig {
  path: string;           // "Work/ProjectA"
  displayName?: string;
  color?: string;
  collapsed?: boolean;
  order: number;
}

export interface FolderConfigFile {
  version: number;
  folders: FolderConfig[];
}

export interface UiResumeState {
  activeSessionId: string | null;
  showNewSession: boolean;
  projectCwd: string | null;
  projectTreeCollapsed: boolean;
  projectPanelView: 'files' | 'changes';
  // Recursive tiling workspace layout (source of truth). Serialized PaneNode
  // tree + active leaf id; see src/ui/store/layout-tree.ts. Opaque here to keep
  // the shared types renderer-agnostic.
  schemaVersion?: number;
  workspaceLayout?: unknown;
  // Legacy two-pane fields (compat shadow; derived from workspaceLayout).
  chatLayoutMode?: 'single' | 'split';
  savedSplitVisible?: boolean;
  activePaneId?: 'primary' | 'secondary' | string;
  chatPanes?: {
    primary: { id: 'primary'; sessionId: string | null; surface?: 'chat' | 'terminal' };
    secondary: { id: 'secondary'; sessionId: string | null; surface?: 'chat' | 'terminal' };
  };
  chatSplitRatio?: number;
}

// MCP 服务器配置类型
export interface McpServerConfig {
  type?: 'stdio' | 'http' | 'sse';
  command?: string;
  args?: string[];
  url?: string;
  headers?: Record<string, string>;
  env?: Record<string, string>;
  /** Runtime-specific enable flag. Aegis persists the Codex value in its
   * private MCP catalog and applies DeepSeek values per harness composition. */
  enabled?: boolean;
}

// MCP 服务器状态
export interface McpServerStatus {
  name: string;
  status: 'connected' | 'failed' | 'pending';
  error?: string;
  /** Codex: the server needs a fresh OAuth login (mcpServer/oauth/login). */
  failureReason?: 'reauthenticationRequired';
  /** Which agent reported this status. Used to avoid cross-agent name collisions. */
  tool?: 'claude' | 'codex' | 'opencode' | 'kimi' | 'grok' | 'pi' | 'qoder' | 'bubble' | 'deepseek' | 'devin' | 'mimo' | 'minimax' | 'antigravity';
}

// Claude Skills 摘要
export interface ClaudeSkillSummary {
  name: string;
  title: string;
  description?: string;
  path: string;
  source: 'user' | 'project' | 'plugin';
}

/** One row of Claude Code's own model list. */
export interface ClaudeModelInfo {
  /** What the CLI takes as the model: an alias ('opus') or a model id. */
  id: string;
  /** The CLI's display name: 'Opus 5.5', or just 'Opus' when it cannot see the account. */
  label?: string;
  /** The model id an alias currently resolves to. */
  resolvedModel?: string;
}

export interface ClaudeModelConfig {
  defaultModel: string | null;
  options: string[];
  /** The rows of Claude Code's own model list. Absent when it did not answer. */
  listed?: ClaudeModelInfo[];
}

export type ClaudePermissionMode =
  | 'default'
  | 'acceptEdits'
  | 'bypassPermissions'
  | 'plan'
  | 'dontAsk'
  | 'auto';
export type ClaudeAccessMode = ClaudePermissionMode | 'fullAccess';
export type ClaudeExecutionMode = 'execute' | 'plan';
export type ClaudeReasoningEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type CodexExecutionMode = 'execute' | 'plan';
export type CodexPermissionMode = 'defaultPermissions' | 'auto' | 'fullAccess';
export type KimiPermissionMode = 'default' | 'plan' | 'auto' | 'yolo';
/**
 * Kimi thinking effort for the server runtime's per-prompt `thinking` field.
 * An OPEN per-model set validated server-side — k2.x models take on/off,
 * k3-class models take effort tiers (e.g. off/low/high/max per the model's
 * `support_efforts` metadata). Never whitelist tiers in code; the UI builds
 * its options from model metadata. Unset = the server's per-model default.
 */
export type KimiThinking = string;
export type GrokPermissionMode = 'default' | 'plan' | 'auto' | 'yolo';
export type GrokReasoningEffort = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';
/**
 * DeepSeek Harness sandbox mode, forwarded as DSH_PERMISSION_MODE to the ACP
 * server. workspace-write confines bash/fs to the session cwd and asks before
 * a wider retry; danger-full-access never asks.
 */
export type DeepseekPermissionMode = 'workspace-write' | 'danger-full-access';
/** DeepSeek Harness agent composition, matching the official Web UI presets. */
export type DeepseekAgentPreset = 'standard' | 'code' | 'minimal' | 'cordis';
/** DeepSeek Harness reasoning policy; forwarded as DSH_REASONING_EFFORT. */
export type DeepseekReasoningEffort = 'off' | 'low' | 'high' | 'max';
/**
 * Devin ACP session mode ids (`session/new` modes.availableModes). Applied
 * live via session/set_mode before every turn, so a switch never respawns.
 */
export type DevinPermissionMode = 'accept-edits' | 'smart' | 'ask' | 'plan' | 'bypass';
/**
 * MiMo Code ACP agent ids. `build` and `plan` are MiMo's own primary agents;
 * `ask` is a build agent with approval rules that Aegis injects through
 * MIMOCODE_CONFIG_CONTENT. Applied live via session/set_mode before every turn.
 */
export type MimoPermissionMode = 'ask' | 'build' | 'plan';
/**
 * MiniMax Code ACP: `default` (Ask), `auto` and `bypassPermissions` (Full
 * access) are the `permissionMode` config option; `plan` is the `plan`
 * session mode. Applied live before every turn.
 */
export type MinimaxPermissionMode = 'default' | 'auto' | 'bypassPermissions' | 'plan';
/**
 * Antigravity ACP session mode, by the id `agy acp` gives it (`default`,
 * `accept-edits`, `auto`, `plan` on agy 1.5). An open set: the modes on offer
 * come from agy itself, per session.
 */
export type AntigravityPermissionMode = string;
export type OpenCodePermissionMode = 'defaultPermissions' | 'plan' | 'fullAccess';
// Mirrors Bubble SDK's PermissionMode union (runTurn({ mode })).
export type BubblePermissionMode = 'default' | 'plan' | 'bypassPermissions';
export type QoderPermissionMode =
  | 'default'
  | 'acceptEdits'
  | 'bypassPermissions'
  | 'yolo'
  | 'plan'
  | 'dontAsk'
  | 'auto';
/**
 * Codex reasoning effort slug (e.g. "low", "medium", "high", "xhigh", "max",
 * "ultra"). Deliberately an open string: the valid set is model-specific and
 * comes from Codex's models_cache `supported_reasoning_levels`, so Aegis must
 * not maintain its own whitelist — new levels should work without code changes.
 */
export type CodexReasoningEffort = string;
export type PlanStepStatus = 'pending' | 'inProgress' | 'completed';

export interface PlanStep {
  step: string;
  status: PlanStepStatus;
}

export interface ClaudeReasoningLevelOption {
  effort: ClaudeReasoningEffort;
  description: string;
}

export interface CodexReasoningLevelOption {
  effort: CodexReasoningEffort;
  description: string;
}

export interface CodexModelConfig {
  defaultModel: string | null;
  defaultReasoningEffort: CodexReasoningEffort | null;
  options: string[];
  availableModels: Array<{
    name: string;
    /** Human label from Codex cache (e.g. "GPT-5.6-Sol"); falls back to formatted slug. */
    label?: string;
    enabled: boolean;
    isDefault: boolean;
    defaultReasoningEffort?: CodexReasoningEffort | null;
    supportedReasoningLevels?: CodexReasoningLevelOption[];
    supportsFastMode?: boolean;
    fastTierDescription?: string;
    /** Lower numbers are higher priority in Codex's own listing. */
    priority?: number | null;
  }>;
}

export interface OpenCodeModelConfig {
  defaultModel: string | null;
  options: string[];
  availableModels: Array<{
    name: string;
    enabled: boolean;
    isDefault: boolean;
  }>;
}

export interface KimiModelConfig {
  defaultModel: string | null;
  options: string[];
  availableModels: Array<{
    name: string;
    label?: string;
    provider?: string | null;
    enabled: boolean;
    isDefault: boolean;
    maxContextSize?: number | null;
    capabilities?: string[];
    /**
     * Thinking effort tiers from the server's model metadata
     * (`support_efforts`); absent for on/off-style thinking models (k2.x).
     */
    supportEfforts?: string[];
    /** Server-reported default tier (`default_effort`). */
    defaultEffort?: string | null;
  }>;
}

export interface GrokModelConfig {
  defaultModel: string | null;
  options: string[];
  availableModels: Array<{
    name: string;
    label?: string;
    provider?: string | null;
    enabled: boolean;
    isDefault: boolean;
    maxContextSize?: number | null;
    capabilities?: string[];
    /** Reasoning effort tiers this model supports (models_cache.json), e.g. ['low','medium','high','xhigh']. */
    reasoningEfforts?: GrokReasoningEffort[];
  }>;
}

/**
 * Model catalog for the DeepSeek Harness ACP profile. Sourced from the
 * profile's cordis.yml (the llm-deepseek plugin's `models` list) — never a
 * hardcoded list in app code; edit the profile to add models.
 */
export interface DeepseekModelConfig {
  defaultModel: string | null;
  options: string[];
  imageModels?: string[];
  availableModels?: Array<{
    id: string;
    name: string;
    description?: string;
    inputModalities: Array<'text' | 'image'>;
    contextWindow: number;
    /** Effective Harness request cap, not the API's maximum supported output. */
    maxOutputTokens: number;
    reasoningEfforts: DeepseekReasoningEffort[];
  }>;
}

/**
 * Model catalog for Devin, read from an ACP session's `model` config option —
 * the ids session/set_config_option accepts — never a hardcoded list.
 */
export interface DevinModelConfig {
  defaultModel: string | null;
  options: string[];
  availableModels: Array<{ id: string; label: string }>;
}

/**
 * Model catalog for MiMo Code, read from `mimo models --verbose`. Reasoning
 * levels are the model's variants (MiMo addresses them as `provider/model/variant`).
 */
export interface MimoModelConfig {
  defaultModel: string | null;
  options: string[];
  availableModels: Array<{ id: string; label: string; reasoningEfforts: string[]; contextWindow?: number }>;
}

/** Settings-page view of the effective DeepSeek Harness API key. */
export type DeepseekKeySource = 'aegis' | 'env' | 'dsh';

export interface DeepseekKeyStatus {
  hasApiKey: boolean;
  keySource: DeepseekKeySource | null;
  /** True when the installed dsh CLI has a key Aegis falls back to. */
  dshKeyAvailable: boolean;
}

/** Browser Use origin permissions (Codex-parity three-state model). */
export type BrowserUseOriginPolicy = 'allow' | 'block' | 'ask';

export interface BrowserUsePermissionSettings {
  enabled: boolean;
  defaultPolicy: BrowserUseOriginPolicy;
  origins: Record<string, BrowserUseOriginPolicy>;
}

/** Chrome cookie import into the built-in persist:coworker-browser partition. */
export type ChromeCookieImportErrorCode =
  | 'unsupported_platform'
  | 'chrome_running'
  | 'profile_not_found'
  | 'no_cookies_db'
  | 'v20_unsupported'
  | 'keychain_denied'
  | 'keychain_missing'
  | 'app_data_denied'
  | 'no_domains_selected'
  | 'decrypt_failed'
  | 'write_failed'
  | 'import_failed';

export interface ChromeCookieProfile {
  directoryName: string;
  profileName: string;
  profilePath: string;
  gaiaName?: string;
  userName?: string;
  hasCookies: boolean;
}

export interface ChromeCookieDomain {
  host: string;
  cookieCount: number;
}

export interface ChromeCookieImportCounts {
  discovered: number;
  imported: number;
  skippedExpired: number;
  skippedPartitioned: number;
  skippedInvalid: number;
  failed: number;
}

export interface ChromeCookieProfilesResult {
  platformSupported: boolean;
  chromeRunning: boolean;
  profiles: ChromeCookieProfile[];
  errorCode?: ChromeCookieImportErrorCode;
  errorMessage?: string;
}

export interface ChromeCookieDomainsResult {
  domains: ChromeCookieDomain[];
  errorCode?: ChromeCookieImportErrorCode;
  errorMessage?: string;
}

export interface ChromeCookieImportRequest {
  profilePath: string;
  /** Empty or omitted imports every host in the Chrome profile. */
  domains?: string[];
}

export interface ChromeCookieImportResult {
  ok: boolean;
  errorCode?: ChromeCookieImportErrorCode;
  errorMessage?: string;
  cookies?: ChromeCookieImportCounts;
  importedHosts?: string[];
}

export interface ChromeCookieImportStatus {
  importedAt: number | null;
  profileName: string | null;
  domains: string[];
  cookieCount: number;
}

export interface PiModelConfig {
  defaultModel: string | null;
  options: string[];
  availableModels: Array<{
    name: string;
    label?: string;
    provider?: string | null;
    enabled: boolean;
    isDefault: boolean;
    maxContextSize?: number | null;
    capabilities?: string[];
  }>;
}

// Bubble provider credentials management (settings page; writes the same
// ~/.bubble/config.json the Bubble CLI uses).
export interface BubbleProviderSummary {
  id: string;
  name: string;
  baseURL?: string;
  /** A key is stored for this provider. */
  hasApiKey: boolean;
  enabled: boolean;
  isDefault: boolean;
  /** Present in the user's config (vs. builtin-catalog-only). */
  configured: boolean;
}

export interface BubbleProvidersConfig {
  providers: BubbleProviderSummary[];
  defaultProviderId: string | null;
}

export interface BubbleModelConfig {
  defaultModel: string | null;
  options: string[];
  availableModels: Array<{
    name: string;
    label?: string;
    provider?: string | null;
    enabled: boolean;
    isDefault: boolean;
    maxContextSize?: number | null;
    capabilities?: string[];
    /** Thinking levels this model supports (SDK model catalog), e.g. ['low','medium','high','max']. */
    reasoningLevels?: string[];
    /** The catalog's default thinking level for this model, if any. */
    defaultReasoningLevel?: string | null;
  }>;
}

export interface QoderModelOption {
  value: string;
  displayName: string;
  description?: string;
  /** Vision-language models accept image attachments. */
  isVl?: boolean;
  isEnabled?: boolean;
  isDefault?: boolean;
  /** Active (default-tier) context window in tokens; drives the context ring. */
  contextWindow?: number | null;
  availableContextWindows?: number[];
  maxInputTokens?: number | null;
  maxOutputTokens?: number | null;
  /** Reasoning effort tiers; absent for non-reasoning models. */
  efforts?: string[];
  defaultEffort?: string | null;
  priceFactor?: number | null;
  source?: 'system' | 'user';
}

export interface QoderModelConfig {
  defaultModel: string | null;
  options: string[];
  models: QoderModelOption[];
}

export interface CodexRuntimeStatus {
  ready: boolean;
  cliAvailable: boolean;
  /** Why the `codex app-server --help` probe failed (null when it passed). */
  cliError?: string | null;
  configExists: boolean;
  hasModelConfig: boolean;
  checkedAt: number;
}

export interface OpenCodeRuntimeStatus {
  ready: boolean;
  cliAvailable: boolean;
  configExists: boolean;
  hasModelConfig: boolean;
  checkedAt: number;
}

export type KimiRuntimeAuthState = 'unknown' | 'ready' | 'login_required' | 'error';
export type GrokRuntimeAuthState = 'unknown' | 'ready' | 'login_required' | 'error';

export interface KimiRuntimeStatus {
  ready: boolean;
  cliAvailable: boolean;
  cliPath: string | null;
  cliVersion: string | null;
  /** The CLI ships the `kimi server` runtime (REST + WS daemon). */
  serverAvailable: boolean;
  authState: KimiRuntimeAuthState;
  loginCommand: string | null;
  summary: string;
  detail: string;
  checkedAt: number;
}

export interface GrokRuntimeStatus {
  ready: boolean;
  cliAvailable: boolean;
  cliPath: string | null;
  cliVersion: string | null;
  acpAvailable: boolean;
  authState: GrokRuntimeAuthState;
  loginCommand: string | null;
  summary: string;
  detail: string;
  checkedAt: number;
}

export type DevinRuntimeStatus = GrokRuntimeStatus;
export type MimoRuntimeStatus = GrokRuntimeStatus;
export type MinimaxRuntimeStatus = GrokRuntimeStatus;

/**
 * Thinking levels Devin offers for one model, read from the ACP session's
 * `thought_level` select. Empty `levels` = the model has no thinking control,
 * unless `failed` says the read itself failed.
 */
export interface DevinThoughtLevels {
  model: string | null;
  levels: Array<{ id: string; label: string }>;
  defaultLevel: string | null;
  /** The read itself failed (CLI missing, offline, probe timeout); not to be cached. */
  failed?: boolean;
}

/**
 * Model catalog for MiniMax Code, read from an ACP session (its `models`
 * catalog from mcode 0.8.3, its `model` config option before). Ids are mcode's
 * own: `<provider>/<model>[#<variant>]`, or `m:<provider>:<model>:v:<variant>`
 * from an older mcode (see shared/minimax-model).
 */
export type MinimaxModelConfig = DevinModelConfig;
/**
 * Thinking efforts MiniMax Code offers for one model (its `thinkingEffort`
 * select). Empty `levels` = the model has no effort control, unless
 * `failed` says the read itself failed (not to be cached).
 */
export type MinimaxThinkingEfforts = DevinThoughtLevels;

/** `agy` status; the executable override is the user's own setting. */
export interface AntigravityRuntimeStatus extends GrokRuntimeStatus {
  /** The executable path the user set (Settings, or ANTIGRAVITY_CLI_PATH); null when agy is detected. */
  cliPathOverride: string | null;
  installCommand: string;
  docsUrl: string;
}
/**
 * What `agy acp` offers this account, read from an ACP session: models (its
 * `model` config option), session modes and sign-in methods. Nothing in it
 * is a list Aegis keeps.
 */
export interface AntigravityModelConfig extends DevinModelConfig {
  modes: Array<{ id: string; label: string; description?: string }>;
  /** The mode a new session starts in. */
  defaultMode: string | null;
  authMethods: Array<{ id: string; label: string; description?: string }>;
  /** agy accepts image prompt blocks. */
  imagePrompts: boolean;
  /** Version the ACP agent reported for itself. */
  agentVersion: string | null;
  /** This agy can be started with its skip-permissions option: Full Access can be offered. */
  fullAccess: boolean;
}
/**
 * Thinking levels Antigravity offers for one model (its `thought_level`
 * select). Empty `levels` = the model has no thinking control, unless
 * `failed` says the read itself failed (not to be cached).
 */
export type AntigravityThoughtLevels = DevinThoughtLevels;

export type ClaudeRuntimeStatusKind = 'ready' | 'login_required' | 'install_required' | 'error';
export type ClaudeRuntimeSource = 'global' | 'unknown';

export interface ClaudeRuntimeStatus {
  kind: ClaudeRuntimeStatusKind;
  ready: boolean;
  runtimeInstalled: boolean;
  runtimeSource: ClaudeRuntimeSource;
  requiresAnthropicAuth: boolean;
  authSatisfied: boolean;
  hasApiKey: boolean;
  loggedIn: boolean;
  authMethod: string | null;
  apiProvider: string | null;
  cliPath: string | null;
  cliVersion: string | null;
  requestedModel: string | null;
  summary: string;
  detail: string;
  installCommand: string | null;
  loginCommand: string | null;
  setupTokenCommand: string | null;
  checkedAt: number;
}

export type FontSlot = 'ui' | 'display' | 'mono';
export type FontSelectionSource = 'builtin' | 'system' | 'imported';
export type FontFormat = 'ttf' | 'otf' | 'woff' | 'woff2';

export interface FontSelection {
  source: FontSelectionSource;
  id: string;
}

export interface ImportedFontFace {
  id: string;
  label: string;
  cssFamily: string;
  format: FontFormat;
  mimeType: string;
  dataBase64: string;
}

export interface FontSettingsPayload {
  selections: Record<FontSlot, FontSelection>;
  importedFonts: ImportedFontFace[];
}

export interface SystemFontOption {
  id: string;
  label: string;
  cssFamily: string;
}

/** Feishu / Lark bridge state for Settings → Feishu (no secrets). */
export interface FeishuStatus {
  connection: 'off' | 'connecting' | 'connected' | 'reconnecting' | 'error';
  error?: string;
  enabled: boolean;
  configured: boolean;
  appId?: string;
  domain: 'feishu' | 'lark';
  botName?: string;
  hasOwner: boolean;
  /** Shown until someone sends `/claim <code>` to the bot in a direct message. */
  claimCode?: string;
  defaultCwd?: string;
  projects: { path: string; name: string }[];
  allowedUsers: { openId: string; name?: string }[];
  allowedChats: { chatId: string; name?: string }[];
  bindings: { scope: string; chatId: string; topic: boolean; sessionId: string; title: string }[];
  /** QR setup in progress: `qr` is a data URL of the code to scan. */
  registration?: { state: 'waiting' | 'error'; qr?: string; expiresAt?: number; error?: string };
}

export type WechatMarkdownHtmlThemeId = 'black-red-imprint' | 'black-orange-imprint';
export type WechatMarkdownHtmlGeneratorRuntime = AgentProvider;

export interface WechatMarkdownHtmlGeneratorConfig {
  runtime: WechatMarkdownHtmlGeneratorRuntime;
  providerId: string;
  model: string;
  temperature: number;
  maxOutputTokens?: number;
}

export interface WechatMarkdownHtmlGenerationInput {
  markdown: string;
  themeId: WechatMarkdownHtmlThemeId;
  filePath?: string;
}

export interface WechatMarkdownHtmlGenerationResult {
  html: string;
  model: string;
  providerId: string;
  runtime: WechatMarkdownHtmlGeneratorRuntime;
  themeId: WechatMarkdownHtmlThemeId;
}

export interface WechatClipboardHtmlWriteInput {
  html: string;
}

export interface WechatClipboardHtmlWriteResult {
  ok: boolean;
  error?: string;
}

// 附件类型（文件/图片）
export type AttachmentKind = 'file' | 'image';

export interface Attachment {
  /** A mirrored prompt on the controlling Mac. Its path belongs to this task's host. */
  remoteTaskId?: string;
  id: string;
  path: string;
  name: string;
  size: number;
  mimeType: string;
  kind: AttachmentKind;
  uiType?: 'pasted_text';
  previewText?: string;
}

export type MemoryDocumentKind = 'assistant' | 'user' | 'project';
export type MemoryScope = 'personal' | 'project';

export interface MemoryDocument {
  kind: MemoryDocumentKind;
  scope: MemoryScope;
  title: string;
  description: string;
  path: string;
  content: string;
  exists: boolean;
  updatedAt: number;
  projectCwd?: string | null;
}

export interface MemoryWorkspace {
  rootPath: string;
  assistantRoot: string;
  projectRoot: string | null;
  projectCwd: string | null;
  assistantDocument: MemoryDocument;
  userDocument: MemoryDocument;
  projectDocument: MemoryDocument | null;
}

export const DEFAULT_WORKSPACE_CHANNEL_ID = 'all';

export interface WorkspaceChannel {
  id: string;
  projectCwd: string;
  name: string;
  description?: string;
  createdAt: number;
  updatedAt: number;
}

// Agent 提供商 / runtime
export type AgentProvider = 'claude' | 'codex' | 'opencode' | 'kimi' | 'grok' | 'pi' | 'qoder' | 'bubble' | 'deepseek' | 'devin' | 'mimo' | 'minimax' | 'antigravity';
export type SessionSource =
  | 'aegis'
  | 'claude_remote'
  | 'codex_local'
  | 'opencode_local'
  | 'kimi_local'
  | 'grok_local'
  | 'pi_local'
  | 'qoder_local'
  | 'bubble_local'
  | 'deepseek_local'
  | 'devin_local'
  | 'mimo_local'
  | 'minimax_local'
  | 'antigravity_local';

export interface ProviderComposerCapabilities {
  provider: AgentProvider;
  supportsSkillMentions: boolean;
  supportsSkillDiscovery: boolean;
  supportsNativeSlashCommandDiscovery: boolean;
  supportsPluginMentions: boolean;
  supportsPluginDiscovery: boolean;
  supportsRuntimeModelList: boolean;
  supportsThreadCompaction?: boolean;
  supportsThreadImport?: boolean;
}

export interface ProviderSkillInterface {
  displayName?: string;
  shortDescription?: string;
  /**
   * Codex discovers these by convention from the skill's assets/ directory
   * (`<name>-small.svg`, `<name>.png`). Local file paths are inlined as data
   * URLs by the IPC layer before reaching the renderer.
   */
  iconSmall?: string | null;
  iconLarge?: string | null;
  brandColor?: string | null;
  defaultPrompt?: string | null;
}

export interface ProviderSkillDescriptor {
  name: string;
  description?: string;
  path: string;
  enabled: boolean;
  scope?: string;
  interface?: ProviderSkillInterface;
  dependencies?: unknown;
  /** Inline SKILL.md body when the provider ships it in the listing (OpenCode). */
  content?: string | null;
}

export interface ProviderInputReference {
  name: string;
  path: string;
}

export interface ProviderListSkillsInput {
  provider: AgentProvider;
  cwd?: string;
  threadId?: string;
  forceReload?: boolean;
}

export interface ProviderListSkillsResult {
  skills: ProviderSkillDescriptor[];
  source?: string;
  cached?: boolean;
}

export type ProviderPluginInstallPolicy =
  | 'NOT_AVAILABLE'
  | 'AVAILABLE'
  | 'INSTALLED_BY_DEFAULT';
export type ProviderPluginAuthPolicy = 'ON_INSTALL' | 'ON_USE';

export type ProviderPluginSource =
  | { type: 'local'; path: string }
  | { type: 'git'; url: string; path?: string | null; refName?: string | null; sha?: string | null }
  | { type: 'remote' };

export interface ProviderPluginInterface {
  displayName?: string;
  shortDescription?: string;
  longDescription?: string;
  developerName?: string;
  category?: string;
  capabilities?: string[];
  websiteUrl?: string;
  privacyPolicyUrl?: string;
  termsOfServiceUrl?: string;
  defaultPrompt?: string[];
  brandColor?: string;
  composerIcon?: string;
  composerIconUrl?: string;
  logo?: string;
  logoUrl?: string;
  screenshots?: string[];
  screenshotUrls?: string[];
}

export interface ProviderPluginDescriptor {
  id: string;
  name: string;
  /**
   * Remote catalog identifier (`plugin_connector_…`). plugin/read and
   * plugin/install resolve remote-marketplace plugins by THIS id, not by
   * `name` — the catalog endpoint 404s on names.
   */
  remotePluginId?: string | null;
  version?: string | null;
  source: ProviderPluginSource;
  installed: boolean;
  enabled: boolean;
  installPolicy: ProviderPluginInstallPolicy;
  authPolicy: ProviderPluginAuthPolicy;
  interface?: ProviderPluginInterface;
}

export interface ProviderPluginMarketplaceInterface {
  displayName?: string;
}

export interface ProviderPluginMarketplaceDescriptor {
  name: string;
  path: string | null;
  interface?: ProviderPluginMarketplaceInterface;
  plugins: ProviderPluginDescriptor[];
}

export interface ProviderPluginMarketplaceLoadError {
  marketplacePath: string;
  message: string;
}

export interface ProviderListPluginsInput {
  provider: AgentProvider;
  cwd?: string;
  threadId?: string;
  forceRemoteSync?: boolean;
  forceReload?: boolean;
}

export interface ProviderListPluginsResult {
  marketplaces: ProviderPluginMarketplaceDescriptor[];
  marketplaceLoadErrors: ProviderPluginMarketplaceLoadError[];
  remoteSyncError: string | null;
  featuredPluginIds: string[];
  source?: string;
  cached?: boolean;
}

export interface ProviderPluginAppSummary {
  id: string;
  name: string;
  description?: string;
  installUrl?: string;
  needsAuth: boolean;
}

export interface ProviderPluginDetail {
  marketplaceName: string;
  marketplacePath: string | null;
  summary: ProviderPluginDescriptor;
  description?: string;
  skills: ProviderSkillDescriptor[];
  apps: ProviderPluginAppSummary[];
  mcpServers: string[];
}

export interface ProviderReadPluginInput {
  provider: AgentProvider;
  marketplacePath?: string | null;
  remoteMarketplaceName?: string | null;
  pluginName: string;
}

export interface ProviderInstallPluginInput {
  provider: AgentProvider;
  marketplacePath?: string | null;
  remoteMarketplaceName?: string | null;
  pluginName: string;
}

export interface ProviderUninstallPluginInput {
  provider: AgentProvider;
  pluginId: string;
}

export interface ProviderReadPluginResult {
  plugin: ProviderPluginDetail;
  source?: string;
  cached?: boolean;
}

export type AutomationScheduleKind = 'once' | 'daily' | 'weekly' | 'interval';

export interface AutomationSchedule {
  kind: AutomationScheduleKind;
  timeOfDay?: string | null;
  dayOfWeek?: number | null;
  intervalMinutes?: number | null;
  runAt?: number | null;
}

export interface AutomationRuntimeConfig {
  provider: AgentProvider;
  model?: string | null;
  codexReasoningEffort?: CodexReasoningEffort | null;
  codexFastMode?: boolean;
}

export type AutomationRunStatus = 'running' | 'completed' | 'failed';

export interface AutomationDefinition {
  id: string;
  name: string;
  /** The project an agent runs it in; empty when a bot runs it, since its prompt says where the work is. */
  projectCwd: string;
  prompt: string;
  schedule: AutomationSchedule;
  /** The agent that runs it. For one a bot runs this is only a fallback: the run takes the bot's own agent. */
  runtime: AutomationRuntimeConfig;
  /** The bot that runs it, each run a task of its own; null when an agent does. */
  botId: string | null;
  enabled: boolean;
  /** Set when Aegis paused it after it kept failing. */
  pausedReason: string | null;
  nextRunAt: number | null;
  lastRunAt: number | null;
  lastRunStatus: AutomationRunStatus | null;
  lastRunSessionId: string | null;
  runCount: number;
  failureCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface AutomationRunRecord {
  id: string;
  automationId: string;
  sessionId: string | null;
  status: AutomationRunStatus;
  error: string | null;
  startedAt: number | null;
  finishedAt: number | null;
  createdAt: number;
}

export interface UpsertAutomationInput {
  id?: string;
  name: string;
  /** Needed when an agent runs it; left out when a bot does. */
  projectCwd?: string;
  prompt: string;
  schedule: AutomationSchedule;
  /** Needed when an agent runs it. */
  runtime?: AutomationRuntimeConfig;
  /** The bot that runs it, in place of an agent. */
  botId?: string | null;
  enabled?: boolean;
}

/** Failed runs in a row after which an automation is paused. */
export const AUTOMATION_FAILURES_BEFORE_PAUSE = 3;

export interface AutomationSnapshot {
  automations: AutomationDefinition[];
  recentRuns: AutomationRunRecord[];
}

// 项目文件树节点
export interface ProjectTreeNode {
  name: string;
  path: string;
  kind: 'file' | 'dir';
  children?: ProjectTreeNode[];
}

// Client -> Server 事件
export type ClientEvent =
  | { type: 'session.list' }
  | { type: 'session.start'; payload: SessionStartPayload }
  | { type: 'session.continue'; payload: SessionContinuePayload }
  | { type: 'session.editLatestPrompt'; payload: SessionContinuePayload }
  | { type: 'session.history'; payload: { sessionId: string } }
  | { type: 'session.stop'; payload: { sessionId: string } }
  | { type: 'session.stopBackgroundTask'; payload: { sessionId: string; taskId: string } }
  | { type: 'runner.prewarm'; payload: RunnerPrewarmPayload }
  | { type: 'session.delete'; payload: { sessionId: string } }
  | { type: 'session.togglePin'; payload: { sessionId: string } }
  | { type: 'permission.response'; payload: PermissionResponsePayload }
  | { type: 'computerUse.revoke'; payload: { sessionId: string; grantKey?: string } }
  | { type: 'computerUse.stop'; payload: { sessionId: string } }
  // MCP 事件
  | { type: 'mcp.get-config'; payload?: { projectPath?: string } }
  | { type: 'mcp.save-config'; payload: {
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
  } }
  // Skills 事件
  | { type: 'skills.list'; payload?: { projectPath?: string } }
  // 文件夹事件
  | { type: 'folder.list' }
  | { type: 'folder.create'; payload: { path: string; displayName?: string } }
  | { type: 'folder.update'; payload: { path: string; updates: Partial<FolderConfig> } }
  | { type: 'folder.delete'; payload: { path: string } }
  | { type: 'folder.move'; payload: { oldPath: string; newPath: string } }
  | { type: 'session.setFolder'; payload: { sessionId: string; folderPath: string | null } }
  | { type: 'session.setChannel'; payload: { sessionId: string; channelId: string } }
  | { type: 'session.setTeam'; payload: { sessionId: string; teamMode: SessionTeamMode; teamId?: string | null } }
  // The composer's Claude permission picker, changed without sending: a live
  // runner switches at once, and the stored mode is what the next turn uses.
  | {
      type: 'session.setClaudeMode';
      payload: { sessionId: string; claudeAccessMode: ClaudeAccessMode; claudeExecutionMode: ClaudeExecutionMode };
    };

export type AppUpdatePhase = 'idle' | 'available' | 'downloading' | 'downloaded' | 'error';

export interface AppUpdateStatus {
  available: boolean;
  version: string | null;
  autoDetected: boolean;
  /** available → downloading → downloaded; error when the download failed. */
  phase: AppUpdatePhase;
  /** Whole percent while downloading, otherwise null. */
  progress: number | null;
  error: string | null;
}

// Server -> Client 事件
export type ServerEvent =
  | { type: 'workflow.updated'; payload: import('./workflow').WorkflowRunView }
  | { type: 'follow-up.updated'; payload: import('./follow-up').FollowUpProposalView }
  | { type: 'bots.changed'; payload: { at: number } }
  | { type: 'pages.changed'; payload: { pageId: string; at: number } }
  | { type: 'session.turn_report'; payload: { sessionId: string; report: import('./turn-report').TurnReport | null } }
  | { type: 'session.open'; payload: { sessionId: string } }
  | { type: 'session.list'; payload: { sessions: SessionInfo[] } }
  | { type: 'session.status'; payload: SessionStatusPayload }
  | { type: 'session.agentWorktree'; payload: { sessionId: string; path: string | null } }
  | { type: 'session.history'; payload: SessionHistoryPayload }
  | { type: 'session.deleted'; payload: { sessionId: string } }
  | { type: 'session.pinned'; payload: { sessionId: string; pinned: boolean } }
  | { type: 'session.renamed'; payload: { sessionId: string; title: string; updatedAt: number } }
  | { type: 'stream.task_pictures'; payload: { sessionId: string; createdAt: number; reportPictures: import('./remote/pictures').TaskPicture[] } }
  | {
      type: 'stream.user_prompt';
      payload: { sessionId: string; prompt: string; attachments?: Attachment[]; directoryReferences?: DirectoryReference[]; createdAt?: number; reportTasks?: ReportTask[]; reportPictures?: import('./remote/pictures').TaskPicture[] | null; workflowPrompt?: WorkflowPromptKind; design?: DesignPromptRef; designSelection?: DesignSelectionRef; designStyle?: DesignStyleRef; reviewComments?: ReviewComment[]; steer?: boolean; promptId?: string;
        /** Sent into a busy runner: not stored until the CLI takes it (stream.prompt_started), or withdrawn. */
        deferred?: boolean };
    }
  // Queued steers the user stopped before Claude read them: removed from the
  // transcript and handed back to the composer queue.
  | { type: 'stream.prompts_withdrawn'; payload: { sessionId: string; promptIds: string[]; prompts: WithdrawnPrompt[] } }
  // The CLI took a prompt sent into a busy runner: it now stands at the end
  // of the stream — a steer of the running turn (steer: true: folded in, or
  // joined a batch) or the opening prompt of a new turn.
  | { type: 'stream.prompt_started'; payload: { sessionId: string; promptId: string; steer: boolean; startedAt: number } }
  | { type: 'stream.message'; payload: { sessionId: string; message: StreamMessage } }
  // Incremental stdout/stderr from a tool that is still running (codex
  // commandExecution). Transient display data — never persisted.
  | { type: 'stream.tool_output_delta'; payload: { sessionId: string; toolUseId: string; delta: string } }
  | { type: 'codex.question.resolved'; payload: { sessionId: string; messageId: string; resolution: 'answered' | 'skipped' | 'read' } }
  | { type: 'permission.request'; payload: PermissionRequestPayload }
  // The provider resolved/abandoned a pending permission request (process
  // death, stop, server-side resolution) — the card must be dropped.
  | { type: 'permission.dismissed'; payload: { sessionId: string; toolUseId: string } }
  | { type: 'computerUse.live'; payload: { sessionId: string; frame: ComputerUseLiveFrame } }
  | { type: 'computerUse.grants'; payload: { sessionId: string; grants: ComputerUseGrantView[]; reason: string } }
  | { type: 'computerUse.preview'; payload: { sessionId: string; open: boolean } }
  | { type: 'computerUse.stopped'; payload: { sessionId: string } }
  | { type: 'runner.error'; payload: {
      message: string;
      sessionId?: string;
      /** The composer start that failed before its session existed. */
      startId?: string;
      /** Local reply only. Keep a rejected follow-up available for correction. */
      rejectedFollowUp?: SessionContinuePayload;
    } }
  // Codex app-server pushed a fresh authoritative model catalog — renderers
  // should refetch codex model config (fast-mode eligibility may change).
  | { type: 'codex.modelCatalogUpdated'; payload: Record<string, never> }
  // An MCP OAuth flow (mcpServer/oauth/login) finished — the settings panel
  // should refresh runtime status and surface the outcome.
  | {
      type: 'codex.mcpOauthLoginCompleted';
      payload: { serverName: string; success: boolean; error: string | null };
    }
  // Background live discovery found new/changed Bubble models — renderers
  // should refetch the bubble model config (the first frame is local-only).
  | { type: 'bubble.modelCatalogUpdated'; payload: Record<string, never> }
  | { type: 'kimi.modelConfigUpdated'; payload: Record<string, never> }
  | { type: 'qoder.modelConfigUpdated'; payload: Record<string, never> }
  | { type: 'project.tree'; payload: { cwd: string; tree: ProjectTreeNode | null } }
  | {
      type: 'project.file';
      payload: {
        cwd: string;
        filePath: string;
        text: string;
        mtimeMs: number;
        size: number;
        exists: boolean;
      };
    }
  | { type: 'app.update'; payload: AppUpdateStatus }
  // MCP 事件
  | { type: 'mcp.config'; payload: {
      servers: Record<string, McpServerConfig>;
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
      /** Why a save left a config file unchanged, one message per file. */
      saveErrors?: string[];
    } }
  | { type: 'mcp.status'; payload: { servers: McpServerStatus[] } }
  | { type: 'skills.list'; payload: {
      userRoot: string;
      projectRoot?: string;
      userSkills: ClaudeSkillSummary[];
      projectSkills: ClaudeSkillSummary[];
    } }
  // 文件夹事件
  | { type: 'folder.list'; payload: { folders: FolderConfig[] } }
  | { type: 'folder.changed'; payload: { folders: FolderConfig[] } }
  | { type: 'session.folderChanged'; payload: { sessionId: string; folderPath: string | null } }
  | { type: 'session.channelChanged'; payload: { sessionId: string; channelId: string } }
  | { type: 'session.teamChanged'; payload: { sessionId: string; teamMode: SessionTeamMode; teamId: string | null } }
  | { type: 'automation.changed'; payload: AutomationSnapshot }
  // 系统通知点击后的回位事件（主进程 → 聚焦窗口后广播）
  | { type: 'app.focusSession'; payload: { sessionId: string; messageId?: string } }
  | { type: 'browser.open-panel'; payload: { sessionId: string; tab?: string } }
  // An agent booted or launched an app on a simulator: show its pane.
  | { type: 'ios-simulator.open-panel'; payload: { sessionId: string; udid: string } };

// Payload 类型
/**
 * A prompt the workflow engine sent, not the user: `event` is a one-line
 * notice in a chat taking part in a workflow (its task or the run's outcome),
 * `task` is a member session's full brief. The conversation shows neither as
 * a user message.
 */
/**
 * Prompts Aegis sent rather than the user: workflow events and tasks, follow-up
 * tasks and results, and the brief a sub-session starts from.
 */
export type WorkflowPromptKind = 'event' | 'task' | 'follow-up' | 'sub-session';

export interface SessionStartPayload {
  /** The first runner turn of a task started by a paired desktop. */
  remotePictureOutbox?: boolean;
  /** For a task on another Mac: the choices it should run with there. */
  remoteSettings?: import('./remote/protocol').RemoteTaskSettings;
  /** The draft chat this start promotes; its browser pages move to the new id. */
  draftSessionId?: string;
  /** The draft's canvas selection shown in the composer when this was sent. */
  designSelection?: DesignSelectionRef;
  /** The style guide the design composer showed when this was sent. */
  designStyle?: DesignStyleRef;
  codexGoal?: import('./session-goal').GoalAction;
  title: string;
  prompt: string;
  effectivePrompt?: string;
  workflowPrompt?: WorkflowPromptKind;
  automationRunId?: string;
  skipTitleGeneration?: boolean;
  /** Started for the user from elsewhere (a follow-up card): open it in the sidebar, do not switch to it. */
  background?: boolean;
  cwd?: string;
  projectCwd?: string | null;
  envMode?: ThreadEnvironmentMode;
  worktreePath?: string | null;
  associatedWorktreePath?: string | null;
  associatedWorktreeBranch?: string | null;
  associatedWorktreeRef?: string | null;
  scope?: SessionScope;
  agentId?: string | null;
  allowedTools?: string;
  attachments?: Attachment[];
  directoryReferences?: DirectoryReference[];
  provider?: AgentProvider;
  model?: string;
  betas?: string[];
  claudeAccessMode?: ClaudeAccessMode;
  claudeExecutionMode?: ClaudeExecutionMode;
  claudeReasoningEffort?: ClaudeReasoningEffort;
  codexExecutionMode?: CodexExecutionMode;
  codexPermissionMode?: CodexPermissionMode;
  codexReasoningEffort?: CodexReasoningEffort;
  codexFastMode?: boolean;
  kimiPermissionMode?: KimiPermissionMode;
  kimiThinking?: KimiThinking;
  grokPermissionMode?: GrokPermissionMode;
  grokReasoningEffort?: GrokReasoningEffort;
  deepseekPermissionMode?: DeepseekPermissionMode;
  deepseekAgentPreset?: DeepseekAgentPreset;
  deepseekReasoningEffort?: DeepseekReasoningEffort;
  devinPermissionMode?: DevinPermissionMode;
  /** Devin ACP `thought_level` value; open set, valid values vary per model. */
  devinThoughtLevel?: string;
  mimoPermissionMode?: MimoPermissionMode;
  /** MiMo model variant (reasoning effort); open set, read per model from the CLI. */
  mimoReasoningEffort?: string;
  minimaxPermissionMode?: MinimaxPermissionMode;
  /** MiniMax Code ACP `thinkingEffort` value; open set, valid values vary per model. */
  minimaxThinkingEffort?: string;
  /** Antigravity ACP session mode id, as agy offers it. */
  antigravityPermissionMode?: AntigravityPermissionMode;
  /** Antigravity ACP `thought_level` value; open set, valid values vary per model. */
  antigravityThoughtLevel?: string;
  codexSkills?: ProviderInputReference[];
  codexMentions?: ProviderInputReference[];
  opencodePermissionMode?: OpenCodePermissionMode;
  qoderPermissionMode?: QoderPermissionMode;
  bubblePermissionMode?: BubblePermissionMode;
  bubblePlanExitMode?: 'default' | 'bypassPermissions';
  /** Bubble thinking level (per-model open set, e.g. low/medium/high/max). */
  bubbleThinkingLevel?: string;
  teamMode?: SessionTeamMode;
  teamId?: string | null;
  hiddenFromThreads?: boolean;
  channelId?: string;
  // "在隔离副本中运行"：开跑前在项目里建一个 worktree，session 全程活在里面
  createIsolatedWorkspace?: boolean;
  /**
   * No project: Aegis makes the chat its own folder under the chats folder.
   * With `cwd` given, that folder is the chat's own (a bot's): no project,
   * and no repository it may happen to lie inside, is the conversation's.
   */
  chat?: boolean;
  /** Set by a composer: echoed on the created session's status, or on the error if the start fails first. */
  startId?: string;
}

// ── Claude rewind (conversation/files checkpoint restore) ───────────────────

export type ClaudeRewindScope = 'conversation' | 'files' | 'both';

export interface ClaudeRewindInput {
  sessionId: string;
  /** UUID of the SDK user message that anchors the checkpoint. */
  anchorMessageId: string;
  scope: ClaudeRewindScope;
  /** Preview only: report what a files rewind would change without executing. */
  dryRun?: boolean;
}

export interface ClaudeRewindFilesOutcome {
  canRewind: boolean;
  error?: string;
  filesChanged?: string[];
  insertions?: number;
  deletions?: number;
}

export interface ClaudeRewindResult {
  ok: boolean;
  message?: string;
  /** Whether a live query exists so files can be rewound at all. */
  filesAvailable: boolean;
  files?: ClaudeRewindFilesOutcome | null;
  /** Prompt text of the rewound-away user message, for composer restore. */
  removedPrompt?: string | null;
}

// ── Bubble rewind (conversation/files checkpoint restore) ──────────────────

export interface BubbleRewindInput {
  sessionId: string;
  /** 0-based ordinal of the target user_prompt among user prompts. */
  anchorIndex: number;
  /** Display prompt text of the target user_prompt, for exact-match resolution. */
  anchorPrompt?: string;
  scope: ClaudeRewindScope;
  /** Preview only: report what a files rewind would change without executing. */
  dryRun?: boolean;
}

/** Geometry needed to place later adds in a mixed batch. Never apply these edits to the saved boards. */
export type DesignDraftLayout =
  | { index: number; op: 'canvas'; pages: DesignPage[] }
  | { index: number; op: 'remove' | 'duplicate'; boardId: string }
  | ({ index: number; op: 'placement'; boardId: string } & DesignAddPlacement)
  | ({ index: number; op: 'blank' } & DesignAddPlacement);

/** One board of a design call still being written (see `design_draft`). */
export interface DesignDraftBoard extends DesignAddPlacement {
  /** The operation index in the call. */
  index: number;
  /** add: a new board; content: new HTML for an existing one. */
  op: 'add' | 'content';
  boardId?: string;
  name?: string;
  html: string;
  /** The model finished writing this board's HTML. */
  complete: boolean;
}

/** Links a chat message to the design comment thread it was sent from. */
export interface DesignPromptRef {
  kind: 'design-comment';
  documentId: string;
  documentTitle: string;
  boardId: string;
  boardName: string;
  layerName?: string;
  commentId: string;
  messageId: string;
  /** A follow-up in an existing thread rather than a new comment. */
  reply: boolean;
}

/**
 * What was selected on a design canvas when a message was sent: the composer
 * chip, carried with the message so the agent gets exactly what the user saw.
 */
export interface DesignSelectionRef {
  documentId: string;
  /** One board, or several selected together (empty for live project element selections). */
  boardIds: string[];
  /** A layer inside the single selected board. */
  nodeId?: string;
  /** The chip's text, e.g. "Plus card · Pricing" or "3 boards". */
  label: string;
  /** The single board's content revision when it was selected. */
  contentRevision?: number;
  /** Live project selection metadata (<mentioned-element>). */
  pagePath?: string;
  selector?: string;
  components?: string[];
  screenLabel?: string;
  tag?: string;
  text?: string;
}

/** Bound at delivery or recovered from the legacy dispatch journal, never from reply text. */
export interface ReportTask {
  sessionId: string;
  title: string;
  /** null for an unassigned task or a system notification. */
  botId: string | null;
}

export interface SessionContinuePayload {
  reportPictures?: import('./remote/pictures').TaskPicture[] | null;
  sessionId: string;
  /** For a session on another Mac: the choices it should run with there. */
  remoteSettings?: import('./remote/protocol').RemoteTaskSettings;
  prompt: string;
  effectivePrompt?: string;
  /** Design comment thread this message was sent from. */
  design?: DesignPromptRef;
  /** The canvas selection shown in the composer when this was sent. */
  designSelection?: DesignSelectionRef;
  /** The style guide the design composer showed when this was sent (a queued message keeps the one it was queued with). */
  designStyle?: DesignStyleRef;
  /**
   * Comments on diff lines sent with this message. `effectivePrompt` already
   * carries them as text; these are for the pills above the message.
   */
  reviewComments?: ReviewComment[];
  workflowPrompt?: WorkflowPromptKind;
  attachments?: Attachment[];
  directoryReferences?: DirectoryReference[];
  provider?: AgentProvider;
  model?: string;
  betas?: string[];
  claudeAccessMode?: ClaudeAccessMode;
  claudeExecutionMode?: ClaudeExecutionMode;
  claudeReasoningEffort?: ClaudeReasoningEffort;
  codexExecutionMode?: CodexExecutionMode;
  codexPermissionMode?: CodexPermissionMode;
  codexReasoningEffort?: CodexReasoningEffort;
  codexFastMode?: boolean;
  kimiPermissionMode?: KimiPermissionMode;
  kimiThinking?: KimiThinking;
  grokPermissionMode?: GrokPermissionMode;
  grokReasoningEffort?: GrokReasoningEffort;
  deepseekPermissionMode?: DeepseekPermissionMode;
  deepseekReasoningEffort?: DeepseekReasoningEffort;
  devinPermissionMode?: DevinPermissionMode;
  /** Devin ACP `thought_level` value; open set, valid values vary per model. */
  devinThoughtLevel?: string;
  mimoPermissionMode?: MimoPermissionMode;
  /** MiMo model variant (reasoning effort); open set, read per model from the CLI. */
  mimoReasoningEffort?: string;
  minimaxPermissionMode?: MinimaxPermissionMode;
  /** MiniMax Code ACP `thinkingEffort` value; open set, valid values vary per model. */
  minimaxThinkingEffort?: string;
  /** Antigravity ACP session mode id, as agy offers it. */
  antigravityPermissionMode?: AntigravityPermissionMode;
  /** Antigravity ACP `thought_level` value; open set, valid values vary per model. */
  antigravityThoughtLevel?: string;
  codexSkills?: ProviderInputReference[];
  codexMentions?: ProviderInputReference[];
  opencodePermissionMode?: OpenCodePermissionMode;
  qoderPermissionMode?: QoderPermissionMode;
  bubblePermissionMode?: BubblePermissionMode;
  bubblePlanExitMode?: 'default' | 'bypassPermissions';
  /** Bubble thinking level (per-model open set). Absent = SDK/model default. */
  bubbleThinkingLevel?: string;
  teamMode?: SessionTeamMode;
  teamId?: string | null;
}

/**
 * Composer snapshot for speculative runner prewarm (P3). Carries the SAME
 * fields the composer would send on `session.continue` — the prewarm entry's
 * config must normalize identically to the eventual send, or the send-path
 * reuse check aborts the prewarmed runner and pays a second cold start.
 */
export interface RunnerPrewarmPayload {
  sessionId: string;
  provider?: AgentProvider;
  model?: string;
  betas?: string[];
  claudeAccessMode?: ClaudeAccessMode;
  claudeExecutionMode?: ClaudeExecutionMode;
  claudeReasoningEffort?: ClaudeReasoningEffort;
  grokPermissionMode?: GrokPermissionMode;
  grokReasoningEffort?: GrokReasoningEffort;
}

export type SessionScope = 'project' | 'dm';
export type ThreadEnvironmentMode = 'local' | 'worktree';

export interface SessionWorkspaceState {
  envMode?: ThreadEnvironmentMode;
  projectCwd?: string | null;
  worktreePath?: string | null;
  associatedWorktreePath?: string | null;
  associatedWorktreeBranch?: string | null;
  associatedWorktreeRef?: string | null;
}

export interface GitWorktree {
  path: string;
  branch: string | null;
  head: string | null;
  detached: boolean;
  locked: boolean;
  prunable: boolean;
  current: boolean;
}

export interface GitBranchInfo {
  name: string;
  fullRef: string;
  current: boolean;
  remote: boolean;
  upstream: string | null;
  shortHash: string;
  worktreePath?: string | null;
}

export type GitPullRequestLookupStatus = 'found' | 'not_found' | 'unknown';

export interface GitPullRequestSummary {
  number: number;
  title: string;
  state: 'open' | 'closed' | 'merged';
  url: string;
  isDraft?: boolean;
  /** Lines added and removed, when GitHub has reported them. */
  additions?: number;
  deletions?: number;
}

/** App-owned task association; independent of the currently checked-out branch. */
export interface SessionPullRequest extends GitPullRequestSummary {
  repoRoot: string;
  headBranch: string;
  attachedAt: number;
}

export interface SessionPullRequestView extends SessionPullRequest {
  lookupStatus: GitPullRequestLookupStatus | 'cached';
}

export interface AttachSessionPullRequestInput {
  sessionId: string;
  cwd: string;
  repoRoot: string;
  headBranch: string;
  url: string;
}

export interface GitRepositoryInfo {
  root: string | null;
  originUrl: string | null;
  owner: string | null;
  name: string | null;
  fullName: string | null;
  webUrl: string | null;
  defaultBranch: string | null;
}

export interface GitOverviewResult {
  ok: boolean;
  error: string | null;
  hasRepo: boolean;
  repoRoot: string | null;
  repository: GitRepositoryInfo | null;
  branch: string | null;
  upstream: string | null;
  hasUpstream: boolean;
  aheadCount: number;
  behindCount: number;
  hasOriginRemote: boolean;
  isGitHubRemote: boolean;
  isDefaultBranch: boolean;
  /** Uncommitted files, and the lines they add and remove against HEAD. */
  totalChanges: number;
  insertions: number;
  deletions: number;
  /**
   * What the branch holds on top of its base: commits since the merge-base
   * plus the uncommitted and untracked work. Null when no base is known.
   */
  branchChanges: GitBranchChanges | null;
  /**
   * True when the untracked files were more than the scan covers, could not
   * all be read, or it ran out of time: `insertions`, here and in
   * `branchChanges`, is then a lower bound.
   */
  changesIncomplete?: boolean;
  /** The part of `insertions` that untracked files add; the rest is measured by git and exact. */
  untrackedInsertions?: number;
  /**
   * True when time cut the untracked count short, so it can differ between
   * two scans of an unchanged tree. A count cut by the file cap leaves the
   * same files out every time and stays comparable.
   */
  untrackedInsertionsUnsettled?: boolean;
  /** True when the untracked files could not be listed in time: `totalChanges` is then a lower bound. */
  totalChangesAtLeast?: boolean;
  prStatus: GitPullRequestLookupStatus;
  pr: GitPullRequestSummary | null;
}

export interface GitBranchChanges {
  /** The ref the branch is measured against, e.g. `origin/main`. */
  baseRef: string;
  files: number;
  insertions: number;
  deletions: number;
}

export interface GitChangeEntry {
  filePath: string;
  status: string;
  staged: boolean;
}

export type GitPatchScope = 'working-tree' | 'unstaged' | 'staged' | 'branch';

export interface GitPatchResult {
  ok: boolean;
  error: string | null;
  scope: GitPatchScope;
  patch: string;
  repoRoot: string | null;
  baseRef?: string | null;
  truncated: boolean;
}

export interface GitCommitSummary {
  sha: string;
  shortSha: string;
  subject: string;
  committedAt: string;
}

export interface GitCommitListResult {
  ok: boolean;
  error: string | null;
  commits: GitCommitSummary[];
}

export interface GitCommitPatchResult {
  ok: boolean;
  error: string | null;
  sha: string;
  patch: string;
  repoRoot: string | null;
  truncated: boolean;
}

export type EnvironmentEditorId =
  | 'finder'
  | 'system'
  | 'cursor'
  | 'vscode'
  | 'windsurf'
  | 'zed'
  | 'trae'
  | 'intellij'
  | 'webstorm'
  | 'sublime'
  | 'xcode'
  | 'terminal'
  | 'iterm'
  | 'ghostty'
  | 'warp';

export interface EnvironmentEditorLauncher {
  id: EnvironmentEditorId;
  label: string;
  available: boolean;
  appName?: string;
  appPath?: string;
  command?: string;
  iconDataUrl?: string;
}

export interface OpenInEditorInput {
  cwd: string;
  editorId: EnvironmentEditorId;
}


export interface GitCheckoutBranchInput {
  cwd: string;
  branch: string;
  sessionId?: string | null;
}

export interface GitCreateBranchInput {
  cwd: string;
  branch: string;
  sessionId?: string | null;
}

export interface GitCreateWorktreeInput {
  cwd: string;
  branch: string;
  newBranch?: string | null;
  path?: string | null;
}

export interface GitSessionHandoffInput {
  sessionId: string;
  targetMode: ThreadEnvironmentMode;
  branch?: string | null;
  newBranch?: string | null;
  worktreePath?: string | null;
  includeChanges?: boolean;
}

export type SessionTeamMode = 'channel_default' | 'solo' | 'team' | 'manual';

export interface SessionInfo {
  /** Identity at hydration, before the sidebar loads. Only a bot's own conversation has one. */
  botConversationId?: string;
  /** Display-only snapshot while the bot directory is loading. Includes assigned tasks. */
  replyBot?: Pick<import('./bots').BotInfo, 'id' | 'name' | 'avatarColor' | 'avatarShape'>;
  id: string;
  /** The short number the task is named by (#128). Counted on the Mac that runs it, so only its own tasks have one here. */
  number?: number;
  title: string;
  /** The task's agent is still naming it; title holds its first sentence meanwhile. */
  titlePending?: boolean;
  status: SessionStatus;
  scope?: SessionScope;
  agentId?: string | null;
  source?: SessionSource;
  readOnly?: boolean;
  cwd?: string;
  projectCwd?: string | null;
  /** Started with no project: cwd is a folder Aegis made for this chat. */
  isChat?: boolean;
  envMode?: ThreadEnvironmentMode;
  worktreePath?: string | null;
  associatedWorktreePath?: string | null;
  associatedWorktreeBranch?: string | null;
  associatedWorktreeRef?: string | null;
  /** The worktree this session's agent moved its work into; the Environment card follows it. */
  agentWorktreePath?: string | null;
  claudeSessionId?: string;
  provider?: AgentProvider;
  model?: string;
  betas?: string[];
  claudeAccessMode?: ClaudeAccessMode;
  claudeExecutionMode?: ClaudeExecutionMode;
  claudeReasoningEffort?: ClaudeReasoningEffort;
  codexExecutionMode?: CodexExecutionMode;
  codexPermissionMode?: CodexPermissionMode;
  codexReasoningEffort?: CodexReasoningEffort;
  codexFastMode?: boolean;
  kimiPermissionMode?: KimiPermissionMode;
  kimiThinking?: KimiThinking;
  /**
   * Which kimi runtime this thread is bound to (derived from the stored
   * session id's `server:` provenance prefix; unset ids default to 'server'
   * since new threads run there). Gates server-only composer affordances
   * like mid-turn steer.
   */
  kimiRuntime?: 'server' | 'legacy';
  grokPermissionMode?: GrokPermissionMode;
  grokReasoningEffort?: GrokReasoningEffort;
  deepseekPermissionMode?: DeepseekPermissionMode;
  deepseekAgentPreset?: DeepseekAgentPreset;
  deepseekReasoningEffort?: DeepseekReasoningEffort;
  devinPermissionMode?: DevinPermissionMode;
  /** Devin ACP `thought_level` value; open set, valid values vary per model. */
  devinThoughtLevel?: string;
  mimoPermissionMode?: MimoPermissionMode;
  /** MiMo model variant (reasoning effort); open set, read per model from the CLI. */
  mimoReasoningEffort?: string;
  minimaxPermissionMode?: MinimaxPermissionMode;
  /** MiniMax Code ACP `thinkingEffort` value; open set, valid values vary per model. */
  minimaxThinkingEffort?: string;
  /** Antigravity ACP session mode id, as agy offers it. */
  antigravityPermissionMode?: AntigravityPermissionMode;
  /** Antigravity ACP `thought_level` value; open set, valid values vary per model. */
  antigravityThoughtLevel?: string;
  opencodePermissionMode?: OpenCodePermissionMode;
  qoderPermissionMode?: QoderPermissionMode;
  bubblePermissionMode?: BubblePermissionMode;
  pinned?: boolean;
  folderPath?: string | null;
  hiddenFromThreads?: boolean;
  channelId?: string;
  teamMode?: SessionTeamMode;
  teamId?: string | null;
  codexAttention?: import('./codex-async-questions').CodexAttention[];
  /** Set when this session was created by handing off from another agent. */
  /** How the agent says its latest turn ended (shared/turn-report.ts); null when it did not say. */
  turnReport?: import('./turn-report').TurnReport | null;
  /** Compact plain-text snippet of the latest top-level assistant reply, for sidebar previews. */
  lastAssistantPreview?: string | null;
  handoffSourceProvider?: AgentProvider | null;
  latestClaudeModelUsage?: LatestClaudeModelUsage;
  /** Set when this session runs on another Mac; everything about it stays there. */
  device?: { id: string; name: string; online: boolean; reconnecting?: boolean };
  /** What that Mac has set for it. */
  remoteSettings?: import('./remote/protocol').RemoteTaskSettings;
  createdAt: number;
  updatedAt: number;
}

/**
 * `stopping` is BROADCAST-ONLY (codex two-phase stop): it is never persisted
 * to the sessions table — the DB stays `running` until the stop settles and
 * writes `idle`. Persisting it would open the git/workspace gates mid-turn
 * and strand sessions after a crash (the boot sweep only resets `running`).
 */
export type SessionStatus = 'idle' | 'running' | 'stopping' | 'completed' | 'error';

export interface SessionStatusPayload {
  sessionId: string;
  status: SessionStatus;
  /** The task's short number (#128); every status sent to a window carries it. */
  number?: number;
  /** When the task was made; every status sent to a window carries it, so a session first heard of this way has it. */
  createdAt?: number;
  /** The task's agent is naming it (true) or has (false); absent leaves it as it was. */
  titlePending?: boolean;
  /** Set when the session runs on another Mac. */
  device?: { id: string; name: string; online: boolean; reconnecting?: boolean };
  /** With `device`, for a task just started there: what it was started with. */
  remoteSettings?: import('./remote/protocol').RemoteTaskSettings;
  /** A new session started in the background: list it without focusing it. */
  background?: boolean;
  /** The composer start that created this session. */
  startId?: string;
  /** The draft that start promoted; only it is replaced by the new session. */
  draftSessionId?: string;
  scope?: SessionScope;
  agentId?: string | null;
  source?: SessionSource;
  readOnly?: boolean;
  title?: string;
  cwd?: string;
  projectCwd?: string | null;
  /** Started with no project: cwd is a folder Aegis made for this chat. */
  isChat?: boolean;
  envMode?: ThreadEnvironmentMode;
  worktreePath?: string | null;
  associatedWorktreePath?: string | null;
  associatedWorktreeBranch?: string | null;
  associatedWorktreeRef?: string | null;
  /** The worktree this session's agent moved its work into; the Environment card follows it. */
  agentWorktreePath?: string | null;
  error?: string;
  provider?: AgentProvider;
  model?: string;
  betas?: string[];
  claudeAccessMode?: ClaudeAccessMode;
  claudeExecutionMode?: ClaudeExecutionMode;
  claudeReasoningEffort?: ClaudeReasoningEffort;
  codexExecutionMode?: CodexExecutionMode;
  codexPermissionMode?: CodexPermissionMode;
  codexReasoningEffort?: CodexReasoningEffort;
  codexFastMode?: boolean;
  kimiPermissionMode?: KimiPermissionMode;
  kimiThinking?: KimiThinking;
  grokPermissionMode?: GrokPermissionMode;
  grokReasoningEffort?: GrokReasoningEffort;
  deepseekPermissionMode?: DeepseekPermissionMode;
  deepseekAgentPreset?: DeepseekAgentPreset;
  deepseekReasoningEffort?: DeepseekReasoningEffort;
  devinPermissionMode?: DevinPermissionMode;
  /** Devin ACP `thought_level` value; open set, valid values vary per model. */
  devinThoughtLevel?: string;
  mimoPermissionMode?: MimoPermissionMode;
  /** MiMo model variant (reasoning effort); open set, read per model from the CLI. */
  mimoReasoningEffort?: string;
  minimaxPermissionMode?: MinimaxPermissionMode;
  /** MiniMax Code ACP `thinkingEffort` value; open set, valid values vary per model. */
  minimaxThinkingEffort?: string;
  /** Antigravity ACP session mode id, as agy offers it. */
  antigravityPermissionMode?: AntigravityPermissionMode;
  /** Antigravity ACP `thought_level` value; open set, valid values vary per model. */
  antigravityThoughtLevel?: string;
  opencodePermissionMode?: OpenCodePermissionMode;
  qoderPermissionMode?: QoderPermissionMode;
  bubblePermissionMode?: BubblePermissionMode;
  hiddenFromThreads?: boolean;
  channelId?: string;
  teamMode?: SessionTeamMode;
  teamId?: string | null;
}

export interface SessionHistoryPayload {
  sessionId: string;
  /** A history rewrite may detach the previous Codex thread while keeping its transcript. */
  codexThreadId?: string | null;
  status: SessionStatus;
  messages: StreamMessage[];
  cursor?: string | null;
  hasMore?: boolean;
}

export interface PermissionRequestPayload {
  sessionId: string;
  toolUseId: string;
  toolName: string;
  input: PermissionRequestInput;
  /**
   * Asked by a session on another Mac. Its answer carries allow/deny and
   * scope only (the host's command schema is strict), so the card offers
   * nothing that would be dropped on the way, such as a decline note.
   */
  remote?: boolean;
  /**
   * With `remote`: the name of the Mac that asked, when it takes an allow for
   * this request only there (Computer use, a request too long to send whole).
   * The card offers no allow, says where it is given, and can still decline.
   */
  allowOn?: string;
  /**
   * The agent that asks, when it is not the session's own: a delegate's
   * request shows in its parent's composer but comes from the delegate.
   */
  provider?: AgentProvider;
  /** Display-only hints for a request whose input stays the tool's own arguments (Qoder). */
  card?: PermissionCardHints;
}

/**
 * What the permission card may show about a request beyond its raw tool
 * arguments. Display only: nothing here is sent back to the agent, and the
 * host's checks (workflow policy, auto-approval) still read the raw input.
 */
export interface PermissionCardHints {
  /** The agent's own phrasing of the ask. */
  title?: string;
  /** Why it asks: the agent's description of the call or its decision reason. */
  description?: string;
  cwd?: string;
  /** What "don't ask again" covers; without it the choice isn't offered. */
  rememberScope?: string;
  /** A decline can carry the user's note back to the model. */
  acceptsDeclineMessage?: boolean;
}

export interface PermissionResponsePayload {
  sessionId: string;
  toolUseId: string;
  result: PermissionResult;
}

export interface PermissionResult {
  behavior: 'allow' | 'deny';
  updatedInput?: Record<string, unknown>;
  message?: string;
  scope?: 'once' | 'session';
  /** Aegis-only Computer Use grant. Never mapped to Codex persist. */
  computerUseGrant?: 'until-revoked';
  /**
   * Aegis-only: the question card's answers, keyed by question text, with
   * exact option labels and the "Other" text kept apart. `updatedInput.answers`
   * still carries the comma-joined strings AskUserQuestion expects; this sits
   * outside updatedInput so it never reaches a provider's tool input.
   */
  questionAnswers?: Record<string, QuestionAnswerSelection>;
}

export interface QuestionAnswerSelection {
  /** Option labels exactly as listed, in the order the user picked them. */
  selected: string[];
  /** Trimmed "Other" text, when the user typed one. */
  other?: string;
}

// AskUserQuestion 输入结构
export interface AskUserQuestionInput {
  questions: AskUserQuestion[];
  answers?: Record<string, string>;
}

export interface AskUserQuestion {
  question: string;
  header?: string;
  options?: { label: string; description?: string }[];
  multiSelect?: boolean;
}

export interface ExternalFilePermissionInput {
  kind: 'external-file-access';
  question: string;
  filePath: string;
  cwd: string;
  toolName: string;
}

export type CodexApprovalKind = 'command' | 'file-change' | 'permissions' | 'tool';

export interface BackgroundTaskInfo {
  taskId: string;
  /** The tool call that started it, when there is one. */
  toolUseId?: string;
  description: string;
  /** e.g. local_agent, local_bash, local_workflow. */
  taskType: string;
  subagentType?: string;
}

/** A Claude background task that ended, as its transcript row shows it. */
export interface BackgroundTaskOutcome {
  taskId: string;
  /** The tool call that started it, when there is one. */
  toolUseId?: string;
  status: 'completed' | 'failed' | 'stopped';
  /** The CLI's one-line account, e.g. `Background command "…" completed (exit code 0)`. */
  summary: string;
  /** The description the task started with, when the reporting process saw it start. */
  description?: string;
  taskType?: string;
}

export interface ClaudeContextUsage {
  model: string;
  totalTokens: number;
  maxTokens: number;
  percentage: number;
  /**
   * Rows as Claude Code lists them: content in the window ('used'), free
   * space, the compaction buffer, and deferred tool schemas that sit outside
   * the window until a tool search loads them. Sessions saved before free and
   * deferred rows were kept carry only 'used' and 'buffer'.
   */
  categories: Array<{ name: string; tokens: number; kind: 'used' | 'free' | 'buffer' | 'deferred' }>;
  /** How many items sit behind some used rows, when Claude Code listed them. */
  counts?: { mcpTools?: number; memoryFiles?: number; agents?: number; skills?: number };
}

export interface CodexApprovalPermissionInput {
  kind: 'codex-approval';
  approvalKind: CodexApprovalKind;
  method: string;
  question: string;
  title: string;
  toolName: string;
  reason?: string | null;
  command?: string | null;
  cwd?: string | null;
  filePath?: string | null;
  files?: string[];
  grantRoot?: string | null;
  permissionSummary?: string[];
  canAllowForSession?: boolean;
  /** Open on the decline option: approving takes a deliberate choice. */
  defaultToNo?: boolean;
  /**
   * What "don't ask again" covers, in the agent's terms ("Saved to your
   * Qoder settings"). The card says nothing about scope it wasn't told.
   */
  rememberScope?: string;
  /** A decline can carry the user's note back to the model. */
  acceptsDeclineMessage?: boolean;
}

export interface AcpPermissionOption {
  optionId: string;
  name: string;
  kind?: string;
  description?: string;
}

export interface AcpPermissionInput {
  kind: 'acp-permission';
  provider: 'kimi' | 'grok' | 'opencode' | 'bubble' | 'deepseek' | 'devin' | 'mimo' | 'minimax' | 'antigravity';
  question: string;
  title: string;
  toolName: string;
  options: AcpPermissionOption[];
  toolCall?: Record<string, unknown> | null;
  /** Why the agent asks, in its own words, when it says so apart from the call. */
  reason?: string;
}

export interface BrowserNavigationPermissionInput {
  kind: 'browser-navigation';
  question: string;
  url: string;
}

/** The first time an agent uses a simulator device. */
export interface IosSimulatorDevicePermissionInput {
  kind: 'ios-simulator-device';
  question: string;
  /** "iPhone 17 Pro · iOS 26.1" */
  device: string;
}

export interface ComputerUsePermissionInput {
  kind: 'computer-use';
  question: string;
  title: string;
  server: string | null;
  toolName: string;
  toolTitle: string | null;
  app: string | null;
  mutating: boolean;
  code: string | null;
  params: Record<string, unknown>;
  paramLines: Array<{ label: string; value: string }>;
  canAllowForSession: boolean;
  canAllowUntilRevoked: boolean;
}

export type PermissionRequestInput =
  | AskUserQuestionInput
  | ExternalFilePermissionInput
  | CodexApprovalPermissionInput
  | AcpPermissionInput
  | BrowserNavigationPermissionInput
  | IosSimulatorDevicePermissionInput
  | ComputerUsePermissionInput;

export interface RetryOutputSnapshot {
  uuid: string;
  createdAt: number;
  thinking: string;
  text: string;
  agentId?: string | null;
  agentRunId?: string | null;
}

// StreamMessage 类型（SDK 消息或内部消息）
/** A sent prompt taken back before the agent read it (see stream.prompts_withdrawn). */
export interface WithdrawnPrompt {
  promptId: string;
  /** When it was sent: withdrawn prompts return to the queue in send order. */
  sentAt: number;
  prompt: string;
  effectivePrompt: string;
  attachments: Attachment[];
  directoryReferences?: DirectoryReference[];
  design?: DesignPromptRef;
  designSelection?: DesignSelectionRef;
  designStyle?: DesignStyleRef;
  reviewComments?: ReviewComment[];
}

export type StreamMessageBase = {
  reportTasks?: ReportTask[];
  reportSources?: { sessionId: string; device: string; before: number }[];
  remotePictures?: import('./remote/pictures').TaskPicture[];
  /** reportPictures uses null for a known local delivery, [] for a remote turn
   * without usable images, and undefined for old history or turns without a remote lookup. */
  reportPictures?: import('./remote/pictures').TaskPicture[] | null;
  createdAt?: number;
  agentId?: string | null;
  agentRunId?: string | null;
  parentTurnId?: string | null;
  /**
   * Claude Agent SDK subagent attribution. Messages emitted while a Task
   * (subagent) tool call runs carry that Task's tool_use id here; top-level
   * messages leave it null/undefined. The transcript nests parented messages
   * under their Task row instead of rendering them inline.
   */
  parentToolUseId?: string | null;
  /**
   * Cross-agent delegation: messages mirrored into a parent session from a
   * delegated agent's hidden execution session carry that agent's provider
   * here, since the session-level provider no longer describes them.
   */
  sourceProvider?: AgentProvider | null;
  /**
   * Cross-agent delegation: the model the delegated agent actually runs
   * (from its runtime init, falling back to the lead's requested model).
   * The subagent panel header renders it.
   */
  sourceModel?: string | null;
};

export interface CompactMetadata {
  trigger: 'manual' | 'auto';
  preTokens: number;
  /** Context occupancy right after compaction, when the runtime reports it. */
  postTokens?: number;
}

export interface AvailableCommandInput {
  hint: string;
}

export interface AvailableCommand {
  name: string;
  description: string;
  input?: AvailableCommandInput;
  /**
   * Provider metadata for commands backed by a file (Grok ships skills and
   * built-ins in one ACP list; only skills carry a path). Lets the composer
   * classify an entry from what the agent reported instead of a local list.
   */
  meta?: { scope?: string; path?: string };
}

export type StreamMessage =
  | (StreamMessageBase & {
      type: 'user_prompt'; prompt: string; attachments?: Attachment[]; directoryReferences?: DirectoryReference[]; workflowPrompt?: WorkflowPromptKind; design?: DesignPromptRef; designSelection?: DesignSelectionRef;
      /** The style guide this design message was sent with (id null: none). Absent on messages from before styles were recorded. */
      designStyle?: DesignStyleRef;
      reviewComments?: ReviewComment[];
      /** Steered into the live turn: not a turn boundary (streaming and retry state carry on). */
      steer?: boolean;
      /** Claude: the prompt's SDK uuid (its host echo carries it), so a withdrawn steer can be removed. */
      promptId?: string;
      /**
       * Claude, sent into a busy runner: when the CLI read it (`createdAt` is
       * when it was sent). Work before and after a steer is timed from here.
       */
      startedAt?: number;
    })
  | (StreamMessageBase & {
      /** Durable, native completion metadata; never sent to the model as a prompt. */
      type: 'goal_completed';
      uuid: string;
      afterMessageId?: string;
      goal: import('./session-goal').ThreadGoal;
    })
  | (StreamMessageBase & {
      type: 'system';
      subtype: 'init';
      session_id: string;
      model: string;
      permissionMode: string;
      cwd: string;
      tools: string[];
      slash_commands?: string[];
      skills?: string[];
      mcp_servers?: McpServerStatus[];
      /** Opens a turn the CLI started on its own (a finished background task woke the agent). */
      selfStarted?: boolean;
    })
  | (StreamMessageBase & {
      type: 'system';
      subtype: 'available_commands_update';
      session_id: string;
      availableCommands: AvailableCommand[];
    })
  | (StreamMessageBase & {
      type: 'system';
      subtype: 'compact_boundary';
      uuid: string;
      session_id: string;
      compactionId?: string;
      compactMetadata: CompactMetadata;
    })
  // The main bot's agent was put on an empty thread here (libs/main-bot): the
  // conversation above stays on screen, the agent no longer has it. A row of
  // its own in the transcript.
  | (StreamMessageBase & {
      type: 'system';
      subtype: 'context_refreshed';
      uuid: string;
      session_id: string;
      /** 'auto': its context had filled up; absent or 'manual': the person asked. */
      trigger?: 'manual' | 'auto';
    })
  // A failed Codex resume that actually switched threads. Keep this outside
  // the assistant's work trace, including after the turn has finished.
  | (StreamMessageBase & {
      type: 'system';
      subtype: 'codex_thread_reset';
      uuid: string;
      session_id: string;
      reason: string;
    })
  // Emitted when the runtime starts compacting (PreCompact hook), so the UI
  // can show a live "Compacting…" status. The matching compact_boundary marks
  // the end of the compaction.
  | (StreamMessageBase & {
      type: 'system';
      subtype: 'compact_status';
      uuid: string;
      session_id: string;
      status: 'started' | 'interrupted';
      compactionId?: string;
      trigger: 'manual' | 'auto';
    })
  // The Claude session's running background tasks (subagents, workflows,
  // commands), replaced whole on every change. Live state for the composer's
  // background task list: never persisted, only the app's windows get it.
  | (StreamMessageBase & {
      type: 'system';
      subtype: 'background_tasks';
      uuid: string;
      session_id: string;
      tasks: BackgroundTaskInfo[];
    })
  | (StreamMessageBase & {
      type: 'system';
      subtype: 'approval_review';
      uuid: string;
      session_id: string;
      targetItemId?: string;
      review: ToolApprovalReview;
    })
  // A Claude background task ended (completed, failed or stopped): a
  // transcript row, so the outcome shows whether or not the agent mentions it.
  | (StreamMessageBase & {
      type: 'system';
      subtype: 'background_task_ended';
      uuid: string;
      session_id: string;
      outcome: BackgroundTaskOutcome;
    })
  // Claude Code's own context window usage after a turn (getContextUsage,
  // summary detail). Live state for the composer's context ring: never
  // persisted, and only the app's windows receive it.
  | (StreamMessageBase & {
      type: 'system';
      subtype: 'context_usage';
      uuid: string;
      session_id: string;
      contextUsage: ClaudeContextUsage;
    })
  // Emitted when an API request failed with a retryable error and the runtime
  // will retry after a delay. Displayed independently of the work trace.
  // A persisted api_retry_resolved marker records recovery even when only
  // ephemeral streaming deltas have arrived.
  | (StreamMessageBase & {
      type: 'system';
      subtype: 'api_retry';
      uuid: string;
      session_id: string;
      attempt: number;
      maxRetries: number;
      delayMs: number;
      /** HTTP status of the failed request; null for connection errors. */
      errorStatus: number | null;
      /** Display-only interrupted output. Never replayed as Claude conversation input. */
      snapshot?: RetryOutputSnapshot;
    })
  | (StreamMessageBase & {
      type: 'system';
      subtype: 'api_retry_resolved';
      uuid: string;
      session_id: string;
      retryId: string;
      /** Final snapshot after removing content covered by a late assistant commit. */
      snapshot?: RetryOutputSnapshot;
    })
  // Emitted right after a turn's `result`: unified diff of the whole working
  // tree across that turn (git tree snapshot before vs after). Captures file
  // edits made outside Edit/Write tools (MCP servers, terminal commands),
  // which tool-change records alone cannot see.
  | (StreamMessageBase & {
      type: 'system';
      subtype: 'turn_changes';
      uuid: string;
      session_id: string;
      turnChanges: { patch: string; truncated: boolean };
    })
  | (StreamMessageBase & {
      type: 'system';
      subtype: 'token_usage';
      uuid: string;
      session_id: string;
      provider: 'codex' | 'kimi' | 'grok' | 'deepseek' | 'bubble' | 'devin' | 'mimo' | 'minimax' | 'antigravity';
      model?: string;
      usage: CodexContextUsage;
      /**
       * Devin: true when the update follows a model request, whose usage it
       * carries; false when it restores the reading of a session loaded
       * again. Absent on updates stored before this was recorded.
       */
      requestUsage?: boolean;
    })
  | (StreamMessageBase & {
      type: 'assistant';
      uuid: string;
      message: AssistantMessage;
      streaming?: boolean;
      phase?: 'commentary' | 'final_answer';
      interrupted?: boolean;
      codexQuestion?: import('./codex-async-questions').CodexAsyncQuestion;
    })
  | (StreamMessageBase & {
      type: 'user'; uuid: string; message: UserMessage;
      /** The host's own echo of a prompt it sent (the SDK does not echo streaming input). */
      hostEcho?: boolean;
    })
  | (StreamMessageBase & {
      type: 'result';
      subtype: 'success' | string;
      duration_ms: number;
      total_cost_usd: number;
      /** Distinguishes a provider-reported zero from an adapter placeholder. */
      costSource?: 'reported' | 'estimated' | 'unavailable';
      /** Per-request coverage; partial returned amounts must not be counted twice. */
      costDetails?: ProviderCostDetails;
      usage: Usage;
      model?: string;
      /** Devin: the catalog name of `model` ("Claude Opus 5.5"). */
      modelLabel?: string;
      /** Devin: the thinking level (thought_level) the turn ran at, and its catalog name. */
      thoughtLevel?: string;
      thoughtLevelLabel?: string;
      /** Devin: what the turn billed (quota plans report messages only, credit plans also credits). */
      devinBilling?: { agentMessages: number; credits: number };
      /**
       * Qoder: the credits its session has used so far, as the CLI reports
       * them: running totals for the Qoder session (`sessionId`) and per
       * model. They carry over a resume, and a fork starts again from zero.
       * A turn's share is the difference from the result before it. `model`
       * is the turn's model under the names `byModel` uses.
       */
      qoderCredits?: { sessionId: string; total: number; byModel: Record<string, number>; model?: string };
      modelUsage?: Record<string, ClaudeModelUsage>;
      /** Provider-specific usage fold version for safe historical repair. */
      usageAccounting?: string;
      costEstimate?: ProviderCostEstimate;
      /** Allows reports to preserve request-time estimates across rate boundaries. */
      costAccounting?: string;
      /**
       * Claude: how many of the host's queued prompts this result answers.
       * Claude Code folds prompts that queue up during a turn into one turn
       * with one result, so a result can settle several sends. 0 when it
       * answers none (a turn the CLI started itself); absent when the CLI
       * does not say.
       */
      answeredPrompts?: number;
      /**
       * Set on a result that reached this task with copied history (fork,
       * handoff): the task the turn ran in. Such a row is transcript only;
       * its usage and cost are counted in that task, never here.
       */
      copiedFromSessionId?: string;
    })
  | (StreamMessageBase & {
      type: 'plan_update';
      uuid: string;
      turnId: string;
      explanation?: string | null;
      steps: PlanStep[];
    })
  | (StreamMessageBase & {
      // Turn-scope marker (codex): tells the renderer which turn is currently
      // running so turn-scoped UI (the active plan card) can match plan_update
      // turnIds against it. Transient — never persisted, never rendered.
      type: 'turn_started';
      uuid: string;
      turnId: string;
    })
  | (StreamMessageBase & {
      type: 'proposed_plan';
      uuid: string;
      planMarkdown: string;
      turnId?: string;
    })
  // Usage a stopped turn already incurred, kept for accounting only: the Usage
  // report and /cost count it, but it is no turn result and never part of the
  // transcript (history reads exclude it; history rewrites keep it).
  | (StreamMessageBase & {
      type: 'usage_record';
      uuid: string;
      duration_ms: number;
      total_cost_usd: number;
      costSource?: 'reported' | 'estimated' | 'unavailable';
      costDetails?: ProviderCostDetails;
      usage: Usage;
      model?: string;
      /** As on a result: a copy from that task, counted there. */
      copiedFromSessionId?: string;
    })
  | (StreamMessageBase & { type: 'stream_event'; event: StreamEvent })
  // A show_widget call's HTML while the model is still writing it. Transient:
  // never persisted; the chat draws it until the real tool call arrives.
  | (StreamMessageBase & { type: 'widget_draft'; toolUseId: string; html: string; title?: string })
  // A design_create / design_update call's boards while the model is still
  // writing them. Transient like widget drafts: the canvas draws them until
  // the call's real version lands.
  | (StreamMessageBase & { type: 'design_draft'; toolUseId: string; documentId?: string; operationId?: string; layout?: DesignDraftLayout[]; title?: string; boards: DesignDraftBoard[] })
  | (StreamMessageBase & { type: 'mcp_status'; servers: McpServerStatus[] });

// 简化的 Anthropic API 类型
export interface AssistantMessage {
  /** Native Anthropic-compatible stop reason; absent providers keep the terminal-result fallback. */
  stop_reason?: string | null;
  content: ContentBlock[];
}

export interface UserMessage {
  content: ContentBlock[];
}

export interface ToolApprovalReview {
  id: string;
  status: 'denied' | 'timedOut';
  reason?: string;
}

export type ToolCommandAction =
  | { type: 'read'; command?: string; path?: string; name?: string }
  | { type: 'search'; command?: string; query?: string; path?: string }
  | { type: 'listFiles'; command?: string; path?: string }
  | { type: 'unknown'; command: string };

/** Native execution metadata retained with the transcript, independent of display text. */
export interface ToolExecutionMetadata {
  /** Native shell stdout/stderr. Missing on older records and non-shell tools. */
  commandOutput?: 'text' | 'partial' | 'unavailable';
  /** Only present on a history preview. Resolve against the current session and tool id. */
  outputMessageId?: string;
  startedAt?: number;
  completedAt?: number;
  durationMs?: number;
  exitCode?: number;
  status?: 'running' | 'completed' | 'interrupted' | 'failed' | 'declined' | 'timedOut';
  background?: boolean;
  commandActions?: ToolCommandAction[];
  approvalReviews?: ToolApprovalReview[];
}

export type ContentBlock =
  | { type: 'text'; text: string }
  // `narration`: prose Claude wrote ahead of a tool call, returned as thinking (see narration-block.ts).
  | { type: 'thinking'; thinking: string; signature?: string; durationMs?: number; narration?: boolean }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown>; execution?: ToolExecutionMetadata }
  | { type: 'tool_result'; tool_use_id: string; content: string; displayContent?: string; is_error?: boolean; mediaRefs?: ComputerUseMediaRef[]; images?: Attachment[]; execution?: ToolExecutionMetadata }
  | { type: 'memory_citations'; citations: MemoryCitation[] };

export interface MemoryCitation {
  source: string;
  lineStart?: number;
  lineEnd?: number;
  note?: string;
}

// ===== Canonical tool kinds =====
// Provider-agnostic taxonomy used by the UI to drive icons, copy, and grouping
// without leaking specific tool names from any single provider (Claude / Codex
// / OpenCode). Adapters can map their native tool concepts onto this vocabulary;
// new providers slot in by adding entries to the classifier rather than UI code.
export type CanonicalToolKind =
  | 'reasoning'
  | 'file_read'
  | 'file_change'
  | 'command_execution'
  | 'pattern_search'
  | 'web_search'
  | 'mcp_tool_call'
  | 'subagent'
  | 'todo_update'
  | 'memory'
  | 'image_view'
  | 'approval'
  | 'computer_use'
  | 'unknown';

export interface StreamEvent {
  type: 'content_block_start' | 'content_block_delta' | 'content_block_stop';
  index?: number;
  delta?: { type: string; text?: string; thinking?: string; signature?: string };
}

export interface Usage {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  reasoning_output_tokens?: number | null;
  /** Native Grok Build prompt counts include cache reads and writes. */
  grokPromptIncludesCache?: boolean;
  cache_creation?: { ephemeral_1h_input_tokens?: number | null; ephemeral_5m_input_tokens?: number | null } | null;
  context_window?: number | null;
  total_tokens?: number | null;
}

export interface ProviderCostDetails {
  reportedUsd: number;
  estimatedUsd: number;
  reportedCount: number;
  estimatedCount: number;
  unpricedCount: number;
  /** Absent on older multi-request turns without a priced/unpriced split. */
  unpricedTokens?: number;
}

export interface ProviderCostEstimate {
  /** null means no verified price is available; never interpret it as free. */
  usd: number | null;
}

export interface CodexContextUsage {
  estimated?: boolean;
  inputTokens: number;
  cachedInputTokens: number;
  /** Tokens written to the cache, when the agent says (Devin). Part of inputTokens. */
  cacheWriteInputTokens?: number;
  outputTokens: number;
  reasoningOutputTokens: number;
  totalTokens: number;
  contextWindow: number;
  turnCostEstimate?: ProviderCostEstimate;
}

export interface ClaudeModelUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
  costUSD: number;
  contextWindow?: number;
  maxOutputTokens?: number;
  webSearchRequests?: number;
}

export interface LatestClaudeModelUsage {
  model: string;
  usage: ClaudeModelUsage;
}

export type AgentRuntimeState = 'ready' | 'login_required' | 'not_installed' | 'error';

export interface AgentRuntimeEntry {
  provider: AgentProvider;
  title: string;
  state: AgentRuntimeState;
  version: string | null;
  summary: string;
  detail: string | null;
  installCommand: string | null;
  /** True when Aegis can run the install itself (global npm package). */
  canAutoInstall: boolean;
  loginCommand: string | null;
  docsUrl: string | null;
  checkedAt: number;
}

export type AgentRuntimeInstallResult =
  | { ok: true }
  | {
      ok: false;
      reason: 'unsupported' | 'npm_missing' | 'permission_denied' | 'failed';
      message: string;
    };

export interface AgentRuntimeDirectoryReport {
  entries: AgentRuntimeEntry[];
  readyCount: number;
  checkedAt: number;
}

export interface UserProfile {
  displayName: string;
  handle: string;
  /** True when the user set the name themselves (vs. git/OS defaults). */
  customized: boolean;
}

export interface UserProfileUpdate {
  displayName: string | null;
  handle: string | null;
}

export type ClaudeUsageRangeDays = 7 | 30 | 90 | 365;

export interface ClaudeUsageModelSummary {
  model: string;
  inputTokens: number;
  /** Full prompt denominator, including cache reads and writes exactly once. */
  cacheInputTokens?: number;
  outputTokens: number;
  totalTokens: number;
  totalCostUsd: number;
  sessionCount: number;
  cacheReadTokens: number;
  /** Devin: billed agent messages and credits. */
  agentMessages?: number;
  credits?: number;
  /** Local ordinals for distinct sessions when combining aliases within a provider. */
  sessionOrdinals?: number[];
  /** The recorded ids behind a row shown under another name (Bubble's `<provider>:<id>`). */
  sourceModels?: string[];
}

export interface ClaudeUsageDailyPoint {
  date: string;
  totalTokens: number;
  byModel: Record<string, number>;
  byModelCostUsd?: Record<string, number>;
  /** Devin: billed agent messages and credits per model. */
  byModelAgentMessages?: Record<string, number>;
  byModelCredits?: Record<string, number>;
}

/** A range's tokens and cost, split by what was billed. */
export interface UsageCostByType {
  /** Input that was neither read from nor written to the cache. */
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  inputCostUsd: number;
  cacheReadCostUsd: number;
  cacheWriteCostUsd: number;
  outputCostUsd: number;
  /** Cost the agent returned for a model with no listed rates: there is nothing to split it by. */
  unsplitCostUsd: number;
}

export interface ClaudeUsageReport {
  rangeDays: ClaudeUsageRangeDays;
  costMode?: 'actual' | 'estimated' | 'partial' | 'unavailable';
  costBasis?: 'api-standard' | 'reported-and-api';
  costCoverage?: {
    pricedTokens: number;
    unpricedTokens: number;
    /** Mixed-price historical rows without a token split. */
    unknownTokens?: number;
    unpricedModels: string[];
  };
  note?: string;
  totals: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    totalCostUsd: number;
    sessionCount: number;
    cacheReadTokens: number;
    /** Claude Code reports no ratio until the main conversation has input. */
    cacheHitRate: number | null;
  };
  /** Devin: billed totals; present for Devin reports only. */
  billing?: {
    agentMessages: number;
    credits: number;
  };
  costByType?: UsageCostByType;
  models: ClaudeUsageModelSummary[];
  daily: ClaudeUsageDailyPoint[];
}

export type CodexRateLimitReachedType =
  | 'rate_limit_reached'
  | 'workspace_owner_credits_depleted'
  | 'workspace_member_credits_depleted'
  | 'workspace_owner_usage_limit_reached'
  | 'workspace_member_usage_limit_reached';

export interface CodexRateLimitWindow {
  usedPercent: number;
  remainingPercent: number;
  windowDurationMins: number | null;
  resetsAt: number | null;
}

export interface CodexCreditsSnapshot {
  hasCredits: boolean;
  unlimited: boolean;
  balance: string | null;
}

export interface CodexRateLimitSnapshot {
  limitId: string | null;
  limitName: string | null;
  primary: CodexRateLimitWindow | null;
  secondary: CodexRateLimitWindow | null;
  credits: CodexCreditsSnapshot | null;
  planType: string | null;
  rateLimitReachedType: CodexRateLimitReachedType | null;
}

/** Runtime status of one codex-managed MCP server (mcpServerStatus/list). */
export interface CodexMcpServerRuntimeStatus {
  name: string;
  authStatus: 'unsupported' | 'notLoggedIn' | 'bearerToken' | 'oAuth';
  toolNames: string[];
}

export interface CodexRateLimitReport {
  source: 'codex-app-server';
  fetchedAt: number;
  rateLimits: CodexRateLimitSnapshot | null;
  rateLimitsByLimitId: Record<string, CodexRateLimitSnapshot>;
}

export interface ClaudePlanUsageWindow {
  /** Percentage of the window used, 0-100. */
  utilization: number | null;
  /** Epoch ms when the window resets. */
  resetsAt: number | null;
}

export interface ClaudePlanModelWindow extends ClaudePlanUsageWindow {
  /** Server-supplied label for the model bucket (e.g. "Opus"). */
  displayName: string;
}

export interface ClaudePlanExtraUsage {
  isEnabled: boolean;
  monthlyLimit: number | null;
  usedCredits: number | null;
  utilization: number | null;
  currency: string | null;
}

export interface ClaudePlanUsageReport {
  source: 'claude-agent-sdk';
  fetchedAt: number;
  /** True when the latest live probe failed and this report was served from cache. */
  stale?: boolean;
  /** Reason the latest refresh failed when serving a stale cached report. */
  staleError?: string | null;
  /** claude.ai subscription type ('pro', 'max', ...) or null for API key / 3P sessions. */
  subscriptionType: string | null;
  /** False when plan rate limits do not apply (API key, Bedrock, Vertex, ...). */
  rateLimitsAvailable: boolean;
  fiveHour: ClaudePlanUsageWindow | null;
  sevenDay: ClaudePlanUsageWindow | null;
  sevenDayOpus: ClaudePlanUsageWindow | null;
  sevenDaySonnet: ClaudePlanUsageWindow | null;
  modelScoped: ClaudePlanModelWindow[];
  extraUsage: ClaudePlanExtraUsage | null;
}

export interface DevinPlanUsageWindow {
  /** Percentage of this quota window remaining, 0-100. */
  remainingPercent: number | null;
  /** Epoch ms when this quota window resets. */
  resetsAt: number | null;
}

export interface DevinPlanUsageReport {
  source: 'devin-cli-cache';
  fetchedAt: number;
  /** Account plan name as reported by Devin CLI (for example "Pro"). */
  subscriptionTier: string | null;
  daily: DevinPlanUsageWindow;
  weekly: DevinPlanUsageWindow;
}

export interface GrokPlanUsagePeriod {
  /** Server period kind, e.g. 'USAGE_PERIOD_TYPE_WEEKLY'. */
  type: string | null;
  /** Epoch ms when the current period started. */
  startsAt: number | null;
  /** Epoch ms when the current period ends (usage resets). */
  endsAt: number | null;
}

export interface GrokPlanUsageReport {
  source: 'grok-acp';
  fetchedAt: number;
  /** grok.com subscription tier (e.g. 'X Premium+') or null when unknown. */
  subscriptionTier: string | null;
  /** Percentage of the current period's included credits used, 0-100. */
  creditUsagePercent: number | null;
  currentPeriod: GrokPlanUsagePeriod | null;
  onDemandCap: number | null;
  onDemandUsed: number | null;
  prepaidBalance: number | null;
}

/** One Antigravity quota window inside a model group (e.g. 5h or weekly). */
export interface AntigravityQuotaBucket {
  /** Bucket id as reported by agy (e.g. 'gemini-5h', 'gemini-weekly', '3p-5h'). */
  id: string;
  /** Display name as reported by agy (e.g. 'Five Hour Limit Remaining'). */
  name: string;
  /** Optional status sentence from agy. */
  description: string | null;
  /** Window identifier from agy (e.g. '5h', 'weekly'). */
  window: string | null;
  /** Percentage of the window remaining, 0-100. */
  remainingPercent: number;
  /** Epoch ms when the bucket resets, or null when inactive / epoch 0. */
  resetsAt: number | null;
}

/** One model group in `agy --print /usage --output-format json`. */
export interface AntigravityQuotaGroup {
  /** Group name (e.g. 'Gemini Models', 'Claude and GPT models'). */
  name: string;
  /** Models sharing this group's limits, or null. */
  description: string | null;
  buckets: AntigravityQuotaBucket[];
}

export interface AntigravityPlanUsageReport {
  source: 'antigravity-cli';
  fetchedAt: number;
  /** False when account quotas do not apply (e.g. GEMINI_API_KEY sessions). */
  quotasAvailable: boolean;
  /** Policy note from agy, or null. */
  description: string | null;
  groups: AntigravityQuotaGroup[];
  /** Remaining AI credits from `agy --print /credits --output-format json`, or null. */
  remainingCredits: number | null;
  /** Upgrade URI from `/credits`, or null. */
  upgradeUri: string | null;
}

/** One Qoder account quota bucket (plan, add-on pack, or org resource package). */
export interface QoderPlanQuotaBucket {
  total: number | null;
  used: number | null;
  remaining: number | null;
  /** Percentage of the bucket used, 0-100. */
  percentage: number | null;
  /** Unit label as reported by qodercli, or null. */
  unit: string | null;
}

export interface QoderPlanUsageReport {
  source: 'qoder-sdk';
  fetchedAt: number;
  /** Account tier as reported by qodercli (e.g. 'free' | 'pro'), or null. */
  userType: string | null;
  /** Percentage of the plan quota used overall, 0-100. */
  totalUsagePercentage: number | null;
  isHighestTier: boolean;
  isQuotaExceeded: boolean;
  /** Epoch ms when the current quota period ends, or null. */
  expiresAt: number | null;
  upgradeUrl: string | null;
  userQuota: QoderPlanQuotaBucket | null;
  addOnQuota: QoderPlanQuotaBucket | null;
  orgResourcePackage: QoderPlanQuotaBucket | null;
}

/**
 * MiniMax Code's Token Plan, as its own sign-in reports it. `not-signed-in`
 * and `sign-in-expired` are about the mcode login; `not-subscribed` is an
 * account without a Token Plan (API key users, or credits only).
 */
export type MinimaxPlanUsageStatus = 'ok' | 'not-signed-in' | 'sign-in-expired' | 'not-subscribed';

/** One Token Plan quota window (the 5-hour or the weekly one). */
export interface MinimaxPlanUsageWindow {
  /** Percentage of the window remaining, 0-100; null when unlimited or not reported. */
  remainingPercent: number | null;
  /** Epoch ms when the window resets, or null. */
  resetsAt: number | null;
  /** The plan sets no limit on this window. */
  unlimited: boolean;
}

/** MiniMax credits, amounts as the decimal strings MiniMax returns (e.g. "54380.639"). */
export interface MinimaxCredits {
  /** Credits left to spend, bought and free together. */
  remaining: string;
  /** The bought part, or null when MiniMax does not split it. */
  purchased: string | null;
  /** The free (granted) part, or null when MiniMax does not split it. */
  free: string | null;
}

/**
 * MiniMax Code's account usage (mcode's /status and /usage data): the Token
 * Plan's quota windows and the credits, which pay for use without a Token
 * Plan too. Never carries the sign-in token.
 */
export interface MinimaxPlanUsageReport {
  source: 'minimax-token-plan';
  fetchedAt: number;
  /** The Token Plan's state; `not-subscribed` accounts may still hold credits. */
  status: MinimaxPlanUsageStatus;
  /** The mcode sign-in region: mainland China (`cn`) or international (`en`). */
  region: 'cn' | 'en';
  /** Null when the plan has no such window (or the status is not `ok`). */
  fiveHour: MinimaxPlanUsageWindow | null;
  weekly: MinimaxPlanUsageWindow | null;
  /** Token Plan tier as MiniMax names it, or null. */
  tier: string | null;
  /** Epoch ms when the Token Plan ends, or null. */
  expiresAt: number | null;
  /** The account's credits; null when they could not be read. */
  credits: MinimaxCredits | null;
}

/**
 * Outcome of a DeepSeek balance query. `unsupported` is a third-party endpoint
 * without the balance API; `unavailable` is a failed query to the official one.
 */
export type DeepseekBalanceStatus = 'ok' | 'no-key' | 'unsupported' | 'unauthorized' | 'unavailable';

/** One currency's balance, amounts as the decimal strings the API returns. */
export interface DeepseekBalanceInfo {
  /** ISO code as reported by the API ('CNY' or 'USD'). */
  currency: string;
  /** Granted plus topped-up balance. */
  totalBalance: string;
  /** Unexpired granted balance, or null when the endpoint omits it. */
  grantedBalance: string | null;
  /** Topped-up balance, or null when the endpoint omits it. */
  toppedUpBalance: string | null;
  /**
   * The API reports no total to measure against, so the share left (0-100) is
   * taken against `referenceBalance`: the balance when Aegis last saw it rise
   * (a top-up or grant). Null until the main process has tracked it.
   */
  remainingPercent: number | null;
  referenceBalance: string | null;
}

/** The DeepSeek API account balance behind the Harness key. Never carries the key. */
export interface DeepseekBalanceReport {
  source: 'deepseek-api';
  fetchedAt: number;
  status: DeepseekBalanceStatus;
  /** False when the account has no balance left for API calls (`is_available`). */
  isAvailable: boolean;
  balances: DeepseekBalanceInfo[];
}

/** Lightweight index entry for the chat outline rail: one per user prompt. */
export interface SessionUserPromptSummary {
  /** Epoch ms; matches the message's createdAt for history navigation. */
  createdAt: number;
  /** Prompt text truncated for preview display. */
  text: string;
  attachmentNames: string[];
  /** The turn's last top-level assistant text, truncated ('' while pending). */
  replyText: string;
  /** File names touched by the turn's mutating tool calls, in first-touch order. */
  changedFiles: string[];
}

export interface ChatMessageSearchMatch {
  snippet: string;
  messageType: 'user_prompt' | 'assistant' | 'user';
  createdAt: number;
}

export interface ChatSessionSearchResult {
  sessionId: string;
  sessionTitle: string;
  sessionSource?: SessionSource;
  sessionCwd?: string;
  sessionUpdatedAt: number;
  matchCount: number;
  matches: ChatMessageSearchMatch[];
}

export interface SkillMarketItem {
  id: string;
  owner: string;
  repo: string;
  skillId: string;
  name: string;
  source: string;
  installs: number;
  installsYesterday?: number;
  change?: number;
  detailUrl: string;
}

export interface SkillMarketDetail extends SkillMarketItem {
  repoUrl: string;
  installCommand: string;
  description: string;
  originalSource?: string;
  weeklyInstallsLabel?: string;
  securityAudits?: Array<{ name: string; status: string }>;
}

export interface SkillMarketInstallResult {
  ok: boolean;
  command: string;
  output: string;
  message?: string;
}

// GitHub pull-request directory (gh CLI backed)
export type PullRequestCheckState = 'success' | 'failure' | 'pending' | 'none';

export interface PullRequestCheckItem {
  name: string;
  workflowName?: string;
  state: 'passed' | 'failed' | 'pending' | 'skipped' | 'neutral';
  url?: string;
}

export interface PullRequestSummary {
  /** `owner/repo#number` */
  id: string;
  repo: string;
  number: number;
  title: string;
  author: string;
  isDraft: boolean;
  state: 'OPEN' | 'MERGED' | 'CLOSED';
  createdAt: string;
  updatedAt: string;
  url: string;
  role: 'authored' | 'reviewing' | 'both';
  headRefName?: string;
  baseRefName?: string;
  additions?: number;
  deletions?: number;
  /** Rolled-up CI state for the list row; the detail view carries per-check items. */
  checkState?: PullRequestCheckState;
  checkSummary?: string;
  /** GitHub reviewDecision: APPROVED / CHANGES_REQUESTED / REVIEW_REQUIRED; empty when reviews aren't required. */
  reviewDecision?: string;
  /** MERGEABLE / CONFLICTING / UNKNOWN */
  mergeable?: string;
}

export interface PullRequestComment {
  author: string;
  /** GitHub avatar URL (bots have no github.com/<login>.png page). */
  avatarUrl?: string;
  body: string;
  createdAt: string;
  url?: string;
  kind: 'comment' | 'review';
  /** Review verdict (APPROVED / CHANGES_REQUESTED / COMMENTED) for kind 'review'. */
  reviewState?: string;
}

export interface PullRequestDetail extends PullRequestSummary {
  authorName?: string;
  body: string;
  commentCount: number;
  comments: PullRequestComment[];
  reviewers: Array<{ login: string; state: string }>;
  checks: { state: PullRequestCheckState; summary: string; items: PullRequestCheckItem[] };
  mergeable?: string;
}

export interface PullRequestCommit {
  oid: string;
  messageHeadline: string;
  messageBody?: string;
  author: string;
  /** GitHub avatar when the commit email maps to an account. */
  avatarUrl?: string;
  authoredDate: string;
}

export interface PullRequestListResult {
  prs: PullRequestSummary[];
  fetchedAt: number;
  cached: boolean;
  error?: { kind: 'not_installed' | 'auth_required' | 'command_failed'; message: string };
}

// 系统监控类型（预留）
export interface StatisticsData {
  cpuUsage: number;
  memoryUsage: number;
}

export interface StaticData {
  cpuModel: string;
  totalMemory: number;
}
