import { libraryFaces, type FontFace } from "./font-library";
import { STYLE_SPECS, type StylePlatformSpec, type StyleSpec } from "./style-specs";
import { STYLE_EXAMPLES, STYLE_PLATFORMS, styleExampleId } from "./style-examples";

/**
 * The built-in styles: their tokens (palette, fonts, shape), voice and
 * imagery here, what makes each lay a screen out differently in
 * style-specs.ts, and their own example screens in style-examples/. No
 * Electron here, so tests can read it.
 */
export interface BuiltinStyle {
  id: string;
  name: string;
  description: string;
  featured?: boolean;
  palette: { background: string; surface: string; text: string; muted: string; accent: string; line: string };
  /** Font stacks: a bundled face first (see fonts), then system fallbacks with CJK. */
  type: { display: string; body: string; mono: string };
  /** Bundled OFL faces (src/electron/design/fonts) the style's pack registers. */
  fonts: FontFace[];
  serif: boolean;
  dark?: boolean;
  /** Corner radii and elevation its components use. */
  shape: { radius: string; control: string; shadow: string };
  /** How its copy reads: tone and casing. */
  voice: string;
  /** What images and illustrations suit it. */
  imagery: string;
}

const SANS = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Segoe UI", system-ui, sans-serif';
const SERIF = '"New York", Georgia, "Songti SC", "Noto Serif SC", serif';
const MONO = '"SF Mono", ui-monospace, Menlo, Consolas, monospace';

/** A style's type: bundled families first, each falling back to a system stack. */
function typeOf(display: string, body: string, mono = "Geist Mono"): Pick<BuiltinStyle, "type" | "fonts" | "serif"> {
  const serif = ["Newsreader", "Fraunces", "Instrument Serif"].includes(display);
  const stack = (family: string, fallback: string) => `"${family}", ${fallback}`;
  const families = [...new Set([display, body, mono])];
  return {
    type: { display: stack(display, serif ? SERIF : SANS), body: stack(body, SANS), mono: stack(mono, MONO) },
    fonts: families.flatMap(libraryFaces),
    serif,
  };
}

export const BUILTIN: BuiltinStyle[] = [
  {
    id: "warm-paper",
    name: "Warm Paper",
    description: "Off-white paper, dark green ink, a serif headline. Calm and literary.",
    featured: true,
    palette: { background: "#f6f2ea", surface: "#fbf9f4", text: "#23302a", muted: "#667565", accent: "#7a5c3e", line: "#e3ddd0" },
    ...typeOf("Newsreader", "Source Sans 3"),
    shape: { radius: "6px", control: "999px", shadow: "none" },
    voice: "Calm and literate: full sentences, sentence case, no exclamation marks; headlines read like a book title.",
    imagery: "Natural light, paper, hands and objects; muted, slightly warm photos or fine line drawings. No glossy 3D or stock smiles.",
  },
  {
    id: "quiet-slate",
    name: "Quiet Slate",
    description: "Cool grey surfaces, slate ink and one indigo accent. Product UI that stays out of the way.",
    featured: true,
    palette: { background: "#eff1f4", surface: "#ffffff", text: "#2f3244", muted: "#6a6f85", accent: "#4f5bd5", line: "#e1e3ea" },
    ...typeOf("Geist", "Geist"),
    shape: { radius: "12px", control: "8px", shadow: "0 1px 2px rgba(31, 35, 50, 0.06)" },
    voice: "Plain and exact: short labels in sentence case, verbs on buttons, numbers with units; nothing clever.",
    imagery: "Product screenshots and simple diagrams; icons in the line style at one size. Photos only where a person or place is the point.",
  },
  {
    id: "forest-night",
    name: "Forest Night",
    dark: true,
    description: "Deep green-black with sage highlights. A dark theme with warmth.",
    featured: true,
    palette: { background: "#1d2a24", surface: "#24342d", text: "#e9efe8", muted: "#a7b8ad", accent: "#7fb38f", line: "#33463d" },
    ...typeOf("Fraunces", "Figtree"),
    shape: { radius: "10px", control: "8px", shadow: "none" },
    voice: "Warm and assured: short sentences, sentence case, a little poetry in headlines but plain labels.",
    imagery: "Nature at dusk, desaturated greens and warm lamplight; never neon or high-saturation stock.",
  },
  {
    id: "citrus-pop",
    name: "Citrus Pop",
    description: "Cream, near-black and a bright orange. Friendly and energetic.",
    palette: { background: "#fff8ec", surface: "#ffffff", text: "#2a2118", muted: "#7b6a58", accent: "#f07a28", line: "#f0e2cc" },
    ...typeOf("Bricolage Grotesque", "Figtree"),
    shape: { radius: "18px", control: "14px", shadow: "none" },
    voice: "Upbeat and direct: short punchy lines, sentence case, numbers and prices up front; one playful line per section at most.",
    imagery: "Bright, sunlit product and lifestyle shots on plain backgrounds, or bold flat shapes in the accent; cut-outs work well.",
  },
  {
    id: "editorial-mono",
    name: "Editorial Mono",
    description: "Black on white with a monospaced utility face. Typographic and strict.",
    palette: { background: "#ffffff", surface: "#ffffff", text: "#111111", muted: "#6b6b6b", accent: "#111111", line: "#dddddd" },
    ...typeOf("Instrument Serif", "Geist", "JetBrains Mono"),
    shape: { radius: "0px", control: "0px", shadow: "none" },
    voice: "Terse and editorial: headlines as statements, labels in uppercase mono, no marketing adjectives.",
    imagery: "Black-and-white photography with strong contrast, or line illustration; captions under every image.",
  },
  {
    id: "lavender-haze",
    name: "Lavender Haze",
    description: "Pale lilac surfaces and a violet accent. Soft and modern.",
    palette: { background: "#f4f1fb", surface: "#ffffff", text: "#2b2540", muted: "#706a86", accent: "#8a6fd8", line: "#e4def5" },
    ...typeOf("Manrope", "Manrope"),
    shape: { radius: "16px", control: "12px", shadow: "0 6px 20px rgba(138, 111, 216, 0.10)" },
    voice: "Friendly and reassuring: second person, sentence case, gentle verbs (\"Get started\", \"Take a look\").",
    imagery: "Flat tints of the accent, rounded flat illustration, people in calm settings; pastel, never harsh.",
  },
  {
    id: "swiss-grid",
    name: "Swiss Grid",
    description: "White, black and a signal red on a strict grid. Confident and information-first.",
    palette: { background: "#ffffff", surface: "#f5f5f4", text: "#141414", muted: "#5f5f5c", accent: "#e1251b", line: "#e2e2df" },
    ...typeOf("Geist", "Geist"),
    shape: { radius: "4px", control: "4px", shadow: "none" },
    voice: "Factual and declarative: short noun phrases, sentence case, numbers wherever possible; no adjectives that a number could replace.",
    imagery: "Cropped, high-contrast photography placed on the grid, or pure typography; no illustration.",
  },
  {
    id: "midnight-ink",
    name: "Midnight Ink",
    description: "Ink-blue darkness with an electric blue accent. A developer tool or night-mode product.",
    dark: true,
    palette: { background: "#0e1220", surface: "#161b2e", text: "#e6e9f2", muted: "#9097ad", accent: "#6d8bff", line: "#262d45" },
    ...typeOf("Geist", "Geist"),
    shape: { radius: "12px", control: "8px", shadow: "0 1px 0 rgba(255, 255, 255, 0.04) inset" },
    voice: "Technical and confident: precise terms, sentence case, code and keys in the mono face; no hype.",
    imagery: "Product UI, terminals and diagrams; abstract imagery only as a subtle background texture.",
  },
  {
    id: "terracotta",
    name: "Terracotta",
    description: "Sand, clay and a soft serif. Earthy, warm and hospitable.",
    palette: { background: "#f5eee6", surface: "#fbf7f2", text: "#3a2a22", muted: "#80695c", accent: "#c0573a", line: "#e8dccf" },
    ...typeOf("Fraunces", "Manrope"),
    shape: { radius: "14px", control: "999px", shadow: "0 10px 30px rgba(120, 72, 44, 0.08)" },
    voice: "Warm and welcoming: hospitable, sensory words, sentence case, unhurried sentences.",
    imagery: "Sunlit food, interiors, craft and travel; warm earthy tones, film grain welcome.",
  },
  {
    id: "mint-fresh",
    name: "Mint Fresh",
    description: "Clean white, cool mint and a deep teal. Health, finance or anything that should feel trustworthy.",
    palette: { background: "#f6faf8", surface: "#ffffff", text: "#13302a", muted: "#5b736c", accent: "#0f7b67", line: "#dcebe5" },
    ...typeOf("Figtree", "Figtree"),
    shape: { radius: "14px", control: "10px", shadow: "0 1px 3px rgba(19, 48, 42, 0.06)" },
    voice: "Clear and trustworthy: plain words, sentence case, figures with units and context; reassure without exclaiming.",
    imagery: "Clean product shots, simple charts and friendly people; a cool, bright palette with lots of white.",
  },
];

/** The built-in styles (their packs come from system-pack.ts). */
export function builtinDesignStyles(): readonly BuiltinStyle[] {
  return BUILTIN;
}
export type { StylePlatformSpec, StyleSpec };
export const PROJECT_DESIGN_SYSTEM = "project";

/** What makes a built-in style lay screens out its own way. */
export function styleSpec(styleId: string): StyleSpec | undefined {
  return STYLE_SPECS[styleId];
}

const bullets = (lines: readonly string[]) => lines.map((line) => `- ${line}`);
const platformLines = (p: StylePlatformSpec) => [`- Navigation: ${p.navigation}`, `- Layout: ${p.layout}`, `- Density: ${p.density}`, `- Actions: ${p.actions}`];

/** A built-in style's guide for the agent: tokens, then how the style builds a screen, on the web and on a phone. */
export function builtinStyleGuide(style: BuiltinStyle): string {
  const p = style.palette;
  const spec = STYLE_SPECS[style.id];
  const examples = STYLE_EXAMPLES[style.id];
  return [
    `# ${style.name}`,
    style.description,
    ...(spec ? ["", spec.signature] : []),
    "",
    "## Tokens",
    "```css",
    ":root {",
    `  --background: ${p.background};`,
    `  --surface: ${p.surface};`,
    `  --text: ${p.text};`,
    `  --muted: ${p.muted};`,
    `  --accent: ${p.accent};`,
    `  --line: ${p.line};`,
    `  --font-display: ${style.type.display};`,
    `  --font-body: ${style.type.body};`,
    `  --font-mono: ${style.type.mono};`,
    `  --radius: ${style.shape.radius}; --radius-control: ${style.shape.control}; --shadow: ${style.shape.shadow};`,
    "  --success, --warning, --danger: semantic colors; --raised: a surface one step up; --on-accent: text on the accent;",
    "  --space-1 … --space-8: 4, 8, 12, 16, 24, 32, 48, 64px; --duration-fast/base/slow: 120/200/320ms; --ease;",
    "}",
    "```",
    `Its fonts (${[...new Set(style.fonts.map((f) => f.family))].join(", ")}) are bundled and registered on every board: use the font tokens, never a remote font.`,
    ...(spec
      ? [
          "",
          "## Layout",
          ...bullets(spec.layout),
          "",
          "## Type scale",
          ...bullets(spec.type),
          "",
          "## Spacing and density",
          ...bullets(spec.spacing),
          "",
          "## Components and states",
          "How this style's controls look. Where a line differs from a built-in component's default, restyle the component in the board's own <style> (the same rules on every board), or write the control yourself and keep the component's class beside your own (class=\"ds-button …\", as the reference screens do); what is written here wins.",
          ...bullets(spec.components),
          "",
          "## Web or mobile",
          "Pick by the board, not by habit: a board about 390 wide (or inside a phone frame) is Mobile; anything from 768 wide is Web. When a design has both, they are separate boards with the same content, each following its own section; never a squeezed copy of the other.",
          "",
          "### Web (boards 1280–1440 wide; pointer and keyboard)",
          ...platformLines(spec.web),
          "",
          "### Mobile (boards 390 × 844; touch, targets of 44px or more, main action within thumb reach)",
          ...platformLines(spec.mobile),
          "",
          "## Across pages",
          "What every board of one design keeps, so its pages read as one product:",
          ...bullets(spec.consistency),
          "",
          "## Avoid in this style",
          ...bullets(spec.avoid),
        ]
      : []),
    ...(examples
      ? [
          "",
          "## Reference screens",
          `This style's own examples, written against its tokens. Read the one for your platform with design_resources (kind "template") before the first board, and take its structure, sizes and control looks, with the task's real content:`,
          ...STYLE_PLATFORMS.map((platform) => {
            const e = examples[platform];
            return `- ${styleExampleId(platform)}: ${e.summary} (${e.width} × ${e.height})`;
          }),
        ]
      : []),
    "",
    "## Voice",
    style.voice,
    "",
    "## Imagery",
    style.imagery,
  ].join("\n");
}
