import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { EditorSelection, StateEffect, StateField, type ChangeSpec, type EditorState, type Extension, type Text } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';

/** A block of a page: whole lines, from the start of its first to the end of its last. */
export interface PageBlock {
  from: number;
  to: number;
}

/** Front matter at the very top is one thing and stays where it is. */
const FRONTMATTER = /^---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;

/**
 * The blocks of a page, top to bottom: what Markdown has at its top level. A
 * paragraph, a heading, a code block, a quote, a table and a picture are each
 * one; a list is one as a whole, with everything nested in it.
 */
export function pageBlocks(state: EditorState): PageBlock[] {
  const tree = ensureSyntaxTree(state, state.doc.length, 200) ?? syntaxTree(state);
  const head = FRONTMATTER.exec(state.sliceDoc(0, Math.min(state.doc.length, 4000)));
  const skip = head ? head[0].length : 0;
  const blocks: PageBlock[] = [];
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
    if (node.to <= node.from || node.from < skip) continue;
    const from = state.doc.lineAt(node.from).from;
    // A node may end on the line break after its last line.
    const last = state.doc.lineAt(node.to);
    const to = last.from === node.to && last.from > from ? last.from - 1 : last.to;
    const previous = blocks[blocks.length - 1];
    // Two nodes that share a line are moved together.
    if (previous && from <= previous.to) previous.to = Math.max(previous.to, to);
    else blocks.push({ from, to });
  }
  return blocks;
}

/** Where a dragged block is let go. */
export interface PageDrop {
  /** The space between blocks it goes into: 0 is above the first block, n under the last. */
  gap: number;
  /**
   * Where in that space: on the blank line with this index (0 is the first),
   * right `above` the block that is under the space, or right `under` the
   * block that is over it.
   */
  where: number | 'above' | 'under';
}

/**
 * The spaces around a page's blocks, counted in blank lines: `sizes[i]` is
 * the space above block i, and the last one the space under the last block.
 * `anchor` is where what stands above the first block ends, when anything
 * does (front matter); null when the first space starts the text.
 */
export function pageGaps(state: EditorState, blocks: readonly PageBlock[]): { sizes: number[]; anchor: number | null } {
  const lineOf = (pos: number) => state.doc.lineAt(pos).number;
  const head = FRONTMATTER.exec(state.sliceDoc(0, Math.min(state.doc.length, 4000)));
  const anchor = head && blocks.length ? state.doc.lineAt(Math.max(0, head[0].length - 1)).to : null;
  const sizes = blocks.map((block, i) => lineOf(block.from) - (i > 0 ? lineOf(blocks[i - 1].to) : anchor !== null ? lineOf(anchor) : 0) - 1);
  sizes.push(blocks.length ? state.doc.lines - lineOf(blocks[blocks.length - 1].to) : 0);
  return { sizes, anchor };
}

/**
 * Moves block `index` to where it was let go. The block keeps its text, and so
 * does everything else: only blank lines change. Let go on a blank line, the
 * block takes that line and the blank lines around it stay. Let go on a
 * block's upper or lower half, it goes right above or under that block. Where
 * it came from, the space closes to what was on the wider side of it. A blank
 * line is kept, or made, wherever two blocks meet, so none runs into its
 * neighbour. Null when the block would stay where it is.
 */
export function movePageBlock(state: EditorState, blocks: readonly PageBlock[], index: number, drop: PageDrop): { changes: ChangeSpec[]; caret: number } | null {
  const count = blocks.length;
  if (index < 0 || index >= count || drop.gap < 0 || drop.gap > count) return null;
  const { sizes, anchor } = pageGaps(state, blocks);
  const br = state.lineBreak;
  const text = state.sliceDoc(blocks[index].from, blocks[index].to);
  // A space as text: from the end of what is over it to the start of what is under it.
  const from = (gap: number) => (gap > 0 ? blocks[gap - 1].to : (anchor ?? 0));
  const to = (gap: number) => (gap < count ? blocks[gap].from : state.doc.length);
  const hasOver = (gap: number) => gap > 0 || anchor !== null;
  const blank = (lines: number, over: boolean, under: boolean) => br.repeat(Math.max(0, lines) + (over && under ? 1 : 0));
  /** Blank lines over and under the block, each at least what its neighbour needs, giving way to each other first. */
  const settle = (above: number, below: number, over: boolean, under: boolean): [number, number] => {
    const least = [over ? 1 : 0, under ? 1 : 0];
    if (above < least[0]) {
      below = Math.max(least[1], below - (least[0] - above));
      above = least[0];
    }
    if (below < least[1]) {
      above = Math.max(least[0], above - (least[1] - below));
      below = least[1];
    }
    return [above, below];
  };
  const placed = (above: number, below: number, over: boolean, under: boolean) => blank(above, over, true) + text + blank(below, true, under);
  const { where } = drop;

  // Within the space it is in, the block only moves up or down through its
  // blank lines: as many as there were, shared out anew over and under it.
  if (drop.gap === index || drop.gap === index + 1) {
    const before = sizes[index];
    const after = sizes[index + 1];
    const total = before + after;
    const over = hasOver(index);
    const under = index < count - 1;
    let above: number;
    if (drop.gap === index) {
      if (where === 'above') return null;
      above = where === 'under' ? 1 : Math.min(Math.max(0, where), Math.max(0, before - 1));
    } else {
      if (where === 'under') return null;
      above = where === 'above' ? total - 1 : before + 1 + Math.min(Math.max(0, where), Math.max(0, after - 1));
    }
    const [over_, under_] = settle(Math.min(above, total), total - Math.min(above, total), over, under);
    if (over_ === before && under_ === after) return null;
    return { changes: [{ from: from(index), to: to(index + 1), insert: placed(over_, under_, over, under) }], caret: from(index) + blank(over_, over, true).length };
  }

  // Out of its space: that one closes, by the block's own line and one of the
  // blank lines that kept it apart.
  const overHere = hasOver(index);
  const underHere = index < count - 1;
  let closed = Math.max(0, sizes[index] + sizes[index + 1] - 1);
  if (overHere && underHere) closed = Math.max(1, closed);
  const removal: ChangeSpec = { from: from(index), to: to(index + 1), insert: blank(closed, overHere, underHere) };

  // Into another: on the blank line let go on, which it takes, or right
  // beside the block let go on, where the blank lines of the space stay on its far side.
  const size = sizes[drop.gap];
  const over = hasOver(drop.gap);
  const under = drop.gap < count;
  let above: number;
  let below: number;
  if (where === 'under') {
    above = over ? 1 : 0;
    below = under ? Math.max(1, size - 1) : size;
  } else if (where === 'above') {
    below = under ? 1 : 0;
    above = over ? Math.max(1, size - 1) : size;
  } else {
    above = Math.min(Math.max(0, where), Math.max(0, size - 1));
    below = Math.max(0, size - 1 - above);
  }
  [above, below] = settle(above, below, over, under);
  const changes: ChangeSpec[] = [removal, { from: from(drop.gap), to: to(drop.gap), insert: placed(above, below, over, under) }];
  const caret = state.changes(changes).mapPos(from(drop.gap), -1) + blank(above, over, true).length;
  return { changes, caret };
}

/** The block a place in the text is in, if it is in one. */
function blockAt(state: EditorState, pos: number): PageBlock | null {
  const blocks = pageBlocks(state);
  let low = 0;
  let high = blocks.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (blocks[mid].to < pos) low = mid + 1;
    else if (blocks[mid].from > pos) high = mid - 1;
    else return blocks[mid];
  }
  return null;
}

const setDragged = StateEffect.define<PageBlock | null>();
const draggedLine = Decoration.line({ class: 'aegis-page-block-lifted' });

/** The lines of the block that is being dragged: they fade while a copy of them follows the pointer. */
const draggedField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (!effect.is(setDragged)) continue;
      if (!effect.value) return Decoration.none;
      const first = tr.state.doc.lineAt(Math.min(effect.value.from, tr.state.doc.length)).number;
      const last = tr.state.doc.lineAt(Math.min(effect.value.to, tr.state.doc.length)).number;
      const lines = [];
      for (let number = first; number <= last; number += 1) lines.push(draggedLine.range(tr.state.doc.line(number).from));
      return Decoration.set(lines);
    }
    return tr.docChanged ? Decoration.none : value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const GRIP =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="9" cy="5.5" r="1.6"/><circle cx="15" cy="5.5" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18.5" r="1.6"/><circle cx="15" cy="18.5" r="1.6"/></svg>';
/** How far the pointer goes before a press on the handle is a drag. */
const DRAG_START_PX = 4;
/** How near the top or bottom of the text's view the pointer scrolls it. */
const SCROLL_EDGE_PX = 56;

interface Dragging {
  pointerId: number;
  startX: number;
  startY: number;
  block: PageBlock;
  blocks: PageBlock[];
  /** The text as it was when the handle was pressed. */
  doc: Text;
  index: number;
  /** The line number of what stands above the first block; 0 when nothing does. */
  anchorLine: number;
  lifted: boolean;
  /** What letting go now would do; null while that is nothing. */
  move: ReturnType<typeof movePageBlock>;
  x: number;
  y: number;
  frame: number;
}

/**
 * Blocks are moved by a handle. It shows left of the block the pointer is
 * over; dragging it lifts a copy of the block, a line shows where it would
 * land, and letting go puts it there. A press without a drag selects the
 * block. Everything it draws stands beside the text, never in it.
 */
class BlockDrag {
  private readonly host: HTMLElement;
  private readonly handle: HTMLButtonElement;
  private readonly target: HTMLDivElement;
  private ghost: HTMLDivElement | null = null;
  private hovered: PageBlock | null = null;
  private dragging: Dragging | null = null;

  constructor(private readonly view: EditorView) {
    // The handle stands in the margin left of the text, which is outside the editor's own box.
    this.host = view.dom.closest<HTMLElement>('.aegis-md-codemirror-root') ?? view.dom;
    this.handle = document.createElement('button');
    this.handle.type = 'button';
    this.handle.className = 'aegis-page-block-handle';
    this.handle.title = 'Drag to move';
    this.handle.setAttribute('aria-label', 'Drag to move');
    this.handle.tabIndex = -1;
    this.handle.hidden = true;
    this.handle.innerHTML = GRIP;
    this.target = document.createElement('div');
    this.target.className = 'aegis-page-block-target';
    this.target.hidden = true;
    view.dom.append(this.handle, this.target);

    this.host.addEventListener('mousemove', this.onMouseMove);
    this.host.addEventListener('mouseleave', this.onMouseLeave);
    this.handle.addEventListener('pointerdown', this.onPointerDown);
    this.handle.addEventListener('pointermove', this.onPointerMove);
    this.handle.addEventListener('pointerup', this.onPointerUp);
    this.handle.addEventListener('pointercancel', this.cancel);
    // A press on the handle is not a click into the text: the caret stays where it is.
    this.handle.addEventListener('mousedown', (event) => event.preventDefault());
  }

  update(update: ViewUpdate): void {
    // Typing moves the text under a handle that was placed for what was there.
    if (update.docChanged && !this.dragging) this.hide();
  }

  destroy(): void {
    this.cancel();
    this.host.removeEventListener('mousemove', this.onMouseMove);
    this.host.removeEventListener('mouseleave', this.onMouseLeave);
    this.handle.remove();
    this.target.remove();
  }

  private hide(): void {
    this.hovered = null;
    this.handle.hidden = true;
  }

  /** Where the text column starts, and how wide it is, on screen. */
  private column(): { left: number; width: number } {
    const content = this.view.contentDOM;
    const rect = content.getBoundingClientRect();
    const style = getComputedStyle(content);
    const left = rect.left + (parseFloat(style.paddingLeft) || 0);
    return { left, width: rect.right - (parseFloat(style.paddingRight) || 0) - left };
  }

  /** A block's top and bottom on screen. */
  private span(block: PageBlock): { top: number; bottom: number } {
    const length = this.view.state.doc.length;
    return {
      top: this.view.lineBlockAt(Math.min(block.from, length)).top + this.view.documentTop,
      bottom: this.view.lineBlockAt(Math.min(block.to, length)).bottom + this.view.documentTop,
    };
  }

  private readonly onMouseMove = (event: MouseEvent): void => {
    if (this.dragging) return;
    // A button held is a selection being made in the text.
    if (event.buttons !== 0 || event.target === this.handle || this.handle.contains(event.target as Node)) return;
    const view = this.view;
    const column = this.column();
    const pos = view.posAtCoords({ x: column.left + 1, y: event.clientY }, false);
    const block = blockAt(view.state, pos);
    const span = block ? this.span(block) : null;
    if (!block || !span || event.clientY < span.top - 2 || event.clientY > span.bottom + 2) {
      this.hide();
      return;
    }
    if (this.hovered && this.hovered.from === block.from && this.hovered.to === block.to && !this.handle.hidden) return;
    this.hovered = block;
    // Level with the block's first line of text. Where the block starts with
    // something drawn in place of its text (the head of a code block, a
    // picture), there is no such line to ask for: the top of the block serves.
    const first = view.coordsAtPos(block.from, 1);
    const line = view.lineBlockAt(block.from);
    const lineTop = line.top + view.documentTop;
    const inLine = first && first.bottom - first.top > 4 && first.top >= lineTop - 2 && first.bottom <= lineTop + line.height + 2;
    const middle = inLine ? (first.top + first.bottom) / 2 : lineTop + Math.min(line.height, 32) / 2;
    const base = view.dom.getBoundingClientRect();
    this.handle.style.top = `${Math.round(middle - base.top - 11)}px`;
    this.handle.style.left = `${Math.round(column.left - base.left - 26)}px`;
    this.handle.hidden = false;
  };

  private readonly onMouseLeave = (): void => {
    if (!this.dragging) this.hide();
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || !this.hovered) return;
    event.preventDefault();
    const blocks = pageBlocks(this.view.state);
    const index = blocks.findIndex((block) => block.from === this.hovered!.from);
    if (index < 0) return;
    this.handle.setPointerCapture(event.pointerId);
    this.dragging = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      block: blocks[index],
      blocks,
      doc: this.view.state.doc,
      index,
      anchorLine: (() => {
        const { anchor } = pageGaps(this.view.state, blocks);
        return anchor === null ? 0 : this.view.state.doc.lineAt(anchor).number;
      })(),
      lifted: false,
      move: null,
      x: event.clientX,
      y: event.clientY,
      frame: 0,
    };
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    const drag = this.dragging;
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (!drag.lifted) {
      if (Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < DRAG_START_PX) return;
      this.lift(drag);
    }
    this.place(drag);
  };

  /** The drag begins: a copy of the block follows the pointer, and the block itself fades. */
  private lift(drag: Dragging): void {
    drag.lifted = true;
    const view = this.view;
    const span = this.span(drag.block);
    const column = this.column();
    const ghost = document.createElement('div');
    ghost.className = 'aegis-page-block-ghost';
    const inner = document.createElement('div');
    inner.className = 'cm-content cm-lineWrapping';
    inner.style.width = `${Math.round(column.width)}px`;
    for (const child of Array.from(view.contentDOM.children)) {
      const rect = child.getBoundingClientRect();
      const middle = (rect.top + rect.bottom) / 2;
      if (rect.height > 0 && middle >= span.top - 1 && middle <= span.bottom + 1) inner.append(child.cloneNode(true));
    }
    ghost.append(inner);
    ghost.style.left = `${Math.round(column.left - 9)}px`;
    view.dom.append(ghost);
    this.ghost = ghost;
    document.documentElement.classList.add('aegis-page-block-dragging');
    window.addEventListener('keydown', this.onKeyDown, true);
    view.dispatch({ effects: setDragged.of(drag.block) });
    drag.frame = window.requestAnimationFrame(this.scrollNearEdge);
  }

  /**
   * Where letting go at this height would put the block, and where the line
   * that says so is drawn: on the blank line the pointer is over, or right
   * above or under the block it is over, by which half.
   */
  private dropAt(drag: Dragging, y: number): { drop: PageDrop; lineY: number } | null {
    const view = this.view;
    const row = view.lineBlockAtHeight(y - view.documentTop);
    const line = view.state.doc.lineAt(Math.min(row.from, view.state.doc.length));
    const { blocks } = drag;
    // How many blocks end above this line.
    let gap = 0;
    while (gap < blocks.length && blocks[gap].to < line.from) gap += 1;
    const block = gap < blocks.length && blocks[gap].from <= line.from ? blocks[gap] : null;
    if (block) {
      if (gap === drag.index) return null;
      const span = this.span(block);
      return y < (span.top + span.bottom) / 2 ? { drop: { gap, where: 'above' }, lineY: span.top - 5 } : { drop: { gap: gap + 1, where: 'under' }, lineY: span.bottom + 5 };
    }
    const over = gap > 0 ? view.state.doc.lineAt(blocks[gap - 1].to).number : drag.anchorLine;
    return { drop: { gap, where: line.number - over - 1 }, lineY: row.top + view.documentTop + row.height / 2 };
  }

  /** Follows the pointer: the copy goes with it, and the line marks where the block would land. */
  private place(drag: Dragging): void {
    const at = this.dropAt(drag, drag.y);
    drag.move = at ? movePageBlock(this.view.state, drag.blocks, drag.index, at.drop) : null;
    // Where it would stay as it is, there is no line.
    const lineY = at && drag.move ? at.lineY : null;

    // The copy hangs from the pointer by its first line. Where that would put
    // it over the line, it hangs just under the line instead, so the place it
    // would land in is never behind it.
    if (this.ghost) {
      let top = drag.y - 14;
      if (lineY !== null && lineY > top - 6 && lineY < top + this.ghost.offsetHeight) top = lineY + 6;
      this.ghost.style.top = `${Math.round(top)}px`;
    }
    if (lineY === null) {
      this.target.hidden = true;
      return;
    }
    const base = this.view.dom.getBoundingClientRect();
    const column = this.column();
    this.target.style.top = `${Math.round(lineY - base.top - 1)}px`;
    this.target.style.left = `${Math.round(column.left - base.left)}px`;
    this.target.style.width = `${Math.round(column.width)}px`;
    this.target.hidden = false;
  }

  /** Near the top or bottom edge of the text's view, the text scrolls under the pointer. */
  private readonly scrollNearEdge = (): void => {
    const drag = this.dragging;
    if (!drag || !drag.lifted) return;
    const scroller = this.view.dom.closest<HTMLElement>('.aegis-md-main') ?? this.view.scrollDOM;
    const rect = scroller.getBoundingClientRect();
    const over = drag.y < rect.top + SCROLL_EDGE_PX ? drag.y - (rect.top + SCROLL_EDGE_PX) : drag.y > rect.bottom - SCROLL_EDGE_PX ? drag.y - (rect.bottom - SCROLL_EDGE_PX) : 0;
    if (over) {
      const before = scroller.scrollTop;
      scroller.scrollTop += Math.max(-18, Math.min(18, over / 3));
      if (scroller.scrollTop !== before) this.place(drag);
    }
    drag.frame = window.requestAnimationFrame(this.scrollNearEdge);
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    this.cancel();
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    const drag = this.dragging;
    if (!drag || event.pointerId !== drag.pointerId) return;
    const view = this.view;
    if (!drag.lifted) {
      // A press without a drag: the block is selected, to copy or delete as a whole.
      this.end();
      view.dispatch({ selection: EditorSelection.range(drag.block.from, drag.block.to), userEvent: 'select' });
      view.focus();
      return;
    }
    // Only for the text the drag began on: one that changed meanwhile is left as it is.
    const move = view.state.doc.eq(drag.doc) ? drag.move : null;
    this.end();
    if (move) {
      view.dispatch({ changes: move.changes, selection: EditorSelection.cursor(move.caret), effects: setDragged.of(null), userEvent: 'move.drop' });
      view.focus();
    } else {
      view.dispatch({ effects: setDragged.of(null) });
    }
  };

  private readonly cancel = (): void => {
    const lifted = this.dragging?.lifted;
    this.end();
    if (lifted) this.view.dispatch({ effects: setDragged.of(null) });
  };

  /** Puts away what a drag drew. */
  private end(): void {
    const drag = this.dragging;
    this.dragging = null;
    if (drag) {
      window.cancelAnimationFrame(drag.frame);
      if (this.handle.hasPointerCapture(drag.pointerId)) this.handle.releasePointerCapture(drag.pointerId);
    }
    window.removeEventListener('keydown', this.onKeyDown, true);
    document.documentElement.classList.remove('aegis-page-block-dragging');
    this.ghost?.remove();
    this.ghost = null;
    this.target.hidden = true;
    this.hide();
  }
}

/** Blocks of a page can be picked up by a handle and put down between other blocks. */
export function pageBlockDrag(): Extension {
  return [draggedField, ViewPlugin.fromClass(BlockDrag)];
}
