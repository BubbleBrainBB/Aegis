// What the main bot did to a task, in the turn where it did it. A task it
// started is a chip under the message that asked for it (MainBotTaskChip), so
// here a start draws only when it failed. A message to a task reads as one
// speaker writing to another, centered between the turns: the main bot's
// face and name, "sent to", then the bot that does the task with its face,
// or the task's title when no bot does it. Stopping a task, marking it as
// done or back for review, or answering for a workflow, is a single line of
// the trace. Each opens that task beside the
// conversation and shows its state as it is now, so nothing more is drawn
// when its result comes back. What it did to a wait (set one, called one off) is a
// line of the same kind, drawn by MainBotWaitLine.

import { MAIN_BOT_NAME, MAIN_BOT_TASK_STATUS_LABELS, mainBotStatusOf, mainBotToolKind, mainBotWorkflowCalledOff, parseMainBotTaskResult } from '../../../shared/main-bot';
import { turnReportNeedsUser } from '../../../shared/turn-report';
import { useAppStore } from '../../store/useAppStore';
import { useBotStore } from '../../store/useBotStore';
import { BotAvatar } from '../bots/BotAvatar';
import { useWorkflowRunningSessions, useWorkflowWaitingSessions } from '../../store/useWorkflowStore';
import { cn } from '../../utils/cn';
import { NEEDS_YOU_LABEL } from '../../utils/sidebar-view';
import { openTaskBeside } from '../../utils/task-state';
import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Eye, LoaderCircle, Play, Square } from '../icons';
import { TraceLine } from '../TraceLine';
import { MainBotWaitLine } from './MainBotWaits';

type Tone = 'none' | 'working' | 'warning' | 'danger';

const DOT: Record<Exclude<Tone, 'none'>, string> = {
  working: 'animate-pulse bg-[var(--accent)]',
  warning: 'bg-[var(--warning)]',
  danger: 'bg-[var(--error)]',
};

function field(input: unknown, name: string): string {
  const value = input && typeof input === 'object' ? (input as Record<string, unknown>)[name] : null;
  return typeof value === 'string' ? value.trim() : '';
}

interface MainBotLineProps {
  toolName: string;
  input: unknown;
  resultText: string | null;
  failed: boolean;
  pending: boolean;
}

export function MainBotTaskLine(props: MainBotLineProps) {
  const kind = mainBotToolKind(props.toolName);
  return kind === 'wait' || kind === 'unwait' ? <MainBotWaitLine {...props} /> : <TaskLine {...props} />;
}

function TaskLine({ toolName, input, resultText, failed, pending }: MainBotLineProps) {
  const kind = mainBotToolKind(toolName);
  const result = failed ? {} : parseMainBotTaskResult(resultText);
  const sessionId = result.sessionId ?? '';
  const session = useAppStore((state) => (sessionId ? state.sessions[sessionId] : undefined));
  const title = session?.title || result.title || field(input, 'title') || field(input, 'task') || 'a task';
  const workflowWaits = useWorkflowWaitingSessions().has(sessionId);
  // A workflow it started works on after its own turn has ended.
  const workflowRuns = useWorkflowRunningSessions().has(sessionId);

  const state: { tone: Tone; label: string } = !session
    ? { tone: 'none', label: 'Started' }
    : session.permissionRequests?.length
      ? { tone: 'warning', label: NEEDS_YOU_LABEL }
      : session.status === 'running' || workflowRuns
        ? { tone: 'working', label: 'Running' }
        : turnReportNeedsUser(session.turnReport) || workflowWaits
          ? { tone: 'warning', label: NEEDS_YOU_LABEL }
          : session.status === 'error'
            ? { tone: 'danger', label: 'Failed' }
            : { tone: 'none', label: 'Done' };
  // The task's own state, live: a result coming back adds no row of its own.
  const mark = state.tone === 'none' ? null : <span className={cn('h-2 w-2 flex-shrink-0 rounded-full', DOT[state.tone])} data-main-bot-task-mark={state.tone} />;

  if (kind === 'start') {
    if (failed) {
      return (
        <div className="my-1 flex items-start gap-1.5 text-[12px] text-[var(--text-muted)]" data-main-bot-task="failed">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
          <span className="min-w-0">Task not started{resultText ? `: ${resultText}` : '.'}</span>
        </div>
      );
    }
    // Started, or being started: the chip under the message shows it.
    return null;
  }

  if (kind === 'message') {
    return <MessageLine title={title} sessionId={sessionId} canOpen={!failed && Boolean(session)} pending={pending} failed={failed} reason={failed ? resultText : null} mark={mark} standing={session ? state.label : null} />;
  }

  // The status the person had it set to: done, or back for their review.
  if (kind === 'status') {
    const status = mainBotStatusOf(input);
    const label = status ? MAIN_BOT_TASK_STATUS_LABELS[status] : '';
    const canOpenTask = !failed && Boolean(session);
    return (
      <div className="my-1" data-main-bot-task-line="status">
        <TraceLine
          as={canOpenTask ? 'button' : 'div'}
          icon={pending ? <LoaderCircle className="animate-spin" /> : status === 'review' ? <Eye /> : <CheckCircle2 />}
          title={
            <>
              {pending ? 'Marking' : failed ? 'Could not mark' : 'Marked'} <span className="text-[var(--text-secondary)]">{title}</span>
            </>
          }
          meta={failed ? undefined : <span data-main-bot-task-status={status ?? undefined}>{label}</span>}
          tone={failed ? 'error' : 'default'}
          hint={failed && resultText ? resultText : undefined}
          onClick={canOpenTask ? (event: { metaKey: boolean; ctrlKey: boolean }) => openTaskBeside(sessionId, event) : undefined}
        />
      </div>
    );
  }

  // The person's answer to a workflow the task prepared: started, or called off.
  const workflow = kind === 'workflow';
  const calledOff = workflow && mainBotWorkflowCalledOff(input);
  const stop = kind === 'stop' || calledOff;
  const verb = workflow
    ? calledOff
      ? pending ? 'Calling off the workflow of' : failed ? 'Could not call off the workflow of' : 'Called off the workflow of'
      : pending ? 'Starting the workflow of' : failed ? 'Could not start the workflow of' : 'Started the workflow of'
    : pending ? 'Stopping' : failed ? 'Could not stop' : 'Stopped';
  const canOpen = !failed && Boolean(session);
  return (
    <div className="my-1" data-main-bot-task-line={workflow ? 'workflow' : 'stop'}>
      <TraceLine
        as={canOpen ? 'button' : 'div'}
        icon={pending ? <LoaderCircle className="animate-spin" /> : stop ? <Square /> : <Play />}
        title={
          <>
            {verb} <span className="text-[var(--text-secondary)]">{title}</span>
          </>
        }
        meta={failed || pending || stop ? undefined : mark}
        tone={failed ? 'error' : 'default'}
        hint={failed && resultText ? resultText : !failed && !pending && !stop && session ? state.label : undefined}
        onClick={canOpen ? (event: { metaKey: boolean; ctrlKey: boolean }) => openTaskBeside(sessionId, event) : undefined}
      />
    </div>
  );
}

/**
 * The main bot wrote to a task: who wrote, to whom, and how that task stands
 * now. The bot that does the task is named with its face; a task no bot does
 * is named by its title.
 */
function MessageLine({
  title,
  sessionId,
  canOpen,
  pending,
  failed,
  reason,
  mark,
  standing,
}: {
  title: string;
  sessionId: string;
  canOpen: boolean;
  pending: boolean;
  failed: boolean;
  reason: string | null;
  mark: ReactNode;
  standing: string | null;
}) {
  const bot = useBotStore((state) => {
    const task = sessionId ? state.tasks.find((entry) => entry.sessionId === sessionId) : null;
    return task ? (state.bots.find((entry) => entry.id === task.botId) ?? null) : null;
  });
  const verb = pending ? 'sending to' : failed ? 'could not send to' : 'sent to';
  const to = bot ? bot.name : title;
  const row = (
    <>
      <BotAvatar shape="circle" color="black" size={14} />
      <span className="flex-shrink-0 text-[var(--text-secondary)]">{MAIN_BOT_NAME}</span>
      <span className={cn('flex-shrink-0', failed ? 'text-[var(--error)]' : undefined)} data-main-bot-message-verb>{verb}</span>
      {bot ? <BotAvatar shape={bot.avatarShape} color={bot.avatarColor} size={14} /> : null}
      <span className="min-w-0 truncate text-[var(--text-secondary)]" data-main-bot-message-to={bot ? bot.id : undefined}>{to}</span>
      {failed || pending ? null : mark}
    </>
  );
  const facts = [bot ? title : null, !failed && !pending ? standing : null, failed ? reason : null].filter(Boolean).join(' · ');
  const className = 'inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[12px] leading-[18px] text-[var(--text-muted)]';
  return (
    <div className="my-2 flex flex-col items-center gap-0.5" data-main-bot-task-line="message">
      {canOpen ? (
        <button
          type="button"
          className={`${className} transition-colors hover:bg-[var(--sidebar-item-hover)]`}
          title={facts || undefined}
          aria-label={`${MAIN_BOT_NAME} ${verb} ${to}${bot ? `: ${title}` : ''}`}
          onClick={(event) => openTaskBeside(sessionId, event)}
        >
          {row}
        </button>
      ) : (
        <div className={className} title={facts || undefined}>{row}</div>
      )}
      {failed && reason ? <span className="max-w-full truncate text-[12px] leading-[18px] text-[var(--error)]" data-main-bot-message-error>{reason}</span> : null}
    </div>
  );
}
