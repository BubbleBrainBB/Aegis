// Pages on the phone: the list, and a page's Markdown in pieces small enough for
// one message through the relay.
import type { PageDocument, PageInfo, PagePreview } from "../pages";
import type { RemotePageChunk, RemotePageSummary } from "./protocol";

/** Characters of Markdown in one `page.read` answer; JSON escaping can at most double it. */
export const PAGE_CHUNK_CHARS = 48_000;
/** Pages the list sends: more than anyone keeps, fewer than a message holds. */
const LIST_LIMIT = 500;
const OPENING_CHARS = 160;

/** Pinned first, then the ones changed last. */
export function pageSummaries(pages: PageInfo[], previews: PagePreview[]): RemotePageSummary[] {
  const openings = new Map(previews.map((p) => [p.id, p.opening]));
  return [...pages]
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt)
    .slice(0, LIST_LIMIT)
    .map((p) => ({
      id: p.id,
      title: p.title,
      parentId: p.parentId,
      pinned: p.pinned,
      editedBy: p.editedBy,
      updatedAt: p.updatedAt,
      opening: (openings.get(p.id) ?? "").slice(0, OPENING_CHARS),
    }));
}

/** The page from `offset`, never splitting a character that takes two UTF-16 units. */
export function pageChunk(page: PageDocument, offset: number): RemotePageChunk {
  const text = page.content;
  const start = Math.min(offset, text.length);
  let end = Math.min(text.length, start + PAGE_CHUNK_CHARS);
  const last = text.charCodeAt(end - 1);
  if (end < text.length && last >= 0xd800 && last <= 0xdbff) end -= 1;
  return {
    id: page.id,
    title: page.title,
    parentId: page.parentId,
    editedBy: page.editedBy,
    updatedAt: page.updatedAt,
    reviewing: page.reviewing,
    content: text.slice(start, end),
    total: text.length,
    done: end >= text.length,
  };
}
