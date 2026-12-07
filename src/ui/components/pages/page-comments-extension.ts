import { Facet, StateEffect, StateField, type EditorState, type Extension } from '@codemirror/state';
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view';
import { locatePageQuote } from '../../../shared/pages';

/** What the editor needs of a comment thread to mark its passage. */
export interface PageCommentAnchor {
  id: string;
  quote: string;
  prefix: string;
}

/** The id the passage of a comment being written is marked under. */
export const PAGE_COMMENT_DRAFT = 'draft';

/** The open threads whose passages an editor marks, and the passage of a comment being written. */
export const setPageComments = StateEffect.define<PageCommentAnchor[]>();
/** The thread whose passage stands out: the one its card is open for. */
export const setPageCommentActive = StateEffect.define<string | null>();

const openFacet = Facet.define<(commentId: string) => void, ((commentId: string) => void) | null>({ combine: (values) => values[0] ?? null });

interface CommentsValue {
  anchors: PageCommentAnchor[];
  active: string | null;
  decorations: DecorationSet;
}

function build(state: EditorState, anchors: PageCommentAnchor[], active: string | null): CommentsValue {
  if (!anchors.length) return { anchors, active, decorations: Decoration.none };
  const text = state.doc.toString();
  const ranges = anchors.flatMap((anchor) => {
    const found = locatePageQuote(text, anchor.quote, anchor.prefix);
    const current = anchor.id === active || anchor.id === PAGE_COMMENT_DRAFT;
    return found
      ? [Decoration.mark({ class: current ? 'aegis-page-commented is-active' : 'aegis-page-commented', attributes: { 'data-page-comment': anchor.id } }).range(found.from, found.to)]
      : [];
  });
  return { anchors, active, decorations: Decoration.set(ranges, true) };
}

const commentsField = StateField.define<CommentsValue>({
  create: () => ({ anchors: [], active: null, decorations: Decoration.none }),
  update(value, transaction) {
    let { anchors, active } = value;
    for (const effect of transaction.effects) {
      if (effect.is(setPageComments)) anchors = effect.value;
      if (effect.is(setPageCommentActive)) active = effect.value;
    }
    return anchors === value.anchors && active === value.active && !transaction.docChanged ? value : build(transaction.state, anchors, active);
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
        if (!id || id === PAGE_COMMENT_DRAFT || !view.state.selection.main.empty) return false;
        view.state.facet(openFacet)?.(id);
        return false;
      },
    }),
  ];
}
