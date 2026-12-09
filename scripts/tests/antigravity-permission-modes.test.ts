import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Antigravity's permission modes against scripts/fake-agy.mjs, which
 * reproduces what agy 1.5.27 was seen to do:
 * - Full Access: agy has it as a launch option of `agy acp`, so the mode
 *   decides how agy is started, a change of it starts agy again and reopens
 *   the session, and an agy without the option never gets it;
 * - the mode list: an agy that started without reaching Google leaves out
 *   Auto for as long as it runs, so the list is read again from a new
 *   process, in the main process, in the renderer's shared copy and for a
 *   session whose own process lacks the mode.
 */

const dir = mkdtempSync(path.join(tmpdir(), 'antigravity-modes-test-'));
const cwd = path.join(dir, 'project');
mkdirSync(cwd);
const logPath = path.join(dir, 'calls.jsonl');
const networkPath = path.join(dir, 'network');
const fakeAgy = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fake-agy.mjs');

process.env.ANTIGRAVITY_CLI_PATH = fakeAgy;
process.env.FAKE_AGY_LOG = logPath;
process.env.FAKE_AGY_NETWORK = networkPath;

type Event = { type: string; [key: string]: any };
type Call = { pid: number; method?: string; params?: Record<string, any>; spawn?: { args: string[]; cwd: string }; permission?: any; badArgs?: string[] };

const SKIP = '--dangerously-skip-permissions';
const FULL_ACCESS = 'full-access';

function readCalls(): Call[] {
  try {
    return readFileSync(logPath, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
  } catch {
    return [];
  }
}
const resetCalls = () => writeFileSync(logPath, '');
/** The agy processes started for sessions in `folder` (the catalog probe runs elsewhere). */
const spawnsIn = (folder: string) => readCalls().filter((call) => call.spawn && call.spawn.cwd.endsWith(path.basename(folder)));
const probeSpawns = () => readCalls().filter((call) => call.spawn && call.spawn.cwd.includes('aegis-antigravity-probe'));
const callsOf = (pid: number, method: string) => readCalls().filter((call) => call.pid === pid && call.method === method);
const network = (state: 'online' | 'degraded' | 'offline') => {
  if (state === 'online') rmSync(networkPath, { force: true });
  else writeFileSync(networkPath, state);
};

function withTimeout<T>(promise: Promise<T>, label: string, ms = 15_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function until(check: () => boolean, label: string, ms = 15_000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > ms) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

const results = (events: Event[]) => events.filter((event) => event.type === 'message' && event.message.type === 'result').map((event) => event.message);
const approvals = (events: Event[]) => events.filter((event) => event.type === 'permission_request');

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
  const modes = await import('../../src/shared/antigravity-modes');
  const { isFullAccessMode } = await import('../../src/shared/workflow');
  const picker = await import('../../src/ui/utils/antigravity-permission');
  const catalogStore = await import('../../src/ui/utils/antigravity-catalog');

  let threadSeq = 0;
  const open = async (input: Record<string, unknown> = {}, folder = cwd) => {
    const adapter = new AntigravityAcpAdapter({ stopGraceMs: 200 });
    const events: Event[] = [];
    adapter.events.on('event', (event: Event) => events.push(event));
    const threadId = `m${++threadSeq}`;
    const session = await withTimeout(
      adapter.startSession({ provider: 'antigravity', threadId, cwd: folder, prompt: '', ...input } as never),
      'startSession'
    );
    return { adapter, events, threadId, session };
  };
  /** A folder of its own, so the processes one case starts can be told from another's. */
  const project = (name: string) => {
    const folder = path.join(dir, name);
    mkdirSync(folder);
    return folder;
  };
  const turn = async (adapter: InstanceType<typeof AntigravityAcpAdapter>, events: Event[], threadId: string, input: Record<string, unknown>) => {
    const before = results(events).length;
    const sent = adapter.sendTurn({ threadId, ...input } as never);
    return { sent, done: () => until(() => results(events).length > before, 'the turn result') };
  };

  // ── The picker's rows ────────────────────────────────────────────────────
  {
    const agyModes = [
      { id: 'default', label: 'Default', description: 'Ask before edits and commands, per your permission settings.' },
      { id: 'accept-edits', label: 'Accept edits' },
      { id: 'auto', label: 'Auto' },
      { id: 'plan', label: 'Plan' },
    ];
    const rows = picker.buildAntigravityPermissionModeOptions({ modes: agyModes, fullAccess: true });
    assert.deepEqual(rows.map((row) => row.mode), ['default', 'accept-edits', 'auto', 'plan', FULL_ACCESS], "agy's modes as it lists them, then Full Access");
    assert.deepEqual(rows.at(-1), { mode: FULL_ACCESS, label: 'Full Access', description: 'Skip all permission checks', tone: 'full-access' });
    assert.equal(rows[0].description, agyModes[0].description, "agy's own words stay");
    assert.deepEqual(
      picker.buildAntigravityPermissionModeOptions({ modes: agyModes, fullAccess: false }).map((row) => row.mode),
      ['default', 'accept-edits', 'auto', 'plan'],
      'an agy without the option gets no Full Access row'
    );
    assert.deepEqual(
      picker.buildAntigravityPermissionModeOptions({ modes: agyModes.filter((mode) => mode.id !== 'auto'), fullAccess: true }).map((row) => row.mode),
      ['default', 'accept-edits', 'plan', FULL_ACCESS],
      'Auto is there when agy lists it and not otherwise'
    );
    assert.deepEqual(picker.buildAntigravityPermissionModeOptions({ modes: [], fullAccess: true }).map((row) => row.mode), ['default', FULL_ACCESS]);
    assert.deepEqual(picker.buildAntigravityPermissionModeOptions(null).map((row) => row.mode), ['default']);
    // An agy that names a mode of its own like this keeps the one row.
    assert.equal(
      picker.buildAntigravityPermissionModeOptions({ modes: [...agyModes, { id: FULL_ACCESS, label: 'Full access' }], fullAccess: true }).filter((row) => row.mode === FULL_ACCESS).length,
      1
    );

    const config = { modes: agyModes, defaultMode: 'default', fullAccess: true };
    assert.equal(picker.resolveAntigravityPermissionMode(FULL_ACCESS, config), FULL_ACCESS);
    assert.equal(picker.resolveAntigravityPermissionMode(FULL_ACCESS, { ...config, fullAccess: false }), 'default', 'Full Access saved for an agy that lost the option');
    assert.equal(picker.resolveAntigravityPermissionMode('auto', config), 'auto');
    assert.equal(picker.resolveAntigravityPermissionMode('auto', { ...config, modes: agyModes.filter((mode) => mode.id !== 'auto') }), 'default', 'Auto while agy does not list it');
    assert.equal(picker.resolveAntigravityPermissionMode(FULL_ACCESS, { modes: [], defaultMode: null, fullAccess: false }), FULL_ACCESS, 'before the list is read the saved choice is sent as it is');

    assert.equal(isFullAccessMode('antigravity', FULL_ACCESS), true, 'a workflow follows the chat into Full Access');
    assert.equal(isFullAccessMode('antigravity', 'auto'), false);
    assert.deepEqual(modes.antigravityAcpArgs(false), ['acp']);
    assert.deepEqual(modes.antigravityAcpArgs(true), ['acp', SKIP]);
  }

  // ── Whether this agy has the option ──────────────────────────────────────
  {
    network('online');
    cli.invalidateAntigravityCaches();
    assert.equal(await cli.antigravitySupportsFullAccess(), true);
    assert.equal((await cli.getAntigravityModelConfig()).fullAccess, true);
    assert.deepEqual(probeSpawns().at(-1)?.spawn?.args, ['acp'], 'the catalog probe is never started with the option');
    await withEnv({ FAKE_AGY_NO_SKIP_PERMISSIONS: '1' }, async () => {
      cli.invalidateAntigravityCaches();
      assert.equal(await cli.antigravitySupportsFullAccess(), false);
      assert.equal((await cli.getAntigravityModelConfig()).fullAccess, false);
    });
    cli.invalidateAntigravityCaches();
  }

  // ── Full Access from the first message ───────────────────────────────────
  {
    resetCalls();
    const folder = project('full-access-start');
    const { adapter, events, threadId } = await open({ antigravityPermissionMode: FULL_ACCESS, prompt: 'WRITE then RUN' }, folder);
    await until(() => results(events).length === 1, 'the turn result');
    const [started] = spawnsIn(folder);
    assert.deepEqual(started.spawn?.args, ['acp', SKIP], 'agy is started with its own option');
    assert.equal(spawnsIn(folder).length, 1);
    assert.equal(approvals(events).length, 0, 'agy asks for nothing');
    assert.equal(readCalls().some((call) => call.permission), false);
    assert.equal(results(events)[0].subtype, 'success');
    assert.equal(
      readCalls().some((call) => call.method === 'session/set_mode' && call.params?.modeId === FULL_ACCESS),
      false,
      'Full Access is never sent to agy as a session mode'
    );
    assert.deepEqual(readCalls().filter((call) => call.badArgs), []);
    await adapter.stopSession(threadId);
  }

  // ── Turned on and off in a running task ──────────────────────────────────
  {
    resetCalls();
    const folder = project('full-access-switch');
    const { adapter, events, threadId, session } = await open({ antigravityPermissionMode: 'default' }, folder);
    const sessionId = session.providerSessionId;

    // Default: agy asks, as before.
    const first = await turn(adapter, events, threadId, { prompt: 'WRITE', antigravityPermissionMode: 'default' });
    await until(() => approvals(events).length === 1, 'the approval in Default');
    await adapter.respondToRequest(threadId, approvals(events)[0].requestId, { behavior: 'allow', updatedInput: {} } as never);
    await first.done();
    assert.equal(spawnsIn(folder).length, 1);
    assert.deepEqual(spawnsIn(folder)[0].spawn?.args, ['acp']);

    // Full Access: a new agy with the option, the same session in it.
    const second = await turn(adapter, events, threadId, { prompt: 'WRITE then RUN', antigravityPermissionMode: FULL_ACCESS });
    await second.done();
    assert.equal(spawnsIn(folder).length, 2, 'agy is started again');
    const fullAccessProcess = spawnsIn(folder)[1];
    assert.deepEqual(fullAccessProcess.spawn?.args, ['acp', SKIP]);
    assert.notEqual(fullAccessProcess.pid, spawnsIn(folder)[0].pid);
    assert.deepEqual(callsOf(fullAccessProcess.pid, 'session/resume').map((call) => call.params?.sessionId), [sessionId], 'and reopens the same session');
    assert.equal(callsOf(fullAccessProcess.pid, 'session/prompt').length, 1, 'the turn ran in that process');
    assert.equal(approvals(events).length, 1, 'nothing more was asked');
    assert.equal(results(events).at(-1)?.subtype, 'success');

    // A second Full Access turn stays in the same process.
    const third = await turn(adapter, events, threadId, { prompt: 'WRITE', antigravityPermissionMode: FULL_ACCESS });
    await third.done();
    assert.equal(spawnsIn(folder).length, 2);
    assert.equal(approvals(events).length, 1);

    // A turn that names no mode keeps the one the task is in.
    const unnamed = await turn(adapter, events, threadId, { prompt: 'WRITE' });
    await unnamed.done();
    assert.equal(spawnsIn(folder).length, 2);
    assert.equal(approvals(events).length, 1);

    // Back to Default: a new agy without the option, and it asks again
    // before the prompt of that turn reaches any process.
    const fourth = await turn(adapter, events, threadId, { prompt: 'WRITE', antigravityPermissionMode: 'default' });
    await until(() => approvals(events).length === 2, 'the approval after leaving Full Access');
    assert.equal(spawnsIn(folder).length, 3);
    const plainProcess = spawnsIn(folder)[2];
    assert.deepEqual(plainProcess.spawn?.args, ['acp']);
    assert.deepEqual(callsOf(plainProcess.pid, 'session/resume').map((call) => call.params?.sessionId), [sessionId]);
    assert.equal(callsOf(fullAccessProcess.pid, 'session/prompt').length, 3, 'the Full Access process got no further prompt');
    await adapter.respondToRequest(threadId, approvals(events)[1].requestId, { behavior: 'deny', message: 'no' } as never);
    await fourth.done();
    assert.deepEqual(readCalls().filter((call) => call.badArgs), []);
    await adapter.stopSession(threadId);
  }

  // ── A task reopened after a restart, and Plan before it ──────────────────
  {
    resetCalls();
    const folder = project('full-access-resume');
    const { adapter, events, threadId } = await open({ antigravityPermissionMode: FULL_ACCESS, resumeSessionId: 'agy-kept-session', prompt: 'RUN' }, folder);
    await until(() => results(events).length === 1, 'the turn result');
    const [started] = spawnsIn(folder);
    assert.deepEqual(started.spawn?.args, ['acp', SKIP], 'a cold start of a Full Access task has the option from the first process');
    assert.deepEqual(callsOf(started.pid, 'session/resume').map((call) => call.params?.sessionId), ['agy-kept-session']);
    assert.equal(approvals(events).length, 0);

    // Plan is a mode of agy's: the option goes, the session is put in plan.
    const planned = await turn(adapter, events, threadId, { prompt: 'hello', antigravityPermissionMode: 'plan' });
    await planned.done();
    const planProcess = spawnsIn(folder)[1];
    assert.deepEqual(planProcess.spawn?.args, ['acp']);
    assert.deepEqual(callsOf(planProcess.pid, 'session/set_mode').map((call) => call.params?.modeId), ['plan']);

    // Full Access again: the session leaves plan for the mode sessions start in.
    const back = await turn(adapter, events, threadId, { prompt: 'SWITCH_MODE', antigravityPermissionMode: FULL_ACCESS });
    await back.done();
    const again = spawnsIn(folder)[2];
    assert.deepEqual(again.spawn?.args, ['acp', SKIP]);
    // agy went into plan by itself during that turn: reported as it is.
    assert.deepEqual(events.filter((event) => event.type === 'permission_mode_changed').map((event) => event.mode), ['plan']);
    // The next Full Access turn takes it out of plan again, in the same process.
    const out = await turn(adapter, events, threadId, { prompt: 'SWITCH_MODE then SWITCH_DEFAULT', antigravityPermissionMode: FULL_ACCESS });
    await out.done();
    assert.equal(spawnsIn(folder).length, 3);
    assert.deepEqual(callsOf(again.pid, 'session/set_mode').map((call) => call.params?.modeId), ['default']);
    // Back in its starting mode by itself, an agy started for Full Access is in Full Access.
    assert.deepEqual(events.filter((event) => event.type === 'permission_mode_changed').map((event) => event.mode), ['plan', 'plan', FULL_ACCESS]);
    await adapter.stopSession(threadId);
  }

  // ── An agy without the option ────────────────────────────────────────────
  await withEnv({ FAKE_AGY_NO_SKIP_PERMISSIONS: '1' }, async () => {
    cli.invalidateAntigravityCaches();
    resetCalls();
    const folder = project('no-option');
    const { adapter, events, threadId } = await open({ antigravityPermissionMode: FULL_ACCESS, prompt: 'WRITE' }, folder);
    await until(() => approvals(events).length === 1, 'the approval of an agy that cannot skip them');
    assert.deepEqual(spawnsIn(folder).map((call) => call.spawn?.args), [['acp']], 'it is started as it is');
    assert.deepEqual(readCalls().filter((call) => call.badArgs), [], 'and never with an option it does not have');
    await adapter.respondToRequest(threadId, approvals(events)[0].requestId, { behavior: 'allow', updatedInput: {} } as never);
    await until(() => results(events).length === 1, 'the turn result');
    await adapter.stopSession(threadId);
  });
  cli.invalidateAntigravityCaches();

  // ── The catalog after an agy that started without reaching Google ────────
  {
    network('degraded');
    cli.invalidateAntigravityCaches();
    resetCalls();
    const degraded = await cli.getAntigravityModelConfig();
    assert.deepEqual(degraded.modes.map((mode) => mode.id), ['default', 'accept-edits', 'plan'], 'models, and no Auto');
    assert.ok(degraded.availableModels.length > 0);
    assert.equal(probeSpawns().length, 1);

    network('online');
    assert.deepEqual((await cli.getAntigravityModelConfig()).modes.map((mode) => mode.id), ['default', 'accept-edits', 'plan'], 'an ordinary read still takes the answer it has');
    assert.deepEqual((await cli.getAntigravityModelConfig({ maxAgeMs: 60_000 })).modes.map((mode) => mode.id), ['default', 'accept-edits', 'plan']);
    assert.equal(probeSpawns().length, 1, 'without starting agy');

    const recovered = await cli.getAntigravityModelConfig({ maxAgeMs: 0 });
    assert.deepEqual(recovered.modes.map((mode) => mode.id), ['default', 'accept-edits', 'auto', 'plan'], 'a read that asks for a new answer gets Auto back');
    assert.equal(probeSpawns().length, 2, 'from a new agy process');
    assert.notEqual(probeSpawns()[0].pid, probeSpawns()[1].pid);
    assert.equal(cli.antigravityCatalogOffersMode('auto'), true);

    // Offline: no models. That answer is given to the one who asked again,
    // and never becomes or replaces the catalog.
    network('offline');
    const offline = await cli.getAntigravityModelConfig({ maxAgeMs: 0 });
    assert.equal(offline.availableModels.length, 0);
    assert.deepEqual(offline.modes.map((mode) => mode.id), ['default', 'accept-edits', 'plan']);
    assert.equal(cli.antigravityCatalogOffersMode('auto'), true, 'what agy offers when it is reachable is still known');
    const spawnsAfterOffline = probeSpawns().length;
    assert.deepEqual((await cli.getAntigravityModelConfig()).modes.map((mode) => mode.id), ['default', 'accept-edits', 'auto', 'plan'], 'an ordinary read still gets the last full answer');
    assert.equal(probeSpawns().length, spawnsAfterOffline);

    // With no full answer to fall back on, the offline one is kept briefly,
    // so status checks do not start agy each time.
    cli.invalidateAntigravityCaches();
    assert.equal((await cli.getAntigravityModelConfig()).availableModels.length, 0);
    network('online');
    const spawnsBefore = probeSpawns().length;
    assert.equal((await cli.getAntigravityModelConfig()).availableModels.length, 0);
    assert.equal(probeSpawns().length, spawnsBefore, 'without starting agy');
    assert.deepEqual((await cli.getAntigravityModelConfig({ maxAgeMs: 0 })).modes.map((mode) => mode.id), ['default', 'accept-edits', 'auto', 'plan'], 'until someone asks again');
  }

  // ── The renderer's shared copy ───────────────────────────────────────────
  {
    const list = (ids: string[], version = '1.5.27') => ({
      defaultModel: 'gemini-4-neon',
      options: ['gemini-4-neon'],
      availableModels: [{ id: 'gemini-4-neon', label: 'Gemini 4 Neon' }],
      modes: ids.map((id) => ({ id, label: id })),
      defaultMode: 'default',
      authMethods: [],
      imagePrompts: true,
      agentVersion: version,
      fullAccess: true,
    });
    const FULL = ['default', 'accept-edits', 'auto', 'plan'];
    const SHORT = ['default', 'accept-edits', 'plan'];
    const harness = (saved: ReturnType<typeof list> | null, answers: Array<ReturnType<typeof list> | null | Error>) => {
      const timers: Array<{ run: () => void; ms: number; cleared?: boolean }> = [];
      const reads: Array<number | undefined> = [];
      const savedLists: string[][] = [];
      let clock = 1_000_000;
      const store = catalogStore.createAntigravityCatalog({
        read: async (maxAgeMs) => {
          reads.push(maxAgeMs);
          const answer = answers.length > 1 ? answers.shift() : answers[0];
          if (answer instanceof Error) throw answer;
          return answer;
        },
        loadSaved: () => saved,
        save: (config) => savedLists.push(config.modes.map((mode) => mode.id)),
        now: () => clock,
        setTimer: (run, ms) => {
          const timer = { run, ms };
          timers.push(timer);
          return timer;
        },
        clearTimer: (handle) => {
          (handle as { cleared?: boolean }).cleared = true;
        },
      });
      const seen: string[][] = [];
      const unsubscribe = store.subscribe((config) => seen.push(config.modes.map((mode) => mode.id)));
      const pending = () => timers.filter((timer) => !timer.cleared);
      const fire = async () => {
        const timer = pending()[0];
        timer.cleared = true;
        timer.run();
        await store.settled();
      };
      return { store, timers, reads, savedLists, seen, pending, fire, unsubscribe, advance: (ms: number) => { clock += ms; } };
    };

    // The case this was written for: the first read after launch lost Auto.
    {
      const h = harness(list(FULL), [list(SHORT), list(SHORT), list(FULL)]);
      assert.deepEqual(h.store.get().modes.map((mode) => mode.id), FULL, 'the first paint is the list kept from the last launch');
      h.store.ensure();
      await h.store.settled();
      assert.deepEqual(h.seen, [SHORT], 'the composers show what agy offers right now');
      assert.deepEqual(h.savedLists, [], 'but the shorter list does not replace the kept one');
      assert.deepEqual(h.pending().map((timer) => timer.ms), [15_000], 'and the list is read again by itself');
      await h.fire();
      assert.deepEqual(h.reads, [undefined, 0], 'by a read that asks agy again');
      assert.deepEqual(h.pending().map((timer) => timer.ms), [30_000], 'still short: once more, after a longer pause');
      await h.fire();
      assert.deepEqual(h.seen, [SHORT, SHORT, FULL], 'Auto is back in every composer');
      assert.deepEqual(h.savedLists, [FULL]);
      assert.deepEqual(h.pending(), [], 'and nothing is left to recheck');
    }

    // An account that really has no Auto any more: accepted after the last pause.
    {
      const h = harness(list(FULL), [list(SHORT)]);
      h.store.ensure();
      await h.store.settled();
      const pauses: number[] = [];
      while (h.pending().length > 0) {
        pauses.push(h.pending()[0].ms);
        await h.fire();
      }
      assert.deepEqual(pauses, [...catalogStore.ANTIGRAVITY_RECHECK_DELAYS_MS]);
      assert.deepEqual(h.savedLists, [SHORT], 'then the shorter list is what agy offers');
      h.advance(catalogStore.ANTIGRAVITY_MENU_MAX_AGE_MS);
      h.store.ensure(catalogStore.ANTIGRAVITY_MENU_MAX_AGE_MS);
      await h.store.settled();
      assert.deepEqual(h.pending(), [], 'and it is not doubted again');
    }

    // Nothing kept, a short first list: taken as it is, and the menu asks again when it opens.
    {
      const h = harness(null, [list(SHORT), list(FULL)]);
      h.store.ensure(catalogStore.ANTIGRAVITY_MOUNT_MAX_AGE_MS);
      await h.store.settled();
      assert.deepEqual(h.savedLists, [SHORT]);
      assert.deepEqual(h.pending(), []);
      h.store.ensure(catalogStore.ANTIGRAVITY_MENU_MAX_AGE_MS);
      await h.store.settled();
      assert.equal(h.reads.length, 1, 'a menu opened right after a read asks nothing');
      h.advance(catalogStore.ANTIGRAVITY_MENU_MAX_AGE_MS);
      h.store.ensure(catalogStore.ANTIGRAVITY_MENU_MAX_AGE_MS);
      await h.store.settled();
      assert.deepEqual(h.reads, [undefined, catalogStore.ANTIGRAVITY_MENU_MAX_AGE_MS], 'a later one asks for an answer no older than that');
      assert.deepEqual(h.seen, [SHORT, FULL]);
    }

    // A read without models, or one that fails, replaces nothing. It is not
    // read again by itself (agy may be missing or signed out, and a read
    // starts it): the next composer, or the menu when it opens, asks again.
    {
      const h = harness(list(FULL), [{ ...list(SHORT), availableModels: [], options: [], defaultModel: null } as never, new Error('ipc'), list(FULL)]);
      h.store.ensure();
      await h.store.settled();
      assert.deepEqual(h.seen, []);
      assert.deepEqual(h.store.get().modes.map((mode) => mode.id), FULL);
      assert.deepEqual(h.pending(), [], 'no reads by itself after a failed one');
      h.store.ensure(catalogStore.ANTIGRAVITY_MOUNT_MAX_AGE_MS);
      await h.store.settled();
      assert.equal(h.reads.length, 2, 'the next composer asks again too');
      h.store.ensure(catalogStore.ANTIGRAVITY_MOUNT_MAX_AGE_MS);
      await h.store.settled();
      assert.deepEqual(h.seen, [FULL]);
    }

    // agy updates itself: a list that lost a mode is doubted across versions too.
    // Settings' refresh holds nothing against the answer.
    {
      const h = harness(list(FULL, '1.5.26'), [list(SHORT, '1.5.27'), list(FULL, '1.5.27')]);
      h.store.ensure();
      await h.store.settled();
      assert.deepEqual(h.savedLists, []);
      assert.deepEqual(h.pending().map((timer) => timer.ms), [15_000]);
      await h.fire();
      assert.deepEqual(h.savedLists, [FULL]);
      const r = harness(list(FULL), [list(SHORT)]);
      r.store.reset();
      await new Promise((resolve) => setImmediate(resolve));
      await r.store.settled();
      assert.deepEqual(r.savedLists, [SHORT]);
      assert.deepEqual(r.pending(), []);
      // With no composer on screen the refresh reads nothing: the next one that mounts does.
      const idle = harness(list(FULL), [list(SHORT)]);
      idle.unsubscribe();
      idle.store.reset();
      await new Promise((resolve) => setImmediate(resolve));
      await idle.store.settled();
      assert.equal(idle.reads.length, 0);
      idle.store.ensure(catalogStore.ANTIGRAVITY_MOUNT_MAX_AGE_MS);
      await idle.store.settled();
      assert.deepEqual(idle.savedLists, [SHORT], 'and nothing from before the refresh is held against that read');
    }

    // With no composer on screen a recheck reads nothing.
    {
      const h = harness(list(FULL), [list(SHORT)]);
      h.store.ensure();
      await h.store.settled();
      h.unsubscribe();
      await h.fire();
      assert.equal(h.reads.length, 1);
      assert.deepEqual(h.pending(), []);
    }

    // The shared copy over the real main-process read and the fake agy.
    {
      network('degraded');
      cli.invalidateAntigravityCaches();
      resetCalls();
      const timers: Array<() => void> = [];
      const store = catalogStore.createAntigravityCatalog({
        read: (maxAgeMs) => cli.getAntigravityModelConfig(typeof maxAgeMs === 'number' ? { maxAgeMs } : {}),
        loadSaved: () => ({ ...list(FULL, '1.5.14'), fullAccess: true }),
        save: () => undefined,
        setTimer: (run) => timers.push(run),
        clearTimer: () => undefined,
      });
      const seen: string[][] = [];
      store.subscribe((config) => seen.push(picker.buildAntigravityPermissionModeOptions(config).map((row) => row.mode)));
      store.ensure();
      await store.settled();
      assert.deepEqual(seen, [['default', 'accept-edits', 'plan', FULL_ACCESS]], 'the menu after a first read on a poor connection');
      network('online');
      timers.shift()!();
      await store.settled();
      assert.deepEqual(seen.at(-1), ['default', 'accept-edits', 'auto', 'plan', FULL_ACCESS], 'and after the network is back, with nothing restarted');
      assert.equal(probeSpawns().length, 2);
    }
  }

  // ── A session whose own agy lacks a mode the catalog lists ───────────────
  {
    network('online');
    cli.invalidateAntigravityCaches();
    await cli.getAntigravityModelConfig();
    assert.equal(cli.antigravityCatalogOffersMode('auto'), true);

    // The task's agy started on a poor connection; Auto is picked later.
    resetCalls();
    network('degraded');
    const folder = project('auto-later');
    const { adapter, events, threadId, session } = await open({ antigravityPermissionMode: 'default' }, folder);
    assert.equal(spawnsIn(folder).length, 1);
    network('online');
    const auto = await turn(adapter, events, threadId, { prompt: 'hello', antigravityPermissionMode: 'auto' });
    await auto.done();
    assert.equal(spawnsIn(folder).length, 2, 'a new agy is started for the mode');
    const second = spawnsIn(folder)[1];
    assert.deepEqual(second.spawn?.args, ['acp']);
    assert.deepEqual(callsOf(second.pid, 'session/resume').map((call) => call.params?.sessionId), [session.providerSessionId]);
    assert.deepEqual(callsOf(second.pid, 'session/set_mode').map((call) => call.params?.modeId), ['auto'], 'which has it');
    assert.equal(results(events).at(-1)?.subtype, 'success');
    await adapter.stopSession(threadId);

    // Still unreachable: one new start, then the session keeps its mode and is not restarted every turn.
    cli.invalidateAntigravityCaches();
    await cli.getAntigravityModelConfig();
    resetCalls();
    network('degraded');
    const stuck = project('auto-unavailable');
    const stuckSession = await open({ antigravityPermissionMode: 'default' }, stuck);
    for (const prompt of ['one', 'two']) {
      const next = await turn(stuckSession.adapter, stuckSession.events, stuckSession.threadId, { prompt, antigravityPermissionMode: 'auto' });
      await next.done();
    }
    assert.equal(spawnsIn(stuck).length, 2);
    assert.equal(readCalls().some((call) => call.method === 'session/set_mode' && call.params?.modeId === 'auto'), false, 'a mode the process does not list is not asked of it');
    assert.equal(results(stuckSession.events).every((result) => result.subtype === 'success'), true, 'the turns run, in the mode the session has');
    await stuckSession.adapter.stopSession(stuckSession.threadId);

    // The same at the start of a task: one more start before anything is sent.
    cli.invalidateAntigravityCaches();
    network('online');
    await cli.getAntigravityModelConfig();
    resetCalls();
    network('degraded');
    const starting = project('auto-at-start');
    const startingSession = await open({ antigravityPermissionMode: 'auto', prompt: 'hello' }, starting);
    await until(() => results(startingSession.events).length === 1, 'the turn result');
    assert.equal(spawnsIn(starting).length, 2);
    assert.equal(spawnsIn(starting).filter((call) => callsOf(call.pid, 'session/prompt').length > 0).length, 1, 'the prompt went to one process only');
    await startingSession.adapter.stopSession(startingSession.threadId);
    network('online');
  }

  console.log('antigravity-permission-modes: Full Access and the mode list hold');
}

main()
  .then(() => {
    rmSync(dir, { recursive: true, force: true });
    process.exit(0);
  })
  .catch((error) => {
    console.error(error);
    rmSync(dir, { recursive: true, force: true });
    process.exit(1);
  });
