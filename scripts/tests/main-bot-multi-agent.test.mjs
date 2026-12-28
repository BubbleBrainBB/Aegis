// Verifies multi-agent Main Bot support:
// 1. Canonical tool name recognition across every provider's MCP naming scheme.
// 2. Main Bot tools exposed via HTTP MCP (session-http-server) strictly for the
//    signed main bot session (never for ordinary task sessions), plus ACP stdio
//    narrowed URL and Pi custom tools.
// 3. Private project-level MCP configs for OpenCode (<main-bot>/opencode.json)
//    and Kimi (<main-bot>/.kimi-code/mcp.json) without touching user home configs.
// 4. Role injection (`includeRole`) and `noteProviderChanged` recap reset.
// 5. `AppPreferences.mainBotProvider` normalization.
// Run: npm run transpile:electron && node scripts/tests/main-bot-multi-agent.test.mjs

import assert from 'node:assert/strict';
import Module, { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const root = realpathSync(mkdtempSync(join(tmpdir(), 'aegis-main-bot-multi-')));
let ipcCleanup = null;
const originalModuleLoad = Module._load;
const home = join(root, 'home');
const profile = join(root, 'profile');
mkdirSync(home, { recursive: true });
mkdirSync(profile, { recursive: true });
const ipcHandlers = new Map();
const ipcListeners = new Map();
const anything = new Proxy(function () {}, {
  get: (_t, key) => (key === 'then' ? undefined : anything),
  apply: () => anything,
  construct: () => anything,
});
const loose = (known) =>
  new Proxy(known, { get: (target, key) => (key in target ? target[key] : anything) });
const stubElectron = loose({
  app: loose({
    getPath: () => profile,
    isPackaged: false,
    getAppPath: () => repoRoot,
    getName: () => 'Aegis',
    getVersion: () => '0.0.0',
    on() {},
    once() {},
    whenReady: () => Promise.resolve(),
  }),
  ipcMain: {
    handle: (name, fn) => ipcHandlers.set(name, fn),
    on: (name, fn) => ipcListeners.set(name, fn),
    removeHandler: (name) => ipcHandlers.delete(name),
    removeAllListeners() {},
  },
  powerMonitor: { on() {}, removeListener() {} },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (v) => Buffer.from(v),
    decryptString: (v) => Buffer.from(v).toString(),
  },
  dialog: loose({ showMessageBox: async () => ({ response: 1 }) }),
});
Module._load = function (name, ...rest) {
  return name === 'electron' ? stubElectron : originalModuleLoad.call(this, name, ...rest);
};

try {
  const {
    MAIN_BOT_INSTRUCTIONS,
    MAIN_BOT_TOOL_NAMES,
    isMainBotToolName,
    mainBotToolKind,
    mainBotToolNameOf,
  } = require('../../dist-electron/shared/main-bot.js');
  const { DEFAULT_APP_PREFERENCES, normalizeAppPreferences } = require('../../dist-electron/shared/app-preferences.js');
  const { createPiMainBotTools, setMainBotTools } = require('../../dist-electron/electron/libs/main-bot/tools.js');
  const {
    disposeSessionHttpServer,
    MAIN_BOT_MCP_SERVER_NAME,
    SESSION_CALLER_HEADER,
    syncKimiMainBotProjectMcp,
    syncOpenCodeMainBotProjectMcp,
  } = require('../../dist-electron/electron/libs/session-http-server.js');
  const { buildSessionMcpServer } = require('../../dist-electron/electron/libs/session-mcp.js');
  const { createAcpDesignStdioMcpServer } = require('../../dist-electron/electron/libs/acp-design-mcp.js');
  const { MainBotService } = require('../../dist-electron/electron/libs/main-bot/service.js');
  const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js');
  const { Client } = require('@modelcontextprotocol/sdk/client/index.js');

  // 1. Canonical tool name recognition across providers
  assert.equal(mainBotToolNameOf('start_task'), 'start_task');
  assert.equal(mainBotToolNameOf('mcp__aegis-sessions__start_task'), 'start_task');
  assert.equal(mainBotToolNameOf('aegis-sessions_start_task'), 'start_task');
  assert.equal(mainBotToolNameOf('aegis-main-bot_list_tasks'), 'list_tasks');
  assert.equal(mainBotToolNameOf('aegis-design/wait_for'), 'wait_for');
  assert.equal(mainBotToolNameOf('mcp: aegis-sessions / create_bot'), 'create_bot');
  assert.equal(isMainBotToolName('mcp__aegis-sessions__message_task'), true);
  assert.equal(mainBotToolKind('aegis-main-bot_start_task'), 'start');
  assert.equal(isMainBotToolName('bash'), false);
  assert.equal(isMainBotToolName('mcp__github__list_tasks'), false);

  // 2. AppPreferences.mainBotProvider normalization
  assert.equal(DEFAULT_APP_PREFERENCES.mainBotProvider, 'bubble');
  assert.equal(normalizeAppPreferences({ mainBotProvider: 'claude' }).mainBotProvider, 'claude');
  assert.equal(normalizeAppPreferences({ mainBotProvider: 'codex' }).mainBotProvider, 'codex');
  assert.equal(normalizeAppPreferences({ mainBotProvider: 'antigravity' }).mainBotProvider, 'antigravity');
  assert.equal(normalizeAppPreferences({ mainBotProvider: 'not-a-provider' }).mainBotProvider, 'bubble');

  // 3. Session MCP server exposes Main Bot tools strictly for the main bot session
  let listTasksCalls = 0;
  const fakeBot = {
    listTasks() {
      listTasksCalls += 1;
      return { ok: true, text: JSON.stringify({ tasks: [{ id: '#1', title: 'Demo' }] }) };
    },
  };
  setMainBotTools(fakeBot, () => 'main-session-1');

  const connectMcp = async (options) => {
    const server = buildSessionMcpServer(options);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test-client', version: '0.1.0' });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    return {
      client,
      close: async () => {
        await client.close();
        await server.close();
      },
    };
  };

  const mainConn = await connectMcp({ callerSessionId: 'main-session-1' });
  try {
    const { tools } = await mainConn.client.listTools();
    const mainToolNames = tools.map((t) => t.name);
    for (const name of MAIN_BOT_TOOL_NAMES) {
      assert.ok(mainToolNames.includes(name), `main bot MCP missing ${name}`);
    }
    const callResult = await mainConn.client.callTool({ name: 'list_tasks', arguments: {} });
    assert.equal(listTasksCalls, 1);
    assert.equal(callResult.isError, undefined);
    assert.match(callResult.content[0].text, /Demo/);
  } finally {
    await mainConn.close();
  }

  const taskConn = await connectMcp({ callerSessionId: 'ordinary-task-1' });
  try {
    const { tools } = await taskConn.client.listTools();
    const taskToolNames = tools.map((t) => t.name);
    for (const name of MAIN_BOT_TOOL_NAMES) {
      assert.ok(!taskToolNames.includes(name), `ordinary task MCP must not expose ${name}`);
    }
  } finally {
    await taskConn.close();
  }

  // 4. ACP stdio MCP narrows to include main bot tools only for main bot session
  const mainStdio = await createAcpDesignStdioMcpServer('main-session-1');
  const mainStdioUrl = mainStdio.env.find((e) => e.name === 'AEGIS_DESIGN_MCP_URL')?.value ?? '';
  assert.match(mainStdioUrl, /start_task/);
  assert.match(mainStdioUrl, /compact=1/);
  const taskStdio = await createAcpDesignStdioMcpServer('ordinary-task-1');
  const taskStdioUrl = taskStdio.env.find((e) => e.name === 'AEGIS_DESIGN_MCP_URL')?.value ?? '';
  assert.doesNotMatch(taskStdioUrl, /start_task/);

  // 5. Private project-level MCP configs for OpenCode & Kimi (isolated to main-bot folder)
  const mainBotDir = join(root, 'main-bot');
  await syncOpenCodeMainBotProjectMcp(mainBotDir, 'main-session-1');
  const ocConfig = JSON.parse(readFileSync(join(mainBotDir, 'opencode.json'), 'utf8'));
  assert.equal(ocConfig.mcp[MAIN_BOT_MCP_SERVER_NAME].type, 'remote');
  assert.match(ocConfig.mcp[MAIN_BOT_MCP_SERVER_NAME].url, /start_task/);
  assert.ok(ocConfig.mcp[MAIN_BOT_MCP_SERVER_NAME].headers[SESSION_CALLER_HEADER]);

  await syncKimiMainBotProjectMcp(mainBotDir, 'main-session-1');
  const kimiConfig = JSON.parse(readFileSync(join(mainBotDir, '.kimi-code', 'mcp.json'), 'utf8'));
  assert.match(kimiConfig.mcpServers[MAIN_BOT_MCP_SERVER_NAME].url, /start_task/);
  assert.equal(kimiConfig.mcpServers[MAIN_BOT_MCP_SERVER_NAME].bearerTokenEnvVar, 'AEGIS_SESSION_MCP_TOKEN');
  assert.ok(kimiConfig.mcpServers[MAIN_BOT_MCP_SERVER_NAME].headers[SESSION_CALLER_HEADER]);

  const otherDir = join(root, 'ordinary-project');
  await syncOpenCodeMainBotProjectMcp(otherDir, 'ordinary-task-1');
  await syncKimiMainBotProjectMcp(otherDir, 'ordinary-task-1');
  assert.equal(existsSync(join(otherDir, 'opencode.json')), false);
  assert.equal(existsSync(join(otherDir, '.kimi-code', 'mcp.json')), false);

  // 6. Pi custom tools
  const piTools = createPiMainBotTools();
  assert.equal(piTools.length, MAIN_BOT_TOOL_NAMES.length);
  const piList = piTools.find((t) => t.name === 'list_tasks');
  const piRes = await piList.execute('call-1', {});
  assert.equal(listTasksCalls, 2);
  assert.match(piRes.content[0].text, /Demo/);

  // 7. Role injection and provider switch recap
  const metaMap = new Map();
  const fakeStore = {
    meta: (k) => metaMap.get(k) ?? null,
    setMeta: (k, v) => (v === null ? metaMap.delete(k) : metaMap.set(k, v)),
    dispatches: () => [],
    waits: () => [],
    endedWaits: () => [],
    all: () => [],
  };
  const fakeHost = {
    now: () => 1_700_000_000_000,
    devices: () => [{ id: null, name: 'Mac', online: true, projects: [] }],
    tasks: () => [],
    agents: async () => [],
    preferredAgent: () => 'claude',
    isGitRepo: async () => false,
    start: async () => ({ error: 'unused' }),
    send: async () => ({ error: 'unused' }),
    stop: async () => ({ ok: true }),
    setStatus: async () => ({ ok: true }),
    decideWorkflow: async () => ({ error: 'unused' }),
    lastTurn: async () => null,
    exists: () => false,
    main: () => ({ id: 'main-session-1', busy: false, turn: null }),
    freshThread: () => true,
    conversation: () => [
      { seq: 1, at: 1_699_999_900_000, who: 'person', text: 'Remember our deploy rule' },
      { seq: 2, at: 1_699_999_950_000, who: 'you', text: 'Got it, noted.' },
    ],
    tellMain: async () => false,
  };
  const svc = new MainBotService(fakeStore, fakeHost, null, null);

  // Bubble (includeRole: false) does not duplicate MAIN_BOT_INSTRUCTIONS
  const bubbleTurn = svc.turnContext('main-session-1', { includeRole: false });
  assert.doesNotMatch(bubbleTurn, /<aegis_main_bot_role>/);

  // Switching to an agent without native systemPrompt replacement injects role + recap
  svc.noteProviderChanged(true);
  const switchedTurn1 = svc.turnContext('main-session-1', { includeRole: true });
  assert.match(switchedTurn1, /<aegis_main_bot_role>/);
  assert.ok(switchedTurn1.includes(MAIN_BOT_INSTRUCTIONS));
  assert.match(switchedTurn1, /Remember our deploy rule/);

  // Simulate turn completion clearing BRIEF_PENDING; next turn omits redundant role block
  metaMap.delete('brief_pending');
  const switchedTurn2 = svc.turnContext('main-session-1', { includeRole: true });
  assert.doesNotMatch(switchedTurn2, /<aegis_main_bot_role>/);

  // 8. Handoff before a switch: the label round-trips, the prompt names the next agent,
  //    and the recap shows the handoff whole, apart from the turns and ahead of them.
  const {
    MAIN_BOT_LIMITS,
    isMainBotHandoffPromptMessage,
    mainBotHandoffLabel,
    mainBotHandoffPrompt,
    mainBotHandoffTarget,
    stripMainBotHandoffTurns,
  } = require('../../dist-electron/shared/main-bot.js');
  assert.equal(mainBotHandoffLabel('Codex'), 'Handoff to Codex');
  assert.equal(mainBotHandoffTarget('Handoff to Claude Code'), 'Claude Code');
  assert.equal(mainBotHandoffTarget('Task report: Fix CI'), null);
  assert.match(mainBotHandoffPrompt('Codex'), /move you to Codex/);
  assert.match(mainBotHandoffPrompt('Codex'), /Start no tasks/);

  const handoffText = `Open: the person wants the 0.1.0 notes by Friday. ${'Detail. '.repeat(600)}End of handoff.`;
  const handoffHost = {
    ...fakeHost,
    conversation: () => [
      { seq: 1, at: 1_699_999_000_000, who: 'person', text: 'Draft the release notes with Release' },
      { seq: 2, at: 1_699_999_100_000, who: 'you', text: 'Handed to Release.' },
      { seq: 3, at: 1_699_999_200_000, who: 'person', text: 'Ship it on Friday' },
      { seq: 4, at: 1_699_999_300_000, who: 'you', text: 'Will do, Friday it is.' },
      { seq: 5, at: 1_699_999_400_000, who: 'report', text: 'Handoff to Codex' },
      { seq: 6, at: 1_699_999_500_000, who: 'you', text: handoffText },
    ],
  };
  metaMap.clear();
  const handedOver = new MainBotService(fakeStore, handoffHost, null, null);
  handedOver.noteProviderChanged(true);
  const afterHandoff = handedOver.turnContext('main-session-1', { includeRole: true });
  assert.match(afterHandoff, /Before Aegis moved this conversation to Codex/);
  assert.ok(afterHandoff.includes('End of handoff.'), 'a handoff longer than one turn\'s room is shown whole up to its own limit');
  assert.ok(handoffText.length < MAIN_BOT_LIMITS.recapHandoff);
  assert.ok(afterHandoff.indexOf('Before Aegis moved') < afterHandoff.indexOf('The end of the conversation'), 'the handoff comes before the last turns');
  // The handoff is not listed again as a turn, and the turn before it is the latest answer.
  assert.doesNotMatch(afterHandoff, /A task reported back\./);
  assert.match(afterHandoff, /Will do, Friday it is\./);

  // 9. Silent handoff stored in meta (out of chat history): injected once into the
  //    new agent's recap, retained on turn error, and cleared once a briefed turn completes.
  metaMap.clear();
  const cleanChatHost = {
    ...fakeHost,
    conversation: () => [
      { seq: 1, at: 1_699_999_000_000, who: 'person', text: 'Check the Design Canvas export fix' },
      { seq: 2, at: 1_699_999_100_000, who: 'you', text: 'Handed to Hano.' },
    ],
  };
  const silentSvc = new MainBotService(fakeStore, cleanChatHost, null, null);
  silentSvc.saveHandoff('Codex', 'Open user request: verify export HTML on disk without re-dispatching settled work.');
  silentSvc.noteProviderChanged(true);
  const silentRecap = silentSvc.turnContext('main-session-1', { includeRole: false });
  assert.match(silentRecap, /Before Aegis moved this conversation to Codex/);
  assert.match(silentRecap, /verify export HTML on disk/);
  assert.match(silentRecap, /All of that is what went before, not something to do now/);
  assert.match(silentRecap, /Check the Design Canvas export fix/);
  assert.ok(silentRecap.indexOf('Before Aegis moved') < silentRecap.indexOf('The end of the conversation'));
  // An errored first turn keeps both brief_pending and handoff for retry.
  await silentSvc.onMainTurnEnded('error');
  assert.equal(metaMap.get('brief_pending'), '1');
  assert.ok(metaMap.get('handoff'));
  // A completed briefed turn clears both brief_pending and handoff.
  silentSvc.turnContext('main-session-1', { includeRole: false });
  await silentSvc.onMainTurnEnded('completed');
  assert.equal(metaMap.has('brief_pending'), false);
  assert.equal(metaMap.has('handoff'), false);

  // 10. During a handoff turn, mutating tools are hard-blocked (no accidental re-dispatch),
  //     and settling the handoff turn does not clear brief_pending or trigger freshThread/deliver.
  metaMap.clear();
  metaMap.set('brief_pending', '1');
  let startCalls = 0;
  let sendCalls = 0;
  let stopCalls = 0;
  let freshCalls = 0;
  let tellMainCalls = 0;
  const handoffTurnHost = {
    ...cleanChatHost,
    tasks: () => [
      { id: 'task-1', number: 481, title: 'Fix export', deviceId: null, device: 'Mac', project: 'coworker', agent: 'Antigravity', model: null, state: 'idle', updatedAt: 1_699_999_000_000 },
    ],
    main: () => ({ id: 'main-session-1', busy: true, turn: { startedAt: 1_700_000_000_000, typed: false, wait: false, handoff: true } }),
    start: async () => { startCalls += 1; return { id: 'new-task' }; },
    send: async () => { sendCalls += 1; return { ok: true }; },
    stop: async () => { stopCalls += 1; return { ok: true }; },
    freshThread: () => { freshCalls += 1; return true; },
    tellMain: async () => { tellMainCalls += 1; return true; },
  };
  const guardedSvc = new MainBotService(fakeStore, handoffTurnHost, null, null);
  const blockedStart = await guardedSvc.startTask({ title: 'Dup', prompt: 'Do work' });
  const blockedMsg = await guardedSvc.messageTask({ task: '#481', message: 'Check again' });
  const blockedStop = await guardedSvc.stopTask({ task: '#481' });
  const blockedStatus = await guardedSvc.setTaskStatus({ task: '#481', status: 'completed' });
  assert.equal(blockedStart.ok, false);
  assert.equal(blockedMsg.ok, false);
  assert.equal(blockedStop.ok, false);
  assert.equal(blockedStatus.ok, false);
  assert.equal(startCalls, 0);
  assert.equal(sendCalls, 0);
  assert.equal(stopCalls, 0);
  await guardedSvc.onMainTurnEnded('completed');
  assert.equal(metaMap.get('brief_pending'), '1', 'settling the handoff turn keeps brief_pending intact');
  assert.equal(freshCalls, 0);
  assert.equal(tellMainCalls, 0);

  // 11. Legacy persisted handoff turns are stripped cleanly when loading chat history,
  //     while normal user messages (even with matching text) and post-handoff turns stay visible.
  const legacyTranscript = [
    { type: 'user_prompt', prompt: 'Hello Aegis', createdAt: 1 },
    { type: 'assistant', uuid: 'a1', session_id: 'main', message: { role: 'assistant', content: [{ type: 'text', text: 'Hi!' }] }, createdAt: 2 },
    { type: 'result', subtype: 'success', uuid: 'r1', session_id: 'main', createdAt: 3 },
    { type: 'user_prompt', prompt: 'Handoff to Codex', workflowPrompt: 'follow-up', createdAt: 4 },
    { type: 'assistant', uuid: 'a2', session_id: 'main', message: { role: 'assistant', content: [{ type: 'text', text: 'Open user request to handle right away: internal memo...' }] }, createdAt: 5 },
    { type: 'result', subtype: 'success', uuid: 'r2', session_id: 'main', createdAt: 6 },
    { type: 'user_prompt', prompt: 'Handoff to Codex', createdAt: 7 },
    { type: 'assistant', uuid: 'a3', session_id: 'main', message: { role: 'assistant', content: [{ type: 'text', text: 'User typed that literally, keep it.' }] }, createdAt: 8 },
  ];
  assert.equal(isMainBotHandoffPromptMessage(legacyTranscript[3]), true);
  assert.equal(isMainBotHandoffPromptMessage(legacyTranscript[6]), false);
  const stripped = stripMainBotHandoffTurns(legacyTranscript);
  assert.deepEqual(
    stripped.map((m) => (m.type === 'user_prompt' ? `u:${m.prompt}` : `${m.type}:${m.uuid}`)),
    ['u:Hello Aegis', 'assistant:a1', 'result:r1', 'u:Handoff to Codex', 'assistant:a3'],
  );
  // Mid-turn pagination slice starting directly at the orphaned handoff reply:
  const midPageStripped = stripMainBotHandoffTurns(legacyTranscript.slice(4), true);
  assert.deepEqual(
    midPageStripped.map((m) => (m.type === 'user_prompt' ? `u:${m.prompt}` : `${m.type}:${m.uuid}`)),
    ['u:Handoff to Codex', 'assistant:a3'],
  );

  // ── End-to-end Node integration against real session-store + ipc-handlers + main-bot ──
  // Isolate HOME/profile inside `root` so setupIPCHandlers touches zero user files.
  const savedEnv = { ...process.env };
  for (const name of Object.keys(process.env)) {
    if (name.startsWith('AEGIS_')) delete process.env[name];
  }
  Object.assign(process.env, {
    HOME: home,
    USERPROFILE: home,
    BUBBLE_HOME: join(root, 'bubble-home'),
    KIMI_CODE_HOME: join(home, '.kimi-code'),
    CODEX_HOME: join(home, '.codex'),
    CLAUDE_CONFIG_DIR: join(home, '.claude'),
    XDG_CONFIG_HOME: join(home, '.config'),
    XDG_DATA_HOME: join(home, '.local/share'),
    XDG_CACHE_HOME: join(home, '.cache'),
    AEGIS_KIMI_LEGACY_MCP_PATH: join(home, '.kimi/mcp.json'),
    AEGIS_CODEX_USER_CONFIG_PATH: join(home, '.codex/config.toml'),
    AEGIS_CODEX_MCP_CONFIG_PATH: join(home, 'aegis-codex-mcp.toml'),
    AEGIS_BROWSER_USE_TEST_MODE: '1',
    AEGIS_REMOTE_LAN: '0',
    ANTIGRAVITY_CLI_PATH: join(repoRoot, 'scripts/fake-agy.mjs'),
    FAKE_AGY_LOG: join(root, 'agy-calls.jsonl'),
  });

  try {
    const store = require(join(repoRoot, 'dist-electron/electron/libs/session-store.js'));
    const agentLoopMod = require(join(repoRoot, 'dist-electron/electron/libs/agent-loop.js'));
    const claudeRuntimeMod = require(join(repoRoot, 'dist-electron/electron/libs/claude-runtime-status.js'));
    const ipc = require(join(repoRoot, 'dist-electron/electron/ipc-handlers.js'));
    const { AegisDbHistorySource } = require(join(
      repoRoot,
      'dist-electron/electron/libs/history/sources/AegisDbHistorySource.js',
    ));
    const { toUnifiedSessionRecord } = require(join(
      repoRoot,
      'dist-electron/electron/libs/history/registry.js',
    ));
    const { MainBotStore } = require(join(
      repoRoot,
      'dist-electron/electron/libs/main-bot/store.js',
    ));
    ipcCleanup = () => ipc.cleanup();

    claudeRuntimeMod.getClaudeRuntimeStatusCached = async () => ({
      ready: true,
      kind: 'ready',
      summary: 'Ready',
      detail: '',
    });

    const windowEvents = [];
    const frame = { url: 'http://127.0.0.1:10087' };
    const webContents = {
      id: 1,
      mainFrame: frame,
      isDestroyed: () => false,
      send: (_channel, json) => {
        try {
          windowEvents.push(JSON.parse(json));
        } catch {
          // ignore non-JSON frames
        }
      },
      on() {},
      once() {},
    };
    const fakeWindow = loose({
      isDestroyed: () => false,
      webContents: loose(webContents),
      on() {},
      once() {},
    });
    const sendClientEvent = (event) =>
      ipcListeners.get('client-event')({ sender: webContents, senderFrame: frame }, JSON.stringify(event));
    const invokeIpc = (name, ...args) =>
      ipcHandlers.get(name)({ sender: webContents, senderFrame: frame }, ...args);

    let nextResponder = null;
    const dispatchedRuns = [];
    agentLoopMod.runAgentLoop = (options) => {
      let currentCustom = null;
      const dispatchTurn = (turnPrompt, warm) => {
        const record = {
          provider: options.session.provider,
          sessionId: options.session.id,
          prompt: turnPrompt,
          resumeSessionId: options.resumeSessionId,
          warm,
          aborted: false,
        };
        dispatchedRuns.push(record);
        const responder = nextResponder;
        nextResponder = null;
        currentCustom = responder ? responder({ ...options, prompt: turnPrompt }, record) : null;
        return record;
      };
      const initialRecord = dispatchTurn(options.prompt, false);
      return {
        send: (sendPrompt) => {
          if (currentCustom?.onSteer) {
            currentCustom.onSteer(sendPrompt);
            return;
          }
          dispatchTurn(sendPrompt, true);
        },
        interruptAndSettle: (...args) => currentCustom?.interruptAndSettle?.(...args),
        abort: () => {
          initialRecord.aborted = true;
          currentCustom?.abort?.();
        },
        dispose: () => {
          initialRecord.aborted = true;
          currentCustom?.dispose?.();
        },
      };
    };

    store.initialize();
    ipc.setupIPCHandlers(fakeWindow);
    const mainBotStore = new MainBotStore(store.getDatabase());

    // Open Aegis main bot on Bubble and run an initial completed user turn so it owns a live thread.
    const openedMain = await invokeIpc('main-bot-open');
    const mainId = openedMain.id;
    assert.equal(store.getSession(mainId).provider, 'bubble');

    nextResponder = (opts) => {
      queueMicrotask(() => {
        opts.onMessage({ type: 'system', subtype: 'init', session_id: 'bubble-thread-1', uuid: 'init-b1' });
        opts.onMessage({
          type: 'assistant',
          uuid: 'b1-reply',
          session_id: 'bubble-thread-1',
          message: { role: 'assistant', content: [{ type: 'text', text: 'Handed #481 to Hano.' }] },
        });
        opts.onMessage({ type: 'result', subtype: 'success', uuid: 'b1-res', session_id: 'bubble-thread-1' });
      });
    };
    await sendClientEvent({
      type: 'session.continue',
      payload: { sessionId: mainId, prompt: 'Verify Design Canvas export #481' },
    });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(store.getSession(mainId).bubble_session_id, 'bubble-thread-1');
    const mainUnread = () => store.getSessionOrganization().sessions[mainId]?.unread;
    assert.equal(mainUnread(), true, 'a completed main bot reply is unread until viewed');
    await invokeIpc('change-session-organization', { kind: 'unread', sessionId: mainId, unread: false });
    assert.equal(mainUnread(), false, 'the window showing the reply acknowledges it');

    nextResponder = (opts) => {
      queueMicrotask(() => {
        const assistant = { type: 'assistant', session_id: 'bubble-thread-1' };
        const message = { role: 'assistant', content: [{ type: 'text', text: 'Checking the export.' }] };
        opts.onMessage({ ...assistant, uuid: 'progress', message, phase: 'commentary' });
        opts.onMessage({ ...assistant, uuid: 'tool', message: { ...message, stop_reason: 'tool_use' } });
        opts.onMessage({ ...assistant, uuid: 'child', message, parentToolUseId: 'task' });
        opts.onMessage({ type: 'result', subtype: 'success', uuid: 'progress-res', session_id: 'bubble-thread-1' });
      });
    };
    await sendClientEvent({ type: 'session.continue', payload: { sessionId: mainId, prompt: 'Check the export' } });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(store.getSession(mainId).status, 'completed');
    assert.equal(mainUnread(), false, 'progress and subagent output alone do not count as a reply');

    // 12. Multi-segment silent handoff + consecutive switches + failed takeover retry switch:
    //     - Multi-segment assistant replies (e.g. memo before write_memory + wrap-up after) join without overwriting,
    //       while re-emitted snapshots of the same uuid upsert in place.
    //     - Immediate consecutive switch (Codex -> Claude) before Codex ever ran a turn skips cold-spawning Codex
    //       and retargets + preserves Bubble's firsthand handoff.
    //     - Errored first turn on Claude followed by switching (Claude -> Codex) skips cold-spawning failed Claude
    //       and still delivers Bubble's firsthand handoff to Codex.
    const eventsBeforeSwitch = windowEvents.length;
    const historyLenBeforeSwitch = store.getSessionHistory(mainId).length;
    nextResponder = (opts) => {
      queueMicrotask(() => {
        // Snapshot 1 & updated Snapshot 2 for the same uuid ('handoff-seg-1')
        opts.onMessage({
          type: 'assistant',
          uuid: 'handoff-seg-1',
          session_id: 'bubble-thread-1',
          message: { role: 'assistant', content: [{ type: 'text', text: 'Partial draft only' }] },
        });
        opts.onMessage({
          type: 'assistant',
          uuid: 'handoff-seg-1',
          session_id: 'bubble-thread-1',
          message: {
            role: 'assistant',
            content: [{ type: 'text', text: 'Firsthand memo: #481 is already with Hano; do not re-dispatch.' }],
          },
        });
        // Second segment after a tool step (distinct uuid 'handoff-seg-2')
        opts.onMessage({
          type: 'assistant',
          uuid: 'handoff-seg-2',
          session_id: 'bubble-thread-1',
          message: {
            role: 'assistant',
            content: [{ type: 'text', text: 'Saved durable export preference to person note.' }],
          },
        });
        opts.onMessage({ type: 'result', subtype: 'success', uuid: 'h1-res', session_id: 'bubble-thread-1' });
      });
    };
    const runsBeforeFirstSwitch = dispatchedRuns.length;
    const sw1 = await invokeIpc('main-bot-set-provider', 'codex');
    assert.equal(sw1.ok, true);
    assert.equal(mainUnread(), false, 'the silent handoff is not a new reply');
    assert.equal(dispatchedRuns.length, runsBeforeFirstSwitch + 1, 'Bubble ran exactly one silent handoff turn');
    assert.equal(
      store.getSessionHistory(mainId).length,
      historyLenBeforeSwitch,
      'silent handoff persists zero rows to chat history',
    );
    const switchEvents = windowEvents.slice(eventsBeforeSwitch).filter((e) => e.payload?.sessionId === mainId);
    assert.equal(
      switchEvents.some((e) => e.type === 'stream.user_prompt' || e.type === 'stream.message'),
      false,
      'silent handoff broadcasts zero prompt or assistant messages',
    );
    assert.equal(
      switchEvents.some((e) => e.type === 'session.status' && e.payload.status === 'running'),
      false,
      'silent handoff does not broadcast running status',
    );

    const savedAfterSw1 = JSON.parse(mainBotStore.meta('handoff'));
    assert.equal(savedAfterSw1.target, 'Codex');
    assert.doesNotMatch(savedAfterSw1.text, /Partial draft only/);
    assert.match(savedAfterSw1.text, /Firsthand memo: #481 is already with Hano/);
    assert.match(savedAfterSw1.text, /Saved durable export preference to person note\./);

    // Consecutive switch Codex -> Claude BEFORE Codex runs any turn: must NOT cold-spawn Codex.
    const runsBeforeSecondSwitch = dispatchedRuns.length;
    const sw2 = await invokeIpc('main-bot-set-provider', 'claude');
    assert.equal(sw2.ok, true);
    assert.equal(dispatchedRuns.length, runsBeforeSecondSwitch, 'unbriefed Codex must not run a secondhand handoff');
    const savedAfterSw2 = JSON.parse(mainBotStore.meta('handoff'));
    assert.equal(savedAfterSw2.target, 'Claude', 'preserved handoff retargets to Claude');
    assert.match(savedAfterSw2.text, /Firsthand memo: #481 is already with Hano/);
    assert.match(savedAfterSw2.text, /Saved durable export preference to person note\./);

    // First turn on Claude FAILS after init (so claude_session_id exists, but brief_pending is still '1'):
    // bypass bootstrapClaudeSessionFromHistory by pre-seeding claude_session_id or letting init set it;
    // set a session id so handleSessionContinueImpl takes startRunner directly without CLI one-shot bootstrap.
    store.updateClaudeSessionId(mainId, 'claude-pre-thread');
    nextResponder = (opts) => {
      queueMicrotask(() => {
        opts.onMessage({ type: 'system', subtype: 'init', session_id: 'claude-thread-err', uuid: 'init-c1' });
        opts.onMessage({
          type: 'result',
          subtype: 'error_during_execution',
          uuid: 'c1-err',
          session_id: 'claude-thread-err',
        });
      });
    };
    await sendClientEvent({
      type: 'session.continue',
      payload: { sessionId: mainId, prompt: 'Any update on #481?' },
    });
    await new Promise((r) => setTimeout(r, 30));
    const failedClaudeRun = dispatchedRuns.at(-1);
    assert.equal(mainUnread(), false, 'a failure is not an unread reply');
    assert.match(failedClaudeRun.prompt, /Before Aegis moved this conversation to Claude/);
    assert.match(failedClaudeRun.prompt, /Firsthand memo: #481 is already with Hano/);
    assert.equal(mainBotStore.meta('brief_pending'), '1', 'failed takeover turn keeps brief_pending');

    // User clicks "Switch Aegis's agent..." from failed Claude -> Codex: must NOT run handoff on failed Claude!
    const runsBeforeThirdSwitch = dispatchedRuns.length;
    const sw3 = await invokeIpc('main-bot-set-provider', 'codex');
    assert.equal(sw3.ok, true);
    assert.equal(dispatchedRuns.length, runsBeforeThirdSwitch, 'failed unbriefed Claude must not overwrite handoff');
    const savedAfterSw3 = JSON.parse(mainBotStore.meta('handoff'));
    assert.equal(savedAfterSw3.target, 'Codex');
    assert.match(savedAfterSw3.text, /Firsthand memo: #481 is already with Hano/);

    // Codex now completes its first takeover turn: receives preserved firsthand memo, then clears brief_pending + handoff.
    nextResponder = (opts) => {
      queueMicrotask(() => {
        opts.onMessage({ type: 'system', subtype: 'init', session_id: 'codex-thread-1', uuid: 'init-cx1' });
        opts.onMessage({
          type: 'assistant',
          uuid: 'cx1-reply',
          session_id: 'codex-thread-1',
          message: { role: 'assistant', content: [{ type: 'text', text: '#481 is still with Hano.' }] },
        });
        opts.onMessage({ type: 'result', subtype: 'success', uuid: 'cx1-res', session_id: 'codex-thread-1' });
      });
    };
    await sendClientEvent({
      type: 'session.continue',
      payload: { sessionId: mainId, prompt: 'Retry status check' },
    });
    await new Promise((r) => setTimeout(r, 30));
    assert.match(dispatchedRuns.at(-1).prompt, /Before Aegis moved this conversation to Codex/);
    assert.equal(mainUnread(), true, 'a later Codex reply becomes unread again');
    assert.match(dispatchedRuns.at(-1).prompt, /Firsthand memo: #481 is already with Hano/);
    assert.match(dispatchedRuns.at(-1).prompt, /Saved durable export preference to person note\./);
    assert.equal(mainBotStore.meta('brief_pending'), null);
    assert.equal(mainBotStore.meta('handoff'), null);

    // 13. Concurrent real user message sent while silent handoff is in flight is NEVER swallowed:
    //     held until the switch finishes, persisted & broadcast visibly, and executed on the NEW provider.
    let finishInFlightHandoff = null;
    nextResponder = (opts) => {
      let handoffActive = true;
      finishInFlightHandoff = () => {
        handoffActive = false;
        opts.onMessage({
          type: 'assistant',
          uuid: 'cx-handoff',
          session_id: 'codex-thread-1',
          message: { role: 'assistant', content: [{ type: 'text', text: 'Memo from Codex before Bubble takeover.' }] },
        });
        opts.onMessage({ type: 'result', subtype: 'success', uuid: 'cx-h-res', session_id: 'codex-thread-1' });
      };
      return {
        onSteer: () => {
          if (handoffActive) {
            throw new Error('concurrent user prompt must NOT steer into the outgoing handoff runner');
          }
        },
      };
    };

    const inFlightSwitch = invokeIpc('main-bot-set-provider', 'bubble');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(typeof finishInFlightHandoff, 'function', 'outgoing silent handoff turn is in flight');

    // Prepare responder for the queued user message once Bubble takes over:
    nextResponder = (opts) => {
      queueMicrotask(() => {
        opts.onMessage({ type: 'system', subtype: 'init', session_id: 'bubble-thread-2', uuid: 'init-b2' });
        opts.onMessage({
          type: 'assistant',
          uuid: 'b2-reply',
          session_id: 'bubble-thread-2',
          message: { role: 'assistant', content: [{ type: 'text', text: 'Handled on Bubble!' }] },
        });
        opts.onMessage({ type: 'result', subtype: 'success', uuid: 'b2-res', session_id: 'bubble-thread-2' });
      });
    };

    const eventsBeforeConcurrent = windowEvents.length;
    const concurrentUserSend = sendClientEvent({
      type: 'session.continue',
      payload: { sessionId: mainId, prompt: 'Concurrent user message sent during handoff' },
    });
    await new Promise((r) => setTimeout(r, 15));
    // Now finish the outgoing silent handoff turn:
    finishInFlightHandoff();
    const swConcurrent = await inFlightSwitch;
    await concurrentUserSend;
    await new Promise((r) => setTimeout(r, 30));

    assert.equal(swConcurrent.ok, true);
    const historyAfterConcurrent = store.getSessionHistory(mainId);
    assert.ok(
      historyAfterConcurrent.some(
        (m) => m.type === 'user_prompt' && m.prompt === 'Concurrent user message sent during handoff',
      ),
      'concurrent user prompt was persisted to SQLite history',
    );
    assert.ok(
      windowEvents
        .slice(eventsBeforeConcurrent)
        .some(
          (e) =>
            e.type === 'stream.user_prompt' &&
            e.payload?.sessionId === mainId &&
            e.payload?.prompt === 'Concurrent user message sent during handoff',
        ),
      'concurrent user prompt was broadcast visibly to the window',
    );
    const bubbleTakeoverRun = dispatchedRuns.at(-1);
    assert.equal(bubbleTakeoverRun.provider, 'bubble', 'concurrent user prompt ran on the NEW provider');
    assert.match(bubbleTakeoverRun.prompt, /Memo from Codex before Bubble takeover\./);

    // 14. Silent handoff timeout stop on a two-phase provider (Codex):
    //     - Does NOT broadcast 'stopping' or persist/broadcast "Codex did not confirm the stop..."
    //     - Delayed setTimeout(..., 0) stop settlement does NOT clobber reports delivered after mainBotHandoffDone.
    nextResponder = (opts) => {
      queueMicrotask(() => {
        opts.onMessage({
          type: 'assistant',
          uuid: 'b2-to-codex-h',
          session_id: 'bubble-thread-2',
          message: { role: 'assistant', content: [{ type: 'text', text: 'Quick handoff to Codex.' }] },
        });
        opts.onMessage({ type: 'result', subtype: 'success', uuid: 'b2-to-codex-res', session_id: 'bubble-thread-2' });
      });
    };
    await invokeIpc('main-bot-set-provider', 'codex');
    nextResponder = (opts) => {
      queueMicrotask(() => {
        opts.onMessage({ type: 'system', subtype: 'init', session_id: 'codex-thread-timeout', uuid: 'init-cxt' });
        opts.onMessage({
          type: 'assistant',
          uuid: 'cxt-reply',
          session_id: 'codex-thread-timeout',
          message: { role: 'assistant', content: [{ type: 'text', text: 'Codex active.' }] },
        });
        opts.onMessage({ type: 'result', subtype: 'success', uuid: 'cxt-res', session_id: 'codex-thread-timeout' });
      });
    };
    await sendClientEvent({
      type: 'session.continue',
      payload: { sessionId: mainId, prompt: 'Warm up Codex thread' },
    });
    await new Promise((r) => setTimeout(r, 30));

    // Seed an armed child task report that will finish while Codex's silent handoff is hung:
    const childTask = store.createSession({ title: 'Child report task', cwd: root, provider: 'codex' });
    store.addMessage(childTask.id, { type: 'user_prompt', prompt: 'Do child task', createdAt: Date.now() - 100 });
    store.addMessage(childTask.id, {
      type: 'assistant',
      uuid: 'child-ans',
      session_id: 'child-s',
      message: { role: 'assistant', content: [{ type: 'text', text: 'Child work complete.' }] },
      createdAt: Date.now() - 50,
    });
    mainBotStore.record({
      taskId: childTask.id,
      title: 'Child report task',
      device: 'Mac',
      project: null,
      agent: 'Codex',
      goal: 'Child report task',
      origin: 'started',
      at: Date.now() - 100,
    });
    mainBotStore.arm({
      taskId: childTask.id,
      title: 'Child report task',
      device: 'Mac',
      at: Date.now() - 100,
      ran: { agent: 'Codex', model: null },
    });

    const originalHandoffMs = MAIN_BOT_LIMITS.handoffMs;
    MAIN_BOT_LIMITS.handoffMs = 35;
    let interruptAndSettleCalled = false;
    try {
      const eventsBeforeTimeout = windowEvents.length;
      // Outgoing Codex handoff runner hangs forever; if two-phase stop were called, it would return confirmed: false.
      nextResponder = () => ({
        interruptAndSettle: async () => {
          interruptAndSettleCalled = true;
          await new Promise((r) => setTimeout(r, 20));
          return { confirmed: false };
        },
      });
      const timeoutSwitch = invokeIpc('main-bot-set-provider', 'bubble');
      await new Promise((r) => setTimeout(r, 10));
      // Child task finishes while handoff is hung -> report is queued for mainBotHandoffDone()!
      const { noteMainBotTurnEnded: notifyTurnEnd } = require(join(
        repoRoot,
        'dist-electron/electron/libs/main-bot/index.js',
      ));
      notifyTurnEnd(childTask.id, 'completed');

      // Prepare Bubble to receive the auto-delivered report right after timeout completes:
      let reportRunPrompt = '';
      nextResponder = (opts) => {
        reportRunPrompt = opts.prompt;
        queueMicrotask(() => {
          opts.onMessage({ type: 'system', subtype: 'init', session_id: 'bubble-after-timeout', uuid: 'init-bat' });
          opts.onMessage({
            type: 'assistant',
            uuid: 'bat-reply',
            session_id: 'bubble-after-timeout',
            message: { role: 'assistant', content: [{ type: 'text', text: 'Child report summarized.' }] },
          });
          // Delay completion slightly so the timed-out handoff's setTimeout(..., 0) runs while this report turn is busy!
          setTimeout(() => {
            opts.onMessage({ type: 'result', subtype: 'success', uuid: 'bat-res', session_id: 'bubble-after-timeout' });
          }, 35);
        });
      };

      const swTimeout = await timeoutSwitch;
      assert.equal(swTimeout.ok, true);
      await new Promise((r) => setTimeout(r, 90));

      assert.equal(interruptAndSettleCalled, false, 'silent handoff timeout hard-aborts without two-phase stop');
      const timeoutEvents = windowEvents.slice(eventsBeforeTimeout).filter((e) => e.payload?.sessionId === mainId);
      assert.equal(
        timeoutEvents.some((e) => e.type === 'session.status' && e.payload.status === 'stopping'),
        false,
        'silent handoff timeout never broadcasts stopping status',
      );
      const storedTexts = JSON.stringify(store.getSessionHistory(mainId));
      assert.doesNotMatch(
        storedTexts,
        /did not confirm the stop/,
        'silent handoff timeout never persists unconfirmed-stop warning in chat',
      );
      assert.match(reportRunPrompt, /Child work complete\./, 'queued child report delivered to Bubble after timeout');
      assert.equal(mainBotStore.meta('brief_pending'), null, 'completed report turn on Bubble settled brief_pending');
    } finally {
      MAIN_BOT_LIMITS.handoffMs = originalHandoffMs;
    }

    // 15. Legacy persisted handoff search filtering & empty-page pagination backfill:
    const searchMain = store.createSession({ title: 'Aegis Search Check', cwd: root, provider: 'bubble', isChat: true });
    // Temporarily test on the actual main session (`mainId`, which has `session_role = 'main'`):
    const baseTs = Date.now() + 10_000;
    store.addMessage(mainId, { type: 'user_prompt', prompt: 'UniqueAlphaMilestone before legacy handoff', createdAt: baseTs + 1 });
    store.addMessage(mainId, {
      type: 'assistant',
      uuid: 'leg-a1',
      session_id: 's',
      message: { role: 'assistant', content: [{ type: 'text', text: 'Alpha milestone acknowledged.' }] },
      createdAt: baseTs + 2,
    });
    store.addMessage(mainId, { type: 'result', subtype: 'success', uuid: 'leg-r1', session_id: 's', createdAt: baseTs + 3 });
    // 4-row legacy persisted handoff turn:
    store.addMessage(mainId, {
      type: 'user_prompt',
      prompt: 'Handoff to UniqueTargetAgentX',
      workflowPrompt: 'follow-up',
      createdAt: baseTs + 4,
    });
    store.addMessage(mainId, {
      type: 'assistant',
      uuid: 'leg-h1',
      session_id: 's',
      message: { role: 'assistant', content: [{ type: 'text', text: 'Checking notes before handoff...' }] },
      createdAt: baseTs + 5,
    });
    store.addMessage(mainId, {
      type: 'assistant',
      uuid: 'leg-h2',
      session_id: 's',
      message: {
        role: 'assistant',
        content: [{ type: 'text', text: 'Open user request to handle right away: UniqueSecretLegacyMemoToken' }],
      },
      createdAt: baseTs + 6,
    });
    store.addMessage(mainId, { type: 'result', subtype: 'success', uuid: 'leg-hr', session_id: 's', createdAt: baseTs + 7 });
    // Post-handoff normal turn:
    store.addMessage(mainId, { type: 'user_prompt', prompt: 'UniqueBetaMilestone after legacy handoff', createdAt: baseTs + 8 });
    store.addMessage(mainId, {
      type: 'assistant',
      uuid: 'leg-b1',
      session_id: 's',
      message: { role: 'assistant', content: [{ type: 'text', text: 'Beta milestone acknowledged.' }] },
      createdAt: baseTs + 9,
    });
    store.addMessage(mainId, { type: 'result', subtype: 'success', uuid: 'leg-r2', session_id: 's', createdAt: baseTs + 10 });
    void searchMain;

    // Global chat search filters out both the legacy handoff prompt and its memo reply, while keeping real turns:
    assert.deepEqual(store.searchChatMessages('UniqueSecretLegacyMemoToken'), []);
    assert.deepEqual(store.searchChatMessages('UniqueTargetAgentX'), []);
    const alphaHits = store.searchChatMessages('UniqueAlphaMilestone');
    assert.equal(alphaHits.length, 1);
    assert.equal(alphaHits[0].sessionId, mainId);

    // load-session-history-around rejects hidden legacy handoff anchors instead of returning an anchorless page:
    await assert.rejects(
      () => invokeIpc('load-session-history-around', mainId, baseTs + 6, 5, 5),
      /Target message not found/,
    );

    // Small-limit pagination (limit = 2) stepping backwards across the 4-row legacy handoff turn
    // automatically backfills older visible messages instead of returning an empty `messages: []` stall page:
    const historySource = new AegisDbHistorySource();
    const mainRow = store.getSession(mainId);
    const unifiedMain = toUnifiedSessionRecord(mainRow);
    const latestPage = await ipc.loadVisibleSessionHistoryPage(mainRow, historySource, unifiedMain, null, 3);
    assert.equal(latestPage.messages.length, 3);
    assert.equal(latestPage.messages[0].prompt, 'UniqueBetaMilestone after legacy handoff');
    assert.ok(latestPage.cursor !== null && latestPage.hasMore === true);

    // Raw 2-row slice right before latestPage.cursor lands strictly inside [leg-h1, leg-h2, leg-hr],
    // so without backfill it would return [] — with backfill it steps past all 4 legacy handoff rows
    // and returns the older UniqueAlphaMilestone turn rows!
    const olderPage = await invokeIpc('load-older-session-history', mainId, latestPage.cursor, 2);
    assert.ok(olderPage.messages.length > 0, 'load-older-session-history backfills past empty stripped pages');
    assert.equal(
      olderPage.messages.some(
        (m) => JSON.stringify(m).includes('UniqueSecretLegacyMemoToken') || JSON.stringify(m).includes('UniqueTargetAgentX'),
      ),
      false,
      'backfilled page contains zero legacy handoff rows',
    );
    assert.ok(
      olderPage.messages.some((m) => JSON.stringify(m).includes('Alpha milestone acknowledged.')),
      'backfilled page surfaces the preceding visible turn',
    );

    // A steer on the first row of a page belongs to the preceding remote turn.
    const refs = [{sessionId:'rh-abcdef123456-22222222-2222-4222-8222-222222222222',
      device:'Test Mac', name:'failure.png', path:'/tmp/failure.png', messageId:'shot'}];
    store.addMessage(mainId,{type:'user_prompt',prompt:'Task report: Test',workflowPrompt:'follow-up',reportPictures:refs,createdAt:baseTs+11});
    store.addMessage(mainId,{type:'user_prompt',prompt:'more',steer:true,createdAt:baseTs+12});
    store.addMessage(mainId,{type:'user_prompt',prompt:'original',steer:true,createdAt:baseTs+13});
    store.addMessage(mainId,{type:'assistant',uuid:'steer-answer',createdAt:baseTs+14,
      message:{role:'assistant',content:[{type:'text',text:'`/tmp/failure.png`'}]}});
    const cut = await ipc.loadVisibleSessionHistoryPage(mainRow,historySource,unifiedMain,null,2);
    assert.equal(cut.messages[0].steer,true);
    assert.deepEqual(cut.messages[0].reportPictures,refs);
    console.log('PASS N5: paginated SQLite history starting on second steer retains report scope');

    // Even older unmarked ordinary replies must not go local just because
    // pagination or a fresh agent thread omitted the original report.
    store.addMessage(mainId,{type:'system',subtype:'context_refreshed',createdAt:baseTs+15});
    store.addMessage(mainId,{type:'user_prompt',prompt:'Show it again',createdAt:baseTs+16});
    store.addMessage(mainId,{type:'assistant',uuid:'context-answer',createdAt:baseTs+17,
      message:{role:'assistant',content:[{type:'text',text:'![image](/tmp/failure.png)'}]}});
    for (const size of [1,2,3]) {
      const page = await ipc.loadVisibleSessionHistoryPage(mainRow,historySource,unifiedMain,null,size);
      assert.deepEqual(page.messages.at(size===1 ? -1 : -2).reportPictures,[], 'no authority from hidden report');
    }
    store.addMessage(mainId,{type:'user_prompt',prompt:'Task report: Local',workflowPrompt:'follow-up',reportPictures:null,createdAt:baseTs+18});
    store.addMessage(mainId,{type:'assistant',uuid:'local-answer',createdAt:baseTs+19,
      message:{role:'assistant',content:[{type:'text',text:'![local](/tmp/failure.png)'}]}});
    const localPage = await ipc.loadVisibleSessionHistoryPage(mainRow,historySource,unifiedMain,null,1);
    assert.equal(localPage.messages[0].reportPictures ?? null,null);
    console.log('PASS F1: paginated follow-up after context refresh stays guarded, explicit local report stays local');

  } finally {
    Module._load = originalModuleLoad;
    try {
      ipcCleanup?.();
    } catch {
      // ignore teardown errors
    }
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key];
    }
    Object.assign(process.env, savedEnv);
  }

  disposeSessionHttpServer();
  console.log('main-bot-multi-agent: ok');
} finally {
  Module._load = originalModuleLoad;
  // The real handlers probe the agents' CLIs, and one of those may still be
  // writing its cache under the temporary HOME while the folder is removed.
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
process.exit(0);
