// A bot's defaults laid over what a session would otherwise start with: the
// model the person set for the bot (or its agent's own, for ''), and the
// reasoning level they set. A bot with none set starts as before.
//
// Every way a bot's task starts goes through the same three steps: the final
// model first, then the composer's level for that model (none for the agent's
// own model), then the level set for the bot over it.

import { botEffortField, type BotDefaults } from '../../../shared/bots';

/** The start fields that hold a reasoning level: the composer's, for its model (Kimi's and DeepSeek's are one for all). */
const LEVEL_FIELD = /(ReasoningEffort|ThinkingLevel|ThoughtLevel|ThinkingEffort|FastMode)$|^kimiThinking$/;

/** What the composer would start the agent with on `model` (its own pick when undefined). */
export type ComposerStart = (model: string | undefined) => Record<string, unknown>;

/** The start fields without any reasoning level: a level picked for one model says nothing about another. */
export function withoutLevels<T extends Record<string, unknown>>(payload: T): T {
  return Object.fromEntries(Object.entries(payload).filter(([key]) => !LEVEL_FIELD.test(key))) as T;
}

/** The composer's levels for `model`, as a task started on it from the composer would get them. */
function levelsOf(start: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(start).filter(([key, value]) => LEVEL_FIELD.test(key) && value !== undefined));
}

export function withBotDefaults<T extends Record<string, unknown>>(
  payload: T,
  provider: string,
  defaults: BotDefaults | null | undefined,
  composer: ComposerStart,
): T {
  if (!defaults || (defaults.model === null && defaults.effort === null)) return payload;
  let next: Record<string, unknown> = { ...payload };
  if (defaults.model !== null) {
    // A model set for the bot: its levels are rebuilt for it whatever the session it starts from was on,
    // so a task Aegis gives it and one another bot asks of it (or its automation runs) start alike.
    next = withoutLevels(next);
    delete next.model;
    if (defaults.model) {
      next.model = defaults.model;
      Object.assign(next, levelsOf(composer(defaults.model)));
    }
    // '': the agent's own model, at its own level: no level kept from anywhere.
  }
  const field = botEffortField(provider);
  if (field && defaults.effort) next[field] = defaults.effort;
  return next as T;
}

/** A bot's defaults, from what is kept of it. */
export function botDefaults(bot: { defaultModel: string | null; defaultEffort: string | null } | null | undefined): BotDefaults | null {
  if (!bot || (bot.defaultModel === null && bot.defaultEffort === null)) return null;
  return { model: bot.defaultModel, effort: bot.defaultEffort };
}
