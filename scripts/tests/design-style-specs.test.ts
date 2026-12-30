// Built-in styles: each one's written spec (layout, type, spacing, component
// states, web and mobile), the guide the agent reads, and its two example
// screens. Runs under Node; the examples are rendered in
// design-builtin-packs-electron.test.cjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { builtinDesignStyles, builtinStyleGuide, styleSpec } from "../../src/electron/design/builtin-styles";
import { STYLE_EXAMPLES, STYLE_PLATFORMS, styleExampleFor, styleExampleId } from "../../src/electron/design/style-examples";
import { listDesignStyles } from "../../src/electron/design/styles";
import { sanitizeDesignHtml } from "../../src/shared/design-html";

const styles = builtinDesignStyles();
assert.equal(styles.length, 10, "the ten built-in styles");
assert.deepEqual(Object.keys(STYLE_EXAMPLES).sort(), styles.map((s) => s.id).sort(), "an example pair for every style, and for nothing else");

const tabler = (file: string) => JSON.parse(readFileSync(join(__dirname, "../../node_modules/@tabler/icons", file), "utf8")) as Record<string, unknown>;
const outline = tabler("tabler-nodes-outline.json");
const filled = tabler("tabler-nodes-filled.json");

const TRAITS = ["navigation", "layout", "density", "actions"] as const;
const LISTS = ["layout", "type", "spacing", "components", "consistency", "avoid"] as const;
const SECTIONS = ["## Tokens", "## Layout", "## Type scale", "## Spacing and density", "## Components and states", "## Web or mobile", "### Web (", "### Mobile (", "## Across pages", "## Avoid in this style", "## Reference screens", "## Voice", "## Imagery"];
const textOf = (html: string) => html.replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
// The elements of a screen; a saved board is wrapped in a page of its own.
const tagsOf = (html: string) => (html.match(/<[a-zA-Z][\w-]*/g) ?? []).map((t) => t.slice(1).toLowerCase()).filter((t) => !["html", "head", "body"].includes(t)).sort();
const unique = (values: string[], what: string) => assert.equal(new Set(values).size, values.length, `${what} differ from style to style`);

let exampleBytes = 0;
let guideBytes = 0;
for (const style of styles) {
  const spec = styleSpec(style.id);
  assert.ok(spec, `${style.id} has a spec`);
  assert.ok(spec.signature.length > 40, `${style.id} says what sets it apart`);
  for (const key of LISTS) {
    assert.ok(spec[key].length >= 2, `${style.id} ${key}`);
    for (const line of spec[key]) assert.ok(line.length > 20 && !/\n/.test(line), `${style.id} ${key}: ${line}`);
  }
  assert.ok(/\d+px/.test(spec.type.join(" ")) && /\d+px/.test(spec.spacing.join(" ")), `${style.id} gives sizes, not adjectives`);
  assert.ok(/hover|focus|pressed|selected|disabled/i.test(spec.components.join(" ")), `${style.id} names control states`);
  for (const key of TRAITS) {
    assert.ok(spec.web[key].length > 12 && spec.mobile[key].length > 12, `${style.id} ${key}`);
    assert.notEqual(spec.web[key], spec.mobile[key], `${style.id}: ${key} differs between web and mobile`);
  }

  // The guide the agent reads: every section, in order, and what the earlier guide already had.
  const guide = builtinStyleGuide(style);
  guideBytes += Buffer.byteLength(guide);
  let at = -1;
  for (const heading of SECTIONS) {
    const next = guide.indexOf(`\n${heading}`, at + 1);
    assert.ok(next > at, `${style.id} guide: ${heading}`);
    at = next;
  }
  assert.ok(guide.startsWith(`# ${style.name}\n${style.description}\n`), style.id);
  assert.match(guide, /## Voice\n[^\n]+\n\n## Imagery\n[^\n]+/);
  assert.match(guide, /--space-1 … --space-8/);
  assert.match(guide, /- example-web: [^\n]+\(1200 × 760\)\n- example-mobile: [^\n]+\(390 × 844\)/);
  for (const platform of STYLE_PLATFORMS) for (const key of TRAITS) assert.ok(guide.includes(spec[platform][key]), `${style.id} guide carries ${platform} ${key}`);
  assert.ok(Buffer.byteLength(guide) < 7000, `${style.id} guide stays short (${Buffer.byteLength(guide)} bytes)`);

  // The examples: a web screen and a phone screen of one product, drawn with the style's tokens only.
  const pair = STYLE_EXAMPLES[style.id];
  assert.deepEqual([pair.web.width, pair.web.height, pair.mobile.width, pair.mobile.height], [1200, 760, 390, 844], style.id);
  for (const platform of STYLE_PLATFORMS) {
    const example = pair[platform];
    const where = `${style.id} ${platform}`;
    exampleBytes += Buffer.byteLength(example.html);
    assert.equal(styleExampleFor(style.id, styleExampleId(platform))?.example, example);
    assert.ok(example.name.length > 4 && example.summary.length > 40, where);
    assert.ok(Buffer.byteLength(example.html) < 12_000, `${where} stays small (${Buffer.byteLength(example.html)} bytes)`);
    assert.ok(!/https?:|url\(|@import|<img|<script|<link|<iframe/i.test(example.html), `${where}: nothing remote, no images, no code`);
    assert.ok(!/gradient\(/i.test(example.html), `${where}: no gradients`);
    assert.ok(!/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i.test(example.html.replace(/&#\d+;/g, "")), `${where}: colors come from the tokens`);
    for (const [, value] of example.html.matchAll(/[;{"\s]font(?:-family)?:([^;}"]+)/g))
      assert.ok(/var\(--font-(display|body|mono)\)\s*$|^\s*inherit\s*$/.test(value), `${where}: fonts come from the tokens (${value})`);
    for (const token of ["--background", "--text", "--font-display", "--font-body"]) assert.ok(example.html.includes(`var(${token})`), `${where} uses ${token}`);
    // A board's page is as tall as its content: only the viewport unit fills the frame.
    assert.match(example.html, /<style>[\s\S]*?\{height:100vh;/, `${where}: the root fills the board`);
    assert.ok(example.html.includes("data-aegis-layer-name="), `${where}: named layers`);
    // Every icon exists, in the style asked for.
    const icons = [...example.html.matchAll(/<aegis-icon\b([^>]*)>/g)].map(([, attrs]) => ({ name: /name="([^"]+)"/.exec(attrs)?.[1] ?? "", filled: /variant="filled"/.test(attrs) }));
    for (const icon of icons) assert.ok(icon.name in (icon.filled ? filled : outline), `${where}: icon ${icon.name}${icon.filled ? " (filled)" : ""}`);
    // Saving a board drops tags it does not know together with their text: the example loses nothing.
    const plain = example.html.replace(/<aegis-icon\b[^>]*>\s*<\/aegis-icon>/g, "");
    const saved = sanitizeDesignHtml(plain);
    assert.equal(textOf(saved), textOf(plain), `${where}: all text survives a save`);
    assert.deepEqual(tagsOf(saved), tagsOf(plain), `${where}: every element survives a save`);
    assert.ok(textOf(plain).length > 100, `${where}: real content, not placeholders`);
    assert.ok(!/lorem ipsum|placeholder text|acme/i.test(plain), where);
  }
  // One product on both platforms, arranged differently rather than squeezed.
  assert.notEqual(pair.web.summary, pair.mobile.summary, style.id);
}

// What tells one style from another is structure, not only color.
unique(styles.map((s) => styleSpec(s.id)!.signature), "signatures");
for (const platform of STYLE_PLATFORMS) {
  for (const key of TRAITS) unique(styles.map((s) => styleSpec(s.id)![platform][key]), `${platform} ${key}`);
  unique(styles.map((s) => STYLE_EXAMPLES[s.id][platform].name), `${platform} example scenes`);
}
// No two styles share an example's markup with the palette swapped.
const shapes = styles.flatMap((s) => STYLE_PLATFORMS.map((p) => tagsOf(STYLE_EXAMPLES[s.id][p].html).join(",")));
unique(shapes, "example structures");

// The picker's rows: what was there before, plus the platform traits and example names.
const rows = listDesignStyles("design-style-specs");
assert.deepEqual(rows.map((r) => r.id), styles.map((s) => s.id), "same styles, same order");
assert.deepEqual(rows.filter((r) => r.featured).map((r) => r.id), ["warm-paper", "quiet-slate", "forest-night"]);
for (const row of rows) {
  assert.equal(row.source, "builtin");
  assert.ok(row.name && row.description && row.palette.length >= 3, row.id);
  for (const platform of STYLE_PLATFORMS) {
    const traits = row.platforms?.[platform];
    assert.ok(traits, `${row.id} ${platform}`);
    assert.equal(traits.example, STYLE_EXAMPLES[row.id][platform].name);
    for (const key of TRAITS) assert.equal(traits[key], styleSpec(row.id)![platform][key]);
    // Shown in a narrow column of the picker.
    for (const key of TRAITS) assert.ok(traits[key].length <= 96, `${row.id} ${platform} ${key} fits the picker (${traits[key].length})`);
  }
}
assert.equal(styleExampleFor("quiet-slate", "dashboard"), null, "a shared template is not an example");
assert.equal(styleExampleFor("no-such-style", "example-web"), null);

console.log(`design-style-specs: ${styles.length} styles with a full spec, web and mobile traits and two token-only examples each (${Math.round(exampleBytes / 1024)} KB of markup, guides ${Math.round(guideBytes / styles.length)} bytes on average) passed`);
