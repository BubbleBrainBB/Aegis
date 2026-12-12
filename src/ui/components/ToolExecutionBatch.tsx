import { getWorkstreamIssues, type WorkstreamIssue, type WorkstreamIssueKind } from '../utils/workstream-stages';
import { getLiveTraceRows } from '../utils/live-trace';
import { useTurnDiffContext } from './TurnDiffContext';
import { TurnStatusLine } from './TurnStatusLine';
import { useEffect, useMemo, useRef, useState, useLayoutEffect } from 'react';
import { ChevronRight } from './icons';
import type { ContentBlock, PermissionRequestPayload, ToolStatus, StreamMessage } from '../types';
import { useAppReducedMotion } from '../hooks/useAppReducedMotion';
import { AssistantWorkstream, compactGroupKeyFor, PinnedNoteIdsProvider, TurnWorkflowBoards, WorkflowBoardsOutsideProvider } from './AssistantWorkstream';
import { isWidgetEntry, isWorkflowEntry, pinnedTurnEntries } from '../utils/turn-pins';
import {
  createBatchWorkstreamModel,
  type ToolResultBlock,
  type WorkstreamModel,
} from '../utils/workstream';
import { TodoProgressCard } from './TodoProgressCard';
import type { ClaudeTaskToolCall } from '../../shared/claude-task-tools';
import { WorkstreamDisclosureState, useWorkstreamDisclosure, useWorkstreamDisclosureActions } from './WorkstreamDisclosureState';
import { GeneratedMediaGallery } from './GeneratedMediaGallery';
import { WorkstreamCollapse, formatWorkstreamElapsed } from './WorkstreamPrimitives';
import type { GeneratedMediaItem } from '../utils/generated-media';

import type { WorkstreamMessage } from '../utils/compaction';

interface ToolExecutionBatchProps {
  messages: WorkstreamMessage[];
  toolStatusMap: Map<string, ToolStatus>;
  toolResultsMap: Map<string, ToolResultBlock>;
  isSessionRunning: boolean;
  /** True only for the active work group in the transcript. Without this gate,
   * every historical batch would also report `state==='running'` while the
   * session is mid-turn and show stale activity as running. */
  isLastBatch?: boolean;
  isStopped?: boolean;
  startedAt?: number;
  /** Final duration for a completed turn, resolved by the transcript timeline. */
  durationMs?: number;
  /** Subagent messages keyed by Task tool_use id — nests them under Task rows. */
  subagentMessagesByParent?: Map<string, StreamMessage[]>;
  liveTrace?: {
    partialText?: string;
    partialThinking?: string;
    retrying?: boolean;
    permissionRequests?: PermissionRequestPayload[];
  };
  /** Streamed stdout/stderr tails keyed by tool_use id (running tools only). */
  toolLiveOutputMap?: Map<string, string>;
  /** The session's Claude task calls, so a later turn's updates find earlier tasks. */
  sessionTaskCalls?: ClaudeTaskToolCall[];
  expanded?: boolean;
  defaultExpanded?: boolean;
  canCollapse?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  resetKey?: string | number | null;
  generatedMedia?: GeneratedMediaItem[];
  mediaCwd?: string | null;
  /** Open this batch onto a tool call and point at it; a new nonce asks again. */
  reveal?: WorkstreamReveal | null;
  /** Called once a reveal request has run, so the caller can drop it. */
  onRevealSettled?: (nonce: number) => void;
  /** Earlier names of this turn's disclosure scope whose choices still apply. */
  disclosureAliases?: readonly string[];
  /** While running, fold the trace into one row and report progress in a status line below it. */
  foldWhileRunning?: boolean;
}

export type WorkstreamReveal = { toolUseId: string; nonce: number };

// How long a revealed row stays highlighted (matches .workstream-reveal-flash).
const REVEAL_FLASH_MS = 2400;
const REVEAL_FLASH_CLASS = 'workstream-reveal-flash';

/** Keyboard and screen-reader users land where the reveal pointed: the row's control, else the row. */
function focusRevealedRow(row: HTMLElement): void {
  const control = row.querySelector<HTMLElement>('button:not([disabled])');
  (control ?? row).focus({ preventScroll: true });
}

export function ToolExecutionBatch({
  messages,
  toolStatusMap,
  toolResultsMap,
  isSessionRunning,
  isLastBatch = false,
  isStopped,
  startedAt,
  durationMs,
  subagentMessagesByParent,
  liveTrace,
  toolLiveOutputMap,
  sessionTaskCalls,
  expanded,
  defaultExpanded,
  canCollapse,
  onExpandedChange,
  resetKey,
  generatedMedia,
  mediaCwd,
  reveal,
  onRevealSettled,
  disclosureAliases,
  foldWhileRunning,
}: ToolExecutionBatchProps) {
  const batchIsRunning = isSessionRunning && isLastBatch;
  const model = useMemo(
    () =>
      createBatchWorkstreamModel({
        messages,
        toolStatusMap,
        toolResultsMap,
        isSessionRunning: batchIsRunning,
        startedAt: batchIsRunning ? startedAt : undefined,
        durationMs,
        subagentMessagesByParent,
        liveTrace: batchIsRunning ? liveTrace : undefined,
        toolLiveOutputMap: batchIsRunning ? toolLiveOutputMap : undefined,
        sessionTaskCalls,
      }),
    [messages, toolResultsMap, toolStatusMap, batchIsRunning, startedAt, durationMs, subagentMessagesByParent, liveTrace, toolLiveOutputMap, sessionTaskCalls]
  );

  const disclosureResetKey = resetKey ?? messages[0]?.uuid;
  return (
    <WorkstreamDisclosure
      model={model}
      isRunning={batchIsRunning}
      isStopped={isStopped}
      expanded={expanded}
      defaultExpanded={defaultExpanded}
      allowCollapse={canCollapse}
      onExpandedChange={onExpandedChange}
      resetKey={disclosureResetKey}
      generatedMedia={generatedMedia}
      mediaCwd={mediaCwd}
      reveal={reveal}
      onRevealSettled={onRevealSettled}
      disclosureAliases={disclosureAliases}
      foldWhileRunning={foldWhileRunning}
    />
  );
}

export function WorkstreamDisclosure(props: WorkstreamDisclosureProps) {
  return <WorkstreamDisclosureState key={props.resetKey} scopeKey={props.resetKey} aliasKeys={props.disclosureAliases}>
    <WorkstreamDisclosureBody {...props} />
  </WorkstreamDisclosureState>;
}

interface WorkstreamDisclosureProps {
  model: WorkstreamModel;
  isRunning: boolean;
  isStopped?: boolean;
  defaultExpanded?: boolean;
  allowCollapse?: boolean;
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  resetKey?: string | number | null;
  generatedMedia?: GeneratedMediaItem[];
  mediaCwd?: string | null;
  reveal?: WorkstreamReveal | null;
  onRevealSettled?: (nonce: number) => void;
  disclosureAliases?: readonly string[];
  foldWhileRunning?: boolean;
}

function WorkstreamDisclosureBody({
  model,
  isRunning,
  isStopped,
  defaultExpanded = false,
  allowCollapse = true,
  expanded,
  onExpandedChange,
  generatedMedia,
  mediaCwd,
  reveal,
  onRevealSettled,
  foldWhileRunning = false,
}: WorkstreamDisclosureProps) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const { changeRecordsByToolUseId } = useTurnDiffContext();
  const setDetailChoice = useWorkstreamDisclosureActions();
  const [navigation, setNavigation] = useState<{ toolUseId: string; nonce?: number } | null>(null);
  // A finished turn folds down to its answer even if a step was opened while it ran.
  const [choice, setChoice] = useWorkstreamDisclosure('turn', defaultExpanded);
  const interrupted = model.entries.some((entry) =>
    (entry.type === 'tool' || entry.type === 'task' || entry.type === 'memory') && entry.status === 'interrupted');
  const stopped = isStopped ?? (!isRunning && interrupted);
  const compactionOnly = model.entries.length === 1 && model.entries[0].type === 'compaction';
  const canCollapse = allowCollapse && !isRunning && !stopped && !compactionOnly;
  const resolvedExpanded = !canCollapse || (typeof expanded === 'boolean' ? expanded : choice);
  // A running turn opens its folded trace under its own key, so the turn still folds when it ends.
  const liveFold = foldWhileRunning && isRunning && !stopped && !compactionOnly;
  const [liveOpen, setLiveOpen] = useWorkstreamDisclosure('live', false);
  const liveRows = useMemo(
    () => liveFold ? getLiveTraceRows(model.entries, changeRecordsByToolUseId) : null,
    [liveFold, model.entries, changeRecordsByToolUseId]
  );
  const liveFolded = liveFold && !liveOpen;
  const setExpanded = (nextExpanded: boolean) => {
    setChoice(nextExpanded);
    if (liveFold) setLiveOpen(nextExpanded);
    onExpandedChange?.(nextExpanded);
  };
  // Reply text between a finished turn's widgets shows with them, outside the trace.
  const pinnedNoteIds = useMemo(
    () => new Set(canCollapse ? pinnedTurnEntries(model.entries).filter(entry => entry.type === 'note').map(entry => entry.id) : []),
    [canCollapse, model.entries]
  );
  const issues = useMemo(() => getWorkstreamIssues(
    model.entries.filter(entry => !isWorkflowEntry(entry) && !isWidgetEntry(entry))
  ), [model.entries]);
  const lastTarget = useRef<Partial<Record<WorkstreamIssueKind, string>>>({});
  const revealIssue = (kind: WorkstreamIssueKind) => {
    const targets = [...new Set(issues.filter(issue => issue.kind === kind).map(issue => issue.entryId))];
    const index = targets.findIndex(id => id === lastTarget.current[kind]);
    const toolUseId = targets[index + 1] ?? targets[0];
    if (!toolUseId) return;
    lastTarget.current[kind] = toolUseId;
    if (liveFold) setLiveOpen(true);
    else setExpanded(true);
    const groupKey = compactGroupKeyFor(model.entries, toolUseId);
    if (groupKey) setDetailChoice?.(groupKey, true);
    setDetailChoice?.(`stage:${toolUseId}`, true);
    setNavigation({ toolUseId });
  };
  const issueButtons = <IssueButtons issues={issues} onReveal={revealIssue} />;
  // Opening onto a tool call (a background task's outcome row): unfold the
  // turn and the step group that hold it, then bring its row into view and
  // focus it. Each request runs once: it is reported settled, and ChatPane
  // drops it, so a remount never replays it.
  const reducedMotion = useAppReducedMotion();
  const revealContext = useRef({ model, setExpanded, setDetailChoice, reducedMotion, reveal, onRevealSettled });
  // Latest values for the reveal below, which runs once per request rather than on every change.
  useLayoutEffect(() => {
    revealContext.current = { model, setExpanded, setDetailChoice, reducedMotion, reveal, onRevealSettled };
  });
  const revealNonce = reveal?.nonce;
  useEffect(() => {
    const request = revealContext.current.reveal;
    if (revealNonce === undefined || !request) return;
    const { toolUseId } = request;
    const { model: current, setExpanded: expand, setDetailChoice: setDetail } = revealContext.current;
    if (current.entries.some((entry) => entry.id === toolUseId)) {
      expand(true);
      const groupKey = compactGroupKeyFor(current.entries, toolUseId);
      if (groupKey) setDetail?.(groupKey, true);
    }
    setNavigation(request);
  }, [revealNonce]);

  // Both shortcuts point at the same row. An issue opens its details and
  // focuses the step itself; a background reveal points at its control.
  useEffect(() => {
    if (!navigation) return;
    const { toolUseId, nonce } = navigation;
    const issue = nonce === undefined;
    let frame = 0;
    let attempts = 0;
    const settle = () => {
      if (nonce !== undefined) revealContext.current.onRevealSettled?.(nonce);
    };
    const point = () => {
      const behavior = issue || revealContext.current.reducedMotion ? 'instant' : 'smooth';
      const row = bodyRef.current?.querySelector<HTMLElement>(`[data-workstream-tool-ids~="${CSS.escape(toolUseId)}"]`);
      if (row && !row.closest('[inert]') && row.getBoundingClientRect().height > 0) {
        row.scrollIntoView({ block: 'center', behavior });
        if (issue) row.focus({ preventScroll: true });
        else focusRevealedRow(row);
        flashRow(row);
        settle();
        return;
      }
      // Nested disclosures mount over later frames; past that, the header is the closest place.
      if (++attempts < 120) {
        frame = requestAnimationFrame(point);
        return;
      }
      const header = bodyRef.current?.querySelector<HTMLElement>('.workstream-toggle-row button');
      bodyRef.current?.scrollIntoView({ block: 'center', behavior });
      header?.focus({ preventScroll: true });
      settle();
    };
    // Center an issue after its nested disclosure finishes opening.
    const timer = issue && !revealContext.current.reducedMotion ? setTimeout(point, 320) : undefined;
    if (!timer) frame = requestAnimationFrame(point);
    return () => { clearTimeout(timer); cancelAnimationFrame(frame); };
  }, [navigation]);
  const flash = useRef<{ row: HTMLElement; timer: ReturnType<typeof setTimeout> } | null>(null);
  const flashRow = (row: HTMLElement) => {
    if (flash.current) {
      clearTimeout(flash.current.timer);
      flash.current.row.classList.remove(REVEAL_FLASH_CLASS);
    }
    row.classList.remove(REVEAL_FLASH_CLASS);
    void row.offsetWidth; // restart the fade on a repeat open
    row.classList.add(REVEAL_FLASH_CLASS);
    const timer = setTimeout(() => {
      row.classList.remove(REVEAL_FLASH_CLASS);
      if (flash.current?.row === row) flash.current = null;
    }, REVEAL_FLASH_MS);
    flash.current = { row, timer };
  };
  useEffect(() => () => {
    if (!flash.current) return;
    clearTimeout(flash.current.timer);
    flash.current.row.classList.remove(REVEAL_FLASH_CLASS);
  }, []);
  const stopSnapshot = useRef<{ startedAt?: number; wasRunning: boolean; durationMs?: number }>({ wasRunning: false });
  if (isRunning) stopSnapshot.current = { startedAt: model.startedAt, wasRunning: true };
  else if (stopSnapshot.current.wasRunning) {
    const startedAt = stopSnapshot.current.startedAt;
    stopSnapshot.current = { wasRunning: false, durationMs: startedAt != null ? Math.max(0, Date.now() - startedAt) : undefined };
  }
  const stoppedDuration = stopSnapshot.current.durationMs ?? model.durationMs;


  if (model.entries.length === 0 && model.todoProgress) {
    return <>
      <TodoProgressCard state={model.todoProgress} className="my-2" />
      {liveFold ? <TurnStatusLine model={model} /> : null}
    </>;
  }

  if (model.entries.length === 0) {
    return null;
  }

  return (
    <div ref={bodyRef}>
      {canCollapse && <WorkstreamToggle
        expanded={resolvedExpanded}
        model={model}
        onToggle={() => setExpanded(!resolvedExpanded)}
        issueButtons={issueButtons}
      />}
      {liveOpen && liveRows?.lastFold ? <div className="my-2 flex flex-wrap items-center gap-x-2">
        <LiveTraceToggle expanded summary="Hide activity" onToggle={() => setLiveOpen(false)} />
        {issueButtons}
      </div> : null}
      {stopped && <div className="workstream-text my-2 text-[var(--text-muted)]" data-workstream-stopped>
        {stoppedDuration != null ? `You stopped after ${formatWorkstreamElapsed(stoppedDuration)}` : 'You stopped'}
        <div className="mt-2 w-full border-t border-[var(--border)]" />
      </div>}
      {/* Live media belongs beside its tool result, before subsequent narration.
          Collapsible traces keep any remaining media outside the hidden body. */}
      <WorkstreamCollapse open={resolvedExpanded}>
        <WorkflowBoardsOutsideProvider value={canCollapse}>
          <PinnedNoteIdsProvider value={pinnedNoteIds}>
            <AssistantWorkstream
              model={model}
              foldedRows={liveFolded ? liveRows?.rows : undefined}
              renderFold={fold => (
                <div className="my-2 flex flex-wrap items-center gap-x-2">
                  <LiveTraceToggle
                    expanded={false}
                    summary={fold.summary}
                    onToggle={() => setLiveOpen(true)}
                  />
                  {/* Issue counts and navigation cover the whole turn, once. */}
                  {fold === liveRows?.lastFold && issueButtons}
                </div>
              )}
              live={isRunning}
              statusOutside={liveFold}
              generatedMedia={canCollapse ? undefined : generatedMedia}
              mediaCwd={mediaCwd}
            />
          </PinnedNoteIdsProvider>
        </WorkflowBoardsOutsideProvider>
      </WorkstreamCollapse>
      {canCollapse ? <TurnWorkflowBoards entries={model.entries} /> : null}
      {canCollapse && generatedMedia?.length ? <GeneratedMediaGallery items={generatedMedia} cwd={mediaCwd ?? null} /> : null}
      {liveFold ? <TurnStatusLine model={model} /> : null}
    </div>
  );
}

/** A running turn's folded trace: what its earlier steps did; opens onto every step. */
function LiveTraceToggle({ expanded, summary, onToggle }: { expanded: boolean; summary: string; onToggle: () => void }) {
  return (
    <button type="button" onClick={onToggle} aria-expanded={expanded} data-live-trace-toggle
      className="workstream-text group flex min-w-0 max-w-full items-center gap-1.5 py-0.5 text-left text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]">
      <span className="min-w-0 truncate">{summary}</span>
      <ChevronRight className={`h-3.5 w-3.5 shrink-0 transition-transform ${expanded ? 'rotate-90' : ''}`} />
    </button>
  );
}

function IssueButtons({ issues, onReveal }: {
  issues: WorkstreamIssue[];
  onReveal: (kind: WorkstreamIssueKind) => void;
}) {
  // A failed step can be recovered within a successful turn. Keep it in the
  // step group and command details, separate from the turn's own error.
  const shortcuts = (['denied', 'timedOut'] as const)
    .map(kind => ({ kind, count: issues.filter(issue => issue.kind === kind).length }))
    .filter(({ count }) => count > 0);
  if (!shortcuts.length) return null;
  return <div className="ml-auto flex flex-wrap gap-x-2">
    {shortcuts.map(({ kind, count }) => {
      const label = kind === 'timedOut' ? 'timed out'
        : count === 1 ? 'denied action' : 'denied actions';
      return <button key={kind} type="button" onClick={() => onReveal(kind)}
        data-workstream-issue={kind} data-denied-action-count={kind === 'denied' || undefined}
        title={count > 1 ? 'Go to next matching step' : 'Go to step'}
        className="workstream-text trace-meta-error hover:underline">
        {count} {label}
      </button>;
    })}
  </div>;
}

function WorkstreamToggle({
  expanded,
  model,
  onToggle,
  issueButtons,
}: {
  expanded: boolean;
  model: WorkstreamModel;
  onToggle: () => void;
  issueButtons: React.ReactNode;
}) {
  const duration = model.durationMs;
  const count = model.messageCount ?? model.entries.length;
  const label = typeof duration === 'number' && Number.isFinite(duration)
    ? `Worked for ${formatElapsed(duration)}`
    : `${count} previous message${count === 1 ? '' : 's'}`;

  return (
    <div className="workstream-toggle-row my-2 flex flex-wrap items-center gap-x-2">
      <button type="button" onClick={onToggle}
        className="workstream-text group flex min-w-0 items-center gap-1.5 py-0.5 text-left text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
        aria-expanded={expanded}>
        <span className="min-w-0 truncate" data-workstream-duration>{label}</span>
        <ChevronRight className={`h-3.5 w-3.5 shrink-0 transition-transform ${expanded ? 'rotate-90' : ''}`} />
      </button>
      {issueButtons}
    </div>
  );
}

function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds === 0 ? `${minutes}m` : `${minutes}m ${seconds}s`;
}

export type ToolUseBlock = ContentBlock & { type: 'tool_use' };
