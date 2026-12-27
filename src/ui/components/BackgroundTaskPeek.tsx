import { useEffect, useMemo, useState } from 'react';
import { Popover } from '@base-ui-components/react/popover';
import { ArrowUpRight, BrandGithub, Globe, Link, X } from './icons';
import { PROVIDERS } from '../utils/provider';
import { getToolSummary } from '../utils/tool-summary';
import type { SessionView } from '../types';
import type { BackgroundRow } from './BackgroundTasksControl';
import { useAppStore } from '../store/useAppStore';
import { findToolCallMessage } from '../utils/tool-call-lookup';
import { getMessageContentBlocks, normalizeToolUseBlock } from '../utils/message-content';
import { openUrlInBrowserSession } from '../utils/html-preview';
import { getBrowserUtilitySessionId } from '../utils/browser-utility';
import { toast } from 'sonner';
import {
  backgroundTaskLinks,
  outputTailLines,
  type BackgroundTaskLink,
  type BackgroundTaskOutput,
} from '../../shared/background-task-output';

/** Output lines the peek shows. */
const TAIL_LINES = 6;
const POLL_MS = 1000;

export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** The output tail, read again every second while the peek is open. */
function useTaskOutput(sessionId: string, taskId?: string) {
  const [output, setOutput] = useState<BackgroundTaskOutput | null | undefined>(undefined);
  useEffect(() => {
    if (!taskId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      try {
        const next = await window.electron.readBackgroundTaskOutput(sessionId, taskId);
        if (!cancelled) setOutput(next);
      } catch {
        if (!cancelled) setOutput(null);
      }
      if (!cancelled) timer = setTimeout(read, POLL_MS);
    };
    void read();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [sessionId, taskId]);
  return output;
}

export function openBackgroundTaskLink(sessionId: string, link: BackgroundTaskLink) {
  if (link.kind === 'local') {
    const app = useAppStore.getState();
    // A detached chat shares the host's right pane. Leave its current page intact.
    app.openRightUtilityTab('browser', { newTab: sessionId !== app.activeSessionId });
    const { activeSessionId, activeRightUtilityTab } = useAppStore.getState();
    const browserId = getBrowserUtilitySessionId(activeSessionId, activeRightUtilityTab ?? 'browser');
    void openUrlInBrowserSession({ sessionId: browserId, url: link.url }).catch((reason) =>
      toast.error(`Could not open the page: ${reason instanceof Error ? reason.message : String(reason)}`)
    );
    return;
  }
  void window.electron.openExternalUrl(link.url).then((result) => {
    if (!result.ok) toast.error(result.message || 'Could not open the link');
  }).catch(() => toast.error('Could not open the link'));
}

function LinkIcon({ kind }: { kind: BackgroundTaskLink['kind'] }) {
  const className = 'h-[15px] w-[15px] shrink-0 text-[var(--text-secondary)]';
  if (kind === 'github') return <BrandGithub className={className} aria-hidden="true" />;
  if (kind === 'local') return <Globe className={className} aria-hidden="true" />;
  return <Link className={className} aria-hidden="true" />;
}

export function BackgroundTaskPeek({
  session, task, live, elapsed, kind, icon, stopping, onStop, onTrace, onShowInTranscript,
}: {
  session: SessionView;
  task: BackgroundRow;
  live: boolean;
  elapsed?: string;
  kind: string;
  icon: React.ReactNode;
  stopping: boolean;
  onStop?: () => void;
  onTrace?: () => void;
  onShowInTranscript?: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const sessionId = session.id;
  const agent = task.taskType === 'local_agent';
  const { input, activity } = useMemo(() => {
    const message = task.toolUseId && findToolCallMessage(session.messages, task.toolUseId);
    const input = message ? getMessageContentBlocks(message).map(normalizeToolUseBlock)
      .find(block => block?.id === task.toolUseId)?.input : undefined;
    const activity = agent && task.toolUseId ? session.messages.filter(m => m.parentToolUseId === task.toolUseId)
      .flatMap(m => getMessageContentBlocks(m).map(normalizeToolUseBlock)).filter(block => !!block).slice(-2)
      .map(block => getToolSummary(block.name, block.input) || block.name) : [];
    return { input, activity };
  }, [session.messages, task.toolUseId, agent]);
  const command = typeof input?.command === 'string' ? input.command : undefined;
  const shell = task.taskType === 'local_bash';
  const canRead = shell && live && session.provider === 'claude';
  const output = useTaskOutput(sessionId, canRead ? task.taskId : undefined);
  const lines = output ? outputTailLines(output.text, TAIL_LINES) : [];
  const links = useMemo(
    () => backgroundTaskLinks({ command, output: output?.text, repo: output?.repo }),
    [command, output?.text, output?.repo]
  );
  const status = task.report ?? (!live ? 'Unknown' : stopping ? 'Stopping…' : 'Running');
  const provider = PROVIDERS.find(p => p.id === session.provider)?.label ?? session.provider;

  return (
    <div className="flex flex-col gap-2 px-3.5 pb-2 pt-3 text-[12px] text-[var(--text-secondary)]" data-testid="background-task-peek">
      <div className="flex min-w-0 items-center gap-2">
        {icon}
        <span className="truncate text-[13px] font-medium text-[var(--text-primary)]" title={task.description}>{task.description}</span>
        <Popover.Close aria-label="Close details" className="ml-auto shrink-0 rounded p-1 hover:bg-[var(--sidebar-item-hover)]"><X className="h-3.5 w-3.5" /></Popover.Close>
      </div>
      <div className="flex gap-1 border-b border-[var(--border)] pb-2 text-[11px] text-[var(--text-muted)]">
        <span className={live ? 'text-[var(--accent)]' : ''}>{status}</span> · {provider} · {kind}
        <span className="ml-auto tabular-nums">{elapsed}</span>
      </div>
      {agent && <>
        <strong>{task.subagentType || String(input?.subagent_type || 'Subagent')}</strong>
        {typeof input?.prompt === 'string' && <p className="line-clamp-3 break-words">{input.prompt}</p>}
        {activity.map((entry, i) => <div key={i} className="truncate" title={entry}>{entry}</div>)}
        {onTrace && <button type="button" className="self-start text-[var(--accent)] hover:underline" onClick={onTrace}>↗ Open subagent trace</button>}
      </>}
      {task.result && <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words text-[11px]">{task.result}</pre>}
      {command ? (
        <div className="truncate rounded-md bg-[var(--bg-secondary)] p-2 font-mono text-[11.5px]" title={command}>
          $ {command}
        </div>
      ) : null}
      {shell && !task.report && <div
        className="scrollbar-slim flex flex-col overflow-x-auto px-1 font-mono text-[11px] leading-[17px]"
        data-testid="background-task-output"
      >
        {!canRead && !output || output === null ? (
          <span className="text-[var(--text-muted)]">Output isn't available for this task</span>
        ) : output === undefined ? (
          <span className="text-[var(--text-muted)]">Reading output…</span>
        ) : lines.length === 0 ? (
          <span className="text-[var(--text-muted)]">No output yet</span>
        ) : (
          lines.map((line, index) => (
            <span key={index} className="whitespace-pre">
              {line || ' '}
            </span>
          ))
        )}
      </div>}
      {links.map((link) => (
        <button
          key={link.url}
          type="button"
          onClick={() => openBackgroundTaskLink(sessionId, link)}
          title={link.url}
          className="flex min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-tertiary)]"
        >
          <LinkIcon kind={link.kind} />
          <span className="min-w-0 truncate">{link.label}
            {link.detail && <span className="block truncate text-[11px] text-[var(--text-muted)]">{link.detail}</span>}
          </span>
          <ArrowUpRight className="ml-auto h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
        </button>
      ))}
      {(onShowInTranscript || onStop) && <div className="flex items-center gap-1.5 border-t border-[var(--border)] pt-1.5 text-[12px] text-[var(--accent)]">
        {confirm && onStop ? <button type="button" onClick={() => setConfirm(false)}>Cancel</button> : onShowInTranscript ? (
          <button
            type="button"
            onClick={onShowInTranscript}
            className="rounded-md px-2 py-0.5 transition-colors hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-primary)]"
          >
            Show in transcript
          </button>
        ) : null}
        {onStop && <button
          type="button"
          onClick={() => { if (confirm) onStop(); setConfirm(!confirm); }}
          disabled={stopping}
          className="ml-auto rounded-md px-2 py-0.5 text-[var(--error)] hover:bg-[var(--bg-tertiary)] disabled:opacity-50"
        >
          {stopping ? 'Stopping…' : confirm ? 'Confirm stop' : 'Stop'}
        </button>}
      </div>}
    </div>
  );
}
