// What Aegis keeps of bots: one row per bot (the conversation it is, its name,
// role, standing instructions and face, its folder), its routines, and the
// runs of those. A bot's notes
// are files in its folder, not rows here.

import type { BotAvatarColor, BotAvatarShape, BotRoutineAccess, BotRoutineOutcome, BotRoutineSchedule, BotTaskGiver, BotTaskInfo } from '../../../shared/bots';
import { isBotAvatarColor, isBotAvatarShape } from '../../../shared/bots';

export interface BotDb {
  exec(sql: string): unknown;
  prepare(sql: string): {
    run(...params: unknown[]): { changes: number | bigint; lastInsertRowid?: number | bigint };
    get(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
  };
}

export interface BotRecord {
  id: string;
  sessionId: string;
  name: string;
  role: string;
  /** Kept in the `description` column, which it grew out of. */
  instructions: string;
  avatarShape: BotAvatarShape;
  avatarColor: BotAvatarColor;
  folder: string;
  createdAt: number;
  updatedAt: number;
}

export interface BotRoutineRecord {
  id: string;
  botId: string;
  name: string;
  prompt: string;
  schedule: BotRoutineSchedule;
  access: BotRoutineAccess;
  enabled: boolean;
  pausedReason: string | null;
  nextRunAt: number | null;
  lastRunAt: number | null;
  lastOutcome: BotRoutineOutcome | null;
  lastError: string | null;
  lastRunSessionId: string | null;
  failureCount: number;
  createdAt: number;
  updatedAt: number;
}

export type BotRunStatus = 'running' | BotRoutineOutcome;

export interface BotRunRecord {
  id: string;
  routineId: string;
  botId: string;
  sessionId: string | null;
  status: BotRunStatus;
  /** What the run said, when it found something. */
  summary: string | null;
  error: string | null;
  scheduledFor: number;
  startedAt: number;
  finishedAt: number | null;
  /** When the bot's conversation took what it found; null while that waits. */
  deliveredAt: number | null;
}

type BotRow = {
  id: string;
  session_id: string;
  name: string;
  role: string | null;
  description: string;
  avatar_shape: string;
  avatar_color: string;
  folder: string;
  created_at: number;
  updated_at: number;
};

type RoutineRow = {
  id: string;
  bot_id: string;
  name: string;
  prompt: string;
  schedule: string;
  access: string;
  enabled: number;
  paused_reason: string | null;
  next_run_at: number | null;
  last_run_at: number | null;
  last_outcome: string | null;
  last_error: string | null;
  last_run_session_id: string | null;
  failure_count: number;
  created_at: number;
  updated_at: number;
};

type RunRow = {
  id: string;
  routine_id: string;
  bot_id: string;
  session_id: string | null;
  status: string;
  summary: string | null;
  error: string | null;
  scheduled_for: number;
  started_at: number;
  finished_at: number | null;
  delivered_at: number | null;
};

type TaskRow = { session_id: string; bot_id: string; given_by: string; asked_by_bot?: string | null; created_at: number };

function taskFromRow(row: TaskRow): BotTaskInfo {
  const givenBy: BotTaskGiver = row.given_by === 'person' || row.given_by === 'bot' ? row.given_by : 'aegis';
  return { sessionId: row.session_id, botId: row.bot_id, givenBy, askedByBotId: givenBy === 'bot' ? (row.asked_by_bot ?? null) : null, createdAt: row.created_at };
}

function botFromRow(row: BotRow): BotRecord {
  return {
    id: row.id,
    sessionId: row.session_id,
    name: row.name,
    role: row.role ?? '',
    instructions: row.description,
    avatarShape: isBotAvatarShape(row.avatar_shape) ? row.avatar_shape : 'circle',
    avatarColor: isBotAvatarColor(row.avatar_color) ? row.avatar_color : 'orange',
    folder: row.folder,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function scheduleFrom(text: string): BotRoutineSchedule {
  try {
    const value = JSON.parse(text) as BotRoutineSchedule;
    if (value && (value.kind === 'daily' || value.kind === 'weekly' || value.kind === 'interval')) return value;
  } catch {
    // A row that cannot be read runs daily at nine: it stays visible, and editable.
  }
  return { kind: 'daily', time: '09:00' };
}

const OUTCOMES = new Set(['nothing', 'reported', 'failed']);

function routineFromRow(row: RoutineRow): BotRoutineRecord {
  return {
    id: row.id,
    botId: row.bot_id,
    name: row.name,
    prompt: row.prompt,
    schedule: scheduleFrom(row.schedule),
    access: row.access === 'bot' ? 'bot' : 'read',
    enabled: row.enabled === 1,
    pausedReason: row.paused_reason,
    nextRunAt: row.next_run_at,
    lastRunAt: row.last_run_at,
    lastOutcome: row.last_outcome && OUTCOMES.has(row.last_outcome) ? (row.last_outcome as BotRoutineOutcome) : null,
    lastError: row.last_error,
    lastRunSessionId: row.last_run_session_id,
    failureCount: row.failure_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function runFromRow(row: RunRow): BotRunRecord {
  return {
    id: row.id,
    routineId: row.routine_id,
    botId: row.bot_id,
    sessionId: row.session_id,
    status: row.status === 'running' || OUTCOMES.has(row.status) ? (row.status as BotRunStatus) : 'failed',
    summary: row.summary,
    error: row.error,
    scheduledFor: row.scheduled_for,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    deliveredAt: row.delivered_at,
  };
}

export class BotStore {
  constructor(private readonly db: BotDb) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS bots (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        avatar_shape TEXT NOT NULL,
        avatar_color TEXT NOT NULL,
        folder TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )
    `);
    // A table made before bots had a role gets the column.
    const columns = db.prepare('PRAGMA table_info(bots)').all() as Array<{ name: string }>;
    if (!columns.some((column) => column.name === 'role')) db.exec("ALTER TABLE bots ADD COLUMN role TEXT NOT NULL DEFAULT ''");
    db.exec(`
      CREATE TABLE IF NOT EXISTS bot_routines (
        id TEXT PRIMARY KEY,
        bot_id TEXT NOT NULL,
        name TEXT NOT NULL,
        prompt TEXT NOT NULL,
        schedule TEXT NOT NULL,
        access TEXT NOT NULL DEFAULT 'read',
        enabled INTEGER NOT NULL DEFAULT 1,
        paused_reason TEXT,
        next_run_at INTEGER,
        last_run_at INTEGER,
        last_outcome TEXT,
        last_error TEXT,
        last_run_session_id TEXT,
        failure_count INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_bot_routines_due ON bot_routines(enabled, next_run_at)');
    db.exec(`
      CREATE TABLE IF NOT EXISTS bot_routine_runs (
        id TEXT PRIMARY KEY,
        routine_id TEXT NOT NULL,
        bot_id TEXT NOT NULL,
        session_id TEXT,
        status TEXT NOT NULL,
        summary TEXT,
        error TEXT,
        scheduled_for INTEGER NOT NULL,
        started_at INTEGER NOT NULL,
        finished_at INTEGER,
        delivered_at INTEGER
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_bot_routine_runs_routine ON bot_routine_runs(routine_id, started_at)');
    // The tasks bots do: one row per task session, naming its bot and who gave it.
    db.exec(`
      CREATE TABLE IF NOT EXISTS bot_tasks (
        session_id TEXT PRIMARY KEY,
        bot_id TEXT NOT NULL,
        given_by TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_bot_tasks_bot ON bot_tasks(bot_id, created_at)');
    const taskColumns = db.prepare('PRAGMA table_info(bot_tasks)').all() as Array<{ name: string }>;
    if (!taskColumns.some((column) => column.name === 'asked_by_bot')) db.exec('ALTER TABLE bot_tasks ADD COLUMN asked_by_bot TEXT');
  }

  // ---- Tasks ----

  /** Every task a bot does, newest first; of one bot when it is named. */
  tasks(botId?: string): BotTaskInfo[] {
    const rows = (botId
      ? this.db.prepare('SELECT * FROM bot_tasks WHERE bot_id = ? ORDER BY created_at DESC, rowid DESC').all(botId)
      : this.db.prepare('SELECT * FROM bot_tasks ORDER BY created_at DESC, rowid DESC').all()) as TaskRow[];
    return rows.map(taskFromRow);
  }

  taskOfSession(sessionId: string): BotTaskInfo | null {
    const row = this.db.prepare('SELECT * FROM bot_tasks WHERE session_id = ?').get(sessionId) as TaskRow | undefined;
    return row ? taskFromRow(row) : null;
  }

  /** A task is a bot's from now on; one that was another's becomes this one's. */
  insertTask(task: BotTaskInfo): void {
    this.db
      .prepare('INSERT OR REPLACE INTO bot_tasks (session_id, bot_id, given_by, asked_by_bot, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(task.sessionId, task.botId, task.givenBy, task.askedByBotId ?? null, task.createdAt);
  }

  removeTask(sessionId: string): boolean {
    return Number(this.db.prepare('DELETE FROM bot_tasks WHERE session_id = ?').run(sessionId).changes) > 0;
  }

  // ---- Bots ----

  bots(): BotRecord[] {
    return (this.db.prepare('SELECT * FROM bots ORDER BY created_at ASC').all() as BotRow[]).map(botFromRow);
  }

  bot(id: string): BotRecord | null {
    const row = this.db.prepare('SELECT * FROM bots WHERE id = ?').get(id) as BotRow | undefined;
    return row ? botFromRow(row) : null;
  }

  botOfSession(sessionId: string): BotRecord | null {
    const row = this.db.prepare('SELECT * FROM bots WHERE session_id = ?').get(sessionId) as BotRow | undefined;
    return row ? botFromRow(row) : null;
  }

  insertBot(bot: BotRecord): void {
    this.db
      .prepare(
        `INSERT INTO bots (id, session_id, name, role, description, avatar_shape, avatar_color, folder, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(bot.id, bot.sessionId, bot.name, bot.role, bot.instructions, bot.avatarShape, bot.avatarColor, bot.folder, bot.createdAt, bot.updatedAt);
  }

  updateBot(id: string, patch: Pick<BotRecord, 'name' | 'role' | 'instructions' | 'avatarShape' | 'avatarColor'>, at: number): void {
    this.db
      .prepare('UPDATE bots SET name = ?, role = ?, description = ?, avatar_shape = ?, avatar_color = ?, updated_at = ? WHERE id = ?')
      .run(patch.name, patch.role, patch.instructions, patch.avatarShape, patch.avatarColor, at, id);
  }

  /** The bot, its routines and their runs. Its folder is the person's and stays. */
  removeBot(id: string): void {
    this.db.prepare('DELETE FROM bot_routine_runs WHERE bot_id = ?').run(id);
    this.db.prepare('DELETE FROM bot_routines WHERE bot_id = ?').run(id);
    // Its tasks stay, as ordinary tasks.
    this.db.prepare('DELETE FROM bot_tasks WHERE bot_id = ?').run(id);
    this.db.prepare('DELETE FROM bots WHERE id = ?').run(id);
  }

  // ---- Routines ----

  routines(botId?: string): BotRoutineRecord[] {
    const rows = botId
      ? this.db.prepare('SELECT * FROM bot_routines WHERE bot_id = ? ORDER BY created_at ASC').all(botId)
      : this.db.prepare('SELECT * FROM bot_routines ORDER BY created_at ASC').all();
    return (rows as RoutineRow[]).map(routineFromRow);
  }

  routine(id: string): BotRoutineRecord | null {
    const row = this.db.prepare('SELECT * FROM bot_routines WHERE id = ?').get(id) as RoutineRow | undefined;
    return row ? routineFromRow(row) : null;
  }

  /** Routines whose time has come, earliest first. */
  dueRoutines(now: number): BotRoutineRecord[] {
    return (
      this.db
        .prepare('SELECT * FROM bot_routines WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ? ORDER BY next_run_at ASC')
        .all(now) as RoutineRow[]
    ).map(routineFromRow);
  }

  insertRoutine(routine: BotRoutineRecord): void {
    this.db
      .prepare(
        `INSERT INTO bot_routines (id, bot_id, name, prompt, schedule, access, enabled, paused_reason, next_run_at, failure_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      )
      .run(
        routine.id,
        routine.botId,
        routine.name,
        routine.prompt,
        JSON.stringify(routine.schedule),
        routine.access,
        routine.enabled ? 1 : 0,
        routine.pausedReason,
        routine.nextRunAt,
        routine.createdAt,
        routine.updatedAt,
      );
  }

  updateRoutine(
    id: string,
    patch: Pick<BotRoutineRecord, 'name' | 'prompt' | 'schedule' | 'access' | 'enabled' | 'pausedReason' | 'nextRunAt'>,
    at: number,
  ): void {
    this.db
      .prepare(
        `UPDATE bot_routines SET name = ?, prompt = ?, schedule = ?, access = ?, enabled = ?, paused_reason = ?, next_run_at = ?,
           failure_count = CASE WHEN ? = 1 THEN 0 ELSE failure_count END, updated_at = ? WHERE id = ?`,
      )
      .run(patch.name, patch.prompt, JSON.stringify(patch.schedule), patch.access, patch.enabled ? 1 : 0, patch.pausedReason, patch.nextRunAt, patch.enabled ? 1 : 0, at, id);
  }

  setNextRun(id: string, nextRunAt: number | null): void {
    this.db.prepare('UPDATE bot_routines SET next_run_at = ? WHERE id = ?').run(nextRunAt, id);
  }

  /** How a run ended, on its routine: a failure counts up, anything else starts the count again. */
  recordOutcome(id: string, outcome: BotRoutineOutcome, error: string | null, sessionId: string | null, at: number): BotRoutineRecord | null {
    this.db
      .prepare(
        `UPDATE bot_routines SET last_run_at = ?, last_outcome = ?, last_error = ?, last_run_session_id = ?,
           failure_count = CASE WHEN ? = 'failed' THEN failure_count + 1 ELSE 0 END, updated_at = ? WHERE id = ?`,
      )
      .run(at, outcome, error, sessionId, outcome, at, id);
    return this.routine(id);
  }

  pauseRoutine(id: string, reason: string, at: number): void {
    this.db.prepare('UPDATE bot_routines SET enabled = 0, paused_reason = ?, next_run_at = NULL, updated_at = ? WHERE id = ?').run(reason, at, id);
  }

  removeRoutine(id: string): void {
    this.db.prepare('DELETE FROM bot_routine_runs WHERE routine_id = ?').run(id);
    this.db.prepare('DELETE FROM bot_routines WHERE id = ?').run(id);
  }

  // ---- Runs ----

  insertRun(run: BotRunRecord): void {
    this.db
      .prepare(
        `INSERT INTO bot_routine_runs (id, routine_id, bot_id, session_id, status, summary, error, scheduled_for, started_at, finished_at, delivered_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(run.id, run.routineId, run.botId, run.sessionId, run.status, run.summary, run.error, run.scheduledFor, run.startedAt, run.finishedAt, run.deliveredAt);
  }

  bindRunSession(id: string, sessionId: string): void {
    this.db.prepare('UPDATE bot_routine_runs SET session_id = ? WHERE id = ?').run(sessionId, id);
  }

  finishRun(id: string, status: BotRoutineOutcome, summary: string | null, error: string | null, at: number): void {
    this.db.prepare('UPDATE bot_routine_runs SET status = ?, summary = ?, error = ?, finished_at = ? WHERE id = ? AND status = ?').run(status, summary, error, at, id, 'running');
  }

  run(id: string): BotRunRecord | null {
    const row = this.db.prepare('SELECT * FROM bot_routine_runs WHERE id = ?').get(id) as RunRow | undefined;
    return row ? runFromRow(row) : null;
  }

  runningRuns(): BotRunRecord[] {
    return (this.db.prepare("SELECT * FROM bot_routine_runs WHERE status = 'running'").all() as RunRow[]).map(runFromRow);
  }

  /** What runs found that the bot's conversation has not taken yet, oldest first. */
  undelivered(botId: string): BotRunRecord[] {
    return (
      this.db
        .prepare("SELECT * FROM bot_routine_runs WHERE bot_id = ? AND status = 'reported' AND delivered_at IS NULL ORDER BY finished_at ASC")
        .all(botId) as RunRow[]
    ).map(runFromRow);
  }

  markDelivered(ids: string[], at: number | null): void {
    const mark = this.db.prepare('UPDATE bot_routine_runs SET delivered_at = ? WHERE id = ?');
    for (const id of ids) mark.run(at, id);
  }

  /** The run a session is; null for any other session. */
  runOfSession(sessionId: string): BotRunRecord | null {
    const row = this.db.prepare('SELECT * FROM bot_routine_runs WHERE session_id = ?').get(sessionId) as RunRow | undefined;
    return row ? runFromRow(row) : null;
  }

  /** Runs of a routine beyond the newest `keep`, which have ended and been taken: theirs to be put away. */
  runsBeyond(routineId: string, keep: number): BotRunRecord[] {
    return (
      this.db
        .prepare(
          `SELECT * FROM bot_routine_runs WHERE routine_id = ? AND status != 'running'
             AND NOT (status = 'reported' AND delivered_at IS NULL)
           ORDER BY started_at DESC LIMIT -1 OFFSET ?`,
        )
        .all(routineId, keep) as RunRow[]
    ).map(runFromRow);
  }

  removeRun(id: string): void {
    this.db.prepare('DELETE FROM bot_routine_runs WHERE id = ?').run(id);
  }
}
