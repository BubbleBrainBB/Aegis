import type { DesignBoard, DesignCanvasAwareness } from "../../../shared/design-types";
import { nextBoardName } from "../../../shared/design-names";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import {
  editDesignLayer,
  moveDesignLayer,
  readDesignLayers,
  replaceDesignLayerStyle,
  findDesignLayer,
  designLayerPath,
  insertDesignLayer,
  inferAutoLayout,
  setAutoLayout,
  wrapInAutoLayout,
  copyDesignLayers,
  isGroupStyle,
  duplicateDesignLayers,
  groupDesignLayers,
  pasteDesignLayers,
  pasteTargetAfter,
  removeDesignLayers,
  reparentDesignLayers,
  ungroupDesignLayer,
  type AutoLayoutKind,
  type DesignLayer,
} from "../../../shared/design-layers";
import { alignDeltas, distributeDeltas, movableLayers, offsetDeclarations } from "./design-arrange";
import { ArrangeBar, ArrangePanel, type ArrangeAction } from "./ArrangeTools";
import { LAYERS_MIME, clipFromPaste, layerClipboard, type LayerClip } from "./design-clipboard";
import type { LayerGeometry } from "./BoardFrame";
import { paintsOwnBox } from "./design-box";
import { buildDesignCommentPrompt } from "../../../shared/design-comment";
import { DesignCanvas, type CanvasApi, type CanvasPin } from "./DesignCanvas";
import { DesignProjectView } from "./DesignProjectView";
import { LayersPopover } from "./LayersPopover";
import { ElementDesignTab } from "./ElementDesignTab";
import { BoardDesignTab } from "./BoardDesignTab";
import { PrototypeFlowOverlay } from "./PrototypeFlowOverlay";
import { readBoardTokens } from "../../../shared/design-tokens";
import { detectTokenDrift, extractCanvasFlowLinks, syncBoardTokens } from "../../../shared/design-token-sync";
import { DesignPages } from "./DesignPages";
import { designPages, designPageId } from "../../../shared/design-pages";
import type { DesignMark } from "../../../shared/design-marks";
import { rendererStateStorage } from "../../utils/renderer-state-storage";
import { DesignTweaksTab } from "./DesignTweaksTab";
import { CodeTab } from "./CodeTab";
import { InspectorResizer, useInspectorWidth } from "./InspectorResizer";
import { useCommentsHidden, useInspectorOpen } from "./design-prefs";
import { DesignCommentControls } from "./DesignCommentControls";
import { CommentsList } from "./CommentsList";
import { CommentComposer } from "./CommentComposer";
import { CommentThread } from "./CommentThread";
import { HistoryPanel } from "./HistoryPanel";
import { DesignCompare } from "./DesignCompare";
import { InlineTextEditor } from "./InlineTextEditor";
import { designTextValue, editDesignText, isDesignComponent } from "../../../shared/design-component";
import { useDesignSystem } from "./use-design-system";
import { designSlides, isDesignDeck } from "../../../shared/design-deck";
import { SelectionTools } from "./SelectionTools";
import { frameStyle } from "./design-insert";
import type { DropTarget } from "./BoardFrame";
import type { Rect } from "./canvas-geometry";
import {
  anchorLabel,
  authorName,
  cropBoardImage,
  errorText,
  initialOf,
  useDesignUser,
} from "./design-ui";
import { ArrowLeft, ChevronDown, History, Plus, Eye, EyeOff, Layers, MoreHorizontal, Sparkles, X } from "../icons";
import { useAppStore } from "../../store/useAppStore";
import { useDesignStore } from "../../store/useDesignStore";
import { selectDesignDrafts, useDesignDraftStore } from "../../store/useDesignDraftStore";
import { useShallow } from "zustand/react/shallow";
import { boardsWithDrafts, isDraftBoardId } from "./design-drafts";
import { useComposerQueueStore } from "../../store/useComposerQueueStore";
import {
  canSendDesignComment,
  sendDesignComment,
} from "../../lib/design-comment-send";
import type {
  DesignAnchor,
  DesignComment,
  DesignDocument,
  DesignOperation,
  DesignRevisionInfo,
  DesignSummary,
} from "../../../shared/design-types";
import type { Attachment } from "../../types";
import { DesignUndo, blockedBy, touchedBoards, undoKey } from "./design-undo";
import { summarizeOperations } from "../../../shared/design-history";
import { DesignAgentName, relativeTime, useDesignAgentName } from "./design-ui";
import { DesignCards } from "./DesignCards";
import { DesignStylesDialog } from "./DesignStylesDialog";
import { PROVIDERS } from "../../utils/provider";
import "./design.css";
import "./design-claude.css";
import { DesignActionMenu, DesignFloatingToolbar, DesignLayersSection } from "./DesignChrome";
import { isImeComposing } from "../../utils/ime";

/** A board made with the Frame tool starts empty and white. */
const BLANK_BOARD = '<html><head></head><body style="margin: 0; background: #ffffff"></body></html>';
// Undo history lives as long as the app does, per document, across tab switches.
const undoStacks = new Map<string, DesignUndo>();
const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

const uid = () => crypto.randomUUID();
/**
 * Type styles for editing a layer's own run of text in place: the layer's
 * font and color, without its box (padding, borders, layout), since the
 * editor sits on the words themselves.
 */
const ownTextStyles = (styles: Record<string, string>): Record<string, string> => ({
  ...styles,
  display: "block",
  padding: "0px",
  "text-indent": "0px",
  "border-top-width": "0px",
  "border-right-width": "0px",
  "border-bottom-width": "0px",
  "border-left-width": "0px",
});
/** Layer ids in document order. */
const flatLayerIds = (nodes: DesignLayer[]): string[] => nodes.flatMap((n) => [n.id, ...flatLayerIds(n.children)]);
/** Width of the history column (design.css .design-history). */
const HISTORY_WIDTH = 288;
type Selection = { boardId: string; revision: number; anchor: DesignAnchor };
/** Two or more layers of one board selected together. */
type MultiSelection = { boardId: string; revision: number; nodeIds: string[] };
type Tab = "design" | "tweaks" | "code" | "comments";
type CommentInput = { text: string; toAgent: boolean; attachments: Attachment[] };
const EMPTY_QUEUE: never[] = [];

type DesignPanelProps = {
  sessionId: string | null;
  documentId?: string;
  hidden: boolean;
  /** "section": the Design section's full canvas, its library in the sidebar. */
  chrome?: "pane" | "section";
  /** Where the toolbar goes instead of the panel's own top row (the title bar). */
  toolbarHost?: HTMLElement | null;
  /** Drawn over the canvas area only (left of the inspector), e.g. the agent dock. */
  canvasOverlay?: (stage: RefObject<HTMLDivElement | null>) => ReactNode;
};

/** A chat's designs: its library, or one design's canvas with the editing tools. */
export function DesignPanel(props: DesignPanelProps) {
  const provider = useAppStore((s) => (props.sessionId ? s.sessions[props.sessionId]?.provider : undefined));
  const agent = PROVIDERS.find((p) => p.id === provider)?.label ?? "Agent";
  const kind = useDesignKind(props.sessionId, props.documentId);
  // A design project uses the unified Claude-Design Studio view with the same agent context.
  if (kind === "project" && props.sessionId && props.documentId)
    return (
      <DesignAgentName.Provider value={agent}>
        <DesignProjectView
          sessionId={props.sessionId}
          documentId={props.documentId}
          hidden={props.hidden}
          chrome={props.chrome}
          toolbarHost={props.toolbarHost}
          canvasOverlay={props.canvasOverlay}
        />
      </DesignAgentName.Provider>
    );
  if (props.documentId && kind === undefined) return null;
  return (
    <DesignAgentName.Provider value={agent}>
      <DesignPanelBody {...props} />
    </DesignAgentName.Provider>
  );
}

/**
 * A design's kind never changes once it exists, so it is remembered per
 * design: a library refresh that briefly lacks the design must not unmount
 * the open canvas (and everything over it, like a dock being dragged).
 */
const designKinds = new Map<string, "canvas" | "project">();
/** Whether a design is a canvas or a project: the library knows; a design not in it yet is read once. */
function useDesignKind(sessionId: string | null, documentId: string | undefined): "canvas" | "project" | undefined {
  const known = useDesignStore((s) => (documentId ? s.library?.find((d) => d.id === documentId)?.kind ?? (s.library?.some((d) => d.id === documentId) ? "canvas" : undefined) : undefined));
  const [, setRead] = useState(0);
  if (documentId && known) designKinds.set(documentId, known === "project" ? "project" : "canvas");
  const remembered = documentId ? designKinds.get(documentId) : undefined;
  useEffect(() => {
    if (!documentId || !sessionId || designKinds.has(documentId)) return;
    let live = true;
    window.electron.design
      .read({ sessionId, documentId })
      .then((d) => designKinds.set(documentId, d.kind === "project" ? "project" : "canvas"))
      .catch(() => designKinds.set(documentId, "canvas"))
      .finally(() => live && setRead((n) => n + 1));
    return () => {
      live = false;
    };
  }, [sessionId, documentId, remembered]);
  if (!documentId) return "canvas";
  return remembered;
}

function DesignPanelBody({ sessionId, documentId, hidden, chrome = "pane", toolbarHost, canvasOverlay }: DesignPanelProps) {
  const overlayStage = useRef<HTMLDivElement>(null);
  const agentName = useDesignAgentName();
  const session = useAppStore((s) =>
    sessionId ? s.sessions[sessionId] : undefined,
  );
  const user = useDesignUser();
  const [list, setList] = useState<DesignSummary[]>([]);
  const [doc, setDoc] = useState<DesignDocument | null>(null);
  // What every board of the open design loads: its design system.
  const system = useDesignSystem(sessionId ?? undefined, doc?.id, `${doc?.system ?? ""}:${doc?.revision ?? 0}`);
  const pageKey = "aegis.design.page:" + documentId;
  const [pageChoice, setPageChoice] = useState<string>(() => rendererStateStorage.getItem(pageKey) ?? "");
  const pages = designPages(doc ?? {});
  const activePageId = pages.some(page => page.id === pageChoice) ? pageChoice : pages[0].id;
  const [selectedMarkIds, setSelectedMarkIds] = useState<string[]>([]);
  useEffect(() => { setPageChoice(rendererStateStorage.getItem(pageKey) ?? ""); }, [pageKey]);
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [awareness, setAwareness] = useState<{ key: string; value: DesignCanvasAwareness }>();
  const awarenessKey = documentId + ":" + activePageId;
  const reportAwareness = useCallback((value: DesignCanvasAwareness) => setAwareness({ key: awarenessKey, value }), [awarenessKey]);
  const currentAwareness = awareness?.key === awarenessKey ? awareness.value : undefined;
  const selected = selectedIds.length === 1 ? selectedIds[0] : undefined;
  const [selection, setSelectionState] = useState<Selection>();
  const [multi, setMulti] = useState<MultiSelection>();
  /** One layer selected (or none): layers selected together give way to it. */
  const setSelection = (next: Selection | undefined) => {
    setSelectionState(next);
    setMulti(undefined);
  };
  const [layerTarget, setLayerTarget] = useState<{
    boardId: string;
    nodeId: string;
    request: number;
  }>();
  const [tweakPreview, setTweakPreview] = useState<{ boardId: string; revision: number; html: string }>();
  const [tab, setTab] = useState<Tab>("design");
  const [inspectorWidth, setInspectorWidth, saveInspectorWidth] = useInspectorWidth();
  const [inspectorOpen, setInspectorOpen] = useInspectorOpen();
  const [commentsHidden, setCommentsHidden] = useCommentsHidden();
  const [commentMode, setCommentMode] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [composer, setComposer] = useState<Selection>();
  const [textEdit, setTextEdit] = useState<Selection & { caret?: { x: number; y: number } }>();
  /** Text tool: a previewed new layer being typed, saved on commit. */
  const [textInsert, setTextInsert] = useState<{
    boardId: string;
    revision: number;
    target: DropTarget;
    tag: string;
    rect: Rect;
    styles: Record<string, string>;
  }>();
  const [liveRect, setLiveRect] = useState<{ x: number; y: number; width: number; height: number }>();
  const [activeCommentId, setActiveCommentId] = useState<string>();
  const [focusTarget, setFocusTarget] = useState<{
    boardId: string;
    rect?: { x: number; y: number; width: number; height: number };
    nonce: number;
  }>();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [versions, setVersions] = useState<DesignRevisionInfo[]>([]);
  const [historical, setHistorical] = useState<number>();
  // Tell the next turn which design is open here and what is in view. The
  // selection goes with each message instead, as the composer chip below.
  useEffect(() => {
    if (!sessionId || hidden) return;
    const open = doc && !historical ? doc.id : undefined;
    void window.electron.design
      .focus?.({
        sessionId,
        documentId: open,
        pageId: open ? activePageId : undefined,
        visibleBoardIds: open ? currentAwareness?.visibleBoardIds : undefined,
        focusedBoardId: open ? currentAwareness?.focusedBoardId : undefined,
      })
      ?.catch(() => {});
  }, [sessionId, hidden, doc?.id, historical, activePageId, currentAwareness]);
  // Close only on lifecycle changes, not between every selection/viewport report.
  useEffect(() => {
    const open = !hidden && !historical ? doc?.id : undefined;
    return () => {
      if (sessionId && open) void window.electron.design.focus?.({ sessionId, documentId: open, open: false })?.catch(() => {});
    };
  }, [sessionId, hidden, doc?.id, historical]);
  // The chat composer shows what is selected here as a chip, and a message
  // sent with it carries it to the agent; dropping the chip clears the selection.
  useEffect(() => {
    if (!sessionId) return;
    const ids = selection ? [selection.boardId] : selectedIds;
    const boards = doc ? ids.flatMap((id) => doc.boards.filter((b) => b.id === id)) : [];
    const store = useDesignStore.getState();
    if (hidden || !doc || historical || !boards.length) {
      // Another tab of this chat may own the chip; clear only ours.
      if (store.selections[sessionId]?.documentId === (doc?.id ?? documentId)) store.setSelection(sessionId, undefined);
      return;
    }
    const [board] = boards;
    const layer = selection ? anchorLabel(board, selection.anchor) : undefined;
    store.setSelection(sessionId, boards.length > 1
      ? {
          documentId: doc.id,
          boardIds: boards.map((b) => b.id),
          label: boards.length === 2 ? `${boards[0].name}, ${boards[1].name}` : `${board.name} + ${boards.length - 1} more`,
        }
      : {
          documentId: doc.id,
          boardIds: [board.id],
          ...(selection?.anchor.nodeId ? { nodeId: selection.anchor.nodeId } : {}),
          label: layer ? `${layer} · ${board.name}` : board.name,
          contentRevision: board.contentRevision,
        });
  }, [sessionId, documentId, hidden, doc, historical, selectedIds, selection]);
  useEffect(() => () => {
    const store = useDesignStore.getState();
    if (sessionId && documentId && store.selections[sessionId]?.documentId === documentId) store.setSelection(sessionId, undefined);
  }, [sessionId, documentId]);
  const clearRequest = useDesignStore((s) => s.clearRequest);
  useEffect(() => {
    if (!clearRequest || clearRequest.sessionId !== sessionId) return;
    setSelection(undefined);
    setSelectedIds([]);
  }, [clearRequest, sessionId]);
  const [head, setHead] = useState(0);
  const [stylesOpen, setStylesOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportAllPages, setExportAllPages] = useState(false);
  const [exportScale, setExportScale] = useState<1 | 2>(2);
  const [showFlows, setShowFlows] = useState(false);
  /** A board's download menu, opened from the download icon on its heading. */
  const [boardDownload, setBoardDownload] = useState<{ boardId: string; trigger: { current: HTMLElement | null } }>();
  const [exportMenu, setExportMenu] = useState<true>();
  const exportTrigger = useRef<HTMLButtonElement>(null);
  /** Title: one click opens the design menu, a double click renames in place. */
  const [renaming, setRenaming] = useState(false);
  const titleClick = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(titleClick.current), []);
  const startRename = () => {
    clearTimeout(titleClick.current);
    setExportMenu(undefined);
    setRenaming(true);
  };
  // Layers and Properties share a panel; the existing shortcut still toggles it.
  const layersOpen = inspectorOpen && !historyOpen && tab !== "comments";
  const toggleLayers = () => {
    setInspectorOpen(!layersOpen);
    if (!layersOpen) { setHistoryOpen(false); setTab("design"); }
  };
  const loadLayerStyles = useCallback(
    async (boardId: string, nodeId: string) => (await canvas.current?.styles(boardId, nodeId)) ?? null,
    [],
  );
  const composerChoice = useDesignStore((s) => (sessionId ? s.composer[sessionId] : undefined));
  // With no style picked, the composer's style is the design's own: read it when the design, or the system it loads, changes.
  // Only the design in front speaks for the conversation: a tab kept mounted behind another leaves the choice alone,
  // and reads it again when it comes back to the front.
  const loadedSystem = doc?.id ? doc.system ?? null : undefined;
  useEffect(() => {
    if (sessionId && !hidden && loadedSystem !== undefined) void useDesignStore.getState().loadComposerChoice(sessionId, doc?.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, hidden, doc?.id, loadedSystem]);
  const [compare, setCompare] = useState<{
    boardId: string;
    from: number;
    to: number;
    commentId?: string;
  }>();
  const [boardMenu, setBoardMenu] = useState(false);
  const boardMenuTrigger = useRef<HTMLButtonElement>(null);
  const canvas = useRef<CanvasApi | null>(null);
  const root = useRef<HTMLElement>(null);
  const stepRef = useRef<(direction: "undo" | "redo") => void>(() => {});
  const mounted = useRef(true);
  const readEpoch = useRef(0);
  // Boards the agent is writing right now, drawn until the real version lands.
  const drafts = useDesignDraftStore(useShallow((s) => selectDesignDrafts(s, sessionId, doc?.id ?? "")));
  const writing = !historical && drafts.length > 0;
  const canvasBoards = useMemo(
    () => (doc ? (historical ? doc.boards : boardsWithDrafts(doc.boards, drafts, doc.pages)).filter(board => designPageId(doc, board) === activePageId).map(board => tweakPreview?.boardId === board.id && tweakPreview.revision === board.contentRevision ? { ...board, html: tweakPreview.html } : board) : []),
    [doc, drafts, historical, activePageId, tweakPreview],
  );
  // Follow a new draft, including a placement that arrives after its HTML.
  // Further HTML deltas at the same location must not interrupt a pan.
  const seenDraftBoards = useRef(new Map<string, string>());
  useEffect(() => {
    if (hidden) return;
    const latest = canvasBoards.filter((b) => {
      if (!isDraftBoardId(b.id)) return false;
      const location = JSON.stringify([b.pageId, b.x, b.y]);
      if (seenDraftBoards.current.get(b.id) === location) return false;
      seenDraftBoards.current.set(b.id, location);
      return true;
    }).at(-1);
    if (latest) setFocusTarget({ boardId: latest.id, nonce: Date.now() });
  }, [canvasBoards, hidden]);
  // Hand edits wait while the agent writes, so neither overwrites the other.
  // A new chat on an existing design is still a draft; the design is already
  // there to edit by hand.
  const editable =
    !!session && !session.readOnly && !historical && !writing;
  const canMention = canSendDesignComment(sessionId);
  const activeBoard = doc?.boards.find((b) => b.id === selected);
  const activeBoardRef = useRef(activeBoard);
  activeBoardRef.current = activeBoard;
  const queue = useComposerQueueStore((s) =>
    sessionId ? s.queues[sessionId] ?? EMPTY_QUEUE : EMPTY_QUEUE,
  );
  const queuedIds = useMemo(
    () =>
      new Set(
        queue.flatMap((item) => (item.design ? [item.design.commentId] : [])),
      ),
    [queue],
  );

  useEffect(() => {
    setPreviewing(false);
  }, [hidden, documentId, sessionId]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      readEpoch.current++;
    };
  }, []);
  const reload = useCallback(async () => {
    if (!sessionId || !window.electron.design) return;
    const epoch = ++readEpoch.current;
    try {
      if (!documentId) {
        const rows = await window.electron.design.list(sessionId);
        if (mounted.current && epoch === readEpoch.current) setList(rows);
      } else {
        const current = await window.electron.design.read({
          sessionId,
          documentId,
        });
        const d = historical
          ? await window.electron.design.read({
              sessionId,
              documentId,
              revision: historical,
            })
          : current;
        if (!mounted.current || epoch !== readEpoch.current) return;
        setHead(current.revision);
        // Threads are document-level: a historical view still shows current ones.
        setDoc({ ...d, comments: current.comments });
        setFailure("");
        useDesignStore.getState().remember(d);
        setSelectedIds((ids) =>
          ids.filter((id) => d.boards.some((b) => b.id === id)),
        );
      }
    } catch (e) {
      if (mounted.current && epoch === readEpoch.current)
        setFailure(errorText(e));
    }
  }, [sessionId, documentId, historical]);
  const loadHistory = useCallback(async () => {
    if (!sessionId || !documentId) return;
    try {
      const rows = await window.electron.design.history({
        sessionId,
        documentId,
      });
      if (mounted.current) setVersions(rows);
    } catch (e) {
      if (mounted.current) setFailure(errorText(e));
    }
  }, [sessionId, documentId]);
  useEffect(() => {
    void reload();
    return window.electron.design?.onChanged((e) => {
      // Another chat can change this same page while our add is streaming.
      // Refresh the shared geometry, but keep the library scoped to its chat.
      if (documentId ? e.documentId !== documentId : e.sessionId !== sessionId) return;
      void reload();
      if (historyOpen && e.scope !== "comments") void loadHistory();
    });
  }, [reload, loadHistory, historyOpen, sessionId, documentId]);
  useEffect(() => {
    if (historyOpen) void loadHistory();
  }, [historyOpen, loadHistory]);

  // "View thread" from the chat: open this document's thread on the canvas.
  const focusRequest = useDesignStore((s) => s.focusRequest);
  useEffect(() => {
    if (
      hidden ||
      !doc ||
      !focusRequest ||
      focusRequest.documentId !== doc.id ||
      focusRequest.sessionId !== sessionId
    )
      return;
    useDesignStore.getState().consumeFocus(focusRequest.nonce);
    const comment = doc.comments.find((c) => c.id === focusRequest.commentId);
    if (focusRequest.commentId && !comment) {
      toast.error("That comment no longer exists.");
      return;
    }
    // Arriving from chat to a thread shows comments again; a sent selection only shows its board.
    if (comment) setCommentsHidden(false);
    openThread(comment, focusRequest.boardId);
  }, [focusRequest, doc, hidden, sessionId]);

  // ⌘Z / ⌘⇧Z (macOS) and Ctrl+Z / Ctrl+Y (elsewhere) while working in this canvas.
  // Text fields keep their own undo; the menu's undo is skipped by preventDefault.
  useEffect(() => {
    if (hidden || !documentId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const direction = undoKey(e, isMac);
      if (!direction) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (target?.closest("input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=menu],[role=dialog]")) return;
      if (target && target !== document.body && !root.current?.contains(target) && !toolbarHost?.contains(target)) return;
      e.preventDefault();
      stepRef.current(direction);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hidden, documentId, toolbarHost]);

  function hideComments() {
    setCommentsHidden(true);
    setActiveCommentId(undefined);
    setComposer(undefined);
    canvas.current?.setMode("select");
    if (tab === "comments") setInspectorOpen(false);
    canvas.current?.focus();
  }

  function showComments() {
    setCommentsHidden(false);
    setHistoryOpen(false);
    setHistorical(undefined);
    setTab("comments");
    setInspectorOpen(true);
  }

  function openThread(comment?: DesignComment, boardId?: string) {
    if (!doc) return;
    setHistorical(undefined);
    setCompare(undefined);
    setComposer(undefined);
    const target = comment?.boardId ?? boardId;
    if (!target || !doc.boards.some((b) => b.id === target)) {
      if (comment) toast.error("That board was deleted.");
      return;
    }
    const targetBoard = doc.boards.find(board => board.id === target)!;
    if (designPageId(doc, targetBoard) !== activePageId) selectPage(designPageId(doc, targetBoard));
    setSelectedIds([target]);
    setSelection(undefined);
    // A stale layer request would reselect on the comment reload and switch
    // the inspector from Comments to Properties after resolving a thread.
    setLayerTarget(undefined);
    setActiveCommentId(comment?.id);
    if (comment) {
      setCommentsHidden(false);
      setHistoryOpen(false);
      setTab("comments");
      setInspectorOpen(true);
    }
    setFocusTarget({ boardId: target, rect: comment?.anchor.rect, nonce: Date.now() });
  }

  const run = async (action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setFailure("");
    try {
      await action();
    } catch (e) {
      if (mounted.current) setFailure(errorText(e));
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  /** Every canvas edit goes through here, so ⌘Z can undo it. */
  const writeDesign = async (operations: DesignOperation[], summary?: string) => {
    if (!doc || !sessionId) throw new Error("Design is not editable right now.");
    const before = doc;
    const result = await window.electron.design.update({
      sessionId,
      documentId: before.id,
      operationId: uid(),
      operations,
      ...(summary ? { summary } : {}),
    });
    const stack = undoStacks.get(before.id) ?? new DesignUndo();
    undoStacks.set(before.id, stack);
    stack.record({
      from: result.revision - 1,
      to: result.revision,
      boardIds: touchedBoards(operations, before.boards, result.boards),
      title: operations.some((op) => op.type === "title"),
      canvas: operations.some((op) => op.type === "canvas"),
      summary: summary || summarizeOperations(operations, before),
    });
    return result;
  };
  /** Undo or redo the person's last canvas edit by restoring the boards it touched. */
  const stepNow = (direction: "undo" | "redo") =>
    run(async () => {
      if (!doc || !sessionId || !editable) return;
      const stack = undoStacks.get(doc.id);
      const sourceStack = direction === "undo" ? stack?.undo : stack?.redo;
      const entry = sourceStack?.at(-1);
      if (!stack || !entry) return;
      const history = await window.electron.design.history({ sessionId, documentId: doc.id });
      const headNow = history[0]?.revision ?? head;
      if (blockedBy(entry, history, stack.ownedRevisions)) {
        // The agent edited the same boards since; restoring would discard that.
        stack.undo = [];
        stack.redo = [];
        toast(`${agentName} changed this since your edit. Use History to restore an earlier version.`);
        return;
      }
      const result = await window.electron.design.restore({
        sessionId,
        documentId: doc.id,
        revision: entry.from,
        expectedRevision: headNow,
        operationId: uid(),
        ...(entry.boardIds.length ? { boardIds: entry.boardIds } : {}),
        title: entry.title,
        canvas: entry.canvas,
        summary: `${direction === "undo" ? "Undo" : "Redo"} · ${entry.summary}`,
      });
      sourceStack?.pop();
      stack.ownedRevisions.add(result.revision);
      const back = { ...entry, from: entry.to, to: result.revision };
      if (direction === "undo") stack.redo.push(back);
      else stack.undo.push(back);
      await reload();
      if (historyOpen) await loadHistory();
    });
  const stepNowRef = useRef(stepNow);
  stepNowRef.current = stepNow;
  const busyRef = useRef(busy);
  busyRef.current = busy;
  /**
   * Undo or redo, from any entry (keys in the canvas or the layer list, the
   * menu). The canvas goes first: arrow-key moves not saved yet are what an
   * undo takes back, and a save under way is let finish so the step acts on
   * it rather than on the edit before.
   */
  const step = async (direction: "undo" | "redo") => {
    if (await canvas.current?.beforeHistoryStep(direction)) return;
    for (let i = 0; i < 120 && busyRef.current; i++) await new Promise((r) => setTimeout(r, 25));
    await stepNowRef.current(direction);
  };
  stepRef.current = (direction) => void step(direction);
  const update = (operations: DesignOperation[], summary?: string) => {
    if (!editable || !doc || !sessionId) return Promise.resolve();
    return run(async () => {
      await writeDesign(operations, summary);
      await reload();
    });
  };
  const selectPage = (id: string) => {
    setTweakPreview(undefined);
    setPageChoice(id);
    rendererStateStorage.setItem(pageKey, id);
    setSelection(undefined); setSelectedIds([]); setSelectedMarkIds([]);
    setLayerTarget(undefined); setFocusTarget(undefined); setActiveCommentId(undefined);
    setTextEdit(undefined); setTextInsert(undefined); setComposer(undefined); setPreviewing(false);
  };
  const createPage = () => void run(async () => {
    if (!doc || !editable || pages.length >= 40) return;
    if (doc.boards.length >= 32) throw new Error("This design has 32 boards. Remove a board before adding a page.");
    const page = { id: "page-" + uid(), name: `Page ${pages.length + 1}` };
    await writeDesign([
      { type: "canvas", expectedRevision: doc.revision, pages: [...pages, page] },
      { type: "add", name: nextBoardName(doc.boards), html: BLANK_BOARD, x: 0, y: 0, pageId: page.id },
    ], `Added ${page.name}`);
    await reload(); selectPage(page.id);
  });
  const deletePage = (id: string) => void run(async () => {
    if (!doc || !editable || pages.length <= 1) return;
    const index = pages.findIndex(page => page.id === id);
    if (index < 0) return;
    const boards = doc.boards.filter(board => designPageId(doc, board) === id);
    const operations: DesignOperation[] = boards.map(board => ({ type: "remove", boardId: board.id, expectedRevision: board.contentRevision }));
    operations.push({ type: "canvas", expectedRevision: doc.revision, pages: pages.filter(page => page.id !== id), marks: (doc.marks ?? []).filter(mark => designPageId(doc, mark) !== id) });
    await writeDesign(operations, `Deleted ${pages[index].name}`);
    await reload(); if (activePageId === id) selectPage(pages[index - 1]?.id ?? pages[index + 1].id);
    requestAnimationFrame(() => canvas.current?.focus());
  });
  const changeMarks = (changed: DesignMark[], reason: string) => {
    if (!doc) return;
    const byId = new Map(changed.map(mark => [mark.id, mark]));
    const marks = (doc.marks ?? []).map(mark => byId.get(mark.id) ?? mark);
    return update([{ type: "canvas", expectedRevision: doc.revision, marks }], `Changed canvas ${reason}`);
  };
  const inject = (text: string) => {
    const store = useAppStore.getState();
    const target = sessionId || store.createDraftSession();
    if (!store.sessions[target] && !useAppStore.getState().sessions[target])
      throw new Error("Conversation no longer exists.");
    store.requestChatInjection({
      sessionId: target,
      text,
      attachments: [],
      mode: "append",
      source: "design-canvas",
    });
  };

  /** Hands one thread message to the agent: screenshot, context and a linked chat row. */
  async function deliver(
    comment: DesignComment,
    messageId: string,
    input: CommentInput,
    reply: boolean,
  ) {
    if (!doc || !sessionId) return;
    const board = doc.boards.find((b) => b.id === comment.boardId);
    if (!board) throw new Error("That board was deleted.");
    const preview = await window.electron.design.preview({
      sessionId,
      documentId: doc.id,
      boardId: board.id,
      revision: doc.revision,
    });
    const bytes = Uint8Array.from(atob(preview.dataUrl.split(",")[1]), (c) =>
      c.charCodeAt(0),
    );
    const screenshot = await window.electron.createInlineImageAttachment(
      "image/png",
      bytes,
    );
    // Area comments lead with a close-up of the region, then the whole board.
    const crop =
      comment.anchor.area && comment.anchor.rect
        ? await cropBoardImage(preview.dataUrl, board.width, comment.anchor.rect)
            .then((b) => (b ? window.electron.createInlineImageAttachment("image/png", b) : undefined))
            .catch(() => undefined)
        : undefined;
    const layer = anchorLabel(board, comment.anchor);
    const earlier = comment.messages.filter((m) => m.id !== messageId);
    const state = sendDesignComment({
      sessionId,
      prompt: input.text,
      effectivePrompt: buildDesignCommentPrompt({
        text: input.text,
        documentId: doc.id,
        boardId: board.id,
        boardName: board.name,
        commentId: comment.id,
        contentRevision: board.contentRevision,
        documentRevision: preview.revision,
        anchor: comment.anchor,
        layerName: layer,
        thread: reply ? earlier : undefined,
      }),
      attachments: [
        ...(crop ? [crop] : []),
        ...(screenshot ? [screenshot] : []),
        ...input.attachments,
      ],
      design: {
        kind: "design-comment",
        documentId: doc.id,
        documentTitle: doc.title,
        boardId: board.id,
        boardName: board.name,
        ...(layer ? { layerName: layer } : {}),
        commentId: comment.id,
        messageId,
        reply,
      },
    });
    if (state === "queued") toast(`Queued until ${agentName} finishes the current turn`);
  }
  const submitComment = (target: Selection, input: CommentInput) =>
    run(async () => {
      if (!doc || !sessionId) return;
      const board = doc.boards.find((b) => b.id === target.boardId);
      if (!board) throw new Error("That board was deleted.");
      if (board.contentRevision !== target.revision)
        throw new Error("This board changed. Select the element again.");
      const { computedStyles: _styles, textRect: _textRect, ...anchor } = target.anchor;
      const toAgent = input.toAgent && canMention;
      const comment = await window.electron.design.comment({
        sessionId,
        documentId: doc.id,
        boardId: board.id,
        contentRevision: target.revision,
        anchor: {
          ...anchor,
          rect: anchor.rect ?? { x: 0, y: 0, width: board.width, height: 0 },
        },
        text: input.text,
        id: uid(),
        toAgent,
      });
      setComposer(undefined);
      setActiveCommentId(comment.id);
      await reload();
      if (toAgent)
        await deliver(comment, comment.id, input, false).catch((e) =>
          toast.error(`Saved as a note. ${errorText(e)}`),
        );
    });
  const replyTo = (comment: DesignComment, input: CommentInput) =>
    run(async () => {
      if (!doc || !sessionId) return;
      const toAgent = input.toAgent && canMention;
      const id = uid();
      const next = await window.electron.design.reply({
        sessionId,
        documentId: doc.id,
        commentId: comment.id,
        id,
        text: input.text,
        toAgent,
      });
      await reload();
      if (toAgent)
        await deliver(next, id, input, true).catch((e) =>
          toast.error(`Saved as a reply. ${errorText(e)}`),
        );
    });
  const resolve = (commentId: string, resolved = true) =>
    run(async () => {
      if (!doc || !sessionId) return;
      await window.electron.design.resolve({
        sessionId,
        documentId: doc.id,
        commentId,
        resolved,
      });
      if (activeCommentId === commentId) setActiveCommentId(undefined);
      await reload();
    });
  const restore = (revision: number, boardId?: string) =>
    run(async () => {
      if (!doc || !sessionId) return;
      await window.electron.design.restore({
        sessionId,
        documentId: doc.id,
        revision,
        expectedRevision: head,
        operationId: uid(),
        ...(boardId ? { boardId } : {}),
      });
      setHistorical(undefined);
      setCompare(undefined);
      await reload();
      await loadHistory();
    });
  const changeLayer = async (
    board: NonNullable<typeof activeBoard>,
    html: string,
    summary?: string,
  ) => {
    if (!editable || busy || !sessionId || !doc)
      throw new Error("Design is not editable right now.");
    setBusy(true);
    try {
      const result = await writeDesign(
        [{ type: "content", boardId: board.id, expectedRevision: board.contentRevision, html }],
        summary,
      );
      if (selection?.boardId === board.id && selection.anchor.nodeId) {
        if (!findDesignLayer(readDesignLayers(html), selection.anchor.nodeId)) {
          setSelection(undefined);
          setLayerTarget(undefined);
        }
      }
      await reload();
      // The board's revision after this write: what a measurement must be at least as new as to show it.
      return result.boards.find((b) => b.id === board.id)?.contentRevision ?? board.contentRevision + 1;
    } finally {
      setBusy(false);
    }
  };
  const selectLayer = (boardId: string, node: DesignLayer, revision: number) => {
    setSelectedIds([boardId]);
    setSelection({ boardId, revision, anchor: { nodeId: node.id, text: node.text } });
    setLayerTarget({ boardId, nodeId: node.id, request: Date.now() });
  };
  /** Selects these layers of a board: none is the board itself, one a layer, more a selection of several. */
  const selectLayers = (board: Pick<DesignBoard, "id" | "html" | "contentRevision">, nodeIds: string[]) => {
    const tree = readDesignLayers(board.html);
    const nodes = [...new Set(nodeIds)].flatMap((id) => findDesignLayer(tree, id) ?? []);
    setTextEdit(undefined);
    setComposer(undefined);
    setActiveCommentId(undefined);
    if (nodes.length === 1) return selectLayer(board.id, nodes[0], board.contentRevision);
    setSelectedIds([board.id]);
    setSelection(undefined);
    setLayerTarget(undefined);
    if (nodes.length > 1) {
      setMulti({ boardId: board.id, revision: board.contentRevision, nodeIds: nodes.map((n) => n.id) });
      if (tab === "comments") setTab("design");
    }
  };
  /** Shift-click: adds a layer to the selection or takes it out. A layer and a layer inside it are never both selected. */
  const toggleLayer = (board: DesignBoard, nodeId: string) => {
    const current =
      multi?.boardId === board.id
        ? multi.nodeIds
        : selection?.boardId === board.id && selection.anchor.nodeId
          ? [selection.anchor.nodeId]
          : [];
    if (current.includes(nodeId)) return selectLayers(board, current.filter((id) => id !== nodeId));
    const tree = readDesignLayers(board.html);
    const holds = (outer: string, inner: string) => !!designLayerPath(tree, inner)?.some((n) => n.id === outer);
    selectLayers(board, [...current.filter((id) => !holds(id, nodeId) && !holds(nodeId, id)), nodeId]);
  };
  // Layers selected together follow the board: ids that are gone drop out,
  // and a board that changed (an edit, an undo) keeps what is left selected.
  useEffect(() => {
    if (!multi || !doc) return;
    const board = doc.boards.find((b) => b.id === multi.boardId);
    // A selection made by an edit can be ahead of the document still on screen: wait for it.
    if (board && !historical && board.contentRevision <= multi.revision) return;
    const tree = board && !historical ? readDesignLayers(board.html) : [];
    const kept = multi.nodeIds.filter((id) => findDesignLayer(tree, id));
    const next = board && kept.length > 1 ? { ...multi, revision: board.contentRevision, nodeIds: kept } : undefined;
    // Only while this is still the selection: an edit that just finished may have set its own.
    setMulti((current) => (current === multi ? next : current));
  }, [doc, multi, historical]);
  /** The layers an edit applies to: those selected together, or the one selected. */
  const selectedLayers = () => {
    const target = multi ?? (selection?.anchor.nodeId ? { boardId: selection.boardId, revision: selection.revision, nodeIds: [selection.anchor.nodeId] } : undefined);
    const board = target && doc?.boards.find((b) => b.id === target.boardId);
    return target && board ? { board, revision: target.revision, nodeIds: target.nodeIds } : undefined;
  };
  /** One write for an edit of the selected layers; what it returns to select becomes the selection. */
  const editLayers = (
    summary: string | ((count: number) => string),
    transform: (board: DesignBoard, nodeIds: string[]) => Promise<{ html: string; select?: string[] } | undefined> | { html: string; select?: string[] } | undefined,
  ) =>
    run(async () => {
      const target = selectedLayers();
      if (!target || !editable) return;
      if (target.revision !== target.board.contentRevision) throw new Error("Layer changed. Select it again before editing.");
      const edit = await transform(target.board, target.nodeIds);
      if (!edit || edit.html === target.board.html) return;
      const result = await writeDesign(
        [{ type: "content", boardId: target.board.id, expectedRevision: target.board.contentRevision, html: edit.html }],
        typeof summary === "string" ? summary : summary(target.nodeIds.length),
      );
      await reload();
      const next = result.boards.find((b) => b.id === target.board.id);
      if (next) selectLayers(next, edit.select ?? target.nodeIds);
    });
  const layerWord = (count: number) => (count === 1 ? "layer" : `${count} layers`);
  /**
   * What moves when a layer moves: the layer itself, or for a group (which
   * has no box of its own) the layers inside it, however deep the groups go.
   */
  const movable = (boardId: string, nodeIds: string[]) =>
    movableLayers(async (ids): Promise<Record<string, LayerGeometry | null>> => (await canvas.current?.geometry(boardId, ids)) ?? {}, nodeIds);
  /**
   * A run of arrow-key moves, saved as one change: the offsets the canvas
   * previewed, by layer. A layer that is gone by now (deleted meanwhile) is
   * left out; with none left nothing is written.
   */
  const commitNudge = async (board: DesignBoard, moves: Record<string, Record<string, string>>, selected: string[]) => {
    try {
      const tree = readDesignLayers(board.html);
      let html = board.html;
      for (const [id, styles] of Object.entries(moves)) {
        const node = findDesignLayer(tree, id);
        if (!node) continue;
        const style = document.createElement("div").style;
        style.cssText = node.styles.cssText;
        for (const [k, v] of Object.entries(styles)) style.setProperty(k, v, "important");
        html = replaceDesignLayerStyle(html, id, style.cssText);
      }
      if (html === board.html) return board.contentRevision;
      const one = selected.length === 1 ? findDesignLayer(tree, selected[0]) : undefined;
      return await changeLayer(board, html, one ? `Moved ${shortName(one.name)}` : `Moved ${selected.length} layers`);
    } catch (e) {
      setFailure(errorText(e));
      return false as const;
    }
  };
  /** Offsets each layer by its delta with inline styles, as nudging does. */
  const offsetLayers = (
    html: string,
    found: Awaited<ReturnType<typeof movable>>,
    deltas: Record<string, { x: number; y: number }>,
  ) => {
    const tree = readDesignLayers(html);
    for (const [id, delta] of Object.entries(deltas))
      for (const target of found.moves[id] ?? []) {
        const node = findDesignLayer(tree, target);
        const computed = found.geometry[target];
        if (!node || !computed) continue;
        const style = document.createElement("div").style;
        style.cssText = node.styles.cssText;
        for (const [k, v] of Object.entries(offsetDeclarations(computed, delta))) style.setProperty(k, v, "important");
        html = replaceDesignLayerStyle(html, target, style.cssText);
      }
    return html;
  };
  /** Align the selected layers with each other (one layer: inside its parent), or space them evenly. */
  const arrangeLayers = (action: ArrangeAction) =>
    editLayers(
      (count) => (action.startsWith("distribute") ? `Distributed ${layerWord(count)}` : `Aligned ${layerWord(count)} ${action}`),
      async (board, nodeIds) => {
        const found = await movable(board.id, nodeIds);
        const rects = Object.fromEntries(nodeIds.flatMap((id) => (found.geometry[id] ? [[id, found.geometry[id]!.rect] as const] : [])));
        const deltas =
          action === "distribute-x" || action === "distribute-y"
            ? distributeDeltas(rects, action === "distribute-x" ? "x" : "y")
            : alignDeltas(rects, action, nodeIds.length === 1 ? found.geometry[nodeIds[0]]?.within : undefined);
        return Object.keys(deltas).length ? { html: offsetLayers(board.html, found, deltas) } : undefined;
      },
    );
  const groupLayers = () =>
    editLayers((count) => `Grouped ${layerWord(count)}`, (board, nodeIds) => {
      const grouped = groupDesignLayers(board.html, nodeIds);
      return { html: grouped.html, select: [grouped.nodeId] };
    });
  const ungroupLayers = () =>
    editLayers("Ungrouped layers", (board, nodeIds) => {
      let html = board.html;
      const tree = readDesignLayers(html);
      // With several selected, the ones holding layers are ungrouped; the rest stay selected.
      const groups = nodeIds.filter((id) => nodeIds.length === 1 || findDesignLayer(tree, id)?.children.length);
      if (!groups.length) throw new Error("These layers have no layers inside to ungroup.");
      const select = nodeIds.filter((id) => !groups.includes(id));
      for (const id of groups) {
        const ungrouped = ungroupDesignLayer(html, id);
        html = ungrouped.html;
        select.push(...ungrouped.nodeIds);
      }
      return { html, select };
    });
  const duplicateLayers = () =>
    editLayers((count) => `Duplicated ${layerWord(count)}`, (board, nodeIds) => {
      const copy = duplicateDesignLayers(board.html, nodeIds);
      return { html: copy.html, select: copy.nodeIds };
    });
  const removeLayers = () =>
    editLayers((count) => `Deleted ${layerWord(count)}`, (board, nodeIds) => ({ html: removeDesignLayers(board.html, nodeIds), select: [] }));
  const nudgeLayers = (dx: number, dy: number) =>
    editLayers((count) => `Moved ${layerWord(count)}`, async (board, nodeIds) => {
      const found = await movable(board.id, nodeIds);
      return { html: offsetLayers(board.html, found, Object.fromEntries(nodeIds.map((id) => [id, { x: dx, y: dy }]))) };
    });
  /** ⌘A inside a board: every layer beside the selected one. */
  const selectSiblings = () => {
    const target = selectedLayers();
    if (!target) return;
    const tree = readDesignLayers(target.board.html);
    const parent = designLayerPath(tree, target.nodeIds[0])?.at(-1);
    selectLayers(target.board, (parent ? parent.children : tree).map((n) => n.id));
  };
  /** Layer list drag: move layers before, after or into another layer of their board. */
  const reparentLayers = async (board: DesignBoard, nodeIds: string[], parentId: string | null, index: number) => {
    const tree = readDesignLayers(board.html);
    const parent = parentId ? findDesignLayer(tree, parentId) : undefined;
    const first = findDesignLayer(tree, nodeIds[0]);
    const what = nodeIds.length === 1 && first ? shortName(first.name) : `${nodeIds.length} layers`;
    const html = reparentDesignLayers(board.html, nodeIds, parentId, index);
    if (html === board.html) return;
    await changeLayer(board, html, `Moved ${what} into ${parent ? shortName(parent.name) : board.name}`);
    selectLayers({ id: board.id, html, contentRevision: board.contentRevision + 1 }, nodeIds);
  };
  /** Copies the selected layers; `cut` also removes them. False when there is nothing of ours to copy. */
  const copyLayers = (data: DataTransfer | null, cut: boolean): boolean => {
    const target = selectedLayers();
    if (!target || !doc || !data) return false;
    const { board, nodeIds } = target;
    let markup: string;
    try {
      markup = copyDesignLayers(board.html, nodeIds);
    } catch {
      return false;
    }
    const tree = readDesignLayers(board.html);
    const text = nodeIds.map((id) => findDesignLayer(tree, id)?.text ?? "").filter(Boolean).join("\n");
    // Styles the board's stylesheet gives these layers are read from its frame,
    // so a paste on another board looks the same; the plain markup is ready at once.
    const resolved = (canvas.current?.copyStyles(board.id, nodeIds) ?? Promise.resolve(null))
      .then((rendered) => (rendered ? copyDesignLayers(board.html, nodeIds, rendered) : null))
      .catch(() => null);
    const clip: LayerClip = { v: 1, token: uid(), documentId: doc.id, boardId: board.id, count: nodeIds.length, markup };
    layerClipboard.set({ ...clip, text, resolved });
    data.setData(LAYERS_MIME, JSON.stringify(clip));
    data.setData("text/plain", text);
    if (cut) void removeLayers();
    return true;
  };
  /** Pastes copied layers after the selected layer, or at the end of the selected board. */
  const pasteLayers = (clip: LayerClip) =>
    run(async () => {
      if (!doc || !editable) return;
      const target = selectedLayers();
      const board = target?.board ?? activeBoard;
      if (!board) {
        toast("Select a board or a layer to paste into.");
        return;
      }
      const held = layerClipboard.get();
      const sameBoard = clip.documentId === doc.id && clip.boardId === board.id;
      // On its own board the copy keeps using the board's stylesheet; elsewhere it brings its styles along.
      const markup = sameBoard ? clip.markup : ((held?.token === clip.token ? await held.resolved : null) ?? clip.markup);
      const order = flatLayerIds(readDesignLayers(board.html));
      const after = target?.nodeIds.reduce((last, id) => (order.indexOf(id) > order.indexOf(last) ? id : last));
      const pasted = pasteDesignLayers(board.html, markup, pasteTargetAfter(board.html, after));
      const result = await writeDesign(
        [{ type: "content", boardId: board.id, expectedRevision: board.contentRevision, html: pasted.html }],
        `Pasted ${layerWord(pasted.nodeIds.length)} into ${board.name}`,
      );
      await reload();
      const next = result.boards.find((b) => b.id === board.id);
      if (next) selectLayers(next, pasted.nodeIds);
    });
  /**
   * Keyboard moves through the layer tree: into the first child, up to the
   * parent (a top-level layer's parent is its board), or across siblings
   * (boards when no layer is selected). False when there is nowhere to go.
   */
  const navigateLayers = (direction: "child" | "parent" | "next" | "prev"): boolean => {
    if (!doc) return false;
    const nodeId = selection?.anchor.nodeId;
    const boardId = selection?.boardId ?? selected;
    const board = doc.boards.find((b) => b.id === boardId);
    if (!board) return false;
    const tree = readDesignLayers(board.html);
    const step = <T,>(list: T[], at: number) => list[(at + (direction === "next" ? 1 : -1) + list.length) % list.length];
    if (!nodeId) {
      if (direction === "child") {
        if (!tree[0]) return false;
        selectLayer(board.id, tree[0], board.contentRevision);
        return true;
      }
      if (direction === "next" || direction === "prev") {
        const pageBoards = doc.boards.filter(item => designPageId(doc, item) === activePageId);
        const next = step(pageBoards, pageBoards.indexOf(board));
        if (!next) return false;
        setSelectedIds([next.id]);
        setSelection(undefined);
        setLayerTarget(undefined);
        return true;
      }
      return false;
    }
    const node = findDesignLayer(tree, nodeId);
    const ancestors = designLayerPath(tree, nodeId);
    if (!node || !ancestors) return false;
    const parent = ancestors[ancestors.length - 1];
    if (direction === "parent") {
      if (parent) selectLayer(board.id, parent, board.contentRevision);
      else {
        setSelectedIds([board.id]);
        setSelection(undefined);
        setLayerTarget(undefined);
      }
      return true;
    }
    if (direction === "child") {
      if (!node.children[0]) return false;
      selectLayer(board.id, node.children[0], board.contentRevision);
      return true;
    }
    const siblings = parent ? parent.children : tree;
    if (siblings.length < 2) return false;
    selectLayer(board.id, step(siblings, siblings.findIndex((n) => n.id === nodeId)), board.contentRevision);
    return true;
  };
  /**
   * Auto layout for the selected layer: lay out its own children (direction
   * and grid columns read from where they are now), or wrap the layer in a
   * new auto layout container, which then becomes the selection.
   */
  const applyAutoLayout = async (kind: AutoLayoutKind | "infer", wrap?: boolean) => {
    const target = selection;
    const board = doc?.boards.find((b) => b.id === target?.boardId);
    const node = board && target?.anchor.nodeId ? findDesignLayer(readDesignLayers(board.html), target.anchor.nodeId) : undefined;
    if (!board || !node) return;
    const wrapIt = wrap ?? node.children.length === 0;
    let layout: { kind: AutoLayoutKind; columns?: number } = { kind: kind === "infer" ? "column" : kind };
    if (!wrapIt && node.children.length > 1) {
      const rects = await canvas.current?.measure(board.id, node.children.map((c) => c.id));
      const boxes = Object.values(rects ?? {}).filter((r): r is NonNullable<typeof r> => !!r);
      const inferred = inferAutoLayout(boxes);
      if (kind === "infer") layout = { kind: inferred.direction };
      if (layout.kind === "grid") layout.columns = inferred.columns > 1 ? inferred.columns : 2;
    }
    const name = node.name.split(" · ")[0];
    try {
      if (wrapIt) {
        const wrapped = wrapInAutoLayout(board.html, node.id, layout);
        await changeLayer(board, wrapped.html, `Wrapped ${name} in auto layout`);
        const fresh = findDesignLayer(readDesignLayers(wrapped.html), wrapped.nodeId);
        if (fresh) selectLayer(board.id, fresh, board.contentRevision + 1);
      } else {
        const label = layout.kind === "grid" ? `a ${layout.columns ?? 2}-column grid` : `a ${layout.kind}`;
        await changeLayer(board, setAutoLayout(board.html, node.id, layout), `Laid out ${name} as ${label}`);
      }
    } catch (e) {
      setFailure(errorText(e));
    }
  };
  /** Text and Frame tools: one write per new layer, which then becomes the selection. */
  /**
   * Dropped or pasted images: all are added to the design first, then placed
   * in one write where they landed: in a board (image layers at that spot) or,
   * off any board, as new boards of their size side by side.
   */
  const placeImages = async (files: File[], at: { board?: DesignBoard; target: DropTarget | null; world?: { x: number; y: number } }) => {
    if (!doc || !sessionId || !editable) return;
    const added: { src: string; name: string; width?: number; height?: number }[] = [];
    for (const file of files.slice(0, 8)) {
      try {
        const info = await window.electron.design.addAsset({ sessionId, documentId: doc.id, bytes: new Uint8Array(await file.arrayBuffer()), mime: file.type, name: file.name || "image" });
        added.push({ src: `aegis-asset:${info.id}`, name: (file.name || "Image").replace(/\.[a-z0-9]+$/i, ""), width: info.width ?? undefined, height: info.height ?? undefined });
      } catch (e) {
        setFailure(errorText(e));
      }
    }
    if (!added.length) return;
    const label = added.length === 1 ? added[0].name : `${added.length} images`;
    const board = at.board;
    if (board) {
      const fill = at.target?.direction === "row" ? "max-width:100%" : "width:100%";
      let html = board.html;
      let nodeId = "";
      added.forEach((img, i) => {
        ({ html, nodeId } = insertDesignLayer(html, at.target?.containerId ?? undefined, (at.target?.index ?? 1e6) + i, { tag: "img", name: img.name, attrs: { src: img.src, alt: img.name }, style: `display:block;${fill};height:auto` }));
      });
      await run(async () => {
        const result = await writeDesign([{ type: "content", boardId: board.id, expectedRevision: board.contentRevision, html }], `Added ${label} to ${board.name}`);
        await reload();
        const next = result.boards.find((b) => b.id === board.id);
        const node = next && findDesignLayer(readDesignLayers(next.html), nodeId);
        if (next && node) selectLayer(board.id, node, next.contentRevision);
      });
      return;
    }
    let x = at.world?.x;
    const operations: DesignOperation[] = added.map((img) => {
      const width = Math.max(200, Math.min(1440, img.width ?? 800));
      const height = Math.max(100, Math.min(4096, Math.round(img.height && img.width ? (img.height * width) / img.width : 600)));
      const attr = img.name.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
      const op: DesignOperation = { type: "add", name: img.name, pageId: activePageId, width, height, ...(x !== undefined && at.world ? { x: Math.round(x), y: Math.round(at.world.y) } : {}), html: `<main style="margin:0"><img src="${img.src}" alt="${attr}" data-aegis-layer-name="${attr}" style="display:block;width:100%;height:auto"></main>` };
      if (x !== undefined) x += width + 80;
      return op;
    });
    await update(operations, `Added ${label}`);
  };
  // Pasting an image on the canvas: into the selected board, or as a new board.
  const placeImagesRef = useRef(placeImages);
  placeImagesRef.current = placeImages;
  const layerClipRef = useRef({ copy: copyLayers, paste: pasteLayers });
  layerClipRef.current = { copy: copyLayers, paste: pasteLayers };
  useEffect(() => {
    if (hidden) return;
    const field = "input, textarea, [contenteditable='true']";
    const onCanvas = (e: ClipboardEvent) => {
      const at = e.target instanceof Element ? e.target : null;
      const panel = root.current;
      return !!at && !!panel && panel.contains(at) && !at.closest(field);
    };
    // Text left selected elsewhere in the window makes itself the event's target:
    // what counts for layers is that the canvas has focus and no text of its own is selected.
    const layersFocused = () => {
      const panel = root.current;
      const active = document.activeElement;
      if (!panel || !active || !panel.contains(active) || active.closest(field)) return false;
      const picked = window.getSelection();
      return !(picked && !picked.isCollapsed && picked.anchorNode && panel.contains(picked.anchorNode));
    };
    const paste = (e: ClipboardEvent) => {
      if (!onCanvas(e) && !layersFocused()) return;
      const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
      // Copied layers first; an image copied since then replaces them on the clipboard.
      const clip = clipFromPaste(e.clipboardData, files.length > 0);
      if (clip) {
        e.preventDefault();
        void layerClipRef.current.paste(clip);
        return;
      }
      if (!files.length) return;
      e.preventDefault();
      void placeImagesRef.current(files, { board: activeBoardRef.current, target: null });
    };
    // Copy and cut of the selected layers; selected text (the Code tab, a comment) copies as text.
    const copy = (e: ClipboardEvent) => {
      if (!layersFocused()) return;
      if (layerClipRef.current.copy(e.clipboardData, e.type === "cut")) e.preventDefault();
    };
    window.addEventListener("paste", paste);
    window.addEventListener("copy", copy);
    window.addEventListener("cut", copy);
    return () => {
      window.removeEventListener("paste", paste);
      window.removeEventListener("copy", copy);
      window.removeEventListener("cut", copy);
    };
  }, [hidden]);
  const insertLayer = (
    boardId: string,
    revision: number,
    parentId: string | null,
    index: number,
    layer: Parameters<typeof insertDesignLayer>[3],
    summary: string,
  ) => {
    // Another save is in flight: keep the new layer and write it right after.
    if (busy) {
      pendingInsert.current = [boardId, revision, parentId, index, layer, summary];
      return;
    }
    return run(async () => {
      const board = doc?.boards.find((b) => b.id === boardId);
      if (!board) throw new Error("That board was deleted.");
      if (board.contentRevision !== revision)
        throw new Error("The board changed while you were adding to it. Try again.");
      const { html, nodeId } = insertDesignLayer(board.html, parentId ?? undefined, index, layer);
      const result = await writeDesign(
        [{ type: "content", boardId, expectedRevision: board.contentRevision, html }],
        summary,
      );
      await reload();
      const next = result.boards.find((b) => b.id === boardId);
      const node = next && findDesignLayer(readDesignLayers(next.html), nodeId);
      if (next && node) selectLayer(boardId, node, next.contentRevision);
    });
  };
  const pendingInsert = useRef<Parameters<typeof insertLayer> | null>(null);
  useEffect(() => {
    const args = pendingInsert.current;
    if (busy || !args) return;
    pendingInsert.current = null;
    void insertLayer(...args);
  }, [busy]);
  const createBoard = (rect: Rect) =>
    run(async () => {
      if (!doc) return;
      const name = nextBoardName(doc.boards);
      const result = await writeDesign(
        [{ type: "add", pageId: activePageId, name, html: BLANK_BOARD, x: Math.round(rect.x), y: Math.round(rect.y), width: rect.width, height: rect.height }],
        `Added ${name}`,
      );
      await reload();
      const created = result.boards.find((b) => !doc.boards.some((o) => o.id === b.id));
      if (created) {
        setSelection(undefined);
        setLayerTarget(undefined);
        setSelectedIds([created.id]);
      }
    });
  /** In-place text editing for an unlocked text layer on the current version. */
  const editableText = (target: Selection | undefined) => {
    if (!editable || !target?.anchor.nodeId || !doc) return undefined;
    const board = doc.boards.find((b) => b.id === target.boardId);
    if (!board || board.contentRevision !== target.revision) return undefined;
    const tree = readDesignLayers(board.html);
    const node = findDesignLayer(tree, target.anchor.nodeId);
    if (!node || node.locked) return undefined;
    if (designLayerPath(tree, node.id)?.some((n) => n.locked)) return undefined;
    if (node.textEditable) return { board, node, own: false };
    // A layer that holds other layers and one run of words of its own: those
    // words are edited where they sit. Words a board's logic writes are not.
    const own =
      node.ownText !== undefined && !!target.anchor.textRect && !(node.ownText.includes("{{") && isDesignComponent(board.html));
    return own ? { board, node, own: true } : undefined;
  };
  /** The selected layer can be dragged or resized: current version, unlocked. */
  const layerEditable = (target: Selection | undefined) => {
    if (!editable || busy || !target?.anchor.nodeId || !doc) return undefined;
    const board = doc.boards.find((b) => b.id === target.boardId);
    if (!board || board.contentRevision !== target.revision) return undefined;
    const tree = readDesignLayers(board.html);
    const node = findDesignLayer(tree, target.anchor.nodeId);
    if (!node || node.locked) return undefined;
    const path = designLayerPath(tree, node.id) ?? [];
    if (path.some((n) => n.locked)) return undefined;
    return { board, node, tree };
  };
  const shortName = (name: string) => name.split(" · ")[0];
  const moveLayer = async (
    board: NonNullable<typeof activeBoard>,
    nodeId: string,
    parentId: string,
    index: number,
  ) => {
    try {
      const tree = readDesignLayers(board.html);
      const node = findDesignLayer(tree, nodeId);
      const parent = findDesignLayer(tree, parentId);
      const sameParent = designLayerPath(tree, nodeId)?.at(-1)?.id === parentId;
      return await changeLayer(
        board,
        moveDesignLayer(board.html, nodeId, parentId, index),
        node && parent
          ? sameParent
            ? `Reordered ${shortName(node.name)} in ${shortName(parent.name)}`
            : `Moved ${shortName(node.name)} into ${shortName(parent.name)}`
          : undefined,
      );
    } catch (e) {
      setFailure(errorText(e));
      return false;
    }
  };
  const resizeLayer = async (
    board: NonNullable<typeof activeBoard>,
    nodeId: string,
    size: Record<string, string>,
  ) => {
    try {
      const node = findDesignLayer(readDesignLayers(board.html), nodeId);
      if (!node) throw new Error("Layer no longer exists.");
      const el = document.createElement("div");
      el.style.cssText = node.styles.cssText;
      // A width replaces Fill: drop the flex shorthand before setting longhands.
      if (size.width) el.style.removeProperty("flex");
      for (const [k, v] of Object.entries(size)) {
        if (v) el.style.setProperty(k, v, "important");
        else el.style.removeProperty(k);
      }
      const hug = size.width === "fit-content" || size.height === "";
      return await changeLayer(
        board,
        replaceDesignLayerStyle(board.html, nodeId, el.style.cssText),
        hug ? `${shortName(node.name)} hugs its content` : `Resized ${shortName(node.name)}`,
      );
    } catch (e) {
      setFailure(errorText(e));
      return false;
    }
  };
  const styleLayer = async (
    board: NonNullable<typeof activeBoard>,
    nodeId: string,
    styles: Record<string, string>,
    kind: "gap" | "padding" | "move" | "absolute",
  ) => {
    try {
      const node = findDesignLayer(readDesignLayers(board.html), nodeId);
      if (!node) throw new Error("Layer no longer exists.");
      const el = document.createElement("div");
      el.style.cssText = node.styles.cssText;
      for (const [k, v] of Object.entries(styles)) {
        if (v && v !== "auto") el.style.setProperty(k, v, "important");
        else el.style.removeProperty(k);
      }
      const name = shortName(node.name);
      return await changeLayer(
        board,
        replaceDesignLayerStyle(board.html, nodeId, el.style.cssText),
        kind === "gap"
          ? `Changed gap in ${name}`
          : kind === "padding"
            ? `Changed padding of ${name}`
            : kind === "absolute"
              ? `Made ${name} absolute`
              : `Moved ${name}`,
      );
    } catch (e) {
      setFailure(errorText(e));
      return false;
    }
  };
  const startTextEdit = (
    target: (Selection & { caret?: { x: number; y: number } }) | undefined = selection,
  ): boolean => {
    if (!editableText(target)) return false;
    setComposer(undefined);
    setActiveCommentId(undefined);
    setTextEdit(target);
    return true;
  };
  const startComment = (): boolean => {
    if (!editable || !doc) return false;
    setCommentsHidden(false);
    if (selection) {
      setComposer(selection);
      setActiveCommentId(undefined);
      return true;
    }
    if (activeBoard) {
      setComposer({ boardId: activeBoard.id, revision: activeBoard.contentRevision, anchor: {} });
      setActiveCommentId(undefined);
      return true;
    }
    return false;
  };
  /**
   * Hands the selected boards (or all of them) to the project: their HTML and
   * a README are written under .aegis/design/, then the request goes to the
   * agent pointing at those files. Without a project folder, the agent reads
   * the design itself.
   */
  const implement = () =>
    run(async () => {
      if (!doc || !sessionId) return;
      const boardIds = selectedIds.filter((id) => doc.boards.some((b) => b.id === id));
      const chosen = boardIds.length ? doc.boards.filter((b) => boardIds.includes(b.id)) : doc.boards;
      const what = chosen.length === 1 ? `the "${chosen[0].name}" board` : `${chosen.length} boards`;
      let handoff: Awaited<ReturnType<typeof window.electron.design.handoff>> | undefined;
      try {
        handoff = await window.electron.design.handoff({ sessionId, documentId: doc.id, boardIds });
      } catch (e) {
        toast(`Couldn't write the boards into the project (${errorText(e)}). The agent will read the design instead.`);
      }
      inject(
        handoff
          ? [
              `Implement ${what} from design "${doc.title}" in this project, using its existing components, styles and tokens.`,
              `The boards are in ${handoff.folder}/ (start with README.md): ${handoff.boards.map((b) => `${b.name} → ${b.file}`).join(", ")}.`,
              `They are static references for layout, type, spacing and copy, not code to paste in. Design ${doc.id} has the latest version (design_read).`,
            ].join(" ")
          : `Implement ${what} from design "${doc.title}" (document ${doc.id}) in this project using its existing components. Read the design with design_read first.`,
      );
      if (handoff) toast.success(`${chosen.length === 1 ? "Board" : `${chosen.length} boards`} written to ${handoff.folder}`);
    });
  const exportCode = (format: "react" | "clean-html") =>
    run(async () => {
      if (!doc || !sessionId) return;
      const boardIds = selectedIds.filter((id) => doc.boards.some((b) => b.id === id));
      const label = format === "react" ? "React components" : "Clean HTML";
      try {
        const handoff = await window.electron.design.handoff({
          sessionId,
          documentId: doc.id,
          ...(boardIds.length ? { boardIds } : {}),
          format,
        });
        const revealTarget = handoff.absoluteFolder;
        toast.success(`${label} written to ${handoff.folder}`, {
          ...(revealTarget ? { action: { label: "Show", onClick: () => void window.electron.revealPath(revealTarget) } } : {}),
        });
      } catch (e) {
        toast.error(`Couldn't export ${label} (${errorText(e)})`);
      }
    });
  const flowLinks = useMemo(() => extractCanvasFlowLinks(doc?.boards ?? []), [doc?.boards]);
  const brokenFlowCount = useMemo(() => flowLinks.filter((l) => !l.resolved).length, [flowLinks]);
  const tokenDrift = useMemo(() => detectTokenDrift({ boards: doc?.boards ?? [] }), [doc?.boards]);
  const syncTokensFromBoard = (source: DesignBoard) =>
    run(async () => {
      if (!doc || !editable || !sessionId) return;
      const sourceMap = new Map(readBoardTokens(source.html).map((t) => [t.name, t.value] as const));
      if (!sourceMap.size) return;
      const ops: DesignOperation[] = [];
      for (const target of doc.boards) {
        if (target.id === source.id) continue;
        const synced = syncBoardTokens(target.html, sourceMap);
        if (synced.html !== target.html) {
          ops.push({
            type: "content",
            boardId: target.id,
            expectedRevision: target.contentRevision,
            html: synced.html,
          });
        }
      }
      if (!ops.length) {
        toast("All boards already match these tokens.");
        return;
      }
      await writeDesign(ops, `Synced tokens from ${source.name}`);
      await reload();
      toast.success(`Synced tokens from ${source.name} to ${ops.length} board${ops.length === 1 ? "" : "s"}`);
    });
  /**
   * Export, then say where it went: a save dialog can be cancelled, and a
   * file ready is not a file saved until the user picked where.
   */
  const exportAs = (
    format: "pdf" | "html" | "png" | "pptx",
    boardId?: string,
    only?: { boardIds?: string[]; scale?: 1 | 2 },
  ) =>
    run(async () => {
      const what = format === "pdf" ? "PDF" : format === "html" ? "HTML bundle" : format === "pptx" ? "PowerPoint" : "PNG";
      setExporting(true);
      try {
      const r = await window.electron.design.export({
        sessionId: sessionId!,
        documentId: doc!.id,
        revision: doc!.revision,
        format,
        ...(boardId ? { boardId } : {}),
        ...(only?.boardIds ? { boardIds: only.boardIds } : {}),
        // A board's own download is about that board, wherever its page is.
        ...(!exportAllPages && !boardId && !only?.boardIds ? { pageId: activePageId } : {}),
        ...(format === "png" ? { scale: only?.scale ?? exportScale } : {}),
      });
      if (r.saved && r.path) {
        const saved = r.path;
        toast.success(`${what} saved as ${saved.split(/[\\/]/).pop()}`, {
          action: { label: "Show", onClick: () => void window.electron.revealPath(saved) },
        });
      } else if (!r.saved) toast(`${what} export canceled`);
      } finally { setExporting(false); }
    });
  const exportBoard = (boardId: string) => exportAs("png", boardId);

  if (hidden) return null;
  const projectPath = session?.projectCwd ?? session?.cwd ?? "";
  const projectName = projectPath.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";
  if (!documentId)
    return (
      <section
        className="design-panel design-library"
        aria-label="Design workspace"
      >
        <div className="design-library-heading">
          <div>
            <h2>Designs</h2>
            <p>{projectName ? `In ${projectName}` : "In this conversation"}</p>
          </div>
          <button
            className="design-library-new"
            disabled={!session || session.readOnly || busy || session.isDraft}
            onClick={() =>
              void run(async () => {
                const d = await window.electron.design.create({
                  sessionId: sessionId!,
                  title: "Untitled design",
                  operationId: uid(),
                });
                useAppStore
                  .getState()
                  .setActiveRightUtilityTab(`design:${d.id}`);
              })
            }
          >
            <Plus size={14} />
            New design
          </button>
        </div>
        {failure && (
          <p role="alert" className="design-error">
            {failure}
          </p>
        )}
        {list.length ? (
          <DesignCards
            designs={list}
            coverSession={sessionId ?? undefined}
            tagMembers
            onOpen={(d) => useAppStore.getState().setActiveRightUtilityTab(`design:${d.id}`)}
          />
        ) : (
          <div className="design-welcome">
            <div className="design-empty-boards">
              <i />
              <i />
            </div>
            <h3>A canvas for your next idea</h3>
            <p>
              Describe a website or app. {agentName} draws the boards here,
              ready for your feedback.
            </p>
            <button
              onClick={() =>
                inject(
                  "Design a homepage and a pricing page for this project with the design tools.",
                )
              }
              disabled={!!session?.readOnly}
            >
              Start designing in chat ↗
            </button>
          </div>
        )}
      </section>
    );

  const openCommentCount = doc?.comments.filter(comment => comment.status !== "resolved").length ?? 0;
  const pins: CanvasPin[] = (doc?.comments ?? [])
    .filter((c) => (c.status !== "resolved" || c.id === activeCommentId) && canvasBoards.some(board => board.id === c.boardId))
    .map((c) => ({
      id: c.id,
      boardId: c.boardId,
      nodeId: c.anchor.nodeId,
      nodeIds: c.anchor.area ? c.anchor.nodeIds : undefined,
      offset: c.anchor.offset,
      rect: c.anchor.rect,
      initial: initialOf(authorName(c.author, user)),
      status: c.status,
    }));
  const activeComment = doc?.comments.find((c) => c.id === activeCommentId);
  const compareComment = doc?.comments.find((c) => c.id === compare?.commentId);
  const status = historical
    ? "Viewing an earlier version"
    : exporting
      ? "Preparing export…"
      : busy
      ? "Saving…"
      : session?.readOnly
        ? "Read-only"
        : "saved";

  const pagePicker = (
    doc && <DesignPages pages={pages} activeId={activePageId} editable={editable && !busy}
          onSelect={selectPage} onCreate={createPage} onDelete={deletePage}
          onRename={(id, name) => void update([{ type: "canvas", expectedRevision: doc.revision, pages: pages.map(page => page.id === id ? { ...page, name } : page) }], `Renamed page to ${name}`)}
          counts={id => ({ boards: doc.boards.filter(board => designPageId(doc, board) === id).length, marks: (doc.marks ?? []).filter(mark => designPageId(doc, mark) === id).length })} />
  );

  const toolbar = (
      <header className="design-toolbar">
        {(chrome === "pane" || chrome === "section") && (
          <button
            className="design-icon-button design-back-button"
            title="All designs"
            aria-label="All designs"
            onClick={() =>
              chrome === "section"
                ? useDesignStore.getState().setSection(null)
                : useAppStore.getState().setActiveRightUtilityTab("design")
            }
          >
            <ArrowLeft size={15} />
          </button>
        )}
        {doc && renaming ? (
          <input
            className="design-title is-editing"
            aria-label="Design title"
            defaultValue={doc.title}
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            onBlur={(e) => {
              setRenaming(false);
              const title = e.target.value.trim();
              if (title && title !== doc.title)
                void update([{ type: "title", title, expectedRevision: doc.revision }]);
            }}
            onKeyDown={(e) => {
              if (isImeComposing(e)) return;
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") {
                e.currentTarget.value = doc.title;
                e.currentTarget.blur();
              }
            }}
          />
        ) : doc ? (
          <button
            ref={exportTrigger}
            className="design-title design-title-button"
            aria-label={`${doc.title}, design actions`}
            title={editable ? "Double-click to rename" : undefined}
            disabled={busy}
            aria-haspopup="menu"
            aria-expanded={!!exportMenu}
            onClick={(e) => {
              clearTimeout(titleClick.current);
              // Keyboard opens at once; a mouse click waits to see if it becomes a double click.
              if (e.detail === 0) setExportMenu(exportMenu ? undefined : true);
              else if (e.detail === 1) titleClick.current = setTimeout(() => setExportMenu((open) => (open ? undefined : true)), 220);
            }}
            onDoubleClick={() => editable && startRename()}
            // Rename lives on the title itself: double click, or F2 from the keyboard.
            onKeyDown={(e) => {
              if (e.key === "F2" && editable) {
                e.preventDefault();
                startRename();
              }
            }}
          >
            <span className="design-title-text">{doc.title}</span>
            <ChevronDown size={14} />
          </button>
        ) : (
          <strong>Loading design…</strong>
        )}
        {/* Only what needs attention: saving, read-only, or an old version on view. */}
        {status !== "saved" && <span className="design-meta">{status}</span>}
        <span className="design-spacer" />
        {flowLinks.length > 0 && !previewing && (
          <button
            type="button"
            className="design-flow-toggle"
            aria-pressed={showFlows}
            title={
              brokenFlowCount > 0
                ? `${flowLinks.length} prototype link${flowLinks.length === 1 ? "" : "s"} (${brokenFlowCount} broken)`
                : `Show ${flowLinks.length} prototype link${flowLinks.length === 1 ? "" : "s"}`
            }
            onClick={() => setShowFlows((v) => !v)}
          >
            <span>Flows · {flowLinks.length}</span>
            {brokenFlowCount > 0 && <span className="design-flow-dot" aria-label={`${brokenFlowCount} broken`} />}
          </button>
        )}
        <DesignCommentControls active={commentMode} visible={!commentsHidden || inspectorOpen && tab === "comments"}
          count={openCommentCount}
          disabled={!doc || !!historical || previewing}
          onToggleMode={() => { if (commentMode) hideComments(); else { setCommentsHidden(false); canvas.current?.setMode("comment"); canvas.current?.focus(); } }}
          onShow={showComments} onHide={hideComments} />
      </header>
  );

  return (
    <>
    <section
      ref={root}
      className="design-panel"
      aria-label="Design canvas"
      data-design-document={documentId}
    >
      {toolbarHost
        ? createPortal(<div className="design-panel design-panel--titlebar">{toolbar}</div>, toolbarHost)
        : toolbar}
      {failure && (
        <div className="design-error" role="alert">
          {failure}
          <button
            onClick={() => {
              setFailure("");
              void reload();
            }}
          >
            Refresh
          </button>
        </div>
      )}
      {historical && (
        <div className="design-historical">
          <strong>Version {historical}</strong>
          <span className="design-spacer" />
          <button
            disabled={busy || !!session?.readOnly}
            onClick={() => void restore(historical)}
          >
            Restore document
          </button>
          <button onClick={() => setHistorical(undefined)}>Back to latest</button>
        </div>
      )}
      <div className="design-editor-body">
        <DesignCanvas
          key={documentId + ":" + activePageId}
          apiRef={canvas}
          system={system}
          toolbarLeading={pagePicker}
          commentControlInHeader
          history={{
            canUndo: !!doc && editable && !busy && !!undoStacks.get(doc.id)?.undo.length,
            canRedo: !!doc && editable && !busy && !!undoStacks.get(doc.id)?.redo.length,
            step: (direction) => stepRef.current(direction),
          }}
          inspector={
            !previewing && !historyOpen && doc
              ? { open: inspectorOpen, toggle: () => setInspectorOpen(!inspectorOpen) }
              : undefined
          }
          boards={canvasBoards}
          onAwarenessChange={reportAwareness}
          marks={(doc?.marks ?? []).filter(mark => doc && designPageId(doc, mark) === activePageId)}
          selectedMarkIds={selectedMarkIds}
          onMarkSelectionChange={ids => { setSelectedMarkIds(ids); if (ids.length) { setSelectedIds([]); setSelection(undefined); } }}
          onMarksChange={changeMarks}
          onMarksDelete={ids => { if (doc) void update([{ type: "canvas", expectedRevision: doc.revision, marks: (doc.marks ?? []).filter(mark => !ids.includes(mark.id)) }], "Deleted canvas annotations"); setSelectedMarkIds([]); }}
          onBoardDownload={(boardId, button) =>
            setBoardDownload(boardDownload?.boardId === boardId ? undefined : { boardId, trigger: { current: button } })
          }
          onCreateMark={mark => { if (doc) { void update([{ type: "canvas", expectedRevision: doc.revision, marks: [...(doc.marks ?? []), { ...mark, pageId: activePageId }] }], `Added ${mark.type}`); setSelectedMarkIds([mark.id]); setSelectedIds([]); setSelection(undefined); } }}
          storageKey={"aegis.design.view:" + sessionId + ":" + documentId + ":" + activePageId}
          selectedIds={selectedIds}
          layerTarget={layerTarget}
          selection={selection}
          multiSelection={multi}
          onLayerToggle={(board, anchor) => anchor.nodeId && toggleLayer(board, anchor.nodeId)}
          onLayersSelect={(board, nodeIds, additive) =>
            selectLayers(board, additive && multi?.boardId === board.id ? [...multi.nodeIds, ...nodeIds]
              : additive && selection?.boardId === board.id && selection.anchor.nodeId ? [selection.anchor.nodeId, ...nodeIds]
              : nodeIds)
          }
          editable={editable && !busy}
          pins={historical || commentsHidden ? [] : pins}
          onToggleComments={() => commentsHidden ? showComments() : hideComments()}
          onCommentDone={hideComments}
          activePinId={activeCommentId}
          focusTarget={focusTarget}
          onPinOpen={(id) => {
            const c = doc?.comments.find((x) => x.id === id);
            if (c) openThread(c);
          }}
          onCommentRequest={startComment}
          onEditRequest={() => startTextEdit()}
          onNavigate={navigateLayers}
          onAutoLayout={() => void applyAutoLayout("infer")}
          elementEditable={!!layerEditable(selection) && !isGroupStyle(layerEditable(selection)!.node.styles.cssText) && !textEdit && !composer}
          selectionIsText={(() => {
            const n = layerEditable(selection)?.node;
            // Text that draws its own box (a badge, a button) is sized like any box.
            return !!n?.textEditable && !!n.text && !paintsOwnBox(selection?.anchor.computedStyles, n.tag);
          })()}
          onLiveRect={setLiveRect}
          onElementMove={moveLayer}
          onModeChange={(m) => {
            setCommentMode(m === "comment");
            if (m === "comment") {
              setTab("comments");
              setCommentsHidden(false);
              setBoardMenu(false);
            }
          }}
          onAreaComment={(board, rect, layers) => {
            if (!editable) return;
            setSelectedIds([board.id]);
            setSelection(undefined);
            setActiveCommentId(undefined);
            setComposer({
              boardId: board.id,
              revision: board.contentRevision,
              anchor: {
                area: true,
                rect: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
                nodeIds: layers.map((l) => l.id),
              },
            });
          }}
          onElementResize={resizeLayer}
          onElementStyle={styleLayer}
          nudgeable={multi ? editable : !!layerEditable(selection)}
          onNudgeCommit={commitNudge}
          maskedNode={
            textInsert
              ? { boardId: textInsert.boardId, nodeId: "aegis-insert-preview" }
              : textEdit?.anchor.nodeId
                ? { boardId: textEdit.boardId, nodeId: textEdit.anchor.nodeId }
                : undefined
          }
          onDropImages={(files, at) => void placeImages(files, at)}
          onInsertText={(board, target, tag, preview) => {
            setSelection(undefined);
            setLayerTarget(undefined);
            setTextEdit(undefined);
            setTextInsert({ boardId: board.id, revision: board.contentRevision, target, tag, ...preview });
          }}
          onInsertFrame={(board, frame) =>
            "target" in frame
              ? void insertLayer(
                  board.id,
                  board.contentRevision,
                  frame.target.containerId,
                  frame.target.index,
                  { tag: "div", name: "Frame", style: frameStyle(frame.width, frame.height) },
                  `Added a frame to ${board.name}`,
                )
              : void insertLayer(
                  board.id,
                  board.contentRevision,
                  null,
                  Number.MAX_SAFE_INTEGER,
                  { tag: "div", name: "Frame", style: frameStyle(frame.rect.width, frame.rect.height, frame.rect) },
                  `Added a frame to ${board.name}`,
                )
          }
          onCreateBoard={(rect) => void createBoard(rect)}
          onToggleLayers={toggleLayers}
          onSelectionChange={(ids) => {
            setSelectedMarkIds([]);
            setTextEdit(undefined);
            setSelectedIds(ids);
            setSelection(undefined);
            setLayerTarget(undefined);
            setComposer(undefined);
            setBoardMenu(false);
            if (!ids.length) setActiveCommentId(undefined);
          }}
          onElementSelect={(board, anchor, intent) => {
            const next = { boardId: board.id, revision: board.contentRevision, anchor };
            if (intent === "refresh") {
              // An edit (e.g. ungroup) may already have queued a different selection
              // before the frame replies. Only refresh the layer still selected.
              const refresh = (current: Selection | undefined) => {
                if (
                  !anchor.nodeId ||
                  current?.boardId !== board.id ||
                  current.anchor.nodeId !== anchor.nodeId ||
                  current.revision > next.revision
                ) return current;
                return current.anchor.offset
                  ? { ...next, anchor: { ...anchor, offset: current.anchor.offset } }
                  : next;
              };
              setSelectionState(refresh);
              setComposer(refresh);
              return;
            }
            const comment = intent === "comment";
            if (intent === "edit") startTextEdit({ ...next, caret: canvas.current?.lastDoubleClick() });
            else if (textEdit && textEdit.anchor.nodeId !== anchor.nodeId) setTextEdit(undefined);
            setSelectedIds([board.id]);
            setSelection(next);
            const sameLayer =
              selection?.boardId === board.id && !!anchor.nodeId && selection.anchor.nodeId === anchor.nodeId;
            const keepThread =
              sameLayer ||
              doc?.comments.find((c) => c.id === activeCommentId)?.anchor.nodeId === anchor.nodeId;
            if (!keepThread) {
              setActiveCommentId(undefined);
              // Commenting keeps the Comments tab; selecting goes back to Design.
              if (tab === "comments" && intent !== "comment") setTab("design");
            }
            setBoardMenu(false);
            if (
              anchor.nodeId &&
              (layerTarget?.nodeId !== anchor.nodeId ||
                layerTarget.boardId !== board.id)
            )
              setLayerTarget({
                boardId: board.id,
                nodeId: anchor.nodeId,
                request: Date.now(),
              });
            // Picking the same layer keeps its composer.
            setComposer((open) => {
              const same = open?.boardId === board.id && open.anchor.nodeId === anchor.nodeId;
              // Keep the original point unless a new one was picked.
              const kept = same && !anchor.offset ? { ...next, anchor: { ...next.anchor, offset: open!.anchor.offset } } : next;
              return (comment && editable) || same ? kept : undefined;
            });
          }}
          onElementCommand={(command, dx = 0, dy = 0) => {
            if (command === "select-siblings") return selectSiblings();
            if (command === "group") return void groupLayers();
            if (command === "ungroup") return void ungroupLayers();
            if (multi) {
              // Several layers: one write and one undo step for all of them.
              if (command === "remove") void removeLayers();
              else if (command === "duplicate") void duplicateLayers();
              else void nudgeLayers(dx, dy);
              return;
            }
            if (!selection?.anchor.nodeId || !activeBoard || !editable) return;
            void run(async () => {
              if (selection.revision !== activeBoard.contentRevision)
                throw new Error(
                  "Layer changed. Select it again before editing.",
                );
              const nodeId = selection.anchor.nodeId!;
              let html: string;
              if (command === "nudge") {
                const node = findDesignLayer(
                  readDesignLayers(activeBoard.html),
                  nodeId,
                );
                if (!node) throw new Error("Layer no longer exists.");
                const style = document.createElement("div").style;
                style.cssText = node.styles.cssText;
                const computed = selection.anchor.computedStyles ?? {};
                const position = computed.position || "static";
                if (position === "static")
                  style.setProperty("position", "relative", "important");
                style.setProperty(
                  "left",
                  (position === "static" ? 0 : parseFloat(computed.left) || 0) +
                    dx +
                    "px",
                  "important",
                );
                style.setProperty(
                  "top",
                  (position === "static" ? 0 : parseFloat(computed.top) || 0) +
                    dy +
                    "px",
                  "important",
                );
                html = replaceDesignLayerStyle(
                  activeBoard.html,
                  nodeId,
                  style.cssText,
                );
              } else
                html = editDesignLayer(activeBoard.html, nodeId, {
                  type: command,
                });
              await writeDesign([
                {
                  type: "content",
                  boardId: activeBoard.id,
                  expectedRevision: activeBoard.contentRevision,
                  html,
                },
              ]);
              if (command === "remove") {
                setSelection(undefined);
                setLayerTarget(undefined);
              }
              await reload();
            });
          }}
          onChange={update}
          onPreviewChange={setPreviewing}
          overlay={(ctx) => {
            const nodes: React.ReactNode[] = [];
            // Selection controls follow the selected layer type and edit capability.
            if (showFlows && !previewing && flowLinks.length > 0) {
              nodes.push(
                <PrototypeFlowOverlay
                  key="prototype-flows"
                  links={flowLinks}
                  size={ctx.size}
                  toScreen={ctx.toScreen}
                  onFocusBoard={(boardId) => {
                    const target = doc?.boards.find((b) => b.id === boardId);
                    if (target && doc) {
                      const targetPage = designPageId(doc, target);
                      if (targetPage !== activePageId) selectPage(targetPage);
                    }
                    setSelectedIds([boardId]);
                    setSelection(undefined);
                    setLayerTarget(undefined);
                    setFocusTarget({ boardId, nonce: Date.now() });
                    canvas.current?.focus();
                  }}
                />,
              );
            }
            if (textInsert) {
              const r = ctx.toScreen(textInsert.boardId, textInsert.rect);
              const finish = () => {
                setTextInsert(undefined);
                canvas.current?.resetPreview(textInsert.boardId);
                canvas.current?.focus();
              };
              if (r)
                nodes.push(
                  <InlineTextEditor
                    key="text:insert"
                    rect={r}
                    zoom={ctx.view.zoom}
                    styles={textInsert.styles}
                    text=""
                    placeholder="Text"
                    grow={textInsert.target.direction === "row"}
                    onCancel={finish}
                    onCommit={(value) => {
                      const t = textInsert;
                      finish();
                      const board = doc?.boards.find((b) => b.id === t.boardId);
                      void insertLayer(
                        t.boardId,
                        t.revision,
                        t.target.containerId,
                        t.target.index,
                        { tag: t.tag, text: value },
                        `Added text to ${board?.name ?? "the board"}`,
                      );
                    }}
                  />,
                );
            }
            if (textEdit) {
              const target = editableText(textEdit);
              // A layer's own words beside other layers: the editor sits on the words, not on the whole layer.
              const r = ctx.toScreen(textEdit.boardId, target?.own ? textEdit.anchor.textRect : textEdit.anchor.rect);
              if (target && r)
                nodes.push(
                  <InlineTextEditor
                    key={"text:" + textEdit.anchor.nodeId}
                    rect={r}
                    zoom={ctx.view.zoom}
                    styles={target.own ? ownTextStyles(textEdit.anchor.computedStyles ?? {}) : textEdit.anchor.computedStyles ?? {}}
                    grow={target.own}
                    // A design component's {{ value }} shows what it renders, not its template.
                    text={target.own ? target.node.ownText ?? "" : target.node.text.includes("{{") ? designTextValue(target.board.html, target.node.id, textEdit.anchor.instance) ?? textEdit.anchor.text ?? "" : target.node.text}
                    caret={textEdit.caret}
                    onCancel={() => {
                      setTextEdit(undefined);
                      canvas.current?.focus();
                    }}
                    onCommit={(value) => {
                      const instance = textEdit.anchor.instance;
                      setTextEdit(undefined);
                      canvas.current?.focus();
                      let html: string;
                      try {
                        // Written where the text comes from: the markup, or the prop it renders.
                        html = target.own
                          ? editDesignLayer(target.board.html, target.node.id, { type: "own-text", value })
                          : editDesignText(target.board.html, target.node.id, value, instance, (h) =>
                              editDesignLayer(h, target.node.id, { type: "text", value }),
                            );
                      } catch (e) {
                        setFailure(errorText(e));
                        return;
                      }
                      void changeLayer(
                        target.board,
                        html,
                        `Edited text of ${target.node.name.split(" · ")[0]} on ${target.board.name}`,
                      ).catch((e) => setFailure(errorText(e)));
                    }}
                  />,
                );
            }
            if (selection && !composer && !activeComment && !textEdit && !previewing && !ctx.gesturing && (ctx.mode === "select" || ctx.mode === "pan")) {
              // A run of arrow keys (and its one save) keeps the tools as they are: they follow the
              // layer, and neither grey out nor lose what they show while the selection catches up.
              const held = ctx.holding?.boardId === selection.boardId && ctx.holding.nodeId === selection.anchor.nodeId;
              const heldBoard = held ? doc?.boards.find((board) => board.id === selection.boardId) : undefined;
              const r = ctx.toScreen(selection.boardId, (held && liveRect) || selection.anchor.rect);
              if (r)
                nodes.push(
                  <DesignFloatingToolbar key="selection-bar" rect={r} viewport={ctx.size} inert={held && busy}>
                    {doc?.boards.find(board => board.id === selection.boardId) && <SelectionTools
                      key={selection.boardId + ":" + (selection.anchor.nodeId ?? "area")}
                      board={doc.boards.find(board => board.id === selection.boardId)!}
                      anchor={selection.anchor}
                      revision={heldBoard ? heldBoard.contentRevision : selection.revision}
                      editable={heldBoard ? editable : editable && !busy}
                      onChange={(board, html) => changeLayer(board, html, "Changed selected layer style")}
                      onEditText={() => startTextEdit()}
                      onComment={() => startComment()}
                      onUngroup={() => void ungroupLayers()}
                      onProperties={() => { setInspectorOpen(true); setHistoryOpen(false); setTab("design"); }}
                    />}
                  </DesignFloatingToolbar>,
                );
              // The selection's size under it, like a design tool's dimension badge.
              const box = liveRect ?? selection.anchor.rect;
              if (r && box)
                nodes.push(
                  <span
                    key="selection-size"
                    className="design-size-badge"
                    data-canvas-ui
                    style={{ left: r.x + r.width / 2, top: r.y + r.height + 6 }}
                  >
                    {Math.round(box.width)} × {Math.round(box.height)}
                  </span>,
                );
            }
            if (multi && ctx.multiRect && !composer && !activeComment && !previewing && !ctx.gesturing && (ctx.mode === "select" || ctx.mode === "pan")) {
              const r = ctx.toScreen(multi.boardId, ctx.multiRect);
              if (r)
                nodes.push(
                  <DesignFloatingToolbar key="multi-bar" rect={r} viewport={ctx.size}>
                    <ArrangeBar
                      count={multi.nodeIds.length}
                      editable={editable && !busy}
                      onArrange={(action) => void arrangeLayers(action)}
                      onGroup={() => void groupLayers()}
                    />
                  </DesignFloatingToolbar>,
                  <span
                    key="multi-size"
                    className="design-size-badge"
                    data-canvas-ui
                    style={{ left: r.x + r.width / 2, top: r.y + r.height + 6 }}
                  >
                    {Math.round(ctx.multiRect.width)} × {Math.round(ctx.multiRect.height)}
                  </span>,
                );
            }
            // Board toolbar under a selected board.
            if (activeBoard && !selection && !multi && !composer && !previewing && (ctx.mode === "select" || ctx.mode === "pan")) {
              const r = ctx.toScreen(activeBoard.id);
              if (r)
                nodes.push(
                  <DesignFloatingToolbar key="board-bar" rect={r} viewport={ctx.size}>
                    <button
                      aria-label="Layers"
                      title="Layers (⌥L)"
                      aria-pressed={layersOpen}
                      onClick={toggleLayers}
                    >
                      <Layers size={14} />
                    </button>
                    <span className="design-float-name">{activeBoard.name}</span>
                    <button disabled={!editable} onClick={() => startComment()}>
                      Comment <kbd>C</kbd>
                    </button>
                    <button
                      aria-label={"Preview " + activeBoard.name}
                      title="Preview (Enter)"
                      onClick={() => canvas.current?.preview(activeBoard.id)}
                    >
                      ↗
                    </button>
                    <button
                      ref={boardMenuTrigger}
                      aria-label="More board actions"
                      aria-haspopup="menu"
                      aria-expanded={boardMenu}
                      onClick={() => setBoardMenu((v) => !v)}
                    >
                      <MoreHorizontal size={14} />
                    </button>
                    {boardMenu && (
                      <DesignActionMenu trigger={boardMenuTrigger} onClose={() => setBoardMenu(false)}>
                        <button
                          role="menuitem"
                          disabled={!editable || busy}
                          onClick={() => {
                            setBoardMenu(false);
                            void update([
                              {
                                type: "duplicate",
                                boardId: activeBoard.id,
                                expectedRevision: activeBoard.contentRevision,
                              },
                            ]);
                          }}
                        >
                          Duplicate board
                        </button>
                        <button
                          role="menuitem"
                          disabled={busy}
                          onClick={() => {
                            setBoardMenu(false);
                            void exportBoard(activeBoard.id);
                          }}
                        >
                          Export PNG
                        </button>
                        <button
                          role="menuitem"
                          disabled={!editable || busy}
                          onClick={() => {
                            setBoardMenu(false);
                            void update([
                              {
                                type: "remove",
                                boardId: activeBoard.id,
                                expectedRevision: activeBoard.contentRevision,
                              },
                            ]);
                          }}
                        >
                          Delete board
                        </button>
                      </DesignActionMenu>
                    )}
                  </DesignFloatingToolbar>,
                );
            }
            if (composer) {
              const board = doc?.boards.find((b) => b.id === composer.boardId);
              const r = ctx.toScreen(
                composer.boardId,
                composer.anchor.rect ?? (board ? { x: 0, y: 0, width: board.width, height: 0 } : undefined),
              );
              if (r)
                nodes.push(
                  ...(composer.anchor.area
                    ? [
                        <div
                          key="composer-area"
                          className="design-area-screen"
                          style={{ left: r.x, top: r.y, width: r.width, height: r.height }}
                        />,
                      ]
                    : []),
                  <div
                    key="composer"
                    className="design-popover"
                    style={placeBeside(r, ctx.size, 320)}
                  >
                    <CommentComposer
                      canMention={canMention}
                      busy={busy}
                      onSubmit={(input) => submitComment(composer, input)}
                      onCancel={() => {
                        setComposer(undefined);
                        canvas.current?.focus();
                      }}
                    />
                  </div>,
                );
            }
            if (activeComment && !composer && !previewing && !commentsHidden) {
              const rect = ctx.pinRect(activeComment.id);
              const r = rect && ctx.toScreen(activeComment.boardId, rect);
              const board = doc?.boards.find((b) => b.id === activeComment.boardId);
              if (r) {
                nodes.push(
                  <div
                    key="thread-target"
                    className={"design-thread-target" + (activeComment.anchor.area ? " is-area" : "")}
                    style={{ left: r.x, top: r.y, width: r.width, height: r.height }}
                  />,
                  <div
                    key="thread"
                    className="design-popover"
                    style={placeBeside(r, ctx.size, 340)}
                  >
                    <CommentThread
                      key={activeComment.id}
                      comment={activeComment}
                      user={user}
                      boardName={board?.name ?? "board"}
                      anchorLost={
                        !!board &&
                        !!activeComment.anchor.nodeId &&
                        !board.html.includes(`data-aegis-node-id="${activeComment.anchor.nodeId}"`)
                      }
                      canMention={canMention}
                      editable={editable}
                      busy={busy}
                      onReply={(input) => replyTo(activeComment, input)}
                      onResolve={() => void resolve(activeComment.id, activeComment.status !== "resolved")}
                      onClose={() => {
                        setActiveCommentId(undefined);
                        canvas.current?.focus();
                      }}
                      onCompare={(from, to) =>
                        setCompare({ boardId: activeComment.boardId, from, to, commentId: activeComment.id })
                      }
                    />
                  </div>,
                );
              }
            }
            return nodes;
          }}
        >
          {!canvasBoards.length && !(doc?.marks ?? []).some(mark => doc && designPageId(doc, mark) === activePageId) && (
            <div className="design-canvas-empty">
              <span>▧</span>
              <p>Your boards will appear here.</p>
              <button
                data-canvas-ui
                disabled={!doc || !!session?.readOnly}
                onClick={() =>
                  inject(
                    "Design the first page in canvas " +
                      documentId +
                      ". Use design_read and design_update, then design_preview.",
                  )
                }
              >
                Describe a design in chat ↗
              </button>
            </div>
          )}

        </DesignCanvas>
        {!previewing && historyOpen && doc && (
          <HistoryPanel
            versions={versions}
            head={head}
            selected={historical}
            user={user}
            currentSessionId={sessionId ?? undefined}
            editable={!!session && !session.readOnly}
            busy={busy}
            boardName={(id) => doc.boards.find((b) => b.id === id)?.name}
            onSelect={(revision) => {
              setHistorical(revision);
              setSelection(undefined);
              setComposer(undefined);
              setActiveCommentId(undefined);
            }}
            onRestore={(revision, boardId) => void restore(revision, boardId)}
            onCompare={(from, to, boardId) => {
              const info = versions.find((v) => v.revision === to);
              setCompare({ boardId: boardId ?? info?.boardIds[0] ?? "", from, to, commentId: info?.commentId ?? undefined });
            }}
            onClose={() => {
              setHistoryOpen(false);
              setHistorical(undefined);
            }}
          />
        )}
        {!previewing && !historyOpen && doc && inspectorOpen && (
          <aside className="design-inspector" aria-label="Inspector" style={{ width: inspectorWidth }}>
            <InspectorResizer
              width={inspectorWidth}
              onPreview={setInspectorWidth}
              onCommit={saveInspectorWidth}
            />
            <div className="design-tabs" role="tablist" aria-label="Inspector views">
              {(["design", "tweaks", "code", "comments"] as const).map((t) => (
                <button
                  key={t}
                  role="tab"
                  aria-selected={tab === t}
                  onClick={() => { setTab(t); if (t === "comments") setCommentsHidden(false); }}
                >
                  {t === "design" ? "Properties" : t === "tweaks" ? "Tweaks" : t === "code" ? "Code" : "Comments"}
                  {t === "comments" && openCommentCount > 0 && (
                    <span className="design-count">{openCommentCount}</span>
                  )}
                </button>
              ))}
              {tab === "comments" && (
                <button
                  className="design-comments-toggle"
                  aria-label={commentsHidden ? "Show comments" : "Hide comments"}
                  title={(commentsHidden ? "Show comments" : "Hide comments") + " (⇧C)"}
                  aria-pressed={commentsHidden}
                  onClick={() => commentsHidden ? showComments() : hideComments()}
                >
                  {commentsHidden ? <EyeOff size={16} stroke={1.5} /> : <Eye size={16} stroke={1.5} />}
                </button>
              )}
              <button className="design-inspector-close" aria-label={tab === "comments" ? "Close comments" : "Close properties"} title={tab === "comments" ? "Close comments" : "Close properties"} onClick={() => tab === "comments" ? hideComments() : setInspectorOpen(false)}><X size={14} /></button>
            </div>
            {tab !== "comments" && <DesignLayersSection>
            <LayersPopover embedded
              boards={doc.boards.filter(board => designPageId(doc, board) === activePageId)}
              selectedBoardId={selected}
              selection={selection}
              selectedLayerIds={multi?.nodeIds}
              onToggle={(board, node) => toggleLayer(board, node.id)}
              onReparent={reparentLayers}
              editable={editable && !busy}
              onBoardSelect={(id) => {
                setSelectedIds([id]);
                setSelection(undefined);
                setLayerTarget(undefined);
              }}
              onSelect={(board, node) =>
                selectLayer(board.id, node, board.contentRevision)
              }
              onChange={(board, html) => changeLayer(board, html)}
              onClose={() => {
                setInspectorOpen(false);
                canvas.current?.focus();
              }}
              onOpenHistory={() => {
                setHistoryOpen(true);
              }}
            />
            </DesignLayersSection>}
            {tab === "design" &&
              (multi && activeBoard ? (
                <ArrangePanel
                  count={multi.nodeIds.length}
                  boardName={activeBoard.name}
                  editable={editable && !busy}
                  onArrange={(action) => void arrangeLayers(action)}
                  onGroup={() => void groupLayers()}
                  onDuplicate={() => void duplicateLayers()}
                  onRemove={() => void removeLayers()}
                  onSelectBoard={() => {
                    setSelection(undefined);
                    setLayerTarget(undefined);
                  }}
                />
              ) : selection && activeBoard && selection.anchor.nodeId ? (
                <ElementDesignTab
                  loadStyles={loadLayerStyles}
                  onArrange={(action) => void arrangeLayers(action)}
                  onGroup={() => void groupLayers()}
                  onUngroup={() => void ungroupLayers()}
                  onAutoLayout={(kind, wrap) => void applyAutoLayout(kind, wrap)}
                  live={liveRect}
                  board={activeBoard}
                  selection={selection}
                  editable={editable && !busy}
                  onChange={(board, html) => changeLayer(board, html)}
                  onSelectLayer={(node) =>
                    selectLayer(activeBoard.id, node, activeBoard.contentRevision)
                  }
                  onSelectBoard={() => {
                    setSelection(undefined);
                    setLayerTarget(undefined);
                  }}
                />
              ) : activeBoard ? (
                <BoardDesignTab
                  board={activeBoard}
                  revision={head}
                  editable={editable}
                  busy={busy}
                  onUpdate={(ops) => update(ops)}
                  onFitHeight={async () => {
                    const height = await canvas.current?.contentHeight(activeBoard.id);
                    if (!height) return;
                    const h = Math.max(100, Math.min(4096, height));
                    if (h !== activeBoard.height)
                      void update([
                        {
                          type: "placement",
                          boardId: activeBoard.id,
                          expectedRevision: activeBoard.placementRevision,
                          height: h,
                        },
                      ]);
                  }}
                  onExport={() => void exportBoard(activeBoard.id)}
                  onShowSlide={(index) => canvas.current?.showSlide(activeBoard.id, index)}
                  tokenDrift={tokenDrift}
                  onSyncTokens={() => void syncTokensFromBoard(activeBoard)}
                />
              ) : (
                <div className="design-inspector-empty"><strong>Nothing selected</strong><span>Click any element in the design to edit it here.</span></div>
              ))}
            {tab === "tweaks" && <DesignTweaksTab board={activeBoard} editable={editable && !busy}
              onChange={(board, html) => changeLayer(board, html, `Saved tweaks for ${board.name}`)}
              onPreview={html => setTweakPreview(html && activeBoard ? { boardId: activeBoard.id, revision: activeBoard.contentRevision, html } : undefined)} />}
            {tab === "code" && (
              <CodeTab hideTree
                editable={editable && !busy}
                onChange={(board, html) => changeLayer(board, html)}
                board={activeBoard}
                selection={selection}
                loadStyles={async (boardId, nodeId) =>
                  (await canvas.current?.styles(boardId, nodeId)) ?? null
                }
                onBoardSelect={(board) => {
                  setSelectedIds([board.id]);
                  setSelection(undefined);
                  setLayerTarget(undefined);
                }}
                onSelect={(board, node) => selectLayer(board.id, node, board.contentRevision)}
              />
            )}
            {tab === "comments" && (
              <CommentsList
                doc={doc}
                user={user}
                activeId={activeCommentId}
                queuedIds={queuedIds}
                editable={editable && !busy}
                onOpen={(c) => openThread(c)}
                onResolve={(c) => void resolve(c.id, c.status !== "resolved")}
              />
            )}
          </aside>
        )}
        {compare && doc && sessionId && (
          <DesignCompare
            key={`${compare.boardId}:${compare.from}:${compare.to}`}
            sessionId={sessionId}
            documentId={doc.id}
            boardId={compare.boardId}
            from={compare.from}
            to={compare.to}
            info={versions.find((v) => v.revision === compare.to)}
            comment={compareComment}
            user={user}
            editable={!!session && !session.readOnly}
            onClose={() => setCompare(undefined)}
            onResolve={(id) => {
              void resolve(id);
              setCompare(undefined);
            }}
            onReply={(id) => {
              setCompare(undefined);
              const c = doc.comments.find((x) => x.id === id);
              if (c) openThread(c);
            }}
            onRestore={(revision, boardId) => void restore(revision, boardId)}
          />
        )}
      </div>
    </section>
    {exportMenu &&
      doc &&
      <DesignActionMenu trigger={exportTrigger} onClose={() => setExportMenu(undefined)} label="Design actions" align="start" className="design-export-actions">
            <button className="design-menu-icon-action" role="menuitem" disabled={!editable || busy} onClick={() => { setExportMenu(undefined); void update([{ type: "add", pageId: activePageId, name: nextBoardName(doc?.boards ?? []) }]); }}><Plus size={16} />New artboard</button>
            <button className="design-menu-icon-action" role="menuitem" onClick={() => { setExportMenu(undefined); setHistoryOpen(v => !v); setHistorical(undefined); }}><History size={16} />{historyOpen ? "Close history" : "History"}</button>
            {sessionId && <button className="design-menu-icon-action" role="menuitem" onClick={() => { setExportMenu(undefined); setStylesOpen(true); }}><Sparkles size={16} />{composerChoice?.styleName ? `Style · ${composerChoice.styleName}` : "Styles"}</button>}
            <div className="design-menu-divider" role="separator" />
            <div className="design-menu-label">Export</div>
            <button role="menuitemcheckbox" aria-checked={exportAllPages} onClick={() => setExportAllPages(!exportAllPages)}>{exportAllPages ? "✓ All pages" : "Current page"}</button>
            <button role="menuitemcheckbox" aria-checked={exportScale === 2} onClick={() => setExportScale(exportScale === 2 ? 1 : 2)}>PNG resolution · {exportScale}×</button>
            <div className="design-menu-divider" />
            <button role="menuitem" onClick={() => (setExportMenu(undefined), void exportAs("pdf"))}>
              PDF <span>{exportAllPages ? doc.boards.length : canvasBoards.length} boards · {exportAllPages ? "all pages" : "current page"}</span>
            </button>
            <button role="menuitem" onClick={() => (setExportMenu(undefined), void exportAs("html"))}>
              HTML bundle <span>{exportAllPages ? "all pages" : "current page"}, zipped</span>
            </button>
            <button role="menuitem" onClick={() => (setExportMenu(undefined), void exportAs("pptx"))}>
              PowerPoint <span>a slide per board or deck slide, with notes</span>
            </button>
            <button
              role="menuitem"
              disabled={!activeBoard}
              onClick={() => activeBoard && (setExportMenu(undefined), void exportAs("png", activeBoard.id))}
            >
              PNG <span>{activeBoard ? `${activeBoard.name} at ${exportScale}×` : "select a board"}</span>
            </button>
            <div className="design-menu-divider" role="separator" />
            <button role="menuitem" disabled={busy || !!session?.readOnly} onClick={() => { setExportMenu(undefined); void implement(); }}>Hand off to project <span>Build with {agentName}</span></button>
            <button role="menuitem" disabled={busy || !!session?.readOnly} onClick={() => { setExportMenu(undefined); void exportCode("react"); }}>Export React (.tsx) <span>Clean components + tokens.css</span></button>
            <button role="menuitem" disabled={busy || !!session?.readOnly} onClick={() => { setExportMenu(undefined); void exportCode("clean-html"); }}>Export clean HTML <span>Stripped markup + images/</span></button>
      </DesignActionMenu>}
    {boardDownload && doc && (() => {
      const board = doc.boards.find((b) => b.id === boardDownload.boardId);
      if (!board) return null;
      const close = () => setBoardDownload(undefined);
      const selected = selectedIds.filter((id) => canvasBoards.some((b) => b.id === id));
      return (
        <DesignActionMenu trigger={boardDownload.trigger} onClose={close} label={`Download ${board.name}`} align="end" className="design-export-actions design-board-download">
          <button role="menuitem" onClick={() => (close(), void exportAs("png", board.id, { scale: 1 }))}>
            PNG 1× <span>{board.width} × {board.height} px</span>
          </button>
          <button role="menuitem" onClick={() => (close(), void exportAs("png", board.id, { scale: 2 }))}>
            PNG 2× <span>{board.width * 2} × {board.height * 2} px</span>
          </button>
          <button role="menuitem" onClick={() => (close(), void exportAs("pdf", board.id))}>
            PDF (.pdf) <span>One page at this board's size</span>
          </button>
          <button role="menuitem" onClick={() => (close(), void exportAs("html", board.id))}>
            HTML (.zip) <span>This board as a web page</span>
          </button>
          {isDesignDeck(board.html) ? (
            <button role="menuitem" onClick={() => (close(), void exportAs("pptx", board.id))}>
              PowerPoint (.pptx) <span>{designSlides(board.html).length} slides, with notes</span>
            </button>
          ) : null}
          <div className="design-menu-divider" role="separator" />
          <button role="menuitem" disabled={!canvasBoards.length} onClick={() => (close(), void exportAs("pdf", undefined, { boardIds: canvasBoards.map((b) => b.id) }))}>
            All boards (.pdf) <span>{canvasBoards.length} on this page, in canvas order</span>
          </button>
          <button role="menuitem" disabled={selected.length < 2} onClick={() => (close(), void exportAs("pdf", undefined, { boardIds: selected }))}>
            Selected boards (.pdf) <span>{selected.length < 2 ? "Select two or more" : `${selected.length} boards`}</span>
          </button>
        </DesignActionMenu>
      );
    })()}
    {stylesOpen && sessionId && (
      <DesignStylesDialog
        sessionId={sessionId}
        cwd={session?.projectCwd ?? session?.cwd}
        value={composerChoice?.styleId}
        templateValue={composerChoice?.templateId}
        onPickTemplate={(template) => {
          useDesignStore.getState().setComposerChoice(sessionId, {
            ...(composerChoice ?? { variants: 1 }),
            templateId: template?.id,
            templateName: template?.name,
          });
          setStylesOpen(false);
        }}
        onClose={() => setStylesOpen(false)}
        onPick={(style) => {
          useDesignStore.getState().setComposerChoice(sessionId, {
            ...(composerChoice ?? { variants: 1 }),
            styleId: style?.id,
            styleName: style?.name,
            inherited: false,
            noStyle: !style,
          });
          // The open design loads the picked system on every board.
          if (doc && editable && (doc.system ?? null) !== (style?.id ?? null))
            void update([{ type: "system", system: style?.id ?? null, expectedRevision: doc.revision }], style ? `Switched the design system to ${style.name}` : "Removed the design system");
          setStylesOpen(false);
        }}
      />
    )}
    {/* Outside the panel, so the canvas's own control styles stay off it. */}
      {canvasOverlay && (
        <div
          ref={overlayStage}
          className="design-canvas-overlay"
          style={{
            right: !previewing && !historyOpen && doc && inspectorOpen ? inspectorWidth : historyOpen ? HISTORY_WIDTH : 0,
          }}
        >
          {canvasOverlay(overlayStage)}
        </div>
      )}
    </>
  );
}

/** Popover beside a screen rect: right, else left, else below it. */
function placeBeside(
  r: { x: number; y: number; width: number; height: number },
  size: { width: number; height: number },
  width: number,
): React.CSSProperties {
  const top = Math.max(8, Math.min(r.y, size.height - 220));
  if (r.x + r.width + 12 + width <= size.width - 8)
    return { left: r.x + r.width + 12, top, width };
  if (r.x - width - 12 >= 8) return { left: r.x - width - 12, top, width };
  return {
    left: Math.max(8, Math.min(r.x, size.width - width - 8)),
    top: Math.max(8, Math.min(r.y + r.height + 12, size.height - 220)),
    width,
  };
}
