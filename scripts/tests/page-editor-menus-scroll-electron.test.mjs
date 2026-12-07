// The page editor's menus in a real page, while things scroll: the slash
// menu's list is longer than the menu is tall, so it has to scroll without
// closing; the menus go along when the text scrolls and leave once their
// place in it is out of sight; something else scrolling leaves them alone.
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
      reject(new Error(`Page editor menus Electron check timed out\n${stdout}\n${stderr}`));
    }, 90_000);
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('exit', (code) => {
      clearTimeout(timeout);
      if (code === 0) resolve(stdout);
      else reject(new Error(`Page editor menus Electron check exited with ${code}\n${stdout}\n${stderr}`));
    });
  });
}

async function writeHarness(tmpDir) {
  const harness = `
import React, { useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { EditorSelection } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { usePageEditorMenus } from '/src/ui/components/pages/page-editor-menus.tsx';
import '/src/ui/index.css';

// The window is never shown, so the editor is told it has the focus it was given.
Object.defineProperty(document, 'hasFocus', { value: () => true });

const LINES = Array.from({ length: 120 }, (_, index) => (index === 8 ? '' : 'Line ' + (index + 1) + ' of the page'));
const DOC = LINES.join('\\n');
const SLASH_AT = LINES.slice(0, 8).join('\\n').length + 1;
const PAGES = ['Roadmap', 'Notes', 'Ideas', 'Draft'].map((title, index) => ({ id: 'page-' + index, title, updatedAt: 100 - index }));

const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))));
const box = (rect) => (rect ? { left: Math.round(rect.left), top: Math.round(rect.top), bottom: Math.round(rect.bottom) } : null);

function snapshot() {
  const view = window.__view;
  const menu = document.querySelector('[data-page-slash-menu]');
  const bar = document.querySelector('[data-page-selection-bar]');
  const active = menu?.querySelector('[aria-selected="true"]');
  const menuRect = menu?.getBoundingClientRect();
  const activeRect = active?.getBoundingClientRect();
  return {
    menu: box(menuRect),
    items: menu ? menu.querySelectorAll('[role="option"]').length : 0,
    listScroll: menu ? Math.round(menu.scrollTop) : null,
    listScrollMax: menu ? Math.round(menu.scrollHeight - menu.clientHeight) : null,
    slash: box(view.coordsAtPos(SLASH_AT)),
    active: active?.getAttribute('data-page-slash-item') || null,
    activeInSight: Boolean(menuRect && activeRect && activeRect.top >= menuRect.top - 0.5 && activeRect.bottom <= menuRect.bottom + 0.5),
    bar: box(bar?.getBoundingClientRect()),
    selection: box(view.state.selection.main.empty ? null : view.coordsAtPos(view.state.selection.main.from, 1)),
    textScroll: Math.round(document.querySelector('[data-text-scroller]').scrollTop),
  };
}

const after = async (run) => {
  run();
  await frames();
  return snapshot();
};

function Harness() {
  const viewRef = useRef(null);
  const hostRef = useRef(null);
  const menus = usePageEditorMenus(() => viewRef.current, { pages: PAGES, pageId: 'page-3', onAsk() {}, onComment() {} });
  useEffect(() => {
    const view = new EditorView({ doc: DOC, extensions: menus.extensions, parent: hostRef.current });
    viewRef.current = view;
    window.__view = view;
    const key = (name) => view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: name, code: name, keyCode: name === 'ArrowDown' ? 40 : 38, bubbles: true, cancelable: true }));
    const text = () => document.querySelector('[data-text-scroller]');
    window.__AegisPageMenusVerify = {
      ready: true,
      snapshot,
      typeSlash: () => after(() => {
        view.focus();
        view.dispatch({ changes: { from: SLASH_AT, insert: '/' }, selection: EditorSelection.cursor(SLASH_AT + 1), userEvent: 'input.type' });
      }),
      scrollList: (top) => after(() => { document.querySelector('[data-page-slash-menu]').scrollTop = top; }),
      scrollOther: (top) => after(() => { document.querySelector('[data-other-scroller]').scrollTop = top; }),
      scrollText: (by) => after(() => { text().scrollTop += by; }),
      keys: async (name, times) => {
        for (let index = 0; index < times; index += 1) {
          key(name);
          await frames();
        }
        return snapshot();
      },
      select: (line) => after(() => {
        const at = view.state.doc.line(line);
        view.focus();
        view.dispatch({ selection: EditorSelection.range(at.from, at.from + 6) });
      }),
    };
    return () => view.destroy();
  }, []);
  return (
    <div style={{ display: 'flex', gap: 24, padding: 24, background: 'var(--bg-primary)', color: 'var(--text-primary)' }}>
      {/* The page's text scrolls in a box around the editor, as in the Pages view. */}
      <div data-text-scroller style={{ width: 560, height: 420, overflow: 'auto' }}>
        <div ref={hostRef} />
      </div>
      <div data-other-scroller style={{ width: 160, height: 200, overflow: 'auto' }}>
        <div style={{ height: 2000 }} />
      </div>
      {menus.overlays}
    </div>
  );
}

createRoot(document.getElementById('root')).render(<Harness />);
`;

  const main = `
const { app, BrowserWindow } = require('electron');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

app.commandLine.appendSwitch('disable-gpu');
app.whenReady().then(async () => {
  const win = new BrowserWindow({ webPreferences: { backgroundThrottling: false }, width: 1000, height: 900, show: false });
  const consoleErrors = [];
  win.webContents.on('console-message', (_event, level, message) => {
    if (level >= 3) consoleErrors.push(message);
  });
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const qa = (call) => js('window.__AegisPageMenusVerify.' + call);
  try {
    await win.loadURL(process.env.AEGIS_PAGE_MENUS_VERIFY_URL);
    for (let index = 0; index < 100 && !(await js('Boolean(window.__AegisPageMenusVerify?.ready)')); index += 1) await delay(100);
    const result = {};
    result.opened = await qa('typeSlash()');
    result.listScrolled = await qa('scrollList(150)');
    result.otherScrolled = await qa('scrollOther(300)');
    result.textScrolled = await qa('scrollText(60)');
    result.keysDown = await qa('keys("ArrowDown", 10)');
    result.keysToEnd = await qa('keys("ArrowDown", 3)');
    result.keysWrapped = await qa('keys("ArrowDown", 1)');
    result.keysBack = await qa('keys("ArrowUp", 1)');
    result.textScrolledAway = await qa('scrollText(1200)');
    result.textScrolledBack = await qa('scrollText(-1260)');
    result.selected = await qa('select(14)');
    result.selectionListless = await qa('scrollOther(600)');
    result.selectionScrolled = await qa('scrollText(40)');
    result.selectionScrolledAway = await qa('scrollText(1200)');
    console.log(JSON.stringify({ ok: true, result, consoleErrors }));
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
  const tmpDir = await mkdtemp(path.join(qaRoot, 'page-editor-menus-'));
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
      AEGIS_PAGE_MENUS_VERIFY_URL: new URL(`${harnessPath}/index.html`, baseUrl).href,
    });
    const resultLine = stdout.trim().split('\n').filter(Boolean).pop();
    assert.ok(resultLine, 'Electron did not return the page editor menu results');
    const { ok, result } = JSON.parse(resultLine);
    assert.equal(ok, true);
    if (process.env.AEGIS_PAGE_MENUS_VERIFY_PRINT) console.log(JSON.stringify(result, null, 1));

    // The agent, ten blocks and three other pages: more than the menu shows at once.
    const { opened } = result;
    assert.ok(opened.menu, 'typing / at the start of a line opens the menu');
    assert.equal(opened.items, 14);
    assert.ok(opened.listScrollMax > 100, `the list is longer than the menu (${opened.listScrollMax}px to scroll)`);
    const under = (state) => state.menu.top - state.slash.bottom;
    assert.equal(under(opened), 6, 'the menu opens under the /');

    assert.ok(result.listScrolled.menu, 'scrolling the list keeps the menu open');
    assert.equal(result.listScrolled.listScroll, 150);
    assert.deepEqual(result.listScrolled.menu, opened.menu, 'scrolling the list leaves the menu in place');

    assert.deepEqual(result.otherScrolled.menu, opened.menu, 'something else scrolling leaves the menu alone');

    const moved = result.textScrolled;
    assert.ok(moved.menu, 'scrolling the text keeps the menu open');
    assert.equal(moved.slash.top, opened.slash.top - 60, 'the text moved up by what was scrolled');
    assert.equal(under(moved), 6, 'the menu went along with its /');
    assert.equal(moved.listScroll, 150, 'and kept where its list was');

    assert.equal(result.keysDown.active, 'divider');
    assert.equal(result.keysDown.activeInSight, true, 'the keys keep the highlighted row in sight');
    assert.ok(result.keysDown.menu, 'the list scrolling for the keys keeps the menu open');
    assert.equal(result.keysToEnd.active, 'page:page-2');
    assert.equal(result.keysToEnd.listScroll, result.keysToEnd.listScrollMax, 'the last row brings the end of the list');
    assert.equal(result.keysWrapped.active, 'ask');
    assert.equal(result.keysWrapped.listScroll, 0, 'the first row brings the top of the list, its heading too');
    assert.equal(result.keysBack.active, 'page:page-2');
    assert.equal(result.keysBack.activeInSight, true);

    assert.equal(result.textScrolledAway.menu, null, 'the menu goes once its / is out of sight');
    assert.ok(result.textScrolledBack.menu, 'and is back when its / is in sight again');
    assert.equal(under(result.textScrolledBack), 6);

    const { selected } = result;
    assert.ok(selected.bar, 'selected text has its bar');
    const over = (state) => state.selection.top - state.bar.top;
    assert.deepEqual(result.selectionListless.bar, selected.bar, 'something else scrolling leaves the bar alone');
    assert.ok(result.selectionScrolled.bar, 'scrolling the text keeps the bar');
    assert.equal(result.selectionScrolled.selection.top, selected.selection.top - 40);
    assert.equal(over(result.selectionScrolled), over(selected), 'the bar went along with the selection');
    assert.equal(result.selectionScrolledAway.bar, null, 'the bar goes once the selection is out of sight');

    console.log('page editor menus Electron check passed');
  } finally {
    if (server) await server.close();
    await rm(tmpDir, { recursive: true, force: true });
  }
}

await main();
