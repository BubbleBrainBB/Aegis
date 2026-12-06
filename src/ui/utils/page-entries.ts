import { PAGE_CREATE_TOOL, PAGE_UPDATE_TOOL, isPageId, pageToolNameOf } from '../../shared/pages';
import type { StreamMessage } from '../types';
import { getMessageContentBlocks, normalizeToolUseBlock } from './message-content';
import type { ToolResultBlock } from './workstream';

/** What a turn did to one page: made it, or changed it. */
export interface PageTurnChange {
  pageId: string;
  created: boolean;
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => (part && typeof part === 'object' && (part as { type?: unknown }).type === 'text' ? String((part as { text?: unknown }).text ?? '') : ''))
    .join('');
}

/**
 * Pages written by the tool calls in a turn's messages, in the order it last
 * touched them: the turn's result, shown at its end. A call that failed, or
 * that only read, is none.
 */
export function pageChangesInMessages(messages: StreamMessage[], results: Map<string, ToolResultBlock>): PageTurnChange[] {
  const order: PageTurnChange[] = [];
  for (const message of messages) {
    if (message.type !== 'assistant') continue;
    for (const block of getMessageContentBlocks(message)) {
      const use = normalizeToolUseBlock(block);
      const tool = use ? pageToolNameOf(use.name) : null;
      if (!use || (tool !== PAGE_CREATE_TOOL && tool !== PAGE_UPDATE_TOOL)) continue;
      const result = results.get(use.id);
      if (!result || result.is_error) continue;
      // An update names its page; a new page's id is in what the tool answered.
      const given = (use.input as { pageId?: unknown } | undefined)?.pageId;
      const pageId = tool === PAGE_UPDATE_TOOL ? given : /\bpageId (pg_[0-9a-f]{12})\b/.exec(resultText(result.content))?.[1];
      if (!isPageId(pageId)) continue;
      const at = order.findIndex((entry) => entry.pageId === pageId);
      const entry = at >= 0 ? order.splice(at, 1)[0] : { pageId, created: false };
      if (tool === PAGE_CREATE_TOOL) entry.created = true;
      order.push(entry);
    }
  }
  return order;
}
