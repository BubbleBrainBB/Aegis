import type { QoderCanUseToolOptions } from './qoder-sdk-loader';
import type { PermissionCardHints } from '../../../shared/types';

/**
 * What the permission card may show about a Qoder tool approval. Display
 * only: the request keeps Qoder's own tool arguments as its input, which the
 * host's checks (workflow policy, canvas auto-approval), the phone and
 * Feishu read. Questions and plan approvals get no hints: the question card
 * and the phone read their `questions` / `plan` input.
 */
export function buildQoderCardHints(
  toolName: string,
  input: Record<string, unknown>,
  cwd: string | null | undefined,
  options: Pick<QoderCanUseToolOptions, 'suggestions' | 'title' | 'decisionReason'> & { description?: unknown }
): PermissionCardHints | undefined {
  if (Array.isArray(input.questions) || toolName === 'ExitPlanMode') return undefined;
  // Qoder's description of the call, else why it asks at all.
  const description = getString(options.description).trim() || getString(options.decisionReason).trim();
  const title = getString(options.title).trim();
  // "Don't ask again" hands Qoder's own suggested rules back; without a
  // describable rule the card doesn't offer it.
  const rememberScope = describeQoderRememberScope(options.suggestions);
  return {
    ...(title ? { title } : {}),
    ...(description ? { description } : {}),
    ...(cwd ? { cwd } : {}),
    ...(rememberScope ? { rememberScope } : {}),
    acceptsDeclineMessage: true,
  };
}

/**
 * What handing Qoder's suggestions back does: each update in its own words
 * and with its own destination ("Allows Bash(npm test:*), in this task;
 * switches Qoder to acceptEdits mode, saved to your Qoder settings").
 * Undefined when any update can't be described exactly — then the card
 * offers no "don't ask again" at all rather than a vague one.
 */
export function describeQoderRememberScope(
  suggestions: QoderCanUseToolOptions['suggestions']
): string | undefined {
  if (!suggestions?.length) return undefined;
  const parts: string[] = [];
  for (const suggestion of suggestions) {
    const what = describeUpdate(suggestion);
    const where = lookup(DESTINATIONS, suggestion.destination);
    if (!what || !where) return undefined;
    parts.push(`${what}, ${where}`);
  }
  const text = parts.join('; ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const DESTINATIONS: Record<string, string> = {
  session: 'in this task',
  cliArg: 'in this task',
  localSettings: "saved to this project's local Qoder settings",
  projectSettings: "saved to this project's Qoder settings",
  userSettings: 'saved to your Qoder settings',
};

const RULE_VERBS: Record<string, string> = { allow: 'allows', deny: 'blocks', ask: 'asks before' };

function describeUpdate(update: Record<string, unknown>): string | undefined {
  if (update.type === 'addRules') {
    const verb = lookup(RULE_VERBS, update.behavior);
    const rules = (Array.isArray(update.rules) ? update.rules : []).map(describeRule);
    if (!verb || !rules.length || rules.some((rule) => !rule)) return undefined;
    return `${verb} ${rules.join(', ')}`;
  }
  if (update.type === 'setMode') {
    const mode = getString(update.mode);
    return mode ? `switches Qoder to ${mode} mode` : undefined;
  }
  if (update.type === 'addDirectories') {
    const directories = (Array.isArray(update.directories) ? update.directories : []).map(getString);
    if (!directories.length || directories.some((dir) => !dir)) return undefined;
    return `adds ${directories.join(', ')} to the folders Qoder may use`;
  }
  // replaceRules, removeRules, removeDirectories and anything newer change
  // more than a sentence on the card can promise.
  return undefined;
}

/** Own keys only: "constructor" or "toString" is an unknown value, not a match. */
function lookup(table: Record<string, string>, key: unknown): string | undefined {
  const name = getString(key);
  return Object.hasOwn(table, name) ? table[name] : undefined;
}

function describeRule(rule: unknown): string {
  if (!isRecord(rule)) return '';
  const name = getString(rule.toolName);
  const content = getString(rule.ruleContent);
  return name && content ? `${name}(${content})` : name;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}
