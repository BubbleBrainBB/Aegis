/**
 * Checks run on a rendered board before it is captured, so design_preview can
 * tell the agent what the screenshot alone might not: text drawn over other
 * text, content cut off by a clipping container, text spilling out of the
 * card or cover it sits in, a page that renders empty,
 * content wider or taller than the board, images that failed to load.
 *
 * Geometry finds only these kinds of defect; the agent still judges the
 * screenshot. Overflow that is clearly intended (ellipsis, line clamps,
 * scrolling regions) is not reported. Budgets keep big boards fast.
 */
export const MAX_FINDINGS_PER_KIND = 4;

/** A self-contained script for the board's page; resolves to warning strings. */
export function renderChecksScript(width: number, height: number): string {
  return `(async () => {
  await Promise.all([...document.fonts].map((f) => f.load().catch(() => null)));
  await document.fonts.ready;
  await Promise.all([...document.images].map((i) => i.decode().catch(() => null)));
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const W = ${Math.round(width)}, H = ${Math.round(height)}, MAX = ${MAX_FINDINGS_PER_KIND};
  const out = [];
  const effectiveOpacity = (el) => {
    let op = 1;
    for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
      const o = parseFloat(getComputedStyle(cur).opacity);
      if (Number.isFinite(o)) op *= o;
      if (op <= 0) return 0;
    }
    return op;
  };
  const visible = (el) => {
    const s = getComputedStyle(el);
    if (s.display === "none" || s.visibility === "hidden" || effectiveOpacity(el) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const label = (el) => {
    const text = (el.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 40);
    const name = el.getAttribute("data-aegis-layer-name") || (el.classList[0] ? el.tagName.toLowerCase() + "." + el.classList[0] : el.tagName.toLowerCase());
    return text ? name + ' "' + text + '"' : name;
  };
  const labelWithId = (el) => {
    const base = label(el);
    const nid = el.getAttribute("data-aegis-node-id");
    return nid ? base.replace(/^([^ ]+)/, "$1#" + nid) : base;
  };
  const inStarterChrome = (el) => !!el.closest('[data-aegis-starter="chrome"]');
  const root = document.body;
  const doc = document.documentElement;

  // A deck's slide: text below 24px is hard to read projected.
  if (document.querySelector("[data-aegis-deck]")) {
    const small = [...root.querySelectorAll("*")].filter((el) => visible(el) && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(el).fontSize) < 24);
    if (small.length) out.push("Slide text under 24px (" + small.slice(0, MAX).map((el) => label(el) + " " + Math.round(parseFloat(getComputedStyle(el).fontSize)) + "px").join(", ") + "): too small to read projected.");
  }

  // Empty: nothing visible with text or size.
  const any = [...root.querySelectorAll("*")].some((el) => visible(el) && (el.textContent.trim() || ["IMG", "SVG", "svg"].includes(el.tagName)));
  if (!any) out.push("The board renders empty: nothing visible is drawn.");

  // Bigger than the board.
  if (doc.scrollWidth > W + 2) out.push("Content is wider than the board (" + doc.scrollWidth + " > " + W + "px): something overflows horizontally.");
  if (doc.scrollHeight > H + 2) out.push("Content is taller than the board (" + doc.scrollHeight + " > " + H + "px): grow the board's height or tighten the layout.");

  // Images that did not load.
  const broken = [...document.images].filter((i) => !i.naturalWidth);
  if (broken.length) out.push(broken.length + " image" + (broken.length === 1 ? "" : "s") + " could not be loaded.");

  // Text elements: those with their own non-blank text.
  const texts = [];
  for (const el of root.querySelectorAll("*")) {
    if (texts.length >= 400) break;
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    if (!visible(el)) continue;
    const range = document.createRange();
    range.selectNodeContents(el);
    const r = range.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) texts.push({ el, r });
  }

  // Text drawn over other text (not nested in each other).
  let overlaps = 0;
  for (let i = 0; i < texts.length && overlaps < MAX; i++) {
    for (let j = i + 1; j < texts.length && overlaps < MAX; j++) {
      const a = texts[i], b = texts[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (w > 4 && h > 4) {
        overlaps++;
        out.push("Text overlaps: " + label(a.el) + " and " + label(b.el) + ".");
      }
    }
  }

  // Clipped: a hidden-overflow container cutting off its own text.
  let clipped = 0;
  for (const el of root.querySelectorAll("*")) {
    if (clipped >= MAX) break;
    const s = getComputedStyle(el);
    const clips = (v) => v === "hidden" || v === "clip";
    if (!clips(s.overflowX) && !clips(s.overflowY)) continue;
    if (s.textOverflow === "ellipsis" || (s.webkitLineClamp && s.webkitLineClamp !== "none")) continue;
    if (!visible(el) || !el.textContent.trim()) continue;
    const cutX = clips(s.overflowX) && el.scrollWidth > el.clientWidth + 1;
    const cutY = clips(s.overflowY) && el.scrollHeight > el.clientHeight + 1;
    if (!cutX && !cutY) continue;
    const box = el.getBoundingClientRect();
    const lost = texts.some((t) => el.contains(t.el) && (t.r.right > box.right + 1 || t.r.bottom > box.bottom + 1 || t.r.left < box.left - 1 || t.r.top < box.top - 1));
    if (!lost) continue;
    clipped++;
    out.push("Text is cut off inside " + label(el) + " (overflow is hidden).");
  }

  // Spilled: text running past the filled or outlined box it sits in (a card,
  // a cover, a button) where nothing clips it, so it reads as broken.
  const boxed = (el) => {
    const s = getComputedStyle(el);
    const paint = (c) => c && c !== "transparent" && !/rgba\\([^)]*,\\s*0\\)$/.test(c);
    return paint(s.backgroundColor) || s.backgroundImage !== "none" || ["Top", "Right", "Bottom", "Left"].some((side) => parseFloat(s["border" + side + "Width"]) > 0 && paint(s["border" + side + "Color"]));
  };
  let spilled = 0;
  for (const t of texts) {
    if (spilled >= MAX) break;
    let box = t.el;
    while (box && box !== root && box !== doc && !boxed(box)) box = box.parentElement;
    if (!box || box === root || box === doc) continue;
    const s = getComputedStyle(box);
    if (s.overflowX !== "visible" || s.overflowY !== "visible") continue; // clipping is checked above
    const b = box.getBoundingClientRect();
    const past = Math.max(t.r.right - b.right, b.left - t.r.left, t.r.bottom - b.bottom, b.top - t.r.top);
    if (past <= 2) continue;
    spilled++;
    out.push("Text spills out of its box: " + label(t.el) + " runs " + Math.round(past) + "px past " + label(box).replace(/ ".*$/, "") + ". Make the box grow with its text, or shorten or shrink the text.");
  }

  // Image aspect-ratio distortion: stretched or squashed raster photos without object-fit.
  let distorted = 0;
  for (const img of document.images) {
    if (distorted >= MAX) break;
    if (!img.naturalWidth || !img.naturalHeight || !visible(img) || inStarterChrome(img)) continue;
    const s = getComputedStyle(img);
    if (["cover", "contain", "scale-down", "none"].includes(s.objectFit)) continue;
    const r = img.getBoundingClientRect();
    if (r.width < 32 || r.height < 32) continue;
    const nat = img.naturalWidth / img.naturalHeight;
    const ren = r.width / r.height;
    const ratio = Math.max(nat / ren, ren / nat);
    if (ratio <= 1.35) continue;
    distorted++;
    out.push("Distorted image aspect ratio (" + ratio.toFixed(1) + "x): " + labelWithId(img) + " renders at " + Math.round(r.width) + "×" + Math.round(r.height) + " vs natural " + img.naturalWidth + "×" + img.naturalHeight + ". Add object-fit: cover.");
  }

  // WCAG 2.1 contrast on solid surfaces (supports oklch/color()/rgba via 1x1 canvas; skips background-image/gradients/media).
  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = 1;
  colorCanvas.height = 1;
  const colorCtx = colorCanvas.getContext("2d", { willReadFrequently: true });
  const colorCache = new Map();
  const parseColor = (raw) => {
    if (!raw || raw === "transparent") return [0, 0, 0, 0];
    if (colorCache.has(raw)) return colorCache.get(raw);
    const m = /^rgba?\\(\\s*(\\d+(?:\\.\\d+)?)\\s*,\\s*(\\d+(?:\\.\\d+)?)\\s*,\\s*(\\d+(?:\\.\\d+)?)(?:\\s*,\\s*(\\d+(?:\\.\\d+)?))?\\s*\\)$/i.exec(raw);
    if (m) {
      const val = [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
      colorCache.set(raw, val);
      return val;
    }
    if (!colorCtx) return null;
    try {
      colorCtx.clearRect(0, 0, 1, 1);
      colorCtx.fillStyle = "rgba(0,0,0,0)";
      colorCtx.fillStyle = raw;
      colorCtx.fillRect(0, 0, 1, 1);
      const d = colorCtx.getImageData(0, 0, 1, 1).data;
      const val = [d[0], d[1], d[2], d[3] / 255];
      colorCache.set(raw, val);
      return val;
    } catch {
      colorCache.set(raw, null);
      return null;
    }
  };
  const blend = (top, bottom) => {
    const a = top[3] + bottom[3] * (1 - top[3]);
    if (a <= 0) return [255, 255, 255, 0];
    return [
      (top[0] * top[3] + bottom[0] * bottom[3] * (1 - top[3])) / a,
      (top[1] * top[3] + bottom[1] * bottom[3] * (1 - top[3])) / a,
      (top[2] * top[3] + bottom[2] * bottom[3] * (1 - top[3])) / a,
      a,
    ];
  };
  const relLum = ([r, g, b]) => {
    const f = (c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const contrastRatio = (c1, c2) => {
    const l1 = relLum(c1), l2 = relLum(c2);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  const toHex = ([r, g, b]) => "#" + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
  const mediaRects = [...root.querySelectorAll("img, svg, canvas, video")].filter(visible).map((m) => m.getBoundingClientRect());
  const overlapsMedia = (r) => mediaRects.some((m) => Math.min(r.right, m.right) - Math.max(r.left, m.left) > 4 && Math.min(r.bottom, m.bottom) - Math.max(r.top, m.top) > 4);

  let lowContrast = 0;
  let tinyText = 0;
  for (const t of texts) {
    if (inStarterChrome(t.el)) continue;
    const s = getComputedStyle(t.el);
    const fontSize = parseFloat(s.fontSize) || 14;
    const textLen = (t.el.textContent || "").replace(/\\s+/g, " ").trim().length;
    if (tinyText < MAX && fontSize < 11 && textLen >= 16) {
      tinyText++;
      out.push("Text too small (" + Math.round(fontSize) + "px): " + labelWithId(t.el) + ". Use at least 12px for body/caption readability.");
    }
    if (lowContrast >= MAX) continue;
    const fgRaw = parseColor(s.color);
    if (!fgRaw || fgRaw[3] < 0.05) continue;
    if (overlapsMedia(t.r)) continue;
    const chain = [];
    let indeterminate = false;
    for (let cur = t.el; cur && cur.nodeType === 1; cur = cur.parentElement) {
      const cs = getComputedStyle(cur);
      if (cs.backgroundImage && cs.backgroundImage !== "none") { indeterminate = true; break; }
      const rawBg = cs.backgroundColor;
      const bgParsed = parseColor(rawBg);
      if (bgParsed === null) { indeterminate = true; break; }
      const op = Number.isFinite(parseFloat(cs.opacity)) ? Math.max(0, Math.min(1, parseFloat(cs.opacity))) : 1;
      chain.push({ bg: bgParsed, op });
      if (bgParsed[3] >= 0.999 && op >= 0.999) break;
    }
    if (indeterminate) continue;
    // Composite from outermost ancestor inward, applying each element's opacity to its subtree.
    let bg = [255, 255, 255, 1];
    let textOpacity = 1;
    for (let i = chain.length - 1; i >= 0; i--) {
      const { bg: layerBg, op } = chain[i];
      if (layerBg[3] > 0) bg = blend([layerBg[0], layerBg[1], layerBg[2], layerBg[3] * op], bg);
      textOpacity *= op;
    }
    const effectiveFg = blend([fgRaw[0], fgRaw[1], fgRaw[2], fgRaw[3] * textOpacity], bg);
    const weight = parseInt(s.fontWeight, 10) || 400;
    const isLarge = fontSize >= 24 || (fontSize >= 18.66 && weight >= 700);
    const minRatio = isLarge ? 3.0 : 4.5;
    const ratio = contrastRatio(effectiveFg, bg);
    if (ratio < minRatio) {
      lowContrast++;
      out.push("Low contrast (" + ratio.toFixed(1) + ":1, needs " + minRatio.toFixed(1) + ":1): " + labelWithId(t.el) + " [" + toHex(effectiveFg) + " on " + toHex(bg) + "].");
    }
  }

  // Mobile tap target size check (boards <= 480px wide; skip inline prose links).
  if (W <= 480) {
    let tinyTargets = 0;
    for (const el of root.querySelectorAll('button, a[href], input:not([type="hidden"]), select, [role="button"], [data-aegis-goto]')) {
      if (tinyTargets >= MAX) break;
      if (!visible(el) || inStarterChrome(el)) continue;
      if (el.tagName === "A" && getComputedStyle(el).display === "inline") continue;
      const r = el.getBoundingClientRect();
      if (r.width >= 32 && r.height >= 32) continue;
      tinyTargets++;
      out.push("Small mobile tap target (" + Math.round(r.width) + "×" + Math.round(r.height) + "px): " + labelWithId(el) + ". Aim for at least 40×40px on mobile.");
    }
  }
  return out;
})()`;
}
