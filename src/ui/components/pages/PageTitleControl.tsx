import { useEffect, useMemo, useRef, useState } from 'react';
import { UNTITLED_PAGE, type PageInfo } from '../../../shared/pages';
import { usePageStore } from '../../store/usePageStore';
import { pageAncestors, pageFamilyRows } from '../../utils/page-tree';
import { Check, ChevronDown, FileText, Files, Pencil } from '../icons';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../ui/dropdown-menu';

const MENU_ROW = 'h-7 gap-2 rounded-lg py-0 pr-2 text-[13px] text-[var(--text-primary)]';
const MENU_ICON = { className: 'h-[15px] w-[15px] flex-shrink-0 text-[var(--text-muted)]', strokeWidth: 1.5 };
/** How far each level of pages steps in under All Pages. */
const INDENT_PX = 14;

/**
 * A page's name in the title row of Pages: a pill that opens a menu. The menu
 * says where the page is, renames it, goes to all pages, and lists the pages
 * it belongs with, so the ones beside it are one click away. While the page
 * is being renamed the pill is a field.
 */
export function PageTitleControl({
  page,
  pages,
  title,
  renaming,
  onRenaming,
  onTitle,
  onEnter,
}: {
  page: PageInfo;
  pages: PageInfo[];
  /** The name as it is being typed; empty for a page that has none yet. */
  title: string;
  renaming: boolean;
  onRenaming: (renaming: boolean) => void;
  onTitle: (title: string) => void;
  /** Enter in the field: the name is done and the text is next. */
  onEnter: () => void;
}) {
  const open = usePageStore((state) => state.open);
  const [menuOpen, setMenuOpen] = useState(false);
  /** Rename was picked in the menu: the field comes once the menu is gone. */
  const renameNextRef = useRef(false);
  const place = useMemo(() => ['Pages', ...pageAncestors(pages, page.id).map((ancestor) => ancestor.title)].join(' / '), [pages, page.id]);
  const family = useMemo(() => pageFamilyRows(pages, page.id), [pages, page.id]);
  const shown = title.trim() || UNTITLED_PAGE;
  useEffect(() => {
    if (!renaming) renameNextRef.current = false;
  }, [renaming]);

  // The menu stays in place under the field: taken away in the moment it
  // closes, it would hand the focus on and take the caret from the field.
  return (
    <>
      {renaming ? <RenameField title={title} onTitle={onTitle} onDone={() => onRenaming(false)} onEnter={onEnter} /> : null}
    <DropdownMenu
      open={menuOpen}
      onOpenChange={setMenuOpen}
      // The field replaces the pill, so it comes once the menu is gone.
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen && renameNextRef.current) onRenaming(true);
      }}
    >
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          title={shown}
          hidden={renaming}
          data-page-title-pill
          className="no-drag -ml-1 inline-flex h-7 min-w-0 max-w-[min(46vw,320px)] flex-shrink items-center gap-[7px] rounded-full pl-[9px] pr-2 text-[13px] font-medium text-[var(--text-primary)] outline-none transition-colors hover:bg-[var(--sidebar-item-hover)] focus-visible:bg-[var(--sidebar-item-hover)] data-[popup-open]:bg-[var(--sidebar-item-hover)]"
        >
          <FileText className="h-[15px] w-[15px] flex-shrink-0 text-[var(--text-secondary)]" strokeWidth={1.6} />
          <span className={`min-w-0 truncate ${title.trim() ? '' : 'text-[var(--text-muted)]'}`}>{shown}</span>
          <ChevronDown className="h-3.5 w-3.5 flex-shrink-0 text-[var(--text-muted)]" strokeWidth={1.8} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        sideOffset={6}
        className="max-h-[min(440px,70vh)] w-[264px] overflow-y-auto p-1"
        data-page-title-menu
        // A closing menu hands the focus back to the pill. Before a rename there
        // is no pill to take it, and the hand-over would take the caret from the field.
        finalFocus={() => !renameNextRef.current}
      >
        <div className="flex items-center gap-2.5 py-[7px] pl-2 pr-1" data-page-title-head>
          <FileText className="h-[17px] w-[17px] flex-shrink-0 text-[var(--text-secondary)]" strokeWidth={1.5} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-medium leading-[18px] text-[var(--text-primary)]">{shown}</div>
            <div className="truncate text-[12px] leading-4 text-[var(--text-muted)]" data-page-title-place>
              {place}
            </div>
          </div>
          <button
            type="button"
            aria-label="Rename"
            title="Rename"
            data-page-rename
            onClick={() => {
              renameNextRef.current = true;
              setMenuOpen(false);
            }}
            className="no-drag inline-flex h-[26px] w-[26px] flex-shrink-0 items-center justify-center rounded-[7px] text-[var(--text-muted)] outline-none transition-colors hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)] focus-visible:bg-[var(--sidebar-item-hover)]"
          >
            <Pencil className="h-[15px] w-[15px]" strokeWidth={1.6} />
          </button>
        </div>
        <DropdownMenuItem className={`${MENU_ROW} pl-2`} data-page-title-all onSelect={() => open(null)}>
          <Files {...MENU_ICON} />
          All Pages
        </DropdownMenuItem>
        {family.map((row) => {
          const current = row.page.id === page.id;
          return (
            <DropdownMenuItem
              key={row.page.id}
              className={`${MENU_ROW} ${current ? 'bg-[var(--sidebar-item-hover)]' : ''}`}
              style={{ paddingLeft: 8 + (row.depth + 1) * INDENT_PX }}
              data-page-title-row={row.page.id}
              aria-current={current ? 'page' : undefined}
              onSelect={() => {
                if (!current) open(row.page.id);
              }}
            >
              <FileText {...MENU_ICON} />
              <span className="min-w-0 flex-1 truncate">{current ? shown : row.page.title}</span>
              {current ? <Check className="h-[15px] w-[15px] flex-shrink-0 text-[var(--text-secondary)]" strokeWidth={1.8} /> : null}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
    </>
  );
}

/** The pill while the page is renamed: what is typed is the name at once; Escape puts back the one it had. */
function RenameField({ title, onTitle, onDone, onEnter }: { title: string; onTitle: (title: string) => void; onDone: () => void; onEnter: () => void }) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const before = useRef(title);
  // Once the field is on screen, which is when this runs: it takes the caret, with the old name selected.
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);
  return (
    <label className="aegis-page-rename no-drag" data-page-rename-field>
      <FileText className="h-[15px] w-[15px] flex-shrink-0 text-[var(--text-secondary)]" strokeWidth={1.6} />
      <input
        ref={inputRef}
        value={title}
        placeholder={UNTITLED_PAGE}
        aria-label="Page title"
        spellCheck={false}
        data-page-title
        onChange={(event) => onTitle(event.target.value)}
        onBlur={onDone}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter' || event.key === 'ArrowDown') {
            event.preventDefault();
            onEnter();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            onTitle(before.current);
            onDone();
          }
        }}
      />
    </label>
  );
}
