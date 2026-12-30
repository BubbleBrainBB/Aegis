// Pages: the person's own documents. They belong to no project and no
// conversation; every agent reads and edits them through the same tools.

/** What a list shows of a page: everything but its text. */
export interface PageInfo {
  id: string;
  title: string;
  /** The page it sits under; null at the top. */
  parentId: string | null;
  pinned: boolean;
  /** Goes up by one with every change of the title or the text. */
  revision: number;
  /** Who made the last change: an agent's provider id, or null for the person. */
  editedBy: string | null;
  /** An agent changed the text and the person has not yet accepted or rejected it. */
  reviewing: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface PageDocument extends PageInfo {
  /** Markdown. */
  content: string;
  /**
   * While an agent's changes wait for the person: the text from before them,
   * and the agent. What is to review is how `content` differs from it.
   */
  review: { content: string; by: string } | null;
}

/** A state a page was in before a change by someone else. */
export interface PageHistoryEntry {
  pageId: string;
  revision: number;
  title: string;
  editedBy: string | null;
  /** When the page was put into this state. */
  at: number;
}

export interface PageEarlierState extends PageHistoryEntry {
  content: string;
}

export interface PageDraft {
  title?: string;
  content?: string;
  parentId?: string | null;
}

export interface PagePatch {
  title?: string;
  content?: string;
  pinned?: boolean;
  parentId?: string | null;
  /** The revision the change was made from; a page changed since is not overwritten. */
  expectedRevision?: number;
  /**
   * For a page under review, from the person's editor: the text they have
   * accepted so far, or null once nothing is left to review. The editor
   * follows the review as they type, so it says where it stands.
   */
  review?: string | null;
  /** Provider restored by undoing a saved rejection, together with its text and review base. */
  undoReviewBy?: string;
}

/** One replacement in a page's text: `find` must occur exactly once. */
export interface PageEdit {
  find: string;
  replace: string;
}

/** One thing said in a comment thread. */
export interface PageCommentMessage {
  id: string;
  /** An agent's provider id, or null for the person. */
  author: string | null;
  text: string;
  at: number;
}

/** A thread of comments on a passage of a page. */
export interface PageComment {
  id: string;
  pageId: string;
  /** The passage it is about, as it read when the comment was made. */
  quote: string;
  /** The text right before the passage, which tells one occurrence of it from another. */
  prefix: string;
  /** When the person resolved it; null while it is open. */
  resolvedAt: number | null;
  createdAt: number;
  messages: PageCommentMessage[];
}

export interface PageCommentDraft {
  quote: string;
  prefix?: string;
  text: string;
}

export type PageResult<T> = ({ ok: true } & T) | { ok: false; error: string; conflict?: PageDocument };

export interface PageSearchHit extends PageInfo {
  /** The text around the first match; empty when only the title matched. */
  snippet: string;
}

/** How a page starts, for a card that shows it at a glance. */
export interface PagePreview {
  id: string;
  /** The first lines of the page's Markdown. */
  opening: string;
}

export const PAGE_LIMITS = {
  title: 200,
  /** Characters of a page's text its preview is made from. */
  preview: 1200,
  /** Characters of Markdown in one page. */
  content: 1_000_000,
  /** Earlier states kept of one page. */
  history: 50,
  searchHits: 30,
  /** Characters of a passage a comment quotes, and of the text kept before it. */
  commentQuote: 2000,
  commentPrefix: 80,
  /** Characters in one comment or reply. */
  commentText: 8000,
} as const;

export const UNTITLED_PAGE = 'Untitled';

/** Who a page's change is put down to when the main bot made it: the bot, not the agent it runs on. */
export const PAGE_EDITOR_MAIN_BOT = 'aegis';

/** A title as it is kept: one line, trimmed, never empty. */
export function pageTitleOf(value: unknown): string {
  const title = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, PAGE_LIMITS.title) : '';
  return title || UNTITLED_PAGE;
}

const PAGE_ID = /^pg_[0-9a-f]{12}$/;

export function isPageId(value: unknown): value is string {
  return typeof value === 'string' && PAGE_ID.test(value);
}

/** The link an agent writes to point at a page: `[Title](aegis://pages/<id>)`. */
export function createPageLink(pageId: string): string {
  if (!isPageId(pageId)) throw new Error('Invalid page ID.');
  return `aegis://pages/${pageId}`;
}

export function parsePageLink(value: string): string | null {
  // Match the entire value: a link only ever points at a page.
  const match = /^aegis:\/\/pages\/([^/?#]+)$/.exec(value);
  return match && isPageId(match[1]) ? match[1] : null;
}

/**
 * A page's text after a list of replacements, applied in order. Each `find`
 * must occur exactly once in the text as it stands then, so an edit never
 * lands somewhere its author did not look at.
 */
export function applyPageEdits(content: string, edits: readonly PageEdit[]): { ok: true; content: string } | { ok: false; error: string } {
  let text = content;
  for (const [index, edit] of edits.entries()) {
    const label = edits.length > 1 ? `Edit ${index + 1}` : 'The edit';
    if (!edit || typeof edit.find !== 'string' || typeof edit.replace !== 'string') return { ok: false, error: `${label} needs "find" and "replace" strings.` };
    if (!edit.find) return { ok: false, error: `${label} has an empty "find".` };
    const first = text.indexOf(edit.find);
    if (first < 0) return { ok: false, error: `${label}: "find" is not in the page. Read the page again and copy the text exactly.` };
    if (text.indexOf(edit.find, first + 1) >= 0) return { ok: false, error: `${label}: "find" occurs more than once. Include more of the surrounding text so it is unique.` };
    text = text.slice(0, first) + edit.replace + text.slice(first + edit.find.length);
  }
  return { ok: true, content: text };
}

const COMMENT_ID = /^cm_[0-9a-f]{12}$/;

export function isPageCommentId(value: unknown): value is string {
  return typeof value === 'string' && COMMENT_ID.test(value);
}

/**
 * Where a commented passage is in a page's text now: the occurrence whose
 * preceding text agrees best with what stood before it when the comment was
 * made. Null when the passage is no longer there.
 */
export function locatePageQuote(content: string, quote: string, prefix = ''): { from: number; to: number } | null {
  if (!quote) return null;
  let best = -1;
  let bestAgreement = -1;
  for (let at = content.indexOf(quote); at >= 0; at = content.indexOf(quote, at + 1)) {
    let agreement = 0;
    while (agreement < prefix.length && agreement < at && content[at - 1 - agreement] === prefix[prefix.length - 1 - agreement]) agreement++;
    if (agreement > bestAgreement) {
      best = at;
      bestAgreement = agreement;
    }
    if (agreement === prefix.length) break;
  }
  return best < 0 ? null : { from: best, to: best + quote.length };
}

/** Words in a page, counting each CJK character as one. */
export function countPageWords(content: string): number {
  const cjk = content.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu)?.length ?? 0;
  const words = content
    .replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu, ' ')
    .match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu)?.length ?? 0;
  return cjk + words;
}

// ---- The tools agents reach pages through ----

export const PAGE_LIST_TOOL = 'page_list';
export const PAGE_READ_TOOL = 'page_read';
export const PAGE_CREATE_TOOL = 'page_create';
export const PAGE_UPDATE_TOOL = 'page_update';
export const PAGE_COMMENTS_TOOL = 'page_comments';
export const PAGE_REPLY_TOOL = 'page_reply';
export const PAGE_TOOL_NAMES = [PAGE_LIST_TOOL, PAGE_READ_TOOL, PAGE_CREATE_TOOL, PAGE_UPDATE_TOOL, PAGE_COMMENTS_TOOL, PAGE_REPLY_TOOL] as const;
export type PageToolName = (typeof PAGE_TOOL_NAMES)[number];

/**
 * The bare page tool a provider's tool name refers to: bare, or namespaced by
 * one of Aegis's own MCP servers (`mcp__aegis-sessions__page_read`,
 * `aegis-widgets_page_read`). Another server's look-alike is not ours.
 */
export function pageToolNameOf(name: unknown): PageToolName | null {
  if (typeof name !== 'string') return null;
  const normalized = name.trim().toLowerCase();
  for (const tool of PAGE_TOOL_NAMES) {
    if (normalized === tool) return tool;
    if (!normalized.endsWith(tool)) continue;
    const prefix = normalized.slice(0, -tool.length);
    if (/^(?:mcp\s*:\s*)?(?:mcp_+)?aegis[-_][a-z]+(?:\s*(?:__|[-_./:])\s*)$/.test(prefix)) return tool;
  }
  return null;
}

/** Tools that only look at pages: they need no one's approval. */
export function isPageReadTool(name: unknown): boolean {
  const tool = pageToolNameOf(name);
  return tool === PAGE_LIST_TOOL || tool === PAGE_READ_TOOL || tool === PAGE_COMMENTS_TOOL;
}

/** Tools that make or change a page, or answer on one: a write, approved like any other. */
export function isPageWriteTool(name: unknown): boolean {
  return pageToolNameOf(name) !== null && !isPageReadTool(name);
}

/** How an approval card words an agent's page write ("Claude Code wants to change a page"). */
export function pageWriteAction(name: unknown): string | null {
  if (!isPageWriteTool(name)) return null;
  const tool = pageToolNameOf(name);
  if (tool === PAGE_CREATE_TOOL) return 'wants to create a page';
  if (tool === PAGE_REPLY_TOOL) return 'wants to reply to a comment';
  return 'wants to change a page';
}

/** What "don't ask again" covers for a page write: the tool, on any page. */
export function pageWriteScope(name: unknown): string | null {
  if (!isPageWriteTool(name)) return null;
  const tool = pageToolNameOf(name);
  if (tool === PAGE_CREATE_TOOL) return 'Every new page, in this task';
  if (tool === PAGE_REPLY_TOOL) return 'Every reply to a comment, in this task';
  return 'Every change to a page, in this task';
}
