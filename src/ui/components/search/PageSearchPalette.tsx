import { useEffect, useState } from 'react';
import type { PageInfo, PageSearchHit } from '../../../shared/pages';
import { usePageStore } from '../../store/usePageStore';
import { FileText } from '../icons';
import { Marked, PaletteDialog, ResultRow } from './SearchPalette';

export function PageSearchPalette({ onClose, pinned, recent }: {
  onClose: () => void;
  pinned: PageInfo[];
  recent: PageInfo[];
}) {
  const pages = usePageStore((state) => state.pages);
  const openPage = usePageStore((state) => state.open);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<PageSearchHit[] | null>(null);
  const wanted = query.trim();

  useEffect(() => {
    if (!wanted) return;
    let stale = false;
    const timer = window.setTimeout(() => {
      void window.electron.pages.search(wanted).then(
        (found) => { if (!stale) setHits(found); },
        () => { if (!stale) setHits([]); },
      );
    }, 120);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
    // Refresh on edits too, including changes from an agent.
  }, [wanted, pages]);

  const changeQuery = (value: string) => {
    // Never let Enter pick a result from the previous query during debounce.
    if (value.trim() !== wanted) setHits(null);
    setQuery(value);
  };

  const row = (page: PageInfo, snippet?: string) => (
    <ResultRow
      key={page.id}
      value={`page:${page.id}`}
      icon={FileText}
      title={<Marked text={page.title} query={wanted} />}
      detail={snippet ? <Marked text={snippet} query={wanted} /> : null}
      onSelect={() => {
        onClose();
        openPage(page.id);
      }}
    />
  );
  const sections = wanted
    ? [{ key: 'pages', heading: 'Pages', rows: (hits ?? []).map((hit) => row(hit, hit.snippet)) }]
    : [
        { key: 'pinned', heading: 'Pinned', rows: pinned.map((page) => row(page)) },
        { key: 'recent', heading: 'Recent pages', rows: recent.map((page) => row(page)) },
      ];

  return (
    <PaletteDialog
      open
      onOpenChange={(open) => { if (!open) onClose(); }}
      label="Search pages"
      placeholder="Search pages by title or content"
      query={query}
      onQueryChange={changeQuery}
      sections={sections}
      emptyMessage={wanted && !hits ? 'Searching…' : 'No pages found'}
    />
  );
}
