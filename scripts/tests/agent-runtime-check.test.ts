// Run with tsx. "Check again" for one agent, with a home folder and PATH that
// hold no agent: it always answers, looks past the caches, and gives the
// command the vendor documents for agents npm does not install.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AgentProvider } from '../../src/shared/types';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-agent-check-'));
const calls = path.join(home, 'calls');
process.env.HOME = home;
process.env.SHELL = '/bin/sh';
process.env.PATH = [path.join(home, 'bin'), '/usr/bin', '/bin'].join(':');
for (const key of ['GROK_PATH', 'GROK_HOME', 'XAI_API_KEY', 'GROK_CODE_XAI_API_KEY']) delete process.env[key];

async function run() {
  const { checkAgentRuntime } = await import('../../src/electron/libs/agent-runtime-directory');
  const { getGrokRuntimeStatus } = await import('../../src/electron/libs/grok-runtime-status');
  for (const [id, command] of [['devin', 'cli.devin.ai'], ['minimax', 'minimax'], ['antigravity', 'antigravity.google']] as const) {
    const entry = await checkAgentRuntime(id);
    assert.equal(entry.state, 'not_installed', `${id}: ${entry.summary}`);
    assert.ok(entry.installCommand?.toLowerCase().includes(command), `${id}: ${entry.installCommand}`);
    assert.equal(entry.canAutoInstall, false, `${id}: Aegis does not run the vendor's script`);
  }
  await assert.rejects(checkAgentRuntime('constructor' as AgentProvider), /Unknown agent/);

  // Installed a moment later: a cached answer still says missing, a check does not.
  assert.equal((await getGrokRuntimeStatus()).cliAvailable, false);
  fs.mkdirSync(path.join(home, 'bin'));
  fs.writeFileSync(path.join(home, 'bin', 'grok'), `#!/bin/sh\necho "$@" >> ${calls}\necho "grok 1.2.3"\n`, { mode: 0o755 });
  assert.equal((await getGrokRuntimeStatus()).cliAvailable, false, 'the cached answer');
  assert.notEqual((await checkAgentRuntime('grok')).state, 'not_installed', 'a check looks again');
  console.log('Agent check: vendor commands, unknown agents and fresh answers passed.');
}
run().then(() => 0, (error) => { console.error(error); return 1; }).then((code) => {
  fs.rmSync(home, { recursive: true, force: true });
  process.exit(code);
});
