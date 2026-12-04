import { useMinuteClock } from '../../hooks/useMinuteClock';
import { conversationTimeLabel } from '../../utils/conversation-days';

/**
 * When the rows below were written: a plain grey rule with the day and the
 * time in its middle. Quiet on purpose, so it does not read as the wavy "New"
 * rule that marks a fresh context.
 */
export function DayDivider({ at, first = false }: { at: number; first?: boolean }) {
  // The label moves on with the clock: "Today" turns into "Yesterday" at midnight.
  const label = conversationTimeLabel(at, useMinuteClock());
  return (
    <div role="separator" aria-label={label} className={`${first ? 'mb-5' : 'mb-5 mt-7'} flex items-center gap-3.5`} data-day-divider={label}>
      <span aria-hidden="true" className="h-px min-w-0 flex-1 bg-[var(--border)]" />
      <time dateTime={new Date(at).toISOString()} className="flex-shrink-0 text-[12px] leading-[18px] tabular-nums text-[var(--text-muted)]">{label}</time>
      <span aria-hidden="true" className="h-px min-w-0 flex-1 bg-[var(--border)]" />
    </div>
  );
}
