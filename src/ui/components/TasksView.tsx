import { hasUnreadCodexMessage } from '../utils/sidebar-view';
import { toast } from 'sonner';
import { useSessionOrganization, useSessionOrganizationStore, changeSessionOrganization } from '../store/useSessionOrganizationStore';
import { textInputDialog } from './ui/text-input-dialog';
import { useSessionActionsMenu } from '../hooks/useSessionActionsMenu';
import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  ChevronRight,
  Folder,
  Loader2,
  Monitor,
  MoreHorizontal,
  Pin,
} from './icons';
import { confirmDialog } from './ui/confirm-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import { MainSheet } from './MainSheet';
import { BotTaskDialog, TaskBotGroup, type BotTaskTarget } from './TaskBotGroup';
import { TaskDisplayMenu } from './TaskDisplayMenu';
import { hasTaskBotAvatar, TaskBotAvatar, useTaskListBots } from './TaskBotAvatar';
import type { BotInfo } from '../../shared/bots';
import { PROVIDERS } from '../utils/provider';
import { groupTasks, type TaskGroup } from '../utils/task-groups';
import { useAppStore } from '../store/useAppStore';
import { rootSessionOf, subSessionParents, useFollowUpStore } from '../store/useFollowUpStore';
import { sendEvent } from '../hooks/useIPC';
import type { GitPullRequestSummary } from '../../shared/types';
import { useSidebarViewOptions, useSidebarViewStore } from '../store/useSidebarViewStore';
import { primaryPullRequest, useSidebarPullRequests, useSidebarPullRequestStore } from '../store/useSidebarPullRequests';
import { useWorkflowRunningSessions, useWorkflowWaitingSessions } from '../store/useWorkflowStore';
import { PULL_REQUEST_STATUS, pullRequestStatus } from './pull-request-status';
import { getSessionProjectPath, SessionHoverCard, SessionWorktreeMarks } from './SessionHoverCard';
import {
  boardGroupBy,
  formatTaskDate,
  getProjectLabel,
  isWithinActivityWindow,
  mostUrgentSidebarState,
  sessionSortTime,
  SIDEBAR_STATE_ORDER,
  taskAttention,
  type SidebarGroupBy,
  type SidebarSessionState,
  type SidebarSortBy,
  type TaskProperty,
} from '../utils/sidebar-view';
import type { AgentProvider, SessionView } from '../types';
import { AgentIcon } from './ComposerAgentControls';
import { TaskStateIcon, TaskStatusMenu } from './TaskStatusMenu';
import { ProjectChip } from './TaskProjectFilter';
import {
  classifyTaskFilterShortcut,
  clearTaskFilters,
  isEditableEventTarget,
  TaskActiveFilterBar,
  TaskFilterTrigger,
  type TaskStateCounts,
} from './TaskFilterControls';
import { naturalTaskStateOf, openTask, taskStateOf, type TaskStateSources } from '../utils/task-state';
import { SessionHandoffProviderRoute } from './SessionHandoffIndicator';
import { TaskTitleLoading, useTaskTitleReveal } from './TaskTitleLoading';
import { taskNumberLabel } from '../utils/task-mentions';

/**
 * Session title that stays truncated until hovered, then scrolls left/right
 * (marquee) so long titles can be read in full. Overflow is measured at
 * runtime; short titles render exactly as before with no animation.
 */
function ScrollingTitle({ title, className = '' }: { title: string; className?: string }) {
  const outerRef = useRef<HTMLSpanElement>(null);
  const innerRef = useRef<HTMLSpanElement>(null);
  const [overflowing, setOverflowing] = useState(false);
  const [marqueeStyle, setMarqueeStyle] = useState<CSSProperties | undefined>();

  useLayoutEffect(() => {
    const measure = () => {
      const outer = outerRef.current;
      const inner = innerRef.current;
      if (!outer || !inner) return;
      const distance = inner.scrollWidth - outer.clientWidth;
      const next = distance > 2;
      setOverflowing(next);
      setMarqueeStyle(
        next
          ? ({
              '--marquee-distance': `${-(distance + 6)}px`,
              '--marquee-duration': `${Math.max(2.5, distance / 35)}s`,
            } as CSSProperties)
          : undefined
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (outerRef.current) observer.observe(outerRef.current);
    // Content width changes without the outer resizing (font swap-in, late
    // glyph layout) — watch the inner too so overflow detection never goes
    // stale.
    if (innerRef.current) observer.observe(innerRef.current);
    return () => observer.disconnect();
  }, [title]);

  return (
    <span
      ref={outerRef}
      className={`marquee-title-outer ${className}`}
      data-overflowing={overflowing ? 'true' : undefined}
      style={marqueeStyle}
    >
      <span ref={innerRef} className="marquee-title-inner">
        {title}
      </span>
    </span>
  );
}

/** One wait of a task on the user; a later wait of the same task comes after new activity. */
function subSessionWaitMark(session: SessionView): string {
  return `${session.id}:${session.updatedAt}`;
}


function toggleTaskPin(sessionId: string) {
  sendEvent({ type: 'session.togglePin', payload: { sessionId } });
}

function ProviderGlyph({ provider }: { provider?: AgentProvider }) {
  return <AgentIcon provider={provider ?? 'claude'} />;
}

export function computeTasksFilterModel({
  sessions,
  mainBotSessionId,
  organization,
  subSessionParentMap,
  prsBySession,
  sources,
  view,
  taskFilter,
  botFilter = [],
  botIndex,
  now = Date.now(),
}: {
  sessions: Record<string, SessionView>;
  mainBotSessionId: string | null;
  organization: ReturnType<typeof useSessionOrganization>;
  subSessionParentMap: ReadonlyMap<string, string>;
  prsBySession: Record<string, GitPullRequestSummary[]>;
  sources: TaskStateSources;
  view: ReturnType<typeof useSidebarViewOptions>;
  taskFilter: 'all' | SidebarSessionState;
  botFilter?: readonly (string | null)[];
  botIndex?: ReturnType<typeof useTaskListBots>;
  now?: number;
}) {
  const isBoard = view.layout === 'board';
  const baseGroupBy = isBoard ? boardGroupBy(view.groupBy) : view.groupBy;
  const hasFilters = taskFilter !== 'all' || Boolean(view.project) || botFilter.length > 0;
  // In List layout with Display set to "No grouping", an active filter label
  // still presents a single collapsible classification bar above matching tasks.
  // When Display already specifies grouping, keep it as-is to avoid duplicate bars.
  const groupBy: SidebarGroupBy =
    !isBoard && baseGroupBy === 'none'
      ? taskFilter !== 'all'
        ? 'state'
        : view.project
          ? 'project'
          : botFilter.length ? 'bot' : 'none'
      : baseGroupBy;
  const effectiveSubGroupBy: SidebarGroupBy = baseGroupBy === 'none' ? 'none' : view.subGroupBy;
  const byBot = groupBy === 'bot' || effectiveSubGroupBy === 'bot';
  const usesOwners = byBot || botFilter.length > 0;
  const owner = (session: SessionView) => botIndex?.botOf(session)?.id ?? null;
  const byTime = (left: SessionView, right: SessionView) =>
    sessionSortTime(right, view.sortBy) - sessionSortTime(left, view.sortBy);
  // A chat nothing has been sent from is not a task yet: it shows on screen,
  // not in any list. New Task goes back to it (openDraftSession).
  const allSessions = Object.values(sessions).filter(
    (session) => !session.hiddenFromThreads && session.id !== mainBotSessionId && session.scope !== 'dm' && !session.isDraft &&
      !(usesOwners && botIndex?.conversations.has(session.id))
  );
  const statusSessions = allSessions.filter((session) => {
    const archived = Boolean(organization.sessions[session.id]?.archived);
    if (view.status === 'active' && archived) return false;
    if (view.status === 'archived' && !archived) return false;
    return true;
  });
  const archivedCount = allSessions.filter((session) => organization.sessions[session.id]?.archived).length;

  const nestAndClassify = (input: SessionView[]) => {
    // A handoff starts a new branch. Keep descendants together only within
    // the same owner's visible set, even if the original root was filtered out.
    const nest = !isBoard && groupBy !== 'date';
    const listedIds = new Set(input.map((task) => task.id));
    let parents = subSessionParentMap;
    if (usesOwners && (nest || !view.showSubSessions)) {
      parents = new Map([...subSessionParentMap].filter(([child, parent]) =>
        listedIds.has(child) && listedIds.has(parent) && owner(sessions[child]) === owner(sessions[parent])
      ));
    }
    const subMap = new Map<string, SessionView[]>();
    let list = input;
    if (nest) {
      const nested = new Set<string>();
      for (const session of list) {
        const root = rootSessionOf(parents, session.id);
        if (!root || root === session.id || !listedIds.has(root)) continue;
        if ((groupBy === 'project' || (byBot && effectiveSubGroupBy === 'project')) && getSessionProjectPath(session) !== getSessionProjectPath(sessions[root])) continue;
        nested.add(session.id);
        subMap.set(root, [...(subMap.get(root) ?? []), session]);
      }
      for (const children of subMap.values()) {
        children.sort((left, right) => (left.createdAt ?? left.updatedAt) - (right.createdAt ?? right.updatedAt));
      }
      list = list.filter((session) => !nested.has(session.id));
    }
    if (!view.showSubSessions) {
      list = list.filter((session) => !rootSessionOf(parents, session.id));
    }
    const rowStates = new Map<string, SidebarSessionState | null>();
    for (const session of list) {
      const own = taskStateOf(session, sources);
      rowStates.set(session.id, own && mostUrgentSidebarState(
        own,
        (subMap.get(session.id) ?? []).map((task) => taskStateOf(task, sources))
      ));
    }
    list = list.filter(
      (session) => rowStates.get(session.id) !== 'completed' || isWithinActivityWindow(session, view.activity, now)
    );
    return { rows: list, rowStates, subSessionsByRoot: subMap };
  };

  const unfiltered = nestAndClassify(statusSessions);
  const selectedBots = new Set(botFilter);
  const scoped = view.project || selectedBots.size
    ? nestAndClassify(statusSessions.filter((session) =>
        (!view.project || getSessionProjectPath(session) === view.project) &&
        (!selectedBots.size || selectedBots.has(owner(session)))
      ))
    : unfiltered;

  const stateCounts: TaskStateCounts = { 'needs-input': 0, running: 0, review: 0, completed: 0 };
  for (const session of scoped.rows) {
    const state = scoped.rowStates.get(session.id);
    if (state) stateCounts[state] += 1;
  }
  const allStateCount = scoped.rows.length;

  const { rowStates, subSessionsByRoot } = scoped;
  const sessionList = taskFilter === 'all'
    ? scoped.rows
    : scoped.rows.filter((session) => rowStates.get(session.id) === taskFilter);

  const stateRank = (session: SessionView, states: Map<string, SidebarSessionState | null>) =>
    SIDEBAR_STATE_ORDER.indexOf(states.get(session.id) as SidebarSessionState);
  const orderWith = (states: Map<string, SidebarSessionState | null>) =>
    view.sortBy === 'state'
      ? (left: SessionView, right: SessionView) => stateRank(left, states) - stateRank(right, states) || byTime(left, right)
      : byTime;
  const sorted = orderWith(rowStates);
  const byListOrder = byBot
    ? (a: SessionView, b: SessionView) => Number(!!b.pinned) - Number(!!a.pinned) || sorted(a, b)
    : sorted;

  const usesSections = !isBoard && !byBot && (baseGroupBy === 'project' || (baseGroupBy === 'none' && !hasFilters));
  const sectionGroups = usesSections
    ? organization.sections.map((section) => ({
        ...section,
        sessions: sessionList
          .filter((session) => organization.sessions[session.id]?.sectionId === section.id)
          .sort(byListOrder),
      }))
    : [];
  const unsectioned = usesSections
    ? sessionList.filter((session) => !organization.sessions[session.id]?.sectionId)
    : sessionList;
  const pinnedSessions = usesSections
    ? unsectioned.filter((session) => session.pinned).sort(byListOrder)
    : [];
  const regularSessions = usesSections
    ? unsectioned.filter((session) => !session.pinned)
    : unsectioned;

  const makeGroupContext = (states: Map<string, SidebarSessionState | null>) => ({
    sortBy: view.sortBy,
    now,
    stateOf: (task: SessionView) => states.get(task.id),
    pullRequestOf: (task: SessionView) => {
      const pr = primaryPullRequest(prsBySession[task.id]);
      return pr ? pullRequestStatus(pr) : null;
    },
    botOf: botIndex?.botOf,
    includeBots: !hasFilters && view.status === 'active' ? botIndex?.bots : undefined,
    providerLabel: (provider: AgentProvider) => PROVIDERS.find((entry) => entry.id === provider)?.label ?? provider,
    showEmptyGroups: baseGroupBy === 'none' ? false : view.showEmptyGroups,
  });

  const groups = groupTasks([...regularSessions].sort(byListOrder), groupBy, effectiveSubGroupBy, makeGroupContext(rowStates));

  const unfilteredGroupTotals = new Map<string, number>();
  if (hasFilters && groupBy !== 'none') {
    const unfilteredRegular = usesSections
      ? unfiltered.rows.filter((session) => !organization.sessions[session.id]?.sectionId && !session.pinned)
      : unfiltered.rows;
    const unfilteredGroups = groupTasks(
      [...unfilteredRegular].sort(orderWith(unfiltered.rowStates)),
      groupBy,
      effectiveSubGroupBy,
      makeGroupContext(unfiltered.rowStates)
    );
    for (const group of unfilteredGroups) {
      unfilteredGroupTotals.set(group.key, group.tasks.length);
      if (group.subgroups) {
        for (const subgroup of group.subgroups) {
          unfilteredGroupTotals.set(`${group.key}/${subgroup.key}`, subgroup.tasks.length);
        }
      }
    }
  }

  return {
    effectiveGroupBy: groupBy,
    pinnedSessions,
    sectionGroups,
    groups,
    listed: sessionList.length,
    archivedCount,
    subSessionsByRoot,
    stateCounts,
    allStateCount,
    unfilteredGroupTotals,
  };
}

/**
 * My Tasks: every task in the main column, as a list or a board, filtered by
 * state and by project.
 */
export function TasksView() {
  const followUpsLoaded = useFollowUpStore(s => s.loaded);
  useEffect(() => {
    if (!followUpsLoaded) void useFollowUpStore.getState().load();
  }, [followUpsLoaded]);
  const followUpProposals = useFollowUpStore(s => s.proposals);
  const subSessionParentMap = useMemo(() => subSessionParents(followUpProposals), [followUpProposals]);
  const sessions = useAppStore((s) => s.sessions);
  // The main bot is a place of its own, not a task in the list.
  const mainBotSessionId = useAppStore((s) => s.mainBotSessionId);
  const organization = useSessionOrganization();
  const view = useSidebarViewOptions();
  const setViewOption = useSidebarViewStore((state) => state.setOption);
  const taskFilter = useSidebarViewStore((state) => state.taskFilter);
  const prsBySession = useSidebarPullRequests(true);
  const settledWorktrees = useSidebarPullRequestStore((state) => state.settledWorktrees);
  const settledCheckedAt = useSidebarPullRequestStore((state) => state.settledCheckedAt);
  const workflowSessions = useWorkflowRunningSessions();
  const workflowWaiting = useWorkflowWaitingSessions();
  const sources = useMemo<TaskStateSources>(
    () => ({ organization, prsBySession, worktrees: { settledWorktrees, settledCheckedAt }, workflowSessions, workflowWaiting }),
    [organization, prsBySession, settledWorktrees, settledCheckedAt, workflowSessions, workflowWaiting]
  );
  const collapsedGroups = useSidebarViewStore((state) => state.collapsedGroups);
  const toggleGroupExpanded = useSidebarViewStore((state) => state.toggleGroupCollapsed);
  const dismissedWaits = useSidebarViewStore((state) => state.dismissedWaits);
  const foldSubSessions = useSidebarViewStore((state) => state.foldSubSessions);
  const isBoard = view.layout === 'board';
  const botFilter = useSidebarViewStore((state) => state.botFilter);
  const botIndex = useTaskListBots(followUpProposals, subSessionParentMap);
  const activeFilterCount = botFilter.length + (taskFilter !== 'all' ? 1 : 0) + (view.project ? 1 : 0);
  const hasFilters = activeFilterCount > 0;
  const currentProject = useAppStore((state) => state.projectCwd);
  const [draftTarget, setDraftTarget] = useState<BotTaskTarget | null>(null);
  // Only the visible project group or filter scopes a Bot task. The composer
  // can still point at a previous project after the filter has been cleared.
  const projectForBot = (group: TaskGroup, parent?: TaskGroup) => {
    if (parent?.key === 'no-project') return null;
    // No Bot still opens the regular composer.
    return parent?.path ?? view.project ?? (group.bot === null ? currentProject ?? null : null);
  };
  const [headerFilterOpen, setHeaderFilterOpen] = useState(false);
  const [inlineFilterOpen, setInlineFilterOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const action = classifyTaskFilterShortcut(event, {
        isEditableTarget: isEditableEventTarget(event.target),
        hasModalDialog: Boolean(document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]')),
      });
      if (!action) return;
      event.preventDefault();
      if (action === 'clear') {
        setHeaderFilterOpen(false);
        setInlineFilterOpen(false);
        clearTaskFilters();
        return;
      }
      if (hasFilters) {
        setHeaderFilterOpen(false);
        setInlineFilterOpen((open) => !open);
      } else {
        setInlineFilterOpen(false);
        setHeaderFilterOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hasFilters]);

  const {
    effectiveGroupBy: groupBy,
    pinnedSessions,
    sectionGroups,
    groups,
    listed,
    archivedCount,
    subSessionsByRoot,
    stateCounts,
    allStateCount,
    unfilteredGroupTotals,
  } = useMemo(
    () =>
      computeTasksFilterModel({
        sessions,
        mainBotSessionId,
        organization,
        subSessionParentMap,
        prsBySession,
        sources,
        view,
        taskFilter,
        botIndex,
        botFilter,
      }),
    [
      subSessionParentMap,
      mainBotSessionId,
      sessions,
      organization,
      prsBySession,
      sources,
      taskFilter,
      botIndex,
      botFilter,
      view,
    ]
  );

  const isExpanded = (key: string) => !collapsedGroups.has(key);

  /**
   * A session row and, under it, the sub-sessions it started (one level),
   * folded with the chevron beside its title.
   */
  const withSubSessions = (
    session: SessionView,
    depth: number,
    key: string,
    renderRow: (row: SessionView, rowDepth: number, nest?: SubSessionNest, nested?: boolean) => ReactNode,
  ) => {
    const children = view.showSubSessions ? subSessionsByRoot.get(session.id) : undefined;
    if (!children?.length) return <Fragment key={key}>{renderRow(session, depth)}</Fragment>;
    const childStates = children.map((child) => taskStateOf(child, sources));
    const waits = children
      .filter((_, index) => childStates[index] === 'needs-input')
      .map(subSessionWaitMark);
    // A fold holds until another task needs the user.
    const foldKey = `sub-sessions:${session.id}`;
    const expanded = !collapsedGroups.has(foldKey) || waits.some((wait) => !dismissedWaits.has(wait));
    const nest: SubSessionNest = {
      count: children.length,
      running: childStates.filter((state) => state === 'running').length,
      waiting: waits.length > 0,
      expanded,
      onToggle: () => {
        if (expanded) foldSubSessions(foldKey, waits);
        else toggleGroupExpanded(foldKey);
      },
    };
    return (
      <Fragment key={key}>
        {renderRow(session, depth, nest)}
        {expanded ? (
          <div data-sub-sessions-of={session.id}>
            {children.map((child, index) => (
              <div key={child.id} className="relative">
                {renderRow(child, depth + 1)}
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute top-0 w-[10px] border-l border-[color-mix(in_srgb,var(--text-primary)_16%,transparent)] ${
                    index === children.length - 1 ? 'h-[calc(50%-0.5px)] rounded-bl-[6px] border-b' : 'bottom-0'
                  }`}
                  // Down from the parent's state icon, hooking into the last sub-session.
                  style={{ left: `${depth * ROW_INDENT + 19.5}px` }}
                />
              </div>
            ))}
          </div>
        ) : null}
      </Fragment>
    );
  };
  // Grouped by project, or inside one, its name would only repeat.
  const projectSubgroups = (isBoard || view.groupBy !== 'none') && view.subGroupBy === 'project';
  const showProject = !view.project && groupBy !== 'project' && !projectSubgroups && view.properties.includes('project');
  const renderSession = (session: SessionView, key = session.id) =>
    withSubSessions(session, 0, key, (row, rowDepth, nest) => (
      <SessionItem
        session={row}
        bot={botIndex.botOf(row)}
        state={taskStateOf(row, sources)}
        naturalState={naturalTaskStateOf(row, sources)}
        depth={rowDepth}
        nest={nest}
        pullRequests={view.properties.includes('pull-requests') ? prsBySession[row.id] : null}
        showProject={showProject}
        properties={view.properties}
        sortBy={view.sortBy}
        variant="row"
      />
    ));
  const renderCard = (session: SessionView) => (
    <SessionItem
      key={session.id}
      session={session}
      state={taskStateOf(session, sources)}
      naturalState={naturalTaskStateOf(session, sources)}
      depth={0}
      pullRequests={view.properties.includes('pull-requests') ? prsBySession[session.id] : null}
      showProject={showProject}
      properties={view.properties}
      sortBy={view.sortBy}
      variant="card"
    />
  );
  const plainHeaderClass = 'mb-1 flex h-8 w-full items-center gap-2 px-3 text-left text-[13px] font-medium text-[var(--text-secondary)]';
  const editSection = async (id: string, name: string, remove = false) => {
    try {
      if (remove) {
        if (await confirmDialog({ title: `Remove ${name}?`, description: 'Conversations return to their project groups.', confirmLabel: 'Remove section' })) {
          await changeSessionOrganization({ kind: 'remove-section', sectionId: id });
        }
      } else {
        const next = await textInputDialog({ title: 'Rename section', label: 'Section name', value: name, maxLength: 80 });
        if (next) await changeSessionOrganization({ kind: 'rename-section', sectionId: id, name: next });
      }
    } catch (error) { toast.error(error instanceof Error ? error.message : String(error)); }
  };

  const listEmpty = listed === 0 && !groups.some((group) => group.state || group.bot);
  // Filters that match nothing leave one line, in the list and on the board:
  // no groups, sections or columns over nothing, and no Archived entry under it.
  const filteredEmpty = hasFilters && listed === 0;

  const boardHeading = (group: TaskGroup, total?: number, parent?: TaskGroup) => {
    const count = <TaskGroupCount count={group.tasks.length} total={total} />;
    return group.bot !== undefined
      ? <TaskBotGroup group={group} count={count} project={projectForBot(group, parent)} onNew={setDraftTarget} />
      : <><TaskGroupMark group={group} /><span className="min-w-0 truncate">{group.label}</span>{count}</>;
  };

  const renderListGroup = (group: TaskGroup) => {
    if (groupBy === 'none') return group.tasks.length ? <section key={group.key} className="mb-4">{group.tasks.map((task) => renderSession(task, `flat:${task.id}`))}</section> : null;
    const expanded = isExpanded(group.key);
    const totalCount = hasFilters ? unfilteredGroupTotals.get(group.key) : undefined;
    return (
      <section key={group.key} className="mb-3" data-sidebar-state={group.state} data-task-group={group.key}>
        <TaskGroupHeader
          group={group} totalCount={totalCount} expanded={expanded} onToggle={() => toggleGroupExpanded(group.key)}
          project={projectForBot(group)} onNew={setDraftTarget}
        />
        {expanded
          ? group.subgroups
            ? group.subgroups.map((subgroup) => {
                const subKey = `${group.key}/${subgroup.key}`;
                const subExpanded = isExpanded(subKey);
                const subTotalCount = hasFilters ? unfilteredGroupTotals.get(subKey) : undefined;
                return (
                  <div key={subKey} data-task-subgroup={subKey}>
                    <TaskGroupHeader
                      group={subgroup} totalCount={subTotalCount} expanded={subExpanded} onToggle={() => toggleGroupExpanded(subKey)}
                      project={projectForBot(subgroup, group)} onNew={setDraftTarget} nested
                    />
                    {subExpanded ? subgroup.tasks.map((task) => renderSession(task, `${subKey}:${task.id}`)) : null}
                  </div>
                );
              })
            : group.tasks.map((task) => renderSession(task, `${group.key}:${task.id}`))
          : null}
      </section>
    );
  };

  const handleClearFilters = () => {
    setHeaderFilterOpen(false);
    setInlineFilterOpen(false);
    clearTaskFilters();
  };

  return (
    <MainSheet
      header={
        <>
          <h1
            className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--text-primary)]"
            data-titlebar-seamless
          >
            My Tasks
          </h1>
          <div className="no-drag flex flex-shrink-0 items-center gap-1.5">
            <TaskFilterTrigger
              open={headerFilterOpen}
              onOpenChange={(next) => {
                setHeaderFilterOpen(next);
                if (next) setInlineFilterOpen(false);
              }}
              stateCounts={stateCounts}
              allStateCount={allStateCount}
              activeFilterCount={activeFilterCount}
            />
            <TaskDisplayMenu />
          </div>
        </>
      }
    >
      {/* A list to pick from, as the sidebar is: dragging across it or ⌘A selects no text. */}
      <div className="flex min-h-0 flex-1 select-none flex-col" data-tasks-view>
        {draftTarget && <BotTaskDialog target={draftTarget} onClose={() => setDraftTarget(null)} />}
        <TaskActiveFilterBar
          inlineAddOpen={inlineFilterOpen}
          onInlineAddOpenChange={(next) => {
            setInlineFilterOpen(next);
            if (next) setHeaderFilterOpen(false);
          }}
          stateCounts={stateCounts}
          allStateCount={allStateCount}
          onClearAll={handleClearFilters}
        />

        {isBoard && !listEmpty && !filteredEmpty ? (
          <div className="sidebar-scrollbar flex min-h-0 flex-1 gap-2 overflow-x-auto px-2 pb-2 pt-2" data-task-board>
            {groups.map((group) => {
              const totalCount = hasFilters ? unfilteredGroupTotals.get(group.key) : undefined;
              return (
                <section
                  key={group.key}
                  className="flex w-[300px] flex-shrink-0 flex-col"
                  data-sidebar-state={group.state}
                  data-task-column={group.key}
                >
                  <h2 className="flex h-9 flex-shrink-0 items-center gap-2 px-2 text-[13px] font-normal text-[var(--text-primary)]" title={group.path}>
                    {boardHeading(group, totalCount)}
                  </h2>
                  <div className="sidebar-scrollbar flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto">
                    {group.subgroups
                      ? group.subgroups.map((subgroup) => {
                          const subKey = `${group.key}/${subgroup.key}`;
                          const subTotalCount = hasFilters ? unfilteredGroupTotals.get(subKey) : undefined;
                          return (
                            <Fragment key={subgroup.key}>
                              <div className="flex h-7 flex-shrink-0 items-center gap-1.5 px-2 text-[12px] text-[var(--text-muted)]" data-task-subgroup={subKey}>
                                {boardHeading(subgroup, subTotalCount, group)}
                              </div>
                              {subgroup.tasks.map(renderCard)}
                            </Fragment>
                          );
                        })
                      : group.tasks.map(renderCard)}
                  </div>
                </section>
              );
            })}
          </div>
        ) : (
          <div className="sidebar-scrollbar @container/tasks min-h-0 flex-1 scroll-pt-10 overflow-y-auto px-2 pb-6 pt-2" data-task-list>
            {pinnedSessions.length > 0 && (
              <section className="mb-4">
                <div className={plainHeaderClass}>Pinned <TaskGroupCount list count={pinnedSessions.length} /></div>
                {pinnedSessions.map((session) => renderSession(session, `pinned:${session.id}`))}
              </section>
            )}
            {(filteredEmpty ? [] : sectionGroups).filter(group => taskFilter === 'all' || group.sessions.length > 0).map(group => (
              <section key={group.id} className="mb-4">
                <div className={`group/section ${plainHeaderClass}`}>
                  <button className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-expanded={isExpanded(group.id)} onClick={() => toggleGroupExpanded(group.id)}>
                    <span className="truncate">{group.name}</span>
                    <TaskGroupCount list count={group.sessions.length} />
                  </button>
                  <DropdownMenu>
                    <DropdownMenuTrigger render={<button aria-label={`Manage ${group.name}`} className="flex h-6 w-6 items-center justify-center opacity-0 group-hover/section:opacity-100 focus:opacity-100"><MoreHorizontal className="h-3.5 w-3.5" /></button>} />
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => void editSection(group.id, group.name)}>Rename…</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => void editSection(group.id, group.name, true)}>Remove section…</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                {isExpanded(group.id) && (group.sessions.length ? group.sessions.map((session) => renderSession(session, `section:${session.id}`)) : <div className="px-3 py-1 text-[12px] text-[var(--text-muted)]">No tasks yet</div>)}
              </section>
            ))}
            {filteredEmpty ? null : groups.map(renderListGroup)}

            {listEmpty || filteredEmpty ? (
              hasFilters ? (
                <div className="flex flex-col items-center justify-center gap-2.5 px-4 py-12 text-center" data-task-empty-filtered>
                  <p className="text-[13px] font-medium text-[var(--text-primary)]">No tasks match these filters.</p>
                </div>
              ) : (
                <p className="px-3 pt-3 text-[13px] text-[var(--text-secondary)]">
                  {Object.values(sessions).some((session) => !session.isDraft && !session.hiddenFromThreads && session.scope !== 'dm') ? 'No tasks match this view.' : 'No tasks yet.'}
                </p>
              )
            ) : null}

            {/* 归档入口留在列表底部：点一下就是 Status → Archived，不必先找到视图菜单 */}
            {view.status === 'archived' || (view.status === 'active' && archivedCount > 0 && !filteredEmpty) ? (
              <button
                type="button"
                className="mt-2 px-3 text-[13px] text-[var(--text-muted)] transition-colors duration-150 hover:text-[var(--text-primary)]"
                onClick={() => setViewOption('status', view.status === 'archived' ? 'active' : 'archived')}
              >
                {view.status === 'archived' ? 'Back to active tasks' : 'Archived'}
              </button>
            ) : null}
          </div>
        )}
      </div>
    </MainSheet>
  );
}

export function TaskGroupCount({ count, total, list = false }: { count: number; total?: number; list?: boolean }) {
  const style = list ? 'shrink-0 text-[13px] text-[var(--text-secondary)]' : 'shrink-0 text-[12px] text-[var(--text-muted)]';
  if (total !== undefined && total !== count) {
    return (
      <span className={`tabular-nums ${style}`} data-group-count-ratio>
        <span className="font-medium text-[var(--text-primary)]">{count}</span>
        <span className="text-[var(--text-muted)]"> / {total}</span>
      </span>
    );
  }
  return <span className={`tabular-nums ${style}`}>{count}</span>;
}

function TaskGroupMark({ group }: { group: TaskGroup }) {
  if (group.state) return <TaskStateIcon state={group.state} failed={false} />;
  if (group.path) return <Folder className="h-3.5 w-3.5 flex-shrink-0 text-[var(--text-muted)]" aria-hidden="true" />;
  if (group.provider) return <span className="flex flex-shrink-0 items-center"><ProviderGlyph provider={group.provider} /></span>;
  if (group.pullRequest) {
    const meta = PULL_REQUEST_STATUS[group.pullRequest];
    return <meta.Icon className={`h-3.5 w-3.5 flex-shrink-0 ${meta.className}`} aria-hidden="true" />;
  }
  return null;
}

/** A group's bar, folding what is under it; a subgroup's is a quieter line. */
function TaskGroupHeader({ group, totalCount, expanded, onToggle, nested = false, project, onNew }: {
  project: string | null;
  onNew: (target: BotTaskTarget) => void;
  group: TaskGroup;
  totalCount?: number;
  expanded: boolean;
  onToggle: () => void;
  nested?: boolean;
}) {
  const className = `flex w-full items-center gap-2 text-left text-[13px] transition-colors ${
    nested
      ? 'mt-1 h-8 px-3 text-[var(--text-secondary)]'
      : 'sticky -top-2 z-10 mb-1 h-9 rounded-lg bg-[color-mix(in_srgb,var(--text-primary)_5%,var(--bg-primary))] px-3 text-[var(--text-primary)] hover:bg-[color-mix(in_srgb,var(--text-primary)_8%,var(--bg-primary))]'
  }`;
  if (group.bot !== undefined) {
    return (
      <div className={className}>
        <TaskBotGroup
          group={group} project={project} onNew={onNew} expanded={expanded} onToggle={onToggle}
          count={<TaskGroupCount list count={group.tasks.length} total={totalCount} />}
        />
      </div>
    );
  }
  return (
    <button
      type="button"
      className={className}
      aria-expanded={expanded}
      onClick={onToggle}
      title={group.path}
    >
      <ChevronRight className={`h-3.5 w-3.5 flex-shrink-0 text-[var(--text-muted)] transition-transform duration-150 ${expanded ? 'rotate-90' : ''}`} />
      <TaskGroupMark group={group} />
      <span className="min-w-0 truncate font-medium">{group.label}</span>
      <TaskGroupCount list count={group.tasks.length} total={totalCount} />
    </button>
  );
}

/** A row's sub-sessions: how many, how they are doing, and whether they show. */
type SubSessionNest = {
  count: number;
  running: number;
  waiting: boolean;
  expanded: boolean;
  onToggle: () => void;
};

/** Folded sub-sessions in one mark, only when there is news: amber when one needs you, a spinner while any runs. */
function SubSessionSummary({ nest }: { nest: SubSessionNest }) {
  if (nest.waiting) {
    return <span className="h-2 w-2 flex-shrink-0 rounded-full bg-[var(--warning)]" title="A sub-session needs you" aria-label="A sub-session needs you" />;
  }
  if (nest.running > 0) {
    return (
      <span className="flex-shrink-0 text-[var(--text-muted)]" title={`${nest.running} of ${nest.count} sub-sessions running`}>
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
      </span>
    );
  }
  return null;
}

const ROW_INDENT = 24;

const SessionItem = memo(function SessionItem({
  session,
  bot,
  state,
  naturalState,
  depth,
  nest,
  nested = false,
  pullRequests,
  showProject,
  properties,
  sortBy,
  variant,
}: {
  session: SessionView;
  bot?: BotInfo;
  state: SidebarSessionState | null;
  /** The state without one set by hand (see TaskStatusMenu). */
  naturalState: SidebarSessionState | null;
  depth: number;
  /** Set on a row with sub-sessions under it. */
  nest?: SubSessionNest;
  /** Hangs on its parent's tree line, which runs through the pin's gutter. */
  nested?: boolean;
  pullRequests?: GitPullRequestSummary[] | null;
  showProject: boolean;
  properties: readonly TaskProperty[];
  sortBy: SidebarSortBy;
  variant: 'row' | 'card';
}) {
  const unread = useSessionOrganizationStore(s => s.sessions[session.id]?.unread);
  const { openMenu, menuOpen, worktreeAction } = useSessionActionsMenu(session, nest);
  // The PR list replaces the session preview while it is open.
  const [pullRequestsOpen, setPullRequestsOpen] = useState(false);
  const [avatarHovered, setAvatarHovered] = useState(false);
  const projectPath = getSessionProjectPath(session);

  const attention = state === 'needs-input' ? taskAttention(session) : null;
  const summary = attention && properties.includes('summary') ? attention : null;
  const summaryClass = attention?.tone === 'error' ? 'text-[var(--error)]' : 'text-[var(--warning)]';
  const isCard = variant === 'card';

  const pin = (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        toggleTaskPin(session.id);
      }}
      className={`flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-md transition-all duration-150 hover:text-[var(--text-primary)] focus:opacity-100 group-hover/session:opacity-100 ${
        session.pinned ? 'text-[var(--text-primary)]' : 'text-[var(--text-muted)] opacity-0'
      }`}
      aria-label={session.pinned ? 'Unpin conversation' : 'Pin conversation'}
      aria-pressed={session.pinned}
      title={session.pinned ? 'Unpin conversation' : 'Pin conversation'}
    >
      <Pin className="h-3.5 w-3.5" fill={session.pinned ? 'currentColor' : 'none'} />
    </button>
  );
  const unreadDot = hasUnreadCodexMessage(session)
    ? <span aria-label="Unread agent message" title="Unread agent message" data-async-unread className="size-2 shrink-0 rounded-full bg-[var(--accent)]" />
    : unread ? <span aria-label="Unread conversation" title="Unread conversation" className="h-2 w-2 shrink-0 rounded-full bg-[var(--accent)]" /> : null;
  const deviceMark = session.device ? (
    <Monitor
      data-session-device
      className={`h-[13px] w-[13px] flex-shrink-0 text-[var(--text-muted)] ${session.device.online ? '' : 'opacity-50'}`}
      aria-label={`On ${session.device.name}`}
    />
  ) : null;
  const worktreeMarks = (
    <SessionWorktreeMarks
      listRow={!isCard}
      worktreeAction={worktreeAction}
      pullRequests={pullRequests}
      onPullRequestsOpenChange={setPullRequestsOpen}
    />
  );
  const projectPill = showProject && projectPath && !session.isChat ? (
    isCard ? <ProjectChip path={projectPath} /> : (
      <span
        data-task-project
        className="hidden h-6 max-w-[clamp(76px,16cqi,180px)] shrink-0 items-center gap-1.5 rounded-full border border-[var(--border)] px-2 text-[12px] text-[var(--text-secondary)] @min-[440px]/tasks:inline-flex"
      >
        <Folder className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span className="truncate">{getProjectLabel(projectPath)}</span>
      </span>
    )
  ) : null;
  const agent = bot && PROVIDERS.find((entry) => entry.id === session.provider);
  const providerMark = !properties.includes('agent') ? null : hasTaskBotAvatar(bot) && agent ? (
    <TaskBotAvatar
      bot={bot}
      agent={agent}
      onHoverChange={setAvatarHovered}
      showPreview={avatarHovered && !menuOpen && !pullRequestsOpen}
    />
  ) : session.handoffSourceProvider ? (
    <SessionHandoffProviderRoute
      sourceProvider={session.handoffSourceProvider}
      targetProvider={session.provider ?? 'claude'}
    />
  ) : (
    <span className="flex flex-shrink-0 items-center" data-task-provider>
      <ProviderGlyph provider={session.provider} />
    </span>
  );
  const date = properties.includes('date') ? formatTaskDate(sessionSortTime(session, sortBy)) : null;
  const titleReveal = useTaskTitleReveal(session.titlePending);
  const numberLabel = taskNumberLabel(session);

  return (
    <SessionHoverCard
      session={session}
      disabled={menuOpen || pullRequestsOpen || avatarHovered}
      listRow={!isCard}
      detail={!isCard && attention ? attention : undefined}
      side={isCard ? 'right' : 'bottom'}
      sideOffset={isCard ? 8 : 2}
      trigger={
        <div
          data-session-id={session.id}
          data-task-state={state ?? undefined}
          role="button"
          onContextMenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void openMenu({ x: event.clientX, y: event.clientY });
          }}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget) return;
            if (event.key === 'Enter') {
              openTask(session.id);
            } else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
              event.preventDefault();
              const rect = event.currentTarget.getBoundingClientRect();
              void openMenu({ x: rect.left + 12, y: rect.bottom });
            }
          }}
          tabIndex={0}
          className={`group/session relative cursor-pointer rounded-lg text-[var(--text-primary)] transition-colors duration-150 focus-visible:outline-none ${
            isCard
              ? 'flex w-full flex-shrink-0 flex-col gap-2 border border-[var(--border)] p-3 hover:bg-[var(--sidebar-item-hover)] focus-visible:bg-[var(--sidebar-item-hover)]'
              : 'flex h-11 items-center gap-1.5 px-3 hover:bg-[color-mix(in_srgb,var(--text-primary)_5%,transparent)] focus-visible:bg-[color-mix(in_srgb,var(--text-primary)_6%,transparent)] @min-[520px]/tasks:gap-2.5'
          }`}
          style={isCard ? undefined : { marginLeft: `${depth * ROW_INDENT}px` }}
          onClick={() => openTask(session.id)}
        >
          {isCard ? (
            <>
              <span className="flex items-start gap-2 pr-5">
                <span className="flex h-5 flex-shrink-0 items-center">
                  <TaskStatusMenu session={session} state={state} naturalState={naturalState} failed={attention?.tone === 'error'} />
                </span>
                {session.titlePending ? (
                  <span className="flex h-5 min-w-0 flex-1 items-center"><TaskTitleLoading /></span>
                ) : (
                  <span className={`line-clamp-2 min-w-0 flex-1 text-[13px] leading-5 ${titleReveal}`}>{session.title}</span>
                )}
                {deviceMark ? <span className="flex h-5 flex-shrink-0 items-center">{deviceMark}</span> : null}
                {unreadDot ? <span className="flex h-5 flex-shrink-0 items-center">{unreadDot}</span> : null}
                <span className="absolute right-1.5 top-1.5">{pin}</span>
              </span>
              {summary ? <span className={`line-clamp-2 text-[12px] ${summaryClass}`} data-task-attention>{summary.text}</span> : null}
              {projectPill || providerMark || date || pullRequests?.length || worktreeAction || session.worktreePath ? (
                <span className="flex min-w-0 items-center gap-2">
                  {projectPill}
                  {worktreeMarks}
                  {providerMark}
                  {date ? <span className="ml-auto flex-shrink-0 whitespace-nowrap text-[12px] tabular-nums text-[var(--text-muted)]" data-task-date>{date}</span> : null}
                </span>
              ) : null}
            </>
          ) : (
            <>
              <TaskStatusMenu session={session} state={state} naturalState={naturalState} failed={attention?.tone === 'error'} />
              {/* Keep a slot even when this device has no local task number. */}
              <span className="w-[7ch] shrink-0 text-[12px] tabular-nums text-[var(--text-secondary)]" data-task-number-slot>
                {numberLabel && <span data-task-row-number className="block truncate">{numberLabel}</span>}
              </span>
              {/* Use the space left after metadata and nesting, not the window width. */}
              <span className="@container/task-text min-w-0 flex-1">
                <span className="flex flex-col @min-[500px]/task-text:flex-row @min-[500px]/task-text:items-center @min-[500px]/task-text:gap-3">
                  <span className="flex min-w-0 items-center gap-1.5">
                    {session.titlePending ? (
                      <TaskTitleLoading />
                    ) : (
                      <ScrollingTitle title={session.title} className={`min-w-0 text-[13px] font-medium leading-[18px] ${titleReveal}`} />
                    )}
                    {nest ? (
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          nest.onToggle();
                        }}
                        className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors duration-150 hover:text-[var(--text-primary)]"
                        aria-label={nest.expanded ? 'Hide sub-sessions' : 'Show sub-sessions'}
                        aria-expanded={nest.expanded}
                        title={nest.expanded ? 'Hide sub-sessions' : 'Show sub-sessions'}
                      >
                        <ChevronRight className={`h-3.5 w-3.5 transition-transform duration-150 ${nest.expanded ? 'rotate-90' : ''}`} />
                      </button>
                    ) : null}
                    {nest && !nest.expanded ? <SubSessionSummary nest={nest} /> : null}
                    {deviceMark}
                    {unreadDot}
                  </span>
                  {summary ? (
                    <span className={`shrink-0 truncate text-[12px] leading-4 @min-[500px]/task-text:max-w-[45%] ${summaryClass}`} data-task-attention>
                      {summary.text}
                    </span>
                  ) : null}
                </span>
              </span>
              {pin}
              {projectPill}
              {worktreeMarks}
              {providerMark}
              {date && (
                <span className="hidden w-14 shrink-0 whitespace-nowrap text-right text-[12px] tabular-nums text-[var(--text-secondary)] @min-[500px]/tasks:block" data-task-date>
                  {date}
                </span>
              )}
            </>
          )}
        </div>
      }
    />
  );
});
