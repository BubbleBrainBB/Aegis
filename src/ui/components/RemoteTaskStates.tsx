import { useEffect, useMemo, useRef } from 'react';
import { useAppStore } from '../store/useAppStore';
import { useSessionOrganization } from '../store/useSessionOrganizationStore';
import { useSidebarPullRequests, useSidebarPullRequestStore } from '../store/useSidebarPullRequests';
import { useWorkflowRunningSessions, useWorkflowWaitingSessions } from '../store/useWorkflowStore';
import { taskStatesOf, type TaskStateSources } from '../utils/task-state';

/** Streamed text changes a session many times a second; its state changes rarely. */
const SETTLE_MS = 500;

/**
 * Tells the main process where each task stands, whenever that changes, so a
 * paired phone shows the states the sidebar shows here (a result to review, a
 * question, done). Draws nothing. It reads the pull requests the sidebar and
 * My Tasks keep current and does not keep them current itself.
 */
export function RemoteTaskStates() {
  const sessions = useAppStore((state) => state.sessions);
  const organization = useSessionOrganization();
  const prsBySession = useSidebarPullRequests(false);
  const settledWorktrees = useSidebarPullRequestStore((state) => state.settledWorktrees);
  const settledCheckedAt = useSidebarPullRequestStore((state) => state.settledCheckedAt);
  const workflowSessions = useWorkflowRunningSessions();
  const workflowWaiting = useWorkflowWaitingSessions();
  const sources = useMemo<TaskStateSources>(
    () => ({ organization, prsBySession, worktrees: { settledWorktrees, settledCheckedAt }, workflowSessions, workflowWaiting }),
    [organization, prsBySession, settledWorktrees, settledCheckedAt, workflowSessions, workflowWaiting]
  );
  const latest = useRef({ sessions, sources });
  latest.current = { sessions, sources };
  const sent = useRef('');
  const timer = useRef<number | null>(null);
  useEffect(() => {
    const report = window.electron?.remoteTaskStates;
    // One report is already on its way: it reads what is current when it runs.
    // Starting the wait over on each change would hold it back for as long as a reply streams.
    if (typeof report !== 'function' || timer.current !== null) return;
    timer.current = window.setTimeout(() => {
      timer.current = null;
      const states = taskStatesOf(latest.current.sessions, latest.current.sources);
      const next = JSON.stringify(states);
      if (next === sent.current) return;
      sent.current = next;
      void report(states).catch(() => {
        // Say it again on the next change.
        sent.current = '';
      });
    }, SETTLE_MS);
  }, [sessions, sources]);
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
    },
    []
  );
  return null;
}
