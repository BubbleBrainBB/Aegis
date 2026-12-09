import type { AntigravityModelConfig } from '../types';

/**
 * The renderer's copy of what `agy acp` offers this account (models, modes,
 * sign-in methods), shared by every composer.
 *
 * What agy lists depends on whether that agy process reached Google when it
 * started: on a poor connection it lists its models and leaves out a mode it
 * could not verify (Auto). So one read is not the answer for the life of the
 * window. The list is read again when a composer mounts or the permission
 * menu opens and the last read is old, and by itself, a few times with
 * growing pauses, after a read that lost a mode the list had before.
 *
 * No React and no `window` in here: the hook supplies both, a test supplies
 * its own.
 */

export const EMPTY_ANTIGRAVITY_MODEL_CONFIG: AntigravityModelConfig = {
  defaultModel: null,
  options: [],
  availableModels: [],
  modes: [],
  defaultMode: null,
  authMethods: [],
  imagePrompts: false,
  agentVersion: null,
  fullAccess: false,
};

/** Pauses before each new read after one that lost a mode. */
export const ANTIGRAVITY_RECHECK_DELAYS_MS: readonly number[] = [15_000, 30_000, 60_000, 120_000, 240_000];
/** A composer that mounts reads again when the last read is older than the main process keeps one. */
export const ANTIGRAVITY_MOUNT_MAX_AGE_MS = 10 * 60 * 1000;
/** Opening the permission menu reads again when the last read is older than this. */
export const ANTIGRAVITY_MENU_MAX_AGE_MS = 60_000;
/** After Settings re-detected agy the main process has just read: that answer is taken. */
const AFTER_REFRESH_MAX_AGE_MS = 10_000;

type Named = { id: string; label: string; description?: string };

function namedList(raw: unknown): Named[] {
  return (Array.isArray(raw) ? raw : [])
    .filter((entry): entry is Named => Boolean(entry && typeof entry.id === 'string' && entry.id.trim()))
    .map((entry) => ({
      id: entry.id.trim(),
      label: typeof entry.label === 'string' && entry.label.trim() ? entry.label.trim() : entry.id.trim(),
      ...(typeof entry.description === 'string' && entry.description.trim() ? { description: entry.description.trim() } : {}),
    }));
}

export function normalizeAntigravityModelConfig(raw: Partial<AntigravityModelConfig> | null | undefined): AntigravityModelConfig {
  const availableModels = namedList(raw?.availableModels).map(({ id, label }) => ({ id, label }));
  const defaultModel = raw?.defaultModel?.trim() || null;
  const options = Array.from(
    new Set(
      [defaultModel, ...(raw?.options || []), ...availableModels.map((model) => model.id)]
        .map((value) => value?.trim())
        .filter((value): value is string => Boolean(value))
    )
  );
  const modes = namedList(raw?.modes);
  const defaultMode = raw?.defaultMode?.trim() || null;
  return {
    defaultModel,
    options,
    availableModels,
    modes,
    defaultMode: modes.some((mode) => mode.id === defaultMode) ? defaultMode : null,
    authMethods: namedList(raw?.authMethods),
    imagePrompts: raw?.imagePrompts === true,
    agentVersion: raw?.agentVersion?.trim() || null,
    fullAccess: raw?.fullAccess === true,
  };
}

export interface AntigravityCatalogDeps {
  /** Asks the main process; `maxAgeMs` as in its `getAntigravityModelConfig`. */
  read: (maxAgeMs?: number) => Promise<Partial<AntigravityModelConfig> | null | undefined>;
  /** The last list kept across launches, for the first paint. */
  loadSaved: () => AntigravityModelConfig | null;
  save: (config: AntigravityModelConfig) => void;
  now?: () => number;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export interface AntigravityCatalog {
  get(): AntigravityModelConfig;
  subscribe(listener: (config: AntigravityModelConfig) => void): () => void;
  /** Reads unless a read landed within `maxAgeMs` (always, the first time). */
  ensure(maxAgeMs?: number): void;
  /** The executable or the account changed: nothing known so far is held against the next read. */
  reset(): void;
  /** Settles when no read is running. */
  settled(): Promise<void>;
}

export function createAntigravityCatalog(deps: AntigravityCatalogDeps): AntigravityCatalog {
  const now = deps.now ?? (() => Date.now());
  const setTimer = deps.setTimer ?? ((run, ms) => setTimeout(run, ms));
  const clearTimer = deps.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const listeners = new Set<(config: AntigravityModelConfig) => void>();

  const saved = deps.loadSaved();
  let current: AntigravityModelConfig = saved ?? EMPTY_ANTIGRAVITY_MODEL_CONFIG;
  /** The modes agy listed before: what a later, shorter list is held against. */
  let expected: string[] | null = saved ? saved.modes.map((mode) => mode.id) : null;
  let lastReadAt: number | null = null;
  let inflight: Promise<void> | null = null;
  let recheck: { handle: unknown; attempts: number } | null = null;

  const publish = (next: AntigravityModelConfig) => {
    current = next;
    for (const listener of [...listeners]) listener(next);
  };

  const stopRecheck = () => {
    if (recheck) clearTimer(recheck.handle);
    recheck = null;
  };

  /**
   * agy listed a mode before that it does not list now. A newer agy may have
   * dropped it for good (agy updates itself), which the rechecks settle too:
   * they are few, and after the last one the shorter list is taken.
   */
  const lostAMode = (next: AntigravityModelConfig): boolean =>
    Boolean(expected?.some((id) => !next.modes.some((mode) => mode.id === id)));

  const accept = (config: AntigravityModelConfig) => {
    expected = config.modes.map((mode) => mode.id);
    deps.save(config);
  };

  /** Another read after a pause; after the last pause the list is taken for what agy offers. */
  const scheduleRecheck = () => {
    const attempts = recheck?.attempts ?? 0;
    stopRecheck();
    if (attempts >= ANTIGRAVITY_RECHECK_DELAYS_MS.length) {
      if (current.options.length > 0) accept(current);
      return;
    }
    const handle = setTimer(() => {
      // Nobody is looking: the next composer that mounts reads for itself.
      if (listeners.size === 0) {
        recheck = null;
        return;
      }
      void read(0);
    }, ANTIGRAVITY_RECHECK_DELAYS_MS[attempts]);
    recheck = { handle, attempts: attempts + 1 };
  };

  const read = (maxAgeMs?: number): Promise<void> => {
    // Inside a promise from the start: a bridge without the call must not throw into a mounting composer.
    inflight ??= Promise.resolve()
      .then(() => deps.read(maxAgeMs))
      .then((raw) => {
        const next = normalizeAntigravityModelConfig(raw);
        if (next.options.length === 0) {
          // A failed read (CLI missing, signed out, offline) replaces nothing
          // and does not count as read: the next composer that mounts, or the
          // menu when it opens, asks again. No reads by itself here: agy may
          // not be installed or signed in at all, and each read starts it.
          lastReadAt = null;
          return;
        }
        lastReadAt = now();
        if (lostAMode(next)) {
          // Shown as it is, since this is what a session would get right now,
          // but not kept: the next reads are still held against the fuller list.
          publish(next);
          scheduleRecheck();
          return;
        }
        stopRecheck();
        accept(next);
        publish(next);
      })
      .catch(() => {
        lastReadAt = null;
      })
      .finally(() => {
        inflight = null;
      });
    return inflight;
  };

  return {
    get: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    ensure(maxAgeMs) {
      if (inflight) return;
      if (lastReadAt === null) {
        void read();
        return;
      }
      if (maxAgeMs !== undefined && now() - lastReadAt >= maxAgeMs) void read(maxAgeMs);
    },
    reset() {
      stopRecheck();
      expected = null;
      lastReadAt = null;
      // With no composer on screen the next one that mounts reads for itself.
      if (listeners.size === 0) return;
      void (inflight ?? Promise.resolve()).then(() => read(AFTER_REFRESH_MAX_AGE_MS));
    },
    settled: async () => {
      while (inflight) await inflight;
    },
  };
}
