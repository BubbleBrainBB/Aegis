import { memo, useEffect, useMemo } from 'react';
import type { BotInfo } from '../../../shared/bots';
import { useAppStore } from '../../store/useAppStore';
import { ensureBotsLoaded, useBotStore } from '../../store/useBotStore';
import { rootSessionOf, subSessionParents, useFollowUpStore } from '../../store/useFollowUpStore';
import { useSessionActionsMenu } from '../../hooks/useSessionActionsMenu';
import { useMinuteClock } from '../../hooks/useMinuteClock';
import { formatAge, isActiveTaskState, NEEDS_YOU_LABEL, type SidebarSessionState } from '../../utils/sidebar-view';
import { naturalTaskStateOf, openTask, taskStateOf } from '../../utils/task-state';
import type { SessionView } from '../../types';
import { BotAvatar } from '../bots/BotAvatar';
import { ActiveTaskRow, useTaskStateSources } from './SidebarActiveTasks';

const TREE_LINE = 'border-[color-mix(in_srgb,var(--text-primary)_16%,transparent)]';

/**
 * The sidebar's Bots: the conversations given a name and a face, each with
 * the work sessions it started that are still going hanging under it. Shown
 * above Active once there is one.
 */
export function SidebarBots() {
  useEffect(() => ensureBotsLoaded(), []);
  const bots = useBotStore((state) => state.bots);
  const sessions = useAppStore((state) => state.sessions);
  const proposals = useFollowUpStore((state) => state.proposals);
  const parents = useMemo(() => subSessionParents(proposals), [proposals]);
  const sources = useTaskStateSources();
  const { prsBySession } = sources;

  const rows = useMemo(() => {
    const byBotSession = new Map<string, SessionView[]>();
    for (const session of Object.values(sessions)) {
      if (session.hiddenFromThreads || session.isDraft || sources.organization.sessions[session.id]?.archived) continue;
      const root = rootSessionOf(parents, session.id);
      if (!root || root === session.id) continue;
      // Work that is done leaves the sidebar, as it does in Active; My Tasks has it.
      if (!isActiveTaskState(taskStateOf(session, sources))) continue;
      byBotSession.set(root, [...(byBotSession.get(root) ?? []), session]);
    }
    return bots.flatMap((bot) => {
      const session = sessions[bot.sessionId];
      if (!session) return [];
      const work = (byBotSession.get(bot.sessionId) ?? []).sort((left, right) => (left.createdAt ?? left.updatedAt) - (right.createdAt ?? right.updatedAt));
      return [{ bot, session, work }];
    });
  }, [bots, sessions, parents, sources]);

  if (rows.length === 0) return null;

  return (
    <div data-sidebar-bots>
      <div className="pb-1.5 pl-4 pr-2 pt-5 text-[13px] font-medium text-[var(--text-secondary)]" data-bots-heading>
        Bots
      </div>
      <div className="space-y-0.5 px-2">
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
      title={bot.description || undefined}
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
      <span className="min-w-0 flex-1 truncate">{bot.name}</span>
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
