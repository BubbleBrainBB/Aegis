import { afterBoardX, placeAddedBoard } from "../../../shared/design-placement";
import { designPageId } from "../../../shared/design-pages";
import type { DesignBoard, DesignPage } from "../../../shared/design-types";
import type { StreamMessage } from "../../../shared/types";

export type DesignDraftMessage = Extract<StreamMessage, { type: "design_draft" }>;
export type CanvasBoard = DesignBoard & { draft?: { toolUseId: string; complete: boolean } };

/** Board id a draft board is drawn under until its real version lands. */
export const draftBoardId = (toolUseId: string, index: number) => `draft:${toolUseId}:${index}`;
export const isDraftBoardId = (id: string) => id.startsWith("draft:");

/** Only adds are drawn speculatively. Project preceding geometry changes on a
 * private copy so mixed batches place them like the repository, without moving
 * any saved board on screen. */
export function boardsWithDrafts(boards: DesignBoard[], drafts: DesignDraftMessage[], pages?: DesignPage[]): CanvasBoard[] {
  if (!drafts.length) return boards;
  const out: CanvasBoard[] = boards.map((board) => ({ ...board }));
  for (const draft of drafts) {
    const added = new Set<string>();
    const doc = { pages, boards: [...out] };
    const steps = [...draft.boards, ...(draft.layout ?? [])].sort((a, b) => a.index - b.index);
    for (const step of steps) {
      if (step.op === "canvas") {
        doc.pages = step.pages;
      } else if (step.op === "content") {
        const target = out.find(b => b.id === step.boardId);
        if (target) target.draft = { toolUseId: draft.toolUseId, complete: step.complete };
      } else if (step.op === "add" || step.op === "blank") {
        const id = draftBoardId(draft.toolUseId, step.index);
        let rect;
        try {
          rect = placeAddedBoard(doc, step, added);
        } catch {
          // An anchor may still be streaming. Never guess a fallback slot.
          break;
        }
        const board: CanvasBoard = {
          id, ...rect, contentRevision: 0, placementRevision: 0,
          name: (step.op === "add" && step.name) || "New board",
          html: step.op === "add" ? step.html : "",
        };
        added.add(id);
        doc.boards.push(board);
        if (step.op === "add") board.draft = { toolUseId: draft.toolUseId, complete: step.complete };
      } else {
        const i = doc.boards.findIndex(b => b.id === step.boardId);
        if (i < 0) break;
        const board = doc.boards[i];
        if (step.op === "remove") doc.boards.splice(i, 1);
        if (step.op === "duplicate") doc.boards.push({ ...board, id: draftBoardId(draft.toolUseId, step.index), x: afterBoardX(board) });
        if (step.op === "placement") {
          const { index, op, boardId, ...patch } = step;
          doc.boards[i] = { ...board, ...patch };
        }
      }
    }
    // A page being created by this same call has no tab until it commits.
    for (const b of doc.boards) {
      if (added.has(b.id) && b.draft && designPageId(doc, b) === designPageId({ pages }, b)) out.push(b);
    }
  }
  return out;
}

/** "Writing Pricing": the board a draft is on now (the last one not finished). */
export function draftStatus(drafts: DesignDraftMessage[]): string | null {
  const boards = drafts.flatMap((d) => d.boards);
  if (!boards.length) return null;
  const current = [...boards].reverse().find((b) => !b.complete) ?? boards[boards.length - 1];
  return `Writing ${current.name || "a board"}`;
}
