// Hand edits against the agent's own design tools: the real design_read and
// design_update (what every agent calls), the real repository and a real
// SQLite file, under plain Node with only `electron` stubbed. Hand edits are
// saved the way the canvas saves them: the shared layer edit, then the same
// repository call the renderer's save reaches, as the user.
//
//   npm run transpile:electron && node scripts/tests/design-hand-edits-tools.test.cjs
const assert = require('node:assert/strict');
const Module = require('node:module');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-hand-edits-'));
// Nothing here may reach the real profile or another Aegis's settings.
for (const key of Object.keys(process.env)) if (key.startsWith('AEGIS_')) delete process.env[key];
for (const key of ['HOME', 'USERPROFILE', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME']) process.env[key] = tmp;
const electron = new Proxy(
  { app: { getPath: () => tmp, getName: () => 'Aegis', getVersion: () => '0.0.0', isPackaged: false, on() {} }, BrowserWindow: { getAllWindows: () => [] } },
  { get: (target, key) => target[key] ?? new Proxy(function () {}, { get: () => () => undefined }) },
);
const load = Module._load;
Module._load = function (name, ...args) { return name === 'electron' ? electron : load.call(this, name, ...args); };

const dist = path.resolve(__dirname, '../../dist-electron');
const layers = require(path.join(dist, 'shared/design-layers.js'));
const { readDeclarations } = require(path.join(dist, 'shared/design-hand-edits.js'));
/** The app's design modules; loading them again is the app starting again on the same store. */
function start() {
  for (const key of Object.keys(require.cache)) if (key.startsWith(path.join(dist, 'electron'))) delete require.cache[key];
  const service = require(path.join(dist, 'electron/design/service.js'));
  const tools = require(path.join(dist, 'electron/design/tools.js'));
  return { repo: service.getDesignRepository(), run: tools.runDesignTool };
}
let app = start();
const session = 'chat-hand-edits';
const user = { kind: 'user' };
let n = 0;
const op = () => `op-${++n}`;
/** An agent tool call, as its JSON answer (`error`: the refusal it was answered with). */
async function agent(tool, args) {
  const result = await app.run(tool, session, args);
  return result.isError ? { error: result.text } : JSON.parse(result.text);
}
const flat = (nodes) => nodes.flatMap((l) => [l, ...flat(l.children)]);
const layerOf = (html, find) => flat(layers.readDesignLayers(html)).find(find);

// The board the agent made: its own markup, no layer ids.
const AUTHORED = `<style>:root{--accent:#111}body{margin:0;font:15px system-ui;padding:32px}.row{display:flex;gap:8px;margin-top:16px}.cta{background:var(--accent);color:#fff;border:0;padding:8px 12px;border-radius:6px}.ghost{background:none;border:1px solid #ccc;padding:8px 12px;border-radius:6px}</style>
<main class="page"><h1>Pricing</h1><div class="row"><button class="cta">Buy now</button><button class="ghost">Learn more</button></div><p class="note">Cancel any time.</p></main>`;

(async () => {
  const design = await agent('design_create', { title: 'Hand edits', brief: 'Test copy', operationId: op() });
  assert.ok(design.id, JSON.stringify(design));
  const documentId = design.id;
  let d = await agent('design_update', { documentId, operationId: op(), operations: [{ type: 'add', name: 'Pricing', html: AUTHORED }, { type: 'add', name: 'Other', html: '<style>:root{--accent:#2563eb}</style><main><p>Other</p></main>' }] });
  const [boardId, otherId] = d.boards.map((b) => b.id);
  const document = () => app.repo.read(session, documentId);
  const board = () => document().boards.find((b) => b.id === boardId);
  const cta = layerOf(board().html, (l) => l.text === 'Buy now').id;
  const ghost = layerOf(board().html, (l) => l.text === 'Learn more').id;
  const styles = () => Object.fromEntries(readDeclarations(layerOf(board().html, (l) => l.id === cta).styles.cssText));
  const text = () => layerOf(board().html, (l) => l.id === cta).text;
  const texts = () => flat(layers.readDesignLayers(board().html)).filter((l) => !l.children.length).map((l) => l.text);
  /** A save from the canvas: the whole board, against the revision the canvas has. */
  const byHand = (html, summary) =>
    app.repo.update(session, { documentId, operationId: op(), summary, operations: [{ type: 'content', boardId, expectedRevision: board().contentRevision, html }] }, undefined, user);
  /** The agent's whole-board write, against the board's current revision number (which it always knows). */
  const rewrite = (html, extra = {}) =>
    agent('design_update', { documentId, operationId: op(), ...(extra.summary ? { summary: extra.summary } : {}), operations: [{ type: 'content', boardId, expectedRevision: board().contentRevision, html, ...(extra.overwrite ? { overwriteHandEdits: true } : {}) }] });
  const read = async () => (await agent('design_read', { documentId, boardId })).boards[0];
  const HAND = 'background-color: #e11d48 !important; padding: 14px 28px !important';
  const hand = () => [styles()['background-color'], styles().padding];

  // --- 1. Color and spacing by hand; the agent has the number, not the board.
  byHand(layers.replaceDesignLayerStyle(board().html, cta, HAND), 'Changed button color and padding');
  let saved = board();
  d = await rewrite(AUTHORED.replace('Buy now', 'Start free trial'));
  assert.match(d.error, /^HAND_EDITS_UNREAD: the user changed "Pricing" by hand \(.*background-color: #e11d48 !important; padding: 14px 28px !important.*\) and you have not read the board since\. Nothing was saved\. Read it with design_read/);
  assert.deepEqual([board().html, board().contentRevision], [saved.html, saved.contentRevision], 'nothing was saved');
  // The design's board list (no HTML when there are several boards) is not the board.
  const listing = await agent('design_read', { documentId });
  assert.equal(listing.boards[0].html, undefined);
  assert.match(listing.boards[0].editedByHand.join('\n'), /background-color: #e11d48 !important/, 'the list does say what was changed by hand');
  assert.match((await rewrite(AUTHORED.replace('Buy now', 'Start free trial'))).error, /^HAND_EDITS_UNREAD/);

  // --- 2. Only the words: a patch on the board as it is, no reading needed.
  d = await agent('design_update', { documentId, operationId: op(), operations: [{ type: 'patch', boardId, expectedRevision: board().contentRevision, find: '>Buy now<', replace: '>Start free trial<', overwriteHandEdits: true }] });
  assert.equal(d.error, undefined, d.error);
  assert.deepEqual([text(), ...hand()], ['Start free trial', '#e11d48 !important', '14px 28px !important']);

  // --- 3. Read, then the whole board with the button's style in the agent's old form: kept.
  let seen = await read();
  assert.match(seen.editedByHand.join('\n'), /background-color: #e11d48 !important; padding: 14px 28px !important/);
  assert.equal(seen.handEdits, undefined, 'the record itself is not part of the answer');
  d = await rewrite(seen.html.replace('Start free trial', 'Try it free').replace(` style="${HAND}"`, ''));
  assert.equal(d.error, undefined, d.error);
  assert.deepEqual([text(), ...hand()], ['Try it free', '#e11d48 !important', '14px 28px !important'], 'new words in, color and spacing kept');
  assert.match(d.notes.join('\n'), /kept what the user changed by hand.*background-color, padding/);
  assert.equal(JSON.stringify(d).includes('handEdits'), false);
  // Its own write is known to it: the next one needs no new read.
  d = await rewrite(board().html.replace('Try it free', 'Start now').replace(` style="${HAND}"`, ''));
  assert.deepEqual([d.error, text(), ...hand()], [undefined, 'Start now', '#e11d48 !important', '14px 28px !important']);

  // --- 4. The user asks for another color: the agent's value goes in, the spacing stays.
  d = await rewrite(board().html.replace('#e11d48 !important', '#16a34a'), { summary: 'Made the button green' });
  assert.deepEqual(hand(), ['#16a34a', '14px 28px !important']);
  assert.match(d.notes.join('\n'), /gave new values to things the user had set by hand.*background-color/);
  assert.deepEqual(board().handEdits.layers[cta].styles, { padding: '' }, 'the color is the agent’s now');

  // --- 5. Closed and opened again: board and record are there; what the agent had read is not remembered.
  app.repo.close();
  app = start();
  assert.deepEqual([text(), ...hand()], ['Start now', '#16a34a', '14px 28px !important'], 'after reopening');
  assert.deepEqual(board().handEdits.layers[cta].styles, { padding: '' });
  assert.match((await rewrite(board().html.replace('Start now', 'Go'))).error, /^HAND_EDITS_UNREAD/, 'after a restart it reads again');
  seen = await read();
  assert.equal((await rewrite(seen.html.replace('Start now', 'Go'))).error, undefined);
  assert.deepEqual([text(), styles().padding], ['Go', '14px 28px !important']);

  // --- 6. A hand edit while the agent works.
  const at = board().contentRevision;
  byHand(layers.editDesignLayer(board().html, ghost, { type: 'remove' }), 'Deleted a button');
  saved = board();
  d = await agent('design_update', { documentId, operationId: op(), operations: [{ type: 'content', boardId, expectedRevision: at, html: seen.html.replace('Start now', 'Later') }] });
  assert.match(d.error, /^REVISION_CONFLICT/);
  assert.match((await rewrite(seen.html.replace('Start now', 'Later'))).error, /^HAND_EDITS_UNREAD/, 'the new number alone is not the new board');
  assert.equal(board().html, saved.html);

  // --- 7. Read, and the deleted button is still in the write: refused with the list, then declared.
  await read();
  const back = seen.html.replace('Start now', 'Later');
  d = await rewrite(back, { summary: 'Brought the second button back' });
  assert.match(d.error, /^HAND_EDITS_OVERWRITE: this write would undo what the user changed by hand on "Pricing": button "Learn more" \[.+\]: deleted by hand, back in this write\. Nothing was saved\..*overwriteHandEdits: true/);
  assert.deepEqual([board().html, board().contentRevision], [saved.html, saved.contentRevision], 'nothing was saved');
  d = await rewrite(back, { summary: 'Brought the second button back', overwrite: true });
  assert.equal(d.error, undefined, d.error);
  assert.deepEqual(texts(), ['Pricing', 'Later', 'Learn more', 'Cancel any time.']);
  assert.equal(styles().padding, '14px 28px !important', 'what the write did not undo is kept');
  assert.match(d.notes.join('\n'), /saved over hand edits as you declared.*deleted by hand, back in this write.*tell the user/);
  const top = app.repo.history(session, documentId)[0];
  assert.deepEqual([top.summary, top.author.kind], ['Brought the second button back · 1 hand edit not kept', 'agent'], 'the version says so');
  assert.equal(board().handEdits.removed, undefined);
  // Undo, as the canvas does it: the board and its record return.
  app.repo.restore(session, documentId, top.revision - 1, document().revision, op(), [boardId], user, { summary: 'Undo · Brought the second button back' });
  assert.deepEqual([board().html, board().handEdits], [saved.html, saved.handEdits]);

  // --- 8. A write made by the app from the saved boards (token sync) needs no read and keeps everything.
  d = await agent('design_update', { documentId, operationId: op(), operations: [{ type: 'sync_tokens', sourceBoardId: otherId, targetBoardIds: [boardId] }] });
  assert.equal(d.error, undefined, d.error);
  assert.match(board().html, /--accent:\s*#2563eb/);
  assert.deepEqual([styles().padding, texts().includes('Learn more'), board().handEdits], ['14px 28px !important', false, saved.handEdits]);

  // --- 9. A copy of the board has the record, and knows whose earlier versions are its past.
  d = await agent('design_update', { documentId, operationId: op(), operations: [{ type: 'duplicate', boardId, expectedRevision: board().contentRevision }] });
  assert.deepEqual(document().boards.at(-1).handEdits, { ...board().handEdits, origin: [boardId] });

  app.repo.close();
  console.log('design hand edits (tools): ok');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  try { app.repo.close(); } catch {}
  fs.rmSync(tmp, { recursive: true, force: true });
});
