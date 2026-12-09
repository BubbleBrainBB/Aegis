/**
 * Antigravity's permission modes, as far as Aegis names any of them.
 *
 * The modes a session can be in are agy's own (`modes.availableModes` of an
 * ACP session) and are shown as it lists them. Full Access is not one of
 * them: agy offers it only as a launch option of `agy acp`, which approves
 * every tool permission request for the life of that process. So the id below
 * is Aegis's, is never sent to agy as a session mode, and choosing it means
 * starting agy with that option.
 */

/** ACP's name for the mode a session starts in. */
export const ANTIGRAVITY_DEFAULT_MODE = 'default';

/** Aegis's id for "agy was started with its skip-permissions option". */
export const ANTIGRAVITY_FULL_ACCESS_MODE = 'full-access';

/** agy's own launch option behind Full Access (`agy acp --help` lists it). */
export const ANTIGRAVITY_SKIP_PERMISSIONS_OPTION = '--dangerously-skip-permissions';

export function isAntigravityFullAccessMode(mode: string | null | undefined): boolean {
  return mode === ANTIGRAVITY_FULL_ACCESS_MODE;
}

/** How `agy acp` is started: as it is, or with the one option Full Access stands for. */
export function antigravityAcpArgs(fullAccess: boolean): string[] {
  return fullAccess ? ['acp', ANTIGRAVITY_SKIP_PERMISSIONS_OPTION] : ['acp'];
}

/** Whether `agy acp --help` lists the option, so an agy without it is never started with it. */
export function antigravityHelpListsSkipPermissions(help: string): boolean {
  return help.split(/\r?\n/).some((line) => line.trim().split(/\s+/)[0] === ANTIGRAVITY_SKIP_PERMISSIONS_OPTION);
}
