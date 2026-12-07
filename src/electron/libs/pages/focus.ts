// Which page a conversation has in front of it. The dock that floats over a
// page in the Pages view is a conversation about that page: its agent is told
// which page that is with every message, so "this page" means something.

import { PAGE_REPLY_TOOL, PAGE_UPDATE_TOOL, createPageLink, isPageId, pageToolNameOf } from '../../../shared/pages';
import { getPageStore } from './index';
import type { PageStore } from './store';

const focus = new Map<string, string>();
/** Pages a conversation was sent a comment on by the person, by conversation. */
const commentGrants = new Map<string, Set<string>>();

/** The page a conversation is open on; null when it is on none. */
export function setPageFocus(sessionId: string, pageId: string | null): void {
  if (pageId && isPageId(pageId)) focus.set(sessionId, pageId);
  else focus.delete(sessionId);
}

/** A draft became a conversation under another id: what it was open on goes with it. */
export function movePageFocus(fromSessionId: string, toSessionId: string): void {
  const pageId = focus.get(fromSessionId);
  if (!pageId) return;
  focus.delete(fromSessionId);
  focus.set(toSessionId, pageId);
}

/**
 * The person sent a conversation a comment on a page, for its agent to deal
 * with. Changing that page and replying on it then need no approval in that
 * conversation: the person asked for both, and a change still waits in the
 * page for them to accept or reject. Kept until the app quits.
 */
export function grantCommentWrites(sessionId: string, pageId: string): void {
  if (!isPageId(pageId)) return;
  const pages = commentGrants.get(sessionId) ?? new Set<string>();
  pages.add(pageId);
  commentGrants.set(sessionId, pages);
}

/** A draft became a conversation under another id: what it was granted goes with it. */
export function moveCommentGrants(fromSessionId: string, toSessionId: string): void {
  const pages = commentGrants.get(fromSessionId);
  if (!pages) return;
  commentGrants.delete(fromSessionId);
  const kept = commentGrants.get(toSessionId) ?? new Set<string>();
  for (const pageId of pages) kept.add(pageId);
  commentGrants.set(toSessionId, kept);
}

/**
 * Whether a page tool call may go ahead without asking: a change to, or a
 * reply on, a page the conversation was sent a comment on. Making a page, or
 * writing on any other one, still asks.
 */
export function isGrantedCommentWrite(sessionId: string | null | undefined, toolName: unknown, input: unknown): boolean {
  const pages = sessionId ? commentGrants.get(sessionId) : undefined;
  if (!pages) return false;
  const card = record(input);
  const call = record(card?.toolCall);
  const tool = pageToolNameOf(toolName) ?? pageToolNameOf(card?.toolName) ?? pageToolNameOf(call?.name);
  if (tool !== PAGE_UPDATE_TOOL && tool !== PAGE_REPLY_TOOL) return false;
  // The tool's own arguments, or, for agents that ask with a card of their own, the arguments in it.
  const args = [card, record(call?.rawInput), record(card?.rawInput), record(card?.arguments), record(card?.toolInput)];
  return args.some((entry) => typeof entry?.pageId === 'string' && pages.has(entry.pageId));
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

export function forgetPageFocus(sessionId: string): void {
  focus.delete(sessionId);
  commentGrants.delete(sessionId);
}

/**
 * The per-turn <page_context> block: the page the message was written beside.
 * Facts only; the page tools carry the rules. Empty for a conversation that
 * is on no page, or whose page is gone. `store` is for tests.
 */
export function pageContextText(sessionId: string | null | undefined, store?: PageStore): string {
  const pageId = sessionId ? focus.get(sessionId) : undefined;
  if (!pageId) return '';
  let page;
  try {
    page = (store ?? getPageStore()).read(pageId);
  } catch {
    return '';
  }
  if (!page) return '';
  const lines = [
    `Open: page ${JSON.stringify(page.title)} (pageId ${page.id}, revision ${page.revision}, ${createPageLink(page.id)}), one of the user's Aegis pages. The user wrote this message beside it: "this page", "the page", "the document" and "here" mean it.`,
    'Read it with page_read before you answer about it or change it with page_update.',
  ];
  return `\n\n<page_context>\n${lines.join('\n')}\n</page_context>`;
}
