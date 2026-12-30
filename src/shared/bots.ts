// Bots: a role the person keeps (a developer, a release manager), with a name,
// a face, standing instructions and notes of its own. A bot is made
// from nothing, on the agent the person picks for it, or an existing
// conversation is made one and stays on the agent it already runs on; either
// way nothing about that agent's own configuration changes, and the agent is
// the bot's for good (its model can change). When its work is in a project it
// opens a work session there (start_session). What it does on a schedule is an
// automation it runs (the Automations page), each run a task of its own.

// Unlike window layout, the bot's chosen model follows it across windows.
export const BOT_COMPOSER_MODEL_PREFIX = 'cowork.botComposerModel.';

// Keep the name-based defaults stable as the picker grows. Black is also opt-in.
const DEFAULT_SHAPES = ['circle', 'squircle', 'blob', 'egg'] as const;
const DEFAULT_COLORS = ['orange', 'amber', 'green', 'blue', 'purple'] as const;

export const BOT_AVATAR_SHAPES = [...DEFAULT_SHAPES, 'diamond', 'ghost', 'petal', 'cat'] as const;
export type BotAvatarShape = (typeof BOT_AVATAR_SHAPES)[number];

export const BOT_AVATAR_COLORS = [...DEFAULT_COLORS, 'black', 'berry', 'indigo', 'teal', 'clay', 'lake', 'moss'] as const;
export type BotAvatarColor = (typeof BOT_AVATAR_COLORS)[number];

export const BOT_AVATAR_COLOR_VALUES: Record<BotAvatarColor, string> = {
  orange: 'oklch(0.66 0.17 35)',
  amber: 'oklch(0.68 0.15 85)',
  green: 'oklch(0.64 0.15 150)',
  blue: 'oklch(0.62 0.16 255)',
  purple: 'oklch(0.62 0.17 305)',
  black: '#0d0d0d',
  berry: 'var(--bot-berry)',
  indigo: 'var(--bot-indigo)',
  teal: 'var(--bot-teal)',
  clay: 'var(--bot-clay)',
  lake: 'var(--bot-lake)',
  moss: 'var(--bot-moss)',
};

export const BOT_LIMITS = {
  name: 40,
  /** A word or two, shown beside the name. */
  role: 24,
  /** What it is for: its standing instructions. */
  instructions: 2_000,
  /** Bots one profile holds. */
  bots: 24,
  /** Earlier tasks a bot is shown when it starts a new one. */
  tasksShown: 15,
  /** Characters of what another bot is for, as a bot is told of it. */
  otherBotPurpose: 160,
  /**
   * How full a bot's own conversation may get before Aegis puts its agent on
   * an empty thread by itself, between turns: this share of the model's
   * window, never more than this many tokens. A limit lower than the floor
   * leaves an empty thread no room, so such a window is left to the agent.
   */
  contextShare: 0.6,
  contextTokens: 100_000,
  contextFloor: 16_000,
  /** The share of the limit the context has to have grown by since it last started empty, or starting over frees nothing. */
  contextGrown: 0.25,
  /** Turns a bot answers after a fresh context before another may start. */
  turnsBetweenFresh: 5,
  /** What an agent on an empty thread is told of the conversation: its last turns, and the characters of the whole, of what was asked and of a reply. */
  recapTurns: 8,
  recap: 8_000,
  recapAsked: 600,
  recapReply: 1_500,
  /** Characters of why the main bot made a bot. */
  brief: 300,
};

export interface BotInfo {
  id: string;
  /** The conversation that is the bot. */
  sessionId: string;
  name: string;
  /** Its role in a word or two ("Developer"); empty when it was given none. */
  role: string;
  /** What it is for, in the person's words: its standing instructions. */
  instructions: string;
  avatarShape: BotAvatarShape;
  avatarColor: BotAvatarColor;
  /** Its own folder, outside every project. */
  folder: string;
  /**
   * The model its tasks run on: null when none was set (its tasks take its
   * conversation's model, as before defaults existed), '' for the agent's own
   * default.
   */
  defaultModel: string | null;
  /** The reasoning level its tasks run at, in its agent's own words; null when none was set (the composer's level for that model, or the agent's own). */
  defaultEffort: string | null;
  createdAt: number;
  updatedAt: number;
}

/** What a bot's tasks run on unless a task names another model. */
export interface BotDefaults {
  model: string | null;
  effort: string | null;
}

/**
 * The start-payload field a reasoning level goes in, per agent; null for an
 * agent that takes none. The names are the session start payload's.
 */
export function botEffortField(provider: string): string | null {
  switch (provider) {
    case 'claude': return 'claudeReasoningEffort';
    case 'codex': return 'codexReasoningEffort';
    case 'grok': return 'grokReasoningEffort';
    case 'deepseek': return 'deepseekReasoningEffort';
    case 'bubble': return 'bubbleThinkingLevel';
    case 'devin': return 'devinThoughtLevel';
    case 'mimo': return 'mimoReasoningEffort';
    case 'minimax': return 'minimaxThinkingEffort';
    case 'antigravity': return 'antigravityThoughtLevel';
    case 'kimi': return 'kimiThinking';
    default: return null;
  }
}

/** Defaults as they are kept: a model of one line (or '' for the agent's own), a level of one word. */
export function botDefaultsOf(model: unknown, effort: unknown): BotDefaults {
  const cleanModel = typeof model === 'string' ? model.replace(/\s+/g, ' ').trim().slice(0, 200) : null;
  const cleanEffort = typeof effort === 'string' && /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(effort.trim()) ? effort.trim() : null;
  return { model: cleanModel, effort: cleanEffort };
}

/** Who gave a bot a task: the main bot, the person themselves, another bot that asked it, or an automation it runs on a schedule. */
export type BotTaskGiver = 'aegis' | 'person' | 'bot' | 'automation';

/**
 * A task a bot does: an ordinary task (a session of the bot's agent, in the
 * project the work is in) that carries who the bot is. It is the unit work
 * is handed out in; the bot's own conversation is for talking to it.
 */
export interface BotTaskInfo {
  /** The task's session. */
  sessionId: string;
  botId: string;
  givenBy: BotTaskGiver;
  /** The bot that asked, when another bot did. */
  askedByBotId?: string | null;
  /** The automation's name as it was when it started this task, when one did. */
  automationName?: string | null;
  createdAt: number;
}

export interface PersonBotTaskDraft {
  botId: string;
  project: string | null;
  prompt: string;
}

export interface BotDraft {
  name: string;
  role?: string;
  instructions?: string;
  avatarShape?: BotAvatarShape;
  avatarColor?: BotAvatarColor;
}

/** A bot made from nothing: what a draft says, and the agent it is to run on. */
export interface BotCreateDraft extends BotDraft {
  /** The agent's id (`claude`, `codex`, …). It cannot be changed afterwards. */
  provider: string;
  /** The model and reasoning level its conversation starts on and its tasks run on; left out, the composer's choice for that agent. */
  defaultModel?: string | null;
  defaultEffort?: string | null;
  /** Made by the main bot for the person, and why, in a sentence. Left out when the person made it. */
  madeByMainBot?: { brief: string };
}

/**
 * The label the first message of a bot made from nothing carries: Aegis
 * wrote it, and the chat draws nothing for it. The bot's greeting opens its
 * conversation.
 */
export const BOT_CREATED_LABEL = 'Bot created';

/** How many tokens a bot's conversation may hold before its agent starts on an empty thread by itself; 0 when its window is too small to say. */
export function botContextLimit(window: number): number {
  const limit = Math.min(BOT_LIMITS.contextTokens, window > 0 ? Math.floor(window * BOT_LIMITS.contextShare) : BOT_LIMITS.contextTokens);
  return limit >= BOT_LIMITS.contextFloor ? limit : 0;
}

/** A role as it is kept: one line, a word or two. */
export function botRoleOf(role: unknown): string {
  return typeof role === 'string' ? role.replace(/\s+/g, ' ').trim().slice(0, BOT_LIMITS.role) : '';
}

/** Standing instructions as they are kept: the person's lines, without the space around them. */
export function botInstructionsOf(instructions: unknown): string {
  if (typeof instructions !== 'string') return '';
  return instructions.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, BOT_LIMITS.instructions);
}

export interface BotNoteInfo {
  name: string;
  description: string;
  updatedAt: number;
}

export type BotResult<T> = ({ ok: true } & T) | { ok: false; error: string };

export function isBotAvatarShape(value: unknown): value is BotAvatarShape {
  return (BOT_AVATAR_SHAPES as readonly unknown[]).includes(value);
}

export function isBotAvatarColor(value: unknown): value is BotAvatarColor {
  return (BOT_AVATAR_COLORS as readonly unknown[]).includes(value);
}

/** A look for a bot that was given none: the same name gets the same one. */
export function defaultBotAvatar(name: string): { shape: BotAvatarShape; color: BotAvatarColor } {
  let hash = 0;
  for (const char of name.trim().toLowerCase()) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return { shape: DEFAULT_SHAPES[hash % DEFAULT_SHAPES.length], color: DEFAULT_COLORS[(hash >>> 3) % DEFAULT_COLORS.length] };
}

/** A folder name made of a bot's name: lowercase letters, digits and hyphens. */
export function botFolderName(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug || 'bot';
}
