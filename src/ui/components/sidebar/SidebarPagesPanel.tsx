import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { PageInfo } from '../../../shared/pages';
import { ensurePagesLoaded, usePageStore } from '../../store/usePageStore';
import { recentPages } from '../../utils/page-tree';
import { CappedScrollbar } from '../CappedScrollbar';
import { FileText, Files, Search, SquarePen } from '../icons';
import { PageSearchPalette } from '../search/PageSearchPalette';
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
  const [scrolled, setScrolled] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    ensurePagesLoaded();
  }, []);

  const pinned = useMemo(() => pages.filter((page) => page.pinned), [pages]);
  const recent = useMemo(() => recentPages(pages), [pages]);

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-pages-panel>
      <div className="flex items-center justify-between pb-1 pl-3.5 pr-2 pt-2.5">
        <div className="aegis-sidebar-brand font-semibold leading-none tracking-[-0.02em] text-[var(--text-primary)]">Pages</div>
      </div>

      <div className="flex flex-col gap-0.5 px-2 pt-2">
        <NavRow icon={<Files className="h-[15px] w-[15px]" />} label="All Pages" active={activePageId === null} onClick={() => open(null)} />
        <NavRow icon={<SquarePen className="h-[15px] w-[15px]" />} label="New Page" onClick={() => void create()} />
        <NavRow icon={<Search className="h-[15px] w-[15px]" />} label="Search" dialog onClick={() => setSearching(true)} />
      </div>
      {searching ? <PageSearchPalette onClose={() => setSearching(false)} pinned={pinned} recent={recent} /> : null}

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
        </div>
        <CappedScrollbar scrollRef={scrollRef} />
      </div>
    </div>
  );
}

function NavRow({ icon, label, active = false, dialog, onClick }: {
  icon: ReactNode;
  label: string;
  active?: boolean;
  dialog?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-haspopup={dialog ? 'dialog' : undefined}
      aria-current={active ? 'page' : undefined}
      onClick={(event) => {
        onClick();
        // The dialog returns focus to its trigger on dismissal.
        if (!dialog) event.currentTarget.blur();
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
