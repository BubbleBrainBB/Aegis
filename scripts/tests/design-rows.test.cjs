// Exercise source tools and real SQLite without loading Electron or the user's profile.
// node scripts/tests/design-rows.test.cjs
const assert = require('node:assert/strict');
const Module = require('node:module');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-rows-'));
// Nothing here may reach the real profile or another Aegis's settings.
for (const key of Object.keys(process.env)) if (key.startsWith('AEGIS_')) delete process.env[key];
for (const key of ['HOME', 'USERPROFILE', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME']) process.env[key] = tmp;
const electron = new Proxy(
  { app: { getPath: () => tmp, getName: () => 'Aegis', getVersion: () => '0.0.0', isPackaged: false, on() {} }, BrowserWindow: { getAllWindows: () => [] } },
  { get: (target, key) => target[key] ?? new Proxy(function () {}, { get: () => () => undefined }) },
);
const load = Module._load;
Module._load = function (name, ...args) { return name === 'electron' ? electron : load.call(this, name, ...args); };

process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
require('tsx/cjs');
const { z } = require('zod');
const { runDesignTool, DESIGN_TOOL_SPECS, createNativeDesignTools, createPiDesignTools } = require('../../src/electron/design/tools.ts');
const { designGuideText } = require('../../src/electron/design/guide.ts');
const { getDesignRepository } = require('../../src/electron/design/service.ts');
const { designDraftFromArgs } = require('../../src/electron/libs/widget-draft.ts');
const { boardsWithDrafts } = require('../../src/ui/components/design/design-drafts.ts');

const add = (fields) => ({ type: 'add', width: 400, height: 300, html: '<main>Test</main>', ...fields });
const rect = ({ x, y, width, height, pageId }) => [x, y, width, height, pageId];
const xy = ({ x, y }) => [x, y];

async function call(name, args, session = 'one') {
  const r = await runDesignTool(name, session, args);
  if (r.isError) throw new Error(r.text);
  return JSON.parse(r.text);
}

async function main() {
  const { id: documentId } = await call('design_create', { operationId: 'create', title: 'Rows' });
  const read = () => call('design_read', { documentId });
  const write = (operationId, operations, session) => call('design_update', { documentId, operationId, operations }, session);
  const spec = DESIGN_TOOL_SPECS.find(t => t.name === 'design_update');
  for (const shape of [spec.shape, spec.compactShape]) {
    const parsed = z.object(shape).parse({ documentId, operationId: 'check', operations: [add({ row: 'new' })] });
    assert.equal(parsed.operations[0].row, 'new');
  }
  for (const ds of [createNativeDesignTools('one'), createPiDesignTools('one')]) {
    const tool = ds.find(t => t.name === 'design_update');
    assert.equal(tool.parameters.properties.operations.items.properties.row.type, 'string');
  }
  for (const text of [spec.description, spec.compactDescription, designGuideText(['treatment']), designGuideText(['options'])]) assert.match(text, /row:"new".*board id.*row:"previous"/);

  // Compare the renderer's draft to what actually lands, including page and size.
  async function compare(operationId, operations) {
    const before = await read();
    const draft = designDraftFromArgs({ documentId, operationId, operations }, null, true);
    const existing = structuredClone(before.boards);
    const preview = boardsWithDrafts(before.boards, [{ ...draft, toolUseId: operationId }], before.pages).filter(b => b.draft);
    assert.deepEqual(before.boards, existing);
    const after = await write(operationId, operations);
    const created = after.boards.slice(-preview.length);
    assert.equal(preview.length, operations.filter(op => op.type === 'add' && op.html).length);
    assert.deepEqual(preview.map(rect), created.map(rect));
    return created;
  }

  const legacy = await write('legacy', [
    add({ x: -200, y: -50, height: 900 }), add({ x: 1800, y: 300 }),
    { type: 'canvas', expectedRevision: 1, pages: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] },
  ]);
  const batch = [
    add({ pageId: 'a', row: 'new' }), add({ pageId: 'b', row: 'new' }),
    add({ row: 'previous', pageId: 'a', width: 550 }), add({ pageId: 'b', row: 'previous' }),
    add({ pageId: 'a', row: 'new' }),
  ];
  const rows = await compare('rounds', batch);
  assert.deepEqual(rows.map(xy), [[-200, 930], [0, 0], [280, 930], [480, 0], [-200, 1310]]);
  const row = rows[0].id;
  const [extra] = await compare('more', [add({ row })]);
  assert.deepEqual(xy(extra), [910, 930]);
  const saved = await read();
  assert.deepEqual(saved.boards.slice(0, 2), legacy.boards);
  assert.deepEqual((await write('rounds', batch)).boards.slice(-5), rows);
  await assert.rejects(write('rounds', [add({ row })]), /IDEMPOTENCY_KEY_REUSED/);
  for (const [fields, error] of [
    [{ row: 'new', x: 0 }, /either row/], [{ row, y: 0 }, /either row/],
    [{ row: 'missing' }, /anchor/], [{ row, pageId: 'b' }, /anchor/],
    [{ row: 'new', pageId: 'gone' }, /page/], [{ row: 'previous' }, /earlier add/],
  ]) await assert.rejects(write('bad', [add(fields)]), error);
  await assert.rejects(write('rollback', [add({ row: 'new' }), add({ row: 'missing' })]), /anchor/);
  assert.equal((await read()).revision, saved.revision);

  // Two chats submit against the same initial layout. Each placement sees
  // the latest committed rectangles, even with identical per-chat operation ids.
  getDesignRepository().allow('two', documentId);
  await Promise.all(['one', 'two'].map(s => write('race', [add({ row })], s)));
  assert.deepEqual((await read()).boards.slice(-2).map(xy), [[1390, 930], [1870, 930]]);

  // A hand-positioned obstruction blocks the slot. Never silently move it.
  const [block] = await compare('hand', [add({ x: 2390, y: 970 })]);
  await assert.rejects(write('blocked', [add({ row })]), /overlap/);
  const [moved, copyNeighbor] = await compare('mixed', [
    { type: 'placement', boardId: block.id, expectedRevision: 1, x: 100, y: 2200 },
    { type: 'duplicate', boardId: rows[3].id, expectedRevision: 1 },
    add({ row: 'new' }), add({ row: rows[1].id, pageId: 'b' }),
  ]);
  assert.deepEqual(xy(copyNeighbor), [1440, 0]);
  assert.deepEqual(xy(moved), [-200, 2580]);
  const old = await compare('old', [add({}), add({ x: -300 }), add({ pageId: 'b', y: 1700 })]);
  assert.deepEqual(old.map(xy), [[2350, -50], [-300, -50], [1920, 1700]]);
  const [last] = await compare('blank', [
    { type: 'remove', boardId: moved.id, expectedRevision: 1 },
    { type: 'add', row: 'new' }, add({ row: 'previous' }),
  ]);
  assert.deepEqual(xy(last), [660, 2580]);
  const current = await read();
  await assert.rejects(write('bounds', [add({ x: 0, y: 100000 }), add({ row: 'new' })]), /coordinate limit/);
  assert.equal((await read()).revision, current.revision);
  console.log('design-rows: schemas, real writes, draft parity, pages, legacy, rollback, retries and two chats passed');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
