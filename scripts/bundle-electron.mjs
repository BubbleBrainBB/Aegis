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
import { writeFile, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { root, outDir, SEPARATE_ENTRIES, mainBundleOptions } from './electron-bundle-options.mjs';

await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });

const result = await build(mainBundleOptions({
  entryPoints: {
    main: 'src/electron/main.ts',
    ...SEPARATE_ENTRIES,
  },
  outdir: outDir,
}));

await writeFile(path.join(outDir, 'meta.json'), JSON.stringify(result.metafile));
for (const [file, info] of Object.entries(result.metafile.outputs)) {
  if (!file.endsWith('.cjs')) continue;
  console.log(`bundle: ${path.relative(root, file)} ${(info.bytes / 1024).toFixed(0)} KB`);
}
