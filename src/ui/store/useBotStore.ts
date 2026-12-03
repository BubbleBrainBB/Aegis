import { create } from 'zustand';
import type { BotDraft, BotInfo, BotNoteInfo, BotResult, BotRoutineDraft, BotRoutineInfo } from '../../shared/bots';

type BotState = {
  bots: BotInfo[];
  loaded: boolean;
  /** Per bot, once its card was opened. */
  routines: Record<string, BotRoutineInfo[]>;
  notes: Record<string, BotNoteInfo[]>;
  load: () => Promise<void>;
  /** Read again what is shown: the list, and the details of bots whose card was opened. */
  refresh: () => Promise<void>;
  loadDetails: (botId: string) => Promise<void>;
  make: (sessionId: string, draft: BotDraft) => Promise<BotResult<{ bot: BotInfo }>>;
  update: (botId: string, draft: BotDraft) => Promise<BotResult<{ bot: BotInfo }>>;
  remove: (botId: string) => Promise<BotResult<{ sessionId: string }>>;
  saveRoutine: (botId: string, draft: BotRoutineDraft, routineId?: string) => Promise<BotResult<{ routine: BotRoutineInfo }>>;
};

let loading: Promise<void> | null = null;

export const useBotStore = create<BotState>((set, get) => ({
  bots: [],
  loaded: false,
  routines: {},
  notes: {},

  load: () => {
    // A window without the bridge (a test page) has no bots.
    loading ??= Promise.resolve()
      .then(() => window.electron.bots.list())
      .then((bots) => set({ bots, loaded: true }))
      .catch(() => {
        loading = null;
      });
    return loading;
  },

  refresh: async () => {
    try {
      const bots = await window.electron.bots.list();
      const alive = new Set(bots.map((bot) => bot.id));
      const keep = <T,>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).filter(([id]) => alive.has(id)));
      set((state) => ({ bots, loaded: true, routines: keep(state.routines), notes: keep(state.notes) }));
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

/** Loads the bots once, wherever they are first shown. */
export function ensureBotsLoaded(): void {
  if (!useBotStore.getState().loaded) void useBotStore.getState().load();
}
