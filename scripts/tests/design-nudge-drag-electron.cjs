const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
// Arrow keys and plain drags on a layer in a tight flex row inside a grid.
// A run of arrow keys shows at once, loses no key, and is one save and one
// undo step; the selection and its tools stay whole throughout, also while
// the save is slow and more keys arrive. Escape or undo takes an unsaved run
// back; another selection or a failed save leaves nothing odd behind.
// A plain drag that strays a little outside the row still reorders in the
// row; going clearly beyond re-parents, and ⌘-drag still moves freely.
exports.run = async ({ w, js, repo, sessionId, documentId, screenshotDir }) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn, label, tries = 200) => {
    for (let i = 0; i < tries; i++) {
      if (await Promise.resolve().then(fn).catch(() => false)) return;
      await wait(40);
    }
    throw Error("Design nudge/drag timeout: " + label + " | " + (await js('document.querySelector(".design-error")?.textContent ?? ""').catch(() => "")));
  };
  const started = Date.now();
  const step = (label) => console.log("  nudge-drag:", label, `${Date.now() - started}ms`);
  const shot = async (name) => {
    if (!screenshotDir) return;
    fs.mkdirSync(screenshotDir, { recursive: true });
    fs.writeFileSync(path.join(screenshotDir, name + ".png"), (await w.webContents.capturePage()).toPNG());
  };
  const BOARD = `<!doctype html><html><head><style>body{margin:0;font:14px system-ui;color:#111}.mast{min-height:72px;padding:0 48px;display:grid;grid-template-columns:142px minmax(0,1fr) auto;gap:24px;align-items:center}.brand{font-weight:700}.search{justify-self:center;width:110px;height:38px;border:1px solid #ddd;border-radius:999px}.nav{display:flex;align-items:center;justify-content:flex-end;gap:24px;min-width:300px}.nav a{display:flex;align-items:center;height:44px;padding:0 16px}.hero{display:flex;flex-direction:column;align-items:center;padding:40px 0}.hero h1{margin:0}</style></head><body>
<header class="mast" data-aegis-node-id="nd-mast" data-aegis-layer-name="Masthead"><a class="brand" data-aegis-node-id="nd-brand">Brand</a><div class="search" data-aegis-node-id="nd-search"></div><nav class="nav" data-aegis-node-id="nd-nav" data-aegis-layer-name="Nav"><a data-aegis-node-id="nd-one">News</a><a data-aegis-node-id="nd-two">Daily</a></nav></header>
<section class="hero" data-aegis-node-id="nd-hero" data-aegis-layer-name="Hero"><h1 data-aegis-node-id="nd-title">Title</h1><p data-aegis-node-id="nd-sub">Updated</p></section></body></html>`;
  repo.update(sessionId, { documentId, operationId: "nudge-drag-add", operations: [{ type: "add", name: "Nudge and drag", x: 2600, y: 2600, width: 900, height: 420, html: BOARD }] }, undefined, { kind: "user", name: "QA" });
  const board = () => repo.read(sessionId, documentId).boards.find((b) => b.name === "Nudge and drag");
  const id = board().id;
  const original = board().html;
  const write = (label, html, author = { kind: "user", name: "QA" }) =>
    repo.update(sessionId, { documentId, operationId: "nudge-drag-" + label, operations: [{ type: "content", boardId: id, expectedRevision: board().contentRevision, html }] }, undefined, author);
  const frames = () => w.webContents.mainFrame.framesInSubtree.filter((f) => f.url === "about:srcdoc");
  const frame = async () => {
    for (const fr of frames()) if (await fr.executeJavaScript(`!!document.querySelector('[data-aegis-node-id="nd-two"]')`).catch(() => false)) return fr;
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
  const boardRow = `[...document.querySelectorAll(".design-inspector-layers .design-layer-board")].find(r=>r.textContent.includes("Nudge and drag"))`;
  await until(() => js(`!!${boardRow}`), "board listed");
  // Selecting a board does not open its tree in the list: open this board's.
  await js(`(()=>{const r=${boardRow};if(r.getAttribute("aria-expanded")==="false")r.querySelector(".design-layer-disclosure").click()})()`);
  await until(() => js(`${boardRow}.getAttribute("aria-expanded")==="true"`), "board tree open");
  await js(`${boardRow}.querySelector(".design-layer-name").click()`);
  await until(() => js(`document.querySelector('[data-board-id="${id}"]')?.classList.contains("is-selected")`), "board selected");
  await key({ key: "@", code: "Digit2", shiftKey: true });
  await wait(300);
  const box = (nodeId) => inFrame(`(()=>{const r=document.querySelector('[data-aegis-node-id="${nodeId}"]').getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)}})()`);
  const parentOf = (nodeId) => inFrame(`document.querySelector('[data-aegis-node-id="${nodeId}"]').parentElement.getAttribute("data-aegis-node-id")`);
  const order = (nodeId) => inFrame(`[...document.querySelector('[data-aegis-node-id="${nodeId}"]').children].map(e=>e.getAttribute("data-aegis-node-id"))`);
  const screen = (p) => js(`(()=>{const b=document.querySelector('[data-board-id="${id}"] iframe').getBoundingClientRect();const z=+document.querySelector(".design-viewport").dataset.viewZoom;return {x:Math.round(b.x+${p.x}*z),y:Math.round(b.y+${p.y}*z),z}})()`);
  const ZOOM = 0.47;
  {
    // The zoom of the report: 24 px on screen are about 51 board px.
    const r = await box("nd-nav");
    const at = await screen({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
    await js(`document.querySelector(".design-viewport").dispatchEvent(new WheelEvent("wheel",{deltaY:${-Math.log(ZOOM / at.z) / 0.008},ctrlKey:true,clientX:${at.x},clientY:${at.y},bubbles:true,cancelable:true}))`);
    await wait(250);
    const now = await screen({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
    const vp = await js('(()=>{const r=document.querySelector(".design-viewport").getBoundingClientRect();return {x:r.x+r.width*0.6,y:r.y+r.height*0.4}})()');
    await js(`document.querySelector(".design-viewport").dispatchEvent(new WheelEvent("wheel",{deltaX:${now.x - vp.x},deltaY:${now.y - vp.y},clientX:${now.x},clientY:${now.y},bubbles:true,cancelable:true}))`);
    await wait(250);
  }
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
    await js('document.querySelector(".design-viewport").focus()');
  };
  const center = async (nodeId) => {
    const r = await box(nodeId);
    return screen({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
  };
  const inline = (nodeId) => (new RegExp(`data-aegis-node-id="${nodeId}"(?: style="([^"]*)")?`).exec(board().html) || [])[1] || "";
  const quiet = async () => {
    await until(() => js('!document.querySelector(".design-meta")?.textContent.includes("Saving")'), "not saving");
    await wait(250);
  };
  const failure = () => js('document.querySelector(".design-error")?.textContent ?? ""');
  const summary = () => repo.history(sessionId, documentId)[0].summary;
  const undo = async () => {
    const r = board().contentRevision;
    await key({ key: "z", code: "KeyZ", ...mod });
    await until(() => board().contentRevision > r, "undo");
    await quiet();
  };
  // Real key presses, as the keyboard sends them.
  const arrow = (name = "Down", modifiers = []) => {
    w.webContents.sendInputEvent({ type: "keyDown", keyCode: name, modifiers });
    w.webContents.sendInputEvent({ type: "keyUp", keyCode: name, modifiers });
  };
  const arrows = async (count, gap, name = "Down", modifiers = []) => {
    for (let i = 0; i < count; i++) {
      arrow(name, modifiers);
      await wait(gap);
    }
  };
  /** Every rendered state of the selection and its tools while `run` happens. */
  const watch = async (run, after = 500) => {
    await js(`(()=>{
      window.__tl=[];let last="";
      const snap=()=>{const s=document.querySelector(".design-selection:not(.is-hover):not(.is-multi)");const bar=document.querySelector(".design-float-bar");const st=JSON.stringify({box:s?[s.style.left,s.style.top].map(parseFloat).map(Math.round).join(","):null,handles:document.querySelectorAll(".design-resize-handle.is-element").length,bar:bar?(document.querySelector(".design-selection-tools")?.dataset.kind??"?")+(bar.querySelector(".design-selection-tools button:disabled")?":off":":on"):null,face:bar?.querySelector(".design-selection-chip")?.textContent?.trim().slice(0,10)??null,error:document.querySelector(".design-error")?.textContent.slice(0,40)??null,saving:(document.querySelector(".design-meta")?.textContent??"").includes("Saving")});if(st!==last){last=st;window.__tl.push(JSON.parse(st))}};
      window.__obs=new MutationObserver(snap);window.__obs.observe(document.body,{subtree:true,childList:true,attributes:true,characterData:true});snap()})()`);
    await run();
    await wait(after);
    return js("(()=>{window.__obs.disconnect();return window.__tl})()");
  };
  /** The selection is there in every state, with its handles and whole tools, and no error shows. */
  const whole = (label, states, kind) => {
    const trail = "\n" + states.map((s) => JSON.stringify(s)).join("\n");
    for (const s of states) {
      assert(s.box, label + ": the selection is never gone" + trail);
      assert(s.handles > 0, label + ": its handles stay" + trail);
      assert.equal(s.bar, kind + ":on", label + ": the tools stay whole (never greyed, hidden or of another kind)" + trail);
      assert.equal(s.error, null, label + ": no error" + trail);
    }
    assert.equal(new Set(states.map((s) => s.face)).size, 1, label + ": the tools show the same thing throughout" + trail);
  };

  // ── Arrow keys ─────────────────────────────────────────────────────────────
  // Saves answer late here, as on a large design, so the save is on screen while keys keep coming.
  const { ipcMain } = require("electron");
  const handlers = ipcMain._invokeHandlers;
  const save = handlers?.get?.("design:update");
  const slow = (ms) => save && handlers.set("design:update", async (...args) => (await wait(ms), save(...args)));
  const normal = () => save && handlers.set("design:update", save);
  try {
    slow(220);
    await selectBy("nd-two");
    const start = await box("nd-two");
    let revision = board().contentRevision;
    // Twelve presses, faster than any save could follow.
    let states = await watch(async () => {
      await arrows(12, 30);
      await until(async () => (await box("nd-two")).y === start.y + 12, "all twelve presses show before anything is saved");
      assert.equal(board().contentRevision, revision, "nothing is saved while the keys keep coming");
      await until(() => board().contentRevision > revision, "the run is saved once the keys rest");
    }, 700);
    whole("a run of arrow keys", states, "text");
    assert.equal(board().contentRevision, revision + 1, "twelve presses, one save");
    assert.equal(summary(), "Moved a");
    assert.equal((await box("nd-two")).y, start.y + 12, "no key was lost");
    assert(/position: relative !important/.test(inline("nd-two")) && /top: 12px !important/.test(inline("nd-two")), "an offset, the layer stays in its row: " + inline("nd-two"));
    assert.equal(await parentOf("nd-two"), "nd-nav");
    if (save) assert(states.some((s) => s.saving), "the slow save was on screen meanwhile");
    assert.equal(new Set(states.map((s) => s.box)).size, 13, "the selection moved with each press and never back: " + [...new Set(states.map((s) => s.box))].join(" "));
    await shot("nudge-drag-after-run");
    step("twelve presses: one save, nothing lost, tools whole");

    // Keys that arrive while that save is still running start the next run; nothing is dropped and nothing errors.
    await quiet();
    revision = board().contentRevision;
    states = await watch(async () => {
      await arrows(4, 30);
      await until(() => js('(document.querySelector(".design-meta")?.textContent??"").includes("Saving")'), "first run saving");
      await arrows(5, 30);
      await until(() => board().contentRevision >= revision + 2, "both runs saved");
    }, 700);
    whole("keys during a save", states, "text");
    assert.equal(board().contentRevision, revision + 2, "two runs, two saves");
    assert.equal((await box("nd-two")).y, start.y + 21, "all nine presses counted");
    assert.equal(await failure(), "");
    // Each run is one undo step.
    await undo();
    assert.equal((await box("nd-two")).y, start.y + 16);
    await undo();
    assert.equal((await box("nd-two")).y, start.y + 12);
    await undo();
    assert.equal(board().html, original, "undo by undo, back to the start");
    step("keys during a save, undo per run");

    normal();
    // Shift moves by ten; sideways too.
    await selectBy("nd-two");
    revision = board().contentRevision;
    await arrows(2, 40, "Right", ["shift"]);
    await arrows(1, 40, "Up");
    await until(() => board().contentRevision > revision, "shift run saved");
    await quiet();
    assert.equal(board().contentRevision, revision + 1);
    assert.deepEqual([(await box("nd-two")).x - start.x, (await box("nd-two")).y - start.y], [20, -1]);
    await undo();

    // Escape takes an unsaved run back and keeps the layer selected.
    await selectBy("nd-two");
    revision = board().contentRevision;
    await arrows(5, 30);
    await until(async () => (await box("nd-two")).y === start.y + 5, "run shows");
    await key({ key: "Escape", code: "Escape" });
    await until(async () => (await box("nd-two")).y === start.y, "Escape puts the layer back");
    await wait(600);
    assert.equal(board().contentRevision, revision, "nothing was saved");
    assert.equal(await js(`document.querySelector(${JSON.stringify(row("nd-two"))}).getAttribute("aria-selected")`), "true", "the layer is still selected");
    assert.equal(await js('(()=>{const s=document.querySelector(".design-selection:not(.is-multi)");return [s.style.left,s.style.top].map(parseFloat).map(Math.round).join(",")})()'), `${start.x},${start.y}`, "and its box is back with it");
    // Undo does the same to a run that is not saved yet, and leaves earlier work alone.
    await arrows(3, 30);
    await until(async () => (await box("nd-two")).y === start.y + 3, "run shows");
    await key({ key: "z", code: "KeyZ", ...mod });
    await until(async () => (await box("nd-two")).y === start.y, "undo takes the unsaved run back");
    await wait(600);
    assert.equal(board().contentRevision, revision, "undo of an unsaved run saves and restores nothing");
    assert.equal(board().html, original);
    // Undo asked for outside the canvas. Keys, at once a click on the layer's row in the list (the focus
    // leaves the canvas), at once ⌘Z: the unsaved run is what undo takes back. The edit before it stays,
    // the layer stays selected, and nothing is saved once the keys would have rested.
    await selectBy("nd-one");
    const oneStart = await box("nd-one");
    revision = board().contentRevision;
    await arrows(3, 30, "Left");
    await until(() => board().contentRevision > revision, "an earlier, separate edit is saved");
    await quiet();
    const withEarlier = board().html;
    assert(/left: -3px !important/.test(inline("nd-one")), "the earlier edit: " + inline("nd-one"));
    const fromList = (nodeId) =>
      js(`(()=>{const b=document.querySelector(${JSON.stringify(row(nodeId) + " .design-layer-name")});b.focus();b.click();b.dispatchEvent(new KeyboardEvent("keydown",${JSON.stringify({ key: "z", code: "KeyZ", bubbles: true, cancelable: true, ...mod })}));return document.activeElement===b})()`);
    await selectBy("nd-two");
    revision = board().contentRevision;
    await arrows(8, 30);
    // The preview catches up with the keys on its own time (slower on a CI runner): wait for it, as the steps above do.
    await until(async () => (await box("nd-two")).y === start.y + 8, "the run shows");
    assert.equal(board().contentRevision, revision, "the run is not saved yet");
    assert.equal(await fromList("nd-two"), true, "the layer list has the focus when ⌘Z arrives");
    await until(async () => (await box("nd-two")).y === start.y, "undo from the layer list takes the unsaved run back");
    await wait(700);
    assert.equal(board().contentRevision, revision, "nothing is saved or restored, also after the keys would have rested");
    assert.equal(board().html, withEarlier, "the edit before the run is untouched");
    assert.equal((await box("nd-one")).x, oneStart.x - 3);
    assert.equal(await js(`document.querySelector(${JSON.stringify(row("nd-two"))}).getAttribute("aria-selected")`), "true", "the layer is still selected");
    await until(() => js(`(()=>{const s=document.querySelector(".design-selection:not(.is-multi)");return !!s&&[s.style.left,s.style.top].map(parseFloat).map(Math.round).join(",")==="${start.x},${start.y}"})()`), "its box is back with it");
    assert.equal(await failure(), "");
    // The same while the run's save is under way: the undo waits for it and then takes that move back, not the edit before.
    if (save) {
      slow(300);
      await selectBy("nd-two");
      revision = board().contentRevision;
      await arrows(5, 30);
      await until(() => js('(document.querySelector(".design-meta")?.textContent??"").includes("Saving")'), "the run is being saved");
      await fromList("nd-two");
      await until(() => board().contentRevision === revision + 2, "the save lands and is undone");
      await quiet();
      normal();
      assert.equal(board().html, withEarlier, "the move is taken back, the edit before it is not");
      assert.equal((await box("nd-two")).y, start.y);
      assert.equal(await failure(), "");
    }
    // An ordinary undo now reaches the earlier edit.
    await undo();
    assert.equal(board().html, original, "and the next undo takes the earlier edit back");
    step("Shift, Escape and undo of an unsaved run; undo from the layer list");

    // Another selection saves the run of the one before; nothing is lost and nothing errors.
    await selectBy("nd-two");
    revision = board().contentRevision;
    await arrows(4, 30);
    await js(`document.querySelector(${JSON.stringify(row("nd-title") + " .design-layer-name")}).click()`);
    await until(() => board().contentRevision > revision, "the run is saved when the selection moves on");
    await quiet();
    assert.equal(board().contentRevision, revision + 1);
    assert.equal((await box("nd-two")).y, start.y + 4);
    assert.equal(await js(`document.querySelector(${JSON.stringify(row("nd-title"))}).getAttribute("aria-selected")`), "true", "the new selection stands");
    assert.equal(await failure(), "");
    await undo();

    // Several layers move together: one save for all of them.
    await selectBy("nd-one");
    await js(`document.querySelector(${JSON.stringify(row("nd-two") + " .design-layer-name")}).dispatchEvent(new MouseEvent("click",${JSON.stringify({ bubbles: true, cancelable: true, ...mod })}))`);
    await until(() => js('document.querySelectorAll(".design-selection.is-multi").length === 2'), "two layers selected");
    await js('document.querySelector(".design-viewport").focus()');
    const one = await box("nd-one");
    revision = board().contentRevision;
    await arrows(6, 30);
    await until(() => board().contentRevision > revision, "multi run saved");
    await quiet();
    assert.equal(board().contentRevision, revision + 1, "six presses on two layers, one save");
    assert.equal(summary(), "Moved 2 layers");
    assert.deepEqual([(await box("nd-one")).y - one.y, (await box("nd-two")).y - start.y], [6, 6]);
    const outlines = await js('[...document.querySelectorAll(".design-selection.is-multi")].map(e=>[e.dataset.layerId,Math.round(parseFloat(e.style.top))].join(":")).sort()');
    assert.deepEqual(outlines, [`nd-one:${one.y + 6}`, `nd-two:${start.y + 6}`], "the outlines are where the layers are");
    await undo();
    assert.equal(board().html, original);
    step("selection change saves the run; several layers, one save");

    // Another writer changes the board during a run: the run is saved on top of that, and both are kept.
    await selectBy("nd-two");
    revision = board().contentRevision;
    await arrows(3, 30);
    // The other writer is an agent that has read the board, as one must before replacing a board with hand edits on record.
    repo.noteShown(sessionId, [board()]);
    write("other-writer", original.replace(">Updated<", ">Updated by someone else<"), { kind: "agent", name: "QA agent" });
    await until(() => board().contentRevision >= revision + 2, "the other change and the run both land");
    await quiet();
    assert(board().html.includes("Updated by someone else") && /top: 3px !important/.test(inline("nd-two")), "both changes are in the board");
    assert.equal((await box("nd-two")).y, start.y + 3);
    assert.equal(await failure(), "");
    write("restore", original);
    await until(async () => (await inFrame('document.querySelector("[data-aegis-node-id=nd-sub]").textContent')) === "Updated" && (await box("nd-two")).y === start.y, "board restored");
    // A save that fails (the other writer gets in while the run's save is under way): the move is dropped, with the error on screen.
    if (save) {
      slow(350);
      await selectBy("nd-two");
      await arrows(3, 30);
      await until(() => js('(document.querySelector(".design-meta")?.textContent??"").includes("Saving")'), "the run is being saved");
      repo.noteShown(sessionId, [board()]);
      write("mid-save", original.replace(">Updated<", ">Changed mid-save<"), { kind: "agent", name: "QA agent" });
      const theirs = board().html;
      await until(async () => !!(await failure()), "the failed save is reported");
      await until(async () => (await box("nd-two")).y === start.y, "the unsaved move is gone from the frame");
      await wait(500);
      assert.equal(board().html, theirs, "nothing of the run was saved");
      const left = await js('(()=>{const s=document.querySelector(".design-selection:not(.is-multi)");return s?[s.style.left,s.style.top].map(parseFloat).map(Math.round).join(","):null})()');
      assert(left === null || left === `${start.x},${start.y}`, "no box left at the place that was never saved: " + left);
      await js('document.querySelector(".design-error button")?.click()');
      normal();
      write("restore-2", original);
      await until(async () => (await inFrame('document.querySelector("[data-aegis-node-id=nd-sub]").textContent')) === "Updated", "board restored again");
    }
    step("another writer during a run; failed save");
  } finally {
    normal();
  }

  // ── Plain drag near the edge of its row ───────────────────────────────────
  const live = () => js('JSON.stringify({ghost:!!document.querySelector(".design-drag-ghost"),drop:document.querySelector(".design-drop-tag")?.textContent??null,position:document.querySelector(".design-size-label")?.textContent??null})');
  /** A plain or modified drag of a selected layer; what the canvas said mid-drag and whether it saved. */
  const drag = async (nodeId, delta, modifiers = []) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      await selectBy(nodeId);
      const from = await center(nodeId);
      const before = board().contentRevision;
      w.focus();
      mouse("mouseMove", from, { modifiers });
      mouse("mouseDown", from, { button: "left", clickCount: 1, modifiers });
      for (let i = 1; i <= 8; i++) {
        mouse("mouseMove", { x: from.x + (delta.x * i) / 8, y: from.y + (delta.y * i) / 8 }, { button: "left", modifiers });
        await wait(35);
      }
      await wait(150);
      const during = JSON.parse(await live());
      mouse("mouseUp", { x: from.x + delta.x, y: from.y + delta.y }, { button: "left", clickCount: 1, modifiers });
      await wait(500);
      await quiet();
      // A press the hidden window dropped shows no drag at all: try again.
      if (during.ghost || modifiers.length || board().contentRevision > before) return { during, saved: board().contentRevision > before };
    }
    throw Error("the drag of " + nodeId + " never started");
  };
  const two = await box("nd-two");
  // 12 and 20 px below on screen: outside the 44 px row, inside the grid around it. The layer stays in its row.
  for (const dy of [12, 20]) {
    const d = await drag("nd-two", { x: 0, y: dy });
    assert(d.during.drop?.startsWith("Nav"), `${dy} px below its row the layer still belongs to the row: ` + JSON.stringify(d.during));
    assert.equal(d.during.position, "Position 2 of 2");
    assert.equal(d.saved, false, `${dy} px down and back in place: nothing changes`);
    assert.equal(await parentOf("nd-two"), "nd-nav");
  }
  await shot("nudge-drag-small-drag");
  // The same small stray while reordering: dropped before its neighbour, a little below the row.
  const oneBox = await box("nd-one");
  let d = await drag("nd-two", { x: (oneBox.x - 4 - (two.x + two.width / 2)) * ZOOM, y: 16 });
  assert(d.during.drop?.startsWith("Nav") && d.during.position === "Position 1 of 2", "reordering works with the pointer a little outside the row: " + JSON.stringify(d.during));
  assert.equal(d.saved, true);
  assert.deepEqual(await order("nd-nav"), ["nd-two", "nd-one"]);
  assert.equal(summary(), "Reordered a in Nav");
  await undo();
  // Clearly beyond the row (60 px on screen): the container there takes the layer, as before.
  d = await drag("nd-two", { x: 0, y: 60 });
  assert(d.during.drop?.startsWith("Hero"), "far below, the container under the pointer takes the layer: " + JSON.stringify(d.during));
  assert.equal(d.saved, true);
  assert.equal(await parentOf("nd-two"), "nd-hero");
  await undo();
  // Clearly outside the row but still inside the grid around it: the grid takes it (moving out on purpose).
  const search = await box("nd-search");
  const nav = await box("nd-nav");
  const gapX = (search.x + search.width + nav.x) / 2;
  assert(nav.x - gapX > 24 / ZOOM, "the spot is further from the row than the slack");
  d = await drag("nd-two", { x: (gapX - (two.x + two.width / 2)) * ZOOM, y: 0 });
  assert(d.during.drop?.startsWith("Masthead"), "clearly outside its row, the grid around it takes the layer: " + JSON.stringify(d.during));
  assert.equal(d.saved, true);
  assert.equal(await parentOf("nd-two"), "nd-mast");
  await undo();
  // ⌘-drag still moves freely, and only then is the layer made absolute.
  d = await drag("nd-two", { x: 20, y: 16 }, ["meta"]);
  assert.equal(d.saved, true);
  assert.equal(summary(), "Made a absolute");
  assert(/position: absolute !important/.test(inline("nd-two")));
  // It follows the pointer, give or take the snap to nearby edges (6 px on screen).
  const freed = await box("nd-two");
  assert(Math.abs(freed.x - two.x - 20 / ZOOM) <= 6 / ZOOM + 1 && Math.abs(freed.y - two.y - 16 / ZOOM) <= 6 / ZOOM + 1, `moved ${freed.x - two.x},${freed.y - two.y} for a pointer move of ${Math.round(20 / ZOOM)},${Math.round(16 / ZOOM)}`);
  await undo();
  assert.equal(board().html, original);
  step("small stray stays in the row; clear moves re-parent; ⌘ moves freely");
  console.log("Design nudge and drag: one save per run of arrow keys, whole tools, Escape and undo of a run, selection change, several layers, failed save, drag slack, re-parenting and free move passed");
};
