import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  fetchMinimaxPlanUsage,
  mergeMinimaxAccounts,
  parseMinimaxMembership,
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
  tier: null,
  expiresAt: null,
  credits: null,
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
  // ── parseMinimaxMembership / mergeMinimaxAccounts ──────────────────────────

const membership = parseMinimaxMembership({
  has_token_plan: true, op_group_id: ' grp-1 ', token_plan_tier: 'plus', token_plan_expires_at: Math.floor(NOW / 1000),
  op_credit_summary: { total_remaining_amount: '54380.638999999996', purchased_remaining_amount: '53393.179', free_remaining_amount: '987.46' },
  opcredit_balance: 1, base_resp: { status_code: 0 },
});
assert.deepEqual(membership, {
  hasTokenPlan: true, opGroupId: 'grp-1', tier: 'plus', expiresAt: NOW,
  credits: { remaining: '54380.638999999996', purchased: '53393.179', free: '987.46' },
}, 'the credit summary wins over opcredit_balance; seconds become ms');
assert.deepEqual(parseMinimaxMembership({ data: { has_token_plan: false, opcredit_balance: 53393 } }), {
  hasTokenPlan: false, opGroupId: null, tier: null, expiresAt: null, credits: { remaining: '53393', purchased: null, free: null },
}, 'fields under data, and the bare balance figure');
assert.deepEqual(parseMinimaxMembership({ opcredit_balance: '1,234.5' }).credits, { remaining: '1234.5', purchased: null, free: null });
assert.equal(parseMinimaxMembership({ op_credit_summary: { total_remaining_amount: 'lots' } }).credits, null, 'a figure that is not a number is no credits');
assert.equal(parseMinimaxMembership({ opcredit_balance: -5 }).credits, null);
assert.equal(parseMinimaxMembership({ has_token_plan: 'yes' }).hasTokenPlan, undefined, 'only a boolean says');
assert.equal(parseMinimaxMembership(null).credits, null);
assert.equal(parseMinimaxMembership({ token_plan_expires_at: 0 }).expiresAt, null);

const fromWorkspace = parseMinimaxMembership({ has_token_plan: false, op_group_id: 'personal', opcredit_balance: 10 });
const fromMembership = parseMinimaxMembership({ has_token_plan: true, op_group_id: 'other', token_plan_tier: 'max', op_credit_summary: { total_remaining_amount: '11.5' } });
assert.deepEqual(mergeMinimaxAccounts(fromWorkspace, fromMembership), {
  hasTokenPlan: true, opGroupId: 'personal', tier: 'max', expiresAt: null, credits: { remaining: '11.5', purchased: null, free: null },
}, 'a plan named by either counts; the personal group; the membership figures win');
assert.equal(mergeMinimaxAccounts(parseMinimaxMembership({}), parseMinimaxMembership({ has_token_plan: false })).hasTokenPlan, false);
assert.equal('hasTokenPlan' in mergeMinimaxAccounts(parseMinimaxMembership({}), parseMinimaxMembership({})), false);
assert.deepEqual(mergeMinimaxAccounts(fromWorkspace, parseMinimaxMembership({})).credits, { remaining: '10', purchased: null, free: null });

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
    type Endpoint = 'extra' | 'membership' | 'remains';
    type Reply = { status?: number; body?: unknown; throws?: Error };
    const calls: Array<{ endpoint: Endpoint; url: string; method: string; headers: Record<string, string>; body: unknown }> = [];
    const server = (replies: Partial<Record<Endpoint, Reply>>) => (async (url: string | URL | Request, init?: RequestInit) => {
      const pathname = new URL(String(url)).pathname;
      const endpoint: Endpoint = pathname.endsWith('/get_user_extra_info') ? 'extra' : pathname.endsWith('/get_membership_info') ? 'membership' : 'remains';
      calls.push({ endpoint, url: String(url), method: init?.method ?? 'GET', headers: init?.headers as Record<string, string>, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const reply = replies[endpoint];
      if (!reply) throw new Error(`unexpected ${endpoint} request`);
      if (reply.throws) throw reply.throws;
      const body = reply.body ?? {};
      return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: reply.status ?? 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    const workspaces = (hasPlan: boolean | undefined, extra: Record<string, unknown> = {}) => ({ body: {
      workspaces: [
        { workspace_id: 7, workspace_type: 1, op_group_id: 'grp-team', has_token_plan: true },
        { workspace_id: 42, workspace_type: 0, op_group_id: 'grp-personal', opcredit_balance: 99, ...(hasPlan === undefined ? {} : { has_token_plan: hasPlan }), ...extra },
      ],
      base_resp: { status_code: 0, status_msg: 'success' },
    } });
    const member = (fields: Record<string, unknown>) => ({ body: { ...fields, base_resp: { status_code: 0, status_msg: 'success' } } });
    const credits = { op_credit_summary: { total_remaining_amount: '54380.638999999996', purchased_remaining_amount: '53393.179', free_remaining_amount: '987.46' } };
    const quota = { body: { base_resp: { status_code: 0 }, model_remains: [{ current_interval_remaining_percent: 70, end_time: NOW + 5, current_weekly_remaining_percent: 90 }] } };
    const noPlan = { body: { model_remains: null, base_resp: { status_code: 2062, status_msg: 'no active token plan subscription' } } };
    const run = (replies: Partial<Record<Endpoint, Reply>>) => {
      calls.length = 0;
      return fetchMinimaxPlanUsage({ dataDir: dir, now: () => NOW, fetchImpl: server(replies) });
    };

    // A Token Plan and credits: the personal workspace, its membership, then its quota.
    const both = await run({ extra: workspaces(true), membership: member({ has_token_plan: true, token_plan_tier: 'plus', token_plan_expires_at: NOW + 86_400_000, ...credits }), remains: quota });
    assert.deepEqual(both, {
      source: 'minimax-token-plan', fetchedAt: NOW, status: 'ok', region: 'cn',
      fiveHour: { remainingPercent: 70, resetsAt: NOW + 5, unlimited: false },
      weekly: { remainingPercent: 90, resetsAt: null, unlimited: false },
      tier: 'plus', expiresAt: NOW + 86_400_000,
      credits: { remaining: '54380.638999999996', purchased: '53393.179', free: '987.46' },
    });
    assert.deepEqual(calls.map((call) => [call.endpoint, call.method, call.body]), [
      ['extra', 'POST', {}],
      ['membership', 'POST', { workspace_id: 42 }],
      ['remains', 'GET', undefined],
    ]);
    assert.equal(calls[0].url, 'https://agent.minimaxi.com/matrix/api/v1/user/get_user_extra_info');
    assert.equal(calls[1].url, 'https://agent.minimaxi.com/matrix/api/v1/commerce/get_membership_info');
    assert.equal(calls[2].url, 'https://www.minimaxi.com/v1/api/openplatform/coding_plan/remains?business=Agent&device_platform=mcode');
    assert.equal(calls[2].headers['X-Group-Id'], 'grp-personal', 'the quota of the personal workspace');
    for (const call of calls) {
      assert.equal(call.headers.Authorization, `Bearer ${TOKEN}`);
      assert(!Object.keys(call.headers).some((name) => /^(yy|x-signature|x-timestamp)$/i.test(name)), 'no signature headers');
    }
    assert(!JSON.stringify(both).includes(TOKEN), 'the report never carries the token');

    // Credits only: no Token Plan, so no quota request.
    const creditsOnly = await run({ extra: workspaces(false), membership: member({ has_token_plan: false, ...credits }) });
    assert.equal(creditsOnly.status, 'not-subscribed');
    assert.equal(creditsOnly.credits?.remaining, '54380.638999999996');
    assert.equal(creditsOnly.fiveHour, null);
    assert.deepEqual(calls.map((call) => call.endpoint), ['extra', 'membership'], 'mcode asks no quota of an account without a plan');

    // Neither: zero credits and no plan.
    const neither = await run({ extra: workspaces(false, { opcredit_balance: 0 }), membership: member({ has_token_plan: false, op_credit_summary: { total_remaining_amount: '0', purchased_remaining_amount: '0', free_remaining_amount: '0' } }) });
    assert.equal(neither.status, 'not-subscribed');
    assert.deepEqual(neither.credits, { remaining: '0', purchased: '0', free: '0' });

    // Not said either way: the quota decides.
    const unknown = await run({ extra: workspaces(undefined), membership: member({}), remains: noPlan });
    assert.equal(unknown.status, 'not-subscribed');
    assert.equal(unknown.credits?.remaining, '99', 'the workspace list figure when the membership has none');
    assert.equal(calls.at(-1)?.endpoint, 'remains');

    // The workspace list failing: the membership of the default workspace.
    const fallback = await run({ extra: { status: 502 }, membership: member({ has_token_plan: false, opcredit_balance: 12 }) });
    assert.deepEqual(calls.map((call) => [call.endpoint, call.body]), [['extra', {}], ['membership', {}]]);
    assert.equal(fallback.credits?.remaining, '12');
    // No personal workspace listed: the same.
    await run({ extra: { body: { workspaces: [{ workspace_id: 7, workspace_type: 1 }], base_resp: { status_code: 0 } } }, membership: member({ has_token_plan: false }) });
    assert.deepEqual(calls.map((call) => [call.endpoint, call.body]), [['extra', {}], ['membership', {}]]);
    // The membership failing: what the workspace list said.
    const listed = await run({ extra: workspaces(false), membership: { body: { base_resp: { status_code: 1004, status_msg: 'busy' } } } });
    assert.equal(listed.status, 'not-subscribed');
    assert.equal(listed.credits?.remaining, '99');

    // Both account endpoints down: the token's own quota, credits unknown.
    const accountDown = await run({ extra: { status: 500 }, membership: { throws: new TypeError('fetch failed') }, remains: quota });
    assert.equal(accountDown.status, 'ok');
    assert.equal(accountDown.credits, null);
    assert.equal(calls.at(-1)?.headers['X-Group-Id'], undefined, 'no group without the account');

    // A refused sign-in on any request is an expired sign-in, not an error.
    for (const replies of [
      { extra: { status: 401 } },
      { extra: { body: { statusInfo: { code: 1000048, message: 'login expired' } } } },
      { extra: workspaces(true), membership: { status: 403 } },
      { extra: workspaces(true), membership: member({ has_token_plan: true }), remains: { status: 401 } },
    ] as Array<Partial<Record<Endpoint, Reply>>>) {
      const rejected = await run(replies);
      assert.equal(rejected.status, 'sign-in-expired');
      assert.equal(rejected.credits, null);
    }

    // International sign-in goes to the international hosts.
    await writeFile(prefs, JSON.stringify({ version: 1, regions: { prod: 'en' }, updatedAtMs: NOW }));
    await signIn('en', {}, { [key('en')]: record() });
    const intl = await run({ extra: workspaces(true), membership: member({ has_token_plan: true }), remains: quota });
    assert.equal(intl.region, 'en');
    assert(calls[0].url.startsWith('https://agent.minimax.io/matrix/api/v1/user/get_user_extra_info'));
    assert(calls[2].url.startsWith('https://platform.minimax.io/v1/api/openplatform/coding_plan/remains?'));
    await writeFile(prefs, JSON.stringify({ version: 1, regions: { prod: 'cn' }, updatedAtMs: NOW }));

    // Not signed in, or expired on disk: nothing is requested.
    await signIn('cn', { status: 'anonymous' }, {});
    assert.equal((await run({})).status, 'not-signed-in');
    await signIn('cn', {}, { [key('cn')]: record({ expiresAtMs: NOW - 1 }) });
    assert.equal((await run({})).status, 'sign-in-expired');
    assert.equal(calls.length, 0, 'no request without a usable token');

    // A plan whose quota cannot be read fails the read, and no error message carries the token.
    await signIn('cn', {}, { [key('cn')]: record() });
    const plan = { extra: workspaces(true), membership: member({ has_token_plan: true, ...credits }) };
    const failures: Array<[Partial<Record<Endpoint, Reply>>, RegExp]> = [
      [{ ...plan, remains: { status: 500 } }, /HTTP 500/],
      [{ ...plan, remains: { body: '<html>' } }, /invalid response/],
      [{ ...plan, remains: { body: { base_resp: { status_code: 1002, status_msg: 'rate limited' } } } }, /code 1002/],
      [{ ...plan, remains: { throws: new TypeError('fetch failed') } }, /fetch failed/],
      [{ ...plan, remains: { throws: Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }) } }, /timed out/],
      [{ extra: { status: 500 }, membership: { status: 500 }, remains: { status: 503 } }, /HTTP 503/],
    ];
    for (const [replies, pattern] of failures) {
      await assert.rejects(run(replies), (error: Error) => {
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
