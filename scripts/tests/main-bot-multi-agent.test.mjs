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
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const root = mkdtempSync(join(tmpdir(), 'aegis-main-bot-multi-'));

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
  const { MAIN_BOT_LIMITS, mainBotHandoffLabel, mainBotHandoffPrompt, mainBotHandoffTarget } = require('../../dist-electron/shared/main-bot.js');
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

  disposeSessionHttpServer();
  console.log('main-bot-multi-agent: ok');
} finally {
  rmSync(root, { recursive: true, force: true });
}
process.exit(0);
