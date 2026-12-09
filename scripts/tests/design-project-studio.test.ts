import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applyCssCustomProperties,
  applyEditModeTweaksInText,
  applyHtmlStyleOverrides,
  bundleStandaloneProjectHtml,
  noteBriefSetByHand,
  readHtmlStyleOverrides,
} from "../../src/electron/design/project/edits";
import { sanitizeDesignSelectionRef } from "../../src/shared/design-selection";
import { buildProjectCommentPrompt, sanitizeDesignPromptRef } from "../../src/shared/design-comment";
import { designChangesInMessages } from "../../src/ui/utils/design-entries";
import { DESIGN_HOST_SCRIPT } from "../../src/electron/design/project/host-script";

// 1. Style overrides (<style id="__aegis-edit-overrides">) round-trip & sanitization
{
  const base = `<!doctype html><html><head><title>Podcast</title></head><body><h1>Today</h1></body></html>`;
  const step1 = applyHtmlStyleOverrides(base, '[data-dc-id="01"] > h1', {
    color: "#d94e34",
    "font-size": "28px !important",
  });
  assert.match(step1, /<style id="__aegis-edit-overrides">/);
  assert.deepEqual(readHtmlStyleOverrides(step1), {
    '[data-dc-id="01"] > h1': { color: "#d94e34", "font-size": "28px" },
  });

  // Remove one property, keep the other
  const step2 = applyHtmlStyleOverrides(step1, '[data-dc-id="01"] > h1', { color: "" });
  assert.deepEqual(readHtmlStyleOverrides(step2), {
    '[data-dc-id="01"] > h1': { "font-size": "28px" },
  });

  // Reset selector removes the override style block completely when empty
  const step3 = applyHtmlStyleOverrides(step2, '[data-dc-id="01"] > h1', {}, true);
  assert.doesNotMatch(step3, /__aegis-edit-overrides/);

  // Reject unsafe CSS/HTML injection in selector or value
  assert.throws(() => applyHtmlStyleOverrides(base, "h1 { color: red }", { color: "#000" }));
  assert.throws(() => applyHtmlStyleOverrides(base, "</style><script>", { color: "#000" }));
  assert.throws(() => applyHtmlStyleOverrides(base, "h1", { color: "red; background: blue" }));
}

// 2. Claude-Design EDITMODE tweaks persistence
{
  const jsx = `const DEFAULTS = /*EDITMODE-BEGIN*/{"accent":"#d94e34","compact":false,"cols":2}/*EDITMODE-END*/;\nfunction App() {}`;
  const res = applyEditModeTweaksInText(jsx, { accent: "#1e5eff", compact: true, ignored: "nope" });
  assert.equal(res.changed, true);
  assert.match(res.text, /\/\*EDITMODE-BEGIN\*\/\{"accent":"#1e5eff","compact":true,"cols":2\}\/\*EDITMODE-END\*\//);
}

// 3. :root CSS custom properties persistence
{
  const css = `:root {\n  --paper: #f7f3eb;\n  --ink: #1d1d1f;\n}\nbody { background: var(--paper); }`;
  const res = applyCssCustomProperties(css, { "--paper": "#161618" });
  assert.equal(res.changed, true);
  assert.match(res.text, /--paper:\s*#161618;/);
}

// 4. Brief "Set by hand" notes + Standalone HTML bundling + path confinement
async function runAsyncChecks() {
  const dir = mkdtempSync(join(tmpdir(), "aegis-studio-test-"));
  try {
    mkdirSync(join(dir, "assets"), { recursive: true });
    writeFileSync(join(dir, "motion.css"), `@keyframes dotPulse { 0% { opacity: 0.3; } 100% { opacity: 1; } }`, "utf8");
    writeFileSync(join(dir, "styles.css"), `@import "./motion.css";\n:root { --accent: #d94e34; } body { color: var(--accent); }`, "utf8");
    writeFileSync(join(dir, "dots.js"), `const c = document.getElementById("dots"); requestAnimationFrame(() => c);`, "utf8");
    writeFileSync(join(dir, "app.jsx"), `function App() { return <h1>Podcast</h1>; }`, "utf8");
    writeFileSync(join(dir, "assets", "dot.svg"), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><circle cx="2" cy="2" r="2"/></svg>`, "utf8");
    writeFileSync(
      join(dir, "AI Podcast iOS.html"),
      [
        `<!doctype html><html><head>`,
        `<link rel="stylesheet" href="styles.css">`,
        `<script defer src="dots.js"></script>`,
        `<script src="https://unpkg.com/react@18.3.1/umd/react.development.js"></script>`,
        `</head><body><canvas id="dots" width="120" height="30"></canvas><img src="assets/dot.svg" alt="dot"><script type="text/babel" src="app.jsx"></script></body></html>`,
      ].join("\n"),
      "utf8",
    );

    await noteBriefSetByHand(dir, "AI Podcast iOS.html", "Hero Title", "color=#d94e34");
    await noteBriefSetByHand(dir, "AI Podcast iOS.html", "Hero Title", "color=#1e5eff");
    const brief = readFileSync(join(dir, "AI Podcast iOS.brief.md"), "utf8");
    assert.match(brief, /## Set by hand/);
    assert.match(brief, /- Hero Title: color=#1e5eff/);
    assert.doesNotMatch(brief, /color=#d94e34/, "updated same key in place");

    const standalone = await bundleStandaloneProjectHtml(dir, "AI Podcast iOS.html");
    assert.match(standalone, /@keyframes dotPulse/, "inlines local @import stylesheets with @keyframes");
    assert.match(standalone, /<style>[\s\S]*:root \{ --accent: #d94e34; \}/);
    assert.match(standalone, /<script type="text\/babel">\s*function App\(\)/);
    assert.match(standalone, /data:image\/svg\+xml;base64,/);
    assert.match(standalone, /https:\/\/unpkg\.com\/react@18\.3\.1/, "keeps external CDN script intact");
    assert.ok(
      standalone.indexOf('<canvas id="dots"') < standalone.indexOf('document.getElementById("dots")'),
      "deferred classic canvas animation script is relocated after DOM elements so canvas queries succeed",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// 5. Selection & Comment sanitization + prompt building for project deliverables with spaces
{
  const sel = sanitizeDesignSelectionRef({
    documentId: "des_abc123",
    boardIds: [],
    pagePath: "AI Podcast iOS.html",
    selector: '[data-dc-id="01"] > div > h2',
    components: ["App", "HomeScreen", "HeroCard"],
    screenLabel: "01 · 首页",
    tag: "h2",
    text: "今日定制",
    label: "HeroCard · 今日定制 · 01 · 首页",
    contentRevision: 3,
  });
  assert.ok(sel);
  assert.equal(sel.pagePath, "AI Podcast iOS.html");
  assert.equal(sel.selector, '[data-dc-id="01"] > div > h2');
  assert.deepEqual(sel.components, ["App", "HomeScreen", "HeroCard"]);

  const ref = sanitizeDesignPromptRef({
    kind: "design-comment",
    documentId: "des_abc123",
    documentTitle: "AI Podcast iOS",
    boardId: "AI Podcast iOS.html",
    boardName: "AI Podcast iOS",
    layerName: "HeroCard",
    commentId: "cmt_1",
    messageId: "cmt_1",
    reply: false,
  });
  assert.ok(ref, "allows spaces in project deliverable page path");

  const prompt = buildProjectCommentPrompt({
    text: "Make the title warmer",
    documentId: "des_abc123",
    folder: "/repo/designs/AI Podcast iOS",
    pagePath: "AI Podcast iOS.html",
    commentId: "cmt_1",
    documentRevision: 3,
    layerName: "HeroCard",
    anchor: {
      selector: '[data-dc-id="01"] > h2',
      components: ["App", "HeroCard"],
      screenLabel: "01 · 首页",
      tag: "h2",
      text: "今日定制",
    },
  });
  assert.match(prompt, /<mentioned-element page="AI Podcast iOS\.html" screen="01 · 首页" components="App > HeroCard"/);
  assert.match(prompt, /design_ready/);
  assert.match(prompt, /design_reply/);
}

// 6. Chat turn card extraction for design_project_create / design_show / design_ready
{
  const messages: any[] = [
    {
      type: "assistant",
      message: {
        content: [
          { type: "tool_use", id: "t1", name: "aegis-design:design_project_create", input: { title: "Podcast", operationId: "op1" } },
          { type: "tool_use", id: "t2", name: "aegis-design:design_ready", input: { path: "Podcast.html" } },
        ],
      },
    },
  ];
  const results = new Map<string, any>([
    ["t1", { type: "tool_result", tool_use_id: "t1", content: 'Created the design project "Podcast" (documentId des_proj_42) in the folder "/tmp/designs/Podcast".' }],
    ["t2", { type: "tool_result", tool_use_id: "t2", content: '"Podcast.html" loads cleanly and is open for the user (documentId des_proj_42, version 2).' }],
  ]);
  const changes = designChangesInMessages(messages, results);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].documentId, "des_proj_42");
}

// 7. Host script syntax & protocol sanity check
{
  // Verify DESIGN_HOST_SCRIPT parses cleanly as valid JS
  new Function(DESIGN_HOST_SCRIPT);
  assert.match(DESIGN_HOST_SCRIPT, /studio-init/);
  assert.match(DESIGN_HOST_SCRIPT, /__aegis-edit-overrides/);
  assert.match(DESIGN_HOST_SCRIPT, /__edit_mode_available/);
}

runAsyncChecks().then(() => {
  console.log("design-project-studio: all checks passed");
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
