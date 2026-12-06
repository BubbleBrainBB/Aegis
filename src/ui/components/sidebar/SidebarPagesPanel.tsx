import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { PageInfo, PageSearchHit } from '../../../shared/pages';
import { ensurePagesLoaded, usePageStore } from '../../store/usePageStore';
import { recentPages } from '../../utils/page-tree';
import { CappedScrollbar } from '../CappedScrollbar';
import { FileText, Files, Search, SquarePen, X } from '../icons';
import { PageRowMenu } from '../pages/PageRowMenu';

const ROW = 'group/page no-drag relative flex h-7 cursor-pointer items-center gap-2 rounded-md pr-1 text-[13px] transition-colors duration-150 focus-visible:outline-none';
const ROW_ON = 'bg-[var(--sidebar-item-active)] text-[var(--text-primary)]';
const ROW_OFF = 'text-[var(--text-primary)] hover:bg-[var(--sidebar-item-hover)] focus-visible:bg-[var(--sidebar-item-hover)]';
const HEADING = 'flex items-center pb-1.5 pl-4 pr-2 pt-5 text-[13px] font-medium text-[var(--text-secondary)]';
const ROW_BUTTON =
  'no-drag inline-flex h-[22px] w-[22px] flex-shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] outline-none transition-opacity hover:bg-[var(--sidebar-item-active)] hover:text-[var(--text-primary)] focus-visible:opacity-100';

/**
 * The sidebar while Pages is open, in place of the task list: the way to all
 * pages, then the pinned ones and the ones worked on last. Which page sits
 * under which is shown, and changed, among all pages.
 */
export function SidebarPagesPanel() {
  const pages = usePageStore((state) => state.pages);
  const activePageId = usePageStore((state) => state.activePageId);
  const open = usePageStore((state) => state.open);
  const create = usePageStore((state) => state.create);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<PageSearchHit[] | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    ensurePagesLoaded();
  }, []);

  const pinned = useMemo(() => pages.filter((page) => page.pinned), [pages]);
  const recent = useMemo(() => recentPages(pages), [pages]);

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
        <NavRow icon={<Files className="h-[15px] w-[15px]" />} label="All Pages" active={activePageId === null} onClick={() => open(null)} />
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
              {recent.length ? (
                <>
                  <div className={HEADING}>Recent</div>
                  <div className="space-y-0.5 pl-2 pr-4" data-pages-recent>
                    {recent.map((page) => (
                      <PageRow key={page.id} page={page} active={page.id === activePageId} />
                    ))}
                  </div>
                </>
              ) : null}
            </>
          )}
        </div>
        <CappedScrollbar scrollRef={scrollRef} />
      </div>
    </div>
  );
}

function NavRow({ icon, label, active = false, onClick }: { icon: ReactNode; label: string; active?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      onClick={(event) => {
        onClick();
        event.currentTarget.blur();
      }}
      className={`no-drag flex h-7 w-full items-center gap-2 rounded-md px-2 text-left transition-colors duration-150 ${active ? 'bg-[var(--sidebar-item-active)] text-[var(--text-primary)]' : 'text-[var(--text-secondary)] hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]'}`}
    >
      <span className="flex h-4 w-4 items-center justify-center text-[var(--text-muted)]">{icon}</span>
      <span className="min-w-0 flex-1 truncate text-[13px] font-normal">{label}</span>
    </button>
  );
}

/** A page in one of the sidebar's lists. */
const PageRow = memo(function PageRow({ page, active }: { page: PageInfo; active: boolean }) {
  const open = usePageStore((state) => state.open);
  const [menuOpen, setMenuOpen] = useState(false);
  // Out of the row until wanted, so a long title has the whole width.
  const actions = menuOpen ? 'flex' : 'hidden group-hover/page:flex group-focus-within/page:flex';

  return (
    <div
      role="button"
      tabIndex={0}
      data-page-id={page.id}
      aria-current={active ? 'page' : undefined}
      title={page.title}
      onClick={() => open(page.id)}
      onKeyDown={(event) => {
        if (event.target === event.currentTarget && event.key === 'Enter') open(page.id);
      }}
      className={`${ROW} pl-2 ${active ? ROW_ON : ROW_OFF}`}
    >
      <span className="flex h-4 w-4 flex-shrink-0 items-center justify-center text-[var(--text-muted)]">
        <FileText className="h-[15px] w-[15px]" strokeWidth={1.5} />
      </span>
      <span className="min-w-0 flex-1 truncate">{page.title}</span>
      <span className={`${actions} flex-shrink-0 items-center gap-0.5`}>
        <PageRowMenu page={page} open={menuOpen} onOpenChange={setMenuOpen} buttonClassName={ROW_BUTTON} />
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
