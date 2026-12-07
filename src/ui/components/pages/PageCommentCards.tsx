import type { EditorView } from '@codemirror/view';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PageComment } from '../../../shared/pages';
import { useMinuteClock } from '../../hooks/useMinuteClock';
import { CommentActions, CommentComposer, CommentReply, CommentThread, type PageCommentsApi } from './PageComments';
import { COMMENT_CARD_EDGE, stackCommentCards } from './page-comment-layout';
import { PAGE_COMMENT_DRAFT, pageCommentRange } from './page-comments-extension';

/** How wide a card is, and how far it stands from the text and from the next card. */
export const COMMENT_CARD_WIDTH = 288;
/** A card starts this far above the line of its passage, so its first line sits beside it. */
const CARD_LIFT = 8;
/** The room the text's column leaves at its right edge; a card in the margin starts inside it. */
const CARD_INSET = 14;

/** Where cards go: in the margin beside the text, all of them; or over the text, the open one only. */
export type CommentCardsMode = 'margin' | 'popover';

interface Place {
  top: number;
  left: number;
}

interface Measured {
  id: string;
  /** Where the passage starts and ends, within the layer the cards are in. */
  top: number;
  bottom: number;
  left: number;
  height: number;
}

/**
 * The comment threads of a page as cards on its text: in the margin, each
 * beside the passage it is about; where there is no margin to speak of, the
 * open thread only, under its passage. A comment being written is a card of
 * its own, where the selection was. The cards are part of what scrolls.
 */
export function PageCommentCards({
  host,
  getView,
  subscribe,
  mode,
  comments,
  drafting,
  activeId,
  api,
  send,
  onSendChange,
  onActivate,
  onAdd,
  onCancelDraft,
}: {
  /** What the text scrolls in; the cards are laid over it. */
  host: HTMLElement;
  getView: () => EditorView | null;
  /** Tells when the text was laid out anew: lines changed, wrapped differently, or came into view. */
  subscribe: (listener: () => void) => () => void;
  mode: CommentCardsMode;
  /** The open threads. */
  comments: PageComment[];
  drafting: boolean;
  activeId: string | null;
  api: PageCommentsApi;
  send: boolean;
  onSendChange: (send: boolean) => void;
  onActivate: (commentId: string | null) => void;
  onAdd: (text: string, send: boolean) => void;
  onCancelDraft: () => void;
}) {
  const now = useMinuteClock();
  const [places, setPlaces] = useState<Record<string, Place>>({});
  const nodes = useRef(new Map<string, HTMLElement>());

  const shown = useMemo(() => {
    const threads = mode === 'margin' ? comments : comments.filter((comment) => comment.id === activeId);
    return drafting ? [...threads.map((comment) => comment.id), PAGE_COMMENT_DRAFT] : threads.map((comment) => comment.id);
  }, [activeId, comments, drafting, mode]);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const current = drafting ? PAGE_COMMENT_DRAFT : activeId;
  const currentRef = useRef(current);
  currentRef.current = current;
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const layout = useCallback(() => {
    const view = getView();
    if (!view) return;
    view.requestMeasure<{ cards: Measured[]; right: number; width: number } | null>({
      key: nodes,
      read: () => {
        const root = view.dom.closest<HTMLElement>('.aegis-md-codemirror-root');
        if (!root || !host.isConnected) return null;
        const frame = host.getBoundingClientRect();
        const column = root.getBoundingClientRect();
        const cards = shownRef.current.flatMap((id): Measured[] => {
          const range = pageCommentRange(view.state, id);
          const node = nodes.current.get(id);
          if (!range || !node) return [];
          // Lines far outside the window are not drawn: their place is the editor's estimate until they are.
          const from = view.coordsAtPos(range.from, 1);
          const to = view.coordsAtPos(range.to, -1);
          const line = view.lineBlockAt(range.from);
          const top = from ? from.top : view.documentTop + line.top;
          const bottom = to ? to.bottom : from ? from.bottom : view.documentTop + line.bottom;
          return [{ id, top: top - frame.top, bottom: bottom - frame.top, left: (from ? from.left : column.left) - frame.left, height: node.offsetHeight }];
        });
        return { cards, right: column.right - frame.left, width: frame.width };
      },
      write: (measured) => {
        if (!measured) return;
        const next: Record<string, Place> = {};
        if (modeRef.current === 'margin') {
          const tops = stackCommentCards(
            measured.cards.map((card) => ({ id: card.id, want: card.top - CARD_LIFT, height: card.height })),
            currentRef.current,
          );
          for (const card of measured.cards) next[card.id] = { top: tops[card.id], left: Math.round(measured.right - CARD_INSET) };
        } else {
          for (const card of measured.cards) {
            const left = Math.max(COMMENT_CARD_EDGE, Math.min(card.left, measured.width - COMMENT_CARD_WIDTH - COMMENT_CARD_EDGE));
            next[card.id] = { top: Math.round(card.bottom + 6), left: Math.round(left) };
          }
        }
        setPlaces((previous) => {
          const ids = Object.keys(next);
          const same = ids.length === Object.keys(previous).length && ids.every((id) => previous[id]?.top === next[id].top && previous[id]?.left === next[id].left);
          return same ? previous : next;
        });
      },
    });
  }, [getView, host]);

  // Laid out again whenever what is shown changes, the text is laid out anew, or a card changes height.
  useLayoutEffect(() => {
    layout();
  }, [layout, shown, current, mode]);
  useEffect(() => subscribe(layout), [layout, subscribe]);
  const observer = useMemo(() => new ResizeObserver(() => layout()), [layout]);
  useEffect(() => {
    observer.observe(host);
    return () => observer.disconnect();
  }, [host, observer]);
  // One ref callback per card, the same from render to render, so a card is watched once.
  const holders = useMemo(() => new Map<string, (node: HTMLElement | null) => void>(), [observer]);
  const hold = (id: string) => {
    let holder = holders.get(id);
    if (!holder) {
      holder = (node) => {
        const held = nodes.current.get(id);
        if (held && held !== node) observer.unobserve(held);
        if (node) {
          nodes.current.set(id, node);
          observer.observe(node);
        } else {
          nodes.current.delete(id);
          holders.delete(id);
        }
      };
      holders.set(id, holder);
    }
    return holder;
  };

  // A click anywhere else puts the open card down; a comment being written goes with it unless it has text.
  useEffect(() => {
    if (!current) return;
    const away = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('[data-page-comment-card], [data-page-comment], [role="menu"], [data-page-selection-bar], [data-page-comments]')) return;
      if (currentRef.current === PAGE_COMMENT_DRAFT) {
        if (!document.querySelector('[data-page-comment-card] [data-page-comment-draft][data-has-text]')) onCancelDraft();
        return;
      }
      onActivate(null);
    };
    document.addEventListener('mousedown', away, true);
    return () => document.removeEventListener('mousedown', away, true);
  }, [current, onActivate, onCancelDraft]);

  const byId = useMemo(() => new Map(comments.map((comment) => [comment.id, comment])), [comments]);

  return createPortal(
    <div className="aegis-page-comment-cards" data-page-comment-cards={mode}>
      {shown.map((id) => {
        const place = places[id];
        const comment = byId.get(id);
        const open = id === current;
        return (
          <div
            key={id}
            ref={hold(id)}
            role="group"
            aria-label={comment ? 'Comment' : 'New comment'}
            data-page-comment-card={id}
            data-active={open || undefined}
            data-placed={place ? '' : undefined}
            className="aegis-page-comment-card group/thread"
            style={{ width: COMMENT_CARD_WIDTH, top: place?.top ?? 0, left: place?.left ?? 0 }}
            onClick={
              comment && !open
                ? (event) => {
                    // Its buttons, and the menu one of them opens, act on it where it is; opening it could move it from under the pointer.
                    if (!(event.target instanceof Element && event.target.closest('[data-page-comment-actions], [role="menu"]'))) onActivate(id);
                  }
                : undefined
            }
            onKeyDown={(event) => {
              if (event.key !== 'Escape' || event.defaultPrevented) return;
              if (comment) onActivate(null);
              getView()?.focus();
            }}
          >
            {comment ? (
              <>
                <CommentActions comment={comment} api={api} />
                <CommentThread comment={comment} api={api} now={now} brief={!open} />
                {open ? <CommentReply comment={comment} api={api} /> : null}
              </>
            ) : (
              <CommentComposer
                api={api}
                ready={Boolean(place)}
                send={send}
                onSendChange={onSendChange}
                onAdd={onAdd}
                onCancel={() => {
                  onCancelDraft();
                  getView()?.focus();
                }}
              />
            )}
          </div>
        );
      })}
    </div>,
    host,
  );
}
