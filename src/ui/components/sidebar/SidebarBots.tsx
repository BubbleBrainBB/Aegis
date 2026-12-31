import { hasUnreadCodexMessage } from '../../utils/sidebar-view';
import { memo, useEffect, useMemo } from 'react';
import { toast } from 'sonner';
import type { BotAvatarColor, BotAvatarShape, BotInfo, BotTaskInfo } from '../../../shared/bots';
import { MAIN_BOT_NAME, MAIN_BOT_TEAM_ROLE } from '../../../shared/main-bot';
import { useAppStore } from '../../store/useAppStore';
import { changeSessionOrganization } from '../../store/useSessionOrganizationStore';
import { useWindowInFront } from '../../utils/window-focus';
import { ensureBotsLoaded, useBotStore } from '../../store/useBotStore';
import { rootSessionOf, subSessionParents, useFollowUpStore } from '../../store/useFollowUpStore';
import { useSessionActionsMenu } from '../../hooks/useSessionActionsMenu';
import { compareTasksLatestFirst, isActiveTaskState, NEEDS_YOU_LABEL, shownSidebarTasks, SIDEBAR_TASKS_SHOWN, type SidebarSessionState } from '../../utils/sidebar-view';
import { naturalTaskStateOf, openTask, taskStateOf, type TaskStateSources } from '../../utils/task-state';
import type { SessionView } from '../../types';
import { BotFace } from '../bots/BotAvatar';
import { openCreateBotDialog } from '../bots/BotDialog';
import '../bots/bot-face.css';
import { ChevronRight, Loader2, Plus } from '../icons';
import { ActiveTaskRow, ShowMoreRow, useTaskStateSources } from './SidebarActiveTasks';

const TREE_LINE = 'border-[color-mix(in_srgb,var(--text-primary)_16%,transparent)]';
const BOTS_LIST_ID = 'sidebar-bots-list';

/** A task under a bot, with where it stands. */
export interface BotTaskEntry {
  session: SessionView;
  state: SidebarSessionState | null;
}

/** A bot's row with the tasks listed under it, the one that changed last first. */
export interface BotFamily<B> {
  bot: B;
  session: SessionView;
  state: SidebarSessionState | null;
  work: BotTaskEntry[];
}

/** What the Bots list is built from; the store slices it reads, passed in so the choice can be checked on its own. */
export interface BotFamilyInputs<B> {
  bots: readonly B[];
  botTasks: readonly Pick<BotTaskInfo, 'botId' | 'sessionId'>[];
  sessions: Record<string, SessionView>;
  parents: ReadonlyMap<string, string>;
  archived: (sessionId: string) => boolean;
  stateOf: (session: SessionView) => SidebarSessionState | null;
}

/**
 * Each bot that has a conversation, with the tasks it does that are still
 * going: the ones it was given and the work sessions it started itself, the
 * one that changed last first, as the age on each row says.
 */
export function listBotFamilies<B extends Pick<BotInfo, 'id' | 'sessionId'>>({
  bots,
  botTasks,
  sessions,
  parents,
  archived,
  stateOf,
}: BotFamilyInputs<B>): BotFamily<B>[] {
  const byBotSession = new Map<string, SessionView[]>();
  // A task another bot was asked for hangs under the bot that does it, not under the one that asked.
  const givenIds = new Set(botTasks.map((task) => task.sessionId));
  for (const session of Object.values(sessions)) {
    if (givenIds.has(session.id)) continue;
    if (session.hiddenFromThreads || session.isDraft || archived(session.id)) continue;
    const root = rootSessionOf(parents, session.id);
    if (!root || root === session.id) continue;
    // Work that is done leaves the sidebar, as it does in Active; My Tasks has it.
    if (!isActiveTaskState(stateOf(session))) continue;
    byBotSession.set(root, [...(byBotSession.get(root) ?? []), session]);
  }
  // The tasks a bot was given: tasks of their own, not sub-sessions of its conversation.
  const given = new Map<string, SessionView[]>();
  for (const task of botTasks) {
    const session = sessions[task.sessionId];
    if (!session || session.hiddenFromThreads || session.isDraft || archived(session.id)) continue;
    if (!isActiveTaskState(stateOf(session))) continue;
    given.set(task.botId, [...(given.get(task.botId) ?? []), session]);
  }
  return bots.flatMap((bot) => {
    const session = sessions[bot.sessionId];
    if (!session) return [];
    const started = byBotSession.get(bot.sessionId) ?? [];
    const work = [...started, ...(given.get(bot.id) ?? []).filter((task) => !started.includes(task))]
      .sort(compareTasksLatestFirst)
      .map((child) => ({ session: child, state: stateOf(child) }));
    return [{ bot, session, state: stateOf(session), work }];
  });
}

/** How much of a bot's work runs and how much waits on you. */
export interface BotActivity {
  running: number;
  waiting: number;
}

/**
 * What a bot's row reports: its own conversation and every task of its that
 * is still going, the ones behind Show more too. Only work that runs and work
 * that waits on you count; a result waiting for review does not.
 */
export function botActivity(own: SidebarSessionState | null, work: readonly Pick<BotTaskEntry, 'state'>[]): BotActivity {
  const states = [own, ...work.map((task) => task.state)];
  return {
    running: states.filter((state) => state === 'running').length,
    waiting: states.filter((state) => state === 'needs-input').length,
  };
}

/** A bot's row as a screen reader says it: the face is hidden from it, so the state is in the name. */
export function botRowLabel(name: string, role: string | null | undefined, { running, waiting }: BotActivity): string {
  return [
    name,
    role || null,
    running ? `working on ${running} ${running === 1 ? 'task' : 'tasks'}` : null,
    waiting ? `${waiting} ${waiting === 1 ? 'needs' : 'need'} you` : null,
  ].filter(Boolean).join(', ');
}

/**
 * What the main bot's row reports: where its own conversation stands, as any
 * task's state is read (taskStateOf). It has no tasks under it. While it asks
 * you something the turn is still open, but it waits on you and does not work.
 */
export function mainBotActivity(session: SessionView | null | undefined, sources: TaskStateSources): BotActivity {
  return botActivity(session ? taskStateOf(session, sources) : null, []);
}

/** The main bot's row as a screen reader says it: it has its conversation, and no tasks to count. */
export function mainBotRowLabel({ running, waiting }: BotActivity, unread = false): string {
  const status = waiting ? 'needs you' : running ? 'working' : unread ? 'unread reply' : null;
  return [MAIN_BOT_NAME, MAIN_BOT_TEAM_ROLE, status].filter(Boolean).join(', ');
}

/** A bot with something going, as the folded Bots heading shows it. */
export interface BusyBotFace {
  id: string;
  label: string;
  shape: BotAvatarShape;
  color: BotAvatarColor;
  working: boolean;
  waiting: boolean;
  order: number;
}

/**
 * The faces beside the folded heading: bots something waits on first, then the
 * ones that only work. Idle bots are left out. The main bot is not among them:
 * its own row stands above the heading and stays when the section folds.
 */
export function busyBotFaces(faces: readonly BusyBotFace[]): BusyBotFace[] {
  const busy = faces.filter((face) => face.working || face.waiting);
  return [...busy.filter((face) => face.waiting), ...busy.filter((face) => !face.waiting)];
}

/**
 * The faces at the right of the folded Bots heading, each going on as on its
 * row: tilting while the bot works, with the amber dot while something waits.
 * One line of them: those that do not fit wrap below it, out of sight, so
 * none is cut in half.
 */
export function BusyBotFaces({ faces }: { faces: readonly BusyBotFace[] }) {
  if (faces.length === 0) return null;
  return (
    <span className="-my-1 ml-auto flex h-6 min-w-0 flex-1 flex-wrap items-center justify-end gap-x-3 gap-y-2 overflow-hidden py-0.5 pl-2 pr-1" data-bots-busy-faces>
      {faces.map((face) => (
        <span key={face.id} className="flex flex-shrink-0" title={face.label} data-bot-busy-face={face.id}>
          <BotFace shape={face.shape} color={face.color} size={20} working={face.working} waiting={face.waiting} order={face.order} />
        </span>
      ))}
    </span>
  );
}

/** What the folded heading's button is called: the busy bots are in its name, their faces being hidden from screen readers. */
export function foldedBotsLabel(faces: readonly BusyBotFace[]): string {
  return faces.length ? `Expand Bots: ${faces.map((face) => face.label).join('; ')}` : 'Expand Bots';
}

/**
 * The main bot's own place in the sidebar: one row right under the actions
 * and above the Bots heading, outside the list it manages. It is the first
 * thing in the sidebar's scroller and moves with the bots and tasks under
 * it; folding Bots leaves it where it is.
 */
export function SidebarMainBot() {
  const sessions = useAppStore((state) => state.sessions);
  const mainBotSessionId = useAppStore((state) => state.mainBotSessionId);
  const sources = useTaskStateSources();
  const mainBot = useMemo(
    () => mainBotActivity(mainBotSessionId ? sessions[mainBotSessionId] : null, sources),
    [mainBotSessionId, sessions, sources]
  );
  return (
    // The same inset as the lists it scrolls with: the right padding keeps its fill clear of the scroller's thumb.
    <div className="pl-2 pr-4 pt-2" data-sidebar-main-bot>
      <MainBotRow {...mainBot} unread={Boolean(mainBotSessionId && sources.organization.sessions[mainBotSessionId]?.unread)} />
    </div>
  );
}

/**
 * The sidebar's Bots, without the main bot, which has the row above their
 * heading (SidebarMainBot):
 * each bot by its face, name and role, with the tasks it does that are still
 * going hanging under it (the ones it was given, and the work sessions it
 * started itself), the one that changed last first. A bot with more than a
 * few shows the first of them and a Show more for the rest, each bot by itself. A bot's row says
 * what all its tasks come to: its head tilts while any of them runs, and
 * Needs you takes the place of its role while any waits on you. Folded, the
 * heading lines up the faces of the bots that have something going. Shown
 * above Active, always: the heading is where a bot is made. The list has no
 * scroller of its own; it moves with the main bot's row in the sidebar's
 * scroller, over the Active drawer.
 */
export function SidebarBots() {
  useEffect(() => ensureBotsLoaded(), []);
  const bots = useBotStore((state) => state.bots);
  const botTasks = useBotStore((state) => state.tasks);
  const collapsedBotIds = useBotStore((state) => state.collapsedBotIds);
  const allTasksShownBotIds = useBotStore((state) => state.allTasksShownBotIds);
  const toggleBotAllTasksShown = useBotStore((state) => state.toggleBotAllTasksShown);
  const sectionCollapsed = useBotStore((state) => state.sidebarSectionCollapsed);
  const toggleSectionCollapsed = useBotStore((state) => state.toggleSidebarSectionCollapsed);
  const sessions = useAppStore((state) => state.sessions);
  const proposals = useFollowUpStore((state) => state.proposals);
  const parents = useMemo(() => subSessionParents(proposals), [proposals]);
  const sources = useTaskStateSources();
  const collapsedSet = useMemo(() => new Set(collapsedBotIds), [collapsedBotIds]);
  const allTasksShownSet = useMemo(() => new Set(allTasksShownBotIds), [allTasksShownBotIds]);

  const rows = useMemo(
    () =>
      listBotFamilies({
        bots,
        botTasks,
        sessions,
        parents,
        archived: (id) => Boolean(sources.organization.sessions[id]?.archived),
        stateOf: (session) => taskStateOf(session, sources),
      }),
    [bots, botTasks, sessions, parents, sources]
  );
  const activities = useMemo(() => rows.map((row) => botActivity(row.state, row.work)), [rows]);
  const busyFaces = useMemo(
    () =>
      busyBotFaces(
        rows.map(({ bot }, index) => ({
          id: bot.id,
          label: botRowLabel(bot.name, bot.role, activities[index]),
          shape: bot.avatarShape,
          color: bot.avatarColor,
          working: activities[index].running > 0,
          waiting: activities[index].waiting > 0,
          // The main bot's head is the first in the sidebar; the bots step on from it.
          order: index + 1,
        }))
      ),
    [rows, activities]
  );
  const foldedLabel = foldedBotsLabel(busyFaces);

  return (
    <div data-sidebar-bots>
      <div className="group/bots flex items-center gap-1 pb-1.5 pl-4 pr-4 pt-5 text-[13px] font-medium text-[var(--text-secondary)]" data-bots-heading>
        <button
          type="button"
          data-bots-toggle
          aria-expanded={!sectionCollapsed}
          aria-controls={!sectionCollapsed ? BOTS_LIST_ID : undefined}
          aria-label={sectionCollapsed ? foldedLabel : 'Collapse Bots'}
          title={sectionCollapsed ? 'Expand Bots' : 'Collapse Bots'}
          onClick={toggleSectionCollapsed}
          className="no-drag -my-0.5 -ml-1 flex min-w-0 flex-1 items-center gap-1 rounded-md px-1 py-0.5 text-left font-medium text-[var(--text-secondary)] outline-none transition-colors duration-150 hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)] focus-visible:bg-[var(--sidebar-item-hover)] focus-visible:text-[var(--text-primary)]"
        >
          Bots
          <ChevronRight
            aria-hidden="true"
            className={`h-3 w-3 flex-shrink-0 text-[var(--text-muted)] transition-[transform,opacity] duration-150 ${
              sectionCollapsed
                ? 'opacity-100'
                : 'rotate-90 opacity-60 group-hover/bots:opacity-100 group-focus-within/bots:opacity-100'
            }`}
            strokeWidth={1.8}
          />
          {sectionCollapsed ? <BusyBotFaces faces={busyFaces} /> : null}
        </button>
        <button
          type="button"
          aria-label="New bot"
          title="New bot"
          data-new-bot
          onClick={() => openCreateBotDialog()}
          className={`no-drag -my-1 inline-flex h-[22px] w-[22px] items-center justify-center rounded-md text-[var(--text-muted)] outline-none transition-opacity hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)] focus-visible:bg-[var(--sidebar-item-hover)] focus-visible:opacity-100 group-hover/bots:opacity-100 ${rows.length ? 'opacity-0' : ''}`}
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>
      {!sectionCollapsed ? (
        <div
          id={BOTS_LIST_ID}
          data-bots-list
          // The right padding keeps the rows' hover and selected fill clear of the scroller's thumb, as Active's does.
          className="space-y-0.5 pl-2 pr-4"
        >
          {rows.map(({ bot, session, state, work }, index) => {
            const collapsed = collapsedSet.has(bot.id);
            const tasksListId = `sidebar-bot-tasks-${bot.id}`;
            return (
              <div key={bot.id} data-bot-family={bot.id}>
                <BotRow
                  bot={bot}
                  session={session}
                  state={state}
                  unread={hasUnreadCodexMessage(session) || work.some(child => hasUnreadCodexMessage(child.session))}
                  running={activities[index].running}
                  waiting={activities[index].waiting}
                  order={index + 1}
                  hasWork={work.length > 0}
                  collapsed={collapsed}
                  tasksListId={tasksListId}
                />
                {work.length > 0 && !collapsed ? (
                  <BotTaskList
                    botId={bot.id}
                    listId={tasksListId}
                    work={work}
                    allShown={allTasksShownSet.has(bot.id)}
                    onToggleAllShown={() => toggleBotAllTasksShown(bot.id)}
                    sources={sources}
                  />
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/**
 * A bot's tasks under its row, one line each: the first few, then Show more
 * for the rest and Show less to put them away again. The tree line drops
 * from under the bot's face and ends at the last task shown; Show more
 * stands under it, in line with the task titles, and only opens the list:
 * what waits behind it is on the bot's row.
 */
export function BotTaskList({
  botId,
  listId,
  work,
  allShown,
  onToggleAllShown,
  sources,
}: {
  botId: string;
  listId: string;
  work: readonly BotTaskEntry[];
  allShown: boolean;
  onToggleAllShown: () => void;
  sources: TaskStateSources;
}) {
  const { shown } = shownSidebarTasks(work, allShown);
  return (
    <div id={listId} data-bot-tasks={botId} className="mt-0.5">
      {shown.map(({ session: child, state: childState }, index) => (
        <div key={child.id} className="relative">
          <ActiveTaskRow
            session={child}
            state={childState}
            naturalState={naturalTaskStateOf(child, sources)}
            pullRequests={sources.prsBySession[child.id] ?? undefined}
            nested
            compact
          />
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute left-[19.5px] top-0 w-2 border-l ${TREE_LINE} ${
              index === shown.length - 1 ? 'h-[14px] rounded-bl-[6px] border-b' : 'bottom-0'
            }`}
          />
        </div>
      ))}
      {work.length > SIDEBAR_TASKS_SHOWN ? (
        <ShowMoreRow data-bot-tasks-more={botId} allShown={allShown} nested onToggle={onToggleAllShown} />
      ) : null}
    </div>
  );
}

// Two lines, 44px: the face, then the name over the role or Needs you.
const ROW = 'no-drag flex h-11 cursor-pointer items-center gap-2.5 rounded-lg px-2 text-[13px] transition-colors duration-150 focus-visible:outline-none';
const WHO = 'flex min-w-0 flex-1 flex-col';
const NAME = 'truncate font-medium leading-[18px]';
const SECOND_LINE = 'bot-row-second-line truncate text-[12px] leading-4';
const ROW_ON = 'bg-[var(--sidebar-item-active)] text-[var(--text-primary)]';
const ROW_OFF = 'text-[var(--text-primary)] hover:bg-[var(--sidebar-item-hover)] focus-visible:bg-[var(--sidebar-item-hover)]';

/**
 * The main bot: the manager of the others, on a row of its own above them
 * (SidebarMainBot). Its conversation is made the first time it is opened. Its
 * row says where that conversation stands the way a bot's row does: the head tilts while it works, and Needs you with the amber
 * dot takes over while it waits on you.
 */
export const MainBotRow = memo(function MainBotRow({ running, waiting, unread = false }: BotActivity & { unread?: boolean }) {
  const sessionId = useAppStore((s) => s.mainBotSessionId);
  const openMainBot = useAppStore((s) => s.openMainBot);
  const selected = useAppStore((s) => Boolean(s.mainBotSessionId) && s.activeSessionId === s.mainBotSessionId &&
    s.activeWorkspace === 'chat' && !s.showSettings && !s.showNewSession && (!s.rightPanelFullscreen || s.rightPanelFullscreenChat));
  const hydrated = useAppStore((s) => Boolean(sessionId && s.sessions[sessionId]?.hydrated));
  const inFront = useWindowInFront();
  const reading = selected && inFront && hydrated;
  useEffect(() => {
    if (!sessionId || !unread || !reading) return;
    void changeSessionOrganization({ kind: 'unread', sessionId, unread: false }).catch(error => toast.error(String(error)));
  }, [sessionId, unread, reading]);
  const asyncUnread = useAppStore(s => hasUnreadCodexMessage(sessionId ? s.sessions[sessionId] : undefined));
  const showUnread = unread && !reading && !running && !waiting;
  return (
    <div
      role="button"
      tabIndex={0}
      data-main-bot-row
      data-session-id={sessionId ?? undefined}
      data-bot-working={running > 0 ? '' : undefined}
      data-bot-waiting={waiting > 0 ? '' : undefined}
      aria-current={selected ? 'page' : undefined}
      aria-label={mainBotRowLabel({ running, waiting }, showUnread)}
      title={`${MAIN_BOT_NAME} hands your tasks to the bots, and to agents.`}
      onClick={() => void openMainBot()}
      onKeyDown={(event) => { if (event.target === event.currentTarget && event.key === 'Enter') void openMainBot(); }}
      className={`${ROW} ${selected ? ROW_ON : ROW_OFF}`}
    >
      <BotFace shape="circle" color="black" working={running > 0} waiting={waiting > 0} />
      <span className={WHO}>
        <span className={NAME}>{MAIN_BOT_NAME}</span>
        {waiting > 0 ? (
          <span className={`${SECOND_LINE} font-medium text-[var(--warning)]`} data-task-needs-you>{NEEDS_YOU_LABEL}</span>
        ) : (
          <span className={`${SECOND_LINE} text-[var(--text-muted)]`} data-bot-role>{MAIN_BOT_TEAM_ROLE}</span>
        )}
      </span>
      {asyncUnread && <span title="Unread agent message" data-async-unread className="size-2 shrink-0 rounded-full bg-[var(--accent)]" />}
      {!waiting && (running > 0 || (showUnread && !asyncUnread)) ? (
        <span className="flex h-5 w-5 shrink-0 items-center justify-center" aria-hidden="true"
          data-main-bot-status={running ? 'working' : 'unread'} title={running ? 'Working' : 'Unread reply'}>
          {running ? (
            <Loader2 className="h-4 w-4 animate-spin text-[var(--text-secondary)]" />
          ) : (
            <span className="h-2 w-2 rounded-full bg-[var(--accent)]" />
          )}
        </span>
      ) : null}
    </div>
  );
});

export const BotRow = memo(function BotRow({
  bot,
  session,
  state,
  unread,
  running,
  waiting,
  order,
  hasWork,
  collapsed,
  tasksListId,
}: {
  bot: BotInfo;
  session: SessionView;
  /** Where the bot's own conversation stands. */
  state: SidebarSessionState | null;
  unread?: boolean;
  /** How many of its conversation and tasks run, and how many wait on you: what the row reports. */
  running: number;
  waiting: number;
  /** Where the bot stands in the list; staggers the tilt. */
  order: number;
  hasWork: boolean;
  collapsed: boolean;
  tasksListId: string;
}) {
  const selected = useAppStore((s) => s.activeSessionId === session.id && s.activeWorkspace === 'chat' && !s.showSettings && !s.showNewSession);
  const { openMenu } = useSessionActionsMenu(session);
  const expanded = !collapsed;

  return (
    <div
      role="button"
      tabIndex={0}
      data-session-id={session.id}
      data-bot-row={bot.id}
      data-bot-tasks-collapsed={hasWork ? String(collapsed) : undefined}
      data-task-state={state ?? undefined}
      data-bot-working={running > 0 ? '' : undefined}
      data-bot-waiting={waiting > 0 ? '' : undefined}
      aria-current={selected ? 'page' : undefined}
      aria-label={botRowLabel(bot.name, bot.role, { running, waiting })}
      title={bot.instructions || undefined}
      onClick={() => openTask(session.id)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === 'Enter') openTask(session.id);
        else if (hasWork && event.key === 'ArrowLeft' && !collapsed) {
          event.preventDefault();
          useBotStore.getState().setBotCollapsed(bot.id, true);
        } else if (hasWork && event.key === 'ArrowRight' && collapsed) {
          event.preventDefault();
          useBotStore.getState().setBotCollapsed(bot.id, false);
        } else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
          event.preventDefault();
          const rect = event.currentTarget.getBoundingClientRect();
          void openMenu({ x: rect.left + 12, y: rect.bottom });
        }
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        void openMenu({ x: event.clientX, y: event.clientY });
      }}
      className={`${ROW} ${selected ? ROW_ON : ROW_OFF}`}
    >
      <BotFace shape={bot.avatarShape} color={bot.avatarColor} working={running > 0} waiting={waiting > 0} order={order} />
      <span className={WHO}>
        <span className={NAME}>{bot.name}</span>
        {waiting > 0 ? (
          // One Needs you for all of the bot's tasks, however many wait; the role gives way to it.
          <span className={`${SECOND_LINE} font-medium text-[var(--warning)]`} data-task-needs-you>{NEEDS_YOU_LABEL}</span>
        ) : bot.role ? (
          <span className={`${SECOND_LINE} text-[var(--text-muted)]`} data-bot-role>{bot.role}</span>
        ) : null}
      </span>
      {unread && <span title="Unread agent message" data-async-unread className="size-2 shrink-0 rounded-full bg-[var(--accent)]" />}
      {hasWork ? (
        <button
          type="button"
          data-bot-tasks-toggle={bot.id}
          aria-expanded={expanded}
          aria-controls={expanded ? tasksListId : undefined}
          aria-label={collapsed ? `Show ${bot.name} tasks` : `Hide ${bot.name} tasks`}
          title={collapsed ? 'Show tasks' : 'Hide tasks'}
          onClick={(event) => {
            event.stopPropagation();
            useBotStore.getState().toggleBotCollapsed(bot.id);
          }}
          onMouseDown={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
          }}
          className="no-drag -mr-1 inline-flex h-[22px] w-[22px] flex-shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] outline-none transition-colors duration-150 hover:bg-[var(--sidebar-item-active)] hover:text-[var(--text-primary)] focus-visible:bg-[var(--sidebar-item-active)] focus-visible:text-[var(--text-primary)]"
        >
          <ChevronRight
            aria-hidden="true"
            className={`h-3.5 w-3.5 flex-shrink-0 transition-transform duration-150 ${expanded ? 'rotate-90' : ''}`}
            strokeWidth={1.8}
          />
        </button>
      ) : null}
    </div>
  );
});
