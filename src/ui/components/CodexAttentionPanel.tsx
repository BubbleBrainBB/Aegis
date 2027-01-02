import { useRef, useState } from 'react';
import type { CodexAttention } from '../../shared/codex-async-questions';
import type { SessionView } from '../types';
import { BotAvatar } from './bots/BotAvatar';
import { CodexQuestionCard } from './CodexQuestionCard';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from './icons';

const clock = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const action = 'inline-flex h-6 items-center justify-center rounded-md px-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-40';

interface Props {
  items: CodexAttention[];
  current: CodexAttention;
  hidden: boolean;
  collapsed: boolean;
  select: (selection: { uuid: string; collapsed: boolean }) => void;
  author?: Pick<NonNullable<SessionView['replyBot']>, 'name' | 'avatarShape' | 'avatarColor'> | null;
  status: SessionView['status'];
  activeTurn?: string | null;
  onStop?: () => void;
}

export function CodexAttentionPanel({ items, current, hidden, collapsed, select, author, status, activeTurn, onStop }: Props) {
  const index = items.indexOf(current);
  const move = (by: number) => select({ uuid: items[(index + by + items.length) % items.length].uuid, collapsed: false });
  const question = !!current.question.questions.length;
  const Toggle = collapsed ? ChevronUp : ChevronDown;
  return (
    <div hidden={hidden} data-codex-attention={current.uuid} className="mb-2 text-[12px] text-[var(--text-secondary)]">
      <div className="flex h-8 min-w-0 items-center gap-1">
        <button type="button" aria-expanded={!collapsed} data-attention-toggle
          className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-md px-2 hover:bg-[var(--bg-tertiary)]"
          onClick={() => select({ uuid: current.uuid, collapsed: !collapsed })}>
          {author && <BotAvatar shape={author.avatarShape} color={author.avatarColor} size={18} />}
          <b className="truncate font-medium text-[var(--text-primary)]">{author?.name ?? 'Codex'}</b>
          <span className={question ? 'text-[var(--warning)]' : 'text-[var(--accent)]'}>{question ? 'Question' : 'Message'}</span>
          {current.createdAt != null && <span className="text-[var(--text-muted)]">{clock.format(current.createdAt)}</span>}
          <Toggle className="ml-auto size-3.5 shrink-0" />
        </button>
        {items.length > 1 && <>
          <button type="button" className={action} aria-label="Previous request" onClick={() => move(-1)}><ChevronLeft className="size-4" /></button>
          <span className="tabular-nums">{index + 1}/{items.length}</span>
          <button type="button" className={action} aria-label="Next request" onClick={() => move(1)}><ChevronRight className="size-4" /></button>
        </>}
      </div>
      <div hidden={collapsed} className="max-h-[min(42vh,360px)] overflow-y-auto">
        {items.map(item => {
          const inactive = hidden || collapsed || item !== current;
          const live = status === 'running' && (!activeTurn || activeTurn === item.question.turnId);
          return item.question.questions.length
            ? <CodexQuestionCard key={item.uuid} messageId={item.uuid} question={item.question} pendingCount={1}
                hidden={inactive} agentName={author?.name} onStop={live ? onStop : undefined} />
            : <MessageReply key={item.uuid} item={item} hidden={inactive} live={live} />;
        })}
      </div>
    </div>
  );
}

function MessageReply({ item, live, hidden }: { item: CodexAttention; live: boolean; hidden: boolean }) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const busy = useRef(false);
  async function send(readOnly: boolean) {
    if (busy.current || hidden || (!readOnly && (!live || !draft.trim()))) return;
    busy.current = true;
    setSending(true);
    setError('');
    try {
      await window.electron.replyToCodexQuestion({
        sessionId: item.question.sessionId, messageId: item.uuid, answers: readOnly ? null : [draft.trim()],
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not send. Please try again.');
      busy.current = false;
      setSending(false);
    }
  }
  return (
    <div hidden={hidden} data-codex-message={item.question.itemId} aria-busy={sending}
      className="rounded-xl border border-[var(--border)] bg-[var(--bg-primary)] px-3.5 py-3 shadow-sm">
      <p className="max-h-28 overflow-auto whitespace-pre-wrap break-words text-[13px] leading-5 text-[var(--text-primary)]">{item.text}</p>
      {(live || draft) && <textarea aria-label="Reply to agent" value={draft} rows={2} readOnly={!live || sending}
        placeholder="Reply to this turn…" onChange={event => setDraft(event.target.value)}
        onKeyDown={event => {
          event.stopPropagation();
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void send(false);
          }
        }}
        className="mt-2 w-full resize-none rounded-lg border border-[var(--border)] bg-transparent px-2.5 py-2 text-[13px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]" />}
      {error && <div role="alert" className="mt-1 text-[var(--error)]">{error}</div>}
      <div className="mt-2 flex items-center gap-2">
        {!live && <span>This turn has ended.</span>}
        <button type="button" className={action + ' ml-auto'} disabled={sending} onClick={() => void send(true)}>Mark as read</button>
        {live && <button type="button" disabled={!draft.trim() || sending} onClick={() => void send(false)}
          className="h-7 rounded-lg bg-[var(--text-primary)] px-3 font-medium text-[var(--bg-primary)] disabled:opacity-40">Send</button>}
      </div>
    </div>
  );
}
