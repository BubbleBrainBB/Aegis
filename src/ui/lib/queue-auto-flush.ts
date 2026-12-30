import { mergeDirectoryReferences } from '../../shared/directory-references';
import type { AgentProvider } from '../types';
import { useAppStore } from '../store/useAppStore';
import { hasQueueFlushOwner, queuedBotModel, useComposerQueueStore } from '../store/useComposerQueueStore';
import { sendEvent } from '../hooks/useIPC';
import { sessionContinuePermissions } from '../utils/session-continue-permissions';

/**
 * Store-level queue auto-flush: when ANY session's running turn completes,
 * its queued composer messages are sent as the next turn — even when no pane
 * is showing that session. The mounted-composer effect in PromptInput claims
 * flush ownership for its bound session (it applies the live composer
 * selection); this watcher only covers ownerless sessions. Stored model/config
 * apply, with explicit permission preferences for providers that do not store
 * a per-session permission mode (the same settings as the chat composer).
 */

let started = false;
let prevSessionsRef: unknown = null;
let prevStatuses = new Map<string, string>();

function snapshotStatuses(sessions: Record<string, { status?: string }>): Map<string, string> {
  const map = new Map<string, string>();
  for (const [sessionId, session] of Object.entries(sessions)) {
    if (session?.status) map.set(sessionId, session.status);
  }
  return map;
}

export function startQueueAutoFlush(): void {
  if (started) return;
  started = true;
  const initial = useAppStore.getState();
  prevSessionsRef = initial.sessions;
  prevStatuses = snapshotStatuses(initial.sessions);

  useAppStore.subscribe((state) => {
    if (state.sessions === prevSessionsRef) return;
    prevSessionsRef = state.sessions;
    const next = snapshotStatuses(state.sessions);
    for (const [sessionId, status] of next) {
      if (status === 'completed' && prevStatuses.get(sessionId) === 'running') {
        flushIfUnowned(sessionId, state.sessions[sessionId]?.provider);
      }
    }
    prevStatuses = next;
  });
}

function flushIfUnowned(sessionId: string, provider: AgentProvider | undefined): void {
  if (hasQueueFlushOwner(sessionId)) return;
  const items = useComposerQueueStore.getState().takeNextBatch(sessionId);
  if (items.length === 0) return;
  if (items[0].exclusive && items[0].dispatch) { items[0].dispatch(); return; }
  const attachments = items.flatMap((item) => item.attachments);
  const directories = mergeDirectoryReferences(items.flatMap(item => item.directoryReferences ?? []));
  sendEvent({
    type: 'session.continue',
    payload: {
      sessionId,
      prompt: items.map((item) => item.displayPrompt).join('\n\n'),
      effectivePrompt: items.map((item) => item.effectivePrompt).join('\n\n'),
      attachments: attachments.length > 0 ? attachments : undefined,
      directoryReferences: directories.length ? directories : undefined,
      provider,
      ...queuedBotModel(items[0], provider),
      ...sessionContinuePermissions(useAppStore.getState().sessions[sessionId] ?? { provider }),
      codexSkills: items.flatMap((item) => item.references.codexSkills ?? []),
      codexMentions: items.flatMap((item) => item.references.codexMentions ?? []),
      // A batch shares one canvas selection and one style (the queue splits where either changes).
      ...(items[0].designSelection ? { designSelection: items[0].designSelection } : {}),
      ...(items[0].designStyle ? { designStyle: items[0].designStyle } : {}),
      ...(items.some((item) => item.reviewComments?.length) ? { reviewComments: items.flatMap((item) => item.reviewComments ?? []) } : {}),
      teamMode: 'solo',
      teamId: null,
    },
  });
}
