// The design component runtime in a real Chromium frame: template + logic +
// props render with layer ids intact; events and board links work only in
// play mode; a saved update keeps logic state and tells the logic through
// updated(), so it can put back what it added; broken logic reports errors.
const { app, BrowserWindow, session } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

app.on('window-all-closed', () => {});
const dist = '../../dist-electron';
const { designFrameHtml } = require(`${dist}/shared/design-frame.js`);
const { isDesignComponent, setDesignLogic, setDesignProps, designLogicOf, designPropsOf, patchDesignLogic } = require(`${dist}/shared/design-component.js`);
const { sanitizeDesignHtml } = require(`${dist}/shared/design-html.js`);

const BOARD = `<!doctype html><html><head><style>.on{color:rgb(255, 0, 0)}</style></head><body>
<main data-aegis-node-id="main">
  <h1 data-aegis-node-id="title">{{ title }}</h1>
  <ul data-aegis-node-id="list"><li data-aegis-node-id="item" data-aegis-for="(n, i) in items" class="{{ i === active ? 'on' : '' }}" data-aegis-on-click="pick(i)">{{ n }}</li></ul>
  <p data-aegis-node-id="empty" data-aegis-if="!items.length">Empty</p><p data-aegis-node-id="count" data-aegis-else>{{ count }} items</p>
  <button data-aegis-node-id="toggle" data-aegis-on-click="open = !open">Toggle</button>
  <div data-aegis-node-id="panel" data-aegis-if="open">Panel</div>
  <a data-aegis-node-id="next" data-aegis-goto="Pricing" onclick="alert(1)" href="https://example.com">Next</a>
  <img data-aegis-node-id="pic" data-aegis-bind-src="'https://example.com/x.png'" alt="x">
</main>
<script type="text/x-aegis-logic">class Board extends AegisBoard {
  state = { active: 0, open: false };
  pick(i) { this.setState({ active: i }); }
  values() { return { count: this.props.items.length }; }
}</script>
<script type="application/x-aegis-props">{"title":{"type":"string","default":"Hello"},"items":{"type":"list","default":["A","B","C"]},"$preview":{"title":"Preview title"}}</script>
<script>window.evil = true</script>
</body></html>`;

async function open(html, mode) {
  const w = new BrowserWindow({ show: false, width: 800, height: 600, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  await w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(designFrameHtml(html, 'n0nce', false, { mode }))}`);
  await w.webContents.executeJavaScript('window.__aegisRuntime ? window.__aegisRuntime.ready : null');
  return w;
}
const js = (w, code) => w.webContents.executeJavaScript(code);

app.whenReady().then(async () => {
  let code = 0;
  try {
    // Format helpers and the sanitizer.
    const clean = sanitizeDesignHtml(BOARD);
    assert.ok(isDesignComponent(clean));
    assert.ok(!clean.includes('window.evil'), 'executable scripts are dropped');
    assert.ok(!/onclick/i.test(clean), 'event handler attributes are dropped');
    assert.ok(!clean.includes('https://example.com"'), 'remote href is dropped');
    assert.match(designLogicOf(clean), /class Board extends AegisBoard/);
    assert.equal(designPropsOf(clean).title.default, 'Hello');
    const relogic = patchDesignLogic(clean, 'active: 0', 'active: 2');
    assert.match(designLogicOf(relogic), /active: 2/);
    assert.throws(() => patchDesignLogic(clean, 'nope', 'x'), /PATCH_NOT_FOUND/);
    assert.equal(designLogicOf(setDesignLogic(clean, '')), null, 'empty logic removes the block');
    assert.throws(() => setDesignProps(clean, { bad: { type: 'weird' } }), /needs a type/);
    assert.ok(!isDesignComponent('<!doctype html><html><head></head><body><p>Static</p></body></html>'));
    assert.ok(!designFrameHtml('<p>Static</p>', 'n', true).includes('data-aegis-runtime'), 'static boards load no runtime');
    assert.ok(!designFrameHtml(BOARD, 'n', true, { mode: 'static' }).includes('data-aegis-runtime'), 'static mode loads no runtime');

    // Play mode: rendered with props ($preview wins), loop, if/else, values().
    const play = await open(BOARD, 'play');
    assert.equal(await js(play, 'document.querySelector("[data-aegis-node-id=title]").textContent'), 'Preview title');
    assert.deepEqual(await js(play, '[...document.querySelectorAll("[data-aegis-node-id=item]")].map(e=>[e.textContent,e.dataset.aegisInstance,e.className])'), [['A', '0', 'on'], ['B', '1', ''], ['C', '2', '']]);
    assert.equal(await js(play, 'document.querySelector("[data-aegis-node-id=count]").textContent'), '3 items');
    assert.equal(await js(play, '!!document.querySelector("[data-aegis-node-id=empty]")'), false);
    assert.equal(await js(play, '!!document.querySelector("[data-aegis-node-id=panel]")'), false);
    assert.equal(await js(play, 'document.querySelector("[data-aegis-node-id=pic]").getAttribute("src")'), null, 'a bound remote src is refused');
    assert.equal(await js(play, 'document.querySelector("[data-aegis-node-id=next]").getAttribute("href")'), null);
    // Events work in play mode.
    await js(play, 'document.querySelectorAll("[data-aegis-node-id=item]")[1].click()');
    assert.deepEqual(await js(play, '[...document.querySelectorAll("[data-aegis-node-id=item]")].map(e=>e.className)'), ['', 'on', '']);
    await js(play, 'document.querySelector("[data-aegis-node-id=toggle]").click()');
    assert.equal(await js(play, 'document.querySelector("[data-aegis-node-id=panel]")?.textContent'), 'Panel', 'assigning a state key from a handler updates state');
    // Board links post to the canvas.
    const goto = await js(play, 'new Promise(r=>{addEventListener("message",e=>{if(e.data?.event==="goto")r(e.data)});document.querySelector("[data-aegis-node-id=next]").click()})');
    assert.equal(goto.board, 'Pricing');
    assert.equal(goto.nonce, 'n0nce');
    // A saved update keeps logic state when the logic is unchanged.
    await js(play, `window.__aegisRuntime.update(${JSON.stringify(clean.replace('Preview title', 'Renamed'))})`);
    assert.equal(await js(play, 'document.querySelector("[data-aegis-node-id=title]").textContent'), 'Renamed');
    assert.deepEqual(await js(play, '[...document.querySelectorAll("[data-aegis-node-id=item]")].map(e=>e.className)'), ['', 'on', ''], 'state survives the update');
    assert.deepEqual(await js(play, 'window.__aegisRuntime.errors'), []);
    play.destroy();

    // Edit mode: the canvas owns input, so nothing reacts.
    const edit = await open(BOARD, 'edit');
    await js(edit, 'document.querySelectorAll("[data-aegis-node-id=item]")[2].click()');
    assert.deepEqual(await js(edit, '[...document.querySelectorAll("[data-aegis-node-id=item]")].map(e=>e.className)'), ['on', '', '']);
    edit.destroy();

    // Broken logic and expressions report errors; the template still renders.
    const broken = BOARD.replace('pick(i) {', 'pick(i) { this.setState({ active: i }) } }} oops {').replace('{{ n }}', '{{ n.missing.deep }}');
    const bad = await open(broken, 'play');
    const errors = await js(bad, 'window.__aegisRuntime.errors');
    assert.ok(errors.some((e) => /logic/.test(e)), `logic error reported: ${errors}`);
    assert.ok(errors.some((e) => /board logic: .*Unexpected/.test(e)), `the syntax error itself is reported: ${errors}`);
    assert.ok(!errors.some((e) => /security policy/.test(e)), `a syntax error is not mistaken for a blocked script: ${errors}`);
    assert.ok(errors.some((e) => /n\.missing\.deep/.test(e)), `expression error reported: ${errors}`);
    assert.equal(await js(bad, 'document.querySelectorAll("[data-aegis-node-id=item]").length'), 3, 'template renders without logic');
    bad.destroy();
    // Source that closes its own wrapper early is refused, as it was when it was parsed on its own.
    const stray = await open(BOARD.replace('values() { return { count: this.props.items.length }; }\n}', 'values() { return { count: this.props.items.length }; }\n}\n}\nfunction leaked(x) { return x;'), 'play');
    const strayErrors = await js(stray, 'window.__aegisRuntime.errors');
    assert.ok(strayErrors.some((e) => /board logic: .*closes a block/.test(e)), `a stray closing brace is a logic error: ${strayErrors}`);
    stray.destroy();
    // Inside the packaged app: a board frame is a srcdoc iframe, so it obeys the
    // window's policy as well as its own, and that policy forbids eval. Logic and
    // expressions still have to run (development has no such policy, so only this catches it).
    const appPolicy = /"(default-src 'self'; script-src [^"]+)"/.exec(fs.readFileSync(path.join(__dirname, '../../src/electron/main.ts'), 'utf8'))?.[1];
    assert.ok(appPolicy, "the packaged app's policy is found in main.ts");
    assert.ok(!/unsafe-eval/.test(appPolicy), "the packaged app's policy forbids eval");
    const framed = designFrameHtml(BOARD, 'n0nce', true, { mode: 'edit' });
    const attr = (text) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    // Delivered the way the packaged window gets it: a response header on a page loaded
    // from a file. (A header also hides the nonce attribute, unlike a meta tag.)
    const packaged = session.fromPartition(`packaged-policy-${Date.now()}`);
    packaged.webRequest.onHeadersReceived((details, callback) => callback({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [appPolicy] } }));
    const hostDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-board-host-'));
    const hosted = async (html) => {
      const file = path.join(hostDir, `${Math.random().toString(36).slice(2)}.html`);
      fs.writeFileSync(file, `<!doctype html><iframe sandbox="allow-scripts" srcdoc="${attr(designFrameHtml(html, 'n0nce', true, { mode: 'edit' }))}"></iframe>`);
      const w = new BrowserWindow({ show: false, width: 800, height: 600, webPreferences: { session: packaged, sandbox: true, contextIsolation: true, nodeIntegration: false } });
      await w.loadFile(file);
      let frame = null;
      for (let i = 0; i < 100 && !frame; i++) {
        const candidate = w.webContents.mainFrame.frames[0];
        if (candidate && (await candidate.executeJavaScript('!!window.__aegisRuntime').catch(() => false))) frame = candidate;
        else await new Promise((r) => setTimeout(r, 50));
      }
      assert.ok(frame, 'the board frame loads inside a page with the packaged policy');
      await frame.executeJavaScript('window.__aegisRuntime.ready');
      return { w, frame };
    };
    const { w: host, frame: inner } = await hosted(BOARD);
    assert.equal(await host.webContents.executeJavaScript('(()=>{try{new Function("return 1")();return "eval allowed"}catch{return "eval blocked"}})()'), 'eval blocked', 'the host page really runs under the packaged policy');
    assert.deepEqual(await inner.executeJavaScript('window.__aegisRuntime.errors'), [], 'no logic error under the packaged policy');
    assert.equal(await inner.executeJavaScript('document.querySelector("[data-aegis-node-id=title]").textContent'), 'Preview title', 'expressions evaluate');
    assert.deepEqual(await inner.executeJavaScript('[...document.querySelectorAll("[data-aegis-node-id=item]")].map(e=>e.className)'), ['on', '', ''], 'logic state reaches the template');
    assert.equal(await inner.executeJavaScript('document.querySelector("[data-aegis-node-id=count]").textContent'), '3 items', 'values() runs');
    assert.ok(!framed.includes('unsafe-eval'), 'a board frame asks for no eval either');
    host.destroy();
    // Broken source is still reported as what it is, not as a blocked script.
    const { w: brokenHost, frame: brokenInner } = await hosted(broken);
    const hostedErrors = await brokenInner.executeJavaScript('window.__aegisRuntime.errors');
    assert.ok(hostedErrors.some((e) => /board logic: .*Unexpected/.test(e)), `syntax error reported under the packaged policy: ${hostedErrors}`);
    assert.ok(!hostedErrors.some((e) => /security policy/.test(e)), `nothing was blocked: ${hostedErrors}`);
    brokenHost.destroy();
    fs.rmSync(hostDir, { recursive: true, force: true });

    // mounted() runs once per logic instance, not on every saved edit.
    const COUNT = `<!doctype html><html><head></head><body><p data-aegis-node-id="n" data-aegis-if="true">{{ $board.count }}</p><script type="text/x-aegis-logic">class Board extends AegisBoard { count = 0; mounted() { this.count++; } updated() { window.updatedCalls = (window.updatedCalls || 0) + 1; } unmounted() { window.unmountedCalls = 1; } }</script></body></html>`;
    const mw = new BrowserWindow({ show: false, width: 400, height: 200, webPreferences: { sandbox: true, contextIsolation: true } });
    await mw.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(designFrameHtml(COUNT, 'n0nce', false, { mode: 'play' }))}`);
    await js(mw, 'window.__aegisRuntime.ready');
    await js(mw, `window.__aegisRuntime.update(${JSON.stringify(sanitizeDesignHtml(COUNT.replace('<p ', '<p title="edited" ')))});window.__aegisRuntime.update(${JSON.stringify(sanitizeDesignHtml(COUNT))})`);
    assert.equal(await js(mw, 'document.querySelector("[data-aegis-node-id=n]").textContent'), '1', 'mounted once across saved edits');
    assert.equal(await js(mw, 'window.updatedCalls'), 2, 'updated() once per saved edit: the page under the kept logic is new');
    assert.equal(await js(mw, 'window.unmountedCalls'), undefined, 'kept logic is not unmounted');
    mw.destroy();

    // What logic adds to the page by hand: a saved edit rebuilds the page, so the
    // logic puts it back from updated(). Driven as the canvas does, by message.
    const stage = (logic) => `<!doctype html><html><head></head><body><main data-aegis-node-id="stage" class="stage"><h1 data-aegis-node-id="t">Title</h1></main><script type="text/x-aegis-logic">${logic}</script></body></html>`;
    const draw = `this.canvas = document.createElement('canvas'); this.canvas.width = 20; this.canvas.height = 20; this.canvas.getContext('2d').fillRect(0, 0, 20, 20);`;
    const KEEPS = stage(`class Board extends AegisBoard {
  mounted() { this.attach(); }
  updated() { this.attach(); }
  attach() { const host = document.querySelector('.stage'); if (!host) return; if (!this.canvas) { ${draw} } if (this.canvas.parentNode !== host) host.append(this.canvas); }
}`);
    const LOSES = stage(`class Board extends AegisBoard { mounted() { ${draw} document.querySelector('.stage').append(this.canvas); } }`);
    const canvasFrame = async (html) => {
      const w = new BrowserWindow({ show: false, width: 400, height: 300, webPreferences: { sandbox: true, contextIsolation: true } });
      await w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(designFrameHtml(html, 'n0nce', true, { mode: 'edit' }))}`);
      await js(w, 'window.__aegisRuntime.ready');
      return w;
    };
    const patch = (w, html) => js(w, `new Promise(r=>{const on=e=>{if(e.data?.type==='aegis-design-patched'){removeEventListener('message',on);r(e.data.ok)}};addEventListener('message',on);postMessage({type:'aegis-design-patch',nonce:'n0nce',request:'r',html:${JSON.stringify(sanitizeDesignHtml(html))}},'*')})`);
    // [canvases in the stage, the first one still holds its drawing, the title]
    const seen = (w) => js(w, `(()=>{const c=document.querySelectorAll('.stage canvas');return [c.length, c.length ? c[0].getContext('2d').getImageData(10,10,1,1).data[3] : 0, document.querySelector('[data-aegis-node-id=t]').textContent]})()`);
    const kw = await canvasFrame(KEEPS);
    assert.deepEqual(await seen(kw), [1, 255, 'Title']);
    assert.deepEqual(await js(kw, 'window.__aegisRuntime.added()'), ['canvas'], 'the runtime knows what logic added');
    assert.equal(await patch(kw, KEEPS), true);
    assert.deepEqual(await seen(kw), [1, 255, 'Title'], 'the added node is back after an edit with the same HTML');
    assert.equal(await patch(kw, KEEPS.replace('>Title<', '>Renamed<')), true);
    assert.deepEqual(await seen(kw), [1, 255, 'Renamed'], 'and after an edit that changed the HTML');
    assert.deepEqual(await js(kw, 'window.__aegisRuntime.errors'), []);
    kw.destroy();
    const lw = await canvasFrame(LOSES);
    assert.deepEqual(await seen(lw), [1, 255, 'Title']);
    assert.equal(await patch(lw, LOSES), true);
    assert.deepEqual(await seen(lw), [0, 0, 'Title'], 'logic that only adds its node in mounted() loses it (design_preview reports this)');
    assert.deepEqual(await js(lw, 'window.__aegisRuntime.added()'), []);
    lw.destroy();

    // Local style edits: the canvas writes them as inline `!important` declarations, which React's
    // style prop drops. They must still render, win over the stylesheet, follow state and go away on reset.
    const LOCAL = `<!doctype html><html><head><style>.t{color:rgb(1, 2, 3) !important}.box{background-color:rgb(4, 5, 6)}path{stroke:rgb(7, 8, 9)}</style></head><body>
<p class="t" data-aegis-node-id="text" style="color: rgb(239, 68, 68) !important; -webkit-text-fill-color: currentcolor !important; margin-top: 3px">{{ label }}</p>
<div class="box" data-aegis-node-id="box" style="background-color: rgb(34, 197, 94) !important">Box</div>
<ul><li data-aegis-node-id="item" data-aegis-for="n in items" style="color: var(--pick) !important; --pick: rgb(79, 91, 213)">{{ n }}</li></ul>
<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path data-aegis-node-id="path" d="M4 12l6 6l10 -12" style="stroke: rgb(245, 158, 11) !important"></path></svg>
<div data-aegis-node-id="bound" data-aegis-bind-style="strong ? 'color: rgb(10, 20, 30) !important; padding-left: 2px' : 'color: rgb(40, 50, 60); padding-left: 2px'" data-aegis-on-click="strong = !strong">Bound</div>
<script type="text/x-aegis-logic">class Board extends AegisBoard { state = { label: 'Local', items: ['A', 'B'], strong: true } }</script>
</body></html>`;
    const local = sanitizeDesignHtml(LOCAL);
    assert.match(local, /color: rgb\(239, 68, 68\) !important/, 'the sanitizer keeps the priority');
    const decl = (id, prop) => `(()=>{const el=document.querySelector('[data-aegis-node-id=${id}]');return [getComputedStyle(el).getPropertyValue('${prop}'),el.style.getPropertyPriority('${prop}')]})()`;
    for (const mode of ['edit', 'play']) {
      const sw = await open(local, mode);
      assert.deepEqual(await js(sw, decl('text', 'color')), ['rgb(239, 68, 68)', 'important'], `${mode}: a local text color wins over an !important rule`);
      assert.deepEqual(await js(sw, decl('text', '-webkit-text-fill-color')), ['rgb(239, 68, 68)', 'important'], `${mode}: prefixed properties keep their priority`);
      assert.deepEqual(await js(sw, decl('text', 'margin-top')), ['3px', ''], `${mode}: declarations without priority stay React's`);
      assert.deepEqual(await js(sw, decl('box', 'background-color')), ['rgb(34, 197, 94)', 'important'], `${mode}: a local fill renders`);
      assert.deepEqual(await js(sw, `[...document.querySelectorAll('[data-aegis-node-id=item]')].map(el=>getComputedStyle(el).color)`), ['rgb(79, 91, 213)', 'rgb(79, 91, 213)'], `${mode}: every loop item takes it, tokens resolve`);
      assert.deepEqual(await js(sw, decl('path', 'stroke')), ['rgb(245, 158, 11)', 'important'], `${mode}: vector layers take it`);
      assert.deepEqual(await js(sw, decl('bound', 'color')), ['rgb(10, 20, 30)', 'important'], `${mode}: a bound style string keeps its priority`);
      // Reset on the canvas: the declaration is gone from the saved board, the stylesheet applies again.
      await js(sw, `window.__aegisRuntime.update(${JSON.stringify(local.replace('color: rgb(239, 68, 68) !important; -webkit-text-fill-color: currentcolor !important; ', '').replace(' style="background-color: rgb(34, 197, 94) !important"', ''))})`);
      assert.deepEqual(await js(sw, decl('text', 'color')), ['rgb(1, 2, 3)', ''], `${mode}: a removed local color gives the stylesheet back`);
      assert.deepEqual(await js(sw, decl('box', 'background-color')), ['rgb(4, 5, 6)', ''], `${mode}: a removed local fill gives the stylesheet back`);
      assert.deepEqual(await js(sw, decl('text', 'margin-top')), ['3px', '']);
      sw.destroy();
    }
    // State can move a property between priorities on the same element: neither value sticks.
    const tw = await open(local, 'play');
    await js(tw, 'document.querySelector("[data-aegis-node-id=bound]").click()');
    assert.deepEqual(await js(tw, decl('bound', 'color')), ['rgb(40, 50, 60)', ''], 'important → plain on the same element');
    assert.equal(await js(tw, 'getComputedStyle(document.querySelector("[data-aegis-node-id=bound]")).paddingLeft'), '2px');
    await js(tw, 'document.querySelector("[data-aegis-node-id=bound]").click()');
    assert.deepEqual(await js(tw, decl('bound', 'color')), ['rgb(10, 20, 30)', 'important'], 'plain → important on the same element');
    assert.deepEqual(await js(tw, 'window.__aegisRuntime.errors'), []);
    tw.destroy();

    // Components: props from attributes and bindings, slots, own state per instance, styles, missing ones.
    const components = { Card: { html: '<style>.card{padding:4px}</style><div class="card"><h3 data-aegis-node-id="c-title">{{ title }}</h3><aegis-slot></aegis-slot><button data-aegis-node-id="c-btn" data-aegis-on-click="n = n + 1">{{ n }}</button></div>', logic: 'class Component extends AegisBoard { state = { n: 0 } }', props: { title: { type: 'string', default: 'Card' } } } };
    const USES = `<!doctype html><html><head></head><body><main data-aegis-node-id="m">
<aegis-use data-aegis-node-id="card1" component="Card" title="First" style="background-color: rgb(34, 197, 94) !important; padding: 9px"><p data-aegis-node-id="slotp">Inside</p></aegis-use>
<aegis-use data-aegis-node-id="card2" component="Card" data-aegis-bind-title="'Second ' + 2"></aegis-use>
<aegis-use data-aegis-node-id="missing" component="Nope"></aegis-use></main></body></html>`;
    const cw = new BrowserWindow({ show: false, width: 800, height: 600, webPreferences: { sandbox: true, contextIsolation: true } });
    await cw.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(designFrameHtml(USES, 'n0nce', false, { mode: 'play', components }))}`);
    await js(cw, 'window.__aegisRuntime.ready');
    assert.equal(await js(cw, 'document.querySelector("[data-aegis-node-id=card1]").className'), 'card', 'the instance root takes the instance layer id');
    assert.equal(await js(cw, 'document.querySelector("[data-aegis-node-id=card1] h3").textContent'), 'First');
    assert.equal(await js(cw, 'document.querySelector("[data-aegis-node-id=card1] h3").hasAttribute("data-aegis-node-id")'), false, "a component's own layers are not board layers");
    assert.equal(await js(cw, 'document.querySelector("[data-aegis-node-id=card1] [data-aegis-node-id=slotp]")?.textContent'), 'Inside', 'slot content keeps its board layer');
    assert.equal(await js(cw, 'document.querySelector("[data-aegis-node-id=card2] h3").textContent'), 'Second 2');
    assert.equal(await js(cw, 'getComputedStyle(document.querySelector("[data-aegis-node-id=card2]")).paddingTop'), '4px', 'component styles apply');
    // A style on the instance is a local edit of that layer: its root takes it, over the component's own.
    assert.deepEqual(await js(cw, '(()=>{const el=document.querySelector("[data-aegis-node-id=card1]"),c=getComputedStyle(el);return [c.backgroundColor,el.style.getPropertyPriority("background-color"),c.paddingTop]})()'), ['rgb(34, 197, 94)', 'important', '9px'], 'an instance takes its own inline style');
    assert.equal(await js(cw, 'getComputedStyle(document.querySelector("[data-aegis-node-id=card2]")).backgroundColor'), 'rgba(0, 0, 0, 0)', 'other instances of the component do not');
    await js(cw, 'document.querySelector("[data-aegis-node-id=card1] button").click();document.querySelector("[data-aegis-node-id=card1] button").click();document.querySelector("[data-aegis-node-id=card2] button").click()');
    assert.deepEqual(await js(cw, '[...document.querySelectorAll(".card button")].map(b=>b.textContent)'), ['2', '1'], 'each instance has its own state');
    assert.match(await js(cw, 'document.querySelector("[data-aegis-node-id=missing]").textContent'), /Missing component Nope/);
    assert.ok((await js(cw, 'window.__aegisRuntime.errors')).some((e) => /Nope/.test(e)));
    cw.destroy();
    console.log('PASS design runtime: format helpers, sanitizer, props/$preview, loops, if/else, values, play-only events, state assignment, board links, updates keep state, updated() after a saved edit, added nodes restored by message patch, error reporting, the packaged app policy, local !important styles (elements, loops, vectors, bound, reset, state), components (props, bindings, slots, per-instance state, styles, instance style, missing)');
  } catch (error) {
    console.error(error);
    code = 1;
  } finally {
    app.exit(code);
  }
});
