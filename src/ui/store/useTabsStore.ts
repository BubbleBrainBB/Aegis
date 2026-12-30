import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { rendererStateStorage } from '../utils/renderer-state-storage';
import {
  canMoveSessionHistory,
  pushSessionHistory,
  stepSessionHistory,
} from '../utils/session-history';
import { useAppStore } from './useAppStore';
import { usePageStore } from './usePageStore';
import { useDesignStore, type DesignSectionTarget } from './useDesignStore';

/**
 * Navigation history for the main window. The window no longer shows a tab
 * strip (sessions are switched from the sidebar and ⌘K), so there is one
 * live tab; the store keeps the tab shape for its back/forward stack.
 *
 * Originally browser-style tabs over the app's existing navigation. A tab does NOT own
 * its content — it is a bookmark of a navigation state (which workspace,
 * which session). Switching tabs replays that state into
 * the global stores; navigating inside the app writes the new state back
 * into the active tab (the mirror effect in App). This keeps every existing
 * navigation path working without rewiring its call sites.
 *
 * Each tab also carries its own back/forward history, like a browser tab:
 * every view the mirror effect records is pushed onto it, and Back/Forward
 * step through it and replay the landing view. Because the stack lives on
 * the tab, switching or closing tabs never leaks history across them.
 */
export type TabView =
  | { kind: 'chat'; sessionId: string | null }
  | { kind: 'tasks' }
  | { kind: 'pages'; pageId: string | null }
  | { kind: 'design'; section?: DesignSectionTarget | null }
  | { kind: 'automations' }
  | { kind: 'prs' }
  | { kind: 'skills' };

export interface AppTab {
  id: string;
  view: TabView;
  /** Views visited in this tab, oldest first; `view` is `history[historyIndex]`. */
  history: TabView[];
  historyIndex: number;
}

export function sameTabView(a: TabView, b: TabView): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'chat' && b.kind === 'chat') return a.sessionId === b.sessionId;
  if (a.kind === 'pages' && b.kind === 'pages') return a.pageId === b.pageId;
  if (a.kind === 'design' && b.kind === 'design')
    return a.section?.sessionId === b.section?.sessionId && a.section?.documentId === b.section?.documentId;
  return true;
}

/**
 * Whether a history entry can still be shown: a chat whose session was
 * deleted is skipped when stepping.
 */
export function isTabViewVisitable(view: TabView, sessions: Record<string, unknown>): boolean {
  if (view.kind === 'chat') return view.sessionId === null || Boolean(sessions[view.sessionId]);
  if (view.kind === 'design' && view.section) {
    // The library holds only the 200 most recent designs. Only a deletion
    // event can remove a document from history, not a missing library row.
    return Boolean(sessions[view.section.sessionId]);
  }
  return true;
}

/** Replay a tab's bookmarked navigation state into the global stores. */
function applyTabView(view: TabView): void {
  const app = useAppStore.getState();
  if (view.kind === 'chat') {
    app.setActiveWorkspace('chat');
    if (view.sessionId) {
      app.setActiveSession(view.sessionId);
      app.setShowNewSession(false);
    } else {
      app.setShowNewSession(true);
    }
    return;
  }
  if (view.kind === 'design') {
    // Legacy history only recorded the workspace. It lands on the list.
    useDesignStore.getState().setSection(view.section ?? null);
    if (app.activeWorkspace === 'design') return;
  }
  // A page that is gone since shows the Pages view with none open.
  if (view.kind === 'pages') usePageStore.getState().open(view.pageId);
  app.setActiveWorkspace(view.kind);
}

function makeTabId(): string {
  return `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function makeTab(view: TabView): AppTab {
  return { id: makeTabId(), view, history: [view], historyIndex: 0 };
}

function currentVisitable(): (view: TabView) => boolean {
  const sessions = useAppStore.getState().sessions;
  return (view) => isTabViewVisitable(view, sessions);
}

interface TabsStore {
  tabs: AppTab[];
  activeTabId: string | null;
  /**
   * Open a view as a tab. Foreground opens activate an existing tab with the
   * same view instead of duplicating; background opens are no-ops when a
   * duplicate exists.
   */
  openTab: (view: TabView, options?: { background?: boolean }) => void;
  activateTab: (tabId: string) => void;
  closeTab: (tabId: string) => void;
  /** Record the app's current navigation state on the active tab. */
  setActiveTabView: (view: TabView) => void;
  /** Step the active tab's history and replay the landing view. */
  goBack: () => void;
  goForward: () => void;
  forgetDesign: (documentId: string) => void;
}

export const useTabsStore = create<TabsStore>()(
  persist(
    (set, get) => {
      const navigateHistory = (direction: -1 | 1) => {
        const { tabs, activeTabId } = get();
        const active = activeTabId ? tabs.find((tab) => tab.id === activeTabId) : undefined;
        if (!active) return;
        const moved = stepSessionHistory(
          active.history,
          active.historyIndex,
          direction,
          currentVisitable()
        );
        if (!moved) return;
        set({
          tabs: tabs.map((tab) =>
            tab.id === active.id ? { ...tab, view: moved.entry, historyIndex: moved.index } : tab
          ),
        });
        // The mirror effect in App fires after this replay settles and sees
        // the landing view already recorded as `tab.view`, so it does not
        // push it again (which would drop the forward branch).
        applyTabView(moved.entry);
      };

      return {
        tabs: [],
        activeTabId: null,

        openTab: (view, options) => {
          const { tabs } = get();
          const existing = tabs.find((tab) => sameTabView(tab.view, view));
          if (options?.background) {
            if (!existing) {
              set({ tabs: [...tabs, makeTab(view)] });
            }
            return;
          }
          if (existing) {
            set({ activeTabId: existing.id });
          } else {
            const tab = makeTab(view);
            set({ tabs: [...tabs, tab], activeTabId: tab.id });
          }
          applyTabView(view);
        },

        activateTab: (tabId) => {
          const tab = get().tabs.find((entry) => entry.id === tabId);
          if (!tab || get().activeTabId === tabId) return;
          set({ activeTabId: tabId });
          applyTabView(tab.view);
        },

        closeTab: (tabId) => {
          const { tabs, activeTabId } = get();
          if (tabs.length <= 1) return;
          const index = tabs.findIndex((entry) => entry.id === tabId);
          if (index === -1) return;
          const next = tabs.filter((entry) => entry.id !== tabId);
          if (activeTabId === tabId) {
            const fallback = next[Math.min(index, next.length - 1)];
            set({ tabs: next, activeTabId: fallback.id });
            applyTabView(fallback.view);
          } else {
            set({ tabs: next });
          }
        },

        setActiveTabView: (view) => {
          const { tabs, activeTabId } = get();
          const active = activeTabId ? tabs.find((tab) => tab.id === activeTabId) : undefined;
          if (!active) {
            // First navigation of the app run — seed the initial tab from it.
            const tab = makeTab(view);
            set({ tabs: [...tabs, tab], activeTabId: tab.id });
            return;
          }
          if (sameTabView(active.view, view)) return;
          // "All designs" and clicking the active rail icon are a return to
          // the list. Reuse it so Forward can still recover the unsent draft.
          const previous = active.history[active.historyIndex - 1];
          if (
            active.view.kind === 'design' && view.kind === 'design' && !view.section &&
            previous?.kind === 'design' && !previous.section
          ) {
            navigateHistory(-1);
            return;
          }
          const history = pushSessionHistory(
            active.history,
            active.historyIndex,
            view,
            sameTabView
          );
          set({
            tabs: tabs.map((tab) =>
              tab.id === active.id
                ? { ...tab, view, history: history.stack, historyIndex: history.index }
                : tab
            ),
          });
        },

        forgetDesign: (id) => {
          const deleted = (view: TabView) => view.kind === 'design' && view.section?.documentId === id;
          if (!get().tabs.some((tab) => tab.history.some(deleted))) return;
          set(({ tabs }) => ({
            tabs: tabs.map((tab) => {
              const history: TabView[] = [];
              let historyIndex = 0;
              tab.history.forEach((entry, i) => {
                // An open deleted canvas lands at home. Other visits disappear.
                if (deleted(entry)) {
                  if (i !== tab.historyIndex) return;
                  entry = { kind: 'design', section: null };
                }
                if (!history.length || !sameTabView(history[history.length - 1], entry)) history.push(entry);
                if (i === tab.historyIndex) historyIndex = history.length - 1;
              });
              return { ...tab, history, historyIndex, view: history[historyIndex] };
            }),
          }));
        },
        goBack: () => navigateHistory(-1),
        goForward: () => navigateHistory(1),
      };
    },
    {
      name: 'cowork-tabs-storage',
      storage: createJSONStorage(() => rendererStateStorage),
      version: 4,
      migrate: (persistedState) => {
        const state = persistedState as Partial<TabsStore> | undefined;
        // v1 tabs had no history (seed it with the current view); v2 could
        // hold views of the removed Kanban board (drop them, and a tab that
        // held nothing else).
        const isLive = (view: { kind: string }) => view.kind !== 'board';
        const tabs: AppTab[] = [];
        for (const tab of state?.tabs ?? []) {
          const legacy = tab as Partial<AppTab> & { view: TabView };
          const history =
            Array.isArray(legacy.history) && legacy.history.length > 0 ? legacy.history : [legacy.view];
          const index = Math.min(Math.max(legacy.historyIndex ?? history.length - 1, 0), history.length - 1);
          const kept = history.filter(isLive);
          if (kept.length === 0) continue;
          const keptIndex = Math.max(history.slice(0, index + 1).filter(isLive).length - 1, 0);
          tabs.push({ ...legacy, id: legacy.id!, history: kept, historyIndex: keptIndex, view: kept[keptIndex] });
        }
        const activeTabId = tabs.some((tab) => tab.id === state?.activeTabId)
          ? state!.activeTabId!
          : tabs[0]?.id ?? null;
        // v3 could hold several tabs; with the strip gone only the active one
        // is reachable, so keep just that one.
        const kept = tabs.filter((tab) => tab.id === activeTabId);
        return { ...state, tabs: kept, activeTabId };
      },
    }
  )
);

/** Whether Back/Forward can move on the active tab, for the chrome buttons. */
export function canNavigateActiveTab(
  state: Pick<TabsStore, 'tabs' | 'activeTabId'>,
  direction: -1 | 1,
  isVisitable: (view: TabView) => boolean
): boolean {
  const active = state.activeTabId
    ? state.tabs.find((tab) => tab.id === state.activeTabId)
    : undefined;
  if (!active) return false;
  return canMoveSessionHistory(active.history, active.historyIndex, direction, isVisitable);
}
