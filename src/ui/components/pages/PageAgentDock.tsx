import { useEffect, useRef } from 'react';
import type { PageComment, PageInfo } from '../../../shared/pages';
import { useAppStore } from '../../store/useAppStore';
import { usePageStore } from '../../store/usePageStore';
import type { AgentProvider, CodexModelConfig } from '../../types';
import { pageChatAgent, pageCommentRequest, quotedPassage } from '../../utils/page-actions';
import { ProviderIcon } from '../AgentModelPicker';
import { ChatPane } from '../ChatPane';
import { DockEnvironmentHub } from '../environment/EnvironmentHub';
import { ExternalLink, MessageCircle, Minus, SquarePen } from '../icons';
import { PromptInput } from '../PromptInput';

const ICON_BUTTON =
  'no-drag inline-flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-[6px] text-[var(--text-muted)] transition-colors hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]';

/** A draft no pane shows, for the conversation that floats over a page. */
function newDockSession(pageId: string): string {
  const app = useAppStore.getState();
  const sessionId = app.createDetachedDraftSession(app.projectCwd, 'New chat');
  usePageStore.getState().setDockSession(pageId, sessionId);
  return sessionId;
}

/** Pages whose conversation a comment started: it stays tucked away while the agent works. */
const quietStarts = new Set<string>();
/** What was typed in a page's composer when a comment took it for its message, to offer back. */
const setAside = new Map<string, string>();

/**
 * Sends a comment on a page to an agent, from the Pages view: as a message of
 * the page's conversation, with the agent, model and permissions picked
 * there, without the person sending it there themselves. Another agent than
 * the conversation's gets a new conversation; the one there is kept in the
 * task list. The conversation stays out of the way: the comment's thread
 * shows the agent at work, and its answer.
 */
export function sendCommentInPageDock(page: PageInfo, comment: PageComment, provider: AgentProvider | null): void {
  const pages = usePageStore.getState();
  const current = pages.dockSessions[page.id];
  let session = current ? useAppStore.getState().sessions[current] : undefined;
  if (!session || (provider && !session.isDraft && session.provider !== provider)) {
    // Made first, looked up after: the conversations read before it was made do not have it.
    const made = newDockSession(page.id);
    session = useAppStore.getState().sessions[made];
  }
  if (!session) return;
  if (provider && session.isDraft && pageChatAgent(session.id) !== provider) {
    useAppStore.getState().setSessionAgentSelection(session.id, { provider, model: null });
  }
  if (session.isDraft) {
    quietStarts.add(page.id);
    pages.setDockOpen(false);
  }
  const sessionId = session.id;
  usePageStore.getState().noteCommentAsk(comment.id, { provider: pageChatAgent(sessionId), at: Date.now(), sessionId });
  // Before the message goes: a conversation made just now is told its page, and the
  // conversation may change the page and reply on it without asking (the person asked it to).
  void Promise.all([window.electron.pages.setFocus(sessionId, page.id), window.electron.pages.grantCommentWrites(sessionId, page.id)])
    .catch(() => {})
    .then(() => useAppStore.getState().requestChatInjection({ sessionId, text: pageCommentRequest(comment), mode: 'append', submit: true, startDraft: true, source: 'page-comment' }));
}

/** Whether a page's conversation is open over its text in the Pages view (it then takes the corner beside the text). */
export function usePageDockShowsChat(pageId: string): boolean {
  const mapped = usePageStore((state) => state.dockSessions[pageId]);
  const open = usePageStore((state) => state.dockOpen);
  return useAppStore((state) => {
    const session = mapped ? state.sessions[mapped] : undefined;
    return Boolean(session && !session.isDraft && (open || (session.permissionRequests?.length ?? 0) > 0));
  });
}

/**
 * Hands a passage of a page, or a comment on it, to an agent from the Pages
 * view: into the composer of the page's dock, with what it is about already
 * written. The page itself is named to the agent with every message, so the
 * text only says what the question is about.
 */
export function askInPageDock(page: PageInfo, about: { passage?: string; comment?: PageComment } = {}): void {
  const parts: string[] = [];
  if (about.comment) {
    parts.push(pageCommentRequest(about.comment));
  } else if (about.passage?.trim()) {
    parts.push('About this passage:', quotedPassage(about.passage));
  }
  const pages = usePageStore.getState();
  const current = pages.dockSessions[page.id];
  const sessionId = current && useAppStore.getState().sessions[current] ? current : newDockSession(page.id);
  pages.setDockOpen(true);
  if (!parts.length) return;
  // Offered to the conversation's composer, which keeps what is already typed
  // there. A dock that was tucked away has its composer a moment later, so
  // the offer is made again; a composer that took it ignores the second.
  const offer = () => window.dispatchEvent(new CustomEvent('aegis-composer-set-prompt', { detail: { sessionId, text: `${parts.join('\n\n')}\n\n` } }));
  window.requestAnimationFrame(offer);
  window.setTimeout(offer, 200);
}

/**
 * The conversation about a page, floating over its text in the Pages view. It
 * starts as a composer; once a message is sent the conversation opens above
 * it, in place. Tucked away it is a round button in the corner. The agent is
 * told which page it floats over with every message.
 */
export function PageAgentDock({ page, codexModelConfig }: { page: PageInfo; codexModelConfig: CodexModelConfig }) {
  const pageId = page.id;
  const mapped = usePageStore((state) => state.dockSessions[pageId]);
  const open = usePageStore((state) => state.dockOpen);
  const setOpen = usePageStore((state) => state.setDockOpen);
  const sessionsLoaded = useAppStore((state) => state.sessionsLoaded);
  const session = useAppStore((state) => (mapped ? state.sessions[mapped] : undefined));
  const promotion = useAppStore((state) => state.draftPromotion);

  // A page has a conversation from the start; one that is gone (deleted, or a
  // draft from before a restart) is replaced once the task list is known.
  useEffect(() => {
    if (!sessionsLoaded || session) return;
    newDockSession(pageId);
  }, [pageId, session, sessionsLoaded]);

  // A draft that was sent lives on under another id: follow it.
  useEffect(() => {
    if (promotion && promotion.from === mapped) usePageStore.getState().setDockSession(pageId, promotion.to);
  }, [mapped, pageId, promotion]);

  // The agent is told which page this conversation floats over.
  const sessionId = session?.id;
  useEffect(() => {
    if (!sessionId) return;
    void window.electron.pages.setFocus(sessionId, pageId).catch(() => {});
  }, [pageId, sessionId]);

  const isDraft = !session || session.isDraft;
  const running = session?.status === 'running';
  // The agent waits on an approval: the conversation shows until it is answered.
  const waiting = !isDraft && (session?.permissionRequests?.length ?? 0) > 0;
  const shown = open || waiting;
  const wasDraft = useRef(isDraft);
  useEffect(() => {
    // Sending the first message opens the conversation, even from a tucked-away
    // dock; a comment that was sent to the agent shows its progress in its own thread.
    if (wasDraft.current && !isDraft && !quietStarts.delete(pageId)) setOpen(true);
    wasDraft.current = isDraft;
  }, [isDraft, pageId, setOpen]);

  // What was typed here when a comment took the composer comes back once the conversation shows.
  useEffect(() => {
    const keep = (event: Event) => {
      const detail = (event as CustomEvent<{ sessionId?: string; text?: string }>).detail;
      if (detail?.text && detail.sessionId === sessionId) setAside.set(pageId, detail.text);
    };
    window.addEventListener('aegis-composer-set-aside', keep);
    return () => window.removeEventListener('aegis-composer-set-aside', keep);
  }, [pageId, sessionId]);
  // Offered each time the conversation shows, until something is typed there: its composer
  // may not be on screen the first time (an approval takes its place), and keeps nothing
  // once the conversation is tucked away again. A composer with text in it takes none.
  useEffect(() => {
    const text = setAside.get(pageId);
    if (!shown || !sessionId || !text) return;
    const offer = () => window.dispatchEvent(new CustomEvent('aegis-composer-set-prompt', { detail: { sessionId, text } }));
    window.requestAnimationFrame(offer);
    const timer = window.setTimeout(offer, 200);
    return () => window.clearTimeout(timer);
  }, [pageId, sessionId, shown]);

  if (!session) return null;

  const openInHome = () => {
    const app = useAppStore.getState();
    app.setShowSettings(false);
    app.setActiveWorkspace('chat');
    app.setActiveSession(session.id);
    useAppStore.getState().openRightUtilityTab(`page:${pageId}`);
  };

  // One element whether the conversation shows or is tucked away, so the composer of one
  // not started yet stays the same composer: what is typed in it is still there when a
  // comment handed to the agent goes out through it.
  return (
    <>
      {shown ? null : (
        <button
          type="button"
          aria-label="Open chat"
          title="Open chat"
          data-page-dock="button"
          data-running={running || undefined}
          onClick={() => setOpen(true)}
          className="aegis-page-dock aegis-page-dock-button no-drag absolute bottom-4 right-4 z-30 inline-flex h-10 w-10 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
        >
          <MessageCircle className="h-[18px] w-[18px]" strokeWidth={1.6} />
        </button>
      )}
      <div
        role="complementary"
        aria-label="Page conversation"
        aria-hidden={!shown || undefined}
        data-page-dock={shown ? (isDraft ? 'composer' : 'chat') : undefined}
        data-page-dock-held={shown ? undefined : ''}
        onInputCapture={() => setAside.delete(pageId)}
        className={`aegis-page-dock absolute bottom-4 right-4 z-30 flex-col overflow-hidden rounded-[16px] ${shown ? 'flex' : 'hidden'}`}
        style={{ width: isDraft ? 440 : 460, maxWidth: 'calc(100% - 32px)', height: isDraft ? undefined : 'min(620px, calc(100% - 32px))' }}
      >
        <div className="flex h-9 flex-shrink-0 items-center gap-1 border-b border-[var(--panel-soft-divider,var(--border))] pl-1.5 pr-1.5" data-page-dock-head>
          <button type="button" className={ICON_BUTTON} aria-label="Minimize" title="Minimize" data-page-dock-minimize disabled={waiting} onClick={() => setOpen(false)}>
            <Minus className="h-3.5 w-3.5" />
          </button>
          {!isDraft && session.provider ? (
            <span className="inline-flex h-5 w-5 flex-shrink-0 items-center justify-center [&>svg]:h-3.5 [&>svg]:w-3.5">
              <ProviderIcon provider={session.provider} />
            </span>
          ) : null}
          <span className="min-w-0 flex-1 truncate px-1 text-[12.5px] font-medium text-[var(--text-primary)]" data-page-dock-title>
            {isDraft ? 'New chat' : session.title || 'Chat'}
          </span>
          {!isDraft ? (
            <>
              {shown && <DockEnvironmentHub sessionId={session.id} />}
              <button type="button" className={ICON_BUTTON} aria-label="New chat" title="New chat" data-page-dock-new onClick={() => newDockSession(pageId)}>
                <SquarePen className="h-3.5 w-3.5" strokeWidth={1.6} />
              </button>
              <button type="button" className={ICON_BUTTON} aria-label="Open in Home" title="Open in Home" data-page-dock-home onClick={openInHome}>
                <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.6} />
              </button>
            </>
          ) : null}
        </div>
        {/* Tucked away, a conversation still takes what is sent to it through its composer; its messages are drawn only while it shows. */}
        {isDraft || !shown ? (
          <div className="aegis-page-dock-composer" data-page-dock-composer>
            <PromptInput key={session.id} sessionId={session.id} idlePlaceholder="Do anything" />
          </div>
        ) : (
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col" data-page-dock-chat>
            <ChatPane paneId={`page-dock:${session.id}`} sessionId={session.id} isActive onActivate={() => {}} codexModelConfig={codexModelConfig} showHeader={false} />
          </div>
        )}
      </div>
    </>
  );
}
