const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
// Editing by hand on the real canvas: several layers selected together
// (layer list, Shift-click, marquee), align and distribute, group and
// ungroup, layer list drag to another parent, copy and paste within a board
// and across boards, measuring, locked layers, undo and redo, and a board
// with logic that still plays afterwards.
exports.run = async ({ w, js, repo, sessionId, documentId, screenshotDir }) => {
  const { readDesignLayers, findDesignLayer, designLayerPath } = require(path.join(process.env.QA_ROOT, "dist-electron/shared/design-layers.js"));
  const { designLogicOf } = require(path.join(process.env.QA_ROOT, "dist-electron/shared/design-component.js"));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // What the page logged, for the report when a step times out.
  const logged = [];
  const onConsole = (e) => {
    if (e.level === "error" || e.level === "warning") logged.push(String(e.message).slice(0, 200));
    if (logged.length > 12) logged.shift();
  };
  w.webContents.on("console-message", onConsole);
  const until = async (fn, label, tries = 160) => {
    for (let i = 0; i < tries; i++) {
      if (await Promise.resolve().then(fn).catch(() => false)) return;
      await wait(50);
    }
    const state = await js('JSON.stringify({error:document.querySelector(".design-error")?.textContent??"",outlined:[...document.querySelectorAll(".design-selection.is-multi")].map(e=>e.dataset.layerId),rows:[...document.querySelectorAll(".design-inspector-layers [data-layer-id][aria-selected=true]")].map(e=>e.dataset.layerId),hint:document.querySelector(".design-canvas-hint")?.textContent})').catch(() => "");
    const more = await js('JSON.stringify({boards:[...document.querySelectorAll("[data-board-id].is-selected")].map(e=>e.dataset.boardId.slice(-6)),single:[...document.querySelectorAll(".design-selection:not(.is-multi)")].map(e=>e.dataset.layerId??"?"),bar:[...document.querySelectorAll(".design-float-bar [aria-label]")].map(e=>e.getAttribute("aria-label")).slice(0,8),meta:document.querySelector(".design-meta")?.textContent??"",focus:document.activeElement?.className?.toString().slice(0,60)??""})').catch((e) => String(e));
    const versions = (() => {
      try {
        return repo.history(sessionId, documentId).slice(0, 4).map((h) => `${h.revision} ${h.author?.kind} ${h.summary}`);
      } catch (e) {
        return String(e);
      }
    })();
    throw Error("Design multi-edit timeout: " + label + " | " + state + " | " + more + " | versions " + JSON.stringify(versions) + " | console " + JSON.stringify(logged));
  };
  const started = Date.now();
  const step = (label) => console.log("  multi-edit:", label, `${Date.now() - started}ms`);
  const shot = async (name) => {
    if (!screenshotDir) return;
    fs.mkdirSync(screenshotDir, { recursive: true });
    fs.writeFileSync(path.join(screenshotDir, name + ".png"), (await w.webContents.capturePage()).toPNG());
  };
  const doc = () => repo.read(sessionId, documentId);
  const write = (id, operations) => repo.update(sessionId, { documentId, operationId: id, operations }, undefined, { kind: "user", name: "QA" });
  const ARRANGE = `<!doctype html><html><head><style>body{margin:0;font:14px system-ui;color:#111}.stage{position:relative;height:420px;background:#f6f6f4}.box{position:absolute;width:60px;height:40px;background:#4f5bd5}.card{padding:12px;border-radius:8px;background:var(--tint);color:#fff}</style></head><body>
<main data-aegis-node-id="stage" class="stage" style="--tint:#2f855a">
<div data-aegis-node-id="b1" class="box" style="left:20px;top:30px"></div>
<div data-aegis-node-id="b2" class="box" style="left:140px;top:90px"></div>
<div data-aegis-node-id="b3" class="box" style="left:400px;top:200px"></div>
<section data-aegis-node-id="list" data-aegis-layer-name="List" style="position:absolute;left:20px;top:300px;display:flex;gap:8px"><div data-aegis-node-id="c1" class="card">One</div><div data-aegis-node-id="c2" class="card" data-aegis-goto="Paste target">Two</div><div data-aegis-node-id="c3" class="card">Three</div></section>
<aside data-aegis-node-id="vault" data-aegis-layer-name="Vault" data-aegis-locked="true" style="position:absolute;right:20px;top:20px;width:90px;height:60px;background:#ddd"><span data-aegis-node-id="vault-text">Locked</span></aside>
</main></body></html>`;
  const TARGET = `<!doctype html><html><head><style>body{margin:0;font:14px Georgia;color:#222}.card{background:#eee}</style></head><body><main data-aegis-node-id="t-main" style="padding:20px"><h1 data-aegis-node-id="t-title">Paste target</h1></main></body></html>`;
  const LOGIC = `<!doctype html><html><head><style>body{margin:0;font:16px system-ui}main{padding:24px}</style></head><body><main data-aegis-node-id="l-main">
<h1 data-aegis-node-id="l-title">{{ count }} clicks</h1>
<button data-aegis-node-id="l-inc" data-aegis-on-click="inc()">Add</button>
<p data-aegis-node-id="l-note">Note</p>
<a data-aegis-node-id="l-go" data-aegis-goto="Paste target">Go</a>
<p data-aegis-node-id="l-label">Counter demo<span data-aegis-node-id="l-hint" style="margin-left:8px;color:#888">tap Add</span></p>
</main></body></html>`;
  const LOGIC_JS = "class Board extends AegisBoard { state = { count: 0 }; inc() { this.setState({ count: this.state.count + 1 }); } }";
  write("multi-edit-add", [
    { type: "add", name: "Arrange", x: 0, y: 2600, width: 600, height: 420, html: ARRANGE },
    { type: "add", name: "Paste target", x: 700, y: 2600, width: 500, height: 420, html: TARGET },
    { type: "add", name: "Counter", x: 1300, y: 2600, width: 400, height: 300, html: LOGIC, js: LOGIC_JS },
  ]);
  const board = (name) => doc().boards.find((b) => b.name === name);
  const arrangeId = board("Arrange").id;
  const targetId = board("Paste target").id;
  const counterId = board("Counter").id;
  const flat = (nodes) => nodes.flatMap((n) => [n, ...flat(n.children)]);
  const layers = (name) => readDesignLayers(board(name).html);
  const ids = (name) => flat(layers(name)).map((n) => n.id);
  const kids = (name, id) => findDesignLayer(layers(name), id).children.map((n) => n.id);
  const parentOf = (name, id) => designLayerPath(layers(name), id)?.at(-1)?.id ?? null;
  const assertUnique = (name) => assert.equal(new Set(ids(name)).size, ids(name).length, `layer ids on ${name} are unique`);
  const frames = () => w.webContents.mainFrame.framesInSubtree.filter((f) => f.url === "about:srcdoc");
  /** The canvas frame showing a layer (edit mode, not a Play frame). */
  const frameWith = async (id) => {
    for (const f of frames()) {
      const hit = await f.executeJavaScript(`!!document.querySelector('[data-aegis-node-id="${id}"]') && window.__aegisRuntime?.mode !== "play"`).catch(() => false);
      if (hit) return f;
    }
    return null;
  };
  const inFrame = async (marker, code) => {
    let f;
    await until(async () => !!(f = await frameWith(marker)), "frame with " + marker);
    return f.executeJavaScript(code);
  };
  const rect = (marker, id) =>
    inFrame(marker, `(()=>{const r=document.querySelector('[data-aegis-node-id="${id}"]').getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)}})()`);
  const viewportKey = (init) =>
    js(`(()=>{const v=document.querySelector(".design-viewport");v.focus();v.dispatchEvent(new KeyboardEvent("keydown",${JSON.stringify({ bubbles: true, cancelable: true, ...init })}))})()`);
  const mod = process.platform === "darwin" ? { metaKey: true } : { ctrlKey: true };
  const undo = () => viewportKey({ key: "z", code: "KeyZ", ...mod });
  const redo = () => (process.platform === "darwin" ? viewportKey({ key: "z", code: "KeyZ", shiftKey: true, ...mod }) : viewportKey({ key: "y", code: "KeyY", ...mod }));
  const settled = () => until(() => js('!document.querySelector(".design-meta")?.textContent.includes("Saving")'), "save settled");
  const revision = (name) => board(name).contentRevision;
  /** Runs an edit and waits for the board's next saved version. */
  const saved = async (name, action, label) => {
    const before = revision(name);
    await action();
    await until(() => revision(name) > before, label);
    await settled();
    await wait(120);
  };
  const row = (id) => `.design-inspector-layers [data-layer-id="${id}"]`;
  const clickRow = (id, modifiers = {}) =>
    js(`document.querySelector(${JSON.stringify(row(id) + " .design-layer-name")}).dispatchEvent(new MouseEvent("click",${JSON.stringify({ bubbles: true, cancelable: true, ...modifiers })}))`);
  const multiIds = () => js('[...document.querySelectorAll(".design-selection.is-multi")].map(e=>e.dataset.layerId).sort()');
  const selectedRows = () => js('[...document.querySelectorAll(".design-inspector-layers [data-layer-id][aria-selected=true]")].map(e=>e.dataset.layerId).sort()');
  const pickSeveral = async (list) => {
    await clickRow(list[0]);
    await until(() => js(`document.querySelector(${JSON.stringify(row(list[0]))})?.getAttribute("aria-selected")==="true"`), "row " + list[0] + " selected");
    for (const id of list.slice(1)) await clickRow(id, mod);
    await until(async () => JSON.stringify(await multiIds()) === JSON.stringify([...list].sort()), "outlines for " + list.join(","));
  };
  const failure = () => js('document.querySelector(".design-error")?.textContent ?? ""');
  const clearFailure = async () => {
    if (await failure()) await js('document.querySelector(".design-error button")?.click()');
    await until(async () => !(await failure()), "error cleared");
  };
  /** A point of a board (board coordinates) on the screen. */
  const screen = (boardId, p) =>
    js(`(()=>{const b=document.querySelector('[data-board-id="${boardId}"] iframe').getBoundingClientRect();const z=+document.querySelector(".design-viewport").dataset.viewZoom;return {x:Math.round(b.x+${p.x}*z),y:Math.round(b.y+${p.y}*z)}})()`);
  const mouse = (type, p, extra = {}) => w.webContents.sendInputEvent({ type, x: p.x, y: p.y, ...extra });
  const press = async (p, modifiers = []) => {
    w.focus();
    mouse("mouseMove", p, { modifiers });
    mouse("mouseDown", p, { button: "left", clickCount: 1, modifiers });
    mouse("mouseUp", p, { button: "left", clickCount: 1, modifiers });
    await wait(180);
  };

  // The layer list is open beside the canvas, and the new boards are in view.
  if (!(await js('!!document.querySelector(".design-inspector-layers")'))) {
    await viewportKey({ key: "¬", code: "KeyL", altKey: true });
    await until(() => js('!!document.querySelector(".design-inspector-layers")'), "layer list open");
  }
  await until(() => js(`!!document.querySelector('[data-board-row="${arrangeId}"]')`), "new boards listed");
  await until(async () => !!(await frameWith("b1")) && !!(await frameWith("t-title")) && !!(await frameWith("l-title")), "new boards render");
  await js(`document.querySelector('[data-board-row="${arrangeId}"] .design-layer-name').click()`);
  await until(() => js(`document.querySelector('[data-board-id="${arrangeId}"]')?.classList.contains("is-selected")`), "Arrange selected");
  // Selecting a board does not open its tree in the list (the list keeps what was open before): open the three new boards.
  for (const id of [arrangeId, targetId, counterId])
    await js(`(()=>{const r=document.querySelector('[data-board-row="${id}"]');if(r?.getAttribute("aria-expanded")==="false")r.querySelector(".design-layer-disclosure").click()})()`);
  await until(() => js(`!!document.querySelector('.design-inspector-layers [data-layer-id="b1"]')`), "Arrange layers listed");
  await viewportKey({ key: "@", code: "Digit2", shiftKey: true });
  await wait(250);
  step("boards ready");

  // ── Several layers from the layer list ────────────────────────────────────
  // Let the first layer's measurement arrive while a new multi-selection is
  // queued, before React commits it. A frame reply must never act as a click.
  await js(`(() => {
    const frame = document.querySelector('[data-board-id="${arrangeId}"] iframe');
    const addSecond = (event) => {
      const data = event.data;
      if (event.source !== frame.contentWindow || data?.type !== "aegis-design-select" ||
          !data.requested || data.anchor?.nodeId !== "b1") return;
      window.removeEventListener("message", addSecond, true);
      event.stopImmediatePropagation();
      document.querySelector(${JSON.stringify(row("b2") + " .design-layer-name")})
        .dispatchEvent(new MouseEvent("click", ${JSON.stringify({ bubbles: true, cancelable: true, ...mod })}));
      window.dispatchEvent(new MessageEvent("message", { data, source: event.source, origin: event.origin }));
    };
    window.addEventListener("message", addSecond, true);
  })()`);
  await clickRow("b1");
  await until(async () => JSON.stringify(await multiIds()) === '["b1","b2"]', "a late single-layer reply preserves the new selection");
  assert.deepEqual(await selectedRows(), ["b1", "b2"]);
  await pickSeveral(["b1", "b2", "b3"]);
  assert.deepEqual(await selectedRows(), ["b1", "b2", "b3"], "the list marks every selected layer");
  assert.equal(await js('!!document.querySelector(".design-multi-bounds")'), true, "one box around the selection");
  await until(() => js('!!document.querySelector(".design-arrange-tools")'), "arrange strip");
  assert.equal(await js('document.querySelector(".design-arrange-tools .design-float-name").textContent'), "3 layers");
  assert.equal(await js('document.querySelector(".design-canvas-hint").textContent'), "3 layers selected");
  assert.equal(await js('!!document.querySelector(".design-arrange-panel")'), true, "Properties shows the arrange panel");
  assert.equal(await js('document.querySelectorAll(".design-resize-handle").length'), 0, "no resize handles for several layers");
  await shot("multi-edit-selection");
  // ⌘-click takes a layer out again; a layer and a layer inside it are never both selected.
  await clickRow("b2", mod);
  await until(async () => JSON.stringify(await multiIds()) === '["b1","b3"]', "b2 taken out");
  await clickRow("list", mod);
  await clickRow("c1", mod);
  await until(async () => JSON.stringify(await multiIds()) === '["b1","b3","c1"]', "the child replaces its parent in the selection");
  step("select several in the list");

  // ── Align and distribute, with undo and redo ──────────────────────────────
  await pickSeveral(["b1", "b2", "b3"]);
  const startRects = { b1: await rect("b1", "b1"), b2: await rect("b1", "b2"), b3: await rect("b1", "b3") };
  assert.deepEqual([startRects.b1.x, startRects.b2.x, startRects.b3.x], [20, 140, 400]);
  const beforeAlign = board("Arrange").html;
  await saved("Arrange", () => js('document.querySelector(".design-arrange-tools [aria-label=\\"Align top\\"]").click()'), "align top saved");
  assert.deepEqual([(await rect("b1", "b1")).y, (await rect("b1", "b2")).y, (await rect("b1", "b3")).y], [30, 30, 30], "all three share the top edge");
  assert.deepEqual([(await rect("b1", "b1")).x, (await rect("b1", "b2")).x, (await rect("b1", "b3")).x], [20, 140, 400], "aligning top moves nothing sideways");
  assert.equal(repo.history(sessionId, documentId)[0].summary, "Aligned 3 layers top");
  await until(async () => JSON.stringify(await multiIds()) === '["b1","b2","b3"]', "the selection survives the edit");
  const aligned = board("Arrange").html;
  await saved("Arrange", undo, "undo align");
  assert.equal(board("Arrange").html, beforeAlign, "undo restores the board exactly");
  assert.equal((await rect("b1", "b3")).y, 200);
  await until(async () => JSON.stringify(await multiIds()) === '["b1","b2","b3"]', "the selection survives undo");
  await saved("Arrange", redo, "redo align");
  assert.equal(board("Arrange").html, aligned, "redo brings the edit back exactly");
  await saved("Arrange", () => js('document.querySelector(".design-arrange-tools [aria-label=\\"Distribute horizontal spacing\\"]").click()'), "distribute saved");
  const spread = [await rect("b1", "b1"), await rect("b1", "b2"), await rect("b1", "b3")];
  assert.deepEqual([spread[0].x, spread[2].x], [20, 400], "the outer layers stay");
  assert.equal(spread[1].x - (spread[0].x + spread[0].width), spread[2].x - (spread[1].x + spread[1].width), "equal gaps");
  await shot("multi-edit-aligned");
  // The arrange panel in Properties runs the same actions.
  await saved("Arrange", () => js('document.querySelector(".design-arrange-panel [aria-label=\\"Align left\\"]").click()'), "align left from the panel");
  assert.deepEqual([(await rect("b1", "b1")).x, (await rect("b1", "b2")).x, (await rect("b1", "b3")).x], [20, 20, 20]);
  await saved("Arrange", undo, "undo align left");
  step("align, distribute, undo, redo");

  // ── Arrow keys move several layers as one change ──────────────────────────
  await saved("Arrange", () => viewportKey({ key: "ArrowDown", code: "ArrowDown", shiftKey: true }), "nudge saved");
  assert.deepEqual([(await rect("b1", "b1")).y, (await rect("b1", "b2")).y, (await rect("b1", "b3")).y], [40, 40, 40], "all three moved 10 down");
  await saved("Arrange", undo, "undo nudge");
  assert.equal((await rect("b1", "b1")).y, 30);

  // ── Group and ungroup ─────────────────────────────────────────────────────
  const beforeGroup = { html: board("Arrange").html, rects: [await rect("b1", "b1"), await rect("b1", "b2"), await rect("b1", "b3")] };
  await saved("Arrange", () => viewportKey({ key: "g", code: "KeyG", ...mod }), "group saved");
  const groupId = ids("Arrange").find((id) => !flat(readDesignLayers(beforeGroup.html)).some((n) => n.id === id));
  assert(groupId, "a new group layer");
  assert.equal(findDesignLayer(layers("Arrange"), groupId).name, "Group");
  assert.deepEqual(kids("Arrange", groupId), ["b1", "b2", "b3"]);
  assert.equal(parentOf("Arrange", groupId), "stage");
  assertUnique("Arrange");
  assert.deepEqual([await rect("b1", "b1"), await rect("b1", "b2"), await rect("b1", "b3")], beforeGroup.rects, "grouping moves nothing");
  // The group becomes the selection, outlined around what it holds.
  await until(() => js(`document.querySelector(${JSON.stringify(row(groupId))})?.getAttribute("aria-selected")==="true"`), "group selected in the list");
  await until(() => js('!!document.querySelector(".design-selection:not(.is-multi)") && !document.querySelector(".design-selection.is-multi")'), "one outline for the group");
  const groupBox = await js('(()=>{const s=document.querySelector(".design-selection:not(.is-multi)").style;return [parseFloat(s.left),parseFloat(s.top),parseFloat(s.width),parseFloat(s.height)].map(Math.round)})()');
  assert.deepEqual(groupBox, [20, 30, 440, 40], "the group's outline is the bounds of its layers");
  assert.equal(await js('document.querySelectorAll(".design-resize-handle.is-element").length'), 0, "a group has no box to resize");
  await until(() => js('!!document.querySelector(".design-float-bar [aria-label=\\"Ungroup\\"]")'), "Ungroup offered on the group");
  await shot("multi-edit-group");
  await saved("Arrange", () => viewportKey({ key: "g", code: "KeyG", shiftKey: true, ...mod }), "ungroup saved");
  assert.equal(board("Arrange").html, beforeGroup.html, "ungrouping a fresh group gives back the same board");
  await until(async () => JSON.stringify(await multiIds()) === '["b1","b2","b3"]', "the ungrouped layers are selected");
  assert.deepEqual(await selectedRows(), ["b1", "b2", "b3"], "the list also selects the ungrouped layers");
  await saved("Arrange", undo, "undo ungroup");
  assert.deepEqual(kids("Arrange", groupId), ["b1", "b2", "b3"], "undo brings the group back");
  await saved("Arrange", undo, "undo group");
  assert.equal(board("Arrange").html, beforeGroup.html);
  // Layers of different parents are not grouped; nothing is saved.
  await pickSeveral(["b1", "c1"]);
  const rev = revision("Arrange");
  await viewportKey({ key: "g", code: "KeyG", ...mod });
  await until(async () => (await failure()).includes("same parent"), "grouping across parents is refused");
  assert.equal(revision("Arrange"), rev);
  await clearFailure();
  step("group, ungroup");

  // ── Locked layers ─────────────────────────────────────────────────────────
  await pickSeveral(["b1", "vault"]);
  for (const [label, action, message] of [
    ["delete", () => viewportKey({ key: "Delete", code: "Delete" }), "Unlock"],
    ["duplicate", () => viewportKey({ key: "d", code: "KeyD", ...mod }), "Unlock"],
    ["align", () => js('document.querySelector(".design-arrange-tools [aria-label=\\"Align left\\"]").click()'), "Unlock"],
    ["group", () => viewportKey({ key: "g", code: "KeyG", ...mod }), "Unlock"],
  ]) {
    await action();
    await until(async () => (await failure()).includes(message), label + " with a locked layer is refused");
    assert.equal(revision("Arrange"), rev, label + " saved nothing");
    await clearFailure();
  }
  assert.equal(await js(`document.querySelector(${JSON.stringify(row("vault"))}).draggable`), false, "a locked layer is not dragged in the list");
  assert.equal(await js(`document.querySelector(${JSON.stringify(row("vault-text"))}).draggable`), false, "nor a layer inside it");
  assert.equal(await js(`document.querySelector(${JSON.stringify(row("b1"))}).draggable`), true);
  step("locked layers");

  // ── Layer list drag: reorder, into another parent, several at once ───────
  const drag = async (from, to, where, drop = true) => {
    const result = await js(`(()=>{
      const row=id=>document.querySelector(${JSON.stringify(".design-inspector-layers ")}+(id===null?'[data-board-row="${arrangeId}"]':'[data-layer-id="'+id+'"]'));
      const source=row(${JSON.stringify(from)}),target=row(${JSON.stringify(to)});
      target.scrollIntoView({block:"nearest"});
      const dt=new DataTransfer();
      const fire=(el,type,y)=>{const r=el.getBoundingClientRect();return el.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:dt,clientX:r.x+r.width/2,clientY:y??r.y+r.height/2}))};
      fire(source,"dragstart");
      window.__layerDrag={dt,source,target,fire};
      return true})()`);
    assert(result);
    await wait(60);
    const accepted = await js(`(()=>{const {target,fire}=window.__layerDrag;const r=target.getBoundingClientRect();const y=r.y+r.height*${where === "before" ? 0.1 : where === "after" ? 0.9 : 0.5};window.__layerDrag.y=y;return !fire(target,"dragover",y)})()`);
    await wait(60);
    const mark = await js(`(()=>{const c=window.__layerDrag.target.className;return (c.match(/is-drop-(before|after|inside)/)||[])[1]??null})()`);
    if (!drop) {
      await js('(()=>{const {source,fire}=window.__layerDrag;fire(source,"dragend")})()');
      return { accepted, mark };
    }
    await js('(()=>{const {source,target,fire,y}=window.__layerDrag;fire(target,"drop",y);fire(source,"dragend")})()');
    return { accepted, mark };
  };
  await clickRow("b3");
  let dropped;
  await saved("Arrange", async () => { dropped = await drag("b3", "list", "inside"); }, "b3 moved into List");
  assert.deepEqual(dropped, { accepted: true, mark: "inside" }, "the row shows where the layer lands");
  assert.deepEqual(kids("Arrange", "list"), ["c1", "c2", "c3", "b3"], "moved into another parent, at the end");
  assert.equal(repo.history(sessionId, documentId)[0].summary, "Moved div into List");
  assertUnique("Arrange");
  await saved("Arrange", async () => { dropped = await drag("c1", "c3", "after"); }, "c1 after c3");
  assert.equal(dropped.mark, "after");
  assert.deepEqual(kids("Arrange", "list"), ["c2", "c3", "c1", "b3"], "reordered inside its parent");
  await saved("Arrange", async () => { dropped = await drag("b3", "b1", "before"); }, "b3 back out, before b1");
  assert.equal(dropped.mark, "before");
  assert.deepEqual(kids("Arrange", "stage").slice(0, 3), ["b3", "b1", "b2"], "back out to the old parent, where it was dropped");
  // Dragging one of several selected layers moves them all, in order.
  await pickSeveral(["b1", "b2"]);
  await saved("Arrange", async () => { dropped = await drag("b2", "list", "inside"); }, "two layers into List");
  assert.deepEqual(kids("Arrange", "list"), ["c2", "c3", "c1", "b1", "b2"]);
  await until(async () => JSON.stringify(await multiIds()) === '["b1","b2"]', "both stay selected after the move");
  await saved("Arrange", undo, "undo the move of two");
  assert.deepEqual(kids("Arrange", "list"), ["c2", "c3", "c1"], "one undo step for both");
  // Refused drops show no mark and save nothing: onto itself, into a layer of its own, into a locked layer, into text.
  const revDrag = revision("Arrange");
  for (const [from, to, where, why] of [
    ["list", "c2", "inside", "into its own child"],
    ["b3", "vault", "inside", "into a locked layer"],
    ["b3", "vault-text", "before", "beside a layer inside a locked one"],
    ["b3", "b3", "inside", "onto itself"],
  ]) {
    assert.deepEqual(await drag(from, to, where, false), { accepted: false, mark: null }, "no drop " + why);
  }
  assert.equal((await drag("b3", "c2", "inside", false)).mark, "after", "a text layer takes layers beside it, not inside");
  assert.equal(revision("Arrange"), revDrag);
  // Out to the page itself: drop on the board's row.
  await saved("Arrange", async () => { dropped = await drag("b3", null, "inside"); }, "b3 out to the page");
  assert.deepEqual(layers("Arrange").map((n) => n.id), ["stage", "b3"], "a top-level layer of the board");
  await saved("Arrange", undo, "undo out to the page");
  assert.equal(parentOf("Arrange", "b3"), "stage");
  // The same with the real pointer: press a row, move, and the browser starts the drag itself.
  {
    const dbg = w.webContents.debugger;
    if (!dbg.isAttached()) dbg.attach("1.3");
    await js(`document.querySelector(${JSON.stringify(row("c3"))}).scrollIntoView({block:"center"})`);
    await wait(120);
    const at = (id, fy) => js(`(()=>{const r=document.querySelector(${JSON.stringify(row(id))}).getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height*${fy})}})()`);
    const src = await at("c1", 0.5);
    const dst = await at("c2", 0.15);
    await dbg.sendCommand("Input.setInterceptDrags", { enabled: true });
    try {
      const started = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error("the pointer did not start a drag on a layer row")), 4000);
        const on = (_e, method, params) => {
          if (method !== "Input.dragIntercepted") return;
          clearTimeout(timer);
          dbg.removeListener("message", on);
          resolve(params.data);
        };
        dbg.on("message", on);
      });
      const pointer = (type, p, down = true) => dbg.sendCommand("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, button: down ? "left" : "none", buttons: down ? 1 : 0, clickCount: type === "mouseMoved" ? 0 : 1 });
      await pointer("mouseMoved", src, false);
      await pointer("mousePressed", src);
      void pointer("mouseMoved", { x: src.x + 4, y: src.y - 8 }).catch(() => {});
      void pointer("mouseMoved", { x: dst.x, y: dst.y }).catch(() => {});
      const data = await started;
      const before = revision("Arrange");
      for (const type of ["dragEnter", "dragOver"]) await dbg.sendCommand("Input.dispatchDragEvent", { type, x: dst.x, y: dst.y, data });
      await until(() => js(`document.querySelector(${JSON.stringify(row("c2"))}).classList.contains("is-drop-before")`), "the pointer drag marks where it lands");
      await shot("multi-edit-layer-drag");
      await dbg.sendCommand("Input.dispatchDragEvent", { type: "drop", x: dst.x, y: dst.y, data });
      await pointer("mouseReleased", dst).catch(() => {});
      await until(() => revision("Arrange") > before, "pointer drag saved");
      await settled();
    } finally {
      await dbg.sendCommand("Input.setInterceptDrags", { enabled: false }).catch(() => {});
    }
    assert.deepEqual(kids("Arrange", "list"), ["c1", "c2", "c3"], "a pointer drag in the list reorders the layer");
    assert.equal(await js('document.querySelectorAll(".design-layer-row.is-dragged, .design-layer-row[class*=is-drop-]").length'), 0, "no drag marks left behind");
    await saved("Arrange", undo, "undo pointer drag");
    assert.deepEqual(kids("Arrange", "list"), ["c2", "c3", "c1"]);
  }
  step("layer list drag");

  // ── Copy and paste on the same board ──────────────────────────────────────
  const copy = (type = "copy") =>
    js(`(()=>{const v=document.querySelector(".design-viewport");v.focus();const dt=new DataTransfer();const e=new ClipboardEvent(${JSON.stringify(type)},{clipboardData:dt,bubbles:true,cancelable:true});v.dispatchEvent(e);window.__clip={layers:dt.getData("application/x-aegis-design-layers"),text:dt.getData("text/plain"),handled:e.defaultPrevented};return window.__clip})()`);
  const paste = (data = "window.__clip") =>
    js(`(()=>{const c=${data};const v=document.querySelector(".design-viewport");v.focus();const dt=new DataTransfer();if(c.layers)dt.setData("application/x-aegis-design-layers",c.layers);dt.setData("text/plain",c.text);const e=new ClipboardEvent("paste",{clipboardData:dt,bubbles:true,cancelable:true});v.dispatchEvent(e);return e.defaultPrevented})()`);
  await pickSeveral(["c2", "c3"]);
  const clip = await copy();
  assert.equal(clip.handled, true, "the canvas handles copy for selected layers");
  assert.equal(clip.text, "Two\nThree", "the layers' text goes on the clipboard as plain text");
  const payload = JSON.parse(clip.layers);
  assert.equal(payload.count, 2);
  assert(!payload.markup.includes("data-aegis-node-id"), "copied markup carries no layer ids");
  assert(payload.markup.includes('data-aegis-goto="Paste target"'), "a board link is copied with its layer");
  const beforePaste = ids("Arrange");
  await saved("Arrange", async () => assert.equal(await paste(), true), "pasted on the same board");
  const pastedSame = ids("Arrange").filter((id) => !beforePaste.includes(id));
  assert.equal(pastedSame.length, 2, "two new layers");
  assertUnique("Arrange");
  assert.deepEqual(kids("Arrange", "list"), ["c2", "c3", ...pastedSame, "c1"], "pasted after the last selected layer");
  assert.equal((board("Arrange").html.match(/data-aegis-goto="Paste target"/g) ?? []).length, 2, "the copy keeps its board link");
  assert.equal(await inFrame("b1", `getComputedStyle(document.querySelector('[data-aegis-node-id="${pastedSame[0]}"]')).backgroundColor`), "rgb(47, 133, 90)", "on its own board the copy uses the board's stylesheet");
  assert(!findDesignLayer(layers("Arrange"), pastedSame[0]).styles.cssText, "and gets no inline styles");
  await until(async () => JSON.stringify(await multiIds()) === JSON.stringify([...pastedSame].sort()), "the pasted layers are selected");
  step("copy, paste on the same board");

  // ── Paste on another board: the look travels, the ids are new ─────────────
  await wait(400); // the frame answers with the styles of the copied layers
  const arrangeBefore = board("Arrange").html;
  const targetBefore = ids("Paste target");
  await js(`document.querySelector('[data-board-row="${targetId}"] .design-layer-name').click()`);
  await until(() => js(`document.querySelector('[data-board-id="${targetId}"]')?.classList.contains("is-selected")`), "target board selected");
  await saved("Paste target", async () => assert.equal(await paste(), true), "pasted on another board");
  const pastedAcross = ids("Paste target").filter((id) => !targetBefore.includes(id));
  assert.equal(pastedAcross.length, 2);
  assertUnique("Paste target");
  assert.equal(board("Arrange").html, arrangeBefore, "the source board is untouched");
  assert.deepEqual(layers("Paste target").map((n) => n.id), ["t-main", ...pastedAcross], "at the end of the board that was selected");
  assert.equal(repo.history(sessionId, documentId)[0].summary, "Pasted 2 layers into Paste target");
  const look = await inFrame("t-title", `(()=>{const c=getComputedStyle(document.querySelector('[data-aegis-node-id="${pastedAcross[0]}"]'));return {background:c.backgroundColor,color:c.color,padding:c.paddingTop,radius:c.borderTopLeftRadius,font:c.fontFamily,size:c.fontSize}})()`);
  assert.deepEqual(look, { background: "rgb(47, 133, 90)", color: "rgb(255, 255, 255)", padding: "12px", radius: "8px", font: "system-ui", size: "14px" }, "the copy looks as it did on its own board: " + JSON.stringify(look));
  assert.equal(await inFrame("t-title", 'getComputedStyle(document.querySelector("[data-aegis-node-id=t-title]")).fontFamily'), "Georgia", "the board it landed on keeps its own look");
  assert.equal((board("Paste target").html.match(/data-aegis-goto="Paste target"/g) ?? []).length, 1);
  await until(async () => JSON.stringify(await multiIds()) === JSON.stringify([...pastedAcross].sort()), "pasted layers selected on the other board");
  await shot("multi-edit-pasted");
  // Pasting again makes another independent copy; undo takes back one paste at a time.
  await saved("Paste target", () => paste(), "second paste");
  assert.equal(ids("Paste target").length, targetBefore.length + 4);
  assertUnique("Paste target");
  await saved("Paste target", undo, "undo second paste");
  assert.deepEqual(ids("Paste target").filter((id) => !targetBefore.includes(id)), pastedAcross);
  // A clipboard that kept only the plain text of this window's copy still pastes the layers.
  await saved("Paste target", () => paste("({text:window.__clip.text})"), "paste from the text-only clipboard");
  assert.equal(ids("Paste target").length, targetBefore.length + 4);
  await saved("Paste target", undo, "undo text-only paste");
  assert.equal(await paste('({text:"something else"})'), false, "other text is not ours to paste");
  // Nothing is pasted into a locked layer.
  await js(`document.querySelector('[data-board-row="${arrangeId}"] .design-layer-name').click()`);
  await clickRow("vault-text");
  const revLocked = revision("Arrange");
  await paste();
  await until(async () => (await failure()).includes("Unlock"), "paste into a locked layer is refused");
  assert.equal(revision("Arrange"), revLocked);
  await clearFailure();
  // Cut removes the layers and leaves them on the clipboard.
  await pickSeveral(pastedSame);
  let cut;
  await saved("Arrange", async () => { cut = await copy("cut"); }, "cut saved");
  assert.equal(cut.handled, true);
  assert.deepEqual(kids("Arrange", "list"), ["c2", "c3", "c1"], "cut layers are gone");
  assert.equal(JSON.parse(cut.layers).count, 2);
  await saved("Arrange", undo, "undo cut");
  assert.deepEqual(kids("Arrange", "list"), ["c2", "c3", ...pastedSame, "c1"]);
  await saved("Arrange", redo, "redo cut");
  step("paste across boards, cut");

  // ── On the canvas: Shift-click, marquee, ⌘A, measuring ───────────────────
  await js(`document.querySelector('[data-board-row="${arrangeId}"] .design-layer-name').click()`);
  await viewportKey({ key: "@", code: "Digit2", shiftKey: true });
  await wait(300);
  const center = async (id) => {
    const r = await rect("b1", id);
    return screen(arrangeId, { x: r.x + r.width / 2, y: r.y + r.height / 2 });
  };
  await clickRow("b1");
  await until(() => js('!!document.querySelector(".design-selection:not(.is-multi)")'), "b1 selected");
  await press(await center("b2"), ["shift"]);
  await until(async () => JSON.stringify(await multiIds()) === '["b1","b2"]', "Shift-click adds a layer");
  await press(await center("b3"), ["shift"]);
  await until(async () => JSON.stringify(await multiIds()) === '["b1","b2","b3"]', "and another");
  await press(await center("b2"), ["shift"]);
  await until(async () => JSON.stringify(await multiIds()) === '["b1","b3"]', "Shift-click on a selected layer takes it out");
  // A plain click goes back to one layer.
  await press(await center("b2"));
  await until(() => js(`document.querySelector(${JSON.stringify(row("b2"))})?.getAttribute("aria-selected")==="true" && !document.querySelector(".design-selection.is-multi")`), "a click selects just that layer");
  // ⌘A: every layer beside the selected one.
  await viewportKey({ key: "a", code: "KeyA", ...mod });
  await until(async () => JSON.stringify(await multiIds()) === JSON.stringify([...kids("Arrange", "stage")].sort()), "⌘A selects the sibling layers");
  // Escape steps out to the board.
  await viewportKey({ key: "Escape", code: "Escape" });
  await until(() => js(`!document.querySelector(".design-selection.is-multi") && document.querySelector('[data-board-id="${arrangeId}"]').classList.contains("is-selected")`), "Escape leaves the layers for the board");
  // Marquee: with a layer selected in the board, a drag selects the layers inside its box.
  await clickRow("c1");
  await until(() => js('!!document.querySelector(".design-selection:not(.is-multi)")'), "c1 selected");
  const boxes = { b1: await rect("b1", "b1"), b2: await rect("b1", "b2") };
  const from = await screen(arrangeId, { x: boxes.b1.x - 12, y: boxes.b1.y - 12 });
  const to = await screen(arrangeId, { x: boxes.b2.x + boxes.b2.width + 12, y: Math.max(boxes.b1.y + boxes.b1.height, boxes.b2.y + boxes.b2.height) + 12 });
  let marquee = false;
  for (let attempt = 0; attempt < 3 && !marquee; attempt++) {
    if (attempt > 0) {
      // A try whose press was dropped can leave another selection: start again from a layer of this board.
      await clickRow("c1");
      await until(() => js(`document.querySelector(${JSON.stringify(row("c1"))})?.getAttribute("aria-selected")==="true" && !document.querySelector(".design-selection.is-multi")`), "c1 selected again");
    }
    w.focus();
    mouse("mouseMove", from);
    mouse("mouseDown", from, { button: "left", clickCount: 1 });
    for (let i = 1; i <= 6; i++) {
      mouse("mouseMove", { x: Math.round(from.x + ((to.x - from.x) * i) / 6), y: Math.round(from.y + ((to.y - from.y) * i) / 6) }, { button: "left" });
      await wait(20);
    }
    if (attempt === 0) {
      assert.equal(await js('!!document.querySelector(".design-band")'), true, "the marquee is drawn while dragging");
      await shot("multi-edit-marquee");
    }
    mouse("mouseUp", to, { button: "left", clickCount: 1 });
    await wait(300);
    marquee = JSON.stringify(await multiIds()) === '["b1","b2"]';
  }
  assert(marquee, "the marquee selects the layers inside it: " + JSON.stringify(await multiIds()));
  // Measuring: Alt over another layer shows the distances from the selection.
  await clickRow("b1");
  await until(() => js('!!document.querySelector(".design-selection:not(.is-multi)")'), "b1 selected for measuring");
  const b1 = await rect("b1", "b1");
  const b3 = await rect("b1", "b3");
  const over = await center("b3");
  w.focus();
  mouse("mouseMove", { x: over.x - 2, y: over.y - 2 }, { modifiers: ["alt"] });
  mouse("mouseMove", over, { modifiers: ["alt"] });
  await until(() => js('document.querySelectorAll(".design-measure").length > 0'), "distances shown");
  const shown = await js('[...document.querySelectorAll(".design-measure")].map(e=>[e.className.includes("is-x")?"x":"y",+e.dataset.distance,e.textContent])');
  const expected = [];
  if (b3.x - (b1.x + b1.width) > 0) expected.push(["x", b3.x - (b1.x + b1.width), String(b3.x - (b1.x + b1.width))]);
  if (b3.y - (b1.y + b1.height) > 0) expected.push(["y", b3.y - (b1.y + b1.height), String(b3.y - (b1.y + b1.height))]);
  assert(expected.length > 0, "the boxes sit apart");
  assert.deepEqual(shown, expected, "gaps between the selection and the layer under the pointer");
  assert.equal(await js('!!document.querySelector(".design-measure-target")'), true, "the measured layer is outlined");
  await shot("multi-edit-measure");
  // Without Alt the measurement goes away; measuring changes nothing.
  mouse("mouseMove", { x: over.x + 3, y: over.y + 3 });
  await until(() => js('document.querySelectorAll(".design-measure").length === 0'), "distances hidden without Alt");
  step("Shift-click, marquee, measure");

  // ── A board with logic: edits keep it running, and it still plays ─────────
  await js(`document.querySelector('[data-board-row="${counterId}"] .design-layer-name').click()`);
  await pickSeveral(["l-inc", "l-note"]);
  await saved("Counter", () => viewportKey({ key: "g", code: "KeyG", ...mod }), "group on a board with logic");
  assert.equal(designLogicOf(board("Counter").html), LOGIC_JS, "the board's logic is untouched");
  const counterGroup = parentOf("Counter", "l-inc");
  assert.equal(findDesignLayer(layers("Counter"), counterGroup).name, "Group");
  assert(board("Counter").html.includes('data-aegis-on-click="inc()"') && board("Counter").html.includes('data-aegis-goto="Paste target"'), "interactions are still on their layers");
  await until(async () => (await inFrame("l-title", 'document.querySelector("[data-aegis-node-id=l-title]").textContent')) === "0 clicks", "the board still renders through its logic");
  assert.equal(await js(`!!document.querySelector('[data-board-id="${counterId}"] .design-board-issue')`), false, "no logic error on the board");
  // Copied to another board, layers stop depending on this board's logic: they arrive as what they showed.
  await pickSeveral(["l-title", "l-inc"]);
  const logicClip = await copy();
  assert(JSON.parse(logicClip.layers).markup.includes("{{ count }} clicks"), "for its own board the copy keeps its expression");
  await wait(400);
  const targetIds = ids("Paste target");
  await js(`document.querySelector('[data-board-row="${targetId}"] .design-layer-name').click()`);
  await until(() => js(`document.querySelector('[data-board-id="${targetId}"]')?.classList.contains("is-selected")`), "target board selected again");
  await saved("Paste target", () => paste(), "logic layers pasted on another board");
  const fromLogic = ids("Paste target").filter((id) => !targetIds.includes(id));
  assert.deepEqual(fromLogic.map((id) => findDesignLayer(layers("Paste target"), id).text), ["0 clicks", "Add"], "the text it showed, not the expression");
  assert(!board("Paste target").html.includes("data-aegis-on-click") && !board("Paste target").html.includes("{{"), "no handler or expression arrives on the other board");
  assert.equal(designLogicOf(board("Paste target").html), null);
  await until(async () => (await inFrame("t-title", `document.querySelector('[data-aegis-node-id="${fromLogic[0]}"]')?.textContent`)) === "0 clicks", "the pasted text renders");
  assert.equal(await js(`!!document.querySelector('[data-board-id="${targetId}"] .design-board-issue')`), false, "the board it landed on has no logic error");
  await saved("Paste target", undo, "undo paste from the logic board");
  await js(`document.querySelector('[data-board-row="${counterId}"] .design-layer-name').click()`);
  await pickSeveral(["l-title", "l-go"]);
  await saved("Counter", () => viewportKey({ key: "d", code: "KeyD", ...mod }), "duplicate two layers on a board with logic");
  assertUnique("Counter");
  assert.equal((board("Counter").html.match(/data-aegis-goto="Paste target"/g) ?? []).length, 2, "the duplicate keeps its board link");
  await saved("Counter", undo, "undo duplicate");
  // A layer's own words beside another layer (`<p>Words<span>hint</span></p>`) are edited in place, the layer beside them untouched.
  await js(`document.querySelector('[data-board-row="${counterId}"] .design-layer-name').click()`);
  await until(() => js(`document.querySelector('[data-board-id="${counterId}"]')?.classList.contains("is-selected") && !document.querySelector(".design-selection.is-multi")`), "Counter selected for text");
  await viewportKey({ key: "@", code: "Digit2", shiftKey: true });
  await wait(300);
  const words = await inFrame("l-title", `(()=>{const p=document.querySelector('[data-aegis-node-id="l-label"]');const g=document.createRange();g.selectNodeContents(p.firstChild);const r=g.getBoundingClientRect(),h=p.querySelector("span").getBoundingClientRect();return {own:{x:r.x+r.width/2,y:r.y+r.height/2},left:r.x,width:r.width,hint:{x:h.x+h.width/2,y:h.y+h.height/2}}})()`);
  const doubleClick = async (p) => {
    w.focus();
    mouse("mouseMove", p);
    mouse("mouseDown", p, { button: "left", clickCount: 1 });
    mouse("mouseUp", p, { button: "left", clickCount: 1 });
    await wait(60);
    mouse("mouseDown", p, { button: "left", clickCount: 2 });
    mouse("mouseUp", p, { button: "left", clickCount: 2 });
    await wait(300);
  };
  const editorText = () => js('document.querySelector(".design-inline-text")?.textContent ?? null');
  const closeEditor = async (init) => {
    await js(`document.querySelector(".design-inline-text").dispatchEvent(new KeyboardEvent("keydown",${JSON.stringify({ bubbles: true, cancelable: true, ...init })}))`);
    await until(() => js('!document.querySelector(".design-inline-text")'), "text editor closed");
  };
  await doubleClick(await screen(counterId, words.own));
  await until(async () => (await editorText()) === "Counter demo", "double-click edits the layer's own words");
  const zoomNow = await js('+document.querySelector(".design-viewport").dataset.viewZoom');
  const editorBox = await js('(()=>{const r=document.querySelector(".design-inline-text").getBoundingClientRect();return {x:r.x,width:r.width}})()');
  assert(Math.abs(editorBox.x - (await screen(counterId, { x: words.left, y: 0 })).x) <= 2 && Math.abs(editorBox.width - words.width * zoomNow) <= 3, "the editor sits on the words, not on the whole layer");
  const labelBefore = board("Counter").html;
  await js('(()=>{const e=document.querySelector(".design-inline-text");getSelection().selectAllChildren(e);getSelection().collapseToEnd();document.execCommand("insertText",false," v2")})()');
  await saved("Counter", () => closeEditor({ key: "Enter", code: "Enter", ...mod }), "own words saved");
  assert(board("Counter").html.includes('<p data-aegis-node-id="l-label">Counter demo v2<span data-aegis-node-id="l-hint"'), "only the words changed; the layer beside them keeps its place and id");
  assert.equal(designLogicOf(board("Counter").html), LOGIC_JS);
  await until(async () => (await inFrame("l-title", 'document.querySelector("[data-aegis-node-id=l-label]").textContent')) === "Counter demo v2tap Add", "the board shows the new words");
  await saved("Counter", undo, "undo own words");
  assert.equal(board("Counter").html, labelBefore, "undo restores the words exactly");
  // The layer beside them is a text layer of its own, edited as before; a layer with no words of its own is not a text box.
  await viewportKey({ key: "Escape", code: "Escape" });
  await doubleClick(await screen(counterId, words.hint));
  await until(async () => (await editorText()) === "tap Add", "the hint edits as a text layer");
  await closeEditor({ key: "Escape", code: "Escape" });
  await clickRow("l-main");
  await until(() => js(`document.querySelector(${JSON.stringify(row("l-main"))})?.getAttribute("aria-selected")==="true"`), "container selected");
  await viewportKey({ key: "Enter", code: "Enter" });
  await wait(250);
  assert.equal(await editorText(), null, "Enter on a container goes into it; it does not become a text box");
  step("own words of a layer");
  // Play: the button counts, the link goes to its board.
  await js(`document.querySelector('[data-board-row="${counterId}"] .design-layer-name').click()`);
  await until(() => js(`document.querySelector('[data-board-id="${counterId}"]')?.classList.contains("is-selected") && !document.querySelector(".design-selection.is-multi")`), "Counter selected");
  await viewportKey({ key: "Enter", code: "Enter" });
  await until(() => js('!!document.querySelector(".design-board-preview-overlay")'), "Play opens");
  const playFrame = async () => {
    for (const f of frames()) if (await f.executeJavaScript('window.__aegisRuntime?.mode === "play" && !!document.querySelector("[data-aegis-node-id=l-inc]")').catch(() => false)) return f;
    return null;
  };
  let play;
  await until(async () => !!(play = await playFrame()), "Play frame");
  await play.executeJavaScript('document.querySelector("[data-aegis-node-id=l-inc]").click()');
  await until(async () => (await play.executeJavaScript('document.querySelector("[data-aegis-node-id=l-title]").textContent')) === "1 clicks", "the grouped button still runs the board's logic");
  await play.executeJavaScript('document.querySelector("[data-aegis-node-id=l-go]").click()');
  await until(() => js('document.querySelector(".design-board-preview-overlay strong")?.textContent === "Paste target"'), "the board link still goes to its board");
  await viewportKey({ key: "Escape", code: "Escape" });
  await until(() => js('!document.querySelector(".design-board-preview-overlay")'), "Play closed");
  step("board with logic and Play");

  // ── Close the design and open it again: everything was saved ──────────────
  const snapshot = Object.fromEntries(["Arrange", "Paste target", "Counter"].map((name) => [name, board(name).html]));
  const tab = "design:" + documentId;
  await js(`qa.store.getState().setActiveRightUtilityTab("design")`);
  await until(() => js('!document.querySelector("[data-design-document]") && !!document.querySelector(".design-library")'), "design closed");
  // A library render can precede Chromium detaching the old srcdoc frames.
  // Don't query a frame that is still navigating or belongs to another board.
  await until(() => !frames().length, "old board frames detached");
  await js(`qa.store.getState().setActiveRightUtilityTab(${JSON.stringify(tab)})`);
  await until(() => js(`!!document.querySelector('[data-design-document="${documentId}"]')`), "design open again");
  // A frame can disappear *during* executeJavaScript without settling its
  // promise. Bound each read and resolve the current iframe again on the next poll.
  const reopened = async (boardId, nodeId) => {
    const name = await js(`document.querySelector('[data-board-id="${boardId}"] iframe')?.name`);
    if (!name || w.webContents.isLoading()) return null;
    const frame = frames().find(f => !f.detached && f.name === name);
    if (!frame) return null;
    const result = await Promise.race([
      frame.executeJavaScript(`(() => {
        const node = document.querySelector('[data-aegis-node-id="${nodeId}"]');
        if (!node || document.readyState !== "complete" || window.__aegisRuntime?.mode === "play") return null;
        return { title: !!document.querySelector('[data-aegis-node-id="t-title"]'), color: getComputedStyle(node).backgroundColor };
      })()`).catch(error => {
        if (frame.isDestroyed() || frame.detached) return null;
        throw error;
      }),
      wait(500).then(() => null),
    ]);
    return frame.isDestroyed() || frame.detached ? null : result;
  };
  let pasted;
  const deadline = Date.now() + 8000;
  do {
    const [target, counter] = await Promise.all([
      reopened(targetId, pastedAcross[0]), reopened(counterId, counterGroup),
    ]);
    if (target && counter) {
      pasted = target;
      break;
    }
    await wait(50);
  } while (Date.now() < deadline);
  assert(pasted, "reopened boards show the edits");
  for (const name of Object.keys(snapshot)) assert.equal(board(name).html, snapshot[name], name + " reads back as saved");
  assert(pasted.title, "reopened paste target");
  assert.equal(pasted.color, "rgb(47, 133, 90)", "the pasted layer still looks right after reopening");
  // Undo history belongs to the open window, so it is still there for this design.
  await js(`document.querySelector('[data-board-row="${counterId}"] .design-layer-name')?.click()`);
  await until(() => js(`!!document.querySelector('[data-board-id="${counterId}"].is-selected')`), "reopened Counter selected");
  await saved("Counter", undo, "undo after reopening");
  assert.equal(parentOf("Counter", "l-inc"), "l-main", "the group on the logic board is undone");
  await saved("Counter", redo, "redo after reopening");
  assert.equal(parentOf("Counter", "l-inc"), counterGroup);
  step("reopen");
  w.webContents.off("console-message", onConsole);
  console.log("Design multi-edit: list and canvas multi-select, align, distribute, nudge, group, ungroup, locks, layer list drag, copy, cut, paste across boards, measuring, logic board Play, own words of a layer, undo, redo and reopen passed");
};
