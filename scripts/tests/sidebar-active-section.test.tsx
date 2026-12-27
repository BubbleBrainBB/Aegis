// The sidebar's Active section (Named bots canvas, Round 8 · 8a): shown only
// while a task no bot looks after still runs, waits on the user or has a
// result to look at; hidden as a whole otherwise. It is a drawer at the bottom
// of the sidebar: folded, its heading alone stands at the panel's end; open,
// the list comes out under the heading and scrolls by itself, apart from the
// main bot and the Bots, which keep the scroller above it. The fold is
// remembered. Open, it lists its first five tasks, the one that changed last
// first (the time each row shows as its age), with a Show more for the rest.
// Where the drawer stands and how it moves is measured in the window by
// sidebar-my-tasks-electron.test.mjs; here it is what is drawn.
import assert from 'node:assert/strict';
import Module from 'node:module';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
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

  const { ActiveSection, ShowMoreRow, SidebarActiveSection, SidebarActiveTasks, listUnownedActiveFamilies, loadSidebarOwnership, sidebarOwnershipReady, unownedSidebarTasks } = await import('../../src/ui/components/sidebar/SidebarActiveTasks');
  const { SidebarScrollRegion } = await import('../../src/ui/components/sidebar/SidebarScrollRegion');
  const { taskStateOf } = await import('../../src/ui/utils/task-state');
  const { listActiveTaskFamilies } = await import('../../src/ui/utils/sidebar-view');
  const { useSidebarViewStore } = await import('../../src/ui/store/useSidebarViewStore');
  const { useBotStore } = await import('../../src/ui/store/useBotStore');
  const { useFollowUpStore } = await import('../../src/ui/store/useFollowUpStore');

  // --- which tasks Active may list ------------------------------------------
  const session = (id: string, extra: Partial<SessionView> = {}): SessionView =>
    ({ id, title: id, status: 'idle', permissionRequests: [], messages: [], hydrated: true, updatedAt: 1, createdAt: 1, ...extra }) as SessionView;
  const sessions: Record<string, SessionView> = {
    plain: session('plain'),
    remote: session('remote', { device: { id: 'mini', name: 'Mac mini', online: true } }),
    aegis: session('aegis'),
    botChat: session('botChat'),
    botWork: session('botWork'),
    given: session('given'),
    givenToGoneBot: session('givenToGoneBot'),
    // Work a bot started, waiting on an approval, while that bot's own conversation is not in the list.
    goneWork: session('goneWork', { permissionRequests: [{ requestId: 'r1', toolName: 'Bash', input: { command: 'npm test' } }] } as Partial<SessionView>),
    dm: session('dm', { scope: 'dm' } as Partial<SessionView>),
    draft: session('draft', { isDraft: true }),
    hidden: session('hidden', { hiddenFromThreads: true }),
    archived: session('archived'),
  };
  const ownership = {
    mainBotSessionId: 'aegis',
    bots: [{ id: 'ada', sessionId: 'botChat' }, { id: 'gone', sessionId: 'noSuchSession' }],
    botTasks: [{ botId: 'ada', sessionId: 'given' }, { botId: 'gone', sessionId: 'givenToGoneBot' }],
    parents: new Map([['botWork', 'botChat'], ['goneWork', 'noSuchSession']]),
    archived: (id: string) => id === 'archived',
  };
  const unowned = unownedSidebarTasks({ sessions, ...ownership }).map((task) => task.id).sort();
  assert.deepEqual(
    unowned,
    ['givenToGoneBot', 'goneWork', 'plain', 'remote'],
    'bot conversations, their work and the tasks they were given stay under Bots; tasks from other Macs stay in Active; '
      + 'a bot that Bots cannot show (its conversation is missing) leaves its tasks and work here',
  );
  // The waiting work of that bot keeps its way to the approval: it is a family of its own in Active.
  assert.deepEqual(
    listActiveTaskFamilies(unowned.map((id) => sessions[id]), (id) => ownership.parents.get(id) ?? null, (task) => (task.id === 'goneWork' ? 'needs-input' : 'completed'))
      .map((family) => family.root.id),
    ['goneWork'],
    'the approval of work whose bot conversation is missing is reachable from Active',
  );
  // Once the bot's conversation is back, its work and its tasks move to Bots and leave Active.
  const restored = unownedSidebarTasks({ sessions: { ...sessions, noSuchSession: session('noSuchSession') }, ...ownership })
    .map((task) => task.id).sort();
  assert.deepEqual(restored, ['plain', 'remote'], 'with the bot conversation back, Bots shows that work, not Active');

  // Only unfinished work brings the section up: done tasks leave it empty, so it is not shown.
  const states: Record<string, 'running' | 'needs-input' | 'review' | 'completed'> = { plain: 'completed', remote: 'completed', givenToGoneBot: 'completed', goneWork: 'completed' };
  const candidates = unowned.map((id) => sessions[id]);
  const families = () => listActiveTaskFamilies(candidates, () => null, (task) => states[task.id]);
  assert.equal(families().length, 0, 'nothing running or waiting: no families');
  states.remote = 'needs-input';
  assert.deepEqual(families().map((family) => family.root.id), ['remote'], 'a remote task that waits on you brings Active up');
  states.plain = 'running';
  assert.equal(families().length, 2, 'a running task joins it');

  // --- nothing flashes up before the bot lists are read ------------------------
  // On start, a bot's running task can arrive before the bots and their tasks do.
  // Without them it would look unowned, so Active waits for the first read.
  const early = { ...sessions, botChat: session('botChat'), boted: session('boted', { status: 'running' }) };
  const unknownOwner = unownedSidebarTasks({ ...ownership, sessions: early, bots: [], botTasks: [], parents: new Map() }).map((task) => task.id);
  assert.ok(unknownOwner.includes('boted'), 'without the bot lists, a bot\'s task looks unowned');
  const running = (task: SessionView) => (task.status === 'running' ? 'running' as const : 'completed' as const);
  assert.deepEqual(
    listUnownedActiveFamilies({ ...ownership, sessions: early, bots: [], botTasks: [], parents: new Map(), ready: false, stateOf: running }),
    [],
    'before ownership is known Active lists nothing, so the bot\'s running task does not flash up',
  );
  assert.deepEqual(
    listUnownedActiveFamilies({ ...ownership, sessions: early, bots: [{ id: 'ada', sessionId: 'botChat' }], botTasks: [{ botId: 'ada', sessionId: 'boted' }], parents: new Map(), ready: true, stateOf: running }),
    [],
    'once it is known, that task is the bot\'s and Active stays hidden',
  );
  assert.deepEqual(
    listUnownedActiveFamilies({ ...ownership, sessions: { ...early, plainRun: session('plainRun', { status: 'running' }) }, bots: [{ id: 'ada', sessionId: 'botChat' }], botTasks: [{ botId: 'ada', sessionId: 'boted' }], parents: new Map(), ready: true, stateOf: running })
      .map((family) => family.root.id),
    ['plainRun'],
    'an unowned running task shows once ownership is known',
  );
  assert.equal(sidebarOwnershipReady({ botsLoaded: false, followUpsLoaded: false, firstLoadSettled: false }), false, 'nothing read yet: Active stays hidden');
  assert.equal(sidebarOwnershipReady({ botsLoaded: true, followUpsLoaded: false, firstLoadSettled: false }), false, 'sub-task links still missing: still hidden');
  assert.equal(sidebarOwnershipReady({ botsLoaded: true, followUpsLoaded: true, firstLoadSettled: false }), true, 'both lists in: Active can show');
  assert.equal(sidebarOwnershipReady({ botsLoaded: false, followUpsLoaded: false, firstLoadSettled: true }), true, 'a failed first read does not hide plain tasks for good');

  // loadSidebarOwnership resolves only after both reads end, and also when they fail.
  const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
    return { promise, resolve, reject };
  };
  const failingBots = deferred<unknown[]>();
  const failingLinks = deferred<unknown[]>();
  const bridge = {
    bots: { list: () => failingBots.promise, tasks: async () => [] },
    followUps: { list: () => failingLinks.promise },
  };
  Object.defineProperty(globalThis, 'window', { value: { electron: bridge }, configurable: true });
  let settled = false;
  const failed = loadSidebarOwnership().then(() => { settled = true; });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(settled, false, 'still reading: not settled');
  failingBots.reject(new Error('bridge down'));
  failingLinks.reject(new Error('bridge down'));
  await failed;
  assert.equal(settled, true, 'failed reads still settle the first load');
  assert.equal(useBotStore.getState().loaded, false);
  assert.equal(useFollowUpStore.getState().loaded, false);

  // A later read that succeeds fills in ownership; the bot's task then belongs to Bots.
  const slowBots = deferred<unknown[]>();
  const slowLinks = deferred<unknown[]>();
  bridge.bots.list = () => slowBots.promise;
  bridge.bots.tasks = async () => [{ botId: 'ada', sessionId: 'boted', givenBy: 'aegis', createdAt: 1 }];
  bridge.followUps.list = () => slowLinks.promise;
  const loaded = loadSidebarOwnership();
  slowBots.resolve([{ id: 'ada', sessionId: 'botChat', name: 'Ada' }]);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(useBotStore.getState().loaded, true, 'bots are in');
  assert.equal(
    sidebarOwnershipReady({ botsLoaded: useBotStore.getState().loaded, followUpsLoaded: useFollowUpStore.getState().loaded, firstLoadSettled: false }),
    false,
    'bots in, links not yet: Active still waits',
  );
  slowLinks.resolve([]);
  await loaded;
  assert.equal(
    sidebarOwnershipReady({ botsLoaded: useBotStore.getState().loaded, followUpsLoaded: useFollowUpStore.getState().loaded, firstLoadSettled: false }),
    true,
  );
  const known = unownedSidebarTasks({
    ...ownership,
    sessions: early,
    bots: useBotStore.getState().bots,
    botTasks: useBotStore.getState().tasks,
    parents: new Map(),
  }).map((task) => task.id);
  assert.ok(!known.includes('boted'), 'with the bot lists in, the bot\'s task is left to Bots');
  delete (globalThis as { window?: unknown }).window;

  // With no task at all, the live section renders nothing: no heading, no "No active tasks" line.
  assert.equal(renderToStaticMarkup(createElement(SidebarActiveSection)), '', 'Active is hidden as a whole when nothing qualifies');

  // --- heading and fold: a drawer --------------------------------------------
  const list = createElement('div', { 'data-qa-list': true }, 'rows');
  const expanded = renderToStaticMarkup(createElement(ActiveSection, { collapsed: false, onToggle: () => {} }, list));
  assert.match(expanded, /^<section[^>]*data-active-drawer="expanded"/, 'Active is one drawer');
  assert.match(expanded, /data-active-heading/);
  assert.match(expanded, /<button[^>]*data-active-toggle[^>]*aria-expanded="true"[^>]*aria-controls="sidebar-active-list"[^>]*aria-label="Collapse Active"/);
  assert.match(expanded, />Active<svg/, 'the heading reads Active, with the chevron right after it');
  assert.match(expanded, /rotate-90 opacity-60/, 'expanded: the chevron points down, dimmed until hover, as on Bots');
  assert.match(expanded, /data-qa-list/, 'expanded: the list shows');
  assert.doesNotMatch(expanded, /inert/, 'and can be used');
  // The heading comes first and does not shrink; the list is under it, in a scroller of its own.
  assert.match(expanded, /^<section[^>]*><div class="[^"]*flex-shrink-0[^"]*"[^>]*data-active-heading/, 'the heading leads the drawer and keeps its height');
  assert.ok(expanded.indexOf('data-active-heading') < expanded.indexOf('data-active-scroll-region'), 'the list comes out under the heading');
  const scroller = expanded.match(/<div[^>]*id="sidebar-active-list"[^>]*>/)?.[0] ?? '';
  assert.match(scroller, /data-active-scroll-region/, 'the heading controls the list\'s own scroller');
  assert.match(scroller, /overflow-y-auto/, 'Active scrolls by itself');
  assert.match(scroller, /sidebar-scrollbar/, 'under the sidebar\'s own thumb, not the native one');
  assert.match(scroller, /max-h-\[calc\(max\(50cqh,100cqh-var\(--sidebar-lists-height,50cqh\)\)-2\.25rem\)\]/,
    'it may take half of the lists\' room, or what the lists above it do not need');
  assert.equal((expanded.match(/overflow-y-auto/g) ?? []).length, 1, 'one scroller in the drawer');
  assert.doesNotMatch(expanded, /data-sidebar-scroll-region/, 'which is not the scroller of the Bots');
  assert.match(expanded, /data-active-scroll-edge="hidden"/, 'the edge under the heading is hidden until a task slides beneath');
  // The fold opens and closes the row the list stands in; nothing moves for those who asked for less motion.
  const fold = (html: string) => html.match(/<div class="([^"]*)" data-active-fold="true">/)?.[1] ?? '';
  assert.match(fold(expanded), /grid-rows-\[1fr\]/);
  assert.match(fold(expanded), /transition-\[grid-template-rows\]/);
  assert.match(fold(expanded), /motion-reduce:transition-none/, 'no animation under reduced motion');

  const collapsed = renderToStaticMarkup(createElement(ActiveSection, { collapsed: true, onToggle: () => {} }, list));
  assert.match(collapsed, /^<section[^>]*data-active-drawer="collapsed"/);
  assert.match(collapsed, /data-active-heading/, 'collapsed: the heading stays');
  assert.match(collapsed, /aria-expanded="false"/);
  assert.match(collapsed, /aria-label="Expand Active"/);
  assert.match(collapsed, /aria-controls="sidebar-active-list"/, 'the list it opens is still there');
  assert.doesNotMatch(collapsed, /rotate-90/, 'collapsed: the chevron points right');
  assert.match(fold(collapsed), /grid-rows-\[0fr\]/, 'collapsed: the list\'s row has no height');
  // The list stays mounted so it can slide both ways, but it is clipped and cannot be reached.
  assert.match(collapsed, /data-active-fold="true"><div class="[^"]*min-h-0[^"]*overflow-hidden[^"]*" inert="">/, 'collapsed: the list is clipped and inert');
  assert.ok(collapsed.indexOf('inert=""') < collapsed.indexOf('data-qa-list'), 'the rows are inside the inert part');
  assert.equal((collapsed.match(/inert/g) ?? []).length, 1, 'the heading is not');
  const headingPart = collapsed.slice(0, collapsed.lastIndexOf('<div', collapsed.indexOf('data-active-fold')));
  assert.equal(headingPart.replace(/<[^>]*>/g, ''), 'Active', 'collapsed: the heading reads only Active, no count or label');

  // --- the fold is a remembered preference -----------------------------------
  const store = useSidebarViewStore;
  assert.equal(store.getState().activeSectionCollapsed, false, 'Active starts expanded');
  store.getState().toggleActiveSectionCollapsed();
  assert.equal(store.getState().activeSectionCollapsed, true);
  const saved = JSON.parse(memory.get('cowork-sidebar-view') ?? '{}') as { state?: Record<string, unknown> };
  assert.equal(saved.state?.activeSectionCollapsed, true, 'the fold is saved with the sidebar view');
  store.getState().reset();
  assert.equal(store.getState().activeSectionCollapsed, true, 'resetting the My Tasks view leaves the fold alone');
  store.getState().toggleActiveSectionCollapsed();
  assert.equal(store.getState().activeSectionCollapsed, false, 'a second click expands it again');

  // A restart restores the saved fold; anything unreadable falls back to expanded.
  memory.set('cowork-sidebar-view', JSON.stringify({ version: 3, state: { activeSectionCollapsed: true } }));
  await store.persist.rehydrate();
  assert.equal(store.getState().activeSectionCollapsed, true, 'restored collapsed after a restart');
  // setState writes the store back to storage, so it comes first and the bad value is written after it.
  store.setState({ activeSectionCollapsed: false });
  memory.set('cowork-sidebar-view', JSON.stringify({ version: 3, state: { activeSectionCollapsed: 'yes' } }));
  assert.equal(JSON.parse(memory.get('cowork-sidebar-view')!).state.activeSectionCollapsed, 'yes', 'the saved value really is unreadable');
  await store.persist.rehydrate();
  assert.equal(store.getState().activeSectionCollapsed, false, 'an unreadable value falls back to expanded');
  memory.set('cowork-sidebar-view', JSON.stringify({ version: 2, state: { groupBy: 'state' } }));
  await store.persist.rehydrate();
  assert.equal(store.getState().activeSectionCollapsed, false, 'an older saved view without the fold starts expanded');

  // --- the five that changed last show; Show more for the rest -----------------
  const sources: TaskStateSources = {
    organization: { sessions: {} },
    prsBySession: {},
    worktrees: { settledWorktrees: new Set<string>(), settledCheckedAt: 0 },
    workflowSessions: new Set(),
    workflowWaiting: new Set(),
  };
  // A task that last changed at `changedAt`. The later it changed, the earlier it was made:
  // every order below would come out reversed if it went by when a task was made.
  const changed = (id: string, changedAt: number, extra: Partial<SessionView> = {}) =>
    session(id, { title: `Task ${id}`, status: 'running', updatedAt: changedAt, createdAt: 10_000 - changedAt, ...extra });
  const some = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, index) => [`a${index + 1}`, changed(`a${index + 1}`, 100 + index)]));
  const listed = (all: Record<string, SessionView>, parents: ReadonlyMap<string, string> = new Map(), bots: { botId: string; sessionId: string }[] = []) =>
    listUnownedActiveFamilies({
      sessions: all,
      mainBotSessionId: null,
      bots: bots.length ? [{ id: 'ada', sessionId: 'adaChat' }] : [],
      botTasks: bots,
      parents,
      archived: () => false,
      ready: true,
      stateOf: (task) => taskStateOf(task, sources),
    });
  const draw = (families: ReturnType<typeof listed>, allShown: boolean) =>
    renderToStaticMarkup(createElement(SidebarActiveTasks, { families, sources, allShown, onToggleAllShown: () => {} }));
  const rowIds = (html: string) => [...html.matchAll(/data-session-id="([^"]+)"/g)].map((match) => match[1]);
  const rootIds = (html: string) => [...html.matchAll(/data-active-family="([^"]+)"/g)].map((match) => match[1]);

  // Up to five: every task, the one that changed last first, and no Show more.
  const numbered = draw(listed({
    local: changed('local', 40, { number: 128, title: 'A very long title '.repeat(20) }),
    remote: changed('remote', 30, { number: 128, device: { id: 'remote', name: 'Remote', online: true } }),
    pending: changed('pending', 20, { number: 129, titlePending: true }),
    unnumbered: changed('unnumbered', 10),
  }), false);
  assert.deepEqual([...numbered.matchAll(/data-sidebar-task-number[^>]*>(#\d+)</g)].map(m => m[1]), ['#128', '#129']);
  assert.match(numbered, /data-title-loading[^>]*><\/span>.*?data-sidebar-task-number[^>]*>#129</);
  const five = draw(listed(some(5)), false);
  assert.deepEqual(rowIds(five), ['a5', 'a4', 'a3', 'a2', 'a1'], 'the task that changed last is on top');
  assert.doesNotMatch(five, /data-active-more|Show more|Show less/, 'five tasks: no Show more');
  assert.doesNotMatch(draw(listed(some(1)), false), /data-active-more/);
  // The order goes by the last change, as the age on each row does: work in an old task lifts it,
  // and a task made just now that has been quiet since does not lead.
  assert.deepEqual(rowIds(draw(listed({ ...some(3), a1: changed('a1', 999) }), false)), ['a1', 'a3', 'a2']);
  assert.deepEqual(rowIds(draw(listed({ ...some(3), justMade: changed('justMade', 50, { createdAt: 99_999 }) }), false)), ['a3', 'a2', 'a1', 'justMade']);
  // What the rows say, read off them in order: the ages never get younger down the list.
  const ago = (ms: number) => Date.now() - ms;
  const HOUR = 3_600_000;
  const aged = draw(listed({
    day: changed('day', ago(26 * HOUR), { createdAt: ago(27 * HOUR) }),
    threeDays: changed('threeDays', ago(75 * HOUR), { createdAt: ago(80 * HOUR) }),
    sevenHours: changed('sevenHours', ago(7.2 * HOUR), { createdAt: ago(300 * HOUR) }),
  }), false);
  assert.deepEqual(rowIds(aged), ['sevenHours', 'day', 'threeDays']);
  assert.deepEqual([...aged.matchAll(/data-task-age[^>]*>([^<]*)</g)].map((match) => match[1]), ['7h', '1d', '3d'], 'the ages shown are in order');

  // More than five: the five that changed last, then Show more.
  const seven = draw(listed(some(7)), false);
  assert.deepEqual(rowIds(seven), ['a7', 'a6', 'a5', 'a4', 'a3'], 'the five that changed last, the last of them on top');
  assert.match(seven, /<button type="button" data-active-more="true" aria-expanded="false"[^>]*><span[^>]*>Show more<\/span><\/button><\/div>$/, 'Show more closes the list');
  assert.doesNotMatch(seven, /Task a2|Task a1/, 'the older two are not drawn');
  assert.doesNotMatch(seven, /data-show-more-needs-you/, 'nothing held back waits on you');
  // After Show more: every task that qualifies, and Show less.
  const sevenOpen = draw(listed(some(7)), true);
  assert.deepEqual(rowIds(sevenOpen), ['a7', 'a6', 'a5', 'a4', 'a3', 'a2', 'a1']);
  assert.match(sevenOpen, /data-active-more="true" aria-expanded="true"[^>]*><span[^>]*>Show less<\/span><\/button><\/div>$/);
  // A list that fell back to five has nothing to show or put away, whatever was clicked before.
  assert.doesNotMatch(draw(listed(some(5)), true), /data-active-more/);

  // Who may be listed is as it was: finished work, drafts and a bot's tasks are not Active and do not count towards the five.
  const mixed = {
    ...some(5),
    finished: changed('finished', 900, { status: 'completed' }),
    draft: changed('draft', 901, { isDraft: true }),
    adaChat: changed('adaChat', 902),
    given: changed('given', 903),
    adaWork: changed('adaWork', 904),
  };
  const mixedList = listed(mixed, new Map([['adaWork', 'adaChat']]), [{ botId: 'ada', sessionId: 'given' }]);
  assert.deepEqual(rowIds(draw(mixedList, false)), ['a5', 'a4', 'a3', 'a2', 'a1']);
  assert.doesNotMatch(draw(mixedList, false), /data-active-more/, 'five tasks that qualify: no Show more, however many others there are');

  // A task with its sub-tasks is one of the five: they hang under it, the one that changed last first, all of them.
  const family = { ...some(4), root: changed('root', 50, { status: 'completed' }), subOld: changed('subOld', 60), subNew: changed('subNew', 500) };
  const familyList = listed(family, new Map([['subOld', 'root'], ['subNew', 'root']]));
  const familyHtml = draw(familyList, false);
  assert.deepEqual(rootIds(familyHtml), ['root', 'a4', 'a3', 'a2', 'a1'], 'work in a sub-task brings its family to the top, parent and all');
  assert.deepEqual(rowIds(familyHtml), ['root', 'subNew', 'subOld', 'a4', 'a3', 'a2', 'a1'], 'seven rows, five tasks');
  assert.doesNotMatch(familyHtml, /data-active-more/, 'sub-tasks do not count towards the five');
  const sixFamilies = draw(listed({ ...family, a5: changed('a5', 104) }, new Map([['subOld', 'root'], ['subNew', 'root']])), false);
  assert.deepEqual(rootIds(sixFamilies), ['root', 'a5', 'a4', 'a3', 'a2'], 'a sixth task: the one that changed longest ago is held back');
  assert.match(sixFamilies, /data-active-more/);

  // A task that arrives, or an old one that runs again, goes on top, and the last one shown goes behind Show more.
  const arrived = draw(listed({ ...some(5), fresh: changed('fresh', 999) }), false);
  assert.deepEqual(rowIds(arrived), ['fresh', 'a5', 'a4', 'a3', 'a2']);
  assert.match(arrived, /data-active-more/);
  // Six tasks, the one behind Show more runs again: it leads, and the fifth takes its place there.
  const six = some(6);
  assert.deepEqual(rowIds(draw(listed(six), false)), ['a6', 'a5', 'a4', 'a3', 'a2'], 'a1 is behind Show more');
  const ranAgain = draw(listed({ ...six, a1: changed('a1', 2000, { createdAt: six.a1.createdAt }) }), false);
  assert.deepEqual(rowIds(ranAgain), ['a1', 'a6', 'a5', 'a4', 'a3'], 'the list is put in order first and cut to five after');
  assert.doesNotMatch(ranAgain, /Task a2</, 'a2 now waits behind Show more');
  // One that is done leaves, and the next behind Show more moves up.
  const oneDone = draw(listed({ ...some(7), a5: changed('a5', 104, { status: 'completed' }) }), false);
  assert.deepEqual(rowIds(oneDone), ['a7', 'a6', 'a4', 'a3', 'a2']);
  assert.match(oneDone, /data-active-more/, 'six still qualify');

  // A task that waits on you behind Show more has no row to say so: Show more says it. A sub-task behind it counts too.
  const ask = { permissionRequests: [{ toolUseId: 'p1', toolName: 'Bash', input: { command: 'npm test' } }] } as Partial<SessionView>;
  const waitingOld = draw(listed({ ...some(7), a1: changed('a1', 100, { status: 'idle', ...ask }) }), false);
  assert.match(waitingOld, /Show more<\/span><span[^>]*data-show-more-needs-you[^>]*>Needs you<\/span><\/button>/);
  assert.equal((waitingOld.match(/data-task-needs-you/g) ?? []).length, 0);
  const waitingOldOpen = draw(listed({ ...some(7), a1: changed('a1', 100, { status: 'idle', ...ask }) }), true);
  assert.doesNotMatch(waitingOldOpen, /data-show-more-needs-you/, 'once it is out, its own row says it');
  assert.equal((waitingOldOpen.match(/data-task-needs-you/g) ?? []).length, 1);
  const waitingSub = draw(listed({ ...some(7), sub: changed('sub', 90, { status: 'idle', ...ask }) }, new Map([['sub', 'a1']])), false);
  assert.match(waitingSub, /data-show-more-needs-you/);
  // One that waits among the five says so on its own row, not on Show more.
  const waitingNew = draw(listed({ ...some(7), a7: changed('a7', 106, { status: 'idle', ...ask }) }), false);
  assert.doesNotMatch(waitingNew, /data-show-more-needs-you/);
  assert.equal((waitingNew.match(/data-task-needs-you/g) ?? []).length, 1);

  // Show more stands where the titles start: full width in Active, indented under a bot.
  const more = (nested: boolean) => renderToStaticMarkup(createElement(ShowMoreRow, { allShown: false, hiddenNeedsYou: false, nested, onToggle: () => {} }));
  assert.match(more(false), /w-full/);
  assert.doesNotMatch(more(false), /margin-left/);
  assert.match(more(true), /margin-left:24px/);
  assert.match(more(true), /w-\[calc\(100%-1\.5rem\)\]/);

  // Show more is not a saved preference, and the fold leaves it alone.
  assert.equal(store.getState().activeAllShown, false, 'Active starts with its first five');
  store.getState().toggleActiveAllShown();
  assert.equal(store.getState().activeAllShown, true);
  store.getState().toggleActiveSectionCollapsed();
  store.getState().toggleActiveSectionCollapsed();
  assert.equal(store.getState().activeAllShown, true, 'folding Active and opening it again leaves what it shows');
  assert.equal(store.getState().activeSectionCollapsed, false, 'and Show more folds nothing');
  const savedView = JSON.parse(memory.get('cowork-sidebar-view') ?? '{}') as { state?: Record<string, unknown> };
  assert.equal('activeAllShown' in (savedView.state ?? {}), false, 'Show more is not saved');
  assert.equal(savedView.state?.activeSectionCollapsed, false, 'the fold still is');
  store.getState().toggleActiveAllShown();
  assert.equal(store.getState().activeAllShown, false, 'Show less');

  // --- the Bots scroll above, the Active drawer stands under them ---------------
  const region = renderToStaticMarkup(
    createElement(
      SidebarScrollRegion,
      { drawer: createElement(ActiveSection, { collapsed: false, onToggle: () => {} }, list) },
      createElement('div', { 'data-qa-main-bot': true }),
      createElement('div', { 'data-qa-bots': true }),
    ),
  );
  assert.match(region, /^<div class="[^"]*flex-col[^"]*\[container-type:size\][^"]*" data-sidebar-lists="true">/, 'the lists\' room is what the drawer measures itself by');
  assert.equal((region.match(/data-sidebar-scroll-region/g) ?? []).length, 1);
  assert.match(region, /<div[^>]*overflow-y-auto[^>]*data-sidebar-scroll-region[^>]*><div data-qa-main-bot="true"><\/div><div data-qa-bots="true"><\/div><\/div>/, 'the main bot and the Bots are inside the one scroller, one after the other');
  assert.equal((region.match(/overflow-y-auto/g) ?? []).length, 2, 'two scrollers: the Bots\' and Active\'s');
  assert.ok(region.indexOf('data-active-drawer') > region.indexOf('data-qa-bots'), 'the drawer comes after the Bots');
  const botsScroller = region.slice(region.indexOf('data-sidebar-scroll-region'), region.indexOf('data-active-drawer'));
  assert.doesNotMatch(region.slice(region.indexOf('data-active-drawer')), /data-qa-bots|data-sidebar-scroll-region/, 'and holds none of them');
  assert.doesNotMatch(botsScroller.slice(0, botsScroller.indexOf('data-qa-bots')), /data-active-/, 'nor do they hold it');
  // The scroller takes the room the drawer leaves; the drawer keeps its own height.
  assert.match(region, /<div class="[^"]*min-h-0 flex-1[^"]*"><div[^>]*data-sidebar-scroll-edge/, 'the Bots\' scroller gives way and takes what is free');
  assert.match(region, /<section class="[^"]*flex-shrink-0[^"]*"[^>]*data-active-drawer/, 'the drawer is not squeezed');
  assert.match(region, /data-sidebar-scroll-edge="hidden"/, 'the edge under the actions is hidden until something slides beneath');
  assert.match(region, /data-sidebar-scroll-end-edge="hidden"/, 'and so is the one over the drawer until rows go on beneath it');
  assert.match(region, /class="[^"]*group-last\/lists:hidden[^"]*"[^>]*data-sidebar-scroll-end-edge|data-sidebar-scroll-end-edge[^>]*class="[^"]*group-last\/lists:hidden/, 'with no drawer under the lists there is no end to mark');
  // Without a drawer the scroller is all there is.
  const alone = renderToStaticMarkup(createElement(SidebarScrollRegion, null, createElement('div', { 'data-qa-bots': true })));
  assert.equal((alone.match(/overflow-y-auto/g) ?? []).length, 1);
  assert.doesNotMatch(alone, /data-active-drawer/);
  assert.match(alone, /data-sidebar-scroll-end-edge="hidden"[^>]*><\/div><\/div><\/div>$|<\/div><\/div>$/, 'nothing follows the scroller');

  // How tall the lists are is read off their rows, not off the scroller, which is as tall as it is allowed to be.
  const { sidebarListsHeight } = await import('../../src/ui/components/sidebar/SidebarScrollRegion');
  Object.defineProperty(globalThis, 'getComputedStyle', { value: () => ({ paddingBottom: '8px' }), configurable: true });
  const rows = (...heights: number[]) => ({ children: heights.map((height) => ({ getBoundingClientRect: () => ({ height }) })) }) as unknown as HTMLElement;
  assert.equal(sidebarListsHeight(rows(52, 45.5, 300)), 406, 'the rows and the padding under them, rounded up');
  assert.equal(sidebarListsHeight(rows()), 8, 'no list: the padding alone');
  delete (globalThis as { getComputedStyle?: unknown }).getComputedStyle;

  console.log('sidebar active section: ok');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
