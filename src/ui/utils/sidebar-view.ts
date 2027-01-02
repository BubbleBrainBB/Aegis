import type { ManualTaskStatus } from '../../shared/session-organization';
import type { GitPullRequestSummary } from '../../shared/types';
import { turnReportNeedsUser, turnReportTitle } from '../../shared/turn-report';
import type { SessionView } from '../types';

export type SidebarStatusFilter = 'active' | 'archived' | 'all';
export type SidebarActivityWindow = '1d' | '7d' | '30d' | 'all';
export type SidebarGroupBy = 'none' | 'state' | 'project' | 'bot' | 'agent' | 'pull-request' | 'date';
export type TaskLayout = 'list' | 'board';
export type TaskProperty = 'summary' | 'pull-requests' | 'project' | 'agent' | 'date';
export type SidebarSortBy = 'state' | 'updated' | 'created';

export interface SidebarViewOptions {
  layout: TaskLayout;
  status: SidebarStatusFilter;
  /** Project root to show alone, or null for every project. */
  project: string | null;
  /** How far back completed tasks are listed; tasks still open always are. */
  activity: SidebarActivityWindow;
  /** On a board, No grouping falls back to columns by state (see boardGroupBy). */
  groupBy: SidebarGroupBy;
  subGroupBy: SidebarGroupBy;
  sortBy: SidebarSortBy;
  showSubSessions: boolean;
  showEmptyGroups: boolean;
  properties: readonly TaskProperty[];
}

export const TASK_PROPERTY_LABELS: Record<TaskProperty, string> = {
  summary: 'Summary',
  'pull-requests': 'Pull requests',
  project: 'Project',
  agent: 'Agent',
  date: 'Date',
};

export const DEFAULT_SIDEBAR_VIEW: SidebarViewOptions = {
  layout: 'list',
  status: 'active',
  project: null,
  activity: 'all',
  groupBy: 'state',
  subGroupBy: 'none',
  sortBy: 'state',
  showSubSessions: true,
  showEmptyGroups: false,
  properties: Object.keys(TASK_PROPERTY_LABELS) as TaskProperty[],
};

/** A board always has columns. */
export function boardGroupBy(groupBy: SidebarGroupBy): SidebarGroupBy {
  return groupBy === 'none' ? 'state' : groupBy;
}

export const SIDEBAR_STATUS_LABELS: Record<SidebarStatusFilter, string> = {
  active: 'Active',
  archived: 'Archived',
  all: 'All',
};

export const SIDEBAR_ACTIVITY_LABELS: Record<SidebarActivityWindow, string> = {
  all: 'All',
  '30d': 'Past month',
  '7d': 'Past week',
  '1d': 'Past day',
};

export const SIDEBAR_GROUP_LABELS: Record<SidebarGroupBy, string> = {
  none: 'No grouping',
  state: 'State',
  bot: 'Bot',
  project: 'Project',
  agent: 'Agent',
  'pull-request': 'Pull request',
  date: 'Date',
};

export const SIDEBAR_SORT_LABELS: Record<SidebarSortBy, string> = {
  state: 'State',
  updated: 'Last activity',
  created: 'Created',
};

const ACTIVITY_WINDOW_MS: Record<Exclude<SidebarActivityWindow, 'all'>, number> = {
  '1d': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
};

/** The project is where the page is (the sidebar picks it), not how it is drawn. */
export function isDefaultSidebarView(options: SidebarViewOptions): boolean {
  return (Object.keys(DEFAULT_SIDEBAR_VIEW) as (keyof SidebarViewOptions)[]).every((key) => {
    if (key === 'project') return true;
    if (key === 'properties') {
      return options.properties.length === DEFAULT_SIDEBAR_VIEW.properties.length;
    }
    return options[key] === DEFAULT_SIDEBAR_VIEW[key];
  });
}

export function isWithinActivityWindow(
  session: Pick<SessionView, 'updatedAt'>,
  activity: SidebarActivityWindow,
  now: number
): boolean {
  if (activity === 'all') return true;
  return now - session.updatedAt <= ACTIVITY_WINDOW_MS[activity];
}

export function sessionSortTime(session: Pick<SessionView, 'updatedAt' | 'createdAt'>, sortBy: SidebarSortBy): number {
  return sortBy === 'created' ? session.createdAt ?? session.updatedAt : session.updatedAt;
}

/**
 * Where a session stands, most urgent first. Derived on every render: reading
 * a result or merging its PR is what moves it on, unless you set it by hand.
 */
export type SidebarSessionState = 'needs-input' | 'running' | 'review' | 'completed';

export const SIDEBAR_STATE_ORDER: SidebarSessionState[] = ['needs-input', 'running', 'review', 'completed'];

export const SIDEBAR_STATE_LABELS: Record<SidebarSessionState, string> = {
  'needs-input': 'Needs input',
  running: 'Running',
  review: 'Ready for review',
  completed: 'Completed',
};

/** The short word on a task that waits on the user, where there is room for one beside its icon. */
export const NEEDS_YOU_LABEL = 'Needs you';

export type TaskFilter = 'all' | SidebarSessionState;

export const TASK_FILTERS: ReadonlyArray<{ id: TaskFilter; label: string }> = [
  { id: 'all', label: 'All' },
  ...SIDEBAR_STATE_ORDER.map((state) => ({ id: state, label: SIDEBAR_STATE_LABELS[state] })),
];

/** What the sidebar's Active list holds: everything not finished. */
const ACTIVE_STATES: ReadonlySet<SidebarSessionState> = new Set(['needs-input', 'review', 'running']);

/** Whether a task in this state still has work going or waiting: what the sidebar lists. */
export function isActiveTaskState(state: SidebarSessionState | null): boolean {
  return state !== null && ACTIVE_STATES.has(state);
}

/** A task with the sub-tasks it started, listed together. */
export interface TaskFamily<T> {
  root: T;
  children: T[];
}

/** How many tasks a sidebar list shows until its Show more is clicked: a bot's tasks, and Active. */
export const SIDEBAR_TASKS_SHOWN = 5;

/** A time a row can show and a list can order by: a finite number above zero. */
function validTime(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

/**
 * When a task last changed: the time its row shows as an age ("16m"), and the
 * one the sidebar's lists order by, so a row never stands where its age does
 * not put it. Rows and lists both read it here. A task whose last change is
 * not known (old data, a list from another device that left it out) goes by when
 * it was made; one with neither has no time (0), shows none and stands last.
 */
export function taskActivityAt(task: Pick<SessionView, 'updatedAt' | 'createdAt'>): number {
  return validTime(task.updatedAt) ?? validTime(task.createdAt) ?? 0;
}

/**
 * The task that changed last first. Tasks that changed at the same moment go
 * by when they were made, the newer first, and then by id, so they keep one
 * order between them however the sessions arrive.
 */
export function compareTasksLatestFirst(
  left: Pick<SessionView, 'id' | 'createdAt' | 'updatedAt'>,
  right: Pick<SessionView, 'id' | 'createdAt' | 'updatedAt'>
): number {
  const later = taskActivityAt(right) - taskActivityAt(left);
  if (later !== 0) return later;
  const newer = (validTime(right.createdAt) ?? 0) - (validTime(left.createdAt) ?? 0);
  if (newer !== 0) return newer;
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

/** What a sidebar list shows and what its Show more holds back: all show once it was clicked, else the first few of a list already in order. */
export function shownSidebarTasks<T>(tasks: readonly T[], allShown: boolean): { shown: readonly T[]; hidden: readonly T[] } {
  if (allShown || tasks.length <= SIDEBAR_TASKS_SHOWN) return { shown: tasks, hidden: [] };
  return { shown: tasks.slice(0, SIDEBAR_TASKS_SHOWN), hidden: tasks.slice(SIDEBAR_TASKS_SHOWN) };
}

/**
 * The sidebar's Active list: every task that is not finished, with its family.
 * Sub-tasks belong to the task that started them, so while any of them is
 * unfinished the whole family shows, finished members too. The one that
 * changed last first, as under a bot and as the age on each row says: a
 * family stays together and stands where the member that changed last does,
 * so work in a sub-task brings its family up, and its sub-tasks are in that
 * order too. The row's icon says what it needs.
 */
export function listActiveTaskFamilies<T extends Pick<SessionView, 'id' | 'updatedAt' | 'createdAt'>>(
  tasks: readonly T[],
  rootOf: (id: string) => string | null,
  stateOf: (task: T) => SidebarSessionState | null
): TaskFamily<T>[] {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const families = new Map<string, TaskFamily<T>>();
  for (const task of tasks) {
    const root = rootOf(task.id);
    if (root && byId.has(root)) continue;
    families.set(task.id, { root: task, children: [] });
  }
  for (const task of tasks) {
    const root = rootOf(task.id);
    if (root && byId.has(root)) families.get(root)!.children.push(task);
  }
  const listed = [...families.values()].flatMap((family) => {
    const members = [family.root, ...family.children];
    if (!members.some((task) => ACTIVE_STATES.has(stateOf(task) as SidebarSessionState))) return [];
    family.children.sort(compareTasksLatestFirst);
    return [{ family, latest: Math.max(...members.map(taskActivityAt)) }];
  });
  return listed
    .sort((left, right) => right.latest - left.latest || compareTasksLatestFirst(left.family.root, right.family.root))
    .map((entry) => entry.family);
}

/** Where a conversation stands with the tasks it started: the most urgent of them all. */
export function mostUrgentSidebarState(
  own: SidebarSessionState,
  tasks: readonly (SidebarSessionState | null)[]
): SidebarSessionState {
  return SIDEBAR_STATE_ORDER.find((state) => state === own || tasks.includes(state)) ?? own;
}

/** Null while the session is still a draft: nothing has been sent, so there is no state yet. */
export function deriveSidebarSessionState(
  session: Pick<
    SessionView,
    'status' | 'permissionRequests' | 'runtimeNotice' | 'envMode' | 'worktreePath' | 'isDraft'
  > & Partial<Pick<SessionView, 'turnReport' | 'backgroundTasks' | 'codexAttention'>>,
  context: {
    unread?: boolean;
    pullRequest?: GitPullRequestSummary | null;
    worktreeSettled?: boolean;
    /** Set by hand from the Change status menu; it outranks everything the last run left behind. */
    manualStatus?: ManualTaskStatus | null;
    /** It has run since you last closed it: seen or not, it waits for you to close it. */
    keptOpen?: boolean;
    /** A workflow it started is still going: its agents work on after the turn that started it. */
    workflowRunning?: boolean;
    /** A workflow it prepared waits for the user to start it. */
    workflowWaiting?: boolean;
  }
): SidebarSessionState | null {
  if (session.isDraft) return null;
  const running = session.status === 'running' || session.status === 'stopping';
  if (session.permissionRequests.length > 0 || session.codexAttention?.some(item => item.question.questions.length)) return 'needs-input';
  if (running) return 'running';
  // A workflow can go on with no new turn here (resumed or confirmed on its
  // board), so nothing clears a status set while it waited: it does not hold
  // while the workflow runs.
  if (context.manualStatus && !context.workflowRunning) return context.manualStatus;
  // Only a failure you have not looked at yet; an old one you already saw
  // would otherwise sit in Needs input forever.
  if (session.runtimeNotice === 'error') return 'needs-input';
  // The agent's own report of how the turn ended (shared/turn-report.ts):
  // a question or blocker waits on you until your next message; work still
  // going in the background needs nothing, for as long as a task is alive to
  // wake the agent (a restart ends them, and the stored report outlives them);
  // "nothing to change" has no result to review.
  const outcome = session.turnReport?.outcome;
  if (outcome === 'question' || outcome === 'blocked') return 'needs-input';
  if (outcome === 'in_progress' && session.backgroundTasks?.length) return 'running';
  // So does a workflow: starting one ends the turn, and its result comes back as a new turn.
  if (context.workflowRunning) return 'running';
  const finished = session.runtimeNotice === 'completed' && outcome !== 'nothing_to_do';
  const pr = context.pullRequest;
  const review =
    finished ||
    context.unread ||
    hasUnreadCodexMessage(session) ||
    context.keptOpen ||
    pr?.state === 'open' ||
    // A live worktree holds work that has not been applied back yet, unless its
    // PR already landed (or was closed) upstream, or git shows nothing is left.
    Boolean(session.envMode === 'worktree' && session.worktreePath && !pr && !context.worktreeSettled);
  if (!review) return 'completed';
  // A workflow it prepared and that waits to be started is the next thing to
  // do here. Only while the task is still open: one left behind on a task you
  // closed does not bring that task back.
  return context.workflowWaiting ? 'needs-input' : 'review';
}

function firstLine(text: string): string {
  return text.split('\n').find((line) => line.trim())?.trim() ?? '';
}

export function hasUnreadCodexMessage(session: Pick<SessionView, 'codexAttention'> | undefined): boolean {
  return !!session?.codexAttention?.some(item => !item.question.questions.length);
}

/** One short line on what a task waiting on the user wants. */
export function taskAttention(
  session: Pick<SessionView, 'permissionRequests' | 'runtimeNotice' | 'lastTurnError' | 'turnReport' | 'codexAttention'>
): { text: string; tone: 'error' | 'warning' } | null {
  const request = session.permissionRequests[0];
  if (request) {
    const input = request.input as { command?: unknown; question?: unknown; questions?: Array<{ question?: unknown }> } | undefined;
    const question = input?.questions?.[0]?.question ?? input?.question;
    if (typeof question === 'string' && question.trim()) return { text: firstLine(question), tone: 'warning' };
    if (typeof input?.command === 'string' && input.command.trim()) {
      return { text: `Run ${firstLine(input.command)}`, tone: 'warning' };
    }
    return { text: `Allow ${request.toolName}`, tone: 'warning' };
  }
  const pending = session.codexAttention?.find(item => item.question.questions.length);
  if (pending) return { text: firstLine(pending.question.questions[0].title), tone: 'warning' };
  if (session.runtimeNotice === 'error') {
    return { text: firstLine(session.lastTurnError ?? '') || 'Stopped with an error', tone: 'error' };
  }
  if (turnReportNeedsUser(session.turnReport)) {
    return { text: turnReportTitle(session.turnReport!), tone: 'warning' };
  }
  return null;
}

export function getProjectLabel(path: string): string {
  return path.split('/').filter(Boolean).pop() || path;
}

/** How long ago, in one short word: now, 5m, 3h, 2d, 3w, 4mo, 1y. */
export function formatAge(timestamp: number, now = Date.now()): string {
  const seconds = Math.floor((now - timestamp) / 1000);
  if (seconds < 60) return 'now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  const weeks = Math.floor(days / 7);
  if (weeks < 5) return `${weeks}w`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo`;
  return `${Math.floor(months / 12)}y`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A list date: an age within the last day, then a calendar date. */
export function formatTaskDate(timestamp: number, now = Date.now()): string {
  const minutes = Math.floor(Math.max(0, now - timestamp) / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h`;
  const date = new Date(timestamp);
  return date.getFullYear() === new Date(now).getFullYear()
    ? `${MONTHS[date.getMonth()]} ${date.getDate()}`
    : `${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

/**
 * My Tasks' Project filter, most recently active first. Projects are not
 * stored: they come from their tasks, plus the one the user just picked.
 */
export function listWorkspaceProjects(
  sessions: Iterable<Pick<SessionView, 'hiddenFromThreads' | 'scope' | 'isChat' | 'isDraft' | 'projectCwd' | 'cwd' | 'updatedAt'>>,
  selected: string | null
): string[] {
  const latest = new Map<string, number>();
  for (const session of sessions) {
    // A chat's own folder is not a project.
    if (session.hiddenFromThreads || session.scope === 'dm' || session.isChat || session.isDraft) continue;
    const path = (session.projectCwd || session.cwd)?.trim();
    if (!path) continue;
    latest.set(path, Math.max(latest.get(path) ?? 0, session.updatedAt));
  }
  const path = selected?.trim();
  if (path && !latest.has(path)) latest.set(path, 0);
  return Array.from(latest.entries())
    .sort((left, right) => right[1] - left[1])
    .map(([project]) => project);
}
