import * as sessions from '../../session-store';
import { endIndexAfterTopLevelCount, startIndexForTopLevelCount } from '../page-boundaries';
import type {
  SessionHistorySource,
  UnifiedHistoryPage,
  UnifiedSessionRecord,
} from '../types';

function encodeCursor(offset: number): string {
  return String(offset);
}

function decodeCursor(cursor: string): number {
  const parsed = Number(cursor);
  return Number.isFinite(parsed) ? parsed : 0;
}

function getRenderableMessages(session: UnifiedSessionRecord, previewCommands = session.source === 'codex_local') {
  return sessions.getSessionHistory(session.id, previewCommands).filter((message) => message.type !== 'stream_event');
}

export class AegisDbHistorySource implements SessionHistorySource {
  readonly kind = 'aegis' as const;

  // Page budgets count only top-level messages; hidden subagent (Task)
  // messages ride along with their slice so a chatty Task can't fill a page
  // with rows the transcript never renders. See page-boundaries.ts.
  async loadLatest(session: UnifiedSessionRecord, limit: number): Promise<UnifiedHistoryPage> {
    const safeLimit = Math.max(1, limit);
    const fastPage = sessions.getRenderableMessagesPageFast(session.id, safeLimit, undefined, session.source === 'codex_local');
    if (fastPage) return fastPage;

    const messages = getRenderableMessages(session);
    const start = startIndexForTopLevelCount(messages, messages.length, safeLimit);
    return {
      messages: messages.slice(start),
      cursor: start > 0 ? encodeCursor(start) : null,
      hasMore: start > 0,
    };
  }

  async loadBefore(session: UnifiedSessionRecord, cursor: string, limit: number): Promise<UnifiedHistoryPage> {
    const offset = Math.max(0, decodeCursor(cursor));
    const safeLimit = Math.max(1, limit);
    const fastPage = sessions.getRenderableMessagesPageFast(session.id, safeLimit, offset, session.source === 'codex_local');
    if (fastPage) return fastPage;

    const messages = getRenderableMessages(session);
    const start = startIndexForTopLevelCount(messages, offset, safeLimit);
    return {
      messages: messages.slice(start, offset),
      cursor: start > 0 ? encodeCursor(start) : null,
      hasMore: start > 0,
    };
  }

  async loadAround(
    session: UnifiedSessionRecord,
    anchorCreatedAt: number,
    before: number,
    after: number
  ): Promise<UnifiedHistoryPage> {
    const messages = getRenderableMessages(session);
    const anchorIndex = messages.findIndex((message) => message.createdAt === anchorCreatedAt);
    if (anchorIndex === -1) {
      throw new Error('Target message not found in session history.');
    }

    const safeBefore = Math.max(0, before);
    const safeAfter = Math.max(0, after);
    const start = startIndexForTopLevelCount(messages, anchorIndex, safeBefore);
    const end = endIndexAfterTopLevelCount(messages, anchorIndex + 1, safeAfter);

    return {
      messages: messages.slice(start, end),
      cursor: start > 0 ? encodeCursor(start) : null,
      hasMore: start > 0,
    };
  }

  async loadAll(session: UnifiedSessionRecord) {
    return getRenderableMessages(session, false);
  }

  async loadUserPrompts(session: UnifiedSessionRecord) {
    return sessions.getSessionHistoryByTypes(session.id, ['user_prompt']);
  }

  async loadOutlineMessages(session: UnifiedSessionRecord) {
    return sessions.getSessionHistoryByTypes(session.id, ['user_prompt', 'assistant']);
  }
}
