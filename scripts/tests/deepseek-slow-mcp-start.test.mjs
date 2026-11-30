// A DeepSeek runtime answers `initialize` only after every MCP server has
// connected, so one slow server holds up the start. The SDK's own limit is
// 10 s; Aegis's launch must allow more. Real Aegis launch code (spawnHarness),
// real bundled runtime, and a real stdio MCP server that answers `initialize`
// after 12 s. No model request is made.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';

const SERVER_DELAY_MS = 12_000;
const SDK_DEFAULT_INITIALIZE_MS = 10_000;

const require = createRequire(import.meta.url);
const root = resolve('.');
const temp = realpathSync(mkdtempSync(join(tmpdir(), 'aegis-dsh-slow-mcp-')));
const home = join(temp, 'home');
const cwd = join(temp, 'workspace');
mkdirSync(join(home, '.aegis'), { recursive: true });
mkdirSync(cwd);

// A minimal stdio MCP server whose `initialize` answer comes late.
const serverPath = join(temp, 'slow-mcp-server.mjs');
writeFileSync(serverPath, `
import { createInterface } from 'node:readline';
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n');
createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line);
  if (message.id === undefined) return;
  if (message.method === 'initialize') {
    setTimeout(() => send({ id: message.id, result: {
      protocolVersion: message.params?.protocolVersion ?? '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'slow-probe', version: '1.0.0' },
    } }), ${SERVER_DELAY_MS});
  } else if (message.method === 'tools/list') {
    send({ id: message.id, result: { tools: [{ name: 'ping', description: 'Ping', inputSchema: { type: 'object', properties: {} } }] } });
  } else {
    send({ id: message.id, error: { code: -32601, message: 'Method not found' } });
  }
});
`);
writeFileSync(join(home, '.aegis', 'deepseek-mcp.json'), JSON.stringify({
  mcpServers: { 'slow-probe': { command: process.execPath, args: [serverPath] } },
}));

// Paths resolve from HOME when the modules load.
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.DSH_HOME = join(home, '.dsh');
process.env.AEGIS_DSH_PROFILE_DIR ??= join(root, 'dev-fixtures/deepseek-harness');
process.env.AEGIS_DSH_ATTACHMENT_HOME = join(temp, 'attachments');
process.env.DEEPSEEK_API_KEY = 'local-slow-mcp-test';
// The browser-use server registers itself in Aegis's Codex MCP catalog.
process.env.AEGIS_CODEX_MCP_CONFIG_PATH = join(temp, 'codex-mcp-config.toml');
delete process.env.AEGIS_BROWSER_USE_TOKEN;
delete process.env.AEGIS_SESSION_MCP_TOKEN;

const { DeepseekSdkAdapter, DEEPSEEK_INITIALIZE_TIMEOUT_MS } = require(
  join(root, 'dist-electron/electron/libs/provider/deepseek-sdk-adapter.js')
);

let launched;
try {
  assert.ok(
    DEEPSEEK_INITIALIZE_TIMEOUT_MS > SERVER_DELAY_MS && SERVER_DELAY_MS > SDK_DEFAULT_INITIALIZE_MS,
    'the server is slower than the SDK default and faster than the Aegis limit'
  );
  const adapter = new DeepseekSdkAdapter();
  const started = Date.now();
  launched = await adapter.spawnHarness('slow-mcp-thread', cwd, undefined, 'workspace-write', 'standard', 'high');
  const elapsed = Date.now() - started;
  assert.ok(elapsed >= SERVER_DELAY_MS, `initialize waited for the slow MCP server (${elapsed} ms)`);
  console.log(`  ✓ runtime started after ${(elapsed / 1000).toFixed(1)} s with an MCP server slower than the SDK's 10 s default`);
  console.log('deepseek-slow-mcp-start: OK');
} finally {
  if (launched) {
    await launched.harness.close().catch(() => {});
    launched.disposeRuntimeConfig();
  }
  rmSync(temp, { recursive: true, force: true });
}
