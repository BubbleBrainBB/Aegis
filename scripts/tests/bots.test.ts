// Bots: making a conversation a bot, what its agent is told, and its routines
// (schedule, the four ways a run ends, delivery, pausing), against an
// in-memory SQLite database and a fake host. Run: npx tsx scripts/tests/bots.test.ts
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { BotService, type BotHost, type BotRunStart, type BotRunTurn, type BotSession } from '../../src/electron/libs/bots/service';
import { BotStore, type BotDb } from '../../src/electron/libs/bots/store';
import {
  BOT_LIMITS,
  botFolderName,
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
  let changes = 0;
  let nextTurn: BotRunTurn | { failed: string } | (() => Promise<BotRunTurn>) = { status: 'completed', text: 'NOTHING' };
  let tellResult = true;
  const host: BotHost = {
    now: () => clock,
    newId: () => `id-${++ids}`,
    session: (id) => sessions.get(id) ?? null,
    ineligible: (id) => (id === 'hidden' ? 'This conversation cannot be a bot.' : null),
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
    advance: (ms: number) => void (clock += ms),
    now: () => clock,
    changes: () => changes,
    setTurn: (turn: typeof nextTurn) => void (nextTurn = turn),
    setTell: (ok: boolean) => void (tellResult = ok),
  };
}

function make(t: ReturnType<typeof setup>, sessionId = 's1', name = 'Release') {
  const made = t.service.make(sessionId, { name, description: 'Aegis releases: bump, CI, tag and notes.' });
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
    assert.equal(changed.ok && changed.bot.description, bot.description);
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
