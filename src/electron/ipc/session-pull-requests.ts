import { BrowserWindow } from 'electron';
import { ipcMainHandle } from '../util';
import { attachTaskPullRequest, detachTaskPullRequest, listSettledWorktreeSessions, listSidebarPullRequests, listTaskPullRequests } from '../libs/session-pull-requests';
import type { AttachSessionPullRequestInput } from '../../shared/types';

export function notifySessionPullRequestsChanged(sessionId: string) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('session-pull-requests-changed', sessionId);
  }
}

export function setupSessionPullRequestsIPC() {
  const changed = notifySessionPullRequestsChanged;
  // A refresh that stored a new state (say, merged) tells the sidebar at once instead of at its next poll.
  ipcMainHandle('list-session-pull-requests', (_, sessionId: string, refresh?: boolean) =>
    listTaskPullRequests(sessionId, refresh === true, () => changed(sessionId)));
  ipcMainHandle('list-sidebar-pull-requests', (_, refresh?: boolean) => listSidebarPullRequests(refresh === true));
  ipcMainHandle('list-settled-worktree-sessions', () => listSettledWorktreeSessions());
  ipcMainHandle('attach-session-pull-request', async (_, input: AttachSessionPullRequestInput) => {
    const result = await attachTaskPullRequest(input);
    if (result.created) changed(input.sessionId);
    return result;
  });
  ipcMainHandle('detach-session-pull-request', (_, sessionId: string, url: string, attachedAt: number) => {
    detachTaskPullRequest(sessionId, url, attachedAt);
    changed(sessionId);
  });
}
