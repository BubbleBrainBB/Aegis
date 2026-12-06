// Which page a conversation has in front of it. The dock that floats over a
// page in the Pages view is a conversation about that page: its agent is told
// which page that is with every message, so "this page" means something.

import { createPageLink, isPageId } from '../../../shared/pages';
import { getPageStore } from './index';
import type { PageStore } from './store';

const focus = new Map<string, string>();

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

export function forgetPageFocus(sessionId: string): void {
  focus.delete(sessionId);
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
