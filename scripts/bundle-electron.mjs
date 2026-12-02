// Bundles the main process for packaged builds.
//
// `tsc` (scripts/transpile-electron.mjs) still builds dist-electron/ file by
// file: dev runs and the test suites load those files. Packaged builds instead
// start from one esbuild bundle (dist-electron/bundle/main.cjs), so a launch
// reads a single file instead of ~1,200 modules, and the npm packages that
// only the main process uses no longer ship in app.asar
// (electron-builder.config.cjs keeps only what the bundle leaves external).
//
// Run after transpile:electron: the bundle reads the data files that step
// writes (design fonts, icons, prompts, widget libs, native addons).
import { build } from 'esbuild';
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUNDLE_EXTERNAL_PACKAGES, BUNDLE_DIR } from './electron-bundle-externals.cjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = path.join(root, 'src');
const outDir = path.join(root, BUNDLE_DIR);

// Files the main process starts by path (worker threads). Each becomes its own
// bundle next to main.cjs; `require.resolve('./<name>')` in the source is
// pointed at it.
const SEPARATE_ENTRIES = {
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

await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });

const result = await build({
  absWorkingDir: root,
  entryPoints: {
    main: 'src/electron/main.ts',
    ...SEPARATE_ENTRIES,
  },
  outdir: outDir,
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
});

await writeFile(path.join(outDir, 'meta.json'), JSON.stringify(result.metafile));
for (const [file, info] of Object.entries(result.metafile.outputs)) {
  if (!file.endsWith('.cjs')) continue;
  console.log(`bundle: ${path.relative(root, file)} ${(info.bytes / 1024).toFixed(0)} KB`);
}
