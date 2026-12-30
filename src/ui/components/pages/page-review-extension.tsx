import { invertedEffects, isolateHistory } from '@codemirror/commands';
import { Facet, StateEffect, StateField, Text, type EditorState, type Extension, type Transaction } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { createRoot, type Root } from 'react-dom/client';
import { acceptReviewHunk, pageInlineChanges, pageReviewHunks, rebaseReview, rejectReviewHunk, type PageReviewHunk } from '../../../shared/page-review';
import type { AgentProvider } from '../../types';
import { PROVIDERS } from '../../utils/provider-catalog';
import { AgentProviderLogo } from '../AgentProviderLogo';
import { Check, Sparkles, X } from '../icons';

/** The text a page's review is against, and the agent whose changes wait. */
export interface PageReviewBase {
  base: string;
  by: string;
}

/** Sets or ends the review an editor shows; from the store, when the page is loaded or someone else changed it. */
export const setPageReview = StateEffect.define<PageReviewBase | null>();

interface PageReviewHandlers {
  /** The review moved on by the person's hand: the base to save with the page, or null when nothing is left. */
  onChange(review: PageReviewBase | null): void;
}

const handlersFacet = Facet.define<PageReviewHandlers, PageReviewHandlers | null>({ combine: (values) => values[0] ?? null });

interface ReviewValue {
  review: PageReviewBase | null;
  hunks: PageReviewHunk[];
  decorations: DecorationSet;
}

const NOTHING: ReviewValue = { review: null, hunks: [], decorations: Decoration.none };
const addedLine = Decoration.line({ class: 'aegis-page-added' });
const textOf = (state: EditorState) => state.doc.toString();

function providerOf(by: string): { id: AgentProvider; label: string } | null {
  return PROVIDERS.find((provider) => provider.id === by) ?? null;
}

type InlineChanges = ReturnType<typeof pageInlineChanges>;

const quoteNames = new Map([
  ['“', 'Opening double quote'], ['”', 'Closing double quote'],
  ['‘', 'Opening single quote'], ['’', 'Closing single quote'],
]);

// Whitespace gets a visible marker via CSS only. Keep the original characters
// in both the old text and the editable document, including tabs and spaces.
function changedParts(text: string, from: number, to: number) {
  const parts = [];
  for (const match of text.slice(from, to).matchAll(/[^ \t“”‘’]+|[ \t“”‘’]/g)) {
    const start = from + match.index!;
    const value = match[0];
    const space = value === ' ' ? 'Space' : value === '\t' ? 'Tab' : undefined;
    const quote = quoteNames.get(value);
    const attributes: Record<string, string> = {};
    if (space) attributes['data-space'] = attributes.title = space;
    if (quote) attributes['data-quote'] = attributes.title = quote;
    parts.push({ start, end: start + value.length, value, attributes });
  }
  return parts;
}

function OldLine({ line, changes }: { line: string; changes: InlineChanges }) {
  if (!changes) return <div className="aegis-page-hunk-removed">{line || ' '}</div>;
  let at = 0;
  const parts = [];
  for (const { fromA, toA } of changes) {
    parts.push(line.slice(at, fromA));
    for (const part of changedParts(line, fromA, toA)) {
      parts.push(<span key={part.start} className="aegis-page-del" {...part.attributes}>{part.value}</span>);
    }
    at = toA;
  }
  return <div className="aegis-page-hunk-before">{parts}{line.slice(at)}</div>;
}

/** One change by an agent, above the lines it wrote: who, what was there before, and the two answers. */
function ReviewHunkCard({ by, hunk, inline, onAccept, onReject }: { by: string; hunk: PageReviewHunk; inline: InlineChanges[]; onAccept: () => void; onReject: () => void }) {
  const provider = providerOf(by);
  const did = !hunk.removed.length ? 'added' : !hunk.added.length ? 'removed' : 'changed';
  const keepFocus = (event: React.MouseEvent) => event.preventDefault();
  return (
    <div className="aegis-page-hunk" data-page-hunk={did}>
      <div className="aegis-page-hunk-head">
        {provider ? <AgentProviderLogo provider={provider.id} className="h-3.5 w-3.5 flex-shrink-0" /> : <Sparkles className="h-3.5 w-3.5 flex-shrink-0" strokeWidth={1.7} />}
        <span className="font-medium text-[var(--text-primary)]">{provider?.label ?? 'Agent'}</span>
        <span>{did}</span>
        <span className="flex-1" />
        <button type="button" className="aegis-page-hunk-button" data-page-hunk-reject onMouseDown={keepFocus} onClick={onReject}>
          <X className="h-3 w-3" strokeWidth={2} />
          Reject
        </button>
        <button type="button" className="aegis-page-hunk-button is-primary" data-page-hunk-accept onMouseDown={keepFocus} onClick={onAccept}>
          <Check className="h-3 w-3" strokeWidth={2.2} />
          Accept
        </button>
      </div>
      {inline.length
        ? hunk.removed.map((line, i) => <OldLine key={i} line={line} changes={inline[i]} />)
        : hunk.removed.length > 0 && <div className="aegis-page-hunk-removed">{hunk.removed.join('\n') || ' '}</div>}
    </div>
  );
}

class ReviewHunkWidget extends WidgetType {
  private root: Root | null = null;

  constructor(
    private readonly index: number,
    private readonly hunk: PageReviewHunk,
    private readonly by: string,
    private readonly inline: InlineChanges[],
  ) {
    super();
  }

  eq(other: ReviewHunkWidget): boolean {
    return (
      other.index === this.index &&
      other.by === this.by &&
      other.hunk.removed.length === this.hunk.removed.length &&
      other.hunk.added.length === this.hunk.added.length &&
      other.hunk.added.join('\n') === this.hunk.added.join('\n') &&
      other.hunk.removed.join('\n') === this.hunk.removed.join('\n')
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const host = document.createElement('div');
    host.className = 'aegis-page-hunk-host';
    host.contentEditable = 'false';
    this.root = createRoot(host);
    this.root.render(
      <ReviewHunkCard by={this.by} hunk={this.hunk} inline={this.inline} onAccept={() => acceptPageReviewHunk(view, this.index)} onReject={() => rejectPageReviewHunk(view, this.index)} />,
    );
    return host;
  }

  destroy(): void {
    const root = this.root;
    this.root = null;
    // Not while React may be rendering the card whose click removed it.
    if (root) window.setTimeout(() => root.unmount(), 0);
  }

  ignoreEvent(): boolean {
    return true;
  }
}

function build(state: EditorState, review: PageReviewBase | null): ReviewValue {
  if (!review) return NOTHING;
  const hunks = pageReviewHunks(review.base, textOf(state));
  if (!hunks.length) return NOTHING;
  const doc = state.doc;
  const ranges = hunks.flatMap((hunk, index) => {
    const atEnd = hunk.start >= doc.lines;
    // Pair corresponding lines for small replacements, keeping structural
    // insertions and deletions as whole lines.
    const inline = hunk.removed.length === hunk.added.length && hunk.removed.length <= 64
      ? hunk.removed.map((line, i) => pageInlineChanges(line, hunk.added[i]))
      : [];
    const widget = Decoration.widget({ widget: new ReviewHunkWidget(index, hunk, review.by, inline), block: true, side: atEnd ? 1 : -1 });
    const lines = [];
    for (let i = 0; i < hunk.added.length; i++) {
      const { from, text } = doc.line(hunk.start + i + 1);
      const changes = inline[i];
      if (!changes) {
        lines.push(addedLine.range(from));
        continue;
      }
      for (const { fromB, toB } of changes) {
        for (const part of changedParts(text, fromB, toB)) {
          lines.push(Decoration.mark({ class: 'aegis-page-ins', attributes: part.attributes }).range(from + part.start, from + part.end));
        }
      }
    }
    return [widget.range(atEnd ? doc.length : doc.line(hunk.start + 1).from), ...lines];
  });
  return { review, hunks, decorations: Decoration.set(ranges, true) };
}

/** Text put in from outside the editor: the review that goes with it comes with it. */
const fromOutside = (transaction: Transaction) => transaction.isUserEvent('external-reload');

const reviewField = StateField.define<ReviewValue>({
  create: () => NOTHING,
  update(value, transaction) {
    let review = value.review;
    let given = false;
    for (const effect of transaction.effects) {
      if (!effect.is(setPageReview)) continue;
      review = effect.value ? { base: effect.value.base.replace(/\r\n/g, '\n'), by: effect.value.by } : null;
      given = true;
    }
    if (!given && !transaction.docChanged) return value;
    // What the person types is theirs: the base follows it, except inside the agent's changes.
    if (!given && review && !fromOutside(transaction)) {
      review = { base: rebaseReview(review.base, textOf(transaction.startState), textOf(transaction.state)), by: review.by };
    }
    const next = build(transaction.state, review);
    return next.review?.base === value.review?.base && next.review?.by === value.review?.by && !transaction.docChanged ? value : next;
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
});

/** How many changes wait in an editor. */
export function pageReviewCount(state: EditorState): number {
  return state.field(reviewField, false)?.hunks.length ?? 0;
}

/** Navigate the same list as the counter, even if a card is outside the viewport. */
export function jumpPageReview(view: EditorView, direction: 1 | -1): void {
  const { state } = view;
  const hunks = state.field(reviewField, false)?.hunks;
  if (!hunks?.length) return;
  const positions = hunks.map(({ start }) => start < state.doc.lines ? state.doc.line(start + 1).from : state.doc.length);
  if (direction < 0) positions.reverse();
  const anchor = positions.find((pos) => direction * (pos - state.selection.main.head) > 0) ?? positions[0];
  view.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: 'center' }) });
}

/** The review as the editor has it now: what to save with the page. */
export function pageReviewOf(state: EditorState): PageReviewBase | null {
  return state.field(reviewField, false)?.review ?? null;
}

function tell(view: EditorView): void {
  view.state.facet(handlersFacet)?.onChange(pageReviewOf(view.state));
}

/** Replaces the editor's text, changing only the part that differs, so the caret and the undo history stay sensible. */
function replaceText(view: EditorView, next: string, userEvent: string): void {
  const current = textOf(view.state);
  if (current === next) return;
  let head = 0;
  while (head < current.length && head < next.length && current[head] === next[head]) head++;
  let tail = 0;
  while (tail < current.length - head && tail < next.length - head && current[current.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
  view.dispatch({
    changes: { from: head, to: current.length - tail, insert: Text.of(next.slice(head, next.length - tail).split('\n')) },
    annotations: isolateHistory.of('full'),
    effects: setPageReview.of(pageReviewOf(view.state)),
    userEvent,
  });
}

export function acceptPageReviewHunk(view: EditorView, index: number): void {
  const value = view.state.field(reviewField, false);
  const hunk = value?.hunks[index];
  if (!value?.review || !hunk) return;
  const base = acceptReviewHunk(value.review.base, hunk);
  view.dispatch({ effects: setPageReview.of(base === textOf(view.state) ? null : { base, by: value.review.by }) });
  tell(view);
}

export function rejectPageReviewHunk(view: EditorView, index: number): void {
  const value = view.state.field(reviewField, false);
  const hunk = value?.hunks[index];
  if (!value?.review || !hunk) return;
  // An edit like any other: it can be undone, and it is saved as the person's.
  // Rejecting the last change restores the exact remaining base, including
  // any cosmetic spaces that didn't need separate decisions.
  replaceText(view, value.hunks.length === 1 ? value.review.base : rejectReviewHunk(textOf(view.state), hunk), 'input.reject');
  tell(view);
}

export function acceptAllPageReview(view: EditorView): void {
  if (!pageReviewOf(view.state)) return;
  view.dispatch({ effects: setPageReview.of(null) });
  tell(view);
}

export function rejectAllPageReview(view: EditorView): void {
  const review = pageReviewOf(view.state);
  if (!review) return;
  replaceText(view, review.base, 'input.reject');
  tell(view);
}

/** Shows an agent's changes in a page's editor, a run of lines at a time, each to accept or reject. */
export function pageReview(handlers: PageReviewHandlers): Extension {
  return [
    reviewField,
    handlersFacet.of(handlers),
    // Undoing an edit puts the review back where it stood before it, rather
    // than reading the undo as the person writing the agent's lines themselves.
    invertedEffects.of((transaction) => {
      if (!transaction.docChanged) return [];
      const before = transaction.startState.field(reviewField, false)?.review ?? null;
      const after = transaction.state.field(reviewField, false)?.review ?? null;
      return before || after ? [setPageReview.of(before)] : [];
    }),
  ];
}
