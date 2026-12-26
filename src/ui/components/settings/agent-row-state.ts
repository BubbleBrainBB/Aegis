import type { AgentProvider, AgentRuntimeEntry } from '../../types';
import type { AgentSetupFailure, AgentSetupStep } from '../../store/useAgentSetupStore';

/** Agents with settings of their own, and the button that opens them once ready. */
const CONFIG_LABELS: Partial<Record<AgentProvider, string>> = {
  bubble: 'Model providers',
  deepseek: 'API key',
  antigravity: 'Setup',
};

/** What one row of Settings → Providers says and offers. */
export interface AgentRowState {
  status: string;
  tone: 'ready' | 'plain' | 'warn';
  /** The row's one button: it installs, or opens the row. */
  action: { label: string; does: 'install' | 'open'; quiet: boolean; chevron: boolean } | null;
  error: { message: string; detail: string | null; retry: AgentSetupStep } | null;
  /** For the user's own terminal. */
  command: string | null;
  /** Said instead, when there is no command to give. */
  note: string | null;
  docsUrl: string | null;
}

export function agentRowState(
  { id, label }: { id: AgentProvider; label: string },
  { entry, busy, failure, directoryFailed }: {
    entry?: AgentRuntimeEntry;
    busy?: AgentSetupStep;
    failure?: AgentSetupFailure;
    /** The directory could not be read, so no entry is on its way. */
    directoryFailed: boolean;
  }
): AgentRowState {
  const config = CONFIG_LABELS[id];
  const open = (text: string, quiet = false, chevron = quiet) => ({ label: text, does: 'open' as const, quiet, chevron });
  const progress = busy && { status: busy === 'install' ? 'Installing…' : 'Checking…', tone: 'plain' as const };

  const checkFailed = (message: string, detail: string | null): AgentRowState => ({
    status: 'Check failed',
    tone: 'warn',
    action: open('Details', false, true),
    error: { message, detail, retry: 'check' },
    command: entry?.loginCommand ?? null,
    note: null,
    docsUrl: entry?.docsUrl ?? null,
    ...progress,
  });

  // A later directory report replaces a check that got no answer.
  if (failure?.step === 'check' && !(entry && entry.checkedAt > failure.at)) {
    return checkFailed(`Could not check ${label}.`, failure.message);
  }
  if (!entry) {
    if (directoryFailed) return checkFailed(`Could not check ${label}.`, null);
    return {
      status: 'Checking…', tone: 'plain', action: config ? open(config, true) : null,
      error: null, command: null, note: null, docsUrl: null,
    };
  }

  switch (entry.state) {
    case 'ready':
      return {
        status: 'Ready', tone: 'ready', action: config ? open(config, true) : null,
        error: null, command: null, note: null, docsUrl: null, ...progress,
      };

    case 'login_required': {
      // Bubble and DeepSeek Harness take a key right in the row.
      const takesKey = id === 'bubble' || id === 'deepseek';
      return {
        status: takesKey ? 'No API key' : 'Not signed in',
        tone: 'warn',
        action: open(takesKey ? 'Add key' : 'Sign in'),
        error: null,
        command: takesKey ? null : entry.loginCommand,
        note: takesKey || entry.loginCommand ? null : entry.detail || entry.summary,
        docsUrl: null,
        ...progress,
      };
    }

    case 'not_installed': {
      if (failure?.step === 'install') {
        return {
          status: 'Install failed',
          tone: 'warn',
          action: open('Details', false, true),
          error: { message: failure.message, detail: null, retry: 'install' },
          command: failure.offerCommand ? entry.installCommand : null,
          note: null,
          docsUrl: entry.docsUrl,
          ...progress,
        };
      }
      return {
        status: 'Not installed',
        tone: 'plain',
        action: !entry.canAutoInstall ? open('Set up')
          : busy ? null : { label: 'Install', does: 'install', quiet: false, chevron: false },
        error: null,
        command: entry.installCommand,
        note: entry.installCommand ? null : entry.detail || entry.summary,
        docsUrl: entry.docsUrl,
        ...progress,
      };
    }

    default:
      return checkFailed(entry.summary, entry.detail === entry.summary ? null : entry.detail);
  }
}
