import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * What Aegis makes of an agy that cannot reach Google, against
 * scripts/fake-agy.mjs. Seen on agy 1.5.29 behind a proxy that dropped
 * connections for some minutes:
 * - within minutes of its token's expiry agy could not renew the sign-in and
 *   answered session opens with auth_required, though its own log said the
 *   token "may still be valid". Aegis showed "sign-in required" and blocked
 *   the agent while agy in a terminal, minutes later, was signed in;
 * - earlier in the token's life agy opened a session with no models, refused
 *   the model Aegis set, and answered the prompt with a note about a missing
 *   plan model, in a turn that ended as an answered one. Aegis stored it as a
 *   success.
 * Here: one repeat in a new agy process; an auth_required answer never called
 * a sign-out, however often agy gives it and whether or not a session opened
 * before (the app may have started during the outage), because what agy
 * answers when no one is signed in is not known to differ; no prompt without
 * a model; and that note as a failed turn that Aegis never sends again.
 */

const dir = mkdtempSync(path.join(tmpdir(), 'antigravity-sign-in-test-'));
const cwd = path.join(dir, 'project');
mkdirSync(cwd);
const logPath = path.join(dir, 'calls.jsonl');
const networkPath = path.join(dir, 'network');
const flakyPath = path.join(dir, 'auth-failures-left');
const fakeAgy = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fake-agy.mjs');

process.env.ANTIGRAVITY_CLI_PATH = fakeAgy;
process.env.FAKE_AGY_LOG = logPath;
process.env.FAKE_AGY_NETWORK = networkPath;

type Event = { type: string; [key: string]: any };
type Call = { pid: number; method?: string; params?: Record<string, any>; spawn?: { args: string[]; cwd: string }; badArgs?: string[] };

function readCalls(): Call[] {
  try {
    return readFileSync(logPath, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
  } catch {
    return [];
  }
}
const resetCalls = () => writeFileSync(logPath, '');
const probeSpawns = () => readCalls().filter((call) => call.spawn && call.spawn.cwd.includes('aegis-antigravity-probe'));
const sessionSpawns = () => readCalls().filter((call) => call.spawn && call.spawn.cwd.endsWith(path.basename(cwd)));
/** Requests the session processes got (the catalog probe runs in its own folder). */
const sessionCalls = (method: string) => {
  const pids = new Set(sessionSpawns().map((call) => call.pid));
  return readCalls().filter((call) => call.method === method && pids.has(call.pid));
};
const promptsSent = () =>
  sessionCalls('session/prompt').map((call) => (call.params?.prompt as Array<{ text?: string }>).map((block) => block.text ?? '').join(''));
const network = (state: 'online' | 'offline') => {
  if (state === 'online') rmSync(networkPath, { force: true });
  else writeFileSync(networkPath, state);
};
/** The next `count` session opens, in whichever agy process, are answered with auth_required. */
const failNextOpens = (count: number) => writeFileSync(flakyPath, String(count));

function withTimeout<T>(promise: Promise<T>, label: string, ms = 15_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function until(check: () => boolean, label: string, ms = 10_000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > ms) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

const results = (events: Event[]) =>
  events.filter((event) => event.type === 'message' && event.message.type === 'result').map((event) => event.message as Record<string, any>);
const errors = (events: Event[]) => events.filter((event) => event.type === 'error').map((event) => event.error as Error);
const texts = (events: Event[]) =>
  events
    .filter((event) => event.type === 'message' && event.message.type === 'assistant')
    .flatMap((event) => event.message.message.content as Array<Record<string, any>>)
    .filter((block) => block.type === 'text')
    .map((block) => block.text as string);

async function withEnv<T>(env: Record<string, string>, run: () => Promise<T>): Promise<T> {
  for (const [key, value] of Object.entries(env)) process.env[key] = value;
  try {
    return await run();
  } finally {
    for (const key of Object.keys(env)) delete process.env[key];
  }
}

async function main(): Promise<void> {
  const cli = await import('../../src/electron/libs/antigravity-cli');
  const { AntigravityAcpAdapter } = await import('../../src/electron/libs/provider/antigravity-acp-adapter');

  assert.equal(cli.antigravityAuthRecheckDelayMs(), 3000, 'the repeat waits a few seconds');
  /** The waits the cases below run with; `askAgainAfterMs` is how soon a status read asks agy again. */
  const quickWaits = (askAgainAfterMs = 30_000) => cli.setAntigravityAuthRecheckTimes({ repeatAfterMs: 40, askAgainAfterMs });
  quickWaits();
  /** As after an app start: nothing is known, and no session has opened in this run. */
  const freshRun = () => cli.invalidateAntigravityCaches();
  const UNVERIFIED = 'Antigravity sign-in could not be verified.';
  /** Both readings of agy's answer, said as not told apart, and what to do in each. */
  const assertConditionalGuidance = (text: string) => {
    assert.match(text, /no one is signed in/);
    assert.match(text, /cannot reach Google/);
    assert.match(text, /Aegis cannot tell which/, 'the limit is said');
    assert.match(text, /if (agy|it) asks for sign-in (in a terminal|there) too, run:? `?.* acp --login/, 'the sign-in step, for the case it applies to');
    assert.doesNotMatch(text, /sign-in required|needs sign-in/i, 'never stated as a sign-out');
  };

  let threadSeq = 0;
  const newAdapter = () => {
    const adapter = new AntigravityAcpAdapter({ stopGraceMs: 400 });
    const events: Event[] = [];
    adapter.events.on('event', (event: Event) => events.push(event));
    return { adapter, events, threadId: `signin-${++threadSeq}` };
  };
  const start = (adapter: InstanceType<typeof AntigravityAcpAdapter>, threadId: string, input: Record<string, unknown> = {}) =>
    withTimeout(adapter.startSession({ provider: 'antigravity', threadId, cwd, prompt: '', ...input } as never), 'startSession');
  const send = (adapter: InstanceType<typeof AntigravityAcpAdapter>, threadId: string, prompt: string, input: Record<string, unknown> = {}) =>
    withTimeout(adapter.sendTurn({ threadId, prompt, ...input } as never), 'sendTurn');

  // ── Cold start during an outage: agy asks for sign-in twice, no session yet ──
  // The app has just started, the token is about to expire and Google cannot
  // be reached: every agy process answers auth_required, for as long as that
  // lasts. Nothing has opened in this run that could speak for a sign-in.
  {
    freshRun();
    resetCalls();
    quickWaits(120);
    await withEnv({ FAKE_AGY_AUTH_REQUIRED: '1' }, async () => {
      const status = await cli.getAntigravityRuntimeStatus(true);
      assert.equal(probeSpawns().length, 2, 'agy was asked once more, in a new process, and no more than that');
      assert.equal(status.authState, 'unknown', 'two such answers and no earlier session are not a sign-out');
      assert.equal(status.ready, true, 'so the agent is not blocked');
      assert.equal(status.summary, UNVERIFIED);
      assertConditionalGuidance(status.detail);
      assert.equal(readCalls().some((call) => call.method === 'session/prompt'), false);

      // Soon after, a read does not start agy again.
      const spawns = probeSpawns().length;
      assert.equal((await cli.getAntigravityRuntimeStatus()).summary, UNVERIFIED);
      assert.deepEqual((await cli.getAntigravityModelConfig()).availableModels, [], 'nor does a read of what agy offers');
      assert.equal(probeSpawns().length, spawns);

      // A message sent meanwhile is tried, fails with both readings, and is not sent.
      resetCalls();
      const { adapter, threadId } = newAdapter();
      await assert.rejects(start(adapter, threadId, { prompt: 'hello' }), (error: Error) => {
        assert.match(error.message, /^Antigravity could not verify its sign-in just now\./);
        assertConditionalGuidance(error.message);
        return true;
      });
      assert.equal(adapter.hasSession(threadId), false);
      assert.equal(sessionSpawns().length, 2, 'two starts, the second a new process, and no third');
      assert.deepEqual(promptsSent(), [], 'nothing was sent');
      const after = await cli.getAntigravityRuntimeStatus();
      assert.equal(after.ready, true, 'and it still does not block the agent');
      assert.equal(after.summary, UNVERIFIED);

      // The outage goes on: a later read asks again and learns nothing new.
      await new Promise((resolve) => setTimeout(resolve, 160));
      resetCalls();
      const later = await cli.getAntigravityRuntimeStatus(true);
      assert.equal(probeSpawns().length, 2);
      assert.equal(later.authState, 'unknown', 'however long it lasts');
      assert.equal(later.ready, true);
      assert.equal(later.summary, UNVERIFIED);
    });

    // Google is reachable again. Nobody presses anything: the next ordinary
    // status read, once the wait is over, asks agy and finds it signed in.
    await new Promise((resolve) => setTimeout(resolve, 160));
    resetCalls();
    const recovered = await cli.getAntigravityRuntimeStatus();
    assert.equal(recovered.authState, 'ready', 'it corrects itself');
    assert.equal(recovered.summary, 'Antigravity ACP is ready.');
    assert.equal(probeSpawns().length, 1);
    assert.equal((await cli.getAntigravityModelConfig()).availableModels.length, 3);
    quickWaits();
  }

  // ── The same cold start, corrected by the next message instead ───────────
  {
    freshRun();
    resetCalls();
    await withEnv({ FAKE_AGY_AUTH_REQUIRED: '1' }, async () => {
      assert.equal((await cli.getAntigravityRuntimeStatus(true)).summary, UNVERIFIED);
    });
    // The status would not ask again for a while, and the agent is not blocked:
    // the message the person sends opens a session, which settles it.
    resetCalls();
    const { adapter, events, threadId } = newAdapter();
    await start(adapter, threadId, { prompt: 'hello' });
    await until(() => results(events).length === 1, 'the result');
    assert.equal(results(events)[0].subtype, 'success');
    assert.equal(sessionSpawns().length, 1);
    assert.deepEqual(promptsSent(), ['hello']);
    const status = await cli.getAntigravityRuntimeStatus();
    assert.equal(status.authState, 'ready');
    assert.equal(status.summary, 'Antigravity ACP is ready.');
    await adapter.stopSession(threadId);
  }

  // ── A sign-out that is established still blocks, with the sign-in steps ──
  // Nothing sets it from an auth_required answer; this is what an answer that
  // can only mean a sign-out would lead to.
  {
    freshRun();
    cli.noteAntigravityAuthState('login_required', 'Authentication required');
    const status = await cli.getAntigravityRuntimeStatus();
    assert.equal(status.ready, false);
    assert.equal(status.summary, 'Antigravity needs sign-in.');
    assert.match(cli.formatAntigravityRuntimeBlockingMessage(status), /^Antigravity sign-in required\. Run: .* acp --login$/);
    cli.noteAntigravityAuthRequired('Authentication required');
    assert.equal((await cli.getAntigravityRuntimeStatus()).ready, false, 'an ambiguous answer does not undo it');
    cli.noteAntigravityAuthState('ready');
    assert.equal((await cli.getAntigravityRuntimeStatus()).ready, true, 'a session that opens does');
    // Those status reads asked agy in the background: let that finish here.
    await cli.getAntigravityModelConfig();
  }

  // ── A renewal that failed for a moment: the repeat finds agy signed in ───
  {
    freshRun();
    resetCalls();
    failNextOpens(1);
    await withEnv({ FAKE_AGY_AUTH_FLAKY: flakyPath }, async () => {
      const status = await cli.getAntigravityRuntimeStatus(true);
      assert.equal(status.authState, 'ready', 'never shown as signed out');
      assert.equal(status.ready, true);
      assert.equal(status.summary, 'Antigravity ACP is ready.');
      assert.equal(probeSpawns().length, 2);
      assert.equal((await cli.getAntigravityModelConfig()).availableModels.length, 3, 'with what the account is offered');

      // At a session start: the message goes out once, to the process that opened.
      resetCalls();
      failNextOpens(1);
      const { adapter, events, threadId } = newAdapter();
      await start(adapter, threadId, { prompt: 'hello' });
      await until(() => results(events).length === 1, 'the first result');
      assert.equal(results(events)[0].subtype, 'success');
      assert.equal(sessionSpawns().length, 2);
      assert.equal(sessionCalls('session/new').length, 2);
      assert.deepEqual(promptsSent(), ['hello']);
      assert.deepEqual(errors(events), []);
      await adapter.stopSession(threadId);
    });
  }

  // ── agy asks for sign-in after sessions opened in this run: the same ─────
  {
    // The catalog was read a moment ago, and agy then cannot renew.
    const known = await cli.getAntigravityModelConfig();
    assert.equal(known.availableModels.length, 3);
    await withEnv({ FAKE_AGY_AUTH_REQUIRED: '1' }, async () => {
      resetCalls();
      assert.deepEqual((await cli.getAntigravityModelConfig({ maxAgeMs: 0 })).availableModels, [], 'the read itself got nothing');
      assert.equal(probeSpawns().length, 2, 'after its one repeat');
      const status = await cli.getAntigravityRuntimeStatus();
      assert.equal(status.authState, 'unknown');
      assert.equal(status.ready, true, 'the agent is not blocked on an answer that may be a failed renewal');
      assert.equal(status.summary, UNVERIFIED);
      assertConditionalGuidance(status.detail);
      assert.deepEqual(await cli.getAntigravityModelConfig(), known, 'what is known of the account is kept');

      // A message sent meanwhile fails with both readings, and is not sent.
      resetCalls();
      const { adapter, threadId } = newAdapter();
      await assert.rejects(start(adapter, threadId, { prompt: 'hello' }), (error: Error) => {
        assert.match(error.message, /^Antigravity could not verify its sign-in just now\./);
        assertConditionalGuidance(error.message);
        return true;
      });
      assert.equal(sessionSpawns().length, 2);
      assert.deepEqual(promptsSent(), []);
      assert.equal((await cli.getAntigravityRuntimeStatus()).ready, true);

      // "Check again" in Settings reads everything anew and still does not call it a sign-out.
      const rechecked = await cli.getAntigravityRuntimeStatus(true);
      assert.equal(rechecked.authState, 'unknown');
      assert.equal(rechecked.ready, true);
      assert.equal(rechecked.summary, UNVERIFIED);
    });

    // Google is reachable again: the next read finds agy signed in.
    const recovered = await cli.getAntigravityRuntimeStatus(true);
    assert.equal(recovered.authState, 'ready');
    assert.equal(recovered.summary, 'Antigravity ACP is ready.');
    const { adapter, events, threadId } = newAdapter();
    await start(adapter, threadId, { prompt: 'back again' });
    await until(() => results(events).length === 1, 'the result');
    assert.equal(results(events)[0].subtype, 'success');
    await adapter.stopSession(threadId);
  }

  // ── The repeat fails some other way: nothing learned, so unverified ──────
  {
    freshRun();
    resetCalls();
    failNextOpens(1);
    cli.setAntigravityAuthRecheckTimes({ repeatAfterMs: 300 });
    const { adapter, threadId } = newAdapter();
    try {
      await withEnv({ FAKE_AGY_AUTH_FLAKY: flakyPath }, async () => {
        const opening = start(adapter, threadId, { prompt: 'hello' });
        await until(() => sessionCalls('session/new').length === 1, 'the first open');
        // By the time of the repeat the executable is gone.
        process.env.ANTIGRAVITY_CLI_PATH = path.join(dir, 'gone');
        await assert.rejects(opening, /Antigravity CLI \(agy\) was not found/, 'the failure that happened is the one reported');
      });
    } finally {
      process.env.ANTIGRAVITY_CLI_PATH = fakeAgy;
      quickWaits();
    }
    assert.equal(sessionSpawns().length, 1);
    assert.deepEqual(promptsSent(), []);
    const status = await cli.getAntigravityRuntimeStatus();
    assert.notEqual(status.authState, 'login_required', 'one auth_required is never a sign-out');
    assert.equal(status.ready, true);
    cli.invalidateAntigravityCaches();
  }

  // ── agy asks for sign-in in the middle of a session ──────────────────────
  {
    resetCalls();
    const { adapter, events, threadId } = newAdapter();
    const session = await start(adapter, threadId, { prompt: 'hello' });
    await until(() => results(events).length === 1, 'the first result');
    await send(adapter, threadId, 'AUTH_LOST please');
    assert.equal(results(events)[1].subtype, 'error', 'not a success');
    assert.match(errors(events).at(-1)?.message ?? '', /^Antigravity could not verify its sign-in just now\..* acp --login$/);
    // The status asks a new agy, which here is signed in: never a sign-out.
    const status = await cli.getAntigravityRuntimeStatus();
    assert.equal(status.ready, true);
    assert.notEqual(status.authState, 'login_required');
    assert.deepEqual(promptsSent(), ['hello', 'AUTH_LOST please'], 'the refused message is not sent again by Aegis');

    // The next message the person sends goes to a new agy, in the same session.
    await send(adapter, threadId, 'once more');
    assert.equal(results(events)[2].subtype, 'success');
    assert.equal(sessionSpawns().length, 2, 'a process that asked for sign-in is not prompted again');
    assert.equal(sessionCalls('session/resume')[0]?.params?.sessionId, session.providerSessionId);
    assert.deepEqual(promptsSent(), ['hello', 'AUTH_LOST please', 'once more']);
    assert.equal((await cli.getAntigravityRuntimeStatus()).authState, 'ready', 'and a session that opens settles the sign-in');
    await adapter.stopSession(threadId);
  }

  // ── agy came up without reaching Google: no models, so no prompt ─────────
  {
    network('offline');
    resetCalls();
    const { adapter, events, threadId } = newAdapter();
    await start(adapter, threadId, { prompt: 'do the work', model: 'gemini-4-neon' });
    await until(() => results(events).length === 1, 'the first result');
    assert.equal(sessionCalls('session/set_config_option').length, 1, 'the model was asked for');
    assert.deepEqual(promptsSent(), [], 'and with it refused and no other listed, nothing was sent');
    assert.equal(results(events)[0].subtype, 'error', 'not a success');
    assert.equal(events.some((event) => event.type === 'status_change' && event.status === 'completed'), false);
    assert.equal(
      errors(events).at(-1)?.message,
      'Antigravity did not take the model "gemini-4-neon" (Unknown model ID: gemini-4-neon) and listed no other, so nothing was sent. agy comes up without its models when it cannot reach Google. Check the network and send the message again.'
    );
    assert.deepEqual(texts(events), [], "agy's note about a plan model never came, because agy was never asked");

    // Still offline at the next message: a new process, the same outcome.
    await send(adapter, threadId, 'do the work', { model: 'gemini-4-neon' });
    assert.equal(results(events)[1].subtype, 'error');
    assert.equal(sessionSpawns().length, 2, 'each message gets a new agy');
    assert.deepEqual(promptsSent(), []);

    // The network is back: the person's next message runs, in a new process, on the model asked for.
    network('online');
    await send(adapter, threadId, 'do the work now', { model: 'gemini-4-neon' });
    assert.equal(results(events)[2].subtype, 'success');
    assert.equal(results(events)[2].model, 'gemini-4-neon');
    assert.equal(sessionSpawns().length, 3);
    assert.deepEqual(promptsSent(), ['do the work now'], 'only what the person sent after it, once');
    assert.equal(texts(events).at(-1), 'echo: do the work now');
    await adapter.stopSession(threadId);
  }

  // ── The same with the account's default model ────────────────────────────
  {
    network('offline');
    resetCalls();
    const { adapter, events, threadId } = newAdapter();
    await start(adapter, threadId, { prompt: 'hello' });
    await until(() => results(events).length === 1, 'the first result');
    assert.equal(results(events)[0].subtype, 'error');
    assert.match(errors(events).at(-1)?.message ?? '', /^Antigravity listed no models, so nothing was sent\. .*Check the network and send the message again\.$/);
    assert.equal(sessionCalls('session/set_config_option').length, 0);
    assert.deepEqual(promptsSent(), []);
    network('online');
    await adapter.stopSession(threadId);
  }

  // ── agy's own note about a missing plan model is a failed turn ───────────
  {
    resetCalls();
    const { adapter, events, threadId } = newAdapter();
    await start(adapter, threadId, { prompt: 'NO_PLAN_MODEL build it' });
    await until(() => results(events).length === 1, 'the first result');
    assert.match(texts(events)[0], /failed to construct executor: plan model not specified/, 'what agy wrote is shown');
    assert.equal(results(events)[0].subtype, 'error', 'and the turn is not a success');
    assert.equal(events.some((event) => event.type === 'status_change' && event.status === 'completed'), false);
    assert.equal(
      errors(events).at(-1)?.message,
      'Antigravity did not run this message: it had no model for it. agy comes up without its models when it cannot reach Google. Check the network and send the message again.'
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.deepEqual(promptsSent(), ['NO_PLAN_MODEL build it'], 'Aegis does not send it again by itself');
    assert.equal(sessionSpawns().length, 1);

    // The person's next message goes to a new process.
    await send(adapter, threadId, 'build it');
    assert.equal(results(events)[1].subtype, 'success');
    assert.equal(sessionSpawns().length, 2);
    assert.deepEqual(promptsSent(), ['NO_PLAN_MODEL build it', 'build it']);

    // An answer that quotes the note is an answer: the model ran and used tokens.
    await send(adapter, threadId, 'QUOTE_PLAN_MODEL');
    assert.match(texts(events).at(-1) ?? '', /plan model not specified/);
    assert.equal(results(events)[2].subtype, 'success');
    assert.equal(sessionSpawns().length, 2, 'and its process is kept');
    await adapter.stopSession(threadId);
  }

  // Across every case, agy was only ever started as `agy acp`.
  assert.equal(readCalls().some((call) => call.badArgs), false);
  cli.setAntigravityAuthRecheckTimes();
  assert.equal(cli.antigravityAuthRecheckDelayMs(), 3000);

  console.log('antigravity-sign-in-and-models: all checks passed');
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    const { disposeSessionHttpServer } = await import('../../src/electron/libs/session-http-server');
    disposeSessionHttpServer();
    rmSync(dir, { recursive: true, force: true });
    // The catalog probe keeps agy for a moment for follow-up reads.
    setTimeout(() => process.exit(process.exitCode ?? 0), 50);
  });
