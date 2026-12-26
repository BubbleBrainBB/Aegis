import { execFile } from 'child_process';
import { existsSync, readFileSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';
import type {
  AgentProvider,
  AgentRuntimeDirectoryReport,
  AgentRuntimeEntry,
  AgentRuntimeInstallResult,
  AgentRuntimeState,
} from '../../shared/types';
import { getClaudeRuntimeStatus, invalidateClaudeRuntimeCache } from './claude-runtime-status';
import { getCodexRuntimeStatus } from './codex-runtime-status';
import { getOpencodeRuntimeStatus } from './opencode-runtime-status';
import { getKimiRuntimeStatus } from './kimi-runtime-status';
import { getGrokRuntimeStatus } from './grok-runtime-status';
import { DEVIN_DOCS_URL, DEVIN_INSTALL_COMMAND, getDevinRuntimeStatus } from './devin-cli';
import { getMimoRuntimeStatus, MIMO_DOCS_URL } from './mimo-cli';
import { getMinimaxRuntimeStatus, MINIMAX_DOCS_URL, MINIMAX_INSTALL_COMMAND } from './minimax-cli';
import { ANTIGRAVITY_DOCS_URL, ANTIGRAVITY_INSTALL_COMMAND, getAntigravityRuntimeStatus } from './antigravity-cli';
import { resolvePiAgentDir } from './provider/pi-sdk-loader';
import { resolveBubbleHome } from './provider/bubble-sdk-loader';
import { findMachineQoderCli } from './provider/qoder-sdk-loader';
import {
  formatDeepseekProfileMissingMessage,
  hasDeepseekCredentials,
  resolveDeepseekProfileDir,
} from './deepseek-cli';

// Static per-provider metadata for the onboarding/install guidance. Install
// packages and docs are only listed where we are confident they stay correct;
// rows without one fall back to a generic "install the <cli> CLI" hint. The
// npm package doubles as the one-click install target, so the renderer only
// ever names a provider — never a command.
const PROVIDER_META: Record<
  AgentProvider,
  {
    title: string;
    npmPackage: string | null;
    docsUrl: string | null;
    /** The vendor's own installer, for the user to run in a terminal. */
    installCommand?: string;
  }
> = {
  claude: {
    title: 'Claude Code',
    npmPackage: '@anthropic-ai/claude-code',
    docsUrl: 'https://docs.anthropic.com/en/docs/claude-code/overview',
  },
  codex: {
    title: 'Codex CLI',
    npmPackage: '@openai/codex',
    docsUrl: 'https://developers.openai.com/codex/cli/',
  },
  opencode: {
    title: 'OpenCode',
    npmPackage: 'opencode-ai',
    docsUrl: 'https://opencode.ai/docs/',
  },
  kimi: {
    title: 'Kimi',
    npmPackage: null,
    docsUrl: null,
  },
  grok: {
    title: 'Grok',
    npmPackage: null,
    docsUrl: null,
  },
  pi: {
    title: 'Pi',
    npmPackage: null,
    docsUrl: null,
  },
  qoder: {
    title: 'Qoder',
    npmPackage: null,
    docsUrl: null,
  },
  bubble: {
    title: 'Bubble',
    npmPackage: null,
    docsUrl: null,
  },
  deepseek: {
    title: 'DeepSeek Harness',
    npmPackage: null,
    docsUrl: 'https://github.com/deepseek-ai/deepseek-harness',
  },
  devin: {
    title: 'Devin',
    npmPackage: null,
    docsUrl: DEVIN_DOCS_URL,
    installCommand: DEVIN_INSTALL_COMMAND,
  },
  mimo: {
    title: 'MiMo Code',
    npmPackage: null,
    docsUrl: MIMO_DOCS_URL,
  },
  minimax: {
    title: 'MiniMax Code',
    npmPackage: null,
    docsUrl: MINIMAX_DOCS_URL,
    installCommand: MINIMAX_INSTALL_COMMAND,
  },
  antigravity: {
    title: 'Antigravity',
    npmPackage: null,
    docsUrl: ANTIGRAVITY_DOCS_URL,
    installCommand: ANTIGRAVITY_INSTALL_COMMAND,
  },
};

function installCommandFor(provider: AgentProvider): string | null {
  const { npmPackage, installCommand } = PROVIDER_META[provider];
  return npmPackage ? `npm install -g ${npmPackage}` : installCommand ?? null;
}

function entry(
  provider: AgentProvider,
  state: AgentRuntimeState,
  fields: Partial<Pick<AgentRuntimeEntry, 'version' | 'summary' | 'detail' | 'loginCommand'>>
): AgentRuntimeEntry {
  const meta = PROVIDER_META[provider];
  return {
    provider,
    title: meta.title,
    state,
    version: fields.version ?? null,
    summary: fields.summary || defaultSummary(meta.title, state),
    detail: fields.detail ?? null,
    installCommand: installCommandFor(provider),
    canAutoInstall: meta.npmPackage !== null,
    loginCommand: fields.loginCommand ?? null,
    docsUrl: meta.docsUrl,
    checkedAt: Date.now(),
  };
}

function defaultSummary(title: string, state: AgentRuntimeState): string {
  switch (state) {
    case 'ready':
      return `${title} is ready.`;
    case 'login_required':
      return `${title} is installed but not signed in.`;
    case 'not_installed':
      return `${title} is not installed.`;
    default:
      return `Could not check ${title}.`;
  }
}

async function probeClaude(force: boolean): Promise<AgentRuntimeEntry> {
  if (force) {
    invalidateClaudeRuntimeCache();
  }
  const status = await getClaudeRuntimeStatus();
  const state: AgentRuntimeState =
    status.kind === 'ready'
      ? 'ready'
      : status.kind === 'login_required'
        ? 'login_required'
        : status.kind === 'install_required'
          ? 'not_installed'
          : 'error';
  return entry('claude', state, {
    version: status.cliVersion,
    summary: status.summary,
    detail: status.detail,
    loginCommand: status.loginCommand,
  });
}

async function probeCodex(): Promise<AgentRuntimeEntry> {
  const status = await getCodexRuntimeStatus();
  if (!status.cliAvailable) {
    // Distinguish "truly absent" (nothing named codex on PATH) from "present
    // but broken" (a shim ran and crashed, or the probe timed out). The latter
    // used to masquerade as "not installed" — e.g. a stale node_modules shim
    // shadowing a healthy codex further down the PATH.
    if (/spawn codex ENOENT/.test(status.cliError || '')) {
      return entry('codex', 'not_installed', {});
    }
    return entry('codex', 'error', {
      summary: 'Codex CLI was found but its app-server check failed.',
      detail: status.cliError || 'codex app-server --help did not succeed.',
    });
  }
  if (!status.ready) {
    return entry('codex', 'login_required', {
      summary: 'Codex CLI is installed but has no account configured.',
      loginCommand: 'codex login',
    });
  }
  return entry('codex', 'ready', {});
}

async function probeOpencode(): Promise<AgentRuntimeEntry> {
  const status = await getOpencodeRuntimeStatus();
  if (!status.cliAvailable) {
    return entry('opencode', 'not_installed', {});
  }
  if (!status.ready) {
    return entry('opencode', 'login_required', {
      summary: 'OpenCode is installed but has no provider configured.',
      loginCommand: 'opencode auth login',
    });
  }
  return entry('opencode', 'ready', {});
}

async function probeKimi(force = false): Promise<AgentRuntimeEntry> {
  const status = await getKimiRuntimeStatus(force);
  if (!status.cliAvailable) {
    return entry('kimi', 'not_installed', {
      detail: 'Install the Kimi CLI so `kimi` is available on PATH, then re-detect.',
    });
  }
  const state: AgentRuntimeState = status.ready
    ? 'ready'
    : status.authState === 'login_required'
      ? 'login_required'
      : 'error';
  return entry('kimi', state, {
    version: status.cliVersion,
    summary: status.summary,
    detail: status.detail,
    loginCommand: status.loginCommand,
  });
}

async function probeGrok(force = false): Promise<AgentRuntimeEntry> {
  const status = await getGrokRuntimeStatus(force);
  if (!status.cliAvailable) {
    return entry('grok', 'not_installed', {
      detail: 'Install the Grok CLI so `grok` is available on PATH, then re-detect.',
    });
  }
  const state: AgentRuntimeState = status.ready
    ? 'ready'
    : status.authState === 'login_required'
      ? 'login_required'
      : 'error';
  return entry('grok', state, {
    version: status.cliVersion,
    summary: status.summary,
    detail: status.detail,
    loginCommand: status.loginCommand,
  });
}

// The Pi SDK ships with Aegis, so "installed" is a given; readiness is about
// having at least one credential in the Pi agent directory.
async function probePi(): Promise<AgentRuntimeEntry> {
  try {
    const authPath = join(resolvePiAgentDir(), 'auth.json');
    if (existsSync(authPath)) {
      const parsed = JSON.parse(readFileSync(authPath, 'utf-8')) as Record<string, unknown>;
      if (Object.keys(parsed).some((key) => key.trim().length > 0)) {
        return entry('pi', 'ready', { summary: 'Pi is ready (bundled SDK, credentials found).' });
      }
    }
    return entry('pi', 'login_required', {
      summary: 'Pi has no credentials yet.',
      detail: 'Sign in with the Pi CLI or add a provider credential to ~/.pi/agent/auth.json.',
    });
  } catch (error) {
    return entry('pi', 'error', {
      summary: 'Could not check Pi credentials.',
      detail: error instanceof Error ? error.message : String(error),
    });
  }
}

// The Bubble SDK ships with Aegis, so "installed" is a given; readiness is
// about having at least one provider credential in Bubble's config.json.
// File-existence checks only (probePi pattern): never load the SDK here.
async function probeBubble(): Promise<AgentRuntimeEntry> {
  try {
    const configPath = join(resolveBubbleHome(), 'config.json');
    if (existsSync(configPath)) {
      const parsed = JSON.parse(readFileSync(configPath, 'utf-8')) as {
        apiKey?: unknown;
        providers?: Array<{ apiKey?: unknown }>;
      };
      const hasProviderKey =
        Array.isArray(parsed.providers) &&
        parsed.providers.some(
          (provider) => typeof provider?.apiKey === 'string' && provider.apiKey.trim().length > 0
        );
      const hasLegacyKey = typeof parsed.apiKey === 'string' && parsed.apiKey.trim().length > 0;
      if (hasProviderKey || hasLegacyKey) {
        return entry('bubble', 'ready', {
          summary: 'Bubble is ready (bundled SDK, credentials found).',
        });
      }
    }
    return entry('bubble', 'login_required', {
      summary: 'Bubble has no credentials yet.',
      detail: 'Run the Bubble CLI once in a terminal to configure a provider/API key.',
    });
  } catch (error) {
    return entry('bubble', 'error', {
      summary: 'Could not check Bubble credentials.',
      detail: error instanceof Error ? error.message : String(error),
    });
  }
}

// Qoder readiness = machine qodercli + login state. File-existence checks
// only (probePi pattern): never accountInfo() — it spawns a CLI per call.
async function probeQoder(): Promise<AgentRuntimeEntry> {
  try {
    if (!findMachineQoderCli()) {
      return entry('qoder', 'not_installed', {
        summary: 'Qoder CLI (qodercli) was not found on this machine.',
        detail: 'Install Qoder and make sure qodercli is on the PATH (or in ~/.local/bin).',
      });
    }
    const authUserPath = join(homedir(), '.qoder', '.auth', 'user');
    if (existsSync(authUserPath)) {
      return entry('qoder', 'ready', { summary: 'Qoder is ready (qodercli found, login state present).' });
    }
    return entry('qoder', 'login_required', {
      summary: 'Qoder is installed but not signed in.',
      detail: 'Run `qodercli login`, then retry.',
      loginCommand: 'qodercli login',
    });
  } catch (error) {
    return entry('qoder', 'error', {
      summary: 'Could not check Qoder status.',
      detail: error instanceof Error ? error.message : String(error),
    });
  }
}

// DeepSeek Harness readiness = an installed ACP launch profile + an API key.
// File-existence checks only (probePi pattern): never boot the server here.
async function probeDeepseek(): Promise<AgentRuntimeEntry> {
  try {
    if (!resolveDeepseekProfileDir()) {
      return entry('deepseek', 'not_installed', {
        summary: 'DeepSeek Harness runtime is missing or incomplete.',
        detail: formatDeepseekProfileMissingMessage(),
      });
    }
    if (!hasDeepseekCredentials()) {
      return entry('deepseek', 'login_required', {
        summary: 'DeepSeek Harness has no API key yet.',
        detail:
          'Add a key in Settings → Providers → DeepSeek Harness, set DEEPSEEK_API_KEY, or sign in with the DSH CLI.',
      });
    }
    return entry('deepseek', 'ready', {
      summary: 'DeepSeek Harness is ready (ACP profile + API key found).',
    });
  } catch (error) {
    return entry('deepseek', 'error', {
      summary: 'Could not check DeepSeek Harness status.',
      detail: error instanceof Error ? error.message : String(error),
    });
  }
}

async function probeDevin(force = false): Promise<AgentRuntimeEntry> {
  const status = await getDevinRuntimeStatus(force);
  if (!status.cliAvailable) {
    return entry('devin', 'not_installed', {
      detail: `Install the Devin CLI with \`${DEVIN_INSTALL_COMMAND}\`, then re-detect.`,
    });
  }
  const state: AgentRuntimeState = status.ready
    ? 'ready'
    : status.authState === 'login_required'
      ? 'login_required'
      : 'error';
  return entry('devin', state, {
    version: status.cliVersion,
    summary: status.summary,
    detail: status.detail,
    loginCommand: status.loginCommand,
  });
}

async function probeMimo(force = false): Promise<AgentRuntimeEntry> {
  const status = await getMimoRuntimeStatus(force);
  if (!status.cliAvailable) {
    return entry('mimo', 'not_installed', {
      detail: `Install MiMo Code from ${MIMO_DOCS_URL}, then re-detect.`,
    });
  }
  const state: AgentRuntimeState = status.ready
    ? 'ready'
    : status.authState === 'login_required'
      ? 'login_required'
      : 'error';
  return entry('mimo', state, {
    version: status.cliVersion,
    summary: status.summary,
    detail: status.detail,
    loginCommand: status.loginCommand,
  });
}

async function probeMinimax(force = false): Promise<AgentRuntimeEntry> {
  const status = await getMinimaxRuntimeStatus(force);
  if (!status.cliAvailable) {
    return entry('minimax', 'not_installed', {
      detail: `Install MiniMax Code with \`${MINIMAX_INSTALL_COMMAND}\`, then re-detect.`,
    });
  }
  const state: AgentRuntimeState = status.ready
    ? 'ready'
    : status.authState === 'login_required'
      ? 'login_required'
      : 'error';
  return entry('minimax', state, {
    version: status.cliVersion,
    summary: status.summary,
    detail: status.detail,
    loginCommand: status.loginCommand,
  });
}

async function probeAntigravity(force: boolean): Promise<AgentRuntimeEntry> {
  const status = await getAntigravityRuntimeStatus(force);
  if (!status.cliAvailable) {
    return entry('antigravity', 'not_installed', {
      summary: status.summary,
      detail: status.detail,
    });
  }
  const state: AgentRuntimeState = status.ready
    ? 'ready'
    : status.authState === 'login_required'
      ? 'login_required'
      : 'error';
  return entry('antigravity', state, {
    version: status.cliVersion,
    summary: status.summary,
    detail: status.detail,
    loginCommand: status.loginCommand,
  });
}

/**
 * One agent, as the directory would show it. `force` looks past what its
 * check keeps, for the agents whose check keeps anything.
 */
export function probeAgentRuntime(provider: AgentProvider, force = false): Promise<AgentRuntimeEntry> {
  switch (provider) {
    case 'claude': return probeClaude(force);
    case 'codex': return probeCodex();
    case 'opencode': return probeOpencode();
    case 'kimi': return probeKimi(force);
    case 'grok': return probeGrok(force);
    case 'pi': return probePi();
    case 'qoder': return probeQoder();
    case 'bubble': return probeBubble();
    case 'deepseek': return probeDeepseek();
    case 'devin': return probeDevin(force);
    case 'mimo': return probeMimo(force);
    case 'minimax': return probeMinimax(force);
    case 'antigravity': return probeAntigravity(force);
  }
}

/** A check that itself fails is that agent's answer, not an error of the caller. */
function failedProbe(provider: AgentProvider, error: unknown): AgentRuntimeEntry {
  return entry(provider, 'error', { detail: error instanceof Error ? error.message : String(error) });
}

/** "Check again" for one agent: looks past every cache and always answers. */
export async function checkAgentRuntime(provider: AgentProvider): Promise<AgentRuntimeEntry> {
  if (!Object.hasOwn(PROVIDER_META, provider)) throw new Error('Unknown agent.');
  try {
    return await probeAgentRuntime(provider, true);
  } catch (error) {
    return failedProbe(provider, error);
  }
}

export async function getAgentRuntimeDirectory(force = false): Promise<AgentRuntimeDirectoryReport> {
  const probes: Array<[AgentProvider, Promise<AgentRuntimeEntry>]> = [
    ['claude', probeClaude(force)],
    ['codex', probeCodex()],
    ['opencode', probeOpencode()],
    ['kimi', probeKimi()],
    ['grok', probeGrok()],
    ['pi', probePi()],
    ['qoder', probeQoder()],
    ['bubble', probeBubble()],
    ['deepseek', probeDeepseek()],
    ['devin', probeDevin()],
    ['mimo', probeMimo()],
    ['minimax', probeMinimax()],
    ['antigravity', probeAntigravity(force)],
  ];

  const entries = await Promise.all(
    probes.map(async ([provider, probe]) => {
      try {
        return await probe;
      } catch (error) {
        return failedProbe(provider, error);
      }
    })
  );

  return {
    entries,
    readyCount: entries.filter((item) => item.state === 'ready').length,
    checkedAt: Date.now(),
  };
}

const INSTALL_TIMEOUT_MS = 5 * 60 * 1000;
const inFlightInstalls = new Map<AgentProvider, Promise<AgentRuntimeInstallResult>>();

function runNpmGlobalInstall(npmPackage: string): Promise<AgentRuntimeInstallResult> {
  // Windows ships npm as npm.cmd, which only runs through a shell. The
  // arguments are fixed strings from PROVIDER_META, so the shell sees no
  // user input.
  const isWindows = process.platform === 'win32';
  return new Promise((resolve) => {
    // process.env already carries the user's login-shell PATH (see
    // ensureShellEnvironment), so this finds the same npm a terminal would.
    execFile(
      isWindows ? 'npm.cmd' : 'npm',
      ['install', '-g', npmPackage],
      { env: process.env, timeout: INSTALL_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024, shell: isWindows },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({ ok: true });
          return;
        }
        const code = (error as NodeJS.ErrnoException).code;
        // Through cmd.exe a missing npm is an exit code, not ENOENT.
        if (code === 'ENOENT' || (isWindows && /is not recognized/i.test(stderr || ''))) {
          resolve({
            ok: false,
            reason: 'npm_missing',
            message: "Node.js isn't installed, so npm can't run.",
          });
          return;
        }
        const permissionDenied = /EACCES|permission denied/i.test(`${stderr || ''}\n${stdout || ''}`);
        resolve({
          ok: false,
          reason: permissionDenied ? 'permission_denied' : 'failed',
          message: permissionDenied
            ? 'npm could not write to its global folder. Run the install command in your terminal instead.'
            : error.killed
              ? 'The install timed out. Run the install command in your terminal instead.'
              : 'The install failed. Run the install command in your terminal to see the full output.',
        });
      }
    );
  });
}

/**
 * One-click install for providers that ship as a global npm package. Callers
 * pass only the provider; the package comes from PROVIDER_META. Concurrent
 * requests for the same provider share one npm run.
 */
export function installAgentRuntime(provider: AgentProvider): Promise<AgentRuntimeInstallResult> {
  const npmPackage = PROVIDER_META[provider]?.npmPackage ?? null;
  if (!npmPackage) {
    return Promise.resolve({
      ok: false,
      reason: 'unsupported',
      message: 'This agent cannot be installed automatically.',
    });
  }

  const existing = inFlightInstalls.get(provider);
  if (existing) return existing;

  const run = runNpmGlobalInstall(npmPackage).finally(() => {
    inFlightInstalls.delete(provider);
    if (provider === 'claude') {
      invalidateClaudeRuntimeCache();
    }
  });
  inFlightInstalls.set(provider, run);
  return run;
}
