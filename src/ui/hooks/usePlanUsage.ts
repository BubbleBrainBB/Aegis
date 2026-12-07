import { useEffect, useReducer, useSyncExternalStore } from 'react';
import { currentDevinPlanUsage, devinWindowExpiresAt } from '../../shared/devin-plan-usage';
import { createPlanUsageCache } from '../utils/plan-usage-cache';

const planUsageCaches = {
  // Claude's backend caches healthy probes for 3 minutes and sets `stale: true`
  // only when a live refresh actually fails and falls back to cached data.
  claude: createPlanUsageCache(() => window.electron.getClaudePlanUsage(), { detectStaleFallback: false }),
  // Devin reads Devin CLI's local cache file; its fetchedAt reflects when the CLI last wrote it,
  // not a failed live probe falling back to stale memory.
  devin: createPlanUsageCache(() => window.electron.getDevinPlanUsage(), { detectStaleFallback: false }),
  codex: createPlanUsageCache(() => window.electron.getCodexRateLimits()),
  grok: createPlanUsageCache(() => window.electron.getGrokPlanUsage()),
  qoder: createPlanUsageCache(() => window.electron.getQoderPlanUsage()),
  deepseek: createPlanUsageCache(() => window.electron.getDeepseekBalance()),
  antigravity: createPlanUsageCache(() => window.electron.getAntigravityPlanUsage()),
  // Read with MiniMax Code's own sign-in; the main process keeps a 30-second copy.
  minimax: createPlanUsageCache(() => window.electron.getMinimaxPlanUsage()),
};

/** Forget a provider's saved report, for when its account or key was just changed in Settings. */
export function invalidatePlanUsage(provider: keyof typeof planUsageCaches) {
  planUsageCaches[provider].invalidate();
}

export function usePlanUsage<P extends keyof typeof planUsageCaches>(provider: P, enabled: boolean, requireReport = false) {
  const cache = planUsageCaches[provider];
  const snapshot = useSyncExternalStore(
    cache.subscribe,
    cache.getSnapshot as () => ReturnType<(typeof planUsageCaches)[P]['getSnapshot']>,
  );

  const shouldRefresh = enabled && (!requireReport || snapshot.report !== null);
  useEffect(() => {
    if (!shouldRefresh) return;
    void cache.refresh();
    const timer = window.setInterval(() => { void cache.refresh(); }, 60_000);
    return () => window.clearInterval(timer);
  }, [cache, shouldRefresh]);

  return snapshot;
}

/** Expire cached windows even when the sidebar ring is the only subscriber. */
export function useDevinPlanUsage(enabled: boolean, requireReport = false) {
  const snapshot = usePlanUsage('devin', enabled, requireReport);
  const [revision, tick] = useReducer((count: number) => count + 1, 0);
  const now = Date.now();
  const report = currentDevinPlanUsage(snapshot.report, now);
  const nextReset = report && Math.min(
    report.daily.remainingPercent !== null ? devinWindowExpiresAt(report, 'daily') : Infinity,
    report.weekly.remainingPercent !== null ? devinWindowExpiresAt(report, 'weekly') : Infinity,
  );
  useEffect(() => {
    if (nextReset === null) return;
    const timer = window.setTimeout(tick, Math.min(2_147_483_647, Math.max(0, nextReset - Date.now())));
    return () => window.clearTimeout(timer);
  }, [nextReset, revision]);
  return { ...snapshot, report };
}
