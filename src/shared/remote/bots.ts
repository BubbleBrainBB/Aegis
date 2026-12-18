// Bots on the phone: which of the Mac's bots a phone lists, and which bot looks
// after each task, read the way the desktop sidebar reads it
// (src/ui/components/sidebar/SidebarBots.tsx, SidebarActiveTasks.tsx).
import type { BotInfo, BotTaskInfo } from "../bots";
import { rootSessionOf } from "../follow-up";
import type { RemoteBot, RemoteSession, RemoteState } from "./protocol";

/** What the Mac knows of its bots. */
export interface RemoteBotSources {
  bots: readonly Pick<BotInfo, "id" | "sessionId" | "name" | "role" | "avatarShape" | "avatarColor">[];
  /** The tasks bots were given. */
  tasks: readonly Pick<BotTaskInfo, "botId" | "sessionId">[];
  /** Each nested session's direct parent (sessions started by another and not detached since). */
  parents: ReadonlyMap<string, string>;
  /** The Aegis conversation, if it was ever made. */
  mainBotSessionId: string | null;
}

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
): Pick<RemoteState, "sessions" | "bots" | "mainBotSessionId"> {
  const listed = new Set(sessions.map((session) => session.id));
  const bots: RemoteBot[] = sources.bots
    .filter((bot) => listed.has(bot.sessionId))
    .map(({ id, sessionId, name, role, avatarShape, avatarColor }) => ({ id, sessionId, name, role, avatarShape, avatarColor }));
  const mainBotSessionId =
    sources.mainBotSessionId && listed.has(sources.mainBotSessionId) ? sources.mainBotSessionId : undefined;
  const botIds = new Set(bots.map((bot) => bot.id));
  const botOfSession = new Map(bots.map((bot) => [bot.sessionId, bot.id]));
  const given = new Map<string, string>();
  for (const task of sources.tasks) if (botIds.has(task.botId)) given.set(task.sessionId, task.botId);
  const ownerOf = (id: string) => {
    if (botOfSession.has(id) || id === mainBotSessionId) return undefined;
    return given.get(id) ?? botOfSession.get(rootSessionOf(sources.parents, id) ?? "");
  };
  return {
    sessions: sessions.map((session) => {
      const botId = ownerOf(session.id);
      return botId ? { ...session, botId } : session;
    }),
    bots,
    ...(mainBotSessionId ? { mainBotSessionId } : {}),
  };
}
