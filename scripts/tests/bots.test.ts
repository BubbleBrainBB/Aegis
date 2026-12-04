// Bots: making one from nothing or of a conversation, what its agent is told,
// starting it on a fresh context, and its routines
// (schedule, the four ways a run ends, delivery, pausing), against an
// in-memory SQLite database and a fake host. Run: npx tsx scripts/tests/bots.test.ts
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { BOT_GREETING_PROMPT, botGreetingFromMainBot, BotService, type BotChatLine, type BotConversationStart, type BotHost, type BotRunStart, type BotRunTurn, type BotSession } from '../../src/electron/libs/bots/service';
import { BotStore, type BotDb } from '../../src/electron/libs/bots/store';
import {
  BOT_CREATED_LABEL,
  BOT_LIMITS,
  botContextLimit,
  botFolderName,
  botInstructionsOf,
  botRoleOf,
  botRoutineNamesOfLabel,
  botRoutineReportLabel,
  defaultBotAvatar,
  describeBotRoutineSchedule,
  isBotRoutineNothing,
  nextBotRoutineRun,
  normalizeBotRoutineSchedule,
} from '../../src/shared/bots';

type Note = { description: string; content: string; updatedAt: number };

function setup() {
  const db = new DatabaseSync(':memory:') as unknown as BotDb;
  const store = new BotStore(db);
  // Eight in the morning, this computer's time: a daily nine o'clock routine is due in an hour.
  let clock = new Date(2026, 11, 2, 8, 0, 0).getTime();
  let ids = 0;
  const sessions = new Map<string, BotSession>([
    ['s1', { id: 's1', title: 'Release v0.0.99', provider: 'codex', cwd: '/repo', busy: false }],
    ['s2', { id: 's2', title: 'PRs', provider: 'claude', cwd: '/repo', busy: false }],
    ['agy', { id: 'agy', title: 'Gemini chat', provider: 'antigravity', cwd: '/repo', busy: false }],
  ]);
  const folders = new Set<string>();
  const notes = new Map<string, Map<string, Note>>();
  const runs: Array<{ input: BotRunStart; sessionId: string }> = [];
  const told: Array<{ sessionId: string; label: string; text: string }> = [];
  const removed: string[] = [];
  const conversations: BotConversationStart[] = [];
  const freshened: string[] = [];
  /** Which of those started by themselves. */
  const automatic: boolean[] = [];
  /** What was said in each bot's conversation. */
  const chats = new Map<string, BotChatLine[]>();
  /** How the next conversation of a new bot starts: its agent starts, fails to, or no conversation is made at all. */
  let nextConversation: 'started' | 'agent-failed' | 'none' | 'throws' = 'started';
  let changes = 0;
  let nextTurn: BotRunTurn | { failed: string } | (() => Promise<BotRunTurn>) = { status: 'completed', text: 'NOTHING' };
  let tellResult = true;
  const host: BotHost = {
    now: () => clock,
    newId: () => `id-${++ids}`,
    session: (id) => sessions.get(id) ?? null,
    ineligible: (id) => (id === 'hidden' ? 'This conversation cannot be a bot.' : null),
    agentRefusal: (provider) => (provider === 'nope' ? '"nope" is not an agent Aegis knows.' : null),
    startConversation: async (input, onCreated) => {
      conversations.push(input);
      if (nextConversation === 'none') return false;
      if (nextConversation === 'throws') throw new Error('no such binary');
      const sessionId = `bot-${conversations.length}`;
      sessions.set(sessionId, { id: sessionId, title: input.title, provider: input.provider, cwd: input.cwd, busy: false });
      onCreated(sessionId);
      return nextConversation === 'started';
    },
    freshThread: (sessionId, byItself) => {
      if (sessions.get(sessionId)?.busy) return false;
      freshened.push(sessionId);
      automatic.push(byItself);
      return true;
    },
    conversation: (sessionId) => chats.get(sessionId) ?? [],
    routineRefusal: (provider) => (provider === 'antigravity' ? 'Antigravity only takes messages you type.' : null),
    botsRoot: () => '/bots',
    exists: (path) => folders.has(path),
    makeFolder: (path) => {
      folders.add(path);
      folders.add(path.replace(/\/notes$/, ''));
    },
    notes: (folder) => ({
      index: () => [...(notes.get(folder) ?? new Map<string, Note>())].map(([name, note]) => ({ name, description: note.description, updatedAt: note.updatedAt, bytes: note.content.length })),
      read: (name) => {
        const note = notes.get(folder)?.get(name);
        return note ? { content: note.content } : { error: 'none' };
      },
    }),
    projects: () => [{ name: 'coworker', path: '/Users/me/coworker' }],
    startRun: async (input, onCreated) => {
      const sessionId = `run-${runs.length + 1}`;
      runs.push({ input, sessionId });
      if (typeof nextTurn !== 'function' && 'failed' in nextTurn) return nextTurn;
      onCreated(sessionId);
      return typeof nextTurn === 'function' ? nextTurn() : nextTurn;
    },
    tell: async (sessionId, label, text) => {
      if (tellResult) told.push({ sessionId, label, text });
      return tellResult;
    },
    removeSession: (id) => void removed.push(id),
    changed: () => void (changes += 1),
  };
  const service = new BotService(store, host);
  return {
    service,
    store,
    sessions,
    folders,
    notes,
    runs,
    told,
    removed,
    conversations,
    freshened,
    automatic,
    chats,
    setConversation: (how: typeof nextConversation) => void (nextConversation = how),
    advance: (ms: number) => void (clock += ms),
    now: () => clock,
    changes: () => changes,
    setTurn: (turn: typeof nextTurn) => void (nextTurn = turn),
    setTell: (ok: boolean) => void (tellResult = ok),
  };
}

function make(t: ReturnType<typeof setup>, sessionId = 's1', name = 'Release') {
  const made = t.service.make(sessionId, { name, role: 'Releases', instructions: 'Aegis releases: bump, CI, tag and notes.\nAsk before tagging.' });
  assert.ok(made.ok, made.ok ? '' : made.error);
  return made.bot;
}

const DAILY = { kind: 'daily', time: '09:00' } as const;

function addRoutine(t: ReturnType<typeof setup>, botId: string, name = 'Morning check') {
  const saved = t.service.saveRoutine(botId, { name, prompt: 'Look at open pull requests and CI on master.', schedule: DAILY });
  assert.ok(saved.ok, saved.ok ? '' : saved.error);
  return saved.routine;
}

const tests: Array<[string, () => void | Promise<void>]> = [
  ['a conversation becomes a bot with a folder and a look of its own', () => {
    const t = setup();
    const bot = make(t);
    assert.equal(bot.sessionId, 's1');
    assert.equal(bot.folder, '/bots/release');
    assert.ok(t.folders.has('/bots/release/notes'));
    assert.deepEqual(defaultBotAvatar('Release'), { shape: bot.avatarShape, color: bot.avatarColor });
    assert.equal(t.service.ofSession('s1')?.id, bot.id);
    assert.equal(t.service.ofSession('s2'), null);
    assert.equal(t.service.list().length, 1);
  }],
  ['a bot is made once, needs a name, and names do not repeat', () => {
    const t = setup();
    make(t);
    assert.deepEqual(t.service.make('s1', { name: 'Again' }), { ok: false, error: 'This conversation is already a bot.' });
    assert.equal(t.service.make('s2', { name: '  ' }).ok, false);
    assert.equal(t.service.make('s2', { name: 'release' }).ok, false);
    assert.equal(t.service.make('s2', { name: 'x'.repeat(BOT_LIMITS.name + 1) }).ok, false);
    assert.equal(t.service.make('gone', { name: 'Ghost' }).ok, false);
    assert.equal(t.service.make('hidden', { name: 'Hidden' }).ok, false);
  }],
  ['a second bot whose folder name is taken gets a numbered one', () => {
    const t = setup();
    make(t, 's1', 'PR watch');
    t.folders.add('/bots/pr-watch-2');
    assert.equal(t.service.make('s2', { name: 'pr WATCH' }).ok, false);
    const other = t.service.make('s2', { name: 'PR-watch' });
    assert.ok(other.ok);
    assert.equal(other.ok && other.bot.folder, '/bots/pr-watch-3');
  }],
  ['the look and the words of a bot can be changed', () => {
    const t = setup();
    const bot = make(t);
    const changed = t.service.update(bot.id, { name: 'Shipper', avatarShape: 'egg', avatarColor: 'black' });
    assert.ok(changed.ok);
    assert.equal(changed.ok && changed.bot.name, 'Shipper');
    assert.equal(changed.ok && changed.bot.avatarShape, 'egg');
    assert.equal(changed.ok && changed.bot.instructions, bot.instructions);
    assert.equal(changed.ok && changed.bot.role, 'Releases');
    const reworded = t.service.update(bot.id, { name: 'Shipper', role: '  Release   manager ', instructions: '  Ship on Fridays.  \n\n\n\nNever on Mondays.\r\n' });
    assert.equal(reworded.ok && reworded.bot.role, 'Release manager');
    assert.equal(reworded.ok && reworded.bot.instructions, 'Ship on Fridays.\n\nNever on Mondays.');
    const cleared = t.service.update(bot.id, { name: 'Shipper', role: '', instructions: '' });
    assert.equal(cleared.ok && cleared.bot.role, '');
    assert.equal(cleared.ok && cleared.bot.instructions, '');
    // Its folder keeps its first name: the notes are there.
    assert.equal(changed.ok && changed.bot.folder, '/bots/release');
  }],
  ['unmaking a bot leaves the conversation and the folder, and takes its routines', () => {
    const t = setup();
    const bot = make(t);
    addRoutine(t, bot.id);
    const removed = t.service.remove(bot.id);
    assert.deepEqual(removed, { ok: true, sessionId: 's1' });
    assert.equal(t.service.list().length, 0);
    assert.equal(t.store.routines().length, 0);
    assert.ok(t.folders.has('/bots/release'));
    assert.ok(t.sessions.has('s1'));
  }],
  ['a deleted conversation takes its bot with it', () => {
    const t = setup();
    make(t);
    t.service.onSessionDeleted('s2');
    assert.equal(t.service.list().length, 1);
    t.service.onSessionDeleted('s1');
    assert.equal(t.service.list().length, 0);
  }],
  ['the agent is told who it is with the first turn, then only when something changed', () => {
    const t = setup();
    const bot = make(t);
    assert.equal(t.service.turnContext('s2'), '');
    const first = t.service.turnContext('s1');
    assert.match(first, /<aegis_bot>/);
    assert.match(first, /You are "Release"/);
    assert.match(first, /Your role: Releases\./);
    assert.match(first, /standing instructions/);
    assert.match(first, /Aegis releases: bump, CI, tag and notes\.\nAsk before tagging\./);
    assert.doesNotMatch(first, /fresh context/);
    assert.match(first, /\/bots\/release\/notes/);
    assert.match(first, /You have no notes yet/);
    assert.match(first, /start_session/);
    assert.equal(t.service.turnContext('s1'), '');
    t.notes.set('/bots/release/notes', new Map([['release', { description: 'How a release goes', content: 'Tag only after the person says so.', updatedAt: 5 }]]));
    const again = t.service.turnContext('s1');
    assert.match(again, /## release\.md/);
    assert.match(again, /Tag only after the person says so/);
    assert.equal(t.service.turnContext('s1'), '');
    addRoutine(t, bot.id);
    assert.match(t.service.turnContext('s1'), /- Morning check: Daily 9:00 AM/);
    t.service.update(bot.id, { name: 'Shipper' });
    assert.match(t.service.turnContext('s1'), /You are "Shipper"/);
    assert.equal(t.service.turnContext('s1'), '');
    t.service.update(bot.id, { name: 'Shipper', role: 'Captain' });
    assert.match(t.service.turnContext('s1'), /Your role: Captain\./);
    t.service.update(bot.id, { name: 'Shipper', instructions: 'Ship daily.' });
    assert.match(t.service.turnContext('s1'), /Ship daily\./);
  }],
  ['a bot without a role or instructions is told neither', () => {
    const t = setup();
    assert.ok(t.service.make('s2', { name: 'Plain' }).ok);
    const text = t.service.turnContext('s2');
    assert.match(text, /You are "Plain"/);
    assert.doesNotMatch(text, /Your role/);
    assert.doesNotMatch(text, /standing instructions/);
  }],
  ['a role is a word or two on one line, and instructions keep their lines', () => {
    assert.equal(botRoleOf('  Release\n manager  '), 'Release manager');
    assert.equal(botRoleOf('x'.repeat(100)).length, BOT_LIMITS.role);
    assert.equal(botRoleOf(undefined), '');
    assert.equal(botRoleOf(7), '');
    assert.equal(botInstructionsOf(' a  \r\nb\n\n\n\nc '), 'a\nb\n\nc');
    assert.equal(botInstructionsOf('y'.repeat(5_000)).length, BOT_LIMITS.instructions);
    assert.equal(botInstructionsOf(null), '');
  }],
  ['a bot is made from nothing: a conversation of its own, on the agent picked, that greets the person', async () => {
    const t = setup();
    const created = await t.service.create({ name: ' Ada ', role: 'Developer', instructions: 'Fix bugs.\nRun the tests first.', provider: 'claude', avatarShape: 'squircle', avatarColor: 'blue' });
    assert.ok(created.ok, created.ok ? '' : created.error);
    if (!created.ok) return;
    assert.equal(created.started, true);
    assert.equal(created.bot.name, 'Ada');
    assert.equal(created.bot.role, 'Developer');
    assert.equal(created.bot.sessionId, 'bot-1');
    assert.equal(created.bot.folder, '/bots/ada');
    assert.equal(created.bot.avatarShape, 'squircle');
    assert.ok(t.folders.has('/bots/ada/notes'));
    assert.deepEqual(t.service.list().map((bot) => bot.id), [created.bot.id]);
    assert.equal(t.service.ofSession('bot-1')?.id, created.bot.id);
    assert.equal(t.conversations.length, 1);
    const start = t.conversations[0];
    assert.equal(start.provider, 'claude');
    assert.equal(start.title, 'Ada');
    // Its conversation is in its own folder, not in a project.
    assert.equal(start.cwd, '/bots/ada');
    assert.equal(start.shown, BOT_CREATED_LABEL);
    assert.ok(start.prompt.startsWith(BOT_GREETING_PROMPT));
    assert.match(start.prompt, /<aegis_bot>/);
    assert.match(start.prompt, /You are "Ada"/);
    assert.match(start.prompt, /Your role: Developer\./);
    assert.match(start.prompt, /Fix bugs\.\nRun the tests first\./);
    assert.match(start.prompt, /\/bots\/ada\/notes/);
    // Its first turn said who it is: the next one is not told again.
    assert.equal(t.service.turnContext('bot-1'), '');
    assert.ok(t.changes() >= 1);
  }],
  ['a new bot needs a name no other has and an agent Aegis knows', async () => {
    const t = setup();
    make(t);
    assert.equal((await t.service.create({ name: '', provider: 'claude' })).ok, false);
    assert.equal((await t.service.create({ name: 'release', provider: 'claude' })).ok, false);
    assert.deepEqual(await t.service.create({ name: 'Ada', provider: '' }), { ok: false, error: 'Pick the agent the bot runs on.' });
    assert.deepEqual(await t.service.create({ name: 'Ada', provider: 'nope' }), { ok: false, error: '"nope" is not an agent Aegis knows.' });
    // Nothing was started, and no folder claimed, for a bot that could not be.
    assert.equal(t.conversations.length, 0);
    assert.ok(!t.folders.has('/bots/ada'));
    assert.equal(t.service.list().length, 1);
  }],
  ['a new bot whose agent does not start is still there to be written to', async () => {
    const t = setup();
    t.setConversation('agent-failed');
    const created = await t.service.create({ name: 'Ada', provider: 'codex' });
    assert.ok(created.ok);
    assert.equal(created.ok && created.started, false);
    assert.equal(t.service.list().length, 1);
  }],
  ['a new bot whose conversation could not be made is not kept', async () => {
    const t = setup();
    t.setConversation('none');
    assert.deepEqual(await t.service.create({ name: 'Ada', provider: 'claude' }), { ok: false, error: 'Its conversation could not be started.' });
    t.setConversation('throws');
    const thrown = await t.service.create({ name: 'Bea', provider: 'claude' });
    assert.equal(thrown.ok, false);
    assert.match(thrown.ok ? '' : thrown.error, /no such binary/);
    assert.equal(t.service.list().length, 0);
  }],
  ['a bot the main bot made is told who made it and why', async () => {
    const t = setup();
    const created = await t.service.create({ name: 'Triage', role: 'Issues', instructions: 'Read new issues.', provider: 'claude', madeByMainBot: { brief: 'The person wants new issues watched.\nEvery morning.' } });
    assert.ok(created.ok);
    const prompt = t.conversations[0].prompt;
    assert.ok(prompt.startsWith(botGreetingFromMainBot('The person wants new issues watched. Every morning.')));
    assert.match(prompt, /Aegis, the person's main bot, just made you/);
    assert.doesNotMatch(prompt, /The person just made you/);
    assert.match(prompt, /You are "Triage"/);
  }],
  ['a task is given to a bot: it is listed as the bot\'s, and goes when the task or the bot does', () => {
    const t = setup();
    const bot = make(t);
    t.sessions.set('task-1', { id: 'task-1', title: 'Fix the flaky test', provider: 'codex', cwd: '/repo', busy: false, number: 128 });
    t.sessions.set('task-2', { id: 'task-2', title: 'Bump to 0.1.0', provider: 'codex', cwd: '/repo', busy: true, number: 131 });
    const given = t.service.assignTask(bot.id, 'task-1', 'aegis');
    assert.ok(given.ok);
    assert.deepEqual(given.ok && [given.task.sessionId, given.task.botId, given.task.givenBy], ['task-1', bot.id, 'aegis']);
    t.advance(1_000);
    assert.ok(t.service.assignTask(bot.id, 'task-2', 'person').ok);
    assert.deepEqual(t.service.tasks().map((task) => [task.sessionId, task.givenBy]), [['task-2', 'person'], ['task-1', 'aegis']]);
    assert.equal(t.service.ofTask('task-1')?.id, bot.id);
    assert.equal(t.service.ofTask('s1'), null);
    assert.equal(t.service.ofTask('nope'), null);
    // Not a task: its own conversation, a session that is not there, a bot that is not.
    assert.equal(t.service.assignTask(bot.id, 's1', 'aegis').ok, false);
    assert.equal(t.service.assignTask(bot.id, 'gone', 'aegis').ok, false);
    assert.equal(t.service.assignTask('nope', 'task-1', 'aegis').ok, false);
    // A task that is deleted is no longer the bot's; the bot stays.
    t.service.onSessionDeleted('task-1');
    assert.deepEqual(t.service.tasks().map((task) => task.sessionId), ['task-2']);
    assert.equal(t.service.list().length, 1);
    // A bot that stops being one leaves its tasks as ordinary tasks.
    t.service.remove(bot.id);
    assert.deepEqual(t.service.tasks(), []);
    assert.ok(t.sessions.has('task-2'));
  }],
  ['a task a bot does is told who the bot is, its notes, and the tasks it did before', () => {
    const t = setup();
    const bot = make(t);
    const first = t.service.taskContext(bot.id);
    assert.match(first, /<aegis_bot>/);
    assert.match(first, /You do this task as "Release"/);
    // A bot is a job, done in every project.
    assert.match(first, /in whichever of their projects the work is in, not in one project only/);
    assert.match(first, /Your role: Releases\./);
    assert.match(first, /Aegis releases: bump, CI, tag and notes\.\nAsk before tagging\./);
    assert.match(first, /\/bots\/release\/notes/);
    assert.match(first, /This is the first task you were given\./);
    // It is told each time: a task is a thread of its own.
    assert.equal(t.service.taskContext(bot.id), first);
    t.notes.set('/bots/release/notes', new Map([['release', { description: 'How a release goes', content: 'Tag only after the person says so.', updatedAt: 5 }]]));
    t.sessions.set('task-1', { id: 'task-1', title: 'Fix the\n flaky test', provider: 'codex', cwd: '/repo', busy: false, number: 128 });
    t.sessions.set('task-2', { id: 'task-2', title: 'Bump to 0.1.0', provider: 'codex', cwd: '/repo', busy: true, number: null });
    t.service.assignTask(bot.id, 'task-1', 'aegis');
    t.advance(1_000);
    t.service.assignTask(bot.id, 'task-2', 'aegis');
    t.service.assignTask(bot.id, 'task-2', 'aegis');
    const later = t.service.taskContext(bot.id);
    assert.match(later, /Tag only after the person says so/);
    assert.match(later, /read_session takes a task's number/);
    const lines = later.split('\n').filter((line) => line.startsWith('- '));
    assert.equal(lines.length, 2, 'a task given twice is listed once');
    assert.match(lines[0], /^- "Bump to 0\.1\.0" \(.*, still working\)$/);
    assert.match(lines[1], /^- #128 "Fix the flaky test" \(/);
    assert.equal(t.service.taskContext('nope'), '');
    // Its own conversation hears of the tasks it was given too, once.
    const own = t.service.turnContext('s1');
    assert.match(own, /Tasks you were given, newest first/);
    assert.match(own, /#128 "Fix the flaky test"/);
    assert.equal(t.service.turnContext('s1'), '');
    t.sessions.set('task-3', { id: 'task-3', title: 'Write the notes', provider: 'codex', cwd: '/repo', busy: false, number: 140 });
    t.service.assignTask(bot.id, 'task-3', 'aegis');
    assert.match(t.service.turnContext('s1'), /#140 "Write the notes"/);
  }],
  ['a bot is told who the other bots are and how to ask one, and a task one asked for says who asked', () => {
    const t = setup();
    const bot = make(t);
    // Alone, it is told of no others.
    assert.doesNotMatch(t.service.turnContext('s1'), /The other bots/);
    assert.doesNotMatch(t.service.taskContext(bot.id), /The other bots/);
    const other = t.service.make('s2', { name: 'PR watch', role: 'Pull requests', instructions: `Watch open pull requests. ${'x'.repeat(400)}` });
    assert.ok(other.ok);
    // A new bot is something its own conversation hears of with its next turn.
    const own = t.service.turnContext('s1');
    assert.match(own, /The other bots\. When something is another bot's to do or to know, ask it: start_session with bot set to its name/);
    assert.match(own, /- PR watch \(Pull requests\): Watch open pull requests\. x+…$/m);
    assert.doesNotMatch(own, /- Release/);
    assert.equal(t.service.turnContext('s1'), '');
    const inTask = t.service.taskContext(bot.id);
    assert.match(inTask, /do not pass on a task that was itself asked of you by another bot/);
    assert.match(inTask, /- PR watch \(Pull requests\)/);
    // The other one hears of this one, by name and role.
    assert.match(t.service.turnContext('s2'), /- Release \(Releases\): Aegis releases: bump, CI, tag and notes\. Ask before tagging\./);
    // A task one bot asked of the other is the other's, and says who asked.
    t.sessions.set('ask-1', { id: 'ask-1', title: 'Which commit was green', provider: 'claude', cwd: '/repo', busy: false, number: 150 });
    const asked = t.service.assignTask(other.ok ? other.bot.id : '', 'ask-1', 'bot', bot.id);
    assert.ok(asked.ok);
    assert.deepEqual(t.service.tasks().map((task) => [task.sessionId, task.givenBy, task.askedByBotId]), [['ask-1', 'bot', bot.id]]);
    assert.equal(t.service.ofTask('ask-1')?.name, 'PR watch');
    // Who asked is kept only for a task a bot asked for.
    t.sessions.set('given-1', { id: 'given-1', title: 'From Aegis', provider: 'claude', cwd: '/repo', busy: false });
    t.service.assignTask(bot.id, 'given-1', 'aegis', 'someone');
    assert.equal(t.service.tasks().find((task) => task.sessionId === 'given-1')?.askedByBotId, null);
  }],
  ['a fresh context puts the agent on an empty thread and tells it who it is again', () => {
    const t = setup();
    const bot = make(t);
    assert.notEqual(t.service.turnContext('s1'), '');
    assert.equal(t.service.turnContext('s1'), '');
    assert.deepEqual(t.service.freshContext(bot.id), { ok: true });
    assert.deepEqual(t.freshened, ['s1']);
    assert.deepEqual(t.automatic, [false]);
    const after = t.service.turnContext('s1');
    assert.match(after, /You are "Release"/);
    assert.match(after, /started you on a fresh context/);
    assert.doesNotMatch(after, /The last of what was said here/, 'nothing had been said');
    assert.match(after, /Aegis releases/);
    // Said once: a later full note does not say it again.
    for (let turn = 0; turn < 19; turn += 1) assert.equal(t.service.turnContext('s1'), '');
    assert.doesNotMatch(t.service.turnContext('s1'), /fresh context/);
  }],
  ['a fresh context waits for a working bot, and needs the bot and its conversation', () => {
    const t = setup();
    const bot = make(t);
    t.sessions.get('s1')!.busy = true;
    const busy = t.service.freshContext(bot.id);
    assert.equal(busy.ok, false);
    assert.match(busy.ok ? '' : busy.error, /Release is working/);
    assert.deepEqual(t.freshened, []);
    t.sessions.delete('s1');
    assert.equal(t.service.freshContext(bot.id).ok, false);
    assert.equal(t.service.freshContext('nope').ok, false);
  }],
  ['a bot starts on a fresh context by itself once its context fills up, and is told what was said last', async () => {
    const t = setup();
    const bot = make(t);
    t.service.turnContext('s1');
    const limit = botContextLimit(200_000);
    assert.equal(limit, 100_000);
    t.chats.set('s1', [
      { who: 'aegis', text: 'Bot created' },
      { who: 'bot', text: 'Hi, I am Release.' },
      { who: 'person', text: 'The next version is 0.1.0.\nRemember that.' },
      { who: 'bot', text: 'Noted.' },
      { who: 'bot', text: 'I will bump to 0.1.0 when you say so.' },
      { who: 'person', text: `What is left? ${'x'.repeat(2_000)}` },
      { who: 'bot', text: 'The changelog.' },
    ]);
    const turn = async (used: number) => {
      t.sessions.get('s1')!.busy = true;
      t.service.turnContext('s1');
      t.service.noteContextUsage('s1', used, 200_000);
      t.sessions.get('s1')!.busy = false;
      await t.service.onTurnEnded('s1');
    };
    // Below the limit nothing happens, however many turns end.
    await turn(limit - 1);
    await turn(limit - 1);
    assert.deepEqual(t.freshened, []);
    // At the limit, once the turn has ended: by itself, nobody asked.
    t.sessions.get('s1')!.busy = true;
    t.service.noteContextUsage('s1', limit, 200_000);
    assert.deepEqual(t.freshened, [], 'never in the middle of a turn');
    t.sessions.get('s1')!.busy = false;
    await t.service.onTurnEnded('s1');
    assert.deepEqual(t.freshened, ['s1']);
    assert.deepEqual(t.automatic, [true]);
    // Its next turn says who it is again, that its context is new, and what was said last.
    const after = t.service.turnContext('s1');
    assert.match(after, /You are "Release"/);
    assert.match(after, /Aegis started you on a fresh context, since the last one had filled up/);
    assert.match(after, /The last of what was said here, shortened:\nAegis: Bot created\nYou: Hi, I am Release\.\nThe person: The next version is 0\.1\.0\. Remember that\.\nYou: Noted\. I will bump to 0\.1\.0 when you say so\./);
    const asked = after.split('\n').find((line) => line.startsWith('The person: What is left?'))!;
    assert.equal(asked.length, 'The person: '.length + BOT_LIMITS.recapAsked, 'a long message is cut');
    assert.match(after, /You: The changelog\./);
    assert.equal(t.service.turnContext('s1'), '');
    assert.equal(bot.name, 'Release');
  }],
  ['an agent that says how full it is after its turn ended starts afresh then, and what it says of the thread it left is not counted', async () => {
    const t = setup();
    make(t);
    const limit = botContextLimit(200_000);
    // The turn has ended; the reading comes a moment later.
    await t.service.onTurnEnded('s1');
    assert.deepEqual(t.freshened, []);
    t.service.noteContextUsage('s1', limit + 1, 200_000);
    assert.deepEqual(t.freshened, ['s1']);
    assert.deepEqual(t.automatic, [true]);
    // Another late word about the old thread changes nothing, however many turns later it would matter.
    t.service.noteContextUsage('s1', limit + 2, 200_000);
    assert.equal(t.freshened.length, 1);
    // The new thread starts small and grows over turns: full again after enough of them, it starts over.
    for (let n = 1; n <= BOT_LIMITS.turnsBetweenFresh; n += 1) {
      t.sessions.get('s1')!.busy = true;
      t.service.turnContext('s1');
      t.service.noteContextUsage('s1', n === 1 ? 12_000 : limit + 10_000, 200_000);
      t.sessions.get('s1')!.busy = false;
      await t.service.onTurnEnded('s1');
      assert.equal(t.freshened.length, n < BOT_LIMITS.turnsBetweenFresh ? 1 : 2, `after ${n} turns`);
    }
  }],
  ['an empty thread that is already full does not keep starting over', async () => {
    const t = setup();
    make(t);
    const limit = botContextLimit(200_000);
    t.service.noteContextUsage('s1', limit + 5_000, 200_000);
    assert.equal(t.freshened.length, 1);
    // What an empty thread already holds is where it starts from: full again at once and not growing, it stays.
    for (let n = 0; n < 8; n += 1) {
      t.sessions.get('s1')!.busy = true;
      t.service.turnContext('s1');
      t.service.noteContextUsage('s1', limit + 6_000, 200_000);
      t.sessions.get('s1')!.busy = false;
      await t.service.onTurnEnded('s1');
    }
    assert.equal(t.freshened.length, 1, 'it has not grown since');
  }],
  ['a fresh context does not start for a window too small, or for a conversation that is no bot', async () => {
    assert.equal(botContextLimit(20_000), 0);
    assert.equal(botContextLimit(0), BOT_LIMITS.contextTokens, 'an agent that names no window gets the cap');
    const t = setup();
    make(t);
    // A window in which the limit would leave an empty thread no room is left to the agent.
    t.service.noteContextUsage('s1', 19_000, 20_000);
    await t.service.onTurnEnded('s1');
    assert.deepEqual(t.freshened, []);
    // Usage of a conversation that is no bot is not kept.
    t.service.noteContextUsage('s2', 500_000, 200_000);
    await t.service.onTurnEnded('s2');
    assert.deepEqual(t.freshened, []);
    // A probe's limit stands in for the one worked out.
    t.service.contextLimitOverride = 1_000;
    await t.service.onTurnEnded('s1');
    assert.deepEqual(t.freshened, ['s1']);
  }],
  ['a table made before bots had a role gets the column, and its words become instructions', () => {
    const db = new DatabaseSync(':memory:') as unknown as BotDb;
    db.exec(`CREATE TABLE bots (id TEXT PRIMARY KEY, session_id TEXT NOT NULL UNIQUE, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
      avatar_shape TEXT NOT NULL, avatar_color TEXT NOT NULL, folder TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`);
    db.prepare("INSERT INTO bots VALUES ('b1', 's1', 'Release', 'Aegis releases', 'circle', 'orange', '/bots/release', 1, 1)").run();
    const store = new BotStore(db);
    const [bot] = store.bots();
    assert.equal(bot.role, '');
    assert.equal(bot.instructions, 'Aegis releases');
    store.updateBot('b1', { name: 'Release', role: 'Releases', instructions: 'Ship.', avatarShape: 'egg', avatarColor: 'blue' }, 2);
    assert.equal(store.bot('b1')?.role, 'Releases');
    // Opened again, nothing is added twice.
    assert.equal(new BotStore(db).bot('b1')?.instructions, 'Ship.');
  }],
  ['the agent is told again after many turns', () => {
    const t = setup();
    make(t);
    assert.notEqual(t.service.turnContext('s1'), '');
    for (let turn = 0; turn < 19; turn += 1) assert.equal(t.service.turnContext('s1'), '');
    assert.notEqual(t.service.turnContext('s1'), '');
  }],
  ['many notes are listed, not sent whole', () => {
    const t = setup();
    make(t);
    t.notes.set('/bots/release/notes', new Map([
      ['a', { description: 'First', content: 'x'.repeat(3_000), updatedAt: 1 }],
      ['b', { description: 'Second', content: 'y'.repeat(3_000), updatedAt: 1 }],
    ]));
    const text = t.service.turnContext('s1');
    assert.match(text, /- a\.md: First/);
    assert.doesNotMatch(text, /xxxxxxxxxx/);
  }],
  ['a routine is saved with its next time, and checked', () => {
    const t = setup();
    const bot = make(t);
    const routine = addRoutine(t, bot.id);
    assert.equal(routine.enabled, true);
    assert.equal(routine.access, 'read');
    assert.equal(routine.nextRunAt, nextBotRoutineRun(DAILY, t.now()));
    assert.equal(t.service.saveRoutine(bot.id, { name: 'Morning check', prompt: 'x', schedule: DAILY }).ok, false);
    assert.equal(t.service.saveRoutine(bot.id, { name: '', prompt: 'x', schedule: DAILY }).ok, false);
    assert.equal(t.service.saveRoutine(bot.id, { name: 'Empty', prompt: ' ', schedule: DAILY }).ok, false);
    assert.equal(t.service.saveRoutine(bot.id, { name: 'Fast', prompt: 'x', schedule: { kind: 'interval', minutes: 1 } }).ok, false);
    assert.equal(t.service.saveRoutine('nope', { name: 'X', prompt: 'x', schedule: DAILY }).ok, false);
    const edited = t.service.saveRoutine(bot.id, { name: 'Evening check', prompt: 'Look again.', schedule: { kind: 'daily', time: '18:30' } }, routine.id);
    assert.ok(edited.ok);
    assert.equal(edited.ok && edited.routine.name, 'Evening check');
    assert.equal(t.service.routines(bot.id).length, 1);
  }],
  ['an agent that only takes typed messages gets no routines', () => {
    const t = setup();
    const made = t.service.make('agy', { name: 'Gemini' });
    assert.ok(made.ok);
    const saved = t.service.saveRoutine(made.ok ? made.bot.id : '', { name: 'Check', prompt: 'x', schedule: DAILY });
    assert.deepEqual(saved, { ok: false, error: 'Antigravity only takes messages you type.' });
  }],
  ['a run that finds nothing says nothing', async () => {
    const t = setup();
    const bot = make(t);
    const routine = addRoutine(t, bot.id);
    t.advance(2 * 3_600_000);
    await t.service.tick();
    assert.equal(t.runs.length, 1);
    assert.equal(t.runs[0].input.botSessionId, 's1');
    assert.equal(t.runs[0].input.cwd, '/bots/release');
    assert.equal(t.runs[0].input.title, 'Release · Morning check');
    assert.match(t.runs[0].input.prompt, /This run can only look/);
    assert.match(t.runs[0].input.prompt, /coworker: \/Users\/me\/coworker/);
    assert.match(t.runs[0].input.prompt, /reply with exactly this word and nothing else: NOTHING/);
    assert.equal(t.told.length, 0);
    const after = t.service.routines(bot.id)[0];
    assert.equal(after.lastOutcome, 'nothing');
    assert.equal(after.lastRunSessionId, 'run-1');
    assert.equal(after.running, false);
    assert.ok(after.nextRunAt! > t.now());
    assert.notEqual(after.nextRunAt, routine.nextRunAt);
    // Not due again until tomorrow.
    await t.service.tick();
    assert.equal(t.runs.length, 1);
  }],
  ['a run that finds something tells the bot, once', async () => {
    const t = setup();
    const bot = make(t);
    addRoutine(t, bot.id);
    t.setTurn({ status: 'completed', text: 'CI on master is red since 8:41. Start a fix?' });
    t.advance(2 * 3_600_000);
    await t.service.tick();
    assert.equal(t.told.length, 1);
    assert.equal(t.told[0].sessionId, 's1');
    assert.equal(t.told[0].label, 'Routine: Morning check');
    assert.match(t.told[0].text, /CI on master is red since 8:41/);
    assert.match(t.told[0].text, /not from the person/);
    assert.match(t.told[0].text, /start no work session/);
    assert.equal(t.service.routines(bot.id)[0].lastOutcome, 'reported');
    await t.service.onTurnEnded('s1');
    assert.equal(t.told.length, 1);
  }],
  ['what was found waits while the bot works, and goes when its turn ends', async () => {
    const t = setup();
    const bot = make(t);
    addRoutine(t, bot.id);
    t.sessions.get('s1')!.busy = true;
    t.setTurn({ status: 'completed', text: 'Two pull requests wait for review.' });
    t.advance(2 * 3_600_000);
    await t.service.tick();
    assert.equal(t.told.length, 0);
    t.sessions.get('s1')!.busy = false;
    await t.service.onTurnEnded('s2');
    assert.equal(t.told.length, 0);
    await t.service.onTurnEnded('s1');
    assert.equal(t.told.length, 1);
  }],
  ['a message that could not be sent is kept for the next try', async () => {
    const t = setup();
    const bot = make(t);
    addRoutine(t, bot.id);
    t.setTurn({ status: 'completed', text: 'Something.' });
    t.setTell(false);
    t.advance(2 * 3_600_000);
    await t.service.tick();
    assert.equal(t.store.undelivered(bot.id).length, 1);
    t.setTell(true);
    await t.service.recover();
    assert.equal(t.told.length, 1);
    assert.equal(t.store.undelivered(bot.id).length, 0);
  }],
  ['several findings go as one message', async () => {
    const t = setup();
    const bot = make(t);
    addRoutine(t, bot.id, 'Morning check');
    addRoutine(t, bot.id, 'Release watch');
    t.sessions.get('s1')!.busy = true;
    t.setTurn({ status: 'completed', text: 'Found.' });
    t.advance(2 * 3_600_000);
    await t.service.tick();
    t.sessions.get('s1')!.busy = false;
    await t.service.onTurnEnded('s1');
    assert.equal(t.told.length, 1);
    assert.deepEqual(botRoutineNamesOfLabel(t.told[0].label), ['Morning check', 'Release watch']);
  }],
  ['a run that could not be done says why, and three in a row pause the routine', async () => {
    const t = setup();
    const bot = make(t);
    addRoutine(t, bot.id);
    t.setTurn({ failed: 'Codex could not start.' });
    for (let day = 1; day <= 2; day += 1) {
      t.advance(24 * 3_600_000);
      await t.service.tick();
      const routine = t.service.routines(bot.id)[0];
      assert.equal(routine.lastOutcome, 'failed');
      assert.equal(routine.lastError, 'Codex could not start.');
      assert.equal(routine.enabled, true);
    }
    t.advance(24 * 3_600_000);
    await t.service.tick();
    const paused = t.service.routines(bot.id)[0];
    assert.equal(paused.enabled, false);
    assert.equal(paused.nextRunAt, null);
    assert.match(paused.pausedReason ?? '', /Paused after 3 runs/);
    assert.equal(t.told.length, 0);
    t.advance(24 * 3_600_000);
    await t.service.tick();
    assert.equal(t.runs.length, 3);
    // Turned on again by the person: it starts with a clean count.
    assert.ok(t.service.setRoutineEnabled(paused.id, true).ok);
    assert.equal(t.service.routines(bot.id)[0].pausedReason, null);
    t.advance(24 * 3_600_000);
    await t.service.tick();
    assert.equal(t.service.routines(bot.id)[0].enabled, true);
  }],
  ['an error, a stop and an empty reply are failures; a good run starts the count again', async () => {
    const t = setup();
    const bot = make(t);
    addRoutine(t, bot.id);
    for (const turn of [
      { status: 'error', text: '', error: 'Usage limit reached.' },
      { status: 'stopped', text: 'half' },
      { status: 'completed', text: '  ' },
    ] as BotRunTurn[]) {
      t.setTurn(turn);
      t.advance(24 * 3_600_000);
      await t.service.tick();
      assert.equal(t.service.routines(bot.id)[0].lastOutcome, 'failed');
      // A good run in between: it never reaches three in a row.
      t.setTurn({ status: 'completed', text: 'nothing.' });
      t.advance(24 * 3_600_000);
      await t.service.tick();
      assert.equal(t.service.routines(bot.id)[0].lastOutcome, 'nothing');
    }
    assert.equal(t.service.routines(bot.id)[0].enabled, true);
  }],
  ['a run that went quiet at a refusal says which', async () => {
    const t = setup();
    const bot = make(t);
    addRoutine(t, bot.id);
    t.setTurn({ status: 'completed', text: '', deniedTools: ['Read', 'Bash'] });
    t.advance(2 * 3_600_000);
    await t.service.tick();
    assert.equal(t.service.routines(bot.id)[0].lastError, 'It stopped without a reply after Bash was refused: a routine can only read.');
    t.setTurn({ status: 'completed', text: '' });
    t.advance(24 * 3_600_000);
    await t.service.tick();
    assert.equal(t.service.routines(bot.id)[0].lastError, 'It ended without a reply.');
  }],
  ['a routine does not run twice at once, and can be run by hand', async () => {
    const t = setup();
    const bot = make(t);
    const routine = addRoutine(t, bot.id);
    let finish!: (turn: BotRunTurn) => void;
    t.setTurn(() => new Promise<BotRunTurn>((resolve) => (finish = resolve)));
    assert.deepEqual(t.service.runNow(routine.id), { ok: true });
    await Promise.resolve();
    assert.equal(t.service.routines(bot.id)[0].running, true);
    assert.equal(t.service.runNow(routine.id).ok, false);
    t.advance(48 * 3_600_000);
    await t.service.tick();
    assert.equal(t.runs.length, 1);
    finish({ status: 'completed', text: 'NOTHING' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(t.service.routines(bot.id)[0].running, false);
    assert.equal(t.service.isRunSession('run-1'), true);
    assert.equal(t.service.isRunSession('s1'), false);
  }],
  ['a routine removed while it runs leaves nothing behind', async () => {
    const t = setup();
    const bot = make(t);
    const routine = addRoutine(t, bot.id);
    let finish!: (turn: BotRunTurn) => void;
    t.setTurn(() => new Promise<BotRunTurn>((resolve) => (finish = resolve)));
    t.service.runNow(routine.id);
    await Promise.resolve();
    assert.ok(t.service.removeRoutine(routine.id).ok);
    finish({ status: 'completed', text: 'Found something.' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(t.told.length, 0);
    assert.deepEqual(t.removed, ['run-1']);
    assert.equal(t.store.runningRuns().length, 0);
  }],
  ['old runs are put away with their sessions', async () => {
    const t = setup();
    const bot = make(t);
    addRoutine(t, bot.id);
    for (let day = 0; day < BOT_LIMITS.runsKept + 2; day += 1) {
      t.advance(24 * 3_600_000);
      await t.service.tick();
    }
    assert.deepEqual(t.removed, ['run-1', 'run-2']);
  }],
  ['a run cut short by the app closing is not held against its routine', async () => {
    const t = setup();
    const bot = make(t);
    const routine = addRoutine(t, bot.id);
    t.store.insertRun({ id: 'r', routineId: routine.id, botId: bot.id, sessionId: 'run-x', status: 'running', summary: null, error: null, scheduledFor: 1, startedAt: 1, finishedAt: null, deliveredAt: null });
    await t.service.recover();
    assert.equal(t.store.run('r')?.status, 'failed');
    assert.equal(t.service.routines(bot.id)[0].lastOutcome, null);
    assert.equal(t.service.routines(bot.id)[0].enabled, true);
  }],
  ['schedules: the next time, and how they read', () => {
    const at = new Date(2026, 11, 2, 8, 0, 0).getTime(); // a Wednesday
    assert.equal(nextBotRoutineRun({ kind: 'daily', time: '09:00' }, at), new Date(2026, 11, 2, 9, 0, 0).getTime());
    assert.equal(nextBotRoutineRun({ kind: 'daily', time: '07:00' }, at), new Date(2026, 11, 3, 7, 0, 0).getTime());
    assert.equal(nextBotRoutineRun({ kind: 'weekly', day: 1, time: '09:00' }, at), new Date(2026, 11, 7, 9, 0, 0).getTime());
    assert.equal(nextBotRoutineRun({ kind: 'weekly', day: 3, time: '07:00' }, at), new Date(2026, 11, 9, 7, 0, 0).getTime());
    assert.equal(nextBotRoutineRun({ kind: 'interval', minutes: 30 }, at), at + 30 * 60_000);
    assert.equal(describeBotRoutineSchedule({ kind: 'daily', time: '09:00' }), 'Daily 9:00 AM');
    assert.equal(describeBotRoutineSchedule({ kind: 'weekly', day: 1, time: '18:30' }), 'Mondays 6:30 PM');
    assert.equal(describeBotRoutineSchedule({ kind: 'interval', minutes: 120 }), 'Every 2 hours');
    assert.equal(describeBotRoutineSchedule({ kind: 'interval', minutes: 45 }), 'Every 45 minutes');
    assert.deepEqual(normalizeBotRoutineSchedule({ kind: 'daily', time: '9:05' }), { schedule: { kind: 'daily', time: '09:05' } });
    assert.ok('error' in normalizeBotRoutineSchedule({ kind: 'daily', time: '25:00' }));
    assert.ok('error' in normalizeBotRoutineSchedule({ kind: 'weekly', day: 9, time: '09:00' }));
    assert.ok('error' in normalizeBotRoutineSchedule(null));
  }],
  ['words: folder names, the label, and "nothing"', () => {
    assert.equal(botFolderName('PR watch'), 'pr-watch');
    assert.equal(botFolderName('  Café Münster!  '), 'cafe-munster');
    assert.equal(botFolderName('发版'), 'bot');
    assert.equal(botRoutineReportLabel(['A']), 'Routine: A');
    assert.equal(botRoutineReportLabel(['A', 'B', 'A']), 'Routines: A · B');
    assert.deepEqual(botRoutineNamesOfLabel('Routines: A · B'), ['A', 'B']);
    assert.equal(botRoutineNamesOfLabel('Task report: A'), null);
    for (const reply of ['NOTHING', 'nothing', ' Nothing. ', '**NOTHING**', '`NOTHING`']) assert.equal(isBotRoutineNothing(reply), true, reply);
    for (const reply of ['Nothing is red, but two PRs wait.', 'NOTHING to report except CI', '']) assert.equal(isBotRoutineNothing(reply), false, reply);
  }],
];

async function main() {
  let failed = 0;
  for (const [name, run] of tests) {
    try {
      await run();
      console.log(`ok - ${name}`);
    } catch (error) {
      failed++;
      console.error(`not ok - ${name}\n`, error);
    }
  }
  if (failed) {
    console.error(`${failed} of ${tests.length} failed`);
    process.exit(1);
  }
  console.log(`all ${tests.length} passed`);
}

void main();
