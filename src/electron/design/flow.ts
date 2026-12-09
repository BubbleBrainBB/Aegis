import { parse, type DefaultTreeAdapterMap } from "parse5";
import type { DesignBoard, DesignDocument } from "../../shared/design-types";
import { readBoardTokens } from "../../shared/design-tokens";

/**
 * Multi-screen prototype flow graph & cross-board token consistency helpers:
 *   1. `extractDocumentFlows` parses `data-aegis-goto` links across all boards
 *      and flags unresolved targets before Play mode / handoff.
 *   2. `detectTokenDrift` spots `:root` CSS custom properties whose values
 *      diverged across boards in the same document.
 *   3. `syncBoardTokens` propagates `:root` tokens from one board (or explicit
 *      map) onto target boards cleanly while preserving all layer IDs and CSS.
 */

export interface PrototypeFlowLink {
  fromBoardId: string;
  fromBoardName: string;
  target: string;
  label: string;
  resolved: boolean;
  toBoardId?: string;
  toBoardName?: string;
}

export interface DocumentFlowSummary {
  links: PrototypeFlowLink[];
  broken: PrototypeFlowLink[];
}

export interface TokenDriftItem {
  token: string;
  values: { boardId: string; boardName: string; value: string }[];
}

type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];
const isElement = (n: Node): n is Element => "tagName" in n;

function textPreview(el: Element): string {
  const parts: string[] = [];
  const walk = (n: Node) => {
    if (n.nodeName === "#text" && "value" in n) {
      parts.push(n.value);
      return;
    }
    if (isElement(n) && n.tagName !== "script" && n.tagName !== "style") {
      for (const c of n.childNodes) walk(c);
    }
  };
  walk(el);
  return parts.join(" ").replace(/\s+/g, " ").trim().slice(0, 48);
}

function resolveBoardTarget(boards: Pick<DesignBoard, "id" | "name">[], rawTarget: string): Pick<DesignBoard, "id" | "name"> | null {
  const trimmed = rawTarget.trim();
  if (!trimmed) return null;
  const exactId = boards.find((b) => b.id === trimmed);
  if (exactId) return exactId;
  const exactName = boards.find((b) => b.name === trimmed);
  if (exactName) return exactName;
  const lower = trimmed.toLowerCase();
  return boards.find((b) => b.name.trim().toLowerCase() === lower) ?? null;
}

/** Extract all `data-aegis-goto` prototype links across a document's boards. */
export function extractDocumentFlows(doc: { boards: Pick<DesignBoard, "id" | "name" | "html">[] }): DocumentFlowSummary {
  const links: PrototypeFlowLink[] = [];
  const broken: PrototypeFlowLink[] = [];

  for (const board of doc.boards) {
    if (!board.html.includes("data-aegis-goto")) continue;
    const parsed = parse(board.html);
    const visit = (node: Node) => {
      if (!isElement(node)) return;
      if (node.tagName === "script" || node.tagName === "style") return;
      const gotoAttr = node.attrs.find((a) => a.name === "data-aegis-goto");
      if (gotoAttr) {
        const target = gotoAttr.value.trim();
        // Dynamic template expressions like `data-aegis-goto="{{ nextScreen }}"` resolve at runtime, not statically.
        if (target.includes("{{")) {
          for (const c of node.childNodes) visit(c);
          return;
        }
        const resolvedBoard = resolveBoardTarget(doc.boards, target);
        const label =
          textPreview(node) ||
          node.attrs.find((a) => a.name === "aria-label" || a.name === "data-aegis-layer-name")?.value?.trim().slice(0, 48) ||
          node.tagName;
        const link: PrototypeFlowLink = {
          fromBoardId: board.id,
          fromBoardName: board.name,
          target,
          label,
          resolved: !!resolvedBoard,
          ...(resolvedBoard ? { toBoardId: resolvedBoard.id, toBoardName: resolvedBoard.name } : {}),
        };
        links.push(link);
        if (!resolvedBoard) broken.push(link);
      }
      for (const c of node.childNodes) visit(c);
    };
    for (const c of parsed.childNodes) visit(c);
  }
  return { links, broken };
}

/** Write-time warning for unresolved `data-aegis-goto` targets on a single board. */
export function boardFlowWarnings(board: Pick<DesignBoard, "id" | "name" | "html">, allBoards: Pick<DesignBoard, "id" | "name">[]): string[] {
  if (!board.html.includes("data-aegis-goto")) return [];
  const summary = extractDocumentFlows({ boards: [board] });
  const warnings: string[] = [];
  for (const link of summary.links) {
    if (!resolveBoardTarget(allBoards, link.target)) {
      warnings.push(
        `FLOW: "${board.name}" links "${link.label}" → data-aegis-goto="${link.target}", which matches no board yet (create "${link.target}" or fix the target name).`,
      );
    }
  }
  return warnings.slice(0, 4);
}

const normTokenValue = (v: string) => v.trim().toLowerCase().replace(/\s+/g, " ");

/** Detect `:root` CSS custom properties whose values differ across boards in the same document. */
export function detectTokenDrift(doc: Pick<DesignDocument, "boards">): TokenDriftItem[] {
  if (doc.boards.length < 2) return [];
  const byToken = new Map<string, { boardId: string; boardName: string; value: string; norm: string }[]>();
  for (const board of doc.boards) {
    for (const t of readBoardTokens(board.html)) {
      const list = byToken.get(t.name) ?? [];
      list.push({ boardId: board.id, boardName: board.name, value: t.value, norm: normTokenValue(t.value) });
      byToken.set(t.name, list);
    }
  }
  const drifted: TokenDriftItem[] = [];
  for (const [token, entries] of byToken) {
    const distinct = new Set(entries.map((e) => e.norm));
    if (distinct.size > 1) {
      drifted.push({
        token,
        values: entries.map(({ boardId, boardName, value }) => ({ boardId, boardName, value })),
      });
    }
  }
  return drifted.slice(0, 12);
}

/** Mask CSS `/* ... *\/` comments with equal-length spaces so regex offsets stay exact. */
function maskCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, (m) => " ".repeat(m.length));
}

/**
 * Sync `:root` CSS custom properties from `sourceTokens` onto `targetHtml`.
 * Operates strictly inside `<style>` blocks, ignores CSS comments, supports
 * multi-line values, updates matching declarations across all `:root`/`html`/`body`
 * blocks (matching `readBoardTokens`), and appends missing tokens at the end of
 * the last `:root` (or last `<style>`) block so cascade order is preserved.
 */
export function syncBoardTokens(targetHtml: string, sourceTokens: ReadonlyMap<string, string>): { html: string; updated: number; added: number } {
  if (!sourceTokens.size) return { html: targetHtml, updated: 0, added: 0 };
  let updated = 0;
  let added = 0;
  const remaining = new Map(sourceTokens);

  const styleRe = /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi;
  const styleBlocks: { open: string; css: string; close: string; start: number; end: number }[] = [];
  for (const m of targetHtml.matchAll(styleRe)) {
    styleBlocks.push({
      open: m[1],
      css: m[2],
      close: m[3],
      start: m.index!,
      end: m.index! + m[0].length,
    });
  }

  if (styleBlocks.length > 0) {
    for (let si = 0; si < styleBlocks.length; si++) {
      let css = styleBlocks[si].css;
      let masked = maskCssComments(css);
      const blockRe = /(?:^|[}\s,])(?::root|html|body)\s*\{([^{}]*)\}/gi;
      const matches: { bodyStart: number; bodyEnd: number }[] = [];
      for (const bm of masked.matchAll(blockRe)) {
        const full = bm[0];
        const braceAt = full.indexOf("{");
        const bodyStart = bm.index! + braceAt + 1;
        const bodyEnd = bm.index! + full.length - 1;
        matches.push({ bodyStart, bodyEnd });
      }
      // Process blocks from end to start so earlier offsets remain valid.
      for (let bi = matches.length - 1; bi >= 0; bi--) {
        const { bodyStart, bodyEnd } = matches[bi];
        let body = css.slice(bodyStart, bodyEnd);
        const maskedBody = masked.slice(bodyStart, bodyEnd);
        const replacements: { start: number; end: number; value: string; changed: boolean }[] = [];
        for (const [name, value] of sourceTokens) {
          const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          const declRe = new RegExp(`(?:^|[;\\s])${escaped}\\s*:\\s*([^;}]+)`, "gi");
          for (const dm of maskedBody.matchAll(declRe)) {
            const valStart = dm.index! + dm[0].length - dm[1].length;
            const valEnd = dm.index! + dm[0].length;
            const oldVal = body.slice(valStart, valEnd);
            replacements.push({
              start: valStart,
              end: valEnd,
              value,
              changed: normTokenValue(oldVal) !== normTokenValue(value),
            });
            remaining.delete(name);
          }
        }
        replacements.sort((a, b) => b.start - a.start);
        for (const r of replacements) {
          body = body.slice(0, r.start) + r.value + body.slice(r.end);
          if (r.changed) updated++;
        }
        css = css.slice(0, bodyStart) + body + css.slice(bodyEnd);
        masked = maskCssComments(css);
      }
      styleBlocks[si].css = css;
    }

    if (remaining.size > 0) {
      added = remaining.size;
      const appended = [...remaining.entries()].map(([k, v]) => `  ${k}: ${v};`).join("\n");
      // Locate the last :root block across the already-updated <style> blocks so offsets are exact.
      let targetIdx = -1;
      let targetRange: { start: number; end: number } | null = null;
      for (let si = styleBlocks.length - 1; si >= 0 && targetIdx < 0; si--) {
        const masked = maskCssComments(styleBlocks[si].css);
        const rootOnlyRe = /(?:^|[}\s,]):root\s*\{([^{}]*)\}/gi;
        for (const bm of masked.matchAll(rootOnlyRe)) {
          const full = bm[0];
          const braceAt = full.indexOf("{");
          targetIdx = si;
          targetRange = { start: bm.index! + braceAt + 1, end: bm.index! + full.length - 1 };
        }
      }
      if (targetIdx >= 0 && targetRange) {
        const css = styleBlocks[targetIdx].css;
        const body = css.slice(targetRange.start, targetRange.end);
        const needsSemi = body.trim().length > 0 && !body.trim().endsWith(";");
        const newBody = `${body.trimEnd()}${needsSemi ? ";" : ""}\n${appended}\n`;
        styleBlocks[targetIdx].css = css.slice(0, targetRange.start) + newBody + css.slice(targetRange.end);
      } else {
        const last = styleBlocks[styleBlocks.length - 1];
        last.css = `${last.css.trimEnd()}\n:root {\n${appended}\n}\n`;
      }
    }

    let out = "";
    let cursor = 0;
    for (const sb of styleBlocks) {
      out += targetHtml.slice(cursor, sb.start) + sb.open + sb.css + sb.close;
      cursor = sb.end;
    }
    out += targetHtml.slice(cursor);
    return { html: out, updated, added };
  }

  // No <style> tag yet: inject before </head> or at top.
  const rootBlock = `:root {\n${[...sourceTokens.entries()].map(([k, v]) => `  ${k}: ${v};`).join("\n")}\n}\n`;
  added = sourceTokens.size;
  const headClose = /<\/head>/i.exec(targetHtml);
  if (headClose) {
    return {
      html: `${targetHtml.slice(0, headClose.index)}<style>\n${rootBlock}</style>\n${targetHtml.slice(headClose.index)}`,
      updated,
      added,
    };
  }
  return { html: `<style>\n${rootBlock}</style>\n${targetHtml}`, updated, added };
}
