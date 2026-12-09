import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { BotCreateDraft, BotDefaults, BotDraft, BotInfo, BotNoteInfo, BotResult, BotTaskInfo } from '../../shared/bots';
import { rendererStateStorage } from '../utils/renderer-state-storage';

/** Unique, non-empty bot ids whose task lists are folded in the sidebar. */
export function sanitizeCollapsedBotIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string' || !entry || seen.has(entry)) continue;
    seen.add(entry);
    result.push(entry);
  }
  return result;
}

type BotState = {
  bots: BotInfo[];
  /** Every task a bot does, newest first. */
  tasks: BotTaskInfo[];
  loaded: boolean;
  /** Per bot, once its card was opened. */
  notes: Record<string, BotNoteInfo[]>;
  /** Bots whose active task list is collapsed in the sidebar. */
  collapsedBotIds: string[];
  /** Whether the Bots section in the sidebar is collapsed. */
  sidebarSectionCollapsed: boolean;
  /** Bots whose sidebar list shows every task, not only the newest few. Not saved: a restart shows the newest again. */
  allTasksShownBotIds: string[];
  load: () => Promise<void>;
  /** Read again what is shown: the list, and the details of bots whose card was opened. */
  refresh: () => Promise<void>;
  loadDetails: (botId: string) => Promise<void>;
  make: (sessionId: string, draft: BotDraft) => Promise<BotResult<{ bot: BotInfo }>>;
  /** Make a bot from nothing, on the agent the draft names. */
  create: (draft: BotCreateDraft) => Promise<BotResult<{ bot: BotInfo; started: boolean }>>;
  update: (botId: string, draft: BotDraft) => Promise<BotResult<{ bot: BotInfo }>>;
  /** What a bot's new tasks run on. */
  setDefaults: (botId: string, defaults: BotDefaults) => Promise<BotResult<{ bot: BotInfo }>>;
  remove: (botId: string) => Promise<BotResult<{ sessionId: string }>>;
  toggleBotCollapsed: (botId: string) => void;
  setBotCollapsed: (botId: string, collapsed: boolean) => void;
  toggleBotAllTasksShown: (botId: string) => void;
  toggleSidebarSectionCollapsed: () => void;
  setSidebarSectionCollapsed: (collapsed: boolean) => void;
};

let loading: Promise<void> | null = null;

/** The tasks bots do; none when they cannot be read (a window without that bridge). */
async function readTasks(): Promise<BotTaskInfo[]> {
  try {
    const tasks = await window.electron.bots.tasks();
    return Array.isArray(tasks) ? tasks : [];
  } catch {
    return [];
  }
}

export const useBotStore = create<BotState>()(
  persist(
    (set, get) => ({
      bots: [],
      tasks: [],
      loaded: false,
      notes: {},
      collapsedBotIds: [],
      sidebarSectionCollapsed: false,
      allTasksShownBotIds: [],

      load: () => {
        // A window without the bridge (a test page) has no bots.
        if (!loading) {
          loading = Promise.resolve()
            .then(() => Promise.all([window.electron.bots.list(), readTasks()]))
            .then(([bots, tasks]) => {
              set({ bots, tasks, loaded: true });
            })
            .catch(() => {
              loading = null;
            });
        }
        return loading;
      },

      refresh: async () => {
        try {
          const [bots, tasks] = await Promise.all([window.electron.bots.list(), readTasks()]);
          const alive = new Set(bots.map((bot) => bot.id));
          const keep = <T,>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).filter(([id]) => alive.has(id)));
          set((state) => ({
            bots,
            tasks,
            loaded: true,
            notes: keep(state.notes),
            collapsedBotIds: state.collapsedBotIds.filter((id) => alive.has(id)),
            allTasksShownBotIds: state.allTasksShownBotIds.filter((id) => alive.has(id)),
          }));
          await Promise.all(Object.keys(get().notes).map((id) => get().loadDetails(id)));
        } catch {
          // The list shown stays; the next change reads it again.
        }
      },

      loadDetails: async (botId) => {
        try {
          const notes = await window.electron.bots.notes(botId);
          set((state) => ({ notes: { ...state.notes, [botId]: notes } }));
        } catch {
          // Shown as it was.
        }
      },

      make: async (sessionId, draft) => {
        const result = await window.electron.bots.make(sessionId, draft);
        if (result.ok) {
          set({ sidebarSectionCollapsed: false });
          await get().refresh();
        }
        return result;
      },

      create: async (draft) => {
        const result = await window.electron.bots.create(draft);
        if (result.ok) set({ sidebarSectionCollapsed: false });
        // Its conversation may exist even when its agent did not start.
        await get().refresh();
        return result;
      },

      update: async (botId, draft) => {
        const result = await window.electron.bots.update(botId, draft);
        if (result.ok) await get().refresh();
        return result;
      },

      setDefaults: async (botId, defaults) => {
        const result = await window.electron.bots.setDefaults(botId, defaults);
        if (result.ok) set((state) => ({ bots: state.bots.map((bot) => (bot.id === botId ? result.bot : bot)) }));
        return result;
      },

      remove: async (botId) => {
        const result = await window.electron.bots.remove(botId);
        if (result.ok) await get().refresh();
        return result;
      },

      toggleBotCollapsed: (botId) =>
        set((state) => ({
          collapsedBotIds: state.collapsedBotIds.includes(botId)
            ? state.collapsedBotIds.filter((id) => id !== botId)
            : [...state.collapsedBotIds, botId],
        })),

      setBotCollapsed: (botId, collapsed) =>
        set((state) => {
          const currentlyCollapsed = state.collapsedBotIds.includes(botId);
          if (currentlyCollapsed === collapsed) return state;
          return {
            collapsedBotIds: collapsed
              ? [...state.collapsedBotIds, botId]
              : state.collapsedBotIds.filter((id) => id !== botId),
          };
        }),

      toggleBotAllTasksShown: (botId) =>
        set((state) => ({
          allTasksShownBotIds: state.allTasksShownBotIds.includes(botId)
            ? state.allTasksShownBotIds.filter((id) => id !== botId)
            : [...state.allTasksShownBotIds, botId],
        })),

      toggleSidebarSectionCollapsed: () =>
        set((state) => ({ sidebarSectionCollapsed: !state.sidebarSectionCollapsed })),

      setSidebarSectionCollapsed: (collapsed) =>
        set((state) => (state.sidebarSectionCollapsed === collapsed ? state : { sidebarSectionCollapsed: collapsed })),
    }),
    {
      name: 'aegis-bots',
      storage: createJSONStorage(() => rendererStateStorage),
      version: 1,
      partialize: ({ collapsedBotIds, sidebarSectionCollapsed }) => ({ collapsedBotIds, sidebarSectionCollapsed }),
      merge: (persisted, current) => {
        const saved = persisted as { collapsedBotIds?: unknown; sidebarSectionCollapsed?: unknown } | undefined;
        return {
          ...current,
          collapsedBotIds: sanitizeCollapsedBotIds(saved?.collapsedBotIds),
          sidebarSectionCollapsed: typeof saved?.sidebarSectionCollapsed === 'boolean' ? saved.sidebarSectionCollapsed : false,
        };
      },
    },
  ),
);

/** The bot a conversation is; null for any other conversation. */
export function useBotOfSession(sessionId: string | null | undefined): BotInfo | null {
  return useBotStore((state) => (sessionId ? (state.bots.find((bot) => bot.sessionId === sessionId) ?? null) : null));
}

/** The bot that does a task; null for any other session. */
export function useBotOfTask(sessionId: string | null | undefined): BotInfo | null {
  return useBotStore((state) => {
    const task = sessionId ? state.tasks.find((entry) => entry.sessionId === sessionId) : null;
    return task ? (state.bots.find((bot) => bot.id === task.botId) ?? null) : null;
  });
}

/** Loads the bots once, wherever they are first shown. */
export function ensureBotsLoaded(): void {
  if (!useBotStore.getState().loaded) void useBotStore.getState().load();
}
