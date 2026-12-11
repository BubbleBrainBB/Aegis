import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { existsSync, mkdirSync, statSync } from 'fs';
import { homedir, tmpdir } from 'os';
import path from 'path';
import type {
  AntigravityModelConfig,
  AntigravityRuntimeStatus,
  AntigravityThoughtLevels,
} from '../../shared/types';
import { antigravityHelpListsSkipPermissions } from '../../shared/antigravity-modes';
import { AcpJsonRpcClient, AcpJsonRpcError } from './provider/acp-json-rpc-client';
import { parseDevinAcpModelOptions, parseDevinThoughtLevels } from './devin-cli';

/**
 * Google Antigravity CLI (`agy`). Aegis only ever launches the unmodified
 * binary through its supported interfaces (`agy acp` over stdio for sessions
 * and read-only `agy --print /usage` / `/credits` for account quota):
 * - Sign-in is agy's own flow (`agy acp --login`); the credentials stay in
 *   agy's storage. Nothing here reads, copies or stores them, and the
 *   environment is passed through untouched.
 * - Whether agy is signed in, its models, thinking levels and modes are all
 *   read from an ACP session agy opens for us, never from agy's files.
 * - Whether Full Access can be offered is read from `agy acp --help`: it is
 *   agy's own launch option, and an agy that does not list it is never
 *   started with it.
 */

const IS_WINDOWS = process.platform === 'win32';

// Where Google's installer puts the launcher.
export const ANTIGRAVITY_DEFAULT_BINARY_PATH = IS_WINDOWS
  ? path.join(process.env.LOCALAPPDATA?.trim() || path.join(homedir(), 'AppData', 'Local'), 'agy', 'bin', 'agy.exe')
  : path.join(homedir(), '.local', 'bin', 'agy');
export const ANTIGRAVITY_INSTALL_COMMAND = IS_WINDOWS
  ? 'irm https://antigravity.google/cli/install.ps1 | iex'
  : 'curl -fsSL https://antigravity.google/cli/install.sh | bash';
export const ANTIGRAVITY_DOCS_URL = 'https://antigravity.google/docs/cli';

const EXEC_TIMEOUT_MS = 5000;

// ── Executable ─────────────────────────────────────────────────────────────

/**
 * The user's executable override (Settings → Agents → Antigravity). The host
 * supplies it, so this module stays free of Electron and runs under tests.
 */
let readCliPathOverride: () => string = () => '';

export function setAntigravityCliPathSource(read: () => string): void {
  readCliPathOverride = read;
  invalidateAntigravityCaches();
}

function cliPathOverride(): string {
  try {
    return (process.env.ANTIGRAVITY_CLI_PATH?.trim() || readCliPathOverride() || '').trim();
  } catch {
    return '';
  }
}

function isFile(filePath: string | undefined | null): filePath is string {
  if (!filePath?.trim()) return false;
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

/** Why an executable override cannot be used; null when it can (or is unset). */
export function describeAntigravityCliPathProblem(candidate: string): string | null {
  const value = candidate.trim();
  if (!value) return null;
  if (!path.isAbsolute(value)) return 'Enter the full path of the agy executable.';
  if (!existsSync(value)) return 'No file exists at this path.';
  if (!isFile(value)) return 'This path is not a file.';
  return null;
}

function execFileText(command: string, args: string[], timeout = EXEC_TIMEOUT_MS): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { timeout, env: buildAntigravityEnv(command), maxBuffer: 8 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (error) {
          reject(Object.assign(error, { output: `${stdout || ''}${stderr || ''}` }));
          return;
        }
        resolve(`${stdout || ''}${stderr || ''}`.trim());
      }
    );
  });
}

async function resolveOnPath(command: string): Promise<string | null> {
  try {
    const output = await execFileText(IS_WINDOWS ? 'where' : 'which', [command], 2500);
    return output.split(/\r?\n/).map((line) => line.trim()).find(Boolean) || null;
  } catch {
    return null;
  }
}

/**
 * The override when one is set (a broken override is reported, not silently
 * replaced by another agy), else Google's install location, else PATH.
 */
export async function resolveAntigravityBinary(): Promise<string | null> {
  const override = cliPathOverride();
  if (override) {
    return describeAntigravityCliPathProblem(override) ? null : override;
  }
  if (isFile(ANTIGRAVITY_DEFAULT_BINARY_PATH)) {
    return ANTIGRAVITY_DEFAULT_BINARY_PATH;
  }
  return resolveOnPath('agy');
}

/**
 * `agy acp --help` of one executable, read once for as long as the file stays
 * the same (agy updates itself in place). A read that produced nothing is not
 * kept, so it is tried again.
 */
let acpHelpCache: { key: string; help: Promise<string> } | null = null;

function readAcpHelp(cliPath: string): Promise<string> {
  let key = cliPath;
  try {
    const stat = statSync(cliPath);
    key = `${cliPath}:${stat.mtimeMs}:${stat.size}`;
  } catch {
    // Unreadable: the run below says so.
  }
  if (acpHelpCache?.key === key) return acpHelpCache.help;
  const help = execFileText(cliPath, ['acp', '--help'])
    .catch((error) => String((error as { output?: unknown }).output || ''))
    .then((output) => {
      if (!output && acpHelpCache?.help === help) acpHelpCache = null;
      return output;
    });
  acpHelpCache = { key, help };
  return help;
}

/**
 * Whether this agy can be started with its skip-permissions option, which is
 * what Full Access means for Antigravity. False when agy is missing.
 */
export async function antigravitySupportsFullAccess(): Promise<boolean> {
  const cliPath = await resolveAntigravityBinary();
  if (!cliPath) return false;
  return antigravityHelpListsSkipPermissions(await readAcpHelp(cliPath));
}

/** The user's environment as is, with the executable's own folder on PATH. */
export function buildAntigravityEnv(binaryPath?: string | null): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  const binDir = binaryPath && path.isAbsolute(binaryPath) ? path.dirname(binaryPath) : path.dirname(ANTIGRAVITY_DEFAULT_BINARY_PATH);
  const parts = (env.PATH || '').split(path.delimiter).filter(Boolean);
  env.PATH = [...parts.filter((part) => part !== binDir), binDir].join(path.delimiter);
  return env;
}

function quoteForShell(value: string): string {
  return /^[A-Za-z0-9_./:@%+=-]+$/.test(value) ? value : `"${value.replace(/(["\\$`])/g, '\\$1')}"`;
}

/** agy's own terminal sign-in: it opens the browser and keeps the credentials itself. */
export function buildAntigravityLoginCommand(binaryPath: string | null): string {
  return `${binaryPath ? quoteForShell(binaryPath) : 'agy'} acp --login`;
}

// ── Sign-in state (as ACP reports it) ──────────────────────────────────────

type AuthState = AntigravityRuntimeStatus['authState'];

/**
 * What the last ACP session open said about sign-in. `unverified`: agy asked
 * for sign-in, which Aegis cannot take for a sign-out (see
 * noteAntigravityAuthRequired); the state is then `unknown`.
 */
let lastAuth: { state: AuthState; detail: string | null; unverified?: boolean } = { state: 'unknown', detail: null };

/** How long Aegis waits before it asks a new agy process about a sign-in the last one denied. */
const AUTH_RECHECK_DELAY_MS = 3_000;
/** While the sign-in is unverified, how long before a status read asks agy again. */
const AUTH_ASK_AGAIN_MS = 30_000;
let authRecheckDelayMs = AUTH_RECHECK_DELAY_MS;
let authAskAgainMs = AUTH_ASK_AGAIN_MS;

/** The wait before the one repeat of a session open that agy answered with auth_required. */
export function antigravityAuthRecheckDelayMs(): number {
  return authRecheckDelayMs;
}

/** The waits are settings so tests need not sit them out; what is left out goes back to its default. */
export function setAntigravityAuthRecheckTimes(times: { repeatAfterMs?: number; askAgainAfterMs?: number } = {}): void {
  authRecheckDelayMs = Math.max(0, times.repeatAfterMs ?? AUTH_RECHECK_DELAY_MS);
  authAskAgainMs = Math.max(0, times.askAgainAfterMs ?? AUTH_ASK_AGAIN_MS);
}

/** ACP's auth_required error (-32000), or an error that names a missing sign-in. */
export function isAntigravityAuthError(error: unknown): boolean {
  if (error instanceof AcpJsonRpcError) {
    if (error.code === -32000) return true;
    return /auth(entication)?[ _-]?required|not (logged|signed) in|log ?in required|sign ?in required|unauthenticated/i.test(
      `${error.rpcMessage} ${typeof error.data === 'string' ? error.data : JSON.stringify(error.data ?? '')}`
    );
  }
  return false;
}

/**
 * Called by whoever opens an ACP session, with `ready` when it opened.
 * `login_required` blocks the agent and shows the sign-in steps; nothing sets
 * it from an auth_required answer (see noteAntigravityAuthRequired). It is
 * there for an answer of agy's that can only mean a sign-out, should one be
 * found.
 */
export function noteAntigravityAuthState(state: 'ready' | 'login_required', detail: string | null = null): void {
  const changed = lastAuth.state !== state || Boolean(lastAuth.unverified);
  lastAuth = { state, detail };
  if (changed) {
    statusCache = null;
    // A sign-in or sign-out changes which models the account offers.
    if (state === 'login_required') catalogCache = null;
  }
}

/**
 * agy answered a session open or a prompt with auth_required. That is not
 * proof of a sign-out: agy answers the same way when it could not reach
 * Google to renew a sign-in that is still good. On agy 1.5.29, within minutes
 * of the token's expiry and with the proxy dropping connections, its log said
 * "token validation failed due to network error (token may still be valid)"
 * and then "session requests fail with auth_required", and a terminal agy was
 * signed in minutes later. How often agy says it does not settle it either
 * (an outage lasts as long as it lasts), nor does it that no session has
 * opened yet in this run (the app may have started during one). What agy
 * answers when no one is signed in could not be read without signing out, so
 * no difference between the two is known.
 *
 * So the sign-in is left unverified: the agent stays usable, what is known of
 * the account is kept, the person is told both things it can be and what to
 * do in each, and a later read asks agy again.
 */
export function noteAntigravityAuthRequired(detail: string | null): void {
  // A sign-out already established stays one until a session opens.
  if (lastAuth.state === 'login_required') return;
  lastAuth = { state: 'unknown', detail, unverified: true };
  statusCache = null;
}

/** A session open or turn that agy answered with auth_required, in words: what it can mean and what to do. */
export function formatAntigravityAuthProblem(loginCommand: string): string {
  return `Antigravity could not verify its sign-in just now. agy asks for sign-in both when no one is signed in and when it cannot reach Google to renew a sign-in, and Aegis cannot tell which. Send the message again in a moment; if agy asks for sign-in in a terminal too, run: ${loginCommand}`;
}

// ── Runtime status ─────────────────────────────────────────────────────────

const STATUS_CACHE_TTL_MS = 10_000;
/** How long an ordinary status read waits for the sign-in check before answering "unknown". */
const STATUS_PROBE_WAIT_MS = 1_200;
let statusCache: { status: AntigravityRuntimeStatus; fetchedAt: number; override: string } | null = null;
let statusInflight: Promise<AntigravityRuntimeStatus> | null = null;

export function invalidateAntigravityCaches(): void {
  // A read still under way answers for what was asked before: it is neither
  // waited for nor believed from here on.
  catalogEpoch += 1;
  catalogInflight = null;
  statusCache = null;
  catalogCache = null;
  catalogFailure = null;
  acpHelpCache = null;
  thoughtLevelsCache.clear();
  lastAuth = { state: 'unknown', detail: null };
  probeSession.reset();
}

/**
 * Shared and briefly cached: the picker, settings and every turn gate ask at
 * once. `refresh` re-reads everything, which is what Settings' re-detect and
 * a finished sign-in need.
 */
export async function getAntigravityRuntimeStatus(refresh = false): Promise<AntigravityRuntimeStatus> {
  if (refresh) invalidateAntigravityCaches();
  const override = cliPathOverride();
  // An unverified sign-in is not answered from memory past the time agy is asked again.
  const keptMs = lastAuth.unverified ? Math.min(STATUS_CACHE_TTL_MS, authAskAgainMs) : STATUS_CACHE_TTL_MS;
  if (statusCache && statusCache.override === override && Date.now() - statusCache.fetchedAt < keptMs) {
    return statusCache.status;
  }
  if (statusInflight) {
    return statusInflight;
  }
  statusInflight = computeAntigravityRuntimeStatus(override, refresh)
    .then((status) => {
      // A sign-in check still running will replace an "unknown" answer.
      if (status.authState !== 'unknown' || !catalogInflight) statusCache = { status, fetchedAt: Date.now(), override };
      return status;
    })
    .finally(() => {
      statusInflight = null;
    });
  return statusInflight;
}

async function computeAntigravityRuntimeStatus(override: string, definitive: boolean): Promise<AntigravityRuntimeStatus> {
  const checkedAt = Date.now();
  const base = {
    cliPathOverride: override || null,
    installCommand: ANTIGRAVITY_INSTALL_COMMAND,
    docsUrl: ANTIGRAVITY_DOCS_URL,
    checkedAt,
  };
  const overrideProblem = describeAntigravityCliPathProblem(override);
  const cliPath = overrideProblem ? null : await resolveAntigravityBinary();
  if (!cliPath) {
    return {
      ...base,
      ready: false,
      cliAvailable: false,
      cliPath: null,
      cliVersion: null,
      acpAvailable: false,
      authState: 'unknown',
      loginCommand: buildAntigravityLoginCommand(null),
      summary: overrideProblem ? 'The Antigravity executable path is not usable.' : 'Antigravity CLI (agy) was not found.',
      detail: overrideProblem
        ? `${overrideProblem} Fix the path or clear it to detect agy automatically.`
        : `Install it with \`${ANTIGRAVITY_INSTALL_COMMAND}\`, or set the path of the agy executable.`,
    };
  }

  const [cliVersion, acpAvailable] = await Promise.all([
    execFileText(cliPath, ['--version'])
      .then((output) => output.match(/\d+\.\d+\.\d+/)?.[0] || output.split(/\r?\n/)[0] || null)
      .catch(() => null),
    readAcpHelp(cliPath).then((help) => /Agent Client Protocol|\bACP\b/.test(help)),
  ]);
  const loginCommand = buildAntigravityLoginCommand(cliPath);
  if (!acpAvailable) {
    return {
      ...base,
      ready: false,
      cliAvailable: true,
      cliPath,
      cliVersion,
      acpAvailable: false,
      authState: 'error',
      loginCommand,
      summary: 'Antigravity CLI is installed but `agy acp` is unavailable.',
      detail: 'Update the Antigravity CLI (`agy update`) to a version that ships the acp command.',
    };
  }

  // Opening an ACP session is the sign-in check: agy answers with its catalog
  // or with an authentication error. Booting agy takes seconds, and this
  // status is part of the report on every agent, so only a caller that asked
  // for a fresh answer (Settings) waits it out; the others get what is known
  // so far and the definitive answer on a later read.
  // An unverified sign-in is asked about again on a later read, without
  // waiting out the catalog that was kept through it.
  const probe = getAntigravityModelConfig(lastAuth.unverified ? { maxAgeMs: authAskAgainMs } : {}).catch(() => null);
  if (definitive) {
    await probe;
  } else if (lastAuth.state === 'unknown') {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      probe,
      new Promise((resolve) => {
        timer = setTimeout(resolve, STATUS_PROBE_WAIT_MS);
      }),
    ]);
    clearTimeout(timer);
  }
  const authState: AuthState = lastAuth.state;
  // Only a definitive sign-out blocks the provider; an inconclusive probe
  // leaves it usable and lets the real failure surface at turn time.
  const ready = authState !== 'login_required';
  // agy asked for sign-in and that could not be told from a failed renewal.
  const unverified = authState === 'unknown' && Boolean(lastAuth.unverified);
  return {
    ...base,
    ready,
    cliAvailable: true,
    cliPath,
    cliVersion,
    acpAvailable: true,
    authState,
    loginCommand,
    summary: !ready ? 'Antigravity needs sign-in.' : unverified ? 'Antigravity sign-in could not be verified.' : 'Antigravity ACP is ready.',
    detail: ready
      ? authState === 'ready'
        ? 'Aegis can start Antigravity sessions through `agy acp`.'
        : catalogInflight
          ? 'Checking that agy is signed in.'
          : unverified
            ? `agy asked for sign-in. It answers the same way when no one is signed in and when it cannot reach Google to renew a sign-in, and Aegis cannot tell which. If agy works in your terminal, check again once the network is back; if it asks for sign-in there too, run \`${loginCommand}\`.`
            : `Aegis could not confirm the sign-in${lastAuth.detail ? ` (${lastAuth.detail})` : ''}. If a session fails, run ${loginCommand}.`
      : `Run ${loginCommand} in a terminal to sign in with Google. agy keeps the credentials; Aegis never sees them.`,
  };
}

export function formatAntigravityRuntimeBlockingMessage(status: AntigravityRuntimeStatus): string {
  if (status.authState === 'login_required') {
    return `Antigravity sign-in required. Run: ${status.loginCommand || 'agy acp --login'}`;
  }
  if (!status.cliAvailable) {
    return status.cliPathOverride
      ? `Antigravity CLI was not found at ${status.cliPathOverride}. Fix the path in Settings → Agents → Antigravity.`
      : `Antigravity CLI (agy) is not installed or was not found. Install it with: ${ANTIGRAVITY_INSTALL_COMMAND}`;
  }
  if (!status.acpAvailable) {
    return 'Antigravity ACP is not available from the detected agy executable. Run `agy update`.';
  }
  return status.detail || 'Antigravity ACP is not ready.';
}

// ── Catalog (models, thinking levels, modes) over ACP ──────────────────────

const CATALOG_CACHE_TTL_MS = 10 * 60 * 1000;
/** A failed read is remembered this long so status checks do not respawn agy each time. */
const CATALOG_FAILURE_TTL_MS = 15_000;
/**
 * agy answered but listed no model: it could not reach Google. Such an answer
 * is not what the account offers, so it is kept only briefly.
 */
const CATALOG_OFFLINE_TTL_MS = 60_000;
const PROBE_OPERATION_TIMEOUT_MS = 30_000;
const PROBE_IDLE_MS = 45_000;
const PROBE_CLOSE_MS = 2_000;

const EMPTY_CATALOG: AntigravityModelConfig = {
  defaultModel: null,
  options: [],
  availableModels: [],
  modes: [],
  defaultMode: null,
  authMethods: [],
  imagePrompts: false,
  agentVersion: null,
  fullAccess: false,
};

let catalogCache: { config: AntigravityModelConfig; fetchedAt: number; due?: boolean } | null = null;
let catalogFailure: { at: number; config: AntigravityModelConfig; ttlMs: number } | null = null;
let catalogInflight: Promise<AntigravityModelConfig> | null = null;
/** Counts invalidations: a catalog read notes what it found only if none came while it ran. */
let catalogEpoch = 0;
const thoughtLevelsCache = new Map<string, Pick<AntigravityThoughtLevels, 'levels' | 'defaultLevel'> & { fetchedAt: number }>();

function getRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function getString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Session modes of an ACP `session/new` result (`modes.availableModes`). */
export function parseAntigravityModes(modes: unknown): Pick<AntigravityModelConfig, 'modes' | 'defaultMode'> {
  const record = getRecord(modes);
  const parsed: AntigravityModelConfig['modes'] = [];
  for (const entry of Array.isArray(record?.availableModes) ? record.availableModes : []) {
    const mode = getRecord(entry);
    const id = getString(mode?.id);
    if (!id || parsed.some((existing) => existing.id === id)) continue;
    const description = getString(mode?.description);
    parsed.push({ id, label: getString(mode?.name) || id, ...(description ? { description } : {}) });
  }
  const current = getString(record?.currentModeId);
  return { modes: parsed, defaultMode: parsed.some((mode) => mode.id === current) ? current : null };
}

/** Sign-in methods of an ACP `initialize` result (`authMethods`). */
export function parseAntigravityAuthMethods(authMethods: unknown): AntigravityModelConfig['authMethods'] {
  const parsed: AntigravityModelConfig['authMethods'] = [];
  for (const entry of Array.isArray(authMethods) ? authMethods : []) {
    const method = getRecord(entry);
    const id = getString(method?.id);
    if (!id || parsed.some((existing) => existing.id === id)) continue;
    const description = getString(method?.description);
    parsed.push({ id, label: getString(method?.name) || id, ...(description ? { description } : {}) });
  }
  return parsed;
}

interface ProbeHandle {
  rpc: AcpJsonRpcClient;
  sessionId: string;
  initialized: Record<string, unknown> | null;
  session: Record<string, unknown> | null;
}

/**
 * A throwaway ACP session in an empty folder, used only to read what agy
 * offers this account: models, thinking levels per model (one
 * set_config_option round trip each) and modes. It is never prompted, and
 * agy keeps no record of a session that was never prompted. Kept briefly for
 * follow-up reads, then closed.
 */
export class AntigravityProbeSession {
  private handle: Promise<ProbeHandle> | null = null;
  private proc: ChildProcessWithoutNullStreams | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  /** The timeout is a parameter so tests can hit it without waiting 30s. */
  constructor(private readonly operationTimeoutMs = PROBE_OPERATION_TIMEOUT_MS) {}

  /**
   * `fresh` starts agy again first. What an agy process offers is settled
   * when it starts: one that came up without reaching Google goes on leaving
   * out what it could not verify (Auto mode) after the network is back.
   */
  run<T>(operation: (probe: ProbeHandle) => Promise<T>, options: { fresh?: boolean } = {}): Promise<T> {
    const next = this.queue.then(async () => {
      if (this.idleTimer) clearTimeout(this.idleTimer);
      if (options.fresh) this.close();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          (async () => operation(await this.open()))(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('Antigravity ACP probe timed out.')), this.operationTimeoutMs);
          }),
        ]);
      } catch (error) {
        this.close();
        throw error;
      } finally {
        clearTimeout(timer);
        if (this.proc) {
          this.idleTimer = setTimeout(() => this.close(), PROBE_IDLE_MS);
          this.idleTimer.unref?.();
        }
      }
    });
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Drop the session now (the executable or the account changed). */
  reset(): void {
    this.close();
  }

  private open(): Promise<ProbeHandle> {
    this.handle ??= (async () => {
      const binary = await resolveAntigravityBinary();
      if (!binary) throw new Error('Antigravity CLI (agy) was not found.');
      const cwd = path.join(tmpdir(), 'aegis-antigravity-probe');
      mkdirSync(cwd, { recursive: true });
      const proc = spawn(binary, ['acp'], { cwd, env: buildAntigravityEnv(binary), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      this.proc = proc;
      proc.stderr.resume();
      proc.stdin.on('error', () => undefined);
      proc.once('exit', () => {
        if (this.proc === proc) {
          this.proc = null;
          this.handle = null;
        }
      });
      const rpc = new AcpJsonRpcClient(
        proc,
        () => {},
        (request) => rpc.respond(request.id, undefined, { code: -32601, message: 'Aegis capability probe does not service requests.' }),
        () => {}
      );
      const initialized = getRecord(
        await rpc.request('initialize', {
          protocolVersion: 1,
          clientInfo: ANTIGRAVITY_ACP_CLIENT_INFO,
          clientCapabilities: {},
        })
      );
      const session = getRecord(await rpc.request('session/new', { cwd, mcpServers: [] }));
      const sessionId = getString(session?.sessionId);
      if (!sessionId) throw new Error('Antigravity ACP did not return a sessionId.');
      return { rpc, sessionId, initialized, session };
    })();
    return this.handle;
  }

  private close(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    const proc = this.proc;
    const handle = this.handle;
    this.proc = null;
    this.handle = null;
    if (!proc) return;
    // A probe stuck in initialize or session/new never settles its handle, so
    // shutdown must not wait on it: close the session if one is up, let agy
    // exit on end of input, and kill it once the bound passes.
    void Promise.race([
      (handle ?? Promise.reject(new Error('no probe'))).then(({ rpc, sessionId }) => rpc.request('session/close', { sessionId })),
      new Promise((resolve) => setTimeout(resolve, PROBE_CLOSE_MS / 2)),
    ])
      .catch(() => undefined)
      .finally(() => {
        if (proc.exitCode !== null || proc.signalCode !== null) return;
        try {
          proc.stdin.end();
        } catch {
          // already closed
        }
        const killTimer = setTimeout(() => {
          if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGTERM');
        }, PROBE_CLOSE_MS / 2);
        killTimer.unref?.();
        proc.once('exit', () => clearTimeout(killTimer));
      });
  }
}

/** How Aegis introduces itself to agy. It never claims to be another client. */
export const ANTIGRAVITY_ACP_CLIENT_INFO = { name: 'aegis', title: 'Aegis', version: '1' } as const;

const probeSession = new AntigravityProbeSession();

/** One catalog read, always from a new agy: it replaces an answer that is absent or too old. */
async function readAntigravityCatalog(fullAccess: boolean): Promise<AntigravityModelConfig> {
  return probeSession.run(async ({ initialized, session }) => {
    const models = parseDevinAcpModelOptions(session?.configOptions);
    if (models.defaultModel) {
      thoughtLevelsCache.set(models.defaultModel, { ...parseDevinThoughtLevels(session?.configOptions), fetchedAt: Date.now() });
    }
    const capabilities = getRecord(initialized?.agentCapabilities);
    return {
      ...models,
      options: models.availableModels.map((model) => model.id),
      ...parseAntigravityModes(session?.modes),
      authMethods: parseAntigravityAuthMethods(initialized?.authMethods),
      imagePrompts: getRecord(capabilities?.promptCapabilities)?.image === true,
      agentVersion: getString(getRecord(initialized?.agentInfo)?.version) || null,
      fullAccess,
    };
  }, { fresh: true });
}

async function fetchAntigravityModelConfig(epoch: number): Promise<AntigravityModelConfig> {
  // What agy said when it asked for sign-in on the first read of this fetch.
  let askedForSignIn: string | null = null;
  for (;;) {
    try {
      const config = await readAntigravityCatalog(await antigravitySupportsFullAccess());
      if (epoch === catalogEpoch) noteAntigravityAuthState('ready');
      return config;
    } catch (error) {
      // Everything was invalidated meanwhile: this read's answer is not noted.
      if (epoch !== catalogEpoch) return EMPTY_CATALOG;
      const message = error instanceof Error ? error.message : String(error);
      if (isAntigravityAuthError(error)) {
        if (askedForSignIn === null) {
          // One more read, from a new agy process, after a wait: a renewal
          // that failed for a moment is over by then. Never more than one.
          askedForSignIn = message;
          await new Promise((resolve) => setTimeout(resolve, authRecheckDelayMs));
          if (epoch !== catalogEpoch) return EMPTY_CATALOG;
          continue;
        }
        noteAntigravityAuthRequired(message);
      } else if (askedForSignIn !== null) {
        // The repeat failed some other way: nothing more was learned about the sign-in.
        noteAntigravityAuthRequired(askedForSignIn);
      } else {
        lastAuth = { state: lastAuth.state === 'login_required' ? 'login_required' : 'unknown', detail: message };
      }
      console.warn('[Antigravity] failed to read the ACP catalog:', message);
      return EMPTY_CATALOG;
    }
  }
}

export interface AntigravityCatalogRequest {
  /**
   * Take an answer no older than this; 0 asks agy again now. Without it the
   * cache's own lifetime decides.
   */
  maxAgeMs?: number;
}

/**
 * What agy offers this account, as an ACP session reports it. Per-account and
 * slow-changing, but reading it boots agy: cached, and an empty (failed) read
 * is only remembered for a few seconds.
 *
 * The answer also depends on whether that agy process reached Google when it
 * started: offline it lists no models, and on a poor connection it can list
 * its models and still leave out Auto mode. So an answer without models
 * never becomes or replaces the catalog, and a caller that has reason to
 * doubt the list (`maxAgeMs`) gets a new read from a new agy process.
 */
export async function getAntigravityModelConfig(request: AntigravityCatalogRequest = {}): Promise<AntigravityModelConfig> {
  const maxAgeMs = typeof request.maxAgeMs === 'number' && request.maxAgeMs >= 0 ? request.maxAgeMs : Number.POSITIVE_INFINITY;
  const now = Date.now();
  if (catalogCache && !catalogCache.due && now - catalogCache.fetchedAt < Math.min(CATALOG_CACHE_TTL_MS, maxAgeMs)) {
    return catalogCache.config;
  }
  if (catalogFailure && now - catalogFailure.at < Math.min(catalogFailure.ttlMs, maxAgeMs)) {
    return catalogFailure.config;
  }
  if (catalogInflight) {
    return catalogInflight;
  }
  const epoch = catalogEpoch;
  const read = fetchAntigravityModelConfig(epoch)
    .then((config) => {
      if (epoch !== catalogEpoch) return config;
      if (config.availableModels.length > 0) {
        catalogCache = { config, fetchedAt: Date.now() };
        catalogFailure = null;
      } else {
        // The last full answer stays what it was, for as long as it lasts: an
        // ordinary read still gets it, and so does a reader that only needs
        // to know what agy offers when it is reachable.
        catalogFailure = {
          at: Date.now(),
          config,
          // An unverified sign-in took two agy starts to arrive at: not again at once.
          ttlMs: config.modes.length > 0 ? CATALOG_OFFLINE_TTL_MS : lastAuth.unverified ? authAskAgainMs : CATALOG_FAILURE_TTL_MS,
        };
      }
      return config;
    })
    .finally(() => {
      if (catalogInflight === read) catalogInflight = null;
    });
  catalogInflight = read;
  return read;
}

/** Whether the last full catalog read listed this session mode. */
export function antigravityCatalogOffersMode(modeId: string): boolean {
  return Boolean(catalogCache?.config.modes.some((mode) => mode.id === modeId));
}

/**
 * A session reports the modes its own agy process offers. When they are not
 * the catalog's, one of the two processes started without reaching Google:
 * the catalog is read again on its next use rather than believed for the
 * rest of its lifetime.
 */
export function noteAntigravitySessionModes(modeIds: Iterable<string>): void {
  if (!catalogCache || catalogCache.due) return;
  const session = new Set(modeIds);
  if (session.size === 0) return;
  const catalog = catalogCache.config.modes.map((mode) => mode.id);
  if (catalog.length !== session.size || catalog.some((id) => !session.has(id))) {
    catalogCache.due = true;
  }
}

/**
 * Thinking levels for one model (null/'' = the account default model). An
 * empty list means the model has no thinking control, unless `failed` is set.
 */
export async function getAntigravityThoughtLevels(model: string | null | undefined): Promise<AntigravityThoughtLevels> {
  const config = await getAntigravityModelConfig();
  const resolved = model?.trim() || config.defaultModel;
  if (!resolved) return { model: null, levels: [], defaultLevel: null, ...(config.availableModels.length === 0 ? { failed: true } : {}) };
  const cached = thoughtLevelsCache.get(resolved);
  if (cached && Date.now() - cached.fetchedAt < CATALOG_CACHE_TTL_MS) {
    return { model: resolved, levels: cached.levels, defaultLevel: cached.defaultLevel };
  }
  if (!config.availableModels.some((entry) => entry.id === resolved)) {
    // Not a model this account is offered: nothing to ask agy about.
    return { model: resolved, levels: [], defaultLevel: null, failed: true };
  }
  try {
    const parsed = await probeSession.run(async ({ rpc, sessionId }) =>
      parseDevinThoughtLevels(
        getRecord(await rpc.request('session/set_config_option', { sessionId, configId: 'model', value: resolved }))
          ?.configOptions
      )
    );
    thoughtLevelsCache.set(resolved, { ...parsed, fetchedAt: Date.now() });
    return { model: resolved, ...parsed };
  } catch (error) {
    console.warn('[Antigravity] failed to read thinking levels:', error instanceof Error ? error.message : error);
    // Not "no thinking control": callers must not cache a failed read.
    return { model: resolved, levels: [], defaultLevel: null, failed: true };
  }
}
