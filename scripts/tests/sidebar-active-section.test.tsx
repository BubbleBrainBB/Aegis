// The sidebar's Active section (Named bots canvas, Round 8 · 8a): shown only
// while a task no bot looks after still runs, waits on the user or has a
// result to look at; hidden as a whole otherwise. Its heading folds the list
// like the Bots heading, and the fold is remembered.
import assert from 'node:assert/strict';
import Module from 'node:module';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SessionView } from '../../src/ui/types';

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

  const { ActiveSection, SidebarActiveSection, listUnownedActiveFamilies, loadSidebarOwnership, sidebarOwnershipReady, unownedSidebarTasks } = await import('../../src/ui/components/sidebar/SidebarActiveTasks');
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

  // --- heading and fold -------------------------------------------------------
  const list = createElement('div', { 'data-qa-list': true }, 'rows');
  const expanded = renderToStaticMarkup(createElement(ActiveSection, { collapsed: false, onToggle: () => {} }, list));
  assert.match(expanded, /data-active-heading/);
  assert.match(expanded, /<button[^>]*data-active-toggle[^>]*aria-expanded="true"[^>]*aria-controls="sidebar-active-list"[^>]*aria-label="Collapse Active"/);
  assert.match(expanded, />Active<svg/, 'the heading reads Active, with the chevron right after it');
  assert.match(expanded, /rotate-90 opacity-60/, 'expanded: the chevron points down, dimmed until hover, as on Bots');
  assert.match(expanded, /id="sidebar-active-list"/);
  assert.match(expanded, /data-sidebar-scroll-region/);
  assert.match(expanded, /data-qa-list/, 'expanded: the list shows');

  const collapsed = renderToStaticMarkup(createElement(ActiveSection, { collapsed: true, onToggle: () => {} }, list));
  assert.match(collapsed, /data-active-heading/, 'collapsed: the heading stays');
  assert.match(collapsed, /aria-expanded="false"/);
  assert.match(collapsed, /aria-label="Expand Active"/);
  assert.doesNotMatch(collapsed, /aria-controls=/);
  assert.doesNotMatch(collapsed, /rotate-90/, 'collapsed: the chevron points right');
  assert.doesNotMatch(collapsed, /data-qa-list|sidebar-active-list|data-sidebar-scroll-region/, 'collapsed: only the list is hidden');
  assert.equal(collapsed.replace(/<[^>]*>/g, ''), 'Active', 'collapsed: the heading reads only Active, no count or label');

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

  console.log('sidebar active section: ok');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
