// Bots in the app: the service wired to this Mac's sessions. What a bot does
// on a schedule is an automation it runs; the automation scheduler starts it.

import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { AgentProvider, SessionStartPayload } from '../../../shared/types';
import { MainBotMemory } from '../main-bot/memory';
import { BotService, type BotAutomation, type BotChatLine, type BotSession } from './service';
import { withBotDefaults } from './defaults';
import { BotStore, type BotDb, type LegacyBotRoutine } from './store';

/** What the main process lends bots: the same entry points the composer uses. */
export interface BotDeps {
  db: BotDb;
  /** The folder that holds every bot's own folder. */
  botsRoot(): string;
  session(sessionId: string): (BotSession & { hidden: boolean }) | null;
  /** Why a conversation cannot be made a bot; null when it can. */
  ineligible(sessionId: string): string | null;
  /** Why a bot cannot be made on an agent; null when it can. */
  agentRefusal(provider: string): string | null;
  /** What the composer would start a conversation on an agent with: its model, permission mode and effort. */
  /** What the composer would start `provider` with, on `model` when one is given. */
  agentDefaults(provider: AgentProvider, model?: string): Partial<SessionStartPayload>;
  /** Puts a conversation's agent on an empty thread; false while a turn of it runs. `automatic`: its context filled up. */
  freshThread(sessionId: string, automatic: boolean): boolean;
  /** What was said in a conversation, oldest first. */
  conversation(sessionId: string): BotChatLine[];
  start(payload: SessionStartPayload, onCreated: (sessionId: string) => void): Promise<string | null>;
  projects(): string[];
  /** The automations a bot runs. */
  automations(botId: string): BotAutomation[];
  /** A bot is gone: what it ran on a schedule goes with it. */
  removeAutomations(botId: string): void;
  /** A routine from before automations took routines over becomes an automation its bot runs. */
  adoptRoutine(routine: LegacyBotRoutine): void;
  removeSession(sessionId: string): void;
  /** Tell every window that what it shows about bots changed. */
  changed(): void;
}

let service: BotService | null = null;

/** The service, once the app has set it up. */
export function bots(): BotService | null {
  return service;
}

/** What a bot's agent reads besides the message, for a turn of its conversation; empty for any other. */
export function botTurnContext(sessionId: string): string {
  try {
    return service?.turnContext(sessionId) ?? '';
  } catch (failure) {
    console.error('[bots] could not read the context of a turn:', failure);
    return '';
  }
}

/** A turn ended on this Mac: a bot's conversation whose context is full starts afresh before its next one. */
export function noteBotTurnEnded(sessionId: string): void {
  if (!service) return;
  // After the rest of the turn's teardown, so the conversation reads as idle once it is.
  setTimeout(() => {
    service?.onTurnEnded(sessionId).catch((failure) => console.error('[bots] could not look at a context after a turn:', failure));
  }, 0);
}

/** An agent said how full its context is: a bot's own conversation starts afresh by itself once it fills up. */
export function noteBotContextUsage(sessionId: string, usedTokens: number, contextWindow: number): void {
  try {
    service?.noteContextUsage(sessionId, usedTokens, contextWindow);
  } catch (failure) {
    console.error('[bots] could not note how full a context is:', failure);
  }
}

/** A conversation was deleted: a bot that was it goes with it. */
export function noteBotSessionDeleted(sessionId: string): void {
  try {
    service?.onSessionDeleted(sessionId);
  } catch (failure) {
    console.error('[bots] could not let go of a deleted conversation:', failure);
  }
}

function projectName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

export function setupBots(needs: BotDeps): BotService {
  const store = new BotStore(needs.db);
  const created = new BotService(store, {
    now: () => Date.now(),
    newId: () => randomUUID(),
    session: (sessionId) => needs.session(sessionId),
    ineligible: (sessionId) => needs.ineligible(sessionId),
    agentRefusal: (provider) => needs.agentRefusal(provider),
    startConversation: async (input, onCreated) => {
      const provider = input.provider as AgentProvider;
      const id = await needs.start(
        {
          // What the composer would start this agent with, under what the person picked for the bot.
          ...withBotDefaults(needs.agentDefaults(provider), provider, input.defaults, (model) => needs.agentDefaults(provider, model)),
          provider,
          title: input.title,
          prompt: input.shown,
          effectivePrompt: input.prompt,
          // Aegis wrote this first message, not the person.
          workflowPrompt: 'event',
          cwd: input.cwd,
          projectCwd: null,
          // Its own folder: no project, whatever repository the folder may lie inside.
          chat: true,
          envMode: 'local',
          skipTitleGeneration: true,
        },
        onCreated,
      );
      return id !== null;
    },
    freshThread: (sessionId, automatic) => needs.freshThread(sessionId, automatic),
    conversation: (sessionId) => needs.conversation(sessionId),
    botsRoot: () => needs.botsRoot(),
    exists: (path) => existsSync(path),
    makeFolder: (path) => void mkdirSync(path, { recursive: true }),
    notes: (folder) => {
      const memory = new MainBotMemory(folder);
      return {
        index: () => memory.index(),
        read: (name) => {
          const read = memory.read(name);
          return 'error' in read ? read : { content: read.content };
        },
      };
    },
    projects: () => needs.projects().map((path) => ({ name: projectName(path), path })),
    automations: (botId) => needs.automations(botId),
    removeAutomations: (botId) => needs.removeAutomations(botId),
    adoptRoutine: (routine) => needs.adoptRoutine(routine),
    removeSession: (sessionId) => needs.removeSession(sessionId),
    changed: () => needs.changed(),
  });
  // For a probe: a limit low enough that one turn fills the context.
  const limit = Number(process.env.AEGIS_BOT_CONTEXT_LIMIT);
  if (Number.isFinite(limit) && limit > 0) created.contextLimitOverride = limit;
  service = created;
  void created.recover().catch((failure) => console.error('[bots] could not take over the routines of before:', failure));
  return created;
}

/** The folder a bot's notes are in, for a window that opens it. */
export function botNotesFolder(folder: string): string {
  return join(folder, 'notes');
}
