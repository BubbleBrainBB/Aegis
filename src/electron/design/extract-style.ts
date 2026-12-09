import { nativeImage } from "electron";
import { lstatSync, readFileSync } from "fs";
import { extname, isAbsolute } from "path";
import { assertSafeRasterDimensions } from "./images";

/**
 * Offline reference-image style extractor (`design_extract_style`):
 * Samples pixels from any local PNG/JPEG screenshot or registered raster asset
 * via Electron `nativeImage`, computing:
 *   - Light/dark tone & ground color (from perimeter bands)
 *   - Surface, primary ink, muted ink, and 1–2 chromatic accents (hex + OKLCH)
 *   - Visual density estimate (airy / balanced / dense) from interior opaque edge energy
 *   - Ready-to-paste `:root` CSS custom properties block
 *
 * 100% offline, zero external API calls, zero API keys.
 */

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const ALLOWED_EXTS = new Set([".png", ".jpg", ".jpeg"]);
const SAMPLE_MAX_DIM = 160;
const THUMB_MAX_WIDTH = 360;
const THUMB_MAX_HEIGHT = 640;

export interface ExtractedSwatch {
  hex: string;
  oklch: string;
  l: number;
  c: number;
  h: number;
}

export interface ExtractedReferenceStyle {
  width: number;
  height: number;
  orientation: "landscape" | "portrait" | "square";
  tone: "light" | "dark";
  density: "airy" | "balanced" | "dense";
  edgeEnergy: number;
  ground: ExtractedSwatch;
  surface: ExtractedSwatch;
  ink: ExtractedSwatch;
  inkMuted: ExtractedSwatch;
  accents: ExtractedSwatch[];
  rootCss: string;
  thumbBase64: string;
}

type Rgb = [number, number, number];

function clamp255(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function rgbToHex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map((v) => clamp255(v).toString(16).padStart(2, "0")).join("")}`;
}

function srgbToLinear(v: number): number {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function relLuminance([r, g, b]: Rgb): number {
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relLuminance(a);
  const lb = relLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Exact sRGB → OKLab → OKLCH conversion (Björn Ottosson). */
export function rgbToOklch([r, g, b]: Rgb): { l: number; c: number; h: number } {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);
  const l_ = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m_ = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s_ = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const L = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_;
  const a = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_;
  const bv = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_;
  const C = Math.hypot(a, bv);
  const H = C < 1e-4 ? 0 : ((Math.atan2(bv, a) * 180) / Math.PI + 360) % 360;
  return { l: Math.max(0, Math.min(1, L)), c: C, h: H };
}

function makeSwatch(rgb: Rgb): ExtractedSwatch {
  const { l, c, h } = rgbToOklch(rgb);
  return {
    hex: rgbToHex(rgb),
    oklch: `oklch(${l.toFixed(3)} ${c.toFixed(3)} ${Math.round(h)})`,
    l: Number(l.toFixed(3)),
    c: Number(c.toFixed(3)),
    h: Math.round(h),
  };
}

function oklabDist(a: Rgb, b: Rgb): number {
  const oa = rgbToOklch(a);
  const ob = rgbToOklch(b);
  const ha = (oa.h * Math.PI) / 180;
  const hb = (ob.h * Math.PI) / 180;
  const da = oa.c * Math.cos(ha) - ob.c * Math.cos(hb);
  const db = oa.c * Math.sin(ha) - ob.c * Math.sin(hb);
  return Math.hypot(oa.l - ob.l, da, db);
}

interface ColorCluster {
  rgb: Rgb;
  count: number;
  oklch: { l: number; c: number; h: number };
}

function quantizeBuckets(pixels: Rgb[]): ColorCluster[] {
  const step = 12;
  const map = new Map<string, { r: number; g: number; b: number; count: number }>();
  for (const [r, g, b] of pixels) {
    const key = `${Math.floor(r / step)},${Math.floor(g / step)},${Math.floor(b / step)}`;
    const cur = map.get(key);
    if (cur) {
      cur.r += r;
      cur.g += g;
      cur.b += b;
      cur.count++;
    } else {
      map.set(key, { r, g, b, count: 1 });
    }
  }
  const clusters: ColorCluster[] = [];
  for (const b of map.values()) {
    const rgb: Rgb = [Math.round(b.r / b.count), Math.round(b.g / b.count), Math.round(b.b / b.count)];
    clusters.push({ rgb, count: b.count, oklch: rgbToOklch(rgb) });
  }
  clusters.sort((a, b) => b.count - a.count);
  return clusters;
}

function blendRgb(a: Rgb, b: Rgb, t: number): Rgb {
  return [
    clamp255(a[0] + (b[0] - a[0]) * t),
    clamp255(a[1] + (b[1] - a[1]) * t),
    clamp255(a[2] + (b[2] - a[2]) * t),
  ];
}

/** Extract dominant palette, tone, density and `:root` tokens from raw PNG/JPEG bytes. */
export function extractStyleFromImageBytes(bytes: Buffer): ExtractedReferenceStyle {
  if (bytes.byteLength > MAX_FILE_BYTES) throw new Error("Reference image exceeds 25 MB limit.");
  assertSafeRasterDimensions(bytes);
  const img = nativeImage.createFromBuffer(bytes);
  if (img.isEmpty()) throw new Error("Reference image could not be decoded (supported formats: PNG and JPEG).");
  const origSize = img.getSize();
  if (origSize.width <= 0 || origSize.height <= 0) throw new Error("Reference image has invalid dimensions.");

  const ratio = origSize.width / origSize.height;
  const orientation = ratio > 1.15 ? "landscape" : ratio < 0.85 ? "portrait" : "square";

  const scale = Math.min(1, SAMPLE_MAX_DIM / Math.max(origSize.width, origSize.height));
  const targetW = Math.max(1, Math.round(origSize.width * scale));
  const targetH = Math.max(1, Math.round(origSize.height * scale));
  const sampled = scale < 1 ? img.resize({ width: targetW, height: targetH, quality: "good" }) : img;
  const { width: sw, height: sh } = sampled.getSize();
  const bitmap = sampled.toBitmap({ scaleFactor: 1 }); // Premultiplied BGRA in Electron
  if (sw <= 0 || sh <= 0 || bitmap.length < sw * sh * 4) {
    throw new Error("Reference image pixel buffer could not be read.");
  }

  const opaquePixels: Rgb[] = [];
  const opaqueBorder: Rgb[] = [];
  const fallbackPixels: Rgb[] = [];
  const fallbackBorder: Rgb[] = [];
  const lumaGrid = new Float32Array(sw * sh);
  const opaqueMask = new Uint8Array(sw * sh);
  const bx = Math.max(1, Math.round(sw * 0.06));
  const by = Math.max(1, Math.round(sh * 0.06));

  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const idx = (y * sw + x) * 4;
      const pb = bitmap[idx];
      const pg = bitmap[idx + 1];
      const pr = bitmap[idx + 2];
      const a = bitmap[idx + 3];
      if (a < 32) continue;
      // Un-premultiply Electron BGRA channels when alpha < 255 so translucent light pixels stay light.
      const r = a < 255 ? clamp255((pr * 255) / a) : pr;
      const g = a < 255 ? clamp255((pg * 255) / a) : pg;
      const b = a < 255 ? clamp255((pb * 255) / a) : pb;
      const rgb: Rgb = [r, g, b];
      const isBorder = x < bx || x >= sw - bx || y < by || y >= sh - by;
      fallbackPixels.push(rgb);
      if (isBorder) fallbackBorder.push(rgb);
      if (a >= 200) {
        opaquePixels.push(rgb);
        if (isBorder) opaqueBorder.push(rgb);
        opaqueMask[y * sw + x] = 1;
        lumaGrid[y * sw + x] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      }
    }
  }
  const allPixels = opaquePixels.length > 0 ? opaquePixels : fallbackPixels;
  const borderPixels = opaqueBorder.length > 0 ? opaqueBorder : fallbackBorder;
  if (!allPixels.length) throw new Error("Reference image has no visible opaque pixels.");

  // Edge density metric over interior opaque neighborhoods only (unaffected by transparency).
  let edgeHits = 0;
  let edgeSamples = 0;
  for (let y = 1; y < sh - 1; y++) {
    for (let x = 1; x < sw - 1; x++) {
      const p = y * sw + x;
      if (!opaqueMask[p] || !opaqueMask[p - 1] || !opaqueMask[p + 1] || !opaqueMask[p - sw] || !opaqueMask[p + sw]) continue;
      const gx = Math.abs(lumaGrid[p + 1] - lumaGrid[p - 1]);
      const gy = Math.abs(lumaGrid[p + sw] - lumaGrid[p - sw]);
      if (gx + gy > 24) edgeHits++;
      edgeSamples++;
    }
  }
  const edgeEnergy = edgeSamples > 0 ? Number((edgeHits / edgeSamples).toFixed(3)) : 0;
  const density: "airy" | "balanced" | "dense" =
    edgeEnergy < 0.12 ? "airy" : edgeEnergy < 0.26 ? "balanced" : "dense";

  const borderClusters = quantizeBuckets(borderPixels.length ? borderPixels : allPixels);
  const globalClusters = quantizeBuckets(allPixels);

  // Ground: dominant perimeter color.
  const groundRgb = borderClusters[0].rgb;
  const lightFallback: Rgb = [244, 246, 250];
  const darkFallback: Rgb = [24, 26, 30];
  const tone: "light" | "dark" = contrastRatio(lightFallback, groundRgb) > contrastRatio(darkFallback, groundRgb) ? "dark" : "light";

  // Surface: secondary neutral cluster distinct from ground, or subtle tint offset.
  const surfaceCluster = globalClusters.find(
    (c) => c.oklch.c < 0.06 && oklabDist(c.rgb, groundRgb) >= 0.03 && oklabDist(c.rgb, groundRgb) <= 0.22,
  );
  const surfaceRgb: Rgb = surfaceCluster
    ? surfaceCluster.rgb
    : tone === "dark"
      ? blendRgb(groundRgb, [255, 255, 255], 0.07)
      : blendRgb(groundRgb, [0, 0, 0], 0.04);

  // Ink: highest-contrast neutral cluster >= 7:1 against ground, or guaranteed higher-contrast fallback.
  const inkCandidate = globalClusters.find(
    (c) => c.oklch.c < 0.05 && contrastRatio(c.rgb, groundRgb) >= 7.0,
  );
  const inkRgb: Rgb = inkCandidate ? inkCandidate.rgb : tone === "dark" ? lightFallback : darkFallback;

  // Muted ink: blend toward ground while staying >= 4.6:1 WCAG AA accessible.
  let mutedRgb: Rgb = blendRgb(inkRgb, groundRgb, 0.36);
  if (contrastRatio(mutedRgb, groundRgb) < 4.6) {
    mutedRgb = blendRgb(inkRgb, groundRgb, 0.2);
  }
  if (contrastRatio(mutedRgb, groundRgb) < 4.5) {
    mutedRgb = inkRgb;
  }

  // Accents: top 1–2 chromatic clusters with meaningful area and hue separation.
  const minAccentCount = Math.max(4, Math.floor(allPixels.length * 0.0025));
  const chromatic = globalClusters
    .filter((c) => c.count >= minAccentCount && c.oklch.c >= 0.065 && oklabDist(c.rgb, groundRgb) >= 0.1)
    .sort((a, b) => b.oklch.c * Math.sqrt(b.count) - a.oklch.c * Math.sqrt(a.count));

  const accentRgbs: Rgb[] = [];
  for (const c of chromatic) {
    if (accentRgbs.every((prev) => oklabDist(prev, c.rgb) >= 0.14)) {
      accentRgbs.push(c.rgb);
      if (accentRgbs.length >= 2) break;
    }
  }

  const ground = makeSwatch(groundRgb);
  const surface = makeSwatch(surfaceRgb);
  const ink = makeSwatch(inkRgb);
  const inkMuted = makeSwatch(mutedRgb);
  const accents = accentRgbs.map(makeSwatch);
  const lineHex = rgbToHex(blendRgb(groundRgb, inkRgb, tone === "dark" ? 0.14 : 0.12));

  const rootLines = [
    `:root {`,
    `  --bg: ${ground.hex}; /* ${ground.oklch} */`,
    `  --surface: ${surface.hex}; /* ${surface.oklch} */`,
    `  --ink: ${ink.hex}; /* ${ink.oklch} */`,
    `  --ink-muted: ${inkMuted.hex}; /* ${inkMuted.oklch} */`,
    `  --line: ${lineHex};`,
    ...(accents[0] ? [`  --accent: ${accents[0].hex}; /* ${accents[0].oklch} */`] : []),
    ...(accents[1] ? [`  --accent-2: ${accents[1].hex}; /* ${accents[1].oklch} */`] : []),
    `}`,
  ];

  const thumbScale = Math.min(1, THUMB_MAX_WIDTH / origSize.width, THUMB_MAX_HEIGHT / origSize.height);
  const thumbImg = thumbScale < 1
    ? img.resize({ width: Math.max(1, Math.round(origSize.width * thumbScale)), height: Math.max(1, Math.round(origSize.height * thumbScale)), quality: "better" })
    : img;
  const thumbJpeg = thumbImg.toJPEG(74);
  const thumbBase64 = thumbJpeg.byteLength > 0 ? thumbJpeg.toString("base64") : "";

  return {
    width: origSize.width,
    height: origSize.height,
    orientation,
    tone,
    density,
    edgeEnergy,
    ground,
    surface,
    ink,
    inkMuted,
    accents,
    rootCss: rootLines.join("\n"),
    thumbBase64,
  };
}

/** Read a local PNG/JPEG reference image file safely (no symlinks) and extract its visual style tokens. */
export function extractStyleFromFile(filePath: string): ExtractedReferenceStyle {
  const trimmed = filePath.trim();
  if (!trimmed || !isAbsolute(trimmed)) {
    throw new Error("Pass an absolute local image file path (.png, .jpg, .jpeg).");
  }
  const ext = extname(trimmed).toLowerCase();
  if (!ALLOWED_EXTS.has(ext)) {
    throw new Error(`Unsupported reference image type "${ext}". Use .png or .jpg/.jpeg.`);
  }
  const st = lstatSync(trimmed);
  if (!st.isFile() || st.isSymbolicLink()) throw new Error("Reference path is not a regular image file.");
  if (st.size > MAX_FILE_BYTES) throw new Error("Reference image exceeds 25 MB limit.");
  const bytes = readFileSync(trimmed);
  return extractStyleFromImageBytes(bytes);
}
