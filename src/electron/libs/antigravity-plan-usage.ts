import { execFile } from 'child_process';
import { homedir } from 'os';
import { buildAntigravityEnv, resolveAntigravityBinary } from './antigravity-cli';
import type {
  AntigravityPlanUsageReport,
  AntigravityQuotaBucket,
  AntigravityQuotaGroup,
} from '../../shared/types';

const USAGE_TTL_MS = 45_000;
const USAGE_TIMEOUT_MS = 20_000;
const MAX_BUFFER_BYTES = 4 * 1024 * 1024;

let cached: AntigravityPlanUsageReport | null = null;
let inflight: Promise<AntigravityPlanUsageReport> | null = null;
let generation = 0;

/** Forget any cached quota report (e.g. after changing the agy path or signing in). */
export function invalidateAntigravityPlanUsageCache(): void {
  generation += 1;
  cached = null;
  inflight = null;
}

/**
 * Fetch the signed-in Google account's Antigravity model quotas and AI credits
 * through the unmodified `agy` CLI's non-interactive read-only commands:
 *   `agy --print /usage --output-format json`
 *   `agy --print /credits --output-format json`
 *
 * Neither command starts an agent turn, spends quota, or leaves a saved
 * conversation behind, and credentials remain strictly inside `agy`.
 * Results are cached briefly so a polling Usage page does not respawn `agy`
 * on every tick.
 */
export function getAntigravityPlanUsage(force = false): Promise<AntigravityPlanUsageReport> {
  if (!force && cached && Date.now() - cached.fetchedAt < USAGE_TTL_MS) {
    return Promise.resolve(cached);
  }
  if (!inflight) {
    const requestGeneration = generation;
    const pending = fetchPlanUsage()
      .then((report) => {
        if (requestGeneration === generation) {
          cached = report;
        }
        return report;
      })
      .catch((error) => {
        if (requestGeneration === generation && cached) {
          console.warn('[antigravity-plan-usage] probe failed, serving cached report:', error);
          return cached;
        }
        throw error;
      })
      .finally(() => {
        if (inflight === pending) {
          inflight = null;
        }
      });
    inflight = pending;
  }
  return inflight;
}

interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  error: Error | null;
}

function runAgyPrintCommand(binary: string, slashCommand: '/usage' | '/credits'): Promise<ExecResult> {
  return new Promise((resolve) => {
    execFile(
      binary,
      ['--print', slashCommand, '--output-format', 'json'],
      {
        cwd: homedir(),
        env: buildAntigravityEnv(binary),
        timeout: USAGE_TIMEOUT_MS,
        maxBuffer: MAX_BUFFER_BYTES,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        const exitCode = error && typeof (error as { code?: unknown }).code === 'number'
          ? ((error as unknown as { code: number }).code)
          : error ? null : 0;
        resolve({
          stdout: String(stdout || ''),
          stderr: String(stderr || ''),
          exitCode,
          error: error ?? null,
        });
      }
    );
  });
}

async function fetchPlanUsage(): Promise<AntigravityPlanUsageReport> {
  const binary = await resolveAntigravityBinary();
  if (!binary) {
    throw new Error('Antigravity CLI (agy) was not found. Install agy or configure its path in Settings.');
  }

  const [usageResult, creditsResult] = await Promise.all([
    runAgyPrintCommand(binary, '/usage'),
    runAgyPrintCommand(binary, '/credits').catch((): ExecResult => ({
      stdout: '',
      stderr: '',
      exitCode: null,
      error: new Error('Credits probe failed'),
    })),
  ]);

  if (usageResult.error) {
    const combined = `${usageResult.stdout}\n${usageResult.stderr}\n${usageResult.error.message}`;
    // agy exits with code 2 for /usage on GEMINI_API_KEY sessions (no account quota).
    if (isApiKeyNoQuotaExit(usageResult.exitCode, combined)) {
      return {
        source: 'antigravity-cli',
        fetchedAt: Date.now(),
        quotasAvailable: false,
        description: null,
        groups: [],
        remainingCredits: null,
        upgradeUri: null,
      };
    }
    const detail = extractFailureDetail(usageResult.stdout, usageResult.stderr) || usageResult.error.message;
    throw new Error(`Antigravity usage probe failed: ${detail}`);
  }

  const parsedUsage = parseAntigravityUsageOutput(usageResult.stdout);
  const parsedCredits = creditsResult.error ? null : parseAntigravityCreditsOutput(creditsResult.stdout);

  return {
    source: 'antigravity-cli',
    fetchedAt: Date.now(),
    quotasAvailable: true,
    description: parsedUsage.description,
    groups: parsedUsage.groups,
    remainingCredits: parsedCredits?.remainingCredits ?? null,
    upgradeUri: parsedCredits?.upgradeUri ?? null,
  };
}

function isApiKeyNoQuotaExit(exitCode: number | null, combined: string): boolean {
  if (exitCode !== 2) return false;
  return /GEMINI_API_KEY|API key|AI Studio|no account quota|quota.*not available/i.test(combined);
}

function extractFailureDetail(stdout: string, stderr: string): string | null {
  const payload = parseJsonLoose(stdout);
  const root = asRecord(payload);
  const response = asString(root?.response) ?? asString(root?.error);
  if (response) return response;
  const line = stderr
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .filter((entry) => entry && !/^[IWEF]\d{4}\s/.test(entry))
    .at(-1);
  return line || null;
}

/** Parse the JSON payload from `agy --print /usage --output-format json`. */
export function parseAntigravityUsageOutput(raw: string): {
  description: string | null;
  groups: AntigravityQuotaGroup[];
} {
  const root = asRecord(parseJsonLoose(raw));
  if (!root) {
    throw new Error('Antigravity /usage returned invalid JSON.');
  }
  const status = asString(root.status);
  if (status && status.toUpperCase() !== 'SUCCESS') {
    throw new Error(asString(root.response) || `Antigravity /usage returned status ${status}.`);
  }

  const command = asRecord(root.command);
  const data = asRecord(command?.data) ?? root;
  const rawGroups = Array.isArray(data.groups) ? data.groups : [];
  const groups: AntigravityQuotaGroup[] = [];

  for (const item of rawGroups) {
    const group = asRecord(item);
    if (!group) continue;
    const name = asString(group.name) ?? asString(group.displayName);
    if (!name) continue;
    const rawBuckets = Array.isArray(group.buckets) ? group.buckets : [];
    const buckets: AntigravityQuotaBucket[] = [];
    for (const rawBucket of rawBuckets) {
      const bucket = parseBucket(rawBucket);
      if (bucket) buckets.push(bucket);
    }
    if (buckets.length > 0) {
      groups.push({
        name,
        description: asString(group.description),
        buckets,
      });
    }
  }

  return {
    description: asString(data.description),
    groups,
  };
}

/** Parse the JSON payload from `agy --print /credits --output-format json`. */
export function parseAntigravityCreditsOutput(raw: string): {
  remainingCredits: number | null;
  upgradeUri: string | null;
} | null {
  const root = asRecord(parseJsonLoose(raw));
  if (!root) return null;
  const status = asString(root.status);
  if (status && status.toUpperCase() !== 'SUCCESS') return null;

  const command = asRecord(root.command);
  const data = asRecord(command?.data) ?? root;
  const remainingCredits = asNumber(data.remaining_credits ?? data.remainingCredits);
  const upgradeUri = asString(data.upgrade_uri ?? data.upgradeUri);
  if (remainingCredits === null && upgradeUri === null) return null;
  return {
    remainingCredits: remainingCredits !== null ? Math.max(0, remainingCredits) : null,
    upgradeUri,
  };
}

function parseBucket(value: unknown): AntigravityQuotaBucket | null {
  const record = asRecord(value);
  if (!record) return null;
  const fraction = asNumber(record.remaining_fraction ?? record.remainingFraction);
  if (fraction === null) return null;
  const window = asString(record.window);
  const id = asString(record.id) ?? window ?? asString(record.name) ?? 'quota';
  const name = asString(record.name) ?? (window === '5h' ? '5-hour' : window === 'weekly' ? 'Weekly' : id);
  // agy reports remaining_fraction in [0, 1]; clamp defensively.
  const remainingPercent = Math.max(0, Math.min(100, fraction * 100));
  return {
    id,
    name,
    description: asString(record.description),
    window,
    remainingPercent,
    resetsAt: parseResetTime(record.reset_time ?? record.resetTime),
  };
}

function parseResetTime(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (value <= 0) return null;
    return value < 10_000_000_000 ? value * 1000 : value;
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value.trim());
    // agy emits "1970-01-01T00:00:00Z" (epoch 0) for untouched 100% buckets.
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

function parseJsonLoose(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    const lines = trimmed.split(/\r?\n/).reverse();
    for (const line of lines) {
      const candidate = line.trim();
      if (!candidate.startsWith('{') || !candidate.endsWith('}')) continue;
      try {
        return JSON.parse(candidate);
      } catch {
        // keep looking
      }
    }
    return null;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}
