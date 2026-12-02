import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  getAntigravityPlanUsage,
  invalidateAntigravityPlanUsageCache,
  parseAntigravityCreditsOutput,
  parseAntigravityUsageOutput,
} from '../../src/electron/libs/antigravity-plan-usage';

const fakeAgy = path.resolve(process.cwd(), 'scripts/fake-agy.mjs');

// 1. Pure parser tests against real agy 1.5.20 JSON payloads.
const realUsageJson = JSON.stringify({
  conversation_id: '',
  status: 'SUCCESS',
  response: 'Gemini Models\tWeekly Limit Remaining\t94%\t2026-12-08T06:19:16Z\n',
  duration_seconds: 0,
  num_turns: 0,
  command: {
    name: 'usage',
    data: {
      description: 'Within each group, models share a weekly limit and a 5-hour limit.',
      groups: [
        {
          name: 'Gemini Models',
          description: 'Models within this group: Gemini 4 Neon, Gemini 4 Carbon',
          buckets: [
            {
              id: 'gemini-weekly',
              name: 'Weekly Limit Remaining',
              description: 'Refreshes in 5 days.',
              window: 'weekly',
              remaining_fraction: 0.9438652992248535,
              reset_time: '2026-12-08T06:19:16Z',
            },
            {
              id: 'gemini-5h',
              name: 'Five Hour Limit Remaining',
              window: '5h',
              remaining_fraction: 0.9551271200180054,
              reset_time: '2026-12-02T08:03:54Z',
            },
          ],
        },
        {
          name: 'Claude and GPT models',
          description: 'Models within this group: Claude Opus 5.5',
          buckets: [
            {
              id: '3p-weekly',
              name: 'Weekly Limit Remaining',
              window: 'weekly',
              remaining_fraction: 1,
              reset_time: '1970-01-01T00:00:00Z',
            },
          ],
        },
      ],
    },
  },
});

const parsed = parseAntigravityUsageOutput(`I1201 warning line\n${realUsageJson}`);
assert.equal(parsed.description, 'Within each group, models share a weekly limit and a 5-hour limit.');
assert.equal(parsed.groups.length, 2);
assert.equal(parsed.groups[0].name, 'Gemini Models');
assert.equal(Math.round(parsed.groups[0].buckets[0].remainingPercent), 94);
assert.equal(parsed.groups[0].buckets[0].resetsAt, Date.parse('2026-12-08T06:19:16Z'));
assert.equal(parsed.groups[1].buckets[0].remainingPercent, 100);
assert.equal(parsed.groups[1].buckets[0].resetsAt, null, 'epoch 0 reset_time becomes null');

// Defensive clamping for floating-point noise around [0, 1] fractions.
const clampedParsed = parseAntigravityUsageOutput(JSON.stringify({
  status: 'SUCCESS',
  command: {
    name: 'usage',
    data: {
      groups: [
        {
          name: 'Gemini Models',
          buckets: [
            { id: 'over-one', window: 'weekly', remaining_fraction: 1.000001 },
            { id: 'below-zero', window: '5h', remaining_fraction: -0.05 },
          ],
        },
      ],
    },
  },
}));
assert.equal(clampedParsed.groups[0].buckets[0].remainingPercent, 100, 'fraction > 1 clamps to 100% rather than ~1%');
assert.equal(clampedParsed.groups[0].buckets[1].remainingPercent, 0, 'negative fraction clamps to 0%');

assert.throws(() => parseAntigravityUsageOutput('not json'), /invalid JSON/);
assert.throws(
  () => parseAntigravityUsageOutput(JSON.stringify({ status: 'ERROR', response: 'Not signed in' })),
  /Not signed in/
);

const credits = parseAntigravityCreditsOutput(JSON.stringify({
  status: 'SUCCESS',
  command: { name: 'credits', data: { remaining_credits: 42, upgrade_uri: 'https://antigravity.google/g1-upgrade' } },
}));
assert.deepEqual(credits, { remainingCredits: 42, upgradeUri: 'https://antigravity.google/g1-upgrade' });
assert.equal(parseAntigravityCreditsOutput('not json'), null);

// 2. End-to-end subprocess probe tests via scripts/fake-agy.mjs.
const prevPath = process.env.ANTIGRAVITY_CLI_PATH;
const prevApiKey = process.env.FAKE_AGY_USAGE_API_KEY;
const prevFail = process.env.FAKE_AGY_USAGE_FAIL;
const prevCredits = process.env.FAKE_AGY_CREDITS;
const prevCreditsFail = process.env.FAKE_AGY_CREDITS_FAIL;

async function main() {
  try {
    process.env.ANTIGRAVITY_CLI_PATH = fakeAgy;
    delete process.env.FAKE_AGY_USAGE_API_KEY;
    delete process.env.FAKE_AGY_USAGE_FAIL;
    delete process.env.FAKE_AGY_CREDITS_FAIL;
    process.env.FAKE_AGY_CREDITS = '15';
    invalidateAntigravityPlanUsageCache();

    const report = await getAntigravityPlanUsage(true);
    assert.equal(report.source, 'antigravity-cli');
    assert.equal(report.quotasAvailable, true);
    assert.equal(report.groups.length, 2);
    assert.equal(report.remainingCredits, 15);
    assert.equal(report.upgradeUri, 'https://antigravity.google/g1-upgrade');

    // Cached hit serves same timestamp without error even if CLI fails temporarily.
    process.env.FAKE_AGY_USAGE_FAIL = '1';
    const cachedReport = await getAntigravityPlanUsage(false);
    assert.equal(cachedReport.fetchedAt, report.fetchedAt);

    // Forced refresh after failure falls back to cached report.
    const fallbackReport = await getAntigravityPlanUsage(true);
    assert.equal(fallbackReport.fetchedAt, report.fetchedAt);

    // Without a cache, failure rejects.
    invalidateAntigravityPlanUsageCache();
    await assert.rejects(() => getAntigravityPlanUsage(true), /Authentication required/);

    // GEMINI_API_KEY exit code 2 returns quotasAvailable: false cleanly.
    delete process.env.FAKE_AGY_USAGE_FAIL;
    process.env.FAKE_AGY_USAGE_API_KEY = '1';
    const apiKeyReport = await getAntigravityPlanUsage(true);
    assert.equal(apiKeyReport.quotasAvailable, false);
    assert.deepEqual(apiKeyReport.groups, []);
    assert.equal(apiKeyReport.remainingCredits, null);

    // Credits failure does not fail the usage report.
    delete process.env.FAKE_AGY_USAGE_API_KEY;
    process.env.FAKE_AGY_CREDITS_FAIL = '1';
    invalidateAntigravityPlanUsageCache();
    const noCreditsReport = await getAntigravityPlanUsage(true);
    assert.equal(noCreditsReport.quotasAvailable, true);
    assert.equal(noCreditsReport.groups.length, 2);
    assert.equal(noCreditsReport.remainingCredits, null);

    // Invalidating while a probe is in flight starts a fresh request and prevents
    // the stale completion from overwriting the fresh cached report.
    delete process.env.FAKE_AGY_CREDITS_FAIL;
    invalidateAntigravityPlanUsageCache();
    const gateDir = mkdtempSync(path.join(tmpdir(), 'aegis-agy-usage-gate-'));
    try {
      const readyFile = path.join(gateDir, 'ready');
      const gateFile = path.join(gateDir, 'go');
      process.env.FAKE_AGY_CREDITS = '10';
      process.env.FAKE_AGY_USAGE_READY = readyFile;
      process.env.FAKE_AGY_USAGE_GATE = gateFile;

      const stalePromise = getAntigravityPlanUsage(true);
      const deadline = Date.now() + 5000;
      while (!existsSync(readyFile)) {
        if (Date.now() > deadline) throw new Error('Timed out waiting for gated fake agy probe');
        await new Promise((resolve) => setTimeout(resolve, 10));
      }

      delete process.env.FAKE_AGY_USAGE_READY;
      delete process.env.FAKE_AGY_USAGE_GATE;
      process.env.FAKE_AGY_CREDITS = '99';
      invalidateAntigravityPlanUsageCache();

      const freshReport = await getAntigravityPlanUsage(true);
      assert.equal(freshReport.remainingCredits, 99, 'post-invalidation caller must not join stale inflight');

      writeFileSync(gateFile, 'go');
      const staleReport = await stalePromise;
      assert.equal(staleReport.remainingCredits, 10);

      const cachedAfterStale = await getAntigravityPlanUsage(false);
      assert.equal(cachedAfterStale.remainingCredits, 99, 'stale completion must not overwrite fresh cache');
      assert.equal(cachedAfterStale.fetchedAt, freshReport.fetchedAt);
    } finally {
      delete process.env.FAKE_AGY_USAGE_READY;
      delete process.env.FAKE_AGY_USAGE_GATE;
      rmSync(gateDir, { recursive: true, force: true });
    }
  } finally {
    invalidateAntigravityPlanUsageCache();
    if (prevPath === undefined) delete process.env.ANTIGRAVITY_CLI_PATH; else process.env.ANTIGRAVITY_CLI_PATH = prevPath;
    if (prevApiKey === undefined) delete process.env.FAKE_AGY_USAGE_API_KEY; else process.env.FAKE_AGY_USAGE_API_KEY = prevApiKey;
    if (prevFail === undefined) delete process.env.FAKE_AGY_USAGE_FAIL; else process.env.FAKE_AGY_USAGE_FAIL = prevFail;
    if (prevCredits === undefined) delete process.env.FAKE_AGY_CREDITS; else process.env.FAKE_AGY_CREDITS = prevCredits;
    if (prevCreditsFail === undefined) delete process.env.FAKE_AGY_CREDITS_FAIL; else process.env.FAKE_AGY_CREDITS_FAIL = prevCreditsFail;
  }

  console.log('antigravity-plan-usage: all assertions passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
