import { toast } from 'sonner';
import { useAppStore } from '../store/useAppStore';
import { useBotOfSession } from '../store/useBotStore';
import { BotAvatar } from './bots/BotAvatar';
import { findProposalForChild, useFollowUpStore } from '../store/useFollowUpStore';
import { useSidebarViewStore } from '../store/useSidebarViewStore';
import { getProjectLabel } from '../utils/sidebar-view';
import { formatTaskNumber } from '../utils/task-mentions';
import type { SessionView } from '../types';
import { Loader2, Monitor } from './icons';
import { SessionActionsMenu } from './SessionActionsMenu';
import { getSessionProjectPath } from './SessionHoverCard';
import { SessionTitleEditor } from './SessionTitleEditor';

/** Show the task's project. Return to the matching list filter, or to all tasks. */
function TasksCrumb({ session }: { session: SessionView }) {
  const viewProject = useSidebarViewStore((state) => state.project);
  const taskProject = session.isChat ? null : getSessionProjectPath(session);
  const label = taskProject ? getProjectLabel(taskProject) : 'My Tasks';
  const returnProject = viewProject === taskProject ? viewProject : null;
  return (
    <>
      <button
        type="button"
        className="no-drag min-w-0 max-w-[40%] flex-shrink-0 truncate text-[length:inherit] font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
        title={`Back to ${returnProject ? label : 'My Tasks'}`}
        onClick={() => {
          useSidebarViewStore.getState().setOption('project', returnProject);
          useAppStore.getState().setActiveWorkspace('tasks');
        }}
        data-session-tasks-crumb
      >
        {label}
      </button>
      <span className="flex-shrink-0 text-[var(--text-muted)]" aria-hidden="true">/</span>
    </>
  );
}

/** For a sub-session: the session that started it, one click back. */
function ParentCrumb({ sessionId }: { sessionId: string }) {
  const parentId = useFollowUpStore((state) => {
    const link = findProposalForChild(state.proposals, sessionId);
    return link && link.detachedAt === null ? link.parentSessionId : null;
  });
  const parentTitle = useAppStore((state) => (parentId ? state.sessions[parentId]?.title : undefined));
  if (!parentId || !parentTitle) return null;
  return (
    <>
      <button
        type="button"
        className="no-drag min-w-0 max-w-[40%] flex-shrink truncate text-[length:inherit] font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
        title={`Open ${parentTitle}`}
        onClick={() => useAppStore.getState().setActiveSession(parentId)}
        data-session-parent-crumb
      >
        {parentTitle}
      </button>
      <span className="flex-shrink-0 text-[var(--text-muted)]" aria-hidden="true">›</span>
    </>
  );
}

/** The task's short number, the handle to type after `#` in another task's composer. A click copies it. */
function TaskNumber({ number }: { number: number }) {
  const label = formatTaskNumber(number);
  return (
    <button
      type="button"
      className="no-drag flex-shrink-0 rounded-md text-[12.5px] font-normal tabular-nums text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
      title="Copy task number"
      onClick={() => {
        void navigator.clipboard.writeText(label).then(
          () => toast.success(`Copied ${label}`),
          () => toast.error('Could not copy the task number.')
        );
      }}
      data-session-task-number
    >
      {label}
    </button>
  );
}

/**
 * Keep the conversation menu beside its title, including in split panes. The
 * main title bar sets `showMenu={false}` and puts the menu with its other
 * actions on the right instead.
 */
export function SessionTitleActions({ session, className = '', showMenu = true, tasksCrumb = false }: {
  session: SessionView | null | undefined;
  className?: string;
  showMenu?: boolean;
  /** Lead with the list the task sits in (the main title bar; split panes have no room). */
  tasksCrumb?: boolean;
}) {
  // The main bot is a place of its own, not a task in a list.
  const isMainBot = useAppStore((state) => Boolean(session) && state.mainBotSessionId === session?.id);
  // A bot is a place of its own too: its face leads its title, and it has no task number.
  const bot = useBotOfSession(session?.id);
  return (
    // Without the menu beside it the title alone sets this group's width;
    // filling the row keeps its hover inset (negative margins) from clipping it.
    <div className={`flex min-w-0 items-center gap-2 ${showMenu ? '' : 'flex-1'}`} data-session-title-actions>
      {session && tasksCrumb && !isMainBot && !bot && !session.isDraft && !session.hiddenFromThreads && session.scope !== 'dm' ? <TasksCrumb session={session} /> : null}
      {session ? <ParentCrumb sessionId={session.id} /> : null}
      {bot ? <BotAvatar shape={bot.avatarShape} color={bot.avatarColor} size={20} className="no-drag" /> : null}
      <SessionTitleEditor session={session} className={className} />
      {session?.number && !isMainBot && !bot ? <TaskNumber number={session.number} /> : null}
      {session?.device ? (
        <span data-session-machine className="no-drag inline-flex h-6 flex-shrink-0 items-center gap-[5px] rounded-[7px] bg-[var(--sidebar-item-hover)] pl-1.5 pr-2 text-[12.5px] text-[var(--text-secondary)]">
          <Monitor className="h-3.5 w-3.5" />
          {session.device.name}
          {session.device.reconnecting
            ? <Loader2 className="ml-0.5 h-3 w-3 animate-spin text-[var(--text-muted)]" aria-label="Reconnecting" />
            : <span className={`ml-0.5 h-1.5 w-1.5 rounded-full ${session.device.online ? 'bg-[var(--success)]' : 'bg-[var(--text-muted)]'}`} aria-label={session.device.online ? 'Connected' : 'Offline'} />}
        </span>
      ) : null}
      {session && showMenu && !session.device ? <SessionActionsMenu session={session} /> : null}
    </div>
  );
}
