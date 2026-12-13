// Node-only report regression. Run with node -r tsx/cjs scripts/tests/codex-usage-threads.test.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const Database = require('better-sqlite3');
const { ledgerCacheHit, buildUsageOverview } = require('../../src/ui/utils/usage-overview-model.ts');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-codex-usage-'));
os.homedir = () => tmp;
delete process.env.CODEX_SQLITE_HOME;
process.env.CODEX_HOME = path.join(tmp, '.codex');
fs.mkdirSync(process.env.CODEX_HOME);
const originalLoad = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { app: { getPath: () => tmp, isPackaged: false } };
  return originalLoad.call(this, id, ...args);
};
const store = require('../../src/electron/libs/session-store.ts');
Module._load = originalLoad;
const state = new Database(path.join(process.env.CODEX_HOME, 'state_5.sqlite'));
state.exec('CREATE TABLE threads(id TEXT PRIMARY KEY,rollout_path TEXT,model TEXT,tokens_used INTEGER,source TEXT)');
state.exec('CREATE TABLE thread_spawn_edges(parent_thread_id TEXT, child_thread_id TEXT PRIMARY KEY)');
const astra = 'gpt-6.3-astra';
const now = Date.now();
function bind(id, hiddenFromThreads = false) {
  const session = store.createSession({ provider: 'codex', model: astra, cwd: tmp, title: id, hiddenFromThreads });
  store.updateCodexSessionId(session.id, id);
  return session.id;
}
function thread(id, parent = null, model = astra, age = 0) {
  const file = path.join(tmp, id + '.jsonl');
  const source = parent ? JSON.stringify({ subagent: { thread_spawn: { parent_thread_id: parent } } }) : 'cli';
  state.prepare('INSERT INTO threads VALUES(?,?,?,?,?)').run(id, file, model, 102000, source);
  const usage = { input_tokens: 100000, cached_input_tokens: 30000, cache_write_input_tokens: 10000,
    output_tokens: 2000, total_tokens: 102000 };
  const event = JSON.stringify({ type: 'event_msg', timestamp: new Date(now - age * 86400000).toISOString(),
    payload: { type: 'token_count', info: { last_token_usage: usage, total_token_usage: usage } } });
  // No turn_context: the fallback must be the child's model, not its parent's.
  fs.writeFileSync(file, [event, event].join('\n'));
}
const near = (a, b) => assert(Math.abs(a - b) < 1e-9, a + ' != ' + b);
try {
  store.initialize();
  const root = bind('root');
  bind('workflow', true);
  thread('root');
  thread('workflow');
  thread('child', 'root');
  thread('grandchild', 'child', 'gpt-6.2-sol');
  thread('worker', 'workflow');
  thread('historical', 'worker', astra, 15);
  thread('external');
  thread('unrelated', 'external');
  thread('broken');
  state.prepare("UPDATE threads SET source = '{thread_spawn' WHERE id = 'broken'").run();
  state.exec("INSERT INTO thread_spawn_edges VALUES ('root','child'), ('child','root'), ('workflow','worker')");
  // A recent child has both indexes, a historical child has only source, a worker only an edge.
  state.prepare("UPDATE threads SET source = 'cli' WHERE id = 'worker'").run();
  const recent = store.getAgentUsageReport('codex', 7);
  assert.equal(recent.totals.sessionCount, 2);
  assert.equal(recent.totals.totalTokens, 5 * 102000);
  assert.equal(recent.models.find(m => m.model === astra).sessionCount, 2);
  assert.equal(recent.models.find(m => m.model === 'gpt-6.2-sol').totalTokens, 102000);
  assert.equal(recent.costMode, 'estimated');
  near(recent.totals.totalCostUsd, 4 * .672 + .168);
  near(recent.totals.cacheHitRate, .3);
  near(ledgerCacheHit(recent.models), .3);
  const other = { ...recent.models[0], inputTokens: 60000, cacheReadTokens: 40000, cacheInputTokens: undefined };
  near(ledgerCacheHit([other]), .4);
  const mixed = buildUsageOverview([
    { provider: 'codex', title: 'Primary', range: recent, year: recent },
    { provider: 'claude', title: 'Secondary', range: { ...recent, models: [other] }, year: null },
  ], 7);
  near(ledgerCacheHit(mixed.report.models.filter(m => m.model === astra)), .32);
  const older = store.getCodexUsageReport(30);
  assert.equal(older.totals.totalTokens, 6 * 102000);
  assert.equal(older.daily.reduce((sum, day) => sum + day.totalTokens, 0), 6 * 102000);
  assert.equal(older.costCoverage.pricedTokens, 6 * 102000);
  store.addMessage(root, { type: 'result', subtype: 'success', createdAt: now + 100, duration_ms: 1,
    total_cost_usd: 42, costSource: 'reported', usage: { input_tokens: 100000, output_tokens: 2000 } });
  const paid = store.getCodexUsageReport(7);
  near(paid.totals.totalCostUsd, 42 + 3 * .672 + .168);
  assert.equal(paid.costBasis, 'reported-and-api');
  assert.equal(paid.costMode, 'estimated');
  const bound = bind('child');
  assert.equal(store.getCodexUsageReport(7).totals.sessionCount, 3);
  assert.equal(store.getCodexUsageReport(7).totals.totalTokens, 5 * 102000);
  store.setCodexSessionId(bound, null);
  assert.equal(store.getCodexUsageReport(7).totals.sessionCount, 2);
  // A retained spawn edge and rollout still identify a child missing from threads.
  const lost = '10000000-0000-0000-0000-000000000001';
  const history = path.join(process.env.CODEX_HOME, 'sessions', '2026');
  fs.mkdirSync(history, { recursive: true });
  fs.writeFileSync(path.join(history, 'rollout-old-' + lost + '.jsonl'),
    JSON.stringify({ type: 'turn_context', payload: { model: astra } }) + '\n' +
    fs.readFileSync(path.join(tmp, 'child.jsonl'), 'utf8'));
  state.prepare("INSERT INTO thread_spawn_edges VALUES ('workflow', ?)").run(lost);
  assert.equal(store.getCodexUsageReport(365).costCoverage.pricedTokens, 7 * 102000);
  state.exec('DROP TABLE thread_spawn_edges');
  assert.equal(store.getCodexUsageReport(90).totals.totalTokens, 4 * 102000, 'legacy source-only database');
  // Retain the same 7-day selection across independent external changes.
  const realNow = Date.now;
  let clock = new Date(now).setHours(12, 0, 0, 0);
  Date.now = () => clock;
  function poll(tokens, sessions = 2) {
    clock += 60_000;
    const report = store.getAgentUsageReport('codex', 7);
    assert.equal(report.totals.totalTokens, tokens);
    assert.equal(report.totals.sessionCount, sessions);
    assert.equal(report.daily.reduce((sum, day) => sum + day.totalTokens, 0), tokens);
    assert.equal(report.models.reduce((sum, row) => sum + row.totalTokens, 0), tokens);
    near(report.totals.cacheHitRate, .3);
    return report;
  }
  const child = path.join(tmp, 'child.jsonl');
  const original = fs.readFileSync(child, 'utf8');
  fs.unlinkSync(child);
  assert.match(poll(306000).note, /incomplete/);
  fs.mkdirSync(child);
  poll(306000);
  fs.rmdirSync(child);
  fs.writeFileSync(child, 'null\n' + original + '\n{"type":');
  const restored = poll(408000);
  near(restored.totals.totalCostUsd, 42 + 2 * .672 + .168);
  assert.strictEqual(poll(408000), restored, 'unchanged owned files reuse the report');
  fs.writeFileSync(child, '');
  poll(306000);
  fs.appendFileSync(child, original);
  poll(408000);

  // Split the graph across homes. There is no model column in the first
  // home and the only link to its parent lives in the second home.
  const sqliteHome = process.env.CODEX_SQLITE_HOME = path.join(tmp, '独立 SQLite');
  fs.mkdirSync(sqliteHome);
  const index = new Database(path.join(sqliteHome, 'state_5.sqlite'));
  index.exec('CREATE TABLE threads(id TEXT PRIMARY KEY, rollout_path TEXT); CREATE TABLE thread_spawn_edges(parent_thread_id TEXT, child_thread_id TEXT)');
  function edge(parent, id) {
    index.prepare('INSERT INTO thread_spawn_edges VALUES (?, ?)').run(parent, id);
  }
  edge('child', 'worker');
  edge('child', 'worker');
  index.prepare('INSERT INTO threads VALUES (?, ?)').run('worker', path.join(tmp, 'worker.jsonl'));
  state.exec("DELETE FROM threads WHERE id = 'worker'");
  poll(510000);
  edge('external', 'worker');
  poll(408000); // Ambiguous ownership must not leak another client's thread.
  index.close();

  // Restore orphaned archived history only from matching native spawn headers.
  const archive = path.join(process.env.CODEX_HOME, 'archived_sessions');
  fs.mkdirSync(archive);
  function archived(n, parent, override = {}) {
    const id = '20000000-0000-0000-0000-' + String(n).padStart(12, '0');
    const source = { subagent: { thread_spawn: { parent_thread_id: parent } } };
    const header = JSON.stringify({type: 'session_meta', payload: { id, source, ...override }});
    const context = JSON.stringify({ type: 'turn_context', payload: { model: astra } });
    fs.writeFileSync(path.join(archive, 'rollout-old-' + id + '.jsonl'), [header, context, original].join('\n'));
    return id;
  }
  const historical = archived(1, 'workflow');
  archived(2, historical);
  archived(3, 'external');
  archived(4, 'root', { id: 'different' });
  archived(5, 'root', { source: 'cli', forked_from_id: 'root' });
  const migrated = poll(612000);
  near(migrated.totals.totalCostUsd, 42 + 4 * .672 + .168);
  Date.now = realNow;
  console.log('Codex usage: owned native spawns, workflow, cycles, ranges, cache, actual costs and legacy DB passed');
} finally {
  state.close();
  store.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
