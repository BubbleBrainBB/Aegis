import { useEffect, useState } from 'react';
import { MAIN_BOT_NAME, MAIN_BOT_TEAM_ROLE } from '../../../shared/main-bot';
import type { AgentProvider } from '../../../shared/types';
import { subscribeAppPreferences } from '../../store/useAppPreferences';
import { useAppStore } from '../../store/useAppStore';
import { ensureBotsLoaded, useBotStore } from '../../store/useBotStore';
import { PROVIDERS } from '../../utils/provider';
import { AgentProviderLogo } from '../AgentProviderLogo';
import { BotAvatar } from '../bots/BotAvatar';
import { openCreateBotDialog } from '../bots/BotDialog';
import { ChevronRight, Lock, Plus } from '../icons';
import { openMainBotAgentDialog, useMainBotProvider } from '../main-bot/MainBotAgent';
import { BotSettingsPage } from './BotSettingsPage';
import { SettingsGroup, SettingsRow } from './SettingsPrimitives';

function labelOf(provider: AgentProvider): string {
  return PROVIDERS.find((item) => item.id === provider)?.label ?? provider;
}

/** Settings → Bots: the agent Aegis runs on, and the person's bots. */
export function BotsSettingsContent() {
  useEffect(() => subscribeAppPreferences(), []);
  useEffect(() => ensureBotsLoaded(), []);
  const provider = useMainBotProvider();
  const bots = useBotStore((state) => state.bots);
  const sessions = useAppStore((state) => state.sessions);
  // A bot's row opens its own page here; its conversation is one click further.
  const [openBotId, setOpenBotId] = useState<string | null>(null);
  const openBot = openBotId ? bots.find((bot) => bot.id === openBotId) : undefined;
  if (openBot) return <BotSettingsPage key={openBot.id} bot={openBot} onBack={() => setOpenBotId(null)} />;

  return (
    <div className="space-y-8">
      <section data-settings-label={MAIN_BOT_NAME}>
        <div className="settings-group-heading mb-3 flex items-center gap-2">
          <BotAvatar shape="circle" color="black" size={18} />
          <h2 className="text-[13px] font-medium text-[var(--text-primary)]">{MAIN_BOT_NAME}</h2>
          <span className="text-[13px] text-[var(--text-muted)]">{MAIN_BOT_TEAM_ROLE}</span>
        </div>
        <SettingsGroup>
          <SettingsRow variant="card" label="Agent">
            <div className="flex items-center gap-3">
              <span className="flex items-center gap-2 text-[13px] text-[var(--text-primary)]" data-main-bot-agent-value={provider}>
                <Lock className="h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
                <AgentProviderLogo provider={provider} className="h-3.5 w-3.5" />
                {labelOf(provider)}
              </span>
              <button
                type="button"
                onClick={openMainBotAgentDialog}
                data-main-bot-agent-change
                className="h-8 rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] px-3 text-[13px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-secondary)]"
              >
                Change…
              </button>
            </div>
          </SettingsRow>
        </SettingsGroup>
      </section>

      <section data-settings-label="Your bots">
        <div className="settings-group-heading mb-3 flex items-center justify-between">
          <h2 className="text-[13px] font-medium text-[var(--text-primary)]">Your bots</h2>
          <button
            type="button"
            onClick={() => openCreateBotDialog()}
            className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[13px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)]"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            New bot
          </button>
        </div>
        {bots.length > 0 ? (
          <SettingsGroup>
            {bots.map((bot) => {
              const agent = sessions[bot.sessionId]?.provider as AgentProvider | undefined;
              return (
                <button
                  key={bot.id}
                  type="button"
                  data-settings-bot={bot.id}
                  onClick={() => setOpenBotId(bot.id)}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--bg-secondary)]"
                >
                  <BotAvatar shape={bot.avatarShape} color={bot.avatarColor} size={22} />
                  <span className="text-[13px] font-medium text-[var(--text-primary)]">{bot.name}</span>
                  <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--text-muted)]">{bot.role}</span>
                  {agent ? (
                    <span className="flex shrink-0 items-center gap-2 text-[13px] text-[var(--text-secondary)]">
                      <AgentProviderLogo provider={agent} className="h-3.5 w-3.5" />
                      {labelOf(agent)}
                    </span>
                  ) : null}
                  <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                </button>
              );
            })}
          </SettingsGroup>
        ) : null}
      </section>
    </div>
  );
}
