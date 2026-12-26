import { useMemo, useSyncExternalStore } from 'react';
import { COMPOSER_HIDDEN_AGENTS_EVENT, COMPOSER_HIDDEN_AGENTS_KEY } from '../../shared/composer-agents';
import type { AgentProvider } from '../types';
import { loadPreferredProvider, PROVIDERS } from './provider';
import { rendererStateStorage } from './renderer-state-storage';

// Which agents the composer's agent menu lists. This is about that menu only:
// hiding an agent leaves its sign-in, keys and models, its conversations, and
// every other place that offers agents (bots, automations, mentions, remote
// devices) as they were.

/** Unreadable data, and a list that would leave the menu empty, hide nothing. */
export function parseHiddenAgents(raw: string | null): ReadonlySet<AgentProvider> {
  let ids: unknown;
  try {
    ids = raw ? JSON.parse(raw) : [];
  } catch {
    ids = [];
  }
  const stored = Array.isArray(ids) ? ids : [];
  const hidden = PROVIDERS.map((agent) => agent.id).filter((id) => stored.includes(id));
  return new Set(hidden.length < PROVIDERS.length ? hidden : []);
}

function readRaw(): string | null {
  const raw: unknown = typeof window === 'undefined' ? null : rendererStateStorage.getItem(COMPOSER_HIDDEN_AGENTS_KEY);
  return typeof raw === 'string' ? raw : null;
}

export function loadHiddenAgents(): ReadonlySet<AgentProvider> {
  return parseHiddenAgents(readRaw());
}

function save(hidden: ReadonlySet<AgentProvider>): void {
  rendererStateStorage.setItem(COMPOSER_HIDDEN_AGENTS_KEY, JSON.stringify([...hidden]));
  window.dispatchEvent(new Event(COMPOSER_HIDDEN_AGENTS_EVENT));
}

/** The last agent shown stays: the menu is never empty. */
export function setAgentShown(provider: AgentProvider, shown: boolean): void {
  const hidden = new Set(loadHiddenAgents());
  if (shown) hidden.delete(provider);
  else hidden.add(provider);
  if (hidden.size < PROVIDERS.length) save(hidden);
}

export function showAllAgents(): void {
  save(new Set());
}

/** Fires for changes made in this window and in any other. */
export function subscribeHiddenAgents(notify: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(COMPOSER_HIDDEN_AGENTS_EVENT, notify);
  return () => window.removeEventListener(COMPOSER_HIDDEN_AGENTS_EVENT, notify);
}

export function useHiddenAgents(): ReadonlySet<AgentProvider> {
  const raw = useSyncExternalStore(subscribeHiddenAgents, readRaw, () => null);
  return useMemo(() => parseHiddenAgents(raw), [raw]);
}

/** The menu's agents: those shown, and always the one the composer is on. */
export function composerMenuAgents(hidden: ReadonlySet<AgentProvider>, current: AgentProvider) {
  return PROVIDERS.filter(({ id }) => !hidden.has(id) || id === current);
}

/**
 * The agent a new task starts on: the last one used or, while that one is
 * hidden, the first one shown. The last one used stays saved, so showing it
 * again brings it back.
 */
export function loadNewTaskProvider(): AgentProvider {
  const preferred = loadPreferredProvider();
  const hidden = loadHiddenAgents();
  return hidden.has(preferred) ? PROVIDERS.find(({ id }) => !hidden.has(id))?.id ?? preferred : preferred;
}
