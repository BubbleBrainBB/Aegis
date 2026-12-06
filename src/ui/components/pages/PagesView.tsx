import { useEffect, useMemo, useState } from 'react';
import type { PageInfo } from '../../../shared/pages';
import { ensurePagesLoaded, usePageStore } from '../../store/usePageStore';
import { copyPageLink, removePageWithConfirm } from '../../utils/page-actions';
import { pageAncestors } from '../../utils/page-tree';
import { FileText, Link, MoreHorizontal, Pin, Plus, Trash2 } from '../icons';
import { MainSheet } from '../MainSheet';
import './pages.css';
import { PageEditor } from './PageEditor';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../ui/dropdown-menu';

const CRUMB = 'no-drag min-w-0 max-w-[30%] flex-shrink truncate text-[length:inherit] font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]';
const MENU_ITEM = 'gap-2 py-1.5 pl-2 pr-3 text-[13px] text-[var(--text-secondary)]';
const MENU_ICON = { className: 'h-4 w-4 flex-shrink-0 text-[var(--text-muted)]', strokeWidth: 1.6 };

/** The Pages section: the person's own documents, one open at a time. */
export function PagesView() {
  const pages = usePageStore((state) => state.pages);
  const loaded = usePageStore((state) => state.loaded);
  const activePageId = usePageStore((state) => state.activePageId);
  const open = usePageStore((state) => state.open);
  const page = useMemo(() => pages.find((entry) => entry.id === activePageId) ?? null, [pages, activePageId]);
  const ancestors = useMemo(() => (page ? pageAncestors(pages, page.id) : []), [pages, page]);
  /** Where the open page puts its own controls: beside the page menu. */
  const [toolbarHost, setToolbarHost] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    ensurePagesLoaded();
  }, []);

  return (
    <MainSheet
      header={
        <div className="flex h-full min-w-0 flex-1 items-center justify-between gap-2 text-[13px]" data-pages-titlebar>
          <div className="flex min-w-0 items-center gap-2">
            {page ? (
              <>
                <button type="button" className={CRUMB} onClick={() => open(null)} data-pages-crumb>
                  Pages
                </button>
                {ancestors.map((ancestor) => (
                  <span key={ancestor.id} className="contents">
                    <span className="flex-shrink-0 text-[var(--text-muted)]" aria-hidden="true">/</span>
                    <button type="button" className={CRUMB} title={ancestor.title} onClick={() => open(ancestor.id)}>
                      {ancestor.title}
                    </button>
                  </span>
                ))}
                <span className="flex-shrink-0 text-[var(--text-muted)]" aria-hidden="true">/</span>
                <h1 className="min-w-0 flex-1 truncate font-medium text-[var(--text-primary)]" title={page.title} data-page-title-crumb>
                  {page.title}
                </h1>
              </>
            ) : (
              <h1 className="min-w-0 flex-1 truncate font-medium text-[var(--text-primary)]">Pages</h1>
            )}
          </div>
          {page ? (
            <div className="flex flex-shrink-0 items-center gap-1">
              <div ref={setToolbarHost} className="flex items-center" />
              <PageMenu page={page} />
            </div>
          ) : null}
        </div>
      }
    >
      <div className="flex min-h-0 flex-1 flex-col" data-pages-view>
        {page ? <PageEditor key={page.id} page={page} pages={pages} toolbarHost={toolbarHost} /> : loaded ? <NoPageOpen /> : null}
      </div>
    </MainSheet>
  );
}

function PageMenu({ page }: { page: PageInfo }) {
  const setPinned = usePageStore((state) => state.setPinned);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Page actions"
          title="Page actions"
          data-page-menu
          className="no-drag inline-flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)] data-[popup-open]:bg-[var(--sidebar-item-hover)] data-[popup-open]:text-[var(--text-primary)]"
        >
          <MoreHorizontal className="h-4 w-4" strokeWidth={1.6} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6} className="min-w-[184px]">
        <DropdownMenuItem className={MENU_ITEM} data-page-action="pin" onSelect={() => void setPinned(page.id, !page.pinned)}>
          <Pin {...MENU_ICON} />
          {page.pinned ? 'Unpin' : 'Pin'}
        </DropdownMenuItem>
        <DropdownMenuItem className={MENU_ITEM} data-page-action="copy-link" onSelect={() => void copyPageLink(page)}>
          <Link {...MENU_ICON} />
          Copy link
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem className={`${MENU_ITEM} text-[var(--error)]`} data-page-action="delete" onSelect={() => void removePageWithConfirm(page)}>
          <Trash2 className="h-4 w-4 flex-shrink-0" strokeWidth={1.6} />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function NoPageOpen() {
  const create = usePageStore((state) => state.create);
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4" data-pages-empty>
      <FileText className="h-10 w-10 text-[var(--text-muted)]" strokeWidth={1.2} />
      <button
        type="button"
        onClick={() => void create()}
        className="no-drag inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--bg-secondary)] px-3 text-[13px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-tertiary)]"
      >
        <Plus className="h-3.5 w-3.5" />
        New Page
      </button>
    </div>
  );
}
