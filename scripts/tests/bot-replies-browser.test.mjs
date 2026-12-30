// --demo serves the isolated fixture. --electron uses a disposable Electron profile on the test Mac.
import { readFileSync, mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { chromium, _electron } from 'playwright-core';

const HARNESS_ENTRY = '/__bot-replies-harness.tsx';
const HARNESS_HTML = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <style>
      html, body, #root { margin: 0; padding: 0; width: 100%; height: 100%; }
      body { background: var(--bg-primary, #fff); color: var(--text-primary, #111); }
    </style>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="${HARNESS_ENTRY}"></script>
  </body>
</html>`;

const HARNESS_CODE = readFileSync(new URL('./bot-replies-fixture.tsx', import.meta.url), 'utf8');
const harnessPlugin = {
  name: 'bot-replies-harness',
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      if (req.url === '/favicon.ico') {
        res.statusCode = 204;
        res.end();
        return;
      }
      if (req.url === '/' || req.url === '/index.html') {
        const html = await server.transformIndexHtml(req.url, HARNESS_HTML);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(html);
        return;
      }
      next();
    });
  },
  resolveId(id) {
    if (id === HARNESS_ENTRY) return id;
    return null;
  },
  load(id) {
    if (id === HARNESS_ENTRY) return HARNESS_CODE;
    return null;
  },
};

const cacheDir = mkdtempSync(join(tmpdir(), 'bot-replies-vite-'));
const server = await createServer({
  cacheDir,
  configFile: './vite.config.ts',
  plugins: [harnessPlugin],
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
  logLevel: 'silent',
});

const output = process.env.REPLY_CAPTURE;
if (output) mkdirSync(output, { recursive: true });
let browser, temp;
async function run() {
  await server.listen();
  const address = server.httpServer.address();
  const url = `http://127.0.0.1:${address.port}/`;

  if (process.argv.includes('--demo')) {
    console.log('Isolated demo (simulated replies) – open ' + url + '#demo');
    await once(process, 'SIGINT');
    return;
  }
  const viewport = { width: 1280, height: 800 };
  let page;
  if (process.argv.includes('--electron')) {
    const require = createRequire(import.meta.url);
    temp = mkdtempSync(join(tmpdir(), 'aegis-replies-'));
    const entry = join(temp, 'main.cjs');
    writeFileSync(
      entry,
      `
      const {app,BrowserWindow}=require('electron');
      app.setPath('userData', __dirname);
      app.whenReady().then(()=>{
        global.win=new BrowserWindow({width:1280,height:800,useContentSize:true,titleBarStyle:'hidden',webPreferences:{backgroundThrottling:false}});
        global.win.loadURL('about:blank');
      });`,
    );
    browser = await _electron.launch({ executablePath: require('electron'), args: ['--user-data-dir=' + temp, entry] });
    page = await browser.firstWindow();
    await page.waitForLoadState();
  } else {
    browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome', headless: true });
    page = await browser.newPage({ viewport });
  }
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  page.setDefaultTimeout(10000);
  page.setDefaultNavigationTimeout(60000);
  const errors = [];
  page.on('pageerror', (err) => {
    errors.push(err.message);
    console.error('[pageerror]', err.stack || err.message);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.error('[console.error]', msg.text());
  });

  await page.goto(url, { waitUntil: 'networkidle' });
  const pause = async () => page.waitForTimeout(350);
  const shot = async (name) => {
    await pause();
    if (output) await page.screenshot({ path: output + '/' + name + '.png' });
  };
  const click = async (selector) => {
    await page.locator(selector).first().click();
    await pause();
  };
  const update = (id, status) => page.evaluate(([id, status]) => window.qa.update(id, status), [id, status]);
  const current = () => page.evaluate(() => window.qa.store.getState().activeSessionId);
  const author = async (root, name) => {
    const header = page.locator(root + ' [data-reply-author="' + name + '"]:visible').last();
    await header.waitFor();
    assert.match(await header.locator('time').innerText(), /^\d\d:\d\d$/);
    assert.equal((await header.locator('[data-bot-avatar]').boundingBox()).width, 20);
  };
  const edit = '[contenteditable=true]:visible';
  assert.equal(await page.locator('[data-main-titlebar] [data-bot-avatar],[data-main-bot-title]').count(), 0);
  await author('body', 'Aegis');
  await author('body', 'DiDo');
  const source = page.locator('[data-report-task=d1]');
  assert.equal((await source.textContent()).trim(), '公众号与小红书发布模板 #635');
  const chip = (id) => page.locator('[data-main-bot-task=' + id + ']');
  assert.equal(await chip('d1').locator('[data-task-unread]').count(), 1);
  assert.equal(await chip('d1').getAttribute('aria-pressed'), 'false');
  await shot('main');
  await chip('d1').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await shot('unread');
  await click('[data-main-bot-task=d1]');
  const composer = page.locator(edit);
  await composer.first().fill('主对话草稿');
  await composer.last().fill('触控板捏合能用真机再测一次吗？');
  await page.mouse.move(10, 10);
  await source.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  assert.equal(await chip('d1').getAttribute('aria-pressed'), 'true');
  await shot('panel');
  const preview = async () => {
    await click('[aria-label="Open image attachment preview.svg"]:visible');
    await click('[aria-label="Close image preview"]');
  };
  await preview();
  await author('[data-task-tab=d1]', 'DiDo');
  console.log(
    'panel',
    await current(),
    await page.locator(edit).count(),
    await page.locator('textarea:visible').count(),
  );
  assert.equal(await page.locator('[data-task-unread]').count(), 0);
  await click('[aria-label="Enter fullscreen"]');
  assert.equal(await current(), 'main');
  await click('[aria-label="Exit fullscreen"]');
  await click('[data-task-tab-open]');
  assert.equal(await current(), 'd1');
  assert.match(await composer.first().innerText(), /触控板/);
  assert.equal(await page.locator('[data-report-task]:visible,[data-main-bot-task]:visible').count(), 0);
  await shot('full');
  await preview();
  await composer.first().press('Enter');
  await pause();
  assert.equal(await page.evaluate(() => window.qa.sent), 'd1');
  assert.equal(await page.locator('[data-reply-author=DiDo]:visible').count(), 3);
  await author('body', 'DiDo');
  await click('button[aria-label=Back]');
  assert.equal(await current(), 'main');
  await author('[data-task-tab=d1]', 'DiDo');
  assert.match(await composer.first().innerText(), /主对话草稿/);
  assert.equal(await page.locator('[data-task-tab=d1] [data-reply-author=DiDo]').count(), 3);
  await click('[data-main-bot-task=b1]');
  assert.equal(await chip('d1').getAttribute('aria-pressed'), 'false');
  assert.equal(await chip('b1').getAttribute('aria-pressed'), 'true');
  await composer.last().fill('核对字体来源');
  await author('[data-task-tab=b1]', 'Bob');
  await chip('d1').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.mouse.move(10, 10);
  await shot('panel-bob');
  await click('[data-task-tab-open]');
  assert.equal(await current(), 'b1');
  assert.match(await composer.first().innerText(), /核对字体来源/);
  await author('body', 'Bob');
  await shot('full-bob');
  await click('button[aria-label=Back]');
  await author('[data-task-tab=b1]', 'Bob');
  await click('[data-report-task=d1]');
  await author('[data-task-tab=d1]', 'DiDo');
  console.log('both tasks and back OK');
  await click('[data-bot-row=bob]');
  await author('body', 'Bob');
  assert.doesNotMatch(await composer.first().innerText(), /核对字体来源/);
  await composer.first().fill('哪些素材用了开源许可？');
  assert.equal(await page.locator('[data-report-task]:visible,[data-main-bot-task]:visible').count(), 0);
  await shot('direct');
  await click('[data-bot-row=dido]');
  await author('body', 'DiDo');
  assert.doesNotMatch(await composer.first().innerText(), /开源许可/);
  await page.evaluate(() => window.qa.openTask('plain'));
  await page.mouse.move(10, 10);
  await shot('plain');
  assert.equal(await page.locator('[data-reply-author]:visible').count(), 0);
  await click('[data-bot-row=bob]');
  assert.match(await composer.first().innerText(), /开源许可/);
  await composer.first().press('Enter');
  await pause();
  assert.equal(await page.evaluate(() => window.qa.sent), 'bob');
  await author('body', 'Bob');
  await update('bob', 'running');
  await shot('working');
  // The idle footer and the current tool take turns in the same transcript.
  const footer = page.locator('.trace-text > .workstream-activity-label:visible');
  const activeTool = page.locator('.turn-status-line:not([data-tone="waiting"]):visible');
  const spinner = page.locator('.turn-status-icon .animate-spin:visible');
  const checkActivity = async (idle, tool = 0) => {
    await pause();
    assert.equal(await footer.count(), idle, 'idle label count');
    assert.equal(await activeTool.count(), tool, 'live tool row count');
    assert.equal(await spinner.count(), tool, 'tool spinner count');
    if (idle) {
      assert.equal(await footer.evaluate((el) => el.firstChild.textContent), 'Working');
      assert.equal(await footer.evaluate((el) => el.parentElement.childElementCount), 1);
    }
  };
  await checkActivity(1);
  const shimmer = footer.locator('.workstream-activity-shimmer');
  const motion = () => shimmer.evaluate((el) => {
    const style = getComputedStyle(el);
    return [style.animationName, style.animationDuration, style.animationDelay, style.display];
  });
  const originalMotion = await motion();
  assert.deepEqual(originalMotion.slice(0, 3), ['workstream-shimmer', '4s', '0.6s']);
  assert.notEqual(originalMotion[3], 'none');
  const position = await footer.boundingBox();
  const frames = [];
  for (let i = 0; i < 4; i++) {
    await page.waitForTimeout(150);
    frames.push(await shimmer.evaluate((el) => el.getAnimations()[0].currentTime));
    assert.deepEqual(await footer.boundingBox(), position);
  }
  assert.ok(frames[3] > frames[0]);
  await page.evaluate(() =>
    window.qa.store.getState().handleServerEvent({
      type: 'stream.message',
      payload: {
        sessionId: 'bob',
        message: {
          type: 'assistant',
          uuid: 'live-tool',
          message: {
            role: 'assistant',
            content: [{ type: 'tool_use', name: 'Read', id: 'read', input: { file_path: 'style.ts' } }],
          },
        },
      },
    }),
  );
  await checkActivity(0, 1);
  assert.match(await activeTool.innerText(), /Reading style\.ts/);
  const transform = () => spinner.evaluate((el) => getComputedStyle(el).transform);
  const angle = await transform();
  await page.waitForTimeout(150);
  assert.notEqual(await transform(), angle, 'the existing tool icon rotates');
  await shot('tool');
  await update('bob', 'running');
  await page.evaluate(() => window.qa.store.getState().setTheme('dark'));
  await shot('dark');
  await checkActivity(1);
  assert.deepEqual(await motion(), originalMotion);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await checkActivity(1);
  assert.equal(await shimmer.count(), 0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await click('[data-bot-row=dido]');
  await checkActivity(0);
  await click('[data-bot-row=bob]');
  await checkActivity(1);
  for (const status of ['waiting', 'stopping', 'error', 'completed']) {
    await update('bob', status);
    await checkActivity(0);
    await update('bob', 'running');
    await checkActivity(1);
  }
  await update('bob', 'completed');
  await page.evaluate(() => window.qa.openTask('plain'));
  await update('plain', 'running');
  await checkActivity(1);
  assert.deepEqual(await motion(), originalMotion, 'same native Working animation for unassigned tasks');
  assert.equal(await page.locator('[data-reply-author]:visible').count(), 0);
  await shot('plain-working');
  await update('plain', 'completed');
  await checkActivity(0);
  console.log('drafts, sent events, author, attachments, task status, reduced motion, stable frames:', frames);
  await page.reload({ waitUntil: 'networkidle' });
  const { checkReplyTiming } = await import('./bot-reply-timing.mjs');
  await checkReplyTiming(page, output);
  const { checkMarkedOrder } = await import('./marked-order.mjs');
  await checkMarkedOrder(page);
  assert.deepEqual(errors, []);
  console.log('PASS');
}
try {
  await run();
} finally {
  await browser?.close();
  await server.close();
  rmSync(cacheDir, { recursive: true, force: true });
  if (temp) rmSync(temp, { recursive: true, force: true });
}
