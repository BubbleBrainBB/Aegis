import assert from "node:assert/strict";
import { resizeHandles } from "../../src/ui/components/design/canvas-geometry";
import { paintsOwnBox } from "../../src/ui/components/design/design-box";

// Handles by size on screen: corners always, an edge handle only on an edge long enough for it.
{
  const all = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
  assert.deepEqual(resizeHandles(200, 120), all, "a roomy layer has all eight");
  assert.deepEqual(resizeHandles(40, 40), all, "from 40 px on each side");
  assert.deepEqual(resizeHandles(31, 31), ["nw", "ne", "se", "sw"], "a small layer keeps its corners, so its middle stays draggable");
  assert.deepEqual(resizeHandles(229, 31), ["nw", "n", "ne", "se", "s", "sw"], "wide and short: top and bottom, no sides");
  assert.deepEqual(resizeHandles(31, 229), ["nw", "ne", "e", "se", "sw", "w"], "narrow and tall: sides, no top or bottom");
  assert.deepEqual(resizeHandles(39.9, 400), ["nw", "ne", "e", "se", "sw", "w"]);
  assert.deepEqual(resizeHandles(15, 400), [], "too small to hold handles");
  assert.deepEqual(resizeHandles(400, 15.9), []);
  assert.deepEqual(resizeHandles(16, 16), ["nw", "ne", "se", "sw"]);
}

// A text layer that draws its own box is sized as a box; plain text keeps wrapping to its width.
{
  const plain = { "background-color": "rgba(0, 0, 0, 0)", "background-image": "none", "border-top-width": "0px" };
  assert.equal(paintsOwnBox(plain, "span"), false, "plain text has no box of its own");
  assert.equal(paintsOwnBox({ ...plain, "background-color": "transparent" }, "p"), false);
  assert.equal(paintsOwnBox({ ...plain, "background-color": "rgb(17, 17, 17)" }, "span"), true, "a filled badge");
  assert.equal(paintsOwnBox({ ...plain, "background-image": "linear-gradient(red, blue)" }, "span"), true, "a gradient chip");
  assert.equal(paintsOwnBox({ ...plain, "border-top-width": "1px" }, "span"), true, "an outlined tag");
  assert.equal(paintsOwnBox(plain, "button"), true, "a button is a box whatever it paints");
  assert.equal(paintsOwnBox(undefined, "span"), false, "without measured styles it is treated as text");
  assert.equal(paintsOwnBox({}, "h1"), false);
}

console.log("Design resize: handles per axis and boxed text passed");
