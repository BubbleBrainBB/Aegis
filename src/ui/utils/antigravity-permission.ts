import { rendererStateStorage } from './renderer-state-storage';
import type { AntigravityModelConfig, AntigravityPermissionMode } from '../types';
import type { PermissionModeOption } from './permission-modes';
import {
  ANTIGRAVITY_DEFAULT_MODE,
  ANTIGRAVITY_FULL_ACCESS_MODE,
  isAntigravityFullAccessMode,
} from '../../shared/antigravity-modes';

const STORAGE_KEY = 'cowork.preferredAntigravityPermissionMode';
export { ANTIGRAVITY_DEFAULT_MODE };

/** An open set: the ids are agy's own, so only their shape is checked here. */
export function normalizeAntigravityPermissionMode(value: unknown): AntigravityPermissionMode {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(value.trim()) ? value.trim() : ANTIGRAVITY_DEFAULT_MODE;
}

export function loadPreferredAntigravityPermissionMode(): AntigravityPermissionMode {
  if (typeof window === 'undefined') return ANTIGRAVITY_DEFAULT_MODE;
  return normalizeAntigravityPermissionMode(rendererStateStorage.getItem(STORAGE_KEY));
}

export function savePreferredAntigravityPermissionMode(mode: AntigravityPermissionMode): void {
  if (typeof window === 'undefined') return;
  rendererStateStorage.setItem(STORAGE_KEY, normalizeAntigravityPermissionMode(mode));
}

/**
 * The mode picker's rows: the session modes agy offers, under agy's own names
 * and descriptions. Until its list is read there is one row, the mode a
 * session starts in.
 *
 * Full Access comes last and is Aegis's row, not one of agy's modes: agy has
 * it as a launch option, so the row is there when this agy has that option.
 */
export function buildAntigravityPermissionModeOptions(
  config: Pick<AntigravityModelConfig, 'modes' | 'fullAccess'> | null | undefined
): ReadonlyArray<PermissionModeOption<AntigravityPermissionMode>> {
  const modes = config?.modes ?? [];
  const rows: Array<PermissionModeOption<AntigravityPermissionMode>> =
    modes.length === 0
      ? [{ mode: ANTIGRAVITY_DEFAULT_MODE, label: 'Default', description: 'Antigravity asks before edits and commands' }]
      : modes.map((mode) => ({
          mode: mode.id,
          label: mode.label,
          ...(mode.description ? { description: mode.description, wrapDescription: true } : {}),
        }));
  if (config?.fullAccess && !rows.some((row) => isAntigravityFullAccessMode(row.mode))) {
    rows.push({
      mode: ANTIGRAVITY_FULL_ACCESS_MODE,
      label: 'Full Access',
      description: 'Skip all permission checks',
      tone: 'full-access',
    });
  }
  return rows;
}

/**
 * The saved mode while it can be had, else the one agy's sessions start in:
 * a mode of agy's while agy lists it, Full Access while this agy has the
 * option. The saved choice itself is kept, so it applies again once it can.
 */
export function resolveAntigravityPermissionMode(
  preferred: AntigravityPermissionMode,
  config: Pick<AntigravityModelConfig, 'modes' | 'defaultMode' | 'fullAccess'> | null | undefined
): AntigravityPermissionMode {
  const modes = config?.modes ?? [];
  if (modes.length === 0 || modes.some((mode) => mode.id === preferred)) return preferred;
  if (isAntigravityFullAccessMode(preferred) && config?.fullAccess) return preferred;
  return config?.defaultMode ?? modes[0]?.id ?? ANTIGRAVITY_DEFAULT_MODE;
}
