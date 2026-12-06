import { toast } from 'sonner';
import { createPageLink, type PageComment, type PageInfo } from '../../shared/pages';
import { saveDraftComposer } from './draft-composer';
import { confirmDialog } from '../components/ui/confirm-dialog';
import { useAppStore } from '../store/useAppStore';
import { usePageStore } from '../store/usePageStore';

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

/**
 * Hands a page to an agent: a new task whose message already names the page
 * (and the passage or the comment it is about), with the page open beside
 * it. The person adds what they want, picks the agent, and sends.
 */
export function askAgentAboutPage(page: PageInfo, about: { passage?: string; comment?: PageComment } = {}): void {
  const app = useAppStore.getState();
  const quoted = (text: string) =>
    text
      .trim()
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n');
  const parts = [`[${page.title}](${createPageLink(page.id)})`];
  if (about.comment) {
    parts.push(`Address this comment on the page (commentId ${about.comment.id}), then reply in its thread:`, quoted(about.comment.quote));
    parts.push(about.comment.messages.map((message) => `${message.author ? 'Agent' : 'Me'}: ${message.text}`).join('\n'));
  } else if (about.passage?.trim()) {
    parts.push('About this passage:', quoted(about.passage));
  }
  const prompt = `${parts.join('\n\n')}\n\n`;
  app.setShowSettings(false);
  app.setActiveWorkspace('chat');
  const sessionId = app.createDraftSession(app.projectCwd);
  // The draft's composer takes this as what was typed in it.
  saveDraftComposer(sessionId, { prompt, attachments: [] });
  useAppStore.getState().openRightUtilityTab(`page:${page.id}`);
}
