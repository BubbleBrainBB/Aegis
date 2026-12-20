#!/usr/bin/env node
// Runtime verification for the codex app-server P0 fixes (P0-1..P0-9, see
// codex-appserver-p0-fix-plan.md). Two layers:
//   L1 in-process — drive the compiled manager/adapter with captured outbound
//      JSON and injected notifications/responses (no process).
//   L2 fake binary — a real spawned fake app-server for the lifecycle races
//      (spawn barrier, initialize failure retry, crash mid-turn).
// Requires `npm run transpile:electron` to have produced dist-electron.

// Test-only timeout overrides — MUST be set before the module loads.
// Initialize must absorb a cold node boot of the fake binary (~1s on CI).
process.env.AEGIS_CODEX_INITIALIZE_TIMEOUT_MS = '3000';
process.env.AEGIS_CODEX_REQUEST_TIMEOUT_MS = '2000';
// Longer than the request limit, so a slow thread/start can be told apart.
process.env.AEGIS_CODEX_THREAD_START_TIMEOUT_MS = '4500';
process.env.AEGIS_CODEX_TURN_TIMEOUT_MS = '4000';
process.env.AEGIS_CODEX_STOP_CONFIRM_TIMEOUT_MS = '250';
process.env.AEGIS_CODEX_PROCESS_STOP_TIMEOUT_MS = '150';
process.env.AEGIS_CODEX_CONFIG_READ_TIMEOUT_MS = '100';

import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  readFileSync,
  realpathSync,
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  writeFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// The manager now reads Aegis' private MCP catalog while constructing the
// child argv. Keep that catalog inside this test's temporary boundary.
const codexMcpTestRoot = mkdtempSync(join(tmpdir(), 'codex-app-server-mcp-'));
process.env.AEGIS_CODEX_MCP_CONFIG_PATH = join(codexMcpTestRoot, 'config.toml');
process.on('exit', () => rmSync(codexMcpTestRoot, { recursive: true, force: true }));

const require = createRequire(import.meta.url);
const {
  CodexAppServerManager,
  CodexRpcError,
  CodexRpcTransportError,
  CodexThreadBindingError,
  resolveFastTier,
} = require('../dist-electron/electron/libs/provider/codex-app-server-manager.js');
const { CodexAdapter } = require('../dist-electron/electron/libs/provider/codex-adapter.js');
const {
  setWorkflowSessionPolicy,
  clearWorkflowSessionPolicy,
} = require('../dist-electron/electron/libs/workflow/session-hooks.js');
const sessionHttp = require('../dist-electron/electron/libs/session-http-server.js');
const grantsMod = require('../dist-electron/electron/libs/codex-computer-use-grants.js');
const elicitationMod = require('../dist-electron/electron/libs/codex-computer-use-elicitation.js');
const { computerUseGrants } = grantsMod.default ?? grantsMod;
const leaseMod = require('../dist-electron/electron/libs/codex-computer-use.js');
const { computerUseLease, codexApprovalsReviewer, computerUseReadsAskAegis, CODEX_COMPUTER_USE_PROCESS_MESSAGE } = leaseMod.default ?? leaseMod;
const { wrappedComputerUseElicitationFixture, codexToolApprovalElicitationFixture } = elicitationMod.default ?? elicitationMod;

const __dirname = dirname(fileURLToPath(import.meta.url));
const FAKE_BIN = join(__dirname, 'fake-codex-app-server.mjs');
chmodSync(FAKE_BIN, 0o755);

const { EventEmitter } = require('node:events');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let passed = 0;
function ok(label) {
  passed += 1;
  console.log(`  ✓ ${label}`);
}

/**
 * In-process manager: initialized, generation=1, fake child stub, outbound
 * captured, per-method auto-responders.
 */
function createCapturingManager() {
  const manager = new CodexAppServerManager('/nonexistent-codex-binary', '9.9.9-test');
  manager.initialized = true;
  manager.generation = 1;
  manager.child = { stdin: { writable: true, write() {} }, kill() {} };
  const outbound = [];
  const responders = new Map();
  // thread/start reads config first (developerInstructions); answer by default.
  responders.set('config/read', () => ({ result: { config: {} } }));
  responders.set('mcpServerStatus/list', () => ({ result: { data: [] } }));
  manager.writeMessage = (message) => {
    outbound.push(message);
    if (message && message.id !== undefined && message.method) {
      const responder = responders.get(message.method);
      if (responder) {
        const reply = responder(message);
        if (reply !== undefined) {
          setImmediate(() =>
            manager.handleStdoutLine(JSON.stringify({ jsonrpc: '2.0', id: message.id, ...reply }))
          );
        }
      }
    }
  };
  const notify = (method, params) =>
    manager.handleStdoutLine(JSON.stringify({ jsonrpc: '2.0', method, params }));
  const serverRequest = (id, method, params) =>
    manager.handleStdoutLine(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
  const collect = (event) => {
    const seen = [];
    manager.on(event, (payload) => seen.push(payload));
    return seen;
  };
  return { manager, outbound, responders, notify, serverRequest, collect };
}

function seedSession(manager, threadId, providerThreadId, extra = {}) {
  manager.sessions.set(threadId, {
    threadId,
    providerThreadId,
    generation: manager.generation,
    cwd: '/tmp/proj',
    status: 'ready',
    model: 'fake-model',
    ...extra,
  });
}

/** Adapter wired to a capturing per-thread manager. */
function createCapturingAdapter({ attachThread = true } = {}) {
  const manager = new CodexAppServerManager('/nonexistent-codex-binary', '9.9.9-test');
  const adapter = new CodexAdapter('/nonexistent-codex-binary', {
    managerFactory: () => manager,
  });
  manager.initialized = true;
  manager.generation = 1;
  manager.child = { stdin: { writable: true, write() {} }, kill() {} };
  if (attachThread) {
    adapter.runtimeManagers.set('t1', manager);
    adapter.setupEventForwarding(manager, 't1');
  }
  const outbound = [];
  const responders = new Map();
  // thread/start reads config first (developerInstructions); answer by default.
  responders.set('config/read', () => ({ result: { config: {} } }));
  responders.set('mcpServerStatus/list', () => ({ result: { data: [] } }));
  manager.writeMessage = (message) => {
    outbound.push(message);
    if (message && message.id !== undefined && message.method) {
      const responder = responders.get(message.method);
      if (responder) {
        const reply = responder(message);
        if (reply !== undefined) {
          setImmediate(() =>
            manager.handleStdoutLine(JSON.stringify({ jsonrpc: '2.0', id: message.id, ...reply }))
          );
        }
      }
    }
  };
  const events = [];
  adapter.events.on('event', (event) => events.push(event));
  const notify = (method, params) =>
    manager.handleStdoutLine(JSON.stringify({ jsonrpc: '2.0', method, params }));
  return { adapter, manager, outbound, responders, events, notify };
}

const results = (events) => events.filter((e) => e.type === 'message' && e.message.type === 'result');
const errorEvents = (events) => events.filter((e) => e.type === 'error');
const noticeTexts = (events) =>
  events
    .filter((e) => e.type === 'message' && e.message.type === 'assistant')
    .map((e) => e.message.message?.content?.[0]?.text || '');

// ── P0-1: turn terminal dispatch ──────────────────────────────────────────
async function testTurnTerminals() {
  console.log('P0-1 turn terminals');

  // failed + trailing thread/status/changed(ready) → one error result, no success
  {
    const { adapter, manager, events, notify } = createCapturingAdapter();
    manager.sessions.set('t1', { threadId: 't1', providerThreadId: 'p1', generation: 1, cwd: '/tmp', status: 'running', activeTurnId: 'turn-1' });
    adapter.sessions.set('t1', { threadId: 't1', providerThreadId: 'p1', generation: 1, status: 'running' });
    notify('turn/completed', { threadId: 'p1', turn: { id: 'turn-1', status: 'failed', error: { message: 'boom', codexErrorInfo: null, additionalDetails: null } } });
    notify('thread/status/changed', { threadId: 'p1', status: { type: 'idle' } });
    await sleep(10);
    const rs = results(events);
    assert.equal(rs.length, 1, `expected exactly one result, got ${rs.length}`);
    assert.equal(rs[0].message.subtype, 'error');
    const errs = errorEvents(events);
    assert.equal(errs.length, 1);
    assert.match(errs[0].error.message, /boom/);
    const errIndex = events.indexOf(errs[0]);
    const resultIndex = events.indexOf(rs[0]);
    assert.ok(errIndex < resultIndex, 'error event must precede the error result');
    ok('failed turn → single error result (status/changed emits nothing)');
  }

  // interrupted → success result, no error status
  {
    const { adapter, manager, events, notify } = createCapturingAdapter();
    manager.sessions.set('t1', { threadId: 't1', providerThreadId: 'p1', generation: 1, cwd: '/tmp', status: 'running', activeTurnId: 'turn-1' });
    adapter.sessions.set('t1', { threadId: 't1', providerThreadId: 'p1', generation: 1, status: 'running' });
    notify('turn/completed', { threadId: 'p1', turn: { id: 'turn-1', status: 'interrupted', error: null } });
    await sleep(10);
    const rs = results(events);
    assert.equal(rs.length, 1);
    assert.equal(rs[0].message.subtype, 'success');
    assert.equal(errorEvents(events).length, 0);
    ok('interrupted turn → success result, no error');
  }

  // willRetry=true → notice, session stays running, no error
  {
    const { adapter, manager, events, notify } = createCapturingAdapter();
    manager.sessions.set('t1', { threadId: 't1', providerThreadId: 'p1', generation: 1, cwd: '/tmp', status: 'running', activeTurnId: 'turn-1' });
    adapter.sessions.set('t1', { threadId: 't1', providerThreadId: 'p1', generation: 1, status: 'running' });
    notify('error', { threadId: 'p1', turnId: 'turn-1', error: { message: 'transient blip' }, willRetry: true });
    await sleep(10);
    assert.equal(errorEvents(events).length, 0, 'willRetry must not surface an error');
    assert.equal(manager.sessions.get('t1').status, 'running', 'manager session must stay running');
    assert.ok(noticeTexts(events).some((t) => t.includes('retrying after a transient error')));
    ok('willRetry=true → retry notice, session stays running');
  }

  // willRetry=false then turn/completed(failed) same turn → single error event
  {
    const { adapter, manager, events, notify } = createCapturingAdapter();
    manager.sessions.set('t1', { threadId: 't1', providerThreadId: 'p1', generation: 1, cwd: '/tmp', status: 'running', activeTurnId: 'turn-1' });
    adapter.sessions.set('t1', { threadId: 't1', providerThreadId: 'p1', generation: 1, status: 'running' });
    notify('error', { threadId: 'p1', turnId: 'turn-1', error: { message: 'hard fail' }, willRetry: false });
    notify('turn/completed', { threadId: 'p1', turn: { id: 'turn-1', status: 'failed', error: { message: 'hard fail' } } });
    await sleep(10);
    assert.equal(errorEvents(events).length, 1, 'same-turn failure must be reported once');
    const rs = results(events);
    assert.equal(rs.length, 1);
    assert.equal(rs[0].message.subtype, 'error');
    ok('error(willRetry=false) + failed terminal → deduped error');
  }
}

// ── P0-2: auto permission mode ────────────────────────────────────────────
async function testAutoPermissionMode() {
  console.log('P0-2 auto permission mode');
  const { manager, outbound, responders } = createCapturingManager();
  seedSession(manager, 't1', 'p1', { codexPermissionMode: 'auto' });
  responders.set('turn/start', () => ({ result: { turn: { id: 'turn-1' } } }));
  responders.set('model/list', () => ({ result: { items: [], nextCursor: null } }));
  await manager.sendTurn('t1', 'hello', undefined, undefined, undefined, { codexPermissionMode: 'auto' });
  const turnStart = outbound.find((m) => m.method === 'turn/start');
  assert.ok(turnStart, 'turn/start must be sent');
  assert.equal(turnStart.params.approvalsReviewer, 'auto_review');
  assert.equal(turnStart.params.approvalPolicy, 'on-request');
  assert.ok(!('permissionMode' in turnStart.params), 'permissionMode is not a protocol field');
  ok('auto mode → approvalsReviewer auto_review, no permissionMode');

  // Regression pin: default/fullAccess/plan permission fields unchanged
  const cases = [
    ['defaultPermissions', 'execute', { approvalPolicy: 'on-request', approvalsReviewer: 'user' }],
    ['fullAccess', 'execute', { approvalPolicy: 'never', approvalsReviewer: 'user' }],
    ['defaultPermissions', 'plan', { approvalPolicy: 'on-request', approvalsReviewer: 'user' }],
  ];
  for (const [mode, exec, expected] of cases) {
    const params = manager.buildTurnPermissionOptions('/tmp/proj', mode, exec);
    assert.equal(params.approvalPolicy, expected.approvalPolicy, `${mode}/${exec} approvalPolicy`);
    assert.equal(params.approvalsReviewer, expected.approvalsReviewer, `${mode}/${exec} reviewer`);
    assert.ok(!('permissionMode' in params));
  }
  ok('default/fullAccess/plan permission fields pinned');

  // Source-level pin: the ipc normalizer preserves 'auto' (ipc-handlers
  // imports electron, so it can only be asserted at source level here).
  const ipcSource = readFileSync(join(__dirname, '../src/electron/ipc-handlers.ts'), 'utf8');
  assert.match(
    ipcSource,
    /value === 'auto' \|\| value === 'autoReview'\) return 'auto'/,
    'ipc normalizeCodexPermissionMode must preserve auto'
  );
  ok("ipc normalizer preserves 'auto' (source pin)");
}

// ── P0-3: serviceTier / fast mode ─────────────────────────────────────────
async function testServiceTier() {
  console.log('P0-3 serviceTier');
  const { manager, outbound, responders, collect } = createCapturingManager();
  const unavailable = collect('fast_mode_unavailable');
  seedSession(manager, 't1', 'p1');
  manager.modelCatalog = {
    generation: 1,
    models: [
      {
        id: 'fake-model', model: 'fake-model', displayName: 'Fake', hidden: false,
        serviceTiers: [
          { id: 'standard', name: 'Standard', description: '' },
          { id: 'priority', name: 'Priority', description: '' },
        ],
        defaultServiceTier: 'standard',
        supportedReasoningEfforts: [], defaultReasoningEffort: null,
      },
      {
        id: 'flat-model', model: 'flat-model', displayName: 'Flat', hidden: false,
        serviceTiers: [{ id: 'standard', name: 'Standard', description: '' }],
        defaultServiceTier: 'standard',
        supportedReasoningEfforts: [], defaultReasoningEffort: null,
      },
    ],
  };
  responders.set('turn/start', () => ({ result: { turn: { id: `turn-${outbound.length}` } } }));

  // on → tier id
  await manager.sendTurn('t1', 'x', undefined, undefined, undefined, { codexFastMode: true });
  // off → explicit null (sticky clear)
  manager.sessions.get('t1').status = 'ready';
  manager.sessions.get('t1').activeTurnId = undefined;
  await manager.sendTurn('t1', 'x', undefined, undefined, undefined, { codexFastMode: false });
  // on again
  manager.sessions.get('t1').status = 'ready';
  manager.sessions.get('t1').activeTurnId = undefined;
  await manager.sendTurn('t1', 'x', undefined, undefined, undefined, { codexFastMode: true });

  const turnStarts = outbound.filter((m) => m.method === 'turn/start');
  assert.equal(turnStarts.length, 3);
  assert.equal(turnStarts[0].params.serviceTier, 'priority');
  assert.strictEqual(turnStarts[1].params.serviceTier, null, 'fast off must send explicit null');
  assert.equal(turnStarts[2].params.serviceTier, 'priority');
  assert.ok(turnStarts.every((m) => typeof m.params.cwd === 'string' && m.params.cwd));
  ok('fast on/off/on → tier / explicit null / tier (+ sticky cwd)');

  // no resolvable tier → no field + one-shot notice
  const flat = manager.sessions.get('t1');
  flat.status = 'ready';
  flat.activeTurnId = undefined;
  flat.model = 'flat-model';
  await manager.sendTurn('t1', 'x', undefined, undefined, undefined, { codexFastMode: true, model: 'flat-model' });
  flat.status = 'ready';
  flat.activeTurnId = undefined;
  await manager.sendTurn('t1', 'x', undefined, undefined, undefined, { codexFastMode: true, model: 'flat-model' });
  const flatTurns = outbound.filter((m) => m.method === 'turn/start').slice(3);
  assert.equal(flatTurns.length, 2);
  assert.ok(!('serviceTier' in flatTurns[0].params), 'unresolvable tier must omit the field');
  assert.equal(unavailable.length, 1, 'fast-unavailable notice must fire once per session+model');
  ok('no non-default tier → field omitted + single notice');

  seedSession(manager, 'sol', 'p-sol', { model: 'gpt-5.6-sol' });
  manager.modelCatalog = {
    generation: 1,
    models: [
      ...manager.modelCatalog.models,
      {
        id: 'gpt-5.6-sol', model: 'gpt-5.6-sol', displayName: 'GPT-5.6-Sol', hidden: false,
        serviceTiers: [{ id: 'priority', name: 'Fast', description: '1.5x speed, increased usage' }],
        defaultServiceTier: 'priority',
        supportedReasoningEfforts: [], defaultReasoningEffort: null,
      },
    ],
  };
  await manager.sendTurn('sol', 'x', undefined, undefined, undefined, {
    model: 'gpt-5.6-sol',
    codexFastMode: true,
  });
  const solTurn = outbound.filter((m) => m.method === 'turn/start').at(-1);
  assert.equal(solTurn.params.serviceTier, 'priority', 'sol Fast toggle must send priority even when it is the default tier');
  ok('gpt-5.6-sol Fast → serviceTier priority');

  // resolveFastTier unit: unlabeled default-only stays null; labeled Fast/priority maps even when default
  assert.equal(resolveFastTier({ serviceTiers: [{ id: 'a', name: 'A', description: '' }], defaultServiceTier: 'a' }), null);
  assert.equal(
    resolveFastTier({ serviceTiers: [{ id: 'priority', name: 'Fast', description: '' }], defaultServiceTier: 'priority' })?.id,
    'priority'
  );
  assert.equal(
    resolveFastTier({ serviceTiers: [{ id: 'a', name: 'A', description: '' }, { id: 'b', name: 'B', description: '' }], defaultServiceTier: 'a' })?.id,
    'b'
  );
  assert.equal(
    resolveFastTier({
      serviceTiers: [
        { id: 'a', name: 'A', description: '' },
        { id: 'b', name: 'B', description: '' },
        { id: 'c', name: 'C', description: '' },
      ],
      defaultServiceTier: 'a',
    }),
    null
  );
  ok('resolveFastTier unlabeled/named-fast/unique-non-default/ambiguous');

  // thread/start never carries serviceTier
  const { manager: m2, outbound: out2, responders: r2 } = createCapturingManager();
  r2.set('thread/start', () => ({ result: { thread: { id: 'p-new', model: 'fake-model' }, cwd: '/tmp/proj' } }));
  await m2.createSession('t2', '/tmp/proj', undefined, { codexFastMode: true });
  const threadStart = out2.find((m) => m.method === 'thread/start');
  assert.ok(threadStart);
  assert.ok(!('serviceTier' in threadStart.params), 'thread/start must not carry serviceTier');
  ok('thread/start never carries serviceTier');

  // A task-naming one-shot: an ephemeral, read-only thread Codex never writes to disk.
  const { manager: m3, outbound: out3, responders: r3 } = createCapturingManager();
  r3.set('thread/start', () => ({ result: { thread: { id: 'p-title', model: 'fake-model' }, cwd: '/tmp/proj' } }));
  await m3.createSession('title-1', '/tmp/proj', undefined, { ephemeral: true, codexPermissionMode: 'fullAccess' });
  const titleStart = out3.find((m) => m.method === 'thread/start');
  assert.equal(titleStart.params.ephemeral, true);
  assert.equal(titleStart.params.sandbox, 'read-only', 'it never gets the task\'s full access');
  assert.equal('developerInstructions' in titleStart.params, false);
  assert.equal('ephemeral' in threadStart.params, false, 'a task\'s own thread is saved as before');
  ok('ephemeral one-shot thread: not persisted, read-only');

  const adapterSource = readFileSync(join(__dirname, '../src/electron/libs/provider/codex-adapter.ts'), 'utf8');
  assert.equal(
    adapterSource.includes('Fast mode is not available for model'),
    false,
    'Fast unavailability must not be injected as assistant chat text'
  );
  ok('adapter does not surface Fast unavailability in the transcript');

  // v2 model/list wire shape: `data` array + `reasoningEffort` option entries
  const { manager: m4, outbound: out4, responders: r4, collect: collect4 } = createCapturingManager();
  const catalogUpdates = collect4('model_catalog_updated');
  seedSession(m4, 't4', 'p4', { model: 'gpt-6.2-astra' });
  r4.set('model/list', () => ({
    result: {
      data: [
        {
          id: 'gpt-6.2-sol',
          model: 'gpt-6.2-sol',
          displayName: 'GPT-6.2-Sol',
          hidden: false,
          isDefault: true,
          defaultServiceTier: null,
          serviceTiers: [{ id: 'priority', name: 'Fast', description: '2x speed, increased usage' }],
          defaultReasoningEffort: 'high',
          supportedReasoningEfforts: [
            { reasoningEffort: 'low', description: 'Low' },
            { reasoningEffort: 'high', description: 'High' },
          ],
        },
        {
          id: 'gpt-6.2-astra',
          model: 'gpt-6.2-astra',
          displayName: 'GPT-6.2-Astra',
          hidden: false,
          isDefault: false,
          defaultServiceTier: null,
          serviceTiers: [{ id: 'priority', name: 'Fast', description: '2x speed, increased usage' }],
          defaultReasoningEffort: 'high',
          supportedReasoningEfforts: [
            { reasoningEffort: 'high', description: 'High' },
            { reasoningEffort: 'xhigh', description: 'Extra High' },
          ],
        },
      ],
      nextCursor: null,
    },
  }));
  r4.set('turn/start', () => ({ result: { turn: { id: 'turn-v2' } } }));
  await m4.sendTurn('t4', 'hello', undefined, undefined, undefined, {
    model: 'gpt-6.2-astra',
    codexFastMode: true,
  });
  assert.equal(catalogUpdates.length, 1, 'model/list emits model_catalog_updated');
  assert.equal(catalogUpdates[0].models.length, 2, 'model/list parses v2 data array');
  assert.deepEqual(
    catalogUpdates[0].models[1].supportedReasoningEfforts,
    ['high', 'xhigh'],
    'model/list parses reasoningEffort field from ReasoningEffortOption'
  );
  const v2Turn = out4.find((m) => m.method === 'turn/start');
  assert.equal(v2Turn.params.serviceTier, 'priority', 'v2 model/list data resolves priority tier');
  ok('v2 model/list data + reasoningEffort → catalog + serviceTier priority');
}

// ── P0-4: MCP status parse + routing ──────────────────────────────────────
async function testMcpStatus() {
  console.log('P0-4 MCP status');
  const { manager, notify, collect } = createCapturingManager();
  seedSession(manager, 't1', 'p1');
  seedSession(manager, 't2', 'p2');
  const updates = collect('mcp_status_updated');

  // flat object, matching thread → routed to that session only
  notify('mcpServer/startupStatus/updated', { threadId: 'p1', name: 'github', status: 'ready', error: null, failureReason: null });
  // flat object, unknown thread → dropped
  notify('mcpServer/startupStatus/updated', { threadId: 'p-unknown', name: 'gone', status: 'ready', error: null, failureReason: null });
  // flat object, null thread → broadcast
  notify('mcpServer/startupStatus/updated', { threadId: null, name: 'global', status: 'failed', error: 'auth', failureReason: 'reauthenticationRequired' });
  // legacy array shape still parses
  notify('mcpServer/startupStatus/updated', { threadId: 'p1', servers: [{ name: 'legacy', status: 'connected' }] });

  assert.equal(updates.length, 3, 'unknown-thread update must be dropped');
  assert.equal(updates[0].threadId, 't1');
  assert.equal(updates[0].servers[0].name, 'github');
  assert.equal(updates[0].servers[0].status, 'connected');
  assert.equal(updates[1].threadId, null, 'null threadId → broadcast marker');
  assert.equal(updates[1].servers[0].failureReason, 'reauthenticationRequired');
  assert.equal(updates[1].servers[0].status, 'failed');
  assert.equal(updates[2].servers[0].name, 'legacy');
  ok('flat parse, exact routing, drop, broadcast, failureReason, legacy fallback');
}

// ── P0-5: resume ──────────────────────────────────────────────────────────
async function testResume() {
  console.log('P0-5 resume');

  // resume params carry cwd + permission fields; effective cwd read back
  {
    const { manager, outbound, responders } = createCapturingManager();
    responders.set('thread/resume', () => ({
      result: { thread: { id: 'p-resumed', model: 'fake-model' }, cwd: '/tmp/effective' },
    }));
    const created = await manager.createSession('t1', '/tmp/requested', 'p-resumed', {
      codexPermissionMode: 'auto',
    });
    const resume = outbound.find((m) => m.method === 'thread/resume');
    assert.ok(resume);
    assert.equal(resume.params.cwd, '/tmp/requested');
    assert.equal(resume.params.approvalsReviewer, 'auto_review');
    assert.strictEqual(resume.params.serviceTier, null, 'fast-off resume sends explicit null');
    assert.equal(created.resumeFallback, undefined);
    assert.equal(manager.sessions.get('t1').cwd, '/tmp/effective', 'server effective cwd wins');
    ok('resume params + effective-cwd readback');
  }

  // An explicitly missing rollout is the only automatic reset. Aegis used
  // to emit an assistant note here, which vanished into Show activity.
  for (const message of ['thread not found', 'no rollout found for thread id p-dead']) {
    const { adapter, responders, events } = createCapturingAdapter({ attachThread: false });
    responders.set('thread/resume', () => ({ error: { code: -32600, message } }));
    responders.set('thread/start', () => ({
      result: { thread: { id: 'p-fresh', model: 'fake-model' }, cwd: '/tmp/proj' },
    }));
    responders.set('thread/goal/get', () => ({ result: { goal: null } }));
    const session = await adapter.startSession({
      provider: 'codex', threadId: 't1', cwd: '/tmp/proj', prompt: '', resumeSessionId: 'p-dead',
    });
    assert.equal(session.providerSessionId, 'p-fresh');
    const notices = events.filter(e => e.type === 'message').map(e => e.message);
    assert.equal(notices.length, 1);
    assert.equal(notices[0].type, 'system');
    assert.equal(notices[0].subtype, 'codex_thread_reset');
    assert.equal(notices[0].reason, 'thread/resume: ' + message);
    await adapter.stopAll();
    ok('missing rollout → fresh thread + standalone context warning');
  }

  const busy = { error: { code: -32600, message: 'thread p1 already has an active writer' } };
  const resume = { provider: 'codex', threadId: 't1', cwd: '/tmp/proj', prompt: 'follow-up', resumeSessionId: 'p1' };
  {
    const { adapter, outbound, responders, events } = createCapturingAdapter({ attachThread: false });
    let attempts = 0;
    responders.set('thread/resume', () => ++attempts <= 2 ? busy : { result: { thread: { id: 'p1' } } });
    responders.set('thread/goal/get', () => ({ result: { goal: null } }));
    responders.set('turn/start', () => ({ result: { turn: { id: 'next' } } }));
    const session = await adapter.startSession({ ...resume, model: 'fake-model', codexReasoningEffort: 'persistent' });
    assert.equal(session.providerSessionId, 'p1');
    const requests = outbound.filter(m => m.method === 'thread/resume');
    assert.equal(requests.length, 3);
    assert.ok(requests.every(m => m.params.threadId === 'p1'));
    assert.deepEqual(requests[0].params, requests[2].params);
    assert.equal(outbound.some(m => m.method === 'thread/start'), false);
    const turns = outbound.filter(m => m.method === 'turn/start');
    assert.equal(turns.length, 1);
    assert.equal(turns[0].params.effort, 'persistent');
    assert.equal(turns[0].params.input[0].text, resume.prompt);
    assert.deepEqual(events.filter(e => e.type === 'system_init').map(e => e.sessionId), ['p1']);
    assert.equal(events.some(e => e.message?.subtype === 'codex_thread_reset'), false);
    await adapter.stopAll();
    ok('temporary writer conflict → same cursor, one turn, no false warning');
  }

  {
    const { adapter, outbound, responders, events } = createCapturingAdapter({ attachThread: false });
    responders.set('thread/resume', () => busy);
    await assert.rejects(adapter.startSession(resume), /still using this thread.*resend/i);
    const attempts = outbound.filter(m => m.method === 'thread/resume').length;
    assert.ok(attempts > 1 && attempts <= 6);
    assert.ok(!outbound.some(m => m.method === 'thread/start' || m.method === 'turn/start'));
    assert.ok(!events.some(e => e.type === 'system_init'), 'must not overwrite the saved cursor');
    assert.equal(adapter.providerThreadClaims.size, 0);
    assert.equal(adapter.getRuntimeCount(), 0);
    await adapter.stopAll();
    ok('persistent writer conflict → bounded error, no new thread or prompt dispatch');
  }

  for (const replies of [
    [busy, { error: { code: -32600, message: 'no rollout found for thread id p1' } }],
    [{ error: { code: -32600, message: 'database is locked' } }],
    [{ error: { code: -32600, message: 'unauthorized' } }],
    [{ result: { thread: { id: 'some-other-thread' } } }],
  ]) {
    const { manager, outbound, responders } = createCapturingManager();
    responders.set('thread/resume', () => replies.shift());
    await assert.rejects(manager.createSession('t1', '/tmp/proj', 'p1'), /thread\/resume|different thread/);
    assert.ok(!manager.sessions.has('t1'));
    assert.ok(!outbound.some(m => m.method === 'thread/start'));
  }
  ok('ambiguous resume errors, changed cursor or missing after contention cannot reset history');

  {
    const { manager, outbound, responders } = createCapturingManager();
    const controller = new AbortController();
    responders.set('thread/resume', () => busy);
    const handleResponse = manager.handleResponse.bind(manager);
    manager.handleResponse = response => {
      handleResponse(response);
      // Run after the rejection handler entered its backoff.
      setImmediate(() => controller.abort());
    };
    await assert.rejects(
      manager.createSession('t1', '/tmp/proj', 'p1', {}, controller.signal),
      error => error instanceof CodexRpcTransportError && error.reason === 'stopped'
    );
    assert.deepEqual(outbound.map(m => m.method), ['thread/resume']);
    ok('stop during writer backoff cancels the retry');
  }

  for (const mode of ['stop', 'dispose']) {
    const old = createCapturingManager();
    const child = liveChild();
    old.manager.child = child;
    old.responders.set('thread/start', () => ({ result: { thread: { id: 'p1' } } }));
    const next = createCapturingManager();
    next.responders.set('thread/resume', () => ({ result: { thread: { id: 'p1' } } }));
    next.responders.set('thread/goal/get', () => ({ result: { goal: null } }));
    const peer = createCapturingManager();
    peer.responders.set('thread/start', () => ({ result: { thread: { id: 'peer' } } }));
    let owners = 0;
    const adapter = new CodexAdapter(undefined, {
      managerFactory: id => id === 'peer' ? peer.manager : (++owners === 1 ? old.manager : next.manager),
    });
    await adapter.startSession({ ...resume, prompt: '', resumeSessionId: undefined });
    if (mode === 'stop') await adapter.stopSession('t1');
    else assert.equal(adapter.disposeSession('t1'), true);
    let replacement = adapter.startSession({ ...resume, prompt: '' });
    await adapter.startSession({ ...resume, threadId: 'peer', prompt: '', resumeSessionId: undefined });
    assert.equal(owners, 1, 'new app-server must wait even after the old one detached');
    assert.deepEqual(next.outbound, []);
    if (mode === 'stop') {
      // Cancelling the wait must neither block Stop on the old child nor
      // allow the next attempt to bypass that child's exit.
      const cancelled = assert.rejects(replacement, error =>
        error instanceof CodexRpcTransportError && error.reason === 'stopped'
      );
      await Promise.all([adapter.stopSession('t1'), cancelled]);
      assert.equal(adapter.providerThreadClaims.size, 0);
      assert.equal(adapter.retiringByThread.size, 1);
      replacement = adapter.startSession({ ...resume, prompt: '' });
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(owners, 1);
      assert.deepEqual(next.outbound, []);
    }
    child.exit();
    assert.equal((await replacement).providerSessionId, 'p1');
    assert.equal(owners, 2);
    assert.equal(adapter.retiringByThread.size, 0);
    await adapter.stopAll();
    ok(mode + ' waits for the old writer to exit without holding up a different thread');
  }

  // double binding → typed error, no silent fallback
  {
    const { manager } = createCapturingManager();
    seedSession(manager, 'existing', 'p-shared');
    await assert.rejects(
      () => manager.createSession('other', '/tmp/proj', 'p-shared'),
      (error) => error instanceof CodexThreadBindingError
    );
    ok('double binding rejected with typed error');
  }

  // thread/load is gone from the codebase
  const managerSource = readFileSync(
    join(__dirname, '../src/electron/libs/provider/codex-app-server-manager.ts'),
    'utf8'
  );
  assert.ok(!managerSource.includes("'thread/load'"), 'thread/load must not be called (not in 0.144.x)');
  ok('no thread/load calls (source pin)');
}

// Native phase is available before the first final-answer delta and survives completion.
{
  const { adapter, manager, events, notify } = createCapturingAdapter();
  seedSession(manager, 't1', 'p1', { status: 'running' });
  for (const phase of ['commentary', 'final_answer']) {
    const item = { type: 'agentMessage', id: phase, phase, text: '' };
    notify('item/started', { threadId: 'p1', item });
    notify('item/agentMessage/delta', { threadId: 'p1', itemId: phase, delta: phase });
    adapter.flushStreamingTextDelta('t1');
    const delta = events.filter(event => event.type === 'message' && event.message.type === 'assistant').at(-1).message;
    assert.equal(delta.phase, phase);
    assert.equal(delta.streaming, true);
    notify('item/completed', { threadId: 'p1', item: { ...item, text: phase } });
    const complete = events.filter(event => event.type === 'message' && event.message.type === 'assistant').at(-1).message;
    assert.equal(complete.phase, phase);
    assert.equal(complete.streaming, false);
    assert.equal(complete.uuid, delta.uuid);
  }
  notify('item/completed', { threadId: 'p1', item: { type: 'agentMessage', id: 'final_answer', phase: 'final_answer', text: 'final_answer' } });
  assert.equal(events.filter(event => event.type === 'message' && event.message.type === 'assistant').length, 4,
    'replayed completion must not duplicate the assistant message');
  notify('item/started', { threadId: 'p1', item: { type: 'agentMessage', id: 'legacy' } });
  notify('item/agentMessage/delta', { threadId: 'p1', itemId: 'legacy', delta: 'No phase' });
  adapter.flushStreamingTextDelta('t1');
  assert.equal(events.at(-1).message.phase, undefined, 'missing phase is not inherited from the last message');
  adapter.clearStreamingState('t1');
  ok('agent message phase → streamed and completed assistant messages without duplicate completion');
}

// ── P0-6: two-phase stop ──────────────────────────────────────────────────
async function testTwoPhaseStop() {
  console.log('P0-6 two-phase stop');

  // confirmed stop: interrupt → terminal → stop_settled(confirmed) + deferred deletion
  {
    const { manager, outbound, responders, notify, collect } = createCapturingManager();
    const settled = collect('stop_settled');
    seedSession(manager, 't1', 'p1', { status: 'running', activeTurnId: 'turn-1' });
    responders.set('turn/interrupt', () => ({ result: {} }));
    await manager.stopSession('t1');
    const interrupt = outbound.find((m) => m.method === 'turn/interrupt');
    assert.ok(interrupt);
    assert.equal(interrupt.params.turnId, 'turn-1');
    assert.equal(manager.sessions.get('t1').status, 'interrupting');
    assert.equal(settled.length, 0, 'must not settle before the terminal');
    notify('turn/completed', { threadId: 'p1', turn: { id: 'turn-1', status: 'interrupted', error: null } });
    await sleep(10);
    assert.equal(settled.length, 1);
    assert.equal(settled[0].confirmed, true);
    assert.ok(!manager.sessions.has('t1'), 'session deleted after settle');
    ok('interrupt → terminal → stop_settled(confirmed=true) + deletion');
  }

  // steer gate: send during interrupting goes to turn/start, not steer
  {
    const { manager, outbound, responders } = createCapturingManager();
    seedSession(manager, 't1', 'p1', { status: 'interrupting', activeTurnId: 'turn-1' });
    responders.set('turn/start', () => ({ result: { turn: { id: 'turn-2' } } }));
    await manager.sendTurn('t1', 'follow-up');
    assert.ok(!outbound.some((m) => m.method === 'turn/steer'), 'must not steer a dying turn');
    assert.ok(outbound.some((m) => m.method === 'turn/start'));
    ok('interrupting blocks steer (turn/start instead)');
  }

  // unconfirmed stop: no terminal → timeout → stop_settled(confirmed=false)
  {
    const { manager, responders, collect } = createCapturingManager();
    const settled = collect('stop_settled');
    seedSession(manager, 't1', 'p1', { status: 'running', activeTurnId: 'turn-1' });
    responders.set('turn/interrupt', () => ({ result: {} }));
    await manager.stopSession('t1');
    await sleep(500); // > AEGIS_CODEX_STOP_CONFIRM_TIMEOUT_MS (250ms)
    assert.equal(settled.length, 1);
    assert.equal(settled[0].confirmed, false);
    ok('no terminal → timeout settle (confirmed=false)');
  }

  // replacement staleness: late terminal must not delete the rebuilt session
  {
    const { manager, responders, notify, collect } = createCapturingManager();
    const settled = collect('stop_settled');
    seedSession(manager, 't1', 'p1', { status: 'running', activeTurnId: 'turn-1' });
    responders.set('turn/interrupt', () => ({ result: {} }));
    await manager.stopSession('t1');
    // Replacement runner rebuilt the same aegis thread on a new provider thread
    seedSession(manager, 't1', 'p2', { status: 'ready' });
    notify('turn/completed', { threadId: 'p1', turn: { id: 'turn-1', status: 'interrupted', error: null } });
    await sleep(10);
    assert.equal(settled.length, 1);
    assert.ok(manager.sessions.has('t1'), 'replacement session must survive the late settle');
    assert.equal(manager.sessions.get('t1').providerThreadId, 'p2');
    ok('late settle never deletes the replacement session');
  }

  // adapter staleness guard + post-settle send works on the replacement
  {
    const { adapter, manager, notify } = createCapturingAdapter();
    manager.sessions.set('t1', { threadId: 't1', providerThreadId: 'p1', generation: 1, cwd: '/tmp', status: 'running', activeTurnId: 'turn-1' });
    adapter.sessions.set('t1', { threadId: 't1', providerThreadId: 'p2', generation: 1, status: 'running' });
    adapter.lastStartInput.set('t1', { provider: 'codex', threadId: 't1', cwd: '/tmp', prompt: '' });
    // Settle for old provider thread p1 — adapter session (p2) must be kept.
    manager.emit('stop_settled', { aegisThreadId: 't1', providerThreadId: 'p1', generation: 1, confirmed: true });
    assert.ok(adapter.sessions.has('t1'), 'adapter must keep the replacement session');
    assert.ok(adapter.lastStartInput.has('t1'));
    // Matching settle → cleaned.
    manager.emit('stop_settled', { aegisThreadId: 't1', providerThreadId: 'p2', generation: 1, confirmed: true });
    assert.ok(!adapter.sessions.has('t1'));
    ok('adapter cleanup is providerThreadId/generation-guarded');
  }

  // idle stop → noTurn settle + adapter cleanup (no leak)
  {
    const { adapter, manager } = createCapturingAdapter();
    manager.sessions.set('t1', { threadId: 't1', providerThreadId: 'p1', generation: 1, cwd: '/tmp', status: 'ready' });
    adapter.sessions.set('t1', { threadId: 't1', providerThreadId: 'p1', generation: 1, status: 'completed' });
    adapter.lastStartInput.set('t1', { provider: 'codex', threadId: 't1', cwd: '/tmp', prompt: '' });
    const settled = [];
    manager.on('stop_settled', (p) => settled.push(p));
    await adapter.stopSession('t1');
    await sleep(10);
    assert.equal(settled.length, 1);
    assert.equal(settled[0].noTurn, true);
    assert.ok(!adapter.sessions.has('t1'), 'idle stop must clean adapter state');
    assert.ok(!adapter.lastStartInput.has('t1'));
    ok('idle stop → stop_settled(noTurn) + adapter cleanup');
  }

  // stop with no session at all still settles (no 15s hang)
  {
    const { manager, collect } = createCapturingManager();
    const settled = collect('stop_settled');
    await manager.stopSession('t-ghost');
    assert.equal(settled.length, 1);
    assert.equal(settled[0].noTurn, true);
    ok('stop of unknown session settles immediately');
  }
}

// ── P0-7: approval routing ────────────────────────────────────────────────
async function testApprovalRouting() {
  console.log('P0-7 approval routing');

  // per-method fail-closed responses for unroutable requests
  {
    const cases = [
      ['item/commandExecution/requestApproval', { threadId: 'p-unknown', availableDecisions: ['accept', 'decline'] }, (r) => r.decision === 'decline'],
      ['item/fileChange/requestApproval', { threadId: 'p-unknown', availableDecisions: ['accept', 'decline'] }, (r) => r.decision === 'decline'],
      ['item/permissions/requestApproval', { threadId: 'p-unknown', permissions: { network: {} } }, (r) => JSON.stringify(r.permissions) === '{}' && r.scope === 'turn'],
      ['item/tool/requestUserInput', { threadId: 'p-unknown', questions: [] }, (r) => JSON.stringify(r.answers) === '{}'],
      ['mcpServer/elicitation/request', { threadId: 'p-unknown' }, (r) => r.action === 'decline' && r.content === null],
      ['execCommandApproval', { conversationId: 'p-unknown' }, (r) => r.decision === 'denied'],
      ['applyPatchApproval', { conversationId: 'p-unknown' }, (r) => r.decision === 'denied'],
    ];
    for (const [method, params, check] of cases) {
      const { manager, outbound, serverRequest } = createCapturingManager();
      const requests = [];
      manager.on('approval_request', (p) => requests.push(p));
      manager.on('user_input_request', (p) => requests.push(p));
      serverRequest(101, method, params);
      await sleep(5);
      assert.equal(requests.length, 0, `${method}: unroutable must not reach the UI`);
      const reply = outbound.find((m) => m.id === 101);
      assert.ok(reply?.result, `${method}: must be answered with a result`);
      assert.ok(check(reply.result), `${method}: wrong fail-closed shape ${JSON.stringify(reply.result)}`);
    }
    ok('unroutable requests: per-method protocol-legal minimal responses');
  }

  // currentTime/read answered; unknown methods → -32601
  {
    const { manager, outbound, serverRequest } = createCapturingManager();
    serverRequest(7, 'currentTime/read', { threadId: 'whatever' });
    serverRequest('str-8', 'attestation/generate', {});
    await sleep(5);
    const time = outbound.find((m) => m.id === 7);
    assert.ok(typeof time?.result?.currentTimeAt === 'number');
    const attest = outbound.find((m) => m.id === 'str-8');
    assert.equal(attest?.error?.code, -32601);
    assert.strictEqual(attest.id, 'str-8', 'string id must be echoed back as string');
    ok('currentTime answered; others -32601; string ids echoed (P0-9)');
  }

  // routable approval routes exactly; descendant mapping; wrong-session writeback rejected
  {
    const { manager, outbound, notify, serverRequest } = createCapturingManager();
    seedSession(manager, 't1', 'p1');
    seedSession(manager, 't2', 'p2');
    const requests = [];
    manager.on('approval_request', (p) => requests.push(p));
    // Register descendant p-child under root t1 via a collab item
    notify('item/completed', {
      threadId: 'p1',
      item: { type: 'collabAgentToolCall', id: 'i1', collabAgentToolCall: { receiverThreadIds: ['p-child'] }, receiverThreadIds: ['p-child'] },
    });
    serverRequest(11, 'item/commandExecution/requestApproval', { threadId: 'p-child', command: 'ls' });
    await sleep(5);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].threadId, 't1', 'descendant approval must route to the root session');

    // wrong-session writeback rejected; correct session accepted
    await manager.respondToApproval(requests[0].requestId, { behavior: 'allow' }, 't2');
    assert.ok(!outbound.some((m) => m.id === 11 && m.result), 'wrong-session decision must not be written');
    await manager.respondToApproval(requests[0].requestId, { behavior: 'allow' }, 't1');
    assert.ok(outbound.some((m) => m.id === 11 && m.result), 'owner decision must be written');
    ok('descendant routing + wrong-session writeback rejection');
  }

  // serverRequest/resolved → pending approval dismissed
  {
    const { manager, notify, serverRequest, collect } = createCapturingManager();
    seedSession(manager, 't1', 'p1');
    const dismissed = collect('approval_dismissed');
    serverRequest(21, 'item/commandExecution/requestApproval', { threadId: 'p1', command: 'ls' });
    await sleep(5);
    notify('serverRequest/resolved', { threadId: 'p1', requestId: 21 });
    assert.equal(dismissed.length, 1);
    assert.equal(dismissed[0].threadId, 't1');
    ok('serverRequest/resolved dismisses the pending card');
  }
}

function testRichToolOutput() {
  const previousUserData = process.env.AEGIS_USER_DATA_DIR;
  process.env.AEGIS_USER_DATA_DIR = codexMcpTestRoot;
  try {
    const { manager, events } = createCapturingAdapter();
    const content = [
      { type: 'text', text: 'Result' },
      { type: 'resource_link', uri: 'file:///tmp/report.txt', name: 'Report' },
      { type: 'audio', mimeType: 'audio/wav', data: 'AAAA' },
      { type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=' },
    ];
    manager.emit('tool_result', { threadId: 't1', params: {
      id: 'rich-output', result: { content, structuredContent: { count: 1 } },
    } });
    const result = events.find(event => event.type === 'message' && event.message.type === 'user').message.message.content[0];
    assert.deepEqual(JSON.parse(result.displayContent), {
      content: content.filter(block => block.type !== 'image'), structuredContent: { count: 1 },
    });
    assert.equal(result.mediaRefs.length, 1, 'screenshots keep their persisted representation');
    assert.match(result.content, /Result/);
    ok('rich MCP output retains audio, resources and structured data alongside persisted screenshots');
  } finally {
    if (previousUserData === undefined) delete process.env.AEGIS_USER_DATA_DIR;
    else process.env.AEGIS_USER_DATA_DIR = previousUserData;
  }
}

async function testImageGeneration() {
  console.log('Image generation lifecycle');

  {
    const { adapter, manager, events, notify } = createCapturingAdapter();
    seedSession(manager, 't1', 'p1', { status: 'running' });
    adapter.sessions.set('t1', { threadId: 't1', providerThreadId: 'p1', status: 'running' });

    const started = {
      threadId: 'p1',
      item: {
        type: 'imageGeneration',
        id: 'img-1',
        status: 'inProgress',
        revisedPrompt: 'a small red fox',
        result: '',
        failure: null,
      },
    };
    notify('item/started', started);
    notify('item/started', started);
    await sleep(5);

    let imageMessages = events.filter(
      (event) =>
        event.type === 'message' &&
        (event.message.uuid || '').startsWith('codex-imagegen-')
    );
    assert.equal(imageMessages.length, 1, 'duplicate started notification must be ignored');
    const pendingBlock = imageMessages[0].message.message.content[0];
    assert.equal(pendingBlock.type, 'tool_use');
    assert.equal(pendingBlock.id, 'img-1');
    assert.equal(pendingBlock.name, 'image_gen');
    assert.equal(pendingBlock.input.prompt, 'a small red fox');

    const completed = {
      threadId: 'p1',
      item: {
        ...started.item,
        status: 'completed',
        revisedPrompt: 'a detailed small red fox',
        savedPath: '/tmp/aegis-generated-red-fox.png',
      },
    };
    notify('item/completed', completed);
    notify('item/completed', completed);
    await sleep(5);

    imageMessages = events.filter(
      (event) =>
        event.type === 'message' &&
        (event.message.uuid || '').startsWith('codex-imagegen-')
    );
    assert.equal(imageMessages.length, 3, 'completion must emit one tool update and one result');
    const updatedUse = imageMessages[1].message;
    assert.equal(updatedUse.uuid, 'codex-imagegen-tool-use:t1:img-1');
    assert.equal(updatedUse.message.content[0].input.prompt, 'a detailed small red fox');
    assert.deepEqual(updatedUse.message.content[0].input.__aegisGeneratedMedia, [
      {
        path: '/tmp/aegis-generated-red-fox.png',
        kind: 'image',
        prompt: 'a detailed small red fox',
      },
    ]);
    const result = imageMessages[2].message;
    assert.equal(result.uuid, 'codex-imagegen-tool-result:t1:img-1');
    assert.equal(result.message.content[0].tool_use_id, 'img-1');
    assert.equal(result.message.content[0].is_error, false);
    assert.equal(result.message.content[0].content, '/tmp/aegis-generated-red-fox.png');
    ok('imageGeneration started/completed → stable image_gen tool lifecycle + media path');
  }

  {
    const { adapter, manager, events, notify } = createCapturingAdapter();
    seedSession(manager, 't1', 'p1', { status: 'running' });
    adapter.sessions.set('t1', { threadId: 't1', providerThreadId: 'p1', status: 'running' });
    notify('item/completed', {
      threadId: 'p1',
      item: {
        type: 'imageGeneration',
        id: 'img-limit',
        status: 'failed',
        revisedPrompt: 'a city at night',
        result: '',
        failure: {
          type: 'usageLimitExceeded',
          limitId: 'image_generation',
          resetsAt: 2_000_000_000,
        },
      },
    });
    await sleep(5);
    const result = events
      .filter((event) => event.type === 'message')
      .map((event) => event.message)
      .find((message) => message.uuid === 'codex-imagegen-tool-result:t1:img-limit');
    assert.equal(result.message.content[0].is_error, true);
    assert.match(result.message.content[0].content, /usage limit exceeded/i);
    assert.match(result.message.content[0].content, /image_generation/);
    assert.match(result.message.content[0].content, /Resets at/);
    ok('imageGeneration usage limit → readable failed tool result');
  }

  {
    const fallbackRoot = mkdtempSync(join(tmpdir(), 'codex-imagegen-fallback-'));
    const previousUserData = process.env.AEGIS_USER_DATA_DIR;
    process.env.AEGIS_USER_DATA_DIR = fallbackRoot;
    try {
      const { adapter, manager, events, notify } = createCapturingAdapter();
      seedSession(manager, 't1', 'p1', { status: 'running' });
      adapter.sessions.set('t1', { threadId: 't1', providerThreadId: 'p1', status: 'running' });
      notify('item/completed', {
        threadId: 'p1',
        item: {
          type: 'imageGeneration',
          id: 'img-base64',
          status: 'completed',
          revisedPrompt: 'fallback image',
          result: Buffer.from('89504e470d0a1a0a', 'hex').toString('base64'),
          failure: null,
        },
      });
      await sleep(5);
      const result = events
        .filter((event) => event.type === 'message')
        .map((event) => event.message)
        .find((message) => message.uuid === 'codex-imagegen-tool-result:t1:img-base64');
      assert.equal(result.message.content[0].is_error, false);
      assert.equal(existsSync(result.message.content[0].content), true);
      assert.ok(
        !events.some((event) => JSON.stringify(event).includes('iVBORw0KGgo=')),
        'base64 payload must not enter transcript events'
      );
      ok('missing savedPath → PNG persisted locally without embedding base64 in history');
    } finally {
      if (previousUserData === undefined) delete process.env.AEGIS_USER_DATA_DIR;
      else process.env.AEGIS_USER_DATA_DIR = previousUserData;
      rmSync(fallbackRoot, { recursive: true, force: true });
    }
  }

  {
    const { adapter, manager, events, notify } = createCapturingAdapter();
    seedSession(manager, 't1', 'p1', { status: 'running' });
    adapter.sessions.set('t1', { threadId: 't1', providerThreadId: 'p1', status: 'running' });
    notify('item/completed', {
      threadId: 'p1',
      item: {
        type: 'imageGeneration',
        id: 'img-missing',
        status: 'completed',
        revisedPrompt: null,
        result: '',
        failure: null,
      },
    });
    await sleep(5);
    const result = events
      .filter((event) => event.type === 'message')
      .map((event) => event.message)
      .find((message) => message.uuid === 'codex-imagegen-tool-result:t1:img-missing');
    assert.equal(result.message.content[0].is_error, true);
    assert.match(result.message.content[0].content, /no saved image/i);
    ok('completed item without savedPath/result → explicit error');
  }
}

// ── P0-8/P0-9: process lifecycle with the real fake binary ────────────────
async function testProcessLifecycle() {
  console.log('P0-8/P0-9 process lifecycle (fake binary)');

  // spawn barrier: concurrent ensureSpawned → exactly one initialize
  {
    process.env.FAKE_CODEX_MODE = 'normal';
    const manager = new CodexAppServerManager(FAKE_BIN, '9.9.9-test');
    const sent = [];
    const originalWrite = manager.writeMessage.bind(manager);
    manager.writeMessage = (msg) => {
      sent.push(msg);
      originalWrite(msg);
    };
    await Promise.all([manager.spawn('/tmp'), manager.spawn('/tmp'), manager.spawn('/tmp')]);
    assert.equal(sent.filter((m) => m.method === 'initialize').length, 1, 'single initialize handshake');
    assert.equal(sent.find((m) => m.method === 'initialize').params.clientInfo.version, '9.9.9-test');
    await manager.stop();
    ok('concurrent spawn → one initialize (version injected)');
  }

  // A thread runtime's aegis-sessions entry names its Aegis session: the
  // signed caller goes in its own environment, never argv; the shared
  // catalog manager sends none, even if Aegis inherited one.
  {
    const recordDir = mkdtempSync(join(tmpdir(), 'codex-launch-record-'));
    const previousRecord = process.env.FAKE_CODEX_LAUNCH_RECORD;
    process.env.AEGIS_SESSION_MCP_CALLER = 'inherited.value';
    try {
      const launch = async (options) => {
        process.env.FAKE_CODEX_LAUNCH_RECORD = join(recordDir, `${options.callerSessionId ?? 'shared'}.json`);
        const manager = new CodexAppServerManager(FAKE_BIN, 'caller-test', options);
        await manager.spawn('/tmp');
        await manager.stop();
        return JSON.parse(readFileSync(process.env.FAKE_CODEX_LAUNCH_RECORD, 'utf8'));
      };
      const { token } = await sessionHttp.ensureSessionHttpServer();
      const bound = await launch({ callerSessionId: 'session-42' });
      assert.match(bound.argv.join(' '), /env_http_headers=\{"x-aegis-session"="AEGIS_SESSION_MCP_CALLER"\}/);
      assert.equal(sessionHttp.verifySessionCaller(token, bound.caller), 'session-42');
      assert.ok(!bound.argv.join(' ').includes(bound.caller), 'signed caller stays out of argv');
      const shared = await launch({});
      assert.ok(!shared.argv.join(' ').includes('env_http_headers'));
      assert.equal(shared.caller, null, 'an inherited caller value is not passed on');
      const adapter = new CodexAdapter('/nonexistent-codex-binary');
      assert.equal(adapter.managerFactory('session-7').callerSessionId, 'session-7', 'thread runtimes are bound to their thread');
      assert.equal(adapter.manager.callerSessionId, undefined, 'the catalog manager is not');
      ok('thread runtimes send their signed session header; shared manager sends none');
    } finally {
      delete process.env.AEGIS_SESSION_MCP_CALLER;
      if (previousRecord === undefined) delete process.env.FAKE_CODEX_LAUNCH_RECORD;
      else process.env.FAKE_CODEX_LAUNCH_RECORD = previousRecord;
      rmSync(recordDir, { recursive: true, force: true });
    }
  }

  // Fresh shared SQLite profile: only the cold initializer is serialized.
  // The fake binary writes a conflict marker if a second process is spawned
  // before the first initialize/migration completes.
  {
    const migrationRoot = mkdtempSync(join(tmpdir(), 'codex-sqlite-gate-'));
    const previousMode = process.env.FAKE_CODEX_MODE;
    const previousMigrationDir = process.env.FAKE_CODEX_MIGRATION_DIR;
    const previousSqliteHome = process.env.CODEX_SQLITE_HOME;
    const first = new CodexAppServerManager(FAKE_BIN, 'sqlite-gate-test');
    const second = new CodexAppServerManager(FAKE_BIN, 'sqlite-gate-test');
    try {
      process.env.FAKE_CODEX_MODE = 'sqlite-migration-race';
      process.env.FAKE_CODEX_MIGRATION_DIR = migrationRoot;
      process.env.CODEX_SQLITE_HOME = join(migrationRoot, 'profile');
      await Promise.all([first.spawn('/tmp'), second.spawn('/tmp')]);
      assert.ok(first.getProcessId() && second.getProcessId());
      assert.notEqual(first.getProcessId(), second.getProcessId());
      assert.equal(existsSync(join(migrationRoot, 'ready')), true);
      assert.deepEqual(
        readdirSync(migrationRoot).filter((name) => name.startsWith('conflict-')),
        [],
        'profile gate must prevent overlapping first SQLite initializers'
      );
    } finally {
      await Promise.allSettled([first.stop(), second.stop()]);
      if (previousMode === undefined) delete process.env.FAKE_CODEX_MODE;
      else process.env.FAKE_CODEX_MODE = previousMode;
      if (previousMigrationDir === undefined) delete process.env.FAKE_CODEX_MIGRATION_DIR;
      else process.env.FAKE_CODEX_MIGRATION_DIR = previousMigrationDir;
      if (previousSqliteHome === undefined) delete process.env.CODEX_SQLITE_HOME;
      else process.env.CODEX_SQLITE_HOME = previousSqliteHome;
      rmSync(migrationRoot, { recursive: true, force: true });
    }
    ok('fresh shared SQLite profile → cold initialize serialized, then distinct processes');
  }

  // A failed cold initializer does not poison the profile gate: one waiter
  // takes ownership of the retry and initializes the same profile normally.
  {
    const takeoverRoot = mkdtempSync(join(tmpdir(), 'codex-sqlite-takeover-'));
    const previousMode = process.env.FAKE_CODEX_MODE;
    const previousSqliteHome = process.env.CODEX_SQLITE_HOME;
    const first = new CodexAppServerManager(FAKE_BIN, 'sqlite-takeover-test');
    const second = new CodexAppServerManager(FAKE_BIN, 'sqlite-takeover-test');
    try {
      process.env.CODEX_SQLITE_HOME = join(takeoverRoot, 'profile');
      process.env.FAKE_CODEX_MODE = 'fail-initialize';
      const failedOwner = first.spawn('/tmp');
      process.env.FAKE_CODEX_MODE = 'normal';
      const takeover = second.spawn('/tmp');
      const [ownerResult, takeoverResult] = await Promise.allSettled([
        failedOwner,
        takeover,
      ]);
      assert.equal(ownerResult.status, 'rejected');
      assert.equal(takeoverResult.status, 'fulfilled');
      assert.ok(second.getProcessId(), 'waiter must own the successful retry process');
    } finally {
      await Promise.allSettled([first.stop(), second.stop()]);
      if (previousMode === undefined) delete process.env.FAKE_CODEX_MODE;
      else process.env.FAKE_CODEX_MODE = previousMode;
      if (previousSqliteHome === undefined) delete process.env.CODEX_SQLITE_HOME;
      else process.env.CODEX_SQLITE_HOME = previousSqliteHome;
      rmSync(takeoverRoot, { recursive: true, force: true });
    }
    ok('failed cold initializer → exactly one waiter takes over successfully');
  }

  // stop() must cancel a Manager that has no child yet because it is waiting
  // behind another profile initializer; it may never spawn after stop returns.
  {
    const cancellationRoot = mkdtempSync(join(tmpdir(), 'codex-sqlite-cancel-'));
    const previousMode = process.env.FAKE_CODEX_MODE;
    const previousMigrationDir = process.env.FAKE_CODEX_MIGRATION_DIR;
    const previousSqliteHome = process.env.CODEX_SQLITE_HOME;
    const owner = new CodexAppServerManager(FAKE_BIN, 'sqlite-cancel-test');
    const waiter = new CodexAppServerManager(FAKE_BIN, 'sqlite-cancel-test');
    try {
      process.env.FAKE_CODEX_MODE = 'sqlite-migration-race';
      process.env.FAKE_CODEX_MIGRATION_DIR = cancellationRoot;
      process.env.CODEX_SQLITE_HOME = join(cancellationRoot, 'profile');
      const ownerSpawn = owner.spawn('/tmp');
      const waiterSpawn = waiter.spawn('/tmp');
      const observedWaiterSpawn = waiterSpawn.then(
        () => ({ status: 'fulfilled' }),
        (error) => ({ status: 'rejected', error })
      );
      await sleep(20);
      await waiter.stop();
      const waiterResult = await observedWaiterSpawn;
      assert.equal(waiterResult.status, 'rejected');
      assert.ok(
        waiterResult.error instanceof CodexRpcTransportError &&
          waiterResult.error.reason === 'stopped'
      );
      await ownerSpawn;
      assert.equal(waiter.getProcessId(), null, 'stopped gate waiter must never spawn later');
      assert.deepEqual(
        readdirSync(cancellationRoot).filter((name) => name.startsWith('conflict-')),
        []
      );
    } finally {
      await Promise.allSettled([owner.stop(), waiter.stop()]);
      if (previousMode === undefined) delete process.env.FAKE_CODEX_MODE;
      else process.env.FAKE_CODEX_MODE = previousMode;
      if (previousMigrationDir === undefined) delete process.env.FAKE_CODEX_MIGRATION_DIR;
      else process.env.FAKE_CODEX_MIGRATION_DIR = previousMigrationDir;
      if (previousSqliteHome === undefined) delete process.env.CODEX_SQLITE_HOME;
      else process.env.CODEX_SQLITE_HOME = previousSqliteHome;
      rmSync(cancellationRoot, { recursive: true, force: true });
    }
    ok('stop while waiting on profile gate → cancelled with no late process');
  }

  // initialize timeout → cleanup → retry succeeds
  {
    process.env.FAKE_CODEX_MODE = 'silent';
    const manager = new CodexAppServerManager(FAKE_BIN, '9.9.9-test');
    await assert.rejects(() => manager.spawn('/tmp'), (error) => error instanceof CodexRpcTransportError);
    assert.equal(manager.child, null, 'failed initialize must tear the child down');
    process.env.FAKE_CODEX_MODE = 'normal';
    await manager.spawn('/tmp');
    assert.equal(manager.initialized, true, 'retry after failed initialize must succeed');
    await manager.stop();
    ok('initialize timeout → full cleanup → retry works');
  }

  // crash mid-turn: pending turn/start rejects immediately; approvals dismissed
  {
    process.env.FAKE_CODEX_MODE = 'crash-on-turn';
    const manager = new CodexAppServerManager(FAKE_BIN, '9.9.9-test');
    await manager.spawn('/tmp');
    const created = await manager.createSession('t1', '/tmp');
    assert.ok(created.providerThreadId);
    const dismissed = [];
    manager.on('approval_dismissed', (p) => dismissed.push(p));
    // Inject a pending approval before the crash.
    manager.handleStdoutLine(
      JSON.stringify({ jsonrpc: '2.0', id: 55, method: 'item/commandExecution/requestApproval', params: { threadId: created.providerThreadId, command: 'ls' } })
    );
    const exitEvents = [];
    manager.on('process_exit', (p) => exitEvents.push(p));
    const startedAt = Date.now();
    await assert.rejects(
      () => manager.sendTurn('t1', 'hello'),
      (error) => error instanceof CodexRpcTransportError && error.reason !== 'timeout'
    );
    const elapsed = Date.now() - startedAt;
    assert.ok(elapsed < 1500, `pending turn must reject on crash, not wait for the timeout (took ${elapsed}ms)`);
    assert.equal(exitEvents.length, 1);
    assert.equal(dismissed.length, 1, 'pending approval must be dismissed on crash');
    ok('crash mid-turn → immediate rejection + approval dismissal');
  }

  // error.code preserved (CodexRpcError)
  {
    process.env.FAKE_CODEX_MODE = 'normal';
    const manager = new CodexAppServerManager(FAKE_BIN, '9.9.9-test');
    await manager.spawn('/tmp');
    await assert.rejects(
      () => manager.listSkills({ cwd: '/tmp' }),
      (error) => error instanceof CodexRpcError && error.code === -32601
    );
    await manager.stop();
    ok('JSON-RPC error code preserved on typed errors');
  }

  // full round trip: start thread + turn + interrupt through a real pipe
  {
    process.env.FAKE_CODEX_MODE = 'normal';
    const adapter = new CodexAdapter(FAKE_BIN);
    const settled = [];
    await adapter.startSession({ provider: 'codex', threadId: 't1', cwd: '/tmp', prompt: 'hi' });
    const manager = adapter.runtimeManagers.get('t1');
    assert.ok(manager, 'thread runtime manager must exist');
    manager.on('stop_settled', (p) => settled.push(p));
    await sleep(50);
    await adapter.stopSession('t1');
    await sleep(300);
    assert.equal(settled.length, 1);
    assert.equal(settled[0].confirmed, true, 'fake binary confirms the interrupt terminal');
    assert.equal(
      adapter.threadLifecycleEpochs.has('t1'),
      false,
      'settled thread lifecycle epoch must be reclaimed'
    );
    await adapter.stopAll();
    ok('end-to-end: spawn → turn → interrupt → confirmed settle');
  }

  // Architecture E2E: two Aegis threads own distinct app-server processes;
  // one process crash is isolated, and the survivor can stop + resume through
  // a fresh process without losing its provider thread cursor.
  {
    process.env.FAKE_CODEX_MODE = 'normal';
    const adapter = new CodexAdapter(FAKE_BIN);
    const events = [];
    adapter.events.on('event', (event) => events.push(event));
    const [first, second] = await Promise.all([
      adapter.startSession({ provider: 'codex', threadId: 'thread-a', cwd: '/tmp', prompt: '' }),
      adapter.startSession({ provider: 'codex', threadId: 'thread-b', cwd: '/tmp', prompt: '' }),
    ]);
    const firstPid = adapter.getRuntimeProcessId('thread-a');
    const secondPid = adapter.getRuntimeProcessId('thread-b');
    assert.ok(firstPid && secondPid, 'both thread runtimes must expose a live pid');
    assert.notEqual(firstPid, secondPid, 'each thread must own a distinct app-server process');
    assert.equal(adapter.getRuntimeCount(), 2);
    await assert.rejects(
      () =>
        adapter.startSession({
          provider: 'codex',
          threadId: 'thread-c',
          cwd: '/tmp',
          prompt: '',
          resumeSessionId: first.providerSessionId,
        }),
      (error) => error instanceof CodexThreadBindingError
    );
    assert.equal(adapter.getRuntimeCount(), 2, 'rejected duplicate binding spawns no runtime');

    const firstManager = adapter.runtimeManagers.get('thread-a');
    assert.ok(firstManager?.child, 'first runtime child must be live');
    firstManager.child.kill('SIGKILL');
    await sleep(100);
    assert.equal(adapter.getRuntimeCount(), 1, 'crashed runtime alone is removed');
    assert.equal(adapter.getRuntimeProcessId('thread-b'), secondPid, 'other thread runtime survives');
    assert.ok(
      events.some((event) => event.type === 'error' && event.threadId === 'thread-a'),
      'crashed thread reports its own error'
    );
    assert.ok(
      !events.some((event) => event.type === 'error' && event.threadId === 'thread-b'),
      'surviving thread receives no crash error'
    );

    await adapter.stopSession('thread-b');
    await sleep(100);
    const resumed = await adapter.startSession({
      provider: 'codex',
      threadId: 'thread-b',
      cwd: '/tmp',
      prompt: '',
      resumeSessionId: second.providerSessionId,
    });
    assert.equal(resumed.providerSessionId, second.providerSessionId);
    assert.notEqual(adapter.getRuntimeProcessId('thread-b'), secondPid, 'resume uses a fresh process');
    assert.equal(first.provider, 'codex');
    await adapter.stopAll();
    ok('per-thread E2E: distinct pids + crash isolation + fresh-process resume');
  }

  // Adapter lifecycle cleanup must cross the stale-runtime guard before a
  // crashing process relinquishes ownership.
  {
    process.env.FAKE_CODEX_MODE = 'normal';
    const adapter = new CodexAdapter(FAKE_BIN);
    const events = [];
    adapter.events.on('event', (event) => events.push(event));
    const session = await adapter.startSession({
      provider: 'codex',
      threadId: 'thread-cleanup',
      cwd: '/tmp',
      prompt: '',
    });
    const manager = adapter.runtimeManagers.get('thread-cleanup');
    assert.ok(manager?.child, 'cleanup runtime child must be live');
    manager.pendingApprovals.set('approval-on-crash', {
      jsonRpcId: 91,
      method: 'item/commandExecution/requestApproval',
      threadId: 'thread-cleanup',
      params: { availableDecisions: ['accept', 'decline'] },
    });
    manager.pendingInterrupts.set(session.providerSessionId, {
      turnId: 'turn-on-crash',
      aegisThreadId: 'thread-cleanup',
      generation: manager.generation,
      timer: setTimeout(() => {}, 10_000),
    });
    manager.child.kill('SIGKILL');
    await sleep(100);
    assert.equal(
      events.filter(
        (event) =>
          event.type === 'permission_dismissed' &&
          event.requestId === 'approval-on-crash'
      ).length,
      1,
      'crash must forward exactly one approval dismissal'
    );
    assert.equal(
      events.filter(
        (event) => event.type === 'stop_settled' && event.threadId === 'thread-cleanup'
      ).length,
      1,
      'crash must forward exactly one stop settlement'
    );
    assert.equal(adapter.getRuntimeCount(), 0, 'crashed runtime ownership must be released');
    await adapter.stopAll();
    ok('crash cleanup crosses adapter guard before runtime ownership is released');
  }

  // Quiet dispose forwards approval dismissal, suppresses stop settlement,
  // and tracks the retiring OS process outside the active-runtime map.
  {
    process.env.FAKE_CODEX_MODE = 'normal';
    const adapter = new CodexAdapter(FAKE_BIN);
    const events = [];
    adapter.events.on('event', (event) => events.push(event));
    await adapter.startSession({
      provider: 'codex',
      threadId: 'thread-dispose',
      cwd: '/tmp',
      prompt: '',
    });
    const manager = adapter.runtimeManagers.get('thread-dispose');
    assert.ok(manager, 'dispose runtime manager must exist');
    manager.pendingApprovals.set('approval-on-dispose', {
      jsonRpcId: 92,
      method: 'item/commandExecution/requestApproval',
      threadId: 'thread-dispose',
      params: { availableDecisions: ['accept', 'decline'] },
    });
    assert.equal(adapter.disposeSession('thread-dispose'), true);
    assert.equal(adapter.getRuntimeCount(), 0);
    assert.equal(
      adapter.threadLifecycleEpochs.has('thread-dispose'),
      false,
      'disposed thread lifecycle epoch must be reclaimed'
    );
    assert.equal(
      events.filter(
        (event) =>
          event.type === 'permission_dismissed' &&
          event.requestId === 'approval-on-dispose'
      ).length,
      1,
      'dispose must forward exactly one approval dismissal'
    );
    assert.equal(
      events.filter(
        (event) => event.type === 'stop_settled' && event.threadId === 'thread-dispose'
      ).length,
      0,
      'quiet dispose must not emit stop settlement'
    );
    await adapter.stopAll();
    assert.equal(adapter.retiringManagers.size, 0, 'shutdown must drain retiring processes');
    ok('quiet dispose dismisses approvals and shutdown drains retirement');
  }

  // Same-thread lifecycle is latest-operation-wins: an overlapping start can
  // never return a session backed by a manager that the replacement retired.
  {
    process.env.FAKE_CODEX_MODE = 'normal';
    const adapter = new CodexAdapter(FAKE_BIN);
    const first = adapter.startSession({
      provider: 'codex',
      threadId: 'thread-replace-race',
      cwd: '/tmp',
      prompt: '',
    });
    const second = adapter.startSession({
      provider: 'codex',
      threadId: 'thread-replace-race',
      cwd: '/tmp',
      prompt: '',
    });
    const results = await Promise.allSettled([first, second]);
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
    assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
    assert.equal(adapter.getRuntimeCount(), 1, 'same-thread overlap must leave one owner');
    assert.ok(adapter.getRuntimeProcessId('thread-replace-race'));
    await adapter.stopAll();
    ok('same-thread overlapping starts leave exactly one live owner');
  }

  // Adapter-wide shutdown invalidates and drains a start that is already
  // inside createSession, rather than clearing maps while its process escapes.
  {
    let resolveCreate;
    const manager = new CodexAppServerManager('/nonexistent-codex-binary', '9.9.9-test');
    manager.createSession = () =>
      new Promise((resolve) => {
        resolveCreate = resolve;
      });
    const adapter = new CodexAdapter('/nonexistent-codex-binary', {
      managerFactory: () => manager,
    });
    const starting = adapter.startSession({
      provider: 'codex',
      threadId: 'thread-shutdown-race',
      cwd: '/tmp',
      prompt: '',
    });
    await sleep(0);
    assert.equal(typeof resolveCreate, 'function', 'start must reach deferred createSession');
    const stopping = adapter.stopAll();
    resolveCreate({
      providerThreadId: 'provider-shutdown-race',
      model: 'fake-model',
      generation: 1,
    });
    const [startResult] = await Promise.all([Promise.allSettled([starting]), stopping]);
    assert.equal(startResult[0].status, 'rejected', 'shutdown must supersede in-flight start');
    assert.equal(adapter.getRuntimeCount(), 0);
    assert.equal(adapter.retiringManagers.size, 0);
    assert.equal(adapter.hasSession('thread-shutdown-race'), false);
    ok('adapter-wide shutdown invalidates and drains in-flight start');
  }

  // A terminal stop outranks auth recovery triggered by stderr while child
  // processes are being retired. Recovery must not run after stopAll and
  // restore cached session inputs.
  {
    process.env.FAKE_CODEX_MODE = 'normal';
    const adapter = new CodexAdapter(FAKE_BIN);
    const events = [];
    const authWaiters = [];
    adapter.events.on('event', (event) => events.push(event));
    await adapter.startSession({
      provider: 'codex',
      threadId: 'thread-terminal-stop',
      cwd: '/tmp',
      prompt: '',
    });
    const manager = adapter.runtimeManagers.get('thread-terminal-stop');
    assert.ok(manager, 'terminal-stop runtime manager must exist');
    const originalStop = manager.stop.bind(manager);
    manager.stop = () => {
      authWaiters.push(adapter.handleAuthFailure('auth error during stopAll'));
      return originalStop();
    };
    await adapter.stopAll();
    await Promise.allSettled(authWaiters);
    assert.equal(adapter.lastStartInput.size, 0, 'stopAll must remain the final cache owner');
    assert.equal(adapter.threadLifecycleEpochs.size, 0);
    assert.equal(adapter.getRuntimeCount(), 0);
    assert.equal(
      events.some(
        (event) =>
          event.type === 'error' &&
          String(event.error?.message || '').includes('runtime has been reloaded')
      ),
      false,
      'terminal stop must suppress late auth-recovery UI'
    );
    ok('stopAll outranks auth recovery triggered during process retirement');
  }

  // Ephemeral (task naming) and read-only workflow threads reuse one persistent
  // read-only app-server process, cache mcpServerStatus/list once per
  // generation, keep regular threads on dedicated processes, omit tokens and
  // Computer Use, invalidate cache on plugin changes, and stop cleanly on stopAll.
  {
    process.env.FAKE_CODEX_MODE = 'normal';
    const recordDir = mkdtempSync(join(tmpdir(), 'codex-readonly-launch-'));
    const previousRecord = process.env.FAKE_CODEX_LAUNCH_RECORD;
    const previousBrowserToken = process.env.AEGIS_BROWSER_USE_TOKEN;
    const previousSessionToken = process.env.AEGIS_SESSION_MCP_TOKEN;
    const previousComputerUsePath = process.env.AEGIS_COMPUTER_USE_CLIENT_PATH;
    const fakeClientBin = join(recordDir, 'SkyComputerUseClient');
    writeFileSync(fakeClientBin, '#!/bin/sh\n', { mode: 0o755 });
    writeFileSync(
      process.env.AEGIS_CODEX_MCP_CONFIG_PATH,
      '[mcp_servers.sample_mcp]\ncommand = "echo"\n\n',
      'utf8'
    );
    process.env.AEGIS_BROWSER_USE_TOKEN = 'secret-browser-token';
    process.env.AEGIS_SESSION_MCP_TOKEN = 'secret-session-token';
    process.env.AEGIS_COMPUTER_USE_CLIENT_PATH = fakeClientBin;
    process.env.FAKE_CODEX_LAUNCH_RECORD = join(recordDir, 'readonly.json');
    const adapter = new CodexAdapter(FAKE_BIN);
    try {
      setWorkflowSessionPolicy('wf-planner-1', { runId: 'run-1', role: 'planner', readOnly: true });
      setWorkflowSessionPolicy('wf-reviewer-1', { runId: 'run-1', role: 'reviewer', readOnly: true });

      await adapter.startSession({
        provider: 'codex',
        threadId: 'ephemeral-title-1',
        cwd: recordDir,
        prompt: '',
        ephemeral: true,
      });
      assert.equal(adapter.lastStartInput.has('ephemeral-title-1'), false, 'ephemeral session must not pollute lastStartInput');
      const readOnlyManager = adapter.readOnlyManager;
      assert.ok(readOnlyManager, 'shared read-only manager must be created');
      const readOnlyPid = adapter.getReadOnlyProcessId();
      assert.ok(readOnlyPid, 'shared read-only process must expose a live pid');
      assert.equal(adapter.getRuntimeProcessId('ephemeral-title-1'), readOnlyPid);
      assert.equal(adapter.getRuntimeCount(), 1);

      const launchInfo = JSON.parse(readFileSync(process.env.FAKE_CODEX_LAUNCH_RECORD, 'utf8'));
      const joinedArgv = launchInfo.argv.join(' ');
      assert.equal(launchInfo.caller, null, 'read-only process carries no session caller');
      assert.equal(launchInfo.browserCaller, null, 'read-only process carries no browser caller');
      assert.equal(launchInfo.hasSessionToken, false, 'read-only process drops AEGIS_SESSION_MCP_TOKEN');
      assert.equal(launchInfo.hasBrowserToken, false, 'read-only process drops AEGIS_BROWSER_USE_TOKEN');
      assert.equal(realpathSync(launchInfo.cwd), realpathSync(tmpdir()), 'read-only OS cwd stays on tmpdir, not transient worktree');
      assert.ok(!joinedArgv.includes('aegis-sessions'), 'read-only process omits aegis-sessions MCP');
      assert.ok(!joinedArgv.includes('aegis-computer-use'), 'read-only process never injects aegis-computer-use');
      assert.ok(joinedArgv.includes('mcp_servers.sample_mcp.enabled=false'), 'read-only process disables known MCP servers at spawn');
      assert.ok(joinedArgv.includes('features.apps=false'), 'read-only process disables built-in apps at spawn');

      // Spy on subsequent outbound messages to verify mcpServerStatus/list is cached per generation.
      const outboundAfterFirst = [];
      const origWrite = readOnlyManager.writeMessage.bind(readOnlyManager);
      readOnlyManager.writeMessage = (msg) => {
        outboundAfterFirst.push(msg);
        origWrite(msg);
      };

      // Stopping the first ephemeral session releases its slot without killing the shared process.
      await adapter.stopSession('ephemeral-title-1');
      await sleep(50);
      assert.equal(adapter.getRuntimeCount(), 0, 'ephemeral stop releases runtime slot');
      assert.equal(adapter.getReadOnlyProcessId(), readOnlyPid, 'shared read-only process stays warm');

      // Concurrent workflow planner + reviewer + second ephemeral title all share the same PID.
      await Promise.all([
        adapter.startSession({ provider: 'codex', threadId: 'wf-planner-1', cwd: '/tmp', prompt: '' }),
        adapter.startSession({ provider: 'codex', threadId: 'wf-reviewer-1', cwd: '/tmp', prompt: '' }),
        adapter.startSession({ provider: 'codex', threadId: 'ephemeral-title-2', cwd: '/tmp', prompt: '', ephemeral: true }),
      ]);
      assert.equal(adapter.getRuntimeProcessId('wf-planner-1'), readOnlyPid, 'planner reuses shared read-only pid');
      assert.equal(adapter.getRuntimeProcessId('wf-reviewer-1'), readOnlyPid, 'reviewer reuses shared read-only pid');
      assert.equal(adapter.getRuntimeProcessId('ephemeral-title-2'), readOnlyPid, 'second title reuses shared read-only pid');
      assert.equal(adapter.getRuntimeCount(), 3);
      assert.equal(
        outboundAfterFirst.filter((m) => m.method === 'mcpServerStatus/list').length,
        0,
        'cached mcpServerStatus/list must not rerun on the same generation'
      );

      // Plugin install spawns adapter.manager (with aegis-sessions & aegis-computer-use)
      // and invalidates the read-only MCP cache; also add a new MCP to Aegis's private
      // catalog AFTER the read-only process spawned. The next read-only thread/start must
      // re-list mcpServerStatus/list AND must NOT emit bare enabled=false entries for MCP
      // servers that were never declared with a transport in this process.
      writeFileSync(
        process.env.AEGIS_CODEX_MCP_CONFIG_PATH,
        '[mcp_servers.sample_mcp]\ncommand = "echo"\n\n[mcp_servers.added_after_spawn]\ncommand = "echo"\n\n',
        'utf8'
      );
      await adapter.installPlugin({ marketplacePath: '/tmp/mkt', pluginName: 'demo-plugin' });
      await adapter.startSession({ provider: 'codex', threadId: 'ephemeral-title-3', cwd: '/tmp', prompt: '', ephemeral: true });
      assert.equal(
        outboundAfterFirst.filter((m) => m.method === 'mcpServerStatus/list').length,
        1,
        'plugin install must invalidate read-only MCP cache and trigger one re-list'
      );
      const title3Start = outboundAfterFirst.filter((m) => m.method === 'thread/start').at(-1);
      assert.ok(title3Start?.params?.config, 'read-only thread/start must carry config overrides');
      assert.equal(title3Start.params.config['mcp_servers.sample_mcp.enabled'], false, 'spawn-declared MCP is disabled');
      assert.equal(title3Start.params.config['features.apps'], false, 'built-in apps disabled');
      assert.equal(
        'mcp_servers.aegis-sessions.enabled' in title3Start.params.config,
        false,
        'must not emit undeclared aegis-sessions from another manager'
      );
      assert.equal(
        'mcp_servers.aegis-computer-use.enabled' in title3Start.params.config,
        false,
        'must not emit undeclared aegis-computer-use from another manager'
      );
      assert.equal(
        'mcp_servers.added_after_spawn.enabled' in title3Start.params.config,
        false,
        'must not emit post-spawn private catalog MCP absent from this process'
      );

      // Disposing an active turn on the shared read-only manager sends best-effort
      // turn/interrupt without killing the shared process.
      await adapter.sendTurn({ threadId: 'ephemeral-title-3', prompt: 'hello' });
      assert.equal(adapter.disposeSession('ephemeral-title-3'), true);
      assert.ok(
        outboundAfterFirst.some((m) => m.method === 'turn/interrupt'),
        'disposeSession on shared read-only manager must interrupt active turn'
      );
      assert.equal(adapter.getReadOnlyProcessId(), readOnlyPid, 'disposeSession keeps shared read-only process alive');

      // A regular read/write session still gets its own dedicated process, and process-scoped
      // mcp_status_updated on the read-only manager must not leak to the dedicated session.
      delete process.env.FAKE_CODEX_LAUNCH_RECORD;
      const adapterEvents = [];
      adapter.events.on('event', (event) => adapterEvents.push(event));
      await adapter.startSession({ provider: 'codex', threadId: 'regular-rw-1', cwd: '/tmp', prompt: '' });
      const regularPid = adapter.getRuntimeProcessId('regular-rw-1');
      assert.ok(regularPid && regularPid !== readOnlyPid, 'regular thread keeps a distinct dedicated pid');
      readOnlyManager.emit('mcp_status_updated', {
        threadId: null,
        servers: [{ name: 'ro-only', status: 'connected' }],
      });
      assert.equal(
        adapterEvents.some((e) => e.type === 'message' && e.message?.type === 'mcp_status' && e.threadId === 'regular-rw-1'),
        false,
        'process-scoped mcp_status_updated from read-only manager must not leak to dedicated session'
      );
      assert.equal(
        adapterEvents.some((e) => e.type === 'message' && e.message?.type === 'mcp_status' && e.threadId === 'wf-planner-1'),
        true,
        'process-scoped mcp_status_updated still reaches sessions owned by that manager'
      );

      await adapter.stopAll();
      assert.equal(adapter.getReadOnlyProcessId(), null, 'stopAll stops the shared read-only process');
      assert.equal(adapter.getRuntimeCount(), 0);
      ok('ephemeral + workflowReadOnly share warm read-only app-server, isolate tokens/MCP/events, interrupt on dispose, and invalidate on plugin change');
    } finally {
      clearWorkflowSessionPolicy('wf-planner-1');
      clearWorkflowSessionPolicy('wf-reviewer-1');
      writeFileSync(process.env.AEGIS_CODEX_MCP_CONFIG_PATH, '', 'utf8');
      if (previousRecord === undefined) delete process.env.FAKE_CODEX_LAUNCH_RECORD;
      else process.env.FAKE_CODEX_LAUNCH_RECORD = previousRecord;
      if (previousBrowserToken === undefined) delete process.env.AEGIS_BROWSER_USE_TOKEN;
      else process.env.AEGIS_BROWSER_USE_TOKEN = previousBrowserToken;
      if (previousSessionToken === undefined) delete process.env.AEGIS_SESSION_MCP_TOKEN;
      else process.env.AEGIS_SESSION_MCP_TOKEN = previousSessionToken;
      if (previousComputerUsePath === undefined) delete process.env.AEGIS_COMPUTER_USE_CLIENT_PATH;
      else process.env.AEGIS_COMPUTER_USE_CLIENT_PATH = previousComputerUsePath;
      rmSync(recordDir, { recursive: true, force: true });
    }
  }

  // Helper to poll until an OS pid is confirmed dead (ESRCH).
  const isPidAlive = (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (err) {
      return !(err && err.code === 'ESRCH');
    }
  };
  const waitForPidExit = async (pid, maxMs = 1500) => {
    const deadline = Date.now() + maxMs;
    while (Date.now() < deadline) {
      if (!isPidAlive(pid)) return true;
      await sleep(25);
    }
    return false;
  };

  // Hung thread/start on a dedicated SIGTERM-ignoring child rejects with
  // timeout, and an IMMEDIATE await adapter.stopAll() (with no pre-sleep) does
  // not return until the OS child is confirmed dead via SIGKILL.
  {
    process.env.FAKE_CODEX_MODE = 'hang-thread-start-stubborn';
    const adapter = new CodexAdapter(FAKE_BIN);
    let capturedPid = null;
    const origFactory = adapter.managerFactory;
    adapter.managerFactory = (threadId) => {
      const m = origFactory(threadId);
      const origSpawn = m.ensureSpawned.bind(m);
      m.ensureSpawned = async (cwd) => {
        await origSpawn(cwd);
        capturedPid = m.getProcessId();
      };
      return m;
    };
    await assert.rejects(
      () => adapter.startSession({ provider: 'codex', threadId: 'hung-dedicated', cwd: '/tmp', prompt: '' }),
      (err) => err instanceof CodexRpcTransportError && err.reason === 'timeout' && err.method === 'thread/start'
    );
    assert.ok(capturedPid, 'hung dedicated child must have spawned');
    assert.equal(adapter.getRuntimeCount(), 0, 'failed start releases dedicated runtime ownership');
    // Immediately await stopAll() WITHOUT sleeping first — it must wait for SIGKILL exit.
    await adapter.stopAll();
    assert.equal(isPidAlive(capturedPid), false, 'stopAll must not return while SIGTERM-ignoring child is still alive');
    ok('thread/start timeout + immediate stopAll waits until SIGTERM-ignoring dedicated child exits via SIGKILL');
  }

  // When a shared read-only process already holds an existing session
  // (e.g. wf-reviewer-1 between rounds) and a second thread/start times out,
  // the wedged process is force-retired immediately and sibling sessions are notified.
  {
    process.env.FAKE_CODEX_MODE = 'hang-second-thread-start';
    const adapter = new CodexAdapter(FAKE_BIN);
    const events = [];
    adapter.events.on('event', (event) => events.push(event));
    setWorkflowSessionPolicy('wf-reviewer-live', { runId: 'run-live', role: 'reviewer', readOnly: true });
    try {
      await adapter.startSession({ provider: 'codex', threadId: 'wf-reviewer-live', cwd: '/tmp', prompt: '' });
      const sharedPid = adapter.getReadOnlyProcessId();
      assert.ok(sharedPid, 'first read-only session must establish shared pid');
      await assert.rejects(
        () => adapter.startSession({ provider: 'codex', threadId: 'ephemeral-hang-2', cwd: '/tmp', prompt: '', ephemeral: true }),
        (err) => err instanceof CodexRpcTransportError && err.reason === 'timeout' && err.method === 'thread/start'
      );
      assert.equal(adapter.getReadOnlyProcessId(), null, 'wedged shared read-only manager must be detached immediately');
      assert.equal(adapter.getRuntimeCount(), 0, 'all threads on wedged shared manager must be detached');
      assert.equal(adapter.hasSession('wf-reviewer-live'), false, 'sibling session must be evicted from wedged manager');
      assert.ok(
        events.some((e) => e.type === 'error' && e.threadId === 'wf-reviewer-live'),
        'sibling session must be notified with an error'
      );
      assert.equal(await waitForPidExit(sharedPid), true, 'wedged shared child must be terminated even with sibling session');

      // Recovery: next read-only start spawns a fresh healthy process.
      process.env.FAKE_CODEX_MODE = 'normal';
      await adapter.startSession({ provider: 'codex', threadId: 'healthy-ro-after-sibling-timeout', cwd: '/tmp', prompt: '', ephemeral: true });
      const recoveredPid = adapter.getReadOnlyProcessId();
      assert.ok(recoveredPid && recoveredPid !== sharedPid, 'next read-only start spawns a fresh healthy process');
      await adapter.stopAll();
      ok('shared read-only thread/start timeout with existing sibling force-retires wedged child and notifies sibling');
    } finally {
      clearWorkflowSessionPolicy('wf-reviewer-live');
    }
  }

  // Hung SIGTERM-ignoring shared read-only child + immediate stopAll() barrier.
  {
    process.env.FAKE_CODEX_MODE = 'hang-thread-start-stubborn';
    const adapter = new CodexAdapter(FAKE_BIN);
    let hungReadOnlyPid = null;
    const origRoFactory = adapter.readOnlyManagerFactory;
    adapter.readOnlyManagerFactory = () => {
      const m = origRoFactory();
      const origSpawn = m.ensureSpawned.bind(m);
      m.ensureSpawned = async (cwd) => {
        await origSpawn(cwd);
        if (!hungReadOnlyPid) hungReadOnlyPid = m.getProcessId();
      };
      return m;
    };
    await assert.rejects(
      () => adapter.startSession({ provider: 'codex', threadId: 'hung-ro-1', cwd: '/tmp', prompt: '', ephemeral: true }),
      (err) => err instanceof CodexRpcTransportError && err.reason === 'timeout' && err.method === 'thread/start'
    );
    assert.ok(hungReadOnlyPid, 'hung shared read-only child must have spawned');
    assert.equal(adapter.getRuntimeCount(), 0);
    assert.equal(adapter.getReadOnlyProcessId(), null, 'hung shared read-only manager must be detached');
    await adapter.stopAll();
    assert.equal(isPidAlive(hungReadOnlyPid), false, 'stopAll must wait for hung shared read-only SIGKILL exit');
    ok('thread/start timeout on shared read-only + immediate stopAll guarantees SIGKILL exit');
  }

  // stopSession during a hung thread/start cancels immediately instead of
  // blocking behind THREAD_START_TIMEOUT_MS, and preserves sibling sessions on shared read-only.
  {
    process.env.FAKE_CODEX_MODE = 'hang-second-thread-start';
    const adapter = new CodexAdapter(FAKE_BIN);
    const events = [];
    adapter.events.on('event', (event) => events.push(event));
    setWorkflowSessionPolicy('wf-sibling-alive', { runId: 'run-cancel', role: 'reviewer', readOnly: true });
    try {
      await adapter.startSession({ provider: 'codex', threadId: 'wf-sibling-alive', cwd: '/tmp', prompt: '' });
      const sharedPid = adapter.getReadOnlyProcessId();
      const t0 = Date.now();
      const hungStart = adapter.startSession({
        provider: 'codex',
        threadId: 'ephemeral-cancel-me',
        cwd: '/tmp',
        prompt: '',
        ephemeral: true,
      });
      await sleep(30);
      await adapter.stopSession('ephemeral-cancel-me');
      const elapsed = Date.now() - t0;
      await assert.rejects(
        () => hungStart,
        (err) => err instanceof CodexRpcTransportError && err.reason === 'stopped'
      );
      assert.ok(elapsed < 500, `stopSession must cancel hung thread/start promptly (took ${elapsed}ms)`);
      assert.equal(adapter.getReadOnlyProcessId(), sharedPid, 'cancelling one read-only start must not kill shared sibling process');
      assert.equal(adapter.hasSession('wf-sibling-alive'), true, 'healthy sibling session survives');
      assert.ok(
        events.some((e) => e.type === 'stop_settled' && e.threadId === 'ephemeral-cancel-me'),
        'cancelled start emits stop_settled'
      );
      await adapter.stopAll();
      ok('stopSession cancels in-flight hung thread/start immediately without harming shared sibling');
    } finally {
      clearWorkflowSessionPolicy('wf-sibling-alive');
    }
  }

  // thread/resume encountering timeout OR process_exit does NOT fall back
  // to thread/start on the wedged/dead process and preserves CodexRpcTransportError.
  {
    for (const [mode, expectedReason] of [
      ['hang-thread-start', 'timeout'],
      ['crash-on-resume', 'process_exit'],
    ]) {
      process.env.FAKE_CODEX_MODE = mode;
      const adapter = new CodexAdapter(FAKE_BIN);
      const sentMethods = [];
      let resumePid = null;
      const origFactory = adapter.managerFactory;
      adapter.managerFactory = (threadId) => {
        const m = origFactory(threadId);
        const origSpawn = m.ensureSpawned.bind(m);
        m.ensureSpawned = async (cwd) => {
          await origSpawn(cwd);
          resumePid = m.getProcessId();
        };
        const origWrite = m.writeMessage.bind(m);
        m.writeMessage = (msg) => {
          if (msg?.method) sentMethods.push(msg.method);
          origWrite(msg);
        };
        return m;
      };
      await assert.rejects(
        () => adapter.startSession({
          provider: 'codex',
          threadId: `bad-resume-${mode}`,
          cwd: '/tmp',
          prompt: '',
          resumeSessionId: 'prev-thread-1',
        }),
        (err) => err instanceof CodexRpcTransportError && err.reason === expectedReason && err.method === 'thread/resume'
      );
      assert.ok(!sentMethods.includes('thread/start'), `${mode}: thread/resume must not fall back to thread/start`);
      assert.ok(resumePid && (await waitForPidExit(resumePid)), `${mode}: child must be exited`);
      await adapter.stopAll();
    }
    ok('thread/resume transport failures (timeout + process_exit) skip fallback and preserve error type');
  }
}

// ── Builtin slash commands (/compact, /review) ────────────────────────────
async function testSlashCommands() {
  console.log('builtin slash commands');

  const { parseCodexSlashCommand } = require('../dist-electron/electron/libs/provider/codex-adapter.js');

  // parser: recognized shapes
  {
    assert.deepEqual(parseCodexSlashCommand('/compact'), { name: 'compact' });
    assert.deepEqual(parseCodexSlashCommand('  /compact  '), { name: 'compact' });
    assert.deepEqual(parseCodexSlashCommand('/review'), {
      name: 'review',
      target: { type: 'uncommittedChanges' },
    });
    assert.deepEqual(parseCodexSlashCommand('/review branch main'), {
      name: 'review',
      target: { type: 'baseBranch', branch: 'main' },
    });
    assert.deepEqual(parseCodexSlashCommand('/review commit abc123'), {
      name: 'review',
      target: { type: 'commit', sha: 'abc123' },
    });
    assert.deepEqual(parseCodexSlashCommand('/review focus on error handling'), {
      name: 'review',
      target: { type: 'custom', instructions: 'focus on error handling' },
    });
    // not commands: args after /compact, unknown names, plain prompts
    assert.equal(parseCodexSlashCommand('/compact everything'), null);
    assert.equal(parseCodexSlashCommand('/model'), null);
    assert.equal(parseCodexSlashCommand('hello /compact'), null);
    assert.equal(parseCodexSlashCommand('compact'), null);
    ok('parseCodexSlashCommand recognizes builtins and rejects the rest');
  }

  const seedSession = () => {
    const harness = createCapturingAdapter();
    harness.manager.sessions.set('t1', {
      threadId: 't1', providerThreadId: 'p1', generation: 1, cwd: '/tmp', status: 'ready',
    });
    harness.adapter.sessions.set('t1', {
      threadId: 't1', providerThreadId: 'p1', generation: 1, status: 'ready',
    });
    harness.responders.set('thread/compact/start', () => ({ result: {} }));
    harness.responders.set('review/start', () => ({ result: {} }));
    harness.responders.set('turn/start', () => ({ result: { turn: { id: 'turn-1' } } }));
    return harness;
  };

  // /compact routes to thread/compact/start, not turn/start
  {
    const { adapter, outbound } = seedSession();
    await adapter.sendTurn({ threadId: 't1', prompt: '/compact' });
    const compactReq = outbound.find((m) => m.method === 'thread/compact/start');
    assert.ok(compactReq, '/compact must send thread/compact/start');
    assert.equal(compactReq.params.threadId, 'p1');
    assert.ok(!outbound.some((m) => m.method === 'turn/start'), 'no literal turn for /compact');
    ok('/compact → thread/compact/start RPC');
  }

  // /review with custom instructions routes to review/start
  {
    const { adapter, outbound } = seedSession();
    await adapter.sendTurn({ threadId: 't1', prompt: '/review check the auth flow' });
    const reviewReq = outbound.find((m) => m.method === 'review/start');
    assert.ok(reviewReq, '/review must send review/start');
    assert.deepEqual(reviewReq.params.target, { type: 'custom', instructions: 'check the auth flow' });
    assert.ok(!outbound.some((m) => m.method === 'turn/start'), 'no literal turn for /review');
    ok('/review <args> → review/start custom target');
  }

  // command-shaped text with structured input still goes as a normal turn
  {
    const { adapter, outbound } = seedSession();
    await adapter.sendTurn({
      threadId: 't1',
      prompt: '/compact',
      codexSkills: [{ name: 'compact', path: '/skills/compact/SKILL.md' }],
    });
    assert.ok(!outbound.some((m) => m.method === 'thread/compact/start'), 'skill turn must not compact');
    assert.ok(outbound.some((m) => m.method === 'turn/start'), 'skill turn must dispatch normally');
    ok('slash text with a skill reference stays a normal turn');
  }
}

// ── Reasoning effort: open vocabulary, one owner (src/shared/codex-reasoning) ──
async function testEffortOpenVocabulary() {
  console.log('effort open vocabulary');
  const { normalizeCodexReasoningEffort } = require('../dist-electron/shared/codex-reasoning.js');
  assert.equal(normalizeCodexReasoningEffort('max'), 'max');
  assert.equal(normalizeCodexReasoningEffort(' Ultra '), 'ultra');
  assert.equal(normalizeCodexReasoningEffort('xhigh'), 'xhigh');
  assert.strictEqual(normalizeCodexReasoningEffort(''), null);
  assert.strictEqual(normalizeCodexReasoningEffort(undefined), null);
  ok('shared normalizer passes any non-empty slug, null on empty');

  // Manager-level passthrough: an effort outside the old whitelist must reach
  // turn/start both as the top-level param and inside collaborationMode.
  const { manager, outbound, responders } = createCapturingManager();
  seedSession(manager, 't1', 'p1');
  responders.set('turn/start', () => ({ result: { turn: { id: `turn-${outbound.length}` } } }));
  const efforts = ['high', 'persistent', 'low', 'ultra', 'xhigh', 'max', 'totally-new-tier'];
  for (const effort of efforts) {
    await manager.sendTurn('t1', 'x', undefined, undefined, undefined, { codexReasoningEffort: effort });
    manager.sessions.get('t1').status = 'ready';
    manager.sessions.get('t1').activeTurnId = undefined;
  }
  const turnStarts = outbound.filter((m) => m.method === 'turn/start');
  assert.equal(turnStarts.length, efforts.length);
  efforts.forEach((effort, index) => {
    assert.equal(turnStarts[index].params.effort, effort);
    assert.equal(turnStarts[index].params.collaborationMode?.settings?.reasoning_effort, effort);
  });
  ok('raw effort IDs pass unchanged through both turn/start fields');

  // Steering adds only the new input. Settings picked in the meantime
  // belong to the next turn, even when its sender omits them.
  const live = createCapturingManager();
  seedSession(live.manager, 't1', 'p1', {
    status: 'running', activeTurnId: 'original', codexReasoningEffort: 'high', codexFastMode: true,
  });
  live.responders.set('turn/steer', () => ({ result: {} }));
  live.responders.set('turn/start', () => ({ result: { turn: { id: 'next' } } }));
  await live.manager.sendTurn('t1', 'more', undefined, undefined, undefined, {
    codexReasoningEffort: 'persistent', codexFastMode: false,
  });
  assert.deepEqual(live.outbound.map(m => m.method), ['turn/steer']);
  assert.equal(live.outbound[0].params.expectedTurnId, 'original');
  assert.ok(!('effort' in live.outbound[0].params) && !('serviceTier' in live.outbound[0].params));
  live.notify('turn/completed', { threadId: 'p1', turn: { id: 'original', status: 'completed' } });
  await live.manager.sendTurn('t1', 'next');
  assert.deepEqual(live.outbound.map(m => m.method), ['turn/steer', 'turn/start']);
  const next = live.outbound[1].params;
  assert.equal(next.threadId, 'p1');
  assert.equal(next.effort, 'persistent');
  assert.equal(next.collaborationMode.settings.reasoning_effort, 'persistent');
  assert.equal(next.serviceTier, null);
  ok('mid-turn effort and speed changes steer once and apply to the next turn');
}

// ── Source-level pins for electron-bound modules ──────────────────────────
function testSourcePins() {
  console.log('source pins (electron-bound modules)');
  const sessionStore = readFileSync(join(__dirname, '../src/electron/libs/session-store.ts'), 'utf8');
  assert.match(sessionStore, /function writeCodexSessionId/, 'shared codex session id writer must exist');
  const updateFn = sessionStore.slice(sessionStore.indexOf('export function updateCodexSessionId'));
  assert.ok(updateFn.slice(0, 200).includes('writeCodexSessionId'), 'updateCodexSessionId must use the shared writer');
  const setFn = sessionStore.slice(sessionStore.indexOf('export function setCodexSessionId'));
  assert.ok(setFn.slice(0, 200).includes('writeCodexSessionId'), 'setCodexSessionId must use the shared writer');
  ok('both codex_session_id writers use the reverse-unique helper');

  const ipcSource = readFileSync(join(__dirname, '../src/electron/ipc-handlers.ts'), 'utf8');
  assert.match(ipcSource, /stoppingCodexSessions/, 'ipc must track codex stop windows');
  assert.match(ipcSource, /codexStopping && message\.type === 'result'/, 'stopping result must be classified');
  assert.match(ipcSource, /await stoppingEntry\.settlePromise/, 'continue must hold on the stop settle');
  ok('ipc stop-window classification wired (source pin)');

  // Whether a Computer use read asks Aegis is fixed when the Codex process
  // starts. The runner keeps that apart from the modes last sent (a steer
  // changes those, not the process) and replaces a process that does not
  // fit the next turn. The decision itself is codexProcessFitsComputerUse
  // (codex-computer-use.test); this pins that the runner asks it.
  assert.match(
    ipcSource,
    /codexComputerUseReadsAsk:\s*provider === 'codex'\s*\? computerUseReadsAskAegis\(\s*normalizeCodexPermissionMode\(codexPermissionMode\),\s*normalizeCodexExecutionMode\(codexExecutionMode\)\s*\)/,
    'recorded when the runner starts, from both modes'
  );
  assert.equal(
    (ipcSource.match(/\.codexComputerUseReadsAsk\s*=[^=]/g) || []).length,
    0,
    'and never rewritten by a later send'
  );
  assert.match(
    ipcSource,
    /!codexProcessFitsComputerUse\(\s*runnerHandles\.get\(sessionId\)\?\.codexComputerUseReadsAsk,\s*nextCodexPermissionMode,\s*nextCodexExecutionMode\s*\)/,
    'compared with the modes of the turn about to start'
  );
  assert.match(
    ipcSource,
    /\(nextProvider === 'codex' && !codexMidTurn && codexComputerUseProcessStale\) \|\|/,
    'a process that does not fit is replaced before the turn (not under a running one)'
  );
  ok('ipc replaces a Codex process whose Computer use reads do not fit the next turn (source pin)');

  const reuse = ipcSource.slice(
    ipcSource.indexOf('if (existingEntry && !providerChanged && existingEntry.provider === nextProvider)'),
    ipcSource.indexOf('existingEntry.handle.send(')
  );
  assert.match(reuse, /codexComputerUseProcessStale/);
  assert.doesNotMatch(reuse, /codexReasoningEffortChanged|codexFastModeChanged/);
  assert.match(reuse, /buildWarmSendOptions\(\{[^}]*codexReasoningEffort: nextCodexReasoningEffort,[^}]*codexFastMode: nextCodexFastMode,/);
  ok('ipc sends Codex effort and Fast changes without replacing an idle runner (source pin)');

  // Effort normalization has ONE owner (src/shared/codex-reasoning). A local
  // `function normalizeCodexReasoningEffort` anywhere below would be a
  // whitelist regrowing — the 2026-07 bug was exactly a stale ipc copy.
  const uiSource = readFileSync(join(__dirname, '../src/ui/utils/codex-reasoning.ts'), 'utf8');
  const codexSettings = readFileSync(join(__dirname, '../src/electron/libs/codex-settings.ts'), 'utf8');
  for (const [name, source] of [
    ['ipc-handlers', ipcSource],
    ['session-store', sessionStore],
    ['codex-settings', codexSettings],
    ['ui codex-reasoning', uiSource],
  ]) {
    assert.ok(
      !source.includes('function normalizeCodexReasoningEffort'),
      `${name} must not define a local effort normalizer`
    );
    assert.match(
      source,
      /import \{ normalizeCodexReasoningEffort(?: as \w+)? \} from '[./]*shared\/codex-reasoning'/,
      `${name} must import the shared effort normalizer`
    );
  }
  assert.match(
    ipcSource,
    /normalizeCodexReasoningEffortShared\(value\) \?\? undefined/,
    'ipc shim must adapt null→undefined only (no filtering)'
  );
  assert.match(
    ipcSource,
    /updateSessionCodexReasoningEffort\(sessionId, nextCodexReasoningEffort \|\| null\)/,
    'DB persist must keep the || null adapter'
  );
  ok('effort normalizer single-owner pins (4 importers, shim, persist)');

  assert.match(
    sessionStore,
    /value === 'qoder'[\s\S]{0,200}\? value\s*: 'claude'/,
    "normalizeAutomationProvider must accept 'qoder' (latent hardening)"
  );
  ok("normalizeAutomationProvider accepts 'qoder'");
}

// account/chatgptAuthTokens/refresh: answered from auth.json under the
// server-reported codexHome, with a replay guard so the token codex just
// rejected is never handed straight back (401 → refresh → 401 loop).
async function testChatgptAuthTokensRefresh() {
  console.log('chatgptAuthTokens/refresh');
  const home = mkdtempSync(join(tmpdir(), 'codex-auth-verify-'));
  const idToken = (claims) =>
    ['h', Buffer.from(JSON.stringify({ 'https://api.openai.com/auth': claims })).toString('base64url'), 's'].join('.');
  const writeAuth = (accessToken, extra = {}) =>
    writeFileSync(
      join(home, 'auth.json'),
      JSON.stringify({
        tokens: {
          access_token: accessToken,
          refresh_token: 'r',
          account_id: 'acc-1',
          id_token: idToken({ chatgpt_account_id: 'acc-1', chatgpt_plan_type: 'pro' }),
          ...extra,
        },
      })
    );

  try {
    // fresh token in auth.json → answered with token + account + plan
    writeAuth('tok-1');
    const { manager, outbound, serverRequest } = createCapturingManager();
    manager.codexHome = home;
    serverRequest(41, 'account/chatgptAuthTokens/refresh', { reason: 'unauthorized' });
    await sleep(25);
    const first = outbound.find((m) => m.id === 41);
    assert.equal(first?.result?.accessToken, 'tok-1', 'must answer with the auth.json access token');
    assert.equal(first?.result?.chatgptAccountId, 'acc-1', 'must answer with the account id');
    assert.equal(first?.result?.chatgptPlanType, 'pro', 'must answer with the plan type');
    ok('answers from auth.json (token + account + plan)');

    // codex rejects tok-1 again immediately → same token must NOT replay
    serverRequest(42, 'account/chatgptAuthTokens/refresh', { reason: 'unauthorized' });
    await sleep(25);
    const second = outbound.find((m) => m.id === 42);
    assert.ok(second?.error, 'replaying the just-rejected token must be refused');
    ok('replay guard refuses the token codex just rejected');

    // another instance rotated the token → answered again
    writeAuth('tok-2');
    serverRequest(43, 'account/chatgptAuthTokens/refresh', { reason: 'unauthorized' });
    await sleep(25);
    const third = outbound.find((m) => m.id === 43);
    assert.equal(third?.result?.accessToken, 'tok-2', 'a rotated token must be handed over');
    ok('rotated token is handed over');

    // account_id missing from tokens → recovered from the id_token claims
    writeAuth('tok-3', { account_id: undefined });
    const alt = createCapturingManager();
    alt.manager.codexHome = home;
    alt.serverRequest(44, 'account/chatgptAuthTokens/refresh', { reason: 'unauthorized' });
    await sleep(25);
    const fourth = alt.outbound.find((m) => m.id === 44);
    assert.equal(fourth?.result?.chatgptAccountId, 'acc-1', 'account id must fall back to id_token claims');
    ok('account id falls back to id_token claims');

    // no auth.json → structured error, request never hangs
    const missing = createCapturingManager();
    missing.manager.codexHome = join(home, 'nonexistent');
    missing.serverRequest(45, 'account/chatgptAuthTokens/refresh', { reason: 'unauthorized' });
    await sleep(25);
    const fifth = missing.outbound.find((m) => m.id === 45);
    assert.ok(fifth?.error, 'missing auth.json must produce an error response');
    ok('missing auth.json answered with an error (no hang)');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

// MCP runtime surface: status list drains the cursor, oauth login returns the
// authorization URL, and the completion notification reaches the adapter as a
// process-scoped event.
async function testMcpRuntimeSurface() {
  console.log('MCP status list + OAuth login');

  // mcpServerStatus/list: two pages via nextCursor, entries normalized
  {
    const { manager, responders } = createCapturingManager();
    const pages = [
      {
        result: {
          data: [
            { name: 'notion', authStatus: 'notLoggedIn', tools: { search: {}, fetch: {} } },
            { name: 'local-fs', authStatus: 'unsupported', tools: {} },
          ],
          nextCursor: 'page-2',
        },
      },
      {
        result: {
          data: [{ name: 'github', authStatus: 'oAuth', tools: { list_prs: {} } }],
          nextCursor: null,
        },
      },
    ];
    responders.set('mcpServerStatus/list', () => pages.shift());
    const servers = await manager.listMcpServerStatus();
    assert.equal(servers.length, 3, 'must drain every page');
    assert.deepEqual(
      servers.find((s) => s.name === 'notion'),
      { name: 'notion', authStatus: 'notLoggedIn', toolNames: ['search', 'fetch'] }
    );
    assert.equal(servers.find((s) => s.name === 'github')?.authStatus, 'oAuth');
    assert.equal(
      servers.find((s) => s.name === 'local-fs')?.authStatus,
      'unsupported',
      'unknown auth strings must normalize to unsupported'
    );
    ok('status list drains cursor pages and normalizes entries');
  }

  // mcpServer/oauth/login: returns the authorization URL; missing URL throws
  {
    const { manager, responders, outbound } = createCapturingManager();
    responders.set('mcpServer/oauth/login', () => ({
      result: { authorizationUrl: 'https://auth.example/consent' },
    }));
    const login = await manager.startMcpOauthLogin('notion');
    assert.equal(login.authorizationUrl, 'https://auth.example/consent');
    const sent = outbound.find((m) => m.method === 'mcpServer/oauth/login');
    assert.equal(sent?.params?.name, 'notion', 'server name must be passed through');

    responders.set('mcpServer/oauth/login', () => ({ result: {} }));
    await assert.rejects(
      () => manager.startMcpOauthLogin('broken'),
      /authorization URL/,
      'a missing URL must reject, not resolve empty'
    );
    ok('oauth login returns the authorization URL (and rejects without one)');
  }

  // mcpServer/oauthLogin/completed → mcp_oauth_login_completed event
  {
    const { manager, notify, collect } = createCapturingManager();
    const seen = collect('mcp_oauth_login_completed');
    notify('mcpServer/oauthLogin/completed', { name: 'notion', success: true, error: null });
    notify('mcpServer/oauthLogin/completed', { name: 'github', success: false, error: 'denied' });
    await sleep(5);
    assert.equal(seen.length, 2);
    assert.deepEqual(seen[0], { name: 'notion', success: true, error: null });
    assert.deepEqual(seen[1], { name: 'github', success: false, error: 'denied' });
    ok('oauth completion notification emits the process-scoped event');
  }
}

// Live tool output streaming: item/commandExecution/outputDelta must flow
// manager → adapter (coalesced) → runner callback → transient renderer event,
// and must never enter the persisted transcript (no StreamMessage is built).
function testToolOutputStreaming() {
  console.log('tool output streaming (source pins)');
  const managerSource = readFileSync(
    join(__dirname, '../src/electron/libs/provider/codex-app-server-manager.ts'),
    'utf8'
  );
  assert.match(
    managerSource,
    /case 'item\/commandExecution\/outputDelta'/,
    'manager must handle the commandExecution outputDelta notification'
  );
  assert.match(
    managerSource,
    /emit\('tool_output_delta', \{ threadId, itemId, delta \}\)/,
    'manager must forward outputDelta as tool_output_delta'
  );
  ok('manager forwards item/commandExecution/outputDelta');

  const adapterSource = readFileSync(
    join(__dirname, '../src/electron/libs/provider/codex-adapter.ts'),
    'utf8'
  );
  assert.match(
    adapterSource,
    /on\('tool_output_delta'/,
    'adapter must consume the manager tool_output_delta event'
  );
  assert.match(
    adapterSource,
    /STREAMING_TEXT_COALESCE_MS\s*\)/,
    'tool output must reuse the shared coalescing cadence'
  );
  assert.match(
    adapterSource,
    /this\.dropToolOutputBuffer\(threadId, toolUseId\)/,
    'a tool result must drop its pending live-output buffer'
  );
  assert.match(
    adapterSource,
    /this\.dropToolOutputBuffer\(threadId\)/,
    'turn completion must drop all live-output buffers for the thread'
  );
  ok('adapter coalesces and cleans up live output buffers');

  const ipcSource = readFileSync(join(__dirname, '../src/electron/ipc-handlers.ts'), 'utf8');
  assert.match(
    ipcSource,
    /onToolOutputDelta: \(toolUseId, delta\)/,
    'ipc must wire the runner onToolOutputDelta callback'
  );
  assert.match(
    ipcSource,
    /type: 'stream\.tool_output_delta'/,
    'ipc must broadcast the transient stream.tool_output_delta event'
  );
  const deltaCallback = ipcSource.slice(ipcSource.indexOf('onToolOutputDelta:'));
  assert.ok(
    deltaCallback.slice(0, 400).includes('userStoppedRunnerHandles.has(handle)'),
    'onToolOutputDelta must apply the stale-runner guard'
  );
  ok('ipc broadcasts live output with the stale-runner guard');

  const storeSource = readFileSync(join(__dirname, '../src/ui/store/useAppStore.ts'), 'utf8');
  assert.match(
    storeSource,
    /case 'stream\.tool_output_delta'/,
    'renderer store must handle the live output event'
  );
  assert.match(
    storeSource,
    /\.slice\(-16000\)/,
    'renderer store must cap the live output tail'
  );
  ok('renderer store accumulates a bounded live-output tail');
}

async function testComputerUseGrants() {
  console.log('Computer Use grants + wrapped elicitation');
  computerUseGrants.revokeAll('test-reset');

  {
    const { manager, outbound, serverRequest } = createCapturingManager();
    serverRequest(301, 'mcpServer/elicitation/request', wrappedComputerUseElicitationFixture({
      threadId: 'p-unknown',
      tool: 'click',
      app: 'com.apple.finder',
    }));
    await sleep(5);
    const reply = outbound.find((m) => m.id === 301);
    assert.equal(reply?.result?.action, 'decline');
    assert.equal(reply?.result?.content, null);
    ok('wrapped unroutable elicitation stays fail-closed');
  }

  {
    const { adapter, manager, outbound, events } = createCapturingAdapter();
    seedSession(manager, 't1', 'p1', { status: 'running', codexPermissionMode: 'defaultPermissions' });
    adapter.sessions.set('t1', { threadId: 't1', providerThreadId: 'p1', status: 'running' });
    manager.handleStdoutLine(JSON.stringify({
      jsonrpc: '2.0',
      id: 302,
      method: 'mcpServer/elicitation/request',
      params: wrappedComputerUseElicitationFixture({
        threadId: 'p1',
        tool: 'click',
        app: 'com.apple.finder',
      }),
    }));
    await sleep(10);
    const request = events.find((event) => event.type === 'permission_request');
    assert.ok(request, 'first click must reach the UI');
    assert.equal(request.input.canAllowUntilRevoked, true);
    await adapter.respondToRequest('t1', request.requestId, {
      behavior: 'allow',
      scope: 'once',
      computerUseGrant: 'until-revoked',
    });
    const first = outbound.find((m) => m.id === 302);
    assert.equal(first?.result?.action, 'accept');
    assert.equal(first?.result?._meta, undefined);

    manager.handleStdoutLine(JSON.stringify({
      jsonrpc: '2.0',
      id: 303,
      method: 'mcpServer/elicitation/request',
      params: wrappedComputerUseElicitationFixture({
        threadId: 'p1',
        tool: 'click',
        app: 'com.apple.finder',
      }),
    }));
    await sleep(10);
    const secondUi = events.filter((event) => event.type === 'permission_request');
    assert.equal(secondUi.length, 1, 'matching grant must not show another card');
    const second = outbound.find((m) => m.id === 303);
    assert.equal(second?.result?.action, 'accept');
    assert.equal(second?.result?._meta, undefined);

    manager.handleStdoutLine(JSON.stringify({
      jsonrpc: '2.0',
      id: 304,
      method: 'mcpServer/elicitation/request',
      params: wrappedComputerUseElicitationFixture({
        threadId: 'p1',
        tool: 'type_text',
        app: 'com.apple.finder',
      }),
    }));
    await sleep(10);
    assert.equal(events.filter((event) => event.type === 'permission_request').length, 2, 'other tools still prompt');
    computerUseGrants.revokeAll('test-reset');
    ok('exact app+tool grant auto-accepts without Codex persist');
  }
}

/** A child process the test decides the exit of, as the manager sees a live one. */
function liveChild() {
  const child = new EventEmitter();
  child.stdin = { writable: true, write() {} };
  child.exitCode = null;
  child.signalCode = null;
  child.signals = [];
  child.kill = (signal) => {
    child.signals.push(signal ?? 'SIGTERM');
    return true;
  };
  child.exit = () => {
    child.exitCode = 0;
    child.emit('exit', 0, null);
  };
  return child;
}

async function testComputerUseLease() {
  console.log('Computer Use lease (shared with the cua-driver gateway)');
  const freeDesktop = () => computerUseLease.releaseThread(computerUseLease.currentOwner()?.threadId ?? '');
  // The request as codex-cli 0.166.0 really sends it (no tool name but in the question).
  const elicit = (manager, id, tool, extra = {}) =>
    manager.handleStdoutLine(JSON.stringify({
      jsonrpc: '2.0',
      id,
      method: 'mcpServer/elicitation/request',
      params: codexToolApprovalElicitationFixture({ threadId: 'p1', tool, params: { app: 'com.apple.finder' }, ...extra }),
    }));
  const MODES = {
    Default: { codexPermissionMode: 'defaultPermissions' },
    Plan: { codexPermissionMode: 'defaultPermissions', codexExecutionMode: 'plan' },
    'Full Access': { codexPermissionMode: 'fullAccess' },
  };
  const session = (mode) => {
    freeDesktop();
    computerUseGrants.revokeAll('test-reset');
    const fixture = createCapturingAdapter();
    seedSession(fixture.manager, 't1', 'p1', { status: 'running', ...MODES[mode] });
    fixture.adapter.sessions.set('t1', { threadId: 't1', providerThreadId: 'p1', status: 'running' });
    const answer = (id) => fixture.outbound.find((m) => m.id === id)?.result?.action;
    const cards = () => fixture.events.filter((event) => event.type === 'permission_request').length;
    return { ...fixture, answer, cards };
  };

  // What each mode asks Codex for, so that Computer use calls reach Aegis at
  // all: the read tools ask in every mode but Auto (codex-computer-use.test),
  // and Full Access lets tool approvals through instead of "never".
  {
    const { manager } = createCapturingManager();
    const policy = (mode, execution) => [
      manager.buildThreadPermissionOptions('/tmp/proj', mode, execution).approvalPolicy,
      manager.buildTurnPermissionOptions('/tmp/proj', mode, execution).approvalPolicy,
    ];
    const GRANULAR = { granular: { sandbox_approval: false, rules: false, skill_approval: false, request_permissions: false, mcp_elicitations: true } };
    assert.deepEqual(policy('fullAccess', 'execute'), ['never', 'never'], 'without Aegis\'s Computer use server, Full Access is "never" as before');
    manager.computerUseInjected = true;
    assert.deepEqual(policy('fullAccess', 'execute'), [GRANULAR, GRANULAR], 'with it, only MCP tool approvals reach the client');
    assert.deepEqual(policy('defaultPermissions', 'execute'), ['on-request', 'on-request']);
    assert.deepEqual(policy('defaultPermissions', 'plan'), ['on-request', 'on-request']);
    assert.deepEqual(policy('fullAccess', 'plan'), ['on-request', 'on-request'], 'Plan is Plan in Full Access too');
    assert.equal(manager.buildThreadPermissionOptions('/tmp/proj', 'auto', 'execute').approvalsReviewer, 'auto_review');
    ok('Full Access lets Computer use approvals reach Aegis; the other modes already do');
  }

  // Whether a read asks Aegis follows who answers the turn's approvals, in
  // every pair of modes: what the process is started with and what each turn
  // is sent must say the same.
  {
    const { manager, responders } = createCapturingManager();
    for (const permission of ['defaultPermissions', 'fullAccess', 'auto']) {
      for (const execution of ['execute', 'plan']) {
        const reviewer = codexApprovalsReviewer(permission, execution);
        assert.equal(manager.buildThreadPermissionOptions('/tmp/proj', permission, execution).approvalsReviewer, reviewer, `${permission}/${execution}: thread`);
        assert.equal(manager.buildTurnPermissionOptions('/tmp/proj', permission, execution).approvalsReviewer, reviewer, `${permission}/${execution}: turn`);
        assert.equal(computerUseReadsAskAegis(permission, execution), reviewer === 'user', `${permission}/${execution}: reads ask exactly where Aegis answers`);
      }
    }
    assert.equal(codexApprovalsReviewer('auto', 'plan'), 'user', 'Plan on top of Auto is answered by the user');
    // The process of a session that starts in Auto and Plan is started with reads that ask.
    let started = 0;
    responders.set('thread/start', () => ({ result: { thread: { id: `p-modes-${++started}` } } }));
    manager.computerUseReadsAsk = false;
    await manager.createSession('t-plan', '/tmp/proj', undefined, { codexPermissionMode: 'auto', codexExecutionMode: 'plan' });
    assert.equal(manager.computerUseReadsAsk, true, 'Auto + Plan: reads ask Aegis');
    await manager.createSession('t-auto', '/tmp/proj', undefined, { codexPermissionMode: 'auto', codexExecutionMode: 'execute' });
    assert.equal(manager.computerUseReadsAsk, false, 'Auto: they do not');
    await manager.createSession('t-default', '/tmp/proj', undefined, { codexPermissionMode: 'defaultPermissions' });
    assert.equal(manager.computerUseReadsAsk, true);
    ok('reads ask Aegis exactly where Aegis answers the turn (Plan on Auto included)');
  }

  // A process started for Auto (reads do not ask) must not run a turn Aegis
  // answers for: its looks at the desktop could not be checked.
  {
    const autoProcess = (sessionExtra = {}) => {
      const fixture = createCapturingManager();
      fixture.manager.computerUseInjected = true;
      fixture.manager.computerUseReadsAsk = false;
      seedSession(fixture.manager, 't1', 'p1', { codexPermissionMode: 'auto', codexExecutionMode: 'execute', ...sessionExtra });
      fixture.responders.set('turn/start', () => ({ result: { turn: { id: 'turn-next' } } }));
      fixture.responders.set('turn/steer', () => ({ result: {} }));
      fixture.responders.set('model/list', () => ({ result: { items: [], nextCursor: null } }));
      const started = () => fixture.outbound.filter((m) => m.method === 'turn/start');
      return { ...fixture, started };
    };
    const refused = { message: CODEX_COMPUTER_USE_PROCESS_MESSAGE };

    // Auto, then Plan.
    {
      const { manager, started } = autoProcess();
      await assert.rejects(manager.sendTurn('t1', 'plan it', undefined, undefined, undefined, { codexPermissionMode: 'auto', codexExecutionMode: 'plan' }), refused);
      assert.equal(started().length, 0, 'no Plan turn on a process whose reads do not ask');
      assert.equal(manager.sessions.get('t1').status, 'ready', 'and the session is not left running');
    }
    // An Auto turn steered to Default or Full Access; the next turn is the user's to answer.
    for (const permission of ['defaultPermissions', 'fullAccess']) {
      const { manager, outbound, notify, started } = autoProcess({ status: 'running', activeTurnId: 'turn-1' });
      await manager.sendTurn('t1', 'steer', undefined, undefined, undefined, { codexPermissionMode: permission });
      assert.equal(outbound.filter((m) => m.method === 'turn/steer').length, 1, 'the steer joins the running turn');
      assert.equal(manager.sessions.get('t1').codexPermissionMode, permission);
      notify('turn/completed', { threadId: 'p1', turn: { id: 'turn-1', status: 'completed', error: null } });
      await sleep(10);
      await assert.rejects(manager.sendTurn('t1', 'next'), refused);
      await assert.rejects(manager.sendTurn('t1', 'next', undefined, undefined, undefined, { codexPermissionMode: permission }), refused);
      assert.equal(started().length, 0, `${permission}: the next turn does not start on the Auto process`);
    }
    // A steer that finds its turn over starts one: the same rule.
    {
      const { manager, responders, started } = autoProcess({ status: 'running', activeTurnId: 'turn-1' });
      responders.set('turn/steer', () => ({ error: { code: -32600, message: 'no active turn' } }));
      await assert.rejects(manager.sendTurn('t1', 'late', undefined, undefined, undefined, { codexPermissionMode: 'defaultPermissions' }), refused);
      assert.equal(started().length, 0);
      assert.equal(manager.sessions.get('t1').status, 'ready');
    }
    // What fits goes ahead: Auto on its own process, any turn on a process
    // whose reads ask, and a process without the Computer use server.
    {
      const { manager, started } = autoProcess();
      await manager.sendTurn('t1', 'go');
      assert.equal(started().length, 1);
      assert.equal(started()[0].params.approvalsReviewer, 'auto_review');
    }
    {
      const { manager, started } = autoProcess({ codexPermissionMode: 'defaultPermissions' });
      manager.computerUseReadsAsk = true;
      await manager.sendTurn('t1', 'go');
      await manager.sendTurn('t1', 'go', undefined, undefined, undefined, { codexPermissionMode: 'auto' });
      assert.equal(started().length, 1, 'the first starts; the second steers it');
    }
    {
      const { manager, started } = autoProcess();
      manager.computerUseInjected = false;
      await manager.sendTurn('t1', 'go', undefined, undefined, undefined, { codexPermissionMode: 'defaultPermissions' });
      assert.equal(started().length, 1, 'no Computer use server: nothing to hold');
    }
    ok('a turn Aegis answers for does not start on a process started for Auto');
  }

  // Default, Plan, Full Access: a look goes through the same check. Nobody
  // else has the desktop: it runs, with no card and without taking the
  // desktop. Another session has it: declined.
  for (const mode of Object.keys(MODES)) {
    const { manager, answer, cards } = session(mode);
    elicit(manager, 401, 'get_app_state');
    elicit(manager, 402, 'list_apps');
    await sleep(10);
    assert.equal(answer(401), 'accept', `${mode}: get_app_state runs`);
    assert.equal(answer(402), 'accept', `${mode}: list_apps runs`);
    assert.equal(cards(), 0, `${mode}: a look shows no card`);
    assert.equal(computerUseLease.currentOwner(), null, `${mode}: a look takes nothing`);
    assert.equal(computerUseLease.tryAcquire('bubble-session', 'bubble-call'), true);
    for (const [id, tool] of [[403, 'get_app_state'], [404, 'list_apps'], [405, 'click']]) {
      elicit(manager, id, tool);
      await sleep(10);
      assert.equal(answer(id), 'decline', `${mode}: ${tool} is declined while another session holds the desktop`);
    }
    assert.equal(cards(), 0, `${mode}: no card for a desktop that is taken`);
    assert.equal(computerUseLease.currentOwner()?.threadId, 'bubble-session', 'the holder keeps it');
    // Aegis itself is not looked at either.
    freeDesktop();
    elicit(manager, 406, 'get_app_state', { params: { app: 'com.aegis.desktop' } });
    await sleep(10);
    assert.equal(answer(406), 'decline', `${mode}: Aegis itself is not read`);
    ok(`${mode}: a look is checked against the lease, then let through without a card`);
  }

  // An action, per mode.
  {
    const { adapter, manager, events, answer, cards } = session('Default');
    elicit(manager, 411, 'click');
    await sleep(10);
    assert.equal(answer(411), undefined, 'Default: an action waits for the user');
    assert.equal(cards(), 1);
    assert.equal(events.find((event) => event.type === 'permission_request').input.toolName, 'click', 'the card names the tool of a real request');
    assert.equal(computerUseLease.actionsOf('t1').length, 1, 'the desktop is taken when the action is asked about');
    await adapter.respondToRequest('t1', events.find((event) => event.type === 'permission_request').requestId, { behavior: 'deny' });
    assert.equal(answer(411), 'decline');
    assert.equal(computerUseLease.currentOwner(), null, 'a declined action gives its hold back');
    // A tool Codex's question does not name counts as acting.
    elicit(manager, 412, 'click', { tool: 'click' });
    manager.handleStdoutLine(JSON.stringify({
      jsonrpc: '2.0', id: 413, method: 'mcpServer/elicitation/request',
      params: { ...codexToolApprovalElicitationFixture({ threadId: 'p1', tool: 'x' }), message: 'Allow this?' },
    }));
    await sleep(10);
    assert.equal(answer(413), undefined, 'an unnamed tool is not let through as a look');
    assert.equal(cards(), 3);
    ok('Default: an action shows the card and holds the desktop while it is asked about');
  }
  {
    const { manager, answer, cards } = session('Plan');
    elicit(manager, 421, 'click');
    await sleep(10);
    assert.equal(answer(421), 'decline');
    assert.equal(cards(), 0);
    assert.equal(computerUseLease.currentOwner(), null);
    ok('Plan: an action is declined');
  }
  {
    const { manager, answer, cards, notify } = session('Full Access');
    elicit(manager, 431, 'click');
    elicit(manager, 432, 'type_text');
    await sleep(10);
    assert.equal(answer(431), 'accept');
    assert.equal(answer(432), 'accept');
    assert.equal(cards(), 0, 'Full Access asks nobody');
    assert.equal(computerUseLease.actionsOf('t1').length, 2, 'and takes the desktop for what it does');
    assert.equal(computerUseLease.tryAcquire('bubble-session', 'bubble-call'), false);
    // Another turn's end is not this one's.
    notify('turn/completed', { threadId: 'p1', turn: { id: 'turn-other', status: 'completed', error: null } });
    await sleep(10);
    assert.equal(computerUseLease.actionsOf('t1').length, 2, "a terminal of another turn does not end this turn's hold");
    notify('turn/completed', { threadId: 'p1', turn: { id: 'turn-cu-1', status: 'completed', error: null } });
    await sleep(10);
    assert.equal(computerUseLease.currentOwner(), null, "the turn's own terminal does");
    // Aegis itself, and a desktop that is taken, are refused in Full Access too.
    elicit(manager, 433, 'click', { params: { app: 'com.aegis.desktop' } });
    computerUseLease.tryAcquire('bubble-session', 'bubble-call');
    elicit(manager, 434, 'click');
    await sleep(10);
    assert.equal(answer(433), 'decline');
    assert.equal(answer(434), 'decline');
    // Another server's tool approval: Full Access never asked about those, and still does not.
    freeDesktop();
    elicit(manager, 435, 'create_issue', { server: 'github', params: { title: 'x' } });
    await sleep(10);
    assert.equal(answer(435), 'accept');
    assert.equal(cards(), 0);
    assert.equal(computerUseLease.currentOwner(), null);
    ok('Full Access: an action runs without a card, after the same checks, and holds the desktop until its turn ends');
  }

  // Another server's tool that is named like a Computer use tool (a browser
  // server has a `click` too) is not one: it does not wait for the desktop,
  // and it does not take it.
  {
    const browser = (manager, id, tool, params = { uid: '1_2' }) =>
      elicit(manager, id, tool, { server: 'chrome-devtools', params });
    {
      const { manager, answer, cards } = session('Full Access');
      // Another session holds the desktop: the browser call is not the desktop's business.
      assert.equal(computerUseLease.tryAcquire('bubble-session', 'bubble-call'), true);
      browser(manager, 451, 'click');
      browser(manager, 452, 'type_text');
      browser(manager, 453, 'get_app_state');
      await sleep(10);
      for (const id of [451, 452, 453]) assert.equal(answer(id), 'accept', `Full Access: chrome-devtools request ${id} runs while another session holds the desktop`);
      assert.deepEqual(computerUseLease.actionsOf('t1'), [], 'and takes nothing');
      assert.equal(computerUseLease.currentOwner()?.threadId, 'bubble-session');
      // Nobody holds it: it still takes nothing, so the desktop stays free for whoever uses it.
      freeDesktop();
      browser(manager, 454, 'click');
      browser(manager, 455, 'click', { uid: '1_2', app: 'com.aegis.desktop' });
      await sleep(10);
      assert.equal(answer(454), 'accept');
      assert.equal(answer(455), 'accept', 'an `app` argument of another server is not Aegis\'s to refuse');
      assert.equal(computerUseLease.currentOwner(), null, 'a browser click does not take the desktop');
      assert.equal(computerUseLease.tryAcquire('bubble-session', 'bubble-call'), true, 'Bubble gets it');
      assert.equal(cards(), 0);
    }
    for (const mode of ['Default', 'Plan']) {
      const { manager, answer, cards } = session(mode);
      assert.equal(computerUseLease.tryAcquire('bubble-session', 'bubble-call'), true);
      browser(manager, 461, 'click');
      await sleep(10);
      assert.equal(answer(461), undefined, `${mode}: asked about like any other server's tool, not declined for the desktop`);
      assert.equal(cards(), 1);
      assert.deepEqual(computerUseLease.actionsOf('t1'), []);
      assert.equal(computerUseLease.currentOwner()?.threadId, 'bubble-session');
    }
    // The Computer use server's own `click` is still held to all of it.
    {
      const { manager, answer } = session('Full Access');
      assert.equal(computerUseLease.tryAcquire('bubble-session', 'bubble-call'), true);
      elicit(manager, 471, 'click');
      await sleep(10);
      assert.equal(answer(471), 'decline');
    }
    ok("another server's same-named tool neither waits for the desktop nor takes it");
  }

  // A hold is this taking's own. Two processes of one session number their
  // requests alike; the exit of one must not end what the other holds.
  {
    freeDesktop();
    const old = createCapturingManager();
    const next = createCapturingManager();
    const oldChild = liveChild();
    const nextChild = liveChild();
    old.manager.child = oldChild;
    next.manager.child = nextChild;
    for (const { manager } of [old, next]) seedSession(manager, 't1', 'p1', { status: 'running', activeTurnId: 'turn-cu-1', codexPermissionMode: 'fullAccess' });
    elicit(old.manager, 7, 'click');
    elicit(next.manager, 7, 'click');
    await sleep(10);
    const holds = computerUseLease.actionsOf('t1');
    assert.equal(holds.length, 2, 'the same request id in two processes is two holds');
    assert.ok(holds.every((id) => id !== '7' && /^codex:/.test(id)), 'named by the taking, not by the request id');
    oldChild.exit();
    assert.deepEqual(computerUseLease.actionsOf('t1'), [holds[1]], "the old process exiting ends its own hold, not the new one's");
    // An error on a process that is still running is not its end.
    next.manager.cleanupGeneration(next.manager.generation, 'process_error');
    assert.deepEqual(computerUseLease.actionsOf('t1'), [holds[1]], 'process_error with the child alive keeps the desktop');
    assert.equal(computerUseLease.tryAcquire('bubble-session', 'bubble-call'), false);
    nextChild.exit();
    assert.equal(computerUseLease.currentOwner(), null, 'its exit hands the desktop back');
    ok('a hold is released by its own turn or its own process, never by a look-alike');
  }

  // A stop the turn never confirmed: nobody knows what it is still doing, so
  // the desktop stays this session's until the process is gone.
  {
    freeDesktop();
    const { manager, responders, collect } = createCapturingManager();
    const child = liveChild();
    manager.child = child;
    const settled = collect('stop_settled');
    seedSession(manager, 't1', 'p1', { status: 'running', activeTurnId: 'turn-1', codexPermissionMode: 'fullAccess' });
    elicit(manager, 441, 'click', { turnId: 'turn-1' });
    await sleep(10);
    assert.equal(computerUseLease.actionsOf('t1').length, 1);
    responders.set('turn/interrupt', () => ({ result: {} }));
    await manager.stopSession('t1');
    await sleep(500); // > AEGIS_CODEX_STOP_CONFIRM_TIMEOUT_MS (250ms)
    assert.equal(settled[0]?.confirmed, false);
    assert.equal(computerUseLease.currentOwner()?.threadId, 't1', 'not handed back on an unconfirmed stop');
    assert.equal(computerUseLease.tryAcquire('bubble-session', 'bubble-call'), false);
    child.exit();
    assert.equal(computerUseLease.currentOwner(), null);
    ok('unconfirmed stop keeps the desktop until the process has exited');
  }

  // Confirmed by the turn's own terminal: handed back then, process or not.
  {
    freeDesktop();
    const { manager, responders, notify } = createCapturingManager();
    manager.child = liveChild();
    seedSession(manager, 't1', 'p1', { status: 'running', activeTurnId: 'turn-1', codexPermissionMode: 'fullAccess' });
    elicit(manager, 451, 'click', { turnId: 'turn-1' });
    await sleep(10);
    responders.set('turn/interrupt', () => ({ result: {} }));
    await manager.stopSession('t1');
    assert.equal(computerUseLease.currentOwner()?.threadId, 't1', 'held while the interrupt is pending');
    notify('turn/completed', { threadId: 'p1', turn: { id: 'turn-1', status: 'interrupted', error: null } });
    await sleep(10);
    assert.equal(computerUseLease.currentOwner(), null);
    ok('confirmed stop hands the desktop back at the turn terminal');
  }

  // Stopping the runtime: told to go is not gone.
  {
    freeDesktop();
    const { manager } = createCapturingManager();
    const child = liveChild();
    manager.child = child;
    seedSession(manager, 't1', 'p1', { status: 'running', activeTurnId: 'turn-1', codexPermissionMode: 'fullAccess' });
    elicit(manager, 461, 'click', { turnId: 'turn-1' });
    await sleep(10);
    const stopping = manager.stop();
    await sleep(10);
    assert.ok(child.signals.length >= 1, 'the process was told to go');
    assert.equal(computerUseLease.currentOwner()?.threadId, 't1', 'not handed back before the process exited');
    child.exit();
    await stopping;
    assert.equal(computerUseLease.currentOwner(), null);
    ok('runtime stop hands the desktop back once the process is gone');
  }

  // A process that has exited: nothing to wait for.
  {
    freeDesktop();
    const { manager } = createCapturingManager();
    const child = liveChild();
    manager.child = child;
    seedSession(manager, 't1', 'p1', { status: 'running', activeTurnId: 'turn-1', codexPermissionMode: 'fullAccess' });
    elicit(manager, 471, 'click', { turnId: 'turn-1' });
    await sleep(10);
    child.exitCode = 0;
    manager.cleanupGeneration(manager.generation, 'process_exit');
    assert.equal(computerUseLease.currentOwner(), null);
    ok('process exit hands the desktop back at once');
  }
  freeDesktop();
  computerUseGrants.revokeAll('test-reset');
}

// ── Design canvas developer message ───────────────────────────────────────
async function testDesignCanvasInstructions() {
  console.log('Design canvas developer instructions');
  const startThread = async (configReply, options = {}) => {
    const { manager, outbound, responders } = createCapturingManager();
    if (configReply) responders.set('config/read', configReply);
    responders.set('thread/start', () => ({ result: { thread: { id: 'p-new', model: 'fake-model' }, cwd: '/tmp/proj' } }));
    responders.set('mcpServerStatus/list', () => ({ result: { data: [] } }));
    await manager.createNewThread('/tmp/proj', options);
    return outbound;
  };

  {
    const outbound = await startThread();
    const read = outbound.find((m) => m.method === 'config/read');
    assert.equal(read.params.cwd, '/tmp/proj', 'config/read resolves project layers for the thread cwd');
    const start = outbound.find((m) => m.method === 'thread/start');
    assert.match(start.params.developerInstructions, /design_guide/);
    assert.match(start.params.developerInstructions, /ALL_TOOLS/);
    ok('new thread points design requests at the canvas');
  }

  {
    const outbound = await startThread(() => ({ result: { config: { developer_instructions: '  Always answer in haiku.  ' } } }));
    const text = outbound.find((m) => m.method === 'thread/start').params.developerInstructions;
    assert.ok(text.startsWith('Always answer in haiku.\n\n'), 'configured developer_instructions kept first');
    assert.match(text, /design_guide/);
    ok('configured developer_instructions survive the override');
  }

  {
    const outbound = await startThread(() => ({ error: { code: -32601, message: 'unsupported config/read' } }));
    const start = outbound.find((m) => m.method === 'thread/start');
    assert.ok(!('developerInstructions' in start.params), 'unreadable config: leave the thread alone');
    ok('unreadable config → no developerInstructions');
  }

  {
    const outbound = await startThread(() => undefined);
    const start = outbound.find((m) => m.method === 'thread/start');
    assert.ok(!('developerInstructions' in start.params), 'config/read timeout: leave the thread alone');
    ok('config/read timeout → thread still starts, no developerInstructions');
  }

  {
    const { adapter, outbound, responders } = createCapturingAdapter({ attachThread: false });
    responders.set('thread/resume', () => ({ error: { code: -32602, message: 'thread not found' } }));
    responders.set('thread/start', () => ({ result: { thread: { id: 'p-fresh', model: 'fake-model' }, cwd: '/tmp/proj' } }));
    await adapter.startSession({ provider: 'codex', threadId: 't1', cwd: '/tmp/proj', prompt: '', resumeSessionId: 'p-dead' });
    assert.match(outbound.find((m) => m.method === 'thread/start').params.developerInstructions, /design_guide/);
    ok('resume fallback to a fresh thread carries the canvas note');
  }

  {
    const outbound = await startThread(undefined, { workflowReadOnly: true });
    assert.ok(!outbound.some((m) => m.method === 'config/read'));
    assert.ok(!('developerInstructions' in outbound.find((m) => m.method === 'thread/start').params));
    ok('read-only workflow threads get no canvas note');
  }

  {
    const { manager, outbound, responders } = createCapturingManager();
    responders.set('thread/resume', () => ({ result: { thread: { id: 'p-resumed', model: 'fake-model' }, cwd: '/tmp/proj' } }));
    await manager.createSession('t1', '/tmp/proj', 'p-resumed', {});
    assert.ok(!('developerInstructions' in outbound.find((m) => m.method === 'thread/resume').params));
    assert.ok(!outbound.some((m) => m.method === 'config/read'), 'resume does not read config for a note it cannot add');
    ok('resume keeps the rollout\'s developer message (no parameter)');
  }
}

// ── Slow thread start ─────────────────────────────────────────────────────
// codex sets up MCP servers, plugins and its own state before it answers
// thread/start or thread/resume; that has taken far longer than an ordinary
// request, so those two calls get their own limit.
async function testSlowThreadStart() {
  console.log('Slow thread start');
  const REQUEST_LIMIT_MS = Number(process.env.AEGIS_CODEX_REQUEST_TIMEOUT_MS);
  const answerLate = (manager, result) => (message) => {
    setTimeout(
      () => manager.handleStdoutLine(JSON.stringify({ jsonrpc: '2.0', id: message.id, result })),
      REQUEST_LIMIT_MS + 500
    );
    return undefined;
  };

  {
    const { manager, responders } = createCapturingManager();
    responders.set('thread/start', answerLate(manager, { thread: { id: 'p-slow', model: 'fake-model' }, cwd: '/tmp/proj' }));
    const started = Date.now();
    const session = await manager.createSession('slow-start', '/tmp/proj', undefined, {});
    assert.equal(session.providerThreadId, 'p-slow');
    assert.ok(Date.now() - started > REQUEST_LIMIT_MS, 'the answer came after the ordinary request limit');
    ok('thread/start answered after the request limit still starts the thread');
  }

  {
    const { manager, outbound, responders } = createCapturingManager();
    responders.set('thread/resume', answerLate(manager, { thread: { id: 'p-saved', model: 'fake-model' }, cwd: '/tmp/proj' }));
    responders.set('thread/start', () => ({ result: { thread: { id: 'p-fresh', model: 'fake-model' }, cwd: '/tmp/proj' } }));
    const session = await manager.createSession('slow-resume', '/tmp/proj', 'p-saved', {});
    assert.equal(session.providerThreadId, 'p-saved', 'a slow resume keeps the saved thread');
    assert.equal(session.resumeFallback, undefined);
    assert.ok(!outbound.some((m) => m.method === 'thread/start'), 'no fresh thread after a slow resume');
    ok('thread/resume answered after the request limit keeps the saved thread');
  }

  {
    const { manager, responders } = createCapturingManager();
    responders.set('thread/start', () => undefined);
    const started = Date.now();
    await assert.rejects(
      manager.createSession('never-starts', '/tmp/proj', undefined, {}),
      (error) => error instanceof CodexRpcTransportError && error.message === 'Timed out waiting for thread/start'
    );
    assert.ok(Date.now() - started >= Number(process.env.AEGIS_CODEX_THREAD_START_TIMEOUT_MS) - 50);
    ok('thread/start that never answers still times out, at the thread-start limit');
  }
}

async function main() {
  await testTurnTerminals();
  await testAutoPermissionMode();
  await testServiceTier();
  await testDesignCanvasInstructions();
  await testSlowThreadStart();
  await testMcpStatus();
  await testResume();
  await testTwoPhaseStop();
  await testApprovalRouting();
  testRichToolOutput();
  await testImageGeneration();
  await testComputerUseGrants();
  await testComputerUseLease();
  await testProcessLifecycle();
  await testSlashCommands();
  await testEffortOpenVocabulary();
  testSourcePins();
  testToolOutputStreaming();
  await testChatgptAuthTokensRefresh();
  await testMcpRuntimeSurface();
  console.log(`\nverify:codex-app-server OK (${passed} checks)`);
  process.exit(0);
}

main().catch((error) => {
  console.error('\nverify:codex-app-server FAILED');
  console.error(error);
  process.exit(1);
});
