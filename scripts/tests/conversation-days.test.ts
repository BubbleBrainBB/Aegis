// Time dividers of a conversation that runs on for days (the main bot's, a bot's own): where the time is named and how.
// Run: npx tsx scripts/tests/conversation-days.test.ts
import assert from 'node:assert/strict';
import { QUIET_GAP_MS, conversationDayLabel, conversationTimeLabel, timeStarts } from '../../src/ui/utils/conversation-days';

// Local times, so the checks hold in any time zone.
const at = (year: number, month: number, day: number, hour = 12, minute = 0) => new Date(year, month - 1, day, hour, minute).getTime();
const now = at(2026, 11, 20, 15);

// What a day is called.
assert.equal(conversationDayLabel(at(2026, 11, 20, 0, 1), now), 'Today');
assert.equal(conversationDayLabel(at(2026, 11, 19, 23, 59), now), 'Yesterday');
assert.equal(conversationDayLabel(at(2026, 11, 18), now), 'Wednesday');
assert.equal(conversationDayLabel(at(2026, 11, 14), now), 'Saturday', 'six days back is still a weekday');
assert.equal(conversationDayLabel(at(2026, 11, 13), now), 'Nov 13', 'a week back is a date: the weekday would read as today\'s');
assert.equal(conversationDayLabel(at(2026, 1, 2), now), 'Jan 2');
assert.equal(conversationDayLabel(at(2025, 12, 31), now), 'Dec 31, 2025', 'another year is named');
assert.equal(conversationDayLabel(at(2026, 11, 21), now), 'Today', 'a clock that runs ahead does not invent a day');
// Just after midnight, last night is yesterday.
assert.equal(conversationDayLabel(at(2026, 11, 19, 23, 59), at(2026, 11, 20, 0, 1)), 'Yesterday');
assert.equal(conversationDayLabel(at(2025, 12, 31, 23), at(2026, 1, 1, 1)), 'Yesterday', 'across the new year too');

// What a moment is called: the day, then the time.
assert.equal(conversationTimeLabel(at(2026, 11, 20, 16, 18), now), 'Today 4:18 PM');
assert.equal(conversationTimeLabel(at(2026, 11, 19, 23, 6), now), 'Yesterday 11:06 PM');
assert.equal(conversationTimeLabel(at(2026, 11, 18, 9, 2), now), 'Wednesday 9:02 AM');
assert.equal(conversationTimeLabel(at(2026, 11, 13, 0, 7), now), 'Nov 13 12:07 AM');
assert.equal(conversationTimeLabel(at(2025, 12, 31, 12, 0), now), 'Dec 31, 2025 12:00 PM');
assert.doesNotMatch(conversationTimeLabel(at(2026, 11, 20, 16, 18), now), /\u202f/, 'a plain space before PM');

// Where the time is named: at the first row of a day, and after a quiet hour on the same day.
assert.equal(QUIET_GAP_MS, 3_600_000);
assert.deepEqual([...timeStarts([])], []);
const morning = at(2026, 11, 18, 9);
assert.deepEqual(
  [...timeStarts([morning, morning + 5_000, morning + QUIET_GAP_MS - 1, morning + 2 * QUIET_GAP_MS, morning + 2 * QUIET_GAP_MS + 60_000])],
  [[0, morning], [3, morning + 2 * QUIET_GAP_MS]],
  'a row within the hour of the one before names no time; the first after a quiet hour does',
);
// The quiet is counted from the row before, not from the last time named.
assert.deepEqual(
  [...timeStarts([morning, morning + 50 * 60_000, morning + 100 * 60_000, morning + 150 * 60_000])],
  [[0, morning]],
  'a conversation that never goes quiet for an hour names its time once a day',
);
// A new day names its time however soon after the last row it comes.
assert.deepEqual(
  [...timeStarts([at(2026, 11, 18, 23, 59), at(2026, 11, 19, 0, 0), at(2026, 11, 19, 0, 1)])],
  [[0, at(2026, 11, 18, 23, 59)], [1, at(2026, 11, 19, 0, 0)]],
);
// Rows that draw nothing name none and end no quiet; a row stamped before the day shown stays under it.
assert.deepEqual(
  [...timeStarts([undefined, morning, null, Number.NaN, morning + 2 * QUIET_GAP_MS, at(2026, 11, 17, 8), at(2026, 11, 19, 8)])],
  [[1, morning], [4, morning + 2 * QUIET_GAP_MS], [6, at(2026, 11, 19, 8)]],
);
assert.deepEqual([...timeStarts([morning, morning + 600_000], 300_000)], [[0, morning], [1, morning + 600_000]], 'the quiet can be set');

console.log('conversation-days: ok');
