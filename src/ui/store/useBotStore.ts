import { create } from 'zustand';
import type { BotCreateDraft, BotDraft, BotInfo, BotNoteInfo, BotResult, BotRoutineDraft, BotRoutineInfo, BotTaskInfo } from '../../shared/bots';

type BotState = {
  bots: BotInfo[];
  /** Every task a bot does, newest first. */
  tasks: BotTaskInfo[];
  loaded: boolean;
  /** Per bot, once its card was opened. */
  routines: Record<string, BotRoutineInfo[]>;
  notes: Record<string, BotNoteInfo[]>;
  load: () => Promise<void>;
  /** Read again what is shown: the list, and the details of bots whose card was opened. */
  refresh: () => Promise<void>;
  loadDetails: (botId: string) => Promise<void>;
  make: (sessionId: string, draft: BotDraft) => Promise<BotResult<{ bot: BotInfo }>>;
  /** Make a bot from nothing, on the agent the draft names. */
  create: (draft: BotCreateDraft) => Promise<BotResult<{ bot: BotInfo; started: boolean }>>;
  update: (botId: string, draft: BotDraft) => Promise<BotResult<{ bot: BotInfo }>>;
  remove: (botId: string) => Promise<BotResult<{ sessionId: string }>>;
  saveRoutine: (botId: string, draft: BotRoutineDraft, routineId?: string) => Promise<BotResult<{ routine: BotRoutineInfo }>>;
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

export const useBotStore = create<BotState>((set, get) => ({
  bots: [],
  tasks: [],
  loaded: false,
  routines: {},
  notes: {},

  load: () => {
    // A window without the bridge (a test page) has no bots.
    loading ??= Promise.resolve()
      .then(() => Promise.all([window.electron.bots.list(), readTasks()]))
      .then(([bots, tasks]) => set({ bots, tasks, loaded: true }))
      .catch(() => {
        loading = null;
      });
    return loading;
  },

  refresh: async () => {
    try {
      const [bots, tasks] = await Promise.all([window.electron.bots.list(), readTasks()]);
      const alive = new Set(bots.map((bot) => bot.id));
      const keep = <T,>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).filter(([id]) => alive.has(id)));
      set((state) => ({ bots, tasks, loaded: true, routines: keep(state.routines), notes: keep(state.notes) }));
      await Promise.all(Object.keys(get().routines).map((id) => get().loadDetails(id)));
    } catch {
      // The list shown stays; the next change reads it again.
    }
  },

  loadDetails: async (botId) => {
    try {
      const [routines, notes] = await Promise.all([window.electron.bots.routines(botId), window.electron.bots.notes(botId)]);
      set((state) => ({ routines: { ...state.routines, [botId]: routines }, notes: { ...state.notes, [botId]: notes } }));
    } catch {
      // Shown as it was.
    }
  },

  make: async (sessionId, draft) => {
    const result = await window.electron.bots.make(sessionId, draft);
    if (result.ok) await get().refresh();
    return result;
  },

  create: async (draft) => {
    const result = await window.electron.bots.create(draft);
    // Its conversation may exist even when its agent did not start.
    await get().refresh();
    return result;
  },

  update: async (botId, draft) => {
    const result = await window.electron.bots.update(botId, draft);
    if (result.ok) await get().refresh();
    return result;
  },

  remove: async (botId) => {
    const result = await window.electron.bots.remove(botId);
    if (result.ok) await get().refresh();
    return result;
  },

  saveRoutine: async (botId, draft, routineId) => {
    const result = await window.electron.bots.saveRoutine(botId, draft, routineId);
    if (result.ok) await get().loadDetails(botId);
    return result;
  },
}));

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
