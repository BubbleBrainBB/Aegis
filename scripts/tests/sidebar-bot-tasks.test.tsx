// The tasks under a bot in the sidebar's Bots: the newest first, by when a
// task was made; the newest five show, and a bot with more has a Show more
// under them that brings out the rest, for that bot alone. A task that
// arrives goes on top. Which tasks are a bot's, the fold of a bot and what a
// row says are as they were. The list has no scroller of its own: it moves
// with the rest of the sidebar. The order and the five are the sidebar's own
// (sidebar-view), the same for Active.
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

  const { BotTaskList, SidebarBots, listBotFamilies } = await import('../../src/ui/components/sidebar/SidebarBots');
  const { SIDEBAR_TASKS_SHOWN, compareTasksNewestFirst, shownSidebarTasks: shownBotTasks } = await import('../../src/ui/utils/sidebar-view');
  const { useBotStore } = await import('../../src/ui/store/useBotStore');

  assert.equal(SIDEBAR_TASKS_SHOWN, 5, 'five tasks show before Show more');

  const session = (id: string, createdAt: number, extra: Partial<SessionView> = {}): SessionView =>
    ({ id, title: id, status: 'running', permissionRequests: [], messages: [], hydrated: true, updatedAt: createdAt, createdAt, ...extra }) as SessionView;
  const stateOf = (task: SessionView): SidebarSessionState | null =>
    task.permissionRequests.length ? 'needs-input' : task.status === 'running' ? 'running' : task.status === 'completed' ? 'completed' : 'review';
  const ids = (tasks: readonly { session: SessionView }[]) => tasks.map((task) => task.session.id);

  // --- the order: newest first, by when a task was made -----------------------
  const byNewest = (tasks: SessionView[]) => [...tasks].sort(compareTasksNewestFirst).map((task) => task.id);
  assert.deepEqual(byNewest([session('old', 10), session('new', 30), session('mid', 20)]), ['new', 'mid', 'old']);
  // A task that was written to later does not move: it goes by when it was made.
  assert.deepEqual(byNewest([session('old', 10, { updatedAt: 99 }), session('new', 30)]), ['new', 'old']);
  // One without a creation time goes by its last change.
  assert.deepEqual(byNewest([session('undated', 0, { createdAt: undefined, updatedAt: 25 }), session('new', 30), session('mid', 20)]), ['new', 'undated', 'mid']);
  // Made at the same moment: one order between them, whichever way they come in.
  const tied = [session('b', 20), session('a', 20), session('c', 20), session('top', 30)];
  assert.deepEqual(byNewest(tied), ['top', 'a', 'b', 'c']);
  assert.deepEqual(byNewest([...tied].reverse()), ['top', 'a', 'b', 'c'], 'the same order from the other way round');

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
    'the tasks Ada was given and the work she started, newest first; done, archived, draft and hidden ones are not listed',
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

  // --- a task that arrives goes on top ----------------------------------------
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
  // A sixth task is given to Ada: it leads, and the oldest goes behind Show more.
  const withSixth = { ...busy, t6: session('t6', 200) };
  const sixthTasks = [{ botId: 'ada', sessionId: 't6' }, ...busyTasks];
  view = shownBotTasks(adaWork(withSixth, sixthTasks), false);
  assert.deepEqual(ids(view.shown), ['t6', 't5', 't4', 't3', 't2'], 'the new task is on top');
  assert.deepEqual(ids(view.hidden), ['t1'], 'the oldest is the one held back');
  // It goes on top wherever it stands in the lists it comes from.
  view = shownBotTasks(adaWork({ t6: withSixth.t6, ...busy }, [...busyTasks, { botId: 'ada', sessionId: 't6' }]), false);
  assert.deepEqual(ids(view.shown), ['t6', 't5', 't4', 't3', 't2']);
  // Work Ada starts herself joins the same list, by when it was made.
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
  const five = draw(entries(5), false);
  assert.match(five, /^<div id="sidebar-bot-tasks-ada" data-bot-tasks="ada">/);
  assert.deepEqual(rowIds(five), ['task5', 'task4', 'task3', 'task2', 'task1']);
  assert.doesNotMatch(five, /data-bot-tasks-more|Show more|Show less/, 'five tasks: no Show more');
  assert.equal(elbows(five), 1, 'the tree line ends at the last task');
  assert.doesNotMatch(draw(entries(1), false), /data-bot-tasks-more/);

  // More than five: the newest five, then Show more.
  const seven = draw(entries(7), false);
  assert.deepEqual(rowIds(seven), ['task7', 'task6', 'task5', 'task4', 'task3'], 'the newest five, newest on top');
  assert.match(seven, /<button type="button" data-bot-tasks-more="ada" aria-expanded="false"[^>]*><span[^>]*>Show more<\/span><\/button><\/div>$/, 'Show more closes the list');
  assert.equal(elbows(seven), 1, 'the tree line ends at the last task shown');
  assert.ok(seven.indexOf('data-session-id="task3"') < seven.lastIndexOf('rounded-bl-[6px]'), 'which is the fifth');
  assert.ok(seven.lastIndexOf('rounded-bl-[6px]') < seven.indexOf('data-bot-tasks-more'), 'Show more stands under it');
  assert.doesNotMatch(seven, /Task 2|Task 1(?!\d)/, 'the older two are not drawn');
  assert.doesNotMatch(seven, /data-show-more-needs-you/, 'nothing held back waits on you');

  // After Show more: all of them under the same bot, and Show less.
  const sevenOpen = draw(entries(7), true);
  assert.deepEqual(rowIds(sevenOpen), ['task7', 'task6', 'task5', 'task4', 'task3', 'task2', 'task1']);
  assert.match(sevenOpen, /data-bot-tasks-more="ada" aria-expanded="true"[^>]*><span[^>]*>Show less<\/span><\/button><\/div>$/);
  assert.equal(elbows(sevenOpen), 1);
  // A bot whose list fell back to five has nothing to show or put away, whatever was clicked before.
  assert.doesNotMatch(draw(entries(5), true), /data-bot-tasks-more/);

  // Rows keep what they said: state, title, and Needs you on a task that waits.
  const waiting = (index: number): Partial<SessionView> =>
    index === 1 || index === 6 ? ({ permissionRequests: [{ toolUseId: `p${index}`, toolName: 'Bash', input: { command: 'npm test' } }] } as Partial<SessionView>) : {};
  const sevenWaiting = draw(entries(7, waiting), false);
  assert.equal((sevenWaiting.match(/data-task-needs-you/g) ?? []).length, 1, 'the shown task that waits says Needs you on its row');
  assert.match(sevenWaiting, /data-task-state="needs-input"/);
  assert.match(sevenWaiting, /data-task-state="running"/);
  assert.match(sevenWaiting, /Run npm test/, 'with what it waits for');
  // One that waits behind Show more has no row to say so: Show more says it.
  assert.match(sevenWaiting, /Show more<\/span><span[^>]*data-show-more-needs-you[^>]*>Needs you<\/span><\/button>/);
  // Once it is out, its own row says it and Show less does not.
  const sevenWaitingOpen = draw(entries(7, waiting), true);
  assert.equal((sevenWaitingOpen.match(/data-task-needs-you/g) ?? []).length, 2);
  assert.doesNotMatch(sevenWaitingOpen, /data-show-more-needs-you/);

  // --- no scroller of its own ----------------------------------------------------
  // The Bots list moves with the sidebar's one scroller: nothing in it scrolls or caps its own height.
  const section = renderToStaticMarkup(createElement(SidebarBots));
  assert.match(section, /data-bots-heading/);
  assert.match(section, /data-bots-list/);
  assert.doesNotMatch(section, /overflow-y-|max-h-/, 'the Bots list has no scroller and no height cap');
  for (const html of [five, seven, sevenOpen]) assert.doesNotMatch(html, /overflow-y-|max-h-/, 'nor has a bot\'s task list');

  console.log('sidebar bot tasks: ok');
}

void main();
