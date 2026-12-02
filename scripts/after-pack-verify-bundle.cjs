// Checks a packaged app against the main-process bundle
// (scripts/bundle-electron.mjs): package.json starts the bundle, the bundle
// and its worker are in app.asar, the per-file tsc output is not, and every
// package the bundle leaves to node_modules shipped.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const asar = require('@electron/asar');
const {
  BUNDLE_DIR, BUNDLE_EXTERNAL_PACKAGES, RUNTIME_IMPORTED_PACKAGES,
} = require('./electron-bundle-externals.cjs');

function verifyPackagedMainBundle(resourcesDir) {
  const asarPath = path.join(resourcesDir, 'app.asar');
  const entries = new Set(asar.listPackage(asarPath).map((entry) => entry.replace(/\\/g, '/')));
  const unpackedDir = path.join(resourcesDir, 'app.asar.unpacked');
  const shipped = (rel) => entries.has(`/${rel}`) || fs.existsSync(path.join(unpackedDir, rel));

  const manifest = JSON.parse(asar.extractFile(asarPath, 'package.json').toString('utf8'));
  assert.equal(manifest.main, `${BUNDLE_DIR}/main.cjs`, 'packaged package.json must start the main-process bundle');
  for (const file of ['main.cjs', 'project-tree-watch-worker.cjs']) {
    assert.ok(shipped(`${BUNDLE_DIR}/${file}`), `packaged app is missing ${BUNDLE_DIR}/${file}`);
  }
  assert.ok(!shipped('dist-electron/electron/main.js'), 'per-file tsc output must not ship beside the bundle');
  // Data files read by path from the bundle.
  for (const rel of ['dist-electron/electron/remote/secure-channel.cjs', 'dist-electron/electron/design/icons.json']) {
    assert.ok(shipped(rel), `packaged app is missing ${rel}`);
  }
  const missing = [...BUNDLE_EXTERNAL_PACKAGES, ...RUNTIME_IMPORTED_PACKAGES]
    .filter((name) => !shipped(`node_modules/${name}/package.json`));
  assert.deepEqual(missing, [], `packaged app is missing packages the bundle loads from node_modules: ${missing.join(', ')}`);
  console.log(`  • verified main-process bundle  external packages=${BUNDLE_EXTERNAL_PACKAGES.length + RUNTIME_IMPORTED_PACKAGES.length}`);
}

module.exports = { verifyPackagedMainBundle };

if (require.main === module) {
  const resourcesDir = process.argv[2];
  assert.ok(resourcesDir, 'usage: node scripts/after-pack-verify-bundle.cjs <resources-dir>');
  verifyPackagedMainBundle(path.resolve(resourcesDir));
}
