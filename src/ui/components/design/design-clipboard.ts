/** Clipboard type of copied design layers: read back by any Aegis design canvas. */
export const LAYERS_MIME = "application/x-aegis-design-layers";

/** What a copy puts on the clipboard: the layers' markup and where they came from. */
export interface LayerClip {
  v: 1;
  /** Names this copy, so the window that made it can add what it resolved later. */
  token: string;
  documentId: string;
  boardId: string;
  count: number;
  /** The layers as they are on their board, without layer ids. */
  markup: string;
}

/** Copied markup above this size is not read back (a board itself is at most 1 MB). */
const MAX_MARKUP = 900_000;

/** Reads a copy from clipboard text; undefined for anything that is not one. */
export function readLayerClip(raw: string | undefined | null): LayerClip | undefined {
  if (!raw || raw.length > MAX_MARKUP + 2_000) return undefined;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (v?.v !== 1 || typeof v.markup !== "string" || !v.markup.trim() || v.markup.length > MAX_MARKUP) return undefined;
    const text = (x: unknown) => (typeof x === "string" ? x.slice(0, 200) : "");
    return {
      v: 1,
      token: text(v.token),
      documentId: text(v.documentId),
      boardId: text(v.boardId),
      count: Number.isInteger(v.count) && (v.count as number) > 0 ? (v.count as number) : 1,
      markup: v.markup,
    };
  } catch {
    return undefined;
  }
}

/** The last copy made in this window, with what only this window knows about it. */
export type HeldLayerClip = LayerClip & {
  /** The plain text put on the clipboard beside it. */
  text: string;
  /** The markup with its board's stylesheet styles inline, for other boards; null when unavailable. */
  resolved: Promise<string | null>;
};

let held: HeldLayerClip | undefined;
export const layerClipboard = {
  get: () => held,
  set: (clip: HeldLayerClip | undefined) => {
    held = clip;
  },
};

/**
 * The copy a paste should use: the clipboard's own, or, when the clipboard
 * kept only the plain text of this window's last copy, that copy.
 */
export function clipFromPaste(data: Pick<DataTransfer, "getData"> | null | undefined, hasFiles: boolean): LayerClip | undefined {
  const clip = readLayerClip(data?.getData(LAYERS_MIME));
  if (clip) return clip;
  const text = data?.getData("text/plain") ?? "";
  return !hasFiles && held && held.text && text === held.text ? held : undefined;
}
