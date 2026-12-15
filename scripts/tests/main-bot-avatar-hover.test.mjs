// Lightweight browser-only interaction test for the centered Aegis Bot title avatar hover.
// Runs in headless Chrome against the real Vite/Tailwind styles, AppearancePreferences, and React components — no Electron.
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';

const HARNESS_ENTRY = '/__main-bot-avatar-hover-harness.tsx';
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

const HARNESS_CODE = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import '/src/ui/index.css';
import { AppearancePreferences } from '/src/ui/components/AppearancePreferences';
import { MainSheet } from '/src/ui/components/MainSheet';
import { SessionTitleActions } from '/src/ui/components/SessionTitleActions';
import { BotAvatar } from '/src/ui/components/bots/BotAvatar';
import { useAppStore } from '/src/ui/store/useAppStore';
import { useAppPreferences } from '/src/ui/store/useAppPreferences';

const titlebarPointerListeners = new Set();
window.electron = {
  onTitlebarPointer(cb) {
    titlebarPointerListeners.add(cb);
    return () => titlebarPointerListeners.delete(cb);
  },
};

const mainSession = {
  id: 'main-bot-session',
  title: 'Aegis',
  status: 'idle',
  messages: [],
  isChat: true,
  isDraft: false,
  hiddenFromThreads: false,
};

const otherSession = {
  id: 'task-session',
  title: 'Other task',
  status: 'idle',
  messages: [],
  isChat: false,
  isDraft: false,
  hiddenFromThreads: false,
};

const renameCalls = [];
useAppStore.setState({
  mainBotSessionId: mainSession.id,
  chatLayoutMode: 'single',
  sessions: { [mainSession.id]: mainSession, [otherSession.id]: otherSession },
  renameSession: async (id, title) => {
    renameCalls.push({ id, title });
    useAppStore.setState((state) => ({
      sessions: {
        ...state.sessions,
        [id]: { ...state.sessions[id], title },
      },
    }));
  },
});

window.__qa = {
  renameCalls,
  headerActionClicks: 0,
  titlebarPointerListenerCount: () => titlebarPointerListeners.size,
  emitTitlebarPointer(event) {
    for (const cb of titlebarPointerListeners) cb(event);
  },
  setColumnWidth(width) {
    const col = document.querySelector('[data-qa-column]');
    if (col) col.style.width = width + 'px';
  },
  setReduceMotionPreference(pref) {
    useAppPreferences.setState({ reduceMotion: pref });
  },
  setChatLayoutMode(mode) {
    useAppStore.setState({ chatLayoutMode: mode });
  },
  mainBotTitleLayout() {
    const row = document.querySelector('[data-main-titlebar]');
    const sheet = row.nextElementSibling.getBoundingClientRect();
    const anchor = row.querySelector('[data-main-bot-title]');
    const faces = row.querySelectorAll('[data-bot-avatar]');
    const names = row.querySelectorAll('button[aria-label^="Rename conversation"]');
    if (!anchor || faces.length !== 1 || names.length !== 1) return false;
    const box = anchor.getBoundingClientRect();
    const face = { left: box.left + faces[0].offsetLeft, width: faces[0].offsetWidth, bottom: box.top + faces[0].offsetTop + faces[0].offsetHeight };
    const name = names[0].getBoundingClientRect();
    const centered = (rect) => Math.abs(rect.left + rect.width / 2 - (sheet.left + sheet.width / 2)) < 1;
    return centered(face) && centered(name) && face.bottom <= name.top && name.bottom <= sheet.top;
  },
};

function Harness() {
  const session = useAppStore((s) => s.sessions[mainSession.id]);
  return (
    <AppearancePreferences>
      <div style={{ display: 'flex', gap: 24, padding: 16, alignItems: 'flex-start' }}>
        <aside data-qa-sidebar style={{ width: 120, padding: 8, border: '1px solid #ddd' }}>
          <BotAvatar shape="circle" color="black" size={24} />
        </aside>
        <div
          data-qa-column
          style={{ width: 760, height: 320, display: 'flex', flexDirection: 'column', border: '1px solid #ddd' }}
        >
          <MainSheet
            header={
              <div className="flex h-full min-w-0 flex-1 items-center justify-between">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-2 text-[13px]">
                    <SessionTitleActions
                      session={session}
                      showMenu={false}
                      tasksCrumb
                      className="text-[13px] font-medium text-[var(--text-primary)]"
                    />
                  </div>
                </div>
                <div className="flex shrink-0 items-center justify-end gap-1">
                  <button
                    type="button"
                    data-qa-header-action
                    className="no-drag h-7 w-7 rounded"
                    onClick={() => { window.__qa.headerActionClicks += 1; }}
                  >
                    +
                  </button>
                </div>
              </div>
            }
          >
            <div data-qa-sheet-body style={{ flex: 1, padding: 16 }}>Chat content</div>
          </MainSheet>
        </div>
      </div>
    </AppearancePreferences>
  );
}

createRoot(document.querySelector('#root')).render(<Harness />);
`;

const harnessPlugin = {
  name: 'main-bot-avatar-hover-harness',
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

const server = await createServer({
  configFile: './vite.config.ts',
  plugins: [harnessPlugin],
  server: { host: '127.0.0.1', port: 0, strictPort: false },
  logLevel: 'silent',
});

let browser;
try {
  await server.listen();
  const address = server.httpServer.address();
  const url = `http://127.0.0.1:${address.port}/`;

  browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1100, height: 600 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (err) => { errors.push(err.message); console.error('[pageerror]', err.stack || err.message); });
  page.on('console', (msg) => { if (msg.type() === 'error') console.error('[console.error]', msg.text()); });

  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-main-bot-title] [data-bot-avatar]');

  const readState = () => page.evaluate(() => {
    const titlebar = document.querySelector('[data-main-titlebar]');
    const anchor = document.querySelector('[data-main-bot-title]');
    const face = anchor?.querySelector('[data-bot-avatar]');
    const nameBtn = anchor?.querySelector('button[aria-label^="Rename conversation"]');
    const sidebarFace = document.querySelector('[data-qa-sidebar] [data-bot-avatar]');
    const tbRect = titlebar.getBoundingClientRect();
    const anchorRect = anchor.getBoundingClientRect();
    const faceRect = face.getBoundingClientRect();
    const nameRect = nameBtn?.getBoundingClientRect() ?? null;
    const sidebarRect = sidebarFace.getBoundingClientRect();
    const cs = getComputedStyle(face);
    const layoutCenterX = anchorRect.left + face.offsetLeft + face.offsetWidth / 2;
    const layoutCenterY = anchorRect.top + face.offsetTop + face.offsetHeight / 2;
    return {
      reduceMotionAttr: document.documentElement.dataset.reduceMotion,
      titlebarHeight: tbRect.height,
      titlebarRect: { left: tbRect.left, top: tbRect.top, right: tbRect.right, bottom: tbRect.bottom },
      gaze: anchor.style.getPropertyValue('--gaze').trim(),
      translate: cs.translate,
      transitionDuration: cs.transitionDuration,
      layoutCenter: { x: layoutCenterX, y: layoutCenterY },
      faceCenter: { x: faceRect.left + faceRect.width / 2, y: faceRect.top + faceRect.height / 2 },
      faceRect: { left: faceRect.left, top: faceRect.top, bottom: faceRect.bottom, width: faceRect.width, height: faceRect.height },
      nameRect: nameRect ? { left: nameRect.left, top: nameRect.top, bottom: nameRect.bottom, width: nameRect.width } : null,
      sidebarRect: { left: sidebarRect.left, top: sidebarRect.top },
    };
  });

  const parseGaze = (gaze) => {
    if (!gaze) return { x: 0, y: 0 };
    const [x, y] = gaze.split(/\s+/).map((v) => parseFloat(v));
    return { x, y };
  };

  const near = (actual, expected, tol = 0.25, label = '') => {
    assert.ok(
      Math.abs(actual - expected) <= tol,
      `${label}: expected ${expected} ± ${tol}, got ${actual}`
    );
  };

  // --- 1. Wide layout baseline & AppearancePreferences mounted ---
  const wideRest = await readState();
  assert.equal(wideRest.reduceMotionAttr, 'false', 'AppearancePreferences stamps data-reduce-motion=false');
  near(wideRest.titlebarHeight, 68, 1, 'wide titlebar height');
  assert.equal(wideRest.gaze, '', 'wide rest has no --gaze');
  assert.equal(wideRest.transitionDuration, '0.24s', 'rest transition duration is 240ms');
  assert.equal(await page.evaluate(() => window.__qa.titlebarPointerListenerCount()), 1, 'subscribed to titlebar pointer bridge');

  // --- 2. Wide layout directional DOM mouse tracking ---
  const wideDirections = [
    { label: 'right (+34, 0)', dx: 34, dy: 0, expX: 4.08, expY: 0 },
    { label: 'left (-34, 0)', dx: -34, dy: 0, expX: -4.08, expY: 0 },
    { label: 'down (0, +30)', dx: 0, dy: 30, expX: 0, expY: 2.55 },
    { label: 'up (0, -18)', dx: 0, dy: -18, expX: 0, expY: -1.53 },
    { label: 'diagonal (+24, +24)', dx: 24, dy: 24, expX: 2.88, expY: 2.04 },
    { label: 'soft falloff (+41, 0)', dx: 41, dy: 0, expX: 2.46, expY: 0 },
  ];

  for (const dir of wideDirections) {
    await page.mouse.move(wideRest.layoutCenter.x + dir.dx, wideRest.layoutCenter.y + dir.dy);
    await page.waitForTimeout(160);
    const st = await readState();
    const g = parseGaze(st.gaze);
    near(g.x, dir.expX, 0.2, `wide ${dir.label} --gaze X`);
    near(g.y, dir.expY, 0.2, `wide ${dir.label} --gaze Y`);
    assert.ok(Math.hypot(g.x, g.y) <= 4.15, `wide ${dir.label} stays within ~4px`);
    assert.equal(st.transitionDuration, '0.1s', `wide ${dir.label} tracking transition is 100ms`);
    near(st.faceCenter.x - wideRest.layoutCenter.x, dir.expX, 0.35, `wide ${dir.label} rendered X`);
    near(st.faceCenter.y - wideRest.layoutCenter.y, dir.expY, 0.35, `wide ${dir.label} rendered Y`);
    near(st.nameRect.left, wideRest.nameRect.left, 0.05, `wide ${dir.label} name X fixed`);
    near(st.nameRect.top, wideRest.nameRect.top, 0.05, `wide ${dir.label} name Y fixed`);
  }

  // Existing dot-field layout check stays true even while hovered!
  assert.equal(
    await page.evaluate(() => window.__qa.mainBotTitleLayout()),
    true,
    'resting layout centering check is unaffected while cursor hovers avatar'
  );

  // Beyond 48px radius inside titlebar resets smoothly
  await page.mouse.move(wideRest.layoutCenter.x + 60, wideRest.layoutCenter.y);
  const outsideRadius = await readState();
  assert.equal(outsideRadius.gaze, '', 'beyond 48px clears --gaze');
  assert.equal(outsideRadius.transitionDuration, '0.24s', 'beyond 48px uses 240ms return');

  // Leave titlebar into chat sheet -> smooth ~240ms return
  await page.mouse.move(wideRest.layoutCenter.x + 30, wideRest.layoutCenter.y + 10);
  await page.waitForTimeout(150);
  const beforeLeave = await readState();
  assert.ok(beforeLeave.faceCenter.x - wideRest.layoutCenter.x > 3, 'moved before leaving');

  await page.mouse.move(wideRest.layoutCenter.x, wideRest.titlebarRect.bottom + 40);
  const rightAfterLeave = await readState();
  assert.equal(rightAfterLeave.gaze, '', 'leaving header clears --gaze immediately');
  assert.equal(rightAfterLeave.transitionDuration, '0.24s', 'return transition duration is 240ms');
  await page.waitForTimeout(80);
  const midReturn = await readState();
  const midDx = midReturn.faceCenter.x - wideRest.layoutCenter.x;
  assert.ok(midDx > 0.1 && midDx < beforeLeave.faceCenter.x - wideRest.layoutCenter.x, `smoothly returning at ~80ms (dx=${midDx.toFixed(2)}px)`);
  await page.waitForTimeout(260);
  const settledAfterLeave = await readState();
  near(settledAfterLeave.faceCenter.x, wideRest.layoutCenter.x, 0.15, 'wide settled X after leave');
  near(settledAfterLeave.faceCenter.y, wideRest.layoutCenter.y, 0.15, 'wide settled Y after leave');

  // pointercancel, blur, and resize all reset active gaze
  await page.mouse.move(wideRest.layoutCenter.x - 28, wideRest.layoutCenter.y);
  await page.waitForTimeout(40);
  assert.notEqual((await readState()).gaze, '', 'gaze active before pointercancel');
  await page.evaluate(() => {
    document.querySelector('[data-main-titlebar]').dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerType: 'mouse' }));
  });
  assert.equal((await readState()).gaze, '', 'pointercancel clears --gaze');

  await page.mouse.move(wideRest.layoutCenter.x + 25, wideRest.layoutCenter.y);
  await page.waitForTimeout(40);
  assert.notEqual((await readState()).gaze, '', 'gaze active before blur');
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  assert.equal((await readState()).gaze, '', 'blur clears --gaze');

  await page.mouse.move(wideRest.layoutCenter.x + 25, wideRest.layoutCenter.y);
  await page.waitForTimeout(40);
  assert.notEqual((await readState()).gaze, '', 'gaze active before window resize');
  await page.evaluate(() => window.dispatchEvent(new Event('resize')));
  assert.equal((await readState()).gaze, '', 'window resize clears --gaze');
  await page.waitForTimeout(280);

  // --- 3. Simulated Windows HTCAPTION bridge integration ---
  // Emulate main-process WM_NCMOUSEMOVE forwarding over drag-region while crossing from no-drag title button
  await page.evaluate(({ x, y }) => {
    window.__qa.emitTitlebarPointer({ type: 'move', x, y });
    // Synthetic client pointerleave with relatedTarget=null when entering HTCAPTION must NOT wipe active gaze
    document.querySelector('[data-main-titlebar]').dispatchEvent(
      new PointerEvent('pointerleave', { bubbles: false, pointerType: 'mouse', relatedTarget: null })
    );
  }, { x: wideRest.layoutCenter.x + 30, y: wideRest.layoutCenter.y - 12 });
  await page.waitForTimeout(160);
  const captionHovered = await readState();
  near(parseGaze(captionHovered.gaze).x, 3.6, 0.2, 'caption bridge move X');
  near(parseGaze(captionHovered.gaze).y, -1.02, 0.2, 'caption bridge move Y');
  near(captionHovered.faceCenter.x - wideRest.layoutCenter.x, 3.6, 0.35, 'caption bridge rendered X');

  // Moving downward from HTCAPTION into chat sheet (DOM pointermove outside header) resets immediately
  await page.mouse.move(wideRest.layoutCenter.x, wideRest.titlebarRect.bottom + 50);
  assert.equal((await readState()).gaze, '', 'leaving HTCAPTION into chat sheet clears --gaze');

  // Caption bridge point outside header (e.g. sidebar drag region) resets immediately
  await page.evaluate(({ x, y }) => window.__qa.emitTitlebarPointer({ type: 'move', x, y }), {
    x: wideRest.layoutCenter.x + 20,
    y: wideRest.layoutCenter.y,
  });
  assert.notEqual((await readState()).gaze, '', 'caption bridge active');
  await page.evaluate(({ x, y }) => window.__qa.emitTitlebarPointer({ type: 'move', x, y }), {
    x: wideRest.titlebarRect.left - 20,
    y: wideRest.layoutCenter.y,
  });
  assert.equal((await readState()).gaze, '', 'caption move outside header clears --gaze');

  // Caption bridge leave event (from native drag/double-click/leave-window) resets immediately
  await page.evaluate(({ x, y }) => window.__qa.emitTitlebarPointer({ type: 'move', x, y }), {
    x: wideRest.layoutCenter.x + 20,
    y: wideRest.layoutCenter.y,
  });
  assert.notEqual((await readState()).gaze, '', 'caption bridge active before leave event');
  await page.evaluate(() => window.__qa.emitTitlebarPointer({ type: 'leave' }));
  assert.equal((await readState()).gaze, '', 'caption bridge leave event clears --gaze');

  // ResizeObserver on header resets active gaze when column width changes (e.g. sidebar/panel resize)
  await page.evaluate(({ x, y }) => window.__qa.emitTitlebarPointer({ type: 'move', x, y }), {
    x: wideRest.layoutCenter.x + 20,
    y: wideRest.layoutCenter.y,
  });
  assert.notEqual((await readState()).gaze, '', 'gaze active before ResizeObserver width change');
  await page.evaluate(() => window.__qa.setColumnWidth(720));
  await page.waitForTimeout(60);
  assert.equal((await readState()).gaze, '', 'header resize clears stale --gaze');
  await page.evaluate(() => window.__qa.setColumnWidth(760));
  await page.waitForTimeout(60);

  // --- 4. Preserved interactions: right action button & click-to-rename ---
  await page.click('[data-qa-header-action]');
  assert.equal(await page.evaluate(() => window.__qa.headerActionClicks), 1, 'header action remains clickable');
  await page.click('[data-main-bot-title] button');
  assert.equal(
    await page.evaluate(() => document.activeElement?.matches('[data-main-bot-title] input')),
    true,
    'clicking centered name starts renaming'
  );
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-main-bot-title] button');
  await page.click('[data-main-bot-title] button');
  await page.fill('[data-main-bot-title] input', 'Aegis HQ');
  await page.keyboard.press('Enter');
  await page.waitForSelector('[data-main-bot-title] button');
  assert.equal(await page.textContent('[data-main-bot-title] button'), 'Aegis HQ', 'inline rename commits cleanly');
  assert.deepEqual(await page.evaluate(() => window.__qa.renameCalls), [{ id: 'main-bot-session', title: 'Aegis HQ' }]);

  // --- 5. Narrow layout (< 300px) ---
  await page.mouse.move(10, 500);
  await page.evaluate(() => window.__qa.setColumnWidth(260));
  await page.waitForTimeout(100);
  const narrowRest = await readState();
  near(narrowRest.titlebarHeight, 102, 1, 'narrow titlebar height (40 + 62)');
  assert.ok(narrowRest.faceRect.top - narrowRest.titlebarRect.top >= 39, 'narrow face drops below 40px controls row');

  const narrowDirections = [
    { label: 'up-left (-24, -24)', dx: -24, dy: -24, expX: -2.88, expY: -2.04 },
    { label: 'down-right (+28, +20)', dx: 28, dy: 20, expX: 3.36, expY: 1.70 },
  ];
  for (const dir of narrowDirections) {
    await page.mouse.move(narrowRest.layoutCenter.x + dir.dx, narrowRest.layoutCenter.y + dir.dy);
    await page.waitForTimeout(160);
    const st = await readState();
    const g = parseGaze(st.gaze);
    near(g.x, dir.expX, 0.2, `narrow ${dir.label} --gaze X`);
    near(g.y, dir.expY, 0.2, `narrow ${dir.label} --gaze Y`);
    near(st.faceCenter.x - narrowRest.layoutCenter.x, dir.expX, 0.35, `narrow ${dir.label} rendered X`);
    near(st.faceCenter.y - narrowRest.layoutCenter.y, dir.expY, 0.35, `narrow ${dir.label} rendered Y`);
    near(st.nameRect.left, narrowRest.nameRect.left, 0.05, `narrow ${dir.label} name X fixed`);
    near(st.nameRect.top, narrowRest.nameRect.top, 0.05, `narrow ${dir.label} name Y fixed`);
  }
  await page.mouse.move(narrowRest.layoutCenter.x, narrowRest.titlebarRect.bottom + 40);
  await page.waitForTimeout(320);
  const narrowSettled = await readState();
  near(narrowSettled.faceCenter.x, narrowRest.layoutCenter.x, 0.15, 'narrow settled X after leave');
  near(narrowSettled.faceCenter.y, narrowRest.layoutCenter.y, 0.15, 'narrow settled Y after leave');

  await page.evaluate(() => window.__qa.setColumnWidth(760));
  await page.waitForTimeout(100);
  const wideRest2 = await readState();

  // --- 6. Touch events do NOT trigger movement (including caption bridge cooldown) ---
  await page.evaluate(({ x, y }) => {
    const header = document.querySelector('[data-main-titlebar]');
    header.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', clientX: x, clientY: y }));
    header.dispatchEvent(new PointerEvent('pointerenter', { bubbles: false, pointerType: 'touch', clientX: x, clientY: y }));
    header.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'touch', clientX: x, clientY: y }));
    window.__qa.emitTitlebarPointer({ type: 'move', x, y });
  }, { x: wideRest2.layoutCenter.x + 25, y: wideRest2.layoutCenter.y + 10 });
  await page.waitForTimeout(120);
  const afterTouch = await readState();
  assert.equal(afterTouch.gaze, '', 'touch pointer and immediate bridge move do not set --gaze');
  near(afterTouch.faceCenter.x, wideRest2.layoutCenter.x, 0.1, 'touch does not move face X');
  near(afterTouch.faceCenter.y, wideRest2.layoutCenter.y, 0.1, 'touch does not move face Y');

  // --- 7. Unified Reduce Motion matrix (System / On / Off × OS no-preference / reduce) ---
  // 7a. System + OS reduce -> disabled (and clears active hover live)
  await page.waitForTimeout(450); // past touch cooldown
  await page.mouse.move(wideRest2.layoutCenter.x + 30, wideRest2.layoutCenter.y + 10);
  await page.waitForTimeout(150);
  assert.notEqual((await readState()).gaze, '', 'gaze active under System + no-preference');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForTimeout(80);
  const systemReduce = await readState();
  assert.equal(systemReduce.reduceMotionAttr, 'true', 'System + OS reduce stamps data-reduce-motion=true');
  assert.equal(systemReduce.gaze, '', 'System + OS reduce clears active --gaze');
  assert.equal(systemReduce.translate, 'none', 'CSS translate is none under data-reduce-motion=true');
  assert.equal(await page.evaluate(() => window.__qa.titlebarPointerListenerCount()), 0, 'unsubscribed bridge when reduced motion active');

  await page.mouse.move(wideRest2.layoutCenter.x - 28, wideRest2.layoutCenter.y + 12);
  await page.waitForTimeout(120);
  assert.equal((await readState()).gaze, '', 'System + OS reduce ignores mouse moves');

  // 7b. Off + OS reduce -> ENABLED (app preference overrides OS prefers-reduced-motion: reduce)
  await page.evaluate(() => window.__qa.setReduceMotionPreference('off'));
  await page.waitForTimeout(60);
  await page.mouse.move(wideRest2.layoutCenter.x + 30, wideRest2.layoutCenter.y + 10);
  await page.waitForTimeout(160);
  const offWithOsReduce = await readState();
  assert.equal(offWithOsReduce.reduceMotionAttr, 'false', 'Off + OS reduce stamps data-reduce-motion=false');
  near(parseGaze(offWithOsReduce.gaze).x, 3.6, 0.2, 'Off + OS reduce tracks mouse X');
  near(parseGaze(offWithOsReduce.gaze).y, 0.85, 0.2, 'Off + OS reduce tracks mouse Y');
  assert.equal(offWithOsReduce.transitionDuration, '0.1s', 'Off + OS reduce preserves 100ms tracking transition');
  near(offWithOsReduce.faceCenter.x - wideRest2.layoutCenter.x, 3.6, 0.35, 'Off + OS reduce visibly moves face');
  await page.mouse.move(wideRest2.layoutCenter.x, wideRest2.titlebarRect.bottom + 40);
  assert.equal((await readState()).transitionDuration, '0.24s', 'Off + OS reduce preserves 240ms return transition');
  await page.waitForTimeout(280);

  // 7c. On + OS no-preference -> disabled
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(() => window.__qa.setReduceMotionPreference('on'));
  await page.waitForTimeout(60);
  await page.mouse.move(wideRest2.layoutCenter.x + 26, wideRest2.layoutCenter.y - 8);
  await page.waitForTimeout(120);
  const onWithNoPref = await readState();
  assert.equal(onWithNoPref.reduceMotionAttr, 'true', 'On + OS no-preference stamps data-reduce-motion=true');
  assert.equal(onWithNoPref.gaze, '', 'On + OS no-preference suppresses --gaze');
  assert.equal(onWithNoPref.translate, 'none', 'On + OS no-preference disables CSS translate');

  // 7d. Back to System + no-preference -> works again
  await page.evaluate(() => window.__qa.setReduceMotionPreference('system'));
  await page.waitForTimeout(60);
  await page.mouse.move(wideRest2.layoutCenter.x - 25, wideRest2.layoutCenter.y);
  await page.waitForTimeout(160);
  near(parseGaze((await readState()).gaze).x, -3.0, 0.2, 'restoring System + no-preference re-enables tracking');
  await page.mouse.move(10, 500);
  await page.waitForTimeout(280);

  // --- 8. Non-main-bot avatars (sidebar & split-pane) remain unaffected ---
  const sidebarBefore = await readState();
  await page.mouse.move(sidebarBefore.sidebarRect.left + 20, sidebarBefore.sidebarRect.top + 12);
  await page.waitForTimeout(120);
  const sidebarAfter = await readState();
  near(sidebarAfter.sidebarRect.left, sidebarBefore.sidebarRect.left, 0.05, 'sidebar avatar unaffected X');
  near(sidebarAfter.sidebarRect.top, sidebarBefore.sidebarRect.top, 0.05, 'sidebar avatar unaffected Y');

  await page.evaluate(() => window.__qa.setChatLayoutMode('split'));
  await page.waitForTimeout(60);
  const splitCheck = await page.evaluate(() => ({
    hasMainBotTitle: Boolean(document.querySelector('[data-main-bot-title]')),
    splitAvatarSize: document.querySelector('[data-main-titlebar] [data-bot-avatar]')?.getBoundingClientRect().width,
    bridgeListeners: window.__qa.titlebarPointerListenerCount(),
  }));
  assert.equal(splitCheck.hasMainBotTitle, false, 'split pane does not mount centered MainBotTitle');
  assert.equal(splitCheck.splitAvatarSize, 20, 'split pane keeps standard 20px avatar');
  assert.equal(splitCheck.bridgeListeners, 0, 'split pane unsubscribes titlebar pointer bridge');

  assert.deepEqual(errors, [], 'no uncaught page errors');
  console.log('PASS: wide/narrow tracking, Windows HTCAPTION bridge semantics, drag/resize/blur/leave resets, touch ignored, unified Reduce Motion matrix (System/On/Off), fixed title & rename, non-main-bot unaffected');
} finally {
  await browser?.close();
  await server.close();
}
