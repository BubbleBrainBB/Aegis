import { isProposeFollowUpToolName, isStartSessionToolName } from '../../shared/follow-up';
import { isMainBotLookupToolName, isMainBotNoteWriteToolName, isMainBotTaskActionToolName, mainBotToolKind, parseMainBotTaskResult } from '../../shared/main-bot';
import { isRemoteSessionId, parseTaskReference } from '../../shared/session-links';
import { isReportStatusToolName } from '../../shared/turn-report';
import type { WorkstreamMessage } from './compaction';
import type { StreamMessage } from '../types';
import { getMessageContentBlocks, normalizeToolUseBlock } from './message-content';
import type { ToolResultBlock } from './workstream';

export interface FollowUpCall {
  toolUseId: string;
  input: unknown;
  resultText: string | null;
  failed: boolean;
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => (part && typeof part === 'object' && (part as { type?: unknown }).type === 'text' ? String((part as { text?: unknown }).text ?? '') : ''))
    .join('');
}

/**
 * The follow-up tasks a turn proposed, in order: suggestions for after the
 * work, shown at the end of the turn rather than where the call was made.
 */
export function followUpCallsInMessages(messages: StreamMessage[], results: Map<string, ToolResultBlock>): FollowUpCall[] {
  const calls: FollowUpCall[] = [];
  for (const message of messages) {
    if (message.type !== 'assistant') continue;
    for (const block of getMessageContentBlocks(message)) {
      const use = normalizeToolUseBlock(block);
      if (!use || !isProposeFollowUpToolName(use.name)) continue;
      const result = results.get(use.id);
      calls.push({
        toolUseId: use.id,
        input: use.input,
        resultText: result ? resultText(result.content) : null,
        failed: result?.is_error === true,
      });
    }
  }
  return calls;
}

export interface TaskCardCall extends FollowUpCall {
  toolName: string;
  /** Identifier of the assistant step/message that issued this call; calls sharing one ran in parallel. */
  stepKey?: string | number;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TASK_NUMBER_RE = /^#?(\d{1,9})$/;
const TASK_LOOKUP_ERROR_RE = /^(?:There is no task |Several tasks are called |"task" is required)/i;

function inputString(input: unknown, key: string): string {
  const value = input && typeof input === 'object' ? (input as Record<string, unknown>)[key] : null;
  return typeof value === 'string' ? value.trim() : '';
}

function parseTaskRefIdentity(ref: string): { sessionId: string | null; taskNumber: string | null; label: string } {
  if (!ref) return { sessionId: null, taskNumber: null, label: '' };
  const parsed = parseTaskReference(ref);
  if (parsed) return { sessionId: parsed.sessionId, taskNumber: null, label: parsed.label ?? '' };
  if (UUID_RE.test(ref) || isRemoteSessionId(ref)) return { sessionId: ref.toLowerCase(), taskNumber: null, label: '' };
  const numbered = TASK_NUMBER_RE.exec(ref);
  if (numbered) return { sessionId: null, taskNumber: `#${numbered[1]}`, label: '' };
  return { sessionId: null, taskNumber: null, label: '' };
}

type RetryMatchKind = 'target' | 'fallback' | null;

function matchMainBotRetry(failed: TaskCardCall, later: TaskCardCall): RetryMatchKind {
  if (later.failed || later.resultText === null) return null;
  // Calls emitted in the same assistant message ran in parallel (before the model
  // saw the failure), so a sibling call can never be a self-healing retry.
  if (failed.stepKey !== undefined && later.stepKey !== undefined && failed.stepKey === later.stepKey) return null;
  const kind = mainBotToolKind(failed.toolName);
  if (!kind || kind !== mainBotToolKind(later.toolName)) return null;

  if (kind === 'start') {
    const failedTitle = inputString(failed.input, 'title').toLowerCase();
    const laterTitle = inputString(later.input, 'title').toLowerCase();
    if (failedTitle && laterTitle && failedTitle === laterTitle) return 'fallback';
    const failedPrompt = inputString(failed.input, 'prompt');
    const laterPrompt = inputString(later.input, 'prompt');
    return failedPrompt && laterPrompt && failedPrompt === laterPrompt ? 'fallback' : null;
  }

  if (kind === 'wait') {
    const failedLabel = inputString(failed.input, 'label').toLowerCase();
    const laterLabel = inputString(later.input, 'label').toLowerCase();
    if (failedLabel && laterLabel && failedLabel === laterLabel) return 'fallback';
    const failedPr = inputString(failed.input, 'pr').toLowerCase();
    const laterPr = inputString(later.input, 'pr').toLowerCase();
    if (failedPr && laterPr && failedPr === laterPr) return 'fallback';
    const failedRun = inputString(failed.input, 'run').toLowerCase();
    const laterRun = inputString(later.input, 'run').toLowerCase();
    return failedRun && laterRun && failedRun === laterRun ? 'fallback' : null;
  }

  if (kind === 'unwait') {
    const failedWait = inputString(failed.input, 'wait').toLowerCase();
    const laterWait = inputString(later.input, 'wait').toLowerCase();
    return failedWait && laterWait && failedWait === laterWait ? 'target' : null;
  }

  // Task-targeted actions: message, stop, status, workflow.
  const failedTask = inputString(failed.input, 'task');
  const laterTask = inputString(later.input, 'task');
  const laterResult = parseMainBotTaskResult(later.resultText);
  const failedRef = parseTaskRefIdentity(failedTask);
  const laterRef = parseTaskRefIdentity(laterTask);
  const laterResultSid = laterResult.sessionId?.toLowerCase() ?? null;
  const laterResultNum = laterResult.id && TASK_NUMBER_RE.test(laterResult.id) ? `#${TASK_NUMBER_RE.exec(laterResult.id)![1]}` : null;

  // Conflicting explicit task identities can never be the same task.
  if (failedRef.sessionId && laterResultSid && failedRef.sessionId !== laterResultSid) return null;
  if (failedRef.taskNumber && laterResultNum && failedRef.taskNumber !== laterResultNum) return null;

  if (failedRef.sessionId && laterResultSid && failedRef.sessionId === laterResultSid) return 'target';
  if (failedRef.taskNumber && ((laterResultNum && failedRef.taskNumber === laterResultNum) || (laterRef.taskNumber && failedRef.taskNumber === laterRef.taskNumber))) {
    return 'target';
  }
  if (failedTask && laterTask && failedTask.toLowerCase() === laterTask.toLowerCase()) return 'target';
  if (failedTask && laterResult.title && failedTask.toLowerCase() === laterResult.title.toLowerCase()) return 'target';
  if (failedRef.label && laterResult.title && failedRef.label.toLowerCase() === laterResult.title.toLowerCase()) return 'target';

  // Payload fallback for message_task: only when the earlier call failed to
  // resolve a task reference (not a runtime/policy refusal on a real task).
  if (kind === 'message' && failed.resultText && TASK_LOOKUP_ERROR_RE.test(failed.resultText.trim())) {
    const failedMsg = inputString(failed.input, 'message');
    const laterMsg = inputString(later.input, 'message');
    if (failedMsg && laterMsg && failedMsg === laterMsg) return 'fallback';
  }

  return null;
}

/**
 * Failed main-bot task calls in a turn that were self-healed by a later
 * successful retry of the same action in a subsequent step of the same turn,
 * so the chat does not keep intermediate parameter/retry errors beside the
 * successful line.
 */
export function supersededMainBotFailedIds(calls: readonly TaskCardCall[]): Set<string> {
  const hidden = new Set<string>();
  const consumedFallback = new Set<number>();
  for (let i = 0; i < calls.length; i += 1) {
    const call = calls[i];
    if (!call.failed || !isMainBotTaskActionToolName(call.toolName)) continue;
    for (let j = i + 1; j < calls.length; j += 1) {
      const match = matchMainBotRetry(call, calls[j]);
      if (!match) continue;
      if (match === 'fallback') {
        if (consumedFallback.has(j)) continue;
        consumedFallback.add(j);
      }
      hidden.add(call.toolUseId);
      break;
    }
  }
  return hidden;
}

/**
 * The work a turn handed to sessions, in order: sessions it started
 * (start_session) and what the main bot did to tasks. Shown at the end of the
 * turn, after its answer: the answer says what was handed out, the rows under
 * it show how that work stands, and its result arrives right below them.
 */
export function taskCardCallsInMessages(messages: StreamMessage[], results: Map<string, ToolResultBlock>): TaskCardCall[] {
  const calls: TaskCardCall[] = [];
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (message.type !== 'assistant') continue;
    const stepKey = message.uuid || index;
    for (const block of getMessageContentBlocks(message)) {
      const use = normalizeToolUseBlock(block);
      if (!use || !(isStartSessionToolName(use.name) || isMainBotTaskActionToolName(use.name))) continue;
      const result = results.get(use.id);
      calls.push({
        toolUseId: use.id,
        toolName: use.name,
        stepKey,
        input: use.input,
        resultText: result ? resultText(result.content) : null,
        failed: result?.is_error === true,
      });
    }
  }
  const superseded = supersededMainBotFailedIds(calls);
  return superseded.size > 0 ? calls.filter((call) => !superseded.has(call.toolUseId)) : calls;
}

/**
 * Work in the main bot's conversation that a finished turn shows no trace row
 * for ("Worked for 8s"): thinking, looking tasks, projects or notes up,
 * keeping a note, and handing tasks out, for which the chat draws chips and
 * lines of its own. Its answer says what came of it, as in a chat with a
 * person. Anything else it did keeps the trace, and so does a lookup or a
 * note that failed, where the error can be read.
 */
export function isMainBotQuietWork(messages: readonly WorkstreamMessage[], results: Map<string, ToolResultBlock>): boolean {
  for (const message of messages) {
    if (message.type !== 'assistant') return false;
    for (const block of getMessageContentBlocks(message)) {
      const use = normalizeToolUseBlock(block);
      if (!use) continue;
      if (isMainBotTaskActionToolName(use.name) || isReportStatusToolName(use.name)) continue;
      if ((isMainBotLookupToolName(use.name) || isMainBotNoteWriteToolName(use.name)) && results.get(use.id)?.is_error !== true) continue;
      return false;
    }
  }
  return true;
}
