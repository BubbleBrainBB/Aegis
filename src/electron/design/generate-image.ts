import { app, nativeImage } from "electron";
import { createHash } from "crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "fs";
import { join } from "path";
import { assertSafeRasterDimensions } from "./images";
import { isSafePhotoUrl } from "./photos";

/**
 * Bespoke image generation pipeline for Design Canvas (`design_generate_image`):
 * Reuses whichever image-capable API key the user already has configured in the
 * environment (Custom OpenAI-compatible endpoint, OpenAI `gpt-image-1` / `dall-e-3`,
 * or Google Gemini `imagen-3.0-generate-002`), enriches prompts with art direction
 * and board palette harmony, caches results atomically by prompt hash so retries
 * never double-bill, and normalizes bytes via Electron `nativeImage` for offline
 * `aegis-asset:img_…` rendering.
 */

export const GEN_IMAGE_ASPECTS = ["16:9", "4:3", "1:1", "3:4", "9:16"] as const;
export type GenImageAspect = (typeof GEN_IMAGE_ASPECTS)[number];

export const GEN_IMAGE_STYLES = [
  "editorial-photo",
  "3d-product",
  "illustration",
  "abstract-backdrop",
  "icon-mascot",
] as const;
export type GenImageStyle = (typeof GEN_IMAGE_STYLES)[number];

export type GenerateImageResult =
  | {
      ok: true;
      provider: string;
      dataUrl: string;
      mimeType: "image/jpeg" | "image/png";
      width: number;
      height: number;
      thumbBase64: string;
      cached: boolean;
      effectivePrompt: string;
    }
  | {
      ok: false;
      reason: "no_key" | "provider_error";
      message: string;
    };

const FETCH_TIMEOUT_MS = 45_000;
const MAX_REDIRECTS = 5;
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_JSON_BYTES = 18 * 1024 * 1024;
const MAX_ERROR_BYTES = 4 * 1024;
const MAX_BASE64_CHARS = Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 4;
const MAX_FULL_WIDTH = 1920;
const MAX_THUMB_DIM = 400;

const STYLE_DIRECTIVES: Record<GenImageStyle, string> = {
  "editorial-photo": "editorial studio photography, natural directional lighting, clean minimal framing, subtle depth of field",
  "3d-product": "studio 3D product render, soft physically-based lighting, subtle material reflections, clean isolated composition",
  illustration: "contemporary editorial vector-inspired illustration, crisp shapes, restrained grain, gallery quality",
  "abstract-backdrop": "minimalist atmospheric art-directed backdrop, soft tonal transitions, calm negative space for overlaid typography",
  "icon-mascot": "charming tactile studio-lit emblem/mascot, centered silhouette, generous margin, crisp lighting",
};

type FetchLike = typeof fetch;
let fetchImpl: FetchLike = (...args) => fetch(...args);
let cacheDirOverride: string | null = null;
let envOverride: Record<string, string | undefined> | null = null;

/** Test-only hook for deterministic offline Electron tests. */
export function setGenerateImageTestHooks(hooks: {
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

function cacheDir(): string | null {
  if (cacheDirOverride !== null) {
    mkdirSync(cacheDirOverride, { recursive: true });
    return cacheDirOverride;
  }
  try {
    const dir = join(app.getPath("userData"), "design-gen-cache");
    mkdirSync(dir, { recursive: true });
    return dir;
  } catch {
    return null;
  }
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

function abortSignalFor(parent?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  return parent ? AbortSignal.any([parent, timeout]) : timeout;
}

/** Scrub API keys and bearer tokens from upstream error strings before surfacing them. */
function scrubErrorSecrets(raw: string, apiKey: string): string {
  let clean = raw;
  if (apiKey && apiKey.length >= 4) {
    clean = clean.split(apiKey).join("[REDACTED]");
  }
  return clean
    .replace(/\bBearer\s+\S+/gi, "Bearer [REDACTED]")
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "sk-[REDACTED]")
    .replace(/\bAIza[A-Za-z0-9_-]{12,}\b/g, "AIza[REDACTED]")
    .replace(/([?&](?:key|api_key|token)=)[^&\s]+/gi, "$1[REDACTED]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

async function readBoundedBuffer(res: Response, maxBytes: number, truncateOnExceed = false): Promise<Buffer> {
  const declared = Number(res.headers.get("content-length") ?? "0");
  if (!truncateOnExceed && Number.isFinite(declared) && declared > maxBytes) {
    try { await res.body?.cancel(); } catch {}
    throw new Error(`Response exceeds ${Math.round(maxBytes / 1024)} KB limit.`);
  }
  if (!res.body) {
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      if (truncateOnExceed) return buf.subarray(0, maxBytes);
      throw new Error(`Response exceeds ${Math.round(maxBytes / 1024)} KB limit.`);
    }
    return buf;
  }
  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      if (total + value.byteLength > maxBytes) {
        if (truncateOnExceed) {
          const take = Math.max(0, maxBytes - total);
          if (take > 0) {
            chunks.push(Buffer.from(value.buffer, value.byteOffset, take));
            total += take;
          }
          try { await reader.cancel(); } catch {}
          break;
        }
        try { await reader.cancel(); } catch {}
        throw new Error(`Response exceeds ${Math.round(maxBytes / 1024)} KB limit.`);
      }
      total += value.byteLength;
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
    }
  } finally {
    try { reader.releaseLock(); } catch {}
  }
  return Buffer.concat(chunks, total);
}

async function readSafeErrorMessage(res: Response, apiKey: string): Promise<string> {
  try {
    const buf = await readBoundedBuffer(res, MAX_ERROR_BYTES, true);
    const text = buf.toString("utf8");
    try {
      const parsed = JSON.parse(text) as { error?: { message?: unknown }; message?: unknown };
      const msg = typeof parsed?.error?.message === "string" ? parsed.error.message : typeof parsed?.message === "string" ? parsed.message : text;
      return scrubErrorSecrets(msg, apiKey);
    } catch {
      return scrubErrorSecrets(text, apiKey);
    }
  } catch {
    return "";
  }
}

/** Build a clean art-directed prompt incorporating style and board palette harmony. */
export function buildDesignImagePrompt(input: {
  prompt: string;
  style?: GenImageStyle;
  palette?: string[];
}): string {
  const parts = [input.prompt.trim()];
  if (input.style && STYLE_DIRECTIVES[input.style]) {
    parts.push(STYLE_DIRECTIVES[input.style]);
  }
  const cleanPalette = (input.palette ?? [])
    .map((c) => c.trim())
    .filter((c) => /^#[0-9a-f]{3,8}$|^[a-z][a-z\s-]{1,24}$/i.test(c))
    .slice(0, 4);
  if (cleanPalette.length) {
    parts.push(`harmonious color palette grounded in ${cleanPalette.join(", ")}`);
  }
  if (!/\b(?:text|wordmark|lettering|typography|caption)\b/i.test(input.prompt)) {
    parts.push("no embedded text, no watermarks, no UI buttons or frames");
  }
  return parts.join(". ");
}

function openAiSizeFor(aspect: GenImageAspect, model: string): string {
  const isDalle3 = /dall-e-3/i.test(model);
  if (aspect === "16:9" || aspect === "4:3") return isDalle3 ? "1792x1024" : "1536x1024";
  if (aspect === "3:4" || aspect === "9:16") return isDalle3 ? "1024x1792" : "1024x1536";
  return "1024x1024";
}

async function fetchImageBytesSafely(url: string, signal?: AbortSignal): Promise<Buffer> {
  signal?.throwIfAborted();
  let currentUrl = url;
  let res: Response | null = null;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    signal?.throwIfAborted();
    if (!isSafePhotoUrl(currentUrl)) throw new Error("Blocked unsafe generated image URL.");
    res = await fetchImpl(currentUrl, { signal: abortSignalFor(signal), redirect: "manual" });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      try { await res.body?.cancel(); } catch {}
      if (!loc) break;
      if (hop === MAX_REDIRECTS) throw new Error("Too many redirects downloading generated image.");
      try {
        currentUrl = new URL(loc, currentUrl).toString();
      } catch {
        throw new Error("Blocked malformed generated image redirect URL.");
      }
      if (!isSafePhotoUrl(currentUrl)) throw new Error("Blocked unsafe generated image redirect URL.");
      continue;
    }
    break;
  }
  if (!res || res.status < 200 || res.status >= 300) {
    throw new Error(`Failed to download generated image (${res?.status ?? "network error"}).`);
  }
  if (res.url && !isSafePhotoUrl(res.url)) throw new Error("Blocked unsafe generated image redirect URL.");
  return readBoundedBuffer(res, MAX_IMAGE_BYTES);
}

function makeThumbnailBase64(img: Electron.NativeImage): string {
  const size = img.getSize();
  const scale = Math.min(1, MAX_THUMB_DIM / Math.max(1, size.width), MAX_THUMB_DIM / Math.max(1, size.height));
  const thumbImg = scale < 1
    ? img.resize({ width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)), quality: "better" })
    : img;
  const thumbJpeg = thumbImg.toJPEG(76);
  return thumbJpeg.byteLength > 0 ? thumbJpeg.toString("base64") : "";
}

function normalizeGeneratedBytes(bytes: Buffer): {
  encoded: Buffer;
  mimeType: "image/jpeg" | "image/png";
  width: number;
  height: number;
  thumbBase64: string;
} {
  if (bytes.byteLength > MAX_IMAGE_BYTES) throw new Error("Generated image exceeds 12 MB limit.");
  assertSafeRasterDimensions(bytes);
  const img = nativeImage.createFromBuffer(bytes);
  if (img.isEmpty()) throw new Error("Generated image could not be decoded.");
  const size = img.getSize();
  if (size.width <= 0 || size.height <= 0) throw new Error("Generated image has invalid dimensions.");
  const resized = size.width > MAX_FULL_WIDTH ? img.resize({ width: MAX_FULL_WIDTH, quality: "better" }) : img;
  const finalSize = resized.getSize();
  const jpeg = resized.toJPEG(88);
  if (!jpeg.byteLength) throw new Error("Failed to encode generated image.");
  return {
    encoded: jpeg,
    mimeType: "image/jpeg",
    width: finalSize.width,
    height: finalSize.height,
    thumbBase64: makeThumbnailBase64(resized),
  };
}

function isSafeCustomImageEndpoint(raw: string): { ok: true; canonicalUrl: string } | { ok: false } {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false };
  }
  if (parsed.username || parsed.password) return { ok: false };
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  const isLoopback = host === "localhost" || host === "127.0.0.1" || host === "::1";
  if (parsed.protocol === "http:" && isLoopback) {
    return { ok: true, canonicalUrl: `${parsed.origin}${parsed.pathname}` };
  }
  if (parsed.protocol === "https:" && (isLoopback || isSafePhotoUrl(raw))) {
    return { ok: true, canonicalUrl: `${parsed.origin}${parsed.pathname}` };
  }
  return { ok: false };
}

function resolveProviderConfig():
  | { kind: "custom"; url: string; canonicalUrl: string; apiKey: string; model: string }
  | { kind: "openai"; url: string; canonicalUrl: string; apiKey: string; model: string }
  | { kind: "gemini"; url: string; canonicalUrl: string; apiKey: string; model: string }
  | { kind: "invalid_custom"; message: string }
  | null {
  const customUrl = getEnv("AEGIS_IMAGE_API_URL");
  const customKey = getEnv("AEGIS_IMAGE_API_KEY");
  if (customUrl) {
    const check = isSafeCustomImageEndpoint(customUrl);
    if (!check.ok) {
      return {
        kind: "invalid_custom",
        message: "AEGIS_IMAGE_API_URL must be a public HTTPS URL (without credentials or raw private IPs) or a local loopback URL (localhost / 127.0.0.1).",
      };
    }
    return {
      kind: "custom",
      url: customUrl,
      canonicalUrl: check.canonicalUrl,
      apiKey: customKey,
      model: getEnv("AEGIS_IMAGE_MODEL") || "gpt-image-1",
    };
  }
  const openaiKey = getEnv("AEGIS_OPENAI_API_KEY") || getEnv("OPENAI_API_KEY");
  if (openaiKey) {
    const url = "https://api.openai.com/v1/images/generations";
    return {
      kind: "openai",
      url,
      canonicalUrl: url,
      apiKey: openaiKey,
      model: getEnv("AEGIS_OPENAI_IMAGE_MODEL") || "gpt-image-1",
    };
  }
  const geminiKey = getEnv("AEGIS_GEMINI_API_KEY") || getEnv("GEMINI_API_KEY") || getEnv("GOOGLE_API_KEY");
  if (geminiKey) {
    const model = getEnv("AEGIS_GEMINI_IMAGE_MODEL") || "imagen-3.0-generate-002";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:predict`;
    return {
      kind: "gemini",
      url,
      canonicalUrl: url,
      apiKey: geminiKey,
      model,
    };
  }
  return null;
}

/** Generate a bespoke image for a board and return a normalized JPEG data URL + preview thumb. */
export async function generateDesignImage(input: {
  prompt: string;
  aspectRatio?: GenImageAspect;
  style?: GenImageStyle;
  palette?: string[];
  signal?: AbortSignal;
}): Promise<GenerateImageResult> {
  const signal = input.signal;
  signal?.throwIfAborted();
  const prompt = input.prompt.trim();
  if (!prompt) throw new Error("Provide a descriptive prompt for design_generate_image.");

  const provider = resolveProviderConfig();
  if (!provider) {
    return {
      ok: false,
      reason: "no_key",
      message:
        "No image-generation API key is configured (set OPENAI_API_KEY, GEMINI_API_KEY, or AEGIS_IMAGE_API_URL to enable bespoke image generation). Fall back to design_photos (keyless photography), design_backgrounds (24 curated offline backdrops), or bespoke inline SVG.",
    };
  }
  if (provider.kind === "invalid_custom") {
    return { ok: false, reason: "provider_error", message: provider.message };
  }

  const aspectRatio: GenImageAspect = input.aspectRatio ?? "16:9";
  const effectivePrompt = buildDesignImagePrompt({ prompt, style: input.style, palette: input.palette });
  const cacheKey = createHash("sha256")
    .update(JSON.stringify({
      provider: provider.kind,
      endpoint: provider.kind === "custom" ? provider.canonicalUrl : "",
      model: provider.model,
      effectivePrompt,
      aspectRatio,
    }))
    .digest("hex")
    .slice(0, 24);
  const dir = cacheDir();
  const cachedFile = dir ? join(dir, `${cacheKey}.jpg`) : null;

  if (cachedFile && existsSync(cachedFile)) {
    try {
      const buf = readFileSync(cachedFile);
      if (buf.byteLength > 0 && buf.byteLength <= MAX_IMAGE_BYTES) {
        assertSafeRasterDimensions(buf);
        const img = nativeImage.createFromBuffer(buf);
        if (!img.isEmpty()) {
          const size = img.getSize();
          if (size.width > 0 && size.height > 0) {
            // Return cached bytes untouched (no generational JPEG re-encoding; preserves content-addressed asset dedupe).
            return {
              ok: true,
              provider: provider.kind,
              dataUrl: `data:image/jpeg;base64,${buf.toString("base64")}`,
              mimeType: "image/jpeg",
              width: size.width,
              height: size.height,
              thumbBase64: makeThumbnailBase64(img),
              cached: true,
              effectivePrompt,
            };
          }
        }
      }
    } catch {}
  }

  let rawBytes: Buffer;
  if (provider.kind === "openai" || provider.kind === "custom") {
    const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json" };
    if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;
    const res = await fetchImpl(provider.url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: provider.model,
        prompt: effectivePrompt,
        size: openAiSizeFor(aspectRatio, provider.model),
        n: 1,
      }),
      signal: abortSignalFor(signal),
      redirect: "manual",
    });
    if (res.status >= 300 && res.status < 400) {
      try { await res.body?.cancel(); } catch {}
      return {
        ok: false,
        reason: "provider_error",
        message: `Image provider (${provider.kind}) returned unexpected redirect (${res.status}); redirects are blocked for security.`,
      };
    }
    if (!res.ok) {
      const errText = await readSafeErrorMessage(res, provider.apiKey);
      return {
        ok: false,
        reason: "provider_error",
        message: `Image generation failed (${provider.kind} HTTP ${res.status}${errText ? `: ${errText}` : ""}). Fall back to design_photos or design_backgrounds.`,
      };
    }
    const jsonBuf = await readBoundedBuffer(res, MAX_JSON_BYTES);
    const json = JSON.parse(jsonBuf.toString("utf8")) as { data?: Array<{ b64_json?: string; url?: string }> };
    const item = json.data?.[0];
    if (typeof item?.b64_json === "string" && item.b64_json.length > 0) {
      if (item.b64_json.length > MAX_BASE64_CHARS) throw new Error("Generated image exceeds 12 MB limit.");
      rawBytes = Buffer.from(item.b64_json, "base64");
      if (rawBytes.byteLength > MAX_IMAGE_BYTES) throw new Error("Generated image exceeds 12 MB limit.");
    } else if (typeof item?.url === "string" && item.url.length > 0) {
      rawBytes = await fetchImageBytesSafely(item.url, signal);
    } else {
      return { ok: false, reason: "provider_error", message: `Image provider (${provider.kind}) returned no image data.` };
    }
  } else {
    const res = await fetchImpl(provider.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "x-goog-api-key": provider.apiKey,
      },
      body: JSON.stringify({
        instances: [{ prompt: effectivePrompt }],
        parameters: { sampleCount: 1, aspectRatio },
      }),
      signal: abortSignalFor(signal),
      redirect: "manual",
    });
    if (res.status >= 300 && res.status < 400) {
      try { await res.body?.cancel(); } catch {}
      return {
        ok: false,
        reason: "provider_error",
        message: `Image provider (gemini) returned unexpected redirect (${res.status}); redirects are blocked for security.`,
      };
    }
    if (!res.ok) {
      const errText = await readSafeErrorMessage(res, provider.apiKey);
      return {
        ok: false,
        reason: "provider_error",
        message: `Image generation failed (gemini HTTP ${res.status}${errText ? `: ${errText}` : ""}). Fall back to design_photos or design_backgrounds.`,
      };
    }
    const jsonBuf = await readBoundedBuffer(res, MAX_JSON_BYTES);
    const json = JSON.parse(jsonBuf.toString("utf8")) as { predictions?: Array<{ bytesBase64Encoded?: string }> };
    const b64 = json.predictions?.[0]?.bytesBase64Encoded;
    if (!b64) {
      return { ok: false, reason: "provider_error", message: "Gemini Imagen returned no image data." };
    }
    if (b64.length > MAX_BASE64_CHARS) throw new Error("Generated image exceeds 12 MB limit.");
    rawBytes = Buffer.from(b64, "base64");
    if (rawBytes.byteLength > MAX_IMAGE_BYTES) throw new Error("Generated image exceeds 12 MB limit.");
  }

  const norm = normalizeGeneratedBytes(rawBytes);
  if (cachedFile) {
    try { writeFileAtomic(cachedFile, norm.encoded); } catch {}
  }
  return {
    ok: true,
    provider: provider.kind,
    dataUrl: `data:${norm.mimeType};base64,${norm.encoded.toString("base64")}`,
    mimeType: norm.mimeType,
    width: norm.width,
    height: norm.height,
    thumbBase64: norm.thumbBase64,
    cached: false,
    effectivePrompt,
  };
}
