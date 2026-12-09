import type { DesignBoard } from "./design-types";
import { readBoardTokens } from "./design-tokens";

/**
 * Pure, browser- and Node-safe helpers for cross-board CSS token consistency
 * and lightweight prototype link extraction (used by both Electron tools and
 * the React Design Canvas UI).
 */

export interface TokenDriftItem {
  token: string;
  values: { boardId: string; boardName: string; value: string }[];
}

export interface CanvasFlowLink {
  fromBoardId: string;
  fromBoardName: string;
  target: string;
  label: string;
  resolved: boolean;
  toBoardId?: string;
  toBoardName?: string;
}

const normTokenValue = (v: string) => v.trim().toLowerCase().replace(/\s+/g, " ");

/** Mask CSS `/* ... *\/` comments with equal-length spaces so regex offsets stay exact. */
function maskCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, (m) => " ".repeat(m.length));
}

/** Detect `:root` CSS custom properties whose values differ across boards in the same document. */
export function detectTokenDrift(doc: { boards: Pick<DesignBoard, "id" | "name" | "html">[] }): TokenDriftItem[] {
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

/**
 * Sync `:root` CSS custom properties from `sourceTokens` onto `targetHtml`.
 * Operates strictly inside `<style>` blocks, ignores CSS comments, supports
 * multi-line values, updates matching declarations across all `:root`/`html`/`body`
 * blocks (matching `readBoardTokens`), and appends missing tokens at the end of
 * the last `:root` (or last `<style>`) block so cascade order is preserved.
 */
export function syncBoardTokens(
  targetHtml: string,
  sourceTokens: ReadonlyMap<string, string>,
): { html: string; updated: number; added: number } {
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
      for (let bi = matches.length - 1; bi >= 0; bi--) {
        const { bodyStart, bodyEnd } = matches[bi];
        let body = css.slice(bodyStart, bodyEnd);
        const maskedBody = masked.slice(bodyStart, bodyEnd);
        const replacements: { start: number; end: number; value: string; changed: boolean }[] = [];
        for (const [name, value] of sourceTokens) {
          const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          // CSS custom property names are case-sensitive; trim trailing masked comment spaces from valEnd.
          const declRe = new RegExp(`(?:^|[;\\s])${escaped}\\s*:\\s*([^;}]+)`, "g");
          for (const dm of maskedBody.matchAll(declRe)) {
            const rawVal = dm[1];
            const trimmedMasked = rawVal.trimEnd();
            if (!trimmedMasked) continue;
            const valStart = dm.index! + dm[0].length - rawVal.length;
            const valEnd = valStart + trimmedMasked.length;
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

function resolveTarget(boards: Pick<DesignBoard, "id" | "name">[], rawTarget: string): Pick<DesignBoard, "id" | "name"> | null {
  const trimmed = rawTarget.trim();
  if (!trimmed) return null;
  const exactId = boards.find((b) => b.id === trimmed);
  if (exactId) return exactId;
  const exactName = boards.find((b) => b.name === trimmed);
  if (exactName) return exactName;
  const lower = trimmed.toLowerCase();
  return boards.find((b) => b.name.trim().toLowerCase() === lower) ?? null;
}

function decodeBasicEntities(s: string): string {
  return s
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, "&");
}

/**
 * Browser-safe `data-aegis-goto` flow link extraction for the Canvas UI overlay.
 * Strips `<script>`/`<style>`/comments, matches only inside opening HTML tags
 * (supporting quoted and unquoted attributes), decodes entities, and ignores `{{ ... }}`.
 */
export function extractCanvasFlowLinks(boards: Pick<DesignBoard, "id" | "name" | "html">[]): CanvasFlowLink[] {
  const out: CanvasFlowLink[] = [];
  for (const board of boards) {
    if (!/data-aegis-goto/i.test(board.html)) continue;
    const stripped = board.html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
      .replace(/<!--[\s\S]*?-->/g, "");
    const seen = new Set<string>();
    for (const tagMatch of stripped.matchAll(/<[a-z][a-z0-9-]*\b([^>]*)>/gi)) {
      const attrs = tagMatch[1] ?? "";
      const attrMatch = /(?:^|\s)data-aegis-goto\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(attrs);
      if (!attrMatch) continue;
      const target = decodeBasicEntities((attrMatch[1] ?? attrMatch[2] ?? attrMatch[3] ?? "")).trim();
      if (!target || target.includes("{{")) continue;
      const dedupeKey = `${board.id}::${target.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      const resolvedBoard = resolveTarget(boards, target);
      out.push({
        fromBoardId: board.id,
        fromBoardName: board.name,
        target,
        label: target,
        resolved: !!resolvedBoard,
        ...(resolvedBoard ? { toBoardId: resolvedBoard.id, toBoardName: resolvedBoard.name } : {}),
      });
    }
  }
  return out;
}
