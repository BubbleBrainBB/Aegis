import { useEffect } from 'react';
import type { SessionContinuePayload } from '../../shared/types';
import type { DirectoryReference } from '../../shared/directory-references';
import { create } from 'zustand';
import type { AgentProvider, Attachment } from '../types';
import type { CodexReferencePayload } from '../utils/codex-composer';
import type { DesignSelectionRef } from '../../shared/types';
import { sameDesignSelection } from '../../shared/design-selection';
import { sameDesignStyle, type DesignStyleRef } from '../../shared/design-style-ref';

type ContinueSelection = Pick<SessionContinuePayload, 'model' | 'codexReasoningEffort' | 'codexFastMode'>;

/**
 * A composer message captured while the agent was still running a turn.
 * It waits above the composer as a chip: "Steer" dispatches it into the
 * running turn immediately; otherwise it auto-sends when the turn completes.
 *
 * Deliberately NOT part of the persisted app store — a queued message only
 * makes sense relative to the live turn it was queued behind.
 */
export interface QueuedComposerMessage {
  id: string;
  /** A bot may have changed its next model while the previous one was still running. */
  botChoice?: { provider: AgentProvider; selection: ContinueSelection };
  /** Text shown on the chip and used as the transcript user bubble. */
  displayPrompt: string;
  /** Normalized prompt (file mentions resolved) actually sent to the agent. */
  effectivePrompt: string;
  attachments: Attachment[];
  directoryReferences?: DirectoryReference[];
  /** A folder became unavailable. Require correction before another send. */
  needsEdit?: boolean;
  references: CodexReferencePayload;
  /** Preserve attachment numbering for a dedicated image edit turn. */
  exclusive?: boolean;
  /** A design comment: the thread its message links back to. */
  design?: import('../../shared/types').DesignPromptRef;
  /** The canvas selection shown in the composer when it was queued. */
  designSelection?: DesignSelectionRef;
  /** The style the design composer showed when it was queued: it goes out with that one. */
  designStyle?: DesignStyleRef;
  /** Comments on diff lines it carries (already written into effectivePrompt). */
  reviewComments?: import('../../shared/review-comments').ReviewComment[];
  /** A sent prompt handed back (Stop withdrew it): when it was first sent. */
  sentAt?: number;
  /** An exclusive action keeps its captured session configuration. */
  dispatch?: () => void;
  onRemove?: () => void;
}

interface ComposerQueueStore {
  queues: Record<string, QueuedComposerMessage[]>;
  enqueue: (sessionId: string, item: QueuedComposerMessage) => void;
  /**
   * Hand sent prompts back (they carry sentAt): ahead of anything queued
   * since, among other handed-back ones in the order they were sent — however
   * many separate hand-backs bring them.
   */
  restore: (sessionId: string, items: QueuedComposerMessage[]) => void;
  remove: (sessionId: string, itemId: string) => void;
  /** Atomically remove and return one item (empty result if already gone). */
  takeOne: (sessionId: string, itemId: string) => QueuedComposerMessage | null;
  /** Atomically drain the whole queue for a session. */
  takeAll: (sessionId: string) => QueuedComposerMessage[];
  takeNextBatch: (sessionId: string) => QueuedComposerMessage[];
}

const EMPTY_QUEUE: QueuedComposerMessage[] = [];

// Flush ownership: a mounted composer bound to a session claims its flush so
// the auto-send applies the LIVE composer selection (model, permission mode).
// The store-level watcher (queue-auto-flush.ts) only flushes sessions with no
// owner — i.e. panes the user navigated away from — using session-sticky
// config. Refcounted (split view can bind two composers to one session).
const flushOwners = new Map<string, number>();

export function claimQueueFlushOwner(sessionId: string): void {
  flushOwners.set(sessionId, (flushOwners.get(sessionId) || 0) + 1);
}

export function releaseQueueFlushOwner(sessionId: string): void {
  const count = (flushOwners.get(sessionId) || 0) - 1;
  if (count > 0) flushOwners.set(sessionId, count);
  else flushOwners.delete(sessionId);
}

export function useComposerQueueOwner(
  targetSessionId: string | null | undefined,
  botModelOwner: string | null | undefined,
  runtimeProvider: AgentProvider,
  { model, codexReasoningEffort, codexFastMode }: ContinueSelection,
) {
  useEffect(() => {
    if (!targetSessionId) return;
    claimQueueFlushOwner(targetSessionId);
    return () => {
      if (botModelOwner && model !== undefined) {
        retainQueuedBotChoice(targetSessionId, runtimeProvider, runtimeProvider === 'codex'
          ? { model, codexReasoningEffort, codexFastMode }
          : { model });
      }
      releaseQueueFlushOwner(targetSessionId);
    };
  }, [targetSessionId, botModelOwner, runtimeProvider, model, codexReasoningEffort, codexFastMode]);
}

/** Hand the last visible selection to the background flusher for this batch only. */
export function retainQueuedBotChoice(sessionId: string, provider: AgentProvider, selection: ContinueSelection): void {
  useComposerQueueStore.setState(state => {
    const queue = state.queues[sessionId];
    if (!queue?.length) return state;
    const items = queue.map(item => ({ ...item, botChoice: { provider, selection } }));
    return { queues: { ...state.queues, [sessionId]: items } };
  });
}

export function queuedBotModel(item: QueuedComposerMessage, provider: AgentProvider | undefined) {
  return item.botChoice && item.botChoice.provider === provider ? item.botChoice.selection : {};
}

export function hasQueueFlushOwner(sessionId: string): boolean {
  return (flushOwners.get(sessionId) || 0) > 0;
}

export const useComposerQueueStore = create<ComposerQueueStore>()((set, get) => ({
  queues: {},

  enqueue: (sessionId, item) =>
    set((state) => ({
      queues: {
        ...state.queues,
        [sessionId]: [...(state.queues[sessionId] ?? []), item],
      },
    })),

  restore: (sessionId, items) =>
    set((state) => {
      const queue = state.queues[sessionId] ?? [];
      const restored = [...queue.filter((item) => item.sentAt !== undefined), ...items]
        .sort((a, b) => (a.sentAt ?? 0) - (b.sentAt ?? 0));
      return {
        queues: {
          ...state.queues,
          [sessionId]: [...restored, ...queue.filter((item) => item.sentAt === undefined)],
        },
      };
    }),

  remove: (sessionId, itemId) => {
    const item = get().queues[sessionId]?.find(entry => entry.id === itemId);
    if (!item) return;
    set(state => ({ queues: { ...state.queues, [sessionId]: state.queues[sessionId].filter(entry => entry.id !== itemId) } }));
    item.onRemove?.();
  },

  takeOne: (sessionId, itemId) => {
    const item = get().queues[sessionId]?.find((entry) => entry.id === itemId) ?? null;
    if (item) set(state => ({ queues: { ...state.queues, [sessionId]: state.queues[sessionId].filter(entry => entry.id !== itemId) } }));
    return item;
  },

  takeNextBatch: (sessionId) => {
    const all = get().queues[sessionId] ?? EMPTY_QUEUE;
    const queue = all.filter(item => !item.needsEdit);
    // A batch is one turn with one canvas selection and one style: it also ends where either changes.
    const boundary = queue.findIndex((item, index) =>
      item.exclusive || (index > 0 && (!sameDesignSelection(item.designSelection, queue[0].designSelection) || !sameDesignStyle(item.designStyle, queue[0].designStyle))));
    const count = boundary === 0 ? 1 : boundary < 0 ? queue.length : boundary;
    const items = queue.slice(0, count);
    if (count) {
      const sent = new Set(items);
      set(state => ({ queues: { ...state.queues, [sessionId]: all.filter(item => !sent.has(item)) } }));
    }
    return items;
  },

  takeAll: (sessionId) => {
    const items = get().queues[sessionId] ?? EMPTY_QUEUE;
    if (items.length > 0) {
      set((state) => ({ queues: { ...state.queues, [sessionId]: [] } }));
    }
    return items;
  },
}));

export function selectQueuedMessages(
  state: ComposerQueueStore,
  sessionId: string | null | undefined
): QueuedComposerMessage[] {
  return (sessionId && state.queues[sessionId]) || EMPTY_QUEUE;
}
