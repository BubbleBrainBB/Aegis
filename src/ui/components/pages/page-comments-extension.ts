import { Facet, StateEffect, StateField, type EditorState, type Extension } from '@codemirror/state';
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view';
import { locatePageQuote } from '../../../shared/pages';

/** What the editor needs of a comment thread to mark its passage. */
export interface PageCommentAnchor {
  id: string;
  quote: string;
  prefix: string;
}

/** The open threads whose passages an editor marks. */
export const setPageComments = StateEffect.define<PageCommentAnchor[]>();

const openFacet = Facet.define<(commentId: string) => void, ((commentId: string) => void) | null>({ combine: (values) => values[0] ?? null });

interface CommentsValue {
  anchors: PageCommentAnchor[];
  decorations: DecorationSet;
}

function build(state: EditorState, anchors: PageCommentAnchor[]): CommentsValue {
  if (!anchors.length) return { anchors, decorations: Decoration.none };
  const text = state.doc.toString();
  const ranges = anchors.flatMap((anchor) => {
    const found = locatePageQuote(text, anchor.quote, anchor.prefix);
    return found ? [Decoration.mark({ class: 'aegis-page-commented', attributes: { 'data-page-comment': anchor.id } }).range(found.from, found.to)] : [];
  });
  return { anchors, decorations: Decoration.set(ranges, true) };
}

const commentsField = StateField.define<CommentsValue>({
  create: () => ({ anchors: [], decorations: Decoration.none }),
  update(value, transaction) {
    let anchors = value.anchors;
    for (const effect of transaction.effects) if (effect.is(setPageComments)) anchors = effect.value;
    return anchors === value.anchors && !transaction.docChanged ? value : build(transaction.state, anchors);
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
});

/** Where a thread's passage is in the editor now; null when the passage is gone. */
export function pageCommentRange(state: EditorState, commentId: string): { from: number; to: number } | null {
  const anchor = state.field(commentsField, false)?.anchors.find((entry) => entry.id === commentId);
  return anchor ? locatePageQuote(state.doc.toString(), anchor.quote, anchor.prefix) : null;
}

/** Marks the passages open comment threads are about; a click on one opens its thread. */
export function pageComments(onOpen: (commentId: string) => void): Extension {
  return [
    commentsField,
    openFacet.of(onOpen),
    EditorView.domEventHandlers({
      click: (event, view) => {
        const marked = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-page-comment]') : null;
        const id = marked?.dataset.pageComment;
        // A click that selects text is not a click on the comment.
        if (!id || !view.state.selection.main.empty) return false;
        view.state.facet(openFacet)?.(id);
        return false;
      },
    }),
  ];
}
