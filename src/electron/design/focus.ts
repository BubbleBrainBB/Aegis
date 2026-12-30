import { designPages, designPageId } from "../../shared/design-pages";
import { getDesignRepository } from "./service";
import { findDesignLayer, readDesignLayers } from "../../shared/design-layers";
import type { DesignDocument, DesignSummary } from "../../shared/design-types";
import type { DesignPromptRef, DesignSelectionRef } from "../../shared/types";
import type { DesignStyleRef } from "../../shared/design-style-ref";
import { moveDesignInstructions, takeDesignInstructions } from "./project/prompts";

/**
 * The design a conversation has open and what is in view, as the renderer
 * reports it. What is selected travels with each message instead
 * (DesignSelectionRef), so the agent gets exactly the chip the user sent.
 */
export interface DesignFocus {
  documentId: string;
  pageId?: string;
  visibleBoardIds?: string[];
  focusedBoardId?: string;
  /** A design project: the page on screen, relative to its folder. */
  path?: string;
}
/**
 * What the user left the design composer on: a style guide and how many
 * directions. Saved with the conversation, so it is the same after a reload
 * or a restart.
 */
export interface DesignComposerPrefs {
  styleId?: string;
  /** The user cleared the style: none applies, and nothing takes its place. */
  noStyle?: true;
  variants?: number;
  /** A template from the project's design system to start new boards from. */
  templateId?: string;
}
const focus = new Map<string, DesignFocus>();
/** Saved picks by conversation, read through from the design database (null: nothing saved). */
const composer = new Map<string, DesignComposerPrefs | null>();
/** The style each conversation's latest message was sent with. */
const turnStyle = new Map<string, DesignStyleRef>();

const plain = (v: unknown) => (typeof v === "string" && /^[\w.-]{1,120}$/.test(v) ? v : undefined);
/** `styleId: null` (or a saved `noStyle`) is the user's "No style"; leaving the style out says nothing was picked. */
function cleanPrefs(prefs: { styleId?: unknown; noStyle?: unknown; variants?: unknown; templateId?: unknown } | null | undefined): DesignComposerPrefs | null {
  const styleId = plain(prefs?.styleId);
  const noStyle = !styleId && (prefs?.styleId === null || prefs?.noStyle === true);
  const templateId = plain(prefs?.templateId);
  const variants =
    typeof prefs?.variants === "number" && Number.isInteger(prefs.variants) && prefs.variants > 1 && prefs.variants <= 4
      ? prefs.variants
      : undefined;
  if (!styleId && !noStyle && !variants && !templateId) return null;
  return { ...(styleId ? { styleId } : {}), ...(noStyle ? { noStyle: true as const } : {}), ...(variants ? { variants } : {}), ...(templateId ? { templateId } : {}) };
}
function savedPrefs(sessionId: string): DesignComposerPrefs | null {
  const hit = composer.get(sessionId);
  if (hit !== undefined) return hit;
  let prefs: DesignComposerPrefs | null = null;
  try {
    const raw = getDesignRepository().composerPrefs(sessionId);
    prefs = raw ? cleanPrefs(JSON.parse(raw)) : null;
  } catch {}
  composer.set(sessionId, prefs);
  return prefs;
}
function savePrefs(sessionId: string, prefs: DesignComposerPrefs | null) {
  composer.set(sessionId, prefs);
  try {
    getDesignRepository().setComposerPrefs(sessionId, prefs ? JSON.stringify(prefs) : null);
  } catch (error) {
    console.warn("Failed to save the design composer's choice:", error);
  }
}

export function setDesignComposerPrefs(
  sessionId: string,
  prefs: { styleId?: string | null; noStyle?: boolean; variants?: number; templateId?: string } | null | undefined,
) {
  savePrefs(sessionId, cleanPrefs(prefs));
}
export function getDesignComposerPrefs(sessionId: string): DesignComposerPrefs {
  return savedPrefs(sessionId) ?? {};
}
/**
 * The style a conversation's message was sent with. The context and the
 * design tools follow it for that turn, whatever the composer shows by then
 * (a queued message keeps the style it was queued with).
 */
export function setDesignTurnStyle(sessionId: string, style: DesignStyleRef | undefined) {
  if (style) turnStyle.set(sessionId, style);
  else turnStyle.delete(sessionId);
}
export function getDesignTurnStyle(sessionId: string): DesignStyleRef | undefined {
  return turnStyle.get(sessionId);
}
/** The design a conversation has open, if any. */
export function openDesignId(sessionId: string): string | undefined {
  return focus.get(sessionId)?.documentId;
}
/** A draft chat became a real session: what it had open and picked moves along. */
export function moveDesignFocus(from: string, to: string) {
  moveDesignInstructions(from, to);
  const f = focus.get(from);
  if (f) focus.set(to, f);
  focus.delete(from);
  const c = savedPrefs(from);
  if (c) savePrefs(to, c);
  else composer.delete(to);
  if (c) savePrefs(from, null);
  composer.delete(from);
  const t = turnStyle.get(from);
  if (t) turnStyle.set(to, t);
  turnStyle.delete(from);
}
/** A deleted conversation: nothing of it stays in memory (its saved choice goes with its designs' links). */
export function forgetDesignFocus(sessionId: string) {
  focus.delete(sessionId);
  composer.delete(sessionId);
  turnStyle.delete(sessionId);
}

/** The style guide in effect, and the system the design's boards load when that is another one. */
export interface DesignStyleInEffect {
  name: string;
  loads?: string;
}
let styleFor: (sessionId: string, documentId?: string) => DesignStyleInEffect | undefined = () => undefined;
/** The style guide in effect for a session's design (the style registry sets this). */
export function setDesignStyleResolver(resolve: (sessionId: string, documentId?: string) => DesignStyleInEffect | undefined) {
  styleFor = resolve;
}
let templateName: (sessionId: string, templateId: string) => string | undefined = () => undefined;
/** Names a picked template (the style registry sets this). */
export function setDesignTemplateNamer(namer: (sessionId: string, templateId: string) => string | undefined) {
  templateName = namer;
}
const boardIds = (value: unknown): string[] | undefined => Array.isArray(value)
  ? [...new Set(value.map(id).filter((v): v is string => !!v))].slice(0, 32) : undefined;
const id = (v: unknown) => (typeof v === "string" && v.length > 0 && v.length <= 200 ? v : undefined);

export function setDesignFocus(
  sessionId: string,
  value: (Partial<DesignFocus> & { open?: boolean }) | null | undefined,
) {
  const documentId = id(value?.documentId);
  // A panel that closes clears only its own design, so another visible tab keeps the focus.
  if (value?.open === false) {
    if (focus.get(sessionId)?.documentId === documentId) focus.delete(sessionId);
    return;
  }
  if (!documentId) {
    focus.delete(sessionId);
    return;
  }
  // Only a design this conversation can use (its own, or its project's) can be focused.
  let owned = false;
  try {
    owned = getDesignRepository().owns(sessionId, documentId);
  } catch {}
  if (!owned) {
    focus.delete(sessionId);
    return;
  }
  focus.set(sessionId, {
    documentId, pageId: id(value?.pageId), visibleBoardIds: boardIds(value?.visibleBoardIds),
    focusedBoardId: id(value?.focusedBoardId),
    path: typeof value?.path === "string" && value.path.length <= 500 ? value.path : undefined,
  });
}

// Titles and layer names are user content: one line, no markup, bounded.
const label = (v: string) => JSON.stringify(v.replace(/[<>\r\n]+/g, " ").trim().slice(0, 80));
// Layer ids come from board HTML too; print only plain ones.
const plainId = (v: string) => /^[\w:.-]{1,200}$/.test(v);

type Board = DesignDocument["boards"][number];
const describe = (b: Board) => `${label(b.name)} (boardId ${b.id}, x=${b.x}, y=${b.y}, width=${b.width}, height=${b.height})`;

/** The lines for the selection a message was sent with, against the latest saved document. */
function selectionLines(doc: DesignDocument, selection: DesignSelectionRef, openId: string | undefined): string[] {
  const where = doc.id === openId ? "" : ` in ${label(doc.title)} (documentId ${doc.id})`;
  const boards = selection.boardIds.map((id) => doc.boards.find((b) => b.id === id)).filter((b): b is Board => !!b);
  if (!boards.length) return [`Selected${where}: ${label(selection.label)}, no longer in the design.`];
  if (boards.length > 1) return [`Selected boards${where}: ${boards.map(describe).join("; ")}.`];
  const [board] = boards;
  const node = selection.nodeId ? findDesignLayer(readDesignLayers(board.html), selection.nodeId) : undefined;
  const layer = node
    ? `, layer ${label(node.name.split(" · ")[0])}${plainId(node.id) ? ` (nodeId ${node.id})` : ""}`
    : selection.nodeId ? `, a layer that is no longer in the board` : "";
  const changed =
    selection.contentRevision !== undefined && selection.contentRevision !== board.contentRevision
      ? ` The board changed after it was selected (contentRevision ${selection.contentRevision} → ${board.contentRevision}).`
      : "";
  return [`Selected${where}: board ${describe(board)}${layer}.${changed}`];
}

/**
 * The per-turn <design_context> block: which design is open, what the message
 * was sent about, and the other designs in this conversation. Facts only; the
 * tools carry the rules.
 */
export function designContextText(sessionId: string, selection?: DesignSelectionRef): string {
  let all: DesignSummary[];
  try {
    all = getDesignRepository().list(sessionId);
  } catch {
    all = [];
  }
  // The designs this conversation works on; the open one may be another of its project's.
  const designs = all.filter((d) => d.member);
  const prefs = savedPrefs(sessionId) ?? {};
  const f = focus.get(sessionId);
  const open = f && all.find((d) => d.id === f.documentId);
  // Only a design this conversation can use; the list is its access.
  const picked = selection && all.find((d) => d.id === selection.documentId);
  // A style applies only to design work: one the message was sent with, a
  // picked one, or a conversation that already has designs (theirs, or the project's).
  const style = turnStyle.has(sessionId) || prefs.styleId || designs.length ? styleFor(sessionId, picked?.id ?? open?.id) : undefined;
  const template = prefs.templateId ? templateName(sessionId, prefs.templateId) : undefined;
  const asks: string[] = [];
  if (style)
    asks.push(
      `Style guide: ${label(style.name)}${style.loads ? ` (this design's boards load ${label(style.loads)})` : ""}. Read it with design_guide before drawing.`,
    );
  if (template && prefs.templateId)
    asks.push(`Template: start new boards from ${label(template)} (design_resources kind "template", name "${prefs.templateId}").`);
  if (prefs.variants) asks.push(`Variations: make ${prefs.variants} distinct directions for each new board, side by side.`);
  // The project prompt, once, for a chat that works on a design project.
  const instructions = takeDesignInstructions(sessionId, open?.kind === "project" || designs.some((d) => d.kind === "project"));
  if (open?.kind === "project") return instructions + projectContext(open, f!, designs, asks, picked?.id === open.id ? selection : undefined);
  if (!designs.length && !open && !picked)
    return instructions + (asks.length ? `\n\n<design_context>\n${asks.join("\n")}\n</design_context>` : "");
  const lines: string[] = [];
  let selected: string[] = [];
  if (picked && selection) {
    try {
      selected = selectionLines(getDesignRepository().read(sessionId, picked.id), selection, open?.id);
    } catch {}
  }
  if (open && f) {
    lines.push(`Open: ${label(open.title)} (documentId ${open.id}, ${open.boardCount} board${open.boardCount === 1 ? "" : "s"}).`);
    try {
      const doc = getDesignRepository().read(sessionId, open.id);
      const page = designPages(doc).find(page => page.id === f.pageId) ?? designPages(doc)[0];
      lines.push(`Current page: ${label(page.name)} (pageId ${page.id}). Add boards to this page with pageId unless the user requests another page.`);
      const onPage = doc.boards.filter(b => designPageId(doc, b) === page.id);
      if (f.visibleBoardIds !== undefined) {
        const visible = onPage.filter(b => f.visibleBoardIds!.includes(b.id));
        lines.push(`Visible boards: ${visible.length ? visible.map(describe).join("; ") : "none"}.`);
      }
      const focused = onPage.find(b => b.id === f.focusedBoardId);
      if (focused) lines.push(`Focused preview: ${describe(focused)}.`);
      lines.push("Positions are canvas coordinates, independent of pan and zoom. Read design_read for the latest complete layout before placing or moving boards.");
    } catch {}
  } else lines.push("No design is open.");
  lines.push(...selected);
  const others = designs.filter((d) => d.id !== open?.id).slice(0, 8);
  if (others.length)
    lines.push(
      `${open ? "Other designs" : "Designs"} in this conversation: ${others.map((d) => `${label(d.title)} (documentId ${d.id})`).join(", ")}.`,
    );
  return instructions + `\n\n<design_context>\n${[...lines, ...asks].join("\n")}\n</design_context>`;
}

/** The context for an open design project: its folder, its pages, the one on screen, and any selected element. */
function projectContext(
  open: DesignSummary,
  f: DesignFocus,
  designs: DesignSummary[],
  asks: string[],
  selection?: DesignSelectionRef,
): string {
  const lines = [
    `Open: design project ${label(open.title)} (documentId ${open.id}) in the folder ${JSON.stringify(open.folder ?? "")}. Write its files there with your file tools.`,
    `Pages: ${open.pages?.length ? open.pages.map((p) => JSON.stringify(p)).join(", ") : "none yet"}.`,
  ];
  if (f.path) lines.push(`On screen: ${JSON.stringify(f.path)}.`);
  if (selection && (selection.pagePath || selection.selector || selection.label)) {
    const cleanAttr = (v: string) => v.replace(/"/g, "'").replace(/[<\r\n]+/g, " ").trim();
    const attrs = [
      ...(selection.pagePath ? [`page="${cleanAttr(selection.pagePath)}"`] : []),
      ...(selection.screenLabel ? [`screen="${cleanAttr(selection.screenLabel)}"`] : []),
      ...(selection.components?.length ? [`components="${cleanAttr(selection.components.join(" > "))}"`] : []),
      ...(selection.selector ? [`selector="${cleanAttr(selection.selector)}"`] : []),
      ...(selection.tag ? [`tag="${cleanAttr(selection.tag)}"`] : []),
    ].join(" ");
    const body = (selection.text || selection.label || "").replace(/[<>]+/g, " ").trim().slice(0, 200);
    lines.push(`<mentioned-element${attrs ? ` ${attrs}` : ""}>${body}</mentioned-element>`);
  }
  const others = designs.filter((d) => d.id !== open.id).slice(0, 8);
  if (others.length) lines.push(`Other designs in this conversation: ${others.map((d) => `${label(d.title)} (${d.kind === "project" ? "project" : "canvas"}, documentId ${d.id})`).join(", ")}.`);
  return `\n\n<design_context>\n${[...lines, ...asks].join("\n")}\n</design_context>`;
}

/**
 * Pure factual UI state for ACP `embeddedContext` (`type: "resource"`,
 * `application/json`), used by human-driven-only providers such as Antigravity
 * where Aegis never rewrites or appends instructions to the user's message.
 * Returns null when the conversation has no design activity, selection,
 * comment or design composer choices.
 */
export function designEmbeddedResource(
  sessionId: string,
  options?: { selection?: DesignSelectionRef; comment?: DesignPromptRef },
): { uri: string; mimeType: "application/json"; text: string } | null {
  let all: DesignSummary[];
  try {
    all = getDesignRepository().list(sessionId);
  } catch {
    all = [];
  }
  const designs = all.filter((d) => d.member);
  const prefs = savedPrefs(sessionId) ?? {};
  const f = focus.get(sessionId);
  const open = f ? all.find((d) => d.id === f.documentId) : undefined;
  const selection = options?.selection;
  const picked = selection ? all.find((d) => d.id === selection.documentId) : undefined;
  const commentRef = options?.comment;
  const commentedSummary = commentRef ? all.find((d) => d.id === commentRef.documentId) : undefined;
  const sentWith = turnStyle.get(sessionId);
  const activeDesignWork = Boolean(open || picked || commentedSummary || sentWith?.id || prefs.styleId || prefs.templateId || prefs.variants);
  if (!activeDesignWork) {
    return null;
  }

  const style = sentWith || prefs.styleId || open || picked || commentedSummary ? styleFor(sessionId, picked?.id ?? open?.id)?.name : undefined;
  const template = prefs.templateId ? templateName(sessionId, prefs.templateId) : undefined;
  const composerChoices: Record<string, unknown> = {
    ...(style ? { style } : {}),
    ...(prefs.templateId ? { templateId: prefs.templateId, ...(template ? { templateName: template } : {}) } : {}),
    ...(prefs.variants ? { variants: prefs.variants } : {}),
  };
  const hasComposerChoices = Object.keys(composerChoices).length > 0;

  const state: Record<string, unknown> = {};
  if (open && f) {
    if (open.kind === "project") {
      state.openDesign = {
        documentId: open.id,
        title: open.title,
        kind: "project",
        folder: open.folder ?? "",
        pages: open.pages ?? [],
        ...(f.path ? { currentPath: f.path } : {}),
      };
    } else {
      try {
        const doc = getDesignRepository().read(sessionId, open.id);
        const pages = designPages(doc);
        const page = pages.find((p) => p.id === f.pageId) ?? pages[0];
        const onPage = doc.boards.filter((b) => designPageId(doc, b) === page.id);
        const visible = f.visibleBoardIds !== undefined
          ? onPage.filter((b) => f.visibleBoardIds!.includes(b.id))
          : undefined;
        state.openDesign = {
          documentId: open.id,
          title: open.title,
          kind: "canvas",
          revision: doc.revision,
          currentPage: { pageId: page.id, name: page.name },
          ...(visible
            ? {
                visibleBoards: visible.map((b) => ({
                  boardId: b.id,
                  name: b.name,
                  x: b.x,
                  y: b.y,
                  width: b.width,
                  height: b.height,
                  contentRevision: b.contentRevision,
                })),
              }
            : {}),
          ...(f.focusedBoardId && onPage.some((b) => b.id === f.focusedBoardId)
            ? { focusedBoardId: f.focusedBoardId }
            : {}),
        };
      } catch {
        state.openDesign = { documentId: open.id, title: open.title, kind: "canvas", boardCount: open.boardCount };
      }
    }
  }

  if (picked && selection) {
    try {
      const doc = getDesignRepository().read(sessionId, picked.id);
      if (doc.kind === "project" || selection.pagePath) {
        state.selection = {
          documentId: doc.id,
          title: doc.title,
          kind: "project",
          folder: doc.folder ?? "",
          label: selection.label,
          ...(selection.pagePath ? { pagePath: selection.pagePath } : {}),
          ...(selection.screenLabel ? { screenLabel: selection.screenLabel } : {}),
          ...(selection.selector ? { selector: selection.selector } : {}),
          ...(selection.components?.length ? { components: selection.components } : {}),
          ...(selection.tag ? { tag: selection.tag } : {}),
          ...(selection.text ? { text: selection.text } : {}),
        };
      } else {
        const boards = selection.boardIds
          .map((boardId) => doc.boards.find((b) => b.id === boardId))
          .filter((b): b is Board => Boolean(b));
        const single = boards.length === 1 ? boards[0] : undefined;
        const node = single && selection.nodeId ? findDesignLayer(readDesignLayers(single.html), selection.nodeId) : undefined;
        state.selection = {
          documentId: doc.id,
          title: doc.title,
          label: selection.label,
          boards: boards.map((b) => ({
            boardId: b.id,
            name: b.name,
            x: b.x,
            y: b.y,
            width: b.width,
            height: b.height,
            contentRevision: b.contentRevision,
          })),
          ...(selection.nodeId ? { nodeId: selection.nodeId, ...(node ? { layerName: node.name.split(" · ")[0] } : { layerMissing: true }) } : {}),
          ...(selection.contentRevision !== undefined ? { selectedAtContentRevision: selection.contentRevision } : {}),
        };
      }
    } catch {}
  }

  if (commentedSummary && commentRef) {
    try {
      const doc = getDesignRepository().read(sessionId, commentRef.documentId);
      const board = doc.boards.find((b) => b.id === commentRef.boardId);
      const thread = getDesignRepository().comments(sessionId, commentRef.documentId).find((c) => c.id === commentRef.commentId);
      const anchor = thread?.anchor ? (({ computedStyles: _styles, ...rest }) => rest)(thread.anchor) : undefined;
      const earlierMessages = thread?.messages
        .filter((m) => m.id !== commentRef.messageId)
        .slice(-6)
        .map((m) => ({
          author: m.author.name || (m.author.kind === "agent" ? "Agent" : "User"),
          kind: m.author.kind,
          text: m.text,
        }));
      state.comment = {
        commentId: commentRef.commentId,
        documentId: doc.id,
        documentTitle: doc.title,
        documentRevision: doc.revision,
        ...(doc.kind === "project" ? { kind: "project", folder: doc.folder ?? "", pagePath: commentRef.boardId } : {}),
        boardId: commentRef.boardId,
        boardName: board?.name ?? commentRef.boardName,
        ...(board ? { contentRevision: board.contentRevision } : {}),
        ...(commentRef.layerName ? { layerName: commentRef.layerName } : {}),
        ...(anchor ? { anchor } : {}),
        ...(earlierMessages?.length ? { earlierMessages } : {}),
      };
    } catch {}
  }

  if (hasComposerChoices) {
    state.composerChoices = composerChoices;
  }

  const others = designs.filter((d) => d.id !== open?.id).slice(0, 8);
  if (others.length) {
    state.conversationDesigns = others.map((d) => ({
      documentId: d.id,
      title: d.title,
      kind: d.kind === "project" ? "project" : "canvas",
    }));
  }

  const primaryId = open?.id ?? commentedSummary?.id ?? picked?.id;
  return {
    uri: primaryId ? `aegis://designs/${primaryId}` : "aegis://designs/context",
    mimeType: "application/json",
    text: JSON.stringify(state),
  };
}
