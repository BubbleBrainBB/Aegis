import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAppStore } from '../../store/useAppStore';
import { useSidebarViewStore } from '../../store/useSidebarViewStore';
import { useBotStore } from '../../store/useBotStore';
import { useSessionOrganization } from '../../store/useSessionOrganizationStore';
import { useSidebarPullRequests, useSidebarPullRequestStore } from '../../store/useSidebarPullRequests';
import { rootSessionOf, subSessionParents, useFollowUpStore } from '../../store/useFollowUpStore';
import { useWorkflowRunningSessions, useWorkflowWaitingSessions } from '../../store/useWorkflowStore';
import { useSessionActionsMenu } from '../../hooks/useSessionActionsMenu';
import { useMinuteClock } from '../../hooks/useMinuteClock';
import { hasUnreadCodexMessage, formatAge, listActiveTaskFamilies, NEEDS_YOU_LABEL, shownSidebarTasks, SIDEBAR_TASKS_SHOWN, taskActivityAt, taskAttention, type SidebarSessionState, type TaskFamily } from '../../utils/sidebar-view';
import { taskNumberLabel } from '../../utils/task-mentions';
import { naturalTaskStateOf, openTask, taskStateOf, type TaskStateSources } from '../../utils/task-state';
import { ChevronRight, PinFilled } from '../icons';
import { CappedScrollbar } from '../CappedScrollbar';
import { SIDEBAR_EDGE_CLASS } from './SidebarScrollRegion';
import { TaskStatusMenu } from '../TaskStatusMenu';
import { TaskTitleLoading, useTaskTitleReveal } from '../TaskTitleLoading';
import { SessionHoverCard, SessionWorktreeMarks } from '../SessionHoverCard';
import type { GitPullRequestSummary } from '../../../shared/types';
import type { SessionView } from '../../types';
import type { BotInfo, BotTaskInfo } from '../../../shared/bots';

const CHILD_INDENT = 24;
const TREE_LINE = 'border-[color-mix(in_srgb,var(--text-primary)_16%,transparent)]';

/** What a task's state is read from, the same for every list in the sidebar. */
export function useTaskStateSources(): TaskStateSources {
  const organization = useSessionOrganization();
  const prsBySession = useSidebarPullRequests(true);
  const settledWorktrees = useSidebarPullRequestStore((s) => s.settledWorktrees);
  const settledCheckedAt = useSidebarPullRequestStore((s) => s.settledCheckedAt);
  const workflowSessions = useWorkflowRunningSessions();
  const workflowWaiting = useWorkflowWaitingSessions();
  return useMemo<TaskStateSources>(
    () => ({ organization, prsBySession, worktrees: { settledWorktrees, settledCheckedAt }, workflowSessions, workflowWaiting }),
    [organization, prsBySession, settledWorktrees, settledCheckedAt, workflowSessions, workflowWaiting]
  );
}

/** What the Active list is built from; the store slices it reads, passed in so the choice can be checked on its own. */
export interface UnownedTaskInputs {
  sessions: Record<string, SessionView>;
  mainBotSessionId: string | null;
  bots: readonly Pick<BotInfo, 'id' | 'sessionId'>[];
  botTasks: readonly Pick<BotTaskInfo, 'botId' | 'sessionId'>[];
  parents: ReadonlyMap<string, string>;
  archived: (sessionId: string) => boolean;
}

/**
 * The tasks Active may list: every task no bot looks after. A bot, the work
 * sessions it started and the tasks it was given have their own place above
 * (SidebarBots), so they are left out here and never show twice. Only bots
 * whose conversation is there count: SidebarBots skips a bot without one, so
 * its work stays here rather than vanish from both lists, approvals and all.
 * Tasks from other Macs are sessions like any other and stay in.
 */
export function unownedSidebarTasks({ sessions, mainBotSessionId, bots, botTasks, parents, archived }: UnownedTaskInputs): SessionView[] {
  const shownBots = bots.filter((bot) => sessions[bot.sessionId]);
  const botSessions = new Set(shownBots.map((bot) => bot.sessionId));
  const botIds = new Set(shownBots.map((bot) => bot.id));
  const givenToBots = new Set(botTasks.filter((task) => botIds.has(task.botId)).map((task) => task.sessionId));
  return Object.values(sessions).filter(
    (session) =>
      !session.hiddenFromThreads &&
      session.id !== mainBotSessionId &&
      !botSessions.has(session.id) &&
      !botSessions.has(rootSessionOf(parents, session.id) ?? '') &&
      !givenToBots.has(session.id) &&
      session.scope !== 'dm' &&
      !session.isDraft &&
      !archived(session.id)
  );
}

/**
 * What Active lists: the unowned tasks' families with something still going
 * or waiting, or nothing at all while ownership is not known yet (`ready`).
 */
export function listUnownedActiveFamilies(
  inputs: UnownedTaskInputs & { ready: boolean; stateOf: (task: SessionView) => SidebarSessionState | null }
): TaskFamily<SessionView>[] {
  if (!inputs.ready) return [];
  return listActiveTaskFamilies(unownedSidebarTasks(inputs), (id) => rootSessionOf(inputs.parents, id), inputs.stateOf);
}

/** Whether Active can tell which tasks bots look after: both lists are in, or the first try to read them is over. */
export function sidebarOwnershipReady(state: { botsLoaded: boolean; followUpsLoaded: boolean; firstLoadSettled: boolean }): boolean {
  return state.firstLoadSettled || (state.botsLoaded && state.followUpsLoaded);
}

/**
 * Reads the bots (with the tasks they were given) and the sub-task links if
 * they are not in yet. Resolves once every read has ended, failed ones too:
 * a failed read must not keep plain tasks out of the sidebar for good.
 */
export function loadSidebarOwnership(): Promise<void> {
  const reads: Promise<unknown>[] = [];
  if (!useBotStore.getState().loaded) reads.push(useBotStore.getState().load());
  if (!useFollowUpStore.getState().loaded) reads.push(useFollowUpStore.getState().load());
  return Promise.allSettled(reads).then(() => undefined);
}

/**
 * The families Active lists: unowned tasks that are running, wait on you or
 * have a result to look at (isActiveTaskState), each with its sub-tasks.
 * Empty means the section is not shown at all. Until ownership is known it is
 * empty too, so a bot's task that arrives before the bot lists does not flash
 * up in Active on start.
 */
export function useActiveTaskFamilies(): { families: TaskFamily<SessionView>[]; sources: TaskStateSources } {
  // Bots read the same sub-task links, so they are loaded whether or not Active shows.
  const followUpsLoaded = useFollowUpStore((s) => s.loaded);
  const botsLoaded = useBotStore((s) => s.loaded);
  const [firstLoadSettled, setFirstLoadSettled] = useState(false);
  useEffect(() => {
    let alive = true;
    void loadSidebarOwnership().then(() => {
      if (alive) setFirstLoadSettled(true);
    });
    return () => {
      alive = false;
    };
  }, []);
  const ready = sidebarOwnershipReady({ botsLoaded, followUpsLoaded, firstLoadSettled });
  const proposals = useFollowUpStore((s) => s.proposals);
  const parents = useMemo(() => subSessionParents(proposals), [proposals]);
  const sessions = useAppStore((s) => s.sessions);
  const mainBotSessionId = useAppStore((s) => s.mainBotSessionId);
  const bots = useBotStore((s) => s.bots);
  const botTasks = useBotStore((s) => s.tasks);
  const sources = useTaskStateSources();
  const { organization } = sources;

  const families = useMemo(
    () =>
      listUnownedActiveFamilies({
        ready,
        sessions,
        mainBotSessionId,
        bots,
        botTasks,
        parents,
        archived: (id) => Boolean(organization.sessions[id]?.archived),
        stateOf: (task) => taskStateOf(task, sources),
      }),
    [ready, sessions, organization, parents, sources, mainBotSessionId, bots, botTasks]
  );

  return { families, sources };
}

/**
 * The sidebar's Active section: shown only while some task no bot looks
 * after is still going or waits on you. It is a drawer at the bottom of the
 * panel (ActiveSection): its heading folds the list away, and the fold is
 * remembered. Open, it lists the first five tasks, with a Show more for the rest.
 */
export function SidebarActiveSection() {
  const { families, sources } = useActiveTaskFamilies();
  const collapsed = useSidebarViewStore((s) => s.activeSectionCollapsed);
  const toggleCollapsed = useSidebarViewStore((s) => s.toggleActiveSectionCollapsed);
  const allShown = useSidebarViewStore((s) => s.activeAllShown);
  const toggleAllShown = useSidebarViewStore((s) => s.toggleActiveAllShown);
  if (families.length === 0) return null;
  return (
    <ActiveSection collapsed={collapsed} onToggle={toggleCollapsed}>
      <SidebarActiveTasks families={families} sources={sources} allShown={allShown} onToggleAllShown={toggleAllShown} />
    </ActiveSection>
  );
}

const ACTIVE_LIST_ID = 'sidebar-active-list';

/**
 * How tall the open list may be, as the drawer of SidebarScrollRegion: with
 * its heading (h-9, 2.25rem) half of the lists' region, or all the room the lists
 * above it leave when they need less than their half. Anywhere else `cqh` is
 * of the window, and the list is held to half of that.
 */
const ACTIVE_LIST_MAX_HEIGHT = 'max-h-[calc(max(50cqh,100cqh-var(--sidebar-lists-height,50cqh))-2.25rem)]';

/**
 * Active, a drawer at the bottom of the sidebar. Folded, it is its heading
 * alone, standing at the panel's end whatever the lists above do. Open, the
 * list comes out under the heading, which rises with it, and scrolls by
 * itself once it is taller than the drawer may be. The list stays mounted
 * while folded (zero high, clipped and inert), so the fold can be animated
 * both ways and the list is where you left it when it opens again.
 */
export function ActiveSection({ collapsed, onToggle, children }: { collapsed: boolean; onToggle: () => void; children: ReactNode }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  return (
    <section className="flex flex-shrink-0 flex-col" aria-label="Active" data-active-drawer={collapsed ? 'collapsed' : 'expanded'}>
      <div className="group/active flex h-9 flex-shrink-0 items-center gap-1 pl-4 pr-2 text-[13px] font-medium text-[var(--text-secondary)]" data-active-heading>
        <button
          type="button"
          data-active-toggle
          aria-expanded={!collapsed}
          aria-controls={ACTIVE_LIST_ID}
          aria-label={collapsed ? 'Expand Active' : 'Collapse Active'}
          title={collapsed ? 'Expand Active' : 'Collapse Active'}
          onClick={onToggle}
          className="no-drag -my-0.5 -ml-1 flex min-w-0 flex-1 items-center gap-1 rounded-md px-1 py-0.5 text-left font-medium text-[var(--text-secondary)] outline-none transition-colors duration-150 hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)] focus-visible:bg-[var(--sidebar-item-hover)] focus-visible:text-[var(--text-primary)]"
        >
          Active
          <ChevronRight
            aria-hidden="true"
            className={`h-3 w-3 flex-shrink-0 text-[var(--text-muted)] transition-[transform,opacity] duration-150 motion-reduce:transition-none ${
              collapsed
                ? 'opacity-100'
                : 'rotate-90 opacity-60 group-hover/active:opacity-100 group-focus-within/active:opacity-100'
            }`}
            strokeWidth={1.8}
          />
        </button>
      </div>
      {/* The row goes from no height to the list's own; the list keeps its size all the way and is only uncovered. */}
      <div
        className={`grid transition-[grid-template-rows] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
          collapsed ? 'grid-rows-[0fr]' : 'grid-rows-[1fr]'
        }`}
        data-active-fold
      >
        <div className="relative min-h-0 overflow-hidden" inert={collapsed}>
          <div
            aria-hidden="true"
            data-active-scroll-edge={scrolled ? 'visible' : 'hidden'}
            className={`${SIDEBAR_EDGE_CLASS} top-0 ${scrolled ? 'opacity-100' : 'opacity-0'}`}
          />
          <div
            ref={scrollRef}
            id={ACTIVE_LIST_ID}
            onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 0)}
            // The right padding keeps the rows' hover and selected fill clear of the scroller's thumb.
            className={`sidebar-scrollbar overflow-y-auto overflow-x-hidden pb-2 pl-2 pr-4 ${ACTIVE_LIST_MAX_HEIGHT}`}
            data-active-scroll-region
          >
            {children}
          </div>
          <CappedScrollbar scrollRef={scrollRef} />
        </div>
      </div>
    </section>
  );
}

/**
 * The Active list: the tasks you are working through, so you can move
 * between them from inside one. Finished tasks leave it; My Tasks has the
 * rest. Sub-tasks hang under the task that started them, all of them. The
 * first few of them show, the one that changed last on top; Show more brings
 * out the rest.
 */
export function SidebarActiveTasks({
  families,
  sources,
  allShown,
  onToggleAllShown,
}: {
  families: TaskFamily<SessionView>[];
  sources: TaskStateSources;
  allShown: boolean;
  onToggleAllShown: () => void;
}) {
  const { prsBySession } = sources;
  const { shown, hidden } = shownSidebarTasks(families, allShown);
  const hiddenNeedsYou = hidden.some(({ root, children }) => [root, ...children].some((task) => taskStateOf(task, sources) === 'needs-input'));
  return (
    <div className="space-y-0.5" data-active-tasks>
      {shown.map(({ root, children }) => (
        <div key={root.id} data-active-family={root.id}>
          <ActiveTaskRow
            session={root}
            state={taskStateOf(root, sources)}
            naturalState={naturalTaskStateOf(root, sources)}
            pullRequests={prsBySession[root.id] ?? undefined}
          />
          {children.map((child, index) => (
            <div key={child.id} className="relative">
              <ActiveTaskRow
                session={child}
                state={taskStateOf(child, sources)}
                naturalState={naturalTaskStateOf(child, sources)}
                pullRequests={prsBySession[child.id] ?? undefined}
                nested
              />
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute left-[15.5px] top-0 w-[10px] border-l ${TREE_LINE} ${
                  index === children.length - 1 ? 'h-[15.5px] rounded-bl-[6px] border-b' : 'bottom-0'
                }`}
              />
            </div>
          ))}
        </div>
      ))}
      {families.length > SIDEBAR_TASKS_SHOWN ? (
        <ShowMoreRow data-active-more allShown={allShown} hiddenNeedsYou={hiddenNeedsYou} onToggle={onToggleAllShown} />
      ) : null}
    </div>
  );
}

/**
 * The row closing a list that shows only its first few tasks: Show more brings
 * out the rest, Show less puts them away again. Its words start where the
 * task titles do, past the state icon. In Active a task held back that waits
 * on you says so here: it has no row of its own to say it. Under a bot the
 * row only opens the list, since the bot's own row says it for all its tasks.
 */
export function ShowMoreRow({
  allShown,
  hiddenNeedsYou = false,
  nested = false,
  onToggle,
  ...marks
}: {
  allShown: boolean;
  /** Active only: a task behind Show more waits on you. */
  hiddenNeedsYou?: boolean;
  /** Under a bot or a task, where rows are indented. */
  nested?: boolean;
  onToggle: () => void;
} & { [mark: `data-${string}`]: string | boolean | undefined }) {
  return (
    <button
      type="button"
      {...marks}
      aria-expanded={allShown}
      onClick={onToggle}
      className={`no-drag flex h-7 cursor-pointer items-center gap-2 rounded-md pl-8 pr-2 text-left text-[13px] text-[var(--text-muted)] outline-none transition-colors duration-150 hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)] focus-visible:bg-[var(--sidebar-item-hover)] focus-visible:text-[var(--text-primary)] ${
        nested ? 'w-[calc(100%-1.5rem)]' : 'w-full'
      }`}
      style={nested ? { marginLeft: CHILD_INDENT } : undefined}
    >
      <span className="min-w-0 flex-1 truncate">{allShown ? 'Show less' : 'Show more'}</span>
      {hiddenNeedsYou ? (
        <span className="flex-shrink-0 text-[12px] font-medium text-[var(--warning)]" data-show-more-needs-you>{NEEDS_YOU_LABEL}</span>
      ) : null}
    </button>
  );
}

/**
 * A task's row. In Active it has two lines: the title, then what the task
 * waits for or the start of its last answer. Under a bot (`compact`) it is the
 * title line alone, 28px, with the second line moved to the hover card; there
 * a task that waits on you says so by its icon and keeps its age, since the
 * bot's row above already says Needs you.
 */
export const ActiveTaskRow = memo(function ActiveTaskRow({
  session,
  state,
  naturalState,
  pullRequests,
  nested = false,
  compact = false,
}: {
  session: SessionView;
  state: SidebarSessionState | null;
  naturalState: SidebarSessionState | null;
  pullRequests?: GitPullRequestSummary[];
  nested?: boolean;
  /** One line, as under a bot. */
  compact?: boolean;
}) {
  const selected = useAppStore(
    (s) => s.activeSessionId === session.id && s.activeWorkspace === 'chat' && !s.showSettings
  );
  const { openMenu, menuOpen, worktreeAction } = useSessionActionsMenu(session);
  // The PR list replaces the task preview while it is open.
  const [pullRequestsOpen, setPullRequestsOpen] = useState(false);
  const now = useMinuteClock();
  // The age shown is of the same time the lists order by.
  const changedAt = taskActivityAt(session);
  const attention = state === 'needs-input' ? taskAttention(session) : null;
  const failed = attention?.tone === 'error';
  const numberLabel = taskNumberLabel(session);
  const titleReveal = useTaskTitleReveal(session.titlePending);
  const replyPreview = session.lastAssistantPreview?.trim() || null;
  const secondaryText = attention?.text || replyPreview;
  const secondaryToneClass = attention
    ? attention.tone === 'error'
      ? 'text-[var(--error)]'
      : 'text-[var(--warning)]'
    : 'text-[var(--text-muted)]';
  const titleLine = (
    <>
      <TaskStatusMenu session={session} state={state} naturalState={naturalState} failed={failed} />
      <span className="flex min-w-0 flex-1 items-center gap-1">
        {session.titlePending ? (
          <TaskTitleLoading />
        ) : (
          <span className={`min-w-0 truncate font-normal ${titleReveal}`}>{session.title}</span>
        )}
        {hasUnreadCodexMessage(session) && <span title="Unread agent message" data-async-unread className="size-2 shrink-0 rounded-full bg-[var(--accent)]" />}
        {numberLabel && (
          <span data-sidebar-task-number className="shrink-0 text-[12px] font-normal tabular-nums text-[var(--text-muted)]">
            {numberLabel}
          </span>
        )}
      </span>
      {session.pinned && (
        <PinFilled role="img" aria-label="Pinned" className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
      )}
      <SessionWorktreeMarks
        worktreeAction={worktreeAction}
        pullRequests={pullRequests}
        onPullRequestsOpenChange={setPullRequestsOpen}
      />
      {state === 'needs-input' && !failed && !compact ? (
        // What it waits for is yours to do: said in words, where the age would be.
        <span className="flex-shrink-0 text-[12px] font-medium text-[var(--warning)]" data-task-needs-you>
          {NEEDS_YOU_LABEL}
        </span>
      ) : (
        <span className="flex-shrink-0 text-[12px] tabular-nums text-[var(--text-muted)]" data-task-age>
          {changedAt ? formatAge(changedAt, Math.max(now, changedAt)) : null}
        </span>
      )}
    </>
  );

  return (
    <SessionHoverCard
      session={session}
      disabled={menuOpen || pullRequestsOpen}
      side="right"
      sideOffset={8}
      hoverable
      detail={compact && secondaryText ? { text: secondaryText, tone: attention?.tone ?? 'muted' } : undefined}
      trigger={
        <div
          role="button"
          tabIndex={0}
          data-session-id={session.id}
          data-task-state={state ?? undefined}
          aria-current={selected ? 'page' : undefined}
          onClick={() => openTask(session.id)}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget) return;
            if (event.key === 'Enter') openTask(session.id);
            else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
              event.preventDefault();
              const rect = event.currentTarget.getBoundingClientRect();
              void openMenu({ x: rect.left + 12, y: rect.bottom });
            }
          }}
          onContextMenu={(event) => {
            event.preventDefault();
            void openMenu({ x: event.clientX, y: event.clientY });
          }}
          data-task-row={compact ? 'compact' : undefined}
          className={`no-drag flex cursor-pointer transition-colors duration-150 focus-visible:outline-none ${
            compact
              ? 'h-7 min-w-0 items-center gap-2 rounded-md px-2 text-[13px] leading-5'
              : 'flex-col gap-0.5 rounded-[10px] px-2 pt-1.5 pb-2'
          } ${
            selected
              ? 'bg-[var(--sidebar-item-active)] text-[var(--text-primary)]'
              : 'text-[var(--text-primary)] hover:bg-[var(--sidebar-item-hover)] focus-visible:bg-[var(--sidebar-item-hover)]'
          }`}
          style={nested ? { marginLeft: CHILD_INDENT } : undefined}
        >
          {compact ? titleLine : (
            <>
              <div className="flex h-5 w-full min-w-0 items-center gap-2 text-[13px] leading-5">{titleLine}</div>
              <div
                className={`line-clamp-2 min-h-8 w-full pl-6 text-[12px] leading-4 ${secondaryToneClass}`}
                data-active-task-preview
              >
                {secondaryText}
              </div>
            </>
          )}
        </div>
      }
    />
  );
});
