import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { PromptInput } from "../PromptInput";
import { ChatPane } from "../ChatPane";
import { DockEnvironmentHub } from "../environment/EnvironmentHub";
import { MessageCircle, Minus, PanelBottom, PanelRight } from "../icons";
import { useAppStore } from "../../store/useAppStore";
import { openDesign } from "../../store/useDesignStore";
import { PROVIDERS } from "../../utils/provider";
import { ProviderIcon } from "../AgentModelPicker";
import { useDesignDraftStatus } from "./design-draft-status";
import { DesignComposerControls } from "./DesignComposerControls";
import { DesignChatSwitcher } from "./DesignChatSwitcher";
import type { CodexModelConfig } from "../../types";

/** How the dock was left: only its composer, the conversation above it, or tucked away as a round button. */
type DockMode = "composer" | "chat" | "button";
type Corner = "br" | "bl" | "tr" | "tl";
const PREFS_KEY = "aegis.design.dock";
const INSET = 16;
/** Top corners sit below the canvas toolbars. */
const TOP_INSET = 72;
/** How far the pointer travels before a press on the round button is a drag, not a click. */
const DRAG_SLOP = 4;

function loadPrefs(): { mode: DockMode; corner: Corner } {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}");
    return {
      // "pill" is what a tucked-away dock was saved as before it became a button.
      mode: raw.mode === "chat" ? "chat" : raw.mode === "button" || raw.mode === "pill" ? "button" : "composer",
      corner: ["br", "bl", "tr", "tl"].includes(raw.corner) ? raw.corner : "br",
    };
  } catch {
    return { mode: "composer", corner: "br" };
  }
}
function savePrefs(prefs: { mode: DockMode; corner: Corner }) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {}
}
const cornerStyle = (corner: Corner) => ({
  ...(corner[0] === "b" ? { bottom: INSET } : { top: TOP_INSET }),
  ...(corner[1] === "r" ? { right: INSET } : { left: INSET }),
});

/**
 * The first message that already opened its conversation. A draft that was
 * sent lives on under another id and the dock is made again for it, so the
 * dock that starts there is the one to open; coming back to that design later
 * leaves the dock as it was left.
 */
let openedFor: { from: string; to: string } | null = null;
const startedJustNow = (sessionId: string) => {
  const promotion = useAppStore.getState().draftPromotion;
  return promotion && promotion.to === sessionId && promotion !== openedFor ? promotion : null;
};

const ICON_BUTTON =
  "inline-flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-[6px] text-[var(--text-muted)] transition-colors hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)] disabled:pointer-events-none disabled:opacity-40";

/**
 * The design's conversation, floating over the canvas, built like the one
 * over a page: a composer until the first message, then the conversation
 * above it; tucked away it is a round button. Sending a message from its
 * composer opens the conversation; "Hide chat" leaves only the composer, for
 * a canvas that needs the room. Drag it by its header (or the button) and it
 * snaps to the nearest corner, which it keeps.
 */
export function DesignAgentDock({
  sessionId,
  documentId,
  stage,
  codexModelConfig,
}: {
  sessionId: string;
  documentId?: string;
  stage: RefObject<HTMLDivElement | null>;
  codexModelConfig: CodexModelConfig;
}) {
  const [{ mode, corner }, setPrefs] = useState(() => {
    const saved = loadPrefs();
    return startedJustNow(sessionId) ? { ...saved, mode: "chat" as DockMode } : saved;
  });
  const update = useCallback((next: Partial<{ mode: DockMode; corner: Corner }>) => {
    setPrefs((prev) => {
      const merged = { ...prev, ...next };
      savePrefs(merged);
      return merged;
    });
  }, []);
  // The first message was sent: the conversation opens, from the composer or
  // from the button, and stays how the user leaves it afterwards.
  useEffect(() => {
    const promotion = startedJustNow(sessionId);
    if (!promotion) return;
    openedFor = promotion;
    update({ mode: "chat" });
  }, [sessionId, update]);

  const session = useAppStore((s) => s.sessions[sessionId]);
  const isDraft = !session || session.isDraft;
  const running = session?.status === "running";
  const agent = PROVIDERS.find((p) => p.id === session?.provider)?.label ?? "Agent";
  const status = useDesignDraftStatus(sessionId, running);
  // The agent waits on an approval: the chat opens until it is answered,
  // then the dock goes back to how the user left it (the preference is kept).
  const waiting = !isDraft && (session?.permissionRequests?.length ?? 0) > 0;
  // A new design has no chat to show yet.
  const shownMode: DockMode = waiting ? "chat" : isDraft && mode === "chat" ? "composer" : mode;
  const tucked = shownMode === "button";

  // The press that may become a drag, and whether it did (a drag is not a click).
  const press = useRef<{ el: HTMLElement; x: number; y: number; dx: number; dy: number } | null>(null);
  const dragged = useRef(false);
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const startDrag = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || !stage.current) return;
    const el = event.currentTarget.closest<HTMLElement>("[data-design-dock]");
    if (!el) return;
    // The header's controls keep their clicks; the round button is its own handle.
    const control = (event.target as Element).closest("button");
    if (control && control !== event.currentTarget) return;
    const box = el.getBoundingClientRect();
    press.current = { el, x: event.clientX, y: event.clientY, dx: event.clientX - box.left, dy: event.clientY - box.top };
    dragged.current = false;
    // Captured from the press on, so a quick move that leaves the handle is still its drag.
    event.currentTarget.setPointerCapture(event.pointerId);
    if (control) return;
    const host = stage.current.getBoundingClientRect();
    dragged.current = true;
    setDrag({ x: box.left - host.left, y: box.top - host.top });
    event.preventDefault();
  };
  const moveDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const from = press.current;
    if (!from || !stage.current) return;
    if (!dragged.current) {
      if (Math.hypot(event.clientX - from.x, event.clientY - from.y) < DRAG_SLOP) return;
      dragged.current = true;
    }
    const host = stage.current.getBoundingClientRect();
    setDrag({ x: event.clientX - host.left - from.dx, y: event.clientY - host.top - from.dy });
  };
  const endDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const from = press.current;
    press.current = null;
    if (!from || !dragged.current || !stage.current) return;
    const host = stage.current.getBoundingClientRect();
    const box = from.el.getBoundingClientRect();
    const cx = box.left + box.width / 2 - host.left;
    const cy = box.top + box.height / 2 - host.top;
    update({ corner: `${cy > host.height / 2 ? "b" : "t"}${cx > host.width / 2 ? "r" : "l"}` as Corner });
    setDrag(null);
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    // The click that ends this press is still to come; later ones are clicks again.
    window.setTimeout(() => (dragged.current = false), 0);
  };
  const dragHandlers = { onPointerDown: startDrag, onPointerMove: moveDrag, onPointerUp: endDrag, onPointerCancel: endDrag };
  useEffect(() => {
    if (!drag) return;
    const cancel = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      press.current = null;
      setDrag(null);
    };
    window.addEventListener("keydown", cancel);
    return () => window.removeEventListener("keydown", cancel);
  }, [drag]);

  const position = drag ? { left: drag.x, top: drag.y } : cornerStyle(corner);
  const openAsChat = () => {
    if (documentId) openDesign({ sessionId, documentId, where: "pane" });
  };

  const statusText = waiting ? "Waiting for your approval" : status ?? (running ? "Working…" : null);
  // The room the dock has: top corners start below the canvas toolbars.
  const room = `calc(100% - ${corner[0] === "t" ? TOP_INSET + INSET : INSET * 2}px)`;

  // One panel whether the conversation shows or is tucked away, so what is
  // typed in a new design's composer is still there when it comes back.
  return (
    <>
      {drag ? <DockSnapTargets /> : null}
      {tucked ? (
        <button
          type="button"
          aria-label="Open chat"
          title={statusText ?? "Open chat"}
          data-design-dock="button"
          data-design-dock-corner={corner}
          data-design-dock-handle
          data-running={running || undefined}
          className={`design-dock design-dock-button absolute z-30 inline-flex h-10 w-10 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] ${drag ? "is-dragging" : ""}`}
          style={position}
          onClick={(event) => {
            // The end of a drag is not a click; the keyboard always opens it.
            if (dragged.current && event.detail !== 0) return;
            update({ mode: "chat" });
          }}
          {...dragHandlers}
        >
          <MessageCircle className="h-[18px] w-[18px]" strokeWidth={1.6} />
        </button>
      ) : null}
      <div
        role="complementary"
        aria-label="Design conversation"
        aria-hidden={tucked || undefined}
        data-design-dock={tucked ? undefined : shownMode}
        data-design-dock-held={tucked ? "" : undefined}
        data-design-dock-attention={waiting ? "approval" : undefined}
        data-design-dock-corner={tucked ? undefined : corner}
        className={`design-dock absolute z-30 flex-col overflow-hidden rounded-[16px] ${tucked ? "hidden" : "flex"} ${drag ? "is-dragging" : ""}`}
        style={{
          ...position,
          width: shownMode === "chat" ? 460 : 440,
          maxWidth: "calc(100% - 32px)",
          height: shownMode === "chat" ? `min(620px, ${room})` : undefined,
        }}
      >
        <div
          className="design-dock-handle flex h-9 flex-shrink-0 items-center gap-1 border-b border-[var(--panel-soft-divider,var(--border))] pl-1.5 pr-1.5"
          data-design-dock-handle
          data-busy={statusText ? "" : undefined}
          {...dragHandlers}
        >
          <button type="button" className={ICON_BUTTON} onClick={() => update({ mode: "button" })} disabled={waiting} aria-label="Minimize" title="Minimize">
            <Minus className="h-3.5 w-3.5" />
          </button>
          {/* The agent by its logo; its name shows on hover. A new chat picks its agent in the composer. */}
          {!isDraft && session?.provider ? (
            <span
              className="inline-flex h-5 w-5 flex-shrink-0 items-center justify-center [&>svg]:h-3.5 [&>svg]:w-3.5"
              title={agent}
              aria-label={agent}
              role="img"
              data-design-dock-agent
            >
              <ProviderIcon provider={session.provider} />
            </span>
          ) : null}
          {documentId ? (
            <DesignChatSwitcher sessionId={sessionId} documentId={documentId} />
          ) : (
            <span className="truncate px-1 text-[12.5px] font-medium text-[var(--text-primary)]">New design</span>
          )}
          {statusText ? <span aria-hidden="true" className="mx-1 h-3.5 w-px flex-shrink-0 bg-[var(--panel-soft-divider,var(--border))]" /> : null}
          <span className="flex min-w-0 flex-1 items-center gap-1.5 text-[12.5px] text-[var(--text-muted)]" data-design-dock-status>
            {running ? <span aria-hidden="true" className="design-dock-spinner" /> : null}
            <span className="truncate">{statusText ?? ""}</span>
          </span>
          {!isDraft && <DockEnvironmentHub sessionId={sessionId} />}
          {!isDraft && !waiting ? (
            <button
              type="button"
              className={`${ICON_BUTTON} ${shownMode === "chat" ? "bg-[var(--sidebar-item-hover)] text-[var(--text-primary)]" : ""}`}
              onClick={() => update({ mode: shownMode === "chat" ? "composer" : "chat" })}
              aria-label={shownMode === "chat" ? "Hide chat" : "Show chat"}
              title={shownMode === "chat" ? "Hide chat" : "Show chat"}
              aria-pressed={shownMode === "chat"}
            >
              <PanelBottom className="h-3.5 w-3.5" />
            </button>
          ) : null}
          {!isDraft && documentId ? (
            <button type="button" className={ICON_BUTTON} onClick={openAsChat} aria-label="Open as a chat" title="Open beside its chat">
              <PanelRight className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
        {shownMode === "chat" ? (
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col" data-design-dock-chat>
            <ChatPane
              paneId={`design-dock:${sessionId}`}
              sessionId={sessionId}
              isActive
              onActivate={() => {}}
              codexModelConfig={codexModelConfig}
              showHeader={false}
              // The design's own controls stay in reach once the conversation shows.
              composerControls={<DesignComposerControls sessionId={sessionId} documentId={documentId} />}
            />
          </div>
        ) : (
          // Tucked away, the conversation still has its composer; its messages are drawn only while it shows.
          <div className="design-dock-composer" data-design-dock-composer>
            <PromptInput
              sessionId={sessionId}
              leadingControls={<DesignComposerControls sessionId={sessionId} documentId={documentId} />}
              idlePlaceholder={documentId ? "Describe a change, or ask for a new board…" : "Design anything…"}
              // A follow-up sent from here opens the conversation: the message and the agent's progress show.
              onSent={isDraft ? undefined : () => update({ mode: "chat" })}
            />
          </div>
        )}
      </div>
    </>
  );
}

/** Where the dock can land: one dashed target per corner while dragging. */
function DockSnapTargets() {
  return (
    <>
      {(["tl", "tr", "bl", "br"] as Corner[]).map((corner) => (
        <div key={corner} aria-hidden="true" className="design-dock-snap pointer-events-none absolute z-20" style={cornerStyle(corner)} />
      ))}
    </>
  );
}
