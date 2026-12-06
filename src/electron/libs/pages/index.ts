// Pages in the app: one store in the profile folder, made on first use. The
// renderer reaches it over IPC and agents through the page tools; both see
// each other's changes through `pages.changed`.

import { app } from 'electron';
import Database from 'better-sqlite3';
import { existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isPageId } from '../../../shared/pages';
import { PageStore, type PageDb } from './store';

let store: PageStore | null = null;
let listener: (pageId: string) => void = () => {};

/** Who hears that a page changed: the main process tells every window. */
export function setPagesChangedListener(next: (pageId: string) => void): void {
  listener = next;
}

export function getPageStore(): PageStore {
  if (store) return store;
  const file = join(app.getPath('userData'), 'pages', 'pages.db');
  mkdirSync(dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  store = new PageStore(db as unknown as PageDb, {
    changed: (pageId) => {
      try {
        listener(pageId);
      } catch (failure) {
        console.error('[pages] could not tell the windows that a page changed:', failure);
      }
    },
  });
  return store;
}

/** The folder that holds what pages keep as files: the images and videos put into them. */
export function pageFilesRoot(): string {
  const root = join(app.getPath('userData'), 'pages', 'files');
  mkdirSync(root, { recursive: true });
  // As the file system names it: the checks that keep media inside this
  // folder compare real paths, and the profile may be reached through a link.
  return realpathSync(root);
}

/**
 * Where a page's pasted media goes. The Markdown editor saves media beside a
 * Markdown file, in `<name>.assets/`; a page's text is not a file, so each
 * page has an empty one to stand for it. Null for anything that is not a page id.
 */
export function ensurePageFile(pageId: string): { cwd: string; filePath: string } | null {
  if (!isPageId(pageId)) return null;
  const cwd = pageFilesRoot();
  const filePath = join(cwd, `${pageId}.md`);
  if (!existsSync(filePath)) writeFileSync(filePath, '');
  return { cwd, filePath };
}

/** A removed page takes its media along. */
export function removePageFiles(pageId: string): void {
  if (!isPageId(pageId)) return;
  const cwd = pageFilesRoot();
  try {
    rmSync(join(cwd, `${pageId}.md`), { force: true });
    rmSync(join(cwd, `${pageId}.assets`), { recursive: true, force: true });
  } catch (failure) {
    console.error('[pages] could not remove the files of a page:', failure);
  }
}
