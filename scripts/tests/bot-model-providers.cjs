// Exercise the real provider request builders. Stub the external SDK, transport,
// session database and desktop services before loading either adapter.
const Module = require('node:module');
const assert = require('node:assert/strict');
const requests = [];
let models = [];
const sdk = {
  qodercliAuth: () => ({}),
  query({ options }) {
    requests.push(options.model);
    const catalog = models;
    return {
      async *[Symbol.asyncIterator]() {
        yield { type: 'system', subtype: 'init', session_id: 'q-' + requests.length, model: options.model };
        await new Promise(() => {}); // keep the fake session live, like the SDK
      },
      initializationResult: async () => ({ models: catalog }),
    };
  },
};
const stubs = {
  '../session-store': { getSessionProjectSources: (_, cwd) => [cwd] },
  '../session-http-server': { getSessionReaderHttpConfig: async () => ({}) },
  '../browser-use': {}, '../browser-use-mcp': {}, '../../browserManager': {},
  '../browser-use-permissions': { isBrowserUseEnabled: () => false },
  '../computer-use/provider-mcp': { createComputerUseSessionEntry: async () => null },
  '../main-bot/tools': { isMainBotSession: () => false },
  './qoder-sdk-loader': { loadQoderSdk: async () => sdk, findMachineQoderCli: () => null },
  '../workflow/session-hooks': { getWorkflowSessionPolicy: () => null },
  '../codex-mcp-settings': {}, '../browser-use-http-server': {}, '../../util': { isDev: () => false },
};
const load = Module._load;
let QoderSdkAdapter, CodexAppServerManager, CodexAdapter;
try {
  Module._load = function (id, parent, ...args) {
    if (Object.hasOwn(stubs, id)) return stubs[id];
    return load.call(this, id, parent, ...args);
  };
  ({ QoderSdkAdapter } = require('../../src/electron/libs/provider/qoder-sdk-adapter'));
  ({ CodexAdapter } = require('../../src/electron/libs/provider/codex-adapter'));
  ({ CodexAppServerManager } = require('../../src/electron/libs/provider/codex-app-server-manager'));
} finally {
  Module._load = load;
}

const qoder = new QoderSdkAdapter();
exports.startQoder = async (threadId, model, catalog) => {
  models = catalog;
  await qoder.startSession({ threadId, model, prompt: 'hello' });
  await new Promise(resolve => setImmediate(resolve));
  return { catalog: qoder.getModelCatalog(), sent: requests.at(-1) };
};

exports.codexTurn = async ({ nextModel, nextCodexReasoningEffort, nextCodexFastMode }) => {
  const manager = new CodexAppServerManager('/nonexistent');
  const adapter = new CodexAdapter('/nonexistent', { managerFactory: () => manager });
  manager.ensureSpawned = async () => { manager.child = {}; };
  manager.readGoal = async () => null;
  manager.listModels = async () => [{ model: nextModel, serviceTiers: [{ id: 'priority' }] }];
  let resume, request;
  manager.sendRequest = async (method, params) => {
    if (method === 'thread/resume') {
      resume = params;
      return { thread: { id: params.threadId }, model: params.model, reasoningEffort: 'ultra' };
    }
    assert.equal(method, 'turn/start');
    request = params;
    return { turn: { id: 'test-turn' } };
  };
  await adapter.startSession({
    threadId: 'test', cwd: '/test', resumeSessionId: 'old-thread', prompt: 'hello',
    model: nextModel, codexReasoningEffort: nextCodexReasoningEffort, codexFastMode: nextCodexFastMode,
  });
  assert.deepEqual([resume.model, resume.serviceTier], [request.model, request.serviceTier]);
  return [request.model, request.effort, request.serviceTier];
};

// Run the real running -> completed subscriber without booting the app store.
exports.queueCompletion = (sessionId) => {
  const state = require('zustand/vanilla').createStore(() => ({
    sessions: { [sessionId]: { provider: 'codex', status: 'running' } },
  }));
  let event;
  try {
    Module._load = function (id, ...args) {
      if (id === '../store/useAppStore') return { useAppStore: state };
      if (id === '../hooks/useIPC') return { sendEvent: value => { event = value; } };
      return load.call(this, id, ...args);
    };
    require('../../src/ui/lib/queue-auto-flush').startQueueAutoFlush();
  } finally {
    Module._load = load;
  }
  return () => {
    state.setState({ sessions: { [sessionId]: { provider: 'codex', status: 'completed' } } });
    assert.equal(event.type, 'session.continue');
    return event.payload;
  };
};
