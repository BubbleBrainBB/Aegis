import assert from 'node:assert/strict';
import { createPlanUsageCache } from '../../src/ui/utils/plan-usage-cache';

async function main() {
  let now = 1_000;
  let calls = 0;
  type Report = { fetchedAt: number; remaining: number };
  let resolve!: (report: Report | null) => void;
  let reject!: (error: Error) => void;
  const cache = createPlanUsageCache(() => {
    calls++;
    return new Promise<Report | null>((yes, no) => { resolve = yes; reject = no; });
  }, () => now);
  let notifications = 0;
  const unsubscribe = cache.subscribe(() => { notifications++; });
  const first = cache.refresh();
  await Promise.resolve();
  assert.equal(cache.getSnapshot().loading, true);
  assert.equal(cache.refresh(), first, 'concurrent mounts join one query');
  assert.equal(calls, 1);
  unsubscribe();
  const initial = { fetchedAt: now, remaining: 75 };
  resolve(initial);
  await first;
  assert.equal(cache.getSnapshot().report, initial, 'query finishes even after leaving Settings');
  assert.equal(notifications, 1, 'unmounted view is unsubscribed');
  await cache.refresh();
  assert.equal(calls, 1, 'reopening within TTL needs no query');

  now += 60_000;
  const refresh = cache.refresh();
  await Promise.resolve();
  assert.equal(cache.getSnapshot().report, initial, 'stale balance stays visible during slow refresh');
  assert.equal(cache.getSnapshot().loading, true);
  assert.equal(cache.refresh(), refresh, 'switching away and back cannot duplicate refresh');
  reject(new Error('Offline'));
  await refresh;
  assert.equal(cache.getSnapshot().report, initial, 'failed refresh retains the balance');
  assert.equal(cache.getSnapshot().error, 'Offline');
  assert.equal(cache.getSnapshot().loading, false);
  await cache.refresh();
  assert.equal(calls, 2, 'failures back off across remounts');

  now += 60_000;
  const recovery = cache.refresh();
  await Promise.resolve();
  const updated = { fetchedAt: now, remaining: 50 };
  resolve(updated);
  await recovery;
  assert.equal(cache.getSnapshot().report, updated);
  assert.equal(cache.getSnapshot().error, null);

  now += 60_001;
  const fallback = cache.refresh();
  await Promise.resolve();
  resolve(updated);
  await fallback;
  assert.match(cache.getSnapshot().error!, /Showing the last update/, 'backend cache fallback is identified');

  now += 60_000;
  const empty = cache.refresh();
  await Promise.resolve();
  resolve(null);
  await empty;
  assert.equal(cache.getSnapshot().report, null, 'explicit no-data result replaces previous account data');

  // A changed key or account: the saved report goes and the back-off no longer applies.
  now += 60_000;
  const restored = cache.refresh();
  await Promise.resolve();
  resolve({ ...updated, fetchedAt: now });
  await restored;
  assert.equal(cache.getSnapshot().report?.remaining, 50);
  const callsBefore = calls;
  cache.invalidate();
  assert.deepEqual(cache.getSnapshot(), { report: null, loading: true, error: null }, 'the old account is not shown');
  const requery = cache.refresh();
  await Promise.resolve();
  assert.equal(calls, callsBefore + 1, 'invalidating skips the back-off');
  resolve(null);
  await requery;

  const other = createPlanUsageCache(async () => { throw new Error('Not signed in'); });
  await other.refresh();
  assert.equal(other.getSnapshot().report, null, 'providers never share balances');
  assert.equal(other.getSnapshot().error, 'Not signed in');

  // Passive local-cache sources (e.g. Devin CLI) may legitimately carry an older fetchedAt.
  let passiveNow = 10_000_000;
  let passiveShouldFail = false;
  const passiveReport = { fetchedAt: passiveNow - 3_600_000, remaining: 100 };
  const passive = createPlanUsageCache(
    async () => {
      if (passiveShouldFail) throw new Error('Read failed');
      return passiveReport;
    },
    { now: () => passiveNow, detectStaleFallback: false },
  );
  await passive.refresh();
  assert.equal(passive.getSnapshot().report, passiveReport);
  assert.equal(passive.getSnapshot().error, null, 'passive cache source does not treat older fetchedAt as update failure');
  passiveNow += 60_000;
  passiveShouldFail = true;
  await passive.refresh();
  assert.equal(passive.getSnapshot().report, passiveReport, 'passive cache retains last report on actual error');
  assert.equal(passive.getSnapshot().error, 'Read failed', 'actual errors still surface for passive cache sources');

  // Explicit backend stale flags still surface errors even when timestamp fallback detection is disabled.
  let explicitNow = 20_000_000;
  let explicitReply: { fetchedAt: number; stale?: boolean; staleError?: string | null } = {
    fetchedAt: explicitNow - 120_000,
  };
  const explicit = createPlanUsageCache(
    async () => explicitReply,
    { now: () => explicitNow, detectStaleFallback: false },
  );
  await explicit.refresh();
  assert.equal(explicit.getSnapshot().error, null, 'healthy cached reply beyond frontend TTL does not flag an error');
  explicitNow += 60_000;
  explicitReply = { fetchedAt: explicitNow - 180_000, stale: true, staleError: 'HTTP 429' };
  await explicit.refresh();
  assert.equal(explicit.getSnapshot().error, 'HTTP 429', 'explicit stale flag surfaces backend error reason');
  console.log('plan-usage-cache: all assertions passed');
}

void main();
