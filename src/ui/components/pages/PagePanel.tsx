import { useEffect, useMemo, useState } from 'react';
import type { PageComment } from '../../../shared/pages';
import { useAppStore } from '../../store/useAppStore';
import { ensurePagesLoaded, usePageStore } from '../../store/usePageStore';
import { sendPageCommentToChat } from '../../utils/page-actions';
import { ExternalLink } from '../icons';
import { PageEditor } from './PageEditor';

/** A page beside a conversation: the same editor as in Pages, in a tab of the right panel. */
export function PagePanel({ pageId, hidden }: { pageId: string; hidden: boolean }) {
  const pages = usePageStore((state) => state.pages);
  const loaded = usePageStore((state) => state.loaded);
  const page = useMemo(() => pages.find((entry) => entry.id === pageId) ?? null, [pages, pageId]);

  const [toolbarHost, setToolbarHost] = useState<HTMLDivElement | null>(null);
  /** Comments handed to an agent go to the conversation the page is open beside. */
  const chatSession = useAppStore((state) => (state.activeSessionId && state.sessions[state.activeSessionId] && !state.sessions[state.activeSessionId].readOnly ? state.activeSessionId : null));
  const commentTarget = useMemo(
    () => (page && chatSession ? { sessionId: chatSession, pick: false, send: (comment: PageComment) => sendPageCommentToChat(page, comment, chatSession) } : undefined),
    [chatSession, page],
  );

  useEffect(() => {
    ensurePagesLoaded();
  }, []);

  const openInPages = () => {
    usePageStore.getState().open(pageId);
    useAppStore.getState().setActiveWorkspace('pages');
  };

  return (
    <div className={`${hidden ? 'hidden' : 'flex'} h-full min-h-0 flex-col bg-[var(--bg-primary)]`} data-page-panel={pageId}>
      {page ? (
        <>
          <div className="flex h-9 flex-shrink-0 items-center gap-2 pl-4 pr-2 text-[13px]">
            <span className="flex-shrink-0 text-[var(--text-muted)]">Pages</span>
            <span className="flex-shrink-0 text-[var(--text-muted)]" aria-hidden="true">/</span>
            <span className="min-w-0 flex-1 truncate text-[var(--text-primary)]" title={page.title}>{page.title}</span>
            <div ref={setToolbarHost} className="flex flex-shrink-0 items-center" />
            <button
              type="button"
              aria-label="Open in Pages"
              title="Open in Pages"
              data-page-open-full
              onClick={openInPages}
              className="no-drag inline-flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]"
            >
              <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col">
            <PageEditor key={page.id} page={page} pages={pages} toolbarHost={toolbarHost} commentTarget={commentTarget} />
          </div>
        </>
      ) : loaded ? (
        <div className="flex min-h-0 flex-1 items-center justify-center text-[13px] text-[var(--text-muted)]" data-page-gone>
          This page was deleted
        </div>
      ) : null}
    </div>
  );
}
