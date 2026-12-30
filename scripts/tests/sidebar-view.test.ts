import assert from 'node:assert/strict';
import {
  DEFAULT_SIDEBAR_VIEW,
  mostUrgentSidebarState,
  deriveSidebarSessionState,
  boardGroupBy,
  formatTaskDate,
  getProjectLabel,
  isDefaultSidebarView,
  compareTasksLatestFirst,
  formatAge,
  taskActivityAt,
  listActiveTaskFamilies,
  shownSidebarTasks,
  SIDEBAR_TASKS_SHOWN,
  listWorkspaceProjects,
  taskAttention,
  TASK_FILTERS,
  isWithinActivityWindow,
  sessionSortTime,
} from '../../src/ui/utils/sidebar-view';
import { groupTasks } from '../../src/ui/utils/task-groups';
import { sessionsWithActiveWorkflow, sessionsWithWaitingWorkflow } from '../../src/ui/utils/workflow-board';
import type { GitPullRequestSummary } from '../../src/shared/types';

// Isolated persistence: exercise the real store without the renderer bridge.
const values = new Map<string, string>();
Object.defineProperty(globalThis, 'window', { value: {}, configurable: true });
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  },
  configurable: true,
});

type StateInput = Parameters<typeof deriveSidebarSessionState>[0];
const idle: StateInput = { status: 'completed', permissionRequests: [], runtimeNotice: undefined, envMode: 'local', worktreePath: null, isDraft: false };
const pr = (state: GitPullRequestSummary['state']): GitPullRequestSummary => ({
  number: 7,
  title: 'Sidebar view options',
  state,
  url: 'https://github.com/o/r/pull/7',
});
const permission = { toolUseId: 't', toolName: 'Bash', input: {} } as unknown as StateInput['permissionRequests'][number];

// --- state derivation -------------------------------------------------------

assert.equal(deriveSidebarSessionState({ ...idle, status: 'idle', isDraft: true }, {}), null,
  'a new task nothing was sent from has no state yet');
assert.equal(deriveSidebarSessionState({ ...idle, status: 'running', permissionRequests: [permission] }, {}), 'needs-input',
  'a pending approval outranks running');
assert.equal(deriveSidebarSessionState({ ...idle, status: 'running' }, {}), 'running');
assert.equal(deriveSidebarSessionState({ ...idle, status: 'stopping' }, {}), 'running');
assert.equal(deriveSidebarSessionState({ ...idle, status: 'error', runtimeNotice: 'error' }, {}), 'needs-input', 'an unseen failure needs you');
assert.equal(deriveSidebarSessionState({ ...idle, status: 'error' }, {}), 'completed', 'a failure already looked at does not linger');
assert.equal(deriveSidebarSessionState({ ...idle, runtimeNotice: 'completed' }, {}), 'review', 'an unseen result is ready for review');
assert.equal(deriveSidebarSessionState(idle, { unread: true }), 'review', 'marked unread stays in review');
assert.equal(deriveSidebarSessionState(idle, { pullRequest: pr('open') }), 'review', 'an open PR waits on review');
assert.equal(deriveSidebarSessionState(idle, {}), 'completed');
assert.equal(deriveSidebarSessionState(idle, { pullRequest: pr('merged') }), 'completed');

const worktree: StateInput = { ...idle, envMode: 'worktree', worktreePath: '/p/.worktrees/a' };
function report0(outcome: NonNullable<StateInput['turnReport']>['outcome']): StateInput['turnReport'] {
  return { outcome, summary: 'x', reportedAt: 1 };
}
assert.equal(deriveSidebarSessionState(worktree, {}), 'review', 'a live worktree holds work not applied back yet');
assert.equal(deriveSidebarSessionState(worktree, { pullRequest: pr('merged') }), 'completed', 'a merged PR closes the loop');
assert.equal(deriveSidebarSessionState(worktree, { pullRequest: pr('closed') }), 'completed');
assert.equal(deriveSidebarSessionState(worktree, { worktreeSettled: true }), 'completed', 'a worktree with nothing left to apply is done');
assert.equal(deriveSidebarSessionState({ ...worktree, runtimeNotice: 'completed' }, { worktreeSettled: true }), 'review', 'a result you have not seen still waits on you');
assert.equal(deriveSidebarSessionState(worktree, { worktreeSettled: true, pullRequest: pr('open') }), 'review', 'an open PR still waits on you');
assert.equal(deriveSidebarSessionState({ ...worktree, worktreePath: null }, {}), 'completed',
  'applying or discarding the worktree clears it');

// --- a status set by hand (Change status) -------------------------------------
assert.equal(deriveSidebarSessionState({ ...worktree, runtimeNotice: 'completed' }, { pullRequest: pr('open'), manualStatus: 'completed' }), 'completed',
  'done by hand outranks an open PR, a live worktree and an unseen result');
assert.equal(deriveSidebarSessionState({ ...idle, runtimeNotice: 'error' }, { manualStatus: 'review' }), 'review',
  'a failure you decided to look at later moves to review');
assert.equal(deriveSidebarSessionState({ ...idle, turnReport: report0('question') }, { manualStatus: 'completed' }), 'completed',
  'a question you will not answer can be closed');
assert.equal(deriveSidebarSessionState(idle, { manualStatus: 'review' }), 'review', 'finished work can be reopened');
assert.equal(deriveSidebarSessionState({ ...idle, status: 'running' }, { manualStatus: 'completed' }), 'running', 'a run in progress outranks it');
assert.equal(deriveSidebarSessionState({ ...idle, permissionRequests: [permission] }, { manualStatus: 'completed' }), 'needs-input',
  'a pending approval still asks for you');
assert.equal(deriveSidebarSessionState({ ...idle, isDraft: true }, { manualStatus: 'review' }), null);
// A task that has run stays open, seen or not, until you close it.
assert.equal(deriveSidebarSessionState(idle, { keptOpen: true }), 'review', 'seeing the result does not close it');
assert.equal(deriveSidebarSessionState({ ...idle, turnReport: report0('nothing_to_do') }, { keptOpen: true }), 'review',
  'a turn with nothing to change waits for you too');
assert.equal(deriveSidebarSessionState(idle, { keptOpen: true, manualStatus: 'completed' }), 'completed', 'closing it by hand is what ends it');
assert.equal(deriveSidebarSessionState({ ...idle, turnReport: report0('question') }, { keptOpen: true }), 'needs-input',
  'a question still asks for you first');
assert.equal(deriveSidebarSessionState(idle, {}), 'completed', 'a task closed before this stays closed');

// --- the sidebar's Active list ----------------------------------------------
{
  type Task = { id: string; updatedAt: number; createdAt?: number; state: ReturnType<typeof deriveSidebarSessionState> };
  const task = (id: string, state: Task['state'], updatedAt: number, createdAt = updatedAt): Task => ({ id, state, updatedAt, createdAt });
  const tasks = [
    task('running', 'running', 900),
    task('review-old', 'review', 100),
    task('review-new', 'review', 500),
    task('done', 'completed', 990),
    task('parent', 'completed', 50),
    task('child-waiting', 'needs-input', 60, 20),
    task('child-done', 'completed', 70, 10),
    task('orphan', 'review', 300),
    task('draft', null, 999),
  ];
  const roots: Record<string, string> = { 'child-waiting': 'parent', 'child-done': 'parent', orphan: 'deleted-parent' };
  const families = listActiveTaskFamilies(tasks, (id) => roots[id] ?? null, (t) => t.state);
  assert.deepEqual(families.map((f) => f.root.id), ['running', 'review-new', 'orphan', 'review-old', 'parent'],
    'the task that changed last first, whatever the state; finished work and drafts stay out; a sub-task without its parent stands alone');
  assert.deepEqual(families.find((f) => f.root.id === 'parent')!.children.map((t) => t.id), ['child-done', 'child-waiting'],
    'a finished parent stays while a sub-task is open, with all its sub-tasks, the one that changed last first');

  // The order goes by when a task last changed, the time its row shows, not by when it was made.
  const changed = [
    task('old-but-busy', 'running', 999, 100),
    task('new-and-quiet', 'review', 300, 300),
    task('middle', 'review', 250, 200),
  ];
  const order = (list: Task[], rootsOf: Record<string, string> = {}) =>
    listActiveTaskFamilies(list, (id) => rootsOf[id] ?? null, (t) => t.state).map((f) => f.root.id);
  assert.deepEqual(order(changed), ['old-but-busy', 'new-and-quiet', 'middle'], 'work in an old task lifts it over a newer one that has been quiet');
  // A family stays together and stands where the member that changed last does.
  const withSubs = [...changed, task('busy-sub', 'running', 400, 50), task('quiet-sub', 'review', 120, 240)];
  const subRoots = { 'busy-sub': 'middle', 'quiet-sub': 'middle' };
  const grouped = listActiveTaskFamilies(withSubs, (id) => (subRoots as Record<string, string>)[id] ?? null, (t) => t.state);
  assert.deepEqual(grouped.map((f) => f.root.id), ['old-but-busy', 'middle', 'new-and-quiet'], 'work in a sub-task brings its whole family up, past a task that changed after the parent did');
  assert.deepEqual(grouped[1].children.map((t) => t.id), ['busy-sub', 'quiet-sub'], 'the family is not split, and its sub-tasks are in the same order');
  // Changed at the same moment: the one made later first, then by id; whichever way they come in.
  const tied = [task('b', 'review', 500, 200), task('a', 'review', 500, 200), task('c', 'running', 500, 300), task('top', 'review', 900, 50)];
  assert.deepEqual(order(tied), ['top', 'c', 'a', 'b']);
  assert.deepEqual(order([...tied].reverse()), ['top', 'c', 'a', 'b'], 'the same order from the other way round');
  assert.deepEqual([...tied].sort(compareTasksLatestFirst).map((t) => t.id), ['top', 'c', 'a', 'b']);
  assert.deepEqual([...tied].reverse().sort(compareTasksLatestFirst).map((t) => t.id), ['top', 'c', 'a', 'b']);
  // Two families whose latest members changed at the same moment keep one order too.
  const tiedFamilies = [task('p2', 'completed', 10, 10), task('s2', 'running', 700, 20), task('p1', 'completed', 10, 10), task('s1', 'running', 700, 30)];
  const tiedRoots = { s1: 'p1', s2: 'p2' };
  assert.deepEqual(order(tiedFamilies, tiedRoots), ['p1', 'p2']);
  assert.deepEqual(order([...tiedFamilies].reverse(), tiedRoots), ['p1', 'p2']);

  // The time a row shows and the time lists order by are one: a last change that is a real
  // time; else when the task was made; else none, and such a task stands last.
  assert.equal(taskActivityAt({ updatedAt: 500, createdAt: 900 }), 500);
  for (const noTime of [Number.NaN, 0, -5, Number.POSITIVE_INFINITY, undefined, null, '500']) {
    assert.equal(taskActivityAt({ updatedAt: noTime as number, createdAt: 900 }), 900, `last change ${String(noTime)}: goes by when it was made`);
    assert.equal(taskActivityAt({ updatedAt: noTime as number }), 0, `last change ${String(noTime)} and no creation time: no time`);
  }
  const patchy = [
    { id: 'zero', updatedAt: 0 },
    { id: 'only-made', updatedAt: Number.NaN, createdAt: 250 },
    { id: 'late', updatedAt: 300, createdAt: 1 },
    { id: 'nothing-b', updatedAt: undefined as unknown as number },
    { id: 'early', updatedAt: 200, createdAt: 999 },
    { id: 'nothing-a', updatedAt: null as unknown as number },
  ];
  assert.deepEqual([...patchy].sort(compareTasksLatestFirst).map((t) => t.id), ['late', 'only-made', 'early', 'nothing-a', 'nothing-b', 'zero'],
    'a task with no last change goes by when it was made; ones with no time at all stand last, by id');
  assert.deepEqual([...patchy].reverse().sort(compareTasksLatestFirst).map((t) => t.id), ['late', 'only-made', 'early', 'nothing-a', 'nothing-b', 'zero']);
  // So down any list the ages the rows show never get younger, whatever the creation times are.
  const clock = 10_000_000_000;
  const minutes = (n: number) => clock - n * 60_000;
  const mixed = [
    { id: 'made-last', updatedAt: minutes(120), createdAt: minutes(121) },
    { id: 'made-first-ran-again', updatedAt: minutes(16), createdAt: minutes(9000) },
    { id: 'seven-hours', updatedAt: minutes(420), createdAt: minutes(500) },
    { id: 'ran-again-too', updatedAt: minutes(17), createdAt: minutes(7000) },
  ].sort(compareTasksLatestFirst);
  assert.deepEqual(mixed.map((t) => formatAge(taskActivityAt(t), clock)), ['16m', '17m', '2h', '7h']);

  // A list shows its first five; the rest wait behind Show more.
  assert.equal(SIDEBAR_TASKS_SHOWN, 5);
  const numbered = (count: number) => Array.from({ length: count }, (_, index) => index + 1);
  assert.deepEqual(shownSidebarTasks([], false), { shown: [], hidden: [] });
  assert.deepEqual(shownSidebarTasks(numbered(3), false), { shown: [1, 2, 3], hidden: [] });
  assert.deepEqual(shownSidebarTasks(numbered(5), false), { shown: [1, 2, 3, 4, 5], hidden: [] }, 'five tasks all show');
  assert.deepEqual(shownSidebarTasks(numbered(6), false), { shown: [1, 2, 3, 4, 5], hidden: [6] }, 'the sixth is held back');
  assert.deepEqual(shownSidebarTasks(numbered(8), true), { shown: numbered(8), hidden: [] }, 'after Show more, all of them');
}

// --- the agent's own report of how its turn ended ---------------------------
const report = report0;
assert.equal(deriveSidebarSessionState({ ...idle, turnReport: report('question') }, {}), 'needs-input',
  'a question waits on you, seen or not');
assert.equal(deriveSidebarSessionState({ ...idle, runtimeNotice: 'completed', turnReport: report('blocked') }, {}), 'needs-input',
  'a blocker outranks an unseen result');
assert.equal(deriveSidebarSessionState({ ...idle, status: 'running', turnReport: report('question') }, {}), 'running',
  'a run in progress outranks the last report');
assert.equal(deriveSidebarSessionState({ ...idle, runtimeNotice: 'error', turnReport: report('nothing_to_do') }, {}), 'needs-input',
  'an unseen failure is a failure whatever was reported');
const task = { taskId: 't', description: 'tests', taskType: 'local_bash' };
assert.equal(deriveSidebarSessionState({ ...idle, turnReport: report('in_progress'), backgroundTasks: [task] }, {}), 'running',
  'work still going in the background needs nothing from you');
assert.equal(deriveSidebarSessionState({ ...idle, turnReport: report('in_progress'), backgroundTasks: [] }, {}), 'completed',
  'a stored report outlives its tasks (restart, runner gone): nothing is running any more');
assert.equal(deriveSidebarSessionState({ ...idle, runtimeNotice: 'completed', turnReport: report('in_progress') }, {}), 'review',
  'with no task left, the run status decides');

// --- a workflow the task started ---------------------------------------------
assert.equal(deriveSidebarSessionState({ ...idle, runtimeNotice: 'completed' }, { workflowRunning: true, keptOpen: true }), 'running',
  'the turn that started a workflow has ended, the workflow has not');
assert.equal(deriveSidebarSessionState({ ...idle, runtimeNotice: 'completed' }, { workflowRunning: false, keptOpen: true }), 'review',
  'once the workflow is over the task waits on you again');
assert.equal(deriveSidebarSessionState({ ...idle, permissionRequests: [permission] }, { workflowRunning: true }), 'needs-input',
  'an approval still outranks it');
assert.equal(deriveSidebarSessionState({ ...idle, turnReport: report('question') }, { workflowRunning: true }), 'needs-input',
  'so does a question from the agent');
assert.equal(deriveSidebarSessionState(idle, { workflowRunning: true, manualStatus: 'completed' }), 'running',
  'a workflow resumed on its board runs again, whatever was set by hand while it waited');
assert.equal(deriveSidebarSessionState({ ...idle, runtimeNotice: 'error' }, { workflowRunning: true, manualStatus: 'completed' }), 'needs-input',
  'and an unseen failure still comes first');
assert.equal(deriveSidebarSessionState(idle, { workflowRunning: false, manualStatus: 'completed' }), 'completed',
  'a workflow that is over leaves the hand-set status alone');
assert.deepEqual(
  sessionsWithActiveWorkflow({
    a: { status: 'running', parent: { sessionId: 's2', toolUseId: null, provider: 'claude' } },
    b: { status: 'planning', parent: { sessionId: 's1', toolUseId: null, provider: 'claude' } },
    c: { status: 'cancelling', parent: { sessionId: 's2', toolUseId: null, provider: 'claude' } },
    d: { status: 'needs_input', parent: { sessionId: 's3', toolUseId: null, provider: 'claude' } },
    e: { status: 'succeeded', parent: { sessionId: 's4', toolUseId: null, provider: 'claude' } },
    f: { status: 'running', parent: null },
  }),
  ['s1', 's2'],
  'only runs still going count, once per task; one waiting on you or finished does not',
);
// --- a workflow the task prepared, waiting to be started -------------------------
assert.equal(deriveSidebarSessionState({ ...idle, runtimeNotice: 'completed' }, { workflowWaiting: true }), 'needs-input',
  'the turn ended, and the next thing to do is yours: start the workflow or call it off');
assert.equal(deriveSidebarSessionState(idle, { workflowWaiting: true, keptOpen: true }), 'needs-input',
  'also once you have looked at it, for as long as the task is open');
assert.equal(deriveSidebarSessionState(idle, { workflowWaiting: true }), 'completed',
  'a workflow left unanswered on a task you closed does not bring the task back');
assert.equal(deriveSidebarSessionState(idle, { workflowWaiting: true, keptOpen: true, manualStatus: 'completed' }), 'completed',
  'a status set by hand still wins');
assert.equal(deriveSidebarSessionState({ ...idle, status: 'running' }, { workflowWaiting: true }), 'running',
  'while the task works on, it is running');
assert.deepEqual(
  sessionsWithWaitingWorkflow({
    a: { status: 'awaiting_confirmation', parent: { sessionId: 's2', toolUseId: null, provider: 'claude' } },
    b: { status: 'awaiting_confirmation', parent: { sessionId: 's1', toolUseId: null, provider: 'claude' } },
    c: { status: 'needs_input', parent: { sessionId: 's3', toolUseId: null, provider: 'claude' } },
    d: { status: 'running', parent: { sessionId: 's4', toolUseId: null, provider: 'claude' } },
    e: { status: 'awaiting_confirmation', parent: null },
  }),
  ['s1', 's2'],
  'only runs that wait to be started, and only those a task started',
);
assert.equal(deriveSidebarSessionState({ ...idle, runtimeNotice: 'completed', turnReport: report('nothing_to_do') }, {}), 'completed',
  'a turn with nothing to change has no result to review');
assert.equal(deriveSidebarSessionState({ ...idle, turnReport: report('nothing_to_do') }, { unread: true }), 'review',
  'marked unread still means review');
assert.equal(deriveSidebarSessionState({ ...idle, turnReport: report('nothing_to_do') }, { pullRequest: pr('open') }), 'review',
  'an open PR from earlier work still waits on review');
assert.equal(deriveSidebarSessionState({ ...idle, runtimeNotice: 'completed', turnReport: null }, {}), 'review',
  'no report: the run status decides, as before');

// --- filters and sorting ----------------------------------------------------

const now = Date.UTC(2026, 8, 28, 12);
const day = 24 * 60 * 60 * 1000;
assert.equal(isWithinActivityWindow({ updatedAt: now - 3 * day }, 'all', now), true);
assert.equal(isWithinActivityWindow({ updatedAt: now - 3 * day }, '7d', now), true);
assert.equal(isWithinActivityWindow({ updatedAt: now - 3 * day }, '1d', now), false);
assert.equal(isWithinActivityWindow({ updatedAt: now - 31 * day }, '30d', now), false);

assert.equal(sessionSortTime({ updatedAt: 20, createdAt: 10 }, 'updated'), 20);
assert.equal(sessionSortTime({ updatedAt: 20, createdAt: 10 }, 'created'), 10);
assert.equal(sessionSortTime({ updatedAt: 20 }, 'created'), 20, 'sessions without a creation time fall back');

assert.equal(isDefaultSidebarView(DEFAULT_SIDEBAR_VIEW), true);
assert.equal(DEFAULT_SIDEBAR_VIEW.groupBy, 'state');
assert.equal(DEFAULT_SIDEBAR_VIEW.sortBy, 'state');
assert.equal(isDefaultSidebarView({ ...DEFAULT_SIDEBAR_VIEW, groupBy: 'project' }), false);
assert.equal(isDefaultSidebarView({ ...DEFAULT_SIDEBAR_VIEW, layout: 'board' }), false);
assert.equal(isDefaultSidebarView({ ...DEFAULT_SIDEBAR_VIEW, properties: ['date'] }), false);
assert.equal(isDefaultSidebarView({ ...DEFAULT_SIDEBAR_VIEW, properties: [...DEFAULT_SIDEBAR_VIEW.properties] }), true);
assert.equal(isDefaultSidebarView({ ...DEFAULT_SIDEBAR_VIEW, project: '/p' }), true, 'the project is where the page is, not how it is drawn');

// A conversation stands where the most urgent of its tasks does.
assert.equal(mostUrgentSidebarState('completed', ['review', 'running', 'completed']), 'running');
assert.equal(mostUrgentSidebarState('running', ['needs-input']), 'needs-input');
assert.equal(mostUrgentSidebarState('needs-input', ['completed']), 'needs-input', 'its own wait counts too');
assert.equal(mostUrgentSidebarState('review', [null, 'completed']), 'review', 'a task still a draft does not count');
assert.equal(mostUrgentSidebarState('completed', ['completed']), 'completed', 'done only when all of it is');

// What a waiting task wants, in one line.
const attentionOf = (session: Partial<Parameters<typeof taskAttention>[0]>) =>
  taskAttention({ permissionRequests: [], ...session } as Parameters<typeof taskAttention>[0]);
const ask = (input: unknown) => [{ sessionId: 's', toolUseId: 't', toolName: 'Bash', input }] as never;
assert.deepEqual(attentionOf({ permissionRequests: ask({ command: 'ls\nrm' }) }), { text: 'Run ls', tone: 'warning' });
assert.deepEqual(attentionOf({ permissionRequests: ask({ questions: [{ question: 'Which one?' }] }) }), { text: 'Which one?', tone: 'warning' });
assert.deepEqual(attentionOf({ permissionRequests: ask({}) }), { text: 'Allow Bash', tone: 'warning' });
assert.deepEqual(attentionOf({ runtimeNotice: 'error' }), { text: 'Stopped with an error', tone: 'error' });
assert.deepEqual(attentionOf({ runtimeNotice: 'error', lastTurnError: '\nOut of credits\nmore' }), { text: 'Out of credits', tone: 'error' });
assert.equal(attentionOf({ runtimeNotice: 'completed' }), null);

// List dates: an age within a day, then a calendar date.
const dateNow = new Date(2026, 10, 4, 12).getTime();
assert.equal(formatTaskDate(dateNow - 10_000, dateNow), 'now');
assert.equal(formatTaskDate(dateNow - 5 * 60_000, dateNow), '5m');
assert.equal(formatTaskDate(dateNow - 3 * 3_600_000, dateNow), '3h');
assert.equal(formatTaskDate(new Date(2026, 9, 31, 12).getTime(), dateNow), 'Oct 31');
assert.equal(formatTaskDate(new Date(2025, 9, 31, 12).getTime(), dateNow), 'Oct 2025');

// The Project filter's list: projects with tasks, newest first, plus the one just picked.
const workspaceTask = (extra: Record<string, unknown>) => ({ updatedAt: 1, ...extra }) as never;
assert.deepEqual(
  listWorkspaceProjects(
    [
      workspaceTask({ cwd: '/old', updatedAt: 1 }),
      workspaceTask({ cwd: '/new', updatedAt: 3 }),
      workspaceTask({ cwd: '/new/.worktrees/x', projectCwd: '/old', updatedAt: 2 }),
      workspaceTask({ cwd: '/hidden', hiddenFromThreads: true }),
      workspaceTask({ cwd: '/dm', scope: 'dm' }),
      workspaceTask({ cwd: '/chat', isChat: true }),
      workspaceTask({ cwd: '/draft', isDraft: true }),
    ],
    '/picked'
  ),
  ['/new', '/old', '/picked'],
);
assert.equal(getProjectLabel('/projects/coworker/'), 'coworker');
assert.deepEqual(TASK_FILTERS.map((filter) => filter.id), ['all', 'needs-input', 'running', 'review', 'completed']);

// Grouping: every way keeps the order it was given inside each group.
const groupingTask = (id: string, extra: Record<string, unknown> = {}) =>
  ({ id, provider: 'claude', projectCwd: '/p/a', cwd: '/p/a', updatedAt: 100, ...extra }) as never;
const groupingContext = {
  sortBy: 'updated' as const,
  now: new Date(2026, 10, 4, 12).getTime(),
  stateOf: (task: { id: string }) => (task.id === 'b' ? 'running' as const : 'completed' as const),
  pullRequestOf: (task: { id: string }) => (task.id === 'a' ? 'merged' as const : task.id === 'b' ? 'open' as const : null),
  providerLabel: (provider: string) => provider.toUpperCase(),
};
const taskA = groupingTask('a', { updatedAt: groupingContext.now - 1000 });
const taskB = groupingTask('b', { provider: 'codex', projectCwd: '/p/b', updatedAt: groupingContext.now });
const taskC = groupingTask('c', { isChat: true, cwd: '/chats/1', updatedAt: new Date(2026, 8, 1).getTime() });
const groupKeys = (by: Parameters<typeof groupTasks>[1], sub: Parameters<typeof groupTasks>[2] = 'none', extra = {}) =>
  groupTasks([taskA, taskB, taskC], by, sub, { ...groupingContext, ...extra } as never);
assert.deepEqual(groupKeys('none').map((group) => group.key), ['all']);
assert.deepEqual(groupKeys('state').map((group) => group.key), ['state:running', 'state:completed']);
assert.deepEqual(
  groupKeys('state', 'none', { showEmptyGroups: true }).map((group) => group.key),
  ['state:needs-input', 'state:running', 'state:review', 'state:completed']
);
assert.deepEqual(groupKeys('project').map((group) => group.key), ['/p/b', '/p/a', 'no-project'], 'newest project first, no project last');
assert.deepEqual(groupKeys('agent').map((group) => group.label), ['CLAUDE', 'CODEX']);
assert.deepEqual(groupKeys('pull-request').map((group) => group.key), ['pull-request:open', 'pull-request:merged', 'pull-request:none']);
assert.deepEqual(groupKeys('date').map((group) => group.label), ['Today', 'September'], 'newest first');
assert.deepEqual(groupKeys('state', 'state')[0].subgroups, undefined, 'a subgroup the same as its group is none');
assert.deepEqual(groupKeys('none', 'state')[0].subgroups, undefined);
assert.deepEqual(
  groupKeys('state', 'agent', { showEmptyGroups: true })[3].subgroups?.map((group) => [group.key, group.tasks.map((task) => task.id)]),
  [['agent:claude', ['a', 'c']]]
);
assert.equal(boardGroupBy('none'), 'state', 'a board always has columns');
assert.equal(boardGroupBy('agent'), 'agent');

// --- store ------------------------------------------------------------------

async function main() {
  const { useSidebarViewStore } = await import('../../src/ui/store/useSidebarViewStore');
  const store = useSidebarViewStore;

  store.getState().setOption('groupBy', 'date');
  store.getState().toggleStateView();
  assert.equal(store.getState().groupBy, 'state', 'the shortcut switches to Group by State');
  store.getState().toggleStateView();
  assert.equal(store.getState().groupBy, 'date', 'pressing it again restores the previous grouping');
  store.getState().setOption('groupBy', 'state');
  useSidebarViewStore.setState({ previousGroupBy: 'state' });
  store.getState().toggleStateView();
  assert.equal(store.getState().groupBy, 'none', 'from a state view with nothing to return to, the shortcut still leaves it');

  store.getState().setOption('status', 'archived');
  store.getState().setOption('project', '/p');
  store.getState().reset();
  assert.equal(store.getState().status, 'active');
  assert.equal(store.getState().groupBy, 'state');
  assert.equal(store.getState().project, '/p', 'resetting how the page is drawn keeps the project it shows');
  store.getState().setOption('project', null);

  // The old defaults make way for the flat list once; other choices stay.
  const migrate = store.persist.getOptions().migrate!;
  const migrated = async (saved: unknown, version: number) => (await migrate(saved, version)) as Partial<ReturnType<typeof store.getState>>;
  const moved = await migrated({ groupBy: 'state', sortBy: 'updated', status: 'all' }, 2);
  assert.equal(moved.groupBy, 'none');
  assert.equal(moved.sortBy, 'state');
  assert.equal(moved.status, 'all');
  assert.equal((await migrated({ groupBy: 'project' }, 1)).groupBy, 'none', 'the default before that moves too');
  const chosen = await migrated({ groupBy: 'project', sortBy: 'created' }, 2);
  assert.equal(chosen.groupBy, 'project', 'a choice made since stays');
  assert.equal(chosen.sortBy, 'created');
  assert.equal((await migrated({ groupBy: 'date' }, 1)).groupBy, 'date');
  assert.equal((await migrated({ groupBy: 'state', sortBy: 'updated' }, 3)).groupBy, 'state', 'and it happens only once');
  assert.equal(store.persist.getOptions().version, 3);

  store.getState().setTaskFilter('running');
  assert.equal(store.getState().taskFilter, 'running');
  assert.equal('taskFilter' in (store.persist.getOptions().partialize!(store.getState()) as object), false, 'a restart starts from everything');
  store.getState().setTaskFilter('all');

  // A fold made over a wait holds until another wait.
  store.getState().foldSubSessions('sub-sessions:p', ['c1:10']);
  assert.equal(store.getState().collapsedGroups.has('sub-sessions:p'), true);
  assert.equal(store.getState().dismissedWaits.has('c1:10'), true);
  store.getState().foldSubSessions('sub-sessions:p', []);
  assert.equal(store.getState().collapsedGroups.has('sub-sessions:p'), true, 'folding again keeps it folded');

  // Unknown or stale persisted values fall back instead of breaking the list.
  const merge = store.persist.getOptions().merge!;
  const flat = merge({ groupBy: 'none' }, store.getState());
  assert.equal(flat.groupBy, 'none', 'keep an existing flat list');
  const beforeBot = store.getState();
  store.setState({ groupBy: 'bot', subGroupBy: 'state', layout: 'board', project: '/p', properties: ['date'] });
  store.getState().toggleBotFilter('bot-a');
  store.getState().toggleBotFilter(null);
  const persisted = store.persist.getOptions().partialize!(store.getState());
  assert.equal('botFilter' in persisted, false);
  const restored = merge(persisted, beforeBot);
  assert.deepEqual([restored.layout, restored.groupBy, restored.subGroupBy, restored.project, restored.properties, restored.botFilter],
    ['board', 'bot', 'state', '/p', ['date'], []]);
  store.setState(beforeBot);
  const merged = merge(
    { status: 'bogus', groupBy: 'state', activity: '7d', showPullRequests: 'yes', project: '' },
    store.getState()
  ) as ReturnType<typeof store.getState>;
  assert.equal(merged.status, 'active');
  assert.equal(merged.groupBy, 'state');
  assert.equal(merged.activity, '7d');
  assert.equal(merged.properties.includes('pull-requests'), true);
  assert.equal(merged.layout, 'list');
  const oldPrChoice = merge({ showPullRequests: false }, store.getState()) as ReturnType<typeof store.getState>;
  assert.equal(oldPrChoice.properties.includes('pull-requests'), false, 'an earlier choice to hide PR status carries over');
  const savedLook = merge(
    { layout: 'board', subGroupBy: 'agent', properties: ['date', 'bogus'], showSubSessions: false },
    store.getState()
  ) as ReturnType<typeof store.getState>;
  assert.equal(savedLook.layout, 'board');
  assert.equal(savedLook.subGroupBy, 'agent');
  assert.deepEqual(savedLook.properties, ['date']);
  assert.equal(savedLook.showSubSessions, false);
  assert.equal(merged.project, null);

  // --- reading the workflows a window missed ------------------------------------
  {
    const { mock } = await import('node:test');
    mock.timers.enable({ apis: ['setTimeout'] });
    let calls = 0;
    const going = { id: 'wf', revision: 1, status: 'running', parent: { sessionId: 's9', toolUseId: null, provider: 'claude' } };
    (globalThis as unknown as { window: { electron: unknown } }).window.electron = {
      workflows: { list: async () => { calls += 1; if (calls === 1) throw new Error('not ready'); return [going]; } },
    };
    const { useWorkflowStore } = await import('../../src/ui/store/useWorkflowStore');
    await useWorkflowStore.getState().load();
    assert.equal(useWorkflowStore.getState().loaded, false);
    assert.equal(calls, 1);
    mock.timers.tick(2_000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(calls, 2, 'a failed read is tried again without a workflow event');
    assert.equal(useWorkflowStore.getState().loaded, true);
    assert.deepEqual(sessionsWithActiveWorkflow(useWorkflowStore.getState().runs), ['s9'],
      'so a workflow that started before the window opened still shows as running');
    mock.timers.reset();
  }

  console.log('sidebar-view tests passed');
}

void main();
