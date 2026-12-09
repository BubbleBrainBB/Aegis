import { parse, serialize, type DefaultTreeAdapterMap } from "parse5";
import { readBoardTokens } from "../../shared/design-tokens";
import { designSystemTokens, type DesignSystemPack } from "../../shared/design-system-pack";
import type { DesignBoard, DesignDocument } from "../../shared/design-types";

/**
 * Fast static guidance returned immediately on design_update / design_read:
 * - hardcoded hex colors that already exist as tokens
 * - untokened palettes on multi-color boards
 * - repeated DOM blocks that could share classes/components
 * - placeholder copy or fake company logo clichés
 * - existing shared palette/fonts across boards on design_read
 */

const REPEATS_THRESHOLD = 3;
const MAX_REPEAT_NOTES = 2;
const UNTOKENED_COLORS = 4;
const MIN_EXISTING_STYLE_BOARDS = 2;

const GENERIC_FONTS = new Set([
  "serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui",
  "ui-sans-serif", "ui-serif", "ui-monospace", "inherit", "initial", "unset",
  "-apple-system", "blinkmacsystemfont",
]);

const SKIP_REPEAT_TAGS = new Set([
  "html", "head", "body", "style", "script", "svg", "g", "path", "defs",
  "table", "thead", "tbody", "tfoot", "tr", "td", "th", "ul", "ol", "li", "select", "option",
  "aegis-use",
]);

const PLACEHOLDER_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\blorem\s+ipsum\b/i, label: '"Lorem ipsum" placeholder copy' },
  { re: /\byour\s+(?:text|headline|title|copy)\s+here\b/i, label: '"Your text here" placeholder' },
  { re: /\b(?:acme(?:\s+corp)?|globex|initech|hooli)\b/i, label: 'fake cliché brand name (Acme/Globex/Initech/Hooli) — use design_logos or grounded names' },
];

type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];
type ParentNode = DefaultTreeAdapterMap["parentNode"];

function isElement(node: Node): node is Element {
  return "tagName" in node;
}

function attrOf(el: Element, name: string): string | undefined {
  return el.attrs.find((a) => a.name === name)?.value;
}

function normalHex(raw: string): string | null {
  const body = raw.slice(1).toLowerCase();
  if (body.length === 3) return `#${body[0]}${body[0]}${body[1]}${body[1]}${body[2]}${body[2]}`;
  return body.length === 6 ? `#${body}` : null;
}

function stripCssNoise(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/url\([^)]*\)/gi, " ")
    .replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, " ");
}

function authoredCss(html: string): { sheets: string[]; inline: string[] } {
  const sheets = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1] ?? "");
  const inline = [...html.matchAll(/\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map((m) =>
    (m[1] ?? m[2] ?? "").replace(/&quot;/g, '"').replace(/&amp;/g, "&"),
  );
  return { sheets, inline };
}

/**
 * Extract non-black/white hex colors from CSS declaration values.
 * When `excludeTokenDefs` is true, skips custom property declarations (`--foo: #hex`)
 * so token definitions on `:root`, `html`, or `body` never self-trigger hardcoded-color warnings.
 */
function hexesInCss(css: string, sheet: boolean, excludeTokenDefs = true): Set<string> {
  const clean = stripCssNoise(css);
  const bodies = sheet ? [...clean.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1] ?? "") : [clean];
  const found = new Set<string>();
  for (const body of bodies) {
    for (const rawDecl of body.split(";")) {
      const colon = rawDecl.indexOf(":");
      if (colon === -1) continue;
      const prop = rawDecl.slice(0, colon).trim();
      if (excludeTokenDefs && prop.startsWith("--")) continue;
      const val = rawDecl.slice(colon + 1);
      for (const m of val.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) {
        const hex = normalHex(m[0]);
        if (hex && hex !== "#000000" && hex !== "#ffffff") found.add(hex);
      }
    }
  }
  return found;
}

function fontsInCss(css: string): Set<string> {
  const found = new Set<string>();
  for (const m of css.matchAll(/font-family\s*:\s*([^;}\n]+)/gi)) {
    const first = (m[1] ?? "")
      .split(",")[0]
      ?.trim()
      .replace(/^['"]|['"]$/g, "");
    if (!first || first.startsWith("var(") || GENERIC_FONTS.has(first.toLowerCase())) continue;
    found.add(first);
  }
  return found;
}

/**
 * Remove design_starter device frame/chrome (bezels, status bars, toolbars, wrapper styles)
 * using parse5 (matching adherence.ts) so starter colors/styles never cause false notes.
 */
function stripStarterChrome(html: string): string {
  if (!html.includes("data-aegis-starter=")) return html;
  const doc = parse(html);
  const strip = (parent: ParentNode): boolean => {
    let holds = false;
    parent.childNodes = parent.childNodes.filter((node) => {
      if (!isElement(node)) return true;
      const starter = attrOf(node, "data-aegis-starter");
      if (starter === "chrome") return false;
      if (starter === "content") {
        holds = true;
        node.attrs = node.attrs.filter((a) => a.name !== "style");
        return true;
      }
      if (strip(node)) {
        holds = true;
        node.attrs = node.attrs.filter((a) => a.name !== "style");
      }
      return true;
    });
    return holds;
  };
  strip(doc);
  return serialize(doc);
}

function visibleText(html: string): string {
  const body = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(html)?.[1] ?? html;
  return body
    .replace(/<(style|script|svg)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function subtreeMetrics(el: Element, depth = 0): { sig: string; count: number } {
  const children = el.childNodes.filter(isElement);
  if (depth >= 3 || !children.length) return { sig: el.tagName, count: 1 };
  let count = 1;
  const parts: string[] = [];
  for (const child of children.slice(0, 12)) {
    const m = subtreeMetrics(child, depth + 1);
    count += m.count;
    parts.push(m.sig);
  }
  return { sig: `${el.tagName}(${parts.join(",")})`, count };
}

function labelForElement(el: Element): string {
  const layer = attrOf(el, "data-aegis-layer-name");
  if (layer) return layer;
  const cls = attrOf(el, "class")?.trim().split(/\s+/)[0];
  return cls ? `${el.tagName}.${cls}` : el.tagName;
}

function findRepeatedBlocks(html: string): Array<{ label: string; count: number }> {
  const doc = parse(html);
  const groups = new Map<string, { label: string; count: number; size: number }>();

  const walk = (parent: ParentNode) => {
    for (const node of parent.childNodes) {
      if (!isElement(node)) continue;
      if (attrOf(node, "data-aegis-starter")) continue;
      if (!SKIP_REPEAT_TAGS.has(node.tagName)) {
        const { sig, count } = subtreeMetrics(node);
        if (count >= 3 && count <= 24) {
          const prev = groups.get(sig);
          if (prev) prev.count += 1;
          else groups.set(sig, { label: labelForElement(node), count: 1, size: count });
        }
      }
      if (node.tagName !== "svg" && node.tagName !== "style" && node.tagName !== "script") {
        walk(node);
      }
    }
  };
  walk(doc);

  return [...groups.values()]
    .filter((g) => g.count >= REPEATS_THRESHOLD)
    .sort((a, b) => b.size * b.count - a.size * a.count)
    .slice(0, MAX_REPEAT_NOTES)
    .map(({ label, count }) => ({ label, count }));
}

/** Immediate write-time notes returned with design_update so issues are caught on the spot. */
export function boardWriteNotes(
  board: Pick<DesignBoard, "name" | "html">,
  systemPack?: DesignSystemPack | null,
): string[] {
  const html = stripStarterChrome(board.html);
  if (!html.trim()) return [];
  const notes: string[] = [];

  const { sheets, inline } = authoredCss(html);
  const hexes = new Set<string>([
    ...sheets.flatMap((s) => [...hexesInCss(s, true, true)]),
    ...inline.flatMap((s) => [...hexesInCss(s, false, true)]),
  ]);

  const systemTokens = systemPack?.css ? designSystemTokens(systemPack.css) : [];
  const boardTokens = readBoardTokens(html);
  const allTokens = [...systemTokens, ...boardTokens];

  const byHex = new Map<string, string>();
  for (const t of allTokens) {
    if (!t.value.startsWith("#")) continue;
    const hex = normalHex(t.value);
    if (hex && !byHex.has(hex)) byHex.set(hex, t.name);
  }

  if (byHex.size > 0) {
    const matched = [...hexes].filter((h) => byHex.has(h));
    if (matched.length >= 2) {
      const pairs = matched
        .slice(0, 4)
        .map((h) => `${h} → var(${byHex.get(h)})`)
        .join(", ");
      notes.push(
        `TOKENS (${board.name}): hardcoded ${matched.length} colors already defined as tokens (${pairs}${matched.length > 4 ? ", …" : ""}). Use var(--…) so changes stay consistent.`,
      );
    }
  } else if (hexes.size >= UNTOKENED_COLORS) {
    notes.push(
      `TOKENS (${board.name}): hardcoded ${hexes.size} colors with no :root tokens. Define a compact :root palette (--bg, --text, --muted, --accent, --line) so sibling boards share one system.`,
    );
  }

  const text = visibleText(html);
  for (const { re, label } of PLACEHOLDER_PATTERNS) {
    if (re.test(text)) {
      notes.push(`CONTENT (${board.name}): found ${label}. Replace with realistic, subject-grounded content.`);
      break;
    }
  }

  if (!html.includes("<aegis-use")) {
    const repeats = findRepeatedBlocks(html);
    for (const r of repeats) {
      notes.push(
        `REUSE (${board.name}): ${r.count} blocks share the same structure ("${r.label}"). Keep shared CSS classes consistent across every copy (or reuse a design-system component if available).`,
      );
    }
  }

  return notes;
}

export interface ExistingCanvasStyle {
  boards: number;
  colors: { value: string; boards: number }[];
  fonts: { family: string; boards: number }[];
  brief: string;
}

function tally(perBoard: Set<string>[], limit: number): { value: string; boards: number }[] {
  const counts = new Map<string, number>();
  for (const set of perBoard) {
    for (const v of set) counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return [...counts]
    .map(([value, boards]) => ({ value, boards }))
    .sort((a, b) => b.boards - a.boards || a.value.localeCompare(b.value))
    .slice(0, limit);
}

/**
 * Summarizes the palette & typography established by existing boards on a design
 * with no explicit design system, so new boards stay visually cohesive.
 */
export function extractExistingStyle(doc: Pick<DesignDocument, "boards" | "system">): ExistingCanvasStyle | null {
  if (doc.boards.length < MIN_EXISTING_STYLE_BOARDS) return null;
  if (doc.system && doc.system !== "none") return null;

  const perBoardColors: Set<string>[] = [];
  const perBoardFonts: Set<string>[] = [];

  for (const board of doc.boards) {
    const html = stripStarterChrome(board.html);
    const { sheets, inline } = authoredCss(html);
    const tokenColors = new Set<string>();
    for (const t of readBoardTokens(html)) {
      const hex = t.value.startsWith("#") ? normalHex(t.value) : null;
      if (hex && hex !== "#000000" && hex !== "#ffffff") tokenColors.add(hex);
    }
    const usedColors = new Set<string>([
      ...tokenColors,
      ...sheets.flatMap((s) => [...hexesInCss(s, true, false)]),
      ...inline.flatMap((s) => [...hexesInCss(s, false, false)]),
    ]);
    const usedFonts = new Set<string>([
      ...sheets.flatMap((s) => [...fontsInCss(s)]),
      ...inline.flatMap((s) => [...fontsInCss(s)]),
    ]);
    perBoardColors.push(usedColors);
    perBoardFonts.push(usedFonts);
  }

  const colors = tally(perBoardColors, 8).filter((c) => c.boards >= 2);
  const fonts = tally(perBoardFonts, 4).filter((f) => f.boards >= 2).map(({ value, boards }) => ({ family: value, boards }));
  if (!colors.length && !fonts.length) return null;

  const parts: string[] = [];
  if (colors.length) parts.push(`shared colors: ${colors.map((c) => `${c.value} (${c.boards} boards)`).join(", ")}`);
  if (fonts.length) parts.push(`fonts: ${fonts.map((f) => `${f.family} (${f.boards} boards)`).join(", ")}`);
  const brief = `This design already has an established look across ${doc.boards.length} boards (${parts.join("; ")}). Match these tokens, typefaces and spacing on new boards instead of inventing a new palette.`;

  return { boards: doc.boards.length, colors, fonts, brief };
}
