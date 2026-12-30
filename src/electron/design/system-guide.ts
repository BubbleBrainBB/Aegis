import { getDesignRepository, packForDesign } from "./service";
import { designStyleGuideFor, effectiveDesignStyle, PROJECT_DESIGN_SYSTEM, readDesignResource } from "./styles";
import { BUILTIN_TEMPLATES } from "./builtin-templates";
import { STYLE_EXAMPLES, STYLE_PLATFORMS, styleExampleFor, styleExampleId } from "./style-examples";
import { builtinStyleTokens, designSystemPack, NO_DESIGN_SYSTEM } from "./system-pack";
import { designSystemTokens, type DesignSystemPack } from "../../shared/design-system-pack";
import type { DesignDocument } from "../../shared/design-types";

/**
 * What the agent reads about the design system a design's boards load:
 * its guide, then what every board already has (stylesheet, tokens,
 * components with their props, assets and fonts), so the agent uses them
 * instead of re-creating them per board.
 */
const MAX_CSS_SHOWN = 24_000;

function designOf(sessionId: string, documentId?: string): DesignDocument | null {
  if (!documentId) return null;
  try {
    return getDesignRepository().read(sessionId, documentId);
  } catch {
    return null;
  }
}

/** Data URLs say nothing to the agent and cost a lot; show where they are. */
const elideData = (css: string) => css.replace(/url\(\s*(['"]?)data:[^)]*\1\s*\)/g, "url(…)");

function propsLine(props: Record<string, unknown> | null | undefined): string {
  if (!props) return "no props";
  const parts = Object.entries(props)
    .filter(([k]) => k !== "$preview")
    .map(([k, v]) => {
      const def = v as { type?: string; options?: unknown[]; default?: unknown };
      const kind = def.type === "enum" && Array.isArray(def.options) ? def.options.map(String).join("|") : def.type;
      return `${k}: ${kind}${def.default !== undefined && def.default !== "" ? ` = ${JSON.stringify(def.default)}` : ""}`;
    });
  return parts.length ? parts.join(", ") : "no props";
}

function example(name: string, props: Record<string, unknown> | null | undefined): string {
  const attrs = Object.entries(props ?? {})
    .filter(([k]) => k !== "$preview")
    .slice(0, 3)
    .map(([k, v]) => {
      const def = v as { type?: string; options?: unknown[] };
      const value = def.type === "enum" && Array.isArray(def.options) ? String(def.options[0]) : def.type === "string" ? "…" : null;
      return value === null ? null : `${k.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase())}="${value}"`;
    })
    .filter(Boolean);
  return `<aegis-use component="${name}"${attrs.length ? " " + attrs.join(" ") : ""}>…</aegis-use>`;
}

/** A built-in style's reference pages: its own example screens first, then the pages every style shares. */
function builtinTemplateIndex(pack: Pick<DesignSystemPack, "id" | "name">): string {
  const own = STYLE_EXAMPLES[pack.id];
  return [
    "Templates (reference pages written against these tokens; when one fits, read it with design_resources kind=\"template\" and build from its structure and sizes with the task's real content):",
    ...(own
      ? [
          `${pack.name}'s own screens. They show how this style lays out a real product, so start here and let them win where a shared page below is arranged differently:`,
          ...STYLE_PLATFORMS.map((platform) => `- ${styleExampleId(platform)}: ${own[platform].summary} (${own[platform].width} × ${own[platform].height}) Use: ${platform === "web" ? "web and desktop boards" : "phone boards"}.`),
          "Pages every built-in style shares (structure only; restyle their navigation, density and controls to this style's guide):",
        ]
      : []),
    ...BUILTIN_TEMPLATES.map((t) => `- ${t.id}: ${t.summary} (${t.width} × ${t.height}) Use: ${t.use}`),
  ].join("\n");
}

/** The components and reference pages of a system, without its tokens and stylesheet. */
function describeParts(pack: DesignSystemPack): string[] {
  const components = Object.entries(pack.components);
  const lines: string[] = [];
  if (components.length)
    lines.push(
      "Components (design components; place one with <aegis-use component=\"Name\" prop=\"value\">children</aegis-use>, kebab-case attributes for props, data-aegis-bind-prop for values; read one with design_resources):",
      ...components.map(([name, c]) => `- ${name}: ${c.summary ? c.summary + " " : ""}Props: ${propsLine(c.props)}. e.g. ${example(name, c.props)}`),
    );
  if (pack.id !== PROJECT_DESIGN_SYSTEM) lines.push("", builtinTemplateIndex(pack));
  return lines;
}

/**
 * The user asks for one style and the design's boards load another (it was
 * drawn in that one). One answer instead of two guides side by side: which
 * style to draw in, what the boards load, and how to draw the asked one here
 * without touching what is already drawn.
 */
function describeOtherSystem(d: DesignDocument, loaded: DesignSystemPack, asked: { id: string; name: string }): string {
  const change = `design_update with {type: "system", system: "${asked.id}", expectedRevision: ${d.revision}} (the document revision)`;
  if (!d.boards.length)
    return [
      `## This design still loads ${loaded.name}`,
      `It has no boards yet, so nothing depends on that. Before the first board, switch it to ${asked.name}: ${change}. Every board then loads ${asked.name}; call design_guide again for what that gives each board.`,
    ].join("\n");
  const count = `${d.boards.length} board${d.boards.length === 1 ? "" : "s"}`;
  const lines = [
    `## This design's boards load ${loaded.name}, not ${asked.name}`,
    `Its ${count} were drawn in ${loaded.name}, and every board of this design loads that system's stylesheet. The user now asks for ${asked.name}, the guide above.`,
    "- Leave the boards already drawn as they are, unless the user asks to restyle them.",
  ];
  const tokens = builtinStyleTokens(asked.id);
  const target = tokens ? designSystemPack(asked.id, null) : null;
  if (tokens && target && loaded.id !== PROJECT_DESIGN_SYSTEM) {
    lines.push(
      `- Draw new boards, and boards the user asks to rework, in ${asked.name}: begin the board's own <style> with the token rule below. It replaces ${loaded.name}'s values on that board only; the components and classes are the same in every built-in style. Follow ${asked.name}'s guide for layout, type and controls, and carry over none of ${loaded.name}'s values.`,
      `- When the user wants the whole design in ${asked.name}, switch it instead: ${change}. Every board then loads ${asked.name} and the boards already drawn change with it, so do it only when asked.`,
      "",
      `${asked.name}'s tokens, for a board's own <style>:`,
      "```css",
      tokens,
      "```",
      "",
      ...describeParts(target),
    );
  } else {
    lines.push(
      `- ${asked.name}'s stylesheet and components reach a board only when its design loads that system. For boards in ${asked.name}, draw them in a design of their own (design_create with separate: true), or, when the user wants this whole design in ${asked.name}, switch it: ${change}. The boards already drawn change with it, so do it only when asked.`,
    );
  }
  return lines.join("\n");
}

export function describePack(pack: DesignSystemPack): string {
  const tokens = designSystemTokens(pack.css);
  const components = Object.entries(pack.components);
  const assets = Object.keys(pack.assets);
  const lines = [`## Loaded on every board: ${pack.name}`, "Every board of this design loads this system's stylesheet before its own styles. Use its tokens and classes; don't redeclare them per board."];
  if (tokens.length) lines.push("", "Tokens:", ...tokens.slice(0, 80).map((t) => `- ${t.name}: ${t.value.length > 80 ? t.value.slice(0, 80) + "…" : t.value}`));
  if (pack.fonts.length) lines.push("", `Fonts it registers (use them by name in font-family): ${pack.fonts.join(", ")}.`);
  if (components.length)
    lines.push(
      "",
      "Components (design components; place one with <aegis-use component=\"Name\" prop=\"value\">children</aegis-use>, kebab-case attributes for props, data-aegis-bind-prop for values; read one with design_resources):",
      ...components.map(([name, c]) => `- ${name}: ${c.summary ? c.summary + " " : ""}Props: ${propsLine(c.props)}. e.g. ${example(name, c.props)}`),
    );
  if (pack.id !== PROJECT_DESIGN_SYSTEM) lines.push("", builtinTemplateIndex(pack));
  if (assets.length) lines.push("", `Images (use as <img src="aegis-asset:name"> or url(aegis-asset:name)): ${assets.slice(0, 60).join(", ")}.`);
  if (pack.css.trim()) {
    const css = elideData(pack.css);
    lines.push("", "Stylesheet:", "```css", css.length > MAX_CSS_SHOWN ? css.slice(0, MAX_CSS_SHOWN) + "\n/* … truncated */" : css, "```");
  }
  return lines.join("\n");
}

/** design_guide's style section: the picked guide, plus what the design's boards load. */
export function designGuideStyle(sessionId: string, documentId?: string): { name: string; text: string } | null {
  const guide = designStyleGuideFor(sessionId, documentId);
  const d = designOf(sessionId, documentId);
  const pack = d ? packForDesign(d) : null;
  // Library fonts alone are not a system to describe (design_guide's type topic lists them).
  if (!pack || pack.id === NO_DESIGN_SYSTEM) return guide ? { name: guide.name, text: guide.text } : null;
  // Another system than the one asked for: never both guides in full.
  if (guide && d && guide.id !== pack.id) return { name: guide.name, text: [guide.text, describeOtherSystem(d, pack, guide)].join("\n\n") };
  const text = [guide?.text, describePack(pack)].filter(Boolean).join("\n\n");
  return { name: guide?.name ?? pack.name, text };
}

/** design_resources: the design's system components (any system), and the project's templates. */
export function designResources(sessionId: string, documentId: string | undefined, kind?: string, name?: string): string {
  const d = designOf(sessionId, documentId);
  const found = d ? packForDesign(d) : null;
  const pack = found?.id === NO_DESIGN_SYSTEM ? null : found;
  // The reference pages follow the built-in style asked for, when the design's boards load another built-in one.
  const asked = pack && pack.id !== PROJECT_DESIGN_SYSTEM ? effectiveDesignStyle(sessionId, documentId) : null;
  const askedPack = asked && asked.id !== PROJECT_DESIGN_SYSTEM && asked.id !== pack?.id ? designSystemPack(asked.id, null) : null;
  const pages = askedPack ?? pack;
  const elsewhere = askedPack && pack ? `\n\nThis design's boards load ${pack.name}: begin the board's own <style> with ${askedPack.name}'s token rule (design_guide gives it) so the page reads as ${askedPack.name}.` : "";
  if (pack && kind === "component" && name) {
    const hit = Object.entries(pack.components).find(([n]) => n.toLowerCase() === name.toLowerCase());
    if (hit) {
      const [n, c] = hit;
      const usage = pack.id === "project" ? readDesignResource(sessionId, "component", n) : "";
      return [
        `# ${n}`,
        c.summary ?? "",
        `Use: ${example(n, c.props)}`,
        `Props: ${propsLine(c.props)}`,
        "## Template",
        c.html.trim(),
        c.logic ? `## Logic\n${c.logic.trim()}` : "",
        usage && !usage.startsWith("No component") ? `## Usage notes\n${usage}` : "",
      ].filter(Boolean).join("\n\n");
    }
  }
  if (pages && pages.id !== PROJECT_DESIGN_SYSTEM && kind === "template") {
    const own = styleExampleFor(pages.id, name);
    if (own) {
      const { platform, example } = own;
      const other = STYLE_PLATFORMS.find((p) => p !== platform)!;
      return `# ${pages.name} example: ${example.name}\n${example.summary}\nBoard size: ${example.width} × ${example.height}.\nUse it for: ${platform === "web" ? "web and desktop boards" : "phone boards"} in ${pages.name}. For ${other === "web" ? "a web or desktop board" : "a phone board"} read ${styleExampleId(other)} instead: it is arranged differently on purpose.\n\nTake its structure, sizes, spacing and the way its controls look in each state, and write the task's own content and class names; do not ship its sample copy or its subject. It uses only ${pages.name}'s tokens, so keep them rather than hard-coding colors or fonts.\n\n${example.html.trim()}` + elsewhere;
    }
    const t = BUILTIN_TEMPLATES.find((x) => x.id.toLowerCase() === (name ?? "").toLowerCase());
    if (!t) return `No template named ${JSON.stringify(name ?? "")}. ${builtinTemplateIndex(pages)}`;
    return `# Template: ${t.name}\n${t.summary}\nBoard size: ${t.width} × ${t.height}.\nUse it for: ${t.use}\nCapacity: ${t.capacity}\n\nBuild from its structure, sizes and components; replace its sample copy with the task's content. It already uses ${pages.name}'s tokens and components, so keep them rather than hard-coding colors or fonts.${STYLE_EXAMPLES[pages.id] ? ` Every built-in style shares this page: where ${pages.name}'s guide arranges navigation, density or controls differently, follow the guide.` : ""}\n\n${t.html.trim()}` + elsewhere;
  }
  const project = readDesignResource(sessionId, kind, name);
  if (!pack || kind) return project;
  return [describePack(pack), project.startsWith("This project has no design system") ? "" : project].filter(Boolean).join("\n\n");
}
