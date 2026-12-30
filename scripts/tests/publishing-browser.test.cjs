// node --import tsx scripts/tests/publishing-browser.test.cjs
// Component-level Chromium check. Electron IPC is replaced only at the test boundary.
const { chromium } = require('playwright-core');
const { build } = require('esbuild');
const assert = require('node:assert/strict');
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os');
const { writeCards, publishingImage } = require('../../src/electron/libs/pages/publishing.ts');

async function main() {
  const out = process.env.PUBLISHING_OUTPUT || fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-publishing-'));
  fs.mkdirSync(out, { recursive: true });
  const sample = process.env.PUBLISHING_SAMPLE;
  const source = sample
    ? JSON.parse(fs.readFileSync(sample, 'utf8'))
    : {
        title: 'Publishing test',
        files: { cwd: '.', filePath: 'test.md' },
        content:
          '# Publishing test\n\n![cover](first.png)\n\n## Section A\n\n> **Quoted** text\n\n---\n\n' +
          'English and 中文。\n\n'.repeat(20) +
          '## Section B\n\n' +
          '长段落😀 abc '.repeat(180) +
          '\n\n![two](second.png)\n\n- one\n- two\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n<script>alert(1)</script>\n\nClosing.',
      };
  const result = await build({
    stdin: {
      contents:
        "import {createRoot} from 'react-dom/client';import {PublishingSettings,PublishingExport} from './src/ui/components/publishing/Publishing';" +
        "import {prepare,wechat} from './src/ui/components/publishing/article';import {makeCards,renderCard} from './src/ui/components/publishing/cards';import {builtins} from './src/shared/publishing';" +
        `import PublishingDesign from './src/ui/components/publishing/PublishingDesign';
         const library = createRoot(document.body.appendChild(document.createElement('div')));
         window.openSaved = id => library.render(id ? <PublishingDesign key={id} design={{id, revision:1, title:id}} close={()=>window.openSaved(null)}/> : null);` +
        "window.api={prepare,wechat,makeCards,renderCard,builtins};createRoot(document.querySelector('#root')).render(<><div className='aegis-settings-content mx-auto w-full max-w-[792px] px-8 pt-11'><header className='mb-10'><h1 className='settings-page-title'>Publishing</h1></header><PublishingSettings/></div><div style={{position:'absolute',top:12,right:40}}><PublishingExport article={window.source} onMarkdown={()=>window.markdown=true} buttonClass='flex gap-2 items-center text-[13px]'/></div></>);",
      loader: 'tsx',
      resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    outdir: 'test',
    jsx: 'automatic',
    loader: { '.png': 'dataurl', '.svg': 'dataurl' },
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [
      {
        name: 'stores',
        setup(b) {
          b.onLoad({ filter: /\.css$/ }, (args) =>
            args.suffix === '?raw' ? { contents: fs.readFileSync(args.path, 'utf8'), loader: 'text' } : undefined,
          );
          b.onResolve({ filter: /store\/use(App|Page)Store$/ }, (args) => ({ path: args.path, namespace: 'test' }));
          b.onLoad({ filter: /.*/, namespace: 'test' }, () => ({
            contents:
              "export const ensurePagesLoaded=()=>{},useAppStore={getState:()=>({})},usePageStore={getState:()=>({activePageId:'fixture'})};",
          }));
        },
      },
    ],
  });
  const appCss = fs.readdirSync('dist-react/assets').find((x) => /^index-.*css$/.test(x));
  const css =
    fs.readFileSync('dist-react/assets/' + appCss, 'utf8') +
    '\n' +
    result.outputFiles.find((f) => f.path.endsWith('.css')).text;
  const script = result.outputFiles.find((f) => f.path.endsWith('.js')).text;
  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome', headless: true });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
  });
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  const cache = new Map();
  let files = [];
  const asset = fs.readFileSync('src/ui/components/publishing/oa.png').toString('base64');
  await page.exposeFunction('loadImage', async (url) => {
    if (!sample) throw new Error('No remote images in test');
    if (!cache.has(url)) cache.set(url, publishingImage(url));
    return cache.get(url);
  });
  await page.exposeFunction('saveCards', async (title, encoded) => {
    const images = encoded.map((s) => new Uint8Array(Buffer.from(s, 'base64')));
    const folder = await writeCards(out, title, images);
    files = fs.readdirSync(folder);
    console.log('PNG folder', folder, files.length);
    return folder;
  });
  await page.route('**/*', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="root"></div>' }),
  );
  await page.addInitScript(
    ({ source, asset }) => {
      // Keep the component harness off the macOS pasteboard. The desktop
      // smoke test separately exercises native paste and restoration.
      let copied;
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          write: async (data) => {
            copied = data;
          },
          read: async () => copied,
          writeText: async (text) => {
            copied = text;
          },
          readText: async () => copied,
        },
      });
      window.source = { ...source, pageId: 'test-page' };
      window.designWrites = [];
      window.templateRequests = [];
      window.electron = {
        design: {
          savePublishing: async (input) => {
            if (window.failCanvas) throw Error('Canvas write failed');
            window.designWrites.push(input);
          },
        },
        getClaudeModelConfig: async () => ({ defaultModel: null, options: [] }),
        pages: {
          read: async () => ({ ...source, updatedAt: source.date }),
          files: async () => source.files,
          publishingImage: window.loadImage,
          adjustTemplate: async request => {
            window.templateRequests.push(request);
            const { style, instruction } = request;
            if (instruction === 'Make it blue') throw new Error('Agent unavailable');
            if (instruction === 'Increase size') await new Promise(resolve => { window.finishTurn = resolve; });
            return {
              instruction, reply: 'Applied ' + instruction,
              style: instruction === 'Increase size' ? { ...style, size: style.size + 1 } : { ...style, spacing: 20 },
            };
          },
          cancelTemplate: async () => {},

          exportCards: async (title, cards) => {
            const encoded = await Promise.all(
              cards.map(
                (card) =>
                  new Promise((resolve) => {
                    const reader = new FileReader();
                    reader.onload = () => resolve(reader.result.split(',')[1]);
                    reader.readAsDataURL(new Blob([card]));
                  }),
              ),
            );
            return window.saveCards(title, encoded);
          },
        },
        readMarkdownImageAsset: async (_cwd, _file, src) =>
          src === 'missing.png' ? { ok: false } : { ok: true, dataUrl: 'data:image/png;base64,' + asset },
        writeWechatClipboardHtml: async ({ html }) => {
          if (window.failClipboard) return { ok: false, error: 'Clipboard disabled' };
          window.copied = html;
          await navigator.clipboard.write([
            new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }) }),
          ]);
          return { ok: true };
        },
      };
    },
    { source, asset },
  );
  const load = async () => {
    await page.goto('https://publishing.test');
    await page.addStyleTag({ content: css });
    await page.addScriptTag({ content: script });
    await page.locator('.pub-table').waitFor();
  };
  const q = (s) => page.locator(s),
    btn = (name) => page.getByRole('button', { name, exact: true }),
    snap = async (name) => {
      await page.mouse.move(55, 55);
      await page.screenshot({ path: path.join(out, name + '.png') });
    };
  async function verifyCanvas(card) {
    const frame = q('.pub-template-viewport');
    const board = q('.pub-template-board');
    await board.waitFor();
    assert.equal(await frame.evaluate(el => getComputedStyle(el).overflow), 'clip');
    const viewport = await frame.boundingBox();
    const start = await board.boundingBox();
    const close = (a, b) => assert.ok(Math.abs(a - b) < 1, a + ' vs ' + b);
    const editor = q('.pub-editor');
    assert.deepEqual(viewport, await editor.boundingBox());
    assert.equal(await editor.locator('.pub-template-surface > .pub-muted').count(), 0);
    const tools = await editor.locator('.design-canvas-tools').boundingBox();
    const top = tools.y + tools.height;
    close(start.x + start.width / 2, viewport.x + viewport.width / 2);
    assert.ok(start.y > top);
    if (card) {
      const pager = await editor.locator('.pub-pager').boundingBox();
      assert.ok(pager.y >= tools.y && pager.y + pager.height <= top);
      close(start.y + start.height / 2, (top + viewport.y + viewport.height - 16) / 2);
    } else {
      close(start.width, 375);
      close(start.y, top + 12);
    }
    // The former caption strip and all four corners must be draggable, even beside the toolbar.
    const mid = viewport.x + viewport.width / 2, strip = top + 20;
    const left = viewport.x + 2, right = viewport.x + viewport.width - 2;
    const upper = viewport.y + 2, lower = viewport.y + viewport.height - 2;
    for (const point of [[mid, strip], [left, upper], [left, lower], [right, upper], [right, lower], [tools.x + 1, tools.y + 1]]) {
      assert.ok(await frame.evaluate((el, xy) => document.elementFromPoint(...xy) === el, point));
    }
    await page.mouse.move(mid, strip);
    await page.mouse.down();
    await page.mouse.move(right, lower, { steps: 3 });
    await page.mouse.up();
    const beyond = await board.boundingBox();
    close(beyond.x, start.x + right - mid);
    close(beyond.y, start.y + lower - strip);
    await btn('Zoom options').click();
    await page.getByRole('menuitem', { name: /^Fit canvas/ }).click();
    const x = start.x + start.width / 2, y = start.y + 70;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 32, y - 48, { steps: 3 });
    await page.mouse.up();
    const moved = await board.boundingBox();
    close(moved.x, start.x + 32);
    close(moved.y, start.y - 48);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -30);
    await page.keyboard.up('Control');
    await page.waitForFunction(w => document.querySelector('.pub-template-board').getBoundingClientRect().width > w, moved.width);
    const zoomed = await board.boundingBox();
    const scale = zoomed.width / moved.width;
    close(x + 32 - zoomed.x, (x + 32 - moved.x) * scale);
    close(y - 48 - zoomed.y, (y - 48 - moved.y) * scale);
    assert.equal(await frame.evaluate(el => el.scrollTop), 0);
    await btn('Zoom options').click();
    await page.getByRole('menuitem', { name: /^Fit canvas/ }).click();
    const fitted = await board.boundingBox();
    close(fitted.x, start.x);
    close(fitted.y, start.y);
    close(fitted.width, start.width);
    const zoom = await editor.locator('.design-canvas-zoom').boundingBox();
    close(zoom.y, tools.y);
    close(zoom.x + zoom.width, viewport.x + viewport.width - 12);
    close(tools.x, viewport.x + 12);
    await btn('Hide inspector').click();
    await q('.pub-inspector').waitFor({ state: 'hidden' });
    await btn('Show inspector').click();
    await q('.pub-inspector').waitFor();
    await page.getByRole('tab', {name: 'Properties'}).waitFor();
  }
  try {
    await load();
    // Verify the actual card bounds as well as DOM text. Hidden overflow can
    // keep all the text in the DOM while silently clipping a PNG.
    await page.evaluate(async () => {
      const { prepare, makeCards, builtins } = window.api;
      const host = document.body.appendChild(document.createElement('div'));
      const root = host.attachShadow({ mode: 'open' });
      try {
        const long = '段落👩‍💻'.repeat(124);
        const article = await prepare({
          title: 'Lists', files: null,
          content: '## Section\n\n1. first\n2. **' + long + '**\n3. last\n\n> Short\n\n> ' + long,
        }, new AbortController().signal);
        for (const theme of builtins.rednote) {
          for (const ratio of ['1:1', '3:4']) {
            const cards = makeCards(article, theme, ratio);
            const lines = [], quotes = [], markers = [];
            for (const { node } of cards) {
              root.replaceChildren(node);
              const body = node.querySelector('.body');
              if (body.scrollHeight > body.clientHeight + 1) throw Error('Clipped ' + theme.name + ' ' + ratio);
              for (const quote of node.querySelectorAll('blockquote')) {
                if (!!node.querySelector('.card.quote') !== (quote.textContent === 'Short'))
                  throw Error('Incorrect quote card');
                quotes.push(quote.textContent);
              }
              for (const li of node.querySelectorAll('li')) {
                if (li.style.listStyle !== 'none') markers.push(li.parentNode.start + [...li.parentNode.children].indexOf(li));
                lines.push(li.textContent);
              }
            }
            if (markers.join() !== '1,2,3' || lines.join('') !== 'first' + long + 'last' || quotes.join('') !== 'Short' + long)
              throw Error('Lost text or numbering in ' + theme.name + ' ' + ratio);
          }
        }
      } finally {
        host.remove();
      }
    });
    for (const platform of sample ? [] : [/WeChat/, /RedNote/]) {
      await page.evaluate(() => {
        const read = window.electron.readMarkdownImageAsset;
        window.electron.readMarkdownImageAsset = async (...args) => {
          if (!window.repaired && args[2] === 'first.png') return { ok: false };
          return read(...args);
        };
      });
      await btn('Export').click();
      await page.getByRole('menuitem', { name: platform }).click();
      await btn('Edit in Design Space').click();
      const size = q('.pub-workspace [aria-label="Font size"]');
      await size.press('ArrowRight');
      const draft = await size.inputValue();
      const retry = q('.pub-workspace .pub-notice button');
      await retry.click();
      await retry.filter({ hasText: /^Retry$/ }).waitFor();
      assert.equal(await btn('Save a copy').isDisabled(), true);
      assert.equal(await page.evaluate(() => window.designWrites.length), 0);
      await page.evaluate(() => (window.repaired = true));
      await retry.click();
      await retry.waitFor({ state: 'detached' });
      assert.equal(await size.inputValue(), draft);
      await btn('Save a copy').click();
      await q('.pub-workspace').waitFor({ state: 'detached' });
      assert.deepEqual(await page.evaluate(() => window.designWrites.map(w => w.source.images.length)), [2]);
      await page.evaluate(() => localStorage.removeItem('aegis.publishing.v1'));
      await load();
    }
    const checks = await page.evaluate(async () => {
      const { prepare, wechat, makeCards, builtins } = window.api;
      const data = await prepare(
        {
          title: 'Title',
          content:
            '# Title\n\n## A\n\n**Text** and ==color==.\n\n![Photo](pic.png)\n\n> Quote\n\n---\n\n### B\n\n- More',
          files: { cwd: '.', filePath: 'test.md' },
        },
        new AbortController().signal,
      );
      const we = builtins.wechat.map((t) => {
        const node = wechat(data, t);
        const root = node.querySelector('#article > section[data-template]');
        if (
          !root.querySelector('figure img[src^="data:"]') ||
          !root.textContent.includes('Quote') ||
          !root.querySelector('li') ||
          root.textContent.includes('Title')
        )
          throw Error('Invalid WeChat template ' + t.name);
        return root.dataset.template;
      });
      const red = builtins.rednote.map((t) => {
        const pages = makeCards(data, t, '3:4');
        if (
          pages.length < 3 ||
          !pages.some(({ node }) => node.querySelector('figure img')) ||
          !pages.some(({ node }) => node.querySelector('blockquote')) ||
          !pages.every(
            ({ node }, i) =>
              node.querySelector('.page').textContent.replaceAll(' ', '') === String(i + 1) + '/' + pages.length,
          )
        )
          throw Error('Invalid RedNote template ' + t.name);
        return pages[0].node.querySelector('.card').className;
      });
      return [new Set(we).size, new Set(red).size];
    });
    assert.deepEqual(checks, [7, 4]);
    for (const editCaption of sample ? [] : [false, true]) {
      // Force an asynchronous retry so a remount cannot hide behind React batching.
      await page.evaluate(() => {
        const read = window.electron.readMarkdownImageAsset;
        let first = true;
        window.electron.readMarkdownImageAsset = async (...args) => {
          if (first) {
            first = false;
            return { ok: false };
          }
          await new Promise((resolve) => setTimeout(resolve, 100));
          return read(...args);
        };
      });
      await btn('Export').click();
      await page.getByRole('menuitem', { name: /WeChat/ }).click();
      await btn('Retry').waitFor();
      await q('.pub-full>header .pub-tabs button').last().click();
      await q('.pub-dialog select').selectOption('ink');
      await btn('Next page').click();
      const caption = q('.pub-caption textarea');
      assert.match(await caption.inputValue(), /cover/);
      if (editCaption) await caption.fill('Edited caption');
      await btn('Retry').click();
      await q('.pub-actions .pub-primary:enabled').waitFor();
      assert.equal(await q('.pub-dialog select').inputValue(), 'ink');
      if (editCaption) assert.equal(await caption.inputValue(), 'Edited caption');
      else assert.doesNotMatch(await caption.inputValue(), /cover/);
      assert.match(await q('.pub-pager span').innerText(), /^02 /);
      await btn('Pages').click();
      await load();
    }
    const row = (k) => q('.pub-row').nth(k);
    await q('[data-page-export]').evaluate((button) => (button.style.visibility = 'hidden'));
    await snap('settings');
    await q('[data-page-export]').evaluate((button) => (button.style.visibility = ''));

    await row(0).locator('select').selectOption('book');
    await row(1).locator('select').selectOption('ink');
    await row(0).locator('[role=switch]').click();
    await btn('1:1').click();
    await load();
    assert.equal(await row(1).locator('select').inputValue(), 'ink');
    assert.equal(await row(0).locator('select').inputValue(), 'book');
    assert.equal(await btn('1:1').getAttribute('aria-pressed'), 'true');
    await btn('Export').click();
    await q('.pub-export .pub-platform').first().waitFor();
    assert.equal(await q('.pub-export .pub-platform').count(), 1);
    await page.keyboard.press('Escape');
    await row(0).locator('[role=switch]').click();
    await btn('3:4').click();
    for (const [k, id, name] of [
      [0, 'book', 'Book Serif'],
      [0, 'black-red', 'Black & Red'],
      [1, 'ink', 'Ink Editorial'],
      [1, 'magazine', 'Minimal Magazine'],
    ]) {
      await row(k).locator('select').selectOption(id);
      await q('[data-page-export]').evaluate((button) => (button.style.visibility = 'hidden'));
      await row(k).getByText('Manage templates').click();
      await q('.pub-pencil').waitFor({ timeout: 50000 });
      assert.equal(await q('.pub-manager header strong').innerText(), name);
      assert.equal(await q('.pub-notice').count(), 0);
      if (!k) await q('.pub-paper').evaluate((el) => (el.scrollTop = 480));
      else await btn('Next page').click();
      const position = () => (k ? q('.pub-pager span').innerText() : q('.pub-paper').evaluate((el) => el.scrollTop));
      const before = await position();
      await snap(id);
      await q('.pub-pencil').hover();
      assert.ok(await q('[role=tooltip]').isVisible());
      await page.screenshot({ path: path.join(out, id + '-hover.png') });
      await page.mouse.move(60, 60);
      await btn('Close').focus();
      await page.keyboard.press('Shift+Tab');
      await page.screenshot({ path: path.join(out, id + '-focus.png') });
      assert.ok(await q('[role=tooltip]').isVisible());
      await page.keyboard.press('Enter');
      await q('.pub-inspector').waitFor();
      assert.ok((await q('.pub-editor-bar').innerText()).includes(name));
      await verifyCanvas(k);
      const back = q('.pub-editor-bar .design-back-button');
      if (id === 'book' || id === 'ink') {
        const size = q('[aria-label="Font size"]');
        const initial = Number(await size.inputValue());
        await size.press('ArrowRight');
        const discard = page.getByRole('dialog', { name: 'Discard changes?', exact: true });
        await back.click();
        await discard.waitFor();
        await page.waitForFunction(() => document.activeElement?.textContent === 'Keep editing');
        const bounds = await discard.boundingBox();
        assert.ok(bounds.height < 250 && bounds.height > 100);
        assert.ok(Math.abs(bounds.y + bounds.height / 2 - page.viewportSize().height / 2) < 2);
        await page.keyboard.press('Escape');
        await discard.waitFor({ state: 'detached' });
        assert.equal(Number(await size.inputValue()), initial + 1);
        await back.click();
        await btn('Keep editing').click();
        await discard.waitFor({ state: 'detached' });
        assert.equal(Number(await size.inputValue()), initial + 1);
        await back.click();
        await btn('Discard').click();
        await q('.pub-inspector').waitFor({ state: 'detached' });
        await q('.pub-pencil').click();
        assert.equal(Number(await size.inputValue()), initial);
      }
      await back.click();
      assert.equal(await position(), before);
      if (id === 'magazine') {
        await q('.pub-pencil').click();
        await q('.pub-inspector').getByText('Serif', { exact: true }).click();
        await btn('#245573').click();
        await btn('Center').click();
        await q('[aria-label="Font size"]').press('ArrowRight');
        await snap('editor');
        await btn('Undo').click();
        await btn('Redo').click();
        await page.getByRole('tab', { name: 'Code' }).click();
        let json = await q('[aria-label="Template JSON"]').inputValue();
        assert.equal(JSON.parse(json).size, 15);
        await q('[aria-label="Template JSON"]').fill('{}');
        await btn('Apply').click();
        await q('.pub-inspector [role=alert]').waitFor();
        await q('[aria-label="Template JSON"]').fill(json);
        await btn('Apply').click();
        await btn('Ask Agent').click();
        const composer = q('.pub-template-chat [contenteditable=true]');
        await composer.fill('Make it blue');
        await btn('Send').click();
        await page.getByText(/Agent unavailable/).waitFor();
        await btn('Minimize').click();
        await btn('Ask Agent').click();
        await page.getByText(/Agent unavailable/).waitFor();
        await btn('New chat').click();
        await composer.fill('Increase size');
        await composer.press('Enter');
        await page.waitForFunction(() => !!window.finishTurn);
        await composer.fill('Set spacing');
        await btn('Send').click();
        await page.getByText('Queued', { exact: true }).waitFor();
        assert.equal(await btn('Save a copy').isDisabled(), true);
        await btn('Minimize').click();
        await page.evaluate(() => window.finishTurn());
        await btn('Ask Agent').click();
        await page.getByText('Applied Set spacing').waitFor();
        const requests = await page.evaluate(() => window.templateRequests);
        assert.equal(requests.length, 3);
        assert.deepEqual(requests[1].history, []);
        assert.equal(requests[2].platform, 'rednote');
        assert.equal(requests[2].style.size, 16);
        assert.equal(requests[2].history[0].instruction, 'Increase size');
        assert.equal(await q('[aria-label="Font size"]').inputValue(), '16');
        assert.equal(await q('[aria-label="Paragraph spacing"]').inputValue(), '20');
        await btn('Minimize').click();
        await btn('Undo').click();
        await btn('Undo').click();
        assert.equal(await q('[aria-label="Font size"]').inputValue(), '15');

        await btn('Save a copy').click();
        await q('.pub-inspector').waitFor({ state: 'hidden' });
        assert.equal(await row(1).locator('select').inputValue(), 'magazine');
      }
      await btn('Close').click();
      console.log(name, 'returned', before);
    }
    await load();
    assert.equal(await row(1).locator('option').count(), 5);
    await row(1).locator('select').selectOption({ label: 'Minimal Magazine Copy' });
    await btn('Export').click();
    await q('[data-page-download]').click();
    assert.equal(await page.evaluate(() => window.markdown), true);
    await btn('Export').click();
    await page.getByRole('menuitem', { name: /RedNote/ }).waitFor();
    await page.screenshot({ path: path.join(out, 'menu.png') });
    await page.getByRole('menuitem', { name: /WeChat/ }).click();
    await btn('Copy formatting').waitFor({ timeout: 50000 });
    await snap('wechat');
    const title = q('.pub-paper #head h1');
    await title.hover();
    await btn('Copy title').click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), await title.textContent());
    await page.evaluate(() => (window.failClipboard = true));
    await btn('Copy formatting').click();
    await page.getByText('Clipboard disabled').waitFor();
    assert.equal(await page.evaluate(() => window.designWrites.length), 0);
    await page.evaluate(() => (window.failClipboard = false));
    await btn('Copy formatting').click();
    await page.getByText('Formatting copied').waitFor();
    const check = await page.evaluate(async () => {
      const html = window.copied,
        root = document.querySelector('.pub-paper>div').shadowRoot.querySelector('#article>section');
      const data = await navigator.clipboard.read();
      const paste = await (await data[0].getType('text/html')).text();
      return {
        same: root.outerHTML === html,
        images: root.querySelectorAll('img').length,
        unsafe: html.includes('<script'),
        rich: paste.includes('style=') && paste.includes('<img'),
        bytes: html.length,
      };
    });
    assert.ok(check.same && check.rich && !check.unsafe && check.images > 1);
    console.log('clipboard', check);
    fs.writeFileSync(
      path.join(out, 'wechat.html'),
      '<meta charset="utf-8">' + (await page.evaluate(() => window.copied)),
    );
    await q('.pub-full>header .pub-tabs button').last().click();
    assert.equal(await q('.pub-dialog select').inputValue(), await row(1).locator('select').inputValue());
    await btn('Copy caption').click();
    await page.getByText('Caption copied').waitFor();
    const caption = await page.evaluate(() => navigator.clipboard.readText());
    assert.equal(caption, await q('.pub-caption textarea').inputValue());
    fs.writeFileSync(path.join(out, 'caption.txt'), caption);
    assert.deepEqual(await page.evaluate(() => window.designWrites.map(x => x.platform)), ['wechat']);
    await btn('Edit in Design Space').click();
    await page.evaluate(() => (window.failCanvas = true));
    await btn('Save changes').click();
    await q('.pub-inspector [role=alert]').filter({ hasText: 'Canvas write failed' }).waitFor();
    await page.evaluate(() => (window.failCanvas = false));
    await btn('Save changes').click();
    await q('.pub-inspector').waitFor({ state: 'hidden' });
    assert.equal(await row(1).locator('option').count(), 5);
    await q('.pub-dialog select').selectOption('magazine');
    await snap('rednote-cover');
    await btn('Next page').click();
    await snap('rednote-content');
    const count = await q('nav button').count();
    assert.ok(count > 3);
    await q('nav button').last().click();
    await snap('rednote-closing');
    await q('nav button').nth(1).click();
    const parity = await page.evaluate(async (fixture) => {
      const { prepare, makeCards, builtins } = window.api;
      const data = await prepare(window.source, new AbortController().signal);
      const cards = makeCards(data, builtins.rednote[0], '3:4');
      const normalize = (s) => s.replace(/\s+/g, '');
      const rows = cards.map(({ node }) => node.querySelector('.body'));
      rows.forEach((row) => row.querySelectorAll('.mark,figcaption').forEach((el) => el.remove()));
      const text = rows.map((n) => n.textContent).join('');
      return {
        // Fumi renders HTML tags as inert text and strips the tags on cards.
        same:
          normalize(text) ===
          normalize(
            fixture ? data.content.textContent.replace('Closing.', 'alert(1)Closing.') : data.content.textContent,
          ),
        unsafe: rows.some((n) => !!n.querySelector('script,iframe,[onclick]')),
        images: rows.reduce((a, n) => a + n.querySelectorAll('img').length, 0),
        expected: data.content.querySelectorAll('img').length,
      };
    }, !sample);
    assert.equal(parity.unsafe, false);
    assert.equal(parity.images, parity.expected);
    assert.equal(parity.same, true);
    console.log('Complete text and images', parity);

    await q('.pub-actions .pub-primary').click();
    await page.waitForFunction(
      () => document.querySelector('.pub-notice[role=status]')?.textContent?.startsWith('Saved '),
      null,
      { timeout: 120000 },
    );
    assert.equal(files.length, count);
    const saved = await page.evaluate(async () => {
      const writes = window.designWrites;
      const last = writes.at(-1);
      window.electron.readMarkdownImageAsset = async () => { throw Error('No attachment access'); };
      const rebuilt = await window.api.prepare({ ...last.source, files: null }, new AbortController().signal);
      return [writes.map(x => x.platform), last.pageId, last.index, last.source.content === window.source.content,
        rebuilt.missing.length, rebuilt.content.querySelectorAll('img').length];
    });
    assert.deepEqual(saved, [['wechat', 'rednote', 'rednote'], 'test-page', 1, true, 0, parity.images]);
    await btn('Pages').click();
    const extra = await page.evaluate(async () => {
      const { prepare, makeCards, builtins } = window.api;
      const missing = await prepare(
        { title: 'Test', content: '![warning](missing.png)', files: { cwd: '.', filePath: 'x.md' } },
        new AbortController().signal,
      );
      const p = await prepare(
        { title: 'Test', content: '**' + '汉字👩‍💻abcdef '.repeat(300).trimEnd() + '**\n\nend', files: null },
        new AbortController().signal,
      );
      const cards = makeCards(p, builtins.rednote[1], '1:1');
      const text = cards.map((c) => c.node.querySelector('.body').textContent).join('');
      const png = await window.api.renderCard(cards[1]);
      const view = new DataView(png.buffer);
      if (view.getUint32(16) !== 1080 || view.getUint32(20) !== 1080) throw Error('Wrong square export dimensions.');
      return [
        missing.missing.length,
        cards.length,
        text.replace(/\s/g, '') === p.content.textContent.replace(/\s/g, ''),
        cards.every((c) => c.node.style.height === '300px'),
      ];
    });
    assert.ok(extra[0] === 1 && extra[1] > 5 && extra[2] && extra[3], JSON.stringify(extra));
    await page.evaluate(() => {
      window.electron.pages.read = async () => ({ title: 'One card', content: 'Short body.' });
    });
    await row(1).getByText('Manage templates').click();
    await q('.pub-pencil').click();
    await q('.pub-inspector').waitFor();
    assert.equal(await q('.pub-inspector [aria-current=true]').count(), 1);
    await q('.pub-editor-bar .design-back-button').click();
    await btn('Close').click();
    // Hold the reads so even a one-frame loading dialog or an empty first paint fails.
    await page.evaluate(() => {
      window.reads = {};
      window.electron.design.readPublishing = ({ documentId }) => new Promise((resolve, reject) => {
        window.reads[documentId] = { resolve, reject };
      });
      window.openSaved('first');
    });
    await page.waitForFunction(() => window.reads.first);
    assert.equal(await q('dialog[open]').count(), 0);
    await page.evaluate(() => window.openSaved('second'));
    await page.waitForFunction(() => window.reads.second);
    await page.evaluate(() => {
      const observer = new MutationObserver(() => {
        const dialog = document.querySelector('dialog[open]');
        if (!dialog) return;
        observer.disconnect();
        const board = dialog.querySelector('.pub-template-board');
        window.firstPaint = [dialog.ariaLabel, board && getComputedStyle(board).visibility, !!board?.shadowRoot?.firstElementChild];
      });
      observer.observe(document.body, { childList: true, subtree: true });
      window.reads.second.resolve(window.designWrites.at(-1));
    });
    await page.waitForFunction(() => window.firstPaint);
    assert.deepEqual(await page.evaluate(() => window.firstPaint), ['Design Space', 'visible', true]);
    await page.evaluate(() => window.reads.first.reject(Error('Stale read')));
    await btn('All designs').click();
    await q('dialog[open]').waitFor({ state: 'detached' });
    await page.evaluate(() => window.openSaved('unavailable'));
    await page.waitForFunction(() => window.reads.unavailable);
    await page.evaluate(() => window.reads.unavailable.reject(Error('Could not read canvas')));
    await q('dialog[open] [role=alert]').filter({ hasText: 'Could not read canvas' }).waitFor();
    await btn('Close').click();
    await q('dialog[open]').waitFor({ state: 'detached' });
    console.log('Saved canvas opens directly with a visible board, stale reads ignored and failure dismissible');
    assert.deepEqual(errors, []);
    console.log('PASS', out);
  } catch (e) {
    console.error((await page.locator('body').innerText()).slice(-700));
    await snap('failure');
    throw e;
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
