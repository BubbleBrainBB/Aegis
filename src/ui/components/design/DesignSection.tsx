import { lazy, Suspense, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { MainSheet } from "../MainSheet";
import "./design.css";
import "./design-claude.css";
import { deleteDesign, openDesignInSection, startNewDesign, useDesignLibrary, useDesignStore } from "../../store/useDesignStore";
import { DesignCards } from "./DesignCards";
import { useAppStore } from "../../store/useAppStore";
import { ChevronRight, Plus, SquarePen } from "../icons";
import type { CodexModelConfig } from "../../types";

import type { DesignSummary } from "../../../shared/design-types";

// The library does not need the editor or the floating conversation.
const DesignPanel = lazy(() => import("./DesignPanel").then((m) => ({ default: m.DesignPanel })));
const DesignAgentDock = lazy(() => import("./DesignAgentDock").then((m) => ({ default: m.DesignAgentDock })));
const PublishingDesign = lazy(() => import("../publishing/PublishingDesign"));
const leaf = (path: string | null | undefined) => (path ? path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path : "");

/**
 * The Design section: a home of every design as cards, by project. Opening
 * one gives the whole main area to its canvas, the toolbar sits in the title
 * bar (← back home), and the design's conversation floats over it as a small
 * dock the user can move, open into a chat, or tuck away.
 */
export function DesignSection({ codexModelConfig }: { codexModelConfig: CodexModelConfig }) {
  const library = useDesignLibrary();
  const section = useDesignStore((s) => s.section);
  // Nothing picked: the home.
  const target = section;
  const [toolbarHost, setToolbarHost] = useState<HTMLDivElement | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const project = useAppStore((s) => (target ? s.sessions[target.sessionId]?.projectCwd ?? s.sessions[target.sessionId]?.cwd : null));

  return (
    <MainSheet
      header={
        target?.documentId ? (
          <div ref={setToolbarHost} className="flex h-full min-w-0 flex-1 items-center" data-design-titlebar />
        ) : target ? (
          <div className="flex min-w-0 items-center gap-1 text-[13.5px]" data-design-titlebar>
            <button
              type="button"
              aria-label="All designs"
              className="no-drag inline-flex h-7 shrink-0 items-center rounded-md px-2 text-[var(--text-secondary)] hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]"
              onClick={() => useDesignStore.getState().setSection(null)}
            >
              All designs
            </button>
            <ChevronRight size={13} className="shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
            <span className="shrink-0 px-1 font-semibold text-[var(--text-primary)]">New design</span>
            {project ? <span className="truncate text-[var(--text-muted)]">{leaf(project)}</span> : null}
          </div>
        ) : (
          <h1 className="text-[13.5px] font-semibold text-[var(--text-primary)]" data-titlebar-seamless>
            Design
          </h1>
        )
      }
    >
      <div ref={stage} className="relative min-h-0 flex-1" data-design-section>
        {!target ? (
          library === null ? null : library.length ? <DesignHome designs={library} /> : <DesignSectionEmpty />
        ) : target.documentId ? (
          <Suspense fallback={null}>
            <DesignPanel
              // One canvas per design: switching its chat keeps the view.
              key={target.documentId}
              sessionId={target.sessionId}
              documentId={target.documentId}
              hidden={false}
              chrome="section"
              toolbarHost={toolbarHost}
              canvasOverlay={(canvas) => (
                <DesignAgentDock
                  key={target.sessionId}
                  sessionId={target.sessionId}
                  documentId={target.documentId}
                  stage={canvas}
                  codexModelConfig={codexModelConfig}
                />
              )}
            />
          </Suspense>
        ) : (
          <Suspense fallback={null}>
            <DesignStartCanvas />
            <DesignAgentDock key={target.sessionId} sessionId={target.sessionId} stage={stage} codexModelConfig={codexModelConfig} />
          </Suspense>
        )}
      </div>
    </MainSheet>
  );
}

/** Every design as a card, grouped by its project; opening one shows its canvas. */
function DesignHome({ designs }: { designs: DesignSummary[] }) {
  const [canvas, setCanvas] = useState<DesignSummary | null>(null);
  // A publishing dialog belongs to one visit, unlike the card grid.
  useLayoutEffect(() => () => setCanvas(null), []);
  const projects = useAppStore(
    useShallow((s) =>
      Object.fromEntries(
        designs.map((d) => [d.id, d.project ?? s.sessions[d.sessionId]?.projectCwd ?? s.sessions[d.sessionId]?.cwd ?? ""]),
      ),
    ),
  );
  const groups = useMemo(() => {
    const byProject = new Map<string, typeof designs>();
    for (const d of designs) {
      const group = d.publishing ? "Pages" : projects[d.id] || "";
      byProject.set(group, [...(byProject.get(group) ?? []), d]);
    }
    return [...byProject.entries()];
  }, [designs, projects]);
  return (
    <section className="design-panel design-library design-home" aria-label="Designs" data-design-home>
      <div className="design-library-heading">
        <button type="button" className="design-library-new" onClick={() => startNewDesign()}>
          <Plus size={14} />
          New design
        </button>
      </div>
      {groups.map(([project, rows]) => (
        <div
          key={project || "none"}
          className="design-home-group"
          data-design-project={project || ""}
          onKeyDown={(e) => {
            if (canvas && e.key === "Escape") setCanvas(null);
          }}
        >
          <h2>{leaf(project) || "No project"}</h2>
          <DesignCards
            designs={rows}
            onOpen={(d) => {
              setCanvas(d.publishing ? d : null);
              if (!d.publishing) openDesignInSection(d);
            }}
            onDelete={(d) => {
              setCanvas(null);
              void deleteDesign(d);
            }}
          />
        </div>
      ))}
      {canvas && (
        <Suspense fallback={null}>
          <PublishingDesign key={`${canvas.id}:${canvas.revision}`} design={canvas} close={() => setCanvas(null)} />
        </Suspense>
      )}
    </section>
  );
}

/** A new design before its first board: the canvas waits for the first message. */
function DesignStartCanvas() {
  return (
    <div className="absolute inset-0 flex" data-design-start>
      <div className="design-viewport flex h-full items-center justify-center">
        <h2 className="text-center text-[19px] font-medium text-[var(--text-primary)]">What should we design?</h2>
      </div>
    </div>
  );
}

function DesignSectionEmpty() {
  return (
    <div className="absolute inset-0 flex">
      <div className="design-viewport flex h-full items-center justify-center">
      <div className="max-w-[360px] -translate-y-6 text-center">
        <h2 className="text-[19px] font-medium text-[var(--text-primary)]">No designs yet</h2>
        <p className="mt-2 text-[13.5px] leading-relaxed text-[var(--text-muted)]">
          Start one here, or ask for a design in any chat; it shows up in this list.
        </p>
        <button
          type="button"
          onClick={() => startNewDesign()}
          className="mt-4 inline-flex items-center gap-2 rounded-[9px] bg-[var(--text-primary)] px-3.5 py-2 text-[13px] text-[var(--bg-primary)]"
        >
          <SquarePen className="h-[14px] w-[14px]" />
          New design
        </button>
      </div>
      </div>
    </div>
  );
}
