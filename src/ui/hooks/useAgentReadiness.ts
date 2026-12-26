import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { AgentProvider, AgentRuntimeDirectoryReport, AgentRuntimeEntry } from '../types';

export type { AgentReadinessEntry, AgentReadinessState } from '../utils/agent-readiness-types';
import type { AgentReadinessEntry, AgentReadinessState } from '../utils/agent-readiness-types';

export interface AgentReadinessResult {
  entries: AgentReadinessEntry[];
  readyCount: number;
  setupCount: number;
  loading: boolean;
  refresh: () => void;
}

const PROVIDER_ORDER: Array<{ provider: AgentProvider; label: string }> = [
  { provider: 'claude', label: 'Claude Code' },
  { provider: 'codex', label: 'Codex CLI' },
  { provider: 'opencode', label: 'OpenCode' },
  { provider: 'kimi', label: 'Kimi Code' },
  { provider: 'grok', label: 'Grok Build' },
  { provider: 'pi', label: 'Pi' },
  { provider: 'qoder', label: 'Qoder' },
  { provider: 'bubble', label: 'Bubble' },
  { provider: 'deepseek', label: 'DeepSeek Harness' },
  { provider: 'devin', label: 'Devin' },
  { provider: 'mimo', label: 'MiMo Code' },
  { provider: 'minimax', label: 'MiniMax Code' },
  { provider: 'antigravity', label: 'Antigravity' },
];

// Shared across hook instances: several pickers/panels mount at once and the
// probe spawns real CLI processes, so fetch the directory once and share it.
let cachedReport: AgentRuntimeDirectoryReport | null = null;
let inflight: Promise<AgentRuntimeDirectoryReport> | null = null;
// Agents checked on their own while a directory probe is under way: that probe
// may have read them before, so their own answer wins.
const checkedMeanwhile = new Map<AgentProvider, AgentRuntimeEntry>();
const CACHE_TTL_MS = 30_000;
const subscribers = new Set<(report: AgentRuntimeDirectoryReport) => void>();

function publish(report: AgentRuntimeDirectoryReport): void {
  cachedReport = report;
  subscribers.forEach((notify) => notify(report));
}

function withEntry(report: AgentRuntimeDirectoryReport, entry: AgentRuntimeEntry): AgentRuntimeDirectoryReport {
  const entries = report.entries.some((item) => item.provider === entry.provider)
    ? report.entries.map((item) => (item.provider === entry.provider ? entry : item))
    : [...report.entries, entry];
  return { ...report, entries, readyCount: entries.filter((item) => item.state === 'ready').length };
}

/** One agent's own check, shared with everything that shows agent readiness. */
export function publishAgentRuntimeEntry(entry: AgentRuntimeEntry): void {
  if (inflight) checkedMeanwhile.set(entry.provider, entry);
  // Without a report (the directory failed), this one is all there is to show.
  const report = cachedReport ?? { entries: [], readyCount: 0, checkedAt: 0 };
  publish(withEntry(report, entry));
}

/** `fresh` asks the main process even when the shared copy is recent. */
export function loadAgentDirectory(fresh = false): Promise<AgentRuntimeDirectoryReport> {
  return fetchDirectory(false, fresh);
}

/** The shared directory as reported, for Settings; null until the first answer. */
export function useAgentDirectory(): AgentRuntimeDirectoryReport | null {
  return useSyncExternalStore(
    (notify) => {
      subscribers.add(notify);
      return () => subscribers.delete(notify);
    },
    () => cachedReport,
    () => null
  );
}

function fetchDirectory(force: boolean, fresh = force): Promise<AgentRuntimeDirectoryReport> {
  if (!fresh && cachedReport && Date.now() - cachedReport.checkedAt < CACHE_TTL_MS) {
    return Promise.resolve(cachedReport);
  }
  if (!inflight) {
    inflight = window.electron
      .getAgentRuntimeDirectory(force)
      .then((report) => {
        const merged = [...checkedMeanwhile.values()].reduce(withEntry, report);
        publish(merged);
        return merged;
      })
      .finally(() => {
        inflight = null;
        checkedMeanwhile.clear();
      });
  }
  return inflight;
}

function toReadinessEntry(entry: AgentRuntimeEntry): AgentReadinessEntry {
  const state: AgentReadinessState =
    entry.state === 'ready'
      ? 'ready'
      : entry.state === 'login_required'
        ? 'needs_login'
        : entry.state === 'not_installed'
          ? 'missing'
          : 'error';
  return {
    provider: entry.provider,
    label: entry.title,
    state,
    summary:
      state === 'ready'
        ? 'Ready'
        : state === 'needs_login'
          ? 'Login required'
          : state === 'missing'
            ? 'Runtime missing'
            : entry.summary || 'Check failed',
    detail: entry.detail || entry.summary,
    command: entry.state === 'not_installed' ? entry.installCommand : entry.loginCommand,
  };
}

function checkingEntries(): AgentReadinessEntry[] {
  return PROVIDER_ORDER.map(({ provider, label }) => ({
    provider,
    label,
    state: 'checking' as const,
    summary: `Checking ${label}`,
    detail: 'Verifying runtime and authentication.',
  }));
}

export function useAgentReadiness(
  _claudeModel?: string | null,
  enabled = true
): AgentReadinessResult {
  const [report, setReport] = useState<AgentRuntimeDirectoryReport | null>(cachedReport);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const notify = (next: AgentRuntimeDirectoryReport) => setReport(next);
    subscribers.add(notify);
    return () => {
      subscribers.delete(notify);
    };
  }, []);

  const load = useCallback(async (force: boolean) => {
    setLoading(true);
    try {
      const next = await fetchDirectory(force);
      setReport(next);
    } catch {
      // keep whatever we had; a failed probe shouldn't blank the picker
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (enabled) {
      void load(false);
    }
  }, [enabled, load]);

  const entries = useMemo(
    () => (report ? report.entries.map(toReadinessEntry) : checkingEntries()),
    [report]
  );

  return {
    entries,
    readyCount: entries.filter((entry) => entry.state === 'ready').length,
    setupCount: entries.filter((entry) => entry.state !== 'ready' && entry.state !== 'checking').length,
    loading: loading || !report,
    refresh: () => {
      void load(true);
    },
  };
}
