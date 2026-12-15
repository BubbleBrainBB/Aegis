#!/usr/bin/env node
// Wiring checks for the DeepSeek Harness SDK adapter (verify-pi-sdk-adapter
// style). The SDK wire streams the full session log; these checks pin the
// adapter to that contract and to the registration surface.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const root = process.cwd();
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

// ── SDK dependency ──────────────────────────────────────────────────────────
const rootPkg = JSON.parse(read('package.json'));
assert.ok(
  rootPkg.dependencies?.['@deepseek-ai/dsh-sdk-client'],
  'package.json must depend on @deepseek-ai/dsh-sdk-client (pinned rc)'
);

// ── Launch profile fixture ──────────────────────────────────────────────────
const profilePkg = JSON.parse(read('dev-fixtures/deepseek-harness/package.json'));
assert.ok(
  profilePkg.dependencies?.['@deepseek-ai/dsh-sdk-jsonrpc-server'] &&
    profilePkg.dependencies?.['@deepseek-ai/dsh-llm-deepseek'] &&
    profilePkg.dependencies?.['@deepseek-ai/dsh-mcp-client'] === rootPkg.dependencies['@deepseek-ai/dsh-sdk-client'] &&
    profilePkg.dependencies?.['@deepseek-ai/dsh-bash-sandbox'] &&
    profilePkg.dependencies?.['@deepseek-ai/dsh-fs-sandbox'],
  'deepseek-harness profile must compose the SDK server, DeepSeek/MCP adapters and sandboxed tool stack'
);
const cordisYml = read('dev-fixtures/deepseek-harness/cordis.yml');
assert.ok(
  cordisYml.includes("name: '@deepseek-ai/dsh-sdk-jsonrpc-server'") &&
    cordisYml.includes("name: '@deepseek-ai/dsh-llm-deepseek'") &&
    cordisYml.includes('models:') &&
    cordisYml.includes('DSH_PERMISSION_MODE') &&
    cordisYml.includes('DSH_REASONING_EFFORT') &&
    cordisYml.includes('DSH_CWD') &&
    cordisYml.includes("policy: !!js \"process.env.AEGIS_DSH_APPROVAL_POLICY === 'ask' ? 'ask' : 'never'\""),
  'profile cordis.yml must mount the SDK server, model catalog, env-driven sandbox, and refuse approvals unless Aegis says it can ask'
);
assert.ok(
  cordisYml.includes("name: '@deepseek-ai/dsh-skill-filesystem'") &&
    cordisYml.includes("name: '@deepseek-ai/dsh-tool-skill'"),
  'profile must mount the Harness filesystem skill provider and native /name invocation tool'
);
assert.ok(
  cordisYml.includes('AEGIS_DSH_AGENT_PRESET') &&
    cordisYml.includes("name: '@deepseek-ai/dsh-tool-executor-native'") &&
    cordisYml.includes("name: '@deepseek-ai/dsh-tool-executor-ptc'") &&
    profilePkg.dependencies?.['@deepseek-ai/dsh-tool-executor-native'] &&
    profilePkg.dependencies?.['@deepseek-ai/dsh-tool-executor-ptc'] &&
    cordisYml.includes("name: '@deepseek-ai/dsh-ptc-runtime-node'") &&
    cordisYml.includes("name: '@deepseek-ai/dsh-tool-bash-persistent'") &&
    cordisYml.includes("name: '@deepseek-ai/dsh-tool-str-replace-editor'") &&
    cordisYml.includes("name: '@deepseek-ai/dsh-tool-cordis'"),
  'profile must compose real Standard, PTC, Minimal and Creator runtime capabilities'
);
assert.ok(
  fs.existsSync(path.join(root, 'dev-fixtures/deepseek-harness/runtime-bin.mjs')) &&
    fs.existsSync(path.join(root, 'dev-fixtures/deepseek-harness/runtime-resume-shim.mjs')),
  'profile must ship the app-boot runtime bin and native-resume shim'
);
const runtimeBin = read('dev-fixtures/deepseek-harness/runtime-bin.mjs');
const resumeShim = read('dev-fixtures/deepseek-harness/runtime-resume-shim.mjs');
assert.ok(
  runtimeBin.includes('installDeepseekSdkResumeShim') &&
    resumeShim.includes('createSession.call(server, sessionId, true)') &&
    resumeShim.includes('AEGIS_DSH_RESUME_SESSION_ID') &&
    resumeShim.includes('AEGIS_DSH_RESUME_CWD_MISMATCH'),
  'runtime must resume stored same-cwd sessions and reject unsafe fallback cases explicitly'
);
const streamShim = read('dev-fixtures/deepseek-harness/runtime-stream-shim.mjs');
assert.ok(
  runtimeBin.includes('installDeepseekSdkStreamShim') &&
    streamShim.includes("'agent/assistant-stream'") &&
    streamShim.includes("ASSISTANT_STREAM_METHOD = 'aegis.assistant.stream'") &&
    read('src/electron/libs/provider/deepseek-sdk-adapter.ts').includes("DEEPSEEK_ASSISTANT_STREAM_METHOD = 'aegis.assistant.stream'"),
  'runtime must forward live assistant deltas on the notification the adapter streams from'
);

// ── Settings / runtime probe ────────────────────────────────────────────────
const cli = read('src/electron/libs/deepseek-cli.ts');
assert.ok(
  cli.includes("'runtime-bin.mjs'") &&
    cli.includes('AEGIS_DSH_PROFILE_DIR') &&
    cli.includes("'dev-fixtures', 'deepseek-harness'"),
  'deepseek-cli must resolve the launch profile (env override + dev fixture)'
);
assert.ok(
  cli.includes('DEEPSEEK_API_KEY') &&
    cli.includes("'.dsh'") &&
    cli.includes("'.credentials.yaml'") &&
    !cli.includes("'.deepseek'") &&
    !cli.includes("'config.toml'") &&
    cli.includes('DSH_PERMISSION_MODE') &&
    cli.includes('AEGIS_DSH_AGENT_PRESET') &&
    cli.includes('DSH_REASONING_EFFORT') &&
    cli.includes('DSH_CWD'),
  'deepseek-cli must resolve the API key (Aegis store + env + dsh credentials; the unrelated ~/.deepseek/config.toml must stay ignored) and build the runtime env'
);
assert.ok(
  cli.includes('getDeepseekModelConfig') && cli.includes('dsh-llm-deepseek'),
  'deepseek-cli must derive the model catalog from the profile cordis.yml'
);

const runtimeDirectory = read('src/electron/libs/agent-runtime-directory.ts');
assert.ok(
  runtimeDirectory.includes('probeDeepseek') &&
    runtimeDirectory.includes("['deepseek', probeDeepseek()]") &&
    /deepseek:\s*\{/.test(runtimeDirectory),
  'runtime directory must probe DeepSeek (profile + API key, file checks only)'
);

// ── Loader + adapter contract ───────────────────────────────────────────────
const loader = read('src/electron/libs/provider/deepseek-sdk-loader.ts');
assert.ok(
  loader.includes("return import(specifier)") &&
    loader.includes('@deepseek-ai/dsh-sdk-client') &&
    loader.includes('DeepSeekHarness'),
  'loader must dynamically import the ESM SDK and expose DeepSeekHarness'
);

const adapter = read('src/electron/libs/provider/deepseek-sdk-adapter.ts');
assert.ok(
  adapter.includes("readonly provider: ProviderKind = 'deepseek'") &&
    adapter.includes('loadDeepseekSdk'),
  'adapter must register provider=deepseek over the SDK loader'
);
assert.ok(
  adapter.includes('mcpServers: true') &&
    adapter.includes('createDeepseekMcpRuntimeConfig') &&
    adapter.includes('runtimeConfig.configPath') &&
    adapter.includes('disposeRuntimeConfig'),
  'adapter must launch and clean up a per-workspace Cordis composition containing MCP bridges'
);

// Real runtime config generation: global/project settings are converted into
// official bridge instances without writing secrets into the checked-in base.
const deepseekMcp = require(
  path.join(root, 'dist-electron', 'electron', 'libs', 'deepseek-mcp-settings.js')
);
const generatedMcpProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-dsh-mcp-profile-'));
try {
  fs.mkdirSync(
    path.join(generatedMcpProfile, 'node_modules', '@deepseek-ai', 'dsh-mcp-client'),
    { recursive: true }
  );
  fs.writeFileSync(path.join(generatedMcpProfile, 'cordis.yml'), cordisYml);
  const generatedMcp = deepseekMcp.createDeepseekMcpRuntimeConfig(
    generatedMcpProfile,
    '/workspace',
    {
      'local tools': {
        type: 'stdio',
        command: 'node',
        args: ['server.mjs'],
        env: { TOKEN: 'probe' },
      },
      remote: {
        type: 'http',
        url: 'http://127.0.0.1:9876/mcp',
        headers: { Authorization: 'Bearer probe' },
      },
      disabled: { type: 'stdio', command: 'false', enabled: false },
    }
  );
  try {
    const generated = fs.readFileSync(generatedMcp.configPath, 'utf8');
    assert.ok(
      generated.includes("name: \"@deepseek-ai/dsh-mcp-client\"") &&
        generated.includes('transport: stdio') &&
        generated.includes('transport: streamable-http') &&
        generated.includes('local_tools_') &&
        generated.includes("=== 'minimal'") &&
        !generated.includes('command: \"false\"'),
      'runtime config must bridge enabled stdio/http servers and preserve Minimal isolation'
    );
  } finally {
    const generatedPath = generatedMcp.configPath;
    generatedMcp.dispose();
    assert.equal(fs.existsSync(generatedPath), false, 'generated MCP config must be disposable');
  }
} finally {
  fs.rmSync(generatedMcpProfile, { recursive: true, force: true });
}

const mcpSettingsSource = read('src/ui/components/settings/McpSettings.tsx');
const ipcMcpSource = read('src/electron/ipc-handlers.ts');
assert.ok(
  mcpSettingsSource.includes("label: 'DeepSeek Harness'") &&
    mcpSettingsSource.includes("id: 'deepseek-global'") &&
    mcpSettingsSource.includes('deepseekGlobalServers: nextServers') &&
    ipcMcpSource.includes('saveDeepseekGlobalMcpServers') &&
    ipcMcpSource.includes('saveDeepseekProjectMcpServers') &&
    ipcMcpSource.includes('flushDeepseekRunners()'),
  'MCP settings must expose DeepSeek global config, preserve project config APIs, and retire stale runtimes on save'
);
assert.ok(
  deepseekMcp.toDeepseekMcpServerName('aegis-browser') === 'aegis-browser' &&
    read('src/electron/libs/deepseek-mcp-settings.ts').includes(
      'merged[BROWSER_USE_SERVER_NAME] = globalServers[BROWSER_USE_SERVER_NAME]'
    ),
  'the app-owned browser MCP namespace must survive project-level merging'
);
assert.ok(
  adapter.includes('listDeepseekSkills') &&
    adapter.includes('supportsSkillDiscovery: true') &&
    adapter.includes("source: 'deepseek-harness'"),
  'adapter must expose the Harness filesystem skill catalog to the composer'
);
assert.ok(
  adapter.includes("'reasoning-delta'") &&
    adapter.includes("'text-delta'") &&
    adapter.includes('thinking_delta') &&
    adapter.includes('text_delta'),
  'adapter must stream reasoning and text deltas from assistant/chunk events'
);
assert.ok(
  adapter.includes('registerDeepseekStarted') &&
    adapter.includes('parentToolUseId') &&
    adapter.includes('namespaceDeepseekToolId') &&
    adapter.includes("'subagent.started'") &&
    adapter.includes('flushSubagentBuffer'),
  'adapter must nest child-session traces under a uniquely bound subagent tool_use'
);
assert.ok(
  /enableRunInBackground:\s*false/.test(cordisYml),
  'profile must disable background subagent delegation until the SDK exposes a parentToolCallId'
);
assert.ok(
  adapter.includes("'request/context'") &&
    adapter.includes("subtype: 'token_usage'") &&
    adapter.includes('contextWindow'),
  'adapter must emit the codex-style context ring from request/context + usage'
);
assert.ok(
  adapter.includes('usageByStep') &&
    adapter.includes('turn.usageByStep.get(key)') &&
    adapter.includes('estimateDeepseekUsageCost') &&
    !adapter.includes('turn.usage.output + turn.usage.reasoning'),
  'adapter must de-duplicate duplicated usage samples, estimate cost, and not double-count reasoning'
);
assert.ok(
  adapter.includes("type: 'result'") &&
    adapter.includes("'turn/end'") &&
    adapter.includes('this.sessions.get(input.threadId) !== active'),
  'adapter must synthesize a turn-terminal result from turn/end with the stale-session guard'
);
assert.ok(
  adapter.includes('harness.close()') &&
    adapter.includes('active.closed = true') &&
    adapter.includes('ELECTRON_RUN_AS_NODE') &&
    adapter.includes('Do not synthesize interrupted tool_result'),
  'adapter must interrupt by closing the runtime (no wire cancel) and launch the bin as plain node'
);
assert.ok(
  adapter.includes('subscribeSessionTree') &&
    adapter.includes('turnInFlight') &&
    adapter.includes('client.prompt('),
  'adapter must steer mid-turn via inbox enqueue over a persistent session-tree subscription'
);
assert.ok(
  !adapter.includes('onNotification: (notification)'),
  'events must ride the persistent subscription, never the per-run observer (steer-race safety)'
);
// Approvals: the policy, the handshake flag and the handler are set in one
// place, and only an explicit allow grants a call. verify:harness-approvals
// exercises the behavior against the real runtime.
assert.ok(
  adapter.includes("AEGIS_DSH_APPROVAL_POLICY: approvals ? 'ask' : 'never'") &&
    adapter.includes('approvalRequests: approvals') &&
    adapter.includes('harness.client.onRequest(') &&
    adapter.includes("APPROVAL_METHOD = 'approval/request'") &&
    adapter.includes("type: 'permission_request'") &&
    adapter.includes("type: 'permission_dismissed'") &&
    adapter.includes("pending.settle(allowed ? 'allowed-once' : 'rejected')") &&
    !/settle\('allowed-once'\)/.test(adapter),
  'adapter must answer approval/request from a permission card and never grant one on its own'
);

// ── Provider registration ───────────────────────────────────────────────────
const agentLoop = read('src/electron/libs/agent-loop.ts');
assert.ok(
  agentLoop.includes('service.registerAdapter(new DeepseekSdkAdapter())') &&
    agentLoop.includes('deepseekPermissionMode: options.deepseekPermissionMode') &&
    agentLoop.includes("sendOptions?.deepseekPermissionMode ?? options.deepseekPermissionMode") &&
    agentLoop.includes('deepseekReasoningEffort: options.deepseekReasoningEffort') &&
    agentLoop.includes("sendOptions?.deepseekReasoningEffort ?? options.deepseekReasoningEffort"),
  'agent-loop must register the adapter and forward DeepSeek runtime options on start and warm send'
);

const service = read('src/electron/libs/provider/service.ts');
assert.ok(service.includes("provider === 'deepseek'"), 'isProviderKind must accept deepseek');

const providerTypes = read('src/electron/libs/provider/types.ts');
const sharedTypes = read('src/shared/types.ts');
assert.ok(
  /ProviderKind =[^;]*'deepseek'/.test(providerTypes) &&
    /AgentProvider =[^;]*'deepseek'/.test(sharedTypes) &&
    sharedTypes.includes("'deepseek_local'") &&
    sharedTypes.includes('DeepseekPermissionMode') &&
    sharedTypes.includes("DeepseekAgentPreset = 'standard' | 'code' | 'minimal' | 'cordis'") &&
    sharedTypes.includes("DeepseekReasoningEffort = 'off' | 'low' | 'high' | 'max'"),
  'provider/shared types must include DeepSeek identity, presets, permissions and reasoning tiers'
);
assert.ok(
  /token_usage[\s\S]{0,200}'codex' \| 'kimi' \| 'grok' \| 'deepseek'/.test(sharedTypes),
  'token_usage message provider union must include deepseek'
);

const warmSend = read('src/electron/libs/warm-send-options.ts');
assert.ok(
  warmSend.includes("'deepseekPermissionMode'") &&
    warmSend.includes('deepseekPermissionMode: next.deepseekPermissionMode') &&
    warmSend.includes("'deepseekReasoningEffort'") &&
    warmSend.includes('deepseekReasoningEffort: next.deepseekReasoningEffort'),
  'warm-send envelope must carry DeepSeek runtime options unconditionally'
);

const sessionStore = read('src/electron/libs/session-store.ts');
assert.ok(
  sessionStore.includes('deepseek_session_id TEXT') &&
    sessionStore.includes("ensureColumn('sessions', 'deepseek_session_id', 'TEXT')") &&
    sessionStore.includes('updateDeepseekSessionId') &&
    sessionStore.includes("'deepseek_local'"),
  'session store must persist deepseek session ids and source origin'
);
assert.ok(
  sessionStore.includes("provider === 'deepseek'") &&
    sessionStore.includes('official DeepSeek API prices') &&
    sessionStore.includes('weekday UTC peak hours') &&
    sessionStore.includes('deepseekScale(result, row.created_at)'),
  'DeepSeek Usage settings must label estimates and repair legacy doubled usage'
);
assert.ok(
  sessionStore.includes("deepseek_agent_preset TEXT DEFAULT 'standard'") &&
    sessionStore.includes("ensureColumn('sessions', 'deepseek_agent_preset'") &&
    sessionStore.includes('normalizeDeepseekAgentPreset(params.deepseekAgentPreset)'),
  'session store must persist and normalize the DeepSeek agent preset'
);

// Pricing is based on disjoint Harness buckets: uncached input, cache hits,
// and output. reasoningTokens is already included in outputTokens.
{
  const {
    estimateDeepseekUsageCost,
    isDeepseekPeakPeriod,
  } = require('../dist-electron/electron/libs/deepseek-pricing.js');
  const usage = {
    inputTokens: 1_000_000,
    cacheReadTokens: 1_000_000,
    outputTokens: 1_000_000,
    reasoningTokens: 500_000,
  };
  const closeTo = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12);

  closeTo(
    estimateDeepseekUsageCost('deepseek-v4-flash', usage, Date.parse('2026-08-14T12:00:00Z')),
    0.4228
  );
  closeTo(
    estimateDeepseekUsageCost('deepseek-v4-pro', usage, Date.parse('2026-08-14T12:00:00Z')),
    1.308625
  );
  assert.equal(isDeepseekPeakPeriod(Date.parse('2026-08-17T00:59:59Z')), false);
  assert.equal(isDeepseekPeakPeriod(Date.parse('2026-08-17T01:00:00Z')), true);
  assert.equal(isDeepseekPeakPeriod(Date.parse('2026-08-17T04:00:00Z')), false);
  assert.equal(isDeepseekPeakPeriod(Date.parse('2026-08-17T06:00:00Z')), true);
  assert.equal(isDeepseekPeakPeriod(Date.parse('2026-08-17T10:00:00Z')), false);
  closeTo(
    estimateDeepseekUsageCost('deepseek-v4-flash', usage, Date.parse('2026-08-17T02:00:00Z')),
    1.774
  );
  closeTo(
    estimateDeepseekUsageCost('deepseek-v4-flash', usage, Date.parse('2026-08-17T05:00:00Z')),
    0.887
  );
  closeTo(
    estimateDeepseekUsageCost('deepseek-v4-pro', usage, Date.parse('2026-08-17T02:00:00Z')),
    5.324
  );
  closeTo(
    estimateDeepseekUsageCost('deepseek-v4-pro', usage, Date.parse('2026-08-17T05:00:00Z')),
    2.662
  );
  assert.equal(estimateDeepseekUsageCost('unknown-model', usage), null);
  assert.equal(estimateDeepseekUsageCost('deepseek-v4-flash-custom', usage), null);
  assert.equal(estimateDeepseekUsageCost('deepseek-flash', usage, NaN), null);
  for (const date of ['2026-09-12T02:00:00Z', '2026-09-13T07:00:00Z']) {
    assert.equal(isDeepseekPeakPeriod(Date.parse(date)), false, 'weekends are off-peak');
    closeTo(estimateDeepseekUsageCost('deepseek-flash', usage, Date.parse(date)), 0.753);
  }
  for (const model of ['deepseek-flash', 'deepseek-v4-flash', 'deepseek-v4-flash-vision-exp']) {
    const beforeCutover = estimateDeepseekUsageCost(model, usage, Date.parse('2026-09-10T02:00:00Z'));
    if (model === 'deepseek-v4-flash') closeTo(beforeCutover, 1.774);
    else assert.equal(beforeCutover, null);
    closeTo(estimateDeepseekUsageCost(model, usage, Date.parse('2026-09-10T05:00:00Z')), 0.753);
  }
  closeTo(estimateDeepseekUsageCost('deepseek-v4-flash', usage, Date.parse('2026-09-09T23:59:59Z')), 0.887);
  closeTo(estimateDeepseekUsageCost('deepseek-v4-flash', usage, Date.parse('2026-09-10T00:00:00Z')), 0.887);
  closeTo(estimateDeepseekUsageCost('deepseek-v4-pro', usage, Date.parse('2026-09-14T03:59:59Z')), 5.324);
  closeTo(estimateDeepseekUsageCost('deepseek-v4-pro', usage, Date.parse('2026-09-14T04:00:00Z')), 0.753);
  closeTo(estimateDeepseekUsageCost('deepseek-v4-pro', usage, Date.parse('2026-09-14T06:00:00Z')), 1.506);
  assert.equal(estimateDeepseekUsageCost('deepseek-flash', usage, Date.parse('2026-09-09T12:00:00Z')), null);

}

// The SDK publishes the same per-step usage on the streaming usage chunk and
// the committed assistant message. Exercise the adapter's last-wins fold so
// Settings and billing receive one sample, not two.
{
  const { DeepseekSdkAdapter } = require('../dist-electron/electron/libs/provider/deepseek-sdk-adapter.js');
  const adapterInstance = new DeepseekSdkAdapter();
  const emitted = [];
  adapterInstance.events.on('event', (event) => emitted.push(event));
  let active;
  const notify = (type, data) => adapterInstance.handleNotification(active, {
    method: 'session.event',
    params: {
      sessionId: 'provider-session',
      event: { type, data },
    },
  });
  const usage = { inputTokens: 100, outputTokens: 20, cacheReadTokens: 5, reasoningTokens: 7 };
  active = {
    threadId: 'thread-cost',
    providerSessionId: 'provider-session',
    status: 'running',
    cwd: '/tmp',
    model: 'deepseek-v4-flash',
    permissionMode: 'workspace-write',
    reasoningEffort: 'max',
    harness: {},
    subscription: { close() {} },
    session: {
      id: 'provider-session',
      async run() {
        notify('request/context', { contextWindow: 1_000_000 });
        notify('assistant/chunk', { turn: 1, step: 0, chunk: { type: 'usage', usage: { inputTokens: 200, outputTokens: 30, cacheReadTokens: 10 } } });
        notify('assistant/chunk', { turn: 1, step: 1, chunk: { type: 'usage', usage } });
        notify('assistant/message', { turn: 1, step: 1, message: { content: [] }, usage });
        notify('turn/end', { reason: { kind: 'completed' } });
        return {};
      },
    },
  };
  adapterInstance.sessions.set(active.threadId, active);
  await adapterInstance.sendTurn({ threadId: active.threadId, prompt: 'hello' });
  const resultEvent = emitted.find(
    (event) => event.type === 'message' && event.message?.type === 'result'
  );
  assert.ok(resultEvent, 'adapter must emit a result carrying priced usage');
  assert.deepEqual(resultEvent.message.usage, {
    input_tokens: 300,
    output_tokens: 50,
    cache_read_input_tokens: 15,
    reasoning_output_tokens: 7,
  });
  assert.ok(resultEvent.message.total_cost_usd > 0, 'known DeepSeek models must emit a positive cost');
  const snapshot = emitted.filter(e => e.message?.subtype === 'token_usage').at(-1).message.usage;
  assert.equal(snapshot.totalTokens, 125, 'context uses the latest request, not the cumulative billable total');
  assert.equal(snapshot.turnCostEstimate.usd, resultEvent.message.total_cost_usd);
  assert.equal(resultEvent.message.costEstimate.usd, resultEvent.message.total_cost_usd);
  assert.equal(resultEvent.message.usageAccounting, 'deepseek-step-last-wins-v1');
  const sample = active.turn.usageByStep.get('1:0');
  const at = sample.atMs;
  adapterInstance.setUsageSample(active, { turn: 1, step: 0 }, { inputTokens: 200, outputTokens: 30, cacheReadTokens: 10 });
  assert.equal(active.turn.usageByStep.get('1:0').atMs, at, 'dedup retains the sample pricing time');
  assert.equal(active.turn.latestUsageKey, '1:1', 'a late duplicate does not replace the latest context');
  active.turn.usageByStep.get('1:0').atMs = Date.parse('2026-09-10T03:59:59Z');
  active.turn.usageByStep.get('1:1').atMs = Date.parse('2026-09-10T04:00:00Z');
  assert(Math.abs(adapterInstance.turnCost(active).usd - ((200*.44+30*1.32+10*.014)+(100*.15+20*.6+5*.003))/1e6) < 1e-12);
  active.model = 'custom-unknown';
  emitted.length = 0;
  await adapterInstance.sendTurn({ threadId: active.threadId, prompt: 'unknown cost' });
  assert.equal(emitted.find(e => e.message?.type === 'result').message.costEstimate.usd, null);
  active.model = 'deepseek-flash';
  active.session.run = async () => { notify('assistant/chunk', { turn: 2, step: 1, chunk: { type: 'usage', usage } }); throw new Error('later request failed'); };
  emitted.length = 0;
  await adapterInstance.sendTurn({ threadId: active.threadId, prompt: 'failure after usage' });
  const failed = emitted.find(e => e.message?.type === 'result').message;
  assert.equal(failed.subtype, 'error'); assert.equal(failed.usage.input_tokens, 100);
  assert(failed.costEstimate.usd > 0, 'completed requests are retained even when a later request fails');

}

{
  const { DeepseekSdkAdapter } = require('../dist-electron/electron/libs/provider/deepseek-sdk-adapter.js');
  const adapterInstance = new DeepseekSdkAdapter();
  const emitted = [];
  adapterInstance.events.on('event', (event) => emitted.push(event));
  const active = {
    threadId: 'thread-subagent',
    providerSessionId: 'root-session',
    status: 'running',
    cwd: '/tmp',
    model: 'deepseek-v4-flash',
    permissionMode: 'workspace-write',
    reasoningEffort: 'max',
    harness: {},
    subscription: { close() {} },
    session: { id: 'root-session' },
  };
  adapterInstance.sessions.set(active.threadId, active);
  const notify = (method, params) => adapterInstance.handleNotification(active, { method, params });
  const sessionEvent = (sessionId, type, data, time = 1_000) =>
    notify('session.event', { sessionId, event: { type, time, data } });

  sessionEvent('root-session', 'tool/call', {
    turn: 1,
    step: 1,
    callId: 'spawn-1',
    name: 'subagent',
    arguments: JSON.stringify({ description: 'Explore', prompt: 'list files' }),
  });
  sessionEvent('child-1', 'assistant/chunk', {
    chunk: { type: 'text-delta', text: 'partial-nested' },
  }, 1_050);
  sessionEvent('child-1', 'assistant/message', {
    message: { id: 'child-msg', content: [{ type: 'text', text: 'Looking around.' }] },
  }, 1_100);
  notify('subagent.started', { parentSessionId: 'root-session', childSessionId: 'child-1' });
  sessionEvent('child-1', 'tool/call', {
    turn: 1,
    step: 1,
    callId: 'read-1',
    name: 'read',
    arguments: JSON.stringify({ path: 'README.md' }),
  }, 1_200);
  sessionEvent('child-1', 'tool/result', {
    message: {
      source: { callId: 'read-1' },
      content: [{ type: 'text', text: '# Hello' }],
    },
  }, 1_300);
  sessionEvent('root-session', 'tool/result', {
    message: {
      source: { callId: 'spawn-1' },
      content: [{ type: 'text', text: 'Found one file.' }],
    },
  }, 1_400);

  const messages = emitted
    .filter((event) => event.type === 'message')
    .map((event) => event.message);
  const spawn = messages.find((message) =>
    message.message?.content?.some((block) => block.type === 'tool_use' && block.name === 'subagent')
  );
  assert.equal(spawn?.message.content[0].id, 'root-session:spawn-1');
  const nestedText = messages.find((message) => message.parentToolUseId === 'root-session:spawn-1' && message.message?.content?.[0]?.type === 'text');
  assert.equal(nestedText?.message.content[0].text, 'Looking around.');
  const nestedTool = messages.find((message) =>
    message.parentToolUseId === 'root-session:spawn-1' &&
    message.message?.content?.some((block) => block.type === 'tool_use')
  );
  assert.equal(nestedTool?.message.content[0].id, 'child-1:read-1');
  const nestedResult = messages.find((message) =>
    message.parentToolUseId === 'root-session:spawn-1' &&
    message.message?.content?.some((block) => block.type === 'tool_result')
  );
  assert.equal(nestedResult?.message.content[0].tool_use_id, 'child-1:read-1');
  const spawnResult = messages.find((message) =>
    !message.parentToolUseId &&
    message.message?.content?.some((block) => block.type === 'tool_result')
  );
  assert.equal(spawnResult?.message.content[0].content, 'Found one file.');
  assert.equal(spawnResult?.message.content[0].tool_use_id, 'root-session:spawn-1');
  assert.equal(
    messages.filter((message) => message.type === 'stream_event').length,
    0,
    'P0 nested traces are committed messages only — child assistant/chunk must not emit live deltas'
  );
}

{
  const { DeepseekSdkAdapter } = require('../dist-electron/electron/libs/provider/deepseek-sdk-adapter.js');
  const adapterInstance = new DeepseekSdkAdapter();
  const emitted = [];
  adapterInstance.events.on('event', (event) => emitted.push(event));
  const active = {
    threadId: 'thread-parallel',
    providerSessionId: 'root-session',
    status: 'running',
    cwd: '/tmp',
    model: 'deepseek-v4-flash',
    permissionMode: 'workspace-write',
    reasoningEffort: 'max',
    harness: {},
    subscription: { close() {} },
    session: { id: 'root-session' },
  };
  adapterInstance.sessions.set(active.threadId, active);
  const notify = (method, params) => adapterInstance.handleNotification(active, { method, params });
  const sessionEvent = (sessionId, type, data) =>
    notify('session.event', { sessionId, event: { type, time: 1_000, data } });

  sessionEvent('root-session', 'tool/call', {
    turn: 2,
    step: 1,
    callId: 'spawn-a',
    name: 'subagent',
    arguments: JSON.stringify({ description: 'Explore', prompt: 'find todos' }),
  });
  sessionEvent('root-session', 'tool/call', {
    turn: 2,
    step: 1,
    callId: 'spawn-b',
    name: 'subagent',
    arguments: JSON.stringify({ description: 'Test', prompt: 'add coverage' }),
  });
  notify('subagent.started', { parentSessionId: 'root-session', childSessionId: 'child-a' });
  notify('subagent.started', { parentSessionId: 'root-session', childSessionId: 'child-b' });
  sessionEvent('child-b', 'subagent/descriptor', { label: 'Test' });
  sessionEvent('child-a', 'subagent/descriptor', { label: 'Explore' });
  sessionEvent('child-a', 'assistant/message', {
    message: { id: 'a-msg', content: [{ type: 'text', text: 'todos found' }] },
  });
  sessionEvent('child-b', 'assistant/message', {
    message: { id: 'b-msg', content: [{ type: 'text', text: 'tests added' }] },
  });

  const messages = emitted
    .filter((event) => event.type === 'message')
    .map((event) => event.message);
  const spawnMessage = messages.find((message) =>
    message.message?.content?.some((block) => block.type === 'tool_use' && block.name === 'subagent')
  );
  assert.equal(spawnMessage?.message.content.length, 2, 'same-step subagent calls share one assistant message');
  const explore = messages.find((message) => message.message?.content?.[0]?.text === 'todos found');
  const tests = messages.find((message) => message.message?.content?.[0]?.text === 'tests added');
  assert.equal(explore?.parentToolUseId, 'root-session:spawn-a');
  assert.equal(tests?.parentToolUseId, 'root-session:spawn-b');
}

const ipc = read('src/electron/ipc-handlers.ts');
assert.ok(
  ipc.includes("'get-deepseek-model-config'") &&
    ipc.includes('updateDeepseekSessionId') &&
    ipc.includes('formatDeepseekRuntimeBlockingMessage') &&
    ipc.includes('selectedDeepseekPermissionMode') &&
    ipc.includes('nextDeepseekPermissionMode') &&
    ipc.includes('deepseekPermissionModeChanged') &&
    ipc.includes('selectedDeepseekReasoningEffort') &&
    ipc.includes('nextDeepseekReasoningEffort') &&
    ipc.includes('deepseekReasoningEffortChanged'),
  'ipc-handlers must wire model config, init persistence, runtime gates and config-drift plumbing'
);

// ── Bridge + UI ─────────────────────────────────────────────────────────────
const preload = read('src/electron/preload.cts');
const typesDts = read('src/types.d.ts');
const uiTypes = read('src/ui/types.ts');
assert.ok(
  preload.includes("ipcRenderer.invoke('get-deepseek-model-config')") &&
    typesDts.includes('getDeepseekModelConfig') &&
    uiTypes.includes('DeepseekModelConfig'),
  'bridge chain must expose getDeepseekModelConfig end to end'
);
const slashSkills = read('src/ui/hooks/useProviderSlashSkills.ts');
const capabilityMenu = read('src/ui/hooks/useClaudeSkillAutocomplete.ts');
assert.ok(
  preload.includes("ipcRenderer.invoke('deepseek-list-skills'") &&
    typesDts.includes('listDeepseekSkills') &&
    ipc.includes("ipcMainHandle('deepseek-list-skills'") &&
    slashSkills.includes("'deepseek'") &&
    slashSkills.includes('window.electron.listDeepseekSkills') &&
    capabilityMenu.includes("provider === 'deepseek'"),
  'DeepSeek skill discovery must reach the shared slash menu through preload and IPC'
);

// Exercise the catalog mirror against the same project/user precedence and
// user-invocable policy used by dsh-skill-filesystem.
{
  const { listDeepseekSkills } = require('../dist-electron/electron/libs/deepseek-skills.js');
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-deepseek-skills-'));
  const project = path.join(tempRoot, 'project');
  const nestedCwd = path.join(project, 'packages', 'app');
  const dshHome = path.join(tempRoot, 'dsh-home');
  const agentsHome = path.join(tempRoot, 'agents-home');
  const writeSkill = (rootPath, directory, frontmatter) => {
    const skillDir = path.join(rootPath, directory);
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(path.join(skillDir, 'SKILL.md'), `---\n${frontmatter}\n---\nInstructions.\n`);
  };
  fs.mkdirSync(path.join(project, '.git'), { recursive: true });
  fs.mkdirSync(nestedCwd, { recursive: true });
  writeSkill(
    path.join(project, '.agents', 'skills'),
    'project-version',
    'name: shared-skill\ndescription: project wins'
  );
  writeSkill(
    path.join(agentsHome, 'skills'),
    'user-version',
    'name: shared-skill\ndescription: user loses'
  );
  writeSkill(
    path.join(dshHome, 'skills'),
    'model-only',
    'name: model-only\ndescription: hidden from slash\nuser-invocable: false'
  );

  const previousDshHome = process.env.DSH_HOME;
  const previousAgentsHome = process.env.DSH_AGENTS_HOME;
  process.env.DSH_HOME = dshHome;
  process.env.DSH_AGENTS_HOME = agentsHome;
  try {
    const skills = listDeepseekSkills(nestedCwd);
    assert.deepEqual(skills.map((skill) => skill.name), ['shared-skill']);
    assert.equal(skills[0].description, 'project wins');
    assert.equal(skills[0].scope, 'project-agents');
  } finally {
    if (previousDshHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previousDshHome;
    if (previousAgentsHome === undefined) delete process.env.DSH_AGENTS_HOME;
    else process.env.DSH_AGENTS_HOME = previousAgentsHome;
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

const providers = read('src/ui/utils/provider.ts') + read('src/ui/utils/provider-catalog.ts');
const picker = read('src/ui/components/ProviderPicker.tsx');
const onboarding = read('src/ui/components/onboarding/AgentOnboardingView.tsx');
const deepseekLogo = read('src/ui/components/DeepseekLogo.tsx');
const readiness = read('src/ui/hooks/useAgentReadiness.ts');
const composerSelection = read('src/ui/hooks/useComposerAgentSelection.ts');
const usage = read('src/ui/components/settings/ClaudeUsageSettings.tsx');
assert.ok(
    providers.includes("{ id: 'deepseek', label: 'DeepSeek Harness' }") &&
    picker.includes('DeepseekLogo') &&
    // Onboarding draws agent marks through the shared AgentProviderLogo.
    onboarding.includes('AgentProviderLogo') &&
    /case 'deepseek':\s*return <DeepseekLogo/.test(read('src/ui/components/AgentProviderLogo.tsx')) &&
    deepseekLogo.includes('<svg') &&
    deepseekLogo.includes('fill="currentColor"') &&
    deepseekLogo.includes('M23.748 4.482') &&
    !deepseekLogo.includes('maskImage') &&
    readiness.includes("{ provider: 'deepseek', label: 'DeepSeek Harness' }") &&
    composerSelection.includes('useDeepseekModelConfig') &&
    composerSelection.includes('savePreferredDeepseekModel') &&
    usage.includes("{ id: 'deepseek', title: 'DeepSeek Harness', logoSrc: deepseekLogo }") &&
    mcpSettingsSource.includes("label: 'DeepSeek Harness'"),
  'UI must identify the DeepSeek agent runtime as DeepSeek Harness across picker, onboarding, readiness, composer, MCP and usage settings'
);
assert.ok(
  // The model table's cost column names the basis; the total says when cost is unavailable.
  usage.includes('function costColumnLabel') &&
    usage.includes("report.costMode === 'partial'") &&
    usage.includes("report.costMode === 'unavailable'") &&
    usage.includes("'Unavailable'"),
  'Usage settings must distinguish estimated, partial and unavailable costs'
);

const contextUsage = read('src/ui/utils/context-usage.ts');
const promptInput = read('src/ui/components/PromptInput.tsx');
const appStore = read('src/ui/store/useAppStore.ts');
assert.ok(
  contextUsage.includes("message.provider === 'deepseek'") &&
    promptInput.includes('isDeepseekContextVisible') &&
    appStore.includes("provider === 'deepseek'"),
  'UI must render the deepseek context ring and hold the streaming buffer across tool interleaves'
);
assert.ok(
  /canSteerWhileRunning =[\s\S]{0,400}'deepseek'/.test(promptInput) &&
    ipc.includes('deepseekMidTurn'),
  'steer must be enabled end to end: composer queue/steer UI + mid-turn respawn guard'
);

// ── Composer permission picker (unified mapping) ────────────────────────────
// Per-provider mode lists live in the shared option maps the picker renders.
const unifiedPicker = read('src/ui/utils/permission-modes.ts');
const deepseekOptionsBlock =
  unifiedPicker.match(/DEEPSEEK_PERMISSION_MODE_OPTIONS[\s\S]*?\];/)?.[0] ?? '';
assert.ok(
  deepseekOptionsBlock.includes("'workspace-write'") &&
    deepseekOptionsBlock.includes("'danger-full-access'") &&
    deepseekOptionsBlock.includes("tone: 'full-access'"),
  'unified permission picker must map deepseek workspace-write + danger-full-access modes'
);
const permissionUtil = read('src/ui/utils/deepseek-permission.ts');
const newSession = read('src/ui/components/NewSessionView.tsx');
assert.ok(
  permissionUtil.includes('cowork.preferredDeepseekPermissionMode') &&
    composerSelection.includes('loadPreferredDeepseekPermissionMode') &&
    composerSelection.includes('setDeepseekPermissionMode') &&
    promptInput.includes('DEEPSEEK_PERMISSION_MODE_OPTIONS') &&
    promptInput.includes('agentSelection.deepseekPermissionMode') &&
    newSession.includes('DEEPSEEK_PERMISSION_MODE_OPTIONS') &&
    newSession.includes('agentSelection.deepseekPermissionMode'),
  'composer must render the deepseek picker and send the stored mode preference end to end'
);

// ── Composer reasoning picker ──────────────────────────────────────────────
const composerControls = read('src/ui/components/ComposerAgentControls.tsx');
const reasoningUtil = read('src/ui/utils/deepseek-reasoning.ts');
assert.ok(
  reasoningUtil.includes("'off'") &&
    reasoningUtil.includes("'low'") &&
    reasoningUtil.includes("'high'") &&
    reasoningUtil.includes("'max'") &&
    reasoningUtil.includes("DEFAULT_DEEPSEEK_REASONING_EFFORT: DeepseekReasoningEffort = 'max'") &&
    composerSelection.includes('loadPreferredDeepseekReasoningEffort') &&
    composerSelection.includes('setDeepseekReasoningEffort') &&
    composerControls.includes('DeepseekAgentSubContent') &&
    composerControls.includes('DEEPSEEK_REASONING_EFFORT_OPTIONS') &&
    promptInput.includes('agentSelection.deepseekReasoningEffort') &&
    newSession.includes('agentSelection.deepseekReasoningEffort'),
  'composer must offer off/low/high/max and send the persisted DeepSeek reasoning preference'
);
assert.ok(
  adapter.includes('normalizeDeepseekReasoningEffort') &&
    adapter.includes('buildDeepseekEnv({ cwd, permissionMode, agentPreset, reasoningEffort })') &&
    ipc.includes('(!deepseekMidTurn && deepseekReasoningEffortChanged)'),
  'DeepSeek reasoning changes must reach the runtime env and respawn outside an in-flight turn'
);

// ── Agent preset picker and fixed-session semantics ────────────────────────
const presetPicker = read('src/ui/components/DeepseekAgentPresetPicker.tsx');
const presetUtil = read('src/ui/utils/deepseek-agent-preset.ts');
assert.ok(
  presetPicker.includes("value: 'standard'") &&
    presetPicker.includes("value: 'code'") &&
    presetPicker.includes("value: 'minimal'") &&
    presetPicker.includes("value: 'cordis'") &&
    presetPicker.includes("label: 'PTC'") &&
    presetPicker.includes("label: 'Creator'") &&
    presetPicker.includes('readOnly') &&
    presetUtil.includes('cowork.preferredDeepseekAgentPreset'),
  'composer must expose all four presets and make the existing-session picker read-only'
);
assert.ok(
  composerSelection.includes('loadPreferredDeepseekAgentPreset') &&
    composerSelection.includes('setDeepseekAgentPreset') &&
    promptInput.includes('deepseekAgentPreset:') &&
    promptInput.includes('readOnly={!activeSession?.isDraft}') &&
    newSession.includes('agentSelection.deepseekAgentPreset') &&
    appStore.includes('deepseekAgentPreset: session.deepseekAgentPreset'),
  'preset selection must reach new-session IPC and round-trip through renderer session state'
);
assert.ok(
  adapter.includes('normalizeDeepseekAgentPreset(input.deepseekAgentPreset)') &&
    adapter.includes('buildDeepseekEnv({ cwd, permissionMode, agentPreset, reasoningEffort })') &&
    ipc.includes('normalizeDeepseekAgentPreset(session.deepseek_agent_preset)') &&
    ipc.includes('deepseekAgentPreset: normalizedDeepseekAgentPreset'),
  'adapter must launch the stored preset and resume with the persisted session binding'
);

// ── History bootstrap (respawn context restore) ─────────────────────────────
// Same-cwd restarts pass the stored DSH id and send only the latest user
// message. Missing logs and cwd mismatches must fail loudly.
assert.ok(
  !ipc.includes('buildDeepseekRestoredContextText') &&
    !ipc.includes('<restored_context>') &&
    !ipc.includes('deepseekFallbackPrompt'),
  'session continue must not rebuild or inject a transcript for DeepSeek'
);
assert.ok(
  adapter.includes('harness.session(input.resumeSessionId)') &&
    adapter.includes('AEGIS_DSH_RESUME_SESSION_ID') &&
    !adapter.includes('replaceWithFreshSession') &&
    !adapter.includes('resumeFallbackPrompt') &&
    !agentLoop.includes('deepseekResumeFallbackPrompt'),
  'adapter must pass the durable id through without any fresh-session fallback'
);

// Exercise the dependency-free resume policy without requiring the fixture's
// ignored node_modules installation in CI.
const {
  openSessionWithNativeResume,
  RESUME_CWD_MISMATCH_CODE,
  RESUME_NOT_FOUND_CODE,
} = await import('../dev-fixtures/deepseek-harness/runtime-resume-shim.mjs');
const sessionId = (value) => value;
const makeServer = (headers) => ({
  cwd: '/workspace',
  ctx: {
    get: (name) => name === 'sessionPersistence' ? { stat: async (id) => { const header = headers.find((value) => value.id === id); return header ? { header, revision: 'test' } : undefined; } } : undefined,
  },
});
const recordCreations = () => {
  const calls = [];
  return { calls, createSession: async (id, resume) => { calls.push([id, resume]); return { id, resume }; } };
};

{
  const server = makeServer([{ id: 'stored', cwd: '/workspace' }]);
  const { calls, createSession } = recordCreations();
  const record = await openSessionWithNativeResume({
    server,
    sessionId: 'stored',
    SessionId: sessionId,
    createSession,
    expectedResumeSessionId: 'stored',
  });
  assert.deepEqual(record, { id: 'stored', resume: true });
  assert.deepEqual(calls, [['stored', true]], 'stored session must take the server resume path');
}

{
  const server = makeServer([]);
  const { calls, createSession } = recordCreations();
  const created = await openSessionWithNativeResume({
    server,
    sessionId: 'fresh',
    SessionId: sessionId,
    createSession,
    expectedResumeSessionId: undefined,
  });
  assert.deepEqual(created, { id: 'fresh', resume: false });
  assert.deepEqual(calls, [['fresh', false]]);
}

for (const testCase of [
  { headers: [], expected: RESUME_NOT_FOUND_CODE },
  { headers: [{ id: 'stored', cwd: '/other' }], expected: RESUME_CWD_MISMATCH_CODE },
]) {
  await assert.rejects(
    openSessionWithNativeResume({
      server: makeServer(testCase.headers),
      sessionId: 'stored',
      SessionId: sessionId,
      createSession: () => assert.fail('unsafe resume must fail loudly'),
      expectedResumeSessionId: 'stored',
    }),
    (error) => error instanceof Error && error.message.includes(testCase.expected)
  );
}

// startSession must only dispatch the first turn: agent-loop chains every
// later send off startSession, so awaiting the whole run() would hold a steer
// sent during the first turn and replay it as a second turn. Steers sent
// before the primary prompt reaches the runtime inbox (images still
// preparing, run() not yet submitted) must queue behind it, in send order.
{
  const { DeepseekSdkAdapter } = require('../dist-electron/electron/libs/provider/deepseek-sdk-adapter.js');
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  const textOf = (blocks) => blocks.map((block) => block.text ?? '').join('');
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)); };

  // A runtime whose primary prompt is only submitted (and spliced into the
  // inbox) when the test says so. Prompts are logged in inbox order; a run()
  // settles, like the SDK's, once it saw the session go idle. "late:" steers
  // are accepted only when the test admits them (slow runtime acceptance,
  // e.g. image processing).
  const makeRuntime = () => {
    const inbox = [];
    const runs = [];
    const heldPrompts = [];
    const queue = [];
    let wake;
    let closed = false;
    let failure;
    const subscription = {
      [Symbol.asyncIterator]() { return this; },
      async next() {
        while (!queue.length) {
          if (failure) throw failure;
          if (closed) return { done: true, value: undefined };
          await new Promise((resolve) => { wake = resolve; });
        }
        return { done: false, value: queue.shift() };
      },
      close() { closed = true; wake?.(); },
    };
    const notify = (method, params) => {
      queue.push({ method, params: { sessionId: 'first-turn-session', ...params } });
      wake?.();
    };
    const event = (type, data) => notify('session.event', { event: { type, data } });
    const idle = () => notify('session.status', { status: 'idle' });
    const splice = (text) => {
      inbox.push(text);
      const id = `m${inbox.length}`;
      event('agent/inbox/spliced', { target: 'next-turn', start: 0, inserted: [{ id }] });
      return id;
    };
    const harness = {
      session: () => ({
        id: 'first-turn-session',
        run: (blocks) => new Promise((resolve, reject) => {
          runs.push({
            text: textOf(blocks),
            submit: () => splice(textOf(blocks)),
            finish: () => { idle(); resolve({}); },
            // run() resolving with no idle of its own (its idle came earlier).
            resolveOnly: () => resolve({}),
            fail: reject,
          });
        }),
      }),
      client: {
        subscribeSessionTree: () => subscription,
        async prompt(_sessionId, blocks) {
          const text = textOf(blocks);
          if (text.startsWith('late:')) {
            await new Promise((admit, fail) => heldPrompts.push({ text, admit, fail }));
          }
          return splice(text);
        },
      },
      async close() {
        subscription.close();
        const error = new Error('DeepSeek Harness runtime is not running');
        for (const run of runs) run.fail(error);
        for (const held of heldPrompts) held.fail(error);
      },
    };
    // The runtime process dies: the subscription rejects, requests fail.
    const crash = (message) => {
      failure = new Error(message);
      wake?.();
      for (const run of runs) run.fail(failure);
    };
    return { harness, inbox, runs, heldPrompts, event, idle, crash };
  };
  const makeAdapter = () => {
    const adapterInstance = new DeepseekSdkAdapter();
    const emitted = [];
    const runtimes = [];
    adapterInstance.events.on('event', (event) => emitted.push(event));
    adapterInstance.spawnHarness = async () => {
      const runtime = makeRuntime();
      runtimes.push(runtime);
      return { harness: runtime.harness, disposeRuntimeConfig() {} };
    };
    const results = () => emitted.filter((event) => event.message?.type === 'result').map((event) => event.message.subtype);
    const errors = () => emitted.filter((event) => event.type === 'error').map((event) => event.error.message);
    return { adapterInstance, emitted, runtimes, results, errors };
  };
  const start = async (adapterInstance, threadId, prompt) => {
    let timer;
    return Promise.race([
      adapterInstance.startSession({ threadId, cwd: '/tmp', model: 'deepseek-flash', prompt }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('startSession must not wait for the first turn to end')), 2000);
      }),
    ]).finally(() => clearTimeout(timer));
  };

  // 1. Steers sent before the primary prompt is admitted queue behind it,
  //    in send order, and fold into the first turn's single result.
  {
    const { adapterInstance, runtimes, results, errors } = makeAdapter();
    const session = await start(adapterInstance, 'first-steer', 'first prompt');
    assert.equal(session.providerSessionId, 'first-turn-session');
    const steers = [
      adapterInstance.sendTurn({ threadId: 'first-steer', prompt: 'steer one' }),
      adapterInstance.sendTurn({ threadId: 'first-steer', prompt: 'steer two' }),
    ];
    await settle();
    const [runtime] = runtimes;
    assert.equal(runtime.runs.length, 1, 'steers during the first turn never start a second run()');
    assert.deepEqual(runtime.inbox, [], 'no steer may reach the inbox before the primary prompt');
    runtime.runs[0].submit();
    await Promise.all(steers);
    assert.deepEqual(runtime.inbox, ['first prompt', 'steer one', 'steer two'], 'prompts reach the inbox in send order');
    assert.deepEqual(results(), [], 'no result before the first turn ends');
    runtime.runs[0].finish();
    await settle();
    assert.deepEqual(results(), ['success'], 'the steered first turn settles with a single result');
    assert.deepEqual(errors(), []);
    await adapterInstance.stopSession('first-steer');
  }

  // 2. The first prompt fails before admission: one error result, and the
  //    queued steer becomes its own turn instead of being dropped.
  {
    const { adapterInstance, runtimes, results, errors } = makeAdapter();
    await start(adapterInstance, 'first-fail', 'first prompt');
    const steer = adapterInstance.sendTurn({ threadId: 'first-fail', prompt: 'steer after failure' });
    await settle();
    const [runtime] = runtimes;
    runtime.runs[0].fail(new Error('resume failed'));
    await settle();
    assert.deepEqual(results(), ['error']);
    assert.deepEqual(errors(), ['resume failed'], 'the failure is reported exactly once');
    assert.equal(runtime.runs.length, 2, 'the pending steer starts its own turn');
    assert.equal(runtime.runs[1].text, 'steer after failure');
    runtime.runs[1].submit();
    runtime.runs[1].finish();
    await steer;
    await settle();
    assert.deepEqual(results(), ['error', 'success']);
    assert.deepEqual(runtime.inbox, ['steer after failure'], 'the failed prompt never reached the inbox; the steer did, once');
    await adapterInstance.stopSession('first-fail');
  }

  // 3. A stop during the first turn silences the rejected run and drops the
  //    pending steer: no result, no error, nothing submitted.
  {
    const { adapterInstance, runtimes, results, errors } = makeAdapter();
    await start(adapterInstance, 'first-stop', 'first prompt');
    const steer = adapterInstance.sendTurn({ threadId: 'first-stop', prompt: 'steer before stop' });
    await settle();
    await adapterInstance.stopSession('first-stop');
    await steer;
    await settle();
    assert.deepEqual(results(), []);
    assert.deepEqual(errors(), []);
    assert.equal(runtimes[0].runs.length, 1);
    assert.deepEqual(runtimes[0].inbox, []);
  }

  // 4. A replacement session for the thread silences the old first turn and
  //    its pending steer; the replacement's own first turn is unaffected.
  {
    const { adapterInstance, runtimes, results, errors } = makeAdapter();
    await start(adapterInstance, 'first-replace', 'old prompt');
    const steer = adapterInstance.sendTurn({ threadId: 'first-replace', prompt: 'old steer' });
    await settle();
    await start(adapterInstance, 'first-replace', 'new prompt');
    await steer;
    await settle();
    assert.deepEqual(results(), [], 'the replaced first turn emits no result');
    assert.deepEqual(errors(), [], 'the replaced first turn emits no error');
    assert.deepEqual(runtimes[0].inbox, [], 'the old steer is never submitted');
    const replacement = runtimes[1];
    assert.equal(replacement.runs.length, 1);
    replacement.runs[0].submit();
    replacement.runs[0].finish();
    await settle();
    assert.deepEqual(results(), ['success']);
    assert.deepEqual(replacement.inbox, ['new prompt']);
    await adapterInstance.stopSession('first-replace');
  }

  // 5. A steer the runtime accepts only after run() went idle starts
  //    activity no run() owns. The turn stays open until that activity is
  //    idle: one result with summed usage, one completed status. A send made
  //    meanwhile steers into it instead of starting an overlapping run(), and
  //    a send after the result starts the next turn.
  {
    const { adapterInstance, emitted, runtimes, results, errors } = makeAdapter();
    await start(adapterInstance, 'late-steer', 'first prompt');
    await settle();
    const [runtime] = runtimes;
    runtime.runs[0].submit();
    runtime.event('assistant/message', {
      turn: 1, step: 0,
      message: { content: [{ type: 'text', text: 'first answer' }] },
      usage: { inputTokens: 100, outputTokens: 10 },
    });
    const steer = adapterInstance.sendTurn({ threadId: 'late-steer', prompt: 'late: steer' });
    await settle();
    assert.equal(runtime.heldPrompts.length, 1, 'the steer is submitted while the turn runs');
    runtime.runs[0].finish();
    await settle();
    assert.deepEqual(results(), [], 'run() settled, but the turn still owns the steer being accepted');
    const sendB = adapterInstance.sendTurn({ threadId: 'late-steer', prompt: 'B' });
    await settle();
    assert.equal(runtime.runs.length, 1, 'a send during the late activity starts no overlapping run()');
    assert.deepEqual(runtime.inbox, ['first prompt'], 'B waits behind the steer being accepted');
    runtime.heldPrompts[0].admit();
    await sendB;
    assert.deepEqual(runtime.inbox, ['first prompt', 'late: steer', 'B'], 'each prompt reaches the inbox once, in send order');
    await settle();
    assert.deepEqual(results(), [], 'no result while the late activity runs');
    runtime.event('assistant/message', {
      turn: 2, step: 0,
      message: { content: [{ type: 'text', text: 'late answer' }] },
      usage: { inputTokens: 50, outputTokens: 5 },
    });
    runtime.idle();
    await steer;
    await settle();
    assert.deepEqual(results(), ['success'], 'the late activity ends the turn with exactly one result');
    const result = emitted.find((event) => event.message?.type === 'result').message;
    assert.equal(result.usage.input_tokens, 150, 'the result sums the late activity\'s usage');
    assert.equal(result.usage.output_tokens, 15);
    const completed = emitted.filter((event) => event.type === 'status_change' && event.status === 'completed');
    assert.equal(completed.length, 1, 'one completed status');
    assert.equal(emitted.indexOf(completed[0]) > emitted.findIndex((event) => event.message?.type === 'result'), true);
    const next = adapterInstance.sendTurn({ threadId: 'late-steer', prompt: 'next turn' });
    await settle();
    assert.equal(runtime.runs.length, 2, 'a send after the result starts the next turn');
    runtime.runs[1].submit();
    runtime.runs[1].finish();
    await next;
    await settle();
    assert.deepEqual(results(), ['success', 'success']);
    assert.deepEqual(runtime.inbox, ['first prompt', 'late: steer', 'B', 'next turn']);
    assert.deepEqual(errors(), []);
    await adapterInstance.stopSession('late-steer');
  }

  // 6. A stop while the turn waits on a steer being accepted ends it quietly.
  {
    const { adapterInstance, runtimes, results, errors } = makeAdapter();
    await start(adapterInstance, 'late-stop', 'first prompt');
    await settle();
    const [runtime] = runtimes;
    runtime.runs[0].submit();
    const steer = adapterInstance.sendTurn({ threadId: 'late-stop', prompt: 'late: steer' });
    await settle();
    runtime.runs[0].finish();
    await settle();
    await adapterInstance.stopSession('late-stop');
    await steer;
    await settle();
    assert.deepEqual(results(), []);
    assert.deepEqual(errors(), []);
    assert.deepEqual(runtime.inbox, ['first prompt']);
  }

  // 6b. A stop/dispose that lands after run() resolved but before runTurn
  //     resumes, while an accepted steer is still owed an idle: the turn ends
  //     quietly instead of installing a waiter nothing will ever wake.
  for (const teardown of ['stop', 'dispose']) {
    const threadId = `late-teardown-${teardown}`;
    const { adapterInstance, runtimes, results, errors } = makeAdapter();
    await start(adapterInstance, threadId, 'first prompt');
    await settle();
    const [runtime] = runtimes;
    runtime.runs[0].submit();
    const steer = adapterInstance.sendTurn({ threadId, prompt: 'late: steer' });
    await settle();
    // The primary activity goes idle before the runtime accepts the steer.
    runtime.idle();
    await settle();
    runtime.heldPrompts[0].admit();
    await steer;
    await settle();
    const active = adapterInstance.sessions.get(threadId);
    assert.equal(active.turn.steers.owed.size, 1, 'the accepted steer is owed an idle');
    // Same tick: run() resolves, then teardown runs before runTurn resumes.
    runtime.runs[0].resolveOnly();
    const stopping = teardown === 'stop' ? adapterInstance.stopSession(threadId) : adapterInstance.disposeSession(threadId);
    let timer;
    await Promise.race([
      active.turnEnded,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${teardown} before the settle waiter left the turn waiting forever`)), 2000); }),
    ]).finally(() => clearTimeout(timer));
    await stopping;
    await settle();
    assert.deepEqual(results(), [], `${teardown}: no result`);
    assert.deepEqual(errors(), [], `${teardown}: no error`);
  }

  // 7. The runtime dies during the late activity: the turn fails instead of
  //    waiting forever for an idle that never comes.
  {
    const { adapterInstance, runtimes, results, errors } = makeAdapter();
    await start(adapterInstance, 'late-crash', 'first prompt');
    await settle();
    const [runtime] = runtimes;
    runtime.runs[0].submit();
    const steer = adapterInstance.sendTurn({ threadId: 'late-crash', prompt: 'late: steer' });
    await settle();
    runtime.runs[0].finish();
    runtime.heldPrompts[0].admit();
    await steer;
    await settle();
    assert.deepEqual(results(), [], 'the accepted steer\'s activity is still running');
    runtime.crash('DeepSeek Harness runtime exited');
    await settle();
    assert.deepEqual(results(), ['error']);
    assert.deepEqual(errors(), ['DeepSeek Harness runtime exited']);
    await adapterInstance.stopSession('late-crash');
  }

  // Prompt preparation (image reads/uploads) under test control: "slow:"
  // prompts wait until released, "fail:" prompts reject.
  const images = require('../dist-electron/electron/libs/provider/deepseek-images.js');
  const realBuild = images.buildDeepseekPromptBlocks;
  const held = new Map();
  images.buildDeepseekPromptBlocks = async (prompt, attachments) => {
    if (prompt.startsWith('slow:')) await new Promise((resolve) => held.set(prompt, resolve));
    if (prompt.startsWith('fail:')) throw new Error(`could not prepare ${prompt}`);
    return realBuild(prompt, attachments);
  };
  try {
    // 8. A steer still preparing when the turn ends keeps its place: a send
    //    made after it must not start a turn ahead of it.
    {
      const { adapterInstance, runtimes, results } = makeAdapter();
      await start(adapterInstance, 'idle-boundary', 'first prompt');
      await settle();
      const [runtime] = runtimes;
      runtime.runs[0].submit();
      const steerA = adapterInstance.sendTurn({ threadId: 'idle-boundary', prompt: 'slow: A' });
      await settle();
      runtime.runs[0].finish();
      await settle();
      assert.deepEqual(results(), ['success'], 'the first turn ends while A is still preparing');
      const sendB = adapterInstance.sendTurn({ threadId: 'idle-boundary', prompt: 'B' });
      await settle();
      assert.equal(runtime.runs.length, 1, 'B waits for A instead of starting a turn ahead of it');
      held.get('slow: A')();
      await settle();
      assert.deepEqual(runtime.runs.map((run) => run.text), ['first prompt', 'slow: A'], 'A starts the next turn');
      assert.deepEqual(runtime.inbox, ['first prompt'], 'B waits until A is admitted');
      runtime.runs[1].submit();
      await sendB;
      assert.deepEqual(runtime.inbox, ['first prompt', 'slow: A', 'B'], 'B steers into A\'s turn, after A');
      runtime.runs[1].finish();
      await steerA;
      await settle();
      assert.deepEqual(results(), ['success', 'success']);
      await adapterInstance.stopSession('idle-boundary');
    }

    // 9. A steer whose preparation fails still waits for the steer before it,
    //    so it cannot let a later steer overtake an earlier one.
    {
      const { adapterInstance, runtimes, results, errors } = makeAdapter();
      await start(adapterInstance, 'failed-prepare', 'first prompt');
      await settle();
      const [runtime] = runtimes;
      runtime.runs[0].submit();
      const steers = [
        adapterInstance.sendTurn({ threadId: 'failed-prepare', prompt: 'slow: A' }),
        adapterInstance.sendTurn({ threadId: 'failed-prepare', prompt: 'fail: B' }),
        adapterInstance.sendTurn({ threadId: 'failed-prepare', prompt: 'C' }),
      ];
      await settle();
      assert.deepEqual(runtime.inbox, ['first prompt'], 'C must not overtake the still-preparing A');
      held.get('slow: A')();
      await Promise.all(steers);
      assert.deepEqual(runtime.inbox, ['first prompt', 'slow: A', 'C'], 'steers keep send order; the failed one is skipped');
      assert.deepEqual(errors(), ['could not prepare fail: B'], 'the failed steer is reported');
      runtime.runs[0].finish();
      await settle();
      assert.deepEqual(results(), ['success'], 'one result for the steered turn');
      await adapterInstance.stopSession('failed-prepare');
    }

    // 10. A slow first prompt keeps its place ahead of a fast steer.
    {
      const { adapterInstance, runtimes, results, errors } = makeAdapter();
      await start(adapterInstance, 'slow-first', 'slow: first prompt');
      const steer = adapterInstance.sendTurn({ threadId: 'slow-first', prompt: 'fast steer' });
      await settle();
      const [runtime] = runtimes;
      assert.equal(runtime.runs.length, 0, 'the first prompt is still preparing');
      assert.deepEqual(runtime.inbox, [], 'the fast steer must not overtake the preparing first prompt');
      held.get('slow: first prompt')();
      await settle();
      assert.equal(runtime.runs.length, 1, 'the first prompt starts the turn; the steer starts none');
      assert.deepEqual(runtime.inbox, [], 'the steer waits until the first prompt is admitted');
      runtime.runs[0].submit();
      await steer;
      assert.deepEqual(runtime.inbox, ['slow: first prompt', 'fast steer']);
      runtime.runs[0].finish();
      await settle();
      assert.deepEqual(results(), ['success']);
      assert.deepEqual(errors(), []);
      await adapterInstance.stopSession('slow-first');
    }

    // 11. The first prompt's preparation fails: one error result, and the
    //     queued steer runs as its own turn.
    {
      const { adapterInstance, runtimes, results, errors } = makeAdapter();
      await start(adapterInstance, 'fail-first', 'fail: first prompt');
      const steer = adapterInstance.sendTurn({ threadId: 'fail-first', prompt: 'steer after failed prepare' });
      await settle();
      const [runtime] = runtimes;
      assert.deepEqual(results(), ['error']);
      assert.deepEqual(errors(), ['could not prepare fail: first prompt'], 'the failure is reported exactly once');
      assert.deepEqual(runtime.runs.map((run) => run.text), ['steer after failed prepare'], 'the failed prompt never reached run()');
      runtime.runs[0].submit();
      runtime.runs[0].finish();
      await steer;
      await settle();
      assert.deepEqual(results(), ['error', 'success']);
      assert.deepEqual(runtime.inbox, ['steer after failed prepare']);
      await adapterInstance.stopSession('fail-first');
    }

    // 12. A stop while the first prompt is preparing submits nothing.
    {
      const { adapterInstance, runtimes, results, errors } = makeAdapter();
      await start(adapterInstance, 'stop-preparing', 'slow: stopped first');
      const steer = adapterInstance.sendTurn({ threadId: 'stop-preparing', prompt: 'steer before stop' });
      await settle();
      await adapterInstance.stopSession('stop-preparing');
      held.get('slow: stopped first')();
      await steer;
      await settle();
      assert.equal(runtimes[0].runs.length, 0);
      assert.deepEqual(runtimes[0].inbox, []);
      assert.deepEqual(results(), []);
      assert.deepEqual(errors(), []);
    }

    // 13. A replacement session while the old first prompt is preparing: the
    //     old prompt and its steer are dropped; the new first turn runs.
    {
      const { adapterInstance, runtimes, results, errors } = makeAdapter();
      await start(adapterInstance, 'replace-preparing', 'slow: replaced first');
      const steer = adapterInstance.sendTurn({ threadId: 'replace-preparing', prompt: 'old steer' });
      await settle();
      await start(adapterInstance, 'replace-preparing', 'new prompt');
      held.get('slow: replaced first')();
      await steer;
      await settle();
      assert.equal(runtimes[0].runs.length, 0, 'the replaced first prompt never starts a run()');
      assert.deepEqual(runtimes[0].inbox, []);
      const replacement = runtimes[1];
      assert.deepEqual(replacement.runs.map((run) => run.text), ['new prompt']);
      replacement.runs[0].submit();
      replacement.runs[0].finish();
      await settle();
      assert.deepEqual(results(), ['success']);
      assert.deepEqual(errors(), []);
      assert.deepEqual(replacement.inbox, ['new prompt']);
      await adapterInstance.stopSession('replace-preparing');
    }
  } finally {
    images.buildDeepseekPromptBlocks = realBuild;
  }

  await settle();
  process.off('unhandledRejection', onUnhandled);
  assert.deepEqual(unhandled, [], 'first-turn dispatch must not leave unhandled rejections');
}

console.log('deepseek-sdk-adapter: wiring checks passed');

{
  const { parseDeepseekModelConfig } = require('../dist-electron/electron/libs/deepseek-cli.js');
  const catalog = parseDeepseekModelConfig(cordisYml);
  assert.equal(catalog.defaultModel, 'deepseek-flash');
  assert.deepEqual(catalog.imageModels, ['deepseek-flash', 'deepseek-v4-flash']);
  assert(catalog.availableModels.every(m => m.contextWindow === 1000000 && m.maxOutputTokens === 256000));
  assert.deepEqual(catalog.availableModels[0].reasoningEfforts, ['off', 'low', 'high', 'max']);
  const custom = parseDeepseekModelConfig(`- name: '@deepseek-ai/dsh-llm-deepseek'
  config:
    thinking: disabled
    defaultContextWindow: 80000
    maxTokens: 8192
    expression: !!js "throw new Error('must not execute')"
    models:
      - id: custom
      - id: custom-vision
        name: Custom vision
        description: My deployment
        contextWindow: 100000
        maxTokens: 12000
        inputModalities: [text, image]
`);
  assert.equal(custom.availableModels[0].maxOutputTokens, 8192);
  assert.equal(custom.availableModels[0].contextWindow, 80000);
  assert.deepEqual(custom.availableModels[0].reasoningEfforts, ['off']);
  assert.equal(custom.availableModels[1].name, 'Custom vision');
  assert.equal(custom.availableModels[1].maxOutputTokens, 12000);
  assert.equal(custom.availableModels[1].contextWindow, 100000);
  assert.deepEqual(custom.imageModels, ['custom-vision']);
}
console.log('DeepSeek model metadata and temporal pricing checks passed');
