import { memo, useEffect, useMemo, useState } from 'react';
import { useAppStore } from '../../store/useAppStore';
import { useBotStore } from '../../store/useBotStore';
import { useSessionOrganization } from '../../store/useSessionOrganizationStore';
import { useSidebarPullRequests, useSidebarPullRequestStore } from '../../store/useSidebarPullRequests';
import { rootSessionOf, subSessionParents, useFollowUpStore } from '../../store/useFollowUpStore';
import { useWorkflowRunningSessions, useWorkflowWaitingSessions } from '../../store/useWorkflowStore';
import { useSessionActionsMenu } from '../../hooks/useSessionActionsMenu';
import { useMinuteClock } from '../../hooks/useMinuteClock';
import { formatAge, listActiveTaskFamilies, NEEDS_YOU_LABEL, taskAttention, type SidebarSessionState } from '../../utils/sidebar-view';
import { naturalTaskStateOf, openTask, taskStateOf, type TaskStateSources } from '../../utils/task-state';
import { PinFilled } from '../icons';
import { TaskStatusMenu } from '../TaskStatusMenu';
import { TaskTitleLoading, useTaskTitleReveal } from '../TaskTitleLoading';
import { SessionHoverCard, SessionWorktreeMarks } from '../SessionHoverCard';
import type { GitPullRequestSummary } from '../../../shared/types';
import type { SessionView } from '../../types';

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

/**
 * The sidebar's Active list: the tasks you are working through, so you can
 * move between them from inside one. Finished tasks leave it; My Tasks has
 * the rest. Sub-tasks hang under the task that started them, all of them.
 */
export function SidebarActiveTasks() {
  const followUpsLoaded = useFollowUpStore((s) => s.loaded);
  useEffect(() => {
    if (!followUpsLoaded) void useFollowUpStore.getState().load();
  }, [followUpsLoaded]);
  const proposals = useFollowUpStore((s) => s.proposals);
  const parents = useMemo(() => subSessionParents(proposals), [proposals]);
  const sessions = useAppStore((s) => s.sessions);
  const mainBotSessionId = useAppStore((s) => s.mainBotSessionId);
  const bots = useBotStore((s) => s.bots);
  const botTasks = useBotStore((s) => s.tasks);
  const sources = useTaskStateSources();
  const { organization, prsBySession } = sources;

  const families = useMemo(() => {
    // A bot, the work sessions it started and the tasks it was given have their own place above this list (SidebarBots).
    const botSessions = new Set(bots.map((bot) => bot.sessionId));
    const botIds = new Set(bots.filter((bot) => sessions[bot.sessionId]).map((bot) => bot.id));
    const givenToBots = new Set(botTasks.filter((task) => botIds.has(task.botId)).map((task) => task.sessionId));
    const tasks = Object.values(sessions).filter(
      (session) =>
        !session.hiddenFromThreads &&
        session.id !== mainBotSessionId &&
        !botSessions.has(session.id) &&
        !botSessions.has(rootSessionOf(parents, session.id) ?? '') &&
        !givenToBots.has(session.id) &&
        session.scope !== 'dm' &&
        !session.isDraft &&
        !organization.sessions[session.id]?.archived
    );
    return listActiveTaskFamilies(tasks, (id) => rootSessionOf(parents, id), (task) => taskStateOf(task, sources));
  }, [sessions, organization, parents, sources, mainBotSessionId, bots, botTasks]);

  if (families.length === 0) {
    return <div className="px-2 py-1 text-[13px] text-[var(--text-muted)]" data-active-tasks-empty>No active tasks</div>;
  }

  return (
    <div className="space-y-0.5" data-active-tasks>
      {families.map(({ root, children }) => (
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
    </div>
  );
}

export const ActiveTaskRow = memo(function ActiveTaskRow({
  session,
  state,
  naturalState,
  pullRequests,
  nested = false,
}: {
  session: SessionView;
  state: SidebarSessionState | null;
  naturalState: SidebarSessionState | null;
  pullRequests?: GitPullRequestSummary[];
  nested?: boolean;
}) {
  const selected = useAppStore(
    (s) => s.activeSessionId === session.id && s.activeWorkspace === 'chat' && !s.showSettings
  );
  const { openMenu, menuOpen, worktreeAction } = useSessionActionsMenu(session);
  // The PR list replaces the task preview while it is open.
  const [pullRequestsOpen, setPullRequestsOpen] = useState(false);
  const now = useMinuteClock();
  const attention = state === 'needs-input' ? taskAttention(session) : null;
  const failed = attention?.tone === 'error';
  const titleReveal = useTaskTitleReveal(session.titlePending);
  const replyPreview = session.lastAssistantPreview?.trim() || null;
  const secondaryText = attention?.text || replyPreview;
  const secondaryToneClass = attention
    ? attention.tone === 'error'
      ? 'text-[var(--error)]'
      : 'text-[var(--warning)]'
    : 'text-[var(--text-muted)]';

  return (
    <SessionHoverCard
      session={session}
      disabled={menuOpen || pullRequestsOpen}
      side="right"
      sideOffset={8}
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
          className={`no-drag flex cursor-pointer flex-col gap-0.5 rounded-[10px] px-2 pt-1.5 pb-2 transition-colors duration-150 focus-visible:outline-none ${
            selected
              ? 'bg-[var(--sidebar-item-active)] text-[var(--text-primary)]'
              : 'text-[var(--text-primary)] hover:bg-[var(--sidebar-item-hover)] focus-visible:bg-[var(--sidebar-item-hover)]'
          }`}
          style={nested ? { marginLeft: CHILD_INDENT } : undefined}
        >
          <div className="flex h-5 w-full min-w-0 items-center gap-2 text-[13px] leading-5">
            <TaskStatusMenu session={session} state={state} naturalState={naturalState} failed={failed} />
            {session.titlePending ? (
              <span className="flex min-w-0 flex-1 items-center"><TaskTitleLoading /></span>
            ) : (
              <span className={`min-w-0 flex-1 truncate font-normal ${titleReveal}`}>{session.title}</span>
            )}
            {session.pinned && (
              <PinFilled role="img" aria-label="Pinned" className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
            )}
            <SessionWorktreeMarks
              session={session}
              worktreeAction={worktreeAction}
              pullRequests={pullRequests}
              onPullRequestsOpenChange={setPullRequestsOpen}
            />
            {state === 'needs-input' && !failed ? (
              // What it waits for is yours to do: said in words, where the age would be.
              <span className="flex-shrink-0 text-[12px] font-medium text-[var(--warning)]" data-task-needs-you>
                {NEEDS_YOU_LABEL}
              </span>
            ) : (
              <span className="flex-shrink-0 text-[12px] tabular-nums text-[var(--text-muted)]" data-task-age>
                {formatAge(session.updatedAt, Math.max(now, session.updatedAt))}
              </span>
            )}
          </div>
          <div
            className={`line-clamp-2 min-h-8 w-full pl-6 text-[12px] leading-4 ${secondaryToneClass}`}
            data-active-task-preview
          >
            {secondaryText}
          </div>
        </div>
      }
    />
  );
});
