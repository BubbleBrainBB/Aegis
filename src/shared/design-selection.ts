import type { DesignSelectionRef } from "./types";

const ID = /^[\w:.-]{1,200}$/;
const SAFE_LINE = (v: unknown, max: number) =>
  typeof v === "string" ? v.replace(/[\u0000-\u001f<>]+/g, " ").trim().slice(0, max) : "";
const SAFE_SELECTOR = (v: unknown, max: number) =>
  typeof v === "string" ? v.replace(/[\u0000-\u001f<{};]+/g, " ").trim().slice(0, max) : "";

/** Validates a renderer-supplied canvas or studio selection before it is used or persisted with a message. */
export function sanitizeDesignSelectionRef(value: unknown): DesignSelectionRef | undefined {
  if (!value || typeof value !== "object") return undefined;
  const v = value as Record<string, unknown>;
  if (typeof v.documentId !== "string" || !ID.test(v.documentId)) return undefined;

  const pagePath = SAFE_LINE(v.pagePath, 200) || undefined;
  const rawBoards = Array.isArray(v.boardIds) ? v.boardIds : [];
  const boardIds = [...new Set(rawBoards.filter((id): id is string => typeof id === "string" && ID.test(id)))].slice(0, 32);
  if (!boardIds.length && !pagePath) return undefined;

  const single = boardIds.length === 1;
  const nodeId = single && typeof v.nodeId === "string" && ID.test(v.nodeId) ? v.nodeId : undefined;
  const contentRevision =
    (single || !!pagePath) && typeof v.contentRevision === "number" && Number.isInteger(v.contentRevision) && v.contentRevision >= 0
      ? v.contentRevision
      : undefined;
  const selector = pagePath ? SAFE_SELECTOR(v.selector, 400) || undefined : undefined;
  const screenLabel = pagePath ? SAFE_LINE(v.screenLabel, 120) || undefined : undefined;
  const tag = pagePath ? SAFE_LINE(v.tag, 40) || undefined : undefined;
  const text = pagePath ? SAFE_LINE(v.text, 200) || undefined : undefined;
  const components =
    pagePath && Array.isArray(v.components)
      ? v.components
          .map((c) => SAFE_LINE(c, 80))
          .filter((c): c is string => c.length > 0)
          .slice(0, 12)
      : undefined;
  const label = typeof v.label === "string" ? v.label.replace(/[\r\n]+/g, " ").trim().slice(0, 160) : "";

  return {
    documentId: v.documentId,
    boardIds,
    ...(nodeId ? { nodeId } : {}),
    label: label || (pagePath ? pagePath : single ? "Board" : `${boardIds.length} boards`),
    ...(contentRevision !== undefined ? { contentRevision } : {}),
    ...(pagePath ? { pagePath } : {}),
    ...(selector ? { selector } : {}),
    ...(components?.length ? { components } : {}),
    ...(screenLabel ? { screenLabel } : {}),
    ...(tag ? { tag } : {}),
    ...(text ? { text } : {}),
  };
}

/** Two snapshots name the same selection (queued messages batch only within one). */
export function sameDesignSelection(a?: DesignSelectionRef, b?: DesignSelectionRef): boolean {
  if (!a || !b) return a === b;
  return (
    a.documentId === b.documentId &&
    a.nodeId === b.nodeId &&
    a.pagePath === b.pagePath &&
    a.selector === b.selector &&
    a.contentRevision === b.contentRevision &&
    a.label === b.label &&
    a.boardIds.length === b.boardIds.length &&
    a.boardIds.every((id, i) => id === b.boardIds[i])
  );
}
