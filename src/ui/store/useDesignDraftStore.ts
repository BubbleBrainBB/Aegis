import { create } from "zustand";
import type { DesignDraftMessage } from "../components/design/design-drafts";

/**
 * design_update calls still being written, per session and call. Transient:
 * a draft goes when its design saves the real version, the turn ends, or the
 * session is deleted.
 */
export const useDesignDraftStore = create<{
  drafts: Record<string, Record<string, DesignDraftMessage> | undefined>;
  /** Operation ids already saved during this turn. A retry has no new change event. */
  saved: Record<string, ReadonlySet<string> | undefined>;
  put: (sessionId: string, draft: DesignDraftMessage) => void;
  /** The design saved: its finished drafts are now real boards. */
  settle: (documentId: string, sessionId: string, operationId?: string) => void;
  /** Replays and rejected writes also finish, without a document change event. */
  finish: (sessionId: string, toolUseId: string) => void;
  clear: (sessionId: string) => void;
}>((set) => ({
  drafts: {},
  saved: {},
  put: (sessionId, draft) =>
    set((s) => {
      const calls = { ...s.drafts[sessionId] };
      if (draft.operationId && s.saved[sessionId]?.has(draft.operationId)) {
        // The operation id may arrive after an earlier partial draft.
        if (!calls[draft.toolUseId]) return s;
        delete calls[draft.toolUseId];
      } else {
        calls[draft.toolUseId] = draft;
      }
      return { drafts: { ...s.drafts, [sessionId]: calls } };
    }),
  settle: (documentId, sessionId, operationId) =>
    set((s) => {
      const calls = s.drafts[sessionId];
      if (!calls) return s;
      const kept = { ...calls };
      let changed = false;
      for (const [id, d] of Object.entries(calls)) {
        if (d.documentId !== documentId || d.operationId !== operationId || !d.boards.every(b => b.complete)) continue;
        delete kept[id];
        changed = true;
      }
      if (!changed) return s;
      return {
        drafts: { ...s.drafts, [sessionId]: kept },
        saved: operationId ? { ...s.saved, [sessionId]: new Set(s.saved[sessionId]).add(operationId) } : s.saved,
      };
    }),
  finish: (sessionId, toolUseId) =>
    set((s) => {
      const calls = s.drafts[sessionId];
      if (!calls?.[toolUseId]) return s;
      const kept = { ...calls };
      delete kept[toolUseId];
      return { drafts: { ...s.drafts, [sessionId]: kept } };
    }),
  clear: (sessionId) =>
    set((s) => s.drafts[sessionId] ? {
      drafts: { ...s.drafts, [sessionId]: undefined },
      saved: { ...s.saved, [sessionId]: undefined },
    } : s),
}));

const NONE: DesignDraftMessage[] = [];
/** Drafts of one design (or of any design in the session when documentId is omitted). */
export function selectDesignDrafts(
  state: ReturnType<typeof useDesignDraftStore.getState>,
  sessionId: string | null | undefined,
  documentId?: string,
): DesignDraftMessage[] {
  const calls = sessionId ? state.drafts[sessionId] : undefined;
  if (!calls) return NONE;
  const list = Object.values(calls).filter((d) => documentId === undefined || d.documentId === documentId);
  return list.length ? list : NONE;
}
