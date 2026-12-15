// Node-only report regression. Run with node -r tsx/cjs scripts/tests/codex-usage-threads.test.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { zstdCompressSync } = require('node:zlib');
const Database = require('better-sqlite3');
const { ledgerCacheHit, ledgerTotalTokens, buildUsageOverview } = require('../../src/ui/utils/usage-overview-model.ts');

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

  // Codex may compress a rollout without changing the indexed path. A stale
  // sibling must neither override the plain file nor add a second copy.
  const compress = (file, text) => fs.writeFileSync(file + '.zst', zstdCompressSync(Buffer.from(text)));
  compress(child, original);
  poll(612000);
  fs.unlinkSync(child);
  const zipped = poll(612000);
  near(zipped.totals.totalCostUsd, migrated.totals.totalCostUsd);
  assert.deepEqual(zipped.costByType, migrated.costByType);
  assert.strictEqual(poll(612000), zipped);
  fs.writeFileSync(child + '.zst', 'invalid');
  assert.match(poll(510000).note, /incomplete/);
  compress(child, JSON.stringify({ type: 'session_meta', payload: { id: 'external' } }) + '\n' + original);
  poll(510000);
  compress(child, original);
  state.prepare("UPDATE threads SET rollout_path = ? WHERE id = 'child'").run(child + '.zst');
  poll(612000);
  fs.writeFileSync(child, '');
  poll(510000);
  fs.writeFileSync(child, original);
  poll(612000);

  // Recover native ancestry from a compressed header alone. The file has
  // duplicate snapshots, and the timestamp, not the file date, sets the range.
  const orphan = archived(6, 'workflow');
  const orphanFile = path.join(archive, 'rollout-old-' + orphan + '.jsonl');
  const orphanText = fs.readFileSync(orphanFile, 'utf8');
  compress(orphanFile, orphanText);
  poll(714000);
  fs.unlinkSync(orphanFile);
  poll(714000);
  compress(orphanFile, orphanText.replaceAll(new Date(now).toISOString(), new Date(now - 15 * 86400000).toISOString()));
  poll(612000);
  assert.equal(store.getCodexUsageReport(365).totals.totalTokens, 7 * 102000);
  compress(orphanFile, orphanText.replace('workflow', 'external'));
  poll(612000);

  // The server's total already counts input (including reads and writes)
  // and output (including reasoning). Old snapshots may omit total and writes.
  const current = { input_tokens: 1000, cached_input_tokens: 700, cache_write_input_tokens: 200,
    output_tokens: 50, reasoning_output_tokens: 40, total_tokens: 1050 };
  const legacy = { input_tokens: 500, cached_input_tokens: 300, output_tokens: 20 };
  const snapshot = usage => JSON.stringify({ type: 'event_msg', timestamp: new Date(now).toISOString(),
    payload: { type: 'token_count', info: { last_token_usage: usage, total_token_usage: usage } } });
  const baseline = store.getCodexUsageReport(7);
  bind('accounting');
  thread('accounting');
  const file = path.join(tmp, 'accounting.jsonl');
  compress(file, [snapshot(legacy), snapshot(current), snapshot(current)].join('\n'));
  fs.unlinkSync(file);
  const report = store.getCodexUsageReport(7);
  assert.equal(report.totals.totalTokens - baseline.totals.totalTokens, 1570);
  assert.equal(report.totals.inputTokens - baseline.totals.inputTokens, 1500);
  assert.equal(report.totals.cacheReadTokens - baseline.totals.cacheReadTokens, 1000);
  for (const [key, delta] of Object.entries({inputTokens: 300, cacheReadTokens: 1000, cacheWriteTokens: 200, outputTokens: 70})) {
    assert.equal(report.costByType[key] - baseline.costByType[key], delta);
  }
  near(ledgerCacheHit(report.models), report.totals.cacheReadTokens / report.totals.inputTokens);
  Date.now = realNow;

  // Claude Code reports prompt_cache for the main conversation only.
  // The model ledger also includes side calls, and its inputs exclude writes.
  const model = 'claude-sonnet-4-6';
  const claude = store.createSession({ provider: 'claude', model, cwd: tmp, title: 'Cache accounting' });
  const claudeReport = () => store.getAgentUsageReport('claude', 365);
  assert.equal(claudeReport().totals.cacheHitRate, null);
  const usage = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 60, cache_creation_input_tokens: 30 };
  const result = { type: 'result', subtype: 'success', duration_ms: 1, usage };
  const main = { inputTokens: 10, outputTokens: 5, cacheReadInputTokens: 60, cacheCreationInputTokens: 30, costUSD: 1 };
  store.addMessage(claude.id, { ...result, total_cost_usd: 1, modelUsage: { [model]: main } });
  store.addMessage(claude.id, { ...result, total_cost_usd: 3, modelUsage: {
    [model]: { inputTokens: 20, outputTokens: 10, cacheReadInputTokens: 120, cacheCreationInputTokens: 60, costUSD: 2 },
    side: { inputTokens: 5, outputTokens: 2, cacheReadInputTokens: 90, cacheCreationInputTokens: 5, costUSD: 1 },
  } });
  // No per-model totals in this older record. Its writes still count in the denominator.
  store.addMessage(claude.id, { ...result, total_cost_usd: 0.5 });
  const yearly = claudeReport();
  // 30 ordinary input + 180 reads + 90 writes + 15 output for the main
  // model, plus 5 + 90 + 5 + 2 from its side call. Never add usage on top.
  assert.equal(ledgerTotalTokens(yearly), 417);
  assert.equal(yearly.totals.totalTokens, 417);
  assert.equal(yearly.models.find(m => m.model === model).totalTokens, 315);
  assert.equal(yearly.models.find(m => m.model === 'side').totalTokens, 102);
  assert.deepEqual([yearly.totals.inputTokens, yearly.totals.outputTokens, yearly.totals.cacheReadTokens], [30, 15, 180]);
  assert.equal(yearly.daily.reduce((sum, d) => sum + d.totalTokens, 0), 417);
  assert.equal(yearly.daily.reduce((sum, d) => sum + (d.byModel[model] ?? 0), 0), 315);
  const codexYear = store.getCodexUsageReport(365);
  const overview = buildUsageOverview([
    { provider: 'claude', title: 'Claude', range: yearly, year: yearly },
    { provider: 'codex', title: 'Codex', range: codexYear, year: codexYear },
  ], 365);
  assert.equal(overview.totalTokens, 417 + codexYear.totals.totalTokens);
  assert.equal(ledgerTotalTokens(overview.report), overview.totalTokens);
  assert.equal(overview.yearDaily.reduce((sum, day) => sum + day.totalTokens, 0), overview.totalTokens);
  near(yearly.totals.totalCostUsd, 3.5);
  near(yearly.totals.cacheHitRate, 0.6);
  near(ledgerCacheHit(yearly.models.filter(m => m.model === model)), 0.6);
  near(ledgerCacheHit(yearly.models.filter(m => m.model === 'side')), 0.9);
  near(ledgerCacheHit(yearly.models), 270 / 400);
  assert.equal(yearly.costByType.cacheWriteTokens, 95);

  // Without cache counters both an old model snapshot and an old usage-only
  // row contribute just ordinary input and output. Replaying unchanged
  // cumulative totals with an empty turn contributes nothing.
  const old = store.createSession({ provider: 'claude', model, cwd: tmp, title: 'Legacy Claude' });
  const oldUsage = { input_tokens: 8, output_tokens: 2 };
  const oldModel = { [model]: { inputTokens: 8, outputTokens: 2, costUSD: 1 } };
  store.addMessage(old.id, { ...result, usage: oldUsage, modelUsage: oldModel, total_cost_usd: 1 });
  store.addMessage(old.id, { ...result, usage: { input_tokens: 0, output_tokens: 0 }, modelUsage: oldModel, total_cost_usd: 1 });
  store.addMessage(old.id, { ...result, usage: oldUsage, total_cost_usd: 0.5 });
  assert.equal(ledgerTotalTokens(claudeReport()), 437);
  near(claudeReport().totals.totalCostUsd, 5);
  console.log('Usage: owned threads, compression, ranges, cache, costs and legacy records passed');
} finally {
  state.close();
  store.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
