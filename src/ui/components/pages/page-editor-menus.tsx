import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { EditorSelection, Prec, type Extension } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { createPageLink, type PageInfo } from '../../../shared/pages';
import { Bold, Code, FileText, Heading1, Heading2, Heading3, Italic, Link, List, ListChecks, ListOrdered, MessageCircle, Minus, Quote, Sparkles, Table } from '../icons';

/** A passage of a page: where it is and what it says. */
export interface PagePassage {
  from: number;
  to: number;
  text: string;
}

interface MenuHandlers {
  pages: PageInfo[];
  pageId: string;
  /** Hand the page, or a passage of it, to an agent. */
  onAsk(passage: PagePassage | null): void;
  /** Start a comment on a passage. */
  onComment(passage: PagePassage): void;
}

interface SlashItem {
  id: string;
  group: 'Agent' | 'Blocks' | 'Pages';
  label: string;
  icon: ReactNode;
  /** More words it is found by. */
  words?: string;
  /** Replaces the typed `/…` (from `from` to `to`). */
  run(view: EditorView, from: number, to: number): void;
}

interface SlashState {
  /** Where the `/` is. */
  from: number;
  to: number;
  query: string;
  left: number;
  top: number;
  bottom: number;
}

interface SelectionState extends PagePassage {
  left: number;
  top: number;
}

const ICON = { className: 'h-4 w-4 flex-shrink-0 text-[var(--text-muted)]', strokeWidth: 1.6 };

/** Puts `text` in place of a range and the caret `caret` characters into it (at its end by default). */
function put(view: EditorView, from: number, to: number, text: string, caret = text.length): void {
  view.dispatch({ changes: { from, to, insert: text }, selection: EditorSelection.cursor(from + caret), userEvent: 'input', scrollIntoView: true });
  view.focus();
}

const BLOCKS: SlashItem[] = [
  { id: 'h1', group: 'Blocks', label: 'Heading 1', words: 'title h1', icon: <Heading1 {...ICON} />, run: (view, from, to) => put(view, from, to, '# ') },
  { id: 'h2', group: 'Blocks', label: 'Heading 2', words: 'subtitle h2', icon: <Heading2 {...ICON} />, run: (view, from, to) => put(view, from, to, '## ') },
  { id: 'h3', group: 'Blocks', label: 'Heading 3', words: 'h3', icon: <Heading3 {...ICON} />, run: (view, from, to) => put(view, from, to, '### ') },
  { id: 'todo', group: 'Blocks', label: 'To-do list', words: 'todo task checkbox check', icon: <ListChecks {...ICON} />, run: (view, from, to) => put(view, from, to, '- [ ] ') },
  { id: 'bullet', group: 'Blocks', label: 'Bulleted list', words: 'unordered ul', icon: <List {...ICON} />, run: (view, from, to) => put(view, from, to, '- ') },
  { id: 'number', group: 'Blocks', label: 'Numbered list', words: 'ordered ol', icon: <ListOrdered {...ICON} />, run: (view, from, to) => put(view, from, to, '1. ') },
  { id: 'quote', group: 'Blocks', label: 'Quote', words: 'blockquote', icon: <Quote {...ICON} />, run: (view, from, to) => put(view, from, to, '> ') },
  {
    id: 'table',
    group: 'Blocks',
    label: 'Table',
    words: 'grid columns',
    icon: <Table {...ICON} />,
    run: (view, from, to) => put(view, from, to, '| Column | Column |\n| --- | --- |\n|  |  |\n', 2),
  },
  { id: 'code', group: 'Blocks', label: 'Code block', words: 'snippet pre', icon: <Code {...ICON} />, run: (view, from, to) => put(view, from, to, '```\n\n```\n', 4) },
  { id: 'divider', group: 'Blocks', label: 'Divider', words: 'rule line hr separator', icon: <Minus {...ICON} />, run: (view, from, to) => put(view, from, to, '---\n') },
];

const matches = (item: { label: string; words?: string }, query: string) => {
  const words = `${item.label} ${item.words ?? ''}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => words.includes(word));
};

/** A `/` at the start of a line (after a list or quote marker too), with what was typed after it. */
function slashAt(view: EditorView): { from: number; to: number; query: string } | null {
  const selection = view.state.selection.main;
  if (!selection.empty || !view.hasFocus) return null;
  const line = view.state.doc.lineAt(selection.head);
  const before = line.text.slice(0, selection.head - line.from);
  const found = /^(\s*(?:(?:[-*+]|\d+\.|>)\s+)?(?:\[[ xX]\]\s+)?)\/([^/]{0,24})$/.exec(before);
  if (!found || /^\s/.test(found[2])) return null;
  return { from: line.from + found[1].length, to: selection.head, query: found[2] };
}

/** Wraps the selection in a marker, or takes the marker off a selection that has it. */
function toggleMarker(view: EditorView, marker: string): void {
  const { from, to } = view.state.selection.main;
  const text = view.state.sliceDoc(from, to);
  const inside = text.length >= marker.length * 2 && text.startsWith(marker) && text.endsWith(marker);
  // A lone `*` beside the selection that is half of a `**` is bold's, not italic's.
  const partOfLonger = marker === '*' && (view.state.sliceDoc(Math.max(0, from - 2), from) === '**' || view.state.sliceDoc(to, to + 2) === '**');
  const around = !partOfLonger && view.state.sliceDoc(Math.max(0, from - marker.length), from) === marker && view.state.sliceDoc(to, to + marker.length) === marker;
  if (inside) {
    const bare = text.slice(marker.length, text.length - marker.length);
    view.dispatch({ changes: { from, to, insert: bare }, selection: EditorSelection.range(from, from + bare.length), userEvent: 'input' });
  } else if (around) {
    view.dispatch({
      changes: [
        { from: from - marker.length, to: from },
        { from: to, to: to + marker.length },
      ],
      selection: EditorSelection.range(from - marker.length, to - marker.length),
      userEvent: 'input',
    });
  } else {
    view.dispatch({ changes: { from, to, insert: `${marker}${text}${marker}` }, selection: EditorSelection.range(from + marker.length, to + marker.length), userEvent: 'input' });
  }
  view.focus();
}

function makeLink(view: EditorView): void {
  const { from, to } = view.state.selection.main;
  const text = view.state.sliceDoc(from, to);
  // The caret lands between the brackets, where the address goes.
  view.dispatch({ changes: { from, to, insert: `[${text}]()` }, selection: EditorSelection.cursor(from + text.length + 3), userEvent: 'input' });
  view.focus();
}

/**
 * Where a place in the text is on screen, or null when it is out of sight:
 * scrolled past an edge of whatever the text scrolls in.
 */
function placeInSight(view: EditorView, pos: number, side?: -1 | 1): { left: number; top: number; bottom: number } | null {
  const at = view.coordsAtPos(pos, side);
  if (!at) return null;
  let top = 0;
  let bottom = window.innerHeight;
  for (let element: Element | null = view.scrollDOM; element; element = element.parentElement) {
    if (getComputedStyle(element).overflowY === 'visible') continue;
    const rect = element.getBoundingClientRect();
    top = Math.max(top, rect.top);
    bottom = Math.min(bottom, rect.bottom);
  }
  return at.bottom > top && at.top < bottom ? at : null;
}

const MENU_ITEM = 'flex h-8 w-full cursor-default select-none items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] text-[var(--text-primary)]';
const BAR_BUTTON = 'inline-flex h-7 flex-shrink-0 cursor-default select-none items-center gap-1.5 rounded-md px-2 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-primary)]';
const SLASH_MENU_HEIGHT = 340;

/**
 * The page editor's two menus: `/` at the start of a line for blocks, pages
 * and the agent, and a bar over selected text. Returns what to build into
 * the editor (once) and what to render beside it.
 */
export function usePageEditorMenus(getView: () => EditorView | null, handlers: MenuHandlers): { extensions: Extension[]; overlays: ReactNode } {
  const [slash, setSlash] = useState<SlashState | null>(null);
  const [active, setActive] = useState(0);
  const [selection, setSelection] = useState<SelectionState | null>(null);
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  /** The `/` the person closed the menu on: it stays closed until they leave it. */
  const dismissedRef = useRef<number | null>(null);
  const draggingRef = useRef(false);
  const keysRef = useRef<{ open: boolean; move(step: number): void; pick(): void; close(): void }>({ open: false, move: () => {}, pick: () => {}, close: () => {} });
  const getViewRef = useRef(getView);
  getViewRef.current = getView;
  const menuRef = useRef<HTMLDivElement | null>(null);
  /** The highlight was moved with the keys: the list scrolls to keep it in sight. */
  const movedByKeyRef = useRef(false);

  const items = useMemo<SlashItem[]>(() => {
    if (!slash) return [];
    const ask: SlashItem = {
      id: 'ask',
      group: 'Agent',
      label: 'Ask agent',
      words: 'ai write draft continue',
      icon: <Sparkles {...ICON} />,
      run: (view, from, to) => {
        view.dispatch({ changes: { from, to, insert: '' }, userEvent: 'input' });
        handlersRef.current.onAsk(null);
      },
    };
    const linked: SlashItem[] = [...handlers.pages]
      .filter((page) => page.id !== handlers.pageId)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((page) => ({
        id: `page:${page.id}`,
        group: 'Pages' as const,
        label: page.title,
        icon: <FileText {...ICON} />,
        run: (view: EditorView, from: number, to: number) => put(view, from, to, `[${page.title}](${createPageLink(page.id)}) `),
      }));
    const found = (list: SlashItem[]) => list.filter((item) => matches(item, slash.query));
    return [...found([ask]), ...found(BLOCKS), ...found(linked).slice(0, slash.query ? 6 : 3)];
  }, [slash, handlers.pages, handlers.pageId]);

  const shown = slash && items.length ? slash : null;
  const index = Math.min(active, Math.max(0, items.length - 1));

  keysRef.current = {
    open: Boolean(shown),
    move: (step) => {
      movedByKeyRef.current = true;
      setActive((items.length + index + step) % items.length);
    },
    pick: () => {
      const view = getView();
      const item = items[index];
      if (view && shown && item) item.run(view, shown.from, shown.to);
    },
    close: () => {
      dismissedRef.current = shown?.from ?? null;
      setSlash(null);
    },
  };

  /** Works out both menus from where the caret and the selection are, and where that is on screen. */
  const refresh = useCallback((view: EditorView) => {
    const at = slashAt(view);
    if (!at) dismissedRef.current = null;
    if (at && dismissedRef.current !== at.from) {
      const start = placeInSight(view, at.from);
      setSlash((previous) => {
        if (previous?.from !== at.from || previous.query !== at.query) setActive(0);
        return start ? { ...at, left: start.left, top: start.top, bottom: start.bottom } : null;
      });
    } else {
      setSlash(null);
    }

    const range = view.state.selection.main;
    const text = range.empty ? '' : view.state.sliceDoc(range.from, range.to);
    const start = !draggingRef.current && view.hasFocus && text.trim() ? placeInSight(view, range.from, 1) : null;
    setSelection(start ? { from: range.from, to: range.to, text, left: start.left, top: start.top } : null);
  }, []);

  const extensions = useMemo<Extension[]>(() => {
    const key = (run: (keys: typeof keysRef.current) => void) => () => {
      if (!keysRef.current.open) return false;
      run(keysRef.current);
      return true;
    };
    return [
      EditorView.updateListener.of((update) => {
        if (update.docChanged || update.selectionSet || update.focusChanged || update.geometryChanged) refresh(update.view);
      }),
      EditorView.domEventHandlers({
        mousedown: () => {
          draggingRef.current = true;
          setSelection(null);
          return false;
        },
        mouseup: (_event, view) => {
          draggingRef.current = false;
          // After the click has set the selection.
          window.setTimeout(() => refresh(view), 0);
          return false;
        },
        blur: () => {
          // A click in a menu keeps the focus (it prevents the default), so a blur is the person leaving.
          setSlash(null);
          setSelection(null);
          return false;
        },
      }),
      Prec.highest(
        keymap.of([
          { key: 'ArrowDown', run: key((keys) => keys.move(1)) },
          { key: 'ArrowUp', run: key((keys) => keys.move(-1)) },
          { key: 'Enter', run: key((keys) => keys.pick()) },
          { key: 'Tab', run: key((keys) => keys.pick()) },
          { key: 'Escape', run: key((keys) => keys.close()) },
        ]),
      ),
    ];
  }, [refresh]);

  // The menus are placed by coordinates, so they are placed again when the
  // text scrolls: they go along with it, leave once their place in it is out
  // of sight and are back when it is in sight again. The slash menu's own list
  // scrolling, and anything else scrolling on screen (a chat beside the page),
  // moves nothing here.
  useEffect(() => {
    const follow = (event: Event) => {
      const view = getViewRef.current();
      if (!view) return;
      if (event.target instanceof Element && !event.target.contains(view.dom)) return;
      refresh(view);
    };
    const close = () => {
      setSlash(null);
      setSelection(null);
    };
    window.addEventListener('scroll', follow, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', follow, true);
      window.removeEventListener('resize', close);
    };
  }, [refresh]);

  // Moving through the list with the keys keeps the highlighted row in sight;
  // the first and last rows bring their end of the list with them.
  useEffect(() => {
    if (!movedByKeyRef.current) return;
    movedByKeyRef.current = false;
    const menu = menuRef.current;
    if (!menu) return;
    if (index === 0) menu.scrollTop = 0;
    else if (index === items.length - 1) menu.scrollTop = menu.scrollHeight;
    else menu.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [index, items.length]);

  const keepFocus = (event: React.MouseEvent) => event.preventDefault();
  const onSelection = (run: (view: EditorView, passage: PagePassage) => void) => () => {
    const view = getView();
    if (!view || !selection) return;
    run(view, { from: selection.from, to: selection.to, text: selection.text });
  };

  const below = shown ? window.innerHeight - shown.bottom > SLASH_MENU_HEIGHT : true;
  let group = '';
  const overlays = createPortal(
    <>
      {shown ? (
        <div
          role="listbox"
          aria-label="Insert"
          data-page-slash-menu
          ref={menuRef}
          onMouseDown={keepFocus}
          className="popover-surface fixed z-[9999] max-h-[340px] w-[248px] overflow-y-auto overscroll-contain p-1.5"
          style={{ left: Math.min(shown.left, window.innerWidth - 260), ...(below ? { top: shown.bottom + 6 } : { bottom: window.innerHeight - shown.top + 6 }) }}
        >
          {items.map((item, at) => {
            const heading = item.group !== group ? item.group : null;
            group = item.group;
            return (
              <div key={item.id}>
                {heading ? (
                  <div className={`px-2.5 pb-1 text-[11.5px] font-medium text-[var(--text-muted)] ${at ? 'mt-1 border-t border-[var(--border)] pt-2' : 'pt-1'}`}>{heading}</div>
                ) : null}
                <div
                  role="option"
                  aria-selected={at === index}
                  data-page-slash-item={item.id}
                  className={`${MENU_ITEM} ${at === index ? 'bg-[var(--bg-tertiary)]' : ''}`}
                  onMouseEnter={() => {
                    movedByKeyRef.current = false;
                    setActive(at);
                  }}
                  onClick={() => {
                    const view = getView();
                    if (view) item.run(view, shown.from, shown.to);
                  }}
                >
                  {item.icon}
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
      {selection && !shown ? (
        <div
          role="toolbar"
          aria-label="Selection"
          data-page-selection-bar
          onMouseDown={keepFocus}
          className="popover-surface fixed z-[9998] flex items-center gap-0.5 p-1"
          style={{ left: Math.max(8, Math.min(selection.left, window.innerWidth - 330)), top: Math.max(8, selection.top - 44) }}
        >
          <button type="button" className={BAR_BUTTON} data-page-selection-ask onClick={onSelection((_view, passage) => handlersRef.current.onAsk(passage))}>
            <Sparkles className="h-3.5 w-3.5" strokeWidth={1.7} />
            Ask
          </button>
          <button type="button" className={BAR_BUTTON} data-page-selection-comment onClick={onSelection((_view, passage) => handlersRef.current.onComment(passage))}>
            <MessageCircle className="h-3.5 w-3.5" strokeWidth={1.7} />
            Comment
          </button>
          <span className="mx-1 h-4 w-px bg-[var(--border)]" aria-hidden="true" />
          <button type="button" className={BAR_BUTTON} aria-label="Bold" title="Bold" data-page-selection-bold onClick={onSelection((view) => toggleMarker(view, '**'))}>
            <Bold className="h-3.5 w-3.5" strokeWidth={2} />
          </button>
          <button type="button" className={BAR_BUTTON} aria-label="Italic" title="Italic" onClick={onSelection((view) => toggleMarker(view, '*'))}>
            <Italic className="h-3.5 w-3.5" strokeWidth={2} />
          </button>
          <button type="button" className={BAR_BUTTON} aria-label="Code" title="Code" onClick={onSelection((view) => toggleMarker(view, '`'))}>
            <Code className="h-3.5 w-3.5" strokeWidth={2} />
          </button>
          <button type="button" className={BAR_BUTTON} aria-label="Link" title="Link" onClick={onSelection((view) => makeLink(view))}>
            <Link className="h-3.5 w-3.5" strokeWidth={2} />
          </button>
        </div>
      ) : null}
    </>,
    document.body,
  );

  return { extensions, overlays };
}
