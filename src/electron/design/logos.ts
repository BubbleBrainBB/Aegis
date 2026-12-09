import { createHash, randomBytes } from "crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "fs";
import { join } from "path";
import { app, nativeImage } from "electron";
import { parseFragment, serialize, type DefaultTreeAdapterMap } from "parse5";
import { prepareDesignImage, type DesignImage } from "./images";

/**
 * Keyless real brand logo pipeline for the Aegis Design Canvas:
 * 1. Primary: Iconify open-source vector collections (`logos` full-color and
 *    `simple-icons` monochrome, recolorable via `#rrggbb`).
 * 2. Fallback: DuckDuckGo domain favicon converted to PNG (for small <=32px marks).
 *
 * Every fetched SVG passes through a strict parse5 DOM allowlist sanitizer,
 * bounded streaming fetch (no OOM on chunked responses), atomic disk + LRU
 * cache, and `repository.addAsset` as `aegis-asset:img_...`.
 */

const ICONIFY_ORIGIN = "https://api.iconify.design";
const DDG_ICON_ORIGIN = "https://icons.duckduckgo.com/ip3";
const FETCH_TIMEOUT_MS = 8_000;
const MAX_FETCH_BYTES = 1_000_000;
const SEARCH_CACHE_TTL_MS = 60 * 60_000;
const SEARCH_CACHE_MAX = 500;
const ASSET_MEM_CACHE_MAX = 200;

const ALLOWED_SVG_TAGS = new Set([
  "svg", "g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon",
  "defs", "lineargradient", "radialgradient", "stop", "clippath", "mask",
  "title", "desc", "use", "symbol",
]);

const ALLOWED_SVG_ATTRS = new Set([
  "xmlns", "xmlns:xlink", "viewbox", "width", "height",
  "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "fx", "fy",
  "d", "points", "fill", "fill-rule", "fill-opacity",
  "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-miterlimit",
  "stroke-dasharray", "stroke-dashoffset", "stroke-opacity",
  "opacity", "transform", "gradientunits", "gradienttransform", "spreadmethod",
  "offset", "stop-color", "stop-opacity", "clip-path", "clip-rule", "mask",
  "preserveaspectratio", "id", "class", "role", "aria-label", "aria-hidden",
  "focusable", "style", "href", "xlink:href", "version",
]);

const SAFE_FRAGMENT_REF = /^#[a-zA-Z][a-zA-Z0-9_-]*$/;
const SAFE_DNS_DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;

export interface LogoCandidate {
  id: string;
  source: "vector-color" | "vector-mono" | "favicon";
  label: string;
}

export interface FetchedLogo {
  id: string;
  source: "vector-color" | "vector-mono" | "favicon";
  image: DesignImage;
  note: string;
}

type FetchFn = typeof fetch;
let fetchImpl: FetchFn = (input, init) => fetch(input, init);
let cacheDirOverride: string | null = null;

/** Test seam: replace network fetch and disk cache directory. */
export function setLogoTestHooks(hooks: { fetch?: FetchFn | null; cacheDir?: string | null }) {
  fetchImpl = hooks.fetch ?? ((input, init) => fetch(input, init));
  cacheDirOverride = hooks.cacheDir ?? null;
  searchCache.clear();
  assetMemCache.clear();
}

const searchCache = new Map<string, { at: number; ids: string[] }>();
const assetMemCache = new Map<string, { bytes: Buffer; mime: string }>();

function diskCacheDir(): string | null {
  try {
    const dir = cacheDirOverride ?? join(app.getPath("userData"), "designs", "logo-cache");
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    return dir;
  } catch {
    return null;
  }
}

function cacheKeyHash(key: string): string {
  return createHash("sha256").update(key).digest("hex").slice(0, 24);
}

function readCachedAsset(key: string, ext: "svg" | "png"): Buffer | null {
  const mem = assetMemCache.get(key);
  if (mem) return mem.bytes;
  const dir = diskCacheDir();
  if (!dir) return null;
  const file = join(dir, `${cacheKeyHash(key)}.${ext}`);
  try {
    if (existsSync(file)) {
      const bytes = readFileSync(file);
      putMemCache(key, bytes, ext === "svg" ? "image/svg+xml" : "image/png");
      return bytes;
    }
  } catch {}
  return null;
}

/** Atomic cache write via temp file + rename so concurrent writes never corrupt disk cache. */
function writeCachedAsset(key: string, ext: "svg" | "png", bytes: Buffer): void {
  putMemCache(key, bytes, ext === "svg" ? "image/svg+xml" : "image/png");
  const dir = diskCacheDir();
  if (!dir) return;
  const target = join(dir, `${cacheKeyHash(key)}.${ext}`);
  const tmp = join(dir, `.${cacheKeyHash(key)}.${randomBytes(6).toString("hex")}.tmp`);
  try {
    writeFileSync(tmp, bytes);
    renameSync(tmp, target);
  } catch {
    try { unlinkSync(tmp); } catch {}
  }
}

function putMemCache(key: string, bytes: Buffer, mime: string): void {
  assetMemCache.delete(key);
  assetMemCache.set(key, { bytes, mime });
  if (assetMemCache.size > ASSET_MEM_CACHE_MAX) {
    const oldest = assetMemCache.keys().next().value;
    if (oldest) assetMemCache.delete(oldest);
  }
}

/** Extract clean brand keyword for vector search ("stripe.com" -> "stripe"). */
export function normalizeBrandQuery(query: string): string {
  const trimmed = query
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/.*$/, "")
    .replace(/^www\./i, "");
  if (SAFE_DNS_DOMAIN.test(trimmed.toLowerCase())) {
    return trimmed.split(".")[0] ?? trimmed;
  }
  return trimmed;
}

/** Extract RFC-valid domain candidate for favicon fallback ("Stripe" -> "stripe.com"). */
export function resolveBrandDomain(query: string): string | null {
  const cleaned = query
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/^www\./, "");
  if (cleaned.includes(".")) {
    return cleaned.length <= 253 && SAFE_DNS_DOMAIN.test(cleaned) ? cleaned : null;
  }
  const slug = cleaned.replace(/[^a-z0-9]/g, "");
  const candidate = slug.length >= 2 && slug.length <= 63 ? `${slug}.com` : null;
  return candidate && SAFE_DNS_DOMAIN.test(candidate) ? candidate : null;
}

/** Normalize optional `#rgb` or `#rrggbb` color override for monochrome vector marks. */
export function normalizeLogoColor(color?: string): string | undefined {
  if (!color) return undefined;
  const raw = color.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(raw)) return raw.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(raw)) {
    const [, a, b, c] = raw.toLowerCase();
    return `#${a}${a}${b}${b}${c}${c}`;
  }
  throw new Error(`Invalid logo color ${JSON.stringify(color)}: use a hex color like "#111111" or "#ffffff".`);
}

function isSafeSvgStyle(value: string): boolean {
  if (value.includes("\\")) return false;
  const normalized = value.replace(/\/\*[\s\S]*?\*\//g, "");
  return !/(?:@import|(?:url|image-set|-webkit-image-set|cross-fade)\s*\(|https?:|\/\/|\b(?:expression|javascript)\b)/i.test(normalized);
}

/**
 * Strict parse5 DOM allowlist sanitizer for fetched SVGs:
 * drops <script>, <style>, <foreignObject>, <image>, <feImage>, <animate*>, <set>, <a>,
 * all on* handlers, unsafe style rules (url/@import), and non-fragment hrefs.
 * Safe both when rendered via data: URLs and when handed off as standalone .svg files.
 */
export function sanitizeLogoSvg(raw: string, monoColor?: string): string {
  const fragment = parseFragment(raw);
  type Node = DefaultTreeAdapterMap["node"];
  type Element = DefaultTreeAdapterMap["element"];
  type ParentNode = DefaultTreeAdapterMap["parentNode"];

  const isEl = (n: Node): n is Element => "tagName" in n;
  const findSvg = (parent: ParentNode): Element | null => {
    for (const node of parent.childNodes) {
      if (!isEl(node)) continue;
      if (node.tagName.toLowerCase() === "svg") return node;
      const nested = findSvg(node);
      if (nested) return nested;
    }
    return null;
  };

  const rootSvg = findSvg(fragment);
  if (!rootSvg) {
    throw new Error("Fetched logo is not a valid SVG.");
  }

  const cleanElement = (el: Element): void => {
    el.attrs = el.attrs.filter((attr) => {
      const fullName = attr.prefix ? `${attr.prefix}:${attr.name}` : attr.name;
      const lower = fullName.toLowerCase();
      if (lower.startsWith("on")) return false;
      if (!ALLOWED_SVG_ATTRS.has(lower)) return false;
      if (lower === "href" || lower === "xlink:href") {
        const trimmed = attr.value.trim();
        if (!SAFE_FRAGMENT_REF.test(trimmed)) return false;
        attr.value = trimmed;
        return true;
      }
      if (lower === "style") {
        if (!isSafeSvgStyle(attr.value)) return false;
      }
      if (lower === "clip-path" || lower === "mask" || lower === "fill" || lower === "stroke") {
        // Allow plain values or internal fragment url(#id), never external url(https://...).
        if (/url\s*\(/i.test(attr.value) && !/^\s*url\(\s*['"]?#[a-zA-Z][a-zA-Z0-9_-]*['"]?\s*\)\s*$/i.test(attr.value)) {
          return false;
        }
      }
      if (monoColor && (lower === "fill" || lower === "stroke" || lower === "style")) {
        attr.value = attr.value.replace(/currentColor/gi, monoColor);
      }
      return true;
    });

    const keepText = el.tagName.toLowerCase() === "title" || el.tagName.toLowerCase() === "desc";
    el.childNodes = el.childNodes.filter((child) => {
      if (child.nodeName === "#text") return keepText;
      if (!isEl(child)) return false;
      if (!ALLOWED_SVG_TAGS.has(child.tagName.toLowerCase())) return false;
      cleanElement(child);
      return true;
    });
  };

  cleanElement(rootSvg);

  if (!rootSvg.attrs.some((a) => a.name.toLowerCase() === "xmlns")) {
    rootSvg.attrs.push({ name: "xmlns", value: "http://www.w3.org/2000/svg" });
  }
  if (monoColor && !rootSvg.attrs.some((a) => a.name.toLowerCase() === "fill")) {
    rootSvg.attrs.push({ name: "fill", value: monoColor });
  }

  const holder: DefaultTreeAdapterMap["documentFragment"] = {
    nodeName: "#document-fragment",
    childNodes: [rootSvg],
  };
  return serialize(holder).trim();
}

/** Stream HTTP body with a hard running byte cap so chunked responses cannot OOM the main process. */
async function fetchBoundedBytes(url: string, signal?: AbortSignal): Promise<Buffer> {
  signal?.throwIfAborted();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const res = await fetchImpl(url, { redirect: "error", signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const length = Number(res.headers.get("content-length") ?? 0);
    if (Number.isFinite(length) && length > MAX_FETCH_BYTES) {
      throw new Error("Logo file exceeds 1 MB limit.");
    }
    if (!res.body || typeof res.body.getReader !== "function") {
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > MAX_FETCH_BYTES) throw new Error("Logo file exceeds 1 MB limit.");
      return buf;
    }
    const reader = res.body.getReader();
    const chunks: Buffer[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > MAX_FETCH_BYTES) {
            controller.abort();
            await reader.cancel().catch(() => {});
            throw new Error("Logo file exceeds 1 MB limit.");
          }
          chunks.push(Buffer.from(value));
        }
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks, total);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

/** Search keyless open-source vector brand marks via Iconify (`logos` + `simple-icons`). */
export async function searchVectorLogos(
  query: string,
  limit = 10,
  signal?: AbortSignal,
): Promise<LogoCandidate[]> {
  const brand = normalizeBrandQuery(query).toLowerCase();
  if (!brand) return [];
  const cap = Math.max(1, Math.min(limit, 24));
  const key = `${brand}`;
  const cached = searchCache.get(key);
  let ids: string[];

  if (cached && Date.now() - cached.at < SEARCH_CACHE_TTL_MS) {
    ids = cached.ids;
  } else {
    const params = new URLSearchParams({
      query: brand,
      prefixes: "logos,simple-icons",
      limit: "24",
    });
    const bytes = await fetchBoundedBytes(`${ICONIFY_ORIGIN}/search?${params.toString()}`, signal);
    const body = JSON.parse(bytes.toString("utf8")) as { icons?: string[] };
    ids = Array.isArray(body.icons) ? body.icons.filter((id) => /^(?:logos|simple-icons):[a-z0-9-]+$/i.test(id)) : [];
    ids.sort((a, b) => {
      const [ap, an] = a.split(":");
      const [bp, bn] = b.split(":");
      const score = (prefix: string, name: string) =>
        (name === brand ? 100 : name === `${brand}-icon` ? 85 : name.startsWith(`${brand}-`) ? 60 : name.includes(brand) ? 30 : 0) +
        (prefix === "logos" ? 15 : 5);
      return score(bp!, bn!) - score(ap!, an!) || a.length - b.length;
    });
    searchCache.delete(key);
    searchCache.set(key, { at: Date.now(), ids });
    if (searchCache.size > SEARCH_CACHE_MAX) {
      const oldest = searchCache.keys().next().value;
      if (oldest) searchCache.delete(oldest);
    }
  }

  return ids.slice(0, cap).map((id) => {
    const [prefix, name] = id.split(":");
    return {
      id,
      source: prefix === "logos" ? "vector-color" : "vector-mono",
      label: `${name} (${prefix === "logos" ? "full-color vector" : "monochrome vector"})`,
    };
  });
}

/** Download, sanitize and prepare a specific Iconify logo id (`logos:stripe` or `simple-icons:github`). */
export async function fetchVectorLogo(
  id: string,
  color?: string,
  signal?: AbortSignal,
): Promise<FetchedLogo> {
  const m = /^(logos|simple-icons):([a-z0-9-]+)$/i.exec(id.trim());
  if (!m) {
    throw new Error(`Invalid logo id ${JSON.stringify(id)}. Use an id like "logos:stripe" or "simple-icons:github".`);
  }
  const prefix = m[1].toLowerCase();
  const name = m[2].toLowerCase();
  const monoColor = prefix === "simple-icons" ? normalizeLogoColor(color) : undefined;
  const cacheKey = `iconify:${prefix}:${name}:${monoColor ?? "default"}`;

  let bytes = readCachedAsset(cacheKey, "svg");
  if (!bytes) {
    const url = `${ICONIFY_ORIGIN}/${prefix}/${name}.svg`;
    const raw = (await fetchBoundedBytes(url, signal)).toString("utf8");
    const clean = sanitizeLogoSvg(raw, monoColor);
    bytes = Buffer.from(clean, "utf8");
    writeCachedAsset(cacheKey, "svg", bytes);
  }

  const image = prepareDesignImage({
    bytes,
    mime: "image/svg+xml",
    name: `${name}-logo.svg`,
  });

  return {
    id: `${prefix}:${name}`,
    source: prefix === "logos" ? "vector-color" : "vector-mono",
    image,
    note:
      prefix === "logos"
        ? "Full-color vector SVG mark: scales cleanly to any size (set CSS height and width:auto)."
        : `Monochrome vector SVG mark${monoColor ? ` tinted to ${monoColor}` : ""}: scales cleanly to any size (pass color="#rrggbb" to match dark or light grounds).`,
  };
}

/** Keyless favicon fallback for brands not in Iconify: fetched as .ico and converted to PNG. */
export async function fetchFaviconLogo(query: string, signal?: AbortSignal): Promise<FetchedLogo | null> {
  signal?.throwIfAborted();
  const domain = resolveBrandDomain(query);
  if (!domain) return null;
  const cacheKey = `favicon:${domain}`;
  let pngBytes = readCachedAsset(cacheKey, "png");

  if (!pngBytes) {
    try {
      const ico = await fetchBoundedBytes(`${DDG_ICON_ORIGIN}/${domain}.ico`, signal);
      const decoded = nativeImage.createFromBuffer(ico);
      if (decoded.isEmpty()) return null;
      pngBytes = decoded.toPNG();
      if (!pngBytes.length) return null;
      writeCachedAsset(cacheKey, "png", pngBytes);
    } catch (err) {
      if (signal?.aborted) throw err;
      return null;
    }
  }

  const image = prepareDesignImage({
    bytes: pngBytes,
    mime: "image/png",
    name: `${domain}-favicon.png`,
  });
  return {
    id: `favicon:${domain}`,
    source: "favicon",
    image,
    note: "Small raster favicon (render at 32px or smaller — logo rows, badges, avatars; never scale up).",
  };
}
