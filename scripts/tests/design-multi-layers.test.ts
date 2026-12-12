import assert from "node:assert/strict";
import {
  copyDesignLayers,
  duplicateDesignLayers,
  editDesignLayer,
  groupDesignLayers,
  GROUP_STYLE,
  pasteDesignLayers,
  pasteTargetAfter,
  readDesignLayers,
  removeDesignLayers,
  reparentDesignLayers,
  ungroupDesignLayer,
  type DesignLayer,
} from "../../src/shared/design-layers";
import { sanitizeDesignHtml } from "../../src/electron/design/html";
import { designLogicOf, isDesignComponent } from "../../src/shared/design-component";

const flat = (nodes: DesignLayer[]): DesignLayer[] => nodes.flatMap((n) => [n, ...flat(n.children)]);
const ids = (html: string) => flat(readDesignLayers(html)).map((n) => n.id);
const find = (html: string, id: string) => flat(readDesignLayers(html)).find((n) => n.id === id)!;
const kids = (html: string, id: string) => find(html, id).children.map((n) => n.id);
const unique = (html: string) => assert.equal(new Set(ids(html)).size, ids(html).length, "every layer id is unique");
const stable = (html: string) => assert.equal(sanitizeDesignHtml(html), html, "the result survives the save sanitizer unchanged");

const board = sanitizeDesignHtml(
  '<style>.card{padding:8px}</style>' +
    '<main data-aegis-node-id="main">' +
    '<div data-aegis-node-id="row" style="display:flex;gap:8px">' +
    '<div data-aegis-node-id="a" class="card">A</div> ' +
    '<div data-aegis-node-id="b" class="card" data-aegis-goto="Journal">B</div> ' +
    '<div data-aegis-node-id="c" class="card"><span data-aegis-node-id="c1">C1</span></div>' +
    "</div>" +
    '<section data-aegis-node-id="side"><p data-aegis-node-id="p">Para</p></section>' +
    "</main>",
);

// ── Group and ungroup ───────────────────────────────────────────────────────
{
  const grouped = groupDesignLayers(board, ["c", "a"]);
  unique(grouped.html);
  stable(grouped.html);
  const group = find(grouped.html, grouped.nodeId);
  assert.equal(group.name, "Group");
  assert.equal(group.styles.cssText, GROUP_STYLE, "a group takes no part in layout");
  assert.deepEqual(kids(grouped.html, grouped.nodeId), ["a", "c"], "children keep document order, whatever order they were picked in");
  assert.deepEqual(kids(grouped.html, "row"), [grouped.nodeId, "b"], "the group sits where its first layer was");
  assert.deepEqual(ids(grouped.html).filter((id) => id !== grouped.nodeId).sort(), ids(board).sort(), "grouping keeps every existing layer id");
  assert(grouped.html.includes('data-aegis-goto="Journal"'), "board links survive grouping");

  // Neighbours grouped and ungrouped again give back the very same markup, whitespace included.
  const pair = groupDesignLayers(board, ["a", "b"]);
  assert(pair.html.includes('A</div> <div data-aegis-node-id="b"'), "the space between grouped layers stays between them");
  assert.equal(ungroupDesignLayer(pair.html, pair.nodeId).html, board);

  const ungrouped = ungroupDesignLayer(grouped.html, grouped.nodeId);
  unique(ungrouped.html);
  assert.deepEqual(ungrouped.nodeIds, ["a", "c"]);
  assert.deepEqual(kids(ungrouped.html, "row"), ["a", "c", "b"], "children take the group's place");
  assert(!ids(ungrouped.html).includes(grouped.nodeId));
  assert.deepEqual(find(ungrouped.html, "c").children.map((n) => n.id), ["c1"], "ungrouping leaves deeper layers alone");

  // A selected layer inside another selected layer goes with it.
  const nested = groupDesignLayers(board, ["c", "c1", "b"]);
  assert.deepEqual(kids(nested.html, nested.nodeId), ["b", "c"]);
  assert.deepEqual(kids(nested.html, "c"), ["c1"]);

  const single = groupDesignLayers(board, ["p"]);
  assert.deepEqual(kids(single.html, "side"), [single.nodeId], "one layer can be grouped too");

  assert.throws(() => groupDesignLayers(board, ["a", "p"]), /same parent/);
  assert.throws(() => groupDesignLayers(board, ["a", "gone"]), /no longer exists/);
  assert.throws(() => ungroupDesignLayer(board, "a"), /no layers inside/);
  const locked = editDesignLayer(board, "row", { type: "locked", value: true });
  assert.throws(() => groupDesignLayers(locked, ["a", "b"]), /Unlock/, "children of a locked layer stay put");
  assert.throws(() => ungroupDesignLayer(locked, "row"), /Unlock/);
  assert.throws(() => ungroupDesignLayer(locked, "c"), /Unlock/);
  // Markup the HTML parser would rearrange is refused, not saved rearranged.
  const table = sanitizeDesignHtml('<table data-aegis-node-id="t"><tbody data-aegis-node-id="tb"><tr data-aegis-node-id="r1"><td data-aegis-node-id="d1">x</td></tr><tr data-aegis-node-id="r2"><td data-aegis-node-id="d2">y</td></tr></tbody></table>');
  assert.throws(() => groupDesignLayers(table, ["r1", "r2"]), /can't be grouped here/);
  assert.throws(() => ungroupDesignLayer(table, "r1"), /can't be ungrouped here/);
}

// ── Boards with logic ───────────────────────────────────────────────────────
{
  const logic = "class Board extends AegisBoard { state = { open: true, items: ['x', 'y'] } }";
  const component = sanitizeDesignHtml(
    `<html><head><script type="text/x-aegis-logic">${logic}</script></head><body>` +
      '<ul data-aegis-node-id="list"><li data-aegis-node-id="item" data-aegis-for="item in items">{{ item }}</li></ul>' +
      '<div data-aegis-node-id="box">' +
      '<p data-aegis-node-id="yes" data-aegis-if="open">Open</p><p data-aegis-node-id="no" data-aegis-else>Closed</p>' +
      '<button data-aegis-node-id="btn" data-aegis-on-click="toggle">Toggle</button>' +
      "</div></body></html>",
  );
  const grouped = groupDesignLayers(component, ["yes", "no"]);
  stable(grouped.html);
  assert.equal(designLogicOf(grouped.html), logic, "the board's logic is untouched");
  assert(isDesignComponent(grouped.html));
  for (const directive of ['data-aegis-if="open"', "data-aegis-else", 'data-aegis-on-click="toggle"', 'data-aegis-for="item in items"'])
    assert(grouped.html.includes(directive), `${directive} survives grouping`);
  assert.throws(() => groupDesignLayers(component, ["no", "btn"]), /other branch/, "an else never leaves its if");
  assert.throws(() => groupDesignLayers(component, ["yes"]), /another branch/);
  assert.throws(() => reparentDesignLayers(component, ["no"], null, 0), /other branch/);
  const loop = component.replace('<ul data-aegis-node-id="list">', '<ul data-aegis-node-id="list" data-aegis-if="open">');
  assert.throws(() => ungroupDesignLayer(loop, "list"), /logic/, "a layer the logic shows or repeats is not unwrapped");
  // Copied for its own board, a layer keeps its logic; for another board it becomes what it showed.
  assert.equal(copyDesignLayers(component, ["yes", "no"]), '<p data-aegis-if="open">Open</p><p data-aegis-else="">Closed</p>');
  const shown = copyDesignLayers(component, ["list", "box"], { styles: { item: "color: red" }, texts: { item: "x", yes: "Open" } });
  assert.equal(
    shown,
    '<ul><li style="color: red">x</li></ul><div><p>Open</p><p>Closed</p><button>Toggle</button></div>',
    "no condition, loop or handler, and the expression replaced by its text",
  );
  assert(!isDesignComponent(`<body>${shown}</body>`), "the copy needs no board logic");
  const mixed = sanitizeDesignHtml('<div data-aegis-node-id="m" class="tag {{ on ? \'is-on\' : \'\' }}" data-aegis-bind-title="tip">Total {{ n }} <b data-aegis-node-id="mb">{{ unit }}</b></div>');
  assert.equal(copyDesignLayers(mixed, ["m"], { styles: {}, texts: { mb: "kg" } }), '<div class="tag">Total  <b>kg</b></div>', "expressions go from attributes and mixed text; known text is kept");
  assert.equal(copyDesignLayers(mixed, ["mb"], { styles: {} }), "<b></b>", "text that was never rendered is left out rather than pasted as an expression");
  const dup = duplicateDesignLayers(component, ["btn"]);
  assert.equal((dup.html.match(/data-aegis-on-click="toggle"/g) ?? []).length, 2, "a duplicate keeps its interaction");
  assert.equal(designLogicOf(dup.html), logic);
}

// ── Reparent (layer list drag) ──────────────────────────────────────────────
{
  let moved = reparentDesignLayers(board, ["a"], "side", 0);
  assert.deepEqual(kids(moved, "side"), ["a", "p"], "into another layer, at the front");
  assert.deepEqual(kids(moved, "row"), ["b", "c"]);
  moved = reparentDesignLayers(board, ["c", "a"], "side", 99);
  assert.deepEqual(kids(moved, "side"), ["p", "a", "c"], "several at once keep their order, past the end appends");
  moved = reparentDesignLayers(board, ["c"], "row", 0);
  assert.deepEqual(kids(moved, "row"), ["c", "a", "b"], "reorder within the same parent");
  moved = reparentDesignLayers(board, ["a"], "row", 2);
  assert.deepEqual(kids(moved, "row"), ["b", "c", "a"], "the index does not count the moved layer");
  moved = reparentDesignLayers(board, ["p"], null, 0);
  assert.deepEqual(readDesignLayers(moved).map((n) => n.id), ["p", "main"], "out to the page itself");
  assert.deepEqual(ids(moved).sort(), ids(board).sort(), "moving keeps every layer id");
  stable(moved);
  assert.throws(() => reparentDesignLayers(board, ["row"], "c", 0), /into itself/);
  assert.throws(() => reparentDesignLayers(board, ["row"], "row", 0), /into itself/);
  assert.throws(() => reparentDesignLayers(board, ["main"], "p", 0), /into itself/);
  const lockedTarget = editDesignLayer(board, "side", { type: "locked", value: true });
  assert.throws(() => reparentDesignLayers(lockedTarget, ["a"], "side", 0), /Unlock/, "nothing moves into a locked layer");
  assert.throws(() => reparentDesignLayers(lockedTarget, ["p"], "row", 0), /Unlock/, "nothing moves out of a locked layer");
  const lockedLayer = editDesignLayer(board, "a", { type: "locked", value: true });
  assert.throws(() => reparentDesignLayers(lockedLayer, ["a"], "side", 0), /Unlock/);
  assert.equal(reparentDesignLayers(lockedLayer, ["b"], "side", 0).includes('data-aegis-locked="true"'), true, "other layers still move");
  // A block inside a paragraph would be torn apart by the parser.
  assert.throws(() => reparentDesignLayers(board, ["row"], "p", 0), /can't go there/);
}

// ── Remove and duplicate several ────────────────────────────────────────────
{
  const removed = removeDesignLayers(board, ["a", "c", "c1"]);
  assert.deepEqual(kids(removed, "row"), ["b"]);
  assert(!ids(removed).includes("c1"));
  const dup = duplicateDesignLayers(board, ["a", "c"]);
  unique(dup.html);
  stable(dup.html);
  assert.equal(dup.nodeIds.length, 2);
  assert.deepEqual(kids(dup.html, "row"), ["a", dup.nodeIds[0], "b", "c", dup.nodeIds[1]], "each copy follows its original");
  assert.equal(find(dup.html, dup.nodeIds[1]).children.length, 1, "a copy carries its subtree");
  assert(!ids(board).includes(find(dup.html, dup.nodeIds[1]).children[0].id), "nested copies get new ids too");
  const locked = editDesignLayer(board, "a", { type: "locked", value: true });
  assert.throws(() => removeDesignLayers(locked, ["a", "b"]), /Unlock/, "a locked layer in the selection stops the whole change");
  assert.throws(() => duplicateDesignLayers(locked, ["a"]), /Unlock/);
}

// ── Copy and paste, on the same board and across boards ─────────────────────
{
  const markup = copyDesignLayers(board, ["c", "a"]);
  assert(!markup.includes("data-aegis-node-id"), "copied markup carries no layer ids");
  assert.equal(markup, '<div class="card">A</div> <div class="card"><span>C1</span></div>', "the space after a copied layer goes with it");

  const same = pasteDesignLayers(board, markup, pasteTargetAfter(board, "a"));
  unique(same.html);
  stable(same.html);
  assert.deepEqual(kids(same.html, "row"), ["a", ...same.nodeIds, "b", "c"], "pasted after the selected layer");
  assert.equal(ids(same.html).length, ids(board).length + 3);

  const other = sanitizeDesignHtml('<main data-aegis-node-id="main"><h1 data-aegis-node-id="a">Title</h1><div data-aegis-node-id="aegis-layer-9">x</div></main>');
  const across = pasteDesignLayers(other, markup, pasteTargetAfter(other));
  unique(across.html);
  stable(across.html);
  assert.deepEqual(readDesignLayers(across.html).map((n) => n.id), ["main", ...across.nodeIds], "with no layer selected, at the end of the page");
  assert.equal(find(across.html, "a").text, "Title", "the other board's own layers keep their ids");
  assert(across.nodeIds.every((id) => !["a", "main", "aegis-layer-9"].includes(id)), "pasted ids never collide with the board's");
  const twice = pasteDesignLayers(across.html, markup, pasteTargetAfter(across.html, across.nodeIds[0]));
  unique(twice.html);
  assert.equal(ids(twice.html).length, ids(other).length + 6, "pasting again adds another independent copy");

  // Styles the source board's stylesheet gave the layers travel inline.
  const resolved = copyDesignLayers(board, ["a"], { styles: { a: "padding: 8px; color: red" } });
  assert.equal(resolved, '<div class="card" style="padding: 8px; color: red">A</div>');
  assert.equal(copyDesignLayers(board, ["row"], { styles: { a: "color: red", row: "" } }).includes('style="display:flex'), false, "an empty resolved style drops the attribute");
  assert(copyDesignLayers(board, ["b"], { styles: {} }).includes('data-aegis-goto="Journal"'), "a board link travels to other boards too");

  // HTML ids stay unique on the target; references inside the paste follow the rename.
  const icon = sanitizeDesignHtml(
    '<svg data-aegis-node-id="icon" viewBox="0 0 10 10"><defs><linearGradient id="g"><stop offset="0" stop-color="#f00"></stop></linearGradient><clipPath id="clip"><rect width="10" height="10"></rect></clipPath></defs><rect width="10" height="10" fill="url(#g)" clip-path="url(#clip)" style="stroke: url(\'#g\')"></rect><use href="#g"></use></svg>' +
      '<label data-aegis-node-id="label" for="field">Name</label><input data-aegis-node-id="input" id="field">',
  );
  const iconMarkup = copyDesignLayers(icon, ["icon", "label", "input"]);
  const pastedIcon = pasteDesignLayers(icon, iconMarkup, pasteTargetAfter(icon));
  unique(pastedIcon.html);
  stable(pastedIcon.html);
  for (const [name, count] of [['id="g"', 1], ['id="g-2"', 1], ['id="clip-2"', 1], ['fill="url(#g-2)"', 1], ['clip-path="url(#clip-2)"', 1], ["url('#g-2')", 1], ['href="#g-2"', 1], ['for="field-2"', 1], ['id="field-2"', 1], ['fill="url(#g)"', 1]] as const)
    assert.equal(pastedIcon.html.split(name).length - 1, count, `${name} appears ${count} time(s)`);
  const fresh = pasteDesignLayers(other, iconMarkup, pasteTargetAfter(other));
  assert(fresh.html.includes('fill="url(#g)"') && fresh.html.includes('id="g"'), "ids that are free on the target are kept");

  // Clipboard markup is not trusted: ids it claims are replaced, and the sanitizer still decides what stays.
  const hostile = pasteDesignLayers(other, '<div data-aegis-node-id="a" onclick="x()">Fake<script>alert(1)</script></div>', pasteTargetAfter(other));
  unique(hostile.html);
  assert.equal(find(hostile.html, "a").text, "Title");
  const cleaned = sanitizeDesignHtml(hostile.html);
  assert(!cleaned.includes("onclick") && !cleaned.includes("alert(1)"));

  const lockedTarget = editDesignLayer(other, "main", { type: "locked", value: true });
  assert.throws(() => pasteDesignLayers(lockedTarget, markup, { parentId: "main", index: 0 }), /Unlock/, "nothing is pasted into a locked layer");
  assert.equal(pasteDesignLayers(lockedTarget, markup, pasteTargetAfter(lockedTarget)).nodeIds.length, 2, "the page itself still takes a paste");
  assert.deepEqual(pasteTargetAfter(lockedTarget, "a"), { parentId: "main", index: 1 });
  assert.throws(() => pasteDesignLayers(other, "   ", pasteTargetAfter(other)), /Nothing to paste/);
  const para = sanitizeDesignHtml('<p data-aegis-node-id="para">Text</p>');
  assert.throws(() => pasteDesignLayers(para, markup, { parentId: "para", index: 0 }), /can't be pasted here/);
}

console.log("Design multi-layer edits: group, ungroup, logic boards, reparent, remove, duplicate, copy and paste passed");
