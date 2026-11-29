import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  Hand,
  History,
  MessageCircle,
  MousePointer,
  PanelRight,
  Play,
  RefreshCw,
  SlidersHorizontal,
  X,
} from "../icons";
import { useAppStore } from "../../store/useAppStore";
import { THEME_APPLIED_EVENT } from "../../theme/themes";
import { useDesignStore } from "../../store/useDesignStore";
import { useComposerQueueStore } from "../../store/useComposerQueueStore";
import { rendererStateStorage } from "../../utils/renderer-state-storage";
import { isImeComposing } from "../../utils/ime";
import { buildProjectCommentPrompt } from "../../../shared/design-comment";
import { canSendDesignComment, sendDesignComment } from "../../lib/design-comment-send";
import type {
  DesignAnchor,
  DesignComment,
  DesignDocument,
  DesignRevisionInfo,
} from "../../../shared/design-types";
import type {
  ProjectArtboardInfo,
  ProjectHostElement,
  ProjectHostSnapshot,
  ProjectRect,
  ProjectStudioMode,
} from "../../../shared/design-project-host";
import type { Attachment } from "../../types";
import {
  DesignActionMenu,
  DesignFloatingToolbar,
  DesignLayersSection,
  DesignToolButton,
  useDesignMenu,
} from "./DesignChrome";
import { InspectorResizer, useInspectorWidth } from "./InspectorResizer";
import { useCommentsHidden, useInspectorOpen } from "./design-prefs";
import { DesignCommentControls } from "./DesignCommentControls";
import { CommentsList } from "./CommentsList";
import { CommentComposer } from "./CommentComposer";
import { CommentThread } from "./CommentThread";
import { HistoryPanel } from "./HistoryPanel";
import { InlineTextEditor } from "./InlineTextEditor";
import {
  ProjectCodeTab,
  ProjectLayersTree,
  ProjectPropertiesTab,
  ProjectSelectionTools,
  ProjectTweaksTab,
} from "./ProjectInspectorTabs";
import {
  authorName,
  errorText,
  initialOf,
  useDesignAgentName,
  useDesignUser,
} from "./design-ui";

const HOST_SOURCE = "aegis-design-host";
const PARENT_SOURCE = "aegis-design-parent";
const HISTORY_WIDTH = 288;
const EMPTY_QUEUE: never[] = [];

type Tab = "design" | "tweaks" | "code" | "comments";
type CommentInput = { text: string; toAgent: boolean; attachments: Attachment[] };

type Props = {
  sessionId: string;
  documentId: string;
  hidden?: boolean;
  chrome?: "pane" | "section";
  toolbarHost?: HTMLElement | null;
  canvasOverlay?: (stage: RefObject<HTMLDivElement | null>) => ReactNode;
};

const isPage = (path: string) => /\.html?$/i.test(path);
const isTopLevel = (path: string) => !path.includes("/");
const uid = () => crypto.randomUUID();

function placeBeside(
  r: { x: number; y: number; width: number; height: number },
  size: { width: number; height: number },
  width: number,
): React.CSSProperties {
  const top = Math.max(8, Math.min(r.y, Math.max(8, size.height - 240)));
  if (r.x + r.width + 12 + width <= size.width - 8)
    return { left: r.x + r.width + 12, top, width };
  if (r.x - width - 12 >= 8) return { left: r.x - width - 12, top, width };
  return {
    left: Math.max(8, Math.min(r.x, Math.max(8, size.width - width - 8))),
    top: Math.max(8, Math.min(r.y + r.height + 12, Math.max(8, size.height - 240))),
    width,
  };
}

/**
 * Unified Claude-Design Studio view for live HTML/JSX design projects:
 * full-bleed canvas/prototype stage, floating mode & zoom pills, live element
 * inspection & inline editing, pinned comments, version history, and resizable
 * right-side Properties / Tweaks / Code / Comments inspector.
 */
export function DesignProjectView({
  sessionId,
  documentId,
  hidden = false,
  chrome = "pane",
  toolbarHost,
  canvasOverlay,
}: Props) {
  const overlayStage = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const agentName = useDesignAgentName();
  const user = useDesignUser();
  const session = useAppStore((s) => s.sessions[sessionId]);
  const queued = useComposerQueueStore((s) => s.queues[sessionId] ?? EMPTY_QUEUE);
  const queuedIds = useMemo(
    () =>
      new Set(
        queued
          .map((item) => item.design?.commentId)
          .filter((x): x is string => Boolean(x)),
      ),
    [queued],
  );

  const [doc, setDoc] = useState<DesignDocument | null>(null);
  const [files, setFiles] = useState<{ path: string; size: number }[] | null>(null);
  const [versions, setVersions] = useState<DesignRevisionInfo[]>([]);
  const [historical, setHistorical] = useState<number>();
  const pathKey = "aegis.design.projectPage:" + documentId;
  const [path, setPath] = useState<string>(() => rendererStateStorage.getItem(pathKey) ?? "");
  const [url, setUrl] = useState("");
  const [load, setLoad] = useState(0);
  const [errors, setErrors] = useState<string[]>([]);
  const [errorsOpen, setErrorsOpen] = useState(false);
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [mode, setMode] = useState<ProjectStudioMode>("select");
  const [snapshot, setSnapshot] = useState<ProjectHostSnapshot | null>(null);
  const [hovered, setHovered] = useState<ProjectHostElement | null>(null);
  const [selected, setSelected] = useState<ProjectHostElement | null>(null);
  const [liveSelRect, setLiveSelRect] = useState<ProjectRect | null>(null);
  const [liveSelScale, setLiveSelScale] = useState<number | null>(null);
  const [pinRects, setPinRects] = useState<Record<string, ProjectRect | null>>({});
  const [canvasZoom, setCanvasZoom] = useState(1);
  const [stageSize, setStageSize] = useState({ width: 800, height: 600 });
  const [inlineEdit, setInlineEdit] = useState<{
    element: ProjectHostElement;
    caret?: { x: number; y: number };
  } | null>(null);

  const [tab, setTab] = useState<Tab>("design");
  const [inspectorWidth, setInspectorWidth, saveInspectorWidth] = useInspectorWidth();
  const [inspectorOpen, setInspectorOpen] = useInspectorOpen();
  const [commentsHidden, setCommentsHidden] = useCommentsHidden();
  const [historyOpen, setHistoryOpen] = useState(false);

  const [composerAnchor, setComposerAnchor] = useState<{ anchor: DesignAnchor; label: string } | null>(null);
  const [activeCommentId, setActiveCommentId] = useState<string>();

  const [renaming, setRenaming] = useState(false);
  const [exportMenu, setExportMenu] = useState<true>();
  const exportTrigger = useRef<HTMLButtonElement>(null);
  const titleClick = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(titleClick.current), []);

  const [pageMenu, setPageMenu] = useState(false);
  const pageTrigger = useRef<HTMLButtonElement>(null);

  const [zoomMenu, setZoomMenu] = useState(false);
  const zoomTrigger = useRef<HTMLButtonElement>(null);
  const zoomListRef = useRef<HTMLDivElement>(null);
  useDesignMenu(zoomMenu, zoomListRef, zoomTrigger, () => setZoomMenu(false));

  const editable = !!session && !session.readOnly && !historical;
  const canMention = canSendDesignComment(sessionId);

  const pages = useMemo(
    () => (files ?? []).filter((f) => isPage(f.path) && isTopLevel(f.path)).map((f) => f.path),
    [files],
  );
  const current = path && files?.some((f) => f.path === path) ? path : pages[0] ?? "";

  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => setStageSize({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const postToFrame = useCallback((payload: Record<string, unknown>) => {
    const win = frame.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage({ source: PARENT_SOURCE, ...payload }, "*");
    } catch {}
  }, []);

  const readHostTheme = useCallback(() => {
    const cs = getComputedStyle(document.documentElement);
    return {
      text: cs.getPropertyValue("--text-primary").trim(),
      secondary: cs.getPropertyValue("--text-secondary").trim(),
      muted: cs.getPropertyValue("--text-muted").trim(),
    };
  }, []);

  useEffect(() => {
    if (hidden) return;
    const syncTheme = () => postToFrame({ type: "set-theme", theme: readHostTheme() });
    syncTheme();
    window.addEventListener(THEME_APPLIED_EVENT, syncTheme);
    const mo = new MutationObserver(syncTheme);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => {
      window.removeEventListener(THEME_APPLIED_EVENT, syncTheme);
      mo.disconnect();
    };
  }, [hidden, postToFrame, readHostTheme]);

  const refresh = useCallback(async () => {
    try {
      const [d, list, hist] = await Promise.all([
        window.electron.design.read({ sessionId, documentId, revision: historical }),
        window.electron.design.projectFiles({ sessionId, documentId }),
        window.electron.design.history({ sessionId, documentId }),
      ]);
      setDoc(d);
      setFiles(list);
      setVersions(hist);
      setFailure("");
    } catch (error) {
      setFailure(errorText(error));
    }
  }, [sessionId, documentId, historical]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!current) {
      setUrl("");
      return;
    }
    let live = true;
    window.electron.design
      .projectPage({ sessionId, documentId, path: current })
      .then((r) => live && setUrl(r.url))
      .catch((error) => live && setFailure(errorText(error)));
    return () => {
      live = false;
    };
  }, [sessionId, documentId, current]);

  const reload = useCallback(() => {
    setErrors([]);
    setLoad((n) => n + 1);
  }, []);

  // Disk changes: refresh metadata & reload iframe (unless user is mid-inline-edit).
  const suppressReloadUntil = useRef(0);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = window.electron.design.onChanged((raw) => {
      const event = raw as { documentId?: string; scope?: string; deleted?: boolean };
      if (event.documentId !== documentId || event.deleted) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void refresh();
        if (event.scope === "files" && Date.now() > suppressReloadUntil.current) {
          reload();
        }
      }, 200);
    });
    return () => {
      if (timer) clearTimeout(timer);
      off();
    };
  }, [documentId, refresh, reload]);

  useEffect(
    () =>
      window.electron.design.onShow((event) => {
        if (event.documentId !== documentId) return;
        setPath(event.path);
        rendererStateStorage.setItem(pathKey, event.path);
        setSelected(null);
        setHovered(null);
        void refresh();
        reload();
      }),
    [documentId, pathKey, refresh, reload],
  );

  // Focus awareness for the next turn
  useEffect(() => {
    if (hidden) return;
    void window.electron.design.focus({
      sessionId,
      documentId: historical ? undefined : documentId,
      path: current || undefined,
    });
  }, [sessionId, documentId, current, hidden, historical]);

  useEffect(
    () => () => void window.electron.design.focus({ sessionId, documentId, open: false }),
    [sessionId, documentId],
  );

  // Sync selected element into chat composer chip (<mentioned-element>)
  useEffect(() => {
    const store = useDesignStore.getState();
    if (hidden || historical || !doc || !selected || !current) {
      if (store.selections[sessionId]?.documentId === documentId) {
        store.setSelection(sessionId, undefined);
      }
      return;
    }
    const chipLabel = selected.screenLabel
      ? `${selected.label} · ${selected.screenLabel}`
      : selected.label;
    store.setSelection(sessionId, {
      documentId: doc.id,
      boardIds: [],
      label: chipLabel,
      contentRevision: doc.revision,
      pagePath: current,
      selector: selected.selector,
      components: selected.components,
      screenLabel: selected.screenLabel,
      tag: selected.tag,
      text: selected.text || undefined,
    });
  }, [sessionId, documentId, hidden, historical, doc, selected, current]);

  useEffect(
    () => () => {
      const store = useDesignStore.getState();
      if (store.selections[sessionId]?.documentId === documentId) {
        store.setSelection(sessionId, undefined);
      }
    },
    [sessionId, documentId],
  );

  const clearRequest = useDesignStore((s) => s.clearRequest);
  useEffect(() => {
    if (!clearRequest || clearRequest.sessionId !== sessionId) return;
    setSelected(null);
    setLiveSelRect(null);
    postToFrame({ type: "select-selector", selector: null });
  }, [clearRequest, sessionId, postToFrame]);

  // Page comments & pins
  const pageComments = useMemo(
    () =>
      (doc?.comments ?? []).filter(
        (c) => c.boardId === current && (c.status !== "resolved" || c.id === activeCommentId),
      ),
    [doc?.comments, current, activeCommentId],
  );
  const openCommentCount = doc?.comments.filter((c) => c.status !== "resolved").length ?? 0;
  const activeComment = doc?.comments.find((c) => c.id === activeCommentId);

  const trackedPinList = useMemo(
    () => pageComments.map((c) => ({ id: c.id, selector: c.anchor.selector })),
    [pageComments],
  );

  useEffect(() => {
    postToFrame({ type: "set-mode", mode: historical ? "interact" : mode, theme: readHostTheme() });
  }, [mode, historical, postToFrame, readHostTheme]);

  useEffect(() => {
    postToFrame({ type: "set-pins", pins: trackedPinList });
  }, [trackedPinList, postToFrame]);

  useEffect(() => {
    postToFrame({ type: "mask-selector", selector: inlineEdit?.element.selector ?? null });
  }, [inlineEdit, postToFrame]);

  // Listen to messages from the host bridge inside the iframe
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      const data = event.data as Record<string, any> | null;
      if (!data || data.source !== HOST_SOURCE) return;

      if (data.type === "error" && typeof data.text === "string") {
        const text = data.text;
        setErrors((list) => (list.includes(text) ? list : [...list, text].slice(-30)));
        return;
      }
      if (data.type === "loaded") {
        const snap: ProjectHostSnapshot = {
          title: String(data.title ?? ""),
          path: String(data.path ?? ""),
          hasCanvas: Boolean(data.hasCanvas),
          canvasZoom: typeof data.canvasZoom === "number" ? data.canvasZoom : 1,
          artboards: Array.isArray(data.artboards) ? data.artboards : [],
          layers: Array.isArray(data.layers) ? data.layers : [],
          cssVars: Array.isArray(data.cssVars) ? data.cssVars : [],
          editMode: data.editMode && typeof data.editMode === "object"
            ? { available: Boolean(data.editMode.available), values: data.editMode.values ?? {} }
            : { available: false, values: {} },
          overrides: data.overrides && typeof data.overrides === "object" ? data.overrides : {},
        };
        setSnapshot(snap);
        setCanvasZoom(snap.canvasZoom);
        postToFrame({ type: "set-theme", theme: readHostTheme() });
        return;
      }
      if (data.type === "hover") {
        setHovered((data.element as ProjectHostElement | null) ?? null);
        return;
      }
      if (data.type === "select") {
        const el = (data.element as ProjectHostElement | null) ?? null;
        setSelected(el);
        setLiveSelRect(el?.rect ?? null);
        setLiveSelScale(typeof el?.scale === "number" ? el.scale : null);
        if (!el) {
          setInlineEdit(null);
          setComposerAnchor(null);
          return;
        }
        if (data.intent === "edit" && el.textEditable && editable) {
          let caret: { x: number; y: number } | undefined;
          if (data.caret && typeof data.caret.x === "number" && typeof data.caret.y === "number" && frame.current) {
            const box = frame.current.getBoundingClientRect();
            caret = { x: box.left + data.caret.x, y: box.top + data.caret.y };
          }
          setInlineEdit({ element: el, caret });
          return;
        }
        if (inlineEdit && inlineEdit.element.selector !== el.selector) {
          setInlineEdit(null);
        }
        if (data.intent === "comment" && editable) {
          setActiveCommentId(undefined);
          setCommentsHidden(false);
          setComposerAnchor({
            label: el.label,
            anchor: {
              selector: el.selector,
              components: el.components,
              screenLabel: el.screenLabel,
              tag: el.tag,
              text: el.text || undefined,
              rect: el.rect,
              offset: data.clickPoint,
            },
          });
          return;
        }
        if (tab === "comments" && data.intent !== "comment") {
          setTab("design");
        }
        return;
      }
      if (data.type === "rects") {
        setLiveSelRect((data.selectionRect as ProjectRect | null) ?? null);
        if (typeof data.selectionScale === "number") {
          setLiveSelScale(data.selectionScale);
        }
        if (data.pins && typeof data.pins === "object") {
          setPinRects(data.pins as Record<string, ProjectRect | null>);
        }
        if (typeof data.canvasZoom === "number") {
          setCanvasZoom(data.canvasZoom);
        }
        return;
      }
      if (data.type === "key" && typeof data.key === "string") {
        const k = data.key.toLowerCase();
        if (k === "v") setMode("select");
        else if (k === "p") setMode("interact");
        else if (k === "h") setMode("pan");
        else if (k === "c") {
          setCommentsHidden(false);
          setMode((m) => (m === "comment" ? "select" : "comment"));
          setTab("comments");
        } else if (data.key === "Escape") {
          if (inlineEdit) setInlineEdit(null);
          else if (composerAnchor) setComposerAnchor(null);
          else if (mode !== "select") setMode("select");
          else {
            setSelected(null);
            postToFrame({ type: "select-selector", selector: null });
          }
        }
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [editable, tab, inlineEdit, composerAnchor, mode, postToFrame, setCommentsHidden]);

  // Host keyboard shortcuts when focus is outside iframe
  useEffect(() => {
    if (hidden) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t || /INPUT|TEXTAREA|SELECT/.test(t.tagName) || t.isContentEditable) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "v") setMode("select");
      else if (k === "p") setMode("interact");
      else if (k === "h") setMode("pan");
      else if (k === "c") {
        setCommentsHidden(false);
        setMode((m) => (m === "comment" ? "select" : "comment"));
        setTab("comments");
      } else if (e.key === "Escape") {
        if (inlineEdit) setInlineEdit(null);
        else if (composerAnchor) setComposerAnchor(null);
        else if (activeCommentId) setActiveCommentId(undefined);
        else if (mode !== "select") setMode("select");
        else {
          setSelected(null);
          postToFrame({ type: "select-selector", selector: null });
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [hidden, inlineEdit, composerAnchor, activeCommentId, mode, postToFrame, setCommentsHidden]);

  const choosePage = (next: string) => {
    setPath(next);
    rendererStateStorage.setItem(pathKey, next);
    setErrors([]);
    setSelected(null);
    setHovered(null);
    setComposerAnchor(null);
    setActiveCommentId(undefined);
    setPageMenu(false);
  };

  const injectPrompt = useCallback(
    (text: string) => {
      useAppStore.getState().requestChatInjection({
        sessionId,
        text,
        mode: "append",
        submit: true,
        source: "design",
      });
    },
    [sessionId],
  );

  // Style override handlers
  const handlePreviewStyle = useCallback(
    (selector: string, styles: Record<string, string>) => {
      postToFrame({ type: "preview-override", selector, styles });
    },
    [postToFrame],
  );

  const handleCommitStyle = useCallback(
    async (selector: string, styles: Record<string, string>, label?: string) => {
      if (!current || !editable) return;
      suppressReloadUntil.current = Date.now() + 1200;
      setBusy(true);
      try {
        const updated = await window.electron.design.projectApplyStyleOverride({
          sessionId,
          documentId,
          pagePath: current,
          selector,
          styles,
          label,
        });
        setDoc(updated);
        const hist = await window.electron.design.history({ sessionId, documentId });
        setVersions(hist);
      } catch (err) {
        setFailure(errorText(err));
      } finally {
        setBusy(false);
      }
    },
    [sessionId, documentId, current, editable],
  );

  const handleResetElement = useCallback(
    async (selector: string, label?: string) => {
      if (!current || !editable) return;
      postToFrame({ type: "preview-override", selector, reset: true });
      suppressReloadUntil.current = Date.now() + 1200;
      setBusy(true);
      try {
        const updated = await window.electron.design.projectApplyStyleOverride({
          sessionId,
          documentId,
          pagePath: current,
          selector,
          styles: {},
          label,
          resetSelector: true,
        });
        setDoc(updated);
      } catch (err) {
        setFailure(errorText(err));
      } finally {
        setBusy(false);
      }
    },
    [sessionId, documentId, current, editable, postToFrame],
  );

  // Text edit handlers
  const handlePreviewText = useCallback(
    (selector: string, text: string) => {
      postToFrame({ type: "preview-text", selector, text });
    },
    [postToFrame],
  );

  const handleCommitText = useCallback(
    async (el: ProjectHostElement, newText: string): Promise<{ appliedToSource: boolean }> => {
      if (!current || !editable) return { appliedToSource: false };
      suppressReloadUntil.current = Date.now() + 2500;
      setBusy(true);
      try {
        const res = await window.electron.design.projectApplyTextEdit({
          sessionId,
          documentId,
          pagePath: current,
          oldText: el.text,
          newText,
          selector: el.selector,
          components: el.components,
          label: el.label,
        });
        setDoc(res.document);
        if (res.appliedToSource) {
          setSelected((prev) => (prev && prev.selector === el.selector ? { ...prev, text: newText } : prev));
        }
        return { appliedToSource: res.appliedToSource };
      } catch (err) {
        setFailure(errorText(err));
        return { appliedToSource: false };
      } finally {
        setBusy(false);
      }
    },
    [sessionId, documentId, current, editable],
  );

  // Tweaks handlers
  const handlePreviewTweaks = useCallback(
    (editModeValues: Record<string, unknown>, cssVars: Record<string, string>) => {
      postToFrame({ type: "set-tweaks", editModeValues, cssVars });
    },
    [postToFrame],
  );

  const handleSaveTweaks = useCallback(
    async (editModeValues: Record<string, unknown>, cssVars: Record<string, string>) => {
      if (!current || !editable) return;
      suppressReloadUntil.current = Date.now() + 1200;
      setBusy(true);
      try {
        const updated = await window.electron.design.projectApplyTweaks({
          sessionId,
          documentId,
          pagePath: current,
          editModeValues,
          cssVars,
        });
        setDoc(updated);
        toast.success("Tweaks saved to project files");
      } catch (err) {
        setFailure(errorText(err));
      } finally {
        setBusy(false);
      }
    },
    [sessionId, documentId, current, editable],
  );

  // Comment handlers
  const submitComment = async (target: { anchor: DesignAnchor; label: string }, input: CommentInput) => {
    if (!doc || !current) return;
    setBusy(true);
    try {
      const id = `cmt_${uid()}`;
      const created = await window.electron.design.comment({
        sessionId,
        documentId: doc.id,
        boardId: current,
        contentRevision: doc.revision,
        text: input.text,
        anchor: target.anchor,
        id,
        toAgent: input.toAgent,
      });
      setComposerAnchor(null);
      setActiveCommentId(created.id);
      if (mode === "comment") setMode("select");
      await refresh();
      if (input.toAgent && canMention) {
        const effectivePrompt = buildProjectCommentPrompt({
          text: input.text,
          documentId: doc.id,
          folder: doc.folder ?? "",
          pagePath: current,
          commentId: created.id,
          documentRevision: doc.revision,
          anchor: target.anchor,
          layerName: target.label,
        });
        sendDesignComment({
          sessionId,
          prompt: input.text,
          effectivePrompt,
          attachments: input.attachments,
          design: {
            kind: "design-comment",
            documentId: doc.id,
            documentTitle: doc.title,
            boardId: current,
            boardName: current.replace(/\.html?$/i, ""),
            layerName: target.label,
            commentId: created.id,
            messageId: created.id,
            reply: false,
          },
        });
      }
    } catch (err) {
      setFailure(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const replyToComment = async (comment: DesignComment, input: CommentInput) => {
    if (!doc) return;
    setBusy(true);
    try {
      const msgId = `msg_${uid()}`;
      const updated = await window.electron.design.reply({
        sessionId,
        documentId: doc.id,
        commentId: comment.id,
        id: msgId,
        text: input.text,
        toAgent: input.toAgent,
      });
      await refresh();
      if (input.toAgent && canMention) {
        const effectivePrompt = buildProjectCommentPrompt({
          text: input.text,
          documentId: doc.id,
          folder: doc.folder ?? "",
          pagePath: comment.boardId,
          commentId: comment.id,
          documentRevision: doc.revision,
          anchor: comment.anchor,
          thread: updated.messages.slice(0, -1),
        });
        sendDesignComment({
          sessionId,
          prompt: input.text,
          effectivePrompt,
          attachments: input.attachments,
          design: {
            kind: "design-comment",
            documentId: doc.id,
            documentTitle: doc.title,
            boardId: comment.boardId,
            boardName: comment.boardId.replace(/\.html?$/i, ""),
            commentId: comment.id,
            messageId: msgId,
            reply: true,
          },
        });
      }
    } catch (err) {
      setFailure(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const resolveComment = async (commentId: string, resolved = true) => {
    if (!doc) return;
    try {
      await window.electron.design.resolve({
        sessionId,
        documentId: doc.id,
        commentId,
        resolved,
      });
      if (resolved && activeCommentId === commentId) setActiveCommentId(undefined);
      await refresh();
    } catch (err) {
      setFailure(errorText(err));
    }
  };

  const openThread = (comment: DesignComment) => {
    setCommentsHidden(false);
    if (comment.boardId !== current && files?.some((f) => f.path === comment.boardId)) {
      choosePage(comment.boardId);
    }
    setActiveCommentId(comment.id);
    if (comment.anchor.selector) {
      postToFrame({ type: "select-selector", selector: comment.anchor.selector });
    }
  };

  // Rename, Restore, Export & Handoff
  const renameTitle = async (nextTitle: string) => {
    if (!doc || !editable) return;
    setBusy(true);
    try {
      const updated = await window.electron.design.update({
        sessionId,
        documentId: doc.id,
        operationId: `title_${uid()}`,
        operations: [{ type: "title", title: nextTitle, expectedRevision: doc.revision }],
      });
      setDoc(updated);
    } catch (err) {
      setFailure(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const restoreVersion = async (rev: number) => {
    if (!doc || !session || session.readOnly) return;
    setBusy(true);
    try {
      const latest = await window.electron.design.read({ sessionId, documentId: doc.id });
      await window.electron.design.restore({
        sessionId,
        documentId: doc.id,
        revision: rev,
        expectedRevision: latest.revision,
        operationId: `restore_${uid()}`,
      });
      setHistorical(undefined);
      await refresh();
      reload();
      toast.success(`Restored version v${rev}`);
    } catch (err) {
      setFailure(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const exportAs = async (format: "standalone-html" | "html" | "pdf" | "png") => {
    if (!doc) return;
    setExporting(true);
    try {
      const res = await window.electron.design.export({
        sessionId,
        documentId: doc.id,
        revision: doc.revision,
        format,
        projectPath: current || undefined,
      });
      if (res.saved) toast.success("Exported design");
    } catch (err) {
      setFailure(errorText(err));
    } finally {
      setExporting(false);
    }
  };

  const handoff = async () => {
    if (!doc) return;
    setBusy(true);
    try {
      const result = await window.electron.design.handoff({ sessionId, documentId: doc.id });
      injectPrompt(
        `Implement the design "${doc.title}" from ${result.folder} (${result.files.slice(0, 8).join(", ")}) in this project's codebase, following any .brief.md notes.`,
      );
      toast.success("Sent design handoff to chat");
    } catch (err) {
      setFailure(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const showComments = () => {
    setCommentsHidden(false);
    setInspectorOpen(true);
    setHistoryOpen(false);
    setTab("comments");
  };

  const hideComments = () => {
    setCommentsHidden(true);
    setComposerAnchor(null);
    setActiveCommentId(undefined);
    if (mode === "comment") setMode("select");
    if (tab === "comments") setTab("design");
  };

  const status = historical
    ? "Viewing an earlier version"
    : exporting
      ? "Preparing export…"
      : busy
        ? "Saving…"
        : session?.readOnly
          ? "Read-only"
          : "saved";

  const src = url ? `${url}${url.includes("?") ? "&" : "?"}aegis-load=${load}` : "";

  const startRename = () => {
    clearTimeout(titleClick.current);
    setExportMenu(undefined);
    setRenaming(true);
  };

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
            const next = e.target.value.trim();
            if (next && next !== doc.title) void renameTitle(next);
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
          title={editable ? "Double-click to rename" : doc.folder}
          disabled={busy}
          aria-haspopup="menu"
          aria-expanded={!!exportMenu}
          onClick={(e) => {
            clearTimeout(titleClick.current);
            if (e.detail === 0) setExportMenu(exportMenu ? undefined : true);
            else if (e.detail === 1)
              titleClick.current = setTimeout(() => setExportMenu((open) => (open ? undefined : true)), 220);
          }}
          onDoubleClick={() => editable && startRename()}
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
      {status !== "saved" && <span className="design-meta">{status}</span>}
      <span className="design-spacer" />
      {errors.length > 0 && (
        <button
          className="design-project-errors-button"
          aria-expanded={errorsOpen}
          onClick={() => setErrorsOpen((open) => !open)}
          title="Errors this page reported"
        >
          <AlertTriangle size={14} />
          {errors.length === 1 ? "1 error" : `${errors.length} errors`}
        </button>
      )}
      <DesignCommentControls
        active={mode === "comment"}
        visible={!commentsHidden || (inspectorOpen && tab === "comments")}
        count={openCommentCount}
        disabled={!doc || !!historical || !current}
        onToggleMode={() => {
          if (mode === "comment") hideComments();
          else {
            setCommentsHidden(false);
            setMode("comment");
          }
        }}
        onShow={showComments}
        onHide={hideComments}
      />
    </header>
  );

  const selectionScreenRect = selected ? liveSelRect ?? selected.rect : null;
  const hasTweaks = Boolean(snapshot?.editMode.available || (snapshot?.cssVars.length ?? 0) > 0);

  return (
    <>
      <section
        className="design-panel design-project"
        aria-label={doc ? `Design ${doc.title}` : "Design"}
        data-design-project={documentId}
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
                void refresh();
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
            <button disabled={busy || !!session?.readOnly} onClick={() => void restoreVersion(historical)}>
              Restore document
            </button>
            <button onClick={() => setHistorical(undefined)}>Back to latest</button>
          </div>
        )}

        <div className="design-editor-body">
          <div ref={stageRef} className="design-project-stage">
            {/* Floating Top-Left Canvas Tools Pill (matches DesignCanvas 1:1) */}
            {current && (
              <div
                className="design-canvas-tools"
                data-canvas-ui
                role="toolbar"
                aria-label="Canvas tools"
                onPointerEnter={() => setHovered(null)}
              >
                {pages.length > 1 && (
                  <>
                    <button
                      ref={pageTrigger}
                      type="button"
                      className="design-pages-trigger"
                      aria-label="Pages"
                      aria-haspopup="menu"
                      aria-expanded={pageMenu}
                      onClick={() => setPageMenu((v) => !v)}
                    >
                      <span>{current.replace(/\.html?$/i, "")}</span>
                      <ChevronDown size={14} />
                    </button>
                    {pageMenu && (
                      <DesignActionMenu
                        trigger={pageTrigger}
                        onClose={() => setPageMenu(false)}
                        label="Pages"
                        align="start"
                        className="design-pages-menu"
                      >
                        {pages.map((p) => (
                          <div key={p} className="design-page-row">
                            <button
                              type="button"
                              role="menuitemradio"
                              aria-checked={p === current}
                              onClick={() => choosePage(p)}
                            >
                              <Check size={14} style={{ opacity: p === current ? 1 : 0 }} />
                              <span>{p.replace(/\.html?$/i, "")}</span>
                            </button>
                          </div>
                        ))}
                      </DesignActionMenu>
                    )}
                    <span className="design-tools-divider" />
                  </>
                )}
                <DesignToolButton
                  title="Select (V)"
                  aria-label="Select tool"
                  aria-pressed={mode === "select"}
                  disabled={!!historical}
                  onClick={() => setMode("select")}
                >
                  <MousePointer size={17} stroke={1.5} />
                </DesignToolButton>
                <DesignToolButton
                  title="Hand tool (H) · hold Space to pan"
                  aria-label="Hand tool"
                  aria-pressed={mode === "pan"}
                  onClick={() => setMode("pan")}
                >
                  <Hand size={17} stroke={1.5} />
                </DesignToolButton>
              </div>
            )}

            {/* Mode hint banner */}
            {mode === "comment" && current && (
              <div className="design-mode-hint" data-canvas-ui role="status" onPointerEnter={() => setHovered(null)}>
                <MessageCircle size={14} />
                <span>Click to comment</span>
                <button onClick={() => setMode("select")}>
                  Done <kbd>Esc</kbd>
                </button>
              </div>
            )}
            {mode === "interact" && current && (
              <div className="design-mode-hint" data-canvas-ui role="status" onPointerEnter={() => setHovered(null)}>
                <Play size={13} />
                <span>Playing interactive preview</span>
                <button onClick={() => setMode("select")}>
                  Done <kbd>Esc</kbd>
                </button>
              </div>
            )}

            {/* Floating Top-Right Play, Properties & Zoom Pill (matches DesignCanvas 1:1) */}
            {current && (
              <div className="design-canvas-zoom" data-canvas-ui onPointerEnter={() => setHovered(null)}>
                <DesignToolButton
                  aria-label="Play design"
                  title="Play design (P)"
                  aria-pressed={mode === "interact"}
                  onClick={() => {
                    setMode(mode === "interact" ? "select" : "interact");
                    setHovered(null);
                  }}
                >
                  <Play size={16} stroke={1.5} />
                </DesignToolButton>
                {hasTweaks && (
                  <DesignToolButton
                    aria-label="Tweaks"
                    title="Tweaks"
                    aria-pressed={inspectorOpen && !historyOpen && tab === "tweaks"}
                    onClick={() => {
                      setHistoryOpen(false);
                      setInspectorOpen(true);
                      setTab("tweaks");
                    }}
                  >
                    <SlidersHorizontal size={16} stroke={1.5} />
                  </DesignToolButton>
                )}
                <DesignToolButton
                  className="design-inspector-toggle"
                  aria-label={inspectorOpen ? "Hide inspector" : "Show inspector"}
                  title="Properties"
                  aria-pressed={inspectorOpen && !historyOpen}
                  onClick={() => {
                    if (historyOpen) {
                      setHistoryOpen(false);
                      setInspectorOpen(true);
                    } else {
                      setInspectorOpen(!inspectorOpen);
                    }
                  }}
                >
                  <PanelRight size={16} stroke={1.5} />
                </DesignToolButton>
                <span className="design-tools-divider" />
                {snapshot?.hasCanvas ? (
                  <>
                    <button
                      ref={zoomTrigger}
                      className="design-zoom"
                      aria-label="Zoom options"
                      aria-haspopup="menu"
                      aria-expanded={zoomMenu}
                      onClick={() => setZoomMenu((v) => !v)}
                    >
                      <span>{Math.round(canvasZoom * 100)}%</span>
                      <ChevronDown size={12} />
                    </button>
                    {zoomMenu && (
                      <div ref={zoomListRef} className="design-zoom-menu" role="menu" aria-label="Zoom">
                        <button
                          role="menuitem"
                          onClick={() => {
                            postToFrame({ type: "canvas-zoom", action: "in" });
                            setZoomMenu(false);
                          }}
                        >
                          Zoom in <kbd>⌘+</kbd>
                        </button>
                        <button
                          role="menuitem"
                          onClick={() => {
                            postToFrame({ type: "canvas-zoom", action: "out" });
                            setZoomMenu(false);
                          }}
                        >
                          Zoom out <kbd>⌘−</kbd>
                        </button>
                        <button
                          role="menuitem"
                          onClick={() => {
                            postToFrame({ type: "canvas-zoom", action: "fit" });
                            setZoomMenu(false);
                          }}
                        >
                          Fit canvas <kbd>⌘0</kbd>
                        </button>
                        <div className="design-menu-divider" role="separator" />
                        <div className="design-menu-label">Now {Math.round(canvasZoom * 100)}%</div>
                        {[25, 50, 75, 100, 150, 200].map((pct) => (
                          <button
                            key={pct}
                            role="menuitemradio"
                            aria-checked={Math.round(canvasZoom * 100) === pct}
                            onClick={() => {
                              postToFrame({
                                type: "canvas-zoom",
                                action: pct === 100 ? "100" : "set",
                                scale: pct / 100,
                              });
                              setZoomMenu(false);
                            }}
                          >
                            {pct}% {Math.round(canvasZoom * 100) === pct && <Check size={12} />}
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <DesignToolButton aria-label="Reload preview" title="Reload preview" onClick={reload}>
                    <RefreshCw size={15} stroke={1.5} />
                  </DesignToolButton>
                )}
              </div>
            )}

            {/* Live Preview Iframe */}
            {src ? (
              <iframe
                key={`${current}:${historical ?? "head"}`}
                ref={frame}
                className="design-project-frame"
                title={current}
                src={src}
                sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads allow-pointer-lock"
                onLoad={() => {
                  postToFrame({
                    type: "studio-init",
                    mode: historical ? "interact" : mode,
                    theme: readHostTheme(),
                    pins: trackedPinList,
                  });
                }}
              />
            ) : (
              <div className="design-project-placeholder">
                <h2>{files === null ? "Opening design…" : "Building your design…"}</h2>
                <p>Pages appear here live as the agent writes them, with full layer inspection, style controls, tweaks and comments.</p>
              </div>
            )}

            {/* Hover outline (matches DesignCanvas: subtle 1px outline in Select, label pill ONLY in Comment mode) */}
            {hovered &&
              (mode === "select" || mode === "comment") &&
              hovered.selector !== selected?.selector &&
              !(
                selectionScreenRect &&
                hovered.rect.x <= selectionScreenRect.x + 1 &&
                hovered.rect.y <= selectionScreenRect.y + 1 &&
                hovered.rect.x + hovered.rect.width >= selectionScreenRect.x + selectionScreenRect.width - 1 &&
                hovered.rect.y + hovered.rect.height >= selectionScreenRect.y + selectionScreenRect.height - 1
              ) &&
              !inlineEdit && (
                <>
                  <div
                    className="design-selection is-hover"
                    style={{
                      left: hovered.rect.x,
                      top: hovered.rect.y,
                      width: hovered.rect.width,
                      height: hovered.rect.height,
                    }}
                  />
                  {mode === "comment" && (
                    <span
                      className="design-hover-tag"
                      style={{ left: hovered.rect.x, top: hovered.rect.y }}
                    >
                      {hovered.label.split(" · ")[0]}
                    </span>
                  )}
                </>
              )}

            {/* Selected element outline + corner handles + true layout size badge + SelectionTools toolbar */}
            {selected && selectionScreenRect && mode !== "interact" && !inlineEdit && (() => {
              const effScale = liveSelScale ?? selected.scale ?? 1;
              const dispW = Math.round(selected.layoutWidth || selectionScreenRect.width / (effScale || 1));
              const dispH = Math.round(selected.layoutHeight || selectionScreenRect.height / (effScale || 1));
              const showHandles =
                editable &&
                mode === "select" &&
                selectionScreenRect.width >= 16 &&
                selectionScreenRect.height >= 16;
              const edges =
                selectionScreenRect.width < 40 || selectionScreenRect.height < 40
                  ? (["nw", "ne", "se", "sw"] as const)
                  : (["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const);
              return (
                <>
                  <div
                    className="design-selection"
                    style={{
                      left: selectionScreenRect.x,
                      top: selectionScreenRect.y,
                      width: selectionScreenRect.width,
                      height: selectionScreenRect.height,
                    }}
                  >
                    {showHandles &&
                      edges.map((edge) => (
                        <div
                          key={edge}
                          className={"design-resize-handle handle-" + edge}
                          aria-hidden="true"
                        />
                      ))}
                  </div>
                  <span
                    className="design-size-badge"
                    data-canvas-ui
                    style={{
                      left: selectionScreenRect.x + selectionScreenRect.width / 2,
                      top: selectionScreenRect.y + selectionScreenRect.height + 6,
                    }}
                  >
                    {dispW} × {dispH}
                  </span>
                  {!composerAnchor && !activeComment && (
                    <div onPointerEnter={() => setHovered(null)}>
                      <DesignFloatingToolbar rect={selectionScreenRect} viewport={stageSize}>
                        <ProjectSelectionTools
                          key={selected.selector}
                          element={selected}
                          cssVars={snapshot?.cssVars ?? []}
                          editable={editable && !busy}
                          onPreviewStyle={handlePreviewStyle}
                          onCommitStyle={handleCommitStyle}
                          onEditText={
                            selected.textEditable
                              ? () => {
                                  postToFrame({ type: "mask-selector", selector: selected.selector });
                                  setInlineEdit({ element: selected });
                                }
                              : undefined
                          }
                          onComment={() => {
                            setCommentsHidden(false);
                            setComposerAnchor({
                              label: selected.label,
                              anchor: {
                                selector: selected.selector,
                                components: selected.components,
                                screenLabel: selected.screenLabel,
                                tag: selected.tag,
                                text: selected.text || undefined,
                                rect: selectionScreenRect,
                              },
                            });
                          }}
                          onProperties={() => {
                            setHistoryOpen(false);
                            setInspectorOpen(true);
                            setTab("design");
                          }}
                        />
                      </DesignFloatingToolbar>
                    </div>
                  )}
                </>
              );
            })()}

            {/* Inline Text Editor */}
            {inlineEdit && (liveSelRect ?? inlineEdit.element.rect) && (
              <InlineTextEditor
                key={inlineEdit.element.selector}
                rect={liveSelRect ?? inlineEdit.element.rect}
                zoom={liveSelScale ?? inlineEdit.element.scale ?? canvasZoom}
                styles={inlineEdit.element.computedStyles}
                text={inlineEdit.element.text}
                caret={inlineEdit.caret}
                onCancel={() => {
                  postToFrame({ type: "mask-selector", selector: null });
                  setInlineEdit(null);
                }}
                onCommit={(value) => {
                  const target = inlineEdit.element;
                  postToFrame({ type: "mask-selector", selector: null });
                  setInlineEdit(null);
                  handlePreviewText(target.selector, value);
                  void handleCommitText(target, value).then((res) => {
                    if (!res.appliedToSource) {
                      setHistoryOpen(false);
                      setInspectorOpen(true);
                      setTab("design");
                      toast.info("动态生成的文案已实时预览，可在右侧面板点击交给 Agent 写入代码");
                    }
                  });
                }}
              />
            )}

            {/* Pinned Comments on the Stage */}
            {!historical &&
              !commentsHidden &&
              pageComments.map((c) => {
                const liveR = pinRects[c.id] ?? c.anchor.rect;
                if (!liveR) return null;
                const px = liveR.x + (c.anchor.offset ? Math.min(liveR.width, Math.max(0, c.anchor.offset.x)) : liveR.width - 6);
                const py = liveR.y + (c.anchor.offset ? Math.min(liveR.height, Math.max(0, c.anchor.offset.y)) : 6);
                return (
                  <button
                    key={c.id}
                    type="button"
                    data-canvas-ui
                    data-comment-id={c.id}
                    className={
                      "design-pin" +
                      (c.id === activeCommentId ? " is-active" : "") +
                      (c.status === "working" ? " is-working" : "") +
                      (c.anchor.selector && pinRects[c.id] === null ? " is-detached" : "")
                    }
                    aria-label={"Open comment by " + initialOf(authorName(c.author, user))}
                    style={{ left: px, top: py }}
                    onClick={() => openThread(c)}
                  >
                    {initialOf(authorName(c.author, user))}
                  </button>
                );
              })}

            {/* Comment Composer Popover */}
            {composerAnchor && composerAnchor.anchor.rect && (
              <div
                className="design-popover"
                style={placeBeside(liveSelRect ?? composerAnchor.anchor.rect, stageSize, 320)}
              >
                <CommentComposer
                  canMention={canMention}
                  busy={busy}
                  onSubmit={(input) => submitComment(composerAnchor, input)}
                  onCancel={() => setComposerAnchor(null)}
                />
              </div>
            )}

            {/* Open Comment Thread Popover */}
            {activeComment && !composerAnchor && !commentsHidden && (() => {
              const r = pinRects[activeComment.id] ?? activeComment.anchor.rect ?? { x: 24, y: 64, width: 24, height: 24 };
              return (
                <div className="design-popover" style={placeBeside(r, stageSize, 340)}>
                  <CommentThread
                    key={activeComment.id}
                    comment={activeComment}
                    user={user}
                    boardName={activeComment.boardId.replace(/\.html?$/i, "")}
                    anchorLost={Boolean(activeComment.anchor.selector && pinRects[activeComment.id] === null)}
                    canMention={canMention}
                    editable={editable}
                    busy={busy}
                    onReply={(input) => replyToComment(activeComment, input)}
                    onResolve={() => void resolveComment(activeComment.id, activeComment.status !== "resolved")}
                    onClose={() => setActiveCommentId(undefined)}
                    onCompare={(_from, to) => {
                      setHistorical(to);
                      setHistoryOpen(true);
                    }}
                  />
                </div>
              );
            })()}

            {/* Runtime Errors Popover */}
            {errorsOpen && errors.length > 0 && (
              <div className="design-project-errors" role="region" aria-label="Page errors">
                <ul>
                  {errors.map((e, i) => (
                    <li key={i}>{e}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Right-side History Panel */}
          {historyOpen && doc && (
            <HistoryPanel
              versions={versions}
              head={doc.revision}
              selected={historical}
              user={user}
              currentSessionId={sessionId}
              editable={!!session && !session.readOnly}
              busy={busy}
              boardName={(id) => id.replace(/\.html?$/i, "")}
              onSelect={(rev) => {
                setHistorical(rev);
                setSelected(null);
                setComposerAnchor(null);
                setActiveCommentId(undefined);
              }}
              onRestore={(rev) => void restoreVersion(rev)}
              onCompare={(_from, to) => setHistorical(to)}
              onClose={() => {
                setHistoryOpen(false);
                setHistorical(undefined);
              }}
            />
          )}

          {/* Right-side Resizable Inspector (Properties / Tweaks / Code / Comments) */}
          {!historyOpen && doc && inspectorOpen && (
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
                    onClick={() => {
                      setTab(t);
                      if (t === "comments") setCommentsHidden(false);
                    }}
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
                    title={commentsHidden ? "Show comments" : "Hide comments"}
                    aria-pressed={commentsHidden}
                    onClick={() => (commentsHidden ? showComments() : hideComments())}
                  >
                    {commentsHidden ? <EyeOff size={16} stroke={1.5} /> : <Eye size={16} stroke={1.5} />}
                  </button>
                )}
                <button
                  className="design-inspector-close"
                  aria-label="Close inspector"
                  title="Close inspector"
                  onClick={() => (tab === "comments" ? hideComments() : setInspectorOpen(false))}
                >
                  <X size={14} />
                </button>
              </div>

              {tab === "design" && (
                <>
                  <DesignLayersSection>
                    <ProjectLayersTree
                      layers={snapshot?.layers ?? []}
                      selectedSelector={selected?.selector}
                      onSelect={(selector) => {
                        setMode("select");
                        postToFrame({ type: "select-selector", selector });
                      }}
                      onFocusArtboard={(selector) => {
                        setMode("select");
                        postToFrame({ type: "focus-artboard", selector });
                      }}
                      onOpenHistory={() => setHistoryOpen(true)}
                    />
                  </DesignLayersSection>
                  <ProjectPropertiesTab
                    snapshot={snapshot}
                    element={selected}
                    currentPage={current}
                    editable={editable}
                    busy={busy}
                    onPreviewStyle={handlePreviewStyle}
                    onCommitStyle={handleCommitStyle}
                    onResetElement={handleResetElement}
                    onPreviewText={handlePreviewText}
                    onCommitText={handleCommitText}
                    onFocusArtboard={(ab: ProjectArtboardInfo) => {
                      setMode("select");
                      postToFrame({ type: "focus-artboard", selector: ab.selector });
                    }}
                    onOpenTweaks={() => setTab("tweaks")}
                    onOpenCode={() => setTab("code")}
                    onSwitchInteract={() => setMode("interact")}
                    onAskAgent={(prompt) => injectPrompt(prompt)}
                  />
                </>
              )}

              {tab === "tweaks" && (
                <ProjectTweaksTab
                  snapshot={snapshot}
                  editable={editable}
                  busy={busy}
                  onPreviewTweaks={handlePreviewTweaks}
                  onSaveTweaks={handleSaveTweaks}
                />
              )}

              {tab === "code" && (
                <ProjectCodeTab
                  sessionId={sessionId}
                  documentId={doc.id}
                  files={files ?? []}
                  defaultPath={current}
                  revision={historical}
                  editable={editable}
                  onSaved={() => {
                    void refresh();
                    reload();
                  }}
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
                  onResolve={(c) => void resolveComment(c.id, c.status !== "resolved")}
                />
              )}
            </aside>
          )}
        </div>
      </section>

      {/* Title Dropdown Actions Menu */}
      {exportMenu && doc && (
        <DesignActionMenu
          trigger={exportTrigger}
          onClose={() => setExportMenu(undefined)}
          label="Design actions"
          align="start"
          className="design-export-actions"
        >
          <button
            className="design-menu-icon-action"
            role="menuitem"
            onClick={() => {
              setExportMenu(undefined);
              setHistoryOpen((v) => !v);
              setHistorical(undefined);
            }}
          >
            <History size={16} />
            {historyOpen ? "Close history" : "History"}
          </button>
          <button
            className="design-menu-icon-action"
            role="menuitem"
            disabled={!current}
            onClick={() => {
              setExportMenu(undefined);
              reload();
            }}
          >
            <RefreshCw size={15} />
            Reload preview
          </button>
          <button
            className="design-menu-icon-action"
            role="menuitem"
            disabled={!url}
            onClick={() => {
              setExportMenu(undefined);
              if (url) window.electron.openExternalUrl(url);
            }}
          >
            <ExternalLink size={15} />
            Open in browser
          </button>
          <button
            className="design-menu-icon-action"
            role="menuitem"
            onClick={() => {
              setExportMenu(undefined);
              void window.electron.design.revealProject({ sessionId, documentId });
            }}
          >
            <FolderOpen size={15} />
            Show folder in Finder
          </button>
          <div className="design-menu-divider" role="separator" />
          <div className="design-menu-label">Export</div>
          <button
            role="menuitem"
            disabled={!current || exporting}
            onClick={() => {
              setExportMenu(undefined);
              void exportAs("standalone-html");
            }}
          >
            Standalone HTML <span>single self-contained .html file</span>
          </button>
          <button
            role="menuitem"
            disabled={exporting}
            onClick={() => {
              setExportMenu(undefined);
              void exportAs("html");
            }}
          >
            Project bundle <span>all HTML, JSX, CSS &amp; assets (.zip)</span>
          </button>
          <button
            role="menuitem"
            disabled={!current || exporting}
            onClick={() => {
              setExportMenu(undefined);
              void exportAs("pdf");
            }}
          >
            PDF <span>printable vector document</span>
          </button>
          <button
            role="menuitem"
            disabled={!current || exporting}
            onClick={() => {
              setExportMenu(undefined);
              void exportAs("png");
            }}
          >
            PNG <span>high-resolution snapshot</span>
          </button>
          <div className="design-menu-divider" role="separator" />
          <button
            role="menuitem"
            disabled={busy || !!session?.readOnly}
            onClick={() => {
              setExportMenu(undefined);
              void handoff();
            }}
          >
            Hand off to project <span>Build with {agentName}</span>
          </button>
        </DesignActionMenu>
      )}

      {/* Floating Agent Dock (shifts left cleanly when Inspector or History is open!) */}
      {canvasOverlay && (
        <div
          ref={overlayStage}
          className="design-canvas-overlay"
          style={{
            right: !historyOpen && doc && inspectorOpen ? inspectorWidth : historyOpen ? HISTORY_WIDTH : 0,
          }}
        >
          {canvasOverlay(overlayStage)}
        </div>
      )}
    </>
  );
}
