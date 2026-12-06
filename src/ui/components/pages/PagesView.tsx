import { useEffect, useMemo, useState } from 'react';
import type { PageComment, PageInfo } from '../../../shared/pages';
import { ensurePagesLoaded, usePageStore } from '../../store/usePageStore';
import type { CodexModelConfig } from '../../types';
import { pageAncestors } from '../../utils/page-tree';
import { MainSheet } from '../MainSheet';
import { AllPages } from './AllPages';
import { PageAgentDock, askInPageDock } from './PageAgentDock';
import { PageEditor } from './PageEditor';
import './pages.css';

const CRUMB = 'no-drag min-w-0 max-w-[24%] flex-shrink truncate text-[length:inherit] text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]';

/**
 * The Pages section: the person's own documents, one open at a time, and all
 * of them when none is. For an open page the title row holds its name and its
 * controls, the text has the rest, and the conversation about the page floats
 * in a corner.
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
            <h1 className="min-w-0 flex-1 truncate font-medium text-[var(--text-primary)]">All Pages</h1>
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
