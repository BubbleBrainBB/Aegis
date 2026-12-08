import type { DesignDocument } from "../../shared/design-types";

/**
 * Tracks boards modified during a session (content or size changes) that have
 * not yet been visually inspected via design_preview or design_verify at their
 * latest revision. Surfaced in tool results so agents reliably preview changes.
 */
interface BoardStamp {
  contentRevision: number;
  placementRevision: number;
}

interface DocCheckState {
  mutated: Map<string, { name: string } & BoardStamp>;
  checked: Map<string, BoardStamp>;
}

export interface PendingPreviewItem {
  boardId: string;
  name: string;
  contentRevision: number;
  placementRevision: number;
}

const states = new Map<string, DocCheckState>();

function keyOf(sessionId: string, documentId: string): string {
  return `${sessionId}::${documentId}`;
}

function stateFor(sessionId: string, documentId: string): DocCheckState {
  const k = keyOf(sessionId, documentId);
  let s = states.get(k);
  if (!s) {
    s = { mutated: new Map(), checked: new Map() };
    states.set(k, s);
  }
  return s;
}

function isCheckedUpTo(checked: BoardStamp | undefined, current: BoardStamp): boolean {
  if (!checked) return false;
  return checked.contentRevision >= current.contentRevision && checked.placementRevision >= current.placementRevision;
}

/** Record content- or size-changing writes (and prune removed boards). */
export function noteDesignMutation(
  sessionId: string,
  doc: Pick<DesignDocument, "id" | "boards">,
  touchedBoardIds: readonly string[],
): void {
  if (!touchedBoardIds.length) return;
  const state = stateFor(sessionId, doc.id);
  const byId = new Map(doc.boards.map((b) => [b.id, b]));
  for (const id of touchedBoardIds) {
    const board = byId.get(id);
    if (!board) {
      state.mutated.delete(id);
      state.checked.delete(id);
      continue;
    }
    state.mutated.set(id, {
      name: board.name,
      contentRevision: board.contentRevision,
      placementRevision: board.placementRevision,
    });
  }
}

/** Record that a board was previewed at given contentRevision & placementRevision. */
export function noteDesignPreview(
  sessionId: string,
  documentId: string,
  boardId: string,
  contentRevision: number,
  placementRevision = 0,
): void {
  const state = stateFor(sessionId, documentId);
  const prev = state.checked.get(boardId);
  state.checked.set(boardId, {
    contentRevision: Math.max(prev?.contentRevision ?? -1, contentRevision),
    placementRevision: Math.max(prev?.placementRevision ?? -1, placementRevision),
  });
}

/** Record that specific boards were visually verified (only pass boards actually rendered). */
export function noteDesignVerify(
  sessionId: string,
  doc: Pick<DesignDocument, "id" | "boards">,
  verifiedBoardIds: readonly string[],
): void {
  if (!verifiedBoardIds.length) return;
  const verified = new Set(verifiedBoardIds);
  for (const b of doc.boards) {
    if (verified.has(b.id)) {
      noteDesignPreview(sessionId, doc.id, b.id, b.contentRevision, b.placementRevision);
    }
  }
}

/** Boards modified in this session whose latest revision still needs a preview. */
export function pendingDesignPreviews(
  sessionId: string,
  doc: Pick<DesignDocument, "id" | "boards">,
): PendingPreviewItem[] {
  const state = states.get(keyOf(sessionId, doc.id));
  if (!state || !state.mutated.size) return [];
  const out: PendingPreviewItem[] = [];
  for (const board of doc.boards) {
    if (!state.mutated.has(board.id)) continue;
    const checked = state.checked.get(board.id);
    if (!isCheckedUpTo(checked, board)) {
      out.push({
        boardId: board.id,
        name: board.name,
        contentRevision: board.contentRevision,
        placementRevision: board.placementRevision,
      });
    }
  }
  return out;
}

/** Human-readable reminder string for tool results. */
export function pendingPreviewNote(items: readonly PendingPreviewItem[]): string | null {
  if (!items.length) return null;
  const list = items.slice(0, 6).map((i) => `"${i.name}" (${i.boardId})`).join(", ");
  const extra = items.length > 6 ? ` and ${items.length - 6} more` : "";
  return `Still to preview before finishing: ${list}${extra}. Call design_preview on each changed board.`;
}

/** Migrate check state when a draft session becomes a real session. */
export function moveDesignChecks(from: string, to: string): void {
  if (from === to) return;
  const prefix = `${from}::`;
  for (const [k, src] of [...states.entries()]) {
    if (!k.startsWith(prefix)) continue;
    const documentId = k.slice(prefix.length);
    const dst = stateFor(to, documentId);
    for (const [id, m] of src.mutated) dst.mutated.set(id, m);
    for (const [id, c] of src.checked) {
      const prev = dst.checked.get(id);
      dst.checked.set(id, {
        contentRevision: Math.max(prev?.contentRevision ?? -1, c.contentRevision),
        placementRevision: Math.max(prev?.placementRevision ?? -1, c.placementRevision),
      });
    }
    states.delete(k);
  }
}

/** Clean up tracked check state when a session is deleted. */
export function clearDesignChecks(sessionId: string): void {
  const prefix = `${sessionId}::`;
  for (const k of [...states.keys()]) {
    if (k.startsWith(prefix)) states.delete(k);
  }
}

/** Clean up tracked check state across all sessions when a document is deleted. */
export function clearDocumentChecks(documentId: string): void {
  const suffix = `::${documentId}`;
  for (const k of [...states.keys()]) {
    if (k.endsWith(suffix)) states.delete(k);
  }
}
