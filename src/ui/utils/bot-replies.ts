import { mainBotReportTitles } from '../../shared/main-bot';
import type { ReportTask, StreamMessage } from '../../shared/types';
import { getMessageContentBlocks } from './message-content';
import type { TranscriptTimelineItem } from './transcript-timeline';

export interface BotReply {
  at?: number;
  sources: ReportTask[];
  showSources: boolean;
}

type Turn = {
  at?: number;
  sources: ReportTask[];
  prompt?: number;
  firstRow?: number;
  lastText?: BotReply;
  work: number[];
};

/**
 * Pin the signature to the prompt, which survives the transition from an idle
 * footer through live work (including prose) to a committed answer. The
 * projection can reorder work relative to a result, so resolve ownership by
 * original message index, not by the last visible row.
 */
export function botReplies(
  messages: StreamMessage[],
  items: TranscriptTimelineItem[],
  main: boolean,
  running = false,
  fallbackTime?: number,
) {
  const rows = new Map<number, BotReply>();
  const after = new Map<number, BotReply>();
  const before = new Map<number, BotReply>();
  const work = new Set<number>();
  const turns = new Set<Turn>();
  const owners: Turn[] = [];
  let turn: Turn = { sources: [], work: [] };
  let ended = false;
  for (const [index, m] of messages.entries()) {
    if (!m || m.parentToolUseId) continue;
    if (m.type === 'user_prompt') {
      const delivery = main && !m.steer && m.workflowPrompt === 'follow-up' && mainBotReportTitles(m.prompt);
      turn = { at: m.startedAt ?? m.createdAt, sources: delivery ? (m.reportTasks ?? []) : [], work: [] };
      ended = false;
    } else if (m.type === 'result' || (m.type === 'system' && m.subtype === 'context_refreshed')) {
      turn = { sources: [], work: [] };
      ended = true;
    } else {
      if (index === 0 && main && m.reportTasks) turn.sources = m.reportTasks;
      if (
        m.type === 'assistant' ||
        (m.type === 'system' && (m.subtype === 'init' || m.subtype === 'background_task_ended'))
      ) {
        turn.at ??= m.createdAt;
        if (m.type === 'assistant' || m.subtype === 'background_task_ended' || m.selfStarted) ended = false;
      }
    }
    owners[index] = turn;
  }
  for (const [index, item] of items.entries()) {
    const owner = owners[item.type === 'work' ? item.group.originalIndices[0] : item.originalIndex];
    if (!owner) continue;
    if (item.type === 'work') {
      owner.work.push(index);
      owner.firstRow ??= index;
      continue;
    }
    const m = item.message;
    if (
      m.type === 'user_prompt' ||
      (m.type === 'system' && m.subtype === 'init' && m.selfStarted && owner.prompt === undefined)
    )
      owner.prompt = index;
    if (
      m.type !== 'assistant' ||
      m.parentToolUseId ||
      !getMessageContentBlocks(m).some((block) => block.type === 'text' && block.text?.trim())
    )
      continue;
    owner.firstRow ??= index;
    const row: BotReply = {
      at: owner.at ?? m.createdAt,
      sources: owner.sources,
      showSources: item.assistantPresentation === 'answer' && !m.streaming && owner.sources.length > 0,
    };
    if (owner.lastText) owner.lastText.showSources = false;
    owner.lastText = row;
    rows.set(index, row);
    turns.add(owner);
  }

  // A cancelled or failed attempt without prose has no permanent signature.
  if (running && !ended) turns.add(turn);
  let pending: BotReply | undefined;
  for (const owner of turns) {
    const header = { at: owner.at ?? fallbackTime, sources: owner.sources, showSources: false };
    if (owner.prompt !== undefined) after.set(owner.prompt, header);
    else if (owner.firstRow !== undefined) before.set(owner.firstRow, header);
    else pending = header;
    for (const index of owner.work) work.add(index);
  }
  return { rows, before, after, work, pending, ended, activeAnswer: Boolean(turn.lastText), sources: turn.sources };
}
