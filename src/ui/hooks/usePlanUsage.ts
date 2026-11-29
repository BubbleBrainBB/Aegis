import { useEffect, useSyncExternalStore } from 'react';
import { createPlanUsageCache } from '../utils/plan-usage-cache';

const planUsageCaches = {
  // Claude's backend caches healthy probes for 3 minutes and sets `stale: true`
  // only when a live refresh actually fails and falls back to cached data.
  claude: createPlanUsageCache(() => window.electron.getClaudePlanUsage(), { detectStaleFallback: false }),
  codex: createPlanUsageCache(() => window.electron.getCodexRateLimits()),
  grok: createPlanUsageCache(() => window.electron.getGrokPlanUsage()),
  qoder: createPlanUsageCache(() => window.electron.getQoderPlanUsage()),
  deepseek: createPlanUsageCache(() => window.electron.getDeepseekBalance()),
};

/** Forget a provider's saved report, for when its account or key was just changed in Settings. */
export function invalidatePlanUsage(provider: keyof typeof planUsageCaches) {
  planUsageCaches[provider].invalidate();
}

export function usePlanUsage<P extends keyof typeof planUsageCaches>(provider: P, enabled: boolean) {
  const cache = planUsageCaches[provider];
  const snapshot = useSyncExternalStore(
    cache.subscribe,
    cache.getSnapshot as () => ReturnType<(typeof planUsageCaches)[P]['getSnapshot']>,
  );

  useEffect(() => {
    if (!enabled) return;
    void cache.refresh();
    const timer = window.setInterval(() => { void cache.refresh(); }, 60_000);
    return () => window.clearInterval(timer);
  }, [cache, enabled]);

  return snapshot;
}
