import assert from "node:assert/strict";
import { alignDeltas, distancesBetween, distributeDeltas, offsetDeclarations } from "../../src/ui/components/design/design-arrange";

const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
const rects = { a: rect(10, 10, 40, 20), b: rect(100, 50, 20, 60), c: rect(60, 200, 80, 10) };
const moved = (deltas: Record<string, { x: number; y: number }>) =>
  Object.fromEntries(Object.entries(rects).map(([id, r]) => [id, { ...r, x: r.x + (deltas[id]?.x ?? 0), y: r.y + (deltas[id]?.y ?? 0) }]));

// Align: every layer ends on the same line; the one already there is left out.
{
  const left = alignDeltas(rects, "left");
  assert.deepEqual(left, { b: { x: -90, y: 0 }, c: { x: -50, y: 0 } });
  assert(Object.values(moved(left)).every((r) => r.x === 10));
  assert(Object.values(moved(alignDeltas(rects, "right"))).every((r) => r.x + r.width === 140));
  assert(Object.values(moved(alignDeltas(rects, "center"))).every((r) => r.x + r.width / 2 === 75));
  assert(Object.values(moved(alignDeltas(rects, "top"))).every((r) => r.y === 10));
  assert(Object.values(moved(alignDeltas(rects, "bottom"))).every((r) => r.y + r.height === 210));
  assert(Object.values(moved(alignDeltas(rects, "middle"))).every((r) => r.y + r.height / 2 === 110));
  // One layer aligns inside a box it is given (its parent).
  assert.deepEqual(alignDeltas({ a: rects.a }, "center", rect(0, 0, 200, 100)), { a: { x: 70, y: 0 } });
  assert.deepEqual(alignDeltas({ a: rects.a }, "left"), {}, "a single layer is already aligned with itself");
  assert.deepEqual(alignDeltas({}, "left"), {});
}

// Distribute: the ends stay, the gaps between become equal.
{
  const row = { a: rect(0, 0, 20, 10), b: rect(30, 0, 20, 10), c: rect(90, 0, 10, 10), d: rect(200, 0, 40, 10) };
  const dx = distributeDeltas(row, "x");
  assert.deepEqual(Object.keys(dx).sort(), ["b", "c"], "first and last do not move");
  const after = Object.entries(row).map(([id, r]) => ({ ...r, x: r.x + (dx[id]?.x ?? 0) })).sort((p, q) => p.x - q.x);
  const gaps = after.slice(1).map((r, i) => r.x - (after[i].x + after[i].width));
  assert.deepEqual(gaps, [50, 50, 50]);
  assert.deepEqual(distributeDeltas({ a: row.a, b: row.b }, "x"), {}, "two layers have nothing to distribute");
  const column = { a: rect(0, 0, 10, 10), b: rect(0, 12, 10, 10), c: rect(0, 100, 10, 10) };
  assert.deepEqual(distributeDeltas(column, "y"), { b: { x: 0, y: 38 } });
  // Overlapping layers get an equal (negative) gap rather than being skipped.
  const overlap = { a: rect(0, 0, 40, 10), b: rect(5, 0, 40, 10), c: rect(60, 0, 40, 10) };
  assert.deepEqual(distributeDeltas(overlap, "x"), { b: { x: 25, y: 0 } });
}

// Distances: a gap when apart, edge-to-edge insets when one holds the other.
{
  const a = rect(10, 10, 40, 20);
  assert.deepEqual(distancesBetween(a, rect(80, 10, 30, 20)), [{ axis: "x", x: 50, y: 20, length: 30, value: 30 }], "a horizontal gap, through the shared band");
  assert.deepEqual(distancesBetween(a, rect(10, 60, 40, 20)), [{ axis: "y", x: 30, y: 30, length: 30, value: 30 }]);
  const apart = distancesBetween(a, rect(100, 100, 10, 10));
  assert.deepEqual(apart.map((d) => [d.axis, d.value]), [["x", 50], ["y", 70]], "diagonal: both gaps");
  assert.deepEqual([apart[0].y, apart[1].x], [20, 30], "with no shared band the lines run through the selection's middle");
  const inside = distancesBetween(rect(30, 40, 20, 10), rect(0, 0, 100, 100));
  assert.deepEqual(inside.map((d) => [d.axis, d.value]), [["x", 30], ["x", 50], ["y", 40], ["y", 50]], "insets to all four sides of the holder");
  assert.deepEqual(distancesBetween(a, a), [], "nothing to measure against itself");
  assert.deepEqual(distancesBetween(a, rect(50, 10, 10, 20)), [], "touching layers have no gap");
  assert.deepEqual(distancesBetween(rect(0, 0, 10, 10), rect(20, 0, 10, 10))[0], distancesBetween(rect(20, 0, 10, 10), rect(0, 0, 10, 10))[0], "the same gap from either side");
}

// Offsets: flow layers become relative; positioned ones shift their own offsets.
{
  assert.deepEqual(offsetDeclarations({ position: "static", left: 0, top: 0 }, { x: 5, y: -3 }), { position: "relative", left: "5px", top: "-3px" });
  assert.deepEqual(offsetDeclarations({ position: "static", left: 99, top: 99 }, { x: 5, y: 0 }), { position: "relative", left: "5px", top: "0px" }, "a static layer's computed offsets do not count");
  assert.deepEqual(offsetDeclarations({ position: "absolute", left: 20, top: 40 }, { x: 5, y: -3 }), { left: "25px", top: "37px" });
  assert.deepEqual(offsetDeclarations({ position: "relative", left: 2.5, top: 0 }, { x: 1, y: 1 }), { left: "3.5px", top: "1px" });
}

console.log("Design arrange: align, distribute, distances and offsets passed");
