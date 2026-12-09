// Before a task another Mac starts here, Aegis asks whether Codex is signed
// in: the agent directory only asks whether the CLI runs and is configured,
// so a signed-out Codex reads as ready there. Codex itself is asked
// (`codex login status`), so credentials kept in the keychain count. Only its
// own "Not logged in" counts as signed out; a model provider of its own or a
// profile in the config in force, an OPENAI_API_KEY, and any answer that
// cannot be read, let the task start.
// Run: npx tsx scripts/tests/codex-signed-out.test.ts
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { codexSignedOut } from '../../src/electron/libs/codex-runtime-status';

const root = mkdtempSync(join(tmpdir(), 'codex-signed-out-'));
const home = join(root, 'codex-home');
const bin = join(root, 'bin');
mkdirSync(home);
mkdirSync(bin);
const saved = { CODEX_HOME: process.env.CODEX_HOME, OPENAI_API_KEY: process.env.OPENAI_API_KEY, PATH: process.env.PATH };
process.env.CODEX_HOME = home;
process.env.PATH = `${bin}:/usr/bin:/bin`;
delete process.env.OPENAI_API_KEY;

/** A `codex` that answers `login status` as told, and records that it was asked. */
const codex = (output: string, code: number) => {
  writeFileSync(join(bin, 'codex'), `#!/bin/sh\necho asked >> "${join(root, 'asked')}"\necho "${output}"\nexit ${code}\n`);
  chmodSync(join(bin, 'codex'), 0o755);
};
const config = (text: string) => writeFileSync(join(home, 'config.toml'), text);

async function main() {
  config('model = "gpt-6.2-astra"\n');
  codex('Not logged in', 1);
  assert.equal(await codexSignedOut(), true, 'Codex says so');
  codex('Logged in using ChatGPT', 0);
  assert.equal(await codexSignedOut(), false, 'with ChatGPT, wherever Codex keeps it (auth.json or the keychain)');
  codex('Logged in using an API key - (redacted)', 0);
  assert.equal(await codexSignedOut(), false);
  // An answer that cannot be read is not taken as signed out.
  codex('error: unexpected argument', 2);
  assert.equal(await codexSignedOut(), false);
  codex('Something else entirely', 1);
  assert.equal(await codexSignedOut(), false);
  rmSync(join(bin, 'codex'));
  assert.equal(await codexSignedOut(), false, 'no codex to ask');

  // Keys of its own: Codex's sign-in does not matter, and it is not asked.
  codex('Not logged in', 1);
  process.env.OPENAI_API_KEY = 'test-key-0123';
  assert.equal(await codexSignedOut(), false);
  delete process.env.OPENAI_API_KEY;
  config('model_provider = "azure"\nmodel = "gpt-6"\n');
  assert.equal(await codexSignedOut(), false);
  config('profile = "work"\n\n[profiles.work]\nmodel = "gpt-6"\n');
  assert.equal(await codexSignedOut(), false, 'a profile in force may bring its own');
  // Only the config in force counts: a profile not chosen, or a provider's own table, does not.
  config('model = "gpt-6"\n\n[profiles.other]\nmodel_provider = "azure"\n\n[model_providers.azure]\nname = "Azure"\n');
  assert.equal(await codexSignedOut(), true);
  config("  model_provider = 'openai'\n");
  assert.equal(await codexSignedOut(), true);
  console.log('codex-signed-out: ok');
}

main()
  .catch((failure) => {
    console.error(failure);
    process.exitCode = 1;
  })
  .finally(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(root, { recursive: true, force: true });
  });
