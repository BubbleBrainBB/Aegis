import { memo, useEffect, useMemo, useState, type DragEvent } from 'react';
import { toast } from 'sonner';
import type { PageInfo } from '../../../shared/pages';
import { useMinuteClock } from '../../hooks/useMinuteClock';
import { usePageStore, type PagesAllView } from '../../store/usePageStore';
import { isRemotePageImage, pagePreviewBlocks, type PagePreviewBlock } from '../../utils/page-preview';
import { pageTreeRows, type PageTreeRow } from '../../utils/page-tree';
import { formatAge } from '../../utils/sidebar-view';
import { ChevronDown, ChevronRight, FileText, LayoutGrid, List, Pin, Plus } from '../icons';
import { PageRowMenu } from './PageRowMenu';
import './pages.css';

const ROW_BUTTON =
  'no-drag inline-flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] outline-none transition-colors hover:bg-[var(--sidebar-item-active)] hover:text-[var(--text-primary)] focus-visible:bg-[var(--sidebar-item-active)]';
/** How far each level of subpages steps in. */
const INDENT_PX = 26;
/** What a dragged page travels as. */
const PAGE_DRAG_TYPE = 'application/x-aegis-page';
/** The drop target that is no page: the top level. */
const TOP = 'top';

/** Dragging a page in the list: which one, and what it is over. */
interface PageDrag {
  draggingId: string | null;
  /** A page id, or `TOP`. */
  over: string | null;
  /** Whether the dragged page may go under a page (not under itself or its own subpages, nor where it already is). */
  accepts: (targetId: string) => boolean;
  start: (pageId: string, event: DragEvent) => void;
  end: () => void;
  /** What makes an element a place to drop the dragged page. */
  dropHere: (target: string) => { onDragOver: (event: DragEvent) => void; onDragLeave: () => void; onDrop: (event: DragEvent) => void };
}

function usePageDrag(pages: PageInfo[]): PageDrag {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  return useMemo<PageDrag>(() => {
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
    const drop = (target: string) => {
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
    };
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
      dropHere: (target) => ({
        onDragOver: (event) => {
          if (!accepts(target)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          if (over !== target) setOver(target);
        },
        onDragLeave: () => {
          if (over === target) setOver(null);
        },
        onDrop: (event) => {
          event.preventDefault();
          drop(target);
        },
      }),
    };
  }, [draggingId, over, pages]);
}

/**
 * Every page, with no page open: as rows that keep subpages under their page,
 * or as cards that show how each page starts. This is where pages are put
 * under one another; the sidebar only lists the latest.
 */
export function AllPages({ pages }: { pages: PageInfo[] }) {
  const create = usePageStore((state) => state.create);
  const view = usePageStore((state) => state.allView);
  const setView = usePageStore((state) => state.setAllView);
  const drag = usePageDrag(pages);

  const newPage = (
    <button
      type="button"
      onClick={() => void create()}
      data-pages-new
      className="no-drag inline-flex h-8 flex-shrink-0 items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--bg-primary)] px-3 text-[13px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-tertiary)]"
    >
      <Plus className="h-3.5 w-3.5" />
      New Page
    </button>
  );
  if (!pages.length) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4" data-pages-empty>
        <FileText className="h-10 w-10 text-[var(--text-muted)]" strokeWidth={1.2} />
        {newPage}
      </div>
    );
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto" data-pages-all data-pages-all-view={view}>
      <div className={`mx-auto w-full px-6 pb-16 pt-10 ${view === 'grid' ? 'max-w-[944px]' : 'max-w-[760px]'}`}>
        {/* A page dropped on the heading goes to the top level. */}
        <div
          className={`-mx-2 mb-4 flex items-center gap-2.5 rounded-lg px-2 ${drag.over === TOP ? 'bg-[var(--sidebar-item-hover)]' : ''}`}
          data-pages-all-top
          data-drop-over={drag.over === TOP || undefined}
          {...drag.dropHere(TOP)}
        >
          <h2 className="min-w-0 flex-1 truncate text-[20px] font-semibold leading-8 tracking-[-0.01em] text-[var(--text-primary)]">All Pages</h2>
          <ViewSwitch view={view} onChange={setView} />
          {newPage}
        </div>
        {view === 'grid' ? <PageGrid pages={pages} /> : <PageList pages={pages} drag={drag} />}
      </div>
    </div>
  );
}

function ViewSwitch({ view, onChange }: { view: PagesAllView; onChange: (view: PagesAllView) => void }) {
  const option = (value: PagesAllView, label: string, icon: React.ReactNode) => (
    <button
      type="button"
      role="radio"
      aria-checked={view === value}
      aria-label={label}
      title={label}
      data-pages-view-option={value}
      onClick={() => onChange(value)}
      className="no-drag inline-flex h-6 min-w-[30px] items-center justify-center rounded-full text-[var(--text-muted)] outline-none transition-colors hover:text-[var(--text-primary)] focus-visible:text-[var(--text-primary)] aria-checked:bg-[var(--sidebar-item-hover)] aria-checked:text-[var(--text-primary)]"
    >
      {icon}
    </button>
  );
  return (
    <div role="radiogroup" aria-label="View" className="aegis-page-tools no-drag flex h-7 flex-shrink-0 items-center gap-px rounded-full px-0.5" data-pages-view-switch>
      {option('list', 'List', <List className="h-[15px] w-[15px]" strokeWidth={1.7} />)}
      {option('grid', 'Grid', <LayoutGrid className="h-[15px] w-[15px]" strokeWidth={1.7} />)}
    </div>
  );
}

function PageList({ pages, drag }: { pages: PageInfo[]; drag: PageDrag }) {
  const collapsed = usePageStore((state) => state.collapsed);
  const now = useMinuteClock();
  const rows = useMemo(() => pageTreeRows(pages, new Set(collapsed)), [pages, collapsed]);
  return (
    <div className="-mx-2 flex flex-col" data-pages-list>
      {rows.map((row) => (
        <PageListRow key={row.page.id} row={row} age={formatAge(row.page.updatedAt, now)} drag={drag} />
      ))}
    </div>
  );
}

/** A page among all pages: it steps in by its depth, folds its subpages, and can be given one or dragged under another. */
const PageListRow = memo(function PageListRow({ row, age, drag }: { row: PageTreeRow; age: string; drag: PageDrag }) {
  const { page } = row;
  const open = usePageStore((state) => state.open);
  const create = usePageStore((state) => state.create);
  const toggleCollapsed = usePageStore((state) => state.toggleCollapsed);
  const [menuOpen, setMenuOpen] = useState(false);
  // Out of the row until wanted, so a long title has the whole width.
  const actions = menuOpen ? 'flex' : 'hidden group-hover/row:flex group-focus-within/row:flex';
  const isOver = drag.over === page.id;

  return (
    <div
      role="button"
      tabIndex={0}
      data-pages-all-row={page.id}
      data-page-depth={row.depth}
      title={page.title}
      onClick={() => open(page.id)}
      onKeyDown={(event) => {
        if (event.target === event.currentTarget && event.key === 'Enter') open(page.id);
      }}
      draggable
      onDragStart={(event) => drag.start(page.id, event)}
      onDragEnd={drag.end}
      {...drag.dropHere(page.id)}
      data-drop-over={isOver || undefined}
      className={`group/row no-drag relative flex h-10 cursor-pointer items-center gap-2.5 rounded-lg pr-2 text-[14px] text-[var(--text-primary)] outline-none transition-colors hover:bg-[var(--sidebar-item-hover)] focus-visible:bg-[var(--sidebar-item-hover)] ${menuOpen ? 'bg-[var(--sidebar-item-hover)]' : ''} ${isOver ? 'ring-1 ring-inset ring-[var(--accent)]' : ''} ${drag.draggingId === page.id ? 'opacity-50' : ''}`}
      style={{ paddingLeft: 8 + row.depth * INDENT_PX }}
    >
      {row.hasChildren ? (
        <button
          type="button"
          aria-label={row.collapsed ? 'Show subpages' : 'Hide subpages'}
          aria-expanded={!row.collapsed}
          data-page-fold
          onClick={(event) => {
            event.stopPropagation();
            toggleCollapsed(page.id);
          }}
          className="no-drag -mx-0.5 flex h-5 w-5 flex-shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--sidebar-item-active)] hover:text-[var(--text-primary)]"
        >
          {row.collapsed ? <ChevronRight className="h-4 w-4" strokeWidth={1.7} /> : <ChevronDown className="h-4 w-4" strokeWidth={1.7} />}
        </button>
      ) : (
        <FileText className="h-4 w-4 flex-shrink-0 text-[var(--text-muted)]" strokeWidth={1.5} />
      )}
      <span className="min-w-0 flex-1 truncate">{page.title}</span>
      <span className={`${actions} flex-shrink-0 items-center gap-0.5`}>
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
        <PageRowMenu page={page} open={menuOpen} onOpenChange={setMenuOpen} buttonClassName={ROW_BUTTON} nested />
      </span>
      <span className="min-w-6 flex-shrink-0 text-right text-[12.5px] tabular-nums text-[var(--text-muted)]">{age}</span>
    </div>
  );
});

/** How every page starts, read again whenever a page's text has changed. */
function usePageOpenings(pages: PageInfo[]): ReadonlyMap<string, string> {
  const [openings, setOpenings] = useState<ReadonlyMap<string, string>>(() => new Map());
  const stamp = useMemo(() => pages.map((page) => `${page.id}:${page.revision}`).join(' '), [pages]);
  useEffect(() => {
    let stale = false;
    void window.electron.pages
      .previews()
      .then((previews) => {
        if (!stale) setOpenings(new Map(previews.map((preview) => [preview.id, preview.opening])));
      })
      .catch(() => {
        // The cards keep what they showed; the next change reads again.
      });
    return () => {
      stale = true;
    };
  }, [stamp]);
  return openings;
}

function PageGrid({ pages }: { pages: PageInfo[] }) {
  const now = useMinuteClock();
  const openings = usePageOpenings(pages);
  const latest = useMemo(() => [...pages].sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt), [pages]);
  return (
    <div className="grid gap-x-5 gap-y-7" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))' }} data-pages-grid>
      {latest.map((page) => (
        <PageCard key={page.id} page={page} opening={openings.get(page.id) ?? ''} age={formatAge(page.updatedAt, now)} />
      ))}
    </div>
  );
}

/** A page as a card: a small picture of how it starts, then its name and when it was last changed. */
const PageCard = memo(function PageCard({ page, opening, age }: { page: PageInfo; opening: string; age: string }) {
  const open = usePageStore((state) => state.open);
  const blocks = useMemo(() => pagePreviewBlocks(opening), [opening]);
  return (
    <button type="button" data-pages-card={page.id} title={page.title} onClick={() => open(page.id)} className="aegis-page-card group/card no-drag flex min-w-0 flex-col gap-[9px] text-left outline-none">
      <div className="aegis-page-card-thumb" aria-hidden="true">
        {blocks.map((block, index) => (
          <PreviewBlock key={index} pageId={page.id} block={block} />
        ))}
      </div>
      <div className="flex min-w-0 flex-col gap-0.5 px-0.5">
        <div className="truncate text-[13.5px] font-medium leading-[18px] text-[var(--text-primary)]">{page.title}</div>
        <div className="flex items-center gap-[5px] text-[12px] tabular-nums leading-4 text-[var(--text-muted)]">
          {page.pinned ? <Pin className="h-3 w-3 flex-shrink-0" strokeWidth={1.7} data-pages-card-pin /> : null}
          {age}
        </div>
      </div>
    </button>
  );
});

function PreviewBlock({ pageId, block }: { pageId: string; block: PagePreviewBlock }) {
  switch (block.kind) {
    case 'image':
      return <PreviewImage pageId={pageId} src={block.src} />;
    case 'heading':
      return <div className="aegis-page-card-heading">{block.text}</div>;
    case 'code':
      return <div className="aegis-page-card-code">{block.text}</div>;
    case 'todo':
      return (
        <div className="aegis-page-card-item" data-done={block.done || undefined}>
          <i className="aegis-page-card-box" />
          <span>{block.text}</span>
        </div>
      );
    case 'bullet':
      return (
        <div className="aegis-page-card-item">
          <i className="aegis-page-card-dot" />
          <span>{block.text}</span>
        </div>
      );
    case 'row':
      return (
        <div className="aegis-page-card-row" data-head={block.head || undefined} style={{ gridTemplateColumns: `repeat(${Math.max(1, Math.min(block.cells.length, 4))}, minmax(0, 1fr))` }}>
          {block.cells.slice(0, 4).map((cell, index) => (
            <span key={index}>{cell}</span>
          ))}
        </div>
      );
    case 'rule':
      return <div className="aegis-page-card-rule" />;
    default:
      return <p className="aegis-page-card-text">{block.text}</p>;
  }
}

/** A picture a page starts with. One kept with the page is asked for by where the page's files are. */
function PreviewImage({ pageId, src }: { pageId: string; src: string }) {
  const [url, setUrl] = useState<string | null>(isRemotePageImage(src) ? src : null);
  useEffect(() => {
    if (isRemotePageImage(src)) {
      setUrl(src);
      return;
    }
    let stale = false;
    setUrl(null);
    void (async () => {
      try {
        const files = await window.electron.pages.files(pageId);
        const found = files ? await window.electron.resolveMarkdownImageAssetUrl(files.cwd, files.filePath, src) : null;
        if (!stale && found?.ok && found.url) setUrl(found.url);
      } catch {
        // The card shows an empty frame where the picture is.
      }
    })();
    return () => {
      stale = true;
    };
  }, [pageId, src]);
  return url ? <img src={url} alt="" draggable={false} loading="lazy" className="aegis-page-card-image" onError={() => setUrl(null)} /> : <div className="aegis-page-card-image" />;
}
