import type { ReactElement, ReactNode } from 'react';
import { useEffect, useMemo, useState } from 'react';
import type { AgentProvider, DevinThoughtLevels } from '../../types';
import { useAgentModelCatalog } from '../../hooks/useComposerAgentSelection';
import { useAntigravityThoughtLevels } from '../../hooks/useAntigravityThoughtLevels';
import { useDevinThoughtLevels } from '../../hooks/useDevinThoughtLevels';
import { useMinimaxThinkingEfforts } from '../../hooks/useMinimaxThinkingEfforts';
import { bubbleThinkingLevelsForModel, formatBubbleThinkingLevelLabel } from '../../utils/bubble-reasoning';
import { CLAUDE_REASONING_EFFORT_LABELS, CLAUDE_REASONING_EFFORT_OPTIONS } from '../../utils/claude-reasoning';
import { formatClaudeModelLabel } from '../../utils/claude-model';
import { formatCodexReasoningEffortLabel } from '../../utils/codex-reasoning';
import { DEEPSEEK_REASONING_EFFORT_LABELS, DEEPSEEK_REASONING_EFFORT_OPTIONS } from '../../utils/deepseek-reasoning';
import { formatDevinThoughtLevelLabel } from '../../utils/devin-reasoning';
import { GROK_REASONING_EFFORT_LABELS, GROK_REASONING_EFFORT_OPTIONS } from '../../utils/grok-reasoning';
import { formatMimoReasoningEffortLabel } from '../../utils/mimo-reasoning';
import { formatMinimaxThinkingEffortLabel } from '../../utils/minimax-reasoning';
import { rendererStateStorage } from '../../utils/renderer-state-storage';
import { Check } from '../icons';
import * as DropdownMenu from '../ui/dropdown-menu';

/** One row of a menu: what is kept, and what the person reads. */
export interface BotChoice {
  value: string;
  label: string;
  icon?: ReactNode;
}

/** The value of the Default row: nothing set, so the bot goes on as it would without. */
export const BOT_DEFAULT_VALUE = '';
export const BOT_DEFAULT_LABEL = 'Default';

/** The model the composer starts `provider` on (its kept pick), as a new session from Aegis takes it; null for the agent's own. */
export function composerModelOf(provider: AgentProvider): string | null {
  const key = `cowork.preferred${provider.charAt(0).toUpperCase()}${provider.slice(1)}Model`;
  return rendererStateStorage.getItem(key)?.trim() || null;
}

type ModelCatalog = ReturnType<typeof useAgentModelCatalog>;

/** A per-model level read that answered for a model it resolved. */
function isModelRead(read: DevinThoughtLevels | null): boolean {
  return Boolean(read && !read.failed && read.model);
}
/** Levels a model's own read gave (Devin, MiniMax, Antigravity); null while it is read. */
type LevelReads = { devin: DevinThoughtLevels | null; minimax: DevinThoughtLevels | null; antigravity: DevinThoughtLevels | null };

/**
 * The levels `runsOn` takes on `provider` (null: what the catalog names as the
 * default), and whether they are the model's answer rather than a catalog or a
 * read still loading: only then does a level it lacks, or a model with none,
 * clear the one picked.
 */
export function botLevels(provider: AgentProvider, runsOn: string | null, catalog: ModelCatalog, reads: LevelReads): { efforts: BotChoice[]; effortsKnown: boolean } {
  const { devin: devinLevels, minimax: minimaxLevels, antigravity: antigravityLevels } = reads;
  const efforts = ((): BotChoice[] => {
    switch (provider) {
      case 'claude':
        return CLAUDE_REASONING_EFFORT_OPTIONS.map((effort) => ({ value: effort, label: CLAUDE_REASONING_EFFORT_LABELS[effort] }));
      case 'codex': {
        const id = runsOn || catalog.codexDefaultModel;
        const entry = catalog.codexModels.find((candidate) => candidate.name === id);
        return (entry?.supportedReasoningLevels ?? []).map((level) => level.effort).filter(Boolean).map((effort) => ({ value: effort, label: formatCodexReasoningEffortLabel(effort) }));
      }
      case 'grok': {
        // Default reads the levels of the model the catalog names as the default.
        const id = runsOn || catalog.grokDefaultModel;
        const entry = catalog.grokModels.find((candidate) => candidate.name === id);
        return (entry?.reasoningEfforts ?? GROK_REASONING_EFFORT_OPTIONS).map((effort) => ({ value: effort, label: GROK_REASONING_EFFORT_LABELS[effort] }));
      }
      case 'deepseek': {
        const option = (catalog.options.deepseek ?? []).find((candidate) => candidate.value === (runsOn ?? ''));
        return (option?.deepseekReasoningEfforts ?? DEEPSEEK_REASONING_EFFORT_OPTIONS).map((effort) => ({ value: effort, label: DEEPSEEK_REASONING_EFFORT_LABELS[effort] }));
      }
      case 'bubble': {
        const levels = bubbleThinkingLevelsForModel(catalog.bubbleModels, runsOn || catalog.bubbleDefaultModel);
        return levels.map((level) => ({ value: level, label: formatBubbleThinkingLevelLabel(level, levels) }));
      }
      case 'devin':
        return (devinLevels?.levels ?? []).map((level) => ({ value: level.id, label: formatDevinThoughtLevelLabel(devinLevels, level.id) }));
      case 'minimax':
        return (minimaxLevels?.levels ?? []).map((level) => ({ value: level.id, label: formatMinimaxThinkingEffortLabel(minimaxLevels, level.id) }));
      case 'antigravity':
        return (antigravityLevels?.levels ?? []).map((level) => ({ value: level.id, label: formatMinimaxThinkingEffortLabel(antigravityLevels, level.id) }));
      case 'mimo': {
        const id = runsOn || catalog.mimoModelConfig.defaultModel;
        const entry = catalog.mimoModelConfig.availableModels.find((candidate) => candidate.id === id);
        return (entry?.reasoningEfforts ?? []).map((effort) => ({ value: effort, label: formatMimoReasoningEffortLabel(effort) }));
      }
      case 'kimi': {
        const id = runsOn || catalog.kimiModelConfig.defaultModel || '';
        const entry = catalog.kimiModelConfig.availableModels.find((candidate) => candidate.name === id);
        const tiers = entry?.supportEfforts?.length
          ? ['off', ...entry.supportEfforts.filter((tier) => tier !== 'off')]
          : entry?.capabilities?.includes('thinking') ? ['on', 'off'] : [];
        return tiers.map((tier) => ({ value: tier, label: tier.charAt(0).toUpperCase() + tier.slice(1) }));
      }
      default:
        return [];
    }
  })();
  // Known only from the target model's own capability record: a catalog still loading, one that could not
  // be read, or one that does not list the model (renamed, removed, another account) says nothing about it,
  // so a level kept for it stays and no level is offered that it may not take (FINAL-01).
  const effortsKnown = ((): boolean => {
    switch (provider) {
      case 'codex': {
        const entry = catalog.codexModels.find((candidate) => candidate.name === (runsOn || catalog.codexDefaultModel));
        return Array.isArray(entry?.supportedReasoningLevels);
      }
      case 'grok': {
        if (!catalog.grokLoaded) return false;
        const entry = catalog.grokModels.find((candidate) => candidate.name === (runsOn || catalog.grokDefaultModel));
        // Without the cache field the composer offers every level: nothing known about this model.
        return Boolean(entry?.reasoningEfforts?.length);
      }
      case 'deepseek': {
        const option = (catalog.options.deepseek ?? []).find((candidate) => candidate.value === (runsOn ?? ''));
        return Array.isArray(option?.deepseekReasoningEfforts);
      }
      case 'bubble': {
        if (!catalog.bubbleLoaded) return false;
        const id = runsOn || catalog.bubbleDefaultModel;
        return catalog.bubbleModels.some((candidate) => candidate.name === id);
      }
      // Read per model: known once a model was resolved and read, never from an empty catalog,
      // a failed read, or a Default whose model could not be resolved (model null).
      case 'devin':
        return isModelRead(devinLevels);
      case 'minimax':
        return isModelRead(minimaxLevels);
      case 'antigravity':
        return isModelRead(antigravityLevels);
      case 'mimo': {
        const id = runsOn || catalog.mimoModelConfig.defaultModel;
        return catalog.mimoModelConfig.availableModels.some((candidate) => candidate.id === id);
      }
      case 'kimi': {
        const id = runsOn || catalog.kimiModelConfig.defaultModel || '';
        return catalog.kimiModelConfig.availableModels.some((candidate) => candidate.name === id);
      }
      default:
        return true;
    }
  })();
  return { efforts, effortsKnown };
}

/**
 * The models a bot on `provider` can be set to, and the reasoning levels of
 * `model`, read from the same catalogs the composer uses. Nothing here saves
 * a composer choice. `defaultIs` says what null (the Default row) starts on:
 * the composer's pick (a new bot's conversation) or the agent's own (a bot's
 * tasks set to Default); its levels are that model's.
 */
export function useBotModelChoices(provider: AgentProvider, model: string | null, defaultIs: 'composer' | 'agent') {
  const catalog = useAgentModelCatalog();
  // The model the levels are read for: the one picked, else what Default starts on.
  const runsOn = model ?? (defaultIs === 'composer' ? composerModelOf(provider) : null);
  // Each read hook answers only for the model it is asked about (a read for another is never returned).
  const devinLevels = useDevinThoughtLevels(provider === 'devin' ? runsOn : null, provider === 'devin' && catalog.devinHasModels);
  const minimaxLevels = useMinimaxThinkingEfforts(provider === 'minimax' ? runsOn : null, provider === 'minimax' && catalog.minimaxHasModels);
  const antigravityLevels = useAntigravityThoughtLevels(provider === 'antigravity' ? runsOn : null, provider === 'antigravity' && catalog.antigravityHasModels);
  const { loadMimoModels } = catalog;

  // MiMo's catalog is read when asked for, as the composer asks when its menu opens.
  useEffect(() => {
    if (provider === 'mimo') loadMimoModels();
  }, [provider, loadMimoModels]);

  const models = useMemo<BotChoice[]>(() => {
    const seen = new Set<string>();
    const list: BotChoice[] = [];
    for (const option of catalog.options[provider] ?? []) {
      if (!option.value || option.hiddenFromPicker || seen.has(option.value)) continue;
      seen.add(option.value);
      list.push({ value: option.value, label: option.label });
    }
    return list;
  }, [catalog.options, provider]);

  const { efforts, effortsKnown } = useMemo(
    () => botLevels(provider, runsOn, catalog, { devin: devinLevels, minimax: minimaxLevels, antigravity: antigravityLevels }),
    [provider, runsOn, catalog, devinLevels, minimaxLevels, antigravityLevels],
  );

  /** The models, with `kept` among them when the list does not offer it (so it can carry the check). */
  const modelsWith = (kept: string | null): BotChoice[] =>
    kept && !models.some((choice) => choice.value === kept) ? [{ value: kept, label: modelLabel(kept) }, ...models] : models;

  /** What a kept model is called, also one the list no longer offers. */
  const modelLabel = (value: string | null): string => {
    if (!value) return BOT_DEFAULT_LABEL;
    const known = models.find((choice) => choice.value === value);
    if (known) return known.label;
    return provider === 'claude' ? formatClaudeModelLabel(value, catalog.claudeListed) : value;
  };
  const effortLabel = (value: string | null): string => {
    if (!value) return BOT_DEFAULT_LABEL;
    const listed = efforts.find((choice) => choice.value === value)?.label;
    if (listed) return listed;
    // A level kept for a model whose levels are not known: still in the agent's own words.
    return provider === 'codex' ? formatCodexReasoningEffortLabel(value) : value;
  };

  return { models, modelsWith, efforts, effortsKnown, runsOn, modelLabel, effortLabel };
}

/**
 * The level shown and sent for the model the levels are read for. Once its
 * levels are known, one it does not take is Default (also when it takes
 * none). While they load, a level kept or picked for this very model stays;
 * one carried over from another model (`carried`) is Default until they
 * confirm it, so it is never saved with a model that may not take it.
 */
export function effortFor(choices: { efforts: BotChoice[]; effortsKnown: boolean }, effort: string | null, carried = false): string | null {
  if (!effort) return null;
  if (!choices.effortsKnown) return carried ? null : effort;
  return choices.efforts.some((choice) => choice.value === effort) ? effort : null;
}

/**
 * The rows of a form's level menu (Default aside): the model's levels once
 * known; until then only the level shown, so nothing the model may not take
 * can be picked while its levels load or could not be read.
 */
export function levelMenuChoices(choices: { efforts: BotChoice[]; effortsKnown: boolean; effortLabel: (value: string | null) => string }, shown: string | null): BotChoice[] {
  if (choices.effortsKnown) return choices.efforts;
  return shown ? [{ value: shown, label: choices.effortLabel(shown) }] : [];
}

/** A level picked in a form, and the model it was picked on, kept for, or since confirmed for. */
export interface EffortDraft {
  effort: string | null;
  model: string | null;
}

type LevelChoices = { efforts: BotChoice[]; effortsKnown: boolean };

/** What the form shows, and sends, for `draft` while `model` is picked. */
export function shownEffort(draft: EffortDraft, choices: LevelChoices, model: string | null): string | null {
  return effortFor(choices, draft.effort, model !== draft.model);
}

/**
 * The draft once `model`'s levels have answered: a level it does not take
 * goes, one it takes is now its. Unchanged (the same object) while they load.
 */
export function settleEffortDraft(draft: EffortDraft, choices: LevelChoices, model: string | null): EffortDraft {
  if (!choices.effortsKnown || !draft.effort) return draft;
  const kept = effortFor(choices, draft.effort);
  if (kept !== draft.effort) return { effort: kept, model };
  return draft.model === model ? draft : { effort: draft.effort, model };
}

/** A form's level: what it shows and sends (`shown`), kept so by the rules above. */
export function useEffortDraft(choices: LevelChoices, model: string | null, initial: EffortDraft) {
  const [draft, setDraft] = useState<EffortDraft>(initial);
  const shown = shownEffort(draft, choices, model);
  const { efforts, effortsKnown } = choices;
  useEffect(() => {
    const next = settleEffortDraft(draft, { efforts, effortsKnown }, model);
    if (next !== draft) setDraft(next);
  }, [draft, efforts, effortsKnown, model]);
  const setEffort = (effort: string | null, onModel: string | null) => setDraft({ effort, model: onModel });
  return { shown, setEffort };
}

/**
 * A menu of choices with a Default row first. The selected row carries a
 * check, nothing else marks it (the app's DropdownMenu, as Settings uses it).
 */
export function BotChoiceMenu({
  label,
  choices,
  value,
  onPick,
  trigger,
  defaultRow = true,
}: {
  label: string;
  choices: BotChoice[];
  value: string | null;
  onPick: (value: string | null) => void;
  trigger: ReactElement;
  /** A Default row first (nothing set); off for a choice that always has a value. */
  defaultRow?: boolean;
}) {
  const rows: BotChoice[] = defaultRow ? [{ value: BOT_DEFAULT_VALUE, label: BOT_DEFAULT_LABEL }, ...choices] : choices;
  const current = value ?? BOT_DEFAULT_VALUE;
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} aria-label={label} data-bot-choice-menu={label} className="w-[220px] max-w-[calc(100vw-24px)] p-1">
          <div className="max-h-80 overflow-y-auto overscroll-contain" style={{ maxHeight: 'min(320px, calc(var(--available-height, 100vh) - 10px))' }}>
            {rows.map((choice) => (
              <DropdownMenu.Item
                key={choice.value || '__default__'}
                data-bot-choice={choice.value || 'default'}
                onSelect={() => onPick(choice.value || null)}
                className="h-7 gap-2 rounded-lg px-2 py-0 text-[13px] leading-4 text-[var(--text-primary)] data-[highlighted]:bg-[var(--sidebar-item-hover)]"
              >
                {choice.icon}
                <span className="min-w-0 flex-1 truncate">{choice.label}</span>
                {choice.value === current ? <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : null}
              </DropdownMenu.Item>
            ))}
          </div>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
