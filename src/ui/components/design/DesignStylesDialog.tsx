import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Monitor, Smartphone, X } from "../icons";
import { BoardThumb } from "./BoardThumb";
import type { DesignSystemPack } from "../../../shared/design-system-pack";
import type { DesignStyleExample, DesignStyleExamples, DesignStylePlatform, DesignStyleSummary } from "../../../shared/design-types";

type Tab = "featured" | "all" | "project" | "templates";
type Template = { id: string; name: string; summary: string; html: string };
const SERIF = '"New York", Georgia, "Songti SC", serif';
const PLATFORMS = [
  ["web", "Web", Monitor],
  ["mobile", "Mobile", Smartphone],
] as const;

// The examples never change while the app runs, and carry the bundled fonts: fetched once.
let examplesRequest: Promise<DesignStyleExamples | null> | null = null;
function loadStyleExamples(): Promise<DesignStyleExamples | null> {
  examplesRequest ??= (window.electron.design?.styleExamples?.() ?? Promise.resolve(null)).catch(() => null);
  void examplesRequest.then((examples) => {
    // A failed call is tried again the next time the picker opens.
    if (!examples) examplesRequest = null;
  });
  return examplesRequest;
}
// Web or Mobile, as last looked at; the picker reopens on it.
let lastPlatform: DesignStylePlatform = "web";

const packs = new WeakMap<DesignStyleExamples, Map<string, DesignSystemPack>>();
/** What a style's example loads: its fonts and tokens, and the shared component classes. */
function examplePack(examples: DesignStyleExamples, styleId: string): DesignSystemPack | null {
  const style = examples.styles[styleId];
  if (!style) return null;
  let byStyle = packs.get(examples);
  if (!byStyle) packs.set(examples, (byStyle = new Map()));
  let pack = byStyle.get(styleId);
  if (!pack) {
    const css = [...style.fonts.map((family) => examples.fonts[family] ?? ""), style.tokens, examples.base].filter(Boolean).join("\n");
    pack = { id: styleId, name: "", css, components: {}, assets: {}, fonts: style.fonts, signature: `example-${styleId}` };
    byStyle.set(styleId, pack);
  }
  return pack;
}

/**
 * Choose a style guide for a design: built-in styles and the project's own
 * DESIGN.md. The guide goes to the agent with the next request and applies
 * to new boards.
 */
export function DesignStylesDialog({
  sessionId,
  cwd,
  value,
  templateValue,
  onPick,
  onPickTemplate,
  onClose,
}: {
  sessionId: string;
  cwd?: string | null;
  value?: string;
  /** The project template new boards start from, if any. */
  templateValue?: string;
  onPick(style: DesignStyleSummary | null): void;
  onPickTemplate?(template: Template | null): void;
  onClose(): void;
}) {
  const [styles, setStyles] = useState<DesignStyleSummary[] | null>(null);
  const [examples, setExamples] = useState<DesignStyleExamples | null>(null);
  const [platform, setPlatformState] = useState<DesignStylePlatform>(lastPlatform);
  const setPlatform = (next: DesignStylePlatform) => {
    lastPlatform = next;
    setPlatformState(next);
  };
  // Null until the project's templates are read, so the empty hint never shows over templates still loading.
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [tab, setTab] = useState<Tab>("featured");
  const [picked, setPicked] = useState<string | undefined>(value);
  const [pickedTemplate, setPickedTemplate] = useState<string | undefined>(templateValue);
  useEffect(() => {
    let alive = true;
    void window.electron.design
      ?.styles({ sessionId, cwd: cwd ?? undefined })
      .then((rows) => alive && setStyles(rows))
      .catch(() => alive && setStyles([]));
    void loadStyleExamples().then((loaded) => alive && setExamples(loaded));
    void (window.electron.design?.templates({ sessionId, cwd: cwd ?? undefined }) ?? Promise.resolve([]))
      .then((rows) => alive && setTemplates(rows))
      .catch(() => alive && setTemplates([]));
    return () => {
      alive = false;
    };
  }, [sessionId, cwd]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const shown = useMemo(
    () =>
      (styles ?? []).filter((s) =>
        tab === "featured" ? s.featured : tab === "project" ? s.source === "project" : s.source === "builtin",
      ),
    [styles, tab],
  );
  // The first style on show is previewed until another is picked; nothing applies before "Use".
  const choice = styles?.find((s) => s.id === picked) ?? shown[0] ?? null;
  const templateChoice = templates?.find((t) => t.id === pickedTemplate) ?? null;
  const onTemplates = tab === "templates";

  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-[color-mix(in_srgb,var(--text-primary)_26%,transparent)] p-6" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Choose a style"
        data-design-styles
        onMouseDown={(e) => e.stopPropagation()}
        className="flex h-[720px] max-h-full w-[1160px] max-w-full flex-col overflow-hidden rounded-[18px] bg-[var(--popover-bg,var(--bg-primary))] shadow-[0_30px_80px_rgba(20,24,40,0.25),0_0_0_1px_color-mix(in_srgb,var(--text-primary)_8%,transparent)]"
      >
        <div className="flex h-14 flex-shrink-0 items-center gap-3 border-b border-[var(--border)] pl-5 pr-3">
          <span className="text-[15px] font-semibold text-[var(--text-primary)]">Choose a style</span>
          <span className="flex-1" />
          <div role="tablist" className="flex gap-0.5 rounded-[10px] bg-[var(--sidebar-item-hover)] p-[3px]">
            {(
              [
                ["featured", "Featured"],
                ["all", "Styles"],
                ["project", "From this project"],
                ...(onPickTemplate ? ([["templates", "Templates"]] as const) : []),
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                role="tab"
                aria-selected={tab === id}
                onClick={() => setTab(id)}
                className={`h-7 rounded-[8px] px-3 text-[12.5px] ${
                  tab === id ? "bg-[var(--bg-primary)] text-[var(--text-primary)] shadow-[0_0_0_1px_var(--border)]" : "text-[var(--text-muted)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <span className="flex flex-1 justify-end">
            {onTemplates || tab === "project" ? null : (
              <span role="group" aria-label="Example platform" className="flex gap-0.5 rounded-[10px] bg-[var(--sidebar-item-hover)] p-[3px]">
                {PLATFORMS.map(([id, label, Icon]) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={platform === id}
                    data-style-platform={id}
                    onClick={() => setPlatform(id)}
                    className={`inline-flex h-7 items-center gap-1.5 rounded-[8px] px-2.5 text-[12.5px] ${
                      platform === id ? "bg-[var(--bg-primary)] text-[var(--text-primary)] shadow-[0_0_0_1px_var(--border)]" : "text-[var(--text-muted)]"
                    }`}
                  >
                    <Icon className="h-[14px] w-[14px]" strokeWidth={1.6} />
                    {label}
                  </button>
                ))}
              </span>
            )}
          </span>
          <button type="button" aria-label="Close" onClick={onClose} className="inline-flex h-7 w-7 items-center justify-center rounded-[8px] text-[var(--text-muted)] hover:bg-[var(--sidebar-item-hover)]">
            <X className="h-4 w-4" />
          </button>
        </div>
        {onTemplates ? (
          <div className="grid min-h-0 flex-1 grid-cols-1 content-start gap-5 overflow-y-auto p-5 sm:grid-cols-2 lg:grid-cols-3">
            {templates === null ? null : templates.length === 0 ? (
              <p className="col-span-full text-[13px] leading-relaxed text-[var(--text-muted)]" data-templates-empty>
                Add HTML files to your project’s design-system/templates/ folder.
              </p>
            ) : (
              templates.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setPickedTemplate(t.id)}
                  aria-pressed={t.id === pickedTemplate}
                  data-template-id={t.id}
                  className="flex flex-col gap-2 text-left outline-none"
                >
                  <span
                    className="block overflow-hidden rounded-[10px] bg-white"
                    style={{ boxShadow: t.id === pickedTemplate ? "0 0 0 2px var(--accent)" : "0 0 0 1px var(--border)" }}
                  >
                    <BoardThumb board={{ id: `template-${t.id}`, html: t.html, width: 1440, height: 900, contentRevision: 1 }} width={280} height={175} />
                  </span>
                  <span className="text-[12.5px] text-[var(--text-primary)]">{t.name}</span>
                  <span className="line-clamp-2 text-[11.5px] leading-snug text-[var(--text-muted)]">{t.summary}</span>
                </button>
              ))
            )}
          </div>
        ) : styles === null ? (
          <p className="min-h-0 flex-1 p-5 text-[13px] text-[var(--text-muted)]">Loading styles…</p>
        ) : shown.length === 0 ? (
          <p className="min-h-0 max-w-[52ch] flex-1 p-5 text-[13px] leading-relaxed text-[var(--text-muted)]">
            {tab === "project"
              ? "Add a DESIGN.md at the project's root (colors, type, components, tone) and pick it here, so new boards follow it."
              : "No styles here yet."}
          </p>
        ) : (
          <div className="flex min-h-0 flex-1">
            <div
              // Two web screens or three phones to a row beside the preview; as many as fit once the list has the dialog to itself.
              className={`grid w-[376px] flex-shrink-0 content-start overflow-y-auto p-5 max-[900px]:w-full ${
                platform === "mobile"
                  ? "grid-cols-3 gap-x-3 gap-y-4 max-[900px]:grid-cols-[repeat(auto-fill,104px)]"
                  : "grid-cols-2 gap-4 max-[900px]:grid-cols-[repeat(auto-fill,160px)]"
              }`}
            >
              {shown.map((style) => (
                <StyleCard
                  key={style.id}
                  style={style}
                  platform={platform}
                  examples={examples}
                  selected={style.id === choice?.id}
                  onSelect={() => setPicked(style.id)}
                />
              ))}
            </div>
            {choice ? <StyleDetail style={choice} platform={platform} examples={examples} /> : null}
          </div>
        )}
        <div className="flex min-h-[54px] flex-shrink-0 flex-wrap items-center justify-end gap-2.5 border-t border-[var(--border)] px-5 py-2 text-[12.5px] text-[var(--text-muted)]" data-style-footer>
          {onTemplates && templateValue ? (
            <button type="button" onClick={() => onPickTemplate?.(null)} className="h-[30px] rounded-[8px] px-3 text-[var(--text-secondary)] hover:bg-[var(--sidebar-item-hover)]">
              No template
            </button>
          ) : null}
          {!onTemplates && value ? (
            <button type="button" onClick={() => onPick(null)} className="h-[30px] rounded-[8px] px-3 text-[var(--text-secondary)] hover:bg-[var(--sidebar-item-hover)]">
              No style
            </button>
          ) : null}
          <button type="button" onClick={onClose} className="h-[30px] rounded-[8px] px-3 text-[var(--text-secondary)] hover:bg-[var(--sidebar-item-hover)]">
            Cancel
          </button>
          {onTemplates ? (
            <button
              type="button"
              disabled={!templateChoice}
              onClick={() => templateChoice && onPickTemplate?.(templateChoice)}
              className="h-[30px] rounded-[8px] bg-[var(--text-primary)] px-3.5 text-[var(--bg-primary)] disabled:opacity-40"
            >
              {templateChoice ? `Start from ${templateChoice.name}` : "Use template"}
            </button>
          ) : (
            <button
              type="button"
              disabled={!choice}
              onClick={() => choice && onPick(choice)}
              className="h-[30px] rounded-[8px] bg-[var(--text-primary)] px-3.5 text-[var(--bg-primary)] disabled:opacity-40"
            >
              {choice ? `Use ${choice.name}` : "Use style"}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** The example a style shows for a platform, with what it loads; null for the project's own guide. */
function exampleOf(examples: DesignStyleExamples | null, styleId: string, platform: DesignStylePlatform): { example: DesignStyleExample; pack: DesignSystemPack } | null {
  const example = examples?.styles[styleId]?.[platform];
  const pack = examples && example ? examplePack(examples, styleId) : null;
  return example && pack ? { example, pack } : null;
}

/** A style's example drawn to fit a box; a plain swatch for a style without one. */
function StylePreview({
  style,
  platform,
  examples,
  width,
  height,
}: {
  style: DesignStyleSummary;
  platform: DesignStylePlatform;
  examples: DesignStyleExamples | null;
  width: number;
  height: number;
}) {
  const shown = exampleOf(examples, style.id, platform);
  if (shown)
    return (
      <BoardThumb
        board={{ id: `style-${style.id}-${platform}`, html: shown.example.html, width: shown.example.width, height: shown.example.height, contentRevision: 1 }}
        width={width}
        height={height}
        system={shown.pack}
      />
    );
  const [bg, ink, accent] = style.palette.length ? style.palette : ["#ffffff", "#1d1d1f", "#6b6b6b"];
  return (
    <div className="flex flex-col justify-between p-2.5" style={{ width, height, background: bg, color: ink }}>
      <span style={{ fontFamily: style.serif ? SERIF : "inherit", fontSize: 16, lineHeight: 1.1 }}>{style.source === "project" ? "DESIGN.md" : style.name}</span>
      <span className="h-1.5 w-8 rounded-full" style={{ background: accent }} />
    </div>
  );
}

const WEB = { width: 1200, height: 760 };
const PHONE = { width: 390, height: 844 };

function StyleCard({
  style,
  platform,
  examples,
  selected,
  onSelect,
}: {
  style: DesignStyleSummary;
  platform: DesignStylePlatform;
  examples: DesignStyleExamples | null;
  selected: boolean;
  onSelect(): void;
}) {
  // The widths the list's columns are cut for.
  const width = platform === "mobile" ? 104 : 160;
  const frame = platform === "mobile" ? PHONE : WEB;
  const height = Math.round((width * frame.height) / frame.width);
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      data-style-id={style.id}
      className="flex min-w-0 flex-col gap-1.5 text-left outline-none focus-visible:[&>span:first-child]:ring-2 focus-visible:[&>span:first-child]:ring-[var(--accent)]"
    >
      <span
        className={`block overflow-hidden ${platform === "mobile" ? "rounded-[10px]" : "rounded-[6px]"}`}
        style={{ width, height, boxShadow: selected ? "0 0 0 2px var(--accent)" : "0 0 0 1px var(--border)" }}
      >
        <StylePreview style={style} platform={platform} examples={examples} width={width} height={height} />
      </span>
      <span className={`truncate text-[12.5px] ${selected ? "font-medium text-[var(--text-primary)]" : "text-[var(--text-secondary)]"}`}>{style.name}</span>
    </button>
  );
}

/**
 * The picked style, as large as the room allows: its example for the platform,
 * whole and centered. The project's own guide has no example screen, so it
 * says what it is under its swatch.
 */
function StyleDetail({ style, platform, examples }: { style: DesignStyleSummary; platform: DesignStylePlatform; examples: DesignStyleExamples | null }) {
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  useEffect(() => {
    if (!stage) return;
    // One pixel on every side stays free for the outline.
    const read = () => setRoom({ width: stage.clientWidth - 2, height: stage.clientHeight - 2 });
    read();
    const observer = new ResizeObserver(read);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [stage]);
  const shown = exampleOf(examples, style.id, platform);
  const phone = platform === "mobile" && !!shown;
  const frame = shown?.example ?? WEB;
  // Never larger than it was drawn: a small screen in a large room stays sharp.
  const scale = Math.min(room.width / frame.width, room.height / frame.height, 1);
  const width = Math.max(0, Math.floor(frame.width * scale));
  const height = Math.max(0, Math.floor(frame.height * scale));
  return (
    <div
      data-style-detail={style.id}
      data-style-detail-platform={platform}
      className="flex min-w-0 flex-1 flex-col gap-5 border-l border-[var(--border)] bg-[var(--sidebar-item-hover)] p-6 max-[900px]:hidden"
    >
      <div ref={setStage} className="flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden" data-style-stage>
        {width > 0 && height > 0 ? (
          <span
            className="block flex-shrink-0 overflow-hidden shadow-[0_0_0_1px_var(--border)]"
            style={{ width, height, borderRadius: phone ? Math.round(28 * scale) : 8 }}
          >
            <StylePreview style={style} platform={platform} examples={examples} width={width} height={height} />
          </span>
        ) : null}
      </div>
      {style.source === "project" ? (
        <div className="flex flex-shrink-0 flex-col gap-1" data-style-about>
          <span className="text-[15px] font-semibold text-[var(--text-primary)]">{style.name}</span>
          <span className="max-w-[64ch] text-[12.5px] leading-snug text-[var(--text-secondary)]">{style.description}</span>
        </div>
      ) : null}
    </div>
  );
}
