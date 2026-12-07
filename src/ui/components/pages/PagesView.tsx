import { useEffect, useMemo, useState } from 'react';
import type { PageComment, PageInfo } from '../../../shared/pages';
import { ensurePagesLoaded, usePageStore } from '../../store/usePageStore';
import type { AgentProvider, CodexModelConfig } from '../../types';
import { MainSheet } from '../MainSheet';
import { AllPages } from './AllPages';
import { PageAgentDock, askInPageDock, sendCommentInPageDock } from './PageAgentDock';
import { PageEditor } from './PageEditor';
import './pages.css';

/** What scrolls the view's own content: a page's text, an earlier version of it, or the list of all pages. */
const VIEW_SCROLLER = '.aegis-md-main, [data-pages-all], [data-page-earlier] .overflow-y-auto';

/**
 * The Pages section: the person's own documents, one open at a time, and all
 * of them when none is. For an open page the title row holds its name, which
 * opens its menu, and its controls; the text has the rest, and the
 * conversation about the page floats in a corner. The title row and the
 * content are one surface: the line between them shows only once the content
 * has scrolled under the row.
 */
export function PagesView({ codexModelConfig }: { codexModelConfig: CodexModelConfig }) {
  const pages = usePageStore((state) => state.pages);
  const loaded = usePageStore((state) => state.loaded);
  const activePageId = usePageStore((state) => state.activePageId);
  const page = useMemo(() => pages.find((entry) => entry.id === activePageId) ?? null, [pages, activePageId]);
  /** Comments handed to an agent go to the conversation that floats over the page. */
  const dockSession = usePageStore((state) => (activePageId ? state.dockSessions[activePageId] : undefined)) ?? null;
  const commentTarget = useMemo(
    () => (page ? { sessionId: dockSession, pick: true, send: (comment: PageComment, provider: AgentProvider | null) => sendCommentInPageDock(page, comment, provider) } : undefined),
    [dockSession, page],
  );
  const [scrolled, setScrolled] = useState(false);
  /** Where the open page puts its name and its controls. */
  const [titleHost, setTitleHost] = useState<HTMLDivElement | null>(null);
  const [toolbarHost, setToolbarHost] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    ensurePagesLoaded();
  }, []);

  // Another page, or the list of all pages, starts at its top.
  useEffect(() => {
    setScrolled(false);
  }, [activePageId]);

  return (
    <MainSheet
      header={
        <div className="flex h-full min-w-0 flex-1 items-center justify-between gap-3 text-[13px]" data-pages-titlebar data-scrolled={scrolled || undefined}>
          {page ? (
            <>
              <div ref={setTitleHost} className="flex min-w-0 flex-1 items-center" />
              <div ref={setToolbarHost} className="flex flex-shrink-0 items-center" />
            </>
          ) : (
            <h1 className="min-w-0 flex-1 truncate font-medium text-[var(--text-primary)]">All Pages</h1>
          )}
        </div>
      }
    >
      <div
        className="relative flex min-h-0 flex-1 flex-col"
        data-pages-view
        onScrollCapture={(event) => {
          const scroller = event.target;
          if (scroller instanceof HTMLElement && scroller.matches(VIEW_SCROLLER)) setScrolled(scroller.scrollTop > 0);
        }}
      >
        {page ? (
          <PageEditor
            key={page.id}
            page={page}
            pages={pages}
            titleHost={titleHost}
            toolbarHost={toolbarHost}
            onAsk={(about: { passage?: string; comment?: PageComment }) => askInPageDock(page, about)}
            commentTarget={commentTarget}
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
