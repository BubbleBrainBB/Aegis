// What Aegis keeps of bots: one row per bot (the conversation it is, its name,
// role, standing instructions and face, its folder), and one per task a bot
// does. A bot's notes are files in its folder, not rows here; what it runs on
// a schedule is an automation (session-store).

import type { BotAvatarColor, BotAvatarShape, BotTaskGiver, BotTaskInfo } from '../../../shared/bots';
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
  /** What its tasks run on: null when none was set, '' for the agent's own model. */
  defaultModel: string | null;
  defaultEffort: string | null;
  createdAt: number;
  updatedAt: number;
}

/**
 * A routine as bots had them before automations took them over: read once,
 * to be made an automation its bot runs.
 */
export interface LegacyBotRoutine {
  botId: string;
  name: string;
  prompt: string;
  schedule: { kind: 'daily'; time: string } | { kind: 'weekly'; day: number; time: string } | { kind: 'interval'; minutes: number };
  enabled: boolean;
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
  default_model?: string | null;
  default_effort?: string | null;
  created_at: number;
  updated_at: number;
};

type TaskRow = { session_id: string; bot_id: string; given_by: string; asked_by_bot?: string | null; given_name?: string | null; created_at: number };

function taskFromRow(row: TaskRow): BotTaskInfo {
  const givenBy: BotTaskGiver = row.given_by === 'person' || row.given_by === 'bot' || row.given_by === 'automation' ? row.given_by : 'aegis';
  return {
    sessionId: row.session_id,
    botId: row.bot_id,
    givenBy,
    askedByBotId: givenBy === 'bot' ? (row.asked_by_bot ?? null) : null,
    automationName: givenBy === 'automation' ? (row.given_name ?? null) : null,
    createdAt: row.created_at,
  };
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
    defaultModel: typeof row.default_model === 'string' ? row.default_model : null,
    defaultEffort: typeof row.default_effort === 'string' && row.default_effort ? row.default_effort : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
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
    // What a bot's tasks run on, set when it is made or on its settings page; NULL in a bot made before.
    if (!columns.some((column) => column.name === 'default_model')) db.exec('ALTER TABLE bots ADD COLUMN default_model TEXT');
    if (!columns.some((column) => column.name === 'default_effort')) db.exec('ALTER TABLE bots ADD COLUMN default_effort TEXT');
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
    if (!taskColumns.some((column) => column.name === 'given_name')) db.exec('ALTER TABLE bot_tasks ADD COLUMN given_name TEXT');
  }

  // ---- Routines, as they were ----

  /**
   * The routines a profile still holds from before automations took them
   * over, and the hidden sessions their runs left. Null when there are no
   * such tables.
   */
  legacyRoutines(): { routines: LegacyBotRoutine[]; runSessionIds: string[] } | null {
    const has = (table: string) => Boolean(this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table));
    if (!has('bot_routines')) return null;
    const rows = this.db.prepare('SELECT bot_id, name, prompt, schedule, enabled FROM bot_routines ORDER BY created_at ASC').all() as Array<{
      bot_id: string;
      name: string;
      prompt: string;
      schedule: string;
      enabled: number;
    }>;
    const routines = rows.map((row): LegacyBotRoutine => {
      let schedule: LegacyBotRoutine['schedule'] = { kind: 'daily', time: '09:00' };
      try {
        const value = JSON.parse(row.schedule) as LegacyBotRoutine['schedule'];
        if (value && (value.kind === 'daily' || value.kind === 'weekly' || value.kind === 'interval')) schedule = value;
      } catch {
        // One that cannot be read runs daily at nine: it stays visible, and editable.
      }
      return { botId: row.bot_id, name: row.name, prompt: row.prompt, schedule, enabled: row.enabled === 1 };
    });
    const runSessionIds = has('bot_routine_runs')
      ? (this.db.prepare('SELECT session_id FROM bot_routine_runs WHERE session_id IS NOT NULL').all() as Array<{ session_id: string }>).map((row) => row.session_id)
      : [];
    return { routines, runSessionIds };
  }

  /** The routine tables go once what they held has been taken over. */
  dropLegacyRoutines(): void {
    this.db.exec('DROP TABLE IF EXISTS bot_routine_runs');
    this.db.exec('DROP TABLE IF EXISTS bot_routines');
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
      .prepare('INSERT OR REPLACE INTO bot_tasks (session_id, bot_id, given_by, asked_by_bot, given_name, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(task.sessionId, task.botId, task.givenBy, task.askedByBotId ?? null, task.automationName ?? null, task.createdAt);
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
        `INSERT INTO bots (id, session_id, name, role, description, avatar_shape, avatar_color, folder, default_model, default_effort, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        bot.id,
        bot.sessionId,
        bot.name,
        bot.role,
        bot.instructions,
        bot.avatarShape,
        bot.avatarColor,
        bot.folder,
        bot.defaultModel ?? null,
        bot.defaultEffort ?? null,
        bot.createdAt,
        bot.updatedAt,
      );
  }

  updateBot(id: string, patch: Pick<BotRecord, 'name' | 'role' | 'instructions' | 'avatarShape' | 'avatarColor'>, at: number): void {
    this.db
      .prepare('UPDATE bots SET name = ?, role = ?, description = ?, avatar_shape = ?, avatar_color = ?, updated_at = ? WHERE id = ?')
      .run(patch.name, patch.role, patch.instructions, patch.avatarShape, patch.avatarColor, at, id);
  }

  /** What a bot's tasks run on from now on. */
  updateDefaults(id: string, defaults: Pick<BotRecord, 'defaultModel' | 'defaultEffort'>, at: number): void {
    this.db.prepare('UPDATE bots SET default_model = ?, default_effort = ?, updated_at = ? WHERE id = ?').run(defaults.defaultModel, defaults.defaultEffort, at, id);
  }

  /** The bot. Its folder is the person's and stays. */
  removeBot(id: string): void {
    // Its tasks stay, as ordinary tasks.
    this.db.prepare('DELETE FROM bot_tasks WHERE bot_id = ?').run(id);
    this.db.prepare('DELETE FROM bots WHERE id = ?').run(id);
  }
}
