// Chat markdown in a real page: a link too long for a narrow column is cut
// with an ellipsis and stays inside the column. A chip wider than its column
// by a fraction of a pixel gave the answer a sideways scrollbar that had
// nothing to scroll (the conversation floating over a page is 460px wide).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, '../..');
const electronBin = path.join(
  projectRoot,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'electron.cmd' : 'electron'
);

function runElectron(mainPath, extraEnv) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, ...extraEnv };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(electronBin, [mainPath], { cwd: projectRoot, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timeout = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error(`Markdown link chip Electron check timed out\n${stdout}\n${stderr}`));
    }, 90_000);
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('exit', (code) => {
      clearTimeout(timeout);
      if (code === 0) resolve(stdout);
      else reject(new Error(`Markdown link chip Electron check exited with ${code}\n${stdout}\n${stderr}`));
    });
  });
}

const LONG_URL = 'https://example.feishu.cn/docx/FWXFdt9evoBKVcxdjABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdefghijklmnopqrstuvwxyz';
const LONG_FILE = 'src/electron/libs/provider/a-very-long-directory-name/another-long-directory/yet-another-directory/some-adapter-file.ts';

// An answer with the three kinds of chip: a web link, a file named in inline
// code, and a short link that never needs cutting.
const ANSWER = [
  '已全部同步完成并完成回查校验！',
  '',
  `- **飞书文档链接**：${LONG_URL}`,
  `- **文档标题**：\`LibTV\`（同步自 [LibTV](https://example.com/doc) 最新版本）`,
  `- **改动文件**：\`${LONG_FILE}\``,
].join('\n');

// Column widths around the floating conversation's, in quarter pixels: whether
// a fraction of a pixel shows as overflow depends on where it lands.
const WIDTHS = [];
for (let width = 396; width <= 444; width += 0.25) WIDTHS.push(width);

async function writeHarness(tmpDir) {
  const harness = `
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MDContent } from '/src/ui/render/markdown.tsx';
import '/src/ui/index.css';

function measure() {
  const wrapper = document.querySelector('[data-answer-text]');
  const chips = [...wrapper.querySelectorAll('.md-app-link, .md-file-link, .md-inline-file-code')];
  return {
    width: wrapper.getBoundingClientRect().width,
    // What the scrollbar goes by: content wider than the box, or a bar taking height.
    sideways: wrapper.scrollWidth - wrapper.clientWidth,
    bar: wrapper.offsetHeight - wrapper.clientHeight,
    chips: chips.map((chip) => {
      const label = chip.querySelector('.md-link-label, .md-inline-file-code-label') || chip;
      return { kind: chip.className, cut: label.scrollWidth > label.clientWidth };
    }),
  };
}

window.electron = { openExternalUrl: () => Promise.resolve({ ok: true }) };

function Harness() {
  const [state, setState] = useState({ content: '', width: 428 });
  useEffect(() => {
    window.__AegisLinkChipVerify = { ready: true, measure, set: (next) => setState((current) => ({ ...current, ...next })) };
  }, []);
  return (
    <div style={{ width: state.width, background: 'var(--bg-primary)', color: 'var(--text-primary)' }}>
      {/* The wrapper an answer's text has in a message. */}
      <div data-answer-text className="min-w-0 overflow-x-auto">
        <MDContent content={state.content} />
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<Harness />);
`;

  const main = `
const { app, BrowserWindow } = require('electron');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const ANSWER = ${JSON.stringify(ANSWER)};
const WIDTHS = ${JSON.stringify(WIDTHS)};

app.commandLine.appendSwitch('disable-gpu');
app.whenReady().then(async () => {
  const win = new BrowserWindow({ webPreferences: { backgroundThrottling: false }, width: 1000, height: 800, show: false });
  const consoleErrors = [];
  win.webContents.on('console-message', (_event, level, message) => {
    if (level >= 3) consoleErrors.push(message);
  });
  const js = (code) => win.webContents.executeJavaScript(code, true);
  try {
    await win.loadURL(process.env.AEGIS_LINK_CHIP_VERIFY_URL);
    for (let index = 0; index < 100 && !(await js('Boolean(window.__AegisLinkChipVerify?.ready)')); index += 1) await delay(100);
    await js('window.__AegisLinkChipVerify.set(' + JSON.stringify({ content: ANSWER }) + ')');
    for (let index = 0; index < 100; index += 1) {
      if ((await js('window.__AegisLinkChipVerify.measure().chips.length')) >= 3) break;
      await delay(100);
    }
    await js('document.fonts.ready.then(() => true)');
    const measured = [];
    for (const width of WIDTHS) {
      await js('window.__AegisLinkChipVerify.set(' + JSON.stringify({ width }) + ')');
      await js('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
      measured.push(await js('window.__AegisLinkChipVerify.measure()'));
    }
    console.log(JSON.stringify({ ok: true, measured, consoleErrors }));
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
`;

  await writeFile(
    path.join(tmpDir, 'index.html'),
    '<!doctype html><html><body style="margin:0"><div id="root"></div><script type="module" src="./harness.tsx"></script></body></html>'
  );
  await writeFile(path.join(tmpDir, 'harness.tsx'), harness);
  await writeFile(path.join(tmpDir, 'electron-main.cjs'), main);
}

async function main() {
  const qaRoot = path.join(projectRoot, '.aegis-design-qa');
  await mkdir(qaRoot, { recursive: true });
  const tmpDir = await mkdtemp(path.join(qaRoot, 'markdown-link-chip-'));
  let server;
  try {
    await writeHarness(tmpDir);
    server = await createServer({
      root: projectRoot,
      configFile: path.join(projectRoot, 'vite.config.ts'),
      cacheDir: path.join(tmpDir, 'vite-cache'),
      server: { host: '127.0.0.1', port: 0, strictPort: false, watch: { ignored: ['**/.aegis-design-qa/**'] } },
    });
    await server.listen();
    const baseUrl = server.resolvedUrls?.local?.[0];
    const harnessPath = path.relative(projectRoot, tmpDir).split(path.sep).join('/');
    const stdout = await runElectron(path.join(tmpDir, 'electron-main.cjs'), {
      AEGIS_LINK_CHIP_VERIFY_URL: new URL(`${harnessPath}/index.html`, baseUrl).href,
    });
    const resultLine = stdout.trim().split('\n').filter(Boolean).pop();
    assert.ok(resultLine, 'Electron did not return the link chip results');
    const { ok, measured } = JSON.parse(resultLine);
    assert.equal(ok, true);
    assert.equal(measured.length, WIDTHS.length);

    // The case is the one meant: both long chips are cut, the short one is not.
    const [first] = measured;
    const kinds = first.chips.map((chip) => `${chip.kind.includes('md-inline-file-code') ? 'file' : 'link'}:${chip.cut ? 'cut' : 'whole'}`);
    assert.deepEqual(kinds, ['link:cut', 'link:whole', 'file:cut'], 'the long link and the long file name are cut, the short link is whole');

    const scrolling = measured.filter((step) => step.sideways > 0 || step.bar > 0);
    assert.deepEqual(
      scrolling.map((step) => step.width),
      [],
      `a cut link leaves the answer nothing to scroll sideways (${scrolling.length} of ${measured.length} widths did)`
    );

    console.log('markdown link chip Electron check passed');
  } finally {
    if (server) await server.close();
    await rm(tmpDir, { recursive: true, force: true });
  }
}

await main();
