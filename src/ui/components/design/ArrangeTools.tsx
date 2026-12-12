import type { ReactNode } from "react";
import { DesignToolButton } from "./DesignChrome";
import { Section, Row, icon } from "./InspectorControls";
import type { AlignMode } from "./design-arrange";

export type ArrangeAction = AlignMode | "distribute-x" | "distribute-y";

const ALIGN: { action: AlignMode; label: string; glyph: ReactNode }[] = [
  { action: "left", label: "Align left", glyph: icon.hStart },
  { action: "center", label: "Align horizontal centers", glyph: icon.hCenter },
  { action: "right", label: "Align right", glyph: icon.hEnd },
  { action: "top", label: "Align top", glyph: icon.vStart },
  { action: "middle", label: "Align vertical centers", glyph: icon.vCenter },
  { action: "bottom", label: "Align bottom", glyph: icon.vEnd },
];
const DISTRIBUTE: { action: ArrangeAction; label: string; glyph: ReactNode }[] = [
  { action: "distribute-x", label: "Distribute horizontal spacing", glyph: icon.distributeH },
  { action: "distribute-y", label: "Distribute vertical spacing", glyph: icon.distributeV },
];
const mod = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";

/** The strip over several selected layers: align, distribute and group. */
export function ArrangeBar({ count, editable, onArrange, onGroup }: {
  count: number;
  editable: boolean;
  onArrange(action: ArrangeAction): void;
  onGroup(): void;
}) {
  const button = (action: ArrangeAction, label: string, glyph: ReactNode, disabled = !editable) => (
    <DesignToolButton key={action} type="button" title={label} aria-label={label} disabled={disabled} onClick={() => onArrange(action)}>
      {glyph}
    </DesignToolButton>
  );
  return (
    <div className="design-selection-tools design-arrange-tools" data-kind="multi" onKeyDown={(e) => { if (e.key !== "Escape") e.stopPropagation(); }}>
      <span className="design-float-name">{count} layers</span>
      <div className="design-selection-group">{ALIGN.map((a) => button(a.action, a.label, a.glyph))}</div>
      <div className="design-selection-group">{DISTRIBUTE.map((a) => button(a.action, a.label, a.glyph, !editable || count < 3))}</div>
      <div className="design-selection-group">
        <DesignToolButton type="button" title={`Group (${mod}G)`} aria-label="Group" disabled={!editable} onClick={onGroup}>
          {icon.group}
        </DesignToolButton>
      </div>
    </div>
  );
}

/** One row of the six align actions, for the inspector. */
export function AlignButtons({ disabled, onArrange, label }: { disabled: boolean; onArrange(action: AlignMode): void; label: string }) {
  return (
    <div className="iv-icons design-arrange-icons" role="group" aria-label={label}>
      {ALIGN.map((a) => (
        <button type="button" key={a.action} title={a.label} aria-label={a.label} disabled={disabled} onClick={() => onArrange(a.action)}>
          {a.glyph}
        </button>
      ))}
    </div>
  );
}

/** The Properties tab while several layers are selected together. */
export function ArrangePanel({ count, boardName, editable, onArrange, onGroup, onDuplicate, onRemove, onSelectBoard }: {
  count: number;
  boardName: string;
  editable: boolean;
  onArrange(action: ArrangeAction): void;
  onGroup(): void;
  onDuplicate(): void;
  onRemove(): void;
  onSelectBoard(): void;
}) {
  return (
    <div className="design-tab-body iv-body design-arrange-panel">
      <nav className="design-breadcrumb" aria-label="Layer path">
        <button onClick={onSelectBoard}>{boardName}</button>
        <span>
          <span aria-hidden>›</span>
          <strong>{count} layers</strong>
        </span>
      </nav>
      <Section title="Arrange">
        <Row label="Align">
          <AlignButtons label="Align layers" disabled={!editable} onArrange={onArrange} />
        </Row>
        <Row label="Distribute">
          <div className="iv-icons design-arrange-icons" role="group" aria-label="Distribute layers">
            {DISTRIBUTE.map((a) => (
              <button type="button" key={a.action} title={a.label} aria-label={a.label} disabled={!editable || count < 3} onClick={() => onArrange(a.action)}>
                {a.glyph}
              </button>
            ))}
          </div>
        </Row>
      </Section>
      <Section title="Layers">
        <div className="design-layer-actions">
          <button disabled={!editable} onClick={onGroup} title={`${mod}G`}>Group</button>
          <button disabled={!editable} onClick={onDuplicate}>Duplicate</button>
          <button disabled={!editable} onClick={onRemove}>Delete</button>
        </div>
      </Section>
    </div>
  );
}
