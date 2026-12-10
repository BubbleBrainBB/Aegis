// The sidebar's order, from where it really starts: the events the main
// process sends a window. A session's place under a bot and in Active goes by
// when it was made, so that time has to survive the way a window learns of a
// session: the list it loads (session.list), the status that first announces
// a session started meanwhile (session.status), and every status after that.
// Nothing here puts a session into the store by hand: each one arrives
// through handleServerEvent, shaped as the main process shapes it
// (buildSessionInfoFromRow, and the status fan-out of ipc/session-windows).
import assert from 'node:assert/strict';
import Module from 'node:module';
import type { ServerEvent, SessionInfo } from '../../src/shared/types';
import type { SessionView } from '../../src/ui/types';
import type { TaskStateSources } from '../../src/ui/utils/task-state';

// The rows' hover card pulls in provider logos; outside the bundler an asset is just its path.
const extensions = (Module as unknown as { _extensions: Record<string, (module: { exports: unknown }, filename: string) => void> })._extensions;
for (const extension of ['.svg', '.png', '.jpg', '.webp', '.css']) {
  extensions[extension] = (module, filename) => {
    module.exports = filename;
  };
}

async function main() {
  // The persisted stores read localStorage when the preload bridge is missing.
  const memory = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    value: {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => void memory.set(key, value),
      removeItem: (key: string) => void memory.delete(key),
    },
    configurable: true,
  });
  // The bots and the tasks they were given are read over the bridge, as in the app.
  const botBridge = {
    list: async () => [{ id: 'ada', sessionId: 'adaChat', name: 'Ada', role: 'Developer', instructions: '', avatarShape: 'circle', avatarColor: 'orange', folder: '/bots/ada', createdAt: 1, updatedAt: 1 }],
    tasks: async () => ['g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7'].map((sessionId) => ({ sessionId, botId: 'ada', givenBy: 'aegis', createdAt: 1 })),
    notes: async () => [],
  };

  const { useAppStore } = await import('../../src/ui/store/useAppStore');
  const { useBotStore } = await import('../../src/ui/store/useBotStore');
  const { listUnownedActiveFamilies } = await import('../../src/ui/components/sidebar/SidebarActiveTasks');
  const { listBotFamilies, MainBotRow, BusyBotFaces, busyBotFaces, mainBotActivity, mainBotRowLabel } = await import('../../src/ui/components/sidebar/SidebarBots');
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { shownSidebarTasks } = await import('../../src/ui/utils/sidebar-view');
  const { taskStateOf } = await import('../../src/ui/utils/task-state');

  const send = (event: ServerEvent) => useAppStore.getState().handleServerEvent(event);
  const session = (id: string): SessionView | undefined => useAppStore.getState().sessions[id];

  // What the sidebar lists, worked out as its two sections do from the stores' real state.
  const sources: TaskStateSources = {
    organization: { sessions: {} },
    prsBySession: {},
    worktrees: { settledWorktrees: new Set<string>(), settledCheckedAt: 0 },
    workflowSessions: new Set(),
    workflowWaiting: new Set(),
  };
  const ownership = () => ({
    sessions: useAppStore.getState().sessions,
    bots: useBotStore.getState().bots,
    botTasks: useBotStore.getState().tasks,
    parents: new Map<string, string>(),
    archived: () => false,
    stateOf: (task: SessionView) => taskStateOf(task, sources),
  });
  const active = () => {
    const families = listUnownedActiveFamilies({ ...ownership(), mainBotSessionId: null, ready: true });
    const { shown, hidden } = shownSidebarTasks(families, false);
    return { shown: shown.map((family) => family.root.id), hidden: hidden.map((family) => family.root.id) };
  };
  const underAda = () => {
    const work = listBotFamilies(ownership()).find((family) => family.bot.id === 'ada')?.work ?? [];
    const { shown, hidden } = shownSidebarTasks(work, false);
    return { shown: shown.map((task) => task.session.id), hidden: hidden.map((task) => task.session.id) };
  };

  // --- the list a window loads -------------------------------------------------
  // A row as buildSessionInfoFromRow sends it: created_at and updated_at from the database.
  const DAY = 86_400_000;
  // Long ago, so that "now" (a status moves updatedAt to it) is later than every time below.
  const T0 = Date.now() - 400 * DAY;
  const info = (id: string, createdAt: number, updatedAt: number, extra: Partial<SessionInfo> = {}): SessionInfo => ({
    id,
    title: `Task ${id}`,
    status: 'running',
    scope: 'project',
    agentId: null,
    source: 'aegis',
    cwd: '/projects/coworker',
    projectCwd: '/projects/coworker',
    provider: 'claude',
    channelId: 'all',
    createdAt,
    updatedAt,
    ...extra,
  });
  // Six tasks nobody's bot looks after and six Ada was given, made a day apart. The oldest of
  // each (a1, g1) is the one written to last: by activity it would lead, by age it is sixth.
  const listed = (): SessionInfo[] => [
    info('adaChat', T0, T0, { status: 'idle', isChat: true }),
    ...[1, 2, 3, 4, 5, 6].flatMap((n) => [
      info(`a${n}`, T0 + n * DAY, n === 1 ? T0 + 30 * DAY : T0 + n * DAY + 1000),
      info(`g${n}`, T0 + n * DAY + 500, n === 1 ? T0 + 30 * DAY + 500 : T0 + n * DAY + 1500),
    ]),
  ];
  Object.defineProperty(globalThis, 'window', { value: { electron: { bots: botBridge } }, configurable: true });
  await useBotStore.getState().load();
  delete (globalThis as { window?: unknown }).window;
  assert.equal(useBotStore.getState().loaded, true);
  send({ type: 'session.list', payload: { sessions: listed() } });

  assert.equal(session('a1')?.createdAt, T0 + DAY, 'a listed session keeps when it was made');
  assert.equal(session('a1')?.updatedAt, T0 + 30 * DAY, 'and when it was last written to, which is another time');
  assert.deepEqual(active(), { shown: ['a6', 'a5', 'a4', 'a3', 'a2'], hidden: ['a1'] },
    'Active: the newest five by when they were made; the oldest waits behind Show more though it was written to last');
  assert.deepEqual(underAda(), { shown: ['g6', 'g5', 'g4', 'g3', 'g2'], hidden: ['g1'] },
    'under the bot: the same, for the tasks it was given');

  // --- a status for a session the window knows -----------------------------------
  // The old task finishes a turn and starts another: its place does not change.
  send({ type: 'session.status', payload: { sessionId: 'a1', status: 'completed' } });
  send({ type: 'session.status', payload: { sessionId: 'a1', status: 'running' } });
  send({ type: 'session.status', payload: { sessionId: 'g1', status: 'running', title: 'Task g1, renamed' } });
  assert.equal(session('a1')?.createdAt, T0 + DAY, 'a status leaves when the session was made');
  assert.ok((session('a1')?.updatedAt ?? 0) > T0 + 30 * DAY, 'while it moves the time of its last change');
  assert.deepEqual(active(), { shown: ['a6', 'a5', 'a4', 'a3', 'a2'], hidden: ['a1'] }, 'Active: the old task that just ran is still sixth');
  assert.deepEqual(underAda(), { shown: ['g6', 'g5', 'g4', 'g3', 'g2'], hidden: ['g1'] }, 'under the bot too');

  // --- a session the window first hears of through a status -----------------------
  // The main process puts the row's created_at on every status it sends a window (session-windows).
  const startedAt = T0 + 40 * DAY;
  send({ type: 'session.status', payload: { sessionId: 'a7', status: 'running', title: 'Task a7', cwd: '/projects/coworker', projectCwd: '/projects/coworker', background: true, createdAt: startedAt } });
  send({ type: 'session.status', payload: { sessionId: 'g7', status: 'running', title: 'Task g7', cwd: '/projects/coworker', projectCwd: '/projects/coworker', background: true, createdAt: startedAt + 500 } });
  assert.equal(session('a7')?.createdAt, startedAt, 'a session announced by a status is made when the main process says');
  assert.deepEqual(active(), { shown: ['a7', 'a6', 'a5', 'a4', 'a3'], hidden: ['a2', 'a1'] }, 'Active: the task started just now leads, the oldest shown goes behind Show more');
  assert.deepEqual(underAda(), { shown: ['g7', 'g6', 'g5', 'g4', 'g3'], hidden: ['g2', 'g1'] }, 'under the bot too');
  // Work goes on in the older tasks; the new ones keep their place, and so does everything else.
  for (const id of ['a2', 'a3', 'g2', 'g3']) send({ type: 'session.status', payload: { sessionId: id, status: 'running' } });
  send({ type: 'session.status', payload: { sessionId: 'a7', status: 'completed' } });
  send({ type: 'session.status', payload: { sessionId: 'a7', status: 'running' } });
  assert.equal(session('a7')?.createdAt, startedAt);
  assert.deepEqual(active().shown, ['a7', 'a6', 'a5', 'a4', 'a3']);
  assert.deepEqual(underAda().shown, ['g7', 'g6', 'g5', 'g4', 'g3']);

  // --- the list read again ---------------------------------------------------------
  // The main process sends the list again on many changes; a session keeps its time through it.
  const again = [
    ...listed(),
    info('a7', startedAt, startedAt + 5000),
    info('g7', startedAt + 500, startedAt + 5500),
  ];
  send({ type: 'session.list', payload: { sessions: again } });
  assert.equal(session('a7')?.createdAt, startedAt);
  assert.equal(session('a1')?.createdAt, T0 + DAY);
  assert.deepEqual(active(), { shown: ['a7', 'a6', 'a5', 'a4', 'a3'], hidden: ['a2', 'a1'] });
  assert.deepEqual(underAda(), { shown: ['g7', 'g6', 'g5', 'g4', 'g3'], hidden: ['g2', 'g1'] });

  // --- data without a creation time -------------------------------------------------
  // A status with no time (a task on another Mac, whose statuses the fan-out leaves alone): the
  // session is made when the window first hears of it, and later statuses do not move that.
  const before = Date.now();
  send({ type: 'session.status', payload: { sessionId: 'remote1', status: 'running', title: 'On the Mac mini', cwd: '/remote/mini/p', projectCwd: '/remote/mini/p', background: true, device: { id: 'mini', name: 'Mac mini', online: true } } });
  const firstHeard = session('remote1')?.createdAt;
  assert.ok(typeof firstHeard === 'number' && firstHeard >= before && firstHeard <= Date.now(), 'first heard of now: made now');
  await new Promise((resolve) => setTimeout(resolve, 5));
  send({ type: 'session.status', payload: { sessionId: 'remote1', status: 'completed', device: { id: 'mini', name: 'Mac mini', online: true } } });
  send({ type: 'session.status', payload: { sessionId: 'remote1', status: 'running', device: { id: 'mini', name: 'Mac mini', online: true } } });
  assert.equal(session('remote1')?.createdAt, firstHeard, 'its later statuses leave that time');
  assert.ok((session('remote1')?.updatedAt ?? 0) > (firstHeard ?? 0), 'and move only its last change');
  // The main process knows better once its row is read: what it says replaces the window's guess.
  send({ type: 'session.status', payload: { sessionId: 'remote1', status: 'running', createdAt: T0 + 2 * DAY + 250 } });
  assert.equal(session('remote1')?.createdAt, T0 + 2 * DAY + 250);
  // So does the list: a session the window had to assume a time for takes the one the list names.
  send({ type: 'session.status', payload: { sessionId: 'late1', status: 'running', title: 'Heard of late', cwd: '/projects/coworker', projectCwd: '/projects/coworker', background: true } });
  assert.ok((session('late1')?.createdAt ?? 0) >= before, 'assumed: made when first heard of');
  assert.equal(active().shown[0], 'late1', 'so for now it leads');
  send({ type: 'session.list', payload: { sessions: [...again, info('late1', T0 + 2 * DAY + 700, T0 + 60 * DAY)] } });
  assert.equal(session('late1')?.createdAt, T0 + 2 * DAY + 700, 'the list names when it was made, and that replaces the time the window assumed');
  assert.deepEqual(active(), { shown: ['a7', 'a6', 'a5', 'a4', 'a3'], hidden: ['late1', 'a2', 'a1'] }, 'and it takes its place by age');

  // A list entry with no usable time (a row from an older build, a list from an older Mac) keeps
  // the time the window already has for that session, and never invents or loses one.
  const untimed = (entry: SessionInfo, createdAt: unknown): SessionInfo => ({ ...entry, createdAt: createdAt as number });
  send({
    type: 'session.list',
    payload: {
      sessions: again.map((entry) =>
        entry.id === 'a7' ? untimed(entry, undefined) : entry.id === 'a6' ? untimed(entry, 0) : entry.id === 'a5' ? untimed(entry, Number.NaN) : entry.id === 'a4' ? untimed(entry, null) : entry),
    },
  });
  assert.deepEqual(['a7', 'a6', 'a5', 'a4'].map((id) => session(id)?.createdAt), [startedAt, T0 + 6 * DAY, T0 + 5 * DAY, T0 + 4 * DAY],
    'a missing, zero or unreadable time in the list does not wipe the one the window has');
  assert.deepEqual(active().shown, ['a7', 'a6', 'a5', 'a4', 'a3']);
  // A session nobody has a time for at all: it goes by its last change, as before, and stays untimed.
  send({
    type: 'session.list',
    payload: { sessions: [...again, untimed(info('legacy', 0, T0 + 3 * DAY + 100), undefined)] },
  });
  assert.equal(session('legacy')?.createdAt, undefined, 'no time is made up for it');
  assert.deepEqual(active(), { shown: ['a7', 'a6', 'a5', 'a4', 'legacy'], hidden: ['a3', 'a2', 'a1'] },
    'it stands where its last change puts it: between the tasks made on day 4 and day 3');
  // Its statuses move its last change, so until a time is known it moves with them: the old behaviour, for old data only.
  send({ type: 'session.status', payload: { sessionId: 'legacy', status: 'running' } });
  assert.equal(active().shown[0], 'legacy', 'an untimed session still goes by its last change');
  // Once the main process names its time, it takes its place by age and keeps it.
  send({ type: 'session.status', payload: { sessionId: 'legacy', status: 'running', createdAt: T0 + 3 * DAY + 100 } });
  assert.deepEqual(active(), { shown: ['a7', 'a6', 'a5', 'a4', 'legacy'], hidden: ['a3', 'a2', 'a1'] });

  // --- the main bot's row says where its own conversation stands ----------------
  // Its state is read as any task's is, from what the events leave in the store: while it asks
  // you something the turn is still open (status running), and the row must say it waits on you.
  send({ type: 'session.status', payload: { sessionId: 'aegisChat', status: 'idle', title: 'Aegis', cwd: '/projects/coworker', projectCwd: '/projects/coworker', background: true, createdAt: T0 } });
  const mainBot = () => mainBotActivity(session('aegisChat'), sources);
  const mainRow = () => renderToStaticMarkup(createElement(MainBotRow, mainBot()));
  const foldedFaces = () => {
    const activity = mainBot();
    return busyBotFaces([{ id: 'main', label: mainBotRowLabel(activity), shape: 'circle', color: 'black', working: activity.running > 0, waiting: activity.waiting > 0, order: 0 }]);
  };
  assert.deepEqual(mainBot(), { running: 0, waiting: 0 });
  assert.match(mainRow(), /aria-label="Aegis, Manager"/);
  assert.match(mainRow(), /data-bot-role="true">Manager</);
  assert.doesNotMatch(mainRow(), /bot-head-working|data-bot-face-waiting|Needs you/);
  assert.deepEqual(foldedFaces(), [], 'idle, it has no face beside the folded heading');
  assert.equal(mainBotRowLabel(mainBotActivity(null, sources)), 'Aegis, Manager', 'before its conversation is made');
  // A turn starts: the head tilts, and Manager stays.
  send({ type: 'session.status', payload: { sessionId: 'aegisChat', status: 'running' } });
  assert.deepEqual(mainBot(), { running: 1, waiting: 0 });
  assert.match(mainRow(), /aria-label="Aegis, Manager, working"/);
  assert.match(mainRow(), /data-bot-working=""/);
  assert.match(mainRow(), /bot-head-working/);
  assert.match(mainRow(), /data-bot-role="true">Manager</);
  assert.doesNotMatch(mainRow(), /Needs you|data-bot-face-waiting|>Working</);
  assert.deepEqual(foldedFaces().map((face) => [face.id, face.working, face.waiting]), [['main', true, false]]);
  // It asks you something mid-turn: still running, but it waits on you. Needs you and the amber dot, no tilt.
  send({ type: 'permission.request', payload: { sessionId: 'aegisChat', toolUseId: 'q1', toolName: 'AskUserQuestion', input: { questions: [{ question: 'Which branch?' }] } } });
  assert.equal(session('aegisChat')?.status, 'running', 'the turn is still open');
  assert.deepEqual(mainBot(), { running: 0, waiting: 1 });
  assert.match(mainRow(), /aria-label="Aegis, Manager, needs you"/);
  assert.match(mainRow(), /data-bot-waiting=""/);
  assert.match(mainRow(), /data-task-needs-you="true">Needs you</);
  assert.match(mainRow(), /data-bot-face-waiting/);
  assert.doesNotMatch(mainRow(), /data-bot-role|bot-head-working|data-bot-face-working|data-bot-working/, 'Manager gives way, and the head keeps still');
  assert.equal((mainRow().match(/Needs you/g) ?? []).length, 1);
  assert.deepEqual(foldedFaces().map((face) => [face.id, face.working, face.waiting, face.label]), [['main', false, true, 'Aegis, Manager, needs you']],
    'folded, its face carries the amber dot too');
  assert.match(renderToStaticMarkup(createElement(BusyBotFaces, { faces: foldedFaces() })), /data-bot-busy-face="main".*data-bot-face-waiting/);
  // You answer: the question goes, the turn goes on, and the row is back to working.
  send({ type: 'permission.dismissed', payload: { sessionId: 'aegisChat', toolUseId: 'q1' } });
  assert.deepEqual(mainBot(), { running: 1, waiting: 0 });
  assert.match(mainRow(), /aria-label="Aegis, Manager, working"/);
  assert.match(mainRow(), /bot-head-working/);
  assert.match(mainRow(), /data-bot-role="true">Manager</);
  assert.doesNotMatch(mainRow(), /Needs you|data-bot-face-waiting/);
  // The turn ends with a question for you (report_status): it waits on you until your next message.
  send({ type: 'session.status', payload: { sessionId: 'aegisChat', status: 'idle' } });
  send({ type: 'session.turn_report', payload: { sessionId: 'aegisChat', report: { outcome: 'question', summary: 'Which branch?', question: 'Which branch?' } } } as ServerEvent);
  assert.deepEqual(mainBot(), { running: 0, waiting: 1 });
  assert.match(mainRow(), /data-task-needs-you="true">Needs you</);
  // The main bot's conversation is not a task in Active, whatever it waits for.
  assert.equal(listUnownedActiveFamilies({ ...ownership(), mainBotSessionId: 'aegisChat', ready: true }).some((family) => family.root.id === 'aegisChat'), false);

  console.log('sidebar task order from events: ok');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
