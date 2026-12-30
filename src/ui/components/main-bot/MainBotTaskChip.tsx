// A task the main bot started, as a small chip under the message that asked
// for it: the task's state icon (the one the sidebar and My Tasks show), its
// title and who does it: the bot it was given to, or the agent that runs it. The chip opens the task beside the
// conversation, and stays lit while that tab is the one showing.

import type { ReactNode } from 'react';
import { toast } from 'sonner';
import { parseMainBotTaskResult } from '../../../shared/main-bot';
import { isRemoteSessionId } from '../../../shared/session-links';
import { useTaskStanding } from '../../hooks/useTaskStanding';
import { useAppStore } from '../../store/useAppStore';
import { useSessionOrganizationStore } from '../../store/useSessionOrganizationStore';
import { useBotStore } from '../../store/useBotStore';
import { BotAvatar } from '../bots/BotAvatar';
import { cn } from '../../utils/cn';
import { NEEDS_YOU_LABEL } from '../../utils/sidebar-view';
import { taskTab } from '../../utils/right-utility-tabs';
import { taskNumberLabel } from '../../utils/task-mentions';
import { openTask, openTaskBeside } from '../../utils/task-state';
import { Loader2 } from '../icons';
import { TaskStateIcon } from '../TaskStatusMenu';

function field(input: unknown, name: string): string {
  const value = input && typeof input === 'object' ? (input as Record<string, unknown>)[name] : null;
  return typeof value === 'string' ? value.trim() : '';
}

/** The state icon of a task named in the bot's conversation; a plain ring for one that is not known here. */
export function MainBotTaskStateIcon({ sessionId }: { sessionId: string }) {
  const { session, state, failed } = useTaskStanding(sessionId);
  if (!session || !state) {
    return <span className="h-3.5 w-3.5 flex-shrink-0 rounded-full border-[1.5px] border-[var(--text-muted)] opacity-60" aria-hidden="true" />;
  }
  return <TaskStateIcon state={state} failed={failed} />;
}

/**
 * A task's fixed number after its title in the bot's conversation, in the
 * quieter text of a detail: the title stays the name, and may be cut short
 * before the number is. Draws nothing for a task without a number here.
 */
export function MainBotTaskNumber({ label }: { label: string | null }) {
  if (!label) return null;
  return (
    <>
      {/* Not drawn between the items of a row; it keeps title and number apart where the text is read or copied. */}
      {' '}
      <span className="flex-shrink-0 font-normal tabular-nums text-[var(--text-muted)]" data-main-bot-task-number>
        {label}
      </span>
    </>
  );
}

/**
 * A Markdown `aegis://sessions/<id>` link, the id being a session here or the
 * `rh-…` one this Mac keeps for a task on another Mac. In the main bot's conversation a
 * recognized task link carries the task's state icon, displays its live
 * `session.title` (falling back to `children` when empty) so labels stay in
 * sync with the sidebar and renames, then the task's number, and opens the
 * task beside the chat. Elsewhere, or when the task is missing, it stays a
 * plain session link.
 */
export function MarkdownSessionLink({
  href,
  sessionId,
  chatSessionId,
  children,
}: {
  href: string;
  sessionId: string;
  chatSessionId: string | null;
  children: ReactNode;
}) {
  const linkedTaskTitle = useAppStore((state) => {
    if (!chatSessionId || state.mainBotSessionId !== chatSessionId) return null;
    const session = state.sessions[sessionId];
    return session ? (session.title?.trim() ?? '') : null;
  });
  const linkedTaskNumber = useAppStore((state) => {
    if (!chatSessionId || state.mainBotSessionId !== chatSessionId) return null;
    return taskNumberLabel(state.sessions[sessionId]);
  });

  if (linkedTaskTitle !== null) {
    return (
      <a
        href={href}
        className="md-app-link md-task-link"
        data-main-bot-task-link={sessionId}
        title={[linkedTaskTitle, linkedTaskNumber].filter(Boolean).join(' ') || undefined}
        onClick={(event) => {
          event.preventDefault();
          openTaskBeside(sessionId, event);
        }}
      >
        <span className="md-task-link-icon"><MainBotTaskStateIcon sessionId={sessionId} /></span>
        <span className="md-link-label">{linkedTaskTitle || children}</span>
        <MainBotTaskNumber label={linkedTaskNumber} />
      </a>
    );
  }

  return (
    <a
      href={href}
      className="md-app-link"
      onClick={(event) => {
        event.preventDefault();
        // A task on another Mac is listed in this window only: the main process has no session of that id to open.
        if (isRemoteSessionId(sessionId)) {
          if (useAppStore.getState().sessions[sessionId]) openTask(sessionId);
          else toast.error('This task is not available from this Mac right now.');
          return;
        }
        void window.electron.openExternalUrl(href).then((result) => {
          if (!result.ok) toast.error(result.message || 'Could not open conversation');
        }).catch(() => toast.error('Could not open conversation'));
      }}
    >
      <span className="md-link-label">{children}</span>
    </a>
  );
}

export function MainBotTaskChip({ input, resultText }: { input: unknown; resultText: string | null }) {
  const result = parseMainBotTaskResult(resultText);
  const sessionId = result.sessionId ?? '';
  const { session, state, failed, label } = useTaskStanding(sessionId);
  // Waiting on the person: said in words on the chip, where the agent's name would be.
  const needsYou = state === 'needs-input' && !failed;
  const showing = useAppStore(
    (state) => Boolean(sessionId) && !state.rightUtilityPanelHidden && !state.rightPanelFullscreenChat && state.activeRightUtilityTab === taskTab(sessionId)
  );
  // The bot the task was given to: as Aegis keeps it, or by the name the call named until that is read.
  const bot = useBotStore((state) => {
    const task = sessionId ? state.tasks.find((entry) => entry.sessionId === sessionId) : null;
    if (task) return state.bots.find((entry) => entry.id === task.botId) ?? null;
    const named = (result.bot || field(input, 'bot')).toLowerCase();
    return named ? (state.bots.find((entry) => entry.name.toLowerCase() === named) ?? null) : null;
  });
  const title = session?.title || result.title || field(input, 'title') || 'a task';
  const number = taskNumberLabel(session);
  const starting = !sessionId;
  const unread = useSessionOrganizationStore(s => s.sessions[sessionId]?.unread);
  const standing = starting ? 'Starting' : label;
  const facts = [number, standing, bot?.name, result.agent, result.project, result.device].filter(Boolean).join(' · ');
  return (
    <button
      type="button"
      className={cn(
        'inline-flex h-7 min-w-0 max-w-full items-center gap-1.5 rounded-[8px] px-2 text-left text-[13px] leading-none transition-colors disabled:cursor-default',
        showing ? 'bg-[var(--sidebar-item-active)]' : 'enabled:hover:bg-[var(--sidebar-item-hover)]'
      )}
      onClick={(event) => openTaskBeside(sessionId, event)}
      disabled={!session}
      title={facts}
      aria-label={`${[title, number].filter(Boolean).join(' ')} · ${standing}`}
      aria-pressed={showing}
      data-main-bot-task={sessionId || 'starting'}
    >
      {starting ? (
        <Loader2 className="h-4 w-4 flex-shrink-0 animate-spin text-[var(--text-muted)]" role="img" aria-label="Starting" />
      ) : (
        <MainBotTaskStateIcon sessionId={sessionId} />
      )}
      <span className="min-w-0 truncate text-[var(--text-primary)]">{title}</span>
      <MainBotTaskNumber label={number} />
      {needsYou ? (
        <span className="flex-shrink-0 text-[12px] font-medium text-[var(--warning)]" data-main-bot-task-needs-you>{NEEDS_YOU_LABEL}</span>
      ) : bot ? (
        <span className="inline-flex flex-shrink-0 items-center gap-1.5 text-[var(--text-secondary)]" data-main-bot-task-bot={bot.id}>
          <BotAvatar shape={bot.avatarShape} color={bot.avatarColor} size={14} />
          {bot.name}
        </span>
      ) : result.agent ? (
        <span className="flex-shrink-0 text-[var(--text-muted)]" data-main-bot-task-agent>{result.agent}</span>
      ) : null}
      {unread && <span data-task-unread aria-label="Unread" className="size-1.5 shrink-0 rounded-full bg-[var(--accent)]" />}
    </button>
  );
}
