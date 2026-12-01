// Last computed model list of an agent whose list needs its SDK (Pi, Bubble),
// kept on disk with a fingerprint of everything that list is computed from.
//
// Importing those SDKs takes hundreds of milliseconds of main-thread time,
// and the composer asks for every agent's list when the window opens. While
// the fingerprint matches, the stored list is the answer and no SDK loads.
// Any change to an input (a config or credential file, which credential
// environment variables are set, the app or SDK version) recomputes it.
//
// The fingerprint holds file sizes and modification times, and the NAMES of
// environment variables that are set, never their values.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { writeJsonConfigAtomic } from './json-config-file';

const CACHE_VERSION = 1;

export interface ModelListInputs {
  /** Files whose content the list depends on; missing files count too. */
  files: string[];
  /** Environment variable names whose presence the list depends on. */
  envNames?: string[];
  /** Anything else, such as SDK and app versions. */
  extra?: Array<string | null | undefined>;
}

interface CacheFile {
  version: number;
  entries: Record<string, { fingerprint: string; value: unknown }>;
}

function fileStamp(file: string): string {
  try {
    const stat = statSync(file);
    return `${file}:${stat.size}:${Math.trunc(stat.mtimeMs)}`;
  } catch {
    return `${file}:-`;
  }
}

export function modelListFingerprint(inputs: ModelListInputs): string {
  const parts = {
    files: inputs.files.map(fileStamp),
    env: [...new Set(inputs.envNames ?? [])].filter((name) => Boolean(process.env[name])).sort(),
    extra: inputs.extra ?? [],
  };
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

/** Names of set environment variables that look like credentials or cloud config. */
export function credentialEnvNames(): string[] {
  return Object.keys(process.env).filter((name) =>
    /(API_KEY|_TOKEN|ACCESS_KEY|SECRET|CREDENTIALS)/.test(name) ||
    /^(AWS_|AZURE_|GOOGLE_|GCLOUD_|CLOUDSDK_)/.test(name)
  );
}

function cacheFilePath(): string | null {
  try {
    // Lazy: this module is also loaded where electron is not (tests, probes).
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { app } = require('electron') as typeof import('electron');
    const userData = app?.getPath?.('userData');
    return userData ? join(userData, 'model-list-cache.json') : null;
  } catch {
    return null;
  }
}

function readCacheFile(file: string): CacheFile {
  try {
    if (!existsSync(file)) return { version: CACHE_VERSION, entries: {} };
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as CacheFile;
    if (parsed?.version !== CACHE_VERSION || typeof parsed.entries !== 'object' || !parsed.entries) {
      return { version: CACHE_VERSION, entries: {} };
    }
    return parsed;
  } catch {
    return { version: CACHE_VERSION, entries: {} };
  }
}

export function readCachedModelList<T>(name: string, fingerprint: string, file = cacheFilePath()): T | null {
  if (!file) return null;
  const entry = readCacheFile(file).entries[name];
  return entry && entry.fingerprint === fingerprint ? (entry.value as T) : null;
}

export function writeCachedModelList(name: string, fingerprint: string, value: unknown, file = cacheFilePath()): void {
  if (!file) return;
  try {
    const cache = readCacheFile(file);
    const current = cache.entries[name];
    // Once an SDK is in use every read recomputes; unchanged lists skip the write.
    if (current?.fingerprint === fingerprint && JSON.stringify(current.value) === JSON.stringify(value)) return;
    cache.entries[name] = { fingerprint, value };
    writeJsonConfigAtomic(file, cache);
  } catch (error) {
    console.warn('[model-list-cache] Failed to write', name, error);
  }
}

/** Aegis's own version: the cached value is Aegis's derived list, not the SDK's raw one. */
export function appVersion(): string | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { app } = require('electron') as typeof import('electron');
    return app?.getVersion?.() ?? null;
  } catch {
    return null;
  }
}

/** Version of an installed package, read from its package.json; null if unknown. */
export function installedPackageVersion(packageName: string): string | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { app } = require('electron') as typeof import('electron');
    const roots = [app?.getAppPath?.(), process.cwd()].filter((root): root is string => Boolean(root));
    for (const root of roots) {
      const manifest = join(root, 'node_modules', packageName, 'package.json');
      if (existsSync(manifest)) return (JSON.parse(readFileSync(manifest, 'utf8')) as { version?: string }).version ?? null;
    }
  } catch {
    // fall through
  }
  return null;
}
