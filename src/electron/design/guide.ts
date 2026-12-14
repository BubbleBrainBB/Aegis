import { FONT_LIBRARY } from './font-library';

/**
 * Design guidance the agent reads on demand through design_guide. The tool
 * descriptions say what the canvas allows; this is about making the work good.
 * Adapted from the Bubble desktop app's design skill.
 */
export const DESIGN_GUIDE_TOPICS = ['treatment', 'options', 'structure', 'components', 'decks', 'tokens', 'type', 'color', 'avoid', 'content', 'review'] as const;
export type DesignGuideTopic = (typeof DESIGN_GUIDE_TOPICS)[number];

export const BOARD_ROW_GUIDE = 'Start each new design round with design_update add row:"new". Put pageId, row and size before html. For more alternatives in that round, even in a later message, set row to an existing board id from that row on the same page (use boards[].id from design_read or the last result). In one batch row:"previous" continues the preceding add on that page. Omit row for explicit x/y.';

const sections: Record<DesignGuideTopic, string> = {
  treatment: `## Read the request first
Decide the treatment before drawing anything. When the user names a direction, their words win over everything here.
- Product UI (settings, dashboards, flows, admin, most app screens): calm and precise. Real hierarchy, consistent spacing, a restrained palette. No hero, no decoration.
- Editorial (landing pages, launches, portfolios, campaign pages): a clear point of view, one bold idea, everything around it quiet.
- Consumer and brand products (fitness, music, food, travel, kids, lifestyle): commit to an aesthetic direction that fits the subject, light or dark. A dominant color with sharp accents beats a timid, evenly spread palette.
- Unsure: a well-composed, restrained page is always acceptable; an over-designed one often isn't. Restrained means few colors and calm type, not a grey page.
- Don't converge: when nothing sets the direction, vary light and dark, palette and type between designs instead of reaching for the same safe neutral every time.
Write a short brief before the first board, a line each:
- Purpose and audience: who uses the page and the one job it does for them.
- Output and frame: app screen, marketing page, document or deck; viewport or device; light or dark; touch, pointer or keyboard.
- Mood and palette: when no brand fixes the look, name 2–3 plausible physical moods (mineral, bookish, candlelit, maritime, alpine, industrial, gallery, phosphor…), pick ONE that is NOT your first instinct (first instincts regress to clichés), and derive every color from specific objects in that scene (e.g. "bookish" = plaster, oak, ink, candle flame). If you cannot name the object behind a color, tighten the palette.
- Direction: type pairing, palette with roles, density, hero device (product shot, typography, atmosphere, photography), and the one thing that makes this design distinct.
- Fixed already: brand, style guide, design system, components, content or layout to keep.
Take whatever the user, style guide or project already decides; assume the rest in one line and keep going.
- When a style guide or design system applies, don't ask the user to choose colors, fonts or a look. If you need to ask, ask about audience, purpose, content, structure, scope or interaction.
- Match the effort to the direction. A minimal design lives on spacing, type and small details done precisely; only a maximal one earns layered effects, illustration and motion. Don't add effects to make a quiet page look designed.

## Start from what already exists
Precedence: the user's words, then the style guide in <design_context>, then the project's own design system (design_resources lists its components and templates), then your choices.
- When the project has a template that fits, start from it (design_resources), not from a blank page; keep its structure and components and replace its sample copy.
- In a code project, look for its system first: Tailwind config, CSS variables or theme files, a tokens file, component styles, brand assets. Reuse its colors, type, radii and spacing so the design can be built with what the codebase already has.
- If the design already has boards, match them: same tokens, type scale, spacing rhythm and component shapes.
- Keep layer names and structure stable when revising, so comments and selections still point at the right things.

## Boards
- One board per page or screen. Name boards by what people call them: "Home", "Pricing", "Checkout · Mobile".
- Default sizes: desktop 1440 wide, laptop 1280, tablet 768, phone 390 (844 tall for one screen). Let height follow the content for scrolling pages.
- Phones and tablets are touch: targets at least 44px (never under 40px), body text 16px or more, primary actions within thumb reach at the bottom. Don't carry compact desktop controls onto a phone, and don't apply slide rules to app screens.
- Responsive variants are separate boards with the same content, not a squeezed copy.
- When a screen should read as a real device or app (a flow, a concept, a presentation), frame it with design_starter (ios-phone, android-phone, browser-window, macos-window) and design only what goes in its content layer. Never hand-draw bezels, status bars, browser toolbars or title bars; a half-right frame cheapens the whole board. A bare board at the device size is fine when the user just wants the screen.
- When <design_context> asks for several variations, make that many boards side by side, each a distinct direction, named "Home · A", "Home · B". That is for whole-page directions; a question about one part of a screen gets an option sheet (see Option sheets).
- ${BOARD_ROW_GUIDE}
- Decide from the requested change. A fresh exploration starts below the page. "Add C beside A and B" continues their row. Revise an existing board in place. Never infer rounds from titles, counts or the visible viewport.
- Build one board at a time: add it, preview it, then do the next.
- Settle the hero before building below it: for long landing or editorial pages, establish the nav and hero cleanly (and preview early when the visual direction is new) so palette, type contrast and atmosphere lock in before propagating through the rest of the page.
- When fitting sizes, wait for the fitted result before adding a neighboring board.
- Fit boards to their content: pass fitToContent ("height" for scrolling pages, "both" for standalone cards/components) on design_update instead of guessing pixel heights that clip content or leave dead space below.
- For several pages, finish one representative board first and settle its type, spacing and components there; then build the others from it.
- A new design from an open-ended request starts with one focused round of questions (purpose and audience, visual direction, fidelity, how many variations and of what), asked with your question tool when you have one; end your turn and build from the answers. Skip it when the request already settles these, or for a change to existing boards.
- Later, when something is unclear but doesn't change the goal, make a sensible assumption, say it in one line, and keep going. Ask only when the answer would change what you build.`,
  options: `## Option sheets
When the user asks how one part of a screen should look or work ("how should the three pages switch", "how should the selected option show"), or a local decision has several good answers, don't settle it silently: lay the candidates out on one option sheet, so they can compare them and mix parts.
- ${BOARD_ROW_GUIDE}
- One board per round, about 1200 wide, height following the content. Name it with the round number, the question and the options in brief, within 120 characters: "Round 1 · Settings page switching (1a title tabs · 1b More row · 1c cards)".
- Open with the question as a heading and a short paragraph: what is wrong now, what stays fixed in every option, and which one you would pick and why, if you have a view.
- Give every option a stable id, round number plus letter (1a, 1b, 1c…), as a small badge on its card. Ids never change and are never reused; use them in chat ("1b") and expect the user to.
- Three or more options, each an atomic variation: change one thing and hold everything else constant. Run from the by-the-book version to more novel ones. Lay them out in a two-column grid, or one row when there are only two or three narrow ones.
- Each card: badge and a short name, one or two sentences on what it does and what it trades off, then a mini mock of the real screen showing only that change. Build mocks from the product's real copy, type and colors (read the codebase or the existing boards first), not a generic stand-in.
- If you recommend one, mark it as recommended in the user's language and set it off lightly (a faint tint). A short details block for it after the grid helps whoever builds it: type and color values, states, keyboard, what it removes, narrow widths. Skip the recommendation when you have no real preference.
- End the board with one line of two or three next steps the user could say, using ids ("1a with the dot from 1b", "push 1c further", "new directions").
- A new round is a new board beside the last; leave earlier rounds as they are. A round built on a pick says so: "Round 2 · Riffs on 1a".`,
  structure: `## Structure that edits well
People edit these boards by hand: they reorder, resize, change spacing and text.
- Each board is raw HTML/CSS markup with literal < and > (never HTML-escaped; no executable <script>, embeds or remote URLs — use design_icons, inline SVG, or design_add_image).
- Editable layers are keyed by data-aegis-node-id and named by data-aegis-layer-name; preserve existing data-aegis-node-id, data-aegis-layer-name, data-aegis-hidden and data-aegis-locked when revising, and avoid changing locked layers unless asked.
- What the user changes by hand stays: inline declarations ending in !important, edited text, moved, pasted or deleted layers. design_read lists them per board as editedByHand. Make small changes with patch on the board as it is. Before a content operation replaces a board the user changed, read that board and work on what you read, keeping every data-aegis-node-id: a write made from markup you sent earlier is refused (HAND_EDITS_UNREAD), and one that would still undo a hand edit (a deleted layer back, a pasted one missing, a layer without its id) is refused with the list (HAND_EDITS_OVERWRITE). Pass overwriteHandEdits: true only when the user asked for exactly that. When the user asks to change something they set by hand, change that inline declaration (or text) itself: it overrides the stylesheet.
- Use semantic sections (header, nav, main, section, footer) and give meaningful layers a data-aegis-layer-name ("Hero", "Pricing card", "Primary CTA").
- Lay out sibling groups with flex or grid and gap. Avoid per-element margins between siblings; they collapse and fight the spacing handles.
- Avoid absolute positioning except for true overlays (badges, floating decorations, sticky bars). Never position a whole layout absolutely.
- Avoid fixed heights on text containers; let content set height.
- Use readable class names (.pricing-card, not .c3); the Code panel shows them.
- Text people will edit sits directly in its own element (an h1, a p, a span), not split across many inline fragments.

## Authored Tweaks
For useful board-level controls, put a data-aegis-tweaks JSON attribute on the body with version:1 and controls. Each control has a unique name, editor (text/color/int/float/range/boolean/enum), optional section, and target {nodeId,kind:"style",property} or {nodeId,kind:"text"}. nodeId must match a stable data-aegis-node-id. Text targets must be editable leaf nodes; styles use supported inline CSS properties. Numeric styles can set min/max/step and unit (for example px). Boolean styles require target.on and target.off values; enum controls require options [{label,value}]. No scripts or executable expressions. Set initial text or inline styles on the actual targets; these are the source of truth. Offer a few meaningful controls, not every CSS field. Example JSON: {"version":1,"controls":[{"name":"Accent","editor":"color","target":{"nodeId":"headline","kind":"style","property":"color"}},{"name":"Title","editor":"text","target":{"nodeId":"headline","kind":"text"}}]}. Only this attribute's JSON is escaped: write its double quotes as &quot; (or wrap the attribute in single quotes). The rest of the board is plain markup with literal < and >, never entities.

## Pages and canvas annotations
Pages group boards and annotations; screens remain individual boards. Preserve existing pages, marks and pageId membership when editing. New boards belong to the current pageId reported in design_context. A missing/invalid membership belongs to the first page. User notes and drawings are feedback: keep them unless asked to change them.

## Changing what exists
- Change only what the request needs. Leave other layers, colors, type and spacing as they are, and keep layer ids and names.
- A change to one element is not a change to the system: edit a shared token or class only when the request is meant to apply everywhere.
- Turning absolutely positioned layers into auto layout is a re-layout, not a conversion: decide direction, gap, padding, sizing and wrapping on purpose, then check reading order and the result.
- Prefer text that grows with its content; give a fixed height only to regions that are meant to clip, scroll or keep a ratio. Never hide an accidental overflow with overflow: hidden.`,
  components: `## Interactive boards (design components)
A board can respond in Play: switch tabs, open a menu, step through a flow, go to another board. Keep a board template-only unless that behaviour is what the user is judging; layout and visual work never needs logic.
A board has up to three parts, set with design_update (add/content take html, js and props together):
- Template: the board HTML, as for any board. Directives make it dynamic:
  - {{ expr }} in text or attribute values, e.g. <h1>{{ title }}</h1>, class="tab {{ tab === 'week' ? 'is-active' : '' }}". It is evaluated only in a board with logic, props or another directive; elsewhere it is plain text.
  - data-aegis-if on an element with data-aegis-for is checked once, outside the loop; to filter items, put the condition on a child.
  - data-aegis-if="expr", and data-aegis-else on the element right after it.
  - data-aegis-for="item in items" or "(item, i) in items" repeats the element (a number repeats it that many times); data-aegis-key="item.id" keeps items stable.
  - data-aegis-on-click="select('month')" (also input, change, submit, keydown, mouseenter, mouseleave…) runs a method or assigns state: data-aegis-on-click="open = !open".
  - data-aegis-bind-ATTR="expr" sets an attribute to a value (checked, disabled, style or class objects).
  - data-aegis-goto="Board name" makes the element go to that board in Play. design_read lists the document's prototype flow graph and design_verify flags unresolved data-aegis-goto targets.
- Logic (js): one class, class Board extends AegisBoard { state = {…}; methods; values() { return {…} } }. this.props, this.state and this.setState({…}) work as in React; mounted(), updated() and unmounted() are lifecycle hooks; values() adds computed names for the template. Methods and state keys are names in the template.
- Props (props): {"items":{"type":"list","default":[…]},"title":{"type":"string","default":"…"}}; types string, number, boolean, color, enum (with options), image, list, object. "$preview" overrides values for the canvas. Props make sample data editable without touching markup.
  No prop name starts with "on": attributes like that are dropped as event handlers.
Rules:
- Logic runs in a sandbox with no network, storage or host access: no fetch, timers only for animation or demo state. Put sample data in props, not in logic.
- Keep data-aegis-node-id on template elements as usual; repeated items share their template layer, so a hand edit applies to every item.
- On the canvas, logic runs but input goes to the editor; Play (and exported HTML) is where it responds. design_preview reports logic errors as warnings; fix them before you finish.
- Every saved edit (yours or the user's by hand) rebuilds the board's page on the canvas and keeps the logic running: state and timers carry on, mounted() does not run again, updated() does. What the logic did to the page by hand is gone at that point: nodes it added (a canvas it draws on), text, styles or classes it set, and any element it kept a reference to. So:
  - Do that work in one method that mounted() and updated() both call. updated() also runs after every setState, so the method first checks what is missing and returns when nothing is.
  - Look elements up when you use them (document.querySelector in the method or the animation frame), not once in mounted().
  - Keep a node you created and append it again, so what it holds (a canvas's drawing) survives: attach() { const host = document.querySelector('.stage'); if (!host) return; this.canvas ??= document.createElement('canvas'); if (this.canvas.parentNode !== host) host.append(this.canvas); }
  design_preview replays one saved edit and reports added nodes that did not come back; design_verify treats that as a problem to fix.
- Change logic with logic_patch for small edits, props with props, and the template with patch, as you would any board.`,
  decks: `## Decks (slides)
A deck is one board, sized as a slide (1920 × 1080 unless asked otherwise), whose deck element holds the slides:
<main data-aegis-deck style="width:100%;height:100%">
  <section data-aegis-slide data-aegis-notes="What to say on this slide">…</section>
  <section data-aegis-slide>…</section>
</main>
- Slides are the deck element's direct children; nothing else goes there (no loops or components as slides), so the canvas, thumbnails, notes and the presenter view line up with the source.
- Each slide fills the board (width and height 100%, its own padding); the canvas shows one at a time with ‹ › in the board's label, Play steps through them, and the presenter view shows the next slide and the notes.
- Projected text: 24px at the very least, body 28–36px, titles 56–96px. design_preview flags slide text under 24px.
- One idea per slide; put what the speaker says in data-aegis-notes rather than on the slide.
- design_preview takes a slide index to render any slide; design_verify looks at every slide. PDF and PowerPoint exports have a page or slide per deck slide, notes included.
- With a built-in style, the "deck" template is a palette of slide layouts (cover, section, big number, comparison, quote, image and text, timeline, closing). Start an empty deck and copy in only the layouts the content needs, in the content's order, each filled with the real content; never ship the palette's sample slides.`,
  tokens: `## Tokens first
Before the first board, write a compact token set as CSS variables on :root and derive every color and type decision from it:
- Color: a handful of named tokens: background (a subtly toned white or black), text, muted text, line, and 0–2 accents; add a surface only where the page really layers, not as a darker page under white cards.
- Type: font tokens for each role (display, body, and a utility face for numbers or captions if useful) and a type scale you keep to.
- Spacing: one scale (4, 8, 12, 16, 24, 32, 48, 64, 96) used by role: inside a control, between related controls, between components, between sections. Sections sit clearly further apart than the items inside them.
- Density: tool areas (tables, sidebars, inspectors, toolbars) are compact, with 32–36px controls and 13–14px text; reading areas are comfortable, with 15–17px text and wider gaps. Change control height, padding and type size together, never one alone.
- States: every interactive element has hover, a visible keyboard focus ring, pressed and disabled, plus selected or current where it applies. Draw the states the user is judging (a form with an error, a selected row), not every state everywhere.
- Motion: short and purposeful, about 120ms for feedback, 200ms for small transitions, 300ms for panels and sheets, easing out when things enter; turn it off under prefers-reduced-motion.
- A one-line comment above them naming the layout idea.
Reuse the same tokens on every board in the design. design_read surfaces tokenDrift when :root tokens diverge across boards; use design_update's sync_tokens operation (with sourceBoardId) to propagate one board's :root tokens across the whole flow in one atomic write. A built-in style already defines them (--space-1 … --space-8, --duration-fast/base/slow, --ease and its colors and fonts): use those instead of writing new ones.`,
  type: `## Typography
- Remote fonts don't load on the canvas. Use the font library, system stacks, or the fonts the design's system registers (a built-in style's: var(--font-display), var(--font-body), var(--font-mono)).
- The font library: name a family in font-family on any board and it loads, with or without a style. Always follow it with a system stack, which also covers Chinese (the library is Latin only):
${FONT_LIBRARY.map((f) => `  - "${f.family}": ${f.note}`).join("\n")}
  Pair one display face with one text face (and a mono for figures if useful), chosen for the subject; don't reach for the same pairing on every design.
  - Sans: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", system-ui, sans-serif
  - Serif: "New York", Georgia, "Songti SC", "Noto Serif SC", serif
  - Mono: "SF Mono", ui-monospace, Menlo, Consolas, monospace
- For Chinese text, keep body line-height around 1.6–1.8 and avoid letter-spacing on CJK; reserve tight negative tracking for Latin display type.
- Running text near 65 Latin characters (about 30–40 CJK characters) per line.
- A real scale with few steps; headings with text-wrap: balance; uppercase labels with a little letter-spacing; font-variant-numeric: tabular-nums where digits line up.`,
  color: `## Color and surfaces
- Ground the palette in a concrete mood or scene before picking hex values: one ground, one strong accent, and supporting tones from the same world.
- Pick a tone (warm, cool or neutral) and carry it in subtly toned whites and blacks. A light page is a white with at most a hint of tint (oklch chroma 0.02 or less, lightness about 0.97 or more); a dark page is a near-black. Separate layers with hairlines, spacing and soft shadow, not by darkening the page: a light grey page under white cards reads dull. A grey page is a deliberate platform pattern (iOS grouped settings), never the default.
- Accents: 0–2, defined in oklch with the same lightness and chroma and different hues, so they sit together; use them with intent. Semantic colors (success, warning, error) are separate.
- With a brand, style guide or design system, use its colors; when they are too narrow, extend them in oklch to match rather than inventing unrelated ones.
- Use borders, fills, radius and shadow by role, to set off the one element that needs it. The same radius and shadow on every block flattens the page.
- Check contrast: body text at least 4.5:1 against its background.`,
  avoid: `## Avoid the generated look
These are defaults for a design with no style guide. When the user picked a style or the project has a design system, follow it even where it resembles something below (a built-in style may be warm paper with a serif on purpose). Otherwise, don't use these unless the user asks:
- Purple-to-blue gradient heroes, generic two-stop CSS gradients as filler, gradient text on headlines, glowing blurred blobs or floating spheres as filler.
- Warm cream with a serif display and a terracotta accent; near-black or navy/charcoal with electric teal, lime or neon accents; muted earth tones on pure white; gratuitous glassmorphism; a light grey page under white cards as the default look.
- Everything centered; a giant hero filling the first screen with little content.
- Rounded cards with soft shadows everywhere; colored accent bars on the side of cards.
- Emoji or raw Unicode symbols (✕ □ ▸ ⟶ ↗) as icons or section markers; three identical feature cards with an icon, a title and two lines.
- Placeholder brand marks: gray tiles, "LOGO" text, initials-in-a-circle, or cliché fake company names ("Acme", "Globex", "Initech", "Hooli") where real brands belong. Use design_logos instead.
- Numbered markers (01 / 02 / 03) on things that aren't a real sequence.
- Small uppercase English eyebrow labels ("TODAY", "OVERVIEW", "WORD MEANING") above headings as decoration, above all on a page in another language: they add noise and read as generated. Use a label only when it carries information, in the page's language.
- Inter or Space Grotesk as the default face.
These are about pages and products; on an option sheet, matching cards and letter ids are its structure, not decoration.
Instead, ground the design in the subject: its real content, units, terms and conventions. Include at least one detail only this subject would have.
With a built-in style, design_resources has an "examples" template: side-by-side weak and strong versions of the same block, each with the reason. Read it once when you are unsure what "better" looks like.`,
  content: `## Content and images
- Real content only, never lorem ipsum. Use plausible names, numbers and copy from the subject's world.
- Try realistic lengths: a long name, mixed Chinese and English, a big number, a long link. Show the states the page needs (an empty list, a loading area, an error in a form), not every state of everything.
- Real photography: whenever a screen wants authentic photos (workspaces, food, people, architecture, products), search with design_photos (zero-key by default via Openverse/Wikimedia, or Unsplash/Pexels if configured) — inspect the 4 returned thumbnails by eye, register your chosen shot with selectId as aegis-asset:img_…, and always set object-fit: cover so aspect ratios never distort.
- Bespoke generated visuals: when stock photography cannot express a custom subject (3D product render, editorial illustration, mascot), call design_generate_image with your board's palette hints to generate and register directly as aegis-asset:img_… (if no key is configured, it tells you to fall back to design_photos / design_backgrounds / inline SVG).
- Reference screenshots: when the user shares a reference image or asks to match a specific visual mood, call design_extract_style on the image path (or registered asset) before your first board to measure exact ground, surface, ink, OKLCH accents, tone and density — then adopt its palette & density while authoring original content.
- Images: for bespoke visuals or local project files, add them with design_add_image and use their aegis-asset:img_… reference in <img> or CSS. Remote URLs never load on the canvas. Without a real image, prefer a composed block of color, type or an SVG illustration over a grey placeholder box.
- Atmospheric backgrounds: for a hero, section band or bento tile that benefits from depth, light glow, grain or texture, browse the curated library with design_backgrounds (filter by tone, style or slot — you SEE thumbnails and judge by eye). Pick one only when it genuinely fits your palette, register it with selectId, and place headlines in its textZone using the legibility scrim CSS it returns. Keep at most one atmospheric background per bento grid; quiet product UI stays flat.
- Company and brand logos: whenever a screen shows customer walls, integration rows, payment methods, press bars or partner badges, fetch real recognizable vector brand marks with design_logos (pass documentId to register straight as aegis-asset:img_…). Never ship "LOGO" boxes, plain text wordmarks for famous brands, or fake names like "Acme" / "Globex".
- Icons come from the icon library: find them with design_icons and place them with <aegis-icon name="…" size="20">, one size and stroke width per context, sized to the text they sit beside. Hand-draw an SVG only for a mark the library doesn't have (a bespoke emblem or illustration).

## Writing the copy
- Write from the user's side of the screen: name things by what people recognize.
- Buttons say exactly what happens ("Start free trial", "Save changes").
- Short, plain sentences. Avoid em-dash asides, "not X but Y" framing and stock phrases.
- Match the language the user writes in.`,
  review: `## Check once with a preview
After each board (or after any significant visual change), preview it with design_preview and judge the render like a senior designer. Pay attention to both the warnings/notes returned by design_update and design_preview, and what your own eyes see in the screenshot:
- Fit: content clipped at the edge or a large dead zone below? Use fitToContent ("height") or tighten the layout.
- Spacing and rhythm: uneven gaps, cramped clusters, hero content with no room to breathe.
- Hierarchy and contrast: can you tell headline from body from caption at a glance? design_preview automatically flags WCAG contrast failures, distorted image aspect ratios, tiny text, and undersized mobile tap targets — fix them by layer id.
- Alignment: edges that should share a line but drift; repeated rows whose icons or trailing values do not form clean vertical lanes.
- Realism and logos: no lorem ipsum, no "Item 1", no placeholder brand marks or fake "Acme/Globex" logo walls.
- Reuse and consistency: address notes about hardcoded colors that match tokens, repeated markup, or drift from existing boards on the canvas.
Fix real causes in one targeted pass (not by shrinking text or hiding overflow), clear every item in pendingPreview, then move on. Don't loop endlessly on previews; the user reviews and comments on the canvas.

## When you finish
Call design_verify once the request's boards are drawn and previewed: it runs the checks and a separate visual review. Fix what it reports and verify again (at most twice). Then say what you made, the decisions that matter, what you checked (previews, warnings fixed) and what you did not verify. Only call something checked if you actually checked it. Name each board as a link the user can click: [Board name](aegis://designs/<documentId>/<boardId>).`,
};

export const DESIGN_GUIDE_DESCRIPTION =
  `Read design guidance before creating or reworking boards with the design tools: treatment, board sizes, option sheets for comparing candidates, HTML structure that edits well, interactive boards (template directives, logic and props), decks (slides with speaker notes), tokens, type, color, patterns to avoid, content and review. Pass topics to read only some (${DESIGN_GUIDE_TOPICS.join(', ')}); omit them for all. Also returns the style guide the user picked for this design, if any.`;

export function designGuideText(topics?: readonly string[], styleGuide?: { name: string; text: string } | null): string {
  const wanted = topics?.length
    ? DESIGN_GUIDE_TOPICS.filter((topic) => topics.includes(topic))
    : DESIGN_GUIDE_TOPICS;
  const parts = (wanted.length ? wanted : DESIGN_GUIDE_TOPICS).map((topic) => sections[topic]);
  if (styleGuide) {
    parts.unshift(
      `## Style guide: ${styleGuide.name}\nThe user picked this style for the design. It wins over the general guidance below; their own words still win over it.\n\n${styleGuide.text.trim()}`,
    );
  }
  return `# Designing on the Aegis canvas\n\n${parts.join('\n\n')}`;
}
