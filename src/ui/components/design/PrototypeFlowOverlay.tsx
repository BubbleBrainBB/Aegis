import { useId } from "react";
import type { CanvasFlowLink } from "../../../shared/design-token-sync";
import type { Rect } from "./canvas-geometry";

/**
 * Toggleable SVG prototype flow overlay drawn in screen space above the canvas:
 *   - Same-page resolved `data-aegis-goto` links draw smooth cubic Bézier arrows
 *     between board edges with a clickable target pill.
 *   - Cross-page resolved links draw a clickable edge pill (`↗ Target`) that
 *     switches pages and focuses the target board.
 *   - Unresolved links draw a dashed coral warning badge on the source board's
 *     right edge so dead prototype buttons stand out immediately.
 */
export function PrototypeFlowOverlay({
  links,
  size,
  toScreen,
  onFocusBoard,
}: {
  links: CanvasFlowLink[];
  size: { width: number; height: number };
  toScreen(boardId: string, rect?: Rect): Rect | undefined;
  onFocusBoard(boardId: string): void;
}) {
  const markerId = useId();
  if (!links.length || size.width <= 0 || size.height <= 0) return null;

  const outIndexByFrom = new Map<string, number>();
  const nextSlotY = (boardId: string, rect: Rect): number => {
    const slot = outIndexByFrom.get(boardId) ?? 0;
    outIndexByFrom.set(boardId, slot + 1);
    const stride = Math.max(26, rect.height * 0.14);
    return rect.y + Math.min(rect.height * 0.24, 48) + slot * stride;
  };

  const curves: Array<{
    key: string;
    path: string;
    midX: number;
    midY: number;
    targetId: string;
    label: string;
  }> = [];
  const edgePills: Array<{
    key: string;
    x: number;
    y: number;
    label: string;
    broken: boolean;
    targetId?: string;
  }> = [];

  for (const link of links) {
    const fromRect = toScreen(link.fromBoardId);
    if (!fromRect) continue;

    if (!link.resolved || !link.toBoardId) {
      const y = nextSlotY(link.fromBoardId, fromRect);
      edgePills.push({
        key: `broken:${link.fromBoardId}:${link.target}:${edgePills.length}`,
        x: fromRect.x + fromRect.width + 10,
        y,
        label: `Missing: ${link.target}`,
        broken: true,
      });
      continue;
    }

    if (link.fromBoardId === link.toBoardId) continue;

    const toRect = toScreen(link.toBoardId);
    if (!toRect) {
      // Cross-page target: show a clickable badge on the source board's right edge.
      const y = nextSlotY(link.fromBoardId, fromRect);
      edgePills.push({
        key: `xpage:${link.fromBoardId}:${link.toBoardId}:${edgePills.length}`,
        x: fromRect.x + fromRect.width + 10,
        y,
        label: `↗ ${link.toBoardName ?? link.target}`,
        broken: false,
        targetId: link.toBoardId,
      });
      continue;
    }

    const startY = Math.min(fromRect.y + fromRect.height - 16, nextSlotY(link.fromBoardId, fromRect));
    const goingRight = toRect.x + toRect.width / 2 >= fromRect.x + fromRect.width / 2;
    const startX = goingRight ? fromRect.x + fromRect.width : fromRect.x;
    const endX = goingRight ? toRect.x : toRect.x + toRect.width;
    const endY = toRect.y + toRect.height * 0.35;
    const dx = Math.max(48, Math.min(180, Math.abs(endX - startX) * 0.45));
    const c1x = goingRight ? startX + dx : startX - dx;
    const c2x = goingRight ? endX - dx : endX + dx;

    const path = `M ${startX.toFixed(1)} ${startY.toFixed(1)} C ${c1x.toFixed(1)} ${startY.toFixed(1)}, ${c2x.toFixed(1)} ${endY.toFixed(1)}, ${endX.toFixed(1)} ${endY.toFixed(1)}`;
    const midX = 0.125 * startX + 0.375 * c1x + 0.375 * c2x + 0.125 * endX;
    const midY = 0.125 * startY + 0.375 * startY + 0.375 * endY + 0.125 * endY;
    curves.push({
      key: `flow:${link.fromBoardId}:${link.toBoardId}:${curves.length}`,
      path,
      midX,
      midY,
      targetId: link.toBoardId,
      label: link.toBoardName ?? link.target,
    });
  }

  return (
    <div className="design-flow-overlay" data-canvas-ui aria-label="Prototype flows">
      <svg width={size.width} height={size.height} viewBox={`0 0 ${size.width} ${size.height}`} aria-hidden="true">
        <defs>
          <marker id={markerId} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="currentColor" />
          </marker>
        </defs>
        {curves.map((c) => (
          <path
            key={c.key}
            d={c.path}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            markerEnd={`url(#${markerId})`}
          />
        ))}
      </svg>
      {curves.map((c) => (
        <button
          key={`${c.key}:pill`}
          type="button"
          className="design-flow-pill"
          style={{ left: c.midX, top: c.midY }}
          title={`Go to ${c.label}`}
          onClick={() => onFocusBoard(c.targetId)}
        >
          → {c.label}
        </button>
      ))}
      {edgePills.map((b) =>
        b.broken ? (
          <span
            key={b.key}
            className="design-flow-pill is-broken"
            style={{ left: b.x, top: b.y }}
            title={`Broken data-aegis-goto target: "${b.label.replace(/^Missing: /, "")}"`}
          >
            {b.label}
          </span>
        ) : (
          <button
            key={b.key}
            type="button"
            className="design-flow-pill is-edge"
            style={{ left: b.x, top: b.y }}
            title={`Switch to ${b.label.replace(/^↗ /, "")}`}
            onClick={() => b.targetId && onFocusBoard(b.targetId)}
          >
            {b.label}
          </button>
        ),
      )}
    </div>
  );
}
