import { ipcMainHandle } from '../util';
import { ensurePageFile, getPageStore, removePageFiles } from '../libs/pages';
import type { PageComment, PageCommentDraft, PageDocument, PageDraft, PageEarlierState, PageHistoryEntry, PageInfo, PagePatch, PageResult, PageSearchHit } from '../../shared/pages';

const BAD_REQUEST = { ok: false as const, error: 'Bad request.' };
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** Pages for the windows. What the person writes is theirs: `editedBy` stays null. Changes are pushed as `pages.changed` server events. */
export function setupPagesIPC(): void {
  ipcMainHandle('pages-list', (): PageInfo[] => getPageStore().list());
  ipcMainHandle('page-read', (_event, pageId: string): PageDocument | null => (text(pageId) ? getPageStore().read(pageId) : null));
  ipcMainHandle('page-create', (_event, draft?: PageDraft): PageResult<{ page: PageDocument }> =>
    draft === undefined || record(draft) ? getPageStore().create(draft ?? {}, null) : BAD_REQUEST);
  ipcMainHandle('page-update', (_event, pageId: string, patch: PagePatch): PageResult<{ page: PageDocument }> =>
    text(pageId) && record(patch) ? getPageStore().update(pageId, patch, null) : BAD_REQUEST);
  ipcMainHandle('page-remove', (_event, pageId: string): PageResult<Record<never, never>> => {
    if (!text(pageId)) return BAD_REQUEST;
    const result = getPageStore().remove(pageId);
    if (result.ok) removePageFiles(pageId);
    return result;
  });
  ipcMainHandle('page-files', (_event, pageId: string): { cwd: string; filePath: string } | null => (text(pageId) ? ensurePageFile(pageId) : null));
  ipcMainHandle('page-history', (_event, pageId: string): PageHistoryEntry[] => (text(pageId) ? getPageStore().history(pageId) : []));
  ipcMainHandle('page-earlier', (_event, pageId: string, revision: number): PageEarlierState | null =>
    text(pageId) && Number.isInteger(revision) ? getPageStore().earlier(pageId, revision) : null);
  ipcMainHandle('page-restore', (_event, pageId: string, revision: number): PageResult<{ page: PageDocument }> =>
    text(pageId) && Number.isInteger(revision) ? getPageStore().restore(pageId, revision) : BAD_REQUEST);
  // Comments the person makes are theirs (author null); agents reply through their tools.
  ipcMainHandle('page-comments', (_event, pageId: string): PageComment[] => (text(pageId) ? getPageStore().comments(pageId) : []));
  ipcMainHandle('page-comment-add', (_event, pageId: string, draft: PageCommentDraft): PageResult<{ comment: PageComment }> =>
    text(pageId) && record(draft) ? getPageStore().addComment(pageId, draft, null) : BAD_REQUEST);
  ipcMainHandle('page-comment-reply', (_event, commentId: string, body: string): PageResult<{ comment: PageComment }> =>
    text(commentId) && typeof body === 'string' ? getPageStore().replyToComment(commentId, body, null) : BAD_REQUEST);
  ipcMainHandle('page-comment-resolve', (_event, commentId: string, resolved: boolean): PageResult<{ comment: PageComment }> =>
    text(commentId) ? getPageStore().resolveComment(commentId, resolved === true) : BAD_REQUEST);
  ipcMainHandle('page-comment-remove', (_event, commentId: string): PageResult<Record<never, never>> =>
    text(commentId) ? getPageStore().removeComment(commentId) : BAD_REQUEST);
  ipcMainHandle('pages-search', (_event, query: string): PageSearchHit[] => (text(query) ? getPageStore().search(query) : []));
}
