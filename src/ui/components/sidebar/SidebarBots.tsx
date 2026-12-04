import { memo, useEffect, useMemo } from 'react';
import type { BotInfo } from '../../../shared/bots';
import { MAIN_BOT_NAME, MAIN_BOT_TEAM_ROLE } from '../../../shared/main-bot';
import { useAppStore } from '../../store/useAppStore';
import { ensureBotsLoaded, useBotStore } from '../../store/useBotStore';
import { rootSessionOf, subSessionParents, useFollowUpStore } from '../../store/useFollowUpStore';
import { useSessionActionsMenu } from '../../hooks/useSessionActionsMenu';
import { useMinuteClock } from '../../hooks/useMinuteClock';
import { formatAge, isActiveTaskState, NEEDS_YOU_LABEL, type SidebarSessionState } from '../../utils/sidebar-view';
import { naturalTaskStateOf, openTask, taskStateOf } from '../../utils/task-state';
import type { SessionView } from '../../types';
import { BotAvatar } from '../bots/BotAvatar';
import { openCreateBotDialog } from '../bots/BotDialog';
import { Plus } from '../icons';
import { ActiveTaskRow, useTaskStateSources } from './SidebarActiveTasks';

const TREE_LINE = 'border-[color-mix(in_srgb,var(--text-primary)_16%,transparent)]';

/**
 * The sidebar's Bots: the main bot first, which manages the others, then
 * each bot by its face, name and role, with the tasks it does that are still
 * going hanging under it (the ones it was given, and the work sessions it
 * started itself). Shown above Active, always: the heading is where a bot is
 * made.
 */
export function SidebarBots() {
  useEffect(() => ensureBotsLoaded(), []);
  const bots = useBotStore((state) => state.bots);
  const botTasks = useBotStore((state) => state.tasks);
  const sessions = useAppStore((state) => state.sessions);
  const proposals = useFollowUpStore((state) => state.proposals);
  const parents = useMemo(() => subSessionParents(proposals), [proposals]);
  const sources = useTaskStateSources();
  const { prsBySession } = sources;

  const rows = useMemo(() => {
    const byBotSession = new Map<string, SessionView[]>();
    // A task another bot was asked for hangs under the bot that does it, not under the one that asked.
    const givenIds = new Set(botTasks.map((task) => task.sessionId));
    for (const session of Object.values(sessions)) {
      if (givenIds.has(session.id)) continue;
      if (session.hiddenFromThreads || session.isDraft || sources.organization.sessions[session.id]?.archived) continue;
      const root = rootSessionOf(parents, session.id);
      if (!root || root === session.id) continue;
      // Work that is done leaves the sidebar, as it does in Active; My Tasks has it.
      if (!isActiveTaskState(taskStateOf(session, sources))) continue;
      byBotSession.set(root, [...(byBotSession.get(root) ?? []), session]);
    }
    // The tasks a bot was given: tasks of their own, not sub-sessions of its conversation.
    const given = new Map<string, SessionView[]>();
    for (const task of botTasks) {
      const session = sessions[task.sessionId];
      if (!session || session.hiddenFromThreads || session.isDraft || sources.organization.sessions[session.id]?.archived) continue;
      if (!isActiveTaskState(taskStateOf(session, sources))) continue;
      given.set(task.botId, [...(given.get(task.botId) ?? []), session]);
    }
    return bots.flatMap((bot) => {
      const session = sessions[bot.sessionId];
      if (!session) return [];
      const started = byBotSession.get(bot.sessionId) ?? [];
      const work = [...started, ...(given.get(bot.id) ?? []).filter((task) => !started.includes(task))].sort(
        (left, right) => (left.createdAt ?? left.updatedAt) - (right.createdAt ?? right.updatedAt),
      );
      return [{ bot, session, work }];
    });
  }, [bots, botTasks, sessions, parents, sources]);

  return (
    <div data-sidebar-bots>
      <div className="group/bots flex items-center pb-1.5 pl-4 pr-2 pt-5 text-[13px] font-medium text-[var(--text-secondary)]" data-bots-heading>
        <span className="min-w-0 flex-1">Bots</span>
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
      <div className="space-y-0.5 px-2">
        <MainBotRow />
        {rows.map(({ bot, session, work }) => (
          <div key={bot.id} data-bot-family={bot.id}>
            <BotRow bot={bot} session={session} state={taskStateOf(session, sources)} />
            {work.map((child, index) => (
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
                    index === work.length - 1 ? 'h-[15.5px] rounded-bl-[6px] border-b' : 'bottom-0'
                  }`}
                />
              </div>
            ))}
          </div>
        ))}
      </div>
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

const BotRow = memo(function BotRow({ bot, session, state }: { bot: BotInfo; session: SessionView; state: SidebarSessionState | null }) {
  const selected = useAppStore((s) => s.activeSessionId === session.id && s.activeWorkspace === 'chat' && !s.showSettings && !s.showNewSession);
  const { openMenu } = useSessionActionsMenu(session);
  const now = useMinuteClock();
  return (
    <div
      role="button"
      tabIndex={0}
      data-session-id={session.id}
      data-bot-row={bot.id}
      data-task-state={state ?? undefined}
      aria-current={selected ? 'page' : undefined}
      title={bot.instructions || undefined}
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
      ) : (
        <span className="flex-shrink-0 text-[12px] tabular-nums text-[var(--text-muted)]" data-task-age>
          {formatAge(session.updatedAt, Math.max(now, session.updatedAt))}
        </span>
      )}
    </div>
  );
});
