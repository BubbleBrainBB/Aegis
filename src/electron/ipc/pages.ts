import { publishingImage, validateCards, writeCards } from '../libs/pages/publishing';
import { registerTemplateAgent } from '../libs/pages/template-agent';
import { BrowserWindow, dialog } from 'electron';
import { promises as fs } from 'node:fs';
import { ipcMainHandle } from '../util';
import { ensurePageFile, getPageStore, removePageFiles } from '../libs/pages';
import { grantCommentWrites, setPageFocus } from '../libs/pages/focus';
import type { PageComment, PageCommentDraft, PageDocument, PageDraft, PageEarlierState, PageHistoryEntry, PageInfo, PagePatch, PagePreview, PageResult, PageSearchHit } from '../../shared/pages';

const BAD_REQUEST = { ok: false as const, error: 'Bad request.' };
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** Pages for the windows. What the person writes is theirs: `editedBy` stays null. Changes are pushed as `pages.changed` server events. */
export function setupPagesIPC(): void {
  ipcMainHandle('pages-list', (): PageInfo[] => getPageStore().list());
  ipcMainHandle('pages-previews', (): PagePreview[] => getPageStore().previews());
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
  // The page a conversation floats over in the Pages view: its agent is told which.
  ipcMainHandle('page-focus', (_event, sessionId: string, pageId: string | null): void => {
    if (text(sessionId)) setPageFocus(sessionId, typeof pageId === 'string' ? pageId : null);
  });
  // The person sent this conversation a comment on the page: its agent changes the page and replies there without asking.
  ipcMainHandle('page-comment-grant', (_event, sessionId: string, pageId: string): void => {
    if (text(sessionId) && text(pageId)) grantCommentWrites(sessionId, pageId);
  });
  ipcMainHandle('page-publishing-image', (_event, url: string) => publishingImage(url));
  registerTemplateAgent();
  ipcMainHandle('page-export-cards', async (event, title: string, cards: Uint8Array[]) => {
    validateCards(cards);
    const owner = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = { title: 'Export RedNote images', properties: ['openDirectory', 'createDirectory'] };
    const picked = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
    if (picked.canceled || !picked.filePaths[0]) return null;
    return writeCards(picked.filePaths[0], title, cards);
  });
  // Saves a page as a Markdown file where the person says.
  ipcMainHandle('page-export', async (event, pageId: string): Promise<{ ok: boolean; path?: string; error?: string }> => {
    const page = text(pageId) ? getPageStore().read(pageId) : null;
    if (!page) return { ok: false, error: 'There is no such page.' };
    const owner = BrowserWindow.fromWebContents(event.sender);
    const name = page.title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Untitled';
    const options = { defaultPath: `${name}.md`, filters: [{ name: 'Markdown', extensions: ['md'] }] };
    const picked = owner ? await dialog.showSaveDialog(owner, options) : await dialog.showSaveDialog(options);
    if (picked.canceled || !picked.filePath) return { ok: false };
    try {
      await fs.writeFile(picked.filePath, page.content, 'utf8');
      return { ok: true, path: picked.filePath };
    } catch (failure) {
      return { ok: false, error: failure instanceof Error ? failure.message : String(failure) };
    }
  });
  ipcMainHandle('pages-search', (_event, query: string): PageSearchHit[] => (text(query) ? getPageStore().search(query) : []));
}
