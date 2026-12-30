// What Aegis keeps of pages: one row per page (its title, its Markdown, where
// it sits in the tree) and the states a page was in before someone else
// changed it, so an agent's edit can always be looked at and taken back.

import { randomUUID } from 'node:crypto';
import {
  PAGE_LIMITS,
  applyPageEdits,
  isPageCommentId,
  isPageId,
  pageTitleOf,
  type PageComment,
  type PageCommentDraft,
  type PageCommentMessage,
  type PageDocument,
  type PageDraft,
  type PageEarlierState,
  type PageHistoryEntry,
  type PageEdit,
  type PageInfo,
  type PagePatch,
  type PagePreview,
  type PageResult,
  type PageSearchHit,
} from '../../../shared/pages';
import { hasPageReview, rebaseReview } from '../../../shared/page-review';

export interface PageDb {
  exec(sql: string): unknown;
  prepare(sql: string): {
    run(...params: unknown[]): { changes: number | bigint; lastInsertRowid?: number | bigint };
    get(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
  };
}

export interface PageStoreOptions {
  now?: () => number;
  id?: () => string;
  commentId?: () => string;
  /** Called after every change that a list or an open page shows. */
  changed?: (pageId: string) => void;
}

type PageRow = {
  id: string;
  title: string;
  content?: string;
  parent_id: string | null;
  pinned: number;
  revision: number;
  edited_by: string | null;
  /** The text before the agent's changes that wait for the person; null when none do. */
  review_content?: string | null;
  review_by?: string | null;
  created_at: number;
  updated_at: number;
};

// Older versions can have a pending base whose only differences are cosmetic.
// Check those rows without loading the bodies of pages with no review.
const INFO_COLUMNS = 'id, title, parent_id, pinned, revision, edited_by, review_content, CASE WHEN review_content IS NOT NULL THEN content END AS content, created_at, updated_at';

function infoFromRow(row: PageRow): PageInfo {
  return {
    id: row.id,
    title: row.title,
    parentId: row.parent_id,
    pinned: row.pinned === 1,
    revision: row.revision,
    editedBy: row.edited_by || null,
    reviewing: typeof row.review_content === 'string' && hasPageReview(row.review_content, row.content ?? ''),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function documentFromRow(row: PageRow): PageDocument {
  const info = infoFromRow(row);
  return {
    ...info,
    content: row.content ?? '',
    review: info.reviewing ? { content: row.review_content!, by: row.review_by || 'agent' } : null,
  };
}

const CONFLICT = 'REVISION_CONFLICT: the page changed since you read it. Read it again, redo your change on the latest text, and retry. Nothing was saved.';
const MISSING = 'There is no such page.';

/** The text around the query as a whole where the page has it, or else around its longest word. */
function snippetOf(content: string, query: string, terms: readonly string[]): string {
  const lower = content.toLowerCase();
  let at = lower.indexOf(query);
  for (const term of [...terms].sort((a, b) => b.length - a.length)) {
    if (at >= 0) break;
    at = lower.indexOf(term);
  }
  if (at < 0) return '';
  const start = Math.max(0, at - 60);
  const end = Math.min(content.length, at + 140);
  return `${start > 0 ? '…' : ''}${content.slice(start, end).replace(/\s+/g, ' ').trim()}${end < content.length ? '…' : ''}`;
}

export class PageStore {
  private readonly now: () => number;
  private readonly newId: () => string;
  /** Twelve hex characters, for a comment (`cm_`) or one message of it (`cmm_`). */
  private readonly newCommentId: () => string;
  private readonly changed: (pageId: string) => void;

  constructor(
    private readonly db: PageDb,
    options: PageStoreOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.newId = options.id ?? (() => `pg_${randomUUID().replace(/-/g, '').slice(0, 12)}`);
    this.newCommentId = options.commentId ?? (() => randomUUID().replace(/-/g, '').slice(0, 12));
    this.changed = options.changed ?? (() => {});
    db.exec(`CREATE TABLE IF NOT EXISTS pages (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      parent_id TEXT,
      pinned INTEGER NOT NULL DEFAULT 0,
      revision INTEGER NOT NULL DEFAULT 1,
      edited_by TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`);
    db.exec(`CREATE TABLE IF NOT EXISTS page_history (
      page_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      edited_by TEXT,
      at INTEGER NOT NULL,
      PRIMARY KEY (page_id, revision)
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS pages_by_parent ON pages(parent_id)');
    db.exec(`CREATE TABLE IF NOT EXISTS page_comments (
      id TEXT PRIMARY KEY,
      page_id TEXT NOT NULL,
      quote TEXT NOT NULL,
      prefix TEXT NOT NULL DEFAULT '',
      resolved_at INTEGER,
      created_at INTEGER NOT NULL
    )`);
    db.exec(`CREATE TABLE IF NOT EXISTS page_comment_messages (
      id TEXT PRIMARY KEY,
      comment_id TEXT NOT NULL,
      author TEXT,
      body TEXT NOT NULL,
      at INTEGER NOT NULL
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS page_comments_by_page ON page_comments(page_id)');
    db.exec('CREATE INDEX IF NOT EXISTS page_comment_messages_by_comment ON page_comment_messages(comment_id)');
    const columns = new Set((db.prepare('PRAGMA table_info(pages)').all() as Array<{ name: string }>).map((column) => column.name));
    if (!columns.has('review_content')) db.exec('ALTER TABLE pages ADD COLUMN review_content TEXT');
    if (!columns.has('review_by')) db.exec('ALTER TABLE pages ADD COLUMN review_by TEXT');
  }

  /** Every page, oldest first, without its text. */
  list(): PageInfo[] {
    return (this.db.prepare(`SELECT ${INFO_COLUMNS} FROM pages ORDER BY created_at ASC, id ASC`).all() as PageRow[]).map(infoFromRow);
  }

  /** How every page starts: whole lines from the top of its text. */
  previews(): PagePreview[] {
    const rows = this.db.prepare('SELECT id, substr(content, 1, ?) AS opening, length(content) AS size FROM pages').all(PAGE_LIMITS.preview) as Array<{ id: string; opening: string | null; size: number | null }>;
    return rows.map((row) => {
      const opening = row.opening ?? '';
      // Text that goes on is cut after its last whole line, so no Markdown is left half written.
      const cut = (row.size ?? 0) > opening.length ? opening.lastIndexOf('\n') : -1;
      return { id: row.id, opening: cut > 0 ? opening.slice(0, cut) : opening };
    });
  }

  read(id: string): PageDocument | null {
    if (!isPageId(id)) return null;
    const row = this.db.prepare('SELECT * FROM pages WHERE id = ?').get(id) as PageRow | undefined;
    return row ? documentFromRow(row) : null;
  }

  create(draft: PageDraft = {}, editedBy: string | null = null): PageResult<{ page: PageDocument }> {
    const content = typeof draft.content === 'string' ? draft.content : '';
    if (content.length > PAGE_LIMITS.content) return { ok: false, error: `A page holds at most ${PAGE_LIMITS.content.toLocaleString('en-US')} characters.` };
    const parentId = draft.parentId ?? null;
    if (parentId !== null && !this.read(parentId)) return { ok: false, error: 'The parent page does not exist.' };
    const at = this.now();
    const id = this.newId();
    this.db
      .prepare('INSERT INTO pages (id, title, content, parent_id, pinned, revision, edited_by, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 1, ?, ?, ?)')
      .run(id, pageTitleOf(draft.title), content, parentId, editedBy, at, at);
    this.changed(id);
    return { ok: true, page: this.read(id)! };
  }

  /**
   * Changes a page. A new title or text makes a new revision; pinning,
   * moving and accepting an agent's changes do not. With `expectedRevision`, a page changed since is left as
   * it is and comes back as `conflict`.
   */
  update(id: string, patch: PagePatch, editedBy: string | null = null): PageResult<{ page: PageDocument }> {
    const current = this.read(id);
    if (!current) return { ok: false, error: MISSING };
    if (patch.expectedRevision !== undefined && patch.expectedRevision !== current.revision) return { ok: false, error: CONFLICT, conflict: current };

    const title = patch.title === undefined ? current.title : pageTitleOf(patch.title);
    const content = typeof patch.content === 'string' ? patch.content : current.content;
    if (content.length > PAGE_LIMITS.content) return { ok: false, error: `A page holds at most ${PAGE_LIMITS.content.toLocaleString('en-US')} characters.` };
    const pinned = typeof patch.pinned === 'boolean' ? patch.pinned : current.pinned;
    const parentId = patch.parentId === undefined ? current.parentId : patch.parentId;
    if (parentId !== current.parentId) {
      const refusal = this.moveRefusal(id, parentId);
      if (refusal) return { ok: false, error: refusal };
    }

    // The person's editor says where a review stands; anyone else's write is worked out here.
    let review = current.review;
    // Undo can bring back a rejected change after the rejection was saved.
    // Only a versioned text edit from the person's editor may reopen it.
    const undoBy = content !== current.content && patch.expectedRevision === current.revision
      && typeof patch.undoReviewBy === 'string' ? patch.undoReviewBy : null;
    const by = current.review?.by ?? undoBy;
    if (editedBy === null && patch.review !== undefined && by) {
      if (patch.review !== null && (typeof patch.review !== 'string' || patch.review.length > PAGE_LIMITS.content)) return { ok: false, error: 'Bad request.' };
      review = patch.review === null ? null : { content: patch.review, by };
    } else if (content !== current.content) {
      review = this.reviewAfter(current, content, editedBy);
    }

    if (review && !hasPageReview(review.content, content)) review = null;
    const written = title !== current.title || content !== current.content;
    const placed = pinned !== current.pinned || parentId !== current.parentId;
    const reviewed = (review?.content ?? null) !== (current.review?.content ?? null) || (review?.by ?? null) !== (current.review?.by ?? null);
    if (!written && !placed && !reviewed) return { ok: true, page: current };

    this.db.exec('BEGIN');
    try {
      if (written) {
        // The state before someone else's change stays readable. The person
        // typing on makes no history; an agent's write always does.
        if (editedBy !== null || current.editedBy !== editedBy) this.keep(current);
        this.db
          .prepare('UPDATE pages SET title = ?, content = ?, pinned = ?, parent_id = ?, revision = revision + 1, edited_by = ?, review_content = ?, review_by = ?, updated_at = ? WHERE id = ?')
          .run(title, content, pinned ? 1 : 0, parentId, editedBy, review?.content ?? null, review?.by ?? null, this.now(), id);
      } else {
        this.db
          .prepare('UPDATE pages SET pinned = ?, parent_id = ?, review_content = ?, review_by = ? WHERE id = ?')
          .run(pinned ? 1 : 0, parentId, review?.content ?? null, review?.by ?? null, id);
      }
      this.db.exec('COMMIT');
    } catch (failure) {
      this.db.exec('ROLLBACK');
      throw failure;
    }
    this.changed(id);
    return { ok: true, page: this.read(id)! };
  }

  /** Replacements in a page's text, each of a passage that occurs exactly once. */
  edit(id: string, edits: readonly PageEdit[], options: { expectedRevision?: number; title?: string } = {}, editedBy: string | null = null): PageResult<{ page: PageDocument }> {
    const current = this.read(id);
    if (!current) return { ok: false, error: MISSING };
    if (options.expectedRevision !== undefined && options.expectedRevision !== current.revision) return { ok: false, error: CONFLICT, conflict: current };
    const applied = applyPageEdits(current.content, edits);
    if (!applied.ok) return applied;
    return this.update(id, { content: applied.content, title: options.title, expectedRevision: current.revision }, editedBy);
  }

  /** Puts a page back into an earlier state. What it holds now is kept, so this can be undone the same way. */
  restore(id: string, revision: number): PageResult<{ page: PageDocument }> {
    const current = this.read(id);
    if (!current) return { ok: false, error: MISSING };
    const earlier = this.earlier(id, revision);
    if (!earlier) return { ok: false, error: 'That version is no longer kept.' };
    if (earlier.title === current.title && earlier.content === current.content) return { ok: true, page: current };
    this.db.exec('BEGIN');
    try {
      this.keep(current);
      this.db
        .prepare('UPDATE pages SET title = ?, content = ?, revision = revision + 1, edited_by = NULL, review_content = NULL, review_by = NULL, updated_at = ? WHERE id = ?')
        .run(earlier.title, earlier.content, this.now(), id);
      this.db.exec('COMMIT');
    } catch (failure) {
      this.db.exec('ROLLBACK');
      throw failure;
    }
    this.changed(id);
    return { ok: true, page: this.read(id)! };
  }

  /** Removes a page. The pages under it move up to where it was. */
  remove(id: string): PageResult<Record<never, never>> {
    const current = this.read(id);
    if (!current) return { ok: false, error: MISSING };
    this.db.exec('BEGIN');
    try {
      this.db.prepare('UPDATE pages SET parent_id = ? WHERE parent_id = ?').run(current.parentId, id);
      this.db.prepare('DELETE FROM page_history WHERE page_id = ?').run(id);
      this.db.prepare('DELETE FROM page_comment_messages WHERE comment_id IN (SELECT id FROM page_comments WHERE page_id = ?)').run(id);
      this.db.prepare('DELETE FROM page_comments WHERE page_id = ?').run(id);
      this.db.prepare('DELETE FROM pages WHERE id = ?').run(id);
      this.db.exec('COMMIT');
    } catch (failure) {
      this.db.exec('ROLLBACK');
      throw failure;
    }
    this.changed(id);
    return { ok: true };
  }

  // ---- Comments ----

  /** A page's comment threads, oldest first, each with what was said in it. */
  comments(pageId: string): PageComment[] {
    type Row = { id: string; page_id: string; quote: string; prefix: string; resolved_at: number | null; created_at: number };
    type MessageRow = { id: string; comment_id: string; author: string | null; body: string; at: number };
    const threads = this.db.prepare('SELECT * FROM page_comments WHERE page_id = ? ORDER BY created_at ASC, id ASC').all(pageId) as Row[];
    if (!threads.length) return [];
    const said = this.db
      .prepare('SELECT m.* FROM page_comment_messages m JOIN page_comments c ON c.id = m.comment_id WHERE c.page_id = ? ORDER BY m.at ASC, m.rowid ASC')
      .all(pageId) as MessageRow[];
    const byThread = new Map<string, PageCommentMessage[]>();
    for (const row of said) byThread.set(row.comment_id, [...(byThread.get(row.comment_id) ?? []), { id: row.id, author: row.author || null, text: row.body, at: row.at }]);
    return threads.map((row) => ({
      id: row.id,
      pageId: row.page_id,
      quote: row.quote,
      prefix: row.prefix,
      resolvedAt: row.resolved_at,
      createdAt: row.created_at,
      messages: byThread.get(row.id) ?? [],
    }));
  }

  comment(commentId: string): PageComment | null {
    if (!isPageCommentId(commentId)) return null;
    const row = this.db.prepare('SELECT page_id FROM page_comments WHERE id = ?').get(commentId) as { page_id: string } | undefined;
    return row ? (this.comments(row.page_id).find((thread) => thread.id === commentId) ?? null) : null;
  }

  /** Starts a thread on a passage of a page. */
  addComment(pageId: string, draft: PageCommentDraft, author: string | null = null): PageResult<{ comment: PageComment }> {
    if (!this.read(pageId)) return { ok: false, error: MISSING };
    const quote = typeof draft?.quote === 'string' ? draft.quote.slice(0, PAGE_LIMITS.commentQuote) : '';
    const text = typeof draft?.text === 'string' ? draft.text.trim().slice(0, PAGE_LIMITS.commentText) : '';
    if (!quote.trim()) return { ok: false, error: 'A comment needs the passage it is about.' };
    if (!text) return { ok: false, error: 'A comment needs some text.' };
    const prefix = typeof draft.prefix === 'string' ? draft.prefix.slice(-PAGE_LIMITS.commentPrefix) : '';
    const id = `cm_${this.newCommentId()}`;
    const at = this.now();
    this.db.exec('BEGIN');
    try {
      this.db.prepare('INSERT INTO page_comments (id, page_id, quote, prefix, resolved_at, created_at) VALUES (?, ?, ?, ?, NULL, ?)').run(id, pageId, quote, prefix, at);
      this.db.prepare('INSERT INTO page_comment_messages (id, comment_id, author, body, at) VALUES (?, ?, ?, ?, ?)').run(`cmm_${this.newCommentId()}`, id, author, text, at);
      this.db.exec('COMMIT');
    } catch (failure) {
      this.db.exec('ROLLBACK');
      throw failure;
    }
    this.changed(pageId);
    return { ok: true, comment: this.comment(id)! };
  }

  /** Says something in a thread. An agent's reply leaves resolving to the person. */
  replyToComment(commentId: string, text: string, author: string | null = null): PageResult<{ comment: PageComment }> {
    const thread = this.comment(commentId);
    if (!thread) return { ok: false, error: 'There is no such comment.' };
    const body = typeof text === 'string' ? text.trim().slice(0, PAGE_LIMITS.commentText) : '';
    if (!body) return { ok: false, error: 'A reply needs some text.' };
    this.db.prepare('INSERT INTO page_comment_messages (id, comment_id, author, body, at) VALUES (?, ?, ?, ?, ?)').run(`cmm_${this.newCommentId()}`, commentId, author, body, this.now());
    this.changed(thread.pageId);
    return { ok: true, comment: this.comment(commentId)! };
  }

  /** Resolves a thread, or opens it again. */
  resolveComment(commentId: string, resolved: boolean): PageResult<{ comment: PageComment }> {
    const thread = this.comment(commentId);
    if (!thread) return { ok: false, error: 'There is no such comment.' };
    if (Boolean(thread.resolvedAt) === resolved) return { ok: true, comment: thread };
    this.db.prepare('UPDATE page_comments SET resolved_at = ? WHERE id = ?').run(resolved ? this.now() : null, commentId);
    this.changed(thread.pageId);
    return { ok: true, comment: this.comment(commentId)! };
  }

  removeComment(commentId: string): PageResult<Record<never, never>> {
    const thread = this.comment(commentId);
    if (!thread) return { ok: false, error: 'There is no such comment.' };
    this.db.prepare('DELETE FROM page_comment_messages WHERE comment_id = ?').run(commentId);
    this.db.prepare('DELETE FROM page_comments WHERE id = ?').run(commentId);
    this.changed(thread.pageId);
    return { ok: true };
  }

  /** Pages whose title or text holds every word of the query; title matches first, then the latest. */
  search(query: string): PageSearchHit[] {
    const terms = [...new Set(query.toLowerCase().split(/\s+/).filter(Boolean))].slice(0, 8);
    if (!terms.length) return [];
    const like = (term: string) => `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const where = terms.map(() => "(title LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\')").join(' AND ');
    const rows = this.db.prepare(`SELECT * FROM pages WHERE ${where} ORDER BY updated_at DESC LIMIT 200`).all(...terms.flatMap((term) => [like(term), like(term)])) as PageRow[];
    const inTitle = (row: PageRow) => terms.every((term) => row.title.toLowerCase().includes(term));
    return rows
      .map((row, index) => ({ row, index, titled: inTitle(row) }))
      .sort((a, b) => Number(b.titled) - Number(a.titled) || a.index - b.index)
      .slice(0, PAGE_LIMITS.searchHits)
      .map(({ row }) => ({ ...infoFromRow(row), snippet: snippetOf(row.content ?? '', query.toLowerCase().trim().replace(/\s+/g, ' '), terms) }));
  }

  /** The states a page was in before someone else changed it, latest first, without their text. */
  history(id: string): PageHistoryEntry[] {
    type Row = { page_id: string; revision: number; title: string; edited_by: string | null; at: number };
    return (this.db.prepare('SELECT page_id, revision, title, edited_by, at FROM page_history WHERE page_id = ? ORDER BY revision DESC').all(id) as Row[]).map((row) => ({
      pageId: row.page_id,
      revision: row.revision,
      title: row.title,
      editedBy: row.edited_by || null,
      at: row.at,
    }));
  }

  /** One of those states, with its text. */
  earlier(id: string, revision: number): PageEarlierState | null {
    type Row = { page_id: string; revision: number; title: string; content: string; edited_by: string | null; at: number };
    const row = this.db.prepare('SELECT * FROM page_history WHERE page_id = ? AND revision = ?').get(id, revision) as Row | undefined;
    return row ? { pageId: row.page_id, revision: row.revision, title: row.title, content: row.content, editedBy: row.edited_by || null, at: row.at } : null;
  }

  /**
   * What is left to review once a page's text changes. An agent's write
   * starts a review from the text before it, or adds to the one under way.
   * The person's own edit is nothing to review: the base follows it, except
   * where it lands inside the agent's changes.
   */
  private reviewAfter(current: PageDocument, content: string, editedBy: string | null): { content: string; by: string } | null {
    let review: { content: string; by: string } | null;
    if (editedBy !== null) review = { content: current.review?.content ?? current.content, by: editedBy };
    else review = current.review ? { content: rebaseReview(current.review.content, current.content, content), by: current.review.by } : null;
    return review;
  }

  private keep(page: PageDocument): void {
    this.db
      .prepare('INSERT OR REPLACE INTO page_history (page_id, revision, title, content, edited_by, at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(page.id, page.revision, page.title, page.content, page.editedBy, page.updatedAt);
    this.db
      .prepare('DELETE FROM page_history WHERE page_id = ? AND revision NOT IN (SELECT revision FROM page_history WHERE page_id = ? ORDER BY revision DESC LIMIT ?)')
      .run(page.id, page.id, PAGE_LIMITS.history);
  }

  /** Why a page cannot go under another; null when it can. */
  private moveRefusal(id: string, parentId: string | null): string | null {
    if (parentId === null) return null;
    if (parentId === id) return 'A page cannot sit under itself.';
    const parents = new Map((this.db.prepare('SELECT id, parent_id FROM pages').all() as Array<{ id: string; parent_id: string | null }>).map((row) => [row.id, row.parent_id]));
    if (!parents.has(parentId)) return 'The parent page does not exist.';
    const seen = new Set<string>();
    for (let at: string | null = parentId; at; at = parents.get(at) ?? null) {
      if (at === id) return 'A page cannot sit under one of its own subpages.';
      if (seen.has(at)) break;
      seen.add(at);
    }
    return null;
  }
}
