import { memo, useEffect, useMemo } from 'react';
import type { BotInfo, BotTaskInfo } from '../../../shared/bots';
import { MAIN_BOT_NAME, MAIN_BOT_TEAM_ROLE } from '../../../shared/main-bot';
import { useAppStore } from '../../store/useAppStore';
import { ensureBotsLoaded, useBotStore } from '../../store/useBotStore';
import { rootSessionOf, subSessionParents, useFollowUpStore } from '../../store/useFollowUpStore';
import { useSessionActionsMenu } from '../../hooks/useSessionActionsMenu';
import { compareTasksNewestFirst, isActiveTaskState, NEEDS_YOU_LABEL, shownSidebarTasks, SIDEBAR_TASKS_SHOWN, type SidebarSessionState } from '../../utils/sidebar-view';
import { naturalTaskStateOf, openTask, taskStateOf, type TaskStateSources } from '../../utils/task-state';
import type { SessionView } from '../../types';
import { BotAvatar } from '../bots/BotAvatar';
import { openCreateBotDialog } from '../bots/BotDialog';
import { ChevronRight, Plus } from '../icons';
import { ActiveTaskRow, ShowMoreRow, useTaskStateSources } from './SidebarActiveTasks';

const TREE_LINE = 'border-[color-mix(in_srgb,var(--text-primary)_16%,transparent)]';
const BOTS_LIST_ID = 'sidebar-bots-list';

/** A task under a bot, with where it stands. */
export interface BotTaskEntry {
  session: SessionView;
  state: SidebarSessionState | null;
}

/** A bot's row with the tasks listed under it, the newest first. */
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
 * newest first.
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
      .sort(compareTasksNewestFirst)
      .map((child) => ({ session: child, state: stateOf(child) }));
    return [{ bot, session, state: stateOf(session), work }];
  });
}

/**
 * The sidebar's Bots: the main bot first, which manages the others, then
 * each bot by its face, name and role, with the tasks it does that are still
 * going hanging under it (the ones it was given, and the work sessions it
 * started itself), the newest first. A bot with more than a few shows the
 * newest and a Show more for the rest, each bot by itself. Shown above
 * Active, always: the heading is where a bot is made. The list has no
 * scroller of its own; it moves with the rest of the sidebar.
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

  return (
    <div data-sidebar-bots>
      <div className="group/bots flex items-center gap-1 pb-1.5 pl-4 pr-4 pt-5 text-[13px] font-medium text-[var(--text-secondary)]" data-bots-heading>
        <button
          type="button"
          data-bots-toggle
          aria-expanded={!sectionCollapsed}
          aria-controls={!sectionCollapsed ? BOTS_LIST_ID : undefined}
          aria-label={sectionCollapsed ? 'Expand Bots' : 'Collapse Bots'}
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
          <MainBotRow />
          {rows.map(({ bot, session, state, work }) => {
            const collapsed = collapsedSet.has(bot.id);
            const tasksListId = `sidebar-bot-tasks-${bot.id}`;
            return (
              <div key={bot.id} data-bot-family={bot.id}>
                <BotRow
                  bot={bot}
                  session={session}
                  state={state}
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
 * A bot's tasks under its row: the newest few, then Show more for the rest
 * and Show less to put them away again. The tree line ends at the last task
 * shown; Show more stands under it, in line with the task titles.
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
  const { shown, hidden } = shownSidebarTasks(work, allShown);
  const hiddenNeedsYou = hidden.some((task) => task.state === 'needs-input');
  return (
    <div id={listId} data-bot-tasks={botId}>
      {shown.map(({ session: child, state: childState }, index) => (
        <div key={child.id} className="relative">
          <ActiveTaskRow
            session={child}
            state={childState}
            naturalState={naturalTaskStateOf(child, sources)}
            pullRequests={sources.prsBySession[child.id] ?? undefined}
            nested
          />
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute left-[15.5px] top-0 w-[10px] border-l ${TREE_LINE} ${
              index === shown.length - 1 ? 'h-[15.5px] rounded-bl-[6px] border-b' : 'bottom-0'
            }`}
          />
        </div>
      ))}
      {work.length > SIDEBAR_TASKS_SHOWN ? (
        <ShowMoreRow data-bot-tasks-more={botId} allShown={allShown} hiddenNeedsYou={hiddenNeedsYou} nested onToggle={onToggleAllShown} />
      ) : null}
    </div>
  );
}

const ROW = 'no-drag flex h-7 cursor-pointer items-center gap-2 rounded-md px-2 text-[13px] transition-colors duration-150 focus-visible:outline-none';
const ROW_ON = 'bg-[var(--sidebar-item-active)] text-[var(--text-primary)]';
const ROW_OFF = 'text-[var(--text-primary)] hover:bg-[var(--sidebar-item-hover)] focus-visible:bg-[var(--sidebar-item-hover)]';

/** The main bot: the manager of the others. Its conversation is made the first time it is opened. */
const MainBotRow = memo(function MainBotRow() {
  const sessionId = useAppStore((s) => s.mainBotSessionId);
  const openMainBot = useAppStore((s) => s.openMainBot);
  const selected = useAppStore((s) => Boolean(s.mainBotSessionId) && s.activeSessionId === s.mainBotSessionId && s.activeWorkspace === 'chat' && !s.showSettings && !s.showNewSession);
  const working = useAppStore((s) => (s.mainBotSessionId ? s.sessions[s.mainBotSessionId]?.status === 'running' : false));
  return (
    <div
      role="button"
      tabIndex={0}
      data-main-bot-row
      data-session-id={sessionId ?? undefined}
      aria-current={selected ? 'page' : undefined}
      title={`${MAIN_BOT_NAME} hands your tasks to the bots, and to agents.`}
      onClick={() => void openMainBot()}
      onKeyDown={(event) => { if (event.target === event.currentTarget && event.key === 'Enter') void openMainBot(); }}
      className={`${ROW} ${selected ? ROW_ON : ROW_OFF}`}
    >
      <BotAvatar shape="circle" color="black" size={16} />
      <span className="min-w-0 truncate">{MAIN_BOT_NAME}</span>
      <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--text-muted)]" data-bot-role>{MAIN_BOT_TEAM_ROLE}</span>
      {working ? <span className="flex-shrink-0 text-[12px] text-[var(--text-muted)]" data-bot-working>Working</span> : null}
    </div>
  );
});

const BotRow = memo(function BotRow({
  bot,
  session,
  state,
  hasWork,
  collapsed,
  tasksListId,
}: {
  bot: BotInfo;
  session: SessionView;
  state: SidebarSessionState | null;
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
      aria-current={selected ? 'page' : undefined}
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
      className={`no-drag flex h-7 cursor-pointer items-center gap-2 rounded-md px-2 text-[13px] transition-colors duration-150 focus-visible:outline-none ${
        selected
          ? 'bg-[var(--sidebar-item-active)] text-[var(--text-primary)]'
          : 'text-[var(--text-primary)] hover:bg-[var(--sidebar-item-hover)] focus-visible:bg-[var(--sidebar-item-hover)]'
      }`}
    >
      <BotAvatar shape={bot.avatarShape} color={bot.avatarColor} size={16} />
      <span className={`min-w-0 truncate ${bot.role ? '' : 'flex-1'}`}>{bot.name}</span>
      {bot.role ? <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--text-muted)]" data-bot-role>{bot.role}</span> : null}
      {state === 'needs-input' ? (
        <span className="flex-shrink-0 text-[12px] font-medium text-[var(--warning)]" data-task-needs-you>{NEEDS_YOU_LABEL}</span>
      ) : state === 'running' ? (
        <span className="flex-shrink-0 text-[12px] text-[var(--text-muted)]" data-bot-working>Working</span>
      ) : null}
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
