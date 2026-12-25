import { useMemo, useSyncExternalStore } from 'react';
import { BOT_COMPOSER_MODEL_PREFIX } from '../../shared/bots';
import type { AgentProvider } from '../../shared/types';
import type { AgentModelSelection } from './session-model';
import { matchMinimaxModelId } from '../../shared/minimax-model';
import { isGrokModelId } from '../../shared/provider-model';
import { findQoderModelByName, type QoderModelName } from '../../shared/qoder-models';
import { canonicalizeClaudeModel, listedClaudeAliasFor } from './claude-model';
import { rendererStateStorage } from './renderer-state-storage';

// This is the person's picker choice, independent of the model reported by
// the last turn. A late init/status or a restart must not undo an unsent pick.
function preferenceKey(owner: string, provider: AgentProvider): string {
  return `${BOT_COMPOSER_MODEL_PREFIX}${owner}.${provider}`;
}

interface BotChoice {
  model: string;
  codexReasoningEffort?: string;
  codexFastMode?: boolean;
}

export function saveBotComposerModel(owner: string, selection: AgentModelSelection): void {
  const { provider, model, codexReasoningEffort, codexFastMode } = selection;
  // Store Codex fields together so a cold start or another window cannot
  // combine a new model with the previous turn's effort and service tier.
  const value = provider === 'codex' && model
    ? JSON.stringify({ model, codexReasoningEffort, codexFastMode })
    : model ?? '';
  // An explicit Default must also mask the previous turn's model on restore.
  rendererStateStorage.setItem(preferenceKey(owner, provider), value);
  window.dispatchEvent(new Event('bot-composer-model'));
}

function subscribe(notify: () => void) {
  window.addEventListener('bot-composer-model', notify);
  return () => window.removeEventListener('bot-composer-model', notify);
}

export function useBotComposerChoice(owner: string | null | undefined, provider: AgentProvider) {
  const read = () => owner ? rendererStateStorage.getItem(preferenceKey(owner, provider)) : null;
  const raw = useSyncExternalStore(subscribe, read, () => null);
  return useMemo((): BotChoice | null => {
    if (raw === null) return null;
    if (provider !== 'codex' || !raw.startsWith('{')) return { model: raw };
    try {
      const parsed = JSON.parse(raw);
      if (typeof parsed?.model !== 'string') return null;
      return {
        model: parsed.model,
        codexReasoningEffort: typeof parsed.codexReasoningEffort === 'string' ? parsed.codexReasoningEffort : undefined,
        codexFastMode: typeof parsed.codexFastMode === 'boolean' ? parsed.codexFastMode : undefined,
      };
    } catch {
      return null;
    }
  }, [raw, provider]);
}

export function resolveBotComposerModel(
  provider: AgentProvider,
  choice: string | null | undefined,
  options: readonly { value: string }[],
  defaultModel: string | null | undefined,
  qoderModels: readonly QoderModelName[] = [],
): string | null {
  // Shared preferences have no reliable owner. Keep them for ordinary tasks.
  const requested = choice?.trim() || null;
  const ids = options.map(({ value }) => value.trim()).filter(Boolean);
  // A populated catalog with every entry disabled is different from startup.
  if (provider === 'qoder' && qoderModels.length && !ids.length) return null;
  function available(candidate: string | null | undefined): string | null {
    if (!candidate || (provider === 'grok' && !isGrokModelId(candidate))) return null;
    const id = provider === 'claude' ? canonicalizeClaudeModel(candidate) : candidate;
    // An empty catalog during startup is not evidence of a removed model.
    if (!id || !ids.length || ids.includes(id)) return id;
    if (provider === 'claude') return listedClaudeAliasFor(id, ids);
    if (provider === 'minimax') return matchMinimaxModelId(id, ids) ?? null;
    if (provider === 'qoder') {
      const match = findQoderModelByName(qoderModels, id);
      if (match && ids.includes(match.value)) return match.value;
    }
    return null;
  }

  // A fallback is temporary. Never save it over a choice missing from this catalog.
  return available(requested) ?? available(defaultModel?.trim()) ??
    (options.some(({ value }) => !value) ? null : ids[0] ?? null);
}
