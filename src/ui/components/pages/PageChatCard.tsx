import { useEffect } from 'react';
import { ensurePagesLoaded, usePageStore } from '../../store/usePageStore';
import { openPageLink } from '../../utils/page-actions';
import type { PageTurnChange } from '../../utils/page-entries';
import { ChevronRight, FileText } from '../icons';

/**
 * What a turn did to a page, shown above its answer: one row that opens the
 * page beside the chat. A page deleted since shows no row.
 */
export function PageChatCard({ sessionId, change }: { sessionId: string; change: PageTurnChange }) {
  const page = usePageStore((state) => state.pages.find((entry) => entry.id === change.pageId));
  useEffect(() => {
    ensurePagesLoaded();
  }, []);
  if (!page) return null;
  return (
    <div data-page-card={page.id} className="my-3 min-w-0">
      <button
        type="button"
        onClick={() => openPageLink(page.id, sessionId)}
        aria-label={`Show ${page.title} beside the chat`}
        className="group/page flex w-full max-w-[360px] items-center gap-2 rounded-[8px] border border-[var(--border)] bg-[var(--bg-primary)] px-2.5 py-[7px] text-left text-[13px] text-[var(--text-primary)] outline-none hover:bg-[var(--sidebar-item-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
      >
        <FileText aria-hidden className="h-3.5 w-3.5 flex-shrink-0 text-[var(--text-secondary)]" />
        <span className="min-w-0 flex-1 truncate">{page.title}</span>
        <span className="flex-shrink-0 text-[12px] text-[var(--text-muted)]">{change.created ? 'Created' : 'Edited'}</span>
        <ChevronRight aria-hidden className="h-3 w-3 flex-shrink-0 text-[var(--text-muted)] group-hover/page:text-[var(--text-secondary)]" />
      </button>
    </div>
  );
}
