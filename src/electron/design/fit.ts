/**
 * Automatic board sizing (`fitToContent`) measured in Electron's isolated
 * Chromium window:
 * - "height": fits board height to its rendered content at its width, handling
 *   vh-dependent layouts via secant iteration and refusing designs that grow
 *   unboundedly with viewport height (e.g. a 100vh hero with content below).
 * - "width": hugs intrinsic content width (never wider than starting width),
 *   for standalone cards/components.
 * - "both": hugs width, settles height, and re-checks agreement.
 */

export const FIT_AXES = ["height", "width", "both"] as const;
export type FitAxes = (typeof FIT_AXES)[number];

/** Matches repository.ts board size bounds [100, 4096]. */
export const FIT_MIN = 100;
export const FIT_MAX = 4096;

const MAX_MEASURES = 8;
const STEEPEST_FIT = 0.6;
const BOTH_PASSES = 3;

export interface ContentExtent {
  /** Painted bottom extent of visible content (max of layout scrollHeight and element bottoms). */
  painted: number;
  /** Raw max element bottom + body padding-bottom, without viewport scrollHeight floor. */
  contentBottom?: number;
  /** Document scrollHeight. */
  flow: number;
  /** True when the layout is a fixed app shell with internal scrolling. */
  shell: boolean;
  /** Count of child boxes overflowing the viewport height. */
  spills: number;
}

export interface ContentProbe {
  height(width: number, viewportHeight: number): Promise<ContentExtent>;
  width(maxWidth: number, viewportHeight: number): Promise<number>;
  overflow(width: number, height: number): Promise<{ width: number; height: number }>;
}

export type HeightMeasure = (viewportHeight: number) => Promise<ContentExtent>;
export type SettledHeight = { kind: "fits"; height: number } | { kind: "outgrows" };

const clampPx = (n: number) => Math.max(FIT_MIN, Math.min(FIT_MAX, Math.ceil(n)));

interface ProbePoint {
  at: number;
  content: number;
}

function secantStep(a: ProbePoint, b: ProbePoint): number | undefined {
  if (b.at === a.at) return undefined;
  const slope = (b.content - a.content) / (b.at - a.at);
  if (!Number.isFinite(slope) || slope >= 1) return undefined;
  return Math.ceil((b.content - slope * b.at) / (1 - slope));
}

/**
 * Pure height settlement solver (unit-testable without Electron).
 * Iteratively finds the height h where content(h) fits within h, while guarding
 * against viewport-dependent layouts (e.g. 100vh + footer) that grow endlessly.
 */
export async function settleHeight(start: number, measure: HeightMeasure): Promise<SettledHeight> {
  const from = clampPx(start);
  const probe = async (at: number): Promise<ProbePoint> => ({
    at,
    content: Math.round((await measure(at)).painted),
  });

  const opening = await measure(from);
  if (opening.shell) return { kind: "fits", height: from };

  let point: ProbePoint = { at: from, content: Math.round(opening.painted) };
  if (point.content === from) {
    // Distinguish a min-height:100vh wrapper around short content from a true viewport-tall screen.
    const tiny = await measure(FIT_MIN);
    if (tiny.contentBottom !== undefined && tiny.contentBottom <= FIT_MIN && from > FIT_MIN && tiny.spills === 0) {
      return { kind: "fits", height: FIT_MIN };
    }
    const floor = clampPx(tiny.painted);
    if (!(floor > FIT_MIN && floor < from && clampPx(tiny.flow) >= floor)) {
      return { kind: "fits", height: from };
    }
    const atFloor = await measure(floor);
    if (atFloor.spills > opening.spills) return { kind: "fits", height: from };
    point = { at: floor, content: Math.round(atFloor.painted) };
    if (point.content === floor) return { kind: "fits", height: floor };
  }

  let previous: ProbePoint | undefined;
  for (let measures = 2; measures < MAX_MEASURES; measures++) {
    const step = previous ? secantStep(previous, point) : undefined;
    const next = clampPx(step !== undefined && step !== point.at ? step : point.content);
    const reached = await probe(next);
    const holds =
      (reached.content <= next && next - reached.content <= 2) ||
      (next === FIT_MAX && reached.content > next) ||
      (next === FIT_MIN && reached.content <= FIT_MIN);
    if (holds) {
      const span = Math.max(100, Math.round(next / 4));
      const belowAt = Math.max(FIT_MIN, next - span);
      if (reached.at > belowAt) {
        const below = await probe(belowAt);
        const slope = (reached.content - below.content) / (reached.at - below.at);
        if (slope > STEEPEST_FIT) return { kind: "outgrows" };
      }
      return { kind: "fits", height: clampPx(reached.content) };
    }
    previous = point;
    point = reached;
  }
  return { kind: "outgrows" };
}

async function hugWidth(probe: ContentProbe, fromWidth: number, height: number): Promise<number> {
  let width = Math.min(clampPx(fromWidth), clampPx(await probe.width(fromWidth, height)));
  for (let i = 0; i < 6; i++) {
    const extra = (await probe.overflow(width, height)).width;
    if (extra <= 1) return width;
    if (width >= fromWidth) break;
    width = Math.min(clampPx(fromWidth), width + extra);
  }
  return clampPx(fromWidth);
}

async function fitScrollableHeight(probe: ContentProbe, width: number, proposal: number): Promise<number> {
  const extra = (await probe.overflow(width, proposal)).height;
  if (extra <= 1) return proposal;
  let low = proposal;
  let high = Math.min(proposal + extra, FIT_MAX);
  while (high === low || (await probe.overflow(width, high)).height > 1) {
    if (high >= FIT_MAX) return FIT_MAX;
    low = high;
    high = Math.min(high * 2, FIT_MAX);
  }
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if ((await probe.overflow(width, mid)).height > 1) low = mid;
    else high = mid;
  }
  return high;
}

export type FitSolveResult =
  | { ok: true; width: number; height: number; note: string }
  | { ok: false; error: string };

const OUTGROWS_MSG =
  "fitToContent: this board grows with its viewport height (e.g. a 100vh hero with content below). Set an explicit height or use px instead of vh.";

/** Solve fitted dimensions using a live Chromium ContentProbe. */
export async function solveFitSize(
  from: { width: number; height: number },
  axes: FitAxes,
  probe: ContentProbe,
): Promise<FitSolveResult> {
  const fitW = axes !== "height";
  const fitH = axes !== "width";

  let width = fitW ? await hugWidth(probe, from.width, from.height) : clampPx(from.width);
  if (!fitH) {
    return {
      ok: true,
      width,
      height: clampPx(from.height),
      note: `fitToContent: fitted width to ${width}px.`,
    };
  }

  let height = clampPx(from.height);
  for (let pass = 0; pass < BOTH_PASSES; pass++) {
    const settled = await settleHeight(height, (vh) => probe.height(width, vh));
    if (settled.kind !== "fits") return { ok: false, error: OUTGROWS_MSG };
    height = await fitScrollableHeight(probe, width, settled.height);
    if (!fitW) {
      const capped = height >= FIT_MAX;
      return {
        ok: true,
        width,
        height,
        note: capped
          ? `fitToContent: content reaches the ${FIT_MAX}px board height limit; sized to ${width}×${height}px.`
          : `fitToContent: fitted height to ${height}px (${width}×${height}px).`,
      };
    }
    const rehugged = await hugWidth(probe, from.width, height);
    if (rehugged === width) {
      return {
        ok: true,
        width,
        height,
        note: `fitToContent: fitted board to ${width}×${height}px.`,
      };
    }
    width = rehugged;
  }
  return {
    ok: false,
    error: "fitToContent: width and height depend on each other; pass width or height and fit only the other axis.",
  };
}

/** Browser-side measurement script evaluated in the isolated capture world. */
export const MEASURE_EXTENT_SCRIPT = `(() => {
  const vh = window.innerHeight;
  const doc = document.documentElement;
  const body = document.body;
  const flow = Math.max(doc.scrollHeight, body ? body.scrollHeight : 0);
  let maxBottom = 0;
  let spills = 0;
  let shell = false;
  if (body) {
    const bs = getComputedStyle(body);
    const padBottom = parseFloat(bs.paddingBottom) || 0;
    const isFixedShell = (bs.overflowY === 'hidden' || bs.overflowY === 'clip') && flow <= vh + 2;
    const all = body.querySelectorAll('*');
    for (let i = 0; i < all.length && i < 1200; i++) {
      const el = all[i];
      const s = getComputedStyle(el);
      if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      if (isFixedShell && (s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 4) {
        shell = true;
      }
      if (r.bottom > maxBottom) maxBottom = r.bottom;
      if (r.bottom > vh + 2) spills++;
    }
    const contentBottom = Math.ceil(maxBottom + padBottom);
    const painted = Math.max(flow, contentBottom);
    return { painted, contentBottom, flow, shell, spills };
  }
  return { painted: flow, contentBottom: flow, flow, shell: false, spills: 0 };
})()`;

export const MEASURE_INTRINSIC_WIDTH_SCRIPT = `(() => {
  const body = document.body;
  if (!body) return document.documentElement.scrollWidth;
  const prevW = body.style.width;
  const prevDisplay = body.style.display;
  body.style.display = 'inline-block';
  body.style.width = 'max-content';
  const w = Math.ceil(body.getBoundingClientRect().width);
  body.style.width = prevW;
  body.style.display = prevDisplay;
  return w || document.documentElement.scrollWidth;
})()`;

export const MEASURE_OVERFLOW_SCRIPT = `(() => {
  const doc = document.documentElement;
  const body = document.body;
  const sw = Math.max(doc.scrollWidth, body ? body.scrollWidth : 0);
  const sh = Math.max(doc.scrollHeight, body ? body.scrollHeight : 0);
  return {
    width: Math.max(0, Math.ceil(sw - window.innerWidth)),
    height: Math.max(0, Math.ceil(sh - window.innerHeight)),
  };
})()`;
