import { designPageId } from "./design-pages";
import type { DesignAddPlacement, DesignBoard, DesignPage } from "./design-types";

type BoardBox = Pick<DesignBoard, "id" | "pageId" | "x" | "y" | "width" | "height">;
const GAP = 80;
export const DESIGN_COORDINATE_LIMIT = 100_000;

export function afterBoardX(board: BoardBox) {
  return board.x + board.width + GAP;
}

/**
 * Resolve against the page at this step of the write, including earlier adds.
 * A row is an exact top edge, never a persistent group or a viewport property.
 * Only the resulting rectangle is saved. Moving an anchor moves no other board.
 */
export function placeAddedBoard(
  doc: { boards: readonly BoardBox[]; pages?: DesignPage[] },
  op: DesignAddPlacement,
  added: ReadonlySet<string>,
) {
  const page = designPageId(doc, op);
  const siblings = doc.boards.filter(b => designPageId(doc, b) === page);
  const size = { width: op.width ?? 880, height: op.height ?? 640 };
  const pos = (x: number, y: number) => {
    if (op.row !== undefined && Math.max(Math.abs(x), Math.abs(y)) > DESIGN_COORDINATE_LIMIT)
      throw new Error("Row placement exceeds the canvas coordinate limit. Choose another page or explicit x/y.");
    return { ...(op.pageId !== undefined ? { pageId: op.pageId } : {}), x, y, ...size };
  };
  if (op.row === undefined) {
    // Legacy add (including partial coordinates and hand-drawn boards).
    return pos(
      op.x ?? (siblings.length ? Math.max(...siblings.map(afterBoardX)) : 0),
      op.y ?? (siblings.length ? Math.min(...siblings.map(b => b.y)) : 0),
    );
  }
  if (op.x !== undefined || op.y !== undefined)
    throw new Error("Use either row or x/y for add. Omit both coordinates for row placement.");
  if (op.pageId !== undefined && op.pageId !== page)
    throw new Error("Row page no longer exists. Read design_read and choose a current pageId.");
  if (op.row === "new") {
    return siblings.length
      ? pos(Math.min(...siblings.map(b => b.x)), Math.max(...siblings.map(b => b.y + b.height)) + GAP)
      : pos(0, 0);
  }
  const anchor = op.row === "previous"
    ? siblings.filter(b => added.has(b.id)).at(-1)
    : siblings.find(b => b.id === op.row);
  if (!anchor) {
    throw new Error(op.row === "previous"
      ? 'row "previous" needs an earlier add on this page in the same call. Across calls use its board id.'
      : "Row anchor not found on the target page. Read design_read and pass its pageId and board id.");
  }
  const y = anchor.y;
  const x = Math.max(...siblings.filter(b => b.y === y).map(afterBoardX));
  // A manually staggered board or a taller variant can obstruct the next slot.
  if (siblings.some(b => x < b.x + b.width && x + size.width > b.x && y < b.y + b.height && y + size.height > b.y))
    throw new Error('Row placement would overlap another board. Read design_read, then choose row "new" or explicit x/y.');
  return pos(x, y);
}
