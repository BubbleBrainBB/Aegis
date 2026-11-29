import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type {
  ProjectArtboardInfo,
  ProjectCssVar,
  ProjectHostElement,
  ProjectHostLayer,
  ProjectHostSnapshot,
} from "../../../shared/design-project-host";
import { ColorSwatch, toHex } from "./ColorSwatch";
import { DesignToolButton } from "./DesignChrome";
import { Dropdown, Icons, Row, Section, icon, type Option } from "./InspectorControls";
import { Bold, ChevronDown, ChevronRight, Code, FileText, Frame, History, Italic, MessageSquare, MoreVertical, Pencil, Play, SlidersHorizontal } from "../icons";
import { isImeComposing } from "../../utils/ime";
import "./design-tweaks.css";

const px = (v: string | undefined) => {
  const n = parseFloat(v ?? "");
  return Number.isFinite(n) ? `${Math.round(n * 10) / 10}` : "";
};
const withUnit = (v: string) => (/^-?\d+(\.\d+)?$/.test(v.trim()) ? `${v.trim()}px` : v.trim());

const DISPLAY_OPTIONS: Option<string>[] = [
  { value: "block", label: "Block" },
  { value: "flex", label: "Flex" },
  { value: "inline-flex", label: "Inline flex" },
  { value: "grid", label: "Grid" },
  { value: "inline-block", label: "Inline block" },
  { value: "none", label: "Hidden" },
];

const WEIGHTS: Option<string>[] = [
  { value: "300", label: "Light" },
  { value: "400", label: "Regular" },
  { value: "500", label: "Medium" },
  { value: "600", label: "Semibold" },
  { value: "700", label: "Bold" },
];

/** Live DOM + React Component hierarchy rendered inside DesignLayersSection. */
export function ProjectLayersTree({
  layers,
  selectedSelector,
  onSelect,
  onFocusArtboard,
  onOpenHistory,
}: {
  layers: ProjectHostLayer[];
  selectedSelector?: string;
  onSelect(selector: string): void;
  onFocusArtboard?(selector: string): void;
  onOpenHistory?(): void;
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());

  const toggle = (sel: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(sel)) next.delete(sel);
      else next.add(sel);
      return next;
    });

  const renderNode = (node: ProjectHostLayer, depth: number) => {
    const hasKids = node.children.length > 0;
    // Collapse deeper subtrees (>2) by default unless explicitly toggled
    const defaultClosed = depth >= 2 && !node.isArtboard;
    const isClosed = defaultClosed ? !collapsed.has("open:" + node.selector) : collapsed.has(node.selector);
    const flip = () => toggle(defaultClosed ? "open:" + node.selector : node.selector);
    const active = selectedSelector === node.selector;

    return (
      <div key={node.selector + ":" + depth} className="design-project-layer-group">
        <div
          className={
            "design-project-layer-row" +
            (active ? " is-selected" : "") +
            (node.isArtboard ? " is-artboard" : "")
          }
          style={{ paddingLeft: 8 + depth * 12 }}
        >
          {hasKids ? (
            <button
              type="button"
              className="design-project-layer-twisty"
              aria-label={isClosed ? "Expand layer" : "Collapse layer"}
              onClick={(e) => {
                e.stopPropagation();
                flip();
              }}
            >
              {isClosed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
            </button>
          ) : (
            <span className="design-project-layer-spacer" />
          )}
          <button
            type="button"
            className="design-project-layer-pick"
            onClick={() => (node.isArtboard && onFocusArtboard ? onFocusArtboard(node.selector) : onSelect(node.selector))}
            title={node.selector}
          >
            {node.isArtboard ? <Frame size={12} /> : <span className="design-project-layer-tag">{node.component ? "◇" : node.tag}</span>}
            <span className="design-project-layer-name">{node.label}</span>
          </button>
        </div>
        {hasKids && !isClosed && node.children.map((child) => renderNode(child, depth + 1))}
      </div>
    );
  };

  return (
    <div className="design-project-layers" role="tree" aria-label="Layers">
      <div className="design-project-layers-head">
        <span>Layers</span>
        {onOpenHistory && (
          <button type="button" className="design-icon-button" title="Version history" aria-label="Version history" onClick={onOpenHistory}>
            <History size={13} />
          </button>
        )}
      </div>
      <div className="design-project-layers-body">
        {layers.length ? (
          layers.map((n) => renderNode(n, 0))
        ) : (
          <p className="design-empty-note">Waiting for page elements…</p>
        )}
      </div>
    </div>
  );
}

/** Right-side Properties tab for live project elements and page overview. */
export function ProjectPropertiesTab({
  snapshot,
  element,
  currentPage,
  editable,
  busy,
  onPreviewStyle,
  onCommitStyle,
  onResetElement,
  onPreviewText,
  onCommitText,
  onFocusArtboard,
  onOpenTweaks,
  onOpenCode,
  onSwitchInteract,
  onAskAgent,
}: {
  snapshot: ProjectHostSnapshot | null;
  element: ProjectHostElement | null;
  currentPage: string;
  editable: boolean;
  busy: boolean;
  onPreviewStyle(selector: string, styles: Record<string, string>): void;
  onCommitStyle(selector: string, styles: Record<string, string>, label?: string): Promise<void>;
  onResetElement(selector: string, label?: string): Promise<void>;
  onPreviewText(selector: string, text: string): void;
  onCommitText(element: ProjectHostElement, newText: string): Promise<{ appliedToSource: boolean }>;
  onFocusArtboard(artboard: ProjectArtboardInfo): void;
  onOpenTweaks(): void;
  onOpenCode(): void;
  onSwitchInteract(): void;
  onAskAgent?(prompt: string): void;
}) {
  const [sides, setSides] = useState(false);
  const [textDraft, setTextDraft] = useState("");
  const [dynamicNotice, setDynamicNotice] = useState<string | null>(null);

  useEffect(() => {
    setTextDraft(element?.text ?? "");
    setDynamicNotice(null);
  }, [element?.selector, element?.text]);

  const colorVars = useMemo(
    () => (snapshot?.cssVars ?? []).filter((v) => v.isColor && toHex(v.computed)),
    [snapshot?.cssVars],
  );

  if (!element) {
    const artboards = snapshot?.artboards ?? [];
    return (
      <div className="design-tab-body design-project-overview">
        <Section title="Deliverable">
          <div className="design-project-overview-meta">
            <strong>{currentPage ? currentPage.replace(/\.html?$/i, "") : "No page yet"}</strong>
            <span>{currentPage || "Waiting for HTML entry"}</span>
          </div>
          <div className="design-project-quick-actions">
            <button type="button" onClick={onSwitchInteract}>
              <Play size={13} /> Interact
            </button>
            <button type="button" onClick={onOpenTweaks}>
              <SlidersHorizontal size={13} /> Tweaks
            </button>
            <button type="button" onClick={onOpenCode}>
              <Code size={13} /> Files &amp; Code
            </button>
          </div>
        </Section>

        {artboards.length > 0 && (
          <Section title={`Artboards (${artboards.length})`}>
            <div className="design-project-artboard-list">
              {artboards.map((ab) => (
                <button
                  key={ab.id}
                  type="button"
                  className="design-project-artboard-row"
                  onClick={() => onFocusArtboard(ab)}
                >
                  <Frame size={13} />
                  <span className="design-project-artboard-name">{ab.label}</span>
                  <small>{ab.width} × {ab.height}</small>
                </button>
              ))}
            </div>
          </Section>
        )}

        {colorVars.length > 0 && (
          <Section
            title="Theme tokens"
            action={
              <button type="button" className="iv-link-btn" onClick={onOpenTweaks}>
                Edit
              </button>
            }
          >
            <div className="iv-tokens" role="group" aria-label="Theme color tokens">
              {colorVars.slice(0, 14).map((t) => (
                <button
                  key={t.name}
                  type="button"
                  className="iv-token"
                  title={`${t.name}: ${t.value}`}
                  style={{ background: t.computed }}
                  onClick={onOpenTweaks}
                />
              ))}
            </div>
          </Section>
        )}

        <div className="design-inspector-empty">
          <strong>Click any element to edit</strong>
          <span>Select in the canvas or layer list to inspect styles, tweak colors, edit copy or attach it to chat.</span>
        </div>
      </div>
    );
  }

  const canEdit = editable && !busy;
  const own = (p: string) => element.overrideStyles[p] ?? "";
  const computed = (p: string) => element.computedStyles[p] ?? "";
  const val = (p: string) => own(p) || computed(p) || "";
  const hasOverrides = Object.keys(element.overrideStyles).length > 0;

  const applyStyle = (styles: Record<string, string>) => {
    if (!canEdit) return;
    onPreviewStyle(element.selector, styles);
    void onCommitStyle(element.selector, styles, element.label);
  };

  const resetProp = (prop: string, label: string) =>
    own(prop) ? (
      <button
        type="button"
        className="iv-reset"
        aria-label={`Reset ${label}`}
        title="Remove manual override"
        disabled={!canEdit}
        onClick={() => applyStyle({ [prop]: "" })}
      >
        ↺
      </button>
    ) : null;

  const field = (
    property: string,
    opts: { unit?: string; prefix?: string; format?: (v: string) => string; parse?: (v: string) => string; label?: string } = {},
  ) => {
    const shown = opts.format ? opts.format(own(property)) : own(property);
    const fallback = computed(property);
    const placeholder = (opts.format ? opts.format(fallback) : fallback) || "Auto";
    return (
      <label className="iv-in" data-source={own(property) ? "local" : "computed"}>
        {opts.prefix && <span className="iv-prefix">{opts.prefix}</span>}
        <input
          key={`${element.selector}:${property}:${shown}`}
          aria-label={`Element ${opts.label ?? property}`}
          defaultValue={shown}
          placeholder={placeholder}
          disabled={!canEdit}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !isImeComposing(e)) e.currentTarget.blur();
          }}
          onBlur={(e) => {
            const next = e.target.value.trim();
            if (next === shown) return;
            applyStyle({ [property]: next ? (opts.parse ?? withUnit)(next) : "" });
          }}
        />
        {opts.unit && <span className="iv-unit">{opts.unit}</span>}
        {resetProp(property, opts.label ?? property)}
      </label>
    );
  };

  const colorRow = (property: string, label: string, emptyText = "Auto") => {
    const rawOwn = own(property);
    const shownHex = toHex(rawOwn.startsWith("var(") ? computed(property) : val(property)) ?? "#000000";
    const fallback = computed(property);
    return (
      <div className="iv-color">
        <label className="iv-in" data-source={rawOwn ? "local" : "computed"}>
          <ColorSwatch
            label={`${label} color picker`}
            value={shownHex}
            disabled={!canEdit}
            onCommit={(hex) => applyStyle({ [property]: hex })}
          />
          <input
            key={`${element.selector}:${property}:${rawOwn}`}
            aria-label={`Element ${property}`}
            defaultValue={rawOwn}
            placeholder={!fallback || fallback === "rgba(0, 0, 0, 0)" ? emptyText : fallback}
            disabled={!canEdit}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !isImeComposing(e)) e.currentTarget.blur();
            }}
            onBlur={(e) => {
              const next = e.target.value.trim();
              if (next !== rawOwn) applyStyle({ [property]: next });
            }}
          />
          {resetProp(property, label)}
        </label>
        {colorVars.length > 0 && (
          <div className="iv-tokens" role="group" aria-label={`${label} tokens`}>
            {colorVars.slice(0, 10).map((t) => (
              <button
                key={t.name}
                type="button"
                className="iv-token"
                aria-label={`Use ${t.name}`}
                aria-pressed={rawOwn === `var(${t.name})`}
                title={`${t.name}: ${t.value}`}
                disabled={!canEdit}
                style={{ background: t.computed }}
                onClick={() => applyStyle({ [property]: `var(${t.name})` })}
              />
            ))}
          </div>
        )}
      </div>
    );
  };

  const display = val("display") || "block";
  const isFlex = display.includes("flex");
  const direction = (val("flex-direction") || "row").startsWith("column") ? "column" : "row";

  return (
    <div className="design-tab-body iv-body">
      <Section
        title={element.label}
        action={
          hasOverrides ? (
            <button
              type="button"
              className="iv-link-btn"
              disabled={!canEdit}
              onClick={() => void onResetElement(element.selector, element.label)}
              title="Reset all style overrides on this element"
            >
              Reset
            </button>
          ) : null
        }
      >
        <div className="design-project-element-meta">
          {element.screenLabel && <span>{element.screenLabel}</span>}
          {element.components.length > 0 && <span>{element.components.join(" › ")}</span>}
          <code>&lt;{element.tag}&gt;</code>
        </div>
      </Section>

      {element.textEditable && (
        <Section title="Copy">
          <div className="design-project-copy-box">
            <input
              type="text"
              className="design-project-copy-input"
              aria-label="Element text"
              value={textDraft}
              disabled={!canEdit}
              onChange={(e) => {
                setTextDraft(e.target.value);
                onPreviewText(element.selector, e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !isImeComposing(e)) e.currentTarget.blur();
              }}
              onBlur={async () => {
                if (textDraft === element.text) return;
                const res = await onCommitText(element, textDraft);
                if (!res.appliedToSource) setDynamicNotice(textDraft);
                else setDynamicNotice(null);
              }}
            />
            {dynamicNotice !== null && onAskAgent && (
              <div className="design-project-dynamic-note">
                <span>Computed by JSX expression — previewed live.</span>
                <button
                  type="button"
                  onClick={() => {
                    onAskAgent(`Change the text of ${element.label} to ${JSON.stringify(dynamicNotice)}.`);
                    setDynamicNotice(null);
                  }}
                >
                  Update in JSX with Agent ↗
                </button>
              </div>
            )}
          </div>
        </Section>
      )}

      <Section title="Layout">
        <Row label="Display">
          <Dropdown
            label="Display"
            value={DISPLAY_OPTIONS.some((o) => o.value === display) ? display : "block"}
            options={DISPLAY_OPTIONS}
            disabled={!canEdit}
            onChange={(v) => applyStyle({ display: v })}
          />
        </Row>
        <Row label="Size">
          <div className="iv-pair">
            {field("width", { prefix: "W", format: px, label: "width" })}
            {field("height", { prefix: "H", format: px, label: "height" })}
          </div>
        </Row>
        {isFlex && (
          <>
            <Row label="Direction">
              <Icons
                label="Flex direction"
                value={direction}
                disabled={!canEdit}
                options={[
                  { value: "row", title: "Horizontal", icon: icon.row },
                  { value: "column", title: "Vertical", icon: icon.column },
                ]}
                onChange={(v) => applyStyle({ "flex-direction": v })}
              />
            </Row>
            <Row label="Gap">{field("gap", { unit: "px", format: px, label: "gap" })}</Row>
          </>
        )}
        <Row label="Padding">
          <div className="iv-pair">
            {!sides ? (
              <>
                {field("padding-left", { prefix: "X", format: px, label: "horizontal padding" })}
                {field("padding-top", { prefix: "Y", format: px, label: "vertical padding" })}
              </>
            ) : (
              <>
                {field("padding-top", { prefix: "T", format: px })}
                {field("padding-right", { prefix: "R", format: px })}
                {field("padding-bottom", { prefix: "B", format: px })}
                {field("padding-left", { prefix: "L", format: px })}
              </>
            )}
            <button
              type="button"
              className="iv-icon-toggle"
              aria-pressed={sides}
              title="Individual padding sides"
              onClick={() => setSides((s) => !s)}
            >
              ⊞
            </button>
          </div>
        </Row>
      </Section>

      <Section title="Typography">
        <Row label="Size / Wt">
          <div className="iv-pair">
            {field("font-size", { unit: "px", format: px, label: "font size" })}
            <Dropdown
              label="Font weight"
              value={WEIGHTS.some((w) => w.value === val("font-weight")) ? val("font-weight") : "400"}
              options={WEIGHTS}
              disabled={!canEdit}
              onChange={(v) => applyStyle({ "font-weight": v })}
            />
          </div>
        </Row>
        <Row label="Line / Let">
          <div className="iv-pair">
            {field("line-height", { prefix: "LH", parse: (v) => v, label: "line height" })}
            {field("letter-spacing", { prefix: "LS", label: "letter spacing" })}
          </div>
        </Row>
        <Row label="Align">
          <Icons
            label="Text align"
            value={["left", "center", "right"].includes(val("text-align")) ? val("text-align") : "left"}
            disabled={!canEdit}
            options={[
              { value: "left", title: "Align left", icon: icon.textLeft },
              { value: "center", title: "Align center", icon: icon.textCenter },
              { value: "right", title: "Align right", icon: icon.textRight },
            ]}
            onChange={(v) => applyStyle({ "text-align": v })}
          />
        </Row>
        <Row label="Color">{colorRow("color", "Text")}</Row>
      </Section>

      <Section title="Appearance">
        <Row label="Fill">{colorRow("background-color", "Background", "Transparent")}</Row>
        <Row label="Radius & Op">
          <div className="iv-pair">
            {field("border-radius", { prefix: "R", format: px, label: "corner radius" })}
            {field("opacity", { prefix: "Op", parse: (v) => v, label: "opacity" })}
          </div>
        </Row>
        <Row label="Border">{colorRow("border-color", "Border", "None")}</Row>
      </Section>
    </div>
  );
}

/** Right-side Tweaks tab: Claude-Design EDITMODE levers + :root CSS custom properties. */
export function ProjectTweaksTab({
  snapshot,
  editable,
  busy,
  onPreviewTweaks,
  onSaveTweaks,
}: {
  snapshot: ProjectHostSnapshot | null;
  editable: boolean;
  busy: boolean;
  onPreviewTweaks(editModeValues: Record<string, unknown>, cssVars: Record<string, string>): void;
  onSaveTweaks(editModeValues: Record<string, unknown>, cssVars: Record<string, string>): Promise<void>;
}) {
  const baseEdit = snapshot?.editMode.values ?? {};
  const baseVars = snapshot?.cssVars ?? [];
  const [editDraft, setEditDraft] = useState<Record<string, unknown>>({});
  const [varDraft, setVarDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const dirty = Object.keys(editDraft).length > 0 || Object.keys(varDraft).length > 0;
  const canEdit = editable && !busy && !saving;

  const setEditVal = (key: string, val: unknown) => {
    const next = { ...editDraft, [key]: val };
    if (JSON.stringify(baseEdit[key]) === JSON.stringify(val)) delete next[key];
    setEditDraft(next);
    onPreviewTweaks({ ...baseEdit, ...next }, varDraft);
  };

  const setCssVar = (name: string, val: string) => {
    const orig = baseVars.find((v) => v.name === name)?.value ?? "";
    const next = { ...varDraft, [name]: val };
    if (orig === val) delete next[name];
    setVarDraft(next);
    onPreviewTweaks({ ...baseEdit, ...editDraft }, next);
  };

  const reset = () => {
    const revertVars = Object.fromEntries(baseVars.map((v) => [v.name, v.value]));
    setEditDraft({});
    setVarDraft({});
    onPreviewTweaks(baseEdit, revertVars);
  };

  const save = async () => {
    if (!dirty || !canEdit) return;
    setSaving(true);
    try {
      await onSaveTweaks(editDraft, varDraft);
      setEditDraft({});
      setVarDraft({});
    } finally {
      setSaving(false);
    }
  };

  const editEntries = Object.entries(baseEdit);
  const colorVars = baseVars.filter((v) => v.isColor);
  const metricVars = baseVars.filter((v) => !v.isColor);

  if (!editEntries.length && !baseVars.length) {
    return (
      <div className="design-tweaks-empty">
        <strong>No tweaks defined yet</strong>
        <span>Ask the agent to make colors, density or layout variants tweakable, or edit any element directly in Properties.</span>
      </div>
    );
  }

  return (
    <div className="design-tab-body design-tweaks-tab">
      <p className="design-tweaks-caption">Adjust live in the preview, then save back to project files.</p>
      <div className="design-tweaks-controls">
        {editEntries.length > 0 && (
          <section>
            <h3>Interactive Tweaks</h3>
            {editEntries.map(([key, baseVal]) => {
              const current = Object.prototype.hasOwnProperty.call(editDraft, key) ? editDraft[key] : baseVal;
              if (typeof baseVal === "boolean") {
                return (
                  <div className="design-tweak-row" key={key}>
                    <label>{key}</label>
                    <input
                      aria-label={key}
                      type="checkbox"
                      role="switch"
                      disabled={!canEdit}
                      checked={Boolean(current)}
                      onChange={(e) => setEditVal(key, e.target.checked)}
                    />
                  </div>
                );
              }
              if (typeof baseVal === "number") {
                return (
                  <div className="design-tweak-row" key={key}>
                    <label>{key}</label>
                    <div className="design-tweak-number">
                      <input
                        aria-label={key}
                        type="number"
                        disabled={!canEdit}
                        value={typeof current === "number" ? current : 0}
                        onChange={(e) => Number.isFinite(e.target.valueAsNumber) && setEditVal(key, e.target.valueAsNumber)}
                      />
                    </div>
                  </div>
                );
              }
              const strVal = String(current ?? "");
              const hex = toHex(strVal);
              return (
                <div className="design-tweak-row" key={key}>
                  <label>{key}</label>
                  <div className="design-tweak-text">
                    {hex && (
                      <ColorSwatch
                        label={`${key} color`}
                        value={hex}
                        disabled={!canEdit}
                        onCommit={(c) => setEditVal(key, c)}
                      />
                    )}
                    <input
                      aria-label={key}
                      type="text"
                      disabled={!canEdit}
                      value={strVal}
                      onChange={(e) => setEditVal(key, e.target.value)}
                    />
                  </div>
                </div>
              );
            })}
          </section>
        )}

        {colorVars.length > 0 && (
          <section>
            <h3>Theme Colors</h3>
            {colorVars.map((v) => {
              const shown = varDraft[v.name] ?? v.value;
              const hex = toHex(varDraft[v.name] ?? v.computed) ?? "#000000";
              return (
                <div className="design-tweak-row" key={v.name}>
                  <label title={v.name}>{v.name.replace(/^--/, "")}</label>
                  <div className="design-tweak-text">
                    <ColorSwatch
                      label={`${v.name} color`}
                      value={hex}
                      disabled={!canEdit}
                      onCommit={(c) => setCssVar(v.name, c)}
                    />
                    <input
                      aria-label={v.name}
                      type="text"
                      disabled={!canEdit}
                      value={shown}
                      onChange={(e) => setCssVar(v.name, e.target.value)}
                    />
                  </div>
                </div>
              );
            })}
          </section>
        )}

        {metricVars.length > 0 && (
          <section>
            <h3>Design Tokens</h3>
            {metricVars.slice(0, 24).map((v) => {
              const shown = varDraft[v.name] ?? v.value;
              return (
                <div className="design-tweak-row" key={v.name}>
                  <label title={v.name}>{v.name.replace(/^--/, "")}</label>
                  <div className="design-tweak-text">
                    <input
                      aria-label={v.name}
                      type="text"
                      disabled={!canEdit}
                      value={shown}
                      onChange={(e) => setCssVar(v.name, e.target.value)}
                    />
                  </div>
                </div>
              );
            })}
          </section>
        )}
      </div>
      <div className="design-tweaks-actions">
        <button type="button" disabled={!dirty || saving} onClick={reset}>
          Reset
        </button>
        <button type="button" disabled={!canEdit || !dirty} onClick={() => void save()}>
          {saving ? "Saving…" : "Save changes"}
        </button>
      </div>
    </div>
  );
}

/** Right-side Code tab: inspect and edit any file in the project folder cleanly. */
export function ProjectCodeTab({
  sessionId,
  documentId,
  files,
  defaultPath,
  revision,
  editable,
  onSaved,
}: {
  sessionId: string;
  documentId: string;
  files: { path: string; size: number }[];
  defaultPath: string;
  revision?: number;
  editable: boolean;
  onSaved(): void;
}) {
  const [selected, setSelected] = useState(defaultPath);
  const [baseText, setBaseText] = useState("");
  const [draft, setDraft] = useState("");
  const [binary, setBinary] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const activeFile = files.some((f) => f.path === selected) ? selected : defaultPath || files[0]?.path || "";

  useEffect(() => {
    if (!activeFile) return;
    let alive = true;
    setLoading(true);
    setError("");
    window.electron.design
      .projectReadFile({ sessionId, documentId, path: activeFile, revision })
      .then((res) => {
        if (!alive) return;
        setBinary(res.binary);
        setBaseText(res.content);
        setDraft(res.content);
      })
      .catch((err) => alive && setError(err instanceof Error ? err.message : String(err)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [sessionId, documentId, activeFile, revision]);

  const dirty = !binary && draft !== baseText;
  const canSave = editable && !revision && dirty && !saving;

  const save = async () => {
    if (!canSave || !activeFile) return;
    setSaving(true);
    setError("");
    try {
      await window.electron.design.projectWriteFile({
        sessionId,
        documentId,
        path: activeFile,
        content: draft,
      });
      setBaseText(draft);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  if (!files.length) {
    return (
      <div className="design-inspector-empty">
        <strong>No files yet</strong>
        <span>Project files appear here as soon as the agent writes them.</span>
      </div>
    );
  }

  return (
    <div className="design-project-code-tab">
      <div className="design-project-code-bar">
        <FileText size={13} />
        <select
          aria-label="Project file"
          value={activeFile}
          onChange={(e) => setSelected(e.target.value)}
        >
          {files.map((f) => (
            <option key={f.path} value={f.path}>
              {f.path} ({f.size < 1024 ? `${f.size} B` : `${(f.size / 1024).toFixed(1)} KB`})
            </option>
          ))}
        </select>
      </div>
      {error && <p className="design-tweaks-error" role="alert">{error}</p>}
      {loading ? (
        <p className="design-empty-note">Loading {activeFile}…</p>
      ) : binary ? (
        <div className="design-inspector-empty">
          <strong>Binary asset</strong>
          <span>{activeFile} cannot be edited as plain text.</span>
        </div>
      ) : (
        <>
          <textarea
            className="design-project-code-editor"
            aria-label={`Source code of ${activeFile}`}
            spellCheck={false}
            value={draft}
            readOnly={!editable || !!revision}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
                e.preventDefault();
                void save();
              }
            }}
          />
          <div className="design-tweaks-actions">
            <button type="button" disabled={!dirty || saving} onClick={() => setDraft(baseText)}>
              Revert
            </button>
            <button type="button" disabled={!canSave} onClick={() => void save()}>
              {saving ? "Saving…" : "Save file"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function SelectionFormPopover({
  label,
  face,
  children,
  disabled,
}: {
  label: string;
  face: ReactNode;
  children: ReactNode;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: 0, top: 0 });
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = trigger.current?.getBoundingClientRect();
      const p = popup.current;
      if (!r || !p) return;
      setPosition({
        left: Math.max(8, Math.min(window.innerWidth - p.offsetWidth - 8, r.left)),
        top: r.bottom + p.offsetHeight + 6 < window.innerHeight ? r.bottom + 6 : Math.max(8, r.top - p.offsetHeight - 6),
      });
    };
    place();
    popup.current?.querySelector<HTMLElement>("input,button,select")?.focus();
    const outside = (e: PointerEvent) => {
      if (popup.current?.contains(e.target as Node) || trigger.current?.contains(e.target as Node)) return;
      if (document.activeElement instanceof HTMLElement && popup.current?.contains(document.activeElement)) {
        document.activeElement.blur();
      }
      setOpen(false);
    };
    const scroll = (e: Event) => {
      if (!popup.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", scroll, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", scroll, true);
    };
  }, [open]);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="design-selection-chip"
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        {face}
        <ChevronDown size={12} />
      </button>
      {open &&
        createPortal(
          <div
            ref={popup}
            role="dialog"
            aria-label={label}
            className="design-surface design-selection-popover"
            data-canvas-ui
            style={position}
            onPointerDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Escape" && !isImeComposing(e)) {
                e.preventDefault();
                setOpen(false);
                trigger.current?.focus();
              }
            }}
          >
            <strong>{label}</strong>
            {children}
          </div>,
          document.body,
        )}
    </>
  );
}

function SelectionValueField({
  label,
  value,
  disabled,
  onCommit,
}: {
  label: string;
  value: string;
  disabled: boolean;
  onCommit(value: string): void;
}) {
  const [draft, setDraft] = useState(value);
  const canceled = useRef(false);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (!canceled.current && draft.trim() !== value) onCommit(draft.trim());
    canceled.current = false;
  };
  return (
    <label className="design-selection-field">
      <span>{label}</span>
      <input
        aria-label={label}
        value={draft}
        disabled={disabled}
        onChange={(e) => {
          canceled.current = false;
          setDraft(e.target.value);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (isImeComposing(e)) return;
          if (e.key === "Escape") {
            canceled.current = true;
            setDraft(value);
          }
          if (e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
      />
    </label>
  );
}

const visiblePaint = (v: string) => !!v && !["none", "transparent", "rgba(0, 0, 0, 0)"].includes(v);

/**
 * Floating selection toolbar matching SelectionTools.tsx 1:1 (typography, color,
 * bold/italic/underline/align, surface fill/border/radius, edit text, comment, properties).
 */
export function ProjectSelectionTools({
  element,
  cssVars,
  editable,
  onPreviewStyle,
  onCommitStyle,
  onEditText,
  onComment,
  onProperties,
}: {
  element: ProjectHostElement;
  cssVars: ProjectCssVar[];
  editable: boolean;
  onPreviewStyle(selector: string, styles: Record<string, string>): void;
  onCommitStyle(selector: string, styles: Record<string, string>, label?: string): Promise<void>;
  onEditText?(): void;
  onComment(): void;
  onProperties(): void;
}) {
  const value = (prop: string) => element.overrideStyles[prop] || element.computedStyles[prop] || "";
  const tokenColors = useMemo(
    () => cssVars.filter((t) => t.isColor && toHex(t.computed)).map((t) => t.computed),
    [cssVars],
  );
  const tag = element.tag;
  const text = element.textEditable || (!!element.text && /^(p|h[1-6]|span|a|button|label|li|small|strong|em)$/.test(tag));
  const image = tag === "img";
  const vector = /^(svg|path|rect|circle|ellipse|polygon|polyline|line)$/.test(tag);
  const surface =
    !image &&
    !vector &&
    (!text ||
      tag === "button" ||
      visiblePaint(value("background-color")) ||
      parseFloat(value("border-top-width")) > 0);

  const change = (prop: string, v: string) => {
    if (!editable) return;
    const patch: Record<string, string> = {
      [prop]: v,
      ...(prop === "color" && v ? { "-webkit-text-fill-color": "currentColor" } : {}),
    };
    onPreviewStyle(element.selector, patch);
    void onCommitStyle(element.selector, patch, element.label);
  };

  const field = (p: string, label: string, unit = false) => (
    <SelectionValueField
      key={p}
      label={label}
      value={value(p)}
      disabled={!editable}
      onCommit={(v) => change(p, unit ? withUnit(v) : v)}
    />
  );

  const color = (p: string, label: string) => (
    <SelectionFormPopover
      label={label}
      face={<span className="design-selection-color" style={{ background: value(p) || "transparent" }} />}
      disabled={!editable}
    >
      <div className="design-selection-palette">
        {[
          ...new Set([
            value(p),
            ...tokenColors,
            "#ffffff",
            "#171717",
            "#6b7280",
            "#4f5bd5",
            "#ef4444",
            "#f59e0b",
            "#22c55e",
            "transparent",
          ]),
        ]
          .filter(Boolean)
          .map((c) => (
            <button
              key={c}
              type="button"
              aria-label={`${label}: ${c}`}
              title={c}
              disabled={!editable}
              onClick={() => change(p, c)}
            >
              <span style={{ background: c }} />
            </button>
          ))}
      </div>
      {field(p, label + " value")}
    </SelectionFormPopover>
  );

  const action = (label: string, glyph: ReactNode, run: () => void, pressed?: boolean, disabled = !editable) => (
    <DesignToolButton
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={run}
    >
      {glyph}
    </DesignToolButton>
  );

  const weight = value("font-weight");
  const bold = weight === "bold" || parseInt(weight, 10) >= 600;
  const underline = value("text-decoration-line").includes("underline");

  return (
    <div
      className="design-selection-tools"
      data-kind={image ? "image" : vector ? "vector" : surface ? "surface" : text ? "text" : "other"}
      onKeyDown={(e) => {
        const undo = (e.metaKey || e.ctrlKey) && ["z", "y"].includes(e.key.toLowerCase());
        if (e.key !== "Escape" && !undo) e.stopPropagation();
      }}
    >
      {text && (
        <div className="design-selection-group">
          <SelectionFormPopover
            label="Text style"
            disabled={!editable}
            face={
              <span>
                {Math.round(parseFloat(value("font-size"))) || "Text"}
                <span className="design-selection-weight">
                  {parseInt(weight, 10) >= 700 || weight === "bold" ? "Bold" : bold ? "Semibold" : "Regular"}
                </span>
              </span>
            }
          >
            {field("font-family", "Font family")}
            {field("font-size", "Font size", true)}
            {field("font-weight", "Font weight")}
            {field("line-height", "Line height")}
            {field("letter-spacing", "Letter spacing", true)}
          </SelectionFormPopover>
          {color("color", "Text color")}
          {!surface && (
            <>
              {action("Bold", <Bold size={16} />, () => change("font-weight", bold ? "400" : "700"), bold)}
              {action(
                "Italic",
                <Italic size={16} />,
                () => change("font-style", value("font-style") === "italic" ? "normal" : "italic"),
                value("font-style") === "italic",
              )}
              {action(
                "Underline",
                <span className="design-underline-icon" aria-hidden="true">
                  U
                </span>,
                () => {
                  const parts = value("text-decoration-line")
                    .split(/\s+/)
                    .filter((v) => v && v !== "none" && v !== "underline");
                  change("text-decoration-line", [...parts, ...(underline ? [] : ["underline"])].join(" ") || "none");
                },
                underline,
              )}
              <SelectionFormPopover
                label="Text alignment"
                face={
                  value("text-align") === "center"
                    ? icon.textCenter
                    : value("text-align") === "right"
                      ? icon.textRight
                      : icon.textLeft
                }
                disabled={!editable}
              >
                <div className="design-selection-align">
                  {["left", "center", "right", "justify"].map((align) => (
                    <button
                      type="button"
                      key={align}
                      aria-label={`Align ${align}`}
                      aria-pressed={value("text-align") === align}
                      disabled={!editable}
                      onClick={() => change("text-align", align)}
                    >
                      {align}
                    </button>
                  ))}
                </div>
              </SelectionFormPopover>
            </>
          )}
        </div>
      )}
      {surface && (
        <div className="design-selection-group">
          {color("background-color", "Fill")}
          <SelectionFormPopover
            label="Border"
            disabled={!editable}
            face={<span className="design-border-icon" aria-hidden="true" />}
          >
            {field("border-top-color", "Border color")}
            {field("border-top-width", "Border width", true)}
          </SelectionFormPopover>
          <SelectionFormPopover
            label="Corner radius"
            disabled={!editable}
            face={<span className="design-radius-icon" aria-hidden="true" />}
          >
            {field("border-radius", "Corner radius value", true)}
          </SelectionFormPopover>
        </div>
      )}
      <div className="design-selection-group">
        {element.textEditable && onEditText && action("Edit text", <Pencil size={16} />, onEditText)}
        {action("Comment", <MessageSquare size={16} />, onComment, undefined, !editable)}
        {action("Properties", <MoreVertical size={16} />, onProperties, undefined, false)}
      </div>
    </div>
  );
}
