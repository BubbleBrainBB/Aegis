import { app, nativeImage } from "electron";
import { createHash } from "crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "fs";
import { join } from "path";

/**
 * Keyless real photography pipeline for Design Canvas (`design_photos`):
 *   1. Optional commercial upgrade when user sets `AEGIS_UNSPLASH_ACCESS_KEY` / `UNSPLASH_ACCESS_KEY`
 *      or `AEGIS_PEXELS_API_KEY` / `PEXELS_API_KEY`.
 *   2. Zero-key default: Openverse public Creative Commons API (no key required).
 *   3. Zero-key fallback: Wikimedia Commons API (no key required).
 *
 * Two-step visual flow (matching `design_backgrounds` and Bubble's 4-image cap):
 *   - Browse (`query`, optional `orientation`, `count` <= 4) returns numbered metadata
 *     plus JPEG/PNG thumbnails so the model visually picks the best photo.
 *   - Select (`documentId`, `selectId`) resolves only a previously cataloged `photoId`
 *     (never arbitrary URLs), downloads & validates bytes under strict SSRF and size
 *     caps, resizes to <= 1920px wide, and returns a data URL ready for `repo.addAsset`.
 */

const USER_AGENT = "AegisDesignCanvas/1.0 (https://aegis.local; keyless photo lookup)";
const FETCH_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 5;
const MAX_THUMB_BYTES = 512 * 1024;
const MAX_FULL_BYTES = 8 * 1024 * 1024;
const MAX_THUMB_WIDTH = 400;
const MAX_FULL_WIDTH = 1920;
const MAX_KNOWN_PHOTOS = 400;
const DEFAULT_COUNT = 4;

export type PhotoOrientation = "landscape" | "portrait" | "square";

export interface PhotoCandidate {
  id: string;
  title: string;
  creator: string;
  license: string;
  provider: "unsplash" | "pexels" | "openverse" | "wikimedia";
  width: number;
  height: number;
  orientation: PhotoOrientation;
  thumbUrl: string;
  fullUrl: string;
  sourceUrl?: string;
}

export interface PhotoBrowseResult {
  provider: string;
  candidates: PhotoCandidate[];
  thumbs: { id: string; mimeType: "image/jpeg" | "image/png"; data: string }[];
}

export interface PhotoDownloadResult {
  candidate: PhotoCandidate;
  dataUrl: string;
  width: number;
  height: number;
  attribution: string;
}

type FetchLike = typeof fetch;
let fetchImpl: FetchLike = (...args) => fetch(...args);
let cacheDirOverride: string | null = null;
let envOverride: Record<string, string | undefined> | null = null;

/** Test-only hook for deterministic offline Electron tests. */
export function setPhotoTestHooks(hooks: {
  fetch?: FetchLike;
  cacheDir?: string | null;
  env?: Record<string, string | undefined> | null;
}): void {
  fetchImpl = hooks.fetch ?? ((...args) => fetch(...args));
  cacheDirOverride = hooks.cacheDir ?? null;
  envOverride = hooks.env ?? null;
}

function getEnv(key: string): string {
  const val = envOverride ? envOverride[key] : process.env[key];
  return typeof val === "string" ? val.trim() : "";
}

/** Bounded LRU map of cataloged photo candidates so `selectId` never accepts arbitrary URLs. */
const knownPhotos = new Map<string, PhotoCandidate>();

function rememberPhoto(c: PhotoCandidate): void {
  if (knownPhotos.has(c.id)) knownPhotos.delete(c.id);
  knownPhotos.set(c.id, c);
  while (knownPhotos.size > MAX_KNOWN_PHOTOS) {
    const oldest = knownPhotos.keys().next().value;
    if (oldest !== undefined) knownPhotos.delete(oldest);
  }
}

export function getKnownPhoto(id: string): PhotoCandidate | null {
  return knownPhotos.get(id) ?? null;
}

export function clearPhotoMemoryCache(): void {
  knownPhotos.clear();
}

function cacheDir(): string | null {
  if (cacheDirOverride !== null) {
    mkdirSync(cacheDirOverride, { recursive: true });
    return cacheDirOverride;
  }
  try {
    const dir = join(app.getPath("userData"), "design-photo-cache");
    mkdirSync(dir, { recursive: true });
    return dir;
  } catch {
    return null;
  }
}

function cachePath(key: string, ext: string): string | null {
  const dir = cacheDir();
  if (!dir) return null;
  const hash = createHash("sha256").update(key).digest("hex").slice(0, 24);
  return join(dir, `${hash}.${ext}`);
}

function writeFileAtomic(targetPath: string, data: Buffer): void {
  const tmpPath = `${targetPath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
  try {
    writeFileSync(tmpPath, data);
    renameSync(tmpPath, targetPath);
  } catch (err) {
    try { unlinkSync(tmpPath); } catch {}
    throw err;
  }
}

/** Strict HTTPS-only public DNS host check to prevent SSRF via API-returned image URLs. */
export function isSafePhotoUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return false;
  }
  // Reject all bare IPv4 and IPv6 literals (public photography APIs/CDNs always use DNS hostnames;
  // blocking bare IP literals closes decimal/hex/IPv4-mapped/NAT64/6to4/multicast/metadata bypasses).
  if (host.includes(":")) return false;
  if (/^\d+(?:\.\d+)*$/.test(host)) return false;
  if (/^0x[0-9a-f]+$/i.test(host)) return false;
  return true;
}

function abortSignalFor(parent?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  return parent ? AbortSignal.any([parent, timeout]) : timeout;
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  return error instanceof Error && (error.name === "AbortError" || /abort/i.test(error.message));
}

async function fetchBoundedBytes(
  url: string,
  maxBytes: number,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<{ status: number; contentType: string; bytes: Buffer }> {
  signal?.throwIfAborted();
  let currentUrl = url;
  let currentHeaders: Record<string, string> = { "User-Agent": USER_AGENT, ...headers };
  let res: Response | null = null;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    signal?.throwIfAborted();
    if (!isSafePhotoUrl(currentUrl)) throw new Error("Blocked unsafe photo URL.");
    res = await fetchImpl(currentUrl, {
      headers: currentHeaders,
      signal: abortSignalFor(signal),
      redirect: "manual",
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      try { await res.body?.cancel(); } catch {}
      if (!location) break;
      if (hop === MAX_REDIRECTS) throw new Error("Too many redirects while fetching photo.");
      let nextUrl: string;
      try {
        nextUrl = new URL(location, currentUrl).toString();
      } catch {
        throw new Error("Blocked malformed photo redirect URL.");
      }
      if (!isSafePhotoUrl(nextUrl)) throw new Error("Blocked unsafe photo redirect URL.");
      // Strip Authorization when crossing origins.
      if (new URL(nextUrl).origin !== new URL(currentUrl).origin) {
        const nextHeaders = { ...currentHeaders };
        for (const k of Object.keys(nextHeaders)) {
          if (k.toLowerCase() === "authorization") delete nextHeaders[k];
        }
        currentHeaders = nextHeaders;
      }
      currentUrl = nextUrl;
      continue;
    }
    break;
  }

  if (!res) throw new Error("Photo fetch failed.");
  if (res.url && !isSafePhotoUrl(res.url)) throw new Error("Blocked unsafe photo redirect URL.");
  const contentType = res.headers.get("content-type") ?? "";
  const declared = Number(res.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > maxBytes) {
    try { await res.body?.cancel(); } catch {}
    throw new Error(`Photo response exceeds ${Math.round(maxBytes / 1024)} KB limit.`);
  }
  if (!res.body) {
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength > maxBytes) throw new Error(`Photo response exceeds ${Math.round(maxBytes / 1024)} KB limit.`);
    return { status: res.status, contentType, bytes: buf };
  }
  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch {}
        throw new Error(`Photo response exceeds ${Math.round(maxBytes / 1024)} KB limit.`);
      }
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
    }
  } finally {
    try { reader.releaseLock(); } catch {}
  }
  return { status: res.status, contentType, bytes: Buffer.concat(chunks, total) };
}

function inferOrientation(w: number, h: number): PhotoOrientation {
  if (!w || !h) return "landscape";
  const r = w / h;
  if (r > 1.15) return "landscape";
  if (r < 0.85) return "portrait";
  return "square";
}

function makePhotoId(provider: PhotoCandidate["provider"], rawId: string): string {
  const safe = rawId.replace(/[^a-zA-Z0-9_-]+/g, "").slice(0, 28);
  const hash = createHash("sha256").update(`${provider}:${rawId}`).digest("hex").slice(0, 8);
  return `${provider}_${safe || "img"}_${hash}`;
}

// ── Providers ──────────────────────────────────────────────────────────────

async function searchUnsplash(query: string, orientation: PhotoOrientation | undefined, limit: number, key: string, signal?: AbortSignal): Promise<PhotoCandidate[]> {
  const params = new URLSearchParams({ query, per_page: String(Math.min(limit * 2, 12)), content_filter: "high" });
  if (orientation === "landscape" || orientation === "portrait") params.set("orientation", orientation);
  else if (orientation === "square") params.set("orientation", "squarish");
  const res = await fetchBoundedBytes(
    `https://api.unsplash.com/search/photos?${params.toString()}`,
    512 * 1024,
    { Authorization: `Client-ID ${key}`, Accept: "application/json" },
    signal,
  );
  if (res.status < 200 || res.status >= 300) return [];
  const data = JSON.parse(res.bytes.toString("utf8")) as { results?: Array<Record<string, any>> };
  const out: PhotoCandidate[] = [];
  for (const item of data.results ?? []) {
    const thumbUrl = String(item.urls?.small ?? item.urls?.thumb ?? "");
    const fullUrl = String(item.urls?.regular ?? item.urls?.full ?? "");
    if (!isSafePhotoUrl(thumbUrl) || !isSafePhotoUrl(fullUrl)) continue;
    const width = Number(item.width) || 1600;
    const height = Number(item.height) || 1067;
    out.push({
      id: makePhotoId("unsplash", String(item.id ?? out.length)),
      title: String(item.alt_description || item.description || query).slice(0, 80),
      creator: String(item.user?.name || "Unsplash Photographer").slice(0, 60),
      license: "Unsplash License",
      provider: "unsplash",
      width,
      height,
      orientation: inferOrientation(width, height),
      thumbUrl,
      fullUrl,
      sourceUrl: typeof item.links?.html === "string" ? item.links.html : undefined,
    });
    if (out.length >= limit) break;
  }
  return out;
}

async function searchPexels(query: string, orientation: PhotoOrientation | undefined, limit: number, key: string, signal?: AbortSignal): Promise<PhotoCandidate[]> {
  const params = new URLSearchParams({ query, per_page: String(Math.min(limit * 2, 12)) });
  if (orientation) params.set("orientation", orientation);
  const res = await fetchBoundedBytes(
    `https://api.pexels.com/v1/search?${params.toString()}`,
    512 * 1024,
    { Authorization: key, Accept: "application/json" },
    signal,
  );
  if (res.status < 200 || res.status >= 300) return [];
  const data = JSON.parse(res.bytes.toString("utf8")) as { photos?: Array<Record<string, any>> };
  const out: PhotoCandidate[] = [];
  for (const item of data.photos ?? []) {
    const thumbUrl = String(item.src?.medium ?? item.src?.small ?? "");
    const fullUrl = String(item.src?.large2x ?? item.src?.large ?? "");
    if (!isSafePhotoUrl(thumbUrl) || !isSafePhotoUrl(fullUrl)) continue;
    const width = Number(item.width) || 1600;
    const height = Number(item.height) || 1067;
    out.push({
      id: makePhotoId("pexels", String(item.id ?? out.length)),
      title: String(item.alt || query).slice(0, 80),
      creator: String(item.photographer || "Pexels Photographer").slice(0, 60),
      license: "Pexels License",
      provider: "pexels",
      width,
      height,
      orientation: inferOrientation(width, height),
      thumbUrl,
      fullUrl,
      sourceUrl: typeof item.url === "string" ? item.url : undefined,
    });
    if (out.length >= limit) break;
  }
  return out;
}

async function searchOpenverse(query: string, orientation: PhotoOrientation | undefined, limit: number, signal?: AbortSignal): Promise<PhotoCandidate[]> {
  const params = new URLSearchParams({
    q: query,
    page_size: String(Math.min(limit * 3, 16)),
    category: "photograph",
    mature: "false",
  });
  if (orientation === "landscape") params.set("aspect_ratio", "wide");
  else if (orientation === "portrait") params.set("aspect_ratio", "tall");
  else if (orientation === "square") params.set("aspect_ratio", "square");

  const res = await fetchBoundedBytes(
    `https://api.openverse.org/v1/images/?${params.toString()}`,
    512 * 1024,
    { Accept: "application/json" },
    signal,
  );
  if (res.status < 200 || res.status >= 300) return [];
  const data = JSON.parse(res.bytes.toString("utf8")) as { results?: Array<Record<string, any>> };
  const out: PhotoCandidate[] = [];
  for (const item of data.results ?? []) {
    const thumbUrl = String(item.thumbnail || item.url || "");
    const fullUrl = String(item.url || item.thumbnail || "");
    if (!isSafePhotoUrl(thumbUrl) || !isSafePhotoUrl(fullUrl)) continue;
    const width = Number(item.width) || 1200;
    const height = Number(item.height) || 800;
    if (width < 400 || height < 300) continue;
    const lic = [item.license, item.license_version].filter(Boolean).join(" ").toUpperCase() || "CC";
    out.push({
      id: makePhotoId("openverse", String(item.id ?? out.length)),
      title: String(item.title || query).replace(/\s+/g, " ").trim().slice(0, 80),
      creator: String(item.creator || "Unknown Creator").slice(0, 60),
      license: `CC ${lic}`.replace(/^CC CC\s+/, "CC "),
      provider: "openverse",
      width,
      height,
      orientation: inferOrientation(width, height),
      thumbUrl,
      fullUrl,
      sourceUrl: typeof item.foreign_landing_url === "string" ? item.foreign_landing_url : undefined,
    });
    if (out.length >= limit) break;
  }
  return out;
}

async function searchWikimedia(query: string, orientation: PhotoOrientation | undefined, limit: number, signal?: AbortSignal): Promise<PhotoCandidate[]> {
  const params = new URLSearchParams({
    action: "query",
    generator: "search",
    gsrnamespace: "6",
    gsrsearch: `${query} filetype:bitmap`,
    gsrlimit: String(Math.min(limit * 4, 16)),
    prop: "imageinfo",
    iiprop: "url|size|mime|extmetadata",
    iiurlwidth: String(MAX_THUMB_WIDTH),
    format: "json",
  });
  const res = await fetchBoundedBytes(
    `https://commons.wikimedia.org/w/api.php?${params.toString()}`,
    512 * 1024,
    { Accept: "application/json" },
    signal,
  );
  if (res.status < 200 || res.status >= 300) return [];
  const data = JSON.parse(res.bytes.toString("utf8")) as { query?: { pages?: Record<string, any> } };
  const pages = Object.values(data.query?.pages ?? {});
  const out: PhotoCandidate[] = [];
  for (const page of pages) {
    const info = page?.imageinfo?.[0];
    if (!info) continue;
    const mime = String(info.mime ?? "");
    if (!/^image\/(?:jpeg|png|webp)$/i.test(mime)) continue;
    const width = Number(info.width) || 0;
    const height = Number(info.height) || 0;
    if (width < 500 || height < 350) continue;
    const orient = inferOrientation(width, height);
    if (orientation && orient !== orientation) continue;
    const thumbUrl = String(info.thumburl || info.url || "");
    const fullUrl = String(info.url || "");
    if (!isSafePhotoUrl(thumbUrl) || !isSafePhotoUrl(fullUrl)) continue;
    const meta = info.extmetadata ?? {};
    const stripTags = (s: unknown) => String(s ?? "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
    const title = String(page.title || query).replace(/^File:/i, "").replace(/\.[a-z0-9]+$/i, "").replace(/_/g, " ").slice(0, 80);
    out.push({
      id: makePhotoId("wikimedia", String(page.pageid ?? title)),
      title,
      creator: stripTags(meta.Artist?.value).slice(0, 60) || "Wikimedia Commons",
      license: stripTags(meta.LicenseShortName?.value).slice(0, 40) || "CC",
      provider: "wikimedia",
      width,
      height,
      orientation: orient,
      thumbUrl,
      fullUrl,
      sourceUrl: typeof info.descriptionurl === "string" ? info.descriptionurl : undefined,
    });
    if (out.length >= limit) break;
  }
  return out;
}

/** Decode image bytes via Electron nativeImage and normalize to JPEG (never WebP/GIF) within maxWidth. */
function normalizeImageToJpeg(bytes: Buffer, maxWidth: number, quality: number): { jpeg: Buffer; width: number; height: number } | null {
  const img = nativeImage.createFromBuffer(bytes);
  if (img.isEmpty()) return null;
  const size = img.getSize();
  if (size.width <= 0 || size.height <= 0) return null;
  const finalImg = size.width > maxWidth ? img.resize({ width: maxWidth, quality: "better" }) : img;
  const finalSize = finalImg.getSize();
  const jpeg = finalImg.toJPEG(quality);
  if (!jpeg.byteLength) return null;
  return { jpeg, width: finalSize.width, height: finalSize.height };
}

/** Search photography (env-keyed Unsplash/Pexels if set, otherwise keyless Openverse → Wikimedia). */
export async function browsePhotos(options: {
  query: string;
  orientation?: PhotoOrientation;
  count?: number;
  signal?: AbortSignal;
}): Promise<PhotoBrowseResult> {
  const query = options.query.trim();
  if (!query) throw new Error("Provide a photo search query (e.g. 'minimalist workspace desk', 'artisan coffee pour over').");
  const count = Math.max(1, Math.min(4, Math.round(options.count ?? DEFAULT_COUNT)));
  const signal = options.signal;
  signal?.throwIfAborted();

  let candidates: PhotoCandidate[] = [];
  let provider = "openverse";

  const unsplashKey = getEnv("AEGIS_UNSPLASH_ACCESS_KEY") || getEnv("UNSPLASH_ACCESS_KEY");
  const pexelsKey = getEnv("AEGIS_PEXELS_API_KEY") || getEnv("PEXELS_API_KEY");

  const tryProvider = async (name: string, fn: () => Promise<PhotoCandidate[]>) => {
    if (candidates.length > 0) return;
    try {
      const found = await fn();
      if (found.length > 0) {
        candidates = found.slice(0, count);
        provider = name;
      }
    } catch (err) {
      if (isAbortError(err, signal)) throw err;
    }
  };

  if (unsplashKey) await tryProvider("unsplash", () => searchUnsplash(query, options.orientation, count, unsplashKey, signal));
  if (pexelsKey) await tryProvider("pexels", () => searchPexels(query, options.orientation, count, pexelsKey, signal));
  await tryProvider("openverse", () => searchOpenverse(query, options.orientation, count, signal));
  await tryProvider("wikimedia", () => searchWikimedia(query, options.orientation, count, signal));

  if (!candidates.length) {
    return { provider, candidates: [], thumbs: [] };
  }

  const paired = await Promise.all(
    candidates.map(async (c) => {
      try {
        const cached = cachePath(`thumb:${c.id}`, "jpg");
        if (cached && existsSync(cached)) {
          try {
            const buf = readFileSync(cached);
            if (buf.byteLength > 0) return { candidate: c, thumb: { id: c.id, mimeType: "image/jpeg" as const, data: buf.toString("base64") } };
          } catch {}
        }
        const fetched = await fetchBoundedBytes(c.thumbUrl, MAX_THUMB_BYTES, { Accept: "image/*" }, signal);
        if (fetched.status < 200 || fetched.status >= 300) return { candidate: c, thumb: null };
        const normalized = normalizeImageToJpeg(fetched.bytes, MAX_THUMB_WIDTH, 76);
        if (!normalized) return { candidate: c, thumb: null };
        if (cached) {
          try { writeFileAtomic(cached, normalized.jpeg); } catch {}
        }
        return { candidate: c, thumb: { id: c.id, mimeType: "image/jpeg" as const, data: normalized.jpeg.toString("base64") } };
      } catch (err) {
        if (isAbortError(err, signal)) throw err;
        return { candidate: c, thumb: null };
      }
    }),
  );
  // Keep candidates and thumbnails strictly 1:1 aligned whenever at least one thumbnail loads.
  const withThumbs = paired.filter(
    (p): p is { candidate: PhotoCandidate; thumb: { id: string; mimeType: "image/jpeg"; data: string } } => p.thumb !== null,
  );
  const finalCandidates = withThumbs.length > 0 ? withThumbs.map((p) => p.candidate) : candidates;
  const thumbs = withThumbs.map((p) => p.thumb);
  for (const c of finalCandidates) rememberPhoto(c);

  return { provider, candidates: finalCandidates, thumbs };
}

/** Download a previously browsed photo by its cataloged `selectId` and return a normalized JPEG data URL. */
export async function downloadSelectedPhoto(selectId: string, signal?: AbortSignal): Promise<PhotoDownloadResult> {
  signal?.throwIfAborted();
  const candidate = getKnownPhoto(selectId.trim());
  if (!candidate) {
    throw new Error(`Unknown photo "${selectId}". Browse with design_photos(query) first and pass one of the returned photo IDs.`);
  }
  const attribution = `Photo by ${candidate.creator} (${candidate.license} via ${candidate.provider})`;
  const cached = cachePath(`full:${candidate.id}`, "jpg");
  if (cached && existsSync(cached)) {
    try {
      const buf = readFileSync(cached);
      const img = nativeImage.createFromBuffer(buf);
      if (!img.isEmpty()) {
        const size = img.getSize();
        return {
          candidate,
          dataUrl: `data:image/jpeg;base64,${buf.toString("base64")}`,
          width: size.width,
          height: size.height,
          attribution,
        };
      }
    } catch {}
  }

  const fetched = await fetchBoundedBytes(candidate.fullUrl, MAX_FULL_BYTES, { Accept: "image/*" }, signal);
  if (fetched.status < 200 || fetched.status >= 300) {
    throw new Error(`Failed to download photo (${fetched.status}). Try another candidate from design_photos.`);
  }
  const normalized = normalizeImageToJpeg(fetched.bytes, MAX_FULL_WIDTH, 86);
  if (!normalized) {
    throw new Error("Downloaded photo could not be decoded as a valid image. Try another candidate.");
  }
  if (cached) {
    try { writeFileAtomic(cached, normalized.jpeg); } catch {}
  }
  return {
    candidate,
    dataUrl: `data:image/jpeg;base64,${normalized.jpeg.toString("base64")}`,
    width: normalized.width,
    height: normalized.height,
    attribution,
  };
}
