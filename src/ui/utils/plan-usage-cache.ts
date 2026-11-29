export interface PlanUsageSnapshot<T> {
  report: T | null;
  loading: boolean;
  error: string | null;
}

export interface PlanUsageReportBase {
  fetchedAt: number;
  stale?: boolean;
  staleError?: string | null;
}

export interface PlanUsageCacheOptions {
  now?: () => number;
  ttlMs?: number;
  /**
   * Treat a resolved report whose `fetchedAt` is older than `ttlMs` as a
   * backend cache fallback after a failed live refresh. Disable for sources
   * that explicitly flag fallback replies via `stale: true` (such as Claude)
   * or passive cache readers (such as Devin CLI's local cache file).
   */
  detectStaleFallback?: boolean;
}

// Keep snapshots outside React so closing Settings or switching agents does not
// discard either the last result or an unfinished request. No credentials or
// account data are persisted to browser storage.
export function createPlanUsageCache<T extends PlanUsageReportBase>(
  load: () => Promise<T | null>,
  nowOrOptions: (() => number) | PlanUsageCacheOptions = Date.now,
  ttlMsArg = 60_000,
) {
  const options: PlanUsageCacheOptions = typeof nowOrOptions === 'function'
    ? { now: nowOrOptions, ttlMs: ttlMsArg }
    : nowOrOptions;
  const now = options.now ?? Date.now;
  const ttlMs = options.ttlMs ?? 60_000;
  const detectStaleFallback = options.detectStaleFallback ?? true;

  let snapshot: PlanUsageSnapshot<T> = { report: null, loading: true, error: null };
  let nextRefreshAt = 0;
  let inflight: Promise<void> | null = null;
  const listeners = new Set<() => void>();
  const publish = (next: PlanUsageSnapshot<T>) => {
    snapshot = next;
    listeners.forEach((listener) => listener());
  };

  return {
    getSnapshot: () => snapshot,
    /** The account or key behind the report changed: drop it and let the next refresh query at once. */
    invalidate() {
      nextRefreshAt = 0;
      publish({ report: null, loading: true, error: null });
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    refresh(): Promise<void> {
      if (inflight) return inflight;
      if (now() < nextRefreshAt) return Promise.resolve();
      // Back off after failures too, including when Settings is reopened.
      nextRefreshAt = now() + ttlMs;
      // Defer the loader so even a synchronous bridge failure is handled and
      // every concurrent subscriber joins the same request.
      inflight = Promise.resolve().then(load).then((report) => {
        const error = report?.stale
          ? (report.staleError?.trim() || 'Latest usage is unavailable. Showing the last update.')
          : detectStaleFallback && report && now() - report.fetchedAt > ttlMs
            ? 'Latest usage is unavailable. Showing the last update.'
            : null;
        publish({
          report,
          loading: false,
          error,
        });
      }).catch((error: unknown) => {
        publish({
          report: snapshot.report,
          loading: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }).finally(() => {
        inflight = null;
      });
      publish({ ...snapshot, loading: true, error: null });
      return inflight;
    },
  };
}
