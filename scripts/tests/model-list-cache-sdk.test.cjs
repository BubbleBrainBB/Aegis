// The Pi and Bubble model-list cache (src/electron/libs/model-list-cache.ts)
// against the real SDKs, one fresh process per "launch" so the SDK is never
// already loaded: a launch whose inputs did not change answers from the cache
// without importing the SDK; an edited input recomputes; a Pi list the
// registry reported an error for is not stored. Also the startup gate.
// Everything runs in temporary homes; nothing reads the user's agent files.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const libs = path.join(root, 'dist-electron', 'electron', 'libs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-model-list-cache-sdk-'));
const userData = path.join(tmp, 'userData');
const piAgentDir = path.join(tmp, 'pi-agent');
const bubbleHome = path.join(tmp, 'bubble');
for (const dir of [userData, piAgentDir, bubbleHome]) fs.mkdirSync(dir, { recursive: true });
const cacheFile = path.join(userData, 'model-list-cache.json');

// One launch: stub electron, ask for one agent's list, report what happened.
function launch(agent, between = null) {
  const script = `
    const Module = require('node:module');
    const load = Module._load;
    Module._load = function (request, ...rest) {
      if (request === 'electron') return { app: { getPath: () => ${JSON.stringify(userData)}, getVersion: () => '0.0.0-test', getAppPath: () => ${JSON.stringify(root)} } };
      return load.call(this, request, ...rest);
    };
    (async () => {
      const agent = ${JSON.stringify(agent)};
      const settings = require(${JSON.stringify(libs)} + (agent === 'pi' ? '/pi-settings.js' : '/bubble-settings.js'));
      const loader = require(${JSON.stringify(libs)} + (agent === 'pi' ? '/provider/pi-sdk-loader.js' : '/provider/bubble-sdk-loader.js'));
      let config = agent === 'pi' ? await settings.getPiModelConfig() : await settings.getBubbleModelConfig();
      const between = ${JSON.stringify(between)};
      let firstCount = null;
      if (between) {
        // The SDK is in use now; a file changes, then the composer asks again.
        firstCount = config.availableModels.length;
        require('node:fs').writeFileSync(between.file, between.content);
        const later = new Date(Date.now() + 120000);
        require('node:fs').utimesSync(between.file, later, later);
        config = agent === 'pi' ? await settings.getPiModelConfig() : await settings.getBubbleModelConfig();
      }
      const sdkLoaded = agent === 'pi' ? loader.isPiSdkRequested() : loader.isBubbleSdkRequested();
      process.stdout.write('RESULT ' + JSON.stringify({ count: config.availableModels.length, firstCount, defaultModel: config.defaultModel, sdkLoaded }) + '\\n');
      process.exit(0);
    })().catch((error) => { console.error(error); process.exit(1); });
  `;
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    // A deterministic environment: no inherited credentials or agent homes.
    if (/(API_KEY|_TOKEN|ACCESS_KEY|SECRET|CREDENTIALS)/.test(key) || /^(AWS_|AZURE_|GOOGLE_|GCLOUD_|CLOUDSDK_|AEGIS_|BUBBLE_|ORCA_|PI_)/.test(key)) continue;
    env[key] = value;
  }
  Object.assign(env, { HOME: tmp, USERPROFILE: tmp, ORCA_PI_SOURCE_AGENT_DIR: piAgentDir, BUBBLE_HOME: bubbleHome });
  const run = spawnSync(process.execPath, ['-e', script], { cwd: root, env, encoding: 'utf8', timeout: 120_000 });
  const line = (run.stdout || '').split('\n').find((l) => l.startsWith('RESULT '));
  assert.ok(run.status === 0 && line, `${agent} launch failed:\n${run.stdout}\n${run.stderr}`);
  return JSON.parse(line.slice('RESULT '.length));
}

const readCache = () => JSON.parse(fs.readFileSync(cacheFile, 'utf8')).entries;
function tamperDefault(agent, value) {
  const cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
  cache.entries[agent].value.defaultModel = value;
  fs.writeFileSync(cacheFile, JSON.stringify(cache));
}
// A later modification time, so the edit counts even within the same millisecond.
function bump(file) {
  const later = new Date(Date.now() + 60_000);
  fs.utimesSync(file, later, later);
}

try {
  // ---------- Pi ----------
  fs.writeFileSync(path.join(piAgentDir, 'auth.json'), JSON.stringify({ openai: { type: 'api_key', key: 'sk-test-not-real' } }));
  fs.writeFileSync(path.join(piAgentDir, 'settings.json'), JSON.stringify({ defaultProvider: 'openai', defaultModel: 'gpt-test' }));
  const piFirst = launch('pi');
  assert.equal(piFirst.sdkLoaded, true, 'a first launch computes the list with the SDK');
  assert.ok(piFirst.count > 0, 'an OpenAI key makes OpenAI models available');
  assert.ok(readCache().pi, 'the computed Pi list is stored');
  assert.ok(!fs.readFileSync(cacheFile, 'utf8').includes('sk-test-not-real'), 'no credential value is stored');

  tamperDefault('pi', 'from-cache');
  const piCached = launch('pi');
  assert.equal(piCached.sdkLoaded, false, 'an unchanged launch does not load the SDK');
  assert.equal(piCached.defaultModel, 'from-cache', 'and answers from the stored list');

  fs.writeFileSync(path.join(piAgentDir, 'models-store.json'), '{}');
  const piStore = launch('pi');
  assert.equal(piStore.sdkLoaded, true, 'a new models-store.json (Pi CLI catalog overlay) recomputes');
  assert.equal(piStore.defaultModel, 'openai/gpt-test');

  const before = readCache().pi.fingerprint;
  fs.writeFileSync(path.join(piAgentDir, 'auth.json'), '{ not json');
  bump(path.join(piAgentDir, 'auth.json'));
  const piBroken = launch('pi');
  assert.equal(piBroken.sdkLoaded, true, 'an edited auth.json recomputes');
  assert.equal(readCache().pi.fingerprint, before, 'a list the registry reported an error for is not stored');

  // Credentials change while the SDK is in use (a Pi CLI login, say): the
  // second read sees them, and the next launch answers with that list.
  fs.writeFileSync(path.join(piAgentDir, 'auth.json'), JSON.stringify({ openai: { type: 'api_key', key: 'sk-test-not-real' } }));
  bump(path.join(piAgentDir, 'auth.json'));
  const piLive = launch('pi', {
    file: path.join(piAgentDir, 'auth.json'),
    content: JSON.stringify({ openai: { type: 'api_key', key: 'sk-test-not-real' }, anthropic: { type: 'api_key', key: 'sk-ant-test-not-real' } }),
  });
  assert.ok(piLive.count > piLive.firstCount, `a login while the SDK runs shows up in the next read (${piLive.firstCount} -> ${piLive.count})`);
  const piAfterLive = launch('pi');
  assert.equal(piAfterLive.sdkLoaded, false, 'the next launch answers from the cache');
  assert.equal(piAfterLive.count, piLive.count, 'with the list that includes the new login');

  // ---------- Bubble ----------
  fs.writeFileSync(path.join(bubbleHome, 'config.json'), JSON.stringify({
    providers: [{ id: 'moss', name: 'MOSS', baseURL: 'https://api.mosi.cn/v1', apiKey: 'test-key-not-real', enabled: true }],
    defaultProvider: 'moss',
    defaultModel: 'moss:nex-n2.6',
  }));
  const bubbleFirst = launch('bubble');
  assert.equal(bubbleFirst.sdkLoaded, true);
  assert.ok(bubbleFirst.count > 0 && readCache().bubble, 'the computed Bubble list is stored');

  tamperDefault('bubble', 'from-cache');
  const bubbleCached = launch('bubble');
  assert.equal(bubbleCached.sdkLoaded, false, 'an unchanged launch does not load the Bubble SDK');
  assert.equal(bubbleCached.defaultModel, 'from-cache');

  const config = JSON.parse(fs.readFileSync(path.join(bubbleHome, 'config.json'), 'utf8'));
  config.defaultModel = 'moss:nex-n2.6-other';
  fs.writeFileSync(path.join(bubbleHome, 'config.json'), JSON.stringify(config));
  bump(path.join(bubbleHome, 'config.json'));
  const bubbleEdited = launch('bubble');
  assert.equal(bubbleEdited.sdkLoaded, true, 'an edited config.json recomputes');
  assert.equal(bubbleEdited.defaultModel, 'moss:nex-n2.6-other');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

// ---------- startup gate ----------
(async () => {
  // Its timers are unref'd (the app's main process stays alive anyway); keep
  // this process alive while waiting on them.
  const keepAlive = setInterval(() => {}, 1000);
  const gate = require(path.join(libs, 'startup-gate.js'));
  const state = async (promise) => Promise.race([promise.then(() => 'open'), new Promise((r) => setTimeout(() => r('waiting'), 50))]);
  assert.equal(await state(gate.whenStartupSettled()), 'open', 'without beginStartup (tests, harnesses) nothing waits');
  gate.beginStartup();
  assert.equal(await state(gate.whenStartupSettled()), 'waiting', 'during a launch it waits for the window');
  const started = Date.now();
  gate.noteFirstWindowLoaded();
  await gate.whenStartupSettled();
  const waited = Date.now() - started;
  assert.ok(waited >= 450 && waited < 3000, `it opens shortly after the first load (${waited} ms)`);
  clearInterval(keepAlive);
  console.log('model-list cache with the real SDKs, and the startup gate: ok');
})().catch((error) => { console.error(error); process.exit(1); });
