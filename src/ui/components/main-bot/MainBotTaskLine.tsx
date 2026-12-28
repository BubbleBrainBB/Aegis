// What the main bot did to a task, in the turn where it did it. A task it
// started is a chip under the message that asked for it (MainBotTaskChip), so
// here a start draws only when it failed. Messages to bots show only while
// sending or on failure. A message to an ordinary task still links to it
// by title. Stopping a task, marking it as done or back for review, or
// answering for a workflow is a single line of the trace. Each opens that
// task beside the conversation and shows its current state. MainBotWaitLine
// draws the same kind of line for waits.

import { MAIN_BOT_NAME, MAIN_BOT_TASK_STATUS_LABELS, mainBotStatusOf, mainBotToolKind, mainBotWorkflowCalledOff, parseMainBotTaskResult } from '../../../shared/main-bot';
import { isRemoteSessionId, parseTaskReference } from '../../../shared/session-links';
import { turnReportNeedsUser } from '../../../shared/turn-report';
import { useAppStore } from '../../store/useAppStore';
import type { SessionView } from '../../types';
import { ensureBotsLoaded, useBotOfTask, useBotStore } from '../../store/useBotStore';
import { BotAvatar } from '../bots/BotAvatar';
import { useWorkflowRunningSessions, useWorkflowWaitingSessions } from '../../store/useWorkflowStore';
import { cn } from '../../utils/cn';
import { NEEDS_YOU_LABEL } from '../../utils/sidebar-view';
import { taskNumberLabel } from '../../utils/task-mentions';
import { openTaskBeside } from '../../utils/task-state';
import { useCallback, useEffect, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Eye, LoaderCircle, Play, Square } from '../icons';
import { TraceLine } from '../TraceLine';
import { MainBotTaskNumber } from './MainBotTaskChip';
import { MainBotWaitLine } from './MainBotWaits';

type Tone = 'none' | 'working' | 'warning' | 'danger';

const DOT: Record<Exclude<Tone, 'none'>, string> = {
  working: 'animate-pulse bg-[var(--accent)]',
  warning: 'bg-[var(--warning)]',
  danger: 'bg-[var(--error)]',
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SESSION_LINK_LIKE_RE = /^<?aegis:\/\/sessions\//i;
const MARKDOWN_SESSION_LINK_LIKE_RE = /^\[((?:[^[\]]|\[[^[\]]*\])*)\]\(\s*<?aegis:\/\/sessions\/[^)\s>]+>?\s*\)$/i;

function field(input: unknown, name: string): string {
  const value = input && typeof input === 'object' ? (input as Record<string, unknown>)[name] : null;
  return typeof value === 'string' ? value.trim() : '';
}

function parseTaskInputRef(rawTask: string): { sessionId: string; taskNumber: number | null; fallbackTitle: string } {
  if (!rawTask) return { sessionId: '', taskNumber: null, fallbackTitle: '' };
  const parsed = parseTaskReference(rawTask);
  if (parsed) {
    return { sessionId: parsed.sessionId, taskNumber: null, fallbackTitle: parsed.label ?? '' };
  }
  const malformedMd = MARKDOWN_SESSION_LINK_LIKE_RE.exec(rawTask);
  if (malformedMd) {
    return { sessionId: '', taskNumber: null, fallbackTitle: malformedMd[1].trim() };
  }
  if (SESSION_LINK_LIKE_RE.test(rawTask)) {
    return { sessionId: '', taskNumber: null, fallbackTitle: '' };
  }
  // A bare id: a session here, or the one this Mac keeps for a task on another Mac.
  if (UUID_RE.test(rawTask) || isRemoteSessionId(rawTask)) {
    return { sessionId: rawTask.toLowerCase(), taskNumber: null, fallbackTitle: '' };
  }
  const numbered = /^#?(\d{1,9})$/.exec(rawTask);
  if (numbered) {
    return { sessionId: '', taskNumber: Number(numbered[1]), fallbackTitle: `#${numbered[1]}` };
  }
  return { sessionId: '', taskNumber: null, fallbackTitle: rawTask };
}

const MODEL_GUIDANCE_SUFFIX =
  /(?<=[.!?])\s+(?:list_tasks shows the tasks and their ids\.|Pass the id of one\.|Pass "[^"]+"[^.]*\.|Tell (?:them|the person) [^.]*\.|Ask (?:them|the person) [^.]*\.|Leave "[^"]+" out[^.]*\.)$/i;

/**
 * Strip model-directed tool instructions and raw `aegis://sessions/...` URIs
 * from a failed message_task error before showing it inline to the user.
 */
export function formatMainBotMessageError(reason: string | null, resolvedTaskTitle?: string | null): string | null {
  const raw = reason?.trim() ?? '';
  if (!raw) return null;
  let cleaned = raw
    .replace(/,\s*or tell the person to\./gi, '.')
    .replace(/:\s*(?:tell|ask) (?:them|the person) [^.]*\./gi, '.');
  let prev = '';
  while (cleaned !== prev) {
    prev = cleaned;
    cleaned = cleaned.replace(MODEL_GUIDANCE_SUFFIX, '').trim();
  }
  if (/^"task" is required/i.test(cleaned)) return 'Missing task reference.';
  if (/^"message" is required/i.test(cleaned)) return 'Message cannot be empty.';

  const target = resolvedTaskTitle && resolvedTaskTitle !== 'a task' ? resolvedTaskTitle : null;
  const notFound = /^There is no task "(.+)"\.?$/i.exec(cleaned);
  if (notFound) {
    const ref = notFound[1];
    if (parseTaskReference(ref) || UUID_RE.test(ref) || isRemoteSessionId(ref) || SESSION_LINK_LIKE_RE.test(ref) || MARKDOWN_SESSION_LINK_LIKE_RE.test(ref)) {
      return target ? `There is no task "${target}".` : 'That task could not be found.';
    }
  }
  cleaned = cleaned.replace(/\[(?:[^[\]]|\[[^[\]]*\])*\]\(\s*<?aegis:\/\/sessions\/[^)\s>]+>?\s*\)|<?aegis:\/\/sessions\/[^\s"'`<>)]+>?/gi, target ?? 'that task');
  return cleaned || raw;
}

function localTaskByNumber(sessions: Record<string, SessionView>, number: number) {
  return Object.values(sessions).find((entry) => !entry.device && entry.number === number);
}

// On reload, wait for ownership before showing a successful send as an ordinary
// task link. Otherwise a bot receipt briefly appears under the task title.
export function useBotReceiptFilter(needed: boolean, resolveInputs = false) {
  const tasks = useBotStore((state) => needed && state.loaded ? state.tasks : null);
  const sessions = useAppStore((state) => resolveInputs ? state.sessions : null);
  useEffect(() => {
    if (needed && !tasks) ensureBotsLoaded();
  }, [needed, tasks]);

  return useCallback((sessionId: string | undefined, bot?: string, input?: unknown) => {
    if (!tasks || bot) return true;
    // A result without a session id uses the same link or local number as TaskLine.
    if (!sessionId && sessions) {
      const ref = parseTaskInputRef(field(input, 'task'));
      sessionId = ref.taskNumber !== null ? localTaskByNumber(sessions, ref.taskNumber)?.id : ref.sessionId;
    }
    return tasks.some((task) => task.sessionId === sessionId);
  }, [tasks, sessions]);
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
  const rawTask = field(input, 'task');
  const parsedRef = parseTaskInputRef(rawTask);
  const lookupId = result.sessionId || parsedRef.sessionId;
  const session = useAppStore((state) => {
    if (lookupId) return state.sessions[lookupId];
    if (parsedRef.taskNumber !== null) {
      return localTaskByNumber(state.sessions, parsedRef.taskNumber);
    }
    return undefined;
  });
  const sessionId = result.sessionId || session?.id || parsedRef.sessionId;
  const sent = kind === 'message' && !pending && !failed;
  const hideReceipt = useBotReceiptFilter(sent);
  const title = session?.title || result.title || field(input, 'title') || parsedRef.fallbackTitle || 'a task';
  // The task's own number, after its title; not a second time when the number is all there is to name it by.
  const ownNumber = taskNumberLabel(session);
  const number = ownNumber && ownNumber !== title ? ownNumber : null;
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
    if (sent && hideReceipt(sessionId, result.bot)) return null;
    return <MessageLine title={title} number={number} sessionId={sessionId} canOpen={!failed && Boolean(session)} pending={pending} failed={failed} reason={failed ? resultText : null} mark={mark} standing={session ? state.label : null} />;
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
          // The number sits with the facts after the title, so a long title is cut short before it is.
          meta={
            number || !failed ? (
              <>
                <MainBotTaskNumber label={number} />
                {failed ? null : <span data-main-bot-task-status={status ?? undefined}>{label}</span>}
              </>
            ) : undefined
          }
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
        meta={
          number || !(failed || pending || stop) ? (
            <>
              <MainBotTaskNumber label={number} />
              {failed || pending || stop ? null : mark}
            </>
          ) : undefined
        }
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
  number,
  sessionId,
  canOpen,
  pending,
  failed,
  reason,
  mark,
  standing,
}: {
  title: string;
  /** The task's number (`#128`), when it has one on this device. */
  number: string | null;
  sessionId: string;
  canOpen: boolean;
  pending: boolean;
  failed: boolean;
  reason: string | null;
  mark: ReactNode;
  standing: string | null;
}) {
  const bot = useBotOfTask(sessionId);
  const verb = pending ? 'sending to' : failed ? 'could not send to' : 'sent to';
  const to = bot ? bot.name : title;
  const named = [title, number].filter(Boolean).join(' ');
  // A session link names the task, never the bot that owns it.
  const displayError = failed ? formatMainBotMessageError(reason, sessionId ? title : null) : null;
  const row = (
    <>
      <BotAvatar shape="circle" color="black" size={14} />
      <span className="flex-shrink-0 text-[var(--text-secondary)]">{MAIN_BOT_NAME}</span>
      <span className={cn('flex-shrink-0', failed ? 'text-[var(--error)]' : undefined)} data-main-bot-message-verb>{verb}</span>
      {bot ? <BotAvatar shape={bot.avatarShape} color={bot.avatarColor} size={14} /> : null}
      <span className="min-w-0 truncate text-[var(--text-secondary)]" data-main-bot-message-to={bot ? bot.id : undefined}>{to}</span>
      {bot ? null : <MainBotTaskNumber label={number} />}
      {failed || pending ? null : mark}
    </>
  );
  const facts = [bot ? named : null, !failed && !pending ? standing : null, failed ? reason : null].filter(Boolean).join(' · ');
  const className = 'inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[12px] leading-[18px] text-[var(--text-muted)]';
  return (
    <div className="my-2 flex flex-col items-center gap-0.5" data-main-bot-task-line="message">
      {canOpen ? (
        <button
          type="button"
          className={`${className} transition-colors hover:bg-[var(--sidebar-item-hover)]`}
          title={facts || undefined}
          aria-label={`${MAIN_BOT_NAME} ${verb} ${bot ? `${to}: ${named}` : named}`}
          onClick={(event) => openTaskBeside(sessionId, event)}
        >
          {row}
        </button>
      ) : (
        <div className={className} title={facts || undefined}>{row}</div>
      )}
      {failed && displayError ? <span className="max-w-full truncate text-[12px] leading-[18px] text-[var(--error)]" data-main-bot-message-error>{displayError}</span> : null}
    </div>
  );
}
