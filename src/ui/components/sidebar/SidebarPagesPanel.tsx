import { memo, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import type { PageInfo, PageSearchHit } from '../../../shared/pages';
import { ensurePagesLoaded, usePageStore } from '../../store/usePageStore';
import { pageTreeRows, type PageTreeRow } from '../../utils/page-tree';
import { CappedScrollbar } from '../CappedScrollbar';
import { ChevronDown, ChevronRight, FileText, Link, MoreHorizontal, Pin, Plus, Search, SquarePen, Trash2, X } from '../icons';
import { copyPageLink, removePageWithConfirm } from '../../utils/page-actions';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../ui/dropdown-menu';

const ROW = 'group/page no-drag relative flex h-7 cursor-pointer items-center gap-2 rounded-md pr-1 text-[13px] transition-colors duration-150 focus-visible:outline-none';
const ROW_ON = 'bg-[var(--sidebar-item-active)] text-[var(--text-primary)]';
const ROW_OFF = 'text-[var(--text-primary)] hover:bg-[var(--sidebar-item-hover)] focus-visible:bg-[var(--sidebar-item-hover)]';
const HEADING = 'flex items-center pb-1.5 pl-4 pr-2 pt-5 text-[13px] font-medium text-[var(--text-secondary)]';
const ROW_BUTTON =
  'no-drag inline-flex h-[22px] w-[22px] flex-shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] outline-none transition-opacity hover:bg-[var(--sidebar-item-active)] hover:text-[var(--text-primary)] focus-visible:opacity-100';
const MENU_ITEM = 'gap-2 py-1.5 pl-2 pr-3 text-[13px] text-[var(--text-secondary)]';
const MENU_ICON = { className: 'h-4 w-4 flex-shrink-0 text-[var(--text-muted)]', strokeWidth: 1.6 };
/** How far each level of the tree steps in. */
const INDENT_PX = 14;
/** What a dragged page travels as. */
const PAGE_DRAG_TYPE = 'application/x-aegis-page';
/** The drop target that is no page: the top of the tree. */
const TOP = 'top';

/** Dragging a page in the tree: which one, and what it is over. */
interface PageDrag {
  draggingId: string | null;
  /** A page id, or `TOP`. */
  over: string | null;
  /** Whether the dragged page may go under a page (not under itself or its own subpages, nor where it already is). */
  accepts: (targetId: string) => boolean;
  start: (pageId: string, event: DragEvent) => void;
  end: () => void;
  hover: (target: string | null) => void;
  drop: (target: string) => void;
}

/** The sidebar while Pages is open: the page tree in place of the task list. */
export function SidebarPagesPanel() {
  const pages = usePageStore((state) => state.pages);
  const activePageId = usePageStore((state) => state.activePageId);
  const collapsed = usePageStore((state) => state.collapsed);
  const create = usePageStore((state) => state.create);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<PageSearchHit[] | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    ensurePagesLoaded();
  }, []);

  const rows = useMemo(() => pageTreeRows(pages, new Set(collapsed)), [pages, collapsed]);

  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const drag = useMemo<PageDrag>(() => {
    const dragged = pages.find((page) => page.id === draggingId) ?? null;
    // The dragged page and everything under it.
    const own = new Set<string>(draggingId ? [draggingId] : []);
    for (let grew = true; grew; ) {
      grew = false;
      for (const page of pages) {
        if (page.parentId && own.has(page.parentId) && !own.has(page.id)) {
          own.add(page.id);
          grew = true;
        }
      }
    }
    const accepts = (targetId: string) => Boolean(dragged) && (targetId === TOP ? dragged!.parentId !== null : !own.has(targetId) && dragged!.parentId !== targetId);
    return {
      draggingId,
      over,
      accepts,
      start: (pageId, event) => {
        event.dataTransfer.setData(PAGE_DRAG_TYPE, pageId);
        event.dataTransfer.effectAllowed = 'move';
        setDraggingId(pageId);
      },
      end: () => {
        setDraggingId(null);
        setOver(null);
      },
      hover: setOver,
      drop: (target) => {
        const pageId = draggingId;
        setDraggingId(null);
        setOver(null);
        if (!pageId || !accepts(target)) return;
        void usePageStore
          .getState()
          .move(pageId, target === TOP ? null : target)
          .then((refusal) => {
            if (refusal) toast.error(refusal);
          });
      },
    };
  }, [draggingId, over, pages]);
  /** What makes an element a place to drop the dragged page. */
  const dropHere = (target: string) => ({
    onDragOver: (event: DragEvent) => {
      if (!drag.accepts(target)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      if (drag.over !== target) drag.hover(target);
    },
    onDragLeave: () => {
      if (drag.over === target) drag.hover(null);
    },
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      drag.drop(target);
    },
  });
  const pinned = useMemo(() => pages.filter((page) => page.pinned), [pages]);

  const wanted = query.trim();
  useEffect(() => {
    if (!searching || !wanted) {
      setHits(null);
      return;
    }
    let stale = false;
    const timer = window.setTimeout(() => {
      void window.electron.pages
        .search(wanted)
        .then((found) => {
          if (!stale) setHits(found);
        })
        .catch(() => {
          if (!stale) setHits([]);
        });
    }, 120);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
    // Pages change under a search too: an agent's edit can add or remove a hit.
  }, [searching, wanted, pages]);

  const closeSearch = () => {
    setSearching(false);
    setQuery('');
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-pages-panel>
      <div className="flex items-center justify-between pb-1 pl-3.5 pr-2 pt-2.5">
        <div className="aegis-sidebar-brand font-semibold leading-none tracking-[-0.02em] text-[var(--text-primary)]">Pages</div>
      </div>

      <div className="flex flex-col gap-0.5 px-2 pt-2">
        <NavRow icon={<SquarePen className="h-[15px] w-[15px]" />} label="New Page" onClick={() => void create()} />
        {searching ? (
          <div className="flex h-7 items-center gap-2 rounded-md bg-[var(--sidebar-item-hover)] px-2" data-pages-search>
            <span className="flex h-4 w-4 flex-shrink-0 items-center justify-center text-[var(--text-muted)]">
              <Search className="h-[15px] w-[15px]" />
            </span>
            <input
              autoFocus
              value={query}
              placeholder="Search"
              aria-label="Search pages"
              spellCheck={false}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  closeSearch();
                }
              }}
              className="no-drag min-w-0 flex-1 bg-transparent text-[13px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
            />
            <button type="button" aria-label="Close search" title="Close search" onClick={closeSearch} className={ROW_BUTTON}>
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <NavRow icon={<Search className="h-[15px] w-[15px]" />} label="Search" onClick={() => setSearching(true)} />
        )}
      </div>

      <div className="relative min-h-0 flex-1">
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-x-4 top-0 z-10 h-px bg-[var(--border)] transition-opacity duration-150 ${scrolled ? 'opacity-100' : 'opacity-0'}`}
        />
        <div
          ref={scrollRef}
          onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 0)}
          className="sidebar-scrollbar h-full overflow-y-auto overflow-x-hidden pb-2"
          data-sidebar-scroll-region
        >
          {searching && wanted ? (
            <div className="space-y-0.5 px-2 pr-4 pt-3" data-pages-hits>
              {hits?.map((hit) => (
                <SearchHitRow key={hit.id} hit={hit} active={hit.id === activePageId} />
              ))}
              {hits && !hits.length ? <div className="px-2 py-1 text-[13px] text-[var(--text-muted)]">No pages found</div> : null}
            </div>
          ) : (
            <>
              {pinned.length ? (
                <>
                  <div className={HEADING}>Pinned</div>
                  <div className="space-y-0.5 pl-2 pr-4" data-pages-pinned>
                    {pinned.map((page) => (
                      <PageRow key={page.id} page={page} active={page.id === activePageId} />
                    ))}
                  </div>
                </>
              ) : null}
              <div className={`group/all ${HEADING} ${drag.over === TOP ? 'rounded-md bg-[var(--sidebar-item-hover)]' : ''}`} data-pages-top data-drop-over={drag.over === TOP || undefined} {...dropHere(TOP)}>
                <span className="min-w-0 flex-1">All pages</span>
                <button
                  type="button"
                  aria-label="New page"
                  title="New page"
                  onClick={() => void create()}
                  className={`${ROW_BUTTON} -my-1 mr-2 group-hover/all:opacity-100 ${pages.length ? 'opacity-0' : ''}`}
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="space-y-0.5 pl-2 pr-4" data-pages-tree>
                {rows.map((row) => (
                  <PageRow key={row.page.id} page={row.page} active={row.page.id === activePageId} tree={row} drag={drag} drop={dropHere(row.page.id)} />
                ))}
              </div>
            </>
          )}
        </div>
        <CappedScrollbar scrollRef={scrollRef} />
      </div>
    </div>
  );
}

function NavRow({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={(event) => {
        onClick();
        event.currentTarget.blur();
      }}
      className="no-drag flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]"
    >
      <span className="flex h-4 w-4 items-center justify-center text-[var(--text-muted)]">{icon}</span>
      <span className="min-w-0 flex-1 truncate text-[13px] font-normal">{label}</span>
    </button>
  );
}

/** A page in the list. In the tree it steps in by its depth, folds its subpages, and can be given one. */
const PageRow = memo(function PageRow({
  page,
  active,
  tree,
  drag,
  drop,
}: {
  page: PageInfo;
  active: boolean;
  tree?: PageTreeRow;
  /** In the tree: the row can be dragged onto another page, and pages dropped on it. */
  drag?: PageDrag;
  drop?: { onDragOver: (event: DragEvent) => void; onDragLeave: () => void; onDrop: (event: DragEvent) => void };
}) {
  const open = usePageStore((state) => state.open);
  const create = usePageStore((state) => state.create);
  const setPinned = usePageStore((state) => state.setPinned);
  const toggleCollapsed = usePageStore((state) => state.toggleCollapsed);
  const [menuOpen, setMenuOpen] = useState(false);
  // Out of the row until wanted, so a long title has the whole width.
  const actions = menuOpen ? 'flex' : 'hidden group-hover/page:flex group-focus-within/page:flex';

  return (
    <div
      role="button"
      tabIndex={0}
      data-page-id={page.id}
      data-page-depth={tree?.depth}
      aria-current={active ? 'page' : undefined}
      title={page.title}
      onClick={() => open(page.id)}
      onKeyDown={(event) => {
        if (event.target === event.currentTarget && event.key === 'Enter') open(page.id);
      }}
      draggable={Boolean(drag)}
      onDragStart={drag ? (event) => drag.start(page.id, event) : undefined}
      onDragEnd={drag?.end}
      {...drop}
      data-drop-over={drag?.over === page.id || undefined}
      className={`${ROW} ${active ? ROW_ON : ROW_OFF} ${drag?.over === page.id ? 'ring-1 ring-inset ring-[var(--accent)]' : ''} ${drag?.draggingId === page.id ? 'opacity-50' : ''}`}
      style={{ paddingLeft: 8 + (tree?.depth ?? 0) * INDENT_PX }}
    >
      {tree?.hasChildren ? (
        <button
          type="button"
          aria-label={tree.collapsed ? 'Show subpages' : 'Hide subpages'}
          aria-expanded={!tree.collapsed}
          data-page-fold
          onClick={(event) => {
            event.stopPropagation();
            toggleCollapsed(page.id);
          }}
          className="no-drag -mx-0.5 flex h-5 w-5 flex-shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--sidebar-item-active)] hover:text-[var(--text-primary)]"
        >
          {tree.collapsed ? <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.8} /> : <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.8} />}
        </button>
      ) : (
        <span className="flex h-4 w-4 flex-shrink-0 items-center justify-center text-[var(--text-muted)]">
          <FileText className="h-[15px] w-[15px]" strokeWidth={1.5} />
        </span>
      )}
      <span className="min-w-0 flex-1 truncate">{page.title}</span>
      <span className={`${actions} flex-shrink-0 items-center gap-0.5`}>
      {tree ? (
        <button
          type="button"
          aria-label="New subpage"
          title="New subpage"
          data-page-add
          onClick={(event) => {
            event.stopPropagation();
            void create(page.id);
          }}
          className={ROW_BUTTON}
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      ) : null}
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="Page actions"
            title="Page actions"
            data-page-row-menu
            onClick={(event) => event.stopPropagation()}
            className={ROW_BUTTON}
          >
            <MoreHorizontal className="h-3.5 w-3.5" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" sideOffset={6} className="min-w-[184px]">
          <DropdownMenuItem className={MENU_ITEM} onSelect={() => void setPinned(page.id, !page.pinned)}>
            <Pin {...MENU_ICON} />
            {page.pinned ? 'Unpin' : 'Pin'}
          </DropdownMenuItem>
          <DropdownMenuItem className={MENU_ITEM} onSelect={() => void copyPageLink(page)}>
            <Link {...MENU_ICON} />
            Copy link
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem className={`${MENU_ITEM} text-[var(--error)]`} onSelect={() => void removePageWithConfirm(page)}>
            <Trash2 className="h-4 w-4 flex-shrink-0" strokeWidth={1.6} />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      </span>
    </div>
  );
});

function SearchHitRow({ hit, active }: { hit: PageSearchHit; active: boolean }) {
  const open = usePageStore((state) => state.open);
  return (
    <div
      role="button"
      tabIndex={0}
      data-page-hit={hit.id}
      aria-current={active ? 'page' : undefined}
      onClick={() => open(hit.id)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') open(hit.id);
      }}
      className={`no-drag cursor-pointer rounded-md px-2 py-1.5 transition-colors duration-150 focus-visible:outline-none ${active ? ROW_ON : ROW_OFF}`}
    >
      <div className="truncate text-[13px]">{hit.title}</div>
      {hit.snippet ? <div className="mt-0.5 line-clamp-2 text-[12px] leading-[1.4] text-[var(--text-muted)]">{hit.snippet}</div> : null}
    </div>
  );
}
