import assert from "node:assert/strict";
import { parse } from "parse5";
import { sanitizeDesignHtml } from "../../src/shared/design-html";
import { designFrameHtml } from "../../src/shared/design-frame";
import { cleanBoardHtml, exportCleanBoardHtml } from "../../src/electron/design/handoff";

// 1. Dot-matrix interactive component board: CSS @keyframes + CSS custom properties + Aegis logic/props + data-aegis-for.
const DOT_MATRIX_BOARD = `<html><head><style>
:root{--ink:#111;--un:#d4d4d4}
.dots{display:flex;align-items:flex-end;gap:2px;height:30px}
.col{display:block;flex:1;height:var(--h);color:var(--un);background:radial-gradient(circle at 50% 50%,currentColor 2px,transparent 2.4px) center bottom/100% 6px repeat-y}
.col.head{color:var(--ink);animation:meter .8s step-end infinite}
@keyframes meter{0%{height:var(--h)}20%{height:30px}40%{height:12px}60%{height:24px}80%{height:18px}100%{height:var(--h)}}
.dots.is-starting .col{animation:sweep .5s ease-out both;animation-delay:calc(var(--i) * 4ms)}
@keyframes sweep{0%{color:var(--un)}30%{color:var(--ink)}100%{color:var(--un)}}
</style>
<script type="text/x-aegis-logic">class Board extends AegisBoard {
  state = { playing: false, t: 0, starting: false };
  toggle() { this.setState({ playing: !this.state.playing, starting: !this.state.playing }); }
  values() { return { played: Math.floor(this.state.t) }; }
}</script>
<script type="application/x-aegis-props">{"levels":{"type":"list","default":[1,3,5,4,2]},"title":{"type":"string","default":"播客点阵动效"}}</script>
</head><body>
<div class="card" data-aegis-node-id="aegis-layer-1" data-aegis-layer-name="Card">
  <h3 data-aegis-node-id="aegis-layer-2">{{ title }}</h3>
  <button class="play" data-aegis-on-click="toggle()" data-aegis-node-id="aegis-layer-3">Play</button>
  <div class="dots {{ starting ? 'is-starting' : '' }}" data-aegis-node-id="aegis-layer-4">
    <i data-aegis-for="(lv, i) in levels" data-aegis-key="i" class="col {{ playing && i === played ? 'head' : '' }}" style="--h:{{ lv * 6 }}px;--i:{{ i }}" data-aegis-node-id="aegis-layer-5"></i>
  </div>
</div>
</body></html>`;

// 1a. designFrameHtml (HTML bundle / reference export): Standards Mode, CSP first, UTF-8 meta, runtime in play mode, logic/props/keyframes intact.
{
  const framed = designFrameHtml(DOT_MATRIX_BOARD, "dot-nonce-1", false, { mode: "play" });
  assert.ok(framed.startsWith("<!DOCTYPE html>"), "designFrameHtml emits Standards Mode doctype");
  const parsed = parse(framed);
  const htmlEl = parsed.childNodes.find((n): n is any => "tagName" in n && n.tagName === "html");
  const headEl = htmlEl.childNodes.find((n: any) => "tagName" in n && n.tagName === "head");
  assert.equal(headEl.childNodes[0].tagName, "meta", "first head child is CSP meta");
  assert.match(headEl.childNodes[0].attrs.find((a: any) => a.name === "content").value, /default-src 'none'/);
  assert.equal(headEl.childNodes[1].tagName, "meta", "second head child is charset meta");
  assert.equal(headEl.childNodes[1].attrs.find((a: any) => a.name === "charset").value, "utf-8");
  assert.match(framed, /data-aegis-runtime[^>]*data-mode="play"/, "embeds play-mode runtime");
  assert.match(framed, /<script type="text\/x-aegis-logic">[\s\S]*class Board extends AegisBoard/, "preserves component logic");
  assert.match(framed, /<script type="application\/x-aegis-props">[\s\S]*"levels"/, "preserves component props");
  assert.match(framed, /@keyframes meter\{/, "preserves @keyframes meter");
  assert.match(framed, /@keyframes sweep\{/, "preserves @keyframes sweep");
  assert.match(framed, /--h:\{\{ lv \* 6 \}\}px;--i:\{\{ i \}\}/, "preserves CSS custom property bindings");
}

// 1b. cleanBoardHtml + exportCleanBoardHtml: Clean HTML export preserves dot-matrix interactivity & animation without leaking canvas node IDs.
{
  const cleanedSource = cleanBoardHtml(DOT_MATRIX_BOARD);
  assert.ok(cleanedSource.startsWith("<!DOCTYPE html>"), "cleanBoardHtml emits doctype");
  assert.match(cleanedSource, /<meta charset="utf-8">/i, "cleanBoardHtml ensures UTF-8 charset");
  assert.ok(!cleanedSource.includes("data-aegis-node-id"), "cleanBoardHtml strips canvas-internal node IDs");
  assert.match(cleanedSource, /<script type="text\/x-aegis-logic">[\s\S]*class Board extends AegisBoard/, "cleanBoardHtml preserves component logic");
  assert.match(cleanedSource, /<script type="application\/x-aegis-props">[\s\S]*"levels"/, "cleanBoardHtml preserves component props");
  assert.match(cleanedSource, /@keyframes meter\{/, "cleanBoardHtml preserves @keyframes");

  const playableClean = exportCleanBoardHtml(DOT_MATRIX_BOARD);
  assert.ok(playableClean.startsWith("<!DOCTYPE html>"), "exportCleanBoardHtml emits doctype");
  assert.match(playableClean, /<meta[^>]*charset="utf-8"/i, "exportCleanBoardHtml emits UTF-8 charset");
  assert.match(playableClean, /data-aegis-runtime[^>]*data-mode="play"/, "exportCleanBoardHtml embeds play-mode runtime for component boards");
  assert.match(playableClean, /<script type="text\/x-aegis-logic">[\s\S]*class Board extends AegisBoard/, "exportCleanBoardHtml preserves logic");
  assert.match(playableClean, /<script type="application\/x-aegis-props">[\s\S]*"levels"/, "exportCleanBoardHtml preserves props");
  assert.match(playableClean, /@keyframes meter\{/, "exportCleanBoardHtml preserves @keyframes meter");
  assert.match(playableClean, /@keyframes sweep\{/, "exportCleanBoardHtml preserves @keyframes sweep");
  assert.ok(!playableClean.includes('data-aegis-node-id="aegis-layer-'), "exportCleanBoardHtml does not re-inject canvas layer IDs");
}

// 2. SVG SMIL animations + filters survive sanitization and clean/frame export, while unsafe SMIL targets/handlers remain blocked.
{
  const svgBoard = `<html><head><style>svg{display:block}</style></head><body>
    <svg viewBox="0 0 120 40" width="120" height="40">
      <defs>
        <filter id="glow"><feGaussianBlur stdDeviation="2" result="blur"/><feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
        <path id="orbit" d="M10 20 Q60 5 110 20"/>
      </defs>
      <circle cx="20" cy="20" r="4" fill="#111" filter="url(#glow)" stroke-dasharray="4 2">
        <animate attributeName="r" values="3;6;3" dur="1.2s" keyTimes="0;0.5;1" repeatCount="indefinite" onbegin="alert(1)"/>
        <animateTransform attributeName="transform" type="scale" from="1" to="1.4" dur="0.8s" repeatCount="indefinite"/>
        <animate attributeName="href" to="javascript:alert(1)" dur="1s"/>
      </circle>
      <circle r="3" fill="#111">
        <animateMotion dur="2s" repeatCount="indefinite"><mpath href="#orbit"/></animateMotion>
      </circle>
    </svg>
  </body></html>`;

  const sanitized = sanitizeDesignHtml(svgBoard);
  assert.match(sanitized, /<animate\b[^>]*attributeName="r"[^>]*values="3;6;3"[^>]*dur="1\.2s"[^>]*repeatCount="indefinite"/i, "keeps SVG <animate> attributes");
  assert.match(sanitized, /<animateTransform\b[^>]*attributeName="transform"[^>]*type="scale"/i, "keeps SVG <animateTransform>");
  assert.match(sanitized, /<animateMotion\b[^>]*dur="2s"/i, "keeps SVG <animateMotion>");
  assert.match(sanitized, /<mpath\b[^>]*href="#orbit"/i, "keeps local <mpath href>");
  assert.match(sanitized, /<filter\b[^>]*id="glow"[\s\S]*<feGaussianBlur\b[^>]*stdDeviation="2"/i, "keeps SVG filter effects");
  assert.match(sanitized, /stroke-dasharray="4 2"/, "keeps stroke-dasharray");
  assert.doesNotMatch(sanitized, /onbegin=/i, "blocks SMIL event handler attributes");
  assert.doesNotMatch(sanitized, /attributeName="href"/i, "blocks unsafe SMIL attributeName targets");

  const exportedSvg = exportCleanBoardHtml(svgBoard);
  assert.match(exportedSvg, /<animate\b[^>]*attributeName="r"/i);
  assert.match(exportedSvg, /<animateTransform\b/i);
  assert.match(exportedSvg, /<animateMotion\b/i);
}

// 3. <canvas> element & canvas-driven dot-matrix animation survive sanitizeDesignHtml, designFrameHtml, and clean HTML export.
{
  const canvasComponentBoard = `<html><head><style>canvas{display:block;width:320px;height:64px}</style>
  <script type="text/x-aegis-logic">class Board extends AegisBoard {
    mounted() { this.draw(); }
    updated() { this.draw(); }
    draw() { const c = document.querySelector('#dot-canvas'); if (c) c.getContext('2d')?.fillRect(0, 0, 4, 4); }
  }</script></head><body>
    <div data-aegis-starter="frame">
      <div data-aegis-starter="chrome">Status bar</div>
      <div data-aegis-starter="content"><canvas id="dot-canvas" width="320" height="64" data-aegis-node-id="c1"></canvas></div>
    </div>
  </body></html>`;

  const sanitized = sanitizeDesignHtml(canvasComponentBoard);
  assert.match(sanitized, /<canvas\b[^>]*id="dot-canvas"[^>]*width="320"[^>]*height="64"/, "sanitizeDesignHtml preserves <canvas>");

  const cleanPlayable = exportCleanBoardHtml(canvasComponentBoard);
  assert.match(cleanPlayable, /<canvas\b[^>]*id="dot-canvas"/, "exportCleanBoardHtml preserves <canvas> after starter unwrap");
  assert.ok(!cleanPlayable.includes("Status bar"), "unwraps starter chrome");
  assert.match(cleanPlayable, /data-aegis-runtime[^>]*data-mode="play"/, "embeds play-mode runtime for canvas logic");
  assert.match(cleanPlayable, /class Board extends AegisBoard/, "preserves canvas animation logic");

  // Direct HTML with inline <canvas> + <script> (and an Aegis frame script that must be stripped)
  const staticCanvasHtml = `<html><head><script data-aegis-frame nonce="x">inspector()</script></head><body>
    <canvas id="matrix" width="200" height="40" data-aegis-node-id="n1" onclick="bad()"></canvas>
    <script>requestAnimationFrame(() => document.getElementById('matrix'))</script>
  </body></html>`;
  const cleanedStatic = exportCleanBoardHtml(staticCanvasHtml, { systemCssHref: "./design-system.css" });
  assert.match(cleanedStatic, /<canvas id="matrix" width="200" height="40"><\/canvas>/, "preserves static <canvas> cleanly");
  assert.match(cleanedStatic, /requestAnimationFrame/, "preserves board <script> animation");
  assert.ok(!cleanedStatic.includes("inspector()"), "strips data-aegis-frame internal scripts");
  assert.ok(!cleanedStatic.includes("onclick="), "strips inline on* handlers");
  assert.match(cleanedStatic, /<link rel="stylesheet" href="\.\/design-system\.css">/, "links system stylesheet when provided");
}

console.log("design-html-export: dot-matrix CSS/runtime, SVG SMIL animations, canvas/script animations, and clean-html export checks passed");
