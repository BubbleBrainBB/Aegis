import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, utimesSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  credentialEnvNames,
  modelListFingerprint,
  readCachedModelList,
  writeCachedModelList,
} from '../../src/electron/libs/model-list-cache';

const dir = mkdtempSync(join(tmpdir(), 'aegis-model-list-cache-'));
try {
  const auth = join(dir, 'auth.json');
  const missing = join(dir, 'models.json');
  writeFileSync(auth, '{"openai":{}}');
  const inputs = () => ({ files: [auth, missing], envNames: ['AEGIS_TEST_FAKE_API_KEY'], extra: ['sdk-1.0.0'] });

  const base = modelListFingerprint(inputs());
  assert.equal(modelListFingerprint(inputs()), base, 'same inputs, same fingerprint');

  // A file edit (size and mtime), a new file, a removed file each change it.
  writeFileSync(auth, '{"openai":{},"anthropic":{}}');
  const edited = modelListFingerprint(inputs());
  assert.notEqual(edited, base, 'editing a credential file changes the fingerprint');
  utimesSync(auth, new Date(), new Date(Date.now() + 5_000));
  assert.notEqual(modelListFingerprint(inputs()), edited, 'a newer modification time changes it');
  writeFileSync(missing, '{}');
  const created = modelListFingerprint(inputs());
  assert.notEqual(created, edited, 'creating a listed file changes it');
  rmSync(missing);
  assert.notEqual(modelListFingerprint(inputs()), created, 'removing it changes it again');

  // Presence of a credential variable counts, its value never does.
  const before = modelListFingerprint(inputs());
  process.env.AEGIS_TEST_FAKE_API_KEY = 'sk-first';
  const withKey = modelListFingerprint(inputs());
  assert.notEqual(withKey, before, 'setting a credential variable changes it');
  process.env.AEGIS_TEST_FAKE_API_KEY = 'sk-second';
  assert.equal(modelListFingerprint(inputs()), withKey, 'a new value for a set variable does not');
  assert.ok(credentialEnvNames().includes('AEGIS_TEST_FAKE_API_KEY'));
  delete process.env.AEGIS_TEST_FAKE_API_KEY;
  assert.equal(modelListFingerprint(inputs()), before, 'unsetting it restores the fingerprint');

  // An SDK or app version change counts.
  assert.notEqual(modelListFingerprint({ ...inputs(), extra: ['sdk-1.0.1'] }), before);

  // Read/write: only the matching fingerprint answers; entries stay separate.
  const cacheFile = join(dir, 'nested', 'model-list-cache.json');
  assert.equal(readCachedModelList('pi', before, cacheFile), null, 'empty cache answers nothing');
  const piConfig = { defaultModel: 'openai/gpt', options: ['openai/gpt'], availableModels: [] };
  writeCachedModelList('pi', before, piConfig, cacheFile);
  writeCachedModelList('bubble', 'other', { defaultModel: null, options: [], availableModels: [] }, cacheFile);
  assert.deepEqual(readCachedModelList('pi', before, cacheFile), piConfig);
  assert.equal(readCachedModelList('pi', 'stale-fingerprint', cacheFile), null, 'a changed fingerprint misses');
  assert.deepEqual(readCachedModelList('bubble', 'other', cacheFile), { defaultModel: null, options: [], availableModels: [] });
  assert.ok(!readFileSync(cacheFile, 'utf8').includes('sk-'), 'no credential value is stored');

  // A corrupt or old-format file is ignored, then replaced on the next write.
  writeFileSync(cacheFile, '{not json');
  assert.equal(readCachedModelList('pi', before, cacheFile), null);
  writeCachedModelList('pi', before, piConfig, cacheFile);
  assert.deepEqual(readCachedModelList('pi', before, cacheFile), piConfig);

  // Outside Electron the default location is unavailable: nothing is cached.
  assert.equal(readCachedModelList('pi', before), null);
  writeCachedModelList('pi', before, piConfig);

  console.log('model-list cache: fingerprint and storage ok');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
