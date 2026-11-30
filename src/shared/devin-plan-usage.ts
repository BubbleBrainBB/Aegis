import type { DevinPlanUsageReport } from './types';

type Period = 'daily' | 'weekly';
const DAY_MS = 86_400_000;

export function devinWindowExpiresAt(report: DevinPlanUsageReport, period: Period): number {
  return report[period].resetsAt ?? report.fetchedAt + (period === 'daily' ? DAY_MS : 7 * DAY_MS);
}

/** Check each window independently, including while the renderer holds a cached report. */
export function currentDevinPlanUsage(report: DevinPlanUsageReport | null, now: number): DevinPlanUsageReport | null {
  if (!report) return null;
  const daily = report.daily.remainingPercent !== null && devinWindowExpiresAt(report, 'daily') > now;
  const weekly = report.weekly.remainingPercent !== null && devinWindowExpiresAt(report, 'weekly') > now;
  if (!daily && !weekly) return null;
  if (daily && weekly) return report;
  const empty = { remainingPercent: null, resetsAt: null };
  return { ...report, daily: daily ? report.daily : empty, weekly: weekly ? report.weekly : empty };
}
