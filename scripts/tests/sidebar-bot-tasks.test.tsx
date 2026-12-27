// The tasks under a bot in the sidebar's Bots: the one that changed last
// first, by the time each row shows as its age; the first five show, and a
// bot with more has a Show more under them that brings out the rest, for
// that bot alone. A task that arrives, or an old one that runs again, goes
// on top. Which tasks are a bot's and the fold of a bot are as
// they were. A bot's row is two lines and reports all its tasks, the ones
// behind Show more too: its head tilts while any runs (no Working text), and
// one Needs you, without a number, takes the place of its role while any
// waits on you. Its tasks are one line each: a waiting one says so by its
// icon and keeps its age, and Show more only opens the list. Folded, the
// Bots heading lines up the faces of the bots with something going. The list
// has no scroller of its own: it moves with the rest of the sidebar. The
// order and the five are the sidebar's own (sidebar-view), the same for
// Active.
import assert from 'node:assert/strict';
import Module from 'node:module';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SessionView } from '../../src/ui/types';
import type { SidebarSessionState } from '../../src/ui/utils/sidebar-view';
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

  const { botTiltDelay } = await import('../../src/ui/components/bots/BotAvatar');
  const { BotRow, BotTaskList, BusyBotFaces, SidebarBots, SidebarMainBot, listBotFamilies, botActivity, botRowLabel, busyBotFaces, foldedBotsLabel, mainBotRowLabel } = await import('../../src/ui/components/sidebar/SidebarBots');
  const { SIDEBAR_TASKS_SHOWN, compareTasksLatestFirst, shownSidebarTasks: shownBotTasks } = await import('../../src/ui/utils/sidebar-view');
  const { useBotStore } = await import('../../src/ui/store/useBotStore');

  assert.equal(SIDEBAR_TASKS_SHOWN, 5, 'five tasks show before Show more');

  // A task that last changed at `changedAt`. The later it changed, the earlier it was made:
  // every order below would come out reversed if it went by when a task was made.
  const session = (id: string, changedAt: number, extra: Partial<SessionView> = {}): SessionView =>
    ({ id, title: id, status: 'running', permissionRequests: [], messages: [], hydrated: true, updatedAt: changedAt, createdAt: 1_000_000 - changedAt, ...extra }) as SessionView;
  const stateOf = (task: SessionView): SidebarSessionState | null =>
    task.permissionRequests.length ? 'needs-input' : task.status === 'running' ? 'running' : task.status === 'completed' ? 'completed' : 'review';
  const ids = (tasks: readonly { session: SessionView }[]) => tasks.map((task) => task.session.id);

  // --- the order: the task that changed last first -----------------------------
  const byLatest = (tasks: SessionView[]) => [...tasks].sort(compareTasksLatestFirst).map((task) => task.id);
  assert.deepEqual(byLatest([session('old', 10), session('new', 30), session('mid', 20)]), ['new', 'mid', 'old']);
  // A task made long ago that ran again leads; one made just now that has been quiet since does not.
  assert.deepEqual(byLatest([session('justMade', 30, { createdAt: 98 }), session('ranAgain', 99, { createdAt: 1 })]), ['ranAgain', 'justMade']);
  // One with no last change goes by when it was made.
  assert.deepEqual(byLatest([session('unchanged', 0, { updatedAt: undefined as unknown as number, createdAt: 25 }), session('new', 30), session('mid', 20)]), ['new', 'unchanged', 'mid']);
  // Changed at the same moment: the one made later first, then by id, whichever way they come in.
  const tied = [session('b', 20, { createdAt: 5 }), session('a', 20, { createdAt: 5 }), session('c', 20, { createdAt: 7 }), session('top', 30)];
  assert.deepEqual(byLatest(tied), ['top', 'c', 'a', 'b']);
  assert.deepEqual(byLatest([...tied].reverse()), ['top', 'c', 'a', 'b'], 'the same order from the other way round');

  // --- whose task is whose, as before ----------------------------------------
  const bots = [{ id: 'ada', sessionId: 'adaChat' }, { id: 'bob', sessionId: 'bobChat' }, { id: 'gone', sessionId: 'noSuchSession' }];
  const sessions: Record<string, SessionView> = {
    adaChat: session('adaChat', 1, { status: 'idle' }),
    bobChat: session('bobChat', 2, { status: 'idle' }),
    started: session('started', 40),
    given: session('given', 50),
    oldGiven: session('oldGiven', 30),
    askedOfBob: session('askedOfBob', 60),
    done: session('done', 70, { status: 'completed' }),
    doneWork: session('doneWork', 80, { status: 'completed' }),
    archived: session('archived', 90),
    draft: session('draft', 91, { isDraft: true }),
    hidden: session('hidden', 92, { hiddenFromThreads: true }),
    plain: session('plain', 93),
    givenToGone: session('givenToGone', 94),
  };
  const ownership = {
    bots,
    botTasks: [
      { botId: 'ada', sessionId: 'given' }, { botId: 'ada', sessionId: 'oldGiven' }, { botId: 'ada', sessionId: 'done' },
      { botId: 'ada', sessionId: 'archived' }, { botId: 'ada', sessionId: 'draft' }, { botId: 'ada', sessionId: 'hidden' },
      { botId: 'bob', sessionId: 'askedOfBob' }, { botId: 'gone', sessionId: 'givenToGone' },
    ],
    // Ada started two work sessions, and asked Bob for something from her conversation.
    parents: new Map([['started', 'adaChat'], ['doneWork', 'adaChat'], ['askedOfBob', 'adaChat']]),
    archived: (id: string) => id === 'archived',
    stateOf,
  };
  const families = listBotFamilies({ ...ownership, sessions });
  assert.deepEqual(families.map((family) => family.bot.id), ['ada', 'bob'], 'a bot without a conversation has no row');
  assert.deepEqual(
    ids(families[0].work),
    ['given', 'started', 'oldGiven'],
    'the tasks Ada was given and the work she started, the one that changed last first; done, archived, draft and hidden ones are not listed',
  );
  assert.deepEqual(ids(families[1].work), ['askedOfBob'], 'what Ada asked of Bob is under Bob, who does it');
  assert.deepEqual(families[0].work.map((task) => task.state), ['running', 'running', 'running'], 'each task comes with where it stands');
  assert.equal(families[0].state, 'review', 'and the bot with where its own conversation stands');

  // --- five show; the rest wait behind Show more ------------------------------
  const numbered = (count: number) => Array.from({ length: count }, (_, index) => index + 1);
  assert.deepEqual(shownBotTasks(numbered(3), false), { shown: [1, 2, 3], hidden: [] });
  assert.deepEqual(shownBotTasks(numbered(5), false), { shown: [1, 2, 3, 4, 5], hidden: [] }, 'five tasks all show');
  assert.deepEqual(shownBotTasks(numbered(6), false), { shown: [1, 2, 3, 4, 5], hidden: [6] }, 'the sixth is held back');
  assert.deepEqual(shownBotTasks(numbered(8), true), { shown: numbered(8), hidden: [] }, 'after Show more, all of them');
  assert.deepEqual(shownBotTasks([], false), { shown: [], hidden: [] });

  // --- a task that arrives, or runs again, goes on top --------------------------
  const busy: Record<string, SessionView> = { adaChat: sessions.adaChat, bobChat: sessions.bobChat };
  const busyTasks: { botId: string; sessionId: string }[] = [];
  for (const [index, id] of ['t1', 't2', 't3', 't4', 't5'].entries()) {
    busy[id] = session(id, 100 + index);
    busyTasks.push({ botId: 'ada', sessionId: id });
  }
  const adaWork = (all: Record<string, SessionView>, tasks: typeof busyTasks) =>
    listBotFamilies({ ...ownership, botTasks: tasks, parents: new Map(), sessions: all }).find((family) => family.bot.id === 'ada')!.work;
  let view = shownBotTasks(adaWork(busy, busyTasks), false);
  assert.deepEqual(ids(view.shown), ['t5', 't4', 't3', 't2', 't1']);
  assert.deepEqual(ids(view.hidden), [], 'five tasks: nothing behind Show more');
  // A sixth task is given to Ada: it leads, and the one that changed longest ago goes behind Show more.
  const withSixth = { ...busy, t6: session('t6', 200) };
  const sixthTasks = [{ botId: 'ada', sessionId: 't6' }, ...busyTasks];
  view = shownBotTasks(adaWork(withSixth, sixthTasks), false);
  assert.deepEqual(ids(view.shown), ['t6', 't5', 't4', 't3', 't2'], 'the new task is on top');
  assert.deepEqual(ids(view.hidden), ['t1'], 'the one that changed longest ago is held back');
  // That one runs again: it comes out from behind Show more to the top, and the fifth goes behind it.
  // The list is put in order first and cut to five after.
  view = shownBotTasks(adaWork({ ...withSixth, t1: session('t1', 300, { createdAt: busy.t1.createdAt }) }, sixthTasks), false);
  assert.deepEqual(ids(view.shown), ['t1', 't6', 't5', 't4', 't3'], 'an old task that runs again moves up');
  assert.deepEqual(ids(view.hidden), ['t2']);
  // It goes on top wherever it stands in the lists it comes from.
  view = shownBotTasks(adaWork({ t6: withSixth.t6, ...busy }, [...busyTasks, { botId: 'ada', sessionId: 't6' }]), false);
  assert.deepEqual(ids(view.shown), ['t6', 't5', 't4', 't3', 't2']);
  // Work Ada starts herself joins the same list, by when it last changed.
  const withWork = { ...withSixth, w1: session('w1', 150) };
  const workView = shownBotTasks(
    listBotFamilies({ ...ownership, botTasks: sixthTasks, parents: new Map([['w1', 'adaChat']]), sessions: withWork })[0].work,
    false,
  );
  assert.deepEqual(ids(workView.shown), ['t6', 'w1', 't5', 't4', 't3']);
  assert.deepEqual(ids(workView.hidden), ['t2', 't1']);
  // A task that is done leaves, and the next one behind Show more moves up.
  const oneDone = { ...withSixth, t4: session('t4', 103, { status: 'completed' }) };
  view = shownBotTasks(adaWork(oneDone, sixthTasks), false);
  assert.deepEqual(ids(view.shown), ['t6', 't5', 't3', 't2', 't1']);
  assert.deepEqual(ids(view.hidden), [], 'back to five: nothing is held back');

  // --- Show more is each bot's own, and not saved ------------------------------
  const store = useBotStore;
  assert.deepEqual(store.getState().allTasksShownBotIds, [], 'every bot starts with its newest five');
  store.getState().toggleBotAllTasksShown('ada');
  assert.deepEqual(store.getState().allTasksShownBotIds, ['ada'], 'Show more on Ada');
  store.getState().toggleBotAllTasksShown('bob');
  assert.deepEqual(store.getState().allTasksShownBotIds, ['ada', 'bob']);
  store.getState().toggleBotAllTasksShown('ada');
  assert.deepEqual(store.getState().allTasksShownBotIds, ['bob'], 'Show less on Ada leaves Bob as it is');
  // Folding a bot and opening it again leaves what its list shows.
  store.getState().toggleBotCollapsed('bob');
  store.getState().toggleBotCollapsed('bob');
  assert.deepEqual(store.getState().allTasksShownBotIds, ['bob']);
  assert.deepEqual(store.getState().collapsedBotIds, [], 'and Show more folds no bot');
  const saved = JSON.parse(memory.get('aegis-bots') ?? '{}') as { state?: Record<string, unknown> };
  assert.deepEqual(Object.keys(saved.state ?? {}).sort(), ['collapsedBotIds', 'sidebarSectionCollapsed'], 'only the folds are saved');
  await store.persist.rehydrate();
  assert.deepEqual(store.getState().allTasksShownBotIds, ['bob'], 'reading the saved folds leaves it alone');
  // A bot that is removed is forgotten.
  store.getState().toggleBotAllTasksShown('removed');
  Object.defineProperty(globalThis, 'window', {
    value: { electron: { bots: { list: async () => [{ id: 'bob', sessionId: 'bobChat', name: 'Bob' }], tasks: async () => [], notes: async () => [] } } },
    configurable: true,
  });
  await store.getState().refresh();
  assert.deepEqual(store.getState().allTasksShownBotIds, ['bob']);
  delete (globalThis as { window?: unknown }).window;

  // --- what is drawn -----------------------------------------------------------
  const sources: TaskStateSources = {
    organization: { sessions: {} },
    prsBySession: {},
    worktrees: { settledWorktrees: new Set<string>(), settledCheckedAt: 0 },
    workflowSessions: new Set(),
    workflowWaiting: new Set(),
  };
  const entries = (count: number, extra: (index: number) => Partial<SessionView> = () => ({})) =>
    Array.from({ length: count }, (_, index) => {
      const task = session(`task${count - index}`, 1000 - index, { title: `Task ${count - index}`, ...extra(index) });
      return { session: task, state: stateOf(task) };
    });
  const draw = (work: ReturnType<typeof entries>, allShown: boolean) =>
    renderToStaticMarkup(createElement(BotTaskList, { botId: 'ada', listId: 'sidebar-bot-tasks-ada', work, allShown, onToggleAllShown: () => {}, sources }));
  const rowIds = (html: string) => [...html.matchAll(/data-session-id="([^"]+)"/g)].map((match) => match[1]);
  const elbows = (html: string) => (html.match(/rounded-bl-\[6px\]/g) ?? []).length;

  // Up to five: every task, and no Show more.
  const numberedRows = draw(entries(3, index => [
    { number: 74, title: 'Renamed' },
    { number: 74, device: { id: 'remote', name: 'Remote', online: true } },
    {},
  ][index]), false);
  assert.match(numberedRows, /Renamed<\/span>.*?data-sidebar-task-number[^>]*>#74</);
  assert.equal((numberedRows.match(/data-sidebar-task-number/g) ?? []).length, 1);
  const five = draw(entries(5), false);
  assert.match(five, /^<div id="sidebar-bot-tasks-ada" data-bot-tasks="ada"[^>]*>/);
  // One line each, 28px: the title line alone, with no second line under it.
  assert.equal((five.match(/data-task-row="compact"/g) ?? []).length, 5);
  assert.equal((five.match(/ h-7 /g) ?? []).length, 5, 'each row is 28px');
  assert.doesNotMatch(five, /data-active-task-preview/, 'the preview is not drawn under a bot');
  assert.equal((five.match(/aria-label="Running"/g) ?? []).length, 5, 'a running task keeps its spinner');
  assert.equal((five.match(/animate-spin/g) ?? []).length, 5);
  assert.deepEqual(rowIds(five), ['task5', 'task4', 'task3', 'task2', 'task1']);
  assert.doesNotMatch(five, /data-bot-tasks-more|Show more|Show less/, 'five tasks: no Show more');
  assert.equal(elbows(five), 1, 'the tree line ends at the last task');
  assert.doesNotMatch(draw(entries(1), false), /data-bot-tasks-more/);

  // More than five: the five that changed last, then Show more.
  const seven = draw(entries(7), false);
  assert.deepEqual(rowIds(seven), ['task7', 'task6', 'task5', 'task4', 'task3'], 'the five that changed last, the last of them on top');
  assert.match(seven, /<button type="button" data-bot-tasks-more="ada" aria-expanded="false"[^>]*><span[^>]*>Show more<\/span><\/button><\/div>$/, 'Show more closes the list');
  assert.equal(elbows(seven), 1, 'the tree line ends at the last task shown');
  assert.ok(seven.indexOf('data-session-id="task3"') < seven.lastIndexOf('rounded-bl-[6px]'), 'which is the fifth');
  assert.ok(seven.lastIndexOf('rounded-bl-[6px]') < seven.indexOf('data-bot-tasks-more'), 'Show more stands under it');
  assert.doesNotMatch(seven, /Task 2|Task 1(?!\d)/, 'the older two are not drawn');
  assert.doesNotMatch(seven, /data-show-more-needs-you/, 'nothing held back waits on you');

  // The list as it was reported (2026-12-11): a bot's rows read 16m, 2h, 7h, 17m, 10h, because two
  // tasks made earlier had run again. With the same data the rows now read in the order of their ages.
  // Half a minute over each age: the rows count from the minute clock, read a little before this.
  const clock = Date.now();
  const MINUTE = 60_000;
  const reported: Record<string, SessionView> = {
    adaChat: sessions.adaChat,
    bobChat: sessions.bobChat,
    // Listed here as the old order had them: by when each was made, the newest first.
    n519: session('n519', clock - 16.5 * MINUTE, { title: '#519', createdAt: clock - 30 * MINUTE }),
    n518: session('n518', clock - 2.2 * 60 * MINUTE, { title: '#518', status: 'idle', createdAt: clock - 3 * 60 * MINUTE }),
    n517: session('n517', clock - 7.4 * 60 * MINUTE, { title: '#517', status: 'idle', createdAt: clock - 8 * 60 * MINUTE }),
    n516: session('n516', clock - 17.5 * MINUTE, { title: '#516', createdAt: clock - 9 * 60 * MINUTE }),
    n515: session('n515', clock - 10.3 * 60 * MINUTE, { title: '#515', status: 'idle', createdAt: clock - 11 * 60 * MINUTE }),
    n514: session('n514', clock - 26 * 60 * MINUTE, { title: '#514', status: 'idle', createdAt: clock - 30 * 60 * MINUTE }),
    n513: session('n513', clock - 75 * 60 * MINUTE, { title: '#513', status: 'idle', createdAt: clock - 80 * 60 * MINUTE }),
  };
  const reportedTasks = ['n519', 'n518', 'n517', 'n516', 'n515', 'n514', 'n513'].map((sessionId) => ({ botId: 'ada', sessionId }));
  const ages = (html: string) => [...html.matchAll(/data-task-age[^>]*>([^<]*)</g)].map((match) => match[1]);
  const reportedWork = adaWork(reported, reportedTasks);
  const reportedHtml = draw(reportedWork, false);
  assert.deepEqual(rowIds(reportedHtml), ['n519', 'n516', 'n518', 'n517', 'n515'], '#519 and #516 stand together on top');
  assert.deepEqual(ages(reportedHtml), ['16m', '17m', '2h', '7h', '10h'], 'the ages the rows show, read down the list');
  assert.match(reportedHtml, /data-bot-tasks-more="ada"/, 'the other two wait behind Show more');
  assert.deepEqual(ages(draw(reportedWork, true)), ['16m', '17m', '2h', '7h', '10h', '1d', '3d'], 'and after Show more the whole list is in order');
  // The oldest of them runs again: it joins the two on top, and the 10h one goes behind Show more.
  const resumed = adaWork({ ...reported, n513: { ...reported.n513, status: 'running', updatedAt: clock - 2.5 * MINUTE } }, reportedTasks);
  assert.deepEqual(rowIds(draw(resumed, false)), ['n513', 'n519', 'n516', 'n518', 'n517']);
  assert.deepEqual(ages(draw(resumed, false)), ['2m', '16m', '17m', '2h', '7h']);

  // After Show more: all of them under the same bot, and Show less.
  const sevenOpen = draw(entries(7), true);
  assert.deepEqual(rowIds(sevenOpen), ['task7', 'task6', 'task5', 'task4', 'task3', 'task2', 'task1']);
  assert.match(sevenOpen, /data-bot-tasks-more="ada" aria-expanded="true"[^>]*><span[^>]*>Show less<\/span><\/button><\/div>$/);
  assert.equal(elbows(sevenOpen), 1);
  // A bot whose list fell back to five has nothing to show or put away, whatever was clicked before.
  assert.doesNotMatch(draw(entries(5), true), /data-bot-tasks-more/);

  // A task that waits on you says so by its icon alone and keeps its age: no Needs you on a task's row.
  const waiting = (index: number): Partial<SessionView> =>
    index === 1 || index === 6 ? ({ permissionRequests: [{ toolUseId: `p${index}`, toolName: 'Bash', input: { command: 'npm test' } }] } as Partial<SessionView>) : {};
  const sevenWaiting = draw(entries(7, waiting), false);
  assert.doesNotMatch(sevenWaiting, /Needs you|data-task-needs-you/, 'no Needs you on a task under a bot');
  assert.equal((sevenWaiting.match(/data-task-state="needs-input"/g) ?? []).length, 1);
  assert.equal((sevenWaiting.match(/aria-label="Change status: Needs input"/g) ?? []).length, 0, 'a task asking for an approval keeps the state it reports');
  assert.equal((sevenWaiting.match(/aria-label="Needs input"/g) ?? []).length, 1, 'its icon is named for screen readers');
  assert.match(sevenWaiting, /<svg[^>]*aria-label="Needs input"[^>]*><circle[^>]*fill="var\(--warning\)"/, 'the amber exclamation mark');
  assert.equal((sevenWaiting.match(/data-task-age/g) ?? []).length, 5, 'every row shows its age, the waiting one too');
  assert.equal((sevenWaiting.match(/data-task-state="running"/g) ?? []).length, 4);
  assert.equal((sevenWaiting.match(/aria-label="Running"/g) ?? []).length, 4, 'the others still spin');
  // Show more only opens the list, whatever waits behind it.
  assert.match(sevenWaiting, /<button type="button" data-bot-tasks-more="ada" aria-expanded="false"[^>]*><span[^>]*>Show more<\/span><\/button><\/div>$/);
  assert.doesNotMatch(sevenWaiting, /data-show-more-needs-you/);
  const sevenWaitingOpen = draw(entries(7, waiting), true);
  assert.equal((sevenWaitingOpen.match(/aria-label="Needs input"/g) ?? []).length, 2, 'once out, the second waiting task shows its own icon');
  assert.doesNotMatch(sevenWaitingOpen, /Needs you|data-show-more-needs-you/);
  assert.match(sevenWaitingOpen, /Show less<\/span><\/button><\/div>$/);

  // --- what a bot's row reports --------------------------------------------------
  const work = (...states: (SidebarSessionState | null)[]) => states.map((state) => ({ state }));
  assert.deepEqual(botActivity('review', []), { running: 0, waiting: 0 }, 'a result to look at is not rolled up');
  assert.deepEqual(botActivity('running', []), { running: 1, waiting: 0 }, 'its own conversation counts');
  assert.deepEqual(botActivity('review', work('running', 'review', 'running', 'needs-input')), { running: 2, waiting: 1 });
  assert.deepEqual(botActivity('needs-input', work('needs-input', 'completed', null)), { running: 0, waiting: 2 });
  // The face is hidden from screen readers, so the row's name carries the state; numbers stay here, out of sight.
  assert.equal(botRowLabel('Bob', 'Developer', { running: 0, waiting: 0 }), 'Bob, Developer');
  assert.equal(botRowLabel('Bob', 'Developer', { running: 2, waiting: 1 }), 'Bob, Developer, working on 2 tasks, 1 needs you');
  assert.equal(botRowLabel('Hano', '', { running: 1, waiting: 0 }), 'Hano, working on 1 task');
  assert.equal(botRowLabel('Bubble', 'Writer', { running: 0, waiting: 2 }), 'Bubble, Writer, 2 need you');
  assert.equal(mainBotRowLabel({ running: 0, waiting: 0 }), 'Aegis, Manager');
  assert.equal(mainBotRowLabel({ running: 1, waiting: 0 }), 'Aegis, Manager, working', 'the main bot has its conversation, no tasks to count');
  assert.equal(mainBotRowLabel({ running: 0, waiting: 1 }), 'Aegis, Manager, needs you');
  // Beside the folded heading: bots something waits on lead, idle ones are left out.
  const face = (id: string, working: boolean, waitingOn: boolean) =>
    ({ id, label: id, shape: 'circle' as const, color: 'blue' as const, working, waiting: waitingOn, order: 0 });
  assert.deepEqual(
    busyBotFaces([face('main', false, false), face('bob', true, true), face('hano', true, false), face('idle', false, false), face('bubble', false, true)]).map((entry) => entry.id),
    ['bob', 'bubble', 'hano'],
  );
  assert.deepEqual(busyBotFaces([face('idle', false, false)]), []);

  // --- the rows, drawn -------------------------------------------------------------
  // (The store hooks read their first state when drawn to a string, so the rows are drawn from what the lists make.)
  const bot = (id: string, name: string, role: string, avatarShape: string, avatarColor: string) =>
    ({ id, sessionId: `${id}Chat`, name, role, instructions: '', avatarShape, avatarColor }) as unknown as import('../../src/shared/bots').BotInfo;
  const asks = { permissionRequests: [{ toolUseId: 'ask', toolName: 'Bash', input: { command: 'npm test' } }] } as Partial<SessionView>;
  const roster: Record<string, SessionView> = {
    bobChat: session('bobChat', 1, { status: 'idle', title: 'Bob' }),
    hanoChat: session('hanoChat', 2, { status: 'idle', title: 'Hano' }),
    bubbleChat: session('bubbleChat', 3, { status: 'idle', title: 'Bubble' }),
    restChat: session('restChat', 4, { status: 'idle', title: 'Rest' }),
  };
  const rosterTasks: { botId: string; sessionId: string }[] = [];
  // Bob: seven tasks, the newest running; one waits within the five shown and one behind Show more, where another runs.
  for (let index = 1; index <= 7; index += 1) {
    const id = `bob${index}`;
    roster[id] = session(id, 100 + index, { title: `Bob task ${index}`, ...(index === 7 || index === 2 ? {} : index === 6 || index === 1 ? asks : { status: 'idle' }) });
    rosterTasks.push({ botId: 'bob', sessionId: id });
  }
  roster.hano1 = session('hano1', 300, { title: 'Hano task' });
  roster.bubble1 = session('bubble1', 400, { title: 'Bubble task', ...asks });
  rosterTasks.push({ botId: 'hano', sessionId: 'hano1' }, { botId: 'bubble', sessionId: 'bubble1' });
  const rosterBots = [bot('bob', 'Bob', 'Developer', 'squircle', 'blue'), bot('hano', 'Hano', 'Developer', 'circle', 'purple'), bot('bubble', 'Bubble', 'Writer', 'circle', 'green'), bot('rest', 'Rest', '', 'egg', 'amber')];
  const rosterFamilies = listBotFamilies({ bots: rosterBots, botTasks: rosterTasks, sessions: roster, parents: new Map(), archived: () => false, stateOf });
  const rosterActivity = rosterFamilies.map((family) => botActivity(family.state, family.work));
  assert.deepEqual(rosterActivity, [{ running: 2, waiting: 2 }, { running: 1, waiting: 0 }, { running: 0, waiting: 1 }, { running: 0, waiting: 0 }]);
  const drawRow = (index: number, collapsed: boolean) => {
    const family = rosterFamilies[index];
    return renderToStaticMarkup(createElement(BotRow, {
      bot: family.bot, session: family.session, state: family.state, ...rosterActivity[index], order: index + 1,
      hasWork: family.work.length > 0, collapsed, tasksListId: `sidebar-bot-tasks-${family.bot.id}`,
    }));
  };
  const [bobRow, hanoRow, bubbleRow, restRow] = [drawRow(0, false), drawRow(1, true), drawRow(2, true), drawRow(3, false)];
  for (const row of [bobRow, hanoRow, bubbleRow, restRow]) {
    assert.match(row, / h-11 /, 'a bot row is 44px');
    assert.doesNotMatch(row, /Working/, 'no Working text on a bot row');
    assert.match(row, /style="width:24px;height:24px"/, 'with a 24px face');
  }
  // Bob: something runs and something waits, shown or not.
  assert.match(bobRow, /data-bot-working=""/);
  assert.match(bobRow, /data-bot-waiting=""/);
  assert.match(bobRow, /aria-label="Bob, Developer, working on 2 tasks, 2 need you"/);
  assert.match(bobRow, /class="bot-face"[^>]*data-working=""[^>]*data-waiting=""/);
  assert.match(bobRow, /data-bot-avatar="squircle:blue" class="[^"]*bot-head-working/, 'the head tilts');
  assert.match(bobRow, /data-bot-face-waiting/, 'the amber dot');
  assert.match(bobRow, /data-bot-face-working/, 'the ring that stands for the tilt when motion is reduced');
  assert.equal((bobRow.match(/Needs you/g) ?? []).length, 1, 'one Needs you, without a number');
  assert.match(bobRow, /<span class="[^"]*"[^>]*data-task-needs-you="true">Needs you<\/span>/);
  assert.doesNotMatch(bobRow, /data-bot-role/, 'the role gives way to it');
  // Hano: folded, with a task running. The row says so by its face alone.
  assert.match(hanoRow, /data-bot-working=""/);
  assert.doesNotMatch(hanoRow, /data-bot-waiting|Needs you|data-bot-face-waiting/);
  assert.match(hanoRow, /bot-head-working/);
  assert.match(hanoRow, /data-bot-role="true">Developer</);
  assert.match(hanoRow, /aria-label="Hano, Developer, working on 1 task"/);
  assert.match(hanoRow, /data-bot-tasks-collapsed="true"/);
  // Bubble: folded, with a task waiting. No tilt.
  assert.match(bubbleRow, /data-bot-waiting=""/);
  assert.doesNotMatch(bubbleRow, /data-bot-working|bot-head-working|data-bot-face-working/);
  assert.match(bubbleRow, /data-task-needs-you="true">Needs you</);
  assert.match(bubbleRow, /aria-label="Bubble, Writer, 1 needs you"/);
  // A bot with nothing going: its name alone, a still face with no mark, and no arrow.
  assert.doesNotMatch(restRow, /data-bot-working|data-bot-waiting|bot-head-working|bot-face-mark|data-bot-role|Needs you|data-bot-tasks-toggle/);
  assert.match(restRow, /aria-label="Rest"/);
  // The heads do not lean together, however many bots there are: every place in the list starts the
  // 3s cycle at a point of its own. (Three fixed points went round again at the fourth bot.)
  const delayOf = (row: string) => row.match(/--bot-head-delay:([^;"]+)/)?.[1];
  assert.notEqual(delayOf(bobRow), delayOf(hanoRow));
  const into = (order: number) => -Number.parseFloat(botTiltDelay(order));
  assert.equal(botTiltDelay(0), '0s');
  const offsets = Array.from({ length: 64 }, (_, order) => into(order));
  for (const offset of offsets) assert.ok(offset >= 0 && offset < 3, `inside the cycle: ${offset}`);
  assert.equal(new Set(offsets.map((offset) => offset.toFixed(3))).size, 64, '64 bots, 64 different points');
  assert.notEqual(botTiltDelay(1), botTiltDelay(4), 'the first and the fourth bot');
  const apart = (left: number, right: number) => Math.min(Math.abs(left - right), 3 - Math.abs(left - right));
  // And well apart, not a frame apart: the main bot and seven bots by a quarter second at least, thirteen places by 0.15s.
  const closest = (count: number) => {
    let least = 3;
    for (let left = 0; left < count; left += 1) for (let right = left + 1; right < count; right += 1) least = Math.min(least, apart(offsets[left], offsets[right]));
    return least;
  };
  assert.ok(closest(5) >= 0.4, `five places: ${closest(5).toFixed(3)}s`);
  assert.ok(closest(8) >= 0.25, `eight places: ${closest(8).toFixed(3)}s`);
  assert.ok(closest(13) >= 0.15, `thirteen places: ${closest(13).toFixed(3)}s`);
  // The first and the fourth bot alone at work, side by side on the folded heading: out of step.
  const twoFaces = renderToStaticMarkup(createElement(BusyBotFaces, { faces: [1, 4].map((order) => ({ id: `b${order}`, label: `b${order}`, shape: 'circle' as const, color: 'blue' as const, working: true, waiting: false, order })) }));
  const twoDelays = [...twoFaces.matchAll(/--bot-head-delay:([^;"]+)/g)].map((match) => match[1]);
  assert.equal(twoDelays.length, 2);
  assert.notEqual(twoDelays[0], twoDelays[1]);
  assert.ok(apart(-Number.parseFloat(twoDelays[0]), -Number.parseFloat(twoDelays[1])) >= 0.4);
  // Under Bob: five of seven, the waiting one among them by its icon; Show more says nothing of the two behind it.
  const bobTasks = renderToStaticMarkup(createElement(BotTaskList, { botId: 'bob', listId: 'sidebar-bot-tasks-bob', work: rosterFamilies[0].work, allShown: false, onToggleAllShown: () => {}, sources }));
  assert.deepEqual(rowIds(bobTasks), ['bob7', 'bob6', 'bob5', 'bob4', 'bob3']);
  assert.doesNotMatch(bobTasks, /Needs you|data-show-more-needs-you/);
  assert.equal((bobTasks.match(/aria-label="Needs input"/g) ?? []).length, 1);
  assert.match(bobTasks, /Show more<\/span><\/button><\/div>$/);

  // Folded, the heading lines up the busy bots' faces: Bob and Bubble (something waits) before Hano.
  const faces = busyBotFaces(rosterFamilies.map(({ bot: each }, index) => ({
    id: each.id, label: botRowLabel(each.name, each.role, rosterActivity[index]), shape: each.avatarShape, color: each.avatarColor,
    working: rosterActivity[index].running > 0, waiting: rosterActivity[index].waiting > 0, order: index + 1,
  })));
  const folded = renderToStaticMarkup(createElement(BusyBotFaces, { faces }));
  assert.deepEqual([...folded.matchAll(/data-bot-busy-face="([^"]+)"/g)].map((match) => match[1]), ['bob', 'bubble', 'hano']);
  assert.equal((folded.match(/data-size="sm"/g) ?? []).length, 3, 'small faces');
  assert.equal((folded.match(/width:20px;height:20px/g) ?? []).length, 6, 'of 20px (the frame and the head)');
  assert.equal((folded.match(/bot-head-working/g) ?? []).length, 2, 'Bob and Hano go on tilting');
  assert.equal((folded.match(/data-bot-face-waiting/g) ?? []).length, 2, 'Bob and Bubble carry the amber dot');
  assert.doesNotMatch(folded, />[^<]*(Needs you|Working)[^<]*</, 'no words beside the folded heading');
  assert.equal(foldedBotsLabel(faces), 'Expand Bots: Bob, Developer, working on 2 tasks, 2 need you; Bubble, Writer, 1 needs you; Hano, Developer, working on 1 task');
  // With no bot busy the folded heading is the plain one.
  assert.equal(renderToStaticMarkup(createElement(BusyBotFaces, { faces: [] })), '');
  assert.equal(foldedBotsLabel([]), 'Expand Bots');

  // --- no scroller of its own ----------------------------------------------------
  // The Bots list moves with the scroller it shares with the main bot: nothing in it scrolls or caps its own height.
  const section = renderToStaticMarkup(createElement(SidebarBots));
  assert.match(section, /data-bots-heading/);
  assert.match(section, /data-bots-list/);
  assert.doesNotMatch(section, /overflow-y-|max-h-/, 'the Bots list has no scroller and no height cap');
  // The main bot is not one of the list: its row stands by itself, above the section, on the same two lines.
  assert.doesNotMatch(section, /data-main-bot-row/, 'the Bots section no longer holds the main bot');
  const mainBotPlace = renderToStaticMarkup(createElement(SidebarMainBot));
  assert.match(mainBotPlace, /^<div class="[^"]*" data-sidebar-main-bot="true"><div /, 'a place of its own');
  assert.match(mainBotPlace, /data-main-bot-row="true" aria-label="Aegis, Manager"[^>]* h-11 /, 'the main bot has the same two-line row');
  assert.match(mainBotPlace, /data-bot-role="true">Manager</);
  assert.doesNotMatch(mainBotPlace, /data-bots-heading|data-bots-list|data-bot-row=|overflow-y-|max-h-/, 'and nothing of the list with it');
  assert.doesNotMatch(section, /data-bot-motion/, 'the pause goes by the window (utils/window-focus), not by this page\'s focus');
  assert.doesNotMatch(section, />Working</);
  for (const html of [five, seven, sevenOpen]) assert.doesNotMatch(html, /overflow-y-|max-h-/, 'nor has a bot\'s task list');

  console.log('sidebar bot tasks: ok');
}

void main();
