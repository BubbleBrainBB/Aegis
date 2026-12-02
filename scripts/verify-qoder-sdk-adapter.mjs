#!/usr/bin/env node
// Runtime verification for the Qoder SDK adapter (docs/qoder-sdk-adapter-plan.md).
//   Wiring asserts — every registration point from the plan's checklist.
//   L1 in-process — drive the compiled adapter with an injected fake SDK
//      (setQoderSdkForTests seam; no qodercli process, no network).
// Requires `npm run transpile:electron` to have produced dist-electron.

import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const read = (p) => readFileSync(p, 'utf8');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(predicate, timeoutMs = 4000, label = 'condition') {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = predicate();
    if (value) return value;
    await sleep(15);
  }
  throw new Error(`timed out waiting for ${label}`);
}

let passed = 0;
function ok(label) {
  passed += 1;
  console.log(`  ✓ ${label}`);
}

// ═══════════════════════════ wiring asserts ════════════════════════════════

console.log('Wiring:');

const providerTypes = read('src/electron/libs/provider/types.ts');
const sharedTypes = read('src/shared/types.ts');
assert.ok(
  providerTypes.includes("'qoder'") && providerTypes.includes('qoderPermissionMode'),
  'provider/types.ts must include qoder kind + qoderPermissionMode input fields'
);
assert.ok(
  /AgentProvider =[^;]*'qoder'/.test(sharedTypes) &&
    sharedTypes.includes('QoderPermissionMode') &&
    sharedTypes.includes('QoderModelConfig') &&
    sharedTypes.includes("'qoder_local'"),
  'shared/types.ts must include qoder provider, permission mode, model config, and source'
);
ok('provider + shared type unions');

assert.ok(
  read('src/electron/libs/provider/service.ts').includes("|| provider === 'qoder'"),
  'service.isProviderKind must accept qoder'
);
const agentLoop = read('src/electron/libs/agent-loop.ts');
assert.ok(
  agentLoop.includes('QoderSdkAdapter') && agentLoop.includes('service.registerAdapter(new QoderSdkAdapter())'),
  'agent-loop must register the Qoder SDK adapter'
);
ok('service + agent-loop registration');

const sessionStore = read('src/electron/libs/session-store.ts');
assert.ok(
  sessionStore.includes('qoder_session_id TEXT') &&
    sessionStore.includes("ensureColumn('sessions', 'qoder_session_id', 'TEXT')") &&
    sessionStore.includes('updateQoderSessionId') &&
    sessionStore.includes('setQoderSessionId') &&
    sessionStore.includes("'qoder_local'"),
  'session-store must persist qoder session ids and source origin'
);
const electronTypes = read('src/electron/types.ts');
assert.ok(
  electronTypes.includes('qoder_session_id') && electronTypes.includes('qoderPermissionMode'),
  'electron/types.ts SessionRow + RunnerOptions must include qoder fields'
);
ok('session-store + SessionRow persistence');

const ipcHandlers = read('src/electron/ipc-handlers.ts');
assert.ok(
  ipcHandlers.includes("if (provider === 'qoder') return 'Qoder'") &&
    ipcHandlers.includes("'qoder_local'") &&
    ipcHandlers.includes('sessions.updateQoderSessionId') &&
    ipcHandlers.includes('session.qoder_session_id') &&
    ipcHandlers.includes('normalizeQoderPermissionMode') &&
    ipcHandlers.includes("nextProvider === 'qoder'") &&
    ipcHandlers.includes('get-qoder-model-config'),
  'ipc-handlers must label, source, persist, resume, normalize, and serve qoder'
);
assert.ok(
  read('src/electron/preload.cts').includes('get-qoder-model-config') &&
    read('src/types.d.ts').includes('getQoderModelConfig') &&
    read('src/ui/types.ts').includes('QoderModelConfig'),
  'preload → types.d.ts → ui/types bridge must expose getQoderModelConfig'
);
assert.ok(
  read('src/electron/libs/agent-runtime-directory.ts').includes('probeQoder'),
  'agent-runtime-directory must probe qoder'
);
ok('ipc + bridge + runtime probe');

const providerUtils = read('src/ui/utils/provider.ts') + read('src/ui/utils/provider-catalog.ts');
assert.ok(providerUtils.includes("{ id: 'qoder', label: 'Qoder' }"), 'ui provider list must include qoder');
assert.ok(
  read('src/ui/components/ProviderPicker.tsx').includes('QoderLogo') &&
    existsSync('src/ui/components/QoderLogo.tsx') &&
    existsSync('src/ui/assets/qoder.svg'),
  'ProviderPicker must render the qoder logo'
);
assert.ok(
  // Onboarding draws agent marks through the shared AgentProviderLogo.
  read('src/ui/components/onboarding/AgentOnboardingView.tsx').includes('AgentProviderLogo') &&
    /qoder: qoderLogo/.test(read('src/ui/components/AgentProviderLogo.tsx')),
  'onboarding logos must include qoder'
);
assert.ok(
  read('src/ui/hooks/useAgentReadiness.ts').includes("'qoder'"),
  'useAgentReadiness order must include qoder'
);
const composerSelection = read('src/ui/hooks/useComposerAgentSelection.ts');
assert.ok(
  composerSelection.includes('useQoderModelConfig') &&
    composerSelection.includes('buildQoderModelOptions') &&
    composerSelection.includes('resolveConfiguredQoderModel') &&
    composerSelection.includes('savePreferredQoderModel'),
  'useComposerAgentSelection must build/resolve/persist qoder models'
);
assert.ok(existsSync('src/ui/hooks/useQoderModelConfig.ts'), 'useQoderModelConfig hook must exist');
assert.ok(
  read('src/ui/components/PromptInput.tsx').includes('isQoderContextVisible'),
  'PromptInput must render the qoder context ring'
);
assert.ok(
  read('src/ui/components/settings/ClaudeUsageSettings.tsx').includes("'qoder'") &&
    read('src/ui/lib/wechatMarkdown.ts').includes("'qoder'") &&
    read('src/ui/components/ComposerAgentControls.tsx').includes('QoderLogo') &&
    read('src/ui/components/AgentModelPicker.tsx').includes('QoderLogo'),
  'usage settings / wechat export / composer controls / model picker must include qoder'
);
ok('ui registration');

assert.ok(
  read('electron-builder.json').includes('qoder-agent-sdk/dist/_bundled'),
  'electron-builder must exclude the SDK-bundled qodercli binary'
);
ok('packaging exclusion');

// ═══════════════════════════ L1: fake SDK harness ══════════════════════════

console.log('\nL1 (injected fake SDK):');

// A short start limit, so the slow-start checks below finish quickly. Set
// before the adapter loads, which reads it once.
const TEST_START_LIMIT_MS = 2_000;
process.env.AEGIS_QODER_START_TIMEOUT_MS = String(TEST_START_LIMIT_MS);
const { QoderSdkAdapter } = require('../dist-electron/electron/libs/provider/qoder-sdk-adapter.js');
const { setQoderSdkForTests } = require('../dist-electron/electron/libs/provider/qoder-sdk-loader.js');

function makeModelUsage(contextWindow = 200000) {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0,
    webSearchRequests: 0,
    costUSD: 0,
    contextWindow,
    maxOutputTokens: 0,
  };
}

function successResult(overrides = {}) {
  return {
    type: 'result',
    subtype: 'success',
    is_error: false,
    duration_ms: 5,
    total_cost_usd: 0,
    usage: { input_tokens: 0, output_tokens: 0, context_usage_ratio: 0.25 },
    modelUsage: { auto: makeModelUsage() },
    ...overrides,
  };
}

function makeFakeQuery(prompt, options, harness) {
  const state = {
    initSent: false,
    interrupted: false,
    closed: false,
    done: false,
    failWith: null,
    interruptCalls: 0,
    closeCalls: 0,
    setModelCalls: [],
    titleCalls: 0,
    sessionId: harness.sessionId ?? 'qoder-fake-session',
  };
  const outbox = [];
  let waiter = null;

  const push = (msg) => {
    if (state.done) return;
    if (waiter) {
      const pending = waiter;
      waiter = null;
      pending({ value: msg, done: false });
    } else {
      outbox.push(msg);
    }
  };
  const finish = () => {
    if (state.done) return;
    state.done = true;
    if (waiter) {
      const pending = waiter;
      waiter = null;
      pending({ value: undefined, done: true });
    }
  };

  const api = {
    state,
    push,
    finish,
    fail(error) {
      state.failWith = error;
      if (waiter) {
        const pending = waiter;
        waiter = null;
        pending(Promise.reject(error));
      }
    },
    options,
    interrupt: async () => {
      state.interruptCalls += 1;
      state.interrupted = true;
      push({
        type: 'result',
        subtype: 'error_during_execution',
        is_error: true,
        errors: ['Operation aborted'],
        usage: { context_usage_ratio: 0.1 },
        modelUsage: {},
      });
    },
    close: async () => {
      state.closeCalls += 1;
      state.closed = true;
      finish();
    },
    setModel: async (model) => {
      state.setModelCalls.push(model);
      // A test can decide what the CLI answers and when.
      if (harness.onSetModel) return harness.onSetModel(api, model);
      // P10: a re-init (same session id) follows a mid-session switch.
      push({ type: 'system', subtype: 'init', session_id: state.sessionId, model });
    },
    setPermissionMode: async () => {},
    initializationResult: async () =>
      harness.initResult ?? {
        models: [
          {
            value: 'auto',
            displayName: 'Auto',
            isDefault: true,
            isEnabled: true,
            isVl: true,
            defaultContextWindow: 180000,
            maxInputTokens: 180000,
            availableContextWindows: [180000],
          },
          { value: 'ultimate', displayName: 'Ultimate', isEnabled: true, isVl: true, defaultContextWindow: 200000 },
        ],
        skills: [
          { name: 'demo-skill', description: 'Demo skill', source: 'user' },
          { name: 'plug:skill', description: 'Plugin skill', source: 'plugin' },
        ],
        account: { subscriptionType: 'Pro' },
      },
    generateSessionTitle: async () => {
      state.titleCalls += 1;
      return harness.title ?? 'Fake Session Title';
    },
    [Symbol.asyncIterator]() {
      return {
        next() {
          if (state.failWith) {
            const error = state.failWith;
            state.failWith = null;
            return Promise.reject(error);
          }
          if (outbox.length > 0) return Promise.resolve({ value: outbox.shift(), done: false });
          if (state.done) return Promise.resolve({ value: undefined, done: true });
          return new Promise((resolve) => {
            waiter = resolve;
          });
        },
      };
    },
  };

  const pushInit = () => {
    if (state.initSent || harness.neverInit) return;
    state.initSent = true;
    const send = () =>
      push({
        type: 'system',
        subtype: 'init',
        session_id: state.sessionId,
        model: harness.model ?? 'auto',
        permissionMode: options?.permissionMode ?? 'default',
      });
    // A slow CLI start (sign-in, MCP servers, model list) sends it late.
    if (harness.initDelayMs) setTimeout(send, harness.initDelayMs);
    else send();
  };
  // The real CLI emits system.init right after spawn, BEFORE any user
  // message — the adapter awaits it prior to dispatching the first turn.
  queueMicrotask(pushInit);

  const startTurn = async () => {
    pushInit();
    await harness.onTurn(api);
  };

  (async () => {
    if (typeof prompt === 'string') {
      if (prompt.trim()) await startTurn();
      finish();
      return;
    }
    for await (const msg of prompt) {
      void msg;
      await startTurn();
      if (state.closed) break;
    }
    finish();
  })().catch(() => finish());

  return api;
}

function makeHarness(overrides = {}) {
  const harness = {
    queries: [],
    onTurn:
      overrides.onTurn ??
      (async (q) => {
        q.push({
          type: 'assistant',
          message: { role: 'assistant', content: [{ type: 'text', text: 'fake reply' }] },
          parent_tool_use_id: null,
        });
        q.push(successResult());
      }),
    ...overrides,
  };
  const sdk = {
    query: ({ prompt, options }) => {
      const q = makeFakeQuery(prompt, options, harness);
      harness.queries.push(q);
      return q;
    },
    qodercliAuth: () => ({ type: 'qodercli' }),
    forkSession: async (sessionId) => ({ sessionId: `${sessionId}-fork` }),
  };
  return { harness, sdk };
}

function collectEvents(adapter) {
  const events = [];
  adapter.events.on('event', (event) => events.push(event));
  return events;
}
const resultEvents = (events) =>
  events.filter((event) => event.type === 'message' && event.message.type === 'result');
const messageEvents = (events) => events.filter((event) => event.type === 'message');

// ── L1-1: start, init, catalog, turn translation ────────────────────────────
{
  const { harness, sdk } = makeHarness({
    onTurn: async (q) => {
      // message_start must be filtered; only text/thinking deltas pass.
      q.push({ type: 'stream_event', event: { type: 'message_start' } });
      q.push({
        type: 'stream_event',
        event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hel' } },
        parent_tool_use_id: null,
      });
      // Subagent assistant: parent mapping must survive.
      q.push({
        type: 'assistant',
        message: { role: 'assistant', content: [{ type: 'text', text: 'sub' }] },
        parent_tool_use_id: 'task-1',
      });
      // Replay echoes must be dropped; tool_result user messages pass.
      q.push({ type: 'user', message: { role: 'user', content: 'echo' }, parent_tool_use_id: null, isReplay: true });
      q.push({
        type: 'user',
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu-1', content: 'ok' }] },
        parent_tool_use_id: null,
      });
      q.push(successResult());
    },
  });
  setQoderSdkForTests(sdk);
  const adapter = new QoderSdkAdapter();
  const events = collectEvents(adapter);
  await adapter.startSession({ provider: 'qoder', threadId: 't1', cwd: '/tmp', prompt: 'hello' });

  await waitFor(() => events.some((event) => event.type === 'system_init'), 4000, 'system_init');
  assert.equal(events.find((event) => event.type === 'system_init')?.sessionId, 'qoder-fake-session');
  await waitFor(() => resultEvents(events).length === 1, 4000, 'one result');
  ok('startSession emits system_init and exactly one result');

  await waitFor(() => adapter.getModelCatalog()?.models?.length >= 2, 4000, 'model catalog');
  assert.equal(adapter.getModelCatalog()?.defaultModel, 'auto');
  ok('model catalog populated from initializationResult');

  // Skill discovery: {name, description, source} entries become descriptors
  // with virtual qoder:// paths; the second call hits the process cache.
  const skillsLive = await adapter.listSkills({ provider: 'qoder', cwd: '/tmp', forceReload: true });
  assert.equal(skillsLive.skills.length, 2);
  assert.equal(skillsLive.skills[0].name, 'demo-skill');
  assert.equal(skillsLive.skills[0].path, 'qoder://skill/demo-skill');
  assert.equal(skillsLive.skills[0].scope, 'user');
  assert.equal(skillsLive.skills[1].scope, 'plugin');
  const skillsCached = await adapter.listSkills({ provider: 'qoder', cwd: '/tmp' });
  assert.equal(skillsCached.cached, true);
  ok('listSkills serves the initializationResult skill catalog (live + cached)');

  const messages = messageEvents(events).map((event) => event.message);
  const streamEvents = messages.filter((message) => message.type === 'stream_event');
  assert.equal(streamEvents.length, 1, 'message_start must be filtered out');
  assert.equal(streamEvents[0].event?.type, 'content_block_delta');
  const subAssistant = messages.find(
    (message) => message.type === 'assistant' && message.parentToolUseId === 'task-1'
  );
  assert.ok(subAssistant, 'parent_tool_use_id must map to parentToolUseId');
  const userMessages = messages.filter((message) => message.type === 'user');
  assert.equal(userMessages.length, 1, 'isReplay echo must be dropped');
  assert.equal(userMessages[0].message?.content?.[0]?.type, 'tool_result');
  const result = resultEvents(events)[0].message;
  assert.equal(result.subtype, 'success');
  assert.deepEqual(result.modelUsage?.auto?.contextWindow, 200000, 'modelUsage passthrough');
  ok('translation: stream narrowing, replay drop, parent mapping, modelUsage');
}

// ── L1-2: multi-turn, one result per turn ───────────────────────────────────
{
  const { sdk } = makeHarness({});
  setQoderSdkForTests(sdk);
  const adapter = new QoderSdkAdapter();
  const events = collectEvents(adapter);
  await adapter.startSession({ provider: 'qoder', threadId: 't2', cwd: '/tmp', prompt: 'one' });
  await waitFor(() => resultEvents(events).length === 1, 4000, 'turn 1 result');
  await adapter.sendTurn({ threadId: 't2', prompt: 'two' });
  await waitFor(() => resultEvents(events).length === 2, 4000, 'turn 2 result');
  assert.ok(adapter.hasSession('t2'));
  ok('same-Query multi-turn: exactly one result per turn (P9)');
}

// ── L1-3: permissions — request, allow, deny default message, dismiss ───────
{
  const { sdk } = makeHarness({
    onTurn: async (q) => {
      const decision = await q.options.canUseTool(
        'Bash',
        { command: 'rm -rf /tmp/qoder-fake', run_in_background: true },
        {
          toolUseID: 'tool-1',
          signal: new AbortController().signal,
          suggestions: [{ type: 'addRules', rules: [{ toolName: 'Bash' }], behavior: 'allow', destination: 'session' }],
        }
      );
      assert.equal(decision?.behavior, 'allow');
      q.push({
        type: 'user',
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tool-1', content: 'done' }] },
        parent_tool_use_id: null,
      });
      q.push(successResult());
    },
  });
  setQoderSdkForTests(sdk);
  const adapter = new QoderSdkAdapter();
  const events = collectEvents(adapter);
  await adapter.startSession({ provider: 'qoder', threadId: 't3', cwd: '/tmp', prompt: 'run it' });
  await waitFor(() => events.some((event) => event.type === 'permission_request'), 4000, 'permission_request');
  const request = events.find((event) => event.type === 'permission_request');
  assert.equal(request.requestId, 'tool-1');
  assert.equal(request.toolName, 'Bash');
  // The tool's own arguments reach the host unchanged: the workflow policy,
  // the canvas auto-approval, the phone and Feishu all read them. What the
  // permission card shows travels apart, as display-only hints.
  assert.deepEqual(request.input, { command: 'rm -rf /tmp/qoder-fake', run_in_background: true }, 'raw tool arguments');
  const { requestsBackgroundExecution } = require('../dist-electron/electron/libs/workflow/session-hooks.js');
  assert.equal(requestsBackgroundExecution(request.input), true, 'the workflow policy still sees run_in_background');
  assert.equal(request.card?.rememberScope, 'Allows Bash, in this task', 'card hints carry the scope');
  await adapter.respondToRequest('t3', 'tool-1', { behavior: 'allow' });
  await waitFor(() => resultEvents(events).length === 1, 4000, 'result after allow');
  ok('canUseTool → permission_request → allow resolves the turn (P6c)');

  // deny: the SDK requires a message — the adapter must supply a default.
  const denyHarness = makeHarness({
    onTurn: async (q) => {
      const decision = await q.options
        .canUseTool('Bash', { command: 'rm -rf /' }, { toolUseID: 'tool-2', signal: new AbortController().signal })
        .catch((error) => ({ behavior: 'error', message: String(error) }));
      assert.equal(decision?.behavior, 'deny');
      assert.ok(typeof decision?.message === 'string' && decision.message.length > 0, 'deny message required');
      q.push(successResult());
    },
  });
  setQoderSdkForTests(denyHarness.sdk);
  const adapter2 = new QoderSdkAdapter();
  const events2 = collectEvents(adapter2);
  await adapter2.startSession({ provider: 'qoder', threadId: 't3b', cwd: '/tmp', prompt: 'run it' });
  await waitFor(() => events2.some((event) => event.type === 'permission_request'), 4000, 'permission_request (deny)');
  await adapter2.respondToRequest('t3b', 'tool-2', { behavior: 'deny' });
  await waitFor(() => resultEvents(events2).length === 1, 4000, 'result after deny');
  ok('deny without message gets a default message');
}

// Context ring: the result carries a ratio, and the window comes from the
// model catalog. qodercli 1.1.8x names the session's model as the picker shows
// it and reports a 0 window in modelUsage, so the catalog entry has to be
// found by display name as well as by id.
{
  for (const [label, initModel] of [['display name', 'Auto'], ['id', 'auto']]) {
    const { harness, sdk } = makeHarness({
      model: initModel,
      onTurn: async (q) => q.push(successResult({ modelUsage: { auto: makeModelUsage(0) } })),
    });
    setQoderSdkForTests(sdk);
    const adapter = new QoderSdkAdapter();
    const events = collectEvents(adapter);
    await adapter.startSession({ provider: 'qoder', threadId: `ring-${initModel}`, cwd: '/tmp', prompt: 'go', model: 'auto' });
    await waitFor(() => adapter.getModelCatalog()?.models?.length >= 2, 4000, 'model catalog');
    await adapter.sendTurn({ threadId: `ring-${initModel}`, prompt: 'again', model: 'auto' });
    await waitFor(() => resultEvents(events).length === 2, 4000, `second result (${label})`);
    const usage = resultEvents(events)[1].message.usage;
    assert.equal(usage.context_window, 180000, `window from the catalog when the session names its model by ${label}`);
    assert.equal(usage.total_tokens, 45000, `ratio x window (${label})`);
    // Outside the adapter the model goes by its id, which is what the picker
    // selects and what the ring matches a result against.
    assert.equal(resultEvents(events)[1].message.model, 'auto', `the result names the model by id (${label})`);
    // And a turn sent with that id does not switch models: no setModel, no re-init.
    assert.equal(harness.queries[0].state.setModelCalls.length, 0, `no model switch before the second turn (${label})`);
  }
  ok('context ring: window found by model id or display name; results and the switch check go by id');
}

// A name is not always enough to say which model the CLI means. The id the
// session was started with settles it; with no such id only a name that fits
// exactly one model is resolved, and an ambiguous one is kept as it came.
{
  const run = async (threadId, { catalog, requested, reported }) => {
    const { harness, sdk } = makeHarness({
      model: reported,
      initResult: { models: catalog, skills: [], account: { subscriptionType: 'Pro' } },
      onTurn: async (q) => q.push(successResult({ modelUsage: {} })),
    });
    setQoderSdkForTests(sdk);
    const adapter = new QoderSdkAdapter();
    const events = collectEvents(adapter);
    await adapter.startSession({ provider: 'qoder', threadId, cwd: '/tmp', prompt: 'go', ...(requested ? { model: requested } : {}) });
    // The catalog arrives after the first init: the second turn is read with it.
    await waitFor(() => adapter.getModelCatalog()?.models?.length === catalog.length, 4000, 'model catalog');
    await adapter.sendTurn({ threadId, prompt: 'again', ...(requested ? { model: requested } : {}) });
    await waitFor(() => resultEvents(events).length === 2, 4000, `second result (${threadId})`);
    const result = resultEvents(events)[1].message;
    return { model: result.model, window: result.usage.context_window, switches: harness.queries[0].state.setModelCalls.length };
  };
  const model = (value, displayName, defaultContextWindow) => ({ value, displayName, isEnabled: true, defaultContextWindow });

  // Two models share a display name: the one the session was started with is kept.
  const shared = [model('a', 'Shared', 100000), model('b', 'Shared', 300000)];
  assert.deepEqual(await run('same-name-b', { catalog: shared, requested: 'b', reported: 'Shared' }), { model: 'b', window: 300000, switches: 0 });
  assert.deepEqual(await run('same-name-a', { catalog: shared, requested: 'a', reported: 'Shared' }), { model: 'a', window: 100000, switches: 0 });
  // With no id to go by, a shared name is not resolved: kept as it came, no window guessed.
  assert.deepEqual(await run('same-name-none', { catalog: shared, reported: 'Shared' }), { model: 'Shared', window: null, switches: 0 });

  // One model's display name is another's id.
  const crossed = [model('a', 'b', 100000), model('b', 'Bee', 300000)];
  assert.deepEqual(await run('crossed-a', { catalog: crossed, requested: 'a', reported: 'b' }), { model: 'a', window: 100000, switches: 0 });
  assert.deepEqual(await run('crossed-b', { catalog: crossed, requested: 'b', reported: 'Bee' }), { model: 'b', window: 300000, switches: 0 });

  // No model requested: the CLI's name for its default is read once the catalog is there.
  const plain = [model('auto', 'Auto', 180000), model('fast', 'Fast', 200000)];
  assert.deepEqual(await run('default-name', { catalog: plain, reported: 'Auto' }), { model: 'auto', window: 180000, switches: 0 });
  // The CLI says it runs another model than the one asked for: its unique name
  // is believed, so the next turn sees the difference and asks for its model again.
  assert.deepEqual(await run('other-model', { catalog: plain, requested: 'fast', reported: 'Auto' }), { model: 'fast', window: 200000, switches: 1 });
  // A model the catalog does not hold is kept as the CLI named it.
  assert.deepEqual(await run('unknown', { catalog: plain, reported: 'Mystery' }), { model: 'Mystery', window: null, switches: 0 });

  // A task saved under the picker's name, started before the catalog is
  // there: the name is all there is at first, and becomes the id with the catalog.
  assert.deepEqual(await run('started-by-name', { catalog: plain, requested: 'Auto', reported: 'Auto' }), { model: 'auto', window: 180000, switches: 0 });

  // No catalog at all (it came back empty, or never loaded): the CLI's name
  // cannot be checked against the model that was asked for, so that model is
  // not taken as confirmed, and the next turn asks for it again.
  assert.deepEqual(await run('no-catalog', { catalog: [], requested: 'fast', reported: 'Auto' }), { model: 'fast', window: null, switches: 1 });

  const modelOf = (adapter, threadId) => adapter.listSessions().find((session) => session.threadId === threadId)?.model;
  const reinit = (q, name) => q.push({ type: 'system', subtype: 'init', session_id: q.state.sessionId, model: name });

  // A catalog that changes later does not move a model that was already told:
  // `b` was confirmed while two models shared its name, and stays `b` when
  // only the other one is left.
  {
    const { harness, sdk } = makeHarness({
      model: 'Shared',
      initResult: { models: shared, skills: [], account: { subscriptionType: 'Pro' } },
      onTurn: async (q) => q.push(successResult({ modelUsage: {} })),
    });
    setQoderSdkForTests(sdk);
    const adapter = new QoderSdkAdapter();
    const events = collectEvents(adapter);
    await adapter.startSession({ provider: 'qoder', threadId: 'catalog-shrinks', cwd: '/tmp', prompt: 'go', model: 'b' });
    await waitFor(() => modelOf(adapter, 'catalog-shrinks') === 'b', 4000, 'b confirmed');
    // Another task starts and the catalog is read again: this session gets no new init.
    harness.initResult = { models: [shared[0]], skills: [], account: { subscriptionType: 'Pro' } };
    harness.sessionId = 'qoder-fake-session-other';
    await adapter.startSession({ provider: 'qoder', threadId: 'catalog-other', cwd: '/tmp', prompt: 'go', model: 'a' });
    await waitFor(() => adapter.getModelCatalog()?.models?.length === 1, 4000, 'smaller catalog');
    assert.equal(modelOf(adapter, 'catalog-shrinks'), 'b', 'an old name does not move the session to the model that is left');
    const mine = () => resultEvents(events).filter((event) => event.threadId === 'catalog-shrinks');
    await adapter.sendTurn({ threadId: 'catalog-shrinks', prompt: 'again', model: 'b' });
    await waitFor(() => mine().length === 2, 4000, 'second result after the catalog changed');
    assert.equal(mine()[1].message.model, 'b');
    assert.equal(harness.queries[0].state.setModelCalls.length, 0, 'and no switch back to b is needed');
  }

  // A switch and the CLI's re-init can come in either order. The CLI's answer
  // to the switch is kept whichever comes first.
  for (const order of ['re-init first', 'switch first']) {
    const threadId = `switch-${order}`;
    const { sdk } = makeHarness({
      model: 'Auto',
      initResult: { models: plain, skills: [], account: { subscriptionType: 'Pro' } },
      onTurn: async (q) => q.push(successResult({ modelUsage: {} })),
      // Asked for `fast`, the CLI says it is still on Auto.
      onSetModel: async (q) => {
        if (order === 're-init first') {
          reinit(q, 'Auto');
          await sleep(80);
        } else {
          setTimeout(() => reinit(q, 'Auto'), 80);
        }
      },
    });
    setQoderSdkForTests(sdk);
    const adapter = new QoderSdkAdapter();
    const events = collectEvents(adapter);
    await adapter.startSession({ provider: 'qoder', threadId, cwd: '/tmp', prompt: 'go', model: 'auto' });
    await waitFor(() => resultEvents(events).length === 1 && adapter.getModelCatalog()?.models?.length === 2, 4000, 'first turn');
    await adapter.setModel(threadId, 'fast');
    if (order === 'switch first') assert.equal(modelOf(adapter, threadId), 'fast', 'asked for, until the CLI names the model');
    await waitFor(() => modelOf(adapter, threadId) === 'auto', 4000, `the CLI's answer stands (${order})`);
    await sleep(120);
    assert.equal(modelOf(adapter, threadId), 'auto', `and is not overwritten afterwards (${order})`);
  }

  // A cold one-shot answers with the id it asked for, also when it was given the picker's name.
  {
    const { sdk } = makeHarness({ initResult: { models: plain, skills: [], account: { subscriptionType: 'Pro' } } });
    setQoderSdkForTests(sdk);
    const adapter = new QoderSdkAdapter();
    const warm = collectEvents(adapter);
    await adapter.startSession({ provider: 'qoder', threadId: 'warm', cwd: '/tmp', prompt: 'go' });
    await waitFor(() => resultEvents(warm).length === 1 && adapter.getModelCatalog()?.models?.length === 2, 4000, 'catalog for the one-shot');
    const shot = await adapter.runOneShot({ provider: 'qoder', cwd: '/tmp', prompt: 'title', model: 'Fast' });
    assert.equal(shot.model, 'fast');
  }
  ok('model identity: the started id settles an ambiguous name; a shared or unknown name is not guessed; no catalog, a changed catalog and a pending switch keep the right model');
}

// Credits: the only spend Qoder reports, as running totals for its session.
// The result keeps them as reported, with the session they count for.
{
  const { harness, sdk } = makeHarness({
    onTurn: async (q) =>
      q.push(successResult({
        total_credits: 1.25,
        modelUsage: { auto: { ...makeModelUsage(), credits: 1 }, fast: { ...makeModelUsage(), credits: 0.25 }, '<synthetic>': makeModelUsage() },
      })),
  });
  setQoderSdkForTests(sdk);
  const adapter = new QoderSdkAdapter();
  const events = collectEvents(adapter);
  const session = await adapter.startSession({ provider: 'qoder', threadId: 'credits-1', cwd: '/tmp', prompt: 'go' });
  await waitFor(() => resultEvents(events).length === 1, 4000, 'result with credits');
  const credits = resultEvents(events)[0].message.qoderCredits;
  assert.equal(credits.sessionId, session.providerSessionId);
  assert.equal(credits.sessionId, harness.queries[0].state.sessionId);
  assert.equal(credits.total, 1.25);
  assert.equal(Object.values(credits.byModel).reduce((sum, value) => sum + value, 0), 1.25, 'a model with no credits is left out');
  assert.equal(Object.keys(credits.byModel).length, 2);
  assert.ok(Object.keys(credits.byModel).includes(credits.model), 'the turn model is named as the totals name models: ' + credits.model);

  // A CLI that reports no total (before 1.1.8x) leaves the result without the field.
  const plain = makeHarness({ onTurn: async (q) => q.push(successResult()) });
  setQoderSdkForTests(plain.sdk);
  const plainAdapter = new QoderSdkAdapter();
  const plainEvents = collectEvents(plainAdapter);
  await plainAdapter.startSession({ provider: 'qoder', threadId: 'credits-2', cwd: '/tmp', prompt: 'go' });
  await waitFor(() => resultEvents(plainEvents).length === 1, 4000, 'result without credits');
  assert.equal(resultEvents(plainEvents)[0].message.qoderCredits, undefined);
  ok('credits: running totals kept on the result with their Qoder session');
}

// Permission modes: the daemon the SDK runs on since 1.0.5x takes default,
// acceptEdits, auto, bypassPermissions and yolo, and throws on plan and dontAsk.
{
  const started = async (threadId, qoderPermissionMode, onTurn = async (q) => q.push(successResult())) => {
    const { harness, sdk } = makeHarness({ onTurn });
    setQoderSdkForTests(sdk);
    const adapter = new QoderSdkAdapter();
    const events = collectEvents(adapter);
    await adapter.startSession({ provider: 'qoder', threadId, cwd: '/tmp', prompt: 'go', qoderPermissionMode });
    await waitFor(() => resultEvents(events).length === 1, 4000, `result in ${qoderPermissionMode ?? 'no'} mode`);
    return { options: harness.queries[0].options, events };
  };

  for (const mode of ['default', 'acceptEdits', 'auto', 'bypassPermissions', 'yolo']) {
    const { options } = await started(`mode-${mode}`, mode);
    assert.equal(options.permissionMode, mode, `${mode} passes through`);
    assert.equal(options.planMode, undefined);
  }
  const unset = await started('mode-unset', undefined);
  assert.equal(unset.options.permissionMode, undefined);
  assert.equal(unset.options.planMode, undefined);

  // Plan is its own switch.
  const plan = await started('mode-plan', 'plan');
  assert.equal(plan.options.planMode, true);
  assert.equal(plan.options.permissionMode, undefined, 'plan must not reach permissionMode');

  // Don't Ask: default mode with every ask denied, and no card for the user.
  let decision;
  const dontAsk = await started('mode-dontAsk', 'dontAsk', async (q) => {
    decision = await q.options.canUseTool('Bash', { command: 'rm -rf /' }, { toolUseID: 'tool-da', signal: new AbortController().signal });
    q.push(successResult());
  });
  assert.equal(dontAsk.options.permissionMode, 'default');
  assert.equal(dontAsk.options.planMode, undefined);
  assert.equal(decision.behavior, 'deny');
  assert.match(decision.message, /Don't Ask/);
  assert.equal(dontAsk.events.some((event) => event.type === 'permission_request'), false, "Don't Ask raises no approval card");
  ok("permission modes: plan → planMode, dontAsk → default + denied asks, the rest pass through");
}

// ── L1-4: stop mid-turn — interrupt → abort result → single stopped result ──
{
  const { harness, sdk } = makeHarness({
    onTurn: async (q) => {
      q.push({
        type: 'assistant',
        message: { role: 'assistant', content: [{ type: 'text', text: 'working…' }] },
        parent_tool_use_id: null,
      });
      // Park the turn until interrupt() lands the abort result (P9b shape).
      const deadline = Date.now() + 4000;
      while (!q.state.interrupted && Date.now() < deadline) {
        await sleep(10);
      }
    },
  });
  setQoderSdkForTests(sdk);
  const adapter = new QoderSdkAdapter();
  const events = collectEvents(adapter);
  await adapter.startSession({ provider: 'qoder', threadId: 't4', cwd: '/tmp', prompt: 'long task' });
  await waitFor(() => messageEvents(events).some((event) => event.message.type === 'assistant'), 4000, 'turn started');
  await adapter.stopSession('t4');
  assert.equal(harness.queries[0].state.interruptCalls, 1, 'stopSession must interrupt the query');
  assert.equal(harness.queries[0].state.closeCalls, 1, 'stopSession must close the query (no process leak)');
  assert.equal(resultEvents(events).length, 1, 'exactly one result for the stopped turn');
  assert.equal(resultEvents(events)[0].message.subtype, 'stopped');
  assert.equal(adapter.hasSession('t4'), false, 'stopSession releases the binding');
  ok('stopSession: interrupt → abort result → stopped, binding released (B1 lifecycle)');
}

// ── L1-5: crash synthesis — iterator throw yields one error result ──────────
{
  const { sdk } = makeHarness({
    onTurn: async (q) => {
      q.push({
        type: 'assistant',
        message: { role: 'assistant', content: [{ type: 'text', text: 'before crash' }] },
        parent_tool_use_id: null,
      });
      q.fail(new Error('Qoder CLI process exited with code 1'));
      await sleep(30);
    },
  });
  setQoderSdkForTests(sdk);
  const adapter = new QoderSdkAdapter();
  const events = collectEvents(adapter);
  await adapter.startSession({ provider: 'qoder', threadId: 't5', cwd: '/tmp', prompt: 'boom' });
  await waitFor(() => resultEvents(events).length === 1, 4000, 'synthesized error result');
  assert.equal(resultEvents(events)[0].message.subtype, 'error');
  await waitFor(() => events.some((event) => event.type === 'error'), 4000, 'error event');
  assert.equal(adapter.hasSession('t5'), false, 'crash releases the binding for resume-rebuild');
  ok('turn-terminal invariant: crash synthesizes exactly one error result');
}

// ── L1-6: re-init tolerance + setModel ──────────────────────────────────────
{
  const { harness, sdk } = makeHarness({});
  setQoderSdkForTests(sdk);
  const adapter = new QoderSdkAdapter();
  const events = collectEvents(adapter);
  await adapter.startSession({ provider: 'qoder', threadId: 't6', cwd: '/tmp', prompt: 'hi' });
  await waitFor(() => resultEvents(events).length === 1, 4000, 'turn result');
  await adapter.setModel('t6', 'ultimate');
  await waitFor(() => harness.queries[0].state.setModelCalls.length === 1, 4000, 'setModel forwarded');
  await sleep(50); // let the re-init flow through the pump
  assert.equal(
    events.filter((event) => event.type === 'system_init').length,
    1,
    're-init after setModel must not re-emit system_init (P10)'
  );
  assert.equal(adapter.listSessions().find((session) => session.threadId === 't6')?.model, 'ultimate');
  ok('setModel: warm switch, re-init tolerated, model refreshed');
}

// ── L1-7: auth failure maps to login_required surface ───────────────────────
{
  const { sdk } = makeHarness({
    onTurn: async (q) => {
      q.push({
        type: 'result',
        subtype: 'error_during_execution',
        is_error: true,
        errors: ['No qodercli login found. Run "qodercli login" first.'],
        terminal_reason: 'auth_required',
        usage: {},
        modelUsage: {},
      });
    },
  });
  setQoderSdkForTests(sdk);
  const adapter = new QoderSdkAdapter();
  const events = collectEvents(adapter);
  await adapter.startSession({ provider: 'qoder', threadId: 't7', cwd: '/tmp', prompt: 'hi' });
  await waitFor(() => events.some((event) => event.type === 'error'), 4000, 'auth error event');
  const errorEvent = events.find((event) => event.type === 'error');
  assert.ok(/login/i.test(errorEvent.error?.message ?? ''), 'error must point at login');
  assert.equal(resultEvents(events).length, 1, 'auth failure still resolves the turn FIFO');
  ok('auth_required → login-required error surface (exit-41 baseline)');
}

// ── L1-8: fork, resume passthrough, runOneShot ──────────────────────────────
{
  const { harness, sdk } = makeHarness({});
  setQoderSdkForTests(sdk);
  const adapter = new QoderSdkAdapter();
  const forked = await adapter.forkThread({ cwd: '/tmp', providerThreadId: 'abc' });
  assert.equal(forked, 'abc-fork');
  ok('forkThread returns the new session id');

  const events = collectEvents(adapter);
  await adapter.startSession({ provider: 'qoder', threadId: 't8', cwd: '/tmp', prompt: 'continue', resumeSessionId: 'prev-id' });
  await waitFor(() => resultEvents(events).length === 1, 4000, 'resumed turn');
  assert.equal(harness.queries[0].options?.resume, 'prev-id', 'resumeSessionId must map to options.resume');
  assert.equal(harness.queries[0].options?.forkSession, undefined, 'plain resume must not fork');
  ok('resumeSessionId → options.resume');

  const oneShot = await adapter.runOneShot({ provider: 'qoder', threadId: 't8', cwd: '/tmp', prompt: 'title please' });
  assert.equal(oneShot.text, 'Fake Session Title');
  assert.equal(harness.queries[0].state.titleCalls, 1, 'live query generateSessionTitle preferred');
  ok('runOneShot reuses the live query for titles');

  const oneShotCold = await adapter.runOneShot({ provider: 'qoder', threadId: 't8-cold', cwd: '/tmp', prompt: 'title please' });
  assert.equal(oneShotCold.text, 'fake reply', 'cold path returns the one-shot turn text');
  ok('runOneShot cold path returns text');
}

// ── L1-9: disposeSession — quiet teardown for errored-runner retirement ─────
{
  const { harness, sdk } = makeHarness({});
  setQoderSdkForTests(sdk);
  const adapter = new QoderSdkAdapter();
  const events = collectEvents(adapter);
  await adapter.startSession({ provider: 'qoder', threadId: 'td1', cwd: '/tmp', prompt: 'hello' });
  await waitFor(() => resultEvents(events).length === 1, 4000, 'first result');

  const before = events.length;
  const disposed = adapter.disposeSession('td1');
  assert.equal(disposed, true, 'dispose of a live session must return true');
  assert.equal(adapter.hasSession('td1'), false, 'dispose must drop the session');
  await waitFor(() => harness.queries[0].state.closeCalls === 1, 4000, 'query closed');
  assert.equal(
    events.slice(before).filter((e) => e.type === 'status_change' || (e.type === 'message' && e.message.type === 'result')).length,
    0,
    'dispose must emit no status_change and no synthesized result'
  );
  assert.equal(adapter.disposeSession('td1'), false, 'second dispose is an idempotent no-op');
  assert.equal(adapter.disposeSession('unknown-thread'), false, 'unknown thread → false');
  ok('disposeSession: true once, quiet (no status/result), idempotent');

  // Defensive overwrite: a second startSession for the same thread disposes
  // the stale predecessor instead of orphaning its CLI process.
  await adapter.startSession({ provider: 'qoder', threadId: 'td2', cwd: '/tmp', prompt: 'one' });
  await waitFor(() => resultEvents(events).length >= 2, 4000, 'td2 result');
  const staleQuery = harness.queries.at(-1);
  await adapter.startSession({ provider: 'qoder', threadId: 'td2', cwd: '/tmp', prompt: 'two' });
  await waitFor(() => staleQuery.state.closeCalls === 1, 4000, 'stale query closed');
  assert.equal(adapter.hasSession('td2'), true, 'replacement session must survive the defensive dispose');
  ok('startSession disposes a same-thread predecessor (never orphan)');
}

// ── L1-10: dispose neutralizes the in-flight turn (no stale 'stopped' synth) ─
{
  const { harness, sdk } = makeHarness({
    onTurn: async () => {
      // Turn never terminates on its own — models the auth-expired shape
      // where an error event fires with no terminal result.
    },
  });
  setQoderSdkForTests(sdk);
  const adapter = new QoderSdkAdapter();
  const events = collectEvents(adapter);
  await adapter.startSession({ provider: 'qoder', threadId: 'td3', cwd: '/tmp', prompt: 'hang' });
  await waitFor(() => harness.queries.length === 1, 4000, 'query spawned');

  const before = events.length;
  assert.equal(adapter.disposeSession('td3'), true);
  // Closing the query ends the pump; handleIteratorEnded must NOT synthesize
  // a stale 'stopped' result because dispose neutralized the turn.
  harness.queries[0].finish();
  await sleep(80);
  assert.equal(
    events.slice(before).filter((e) => e.type === 'message' && e.message.type === 'result').length,
    0,
    'pump end after dispose must synthesize no result'
  );
  ok('dispose neutralizes the in-flight turn (settle paired, no stale synth)');
}

// ── L1-11: service.disposeSession — boolean-gated binding removal + fallback ─
{
  const { getProviderService } = require('../dist-electron/electron/libs/provider/service.js');
  const { sdk } = makeHarness({});
  setQoderSdkForTests(sdk);
  const service = getProviderService();
  const adapter = new QoderSdkAdapter();
  service.registerAdapter(adapter);
  await service.startSession({ provider: 'qoder', threadId: 'td4', cwd: '/tmp', prompt: 'hello' });
  await waitFor(() => adapter.hasSession('td4'), 4000, 'service session up');

  assert.equal(service.disposeSession('td4'), true, 'service dispose routes via the directory');
  assert.equal(adapter.hasSession('td4'), false);
  assert.equal(service.directory.getProvider('td4'), null, 'true dispose must drop the binding');

  // Binding-gone fallback: register a session, strip the binding (the
  // first-turn-failure shape), dispose must still find it via hasSession.
  await service.startSession({ provider: 'qoder', threadId: 'td5', cwd: '/tmp', prompt: 'hello' });
  await waitFor(() => adapter.hasSession('td5'), 4000, 'td5 up');
  service.directory.remove('td5');
  assert.equal(service.disposeSession('td5'), true, 'fallback scan must find the bindingless session');
  assert.equal(adapter.hasSession('td5'), false);

  assert.equal(service.disposeSession('never-existed'), false, 'unknown thread → false, no binding change');
  ok('service.disposeSession: directory route, hasSession fallback, boolean-gated binding removal');
}

// ── L1-12: detached probes run the machine CLI; catalog warm-up single-flights ─
{
  const { writeFileSync, chmodSync, mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join: joinPath } = await import('node:path');
  const fakeCliDir = mkdtempSync(joinPath(tmpdir(), 'qoder-cli-'));
  const fakeCli = joinPath(fakeCliDir, 'qodercli');
  writeFileSync(fakeCli, '#!/bin/sh\nexit 0\n');
  chmodSync(fakeCli, 0o755);
  const previousEnv = process.env.QODERCLI_PATH;
  process.env.QODERCLI_PATH = fakeCli;
  try {
    const { harness, sdk } = makeHarness({});
    setQoderSdkForTests(sdk);
    const adapter = new QoderSdkAdapter();
    const events = collectEvents(adapter);

    // No live session → listSkills takes the detached probe, which must pin
    // the machine CLI (the SDK's bundled binary is absent in packaged apps
    // and the bare PATH fallback dies under the macOS GUI sparse PATH).
    await adapter.listSkills({ provider: 'qoder', cwd: '/tmp', forceReload: true });
    assert.equal(
      harness.queries.at(-1).options.pathToQoderCLIExecutable,
      fakeCli,
      'detached skills probe must run the machine CLI'
    );
    ok('detached probe pins the machine qodercli (packaged-app PATH fix)');

    // Fresh-install warm-up: populates the catalog through the same
    // model_catalog_updated event as session starts, exactly once per launch.
    const warmAdapter = new QoderSdkAdapter();
    const warmEvents = collectEvents(warmAdapter);
    const { harness: warmHarness, sdk: warmSdk } = makeHarness({});
    setQoderSdkForTests(warmSdk);
    await warmAdapter.warmCatalogDetached();
    assert.ok(warmAdapter.getModelCatalog()?.models?.length >= 2, 'warm-up must populate the catalog');
    assert.equal(
      warmEvents.filter((event) => event.type === 'model_catalog_updated').length,
      1,
      'warm-up must broadcast model_catalog_updated once'
    );
    assert.equal(
      warmHarness.queries.at(-1).options.pathToQoderCLIExecutable,
      fakeCli,
      'warm-up probe must run the machine CLI'
    );
    const spawnsAfterFirst = warmHarness.queries.length;
    await warmAdapter.warmCatalogDetached();
    assert.equal(warmHarness.queries.length, spawnsAfterFirst, 'second warm-up call must not spawn again');
    ok('catalog warm-up: populates + broadcasts once, single attempt per launch');
  } finally {
    if (previousEnv === undefined) {
      delete process.env.QODERCLI_PATH;
    } else {
      process.env.QODERCLI_PATH = previousEnv;
    }
  }

  // The plan-usage probe shares the fix; its control method is absent on the
  // fake, so pin it at source level alongside the IPC warm-up gate.
  const adapterSource = read('src/electron/libs/provider/qoder-sdk-adapter.ts');
  const usageProbe = adapterSource.slice(adapterSource.indexOf('private async fetchUsageInfoDetached'));
  assert.match(
    usageProbe.slice(0, 1200),
    /findMachineQoderCli\(\)/,
    'fetchUsageInfoDetached must resolve the machine CLI'
  );
  const ipcSource = read('src/electron/ipc-handlers.ts');
  // The picker IPC and workflow catalogs share getQoderModelConfig().
  assert.match(
    ipcSource,
    /ipcMainHandle\('get-qoder-model-config', async \(\) => getQoderModelConfig\(\)\)/,
    'model-config IPC must read through getQoderModelConfig'
  );
  const modelConfigReader = ipcSource.slice(ipcSource.indexOf('function getQoderModelConfig('));
  assert.match(
    modelConfigReader.slice(0, 1600),
    /if \(!catalog && findMachineQoderCli\(\)\)[\s\S]{0,700}void adapter\?\.warmCatalogDetached\?\.\(\);/,
    'model-config IPC must gate the background warm-up on a machine CLI and never block on it'
  );
  ok('usage probe + IPC warm-up gate source pins');
}

// ── L1-13: slow start — the start limit, not the CLI's pace, decides ────────
{
  const { QODER_START_TIMEOUT_DEFAULT_MS } = require('../dist-electron/electron/libs/provider/qoder-sdk-adapter.js');
  const sdkSource = read(require.resolve('@qoder-ai/qoder-agent-sdk'));
  const sdkInitializeMs = Number(/static INITIALIZE_TIMEOUT_MS=([0-9e.]+);/.exec(sdkSource)?.[1]);
  assert.ok(sdkInitializeMs > 0, "the SDK's own initialize limit is readable");
  assert.ok(
    QODER_START_TIMEOUT_DEFAULT_MS > sdkInitializeMs,
    `the start limit (${QODER_START_TIMEOUT_DEFAULT_MS} ms) must outlast the SDK's initialize limit (${sdkInitializeMs} ms)`
  );
  ok("default start limit outlasts the SDK's own initialize limit");

  const { sdk } = makeHarness({ initDelayMs: TEST_START_LIMIT_MS - 800 });
  setQoderSdkForTests(sdk);
  const adapter = new QoderSdkAdapter();
  const started = Date.now();
  await adapter.startSession({ provider: 'qoder', threadId: 'slow-start', cwd: '/tmp', prompt: 'hello' });
  assert.ok(Date.now() - started >= TEST_START_LIMIT_MS - 850, 'the start waited for the late system.init');
  assert.equal(adapter.hasSession('slow-start'), true);
  await adapter.stopSession('slow-start');
  ok('a late system.init within the limit still starts the session');

  const silent = makeHarness({ neverInit: true, onTurn: async () => {} });
  setQoderSdkForTests(silent.sdk);
  const silentAdapter = new QoderSdkAdapter();
  const silentStarted = Date.now();
  // The adapter's start timer is unref'd; Electron keeps the app alive, here this does.
  const keepAlive = setInterval(() => {}, 1_000);
  try {
    await assert.rejects(
      silentAdapter.startSession({ provider: 'qoder', threadId: 'never-starts', cwd: '/tmp', prompt: 'hello' }),
      /Qoder session initialization timed out/
    );
  } finally {
    clearInterval(keepAlive);
  }
  assert.ok(Date.now() - silentStarted >= TEST_START_LIMIT_MS - 50, 'it gave up at the start limit');
  assert.equal(silentAdapter.hasSession('never-starts'), false, 'no binding survives a failed start');
  assert.equal(silent.harness.queries[0].state.closeCalls, 1, 'the query is closed');
  ok('no system.init by the limit fails the start and closes the query');
}

setQoderSdkForTests(null);
console.log(`\nverify-qoder-sdk-adapter: ${passed + 8} checks passed`);
