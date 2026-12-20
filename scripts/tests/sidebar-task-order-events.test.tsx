// The sidebar's order, from where it really starts: the events the main
// process sends a window. A task's place under a bot and in Active goes by
// when it last changed, the time its row shows as an age, so that time is
// followed the way a window learns it: the list it loads (session.list, the
// row's updated_at), the status that first announces a session started
// meanwhile (session.status), every status after that, the list read again,
// and tasks on another device mixed in. When a task was made is kept through the
// same paths: it settles the order between tasks that changed together.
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
    tasks: async () => ['g519', 'g518', 'g517', 'g516', 'g515', 'g514', 'g513', 'gNew', 'gMini'].map((sessionId) => ({ sessionId, botId: 'ada', givenBy: 'aegis', createdAt: 1 })),
    notes: async () => [],
  };

  const { useAppStore } = await import('../../src/ui/store/useAppStore');
  const { useBotStore } = await import('../../src/ui/store/useBotStore');
  const { listUnownedActiveFamilies } = await import('../../src/ui/components/sidebar/SidebarActiveTasks');
  const { listBotFamilies, MainBotRow, mainBotActivity, mainBotRowLabel } = await import('../../src/ui/components/sidebar/SidebarBots');
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { formatAge, shownSidebarTasks, taskActivityAt } = await import('../../src/ui/utils/sidebar-view');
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
  const MINUTE = 60_000;
  const HOUR = 60 * MINUTE;
  const DAY = 24 * HOUR;
  const clock = Date.now();
  const ago = (ms: number) => clock - ms;
  // Long ago, for the main bot's conversation further down.
  const T0 = clock - 400 * DAY;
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
  // The lists as they were reported (2026-12-11). Under the bot the rows read 16m, 2h, 7h, 17m,
  // 10h: the tasks stood in the order they were made, and two made earlier had run again. In
  // Active they read 1d, 3d, 7h for the same reason. Each list has more than five tasks.
  const listed = (): SessionInfo[] => [
    info('adaChat', ago(90 * DAY), ago(90 * DAY), { status: 'idle', isChat: true }),
    info('g519', ago(30 * MINUTE), ago(16.5 * MINUTE)),
    info('g518', ago(3 * HOUR), ago(2.2 * HOUR)),
    info('g517', ago(8 * HOUR), ago(7.4 * HOUR)),
    info('g516', ago(9 * HOUR), ago(17.5 * MINUTE)),
    info('g515', ago(11 * HOUR), ago(10.3 * HOUR)),
    info('g514', ago(30 * HOUR), ago(26 * HOUR)),
    info('g513', ago(80 * HOUR), ago(75 * HOUR)),
    info('aDay', ago(27 * HOUR), ago(26 * HOUR)),
    info('aThreeDays', ago(4 * DAY), ago(3.1 * DAY)),
    info('aSevenHours', ago(9 * DAY), ago(7.4 * HOUR)),
    info('aTwoDays', ago(10 * DAY), ago(2.1 * DAY)),
    info('aFiveDays', ago(11 * DAY), ago(5.1 * DAY)),
    info('aSixDays', ago(12 * DAY), ago(6.1 * DAY)),
  ];
  // The ages the rows would show, read down a list: from the same time the list is ordered by.
  const ages = (ids: readonly string[]) => ids.map((id) => formatAge(taskActivityAt(session(id)!), clock));
  Object.defineProperty(globalThis, 'window', { value: { electron: { bots: botBridge } }, configurable: true });
  await useBotStore.getState().load();
  delete (globalThis as { window?: unknown }).window;
  assert.equal(useBotStore.getState().loaded, true);
  send({ type: 'session.list', payload: { sessions: listed() } });

  assert.equal(session('g516')?.updatedAt, ago(17.5 * MINUTE), 'a listed session has the last change of its row');
  assert.equal(session('g516')?.createdAt, ago(9 * HOUR), 'and when it was made, which is another time');
  assert.deepEqual(underAda(), { shown: ['g519', 'g516', 'g518', 'g517', 'g515'], hidden: ['g514', 'g513'] },
    'under the bot: the five that changed last; the two that ran again stand together on top, wherever their age of creation would put them');
  assert.deepEqual(ages(underAda().shown), ['16m', '17m', '2h', '7h', '10h'], 'the ages the rows show, read down the list');
  assert.deepEqual(ages(underAda().hidden), ['1d', '3d'], 'and on behind Show more');
  assert.deepEqual(active(), { shown: ['aSevenHours', 'aDay', 'aTwoDays', 'aThreeDays', 'aFiveDays'], hidden: ['aSixDays'] }, 'Active: the same');
  assert.deepEqual(ages(active().shown), ['7h', '1d', '2d', '3d', '5d']);

  // --- an old task runs again ------------------------------------------------------
  // The one behind Show more starts a turn: it comes out to the top, and the fifth goes behind it.
  // The list is put in order first and cut to five after.
  const tick = () => new Promise((resolve) => setTimeout(resolve, 3));
  send({ type: 'session.status', payload: { sessionId: 'g513', status: 'running' } });
  send({ type: 'session.status', payload: { sessionId: 'aSixDays', status: 'running' } });
  assert.ok((session('g513')?.updatedAt ?? 0) >= clock, 'a status moves the last change to now');
  assert.equal(session('g513')?.createdAt, ago(80 * HOUR), 'and leaves when the task was made');
  assert.deepEqual(underAda(), { shown: ['g513', 'g519', 'g516', 'g518', 'g517'], hidden: ['g515', 'g514'] }, 'under the bot: the task that ran again leads');
  assert.deepEqual(active(), { shown: ['aSixDays', 'aSevenHours', 'aDay', 'aTwoDays', 'aThreeDays'], hidden: ['aFiveDays'] }, 'Active too');
  assert.equal(ages(underAda().shown)[0], 'now');
  // Each further change moves that task up: the last one to change is first.
  await tick();
  send({ type: 'session.status', payload: { sessionId: 'g517', status: 'completed' } });
  await tick();
  send({ type: 'session.status', payload: { sessionId: 'g518', status: 'running', title: 'Task g518, renamed' } });
  assert.deepEqual(underAda().shown, ['g518', 'g517', 'g513', 'g519', 'g516']);
  // (g517's turn ended with a result to look at, so it stays listed; what waits behind Show more is the same two.)
  assert.deepEqual(underAda().hidden, ['g515', 'g514']);

  // --- a session the window first hears of through a status -----------------------
  // The main process puts the row's created_at on every status it sends a window (session-windows).
  await tick();
  const startedAt = Date.now();
  send({ type: 'session.status', payload: { sessionId: 'aNew', status: 'running', title: 'Task aNew', cwd: '/projects/coworker', projectCwd: '/projects/coworker', background: true, createdAt: startedAt } });
  send({ type: 'session.status', payload: { sessionId: 'gNew', status: 'running', title: 'Task gNew', cwd: '/projects/coworker', projectCwd: '/projects/coworker', background: true, createdAt: startedAt } });
  assert.equal(session('aNew')?.createdAt, startedAt, 'a session announced by a status is made when the main process says');
  assert.ok((session('aNew')?.updatedAt ?? 0) >= startedAt, 'and last changed now');
  assert.deepEqual(active(), { shown: ['aNew', 'aSixDays', 'aSevenHours', 'aDay', 'aTwoDays'], hidden: ['aThreeDays', 'aFiveDays'] }, 'Active: the task started just now leads');
  assert.deepEqual(underAda().shown, ['gNew', 'g518', 'g517', 'g513', 'g519'], 'under the bot too');
  // Work goes on in an older task: it passes the new one.
  await tick();
  send({ type: 'session.status', payload: { sessionId: 'aDay', status: 'completed' } });
  send({ type: 'session.status', payload: { sessionId: 'aDay', status: 'running' } });
  assert.deepEqual(active().shown, ['aDay', 'aNew', 'aSixDays', 'aSevenHours', 'aTwoDays']);

  // --- the list read again ---------------------------------------------------------
  // The main process sends the list again on many changes. It wrote each row's updated_at just
  // before it sent the status the window heard, so the list's times are a moment earlier than
  // the window's: the order stays, and no time goes back.
  const heard = (id: string) => session(id)!.updatedAt;
  const orderBefore = { active: active(), ada: underAda() };
  const timesBefore = Object.fromEntries(Object.keys(useAppStore.getState().sessions).map((id) => [id, heard(id)]));
  const fromRows = (): SessionInfo[] => [
    ...listed().map((entry) => ({ ...entry, updatedAt: Math.max(entry.updatedAt, (timesBefore[entry.id] ?? 0) - 2) })),
    info('aNew', startedAt, timesBefore.aNew - 2),
    info('gNew', startedAt, timesBefore.gNew - 2),
  ];
  send({ type: 'session.list', payload: { sessions: fromRows() } });
  assert.deepEqual({ active: active(), ada: underAda() }, orderBefore, 'the list read again leaves the order as it was');
  for (const [id, before] of Object.entries(timesBefore)) assert.equal(heard(id), before, `${id}: its last change did not go back`);
  // A list drawn up before a change the window already heard of (it lags the statuses, as the
  // list of another device's tasks does) must not put a task back where it stood.
  send({ type: 'session.list', payload: { sessions: [...listed(), info('aNew', startedAt, startedAt), info('gNew', startedAt, startedAt)] } });
  assert.deepEqual({ active: active(), ada: underAda() }, orderBefore, 'a lagging list does not undo what the statuses said');
  assert.equal(heard('g513'), timesBefore.g513);
  // A window opened afresh has only the list: it shows the same order from the rows' own times.
  useAppStore.setState({ sessions: {} });
  send({ type: 'session.list', payload: { sessions: fromRows() } });
  assert.deepEqual({ active: active(), ada: underAda() }, orderBefore, 'a window opened afresh comes to the same order');
  assert.equal(heard('g513'), timesBefore.g513 - 2, 'from the time the row holds');

  // --- tasks on another device, mixed in ------------------------------------------------
  // They come in the same list with that device's times, and stand among this device's tasks by them.
  const mini = { id: 'mini', name: 'Remote host', online: true };
  const remote = (id: string, createdAt: number, updatedAt: number): SessionInfo =>
    info(id, createdAt, updatedAt, { cwd: '/remote/mini/p', projectCwd: '/remote/mini/p', device: mini });
  const mixed = (): SessionInfo[] => [...fromRows(), remote('rQuiet', ago(2 * HOUR), ago(90 * MINUTE)), remote('rOld', ago(20 * DAY), ago(19 * DAY)), remote('gMini', ago(5 * DAY), ago(4 * DAY))];
  send({ type: 'session.list', payload: { sessions: mixed() } });
  const everything = () => listUnownedActiveFamilies({ ...ownership(), mainBotSessionId: null, ready: true }).map((family) => family.root.id);
  assert.deepEqual(everything(), ['aDay', 'aNew', 'aSixDays', 'rQuiet', 'aSevenHours', 'aTwoDays', 'aThreeDays', 'aFiveDays', 'rOld'],
    'a task on the other device stands where its last change puts it, between this device\'s');
  assert.equal(listBotFamilies(ownership())[0].work.at(-1)?.session.id, 'gMini', 'and one the bot does there, under the bot');
  // The old one runs again over there: its status reaches this window, and it leads.
  await tick();
  send({ type: 'session.status', payload: { sessionId: 'rOld', status: 'running', device: mini } });
  send({ type: 'session.status', payload: { sessionId: 'gMini', status: 'running', device: mini } });
  assert.equal(everything()[0], 'rOld');
  assert.equal(underAda().shown[0], 'gMini');
  const rOldHeard = heard('rOld');
  // That device's list still has the time from before the run (it lags), or its clock is behind:
  // the task stays where the status put it.
  send({ type: 'session.list', payload: { sessions: mixed() } });
  assert.equal(heard('rOld'), rOldHeard, 'the other device\'s older time does not take the task back');
  assert.equal(everything()[0], 'rOld');
  assert.equal(underAda().shown[0], 'gMini');
  // Once its list has the run, with a later time than this window noted, that time is taken.
  const later = rOldHeard + 5 * MINUTE;
  send({ type: 'session.list', payload: { sessions: mixed().map((entry) => (entry.id === 'rOld' ? { ...entry, updatedAt: later } : entry)) } });
  assert.equal(heard('rOld'), later, 'a later time from the list is taken');

  // --- data without a usable time ----------------------------------------------------
  // A list entry whose last change is missing, zero or unreadable (an older build, another device)
  // keeps the time the window has for that session.
  const untimed = (entry: SessionInfo, updatedAt: unknown): SessionInfo => ({ ...entry, updatedAt: updatedAt as number });
  const beforeUntimed = { aDay: heard('aDay'), aNew: heard('aNew'), aSixDays: heard('aSixDays'), aSevenHours: heard('aSevenHours') };
  send({
    type: 'session.list',
    payload: {
      sessions: mixed().map((entry) =>
        entry.id === 'aDay' ? untimed(entry, undefined) : entry.id === 'aNew' ? untimed(entry, 0) : entry.id === 'aSixDays' ? untimed(entry, Number.NaN) : entry.id === 'aSevenHours' ? untimed(entry, null) : entry),
    },
  });
  assert.deepEqual({ aDay: heard('aDay'), aNew: heard('aNew'), aSixDays: heard('aSixDays'), aSevenHours: heard('aSevenHours') }, beforeUntimed,
    'a missing, zero or unreadable last change in the list does not wipe the one the window has');
  assert.deepEqual(everything().slice(0, 5), ['rOld', 'aDay', 'aNew', 'aSixDays', 'rQuiet']);
  // A session the window never heard of, listed without a last change: it goes by when it was
  // made. One with neither time stands last. Both are listed, neither is lost.
  send({
    type: 'session.list',
    payload: { sessions: [...mixed(), untimed(info('onlyMade', ago(100 * MINUTE), 0), undefined), untimed({ ...info('noTimes', 0, 0), createdAt: undefined as unknown as number }, undefined)] },
  });
  assert.equal(taskActivityAt(session('onlyMade')!), ago(100 * MINUTE));
  assert.equal(taskActivityAt(session('noTimes')!), 0);
  const withPatchy = everything();
  assert.ok(withPatchy.indexOf('rQuiet') < withPatchy.indexOf('onlyMade') && withPatchy.indexOf('onlyMade') < withPatchy.indexOf('aSevenHours'),
    'made 100 minutes ago and never changed: after the task that changed 90 minutes ago, before the one from 7 hours ago');
  assert.equal(withPatchy.at(-1), 'noTimes', 'no time at all: last');
  // Its first status gives it a last change, and it takes its place by that like any other.
  await tick();
  send({ type: 'session.status', payload: { sessionId: 'noTimes', status: 'running' } });
  // (rOld's time, from the other device, is five minutes ahead of this device's clock, so it stays first for now.)
  assert.deepEqual(everything().slice(0, 2), ['rOld', 'noTimes']);

  // --- when a task was made is kept through the same paths ---------------------------
  // It no longer decides the order, but settles it between tasks that changed together, and
  // other lists sort by it: a status and a list read again leave it, the main process's word
  // replaces a time the window had to assume, and an entry without one does not wipe it.
  assert.equal(session('g516')?.createdAt, ago(9 * HOUR));
  send({ type: 'session.status', payload: { sessionId: 'heardLate', status: 'running', title: 'Heard of late', cwd: '/projects/coworker', projectCwd: '/projects/coworker', background: true } });
  assert.ok((session('heardLate')?.createdAt ?? 0) >= startedAt, 'first heard of through a status without a time: made now, for now');
  send({ type: 'session.status', payload: { sessionId: 'heardLate', status: 'running', createdAt: ago(2 * DAY) } });
  assert.equal(session('heardLate')?.createdAt, ago(2 * DAY), 'the main process names when it was made');
  send({ type: 'session.list', payload: { sessions: [...mixed(), { ...info('heardLate', 0, ago(1 * MINUTE)), createdAt: undefined as unknown as number }, info('g516', 0, ago(17.5 * MINUTE))] } });
  assert.equal(session('heardLate')?.createdAt, ago(2 * DAY), 'an entry without it does not wipe it');
  assert.equal(session('g516')?.createdAt, ago(9 * HOUR), 'nor does a zero');
  // Two tasks that changed in the same millisecond: the one made later first, whichever came first in the list.
  const together = ago(3 * MINUTE);
  // (Their ids would put them the other way round: tieA was made first, tieZ later.)
  const pair = [info('tieA', ago(5 * DAY), together), info('tieZ', ago(1 * DAY), together)];
  send({ type: 'session.list', payload: { sessions: [...mixed(), ...pair] } });
  const tieOrder = () => everything().filter((id) => id.startsWith('tie'));
  assert.deepEqual(tieOrder(), ['tieZ', 'tieA']);
  send({ type: 'session.list', payload: { sessions: [...pair.reverse(), ...mixed()] } });
  assert.deepEqual(tieOrder(), ['tieZ', 'tieA'], 'the same from the other way round');

  // --- the main bot's row says where its own conversation stands ----------------
  // Its state is read as any task's is, from what the events leave in the store: while it asks
  // you something the turn is still open (status running), and the row must say it waits on you.
  send({ type: 'session.status', payload: { sessionId: 'aegisChat', status: 'idle', title: 'Aegis', cwd: '/projects/coworker', projectCwd: '/projects/coworker', background: true, createdAt: T0 } });
  const mainBot = () => mainBotActivity(session('aegisChat'), sources);
  const mainRow = (unread = false) => renderToStaticMarkup(createElement(MainBotRow, { ...mainBot(), unread }));
  // Its row stands above the Bots section and stays when that folds, so the folded heading has no face of it.
  assert.deepEqual(mainBot(), { running: 0, waiting: 0 });
  assert.match(mainRow(), /aria-label="Aegis, Manager"/);
  assert.doesNotMatch(mainRow(), /data-main-bot-status/);
  assert.match(mainRow(), /data-bot-role="true">Manager</);
  assert.doesNotMatch(mainRow(), /bot-head-working|data-bot-face-waiting|Needs you/);
  assert.equal(mainBotRowLabel(mainBotActivity(null, sources)), 'Aegis, Manager', 'before its conversation is made');
  // A turn starts: the head tilts, and Manager stays.
  send({ type: 'session.status', payload: { sessionId: 'aegisChat', status: 'running' } });
  assert.deepEqual(mainBot(), { running: 1, waiting: 0 });
  assert.match(mainRow(), /aria-label="Aegis, Manager, working"/);
  assert.match(mainRow(), /data-bot-working=""/);
  assert.match(mainRow(), /data-main-bot-status="working"/);
  assert.match(mainRow(true), /animate-spin/, 'working takes priority over a previous unread reply');
  assert.doesNotMatch(mainRow(true), /unread/i);
  assert.match(mainRow(), /bot-head-working/);
  assert.match(mainRow(), /data-bot-role="true">Manager</);
  assert.doesNotMatch(mainRow(), /Needs you|data-bot-face-waiting|>Working</);
  // It asks you something mid-turn: still running, but it waits on you. Needs you and the amber dot, no tilt.
  send({ type: 'permission.request', payload: { sessionId: 'aegisChat', toolUseId: 'q1', toolName: 'AskUserQuestion', input: { questions: [{ question: 'Which branch?' }] } } });
  assert.equal(session('aegisChat')?.status, 'running', 'the turn is still open');
  assert.deepEqual(mainBot(), { running: 0, waiting: 1 });
  assert.match(mainRow(), /aria-label="Aegis, Manager, needs you"/);
  assert.match(mainRow(), /data-bot-waiting=""/);
  assert.doesNotMatch(mainRow(true), /data-main-bot-status|unread/i, 'Needs you owns the row');
  assert.match(mainRow(), /data-task-needs-you="true">Needs you</);
  assert.match(mainRow(), /data-bot-face-waiting/);
  assert.doesNotMatch(mainRow(), /data-bot-role|bot-head-working|data-bot-face-working|data-bot-working/, 'Manager gives way, and the head keeps still');
  assert.equal((mainRow().match(/Needs you/g) ?? []).length, 1);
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

  send({ type: 'session.status', payload: { sessionId: 'aegisChat', status: 'running' } });
  send({ type: 'session.status', payload: { sessionId: 'aegisChat', status: 'completed' } });
  assert.match(mainRow(true), /aria-label="Aegis, Manager, unread reply"/);
  assert.match(mainRow(true), /data-main-bot-status="unread"/);
  assert.match(mainRow(true), /bg-\[var\(--accent\)\]/);
  assert.doesNotMatch(mainRow(true), /animate-spin|bot-head-working/);
  assert.doesNotMatch(mainRow(), /data-main-bot-status/, 'read replies leave no mark even with a runtime completion notice');

  console.log('sidebar task order from events: ok');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
