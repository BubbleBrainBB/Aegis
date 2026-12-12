// node --require tsx/cjs scripts/tests/workstream-command-output.test.cjs
// Real app-server notifications and SQLite, without Electron or user sessions.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-output-'));
process.env.AEGIS_USER_DATA_DIR = tmp;
process.env.CODEX_HOME = path.join(tmp, '.codex');
os.homedir = () => tmp;
const original = Module._load;
Module._load = function (name, ...args) {
  if (name === 'electron') return { app: { isPackaged: true, getPath: () => tmp } };
  return original.call(this, name, ...args);
};
const sessions = require('../../src/electron/libs/session-store.ts');
const { toUnifiedSessionRecord, getHistorySourceForSession } = require('../../src/electron/libs/history/registry.ts');
const { CodexAppServerManager } = require('../../src/electron/libs/provider/codex-app-server-manager.ts');
const { CodexAdapter } = require('../../src/electron/libs/provider/codex-adapter.ts');

async function verify() {
  sessions.initialize();
  const id = sessions.createSession({ provider: 'codex', title: 'Output test', cwd: tmp }).id;
  const manager = new CodexAppServerManager(tmp);
  manager.generation = 1;
  manager.sessions.set(id, { threadId: id, providerThreadId: 'native', generation: 1, cwd: tmp, status: 'ready' });
  const adapter = new CodexAdapter(tmp, { managerFactory: () => manager });
  adapter.runtimeManagers.set(id, manager);
  adapter.setupEventForwarding(manager, id);
  let time = 1000;
  adapter.events.on('event', event => {
    if (event.type === 'message') sessions.addMessage(id, { ...event.message, createdAt: ++time });
  });
  const notify = (method, fields) => manager.handleNotification({ method, params: { threadId: 'native', ...fields } });
  const run = (itemId, result, deltas = []) => {
    const item = { id: itemId, type: 'commandExecution', command: "/bin/zsh -lc 'npm test'" };
    notify('item/started', { item: { ...item, status: 'inProgress' } });
    for (const delta of deltas) notify('item/commandExecution/outputDelta', { itemId, delta });
    notify('item/completed', { item: { ...item, status: 'completed', exitCode: 0, ...result } });
  };
  const long = 'first line\n' + '测试 output\n'.repeat(15000) + 'last line';
  // Split the emoji across the spill boundary, then spill a second batch.
  const chunk = 'x'.repeat(2 * 1024 * 1024 - 31999) + '🧪' + 'y'.repeat(31999);
  const streamed = chunk + chunk + 'last delta';
  run('short', { aggregatedOutput: 'ok' });
  run('quiet', { aggregatedOutput: '' });
  run('long', { aggregatedOutput: long }, ['temporary tail']);
  run('delta', {}, [chunk, chunk, 'last delta']);
  run('fragment', { aggregatedOutput: 'retained tail', outputTruncated: true });
  run('absent', { outputDeferred: true });
  sessions.close();
  sessions.initialize();
  const session = toUnifiedSessionRecord(sessions.getSession(id));
  const source = getHistorySourceForSession(session);
  const results = messages => Object.fromEntries(messages.filter(m => m.type === 'user')
    .map(m => [m.message.content[0].tool_use_id, m.message.content[0]]));
  const page = async () => results((await source.loadLatest(session, 100)).messages);
  const history = await page();
  assert.equal(history.short.content, 'ok');
  assert.equal(history.short.execution.outputMessageId, undefined);
  assert.equal(history.quiet.content, '');
  assert.equal(history.quiet.execution.commandOutput, 'text');
  assert.equal(history.fragment.execution.commandOutput, 'partial');
  assert.equal(history.absent.execution.commandOutput, 'unavailable');
  for (const key of ['long', 'delta']) {
    const expected = key === 'long' ? long : streamed;
    const ref = history[key].execution.outputMessageId;
    assert.ok(ref);
    assert.equal(history[key].content, expected.slice(-2048));
    assert.ok(await sessions.readCommandOutput(id, ref, key) === expected);
    assert.equal(await sessions.readCommandOutput(id, ref, 'short'), null);
    assert.equal(await sessions.readCommandOutput('other', ref, key), null);
    assert.ok(results(await source.loadAll(session))[key].content === expected);
  }
  const latest = await source.loadLatest(session, 6);
  const older = results((await source.loadBefore(session, latest.cursor, 10)).messages);
  const ref = history.long.execution.outputMessageId;
  assert.equal(older.long.execution.outputMessageId, ref);
  const anchor = sessions.getStoredMessage(id, ref).createdAt;
  const file = path.join(tmp, 'message-artifacts', id, ref + '.json');
  const raw = fs.readFileSync(file);
  fs.writeFileSync(file, 'incomplete');
  assert.deepEqual((await page()).long, history.long, 'collapsed page does not read the artifact');
  const around = await source.loadAround(session, anchor, 1, 1);
  assert.equal(results(around.messages).long.execution.outputMessageId, ref);
  await assert.rejects(sessions.readCommandOutput(id, ref, 'long'));
  fs.writeFileSync(file, raw);
  assert.equal(await sessions.readCommandOutput(id, ref, 'long'), long);
  fs.unlinkSync(file);
  assert.equal(await sessions.readCommandOutput(id, ref, 'long'), null);
  assert.deepEqual((await page()).long, history.long);
  console.log('Command output: native, SQLite reopen, older page, full transcript, isolation, missing and retry passed');
}
verify().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  sessions.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
