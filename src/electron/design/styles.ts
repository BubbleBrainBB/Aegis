import { isAbsolute } from "path";
import { getDesignComposerPrefs, getDesignTurnStyle, openDesignId, setDesignStyleResolver, setDesignTemplateNamer, setDesignTurnStyle } from "./focus";
import { getDesignRepository } from "./service";
import type { DesignStyleRef } from "../../shared/design-style-ref";
import { designSystemIndex, readProjectDesignSystem, summaryOf, type ProjectDesignSystem } from "./design-system";
import { sanitizeDesignHtml } from "./html";
import type { DesignComposerState, DesignStyleSummary } from "../../shared/design-types";
import { BUILTIN, builtinStyleGuide, styleSpec } from "./builtin-styles";
import { STYLE_EXAMPLES } from "./style-examples";

export { builtinDesignStyles, PROJECT_DESIGN_SYSTEM, type BuiltinStyle } from "./builtin-styles";

/**
 * Style guides the user can pick for a design: a few built in, and the
 * project's own design system (design-system/ or DESIGN.md), which applies
 * by default when the project has one. The picked guide reaches the agent through
 * design_guide; <design_context> names it.
 */
/** The project a session works in, for its DESIGN.md (set by the host). */
let projectRoot: (sessionId: string) => string | null | undefined = () => undefined;
export function setDesignProjectRoot(resolve: (sessionId: string) => string | null | undefined) {
  projectRoot = resolve;
}

const PROJECT_STYLE_ID = "project";
const MAX_PROJECT_GUIDE = 40_000;

/** The project folder a session works in, if it has one. */
export function designProjectRoot(sessionId: string): string | null {
  return projectRoot(sessionId) || null;
}

/**
 * Where a conversation that has no session yet (a draft) is going to work, as
 * its composer or its first message says. Its project's design system has to
 * resolve before the session exists: the first message can be sent with it.
 */
const draftRoots = new Map<string, string>();
export function setDesignDraftRoot(sessionId: string, cwd: string | null | undefined) {
  if (cwd && isAbsolute(cwd) && !projectRoot(sessionId)) draftRoots.set(sessionId, cwd);
  else draftRoots.delete(sessionId);
}

/** The project's design system for a session (its folder, or a DESIGN.md). */
function projectSystem(sessionId: string, cwdHint?: string): ProjectDesignSystem | null {
  return readProjectDesignSystem(projectRoot(sessionId) || cwdHint || draftRoots.get(sessionId));
}

/** How a built-in style differs on the web and on a phone, with the name of its example for each. */
function platformsOf(styleId: string): Pick<DesignStyleSummary, "platforms"> {
  const spec = styleSpec(styleId);
  const examples = STYLE_EXAMPLES[styleId];
  if (!spec || !examples) return {};
  return { platforms: { web: { ...spec.web, example: examples.web.name }, mobile: { ...spec.mobile, example: examples.mobile.name } } };
}

/** The styles to offer in a session: built in, then the project's own. */
export function listDesignStyles(sessionId: string, cwdHint?: string): DesignStyleSummary[] {
  const styles: DesignStyleSummary[] = BUILTIN.map((s) => ({
    id: s.id,
    name: s.name,
    description: s.description,
    source: "builtin",
    featured: !!s.featured,
    palette: [s.palette.background, s.palette.text, s.palette.accent, s.palette.line],
    serif: s.serif,
    ...platformsOf(s.id),
  }));
  const own = projectSystem(sessionId, cwdHint);
  if (own) {
    const counts = [
      own.components.length ? `${own.components.length} component${own.components.length === 1 ? "" : "s"}` : "",
      own.templates.length ? `${own.templates.length} template${own.templates.length === 1 ? "" : "s"}` : "",
    ].filter(Boolean);
    styles.push({
      id: PROJECT_STYLE_ID,
      name: "This project",
      description: [summaryOf(own.guide) || "The project's own design system.", counts.join(" · ")].filter(Boolean).join(" "),
      source: "project",
      featured: true,
      palette: [],
      serif: false,
    });
  }
  return styles;
}

/** The project's templates, to show and pick (HTML sanitized like any board). */
export function listProjectTemplates(sessionId: string, cwdHint?: string): { id: string; name: string; summary: string; html: string }[] {
  return (projectSystem(sessionId, cwdHint)?.templates ?? []).map((t) => ({ ...t, html: sanitizeDesignHtml(t.html) }));
}

const PROJECT_STYLE_NAME = "This project's design system";

/** A style by id, as the agent hears it named; null when it is gone (or the project has no system). */
function styleById(sessionId: string, id: string | null | undefined): { id: string; name: string } | null {
  if (!id) return null;
  if (id === PROJECT_STYLE_ID) return projectSystem(sessionId) ? { id, name: PROJECT_STYLE_NAME } : null;
  const style = BUILTIN.find((s) => s.id === id);
  return style ? { id: style.id, name: style.name } : null;
}

/**
 * The design whose own style stands in when the conversation picked none:
 * the one named, else the one it has open, else the latest it works on.
 */
function designFor(sessionId: string, documentId?: string): { system?: string | null; boards: number } | null {
  try {
    const repo = getDesignRepository();
    const id = documentId ?? openDesignId(sessionId) ?? repo.list(sessionId).find((d) => d.member && d.kind !== "project")?.id;
    if (!id) return null;
    const d = repo.read(sessionId, id);
    return d.kind === "project" ? null : { system: d.system, boards: d.boards.length };
  } catch {
    return null;
  }
}

/**
 * The style the composer is on, before any message: the user's pick; none
 * when the user cleared it; else the design's own style (the one its boards
 * load), which is also the project's system when the project has one.
 */
function chosenDesignStyle(sessionId: string, documentId?: string): { id: string; name: string; inherited?: true } | null {
  const prefs = getDesignComposerPrefs(sessionId);
  if (prefs.styleId) return styleById(sessionId, prefs.styleId);
  if (prefs.noStyle) return null;
  const system = designFor(sessionId, documentId)?.system;
  // "none" is a design that loads nothing, by choice.
  if (system === "none") return null;
  const own = styleById(sessionId, system) ?? styleById(sessionId, PROJECT_STYLE_ID);
  return own ? { ...own, inherited: true } : null;
}

/**
 * The style guide in effect: the one the turn's message was sent with, else
 * what the composer is on (see chosenDesignStyle).
 */
export function effectiveDesignStyle(sessionId: string, documentId?: string): { id: string; name: string } | null {
  const sent = getDesignTurnStyle(sessionId);
  if (sent) return styleById(sessionId, sent.id);
  const chosen = chosenDesignStyle(sessionId, documentId);
  return chosen ? { id: chosen.id, name: chosen.name } : null;
}

/** What the design composer shows for a conversation: its saved picks and the style in effect. */
export function designComposerState(sessionId: string, documentId?: string): DesignComposerState {
  const prefs = getDesignComposerPrefs(sessionId);
  const style = chosenDesignStyle(sessionId, documentId);
  const shown = style ? listDesignStyles(sessionId).find((s) => s.id === style.id) : undefined;
  const templateName = prefs.templateId ? designTemplateName(sessionId, prefs.templateId) : undefined;
  return {
    ...(style && shown ? { styleId: style.id, styleName: shown.name, ...(style.inherited ? { inherited: true } : {}) } : {}),
    ...(prefs.noStyle ? { noStyle: true } : {}),
    variants: prefs.variants ?? 1,
    ...(prefs.templateId && templateName ? { templateId: prefs.templateId, templateName } : {}),
  };
}

/**
 * A message is going to the agent: settles the style its turn runs with and
 * returns the record to keep on the message. `sent` is what the composer
 * showed when the user sent it; without one (a message from elsewhere) the
 * saved choice stands, and only a conversation doing design work gets a record.
 */
export function beginDesignTurn(sessionId: string, sent: DesignStyleRef | undefined): DesignStyleRef | undefined {
  setDesignTurnStyle(sessionId, undefined);
  let style: { id: string; name: string } | null;
  if (sent) style = styleById(sessionId, sent.id);
  else {
    const prefs = getDesignComposerPrefs(sessionId);
    let designs = false;
    try {
      designs = getDesignRepository().list(sessionId).some((d) => d.member);
    } catch {}
    if (!prefs.styleId && !prefs.noStyle && !designs) return undefined;
    style = chosenDesignStyle(sessionId);
  }
  const shown = style ? listDesignStyles(sessionId).find((s) => s.id === style!.id)?.name ?? style.name : undefined;
  const ref: DesignStyleRef = style ? { id: style.id, name: shown } : { id: null };
  setDesignTurnStyle(sessionId, ref);
  return ref;
}

/** One component or template from the project's design system, for the agent. */
export function readDesignResource(sessionId: string, kind?: string, name?: string): string {
  const own = projectSystem(sessionId);
  if (!own) return "This project has no design system (no design-system/ folder or DESIGN.md).";
  if (!kind || !name) return designSystemIndex(own) + (own.guide ? "\n\nThe guide itself comes with design_guide." : "");
  if (kind === "component") {
    const c = own.components.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (!c) return `No component named ${JSON.stringify(name)}. ${designSystemIndex(own)}`;
    return [`# ${c.name}`, c.usage.trim(), c.html ? `## Reference markup\n${c.html.trim()}` : ""].filter(Boolean).join("\n\n");
  }
  if (kind === "template") {
    const t = own.templates.find((x) => x.id.toLowerCase() === name.toLowerCase());
    if (!t) return `No template named ${JSON.stringify(name)}. ${designSystemIndex(own)}`;
    return `# Template: ${t.name}\n${t.summary}\n\nBuild from its structure, sizes and components; replace its sample copy with the task's content.\n\n${t.html.trim()}`;
  }
  return `Unknown kind ${JSON.stringify(kind)}: use "component" or "template".`;
}

/** The style guide picked for a session's designs, handed to the agent by design_guide. */
export function designStyleGuideFor(sessionId: string, documentId?: string): { id: string; name: string; text: string } | null {
  const style = effectiveDesignStyle(sessionId, documentId);
  if (!style) return null;
  if (style.id === PROJECT_STYLE_ID) {
    const own = projectSystem(sessionId);
    if (!own) return null;
    return { id: style.id, name: style.name, text: [own.guide?.slice(0, MAX_PROJECT_GUIDE).trim(), designSystemIndex(own)].filter(Boolean).join("\n\n") };
  }
  const builtin = BUILTIN.find((s) => s.id === style.id);
  return builtin ? { id: builtin.id, name: builtin.name, text: builtinStyleGuide(builtin) } : null;
}

/** A template picked in the composer, by id, when the project still has it. */
export function designTemplateName(sessionId: string, templateId: string): string | undefined {
  return projectSystem(sessionId)?.templates.find((t) => t.id === templateId)?.name;
}

setDesignStyleResolver((sessionId, documentId) => {
  const style = effectiveDesignStyle(sessionId, documentId);
  if (!style) return undefined;
  // A design with boards keeps the system they were drawn in; say so when the style asked for is another.
  // Only for the design the message is about (open or selected), never a guess.
  const design = documentId ? designFor(sessionId, documentId) : null;
  const loads = design?.boards && design.system !== "none" ? styleById(sessionId, design.system) ?? styleById(sessionId, PROJECT_STYLE_ID) : null;
  return { name: style.name, ...(loads && loads.id !== style.id ? { loads: loads.name } : {}) };
});
setDesignTemplateNamer(designTemplateName);
