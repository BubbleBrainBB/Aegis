// Phase 3 Design Canvas upgrades regression suite:
// - Module 1: Shared Canvas UX helpers (`extractCanvasFlowLinks`, shared `detectTokenDrift` & `syncBoardTokens`)
// - Module 2: Bespoke image generation (`design_generate_image`: zero-key graceful fallback, OpenAI b64 + cache,
//   Gemini Imagen, provider URL SSRF redirect blocking, abort guard, art-directed prompt enrichment, openWorldHint)
// - Module 3: Offline reference style extraction (`design_extract_style`: dark & light screenshot palette/OKLCH/tone/density,
//   registered assetId sampling, path/extension validation)
const { app, nativeImage } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-design-phase3-'));
app.setPath('userData', path.join(temp, 'profile'));
app.on('window-all-closed', () => {});
const dist = path.join(__dirname, '../../dist-electron');

function makeRectPng(width, height, bg, rects = []) {
  const bitmap = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let [r, g, b] = bg;
      for (const rect of rects) {
        if (x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h) {
          [r, g, b] = rect.color;
        }
      }
      bitmap.set([b, g, r, 255], (y * width + x) * 4);
    }
  }
  return nativeImage.createFromBitmap(bitmap, { width, height }).toPNG();
}

app.whenReady().then(async () => {
  let code = 0;
  try {
    const { extractCanvasFlowLinks, detectTokenDrift, syncBoardTokens } = require(`${dist}/shared/design-token-sync.js`);
    const { setGenerateImageTestHooks, buildDesignImagePrompt } = require(`${dist}/electron/design/generate-image.js`);
    const { extractStyleFromImageBytes, rgbToOklch } = require(`${dist}/electron/design/extract-style.js`);
    const { runDesignTool, designMcpContent, DESIGN_TOOL_SPECS, designToolAnnotations } = require(`${dist}/electron/design/tools.js`);
    const { previewDesign } = require(`${dist}/electron/design/service.js`);
    const { designToolDisplay } = require(`${dist}/ui/utils/design-tool-display.js`);
    const { designToolNameOf } = require(`${dist}/shared/design-tools.js`);

    // ── Module 1: Shared Canvas UX helpers ────────────────────────────────────
    const flowLinks = extractCanvasFlowLinks([
      {
        id: 'b1',
        name: 'Home',
        html: '<script>const x = \'data-aegis-goto="Fake"\';</script><!-- data-aegis-goto="Comment" --><code>data-aegis-goto="TextNode"</code><div x-data-aegis-goto="Prefixed"></div><button data-aegis-goto=Pricing>Unquoted</button><button data-aegis-goto="Pricing">Go again</button><button data-aegis-goto="Plans &amp; Billing">Entity</button><button data-aegis-goto="{{ dyn }}">Dyn</button><button data-aegis-goto="MissingPage">Broken</button>',
      },
      { id: 'b2', name: 'Pricing', html: '<button DATA-AEGIS-GOTO="home">Back</button>' },
      { id: 'b3', name: 'Plans & Billing', html: '' },
    ]);
    assert.equal(flowLinks.length, 4, `expected 4 deduplicated links (Pricing, Plans & Billing, MissingPage, home), got ${JSON.stringify(flowLinks)}`);
    assert.equal(flowLinks.filter((l) => l.resolved).length, 3);
    assert.equal(flowLinks.filter((l) => !l.resolved).length, 1);
    assert.equal(flowLinks.find((l) => !l.resolved).target, 'MissingPage');

    const drift = detectTokenDrift({
      boards: [
        { id: 'b1', name: 'Home', html: '<style>:root{--accent:#2563eb}</style>' },
        { id: 'b2', name: 'Pricing', html: '<style>:root{--accent:#dc2626}</style>' },
      ],
    });
    assert.equal(drift.length, 1);
    assert.equal(drift[0].token, '--accent');
    // Case-sensitive CSS custom properties (--bg vs --BG) must NOT clobber each other.
    const syncedCase = syncBoardTokens('<style>:root { --bg: #000; --BG: #fff; }</style>', new Map([['--bg', '#111'], ['--BG', '#eee']]));
    assert.match(syncedCase.html, /--bg: #111; --BG: #eee;/);

    // ── Module 2: Bespoke image generation (`design_generate_image`) ──────────
    assert.equal(designToolNameOf('design_generate_image'), 'design_generate_image');
    assert.equal(designToolDisplay('design_generate_image', { name: 'hero-3d' }, 'pending')?.verb, 'Generating');
    const genSpec = DESIGN_TOOL_SPECS.find((s) => s.name === 'design_generate_image');
    assert.equal(designToolAnnotations(genSpec.readOnly, true, genSpec.openWorld).openWorldHint, true, 'design_generate_image declares openWorldHint: true');

    const enriched = buildDesignImagePrompt({ prompt: 'Ceramic coffee dripper on slate', style: '3d-product', palette: ['#1a1816', '#d97706'] });
    assert.match(enriched, /3D product render[\s\S]*#1a1816, #d97706[\s\S]*no embedded text/);

    const created = JSON.parse((await runDesignTool('design_create', 's1', { title: 'Phase 3 Demo', operationId: 'p3-create' })).text);

    // Zero-key graceful fallback (does NOT return isError crash; guides agent to keyless fallbacks).
    setGenerateImageTestHooks({ env: {}, cacheDir: path.join(temp, 'gen-cache') });
    const noKeyRes = await runDesignTool('design_generate_image', 's1', {
      documentId: created.id,
      prompt: 'Floating matte glass cube',
      style: '3d-product',
    });
    assert.ok(!noKeyRes.isError, noKeyRes.text);
    assert.match(noKeyRes.text, /No image-generation API key is configured[\s\S]*design_photos/);

    // OpenAI base64 generation + disk cache deduplication + thumbnail attachment + live render.
    const genSamplePng = makeRectPng(120, 80, [24, 30, 48], [{ x: 30, y: 20, w: 60, h: 40, color: [59, 130, 246] }]);
    let genFetchCalls = 0;
    setGenerateImageTestHooks({
      env: { OPENAI_API_KEY: 'sk-test-openai' },
      cacheDir: path.join(temp, 'gen-cache'),
      fetch: async (url, init) => {
        genFetchCalls++;
        assert.equal(String(url), 'https://api.openai.com/v1/images/generations');
        assert.equal(init.headers.Authorization, 'Bearer sk-test-openai');
        const body = JSON.parse(init.body);
        assert.equal(body.size, '1536x1024');
        return new Response(JSON.stringify({ data: [{ b64_json: genSamplePng.toString('base64') }] }), { status: 200 });
      },
    });
    const openaiRes = await runDesignTool('design_generate_image', 's1', {
      documentId: created.id,
      prompt: 'Sculptural matte glass prism',
      style: '3d-product',
      aspectRatio: '16:9',
      palette: ['#181e30', '#3b82f6'],
      name: 'hero-prism',
    });
    assert.ok(!openaiRes.isError, openaiRes.text);
    const genAssetId = /aegis-asset:(img_[0-9a-f]{16})/.exec(openaiRes.text)?.[1];
    assert.ok(genAssetId, `expected aegis-asset ref: ${openaiRes.text}`);
    assert.equal(openaiRes.images.length, 1, 'attaches preview thumbnail');
    assert.equal(designMcpContent(openaiRes).content.filter((c) => c.type === 'image').length, 1);

    // Retry with identical prompt hits disk cache without calling fetch AND returns exact same content-addressed asset id (no JPEG re-encode).
    const callsBeforeCache = genFetchCalls;
    const cachedGenRes = await runDesignTool('design_generate_image', 's1', {
      documentId: created.id,
      prompt: 'Sculptural matte glass prism',
      style: '3d-product',
      aspectRatio: '16:9',
      palette: ['#181e30', '#3b82f6'],
      name: 'hero-prism',
    });
    assert.ok(!cachedGenRes.isError, cachedGenRes.text);
    assert.equal(genFetchCalls, callsBeforeCache, 'cached generated image avoids second API call');
    assert.match(cachedGenRes.text, /cached/);
    const cachedAssetId = /aegis-asset:(img_[0-9a-f]{16})/.exec(cachedGenRes.text)?.[1];
    assert.equal(cachedAssetId, genAssetId, 'cache hit preserves exact asset hash (no generational JPEG re-encode)');

    // Invalid documentId is rejected BEFORE invoking paid fetch!
    const callsBeforeInvalidDoc = genFetchCalls;
    const invalidDocRes = await runDesignTool('design_generate_image', 's1', {
      documentId: 'nonexistent-doc',
      prompt: 'Should never hit API',
    });
    assert.equal(invalidDocRes.isError, true);
    assert.equal(genFetchCalls, callsBeforeInvalidDoc, 'invalid documentId must fail BEFORE calling external image API');

    // Invalid AEGIS_IMAGE_API_URL fails closed (does NOT fall through to OPENAI_API_KEY), and upstream error scrubs API keys + sets isError: true.
    let leakedCallHit = false;
    setGenerateImageTestHooks({
      env: { AEGIS_IMAGE_API_URL: 'https://169.254.169.254/v1/images', OPENAI_API_KEY: 'sk-secret-must-not-run' },
      cacheDir: path.join(temp, 'gen-cache-fc'),
      fetch: async () => { leakedCallHit = true; return new Response('nope', { status: 500 }); },
    });
    const badCustomUrl = await runDesignTool('design_generate_image', 's1', { documentId: created.id, prompt: 'Fail closed test' });
    assert.equal(badCustomUrl.isError, true);
    assert.equal(leakedCallHit, false, 'invalid AEGIS_IMAGE_API_URL must fail closed without falling through to OpenAI');

    // POST 307 redirect on custom endpoint is blocked; HTTP 401 error scrubs API key from returned text and sets isError: true.
    setGenerateImageTestHooks({
      env: { AEGIS_IMAGE_API_URL: 'http://127.0.0.1:9999/v1/images', AEGIS_IMAGE_API_KEY: 'sk-supersecret123456' },
      cacheDir: path.join(temp, 'gen-cache-redir-post'),
      fetch: async () => new Response(null, { status: 307, headers: { location: 'http://169.254.169.254/latest' } }),
    });
    const postRedir = await runDesignTool('design_generate_image', 's1', { documentId: created.id, prompt: 'POST redirect test' });
    assert.equal(postRedir.isError, true);
    assert.match(postRedir.text, /redirects are blocked/);

    setGenerateImageTestHooks({
      env: { OPENAI_API_KEY: 'sk-proj-secretvalue9999' },
      cacheDir: path.join(temp, 'gen-cache-scrub'),
      fetch: async () => new Response(JSON.stringify({ error: { message: 'Incorrect API key provided: sk-proj-secretvalue9999 (Bearer sk-proj-secretvalue9999)' } }), { status: 401 }),
    });
    const errScrub = await runDesignTool('design_generate_image', 's1', { documentId: created.id, prompt: 'Error scrub test' });
    assert.equal(errScrub.isError, true, 'provider_error must return isError: true');
    assert.ok(!errScrub.text.includes('sk-proj-secretvalue9999'), `API key must be scrubbed from error: ${errScrub.text}`);
    assert.match(errScrub.text, /\[REDACTED\]/);

    // Gemini Imagen provider flow.
    setGenerateImageTestHooks({
      env: { GEMINI_API_KEY: 'gm-test-key' },
      cacheDir: path.join(temp, 'gen-cache-gm'),
      fetch: async (url, init) => {
        assert.match(String(url), /generativelanguage\.googleapis\.com[\s\S]*imagen-3\.0-generate-002:predict/);
        assert.equal(init.headers['x-goog-api-key'], 'gm-test-key');
        return new Response(JSON.stringify({ predictions: [{ bytesBase64Encoded: genSamplePng.toString('base64') }] }), { status: 200 });
      },
    });
    const geminiRes = await runDesignTool('design_generate_image', 's1', {
      documentId: created.id,
      prompt: 'Minimalist ceramic vessel',
      aspectRatio: '1:1',
    });
    assert.ok(!geminiRes.isError, geminiRes.text);
    assert.match(geminiRes.text, /via gemini/);

    // Provider-returned URL redirecting to private IP is blocked BEFORE contacting 127.0.0.1.
    let privateHit = false;
    setGenerateImageTestHooks({
      env: { OPENAI_API_KEY: 'sk-test-redir' },
      cacheDir: path.join(temp, 'gen-cache-sec'),
      fetch: async (url) => {
        const u = String(url);
        if (u.includes('127.0.0.1')) { privateHit = true; return new Response('SECRET', { status: 200 }); }
        if (u.includes('api.openai.com')) return new Response(JSON.stringify({ data: [{ url: 'https://cdn.example.org/gen-redir' }] }), { status: 200 });
        if (u.endsWith('/gen-redir')) return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/secret' } });
        return new Response('404', { status: 404 });
      },
    });
    const redirGen = await runDesignTool('design_generate_image', 's1', {
      documentId: created.id,
      prompt: 'SSRF redirect test',
    });
    assert.equal(redirGen.isError, true);
    assert.match(redirGen.text, /Blocked unsafe generated image redirect/);
    assert.equal(privateHit, false);

    // Pre-aborted signal throws before fetch.
    const ac = new AbortController();
    ac.abort();
    const abortedGen = await runDesignTool('design_generate_image', 's1', { documentId: created.id, prompt: 'Aborted' }, { signal: ac.signal });
    assert.equal(abortedGen.isError, true);
    setGenerateImageTestHooks({});

    // ── Module 3: Offline reference style extraction (`design_extract_style`) ──
    assert.equal(designToolNameOf('design_extract_style'), 'design_extract_style');
    assert.equal(designToolDisplay('design_extract_style', { path: '/tmp/ref.png' }, 'success')?.verb, 'Sampled');
    const extractSpec = DESIGN_TOOL_SPECS.find((s) => s.name === 'design_extract_style');
    assert.equal(extractSpec.readOnly, true);

    // OKLCH conversion sanity check: white L≈1, black L≈0, vivid blue C>0.15.
    assert.ok(rgbToOklch([255, 255, 255]).l > 0.99);
    assert.ok(rgbToOklch([0, 0, 0]).l < 0.01);
    assert.ok(rgbToOklch([37, 99, 235]).c > 0.15);

    // Dark reference screenshot with cobalt accent and crisp light text band.
    const darkRefPng = makeRectPng(240, 160, [16, 20, 30], [
      { x: 24, y: 24, w: 192, h: 48, color: [26, 32, 46] },
      { x: 36, y: 88, w: 68, h: 30, color: [37, 99, 235] },
      { x: 36, y: 36, w: 120, h: 12, color: [244, 246, 250] },
    ]);
    const darkRefPath = path.join(temp, 'dark-ref.png');
    fs.writeFileSync(darkRefPath, darkRefPng);

    const darkStyle = extractStyleFromImageBytes(darkRefPng);
    assert.equal(darkStyle.tone, 'dark', `expected dark tone, got ${darkStyle.tone}`);
    assert.ok(darkStyle.ground.l < 0.25, `expected dark ground L<0.25, got ${darkStyle.ground.l}`);
    assert.ok(darkStyle.ink.l > 0.85, `expected light ink L>0.85, got ${darkStyle.ink.l}`);
    assert.ok(darkStyle.accents.length >= 1 && darkStyle.accents[0].c >= 0.12, `expected vivid accent, got ${JSON.stringify(darkStyle.accents)}`);

    const darkToolRes = await runDesignTool('design_extract_style', 's1', { path: darkRefPath });
    assert.ok(!darkToolRes.isError, darkToolRes.text);
    assert.match(darkToolRes.text, /Tone: dark/);
    assert.match(darkToolRes.text, /:root \{[\s\S]*--bg:[\s\S]*--accent:/);
    assert.equal(darkToolRes.images.length, 1, 'attaches reference thumbnail');

    // Light reference screenshot with warm paper ground and amber accent.
    const lightRefPng = makeRectPng(240, 160, [250, 248, 244], [
      { x: 28, y: 28, w: 184, h: 52, color: [240, 236, 228] },
      { x: 40, y: 96, w: 72, h: 28, color: [217, 119, 6] },
      { x: 40, y: 40, w: 110, h: 12, color: [26, 24, 22] },
    ]);
    const lightStyle = extractStyleFromImageBytes(lightRefPng);
    assert.equal(lightStyle.tone, 'light');
    assert.ok(lightStyle.ground.l > 0.92);
    assert.ok(lightStyle.ink.l < 0.25);
    assert.ok(lightStyle.accents.length >= 1);

    // Sampling a registered design asset via documentId + assetId works cleanly.
    const assetStyleRes = await runDesignTool('design_extract_style', 's1', { documentId: created.id, assetId: `aegis-asset:${genAssetId}` });
    assert.ok(!assetStyleRes.isError, assetStyleRes.text);
    assert.match(assetStyleRes.text, /Tone: dark[\s\S]*:root \{/);

    // Security: rejects relative paths, non-PNG/JPEG files, symlinks, pixel bombs, and SVG assets.
    const relErr = await runDesignTool('design_extract_style', 's1', { path: 'relative/ref.png' });
    assert.equal(relErr.isError, true);
    const txtPath = path.join(temp, 'notes.txt');
    fs.writeFileSync(txtPath, 'not an image');
    const extErr = await runDesignTool('design_extract_style', 's1', { path: txtPath });
    assert.equal(extErr.isError, true);
    const symlinkPath = path.join(temp, 'link-ref.png');
    fs.symlinkSync(darkRefPath, symlinkPath);
    const symErr = await runDesignTool('design_extract_style', 's1', { path: symlinkPath });
    assert.equal(symErr.isError, true);
    assert.match(symErr.text, /not a regular image file/);

    // Pixel-bomb PNG header (30000x30000) is rejected BEFORE nativeImage decodes it.
    const bombPng = Buffer.from(darkRefPng);
    bombPng.writeUInt32BE(30000, 16);
    bombPng.writeUInt32BE(30000, 20);
    assert.throws(() => extractStyleFromImageBytes(bombPng), /megapixels/);

    // 1x1 solid PNG works; all-transparent PNG throws cleanly; semi-transparent white PNG un-premultiplies to light (NOT dark gray!).
    const onePx = makeRectPng(1, 1, [250, 248, 244]);
    assert.equal(extractStyleFromImageBytes(onePx).tone, 'light');
    const emptyBmp = Buffer.alloc(4 * 4 * 4, 0);
    const transparentPng = nativeImage.createFromBitmap(emptyBmp, { width: 4, height: 4 }).toPNG();
    assert.throws(() => extractStyleFromImageBytes(transparentPng), /no visible opaque pixels/);
    const semiWhiteBmp = Buffer.alloc(16 * 16 * 4);
    for (let i = 0; i < 16 * 16; i++) semiWhiteBmp.set([64, 64, 64, 64], i * 4); // premultiplied rgba(255,255,255,0.25)
    const semiWhitePng = nativeImage.createFromBitmap(semiWhiteBmp, { width: 16, height: 16 }).toPNG();
    assert.equal(extractStyleFromImageBytes(semiWhitePng).tone, 'light', 'premultiplied translucent white must un-premultiply to light');

    // SVG registered asset returns a clear unsupported-format error.
    const svgReg = await runDesignTool('design_add_image', 's1', {
      documentId: created.id,
      name: 'mark.svg',
      dataUrl: `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/></svg>').toString('base64')}`,
    });
    const svgAssetId = /aegis-asset:(img_[0-9a-f]{16})/.exec(svgReg.text)?.[1];
    const svgStyleErr = await runDesignTool('design_extract_style', 's1', { documentId: created.id, assetId: svgAssetId });
    assert.equal(svgStyleErr.isError, true);
    assert.match(svgStyleErr.text, /SVG/);

    // End-to-end live render using generated asset + extracted :root tokens.
    const boardRes = JSON.parse((await runDesignTool('design_update', 's1', {
      documentId: created.id,
      operationId: 'p3-render-board',
      operations: [{
        type: 'add',
        name: 'ReferenceInspired',
        width: 800,
        height: 460,
        html: `<style>${darkStyle.rootCss} body{margin:0;padding:32px;background:var(--bg);color:var(--ink);font-family:system-ui}</style><main><h1 style="margin:0 0 16px">Inspired Hero</h1><img src="aegis-asset:${genAssetId}" alt="Prism" style="width:360px;height:240px;object-fit:cover;display:block;border-radius:12px"></main>`,
      }],
    })).text);
    const board = boardRes.boards.find((b) => b.name === 'ReferenceInspired');
    const prev = await previewDesign('s1', created.id, board.id, boardRes.revision);
    assert.deepEqual(prev.warnings, [], `board built from extracted style + generated asset should have zero warnings: ${prev.warnings.join(' | ')}`);

    console.log('PASS design phase 3: Canvas UX shared flow/token helpers, design_generate_image (zero-key/OpenAI+cache/Gemini/SSRF/abort), design_extract_style (dark/light OKLCH+density/assetId/path guards), live render');
  } catch (error) {
    console.error(error);
    code = 1;
  } finally {
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch {}
    app.exit(code);
  }
});
