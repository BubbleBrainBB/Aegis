import { useEffect, useMemo, useState } from 'react';
import { Popover } from '@base-ui-components/react/popover';
import { Bot, ChevronDown, Terminal, Workflow } from './icons';
import { BackgroundTaskPeek, formatElapsed } from './BackgroundTaskPeek';
import { SubagentAvatar } from './SubagentAvatar';
import { sendEvent } from '../hooks/useIPC';
import { useAppStore } from '../store/useAppStore';
import { findToolCallMessage } from '../utils/tool-call-lookup';
import { getMessageContentBlocks, normalizeToolResultBlock, normalizeToolUseBlock } from '../utils/message-content';
import { getSubagentPersona } from '../utils/subagent-persona';
import type { SessionView } from '../types';
import type { BackgroundTaskInfo } from '../../shared/types';

export function backgroundTaskKind(taskType: string | undefined, subagentType?: string): string {
  if (!taskType) return 'Background task';
  if (taskType === 'local_agent') return subagentType ? `Subagent · ${subagentType}` : 'Subagent';
  if (taskType === 'local_bash') return 'Command';
  if (taskType === 'local_workflow') return 'Workflow';
  return taskType.replace(/^local_/, '').replace(/_/g, ' ');
}

export function BackgroundTaskIcon({ taskType, className = 'h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]' }: { taskType?: string; className?: string }) {
  if (taskType === 'local_agent') return <Bot className={className} aria-hidden="true" />;
  if (taskType === 'local_workflow') return <Workflow className={className} aria-hidden="true" />;
  return <Terminal className={className} aria-hidden="true" />;
}

/** A command issued by a subagent lives in its trace rather than the main transcript. */
export function openBackgroundTaskDetail(sessionId: string, task: { taskType?: string; toolUseId?: string }, approvalsOnly = false): void {
  if (!task.toolUseId) return;
  const state = useAppStore.getState();
  if (!approvalsOnly && task.taskType === 'local_agent') {
    state.openSubagentPanel(task.toolUseId);
    return;
  }
  const call = findToolCallMessage(state.sessions[sessionId]?.messages ?? [], task.toolUseId);
  if (!approvalsOnly && call?.parentToolUseId) {
    state.openSubagentPanel(call.parentToolUseId);
    return;
  }
  const createdAt = call?.createdAt;
  state.setHistoryNavigationTarget({
    sessionId,
    nonce: Date.now(),
    // A workflow member stays in its own log. Reveal the owning call there.
    toolUseId: call?.parentToolUseId ?? task.toolUseId,
    ...(typeof createdAt === 'number' && Number.isFinite(createdAt) ? { messageCreatedAt: createdAt } : {}),
  });
}

export type BackgroundRow = BackgroundTaskInfo & {
  firstSeenAt?: number;
  report?: 'Reported' | 'Last checked';
  result?: string;
};

/** Tool events are transcript references, never live task snapshots. */
export function backgroundRows(session: SessionView | null): BackgroundRow[] {
  if (!session) return [];
  if (session.backgroundTasks?.length) return session.backgroundTasks;
  if (session.provider !== 'codex' && session.provider !== 'deepseek') return [];
  const results = new Map<string, string>();
  const jobs = new Map<string, BackgroundRow | null>();
  const rows: BackgroundRow[] = [];
  for (let i = session.messages.length - 1; i >= 0; i--) {
    const message = session.messages[i];
    if (!message.parentToolUseId && (
      (message.type === 'user_prompt' && !message.steer) ||
      (message.type === 'result' && session.provider === 'codex')
    )) break;
    const blocks = getMessageContentBlocks(message);
    if (message.type === 'user' && !message.parentToolUseId && !message.hostEcho && !blocks.some(normalizeToolResultBlock)) break;
    for (let j = blocks.length - 1; j >= 0; j--) {
      const block = blocks[j];
      const result = normalizeToolResultBlock(block);
      if (result && !results.has(result.tool_use_id)) results.set(result.tool_use_id, result.displayContent ?? result.content);
      const call = normalizeToolUseBlock(block);
      if (!call) continue;
      const ids = { taskId: call.id, toolUseId: call.id };
      if (session.provider === 'codex' && call.execution?.background && !results.has(call.id)
        && (!call.execution.status || call.execution.status === 'running')) {
        rows.push({ ...ids, taskType: 'local_bash', report: 'Reported', description: String(call.input.command || call.name) });
      }
      if (session.provider === 'deepseek' && results.has(call.id)) {
        if (call.name === 'job_kill') jobs.set(call.id, null);
        if (call.name === 'job_list' || call.name === 'job_output') {
          jobs.set(call.id, { ...ids, taskType: 'job', report: 'Last checked', result: results.get(call.id),
            description: String(call.input.job_id || 'Background jobs') });
        }
      }
    }
  }
  // DeepSeek batches calls into one message. Their results can arrive in any order.
  for (const id of results.keys()) {
    const job = jobs.get(id);
    if (job !== undefined) return job ? [job] : [];
  }
  return rows.reverse();
}

export function BackgroundTasksControl({ session, tasks, onNavigate, approvalsOnly = false }: {
  session: SessionView;
  approvalsOnly?: boolean;
  tasks: BackgroundRow[];
  onNavigate: () => void;
}) {
  const connected = useAppStore(state => state.connected);
  const [expanded, setExpanded] = useState(true);
  const [now, setNow] = useState(Date.now);
  const live = !tasks[0]?.report && connected;
  useEffect(() => {
    if (!live || !expanded) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [live, expanded]);
  const starts = useMemo(() => tasks.map(task =>
    (task.toolUseId && findToolCallMessage(session.messages, task.toolUseId)?.createdAt) || task.firstSeenAt
  ), [session.messages, tasks]);

  return (
    <section aria-label="Background" className="environment-summary-section">
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
        className="flex h-5 items-center gap-1.5 rounded-md px-2 text-[11px] font-medium text-[var(--text-muted)] hover:bg-[var(--sidebar-item-hover)]">
        Background
        <span className="ml-auto">{tasks[0]?.report ?? `${tasks.length} ${live ? 'running' : 'unknown'}`}</span>
        <ChevronDown className={`h-3 w-3 ${expanded ? '' : '-rotate-90'}`} />
      </button>
      {expanded && tasks.map((task, index) => (
        <TaskRow key={task.taskId} session={session} task={task} onNavigate={onNavigate} approvalsOnly={approvalsOnly}
          live={live} elapsed={live && starts[index] ? formatElapsed(now - starts[index]) : undefined} />
      ))}
    </section>
  );
}

function TaskRow({ session, task, elapsed, live, onNavigate, approvalsOnly }: {
  approvalsOnly: boolean;
  session: SessionView; task: BackgroundRow; elapsed?: string; live: boolean; onNavigate: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [stopping, setStopping] = useState(false);
  const id = task.toolUseId || task.taskId;
  const navigate = (trace: boolean) => {
    setOpen(false);
    onNavigate();
    openBackgroundTaskDetail(session.id, trace ? task : { toolUseId: task.toolUseId }, approvalsOnly);
  };
  const canControl = !approvalsOnly && live && session.provider === 'claude';
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger title={task.description} className="environment-summary-row data-[popup-open]:bg-[var(--sidebar-item-active)]">
        {task.taskType === 'local_agent'
          ? <SubagentAvatar id={id} hue={getSubagentPersona(id).colorHue} size={14} />
          : <BackgroundTaskIcon taskType={task.taskType} />}
        <span className="min-w-0 flex-1 truncate">{task.description}</span>
        <span className="shrink-0 text-[11px] tabular-nums text-[var(--text-muted)]">{stopping && live ? 'Stopping…' : elapsed}</span>
        {live && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]" />}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="left" align="start" sideOffset={16} collisionAvoidance={{ side: 'shift' }} className="z-[9999]">
          <Popover.Popup data-environment-hub-layer aria-label={task.description}
            className="popover-surface scrollbar-slim max-h-[calc(100vh-32px)] w-[316px] max-w-[calc(100vw-32px)] overflow-y-auto text-left font-normal tracking-normal">
            <BackgroundTaskPeek session={session} task={task} elapsed={elapsed} live={live} stopping={stopping}
              icon={<BackgroundTaskIcon taskType={task.taskType} />} kind={backgroundTaskKind(task.taskType)}
              onStop={canControl ? () => {
                setStopping(true);
                sendEvent({ type: 'session.stopBackgroundTask', payload: { sessionId: session.id, taskId: task.taskId } });
              } : undefined}
              onTrace={!approvalsOnly && task.taskType === 'local_agent' && task.toolUseId ? () => navigate(true) : undefined}
              onShowInTranscript={task.toolUseId ? () => navigate(false) : undefined} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
