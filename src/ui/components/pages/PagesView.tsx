import { useEffect, useMemo, useState } from 'react';
import type { PageComment, PageInfo } from '../../../shared/pages';
import { useMinuteClock } from '../../hooks/useMinuteClock';
import { ensurePagesLoaded, usePageStore } from '../../store/usePageStore';
import type { CodexModelConfig } from '../../types';
import { pageAncestors } from '../../utils/page-tree';
import { formatAge } from '../../utils/sidebar-view';
import { FileText, Plus } from '../icons';
import { MainSheet } from '../MainSheet';
import { PageAgentDock, askInPageDock } from './PageAgentDock';
import { PageEditor } from './PageEditor';
import './pages.css';

const CRUMB = 'no-drag min-w-0 max-w-[24%] flex-shrink truncate text-[length:inherit] text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]';

/**
 * The Pages section: the person's own documents, one open at a time. The
 * title row holds the page's name and its controls, the text has the rest,
 * and the conversation about the page floats in a corner.
 */
export function PagesView({ codexModelConfig }: { codexModelConfig: CodexModelConfig }) {
  const pages = usePageStore((state) => state.pages);
  const loaded = usePageStore((state) => state.loaded);
  const activePageId = usePageStore((state) => state.activePageId);
  const open = usePageStore((state) => state.open);
  const page = useMemo(() => pages.find((entry) => entry.id === activePageId) ?? null, [pages, activePageId]);
  const ancestors = useMemo(() => (page ? pageAncestors(pages, page.id) : []), [pages, page]);
  /** Where the open page puts its name and its controls. */
  const [titleHost, setTitleHost] = useState<HTMLDivElement | null>(null);
  const [toolbarHost, setToolbarHost] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    ensurePagesLoaded();
  }, []);

  return (
    <MainSheet
      header={
        <div className="flex h-full min-w-0 flex-1 items-center justify-between gap-3 text-[13px]" data-pages-titlebar>
          {page ? (
            <>
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                {ancestors.map((ancestor) => (
                  <span key={ancestor.id} className="contents">
                    <button type="button" className={CRUMB} title={ancestor.title} onClick={() => open(ancestor.id)}>
                      {ancestor.title}
                    </button>
                    <span className="flex-shrink-0 text-[var(--text-muted)]" aria-hidden="true">/</span>
                  </span>
                ))}
                <div ref={setTitleHost} className="flex min-w-0 items-center" />
              </div>
              <div ref={setToolbarHost} className="flex flex-shrink-0 items-center" />
            </>
          ) : (
            <h1 className="min-w-0 flex-1 truncate font-medium text-[var(--text-primary)]">Pages</h1>
          )}
        </div>
      }
    >
      <div className="relative flex min-h-0 flex-1 flex-col" data-pages-view>
        {page ? (
          <PageEditor
            key={page.id}
            page={page}
            pages={pages}
            titleHost={titleHost}
            toolbarHost={toolbarHost}
            onAsk={(about: { passage?: string; comment?: PageComment }) => askInPageDock(page, about)}
          >
            <PageAgentDock page={page} codexModelConfig={codexModelConfig} />
          </PageEditor>
        ) : loaded ? (
          <AllPages pages={pages} />
        ) : null}
      </div>
    </MainSheet>
  );
}

/** No page open: every page, the latest first, and a way to make one. */
function AllPages({ pages }: { pages: PageInfo[] }) {
  const create = usePageStore((state) => state.create);
  const open = usePageStore((state) => state.open);
  const now = useMinuteClock();
  const latest = useMemo(() => [...pages].sort((a, b) => b.updatedAt - a.updatedAt), [pages]);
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
    <div className="min-h-0 flex-1 overflow-y-auto" data-pages-all>
      <div className="mx-auto w-full max-w-[760px] px-6 pb-16 pt-10">
        <div className="flex items-center justify-between pb-4">
          <h2 className="text-[20px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">Pages</h2>
          {newPage}
        </div>
        <div className="flex flex-col">
          {latest.map((entry) => (
            <button
              key={entry.id}
              type="button"
              data-pages-all-row={entry.id}
              onClick={() => open(entry.id)}
              className="no-drag -mx-2 flex h-10 items-center gap-2.5 rounded-lg px-2 text-left text-[14px] text-[var(--text-primary)] transition-colors hover:bg-[var(--sidebar-item-hover)]"
            >
              <FileText className="h-4 w-4 flex-shrink-0 text-[var(--text-muted)]" strokeWidth={1.5} />
              <span className="min-w-0 flex-1 truncate">{entry.title}</span>
              <span className="flex-shrink-0 text-[12.5px] tabular-nums text-[var(--text-muted)]">{formatAge(entry.updatedAt, now)}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
