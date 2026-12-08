// Phase 1 Design Canvas upgrades + Carbon adversarial review regression suite:
// - Module 1: upgraded aesthetic guide & clean templates
// - Module 2: fitToContent (2400px tall board on laptop screen, <=100px shrink, width/both, 100vh outgrow,
//   pure-fit placement optimistic concurrency, retry idempotency, long operationId, duplicate+add batch,
//   write-notes starter-chrome & html-token handling, moveSessionDesigns check-tracker migration,
//   placement resize re-flagging pendingPreview, design_verify >6 boards partial check)
// - Module 3: keyless design_logos (parse5 DOM allowlist XSS/exfil tests, streaming >1MB rejection,
//   atomic cache, DNS domain validation, openWorldHint, abort propagation)
// - Module 4: curated offline design_backgrounds (all 24 entries + thumbs valid & decodable, default 4 thumbs,
//   path confinement, live render)
const { app, nativeImage } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-design-phase1-'));
app.setPath('userData', path.join(temp, 'profile'));
app.on('window-all-closed', () => {});
const dist = path.join(__dirname, '../../dist-electron');

function tinyPng([r, g, b]) {
  const bitmap = Buffer.alloc(16 * 16 * 4);
  for (let i = 0; i < 16 * 16; i++) bitmap.set([b, g, r, 255], i * 4);
  return nativeImage.createFromBitmap(bitmap, { width: 16, height: 16 }).toPNG();
}

app.whenReady().then(async () => {
  let code = 0;
  try {
    const { designGuideText } = require(`${dist}/electron/design/guide.js`);
    const { BUILTIN_TEMPLATES } = require(`${dist}/electron/design/builtin-templates.js`);
    const { designStarter } = require(`${dist}/electron/design/starters.js`);
    const { settleHeight } = require(`${dist}/electron/design/fit.js`);
    const { boardWriteNotes, extractExistingStyle } = require(`${dist}/electron/design/write-notes.js`);
    const { setLogoTestHooks, sanitizeLogoSvg, resolveBrandDomain, fetchVectorLogo } = require(`${dist}/electron/design/logos.js`);
    const { loadBackgroundCatalog, searchBackgrounds, readBackgroundThumb, loadBackgroundImage } = require(`${dist}/electron/design/backgrounds.js`);
    const { runDesignTool, designMcpContent, DESIGN_TOOL_SPECS, designToolAnnotations } = require(`${dist}/electron/design/tools.js`);
    const { previewDesign, moveSessionDesigns, getDesignRepository } = require(`${dist}/electron/design/service.js`);
    const { pendingDesignPreviews, clearDocumentChecks } = require(`${dist}/electron/design/check-tracker.js`);
    const { designToolDisplay } = require(`${dist}/ui/utils/design-tool-display.js`);
    const { designToolNameOf } = require(`${dist}/shared/design-tools.js`);

    // ── Module 1: Guide & templates ─────────────────────────────────────────
    const guide = designGuideText();
    assert.match(guide, /Mood and palette[\s\S]*NOT your first instinct/);
    assert.match(guide, /Settle the hero before building below it/);
    assert.match(guide, /fitToContent/);
    assert.match(guide, /design_logos/);
    assert.match(guide, /design_backgrounds/);
    for (const t of BUILTIN_TEMPLATES) {
      assert.doesNotMatch(t.html, /\b(?:Acme|Globex|Initech|Hooli)\b/i, `template ${t.id} should not use cliché fake brand names`);
    }

    // ── Module 2: settleHeight pure math (including <=100px shrink) ─────────
    const fixed = await settleHeight(400, async () => ({ painted: 1120, contentBottom: 1120, flow: 1120, shell: false, spills: 0 }));
    assert.deepEqual(fixed, { kind: 'fits', height: 1120 });

    const shrunkTiny = await settleHeight(640, async (vh) => ({ painted: vh, contentBottom: 72, flow: vh, shell: false, spills: 0 }));
    assert.deepEqual(shrunkTiny, { kind: 'fits', height: 100 }, 'short <=100px boards shrink to 100px instead of staying 640px');

    const outgrowing = await settleHeight(600, async (vh) => ({ painted: vh + 350, contentBottom: vh + 350, flow: vh + 350, shell: false, spills: 1 }));
    assert.deepEqual(outgrowing, { kind: 'outgrows' });

    const shell = await settleHeight(800, async () => ({ painted: 800, contentBottom: 800, flow: 800, shell: true, spills: 0 }));
    assert.deepEqual(shell, { kind: 'fits', height: 800 });

    // ── Module 2: write-notes (starter chrome & html/body token blocks) ─────
    const tokenNotes = boardWriteNotes({
      name: 'Pricing',
      html: '<style>:root{--accent:#4f5bd5;--ink:#222831}.a{color:#4f5bd5}.b{border-color:#222831}</style><main><p>Lorem ipsum dolor</p></main>',
    });
    assert.ok(tokenNotes.some((n) => n.includes('#4f5bd5 → var(--accent)')), `expected token hint: ${tokenNotes}`);
    assert.ok(tokenNotes.some((n) => n.includes('Lorem ipsum')), `expected placeholder hint: ${tokenNotes}`);

    // Tokens declared on html{} must NOT trigger self-referential hardcoded warnings.
    const htmlTokenNotes = boardWriteNotes({
      name: 'HtmlTokens',
      html: '<style>html{--accent:#4f5bd5;--ink:#222831}p{color:var(--ink)}a{color:var(--accent)}</style><main><p>Clean</p></main>',
    });
    assert.deepEqual(htmlTokenNotes, [], `html{} token definitions should not trigger false notes: ${htmlTokenNotes}`);

    // Starter device chrome colors (e.g. macOS window with sidebar) must NOT trigger untokened-color false positives.
    const macFramed = designStarter('macos-window', { theme: 'dark', sidebar: 220 }).html.replace(
      /(data-aegis-starter="content"[^>]*>)/,
      '$1<p style="color:#e6e9f2">Clean content</p>',
    );
    assert.deepEqual(boardWriteNotes({ name: 'MacApp', html: macFramed }), [], 'starter chrome should not pollute write-notes');

    const repeatNotes = boardWriteNotes({
      name: 'Grid',
      html: '<main><div class="c"><h3>A</h3><p>1</p></div><div class="c"><h3>B</h3><p>2</p></div><div class="c"><h3>C</h3><p>3</p></div></main>',
    });
    assert.ok(repeatNotes.some((n) => n.includes('REUSE') && n.includes('3 blocks')), `expected repeat hint: ${repeatNotes}`);

    const exStyle = extractExistingStyle({
      system: null,
      boards: [
        { html: '<style>:root{--bg:#f6f2ea;--accent:#7a5c3e}body{font-family:"Newsreader",serif;background:#f6f2ea;color:#23302a}</style>' },
        { html: '<style>body{font-family:"Newsreader",serif;background:#f6f2ea;color:#23302a}.btn{background:#7a5c3e}</style>' },
      ],
    });
    assert.ok(exStyle && exStyle.colors.some((c) => c.value === '#f6f2ea') && exStyle.fonts.some((f) => f.family === 'Newsreader'));

    // ── Module 2: Live Chromium fitToContent (2400px tall, <=100px shrink, width/both, idempotency, concurrency, duplicate+add) ──
    const createdRes = await runDesignTool('design_create', 's1', { title: 'Phase 1 Demo', operationId: 'p1-create' });
    assert.ok(!createdRes.isError, createdRes.text);
    const created = JSON.parse(createdRes.text);

    // 2400px tall page (taller than any MacBook display!) must fit to ~2400px, NOT blow up to 4096px.
    const tallHtml = `<style>body{margin:0;background:#faf8f4;color:#1a1816;font-family:system-ui}.sec{height:600px;padding:32px}</style><main><section class="sec"><h1>Hero</h1></section><section class="sec"><h2>Section 2</h2></section><section class="sec"><h2>Section 3</h2></section><section class="sec"><h2>Footer</h2></section></main>`;
    const longOpId = `p1-add-fit-${'x'.repeat(175)}`; // >180 chars: tests derived fitOpId hashing < 200 chars
    const fitRes = await runDesignTool('design_update', 's1', {
      documentId: created.id,
      operationId: longOpId,
      operations: [{ type: 'add', name: 'Landing', width: 960, height: 500, html: tallHtml, fitToContent: 'height' }],
    });
    assert.ok(!fitRes.isError, fitRes.text);
    const fitJson = JSON.parse(fitRes.text);
    const landing = fitJson.boards.find((b) => b.name === 'Landing');
    assert.ok(landing.height >= 2380 && landing.height <= 2420, `expected fitted height ~2400 (not clamped/4096), got ${landing.height}`);
    assert.ok(fitJson.notes.some((n) => n.includes('fitToContent: fitted height')), `expected fit note: ${fitJson.notes}`);
    assert.equal(fitJson.pendingPreview.length, 1);

    // Idempotent retry with the same longOpId returns the fitted height cleanly (not stale 500px, no IDEMPOTENCY_KEY_REUSED).
    const retryRes = await runDesignTool('design_update', 's1', {
      documentId: created.id,
      operationId: longOpId,
      operations: [{ type: 'add', name: 'Landing', width: 960, height: 500, html: tallHtml, fitToContent: 'height' }],
    });
    assert.ok(!retryRes.isError, retryRes.text);
    const retryJson = JSON.parse(retryRes.text);
    assert.equal(retryJson.boards.find((b) => b.id === landing.id).height, landing.height, 'idempotent retry returns fitted revision');

    // Previewing clears pendingPreview for Landing.
    const prevRes = await runDesignTool('design_preview', 's1', {
      documentId: created.id,
      boardId: landing.id,
      revision: fitJson.revision,
    });
    assert.ok(!prevRes.isError, prevRes.text);
    assert.ok(!JSON.parse(prevRes.text).warnings.some((w) => /taller than the board/.test(w)));

    // Pure-fit placement with STALE expectedRevision must fail with REVISION_CONFLICT.
    const staleFit = await runDesignTool('design_update', 's1', {
      documentId: created.id,
      operationId: 'p1-stale-fit',
      operations: [{ type: 'placement', boardId: landing.id, expectedRevision: 0, fitToContent: 'height' }],
    });
    assert.equal(staleFit.isError, true);
    assert.match(staleFit.text, /REVISION_CONFLICT/);

    // Pure-fit placement with CURRENT expectedRevision succeeds AND re-flags pendingPreview when size changes.
    const shortCardRes = JSON.parse((await runDesignTool('design_update', 's1', {
      documentId: created.id,
      operationId: 'p1-short-card',
      operations: [{ type: 'add', name: 'ChipCard', width: 600, height: 500, html: '<div style="display:inline-block;width:240px;height:80px;padding:12px;background:#faf8f4;color:#1a1816">Compact</div>' }],
    })).text);
    const chip = shortCardRes.boards.find((b) => b.name === 'ChipCard');
    await runDesignTool('design_preview', 's1', { documentId: created.id, boardId: chip.id, revision: shortCardRes.revision });
    assert.deepEqual(pendingDesignPreviews('s1', getDesignRepository().read('s1', created.id)), []);

    const fitBothRes = JSON.parse((await runDesignTool('design_update', 's1', {
      documentId: created.id,
      operationId: 'p1-fit-both',
      operations: [{ type: 'placement', boardId: chip.id, expectedRevision: chip.placementRevision, fitToContent: 'both' }],
    })).text);
    const fittedChip = fitBothRes.boards.find((b) => b.id === chip.id);
    assert.ok(fittedChip.width >= 230 && fittedChip.width <= 260, `expected hugged width ~240, got ${fittedChip.width}`);
    assert.equal(fittedChip.height, 100, `expected <=100px card shrunk to 100, got ${fittedChip.height}`);
    assert.ok(fitBothRes.pendingPreview.some((p) => p.boardId === chip.id), 'placement fitToContent re-flags pendingPreview');

    // Pure-fit placement idempotent retry with same operationId returns the recorded fitted revision (no REVISION_CONFLICT).
    const fitBothRetry = await runDesignTool('design_update', 's1', {
      documentId: created.id,
      operationId: 'p1-fit-both',
      operations: [{ type: 'placement', boardId: chip.id, expectedRevision: chip.placementRevision, fitToContent: 'both' }],
    });
    assert.ok(!fitBothRetry.isError, fitBothRetry.text);
    assert.equal(JSON.parse(fitBothRetry.text).revision, fitBothRes.revision, 'pure-fit retry returns exact receipt revision');

    // Reusing the same operationId with a DIFFERENT pure-fit payload must fail with IDEMPOTENCY_KEY_REUSED.
    const fitKeyReused = await runDesignTool('design_update', 's1', {
      documentId: created.id,
      operationId: 'p1-fit-both',
      operations: [{ type: 'placement', boardId: chip.id, expectedRevision: chip.placementRevision, fitToContent: 'height' }],
    });
    assert.equal(fitKeyReused.isError, true, 'reusing operationId with different fitToContent must error');
    assert.match(fitKeyReused.text, /IDEMPOTENCY_KEY_REUSED/);

    // Mixed batch (title + pure-fit placement) idempotent retry with same operationId replays cleanly without REVISION_CONFLICT.
    const mixedTargetRes = JSON.parse((await runDesignTool('design_update', 's1', {
      documentId: created.id,
      operationId: 'p1-mixed-target',
      operations: [{ type: 'add', name: 'MixedTarget', width: 600, height: 220, html: '<main style="height:540px;background:#faf8f4;color:#1a1816">Mixed</main>' }],
    })).text);
    const mixedTarget = mixedTargetRes.boards.find((b) => b.name === 'MixedTarget');
    const mixedBatchArgs = {
      documentId: created.id,
      operationId: 'p1-mixed-batch',
      operations: [
        { type: 'title', title: 'Phase 1 Mixed Batch', expectedRevision: mixedTargetRes.revision },
        { type: 'placement', boardId: mixedTarget.id, expectedRevision: mixedTarget.placementRevision, fitToContent: 'height' },
      ],
    };
    const mixedFirst = await runDesignTool('design_update', 's1', mixedBatchArgs);
    assert.ok(!mixedFirst.isError, mixedFirst.text);
    const mixedFirstJson = JSON.parse(mixedFirst.text);
    assert.ok(mixedFirstJson.boards.find((b) => b.id === mixedTarget.id).height >= 530, 'mixed batch fitted target height');
    const mixedRetry = await runDesignTool('design_update', 's1', mixedBatchArgs);
    assert.ok(!mixedRetry.isError, `mixed batch retry should succeed, got: ${mixedRetry.text}`);
    assert.equal(JSON.parse(mixedRetry.text).revision, mixedFirstJson.revision, 'mixed batch retry returns fitted revision');

    // Interactive board with js (AegisBoard + data-aegis-for) waits for window.__aegisRuntime.ready before measuring fitToContent.
    const interactiveRes = await runDesignTool('design_update', 's1', {
      documentId: created.id,
      operationId: 'p1-interactive-fit',
      operations: [{
        type: 'add',
        name: 'InteractiveList',
        width: 720,
        height: 260,
        fitToContent: 'height',
        html: '<style>body{margin:0;background:#faf8f4;color:#1a1816}.row{height:90px;border-bottom:1px solid #ddd}</style><main><div data-aegis-for="item in items" class="row"><span data-aegis-text="item"></span></div></main>',
        js: 'class Board extends AegisBoard { state = { items: ["One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight"] }; }',
      }],
    });
    assert.ok(!interactiveRes.isError, interactiveRes.text);
    const interactiveBoard = JSON.parse(interactiveRes.text).boards.find((b) => b.name === 'InteractiveList');
    assert.ok(interactiveBoard.height >= 710 && interactiveBoard.height <= 750, `interactive board fitted after AegisBoard render (~728px), got ${interactiveBoard.height}`);

    // No-op fitToContent retry after a later unrelated commit must return the original revision, NOT the unrelated later commit.
    const exactFitRes = JSON.parse((await runDesignTool('design_update', 's1', {
      documentId: created.id,
      operationId: 'p1-exact-fit',
      operations: [{ type: 'add', name: 'ExactBox', width: 500, height: 300, html: '<main style="height:300px;background:#faf8f4">Exact</main>', fitToContent: 'height' }],
    })).text);
    const laterRes = JSON.parse((await runDesignTool('design_update', 's1', {
      documentId: created.id,
      operationId: 'p1-later-unrelated',
      operations: [{ type: 'title', title: 'Phase 1 Demo Renamed', expectedRevision: exactFitRes.revision }],
    })).text);
    assert.equal(laterRes.revision, exactFitRes.revision + 1);
    const exactRetry = JSON.parse((await runDesignTool('design_update', 's1', {
      documentId: created.id,
      operationId: 'p1-exact-fit',
      operations: [{ type: 'add', name: 'ExactBox', width: 500, height: 300, html: '<main style="height:300px;background:#faf8f4">Exact</main>', fitToContent: 'height' }],
    })).text);
    assert.equal(exactRetry.revision, exactFitRes.revision, 'no-op fit retry returns its own revision, not later unrelated commit');

    // Duplicate + add with fitToContent in ONE batch maps fitToContent to the ADDED board, NOT the duplicate!
    const dupAddRes = JSON.parse((await runDesignTool('design_update', 's1', {
      documentId: created.id,
      operationId: 'p1-dup-add',
      operations: [
        { type: 'duplicate', boardId: chip.id, expectedRevision: fittedChip.contentRevision },
        { type: 'add', name: 'TallAfterDup', width: 800, height: 300, html: '<main style="height:760px;background:#faf8f4;color:#1a1816">Tall</main>', fitToContent: 'height' },
      ],
    })).text);
    const dupBoard = dupAddRes.boards.find((b) => b.name.startsWith('ChipCard') && b.id !== chip.id);
    const tallAfterDup = dupAddRes.boards.find((b) => b.name === 'TallAfterDup');
    assert.equal(dupBoard.height, 100, 'duplicated board kept its own height');
    assert.ok(tallAfterDup.height >= 750 && tallAfterDup.height <= 780, `added board got fitted (~760), got ${tallAfterDup.height}`);

    // design_read surfaces existingStyle across boards.
    const readRes = JSON.parse((await runDesignTool('design_read', 's1', { documentId: created.id })).text);
    assert.ok(readRes.existingStyle && readRes.existingStyle.colors.some((c) => c.value === '#faf8f4'));

    // moveSessionDesigns migrates pendingPreview state cleanly.
    moveSessionDesigns('s1', 's2');
    const migratedDoc = getDesignRepository().read('s2', created.id);
    assert.ok(pendingDesignPreviews('s2', migratedDoc).length > 0, 'check-tracker state migrated from s1 to s2');
    assert.deepEqual(pendingDesignPreviews('s1', migratedDoc), [], 'old session check-tracker cleared');

    // design_verify only marks verified boards (<=6) as checked, leaving board #7+ pending!
    const extraOps = Array.from({ length: 5 }, (_, i) => ({
      type: 'add',
      name: `Extra ${i + 1}`,
      width: 400,
      height: 300,
      html: `<main style="padding:20px;background:#faf8f4"><h1>Extra ${i + 1}</h1></main>`,
    }));
    const manyDoc = JSON.parse((await runDesignTool('design_update', 's2', {
      documentId: created.id,
      operationId: 'p1-add-many',
      operations: extraOps,
    })).text);
    assert.ok(manyDoc.boards.length >= 8);
    await runDesignTool('design_verify', 's2', { documentId: created.id, review: false });
    const afterVerifyPending = pendingDesignPreviews('s2', getDesignRepository().read('s2', created.id));
    assert.ok(afterVerifyPending.length >= 2, `boards beyond verify's 6-board cap must remain pendingPreview (got ${afterVerifyPending.length})`);

    // ── Module 3: Keyless design_logos (strict parse5 SVG sanitizer + streaming cap + openWorld + abort) ──
    assert.equal(designToolNameOf('design_logos'), 'design_logos');
    assert.equal(designToolDisplay('design_logos', { query: 'stripe' }, 'pending')?.verb, 'Finding');
    const logosSpec = DESIGN_TOOL_SPECS.find((s) => s.name === 'design_logos');
    assert.equal(designToolAnnotations(logosSpec.readOnly, true, logosSpec.openWorld).openWorldHint, true, 'design_logos declares openWorldHint: true');
    assert.equal(resolveBrandDomain('a..b.com'), null, 'rejects malformed consecutive dots');
    assert.equal(resolveBrandDomain('stripe.com'), 'stripe.com');

    // Adversarial SVG bypass payloads must ALL be neutralized by parse5 allowlist sanitizer.
    const nestedScriptSvg = '<!DOCTYPE svg [<!ENTITY xxe "evil">]><svg/onload="alert(1)" viewBox="0 0 24 24"><scr<script></script>ipt>alert(2)</script></svg>';
    const sanitizedNested = sanitizeLogoSvg(nestedScriptSvg, '#112233');
    for (const forbidden of ['<script', 'onload', 'alert(', 'ENTITY']) {
      assert.ok(!sanitizedNested.toLowerCase().includes(forbidden.toLowerCase()), `nested SVG leaked "${forbidden}": ${sanitizedNested}`);
    }

    const adversarialSvg = [
      '<!DOCTYPE svg [<!ENTITY xxe "evil">]>',
      '<svg/onload="alert(1)" viewBox="0 0 24 24">',
      '<script>alert(2)</script>',
      '<style>@import url(https://evil.example/x); path{fill:url(https://evil.example/y)}</style>',
      '<set attributeName="onmouseover" to="alert(3)"/>',
      '<animate attributeName="href" values="javascript:alert(4)"/>',
      '<image href="https://evil.example/track.png" width="10" height="10"/>',
      '<a href=" &#x6a;avascript:alert(5)"><path fill="currentColor" d="M2 2h20v20H2z"/></a>',
      '<use href="https://evil.example/a.svg#x"/>',
      '<path style="fill:\\75 rl(https://evil.example/hex)" d="M1 1h2v2H1z"/>',
      '<path style="@import url(https://evil.example/imp)" d="M1 1h2v2H1z"/>',
      '<path style="background-image:image-set(\'https://evil.example/t.png\' 1x)" d="M1 1h2v2H1z"/>',
      '<path style="background:url(https://evil.example/z)" fill="currentColor" d="M4 4h16v16H4z"/>',
      '</svg>',
    ].join('');
    const sanitized = sanitizeLogoSvg(adversarialSvg, '#112233');
    for (const forbidden of ['<script', 'onload', 'alert(', '<style', '@import', '<set', '<animate', '<image', 'evil.example', 'javascript:', 'ENTITY', '\\75', 'image-set']) {
      assert.ok(!sanitized.toLowerCase().includes(forbidden.toLowerCase()), `sanitized SVG leaked "${forbidden}": ${sanitized}`);
    }
    assert.ok(sanitized.includes('d="M4 4h16v16H4z"') && sanitized.includes('#112233'), `safe path and mono color preserved: ${sanitized}`);

    const cacheDir = path.join(temp, 'logo-cache');
    let fetchCalls = 0;
    setLogoTestHooks({
      cacheDir,
      fetch: async (url, init) => {
        fetchCalls++;
        if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        const u = String(url);
        if (u.includes('/search?') && u.includes('query=stripe')) {
          return new Response(JSON.stringify({ icons: ['simple-icons:stripe', 'logos:stripe'] }), { status: 200 });
        }
        if (u.endsWith('/simple-icons/stripe.svg')) {
          return new Response(adversarialSvg, { status: 200, headers: { 'content-type': 'image/svg+xml' } });
        }
        if (u.endsWith('/logos/huge.svg')) {
          // Chunked stream >1MB with NO Content-Length header must abort mid-stream before OOM.
          let sent = 0;
          const stream = new ReadableStream({
            pull(ctrl) {
              if (sent >= 1_400_000) { ctrl.close(); return; }
              const chunk = new Uint8Array(200_000).fill(65);
              sent += chunk.byteLength;
              ctrl.enqueue(chunk);
            },
          });
          return new Response(stream, { status: 200 });
        }
        if (u.includes('/search?') && u.includes('query=obscureco')) {
          return new Response(JSON.stringify({ icons: [] }), { status: 200 });
        }
        if (u.includes('icons.duckduckgo.com/ip3/obscureco.com.ico')) {
          return new Response(tinyPng([20, 120, 220]), { status: 200 });
        }
        return new Response('not found', { status: 404 });
      },
    });

    const hugeRes = await runDesignTool('design_logos', 's2', { documentId: created.id, query: 'huge', pick: 'logos:huge' });
    assert.equal(hugeRes.isError, true);
    assert.match(hugeRes.text, /1 MB limit/);

    const logoReg = await runDesignTool('design_logos', 's2', { documentId: created.id, query: 'stripe', pick: 'simple-icons:stripe', color: '#ff5500' });
    assert.ok(!logoReg.isError, logoReg.text);
    const logoAssetMatch = /aegis-asset:(img_[0-9a-f]{16})/.exec(logoReg.text);
    assert.ok(logoAssetMatch);

    const beforeCalls = fetchCalls;
    await runDesignTool('design_logos', 's2', { documentId: created.id, query: 'stripe', pick: 'simple-icons:stripe', color: '#ff5500' });
    assert.equal(fetchCalls, beforeCalls, 'cached logo avoids network');

    const favReg = await runDesignTool('design_logos', 's2', { documentId: created.id, query: 'obscureco.com' });
    assert.ok(!favReg.isError, favReg.text);
    assert.match(favReg.text, /favicon:obscureco\.com[\s\S]*aegis-asset:img_[\s\S]*32px/);

    // Aborted signal must NOT fall through to DuckDuckGo favicon fetch, and direct fetchVectorLogo aborts BEFORE invoking fetchImpl.
    const ac = new AbortController();
    ac.abort();
    const abortedRes = await runDesignTool('design_logos', 's2', { documentId: created.id, query: 'obscureco.com' }, { signal: ac.signal });
    assert.equal(abortedRes.isError, true);
    const callsBeforeDirectAbort = fetchCalls;
    await assert.rejects(() => fetchVectorLogo('logos:never-cached', undefined, ac.signal), /abort/i);
    assert.equal(fetchCalls, callsBeforeDirectAbort, 'pre-aborted fetchVectorLogo throws before invoking fetchImpl');
    setLogoTestHooks({});

    // ── Module 4: Curated offline backgrounds (all 24 entries verified + default 4 thumbs + live render) ──
    assert.equal(designToolNameOf('design_backgrounds'), 'design_backgrounds');
    assert.equal(designToolDisplay('design_backgrounds', { selectId: 'obsidian-cobalt-arc' }, 'success')?.verb, 'Added');

    const allBgs = loadBackgroundCatalog();
    assert.equal(allBgs.length, 24, `expected 24 curated backgrounds, got ${allBgs.length}`);
    for (const entry of allBgs) {
      const thumb = readBackgroundThumb(entry);
      assert.ok(thumb && (thumb.mimeType === 'image/jpeg' || thumb.mimeType === 'image/png') && thumb.data.length > 500, `thumb valid: ${entry.id}`);
      const full = loadBackgroundImage(entry);
      assert.equal(full.width, 1600, `full width 1600: ${entry.id}`);
      assert.equal(full.height, 1000, `full height 1000: ${entry.id}`);
    }

    const browseDefault = await runDesignTool('design_backgrounds', 's2', { tone: 'dark', query: 'developer cobalt' });
    assert.ok(!browseDefault.isError, browseDefault.text);
    assert.equal(browseDefault.images.length, 4, 'default browse returns 4 thumbnails (matching Bubble 4-image cap)');
    assert.equal(designMcpContent(browseDefault).content.filter((c) => c.type === 'image').length, 4);

    const bgSelect = await runDesignTool('design_backgrounds', 's2', { documentId: created.id, selectId: 'obsidian-cobalt-arc' });
    assert.ok(!bgSelect.isError, bgSelect.text);
    const bgAssetMatch = /aegis-asset:(img_[0-9a-f]{16})/.exec(bgSelect.text);
    assert.ok(bgAssetMatch);
    assert.match(bgSelect.text, /background: linear-gradient\(/);

    const heroHtml = `<style>body{margin:0;color:#f5f7ff;font-family:"Geist",system-ui}.hero{min-height:560px;padding:64px;display:flex;flex-direction:column;justify-content:center;gap:20px;background:linear-gradient(90deg,rgba(10,12,16,.72) 0%,rgba(10,12,16,.2) 100%),url(aegis-asset:${bgAssetMatch[1]}) center/cover no-repeat}</style><main class="hero"><img src="aegis-asset:${logoAssetMatch[1]}" alt="Stripe" style="height:28px;width:auto;align-self:flex-start"><h1 style="margin:0;font-size:48px">Ship faster with confidence</h1></main>`;
    const heroUpdate = JSON.parse((await runDesignTool('design_update', 's2', {
      documentId: created.id,
      operationId: 'p1-hero',
      operations: [{ type: 'add', name: 'Hero', width: 1200, height: 560, html: heroHtml }],
    })).text);
    const heroBoard = heroUpdate.boards.find((b) => b.name === 'Hero');
    const heroPreview = await previewDesign('s2', created.id, heroBoard.id, heroUpdate.revision);
    assert.ok(!heroPreview.warnings.some((w) => /could not be loaded|renders empty/.test(w)), heroPreview.warnings.join(' | '));

    // clearDocumentChecks clears tracked state for a deleted document.
    clearDocumentChecks(created.id);
    assert.deepEqual(pendingDesignPreviews('s2', getDesignRepository().read('s2', created.id)), [], 'clearDocumentChecks clears pending previews for document');

    console.log(`PASS design phase 1 + Carbon review regressions: 2400px fit (${landing.height}px), <=100px shrink (${fittedChip.height}px), interactive fit (${interactiveBoard.height}px), idempotency, mixed-batch retry, concurrency, dup+add, moveSessionChecks, clearDocumentChecks, verify >6 cap, parse5 SVG XSS allowlist, streaming 1MB cap, all 24 backgrounds verified`);
  } catch (error) {
    console.error(error);
    code = 1;
  } finally {
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch {}
    app.exit(code);
  }
});
