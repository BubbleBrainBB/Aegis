// Which agent Aegis (the main bot) runs on: picked once on its first-run
// screen, then fixed. It changes only through Settings → Bots or a failed
// turn's "Switch Aegis's agent…", both of which open the one dialog here; the
// main process has the agent it leaves write a handoff before the move.

import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { create } from 'zustand';
import { isHumanDrivenOnlyProvider } from '../../../shared/human-driven-providers';
import { MAIN_BOT_NAME } from '../../../shared/main-bot';
import type { AgentProvider } from '../../../shared/types';
import { useAgentReadiness, type AgentReadinessEntry } from '../../hooks/useAgentReadiness';
import { useAppPreferences } from '../../store/useAppPreferences';
import { useAppStore } from '../../store/useAppStore';
import { PROVIDERS } from '../../utils/provider';
import { AgentProviderLogo } from '../AgentProviderLogo';
import { BotAvatar } from '../bots/BotAvatar';
import { Check, ChevronDown, Loader2, X } from '../icons';
import * as Dialog from '../ui/dialog';

/** How many agents the first-run screen lists before "N more". */
const SETUP_LISTED = 5;

export interface MainBotAgentOption {
  provider: AgentProvider;
  label: string;
  ready: boolean;
  /** What stands in the way, in a word or two; null when it is ready. */
  status: string | null;
}

function statusOf(entry: AgentReadinessEntry | undefined): string | null {
  switch (entry?.state) {
    case undefined:
    case 'ready':
    // Not looked at yet: shown as ready, so the list does not flash disabled while it loads.
    case 'checking':
      return null;
    case 'needs_login':
      return 'Not signed in';
    case 'needs_config':
      return 'Not set up';
    case 'missing':
      return 'Not installed';
    default:
      return 'Unavailable';
  }
}

/** The agents Aegis may run on (not one only a person may drive), ready ones first. */
export function useMainBotAgentOptions(): MainBotAgentOption[] {
  const { entries } = useAgentReadiness(null, true);
  return useMemo(() => {
    const byProvider = new Map(entries.map((entry) => [entry.provider, entry]));
    const options = PROVIDERS.filter((item) => !isHumanDrivenOnlyProvider(item.id)).map((item): MainBotAgentOption => {
      const entry = byProvider.get(item.id);
      return { provider: item.id, label: item.label, ready: statusOf(entry) === null, status: statusOf(entry) };
    });
    return [...options.filter((option) => option.ready), ...options.filter((option) => !option.ready)];
  }, [entries]);
}

/** The agent Aegis runs on now: its conversation's, or the one set for it before it has one. */
export function useMainBotProvider(): AgentProvider {
  const preferred = useAppPreferences((state) => state.mainBotProvider);
  const fromSession = useAppStore((state) => (state.mainBotSessionId ? state.sessions[state.mainBotSessionId]?.provider : undefined));
  return (fromSession as AgentProvider | undefined) || preferred;
}

/** Move Aegis to another agent. Resolves true once it runs there. */
export async function switchMainBotAgent(provider: AgentProvider): Promise<boolean> {
  try {
    const result = await window.electron.setMainBotProvider(provider);
    if (!result.ok) {
      toast.error(result.error);
      return false;
    }
    if (result.session) {
      const info = result.session;
      useAppStore.setState((state) => {
        const current = state.sessions[info.id];
        return current ? { sessions: { ...state.sessions, [info.id]: { ...current, provider: info.provider, model: info.model } } } : state;
      });
    }
    return true;
  } catch (error) {
    toast.error(error instanceof Error ? error.message : `${MAIN_BOT_NAME}'s agent could not be changed.`);
    return false;
  }
}

function AgentRow({
  option,
  selected,
  current,
  onSelect,
}: {
  option: MainBotAgentOption;
  selected: boolean;
  current?: boolean;
  onSelect: () => void;
}) {
  const disabled = current || !option.ready;
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      data-main-bot-agent={option.provider}
      onClick={onSelect}
      className={`flex h-10 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] transition-colors ${
        selected
          ? 'bg-[var(--bg-tertiary)] font-medium text-[var(--text-primary)]'
          : disabled
            ? 'cursor-default text-[var(--text-muted)]'
            : 'text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]'
      }`}
    >
      <span className={`flex h-4 w-4 shrink-0 items-center justify-center ${disabled ? 'opacity-50' : ''}`}>
        <AgentProviderLogo provider={option.provider} className="h-4 w-4" />
      </span>
      <span className="min-w-0 flex-1 truncate">{option.label}</span>
      {current ? <span className="shrink-0 text-[12px] font-normal text-[var(--text-muted)]">Current</span>
        : option.status ? <span className="shrink-0 text-[12px] font-normal text-[var(--text-muted)]">{option.status}</span>
        : selected ? <Check className="h-4 w-4 shrink-0 text-[var(--text-primary)]" aria-hidden="true" /> : null}
    </button>
  );
}

/**
 * Aegis's first-run screen, in place of its empty conversation's landing:
 * pick the agent it runs on. Shown until one is picked.
 */
export function MainBotAgentSetup() {
  const options = useMainBotAgentOptions();
  const [picked, setPicked] = useState<AgentProvider | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [starting, setStarting] = useState(false);
  // Nothing is picked yet: the first agent ready on this Mac, which the list shows first.
  const selected = picked ?? options.find((option) => option.ready)?.provider ?? null;
  const selectedOption = options.find((option) => option.provider === selected);
  const listed = showAll ? options : options.slice(0, SETUP_LISTED);
  const more = options.slice(SETUP_LISTED);

  const start = async () => {
    if (!selectedOption || starting) return;
    setStarting(true);
    const ok = await switchMainBotAgent(selectedOption.provider);
    if (!ok) setStarting(false);
  };

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto px-6 py-8" data-main-bot-agent-setup>
      <div className="flex w-full max-w-[580px] flex-col gap-5">
        <div className="flex items-center gap-3.5">
          <BotAvatar shape="circle" color="black" size={44} />
          <div className="min-w-0">
            <h1 className="text-[20px] font-semibold leading-[26px] tracking-[-0.015em] text-[var(--text-primary)]">Choose {MAIN_BOT_NAME}’s agent</h1>
            <p className="mt-0.5 text-[13px] leading-5 text-[var(--text-secondary)]">
              {MAIN_BOT_NAME} coordinates tasks and bots across your projects. Pick the agent it runs on.
            </p>
          </div>
        </div>
        <div role="radiogroup" aria-label={`${MAIN_BOT_NAME}’s agent`} className="flex flex-col gap-0.5 rounded-xl border border-[var(--border)] bg-[var(--bg-primary)] p-1.5">
          {listed.map((option) => (
            <AgentRow key={option.provider} option={option} selected={option.provider === selected} onSelect={() => setPicked(option.provider)} />
          ))}
          {!showAll && more.length > 0 ? (
            <button
              type="button"
              onClick={() => setShowAll(true)}
              className="flex h-9 w-full items-center gap-2 rounded-lg px-2.5 text-[12px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-secondary)]"
            >
              <span className="flex items-center gap-1.5">
                {more.slice(0, 4).map((option) => (
                  <AgentProviderLogo key={option.provider} provider={option.provider} className="h-3.5 w-3.5" />
                ))}
              </span>
              <span className="flex-1 text-left font-medium">{more.length} more</span>
              <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
            </button>
          ) : null}
        </div>
        <div>
          <button
            type="button"
            onClick={() => void start()}
            disabled={!selectedOption || starting}
            className="inline-flex h-9 items-center gap-2 rounded-[10px] bg-[var(--text-primary)] px-4 text-[13px] font-medium text-[var(--bg-primary)] transition-opacity disabled:opacity-40"
          >
            {starting ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
            {selectedOption ? `Start with ${selectedOption.label}` : 'Start'}
          </button>
        </div>
      </div>
    </div>
  );
}

const useAgentDialog = create<{ open: boolean }>(() => ({ open: false }));

/** Open the dialog that moves Aegis to another agent. */
export function openMainBotAgentDialog(): void {
  useAgentDialog.setState({ open: true });
}

/** Mounted once at the app root. */
export function MainBotAgentDialogHost() {
  const open = useAgentDialog((state) => state.open);
  if (!open) return null;
  return <MainBotAgentDialog onClose={() => useAgentDialog.setState({ open: false })} />;
}

function MainBotAgentDialog({ onClose }: { onClose: () => void }) {
  const options = useMainBotAgentOptions();
  const current = useMainBotProvider();
  const [picked, setPicked] = useState<AgentProvider | null>(null);
  const [switching, setSwitching] = useState(false);
  const fallback = options.find((option) => option.ready && option.provider !== current);
  const selected = picked ?? fallback?.provider ?? null;
  const selectedOption = options.find((option) => option.provider === selected && option.provider !== current && option.ready);

  useEffect(() => {
    if (picked && !options.some((option) => option.provider === picked && option.ready && option.provider !== current)) setPicked(null);
  }, [current, options, picked]);

  const confirm = async () => {
    if (!selectedOption || switching) return;
    setSwitching(true);
    const ok = await switchMainBotAgent(selectedOption.provider);
    setSwitching(false);
    if (ok) onClose();
  };

  return (
    <Dialog.Root open onOpenChange={(next) => { if (!next && !switching) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[200] bg-black/25 backdrop-blur-[2px]" />
        <Dialog.Content
          data-main-bot-agent-dialog
          className="fixed left-1/2 top-1/2 z-[201] flex max-h-[calc(100vh-4rem)] w-[400px] max-w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-[14px] border border-[var(--popover-border)] bg-[var(--popover-bg)] shadow-[var(--popover-shadow-lg)] outline-none"
        >
          <div className="flex h-[52px] shrink-0 items-center justify-between pl-5 pr-3">
            <Dialog.Title className="text-[15px] font-semibold text-[var(--text-primary)]">Change {MAIN_BOT_NAME}’s agent</Dialog.Title>
            <Dialog.Close
              disabled={switching}
              className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40"
              aria-label="Close"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Dialog.Close>
          </div>
          <div role="radiogroup" aria-label={`${MAIN_BOT_NAME}’s agent`} className="flex min-h-0 flex-col gap-0.5 overflow-y-auto px-3">
            {options.map((option) => (
              <AgentRow
                key={option.provider}
                option={option}
                current={option.provider === current}
                selected={option.provider === selectedOption?.provider}
                onSelect={() => setPicked(option.provider)}
              />
            ))}
          </div>
          <div className="flex shrink-0 items-center justify-end gap-2 px-5 py-4">
            <button
              type="button"
              onClick={onClose}
              disabled={switching}
              className="h-8 rounded-lg border border-[var(--border)] px-3 text-[13px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-secondary)] disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void confirm()}
              disabled={!selectedOption || switching}
              data-main-bot-agent-switch
              className="inline-flex h-8 items-center gap-2 rounded-lg bg-[var(--text-primary)] px-3 text-[13px] font-medium text-[var(--bg-primary)] transition-opacity disabled:opacity-40"
            >
              {switching ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
              {switching ? 'Handing off…' : selectedOption ? `Switch to ${selectedOption.label}` : 'Switch'}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Under a failed turn of Aegis's: its agent may be out of quota, signed out, or not start. */
export function MainBotSwitchAgentButton() {
  return (
    <button
      type="button"
      onClick={openMainBotAgentDialog}
      data-main-bot-switch-agent
      className="mt-2 h-7 rounded-lg border border-[var(--border)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-secondary)]"
    >
      Switch {MAIN_BOT_NAME}’s agent…
    </button>
  );
}
