// Bots: a conversation the person keeps coming back to, given a name, a face,
// notes of its own and routines. It stays the session it was, on the agent it
// already runs on; nothing about that agent's own configuration changes.
// When its work is in a project it opens a work session there (start_session).

export const BOT_AVATAR_SHAPES = ['circle', 'squircle', 'blob', 'egg'] as const;
export type BotAvatarShape = (typeof BOT_AVATAR_SHAPES)[number];

/** One lightness and chroma, different hues, so they sit together; and black. */
export const BOT_AVATAR_COLORS = ['orange', 'amber', 'green', 'blue', 'purple', 'black'] as const;
export type BotAvatarColor = (typeof BOT_AVATAR_COLORS)[number];

export const BOT_AVATAR_COLOR_VALUES: Record<BotAvatarColor, string> = {
  orange: 'oklch(0.66 0.17 35)',
  amber: 'oklch(0.68 0.15 85)',
  green: 'oklch(0.64 0.15 150)',
  blue: 'oklch(0.62 0.16 255)',
  purple: 'oklch(0.62 0.17 305)',
  black: '#0d0d0d',
};

export const BOT_AVATAR_RADII: Record<BotAvatarShape, string> = {
  circle: '50%',
  squircle: '34%',
  blob: '58% 42% 52% 48% / 46% 56% 44% 54%',
  egg: '50% 50% 50% 50% / 62% 62% 38% 38%',
};

export const BOT_LIMITS = {
  name: 40,
  description: 200,
  /** Bots one profile holds. */
  bots: 24,
  routineName: 60,
  routinePrompt: 4_000,
  /** Routines one bot holds. */
  routines: 12,
  /** The shortest gap between two runs of an "every N minutes" routine. */
  minIntervalMinutes: 15,
  /** Characters of a run's reply that reach the bot's conversation. */
  report: 6_000,
  /** Failed runs in a row after which a routine is paused. */
  failuresBeforePause: 3,
  /** Runs kept per routine. */
  runsKept: 30,
};

export interface BotInfo {
  id: string;
  /** The conversation that is the bot. */
  sessionId: string;
  name: string;
  /** What it looks after, in the person's words. */
  description: string;
  avatarShape: BotAvatarShape;
  avatarColor: BotAvatarColor;
  /** Its own folder, outside every project. */
  folder: string;
  createdAt: number;
  updatedAt: number;
}

export interface BotDraft {
  name: string;
  description?: string;
  avatarShape?: BotAvatarShape;
  avatarColor?: BotAvatarColor;
}

export type BotRoutineSchedule =
  | { kind: 'daily'; time: string }
  /** `day`: 0 is Sunday, as Date#getDay. */
  | { kind: 'weekly'; day: number; time: string }
  | { kind: 'interval'; minutes: number };

/** What a run may do: only look, or whatever the bot's own conversation may. */
export type BotRoutineAccess = 'read' | 'bot';

export type BotRoutineOutcome = 'nothing' | 'reported' | 'failed';

export interface BotRoutineInfo {
  id: string;
  botId: string;
  name: string;
  prompt: string;
  schedule: BotRoutineSchedule;
  access: BotRoutineAccess;
  enabled: boolean;
  /** Set when Aegis paused it after it kept failing. */
  pausedReason: string | null;
  nextRunAt: number | null;
  lastRunAt: number | null;
  lastOutcome: BotRoutineOutcome | null;
  /** Why the last run could not be done; null when it could. */
  lastError: string | null;
  /** The session of the last run, while it is kept. */
  lastRunSessionId: string | null;
  /** True while a run of it is going. */
  running: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface BotRoutineDraft {
  name: string;
  prompt: string;
  schedule: BotRoutineSchedule;
  access?: BotRoutineAccess;
}

export interface BotNoteInfo {
  name: string;
  description: string;
  updatedAt: number;
}

export type BotResult<T> = ({ ok: true } & T) | { ok: false; error: string };

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/;

export function isBotAvatarShape(value: unknown): value is BotAvatarShape {
  return (BOT_AVATAR_SHAPES as readonly unknown[]).includes(value);
}

export function isBotAvatarColor(value: unknown): value is BotAvatarColor {
  return (BOT_AVATAR_COLORS as readonly unknown[]).includes(value);
}

/** A look for a bot that was given none: the same name gets the same one. */
export function defaultBotAvatar(name: string): { shape: BotAvatarShape; color: BotAvatarColor } {
  let hash = 0;
  for (const char of name.trim().toLowerCase()) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  // Black is a choice, never a default.
  const colors = BOT_AVATAR_COLORS.filter((color) => color !== 'black');
  return { shape: BOT_AVATAR_SHAPES[hash % BOT_AVATAR_SHAPES.length], color: colors[(hash >>> 3) % colors.length] };
}

/** A folder name made of a bot's name: lowercase letters, digits and hyphens. */
export function botFolderName(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug || 'bot';
}

function parseTime(time: string): { hours: number; minutes: number } | null {
  const match = TIME.exec(time.trim());
  return match ? { hours: Number(match[1]), minutes: Number(match[2]) } : null;
}

/** The schedule as it is kept, or why it cannot be. */
export function normalizeBotRoutineSchedule(value: unknown): { schedule: BotRoutineSchedule } | { error: string } {
  if (!value || typeof value !== 'object') return { error: 'A routine needs a schedule.' };
  const input = value as Record<string, unknown>;
  if (input.kind === 'interval') {
    const minutes = Math.round(Number(input.minutes));
    if (!Number.isFinite(minutes) || minutes < BOT_LIMITS.minIntervalMinutes) {
      return { error: `A routine runs at most every ${BOT_LIMITS.minIntervalMinutes} minutes.` };
    }
    return { schedule: { kind: 'interval', minutes: Math.min(minutes, 7 * 24 * 60) } };
  }
  const time = typeof input.time === 'string' ? parseTime(input.time) : null;
  if (!time) return { error: 'The time is hours and minutes, such as 09:00.' };
  const clock = `${String(time.hours).padStart(2, '0')}:${String(time.minutes).padStart(2, '0')}`;
  if (input.kind === 'daily') return { schedule: { kind: 'daily', time: clock } };
  if (input.kind === 'weekly') {
    const day = Math.round(Number(input.day));
    if (!Number.isInteger(day) || day < 0 || day > 6) return { error: 'The day is 0 (Sunday) to 6 (Saturday).' };
    return { schedule: { kind: 'weekly', day, time: clock } };
  }
  return { error: 'A routine runs daily, weekly, or every so many minutes.' };
}

/** When a schedule is next due after `from`, in this computer's own time. */
export function nextBotRoutineRun(schedule: BotRoutineSchedule, from: number): number {
  if (schedule.kind === 'interval') return from + schedule.minutes * 60_000;
  const time = parseTime(schedule.time) ?? { hours: 9, minutes: 0 };
  const next = new Date(from);
  next.setHours(time.hours, time.minutes, 0, 0);
  if (schedule.kind === 'weekly') {
    let days = schedule.day - next.getDay();
    if (days < 0 || (days === 0 && next.getTime() <= from)) days += 7;
    next.setDate(next.getDate() + days);
    return next.getTime();
  }
  if (next.getTime() <= from) next.setDate(next.getDate() + 1);
  return next.getTime();
}

function clockLabel(time: string): string {
  const parsed = parseTime(time);
  if (!parsed) return time;
  const hour = parsed.hours % 12 || 12;
  return `${hour}:${String(parsed.minutes).padStart(2, '0')} ${parsed.hours < 12 ? 'AM' : 'PM'}`;
}

/** "Daily 9:00 AM", "Mondays 9:00 AM", "Every 2 hours". */
export function describeBotRoutineSchedule(schedule: BotRoutineSchedule): string {
  if (schedule.kind === 'daily') return `Daily ${clockLabel(schedule.time)}`;
  if (schedule.kind === 'weekly') return `${DAYS[schedule.day] ?? 'Weekly'}s ${clockLabel(schedule.time)}`;
  if (schedule.minutes % 60 === 0) return schedule.minutes === 60 ? 'Every hour' : `Every ${schedule.minutes / 60} hours`;
  return `Every ${schedule.minutes} minutes`;
}

/**
 * The label a routine's finding carries in the bot's conversation; the chat
 * draws it as one line that opens the run.
 */
export function botRoutineReportLabel(names: string[]): string {
  const unique = [...new Set(names)];
  return `Routine${unique.length === 1 ? '' : 's'}: ${unique.join(' · ')}`;
}

const ROUTINE_LABEL = /^Routines?: ([\s\S]+)$/;

export function botRoutineNamesOfLabel(text: string): string[] | null {
  const match = ROUTINE_LABEL.exec(text);
  return match ? match[1].split(' · ').filter(Boolean) : null;
}

/** The whole reply of a run that found nothing the person needs. */
export const BOT_ROUTINE_NOTHING = 'NOTHING';

/** Whether a run's reply says it found nothing: that word alone, however it is dressed. */
export function isBotRoutineNothing(reply: string): boolean {
  return /^[\s"'`*_.]*nothing[\s"'`*_.!]*$/i.test(reply);
}
