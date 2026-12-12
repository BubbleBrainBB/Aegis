import { bounds, type Point, type Rect } from "./canvas-geometry";
import type { LayerGeometry } from "./BoardFrame";

export type AlignMode = "left" | "center" | "right" | "top" | "middle" | "bottom";
export const ALIGN_MODES: readonly AlignMode[] = ["left", "center", "right", "top", "middle", "bottom"];

/**
 * How far each layer moves to line up on one edge or center of `within`
 * (the selection's own bounds by default, so the outermost layer stays put).
 * Layers already in place are left out.
 */
export function alignDeltas(rects: Readonly<Record<string, Rect>>, mode: AlignMode, within?: Rect): Record<string, Point> {
  const box = within ?? bounds(Object.values(rects));
  const out: Record<string, Point> = {};
  if (!box) return out;
  for (const [id, r] of Object.entries(rects)) {
    const dx =
      mode === "left" ? box.x - r.x
      : mode === "center" ? box.x + box.width / 2 - (r.x + r.width / 2)
      : mode === "right" ? box.x + box.width - (r.x + r.width)
      : 0;
    const dy =
      mode === "top" ? box.y - r.y
      : mode === "middle" ? box.y + box.height / 2 - (r.y + r.height / 2)
      : mode === "bottom" ? box.y + box.height - (r.y + r.height)
      : 0;
    const delta = { x: Math.round(dx), y: Math.round(dy) };
    if (delta.x || delta.y) out[id] = delta;
  }
  return out;
}

/**
 * Equal gaps between three or more layers along one axis: the first and last
 * stay where they are, the ones between them spread out evenly.
 */
export function distributeDeltas(rects: Readonly<Record<string, Rect>>, axis: "x" | "y"): Record<string, Point> {
  const size = axis === "x" ? "width" : "height";
  const order = Object.entries(rects).sort(([, a], [, b]) => a[axis] - b[axis] || a[axis] + a[size] - (b[axis] + b[size]));
  const out: Record<string, Point> = {};
  if (order.length < 3) return out;
  const first = order[0][1];
  const last = order[order.length - 1][1];
  const used = order.reduce((sum, [, r]) => sum + r[size], 0);
  const gap = (last[axis] + last[size] - first[axis] - used) / (order.length - 1);
  let at = first[axis] + first[size] + gap;
  for (const [id, r] of order.slice(1, -1)) {
    const d = Math.round(at - r[axis]);
    if (d) out[id] = axis === "x" ? { x: d, y: 0 } : { x: 0, y: d };
    at += r[size] + gap;
  }
  return out;
}

/** One measured distance: a line from (x, y) along `axis`, `length` long, labelled `value`. */
export interface Distance {
  axis: "x" | "y";
  x: number;
  y: number;
  length: number;
  value: number;
}

/**
 * Distances from a selection to another rect, per axis: the gap between them
 * when they sit apart; otherwise how far their matching edges are from each
 * other (the insets when one holds the other). Zero distances are left out.
 */
export function distancesBetween(a: Rect, b: Rect): Distance[] {
  const out: Distance[] = [];
  for (const axis of ["x", "y"] as const) {
    const cross = axis === "x" ? "y" : "x";
    const size = axis === "x" ? "width" : "height";
    const crossSize = axis === "x" ? "height" : "width";
    const a0 = a[axis], a1 = a[axis] + a[size], b0 = b[axis], b1 = b[axis] + b[size];
    // The line runs through where the two overlap on the other axis, else through the selection's middle.
    const lo = Math.max(a[cross], b[cross]);
    const hi = Math.min(a[cross] + a[crossSize], b[cross] + b[crossSize]);
    const at = hi > lo ? (lo + hi) / 2 : a[cross] + a[crossSize] / 2;
    const add = (from: number, to: number) => {
      const length = Math.abs(to - from);
      if (Math.round(length) < 1) return;
      const start = Math.min(from, to);
      out.push({ axis, x: axis === "x" ? start : at, y: axis === "x" ? at : start, length, value: Math.round(length) });
    };
    if (a1 <= b0) add(a1, b0);
    else if (b1 <= a0) add(b1, a0);
    else {
      add(a0, b0);
      add(a1, b1);
    }
  }
  return out;
}

/**
 * Inline declarations that move a layer by (dx, dy) without changing the
 * layout around it: a layer in normal flow becomes `relative` and is offset;
 * a positioned one has its own left/top shifted. The same rule as nudging
 * with the arrow keys.
 */
export function offsetDeclarations(
  computed: { position: string; left: number; top: number },
  delta: Point,
): Record<string, string> {
  const flow = computed.position === "static" || !computed.position;
  const round = (v: number) => Math.round(v * 100) / 100;
  return {
    ...(flow ? { position: "relative" } : {}),
    left: `${round((flow ? 0 : computed.left) + delta.x)}px`,
    top: `${round((flow ? 0 : computed.top) + delta.y)}px`,
  };
}

/**
 * What moves when a layer moves: the layer itself, or for a group (which has
 * no box of its own) the layers inside it, however deep the groups go.
 * `read` measures layers in their board's frame.
 */
export async function movableLayers(
  read: (ids: string[]) => Promise<Record<string, LayerGeometry | null>>,
  nodeIds: readonly string[],
): Promise<{ geometry: Record<string, LayerGeometry | null>; moves: Record<string, string[]> }> {
  const geometry: Record<string, LayerGeometry | null> = { ...(await read([...nodeIds])) };
  const moves: Record<string, string[]> = {};
  for (const id of nodeIds) {
    let targets = [id];
    for (let depth = 0; depth < 6 && targets.some((t) => geometry[t]?.contents); depth++) {
      const inner = targets.flatMap((t) => (geometry[t]?.contents ? geometry[t]!.kids : []));
      Object.assign(geometry, await read(inner));
      targets = targets.flatMap((t) => (geometry[t]?.contents ? geometry[t]!.kids : [t]));
    }
    moves[id] = targets.filter((t) => geometry[t] && !geometry[t]!.contents);
  }
  return { geometry, moves };
}
