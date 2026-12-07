import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  fetchMinimaxPlanUsage,
  parseMinimaxRemains,
  readMinimaxAccessToken,
  readMinimaxRegion,
} from '../../src/electron/libs/minimax-plan-usage';

const NOW = 1_800_000_000_000;
const TOKEN = 'tok_SECRET_minimax_access_token_value';

// ── parseMinimaxRemains ─────────────────────────────────────────────────────

// Percent fields win; end times are epoch ms (seconds are read too).
const percents = parseMinimaxRemains({
  base_resp: { status_code: 0, status_msg: 'success' },
  model_remains: [{
    model_name: 'MiniMax-M*',
    current_interval_remaining_percent: 62.4,
    current_interval_total_count: 1500,
    current_interval_usage_count: 300,
    end_time: NOW + 3_600_000,
    current_weekly_remaining_percent: 88,
    weekly_end_time: Math.floor((NOW + 86_400_000) / 1000),
  }],
}, 'cn', NOW);
assert.deepEqual(percents, {
  source: 'minimax-token-plan',
  fetchedAt: NOW,
  status: 'ok',
  region: 'cn',
  fiveHour: { remainingPercent: 62, resetsAt: NOW + 3_600_000, unlimited: false },
  weekly: { remainingPercent: 88, resetsAt: NOW + 86_400_000, unlimited: false },
});

// Without a percent, `usage_count` is what is left of `total_count` (as mcode reads it).
const counts = parseMinimaxRemains({
  base_resp: { status_code: 0 },
  model_remains: [{ model_name: 'MiniMax-M*', current_interval_total_count: 1500, current_interval_usage_count: 1263, end_time: NOW + 1000 }],
}, 'en', NOW);
assert.equal(counts.fiveHour?.remainingPercent, 84, '1263 of 1500 left is 84%');
assert.equal(counts.weekly, null, 'a plan without a weekly window has none');
assert.equal(counts.region, 'en');

// Out-of-range values are clamped; a zero total says nothing.
const clamped = parseMinimaxRemains({
  model_remains: [{ current_interval_remaining_percent: 140, current_weekly_remaining_percent: -3, current_weekly_total_count: 0 }],
}, 'cn', NOW);
assert.equal(clamped.fiveHour?.remainingPercent, 100);
assert.equal(clamped.weekly?.remainingPercent, 0);
assert.equal(parseMinimaxRemains({ model_remains: [{ current_interval_total_count: 0, current_interval_usage_count: 0, current_weekly_remaining_percent: 50 }] }, 'cn', NOW).fiveHour, null);

// Status 3 lifts a window's limit.
const unlimited = parseMinimaxRemains({
  model_remains: [{ current_interval_status: 3, current_weekly_status: 1, current_weekly_remaining_percent: 40 }],
}, 'cn', NOW);
assert.deepEqual(unlimited.fiveHour, { remainingPercent: null, resetsAt: null, unlimited: true });
assert.equal(unlimited.weekly?.remainingPercent, 40);

// A video entry first does not stand for the text plan.
const video = parseMinimaxRemains({
  model_remains: [
    { model_name: 'Hailuo-Video', current_interval_total_count: 5, current_interval_usage_count: 5 },
    { model_name: 'MiniMax-M*', current_interval_remaining_percent: 10, current_weekly_remaining_percent: 20 },
  ],
}, 'cn', NOW);
assert.equal(video.fiveHour?.remainingPercent, 10);

// Strings are not numbers (mcode reads only numbers).
assert.throws(() => parseMinimaxRemains({ model_remains: [{ current_interval_remaining_percent: '50' }] }, 'cn', NOW), /no Token Plan windows/);

// No Token Plan: 2062, or nothing in model_remains.
for (const body of [
  { model_remains: null, base_resp: { status_code: 2062, status_msg: 'no active token plan subscription' } },
  { model_remains: [], base_resp: { status_code: 0 } },
  { base_resp: { status_code: 0 } },
]) {
  const report = parseMinimaxRemains(body, 'cn', NOW);
  assert.equal(report.status, 'not-subscribed');
  assert.equal(report.fiveHour, null);
  assert.equal(report.weekly, null);
}
assert.throws(() => parseMinimaxRemains({ base_resp: { status_code: 1004, status_msg: 'x' } }, 'cn', NOW), /code 1004/);
assert.throws(() => parseMinimaxRemains('nope', 'cn', NOW), /invalid response/);
assert.throws(() => parseMinimaxRemains([], 'cn', NOW), /invalid response/);

async function main() {
  // ── sign-in files ───────────────────────────────────────────────────────────

  const dir = await mkdtemp(path.join(tmpdir(), 'aegis-minimax-plan-'));
  const authDir = (region: string) => path.join(dir, 'auth', 'prod', region, 'mcode-public');
  async function signIn(region: string, state: Record<string, unknown>, records: Record<string, unknown>) {
    await mkdir(authDir(region), { recursive: true });
    await writeFile(path.join(authDir(region), 'auth-state.json'), JSON.stringify({
      schemaVersion: 2, status: 'authenticated', storeKind: 'file', clientId: 'mcode-public', scopes: ['agent.default'],
      audience: 'agent-backend', buildEnv: 'prod', region, generation: 7, expiresAtMs: NOW + 60_000, ...state,
    }));
    await writeFile(path.join(authDir(region), 'auth.json'), JSON.stringify({ schemaVersion: 2, records }));
  }
  const record = (overrides: Record<string, unknown> = {}) => ({
    schemaVersion: 2, accessToken: TOKEN, refreshToken: 'refresh_SECRET', tokenType: 'Bearer', clientId: 'mcode-public',
    scopes: ['agent.default'], audience: 'agent-backend', expiresAtMs: NOW + 60_000, generation: 7, loginEpoch: 'x', ...overrides,
  });
  const key = (region: string, hash = 'h1') => `com.minimax.mcode.oauth.prod.${region}\0${hash}`;

  try {
    // Region: the saved preference for prod, else mainland China.
    assert.equal(await readMinimaxRegion(dir), 'cn', 'no preference file');
    await mkdir(path.join(dir, 'preferences'), { recursive: true });
    const prefs = path.join(dir, 'preferences', 'mcode-region.json');
    await writeFile(prefs, JSON.stringify({ version: 1, regions: { prod: 'en' }, updatedAtMs: NOW }));
    assert.equal(await readMinimaxRegion(dir), 'en');
    await writeFile(prefs, JSON.stringify({ version: 2, regions: { prod: 'en' } }));
    assert.equal(await readMinimaxRegion(dir), 'cn', 'unknown preference version');
    await writeFile(prefs, '{broken');
    assert.equal(await readMinimaxRegion(dir), 'cn', 'unreadable preference');
    await writeFile(prefs, JSON.stringify({ version: 1, regions: { prod: 'cn' }, updatedAtMs: NOW }));

    assert.deepEqual(await readMinimaxAccessToken(dir, 'cn', NOW), { kind: 'not-signed-in' }, 'no auth files');

    await signIn('cn', {}, { [key('cn')]: record() });
    assert.deepEqual(await readMinimaxAccessToken(dir, 'cn', NOW), { kind: 'ok', token: TOKEN });
    assert.deepEqual(await readMinimaxAccessToken(dir, 'en', NOW), { kind: 'not-signed-in' }, 'other region has no sign-in');
    assert.deepEqual(await readMinimaxAccessToken(dir, 'cn', NOW + 60_000), { kind: 'sign-in-expired' }, 'token past its expiry');

    await signIn('cn', { status: 'expired' }, { [key('cn')]: record() });
    assert.deepEqual(await readMinimaxAccessToken(dir, 'cn', NOW), { kind: 'sign-in-expired' });
    for (const status of ['anonymous', 'logging_out', 'logout_pending', 'error']) {
      await signIn('cn', { status }, { [key('cn')]: record() });
      assert.deepEqual(await readMinimaxAccessToken(dir, 'cn', NOW), { kind: 'not-signed-in' }, status);
    }
    await signIn('cn', { schemaVersion: 1, storeKind: 'os-keyring' }, {});
    assert.deepEqual(await readMinimaxAccessToken(dir, 'cn', NOW), { kind: 'not-signed-in' }, 'keyring sign-in is not read');
    await signIn('cn', {}, { [key('en')]: record(), [key('cn')]: record({ clientId: 'other' }) });
    assert.deepEqual(await readMinimaxAccessToken(dir, 'cn', NOW), { kind: 'not-signed-in' }, 'records of another region or client');

    // The state's generation picks the record; else the newest one.
    await signIn('cn', { generation: 9 }, {
      [key('cn', 'a')]: record({ accessToken: 'old', generation: 8 }),
      [key('cn', 'b')]: record({ accessToken: 'current', generation: 9 }),
      [key('cn', 'c')]: record({ accessToken: 'newer', generation: 10 }),
    });
    assert.deepEqual(await readMinimaxAccessToken(dir, 'cn', NOW), { kind: 'ok', token: 'current' });
    await signIn('cn', { generation: 99 }, {
      [key('cn', 'a')]: record({ accessToken: 'old', generation: 8 }),
      [key('cn', 'c')]: record({ accessToken: 'newer', generation: 10 }),
    });
    assert.deepEqual(await readMinimaxAccessToken(dir, 'cn', NOW), { kind: 'ok', token: 'newer' });

    // ── fetchMinimaxPlanUsage ─────────────────────────────────────────────────

    await signIn('cn', {}, { [key('cn')]: record() });
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const respond = (status: number, body: unknown) => async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), headers: init?.headers as Record<string, string> });
      return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    };
    const ok = { base_resp: { status_code: 0 }, model_remains: [{ current_interval_remaining_percent: 70, end_time: NOW + 5, current_weekly_remaining_percent: 90 }] };

    const live = await fetchMinimaxPlanUsage({ dataDir: dir, now: () => NOW, fetchImpl: respond(200, ok) as typeof fetch });
    assert.equal(live.status, 'ok');
    assert.equal(live.fiveHour?.remainingPercent, 70);
    assert.equal(calls[0].url, 'https://www.minimaxi.com/v1/api/openplatform/coding_plan/remains?business=Agent&device_platform=mcode');
    assert.equal(calls[0].headers.Authorization, `Bearer ${TOKEN}`);
    assert(!JSON.stringify(live).includes(TOKEN), 'the report never carries the token');

    // International sign-in goes to the international host.
    await writeFile(prefs, JSON.stringify({ version: 1, regions: { prod: 'en' }, updatedAtMs: NOW }));
    await signIn('en', {}, { [key('en')]: record() });
    calls.length = 0;
    const intl = await fetchMinimaxPlanUsage({ dataDir: dir, now: () => NOW, fetchImpl: respond(200, ok) as typeof fetch });
    assert.equal(intl.region, 'en');
    assert(calls[0].url.startsWith('https://platform.minimax.io/v1/api/openplatform/coding_plan/remains?'));
    await writeFile(prefs, JSON.stringify({ version: 1, regions: { prod: 'cn' }, updatedAtMs: NOW }));

    // No Token Plan.
    const none = await fetchMinimaxPlanUsage({
      dataDir: dir, now: () => NOW,
      fetchImpl: respond(200, { model_remains: null, base_resp: { status_code: 2062, status_msg: 'no active token plan subscription' } }) as typeof fetch,
    });
    assert.equal(none.status, 'not-subscribed');

    // A rejected token is an expired sign-in, not an error.
    for (const status of [401, 403]) {
      const rejected = await fetchMinimaxPlanUsage({ dataDir: dir, now: () => NOW, fetchImpl: respond(status, {}) as typeof fetch });
      assert.equal(rejected.status, 'sign-in-expired');
    }

    // Not signed in, or expired on disk: nothing is requested.
    calls.length = 0;
    await signIn('cn', { status: 'anonymous' }, {});
    assert.equal((await fetchMinimaxPlanUsage({ dataDir: dir, now: () => NOW, fetchImpl: respond(200, ok) as typeof fetch })).status, 'not-signed-in');
    await signIn('cn', {}, { [key('cn')]: record({ expiresAtMs: NOW - 1 }) });
    assert.equal((await fetchMinimaxPlanUsage({ dataDir: dir, now: () => NOW, fetchImpl: respond(200, ok) as typeof fetch })).status, 'sign-in-expired');
    assert.equal(calls.length, 0, 'no request without a usable token');

    // Failures throw, and no error message carries the token.
    await signIn('cn', {}, { [key('cn')]: record() });
    const failures: Array<[typeof fetch, RegExp]> = [
      [respond(500, {}) as typeof fetch, /HTTP 500/],
      [respond(200, '<html>') as typeof fetch, /invalid response/],
      [respond(200, { base_resp: { status_code: 1002, status_msg: 'rate limited' } }) as typeof fetch, /code 1002/],
      [(async () => { throw new TypeError('fetch failed'); }) as typeof fetch, /fetch failed/],
      [(async () => { throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }); }) as typeof fetch, /timed out/],
    ];
    for (const [fetchImpl, pattern] of failures) {
      await assert.rejects(fetchMinimaxPlanUsage({ dataDir: dir, now: () => NOW, fetchImpl }), (error: Error) => {
        assert.match(error.message, pattern);
        assert(!error.message.includes(TOKEN) && !error.message.includes('SECRET'), 'error message free of credentials');
        return true;
      });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

main().then(
  () => console.log('minimax-plan-usage: all assertions passed'),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
