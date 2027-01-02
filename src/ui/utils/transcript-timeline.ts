import { isCompactionMessage, type WorkstreamMessage } from './compaction';
import { isBackgroundTaskEndedMessage } from './background-task-ended';
import { getAssistantPhase } from '../../shared/assistant-phase';
import { normalizeLegacyCodexReset } from '../../shared/codex-thread-reset';
import { isProposeFollowUpToolName, isWithdrawFollowUpToolName } from '../../shared/follow-up';
import { isReportStatusToolName } from '../../shared/turn-report';
import { isNarrationBlock } from '../../shared/narration-block';
import type { ContentBlock, StreamMessage } from '../types';
import type { ThreadGoal } from '../../shared/session-goal';
import {
  getMessageContentBlocks,
  isAnyToolResultBlockType,
  normalizeToolUseBlock,
} from './message-content';

type AssistantMessage = StreamMessage & { type: 'assistant' };
const UNATTRIBUTED_ASSISTANT_RUN_KEY = 'assistant:unattributed';

export type AssistantTimelinePresentation = 'answer' | 'progress';

export interface TimelineWorkGroup {
  id: string;
  messages: WorkstreamMessage[];
  originalIndices: number[];
  /** Completed turn duration resolved from provider metadata or turn timestamps. */
  durationMs?: number;
}

export type TranscriptTimelineItem =
  | {
      type: 'message';
      message: StreamMessage;
      originalIndex: number;
      assistantPresentation?: AssistantTimelinePresentation;
      inlineWorkGroup?: TimelineWorkGroup;
      completedGoals?: ThreadGoal[];
    }
  | {
      type: 'work';
      group: TimelineWorkGroup;
      active: boolean;
      defaultExpanded: boolean;
      canCollapse?: boolean;
      disclosureResetKey: string;
    };

function isToolResultOnlyMessage(message: StreamMessage): boolean {
  if (message.type !== 'user') return false;
  const blocks = getMessageContentBlocks(message);
  return blocks.length > 0 && blocks.every((block) => isAnyToolResultBlockType(block.type));
}

function isTraceBlock(block: ContentBlock): boolean {
  return block.type === 'thinking' || Boolean(normalizeToolUseBlock(block));
}

function isTextBlock(block: ContentBlock): block is ContentBlock & { type: 'text' } {
  return block.type === 'text' && Boolean(block.text?.trim());
}

function isAnswerSupportBlock(block: ContentBlock): boolean {
  return block.type === 'memory_citations' && block.citations.length > 0;
}

/**
 * Tools that only file something with Aegis (how the turn ended, a follow-up
 * task) and do no work. Agents often call them after writing their answer, so
 * they must not split that answer into work and a closing line.
 */
function isBookkeepingToolName(name: string): boolean {
  return isReportStatusToolName(name) || isProposeFollowUpToolName(name) || isWithdrawFollowUpToolName(name);
}

function hasWorkToolUseBlock(blocks: ContentBlock[]): boolean {
  return blocks.some((block) => {
    const toolUse = normalizeToolUseBlock(block);
    return Boolean(toolUse) && !isBookkeepingToolName(toolUse!.name);
  });
}

/**
 * Whether the turn does real work after this message. Narration ahead of a
 * tool call is commentary; with only bookkeeping after it, it is the reply.
 */
function workFollowsInTurn(
  messages: StreamMessage[],
  index: number,
  inScope: (message: StreamMessage) => boolean
): boolean {
  for (let next = index + 1; next < messages.length; next += 1) {
    const message = messages[next];
    if (message.type === 'user_prompt' || message.type === 'result') return false;
    if (message.type !== 'assistant' || !inScope(message)) continue;
    if (hasWorkToolUseBlock(getMessageContentBlocks(message))) return true;
  }
  return false;
}

/** Work made only of bookkeeping calls, with any reasoning that led to them. */
function isBookkeepingWorkGroup(group: TimelineWorkGroup): boolean {
  let bookkeeping = false;
  for (const message of group.messages) {
    if (message.type !== 'assistant') return false;
    for (const block of getMessageContentBlocks(message)) {
      if (block.type === 'thinking') continue;
      const toolUse = normalizeToolUseBlock(block);
      if (!toolUse || !isBookkeepingToolName(toolUse.name)) return false;
      bookkeeping = true;
    }
  }
  return bookkeeping;
}

function cloneAssistantMessageWithContent(
  message: AssistantMessage,
  content: ContentBlock[]
): AssistantMessage {
  return {
    ...message,
    message: {
      ...message.message,
      content,
    },
  };
}

function createWorkGroup(
  messages: WorkstreamMessage[],
  originalIndices: number[]
): TimelineWorkGroup {
  const firstMessage = messages[0];
  const firstIndex = originalIndices[0] ?? 0;
  const firstUuid =
    typeof firstMessage?.uuid === 'string' && firstMessage.uuid.length > 0
      ? firstMessage.uuid
      : 'work';

  return {
    id: `work:${firstIndex}:${firstUuid}`,
    messages,
    originalIndices,
  };
}

function getAssistantRunBoundaryKey(message: WorkstreamMessage): string {
  const agentRunId = typeof message.agentRunId === 'string' ? message.agentRunId.trim() : '';
  if (agentRunId) {
    return `run:${agentRunId}`;
  }

  const agentId = typeof message.agentId === 'string' ? message.agentId.trim() : '';
  if (agentId) {
    return `agent:${agentId}`;
  }

  return UNATTRIBUTED_ASSISTANT_RUN_KEY;
}

function getWorkGroupRunBoundaryKey(group: TimelineWorkGroup): string | null {
  const attributed = group.messages.filter(message => message.type === 'assistant' || message.agentRunId || message.agentId);
  const keys = new Set(attributed.map(getAssistantRunBoundaryKey));
  if (keys.size === 0) return UNATTRIBUTED_ASSISTANT_RUN_KEY;
  if (keys.size !== 1) {
    return null;
  }
  return keys.values().next().value || null;
}

function getTimelineItemRunBoundaryKey(item: TranscriptTimelineItem): string | undefined {
  if (item.type === 'work') {
    if (item.group.messages.every(message => message.type === 'system' &&
      (isCompactionMessage(message) || message.subtype === 'approval_review') && !message.agentId && !message.agentRunId)) return undefined;
    return getWorkGroupRunBoundaryKey(item.group) || 'assistant:mixed';
  }

  if (item.type === 'message' && item.message.type === 'assistant') {
    return getAssistantRunBoundaryKey(item.message);
  }

  return undefined;
}

function attachWorkToPreviousAssistant(
  items: TranscriptTimelineItem[],
  group: TimelineWorkGroup
): boolean {
  const previous = items[items.length - 1];
  if (!previous || previous.type !== 'message' || previous.message.type !== 'assistant') {
    return false;
  }
  if (getAssistantRunBoundaryKey(previous.message) !== getWorkGroupRunBoundaryKey(group)) {
    return false;
  }

  previous.inlineWorkGroup = previous.inlineWorkGroup
    ? {
        id: previous.inlineWorkGroup.id,
        messages: [...previous.inlineWorkGroup.messages, ...group.messages],
        originalIndices: [...previous.inlineWorkGroup.originalIndices, ...group.originalIndices],
      }
    : group;
  return true;
}

/**
 * A turn the CLI started on its own (a finished background task woke the
 * agent) has no prompt to open it: it opens at the task's outcome when that
 * came after the previous turn finished, else at its own init. The previous
 * turn keeps its answer. `turnFinished`: the current turn already has a result.
 */
function opensWokenTurn(item: TranscriptTimelineItem, turnFinished: boolean): boolean {
  return (
    turnFinished &&
    item.type === 'message' &&
    (isBackgroundTaskEndedMessage(item.message) ||
      (item.message.type === 'system' && item.message.subtype === 'init' && item.message.selfStarted === true))
  );
}

/**
 * Where the turn that may still be running begins: the latest prompt bubble
 * (steered or not, the transcript splits the work at every bubble), or, later
 * than that, the mark that opens a turn the agent started by itself. Work
 * above it belongs to turns that are over, and the live timer counts from it.
 */
export function findActiveTurnStartIndex(messages: StreamMessage[]): number {
  let start = -1;
  let turnFinished = false;
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (!message || message.parentToolUseId) continue;
    if (message.type === 'user_prompt') {
      start = index;
      turnFinished = false;
    } else if (opensWokenTurn({ type: 'message', message, originalIndex: index }, turnFinished)) {
      start = index;
      turnFinished = false;
    } else if (message.type === 'result') {
      turnFinished = true;
    }
  }
  return start;
}

/**
 * The same kind of turn in a transcript that has no mark for it: the agent's
 * own work or words after a turn's result, with no prompt between. When it
 * began, if the item says.
 */
function unmarkedWokenTurnStart(item: TranscriptTimelineItem, turnFinished: boolean): { startedAt?: number } | null {
  if (!turnFinished) return null;
  if (item.type === 'work') {
    return { startedAt: item.group.messages.map(getMessageCreatedAt).find((at) => at !== undefined) };
  }
  return item.message.type === 'assistant' ? { startedAt: getMessageCreatedAt(item.message) } : null;
}

function markAssistantMessagePresentation(items: TranscriptTimelineItem[], groupAntigravityContinuations = false): void {
  let currentTurnAssistantItems: Array<
    Extract<TranscriptTimelineItem, { type: 'message' }> & { message: AssistantMessage }
  > = [];

  const flushTurn = () => {
    if (currentTurnAssistantItems.length === 0) {
      return;
    }

    currentTurnAssistantItems.forEach((item, index) => {
      item.assistantPresentation =
        item.message.codexQuestion || index === currentTurnAssistantItems.length - 1 ? 'answer' : 'progress';
    });
    currentTurnAssistantItems = [];
  };
  let currentRunBoundaryKey: string | null = null;
  let turnFinished = false;

  for (const item of items) {
    if (groupAntigravityContinuations && unmarkedWokenTurnStart(item, turnFinished)) {
      flushTurn();
      currentRunBoundaryKey = null;
      turnFinished = false;
    }
    if (item.type !== 'message') {
      continue;
    }

    if (item.message.type === 'user_prompt' || opensWokenTurn(item, turnFinished)) {
      flushTurn();
      currentRunBoundaryKey = null;
      turnFinished = false;
      if (item.message.type === 'user_prompt') continue;
    }
    if (item.message.type === 'result') turnFinished = true;

    if (item.message.type === 'assistant') {
      const nextRunBoundaryKey = getAssistantRunBoundaryKey(item.message);
      if (currentTurnAssistantItems.length > 0 && currentRunBoundaryKey !== nextRunBoundaryKey) {
        flushTurn();
      }
      if (currentTurnAssistantItems.length === 0) {
        currentRunBoundaryKey = nextRunBoundaryKey;
      }
      currentTurnAssistantItems.push(
        item as Extract<TranscriptTimelineItem, { type: 'message' }> & {
          message: AssistantMessage;
        }
      );
    }
  }

  flushTurn();
}

function isActiveWorkGroup(
  group: TimelineWorkGroup,
  options: { activeTurnStartIndex?: number; sessionRunning?: boolean }
): boolean {
  return (
    options.sessionRunning === true &&
    typeof options.activeTurnStartIndex === 'number' &&
    group.originalIndices.some((index) => index > options.activeTurnStartIndex!)
  );
}

function combineWorkGroups(groups: TimelineWorkGroup[]): TimelineWorkGroup | null {
  const messages = groups.flatMap((group) => group.messages);
  const originalIndices = groups.flatMap((group) => group.originalIndices);
  if (messages.length === 0) {
    return null;
  }
  return createWorkGroup(messages, originalIndices);
}

function timelineItemOriginalIndices(item: TranscriptTimelineItem): number[] {
  return item.type === 'work' ? item.group.originalIndices : [item.originalIndex];
}

function isActiveRunningTurn(
  turnItems: TranscriptTimelineItem[],
  options: { activeTurnStartIndex?: number; sessionRunning?: boolean }
): boolean {
  const activeTurnStartIndex = options.activeTurnStartIndex;
  return (
    options.sessionRunning === true &&
    typeof activeTurnStartIndex === 'number' &&
    turnItems.some((item) =>
      timelineItemOriginalIndices(item).some((index) => index > activeTurnStartIndex)
    )
  );
}

function hasTurnResult(turnItems: TranscriptTimelineItem[]): boolean {
  return turnItems.some((item) => item.type === 'message' && item.message.type === 'result');
}

/**
 * Whether the turn carries a tool call that never received its tool_result —
 * the signature of a turn stopped (or aborted) while work was in flight, as
 * opposed to e.g. a local utility reply that simply has no `result` record.
 */
function turnHasUnresolvedToolUse(
  turnItems: TranscriptTimelineItem[],
  resolvedToolUseIds: ReadonlySet<string>
): boolean {
  for (const item of turnItems) {
    const groups =
      item.type === 'work'
        ? [item.group]
        : item.inlineWorkGroup
          ? [item.inlineWorkGroup]
          : [];
    for (const group of groups) {
      for (const message of group.messages) {
        for (const block of getMessageContentBlocks(message)) {
          const normalized = normalizeToolUseBlock(block);
          if (normalized && !resolvedToolUseIds.has(normalized.id)) {
            return true;
          }
        }
      }
    }
  }
  return false;
}

interface CollapseTurnOptions {
  activeTurnStartIndex?: number;
  sessionRunning?: boolean;
  liveBotProse?: 'draft' | 'message';
  /** Timestamp of the user prompt that opened this turn, when available. */
  turnStartedAt?: number;
  /** This stretch of work starts at a prompt steered into the running turn. */
  startedBySteer?: boolean;
  /**
   * When the turn went on past this stretch of work: a prompt was steered in
   * and the work after it renders below that bubble. Not stopped, just split.
   */
  continuedAt?: number;
  /**
   * True for the transcript's final turn. Only that turn can be the one a
   * stop press just interrupted, and only it freezes in place.
   */
  trailingTurn?: boolean;
  /** tool_use ids that received a tool_result anywhere in the transcript. */
  resolvedToolUseIds?: ReadonlySet<string>;
  /** See deriveTranscriptTimelineItems. */
  groupAntigravityContinuations?: boolean;
  /**
   * This turn is one the agent started by itself, from a transcript with no
   * mark for it and so no result either. It ended on its own: nobody stopped it.
   */
  unmarkedWokenTurn?: boolean;
  /** Earlier Antigravity phases contribute trace entries and elapsed work, but only the last phase can supply the reply. */
  previousPhaseItemCount?: number;
  previousPhaseDurationMs?: number;
}

function collapseTurnWorkBeforeAnswer(
  turnItems: TranscriptTimelineItem[],
  options: CollapseTurnOptions
): TranscriptTimelineItem[] {
  const answerSourceIndex = (() => {
    for (let index = turnItems.length - 1; index >= (options.previousPhaseItemCount ?? 0); index -= 1) {
      const item = turnItems[index];
      if (item?.type === 'message' && item.message.type === 'assistant' && !item.message.codexQuestion && getAssistantPhase(item.message) !== 'commentary') {
        return index;
      }
    }
    return -1;
  })();
  const activeRunningTurn = isActiveRunningTurn(turnItems, options);
  // Every provider ends a completed turn with a terminal `result` message
  // (the stop flow deliberately suppresses it for user-stopped turns). A
  // trailing turn that has no result, still carries an unresolved tool call,
  // and belongs to a session that is no longer running was interrupted:
  // freeze it exactly as it rendered mid-run — keep the trace expanded,
  // don't promote mid-turn narration to a terminal answer — so nothing the
  // user was watching vanishes when they press stop. The unresolved-tool
  // requirement keeps result-less utility replies (e.g. local /usage
  // summaries) rendering as normal answers.
  const continued = options.continuedAt !== undefined;
  const interruptedTurn =
    !continued &&
    options.unmarkedWokenTurn !== true &&
    options.trailingTurn === true &&
    options.sessionRunning !== true &&
    !hasTurnResult(turnItems) &&
    turnHasUnresolvedToolUse(turnItems, options.resolvedToolUseIds ?? new Set());
  const answerItem = turnItems[answerSourceIndex];
  const hasExplicitFinalAnswer = answerItem?.type === 'message' &&
    answerItem.message.type === 'assistant' && getAssistantPhase(answerItem.message) === 'final_answer';
  const hasTerminalAnswer =
    answerSourceIndex >= 0 &&
    !interruptedTurn &&
    (!activeRunningTurn || hasTurnResult(turnItems) || hasExplicitFinalAnswer);

  // Show provisional Bot prose in the answer column without declaring a
  // provider stop. A subsequent tool can still move it into the work trace.
  const liveProse = options.trailingTurn && activeRunningTurn ? options.liveBotProse : undefined;
  const inlineWork = answerItem?.type === 'message' ? answerItem.inlineWorkGroup : undefined;
  const showAnswer = hasTerminalAnswer || (
    liveProse === 'message' &&
    answerSourceIndex === turnItems.length - 1 &&
    answerItem?.type === 'message' &&
    !inlineWork?.messages.some((message, i) =>
      inlineWork.originalIndices[i] >= answerItem.originalIndex &&
      hasWorkToolUseBlock(getMessageContentBlocks(message))
    )
  );

  // An answer the agent wrote before a bookkeeping call (report_status after
  // the reply, then a closing line) is still the answer: the texts read as one.
  let answerStartIndex = answerSourceIndex;
  if (showAnswer) {
    while (answerStartIndex > (options.previousPhaseItemCount ?? 0)) {
      const item = turnItems[answerStartIndex];
      const previous = turnItems[answerStartIndex - 1];
      if (
        item.type !== 'message' ||
        !item.inlineWorkGroup ||
        !isBookkeepingWorkGroup(item.inlineWorkGroup) ||
        previous?.type !== 'message' ||
        previous.message.type !== 'assistant' ||
        previous.message.codexQuestion ||
        getAssistantPhase(previous.message) === 'commentary'
      ) {
        break;
      }
      answerStartIndex -= 1;
    }
  }
  const answerParts = turnItems
    .slice(answerStartIndex, answerSourceIndex + 1)
    .filter((item): item is Extract<TranscriptTimelineItem, { type: 'message' }> => item.type === 'message');

  const workGroups: TimelineWorkGroup[] = [];
  const visibleItems: TranscriptTimelineItem[] = [];
  let answerVisibleIndex = -1;

  for (let index = 0; index < turnItems.length; index += 1) {
    const item = turnItems[index];

    if (item.type === 'work') {
      workGroups.push(item.group);
      continue;
    }

    if (item.type !== 'message') {
      visibleItems.push(item);
      continue;
    }

    // A background task that ended after this turn's work began is part of
    // that work: the trace shows it where it happened. One that opens the
    // turn stays its own row, ahead of the work it woke.
    if (isBackgroundTaskEndedMessage(item.message) && workGroups.length > 0 && answerVisibleIndex < 0) {
      workGroups.push(createWorkGroup([item.message], [item.originalIndex]));
      continue;
    }

    if (index > answerStartIndex && index <= answerSourceIndex) {
      if (item.inlineWorkGroup) workGroups.push(item.inlineWorkGroup);
      continue;
    }

    const answerHead = showAnswer && index === answerStartIndex;
    if (item.message.type === 'assistant' && !item.message.codexQuestion && !answerHead) {
      if (item.inlineWorkGroup) {
        workGroups.push(item.inlineWorkGroup);
      }
      workGroups.push(createWorkGroup([item.message], [item.originalIndex]));
      continue;
    }

    if (item.inlineWorkGroup) {
      workGroups.push(item.inlineWorkGroup);
    }

    const visibleItem: TranscriptTimelineItem =
      answerHead && (answerParts.length > 1 || answerParts.some(hasNarrationBlock))
        ? mergeAnswerParts(answerParts)
        : { ...item, inlineWorkGroup: undefined };
    visibleItems.push(visibleItem);

    if (answerHead) {
      answerVisibleIndex = visibleItems.length - 1;
    }
  }

  const combinedWorkGroup = combineWorkGroups(workGroups);
  if (!combinedWorkGroup) {
    return visibleItems;
  }

  const durationMs = resolveCompletedTurnDurationMs(
    options.previousPhaseItemCount ? turnItems.slice(options.previousPhaseItemCount) : turnItems,
    options.turnStartedAt,
    hasTerminalAnswer,
    options
  );
  const completedWorkGroup: TimelineWorkGroup =
    typeof durationMs === 'number'
      ? { ...combinedWorkGroup, durationMs: durationMs + (options.previousPhaseDurationMs ?? 0) }
      : combinedWorkGroup;

  const activeWork = isActiveWorkGroup(completedWorkGroup, options) && !showAnswer && liveProse !== 'draft';
  const workItem: TranscriptTimelineItem = {
    type: 'work',
    group: completedWorkGroup,
    active: activeWork,
    // An interrupted turn keeps its trace open: it froze mid-run, and
    // collapsing it on the stop press would make the work the user was
    // watching vanish into the disclosure toggle.
    defaultExpanded: activeWork || interruptedTurn,
    canCollapse:
      !interruptedTurn &&
      (showAnswer || liveProse === 'draft' || hasTurnResult(turnItems) || continued || options.unmarkedWokenTurn === true),
    disclosureResetKey: combinedWorkGroup.id,
  };

  if (answerVisibleIndex >= 0) {
    visibleItems.splice(answerVisibleIndex, 0, workItem);
  } else {
    visibleItems.push(workItem);
  }

  return visibleItems;
}

function hasNarrationBlock(item: Extract<TranscriptTimelineItem, { type: 'message' }>): boolean {
  return getMessageContentBlocks(item.message).some(isNarrationBlock);
}

/**
 * One answer item from texts split by bookkeeping calls; it stands where the
 * last one was. Narration in the answer reads as the text it stands for.
 */
function mergeAnswerParts(
  parts: Array<Extract<TranscriptTimelineItem, { type: 'message' }>>
): TranscriptTimelineItem {
  const last = parts[parts.length - 1];
  const content = parts
    .flatMap((part) => getMessageContentBlocks(part.message))
    .map((block): ContentBlock => (isNarrationBlock(block) ? { type: 'text', text: block.thinking.trim() } : block));
  const completedGoals = parts.flatMap((part) => part.completedGoals ?? []);
  return {
    ...last,
    message: cloneAssistantMessageWithContent(last.message as AssistantMessage, content),
    completedGoals: completedGoals.length ? completedGoals : undefined,
    inlineWorkGroup: undefined,
  };
}

function getMessageCreatedAt(message: StreamMessage): number | undefined {
  const createdAt = (message as { createdAt?: unknown }).createdAt;
  return typeof createdAt === 'number' && Number.isFinite(createdAt)
    ? createdAt
    : undefined;
}

function resolveCompletedTurnDurationMs(
  turnItems: TranscriptTimelineItem[],
  turnStartedAt: number | undefined,
  hasTerminalAnswer: boolean,
  split: { startedBySteer?: boolean; continuedAt?: number } = {}
): number | undefined {
  const messages = turnItems
    .filter((item): item is Extract<TranscriptTimelineItem, { type: 'message' }> => item.type === 'message')
    .map((item) => item.message);
  // Work split by a steer: each stretch times itself, up to the steer that
  // split it, or from the steer that started it.
  if (split.continuedAt !== undefined) {
    const startedAt = turnStartedAt ?? messages.map(getMessageCreatedAt).find((at) => at !== undefined);
    const durationMs = startedAt === undefined ? 0 : split.continuedAt - startedAt;
    return durationMs > 0 ? durationMs : undefined;
  }
  const result = [...messages]
    .reverse()
    .find((message): message is Extract<StreamMessage, { type: 'result' }> => message.type === 'result');
  // The CLI's reported duration covers the whole turn, not the stretch after a steer.
  const reportedDuration = split.startedBySteer ? undefined : result?.duration_ms;
  if (
    typeof reportedDuration === 'number' &&
    Number.isFinite(reportedDuration) &&
    reportedDuration > 0
  ) {
    return reportedDuration;
  }

  if (!result && !hasTerminalAnswer) {
    return undefined;
  }

  const terminalAssistant = [...messages]
    .reverse()
    .find((message) => message.type === 'assistant');
  const completedAt = result
    ? getMessageCreatedAt(result)
    : terminalAssistant
      ? getMessageCreatedAt(terminalAssistant)
      : undefined;
  const fallbackStartedAt =
    typeof turnStartedAt === 'number' && Number.isFinite(turnStartedAt)
      ? turnStartedAt
      : messages
          .map(getMessageCreatedAt)
          .filter((timestamp): timestamp is number => typeof timestamp === 'number')
          .reduce<number | undefined>(
            (earliest, timestamp) =>
              earliest === undefined || timestamp < earliest ? timestamp : earliest,
            undefined
          );

  if (completedAt === undefined || fallbackStartedAt === undefined) {
    return undefined;
  }
  const durationMs = completedAt - fallbackStartedAt;
  return durationMs > 0 ? durationMs : undefined;
}

function collapseWorkBeforeTerminalAnswers(
  items: TranscriptTimelineItem[],
  options: CollapseTurnOptions
): TranscriptTimelineItem[] {
  // Chunk the items so the trailing turn is known before any turn renders:
  // only the final turn can be the one a stop press interrupted.
  type Chunk =
    | { kind: 'passthrough'; item: TranscriptTimelineItem }
    | { kind: 'turn'; items: TranscriptTimelineItem[]; startedAt?: number; startedBySteer?: boolean; continuedAt?: number; unmarkedWoken?: boolean; continuation?: boolean };
  const chunks: Chunk[] = [];
  let currentTurnItems: TranscriptTimelineItem[] = [];
  let currentTurnStartedAt: number | undefined;
  let currentTurnStartedBySteer = false;
  let endedGoalTurn = false;
  // The current chunk already holds a `result` (kept as a flag: scanning the
  // chunk per item would be quadratic in long turns).
  let currentTurnFinished = false;
  let currentTurnUnmarkedWoken = false;
  let continuation = false;

  const flushTurn = (continuedAt?: number) => {
    if (currentTurnItems.length === 0) {
      return;
    }
    chunks.push({
      kind: 'turn',
      items: currentTurnItems,
      startedAt: currentTurnStartedAt,
      ...(currentTurnStartedBySteer ? { startedBySteer: true } : {}),
      ...(continuedAt !== undefined ? { continuedAt } : {}),
      ...(currentTurnUnmarkedWoken ? { unmarkedWoken: true } : {}),
      continuation,
    });
    currentTurnItems = [];
    endedGoalTurn = false;
    currentTurnFinished = false;
    currentTurnUnmarkedWoken = false;
    continuation = false;
  };

  let currentRunBoundaryKey: string | null = null;
  let hasAssistantRunBoundary = false;

  for (const item of items) {
    // An autonomous goal can finish without another visible user prompt.
    // Preserve that answer when subsequent native work starts in the same chat.
    if (endedGoalTurn && (item.type === 'work' || item.message.type === 'assistant')) {
      flushTurn();
      currentTurnStartedAt = undefined;
      currentTurnStartedBySteer = false;
      currentRunBoundaryKey = null;
      hasAssistantRunBoundary = false;
    }
    if (item.type === 'message' && opensWokenTurn(item, currentTurnFinished)) {
      flushTurn();
      continuation = options.groupAntigravityContinuations === true;
      currentTurnStartedAt = getMessageCreatedAt(item.message);
      currentTurnStartedBySteer = false;
      currentRunBoundaryKey = null;
      hasAssistantRunBoundary = false;
    }
    const unmarked = options.groupAntigravityContinuations ? unmarkedWokenTurnStart(item, currentTurnFinished) : null;
    if (unmarked) {
      flushTurn();
      continuation = true;
      currentTurnUnmarkedWoken = true;
      currentTurnStartedAt = unmarked.startedAt;
      currentTurnStartedBySteer = false;
      currentRunBoundaryKey = null;
      hasAssistantRunBoundary = false;
    }
    if (item.type === 'message' && item.message.type === 'user_prompt') {
      // A steer splits its turn without ending it: the work above it goes on below.
      const steered = item.message.steer === true;
      const readAt = item.message.startedAt ?? getMessageCreatedAt(item.message);
      flushTurn(steered ? readAt ?? currentTurnStartedAt : undefined);
      currentTurnStartedAt = readAt;
      currentTurnStartedBySteer = steered;
      currentRunBoundaryKey = null;
      hasAssistantRunBoundary = false;
      chunks.push({ kind: 'passthrough', item });
      continue;
    }

    const itemRunBoundaryKey = getTimelineItemRunBoundaryKey(item);
    if (itemRunBoundaryKey !== undefined) {
      if (hasAssistantRunBoundary && currentRunBoundaryKey !== itemRunBoundaryKey) {
        flushTurn();
        currentRunBoundaryKey = null;
        hasAssistantRunBoundary = false;
      }
      if (!hasAssistantRunBoundary) {
        currentRunBoundaryKey = itemRunBoundaryKey;
        hasAssistantRunBoundary = true;
      }
    }

    currentTurnItems.push(item);
    if (item.type === 'message' && item.message.type === 'result') currentTurnFinished = true;
    if (item.type === 'message' && item.completedGoals?.length) endedGoalTurn = true;
  }

  flushTurn();

  let lastTurnChunkIndex = -1;
  for (let index = chunks.length - 1; index >= 0; index -= 1) {
    if (chunks[index].kind === 'turn') {
      lastTurnChunkIndex = index;
      break;
    }
  }

  const result: TranscriptTimelineItem[] = [];
  const previousPhases: Extract<Chunk, { kind: 'turn' }>[] = [];
  for (let index = 0; index < chunks.length; index += 1) {
    const chunk = chunks[index];
    if (chunk.kind === 'passthrough') {
      result.push(chunk.item);
      continue;
    }
    // Fold completed continuations into one disclosure. Leave the in-flight
    // phase live below it until its result arrives, including text-only streams.
    const next = chunks[index + 1];
    if (next?.kind === 'turn' && next.continuation) {
      const nextIsLive = options.sessionRunning && index + 1 === lastTurnChunkIndex;
      if (hasTurnResult(next.items) || (next.unmarkedWoken && !nextIsLive)) {
        previousPhases.push(chunk);
        continue;
      }
    }
    const earlierItems = previousPhases.flatMap(phase => phase.items);
    const previousPhaseDurationMs = previousPhases.reduce((sum, phase) =>
      sum + (resolveCompletedTurnDurationMs(phase.items, phase.startedAt, true, phase) ?? 0), 0);
    result.push(
      ...collapseTurnWorkBeforeAnswer(earlierItems.length ? earlierItems.concat(chunk.items) : chunk.items, {
        ...options,
        sessionRunning: options.sessionRunning && (!options.groupAntigravityContinuations || index === lastTurnChunkIndex),
        previousPhaseItemCount: earlierItems.length,
        previousPhaseDurationMs,
        turnStartedAt: chunk.startedAt,
        startedBySteer: chunk.startedBySteer,
        continuedAt: chunk.continuedAt,
        unmarkedWokenTurn: chunk.unmarkedWoken,
        trailingTurn: index === lastTurnChunkIndex,
      })
    );
    previousPhases.length = 0;
  }
  return result;
}

function collectResolvedToolUseIds(messages: StreamMessage[]): Set<string> {
  const resolved = new Set<string>();
  for (const message of messages) {
    if (message.type !== 'user') continue;
    for (const block of getMessageContentBlocks(message)) {
      if (!isAnyToolResultBlockType(block.type)) continue;
      const toolUseId = (block as { tool_use_id?: unknown }).tool_use_id;
      if (typeof toolUseId === 'string' && toolUseId) {
        resolved.add(toolUseId);
      }
    }
  }
  return resolved;
}

// Only the visible card can stand in for the app-server's literal question
// list. Keep the stored transcript, block metadata and original indices intact.
function omitDisplayedQuestions(blocks: ContentBlock[], questions: NonNullable<AssistantMessage['codexQuestion']>['questions']) {
  // Don't guess at Markdown examples, split messages or partial option lists.
  const texts = blocks.filter(isTextBlock);
  if (texts.length !== 1 || /^ {0,3}(?:```|~~~)/m.test(texts[0].text)) return blocks;
  // For a textless item the manager supplies just the titles as a fallback.
  if (texts[0].text === questions.map(q => q.title).join('\n\n')) {
    return blocks.filter(block => block !== texts[0]);
  }
  const lines = texts[0].text.split(/\r?\n/);
  for (const { title, options } of questions) {
    const expected = [title, ...(options ?? []).map(label => `- ${label}`)];
    const start = lines.findIndex((line, i) =>
      line === title && expected.every((part, offset) => lines[i + offset] === part));
    if (start < 0 || /^[-*+] /.test(lines[start + expected.length] ?? '')) continue;
    lines.splice(start, expected.length);
  }
  const text = lines.join('\n');
  return blocks.map(block => block === texts[0] ? { ...texts[0], text } : block);
}

export function deriveTranscriptTimelineItems(
  messages: StreamMessage[],
  options: {
    activeTurnStartIndex?: number;
    sessionRunning?: boolean;
    /** Presentation only. A draft is below the timeline; a snapshot is already in it. */
    liveBotProse?: 'draft' | 'message';
    /** The async question currently occupying the composer, if any. */
    displayedQuestionId?: string;
    /**
     * Subagent detail scope: when set, render ONLY the messages belonging to
     * this subagent (parentToolUseId === scope) as the top-level transcript,
     * instead of the default (skip all parentToolUseId messages). A nested
     * sub-Task inside the subagent stays a Task block and renders as a nested
     * board via the subagentMessagesByParent the render layer already holds —
     * so grandchild activity is not lost. Default (undefined) is unchanged.
     */
    subagentScopeId?: string;
    /**
     * Show one cumulative work summary for Antigravity phases answering the
     * same prompt, including old transcripts without selfStarted markers.
     */
    groupAntigravityContinuations?: boolean;
  } = {}
): TranscriptTimelineItem[] {
  const items: TranscriptTimelineItem[] = [];
  let pendingWorkMessages: WorkstreamMessage[] = [];
  let pendingWorkOriginalIndices: number[] = [];

  const flushPendingWork = (attachToPreviousAssistant = true) => {
    if (pendingWorkMessages.length === 0) return;
    const group = createWorkGroup(pendingWorkMessages, pendingWorkOriginalIndices);
    if (!attachToPreviousAssistant || !attachWorkToPreviousAssistant(items, group)) {
      const active = isActiveWorkGroup(group, options);
      items.push({
        type: 'work',
        group,
        active,
        defaultExpanded: active,
        disclosureResetKey: group.id,
      });
    }
    pendingWorkMessages = [];
    pendingWorkOriginalIndices = [];
  };

  const queueWork = (message: AssistantMessage, originalIndex: number, blocks: ContentBlock[]) => {
    if (blocks.length === 0) return;
    pendingWorkMessages.push(cloneAssistantMessageWithContent(message, blocks));
    pendingWorkOriginalIndices.push(originalIndex);
  };

  const pushMessage = (message: StreamMessage, originalIndex: number) => {
    const item: TranscriptTimelineItem = { type: 'message', message, originalIndex };
    if (message.type === 'assistant' && pendingWorkMessages.length > 0) {
      const group = createWorkGroup(pendingWorkMessages, pendingWorkOriginalIndices);
      if (getAssistantRunBoundaryKey(message) === getWorkGroupRunBoundaryKey(group)) {
        item.inlineWorkGroup = group;
        pendingWorkMessages = [];
        pendingWorkOriginalIndices = [];
      } else {
        flushPendingWork();
      }
    } else {
      flushPendingWork();
    }
    items.push(item);
  };

  // Default: subagent (Task) messages render nested under their Task row in
  // the workstream, never inline in the top-level transcript. Scoped
  // (subagent detail panel): keep ONLY this subagent's own direct messages,
  // skipping the top-level turn and every other subagent.
  const inScope = (message: StreamMessage) =>
    options.subagentScopeId
      ? message.parentToolUseId === options.subagentScopeId
      : !message.parentToolUseId;

  for (let originalIndex = 0; originalIndex < messages.length; originalIndex += 1) {
    const message = normalizeLegacyCodexReset(messages[originalIndex], messages[originalIndex - 1]);

    if (message.type === 'stream_event' || message.type === 'goal_completed' || isToolResultOnlyMessage(message)) {
      continue;
    }

    if (!inScope(message)) {
      continue;
    }

    if (message.type === 'user_prompt') {
      flushPendingWork();
      items.push({ type: 'message', message, originalIndex });
      continue;
    }

    if (isCompactionMessage(message) || (message.type === 'system' && message.subtype === 'approval_review')) {
      pendingWorkMessages.push(message);
      pendingWorkOriginalIndices.push(originalIndex);
      continue;
    }

    if (message.type !== 'assistant') {
      pushMessage(message, originalIndex);
      continue;
    }

    const content = getMessageContentBlocks(message);
    const blocks = options.displayedQuestionId && message.uuid === options.displayedQuestionId && message.codexQuestion
      ? message.codexQuestion.questions.length
        ? omitDisplayedQuestions(content, message.codexQuestion.questions)
        : content.filter(block => block.type !== 'text')
      : content;
    const messageHasToolUse = hasWorkToolUseBlock(blocks);
    let traceBuffer: ContentBlock[] = [];
    let textBuffer: ContentBlock[] = [];

    const flushTraceBuffer = () => {
      if (traceBuffer.length === 0) return;
      queueWork(message, originalIndex, traceBuffer);
      traceBuffer = [];
    };

    const flushTextBuffer = () => {
      if (textBuffer.length === 0) return;
      pushMessage(cloneAssistantMessageWithContent(message, textBuffer), originalIndex);
      textBuffer = [];
    };

    for (const block of blocks) {
      // Prose Claude returned as a thinking block: with no work after it, it
      // stands as a reply of its own, so the answer rules below see it.
      if (
        !messageHasToolUse &&
        isNarrationBlock(block) &&
        !workFollowsInTurn(messages, originalIndex, inScope)
      ) {
        flushTraceBuffer();
        flushTextBuffer();
        pushMessage(cloneAssistantMessageWithContent(message, [block]), originalIndex);
        continue;
      }

      if (isTraceBlock(block)) {
        flushTextBuffer();
        traceBuffer.push(block);
        continue;
      }

      if (isTextBlock(block) || isAnswerSupportBlock(block)) {
        if (messageHasToolUse) {
          traceBuffer.push(block);
          continue;
        }
        flushTraceBuffer();
        textBuffer.push(block);
      }
    }

    flushTraceBuffer();
    flushTextBuffer();
  }

  flushPendingWork();
  markAssistantMessagePresentation(items, options.groupAntigravityContinuations);
  attachCompletedGoals(items, messages);
  const timeline = collapseWorkBeforeTerminalAnswers(items, {
    ...options,
    resolvedToolUseIds: collectResolvedToolUseIds(messages),
  });
  return timeline;
}

/** Native completion time pins a summary to its answer, including late events
 * arriving after the next prompt. Stored summaries survive later goals/clears. */
function attachCompletedGoals(items: TranscriptTimelineItem[], messages: StreamMessage[]) {
  const completions = new Map<string, Extract<StreamMessage, { type: 'goal_completed' }>>();
  for (const message of messages) {
    if (message.type === 'goal_completed' && !message.parentToolUseId)
      completions.set(message.uuid, message);
  }
  for (const { goal, afterMessageId } of completions.values()) {
    if (goal.status !== 'complete') continue;
    const completedAt = goal.updatedAt * 1000;
    const startedAt = goal.createdAt * 1000;
    let target: Extract<TranscriptTimelineItem, { type: 'message' }> | undefined;
    let latest = -Infinity;
    for (const item of items) {
      if (item.type !== 'message' || item.message.type !== 'assistant'
        || item.message.streaming || item.message.parentToolUseId || item.message.sourceProvider) continue;
      if (afterMessageId) {
        if (item.message.uuid === afterMessageId) target = item;
        continue;
      }
      const at = item.message.createdAt;
      if (typeof at !== 'number' || at < startedAt || at > completedAt || at < latest) continue;
      if (!getMessageContentBlocks(item.message).some(isTextBlock)) continue;
      target = item;
      latest = at;
    }
    if (target) {
      (target.completedGoals ??= []).push(goal);
      target.assistantPresentation = 'answer';
    }
  }
}
