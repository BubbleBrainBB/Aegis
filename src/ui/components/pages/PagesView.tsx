import { useEffect, useMemo, useState } from 'react';
import type { PageComment, PageInfo } from '../../../shared/pages';
import { ensurePagesLoaded, usePageStore } from '../../store/usePageStore';
import type { AgentProvider, CodexModelConfig } from '../../types';
import { MainSheet } from '../MainSheet';
import { AllPages } from './AllPages';
import { PageAgentDock, askInPageDock, sendCommentInPageDock } from './PageAgentDock';
import { PageEditor } from './PageEditor';
import './pages.css';

/**
 * The Pages section: the person's own documents, one open at a time, and all
 * of them when none is. For an open page the title row holds its name, which
 * opens its menu, and its controls; the text has the rest, and the
 * conversation about the page floats in a corner. An open page always
 * shares a seamless surface with its title row. Only All Pages tracks scrolling.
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
  const [listScrolled, setListScrolled] = useState(false);
  /** Where the open page puts its name and its controls. */
  const [titleHost, setTitleHost] = useState<HTMLDivElement | null>(null);
  const [toolbarHost, setToolbarHost] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    ensurePagesLoaded();
  }, []);

  // The list starts at the top when reopened.
  useEffect(() => {
    setListScrolled(false);
  }, [activePageId]);

  return (
    <MainSheet
      header={
        <div
          className="flex h-full min-w-0 flex-1 items-center justify-between gap-3 text-[13px]"
          data-pages-titlebar
          data-titlebar-seamless={page ? '' : undefined}
          data-scrolled={listScrolled || undefined}
        >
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
        onScrollCapture={page ? undefined : (event) => {
          const scroller = event.target;
          if (scroller instanceof HTMLElement && scroller.hasAttribute('data-pages-all')) setListScrolled(scroller.scrollTop > 0);
        }}
      >
        {page ? (
          <PageEditor
            key={page.id}
            page={page}
            pages={pages}
            rememberPosition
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
