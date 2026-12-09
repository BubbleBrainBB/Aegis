// Phase 2 Design Canvas upgrades regression suite:
// - Module 1: keyless real photography (`design_photos`: Openverse, Wikimedia fallback, optional Unsplash env,
//   SSRF host blocking, streaming byte cap, 4 JPEG thumbs, local aegis-asset registration & live render)
// - Module 2: render-checks hard visual metrics (WCAG 2.1 contrast with alpha & gradient skip,
//   image aspect-ratio distortion vs object-fit: cover, tiny body text, mobile tap targets)
// - Module 3: cross-board prototype flow graph (`data-aegis-goto` validation in write-notes, design_read, design_verify)
//   & token drift detection + atomic `sync_tokens` operation with idempotent retry
// - Module 4: clean code handoff (`format: "clean-html"` & `format: "react"`, starter chrome unwrap,
//   asset path rewriting, tokens.css, JSX conversion, default backward compatibility)
const { app, nativeImage } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-design-phase2-'));
app.setPath('userData', path.join(temp, 'profile'));
app.on('window-all-closed', () => {});
const dist = path.join(__dirname, '../../dist-electron');

function makePng(width, height, [r, g, b]) {
  const bitmap = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) bitmap.set([b, g, r, 255], i * 4);
  return nativeImage.createFromBitmap(bitmap, { width, height }).toPNG();
}

app.whenReady().then(async () => {
  let code = 0;
  try {
    const { setPhotoTestHooks, isSafePhotoUrl, clearPhotoMemoryCache } = require(`${dist}/electron/design/photos.js`);
    const { extractDocumentFlows, detectTokenDrift, syncBoardTokens } = require(`${dist}/electron/design/flow.js`);
    const { setDesignReviewer, verifyDesign } = require(`${dist}/electron/design/verify.js`);
    const { handOffDesign, cleanBoardHtml, boardToReactComponent } = require(`${dist}/electron/design/handoff.js`);
    const { setDesignProjectRoot } = require(`${dist}/electron/design/styles.js`);
    const { designStarter } = require(`${dist}/electron/design/starters.js`);
    const { runDesignTool, designMcpContent, DESIGN_TOOL_SPECS, designToolAnnotations } = require(`${dist}/electron/design/tools.js`);
    const { previewDesign, getDesignRepository } = require(`${dist}/electron/design/service.js`);
    const { designToolDisplay } = require(`${dist}/ui/utils/design-tool-display.js`);
    const { designToolNameOf } = require(`${dist}/shared/design-tools.js`);

    // ── Module 1: Keyless real photography (`design_photos`) ──────────────────
    assert.equal(designToolNameOf('design_photos'), 'design_photos');
    assert.equal(designToolDisplay('design_photos', { query: 'coffee' }, 'pending')?.verb, 'Searching');
    assert.equal(designToolDisplay('design_photos', { selectId: 'openverse_1' }, 'success')?.verb, 'Added');
    const photosSpec = DESIGN_TOOL_SPECS.find((s) => s.name === 'design_photos');
    assert.equal(designToolAnnotations(photosSpec.readOnly, true, photosSpec.openWorld).openWorldHint, true, 'design_photos declares openWorldHint: true');

    // SSRF guard rejects non-HTTPS, localhost, private/metadata IPs, and credentialed URLs.
    for (const bad of [
      'http://images.example.com/a.jpg',
      'https://localhost/a.jpg',
      'https://localhost./a.jpg',
      'https://foo.local./a.jpg',
      'https://127.0.0.1/a.jpg',
      'https://2130706433/a.jpg',
      'https://169.254.169.254/latest/meta-data/',
      'https://10.0.0.5/secret.jpg',
      'https://192.168.1.10/a.jpg',
      'https://172.16.0.1/a.jpg',
      'https://[::1]/a.jpg',
      'https://[::127.0.0.1]/a.jpg',
      'https://user:pass@images.example.com/a.jpg',
    ]) {
      assert.equal(isSafePhotoUrl(bad), false, `SSRF guard must block ${bad}`);
    }
    assert.equal(isSafePhotoUrl('https://images.unsplash.com/photo-123.jpg'), true);

    const createdRes = await runDesignTool('design_create', 's1', { title: 'Phase 2 Demo', operationId: 'p2-create' });
    assert.ok(!createdRes.isError, createdRes.text);
    const created = JSON.parse(createdRes.text);

    const photoCacheDir = path.join(temp, 'photo-cache');
    const sampleThumbPng = makePng(64, 48, [40, 110, 190]);
    const sampleFullPng = makePng(120, 80, [50, 130, 210]);
    let failOpenverse = false;
    let photoFetchCalls = 0;

    setPhotoTestHooks({
      cacheDir: photoCacheDir,
      env: {},
      fetch: async (url, init) => {
        photoFetchCalls++;
        if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        const u = String(url);
        if (u.startsWith('https://api.openverse.org/')) {
          if (failOpenverse) return new Response('unavailable', { status: 503 });
          return new Response(
            JSON.stringify({
              results: [1, 2, 3, 4].map((n) => ({
                id: `ov-${n}`,
                title: `Artisan coffee bar ${n}`,
                creator: `Photographer ${n}`,
                license: 'by',
                license_version: '4.0',
                width: 1600,
                height: 1067,
                thumbnail: `https://cdn.example.org/thumb-${n}.png`,
                url: `https://cdn.example.org/full-${n}.png`,
              })),
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (u.startsWith('https://commons.wikimedia.org/')) {
          return new Response(
            JSON.stringify({
              query: {
                pages: {
                  '99': {
                    pageid: 99,
                    title: 'File:Minimal_Studio_Desk.jpg',
                    imageinfo: [{
                      url: 'https://upload.wikimedia.org/full-desk.png',
                      thumburl: 'https://upload.wikimedia.org/thumb-desk.png',
                      width: 1800,
                      height: 1200,
                      mime: 'image/jpeg',
                      extmetadata: {
                        Artist: { value: '<span>Alex Rivera</span>' },
                        LicenseShortName: { value: 'CC BY-SA 4.0' },
                      },
                    }],
                  },
                },
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (u.startsWith('https://api.unsplash.com/')) {
          return new Response(
            JSON.stringify({
              results: [{
                id: 'un-42',
                alt_description: 'Editorial workspace',
                width: 2400,
                height: 1600,
                user: { name: 'Maya Lin' },
                urls: { small: 'https://images.unsplash.com/thumb-42.png', regular: 'https://images.unsplash.com/full-42.png' },
              }],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (u.includes('thumb-')) return new Response(sampleThumbPng, { status: 200, headers: { 'content-type': 'image/png' } });
        if (u.includes('full-')) return new Response(sampleFullPng, { status: 200, headers: { 'content-type': 'image/png' } });
        return new Response('not found', { status: 404 });
      },
    });

    // Browse Openverse (zero-key default) returns 4 JPEG thumbnails.
    const browseRes = await runDesignTool('design_photos', 's1', { query: 'artisan coffee', orientation: 'landscape' });
    assert.ok(!browseRes.isError, browseRes.text);
    assert.equal(browseRes.images.length, 4, 'browse returns 4 thumbnails');
    assert.equal(designMcpContent(browseRes).content.filter((c) => c.type === 'image').length, 4);
    assert.match(browseRes.text, /via openverse/);
    const firstPhotoId = /1\.\s+(openverse_[^\s]+)/.exec(browseRes.text)?.[1];
    assert.ok(firstPhotoId, `expected openverse id in: ${browseRes.text}`);

    // Arbitrary/unknown selectId is refused (no SSRF!).
    const badSelect = await runDesignTool('design_photos', 's1', { documentId: created.id, selectId: 'https://127.0.0.1/evil.jpg' });
    assert.equal(badSelect.isError, true);
    assert.match(badSelect.text, /Unknown photo/);

    // Valid selectId registers locally as aegis-asset:img_…
    const selectRes = await runDesignTool('design_photos', 's1', { documentId: created.id, selectId: firstPhotoId });
    assert.ok(!selectRes.isError, selectRes.text);
    const photoAssetId = /aegis-asset:(img_[0-9a-f]{16})/.exec(selectRes.text)?.[1];
    assert.ok(photoAssetId, `expected aegis-asset ref in: ${selectRes.text}`);
    assert.match(selectRes.text, /object-fit:cover/);

    // Wikimedia fallback when Openverse returns 503.
    failOpenverse = true;
    const wikiRes = await runDesignTool('design_photos', 's1', { query: 'minimal desk', count: 2 });
    assert.ok(!wikiRes.isError, wikiRes.text);
    assert.match(wikiRes.text, /via wikimedia/);
    assert.equal(wikiRes.images.length, 1);

    // Optional UNSPLASH_ACCESS_KEY automatically routes to Unsplash first.
    setPhotoTestHooks({
      cacheDir: photoCacheDir,
      env: { UNSPLASH_ACCESS_KEY: 'test-key-123' },
      fetch: async (url) => {
        const u = String(url);
        if (u.startsWith('https://api.unsplash.com/')) {
          return new Response(
            JSON.stringify({
              results: [{
                id: 'un-42',
                alt_description: 'Editorial workspace',
                width: 2400,
                height: 1600,
                user: { name: 'Maya Lin' },
                urls: { small: 'https://images.unsplash.com/thumb-42.png', regular: 'https://images.unsplash.com/full-42.png' },
              }],
            }),
            { status: 200 },
          );
        }
        return new Response(sampleThumbPng, { status: 200 });
      },
    });
    const unsplashRes = await runDesignTool('design_photos', 's1', { query: 'editorial workspace', count: 1 });
    assert.ok(!unsplashRes.isError, unsplashRes.text);
    assert.match(unsplashRes.text, /via unsplash/);

    // Pre-aborted signal throws before invoking fetch.
    const ac = new AbortController();
    ac.abort();
    const callsBeforeAbort = photoFetchCalls;
    const abortedPhoto = await runDesignTool('design_photos', 's1', { query: 'aborted' }, { signal: ac.signal });
    assert.equal(abortedPhoto.isError, true);
    assert.equal(photoFetchCalls, callsBeforeAbort);

    // 302 redirect to private IP is blocked BEFORE fetching the private host; streaming >8MB full-res is rejected;
    // partial thumbnail failure keeps candidates & thumbs 1:1 aligned.
    let privateHostHit = false;
    setPhotoTestHooks({
      cacheDir: path.join(temp, 'photo-cache-sec'),
      env: {},
      fetch: async (url) => {
        const u = String(url);
        if (u.includes('127.0.0.1')) { privateHostHit = true; return new Response('SECRET', { status: 200 }); }
        if (u.startsWith('https://api.openverse.org/')) {
          return new Response(JSON.stringify({
            results: [
              { id: 'redir-1', title: 'Redirect shot', creator: 'A', license: 'by', width: 1200, height: 800, thumbnail: 'https://cdn.example.org/ok-1.png', url: 'https://cdn.example.org/redir-full' },
              { id: 'broken-thumb', title: 'Broken thumb shot', creator: 'B', license: 'by', width: 1200, height: 800, thumbnail: 'https://cdn.example.org/bad-thumb.png', url: 'https://cdn.example.org/ok-full.png' },
              { id: 'huge-1', title: 'Huge shot', creator: 'C', license: 'by', width: 1200, height: 800, thumbnail: 'https://cdn.example.org/ok-2.png', url: 'https://cdn.example.org/huge-full' },
            ],
          }), { status: 200 });
        }
        if (u.endsWith('/ok-1.png') || u.endsWith('/ok-2.png')) return new Response(sampleThumbPng, { status: 200 });
        if (u.endsWith('/bad-thumb.png')) return new Response('fail', { status: 500 });
        if (u.endsWith('/redir-full')) return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/secret' } });
        if (u.endsWith('/huge-full')) {
          let sent = 0;
          const stream = new ReadableStream({
            pull(ctrl) {
              if (sent >= 9_000_000) { ctrl.close(); return; }
              const chunk = new Uint8Array(500_000).fill(65);
              sent += chunk.byteLength;
              ctrl.enqueue(chunk);
            },
          });
          return new Response(stream, { status: 200 });
        }
        return new Response('not found', { status: 404 });
      },
    });
    const secBrowse = await runDesignTool('design_photos', 's1', { query: 'sec test', count: 3 });
    assert.ok(!secBrowse.isError, secBrowse.text);
    assert.equal(secBrowse.images.length, 2, 'broken thumb dropped so candidates and thumbs stay 1:1 aligned');
    assert.ok(!secBrowse.text.includes('Broken thumb shot'), 'failed-thumb candidate omitted from numbered list');
    const redirId = /1\.\s+(openverse_[^\s]+)/.exec(secBrowse.text)?.[1];
    const hugeId = /2\.\s+(openverse_[^\s]+)/.exec(secBrowse.text)?.[1];
    const redirRes = await runDesignTool('design_photos', 's1', { documentId: created.id, selectId: redirId });
    assert.equal(redirRes.isError, true);
    assert.match(redirRes.text, /Blocked unsafe photo redirect/);
    assert.equal(privateHostHit, false, 'private IP must never be contacted on redirect');
    const hugePhotoRes = await runDesignTool('design_photos', 's1', { documentId: created.id, selectId: hugeId });
    assert.equal(hugePhotoRes.isError, true);
    assert.match(hugePhotoRes.text, /exceeds .* KB limit/);

    setPhotoTestHooks({});
    clearPhotoMemoryCache();

    // ── Module 2: Render-checks hard visual metrics ───────────────────────────
    // Square 16x16 image stretched to 400x80 (5x distortion) + low-contrast text + tiny body text + small mobile tap target.
    const squareAsset = getDesignRepository().addAsset('s1', created.id, {
      bytes: makePng(64, 64, [30, 80, 140]),
      mime: 'image/png',
      name: 'square.png',
      width: 64,
      height: 64,
    });
    const badVisualHtml = `<style>body{margin:0;padding:16px;background:#ffffff;font-family:system-ui}</style><main>
      <p data-aegis-node-id="n-low" style="color:#c8c8c8;font-size:15px">Hard to read low contrast subtitle text</p>
      <p data-aegis-node-id="n-tiny" style="color:#1a1816;font-size:9px">This body paragraph is way too small to read comfortably</p>
      <img data-aegis-node-id="n-stretch" src="aegis-asset:${squareAsset.id}" alt="Stretched" style="width:340px;height:70px;display:block">
      <button data-aegis-node-id="n-tap" style="width:22px;height:20px;font-size:10px;background:#1a1816;color:#fff;border:0">Go</button>
    </main>`;
    const badBoardDoc = JSON.parse((await runDesignTool('design_update', 's1', {
      documentId: created.id,
      operationId: 'p2-bad-visual',
      operations: [{ type: 'add', name: 'VisualAudit', width: 390, height: 420, html: badVisualHtml }],
    })).text);
    const badBoard = badBoardDoc.boards.find((b) => b.name === 'VisualAudit');
    const badPreview = await previewDesign('s1', created.id, badBoard.id, badBoardDoc.revision);
    assert.ok(badPreview.warnings.some((w) => w.includes('Low contrast') && w.includes('#n-low')), `expected low contrast warning: ${badPreview.warnings.join(' | ')}`);
    assert.ok(badPreview.warnings.some((w) => w.includes('Distorted image aspect ratio') && w.includes('#n-stretch')), `expected aspect ratio warning: ${badPreview.warnings.join(' | ')}`);
    assert.ok(badPreview.warnings.some((w) => w.includes('Text too small') && w.includes('#n-tiny')), `expected tiny text warning: ${badPreview.warnings.join(' | ')}`);
    assert.ok(badPreview.warnings.some((w) => w.includes('Small mobile tap target') && w.includes('#n-tap')), `expected tap target warning: ${badPreview.warnings.join(' | ')}`);

    // Clean board with object-fit: cover + white text over dark gradient background produces ZERO false-positive warnings.
    const cleanVisualHtml = `<style>body{margin:0;background:#faf8f4;color:#1a1816;font-family:system-ui}.hero{padding:24px;background:oklch(0.16 0.02 260);color:#ffffff}</style><main>
      <section class="hero"><h1 style="margin:0 0 8px;font-size:28px">Crisp Headline</h1><p style="margin:0;font-size:15px">High contrast over oklch dark surface.</p></section>
      <div style="padding:16px"><img src="aegis-asset:${photoAssetId}" alt="Coffee" style="width:358px;height:140px;object-fit:cover;display:block;border-radius:10px"><button style="margin-top:12px;height:44px;padding:0 20px;background:#1a1816;color:#fff;border:0;border-radius:8px;font-size:15px">Continue</button></div>
    </main>`;
    const cleanBoardDoc = JSON.parse((await runDesignTool('design_update', 's1', {
      documentId: created.id,
      operationId: 'p2-clean-visual',
      operations: [{ type: 'add', name: 'CleanMobile', width: 390, height: 420, html: cleanVisualHtml }],
    })).text);
    const cleanBoard = cleanBoardDoc.boards.find((b) => b.name === 'CleanMobile');
    const cleanPreview = await previewDesign('s1', created.id, cleanBoard.id, cleanBoardDoc.revision);
    assert.deepEqual(cleanPreview.warnings, [], `clean oklch board must have zero warnings, got: ${cleanPreview.warnings.join(' | ')}`);

    // Low-opacity muted text on white must be caught by WCAG opacity-aware contrast check.
    const opacityBoardDoc = JSON.parse((await runDesignTool('design_update', 's1', {
      documentId: created.id,
      operationId: 'p2-opacity-contrast',
      operations: [{ type: 'add', name: 'OpacityCheck', width: 480, height: 200, html: '<style>body{margin:0;padding:24px;background:#ffffff}</style><main><p data-aegis-node-id="n-op" style="color:#111111;opacity:0.25;font-size:15px">Faded muted text with low opacity</p></main>' }],
    })).text);
    const opacityBoard = opacityBoardDoc.boards.find((b) => b.name === 'OpacityCheck');
    const opacityPreview = await previewDesign('s1', created.id, opacityBoard.id, opacityBoardDoc.revision);
    assert.ok(opacityPreview.warnings.some((w) => w.includes('Low contrast') && w.includes('#n-op')), `opacity-muted text must trigger low contrast: ${opacityPreview.warnings.join(' | ')}`);

    // ── Module 3: Cross-board prototype flows & token drift + sync_tokens ────
    const homeHtml = `<style>:root { --bg: #faf8f4; --accent: #2563eb; --ink: #1a1816; } body{margin:0;padding:24px;background:var(--bg);color:var(--ink);font-family:system-ui}</style><main><h1>Home</h1><button data-aegis-goto="Settings" style="height:44px;padding:0 18px;background:var(--accent);color:#fff;border:0;border-radius:8px">Open Settings</button></main>`;
    const homeAddRes = JSON.parse((await runDesignTool('design_update', 's1', {
      documentId: created.id,
      operationId: 'p2-flow-home',
      operations: [{ type: 'add', name: 'Home', width: 640, height: 400, html: homeHtml }],
    })).text);
    assert.ok(homeAddRes.notes?.some((n) => n.includes('FLOW:') && n.includes('Settings')), `expected write-time broken flow warning: ${JSON.stringify(homeAddRes.notes)}`);

    // design_read surfaces unresolved flow link; design_verify flags it.
    const readWithBroken = JSON.parse((await runDesignTool('design_read', 's1', { documentId: created.id })).text);
    assert.equal(readWithBroken.flows.broken.length, 1);
    assert.equal(readWithBroken.flows.broken[0].target, 'Settings');

    const homeBoard = homeAddRes.boards.find((b) => b.name === 'Home');
    const verifyBroken = await runDesignTool('design_verify', 's1', { documentId: created.id, boardIds: [homeBoard.id], review: false });
    assert.match(verifyBroken.text, /Broken prototype link[\s\S]*Settings/);

    // Even when visual reviewer returns verdict: "done", broken prototype links force verdict: "needs_work".
    setDesignReviewer(async () => JSON.stringify({ verdict: 'done', summary: 'Looks fine visually', issues: [] }));
    const verifyReviewedBroken = await verifyDesign('s1', { documentId: created.id, boardIds: [homeBoard.id], review: true });
    assert.equal(verifyReviewedBroken.verdict, 'needs_work', 'broken prototype link forces needs_work even when reviewer says done');
    assert.ok(verifyReviewedBroken.issues.some((i) => i.problem.includes('Broken prototype link')));
    setDesignReviewer(null);

    // Dynamic template data-aegis-goto="{{ next }}" is NOT flagged as broken.
    const dynFlows = extractDocumentFlows({ boards: [{ id: 'b-dyn', name: 'Dynamic', html: '<button data-aegis-goto="{{ nextScreen }}">Next</button>' }] });
    assert.equal(dynFlows.broken.length, 0, 'dynamic template data-aegis-goto should not be flagged broken');

    // syncBoardTokens ignores CSS comments, ignores <pre>:root{...}</pre>, and preserves multi-line values cleanly.
    const commentTestHtml = `<style>/* --accent: #000000; */\n:root {\n  --accent: #dc2626;\n  --shadow: 0 2px 4px rgba(0,0,0,.1),\n    0 8px 16px rgba(0,0,0,.08);\n}</style><pre>:root { --accent: #111111; }</pre>`;
    const syncedComment = syncBoardTokens(commentTestHtml, new Map([['--accent', '#2563eb'], ['--shadow', '0 1px 2px rgba(0,0,0,.05)']]));
    assert.ok(syncedComment.html.includes('/* --accent: #000000; */'), 'CSS comment untouched');
    assert.ok(syncedComment.html.includes('<pre>:root { --accent: #111111; }</pre>'), '<pre> text untouched');
    assert.ok(syncedComment.html.includes('--accent: #2563eb;'), 'real :root --accent updated');
    assert.ok(syncedComment.html.includes('--shadow: 0 1px 2px rgba(0,0,0,.05);') && !syncedComment.html.includes('0 8px 16px'), 'multi-line token replaced completely');

    // Earlier block resize + appending missing token to later :root block keeps exact offsets (no CSS corruption).
    const resizeShiftHtml = '<style>body { --a: #fff; } :root { --b: #000; }</style>';
    const resizedSync = syncBoardTokens(resizeShiftHtml, new Map([['--a', '#111111'], ['--c', '#222']]));
    assert.match(resizedSync.html, /body \{ --a: #111111; \} :root \{ --b: #000;\n  --c: #222;\n\}/, `resized offset sync must stay valid CSS: ${resizedSync.html}`);

    // Add "Settings" board with DRIFTED --accent token (#dc2626 instead of #2563eb).
    const settingsHtml = `<style>:root { --bg: #ffffff; --accent: #dc2626; --ink: #1a1816; } body{margin:0;padding:24px;background:var(--bg);color:var(--ink);font-family:system-ui}</style><main><h1>Settings</h1><button data-aegis-goto="Home" style="height:44px;padding:0 18px;background:var(--accent);color:#fff;border:0;border-radius:8px">Back Home</button></main>`;
    const settingsAddRes = JSON.parse((await runDesignTool('design_update', 's1', {
      documentId: created.id,
      operationId: 'p2-flow-settings',
      operations: [{ type: 'add', name: 'Settings', width: 640, height: 400, html: settingsHtml }],
    })).text);
    const settingsBoard = settingsAddRes.boards.find((b) => b.name === 'Settings');

    // Now flows are resolved, and tokenDrift reports --bg and --accent!
    const readResolved = JSON.parse((await runDesignTool('design_read', 's1', { documentId: created.id })).text);
    assert.equal(readResolved.flows.broken.length, 0, 'all prototype links now resolve');
    assert.equal(readResolved.flows.links.length, 2);
    assert.ok(readResolved.tokenDrift.some((t) => t.token === '--accent'), `expected --accent drift: ${JSON.stringify(readResolved.tokenDrift)}`);

    // Sync tokens from Home → Settings in ONE atomic operation (and verify idempotent retry).
    const syncArgs = {
      documentId: created.id,
      operationId: 'p2-sync-tokens',
      operations: [{ type: 'sync_tokens', sourceBoardId: homeBoard.id, targetBoardIds: [settingsBoard.id] }],
    };
    const syncRes = JSON.parse((await runDesignTool('design_update', 's1', syncArgs)).text);
    assert.ok(syncRes.notes?.some((n) => n.includes('sync_tokens: synced 3')), `expected sync note: ${JSON.stringify(syncRes.notes)}`);
    const syncRetry = JSON.parse((await runDesignTool('design_update', 's1', syncArgs)).text);
    assert.equal(syncRetry.revision, syncRes.revision, 'sync_tokens idempotent retry returns same revision');

    // Reusing the same operationId with DIFFERENT sync_tokens args must fail with IDEMPOTENCY_KEY_REUSED.
    const syncReused = await runDesignTool('design_update', 's1', {
      documentId: created.id,
      operationId: 'p2-sync-tokens',
      operations: [{ type: 'sync_tokens', sourceBoardId: homeBoard.id, tokens: ['--accent'] }],
    });
    assert.equal(syncReused.isError, true, 'reusing operationId with different sync_tokens args must error');
    assert.match(syncReused.text, /IDEMPOTENCY_KEY_REUSED/);

    const readAfterSync = JSON.parse((await runDesignTool('design_read', 's1', { documentId: created.id })).text);
    assert.equal(readAfterSync.tokenDrift, undefined, 'tokenDrift cleared after sync_tokens');

    // ── Module 4: Clean Code Handoff (`clean-html` & `react`) ─────────────────
    const projectDir = path.join(temp, 'project');
    fs.mkdirSync(projectDir, { recursive: true });
    setDesignProjectRoot((sid) => (sid === 's1' ? projectDir : undefined));

    // Pure helper checks: starter chrome unwrap + asset rewrite + React JSX conversion (including < > escaping, boolean attrs, data: URLs in style).
    const framedHtml = designStarter('ios-phone', { theme: 'light' }).html.replace(
      /(data-aegis-starter="content"[^>]*>)/,
      `$1<section data-aegis-node-id="n1" data-aegis-layer-name="Card" onclick="alert(1)" class="card" style="padding: 16px; border-radius: 12px; background-image: url(data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=)"><label for="email">Latency &lt; 50ms {required}</label><input id="email" disabled checked /><img src="aegis-asset:${photoAssetId}" alt="Banner" style="width:100%;object-fit:cover"></section>`,
    );
    const assetMap = new Map([[photoAssetId, `./images/${photoAssetId}.jpg`]]);
    const cleaned = cleanBoardHtml(framedHtml, assetMap);
    assert.ok(!cleaned.includes('data-aegis-node-id'), 'cleanBoardHtml strips data-aegis-node-id');
    assert.ok(!cleaned.includes('onclick='), 'cleanBoardHtml strips inline event handlers');
    assert.ok(!cleaned.includes('data-aegis-starter="chrome"'), 'cleanBoardHtml unwraps starter chrome');
    assert.ok(cleaned.includes(`./images/${photoAssetId}.jpg`), 'cleanBoardHtml rewrites aegis-asset refs');

    const reactOut = boardToReactComponent('Checkout Flow', framedHtml, assetMap);
    assert.equal(reactOut.componentName, 'CheckoutFlow');
    assert.match(reactOut.tsx, /export function CheckoutFlow\(\)/);
    assert.match(reactOut.tsx, /className="card"/);
    assert.match(reactOut.tsx, /htmlFor="email"/);
    assert.match(reactOut.tsx, /backgroundImage: "url\(data:image\/svg\+xml;base64,PHN2Zz48L3N2Zz4=\)"/);
    assert.match(reactOut.tsx, /\{"<"\}/, 'escapes < in JSX text');
    assert.match(reactOut.tsx, /\{"\{"\}required\{"\}"\}/);
    assert.match(reactOut.tsx, /<input id="email" disabled checked \/>/, 'emits boolean JSX props without =""');
    assert.match(reactOut.tsx, /<img [^>]*\/>/);
    assert.ok(!reactOut.tsx.includes('data-aegis-node-id'));

    // Duplicate board names in `format: "react"` deduplicate componentName BEFORE emitting .tsx/.css so Home2.tsx imports ./Home2.css and exports Home2.
    const dupHomeRes = JSON.parse((await runDesignTool('design_update', 's1', {
      documentId: created.id,
      operationId: 'p2-dup-home-react',
      operations: [{ type: 'add', name: 'Home', width: 640, height: 400, html: homeHtml }],
    })).text);
    const homeBoards = dupHomeRes.boards.filter((b) => b.name === 'Home');
    assert.equal(homeBoards.length, 2);
    const reactHandoff = handOffDesign({ sessionId: 's1', documentId: created.id, boardIds: homeBoards.map((b) => b.id), format: 'react' });
    assert.ok(reactHandoff.files.some((f) => f.endsWith('Home.tsx')));
    assert.ok(reactHandoff.files.some((f) => f.endsWith('Home2.tsx')));
    assert.ok(reactHandoff.files.some((f) => f.endsWith('Home2.css')));
    assert.ok(reactHandoff.files.some((f) => f.endsWith('tokens.css')));
    const home2Tsx = fs.readFileSync(path.join(projectDir, reactHandoff.folder, 'Home2.tsx'), 'utf8');
    assert.match(home2Tsx, /import "\.\/Home2\.css";/, 'Home2.tsx imports ./Home2.css');
    assert.match(home2Tsx, /export function Home2\(\)/, 'Home2.tsx exports Home2');
    const reactReadme = fs.readFileSync(path.join(projectDir, reactHandoff.folder, 'README.md'), 'utf8');
    assert.ok(!reactReadme.includes('source/'), 'react README does not claim source/ exists');

    // Disk handoff in `clean-html` format writes cleaned HTML + tokens.css + images/.
    const cleanHandoff = handOffDesign({ sessionId: 's1', documentId: created.id, boardIds: [homeBoard.id, cleanBoard.id], format: 'clean-html' });
    assert.ok(cleanHandoff.files.some((f) => f.endsWith('tokens.css')), `clean-html emits tokens.css: ${cleanHandoff.files}`);
    const handedCleanHtml = fs.readFileSync(path.join(projectDir, cleanHandoff.folder, 'cleanmobile.html'), 'utf8');
    assert.ok(!handedCleanHtml.includes('data-aegis-node-id'));
    assert.ok(handedCleanHtml.includes(`./images/${photoAssetId}.jpg`));

    // Interactive dot-matrix board in `clean-html` format retains runtime, logic, props & @keyframes (and writes clean source/).
    const dotRes = JSON.parse((await runDesignTool('design_update', 's1', {
      documentId: created.id,
      operationId: 'p2-dot-matrix-clean-html',
      operations: [{
        type: 'add',
        name: 'Dot Matrix Motion',
        width: 640,
        height: 400,
        html: '<style>.col.head{animation:meter .8s step-end infinite}@keyframes meter{0%{height:6px}100%{height:30px}}</style><div class="dots"><i data-aegis-for="(lv,i) in levels" class="col {{ playing && i===0 ? \'head\' : \'\' }}"></i></div>',
        js: 'class Board extends AegisBoard { state = { playing: true }; }',
        props: { levels: { type: 'list', default: [1, 3, 5] } },
      }],
    })).text);
    const dotBoard = dotRes.boards.find((b) => b.name === 'Dot Matrix Motion');
    const dotHandoff = handOffDesign({ sessionId: 's1', documentId: created.id, boardIds: [dotBoard.id], format: 'clean-html' });
    const dotHtml = fs.readFileSync(path.join(projectDir, dotHandoff.folder, 'dot-matrix-motion.html'), 'utf8');
    assert.match(dotHtml, /data-aegis-runtime[^>]*data-mode="play"/, 'interactive clean-html embeds play runtime');
    assert.match(dotHtml, /text\/x-aegis-logic/, 'interactive clean-html keeps board logic');
    assert.match(dotHtml, /@keyframes meter/, 'interactive clean-html keeps @keyframes');
    assert.ok(!dotHtml.includes('data-aegis-node-id="aegis-layer-'), 'interactive clean-html strips canvas layer IDs');
    assert.ok(dotHandoff.files.some((f) => f.endsWith(path.join('source', 'dot-matrix-motion.html'))), 'interactive clean-html emits source/');

    console.log('PASS design phase 2: keyless design_photos (Openverse/Wikimedia/Unsplash/SSRF/abort), render-checks (WCAG contrast/aspect ratio/tiny text/mobile tap), prototype flow graph + tokenDrift + sync_tokens, clean-html & react handoff');
  } catch (error) {
    console.error(error);
    code = 1;
  } finally {
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch {}
    app.exit(code);
  }
});
