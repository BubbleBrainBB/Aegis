// Design mode against real page views: on a site other than the user's own
// dev pages the inspector lives in an isolated world (the page can't see or
// forge it); dragging marks an area and annotating it reports what's inside;
// a click still selects one element; localhost keeps the page world.
const { app, BrowserWindow, session } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-design-mode-'));
app.setPath('userData', path.join(temp, 'profile'));
app.on('window-all-closed', () => {});
const timeout = setTimeout(() => {
  console.error('design mode test timed out');
  app.exit(1);
}, 60000);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, label, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await wait(50);
  }
  throw new Error(`timed out: ${label}`);
}

const PAGE = `<!doctype html><title>Pricing</title><body style="margin:0;font:16px sans-serif">
<section id="plans" style="position:absolute;left:40px;top:40px;width:300px;height:160px">
  <h2 class="title" style="margin:0">Plans</h2>
  <div class="grid">Basic · Pro</div>
</section>
<button id="buy" style="position:absolute;left:40px;top:300px;width:120px;height:40px">Buy now</button>
</body>`;

app.whenReady().then(async () => {
  const { browserManager, BROWSER_SESSION_PARTITION } = require('../../dist-electron/electron/browserManager.js');
  const { designModeService } = require('../../dist-electron/electron/design-mode-service.js');
  // A non-local site, served from inside the browser partition (no network).
  session.fromPartition(BROWSER_SESSION_PARTITION).protocol.handle('https', () =>
    new Response(PAGE, { headers: { 'content-type': 'text/html' } })
  );
  const local = http.createServer((_req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(PAGE);
  });
  await new Promise((resolve) => local.listen(0, '127.0.0.1', resolve));
  const events = [];
  const stop = designModeService.subscribe((event) => events.push(event));
  let win;
  let code = 0;
  try {
    win = new BrowserWindow({ show: true, width: 800, height: 600 });
    await win.loadURL('data:text/html,<title>Host</title>');
    browserManager.setWindow(win);
    const viewport = { x: 0, y: 0, width: 800, height: 600 };
    browserManager.open({ sessionId: 'D', initialUrl: 'https://example.test/pricing' });
    browserManager.setPanelBounds({ sessionId: 'D', viewport });
    const pageId = browserManager.getState({ sessionId: 'D' }).page.id;
    const wc = () => browserManager.getLiveWebContents('D', pageId);
    await until(() => wc() && !wc().isLoading() && wc().getTitle() === 'Pricing', 'page loads');

    async function reloadHost() {
      const loaded = once(win.webContents, 'did-finish-load');
      win.webContents.reload();
      await loaded;
      browserManager.setPanelBounds({ sessionId: 'D', viewport });
    }

    const target = { sessionId: 'D', tabId: pageId, projectRoot: '' };
    async function submitNote(guest, note) {
      await guest.executeJavaScript(`(() => {
        document.querySelector('#buy').click();
        const input = document.querySelector('[data-aegis-ui] input');
        input.value = ${JSON.stringify(note)};
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      })()`);
      await until(() => events.some(e => e.kind === 'annotate' && e.note === note), 'new annotations reach the composer event channel');
    }

    async function verifyHostReset() {
      const guest = wc();
      const previousCount = events.length;
      await guest.executeJavaScript(`
        window.buyClicks = 0;
        document.querySelector('#buy').onclick = () => window.buyClicks++;
        document.querySelector('#buy').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 42, clientY: 310 }));
        true;
      `);
      await reloadHost();
      await until(() => events.slice(previousCount).some(e => e.kind === 'disabled' && e.reason === 'host-reload'), 'host reset');
      assert.equal(wc(), guest, 'the guest document survives a host reload');
      const clicks = await guest.executeJavaScript(`
        document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 180, clientY: 330 }));
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
        document.querySelector('#buy').click();
        window.buyClicks
      `);
      assert.equal(clicks, 1, 'after the toolbar resets, the guest button must receive its click');
      assert.equal(await guest.executeJavaScript("!!document.querySelector('[data-aegis-ui] input').getClientRects().length"), false, 'the annotation bubble is closed');

      assert.equal(await guest.executeJavaScript(`
        document.querySelector('#buy').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
      `), true, 'native pointer gestures are no longer cancelled');
      assert.equal((await designModeService.enable(target)).ok, true);
      await submitNote(guest, 'Note after reload ' + previousCount);
      await designModeService.disable(target);
    }

    const enabled = await designModeService.enable({ sessionId: 'D', tabId: pageId, projectRoot: '' });
    assert.equal(enabled.ok, true, enabled.message);
    assert.equal(enabled.capabilities.localhost, false);
    assert.equal(await wc().executeJavaScript('typeof window.__aegisDesign'), 'undefined', 'the page cannot see the inspector');
    assert.equal(
      await wc().executeJavaScriptInIsolatedWorld(1920, [{ code: 'typeof window.__aegisDesign' }]),
      'object',
      'the inspector runs in its isolated world'
    );

    // Drag over the plans section: an area selection.
    const drag = [
      { type: 'mouseDown', x: 30, y: 30, button: 'left', clickCount: 1 },
      { type: 'mouseMove', x: 120, y: 90, button: 'left' },
      { type: 'mouseMove', x: 360, y: 220, button: 'left' },
      { type: 'mouseUp', x: 360, y: 220, button: 'left', clickCount: 1 },
    ];
    for (const input of drag) {
      wc().sendInputEvent(input);
      await wait(30);
    }
    const area = await until(() => events.find((e) => e.kind === 'selection' && e.info.region), 'area selection');
    assert.equal(area.info.tagName, 'region');
    assert.ok(area.info.elements.some((label) => label.startsWith('section')), `outermost element listed: ${area.info.elements}`);
    assert.ok(!events.some((e) => e.kind === 'selection' && !e.info.region), 'the click after a drag selects nothing');

    // Describe the change in the in-page bubble and submit.
    await wc().executeJavaScriptInIsolatedWorld(1920, [{
      code: `(() => {
        const input = document.querySelector('[data-aegis-ui] input');
        input.value = 'Tighten this section';
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        return true;
      })()`,
    }]);
    const annotated = await until(() => events.find((e) => e.kind === 'annotate'), 'area annotation');
    assert.equal(annotated.note, 'Tighten this section');
    assert.equal(annotated.info.region, true);
    assert.ok(annotated.info.rect.w > 300 && annotated.info.rect.h > 180, 'the area travels with the annotation');

    // A plain click still selects one element.
    wc().sendInputEvent({ type: 'mouseDown', x: 100, y: 320, button: 'left', clickCount: 1 });
    wc().sendInputEvent({ type: 'mouseUp', x: 100, y: 320, button: 'left', clickCount: 1 });
    const clicked = await until(() => events.find((e) => e.kind === 'selection' && !e.info.region), 'element selection');
    assert.equal(clicked.info.tagName, 'button');
    await verifyHostReset();

    // The user's own dev page keeps the page world (React source data).
    browserManager.navigate({ sessionId: 'D', url: `http://127.0.0.1:${local.address().port}/` });
    await until(() => wc() && !wc().isLoading() && wc().getURL().startsWith('http://127.0.0.1'), 'local page loads');
    const localEnabled = await designModeService.enable({ sessionId: 'D', tabId: pageId, projectRoot: '' });
    assert.equal(localEnabled.ok, true, localEnabled.message);
    assert.equal(await wc().executeJavaScript('typeof window.__aegisDesign'), 'object', 'dev pages keep the page world');
    await verifyHostReset();

    // Hold the result of the real localhost injection across a reload. An
    // enable started by the old host must not register a poller afterwards.
    const guest = wc();
    const execute = guest.executeJavaScript.bind(guest);
    const { INSPECTOR_SCRIPT } = require('../../dist-electron/electron/libs/design-writeback/inspector-script.js');
    // Delay only the first matching response, after Chromium executes the
    // script. Later calls still go through the real WebContents immediately.
    async function withHeldReply(matches, check) {
      let intercepted = false;
      let replied = false;
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      guest.executeJavaScript = async (code, ...args) => {
        const hold = !intercepted && matches(code);
        if (hold) intercepted = true;
        const result = await execute(code, ...args);
        if (hold) {
          replied = true;
          await gate;
        }
        return result;
      };
      try {
        await check(() => until(() => replied, 'guest script ran'), release);
      } finally {
        release();
        guest.executeJavaScript = execute;
      }
    }
    await withHeldReply(code => code === INSPECTOR_SCRIPT, async (waitForReply, release) => {
      const pending = designModeService.enable(target);
      await waitForReply();
      await reloadHost();
      release();
      assert.equal((await pending).ok, false, 'a stale enable cannot reactivate the toolbar or poller');
      assert.equal(await execute('window.__aegisDesign.enabled'), false);
    });

    const first = await designModeService.enable(target);
    assert.equal(first.ok, true);
    await withHeldReply(code => code.includes('__aegisDesignSetEnabled'), async (waitForReply, release) => {
      const since = events.length;
      const closing = designModeService.disable({ ...target, token: first.token });
      const reopening = designModeService.enable(target);
      await waitForReply();
      assert.equal((await reopening).ok, true);
      release();
      await closing;
      assert.ok(!events.slice(since).some(e => e.kind === 'disabled'), 'the old disable must not reset the new toolbar');
      await submitNote(guest, 'Note after immediate reopen');
    });

    // A navigation from an isolated site to localhost moves the inspector
    // to the page world. Disable while the old poll is still injecting there.
    await designModeService.disable(target);
    await guest.loadURL('https://example.test/pricing');
    assert.equal((await designModeService.enable(target)).ok, true);
    await withHeldReply(code => code === INSPECTOR_SCRIPT, async (waitForReply, release) => {
      await guest.loadURL(`http://127.0.0.1:${local.address().port}/after-navigation`);
      await waitForReply();
      await designModeService.disable(target);
      assert.equal(await execute('window.__aegisDesign.enabled'), false, 'disable uses the new document world');
      const since = events.length;
      assert.equal((await designModeService.enable(target)).ok, true);
      release();
      await submitNote(guest, 'Note after replacing the reinjecting session');
      assert.ok(!events.slice(since).some(e => e.kind === 'reinjected' || e.kind === 'disabled'),
        'the obsolete poll cannot change the new toolbar');
    });
    await designModeService.disable(target);

    console.log('PASS design mode: area and element annotations, host reset in both worlds, pending enable cancellation, immediate reopen, and replacing a poll during reinjection');
  } catch (error) {
    console.error(error);
    code = 1;
  } finally {
    clearTimeout(timeout);
    stop();
    browserManager.dispose();
    local.close();
    if (win && !win.isDestroyed()) win.destroy();
    // Best effort: Chromium may still be writing the profile, and a throw here
    // would skip app.exit and leave the process (and CI) hanging.
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch {}
    app.exit(code);
  }
});
