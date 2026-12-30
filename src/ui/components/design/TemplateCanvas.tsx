import { useLayoutEffect, useRef, useState, type ReactNode, type CSSProperties } from 'react';
import { Check, ChevronDown, PanelRight } from '../icons';
import { DesignToolButton, useDesignMenu } from './DesignChrome';
import { Pager } from '../publishing/controls';
import type { useLayout } from '../publishing/Preview';
import { clampZoom, zoomAt, type CanvasView, type Point } from './canvas-geometry';

type Size = { width: number; height: number };
type Dimensions = { frame: Size & { top: number; left: number }; board: Size };
const margin = 12;

function fit({ frame, board }: Dimensions, paper: boolean): CanvasView {
  // Long articles start at reading width. A card, including its footer, fits in both axes.
  const zoom = clampZoom(
    Math.min(
      (frame.width - 2 * margin) / board.width,
      paper ? 1 : Math.min(1.8, (frame.height - 2 * margin) / board.height),
    ),
  );
  return {
    x: frame.left + (frame.width - board.width * zoom) / 2,
    y: frame.top + (paper ? margin : (frame.height - board.height * zoom) / 2),
    zoom,
  };
}

export function TemplateCanvas({
  layout,
  index,
  change,
  controls,
  inspector,
  dockLeft,
  toggleInspector,
}: {
  layout: ReturnType<typeof useLayout>;
  index: number;
  change: (index: number) => void;
  controls: ReactNode;
  inspector: boolean;
  dockLeft: boolean;
  toggleInspector: () => void;
}) {
  const { paper, cards, error } = layout;
  const node = paper ?? cards[index]?.node;
  const previousCenter = useRef<number | null>(null);
  const fitArea = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const board = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; start: Point; from: CanvasView } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [size, setSize] = useState<Dimensions>();
  // Keep an explicit view only after a gesture. Fit follows window and dock resizes.
  const [manual, setManual] = useState<CanvasView>();
  const view = size ? (manual ?? fit(size, !!paper)) : undefined;

  useLayoutEffect(() => {
    const host = board.current!;
    const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
    if (!node) {
      root.replaceChildren();
      return;
    }
    const content = node.cloneNode(true) as HTMLElement;
    // Match the reading preview's padding reset on the clone, never the export source.
    const first = content.querySelector<HTMLElement>('#article > :first-child');
    if (first) {
      first.style.setProperty('padding-top', '0', 'important');
      first.style.setProperty('background', 'transparent', 'important');
    }
    root.replaceChildren(content);
  }, [node]);

  useLayoutEffect(() => {
    // The first render has no board. Measure after inserting the content above,
    // before paint, rather than waiting a frame for ResizeObserver.
    if (!node) return;
    const frame = fitArea.current!,
      host = board.current!;
    const measure = () => {
      const next = {
        frame: { left: frame.offsetLeft, top: frame.offsetTop, width: frame.clientWidth, height: frame.clientHeight },
        board: { width: host.offsetWidth, height: host.offsetHeight },
      };
      if (!next.frame.width || !next.frame.height || !next.board.height) return;
      const center = next.frame.left + next.frame.width / 2;
      const shift = center - (previousCenter.current ?? center);
      previousCenter.current = center;
      setSize(next);
      if (shift) setManual((old) => old && { ...old, x: old.x + shift });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    observer.observe(host);
    measure();
    return () => observer.disconnect();
    // Docking on the other side changes the origin without resizing the frame.
  }, [node, dockLeft]);
  useLayoutEffect(() => {
    setManual(undefined);
  }, [index]);

  function zoom(factor: number, point?: Point) {
    if (!size || !node) return;
    const anchor = point ?? { x: size.frame.left + size.frame.width / 2, y: size.frame.top + size.frame.height / 2 };
    setManual((old) => {
      const from = old ?? fit(size, !!paper);
      return zoomAt(from, anchor, Math.max(0.1, from.zoom * factor));
    });
  }
  function pan(dx: number, dy: number) {
    if (!size || !node) return;
    setManual((old) => {
      const from = old ?? fit(size, !!paper);
      return { ...from, x: from.x + dx, y: from.y + dy };
    });
  }
  function release() {
    drag.current = null;
    setDragging(false);
  }

  useLayoutEffect(() => {
    const el = viewport.current!;
    // As in DesignCanvas, Chromium delivers a trackpad pinch as a Ctrl wheel.
    function wheel(event: WheelEvent) {
      if (!size || !node) return;
      event.preventDefault();
      event.stopPropagation();
      if (drag.current) return;
      const rect = el.getBoundingClientRect();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1;
      if (event.ctrlKey || event.metaKey) {
        zoom(Math.exp(-event.deltaY * unit * 0.008), { x: event.clientX - rect.left, y: event.clientY - rect.top });
      } else if (event.shiftKey && !event.deltaX) {
        pan(-event.deltaY * unit, 0);
      } else {
        pan(-event.deltaX * unit, -event.deltaY * unit);
      }
    }
    el.addEventListener('wheel', wheel, { passive: false });
    window.addEventListener('blur', release);
    return () => {
      el.removeEventListener('wheel', wheel);
      window.removeEventListener('blur', release);
    };
  }, [size, node, paper]);

  const [menu, setMenu] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useDesignMenu(menu, list, trigger, () => setMenu(false));
  const percent = Math.round((view?.zoom ?? 1) * 100);
  function choose(factor?: number) {
    if (factor) zoom(factor);
    else setManual(undefined);
    setMenu(false);
    trigger.current?.focus();
  }

  return (
    <div
      className="pub-template-surface"
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || !size || !node || !(event.metaKey || event.ctrlKey)) return;
        if (event.code === 'Digit0') setManual(undefined);
        else if (event.key === '=' || event.key === '+') zoom(1.25);
        else if (event.key === '-') zoom(0.8);
        else return;
        event.preventDefault();
      }}
    >
      <div className="design-canvas-tools" role="toolbar" aria-label="Canvas tools">
        {!!cards.length && (
          <>
            <Pager index={index} change={change} total={cards.length} />
            <span className="design-tools-divider" />
          </>
        )}
        {controls}
      </div>
      <div className="design-canvas-zoom">
        <DesignToolButton
          className="design-inspector-toggle"
          aria-label={inspector ? 'Hide inspector' : 'Show inspector'}
          title="Properties"
          aria-pressed={inspector}
          onClick={toggleInspector}
        >
          <PanelRight size={16} stroke={1.5} />
        </DesignToolButton>
        <span className="design-tools-divider" />
        <button
          ref={trigger}
          className="design-zoom"
          aria-label="Zoom options"
          aria-haspopup="menu"
          aria-expanded={menu}
          onClick={() => setMenu(!menu)}
        >
          <span>{percent}%</span>
          <ChevronDown size={12} />
        </button>
        {menu && (
          <div ref={list} className="design-zoom-menu" role="menu" aria-label="Zoom">
            <button role="menuitem" disabled={!view || view.zoom >= 4} onClick={() => choose(1.25)}>
              Zoom in <kbd>⌘+</kbd>
            </button>
            <button role="menuitem" disabled={!view || view.zoom <= 0.1} onClick={() => choose(0.8)}>
              Zoom out <kbd>⌘−</kbd>
            </button>
            <button role="menuitem" onClick={() => choose()}>
              Fit canvas <kbd>⌘0</kbd>
            </button>
            <div className="design-menu-divider" />
            {[25, 50, 75, 100, 150, 200].map((level) => (
              <button
                key={level}
                role="menuitemradio"
                aria-checked={percent === level}
                onClick={() => choose(level / 100 / (view?.zoom ?? 1))}
              >
                {level}% {percent === level && <Check size={12} />}
              </button>
            ))}
          </div>
        )}
      </div>
      {/* Only Fit uses the clear area between controls. Panning spans the entire editor. */}
      <div ref={fitArea} className="pub-template-fit-area">
        {error && <div role="alert">{error}</div>}
      </div>
      <div
        ref={viewport}
        role="region"
        tabIndex={0}
        aria-label="Template canvas"
        className="pub-template-viewport"
        data-dragging={dragging || undefined}
        onPointerDown={(event) => {
          if (!node || !view || drag.current || event.button > 1) return;
          event.preventDefault();
          event.currentTarget.focus({ preventScroll: true });
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { id: event.pointerId, start: { x: event.clientX, y: event.clientY }, from: view };
          setDragging(true);
        }}
        onPointerMove={(event) => {
          const gesture = drag.current;
          if (!gesture || gesture.id !== event.pointerId) return;
          const { start, from } = gesture;
          setManual({ ...from, x: from.x + event.clientX - start.x, y: from.y + event.clientY - start.y });
        }}
        onLostPointerCapture={(event) => {
          if (drag.current?.id === event.pointerId) release();
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || !size || !node) return;
          if (event.metaKey || event.ctrlKey) return;
          if (event.key === 'Home' || event.key === 'End') {
            const bottom = size.frame.height - size.board.height * view!.zoom - margin;
            setManual({ ...view!, y: size.frame.top + (event.key === 'Home' ? margin : Math.min(margin, bottom)) });
          } else if (event.key === 'PageDown' || event.key === 'PageUp') {
            pan(0, size.frame.height * (event.key === 'PageUp' ? 0.85 : -0.85));
          } else if (event.code !== 'Space') return;
          // The hand is always active, including while Space is held.
          event.preventDefault();
        }}
      >
        <div
          ref={board}
          inert
          className="design-board pub-template-board"
          style={
            {
              '--design-zoom': view?.zoom ?? 1,
              width: paper ? 375 : node?.style.width,
              visibility: view && node ? 'visible' : 'hidden',
              transform: view && 'translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.zoom + ')',
            } as CSSProperties
          }
        />
      </div>
    </div>
  );
}
