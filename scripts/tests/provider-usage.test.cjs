// node -r tsx/cjs scripts/tests/provider-usage.test.cjs
// Real SQLite, scratch CLI homes, no Electron, network or provider processes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const Database = require('better-sqlite3');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-providers-'));
const realHome = os.homedir, realNow = Date.now, load = Module._load;
os.homedir = () => home;
const now = Date.parse('2026-12-15T12:00:00Z');
Date.now = () => now;
Module._load = function(id, ...args) {
  if (id === 'electron') return { app: { getPath: () => home, isPackaged: false, getAppPath: () => home } };
  return load.call(this, id, ...args);
};
const store = require('../../src/electron/libs/session-store.ts');
const { addAgentCost, emptyCostDetails, estimateAgentApiCost } = require('../../src/electron/libs/agent-cost.ts');
const { isDeepseekPeakPeriod, estimateDeepseekUsageCost } = require('../../src/electron/libs/deepseek-pricing.ts');
const { ledgerCacheHit, ledgerTotalTokens, buildUsageOverview } = require('../../src/ui/utils/usage-overview-model.ts');
const { relabelUsageReportModels } = require('../../src/ui/utils/usage-model-labels.ts');
const { readKimiTurnRecords } = require('../../src/electron/libs/kimi-usage-history.ts');
const task = (provider, model) => store.createSession({ title: provider, provider, model, cwd: home }).id;
const turn = (id, usage, extra = {}) => store.addMessage(id, {
  type: 'result', subtype: 'success', duration_ms: 1, createdAt: now, total_cost_usd: 0, usage, ...extra,
});
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + ' != ' + b);
const sum = (rows, f) => rows.reduce((s, r) => s + f(r), 0);
function check(provider, total, hit, days = 365) {
  const r = store.getAgentUsageReport(provider, days);
  assert.equal(r.totals.totalTokens, total, provider);
  assert.equal(ledgerTotalTokens(r), total);
  assert.equal(sum(r.daily, d => d.totalTokens), total);
  assert.equal(sum(r.daily, d => sum(Object.values(d.byModel), n => n)), total);
  near(sum(r.daily, d => sum(Object.values(d.byModelCostUsd), n => n)), r.totals.totalCostUsd);
  near(ledgerCacheHit(r.models) ?? 0, hit);
  near(r.totals.cacheHitRate ?? 0, hit);
  const c = r.costCoverage;
  assert.equal(c.pricedTokens + c.unpricedTokens + (c.unknownTokens ?? 0), total);
  const s = r.costByType;
  near(s.inputCostUsd + s.outputCostUsd + s.cacheReadCostUsd + s.cacheWriteCostUsd + s.unsplitCostUsd, r.totals.totalCostUsd);
  return r;
}
const buckets = { input_tokens: 20, output_tokens: 10, cache_read_input_tokens: 70, cache_creation_input_tokens: 10 };
const inclusive = { ...buckets, input_tokens: 100 };
const empty = { input_tokens: 0, output_tokens: 0 };
async function test() {
  store.initialize();
  for (const p of ['antigravity', 'pi', 'mimo', 'minimax']) {
    const id = task(p, 'unlisted');
    turn(id, { ...buckets, total_tokens: 110, reasoning_output_tokens: 4 });
    turn(id, buckets);
    turn(id, { input_tokens: 20, output_tokens: 10 }, { createdAt: now - 10 * 86400000 });
    turn(id, buckets, { copiedFromSessionId: 'another' });
    turn(id, buckets, { parentToolUseId: 'child' });
    check(p, 250, 140 / 220);
    check(p, 220, .7, 7);
  }
  const devin = task('devin', 'unlisted');
  turn(devin, inclusive);
  check('devin', 110, .7);
  const bubble = task('bubble', 'a:x');
  turn(bubble, { ...inclusive, total_tokens: 190 }, { model: 'a:x', costSource: 'reported', total_cost_usd: 1 });
  turn(bubble, { ...inclusive, cache_read_input_tokens: 50 }, { model: 'b:x' });
  const b = check('bubble', 220, .6);
  const alias = relabelUsageReportModels(b, m => m.split(':')[1], { keepSources: true });
  assert.equal(alias.models.length, 1);
  assert.equal(alias.models[0].sessionCount, 1);
  assert.equal(alias.models[0].cacheInputTokens, 200);
  assert.equal(alias.daily.at(-1).byModel.x, 220);
  near(ledgerCacheHit(alias.models), .6);
  assert.deepEqual(alias.costCoverage, { pricedTokens: 110, unpricedTokens: 110, unpricedModels: ['x'] });

  const g = task('grok', 'grok-4.7');
  const old = { ...inclusive, reasoning_output_tokens: 4, total_tokens: 194 };
  turn(g, old);
  turn(g, { ...inclusive, total_tokens: 110, grokPromptIncludesCache: true }, { costSource: 'reported' });
  const grok = check('grok', 220, .7);
  assert.equal(grok.costByType.inputTokens, 40);
  near(grok.totals.totalCostUsd, (30 * 2 + 70 * .5 + 10 * 6) / 1e6);
  near(grok.costByType.cacheReadCostUsd, 35 / 1e6);
  assert.equal(estimateAgentApiCost('grok', 'grok-4.7', inclusive), null);
  assert.equal(estimateAgentApiCost('grok', 'grok-4.7', { ...old, input_tokens: 300000, grokPromptIncludesCache: true }), null);

  near(estimateAgentApiCost('grok', 'grok-4.7', { ...old, input_tokens: 200000, grokPromptIncludesCache: true },
    now, true), ((200000 - 70) * 4 + 70 + 10 * 12) / 1e6);
  const { GrokAcpAdapter } = require('../../src/electron/libs/provider/grok-acp-adapter.ts');
  const { MimoAcpAdapter } = require('../../src/electron/libs/provider/mimo-acp-adapter.ts');
  process.env.MIMOCODE_DB = path.join(home, 'missing.db');
  for (const agent of [new GrokAcpAdapter(), new MimoAcpAdapter()]) {
    const nativeGrok = agent.provider === 'grok';
    const response = nativeGrok
      ? { _meta: { usage: { inputTokens: 100, outputTokens: 10, cachedReadTokens: 70,
        cacheCreationTokens: 10, reasoningTokens: 4, costUsdTicks: 5e9 } } }
      : { usage: { inputTokens: 20, outputTokens: 6, cachedReadTokens: 70, cachedWriteTokens: 10, thoughtTokens: 4 } };
    const session = { providerSessionId: 'mock', sessionCostUsd: 1, threadId: 'mock',
      rpc: { request: async () => {
        if (!nativeGrok) agent.handleSessionUpdate(session, { sessionUpdate: 'usage_update', cost: { currency: 'USD', amount: 1.5 } });
        return response;
      } } };
    agent.sessions.set('mock', session);
    agent.applyModel = agent.applyPermissionMode = async () => {};
    agent.currentModel = () => 'mock';
    agent.finalizeStreaming = agent.emitGrokTokenUsage = agent.settleOpenToolCalls = () => {};
    let result;
    agent.events.on('event', e => { if (e.message?.type === 'result') result = e.message; });
    await agent.sendTurn({ threadId: 'mock', prompt: 'test' });
    assert.equal(result.subtype, 'success');
    assert.equal(result.usage.total_tokens, 110);
    assert.equal(result.usage.output_tokens, 10);
    assert.equal(result.total_cost_usd, .5);
    if (nativeGrok) assert.equal(result.usage.grokPromptIncludesCache, true);
    else {
      session.rpc.request = async () => response;
      await agent.sendTurn({ threadId: 'mock', prompt: 'no cost update' });
      assert.equal(result.costSource, 'unavailable');
    }
  }

  // A native step price and ACP's cumulative USD describe the same spend.
  // Drive the actual adapter and read back its persisted results, including
  // a model that would otherwise silently get a generic API estimate.
  {
    process.env.MIMOCODE_DB = path.join(home, 'mimo.db');
    const db = new Database(process.env.MIMOCODE_DB);
    db.exec('CREATE TABLE message(session_id, time_created, data)');
    const insert = db.prepare('INSERT INTO message VALUES(?,?,?)');
    const agent = new MimoAcpAdapter();
    const model = 'custom/gpt-5.5', threadId = task('mimo', model);
    const session = { threadId, providerSessionId: 'native', sessionCostUsd: 1,
      modelValues: new Set([model]), modelValue: model, toolCalls: new Map(), rpc: {} };
    agent.sessions.set(threadId, session);
    agent.applyModel = agent.applyPermissionMode = async () => {};
    const results = [];
    agent.events.on('event', e => {
      if (e.message?.type === 'result') {
        results.push(e.message);
        store.addMessage(threadId, e.message);
      }
    });
    let clock = now - 60000;
    Date.now = () => clock;
    const run = async (native, snapshots, expected, fail = false) => {
      clock += 1000;
      const before = results.length;
      session.rpc.request = async () => {
        insert.run('native', clock, JSON.stringify({ role: 'assistant', cost: native, tokens: { input: 10, output: 1 } }));
        for (const amount of snapshots) {
          const cost = typeof amount === 'number' ? { currency: 'USD', amount } : amount;
          agent.handleNotification({ session }, 'session/update', { sessionId: 'native', update: { sessionUpdate: 'usage_update', cost } });
        }
        if (fail) throw new Error('interrupted');
        return { stopReason: 'end_turn' };
      };
      await agent.sendTurn({ threadId, prompt: 'test' });
      assert.equal(results.length, before + 1);
      const r = results.at(-1);
      assert.equal(r.subtype, fail ? 'error' : 'success');
      assert.equal(r.usage.total_tokens, 11);
      assert.equal(r.costSource, expected == null ? 'unavailable' : 'reported', 'turn ' + results.length);
      near(r.total_cost_usd, expected ?? 0);
    };
    try {
      await run(.5, [], .5);
      await run(undefined, [1.75], null); // Do not charge the previous .5 again.
      await run(undefined, [1.875, 2, 2], .25);
      await run(.125, [2.125], .125);
      await run(undefined, [2.375], .25);
      await run(undefined, [.25], null); // Reset, then a clean interval.
      await run(undefined, [.5], .25);
      await run(undefined, [.125, .625], null); // Reset hidden by later growth.
      await run(undefined, [.75, .75], .125);
      await run(.25, [], .25, true);
      await run(undefined, [1.25], null);
      await run(undefined, [1.375, { currency: 'CNY', amount: 33 }], null);
      await run(undefined, [1.5], null);
      await run(0, [1.5], 0);
      await run(undefined, [1.625], .125);
      await run(.25, [1.625, 1.625], .25); // Replayed opening balance.
      await run(undefined, [2], null);
      await run(.25, [2.125], .25); // The last step has no matching update.
      await run(undefined, [2.5], null);
      agent.handleNotification({ session }, 'session/update', {
        sessionId: 'other', update: { sessionUpdate: 'usage_update', cost: { currency: 'USD', amount: 40 } },
      });
      await run(undefined, [2.625, 2.625], .125);
      const report = check('mimo', 250 + 20 * 11, 140 / (220 + 20 * 10));
      const row = report.models.find(m => m.model === model);
      assert.equal(row.totalTokens, 20 * 11);
      near(row.totalCostUsd, 2.5);
      near(report.totals.totalCostUsd, row.totalCostUsd);
      assert.equal(report.costMode, 'partial');
      assert.equal(report.costCoverage.pricedTokens, 12 * 11);
      assert.equal(report.costCoverage.unpricedTokens, 250 + 8 * 11);
    } finally {
      Date.now = () => now;
      db.close();
    }
  }

  const qoder = task('qoder', 'Auto');
  for (const [days, sessionId, total] of [[10,'q',100],[2,'q',110],[1,'q',110],[0,'new',4]]) {
    turn(qoder, { ...empty, total_tokens: 99000 }, { createdAt: now - days * 86400000,
      qoderCredits: { sessionId, total, byModel: { Auto: total } } });
  }
  assert.equal(check('qoder', 0, 0, 7).billing.credits, 14);

  const dir = path.join(home, '.local/share/opencode');
  fs.mkdirSync(dir, { recursive: true });
  const oc = new Database(path.join(dir, 'opencode.db'));
  oc.exec('CREATE TABLE message(id,session_id,time_created,data); CREATE TABLE session_message(id,session_id,time_created,data,type)');
  const msg = { role: 'assistant', modelID: 'gpt-5.5', model: { id: 'gpt-5.5' },
    tokens: { input: 20, cache: { read: 70, write: 10 }, output: 10, reasoning: 4 } };
  const v1 = oc.prepare('INSERT INTO message VALUES(?,?,?,?)');
  const v2 = oc.prepare('INSERT INTO session_message VALUES(?,?,?,?,?)');
  for (const id of ['shared', 'v1']) v1.run(id, 'own', now, JSON.stringify({ ...msg, cost: 0 }));
  v1.run('separate','own',now,JSON.stringify({ ...msg, cost: 0, tokens: { ...msg.tokens, total: 114 } }));
  for (const id of ['shared', 'v2']) v2.run(id, 'own', now, JSON.stringify(msg), 'assistant');
  v2.run('unrelated', 'foreign', now, JSON.stringify(msg), 'assistant');
  v2.run('broken', 'own', now, '{','assistant');
  oc.close();
  store.updateOpencodeSessionId(task('opencode', 'unused'), 'own');
  const open = check('opencode', 114 * 3 + 110, .7);
  assert.equal(open.costByType.outputTokens, 52);
  near(open.totals.totalCostUsd, 2 * estimateAgentApiCost('opencode', 'gpt-5.5', { ...buckets, output_tokens: 14 }));

  // One mirrored step, one turn record, one old zero result. An unrelated
  // session, an ambiguous pair and a newer zero record must add nothing.
  const wire = (sid, times) => {
    const d = path.join(home, '.kimi-code/sessions/project', sid, 'agents/main');
    fs.mkdirSync(d, { recursive: true });
    const usage = { inputOther: 20, output: 10, inputCacheRead: 70, inputCacheCreation: 10 };
    const lines = [{ type: 'turn.prompt', time: now - 5000 }];
    lines.push(...times.flatMap((time, i) => [{ type: 'context.append_loop_event',
      event: { type: 'step.end', uuid: sid === 'session_ambiguous' ? 'duplicate' : 'step-' + i, usage }, time },
      { type: 'usage.record', usageScope: 'turn', time, model: 'kimi-code/kimi-for-coding', usage }]));
    fs.writeFileSync(path.join(d, 'wire.jsonl'), lines.map(x => JSON.stringify(x)).join('\n'));
  };
  for (const [sid, times] of [['session_one',[now-10]], ['session_ambiguous',[now,now+10]],
    ['session_modern',[now]], ['session_duplicate',[now]], ['session_missing',[]], ['session_other',[now]]]) {
    wire(sid, times);
    if (sid === 'session_other') continue;
    const id = task('kimi', 'kimi-code/k3');
    store.updateKimiSessionId(id, sid);
    store.addMessage(id, { type: 'user_prompt', prompt: 'test', createdAt: now - 5000 });
    turn(id, empty, sid === 'session_modern' ? { model: 'kimi-code/k3' } : {});
    if (sid === 'session_duplicate') turn(id, buckets, { createdAt: now + 1 });
  }
  wire('session_multi', [now - 3000, now - 10]);
  assert.equal(readKimiTurnRecords('session_multi')[0].usage.cache_read_input_tokens, 140);
  assert.deepEqual(readKimiTurnRecords('session_ambiguous'), []);
  assert.deepEqual(readKimiTurnRecords('../session_other'), []);
  const k = check('kimi', 220, .7);
  assert.equal(k.costCoverage.unpricedTokens, 110);
  assert.equal(k.models.find(x => x.model === 'kimi-code/kimi-for-coding').totalTokens, 110);
  const overview = buildUsageOverview([alias, grok, open, k].map((range, i) =>
    ({ provider: ['bubble', 'grok', 'opencode', 'kimi'][i], title: String(i), range, year: range })), 365);
  assert.equal(overview.report.costCoverage.unpricedTokens, 220);
  assert.equal(overview.totalTokens, 220 * 3 + 452);
  near(overview.report.totals.cacheHitRate, ledgerCacheHit(overview.report.models));

  const ds = task('deepseek', 'deepseek-v4-flash');
  const legacy = { input_tokens: 200, output_tokens: 40, cache_read_input_tokens: 10, reasoning_output_tokens: 2 };
  const oldTime = Date.parse('2026-08-14T12:00:00Z');
  turn(ds, legacy, { createdAt: oldTime });
  turn(ds, legacy, { createdAt: oldTime, usageAccounting: 'future' });
  turn(ds, legacy);
  turn(ds, { ...legacy, input_tokens: 201 }, { createdAt: oldTime });
  turn(ds, buckets, { usageAccounting: 'deepseek-step-last-wins-v1' });
  const deep = check('deepseek', 125 + 250 + 250 + 251 + 110, (5 + 10 + 10 + 10 + 70) / (105 + 210 + 210 + 211 + 100));
  near(deep.totals.totalCostUsd, store.getDeepseekSessionCost(ds).usd);
  for (const day of ['2026-09-25','2026-10-01','2026-10-07','2027-02-08','2027-09-15'])
    assert.equal(isDeepseekPeakPeriod(Date.parse(day + 'T02:00Z')), false);
  assert.equal(isDeepseekPeakPeriod(Date.parse('2026-10-08T02:00Z')), true);
  const price = time => estimateDeepseekUsageCost('deepseek-v4-flash',
    { inputTokens: 0, cacheWriteTokens: 1000000, outputTokens: 0 }, Date.parse(time));
  near(price('2026-09-10T03:59:59Z'), .44);
  near(price('2026-09-10T04:00:00Z'), .15);

  const oldEstimate = task('deepseek', 'deepseek-v4-flash');
  const estimate = { createdAt: Date.parse('2026-10-01T02:00Z'), costAccounting: 'deepseek-request-pricing-2026-09-10-v1',
    usageAccounting: 'deepseek-step-last-wins-v1', costEstimate: { usd: .3 }, total_cost_usd: .3 };
  turn(oldEstimate, { input_tokens: 1000000, output_tokens: 0 }, estimate);
  turn(oldEstimate, { input_tokens: 1000000, output_tokens: 0 }, { ...estimate, costSource: 'reported' });
  turn(oldEstimate, { input_tokens: 1000000, output_tokens: 0 }, { ...estimate, duration_ms: 86400000 });
  near(store.getDeepseekSessionCost(oldEstimate).usd, .15 + .3 + .3);

  const { PiSdkAdapter } = require('../../src/electron/libs/provider/pi-sdk-adapter.ts');
  const { BubbleSdkAdapter } = require('../../src/electron/libs/provider/bubble-sdk-adapter.ts');
  const { DeepseekSdkAdapter } = require('../../src/electron/libs/provider/deepseek-sdk-adapter.ts');
  const session = () => ({ threadId: 'test', usage: { ...empty }, session: {}, model: 'claude-sonnet-4-6',
    ingestedUsageKeys: new Set(), costDetails: emptyCostDetails() });
  const pi = new PiSdkAdapter(), ps = session();
  for (let i = 0; i < 2; i++) pi.ingestUsage(ps, { role: 'assistant', timestamp: 1, model: ps.model,
    usage: { input: 20, output: 10, cacheRead: 70, cacheWrite: 10, cacheWrite1h: 6 } });
  assert.equal(ps.usage.total_tokens, 110);
  assert.equal(ps.usage.cache_creation.ephemeral_1h_input_tokens, 6);
  const bs = session();
  new BubbleSdkAdapter().handleBubbleEvent(bs, { type: 'turn_end', usage: { promptTokens: 100,
    promptCacheHitTokens: 70, cacheCreationTokens: 10, completionTokens: 10 }, cost: { currency: 'USD', cost: 1, estimated: true } });
  assert.equal(bs.usage.total_tokens, 110);
  assert.equal(bs.costDetails.estimatedCount, 1);
  const adapter = new DeepseekSdkAdapter();
  const active = { model: 'deepseek-flash', turn: { usageByStep: new Map(),
    usage: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 } } };
  for (const count of [4, 10, 10]) adapter.setUsageSample(active, { turn: 1, step: 2 },
    { inputTokens: 20, outputTokens: 10, cacheReadTokens: 70, cacheWriteTokens: count, reasoningTokens: 4 });
  assert.equal(active.turn.usage.cacheWrite, 10);
  near(adapter.turnCost(active).usd, (30 * .15 + 70 * .003 + 10 * .6) / 1e6);

  // Unknown portions of old mixed turns cannot be derived from request counts.
  const mixed = emptyCostDetails();
  addAgentCost(mixed, 'bubble', 'unknown', inclusive, 1);
  addAgentCost(mixed, 'bubble', 'unknown', inclusive, undefined);
  turn(bubble, { input_tokens: 200, output_tokens: 20, cache_read_input_tokens: 140 }, { costDetails: mixed });
  assert.equal(store.getAgentUsageReport('bubble', 365).costCoverage.unpricedTokens, 220);
  delete mixed.unpricedTokens;
  turn(bubble, inclusive, { costDetails: mixed });
  assert.equal(store.getAgentUsageReport('bubble', 365).costCoverage.unknownTokens, 110);
}
test().then(() => console.log('provider usage: SQLite, SDK folds, pricing, coverage and overview passed'))
  .finally(() => {
    store.close();
    Module._load = load;
    Date.now = realNow;
    os.homedir = realHome;
    fs.rmSync(home, { recursive: true, force: true });
  });
