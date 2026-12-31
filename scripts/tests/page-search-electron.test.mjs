// Real sidebar buttons, editor and page search, with an in-memory database.
// QA_CAPTURE=<dir> keeps the comparison screenshots.
import electron from 'electron';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'vite';
import { waitForDesignExit } from './design-process.mjs';

const root = process.cwd();
const fixtures = path.join(root, 'dev-fixtures');
await mkdir(fixtures, { recursive: true });
const tmp = await mkdtemp(path.join(fixtures, 'page-search-'));

const harness = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { AppearancePreferences } from '/src/ui/components/AppearancePreferences';
import { App } from '/src/ui/App';
import { useAppStore } from '/src/ui/store/useAppStore';
import { usePageStore } from '/src/ui/store/usePageStore';
import '/src/ui/index.css';

window.qa = { pages: usePageStore, app: useAppStore, seed() {
  const draft = useAppStore.getState().createDraftSession('/projects/Atlas');
  const base = useAppStore.getState().sessions[draft];
  const sessions = {};
  for (const [id, title] of [['a', '春季发布计划'], ['b', '发布前检查'], ['c', '工作笔记']]) {
    sessions[id] = { ...base, id, title, isDraft: false, messages: [], hydrated: true, updatedAt: Date.now() };
  }
  useAppStore.setState({ connected: true, sessionsLoaded: true, activeSessionId: 'c', sessions, sidebarCollapsed: false });
  usePageStore.setState({ sidebarOpen: true, dockOpen: false });
}};
createRoot(document.getElementById('root')).render(<AppearancePreferences><App/></AppearancePreferences>);
`;

async function regression() {
  const { app, BrowserWindow, ipcMain } = require('electron');
  const assert = require('node:assert/strict');
  const fs = require('node:fs');
  const path = require('node:path');
  const { DatabaseSync } = require('node:sqlite');
  const { PageStore } = require(path.resolve('dist-electron/electron/libs/pages/store.js'));
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  app.setPath('userData', path.join(__dirname, 'profile'));
  await app.whenReady();
  ipcMain.on('get-ui-resume-state-sync', e => { e.returnValue = null; });
  ipcMain.on('renderer-state:get-all-sync', e => { e.returnValue = { 'aegis-onboarding-complete': '1' }; });
  ipcMain.on('save-ui-resume-state-sync', e => { e.returnValue = true; });
  ipcMain.on('renderer-state:set', () => {});
  ipcMain.handle('set-theme', () => {});
  ipcMain.handle('get-session-organization', () => ({ sessions: {}, sections: [], projectSources: {} }));
  ipcMain.handle('list-sidebar-pull-requests', () => ({}));
  ipcMain.handle('get-agent-runtime-directory', () => ({ entries: [], readyCount: 1, checkedAt: Date.now() }));
  ipcMain.handle('get-user-profile', () => ({ displayName: 'Atlas', handle: 'atlas' }));
  // Keep unrelated app services offline in this profile.
  for (const name of ['bubble', 'codex', 'claude', 'deepseek', 'devin', 'grok', 'kimi', 'minimax', 'opencode', 'pi', 'qoder', 'antigravity']) {
    ipcMain.handle('get-' + name + '-model-config', () => ({ options: [], availableModels: [] }));
  }
  for (const channel of ['bots-list', 'bots-tasks', 'follow-up-list', 'get-environment-editor-launchers', 'get-session-sources',
    'list-session-pull-requests', 'list-settled-worktree-sessions', 'remote-hosts', 'remote-task-states', 'workflow-list']) {
    ipcMain.handle(channel, () => []);
  }
  for (const channel of ['get-project-tree', 'get-session-goal', 'ios-simulator:project', 'main-bot-session-id', 'page-focus', 'remote-accent']) {
    ipcMain.handle(channel, () => null);
  }
  ipcMain.handle('get-git-overview', () => ({ ok: false, hasRepo: false, branchChanges: null, totalChanges: 0 }));
  ipcMain.handle('get-git-branches', () => ({ ok: false, entries: [] }));
  ipcMain.handle('get-window-shell-state', () => ({ rounded: true, fullScreen: false }));
  ipcMain.handle('get-update-status', () => ({ status: 'idle' }));
  ipcMain.handle('get-app-preferences', () => require(path.resolve('dist-electron/shared/app-preferences.js')).DEFAULT_APP_PREFERENCES);

  const db = new PageStore(new DatabaseSync(':memory:'));
  const notes = db.create({ title: '工作笔记', content: '整理本周的产品反馈。' }).page;
  const plan = db.create({ title: '春季发布计划', content: '三月上线。' }).page;
  const child = db.create({ title: '上线清单', content: '确认发布窗口，核对各平台版本号。', parentId: plan.id }).page;
  db.update(notes.id, { pinned: true });
  ipcMain.handle('pages-list', () => db.list());
  ipcMain.handle('page-read', (_, id) => db.read(id));
  ipcMain.handle('page-comments', () => []);
  ipcMain.handle('page-files', () => null);
  ipcMain.handle('page-update', (_, id, patch) => db.update(id, patch));
  const slow = Promise.withResolvers();
  const requested = Promise.withResolvers();
  ipcMain.handle('pages-search', async (_, query) => {
    if (query === '窗口') {
      requested.resolve();
      await slow.promise;
    }
    return db.search(query);
  });

  const win = new BrowserWindow({
    width: 1200, height: 800, titleBarStyle: 'hidden', trafficLightPosition: { x: 15, y: 15 },
    webPreferences: { backgroundThrottling: false, preload: path.resolve('dist-electron/electron/preload.cjs') },
  });
  const wc = win.webContents;
  const errors = [];
  wc.on('console-message', e => { if (e.level === 'error') errors.push(e.message); });
  const js = code => wc.executeJavaScript(code, true);
  const until = async (code, message) => {
    for (let i = 0; i < 150; i++) {
      if (await js(code)) return;
      await delay(60);
    }
    throw Error('Timed out: ' + message);
  };
  const shot = async name => {
    if (!process.env.QA_CAPTURE) return;
    await delay(200);
    fs.mkdirSync(process.env.QA_CAPTURE, { recursive: true });
    fs.writeFileSync(path.join(process.env.QA_CAPTURE, name + '.png'), (await wc.capturePage()).toPNG());
  };
  const click = async selector => {
    const point = selector ? await js(`(() => {
      const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
    })()`) : { x: 80, y: 650 };
    for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) wc.sendInputEvent({ type, ...point, button: 'left', clickCount: 1 });
    await delay(50);
  };
  const key = async (keyCode, modifiers = []) => {
    for (const type of ['keyDown', 'keyUp']) wc.sendInputEvent({ type, keyCode, modifiers });
    await delay(60);
  };
  const mod = [process.platform === 'darwin' ? 'meta' : 'control'];
  const search = '.aegis-sidebar-panel button[aria-label="Search"]';
  const focused = 'document.activeElement.matches("[cmdk-input]")';
  const dialog = 'document.querySelector("[role=dialog] [cmdk-input]")';
  const closed = () => until('!' + dialog, 'dismiss');
  const restored = () => until(`document.activeElement.matches(${JSON.stringify(search)})`, 'return focus');
  const selected = () => js('document.querySelector("[cmdk-item][data-selected=true]")?.dataset.value');
  const editor = id => until(`!!document.querySelector('[data-page-editor="${id}"] .cm-content')`, 'page ' + id);
  const enter = async text => {
    await js('document.activeElement.select()');
    await wc.insertText(text);
  };
  const open = async () => {
    await click(search);
    await until(dialog + ' && ' + focused, 'search input focus');
    assert.equal(await js(dialog + '.value'), '');
  };
  try {
    await win.loadURL(process.env.QA_URL);
    wc.debugger.attach('1.3');
    await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    await until('!!window.qa', 'renderer');
    await delay(600);
    await js(`qa.seed(); qa.pages.getState().open('${notes.id}')`);
    await delay(400);
    await open();
    await enter('发布');
    await until('document.querySelectorAll("[cmdk-item][data-value^=thread]").length === 2', 'Home results');
    await shot('home');
    await key('Escape');
    await closed();
    await click('nav[aria-label="Sections"] button[aria-label="Pages"]');
    await editor(notes.id);
    await delay(400);
    await js('document.querySelector("[data-page-editor] .cm-content").focus()');
    await key('f', mod);
    assert.equal(await js('!!' + dialog + ' || qa.app.getState().inSessionSearchOpen'), false);
    await key('Escape');
    await js('document.querySelector("[data-page-editor] .cm-content").focus()');
    await wc.insertText('草稿');
    await open();
    assert.equal(await selected(), 'page:' + notes.id);
    await shot('pages-initial');
    assert.ok(await js('document.querySelector("[data-page-editor] .cm-content").textContent.includes("草稿")'));
    await key('k', mod);
    assert.equal(await js('qa.app.getState().searchPaletteOpen'), false);
    await js('document.activeElement.addEventListener("compositionstart", () => qa.composing = true)');
    await wc.debugger.sendCommand('Input.imeSetComposition', { text: 'fabu', selectionStart: 4, selectionEnd: 4 });
    assert.equal(await js('qa.composing'), true);
    await wc.debugger.sendCommand('Input.insertText', { text: '发布' });
    await until('document.querySelectorAll("[cmdk-item] mark").length === 2', 'title and snippet');
    assert.equal(await selected(), 'page:' + plan.id);
    await shot('pages');
    await js(`for (const key of ['ArrowDown', 'Enter', 'Escape']) document.activeElement.dispatchEvent(
      new KeyboardEvent('keydown', { key, isComposing: true, bubbles: true, cancelable: true }))`);
    assert.equal(await selected(), 'page:' + plan.id);
    await key('Down');
    assert.equal(await selected(), 'page:' + child.id);
    await key('Return');
    await closed();
    await editor(child.id);
    await restored();
    assert.ok(db.read(notes.id).content.includes('草稿'));
    await shot('opened');
    await open();
    await enter('窗口');
    await Promise.race([requested.promise, delay(5000).then(() => { throw Error('Slow search never started'); })]);
    await enter('不存在的文稿');
    await key('Return');
    await until('document.querySelector("[cmdk-empty]")?.textContent.includes("No pages found")', 'empty');
    slow.resolve();
    await delay(150);
    assert.equal(await js('document.querySelectorAll("[cmdk-item]").length'), 0, 'late results ignored');
    await shot('empty');
    const added = db.create({ title: '不存在的文稿' }).page;
    await js('qa.pages.getState().refresh()');
    await until('document.querySelector("[cmdk-item]")?.dataset.value === "page:' + added.id + '"', 'refresh during search');
    await enter('新查询');
    await key('Return');
    assert.ok(await js(focused), 'Enter while waiting for results should not pick the old row');
    await key('Escape');
    await restored();
    await open();
    await click(null);
    await restored();
    await open();
    await enter('春季 三月');
    const target = `[cmdk-item][data-value="page:${plan.id}"]`;
    await until(`!!document.querySelector('${target}')`, 'title and body across terms');
    await click(target);
    await closed();
    await editor(plan.id);
    await restored();
    await key('k', mod);
    await until(dialog + '?.placeholder.includes("sessions")', 'Pages keeps global task shortcut');
    await key('Escape');
    await closed();
    await click('nav[aria-label="Sections"] button[aria-label="Home"]');
    await delay(450);
    await key('k', mod);
    await until(dialog + '?.placeholder.includes("sessions")', 'Home shortcut');
    await key('Escape');
    await closed();
    assert.deepEqual(errors, []);
    console.log('PASS Pages search, keyboard, IME, editor, focus, mouse, late results, live updates and Home');
  } catch (error) {
    console.error(errors, await js('document.activeElement.outerHTML.slice(0,260)'));
    await shot('failure');
    throw error;
  }
}

let server;
try {
  await writeFile(path.join(tmp, 'index.html'), '<!doctype html><html><body style="margin:0"><div id="root"></div><script type="module" src="./harness.tsx"></script></body></html>');
  await writeFile(path.join(tmp, 'harness.tsx'), harness);
  await writeFile(path.join(tmp, 'main.cjs'), `(${regression})().then(() => require('electron').app.exit(0), e => {console.error(e); require('electron').app.exit(1)})`);
  server = await createServer({ root, cacheDir: path.join(tmp, 'vite-cache'), server: { hmr: false, host: '127.0.0.1', port: 0 } });
  await server.listen();
  const url = new URL(path.relative(root, tmp) + '/index.html', server.resolvedUrls.local[0]).href;
  const env = { ...process.env, QA_URL: url, DEV_SERVER_URL: server.resolvedUrls.local[0] };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electron, [path.join(tmp, 'main.cjs')], { env, stdio: 'inherit' });
  await waitForDesignExit(child, 120000, 'Pages search');
} finally {
  await server?.close();
  await rm(tmp, { recursive: true, force: true, maxRetries: 5 });
}
