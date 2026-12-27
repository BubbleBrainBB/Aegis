import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../../store/useAppStore';
import { activeSessionId } from '../../store/layout-tree';
import type { AppState, ChatPaneId, SessionView } from '../../types';

export interface ActiveEnvironmentContext {
  paneId: ChatPaneId | 'dock';
  paneLabel: string;
  sessionId: string | null;
  session: SessionView | null;
  title: string;
  projectCwd: string | null;
  effectiveCwd: string | null;
  envMode: 'local' | 'worktree';
  worktreePath: string | null;
  isRunning: boolean;
  isDraft: boolean;
  isDm: boolean;
  contextKey: string;
  unavailableReason: string | null;
}

function paneLabelFor(paneId: ChatPaneId): string {
  return paneId === 'secondary' ? 'Right pane' : 'Left pane';
}

export function buildEnvironmentContextSnapshot(context: ActiveEnvironmentContext) {
  return {
    paneId: context.paneId,
    sessionId: context.sessionId,
    cwd: context.effectiveCwd,
    contextKey: context.contextKey,
  };
}

export function selectEnvironmentPane(state: AppState) {
  // The legacy two-pane projection maps every leaf after the second to primary.
  // An empty focused leaf must not inherit another session's controls either.
  return {
    paneId: state.activePaneId,
    sessionId: activeSessionId(state.workspaceLayout),
    projectCwd: state.projectCwd,
  };
}

export function useActiveEnvironmentContext(): ActiveEnvironmentContext {
  const { paneId, sessionId, projectCwd } = useAppStore(useShallow(selectEnvironmentPane));
  return useSessionEnvironmentContext(sessionId, paneId, projectCwd);
}

export function useSessionEnvironmentContext(sessionId: string | null, paneId: ActiveEnvironmentContext['paneId'], projectCwd: string | null): ActiveEnvironmentContext {
  const session = useAppStore((s) => (sessionId ? s.sessions[sessionId] ?? null : null));

  return useMemo(() => {
    const resolvedProjectCwd = session?.projectCwd || session?.cwd || projectCwd || null;
    const effectiveCwd = session?.agentWorktreePath || session?.worktreePath || session?.cwd || resolvedProjectCwd || null;
    const envMode = session?.envMode === 'worktree' && session?.worktreePath ? 'worktree' : 'local';
    const isDraft = Boolean(session?.isDraft);
    const isDm = session?.scope === 'dm';
    const unavailableReason =
      !session
        ? 'No active thread in this pane.'
        : isDraft
          ? 'Draft threads do not have a stable environment yet.'
          : isDm
            ? 'Direct-message threads do not use a project environment.'
            : !effectiveCwd
              ? 'No workspace path is available for this thread.'
              : null;

    return {
      paneId,
      paneLabel: paneId === 'dock' ? 'Dock' : paneLabelFor(paneId),
      sessionId,
      session,
      title: session?.title || 'Untitled thread',
      projectCwd: resolvedProjectCwd,
      effectiveCwd,
      envMode,
      worktreePath: session?.worktreePath || null,
      isRunning: session?.status === 'running',
      isDraft,
      isDm,
      contextKey: [
        paneId,
        sessionId || 'no-session',
        effectiveCwd || 'no-cwd',
        envMode,
        session?.worktreePath || '',
      ].join(':'),
      unavailableReason,
    };
  }, [paneId, projectCwd, session, sessionId]);
}
