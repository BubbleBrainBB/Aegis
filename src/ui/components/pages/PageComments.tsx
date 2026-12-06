import { useEffect, useMemo, useRef, useState } from 'react';
import type { PageComment, PageCommentMessage } from '../../../shared/pages';
import { useMinuteClock } from '../../hooks/useMinuteClock';
import type { AgentProvider } from '../../types';
import { PROVIDERS } from '../../utils/provider-catalog';
import { formatAge } from '../../utils/sidebar-view';
import { AgentProviderLogo } from '../AgentProviderLogo';
import { Sparkles, Trash2, X } from '../icons';

const SMALL_BUTTON =
  'no-drag inline-flex h-[26px] flex-shrink-0 items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--bg-primary)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-tertiary)]';
const ICON_BUTTON =
  'no-drag inline-flex h-[26px] w-[26px] flex-shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]';
const CHIP = 'no-drag inline-flex h-[26px] items-center rounded-md px-2.5 text-[12px] transition-colors';

function Said({ message, now }: { message: PageCommentMessage; now: number }) {
  const provider = message.author ? (PROVIDERS.find((entry) => entry.id === message.author) as { id: AgentProvider; label: string } | undefined) : undefined;
  return (
    <div data-page-comment-message={message.author ?? 'user'}>
      <div className="flex items-center gap-1.5 text-[12px] text-[var(--text-muted)]">
        {provider ? <AgentProviderLogo provider={provider.id} className="h-3.5 w-3.5 flex-shrink-0" /> : message.author ? <Sparkles className="h-3.5 w-3.5 flex-shrink-0" strokeWidth={1.7} /> : null}
        <span className="font-medium text-[var(--text-primary)]">{message.author ? (provider?.label ?? 'Agent') : 'You'}</span>
        <span>{formatAge(message.at, now)}</span>
      </div>
      <div className="mt-0.5 whitespace-pre-wrap break-words text-[13px] leading-[1.55] text-[var(--text-primary)]">{message.text}</div>
    </div>
  );
}

/** A box to write a comment or a reply in: Enter sends, Shift+Enter makes a line. */
function Write({ placeholder, autoFocus, onSend, onCancel }: { placeholder: string; autoFocus?: boolean; onSend: (text: string) => void; onCancel?: () => void }) {
  const [text, setText] = useState('');
  return (
    <textarea
      value={text}
      rows={1}
      autoFocus={autoFocus}
      placeholder={placeholder}
      aria-label={placeholder}
      data-page-comment-input
      onChange={(event) => setText(event.target.value)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Escape' && onCancel) {
          event.preventDefault();
          onCancel();
        }
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault();
          if (!text.trim()) return;
          onSend(text);
          setText('');
        }
      }}
      className="aegis-page-comment-input no-drag w-full resize-none rounded-md border border-[var(--border)] bg-[var(--bg-primary)] px-2.5 py-1.5 text-[13px] leading-[1.5] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--text-muted)]"
    />
  );
}

/**
 * A page's comment threads, beside its text: the open ones, or the resolved
 * ones. A thread shows the passage it is about; the person replies, resolves
 * it, or hands it to an agent.
 */
export function PageComments({
  comments,
  draftQuote,
  activeId,
  onAdd,
  onCancelDraft,
  onReply,
  onResolve,
  onRemove,
  onAsk,
  onJump,
  onClose,
}: {
  comments: PageComment[];
  /** The passage of a comment being written; null when none is. */
  draftQuote: string | null;
  activeId: string | null;
  onAdd: (text: string) => void;
  onCancelDraft: () => void;
  onReply: (commentId: string, text: string) => void;
  onResolve: (commentId: string, resolved: boolean) => void;
  onRemove: (commentId: string) => void;
  onAsk: (comment: PageComment) => void;
  onJump: (comment: PageComment) => void;
  onClose: () => void;
}) {
  const now = useMinuteClock();
  const [resolved, setResolved] = useState(false);
  const open = useMemo(() => comments.filter((comment) => comment.resolvedAt === null), [comments]);
  const done = useMemo(() => comments.filter((comment) => comment.resolvedAt !== null), [comments]);
  const shown = resolved ? done : open;
  const activeRef = useRef<HTMLDivElement | null>(null);

  // A thread opened from its passage is an open one: show those, and it.
  useEffect(() => {
    if (!activeId) return;
    if (open.some((comment) => comment.id === activeId)) setResolved(false);
    window.requestAnimationFrame(() => activeRef.current?.scrollIntoView({ block: 'nearest' }));
  }, [activeId, open]);
  useEffect(() => {
    if (draftQuote !== null) setResolved(false);
  }, [draftQuote]);

  return (
    <aside className="aegis-page-comments flex min-h-0 flex-col border-l border-[var(--border)] bg-[var(--bg-primary)]" aria-label="Comments" data-page-comments>
      <div className="flex h-10 flex-shrink-0 items-center gap-1 pl-3 pr-2">
        <button type="button" className={`${CHIP} ${!resolved ? 'bg-[var(--sidebar-item-active)] text-[var(--text-primary)]' : 'text-[var(--text-secondary)] hover:bg-[var(--sidebar-item-hover)]'}`} aria-pressed={!resolved} onClick={() => setResolved(false)}>
          Open
        </button>
        <button type="button" className={`${CHIP} ${resolved ? 'bg-[var(--sidebar-item-active)] text-[var(--text-primary)]' : 'text-[var(--text-secondary)] hover:bg-[var(--sidebar-item-hover)]'}`} aria-pressed={resolved} data-page-comments-resolved onClick={() => setResolved(true)}>
          Resolved
        </button>
        <span className="flex-1" />
        <button type="button" aria-label="Close comments" title="Close comments" className={ICON_BUTTON} onClick={onClose}>
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 pb-3">
        {draftQuote !== null && !resolved ? (
          <div className="rounded-[10px] border border-[var(--border)] p-3" data-page-comment-draft>
            <div className="aegis-page-comment-quote mb-2">{draftQuote}</div>
            <Write placeholder="Comment" autoFocus onSend={onAdd} onCancel={onCancelDraft} />
          </div>
        ) : null}
        {shown.map((comment) => (
          <div
            key={comment.id}
            ref={comment.id === activeId ? activeRef : undefined}
            data-page-comment-thread={comment.id}
            data-active={comment.id === activeId || undefined}
            className="group/thread rounded-[10px] border border-[var(--border)] p-3 data-[active]:border-[var(--text-muted)]"
          >
            <button type="button" className="aegis-page-comment-quote mb-2 block w-full text-left" title={comment.quote} onClick={() => onJump(comment)}>
              {comment.quote}
            </button>
            <div className="space-y-2.5">
              {comment.messages.map((message) => (
                <Said key={message.id} message={message} now={now} />
              ))}
            </div>
            {comment.resolvedAt === null ? (
              <div className="mt-2.5">
                <Write placeholder="Reply" onSend={(text) => onReply(comment.id, text)} />
              </div>
            ) : null}
            <div className="mt-2.5 flex items-center gap-1.5">
              <button type="button" aria-label="Delete comment" title="Delete comment" data-page-comment-remove className={`${ICON_BUTTON} opacity-0 focus-visible:opacity-100 group-hover/thread:opacity-100`} onClick={() => onRemove(comment.id)}>
                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.6} />
              </button>
              <span className="flex-1" />
              {comment.resolvedAt === null ? (
                <>
                  <button type="button" className={SMALL_BUTTON} data-page-comment-ask onClick={() => onAsk(comment)}>
                    <Sparkles className="h-3 w-3" strokeWidth={1.7} />
                    Ask agent
                  </button>
                  <button type="button" className={SMALL_BUTTON} data-page-comment-resolve onClick={() => onResolve(comment.id, true)}>
                    Resolve
                  </button>
                </>
              ) : (
                <button type="button" className={SMALL_BUTTON} data-page-comment-reopen onClick={() => onResolve(comment.id, false)}>
                  Reopen
                </button>
              )}
            </div>
          </div>
        ))}
        {!shown.length && (resolved || draftQuote === null) ? (
          <div className="px-1 py-2 text-[13px] text-[var(--text-muted)]" data-page-comments-empty>
            {resolved ? 'No resolved comments' : 'No open comments'}
          </div>
        ) : null}
      </div>
    </aside>
  );
}
