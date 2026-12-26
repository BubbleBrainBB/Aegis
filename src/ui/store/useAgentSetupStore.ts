import { create } from 'zustand';
import { publishAgentRuntimeEntry } from '../hooks/useAgentReadiness';
import type { AgentProvider, AgentRuntimeEntry } from '../types';

export type AgentSetupStep = 'install' | 'check';

export interface AgentSetupFailure {
  step: AgentSetupStep;
  message: string;
  /** False when the install command cannot help either: there is no npm to run it. */
  offerCommand: boolean;
  at: number;
}

interface AgentSetupState {
  busy: Partial<Record<AgentProvider, AgentSetupStep>>;
  /** Why the last install or check of an agent failed, until its next answer. */
  failures: Partial<Record<AgentProvider, AgentSetupFailure>>;
  /** Both resolve to whether the agent answered without a failure. */
  install: (entry: AgentRuntimeEntry) => Promise<boolean>;
  check: (provider: AgentProvider) => Promise<boolean>;
  /** Re-read an agent after its settings changed, without showing it as a check. */
  refresh: (provider: AgentProvider) => Promise<void>;
}

const messageOf = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);

/**
 * Installs and checks of agents. Kept outside the Providers page, so an
 * install goes on, and its result is there, when the page is left and opened
 * again.
 */
export const useAgentSetupStore = create<AgentSetupState>((set, get) => {
  const begin = (provider: AgentProvider, step: AgentSetupStep) => set((state) => ({ busy: { ...state.busy, [provider]: step } }));
  // The failure stays until the new answer is in, so a retry leaves the row as it is.
  const settle = (provider: AgentProvider, failed?: Omit<AgentSetupFailure, 'at'>) => {
    const failure = failed && { ...failed, at: Date.now() };
    set((state) => ({
      busy: { ...state.busy, [provider]: undefined },
      failures: { ...state.failures, [provider]: failure },
    }));
    return !failure;
  };
  const probe = async (provider: AgentProvider): Promise<AgentRuntimeEntry> => {
    const entry = await window.electron.checkAgentRuntime(provider);
    publishAgentRuntimeEntry(entry);
    return entry;
  };

  return {
    busy: {},
    failures: {},

    install: async (entry) => {
      const { provider, title } = entry;
      if (get().busy[provider]) return true;
      begin(provider, 'install');
      try {
        const result = await window.electron.installAgentRuntime(provider);
        if (!result.ok) {
          return settle(provider, { step: 'install', message: result.message, offerCommand: result.reason !== 'npm_missing' });
        }
        const installed = await probe(provider);
        if (installed.state === 'not_installed') {
          return settle(provider, { step: 'install', message: `npm finished, but Aegis can't find ${title}.`, offerCommand: true });
        }
        return settle(provider) && installed.state !== 'error';
      } catch (error) {
        return settle(provider, { step: 'install', message: messageOf(error, 'The install failed.'), offerCommand: true });
      }
    },

    check: async (provider) => {
      if (get().busy[provider]) return true;
      begin(provider, 'check');
      const before = get().failures[provider];
      try {
        const entry = await probe(provider);
        // Still missing after a failed install: that failure is still the reason.
        const failure = before?.step === 'install' && entry.state === 'not_installed' ? before : undefined;
        return settle(provider, failure) && entry.state !== 'error';
      } catch (error) {
        return settle(provider, before?.step === 'install' ? before : { step: 'check', message: messageOf(error, 'The check failed.'), offerCommand: true });
      }
    },

    refresh: async (provider) => {
      try {
        await probe(provider);
        set((state) => ({ failures: { ...state.failures, [provider]: undefined } }));
      } catch {
        // The row keeps what it shows; its own "Check again" reports failures.
      }
    },
  };
});
