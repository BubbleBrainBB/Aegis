import type { PublishingCanvas, PublishingSource, PublishingWrite } from "./publishing";
import type { BoardHandEdits } from "./design-hand-edits";
import type { DesignMark } from "./design-marks";

export interface DesignPage {
  id: string;
  name: string;
}
/** What the canvas currently displays; coordinates remain authoritative in the document. */
export interface DesignCanvasAwareness {
  visibleBoardIds: string[];
  focusedBoardId?: string;
}
export interface DesignBoard {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  contentRevision: number;
  placementRevision: number;
  html: string;
  /** Missing or stale membership belongs to the first page (legacy documents). */
  pageId?: string;
  /** What the user changed by hand since an agent last set it, so a whole-board write keeps it. */
  handEdits?: BoardHandEdits;
}
export interface DesignAnchor {
  nodeId?: string;
  computedStyles?: Record<string, string>;
  text?: string;
  rect?: { x: number; y: number; width: number; height: number };
  /** Where the layer's own text sits, when the layer also holds other layers (canvas only, never stored). */
  textRect?: { x: number; y: number; width: number; height: number };
  /** Where the comment was clicked, relative to the layer's top-left. */
  offset?: { x: number; y: number };
  /** An area comment: `rect` is the region, `nodeIds` the layers inside it. */
  area?: boolean;
  nodeIds?: string[];
  /** A design component's repeated layer: which rendered copy (its loop index). */
  instance?: string;
  /** A live project element's CSS selector path, React component stack and screen label. */
  selector?: string;
  components?: string[];
  screenLabel?: string;
  tag?: string;
}
export type DesignAuthor =
  | { kind: "user"; name?: string }
  | { kind: "agent"; name: string };
export type DesignCommentStatus = "open" | "working" | "resolved";
export interface DesignThreadMessage {
  id: string;
  author: DesignAuthor;
  text: string;
  createdAt: number;
  /** Sent to the agent rather than kept as a plain note. */
  toAgent: boolean;
  /** Agent reply that produced these document versions. */
  revision?: { from: number; to: number };
  /** Reverse link to the chat user_prompt that carried this message. */
  chatCreatedAt?: number;
}
export interface DesignComment {
  id: string;
  boardId: string;
  contentRevision: number;
  anchor: DesignAnchor;
  author: DesignAuthor;
  toAgent: boolean;
  status: DesignCommentStatus;
  /** Root message text; kept for readers that predate threads. */
  text: string;
  /** status === "resolved"; kept for readers that predate threads. */
  resolved: boolean;
  /** Document head when the agent started on the latest request. */
  baseRevision?: number;
  workingSince?: number;
  messages: DesignThreadMessage[];
  createdAt: number;
  updatedAt: number;
}
export interface DesignRevisionInfo {
  revision: number;
  createdAt: number;
  author: DesignAuthor | null;
  summary: string | null;
  commentId: string | null;
  boardIds: string[];
  /** This version changed pages, canvas annotations, or board page membership. */
  canvasChanged?: boolean;
  /** The message an agent version answered, and that message's id (one request, many saves). */
  prompt?: string | null;
  requestId?: string | null;
  /** The chat that made this version (designs have several chats). */
  sessionId?: string | null;
}
export interface DesignDocument {
  /** A Pages template canvas. Its board is the cover, its source and tokens drive editing. */
  publishing?: PublishingCanvas & { sourceId: string };
  id: string;
  sessionId: string;
  title: string;
  brief: string;
  revision: number;
  boards: DesignBoard[];
  pages?: DesignPage[];
  marks?: DesignMark[];
  comments: DesignComment[];
  createdAt: number;
  updatedAt: number;
  /** The project folder the design belongs to; chats in it can work on it. */
  project?: string | null;
  /** The chats working on this design, most recently active first. */
  chats?: string[];
  /**
   * The design system its boards load: "project" (the project's
   * design-system/ folder) or a built-in style id. Unset: none, unless the
   * project has a design system.
   */
  system?: string | null;
  /**
   * "project": a folder of HTML/JSX files the agent writes with its own file
   * tools and the app serves and previews (boards stay empty). Unset: a
   * canvas of boards.
   */
  kind?: DesignKind;
  /** A project's folder, absolute. */
  folder?: string;
  /** A project's files at this version, by content hash. */
  files?: DesignProjectFile[];
}
export type DesignKind = "canvas" | "project";
export interface DesignProjectFile {
  /** Relative to the project folder, with forward slashes. */
  path: string;
  hash: string;
  size: number;
}
export type DesignSummary = Pick<
  DesignDocument,
  "id" | "sessionId" | "title" | "revision" | "updatedAt"
> & {
  publishing?: boolean;
  boardCount: number;
  kind?: DesignKind;
  folder?: string;
  /** A project's deliverables: its top-level .html files. */
  pages?: string[];
  project: string | null;
  chats: string[];
  /** In list(): whether the asking chat is one of the design's chats. */
  member?: boolean;
};
export interface DesignAddPlacement {
  pageId?: string;
  /** "new", "previous" (same batch and page), or an existing board id. Exclusive with x/y. */
  row?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}
export type DesignOperation =
  | (DesignAddPlacement & {
      type: "add";
      name?: string;
      html?: string;
      /** The board's logic (class Board extends AegisBoard …), when it is a design component. */
      js?: string;
      /** The board's props definition. */
      props?: Record<string, unknown>;
    })
  | { type: "patch"; boardId: string; expectedRevision: number; find: string; replace: string }
  | {
      type: "content";
      boardId: string;
      expectedRevision: number;
      html: string;
      js?: string;
      props?: Record<string, unknown>;
      /** An agent's write that undoes hand edits on record, sent that way because the user asked for it. */
      overwriteHandEdits?: boolean;
    }
  | { type: "logic"; boardId: string; expectedRevision: number; js: string }
  | { type: "logic_patch"; boardId: string; expectedRevision: number; find: string; replace: string }
  | { type: "props"; boardId: string; expectedRevision: number; props: Record<string, unknown> | null }
  | {
      type: "placement";
      boardId: string;
      expectedRevision: number;
      name?: string;
      x?: number;
      y?: number;
      width?: number;
      height?: number;
      pageId?: string;
    }
  | { type: "remove" | "duplicate"; boardId: string; expectedRevision: number }
  | { type: "title"; title: string; expectedRevision: number }
  | { type: "system"; system: string | null; expectedRevision: number }
  | { type: "canvas"; expectedRevision: number; pages?: DesignPage[]; marks?: DesignMark[] };
export interface DesignUpdate {
  documentId: string;
  operationId: string;
  operations: DesignOperation[];
  /** One-line past-tense summary shown in version history. */
  summary?: string;
  /** The design comment this change addresses. */
  commentId?: string;
}
export interface DesignEvent {
  sessionId: string;
  /** Match a committed write to its own streaming draft. */
  operationId?: string;
  documentId: string;
  title: string;
  revision: number;
  created: boolean;
  /**
   * "comments" and "chats" changes never mint a document version; "files" is
   * a project's folder changing on disk, before it is saved as a version.
   */
  scope?: "document" | "comments" | "chats" | "files";
  /** For "files": the changed paths, relative to the project folder. */
  paths?: string[];
  /** The design was deleted. */
  deleted?: boolean;
}
export interface DesignPreview {
  dataUrl: string;
  revision: number;
  boardId: string;
  width: number;
  height: number;
  warnings: string[];
}
/** What a conversation's design composer shows: the saved picks, and the style in effect. */
export interface DesignComposerState {
  styleId?: string;
  styleName?: string;
  /** The style was not picked here: it is the design's own (or the project's), and follows it. */
  inherited?: boolean;
  /** The user cleared the style: none applies, and none comes back on its own. */
  noStyle?: boolean;
  /** 1 = no variations. */
  variants: number;
  templateId?: string;
  templateName?: string;
}
/** A style guide the user can pick for a design (see src/electron/design/styles.ts). */
export interface DesignStyleSummary {
  id: string;
  name: string;
  description: string;
  source: "builtin" | "project";
  featured: boolean;
  /** Background, text, accent, line; empty for the project's own guide. */
  palette: string[];
  serif: boolean;
  /** Built-in styles: how the style builds a screen on the web and on a phone. */
  platforms?: Record<DesignStylePlatform, DesignStylePlatformTraits>;
}
export type DesignStylePlatform = "web" | "mobile";
export interface DesignStylePlatformTraits {
  navigation: string;
  layout: string;
  density: string;
  actions: string;
  /** What the style's example for this platform shows: "Reading app · essay". */
  example: string;
}
/** A built-in style's own example screen, as a board to draw (icons inlined, sanitized). */
export interface DesignStyleExample {
  name: string;
  width: number;
  height: number;
  html: string;
}
/** What the style picker draws its examples from (see builtinStyleExamples). */
export interface DesignStyleExamples {
  /** @font-face rules of each bundled family, files inlined. */
  fonts: Record<string, string>;
  /** The component classes every built-in style shares. */
  base: string;
  /** By style id: its tokens, the families it uses and its two screens. */
  styles: Record<string, { tokens: string; fonts: string[] } & Record<DesignStylePlatform, DesignStyleExample>>;
}

export interface DesignAPI {
  /** A design project page's URL on its local server (starts the server). */
  projectPage(input: { sessionId: string; documentId: string; path: string }): Promise<{ url: string }>;
  /** A design project's files on disk now (not a saved version). */
  projectFiles(input: { sessionId: string; documentId: string }): Promise<{ path: string; size: number }[]>;
  /** Reads a file in a design project (on disk, or from a saved version). */
  projectReadFile(input: {
    sessionId: string;
    documentId: string;
    path: string;
    revision?: number;
  }): Promise<{ path: string; content: string; binary: boolean; size: number }>;
  /** Writes a text file in a design project and records a user version. */
  projectWriteFile(input: {
    sessionId: string;
    documentId: string;
    path: string;
    content: string;
    summary?: string;
  }): Promise<DesignDocument>;
  /** Writes or clears `<style id="__aegis-edit-overrides">` rules for a selector on a project page. */
  projectApplyStyleOverride(input: {
    sessionId: string;
    documentId: string;
    pagePath: string;
    selector: string;
    styles: Record<string, string>;
    label?: string;
    resetSelector?: boolean;
  }): Promise<DesignDocument>;
  /** Persists EDITMODE-BEGIN tweaks and/or :root CSS custom properties in a project. */
  projectApplyTweaks(input: {
    sessionId: string;
    documentId: string;
    pagePath: string;
    editModeValues?: Record<string, unknown>;
    cssVars?: Record<string, string>;
  }): Promise<DesignDocument>;
  /** Applies an inline text edit to matching literal text in the project's page/JSX files. */
  projectApplyTextEdit(input: {
    sessionId: string;
    documentId: string;
    pagePath: string;
    oldText: string;
    newText: string;
    selector?: string;
    components?: string[];
    label?: string;
  }): Promise<{ appliedToSource: boolean; file?: string; document: DesignDocument }>;
  /** A small screenshot of a design project's first page, for its card (cached per version). */
  projectCover(input: { sessionId: string; documentId: string }): Promise<{ dataUrl: string } | null>;
  /** Shows a design project's folder in Finder / Explorer. */
  revealProject(input: { sessionId: string; documentId: string }): Promise<void>;
  /** The agent asked to show a project page (design_show / design_ready). */
  onShow(callback: (event: { sessionId: string; documentId: string; path: string }) => void): () => void;
  list(sessionId: string): Promise<DesignSummary[]>;
  /** Designs across every conversation, newest first. */
  listAll(): Promise<DesignSummary[]>;
  savePublishing(input: PublishingWrite): Promise<void>;
  readPublishing(input: { documentId: string; revision: number }): Promise<PublishingCanvas & { source: PublishingSource }>;
  create(input: {
    sessionId: string;
    title: string;
    brief?: string;
    operationId: string;
  }): Promise<DesignDocument>;
  read(input: {
    sessionId: string;
    documentId: string;
    revision?: number;
  }): Promise<DesignDocument>;
  update(input: DesignUpdate & { sessionId: string }): Promise<DesignDocument>;
  /** Each board's latest agent version and the message that asked for it. */
  history(input: {
    sessionId: string;
    documentId: string;
  }): Promise<DesignRevisionInfo[]>;
  restore(input: {
    sessionId: string;
    documentId: string;
    revision: number;
    expectedRevision: number;
    operationId: string;
    /** Restore only this board's content and placement. */
    boardId?: string;
    /** Restore only these boards (undo / redo); deleted ones come back, newer ones go. */
    boardIds?: string[];
    /** With boardIds (or alone): also restore the document title. */
    title?: boolean;
    /** Restore pages and canvas annotations without replacing unrelated boards. */
    canvas?: boolean;
    /** History line for this version, e.g. "Undo · Moved Home". */
    summary?: string;
  }): Promise<DesignDocument>;
  comment(input: {
    sessionId: string;
    documentId: string;
    boardId: string;
    contentRevision: number;
    text: string;
    anchor: DesignAnchor;
    id: string;
    toAgent?: boolean;
  }): Promise<DesignComment>;
  reply(input: {
    sessionId: string;
    documentId: string;
    commentId: string;
    id: string;
    text: string;
    toAgent?: boolean;
  }): Promise<DesignComment>;
  comments(input: {
    sessionId: string;
    documentId: string;
  }): Promise<DesignComment[]>;
  resolve(input: {
    sessionId: string;
    documentId: string;
    commentId: string;
    resolved: boolean;
  }): Promise<DesignComment>;
  /** The design open in the right panel and what is in view; the next turn tells the agent. */
  focus(input: {
    sessionId: string;
    documentId?: string;
    pageId?: string;
    visibleBoardIds?: string[];
    focusedBoardId?: string;
    /** A design project: the page on screen, relative to its folder. */
    path?: string;
    /** false: this panel closed; clears the focus only if it is still this design. */
    open?: boolean;
  }): Promise<void>;
  preview(input: {
    sessionId: string;
    documentId: string;
    boardId: string;
    revision: number;
  }): Promise<DesignPreview>;
  export(input: {
    sessionId: string;
    documentId: string;
    revision: number;
    format: "html" | "standalone-html" | "png" | "pdf" | "pptx";
    pageId?: string;
    /** Project page path when exporting a single project deliverable. */
    projectPath?: string;
    /** PNG: the board to render. PDF and HTML: only this board. */
    boardId?: string;
    /** PDF and HTML: only these boards. */
    boardIds?: string[];
    /** PNG pixel ratio; defaults to 1. */
    scale?: number;
  }): Promise<{ saved: boolean; path?: string }>;
  /** Style guides to offer in a conversation: built in, then the project's DESIGN.md. */
  styles(input: { sessionId: string; cwd?: string | null }): Promise<DesignStyleSummary[]>;
  /** The built-in styles' example screens for the style picker (the same for every conversation). */
  styleExamples(): Promise<DesignStyleExamples>;
  /**
   * A quick edit of one layer by a fast model: new board HTML to save as one
   * version (against `contentRevision`), or a reason to hand it to the agent.
   */
  quickEdit(input: { requestId: string; sessionId: string; documentId: string; boardId: string; nodeId: string; instruction: string }): Promise<
    { ok: true; html: string; contentRevision: number } | { ok: false; handoff: string } | { ok: false; error: string }
  >;
  quickEditCancel(input: { requestId: string }): Promise<void>;
  /**
   * A sandboxed frame (by its name) stopped answering: end the sandbox
   * process it runs in. Every sandboxed frame of the window shares it, so
   * the renderer remounts them all afterwards.
   */
  recoverFrame(input: { frameName: string }): Promise<{ recovered: boolean }>;
  /** Adds an image (dropped or pasted) to a design; boards use it as aegis-asset:<id>. */
  addAsset(input: { sessionId: string; documentId: string; bytes: Uint8Array; mime: string; name: string }): Promise<{ id: string; name: string; mime: string; width: number | null; height: number | null; size: number }>;
  /** A design's images as data URLs, by id; `have` skips ids the caller already holds. */
  assets(input: { sessionId: string; documentId: string; have?: string[] }): Promise<Record<string, string>>;
  /** The design system the design's boards load, or null. */
  system(input: { sessionId: string; documentId: string; signature?: string }): Promise<import("./design-system-pack").DesignSystemPack | { unchanged: true; signature: string } | null>;
  /** A chat joins a design (a new chat started on it). */
  join(input: { sessionId: string; documentId: string }): Promise<void>;
  /** Deletes a design for good; its chats stay. */
  remove(input: { documentId: string }): Promise<boolean>;
  /** Writes chosen boards and a README into the project (.aegis/design/<design>/) for implementing. */
  handoff(input: { sessionId: string; documentId: string; boardIds?: string[]; format?: "reference" | "clean-html" | "react" }): Promise<{
    folder: string;
    absoluteFolder?: string;
    files: string[];
    boards: { name: string; file: string; width: number; height: number }[];
  }>;
  /** The project's templates (design-system/templates), sanitized for thumbnails. */
  templates(input: { sessionId: string; cwd?: string | null }): Promise<{ id: string; name: string; summary: string; html: string }[]>;
  /**
   * Saves the design composer's picks for a conversation: style guide, variations (1 = none) and a template.
   * `styleId: null` says the user cleared the style; leaving it out says nothing was picked (the design's own applies).
   */
  composer(input: { sessionId: string; styleId?: string | null; variants?: number; templateId?: string }): Promise<void>;
  /**
   * The picks saved for a conversation, with the style that applies when none was picked (the design's own, or the project's).
   * `cwd` is the project folder of a conversation that has not started yet.
   */
  composerChoice?(input: { sessionId: string; documentId?: string; cwd?: string }): Promise<DesignComposerState>;
  onChanged(callback: (event: DesignEvent) => void): () => void;
}
