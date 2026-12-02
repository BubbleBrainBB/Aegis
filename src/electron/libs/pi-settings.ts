import { whenStartupSettled } from './startup-gate';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import type { PiModelConfig } from '../../shared/types';
import { homedir } from 'os';
import {
  loadPiSdk,
  createPiModelRuntimeAndRegistry,
  isPiSdkRequested,
  resolvePiAgentDir,
  type PiModel,
} from './provider/pi-sdk-loader';
import {
  appVersion,
  credentialEnvNames,
  installedPackageVersion,
  modelListFingerprint,
  readCachedModelList,
  writeCachedModelList,
} from './model-list-cache';

type PiAvailableModel = PiModelConfig['availableModels'][number];

const EMPTY_PI_MODEL_CONFIG: PiModelConfig = {
  defaultModel: null,
  options: [],
  availableModels: [],
};

// The provider ids that have a credential entry in auth.json (api key or oauth). Used as
// a robust fallback for deciding which built-in models to surface.
function loadAuthedPiProviders(): Set<string> {
  try {
    const authPath = join(resolvePiAgentDir(), 'auth.json');
    if (!existsSync(authPath)) {
      return new Set();
    }
    const parsed = JSON.parse(readFileSync(authPath, 'utf-8')) as Record<string, unknown>;
    return new Set(Object.keys(parsed).filter((key) => key.trim().length > 0));
  } catch (error) {
    console.warn('[pi-settings] Failed to read Pi auth.json:', error);
    return new Set();
  }
}

interface PiSettingsJson {
  defaultProvider?: string;
  defaultModel?: string;
}

function loadPiDefaultModel(): string | null {
  try {
    const settingsPath = join(resolvePiAgentDir(), 'settings.json');
    if (!existsSync(settingsPath)) {
      return null;
    }
    const parsed = JSON.parse(readFileSync(settingsPath, 'utf-8')) as PiSettingsJson;
    const provider = parsed.defaultProvider?.trim();
    const model = parsed.defaultModel?.trim();
    if (provider && model) {
      return `${provider}/${model}`;
    }
    return model || null;
  } catch (error) {
    console.warn('Failed to read Pi settings.json:', error);
    return null;
  }
}

// The model identifier the app uses is "<provider>/<id>", matching what the Pi
// adapter's parsePiModel expects when resolving a model from the registry.
function formatPiModelId(model: PiModel): string | null {
  const provider = model.provider?.trim();
  const id = (model.id || model.name)?.trim();
  if (!id) return null;
  return provider ? `${provider}/${id}` : id;
}

// Everything Pi derives the available models from: its agent files, the
// credential variables and cloud credential files its providers check, and
// the SDK version (built-in catalog). See model-list-cache.ts.
function piModelListFingerprint(): string {
  const agentDir = resolvePiAgentDir();
  const home = homedir();
  return modelListFingerprint({
    files: [
      join(agentDir, 'auth.json'),
      join(agentDir, 'models.json'),
      join(agentDir, 'settings.json'),
      // The pi.dev catalog overlay the Pi CLI saves; the runtime reads it offline.
      join(agentDir, 'models-store.json'),
      process.env.GOOGLE_APPLICATION_CREDENTIALS || join(home, '.config', 'gcloud', 'application_default_credentials.json'),
      join(home, '.aws', 'credentials'),
      join(home, '.aws', 'config'),
    ],
    envNames: credentialEnvNames(),
    extra: [agentDir, appVersion(), installedPackageVersion('@earendil-works/pi-coding-agent'), installedPackageVersion('@earendil-works/pi-ai')],
  });
}

export async function getPiModelConfig(): Promise<PiModelConfig> {
  // Importing the SDK takes ~300 ms of main-thread time. While nothing it reads
  // has changed, the last list answers; when it has to load, it waits at
  // launch until the window has loaded (see startup-gate.ts). With the SDK
  // already in use, reading it fresh is cheap.
  const fingerprint = piModelListFingerprint();
  if (!isPiSdkRequested()) {
    const cached = readCachedModelList<PiModelConfig>('pi', fingerprint);
    if (cached) return cached;
    await whenStartupSettled();
  }
  const read = await readPiModelConfig();
  // A list the registry reported an error for (a failed credential check, a
  // malformed file) is shown but not kept: its inputs may not change when the
  // cause goes away.
  // Fingerprinted again after reading: the runtime creates models-store.json
  // on first use, which would otherwise miss the cache on the next launch.
  if (read?.complete) writeCachedModelList('pi', piModelListFingerprint(), read.config);
  return read?.config ?? EMPTY_PI_MODEL_CONFIG;
}

/** The model list as the SDK reports it; null when the registry could not load. */
async function readPiModelConfig(): Promise<{ config: PiModelConfig; complete: boolean } | null> {
  let available: PiModel[] = [];
  let complete = true;
  try {
    const sdk = await loadPiSdk();
    // Bind to the user's real Pi agent dir (see resolvePiAgentDir) rather than any empty
    // per-session overlay injected via PI_CODING_AGENT_DIR.
    const { modelRegistry } = await createPiModelRuntimeAndRegistry(sdk);
    // getAvailable() returns only models with valid credentials configured.
    const registry = modelRegistry as unknown as {
      refresh?: (options: { allowNetwork: boolean }) => Promise<unknown>;
      getAvailable?: () => Promise<PiModel[]> | PiModel[];
      getError?: () => string | undefined;
      models?: PiModel[];
    };
    // The runtime is shared and answers from its last refresh; re-read the
    // agent files first (local only, ~2 ms) so the list matches the files the
    // cache fingerprint describes, e.g. after a Pi CLI login while Aegis runs.
    await registry.refresh?.({ allowNetwork: false });
    if (typeof registry.getAvailable === 'function') {
      available = (await registry.getAvailable()) || [];
    }
    complete = !registry.getError?.();

    // Fallback: if getAvailable() still comes back empty, derive the list from the full
    // built-in catalog filtered by the providers that actually have credentials.
    if (available.length === 0 && Array.isArray(registry.models) && registry.models.length > 0) {
      const authedProviders = loadAuthedPiProviders();
      if (authedProviders.size > 0) {
        available = registry.models.filter(
          (model) => model.provider && authedProviders.has(model.provider)
        );
      }
    }
  } catch (error) {
    console.warn('[pi-settings] Failed to load Pi model registry:', error);
    return null;
  }

  const defaultModel = loadPiDefaultModel();

  const modelsByName = new Map<string, PiAvailableModel>();
  for (const model of available) {
    const name = formatPiModelId(model);
    if (!name || modelsByName.has(name)) {
      continue;
    }
    modelsByName.set(name, {
      name,
      label: model.name?.trim() || name,
      provider: model.provider?.trim() || null,
      enabled: true,
      isDefault: false,
      maxContextSize: typeof model.contextWindow === 'number' ? model.contextWindow : null,
      capabilities: [],
    });
  }

  // Surface the configured default even if getAvailable() didn't include it, so the
  // picker can still show/select it.
  if (defaultModel && !modelsByName.has(defaultModel)) {
    modelsByName.set(defaultModel, {
      name: defaultModel,
      label: defaultModel,
      provider: null,
      enabled: true,
      isDefault: true,
      maxContextSize: null,
      capabilities: [],
    });
  }

  const normalizedModels = Array.from(modelsByName.values()).map((model) => ({
    ...model,
    isDefault: defaultModel === model.name,
  }));

  return {
    complete,
    config: {
      defaultModel,
      options: normalizedModels.filter((model) => model.enabled).map((model) => model.name),
      availableModels: normalizedModels,
    },
  };
}
