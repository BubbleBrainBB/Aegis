// Time dividers for a conversation that runs on for days (the main bot's, a
// bot's own): one above the first thing drawn on each day, and one where the
// conversation picks up again after a quiet hour, each naming the day and the
// time, in the reader's local time.

const WEEKDAY_FORMAT = new Intl.DateTimeFormat('en-US', { weekday: 'long' });
const MONTH_DAY_FORMAT = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const MONTH_DAY_YEAR_FORMAT = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const CLOCK_FORMAT = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });

/** How long a conversation goes quiet within a day before the time is named again. */
export const QUIET_GAP_MS = 60 * 60_000;

export function startOfLocalDay(time: number): number {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** Today / Yesterday / the weekday within a week / "Nov 12", with the year once it differs. */
export function conversationDayLabel(day: number, now: number): string {
  const date = new Date(day);
  // Rounded: a day is 23 or 25 hours long where the clocks change.
  const daysAgo = Math.round((startOfLocalDay(now) - startOfLocalDay(day)) / 86_400_000);
  if (daysAgo <= 0) return 'Today';
  if (daysAgo === 1) return 'Yesterday';
  if (daysAgo < 7) return WEEKDAY_FORMAT.format(date);
  return date.getFullYear() === new Date(now).getFullYear()
    ? MONTH_DAY_FORMAT.format(date)
    : MONTH_DAY_YEAR_FORMAT.format(date);
}

/** "Today 4:18 PM", "Yesterday 11:06 PM", "Monday 9:02 AM", "Nov 12 3:40 PM": the day as above, then the time. */
export function conversationTimeLabel(time: number, now: number): string {
  // Some runtimes put a narrow no-break space before AM and PM.
  return `${conversationDayLabel(time, now)} ${CLOCK_FORMAT.format(new Date(time)).replace(/\u202f/g, ' ')}`;
}

/**
 * Where the time is named in a list of rows: the index of each row that opens
 * a day, or that follows a quiet stretch of `gapMs` on the same day, with that
 * row's own time. A row without a time (nothing is drawn for it, or it carries
 * none) names none and ends no quiet stretch. A row stamped before the day
 * already shown stays under it, so the times above only ever move forward.
 */
export function timeStarts(times: ReadonlyArray<number | null | undefined>, gapMs: number = QUIET_GAP_MS): Map<number, number> {
  const starts = new Map<number, number>();
  let shownDay = -Infinity;
  let latest = -Infinity;
  times.forEach((time, index) => {
    if (typeof time !== 'number' || !Number.isFinite(time)) return;
    const day = startOfLocalDay(time);
    if (day > shownDay) {
      shownDay = day;
      starts.set(index, time);
    } else if (day === shownDay && time - latest >= gapMs) starts.set(index, time);
    latest = Math.max(latest, time);
  });
  return starts;
}
