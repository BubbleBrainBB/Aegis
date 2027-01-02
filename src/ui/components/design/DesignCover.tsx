import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { BoardThumb } from "./BoardThumb";
import { designPageId, designPages } from "../../../shared/design-pages";
import type { DesignDocument } from "../../../shared/design-types";
import { useDesignSystem } from "./use-design-system";

const MAX_BOARDS = 4;
const PAD = 14;

type CoverProps = { sessionId: string; documentId: string; revision: number };

/** Keep the grid geometry, but only read documents and create sandbox frames
 * near the viewport. Scrolling away releases the frames. */
export function DesignCover({ project, ...props }: CoverProps & { project: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    let active = true;
    const observer = new IntersectionObserver(([entry]) => {
      if (active) setNear(entry.isIntersecting);
    }, { rootMargin: "100px 0px" });
    observer.observe(el);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, []);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = host.current;
    if (!el || !near || project) return;
    const measure = () => {
      const width = el.clientWidth;
      const height = el.clientHeight;
      if (width && height) setSize((prev) => prev.width === width && prev.height === height ? prev : { width, height });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [near, project]);

  const key = `${props.sessionId}:${props.documentId}:${props.revision}`;
  return (
    <div ref={host} className={project ? "design-cover design-cover--project" : "design-cover"} data-design-cover={props.documentId} aria-hidden="true">
      {near && (project ? <ProjectCover key={key} {...props} /> : <BoardCover key={key} {...props} size={size} />)}
    </div>
  );
}

/** The first boards of the first page, laid out as they sit on the canvas. */
function BoardCover({ sessionId, documentId, revision, size }: CoverProps & { size: { width: number; height: number } }) {
  const system = useDesignSystem(sessionId, documentId, revision);
  const [doc, setDoc] = useState<DesignDocument | null>(null);
  useEffect(() => {
    if (doc) return;
    let alive = true;
    void window.electron.design
      ?.read({ sessionId, documentId })
      .then((d) => alive && setDoc(d))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [sessionId, documentId, doc]);
  const page = doc ? designPages(doc)[0].id : undefined;
  const boards = doc
    ? doc.boards
        .filter((b) => designPageId(doc, b) === page)
        .sort((a, b) => a.y - b.y || a.x - b.x)
        .slice(0, MAX_BOARDS)
    : [];
  let content = null;
  if (boards.length && size.width > 0) {
    const left = Math.min(...boards.map((b) => b.x));
    const top = Math.min(...boards.map((b) => b.y));
    const right = Math.max(...boards.map((b) => b.x + b.width));
    const bottom = Math.max(...boards.map((b) => b.y + b.height));
    const scale = Math.min((size.width - PAD * 2) / (right - left), (size.height - PAD * 2) / (bottom - top));
    const offsetX = (size.width - (right - left) * scale) / 2;
    const offsetY = (size.height - (bottom - top) * scale) / 2;
    content = boards.map((b) => (
      <BoardThumb
        system={system}
        key={b.id}
        board={b}
        width={Math.max(1, b.width * scale)}
        height={Math.max(1, b.height * scale)}
        className="design-cover-board"
        style={{ position: "absolute", left: offsetX + (b.x - left) * scale, top: offsetY + (b.y - top) * scale }}
      />
    ));
  }
  return (
    <>
      {content}
      {doc && !boards.length ? <span className="design-cover-empty">No boards yet</span> : null}
    </>
  );
}

/** A design project's cover: a screenshot of its first page, taken by the app. */
function ProjectCover({ sessionId, documentId }: CoverProps) {
  const [cover, setCover] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (cover !== undefined) return;
    let alive = true;
    void window.electron.design
      ?.projectCover({ sessionId, documentId })
      .then((c) => alive && setCover(c?.dataUrl ?? null))
      .catch(() => alive && setCover(null));
    return () => {
      alive = false;
    };
  }, [sessionId, documentId, cover]);
  return cover ? <img src={cover} alt="" /> : cover === null ? <span className="design-cover-empty">No pages yet</span> : null;
}
