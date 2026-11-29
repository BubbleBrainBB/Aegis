import type { DesignPromptRef } from "./types";
import type {
  DesignAnchor,
  DesignThreadMessage,
} from "./design-types";

const ID = /^[\w:.-]{1,200}$/;
const BOARD_OR_PAGE = /^[^\u0000-\u001f<>]{1,200}$/;
const clip = (value: unknown, max: number) =>
  typeof value === "string" ? value.trim().slice(0, max) : "";

/** Validates a renderer-supplied link before it is persisted with a chat message. */
export function sanitizeDesignPromptRef(
  value: unknown,
): DesignPromptRef | undefined {
  if (!value || typeof value !== "object") return undefined;
  const v = value as Record<string, unknown>;
  if (v.kind !== "design-comment") return undefined;
  const strictIds = [v.documentId, v.commentId, v.messageId];
  if (!strictIds.every((x) => typeof x === "string" && ID.test(x))) return undefined;
  if (typeof v.boardId !== "string" || !BOARD_OR_PAGE.test(v.boardId)) return undefined;
  const layerName = clip(v.layerName, 160);
  return {
    kind: "design-comment",
    documentId: v.documentId as string,
    documentTitle: clip(v.documentTitle, 160) || "Design",
    boardId: v.boardId as string,
    boardName: clip(v.boardName, 160) || "Board",
    ...(layerName ? { layerName } : {}),
    commentId: v.commentId as string,
    messageId: v.messageId as string,
    reply: v.reply === true,
  };
}

// User text must not be able to close the context block early.
const escape = (s: string) =>
  s
    .replace(/<\/?design_comment/gi, "‹design_comment")
    .replace(/<\/?mentioned-element/gi, "‹mentioned-element");

/**
 * The model-facing prompt for a comment sent to the agent on a board canvas.
 * The chat shows only the comment text; the model also gets the target and how to answer.
 */
export function buildDesignCommentPrompt(input: {
  text: string;
  documentId: string;
  boardId: string;
  boardName: string;
  commentId: string;
  contentRevision: number;
  documentRevision: number;
  anchor: DesignAnchor;
  layerName?: string;
  thread?: DesignThreadMessage[];
}): string {
  const { computedStyles: _styles, ...anchor } = input.anchor;
  const attrs = [
    `documentId="${input.documentId}"`,
    `boardId="${escape(input.boardId).replace(/"/g, "'")}"`,
    `board="${escape(input.boardName).replace(/"/g, "'")}"`,
    `commentId="${input.commentId}"`,
    `contentRevision="${input.contentRevision}"`,
    ...(input.layerName
      ? [`layer="${escape(input.layerName).replace(/"/g, "'")}"`]
      : []),
  ].join(" ");
  const thread = (input.thread ?? [])
    .slice(-6)
    .map(
      (m) =>
        `${m.author.kind === "agent" ? m.author.name || "Agent" : m.author.name || "User"}: ${escape(m.text)}`,
    );
  return [
    escape(input.text),
    "",
    `<design_comment ${attrs}>`,
    `Selected element: ${escape(JSON.stringify(anchor))}`,
    ...(thread.length ? ["Earlier in this thread:", ...thread] : []),
    "</design_comment>",
    `Read this board with design_read, apply only the requested local change with design_update using a patch operation {type:"patch", boardId, expectedRevision, find, replace} with a unique exact match from the current HTML. Preserve existing data-aegis-node-id values and unrelated layout, styles, and boards; do not recreate the design or rewrite the whole board for a local comment. In design_update pass commentId="${input.commentId}" and a one-line summary, check it with design_preview, then answer in the thread with design_reply. The attached screenshot shows document version ${input.documentRevision}.`,
  ].join("\n");
}

/**
 * The model-facing prompt for a comment sent on a live design project page.
 */
export function buildProjectCommentPrompt(input: {
  text: string;
  documentId: string;
  folder: string;
  pagePath: string;
  commentId: string;
  documentRevision: number;
  anchor: DesignAnchor;
  layerName?: string;
  thread?: DesignThreadMessage[];
}): string {
  const { computedStyles: _styles, ...anchor } = input.anchor;
  const attrVal = (v: string) => escape(v).replace(/"/g, "'");
  const attrs = [
    `documentId="${input.documentId}"`,
    `page="${attrVal(input.pagePath)}"`,
    `commentId="${input.commentId}"`,
    `version="${input.documentRevision}"`,
    ...(anchor.screenLabel ? [`screen="${attrVal(anchor.screenLabel)}"`] : []),
    ...(input.layerName ? [`element="${attrVal(input.layerName)}"`] : []),
  ].join(" ");
  const mentionedAttrs = [
    `page="${attrVal(input.pagePath)}"`,
    ...(anchor.screenLabel ? [`screen="${attrVal(anchor.screenLabel)}"`] : []),
    ...(anchor.components?.length ? [`components="${attrVal(anchor.components.join(" > "))}"`] : []),
    ...(anchor.selector ? [`selector="${attrVal(anchor.selector)}"`] : []),
    ...(anchor.tag ? [`tag="${attrVal(anchor.tag)}"`] : []),
  ].join(" ");
  const thread = (input.thread ?? [])
    .slice(-6)
    .map(
      (m) =>
        `${m.author.kind === "agent" ? m.author.name || "Agent" : m.author.name || "User"}: ${escape(m.text)}`,
    );
  return [
    escape(input.text),
    "",
    `<design_comment ${attrs}>`,
    `<mentioned-element ${mentionedAttrs}>${escape(anchor.text ?? input.layerName ?? "")}</mentioned-element>`,
    ...(thread.length ? ["Earlier in this thread:", ...thread] : []),
    "</design_comment>",
    `Apply only the requested targeted change in the design project folder ${JSON.stringify(input.folder)} (deliverable ${JSON.stringify(input.pagePath)}). If #__aegis-edit-overrides in the HTML overrides a property you are changing on this selector, update or remove that override rule so your change takes effect. Then deliver with design_ready(path=${JSON.stringify(input.pagePath)}, skip_review=true) and reply in the comment thread with design_reply(documentId="${input.documentId}", commentId="${input.commentId}", text=...).`,
  ].join("\n");
}
