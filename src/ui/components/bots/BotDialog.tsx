import { useState } from 'react';
import { toast } from 'sonner';
import { create } from 'zustand';
import {
  BOT_AVATAR_COLOR_VALUES,
  BOT_AVATAR_COLORS,
  BOT_AVATAR_SHAPES,
  BOT_LIMITS,
  defaultBotAvatar,
  type BotAvatarColor,
  type BotAvatarShape,
  type BotInfo,
} from '../../../shared/bots';
import { useAppStore } from '../../store/useAppStore';
import { useBotStore } from '../../store/useBotStore';
import type { AgentProvider } from '../../types';
import { loadPreferredProvider, PROVIDERS } from '../../utils/provider';
import { openTask } from '../../utils/task-state';
import { AgentProviderLogo } from '../AgentProviderLogo';
import { Bot, ChevronDown, Folder, Lock } from '../icons';
import * as Dialog from '../ui/dialog';
import { BotAvatar, BotShapeIcon } from './BotAvatar';
import { BotChoiceMenu, levelMenuChoices, useBotModelChoices, useEffortDraft } from './BotModelChoices';

type Request =
  | { id: number; kind: 'create' }
  | { id: number; kind: 'make'; sessionId: string; title: string; agent: string }
  | { id: number; kind: 'edit'; bot: BotInfo };

let nextId = 0;
const useRequest = create<{ request: Request | null }>(() => ({ request: null }));

/** Ask who a new bot is and which agent it runs on, then make it: it greets the person in a conversation of its own. */
export function openCreateBotDialog(): void {
  useRequest.setState({ request: { id: ++nextId, kind: 'create' } });
}

/** Ask what a conversation should be called and look like as a bot, then make it one. */
export function openMakeBotDialog(session: { id: string; title: string }, agent: string): void {
  useRequest.setState({ request: { id: ++nextId, kind: 'make', sessionId: session.id, title: session.title, agent } });
}

export function openEditBotDialog(bot: BotInfo): void {
  useRequest.setState({ request: { id: ++nextId, kind: 'edit', bot } });
}

export function BotDialogHost() {
  const request = useRequest((state) => state.request);
  return request ? <BotDialog key={request.id} request={request} /> : null;
}

const close = () => useRequest.setState({ request: null });
const INPUT = 'w-full rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] px-3 py-2 text-[13px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]';
const LABEL = 'text-[12px] font-medium text-[var(--text-secondary)]';
/** One row of the Runs on group: the label left, the value and a chevron right. */
const ROW = 'flex h-10 w-full items-center gap-3 border-t border-[var(--border)] px-3 text-left text-[13px] outline-none first:border-t-0 transition-colors hover:bg-[var(--sidebar-item-hover)] focus-visible:bg-[var(--sidebar-item-hover)] data-[popup-open]:bg-[var(--sidebar-item-hover)] disabled:cursor-default disabled:hover:bg-transparent';
const ROW_LABEL = 'min-w-0 flex-1 text-[var(--text-primary)]';
const ROW_VALUE = 'flex min-w-0 items-center gap-1.5 text-[var(--text-secondary)]';

function BotDialog({ request }: { request: Request }) {
  const editing = request.kind === 'edit' ? request.bot : null;
  // A conversation's title is often a task, not a name: the person names the bot.
  const [name, setName] = useState(editing?.name ?? '');
  const [role, setRole] = useState(editing?.role ?? '');
  const [instructions, setInstructions] = useState(editing?.instructions ?? '');
  // The agent is the bot's for good, so the person picks it when they make the bot.
  const [provider, setProvider] = useState<AgentProvider>(() => loadPreferredProvider());
  // What its tasks run on; Default (null) leaves it to the composer's choice for that agent, as before.
  const [defaultModel, setDefaultModel] = useState<string | null>(null);
  // Default starts its conversation on the composer's pick: its levels are that model's.
  const choices = useBotModelChoices(provider, defaultModel, 'composer');
  // The level shown is the one sent: Default for a model that does not take it, or until a new model's levels confirm it.
  const { shown: keptEffort, setEffort } = useEffortDraft(choices, defaultModel, { effort: null, model: null });
  const levelChoices = levelMenuChoices(choices, keptEffort);
  const [shape, setShape] = useState<BotAvatarShape | null>(editing?.avatarShape ?? null);
  const [color, setColor] = useState<BotAvatarColor | null>(editing?.avatarColor ?? null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Until one is picked, the face follows the name.
  const fallback = defaultBotAvatar(name || (request.kind === 'make' ? request.title : ''));
  const look = { shape: shape ?? fallback.shape, color: color ?? fallback.color };

  const submit = async () => {
    if (!name.trim() || saving) return;
    setSaving(true);
    setError(null);
    const draft = { name, role, instructions, avatarShape: look.shape, avatarColor: look.color };
    try {
      if (request.kind === 'create') {
        // A level picked on Default is for the model Default starts on now: that model is kept with it
        // (Claude's levels are the same on every model, so its Default stays the composer's).
        const effort = keptEffort;
        const model = defaultModel ?? (effort && provider !== 'claude' ? (choices.runsOn ?? '') : null);
        const created = await useBotStore.getState().create({ ...draft, provider, defaultModel: model, defaultEffort: effort });
        if (!created.ok) {
          setError(created.error);
          return;
        }
        // It says hello itself, in its own conversation.
        openTask(created.bot.sessionId);
        if (!created.started) toast.error(`${created.bot.name} was made, but its agent could not start. Write to it to try again.`);
        close();
        return;
      }
      const result = editing ? await useBotStore.getState().update(editing.id, draft) : await useBotStore.getState().make((request as Extract<Request, { kind: 'make' }>).sessionId, draft);
      if (result.ok) {
        // The conversation goes by the bot's name everywhere it is listed.
        const session = useAppStore.getState().sessions[result.bot.sessionId];
        if (session && session.title !== result.bot.name) await useAppStore.getState().renameSession(result.bot.sessionId, result.bot.name).catch(() => undefined);
        if (!editing) toast.success(`${result.bot.name} is a bot now.`);
        close();
      } else setError(result.error);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) close(); }}>
      <Dialog.Portal>
        <Dialog.Overlay data-environment-hub-layer className="fixed inset-0 z-[200] bg-black/25" />
        <Dialog.Content
          data-environment-hub-layer
          data-bot-dialog={request.kind}
          className="fixed left-1/2 top-1/2 z-[201] w-[440px] max-w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 rounded-[18px] border border-[var(--popover-border)] bg-[var(--popover-bg)] p-6 shadow-[var(--popover-shadow-lg)] outline-none"
        >
          <form className="flex flex-col gap-4" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
            <div className="flex flex-col gap-1.5">
              <Dialog.Title className="text-[17px] font-semibold text-[var(--text-primary)]">{editing ? 'Edit bot' : request.kind === 'create' ? 'New bot' : 'Make this a bot'}</Dialog.Title>
              {request.kind !== 'make' ? null : (
                <Dialog.Description className="text-[13px] leading-5 text-[var(--text-secondary)]">
                  This conversation stays as it is and moves to Bots in the sidebar. You can undo this later.
                </Dialog.Description>
              )}
            </div>
            <div className="flex items-center gap-4" data-bot-look>
              <BotAvatar shape={look.shape} color={look.color} size={52} />
              <div className="flex min-w-0 flex-col gap-2.5">
                <div className="flex flex-wrap items-center gap-2.5" role="radiogroup" aria-label="Shape">
                  {BOT_AVATAR_SHAPES.map((option) => (
                    <button
                      key={option}
                      type="button"
                      role="radio"
                      aria-checked={look.shape === option}
                      aria-label={option}
                      title={option}
                      onClick={() => setShape(option)}
                      className={`h-5 w-5 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--popover-bg)] ${look.shape === option ? 'text-[var(--text-primary)]' : 'text-[color-mix(in_srgb,var(--text-primary)_18%,transparent)] hover:text-[color-mix(in_srgb,var(--text-primary)_32%,transparent)]'}`}
                    >
                      <BotShapeIcon shape={option} />
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-2.5" role="radiogroup" aria-label="Color">
                  {BOT_AVATAR_COLORS.map((option) => (
                    <button
                      key={option}
                      type="button"
                      role="radio"
                      aria-checked={look.color === option}
                      aria-label={option}
                      title={option}
                      onClick={() => setColor(option)}
                      className="h-4 w-4 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--popover-bg)]"
                      style={{
                        background: BOT_AVATAR_COLOR_VALUES[option],
                        boxShadow: look.color === option ? `0 0 0 2px var(--popover-bg), 0 0 0 3.5px ${BOT_AVATAR_COLOR_VALUES[option]}` : undefined,
                      }}
                    />
                  ))}
                </div>
              </div>
            </div>
            <label className="flex flex-col gap-1.5">
              <span className={LABEL}>Name</span>
              <input
                autoFocus
                value={name}
                maxLength={BOT_LIMITS.name}
                placeholder="Ada"
                onChange={(event) => { setName(event.target.value); setError(null); }}
                onKeyDown={(event) => { if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault(); }}
                className={INPUT}
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className={LABEL}>Role</span>
              <input
                value={role}
                maxLength={BOT_LIMITS.role}
                placeholder="Developer"
                data-bot-role-input
                onChange={(event) => setRole(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault(); }}
                className={INPUT}
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className={LABEL}>What is it for?</span>
              <textarea
                value={instructions}
                maxLength={BOT_LIMITS.instructions}
                rows={4}
                placeholder="Fix bugs and build features. Run the tests before saying something is done. Ask before pushing."
                data-bot-instructions-input
                onChange={(event) => setInstructions(event.target.value)}
                className={`${INPUT} min-h-[88px] resize-y leading-5`}
              />
            </label>
            {request.kind !== 'create' ? null : (
              <div className="flex flex-col overflow-hidden rounded-lg border border-[var(--border)]" data-bot-defaults>
                <BotChoiceMenu
                  label="Runs on"
                  defaultRow={false}
                  choices={PROVIDERS.map((item) => ({ value: item.id, label: item.label, icon: <AgentProviderLogo provider={item.id} className="h-3.5 w-3.5 shrink-0" /> }))}
                  value={provider}
                  onPick={(next) => {
                    if (!next || next === provider) return;
                    // Another agent has models and levels of its own.
                    setProvider(next as AgentProvider);
                    setDefaultModel(null);
                    setEffort(null, null);
                  }}
                  trigger={
                    <button type="button" className={ROW} disabled={saving} data-bot-agent>
                      <span className={ROW_LABEL}>Runs on</span>
                      <span className={ROW_VALUE}>
                        <AgentProviderLogo provider={provider} className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{PROVIDERS.find((item) => item.id === provider)?.label ?? provider}</span>
                        <ChevronDown aria-hidden="true" className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                      </span>
                    </button>
                  }
                />
                <BotChoiceMenu
                  label="Model"
                  choices={choices.modelsWith(defaultModel)}
                  value={defaultModel}
                  onPick={setDefaultModel}
                  trigger={
                    <button type="button" className={ROW} disabled={saving} data-bot-default-model>
                      <span className={ROW_LABEL}>Model</span>
                      <span className={ROW_VALUE}>
                        <span className="truncate">{choices.modelLabel(defaultModel)}</span>
                        <ChevronDown aria-hidden="true" className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                      </span>
                    </button>
                  }
                />
                {levelChoices.length > 0 ? (
                  <BotChoiceMenu
                    label="Reasoning effort"
                    choices={levelChoices}
                    value={keptEffort}
                    onPick={(next) => setEffort(next, defaultModel)}
                    trigger={
                      <button type="button" className={ROW} disabled={saving} data-bot-default-effort>
                        <span className={ROW_LABEL}>Reasoning effort</span>
                        <span className={ROW_VALUE}>
                          <span className="truncate">{choices.effortLabel(keptEffort)}</span>
                          <ChevronDown aria-hidden="true" className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                        </span>
                      </button>
                    }
                  />
                ) : (
                  // A model without levels: the agent decides, and there is nothing to pick.
                  <div className={`${ROW} cursor-default hover:bg-transparent`} data-bot-default-effort="none">
                    <span className={ROW_LABEL}>Reasoning effort</span>
                    <span className="text-[var(--text-muted)]">Default</span>
                  </div>
                )}
              </div>
            )}
            {request.kind !== 'make' ? null : (
              <div className="flex flex-col gap-1.5 rounded-[10px] bg-[var(--sidebar-item-hover)] px-3 py-2.5 text-[12px] leading-[18px] text-[var(--text-secondary)]" data-bot-facts>
                <div className="flex gap-2"><Bot className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" /><span>Runs on {request.agent}, as this conversation does now, and works where it works now.</span></div>
                <div className="flex gap-2"><Folder className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" /><span>Gets a folder of its own for its notes.</span></div>
                <div className="flex gap-2"><Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" /><span>Its notes are kept by Aegis. Your {request.agent} settings are not changed.</span></div>
              </div>
            )}
            {error ? <div role="alert" className="text-[12px] leading-[18px] text-[var(--error)]">{error}</div> : null}
            <div className="flex justify-end gap-2 text-[13px]">
              <button type="button" onClick={close} className="rounded-lg px-4 py-2 text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)]">Cancel</button>
              <button type="submit" disabled={!name.trim() || saving} className="rounded-lg bg-[var(--accent)] px-4 py-2 text-white disabled:opacity-50">{editing ? 'Save' : request.kind === 'create' ? 'Create bot' : 'Make bot'}</button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
