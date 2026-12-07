import type { PageInfo } from '../../shared/pages';

export interface PageTreeRow {
  page: PageInfo;
  depth: number;
  hasChildren: boolean;
  collapsed: boolean;
}

/**
 * The page tree as the rows a list shows: parents before their subpages,
 * subpages of a collapsed page left out. Within a level the page that was
 * changed last comes first, and a page counts as changed when anything under
 * it was: a subpage edited today brings its whole group up. A page whose
 * parent is gone, or that sits in a loop, shows at the top.
 */
export function pageTreeRows(pages: readonly PageInfo[], collapsed: ReadonlySet<string> = new Set()): PageTreeRow[] {
  const known = new Set(pages.map((page) => page.id));
  const children = new Map<string | null, PageInfo[]>();
  for (const page of pages) {
    const parent = page.parentId && known.has(page.parentId) && page.parentId !== page.id ? page.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), page]);
  }
  /** When a page or anything under it was last changed. */
  const latest = new Map<string, number>();
  const latestOf = (page: PageInfo, above: ReadonlySet<string>): number => {
    const found = latest.get(page.id);
    if (found !== undefined) return found;
    let at = page.updatedAt;
    if (!above.has(page.id)) {
      const within = new Set(above).add(page.id);
      for (const child of children.get(page.id) ?? []) at = Math.max(at, latestOf(child, within));
    }
    latest.set(page.id, at);
    return at;
  };
  for (const level of children.values()) {
    for (const page of level) latestOf(page, new Set());
    level.sort((a, b) => latest.get(b.id)! - latest.get(a.id)! || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }
  const rows: PageTreeRow[] = [];
  /** Pages the walk reached, shown or folded away. */
  const reached = new Set<string>();
  const walk = (parent: string | null, depth: number, folded: boolean) => {
    for (const page of children.get(parent) ?? []) {
      if (reached.has(page.id)) continue;
      reached.add(page.id);
      const hasChildren = (children.get(page.id)?.length ?? 0) > 0;
      const isCollapsed = hasChildren && collapsed.has(page.id);
      if (!folded) rows.push({ page, depth, hasChildren, collapsed: isCollapsed });
      walk(page.id, depth + 1, folded || isCollapsed);
    }
  };
  walk(null, 0, false);
  // Pages that only reach each other never hang off the top: show them there.
  for (const page of pages) {
    if (reached.has(page.id)) continue;
    reached.add(page.id);
    rows.push({ page, depth: 0, hasChildren: false, collapsed: false });
  }
  return rows;
}

/**
 * The pages a page belongs with: the top page it sits under and everything
 * under that one, as rows in the order all pages are listed in. A page with
 * nothing above or under it is its own family.
 */
export function pageFamilyRows(pages: readonly PageInfo[], pageId: string): PageTreeRow[] {
  const rows = pageTreeRows(pages);
  const at = rows.findIndex((row) => row.page.id === pageId);
  if (at < 0) return [];
  let start = at;
  while (start > 0 && rows[start].depth > 0) start -= 1;
  let end = start + 1;
  while (end < rows.length && rows[end].depth > 0) end += 1;
  return rows.slice(start, end);
}

/** How many pages the sidebar's Recent list holds. */
export const RECENT_PAGES = 10;

/**
 * The pages worked on last, the latest first. Pinned pages have their own
 * list, so they are left out of this one.
 */
export function recentPages(pages: readonly PageInfo[], limit = RECENT_PAGES): PageInfo[] {
  return pages
    .filter((page) => !page.pinned)
    .sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt || a.id.localeCompare(b.id))
    .slice(0, limit);
}

/** The pages above a page, outermost first. */
export function pageAncestors(pages: readonly PageInfo[], pageId: string): PageInfo[] {
  const byId = new Map(pages.map((page) => [page.id, page]));
  const ancestors: PageInfo[] = [];
  const seen = new Set<string>([pageId]);
  for (let at = byId.get(pageId)?.parentId ?? null; at && !seen.has(at); at = byId.get(at)?.parentId ?? null) {
    const page = byId.get(at);
    if (!page) break;
    seen.add(at);
    ancestors.unshift(page);
  }
  return ancestors;
}

/** "Edited 3 min ago": how long since a page changed, in words. */
export function describePageEdited(updatedAt: number, now = Date.now()): string {
  const minutes = Math.floor(Math.max(0, now - updatedAt) / 60_000);
  if (minutes < 1) return 'Edited just now';
  if (minutes < 60) return `Edited ${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Edited ${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `Edited ${days} ${days === 1 ? 'day' : 'days'} ago`;
  return `Edited ${new Date(updatedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`;
}
