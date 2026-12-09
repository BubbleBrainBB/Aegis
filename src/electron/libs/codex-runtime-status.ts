import { execFile } from 'child_process';
import { existsSync, readFileSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';
import type { CodexRuntimeStatus } from '../../shared/types';
import { getCodexModelConfig } from './codex-settings';

const CODEX_CONFIG_PATH = join(homedir(), '.codex', 'config.toml');

function checkCodexAppServer(): Promise<{ ok: boolean; error: string | null }> {
  return new Promise((resolve) => {
    // 5s to match the Claude probe: the 2.5s budget produced false
    // "not installed" verdicts when the startup probe burst competed with
    // Vite/Electron dev spin-up for CPU.
    execFile('codex', ['app-server', '--help'], { timeout: 5000 }, (error, stdout, stderr) => {
      const output = `${stdout}\n${stderr}`;
      if (!error && output.includes('app-server')) {
        resolve({ ok: true, error: null });
        return;
      }
      // Keep the failure reason so the UI can tell "codex not found" apart
      // from "a codex shim ran and crashed" (e.g. a stale node_modules
      // install shadowing the real CLI on PATH).
      const firstStderrLine = (stderr || '').trim().split('\n')[0] || '';
      const messageLines = (error?.message || '')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .filter((line) => !line.startsWith('at '));
      const reason =
        [messageLines[0], firstStderrLine]
          .filter((part) => part && part !== 'Command failed: codex app-server --help')
          .join(' | ') || 'codex app-server --help did not succeed';
      resolve({ ok: false, error: reason });
    });
  });
}

export async function getCodexRuntimeStatus(): Promise<CodexRuntimeStatus> {
  const probe = await checkCodexAppServer();
  const cliAvailable = probe.ok;
  const configExists = existsSync(CODEX_CONFIG_PATH);
  const modelConfig = getCodexModelConfig();
  const hasModelConfig = Boolean(modelConfig.defaultModel || modelConfig.options.length > 0);

  return {
    ready: cliAvailable && (configExists || hasModelConfig),
    cliAvailable,
    cliError: cliAvailable ? null : probe.error,
    configExists,
    hasModelConfig,
    checkedAt: Date.now(),
  };
}

/**
 * Codex says it is not signed in: `codex login status` answers "Not logged
 * in", which reads the credentials wherever Codex keeps them (auth.json or
 * the keychain). The directory's check only asks whether the CLI runs and is
 * configured, so a signed-out Codex reads as ready there. A model provider
 * of its own, or a profile, in the config Codex uses brings its own key, and
 * an OPENAI_API_KEY signs it in: those, and every answer that cannot be
 * read, count as signed in.
 */
export async function codexSignedOut(): Promise<boolean> {
  if (process.env.OPENAI_API_KEY?.trim() || codexBringsOwnKey()) return false;
  const answer = await new Promise<{ code: number | null; output: string }>((resolve) => {
    execFile('codex', ['login', 'status'], { timeout: 8000 }, (error, stdout, stderr) => {
      const code = !error ? 0 : typeof error.code === 'number' ? error.code : null;
      resolve({ code, output: `${stdout}\n${stderr}` });
    });
  });
  return answer.code === 1 && /\bnot logged in\b/i.test(answer.output);
}

/** The config Codex starts with names a model provider of its own, or a profile (which may): its key is not Codex's sign-in. */
function codexBringsOwnKey(): boolean {
  const home = process.env.CODEX_HOME?.trim() || join(homedir(), '.codex');
  let config: string;
  try {
    config = readFileSync(join(home, 'config.toml'), 'utf8');
  } catch {
    return false;
  }
  // Only the top level is in force; a table further down (a profile not chosen, a provider's own settings) is not.
  const top = config.split(/^\s*\[/m)[0];
  if (/^\s*profile\s*=/m.test(top)) return true;
  const provider = /^\s*model_provider\s*=\s*["']([^"']+)["']/m.exec(top)?.[1];
  return Boolean(provider && provider.toLowerCase() !== 'openai');
}
