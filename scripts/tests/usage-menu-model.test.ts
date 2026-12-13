import assert from 'node:assert/strict';
import {
  antigravityPlan, claudePlan, codexPlan, deepseekPlan, devinPlan, formatMinimaxCredits, formatReset, formatTier, formatTokens, grokPlan, minimaxPlan, qoderPlan, reportTokens, usageTone,
} from '../../src/ui/utils/usage-menu-model';
import type { AntigravityPlanUsageReport, ClaudePlanUsageReport, CodexRateLimitReport, DeepseekBalanceReport, DevinPlanUsageReport, GrokPlanUsageReport, MinimaxPlanUsageReport, QoderPlanUsageReport, ClaudeUsageReport } from '../../src/ui/types';

// Claude: 5-hour and weekly windows, tier from the subscription; API accounts have no plan.
const claude = {
  rateLimitsAvailable: true, subscriptionType: 'max',
  fiveHour: { utilization: 28, resetsAt: 1_800_000_000 }, sevenDay: { utilization: 62, resetsAt: null },
} as ClaudePlanUsageReport;
assert.deepEqual(claudePlan(claude), {
  tier: 'Max',
  windows: [
    { label: '5-hour', remaining: 72, resetsAt: 1_800_000_000_000 },
    { label: 'Weekly', remaining: 38, resetsAt: null },
  ],
}, 'second timestamps become ms');
assert.equal(claudePlan({ ...claude, rateLimitsAvailable: false }), null, 'API accounts do not get invented plan quotas');
assert.equal(claudePlan({ ...claude, fiveHour: null, sevenDay: null }), null);
assert.equal(claudePlan({ ...claude, fiveHour: { utilization: 100, resetsAt: null }, sevenDay: null })?.windows[0].remaining, 0, 'exhausted quotas stay visible');
assert.equal(claudePlan({ ...claude, subscriptionType: null })?.tier, null);

// Devin: daily and weekly quota windows come from the CLI's account-status cache.
const devin = {
  source: 'devin-cli-cache', fetchedAt: 1, subscriptionTier: 'Pro',
  daily: { remainingPercent: 80, resetsAt: 1_800_000_000 },
  weekly: { remainingPercent: 0, resetsAt: null },
} as DevinPlanUsageReport;
assert.deepEqual(devinPlan(devin), {
  tier: 'Pro',
  windows: [
    { label: 'Daily', remaining: 80, resetsAt: 1_800_000_000_000 },
    { label: 'Weekly', remaining: 0, resetsAt: null },
  ],
});
assert.equal(devinPlan(null), null);
assert.equal(devinPlan({ ...devin, daily: { remainingPercent: null, resetsAt: null }, weekly: { remainingPercent: null, resetsAt: null } }), null);

// MiniMax Code: the Token Plan's 5-hour and weekly windows, then the credits left; unlimited windows, zero credits and no plan are nothing.
const minimax: MinimaxPlanUsageReport = {
  source: 'minimax-token-plan', fetchedAt: 1, status: 'ok', region: 'cn',
  fiveHour: { remainingPercent: 62, resetsAt: 1_800_000_000_000, unlimited: false },
  weekly: { remainingPercent: 9, resetsAt: null, unlimited: false },
  tier: null, expiresAt: null, credits: null,
};
assert.deepEqual(minimaxPlan(minimax), {
  tier: 'Token Plan',
  windows: [
    { label: '5-hour', remaining: 62, resetsAt: 1_800_000_000_000 },
    { label: 'Weekly', remaining: 9, resetsAt: null },
  ],
});
assert.equal(minimaxPlan({ ...minimax, tier: 'plus' })?.tier, 'Plus', 'the plan tier when MiniMax names one');
assert.deepEqual(minimaxPlan({ ...minimax, fiveHour: { remainingPercent: null, resetsAt: null, unlimited: true } })?.windows.map((w) => w.label), ['Weekly']);
assert.deepEqual(minimaxPlan({ ...minimax, fiveHour: null })?.windows.map((w) => w.label), ['Weekly'], 'a plan without a 5-hour window');
assert.equal(minimaxPlan({ ...minimax, fiveHour: { remainingPercent: null, resetsAt: null, unlimited: true }, weekly: { remainingPercent: null, resetsAt: null, unlimited: true } }), null);

const credits = { remaining: '54380.638999999996', purchased: '53393.179', free: '987.46' };
const creditsLine = { label: 'Credits', amount: '54,380', value: '54,380 credits', detail: '53,393 purchased, 987 free', available: true, remaining: null, reference: null };
assert.deepEqual(minimaxPlan({ ...minimax, status: 'not-subscribed', fiveHour: null, weekly: null, credits }), {
  tier: null, windows: [], balances: [creditsLine],
}, 'credits alone are a plan row: whole credits, as mcode shows them');
assert.deepEqual(minimaxPlan({ ...minimax, credits }), {
  tier: 'Token Plan', windows: minimaxPlan(minimax)!.windows, balances: [creditsLine],
}, 'a Token Plan and credits together');
assert.deepEqual(minimaxPlan({ ...minimax, status: 'not-subscribed', fiveHour: null, weekly: null, credits: { remaining: '12', purchased: null, free: null } })?.balances?.[0].detail, null);
for (const remaining of ['0', '0.000']) {
  assert.equal(minimaxPlan({ ...minimax, status: 'not-subscribed', fiveHour: null, weekly: null, credits: { remaining, purchased: '0', free: '0' } }), null, `${remaining} credits and no plan is nothing`);
  assert.equal(minimaxPlan({ ...minimax, credits: { remaining, purchased: null, free: null } })?.balances, undefined, 'zero credits beside a plan are not shown');
}
for (const status of ['not-signed-in', 'sign-in-expired', 'not-subscribed'] as const) {
  assert.equal(minimaxPlan({ ...minimax, status, fiveHour: null, weekly: null }), null, status);
}
assert.equal(minimaxPlan({ ...minimax, status: 'sign-in-expired', fiveHour: null, weekly: null, credits }), null, 'no sign-in shows no stale credits');
assert.equal(minimaxPlan(null), null);
assert.equal(formatMinimaxCredits('54380.638999999996'), '54,380');
assert.equal(formatMinimaxCredits('1234567'), '1,234,567');
assert.equal(formatMinimaxCredits('987.46'), '987');
assert.equal(formatMinimaxCredits('0.4'), '<1');
assert.equal(formatMinimaxCredits('0'), '0');
assert.equal(formatMinimaxCredits('007'), '7');
assert.equal(formatMinimaxCredits('n/a'), '0');

// Codex: the main bucket's windows, labelled by their real duration.
const codex = { fetchedAt: 1, rateLimits: null, rateLimitsByLimitId: { codex: {
  planType: 'plus',
  primary: { usedPercent: 15, remainingPercent: 85, windowDurationMins: 300, resetsAt: null },
  secondary: { usedPercent: 36, remainingPercent: 64, windowDurationMins: 10080, resetsAt: null },
} } } as unknown as CodexRateLimitReport;
assert.deepEqual(codexPlan(codex)?.windows.map((w) => [w.label, w.remaining]), [['5-hour', 85], ['Weekly', 64]]);
assert.equal(codexPlan(codex)?.tier, 'Plus');
// A single weekly primary appears both directly and by id, with no separate premium bucket.
const weekly = { ...codex.rateLimitsByLimitId.codex, limitId: 'codex', secondary: null,
  primary: { usedPercent: 71, remainingPercent: 29, windowDurationMins: 10080, resetsAt: null } };
assert.deepEqual(codexPlan({ ...codex, rateLimits: weekly, rateLimitsByLimitId: { codex: weekly } })?.windows,
  [{ label: 'Weekly', remaining: 29, resetsAt: null }]);
const exhausted = { ...codex, rateLimitsByLimitId: { codex: { ...codex.rateLimitsByLimitId.codex, primary: { usedPercent: 110, remainingPercent: -10, windowDurationMins: 60, resetsAt: null }, secondary: null } } };
assert.deepEqual(codexPlan(exhausted)?.windows, [{ label: '1-hour', remaining: 0, resetsAt: null }], 'actual window, clamped');
assert.equal(codexPlan({ ...codex, rateLimitsByLimitId: {} }), null);

// Grok and Qoder: one window each; a tier that is already a name passes through.
assert.deepEqual(grokPlan({ creditUsagePercent: 10, subscriptionTier: 'SuperGrok', currentPeriod: { type: 'USAGE_PERIOD_TYPE_WEEKLY', startsAt: null, endsAt: 1_900_000_000_000 } } as GrokPlanUsageReport),
  { tier: 'SuperGrok', windows: [{ label: 'Weekly', remaining: 90, resetsAt: 1_900_000_000_000 }] });
assert.equal(grokPlan({ creditUsagePercent: null } as GrokPlanUsageReport), null);
assert.deepEqual(qoderPlan({ totalUsagePercentage: null, userQuota: { percentage: 40 }, userType: 'pro', expiresAt: null } as unknown as QoderPlanUsageReport),
  { tier: 'Pro', windows: [{ label: 'Quota', remaining: 60, resetsAt: null }] });
assert.equal(qoderPlan(null), null);
assert.equal(formatTier('claude_max'), 'Claude Max');
assert.equal(formatTier('  '), null);

// Tone thresholds.
assert.deepEqual([100, 60, 59, 25, 24, 0].map(usageTone), ['ok', 'ok', 'watch', 'watch', 'low', 'low']);

// Reset times: relative within a day, weekday within a week, date beyond.
const now = new Date('2026-10-20T10:00:00').getTime();
assert.equal(formatReset(null, now), null);
assert.equal(formatReset(now + 30_000, now), 'now');
assert.equal(formatReset(now + 14 * 60_000, now), 'in 14m');
assert.equal(formatReset(now + (2 * 60 + 14) * 60_000, now), 'in 2h 14m');
assert.equal(formatReset(new Date('2026-10-22T09:00:00').getTime(), now), 'Thu 09:00');
assert.equal(formatReset(new Date('2026-11-01T00:00:00').getTime(), now), 'Nov 1');

// DeepSeek Harness: the API balance, one line per currency; anything else leaves it to the token ledger.
const balance = (patch: Partial<DeepseekBalanceReport>): DeepseekBalanceReport => ({
  source: 'deepseek-api', fetchedAt: 1, status: 'ok', isAvailable: true,
  balances: [{ currency: 'CNY', totalBalance: '110.00', grantedBalance: '10.00', toppedUpBalance: '100.00', remainingPercent: 54.6, referenceBalance: '200.00' }],
  ...patch,
});
assert.deepEqual(deepseekPlan(balance({})), {
  tier: 'CNY', windows: [],
  balances: [{ label: 'Balance', amount: '110.00', value: '110.00 CNY', detail: 'granted 10.00, topped up 100.00', available: true, remaining: 55, reference: '200.00 CNY' }],
}, 'one currency is the badge; the share left is of the balance when it last rose');
const overdrawn = deepseekPlan(balance({ isAvailable: false, balances: [{ currency: 'CNY', totalBalance: '-0.16', grantedBalance: '0.00', toppedUpBalance: '-0.16', remainingPercent: 0, referenceBalance: '-0.16' }] }));
assert.deepEqual(overdrawn?.balances, [{ label: 'Balance', amount: '-0.16', value: '-0.16 CNY', detail: 'granted 0.00, topped up -0.16', available: false, remaining: 0, reference: null }],
  'an account first seen overdrawn is empty, with no full mark to quote');
const several = deepseekPlan(balance({
  isAvailable: false,
  balances: [
    { currency: 'CNY', totalBalance: '-0.16', grantedBalance: null, toppedUpBalance: null, remainingPercent: 0, referenceBalance: '-0.16' },
    { currency: 'USD', totalBalance: '0.00', grantedBalance: '0.00', toppedUpBalance: null, remainingPercent: null, referenceBalance: null },
  ],
}));
assert.equal(several?.tier, null, 'several currencies label their own lines');
assert.deepEqual(several?.balances, [
  { label: 'CNY', amount: '-0.16', value: '-0.16 CNY', detail: null, available: false, remaining: 0, reference: null },
  { label: 'USD', amount: '0.00', value: '0.00 USD', detail: 'granted 0.00', available: false, remaining: null, reference: null },
], 'an exhausted account keeps its row and is marked');
for (const status of ['no-key', 'unsupported', 'unauthorized', 'unavailable'] as const) {
  assert.equal(deepseekPlan(balance({ status, balances: [] })), null, `${status} has no balance row`);
}
assert.equal(deepseekPlan(balance({ balances: [] })), null);
assert.equal(deepseekPlan(null), null);
assert.equal(deepseekPlan([] as unknown as DeepseekBalanceReport), null, 'a malformed bridge answer is not a balance');

// Antigravity: primary Gemini group ordered 5-hour then Weekly; API-key accounts have no plan.
const antigravity: AntigravityPlanUsageReport = {
  source: 'antigravity-cli',
  fetchedAt: 1,
  quotasAvailable: true,
  description: null,
  groups: [
    {
      name: 'Gemini Models',
      description: 'Models within this group: Gemini 4 Neon',
      buckets: [
        { id: 'gemini-weekly', name: 'Weekly Limit Remaining', description: null, window: 'weekly', remainingPercent: 94.4, resetsAt: 1_800_000_000_000 },
        { id: 'gemini-5h', name: 'Five Hour Limit Remaining', description: null, window: '5h', remainingPercent: 95.5, resetsAt: 1_799_000_000_000 },
      ],
    },
    {
      name: 'Claude and GPT models',
      description: null,
      buckets: [
        { id: '3p-weekly', name: 'Weekly Limit Remaining', description: null, window: 'weekly', remainingPercent: 100, resetsAt: null },
      ],
    },
  ],
  remainingCredits: 0,
  upgradeUri: null,
};
assert.deepEqual(antigravityPlan(antigravity), {
  tier: null,
  windows: [
    { label: '5-hour', remaining: 96, resetsAt: 1_799_000_000_000 },
    { label: 'Weekly', remaining: 94, resetsAt: 1_800_000_000_000 },
  ],
}, '5-hour comes before Weekly and rounds to integer percent');
assert.equal(antigravityPlan({ ...antigravity, quotasAvailable: false, groups: [] }), null, 'API-key sessions have no plan');
assert.equal(antigravityPlan({ ...antigravity, groups: [] }), null);
assert.equal(antigravityPlan(null), null);
assert.equal(antigravityPlan([] as unknown as AntigravityPlanUsageReport), null, 'malformed answer is ignored');

// Tokens use the daily series, as the detail page does.
const usage = { totals: { sessionCount: 2, totalTokens: 999 }, daily: [{ date: '2026-09-20', totalTokens: 1200000 }] } as ClaudeUsageReport;
assert.deepEqual(reportTokens(usage), { tokens: 1200000, sessions: 2 });
assert.deepEqual(reportTokens(null), { tokens: 0, sessions: 0 });
assert.equal(formatTokens(118_500_000), '118.5M');
assert.equal(formatTokens(1_500_000), '1.5M');
console.log('usage-menu-model: all assertions passed');
