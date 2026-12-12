const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
// What the selection does when a gesture ends, and which handles a layer gets:
// from release to the saved measurement the box keeps the gesture's geometry
// (resize, reorder, free move), with saves slowed down so every step in
// between is on screen; a failed save and a changed selection leave nothing
// behind. Edge handles show per axis, text that draws its own box is sized as
// a box, and plain text still wraps to the width a corner gives it.
exports.run = async ({ w, js, repo, sessionId, documentId, screenshotDir }) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn, label, tries = 200) => {
    for (let i = 0; i < tries; i++) {
      if (await Promise.resolve().then(fn).catch(() => false)) return;
      await wait(40);
    }
    throw Error("Design gesture end timeout: " + label + " | " + (await js('document.querySelector(".design-error")?.textContent ?? ""').catch(() => "")));
  };
  const started = Date.now();
  const step = (label) => console.log("  gesture-end:", label, `${Date.now() - started}ms`);
  const shot = async (name) => {
    if (!screenshotDir) return;
    fs.mkdirSync(screenshotDir, { recursive: true });
    fs.writeFileSync(path.join(screenshotDir, name + ".png"), (await w.webContents.capturePage()).toPNG());
  };
  const BOARD = `<!doctype html><html><head><style>body{margin:0;font:14px system-ui;color:#111}.row{display:flex;align-items:center;gap:8px;padding:20px;width:200px;height:44px}.badge{display:grid;place-items:center;width:36px;height:36px;border-radius:8px;background:#111;color:#fff;font-weight:900}.name{font-size:17px;font-weight:700}.flow{padding:20px}.flow h1{margin:0 0 12px;font-size:28px}</style></head><body>
<main data-aegis-node-id="ge-main"><div class="row" data-aegis-node-id="ge-row"><span class="badge" data-aegis-node-id="ge-badge">AI</span><span class="name" data-aegis-node-id="ge-name">Plain name</span></div>
<div class="flow" data-aegis-node-id="ge-flow"><h1 data-aegis-node-id="ge-title">Title</h1><p data-aegis-node-id="ge-para">A paragraph in plain flow.</p></div></main></body></html>`;
  repo.update(sessionId, { documentId, operationId: "gesture-end-add", operations: [{ type: "add", name: "Gesture end", x: 2000, y: 2600, width: 420, height: 420, html: BOARD }] }, undefined, { kind: "user", name: "QA" });
  const board = () => repo.read(sessionId, documentId).boards.find((b) => b.name === "Gesture end");
  const id = board().id;
  const original = board().html;
  const write = (label, html, author = { kind: "user", name: "QA" }) =>
    repo.update(sessionId, { documentId, operationId: "gesture-end-" + label, operations: [{ type: "content", boardId: id, expectedRevision: board().contentRevision, html }] }, undefined, author);
  const frames = () => w.webContents.mainFrame.framesInSubtree.filter((f) => f.url === "about:srcdoc");
  const frame = async () => {
    for (const fr of frames()) if (await fr.executeJavaScript(`!!document.querySelector('[data-aegis-node-id="ge-badge"]')`).catch(() => false)) return fr;
    return null;
  };
  await until(async () => !!(await frame()), "board frame");
  const inFrame = async (code) => (await frame()).executeJavaScript(code);
  const key = (init) => js(`(()=>{const v=document.querySelector(".design-viewport");v.focus();v.dispatchEvent(new KeyboardEvent("keydown",${JSON.stringify({ bubbles: true, cancelable: true, ...init })}))})()`);
  const mod = process.platform === "darwin" ? { metaKey: true } : { ctrlKey: true };
  if (!(await js('!!document.querySelector(".design-inspector-layers")'))) {
    await key({ key: "¬", code: "KeyL", altKey: true });
    await until(() => js('!!document.querySelector(".design-inspector-layers")'), "layer list");
  }
  const row = (nodeId) => `.design-inspector-layers [data-layer-id="${nodeId}"]`;
  const boardRow = `[...document.querySelectorAll(".design-inspector-layers .design-layer-board")].find(r=>r.textContent.includes("Gesture end"))`;
  await until(() => js(`!!${boardRow}`), "board listed");
  // Layout guides (off by default; an earlier scenario may have left them on) draw a padding handle on an edge
  // with no padding, over that edge's resize handle: this scenario is about resize handles, so turn them off.
  await js('document.querySelector(".design-zoom").click()');
  await until(() => js('!!document.querySelector(".design-zoom-menu [role=menuitemcheckbox]")'), "zoom menu");
  await js('(()=>{const c=document.querySelector(".design-zoom-menu [role=menuitemcheckbox]");if(c.getAttribute("aria-checked")==="true")c.click()})()');
  await js('document.querySelector(".design-zoom-menu")&&document.querySelector(".design-zoom").click()');
  // Selecting a board does not open its tree in the list: open this board's.
  await js(`(()=>{const r=${boardRow};if(r.getAttribute("aria-expanded")==="false")r.querySelector(".design-layer-disclosure").click()})()`);
  await until(() => js(`${boardRow}.getAttribute("aria-expanded")==="true"`), "board tree open");
  await js(`${boardRow}.querySelector(".design-layer-name").click()`);
  await until(() => js(`document.querySelector('[data-board-id="${id}"]')?.classList.contains("is-selected")`), "board selected");
  await key({ key: "@", code: "Digit2", shiftKey: true });
  await wait(300);
  const box = (nodeId) => inFrame(`(()=>{const r=document.querySelector('[data-aegis-node-id="${nodeId}"]').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()`);
  const size = async (nodeId) => {
    const r = await box(nodeId);
    return `${Math.round(r.width)}×${Math.round(r.height)}`;
  };
  const screen = (p) => js(`(()=>{const b=document.querySelector('[data-board-id="${id}"] iframe').getBoundingClientRect();const z=+document.querySelector(".design-viewport").dataset.viewZoom;return {x:Math.round(b.x+${p.x}*z),y:Math.round(b.y+${p.y}*z),z}})()`);
  /** Zooms the canvas to `z` on a layer and brings it clear of the canvas toolbars. */
  const zoomTo = async (z, nodeId) => {
    const r = await box(nodeId);
    const at = await screen({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
    await js(`document.querySelector(".design-viewport").dispatchEvent(new WheelEvent("wheel",{deltaY:${-Math.log(z / at.z) / 0.008},ctrlKey:true,clientX:${at.x},clientY:${at.y},bubbles:true,cancelable:true}))`);
    await wait(250);
    const now = await screen({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
    const vp = await js('(()=>{const r=document.querySelector(".design-viewport").getBoundingClientRect();return {x:r.x+r.width*0.3,y:r.y+r.height*0.45}})()');
    await js(`document.querySelector(".design-viewport").dispatchEvent(new WheelEvent("wheel",{deltaX:${now.x - vp.x},deltaY:${now.y - vp.y},clientX:${now.x},clientY:${now.y},bubbles:true,cancelable:true}))`);
    await wait(250);
  };
  const mouse = (type, p, extra = {}) => w.webContents.sendInputEvent({ type, x: Math.round(p.x), y: Math.round(p.y), ...extra });
  const escape = async () => {
    for (let i = 0; i < 3; i++) {
      await key({ key: "Escape", code: "Escape" });
      await wait(60);
    }
  };
  const selectBy = async (nodeId) => {
    await escape();
    await js(`document.querySelector(${JSON.stringify(row(nodeId) + " .design-layer-name")}).click()`);
    await until(() => js('!!document.querySelector(".design-selection") && !!document.querySelector(".design-float-bar") && !document.querySelector(".design-float-bar .design-selection-tools button:disabled")'), "selected " + nodeId);
    await wait(300);
  };
  const handles = () => js('[...document.querySelectorAll(".design-resize-handle.is-element")].map(h=>h.dataset.elementResize).join(",")');
  const handleAt = (edge) => js(`(()=>{const h=document.querySelector('.design-resize-handle.is-element[data-element-resize="${edge}"]');if(!h)throw Error("no ${edge} handle");const r=h.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  const center = async (nodeId) => {
    const r = await box(nodeId);
    return screen({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
  };
  const inline = (nodeId) => (new RegExp(`data-aegis-node-id="${nodeId}"(?: style="([^"]*)")?`).exec(board().html) || [])[1] || "";
  const sets = (style, prop) => new RegExp(`(^|;\\s*)${prop}\\s*:`).test(style);
  const settled = async () => {
    await until(() => js('!document.querySelector(".design-meta")?.textContent.includes("Saving") && !!document.querySelector(".design-float-bar")'), "settled");
    await wait(200);
  };
  const drag = async (from, delta, { steps = 8, gap = 30, release = true } = {}) => {
    w.focus();
    mouse("mouseMove", from);
    mouse("mouseDown", from, { button: "left", clickCount: 1 });
    for (let i = 1; i <= steps; i++) {
      mouse("mouseMove", { x: from.x + (delta.x * i) / steps, y: from.y + (delta.y * i) / steps }, { button: "left" });
      await wait(gap);
    }
    if (release) mouse("mouseUp", { x: from.x + delta.x, y: from.y + delta.y }, { button: "left", clickCount: 1 });
  };
  const undo = async () => {
    const r = board().contentRevision;
    await key({ key: "z", code: "KeyZ", ...mod });
    await until(() => board().contentRevision > r, "undo");
    await until(() => js('!document.querySelector(".design-meta")?.textContent.includes("Saving")'), "undo settled");
    await wait(200);
  };
  /** One drag of a handle that must save; a synthetic press is occasionally dropped, so it may take another try. */
  const dragHandle = async (nodeId, edge, delta) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      await selectBy(nodeId);
      const before = board().contentRevision;
      await drag(await handleAt(edge), delta);
      const saved = await until(() => board().contentRevision > before, "save", 50).then(() => true, () => false);
      if (saved) return settled();
    }
    throw Error(`the ${edge} handle of ${nodeId} never saved`);
  };

  // ── Handles per axis, and what each changes ────────────────────────────────
  await zoomTo(0.87, "ge-badge");
  await selectBy("ge-badge");
  assert.equal(await handles(), "nw,ne,se,sw", "a 36 × 36 layer at 87%: corners only, its middle stays draggable");
  await shot("gesture-end-small-handles");
  // Text that draws its own box: a corner sizes the box, both ways.
  await dragHandle("ge-badge", "se", { x: 70, y: 50 });
  assert(sets(inline("ge-badge"), "width") && sets(inline("ge-badge"), "height"), "a corner of boxed text sets width and height: " + inline("ge-badge"));
  assert.equal(await size("ge-badge"), "116×93");
  await selectBy("ge-badge");
  assert.equal(await handles(), "nw,n,ne,e,se,s,sw,w", "now roomy on both axes: all eight");
  await undo();
  assert.equal(board().html, original, "undo restores the board exactly");
  // Wide and short: top and bottom handles show, the sides do not; the bottom edge changes the height alone.
  write("wide", original.replace('data-aegis-node-id="ge-badge"', 'data-aegis-node-id="ge-badge" style="width: 264px !important; max-width: none !important; flex-shrink: 0 !important;"'));
  await until(async () => (await size("ge-badge")) === "264×36", "wide badge rendered");
  await selectBy("ge-badge");
  assert.equal(await handles(), "nw,n,ne,se,s,sw", "wide and short: top and bottom, no sides");
  await shot("gesture-end-wide-handles");
  await dragHandle("ge-badge", "s", { x: 60, y: 50 });
  assert.equal(await size("ge-badge"), "264×93", "the bottom edge changes the height and leaves the width");
  write("restore", original);
  await until(async () => (await size("ge-badge")) === "36×36", "badge restored");
  // Plain text beside it: a corner still sets the width only; the height follows the text.
  await dragHandle("ge-name", "se", { x: 70, y: 50 });
  assert(sets(inline("ge-name"), "width") && !sets(inline("ge-name"), "height"), "plain text keeps wrapping to its width: " + inline("ge-name"));
  await undo();
  // A container: both, as always.
  await dragHandle("ge-row", "se", { x: 40, y: 30 });
  assert(sets(inline("ge-row"), "width") && sets(inline("ge-row"), "height"));
  await undo();
  assert.equal(board().html, original);
  step("handles per axis, boxed text, plain text");

  // ── From release to the saved measurement ─────────────────────────────────
  // Saves answer late for this part, as they do on a large design, so each state in between is rendered.
  const { ipcMain } = require("electron");
  const handlers = ipcMain._invokeHandlers;
  const save = handlers?.get?.("design:update");
  if (save) handlers.set("design:update", async (...args) => (await wait(220), save(...args)));
  else console.log("  gesture-end: saves could not be slowed down here; checking with fast saves");
  try {
    /** Every rendered state of the selection around one gesture, with the release marked. */
    const record = async (start) => {
      await js(`(()=>{
        window.__tl=[];let last="";
        const snap=()=>{const s=document.querySelector(".design-selection:not(.is-hover):not(.is-multi)");const bar=document.querySelector(".design-float-bar");const st=JSON.stringify({box:s?[s.style.width,s.style.height].map(parseFloat).map(Math.round).join("×")+"@"+[s.style.left,s.style.top].map(parseFloat).map(Math.round).join(","):null,handles:document.querySelectorAll(".design-resize-handle.is-element").length,bar:bar?(document.querySelector(".design-selection-tools")?.dataset.kind??"?")+(bar.querySelector(".design-selection-tools button:disabled")?":off":":on"):null,badge:document.querySelector(".design-size-badge")?.textContent??null,saving:(document.querySelector(".design-meta")?.textContent??"").includes("Saving")});if(st!==last){last=st;window.__tl.push(JSON.parse(st))}};
        window.__obs=new MutationObserver(snap);window.__obs.observe(document.body,{subtree:true,childList:true,attributes:true,characterData:true});snap();
        window.__up=()=>window.__tl.push("release");window.addEventListener("pointerup",window.__up,true)})()`);
      const before = board().contentRevision;
      await start();
      const saved = await until(() => board().contentRevision > before, "save", 60).then(() => true, () => false);
      if (saved) await settled();
      const all = await js("(()=>{window.__obs.disconnect();window.removeEventListener('pointerup',window.__up,true);return window.__tl})()");
      const at = all.indexOf("release");
      return { saved, before: all[0], after: all.slice(at + 1).filter((s) => s !== "release"), final: all.filter((s) => s !== "release").at(-1) };
    };
    const gesture = async (label, nodeId, start) => {
      for (let attempt = 0; attempt < 3; attempt++) {
        await selectBy(nodeId);
        const t = await record(start);
        if (t.saved) return t;
      }
      throw Error(label + " never saved");
    };
    /** After release: one geometry, never the starting one, never no box; the tools come back whole, in one step. */
    const steady = (label, t, kind) => {
      const trail = "\n" + t.after.map((s) => JSON.stringify(s)).join("\n");
      assert(t.after.length > 0, label + ": states after release");
      for (const s of t.after) {
        assert(s.box, label + ": the selection never goes away after release" + trail);
        assert.notEqual(s.box, t.before.box, label + ": it never shows the geometry from before the gesture" + trail);
        assert(s.handles > 0, label + ": its handles stay" + trail);
        assert(s.bar === null || s.bar === kind + ":on", label + ": the tools are out of the way or whole, never greyed or of another kind" + trail);
      }
      assert.equal(new Set(t.after.map((s) => s.box)).size, 1, label + ": one geometry from release on" + trail);
      if (save) assert(t.after.some((s) => s.saving), label + ": the slowed save was on screen meanwhile" + trail);
      assert.equal(t.final.bar, kind + ":on", label + ": the tools are back");
      assert(t.final.badge, label + ": and the size under the selection");
    };
    let t = await gesture("resize", "ge-badge", async () => drag(await handleAt("se"), { x: 120, y: 40 }, { steps: 10, gap: 35 }));
    steady("resize", t, "surface");
    assert.equal(t.final.box.split("@")[0], await size("ge-badge"), "the box ends on the saved layer's size");
    await shot("gesture-end-after-resize");
    await undo();
    // Reorder in a flex row: the name dragged before the badge.
    t = await gesture("reorder", "ge-name", async () => {
      const from = await center("ge-name");
      const to = await screen({ x: (await box("ge-badge")).x + 4, y: 0 });
      return drag(from, { x: to.x - from.x, y: 0 });
    });
    steady("reorder", t, "text");
    assert.deepEqual(await inFrame('[...document.querySelector("[data-aegis-node-id=ge-row]").children].map(e=>e.getAttribute("data-aegis-node-id"))'), ["ge-name", "ge-badge"]);
    await undo();
    // Free move of a layer in plain flow.
    t = await gesture("free move", "ge-title", async () => drag(await center("ge-title"), { x: 40, y: 30 }));
    steady("free move", t, "text");
    assert(/position:\s*absolute/.test(inline("ge-title")), "the title was moved freely: " + inline("ge-title"));
    await undo();
    assert.equal(board().html, original);
    step("release to saved measurement: resize, reorder, free move");

    // ── Nothing is left behind ───────────────────────────────────────────────
    // The selection moves on while the save is still running: the held box goes with it, and is not revived.
    await selectBy("ge-badge");
    let revision = board().contentRevision;
    await drag(await handleAt("se"), { x: 90, y: 30 }, { steps: 6 });
    await wait(60);
    await key({ key: "Escape", code: "Escape" });
    await wait(60);
    assert.equal(await js('!!document.querySelector(".design-selection:not(.is-multi)")'), false, "Escape during the save leaves no box");
    const landed = await until(() => board().contentRevision > revision, "save lands", 60).then(() => true, () => false);
    await wait(500);
    assert.equal(await js('!!document.querySelector(".design-selection:not(.is-multi)")'), false, "and none comes back once the save is in");
    if (landed) await undo();
    // A save that fails (someone else wrote the board mid-gesture): the preview goes, nothing sticks.
    await until(() => board().html === original, "board back to the original");
    await selectBy("ge-badge");
    const from = await handleAt("se");
    await drag(from, { x: 90, y: 30 }, { steps: 6, release: false });
    write("other-writer", original.replace("A paragraph in plain flow.", "A paragraph another writer changed."), { kind: "agent", name: "QA agent" });
    const theirs = board().html;
    mouse("mouseUp", { x: from.x + 90, y: from.y + 30 }, { button: "left", clickCount: 1 });
    await until(() => js('!!document.querySelector(".design-error")'), "the failed save is reported");
    await until(async () => (await size("ge-badge")) === "36×36", "the preview is dropped from the frame");
    await wait(600);
    assert.equal(board().html, theirs, "the failed resize saved nothing");
    const leftover = await js('(()=>{const s=document.querySelector(".design-selection:not(.is-multi)");return s?[s.style.width,s.style.height].map(parseFloat).map(Math.round).join("×"):null})()');
    assert(leftover === null || leftover === "36×36", "no box at a size that was never saved: " + leftover);
    await js('document.querySelector(".design-error button")?.click()');
    step("changed selection and failed save leave nothing behind");
  } finally {
    if (save) handlers.set("design:update", save);
  }
  console.log("Design gesture end: per-axis handles, boxed and plain text, steady selection after resize, reorder and free move, cleanup passed");
};
