import { execFile, spawn } from 'child_process';
import type { GrokRuntimeStatus } from '../../shared/types';
import {
  buildGrokEnv,
  buildGrokLoginCommand,
  hasGrokStoredCredentials,
  resolveGrokBinary,
} from './grok-cli';

const PROBE_TIMEOUT_MS = 5000;
const SESSION_PROBE_TIMEOUT_MS = 6000;

type JsonRpcError = { code?: number; message?: string; data?: unknown };

type JsonRpcResponse = {
  jsonrpc: '2.0';
  id: number;
  result?: unknown;
  error?: JsonRpcError;
};

type InitializeResult = {
  authMethods?: unknown;
  _meta?: { defaultAuthMethodId?: unknown };
};

function isAuthError(error: JsonRpcError | undefined): boolean {
  const data = typeof error?.data === 'string' ? error.data : '';
  const text = `${error?.message || ''} ${data}`.toLowerCase();
  return text.includes('auth') || text.includes('login') || text.includes('sign in');
}

function execFileText(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: 2500, env: buildGrokEnv() }, (error, stdout, stderr) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(`${stdout || ''}${stderr || ''}`.trim());
    });
  });
}

async function getGrokVersion(binaryPath: string): Promise<string | null> {
  try {
    const output = await execFileText(binaryPath, ['--version']);
    const match = output.match(/\d+\.\d+\.\d+/);
    return match?.[0] || output || null;
  } catch {
    return null;
  }
}

async function checkAcpAvailable(binaryPath: string): Promise<boolean> {
  try {
    const output = await execFileText(binaryPath, ['agent', '--help']);
    return output.includes('stdio') || output.includes('Agent Client Protocol') || output.includes('agent');
  } catch {
    return false;
  }
}

function send(proc: ReturnType<typeof spawn>, id: number, method: string, params?: Record<string, unknown>): void {
  proc.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
}

/**
 * The fallback for when no credentials file is on disk — the caller answers
 * the common case without spawning anything.
 *
 * Grok's `initialize` succeeds while signed out (it just advertises its auth
 * methods), so the handshake alone proves nothing: either it offers no auth
 * methods, or it names a default one, or we ask for a session, which fails
 * with "Authentication required" when the login is gone.
 *
 * Only a real auth error downgrades the state: `ready` gates session starts,
 * so an unrelated failure must not lock the provider out.
 */
async function probeGrokAuth(binaryPath: string): Promise<GrokRuntimeStatus['authState']> {
  return new Promise((resolve) => {
    const proc = spawn(binaryPath, ['agent', 'stdio'], {
      cwd: process.cwd(),
      env: buildGrokEnv(),
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    let buffer = '';
    let settled = false;
    let timeout: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (timeout) {
        clearTimeout(timeout);
        timeout = null;
      }
      proc.stdout.removeAllListeners('data');
      if (proc.stdin && !proc.stdin.destroyed) {
        proc.stdin.destroy();
      }
      if (proc.stdout && !proc.stdout.destroyed) {
        proc.stdout.destroy();
      }
      if (proc.exitCode === null && proc.signalCode === null) {
        proc.kill('SIGTERM');
        const killTimer = setTimeout(() => {
          if (proc.exitCode === null && proc.signalCode === null) {
            proc.kill('SIGKILL');
          }
        }, 250);
        killTimer.unref?.();
      }
      proc.unref();
    };

    const finish = (state: GrokRuntimeStatus['authState']) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(state);
    };

    timeout = setTimeout(() => finish('unknown'), PROBE_TIMEOUT_MS);
    timeout.unref?.();
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk) => {
      buffer += String(chunk);
      let idx = buffer.indexOf('\n');
      while (idx >= 0) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        idx = buffer.indexOf('\n');
        if (!line) continue;
        let msg: JsonRpcResponse | null = null;
        try {
          msg = JSON.parse(line) as JsonRpcResponse;
        } catch {
          continue;
        }
        if (msg.id === 1) {
          if (msg.error) {
            finish(isAuthError(msg.error) ? 'login_required' : 'error');
            continue;
          }

          const result = (msg.result || {}) as InitializeResult;
          const authMethods = Array.isArray(result.authMethods) ? result.authMethods : [];
          const defaultAuthMethodId = result._meta?.defaultAuthMethodId;

          if (authMethods.length === 0 || defaultAuthMethodId) {
            finish('ready');
            continue;
          }

          if (timeout) {
            clearTimeout(timeout);
          }
          // A slow session start is not evidence of a missing login.
          timeout = setTimeout(() => finish('ready'), SESSION_PROBE_TIMEOUT_MS);
          timeout.unref?.();
          send(proc, 2, 'session/new', { cwd: process.cwd(), mcpServers: [] });
          continue;
        }

        if (msg.id === 2) {
          finish(msg.error && isAuthError(msg.error) ? 'login_required' : 'ready');
        }
      }
    });
    proc.on('error', () => {
      finish('error');
    });
    proc.on('exit', () => {
      if (!settled) {
        finish('error');
      }
    });

    send(proc, 1, 'initialize', {
      protocolVersion: 1,
      clientInfo: { name: 'aegis', title: 'Aegis', version: '0.0.32' },
      clientCapabilities: {
        fs: { readTextFile: true, writeTextFile: true },
        terminal: true,
      },
    });
  });
}

const STATUS_CACHE_TTL_MS = 10_000;
let statusCache: { status: GrokRuntimeStatus; fetchedAt: number } | null = null;
let inflight: Promise<GrokRuntimeStatus> | null = null;

/**
 * Several surfaces ask for this at once (model picker, settings rail, the
 * gate in front of every turn). Cache briefly and share the in-flight probe,
 * so one glance at the composer cannot fan out into several CLI spawns
 * competing for the same machine.
 */
export async function getGrokRuntimeStatus(force = false): Promise<GrokRuntimeStatus> {
  if (force) {
    // A probe already under way may predate the sign-in this check is about.
    await inflight?.catch(() => {});
    statusCache = null;
  }
  if (statusCache && Date.now() - statusCache.fetchedAt < STATUS_CACHE_TTL_MS) {
    return statusCache.status;
  }
  if (inflight) {
    return inflight;
  }
  inflight = computeGrokRuntimeStatus()
    .then((status) => {
      statusCache = { status, fetchedAt: Date.now() };
      return status;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

async function computeGrokRuntimeStatus(): Promise<GrokRuntimeStatus> {
  const cliPath = await resolveGrokBinary();
  const checkedAt = Date.now();
  if (!cliPath) {
    return {
      ready: false,
      cliAvailable: false,
      cliPath: null,
      cliVersion: null,
      acpAvailable: false,
      authState: 'unknown',
      loginCommand: buildGrokLoginCommand(null),
      summary: 'Grok Build CLI was not found.',
      detail: 'Install Grok Build or set GROK_CODE_PATH to the grok executable.',
      checkedAt,
    };
  }

  const [cliVersion, acpAvailable] = await Promise.all([
    getGrokVersion(cliPath),
    checkAcpAvailable(cliPath),
  ]);

  // Credentials on disk answer the common case for free — the same signal the
  // Codex probe uses. Booting an agent just to shake hands costs ~2s, and
  // Grok's handshake succeeds while signed out anyway, so it was paying a
  // spawn for an answer the filesystem already had.
  const authState: GrokRuntimeStatus['authState'] = !acpAvailable
    ? 'error'
    : hasGrokStoredCredentials()
      ? 'ready'
      : await probeGrokAuth(cliPath);
  // Only a definitive "you are signed out" blocks the provider. An
  // inconclusive probe (timeout, unexpected error) leaves it usable and lets
  // the real failure speak at turn time — a slow handshake is not evidence of
  // a broken install.
  const ready = acpAvailable && authState !== 'login_required';

  return {
    ready,
    cliAvailable: true,
    cliPath,
    cliVersion,
    acpAvailable,
    authState,
    loginCommand: buildGrokLoginCommand(cliPath),
    summary: ready
      ? 'Grok Build ACP is ready.'
      : authState === 'login_required'
        ? 'Grok Build needs login.'
        : acpAvailable
          ? 'Grok Build ACP is installed but not ready.'
          : 'Grok Build ACP was not found.',
    detail: ready
      ? 'Aegis can start Grok Build sessions through ACP.'
      : authState === 'login_required'
        ? `Run ${buildGrokLoginCommand(cliPath)} to authenticate Grok Build.`
        : acpAvailable
          ? 'Aegis could not verify Grok Build authentication.'
          : 'The grok executable does not expose the agent stdio command.',
    checkedAt,
  };
}

export function formatGrokRuntimeBlockingMessage(status: GrokRuntimeStatus): string {
  if (status.authState === 'login_required') {
    return `Grok Build login required. Run: ${status.loginCommand || 'grok login'}`;
  }
  if (!status.cliAvailable) {
    return 'Grok Build CLI is not installed or was not found. Install Grok Build, then restart Aegis.';
  }
  if (!status.acpAvailable) {
    return 'Grok Build ACP is not available from the detected grok executable.';
  }
  return status.detail || 'Grok Build ACP is not ready.';
}
