// Bots: making one from nothing or of a conversation, what its agent is told,
// starting it on a fresh context, the tasks it does (given by Aegis, another
// bot or an automation it runs), and the routines of before becoming
// automations, against an in-memory SQLite database and a fake host.
// Run: npx tsx scripts/tests/bots.test.ts
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { BOT_GREETING_PROMPT, botGreetingFromMainBot, BotService, type BotAutomation, type BotChatLine, type BotConversationStart, type BotHost, type BotSession } from '../../src/electron/libs/bots/service';
import { startPersonBotTask } from '../../src/electron/libs/bots/start-person-task';
import type { SessionStartPayload } from '../../src/shared/types';
import { BotStore, type BotDb, type LegacyBotRoutine } from '../../src/electron/libs/bots/store';
import { botDefaults, withBotDefaults } from '../../src/electron/libs/bots/defaults';
import { describeAutomationSchedule } from '../../src/shared/automations';
import {
  BOT_AVATAR_COLORS,
  BOT_AVATAR_SHAPES,
  BOT_CREATED_LABEL,
  BOT_LIMITS,
  botContextLimit,
  botDefaultsOf,
  botEffortField,
  botFolderName,
  botInstructionsOf,
  botRoleOf,
  defaultBotAvatar,
} from '../../src/shared/bots';

type Note = { description: string; content: string; updatedAt: number };

function setup(db: BotDb = new DatabaseSync(':memory:') as unknown as BotDb) {
  const store = new BotStore(db);
  let clock = new Date(2026, 11, 2, 8, 0, 0).getTime();
  let ids = 0;
  const sessions = new Map<string, BotSession>([
    ['s1', { id: 's1', title: 'Release v0.0.99', provider: 'codex', cwd: '/repo', busy: false }],
    ['s2', { id: 's2', title: 'PRs', provider: 'claude', cwd: '/repo', busy: false }],
    ['agy', { id: 'agy', title: 'Gemini chat', provider: 'antigravity', cwd: '/repo', busy: false }],
  ]);
  const folders = new Set<string>();
  const notes = new Map<string, Map<string, Note>>();
  /** The automations each bot runs. */
  const automations = new Map<string, BotAutomation[]>();
  /** Bots whose automations were removed with them. */
  const unscheduled: string[] = [];
  /** Routines of before that were made automations. */
  const adopted: LegacyBotRoutine[] = [];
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
    automations: (botId) => automations.get(botId) ?? [],
    removeAutomations: (botId) => {
      unscheduled.push(botId);
      automations.delete(botId);
    },
    adoptRoutine: (routine) => void adopted.push(routine),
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
    automations,
    unscheduled,
    adopted,
    removed,
    conversations,
    freshened,
    automatic,
    chats,
    setConversation: (how: typeof nextConversation) => void (nextConversation = how),
    advance: (ms: number) => void (clock += ms),
    now: () => clock,
    changes: () => changes,
  };
}

function make(t: ReturnType<typeof setup>, sessionId = 's1', name = 'Release') {
  const made = t.service.make(sessionId, { name, role: 'Releases', instructions: 'Aegis releases: bump, CI, tag and notes.\nAsk before tagging.' });
  assert.ok(made.ok, made.ok ? '' : made.error);
  return made.bot;
}

const tests: Array<[string, () => void | Promise<void>]> = [
  ['a confirmed My Tasks brief belongs to the chosen bot before startup', async () => {
    const t = setup();
    const bot = make(t);
    const calls: SessionStartPayload[] = [];
    const host: Parameters<typeof startPersonBotTask>[2] = {
      options: (id) => id === 's1' ? { provider: 'codex', model: 'my-model', cwd: '/old', projectCwd: '/old' } : null,
      localProject: (path) => path === '/repo',
      start: async (payload, onCreated) => {
        calls.push(payload);
        const id = `new-${calls.length}`;
        t.sessions.set(id, { id, title: payload.title, cwd: payload.cwd ?? null, provider: payload.provider!, busy: false });
        onCreated(id);
        assert.equal(t.service.ofTask(id)?.id, bot.id);
        return id;
      },
      discardUnstarted: (id) => { t.sessions.delete(id); },
    };
    const draft = { botId: bot.id, project: '/repo', prompt: 'Check the release.', provider: 'claude' };
    for (const patch of [{ botId: 'gone' }, { project: '  ' }, { prompt: '  ' }]) {
      assert.equal((await startPersonBotTask(t.service, { ...draft, ...patch }, host)).ok, false);
    }
    assert.equal(calls.length, 0);
    assert.deepEqual(await startPersonBotTask(t.service, draft, host), { ok: true, sessionId: 'new-1' });
    assert.equal(calls[0].provider, 'codex');
    assert.equal(calls[0].model, 'my-model');
    assert.equal(calls[0].cwd, '/repo');
    assert.equal(calls[0].projectCwd, '/repo');
    assert.equal(calls[0].chat, false);
    assert.equal(calls[0].prompt, draft.prompt);
    assert.match(calls[0].effectivePrompt!, /Check the release\.[\s\S]*<aegis_bot>[\s\S]*Ask before tagging/);
    assert.equal(t.service.tasks()[0].givenBy, 'person');
    for (const project of [null, '/remote']) {
      const result = await startPersonBotTask(t.service, { ...draft, project }, host);
      assert.equal(result.ok, true);
      const payload = calls.at(-1)!;
      assert.equal(payload.chat, true);
      assert.equal(payload.cwd, undefined);
      assert.equal(payload.projectCwd, undefined);
      assert.equal(payload.prompt, draft.prompt);
      assert.match(payload.effectivePrompt!, /ask the person which one to use/);
    }
    await assert.rejects(startPersonBotTask(t.service, draft, {
      ...host,
      start: (payload, onCreated) => {
        t.service.remove(bot.id);
        return host.start(payload, onCreated);
      },
    }), /no longer exists/);
    assert.equal(t.sessions.has('new-4'), false);
  }],
  ['more faces leave the name-based defaults unchanged', () => {
    assert.deepEqual(defaultBotAvatar(''), { shape: 'circle', color: 'orange' });
    assert.deepEqual(defaultBotAvatar(' Mira '), { shape: 'egg', color: 'purple' });
    assert.deepEqual(defaultBotAvatar('BOB'), { shape: 'squircle', color: 'purple' });
    assert.deepEqual(defaultBotAvatar('Hano'), { shape: 'blob', color: 'orange' });
  }],
  ['chosen faces survive creation, edits and SQLite reads, including mixed old and new options', async () => {
    const { service, store } = setup();
    const created = await service.create({ name: 'Mira', provider: 'codex', avatarShape: 'diamond', avatarColor: 'berry' });
    assert.ok(created.ok);
    const { id } = created.bot;
    assert.equal(store.bot(id)?.avatarShape, 'diamond');
    assert.equal(store.bot(id)?.avatarColor, 'berry');
    for (const avatarShape of BOT_AVATAR_SHAPES) {
      for (const avatarColor of BOT_AVATAR_COLORS) {
        assert.ok(service.update(id, { name: 'Mira', avatarShape, avatarColor }).ok);
        const saved = store.bot(id);
        assert.equal(saved?.avatarShape, avatarShape);
        assert.equal(saved?.avatarColor, avatarColor);
      }
    }
  }],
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
  ['unmaking a bot leaves the conversation and the folder, and takes the automations it runs', () => {
    const t = setup();
    const bot = make(t);
    t.automations.set(bot.id, [{ name: 'Morning check', schedule: 'Daily 9:00 AM', enabled: true }]);
    const removed = t.service.remove(bot.id);
    assert.deepEqual(removed, { ok: true, sessionId: 's1' });
    assert.equal(t.service.list().length, 0);
    assert.deepEqual(t.unscheduled, [bot.id]);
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
    // An automation it runs is something it is told of, and told again when it is paused.
    assert.match(first, /You run no automations/);
    t.automations.set(bot.id, [{ name: 'Morning check', schedule: 'Daily 9:00 AM', enabled: true }]);
    const scheduled = t.service.turnContext('s1');
    assert.match(scheduled, /The automations you run\. At its time Aegis gives you each as a task of its own/);
    assert.match(scheduled, /- Morning check: Daily 9:00 AM$/m);
    assert.equal(t.service.turnContext('s1'), '');
    t.automations.set(bot.id, [{ name: 'Morning check', schedule: 'Daily 9:00 AM', enabled: false }]);
    assert.match(t.service.turnContext('s1'), /- Morning check: Daily 9:00 AM \(paused\)/);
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
  ['a new bot keeps the model and level it was made with, and its conversation starts on them', async () => {
    const t = setup();
    const created = await t.service.create({ name: 'Bob', provider: 'claude', defaultModel: ' claude-opus-5-5 ', defaultEffort: 'xhigh' });
    assert.ok(created.ok);
    if (!created.ok) return;
    assert.equal(created.bot.defaultModel, 'claude-opus-5-5');
    assert.equal(created.bot.defaultEffort, 'xhigh');
    assert.deepEqual(t.conversations[0].defaults, { model: 'claude-opus-5-5', effort: 'xhigh' });
    // Read back from the table, as after a restart.
    assert.equal(new BotStore((t.store as unknown as { db: BotDb }).db).bot(created.bot.id)?.defaultEffort, 'xhigh');
    // Made with Default for both: nothing set, and its conversation starts as before.
    const plain = await t.service.create({ name: 'Ada', provider: 'codex', defaultModel: null, defaultEffort: null });
    assert.ok(plain.ok);
    assert.equal(plain.ok && plain.bot.defaultModel, null);
    assert.equal(plain.ok && plain.bot.defaultEffort, null);
    assert.equal(t.conversations[1].defaults, undefined);
    // A bot made of a conversation has none set.
    const made = make(t);
    assert.equal(made.defaultModel, null);
    assert.equal(made.defaultEffort, null);
  }],
  ['a bot\'s defaults are changed on its settings page, kept as one line and one word', () => {
    const t = setup();
    const bot = make(t);
    const before = t.changes();
    const set = t.service.setDefaults(bot.id, { model: 'gpt-5.5\n', effort: 'high' });
    assert.ok(set.ok);
    assert.equal(set.ok && set.bot.defaultModel, 'gpt-5.5');
    assert.equal(set.ok && set.bot.defaultEffort, 'high');
    assert.ok(t.changes() > before);
    // '' is the agent's own model; a level that is not one word is not kept.
    const own = t.service.setDefaults(bot.id, { model: '', effort: 'very high; rm -rf' });
    assert.equal(own.ok && own.bot.defaultModel, '');
    assert.equal(own.ok && own.bot.defaultEffort, null);
    assert.equal(t.service.list()[0].defaultModel, '');
    // Its conversation itself is not restarted or told.
    assert.equal(t.conversations.length, 0);
    assert.equal(t.freshened.length, 0);
    assert.deepEqual(t.service.setDefaults('gone', { model: 'x' }), { ok: false, error: 'This bot no longer exists.' });
    // FINAL-01: saving its other fields (name, role, words, look) leaves what its tasks run on as it was,
    // also a level kept for a model the catalog no longer lists.
    assert.ok(t.service.setDefaults(bot.id, { model: 'gpt-old', effort: 'xhigh' }).ok);
    const edited = t.service.update(bot.id, { name: 'Release', role: 'Ships releases', instructions: 'Bump, tag, notes.', avatarShape: 'circle', avatarColor: 'black' });
    assert.ok(edited.ok, edited.ok ? '' : edited.error);
    assert.deepEqual([edited.ok && edited.bot.defaultModel, edited.ok && edited.bot.defaultEffort], ['gpt-old', 'xhigh']);
    assert.deepEqual([t.service.list()[0].defaultModel, t.service.list()[0].defaultEffort], ['gpt-old', 'xhigh']);
  }],
  ['a bots table of before gets the default columns, its bots none set', () => {
    const db = new DatabaseSync(':memory:') as unknown as BotDb;
    db.exec(`CREATE TABLE bots (id TEXT PRIMARY KEY, session_id TEXT NOT NULL UNIQUE, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', avatar_shape TEXT NOT NULL, avatar_color TEXT NOT NULL, folder TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`);
    db.prepare(`INSERT INTO bots VALUES ('old', 's1', 'Old', '', 'circle', 'blue', '/bots/old', 1, 1)`).run();
    const store = new BotStore(db);
    const old = store.bot('old');
    assert.equal(old?.defaultModel, null);
    assert.equal(old?.defaultEffort, null);
    store.updateDefaults('old', { defaultModel: 'claude-opus-5-5', defaultEffort: 'high' }, 2);
    assert.equal(new BotStore(db).bot('old')?.defaultModel, 'claude-opus-5-5');
  }],
  ['a bot\'s defaults over a session\'s start: its model and level, and no level picked for another model', () => {
    const composer = { model: 'claude-fable-5-2', claudeReasoningEffort: 'xhigh', claudeFastMode: true, claudeAccessMode: 'default' };
    // What the composer keeps for each model (its other settings are not taken from here).
    const kept = (model: string | undefined) => ({ model, claudeReasoningEffort: model === 'claude-opus-5-5' ? 'medium' : model === 'claude-fable-5-2' ? 'high' : undefined, claudeAccessMode: 'plan' });
    const none = () => ({});
    // None set: as before.
    assert.equal(withBotDefaults(composer, 'claude', null, kept), composer);
    assert.equal(withBotDefaults(composer, 'claude', { model: null, effort: null }, kept), composer);
    assert.deepEqual(withBotDefaults(composer, 'claude', { model: 'claude-opus-5-5', effort: 'high' }, kept), { model: 'claude-opus-5-5', claudeReasoningEffort: 'high', claudeAccessMode: 'default' });
    // A model set with Default level: the composer's level for that model, its other settings stay.
    assert.deepEqual(withBotDefaults(composer, 'claude', { model: 'claude-opus-5-5', effort: null }, kept), { model: 'claude-opus-5-5', claudeReasoningEffort: 'medium', claudeAccessMode: 'default' });
    // The same model as the session: still the composer's level for it, not the session's (R10-01), so every path agrees.
    assert.deepEqual(withBotDefaults(composer, 'claude', { model: 'claude-fable-5-2', effort: null }, kept), { model: 'claude-fable-5-2', claudeReasoningEffort: 'high', claudeAccessMode: 'default' });
    // A model the composer keeps no level for: the agent's own level.
    assert.deepEqual(withBotDefaults(composer, 'claude', { model: 'claude-haiku-5-5', effort: null }, kept), { model: 'claude-haiku-5-5', claudeAccessMode: 'default' });
    // '' is the agent's own model, at its own level, also when the session had no model either (Kimi's thinking included).
    assert.deepEqual(withBotDefaults(composer, 'claude', { model: '', effort: null }, kept), { claudeAccessMode: 'default' });
    assert.deepEqual(withBotDefaults({ kimiThinking: 'high', kimiPermissionMode: 'default' }, 'kimi', { model: '', effort: null }, () => ({ kimiThinking: 'high' })), { kimiPermissionMode: 'default' });
    assert.deepEqual(withBotDefaults({ model: 'k2', kimiThinking: 'high', kimiPermissionMode: 'default' }, 'kimi', { model: '', effort: null }, () => ({ kimiThinking: 'high' })), { kimiPermissionMode: 'default' });
    // A level only, on the model it would run anyway: the session's model, the level over its own.
    assert.deepEqual(withBotDefaults({ model: 'gpt-5.5', codexReasoningEffort: 'low', codexFastMode: true }, 'codex', { model: null, effort: 'high' }, none), { model: 'gpt-5.5', codexReasoningEffort: 'high', codexFastMode: true });
    assert.deepEqual(withBotDefaults({ model: 'k2' }, 'kimi', { model: 'k3', effort: 'on' }, none), { model: 'k3', kimiThinking: 'on' });
    assert.deepEqual(withBotDefaults({ model: 'agy' }, 'antigravity', { model: null, effort: 'high' }, none), { model: 'agy', antigravityThoughtLevel: 'high' });
    assert.deepEqual(withBotDefaults(composer, 'claude', { model: 'claude-opus-5-5', effort: 'low' }, kept).claudeReasoningEffort, 'low');
    // An agent with no level field takes the model only.
    assert.deepEqual(withBotDefaults({}, 'qoder', { model: 'q1', effort: 'high' }, none), { model: 'q1' });
    assert.deepEqual(botDefaults({ defaultModel: null, defaultEffort: null }), null);
    assert.deepEqual(botDefaults({ defaultModel: '', defaultEffort: null }), { model: '', effort: null });
    assert.equal(botDefaults(null), null);
    assert.deepEqual(botDefaultsOf(7, 'high'), { model: null, effort: 'high' });
    assert.equal(botEffortField('opencode'), null);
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
    const asked = t.service.assignTask(other.ok ? other.bot.id : '', 'ask-1', 'bot', { botId: bot.id });
    assert.ok(asked.ok);
    assert.deepEqual(t.service.tasks().map((task) => [task.sessionId, task.givenBy, task.askedByBotId]), [['ask-1', 'bot', bot.id]]);
    assert.equal(t.service.ofTask('ask-1')?.name, 'PR watch');
    // Who asked is kept only for a task a bot asked for.
    t.sessions.set('given-1', { id: 'given-1', title: 'From Aegis', provider: 'claude', cwd: '/repo', busy: false });
    t.service.assignTask(bot.id, 'given-1', 'aegis', { botId: 'someone', automation: 'Some automation' });
    const given = t.service.tasks().find((task) => task.sessionId === 'given-1');
    assert.equal(given?.askedByBotId, null);
    assert.equal(given?.automationName, null);
  }],
  ['a task a bot does on another Mac is its own, and is told what it cannot reach from there', () => {
    const t = setup();
    const bot = make(t);
    t.service.make('s2', { name: 'PR watch', role: 'Pull requests', instructions: 'Watch open pull requests.' });
    t.notes.set('/bots/release/notes', new Map([['release', { description: 'How a release goes', content: 'Tag only after the person says so.', updatedAt: 5 }]]));
    t.sessions.set('task-1', { id: 'task-1', title: 'Fix the flaky test', provider: 'codex', cwd: '/repo', busy: false, number: 128 });
    t.service.assignTask(bot.id, 'task-1', 'aegis');
    // Just started over there: that Mac has yet to list it, and it is the bot's all the same.
    const remote = 'rh-mini-abc';
    assert.equal(t.service.assignTask(bot.id, remote, 'aegis').ok, false, 'a task that is nowhere is no task');
    assert.ok(t.service.assignTask(bot.id, remote, 'aegis', { elsewhere: true }).ok);
    assert.equal(t.service.ofTask(remote)?.id, bot.id);
    // Its brief: who it is and its notes as they are now, which it cannot change from there; no paths, no read_session, no other bots to ask.
    const away = t.service.taskContext(bot.id, undefined, 'Mac\nmini');
    assert.match(away, /You do this task as "Release"/);
    assert.match(away, /Aegis releases: bump, CI, tag and notes\./);
    assert.match(away, /This task runs on Mac mini, which is not the computer you live on\. Your notes stay there, so you cannot change them from here/);
    assert.match(away, /Tag only after the person says so/);
    assert.doesNotMatch(away, /\/bots\/release\/notes/);
    assert.doesNotMatch(away, /read_session/);
    assert.doesNotMatch(away, /The other bots/);
    assert.match(away, /They are not on this computer, so you cannot open them from here/);
    assert.match(away, /- #128 "Fix the flaky test"/);
    assert.doesNotMatch(t.service.taskContext(bot.id), /One done on another computer/, 'said only once one is listed');
    // Once that Mac lists it, the tasks the bot did before say where it ran, and that it cannot be read from here.
    t.sessions.set(remote, { id: remote, title: 'Run the suite', provider: 'codex', cwd: null, busy: true, number: null, device: 'Mac mini' });
    const here = t.service.taskContext(bot.id);
    assert.match(here, /- "Run the suite" \(.*, on Mac mini, still working\)/);
    assert.match(here, /\/bots\/release\/notes/);
    assert.match(here, /read_session takes a task's number.*One done on another computer has no number and cannot be read from here/);
    assert.match(t.service.turnContext('s1'), /One done on another computer has no number/, 'its own conversation is told the same');

    // Notes past what a task here gets whole: a task here opens them itself, one over there gets them whole while they fit.
    const long = `Releases need the person's approval first.\n${'Checklist line.\n'.repeat(330)}`;
    t.notes.set('/bots/release/notes', new Map([
      ['release', { description: 'The release checklist', content: long, updatedAt: 6 }],
      ['person', { description: 'How the person likes it', content: 'Short answers.', updatedAt: 6 }],
    ]));
    assert.doesNotMatch(t.service.taskContext(bot.id), /need the person's approval first/, 'here: listed, to be opened');
    const whole = t.service.taskContext(bot.id, undefined, 'Mac mini');
    assert.match(whole, /## release\.md\nReleases need the person's approval first\./);
    assert.match(whole, /## person\.md\nShort answers\./);
    assert.doesNotMatch(whole, /too long to send/);
    // Past what can go over at all: the small ones whole, the rest named, with what to do about them.
    t.notes.set('/bots/release/notes', new Map([
      ['release', { description: 'The release checklist', content: 'x'.repeat(45_000), updatedAt: 7 }],
      ['person', { description: 'How the person likes it', content: 'Short answers.', updatedAt: 7 }],
    ]));
    const cut = t.service.taskContext(bot.id, undefined, 'Mac mini');
    assert.match(cut, /## person\.md\nShort answers\./);
    assert.match(cut, /These notes were too long to send to this computer.*ask the person before doing what one may cover:\n- release\.md: The release checklist/s);
    assert.doesNotMatch(cut, /x{1000}/);
  }],
  ['a task an automation started is the bot\'s, says which automation, and is told nobody is there', () => {
    const t = setup();
    const bot = make(t);
    // What the agent of a run reads: who the bot is, and how a run nobody watches goes.
    const context = t.service.taskContext(bot.id, { automation: 'Morning\ncheck' });
    assert.match(context, /You do this task as "Release"/);
    assert.match(context, /for the automation "Morning check" that you run/);
    assert.match(context, /Nobody is watching, and nobody can answer a question or approve anything/);
    assert.match(context, /starts in your own folder, \/bots\/release, which belongs to no project/);
    assert.match(context, /- coworker: \/Users\/me\/coworker/);
    assert.match(context, /Aegis releases: bump, CI, tag and notes\./);
    // A task somebody gave it is told none of that.
    const given = t.service.taskContext(bot.id);
    assert.doesNotMatch(given, /Nobody is watching/);
    assert.doesNotMatch(given, /coworker/);
    // The run is listed as the bot's, with the automation's name as it was then.
    t.sessions.set('run-1', { id: 'run-1', title: 'Morning check', provider: 'codex', cwd: '/bots/release', busy: true, number: 457 });
    const run = t.service.assignTask(bot.id, 'run-1', 'automation', { automation: 'Morning check' });
    assert.ok(run.ok);
    assert.deepEqual(t.service.tasks().map((task) => [task.sessionId, task.givenBy, task.automationName, task.askedByBotId]), [['run-1', 'automation', 'Morning check', null]]);
    assert.equal(t.service.ofTask('run-1')?.id, bot.id);
    // It is among the tasks the bot did before, the next time it is given one.
    assert.match(t.service.taskContext(bot.id), /- #457 "Morning check" \(.*still working\)/);
  }],
  ['the routines of before become automations their bots run, once, and the sessions of their runs are put away', async () => {
    const db = new DatabaseSync(':memory:') as unknown as BotDb;
    db.exec(`CREATE TABLE bot_routines (id TEXT PRIMARY KEY, bot_id TEXT NOT NULL, name TEXT NOT NULL, prompt TEXT NOT NULL, schedule TEXT NOT NULL,
      access TEXT NOT NULL DEFAULT 'read', enabled INTEGER NOT NULL DEFAULT 1, paused_reason TEXT, next_run_at INTEGER, last_run_at INTEGER, last_outcome TEXT,
      last_error TEXT, last_run_session_id TEXT, failure_count INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`);
    db.exec(`CREATE TABLE bot_routine_runs (id TEXT PRIMARY KEY, routine_id TEXT NOT NULL, bot_id TEXT NOT NULL, session_id TEXT, status TEXT NOT NULL,
      summary TEXT, error TEXT, scheduled_for INTEGER NOT NULL, started_at INTEGER NOT NULL, finished_at INTEGER, delivered_at INTEGER)`);
    const t = setup(db);
    const bot = make(t);
    const add = db.prepare('INSERT INTO bot_routines (id, bot_id, name, prompt, schedule, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    add.run('r1', bot.id, 'Morning check', 'Look at CI.', JSON.stringify({ kind: 'daily', time: '09:00' }), 1, 1, 1);
    add.run('r2', bot.id, 'Weekly links', 'Check the docs links.', JSON.stringify({ kind: 'weekly', day: 1, time: '18:30' }), 0, 2, 2);
    add.run('r3', bot.id, 'Unreadable', 'Do it.', 'not json', 1, 3, 3);
    add.run('r4', 'a-bot-that-is-gone', 'Orphan', 'Do it.', JSON.stringify({ kind: 'interval', minutes: 30 }), 1, 4, 4);
    db.prepare("INSERT INTO bot_routine_runs (id, routine_id, bot_id, session_id, status, scheduled_for, started_at) VALUES ('run1', 'r1', ?, 'hidden-1', 'nothing', 1, 1)").run(bot.id);
    db.prepare("INSERT INTO bot_routine_runs (id, routine_id, bot_id, session_id, status, scheduled_for, started_at) VALUES ('run2', 'r1', ?, NULL, 'failed', 2, 2)").run(bot.id);
    await t.service.recover();
    assert.deepEqual(t.adopted, [
      { botId: bot.id, name: 'Morning check', prompt: 'Look at CI.', schedule: { kind: 'daily', time: '09:00' }, enabled: true },
      { botId: bot.id, name: 'Weekly links', prompt: 'Check the docs links.', schedule: { kind: 'weekly', day: 1, time: '18:30' }, enabled: false },
      // One whose times cannot be read runs daily at nine.
      { botId: bot.id, name: 'Unreadable', prompt: 'Do it.', schedule: { kind: 'daily', time: '09:00' }, enabled: true },
    ]);
    assert.deepEqual(t.removed, ['hidden-1']);
    assert.equal(t.store.legacyRoutines(), null);
    // The tables are gone: a second start takes nothing over again.
    await t.service.recover();
    assert.equal(t.adopted.length, 3);
    // A profile that never had routines has nothing to take over.
    const fresh = setup();
    await fresh.service.recover();
    assert.deepEqual(fresh.adopted, []);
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
  ['schedules read the same on the Automations page and in what a bot is told', () => {
    assert.equal(describeAutomationSchedule({ kind: 'daily', timeOfDay: '09:00' }), 'Daily 9:00 AM');
    assert.equal(describeAutomationSchedule({ kind: 'daily', timeOfDay: '00:05' }), 'Daily 12:05 AM');
    assert.equal(describeAutomationSchedule({ kind: 'weekly', dayOfWeek: 1, timeOfDay: '18:30' }), 'Mondays 6:30 PM');
    assert.equal(describeAutomationSchedule({ kind: 'interval', intervalMinutes: 60 }), 'Every hour');
    assert.equal(describeAutomationSchedule({ kind: 'interval', intervalMinutes: 120 }), 'Every 2 hours');
    assert.equal(describeAutomationSchedule({ kind: 'interval', intervalMinutes: 45 }), 'Every 45 minutes');
    assert.match(describeAutomationSchedule({ kind: 'once', runAt: new Date(2026, 11, 5, 9, 0, 0).getTime() }), /^Once .*5.*9:00/);
  }],
  ['words: folder names', () => {
    assert.equal(botFolderName('PR watch'), 'pr-watch');
    assert.equal(botFolderName('  Café Münster!  '), 'cafe-munster');
    assert.equal(botFolderName('发版'), 'bot');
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
