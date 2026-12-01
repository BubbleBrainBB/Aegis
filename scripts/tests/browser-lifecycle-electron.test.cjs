// Real Chromium navigation/history and native window attachment, with a local
// HTTP server whose responses can be held or disconnected at a known point.
const { app, BrowserWindow, dialog, session } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-browser-lifecycle-'));
app.setPath('userData', root);
app.on('window-all-closed', () => {});
const timeout = setTimeout(() => app.exit(1), 90000);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(test, label, ms = 4500) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (test()) return;
    await wait(30);
  }
  throw Error(label);
}

async function run() {
  const {
    browserManager: manager,
    BROWSER_SESSION_PARTITION,
  } = require('../../dist-electron/electron/browserManager.js');
  const { PageView } = require('../../dist-electron/electron/browser/page-view.js');
  const { hasBrowserMediaOrDownload } = require('../../dist-electron/electron/browser/session-policy.js');
  const routes = new Map();
  const requests = new Map();
  const server = http.createServer((req, res) => {
    requests.set(req.url, (requests.get(req.url) ?? 0) + 1);
    res.setHeader('cache-control', 'no-store');
    if (routes.has(req.url)) return routes.get(req.url)(res);
    res.setHeader('content-type', 'text/html');
    res.end('<title>' + req.url + '</title>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const viewport = { x: 0, y: 0, width: 500, height: 350 };
  const page = (id) => manager.getState({ sessionId: id }).page;
  const live = (id) => page(id) && manager.getLiveWebContents(id, page(id).id);
  const show = (id, route) => {
    manager.open({ sessionId: id, initialUrl: base + route });
    manager.setPanelBounds({ sessionId: id, viewport });
  };
  const settled = (id, route) => until(() => page(id)?.title === route && !page(id).loading, 'did not finish ' + route);
  const partition = session.fromPartition(BROWSER_SESSION_PARTITION);
  // Exercise the installed permission handler without using a physical microphone.
  let permissionHandler;
  const install = partition.setPermissionRequestHandler.bind(partition);
  partition.setPermissionRequestHandler = (handler) => {
    permissionHandler = handler;
    install(handler);
  };
  const requestMedia = (wc) =>
    new Promise((resolve) =>
      permissionHandler(wc, 'media', resolve, {
        requestingUrl: wc.getURL(),
        mediaTypes: ['audio'],
      }),
    );
  let win = new BrowserWindow({ show: false });
  const errors = [];
  async function check(name, fn) {
    try {
      await fn();
      console.log('PASS ' + name);
    } catch (err) {
      errors.push(name);
      console.error('FAIL ' + name, err.message);
    }
  }
  try {
    manager.setWindow(win);
    await check('a pending load settles after native web contents are destroyed', async () => {
      const view = new PageView({ facts() {}, started() {}, failed() {} });
      routes.set('/closing', () => {});
      try {
        const loading = view.load(base + '/closing');
        await until(() => requests.has('/closing'), 'request never started');
        const destroyed = once(view.contents, 'destroyed');
        view.contents.close();
        await destroyed;
        assert.equal(view.alive, false);
        assert.equal(await loading, 'retired');
      } finally {
        view.retire();
      }
    });

    await check('retry a stopped first load', async () => {
      routes.set('/stopped', () => {});
      show('stop', '/stopped');
      await until(() => requests.has('/stopped'), 'request never started');
      manager.stop({ sessionId: 'stop' });
      await until(() => !page('stop').loading, 'stop never settled');
      routes.delete('/stopped');
      manager.navigate({ sessionId: 'stop', url: base + '/stopped', reuseIfCurrent: true });
      await settled('stop', '/stopped');
    });

    await check('restore failure preserves the forward entry without a second navigation', async () => {
      const events = { facts() {}, started() {}, failed() {} };
      const view = new PageView(events);
      try {
        routes.set('/offline', (res) => res.destroy());
        const entries = ['/offline', '/next'].map((route) => ({ url: base + route, title: route }));
        let directLoads = 0;
        const loadURL = view.contents.loadURL.bind(view.contents);
        view.contents.loadURL = (url) => {
          directLoads++;
          return loadURL(url);
        };
        const outcome = await view.load(base + '/offline', { entries, index: 0 });
        assert.equal(directLoads, 0, 'failed installed history must not retry through loadURL');
        assert.equal(outcome, 'failed');
        assert.equal(view.contents.navigationHistory.canGoForward(), true);
        assert.equal(view.contents.navigationHistory.getEntryAtIndex(1).url, base + '/next');
      } finally {
        view.retire();
      }
    });

    await check('explicit navigation supersedes a slow restore', async () => {
      routes.set('/slow-restore', () => {});
      const view = new PageView({ facts() {}, started() {}, failed() {} });
      try {
        const entries = [
          { url: base + '/slow-restore', title: 'slow' },
          { url: base + '/next', title: 'next' },
        ];
        const restore = view.load(entries[0].url, { entries, index: 0 });
        await until(() => requests.has('/slow-restore'), 'restore never started');
        assert.equal(await view.load(base + '/replacement'), 'loaded');
        assert.equal(await restore, 'superseded');
        assert.equal(view.contents.getTitle(), '/replacement');
      } finally {
        view.retire();
      }
    });

    await check('late navigation results cannot replace a newer success or error', async () => {
      show('late', '/initial');
      await settled('late', '/initial');
      const wc = live('late');
      const loadURL = wc.loadURL.bind(wc);
      let release;
      wc.loadURL = async (url) => {
        // Hold just the completion of the old native navigation. Its Chromium
        // events, the HTTP requests and the replacement page all run normally.
        if (!url.endsWith('/old')) return loadURL(url);
        try {
          await loadURL(url);
        } finally {
          await new Promise((resolve) => {
            release = resolve;
          });
        }
      };
      routes.set('/fails', (res) => res.destroy());
      try {
        for (const oldFails of [true, false]) {
          release = null;
          if (oldFails) routes.set('/old', (res) => res.destroy());
          else routes.delete('/old');
          manager.navigate({ sessionId: 'late', url: base + '/old' });
          await until(() => !!release, 'old completion was not held');
          const next = oldFails ? '/healthy' : '/fails';
          // Both the panel and an agent can navigate the same WebContents.
          if (oldFails) manager.navigate({ sessionId: 'late', url: base + next });
          else await loadURL(base + next).catch(() => {});
          await until(() => page('late').url === base + next && !page('late').loading, 'new navigation did not settle');
          const expected = page('late');
          assert.equal(!!expected.error, !oldFails);
          release();
          await wait(80);
          const result = page('late');
          assert.equal(result.url, base + next);
          assert.equal(result.committedUrl, base + next);
          assert.equal(result.error, expected.error, 'old completion overwrote the new error state');
          if (oldFails) assert.equal(result.title, next);
        }
      } finally {
        release?.();
        wc.loadURL = loadURL;
      }
    });

    await check('a stopped restore does not retry or overwrite the next page after rekey', async () => {
      show('draft', '/delayed');
      await settled('draft', '/delayed');
      await live('draft').loadURL(base + '/later');
      live('draft').navigationHistory.goBack();
      await settled('draft', '/delayed');
      manager.setWindow(null);
      manager.setWindow(win);
      const before = requests.get('/delayed');
      routes.set('/delayed', () => {});
      show('draft', '/delayed');
      await until(() => requests.get('/delayed') > before, 'no pending restore');
      manager.rekeyChat('draft', 'renamed');
      manager.stop({ sessionId: 'renamed' });
      await until(() => !page('renamed').loading, 'restore did not stop');
      const afterStop = requests.get('/delayed');
      routes.delete('/delayed');
      manager.navigate({ sessionId: 'renamed', url: base + '/after-stop' });
      await settled('renamed', '/after-stop');
      assert.equal(page('renamed').error, null);
      assert.equal(requests.get('/delayed'), afterStop);
    });

    await check('agent keeps a native host across collapse and session switch', async () => {
      show('held', '/held');
      await settled('held', '/held');
      const { webContents } = manager.acquireAgentTarget('held');
      const hostOfPage = () =>
        BrowserWindow.getAllWindows().find((host) =>
          host.contentView.children.some((view) => view.webContents === webContents),
        );
      try {
        manager.hide({ sessionId: 'held' });
        assert.ok(hostOfPage() && hostOfPage() !== win, 'hidden page lost its native host');
        show('held', '/held');
        assert.equal(hostOfPage(), win);
        show('other', '/other');
        assert.ok(hostOfPage() && hostOfPage() !== win, 'switched page lost its native host');
      } finally {
        manager.releaseAgentSession('held');
      }
    });

    await check('a permission dialog cannot grant media protection to the next document', async () => {
      show('media', '/media');
      await settled('media', '/media');
      const wc = live('media');
      let answer;
      dialog.showMessageBox = () =>
        new Promise((resolve) => {
          answer = resolve;
        });
      const permission = requestMedia(wc);
      assert.ok(answer);
      await wc.loadURL(base + '/other-document');
      answer({ response: 0 });
      assert.equal(await permission, false);
      assert.equal(hasBrowserMediaOrDownload(wc), false);
      assert.equal(await requestMedia(wc), true);
      assert.equal(hasBrowserMediaOrDownload(wc), true);
      await wc.loadURL(base + '/done-with-media');
      assert.equal(hasBrowserMediaOrDownload(wc), false);
    });

    await check('destroying and reopening a host preserves history and resets its viewport', async () => {
      show('reopen', '/one');
      await settled('reopen', '/one');
      await live('reopen').loadURL(base + '/two');
      live('reopen').navigationHistory.goBack();
      await settled('reopen', '/one');
      let reset = 0;
      const unsub = manager.onHostRendererReload(() => reset++);
      win.once('closed', () => manager.setWindow(null));
      win.destroy();
      unsub();
      assert.equal(page('reopen').phase, 'suspended');
      assert.equal(reset, 1);
      win = new BrowserWindow({ show: false });
      manager.setWindow(win);
      assert.equal(win.contentView.children.length, 0);
      show('reopen', '/one');
      await settled('reopen', '/one');
      assert.equal(live('reopen').navigationHistory.canGoForward(), true);
    });

    await check('toolbar reload wakes an off-screen suspended error page', async () => {
      routes.set('/retry', (res) => res.destroy());
      show('error', '/retry');
      await until(() => page('error').error && !live('error').isLoading(), 'expected load failure');
      manager.hide({ sessionId: 'error' });
      manager.setWindow(null);
      manager.setWindow(win);
      assert.equal(live('error'), null);
      routes.delete('/retry');
      manager.reload({ sessionId: 'error' });
      await settled('error', '/retry');
      assert.equal(page('error').error, null);
    });

    await check('media and downloads survive budget pressure until the five-second retry', async () => {
      manager.setWindow(null);
      manager.setWindow(win);
      show('protected', '/protected');
      await settled('protected', '/protected');
      const wc = live('protected');
      dialog.showMessageBox = async () => ({ response: 0 });
      assert.equal(await requestMedia(wc), true);
      // Select a sibling so the tested document has no selected-tab grace.
      show('protected:browser:sibling', '/sibling');
      await settled('protected:browser:sibling', '/sibling');
      const held = [];
      try {
        for (let i = 0; i < 32; i++) {
          const id = 'agent-' + i;
          held.push(id);
          manager.acquireAgentTarget(id);
        }
        assert.equal(live('protected'), wc, 'media alone protects the excess tab');
        let downloadResponse;
        let downloadStarted = false;
        routes.set('/download', (res) => {
          res.writeHead(200, {
            'content-disposition': 'attachment; filename=fixture.bin',
            'content-type': 'application/octet-stream',
            'content-length': '32769',
          });
          res.write(Buffer.alloc(32768));
          downloadResponse = res;
        });
        const download = new Promise((resolve) =>
          partition.once('will-download', (_event, item) => {
            item.setSavePath(path.join(root, 'fixture.bin'));
            downloadStarted = true;
            resolve(once(item, 'done'));
          }),
        );
        wc.downloadURL(base + '/download');
        await until(() => !!downloadResponse, 'download did not start');
        // Wait for the native DownloadItem before removing media protection.
        await until(() => downloadStarted, 'download event did not fire');
        await wc.loadURL(base + '/release-media');
        manager.hide({ sessionId: 'protected' });
        assert.equal(live('protected'), wc, 'the active download alone protects the excess tab');
        downloadResponse.end('b');
        const [, status] = await download;
        assert.equal(status, 'completed');
        assert.equal(hasBrowserMediaOrDownload(wc), false);
        await until(() => !live('protected'), 'budget timer did not reclaim the finished tab', 7500);
      } finally {
        for (const id of held) {
          manager.releaseAgentSession(id);
          manager.close({ sessionId: id });
        }
      }
    });

    await check('dispose removes the host navigation listener', async () => {
      if (win.isDestroyed()) win = new BrowserWindow({ show: false });
      manager.setWindow(null);
      const initial = win.webContents.listenerCount('did-navigate');
      manager.setWindow(win);
      manager.dispose();
      assert.equal(win.webContents.listenerCount('did-navigate'), initial);
    });
  } finally {
    manager.dispose();
    if (!win.isDestroyed()) win.destroy();
    server.closeAllConnections();
    server.close();
  }
  assert.deepEqual(errors, []);
}

app
  .whenReady()
  .then(run)
  .then(
    () => finish(0),
    (error) => {
      console.error(error);
      finish(1);
    },
  );
function finish(code) {
  clearTimeout(timeout);
  try {
    fs.rmSync(root, { recursive: true, force: true });
  } catch {}
  app.exit(code);
}
