import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PageComment, PageCommentMessage } from '../../../shared/pages';
import { useMinuteClock } from '../../hooks/useMinuteClock';
import { useUserProfile } from '../../hooks/useUserProfile';
import type { AgentProvider } from '../../types';
import { PROVIDERS } from '../../utils/provider-catalog';
import { formatAge } from '../../utils/sidebar-view';
import { avatarColorFor, initialsOf } from '../../utils/user-avatar';
import { AgentProviderLogo } from '../AgentProviderLogo';
import { ArrowUp, Check, ChevronDown, ChevronRight, MoreHorizontal, Sparkles, X } from '../icons';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../ui/dropdown-menu';

const ICON_BUTTON =
  'no-drag inline-flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)] data-[popup-open]:bg-[var(--sidebar-item-hover)] data-[popup-open]:text-[var(--text-primary)]';
const MENU_ITEM = 'gap-2 py-1.5 pl-2.5 pr-3 text-[13px] text-[var(--text-primary)]';

/** What a comment thread can do, wherever it shows: beside the text, or in the list of all of them. */
export interface PageCommentsApi {
  /** The agent comments are sent to; null where there is no conversation to send them in. */
  agent: AgentProvider | null;
  /** The agents that can be picked instead; empty where the conversation's agent is the only one. */
  agents: AgentProvider[];
  onPickAgent: (provider: AgentProvider) => void;
  /** The agent at work on a thread; null when none is. */
  working: (commentId: string) => { provider: AgentProvider; waiting: boolean } | null;
  onReply: (comment: PageComment, text: string) => void;
  onResolve: (comment: PageComment, resolved: boolean) => void;
  onRemove: (comment: PageComment) => void;
  onSend: (comment: PageComment) => void;
}

export function agentLabel(provider: string | null | undefined): string {
  return PROVIDERS.find((entry) => entry.id === provider)?.label ?? 'Agent';
}

/** How a comment names the agent it was sent to, at its start. */
export function agentMention(provider: AgentProvider): string {
  return `@${agentLabel(provider)}`;
}

/** Every way a comment can start by naming an agent, longest first ("@Kimi Code" before "@Kimi"). */
const MENTIONS = PROVIDERS.map((entry) => `@${entry.label}`).sort((a, b) => b.length - a.length);

/** What was said, with the agent it was sent to in the accent colour. */
function MentionText({ text }: { text: string }) {
  const mention = MENTIONS.find((entry) => text.startsWith(entry) && (text.length === entry.length || /\s/.test(text[entry.length])));
  if (!mention) return <>{text}</>;
  return (
    <>
      <span className="aegis-page-comment-mention" data-page-comment-mention>
        {mention}
      </span>
      {text.slice(mention.length)}
    </>
  );
}

function isProvider(author: string | null): author is AgentProvider {
  return PROVIDERS.some((entry) => entry.id === author);
}

function UserAvatar() {
  const name = useUserProfile()?.displayName || 'You';
  return (
    <span aria-hidden="true" className="aegis-page-comment-who text-white" style={{ backgroundColor: avatarColorFor(name) }}>
      {initialsOf(name)}
    </span>
  );
}

function AgentAvatar({ author }: { author: string | null }) {
  return (
    <span aria-hidden="true" className="aegis-page-comment-who is-agent">
      {isProvider(author) ? <AgentProviderLogo provider={author} className="h-[13px] w-[13px]" /> : <Sparkles className="h-[13px] w-[13px]" strokeWidth={1.7} />}
    </span>
  );
}

function Said({ message, now, clamp }: { message: PageCommentMessage; now: number; clamp: boolean }) {
  return (
    <div className="aegis-page-comment-said" data-page-comment-message={message.author ?? 'user'}>
      {message.author ? <AgentAvatar author={message.author} /> : <UserAvatar />}
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-1.5 text-[13px] leading-[22px]">
          <span className="truncate font-medium text-[var(--text-primary)]">{message.author ? agentLabel(message.author) : 'You'}</span>
          <span className="flex-shrink-0 text-[12px] text-[var(--text-muted)]">{formatAge(message.at, now)}</span>
        </div>
        <div className={`whitespace-pre-wrap break-words text-[13px] leading-[1.55] text-[var(--text-primary)] ${clamp ? 'aegis-page-comment-clamp' : ''}`}>
          <MentionText text={message.text} />
        </div>
      </div>
    </div>
  );
}

/**
 * What was said in a thread, oldest first, and the agent at work on it. A
 * thread that is not the open one shows how it began and how it stands, cut
 * short.
 */
export function CommentThread({ comment, api, now, brief = false }: { comment: PageComment; api: PageCommentsApi; now: number; brief?: boolean }) {
  const working = api.working(comment.id);
  const between = brief && comment.messages.length > 2 ? comment.messages.length - 2 : 0;
  const shown = between ? [comment.messages[0], comment.messages[comment.messages.length - 1]] : comment.messages;
  return (
    <div className="aegis-page-comment-thread">
      {shown.map((message, index) => (
        <Fragment key={message.id}>
          <Said message={message} now={now} clamp={brief} />
          {between && index === 0 ? (
            <div className="aegis-page-comment-said is-count text-[12px] leading-[18px] text-[var(--text-muted)]" data-page-comment-between>
              <span className="aegis-page-comment-who is-gap" aria-hidden="true" />
              {between === 1 ? '1 more reply' : `${between} more replies`}
            </div>
          ) : null}
        </Fragment>
      ))}
      {working ? (
        <div className="aegis-page-comment-said" data-page-comment-working={working.provider} data-waiting={working.waiting || undefined}>
          <AgentAvatar author={working.provider} />
          {working.waiting ? (
            <div className="min-w-0 flex-1 text-[13px] leading-[22px] text-[var(--warning,#b7791f)]">Waiting for approval</div>
          ) : (
            <div className="aegis-page-comment-working min-w-0 flex-1 text-[13px] leading-[22px] text-[var(--text-muted)]">Working…</div>
          )}
        </div>
      ) : null}
    </div>
  );
}

function SendButton({ ready, label, onClick }: { ready: boolean; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={!ready}
      data-page-comment-send
      // The field keeps the caret while the button is pressed.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className="no-drag inline-flex h-[22px] w-[22px] flex-shrink-0 items-center justify-center rounded-full bg-[var(--text-primary)] text-[var(--bg-primary)] transition-opacity disabled:opacity-25"
    >
      <ArrowUp className="h-3.5 w-3.5" strokeWidth={2.4} />
    </button>
  );
}

/** Enter sends, Shift+Enter makes a line; while text is being composed (an input method) neither does. */
function useWrite(onSend: (text: string) => void, onCancel?: () => void) {
  const [text, setText] = useState('');
  const send = () => {
    if (!text.trim()) return;
    onSend(text);
    setText('');
  };
  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' && onCancel) {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      send();
    }
  };
  return { text, setText, send, onKeyDown };
}

/** The reply field under a thread. */
export function CommentReply({ comment, api, onCancel }: { comment: PageComment; api: PageCommentsApi; onCancel?: () => void }) {
  const write = useWrite((text) => api.onReply(comment, text), onCancel);
  return (
    <div className="mt-3 flex items-end gap-[9px]" data-page-comment-reply>
      <UserAvatar />
      <div className="aegis-page-comment-field flex min-w-0 flex-1 items-end gap-1.5 rounded-[16px] border border-[var(--border)] bg-[var(--bg-primary)] py-1 pl-3 pr-1">
        <textarea
          value={write.text}
          rows={1}
          placeholder="Reply"
          aria-label="Reply"
          data-page-comment-input
          onChange={(event) => write.setText(event.target.value)}
          onKeyDown={write.onKeyDown}
          className="aegis-page-comment-input no-drag min-w-0 flex-1 resize-none bg-transparent py-px text-[13px] leading-[20px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
        />
        <SendButton ready={Boolean(write.text.trim())} label="Reply" onClick={write.send} />
      </div>
    </div>
  );
}

/**
 * The field a new comment is written in, with whether it goes straight to an
 * agent and to which one.
 */
export function CommentComposer({
  api,
  send,
  onSendChange,
  onAdd,
  onCancel,
  ready = true,
}: {
  api: PageCommentsApi;
  /** False until the field is where it shows: only then can it take the caret. */
  ready?: boolean;
  /** Whether the comment is handed to the agent once it is made. */
  send: boolean;
  onSendChange: (send: boolean) => void;
  onAdd: (text: string, send: boolean) => void;
  onCancel: () => void;
}) {
  const toAgent = send && api.agent !== null;
  // A comment that goes to an agent starts by naming it, the way it shows in the thread.
  const mention = toAgent && api.agent ? agentMention(api.agent) : null;
  const write = useWrite((text) => onAdd(mention ? `${mention} ${text.trim()}` : text, toAgent), onCancel);
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);
  const mentionRef = useRef<HTMLSpanElement | null>(null);
  /** How far the first line of the field starts in, to leave the agent's name before it. */
  const [indent, setIndent] = useState(0);
  useLayoutEffect(() => {
    const node = mentionRef.current;
    if (!node) return;
    const measure = () => setIndent(Math.ceil(node.getBoundingClientRect().width) + 4);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [mention]);
  // It takes the caret once it shows; the page stays where it is scrolled to.
  useEffect(() => {
    if (ready) fieldRef.current?.focus({ preventScroll: true });
  }, [ready]);
  return (
    <div data-page-comment-draft data-has-text={write.text.trim() ? '' : undefined}>
      <div className="relative">
        {mention ? (
          <span ref={mentionRef} aria-hidden="true" className="aegis-page-comment-mention pointer-events-none absolute left-0 top-0 whitespace-nowrap text-[13px] leading-[1.55]" data-page-comment-mention>
            {mention}
          </span>
        ) : null}
        <textarea
          ref={fieldRef}
          value={write.text}
          rows={2}
          placeholder="Comment"
          aria-label="Comment"
          data-page-comment-input
          onChange={(event) => write.setText(event.target.value)}
          onKeyDown={(event) => {
            // Backspace before the first character takes the agent's name away, as with any mention.
            const field = event.currentTarget;
            if (mention && event.key === 'Backspace' && !event.nativeEvent.isComposing && field.selectionStart === 0 && field.selectionEnd === 0) {
              event.preventDefault();
              onSendChange(false);
              return;
            }
            write.onKeyDown(event);
          }}
          style={mention ? { textIndent: indent } : undefined}
          className="aegis-page-comment-input is-new no-drag block w-full resize-none bg-transparent text-[13px] leading-[1.55] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
        />
      </div>
      <div className="mt-2 flex h-6 items-center gap-1.5">
        {api.agent ? (
          <>
            <button
              type="button"
              role="checkbox"
              aria-checked={send}
              aria-label={`Send to ${agentLabel(api.agent)}`}
              data-page-comment-to-agent
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onSendChange(!send)}
              className="aegis-page-comment-check no-drag"
            >
              {send ? <Check className="h-[11px] w-[11px]" strokeWidth={3} /> : null}
            </button>
            {api.agents.length > 1 ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    data-page-comment-agent
                    className="no-drag inline-flex h-6 min-w-0 items-center gap-0.5 rounded-md pl-1 pr-0.5 text-[12.5px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)] data-[popup-open]:bg-[var(--sidebar-item-hover)]"
                  >
                    <span className="truncate">{`Send to ${agentLabel(api.agent)}`}</span>
                    <ChevronDown className="h-3.5 w-3.5 flex-shrink-0 text-[var(--text-muted)]" strokeWidth={1.8} />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" sideOffset={6} className="min-w-[168px]" data-page-comment-agents>
                  {api.agents.map((provider) => (
                    <DropdownMenuItem key={provider} className={MENU_ITEM} data-page-comment-agent-option={provider} onSelect={() => api.onPickAgent(provider)}>
                      <AgentProviderLogo provider={provider} className="h-4 w-4 flex-shrink-0" />
                      <span className="min-w-0 flex-1 truncate">{agentLabel(provider)}</span>
                      {provider === api.agent ? <Check className="h-3.5 w-3.5 flex-shrink-0 text-[var(--text-secondary)]" strokeWidth={1.8} /> : null}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <span className="truncate pl-1 text-[12.5px] text-[var(--text-secondary)]">{`Send to ${agentLabel(api.agent)}`}</span>
            )}
          </>
        ) : null}
        <span className="flex-1" />
        <SendButton ready={Boolean(write.text.trim())} label="Comment" onClick={write.send} />
      </div>
    </div>
  );
}

/** What can be done with a thread, at its corner: resolve it, hand it to the agent, delete it. */
export function CommentActions({ comment, api }: { comment: PageComment; api: PageCommentsApi }) {
  return (
    <div className="aegis-page-comment-actions" data-page-comment-actions>
      <button type="button" aria-label="Resolve" title="Resolve" className={ICON_BUTTON} data-page-comment-resolve onClick={() => api.onResolve(comment, true)}>
        <Check className="h-[15px] w-[15px]" strokeWidth={1.8} />
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label="Comment actions" title="Comment actions" className={ICON_BUTTON} data-page-comment-more>
            <MoreHorizontal className="h-[15px] w-[15px]" strokeWidth={1.8} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={6} className="min-w-[176px]" data-page-comment-menu>
          {api.agent ? (
            <DropdownMenuItem className={MENU_ITEM} data-page-comment-ask onSelect={() => api.onSend(comment)}>
              {`Send to ${agentLabel(api.agent)}`}
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem className={`${MENU_ITEM} text-[var(--error)]`} data-page-comment-remove onSelect={() => api.onRemove(comment)}>
            Delete comment
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/**
 * Every comment thread of a page, in a column beside its text: the open ones,
 * and under them the resolved ones, folded away until asked for. Here a
 * thread shows the passage it is about; a click on it goes there.
 */
export function PageComments({
  comments,
  api,
  draftQuote,
  send,
  activeId,
  onSendChange,
  onAdd,
  onCancelDraft,
  onJump,
  onClose,
}: {
  comments: PageComment[];
  api: PageCommentsApi;
  /** The passage of a comment being written; null when none is. */
  draftQuote: string | null;
  send: boolean;
  activeId: string | null;
  onSendChange: (send: boolean) => void;
  onAdd: (text: string, send: boolean) => void;
  onCancelDraft: () => void;
  onJump: (comment: PageComment) => void;
  onClose: () => void;
}) {
  const now = useMinuteClock();
  const [showResolved, setShowResolved] = useState(false);
  const open = useMemo(() => comments.filter((comment) => comment.resolvedAt === null), [comments]);
  const done = useMemo(() => comments.filter((comment) => comment.resolvedAt !== null).sort((a, b) => (b.resolvedAt ?? 0) - (a.resolvedAt ?? 0)), [comments]);
  const activeRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!activeId) return;
    window.requestAnimationFrame(() => activeRef.current?.scrollIntoView({ block: 'nearest' }));
  }, [activeId]);

  return (
    <aside className="aegis-page-comments flex min-h-0 flex-col border-l border-[var(--border)] bg-[var(--bg-primary)]" aria-label="Comments" data-page-comments>
      <div className="flex h-10 flex-shrink-0 items-center pl-3.5 pr-2">
        <span className="flex-1 text-[13px] font-medium text-[var(--text-primary)]">Comments</span>
        <button type="button" aria-label="Close comments" title="Close comments" className={ICON_BUTTON} onClick={onClose}>
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2.5 pb-3">
        {draftQuote !== null ? (
          <div className="aegis-page-comment-row is-current">
            <div className="aegis-page-comment-quote mb-2">{draftQuote}</div>
            <CommentComposer api={api} send={send} onSendChange={onSendChange} onAdd={onAdd} onCancel={onCancelDraft} />
          </div>
        ) : null}
        {open.map((comment) => (
          <div
            key={comment.id}
            ref={comment.id === activeId ? activeRef : undefined}
            data-page-comment-thread={comment.id}
            data-active={comment.id === activeId || undefined}
            className={`aegis-page-comment-row group/thread ${comment.id === activeId ? 'is-current' : ''}`}
          >
            <CommentActions comment={comment} api={api} />
            <button type="button" className="aegis-page-comment-quote mb-2 block w-full text-left" title={comment.quote} onClick={() => onJump(comment)}>
              {comment.quote}
            </button>
            <CommentThread comment={comment} api={api} now={now} />
            <CommentReply comment={comment} api={api} />
          </div>
        ))}
        {!open.length && draftQuote === null ? (
          <div className="px-2.5 py-2 text-[13px] text-[var(--text-muted)]" data-page-comments-empty>
            No open comments
          </div>
        ) : null}
        {done.length ? (
          <>
            <button
              type="button"
              aria-expanded={showResolved}
              data-page-comments-resolved
              onClick={() => setShowResolved((shown) => !shown)}
              className="no-drag !mt-2 flex h-[30px] w-full items-center gap-1.5 rounded-md px-2.5 text-left text-[12.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--sidebar-item-hover)]"
            >
              Resolved
              <span className="font-normal text-[var(--text-muted)]">{done.length}</span>
              <span className="flex-1" />
              {showResolved ? <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)]" strokeWidth={1.8} /> : <ChevronRight className="h-3.5 w-3.5 text-[var(--text-muted)]" strokeWidth={1.8} />}
            </button>
            {showResolved
              ? done.map((comment) => (
                  <div key={comment.id} data-page-comment-thread={comment.id} data-resolved className="aegis-page-comment-row group/thread">
                    <div className="aegis-page-comment-quote mb-2" title={comment.quote}>
                      {comment.quote}
                    </div>
                    <CommentThread comment={comment} api={api} now={now} />
                    <div className="mt-2 flex items-center pl-[31px] text-[12px] text-[var(--text-muted)]">
                      <span className="flex-1">{`Resolved · ${formatAge(comment.resolvedAt ?? now, now)}`}</span>
                      <button
                        type="button"
                        data-page-comment-remove
                        onClick={() => api.onRemove(comment)}
                        className="no-drag rounded-md px-1.5 py-0.5 text-[var(--text-muted)] opacity-0 transition-colors hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)] focus-visible:opacity-100 group-hover/thread:opacity-100"
                      >
                        Delete
                      </button>
                      <button
                        type="button"
                        data-page-comment-reopen
                        onClick={() => api.onResolve(comment, false)}
                        className="no-drag rounded-md px-1.5 py-0.5 font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]"
                      >
                        Reopen
                      </button>
                    </div>
                  </div>
                ))
              : null}
          </>
        ) : null}
      </div>
    </aside>
  );
}
