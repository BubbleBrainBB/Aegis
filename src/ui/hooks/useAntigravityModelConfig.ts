import { useEffect, useState } from 'react';
import type { AntigravityModelConfig } from '../types';
import { rendererStateStorage } from '../utils/renderer-state-storage';
import {
  ANTIGRAVITY_MENU_MAX_AGE_MS,
  ANTIGRAVITY_MOUNT_MAX_AGE_MS,
  createAntigravityCatalog,
  normalizeAntigravityModelConfig,
  type AntigravityCatalog,
} from '../utils/antigravity-catalog';

// Last-good catalog so the first paint already has agy's own names: the live
// read boots an ACP probe session and lands a few seconds after launch.
const CACHE_STORAGE_KEY = 'cowork.antigravityModelConfigCache';

function loadCachedConfig(): AntigravityModelConfig | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = rendererStateStorage.getItem(CACHE_STORAGE_KEY);
    return raw ? normalizeAntigravityModelConfig(JSON.parse(raw) as Partial<AntigravityModelConfig>) : null;
  } catch {
    return null;
  }
}

function saveCachedConfig(config: AntigravityModelConfig): void {
  if (typeof window === 'undefined') return;
  try {
    rendererStateStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // cache is best-effort
  }
}

// Every composer mounts this hook; they share one catalog (read by an ACP
// probe session in the main process) and all follow it when it changes.
let shared: AntigravityCatalog | null = null;

function catalog(): AntigravityCatalog {
  shared ??= createAntigravityCatalog({
    read: (maxAgeMs) => window.electron.getAntigravityModelConfig(maxAgeMs),
    loadSaved: loadCachedConfig,
    save: saveCachedConfig,
  });
  return shared;
}

/** agy's own name for a model id, else the id. */
export function formatAntigravityModelLabel(value: string, config?: AntigravityModelConfig): string {
  return config?.availableModels.find((model) => model.id === value)?.label || value;
}

/** The executable or the account changed: read again, with nothing held against the answer. */
export function refreshAntigravityModelConfig(): void {
  catalog().reset();
}

/** The permission menu opened: what it lists is read again unless it was read just now. */
export function recheckAntigravityModelConfig(): void {
  catalog().ensure(ANTIGRAVITY_MENU_MAX_AGE_MS);
}

/**
 * Models, modes and sign-in methods `agy acp` offers this account, as read
 * over ACP. Empty until the first read lands (or when agy is missing), and
 * updated in every composer when a later read differs.
 */
export function useAntigravityModelConfig() {
  const [config, setConfig] = useState<AntigravityModelConfig>(() => catalog().get());

  useEffect(() => {
    const store = catalog();
    const unsubscribe = store.subscribe(setConfig);
    setConfig(store.get());
    store.ensure(ANTIGRAVITY_MOUNT_MAX_AGE_MS);
    return unsubscribe;
  }, []);

  return config;
}
