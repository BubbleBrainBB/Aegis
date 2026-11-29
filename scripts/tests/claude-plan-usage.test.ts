import assert from 'node:assert/strict';
import { createClaudePlanUsageLoader, sanitizeStderrTail } from '../../src/electron/libs/claude-plan-usage';
import type { ClaudePlanUsageReport } from '../../src/shared/types';

function makeReport(fetchedAt: number, utilization: number): ClaudePlanUsageReport {
  return {
    source: 'claude-agent-sdk',
    fetchedAt,
    subscriptionType: 'max',
    rateLimitsAvailable: true,
    fiveHour: { utilization, resetsAt: fetchedAt + 3_600_000 },
    sevenDay: { utilization: 10, resetsAt: fetchedAt + 86_400_000 },
    sevenDayOpus: null,
    sevenDaySonnet: null,
    modelScoped: [],
    extraUsage: null,
  };
}

async function main() {
  let clock = 1_000_000;
  let calls = 0;
  let mode: 'ok' | 'fail' = 'ok';
  let utilization = 15;

  const loader = createClaudePlanUsageLoader(
    async () => {
      calls++;
      if (mode === 'fail') {
        throw new Error('HTTP 429 rate limited');
      }
      return makeReport(clock, utilization);
    },
    {
      ttlMs: 180_000,
      failureBackoffMs: 120_000,
      now: () => clock,
      onError: () => {},
    },
  );

  // Initial load succeeds and is not marked stale.
  const first = await loader.get();
  assert.equal(calls, 1);
  assert.equal(first.fiveHour?.utilization, 15);
  assert.equal(first.stale, undefined);

  // Re-reading within the 3-minute TTL serves the healthy cached report without re-probing.
  clock += 120_000;
  const cachedHealthy = await loader.get();
  assert.equal(calls, 1, 'within TTL reuses cached report');
  assert.equal(cachedHealthy.stale, undefined, 'healthy cached report is not marked stale');

  // After TTL expires, a failed probe falls back to the cached report and flags stale + error.
  clock += 60_001;
  mode = 'fail';
  const staleFallback = await loader.get();
  assert.equal(calls, 2);
  assert.equal(staleFallback.fiveHour?.utilization, 15);
  assert.equal(staleFallback.stale, true, 'failed refresh marks cached fallback as stale');
  assert.equal(staleFallback.staleError, 'HTTP 429 rate limited');

  // Within failure backoff, repeated polls do not hammer the probe again.
  clock += 60_000;
  const backedOff = await loader.get();
  assert.equal(calls, 2, 'failure backoff avoids hammering the probe');
  assert.equal(backedOff.stale, true);
  assert.equal(backedOff.staleError, 'HTTP 429 rate limited');

  // After backoff passes and the probe recovers, stale is cleared.
  clock += 60_001;
  mode = 'ok';
  utilization = 22;
  const recovered = await loader.get();
  assert.equal(calls, 3);
  assert.equal(recovered.fiveHour?.utilization, 22);
  assert.equal(recovered.stale, undefined);
  assert.equal(recovered.staleError, undefined);

  // force=true bypasses TTL and queries immediately.
  utilization = 30;
  const forced = await loader.get(true);
  assert.equal(calls, 4);
  assert.equal(forced.fiveHour?.utilization, 30);

  // With no cached report, an initial failure still rejects.
  loader.reset();
  mode = 'fail';
  await assert.rejects(() => loader.get(), /HTTP 429 rate limited/);

  // reset() while a probe is in flight prevents the stale completion from repopulating cache.
  let resolveStale!: (report: ClaudePlanUsageReport) => void;
  let resolveFresh!: (report: ClaudePlanUsageReport) => void;
  let raceCalls = 0;
  const raceLoader = createClaudePlanUsageLoader(
    () => {
      raceCalls++;
      return new Promise<ClaudePlanUsageReport>((resolve) => {
        if (raceCalls === 1) resolveStale = resolve;
        else resolveFresh = resolve;
      });
    },
    { ttlMs: 180_000, now: () => clock },
  );
  const preReset = raceLoader.get();
  raceLoader.reset();
  const postReset = raceLoader.get();
  assert.equal(raceCalls, 2, 'reset() allows a fresh probe without joining the stale in-flight one');
  resolveStale(makeReport(clock, 99));
  await preReset;
  resolveFresh(makeReport(clock, 12));
  await postReset;
  const afterRace = await raceLoader.get();
  assert.equal(afterRace.fiveHour?.utilization, 12, 'stale pre-reset probe did not clobber cache');
  assert.equal(raceCalls, 2);

  // sanitizeStderrTail strips ANSI escapes, collapses whitespace, and caps length.
  assert.equal(sanitizeStderrTail('\x1b[31mError:\x1b[0m  rate\n\tlimited  '), 'Error: rate limited');
  const longStderr = 'x'.repeat(200);
  const capped = sanitizeStderrTail(longStderr, 20);
  assert.equal(capped.length, 20);
  assert.ok(capped.startsWith('…'));

  console.log('claude-plan-usage: all assertions passed');
}

void main();
