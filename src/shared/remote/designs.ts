// Designs on the phone: what the list, a design and its comments look like
// there. The Mac renders boards to pictures; the phone never gets their markup.
import type { DesignComment, DesignDocument, DesignThreadMessage } from "../design-types";
import type { RemoteDesign, RemoteDesignComment, RemoteDesignMessage } from "./protocol";

const TEXT_LIMIT = 4000;
const COMMENTS_LIMIT = 300;
const MESSAGES_LIMIT = 100;
const BOARDS_LIMIT = 300;

export function remoteMessage(message: Pick<DesignThreadMessage, "id" | "author" | "text" | "createdAt">): RemoteDesignMessage {
  const fromAgent = message.author.kind === "agent";
  return {
    id: message.id,
    author: fromAgent ? (message.author as { name: string }).name : "You",
    fromAgent,
    text: message.text.length > TEXT_LIMIT ? message.text.slice(0, TEXT_LIMIT) + "…" : message.text,
    createdAt: message.createdAt,
  };
}

export function remoteComment(comment: DesignComment): RemoteDesignComment {
  const messages = comment.messages?.length
    ? comment.messages
    : [{ id: comment.id, author: comment.author, text: comment.text, createdAt: comment.createdAt }];
  return {
    id: comment.id,
    boardId: comment.boardId,
    status: comment.status,
    messages: messages.slice(-MESSAGES_LIMIT).map(remoteMessage),
    updatedAt: comment.updatedAt,
  };
}

/** Boards in canvas order (top to bottom, then left to right), the first page's when a board names none. */
export function remoteDesign(doc: DesignDocument, comments: DesignComment[]): RemoteDesign {
  const pages = (doc.pages ?? []).map((p) => ({ id: p.id, name: p.name }));
  const firstPage = pages[0]?.id ?? null;
  const known = new Set(pages.map((p) => p.id));
  const boards = [...doc.boards]
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .slice(0, BOARDS_LIMIT)
    .map((b) => ({
      id: b.id,
      name: b.name,
      width: b.width,
      height: b.height,
      pageId: b.pageId && known.has(b.pageId) ? b.pageId : firstPage,
      contentRevision: b.contentRevision,
    }));
  const onBoards = new Set(boards.map((b) => b.id));
  return {
    id: doc.id,
    title: doc.title,
    updatedAt: doc.updatedAt,
    pages,
    boards,
    comments: comments
      .filter((c) => onBoards.has(c.boardId))
      .slice(-COMMENTS_LIMIT)
      .map(remoteComment),
  };
}
