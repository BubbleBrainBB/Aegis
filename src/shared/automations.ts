// How an automation's schedule reads, in the Automations page and in what a
// bot is told of the automations it runs.

import type { AutomationSchedule } from './types';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** "9:00 AM" of "09:00". */
export function automationClockLabel(time: string | null | undefined): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec((time ?? '').trim());
  if (!match) return time ?? '';
  const hours = Number(match[1]);
  return `${hours % 12 || 12}:${match[2]} ${hours < 12 ? 'AM' : 'PM'}`;
}

/** "Daily 9:00 AM", "Mondays 6:30 PM", "Every 2 hours", "Once Dec 5, 9:00 AM". */
export function describeAutomationSchedule(schedule: AutomationSchedule): string {
  if (schedule.kind === 'once') {
    const at = schedule.runAt
      ? new Date(schedule.runAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
      : '';
    return at ? `Once ${at}` : 'Once';
  }
  if (schedule.kind === 'weekly') return `${DAYS[schedule.dayOfWeek ?? 1] ?? 'Weekly'}s ${automationClockLabel(schedule.timeOfDay || '09:00')}`;
  if (schedule.kind === 'interval') {
    const minutes = schedule.intervalMinutes || 60;
    if (minutes % 60 === 0) return minutes === 60 ? 'Every hour' : `Every ${minutes / 60} hours`;
    return `Every ${minutes} minutes`;
  }
  return `Daily ${automationClockLabel(schedule.timeOfDay || '09:00')}`;
}
