import { toast } from 'sonner';
import { createPageLink, type PageComment, type PageInfo } from '../../shared/pages';
import { saveDraftComposer } from './draft-composer';
import { confirmDialog } from '../components/ui/confirm-dialog';
import { useAppStore } from '../store/useAppStore';
import { usePageStore } from '../store/usePageStore';
import type { AgentProvider } from '../types';
import { loadPreferredProvider } from './provider';

/** Asks, then removes a page; the pages under it move up. */
export async function removePageWithConfirm(page: PageInfo): Promise<void> {
  const confirmed = await confirmDialog({ title: `Delete "${page.title}"?`, confirmLabel: 'Delete', tone: 'danger' });
  if (!confirmed) return;
  if (!(await usePageStore.getState().remove(page.id))) toast.error('The page could not be deleted.');
}

/** Copies a page's link as Markdown, the form agents write it in. */
export async function copyPageLink(page: PageInfo): Promise<void> {
  try {
    await navigator.clipboard.writeText(`[${page.title}](${createPageLink(page.id)})`);
    toast.success('Link copied');
  } catch {
    toast.error('The link could not be copied.');
  }
}

/**
 * A page link in a conversation: the page opens beside that conversation, so
 * both stay in view. Anywhere else it opens in Pages.
 */
export function openPageLink(pageId: string, chatSessionId?: string | null): void {
  const app = useAppStore.getState();
  if (app.activeWorkspace === 'chat' && !app.showSettings && app.activeSessionId && (!chatSessionId || chatSessionId === app.activeSessionId)) {
    app.openRightUtilityTab(`page:${pageId}`);
    return;
  }
  usePageStore.getState().open(pageId);
  app.setShowSettings(false);
  app.setActiveWorkspace('pages');
}

/** A passage as it is quoted to an agent. */
export function quotedPassage(text: string): string {
  return text
    .trim()
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');
}

/** A comment thread as an agent is asked to address it. */
export function pageCommentRequest(comment: PageComment): string {
  return [
    `Address this comment on the page (commentId ${comment.id}), then reply in its thread:`,
    quotedPassage(comment.quote),
    comment.messages.map((message) => `${message.author ? 'Agent' : 'Me'}: ${message.text}`).join('\n'),
  ].join('\n\n');
}

/** The agent a conversation is with; one not started yet goes to the agent last picked. */
export function pageChatAgent(sessionId: string | null | undefined): AgentProvider {
  const session = sessionId ? useAppStore.getState().sessions[sessionId] : undefined;
  return session?.provider ?? loadPreferredProvider();
}

/**
 * Sends a comment on a page to the agent of a conversation the page is open
 * beside, as that conversation's next message (its first, when it has not
 * started), without the person sending it there themselves. The comment's
 * thread shows the agent at work, and its answer.
 */
export function sendPageCommentToChat(page: PageInfo, comment: PageComment, sessionId: string): void {
  const app = useAppStore.getState();
  if (!app.sessions[sessionId]) return;
  usePageStore.getState().noteCommentAsk(comment.id, { provider: pageChatAgent(sessionId), at: Date.now(), sessionId });
  // The conversation may change the page and reply on it without asking: the person asked it to.
  void window.electron.pages
    .grantCommentWrites(sessionId, page.id)
    .catch(() => {})
    .then(() =>
      useAppStore.getState().requestChatInjection({
        sessionId,
        text: `[${page.title}](${createPageLink(page.id)})\n\n${pageCommentRequest(comment)}`,
        mode: 'append',
        submit: true,
        startDraft: true,
        source: 'page-comment',
      }),
    );
}

/**
 * Hands a page to an agent: a new task whose message already names the page
 * (and the passage or the comment it is about), with the page open beside
 * it. The person adds what they want, picks the agent, and sends.
 */
export function askAgentAboutPage(page: PageInfo, about: { passage?: string; comment?: PageComment } = {}): void {
  const app = useAppStore.getState();
  const parts = [`[${page.title}](${createPageLink(page.id)})`];
  if (about.comment) {
    parts.push(pageCommentRequest(about.comment));
  } else if (about.passage?.trim()) {
    parts.push('About this passage:', quotedPassage(about.passage));
  }
  const prompt = `${parts.join('\n\n')}\n\n`;
  app.setShowSettings(false);
  app.setActiveWorkspace('chat');
  const sessionId = app.createDraftSession(app.projectCwd);
  // The draft's composer takes this as what was typed in it.
  saveDraftComposer(sessionId, { prompt, attachments: [] });
  useAppStore.getState().openRightUtilityTab(`page:${page.id}`);
}
