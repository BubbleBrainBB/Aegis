import type {
  AntigravityPlanUsageReport, AntigravityQuotaBucket, ClaudePlanUsageReport, ClaudePlanUsageWindow,
  ClaudeUsageReport, CodexRateLimitReport, CodexRateLimitWindow, DeepseekBalanceReport,
  DevinPlanUsageReport, GrokPlanUsageReport, MinimaxPlanUsageReport, QoderPlanUsageReport,
} from '../types';

/** One plan limit window: how much is left and when it resets. */
export interface UsageWindow {
  label: string;
  /** Percent left, 0-100. */
  remaining: number;
  /** Epoch ms, or null when the provider does not say. */
  resetsAt: number | null;
  /** The label spelled out for the row's tooltip, when the short one leaves the period unsaid ("Fable weekly"). */
  title?: string;
  /** Set when the limit covers one model only: the provider's name for it ("Fable"). */
  model?: string;
}

/** A prepaid balance: an amount of money rather than a share of a window. */
export interface UsageBalance {
  /** The line's label: "Balance", or the currency when the account holds several. */
  label: string;
  /** The amount alone, e.g. "110.00". */
  amount: string;
  /** What the amount is counted in, shown after it ("CNY"); null when the line's label already says. */
  unit: string | null;
  /** The amount with its currency, e.g. "110.00 CNY". */
  value: string;
  /** What the balance is made of, for the row's tooltip; null when the provider does not say. */
  detail: string | null;
  /** False when the provider says the balance cannot pay for calls. */
  available: boolean;
  /** Percent left of `reference`, 0-100; null when nothing is known to measure against. */
  remaining: number | null;
  /** What `remaining` is a share of: the amount when the balance last rose, e.g. "200.00 CNY". */
  reference: string | null;
}

/** A provider's plan as the usage menu shows it. */
export interface UsagePlan {
  windows: UsageWindow[];
  /** Set instead of windows for a provider billed from a balance (DeepSeek Harness). */
  balances?: UsageBalance[];
}

export type UsageTone = 'ok' | 'watch' | 'low';

function clampPercent(value: number): number {
  return Math.round(Math.max(0, Math.min(100, value)));
}

function timestampMs(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return value < 10_000_000_000 ? value * 1000 : value;
}

function plan(windows: Array<UsageWindow | null>): UsagePlan | null {
  const present = windows.filter((window): window is UsageWindow => window !== null);
  return present.length ? { windows: present } : null;
}

function claudeWindow(label: string, window: ClaudePlanUsageWindow | null): UsageWindow | null {
  if (!window || typeof window.utilization !== 'number') return null;
  return { label, remaining: clampPercent(100 - window.utilization), resetsAt: timestampMs(window.resetsAt) };
}

/**
 * Claude: the 5-hour and weekly windows, then one line for each model the
 * account's plan limits on its own (today Fable). Those are weekly windows
 * the usage endpoint reports per model, under the name it gives the model; a
 * model it does not list, or lists without a figure, gets no line.
 */
export function claudePlan(report: ClaudePlanUsageReport | null): UsagePlan | null {
  if (!report?.rateLimitsAvailable) return null;
  return plan([
    claudeWindow('5-hour', report.fiveHour),
    claudeWindow('Weekly', report.sevenDay),
    ...(report.modelScoped ?? []).map((entry) => {
      const name = entry.displayName.trim();
      const window = name ? claudeWindow(name, entry) : null;
      return window && { ...window, title: `${name} weekly`, model: name };
    }),
  ]);
}

/** Whether a limit on one model applies to a task running `model` ("claude-fable-5-2" runs Fable). */
export function limitCoversModel(window: UsageWindow, model: string | null | undefined): boolean {
  if (!window.model) return true;
  return Boolean(model && model.toLowerCase().includes(window.model.toLowerCase()));
}

export function devinPlan(report: DevinPlanUsageReport | null): UsagePlan | null {
  if (!report) return null;
  return plan([
    report.daily.remainingPercent === null ? null : {
      label: 'Daily',
      remaining: clampPercent(report.daily.remainingPercent),
      resetsAt: timestampMs(report.daily.resetsAt),
    },
    report.weekly.remainingPercent === null ? null : {
      label: 'Weekly',
      remaining: clampPercent(report.weekly.remainingPercent),
      resetsAt: timestampMs(report.weekly.resetsAt),
    },
  ]);
}

/** Credits as MiniMax Code shows them: whole credits, grouped ("54,380"); a fraction of one is "<1". */
export function formatMinimaxCredits(amount: string): string {
  const [whole = '0'] = amount.replace(/,/g, '').trim().split('.');
  const digits = whole.replace(/^0+(?=\d)/, '');
  if (!/^\d+$/.test(digits)) return '0';
  if (digits === '0' && Number(amount.replace(/,/g, '')) > 0) return '<1';
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** The credits worth showing: some left to spend (none, or zero, is nothing to show). */
export function minimaxCreditsLeft(report: MinimaxPlanUsageReport | null): NonNullable<MinimaxPlanUsageReport['credits']> | null {
  const credits = report?.credits;
  return credits && Number(credits.remaining) > 0 ? credits : null;
}

/**
 * MiniMax Code: the Token Plan's 5-hour and weekly windows, and the credits
 * left, which pay for use with or without a plan. A window the plan leaves
 * unlimited is not a limit to watch, so the compact menu skips it (the Usage
 * page names it). Neither a plan nor credits, or no sign-in, is no plan.
 */
export function minimaxPlan(report: MinimaxPlanUsageReport | null): UsagePlan | null {
  if (!report || report.status === 'not-signed-in' || report.status === 'sign-in-expired') return null;
  const window = (label: string, entry: MinimaxPlanUsageReport['fiveHour']): UsageWindow | null =>
    entry && !entry.unlimited && typeof entry.remainingPercent === 'number'
      ? { label, remaining: clampPercent(entry.remainingPercent), resetsAt: timestampMs(entry.resetsAt) }
      : null;
  const windows = report.status === 'ok'
    ? [window('5-hour', report.fiveHour), window('Weekly', report.weekly)].filter((entry): entry is UsageWindow => entry !== null)
    : [];
  const credits = minimaxCreditsLeft(report);
  if (!windows.length && !credits) return null;
  const split = credits ? [
    credits.purchased !== null ? `${formatMinimaxCredits(credits.purchased)} purchased` : null,
    credits.free !== null ? `${formatMinimaxCredits(credits.free)} free` : null,
  ].filter(Boolean) : [];
  return {
    windows,
    ...(credits ? {
      balances: [{
        label: 'Credits',
        amount: formatMinimaxCredits(credits.remaining),
        unit: null,
        value: `${formatMinimaxCredits(credits.remaining)} credits`,
        detail: split.length ? split.join(', ') : null,
        available: true,
        remaining: null,
        reference: null,
      }],
    } : {}),
  };
}

function windowLabel(minutes: number | null, fallback: string): string {
  if (!minutes) return fallback;
  if (minutes === 10_080) return 'Weekly';
  if (minutes === 1440) return 'Daily';
  if (minutes % 1440 === 0) return `${minutes / 1440}-day`;
  if (minutes % 60 === 0) return `${minutes / 60}-hour`;
  return `${minutes}-min`;
}

function codexWindow(window: CodexRateLimitWindow | null, fallback: string): UsageWindow | null {
  if (!window || typeof window.usedPercent !== 'number') return null;
  return {
    label: windowLabel(window.windowDurationMins, fallback),
    remaining: clampPercent(100 - window.usedPercent),
    resetsAt: timestampMs(window.resetsAt),
  };
}

export function codexPlan(report: CodexRateLimitReport | null): UsagePlan | null {
  if (!report) return null;
  // The main Codex bucket, as on the detail page.
  const buckets = { ...report.rateLimitsByLimitId };
  if (report.rateLimits) buckets[report.rateLimits.limitId || 'codex'] ??= report.rateLimits;
  const main = buckets.codex || Object.entries(buckets)
    .sort(([a, left], [b, right]) => (left.limitName || left.limitId || a).localeCompare(right.limitName || right.limitId || b))[0]?.[1];
  if (!main) return null;
  return plan([codexWindow(main.primary, 'Primary'), codexWindow(main.secondary, 'Secondary')]);
}

function grokPeriodLabel(period: GrokPlanUsageReport['currentPeriod']): string {
  const type = period?.type?.toUpperCase() || '';
  if (type.includes('WEEK')) return 'Weekly';
  if (type.includes('MONTH')) return 'Monthly';
  if (type.includes('DAILY')) return 'Daily';
  if (period?.startsAt && period.endsAt && period.endsAt > period.startsAt) {
    return windowLabel(Math.round((period.endsAt - period.startsAt) / 60_000 / 1440) * 1440, 'Period');
  }
  return 'Period';
}

export function grokPlan(report: GrokPlanUsageReport | null): UsagePlan | null {
  if (!report || typeof report.creditUsagePercent !== 'number') return null;
  return plan([{
    label: grokPeriodLabel(report.currentPeriod),
    remaining: clampPercent(100 - report.creditUsagePercent),
    resetsAt: timestampMs(report.currentPeriod?.endsAt),
  }]);
}

export function qoderPlan(report: QoderPlanUsageReport | null): UsagePlan | null {
  const used = report?.totalUsagePercentage ?? report?.userQuota?.percentage;
  if (!report || typeof used !== 'number') return null;
  return plan([{ label: 'Quota', remaining: clampPercent(100 - used), resetsAt: timestampMs(report.expiresAt) }]);
}

function antigravityWindowOrder(bucket: AntigravityQuotaBucket): number {
  const key = (bucket.window || bucket.id || bucket.name).toLowerCase();
  if (key.includes('5h') || key.includes('five')) return 0;
  if (key.includes('day') || key.includes('24h')) return 1;
  if (key.includes('week')) return 2;
  return 3;
}

function antigravityWindowLabel(bucket: AntigravityQuotaBucket): string {
  const key = (bucket.window || bucket.id || bucket.name).toLowerCase();
  if (key.includes('5h') || key.includes('five')) return '5-hour';
  if (key.includes('week')) return 'Weekly';
  if (key.includes('day') || key.includes('24h')) return 'Daily';
  return bucket.window || bucket.name || 'Quota';
}

/**
 * Antigravity's primary (Gemini) group windows, ordered 5-hour then Weekly to
 * match Claude and Codex in the compact menu; API-key sessions have no plan.
 */
export function antigravityPlan(report: AntigravityPlanUsageReport | null): UsagePlan | null {
  if (!report || report.quotasAvailable !== true || !Array.isArray(report.groups) || !report.groups.length) return null;
  const primary = report.groups.find((group) => /gemini/i.test(group.name)) ?? report.groups[0];
  const buckets = [...(primary?.buckets ?? [])].sort((a, b) => antigravityWindowOrder(a) - antigravityWindowOrder(b));
  return plan(buckets.map((bucket) => (
    typeof bucket.remainingPercent === 'number'
      ? { label: antigravityWindowLabel(bucket), remaining: clampPercent(bucket.remainingPercent), resetsAt: timestampMs(bucket.resetsAt) }
      : null
  )));
}

/**
 * The DeepSeek API account balance, one line per currency; null when there is
 * none to show. One currency follows its amount; several each label their own line.
 */
export function deepseekPlan(report: DeepseekBalanceReport | null): UsagePlan | null {
  if (report?.status !== 'ok' || !report.balances.length) return null;
  const single = report.balances.length === 1;
  return {
    windows: [],
    balances: report.balances.map((balance) => {
      const parts = [
        balance.grantedBalance !== null ? `granted ${balance.grantedBalance}` : null,
        balance.toppedUpBalance !== null ? `topped up ${balance.toppedUpBalance}` : null,
      ].filter(Boolean);
      return {
        label: single ? 'Balance' : balance.currency,
        amount: balance.totalBalance,
        unit: single ? balance.currency : null,
        value: `${balance.totalBalance} ${balance.currency}`,
        detail: parts.length ? parts.join(', ') : null,
        available: report.isAvailable,
        remaining: typeof balance.remainingPercent === 'number' ? clampPercent(balance.remainingPercent) : null,
        // An account first seen empty or overdrawn has no full mark worth quoting.
        reference: balance.referenceBalance !== null && Number(balance.referenceBalance) > 0 ? `${balance.referenceBalance} ${balance.currency}` : null,
      };
    }),
  };
}

/** 60% or more left is fine, 25-60% is worth watching, under 25% is close to the limit. */
export function usageTone(remaining: number): UsageTone {
  return remaining >= 60 ? 'ok' : remaining >= 25 ? 'watch' : 'low';
}

/** "in 2h 14m" within a day, "Thu 09:00" within a week, else "Nov 1". */
export function formatReset(resetsAt: number | null, now = Date.now()): string | null {
  if (resetsAt === null) return null;
  const ms = resetsAt - now;
  if (ms <= 60_000) return 'now';
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `in ${minutes}m`;
  if (minutes < 1440) return `in ${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  const date = new Date(resetsAt);
  if (ms < 7 * 86_400_000) {
    const weekday = date.toLocaleDateString('en', { weekday: 'short' });
    const time = date.toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    return `${weekday} ${time}`;
  }
  return date.toLocaleDateString('en', { month: 'short', day: 'numeric' });
}

/** Tokens over the report's daily series, the detail page's basis. */
export function reportTokens(report: ClaudeUsageReport | null): { tokens: number; sessions: number } {
  if (!report) return { tokens: 0, sessions: 0 };
  return {
    tokens: report.daily.reduce((sum, day) => sum + day.totalTokens, 0),
    sessions: report.totals.sessionCount,
  };
}

export function formatTokens(tokens: number): string {
  return new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(tokens);
}
