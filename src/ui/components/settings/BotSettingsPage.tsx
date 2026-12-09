import { useState } from 'react';
import type { BotInfo } from '../../../shared/bots';
import type { AgentProvider } from '../../../shared/types';
import { useAppStore } from '../../store/useAppStore';
import { useBotStore } from '../../store/useBotStore';
import { PROVIDERS } from '../../utils/provider';
import { openTask } from '../../utils/task-state';
import { AgentProviderLogo } from '../AgentProviderLogo';
import { BotAvatar } from '../bots/BotAvatar';
import { BotChoiceMenu, levelMenuChoices, useBotModelChoices, useEffortDraft } from '../bots/BotModelChoices';
import { Check, ChevronDown, ChevronRight, Lock, MessageSquare } from '../icons';
import { SettingsGroup, SettingsRow } from './SettingsPrimitives';

/** The Settings select, as Settings → General draws its pickers (ApplicationDestinationSelect). */
const TRIGGER =
  'inline-flex h-7 max-w-[240px] min-w-0 items-center gap-1.5 rounded-[10px] border border-[var(--border)] bg-transparent px-3 text-[13px] leading-4 text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-secondary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] data-[popup-open]:bg-[var(--bg-secondary)] disabled:opacity-50';

function labelOf(provider: AgentProvider): string {
  return PROVIDERS.find((item) => item.id === provider)?.label ?? provider;
}

/**
 * Settings → Bots → a bot: the agent it runs on (its for good), and the model
 * and reasoning level its new tasks run on, saved here without a word to the
 * bot. Tasks already running keep what they started with.
 */
export function BotSettingsPage({ bot, onBack }: { bot: BotInfo; onBack: () => void }) {
  const session = useAppStore((state) => state.sessions[bot.sessionId]);
  const provider = (session?.provider ?? 'claude') as AgentProvider;
  // None set yet: its tasks take its conversation's model, so that is what it runs on now.
  const savedModel = bot.defaultModel != null ? bot.defaultModel || null : session?.model || null;
  const savedEffort = bot.defaultEffort ?? null;
  const [model, setModel] = useState<string | null>(savedModel);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Default here is the agent's own model: its levels are that model's.
  const choices = useBotModelChoices(provider, model, 'agent');
  // The level shown is the one saved: Default for a model that does not take it, or until a new model's levels confirm it.
  const { shown: keptEffort, setEffort } = useEffortDraft(choices, model, { effort: savedEffort, model: savedModel });
  const levelChoices = levelMenuChoices(choices, keptEffort);
  const dirty = model !== savedModel || keptEffort !== savedEffort;

  const pickModel = (next: string | null) => {
    setModel(next);
    setSaved(false);
    setError(null);
  };
  const pickEffort = (next: string | null) => {
    setEffort(next, model);
    setSaved(false);
    setError(null);
  };
  const cancel = () => {
    setModel(savedModel);
    setEffort(savedEffort, savedModel);
    setError(null);
  };
  const save = async () => {
    if (!dirty || saving) return;
    setSaving(true);
    setError(null);
    try {
      // Default keeps nothing for the model: the agent's own, '' as it is kept.
      const submitted = keptEffort;
      const result = await useBotStore.getState().setDefaults(bot.id, { model: model ?? '', effort: submitted });
      if (result.ok) {
        // The form is what was saved: a level held back while this model's levels loaded does not come back over it.
        setEffort(submitted, model);
        setSaved(true);
      }
      else setError(result.error);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setSaving(false);
    }
  };

  const runsOn = [model ? choices.modelLabel(model) : `${labelOf(provider)}'s default model`, keptEffort ? choices.effortLabel(keptEffort) : null].filter(Boolean).join(' · ');

  return (
    <div className="space-y-8" data-bot-settings={bot.id}>
      <div className="space-y-4">
        <nav className="flex items-center gap-1.5 text-[13px] text-[var(--text-muted)]" aria-label="Breadcrumb">
          <button type="button" onClick={onBack} className="rounded-md px-1 transition-colors hover:text-[var(--text-primary)]" data-bot-settings-back>
            Bots
          </button>
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="text-[var(--text-primary)]">{bot.name}</span>
        </nav>
        <div className="flex items-center gap-3">
          <BotAvatar shape={bot.avatarShape} color={bot.avatarColor} size={40} />
          <h1 className="text-[24px] font-semibold leading-tight text-[var(--text-primary)]">{bot.name}</h1>
          {bot.role ? <span className="min-w-0 flex-1 truncate text-[15px] text-[var(--text-muted)]">{bot.role}</span> : <span className="flex-1" />}
          <button
            type="button"
            onClick={() => openTask(bot.sessionId)}
            data-bot-open-conversation
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] px-3 text-[13px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-secondary)]"
          >
            <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
            Open conversation
          </button>
        </div>
      </div>

      <section data-settings-label="Runs on" className="space-y-3">
        <SettingsGroup title="Runs on">
          <SettingsRow variant="card" label="Agent">
            <span className="flex items-center gap-2 text-[13px] text-[var(--text-primary)]" data-bot-settings-agent={provider}>
              <Lock className="h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
              <AgentProviderLogo provider={provider} className="h-3.5 w-3.5" />
              {labelOf(provider)}
            </span>
          </SettingsRow>
          <SettingsRow variant="card" label="Model">
            <BotChoiceMenu
              label="Model"
              choices={choices.modelsWith(model)}
              value={model}
              onPick={pickModel}
              trigger={
                <button type="button" className={TRIGGER} disabled={saving} data-bot-settings-model>
                  <span className="truncate">{choices.modelLabel(model)}</span>
                  <ChevronDown aria-hidden="true" className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                </button>
              }
            />
          </SettingsRow>
          <SettingsRow variant="card" label="Reasoning effort">
            {levelChoices.length > 0 ? (
              <BotChoiceMenu
                label="Reasoning effort"
                choices={levelChoices}
                value={keptEffort}
                onPick={pickEffort}
                trigger={
                  <button type="button" className={TRIGGER} disabled={saving} data-bot-settings-effort>
                    <span className="truncate">{choices.effortLabel(keptEffort)}</span>
                    <ChevronDown aria-hidden="true" className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                  </button>
                }
              />
            ) : (
              <span className="text-[13px] text-[var(--text-muted)]" data-bot-settings-effort="none">Default</span>
            )}
          </SettingsRow>
        </SettingsGroup>
        {error ? <div role="alert" className="text-[12px] leading-[18px] text-[var(--error)]">{error}</div> : null}
        <div className="flex items-center justify-end gap-2" data-bot-settings-actions>
          {saved && !dirty ? (
            <span className="flex items-center gap-2 text-[13px] text-[var(--text-primary)]" data-bot-settings-saved>
              <Check className="h-3.5 w-3.5 text-[var(--success)]" aria-hidden="true" />
              <span>
                Saved. {bot.name}’s new tasks run on <span className="font-medium">{runsOn}</span>
              </span>
            </span>
          ) : (
            <>
              <button type="button" className="settings-button" disabled={!dirty || saving} onClick={cancel} data-bot-settings-cancel>
                Cancel
              </button>
              <button type="button" className="settings-primary-button" disabled={!dirty || saving} onClick={() => void save()} data-bot-settings-save>
                {saving ? 'Saving…' : 'Save changes'}
              </button>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
