import type { ToolApprovalReview, ToolCommandAction } from './types';

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** Copy display fields only. The original shell command remains on the parent tool. */
export function normalizeCommandActions(value: unknown): ToolCommandAction[] {
  const actions: ToolCommandAction[] = [];
  if (!Array.isArray(value)) return actions;
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const command = text(item.command);
    const path = text(item.path);
    const name = text(item.name);
    const query = text(item.query);
    if (item.type === 'read' && (name || path)) actions.push({ type: 'read', name, path, command });
    else if (item.type === 'search') actions.push({ type: 'search', query, path, command });
    else if (item.type === 'listFiles' || item.type === 'list_files') actions.push({ type: 'listFiles', path, command });
    else if (command) actions.push({ type: 'unknown', command });
  }
  return actions;
}

/** The same review can arrive independently and on both ends of the call. */
export function mergeApprovalReviews(itemId: string, ...sources: unknown[]): ToolApprovalReview[] {
  const reviews = new Map<string, ToolApprovalReview>();
  for (const source of sources) {
    if (!Array.isArray(source)) continue;
    for (const [index, item] of source.entries()) {
      if (!item || (item.status !== 'denied' && item.status !== 'timedOut')) continue;
      const id = text(item.id) ?? text(item.reviewId) ?? `${itemId}:${index}`;
      const reason = text(item.reason) ?? text(item.rationale) ?? reviews.get(id)?.reason;
      reviews.set(id, { id, status: item.status, reason });
    }
  }
  return [...reviews.values()];
}
