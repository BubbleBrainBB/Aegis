import { existsSync, mkdirSync, promises as fs } from "fs";
import { dirname, extname, join } from "path";
import { getDesignRepository } from "../service";
import type { DesignAuthor, DesignDocument } from "../../../shared/design-types";
import { isInside, listProjectFiles, projectPath } from "./files";
import { checkedPath, projectFor, saveProjectVersion } from "./service";

export const EDIT_OVERRIDES_STYLE_ID = "__aegis-edit-overrides";

const MIME_BY_EXT: Record<string, string> = {
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
};

const VALID_PROP = /^(?:--[\w-]{1,80}|[a-z][a-z0-9-]{0,60})$/i;

function sanitizeSelector(selector: string): string {
  const trimmed = selector.trim();
  if (!trimmed || trimmed.length > 400 || /[<{};]|\/\*|\*\//.test(trimmed) || /[\r\n\0]/.test(trimmed)) {
    throw new Error("Invalid element selector for style override.");
  }
  return trimmed;
}

function sanitizeCssValue(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length > 400 || /[<>{};]|\/\*|\*\//.test(trimmed) || /[\r\n\0]/.test(trimmed)) {
    throw new Error("Invalid CSS property value.");
  }
  return trimmed.replace(/\s*!important\s*$/i, "").trim();
}

const OVERRIDE_BLOCK_RE = /<style\b[^>]*\bid=["']__aegis-edit-overrides["'][^>]*>([\s\S]*?)<\/style>/i;
const RULE_ITEM_RE = /\/\*\s*@aegis-rule\s+(\{[^\n]*?\})\s*\*\/\s*([^{]+)\{([^}]*)\}/g;

/** Reads selector -> { property: value } overrides from `<style id="__aegis-edit-overrides">`. */
export function readHtmlStyleOverrides(html: string): Record<string, Record<string, string>> {
  const match = OVERRIDE_BLOCK_RE.exec(html);
  if (!match) return {};
  const body = match[1];
  const out: Record<string, Record<string, string>> = {};
  let m: RegExpExecArray | null;
  RULE_ITEM_RE.lastIndex = 0;
  while ((m = RULE_ITEM_RE.exec(body)) !== null) {
    let selector = m[2].trim();
    try {
      const meta = JSON.parse(m[1]) as { selector?: unknown };
      if (typeof meta.selector === "string" && meta.selector.trim()) selector = meta.selector.trim();
    } catch {}
    const decls: Record<string, string> = {};
    for (const part of m[3].split(";")) {
      const colon = part.indexOf(":");
      if (colon <= 0) continue;
      const prop = part.slice(0, colon).trim();
      const val = part.slice(colon + 1).replace(/\s*!important\s*$/i, "").trim();
      if (VALID_PROP.test(prop) && val) decls[prop] = val;
    }
    if (Object.keys(decls).length) out[selector] = { ...(out[selector] ?? {}), ...decls };
  }
  return out;
}

function renderOverridesStyleTag(rules: Record<string, Record<string, string>>): string {
  const entries = Object.entries(rules).filter(([, decls]) => Object.keys(decls).length > 0);
  if (!entries.length) return "";
  const blocks = entries.map(([selector, decls]) => {
    const body = Object.entries(decls)
      .filter(([prop, val]) => VALID_PROP.test(prop) && val)
      .map(([prop, val]) => `${prop}:${val} !important`)
      .join(";");
    return `/* @aegis-rule ${JSON.stringify({ selector })} */\n${selector}{${body}}`;
  });
  return `<style id="${EDIT_OVERRIDES_STYLE_ID}">\n${blocks.join("\n")}\n</style>`;
}

/** Updates `<style id="__aegis-edit-overrides">` in an HTML page string. */
export function applyHtmlStyleOverrides(
  html: string,
  selector: string,
  styles: Record<string, string>,
  resetSelector = false,
): string {
  const cleanSelector = sanitizeSelector(selector);
  const current = readHtmlStyleOverrides(html);
  if (resetSelector) {
    delete current[cleanSelector];
  } else {
    const next = { ...(current[cleanSelector] ?? {}) };
    for (const [rawProp, rawVal] of Object.entries(styles)) {
      const prop = rawProp.trim();
      if (!VALID_PROP.test(prop)) throw new Error(`Invalid CSS property: ${prop}`);
      const val = sanitizeCssValue(String(rawVal ?? ""));
      if (!val) delete next[prop];
      else next[prop] = val;
    }
    if (Object.keys(next).length) current[cleanSelector] = next;
    else delete current[cleanSelector];
  }
  const tag = renderOverridesStyleTag(current);
  if (OVERRIDE_BLOCK_RE.test(html)) {
    return html.replace(OVERRIDE_BLOCK_RE, () => tag);
  }
  if (!tag) return html;
  const closeHead = /<\/head>/i.exec(html);
  if (closeHead) return html.slice(0, closeHead.index) + tag + "\n" + html.slice(closeHead.index);
  const closeBody = /<\/body>/i.exec(html);
  if (closeBody) return html.slice(0, closeBody.index) + tag + "\n" + html.slice(closeBody.index);
  return html + "\n" + tag;
}

const EDITMODE_RE = /\/\*EDITMODE-BEGIN\*\/([\s\S]*?)\/\*EDITMODE-END\*\//g;

/** Updates `/*EDITMODE-BEGIN*\/{...}/*EDITMODE-END*\/` JSON blocks in HTML/JSX/JS text. */
export function applyEditModeTweaksInText(
  text: string,
  values: Record<string, unknown>,
): { text: string; changed: boolean } {
  let changed = false;
  const next = text.replace(EDITMODE_RE, (full, rawJson: string) => {
    try {
      const parsed = JSON.parse(rawJson.trim());
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return full;
      const updated = { ...(parsed as Record<string, unknown>) };
      let localChanged = false;
      for (const [k, v] of Object.entries(values)) {
        if (Object.prototype.hasOwnProperty.call(updated, k) && JSON.stringify(updated[k]) !== JSON.stringify(v)) {
          updated[k] = v;
          localChanged = true;
        }
      }
      if (!localChanged) return full;
      changed = true;
      return `/*EDITMODE-BEGIN*/${JSON.stringify(updated)}/*EDITMODE-END*/`;
    } catch {
      return full;
    }
  });
  return { text: next, changed };
}

/** Updates `:root { --var: value; }` custom properties inside CSS or HTML `<style>` blocks. */
export function applyCssCustomProperties(
  source: string,
  vars: Record<string, string>,
): { text: string; changed: boolean } {
  const entries = Object.entries(vars).filter(([k]) => /^--[\w-]{1,80}$/.test(k));
  if (!entries.length) return { text: source, changed: false };
  let changed = false;
  let out = source;
  for (const [name, rawVal] of entries) {
    const val = sanitizeCssValue(rawVal);
    if (!val) continue;
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const declRe = new RegExp(`(${escaped}\\s*:\\s*)([^;}\\r\\n]+)`, "g");
    out = out.replace(declRe, (full, prefix: string, oldVal: string) => {
      if (oldVal.trim() === val) return full;
      changed = true;
      return `${prefix}${val}`;
    });
  }
  return { text: out, changed };
}

/** Records a manual user edit in `<Page>.brief.md` under `## Set by hand` when a brief exists (or creates a concise one). */
export async function noteBriefSetByHand(folder: string, pagePath: string, key: string, line: string): Promise<void> {
  const briefRel = pagePath.replace(/\.[^./]+$/, "") + ".brief.md";
  const safeBrief = projectPath(folder, briefRel);
  if (!safeBrief) return;
  const target = join(folder, safeBrief);
  const cleanLine = `- ${key}: ${line}`.replace(/[\r\n]+/g, " ").slice(0, 220);
  let current = "";
  try {
    current = await fs.readFile(target, "utf8");
  } catch {
    await fs.writeFile(target, `## Set by hand\n${cleanLine}\n`, "utf8");
    return;
  }
  const headingRe = /^##\s+Set by hand\s*$/im;
  const match = headingRe.exec(current);
  const prefix = `- ${key}:`;
  if (!match) {
    const trimmed = current.trimEnd();
    await fs.writeFile(target, `${trimmed}\n\n## Set by hand\n${cleanLine}\n`, "utf8");
    return;
  }
  const afterHeading = match.index + match[0].length;
  const rest = current.slice(afterHeading);
  const nextSection = /\n##\s+/.exec(rest);
  const sectionBody = nextSection ? rest.slice(0, nextSection.index) : rest;
  const tail = nextSection ? rest.slice(nextSection.index) : "";
  const lines = sectionBody
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0 && !l.startsWith(prefix));
  lines.push(cleanLine);
  const capped = lines.slice(-16);
  const updated = `${current.slice(0, afterHeading)}\n${capped.join("\n")}\n${tail.replace(/^\n+/, "\n")}`;
  await fs.writeFile(target, updated, "utf8");
}

export async function readProjectFileContent(input: {
  sessionId: string;
  documentId: string;
  path: string;
  revision?: number;
}): Promise<{ path: string; content: string; binary: boolean; size: number }> {
  const doc = projectFor(input.sessionId, input.documentId);
  const rel = checkedPath(doc, input.path);
  let bytes: Buffer;
  if (input.revision !== undefined) {
    bytes = getDesignRepository().projectFile(input.sessionId, doc.id, rel, input.revision);
  } else {
    bytes = await fs.readFile(join(doc.folder!, rel));
  }
  const binary = bytes.subarray(0, 4096).includes(0);
  return {
    path: rel,
    content: binary ? "" : bytes.toString("utf8"),
    binary,
    size: bytes.length,
  };
}

export async function writeProjectFileContent(
  input: { sessionId: string; documentId: string; path: string; content: string; summary?: string },
  author: DesignAuthor,
): Promise<DesignDocument> {
  const doc = projectFor(input.sessionId, input.documentId);
  const rel = checkedPath(doc, input.path);
  if (Buffer.byteLength(input.content, "utf8") > 10_000_000) {
    throw new Error("File exceeds the 10 MB editor limit.");
  }
  const full = join(doc.folder!, rel);
  mkdirSync(dirname(full), { recursive: true });
  await fs.writeFile(full, input.content, "utf8");
  const { document } = await saveProjectVersion(input.sessionId, doc.id, {
    author,
    summary: input.summary?.trim().slice(0, 160) || `Edited ${rel}`,
  });
  return document;
}

export async function applyProjectStyleOverride(
  input: {
    sessionId: string;
    documentId: string;
    pagePath: string;
    selector: string;
    styles: Record<string, string>;
    label?: string;
    resetSelector?: boolean;
  },
  author: DesignAuthor,
): Promise<DesignDocument> {
  const doc = projectFor(input.sessionId, input.documentId);
  const rel = checkedPath(doc, input.pagePath);
  const full = join(doc.folder!, rel);
  const html = await fs.readFile(full, "utf8");
  const updated = applyHtmlStyleOverrides(html, input.selector, input.styles, input.resetSelector);
  if (updated !== html) {
    await fs.writeFile(full, updated, "utf8");
    const targetName = (input.label || input.selector).slice(0, 60);
    if (!input.resetSelector) {
      const summaryPairs = Object.entries(input.styles)
        .filter(([, v]) => v)
        .map(([k, v]) => `${k}=${v}`)
        .join(", ");
      if (summaryPairs) await noteBriefSetByHand(doc.folder!, rel, targetName, summaryPairs);
    }
  }
  const { document } = await saveProjectVersion(input.sessionId, doc.id, {
    author,
    summary: input.resetSelector
      ? `Reset style overrides on ${input.label || rel}`
      : `Styled ${input.label || "element"} in ${rel}`,
  });
  return document;
}

export async function applyProjectTweaks(
  input: {
    sessionId: string;
    documentId: string;
    pagePath: string;
    editModeValues?: Record<string, unknown>;
    cssVars?: Record<string, string>;
  },
  author: DesignAuthor,
): Promise<DesignDocument> {
  const doc = projectFor(input.sessionId, input.documentId);
  const rel = checkedPath(doc, input.pagePath);
  const files = await listProjectFiles(doc.folder!);
  const candidates = files
    .map((f) => f.path)
    .filter((p) => /\.(html?|jsx?|tsx?|css)$/i.test(p))
    .sort((a, b) => (a === rel ? -1 : b === rel ? 1 : a.localeCompare(b)));

  let anyChanged = false;
  for (const fileRel of candidates) {
    const full = join(doc.folder!, fileRel);
    let content: string;
    try {
      content = await fs.readFile(full, "utf8");
    } catch {
      continue;
    }
    let next = content;
    let fileChanged = false;
    if (input.editModeValues && Object.keys(input.editModeValues).length > 0 && /\.(html?|jsx?|tsx?)$/i.test(fileRel)) {
      const res = applyEditModeTweaksInText(next, input.editModeValues);
      if (res.changed) {
        next = res.text;
        fileChanged = true;
      }
    }
    if (input.cssVars && Object.keys(input.cssVars).length > 0 && /\.(html?|css)$/i.test(fileRel)) {
      const res = applyCssCustomProperties(next, input.cssVars);
      if (res.changed) {
        next = res.text;
        fileChanged = true;
      }
    }
    if (fileChanged) {
      await fs.writeFile(full, next, "utf8");
      anyChanged = true;
    }
  }

  // If cssVars were given and didn't exist in any stylesheet yet, persist them on :root in overrides!
  if (!anyChanged && input.cssVars && Object.keys(input.cssVars).length > 0) {
    const fullPage = join(doc.folder!, rel);
    const html = await fs.readFile(fullPage, "utf8");
    const updated = applyHtmlStyleOverrides(html, ":root", input.cssVars, false);
    if (updated !== html) {
      await fs.writeFile(fullPage, updated, "utf8");
      anyChanged = true;
    }
  }

  if (anyChanged) {
    const notes = [
      ...Object.entries(input.editModeValues ?? {}).map(([k, v]) => `${k}=${JSON.stringify(v)}`),
      ...Object.entries(input.cssVars ?? {}).map(([k, v]) => `${k}=${v}`),
    ]
      .slice(0, 8)
      .join(", ");
    if (notes) await noteBriefSetByHand(doc.folder!, rel, "Tweaks", notes);
  }

  const { document } = await saveProjectVersion(input.sessionId, doc.id, {
    author,
    summary: `Saved tweaks on ${rel}`,
  });
  return document;
}

export async function applyProjectTextEdit(
  input: {
    sessionId: string;
    documentId: string;
    pagePath: string;
    oldText: string;
    newText: string;
    selector?: string;
    components?: string[];
    label?: string;
  },
  author: DesignAuthor,
): Promise<{ appliedToSource: boolean; file?: string; document: DesignDocument }> {
  const doc = projectFor(input.sessionId, input.documentId);
  const rel = checkedPath(doc, input.pagePath);
  const oldTrimmed = input.oldText.trim();
  const newTrimmed = input.newText;
  if (!oldTrimmed || oldTrimmed === newTrimmed) {
    return { appliedToSource: true, file: rel, document: doc };
  }

  const files = await listProjectFiles(doc.folder!);
  // Search JSX/TSX/JS files before HTML so component props (e.g. <DesignCanvas title="...">) win over <head><title>.
  const candidates = files
    .map((f) => f.path)
    .filter((p) => /\.(html?|jsx?|tsx?)$/i.test(p))
    .sort((a, b) => {
      const aHtml = /\.html?$/i.test(a) ? 1 : 0;
      const bHtml = /\.html?$/i.test(b) ? 1 : 0;
      if (aHtml !== bHtml) return aHtml - bHtml;
      return a === rel ? -1 : b === rel ? 1 : a.localeCompare(b);
    });

  const escaped = oldTrimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Match either >oldText< in markup/JSX or "oldText" / 'oldText' / `oldText` in props/strings.
  const combinedRe = new RegExp(`(>\\s*)(${escaped})(\\s*<)|(["'\`])(${escaped})\\4`, "g");

  type MatchSpan = { start: number; end: number; replacement: string };
  type FileHits = { fileRel: string; content: string; spans: MatchSpan[] };

  const collectSpans = (content: string, isHtml: boolean): MatchSpan[] => {
    // Never treat <head>...</head> (<title>, <meta>) as editable canvas body copy.
    let headStart = -1;
    let headEnd = -1;
    if (isHtml) {
      const hm = /<head\b[^>]*>[\s\S]*?<\/head>/i.exec(content);
      if (hm) {
        headStart = hm.index;
        headEnd = hm.index + hm[0].length;
      }
    }
    const spans: MatchSpan[] = [];
    for (const m of content.matchAll(combinedRe)) {
      const idx = m.index ?? 0;
      if (headStart >= 0 && idx >= headStart && idx < headEnd) continue;
      if (m[1] !== undefined && m[3] !== undefined) {
        const safeHtmlText = newTrimmed.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        spans.push({ start: idx, end: idx + m[0].length, replacement: `${m[1]}${safeHtmlText}${m[3]}` });
      } else if (m[4] !== undefined) {
        const quote = m[4];
        const safeJsText = newTrimmed
          .split("\\")
          .join("\\\\")
          .split(quote)
          .join(`\\${quote}`)
          .replace(/\r?\n/g, "\\n");
        spans.push({ start: idx, end: idx + m[0].length, replacement: `${quote}${safeJsText}${quote}` });
      }
    }
    return spans;
  };

  const allHits: FileHits[] = [];
  for (const fileRel of candidates) {
    const content = await fs.readFile(join(doc.folder!, fileRel), "utf8").catch(() => "");
    if (!content) continue;
    const spans = collectSpans(content, /\.html?$/i.test(fileRel));
    if (spans.length > 0) allHits.push({ fileRel, content, spans });
  }

  let chosen: { fileRel: string; content: string; span: MatchSpan } | null = null;
  const totalSpans = allHits.reduce((sum, h) => sum + h.spans.length, 0);

  if (totalSpans === 1 && allHits.length === 1) {
    chosen = { fileRel: allHits[0].fileRel, content: allHits[0].content, span: allHits[0].spans[0] };
  } else if (totalSpans > 1 && input.components?.length) {
    // Disambiguate using innermost React component name from fiber stack (e.g. HomeScreen, HeroCard).
    for (const compName of [...input.components].reverse()) {
      const compEsc = compName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const compDefRe = new RegExp(`(?:function\\s+${compEsc}\\b|(?:const|let|var)\\s+${compEsc}\\s*=)`);
      const matchingFiles = allHits.filter((h) => compDefRe.test(h.content));
      if (matchingFiles.length === 1 && matchingFiles[0].spans.length === 1) {
        chosen = {
          fileRel: matchingFiles[0].fileRel,
          content: matchingFiles[0].content,
          span: matchingFiles[0].spans[0],
        };
        break;
      }
    }
  }

  if (chosen) {
    const replaced =
      chosen.content.slice(0, chosen.span.start) +
      chosen.span.replacement +
      chosen.content.slice(chosen.span.end);
    await fs.writeFile(join(doc.folder!, chosen.fileRel), replaced, "utf8");
    await noteBriefSetByHand(doc.folder!, rel, input.label || "Copy", JSON.stringify(newTrimmed.slice(0, 80)));
    const { document } = await saveProjectVersion(input.sessionId, doc.id, {
      author,
      summary: `Edited text in ${chosen.fileRel}`,
    });
    return { appliedToSource: true, file: chosen.fileRel, document };
  }

  return { appliedToSource: false, document: doc };
}

export async function restoreProjectVersionOnDisk(
  sessionId: string,
  documentId: string,
  rev: number,
  expectedRevision: number,
  author: DesignAuthor,
  summary?: string,
): Promise<DesignDocument> {
  const repo = getDesignRepository();
  const current = projectFor(sessionId, documentId);
  if (current.revision !== expectedRevision) {
    throw new Error("REVISION_CONFLICT: the design changed; refresh before restoring.");
  }
  const target = repo.read(sessionId, documentId, rev);
  const folder = current.folder!;
  const targetFiles = target.files ?? [];
  const targetSet = new Set(targetFiles.map((f) => f.path));
  const diskFiles = await listProjectFiles(folder);

  for (const existing of diskFiles) {
    if (!targetSet.has(existing.path)) {
      const safe = projectPath(folder, existing.path);
      if (safe) await fs.unlink(join(folder, safe)).catch(() => {});
    }
  }
  for (const f of targetFiles) {
    const safe = projectPath(folder, f.path);
    if (!safe) continue;
    const bytes = repo.projectFile(sessionId, documentId, safe, rev);
    const full = join(folder, safe);
    mkdirSync(dirname(full), { recursive: true });
    await fs.writeFile(full, bytes);
  }
  const { document } = await saveProjectVersion(sessionId, documentId, {
    author,
    summary: summary?.trim().slice(0, 160) || `Restored v${rev}`,
  });
  return document;
}

/** Bundles a project HTML page into a single self-contained HTML file by inlining local CSS, scripts and images. */
export async function bundleStandaloneProjectHtml(folder: string, pagePath: string): Promise<string> {
  const realRoot = await fs.realpath(folder);
  const relPage = projectPath(folder, pagePath);
  if (!relPage) throw new Error("Page is outside the project folder.");
  const pageDir = dirname(join(folder, relPage));
  let html = await fs.readFile(join(folder, relPage), "utf8");

  const resolveLocal = async (ref: string, baseDir: string): Promise<string | null> => {
    const clean = ref.trim().split(/[?#]/)[0];
    if (!clean || /^(?:https?:|data:|blob:|mailto:|tel:|\/\/|#)/i.test(clean)) return null;
    const candidate = clean.startsWith("/") ? join(folder, clean.slice(1)) : join(baseDir, clean);
    try {
      const real = await fs.realpath(candidate);
      if (!isInside(realRoot, real)) return null;
      return real;
    } catch {
      return null;
    }
  };

  const inlineCss = async (css: string, cssDir: string, seen = new Set<string>()): Promise<string> => {
    let out = css;
    // Inline local @import rules before url() rewriting so imported @keyframes / variables survive offline.
    const importMatches = [...out.matchAll(/@import\s+(?:url\(\s*)?(['"])([^'"]+)\1(?:\s*\))?([^;]*);/gi)];
    for (const m of importMatches) {
      const local = await resolveLocal(m[2], cssDir);
      if (!local || seen.has(local)) continue;
      const imported = await fs.readFile(local, "utf8").catch(() => null);
      if (imported === null) continue;
      const nextSeen = new Set(seen);
      nextSeen.add(local);
      const resolved = await inlineCss(imported, dirname(local), nextSeen);
      const media = m[3].trim();
      const wrapped = media ? `@media ${media} {\n${resolved}\n}` : resolved;
      out = out.replace(m[0], () => wrapped);
    }
    const matches = [...out.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)];
    for (const m of matches) {
      const local = await resolveLocal(m[2], cssDir);
      if (!local) continue;
      const mime = MIME_BY_EXT[extname(local).toLowerCase()];
      if (!mime) continue;
      const bytes = await fs.readFile(local).catch(() => null);
      if (!bytes || bytes.length > 4_000_000) continue;
      out = out.replace(m[0], () => `url("data:${mime};base64,${bytes.toString("base64")}")`);
    }
    return out;
  };

  // Inline local @import / url() inside existing <style> blocks
  const styleMatches = [...html.matchAll(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi)];
  for (const m of styleMatches) {
    const inlined = await inlineCss(m[2], pageDir);
    if (inlined !== m[2]) {
      html = html.replace(m[0], () => `${m[1]}${inlined.replace(/<\/style/gi, "<\\/style")}${m[3]}`);
    }
  }

  // Inline <link rel="stylesheet" href="...">
  const linkMatches = [...html.matchAll(/<link\b[^>]*\brel=["']stylesheet["'][^>]*>/gi)];
  for (const m of linkMatches) {
    const hrefMatch = /\bhref=["']([^"']+)["']/i.exec(m[0]);
    if (!hrefMatch) continue;
    const local = await resolveLocal(hrefMatch[1], pageDir);
    if (!local) continue;
    const css = await fs.readFile(local, "utf8").catch(() => null);
    if (css === null) continue;
    const inlinedCss = await inlineCss(css, dirname(local), new Set([local]));
    html = html.replace(m[0], () => `<style>\n${inlinedCss.replace(/<\/style/gi, "<\\/style")}\n</style>`);
  }

  // Inline local <script ... src="..."> (leaves https://unpkg.com CDN scripts intact)
  const deferredScripts: string[] = [];
  const scriptMatches = [...html.matchAll(/<script\b([^>]*)\bsrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi)];
  for (const m of scriptMatches) {
    const local = await resolveLocal(m[2], pageDir);
    if (!local) continue;
    const code = await fs.readFile(local, "utf8").catch(() => null);
    if (code === null) continue;
    const rawAttrs = `${m[1]} ${m[3]}`;
    const typeMatch = /\btype=["']([^"']+)["']/i.exec(rawAttrs);
    const scriptType = typeMatch?.[1].trim().toLowerCase() ?? "";
    const isDeferredClassic =
      /\bdefer(?:\s*=\s*(?:["'][^"']*["']|[^\s>]+))?(?=\s|$)/i.test(rawAttrs) &&
      scriptType !== "module" &&
      scriptType !== "text/babel";
    const attrs = rawAttrs
      .replace(/\b(?:defer|async)\b(?:\s*=\s*(?:["'][^"']*["']|[^\s>]+))?/gi, "")
      .replace(/\b(?:integrity|crossorigin)\s*=\s*(?:["'][^"']*["']|[^\s>]+)/gi, "")
      .replace(/\s+/g, " ")
      .trim();
    const tag = `<script${attrs ? ` ${attrs}` : ""}>\n${code.replace(/<\/script/gi, "<\\/script")}\n</script>`;
    if (isDeferredClassic) {
      // Inline classic scripts ignore `defer`; move them before </body> so DOM/canvas queries succeed.
      html = html.replace(m[0], () => "");
      deferredScripts.push(tag);
    } else {
      html = html.replace(m[0], () => tag);
    }
  }
  if (deferredScripts.length) {
    const block = deferredScripts.join("\n");
    if (/<\/body>/i.test(html)) {
      html = html.replace(/<\/body>/i, () => `${block}\n</body>`);
    } else {
      html += `\n${block}`;
    }
  }

  // Inline local <img src="..."> as data URLs
  const imgMatches = [...html.matchAll(/(<img\b[^>]*\bsrc=["'])([^"']+)(["'][^>]*>)/gi)];
  for (const m of imgMatches) {
    const local = await resolveLocal(m[2], pageDir);
    if (!local) continue;
    const mime = MIME_BY_EXT[extname(local).toLowerCase()];
    if (!mime || !existsSync(local)) continue;
    const bytes = await fs.readFile(local).catch(() => null);
    if (!bytes || bytes.length > 4_000_000) continue;
    html = html.replace(m[0], () => `${m[1]}data:${mime};base64,${bytes.toString("base64")}${m[3]}`);
  }

  return html;
}
