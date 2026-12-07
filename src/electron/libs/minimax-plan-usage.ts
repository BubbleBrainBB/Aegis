import { readFile } from 'fs/promises';
import path from 'path';
import { minimaxDataDir } from './minimax-cli';
import type { MinimaxCredits, MinimaxPlanUsageReport, MinimaxPlanUsageWindow } from '../../shared/types';

/**
 * MiniMax Code's account usage: the Token Plan's 5-hour and weekly windows
 * and the credits, as mcode shows them in /status and /usage. mcode serves
 * these to its TUI and desktop app only (not over ACP), so this reads them
 * the way mcode 0.8.4 does, with its OAuth sign-in from
 * `<data>/auth/prod/<region>/mcode-public/auth.json`:
 *
 * 1. `POST /matrix/api/v1/user/get_user_extra_info` on the region's agent
 *    host: the personal workspace (type 0), its credits and op group.
 * 2. `POST /matrix/api/v1/commerce/get_membership_info` for that workspace:
 *    whether it has a Token Plan, the tier, its end, the credits.
 * 3. With a Token Plan, `GET /v1/api/openplatform/coding_plan/remains` on the
 *    platform host, under the workspace's group (`X-Group-Id`).
 *
 * mcode adds signature headers to the first two; MiniMax answers them from
 * the sign-in alone (verified live on 2026-12-07), so none are made here.
 * The token is only read, never refreshed (mcode rotates it), never logged
 * and never part of the report or of an error.
 */

type Region = MinimaxPlanUsageReport['region'];
type Fetch = typeof fetch;

const BUILD_ENV = 'prod';
const CLIENT_ID = 'mcode-public';
const EXTRA_INFO_PATH = '/matrix/api/v1/user/get_user_extra_info';
const MEMBERSHIP_PATH = '/matrix/api/v1/commerce/get_membership_info';
const REMAINS_PATH = '/v1/api/openplatform/coding_plan/remains';
const AGENT_HOSTS: Record<Region, string> = {
  cn: 'https://agent.minimaxi.com',
  en: 'https://agent.minimax.io',
};
const PLATFORM_HOSTS: Record<Region, string> = {
  cn: 'https://www.minimaxi.com',
  en: 'https://platform.minimax.io',
};
/** `base_resp.status_code` for a sign-in without a Token Plan. */
const NO_TOKEN_PLAN_CODE = 2062;
/** `statusInfo.code` of an account request whose sign-in is no longer valid (mcode treats it as HTTP 401). */
const SIGN_IN_INVALID_CODE = 1000048;
/** A window whose status is this has no limit (mcode reads it the same way). */
const UNLIMITED_STATUS = 3;
const REQUEST_TIMEOUT_MS = 10_000;
const REPORT_TTL_MS = 30_000;
const MAX_AUTH_FILE_BYTES = 1024 * 1024;

let cached: MinimaxPlanUsageReport | null = null;
let inflight: Promise<MinimaxPlanUsageReport> | null = null;

/**
 * The Token Plan quota and credits of mcode's signed-in account. Briefly
 * cached; a failed read serves the last report (the renderer marks it as an
 * old one) and throws only when there is none.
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
          console.warn('[minimax-plan-usage] usage read failed, serving the last report:', errorMessage(error));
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
  fetchImpl?: Fetch;
  now?: () => number;
}

/** The sign-in was refused: the report says so instead of failing. */
class SignInRejected extends Error {}

export async function fetchMinimaxPlanUsage(options: MinimaxPlanUsageOptions = {}): Promise<MinimaxPlanUsageReport> {
  const dataDir = options.dataDir ?? minimaxDataDir();
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  const region = await readMinimaxRegion(dataDir);
  const signIn = await readMinimaxAccessToken(dataDir, region, now());
  if (signIn.kind !== 'ok') return emptyReport(signIn.kind, region, now());

  try {
    // Without the account (an outage of those two endpoints only) the quota
    // can still be read: the token's own group is asked, and credits are unknown.
    let account: MinimaxAccount | null = null;
    try {
      account = await readMinimaxAccount(fetchImpl, region, signIn.token);
    } catch (error) {
      if (error instanceof SignInRejected) throw error;
    }
    const extras = { tier: account?.tier ?? null, expiresAt: account?.expiresAt ?? null, credits: account?.credits ?? null };
    // No Token Plan: no quota to ask for (mcode does not ask either); credits may remain.
    if (account?.hasTokenPlan === false) return { ...emptyReport('not-subscribed', region, now()), ...extras };
    // A Token Plan, or not known: a quota that cannot be read fails the read,
    // and the renderer keeps showing the last report.
    const quota = await readMinimaxQuota(fetchImpl, region, signIn.token, account?.opGroupId ?? null, now());
    return { ...quota, ...extras };
  } catch (error) {
    if (error instanceof SignInRejected) return emptyReport('sign-in-expired', region, now());
    throw error;
  }
}

/** What MiniMax says of the signed-in account's personal workspace. */
export interface MinimaxAccount {
  /** Undefined when MiniMax does not say. */
  hasTokenPlan?: boolean;
  opGroupId: string | null;
  tier: string | null;
  expiresAt: number | null;
  credits: MinimaxCredits | null;
}

/**
 * The personal workspace (the first of type 0) and its membership, merged
 * the way mcode merges them: a Token Plan named by either counts, the
 * membership's figures win over the workspace list's. When the workspace
 * list fails, the membership alone (of the account's default workspace).
 */
async function readMinimaxAccount(fetchImpl: Fetch, region: Region, token: string): Promise<MinimaxAccount> {
  let workspace: { id: string | number; account: MinimaxAccount } | null = null;
  try {
    workspace = personalWorkspace(await postAccount(fetchImpl, region, token, EXTRA_INFO_PATH, {}));
  } catch (error) {
    if (error instanceof SignInRejected) throw error;
    return parseMinimaxMembership(await postAccount(fetchImpl, region, token, MEMBERSHIP_PATH, {}));
  }
  if (!workspace) return parseMinimaxMembership(await postAccount(fetchImpl, region, token, MEMBERSHIP_PATH, {}));
  try {
    const membership = parseMinimaxMembership(await postAccount(fetchImpl, region, token, MEMBERSHIP_PATH, { workspace_id: workspace.id }));
    return mergeMinimaxAccounts(workspace.account, membership);
  } catch (error) {
    if (error instanceof SignInRejected) throw error;
    return workspace.account;
  }
}

async function postAccount(fetchImpl: Fetch, region: Region, token: string, pathname: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetchImpl(new URL(pathname, AGENT_HOSTS[region]).toString(), {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error(`MiniMax account request failed: ${errorMessage(error)}`);
  }
  if (response.status === 401 || response.status === 403) throw new SignInRejected();
  if (!response.ok) throw new Error(`MiniMax account request failed with HTTP ${response.status}.`);
  const json = asRecord(await response.json().catch(() => null));
  if (!json) throw new Error('MiniMax account request returned an invalid response.');
  const statusInfo = asRecord(json.statusInfo);
  const infoCode = asNumber(statusInfo?.code);
  if (infoCode === SIGN_IN_INVALID_CODE) throw new SignInRejected();
  if (infoCode !== null && infoCode !== 0) throw new Error(`MiniMax account request failed (code ${infoCode}).`);
  const baseCode = asNumber(asRecord(json.base_resp)?.status_code);
  if (baseCode !== null && baseCode !== 0) throw new Error(`MiniMax account request failed (code ${baseCode}).`);
  return json;
}

function personalWorkspace(body: Record<string, unknown>): { id: string | number; account: MinimaxAccount } | null {
  const data = asRecord(body.data);
  const list = Array.isArray(body.workspaces) ? body.workspaces : Array.isArray(data?.workspaces) ? data.workspaces : [];
  for (const entry of list) {
    const workspace = asRecord(entry);
    if (!workspace || asNumber(workspace.workspace_type) !== 0) continue;
    const id = workspace.workspace_id;
    if ((typeof id === 'number' && Number.isFinite(id) && id >= 0) || (typeof id === 'string' && id.trim())) {
      return { id: typeof id === 'string' ? id.trim() : id, account: parseMinimaxMembership(workspace) };
    }
  }
  return null;
}

/**
 * A membership (or a workspace entry), read as mcode reads it:
 * `has_token_plan`, `op_group_id`, `token_plan_tier`,
 * `token_plan_expires_at`, and the credits from `op_credit_summary`
 * (`total_remaining_amount`, else the `opcredit_balance` figure).
 */
export function parseMinimaxMembership(body: unknown): MinimaxAccount {
  const root = asRecord(body) ?? {};
  const data = asRecord(root.data);
  const field = (key: string) => root[key] ?? data?.[key];
  const hasTokenPlan = field('has_token_plan');
  const summary = asRecord(field('op_credit_summary'));
  const remaining = creditAmount(summary?.total_remaining_amount) ?? creditAmount(field('opcredit_balance'));
  const expiresAt = asNumber(field('token_plan_expires_at'));
  return {
    ...(typeof hasTokenPlan === 'boolean' ? { hasTokenPlan } : {}),
    opGroupId: asText(field('op_group_id')),
    tier: asText(field('token_plan_tier')),
    expiresAt: expiresAt !== null && expiresAt > 0 ? (expiresAt < 10_000_000_000 ? expiresAt * 1000 : expiresAt) : null,
    credits: remaining === null ? null : {
      remaining,
      purchased: summary ? creditAmount(summary.purchased_remaining_amount) : null,
      free: summary ? creditAmount(summary.free_remaining_amount) : null,
    },
  };
}

export function mergeMinimaxAccounts(workspace: MinimaxAccount, membership: MinimaxAccount): MinimaxAccount {
  const hasTokenPlan = workspace.hasTokenPlan === true || membership.hasTokenPlan === true ? true
    : workspace.hasTokenPlan === false || membership.hasTokenPlan === false ? false : undefined;
  return {
    ...(hasTokenPlan === undefined ? {} : { hasTokenPlan }),
    opGroupId: workspace.opGroupId ?? membership.opGroupId,
    tier: membership.tier ?? workspace.tier,
    expiresAt: membership.expiresAt ?? workspace.expiresAt,
    credits: membership.credits ?? workspace.credits,
  };
}

/** A credit figure as a plain decimal string ("54380.639"), or null when it is not one. */
function creditAmount(value: unknown): string | null {
  const text = typeof value === 'number' && Number.isFinite(value) ? String(value) : typeof value === 'string' ? value.replace(/,/g, '').trim() : '';
  return /^\d+(?:\.\d+)?$/.test(text) ? text : null;
}

async function readMinimaxQuota(fetchImpl: Fetch, region: Region, token: string, groupId: string | null, now: number): Promise<MinimaxPlanUsageReport> {
  const url = new URL(REMAINS_PATH, PLATFORM_HOSTS[region]);
  url.searchParams.set('business', 'Agent');
  url.searchParams.set('device_platform', 'mcode');
  let response: Response;
  try {
    response = await fetchImpl(url.toString(), {
      method: 'GET',
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}`, ...(groupId ? { 'X-Group-Id': groupId } : {}) },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error(`MiniMax quota request failed: ${errorMessage(error)}`);
  }
  if (response.status === 401 || response.status === 403) throw new SignInRejected();
  if (!response.ok) throw new Error(`MiniMax quota request failed with HTTP ${response.status}.`);
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error('MiniMax quota request returned an invalid response.');
  }
  return parseMinimaxRemains(body, region, now);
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
 * wins when present. The report's tier, end and credits come from the account.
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
  return { ...emptyReport('ok', region, fetchedAt), fiveHour, weekly };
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

function emptyReport(status: MinimaxPlanUsageReport['status'], region: Region, fetchedAt: number): MinimaxPlanUsageReport {
  return { source: 'minimax-token-plan', fetchedAt, status, region, fiveHour: null, weekly: null, tier: null, expiresAt: null, credits: null };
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

function asText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** An error's message for a log or a report line; no request detail (the token is in a header only). */
function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.name === 'TimeoutError' || error.name === 'AbortError' ? 'timed out' : error.message;
  return String(error);
}
