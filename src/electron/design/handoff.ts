import { copyFileSync, mkdirSync, readdirSync, statSync, writeFileSync } from "fs";
import { dirname, join, relative } from "path";
import { parse, serialize, type DefaultTreeAdapterMap } from "parse5";
import { getDesignRepository } from "./service";
import { designProjectRoot } from "./styles";
import { readBoardTokens } from "../../shared/design-tokens";
import { randomUUID } from "crypto";
import { renderSystemFor } from "./service";
import { designFrameHtml } from "./html";
import { isDesignComponent, designLogicOf } from "../../shared/design-component";
import { designSystemTokens, type DesignSystemPack } from "../../shared/design-system-pack";

export type DesignHandoffFormat = "reference" | "clean-html" | "react";

type P5Node = DefaultTreeAdapterMap["node"];
type P5Element = DefaultTreeAdapterMap["element"];
const isP5Element = (n: P5Node): n is P5Element => "tagName" in n;

const STRIP_ATTRS = new Set([
  "data-aegis-node-id",
  "data-aegis-layer-name",
  "data-aegis-locked",
  "data-aegis-draft",
  "data-aegis-frame",
  "data-aegis-tweaks",
]);

const BOOLEAN_ATTRS = new Set([
  "disabled", "checked", "required", "readonly", "hidden", "multiple", "selected",
  "open", "controls", "loop", "muted", "playsinline", "novalidate", "autofocus",
]);

const VOID_TAGS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr",
]);

const JSX_ATTR_MAP: Record<string, string> = {
  class: "className",
  for: "htmlFor",
  tabindex: "tabIndex",
  readonly: "readOnly",
  maxlength: "maxLength",
  minlength: "minLength",
  colspan: "colSpan",
  rowspan: "rowSpan",
  autocomplete: "autoComplete",
  autofocus: "autoFocus",
  autoplay: "autoPlay",
  contenteditable: "contentEditable",
  crossorigin: "crossOrigin",
  novalidate: "noValidate",
  spellcheck: "spellCheck",
  viewbox: "viewBox",
  preserveaspectratio: "preserveAspectRatio",
  "stroke-width": "strokeWidth",
  "stroke-linecap": "strokeLinecap",
  "stroke-linejoin": "strokeLinejoin",
  "stroke-dasharray": "strokeDasharray",
  "stroke-dashoffset": "strokeDashoffset",
  "stroke-opacity": "strokeOpacity",
  "fill-rule": "fillRule",
  "fill-opacity": "fillOpacity",
  "clip-rule": "clipRule",
  "clip-path": "clipPath",
  "stop-color": "stopColor",
  "stop-opacity": "stopOpacity",
  "font-size": "fontSize",
  "font-weight": "fontWeight",
  "font-family": "fontFamily",
  "text-anchor": "textAnchor",
  "dominant-baseline": "dominantBaseline",
  "xmlns:xlink": "xmlnsXlink",
  "xlink:href": "xlinkHref",
};

const pascalOf = (text: string, fallback: string) => {
  const cleaned = text
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join("");
  const safe = cleaned.replace(/^[^A-Za-z_]+/, "");
  return safe.slice(0, 48) || fallback;
};

function rewriteAssets(text: string, assetMap: ReadonlyMap<string, string>): string {
  if (!assetMap.size) return text;
  return text.replace(/aegis-asset:(img_[0-9a-f]{16})/g, (m, id: string) => assetMap.get(id) ?? m);
}

/**
 * Strip Aegis canvas-internal attributes (`data-aegis-node-id`, `data-aegis-layer-name`,
 * `data-aegis-locked`, etc.), unwrap starter device chrome when present, preserve board
 * styles/animations/scripts (excluding Aegis frame-owned scripts), ensure Standards Mode
 * + UTF-8, and rewrite `aegis-asset:<id>` references to relative image paths.
 */
export function cleanBoardHtml(html: string, assetMap: ReadonlyMap<string, string> = new Map()): string {
  const rewritten = rewriteAssets(html, assetMap);
  const doc = parse(rewritten);
  const findEl = (parent: DefaultTreeAdapterMap["parentNode"], pred: (e: P5Element) => boolean): P5Element | undefined => {
    for (const c of parent.childNodes) {
      if (!isP5Element(c)) continue;
      if (pred(c)) return c;
      const hit = findEl(c, pred);
      if (hit) return hit;
    }
    return undefined;
  };
  const isFrameScript = (e: P5Element) => e.tagName === "script" && e.attrs.some((a) => a.name === "data-aegis-frame");
  const body = findEl(doc, (e) => e.tagName === "body");
  if (body) {
    // Unwrap device starter chrome so exported code has the app content, not the bezel,
    // while preserving the content wrapper's class/style and any nested <style> or board <script> blocks.
    const starterContent = findEl(body, (e) => e.attrs.some((a) => a.name === "data-aegis-starter" && a.value === "content"));
    if (starterContent) {
      const preservedNodes: P5Element[] = [];
      const collectBodyPreserved = (parent: DefaultTreeAdapterMap["parentNode"]) => {
        for (const c of parent.childNodes) {
          if (!isP5Element(c)) continue;
          if (c === starterContent) continue;
          if (c.tagName === "style" || (c.tagName === "script" && !isFrameScript(c))) preservedNodes.push(c);
          else collectBodyPreserved(c);
        }
      };
      collectBodyPreserved(body);
      starterContent.attrs = starterContent.attrs.filter((a) => a.name !== "data-aegis-starter");
      const hasWrapperAttrs = starterContent.attrs.some((a) => !STRIP_ATTRS.has(a.name) && !a.name.toLowerCase().startsWith("on"));
      body.childNodes = hasWrapperAttrs ? [...preservedNodes, starterContent] : [...preservedNodes, ...starterContent.childNodes];
      for (const c of body.childNodes) (c as { parentNode: unknown }).parentNode = body;
    }
  }
  const cleanTree = (parent: DefaultTreeAdapterMap["parentNode"]) => {
    parent.childNodes = parent.childNodes.filter((n) => {
      if (!isP5Element(n)) return true;
      if (isFrameScript(n)) return false;
      if (n.attrs.some((a) => a.name === "data-aegis-starter" && a.value === "chrome")) return false;
      n.attrs = n.attrs.filter((a) => !STRIP_ATTRS.has(a.name) && !a.name.toLowerCase().startsWith("on"));
      cleanTree(n);
      return true;
    });
  };
  cleanTree(doc);
  const head = findEl(doc, (e) => e.tagName === "head");
  if (head) {
    const hasCharset = head.childNodes.some(
      (n) => isP5Element(n) && n.tagName === "meta" && n.attrs.some((a) => a.name.toLowerCase() === "charset"),
    );
    if (!hasCharset) {
      const meta = {
        nodeName: "meta",
        tagName: "meta",
        attrs: [{ name: "charset", value: "utf-8" }],
        namespaceURI: head.namespaceURI,
        childNodes: [],
        parentNode: head,
      } as unknown as P5Element;
      head.childNodes.unshift(meta);
    }
  }
  const serialized = serialize(doc);
  return /^<!doctype\s+html>/i.test(serialized) ? serialized : `<!DOCTYPE html>${serialized}`;
}

/**
 * Produces a standalone, browser-playable Clean HTML document for a board.
 * Interactive component boards (`isDesignComponent`) retain their logic/props and
 * embed the Aegis play-mode runtime (without canvas-internal layer IDs) so loops,
 * state transitions and animations play identically to preview; static boards keep
 * CSS animations, SVG animations, and any board `<canvas>`/`<script>` animations.
 */
export function exportCleanBoardHtml(
  html: string,
  options: {
    assetMap?: ReadonlyMap<string, string>;
    system?: DesignSystemPack | null;
    systemCssHref?: string;
  } = {},
): string {
  if (isDesignComponent(html)) {
    const cleaned = cleanBoardHtml(html);
    return designFrameHtml(cleaned, randomUUID(), false, {
      mode: "play",
      system: options.system ?? null,
      preserveLayers: false,
    });
  }
  let out = cleanBoardHtml(html, options.assetMap ?? new Map());
  if (options.systemCssHref) {
    const href = options.systemCssHref.replace(/["<>]/g, "");
    const headMatch = /<head[^>]*>(?:\s*<meta\b[^>]*charset=[^>]*>)?/i.exec(out);
    if (headMatch) {
      const insertAt = headMatch.index + headMatch[0].length;
      out = out.slice(0, insertAt) + `<link rel="stylesheet" href="${href}">` + out.slice(insertAt);
    }
  }
  return out;
}

/** Split CSS inline style declarations on `;` only outside parentheses and quotes (preserves `url(data:...;base64,...)`). */
function splitStyleDeclarations(styleStr: string): string[] {
  const parts: string[] = [];
  let current = "";
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < styleStr.length; i++) {
    const ch = styleStr[i];
    if (quote) {
      current += ch;
      if (ch === quote && styleStr[i - 1] !== "\\") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === "(") {
      depth++;
      current += ch;
    } else if (ch === ")") {
      if (depth > 0) depth--;
      current += ch;
    } else if (ch === ";" && depth === 0) {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  if (current) parts.push(current);
  return parts;
}

function cssStyleToJsxObject(styleStr: string): string {
  const entries: string[] = [];
  for (const part of splitStyleDeclarations(styleStr)) {
    const colon = part.indexOf(":");
    if (colon < 0) continue;
    const rawKey = part.slice(0, colon).trim();
    const rawVal = part.slice(colon + 1).trim();
    if (!rawKey || !rawVal) continue;
    const key = rawKey.startsWith("--")
      ? JSON.stringify(rawKey)
      : rawKey.toLowerCase().replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
    entries.push(`${key}: ${JSON.stringify(rawVal)}`);
  }
  return entries.length ? `{{ ${entries.join(", ")} }}` : "{{}}";
}

function escapeJsxText(text: string): string {
  return text.replace(/[{}<>]/g, (ch) => `{"${ch}"}`);
}

/**
 * Convert a board's HTML into a clean, self-contained TypeScript React component
 * (`.tsx`) plus extracted stylesheet CSS.
 */
export function boardToReactComponent(
  boardName: string,
  html: string,
  assetMap: ReadonlyMap<string, string> = new Map(),
  componentNameOverride?: string,
): { componentName: string; tsx: string; css: string } {
  const componentName = componentNameOverride || pascalOf(boardName, "DesignBoard");
  const cleaned = cleanBoardHtml(html, assetMap);
  const doc = parse(cleaned);
  const styles: string[] = [];
  const collectStyles = (parent: DefaultTreeAdapterMap["parentNode"]) => {
    parent.childNodes = parent.childNodes.filter((n) => {
      if (!isP5Element(n)) return true;
      if (n.tagName === "style") {
        const css = n.childNodes.map((c) => ("value" in c && c.nodeName === "#text" ? c.value : "")).join("");
        if (css.trim()) styles.push(css.trim());
        return false;
      }
      collectStyles(n);
      return true;
    });
  };
  collectStyles(doc);

  const findEl = (parent: DefaultTreeAdapterMap["parentNode"], tag: string): P5Element | undefined => {
    for (const c of parent.childNodes) {
      if (!isP5Element(c)) continue;
      if (c.tagName === tag) return c;
      const hit = findEl(c, tag);
      if (hit) return hit;
    }
    return undefined;
  };
  const body = findEl(doc, "body");
  const renderNode = (node: P5Node, depth: number): string => {
    const indent = "  ".repeat(depth);
    if (node.nodeName === "#text" && "value" in node) {
      if (!node.value.trim()) return "";
      return `${indent}${escapeJsxText(node.value.replace(/\s+/g, " ").trim())}`;
    }
    if (!isP5Element(node)) return "";
    if (node.tagName === "script" || node.tagName === "style") return "";
    const tag = node.tagName;
    const attrs = node.attrs
      .map((a) => {
        const lower = a.name.toLowerCase();
        if (lower.startsWith("on")) return "";
        if (lower === "style") return `style=${cssStyleToJsxObject(a.value)}`;
        const jsxName = JSX_ATTR_MAP[lower] ?? a.name;
        if (!/^[A-Za-z_][\w:-]*$/.test(jsxName)) return "";
        if (BOOLEAN_ATTRS.has(lower) && (a.value === "" || a.value.toLowerCase() === lower || a.value.toLowerCase() === "true")) {
          return jsxName;
        }
        return `${jsxName}=${JSON.stringify(a.value)}`;
      })
      .filter(Boolean);
    const open = attrs.length ? `<${tag} ${attrs.join(" ")}` : `<${tag}`;
    if (VOID_TAGS.has(tag)) return `${indent}${open} />`;
    const children = node.childNodes.map((c) => renderNode(c, depth + 1)).filter(Boolean);
    if (!children.length) return `${indent}${open} />`;
    return `${indent}${open}>\n${children.join("\n")}\n${indent}</${tag}>`;
  };

  const rootNodes = (body?.childNodes ?? []).map((c) => renderNode(c, 3)).filter(Boolean);
  const jsxBody =
    rootNodes.length === 0
      ? "      <div />"
      : rootNodes.length === 1
        ? rootNodes[0]
        : `      <>\n${rootNodes.join("\n")}\n      </>`;
  const css = styles.join("\n\n");
  const cssImport = css ? `import "./${componentName}.css";\n\n` : "";
  const tsx = `import React from "react";\n${cssImport}export function ${componentName}() {\n  return (\n${jsxBody}\n  );\n}\n\nexport default ${componentName};\n`;
  return { componentName, tsx, css };
}

/**
 * Hands boards to the project for implementing: each chosen board's HTML and
 * a README (sizes, tokens, how to use them) under .aegis/design/<design>/.
 * The files are references for the agent that writes the real code; they are
 * not meant to be copied in as they are.
 */
export interface DesignHandoff {
  folder: string;
  absoluteFolder?: string;
  files: string[];
  boards: { name: string; file: string; width: number; height: number }[];
}

export const slugOf = (text: string, fallback: string) =>
  text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || fallback;

export function handOffDesign(input: {
  sessionId: string;
  documentId: string;
  boardIds?: string[];
  format?: DesignHandoffFormat;
}): DesignHandoff {
  const format: DesignHandoffFormat = input.format === "clean-html" || input.format === "react" ? input.format : "reference";
  const root = designProjectRoot(input.sessionId);
  if (!root) throw new Error("This conversation has no project folder to hand the design to.");
  const doc = getDesignRepository().read(input.sessionId, input.documentId);
  if (doc.kind === "project" && doc.folder) {
    const insideRepo = !relative(root, doc.folder).startsWith("..");
    const targetDir = insideRepo ? doc.folder : join(root, ".aegis", "design", slugOf(doc.title, "design"));
    const walkRel = (dir: string, base = dir): string[] => {
      const out: string[] = [];
      let entries: string[] = [];
      try {
        entries = readdirSync(dir);
      } catch {
        return out;
      }
      for (const name of entries) {
        if (name.startsWith(".") || name === "node_modules") continue;
        const full = join(dir, name);
        let st;
        try {
          st = statSync(full);
        } catch {
          continue;
        }
        if (st.isDirectory()) out.push(...walkRel(full, base));
        else if (st.isFile()) out.push(relative(base, full).replace(/\\/g, "/"));
      }
      return out.sort();
    };
    const projectFiles = walkRel(doc.folder);
    if (!projectFiles.length) throw new Error("This design has no files to hand off yet.");
    if (!insideRepo) {
      mkdirSync(targetDir, { recursive: true });
      for (const rel of projectFiles) {
        const dest = join(targetDir, rel);
        mkdirSync(dirname(dest), { recursive: true });
        copyFileSync(join(doc.folder, rel), dest);
      }
    }
    const htmlPages = projectFiles.filter((f) => !f.includes("/") && /\.html?$/i.test(f));
    const boards = htmlPages.map((p) => ({ name: p.replace(/\.html?$/i, ""), file: p, width: 1440, height: 900 }));
    return {
      folder: relative(root, targetDir).replace(/\\/g, "/") || ".",
      absoluteFolder: targetDir,
      files: projectFiles,
      boards,
    };
  }
  const chosen = input.boardIds?.length ? doc.boards.filter((b) => input.boardIds!.includes(b.id)) : doc.boards;
  if (!chosen.length) throw new Error("Choose at least one board.");
  const dir = join(root, ".aegis", "design", slugOf(doc.title, "design"));
  mkdirSync(dir, { recursive: true });
  const pack = renderSystemFor(doc);
  const extra: string[] = [];
  const used = new Set<string>();
  const images = getDesignRepository().assetList(input.sessionId, doc.id).filter((a) => chosen.some((b) => b.html.includes(`aegis-asset:${a.id}`)));
  const assetMap = new Map<string, string>();
  if (images.length) {
    mkdirSync(join(dir, "images"), { recursive: true });
    const data = getDesignRepository().assetData(input.sessionId, doc.id, images.map((a) => a.id));
    for (const a of images) {
      const ext = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "image/svg+xml": "svg" }[a.mime] ?? "bin";
      writeFileSync(join(dir, "images", `${a.id}.${ext}`), Buffer.from(data[a.id].split(",")[1], "base64"));
      extra.push(join("images", `${a.id}.${ext}`));
      assetMap.set(a.id, `./images/${a.id}.${ext}`);
    }
  }
  const boards = chosen.map((b, i) => {
    if (format === "react") {
      const baseName = pascalOf(b.name, `DesignBoard${i + 1}`);
      let componentName = baseName;
      let file = `${componentName}.tsx`;
      let suffix = 2;
      while (used.has(file)) {
        componentName = `${baseName}${suffix++}`;
        file = `${componentName}.tsx`;
      }
      used.add(file);
      const { tsx, css } = boardToReactComponent(b.name, b.html, assetMap, componentName);
      writeFileSync(join(dir, file), tsx, "utf8");
      if (css) {
        const cssFile = `${componentName}.css`;
        writeFileSync(join(dir, cssFile), css, "utf8");
        extra.push(cssFile);
      }
      return { name: b.name, file, width: b.width, height: b.height };
    }
    let file = `${slugOf(b.name, `board-${i + 1}`)}.html`;
    while (used.has(file)) file = file.replace(/(-\d+)?\.html$/, `-${used.size + 1}.html`);
    used.add(file);
    if (format === "clean-html") {
      writeFileSync(
        join(dir, file),
        exportCleanBoardHtml(b.html, {
          assetMap,
          system: pack,
          systemCssHref: pack?.css ? "./design-system.css" : undefined,
        }),
        "utf8",
      );
      if (isDesignComponent(b.html)) {
        mkdirSync(join(dir, "source"), { recursive: true });
        writeFileSync(join(dir, "source", file), cleanBoardHtml(b.html, assetMap), "utf8");
        extra.push(join("source", file));
      }
    } else if (pack || isDesignComponent(b.html)) {
      // A page that renders as on the canvas (its system, components and logic), plus its source.
      writeFileSync(join(dir, file), designFrameHtml(b.html, randomUUID(), false, { mode: "play", system: pack }), "utf8");
      mkdirSync(join(dir, "source"), { recursive: true });
      writeFileSync(join(dir, "source", file), b.html, "utf8");
      extra.push(join("source", file));
    } else writeFileSync(join(dir, file), b.html, "utf8");
    return { name: b.name, file, width: b.width, height: b.height };
  });
  if (pack?.css) {
    writeFileSync(join(dir, "design-system.css"), pack.css, "utf8");
    extra.push("design-system.css");
  }
  const tokens = new Map<string, string>();
  for (const b of chosen) for (const t of readBoardTokens(b.html)) tokens.set(t.name, t.value);
  if ((format === "clean-html" || format === "react") && tokens.size) {
    const tokensCss = `:root {\n${[...tokens.entries()].map(([name, value]) => `  ${name}: ${value};`).join("\n")}\n}\n`;
    writeFileSync(join(dir, "tokens.css"), tokensCss, "utf8");
    extra.push("tokens.css");
  }
  const usedComponents = pack
    ? Object.keys(pack.components).filter((name) => {
        const pattern = new RegExp(`<aegis-use\\b[^>]*component="${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`);
        return chosen.some((b) => pattern.test(b.html));
      })
    : [];
  const interactive = chosen.filter((b) => designLogicOf(b.html));
  const hasSourceDir = extra.some((f) => f.startsWith("source/") || f.startsWith("source\\"));
  const readme = [
    `# ${doc.title}: design handoff`,
    "",
    `From Aegis design ${doc.id}, version ${doc.revision}. Read the latest with design_read if it has changed.`,
    "",
    "## Boards",
    format === "react"
      ? "Clean TypeScript React components (.tsx) with extracted stylesheets (.css) and shared tokens.css."
      : format === "clean-html"
        ? hasSourceDir
          ? "Clean HTML pages with canvas-internal attributes stripped, animations and interactivity preserved for direct browser preview, source/ with clean template + logic source, asset paths rewritten to images/, and shared tokens.css."
          : "Clean HTML pages with canvas-internal attributes stripped, asset paths rewritten to images/, and shared tokens.css."
        : hasSourceDir
          ? "Each opens in a browser as it looks on the canvas; source/ has its design source (template markup, and any logic and props)."
          : "Each is a static HTML page; open it in a browser to see it.",
    ...boards.map((b) => `- ${b.name} (${b.width} × ${b.height}): ${b.file}`),
    "",
    ...(tokens.size ? ["## Tokens", ...[...tokens].map(([name, value]) => `- ${name}: ${value}`), ""] : []),
    ...(images.length
      ? ["## Images", `images/ holds the images the boards use (aegis-asset:<id> in source/ is images/<id>.*): ${images.map((a) => `${a.id} (${a.name}${a.width ? `, ${a.width} × ${a.height}` : ""})`).join(", ")}.`, ""]
      : []),
    ...(pack?.css
      ? [
          `## Design system: ${pack.name}`,
          "design-system.css is what every board loads (tokens, fonts, component classes).",
          ...designSystemTokens(pack.css).slice(0, 40).map((t) => `- ${t.name}: ${t.value.length > 80 ? t.value.slice(0, 80) + "…" : t.value}`),
          ...(usedComponents.length
            ? ["", `Components these boards use (<aegis-use component="…"> in source/): ${usedComponents.join(", ")}. Map each to the project's own component of that role.`]
            : []),
          "",
        ]
      : []),
    ...(interactive.length
      ? [
          "## Interactions",
          hasSourceDir
            ? `${interactive.map((b) => b.name).join(", ")} ${interactive.length === 1 ? "has" : "have"} logic: <script type="text/x-aegis-logic"> in source/ (state and handlers), wired with data-aegis-on-* attributes, {{ }} values and data-aegis-if / data-aegis-for. Implement the same behaviour with the project's state and events.`
            : `${interactive.map((b) => b.name).join(", ")} ${interactive.length === 1 ? "has" : "have"} interactive logic (state, timers and handlers). Implement the same behaviour with the project's state and events.`,
          "",
        ]
      : []),
    "## Implementing",
    "- Build these screens with the project's own components, styles and tokens; the HTML is a reference for layout, type, spacing and copy, not code to paste in.",
    "- Match the layout and hierarchy; where the project already has a pattern for something, use it.",
    ...(chosen.some((b) => b.html.includes("data-aegis-starter"))
      ? ['- Elements marked data-aegis-starter="frame" or "chrome" are a presentation frame (device bezel, status bar, browser or window chrome): build only what is inside data-aegis-starter="content".']
      : []),
    "- Ask before adding a dependency.",
    "",
  ].join("\n");
  writeFileSync(join(dir, "README.md"), readme, "utf8");
  const folder = relative(root, dir);
  return { folder, absoluteFolder: dir, files: [join(folder, "README.md"), ...boards.map((b) => join(folder, b.file)), ...extra.map((f) => join(folder, f))], boards };
}
