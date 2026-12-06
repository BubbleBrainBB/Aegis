import { PAGE_COMMENTS_TOOL, PAGE_CREATE_TOOL, PAGE_LIST_TOOL, PAGE_READ_TOOL, PAGE_REPLY_TOOL, PAGE_UPDATE_TOOL, pageToolNameOf } from '../../shared/pages';
import type { ToolStatus } from '../types';

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : '');

/** A page's title by its id; set by the page store, so this file stays free of renderer state. */
let titleOf: (pageId: string) => string | undefined = () => undefined;
export function setPageTitleSource(source: (pageId: string) => string | undefined): void {
  titleOf = source;
}

/** Trace row wording for the page tools; null for any other tool. */
export function pageToolDisplay(name: string, input: unknown, status: ToolStatus): { verb: string; target: string } | null {
  const tool = pageToolNameOf(name);
  if (!tool) return null;
  const pending = status === 'pending';
  const args = record(input);
  const page = titleOf(text(args.pageId)) || 'a page';
  switch (tool) {
    case PAGE_LIST_TOOL:
      return text(args.query)
        ? { verb: pending ? 'Searching pages for' : 'Searched pages for', target: text(args.query) }
        : { verb: pending ? 'Listing' : 'Listed', target: 'pages' };
    case PAGE_READ_TOOL:
      return { verb: pending ? 'Reading' : 'Read', target: page };
    case PAGE_CREATE_TOOL:
      return { verb: pending ? 'Creating page' : 'Created page', target: text(args.title) || 'a page' };
    case PAGE_UPDATE_TOOL:
      return { verb: pending ? 'Editing' : 'Edited', target: page };
    case PAGE_COMMENTS_TOOL:
      return { verb: pending ? 'Reading comments on' : 'Read comments on', target: page };
    case PAGE_REPLY_TOOL:
      return { verb: pending ? 'Replying to a comment on' : 'Replied to a comment on', target: page };
    default:
      return null;
  }
}
