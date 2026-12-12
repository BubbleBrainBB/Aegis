import { existsSync, readFileSync, writeFileSync, rmSync, mkdirSync, chmodSync } from 'fs';
import { homedir } from 'os';
import path from 'path';
import { safeStorage } from 'electron';
import { parseDocument } from 'yaml';
import type {
  DeepseekAgentPreset,
  DeepseekModelConfig,
  DeepseekPermissionMode,
  DeepseekReasoningEffort,
} from '../../shared/types';

/**
 * DeepSeek Harness launch profile: a directory holding package.json (the dsh
 * plugin set), cordis.yml (the SDK runtime composition), runtime-bin.mjs (the
 * app-boot entry) and an installed node_modules. The adapter spawns
 * `node runtime-bin.mjs cordis.yml` from this directory through
 * @deepseek-ai/dsh-sdk-client; the per-thread workspace rides DSH_CWD and the
 * SDK initialize cwd instead. See dev-fixtures/deepseek-harness for the
 * reference profile.
 */
const PROFILE_RUNTIME_BIN = 'runtime-bin.mjs';
const PROFILE_BOOT_MARKER = path.join('node_modules', '@deepseek-ai', 'dsh-app-boot');
const PACKAGED_PROFILE_DIRNAME = 'deepseek-harness';

// Aegis-owned key store. Written from the settings page; encrypted with the
// OS keychain when available, otherwise a 0600 plaintext fallback (matching
// how dsh itself stores ~/.dsh/.credentials.yaml).
const AEGIS_DEEPSEEK_KEY_FILE = path.join(homedir(), '.aegis', 'deepseek-api-key');

/** Where the effective key came from, for the settings page badge. */
export type DeepseekKeySource = 'aegis' | 'env' | 'dsh';

/**
 * The official dsh CLI stores its key in ~/.dsh/.credentials.yaml as a flat
 * `DEEPSEEK_API_KEY: sk-...` mapping (managed by @deepseek-ai/dsh-credentials-local).
 * Read-only: Aegis never writes to dsh's files.
 */
function readDshCredentialsKey(): string | null {
  try {
    const raw = readFileSync(path.join(homedir(), '.dsh', '.credentials.yaml'), 'utf8');
    const match = raw.match(/^\s*DEEPSEEK_API_KEY\s*:\s*["']?([^"'\s#]+)/m);
    return match?.[1]?.trim() || null;
  } catch {
    return null;
  }
}

function readStoredKey(): { key: string; encrypted: boolean } | null {
  try {
    const raw = readFileSync(AEGIS_DEEPSEEK_KEY_FILE, 'utf8');
    const record = JSON.parse(raw) as { v?: string; p?: string; e?: boolean };
    if (record.e && record.v) {
      const decrypted = safeStorage.decryptString(Buffer.from(record.v, 'base64'));
      return decrypted ? { key: decrypted, encrypted: true } : null;
    }
    return record.p ? { key: record.p, encrypted: false } : null;
  } catch {
    return null;
  }
}

/** Save the key from the settings page into the Aegis-owned store. */
export function setStoredDeepseekApiKey(apiKey: string): void {
  const key = apiKey.trim();
  if (!key) throw new Error('API key must not be empty.');
  mkdirSync(path.dirname(AEGIS_DEEPSEEK_KEY_FILE), { recursive: true });
  if (safeStorage.isEncryptionAvailable()) {
    const encrypted = safeStorage.encryptString(key).toString('base64');
    writeFileSync(AEGIS_DEEPSEEK_KEY_FILE, JSON.stringify({ v: encrypted, e: true }));
  } else {
    writeFileSync(AEGIS_DEEPSEEK_KEY_FILE, JSON.stringify({ p: key, e: false }));
  }
  chmodSync(AEGIS_DEEPSEEK_KEY_FILE, 0o600);
}

export function clearStoredDeepseekApiKey(): void {
  try {
    rmSync(AEGIS_DEEPSEEK_KEY_FILE);
  } catch {
    // absent store is already clear
  }
}

export function hasStoredDeepseekApiKey(): boolean {
  return readStoredKey() !== null;
}

export function hasDshCredentialsKey(): boolean {
  return readDshCredentialsKey() !== null;
}

export function resolveDeepseekProfileDir(): string | null {
  const packagedProfileDir = process.resourcesPath
    ? path.join(process.resourcesPath, PACKAGED_PROFILE_DIRNAME)
    : null;
  const candidates = [
    process.env.AEGIS_DSH_PROFILE_DIR?.trim(),
    path.join(homedir(), '.aegis', 'deepseek-harness'),
    packagedProfileDir,
    path.join(process.cwd(), 'dev-fixtures', 'deepseek-harness'),
  ];
  for (const candidate of candidates) {
    if (
      candidate &&
      existsSync(path.join(candidate, PROFILE_RUNTIME_BIN)) &&
      existsSync(path.join(candidate, PROFILE_BOOT_MARKER))
    ) {
      return candidate;
    }
  }
  return null;
}

/**
 * Packaged app resources are read-only on normal installations. Keep durable
 * Harness sessions in the user's Aegis directory when the bundled profile is
 * active; source and explicitly installed profiles retain their existing
 * colocated `.sessions` directory for backwards compatibility.
 */
export function resolveDeepseekSessionRoot(profileDir: string): string {
  const packagedProfileDir = process.resourcesPath
    ? path.join(process.resourcesPath, PACKAGED_PROFILE_DIRNAME)
    : null;
  if (packagedProfileDir && path.resolve(profileDir) === path.resolve(packagedProfileDir)) {
    return path.join(homedir(), '.aegis', 'deepseek-sessions');
  }
  return path.join(profileDir, '.sessions');
}

export function resolveDeepseekRuntimeEntry(profileDir: string): {
  binPath: string;
  configPath: string;
} {
  return {
    binPath: path.join(profileDir, PROFILE_RUNTIME_BIN),
    configPath: path.join(profileDir, 'cordis.yml'),
  };
}

/**
 * The effective key, by precedence: the Aegis settings-page store, then the
 * DEEPSEEK_API_KEY env var, then the installed dsh CLI's credential file
 * (read-only import). Never persisted by Aegis beyond the settings-page store.
 */
export function resolveDeepseekApiKey(): string | null {
  return resolveDeepseekApiKeyWithSource()?.key ?? null;
}

export function resolveDeepseekApiKeyWithSource(): { key: string; source: DeepseekKeySource } | null {
  const stored = readStoredKey();
  if (stored?.key) return { key: stored.key, source: 'aegis' };
  const envKey = process.env.DEEPSEEK_API_KEY?.trim();
  if (envKey) return { key: envKey, source: 'env' };
  const dshKey = readDshCredentialsKey();
  if (dshKey) return { key: dshKey, source: 'dsh' };
  return null;
}

export function hasDeepseekCredentials(): boolean {
  return Boolean(resolveDeepseekApiKey());
}

/** The public Messages API root the Harness talks to when nothing overrides it. */
export const DEEPSEEK_OFFICIAL_BASE_URL = 'https://api.deepseek.com/anthropic';

/**
 * Pure form of resolveDeepseekBaseUrl, following dsh-llm-deepseek's own
 * order: the profile's `baseURL`, then $DEEPSEEK_BASE_URL, then the public
 * API. `raw` is the profile's cordis.yml, when one is installed. A `!!js`
 * baseURL comes back as its source text, which callers reject as a URL.
 */
export function parseDeepseekBaseUrl(raw: string | null, envBaseUrl: string | undefined): string {
  let configured: unknown;
  if (raw) {
    const document = parseDocument(raw, {
      customTags: [{ tag: 'tag:yaml.org,2002:js', resolve: (value: string) => value }],
    });
    const rows: unknown = document.errors.length ? null : document.toJS({ maxAliasCount: 100 });
    const plugin = Array.isArray(rows) ? rows.find((row) => row?.name === '@deepseek-ai/dsh-llm-deepseek') : null;
    configured = plugin?.config?.baseURL;
  }
  if (typeof configured === 'string' && configured.trim()) return configured.trim();
  return envBaseUrl?.trim() || DEEPSEEK_OFFICIAL_BASE_URL;
}

/** The endpoint the Harness runtime is configured to send model requests to. */
export function resolveDeepseekBaseUrl(): string {
  const profileDir = resolveDeepseekProfileDir();
  let raw: string | null = null;
  try {
    if (profileDir) raw = readFileSync(path.join(profileDir, 'cordis.yml'), 'utf8');
  } catch { /* Missing profile: the runtime cannot start either; fall back to env/default. */ }
  return parseDeepseekBaseUrl(raw, process.env.DEEPSEEK_BASE_URL);
}

/**
 * Child environment for the runtime process. DSH_CWD anchors the sandbox
 * policy and file tools to the thread workspace; DSH_PERMISSION_MODE selects
 * the sandbox mode (under workspace-write a wider retry is asked on a
 * permission card when the adapter enabled approvals for this runtime, and
 * refused otherwise). DSH_REASONING_EFFORT configures the
 * profile's per-runtime conversation default. AEGIS_DSH_AGENT_PRESET selects
 * the model-facing Cordis composition before the SDK handshake begins.
 */
export function buildDeepseekEnv(options: {
  cwd: string;
  permissionMode?: DeepseekPermissionMode;
  agentPreset?: DeepseekAgentPreset;
  reasoningEffort?: DeepseekReasoningEffort;
}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  const apiKey = resolveDeepseekApiKey();
  if (apiKey) {
    env.DEEPSEEK_API_KEY = apiKey;
  }
  env.DSH_CWD = options.cwd;
  env.DSH_PERMISSION_MODE = options.permissionMode || 'workspace-write';
  env.AEGIS_DSH_AGENT_PRESET = options.agentPreset || 'standard';
  env.DSH_REASONING_EFFORT = options.reasoningEffort || 'max';
  return env;
}

/** Read model capabilities without executing the profile's !!js expressions. */
export function parseDeepseekModelConfig(raw: string): DeepseekModelConfig {
  const document = parseDocument(raw, {
    customTags: [{ tag: 'tag:yaml.org,2002:js', resolve: (value: string) => value }],
  });
  if (document.errors.length) return { defaultModel: null, options: [], imageModels: [] };
  const rows: unknown = document.toJS({ maxAliasCount: 100 });
  const plugin = Array.isArray(rows) ? rows.find((row) => row?.name === '@deepseek-ai/dsh-llm-deepseek') : null;
  const models = Array.isArray(plugin?.config?.models) ? plugin.config.models : [];
  const options: string[] = [];
  const imageModels: string[] = [];
  const availableModels: NonNullable<DeepseekModelConfig['availableModels']> = [];
  const positiveInt = (value: unknown, fallback: number) =>
    typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : fallback;
  for (const model of models) {
    const id = typeof model?.id === 'string' ? model.id.trim() : '';
    if (!id || options.includes(id)) continue;
    options.push(id);
    const supportsImages = Array.isArray(model.inputModalities) && model.inputModalities.includes('image');
    if (supportsImages) imageModels.push(id);
    availableModels.push({
      id,
      name: typeof model.name === 'string' && model.name.trim() ? model.name.trim() : id,
      description: typeof model.description === 'string' ? model.description.trim() || undefined : undefined,
      inputModalities: supportsImages ? ['text', 'image'] : ['text'],
      contextWindow: positiveInt(model.contextWindow, positiveInt(plugin.config.defaultContextWindow, 1_000_000)),
      maxOutputTokens: positiveInt(model.maxTokens, positiveInt(plugin.config.maxTokens, 256_000)),
      reasoningEfforts: plugin.config.thinking === 'disabled' ? ['off'] : ['off', 'low', 'high', 'max'],
    });
  }
  return { defaultModel: options[0] || null, options, imageModels, availableModels };
}

/** The runtime profile is the single source of truth for model input support. */
export function getDeepseekModelConfig(): DeepseekModelConfig {
  const profileDir = resolveDeepseekProfileDir();
  try {
    if (profileDir) return parseDeepseekModelConfig(readFileSync(path.join(profileDir, 'cordis.yml'), 'utf8'));
  } catch { /* Missing or invalid profile is handled by runtime setup. */ }
  return { defaultModel: null, options: [], imageModels: [] };
}

export function buildDeepseekSetupCommand(): string {
  return 'npm ci --prefix dev-fixtures/deepseek-harness';
}

export function formatDeepseekProfileMissingMessage(): string {
  return (
    'DeepSeek Harness runtime profile is missing or incomplete. Reinstall Aegis, ' +
    `or set AEGIS_DSH_PROFILE_DIR to a valid profile. Source builds can run \`${buildDeepseekSetupCommand()}\`.`
  );
}

export interface DeepseekRuntimeStatus {
  ready: boolean;
  profileInstalled: boolean;
  hasApiKey: boolean;
}

export function getDeepseekRuntimeStatus(): DeepseekRuntimeStatus {
  const profileInstalled = Boolean(resolveDeepseekProfileDir());
  const hasApiKey = hasDeepseekCredentials();
  return { ready: profileInstalled && hasApiKey, profileInstalled, hasApiKey };
}

export function formatDeepseekRuntimeBlockingMessage(status: DeepseekRuntimeStatus): string {
  if (!status.profileInstalled) {
    return formatDeepseekProfileMissingMessage();
  }
  if (!status.hasApiKey) {
    return 'DeepSeek Harness has no API key. Add one in Settings → Providers → DeepSeek Harness, then retry.';
  }
  return 'DeepSeek Harness is not ready.';
}

/** Settings-page view: effective key (masked) + where it came from. */
export interface DeepseekKeyStatus {
  hasApiKey: boolean;
  keySource: DeepseekKeySource | null;
  /** True when the installed dsh CLI has a key Aegis could fall back to. */
  dshKeyAvailable: boolean;
}

export function getDeepseekKeyStatus(): DeepseekKeyStatus {
  const effective = resolveDeepseekApiKeyWithSource();
  return {
    hasApiKey: effective !== null,
    keySource: effective?.source ?? null,
    dshKeyAvailable: hasDshCredentialsKey(),
  };
}
