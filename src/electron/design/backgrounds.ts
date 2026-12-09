import { existsSync, readFileSync } from "fs";
import { join, resolve, sep } from "path";
import { prepareDesignImage, type DesignImage } from "./images";

/**
 * Curated offline atmospheric background library for hero sections, section
 * bands and bento tiles — replacing generic two-stop CSS gradients with
 * art-directed glows, meshes, editorial grain, paper textures, geometric
 * grids and minimalist landscapes.
 */

export const BACKGROUND_TONES = ["light", "dark"] as const;
export type BackgroundTone = (typeof BACKGROUND_TONES)[number];

export const BACKGROUND_STYLES = [
  "glow",
  "mesh",
  "grain",
  "aurora",
  "texture",
  "geometric",
  "landscape",
] as const;
export type BackgroundStyle = (typeof BACKGROUND_STYLES)[number];

export const BACKGROUND_SLOTS = ["hero", "section", "card"] as const;
export type BackgroundSlot = (typeof BACKGROUND_SLOTS)[number];

export type BackgroundTextZone = "left" | "right" | "center" | "top" | "bottom" | "anywhere";

export interface BackgroundEntry {
  id: string;
  name: string;
  tone: BackgroundTone;
  style: BackgroundStyle;
  palette: string[];
  tags: string[];
  slots: BackgroundSlot[];
  textZone: BackgroundTextZone;
  description: string;
  file: string;
  thumbFile: string;
  width: number;
  height: number;
}

export interface BackgroundSearchOptions {
  tone?: BackgroundTone;
  style?: BackgroundStyle;
  slot?: BackgroundSlot;
  query?: string;
  count?: number;
}

const SAFE_ASSET_FILE = /^[a-z0-9._-]+\.(?:jpg|jpeg|png)$/i;
const STOP_WORDS = new Set(["a", "an", "the", "and", "or", "of", "for", "with", "in", "on", "to", "background", "bg"]);

const TONE_WORDS: Record<string, BackgroundTone> = {
  dark: "dark",
  black: "dark",
  obsidian: "dark",
  night: "dark",
  light: "light",
  white: "light",
  bright: "light",
  cream: "light",
  paper: "light",
};

const SLOT_WORDS: Record<string, BackgroundSlot> = {
  hero: "hero",
  section: "section",
  band: "section",
  card: "card",
  bento: "card",
  tile: "card",
};

const SYNONYMS: Record<string, string[]> = {
  silver: ["grey", "metallic", "monochrome", "slate"],
  gray: ["grey", "slate", "monochrome", "neutral"],
  grey: ["slate", "monochrome", "neutral", "mineral"],
  ivory: ["cream", "warm", "paper", "sand"],
  beige: ["sand", "warm", "paper", "cream"],
  minimal: ["clean", "calm", "subtle", "quiet"],
  subtle: ["soft", "calm", "muted", "quiet"],
  clean: ["minimal", "calm", "soft"],
  grid: ["geometric", "architectural", "lines", "blueprint"],
  lines: ["geometric", "architectural", "contour"],
  noise: ["grain", "film", "texture"],
  film: ["grain", "cinematic", "editorial"],
  linen: ["paper", "texture", "warm", "plaster"],
  stone: ["mineral", "texture", "slate"],
  forest: ["emerald", "sage", "pine", "green"],
  ocean: ["maritime", "cobalt", "indigo", "blue"],
  sunset: ["amber", "dusk", "copper", "warm"],
  tech: ["developer", "obsidian", "cobalt", "aurora"],
  saas: ["clean", "product", "modern", "minimal"],
  luxury: ["obsidian", "champagne", "silk", "editorial"],
};

let cachedCatalog: BackgroundEntry[] | null = null;
let dirOverride: string | null = null;

/** Test seam: override the backgrounds directory. */
export function setBackgroundsDir(dir: string | null) {
  dirOverride = dir;
  cachedCatalog = null;
}

function backgroundsDir(): string {
  return resolve(dirOverride ?? join(__dirname, "backgrounds"));
}

function safeAssetPath(rel: string): string | null {
  if (!SAFE_ASSET_FILE.test(rel)) return null;
  const base = backgroundsDir();
  const full = resolve(base, rel);
  if (!full.startsWith(base + sep)) return null;
  return full;
}

export function loadBackgroundCatalog(): BackgroundEntry[] {
  if (cachedCatalog) return cachedCatalog;
  const catalogPath = join(backgroundsDir(), "catalog.json");
  if (!existsSync(catalogPath)) return [];
  try {
    const parsed = JSON.parse(readFileSync(catalogPath, "utf8")) as BackgroundEntry[];
    if (!Array.isArray(parsed)) return [];
    cachedCatalog = parsed.filter((e) => e && typeof e.file === "string" && typeof e.thumbFile === "string" && safeAssetPath(e.file) && safeAssetPath(e.thumbFile));
    return cachedCatalog;
  } catch {
    return [];
  }
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9#]+/)
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w));
}

export function searchBackgrounds(opts: BackgroundSearchOptions = {}): BackgroundEntry[] {
  const all = loadBackgroundCatalog();
  if (!all.length) return [];

  const words = opts.query ? tokenize(opts.query) : [];
  const inferredTone = opts.tone ?? words.map((w) => TONE_WORDS[w]).find(Boolean);
  const inferredSlot = opts.slot ?? words.map((w) => SLOT_WORDS[w]).find(Boolean);
  const inferredStyle = opts.style ?? (words.find((w) => (BACKGROUND_STYLES as readonly string[]).includes(w)) as BackgroundStyle | undefined);

  let pool = all.filter((entry) => {
    if (inferredTone && entry.tone !== inferredTone) return false;
    if (inferredStyle && entry.style !== inferredStyle) return false;
    if (inferredSlot && !entry.slots.includes(inferredSlot)) return false;
    return true;
  });

  if (!pool.length && inferredTone) {
    pool = all.filter((e) => e.tone === inferredTone);
  }
  if (!pool.length) pool = all;

  // Default 4 thumbnails so every provider (including Bubble's 4-image batch cap) receives every thumbnail shown.
  const limit = Math.max(1, Math.min(opts.count ?? 4, 8));
  if (!words.length) return pool.slice(0, limit);

  const scored = pool.map((entry, idx) => {
    let score = 0;
    const haystack = new Set([
      entry.id.toLowerCase(),
      entry.style,
      entry.tone,
      ...entry.name.toLowerCase().split(/\s+/),
      ...entry.tags.map((t) => t.toLowerCase()),
      ...entry.slots,
    ]);
    const desc = entry.description.toLowerCase();
    for (const w of words) {
      if (haystack.has(w)) score += 10;
      else if (desc.includes(w)) score += 6;
      else if (entry.palette.some((p) => p.toLowerCase() === w)) score += 12;
      else {
        const syns = SYNONYMS[w] ?? [];
        for (const s of syns) {
          if (haystack.has(s) || desc.includes(s)) {
            score += 4;
            break;
          }
        }
      }
    }
    return { entry, score, idx };
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored.slice(0, limit).map((s) => s.entry);
}

export function getBackgroundById(id: string): BackgroundEntry | undefined {
  const key = id.trim().toLowerCase();
  return loadBackgroundCatalog().find((e) => e.id.toLowerCase() === key);
}

/** Read a background's small preview thumbnail as base64 (JPEG/PNG) for multimodal tool output. */
export function readBackgroundThumb(entry: BackgroundEntry): { mimeType: "image/jpeg" | "image/png"; data: string } | null {
  const file = safeAssetPath(entry.thumbFile);
  if (!file || !existsSync(file)) return null;
  try {
    const bytes = readFileSync(file);
    const mimeType = entry.thumbFile.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg";
    return { mimeType, data: bytes.toString("base64") };
  } catch {
    return null;
  }
}

/** Load a full-res curated background ready for `repository.addAsset`. */
export function loadBackgroundImage(entry: BackgroundEntry): DesignImage {
  const file = safeAssetPath(entry.file);
  if (!file || !existsSync(file)) {
    throw new Error(`Background asset file missing for "${entry.id}".`);
  }
  return prepareDesignImage({ path: file, name: `${entry.name} (${entry.id})` });
}

/** Ready-to-paste CSS with a directional legibility scrim matching `textZone` and `tone`. */
export function backgroundCssSnippet(entry: BackgroundEntry, assetRef: string): string {
  const baseRgb = entry.tone === "dark" ? "10, 12, 16" : "250, 249, 246";
  const scrimByZone: Record<BackgroundTextZone, string> = {
    left: `linear-gradient(90deg, rgba(${baseRgb}, 0.72) 0%, rgba(${baseRgb}, 0.36) 52%, rgba(${baseRgb}, 0.08) 100%)`,
    right: `linear-gradient(270deg, rgba(${baseRgb}, 0.72) 0%, rgba(${baseRgb}, 0.36) 52%, rgba(${baseRgb}, 0.08) 100%)`,
    top: `linear-gradient(180deg, rgba(${baseRgb}, 0.72) 0%, rgba(${baseRgb}, 0.32) 55%, rgba(${baseRgb}, 0.08) 100%)`,
    bottom: `linear-gradient(0deg, rgba(${baseRgb}, 0.74) 0%, rgba(${baseRgb}, 0.34) 55%, rgba(${baseRgb}, 0.08) 100%)`,
    center: `radial-gradient(ellipse at center, rgba(${baseRgb}, 0.56) 0%, rgba(${baseRgb}, 0.24) 65%, rgba(${baseRgb}, 0.10) 100%)`,
    anywhere: `linear-gradient(180deg, rgba(${baseRgb}, 0.16) 0%, rgba(${baseRgb}, 0.16) 100%)`,
  };
  return `background: ${scrimByZone[entry.textZone]}, url(${assetRef}) center/cover no-repeat;`;
}
