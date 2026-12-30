// The style a design message is sent with, end to end on the real session
// handlers (startSession / handleSessionContinue): what the composer showed
// when the user sent it is what the agent is told and what the message
// records, for a first message, follow-ups, a message that waited in the
// queue while the composer moved on, and after the style is cleared. The
// records stay as they were sent, and each conversation keeps its own choice.
//
// The agent is the scripted agy, which logs every prompt it gets: Antigravity
// is sent the design state as an embedded resource. For an agent that gets it
// as text in the prompt, the turn's context is read where the handlers build it.
//
// No Electron: the main process modules run under Node with `electron` stubbed.
// Run: npm run transpile:electron && node scripts/tests/design-style-turn.test.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import Module from 'node:module';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const tmp = realpathSync(mkdtempSync(path.join(tmpdir(), 'aegis-design-style-turn-')));
const project = path.join(tmp, 'project');
mkdirSync(project, { recursive: true });
writeFileSync(path.join(project, 'README.md'), '# project\n');

// The handlers set up the whole app, which registers its local MCP servers in
// the agents' own configuration and looks for the agents' CLIs. None of that
// may reach the real home of whoever runs this: nothing Aegis-specific is
// inherited, and every path the main process resolves is sent into a
// temporary home. (See remote-bubble-modes.test.mjs, where this is asserted.)
for (const name of Object.keys(process.env)) if (name.startsWith('AEGIS_')) delete process.env[name];
const home = path.join(tmp, 'home');
mkdirSync(home, { recursive: true });
const callsLog = path.join(tmp, 'agy-calls.jsonl');
writeFileSync(callsLog, '');
Object.assign(process.env, {
  HOME: home,
  USERPROFILE: home,
  BUBBLE_HOME: path.join(tmp, 'bubble-home'),
  KIMI_CODE_HOME: path.join(home, '.kimi-code'),
  CODEX_HOME: path.join(home, '.codex'),
  CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
  XDG_CONFIG_HOME: path.join(home, '.config'),
  XDG_DATA_HOME: path.join(home, '.local/share'),
  XDG_CACHE_HOME: path.join(home, '.cache'),
  AEGIS_KIMI_LEGACY_MCP_PATH: path.join(home, '.kimi/mcp.json'),
  AEGIS_CODEX_USER_CONFIG_PATH: path.join(home, '.codex/config.toml'),
  AEGIS_CODEX_MCP_CONFIG_PATH: path.join(home, 'aegis-codex-mcp.toml'),
  AEGIS_BROWSER_USE_TEST_MODE: '1',
  AEGIS_REMOTE_LAN: '0',
  // The agy this app finds: the scripted one, which logs every call it gets.
  ANTIGRAVITY_CLI_PATH: path.join(root, 'scripts/fake-agy.mjs'),
  FAKE_AGY_LOG: callsLog,
});
process.setMaxListeners(64);

// ── Electron, as far as the main process modules touch it here. ──
const handlers = new Map();
const listeners = new Map();
const anything = new Proxy(function () {}, { get: (_t, key) => (key === 'then' ? undefined : anything), apply: () => anything, construct: () => anything });
const loose = (known) => new Proxy(known, { get: (target, key) => (key in target ? target[key] : anything) });
const electron = loose({
  app: loose({ getPath: () => path.join(tmp, 'profile'), isPackaged: false, getAppPath: () => root, getName: () => 'Aegis', getVersion: () => '0.0.0', on() {}, once() {}, whenReady: () => Promise.resolve() }),
  ipcMain: { handle: (name, fn) => handlers.set(name, fn), on: (name, fn) => listeners.set(name, fn), removeHandler: (name) => handlers.delete(name), removeAllListeners() {} },
  safeStorage: { isEncryptionAvailable: () => true, encryptString: (value) => Buffer.from(value), decryptString: (value) => Buffer.from(value).toString() },
  dialog: loose({ showMessageBox: async () => ({ response: 1 }) }),
});
mkdirSync(path.join(tmp, 'profile'), { recursive: true });
const load = Module._load;
Module._load = function (name, ...rest) { return name === 'electron' ? electron : load.call(this, name, ...rest); };

// The handlers log every start and send in development.
const log = console.log;
console.log = (...args) => { if (!/^\[(Session|Runner|ProviderService|feishu)/.test(String(args[0]))) log(...args); };
const warn = console.warn;
console.warn = (...args) => { if (!/^\[(Antigravity|Devin|MiniMax|MiMo|Kimi|Codex)/.test(String(args[0]))) warn(...args); };

const until = async (check, label, ms = 20000) => {
  const started = Date.now();
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() - started > ms) throw new Error(`Timed out: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
};

const calls = () => readFileSync(callsLog, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));

/** A window of the app, as far as the handlers need one: what it is sent, and what it sends. */
function appWindow() {
  const events = [];
  /** Called with each event as it is sent to the window, in the handlers' own tick. */
  const tap = { onEvent: null };
  const frame = { url: 'http://127.0.0.1:10087' };
  const webContents = { id: 1, mainFrame: frame, isDestroyed: () => false, send: (_channel, json) => { try { const event = JSON.parse(json); events.push(event); tap.onEvent?.(event); } catch { /* not an event */ } }, on() {}, once() {} };
  const window = loose({ isDestroyed: () => false, webContents: loose(webContents), on() {}, once() {} });
  const invoke = (channel, ...args) => handlers.get(channel)({ sender: webContents, senderFrame: frame }, ...args);
  /** An event from the app's own window, as its composer sends one. */
  const send = (event) => listeners.get('client-event')({ sender: webContents, senderFrame: frame }, JSON.stringify(event));
  return { window, events, invoke, send, tap };
}

let ipc;
let passed = false;
try {
  ipc = require(path.join(root, 'dist-electron/electron/ipc-handlers.js'));
  const store = require(path.join(root, 'dist-electron/electron/libs/session-store.js'));
  const { designContextText } = require(path.join(root, 'dist-electron/electron/design/focus.js'));
  const { designStyleTags } = require(path.join(root, 'dist-electron/shared/design-style-ref.js'));
  const { window, events, invoke, send } = appWindow();
  store.initialize();
  ipc.setupIPCHandlers(window);
  const idle = (id) => until(() => ['completed', 'idle', 'error'].includes(store.getSession(id)?.status), `task ${id} finished its turn`);
  const sentToAgent = () => calls().filter((call) => call.method === 'session/prompt');
  /** The style named in the design state the agent got with its latest prompt (null: none named). */
  const agentStyle = () => {
    const resource = sentToAgent().at(-1).params.prompt.find((block) => block.type === 'resource' && /design/.test(block.resource?.uri ?? ''));
    return resource ? JSON.parse(resource.resource.text).composerChoices?.style ?? null : null;
  };
  const records = (id) => store.getSessionHistory(id).filter((message) => message.type === 'user_prompt').map((message) => message.designStyle);
  const shown = (id) => events.filter((event) => event.type === 'stream.user_prompt' && event.payload.sessionId === id).map((event) => event.payload.designStyle);
  const pick = (sessionId, styleId) => invoke('design:composer', { sessionId, ...(styleId === undefined ? {} : { styleId }), variants: 1 });
  const composer = (sessionId) => invoke('design:composerChoice', { sessionId });
  /** One message from the composer, with the style it showed; waits for the agent's turn to end. */
  const say = async (sessionId, prompt, designStyle) => {
    const before = sentToAgent().length;
    await send({ type: 'session.continue', payload: { sessionId, prompt, provider: 'antigravity', ...(designStyle ? { designStyle } : {}) } });
    await until(() => sentToAgent().length === before + 1, `agy got "${prompt}"`);
    await idle(sessionId);
  };
  const warm = { id: 'warm-paper', name: 'Warm Paper' };
  const lavender = { id: 'lavender-haze', name: 'Lavender Haze' };

  // ── 1. A new design: the style picked on the draft goes with its first message. ──
  const draft = 'draft-design-1';
  await pick(draft, 'warm-paper');
  assert.deepEqual(await composer(draft), { styleId: 'warm-paper', styleName: 'Warm Paper', variants: 1 });
  await send({
    type: 'session.start',
    payload: { title: 'New design', prompt: 'Design a landing page for Atlas', cwd: project, provider: 'antigravity', startId: 'start-1', draftSessionId: draft, skipTitleGeneration: true, designStyle: warm, antigravityPermissionMode: 'accept-edits', antigravityThoughtLevel: 'low' },
  });
  const task = await until(() => store.listSessions().find((row) => row.provider === 'antigravity'), 'the design task exists');
  await until(() => sentToAgent().length === 1, 'agy got the first message');
  await idle(task.id);
  assert.equal(sentToAgent()[0].params.prompt[0].text, 'Design a landing page for Atlas', 'the message is as typed');
  assert.equal(agentStyle(), 'Warm Paper', 'the agent is told the style');
  assert.deepEqual(records(task.id), [warm], 'the message records it');
  assert.deepEqual(shown(task.id), [warm], 'and the window is sent it with the message');
  assert.deepEqual(await composer(task.id), { styleId: 'warm-paper', styleName: 'Warm Paper', variants: 1 }, "the draft's choice is the conversation's now");
  assert.deepEqual(await composer(draft), { variants: 1 });

  // ── 2. Nothing picked again: the next message goes with the same style. ──
  await say(task.id, 'Add a testimonials section', warm);
  assert.equal(agentStyle(), 'Warm Paper');
  assert.deepEqual(records(task.id), [warm, warm]);

  // ── 3. Queued behind a turn: the composer moved on to Lavender Haze before it went out. ──
  await pick(task.id, 'lavender-haze');
  await say(task.id, 'Make the hero shorter', warm);
  assert.equal(agentStyle(), 'Warm Paper', 'the queued message goes to the agent with the style it was sent with');
  assert.deepEqual(records(task.id).at(-1), warm, 'and is recorded with it');
  assert.equal((await composer(task.id)).styleName, 'Lavender Haze', 'the composer keeps the newer pick');

  // ── 4. Switched: the message after it goes as Lavender Haze; the earlier records stand. ──
  await say(task.id, 'Try a calmer palette', lavender);
  assert.equal(agentStyle(), 'Lavender Haze');
  assert.deepEqual(records(task.id), [warm, warm, warm, lavender]);

  // ── 5. Cleared: sent with none, recorded as none, and the agent is told no style. ──
  await pick(task.id, null);
  assert.deepEqual(await composer(task.id), { noStyle: true, variants: 1 });
  await say(task.id, 'Tighten the spacing', { id: null });
  assert.equal(agentStyle(), null);
  assert.deepEqual(records(task.id).at(-1), { id: null });
  // A message that did not come from the composer (no snapshot) goes by the saved choice: still none.
  await say(task.id, 'And the footer');
  assert.equal(agentStyle(), null);
  assert.deepEqual(records(task.id).at(-1), { id: null });

  // ── 6. Looking back: each message still says what it was sent with, and the bubbles show only the changes. ──
  const history = store.getSessionHistory(task.id);
  assert.deepEqual(records(task.id), [warm, warm, warm, lavender, { id: null }, { id: null }]);
  const prompts = history.filter((message) => message.type === 'user_prompt');
  assert.deepEqual(
    [...designStyleTags(history)].map(([index, label]) => `${prompts.indexOf(history[index]) + 1}:${label}`),
    ['1:Warm Paper', '4:Lavender Haze', '5:No style'],
  );
  assert.deepEqual(prompts.map((message) => message.prompt)[0], 'Design a landing page for Atlas', 'the text of a message is never changed');

  // ── 7. What a restart finds on disk: the conversation's choice, in the design database. ──
  const Database = require('better-sqlite3');
  const db = new Database(path.join(tmp, 'profile', 'designs', 'design.db'), { readonly: true });
  const saved = Object.fromEntries(db.prepare('SELECT session_id, prefs FROM design_composer').all().map((row) => [row.session_id, JSON.parse(row.prefs)]));
  db.close();
  assert.deepEqual(saved, { [task.id]: { noStyle: true } }, "only this conversation's choice, under its own id (nothing left under the draft's)");

  // ── 8. Another conversation: its own choice, and an ordinary chat gets no style record at all. ──
  const other = store.createSession({ title: 'Another task', cwd: project, provider: 'antigravity' });
  assert.deepEqual(await composer(other.id), { variants: 1 });
  await say(other.id, 'Just a question');
  assert.deepEqual(records(other.id), [undefined], 'no design work, no record');
  await pick(other.id, 'mint-fresh');
  await say(other.id, 'Sketch a settings page', { id: 'mint-fresh', name: 'Mint Fresh' });
  assert.equal(agentStyle(), 'Mint Fresh');
  assert.deepEqual(await composer(task.id), { noStyle: true, variants: 1 }, 'the first conversation keeps its own');

  // ── 9. An agent that gets the design state as text: the same holds for a queued message. ──
  // Its runtime check is answered "not ready", so no CLI starts; the message is stored and the turn's context is built first.
  const grok = require(path.join(root, 'dist-electron/electron/libs/grok-runtime-status.js'));
  grok.getGrokRuntimeStatus = () => Promise.resolve({ ready: false, cliAvailable: false, acpAvailable: false, authState: 'unknown', checkedAt: 0 });
  const inline = store.createSession({ title: 'A Grok design', cwd: project, provider: 'grok' });
  await pick(inline.id, 'lavender-haze');
  const from = events.length;
  await send({ type: 'session.continue', payload: { sessionId: inline.id, prompt: 'Draw the pricing page', provider: 'grok', designStyle: warm } });
  await until(() => events.slice(from).some((event) => event.type === 'runner.error'), 'the send ended');
  assert.deepEqual(records(inline.id), [warm]);
  assert.match(designContextText(inline.id), /<design_context>\nStyle guide: "Warm Paper"\. Read it with design_guide before drawing\.\n<\/design_context>/, 'the context of that turn names the style it was sent with');
  assert.equal((await composer(inline.id)).styleName, 'Lavender Haze');

  // ── 10. A message that never reaches the agent leaves the turn's style as it was. ──
  const { getDesignTurnStyle } = require(path.join(root, 'dist-electron/electron/design/focus.js'));
  const { effectiveDesignStyle, designStyleGuideFor } = require(path.join(root, 'dist-electron/electron/design/styles.js'));
  const mint = { id: 'mint-fresh', name: 'Mint Fresh' };
  assert.deepEqual(getDesignTurnStyle(other.id), mint, 'the turn in that conversation runs as Mint Fresh');
  // Refused: steering is locked while a delegated agent works under a running turn.
  const delegate = require(path.join(root, 'dist-electron/electron/libs/delegate-service.js'));
  const delegating = delegate.hasActiveDelegationForParent;
  delegate.hasActiveDelegationForParent = (id) => id === other.id;
  store.updateSessionStatus(other.id, 'running');
  const refusedFrom = events.length;
  const agentHad = sentToAgent().length;
  try {
    await send({ type: 'session.continue', payload: { sessionId: other.id, prompt: 'Use this style instead', provider: 'antigravity', designStyle: lavender } });
    await until(() => events.slice(refusedFrom).some((event) => event.type === 'runner.error' && /Steering is locked/.test(event.payload.message)), 'the message was refused');
  } finally {
    delegate.hasActiveDelegationForParent = delegating;
    store.updateSessionStatus(other.id, 'completed');
  }
  assert.equal(sentToAgent().length, agentHad, 'the agent never got it');
  assert.deepEqual(getDesignTurnStyle(other.id), mint, 'a refused message does not change the style of the turn that is running');
  assert.equal(effectiveDesignStyle(other.id)?.id, 'mint-fresh', 'so design_guide and new designs still go by it');
  assert.equal(records(other.id).length, 2, 'and nothing was recorded for it');
  // Answered by the app itself (/cost): the same holds.
  const localFrom = events.length;
  await send({ type: 'session.continue', payload: { sessionId: other.id, prompt: '/cost', provider: 'antigravity', designStyle: lavender } });
  await until(() => events.slice(localFrom).some((event) => event.type === 'stream.user_prompt' && event.payload.prompt === '/cost'), 'the app answered /cost itself');
  assert.equal(sentToAgent().length, agentHad);
  assert.deepEqual(getDesignTurnStyle(other.id), mint);

  // ── 11. A new design in a project with its own design system: "This project" holds from the first message. ──
  const styled = path.join(tmp, 'styled-project');
  mkdirSync(styled, { recursive: true });
  writeFileSync(path.join(styled, 'DESIGN.md'), '# Harbor\n\nInk on fog. Headlines in a slab serif, one teal accent.\n');
  // A draft has no session yet: its composer names the folder, and the project's own style is what applies.
  const draft2 = 'draft-design-2';
  const inherited = await invoke('design:composerChoice', { sessionId: draft2, cwd: styled });
  assert.equal(inherited.styleId, 'project', "the project's own style applies to a new design there");
  assert.equal(inherited.inherited, true);
  await pick(draft2, 'project');
  const pickedOwn = await composer(draft2);
  assert.equal(pickedOwn.styleId, 'project', 'picked, it still shows');
  assert.equal(pickedOwn.inherited, undefined);
  const own = { id: 'project', name: pickedOwn.styleName };
  // Sent from a draft whose folder only the message names (nothing asked about it before).
  const draft3 = 'draft-design-3';
  await pick(draft3, 'project');
  await send({
    type: 'session.start',
    payload: { title: 'Harbor', prompt: 'Design the Harbor home page', cwd: styled, provider: 'antigravity', startId: 'start-2', draftSessionId: draft3, skipTitleGeneration: true, designStyle: own, antigravityPermissionMode: 'accept-edits', antigravityThoughtLevel: 'low' },
  });
  const harbor = await until(() => store.listSessions().find((row) => row.cwd === styled), 'the Harbor task exists');
  await until(() => sentToAgent().length === agentHad + 1, 'agy got the Harbor message');
  await idle(harbor.id);
  assert.deepEqual(records(harbor.id), [own], "the first message is recorded with the project's style, not as sent with none");
  assert.match(agentStyle() ?? '', /^This project/, 'the agent is told it');
  assert.equal(effectiveDesignStyle(harbor.id)?.id, 'project', 'the turn runs with it');
  assert.match(designStyleGuideFor(harbor.id)?.text ?? '', /Ink on fog/, "and design_guide hands over the project's written guide");
  assert.equal((await composer(harbor.id)).styleId, 'project', "the draft's pick is the conversation's now");

  passed = true;
  console.log('design-style-turn: ok');
} catch (failure) {
  console.error(failure);
} finally {
  try { ipc?.cleanup(); } catch { /* closing */ }
  rmSync(tmp, { recursive: true, force: true });
  // At once: runners and servers keep the process alive.
  process.exit(passed ? 0 : 1);
}
