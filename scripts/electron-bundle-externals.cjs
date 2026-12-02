// Shared by scripts/bundle-electron.mjs and electron-builder.config.cjs.
//
// Packages the main-process bundle does not inline. They (and their
// dependencies) still ship in app.asar's node_modules:
// - native addons, which locate their .node files relative to themselves;
// - packages that read their own files or start their own scripts at runtime.
// The agent SDKs are loaded with a runtime `import()` the bundler cannot see
// (see *-sdk-loader.ts); RUNTIME_IMPORTED_PACKAGES lists them so packaging
// keeps them.
const BUNDLE_DIR = 'dist-electron/bundle';

const BUNDLE_EXTERNAL_PACKAGES = [
  'better-sqlite3',
  'node-pty',
];

const RUNTIME_IMPORTED_PACKAGES = [
  '@anthropic-ai/claude-agent-sdk',
  '@bubblebrain-ai/bubble',
  '@deepseek-ai/dsh-sdk-client',
  '@earendil-works/pi-coding-agent',
  '@qoder-ai/qoder-agent-sdk',
  'zod',
];

module.exports = { BUNDLE_DIR, BUNDLE_EXTERNAL_PACKAGES, RUNTIME_IMPORTED_PACKAGES };
