import { parse, type DefaultTreeAdapterMap } from "parse5";
import type { DesignBoard } from "../../shared/design-types";
export { detectTokenDrift, syncBoardTokens, type TokenDriftItem } from "../../shared/design-token-sync";

/**
 * Multi-screen prototype flow graph & cross-board token consistency helpers:
 *   1. `extractDocumentFlows` parses `data-aegis-goto` links across all boards
 *      via parse5 and flags unresolved targets before Play mode / handoff.
 *   2. `detectTokenDrift` & `syncBoardTokens` (shared with the Canvas UI) spot
 *      diverged `:root` tokens and propagate them cleanly across boards.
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
    if (!/data-aegis-goto/i.test(board.html)) continue;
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
  if (!/data-aegis-goto/i.test(board.html)) return [];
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
