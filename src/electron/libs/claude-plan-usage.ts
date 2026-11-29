import { homedir } from 'os';
import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { getClaudeEnv, sanitizeOfficialClaudeEnv } from './claude-settings';
import { getClaudeCodeRuntime } from './claude-runtime';
import type {
  ClaudePlanModelWindow,
  ClaudePlanUsageReport,
  ClaudePlanUsageWindow,
} from '../../shared/types';

type ClaudeAgentSdkModule = typeof import('@anthropic-ai/claude-agent-sdk');

const USAGE_TTL_MS = 3 * 60_000;
const FAILURE_BACKOFF_MS = 2 * 60_000;
const USAGE_TIMEOUT_MS = 25_000;
const MAX_STDERR_BYTES = 512;
const MAX_STDERR_DETAIL_CHARS = 160;
// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*(?:\x07|\x1b\\)/g;

export interface ClaudePlanUsageLoaderOptions {
  ttlMs?: number;
  failureBackoffMs?: number;
  now?: () => number;
  onError?: (error: unknown) => void;
}

export function createClaudePlanUsageLoader(
  fetchFn: () => Promise<ClaudePlanUsageReport>,
  options: ClaudePlanUsageLoaderOptions = {},
) {
  const ttlMs = options.ttlMs ?? USAGE_TTL_MS;
  const failureBackoffMs = options.failureBackoffMs ?? FAILURE_BACKOFF_MS;
  const now = options.now ?? Date.now;
  const onError = options.onError ?? ((error: unknown) => {
    console.warn('[claude-plan-usage] probe failed, serving cached report:', error);
  });

  let generation = 0;
  let cached: ClaudePlanUsageReport | null = null;
  let lastError: string | null = null;
  let nextAttemptAt = 0;
  let inflight: Promise<ClaudePlanUsageReport> | null = null;

  return {
    get(force = false): Promise<ClaudePlanUsageReport> {
      const current = now();
      if (!force && cached) {
        if (current - cached.fetchedAt < ttlMs) {
          return Promise.resolve(cached);
        }
        if (current < nextAttemptAt) {
          return Promise.resolve({ ...cached, stale: true, staleError: lastError });
        }
      }
      if (!inflight) {
        const requestGen = generation;
        const run = fetchFn()
          .then((report) => {
            if (requestGen === generation) {
              cached = report;
              lastError = null;
              nextAttemptAt = 0;
            }
            return report;
          })
          .catch((error) => {
            const message = formatProbeError(error);
            if (requestGen === generation) {
              lastError = message;
              nextAttemptAt = now() + failureBackoffMs;
              if (cached) {
                onError(error);
                return { ...cached, stale: true, staleError: lastError };
              }
            }
            throw error;
          })
          .finally(() => {
            if (inflight === run) {
              inflight = null;
            }
          });
        inflight = run;
      }
      return inflight;
    },
    reset() {
      generation++;
      cached = null;
      lastError = null;
      nextAttemptAt = 0;
      inflight = null;
    },
  };
}

const defaultLoader = createClaudePlanUsageLoader(fetchPlanUsage);

function loadClaudeAgentSdk(): Promise<ClaudeAgentSdkModule> {
  const dynamicImport = new Function('specifier', 'return import(specifier);') as (
    specifier: string
  ) => Promise<ClaudeAgentSdkModule>;
  return dynamicImport('@anthropic-ai/claude-agent-sdk');
}

/**
 * Fetch the signed-in claude.ai account's plan rate-limit utilization (the
 * data behind the CLI's /usage screen) through the Agent SDK control channel.
 * Same probe pattern as claude-model-catalog: an idle streaming session that
 * never sends a prompt, using the sanitized official env so third-party
 * ANTHROPIC_BASE_URL setups never shape the numbers.
 *
 * Results are cached for a few minutes and failures back off briefly so
 * polling Usage views do not respawn the CLI or hit /api/oauth/usage rate
 * limits every minute. Throws when the probe fails and no cached report exists.
 */
export function getClaudePlanUsage(force = false): Promise<ClaudePlanUsageReport> {
  return defaultLoader.get(force);
}

async function fetchPlanUsage(): Promise<ClaudePlanUsageReport> {
  const runtime = getClaudeCodeRuntime();
  if (!runtime.pathToClaudeCodeExecutable) {
    throw new Error('Claude Code runtime is not available.');
  }

  const sdk = await loadClaudeAgentSdk();
  // options.env is the child's COMPLETE environment (not merged with
  // process.env), so it must include the full parent env or the CLI cannot
  // resolve HOME and loses the signed-in claude.ai account.
  const env = {
    ...sanitizeOfficialClaudeEnv({ ...process.env, ...getClaudeEnv() }),
    ...runtime.env,
  };
  const abortController = new AbortController();
  let stderrTail = '';

  const idlePrompt = (async function* (): AsyncGenerator<SDKUserMessage> {
    await new Promise<void>((resolve) => {
      abortController.signal.addEventListener('abort', () => resolve(), { once: true });
    });
  })();

  const query = sdk.query({
    prompt: idlePrompt,
    options: {
      cwd: homedir(),
      abortController,
      env,
      executable: runtime.executable as unknown as 'node',
      executableArgs: runtime.executableArgs,
      pathToClaudeCodeExecutable: runtime.pathToClaudeCodeExecutable,
      // Keep the probe lean: skip settings, MCP servers, skills, and disk session files.
      settingSources: [],
      strictMcpConfig: true,
      persistSession: false,
      skills: [],
      stderr: (chunk) => {
        if (!chunk) return;
        stderrTail = (stderrTail + chunk).slice(-MAX_STDERR_BYTES);
      },
    },
  });

  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  try {
    // skipBehaviors avoids scanning all local ~/.claude/projects transcripts on every probe.
    const usagePromise = query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({
      skipBehaviors: true,
    });
    usagePromise.catch(() => undefined);

    const usage = await Promise.race([
      usagePromise,
      new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error('Claude usage probe timed out')), USAGE_TIMEOUT_MS);
      }),
    ]);

    const limits = usage.rate_limits;
    return {
      source: 'claude-agent-sdk',
      fetchedAt: Date.now(),
      subscriptionType: usage.subscription_type ?? null,
      rateLimitsAvailable: Boolean(usage.rate_limits_available),
      fiveHour: parseWindow(limits?.five_hour),
      sevenDay: parseWindow(limits?.seven_day),
      sevenDayOpus: parseWindow(limits?.seven_day_opus),
      sevenDaySonnet: parseWindow(limits?.seven_day_sonnet),
      modelScoped: parseModelScoped(limits?.model_scoped),
      extraUsage: parseExtraUsage(limits?.extra_usage),
    };
  } catch (error) {
    const stderrDetail = sanitizeStderrTail(stderrTail);
    if (stderrDetail && error instanceof Error && !error.message.includes(stderrDetail)) {
      throw new Error(`${error.message} (${stderrDetail})`);
    }
    throw error;
  } finally {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
    }
    abortController.abort();
    try {
      query.close();
    } catch {
      // Ignore close failures after abort.
    }
  }
}

export function sanitizeStderrTail(raw: string, maxChars = MAX_STDERR_DETAIL_CHARS): string {
  const cleaned = raw.replace(ANSI_ESCAPE_RE, '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  return cleaned.length > maxChars ? `…${cleaned.slice(-(maxChars - 1))}` : cleaned;
}

function formatProbeError(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  const text = String(error ?? '').trim();
  return text || 'Claude usage probe failed';
}

function parseWindow(
  value: { utilization: number | null; resets_at: string | null } | null | undefined
): ClaudePlanUsageWindow | null {
  if (!value) {
    return null;
  }
  return {
    utilization: normalizePercent(value.utilization),
    resetsAt: parseResetsAt(value.resets_at),
  };
}

function parseModelScoped(
  value:
    | Array<{ display_name: string; utilization: number | null; resets_at: string | null }>
    | undefined
): ClaudePlanModelWindow[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter((entry) => entry && typeof entry.display_name === 'string')
    .map((entry) => ({
      displayName: entry.display_name,
      utilization: normalizePercent(entry.utilization),
      resetsAt: parseResetsAt(entry.resets_at),
    }));
}

function parseExtraUsage(
  value:
    | {
        is_enabled: boolean;
        monthly_limit: number | null;
        used_credits: number | null;
        utilization: number | null;
        currency?: string | null;
      }
    | null
    | undefined
): ClaudePlanUsageReport['extraUsage'] {
  if (!value) {
    return null;
  }
  return {
    isEnabled: Boolean(value.is_enabled),
    monthlyLimit: typeof value.monthly_limit === 'number' ? value.monthly_limit : null,
    usedCredits: typeof value.used_credits === 'number' ? value.used_credits : null,
    utilization: normalizePercent(value.utilization),
    currency: typeof value.currency === 'string' ? value.currency : null,
  };
}

function normalizePercent(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  return Math.max(0, Math.min(100, value));
}

function parseResetsAt(value: string | null | undefined): number | null {
  if (typeof value !== 'string' || !value.trim()) {
    return null;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}
