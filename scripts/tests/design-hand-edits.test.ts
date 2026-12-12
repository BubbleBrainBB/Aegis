import assert from "node:assert/strict";

import { sanitizeDesignHtml } from "../../src/shared/design-html";
import {
  describeHandEdits,
  explicitLayerIds,
  forgetHandEdits,
  mergeHandEdits,
  readDeclarations,
  recordHandEdits,
  settleHandEdits,
  type BoardHandEdits,
} from "../../src/shared/design-hand-edits";
import {
  editDesignLayer,
  groupDesignLayers,
  moveDesignLayer,
  pasteDesignLayers,
  readDesignLayers,
  replaceDesignLayerStyle,
  ungroupDesignLayer,
  type DesignLayer,
} from "../../src/shared/design-layers";

// What an agent writes first: no layer ids, its own classes and one inline style.
const AUTHORED = `<style>.cta{background:#111;color:#fff;padding:8px 12px}.row{display:flex;gap:8px}</style>
<main class="page">
  <h1>Pricing</h1>
  <div class="row">
    <button class="cta" style="border-radius: 6px">Buy now</button>
    <button class="ghost">Learn more</button>
  </div>
  <p class="note">Cancel any time.</p>
</main>`;
const saved = sanitizeDesignHtml(AUTHORED);
const flat = (nodes: DesignLayer[]): DesignLayer[] => nodes.flatMap((n) => [n, ...flat(n.children)]);
const layer = (html: string, find: (l: DesignLayer) => boolean) => {
  const found = flat(readDesignLayers(html)).find(find);
  assert.ok(found, "fixture layer");
  return found;
};
const idOf = (text: string) => layer(saved, (l) => l.text === text && !l.children.length).id;
const [cta, ghost, title, note] = [idOf("Buy now"), idOf("Learn more"), idOf("Pricing"), idOf("Cancel any time.")];
const row = layer(saved, (l) => l.tag === "div").id;
const styleOf = (html: string, id: string) => Object.fromEntries(readDeclarations(layer(html, (l) => l.id === id).styles.cssText));
const textOf = (html: string, id: string) => layer(html, (l) => l.id === id).text;
/** The user's saves in order, as the store records them. */
const byHand = (start: string, ...steps: ((html: string) => string)[]) => {
  let html = start;
  let ledger: BoardHandEdits | undefined;
  for (const step of steps) {
    const next = step(html);
    ledger = recordHandEdits(ledger, html, next);
    html = next;
  }
  return { html, ledger };
};
/** A whole-board write: `raw` as the agent sends it. A write made on the board as read names its layers. */
const write = (hand: { html: string; ledger?: BoardHandEdits }, raw: string, older?: string[]) =>
  mergeHandEdits(hand.html, incoming(hand, raw), hand.ledger, explicitLayerIds(raw), older ? () => older : undefined);
/** The write as the store cleans it: a layer that comes without an id is never numbered onto one the board or its record uses. */
const incoming = (hand: { html: string; ledger?: BoardHandEdits }, raw: string) =>
  sanitizeDesignHtml(raw, {
    reservedLayerIds: hand.ledger ? [...explicitLayerIds(hand.html), ...Object.keys(hand.ledger.layers), ...(hand.ledger.removed ?? [])] : undefined,
  });
/** The agent's first markup again, with a change: no layer ids. */
const fromMemory = (change: (html: string) => string) => change(AUTHORED);

// --- Recording -------------------------------------------------------------
// The canvas saves a style edit as the layer's whole inline style, `!important`.
const HAND = "border-radius: 6px; background-color: #e11d48 !important; padding: 14px 28px !important";
const styled = byHand(saved, (h) => replaceDesignLayerStyle(h, cta, HAND));
assert.deepEqual(styled.ledger, { layers: { [cta]: { styles: { "background-color": "", padding: "" } } } }, "each changed declaration is recorded as what it was");
assert.equal(recordHandEdits(styled.ledger, styled.html, saved), undefined, "changing it back by hand leaves nothing to keep");
assert.equal(recordHandEdits(undefined, saved, saved), undefined);
assert.match(describeHandEdits(styled.html, styled.ledger).join("\n"), /button "Buy now" \[.+\]: background-color: #e11d48 !important; padding: 14px 28px !important/);

// --- A write made on the board as read: layers are named ----------------------
{
  // New words, and the hand-set style sent back in its old form (the agent's own older style attribute).
  const raw = styled.html.replace("Buy now", "Start free trial").replace(HAND, "border-radius: 6px");
  const merged = write(styled, raw);
  assert.equal(textOf(merged.html, cta), "Start free trial", "the new words are in");
  assert.deepEqual(styleOf(merged.html, cta), { "border-radius": "6px", "background-color": "#e11d48 !important", padding: "14px 28px !important" });
  assert.deepEqual([merged.kept, merged.replaced, merged.lost], [['button "Buy now": background-color, padding'], [], []]);
  assert.deepEqual(settleHandEdits(styled.ledger, styled.html, merged.html), styled.ledger, "kept edits stay on record");
  // Sent as they are: nothing to do, nothing reported.
  const same = write(styled, styled.html.replace("Buy now", "Go"));
  assert.deepEqual([same.html, same.kept, same.lost], [sanitizeDesignHtml(styled.html.replace("Buy now", "Go")), [], []]);
}

// --- A write that names no layers matches nothing, by place or otherwise ------
{
  const merged = write(styled, fromMemory((h) => h.replace("Buy now", "Start free trial")));
  assert.equal(merged.html, incoming(styled, fromMemory((h) => h.replace("Buy now", "Start free trial"))), "nothing is put anywhere by position");
  assert.equal(flat(readDesignLayers(merged.html)).some((l) => l.id === cta), false, "a layer that comes without an id is not numbered onto the hand-edited one");
  assert.deepEqual(merged.kept, []);
  assert.equal(merged.lost.length, 1);
  assert.match(merged.lost[0], /^button "Buy now": background-color, padding \(the layer is not in this write\)/);
  assert.deepEqual(merged.forget, [cta]);
  // Two buttons swapped without ids: the hidden one is not guessed onto the other.
  const hidden = byHand(saved, (h) => editDesignLayer(h, cta, { type: "hidden", value: true }));
  const swapped = write(hidden, fromMemory((h) => h.replace(/(<button class="cta"[^]*?<\/button>)(\s*)(<button class="ghost"[^]*?<\/button>)/, "$3$2$1")));
  assert.equal(flat(readDesignLayers(swapped.html)).some((l) => l.hidden), false);
  assert.equal(swapped.lost.length, 1);
  // Some layers named, the hand-edited one not: still not that layer.
  const partly = write(styled, styled.html.replace(new RegExp(` data-aegis-node-id="${cta}"`), "").replace(HAND, "border-radius: 6px"));
  assert.deepEqual([partly.kept, partly.lost.length], [[], 1]);
}

// --- The user asks for the same property: a value of the write's own stands ----
{
  const green = write(styled, styled.html.replace("#e11d48 !important", "#16a34a"));
  assert.deepEqual([styleOf(green.html, cta)["background-color"], styleOf(green.html, cta).padding], ["#16a34a", "14px 28px !important"]);
  assert.deepEqual([green.replaced, green.lost], [['button "Buy now": background-color'], []]);
  assert.deepEqual(settleHandEdits(styled.ledger, styled.html, green.html)?.layers[cta].styles, { padding: "" }, "what the agent set is the agent's now");
  // Through the shorthand, and through shorthands not named after their longhands.
  const short = write(styled, styled.html.replace(HAND, "background: #16a34a"));
  assert.deepEqual([styleOf(short.html, cta)["background-color"], styleOf(short.html, cta).background], [undefined, "#16a34a"]);
  const line = byHand(saved, (h) => replaceDesignLayerStyle(h, note, "line-height: 30px !important"));
  assert.deepEqual(styleOf(write(line, line.html.replace("line-height: 30px !important", "font: 16px/20px Arial")).html, note), { font: "16px/20px Arial" });
  const radius = byHand(saved, (h) => replaceDesignLayerStyle(h, note, "border-radius: 12px !important"));
  assert.deepEqual(styleOf(write(radius, radius.html.replace("border-radius: 12px !important", "border-top-left-radius: 2px")).html, note), { "border-top-left-radius": "2px" });
  // A patch edits the saved board itself: its change is simply applied, and settles the record.
  assert.deepEqual(settleHandEdits(styled.ledger, styled.html, styled.html.replace("#e11d48 !important", "#16a34a !important"))?.layers[cta].styles, { padding: "" });
}

// --- Old values are old markup, however old -----------------------------------
{
  // The agent set a color inline, the user changed it, the agent sends what it had before its own change.
  const second = replaceDesignLayerStyle(saved, cta, "border-radius: 8px; background-color: #16a34a");
  const hand = byHand(second, (h) => replaceDesignLayerStyle(h, cta, "border-radius: 999px !important; background-color: #7c3aed !important"));
  assert.deepEqual(hand.ledger?.layers[cta].styles, { "border-radius": "8px", "background-color": "#16a34a" });
  const stale = saved.replace("Buy now", "Go");
  // Leaving a declaration out is never a change on purpose.
  assert.equal(styleOf(write(hand, stale).html, cta)["background-color"], "#7c3aed !important");
  // A value the board had before (6px, two versions back) is old markup; earlier versions are read once.
  let reads = 0;
  const merged = mergeHandEdits(hand.html, sanitizeDesignHtml(stale), hand.ledger, explicitLayerIds(stale), () => (reads++, [second, saved]));
  assert.deepEqual(styleOf(merged.html, cta), { "border-radius": "999px !important", "background-color": "#7c3aed !important" });
  assert.deepEqual([merged.kept, merged.replaced, reads], [['button "Buy now": border-radius, background-color'], [], 1]);
  // A value the board never had is the agent's choice.
  assert.equal(styleOf(write(hand, stale.replace("border-radius: 6px", "border-radius: 2px"), [second, saved]).html, cta)["border-radius"], "2px");
  // Earlier versions are not read when nothing is in doubt.
  mergeHandEdits(styled.html, sanitizeDesignHtml(styled.html.replace("Buy now", "Go")), styled.ledger, explicitLayerIds(styled.html), () => assert.fail("not needed"));
  // An old shorthand in old markup does not take a hand-set longhand away.
  const padded = replaceDesignLayerStyle(saved, note, "padding: 8px");
  const cleared = replaceDesignLayerStyle(padded, note, "");
  const left = byHand(cleared, (h) => replaceDesignLayerStyle(h, note, "padding-left: 22px !important"));
  assert.equal(styleOf(write(left, padded.replace("Pricing", "Plans"), [cleared, padded]).html, note)["padding-left"], "22px !important");
  // A value written with an entity in earlier markup is found there.
  const named = editDesignLayer(saved, note, { type: "name", value: "Price USD" });
  const auto = editDesignLayer(named, note, { type: "name", value: "Auto" });
  const manual = byHand(auto, (h) => editDesignLayer(h, note, { type: "name", value: "Manual" }));
  assert.equal(layer(write(manual, named.replace("Pricing", "Plans"), [auto, named]).html, (l) => l.id === note).name, "Manual");
  // Cleared by hand: the old inline value does not come back.
  const bare = byHand(saved, (h) => replaceDesignLayerStyle(h, cta, ""));
  assert.equal(styleOf(write(bare, saved.replace("Buy now", "Go")).html, cta)["border-radius"], undefined);
}

// --- Text, name, hidden, locked ---------------------------------------------
{
  const hand = byHand(
    saved,
    (h) => editDesignLayer(h, note, { type: "text", value: "No card needed.\nCancel any time." }),
    (h) => editDesignLayer(h, note, { type: "name", value: "Fine print" }),
    (h) => editDesignLayer(h, row, { type: "locked", value: true }),
  );
  assert.deepEqual(hand.ledger?.layers[note], { attrs: { "data-aegis-layer-name": null }, text: "Cancel any time." });
  assert.deepEqual(hand.ledger?.layers[row], { attrs: { "data-aegis-locked": null } });
  const merged = write(hand, saved.replace("Buy now", "Go"));
  const kept = layer(merged.html, (x) => x.id === note);
  assert.deepEqual([kept.text, kept.name, layer(merged.html, (x) => x.id === row).locked], ["No card needed.\nCancel any time.", "Fine print", true]);
  // The agent rewrites that text on purpose: its words stand, the name stays.
  const reworded = write(hand, hand.html.replace(/No card needed\.<br>Cancel any time\./, "30-day refund."));
  assert.deepEqual([textOf(reworded.html, note), layer(reworded.html, (x) => x.id === note).name], ["30-day refund.", "Fine print"]);
  assert.deepEqual(reworded.replaced, ['"Fine print": text']);
  // A textarea's content is text too.
  const area = sanitizeDesignHtml("<main><textarea>Hello</textarea></main>");
  const areaId = layer(area, (l) => l.tag === "textarea").id;
  const typed = byHand(area, (h) => editDesignLayer(h, areaId, { type: "text", value: "Manual" }));
  assert.equal(textOf(write(typed, area).html, areaId), "Manual");
}
{
  // Own words beside a nested layer: kept as saved, write after write, from re-indented old markup.
  const mixed = sanitizeDesignHtml(`<main><p>Hello <b>Bob</b></p></main>`);
  const p = layer(mixed, (l) => l.tag === "p").id;
  const hand = byHand(mixed, (h) => editDesignLayer(h, p, { type: "own-text", value: "Manual" }));
  assert.deepEqual(hand.ledger?.layers[p], { text: "Hello " });
  const stale = mixed.replace("Hello <b", "\n  Hello\n  <b").replace(">Bob<", ">Rob<");
  const first = write(hand, stale);
  assert.match(first.html, /<p[^>]*>Manual <b[^>]*>Rob<\/b><\/p>/);
  const record = settleHandEdits(hand.ledger, hand.html, first.html);
  assert.deepEqual(record, hand.ledger, "the record survives the write that kept it");
  assert.match(mergeHandEdits(first.html, sanitizeDesignHtml(stale), record, explicitLayerIds(stale)).html, /<p[^>]*>Manual <b/);
  // Only the spacing of preformatted text edited by hand.
  const pre = sanitizeDesignHtml(`<main><p style="white-space: pre">X Y</p></main>`);
  const spaced = byHand(pre, (h) => editDesignLayer(h, layer(h, (l) => l.tag === "p").id, { type: "text", value: "X   Y" }));
  assert.match(write(spaced, pre).html, />X {3}Y</);
  // A write that only re-indents words typed by hand has not taken them over.
  const again = write(hand, hand.html.replace("Manual <b", "\n Manual\n <b"));
  assert.deepEqual([again.replaced, settleHandEdits(hand.ledger, hand.html, again.html)], [[], hand.ledger]);
}

// --- The board's own background ----------------------------------------------
{
  const tinted = byHand(saved, (h) => h.replace("<body>", '<body style="background: #fafafa">'));
  assert.deepEqual(tinted.ledger, { layers: { ":body": { styles: { background: "" } } } });
  assert.match(write(tinted, saved.replace("Buy now", "Go")).html, /<body style="background: #fafafa">/);
}

// --- Structure made by hand is never rebuilt: a write has it, or undoes it ----
{
  // Deleted by hand.
  const untitled = byHand(saved, (h) => editDesignLayer(h, title, { type: "remove" }));
  assert.deepEqual(untitled.ledger, { layers: {}, removed: [title] });
  const back = write(untitled, saved.replace("Buy now", "Go"));
  assert.equal(back.html, sanitizeDesignHtml(saved.replace("Buy now", "Go")), "the write is left as it is");
  assert.deepEqual(back.lost, [`h1 "Pricing" [${title}]: deleted by hand, back in this write`]);
  assert.deepEqual(write(untitled, untitled.html.replace("Buy now", "Go")).lost, [], "a write without it loses nothing");
  assert.match(write(untitled, fromMemory((h) => h)).lost[0], /deleted by hand \(this write names no layers/);

  // Made by hand.
  const pasted = pasteDesignLayers(saved, `<span class="tag">New</span>`, { parentId: row, index: 0 });
  const withTag = byHand(saved, () => pasted.html);
  assert.deepEqual(withTag.ledger, { layers: { [pasted.nodeIds[0]]: { added: true } } });
  assert.deepEqual(write(withTag, saved.replace("Buy now", "Go")).lost, ['span "New": made by hand (the layer is not in this write)']);
  assert.deepEqual(write(withTag, pasted.html.replace("Buy now", "Go")).lost, []);

  // Moved by hand.
  const reordered = byHand(saved, (h) => moveDesignLayer(h, cta, row, 1));
  assert.deepEqual(reordered.ledger?.layers, { [cta]: { moved: row } });
  assert.deepEqual(write(reordered, saved.replace("Buy now", "Go")).lost, ['button "Buy now": moved by hand, not where it was left']);
  assert.deepEqual(write(reordered, reordered.html.replace("Buy now", "Go")).lost, []);
  // A new layer put before it by the write does not move it.
  assert.deepEqual(write(reordered, reordered.html.replace(/(<button class="ghost")/, "<i>New</i>$1")).lost, []);
  // Moved somewhere else by the write: not where the user left it either.
  const elsewhere = moveDesignLayer(reordered.html, cta, layer(saved, (l) => l.tag === "main").id, 0);
  assert.equal(write(reordered, elsewhere).lost.length, 1);
  assert.equal(settleHandEdits(reordered.ledger, reordered.html, elsewhere), undefined, "once such a write is saved the move is the agent's");
}
{
  // Ungroup: the container is deleted, what was in it stays.
  const boxed = sanitizeDesignHtml(`<main><h1>Title</h1><div class="g"><span>B</span> plus <span>C</span></div></main>`);
  const box = layer(boxed, (l) => l.tag === "div").id;
  const freed = byHand(boxed, (h) => ungroupDesignLayer(h, box).html);
  assert.deepEqual(freed.ledger?.removed, [box]);
  const stale = write(freed, boxed.replace("Title", "New title"));
  assert.equal(stale.html, sanitizeDesignHtml(boxed.replace("Title", "New title")), "nothing is rebuilt");
  assert.ok(stale.lost.some((l) => /deleted by hand, back in this write/.test(l)) && stale.lost.some((l) => /moved by hand/.test(l)));
  const kept = write(freed, freed.html.replace("Title", "New title"));
  assert.deepEqual(kept.lost, []);
  assert.match(kept.html, /<\/span> plus <span/, "the words between the layers are in the write itself");

  // Group, then delete one of the layers put in it, or the whole group, or a group inside a group.
  const three = sanitizeDesignHtml(`<main><h1>Title</h1><p>B</p><p>C</p></main>`);
  const [b, c] = [layer(three, (l) => l.text === "B").id, layer(three, (l) => l.text === "C").id];
  let groupId = "";
  const group = (h: string) => {
    const g = groupDesignLayers(h, [b, c]);
    groupId = g.nodeId;
    return g.html;
  };
  const one = byHand(three, group, (h) => editDesignLayer(h, b, { type: "remove" }));
  assert.deepEqual(one.ledger?.removed, [b]);
  const all = byHand(three, group, (h) => editDesignLayer(h, groupId, { type: "remove" }));
  assert.deepEqual(all.ledger, { layers: {}, removed: [groupId, b, c] }, "the group and each of the board's own layers in it are on record");
  assert.equal(write(all, three.replace("Title", "T2")).lost.length, 2);
  let inner = "";
  const nested = byHand(
    three,
    group,
    (h) => {
      const g = groupDesignLayers(h, [b]);
      inner = g.nodeId;
      return g.html;
    },
    (h) => editDesignLayer(h, inner, { type: "remove" }),
  );
  assert.deepEqual(nested.ledger?.removed, [inner, b]);
  // Made by hand, then deleted by hand: on record as deleted (an agent may have written it into its markup since),
  // and the layers inside a hand-made layer go with it.
  const pastedBox = pasteDesignLayers(saved, `<div class="box"><span>New</span></div>`, { parentId: row, index: 0 });
  const gone = byHand(saved, () => pastedBox.html, (h) => editDesignLayer(h, pastedBox.nodeIds[0], { type: "remove" }));
  assert.deepEqual(gone.ledger, { layers: {}, removed: [pastedBox.nodeIds[0]] });
}
{
  // A copy made on the canvas gets ids no layer ever had: never those of the layers deleted before it.
  const cards = sanitizeDesignHtml(`<main><div class="card"><div class="price">$9</div></div><div class="hint">Hint 1</div><div class="hint">Hint 2</div></main>`);
  const [card, price, hint1, hint2] = flat(readDesignLayers(cards)).filter((l) => l.tag === "div").map((l) => l.id);
  const deleted = byHand(cards, (h) => editDesignLayer(h, hint1, { type: "remove" }), (h) => editDesignLayer(h, hint2, { type: "remove" }));
  const hand = byHand(cards, (h) => editDesignLayer(h, hint1, { type: "remove" }), (h) => editDesignLayer(h, hint2, { type: "remove" }), (h) => editDesignLayer(h, card, { type: "duplicate" }));
  const made = Object.keys(hand.ledger?.layers ?? {});
  assert.deepEqual([made.length, made.every((id) => /^aegis-layer-h[a-z0-9]{8}$/.test(id)), hand.ledger?.removed], [2, true, [hint1, hint2]]);
  // The agent's earlier markup: the hints are back and the copy is missing, each said as what it is.
  const stale = write(hand, cards.replace("<main", '<main style="display: grid"'));
  assert.deepEqual(
    [stale.lost.filter((l) => /deleted by hand, back in this write/.test(l)).length, stale.lost.filter((l) => /made by hand \(the layer is not in this write\)/.test(l)).length, stale.kept],
    [2, 2, []],
  );
  assert.deepEqual(write(hand, hand.html.replace("<main", '<main style="display: grid"')).lost, [], "the board as it is goes on as usual");

  // A board from before that: the copy and its layer wear the deleted layers' numbers, and one was restyled.
  const [copy, copyPrice] = made;
  const numbered = hand.html.replace(copy, hint1).replace(copyPrice, hint2);
  const old = {
    html: replaceDesignLayerStyle(numbered, hint2, "color: red !important"),
    ledger: recordHandEdits(recordHandEdits(deleted.ledger, deleted.html, numbered), numbered, replaceDesignLayerStyle(numbered, hint2, "color: red !important")),
  };
  assert.ok(old.ledger?.removed?.includes(hint2) && old.ledger.layers[hint2]?.added, "the id is both a deleted layer's and a hand-made one's");
  const earlier = [numbered, deleted.html, cards];
  const mixed = write(old, cards.replace("<main", '<main style="display: grid"'), earlier);
  assert.equal(mixed.lost.filter((l) => /cannot be told apart/.test(l)).length, 2);
  assert.deepEqual([mixed.kept, /color: red/.test(mixed.html)], [[], false], "the hand-set color is not put on the layer that had the id before");
  // On the board as it is, the same ids are the hand-made layers: the write goes on as usual, the color stays.
  const current = write(old, old.html.replace("<main", '<main style="display: grid"').replace(" style=\"color: red !important\"", ""), earlier);
  assert.deepEqual([current.lost, current.kept.length, /color: red !important/.test(current.html)], [[], 1, true]);
  assert.equal(price !== hint2, true);
}

// --- Saved over hand edits on purpose: what was undone is off the record -----
{
  const both = byHand(saved, (h) => replaceDesignLayerStyle(h, cta, HAND), (h) => editDesignLayer(h, ghost, { type: "hidden", value: true }));
  const raw = both.html.replace(new RegExp(` data-aegis-node-id="${cta}"`), "").replace("Pricing", "Plans");
  const merged = write(both, raw);
  assert.deepEqual(merged.forget, [cta]);
  assert.deepEqual(Object.keys(forgetHandEdits(both.ledger, merged.forget)?.layers ?? {}), [ghost]);
  assert.equal(forgetHandEdits(both.ledger, [], true), undefined);
  assert.deepEqual(forgetHandEdits({ ...both.ledger!, origin: ["brd_1"] }, [], true), { layers: {}, origin: ["brd_1"] });
}

// --- Ids are a layer's only by being written on it ------------------------------
{
  // A layer deleted by hand; the write adds a new layer without an id. It does not get the deleted id,
  // so the deletion stays on record and the old layer written back later is still seen as back.
  const untitled = byHand(saved, (h) => editDesignLayer(h, title, { type: "remove" }));
  const added = write(untitled, untitled.html.replace("</main>", "<footer>F</footer></main>"));
  assert.equal(layer(added.html, (l) => l.tag === "footer").id === title, false);
  const record = settleHandEdits(untitled.ledger, untitled.html, added.html);
  assert.deepEqual(record?.removed, [title]);
  assert.equal(write({ html: added.html, ledger: record }, saved).lost.length, 1);
  // An id that is only in a comment names no layer.
  const hidden = byHand(saved, (h) => editDesignLayer(h, cta, { type: "hidden", value: true }));
  const swapped = fromMemory((h) => h.replace(/(<button class="cta"[^]*?<\/button>)(\s*)(<button class="ghost"[^]*?<\/button>)/, "$3$2$1")).replace("<main", `<!-- data-aegis-node-id="${cta}" --><main`);
  const merged = write(hidden, swapped);
  assert.deepEqual([flat(readDesignLayers(merged.html)).some((l) => l.hidden), merged.lost.length], [false, 1]);
  // Every hand-made layer is marked, so the layers inside a copy that took deleted ids are the copy's.
  const two = sanitizeDesignHtml(`<main><div><span>A</span></div><p>X</p><p>Y</p></main>`);
  const copied = byHand(
    two,
    (h) => editDesignLayer(h, layer(h, (l) => l.text === "X").id, { type: "remove" }),
    (h) => editDesignLayer(h, layer(h, (l) => l.text === "Y").id, { type: "remove" }),
    (h) => editDesignLayer(h, layer(h, (l) => l.tag === "div").id, { type: "duplicate" }),
  );
  assert.equal(Object.values(copied.ledger?.layers ?? {}).filter((l) => l.added).length, 2, "the copy and the layer in it");
  assert.deepEqual(write(copied, copied.html.replace("<main", '<main title="t"')).lost, [], "the board as read, with one attribute changed, undoes nothing");
  // A layer an agent put into a hand-made group is the board's own: deleting the group records it.
  const three = sanitizeDesignHtml(`<main><p>A</p><p>B</p><p>C</p></main>`);
  const [a, b, c] = ["A", "B", "C"].map((t) => layer(three, (l) => l.text === t).id);
  const grouped = groupDesignLayers(three, [a, b]);
  let ledger = recordHandEdits(undefined, three, grouped.html);
  const moved = moveDesignLayer(grouped.html, c, grouped.nodeId, 2);
  ledger = settleHandEdits(ledger, grouped.html, moved);
  ledger = recordHandEdits(ledger, moved, editDesignLayer(moved, grouped.nodeId, { type: "remove" }));
  assert.deepEqual(ledger?.removed, [grouped.nodeId, a, b, c]);
  // Words typed by hand and sent back as nothing are put back, like a declaration left out.
  const typed = byHand(saved, (h) => editDesignLayer(h, note, { type: "text", value: "Hand" }));
  const emptied = write(typed, typed.html.replace(">Hand<", "><"));
  assert.deepEqual([textOf(emptied.html, note), emptied.kept, emptied.replaced], ["Hand", ['p "Hand": text'], []]);
  // A reorder given up on purpose is off the record once saved; the rest of that layer's record stays.
  const reordered = byHand(saved, (h) => moveDesignLayer(h, cta, row, 1), (h) => replaceDesignLayerStyle(h, cta, HAND));
  const undone = write(reordered, replaceDesignLayerStyle(saved, cta, HAND));
  assert.deepEqual([undone.lost.length, undone.unmoved], [1, [cta]]);
  assert.deepEqual(forgetHandEdits(reordered.ledger, undone.forget, false, undone.unmoved)?.layers[cta], { styles: { "background-color": "", padding: "" } });
}

// --- No record, nothing to do -------------------------------------------------
{
  const incoming = sanitizeDesignHtml(fromMemory((h) => h.replace("Buy now", "Go")));
  assert.deepEqual(mergeHandEdits(saved, incoming, undefined, new Set()), { html: incoming, kept: [], replaced: [], lost: [], forget: [], unmoved: [] });
  assert.equal(settleHandEdits(undefined, saved, incoming), undefined);
}

console.log("design hand edits: ok");
