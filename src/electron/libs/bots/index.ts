// Bots in the app: the service wired to this Mac's sessions, and the clock
// that starts their routines.

import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BOT_ROUTINE_NOTHING } from '../../../shared/bots';
import { humanDrivenProviderLabel, isHumanDrivenOnlyProvider } from '../../../shared/human-driven-providers';
import type { AgentProvider, SessionContinuePayload, SessionStartPayload } from '../../../shared/types';
import { MainBotMemory } from '../main-bot/memory';
import { declarationFor } from '../workflow/member-configs';
import { cancelTurnExpectation, expectTurn, setWorkflowSessionPolicy, type TurnOutcome } from '../workflow/session-hooks';
import { BotService, type BotChatLine, type BotRunStart, type BotRunTurn, type BotSession } from './service';
import { BotStore, type BotDb } from './store';

/** What the main process lends bots: the same entry points the composer uses. */
export interface BotDeps {
  db: BotDb;
  /** The folder that holds every bot's own folder. */
  botsRoot(): string;
  session(sessionId: string): (BotSession & { hidden: boolean }) | null;
  /** Why a conversation cannot be made a bot; null when it can. */
  ineligible(sessionId: string): string | null;
  /** The agent, model and effort of a conversation, for a run of its routine. */
  inheritedOptions(sessionId: string): Partial<SessionStartPayload>;
  /** Why a bot cannot be made on an agent; null when it can. */
  agentRefusal(provider: string): string | null;
  /** What the composer would start a conversation on an agent with: its model, permission mode and effort. */
  agentDefaults(provider: AgentProvider): Partial<SessionStartPayload>;
  /** Puts a conversation's agent on an empty thread; false while a turn of it runs. `automatic`: its context filled up. */
  freshThread(sessionId: string, automatic: boolean): boolean;
  /** What was said in a conversation, oldest first. */
  conversation(sessionId: string): BotChatLine[];
  start(payload: SessionStartPayload, onCreated: (sessionId: string) => void): Promise<string | null>;
  continue(payload: SessionContinuePayload): Promise<boolean>;
  projects(): string[];
  removeSession(sessionId: string): void;
  /** Tell every window that what it shows about bots changed. */
  changed(): void;
}

/** How often the clock is looked at. A routine is due at a minute, so half of one is close enough. */
const TICK_MS = 30_000;

/** What a run is told when it went quiet after a call of its was refused. */
const AFTER_REFUSAL =
  `That call was refused because this run can only read; do not try it or anything like it again. Reply now with what you found so far and what you could not check, in a few plain sentences. If there is nothing the person needs to know or do, reply with exactly: ${BOT_ROUTINE_NOTHING}`;

let service: BotService | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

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

/** A turn ended on this Mac: a bot's conversation can now take what its routines found. */
export function noteBotTurnEnded(sessionId: string): void {
  if (!service) return;
  // After the rest of the turn's teardown, so the conversation reads as idle once it is.
  setTimeout(() => {
    service?.onTurnEnded(sessionId).catch((failure) => console.error('[bots] could not deliver what a routine found:', failure));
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

/** The clock was not looked at while the Mac slept: look now. */
export function noteBotResume(): void {
  void service?.tick().catch((failure) => console.error('[bots] could not start a routine:', failure));
}

function projectName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

async function startRun(needs: BotDeps, input: BotRunStart, onCreated: (sessionId: string) => void): Promise<BotRunTurn | { failed: string }> {
  const bot = needs.session(input.botSessionId);
  if (!bot) return { failed: "This bot's conversation no longer exists." };
  const declaration = declarationFor(bot.provider);
  // An agent Aegis cannot hold to reading gets no run: a routine never does more than its word.
  if (!declaration?.readOnly) return { failed: `${declaration?.label ?? bot.provider} cannot be held to reading, so its routines do not run.` };
  let created: string | null = null;
  let turn: Promise<TurnOutcome> | null = null;
  const id = await needs.start(
    {
      ...needs.inheritedOptions(input.botSessionId),
      ...declaration.readOnlyPayload,
      provider: bot.provider as AgentProvider,
      title: input.title,
      prompt: input.shown,
      effectivePrompt: input.prompt,
      workflowPrompt: 'task',
      cwd: input.cwd,
      projectCwd: null,
      envMode: 'local',
      // Opened from the line it leaves in the bot's conversation, not from the sidebar.
      hiddenFromThreads: true,
      skipTitleGeneration: true,
      background: true,
    },
    (sessionId) => {
      created = sessionId;
      // The policy and the turn's observer must be in place before the agent starts.
      setWorkflowSessionPolicy(sessionId, { runId: `routine:${sessionId}`, role: 'reviewer', readOnly: true, readCommands: true });
      turn = expectTurn(sessionId);
      onCreated(sessionId);
    },
  );
  if (!id || !turn) {
    if (created) cancelTurnExpectation(created);
    return { failed: `${declaration.label} could not start.` };
  }
  const outcome = await (turn as Promise<TurnOutcome>);
  // Some agents end their turn without a word when a call is refused (Antigravity
  // does). What the run had found by then would be lost: it is asked once to say it.
  if (outcome.status === 'completed' && !outcome.text.trim() && outcome.deniedTools.length) {
    const again = expectTurn(id);
    const sent = await needs
      .continue({ sessionId: id, prompt: 'Report what you found', effectivePrompt: AFTER_REFUSAL, workflowPrompt: 'event' })
      .catch(() => false);
    if (sent) {
      const second = await again;
      return { status: second.status, text: second.text, error: second.error, deniedTools: [...outcome.deniedTools, ...second.deniedTools] };
    }
    cancelTurnExpectation(id);
  }
  return { status: outcome.status, text: outcome.text, error: outcome.error, deniedTools: outcome.deniedTools };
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
          ...needs.agentDefaults(provider),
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
    routineRefusal: (provider) => {
      if (isHumanDrivenOnlyProvider(provider)) {
        return `${humanDrivenProviderLabel(provider)} only takes messages you type in Aegis on this computer, so a bot on it has no routines.`;
      }
      const declaration = declarationFor(provider);
      return declaration?.readOnly ? null : `${declaration?.label ?? provider} cannot be held to reading, so a bot on it has no routines.`;
    },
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
    startRun: (input, onCreated) => startRun(needs, input, onCreated),
    tell: (sessionId, label, text) => needs.continue({ sessionId, prompt: label, effectivePrompt: text, workflowPrompt: 'follow-up' }),
    removeSession: (sessionId) => needs.removeSession(sessionId),
    changed: () => needs.changed(),
  });
  // For a probe: a limit low enough that one turn fills the context.
  const limit = Number(process.env.AEGIS_BOT_CONTEXT_LIMIT);
  if (Number.isFinite(limit) && limit > 0) created.contextLimitOverride = limit;
  service = created;
  if (timer) clearInterval(timer);
  timer = setInterval(() => {
    void created.tick().catch((failure) => console.error('[bots] could not start a routine:', failure));
  }, TICK_MS);
  timer.unref?.();
  void created
    .recover()
    .then(() => created.tick())
    .catch((failure) => console.error('[bots] could not pick up where it left off:', failure));
  return created;
}

/** The folder a bot's notes are in, for a window that opens it. */
export function botNotesFolder(folder: string): string {
  return join(folder, 'notes');
}
