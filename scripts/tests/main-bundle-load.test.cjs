// Builds the packaged main-process bundle (scripts/bundle-electron.mjs) and
// checks what the per-file test suites never exercise:
// - the bundle only leaves the packages it is meant to leave to node_modules;
// - every relative `require.resolve` left in it is a known, guarded one;
// - its module top level evaluates under plain Node with electron stubbed and
//   every profile location redirected to a temporary folder;
// - modules that only fail when called still work bundled: the bundle takes a
//   package's "import" export condition where the tsc output takes "require",
//   and the two can export different things (ws: the default export of its ESM
//   wrapper has no `.Server`).
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { builtinModules } = require('node:module');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { BUNDLE_DIR, BUNDLE_EXTERNAL_PACKAGES } = require('../electron-bundle-externals.cjs');

const root = path.resolve(__dirname, '..', '..');
const bundleDir = path.join(root, BUNDLE_DIR);
const mainBundle = path.join(bundleDir, 'main.cjs');

const build = spawnSync(process.execPath, [path.join(root, 'scripts', 'bundle-electron.mjs')], {
  cwd: root, encoding: 'utf8',
});
assert.equal(build.status, 0, `bundle-electron.mjs failed:\n${build.stdout}\n${build.stderr}`);

// Externals: built-ins, electron, the declared native packages, and optional
// peers that their importers load inside try/catch (ws, mongodb-style auth).
const OPTIONAL_EXTERNALS = new Set(['bufferutil', 'utf-8-validate', 'kerberos']);
// Relative paths the bundle cannot see; each is guarded where it is used.
// ./host-script: design/project/server.ts reloads it in dev and falls back to
// the bundled copy when the file is not there.
const RELATIVE_EXTERNALS = new Set(['./host-script']);
const allowed = new Set(['electron', ...BUNDLE_EXTERNAL_PACKAGES, ...OPTIONAL_EXTERNALS]);
const builtins = new Set(builtinModules.flatMap((name) => [name, `node:${name}`]));
const meta = JSON.parse(fs.readFileSync(path.join(bundleDir, 'meta.json'), 'utf8'));
const externals = new Set();
for (const output of Object.values(meta.outputs)) {
  for (const entry of output.imports ?? []) if (entry.external) externals.add(entry.path);
}
const unexpected = [...externals].filter((name) => {
  // Any `node:` specifier is a built-in. Prefix-only ones such as node:sqlite
  // are missing from builtinModules on Node 22 (CI), present on Node 24.
  if (name.startsWith('node:') || builtins.has(name) || RELATIVE_EXTERNALS.has(name)) return false;
  const pkg = name.startsWith('@') ? name.split('/').slice(0, 2).join('/') : name.split('/')[0];
  return !allowed.has(pkg);
});
assert.deepEqual(unexpected, [], `the bundle leaves unexpected imports to the file system: ${unexpected.join(', ')}`);

// A relative require.resolve is resolved against the bundle's folder at
// runtime, not the source file's: it must be rewritten by the plugin or listed.
const source = fs.readFileSync(mainBundle, 'utf8');
const relativeResolves = [...source.matchAll(/require\.resolve\((['"])(\.{1,2}\/[^'"]+)\1\)/g)].map((m) => m[2]);
const unguarded = [...new Set(relativeResolves)].filter((spec) => !RELATIVE_EXTERNALS.has(spec));
assert.deepEqual(unguarded, [], `relative require.resolve left in the bundle: ${unguarded.join(', ')}`);
assert.ok(!/\bimport\.meta\b/.test(source), 'the CJS bundle must not reference import.meta');
assert.ok(source.startsWith('"use strict";'), 'the bundle must stay in strict mode like the tsc output');

// Evaluate the top level in a child process, so a stubbed electron and the
// redirected environment never touch this process or the user's profile.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-main-bundle-'));
const probe = `
const Module = require('node:module');
const stub = (name, over = {}) => new Proxy(function () {}, {
  get(_t, p) {
    if (p in over) return over[p];
    if (p === 'then' || typeof p === 'symbol') return undefined;
    if (p === 'prototype') return {};
    return stub(name + '.' + p);
  },
  apply: () => stub(name + '()'),
  construct: () => stub('new ' + name),
});
const app = stub('app', {
  isPackaged: false, getPath: () => ${JSON.stringify(tmp)}, setPath: () => {}, getAppPath: () => ${JSON.stringify(root)},
  getVersion: () => '0.0.0', getName: () => 'Aegis', on: () => app, once: () => app,
  whenReady: () => new Promise(() => {}), isReady: () => false, requestSingleInstanceLock: () => true, quit: () => {},
});
const electron = stub('electron', { app });
const load = Module._load;
Module._load = function (request, ...rest) { return request === 'electron' ? electron : load.call(this, request, ...rest); };
require(${JSON.stringify(mainBundle)});
console.log('main bundle loaded');
process.exit(0);
`;
const env = { ...process.env };
for (const key of Object.keys(env)) if (key.startsWith('AEGIS_')) delete env[key];
for (const key of ['HOME', 'USERPROFILE', 'KIMI_CODE_HOME', 'CODEX_HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'CLAUDE_CONFIG_DIR', 'PI_CODING_AGENT_DIR']) env[key] = tmp;
delete env.ELECTRON_RUN_AS_NODE;
try {
  const run = spawnSync(process.execPath, ['-e', probe], { cwd: tmp, env, encoding: 'utf8', timeout: 60_000 });
  assert.equal(run.status, 0, `the main bundle failed to load:\n${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /main bundle loaded/);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

// ── The remote companion's same-network listener, bundled like packaging does. ──
// A default-imported `WebSocket.Server` compiled under tsc and broke only in the
// bundle (`wrapper_default.Server is not a constructor`).
assert.ok(!/\bwrapper_default\.Server\b/.test(source), 'the bundle must not read ws\'s server class off the ESM default export');

async function remoteLanListener() {
  const { build: esbuild } = require('esbuild');
  // A file URL: import() reads a Windows drive letter as a URL scheme.
  const { mainBundleOptions } = await import(pathToFileURL(path.join(root, 'scripts', 'electron-bundle-options.mjs')).href);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-gateway-bundle-'));
  try {
    const { metafile } = await esbuild(mainBundleOptions({
      entryPoints: { gateway: 'src/electron/remote/gateway.ts' },
      outdir: dir,
    }));
    const inputs = Object.keys(metafile.inputs);
    assert.ok(inputs.some((file) => /node_modules\/ws\/wrapper\.mjs$/.test(file)),
      'the gateway bundle should take ws through its "import" condition, like main.cjs');
    const gatewayProbe = `
const Module = require('node:module');
const load = Module._load;
Module._load = function (request, ...rest) {
  return request === 'electron' ? { app: { isPackaged: false, getPath: () => ${JSON.stringify(dir)} } } : load.call(this, request, ...rest);
};
const { RemoteGateway } = require(${JSON.stringify(path.join(dir, 'gateway.cjs'))});
const state = { config: { enabled: true }, devices: [], commands: {} };
const journal = { state, update(change) { change(state); } };
const gateway = new RemoteGateway(journal, { lan: { host: '127.0.0.1' } });
gateway.startLan();
const server = gateway.lanServer;
const fail = (error) => { console.error(error); process.exit(1); };
setTimeout(() => fail(new Error('LAN listener timed out')), 10_000).unref();
server.on('error', fail);
server.on('listening', () => {
  const port = server.address().port;
  if (state.config.lanPort !== port) fail(new Error('the listening port was not saved'));
  const WebSocket = require(${JSON.stringify(require.resolve('ws'))});
  const client = new WebSocket('ws://127.0.0.1:' + port);
  client.on('error', fail);
  client.on('open', () => {
    setTimeout(() => {
      if (server.clients.size !== 1) fail(new Error('the listener did not accept the connection'));
      gateway.stopLan();
      console.log('lan listener ok');
      process.exit(0);
    }, 50);
  });
});
`;
    const run = spawnSync(process.execPath, ['-e', gatewayProbe], { cwd: dir, encoding: 'utf8', timeout: 30_000 });
    assert.equal(run.status, 0, `the bundled remote gateway could not start its LAN listener:\n${run.stdout}\n${run.stderr}`);
    assert.match(run.stdout, /lan listener ok/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

remoteLanListener().then(
  () => console.log('main bundle: externals, relative resolves, top-level load and bundled LAN listener ok'),
  (error) => {
    console.error(error);
    process.exitCode = 1;
  },
);
