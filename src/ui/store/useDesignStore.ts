import { useEffect, useState } from "react";
import { create } from "zustand";
import { useAppStore } from "./useAppStore";
import { useDesignDraftStore } from "./useDesignDraftStore";
import type { DesignSummary } from "../../shared/design-types";
import type { DesignSelectionRef } from "../../shared/types";
import type { DesignStyleRef } from "../../shared/design-style-ref";
import { sameDesignSelection } from "../../shared/design-selection";
import { toast } from "sonner";

/** A request from outside the canvas (e.g. chat "View thread") to focus a target. */
export interface DesignFocusRequest {
  sessionId: string;
  documentId: string;
  boardId?: string;
  commentId?: string;
  nonce: number;
}

/** A design to show in the Design section: the canvas and its conversation. */
export interface DesignSectionTarget {
  sessionId: string;
  documentId?: string;
}

/**
 * What is selected on a chat's open canvas, shown as a chip in its composer.
 * Sending a message snapshots it into the message, so the agent gets this.
 */
export type DesignCanvasSelection = DesignSelectionRef;

/** What the design composer asks for: a style guide and how many directions. */
export interface DesignComposerChoice {
  styleId?: string;
  styleName?: string;
  /** The style was not picked here: it is the design's own (or the project's) and follows it. */
  inherited?: boolean;
  /** The user cleared the style: none applies, and none comes back on its own. */
  noStyle?: boolean;
  /** 1 = no variations. */
  variants: number;
  /** A project template new boards start from. */
  templateId?: string;
  templateName?: string;
}
export const DEFAULT_COMPOSER_CHOICE: DesignComposerChoice = { variants: 1 };

// Counts a conversation's local changes, so a saved choice read meanwhile never undoes a newer pick.
const composerEdits = new Map<string, number>();
/** The latest read of a conversation's saved choice: an older one that answers later is dropped. */
const composerLoads = new Map<string, number>();

/**
 * The style a message sent now goes with: what the design composer shows.
 * Undefined for a conversation whose design composer was never shown (the
 * main process then goes by the saved choice).
 */
export function composerStyleRef(sessionId: string): DesignStyleRef | undefined {
  const choice = useDesignStore.getState().composer[sessionId];
  if (!choice) return undefined;
  return choice.styleId ? { id: choice.styleId, ...(choice.styleName ? { name: choice.styleName } : {}) } : { id: null };
}

export const useDesignStore = create<{
  titles: Record<string, string>;
  composer: Record<string, DesignComposerChoice | undefined>;
  /** Set a session's composer choice; it is saved with the conversation, and the next message carries it to the agent. */
  setComposerChoice: (sessionId: string, choice: DesignComposerChoice) => void;
  /**
   * Reads a conversation's saved choice, so its composer shows after a reload
   * or a restart what the agent gets. With nothing picked, the style is the
   * design's own.
   */
  loadComposerChoice: (sessionId: string, documentId?: string, cwd?: string | null) => Promise<void>;
  /** Every design, newest first (the Design section's library); null until loaded. */
  library: DesignSummary[] | null;
  refreshLibrary: () => Promise<void>;
  selections: Record<string, DesignCanvasSelection | undefined>;
  setSelection: (sessionId: string, selection: DesignCanvasSelection | undefined) => void;
  /** The composer dropped the selection chip: the canvas clears its selection. */
  clearRequest: { sessionId: string; nonce: number } | null;
  requestClearSelection: (sessionId: string) => void;
  /** What the Design section shows; null shows the library's newest design. */
  section: DesignSectionTarget | null;
  setSection: (target: DesignSectionTarget | null) => void;
  /** The user opened the sidebar in a full-page section (Design, Automations); closed again once they leave that section. */
  sectionSidebarOpen: boolean;
  setSectionSidebarOpen: (open: boolean) => void;
  remember: (doc: Pick<DesignSummary, "id" | "title">) => void;
  focusRequest: DesignFocusRequest | null;
  requestFocus: (request: Omit<DesignFocusRequest, "nonce">) => void;
  consumeFocus: (nonce: number) => void;
}>((set, get) => ({
  titles: {},
  composer: {},
  setComposerChoice: (sessionId, choice) => {
    composerEdits.set(sessionId, (composerEdits.get(sessionId) ?? 0) + 1);
    set((s) => ({ composer: { ...s.composer, [sessionId]: choice } }));
    // An inherited style is not a pick: nothing is saved for it. null says the user cleared the style.
    const styleId = choice.inherited ? undefined : choice.styleId ?? (choice.noStyle ? null : undefined);
    void window.electron.design
      ?.composer({ sessionId, styleId, variants: choice.variants, templateId: choice.templateId })
      .catch(() => {});
  },
  loadComposerChoice: async (sessionId, documentId, cwd) => {
    const read = window.electron.design?.composerChoice;
    if (!read) return;
    const edits = composerEdits.get(sessionId) ?? 0;
    const load = (composerLoads.get(sessionId) ?? 0) + 1;
    composerLoads.set(sessionId, load);
    const saved = await read({ sessionId, ...(documentId ? { documentId } : {}), ...(cwd ? { cwd } : {}) }).catch(() => null);
    // The user's own edit meanwhile, or a later read (another design came to the front), wins.
    if (!saved || (composerEdits.get(sessionId) ?? 0) !== edits || composerLoads.get(sessionId) !== load) return;
    set((s) => ({ composer: { ...s.composer, [sessionId]: { ...saved, variants: saved.variants > 1 ? saved.variants : 1 } } }));
  },
  library: null,
  refreshLibrary: async () => {
    const rows = await window.electron.design?.listAll().catch(() => null);
    if (rows) set({ library: rows });
  },
  section: null,
  setSection: (section) => set({ section }),
  sectionSidebarOpen: false,
  setSectionSidebarOpen: (sectionSidebarOpen) => set({ sectionSidebarOpen }),
  selections: {},
  setSelection: (sessionId, selection) =>
    set((s) => {
      if (sameDesignSelection(s.selections[sessionId], selection)) return s;
      return { selections: { ...s.selections, [sessionId]: selection } };
    }),
  clearRequest: null,
  requestClearSelection: (sessionId) =>
    set((s) => ({
      clearRequest: { sessionId, nonce: Date.now() + Math.random() },
      selections: { ...s.selections, [sessionId]: undefined },
    })),
  remember: (doc) =>
    set((s) =>
      s.titles[doc.id] === doc.title
        ? s
        : { titles: { ...s.titles, [doc.id]: doc.title } },
    ),
  focusRequest: null,
  requestFocus: (request) => {
    // The Design section shows one design: a chat there may ask for another it touched.
    const { section } = get();
    if (section && section.documentId !== request.documentId && useAppStore.getState().activeWorkspace === "design") {
      set({ section: { sessionId: request.sessionId, documentId: request.documentId } });
    }
    set({ focusRequest: { ...request, nonce: Date.now() + Math.random() } });
    useAppStore
      .getState()
      .setActiveRightUtilityTab(`design:${request.documentId}`);
  },
  consumeFocus: (nonce) =>
    set((s) =>
      s.focusRequest?.nonce === nonce ? { focusRequest: null } : s,
    ),
}));

// Leaving Design or Automations ends the visit the sidebar was opened for. Pages keeps its own state.
useAppStore.subscribe((app, before) => {
  const wasFullPage = before.activeWorkspace === "design" || before.activeWorkspace === "automations";
  if (wasFullPage && app.activeWorkspace !== before.activeWorkspace && useDesignStore.getState().sectionSidebarOpen) {
    useDesignStore.getState().setSectionSidebarOpen(false);
  }
});

/**
 * Show a design: beside its chat in the right pane, or full size in the
 * Design section with the conversation floating over the canvas.
 */
export function openDesign(target: { sessionId: string; documentId: string; where: "pane" | "section" }) {
  const app = useAppStore.getState();
  if (target.where === "section") {
    useDesignStore.getState().setSection({ sessionId: target.sessionId, documentId: target.documentId });
    app.setActiveWorkspace("design");
    return;
  }
  if (app.activeWorkspace !== "chat") app.setActiveWorkspace("chat");
  if (app.activeSessionId !== target.sessionId) app.setActiveSession(target.sessionId);
  // After the session switch restores that chat's own right pane.
  queueMicrotask(() => useAppStore.getState().setActiveRightUtilityTab(`design:${target.documentId}`));
}

/** A board link in an agent's reply: shows that board on the canvas beside the chat. */
export async function openDesignLink(sessionId: string, documentId: string, boardId: string) {
  const doc = await window.electron.design?.read({ sessionId, documentId }).catch(() => null);
  if (!doc?.boards.some((board) => board.id === boardId)) {
    toast.error("That board no longer exists.");
    return;
  }
  useDesignStore.getState().requestFocus({ sessionId, documentId, boardId });
}

const EMPTY_LIBRARY: DesignSummary[] = [];
/** The design library, loaded on first use and kept current by subscribeDesignChanges. */
export function useDesignLibrary(): DesignSummary[] | null {
  const [attempted, setAttempted] = useState(false);
  const library = useDesignStore((s) => s.library);
  useEffect(() => {
    if (library === null) void useDesignStore.getState().refreshLibrary().then(() => setAttempted(true));
  }, [library]);
  return library ?? (attempted ? EMPTY_LIBRARY : null);
}

/** The design's most recent chat that still exists here, if any. */
export function liveDesignChat(design: Pick<DesignSummary, "chats" | "sessionId">): string | undefined {
  const sessions = useAppStore.getState().sessions;
  return [...design.chats, design.sessionId].find((id) => !!sessions[id]);
}

/**
 * A new chat on an existing design: a draft in the design's project that is
 * one of the design's chats from the start, so its agent works on this design.
 */
export function startDesignChat(design: Pick<DesignSummary, "id" | "project">) {
  const app = useAppStore.getState();
  const sessionId = app.createDetachedDraftSession(design.project ?? app.projectCwd, "New chat");
  void window.electron.design?.join({ sessionId, documentId: design.id }).catch(() => {});
  useDesignStore.getState().setSection({ sessionId, documentId: design.id });
  if (app.activeWorkspace !== "design") app.setActiveWorkspace("design");
  return sessionId;
}

/** Open a design in the Design section with its latest chat, or a new one. */
export function openDesignInSection(design: DesignSummary) {
  const sessionId = liveDesignChat(design);
  if (!sessionId) return startDesignChat(design);
  useDesignStore.getState().setSection({ sessionId, documentId: design.id });
  const app = useAppStore.getState();
  if (app.activeWorkspace !== "design") app.setActiveWorkspace("design");
  return sessionId;
}

/** Deletes a design after asking; its chats stay. */
export async function deleteDesign(design: Pick<DesignSummary, "id" | "title">) {
  const { confirmDialog } = await import("../components/ui/confirm-dialog");
  const ok = await confirmDialog({
    title: `Delete "${design.title}"?`,
    description: "Its boards, comments and history are deleted. The chats that worked on it stay.",
    confirmLabel: "Delete design",
    tone: "danger",
  });
  if (!ok) return false;
  return (await window.electron.design?.remove({ documentId: design.id })) ?? false;
}

/** A new design in the Design section: an empty canvas whose chat starts with the first message. */
export function startNewDesign(cwd?: string | null) {
  const app = useAppStore.getState();
  const sessionId = app.createDetachedDraftSession(cwd ?? app.projectCwd, "New design");
  useDesignStore.getState().setSection({ sessionId });
  if (app.activeWorkspace !== "design") app.setActiveWorkspace("design");
  return sessionId;
}

export function subscribeDesignChanges(forgetDesign: (id: string) => void) {
  // A draft the Design section shows became a real chat: follow it.
  const offPromotion = useAppStore.subscribe((state, previous) => {
    const promotion = state.draftPromotion;
    if (!promotion || promotion === previous.draftPromotion) return;
    const design = useDesignStore.getState();
    if (design.section?.sessionId === promotion.from) design.setSection({ ...design.section, sessionId: promotion.to });
    const choice = design.composer[promotion.from];
    if (choice) useDesignStore.setState((s) => ({ composer: { ...s.composer, [promotion.to]: choice, [promotion.from]: undefined } }));
  });
  const offChanges = window.electron.design?.onChanged((event) => {
    const design = useDesignStore.getState();
    if (event.deleted) {
      forgetDesign(event.documentId);
      void design.refreshLibrary();
      if (design.section?.documentId === event.documentId) design.setSection(null);
      const store = useAppStore.getState();
      if (store.rightUtilityTabs.includes(`design:${event.documentId}`)) store.closeRightUtilityTab(`design:${event.documentId}`);
      return;
    }
    design.remember({ id: event.documentId, title: event.title });
    if (event.scope === "chats") {
      void design.refreshLibrary();
      return;
    }
    if (event.scope !== "comments") {
      void design.refreshLibrary();
      // The saved version replaces the boards drawn while it was written.
      useDesignDraftStore.getState().settle(event.documentId, event.sessionId, event.operationId);
    }
    const store = useAppStore.getState();
    // The Design section's new design shows the canvas its first message made.
    if (event.created && store.activeWorkspace === "design" && design.section?.sessionId === event.sessionId && !design.section.documentId) {
      design.setSection({ sessionId: event.sessionId, documentId: event.documentId });
    }
    // Background generation never steals the foreground conversation's panel.
    // A design started from a chat opens beside it, never in full view; one
    // started in the Design section is already on screen there.
    if (event.created && store.activeWorkspace === "chat" && store.activeSessionId === event.sessionId) {
      store.setActiveRightUtilityTab(`design:${event.documentId}`);
      if (store.rightPanelFullscreen) store.setRightPanelFullscreen(null);
    }
  });
  return () => {
    offPromotion();
    offChanges?.();
  };
}
