import { readAsyncItem, type CodexAsyncQuestion } from '../../../shared/codex-async-questions';
import { questionAnswerValues, resolveQuestionAnswer } from '../../../shared/question-answers';
import { getCodexMcpServers, userCodexConfigPath } from '../codex-mcp-settings';
import { getWorkflowSessionPolicy } from '../workflow/session-hooks';
import { materializeGoalObjective, readGoalObjective } from '../codex-goal-objective';
import { normalizeCodexReasoningEffort } from '../../../shared/codex-reasoning';
import { validateGoalAction, type GoalAction, type ThreadGoal } from '../../../shared/session-goal';
import { getSessionProjectSources } from '../session-store';
import { getSessionReaderCodexArgs, SESSION_CALLER_ENV_VAR, SESSION_TOKEN_ENV_VAR } from '../session-http-server';
import { MAIN_BOT_INSTRUCTIONS } from '../../../shared/main-bot';
import { isMainBotSession } from '../main-bot/tools';
import {
  BROWSER_USE_CALLER_ENV_VAR,
  BROWSER_USE_TOKEN_ENV_VAR,
  getBrowserUseCodexCallerArgs,
} from '../browser-use-http-server';
import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from 'child_process';
import { EventEmitter } from 'events';
import { existsSync, promises as fsPromises, readFileSync } from 'fs';
import { homedir, tmpdir } from 'os';
import { join, resolve } from 'path';
import * as readline from 'readline';
import { setTimeout as delay } from 'node:timers/promises';
import { v4 as uuidv4 } from 'uuid';
import type {
  StreamMessage,
  Attachment,
  CodexExecutionMode,
  CodexPermissionMode,
  CodexReasoningEffort,
  PermissionResult,
  ProviderListPluginsResult,
  ProviderListSkillsResult,
  ProviderPluginAppSummary,
  ProviderPluginDescriptor,
  ProviderPluginDetail,
  ProviderPluginInterface,
  ProviderPluginSource,
  ProviderInputReference,
  ProviderReadPluginResult,
  CodexCreditsSnapshot,
  CodexMcpServerRuntimeStatus,
  CodexRateLimitReport,
  CodexRateLimitSnapshot,
  CodexRateLimitWindow,
  ProviderSkillDescriptor,
  McpServerStatus,
} from '../../../shared/types';
import { isDev } from '../../util';
import { resolveFastTier } from '../../../shared/codex-fast-tier';
import { buildCodexMcpConfigOverrideArgs } from '../codex-mcp-settings';
import {
  COMPUTER_USE_DENIED_TARGET_MESSAGE,
  COMPUTER_USE_LEASE_MESSAGE,
  codexFullAccessApprovalPolicy,
  computerUseLease,
  CODEX_COMPUTER_USE_PROCESS_MESSAGE,
  computerUseReadsAskAegis,
  injectsComputerUseServer,
  resolveComputerUseSpawnPolicy,
  type ComputerUseSpawnPolicy,
} from '../codex-computer-use';
import { computerUseGrants } from '../codex-computer-use-grants';
import {
  buildMcpElicitationResponse,
  isMcpElicitationMethod,
  MCP_APPROVAL_META,
  parseMcpToolApprovalElicitation,
} from '../codex-computer-use-elicitation';
import { isComputerUseMutatingTool, isDeniedComputerUseTarget } from '../../../shared/computer-use';

/** Whether a child process has not exited yet, by its own record of it. */
function isProcessAlive(child: Pick<ChildProcess, 'exitCode' | 'signalCode'>): boolean {
  return child.exitCode === null && child.signalCode === null;
}

/**
 * Terminate a child process with SIGTERM and escalate to SIGKILL if it ignores
 * SIGTERM past PROCESS_STOP_TIMEOUT_MS, resolving only once the OS process has
 * exited (or immediately for already-exited / non-EventEmitter test stubs).
 */
function terminateChildProcess(child: ChildProcess): Promise<void> {
  if (!isProcessAlive(child)) {
    try {
      child.kill();
    } catch {
      // ignore
    }
    return Promise.resolve();
  }
  if (typeof child.once !== 'function') {
    try {
      child.kill();
    } catch {
      // ignore
    }
    return Promise.resolve();
  }
  return new Promise<void>((resolveExit) => {
    let settled = false;
    let killTimer: ReturnType<typeof setTimeout> | null = null;
    let safetyTimer: ReturnType<typeof setTimeout> | null = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (killTimer) clearTimeout(killTimer);
      if (safetyTimer) clearTimeout(safetyTimer);
      resolveExit();
    };
    child.once('exit', finish);
    try {
      child.kill();
    } catch {
      finish();
      return;
    }
    if (!isProcessAlive(child)) {
      finish();
      return;
    }
    killTimer = setTimeout(() => {
      if (!isProcessAlive(child)) {
        finish();
        return;
      }
      try {
        child.kill('SIGKILL');
      } catch {
        finish();
        return;
      }
      safetyTimer = setTimeout(finish, 1_000);
      safetyTimer.unref?.();
    }, PROCESS_STOP_TIMEOUT_MS);
    killTimer.unref?.();
  });
}

// ── Types ──────────────────────────────────────────────────────────────────

// Codex app-server RequestId is `string | number` (generated schema, 0.144.3).
type JsonRpcId = number | string;

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id: JsonRpcId;
  method: string;
  params?: Record<string, unknown>;
}

interface JsonRpcNotification {
  jsonrpc: '2.0';
  method: string;
  params?: Record<string, unknown>;
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: JsonRpcId;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
}

/** JSON-RPC error response from the codex app-server, with code/data preserved. */
export class CodexRpcError extends Error {
  constructor(
    readonly method: string,
    readonly code: number | undefined,
    readonly data: unknown,
    readonly rpcMessage: string
  ) {
    super(`${method}: ${rpcMessage}`);
    this.name = 'CodexRpcError';
  }
}

export type CodexTransportFailureReason =
  | 'process_exit'
  | 'process_error'
  | 'spawn_failed'
  | 'stopped'
  | 'timeout'
  | 'stale_generation';

/** Transport-level failure (process death, timeout, stale generation). */
export class CodexRpcTransportError extends Error {
  constructor(readonly reason: CodexTransportFailureReason, readonly method?: string) {
    super(
      reason === 'timeout' && method
        ? `Timed out waiting for ${method}`
        : `Codex app-server transport failure (${reason})${method ? ` during ${method}` : ''}`
    );
    this.name = 'CodexRpcTransportError';
  }
}

/** The provider thread is already bound to another Aegis session. */
export class CodexThreadBindingError extends Error {
  constructor(readonly providerThreadId: string, readonly boundThreadId: string) {
    super('This Codex thread is already attached to another session');
    this.name = 'CodexThreadBindingError';
  }
}

interface CodexSession {
  threadId: string;
  providerThreadId: string;
  /** Process generation this session was created on (stale ops are rejected). */
  generation: number;
  cwd: string;
  activeTurnId?: string;
  completedQuestions?: Set<string>;
  lastCompletedTurnId?: string;
  status: 'connecting' | 'ready' | 'running' | 'interrupting' | 'error';
  lastError?: string;
  goal?: ThreadGoal | null;
  goalRevision?: number;
  model?: string;
  codexExecutionMode?: CodexExecutionMode;
  codexPermissionMode?: CodexPermissionMode;
  codexReasoningEffort?: CodexReasoningEffort;
  nativeReasoningEffort?: CodexReasoningEffort;
  codexFastMode?: boolean;
  /** Session+model keys that already produced a fast-unavailable notice. */
  fastModeNoticeKeys?: Set<string>;
}

interface PendingRequest {
  method: string;
  timeout: NodeJS.Timeout;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

interface PendingApproval {
  jsonRpcId: JsonRpcId;
  method: string;
  threadId: string;
  params?: Record<string, unknown>;
  /** The hold on the desktop taken for this action, given back when it is declined. */
  desktopHoldId?: string;
}

/**
 * One hold this manager took on the desktop for a Computer use action. Its id
 * is its own (never a JSON-RPC id: those start over with every process, so
 * two processes of one session would name each other's holds). It is given
 * back when its turn ends, when the action is declined, or when the process
 * it was taken under has exited; nothing else ends it.
 */
interface DesktopHold {
  threadId: string;
  turnId: string | null;
  /** The process the action runs under; null when there was none to watch. */
  child: ChildProcess | null;
}

/** In-flight stop confirmation, keyed by providerThreadId (P0-6). */
interface PendingInterrupt {
  turnId: string;
  aegisThreadId: string;
  generation: number;
  timer: NodeJS.Timeout;
}

interface CodexProfileInitializationState {
  ready: boolean;
  inFlight: Promise<void> | null;
}

export interface CodexModelServiceTier {
  id: string;
  name: string;
  description: string;
}

/** `review/start` target — internally tagged enum in the 0.144 protocol. */
export type CodexReviewTarget =
  | { type: 'uncommittedChanges' }
  | { type: 'baseBranch'; branch: string }
  | { type: 'commit'; sha: string }
  | { type: 'custom'; instructions: string };

export interface CodexModelCatalogEntry {
  id: string;
  model: string;
  displayName: string;
  hidden: boolean;
  isDefault?: boolean;
  serviceTiers: CodexModelServiceTier[];
  defaultServiceTier: string | null;
  supportedReasoningEfforts: string[];
  defaultReasoningEffort: string | null;
}

export { resolveFastTier };

function readCachedCodexFastTier(
  slug: string,
  codexHome?: string | null
): CodexModelServiceTier | null {
  const trimmed = slug.trim();
  if (!trimmed || trimmed === '(default)') return null;
  try {
    const cachePath = join(codexHome?.trim() || join(homedir(), '.codex'), 'models_cache.json');
    if (!existsSync(cachePath)) return null;
    const parsed = JSON.parse(readFileSync(cachePath, 'utf8')) as {
      models?: Array<{
        slug?: unknown;
        service_tiers?: unknown;
        serviceTiers?: unknown;
        default_service_tier?: unknown;
        defaultServiceTier?: unknown;
      }>;
    };
    const match = (parsed.models || []).find((entry) => entry.slug === trimmed);
    if (!match) return null;
    const rawTiers = Array.isArray(match.service_tiers)
      ? match.service_tiers
      : Array.isArray(match.serviceTiers)
        ? match.serviceTiers
        : [];
    const serviceTiers = rawTiers
      .map((tier) => {
        if (!tier || typeof tier !== 'object') return null;
        const id = (tier as { id?: unknown }).id;
        if (typeof id !== 'string' || !id.trim()) return null;
        const name = (tier as { name?: unknown }).name;
        const description = (tier as { description?: unknown }).description;
        return {
          id,
          name: typeof name === 'string' && name.trim() ? name : id,
          description: typeof description === 'string' ? description : '',
        };
      })
      .filter((tier): tier is CodexModelServiceTier => Boolean(tier));
    const defaultServiceTier =
      typeof match.default_service_tier === 'string'
        ? match.default_service_tier
        : typeof match.defaultServiceTier === 'string'
          ? match.defaultServiceTier
          : null;
    return resolveFastTier({ serviceTiers, defaultServiceTier });
  } catch {
    return null;
  }
}

interface CodexRunOptions {
  /** Workflow reviewer/advisor/planner: read-only sandbox, approvals routed to the app (which denies them). */
  workflowReadOnly?: boolean;
  /** A throwaway thread (naming a task): read-only like a workflow reviewer, and never written to disk, so Codex's own thread list never shows it. */
  ephemeral?: boolean;
  model?: string;
  codexExecutionMode?: CodexExecutionMode;
  codexPermissionMode?: CodexPermissionMode;
  codexReasoningEffort?: CodexReasoningEffort;
  codexFastMode?: boolean;
}

// ── Constants ──────────────────────────────────────────────────────────────

// Env overrides exist for the test harness only (verify:codex-app-server) —
// production always runs the defaults.
function envTimeout(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw > 0 ? raw : fallback;
}

const INITIALIZE_TIMEOUT_MS = envTimeout('AEGIS_CODEX_INITIALIZE_TIMEOUT_MS', 20_000);
const REQUEST_TIMEOUT_MS = envTimeout('AEGIS_CODEX_REQUEST_TIMEOUT_MS', 30_000);
// thread/start and thread/resume set up the whole thread before answering:
// config, MCP servers, plugins, and Codex's own state under CODEX_HOME.
const THREAD_START_TIMEOUT_MS = envTimeout('AEGIS_CODEX_THREAD_START_TIMEOUT_MS', 300_000);
// A previous app-server (including one outside Aegis) may still be
// releasing the rollout. Cover the normal SIGTERM/SIGKILL window.
const WRITER_RETRY_DELAYS_MS = [100, 250, 500, 1_000, 1_500];
// plugin/install may download plugin content (git clone / remote fetch).
const PLUGIN_INSTALL_TIMEOUT_MS = envTimeout('AEGIS_CODEX_PLUGIN_INSTALL_TIMEOUT_MS', 120_000);
const TURN_TIMEOUT_MS = envTimeout('AEGIS_CODEX_TURN_TIMEOUT_MS', 300_000);
// How long a stop waits for `turn/completed(interrupted)` before settling
// unconfirmed (P0-6).
const STOP_CONFIRM_TIMEOUT_MS = envTimeout('AEGIS_CODEX_STOP_CONFIRM_TIMEOUT_MS', 10_000);
const PROCESS_STOP_TIMEOUT_MS = envTimeout('AEGIS_CODEX_PROCESS_STOP_TIMEOUT_MS', 2_000);
// config/read before thread/start; a slow answer must not hold up the thread.
const CONFIG_READ_TIMEOUT_MS = envTimeout('AEGIS_CODEX_CONFIG_READ_TIMEOUT_MS', 5_000);

/**
 * Thread-level developer message for every new Aegis thread. Codex leaves MCP
 * tools out of the prompt (code mode lists them only in ALL_TOOLS) while its
 * own imagegen skill is listed and image_gen is a built-in tool, so "draw a
 * mockup" went to imagegen instead of the Aegis design canvas.
 */
const CODEX_DESIGN_CANVAS_INSTRUCTIONS =
  'Aegis provides a design canvas and design projects through its aegis-sessions tools (design_guide, design_create, design_update, design_project_create and the other design_* tools). ' +
  'When the user asks for a design, mockup, wireframe, UI screen, multi-screen app flow, interactive screen flow or 设计稿 / 画布, first ask your clarifying questions when the request is new or open-ended, then draw it on the Aegis canvas, starting with design_guide (design_create, design_update; use topic "components" for clickable Play interactions). ' +
  'Only when the user explicitly asks to write standalone .html/.jsx files in a folder on disk instead of the Design Canvas, make a design project with design_project_create and follow the instructions it returns. ' +
  'These tools may be left out of the tool description; they are still on the `tools` object, so find them by filtering ALL_TOOLS for names containing "design_". ' +
  'Use imagegen / image_gen only when the user explicitly wants a generated bitmap image such as a photo, illustration or texture, not for UI design. ' +
  "Aegis also keeps the user's own documents, Pages, outside any project: the aegis-sessions tools page_list, page_read, page_create and page_update read and change them. " +
  'A link aegis://pages/<pageId> names a page; read it with page_read. Find these tools the same way, by names containing "page_".';

function resolveSkillsDiscoveryCwd(cwd: string | undefined): string {
  const trimmed = cwd?.trim();
  return trimmed || homedir();
}

// Codex app-server emits these as housekeeping signal — we don't act on them yet,
// so swallow them silently instead of cluttering dev logs as "unhandled".
const IGNORED_NOTIFICATIONS = new Set<string>([
  'thread/status/changed',
  'fs/changed',
  'hook/started',
  'hook/completed',
  'warning',
  'deprecationNotice',
  'configWarning',
  'remoteControl/status/changed',
]);

function isTransientConnectionMessage(message: string): boolean {
  return /^Reconnecting\.\.\. \d+\/\d+$/i.test(message.trim());
}

// ── CodexAppServerManager ──────────────────────────────────────────────────

export class CodexAppServerManager extends EventEmitter {
  /**
   * Codex initializes/migrates one SQLite state store per profile. Separate
   * manager instances normally start in parallel, but two first-ever
   * initializers can race inside the same fresh store. Gate only that cold
   * initialize; after one succeeds, per-thread processes spawn concurrently.
   */
  private static readonly profileInitializationStates = new Map<
    string,
    CodexProfileInitializationState
  >();
  private child: ChildProcessWithoutNullStreams | null = null;
  private rl: readline.Interface | null = null;
  private nextRequestId = 1;
  // Keyed by String(id): JSON-RPC ids may be string or number on the wire.
  private pending = new Map<string, PendingRequest>();
  private sessions = new Map<string, CodexSession>();
  private pendingApprovals = new Map<string, PendingApproval>();
  private initialized = false;
  // Single-flight spawn barrier: concurrent ensureSpawned() calls await the
  // same in-flight promise; nothing proceeds before initialize completes.
  private spawnPromise: Promise<void> | null = null;
  /** Cancels a manager that is waiting behind another profile initializer. */
  private spawnAbortController: AbortController | null = null;
  /** Monotonic token: stop() invalidates every admitted spawn attempt. */
  private lifecycleEpoch = 0;
  // Monotonic process generation. Sessions/handlers capture it so events from
  // a dead child and operations on stale sessions can be rejected.
  private generation = 0;
  // Stop confirmations awaiting the interrupted turn's terminal (P0-6).
  private pendingInterrupts = new Map<string, PendingInterrupt>();
  // providerThreadId of a sub-agent thread → root Aegis threadId (P0-7).
  private descendantThreadMap = new Map<string, string>();
  private modelCatalog: { generation: number; models: CodexModelCatalogEntry[] } | null = null;
  private modelCatalogPromise: Promise<CodexModelCatalogEntry[]> | null = null;
  private skillsCache = new Map<string, ProviderListSkillsResult>();
  private pluginsCache = new Map<string, ProviderListPluginsResult>();
  private pluginDetailCache = new Map<string, ProviderReadPluginResult>();
  private lastActiveThreadId: string | null = null;
  // One compaction reaches us twice (deprecated `thread/compacted` notification
  // + `contextCompaction` item). Use native item IDs; older ID-less events
  // need a bounded time fallback.
  private static readonly COMPACTION_DEDUPE_MS = 5000;
  private lastCompactionEmitAt = new Map<string, number>();
  private lastCompactionItemId = new Map<string, string>();
  private activeCompactionItemId = new Map<string, string>();
  // $CODEX_HOME as reported by the server's initialize response — where
  // auth.json lives for chatgptAuthTokens/refresh answers.
  private codexHome: string | null = null;
  // The access token last handed to a chatgptAuthTokens/refresh request.
  // Codex asks after a 401: replaying the exact token that just failed
  // would 401 → refresh → 401 forever, so a repeat inside this window is
  // answered with an error instead (codex then fails auth normally).
  private static readonly AUTH_REFRESH_REPLAY_WINDOW_MS = 30_000;
  private lastAuthRefreshAnswer: { accessToken: string; at: number } | null = null;
  private computerUsePolicy: ComputerUseSpawnPolicy = 'mutating';
  /** Whether this process's Computer use read tools ask Aegis before they run (not in Auto mode). */
  private computerUseReadsAsk = true;
  /** Whether this process was given Aegis's Computer use server at spawn. */
  private computerUseInjected = false;
  private desktopHolds = new Map<string, DesktopHold>();
  private watchedChildren = new WeakSet<object>();

  /**
   * The Aegis session this app-server serves (one per thread runtime). Its
   * aegis-sessions entry then names that session, so design calls are bound
   * to it instead of being matched against running sessions' histories.
   * Unset for the shared catalog and shared read-only managers.
   */
  private readonly callerSessionId: string | undefined;
  /** Shared persistent process for ephemeral and read-only workflow threads. */
  private readonly readOnly: boolean;
  /** Process generation whose configured MCP/plugin names have been learned. */
  private mcpNamesLearnedGeneration = 0;
  private mcpNamesLearnPromise: Promise<void> | null = null;
  /** Per-process MCP servers declared in this child's own spawn `-c` args. */
  private spawnDefinedMcpServers = new Set<string>();
  /** Per-process configured (non-plugin) MCP server names reported by mcpServerStatus/list. */
  private seenMcpServerNames = new Set<string>();
  /** Per-process plugin-provided MCP servers → the plugin that provides them. */
  private mcpServerPlugins = new Map<string, string>();
  /** True once this generation was launched via doSpawn (so spawnDefinedMcpServers is authoritative for Aegis catalog entries). */
  private spawnedWithRealArgs = false;
  /** OS child teardown promises still waiting for 'exit' after SIGTERM/SIGKILL. */
  private retiringChildren = new Set<Promise<void>>();

  constructor(
    private readonly binaryPath = 'codex',
    private readonly clientVersion = '0.0.0',
    options: { callerSessionId?: string; readOnly?: boolean } = {}
  ) {
    super();
    this.callerSessionId = options.readOnly ? undefined : options.callerSessionId;
    this.readOnly = options.readOnly === true;
    if (this.readOnly) {
      this.computerUsePolicy = 'read-only';
      this.computerUseReadsAsk = true;
    }
  }

  /** Force the next read-only thread start to re-list MCP/plugin servers (e.g. after plugin changes). */
  invalidateMcpServerNameCache(): void {
    this.mcpNamesLearnedGeneration = 0;
    this.mcpNamesLearnPromise = null;
  }

  // ── Lifecycle ────────────────────────────────────────────────────────────

  async spawn(cwd: string): Promise<void> {
    return this.ensureSpawned(cwd);
  }

  getProcessId(): number | null {
    return this.child?.pid ?? null;
  }

  getGeneration(): number {
    return this.generation;
  }

  private async doSpawn(cwd: string): Promise<void> {
    if (this.child) {
      return;
    }

    this.generation += 1;
    const gen = this.generation;
    const epoch = this.lifecycleEpoch;
    const signal = this.spawnAbortController?.signal;
    // Capture launch settings before awaiting the app-tool endpoint. Other
    // managers can start while it binds; they must not alter this launch.
    const launchEnv = { ...process.env };
    const configArgs = this.readOnly
      ? buildCodexMcpConfigOverrideArgs({ readOnlyProcess: true })
      : buildCodexMcpConfigOverrideArgs({
          computerUsePolicy: this.computerUsePolicy,
          computerUseReadsAsk: this.computerUseReadsAsk,
        });
    this.computerUseInjected = this.readOnly ? false : injectsComputerUseServer(configArgs);
    const reader = this.readOnly
      ? { args: [], env: {} }
      : await getSessionReaderCodexArgs(this.callerSessionId);
    const browser =
      !this.readOnly && this.callerSessionId
        ? await getBrowserUseCodexCallerArgs(this.callerSessionId)
        : { args: [], env: {} };
    const readerArgs = [...reader.args, ...browser.args];
    this.spawnDefinedMcpServers = extractSpawnDefinedMcpServers([...configArgs, ...readerArgs]);
    this.spawnedWithRealArgs = true;
    if (epoch !== this.lifecycleEpoch || signal?.aborted) throw new CodexRpcTransportError('stopped', 'initialize');
    if (!this.readOnly) {
      launchEnv[SESSION_TOKEN_ENV_VAR] = process.env[SESSION_TOKEN_ENV_VAR];
    } else {
      delete launchEnv[SESSION_TOKEN_ENV_VAR];
      delete launchEnv[BROWSER_USE_TOKEN_ENV_VAR];
    }
    // Only this runtime's own caller value, never one inherited from Aegis's environment.
    delete launchEnv[SESSION_CALLER_ENV_VAR];
    delete launchEnv[BROWSER_USE_CALLER_ENV_VAR];
    Object.assign(launchEnv, reader.env, browser.env);

    const child = spawn(
      this.binaryPath,
      ['app-server', ...configArgs, ...readerArgs],
      {
      // Keep the persistent shared read-only process off transient worktree dirs.
      cwd: this.readOnly ? tmpdir() : cwd,
      env: launchEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: process.platform === 'win32',
    });

    this.child = child;

    const rl = readline.createInterface({ input: child.stdout });
    this.rl = rl;

    rl.on('line', (line) => this.handleStdoutLine(line));

    child.on('exit', (code, signal) => {
      // Stale exit from a replaced child must not tear down the new one.
      if (this.child !== child) return;
      if (isDev()) {
        console.log('[Codex AppServer] process exited', { code, signal });
      }
      // Drain stop/approval lifecycle events while the adapter still owns
      // this manager. The process failure event is the ownership terminal;
      // emitting it first would make the adapter's stale-manager guard drop
      // the cleanup events that follow.
      this.cleanupGeneration(gen, 'process_exit');
      this.emit('process_exit', { code, signal });
    });

    child.on('error', (error) => {
      console.error('[Codex AppServer] process error', error);
      if (this.child !== child) return;
      this.cleanupGeneration(gen, 'process_error');
      this.emit('process_error', error);
    });

    child.stderr?.on('data', (chunk) => {
      const line = String(chunk).trim();
      if (line) {
        if (isDev()) {
          console.warn('[Codex AppServer stderr]', line);
        }
        // Check for auth errors
        if (
          /(refresh_token_reused|refresh token has already been used|sign in again)/i.test(line)
        ) {
          this.emit(
            'auth_error',
            new Error(
              'Codex authentication failed. Please sign out and sign in again.'
            )
          );
        }
      }
    });

    // Initialize handshake. On failure, tear the child down completely so the
    // next ensureSpawned() retries with a fresh process instead of short-
    // circuiting on a half-initialized child.
    try {
      const initResult = await this.sendRequest('initialize', {
        clientInfo: {
          name: 'aegis',
          title: 'Aegis',
          version: this.clientVersion,
        },
        capabilities: {
          experimentalApi: true,
        },
      }, INITIALIZE_TIMEOUT_MS);
      // The server's own answer for where $CODEX_HOME resolves — the
      // authoritative auth.json location (env-based guessing breaks under
      // wrapper setups that repoint CODEX_HOME).
      this.codexHome = this.readString(this.asObject(initResult) ?? {}, 'codexHome') || null;
    } catch (error) {
      this.cleanupGeneration(gen, 'spawn_failed');
      throw error;
    }

    this.writeMessage({ method: 'initialized' });
    this.initialized = true;

    // Warm the authoritative model catalog (including serviceTiers for Fast
    // mode and supportedReasoningEfforts) without blocking spawn completion.
    void this.listModels().catch(() => {});

    if (isDev()) {
      console.log('[Codex AppServer] initialized');
    }
  }

  private profileInitializationKey(): string {
    const sqliteHome = process.env.CODEX_SQLITE_HOME?.trim();
    const codexHome = process.env.CODEX_HOME?.trim();
    const stateHome = sqliteHome
      ? `sqlite:${resolve(sqliteHome)}`
      : `codex:${resolve(codexHome || join(homedir(), '.codex'))}`;
    // A different binary/version may own a different migration level even if
    // the state directory is unchanged.
    return `${resolve(this.binaryPath)}\0${this.clientVersion}\0${stateHome}`;
  }

  private assertSpawnLifecycleCurrent(epoch: number, signal: AbortSignal): void {
    if (signal.aborted || this.lifecycleEpoch !== epoch) {
      throw new CodexRpcTransportError('stopped', 'initialize');
    }
  }

  private waitForProfileInitializationAttempt(
    attempt: Promise<void>,
    signal: AbortSignal
  ): Promise<void> {
    if (signal.aborted) {
      return Promise.reject(new CodexRpcTransportError('stopped', 'initialize'));
    }
    return new Promise<void>((resolveWait, rejectWait) => {
      const onAbort = () => {
        cleanup();
        rejectWait(new CodexRpcTransportError('stopped', 'initialize'));
      };
      const cleanup = () => signal.removeEventListener('abort', onAbort);
      signal.addEventListener('abort', onAbort, { once: true });
      void attempt.then(
        () => {
          cleanup();
          resolveWait();
        },
        (error) => {
          cleanup();
          rejectWait(error);
        }
      );
    });
  }

  private async spawnAfterProfileInitializationGate(
    cwd: string,
    epoch: number,
    signal: AbortSignal
  ): Promise<void> {
    const key = this.profileInitializationKey();
    let state = CodexAppServerManager.profileInitializationStates.get(key);
    if (!state) {
      state = { ready: false, inFlight: null };
      CodexAppServerManager.profileInitializationStates.set(key, state);
    }

    while (!state.ready) {
      this.assertSpawnLifecycleCurrent(epoch, signal);
      if (state.inFlight) {
        try {
          await this.waitForProfileInitializationAttempt(state.inFlight, signal);
        } catch {
          this.assertSpawnLifecycleCurrent(epoch, signal);
          // The owner failed before completing initialize. Re-check the gate:
          // exactly one waiter will claim the next attempt; others follow it.
        }
        continue;
      }

      const attempt = this.doSpawn(cwd);
      state.inFlight = attempt;
      try {
        await this.waitForProfileInitializationAttempt(attempt, signal);
        this.assertSpawnLifecycleCurrent(epoch, signal);
        state.ready = true;
        return;
      } finally {
        if (state.inFlight === attempt) state.inFlight = null;
      }
    }

    this.assertSpawnLifecycleCurrent(epoch, signal);
    await this.doSpawn(cwd);
    this.assertSpawnLifecycleCurrent(epoch, signal);
  }

  async stop(): Promise<void> {
    const spawnPromise = this.spawnPromise;
    this.lifecycleEpoch += 1;
    this.spawnAbortController?.abort();
    this.cleanupGeneration(this.generation, 'stopped');
    await Promise.allSettled([
      ...this.retiringChildren,
      ...(spawnPromise ? [spawnPromise] : []),
    ]);
    // Drain any child that transitioned into retiringChildren while spawnPromise unwound.
    if (this.retiringChildren.size > 0) {
      await Promise.allSettled([...this.retiringChildren]);
    }
  }

  /**
   * Synchronous, quiet per-thread disposal used by the adapter's errored-runner
   * path. Pending approval cards are dismissed while event routing is still
   * live, but pending stop confirmations are cancelled without emitting
   * stop_settled (disposeSession's contract forbids stop side effects).
   */
  disposeSessionResources(threadId: string): void {
    const session = this.sessions.get(threadId);
    // With a turn still going, what Computer use was doing for it may be too.
    const turnOver = !session?.activeTurnId;
    if (session) {
      // On a shared persistent process, disposing one thread does not kill the
      // OS child — send a best-effort interrupt so an active turn stops burning
      // tokens in the background.
      if (
        session.activeTurnId &&
        session.generation === this.generation &&
        this.child?.stdin?.writable
      ) {
        try {
          this.writeMessage({
            jsonrpc: '2.0',
            id: this.nextRequestId++,
            method: 'turn/interrupt',
            params: {
              threadId: session.providerThreadId,
              turnId: session.activeTurnId,
            },
          });
        } catch {
          // Best-effort only: disposeSession is synchronous and quiet.
        }
      }
      const pendingInterrupt = this.pendingInterrupts.get(session.providerThreadId);
      if (pendingInterrupt) {
        clearTimeout(pendingInterrupt.timer);
        this.pendingInterrupts.delete(session.providerThreadId);
      }
      this.activeCompactionItemId.delete(threadId);
      this.lastCompactionItemId.delete(threadId);
      this.lastCompactionEmitAt.delete(threadId);
      this.sessions.delete(threadId);
      if (this.lastActiveThreadId === threadId) {
        this.lastActiveThreadId = this.findMostRecentFallbackThreadId();
      }
    }
    this.declineApprovalsForThread(threadId, turnOver);
  }

  /**
   * Tear down the given generation: reject in-flight RPCs, settle pending
   * stop confirmations, dismiss pending approvals, kill the child. No-ops on
   * stale generations so a late exit can't clobber a replacement process.
   */
  private cleanupGeneration(gen: number, reason: CodexTransportFailureReason): void {
    if (gen !== this.generation) return;

    for (const pending of this.pending.values()) {
      clearTimeout(pending.timeout);
      pending.reject(new CodexRpcTransportError(reason, pending.method));
    }
    this.pending.clear();

    // Settle stop confirmations immediately — the UI shouldn't sit in
    // "stopping" for the remaining timeout after the process is gone.
    const pendingInterrupts = [...this.pendingInterrupts.entries()];
    this.pendingInterrupts.clear();
    const pendingApprovals = [...this.pendingApprovals.entries()];
    this.pendingApprovals.clear();
    for (const [providerThreadId, interrupt] of pendingInterrupts) {
      clearTimeout(interrupt.timer);
      this.emit('stop_settled', {
        aegisThreadId: interrupt.aegisThreadId,
        providerThreadId,
        generation: interrupt.generation,
        confirmed: false,
        managerTerminating: true,
      });
    }

    // The JSON-RPC ids of these approvals can never be answered now; tell the
    // UI to drop the cards instead of leaving them pointing at dead requests.
    // The desktop goes back when the process is gone, whatever this cleanup
    // was called for: after an exit it already is, after a stop or an error
    // it may still be running and is waited for.
    for (const [requestId, approval] of pendingApprovals) {
      this.handBackDesktop(approval.threadId, false);
      computerUseGrants.revokeThread(approval.threadId, 'runtime-gone');
      this.emit('approval_dismissed', { requestId, threadId: approval.threadId });
    }
    for (const session of this.sessions.values()) {
      this.handBackDesktop(session.threadId, false);
      computerUseGrants.revokeThread(session.threadId, 'runtime-gone');
    }

    if (this.rl) {
      this.rl.close();
      this.rl = null;
    }
    if (this.child) {
      const child = this.child;
      this.child = null;
      const exiting = terminateChildProcess(child);
      this.retiringChildren.add(exiting);
      void exiting.finally(() => this.retiringChildren.delete(exiting));
    }
    this.initialized = false;
    this.mcpNamesLearnedGeneration = 0;
    this.mcpNamesLearnPromise = null;
    this.spawnDefinedMcpServers.clear();
    this.seenMcpServerNames.clear();
    this.mcpServerPlugins.clear();
    this.spawnedWithRealArgs = false;
    this.activeCompactionItemId.clear();
    this.lastCompactionItemId.clear();
    this.lastCompactionEmitAt.clear();
    this.sessions.clear();
    this.descendantThreadMap.clear();
    this.modelCatalog = null;
    this.modelCatalogPromise = null;
    this.lastActiveThreadId = null;
  }

  // ── Discovery ───────────────────────────────────────────────────────────────

  async listSkills(input: {
    cwd?: string;
    threadId?: string;
    forceReload?: boolean;
  }): Promise<ProviderListSkillsResult> {
    const cwd = resolveSkillsDiscoveryCwd(input.cwd);

    const cacheKey = JSON.stringify({ cwd, threadId: input.threadId?.trim() || null });
    if (!input.forceReload) {
      const cached = this.skillsCache.get(cacheKey);
      if (cached) return { ...cached, cached: true };
    }

    await this.ensureSpawned(cwd);
    const response = (await this.sendRequest<Record<string, unknown>>(
      'skills/list',
      {
        cwds: [cwd],
        ...(input.forceReload ? { forceReload: true } : {}),
      },
      REQUEST_TIMEOUT_MS
    )) as Record<string, unknown>;

    const result: ProviderListSkillsResult = {
      skills: this.parseSkillsListResponse(response, cwd),
      source: 'codex-app-server',
      cached: false,
    };
    this.skillsCache.set(cacheKey, result);
    return result;
  }

  async listPlugins(input: {
    cwd?: string;
    threadId?: string;
    forceReload?: boolean;
  }): Promise<ProviderListPluginsResult> {
    const cwd = input.cwd?.trim() || null;
    const cacheKey = JSON.stringify({ cwd, threadId: input.threadId?.trim() || null });
    if (!input.forceReload) {
      const cached = this.pluginsCache.get(cacheKey);
      if (cached) return { ...cached, cached: true };
    }

    await this.ensureSpawned(cwd || process.cwd());
    const response = (await this.sendRequest<Record<string, unknown>>(
      'plugin/list',
      cwd ? { cwds: [cwd] } : {},
      REQUEST_TIMEOUT_MS
    )) as Record<string, unknown>;

    const result: ProviderListPluginsResult = {
      ...this.parsePluginListResponse(response),
      source: 'codex-app-server',
      cached: false,
    };
    this.pluginsCache.set(cacheKey, result);
    return result;
  }

  async readPlugin(input: {
    marketplacePath?: string | null;
    remoteMarketplaceName?: string | null;
    pluginName: string;
  }): Promise<ProviderReadPluginResult> {
    const marketplacePath = input.marketplacePath?.trim() || null;
    const remoteMarketplaceName = input.remoteMarketplaceName?.trim() || null;
    const pluginName = input.pluginName.trim();
    const cacheKey = JSON.stringify({ marketplacePath, remoteMarketplaceName, pluginName });
    const cached = this.pluginDetailCache.get(cacheKey);
    if (cached) return { ...cached, cached: true };

    await this.ensureSpawned(process.cwd());
    const response = (await this.sendRequest<Record<string, unknown>>(
      'plugin/read',
      {
        ...(marketplacePath ? { marketplacePath } : {}),
        ...(remoteMarketplaceName ? { remoteMarketplaceName } : {}),
        pluginName,
      },
      REQUEST_TIMEOUT_MS
    )) as Record<string, unknown>;

    const result: ProviderReadPluginResult = {
      plugin: this.parsePluginReadResponse(response),
      source: 'codex-app-server',
      cached: false,
    };
    this.pluginDetailCache.set(cacheKey, result);
    return result;
  }

  async installPlugin(input: {
    marketplacePath?: string | null;
    remoteMarketplaceName?: string | null;
    pluginName: string;
  }): Promise<void> {
    const marketplacePath = input.marketplacePath?.trim() || null;
    const remoteMarketplaceName = input.remoteMarketplaceName?.trim() || null;
    await this.ensureSpawned(process.cwd());
    await this.sendRequest(
      'plugin/install',
      {
        ...(marketplacePath ? { marketplacePath } : {}),
        ...(remoteMarketplaceName ? { remoteMarketplaceName } : {}),
        pluginName: input.pluginName.trim(),
      },
      PLUGIN_INSTALL_TIMEOUT_MS
    );
    this.invalidatePluginCaches();
  }

  async uninstallPlugin(input: { pluginId: string }): Promise<void> {
    await this.ensureSpawned(process.cwd());
    await this.sendRequest(
      'plugin/uninstall',
      { pluginId: input.pluginId.trim() },
      REQUEST_TIMEOUT_MS
    );
    this.invalidatePluginCaches();
  }

  /** Install state changed — cached plugin lists/details are stale. */
  private invalidatePluginCaches(): void {
    this.pluginsCache.clear();
    this.pluginDetailCache.clear();
  }

  /**
   * Ask the server for the current status of every configured MCP server.
   * `toolsAndAuthOnly` skips the resource inventory — the settings panel only
   * needs names, auth state, and tool names.
   */
  /** Learn every configured MCP server name (plugins included) once per process generation before a read-only thread starts. */
  private async learnMcpServerNames(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      throw new CodexRpcTransportError('stopped', 'mcpServerStatus/list');
    }
    const gen = this.generation;
    if (gen > 0 && this.mcpNamesLearnedGeneration === gen) return;
    if (this.mcpNamesLearnPromise) {
      await CodexAppServerManager.awaitWithAbort(this.mcpNamesLearnPromise, 'mcpServerStatus/list', signal);
      return;
    }
    const task = (async () => {
      try {
        const nextSeen = new Set<string>();
        const nextPlugins = new Map<string, string>();
        let cursor: string | null = null;
        for (let page = 0; page < 20; page += 1) {
          const response = (await this.sendRequest<Record<string, unknown>>(
            'mcpServerStatus/list',
            { detail: 'toolsAndAuthOnly', ...(cursor ? { cursor } : {}) },
            REQUEST_TIMEOUT_MS
          )) as Record<string, unknown>;
          for (const raw of Array.isArray(response?.data) ? response.data : []) {
            const record = this.asObject(raw);
            const name = record ? this.readString(record, 'name') : null;
            if (!record || !name) continue;
            const pluginId = this.readString(record, 'pluginId');
            if (pluginId) nextPlugins.set(name, pluginId);
            else nextSeen.add(name);
          }
          cursor = typeof response?.nextCursor === 'string' && response.nextCursor ? response.nextCursor : null;
          if (!cursor) break;
        }
        if (this.generation === gen && gen > 0) {
          this.seenMcpServerNames = nextSeen;
          this.mcpServerPlugins = nextPlugins;
          this.mcpNamesLearnedGeneration = gen;
        }
      } catch (error) {
        if (error instanceof CodexRpcTransportError) {
          throw error;
        }
        console.warn('[Codex AppServer] could not list MCP servers for a read-only thread:', error);
      }
    })();
    this.mcpNamesLearnPromise = task;
    // Prevent unhandled rejection if the initiator aborts before the shared task settles.
    void task.catch(() => {});
    try {
      await CodexAppServerManager.awaitWithAbort(task, 'mcpServerStatus/list', signal);
    } finally {
      if (this.mcpNamesLearnPromise === task) {
        this.mcpNamesLearnPromise = null;
      }
    }
  }

  /** Stop cancels this caller's wait without cancelling shared work or process cleanup. */
  static awaitWithAbort<T>(promise: Promise<T>, method: string, signal?: AbortSignal): Promise<T> {
    if (!signal) return promise;
    if (signal.aborted) {
      return Promise.reject(new CodexRpcTransportError('stopped', method));
    }
    return new Promise<T>((resolveWait, rejectWait) => {
      const onAbort = () => {
        cleanup();
        rejectWait(new CodexRpcTransportError('stopped', method));
      };
      const cleanup = () => signal.removeEventListener('abort', onAbort);
      signal.addEventListener('abort', onAbort, { once: true });
      void promise.then(
        (value) => {
          cleanup();
          resolveWait(value);
        },
        (error) => {
          cleanup();
          rejectWait(error);
        }
      );
    });
  }

  async listMcpServerStatus(): Promise<CodexMcpServerRuntimeStatus[]> {
    await this.ensureSpawned(process.cwd());
    const entries: CodexMcpServerRuntimeStatus[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 20; page += 1) {
      const response = (await this.sendRequest<Record<string, unknown>>(
        'mcpServerStatus/list',
        { detail: 'toolsAndAuthOnly', ...(cursor ? { cursor } : {}) },
        REQUEST_TIMEOUT_MS
      )) as Record<string, unknown>;
      const data = Array.isArray(response?.data) ? response.data : [];
      for (const raw of data) {
        const record = this.asObject(raw);
        if (!record) continue;
        const name = this.readString(record, 'name');
        if (!name) continue;
        const rawAuth = this.readString(record, 'authStatus');
        const authStatus =
          rawAuth === 'notLoggedIn' || rawAuth === 'bearerToken' || rawAuth === 'oAuth'
            ? rawAuth
            : 'unsupported';
        const tools = this.readObject(record, 'tools');
        entries.push({ name, authStatus, toolNames: tools ? Object.keys(tools) : [] });
      }
      cursor = typeof response?.nextCursor === 'string' && response.nextCursor
        ? response.nextCursor
        : null;
      if (!cursor) break;
    }
    return entries;
  }

  /**
   * Start the OAuth flow for one MCP server. Returns the authorization URL to
   * open in a browser; the outcome arrives later as an
   * `mcpServer/oauthLogin/completed` notification.
   */
  async startMcpOauthLogin(serverName: string): Promise<{ authorizationUrl: string }> {
    await this.ensureSpawned(process.cwd());
    const response = (await this.sendRequest<Record<string, unknown>>(
      'mcpServer/oauth/login',
      { name: serverName.trim() },
      REQUEST_TIMEOUT_MS
    )) as Record<string, unknown>;
    const authorizationUrl = this.readString(response ?? {}, 'authorizationUrl');
    if (!authorizationUrl) {
      throw new Error('Codex did not return an authorization URL for the MCP server.');
    }
    return { authorizationUrl };
  }

  async readAccountRateLimits(cwd = process.cwd()): Promise<CodexRateLimitReport> {
    await this.ensureSpawned(cwd);
    const response = await this.sendRequest<Record<string, unknown>>(
      'account/rateLimits/read',
      undefined,
      REQUEST_TIMEOUT_MS
    );

    return this.parseRateLimitReport(response);
  }

  /**
   * Authoritative model catalog from `model/list` (cursor-drained), cached
   * per process generation. Never spawns the app-server on its own — callers
   * on the send/resume path are guaranteed a live process; UI enrichment
   * simply stays empty until one exists.
   */
  async listModels(forceReload = false): Promise<CodexModelCatalogEntry[]> {
    if (!this.initialized) return [];
    if (!forceReload && this.modelCatalog && this.modelCatalog.generation === this.generation) {
      return this.modelCatalog.models;
    }
    if (!this.modelCatalogPromise) {
      this.modelCatalogPromise = this.drainModelList()
        .then((models) => {
          this.modelCatalog = { generation: this.generation, models };
          this.emit('model_catalog_updated', { models });
          return models;
        })
        .finally(() => {
          this.modelCatalogPromise = null;
        });
    }
    return this.modelCatalogPromise;
  }

  private async drainModelList(): Promise<CodexModelCatalogEntry[]> {
    const models: CodexModelCatalogEntry[] = [];
    let cursor: string | null = null;
    // Bounded page drain — defensive cap so a server bug can't loop forever.
    for (let page = 0; page < 20; page++) {
      const response = (await this.sendRequest<Record<string, unknown>>(
        'model/list',
        cursor ? { cursor } : {},
        REQUEST_TIMEOUT_MS
      )) as Record<string, unknown>;
      const items =
        this.readArray(response, 'data') ??
        this.readArray(response, 'items') ??
        this.readArray(response, 'models') ??
        [];
      for (const raw of items) {
        const obj = this.asObject(raw);
        if (!obj) continue;
        const id = this.readString(obj, 'id') || this.readString(obj, 'model');
        const model = this.readString(obj, 'model') || id;
        if (!id || !model) continue;
        const tiers = (this.readArray(obj, 'serviceTiers') ?? this.readArray(obj, 'service_tiers') ?? [])
          .map((tier) => {
            const tierObj = this.asObject(tier);
            const tierId = this.readString(tierObj, 'id');
            if (!tierId) return null;
            return {
              id: tierId,
              name: this.readString(tierObj, 'name') || tierId,
              description: this.readString(tierObj, 'description') || '',
            };
          })
          .filter((tier): tier is CodexModelServiceTier => tier !== null);
        models.push({
          id,
          model,
          displayName: this.readString(obj, 'displayName') || this.readString(obj, 'display_name') || model,
          hidden: obj.hidden === true,
          isDefault: obj.isDefault === true || obj.is_default === true,
          serviceTiers: tiers,
          defaultServiceTier:
            this.readString(obj, 'defaultServiceTier') || this.readString(obj, 'default_service_tier'),
          supportedReasoningEfforts: (
            this.readArray(obj, 'supportedReasoningEfforts') ??
            this.readArray(obj, 'supported_reasoning_efforts') ??
            []
          )
            .map((effort) => {
              const effortObj = this.asObject(effort);
              return (
                this.readString(effortObj, 'reasoningEffort') ??
                this.readString(effortObj, 'reasoning_effort') ??
                this.readString(effortObj, 'effort') ??
                this.readString(effortObj, 'id') ??
                (typeof effort === 'string' ? effort : null)
              );
            })
            .filter((effort): effort is string => Boolean(effort)),
          defaultReasoningEffort:
            this.readString(obj, 'defaultReasoningEffort') ||
            this.readString(obj, 'default_reasoning_effort'),
        });
      }
      cursor = this.readString(response, 'nextCursor');
      if (!cursor) break;
    }
    return models;
  }

  /**
   * Fast-mode → serviceTier param (P0-3). serviceTier is a STICKY double-
   * Option override: omitted = inherit current, explicit null = clear back to
   * the default tier. So fast-off must SEND `serviceTier: null` on
   * turn/start and thread/resume, otherwise a previously-fast thread keeps
   * running on the fast tier. thread/start callers simply don't call this.
   */
  private async resolveServiceTierParam(
    threadId: string,
    model: string | undefined,
    fastMode: boolean | undefined
  ): Promise<Record<string, unknown>> {
    if (!fastMode) {
      return { serviceTier: null };
    }

    let tier: CodexModelServiceTier | null = null;
    let entry: CodexModelCatalogEntry | undefined;
    try {
      const catalog = await this.listModels();
      const target = model?.trim();
      entry = target
        ? catalog.find((candidate) => candidate.model === target || candidate.id === target)
        : catalog.find((candidate) => candidate.isDefault && !candidate.hidden) ??
          catalog.find((candidate) => !candidate.hidden);
      tier = entry ? resolveFastTier(entry) : null;
    } catch (error) {
      if (isDev()) {
        console.log('[Codex AppServer] model/list failed while resolving fast tier', error);
      }
    }

    const key = model?.trim() || '(default)';
    if (!tier) {
      const cached = readCachedCodexFastTier(key, this.codexHome);
      if (cached) tier = cached;
    }

    if (!tier) {
      this.emitFastModeUnavailable(threadId, model);
      return {};
    }

    if (isDev()) {
      console.log('[Codex AppServer] fast mode resolved to tier', {
        model: entry?.model,
        tier: tier.id,
        tierName: tier.name,
      });
    }
    return { serviceTier: tier.id };
  }

  /** Once per session+model: tell the user fast mode has no resolvable tier. */
  private emitFastModeUnavailable(threadId: string, model: string | undefined): void {
    const session = this.sessions.get(threadId);
    const key = model?.trim() || '(default)';
    if (session) {
      session.fastModeNoticeKeys = session.fastModeNoticeKeys ?? new Set();
      if (session.fastModeNoticeKeys.has(key)) return;
      session.fastModeNoticeKeys.add(key);
    }
    this.emit('fast_mode_unavailable', { threadId, model: key });
  }

  private invalidateDiscoveryCaches(kind: 'skills' | 'plugins' | 'all'): void {
    if (kind === 'skills' || kind === 'all') {
      this.skillsCache.clear();
    }
    if (kind === 'plugins' || kind === 'all') {
      this.pluginsCache.clear();
      this.pluginDetailCache.clear();
      this.invalidateMcpServerNameCache();
    }
  }

  // ── Session Management ───────────────────────────────────────────────────

  async createSession(
    threadId: string,
    cwd: string,
    resumeCursor?: string,
    options: CodexRunOptions = {},
    signal?: AbortSignal
  ): Promise<{
    providerThreadId: string;
    model?: string;
    generation: number;
    resumeFallback?: { reason: string };
  }> {
    if (signal?.aborted) {
      throw new CodexRpcTransportError('stopped', resumeCursor ? 'thread/resume' : 'thread/start');
    }
    if (this.readOnly) {
      this.computerUsePolicy = 'read-only';
      this.computerUseReadsAsk = true;
    } else {
      this.computerUsePolicy = this.resolveComputerUsePolicy(
        options.codexPermissionMode,
        options.codexExecutionMode
      );
      // Where Codex's own reviewer answers approvals (Auto, outside Plan), a
      // read that asked would cost a review each time and still not be checked
      // here. Everywhere else it asks Aegis.
      this.computerUseReadsAsk = computerUseReadsAskAegis(
        this.normalizeCodexPermissionMode(options.codexPermissionMode),
        this.normalizeCodexExecutionMode(options.codexExecutionMode)
      );
    }
    await CodexAppServerManager.awaitWithAbort(this.ensureSpawned(cwd), 'initialize', signal);
    if (signal?.aborted) {
      throw new CodexRpcTransportError('stopped', resumeCursor ? 'thread/resume' : 'thread/start');
    }
    const spawnGen = this.generation;
    const readOnlyThread = this.readOnly || options.ephemeral === true || isWorkflowReadOnly(threadId);

    let response: Record<string, unknown>;
    let resumeFallback: { reason: string } | undefined;

    try {
      if (resumeCursor) {
        // Double-binding guard: a provider thread may be attached to at most
        // one Aegis session — silently sharing it would interleave contexts.
        const boundThreadId = this.findThreadByProviderThreadId(resumeCursor);
        if (boundThreadId && boundThreadId !== threadId) {
          throw new CodexThreadBindingError(resumeCursor, boundThreadId);
        }

        if (readOnlyThread) await this.learnMcpServerNames(signal);
        const resumed = await this.resumeThread({
          threadId: resumeCursor,
          cwd,
          ...(options.model ? { model: options.model } : {}),
          ...this.buildThreadPermissionOptions(cwd, options.codexPermissionMode, options.codexExecutionMode, readOnlyThread),
          ...(await this.resolveServiceTierParam(threadId, options.model, options.codexFastMode)),
        }, signal);
        if ('missing' in resumed) {
          resumeFallback = { reason: resumed.missing };
          response = await this.createNewThread(cwd, { ...options, workflowReadOnly: readOnlyThread }, signal);
        } else {
          response = resumed.response;
        }
      } else {
        response = await this.createNewThread(cwd, { ...options, workflowReadOnly: readOnlyThread }, signal);
      }
    } catch (error) {
      // A timed-out start/resume/MCP-list means the child itself is wedged
      // (for example blocked in FSEvents registration). Tear down the child
      // immediately so it never lingers in the background.
      if (error instanceof CodexRpcTransportError && error.reason === 'timeout') {
        this.cleanupGeneration(spawnGen, 'timeout');
      }
      throw error;
    }

    const providerThreadId = String(
      (response.thread as Record<string, unknown>)?.id ||
      response.threadId ||
      response.id ||
      ''
    );

    if (!providerThreadId) {
      throw new Error('thread/start did not return a thread id');
    }
    if (resumeCursor && !resumeFallback && providerThreadId !== resumeCursor) {
      throw new Error('Codex returned a different thread while resuming. Your message was not sent.');
    }

    // Guard the fresh binding too (covers fresh-start collisions).
    const existingOwner = this.findThreadByProviderThreadId(providerThreadId);
    if (existingOwner && existingOwner !== threadId) {
      throw new CodexThreadBindingError(providerThreadId, existingOwner);
    }

    const model = String((response.thread as Record<string, unknown>)?.model || response.model || '');

    // The server's effective cwd wins — sandbox writableRoots must match the
    // directory codex actually executes in (worktree moves, resume rejoins).
    const effectiveCwd = this.readString(response, 'cwd') || cwd;
    if (effectiveCwd !== cwd) {
      console.warn('[Codex AppServer] effective cwd differs from requested', {
        requested: cwd,
        effective: effectiveCwd,
      });
    }

    if (signal?.aborted) {
      throw new CodexRpcTransportError('stopped', resumeCursor ? 'thread/resume' : 'thread/start');
    }

    this.sessions.set(threadId, {
      threadId,
      providerThreadId,
      generation: this.generation,
      cwd: effectiveCwd,
      status: 'ready',
      model: model || options.model,
      codexExecutionMode: options.codexExecutionMode,
      codexPermissionMode: options.codexPermissionMode,
      codexReasoningEffort: options.codexReasoningEffort,
      nativeReasoningEffort: normalizeCodexReasoningEffort(typeof response.reasoningEffort === 'string' ? response.reasoningEffort : null) ?? undefined,
      codexFastMode: options.codexFastMode,
    });
    this.lastActiveThreadId = threadId;

    return {
      providerThreadId,
      model: model || undefined,
      generation: this.generation,
      ...(resumeFallback ? { resumeFallback } : {}),
    };
  }

  // Codex uses -32600 for BOTH a missing rollout and an occupied one.
  // Only an explicit absence on the first attempt can replace the cursor.
  // After any writer conflict we know the thread exists, even if a later
  // lookup fails while the old process finishes writing it.
  private async resumeThread(
    params: Record<string, unknown> & { threadId: string },
    signal?: AbortSignal
  ): Promise<{ response: Record<string, unknown> } | { missing: string }> {
    const generation = this.generation;
    const deadline = Date.now() + THREAD_START_TIMEOUT_MS;
    for (let attempt = 0; ; attempt++) {
      if (signal?.aborted || !this.child || generation !== this.generation) {
        throw new CodexRpcTransportError('stopped', 'thread/resume');
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new CodexRpcTransportError('timeout', 'thread/resume');
      try {
        const response = await this.sendRequest<Record<string, unknown>>('thread/resume', params, remaining, signal);
        return { response };
      } catch (error) {
        if (!(error instanceof CodexRpcError) || error.method !== 'thread/resume') throw error;
        const reason = error.rpcMessage.trim();
        if (attempt === 0 && (
          reason === `no rollout found for thread id ${params.threadId}` ||
          /^thread not found$/i.test(reason)
        )) {
          return { missing: error.message };
        }
        if (!/\bactive writer\b/i.test(reason)) throw error;
        const wait = WRITER_RETRY_DELAYS_MS[attempt];
        if (wait === undefined || Date.now() + wait >= deadline) {
          throw new Error(
            'Another Codex process is still using this thread. Your message was not sent. Wait for it to finish, then resend your message.',
            { cause: error }
          );
        }
        try {
          await delay(wait, undefined, { signal });
        } catch (cause) {
          if (signal?.aborted) throw new CodexRpcTransportError('stopped', 'thread/resume');
          throw cause;
        }
      }
    }
  }

  /**
   * Fork a recorded thread into a new independent one via `thread/fork`.
   * The source rollout is left untouched; returns the forked thread id.
   */
  async forkThread(cwd: string, sourceProviderThreadId: string): Promise<string> {
    await this.ensureSpawned(cwd);
    const response = (await this.sendRequest(
      'thread/fork',
      { threadId: sourceProviderThreadId },
      REQUEST_TIMEOUT_MS
    )) as Record<string, unknown>;
    const forkedId = String(
      (response.thread as Record<string, unknown>)?.id || response.threadId || response.id || ''
    );
    if (!forkedId) {
      throw new Error('thread/fork did not return a thread id');
    }
    return forkedId;
  }

  private async createNewThread(
    cwd: string,
    options: CodexRunOptions = {},
    signal?: AbortSignal
  ): Promise<Record<string, unknown>> {
    const readOnly = this.readOnly || options.workflowReadOnly === true;
    if (readOnly) await this.learnMcpServerNames(signal);
    // Read-only workflow steps run without aegis-sessions, so no canvas to point at.
    const developerInstructions = readOnly ? undefined : await this.threadDeveloperInstructions(cwd, signal);
    return (await this.sendRequest(
      'thread/start',
      {
        cwd,
        ...(options.ephemeral ? { ephemeral: true } : {}),
        ...(options.model ? { model: options.model } : {}),
        ...(developerInstructions ? { developerInstructions } : {}),
        ...this.buildThreadPermissionOptions(
          cwd,
          options.codexPermissionMode,
          options.codexExecutionMode,
          readOnly
        ),
      },
      THREAD_START_TIMEOUT_MS,
      signal
    )) as Record<string, unknown>;
  }

  /**
   * developerInstructions for thread/start: the configured
   * developer_instructions (config.toml and project layers) plus the canvas
   * note. The parameter replaces the configured value rather than adding to
   * it, so the configured one is read back first; when it cannot be read the
   * thread starts without the note instead of dropping the user's own.
   * Only new threads get it: thread/resume keeps the developer message from
   * the rollout and ignores the parameter, and thread/fork copies the source
   * rollout (checked against codex-cli 0.162.1). A Codex without config/read
   * gets no note: reading config.toml here would miss profile and project layers.
   */
  private async threadDeveloperInstructions(cwd: string, signal?: AbortSignal): Promise<string | undefined> {
    const mainBotRole = this.callerSessionId && isMainBotSession(this.callerSessionId) ? MAIN_BOT_INSTRUCTIONS : undefined;
    let configured: string | null;
    try {
      const result = await this.sendRequest<unknown>('config/read', { includeLayers: false, cwd }, CONFIG_READ_TIMEOUT_MS, signal);
      configured = this.readString(this.asObject(this.asObject(result)?.config), 'developer_instructions');
    } catch (error) {
      if (signal?.aborted) throw error;
      if (isDev()) {
        console.log('[Codex AppServer] config/read failed, starting thread without the canvas note:', error instanceof Error ? error.message : String(error));
      }
      return mainBotRole;
    }
    return [configured?.trim(), mainBotRole, CODEX_DESIGN_CANVAS_INSTRUCTIONS].filter(Boolean).join('\n\n');
  }

  /** True while the thread has a live turn we could steer instead of starting a new one. */
  hasActiveTurn(threadId: string): boolean {
    const session = this.sessions.get(threadId);
    return Boolean(session && session.status === 'running' && session.activeTurnId);
  }

  /** Never retarget an answer, even if the next turn starts while the RPC is in flight. */
  async steerQuestion(question: CodexAsyncQuestion, text: string): Promise<'steered' | 'ended'> {
    const session = this.sessions.get(question.sessionId);
    if (!session) return 'ended';
    if (session.generation !== this.generation || session.providerThreadId !== question.threadId)
      throw new Error('This question belongs to another Codex thread.');
    if (session.status === 'ready' && !session.activeTurnId) return 'ended';
    if (session.status !== 'running' || session.activeTurnId !== question.turnId)
      throw new Error('A different turn is active. Wait for it to finish before replying.');
    try {
      await this.sendRequest('turn/steer', {
        threadId: question.threadId, expectedTurnId: question.turnId, input: [{ type: 'text', text }],
      }, REQUEST_TIMEOUT_MS);
      return 'steered';
    } catch (error) {
      // Only an explicit rejection and an observed end permit a new turn.
      // A timeout may mean the server accepted the answer and lost the ack.
      const current = this.sessions.get(question.sessionId);
      if (error instanceof CodexRpcError && current === session && current.status === 'ready' &&
          !current.activeTurnId && current.lastCompletedTurnId === question.turnId) return 'ended';
      throw error;
    }
  }

  async sendTurn(
    threadId: string,
    prompt: string,
    attachments?: Attachment[],
    codexSkills?: ProviderInputReference[],
    codexMentions?: ProviderInputReference[],
    options: CodexRunOptions = {}
  ): Promise<void> {
    const session = this.sessions.get(threadId);
    if (!session) {
      throw new Error(`No session found for thread "${threadId}"`);
    }
    if (session.generation !== this.generation) {
      throw new CodexRpcTransportError('stale_generation', 'turn/start');
    }
    // Captured before the status mutation below: a send that lands while a
    // turn is still streaming becomes a `turn/steer` into that turn.
    // `interrupting` intentionally does NOT satisfy this gate — steering into
    // a turn that is being killed loses the message (P0-6).
    const steerTurnId =
      session.status === 'running' && session.activeTurnId ? session.activeTurnId : null;
    if (!steerTurnId) this.assertProcessServesTurn(threadId, session, options);
    this.lastActiveThreadId = threadId;
    session.status = 'running';
    session.model = options.model || session.model;
    session.codexExecutionMode = options.codexExecutionMode || session.codexExecutionMode;
    session.codexPermissionMode = options.codexPermissionMode || session.codexPermissionMode;
    const nextPolicy = this.resolveComputerUsePolicy(
      session.codexPermissionMode,
      session.codexExecutionMode
    );
    if (nextPolicy === 'read-only') {
      computerUseGrants.revokeThread(threadId, 'mode-exit');
    }
    session.codexReasoningEffort = options.codexReasoningEffort || session.codexReasoningEffort;
    session.codexFastMode = options.codexFastMode ?? session.codexFastMode;

    // Build prompt content per Codex UserInput schema:
    //   { type: 'text', text }            → plain text
    //   { type: 'skill', name, path }      → Codex skill activation
    //   { type: 'mention', name, path }    → Codex plugin/app mention
    //   { type: 'localImage', path }      → image file (agent receives the actual image)
    //   anything else → fall back to a text description
    type UserInput =
      | { type: 'text'; text: string }
      | { type: 'skill'; name: string; path: string }
      | { type: 'mention'; name: string; path: string }
      | { type: 'localImage'; path: string };
    const content: UserInput[] = [];
    const trimmedPrompt = prompt.trim();
    if (trimmedPrompt) {
      content.push({ type: 'text', text: prompt });
    }

    for (const skill of codexSkills || []) {
      if (!skill.name.trim() || !skill.path.trim()) continue;
      content.push({ type: 'skill', name: skill.name.trim(), path: skill.path.trim() });
    }

    for (const mention of codexMentions || []) {
      if (!mention.name.trim() || !mention.path.trim()) continue;
      content.push({ type: 'mention', name: mention.name.trim(), path: mention.path.trim() });
    }

    if (attachments?.length) {
      const fileLines: string[] = [];
      for (const a of attachments) {
        if (!a || !a.path) continue;
        if (a.kind === 'image') {
          content.push({ type: 'localImage', path: a.path });
        } else {
          fileLines.push(`- ${a.name}: ${a.path}`);
        }
      }
      if (fileLines.length > 0) {
        content.push({
          type: 'text',
          text: 'Attachments:\n' + fileLines.join('\n'),
        });
      }
    }

    if (content.length === 0) {
      content.push({ type: 'text', text: '' });
    }

    // Steer the in-flight turn instead of starting a new one. `expectedTurnId`
    // is a server-side precondition: if the turn finished in the race window
    // the request fails and we fall through to a normal turn/start.
    if (steerTurnId) {
      try {
        await this.sendRequest(
          'turn/steer',
          {
            threadId: session.providerThreadId,
            expectedTurnId: steerTurnId,
            input: content,
          },
          REQUEST_TIMEOUT_MS
        );
        if (isDev()) {
          console.log('[Codex AppServer] steered active turn', {
            threadId,
            turnId: steerTurnId,
          });
        }
        return;
      } catch (error) {
        if (isDev()) {
          console.log('[Codex AppServer] turn/steer fell back to turn/start:', error);
        }
        // The turn it was meant for is over: this starts one, in the modes
        // the message carries, and those need a process that fits them.
        try {
          this.assertProcessServesTurn(threadId, session, options);
        } catch (mismatch) {
          session.status = 'ready';
          session.activeTurnId = undefined;
          throw mismatch;
        }
      }
    }

    const response = (await this.sendRequest(
      'turn/start',
      {
        threadId: session.providerThreadId,
        input: content,
        // Sticky cwd override: keeps codex executing in the session's current
        // checkout after worktree moves (runner replacement updates cwd).
        cwd: session.cwd,
        ...(options.model || session.model ? { model: options.model || session.model } : {}),
        ...(options.codexReasoningEffort || session.codexReasoningEffort
          ? { effort: options.codexReasoningEffort || session.codexReasoningEffort }
          : {}),
        ...this.buildCollaborationModeOptions(
          options.codexExecutionMode || session.codexExecutionMode,
          options.model || session.model,
          options.codexReasoningEffort || session.codexReasoningEffort
        ),
        ...this.buildTurnPermissionOptions(
          session.cwd,
          options.codexPermissionMode || session.codexPermissionMode,
          options.codexExecutionMode || session.codexExecutionMode,
          getSessionProjectSources(threadId, session.cwd),
          this.readOnly || isWorkflowReadOnly(threadId)
        ),
        ...(await this.resolveServiceTierParam(
          threadId,
          options.model || session.model,
          options.codexFastMode ?? session.codexFastMode
        )),
      },
      TURN_TIMEOUT_MS
    )) as Record<string, unknown>;

    const turnId = String((response.turn as Record<string, unknown>)?.id || response.turnId || '');
    if (turnId) {
      session.activeTurnId = turnId;
      session.status = 'running';
    }
  }

  /**
   * Built-in slash commands (`/compact`, `/review`) map to dedicated RPCs
   * rather than `turn/start`. The RPC acks immediately and the server then
   * runs a regular turn — `turn/started`/`turn/completed` notifications flow
   * through the normal lifecycle handlers, so no extra turn registration is
   * needed here.
   */
  async readGoal(providerThreadId: string, cwd: string): Promise<ThreadGoal | null> {
    await this.ensureSpawned(cwd);
    const threadId = this.findThreadByProviderThreadId(providerThreadId);
    const session = threadId ? this.sessions.get(threadId) : undefined;
    const revision = session?.goalRevision;
    const response = await this.sendRequest('thread/goal/get', { threadId: providerThreadId }, REQUEST_TIMEOUT_MS) as { goal: ThreadGoal | null };
    if (session && session.goalRevision !== revision) return session.goal ?? null;
    const goal = response.goal ? { ...response.goal, displayObjective: readGoalObjective(response.goal.objective) } : null;
    if (threadId) this.recordGoal(threadId, goal);
    return goal;
  }

  private recordGoal(threadId: string, goal: ThreadGoal | null): void {
    if (goal && !goal.displayObjective) goal = { ...goal, displayObjective: readGoalObjective(goal.objective) };
    const session = this.sessions.get(threadId);
    if (session) { session.goal = goal; session.goalRevision = (session.goalRevision ?? 0) + 1; }
    this.emit('goal_changed', { threadId, goal });
  }

  async changeGoal(threadId: string, rawAction: GoalAction, options: CodexRunOptions = {}, timeoutMs = REQUEST_TIMEOUT_MS): Promise<ThreadGoal | null> {
    const action = validateGoalAction(rawAction);
    const session = this.requireCommandSession(threadId, 'thread/goal/set');
    // Native autonomous turns use thread settings, not the last turn/start
    // payload. Commit the current model/effort/permissions BEFORE activation.
    if (action.type === 'set' && (action.status === 'active' || action.objective !== undefined)) {
      const model = options.model || session.model;
      const effort = options.codexReasoningEffort || session.codexReasoningEffort || session.nativeReasoningEffort;
      const permission = options.codexPermissionMode || session.codexPermissionMode;
      await this.sendRequest('thread/settings/update', {
        threadId: session.providerThreadId,
        cwd: session.cwd,
        ...(model ? { model } : {}),
        ...(effort ? { effort } : {}),
        // Always leave Plan. Preserve the server's effective effort when the
        // picker has no override; null is the native default for no effort.
        collaborationMode: { mode: 'default', settings: { model, reasoning_effort: effort ?? null, developer_instructions: null } },
        ...this.buildTurnPermissionOptions(session.cwd, permission, 'execute', getSessionProjectSources(threadId, session.cwd), this.readOnly || isWorkflowReadOnly(threadId)),
        serviceTier: null,
        ...(await this.resolveServiceTierParam(threadId, model, options.codexFastMode ?? session.codexFastMode)),
      }, REQUEST_TIMEOUT_MS);
      session.model = model;
      session.codexReasoningEffort = effort;
      session.codexPermissionMode = permission;
      session.codexExecutionMode = 'execute';
      session.codexFastMode = options.codexFastMode ?? session.codexFastMode;
    }
    const revision = session.goalRevision;
    const goal = await this.changeSavedGoal(session.providerThreadId, session.cwd, action, timeoutMs);
    if (session.goalRevision !== revision) return session.goal ?? null;
    this.recordGoal(threadId, goal);
    return goal;
  }

  /** Pausing/clearing an unloaded goal must not resume its conversation. */
  async changeSavedGoal(providerThreadId: string, cwd: string, rawAction: GoalAction, timeoutMs = REQUEST_TIMEOUT_MS): Promise<ThreadGoal | null> {
    const action = validateGoalAction(rawAction);
    await this.ensureSpawned(cwd);
    if (action.type === 'clear') {
      await this.sendRequest('thread/goal/clear', { threadId: providerThreadId }, timeoutMs);
      return null;
    }
    const { type: _, ...params } = action;
    const materialized = params.objective !== undefined ? materializeGoalObjective(params.objective) : null;
    try {
      const response = await this.sendRequest('thread/goal/set', { threadId: providerThreadId, ...params, ...(materialized ? { objective: materialized.objective } : {}) }, timeoutMs) as { goal: ThreadGoal };
      return { ...response.goal, displayObjective: readGoalObjective(response.goal.objective) };
    } catch (error) {
      // A timeout/disconnect may occur after the server saved the reference.
      // Delete only on a definitive RPC rejection.
      if (error instanceof CodexRpcError) materialized?.discard();
      throw error;
    }
  }

  async compactThread(threadId: string): Promise<void> {
    const session = this.requireCommandSession(threadId, 'thread/compact/start');
    this.lastActiveThreadId = threadId;
    session.status = 'running';
    await this.sendRequest(
      'thread/compact/start',
      { threadId: session.providerThreadId },
      REQUEST_TIMEOUT_MS
    );
  }

  async startReview(threadId: string, target: CodexReviewTarget): Promise<void> {
    const session = this.requireCommandSession(threadId, 'review/start');
    this.lastActiveThreadId = threadId;
    session.status = 'running';
    await this.sendRequest(
      'review/start',
      { threadId: session.providerThreadId, target },
      REQUEST_TIMEOUT_MS
    );
  }

  private requireCommandSession(threadId: string, method: string): CodexSession {
    const session = this.sessions.get(threadId);
    if (!session) {
      throw new Error(`No session found for thread "${threadId}"`);
    }
    if (session.generation !== this.generation) {
      throw new CodexRpcTransportError('stale_generation', method);
    }
    return session;
  }

  /**
   * Two-phase stop (P0-6). `turn/interrupt` is ack-only — the real terminal
   * is `turn/completed(status=interrupted)`. The session is retained in
   * `interrupting` state until that terminal (or timeout) so late events can
   * still be attributed; `stop_settled` fires on every branch.
   */
  async stopSession(threadId: string): Promise<void> {
    const session = this.sessions.get(threadId);
    if (!session) {
      // Nothing to stop, but the settle event still fires so waiters (two-
      // phase stop) resolve immediately instead of timing out.
      this.emit('stop_settled', {
        aegisThreadId: threadId,
        providerThreadId: '',
        generation: this.generation,
        confirmed: true,
        noTurn: true,
      });
      return;
    }

    // Stop also pauses native continuation, including the gap between turns.
    if (session.goal?.status === 'active') {
      try { await this.changeGoal(threadId, { type: 'set', status: 'paused' }, {}, 500); }
      catch (error) {
        // A failed pause must not let an autonomous task immediately restart
        // after interrupt. Only stop the process when it belongs solely to this thread.
        this.emit('goal_pause_failed', { threadId, error });
        if (!this.readOnly) {
          this.stop();
          return;
        }
      }
    }

    // No live turn → nothing to confirm; clean up and settle immediately so
    // adapter-side state is always released by the same signal.
    if (!session.activeTurnId || session.generation !== this.generation) {
      const { providerThreadId, generation } = session;
      this.activeCompactionItemId.delete(threadId);
      this.lastCompactionItemId.delete(threadId);
      this.lastCompactionEmitAt.delete(threadId);
      this.sessions.delete(threadId);
      if (this.lastActiveThreadId === threadId) {
        this.lastActiveThreadId = this.findMostRecentFallbackThreadId();
      }
      this.declineApprovalsForThread(threadId, true);
      this.emit('stop_settled', {
        aegisThreadId: threadId,
        providerThreadId,
        generation,
        confirmed: true,
        noTurn: true,
      });
      return;
    }

    const turnId = session.activeTurnId;
    session.status = 'interrupting';

    if (!this.pendingInterrupts.has(session.providerThreadId)) {
      const timer = setTimeout(() => {
        const pendingInterrupt = this.pendingInterrupts.get(session.providerThreadId);
        if (pendingInterrupt) {
          this.pendingInterrupts.delete(session.providerThreadId);
          this.finishPendingInterrupt(
            { providerThreadId: session.providerThreadId, ...pendingInterrupt },
            false
          );
        }
      }, STOP_CONFIRM_TIMEOUT_MS);
      this.pendingInterrupts.set(session.providerThreadId, {
        turnId,
        aegisThreadId: threadId,
        generation: session.generation,
        timer,
      });
    }

    try {
      await this.sendRequest(
        'turn/interrupt',
        {
          threadId: session.providerThreadId,
          turnId,
        },
        REQUEST_TIMEOUT_MS
      );
    } catch (error) {
      // RPC rejected (stale turnId, transport death): treat as confirmation
      // failure right away instead of waiting out the timer.
      if (isDev()) {
        console.log('[Codex AppServer] turn/interrupt failed', error);
      }
      const pendingInterrupt = this.pendingInterrupts.get(session.providerThreadId);
      if (pendingInterrupt) {
        clearTimeout(pendingInterrupt.timer);
        this.pendingInterrupts.delete(session.providerThreadId);
        this.finishPendingInterrupt(
          { providerThreadId: session.providerThreadId, ...pendingInterrupt },
          false
        );
      }
    }
  }

  /**
   * Claim the pending interrupt for a terminal `turn/completed`, clearing its
   * timer. Returns null when there is nothing to settle or the terminal
   * belongs to a different turn.
   */
  private takePendingInterrupt(
    providerThreadId: string | null,
    turnId: string | null
  ): (PendingInterrupt & { providerThreadId: string }) | null {
    if (!providerThreadId) return null;
    const pendingInterrupt = this.pendingInterrupts.get(providerThreadId);
    if (!pendingInterrupt) return null;
    if (pendingInterrupt.turnId && turnId && pendingInterrupt.turnId !== turnId) {
      return null;
    }
    clearTimeout(pendingInterrupt.timer);
    this.pendingInterrupts.delete(providerThreadId);
    return { providerThreadId, ...pendingInterrupt };
  }

  /**
   * Deferred stop-flow session deletion + settle event. The deletion is
   * staleness-guarded: a replacement runner may have rebuilt the same Aegis
   * threadId on a new provider thread/generation — never delete that.
   */
  private finishPendingInterrupt(
    settle: PendingInterrupt & { providerThreadId: string },
    confirmed: boolean
  ): void {
    const session = this.sessions.get(settle.aegisThreadId);
    if (
      session &&
      session.providerThreadId === settle.providerThreadId &&
      session.generation === settle.generation &&
      (!session.activeTurnId || session.activeTurnId === settle.turnId)
    ) {
      this.activeCompactionItemId.delete(settle.aegisThreadId);
      this.lastCompactionItemId.delete(settle.aegisThreadId);
      this.lastCompactionEmitAt.delete(settle.aegisThreadId);
      this.sessions.delete(settle.aegisThreadId);
      if (this.lastActiveThreadId === settle.aegisThreadId) {
        this.lastActiveThreadId = this.findMostRecentFallbackThreadId();
      }
      // Confirmed: the turn reported its own end. Unconfirmed: nobody knows
      // what it is still doing, and the desktop stays this session's until
      // the process is gone (the adapter stops it next).
      this.declineApprovalsForThread(settle.aegisThreadId, confirmed);
    }
    this.emit('stop_settled', {
      aegisThreadId: settle.aegisThreadId,
      providerThreadId: settle.providerThreadId,
      generation: settle.generation,
      confirmed,
    });
  }

  /**
   * A turn Aegis answers for must run on a process whose Computer use reads
   * ask Aegis: they cannot be made to once the process is running, so on one
   * started for Codex's own reviewer (Auto) they would look at the desktop
   * unchecked while another session holds it. Such a turn is not started;
   * the session's next process is started for its modes.
   */
  private assertProcessServesTurn(
    threadId: string,
    session: CodexSession,
    options: CodexRunOptions
  ): void {
    if (!this.computerUseInjected || this.computerUseReadsAsk || isWorkflowReadOnly(threadId)) return;
    const turnAsksAegis = computerUseReadsAskAegis(
      this.normalizeCodexPermissionMode(options.codexPermissionMode || session.codexPermissionMode),
      this.normalizeCodexExecutionMode(options.codexExecutionMode || session.codexExecutionMode)
    );
    if (turnAsksAegis) throw new Error(CODEX_COMPUTER_USE_PROCESS_MESSAGE);
  }

  private resolveComputerUsePolicy(
    mode: CodexPermissionMode | undefined,
    executionMode: CodexExecutionMode | undefined
  ): ComputerUseSpawnPolicy {
    return resolveComputerUseSpawnPolicy({
      permissionMode: this.normalizeCodexPermissionMode(mode),
      executionMode: this.normalizeCodexExecutionMode(executionMode),
    });
  }

  private normalizeCodexPermissionMode(
    mode: CodexPermissionMode | undefined
  ): CodexPermissionMode {
    if (mode === 'fullAccess') return 'fullAccess';
    if (mode === 'auto') return 'auto';
    return 'defaultPermissions';
  }

  private normalizeCodexExecutionMode(
    mode: CodexExecutionMode | undefined
  ): CodexExecutionMode {
    return mode === 'plan' ? 'plan' : 'execute';
  }

  private buildThreadPermissionOptions(
    _cwd: string,
    mode: CodexPermissionMode | undefined,
    executionMode: CodexExecutionMode | undefined,
    workflowReadOnly = false
  ): Record<string, unknown> {
    if (workflowReadOnly) {
      // MCP tools run outside Codex's sandbox, so a read-only workflow member
      // gets none (plan §6.2: the sandbox alone does not make MCP read-only).
      return {
        approvalPolicy: 'on-request',
        approvalsReviewer: 'user',
        sandbox: 'read-only',
        config: this.buildReadOnlyMcpOverrides(),
      };
    }
    if (this.normalizeCodexExecutionMode(executionMode) === 'plan') {
      return {
        approvalPolicy: 'on-request',
        approvalsReviewer: 'user',
        sandbox: 'read-only',
      };
    }

    if (this.normalizeCodexPermissionMode(mode) === 'fullAccess') {
      return {
        approvalPolicy: codexFullAccessApprovalPolicy(this.computerUseInjected),
        approvalsReviewer: 'user',
        sandbox: 'danger-full-access',
      };
    }

    if (this.normalizeCodexPermissionMode(mode) === 'auto') {
      // Protocol-correct Auto: approvals are reviewed by codex's auto reviewer
      // (may approve or deny). `permissionMode` does not exist in the
      // protocol, and `approvalPolicy: 'never'` would hard-fail escalations
      // instead of routing them to the reviewer.
      return {
        approvalPolicy: 'on-request',
        approvalsReviewer: 'auto_review',
        sandbox: 'workspace-write',
      };
    }

    return {
      approvalPolicy: 'on-request',
      approvalsReviewer: 'user',
      sandbox: 'workspace-write',
    };
  }

  /**
   * Per-thread overrides that switch off every MCP server this process knows
   * about: servers declared in this process's own spawn `-c` args, entries in
   * the user's config.toml, and servers reported by this process's
   * mcpServerStatus/list. Scoped strictly to this manager instance so servers
   * injected only into other processes (e.g. aegis-sessions / aegis-computer-use)
   * or added to Aegis's private catalog after spawn are never emitted without
   * a transport definition (which Codex 0.162+ rejects).
   */
  private buildReadOnlyMcpOverrides(): Record<string, boolean> {
    const defined = new Set<string>([...this.spawnDefinedMcpServers, ...this.seenMcpServerNames]);
    if (!this.spawnedWithRealArgs) {
      // Synthetic in-process test managers that bypass doSpawn still consult the private catalog.
      try {
        for (const name of Object.keys(getCodexMcpServers())) defined.add(name);
      } catch {
        /* catalog unreadable: rely on the other sources */
      }
    }
    const configPaths = new Set<string>([userCodexConfigPath()]);
    if (this.codexHome?.trim()) configPaths.add(join(this.codexHome.trim(), 'config.toml'));
    for (const configPath of configPaths) {
      try {
        const userConfig = readFileSync(configPath, 'utf8');
        for (const match of userConfig.matchAll(/^\[mcp_servers\.("?)([^\].]+)\1\]\s*$/gm)) defined.add(match[2]);
      } catch {
        /* config missing or unreadable */
      }
    }
    for (const name of this.mcpServerPlugins.keys()) defined.delete(name);
    const overrides: Record<string, boolean> = {};
    for (const name of defined) overrides[`mcp_servers.${name}.enabled`] = false;
    // Thread config override keys are split on dots, not parsed as TOML keys,
    // so plugin ids (which contain "@") are used unquoted.
    for (const pluginId of new Set(this.mcpServerPlugins.values())) overrides[`plugins.${pluginId}.enabled`] = false;
    // The built-in apps connector (codex_apps) has neither a config entry nor a plugin.
    overrides['features.apps'] = false;
    return overrides;
  }

  private buildTurnPermissionOptions(
    cwd: string,
    mode: CodexPermissionMode | undefined,
    executionMode: CodexExecutionMode | undefined,
    workspaceRoots?: string[],
    workflowReadOnly = false
  ): Record<string, unknown> {
    if (workflowReadOnly || this.normalizeCodexExecutionMode(executionMode) === 'plan') {
      return {
        approvalPolicy: 'on-request',
        approvalsReviewer: 'user',
        sandboxPolicy: {
          type: 'readOnly',
          access: { type: 'fullAccess' },
          networkAccess: false,
        },
      };
    }

    if (this.normalizeCodexPermissionMode(mode) === 'fullAccess') {
      return {
        approvalPolicy: codexFullAccessApprovalPolicy(this.computerUseInjected),
        approvalsReviewer: 'user',
        sandboxPolicy: { type: 'dangerFullAccess' },
      };
    }

    if (this.normalizeCodexPermissionMode(mode) === 'auto') {
      return {
        approvalPolicy: 'on-request',
        approvalsReviewer: 'auto_review',
        sandboxPolicy: {
          type: 'workspaceWrite',
          writableRoots: workspaceRoots ?? [cwd || process.cwd()],
          readOnlyAccess: { type: 'fullAccess' },
          networkAccess: false,
          excludeTmpdirEnvVar: false,
          excludeSlashTmp: false,
        },
      };
    }

    return {
      approvalPolicy: 'on-request',
      approvalsReviewer: 'user',
      sandboxPolicy: {
        type: 'workspaceWrite',
        writableRoots: workspaceRoots ?? [cwd || process.cwd()],
        readOnlyAccess: { type: 'fullAccess' },
        networkAccess: false,
        excludeTmpdirEnvVar: false,
        excludeSlashTmp: false,
      },
    };
  }

  private buildCollaborationModeOptions(
    executionMode: CodexExecutionMode | undefined,
    model: string | undefined,
    reasoningEffort: CodexReasoningEffort | undefined
  ): Record<string, unknown> {
    const normalizedMode = this.normalizeCodexExecutionMode(executionMode);
    const selectedModel = model?.trim();

    // A client-supplied collaborationMode whose settings lack reasoning_effort
    // makes codex run the turn with NO effort — it does not fall back to the
    // config.toml `model_reasoning_effort` default (verified against
    // codex-cli 0.143.0 via rollout turn_context). The top-level `model`
    // param alone is enough for model override, so in default mode only send
    // collaborationMode when we have an explicit effort to convey; plan mode
    // always needs the envelope for its mode switch.
    if (normalizedMode !== 'plan' && !reasoningEffort) {
      return {};
    }

    return {
      collaborationMode: {
        mode: normalizedMode === 'plan' ? 'plan' : 'default',
        settings: {
          ...(selectedModel ? { model: selectedModel } : {}),
          ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
          developer_instructions: null,
        },
      },
    };
  }

  // ── Approval Responses ───────────────────────────────────────────────────

  async respondToApproval(
    requestId: string,
    result: PermissionResult,
    expectedThreadId?: string
  ): Promise<void> {
    const pending = this.pendingApprovals.get(requestId);
    if (!pending) {
      return;
    }

    // A decision may only be written back by the session the request belongs
    // to — defends against UI-level misattribution (P0-7).
    if (expectedThreadId && pending.threadId && pending.threadId !== expectedThreadId) {
      console.warn(
        '[Codex AppServer] rejected approval response from wrong session',
        { requestId, owner: pending.threadId, caller: expectedThreadId }
      );
      return;
    }

    const response = this.buildApprovalResponse(pending, result);
    this.writeMessage({
      jsonrpc: '2.0',
      id: pending.jsonRpcId,
      result: response,
    });

    this.pendingApprovals.delete(requestId);
    // An explicit decline can end the request before a command starts.
    // Stop/dismiss and the protocol's cancel decision are not denials.
    if (result.behavior === 'deny' && response.decision === 'decline' &&
      /^item\/(commandExecution|fileChange)\/requestApproval$/i.test(pending.method)) {
      this.emit('approval_review', {
        threadId: pending.threadId,
        params: {
          reviewId: requestId, targetItemId: pending.params?.itemId,
          review: { status: 'denied', reason: result.message },
        },
      });
    }
    if (result.behavior !== 'allow' && pending.desktopHoldId) {
      this.releaseDesktopHolds((_hold, holdId) => holdId === pending.desktopHoldId);
    }
  }

  /**
   * Takes the desktop for one action of a session. Null: another session has
   * it. The hold is watched for the exit of the process it was taken under.
   */
  private holdDesktop(threadId: string, turnId: string | null): string | null {
    const holdId = `codex:${uuidv4()}`;
    if (!computerUseLease.tryAcquire(threadId, holdId)) return null;
    const child = this.child;
    const watchable = Boolean(child && isProcessAlive(child) && typeof child.once === 'function');
    this.desktopHolds.set(holdId, { threadId, turnId, child: watchable ? child : null });
    if (child && watchable && !this.watchedChildren.has(child)) {
      this.watchedChildren.add(child);
      // The one release that needs no reasoning: the process is gone.
      child.once('exit', () => this.releaseDesktopHolds((hold) => hold.child === child));
    }
    return holdId;
  }

  private releaseDesktopHolds(match: (hold: DesktopHold, holdId: string) => boolean): void {
    for (const [holdId, hold] of this.desktopHolds) {
      if (!match(hold, holdId)) continue;
      this.desktopHolds.delete(holdId);
      computerUseLease.release(hold.threadId, holdId);
    }
  }

  /**
   * Hands the desktop back for a session: at once when nothing of its can
   * still be acting (`ended`: its turn reported its own end, or it had
   * none), otherwise when the process each hold was taken under has exited.
   * Until then another session that asks for the desktop is refused, as it
   * was a moment earlier. Only this manager's own holds are touched: a turn
   * the session runs on another process keeps what it took there.
   */
  private handBackDesktop(threadId: string, ended: boolean): void {
    this.releaseDesktopHolds(
      (hold) => hold.threadId === threadId && (ended || !hold.child || !isProcessAlive(hold.child))
    );
  }

  /**
   * Decline + dismiss every pending approval owned by the given session.
   * `ended`: whatever the session's turn was doing is known to be over.
   */
  private declineApprovalsForThread(threadId: string, ended: boolean): void {
    this.handBackDesktop(threadId, ended);
    computerUseGrants.revokeThread(threadId, 'stop');
    for (const [requestId, pending] of this.pendingApprovals) {
      if (pending.threadId !== threadId) continue;
      this.writeMessage({
        jsonrpc: '2.0',
        id: pending.jsonRpcId,
        result: this.buildApprovalResponse(pending, { behavior: 'deny' }),
      });
      this.pendingApprovals.delete(requestId);
      this.emit('approval_dismissed', { requestId, threadId });
    }
  }

  private buildApprovalResponse(
    pending: PendingApproval,
    result: PermissionResult
  ): Record<string, unknown> {
    const method = pending.method;
    const lower = method.toLowerCase();

    if (lower === 'item/commandexecution/requestapproval') {
      return {
        decision: this.selectModernApprovalDecision(pending.params, result, [
          'acceptForSession',
          'accept',
        ]),
      };
    }

    if (lower === 'item/filechange/requestapproval') {
      return {
        decision: this.selectModernApprovalDecision(pending.params, result, [
          'acceptForSession',
          'accept',
        ]),
      };
    }

    if (lower === 'item/permissions/requestapproval') {
      return this.buildPermissionsApprovalResponse(pending.params, result);
    }

    if (lower === 'item/tool/requestuserinput') {
      return this.buildToolUserInputResponse(pending.params, result);
    }

    if (lower === 'applypatchapproval' || lower === 'execcommandapproval') {
      return {
        decision:
          result.behavior === 'allow'
            ? result.scope === 'session'
              ? 'approved_for_session'
              : 'approved'
            : 'denied',
      };
    }

    // MCP elicitation: round-trip persist metadata when the protocol offers it.
    // Prompt/Writes modes on Codex's side ignore remembered approvals, so Aegis
    // only sends persist when the parsed elicitation actually advertised it.
    if (isMcpElicitationMethod(lower) || lower.includes('elicitation')) {
      const parsed = parseMcpToolApprovalElicitation(pending.method, pending.params);
      if (result.behavior !== 'allow') {
        return buildMcpElicitationResponse({ allow: false });
      }
      const persist =
        result.computerUseGrant === 'until-revoked' || result.scope !== 'session'
          ? null
          : parsed?.persistOptions.includes('session')
            ? 'session'
            : null;
      return buildMcpElicitationResponse({ allow: true, persist });
    }

    return {
      decision: result.behavior === 'allow' ? 'accept' : 'decline',
      approved: result.behavior === 'allow',
      ...(result.message ? { message: result.message } : {}),
    };
  }

  private selectModernApprovalDecision(
    params: Record<string, unknown> | undefined,
    result: PermissionResult,
    allowPreference: string[]
  ): string {
    if (result.behavior !== 'allow') {
      return this.pickAvailableDecision(params, ['decline', 'cancel']);
    }

    const preferences =
      result.scope === 'session' ? allowPreference : allowPreference.filter((item) => item !== 'acceptForSession');
    return this.pickAvailableDecision(params, preferences.length > 0 ? preferences : ['accept']);
  }

  private pickAvailableDecision(
    params: Record<string, unknown> | undefined,
    preferred: string[]
  ): string {
    const available = this.readArray(params, 'availableDecisions')
      ?.filter((item): item is string => typeof item === 'string');

    if (!available || available.length === 0) {
      return preferred[0] || 'decline';
    }

    return preferred.find((decision) => available.includes(decision)) || available[0] || preferred[0] || 'decline';
  }

  private buildPermissionsApprovalResponse(
    params: Record<string, unknown> | undefined,
    result: PermissionResult
  ): Record<string, unknown> {
    if (result.behavior !== 'allow') {
      return {
        permissions: {},
        scope: 'turn',
        strictAutoReview: false,
      };
    }

    const requested = this.readObject(params, 'permissions');
    const granted: Record<string, unknown> = {};
    const network = this.readObject(requested, 'network');
    const fileSystem = this.readObject(requested, 'fileSystem');
    if (network) granted.network = network;
    if (fileSystem) granted.fileSystem = fileSystem;

    return {
      permissions: granted,
      scope: result.scope === 'session' ? 'session' : 'turn',
      strictAutoReview: false,
    };
  }

  private buildToolUserInputResponse(
    params: Record<string, unknown> | undefined,
    result: PermissionResult
  ): Record<string, unknown> {
    if (result.behavior !== 'allow') {
      return { answers: {} };
    }

    const updatedInput = this.asObject(result.updatedInput);
    const rawAnswers = this.asObject(updatedInput?.answers);
    const questions = this.readArray(params, 'questions') || [];
    const answers: Record<string, { answers: string[] }> = {};

    for (const question of questions) {
      const record = this.asObject(question);
      if (!record) continue;
      const id = this.optionalString(record.id);
      const text = this.optionalString(record.question);
      if (!id) continue;

      // The card answers by question text; older callers may use the id.
      const answeredByText = Boolean(text && (result.questionAnswers?.[text] || typeof rawAnswers?.[text] === 'string'));
      const key = answeredByText && text ? text : id;
      const labels = (this.readArray(record, 'options') || [])
        .map((option) => this.optionalString(this.asObject(option)?.label))
        .filter((label): label is string => Boolean(label));
      // Option labels and the user's own text may contain commas: kept whole.
      const values = questionAnswerValues(resolveQuestionAnswer(result, key, labels));
      if (values.length > 0) {
        answers[id] = { answers: values };
      }
    }

    return { answers };
  }

  // ── JSON-RPC Communication ───────────────────────────────────────────────

  private async sendRequest<T>(
    method: string,
    params: unknown,
    timeoutMs: number,
    signal?: AbortSignal
  ): Promise<T> {
    if (signal?.aborted) {
      throw new CodexRpcTransportError('stopped', method);
    }
    if (!this.child?.stdin?.writable) {
      throw new Error('Codex app-server stdin is not writable');
    }

    const id = this.nextRequestId++;
    const pendingKey = String(id);

    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        if (signal && onAbort) {
          signal.removeEventListener('abort', onAbort);
        }
      };
      const settleResolve = (value: unknown) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value as T);
      };
      const settleReject = (error: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      };
      const timeout = setTimeout(() => {
        this.pending.delete(pendingKey);
        settleReject(new CodexRpcTransportError('timeout', method));
      }, timeoutMs);
      const onAbort = signal
        ? () => {
            clearTimeout(timeout);
            this.pending.delete(pendingKey);
            settleReject(new CodexRpcTransportError('stopped', method));
          }
        : null;
      if (signal && onAbort) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      this.pending.set(pendingKey, {
        method,
        timeout,
        resolve: settleResolve,
        reject: settleReject,
      });

      this.writeMessage({ jsonrpc: '2.0', id, method, params });
    });
  }

  private writeMessage(message: unknown): void {
    const encoded = JSON.stringify(message);
    if (this.child?.stdin?.writable) {
      this.child.stdin.write(`${encoded}\n`);
    }
  }

  // ── Stdout Handling ──────────────────────────────────────────────────────

  private handleStdoutLine(line: string): void {
    if (!line.trim()) {
      return;
    }

    // Ignore non-JSON lines (e.g., startup logs)
    if (!line.startsWith('{')) {
      if (isDev()) {
        console.log('[Codex AppServer stdout]', line);
      }
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      this.emit('protocol_error', new Error('Invalid JSON from codex app-server'));
      return;
    }

    if (!parsed || typeof parsed !== 'object') {
      this.emit('protocol_error', new Error('Non-object protocol message'));
      return;
    }

    const msg = parsed as Record<string, unknown>;

    // JSON-RPC ids are `string | number` on the wire; accept both.
    const hasId = typeof msg.id === 'number' || typeof msg.id === 'string';

    // Response (has id + result/error)
    if (hasId && (msg.result !== undefined || msg.error !== undefined)) {
      this.handleResponse(msg as unknown as JsonRpcResponse);
      return;
    }

    // Request from server (has id + method)
    if (hasId && typeof msg.method === 'string') {
      this.handleServerRequest(msg as unknown as JsonRpcRequest);
      return;
    }

    // Notification (has method, no id)
    if (typeof msg.method === 'string') {
      this.handleNotification(msg as unknown as JsonRpcNotification);
      return;
    }

    this.emit('protocol_error', new Error('Unrecognized protocol message'));
  }

  private handleResponse(response: JsonRpcResponse): void {
    const pendingKey = String(response.id);
    const pending = this.pending.get(pendingKey);
    if (!pending) {
      return;
    }

    clearTimeout(pending.timeout);
    this.pending.delete(pendingKey);

    if (response.error) {
      const message = response.error.message || 'JSON-RPC error';
      // Preserve code/data so callers can classify (-32601 = method missing)
      // instead of regexing the message text.
      pending.reject(
        new CodexRpcError(pending.method, response.error.code, response.error.data, message)
      );
    } else {
      pending.resolve(response.result);
    }
  }

  private handleServerRequest(request: JsonRpcRequest): void {
    const method = request.method.toLowerCase();

    // Process-scoped time request: answering is harmless regardless of
    // routing, and erroring it can stall the requesting turn.
    if (method === 'currenttime/read') {
      this.writeMessage({
        jsonrpc: '2.0',
        id: request.id,
        result: { currentTimeAt: Math.floor(Date.now() / 1000) },
      });
      return;
    }

    const isApproval =
      method.includes('approval') ||
      method.includes('requestpermission') ||
      method.includes('confirm');
    const isUserInput = method.includes('requestuserinput') || method.includes('askuser');
    const elicitation = isMcpElicitationMethod(method) || method.includes('elicitation')
      ? parseMcpToolApprovalElicitation(request.method, request.params)
      : null;
    const isElicitation = elicitation !== null || method.includes('elicitation');

    if (isApproval || isUserInput || isElicitation) {
      // Fail-closed routing (P0-7): resolve the owner by exact provider
      // threadId (modern) or conversationId (legacy), then the descendant map
      // for sub-agent threads. NO most-recent/first-session fallback — an
      // unroutable request is auto-answered with the protocol-legal minimal
      // response instead of being shown in the wrong session.
      const providerThreadId =
        this.readString(request.params, 'threadId') ||
        this.readString(request.params, 'conversationId');
      const threadId = this.resolveOwnerThreadId(providerThreadId);

      if (!threadId) {
        console.warn(
          '[Codex AppServer] declining unroutable server request',
          request.method,
          isDev() ? JSON.stringify(request.params) : `providerThreadId=${providerThreadId}`
        );
        this.writeMessage({
          jsonrpc: '2.0',
          id: request.id,
          result: this.buildApprovalResponse(
            { jsonRpcId: request.id, method: request.method, threadId: '', params: request.params },
            { behavior: 'deny' }
          ),
        });
        return;
      }

      if (method.includes('elicitation') && !elicitation) {
        console.warn('[Codex AppServer] declining unparseable elicitation', request.method);
        this.writeMessage({
          jsonrpc: '2.0',
          id: request.id,
          result: buildMcpElicitationResponse({ allow: false }),
        });
        return;
      }

      if (elicitation?.deniedTarget) {
        console.warn('[Codex AppServer]', COMPUTER_USE_DENIED_TARGET_MESSAGE);
        this.writeMessage({
          jsonrpc: '2.0',
          id: request.id,
          result: buildMcpElicitationResponse({ allow: false }),
        });
        return;
      }

      const answerElicitation = (allow: boolean) =>
        this.writeMessage({
          jsonrpc: '2.0',
          id: request.id,
          result: buildMcpElicitationResponse({ allow }),
        });
      const isComputerUseCall = Boolean(elicitation && (elicitation.isComputerUse || elicitation.isNodeRepl));

      // One session has the desktop at a time, for looking as well as acting
      // (the cua-driver gateway holds its sessions to the same): while
      // another session holds it, a Computer use call is declined whatever
      // it is. The read tools ask here too (see buildComputerUseMcpOverrideArgs).
      if (isComputerUseCall && computerUseLease.heldByAnother(threadId)) {
        console.warn('[Codex AppServer]', COMPUTER_USE_LEASE_MESSAGE);
        answerElicitation(false);
        return;
      }

      // Only a Computer use call can act on the desktop. Another server's
      // tool is not one because of its name (a browser server has a `click`
      // too): it neither waits for the desktop nor takes it.
      const mutating =
        isComputerUseCall &&
        Boolean(
          elicitation?.action?.mutating ||
            (elicitation?.toolName && isComputerUseMutatingTool(elicitation.toolName)) ||
            elicitation?.isNodeRepl
        );
      const ownerSession = this.sessions.get(threadId);
      const livePolicy = this.resolveComputerUsePolicy(
        ownerSession?.codexPermissionMode,
        ownerSession?.codexExecutionMode
      );
      // Looking: nobody else has the desktop, so it goes ahead, with no card
      // and without taking the desktop. (A tool whose name could not be
      // read counts as one that acts, and does not come this way.)
      if (elicitation && isComputerUseCall && !mutating) {
        answerElicitation(true);
        return;
      }
      if (mutating && elicitation && livePolicy === 'read-only') {
        answerElicitation(false);
        return;
      }
      let desktopHoldId: string | undefined;
      if (mutating && elicitation) {
        const app = elicitation.canonicalApp || this.readString(elicitation.toolParams, 'app');
        if (isDeniedComputerUseTarget(app)) {
          answerElicitation(false);
          return;
        }
        const holdId = this.holdDesktop(threadId, elicitation.turnId);
        if (!holdId) {
          console.warn('[Codex AppServer]', COMPUTER_USE_LEASE_MESSAGE);
          answerElicitation(false);
          return;
        }
        desktopHoldId = holdId;
      }
      // Full Access asks nobody. Tool approvals only reach Aegis there so
      // that the checks above are made (see codexFullAccessApprovalPolicy):
      // what passed them, and any other server's tool call, goes ahead.
      if (
        elicitation?.approvalKind === MCP_APPROVAL_META.kindMcpToolCall &&
        livePolicy !== 'read-only' &&
        this.normalizeCodexPermissionMode(ownerSession?.codexPermissionMode) === 'fullAccess'
      ) {
        answerElicitation(true);
        return;
      }

      const requestId = uuidv4();
      this.pendingApprovals.set(requestId, {
        jsonRpcId: request.id,
        method: request.method,
        threadId,
        params: request.params,
        ...(desktopHoldId ? { desktopHoldId } : {}),
      });

      this.emit(isApproval || isElicitation ? 'approval_request' : 'user_input_request', {
        requestId,
        jsonRpcId: request.id,
        method: request.method,
        threadId,
        params: request.params,
      });
      return;
    }

    // Codex hit a 401 mid-turn and is asking for fresh ChatGPT credentials.
    // auth.json under the server's own codexHome is the freshest source we
    // have (another codex instance rotating tokens is the common cause of the
    // 401 in the first place) — answering from it lets the turn continue
    // instead of failing into the adapter's process-teardown auth recovery.
    if (method === 'account/chatgptauthtokens/refresh') {
      void this.respondToChatgptAuthTokensRefresh(request);
      return;
    }

    // Everything else (attestation/generate, item/tool/call, unknown
    // methods): a -32601 error response also resolves the server-side
    // pending request, so nothing hangs.
    this.writeMessage({
      jsonrpc: '2.0',
      id: request.id,
      error: {
        code: -32601,
        message: `Unsupported server request: ${request.method}`,
      },
    });
  }

  private async respondToChatgptAuthTokensRefresh(request: JsonRpcRequest): Promise<void> {
    const fail = (message: string) => {
      console.warn(`[Codex AppServer] chatgptAuthTokens/refresh not answered: ${message}`);
      this.writeMessage({
        jsonrpc: '2.0',
        id: request.id,
        error: { code: -32000, message },
      });
    };

    let tokens: CodexAuthTokens | null;
    try {
      tokens = await readCodexAuthTokens(this.codexHome || join(homedir(), '.codex'));
    } catch (error) {
      fail(`failed to read auth.json: ${String(error)}`);
      return;
    }
    if (!tokens) {
      fail('no usable ChatGPT credentials in auth.json');
      return;
    }

    const last = this.lastAuthRefreshAnswer;
    if (
      last &&
      last.accessToken === tokens.accessToken &&
      Date.now() - last.at < CodexAppServerManager.AUTH_REFRESH_REPLAY_WINDOW_MS
    ) {
      fail('auth.json holds the same access token codex just rejected');
      return;
    }

    this.lastAuthRefreshAnswer = { accessToken: tokens.accessToken, at: Date.now() };
    this.writeMessage({
      jsonrpc: '2.0',
      id: request.id,
      result: {
        accessToken: tokens.accessToken,
        chatgptAccountId: tokens.accountId,
        chatgptPlanType: tokens.planType,
      },
    });
    if (isDev()) {
      console.log('[Codex AppServer] answered chatgptAuthTokens/refresh from auth.json');
    }
  }

  private handleNotification(notification: JsonRpcNotification): void {
    const method = notification.method;
    const params = notification.params || {};

    switch (method) {
      case 'thread/goal/updated':
      case 'thread/goal/cleared': {
        const threadId = this.findThreadByProviderThreadId(this.readString(params, 'threadId'));
        if (threadId) this.recordGoal(threadId, method === 'thread/goal/cleared' ? null : params.goal as ThreadGoal);
        break;
      }
      case 'turn/started': {
        const turnObj = params.turn as Record<string, unknown> | undefined;
        const turnId = this.readString(turnObj, 'id');
        const threadId = this.findThreadByProviderThreadId(
          this.readString(params, 'threadId') || this.readString(turnObj, 'threadId')
        );
        if (threadId && turnId) {
          const session = this.sessions.get(threadId);
          if (session) {
            session.activeTurnId = turnId;
            session.status = 'running';
          }
          this.emit('turn_started', { threadId, turnId });
        }
        break;
      }

      case 'turn/completed': {
        // 0.144.3 has no `turn/aborted` notification — every terminal arrives
        // here with turn.status ∈ completed | interrupted | failed.
        const providerThreadId = this.readString(params, 'threadId');
        const turn = this.asObject(params.turn);
        const status = this.readString(turn, 'status');
        // Stop confirmations settle by providerThreadId BEFORE the aegis
        // mapping guard: a replacement runner may have rebuilt this aegis
        // thread on a new provider thread, in which case the old thread has
        // no mapping but the pending stop must still settle (P0-6). Session
        // deletion is deferred until after the turn_completed emit so the
        // adapter still finalizes the interrupted turn's partial output.
        const pendingSettle =
          status === 'completed' || status === 'interrupted' || status === 'failed'
            ? this.takePendingInterrupt(providerThreadId, this.readString(turn, 'id'))
            : null;

        const threadId = this.findThreadByProviderThreadId(providerThreadId);
        if (threadId && status !== 'inProgress') {
          this.activeCompactionItemId.delete(threadId);
          const session = this.sessions.get(threadId);
          if (session) {
            session.status = 'ready';
            session.activeTurnId = undefined;
            session.lastCompletedTurnId = status === 'completed' ? this.readString(turn, 'id') ?? undefined : undefined;
          }
          // The turn reported its own end: what it held the desktop for is
          // over. A hold taken for another turn is not this terminal's to end.
          const endedTurnId = this.readString(turn, 'id');
          this.releaseDesktopHolds(
            (hold) => hold.threadId === threadId && (!hold.turnId || !endedTurnId || hold.turnId === endedTurnId)
          );
          this.emit('turn_completed', {
            threadId,
            turnId: this.readString(turn, 'id'),
            status: status === 'failed' || status === 'interrupted' ? status : 'completed',
            error: status === 'failed' ? this.parseTurnError(this.asObject(turn?.error)) : undefined,
            params,
          });
        }

        if (pendingSettle) {
          this.finishPendingInterrupt(pendingSettle, true);
        }
        break;
      }

      case 'item/agentMessage/delta': {
        const text = this.readString(params, 'delta');
        const threadId = this.findThreadByProviderThreadId(this.readString(params, 'threadId'));
        if (threadId && text) {
          this.emit('text_delta', { threadId, text });
        }
        break;
      }

      case 'item/autoApprovalReview/completed': {
        const threadId = this.findThreadByProviderThreadId(this.readString(params, 'threadId'));
        if (threadId) this.emit('approval_review', { threadId, params });
        break;
      }

      // Live stdout/stderr chunks while a commandExecution item runs. itemId
      // is the same id `item/started` carried, which is also the tool_use id
      // the adapter emitted — deltas route to the tool card by that id.
      case 'item/commandExecution/outputDelta': {
        const delta = this.readString(params, 'delta');
        const itemId = this.readString(params, 'itemId');
        const threadId = this.findThreadByProviderThreadId(this.readString(params, 'threadId'));
        if (threadId && itemId && delta) {
          this.emit('tool_output_delta', { threadId, itemId, delta });
        }
        break;
      }

      // Reasoning stream channels — present in the protocol but typically empty
      // for current OpenAI reasoning models (o-series / gpt-5-codex hide the
      // chain-of-thought from clients). Wired up here so that when a model
      // does emit reasoning content (raw or summary), the UI gets it as a
      // separate channel without further code changes.
      case 'item/reasoning/textDelta':
      case 'item/reasoning/summaryTextDelta': {
        const text = this.readString(params, 'delta');
        const threadId = this.findThreadByProviderThreadId(this.readString(params, 'threadId'));
        if (threadId && text) {
          const kind = method === 'item/reasoning/summaryTextDelta' ? 'summary' : 'raw';
          this.emit('reasoning_delta', { threadId, text, kind });
        }
        break;
      }
      case 'item/reasoning/summaryPartAdded':
        // Lifecycle marker only; no text payload to forward.
        break;

      case 'turn/plan/updated': {
        const threadId = this.findThreadByProviderThreadId(this.readString(params, 'threadId'));
        if (threadId) {
          this.emit('plan_updated', { threadId, params });
        }
        break;
      }

      case 'item/plan/delta': {
        const threadId = this.findThreadByProviderThreadId(this.readString(params, 'threadId'));
        if (threadId) {
          this.emit('plan_delta', { threadId, params });
        }
        break;
      }

      // Note: codex app-server delivers final agent_message text via
      // `item/completed` (handled below), and per-token chunks via
      // `item/agentMessage/delta`. This `item/agentMessage` notification is
      // a legacy shape we don't expect in current versions; ignore it to
      // avoid double-emission that would corrupt the streaming accumulator.
      case 'item/agentMessage':
        break;

      case 'item/toolCall': {
        const threadId = this.findThreadByProviderThreadId(this.readString(params, 'threadId'));
        if (threadId) {
          this.emit('tool_call', { threadId, params });
        }
        break;
      }

      case 'item/toolResult': {
        const threadId = this.findThreadByProviderThreadId(this.readString(params, 'threadId'));
        if (threadId) {
          this.emit('tool_result', { threadId, params });
        }
        break;
      }

      case 'thread/started': {
        const threadObj = params.thread as Record<string, unknown> | undefined;
        const providerThreadId = this.readString(params, 'threadId') || this.readString(threadObj, 'id');
        const threadId = this.findThreadByProviderThreadId(providerThreadId);
        const model = this.readString(threadObj, 'model') || this.readString(params, 'model');
        if (threadId) {
          this.emit('thread_started', { threadId, model, params });
        }
        break;
      }

      case 'thread/status/changed': {
        const providerThreadId = this.readString(params, 'threadId');
        const threadId = this.findThreadByProviderThreadId(providerThreadId);
        const status = this.readString(params, 'status');
        if (threadId && status) {
          const session = this.sessions.get(threadId);
          if (session) {
            if (status === 'running') session.status = 'running';
            else if (status === 'ready') session.status = 'ready';
          }
          this.emit('thread_status_changed', { threadId, status });
        }
        break;
      }

      case 'thread/tokenUsage/updated': {
        const providerThreadId = this.readString(params, 'threadId');
        const threadId = this.findThreadByProviderThreadId(providerThreadId);
        const tokenUsage = this.readObject(params, 'tokenUsage');
        // `total` accumulates the whole thread (cache re-reads included) and
        // quickly exceeds the window; `last` is the current context occupancy,
        // which is what the ring/banner and compaction preTokens need.
        const current =
          this.readObject(tokenUsage, 'last') ?? this.readObject(tokenUsage, 'total');
        const contextWindow = this.readNumber(tokenUsage, 'modelContextWindow') || 0;
        if (threadId && current && contextWindow > 0) {
          this.emit('token_usage_updated', {
            threadId,
            usage: {
              inputTokens: this.readNumber(current, 'inputTokens') || 0,
              cachedInputTokens: this.readNumber(current, 'cachedInputTokens') || 0,
              outputTokens: this.readNumber(current, 'outputTokens') || 0,
              reasoningOutputTokens: this.readNumber(current, 'reasoningOutputTokens') || 0,
              totalTokens: this.readNumber(current, 'totalTokens') || 0,
              contextWindow,
            },
          });
        }
        break;
      }

      // Deprecated in favor of the `contextCompaction` item type, but still
      // emitted by current codex builds; emitContextCompacted dedupes the pair.
      case 'thread/compacted': {
        const threadId = this.findThreadByProviderThreadId(this.readString(params, 'threadId'));
        if (threadId) {
          this.emitContextCompacted(threadId);
        }
        break;
      }

      case 'account/rateLimits/updated': {
        this.emit('rate_limits_updated', this.parseRateLimitReport(params));
        break;
      }

      case 'item/started': {
        const item = (params.item as Record<string, unknown>) || params;
        const itemType = this.normalizeItemType(item);
        const providerThreadId = this.readString(params, 'threadId');
        const threadId = this.findThreadByProviderThreadId(providerThreadId);
        if (!threadId) break;
        this.registerDescendantsFromItem(threadId, item);

        switch (itemType) {
          case 'contextCompaction': {
            const itemId = this.readString(item, 'id') ?? undefined;
            if (itemId && this.lastCompactionItemId.get(threadId) === itemId) break;
            if (itemId) this.activeCompactionItemId.set(threadId, itemId);
            this.emit('context_compaction_started', { threadId, itemId });
            break;
          }
          case 'agentMessage': {
            // Explicit async messages and questions arrive as complete items.
            // Do not publish their text separately before the metadata.
            if (item.delivery === 'async') break;
            this.emit('agent_message_started', { threadId, phase: item.phase });
            const text = this.extractTextContent(item);
            if (text) {
              this.emit('text_delta', { threadId, text });
            }
            break;
          }
          case 'toolCall': {
            this.emit('tool_call', { threadId, params: item });
            break;
          }
          case 'toolResult': {
            this.emit('tool_result', { threadId, params: item });
            break;
          }
          case 'imageGeneration': {
            this.emit('image_generation', { threadId, phase: 'started', item });
            break;
          }
        }
        break;
      }

      case 'item/completed': {
        const providerThreadId = this.readString(params, 'threadId');
        const threadId = this.findThreadByProviderThreadId(providerThreadId);
        if (!threadId) break;

        const item = (params.item as Record<string, unknown>) || params;
        this.registerDescendantsFromItem(threadId, item);
        const itemType = this.normalizeItemType(item);
        switch (itemType) {
          case 'agentMessage': {
            const text = this.extractTextContent(item);
            const session = this.sessions.get(threadId);
            if (!session) break;
            const codexQuestion = readAsyncItem(
              threadId, session.providerThreadId, this.readString(params, 'turnId') || this.readString(item, 'turnId'), item
            );
            if (codexQuestion && !codexQuestion.questions.length && !text?.trim()) break;
            if (codexQuestion) {
              const key = JSON.stringify([codexQuestion.turnId, codexQuestion.itemId]);
              const completed = session.completedQuestions ??= new Set();
              if (completed.has(key)) break;
              completed.add(key);
            }
            // A structured item can carry the questions without a prose
            // rendering. Give the transcript a body so it survives hydration.
            const body = codexQuestion && !text?.trim()
              ? codexQuestion.questions.map(q => q.title).join('\n\n')
              : text ?? '';
            this.emit('agent_message_done', { threadId, text: body, phase: item.phase, codexQuestion });
            break;
          }
          case 'toolCall': {
            this.emit('tool_call', { threadId, params: item });
            this.emit('tool_result', { threadId, params: item });
            break;
          }
          case 'toolResult': {
            this.emit('tool_result', { threadId, params: item });
            break;
          }
          case 'plan': {
            const text = this.extractTextContent(item);
            const itemId = this.readString(item, 'id');
            const turnId = this.readString(params, 'turnId') || this.readString(item, 'turnId');
            this.emit('plan_item_completed', { threadId, text: text ?? '', itemId, turnId, params });
            break;
          }
          case 'contextCompaction': {
            this.emitContextCompacted(threadId, this.readString(item, 'id') ?? undefined);
            break;
          }
          case 'imageGeneration': {
            this.emit('image_generation', { threadId, phase: 'completed', item });
            break;
          }
        }

        this.emit('item_completed', { threadId, params });
        break;
      }

      case 'error': {
        const message = this.readString(this.readObject(params, 'error'), 'message');
        const willRetry = params.willRetry === true;
        const threadId = this.findThreadByProviderThreadId(this.readString(params, 'threadId'));
        if (threadId && message) {
          if (isTransientConnectionMessage(message)) {
            this.emit('connection_reconnecting', { threadId, message });
            break;
          }
          const session = this.sessions.get(threadId);
          // willRetry means codex is retrying the same turn itself — the
          // session must stay `running` (flipping to error would break the
          // steer gate and fork the retried turn on the next send).
          if (session && !willRetry) {
            session.status = 'error';
            session.lastError = message;
          }
          this.emit('error_notification', {
            threadId,
            message,
            willRetry,
            turnId: this.readString(params, 'turnId'),
          });
        }
        break;
      }

      case 'skills/changed': {
        this.invalidateDiscoveryCaches('skills');
        this.emit('skills_changed', { params });
        break;
      }

      case 'app/list/updated': {
        this.invalidateDiscoveryCaches('plugins');
        this.emit('app_list_updated', { params });
        break;
      }

      case 'mcpServer/startupStatus/updated': {
        const servers = this.parseMcpStartupStatus(params);
        if (isDev()) {
          console.log(
            '[Codex AppServer] mcp status updated',
            'raw=', JSON.stringify(params),
            'decoded=', JSON.stringify(servers)
          );
        }
        if (servers.length === 0) break;
        // Per-thread routing: exact match → descendant map → drop.
        // threadId === null means process-scoped → broadcast (threadId: null).
        const providerThreadId = this.readString(params, 'threadId');
        if (providerThreadId) {
          const threadId = this.resolveOwnerThreadId(providerThreadId);
          if (!threadId) {
            if (isDev()) {
              console.log('[Codex AppServer] dropping MCP status for unknown thread', providerThreadId);
            }
            break;
          }
          this.emit('mcp_status_updated', { servers, threadId });
        } else {
          this.emit('mcp_status_updated', { servers, threadId: null });
        }
        break;
      }

      // Outcome of an OAuth flow started via mcpServer/oauth/login. Process-
      // scoped for the settings UI — the threadId (if any) is irrelevant to
      // where the Authorize button lives.
      case 'mcpServer/oauthLogin/completed': {
        const name = this.readString(params, 'name');
        if (name) {
          this.emit('mcp_oauth_login_completed', {
            name,
            success: params.success === true,
            error: this.readString(params, 'error') || null,
          });
        }
        break;
      }

      case 'serverRequest/resolved': {
        // The server resolved one of its own requests (autoResolution timeout,
        // another client, etc.) — drop the matching pending approval card.
        const resolvedId = params.requestId;
        if (typeof resolvedId === 'number' || typeof resolvedId === 'string') {
          for (const [requestId, approval] of this.pendingApprovals) {
            if (String(approval.jsonRpcId) === String(resolvedId)) {
              this.pendingApprovals.delete(requestId);
              this.emit('approval_dismissed', { requestId, threadId: approval.threadId });
              break;
            }
          }
        }
        break;
      }

      default:
        if (IGNORED_NOTIFICATIONS.has(method)) break;
        if (isDev()) {
          console.log('[Codex AppServer] unhandled notification', method);
        }
    }
  }

  private emitContextCompacted(threadId: string, itemId?: string): void {
    const activeId = this.activeCompactionItemId.get(threadId);
    itemId ??= activeId;
    const now = Date.now();
    const last = this.lastCompactionEmitAt.get(threadId) || 0;
    const lastId = this.lastCompactionItemId.get(threadId);
    if (itemId && lastId === itemId) return;
    // New item IDs are distinct operations, even less than five seconds apart.
    // Older servers send a second, ID-less notification for the same item.
    if (!activeId && now - last < CodexAppServerManager.COMPACTION_DEDUPE_MS && (!itemId || !lastId)) {
      if (itemId) this.lastCompactionItemId.set(threadId, itemId);
      return;
    }
    if (itemId) this.lastCompactionItemId.set(threadId, itemId);
    else this.lastCompactionItemId.delete(threadId);
    this.activeCompactionItemId.delete(threadId);
    this.lastCompactionEmitAt.set(threadId, now);
    this.emit('context_compacted', { threadId, itemId });
  }

  /**
   * Decode the `mcpServer/startupStatus/updated` notification params.
   * 0.144.3 sends a FLAT SINGLE OBJECT (generated schema):
   *   { threadId: string | null, name, status: "starting"|"ready"|"failed"|"cancelled",
   *     error: string | null, failureReason: "reauthenticationRequired" | null }
   * The array shapes are kept as a fallback for older binaries.
   */
  private parseMcpStartupStatus(params: Record<string, unknown>): McpServerStatus[] {
    // Flat single-object shape (0.144.3): top-level string `name` is the marker.
    const flatName = this.readString(params, 'name');
    if (flatName) {
      const entry = this.parseMcpStatusEntry(params, flatName);
      return entry ? [entry] : [];
    }

    const candidates: unknown[] =
      this.readArray(params, 'servers') ??
      this.readArray(params, 'mcpServers') ??
      this.readArray(params, 'mcp_servers') ??
      (Array.isArray(params) ? params : []);

    const result: McpServerStatus[] = [];
    for (const entry of candidates) {
      const obj = this.asObject(entry);
      if (!obj) continue;
      const name =
        this.readString(obj, 'name') ??
        this.readString(obj, 'serverName') ??
        this.readString(obj, 'id');
      if (!name) continue;
      const parsed = this.parseMcpStatusEntry(obj, name);
      if (parsed) result.push(parsed);
    }
    return result;
  }

  private parseMcpStatusEntry(
    obj: Record<string, unknown>,
    name: string
  ): McpServerStatus | null {
    const rawStatus = (
      this.readString(obj, 'status') ??
      this.readString(obj, 'state') ??
      ''
    ).toLowerCase();
    const status: McpServerStatus['status'] =
      rawStatus === 'connected' ||
      rawStatus === 'ready' ||
      rawStatus === 'running' ||
      rawStatus === 'started' ||
      rawStatus === 'ok'
        ? 'connected'
        : rawStatus === 'failed' ||
            rawStatus === 'error' ||
            rawStatus === 'crashed' ||
            rawStatus === 'cancelled'
          ? 'failed'
          : 'pending';
    const errorStr = this.readString(obj, 'error');
    const errorObj = this.asObject(obj.error);
    const error = errorStr ?? this.readString(errorObj, 'message') ?? undefined;
    const failureReason = this.readString(obj, 'failureReason');
    return {
      name,
      status,
      ...(error ? { error } : {}),
      ...(failureReason === 'reauthenticationRequired'
        ? { failureReason: 'reauthenticationRequired' as const }
        : {}),
    };
  }

  /** Extract a displayable message from a protocol TurnError. */
  private parseTurnError(error: Record<string, unknown> | undefined): string {
    const message = this.readString(error, 'message');
    const details = this.readString(error, 'additionalDetails');
    if (message && details) return `${message} (${details})`;
    return message || details || 'Codex turn failed';
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  private async ensureSpawned(cwd: string): Promise<void> {
    if (this.initialized) return;
    if (!this.spawnPromise) {
      const epoch = this.lifecycleEpoch;
      const controller = new AbortController();
      this.spawnAbortController = controller;
      let tracked: Promise<void>;
      tracked = this.spawnAfterProfileInitializationGate(cwd, epoch, controller.signal).finally(() => {
        if (this.spawnPromise === tracked) this.spawnPromise = null;
        if (this.spawnAbortController === controller) this.spawnAbortController = null;
      });
      this.spawnPromise = tracked;
    }
    return this.spawnPromise;
  }

  /**
   * Exact-match routing only (P0-7): an event without a resolvable
   * providerThreadId is dropped by the caller, never attributed to the
   * most-recent/first session.
   */
  private findThreadByProviderThreadId(providerThreadId: string | null): string | null {
    if (!providerThreadId) {
      return null;
    }
    for (const [threadId, session] of this.sessions) {
      if (session.providerThreadId === providerThreadId) {
        return threadId;
      }
    }
    return null;
  }

  /** Exact match, then the sub-agent descendant map (P0-7). */
  private resolveOwnerThreadId(providerThreadId: string | null): string | null {
    if (!providerThreadId) return null;
    return (
      this.findThreadByProviderThreadId(providerThreadId) ||
      this.descendantThreadMap.get(providerThreadId) ||
      null
    );
  }

  /**
   * Register sub-agent provider threads spawned by this session's items so
   * their approvals/notifications route to the root session
   * (collabAgentToolCall.receiverThreadIds / subAgentActivity.agentThreadId).
   */
  private registerDescendantsFromItem(
    rootThreadId: string,
    item: Record<string, unknown> | undefined
  ): void {
    if (!item) return;
    const collab = this.asObject(item.collabAgentToolCall) ?? this.asObject(item);
    const receivers = this.readArray(collab, 'receiverThreadIds');
    if (receivers) {
      for (const receiver of receivers) {
        if (typeof receiver === 'string' && receiver) {
          this.descendantThreadMap.set(receiver, rootThreadId);
        }
      }
    }
    const subAgent = this.asObject(item.subAgentActivity);
    const agentThreadId =
      this.readString(subAgent, 'agentThreadId') ?? this.readString(item, 'agentThreadId');
    if (agentThreadId) {
      this.descendantThreadMap.set(agentThreadId, rootThreadId);
    }
  }

  // Non-routing internal use only (stop-time cursor reset); never used to
  // attribute events, approvals, or notifications to a session.
  private findMostRecentFallbackThreadId(): string | null {
    if (this.lastActiveThreadId && this.sessions.has(this.lastActiveThreadId)) {
      return this.lastActiveThreadId;
    }

    for (const [threadId, session] of Array.from(this.sessions.entries()).reverse()) {
      if (session.status === 'running') {
        return threadId;
      }
    }

    return Array.from(this.sessions.keys()).pop() || null;
  }

  private readObject(
    obj: Record<string, unknown> | undefined,
    key: string
  ): Record<string, unknown> | undefined {
    if (!obj || typeof obj !== 'object') return undefined;
    const value = obj[key];
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  }

  private readString(
    obj: Record<string, unknown> | undefined,
    key: string
  ): string | null {
    if (!obj || typeof obj !== 'object') return null;
    const value = obj[key];
    return typeof value === 'string' ? value : null;
  }

  private readNumber(
    obj: Record<string, unknown> | undefined,
    key: string
  ): number | null {
    if (!obj || typeof obj !== 'object') return null;
    const value = obj[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  }

  private asObject(value: unknown): Record<string, unknown> | undefined {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  }

  private readArray(
    obj: Record<string, unknown> | undefined,
    key: string
  ): unknown[] | undefined {
    if (!obj || typeof obj !== 'object') return undefined;
    const value = obj[key];
    return Array.isArray(value) ? value : undefined;
  }

  private optionalString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
  }

  private parseRateLimitReport(response: unknown): CodexRateLimitReport {
    const record = this.asObject(response);
    const result = this.asObject(record?.result) ?? record;
    const rateLimits = this.parseRateLimitSnapshot(this.asObject(result?.rateLimits));
    const rateLimitsByLimitId: Record<string, CodexRateLimitSnapshot> = {};
    const rawByLimitId = this.asObject(result?.rateLimitsByLimitId);

    if (rawByLimitId) {
      for (const [limitId, rawSnapshot] of Object.entries(rawByLimitId)) {
        const snapshot = this.parseRateLimitSnapshot(this.asObject(rawSnapshot));
        if (snapshot) {
          rateLimitsByLimitId[limitId] = snapshot;
        }
      }
    }

    return {
      source: 'codex-app-server',
      fetchedAt: Date.now(),
      rateLimits,
      rateLimitsByLimitId,
    };
  }

  private parseRateLimitSnapshot(
    value: Record<string, unknown> | undefined
  ): CodexRateLimitSnapshot | null {
    if (!value) return null;

    return {
      limitId: this.readString(value, 'limitId'),
      limitName: this.readString(value, 'limitName'),
      primary: this.parseRateLimitWindow(this.asObject(value.primary)),
      secondary: this.parseRateLimitWindow(this.asObject(value.secondary)),
      credits: this.parseCreditsSnapshot(this.asObject(value.credits)),
      planType: this.readString(value, 'planType'),
      rateLimitReachedType: this.parseRateLimitReachedType(this.readString(value, 'rateLimitReachedType')),
    };
  }

  private parseRateLimitWindow(value: Record<string, unknown> | undefined): CodexRateLimitWindow | null {
    if (!value) return null;

    const usedPercent = Math.min(100, Math.max(0, this.readNumber(value, 'usedPercent') || 0));
    return {
      usedPercent,
      remainingPercent: Math.max(0, 100 - usedPercent),
      windowDurationMins: this.readNumber(value, 'windowDurationMins'),
      resetsAt: this.readNumber(value, 'resetsAt'),
    };
  }

  private parseCreditsSnapshot(value: Record<string, unknown> | undefined): CodexCreditsSnapshot | null {
    if (!value) return null;

    return {
      hasCredits: value.hasCredits === true,
      unlimited: value.unlimited === true,
      balance: this.readString(value, 'balance'),
    };
  }

  private parseRateLimitReachedType(value: string | null): CodexRateLimitSnapshot['rateLimitReachedType'] {
    switch (value) {
      case 'rate_limit_reached':
      case 'workspace_owner_credits_depleted':
      case 'workspace_member_credits_depleted':
      case 'workspace_owner_usage_limit_reached':
      case 'workspace_member_usage_limit_reached':
        return value;
      default:
        return null;
    }
  }

  private parseSkillsListResponse(response: unknown, requestedCwd: string): ProviderSkillDescriptor[] {
    const record = this.asObject(response);
    const result = this.asObject(record?.result) ?? record;
    if (!result) return [];

    const entries = this.readArray(result, 'data');
    if (entries) {
      const skills = entries.flatMap((entry) => {
        const entryRecord = this.asObject(entry);
        if (!entryRecord) return [];
        const entryCwd = this.optionalString(entryRecord.cwd);
        if (entryCwd && requestedCwd && entryCwd !== requestedCwd) {
          return [];
        }
        return (this.readArray(entryRecord, 'skills') ?? []).flatMap((skill) => {
          const parsed = this.parseSkillDescriptor(skill);
          return parsed ? [parsed] : [];
        });
      });
      return skills.sort((a, b) => a.name.localeCompare(b.name));
    }

    const skills = (this.readArray(result, 'skills') ?? []).flatMap((skill) => {
      const parsed = this.parseSkillDescriptor(skill);
      return parsed ? [parsed] : [];
    });
    return skills.sort((a, b) => a.name.localeCompare(b.name));
  }

  private parseSkillDescriptor(value: unknown): ProviderSkillDescriptor | undefined {
    const record = this.asObject(value);
    if (!record) return undefined;
    const name = this.optionalString(record.name);
    if (!name) return undefined;

    const skillInterface = this.parseSkillInterface(this.asObject(record.interface));
    const description =
      this.optionalString(record.description) ??
      this.optionalString(record.shortDescription) ??
      skillInterface?.shortDescription;
    const path = this.optionalString(record.path) ?? name;
    const scope = this.optionalString(record.scope);

    return {
      name,
      ...(description ? { description } : {}),
      path,
      enabled: record.enabled !== false,
      ...(scope ? { scope } : {}),
      ...(skillInterface ? { interface: skillInterface } : {}),
      ...(record.dependencies !== undefined ? { dependencies: record.dependencies } : {}),
    };
  }

  private parseSkillInterface(value: Record<string, unknown> | undefined): ProviderSkillDescriptor['interface'] | undefined {
    if (!value) return undefined;
    const displayName = this.optionalString(value.displayName);
    const shortDescription = this.optionalString(value.shortDescription);
    const iconSmall = this.optionalString(value.iconSmall);
    const iconLarge = this.optionalString(value.iconLarge);
    const brandColor = this.optionalString(value.brandColor);
    const defaultPrompt = this.optionalString(value.defaultPrompt);
    if (!displayName && !shortDescription && !iconSmall && !iconLarge) return undefined;
    return {
      ...(displayName ? { displayName } : {}),
      ...(shortDescription ? { shortDescription } : {}),
      ...(iconSmall ? { iconSmall } : {}),
      ...(iconLarge ? { iconLarge } : {}),
      ...(brandColor ? { brandColor } : {}),
      ...(defaultPrompt ? { defaultPrompt } : {}),
    };
  }

  private parsePluginListResponse(
    response: unknown
  ): Omit<ProviderListPluginsResult, 'source' | 'cached'> {
    const record = this.asObject(response);
    const result = this.asObject(record?.result) ?? record;
    if (!result) {
      return {
        marketplaces: [],
        marketplaceLoadErrors: [],
        remoteSyncError: null,
        featuredPluginIds: [],
      };
    }

    const marketplaces = (this.readArray(result, 'marketplaces') ?? []).flatMap((marketplace) => {
      const marketplaceRecord = this.asObject(marketplace);
      if (!marketplaceRecord) return [];
      const name = this.optionalString(marketplaceRecord.name);
      if (!name) return [];
      const path = this.optionalString(marketplaceRecord.path) ?? null;
      const marketplaceInterfaceRecord = this.asObject(marketplaceRecord.interface);
      const marketplaceDisplayName = this.optionalString(marketplaceInterfaceRecord?.displayName);
      const plugins = (this.readArray(marketplaceRecord, 'plugins') ?? []).flatMap((plugin) => {
        const parsed = this.parsePluginSummary(plugin);
        return parsed ? [parsed] : [];
      });

      return [{
        name,
        path,
        ...(marketplaceDisplayName
          ? { interface: { displayName: marketplaceDisplayName } }
          : {}),
        plugins,
      }];
    });

    const marketplaceLoadErrors = (this.readArray(result, 'marketplaceLoadErrors') ?? [])
      .flatMap((error) => {
        const errorRecord = this.asObject(error);
        const marketplacePath = this.optionalString(errorRecord?.marketplacePath);
        const message = this.optionalString(errorRecord?.message);
        return marketplacePath && message ? [{ marketplacePath, message }] : [];
      });
    const featuredPluginIds = (this.readArray(result, 'featuredPluginIds') ?? [])
      .flatMap((value) => {
        const id = this.optionalString(value);
        return id ? [id] : [];
      });
    const remoteSyncError = this.optionalString(result.remoteSyncError) ?? null;

    return {
      marketplaces,
      marketplaceLoadErrors,
      remoteSyncError,
      featuredPluginIds,
    };
  }

  private parsePluginSummary(value: unknown): ProviderPluginDescriptor | undefined {
    const record = this.asObject(value);
    if (!record) return undefined;
    const id = this.optionalString(record.id);
    const name = this.optionalString(record.name);
    const installPolicy = this.optionalString(record.installPolicy);
    const authPolicy = this.optionalString(record.authPolicy);
    if (
      !id ||
      !name ||
      (installPolicy !== 'NOT_AVAILABLE' &&
        installPolicy !== 'AVAILABLE' &&
        installPolicy !== 'INSTALLED_BY_DEFAULT') ||
      (authPolicy !== 'ON_INSTALL' && authPolicy !== 'ON_USE')
    ) {
      return undefined;
    }

    return {
      id,
      name,
      remotePluginId: this.optionalString(record.remotePluginId) ?? null,
      version: this.optionalString(record.version) ?? null,
      source: this.parsePluginSource(record.source),
      installed: record.installed === true,
      enabled: record.enabled === true,
      installPolicy,
      authPolicy,
      ...(this.parsePluginInterface(this.asObject(record.interface))
        ? { interface: this.parsePluginInterface(this.asObject(record.interface)) }
        : {}),
    };
  }

  private parsePluginSource(value: unknown): ProviderPluginSource {
    const record = this.asObject(value);
    const type = this.optionalString(record?.type);
    if (type === 'local') {
      return { type: 'local', path: this.optionalString(record?.path) ?? '' };
    }
    if (type === 'git') {
      return {
        type: 'git',
        url: this.optionalString(record?.url) ?? '',
        path: this.optionalString(record?.path) ?? null,
        refName: this.optionalString(record?.refName) ?? null,
        sha: this.optionalString(record?.sha) ?? null,
      };
    }
    return { type: 'remote' };
  }

  private parsePluginInterface(value: Record<string, unknown> | undefined): ProviderPluginInterface | undefined {
    if (!value) return undefined;
    const stringArray = (key: string): string[] | undefined => {
      const items = (this.readArray(value, key) ?? []).flatMap((entry) => {
        const text = this.optionalString(entry);
        return text ? [text] : [];
      });
      return items.length > 0 ? items : undefined;
    };

    const pluginInterface: ProviderPluginInterface = {
      ...(this.optionalString(value.displayName) ? { displayName: this.optionalString(value.displayName) } : {}),
      ...(this.optionalString(value.shortDescription) ? { shortDescription: this.optionalString(value.shortDescription) } : {}),
      ...(this.optionalString(value.longDescription) ? { longDescription: this.optionalString(value.longDescription) } : {}),
      ...(this.optionalString(value.developerName) ? { developerName: this.optionalString(value.developerName) } : {}),
      ...(this.optionalString(value.category) ? { category: this.optionalString(value.category) } : {}),
      ...(stringArray('capabilities') ? { capabilities: stringArray('capabilities') } : {}),
      ...(this.optionalString(value.websiteUrl) ? { websiteUrl: this.optionalString(value.websiteUrl) } : {}),
      ...(this.optionalString(value.privacyPolicyUrl) ? { privacyPolicyUrl: this.optionalString(value.privacyPolicyUrl) } : {}),
      ...(this.optionalString(value.termsOfServiceUrl) ? { termsOfServiceUrl: this.optionalString(value.termsOfServiceUrl) } : {}),
      ...(stringArray('defaultPrompt') ? { defaultPrompt: stringArray('defaultPrompt') } : {}),
      ...(this.optionalString(value.brandColor) ? { brandColor: this.optionalString(value.brandColor) } : {}),
      ...(this.optionalString(value.composerIcon) ? { composerIcon: this.optionalString(value.composerIcon) } : {}),
      ...(this.optionalString(value.composerIconUrl) ? { composerIconUrl: this.optionalString(value.composerIconUrl) } : {}),
      ...(this.optionalString(value.logo) ? { logo: this.optionalString(value.logo) } : {}),
      ...(this.optionalString(value.logoUrl) ? { logoUrl: this.optionalString(value.logoUrl) } : {}),
      ...(stringArray('screenshots') ? { screenshots: stringArray('screenshots') } : {}),
      ...(stringArray('screenshotUrls') ? { screenshotUrls: stringArray('screenshotUrls') } : {}),
    };

    return Object.keys(pluginInterface).length > 0 ? pluginInterface : undefined;
  }

  private parsePluginReadResponse(response: unknown): ProviderPluginDetail {
    const record = this.asObject(response);
    const result = this.asObject(record?.result) ?? record;
    const pluginRecord = this.asObject(result?.plugin) ?? result;
    if (!pluginRecord) {
      throw new Error('plugin/read response did not include a plugin payload.');
    }

    const marketplaceName = this.optionalString(pluginRecord.marketplaceName);
    const marketplacePath = this.optionalString(pluginRecord.marketplacePath) ?? null;
    const summary = this.parsePluginSummary(pluginRecord.summary);
    if (!marketplaceName || !summary) {
      throw new Error('plugin/read response did not include a valid plugin summary.');
    }

    return {
      marketplaceName,
      marketplacePath,
      summary,
      ...(this.optionalString(pluginRecord.description)
        ? { description: this.optionalString(pluginRecord.description) }
        : {}),
      skills: (this.readArray(pluginRecord, 'skills') ?? []).flatMap((skill) => {
        const parsed = this.parseSkillDescriptor(skill);
        return parsed ? [parsed] : [];
      }),
      apps: (this.readArray(pluginRecord, 'apps') ?? []).flatMap((app) => {
        const parsed = this.parsePluginAppSummary(app);
        return parsed ? [parsed] : [];
      }),
      mcpServers: (this.readArray(pluginRecord, 'mcpServers') ?? []).flatMap((server) => {
        const name = this.optionalString(server);
        return name ? [name] : [];
      }),
    };
  }

  private parsePluginAppSummary(value: unknown): ProviderPluginAppSummary | undefined {
    const record = this.asObject(value);
    if (!record) return undefined;
    const id = this.optionalString(record.id);
    const name = this.optionalString(record.name);
    if (!id || !name) return undefined;
    return {
      id,
      name,
      ...(this.optionalString(record.description)
        ? { description: this.optionalString(record.description) }
        : {}),
      ...(this.optionalString(record.installUrl)
        ? { installUrl: this.optionalString(record.installUrl) }
        : {}),
      needsAuth: record.needsAuth === true,
    };
  }

  private extractTextContent(params: Record<string, unknown>): string | null {
    if (typeof params.text === 'string') return params.text;
    const content = params.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content
        .filter((c): c is { type?: string; text?: string } =>
          typeof c === 'object' && c !== null && 'text' in c
        )
        .map((c) => c.text)
        .filter((t): t is string => typeof t === 'string')
        .join('');
    }
    return null;
  }

  private normalizeItemType(
    item: Record<string, unknown>
  ):
    | 'agentMessage'
    | 'toolCall'
    | 'toolResult'
    | 'plan'
    | 'contextCompaction'
    | 'imageGeneration'
    | null {
    const raw =
      this.readString(item, 'type') ||
      this.readString(item, 'itemType') ||
      this.readString(item, 'kind') ||
      '';
    const normalized = raw.replace(/[_\-\s]/g, '').toLowerCase();

    if (
      normalized === 'agentmessage' ||
      normalized === 'assistantmessage' ||
      normalized === 'message'
    ) {
      return 'agentMessage';
    }

    if (normalized === 'plan') {
      return 'plan';
    }

    if (normalized === 'contextcompaction' || normalized === 'compaction') {
      return 'contextCompaction';
    }

    if (normalized === 'imagegeneration') {
      return 'imageGeneration';
    }

    if (
      normalized === 'toolcall' ||
      normalized === 'tooluse' ||
      normalized === 'functioncall' ||
      normalized === 'commandexecution' ||
      normalized === 'fileread' ||
      normalized === 'filechange' ||
      normalized === 'filewrite' ||
      normalized === 'fileedit'
    ) {
      return 'toolCall';
    }

    if (
      normalized === 'toolresult' ||
      normalized === 'tooloutput' ||
      normalized === 'functioncalloutput' ||
      normalized === 'commandresult'
    ) {
      return 'toolResult';
    }

    if (
      this.readObject(item, 'toolCall') ||
      this.readObject(item, 'tool_call') ||
      this.readObject(item, 'functionCall') ||
      this.readObject(item, 'function')
    ) {
      return 'toolCall';
    }

    if (
      this.readString(item, 'name') ||
      this.readString(item, 'toolName') ||
      this.readObject(item, 'input') ||
      this.readObject(item, 'params') ||
      this.readObject(item, 'arguments')
    ) {
      return 'toolCall';
    }

    if (
      this.readString(item, 'toolUseId') ||
      this.readString(item, 'toolCallId') ||
      this.readString(item, 'callId')
    ) {
      return 'toolResult';
    }

    return null;
  }
}

interface CodexAuthTokens {
  accessToken: string;
  accountId: string;
  planType: string | null;
}

/**
 * Read the ChatGPT token set from codex's auth.json. Shape (codex-rs):
 * `{ tokens: { access_token, refresh_token, id_token, account_id? } }`.
 * `account_id` is missing from older files — the id_token's
 * `https://api.openai.com/auth` claim block carries it, along with the plan
 * type. Returns null when no usable ChatGPT credentials exist (e.g. API-key
 * auth, logged out).
 */
async function readCodexAuthTokens(codexHome: string): Promise<CodexAuthTokens | null> {
  const raw = await fsPromises.readFile(join(codexHome, 'auth.json'), 'utf8');
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object') return null;
  const tokens = (parsed as Record<string, unknown>).tokens;
  if (!tokens || typeof tokens !== 'object') return null;
  const record = tokens as Record<string, unknown>;

  const accessToken = typeof record.access_token === 'string' ? record.access_token : '';
  const claims = decodeIdTokenAuthClaims(record.id_token);
  const accountId =
    (typeof record.account_id === 'string' && record.account_id) ||
    (typeof claims?.chatgpt_account_id === 'string' && claims.chatgpt_account_id) ||
    '';
  const planType = typeof claims?.chatgpt_plan_type === 'string' ? claims.chatgpt_plan_type : null;

  if (!accessToken || !accountId) return null;
  return { accessToken, accountId, planType };
}

function decodeIdTokenAuthClaims(idToken: unknown): Record<string, unknown> | null {
  if (typeof idToken !== 'string') return null;
  const payload = idToken.split('.')[1];
  if (!payload) return null;
  try {
    const decoded: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!decoded || typeof decoded !== 'object') return null;
    const claims = (decoded as Record<string, unknown>)['https://api.openai.com/auth'];
    return claims && typeof claims === 'object' ? (claims as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Aegis thread ids are session ids; workflow read-only roles get the read-only sandbox (plan §6.2). */
function isWorkflowReadOnly(threadId: string | undefined): boolean {
  return threadId ? getWorkflowSessionPolicy(threadId)?.readOnly === true : false;
}

function extractSpawnDefinedMcpServers(args: string[]): Set<string> {
  const names = new Set<string>();
  for (const arg of args) {
    const match = /^mcp_servers\.("?)([^".=]+)\1(?:\.(?:command|url)=|=\{)/.exec(arg);
    if (match) names.add(match[2]);
  }
  return names;
}
