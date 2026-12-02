/**
 * Agents whose terms only allow a session that a person drives directly.
 *
 * Historically Google Antigravity (`agy acp`) was listed here under the earlier
 * google-antigravity/antigravity-cli#1493 interpretation. On December 1, 2026
 * Google updated the Antigravity Additional Terms (§6) and FAQ to explicitly
 * permit running the unmodified Antigravity harness through supported
 * interfaces — including ACP UI wrappers, headless CLI (`agy -p`), and calling
 * it as a tool or subagent from another harness — while still prohibiting OAuth
 * token extraction outside `agy`, runtime modification/raw model proxying, and
 * account pooling.
 *
 * The guard machinery stays intact in case another provider requires
 * human-driven-only enforcement in the future.
 */
const HUMAN_DRIVEN_ONLY_PROVIDERS: ReadonlySet<string> = new Set();

export function isHumanDrivenOnlyProvider(provider: string | null | undefined): boolean {
  return Boolean(provider) && HUMAN_DRIVEN_ONLY_PROVIDERS.has(provider as string);
}

/**
 * Who sent a prompt. `user`: a person, from a composer in this app's own
 * window. `app`: anything else, which is also what a caller that says nothing
 * is taken to be.
 */
export type PromptOrigin = 'user' | 'app';

const LABELS: Record<string, string> = { antigravity: 'Antigravity' };

export function humanDrivenProviderLabel(provider: string): string {
  return LABELS[provider] ?? provider;
}

/** Why a prompt may not reach this agent; null when it may. */
export function humanDrivenOnlyRefusal(
  provider: string | null | undefined,
  origin: PromptOrigin,
  /** The prompt is marked as written by the app (a workflow, a report, a schedule). */
  machineWritten = false
): string | null {
  if (!isHumanDrivenOnlyProvider(provider)) return null;
  if (origin === 'user' && !machineWritten) return null;
  return `${humanDrivenProviderLabel(provider as string)} only takes messages you type in Aegis on this computer. Workflows, automations, other agents and remote devices cannot send to it.`;
}

/** Shown wherever a person sets Antigravity up or picks it. */
export const ANTIGRAVITY_USAGE_NOTES: readonly string[] = [
  'Aegis runs the unmodified `agy` binary through Google’s supported interfaces: `agy acp` (with Aegis’s design canvas tools over ACP) for sessions and headless `agy -p` for read-only quota checks.',
  'Under Google’s updated Antigravity Additional Terms (§6), driving the unmodified harness through ACP, headless mode (`agy -p`), workflows, automations, or subagents is permitted.',
  'Sign-in is agy’s own (`agy acp --login`). Your Google credentials and OAuth tokens stay in agy’s storage; Aegis never reads, copies or stores them.',
  'Account quota and AI credits shown in Usage come from agy’s own non-interactive `/usage` and `/credits` commands without starting a turn or spending quota.',
  'Aegis never modifies the Antigravity runtime, proxies raw models, or reads agy’s internal transcripts or local credential files.',
];
