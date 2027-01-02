// node --require tsx/cjs --test scripts/tests/composer-zip.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { zipSync, unzipSync, strToU8, strFromU8 } = require('fflate');
const { attachmentSizeLimit, MAX_ZIP_ATTACHMENT_BYTES, MAX_ATTACHMENT_BYTES, ZIP_IPC_CHUNK_BYTES } = require('../../src/shared/attachment-policy');
const { ATTACHMENT_CHUNK_BYTES, requestSchema } = require('../../src/shared/remote/protocol');
const { ZipUploads } = require('../../src/electron/libs/zip-uploads');
const { importComposerFiles } = require('../../src/ui/utils/import-composer-files');
const drafts = require('../../src/ui/utils/draft-composer');

const name = '样本 资料.ZIP';
const member = '数据 表/子目录/校验 文件.txt';
const prompt = '列出目录，读取校验文件，并计算 CSV 的总和。';
const marker = '读到了 9fd7';
const bytes = zipSync({
  [member]: strToU8(marker),
  '数据 表/金额.csv': strToU8('amount\n17\n25'),
  'padding.bin': [new Uint8Array(ATTACHMENT_CHUNK_BYTES), { level: 0 }],
});

// Stub just the desktop surfaces. Both profiles run the production import handlers.
function desktop(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'zip import ')));
  const source = path.join(root, name);
  fs.writeFileSync(source, bytes);
  const handlers = new Map();
  const electron = {
    app: { getPath: () => path.join(root, 'sender') },
    clipboard: { availableFormats: () => ['public.file-url'], readBuffer: () => Buffer.from(pathToFileURL(source).href) },
    dialog: { showOpenDialog: async (_, options) => {
      assert.ok(options.filters[0].extensions.includes('zip'));
      return { filePaths: [source] };
    } },
    ipcMain: { removeAllListeners() {} },
  };
  const load = require('node:module')._load;
  t.mock.method(require('node:module'), '_load', function (id, ...args) {
    if (id === 'electron') return electron;
    if (id === '../util') return { ipcMainHandle: (key, fn) => handlers.set(key, fn), ipcMainOn() {} };
    return load.call(this, id, ...args);
  });
  require('../../src/electron/ipc/attachments').setupAttachmentIPC({});
  const native = require('../../src/electron/libs/file-attachments');
  t.mock.restoreAll();
  const sender = Object.assign(new (require('node:events').EventEmitter)(), { id: 1 });
  const invoke = channel => (...args) => handlers.get(channel)({ sender }, ...args);
  global.window = { electron: {
    getPathForFile: file => file.path,
    importComposerPaths: invoke('import-composer-paths'),
    importAttachments: invoke('import-attachments'),
    createFileAttachment: invoke('create-file-attachment'),
    appendZipChunk: invoke('composer-zip-chunk'),
    cancelZipImport: invoke('composer-zip-cancel'),
  } };
  t.after(() => { delete global.window; fs.rmSync(root, { recursive: true, force: true }); });
  return { root, source, native, electron, invoke };
}

async function codexInput(cwd, attachment) {
  const { CodexAppServerManager } = require('../../src/electron/libs/provider/codex-app-server-manager');
  const manager = Object.create(CodexAppServerManager.prototype);
  manager.sessions = new Map([['test', { status: 'idle', providerThreadId: 'thread', cwd }]]);
  manager.resolveServiceTierParam = async () => ({});
  let input;
  manager.sendRequest = async (method, params) => {
    assert.equal(method, 'turn/start');
    input = params.input;
    return { turn: { id: 'turn' } };
  };
  await manager.sendTurn('test', prompt, [attachment]);
  return input;
}

test('only ZIP gets 500 MiB and its last remote chunk is limited by bytes', async () => {
  assert.equal(MAX_ZIP_ATTACHMENT_BYTES, 524288000);
  for (const file of [name, 'a.zip']) assert.equal(attachmentSizeLimit(file), MAX_ZIP_ATTACHMENT_BYTES);
  assert.equal(MAX_ATTACHMENT_BYTES, 10 * 1024 * 1024);
  for (const file of ['a.zip.docx', 'a.pdf', 'a.png']) assert.equal(attachmentSizeLimit(file), MAX_ATTACHMENT_BYTES);
  assert.equal(attachmentSizeLimit('a.mov'), 512 * 1024 * 1024);
  const total = Math.ceil(MAX_ZIP_ATTACHMENT_BYTES / ATTACHMENT_CHUNK_BYTES);
  const last = MAX_ZIP_ATTACHMENT_BYTES % ATTACHMENT_CHUNK_BYTES;
  assert.equal(total, 5334);
  const chunk = { method: 'attachment.chunk', id: 'id', uploadId: 'zip', name, total, index: total - 1, data: 'AA==' };
  assert.ok(requestSchema.safeParse(chunk).success);
  assert.ok(!requestSchema.safeParse({ ...chunk, total: total + 1 }).success);
  assert.ok(!requestSchema.safeParse({ ...chunk, name: 'a.txt', total: 201, index: 0 }).success);
  // An isolated last chunk has no upload, but the byte limit is checked before lookup.
  const uploads = new ZipUploads(() => assert.fail(), ATTACHMENT_CHUNK_BYTES);
  const finish = size => uploads.receive('peer', 'zip', name, total - 1, total, Buffer.alloc(size));
  await assert.rejects(finish(last), /UPLOAD_EXPIRED/);
  await assert.rejects(finish(last + 1), /ATTACHMENT_TOO_LARGE/);
});

test('temporary ZIPs are private to their owner and removed on invalid sequence, failure or idle expiry', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zip-chunks-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const uploads = new ZipUploads(() => dir, 4);
  const first = () => uploads.receive('one', 'key', name, 0, 2, Buffer.alloc(4));
  await first();
  await uploads.cancel('other', 'key');
  await assert.rejects(uploads.receive('other', 'key', name, 1, 2, Buffer.alloc(1)), /OUT_OF_ORDER/);
  assert.equal(uploads.count('one'), 1);
  assert.deepEqual(fs.readdirSync(path.join(dir, fs.readdirSync(dir)[0])), ['.partial']);
  await assert.rejects(first(), /OUT_OF_ORDER/);
  assert.deepEqual(fs.readdirSync(dir), []);
  await first();
  // Fail publication after the last write.
  fs.mkdirSync(path.join(dir, fs.readdirSync(dir)[0], name));
  await assert.rejects(uploads.receive('one', 'key', name, 1, 2, Buffer.alloc(1)));
  assert.deepEqual(fs.readdirSync(dir), []);
  const expiring = new ZipUploads(() => dir, 4, 10);
  await expiring.receive('one', 'key', name, 0, 2, Buffer.alloc(4));
  for (let i = 0; i < 100 && fs.readdirSync(dir).length; i++) await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(expiring.count('one'), 0);
});

test('ZIP snapshots survive selection, paste, drop, drafts, transcript and remote dispatch', async t => {
  const { root, source, native, electron, invoke } = desktop(t);
  const picked = await invoke('choose-attachments')();
  const [zip] = picked.attachments;
  assert.deepEqual(picked.errors, []);
  assert.equal(zip.kind, 'file');
  assert.equal(zip.mimeType, 'application/zip');
  assert.equal(zip.previewText, undefined);
  assert.equal(await native.readComposerDocumentThumbnail(zip.id, zip.name), null);
  assert.deepEqual(await native.importAttachmentPaths(native.clipboardFilePaths()), picked);
  for (const target of ['local', 'remote']) {
    assert.deepEqual(await importComposerFiles([{ path: source }], target), picked);
  }
  const pasted = await importComposerFiles([
    new File([bytes], '资料', { type: 'application/x-zip-compressed' }),
    new File([bytes], 'file.zip'), new File(['ok'], 'note.txt'),
    new File(['png'], 'pic.png'), new File(['video'], 'clip.mov'),
    new File([bytes], 'bad.exe', { type: 'application/zip' }), new File([], 'empty.zip'),
  ]);
  assert.deepEqual(pasted.attachments.map(a => a.mimeType), ['application/zip', 'application/zip', 'text/plain', 'image/png', 'video/quicktime']);
  assert.equal(pasted.attachments[0].name, '资料.zip');
  assert.deepEqual(fs.readFileSync(pasted.attachments[0].path), Buffer.from(bytes));
  assert.equal(pasted.errors.length, 2);
  fs.truncateSync(source, MAX_ZIP_ATTACHMENT_BYTES + 1);
  assert.match((await native.importAttachmentPaths([source])).errors[0], /maximum size is 500 MiB/);
  assert.match((await importComposerFiles([{ name, size: MAX_ZIP_ATTACHMENT_BYTES + 1 }])).errors[0], /500 MiB/);
  fs.unlinkSync(source);

  const blob = new File([Buffer.alloc(ZIP_IPC_CHUNK_BYTES), bytes], name);
  blob.arrayBuffer = () => assert.fail('must slice clipboard ZIPs before reading');
  const sliced = await importComposerFiles([blob]);
  assert.deepEqual(sliced.errors, []);
  const stored = fs.readFileSync(sliced.attachments[0].path);
  assert.equal(stored.length, blob.size);
  assert.deepEqual(stored.subarray(ZIP_IPC_CHUNK_BYTES), Buffer.from(bytes));
  const rootFiles = path.dirname(path.dirname(zip.path));
  const before = fs.readdirSync(rootFiles);
  blob.slice = (start, end) => {
    if (start) throw new Error('clipboard lost');
    return Blob.prototype.slice.call(blob, start, end);
  };
  assert.deepEqual((await importComposerFiles([blob])).errors, ['clipboard lost']);
  assert.deepEqual(fs.readdirSync(rootFiles), before);

  const draft = { prompt, attachments: [zip] };
  drafts.saveDraftComposer('task', draft);
  drafts.saveDraftComposer('bot', { prompt: 'other', attachments: [] });
  assert.deepEqual(drafts.readDraftComposer('task'), draft);
  drafts.draftComposerSent('task', draft);
  assert.equal(drafts.readDraftComposer('task'), undefined);
  assert.deepEqual(drafts.takeDraftComposer('bot'), { prompt: 'other', attachments: [] });
  const { projectMessages } = require('../../src/shared/remote/projection');
  assert.deepEqual(projectMessages([{ type: 'user_prompt', ...draft }])[0].raw.attachments, [zip]);
  const { buildDeepseekPromptBlocks } = require('../../src/electron/libs/provider/deepseek-images');
  assert.deepEqual(await buildDeepseekPromptBlocks(prompt, [zip]), [
    { type: 'text', text: prompt }, { type: 'text', text: 'Attachment available on disk: ' + zip.path },
  ]);
  const verify = async attachment => {
    const input = await codexInput(root, attachment);
    assert.deepEqual(input, [{ type: 'text', text: prompt }, { type: 'text', text: 'Attachments:\n- ' + name + ': ' + attachment.path }]);
    const archive = fs.readFileSync(input[1].text.slice(input[1].text.indexOf(': ') + 2));
    assert.deepEqual(archive, Buffer.from(bytes));
    const entries = unzipSync(archive);
    assert.equal(strFromU8(entries[member]), marker);
    assert.equal(strFromU8(entries['数据 表/金额.csv']).split('\n').slice(1).reduce((sum, n) => sum + Number(n), 0), 42);
  };
  await verify(zip);

  // Loop back real upload chunks to a paired gateway with a different storage root.
  const { RemoteHostBridge } = require('../../src/electron/remote/host-bridge');
  const { RemoteGateway } = require('../../src/electron/remote/gateway');
  const { RemoteJournal } = require('../../src/electron/remote/journal');
  const { remoteTaskPayload } = require('../../src/electron/remote/task-payload');
  electron.app.getPath = () => path.join(root, 'receiver');
  const journal = new RemoteJournal(path.join(root, 'state'), x => x, x => x);
  journal.update(s => {
    s.config = { enabled: true };
    s.devices = ['controller', 'other'].map(peerId => ({ peerId, name: peerId, pairedAt: 1 }));
  });
  const delivered = [];
  const gateway = new RemoteGateway(journal, {
    attach: native.importAttachmentBytes,
    zipUploads: native.createZipUploads(ATTACHMENT_CHUNK_BYTES),
    projects: () => [{ id: 'p', name: 'project', path: root }],
    sessions: () => [{ id: 's', projectId: 'p', provider: 'codex', status: 'idle', runId: null, updatedAt: 1 }],
    history: () => [],
    start: async (_, provider, text, extras) => { delivered.push({ text, ...remoteTaskPayload(provider, extras) }); return 's'; },
    send: async (_, text, extras) => { delivered.push({ text, ...remoteTaskPayload('codex', extras) }); return true; },
  });
  const dispatch = (request, peer = 'controller') => gateway.dispatch({ id: randomUUID(), ...request }, peer);
  const bridge = new RemoteHostBridge({ load: () => ({ hosts: [] }) });
  const requests = [];
  await assert.rejects(bridge.upload({ client: { request: async request => {
    requests.push(request.method);
    if (request.index === 1) throw new Error('interrupted');
    return (await dispatch(request)).result;
  } } }, [zip]), /interrupted/);
  assert.deepEqual(requests, ['attachment.chunk', 'attachment.chunk', 'attachment.cancel']);
  assert.deepEqual(fs.readdirSync(path.join(root, 'receiver', 'attachments', 'files')), []);
  let chunks = 0;
  const attachmentIds = await bridge.upload({ client: { request: async request => {
    chunks++;
    const reply = await dispatch(request);
    assert.equal(reply.error, undefined);
    return reply.result;
  } } }, [zip]);
  assert.equal(chunks, 2);
  fs.unlinkSync(zip.path);
  for (const action of [{ method: 'create', projectId: 'p', provider: 'codex' }, { method: 'send', sessionId: 's' }]) {
    const command = { ...action, commandId: randomUUID(), expiresAt: Date.now() + 30000, prompt: '' };
    assert.equal((await dispatch({ ...command, attachmentIds: [] })).error, 'INVALID_REQUEST');
    assert.equal((await dispatch({ ...command, attachmentIds }, 'other')).error, 'ATTACHMENT_EXPIRED');
    const text = action.method === 'create' ? '' : prompt;
    const reply = await dispatch({ ...command, prompt: text, attachmentIds });
    assert.equal(reply.result?.state, 'completed', JSON.stringify(reply));
    const result = delivered.shift();
    assert.equal(result.text, text);
    const [remote] = result.attachments;
    assert.ok(remote.path.startsWith(path.join(root, 'receiver', 'attachments') + path.sep));
    await verify(remote);
  }
});
