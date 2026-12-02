import { rendererStateStorage } from './renderer-state-storage';
import type { AgentProvider } from '../types';

export { PROVIDERS } from './provider-catalog';

const STORAGE_KEY = 'cowork.preferredProvider';

export function loadPreferredProvider(): AgentProvider {
  if (typeof window === 'undefined') return 'claude';
  const raw = rendererStateStorage.getItem(STORAGE_KEY);
  return raw === 'codex' || raw === 'opencode' || raw === 'kimi' || raw === 'claude' || raw === 'grok' || raw === 'pi' || raw === 'qoder' || raw === 'bubble' || raw === 'deepseek' || raw === 'devin' || raw === 'mimo' || raw === 'minimax' || raw === 'antigravity'
    ? raw
    : 'claude';
}

export function savePreferredProvider(provider: AgentProvider): void {
  if (typeof window === 'undefined') return;
  rendererStateStorage.setItem(STORAGE_KEY, provider);
}

/** Fired when the preferred agent changes outside the composer (onboarding). */
export const PREFERRED_PROVIDER_EVENT = 'aegis:preferred-provider-changed';

/**
 * Persist the preferred agent and tell mounted new-session composers, which
 * read the preference only once on mount.
 */
export function announcePreferredProvider(provider: AgentProvider): void {
  savePreferredProvider(provider);
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<AgentProvider>(PREFERRED_PROVIDER_EVENT, { detail: provider }));
}
