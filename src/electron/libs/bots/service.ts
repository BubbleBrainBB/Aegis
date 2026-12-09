// Bots in the app: what making a bot does (from nothing, or of a conversation
// that exists), what the bot's agent is told with its turns, and which tasks
// are a bot's. A bot's agent is the one its conversation runs on, the one the
// person picked for it, so nothing here is specific to an agent. What a bot
// does on a schedule is an automation it runs (the Automations page): each
// run is a task of the bot's, started by the automation scheduler.

import { join } from 'node:path';
import {
  BOT_CREATED_LABEL,
  BOT_LIMITS,
  botContextLimit,
  botFolderName,
  botInstructionsOf,
  botRoleOf,
  defaultBotAvatar,
  isBotAvatarColor,
  isBotAvatarShape,
  type BotCreateDraft,
  type BotDraft,
  type BotInfo,
  type BotNoteInfo,
  type BotResult,
  type BotTaskGiver,
  type BotTaskInfo,
  type BotDefaults,
  botDefaultsOf,
} from '../../../shared/bots';
import type { BotRecord, BotStore, LegacyBotRoutine } from './store';

export interface BotSession {
  id: string;
  title: string;
  provider: string;
  /** The model it runs on, when one is set. */
  model?: string | null;
  /** The short number the person knows a task by. */
  number?: number | null;
  cwd: string | null;
  /** A turn of it runs now. */
  busy: boolean;
  /** The Mac it runs on, when that is not this one. */
  device?: string | null;
}

/** The conversation of a bot made from nothing, and the first turn of it. */
export interface BotConversationStart {
  /** The agent the person picked. */
  provider: string;
  title: string;
  /** The bot's own folder: the conversation belongs to no project. */
  cwd: string;
  /** What the conversation shows in place of a message nobody typed. */
  shown: string;
  /** What the agent is told. */
  prompt: string;
  /** The model and reasoning level the person picked for the bot, when they picked any. */
  defaults?: BotDefaults;
}

/** One thing said in a bot's conversation. */
export interface BotChatLine {
  who: 'person' | 'bot' | 'aegis';
  text: string;
}

/** An automation a bot runs, as the bot is told of it. */
export interface BotAutomation {
  name: string;
  /** "Daily 9:00 AM". */
  schedule: string;
  enabled: boolean;
}

export interface BotNotes {
  index(): Array<{ name: string; description: string; updatedAt: number; bytes: number }>;
  read(name: string): { content: string } | { error: string };
}

export interface BotHost {
  now(): number;
  newId(): string;
  session(id: string): BotSession | null;
  /** Why a conversation cannot be made a bot; null when it can. */
  ineligible(sessionId: string): string | null;
  /** Why a bot cannot be made on an agent; null when it can. */
  agentRefusal(provider: string): string | null;
  /**
   * Starts the conversation of a bot made from nothing, on its agent, with
   * its first turn. `onCreated` is called as soon as the conversation exists;
   * the answer is whether its agent started.
   */
  startConversation(input: BotConversationStart, onCreated: (sessionId: string) => void): Promise<boolean>;
  /**
   * Puts a conversation's agent on an empty thread; false when it cannot be
   * done now (a turn runs or is being sent). `automatic`: its context filled
   * up, nobody asked.
   */
  freshThread(sessionId: string, automatic: boolean): boolean;
  /** What was said in a conversation, oldest first: the person's messages, the agent's replies, and what Aegis sent. */
  conversation(sessionId: string): BotChatLine[];
  /** The folder that holds every bot's own folder. */
  botsRoot(): string;
  exists(path: string): boolean;
  makeFolder(path: string): void;
  notes(folder: string): BotNotes;
  /** The person's projects, for a task whose brief names one. */
  projects(): Array<{ name: string; path: string }>;
  /** The automations a bot runs: what each is called and when it runs. */
  automations(botId: string): BotAutomation[];
  /** A bot is gone: what it ran on a schedule goes with it. */
  removeAutomations(botId: string): void;
  /** A routine a bot had before automations took routines over becomes an automation the bot runs. */
  adoptRoutine?(routine: LegacyBotRoutine): void;
  /** Puts away the hidden session a routine's run left. */
  removeSession?(sessionId: string): void;
  /** Something a window shows about bots changed. */
  changed(): void;
}

/** How many of a bot's turns pass before it is told who it is in full again. */
const CONTEXT_EVERY = 20;
/** Notes this small in all go to the bot whole; of more it gets the list. */
const NOTES_INLINE_BYTES = 4_000;
/**
 * Notes a task on another Mac gets in full, in all: it cannot open the rest
 * there. What Aegis adds to a task's first message there may be 64,000
 * characters; the bot's other words and the brief take the remainder.
 */
const REMOTE_NOTES_BYTES = 40_000;
/** Said after the read_session hint: a task done on another Mac has no number here, and read_session reads this Mac only. */
const REMOTE_TASKS_NOTE = ' One done on another computer has no number and cannot be read from here: the person can open it in Aegis.';

const CONTROL = /[\u0000-\u001f\u007f]/;

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** A fence no backtick run inside the text can close. */
function fenced(text: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((match) => match[0].length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}\n${text}\n${fence}`;
}

function notesFolder(bot: Pick<BotRecord, 'folder'>): string {
  return join(bot.folder, 'notes');
}

/**
 * `away`: for a task on another Mac, which cannot open them: each note whole
 * while they fit in REMOTE_NOTES_BYTES, smallest first, and the rest named
 * as left out.
 */
function noteLines(notes: BotNotes, away = false): { lines: string[]; signature: string } {
  let index: ReturnType<BotNotes['index']>;
  try {
    index = notes.index();
  } catch {
    return { lines: ['Your notes could not be read just now.'], signature: 'unreadable' };
  }
  const signature = index.map((note) => `${note.name}:${note.updatedAt}:${note.bytes}`).join('|');
  if (!index.length) return { lines: ['You have no notes yet.'], signature };
  if (away) {
    const lines: string[] = [];
    const left: string[] = [];
    let room = REMOTE_NOTES_BYTES;
    // The smallest first, so a single long note leaves the others whole; they are listed in their own order.
    const fits = new Set<string>();
    for (const note of [...index].sort((a, b) => a.bytes - b.bytes)) {
      if (note.bytes > room) continue;
      fits.add(note.name);
      room -= note.bytes;
    }
    for (const note of index) {
      const read = fits.has(note.name) ? notes.read(note.name) : null;
      if (read && 'content' in read) lines.push(`## ${note.name}.md`, read.content, '');
      else left.push(`- ${note.name}.md: ${note.description}`);
    }
    if (left.length) lines.push('These notes were too long to send to this computer, so only what each holds is here; ask the person before doing what one may cover:', ...left);
    return { lines, signature };
  }
  const whole = index.reduce((sum, note) => sum + note.bytes, 0) <= NOTES_INLINE_BYTES;
  const lines: string[] = [];
  for (const note of index) {
    const read = whole ? notes.read(note.name) : null;
    if (read && 'content' in read) lines.push(`## ${note.name}.md`, read.content, '');
    else lines.push(`- ${note.name}.md: ${note.description}`);
  }
  return { lines, signature };
}

/** What a bot made from nothing is told in its first turn, before who it is. */
export const BOT_GREETING_PROMPT =
  'The person just made you. Greet them in one short message that says, in your own words, what you look after, then ask in one short question what you should start with. Do nothing else in this turn: call no tool and start no work.';

/** The same, for a bot the main bot made for the person. */
export function botGreetingFromMainBot(brief: string): string {
  return [
    "Aegis, the person's main bot, just made you for them.",
    ...(brief ? [`Why: ${brief}`] : []),
    'Greet the person in one short message that says, in your own words, what you look after. Work reaches you as tasks Aegis hands you, each a task of its own that you do there, not in this conversation; the person can also write to you here. Do nothing else in this turn: call no tool and start no work.',
  ].join(' ');
}

export class BotService {
  /** Per bot conversation: turns since it was last told who it is, and what its notes and automations were then. */
  private readonly told = new Map<string, { turns: number; signature: string }>();
  /** Bot conversations whose agent was put on an empty thread and has not been told so yet, with what was said last. */
  private readonly freshened = new Map<string, string[]>();
  /** Per bot conversation: how full its agent's context is, and how it stood when it last started empty. */
  private readonly context = new Map<string, { used: number; window: number; baseline: number | null; turnsSinceFresh: number | null; stale: boolean }>();
  /** Set by a test or a probe: the limit in tokens, in place of the one worked out from the window. */
  contextLimitOverride: number | null = null;

  constructor(
    private readonly store: BotStore,
    private readonly host: BotHost,
  ) {}

  // ---- Bots ----

  list(): BotInfo[] {
    return this.store.bots();
  }

  ofSession(sessionId: string | null | undefined): BotInfo | null {
    return sessionId ? this.store.botOfSession(sessionId) : null;
  }

  private checkName(name: string, except?: string): string | null {
    if (!name) return 'A bot needs a name.';
    if (name.length > BOT_LIMITS.name) return `The name is at most ${BOT_LIMITS.name} characters.`;
    if (CONTROL.test(name)) return 'The name cannot hold line breaks.';
    const taken = this.store.bots().some((bot) => bot.id !== except && bot.name.toLowerCase() === name.toLowerCase());
    return taken ? `There is already a bot called "${name}".` : null;
  }

  private look(draft: BotDraft, name: string): Pick<BotRecord, 'avatarShape' | 'avatarColor'> {
    const fallback = defaultBotAvatar(name);
    return {
      avatarShape: isBotAvatarShape(draft.avatarShape) ? draft.avatarShape : fallback.shape,
      avatarColor: isBotAvatarColor(draft.avatarColor) ? draft.avatarColor : fallback.color,
    };
  }

  /** A folder of the bot's own, named after it; a number is added when that name is taken. */
  private claimFolder(name: string): string {
    const root = this.host.botsRoot();
    const base = botFolderName(name);
    let folder = join(root, base);
    for (let n = 2; this.host.exists(folder); n += 1) folder = join(root, `${base}-${n}`);
    this.host.makeFolder(join(folder, 'notes'));
    return folder;
  }

  make(sessionId: string, draft: BotDraft): BotResult<{ bot: BotInfo }> {
    if (this.store.botOfSession(sessionId)) return { ok: false, error: 'This conversation is already a bot.' };
    const session = this.host.session(sessionId);
    if (!session) return { ok: false, error: 'This conversation could not be found.' };
    const refusal = this.host.ineligible(sessionId);
    if (refusal) return { ok: false, error: refusal };
    if (this.store.bots().length >= BOT_LIMITS.bots) return { ok: false, error: `There can be at most ${BOT_LIMITS.bots} bots.` };
    const name = oneLine(draft.name ?? '');
    const invalid = this.checkName(name);
    if (invalid) return { ok: false, error: invalid };
    let folder: string;
    try {
      folder = this.claimFolder(name);
    } catch (error) {
      return { ok: false, error: `Its folder could not be made: ${error instanceof Error ? error.message : String(error)}` };
    }
    const now = this.host.now();
    const bot: BotRecord = {
      id: this.host.newId(),
      sessionId,
      name,
      role: botRoleOf(draft.role),
      instructions: botInstructionsOf(draft.instructions),
      ...this.look(draft, name),
      folder,
      // It goes on as the conversation did: its tasks take the conversation's model until defaults are set.
      defaultModel: null,
      defaultEffort: null,
      createdAt: now,
      updatedAt: now,
    };
    this.store.insertBot(bot);
    this.host.changed();
    return { ok: true, bot };
  }

  /**
   * Makes a bot from nothing: a conversation of its own, in its own folder,
   * on the agent the person picked, which greets them and asks where to
   * start. The bot is there as soon as its conversation is; an agent that
   * then fails to start leaves a bot the person can write to again.
   */
  async create(draft: BotCreateDraft): Promise<BotResult<{ bot: BotInfo; started: boolean }>> {
    if (this.store.bots().length >= BOT_LIMITS.bots) return { ok: false, error: `There can be at most ${BOT_LIMITS.bots} bots.` };
    const name = oneLine(draft?.name ?? '');
    const invalid = this.checkName(name);
    if (invalid) return { ok: false, error: invalid };
    const provider = typeof draft.provider === 'string' ? draft.provider.trim() : '';
    if (!provider) return { ok: false, error: 'Pick the agent the bot runs on.' };
    const refusal = this.host.agentRefusal(provider);
    if (refusal) return { ok: false, error: refusal };
    let folder: string;
    try {
      folder = this.claimFolder(name);
    } catch (error) {
      return { ok: false, error: `Its folder could not be made: ${error instanceof Error ? error.message : String(error)}` };
    }
    const now = this.host.now();
    const defaults = botDefaultsOf(draft.defaultModel, draft.defaultEffort);
    const pending: Omit<BotRecord, 'sessionId'> = {
      id: this.host.newId(),
      name,
      role: botRoleOf(draft.role),
      instructions: botInstructionsOf(draft.instructions),
      ...this.look(draft, name),
      folder,
      defaultModel: defaults.model,
      defaultEffort: defaults.effort,
      createdAt: now,
      updatedAt: now,
    };
    // Set from the callback, which the compiler cannot follow into a plain variable.
    const made: { bot: BotRecord | null } = { bot: null };
    let started = false;
    try {
      started = await this.host.startConversation(
        {
          provider,
          title: name,
          cwd: folder,
          shown: BOT_CREATED_LABEL,
          ...(defaults.model !== null || defaults.effort !== null ? { defaults } : {}),
          prompt: [
            draft.madeByMainBot ? botGreetingFromMainBot(oneLine(draft.madeByMainBot.brief ?? '').slice(0, BOT_LIMITS.brief)) : BOT_GREETING_PROMPT,
            this.contextOf({ ...pending, sessionId: '' }, null),
          ].join(''),
        },
        (sessionId) => {
          const bot: BotRecord = { ...pending, sessionId };
          this.store.insertBot(bot);
          made.bot = bot;
          // Its first turn already says who it is.
          this.told.set(sessionId, { turns: 1, signature: this.signatureOf(bot) });
          this.host.changed();
        },
      );
    } catch (error) {
      if (!made.bot) return { ok: false, error: `Its conversation could not be started: ${error instanceof Error ? error.message : String(error)}` };
    }
    if (!made.bot) return { ok: false, error: 'Its conversation could not be started.' };
    return { ok: true, bot: made.bot, started };
  }

  update(id: string, draft: BotDraft): BotResult<{ bot: BotInfo }> {
    const bot = this.store.bot(id);
    if (!bot) return { ok: false, error: 'This bot no longer exists.' };
    const name = oneLine(draft.name ?? bot.name);
    const invalid = this.checkName(name, id);
    if (invalid) return { ok: false, error: invalid };
    this.store.updateBot(
      id,
      {
        name,
        role: draft.role === undefined ? bot.role : botRoleOf(draft.role),
        instructions: draft.instructions === undefined ? bot.instructions : botInstructionsOf(draft.instructions),
        avatarShape: isBotAvatarShape(draft.avatarShape) ? draft.avatarShape : bot.avatarShape,
        avatarColor: isBotAvatarColor(draft.avatarColor) ? draft.avatarColor : bot.avatarColor,
      },
      this.host.now(),
    );
    // Its agent hears of its new name or job with its next turn.
    this.told.delete(bot.sessionId);
    this.host.changed();
    return { ok: true, bot: this.store.bot(id)! };
  }

  /**
   * What the bot's tasks run on from now on: the model (null for its
   * conversation's, as before defaults; '' for the agent's own) and the
   * reasoning level (null for the composer's level for that model). Tasks
   * already running keep what they started with.
   */
  setDefaults(id: string, draft: { model?: unknown; effort?: unknown }): BotResult<{ bot: BotInfo }> {
    const bot = this.store.bot(id);
    if (!bot) return { ok: false, error: 'This bot no longer exists.' };
    const defaults = botDefaultsOf(draft?.model, draft?.effort);
    this.store.updateDefaults(id, { defaultModel: defaults.model, defaultEffort: defaults.effort }, this.host.now());
    this.host.changed();
    return { ok: true, bot: this.store.bot(id)! };
  }

  /** The conversation becomes an ordinary one again. Its folder and notes stay where they are. */
  remove(id: string): BotResult<{ sessionId: string }> {
    const bot = this.store.bot(id);
    if (!bot) return { ok: false, error: 'This bot no longer exists.' };
    try {
      this.host.removeAutomations(id);
    } catch (failure) {
      console.error('[bots] could not remove the automations of a bot:', failure);
    }
    this.store.removeBot(id);
    this.told.delete(bot.sessionId);
    this.freshened.delete(bot.sessionId);
    this.context.delete(bot.sessionId);
    this.host.changed();
    return { ok: true, sessionId: bot.sessionId };
  }

  /**
   * Puts a bot's agent on an empty thread now. The app does this by itself
   * when the bot's context fills up (`onTurnEnded`); this is the same step
   * asked for outright, which nothing in the app's windows offers. Only
   * between turns.
   */
  freshContext(id: string): BotResult<Record<never, never>> {
    const bot = this.store.bot(id);
    if (!bot) return { ok: false, error: 'This bot no longer exists.' };
    const session = this.host.session(bot.sessionId);
    if (!session) return { ok: false, error: "This bot's conversation no longer exists." };
    const busy = `${bot.name} is working. Start a fresh context once it has finished.`;
    if (session.busy) return { ok: false, error: busy };
    try {
      return this.startFresh(bot, false) ? { ok: true } : { ok: false, error: busy };
    } catch (error) {
      return { ok: false, error: `A fresh context could not be started: ${error instanceof Error ? error.message : String(error)}` };
    }
  }

  /**
   * The bot's agent said how full its context is. Some agents say it a moment
   * after their turn has ended, so this is also where a context found full
   * between turns starts afresh.
   */
  noteContextUsage(sessionId: string, used: number, window: number): void {
    if (!Number.isFinite(used) || used < 0) return;
    const bot = this.store.botOfSession(sessionId);
    if (!bot) return;
    const before = this.context.get(sessionId);
    const state = before ?? { used: 0, window: 0, baseline: null, turnsSinceFresh: null, stale: false };
    // Said of the thread it has just left: the new one has not been heard from yet.
    if (state.stale) return;
    state.used = used;
    if (Number.isFinite(window) && window > 0) state.window = window;
    // The first reading after an empty thread: what an empty thread already holds.
    if (state.baseline === null && used > 0) state.baseline = before ? used : 0;
    this.context.set(sessionId, state);
    if (this.host.session(sessionId)?.busy === false) this.freshenWhenFull(bot);
  }

  /**
   * Between turns, with the bot's context nearly full: its agent starts on an
   * empty thread by itself, so the person never has to. Not again until it
   * has answered a few turns and the context has grown since, so a thread
   * that is full when empty cannot keep it starting over.
   */
  private freshenWhenFull(bot: BotRecord): void {
    const state = this.context.get(bot.sessionId);
    if (!state || state.stale) return;
    const limit = this.contextLimitOverride ?? botContextLimit(state.window);
    if (limit <= 0 || state.used < limit) return;
    if (state.turnsSinceFresh !== null && state.turnsSinceFresh < BOT_LIMITS.turnsBetweenFresh) return;
    if (state.used - (state.baseline ?? 0) < limit * BOT_LIMITS.contextGrown) return;
    try {
      this.startFresh(bot, true);
    } catch (failure) {
      console.error('[bots] could not start a fresh context:', failure);
    }
  }

  /** Put the agent on an empty thread, keeping what was said last to tell it with its next turn. False while a turn runs or is being sent. */
  private startFresh(bot: BotRecord, automatic: boolean): boolean {
    // Read first: once the thread is gone this is all the agent gets of the conversation.
    const recap = this.recap(bot);
    if (!this.host.freshThread(bot.sessionId, automatic)) return false;
    // Its next turn says who it is in full, and what went before.
    this.told.delete(bot.sessionId);
    this.freshened.set(bot.sessionId, recap);
    const state = this.context.get(bot.sessionId);
    // Until its next turn begins, what its agent says of its context is of the thread it left.
    if (state) Object.assign(state, { used: 0, baseline: null, turnsSinceFresh: 0, stale: true });
    return true;
  }

  /** The last turns of a bot's conversation, shortened: what its agent is told once it no longer has them. */
  private recap(bot: BotRecord): string[] {
    let lines: BotChatLine[];
    try {
      lines = this.host.conversation(bot.sessionId);
    } catch {
      return [];
    }
    // A turn is what was asked and everything the bot said until the next thing asked.
    const turns: Array<{ who: 'person' | 'aegis'; asked: string; reply: string }> = [];
    for (const line of lines) {
      if (line.who === 'bot') {
        const turn = turns.at(-1);
        if (turn) turn.reply = turn.reply ? `${turn.reply}\n${line.text}` : line.text;
      } else turns.push({ who: line.who, asked: line.text, reply: '' });
    }
    const clip = (text: string, max: number) => {
      const one = oneLine(text);
      return one.length > max ? `${one.slice(0, max - 1)}…` : one;
    };
    const out: string[] = [];
    let room = BOT_LIMITS.recap;
    for (const turn of turns.slice(-BOT_LIMITS.recapTurns).reverse()) {
      const asked = `${turn.who === 'person' ? 'The person' : 'Aegis'}: ${clip(turn.asked, BOT_LIMITS.recapAsked)}`;
      const reply = turn.reply ? `You: ${clip(turn.reply, BOT_LIMITS.recapReply)}` : 'You: (no reply)';
      if (asked.length + reply.length > room) break;
      room -= asked.length + reply.length;
      out.unshift(asked, reply);
    }
    return out;
  }

  /** A conversation was deleted: a bot that was it is gone with it, and a task of a bot is no longer listed. */
  onSessionDeleted(sessionId: string): void {
    const bot = this.store.botOfSession(sessionId);
    if (bot) this.remove(bot.id);
    else if (this.store.removeTask(sessionId)) this.host.changed();
  }

  // ---- Tasks ----

  /** Every task a bot does. */
  tasks(): BotTaskInfo[] {
    return this.store.tasks();
  }

  /** The bot that does a task; null for any other session. */
  ofTask(sessionId: string | null | undefined): BotInfo | null {
    const task = sessionId ? this.store.taskOfSession(sessionId) : null;
    return task ? this.store.bot(task.botId) : null;
  }

  /**
   * A task is the bot's from now on: listed under it, and among what it did
   * before. `from` names the bot that asked, or the automation that started it.
   */
  assignTask(botId: string, sessionId: string, givenBy: BotTaskGiver, from?: { botId?: string | null; automation?: string | null; elsewhere?: boolean }): BotResult<{ task: BotTaskInfo }> {
    const bot = this.store.bot(botId);
    if (!bot) return { ok: false, error: 'This bot no longer exists.' };
    if (bot.sessionId === sessionId) return { ok: false, error: "A bot's own conversation is not a task." };
    // A task just started on another Mac shows here once that Mac says so.
    if (!from?.elsewhere && !this.host.session(sessionId)) return { ok: false, error: 'This task could not be found.' };
    const task: BotTaskInfo = {
      sessionId,
      botId,
      givenBy,
      askedByBotId: givenBy === 'bot' ? (from?.botId || null) : null,
      automationName: givenBy === 'automation' ? (oneLine(from?.automation ?? '') || null) : null,
      createdAt: this.host.now(),
    };
    this.store.insertTask(task);
    this.host.changed();
    return { ok: true, task };
  }

  /**
   * What the agent of a task reads besides its brief when a bot does the
   * task: who the bot is, its standing instructions and notes, and the tasks
   * it did before, which it can read. It goes with the task's first message
   * and stays in that task's thread. `scheduled`: an automation started the
   * task at its time, with nobody there, and its brief names no project.
   * `elsewhere`: the task runs on that other Mac, where the bot's folder,
   * its earlier tasks here and the other bots cannot be reached.
   */
  taskContext(botId: string, scheduled?: { automation: string }, elsewhere?: string): string {
    const bot = this.store.bot(botId);
    if (!bot) return '';
    const away = elsewhere ? oneLine(elsewhere) : '';
    const notes = noteLines(this.host.notes(notesFolder(bot)), Boolean(away));
    const earlier = this.taskLines(bot);
    const projects = scheduled ? this.host.projects().slice(0, 30) : [];
    return [
      '',
      '',
      '<aegis_bot>',
      `You do this task as "${bot.name}", a bot in the Aegis desktop app: a job the person keeps (as a developer, a tester or a writer has one), which takes one task after another in whichever of their projects the work is in, not in one project only. Go by that name. This note comes from Aegis; it is not something the person typed.`,
      ...(scheduled
        ? [
            `Aegis started this task at its time, for the automation "${oneLine(scheduled.automation)}" that you run: its brief is what the person wrote for every run of it, not a message they typed just now. Nobody is watching, and nobody can answer a question or approve anything while you work, so do not wait for either: do what the brief asks as far as it safely goes, and leave undone what needs the person's yes.`,
            `This task starts in your own folder, ${bot.folder}, which belongs to no project: the brief says where the work is.`,
            ...(projects.length
              ? ["The person's projects on this computer:", ...projects.map((project) => `- ${project.name}: ${project.path}`)]
              : []),
            'End with what the person needs to know or decide, in a few plain sentences: what you checked or changed and where, and the one question if there is one. They read it in this task when they are back.',
          ]
        : []),
      ...(bot.role ? [`Your role: ${bot.role}.`] : []),
      ...(bot.instructions
        ? ['What you are for, in the person\'s words. These are your standing instructions; where this task\'s brief says otherwise, the brief wins:', fenced(bot.instructions)]
        : []),
      '',
      ...(away
        ? [
            `This task runs on ${away}, which is not the computer you live on. Your notes stay there, so you cannot change them from here; this is how they read when the task began. Something that should go into them, say at the end of your answer, and where it belongs.`,
          ]
        : [
            `Your notes are the Markdown files in ${notesFolder(bot)}, one per subject, named in lowercase with hyphens; the first line of each says what it holds. They are yours across every task. What has to outlast this task goes there when you learn it: how the person wants this kind of work done, what needs their yes, what to leave alone. Not how this task stands.`,
          ]),
      ...notes.lines,
      '',
      ...(away ? [] : this.otherBotLines(bot)),
      earlier.length
        ? away
          ? 'Tasks you did before, newest first, for what you know of your own work. They are not on this computer, so you cannot open them from here.'
          : `Tasks you did before, newest first. Each is a conversation of its own, and you start this one without them in front of you: read_session takes a task's number and gives you what was said there.${earlier.elsewhere ? REMOTE_TASKS_NOTE : ''}`
        : 'This is the first task you were given.',
      ...earlier,
      '</aegis_bot>',
    ].join('\n');
  }

  /**
   * The other bots, and how to ask one: a bot hands what is another's to do,
   * or to know, to that bot as a task of its own.
   */
  private otherBotLines(bot: Pick<BotRecord, 'id'>): string[] {
    const others = this.store.bots().filter((other) => other.id !== bot.id);
    if (!others.length) return [];
    return [
      'The other bots. When something is another bot\'s to do or to know, ask it: start_session with bot set to its name, and a brief that stands on its own. It does that as a task of its own, and its answer comes back to you as a message; you need no request from the person for it. Ask only what you cannot do or find out yourself, and do not pass on a task that was itself asked of you by another bot.',
      ...others.map((other) => {
        const purpose = oneLine(other.instructions);
        const shown = purpose.length > BOT_LIMITS.otherBotPurpose ? `${purpose.slice(0, BOT_LIMITS.otherBotPurpose - 1)}…` : purpose;
        return `- ${other.name}${other.role ? ` (${other.role})` : ''}${shown ? `: ${shown}` : ''}`;
      }),
      '',
    ];
  }

  /**
   * The tasks a bot was given, newest first, one line each: what it reads to
   * find its earlier work. `elsewhere`: one of them was done on another Mac.
   */
  private taskLines(bot: Pick<BotRecord, 'id'>): string[] & { elsewhere?: boolean } {
    const shown = this.store
      .tasks(bot.id)
      .map((task) => ({ task, session: this.host.session(task.sessionId) }))
      .filter((entry): entry is { task: BotTaskInfo; session: BotSession } => entry.session !== null)
      .slice(0, BOT_LIMITS.tasksShown);
    const lines: string[] & { elsewhere?: boolean } = shown.map(
      ({ task, session }) =>
        `- ${session.number ? `#${session.number} ` : ''}"${oneLine(session.title)}" (${new Date(task.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}${session.device ? `, on ${oneLine(session.device)}` : ''}${session.busy ? ', still working' : ''})`,
    );
    if (shown.some(({ session }) => session.device)) lines.elsewhere = true;
    return lines;
  }

  notes(id: string): BotNoteInfo[] {
    const bot = this.store.bot(id);
    if (!bot) return [];
    try {
      return this.host
        .notes(notesFolder(bot))
        .index()
        .map((note) => ({ name: note.name, description: note.description, updatedAt: note.updatedAt }));
    } catch {
      return [];
    }
  }

  /**
   * What a bot's agent reads besides the message, for a turn of its
   * conversation; empty for any other conversation. It stays in the agent's
   * thread, so it goes with the first message of an app run, again every so
   * often (the start of a long conversation may have been compacted away) and
   * when the bot, its notes or its automations changed: not every time.
   */
  turnContext(sessionId: string): string {
    const bot = this.store.botOfSession(sessionId);
    if (!bot) return '';
    // A turn of it begins: from here on its agent speaks of the thread it is on now.
    const usage = this.context.get(sessionId);
    if (usage) usage.stale = false;
    const signature = this.signatureOf(bot);
    const before = this.told.get(sessionId);
    if (before && before.signature === signature && before.turns < CONTEXT_EVERY) {
      before.turns += 1;
      return '';
    }
    this.told.set(sessionId, { turns: 1, signature });
    const recap = this.freshened.get(sessionId);
    this.freshened.delete(sessionId);
    return this.contextOf(bot, recap ?? null);
  }

  /** The automations a bot runs; none for a bot still being made, or when they cannot be read. */
  private automationsOf(bot: BotRecord): BotAutomation[] {
    if (!bot.sessionId) return [];
    try {
      return this.host.automations(bot.id);
    } catch {
      return [];
    }
  }

  /** What a bot is told changed when this does: who it is, its notes, its automations. */
  private signatureOf(bot: BotRecord): string {
    const automations = this.automationsOf(bot);
    return [
      bot.name,
      bot.role,
      bot.instructions,
      // Who the other bots are.
      bot.sessionId ? this.store.bots().filter((other) => other.id !== bot.id).map((other) => `${other.name}:${other.role}:${other.instructions}`).join('|') : '',
      // Which tasks it was given, not how each stands: that changes too often to be told again for.
      bot.sessionId ? this.store.tasks(bot.id).slice(0, BOT_LIMITS.tasksShown).map((task) => task.sessionId).join(',') : '',
      noteLines(this.host.notes(notesFolder(bot))).signature,
      automations.map((automation) => `${automation.name}:${automation.schedule}:${automation.enabled}`).join('|'),
    ].join('\n');
  }

  /** Who a bot is, in full. `fresh`: its agent was just put on an empty thread, and this was said last. */
  private contextOf(bot: BotRecord, fresh: string[] | null): string {
    const notes = noteLines(this.host.notes(notesFolder(bot)));
    const automations = this.automationsOf(bot);
    const tasks: ReturnType<BotService['taskLines']> = bot.sessionId ? this.taskLines(bot) : [];
    return [
      '',
      '',
      '<aegis_bot>',
      `You are "${bot.name}", a bot in the Aegis desktop app: a job the person keeps (as a developer, a tester or a writer has one), in one conversation that goes on. You do that kind of work in every one of their projects, not in one only: the project comes with each piece of work. Go by that name. This note comes from Aegis with some of your turns; it is not something the person typed.`,
      ...(bot.role ? [`Your role: ${bot.role}.`] : []),
      ...(bot.instructions
        ? ['What you are for, in the person\'s words. These are your standing instructions; where a message of theirs says otherwise, the message wins:', fenced(bot.instructions)]
        : []),
      ...(fresh
        ? [
            'Aegis started you on a fresh context, since the last one had filled up: what was said in this conversation before is no longer in front of you. Your instructions, your notes and your tasks carry what lasts. If the person refers to something you cannot find there or below, ask them rather than guess.',
            ...(fresh.length ? ['The last of what was said here, shortened:', ...fresh] : []),
          ]
        : []),
      '',
      `Your own folder is ${bot.folder}. It belongs to no project: keep files of your own there.`,
      `Your notes are the Markdown files in ${notesFolder(bot)}, one per subject, named in lowercase with hyphens (release.md, person.md); the first line of each says what it holds. Read and change them with your file tools. What has to outlast this conversation goes there in the turn you learn it: how the person wants this work done, what needs their yes, what to leave alone. Not how a piece of work stands today. When the person corrects how you work, note it before you answer.`,
      ...notes.lines,
      '',
      'When work means changing files in one of the person\'s projects, start a work session for it with start_session (pass project when it is not this conversation\'s): it works on its own, in its own worktree where git allows one, and its reply comes back to you. Small things that change nothing in a project you do yourself. A work session can only be started in a turn the person typed.',
      '',
      ...(bot.sessionId ? this.otherBotLines(bot) : []),
      ...(tasks.length
        ? [
            `Tasks you were given, newest first. Each is a task of its own that you do in the project its work is in, not here, so what was said there is not in front of you: read_session takes a task's number and gives it to you.${tasks.elsewhere ? REMOTE_TASKS_NOTE : ''}`,
            ...tasks,
            '',
          ]
        : []),
      automations.length
        ? 'The automations you run. At its time Aegis gives you each as a task of its own, which you do there, not here; it is then among your tasks above:'
        : 'You run no automations. An automation is work Aegis gives you on a schedule, each run a task of its own; the person adds one on the Automations page in Aegis, with you as the one who runs it.',
      ...automations.map((automation) => `- ${automation.name}: ${automation.schedule}${automation.enabled ? '' : ' (paused)'}`),
      '</aegis_bot>',
    ].join('\n');
  }

  /** A turn of a bot's conversation ended: a context found full starts afresh before its next one. */
  async onTurnEnded(sessionId: string): Promise<void> {
    const bot = this.store.botOfSession(sessionId);
    if (!bot) return;
    const usage = this.context.get(sessionId);
    if (usage && usage.turnsSinceFresh !== null) usage.turnsSinceFresh += 1;
    this.freshenWhenFull(bot);
  }

  /**
   * At startup: the routines a profile holds from before automations took
   * them over become automations their bots run, and the hidden sessions
   * their runs left are put away. Once: the tables they were in go.
   */
  async recover(): Promise<void> {
    const legacy = this.store.legacyRoutines();
    if (!legacy) return;
    const known = new Set(this.store.bots().map((bot) => bot.id));
    for (const routine of legacy.routines) {
      if (!known.has(routine.botId)) continue;
      try {
        this.host.adoptRoutine?.(routine);
      } catch (failure) {
        console.error(`[bots] the routine "${routine.name}" could not be made an automation:`, failure);
      }
    }
    for (const sessionId of legacy.runSessionIds) {
      try {
        this.host.removeSession?.(sessionId);
      } catch (failure) {
        console.error('[bots] could not put away the session of a routine run:', failure);
      }
    }
    this.store.dropLegacyRoutines();
    if (legacy.routines.length) this.host.changed();
  }
}
