import { readFile } from 'fs/promises';
import path from 'path';
import { minimaxDataDir } from './minimax-cli';
import type { MinimaxPlanUsageReport, MinimaxPlanUsageWindow } from '../../shared/types';

/**
 * MiniMax Token Plan quota: the 5-hour and weekly windows MiniMax Code shows
 * in /status and /usage. mcode serves them to its TUI and desktop app only
 * (not over ACP), so this reads them the way mcode 0.8.4 does: its OAuth
 * sign-in from `<data>/auth/prod/<region>/mcode-public/auth.json`, then
 * `GET /v1/api/openplatform/coding_plan/remains` on the region's platform
 * host with that token.
 *
 * mcode also sends `X-Group-Id`, a workspace id it looks up through signed
 * account endpoints; this does not, so the token's own account is asked.
 * The token is only read, never refreshed (mcode rotates it), never logged
 * and never part of the report.
 */

type Region = MinimaxPlanUsageReport['region'];

const BUILD_ENV = 'prod';
const CLIENT_ID = 'mcode-public';
const REMAINS_PATH = '/v1/api/openplatform/coding_plan/remains';
const PLATFORM_HOSTS: Record<Region, string> = {
  cn: 'https://www.minimaxi.com',
  en: 'https://platform.minimax.io',
};
/** `base_resp.status_code` for a sign-in without a Token Plan. */
const NO_TOKEN_PLAN_CODE = 2062;
/** A window whose status is this has no limit (mcode reads it the same way). */
const UNLIMITED_STATUS = 3;
const REQUEST_TIMEOUT_MS = 10_000;
const REPORT_TTL_MS = 30_000;
const MAX_AUTH_FILE_BYTES = 1024 * 1024;

let cached: MinimaxPlanUsageReport | null = null;
let inflight: Promise<MinimaxPlanUsageReport> | null = null;

/**
 * The Token Plan quota of mcode's signed-in account. Briefly cached; a failed
 * read serves the last report (the renderer marks it as an old one) and
 * throws only when there is none.
 */
export function getMinimaxPlanUsage(force = false): Promise<MinimaxPlanUsageReport> {
  if (!force && cached && Date.now() - cached.fetchedAt < REPORT_TTL_MS) return Promise.resolve(cached);
  if (!inflight) {
    inflight = fetchMinimaxPlanUsage()
      .then((report) => {
        cached = report;
        return report;
      })
      .catch((error) => {
        if (cached) {
          console.warn('[minimax-plan-usage] quota read failed, serving the last report:', errorMessage(error));
          return cached;
        }
        throw error;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

export interface MinimaxPlanUsageOptions {
  dataDir?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export async function fetchMinimaxPlanUsage(options: MinimaxPlanUsageOptions = {}): Promise<MinimaxPlanUsageReport> {
  const dataDir = options.dataDir ?? minimaxDataDir();
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  const region = await readMinimaxRegion(dataDir);
  const signIn = await readMinimaxAccessToken(dataDir, region, now());
  if (signIn.kind !== 'ok') return emptyReport(signIn.kind, region, now());

  const url = new URL(REMAINS_PATH, PLATFORM_HOSTS[region]);
  url.searchParams.set('business', 'Agent');
  url.searchParams.set('device_platform', 'mcode');
  let response: Response;
  try {
    response = await fetchImpl(url.toString(), {
      method: 'GET',
      headers: { Accept: 'application/json', Authorization: `Bearer ${signIn.token}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error(`MiniMax quota request failed: ${errorMessage(error)}`);
  }
  if (response.status === 401 || response.status === 403) return emptyReport('sign-in-expired', region, now());
  if (!response.ok) throw new Error(`MiniMax quota request failed with HTTP ${response.status}.`);
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error('MiniMax quota request returned an invalid response.');
  }
  return parseMinimaxRemains(body, region, now());
}

/** The region mcode signs in to: its saved preference for the build, else mainland China (mcode's default). */
export async function readMinimaxRegion(dataDir: string): Promise<Region> {
  try {
    const preference = asRecord(JSON.parse(await readFile(path.join(dataDir, 'preferences', 'mcode-region.json'), 'utf8')));
    const region = preference?.version === 1 ? asRecord(preference.regions)?.[BUILD_ENV] : undefined;
    return region === 'en' ? 'en' : 'cn';
  } catch {
    return 'cn';
  }
}

export type MinimaxSignIn = { kind: 'ok'; token: string } | { kind: 'not-signed-in' } | { kind: 'sign-in-expired' };

/**
 * mcode's OAuth access token for a region. `auth-state.json` says whether it
 * is signed in; `auth.json` holds the token under
 * `com.minimax.mcode.oauth.<env>.<region>\0<hash>`. A sign-in kept in the
 * system keyring (older mcode) is not read: it counts as not signed in.
 */
export async function readMinimaxAccessToken(dataDir: string, region: Region, now: number): Promise<MinimaxSignIn> {
  const dir = path.join(dataDir, 'auth', BUILD_ENV, region, CLIENT_ID);
  const state = await readJsonFile(path.join(dir, 'auth-state.json'));
  const status = typeof state?.status === 'string' ? state.status : '';
  if (status === 'expired') return { kind: 'sign-in-expired' };
  // `refreshing` and `scope_upgrade_required` still hold a usable token.
  if (status !== 'authenticated' && status !== 'refreshing' && status !== 'scope_upgrade_required') return { kind: 'not-signed-in' };
  if (state?.storeKind !== 'file') return { kind: 'not-signed-in' };

  const records = asRecord((await readJsonFile(path.join(dir, 'auth.json')))?.records);
  const prefix = `com.minimax.mcode.oauth.${BUILD_ENV}.${region}\0`;
  const candidates = Object.entries(records ?? {})
    .filter(([key]) => key.startsWith(prefix))
    .map(([, value]) => asRecord(value))
    .filter((record): record is Record<string, unknown> =>
      Boolean(record && record.clientId === CLIENT_ID && typeof record.accessToken === 'string' && record.accessToken.trim()));
  if (!candidates.length) return { kind: 'not-signed-in' };
  // The record of the state's generation, else the newest one.
  const generation = (record: Record<string, unknown>) => (typeof record.generation === 'number' ? record.generation : -1);
  const record = candidates.find((entry) => generation(entry) === state?.generation)
    ?? [...candidates].sort((a, b) => generation(b) - generation(a))[0];
  const expiresAt = typeof record.expiresAtMs === 'number' ? record.expiresAtMs : null;
  if (expiresAt !== null && expiresAt <= now) return { kind: 'sign-in-expired' };
  return { kind: 'ok', token: (record.accessToken as string).trim() };
}

/**
 * The `coding_plan/remains` response, read as mcode reads it: the first
 * non-video entry of `model_remains` is the plan's text quota, its
 * `current_interval_*` fields the 5-hour window and `current_weekly_*` the
 * weekly one. `*_usage_count` is what is LEFT of `*_total_count` (mcode
 * divides it by the total for the remaining share); a `*_remaining_percent`
 * wins when present.
 */
export function parseMinimaxRemains(body: unknown, region: Region, fetchedAt: number): MinimaxPlanUsageReport {
  const root = asRecord(body);
  if (!root) throw new Error('MiniMax quota request returned an invalid response.');
  const base = asRecord(root.base_resp);
  const code = typeof base?.status_code === 'number' ? base.status_code : 0;
  if (code === NO_TOKEN_PLAN_CODE) return emptyReport('not-subscribed', region, fetchedAt);
  if (code !== 0) throw new Error(`MiniMax quota request failed (code ${code}).`);
  const entries = Array.isArray(root.model_remains)
    ? root.model_remains.map(asRecord).filter((entry): entry is Record<string, unknown> => entry !== null)
    : [];
  const entry = entries.find((candidate) => !/video/i.test(typeof candidate.model_name === 'string' ? candidate.model_name : '')) ?? entries[0];
  if (!entry) return emptyReport('not-subscribed', region, fetchedAt);
  const fiveHour = remainsWindow(entry, 'current_interval', 'end_time');
  const weekly = remainsWindow(entry, 'current_weekly', 'weekly_end_time');
  if (!fiveHour && !weekly) throw new Error('MiniMax quota response had no Token Plan windows.');
  return { source: 'minimax-token-plan', fetchedAt, status: 'ok', region, fiveHour, weekly };
}

/** One window, or null when the plan has none (no share reported and no limit lifted). */
function remainsWindow(entry: Record<string, unknown>, prefix: string, endKey: string): MinimaxPlanUsageWindow | null {
  const unlimited = asNumber(entry[`${prefix}_status`]) === UNLIMITED_STATUS;
  const percent = asNumber(entry[`${prefix}_remaining_percent`]);
  const total = asNumber(entry[`${prefix}_total_count`]);
  const left = asNumber(entry[`${prefix}_usage_count`]);
  const share = percent ?? (total !== null && total > 0 && left !== null ? (left / total) * 100 : null);
  const end = asNumber(entry[endKey]);
  const resetsAt = end !== null && end > 0 ? (end < 10_000_000_000 ? end * 1000 : end) : null;
  if (unlimited) return { remainingPercent: null, resetsAt, unlimited: true };
  if (share === null) return null;
  return { remainingPercent: Math.round(Math.min(100, Math.max(0, share))), resetsAt, unlimited: false };
}

function emptyReport(status: Exclude<MinimaxPlanUsageReport['status'], 'ok'>, region: Region, fetchedAt: number): MinimaxPlanUsageReport {
  return { source: 'minimax-token-plan', fetchedAt, status, region, fiveHour: null, weekly: null };
}

async function readJsonFile(file: string): Promise<Record<string, unknown> | null> {
  try {
    const text = await readFile(file, 'utf8');
    if (text.length > MAX_AUTH_FILE_BYTES) return null;
    return asRecord(JSON.parse(text));
  } catch {
    return null;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** An error's message for a log or a report line; no request detail (the token is in a header only). */
function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.name === 'TimeoutError' || error.name === 'AbortError' ? 'timed out' : error.message;
  return String(error);
}
