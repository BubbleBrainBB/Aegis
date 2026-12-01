const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Arch } = require('builder-util');
const asar = require('@electron/asar');
const {
  verifyDeepseekSdkResolution, findUnresolvedPackagedDependencies, UNUSED_SDK_LAUNCHER,
} = require('./deepseek-sdk-closure.cjs');

// Packages electron-builder.json excludes on purpose (see the comments there).
const INTENTIONALLY_EXCLUDED = new Set(['@tabler/icons-react', 'typescript']);

const PROJECT_DIR = path.resolve(__dirname, '..');

const REQUIRED_RUNTIME_PATHS = [
  'runtime-bin.mjs',
  'runtime-resume-shim.mjs',
  'runtime-stream-shim.mjs',
  'runtime-project-roots.mjs',
  'runtime-project-roots-windows.mjs',
  'cordis.yml',
  'package.json',
  'node_modules/@deepseek-ai/dsh-app-boot',
  'node_modules/@deepseek-ai/dsh-sdk-jsonrpc-server',
  'node_modules/@deepseek-ai/dsh-llm-deepseek',
  'node_modules/@deepseek-ai/dsh-mcp-client',
  'node_modules/@deepseek-ai/dsh-attachment-local',
  'node_modules/sharp',
];

function verifyPackagedDeepseekRuntime(resourcesDir, platform, arch) {
  const profileDir = path.join(resourcesDir, 'deepseek-harness');
  const requiredPaths = [...REQUIRED_RUNTIME_PATHS];
  if (platform && arch) {
    requiredPaths.push(
      `node_modules/@koromix/koffi-${platform}-${arch}`,
      `node_modules/@vscode/ripgrep-${platform}-${arch}`,
      `node_modules/@img/sharp-${platform}-${arch}`
    );
    if (platform === 'darwin' || platform === 'linux') {
      requiredPaths.push(`node_modules/@deepseek-ai/node-addon-system-${platform}-${arch}`);
      requiredPaths.push(`node_modules/@img/sharp-libvips-${platform}-${arch}`);
    }
  }
  for (const relativePath of requiredPaths) {
    assert.ok(
      fs.existsSync(path.join(profileDir, relativePath)),
      `packaged DeepSeek Harness runtime is missing ${relativePath}`
    );
  }
  console.log(`  • verified bundled DeepSeek Harness runtime  profile=${profileDir}`);
}

// The main process imports @deepseek-ai/dsh-sdk-client from app.asar. That
// package's runtime graph includes peerDependencies, which electron-builder
// does not follow when collecting node_modules — assert every resolved path shipped.
// A package may legitimately live in app.asar.unpacked instead (smartUnpack
// moves anything with native binaries there), so accept either location.
function verifyPackagedDeepseekSdk(resourcesDir, projectDir, platform, arch) {
  const asarPath = path.join(resourcesDir, 'app.asar');
  assert.ok(fs.existsSync(asarPath), `packaged app is missing ${asarPath}`);
  const lock = JSON.parse(fs.readFileSync(path.join(projectDir, 'package-lock.json'), 'utf8'));
  const entries = new Set(asar.listPackage(asarPath).map((entry) => entry.replace(/\\/g, '/')));
  const unpackedDir = path.join(resourcesDir, 'app.asar.unpacked');
  const manifests = new Map();
  const readManifest = (packagePath) => {
    if (manifests.has(packagePath)) return manifests.get(packagePath);
    const asarEntry = `/${packagePath}/package.json`;
    // @electron/asar resolves entries by splitting on path.sep, so the lookup
    // key must use the host separator (backslashes on Windows).
    const asarLookup = asarEntry.slice(1).split('/').join(path.sep);
    const unpackedFile = path.join(unpackedDir, packagePath, 'package.json');
    let manifest;
    if (entries.has(asarEntry)) {
      manifest = asar.extractFile(asarPath, asarLookup).toString('utf8');
    } else if (fs.existsSync(unpackedFile)) {
      manifest = fs.readFileSync(unpackedFile, 'utf8');
    }
    const parsed = manifest ? JSON.parse(manifest) : null;
    manifests.set(packagePath, parsed);
    return parsed;
  };
  const count = verifyDeepseekSdkResolution(lock.packages ?? {}, readManifest, { platform, arch });
  assert.equal(
    readManifest(`node_modules/${UNUSED_SDK_LAUNCHER}`),
    null,
    `packaged app must not ship the unused ${UNUSED_SDK_LAUNCHER} CLI graph; build with electron-builder.config.cjs`
  );
  const rootDependencies = Object.keys(
    JSON.parse(fs.readFileSync(path.join(projectDir, 'package.json'), 'utf8')).dependencies ?? {}
  );
  const unresolved = findUnresolvedPackagedDependencies(rootDependencies, readManifest, {
    ignore: INTENTIONALLY_EXCLUDED,
  });
  assert.deepEqual(unresolved, [], `packaged app is missing required dependencies:\n${unresolved.join('\n')}`);
  console.log(`  • verified packaged production dependency graph  roots=${rootDependencies.length}`);
  console.log(
    `  • verified bundled DeepSeek SDK client graph  packages=${count} asar=${asarPath}`
  );
}

async function afterPack(context) {
  const platform = context.electronPlatformName;
  const arch = Arch[context.arch];
  const resourcesDir =
    platform === 'darwin'
      ? path.join(
          context.appOutDir,
          `${context.packager.appInfo.productFilename}.app`,
          'Contents',
          'Resources'
        )
      : path.join(context.appOutDir, 'resources');
  verifyPackagedDeepseekRuntime(resourcesDir, platform, arch);
  verifyPackagedDeepseekSdk(resourcesDir, context.packager.projectDir, platform, arch);
  require('./after-pack-verify-bundle.cjs').verifyPackagedMainBundle(resourcesDir);
}

module.exports = afterPack;
module.exports.verifyPackagedDeepseekRuntime = verifyPackagedDeepseekRuntime;
module.exports.verifyPackagedDeepseekSdk = verifyPackagedDeepseekSdk;

if (require.main === module) {
  const resourcesDir = process.argv[2];
  assert.ok(resourcesDir, 'usage: node scripts/after-pack-verify-deepseek.cjs <resources-dir>');
  verifyPackagedDeepseekRuntime(path.resolve(resourcesDir), process.argv[3], process.argv[4]);
  verifyPackagedDeepseekSdk(path.resolve(resourcesDir), PROJECT_DIR, process.argv[3], process.argv[4]);
}
