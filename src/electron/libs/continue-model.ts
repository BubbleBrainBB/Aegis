import type { AgentProvider, SessionContinuePayload } from '../../shared/types';
import { isGrokModelId } from '../../shared/provider-model';
import { normalizeCodexReasoningEffort } from '../../shared/codex-reasoning';
import { normalizeClaudeRequestedModel } from './claude-model-selection';

export function normalizeProviderModel(
  provider: AgentProvider | null | undefined,
  model?: string | null
): string | undefined {
  const normalized = normalizeClaudeRequestedModel(model);
  if (provider === 'grok' && normalized && !isGrokModelId(normalized)) return undefined;
  return normalized;
}

export function normalizeCodexFastMode(value: unknown): boolean {
  return value === true || value === 1 || value === '1';
}

/** The model and model-dependent Codex fields used for both warm and cold sends. */
export function resolveContinueModel(
  provider: AgentProvider,
  payload: Pick<SessionContinuePayload, 'model' | 'codexReasoningEffort' | 'codexFastMode'>,
  session: { model: string | null; codex_reasoning_effort: string | null; codex_fast_mode: number | null }
) {
  return {
    nextModel: normalizeProviderModel(provider, payload.model ?? session.model),
    // Empty requests the model's own default. Omission inherits the session.
    nextCodexReasoningEffort: provider === 'codex'
      ? normalizeCodexReasoningEffort(payload.codexReasoningEffort ?? session.codex_reasoning_effort) ?? undefined
      : undefined,
    nextCodexFastMode: provider === 'codex'
      ? normalizeCodexFastMode(payload.codexFastMode ?? session.codex_fast_mode)
      : undefined,
  };
}
