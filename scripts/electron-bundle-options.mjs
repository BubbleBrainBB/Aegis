// The esbuild settings of the packaged main-process bundle. Shared by
// scripts/bundle-electron.mjs and scripts/tests/main-bundle-load.test.cjs, so
// the test can bundle a single module exactly the way packaging does (same
// package export conditions, same CJS interop) and exercise it.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { BUNDLE_EXTERNAL_PACKAGES, BUNDLE_DIR } = require('./electron-bundle-externals.cjs');

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = path.join(root, 'src');
export const outDir = path.join(root, BUNDLE_DIR);

// Files the main process starts by path (worker threads). Each becomes its own
// bundle next to main.cjs; `require.resolve('./<name>')` in the source is
// pointed at it.
export const SEPARATE_ENTRIES = {
  'project-tree-watch-worker': 'src/electron/libs/project-tree-watch-worker.ts',
};

// tsc puts src/<dir>/x.ts at dist-electron/<dir>/x.js, and the build scripts
// put data files (fonts, prompts, widget libs, native addons) beside them.
// Inside the bundle every module shares the bundle's own __dirname, so each
// source file's __dirname / __filename is rewritten to where tsc would have
// put it. That keeps every existing path computation pointing at the same
// files without touching the sources.
const sourcePathsPlugin = {
  name: 'aegis-source-paths',
  setup(b) {
    b.onLoad({ filter: /[\\/]src[\\/].*\.(c|m)?ts$/ }, async (args) => {
      let contents = await readFile(args.path, 'utf8');
      const relDir = path.relative(srcDir, path.dirname(args.path)).split(path.sep).join('/');
      const relFile = path.relative(srcDir, args.path).split(path.sep).join('/').replace(/\.(c|m)?ts$/, '.js');
      if (/\b__dirname\b|\b__filename\b/.test(contents)) {
        contents = contents
          .replace(/\b__dirname\b/g, `require("path").join(__dirname, "..", ${JSON.stringify(relDir)})`)
          .replace(/\b__filename\b/g, `require("path").join(__dirname, "..", ${JSON.stringify(relFile)})`);
      }
      contents = contents.replace(/require\.resolve\((['"])\.\/([\w-]+)\1\)/g, (match, _q, name) =>
        SEPARATE_ENTRIES[name] ? `require("path").join(__dirname, ${JSON.stringify(`${name}.cjs`)})` : match
      );
      return { contents, loader: 'ts' };
    });
  },
};

/** esbuild options for `entryPoints` written to `outdir` as .cjs files. */
export function mainBundleOptions({ entryPoints, outdir }) {
  return {
    absWorkingDir: root,
    entryPoints,
    outdir,
    outExtension: { '.js': '.cjs' },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['electron', ...BUNDLE_EXTERNAL_PACKAGES],
    // Keep identifiers readable in stack traces from users' logs; whitespace
    // and syntax minification already take most of the size.
    minifyWhitespace: true,
    minifySyntax: true,
    keepNames: true,
    legalComments: 'none',
    metafile: true,
    logLevel: 'warning',
    plugins: [sourcePathsPlugin],
  };
}
