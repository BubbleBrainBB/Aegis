// Run with node --require tsx/cjs --test scripts/tests/composer-folders.test.cjs
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');
const ts = require('typescript');
const { withDirectoryReferences, REMOTE_DIRECTORY_ERROR } = require('../../src/shared/directory-references');
const { parseRemoteProjectPath } = require('../../src/shared/remote/remote-path');
const { projectMessages } = require('../../src/shared/remote/projection');
const { droppedFiles, importComposerFiles } = require('../../src/ui/utils/import-composer-files');
const { saveDraftComposer, takeDraftComposer } = require('../../src/ui/utils/draft-composer');
const { stepPromptHistory, EMPTY_PROMPT_HISTORY_NAV } = require('../../src/ui/utils/prompt-history');
const { useComposerQueueStore } = require('../../src/ui/store/useComposerQueueStore');
const leases = require('../../src/ui/utils/start-lease');

function mockModules(mocks, run) {
  const load = Module._load;
  Module._load = function (id, ...args) { return mocks[id] ?? load.call(this, id, ...args); };
  try { return run(); } finally { Module._load = load; }
}

// Use the actual event router without booting Electron or connecting to a runner.
function eventRouter(bindings) {
  const source = fs.readFileSync(path.resolve(__dirname, '../../src/electron/ipc-handlers.ts'), 'utf8');
  const ast = ts.createSourceFile('ipc.ts', source, ts.ScriptTarget.Latest, true);
  const handler = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'handleClientEvent');
  const { outputText } = ts.transpileModule(handler.getText(ast), { compilerOptions: { target: ts.ScriptTarget.ES2022 } });
  return Function(...Object.keys(bindings), outputText + '\nreturn handleClientEvent;')(...Object.values(bindings));
}

test('composer drop → native import, draft/queue/restore, local dispatch and remote isolation', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'composer-folders-')));
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); delete global.window; });
  const profile = path.join(root, 'userData');
  const handlers = new Map();
  const thumbnails = [];
  const native = mockModules({
    electron: {
      app: { getPath: () => profile },
      ipcMain: { removeAllListeners() {} },
      nativeImage: { createThumbnailFromPath: async file => {
        thumbnails.push(file);
        return { isEmpty: () => false, toDataURL: () => 'data:image/png;base64,dGVzdA==' };
      } },
    },
    '../util': { ipcMainHandle: (id, cb) => handlers.set(id, cb), ipcMainOn() {} },
  }, () => {
    require('../../src/electron/ipc/attachments').setupAttachmentIPC({});
    return require('../../src/electron/libs/file-attachments');
  });
  global.window = { electron: {
    getPathForFile: f => f.path,
    importComposerPaths: paths => handlers.get('import-composer-paths')(null, paths),
    importAttachments: paths => handlers.get('import-attachments')(null, paths),
    createFileAttachment: (name, data) => handlers.get('create-file-attachment')(null, name, data),
  } };
  const dir = path.join(root, '项目 "test".md');
  const alias = path.join(root, 'alias');
  const note = path.join(root, 'note.txt');
  const image = path.join(root, 'pic.png');
  const invalid = path.join(root, 'unsupported.xyz');
  fs.mkdirSync(path.join(dir, 'nested'), { recursive: true });
  const marker = path.join(dir, 'nested', 'marker.txt');
  fs.writeFileSync(marker, 'not in the prompt');
  fs.symlinkSync(dir, alias, 'dir');
  for (const file of [note, image, invalid]) fs.writeFileSync(file, 'snapshot');
  const files = [dir, alias, note, image, invalid, note].map(path => ({ path }));
  const drop = droppedFiles({ files: [], items: files.map(file => ({ kind: 'file', getAsFile: () => file })) });
  const only = await importComposerFiles([files[0]], 'local');
  assert.equal(fs.existsSync(profile), false, 'folder-only drop makes no snapshot');
  assert.deepEqual(only.attachments, []);
  assert.equal(only.directoryReferences[0].path, dir);
  const second = path.join(root, 'empty');
  fs.mkdirSync(second);
  const multiple = await importComposerFiles([{ path: second }, ...files.slice(0, 2)], 'local');
  assert.deepEqual(multiple.directoryReferences.map(ref => ref.path), [second, dir]);
  const summarize = ref => handlers.get('get-composer-folder-summary')(null, ref);
  assert.deepEqual(await summarize(only.directoryReferences[0]), { files: 0, folders: 1, truncated: false }, 'no recursive scan');
  assert.deepEqual(await summarize(multiple.directoryReferences[0]), { files: 0, folders: 0, truncated: false });
  for (const name of ['.DS_Store', 'a.md', 'b.md', 'c.txt', 'd.txt']) fs.writeFileSync(path.join(second, name), 'data');
  assert.deepEqual(await summarize(multiple.directoryReferences[0]), { files: 4, folders: 0, truncated: false }, 'live count excludes Finder metadata');
  assert.equal(await summarize({ ...only.directoryReferences[0], id: 'other' }), null);
  assert.equal(fs.existsSync(profile), false);
  await assert.rejects(native.validateDirectoryReferences([{ ...only.directoryReferences[0], path: './relative' }]), /Invalid local/);
  const mixed = await importComposerFiles(drop, 'local');
  assert.deepEqual(mixed.directoryReferences, only.directoryReferences);
  assert.deepEqual(mixed.attachments.map(a => a.kind), ['file', 'image']);
  const doc = mixed.attachments[0];
  const preview = (id, name) => handlers.get('read-composer-document-thumbnail')(null, id, name);
  assert.match(await preview(doc.id, doc.name), /^data:image\/png/);
  assert.equal(await preview(doc.id, '../note.txt'), null);
  assert.equal(await preview('../', doc.name), null);
  assert.equal(await preview(mixed.attachments[1].id, 'pic.png'), null);
  fs.symlinkSync(note, path.join(path.dirname(doc.path), 'outside.txt'));
  assert.equal(await preview(doc.id, 'outside.txt'), null);
  assert.deepEqual(thumbnails, [doc.path], 'only the imported document snapshot is previewed');
  assert.equal(doc.previewText, undefined, 'thumbnail data stays out of the prompt');
  assert.equal(mixed.errors.length, 1);
  assert.match(mixed.errors[0], /not supported/);
  fs.writeFileSync(note, 'changed');
  assert.equal(fs.readFileSync(mixed.attachments[0].path, 'utf8'), 'snapshot');
  assert.match((await importComposerFiles([files[0]])).errors[0], /not a folder/);
  assert.equal((await importComposerFiles([new File(['text'], 'inline.txt')])).attachments[0].kind, 'file');
  const remote = await importComposerFiles(drop, 'remote');
  assert.equal(remote.directoryReferences, undefined);
  assert.ok(remote.errors.includes(REMOTE_DIRECTORY_ERROR));
  assert.deepEqual(remote.attachments.map(a => a.kind), ['file', 'image']);
  assert.equal(fs.readFileSync(remote.attachments[0].path, 'utf8'), 'changed');
  assert.deepEqual(remote.attachments[1], mixed.attachments[1]);

  const directoryReferences = only.directoryReferences;
  const draft = { prompt: '', attachments: [], directoryReferences };
  saveDraftComposer('a', draft);
  assert.equal(takeDraftComposer('b'), undefined);
  assert.deepEqual(takeDraftComposer('a'), draft);
  const lease = leases.acquireStart('a', { ...draft, goal: false });
  leases.markStartSent(lease);
  leases.startFailed(lease);
  assert.deepEqual(leases.startLeaseFor('a').sent.directoryReferences, directoryReferences);
  const history = [{ text: 'earlier', ids: ['1'] }];
  const prev = stepPromptHistory(history, EMPTY_PROMPT_HISTORY_NAV, 'prev', '', [], directoryReferences);
  assert.deepEqual(stepPromptHistory(history, prev.nav, 'next', 'earlier', []).directoryReferences, directoryReferences);

  const sent = [];
  const store = useComposerQueueStore.getState();
  const entry = { id: '1', ...draft, displayPrompt: 'read', effectivePrompt: 'read', references: {} };
  store.enqueue('a', entry);
  assert.deepEqual(store.takeOne('a', '1').directoryReferences, directoryReferences);
  store.restore('a', [entry]);
  store.enqueue('a', { ...entry, id: 'failed', needsEdit: true });
  store.enqueue('a', { ...entry, id: '2', displayPrompt: 'again', effectivePrompt: 'again' });
  const state = status => ({ sessions: { a: { provider: 'codex', status } } });
  let notify;
  mockModules({
    '../store/useAppStore': { useAppStore: { getState: () => state('running'), subscribe: cb => { notify = cb; } } },
    '../hooks/useIPC': { sendEvent: event => sent.push(event) },
  }, () => require('../../src/ui/lib/queue-auto-flush').startQueueAutoFlush());
  notify(state('completed'));
  assert.deepEqual(sent[0].payload.directoryReferences, directoryReferences);
  assert.equal(sent[0].payload.effectivePrompt, 'read\n\nagain');
  assert.deepEqual(store.takeNextBatch('a'), []);
  assert.deepEqual(store.takeOne('a', 'failed').directoryReferences, directoryReferences);

  const calls = [], errors = [], forwarded = [];
  const router = eventRouter({
    validateDirectoryReferences: native.validateDirectoryReferences, parseRemoteProjectPath, REMOTE_DIRECTORY_ERROR,
    isRemoteSessionId: id => id.startsWith('rh-'),
    sendSessionReply: (_, event) => errors.push(event.payload),
    handleRemoteHostEvent: event => { forwarded.push(event); return false; },
    handleSessionStart: (_, p) => calls.push(p),
    handleSessionContinue: (_, p) => calls.push(p),
    handleEditLatestPrompt: (_, p) => calls.push(p),
  });
  const start = { type: 'session.start', payload: { ...draft, cwd: root, startId: 's', codexPermissionMode: 'default' } };
  const retry = { type: 'session.editLatestPrompt', payload: { ...draft, sessionId: 'a' } };
  for (const event of [start, sent[0], retry]) await router(null, event);
  assert.equal(calls.length, 3);
  assert.equal(calls[0].cwd, root);
  assert.equal(calls[0].codexPermissionMode, 'default');
  assert.equal(calls[0].runtimeWorkspaceRoots, undefined);
  for (const payload of calls) {
    const text = withDirectoryReferences(payload.prompt, payload.directoryReferences);
    assert.ok(text.includes(JSON.stringify([dir])));
    assert.doesNotMatch(text, /marker.txt|not in the prompt/);
  }
  fs.writeFileSync(marker, 'new content');
  await native.validateDirectoryReferences(directoryReferences);
  assert.equal(fs.readFileSync(path.join(directoryReferences[0].path, 'nested', 'marker.txt'), 'utf8'), 'new content');
  const projection = projectMessages([{ ...draft, type: 'user_prompt' }]);
  assert.ok(!JSON.stringify(projection).includes(root));
  await router(null, { ...start, payload: { ...start.payload, cwd: '/aegis-remote/0123456789ab/p/test' } });
  for (const type of ['session.continue', 'session.editLatestPrompt']) {
    await router(null, { type, payload: { ...draft, sessionId: 'rh-0123456789ab-a' } });
  }
  assert.deepEqual(errors.map(e => e.message), Array(3).fill(REMOTE_DIRECTORY_ERROR));
  assert.equal(errors[0].startId, 's');
  assert.ok(errors.every(e => !e.rejectedFollowUp));
  assert.equal(forwarded.length, 3, 'remote references never reach the bridge');
  fs.renameSync(dir, dir + '.old');
  fs.mkdirSync(dir);
  assert.equal(await summarize(directoryReferences[0]), null, 'do not count a substituted folder');
  await router(null, sent[0]);
  assert.deepEqual(errors.at(-1).rejectedFollowUp, sent[0].payload);
  await router(null, retry);
  assert.equal(errors.at(-1).rejectedFollowUp, undefined);
  assert.match(errors.at(-1).message, /changed or is inaccessible/);
  assert.equal(calls.length, 3, 'do not rewrite history for a replaced folder');
});

test('each conversation keeps its own unsent composer content', () => {
  const drafts = require('../../src/ui/utils/draft-composer');
  const file = (name) => ({ id: name, path: `/tmp/${name}`, name, size: 1, mimeType: 'text/plain', kind: 'file' });
  const notes = file('notes.txt');
  const folder = { id: 'dir', path: '/projects/assets', name: 'assets' };

  // Two tasks of one bot are two conversations; neither sees the other's.
  drafts.saveDraftComposer('task-a', { prompt: 'for A', attachments: [notes], directoryReferences: [folder] });
  drafts.saveDraftComposer('task-b', { prompt: 'for B', attachments: [] });
  assert.equal(drafts.readDraftComposer('task-a').prompt, 'for A');
  assert.deepEqual(drafts.readDraftComposer('task-a').attachments, [notes]);
  assert.deepEqual(drafts.readDraftComposer('task-a').directoryReferences, [folder]);
  assert.equal(drafts.readDraftComposer('task-b').prompt, 'for B');
  assert.deepEqual(drafts.readDraftComposer('task-b').attachments, []);
  assert.equal(drafts.readDraftComposer('main-bot'), undefined);
  assert.equal(drafts.readDraftComposer(null), undefined);
  // Reading does not hand the content over: it is still there for the next visit.
  assert.equal(drafts.readDraftComposer('task-a').prompt, 'for A');

  // What was kept is a copy of the list: adding a file to the composer later does not change it.
  const live = [notes];
  drafts.saveDraftComposer('task-c', { prompt: '', attachments: live });
  live.push(file('later.txt'));
  assert.equal(drafts.readDraftComposer('task-c').attachments.length, 1);

  // An emptied composer keeps nothing.
  drafts.saveDraftComposer('task-b', { prompt: '', attachments: [], directoryReferences: [] });
  assert.equal(drafts.readDraftComposer('task-b'), undefined);

  // A send that finished off screen removes only the message that was sent.
  const sent = drafts.readDraftComposer('task-a');
  drafts.draftComposerSent('task-c', sent);
  assert.equal(drafts.readDraftComposer('task-c').attachments.length, 1, 'another conversation is left alone');
  drafts.saveDraftComposer('task-a', { ...sent, prompt: 'for A, and more typed since' });
  drafts.draftComposerSent('task-a', sent);
  assert.equal(drafts.readDraftComposer('task-a').prompt, 'for A, and more typed since', 'words typed since the send stay');
  drafts.saveDraftComposer('task-a', { ...sent, attachments: [notes, file('added.txt')] });
  drafts.draftComposerSent('task-a', sent);
  assert.equal(drafts.readDraftComposer('task-a').attachments.length, 2, 'a file added since the send stays');
  drafts.saveDraftComposer('task-a', sent);
  // A composer showing that conversation again hears of it; one showing another does not.
  const heard = [];
  const stopA = drafts.watchSentDraftComposer('task-a', (message) => heard.push(['a', message.prompt]));
  const stopC = drafts.watchSentDraftComposer('task-c', (message) => heard.push(['c', message.prompt]));
  drafts.draftComposerSent('task-a', { ...sent, attachments: [...sent.attachments] });
  assert.equal(drafts.readDraftComposer('task-a'), undefined, 'the sent message itself goes');
  assert.deepEqual(heard, [['a', 'for A']]);
  stopA(); stopC();
  drafts.draftComposerSent('task-a', sent);
  assert.equal(heard.length, 1, 'a composer that left no longer hears');
  assert.equal(drafts.sameDraftComposer(sent, { ...sent, directoryReferences: [] }), false);
  assert.equal(drafts.sameDraftComposer({ prompt: 'x', attachments: [] }, { prompt: 'x', attachments: [], directoryReferences: [] }), true);

  drafts.saveDraftComposer(drafts.NEW_TASK_DRAFT, { prompt: 'a new task', attachments: [] });
  assert.equal(drafts.readDraftComposer(drafts.NEW_TASK_DRAFT).prompt, 'a new task');
  drafts.clearDraftComposer(drafts.NEW_TASK_DRAFT);
  drafts.clearDraftComposer('task-c');
  assert.equal(drafts.readDraftComposer(drafts.NEW_TASK_DRAFT), undefined);
  assert.equal(drafts.readDraftComposer('task-c'), undefined);
});
