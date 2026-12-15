import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { PageInfo } from '../../shared/pages';
import type { AgentProvider } from '../types';
import { rendererStateStorage } from '../utils/renderer-state-storage';
import { setPageTitleSource } from '../utils/page-tool-display';

export type PagesAllView = 'list' | 'grid';

/** A comment handed to an agent: its thread shows the agent at work until it answers. */
export interface PageCommentAsk {
  provider: AgentProvider;
  at: number;
  /** The conversation it was sent in. A draft's first message makes it another one: `draftPromotion` says which. */
  sessionId: string;
}

type PageReadingPosition = {
  scrollTop: number;
  anchor: { pos: number; offset: number; revision: number } | null;
};

type PageState = {
  /** Every page, without its text. */
  pages: PageInfo[];
  loaded: boolean;
  /** The page open in the Pages view; null while it shows all pages. */
  activePageId: string | null;
  readingPosition: (pageId: string) => PageReadingPosition | undefined;
  rememberPosition: (pageId: string, position: PageReadingPosition | null) => void;
  /** Pages whose subpages are folded away in the list of all pages. */
  collapsed: string[];
  /** Whether the sidebar is open in Pages. Kept from one visit to the next: it is how pages are moved between. */
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
  /** How all pages are shown: rows with their subpages under them, or cards. */
  allView: PagesAllView;
  setAllView: (view: PagesAllView) => void;
  /** The conversation that floats over each page in the Pages view, by page. */
  dockSessions: Record<string, string>;
  /** Whether that conversation shows, or is tucked away as a button. */
  dockOpen: boolean;
  setDockSession: (pageId: string, sessionId: string) => void;
  setDockOpen: (open: boolean) => void;
  /** Whether a new comment goes straight to an agent; the last choice is kept. */
  commentSend: boolean;
  setCommentSend: (send: boolean) => void;
  /** Comments handed to an agent since the app started, by comment: who was asked, when, and in which conversation. */
  commentAsks: Record<string, PageCommentAsk>;
  noteCommentAsk: (commentId: string, ask: PageCommentAsk) => void;
  /** The latest change the main process told of: an open page reads itself again on it. */
  changed: { pageId: string; at: number } | null;
  load: () => Promise<void>;
  refresh: () => Promise<void>;
  noteChanged: (pageId: string, at: number) => void;
  open: (pageId: string | null) => void;
  /** Makes an empty page, under `parentId` when given, and opens it. */
  create: (parentId?: string | null) => Promise<PageInfo | null>;
  setPinned: (pageId: string, pinned: boolean) => Promise<void>;
  /** Puts a page under another, or at the top with null. Says why when it cannot. */
  move: (pageId: string, parentId: string | null) => Promise<string | null>;
  remove: (pageId: string) => Promise<boolean>;
  toggleCollapsed: (pageId: string) => void;
};

let loading: Promise<void> | null = null;
// Local to this renderer. Saving on the way out needs neither a render nor a storage write.
const readingPositions = new Map<string, PageReadingPosition>();

export const usePageStore = create<PageState>()(
  persist(
    (set, get) => ({
      pages: [],
      loaded: false,
      activePageId: null,
      readingPosition: (pageId) => readingPositions.get(pageId),
      rememberPosition: (pageId, position) => {
        if (position && get().pages.some((page) => page.id === pageId)) readingPositions.set(pageId, position);
        else readingPositions.delete(pageId);
      },
      collapsed: [],
      sidebarOpen: false,
      setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
      allView: 'list',
      setAllView: (allView) => set({ allView }),
      changed: null,
      dockSessions: {},
      dockOpen: true,

      setDockSession: (pageId, sessionId) => set((state) => ({ dockSessions: { ...state.dockSessions, [pageId]: sessionId } })),
      setDockOpen: (dockOpen) => set({ dockOpen }),
      commentSend: false,
      setCommentSend: (commentSend) => set({ commentSend }),
      commentAsks: {},
      noteCommentAsk: (commentId, ask) => set((state) => ({ commentAsks: { ...state.commentAsks, [commentId]: ask } })),

      load: () => {
        // A window without the bridge (a test page) has no pages.
        loading ??= Promise.resolve()
          .then(() => window.electron.pages.list())
          .then((pages) => {
            const active = get().activePageId;
            set({ pages, loaded: true, activePageId: active && pages.some((page) => page.id === active) ? active : null });
          })
          .catch(() => {
            loading = null;
          });
        return loading;
      },

      refresh: async () => {
        try {
          const pages = await window.electron.pages.list();
          const alive = new Set(pages.map((page) => page.id));
          for (const id of readingPositions.keys()) if (!alive.has(id)) readingPositions.delete(id);
          set((state) => ({
            pages,
            loaded: true,
            activePageId: state.activePageId && alive.has(state.activePageId) ? state.activePageId : null,
            collapsed: state.collapsed.filter((id) => alive.has(id)),
            dockSessions: Object.fromEntries(Object.entries(state.dockSessions).filter(([id]) => alive.has(id))),
          }));
        } catch {
          // The list shown stays; the next change reads it again.
        }
      },

      noteChanged: (pageId, at) => {
        set({ changed: { pageId, at } });
        void get().refresh();
      },

      open: (pageId) => set({ activePageId: pageId }),

      create: async (parentId = null) => {
        const result = await window.electron.pages.create({ parentId });
        if (!result.ok) return null;
        const { content: _content, ...info } = result.page;
        set((state) => ({
          pages: state.pages.some((page) => page.id === info.id) ? state.pages : [...state.pages, info],
          activePageId: info.id,
          // A page that gets a subpage shows it.
          collapsed: parentId ? state.collapsed.filter((id) => id !== parentId) : state.collapsed,
        }));
        return info;
      },

      setPinned: async (pageId, pinned) => {
        const result = await window.electron.pages.update(pageId, { pinned });
        if (result.ok) await get().refresh();
      },

      move: async (pageId, parentId) => {
        const result = await window.electron.pages.update(pageId, { parentId });
        if (!result.ok) return result.error;
        // The page it went under shows it.
        if (parentId) set((state) => ({ collapsed: state.collapsed.filter((id) => id !== parentId) }));
        await get().refresh();
        return null;
      },

      remove: async (pageId) => {
        const result = await window.electron.pages.remove(pageId);
        if (result.ok) await get().refresh();
        return result.ok;
      },

      toggleCollapsed: (pageId) =>
        set((state) => ({
          collapsed: state.collapsed.includes(pageId) ? state.collapsed.filter((id) => id !== pageId) : [...state.collapsed, pageId],
        })),
    }),
    {
      name: 'aegis-pages',
      storage: createJSONStorage(() => rendererStateStorage),
      version: 1,
      partialize: ({ activePageId, collapsed, sidebarOpen, allView, dockSessions, dockOpen, commentSend }) => ({ activePageId, collapsed, sidebarOpen, allView, dockSessions, dockOpen, commentSend }),
      merge: (persisted, current) => {
        const saved = persisted as { activePageId?: unknown; collapsed?: unknown; sidebarOpen?: unknown; allView?: unknown; dockSessions?: unknown; dockOpen?: unknown; commentSend?: unknown } | undefined;
        const docks = saved?.dockSessions && typeof saved.dockSessions === 'object' && !Array.isArray(saved.dockSessions) ? (saved.dockSessions as Record<string, unknown>) : {};
        return {
          ...current,
          activePageId: typeof saved?.activePageId === 'string' ? saved.activePageId : null,
          collapsed: Array.isArray(saved?.collapsed) ? saved.collapsed.filter((id): id is string => typeof id === 'string') : [],
          sidebarOpen: saved?.sidebarOpen === true,
          allView: saved?.allView === 'grid' ? 'grid' : 'list',
          dockSessions: Object.fromEntries(Object.entries(docks).filter((entry): entry is [string, string] => typeof entry[1] === 'string')),
          dockOpen: saved?.dockOpen !== false,
          commentSend: saved?.commentSend === true,
        };
      },
    },
  ),
);

// Trace rows name the page a tool call worked on.
setPageTitleSource((pageId) => usePageStore.getState().pages.find((page) => page.id === pageId)?.title);

/** Loads the pages once, wherever they are first shown. */
export function ensurePagesLoaded(): void {
  if (!usePageStore.getState().loaded) void usePageStore.getState().load();
}
