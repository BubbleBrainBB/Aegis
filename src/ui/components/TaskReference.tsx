import { useEffect } from 'react';
import { parsePageLink } from '../../shared/pages';
import { extractSessionLinks } from '../../shared/session-links';
import { ensurePagesLoaded, usePageStore } from '../store/usePageStore';
import { openPageLink } from '../utils/page-actions';
import { FileText } from './icons';
import { useAppStore } from '../store/useAppStore';
import { MainBotTaskStateIcon } from './main-bot/MainBotTaskChip';
import { toast } from 'sonner';

export function TaskReference({ sessionId, href }: { sessionId: string; href?: string }) {
  const title = useAppStore(state => state.sessions[sessionId]?.title) || `Task ${sessionId.slice(0, 8)}`;
  const content = <><MainBotTaskStateIcon sessionId={sessionId} /><span className="task-reference-title">{title}</span></>;
  if (!href) return <span className="task-reference" title={title}>{content}</span>;
  return <a href={href} title={title} className="task-reference" onClick={async event => {
    event.preventDefault();
    try {
      const result = await window.electron.openExternalUrl(href);
      if (!result.ok) toast.error(result.message || 'Could not open task');
    } catch {
      toast.error('Could not open task');
    }
  }}>{content}</a>;
}

/** A page named in a message: its title, which opens the page beside the conversation. */
function PageReference({ pageId, label, href }: { pageId: string; label: string; href: string }) {
  const title = usePageStore((state) => state.pages.find((page) => page.id === pageId)?.title) || label || 'Page';
  useEffect(() => {
    ensurePagesLoaded();
  }, []);
  return (
    <a href={href} title={title} className="task-reference" data-page-reference={pageId} onClick={(event) => {
      event.preventDefault();
      openPageLink(pageId);
    }}>
      <FileText aria-hidden="true" className="h-3.5 w-3.5 flex-shrink-0" strokeWidth={1.6} />
      <span className="task-reference-title">{title}</span>
    </a>
  );
}

/** Page links as a message holds them: `[Title](aegis://pages/<id>)`. */
function extractPageLinks(text: string) {
  const result: Array<{ pageId: string; label: string; href: string; start: number; end: number }> = [];
  for (const match of text.matchAll(/\[([^\]\n]*)\]\((aegis:\/\/pages\/[^)\s]+)\)/g)) {
    const pageId = parsePageLink(match[2]);
    if (pageId) result.push({ pageId, label: match[1], href: match[2], start: match.index!, end: match.index! + match[0].length });
  }
  return result;
}

/** What the person wrote, with the tasks and pages it names shown as what they are. */
export function TaskReferenceText({ text }: { text: string }) {
  const pages = extractPageLinks(text);
  // A page link is not a task link, and no task link sits inside one.
  const tasks = extractSessionLinks(text).filter((link) => !pages.some((page) => link.start >= page.start && link.start < page.end));
  if (!tasks.length && !pages.length) return text;
  const links = [
    ...tasks.map((link) => ({ start: link.start, end: link.end, node: <TaskReference key={link.start} sessionId={link.sessionId} href={link.raw} /> })),
    ...pages.map((link) => ({ start: link.start, end: link.end, node: <PageReference key={link.start} pageId={link.pageId} label={link.label} href={link.href} /> })),
  ].sort((a, b) => a.start - b.start);
  const parts = [];
  let start = 0;
  for (const link of links) {
    parts.push(text.slice(start, link.start), link.node);
    start = link.end;
  }
  parts.push(text.slice(start));
  return <>{parts}</>;
}
