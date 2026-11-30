const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-effort-catalog-'));
const home = path.join(temp, 'home');
const userData = path.join(temp, 'profile');
fs.mkdirSync(path.join(home, '.codex'), { recursive: true });
fs.mkdirSync(userData);
const cachePath = path.join(home, '.codex/models_cache.json');
const levels = ['low','medium','high','xhigh','max','ultra'];
function writeCache(efforts, extra = {}) {
  fs.writeFileSync(cachePath, JSON.stringify({ models: [{ slug: 'gpt-6-astra', visibility: 'list',
    priority: 2, supported_in_api: true,
    default_reasoning_level: 'medium', supported_reasoning_levels: efforts.map(effort => ({effort,description:effort})),
    ...extra }] }));
}
fs.writeFileSync(path.join(home, '.codex/config.toml'), 'model = "gpt-6-astra"\n');
writeCache(levels, {
  service_tiers: [{ id: 'priority', name: 'Fast', description: '2x speed, increased usage' }],
  additional_speed_tiers: ['fast'],
});
const originalLoad = Module._load;
try {
  // Isolate all config reads and catalog-memory writes from the user's profile.
  Module._load = function(request, ...args) {
    if (request === 'electron') return { app: { getPath: () => userData } };
    if (request === 'os') return { ...os, homedir: () => home };
    return originalLoad.call(this, request, ...args);
  };
  const settings = require('../../dist-electron/electron/libs/codex-settings.js');
  Module._load = originalLoad;
  const model = () => settings.getCodexModelConfig().availableModels.find(m => m.name === 'gpt-6-astra');
  assert.deepEqual(model().supportedReasoningLevels.map(l=>l.effort), levels);
  assert.equal(model().supportsFastMode, true, 'cached service_tiers enables fast mode regardless of priority');
  assert.equal(model().fastTierDescription, '2x speed, increased usage');
  settings.setCodexRuntimeModelCatalog([{
    model:'gpt-6-astra',
    supportedReasoningEfforts:['high','low','turbo'],
    defaultReasoningEffort:'turbo',
    serviceTiers: [{ id: 'priority', name: 'Fast', description: '1.5x speed' }],
    defaultServiceTier: null,
  }]);
  assert.deepEqual(model().supportedReasoningLevels.map(l=>l.effort), ['high','low','turbo'], 'live catalog replaces stale cache without mapping or sorting');
  assert.equal(model().defaultReasoningEffort, 'turbo');
  assert.equal(model().supportsFastMode, true);
  assert.equal(model().fastTierDescription, '1.5x speed');
  settings.setCodexRuntimeModelCatalog([{model:'gpt-6-astra', supportedReasoningEfforts:[], defaultReasoningEffort:null, serviceTiers:[]}]);
  assert.deepEqual(model().supportedReasoningLevels, [], 'explicit empty live list does not resurrect cached tiers');
  assert.equal(model().defaultReasoningEffort, null);
  assert.equal(model().supportsFastMode, false, 'live catalog without fast tier disables fast mode');
  settings.setCodexRuntimeModelCatalog([]);
  assert.deepEqual(model().supportedReasoningLevels.map(l=>l.effort), levels, 'cache used before live catalog arrives');
  assert.equal(model().supportsFastMode, true, 'cache service_tiers restores fast mode when live catalog clears');
  writeCache([], { service_tiers: [] });
  assert.deepEqual(model().supportedReasoningLevels, [], 'explicit empty cache beats sticky catalog memory');
  assert.equal(model().supportsFastMode, false, 'explicit empty service_tiers disables fast mode without resurrecting memory');
  console.log('codex-reasoning-catalog.test.cjs: ok');
} finally {
  Module._load = originalLoad;
  fs.rmSync(temp, {recursive:true,force:true});
}
