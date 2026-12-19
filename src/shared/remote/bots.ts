// Bots on the phone: which of the Mac's bots a phone lists, and which bot looks
// after each task, read the way the desktop sidebar reads it
// (src/ui/components/sidebar/SidebarBots.tsx, SidebarActiveTasks.tsx).
import type { BotInfo, BotTaskInfo } from "../bots";
import { rootSessionOf } from "../follow-up";
import type { MainBotWaitView } from "../main-bot";
import type { RemoteBot, RemoteSession, RemoteState, RemoteWait } from "./protocol";

/** What the Mac knows of its bots. */
export interface RemoteBotSources {
  bots: readonly Pick<BotInfo, "id" | "sessionId" | "name" | "role" | "avatarShape" | "avatarColor">[];
  /** The tasks bots were given. */
  tasks: readonly (Pick<BotTaskInfo, "botId" | "sessionId"> & Partial<Pick<BotTaskInfo, "givenBy" | "automationName">>)[];
  /** Each nested session's direct parent (sessions started by another and not detached since). */
  parents: ReadonlyMap<string, string>;
  /** The Aegis conversation, if it was ever made. */
  mainBotSessionId: string | null;
  /** What the Aegis conversation waits for, and waits that ended. */
  waits?: readonly MainBotWaitView[];
  /** Tasks whose workflow waits to be started, which the Aegis conversation shows as cards. */
  workflowCards?: readonly string[];
}

/** How many ended waits a phone is sent besides the ones still waiting: the lines of late turns. */
const ENDED_WAITS_SENT = 40;

/**
 * The listed sessions with the bot each belongs to, and the bots themselves.
 * Only a bot whose conversation is listed counts: without it a phone has no
 * row to hang its tasks under, so they stay tasks of nobody. A task belongs to
 * the bot it was given to, or else to the bot whose conversation it was
 * started from, however deep. A bot's own conversation and the Aegis
 * conversation belong to no bot.
 */
export function remoteBotState(
  sessions: RemoteSession[],
  sources: RemoteBotSources,
): Pick<RemoteState, "sessions" | "bots" | "mainBotSessionId" | "waits" | "workflowCards"> {
  const listed = new Set(sessions.map((session) => session.id));
  const bots: RemoteBot[] = sources.bots
    .filter((bot) => listed.has(bot.sessionId))
    .map(({ id, sessionId, name, role, avatarShape, avatarColor }) => ({ id, sessionId, name, role, avatarShape, avatarColor }));
  const mainBotSessionId =
    sources.mainBotSessionId && listed.has(sources.mainBotSessionId) ? sources.mainBotSessionId : undefined;
  const botIds = new Set(bots.map((bot) => bot.id));
  const botOfSession = new Map(bots.map((bot) => [bot.sessionId, bot.id]));
  const given = new Map<string, string>();
  // Who gave a bot the task, as the line above its first message says: Aegis, or an automation by its name.
  const givers = new Map<string, string>();
  for (const task of sources.tasks) {
    if (!botIds.has(task.botId)) continue;
    given.set(task.sessionId, task.botId);
    if (task.givenBy === "aegis") givers.set(task.sessionId, "Aegis");
    else if (task.givenBy === "automation") givers.set(task.sessionId, task.automationName || "An automation");
  }
  const waits: RemoteWait[] = [];
  if (mainBotSessionId && sources.waits) {
    const going = sources.waits.filter((wait) => wait.status === "waiting");
    const ended = sources.waits.filter((wait) => wait.status !== "waiting").sort((a, b) => (b.ended?.at ?? b.createdAt) - (a.ended?.at ?? a.createdAt));
    for (const wait of [...going, ...ended.slice(0, ENDED_WAITS_SENT)]) {
      const { id, label, kind, target, status, stands, by, problem, ended: end, facts, readAt } = wait;
      waits.push({ id, label, kind, target, status, stands, by, problem, ended: end, facts, readAt });
    }
  }
  const workflowCards = mainBotSessionId ? (sources.workflowCards ?? []).filter((id) => listed.has(id)) : [];
  const ownerOf = (id: string) => {
    if (botOfSession.has(id) || id === mainBotSessionId) return undefined;
    return given.get(id) ?? botOfSession.get(rootSessionOf(sources.parents, id) ?? "");
  };
  return {
    sessions: sessions.map((session) => {
      const botId = ownerOf(session.id);
      const giver = botId && given.get(session.id) === botId ? givers.get(session.id) : undefined;
      return botId ? { ...session, botId, ...(giver ? { giver } : {}) } : session;
    }),
    bots,
    ...(mainBotSessionId ? { mainBotSessionId } : {}),
    ...(waits.length ? { waits } : {}),
    ...(workflowCards.length ? { workflowCards } : {}),
  };
}
