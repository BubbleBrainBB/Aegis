// Antigravity end-to-end session & policy checks against scripts/fake-agy.mjs:
// - composer messages run through unmodified `agy acp` and adopt agy's own
//   title without spawning a redundant title one-shot;
// - under Google's updated Dec 1, 2026 Antigravity Additional Terms (§6),
//   background starts, workflow prompts, handoffs, main bot dispatch, one-shot
//   calls, and read-only headless `agy --print /usage` & `/credits` quota
//   queries are permitted;
// - woken self-turns, stop guards, and sign-in recovery keep working cleanly.
//
// No Electron: the main process modules run under Node with `electron` stubbed.
// Run: npm run transpile:electron && node scripts/tests/antigravity-human-driven.test.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import Module from 'node:module';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const tmp = realpathSync(mkdtempSync(path.join(tmpdir(), 'aegis-antigravity-')));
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
/** Every prompt agy was sent, as text. */
const prompts = () => calls().filter((call) => call.method === 'session/prompt').map((call) => call.params.prompt.map((block) => block.text ?? `[${block.type}]`).join('\n'));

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
  const { window, events, invoke, send, tap } = appWindow();
  store.initialize();
  ipc.setupIPCHandlers(window);
  const errors = () => events.filter((event) => event.type === 'runner.error').map((event) => event.payload.message);
  const idle = (id) => until(() => ['completed', 'idle', 'error'].includes(store.getSession(id)?.status), `task ${id} finished its turn`);
  const antigravityTasks = () => store.listSessions().filter((row) => row.provider === 'antigravity');

  // ── 1. The composer: a typed message reaches agy as typed. ──
  await send({
    type: 'session.start',
    payload: { title: 'New task', prompt: 'Please TITLE this. Then say hello', cwd: project, provider: 'antigravity', startId: 'start-1', antigravityPermissionMode: 'accept-edits', antigravityThoughtLevel: 'low' },
  });
  const task = await until(() => antigravityTasks()[0], 'the composer\'s task exists');
  await until(() => prompts().length === 1, 'agy got the message');
  await idle(task.id);
  assert.deepEqual(prompts(), ['Please TITLE this. Then say hello'], 'exactly what was typed, and nothing else was ever prompted');
  assert.deepEqual(errors(), []);
  // One session process (the catalog probe is another, and is never prompted).
  const promptedPids = new Set(calls().filter((call) => call.method === 'session/prompt').map((call) => call.pid));
  assert.equal(promptedPids.size, 1, 'no second agy was prompted (a title one-shot would be one)');
  for (const call of calls().filter((entry) => entry.spawn)) assert.deepEqual(call.spawn.args, ['acp']);
  assert.equal(calls().some((call) => call.badArgs), false, 'agy is only ever started as `agy acp`');
  const sessionPid = [...promptedPids][0];
  for (const call of calls().filter((entry) => /^session\/(new|resume|load)$/.test(entry.method ?? ''))) {
    if (call.pid === sessionPid) {
      assert.equal(call.params.mcpServers.length, 1, 'only Aegis design MCP is attached to a user session');
      assert.equal(call.params.mcpServers[0].name, 'aegis-design');
    } else {
      assert.deepEqual(call.params.mcpServers, [], 'the catalog probe attaches no MCP servers');
    }
  }
  const sessionCalls = () => calls().filter((call) => call.pid === sessionPid && call.method);
  assert.equal(sessionCalls().find((call) => call.method === 'session/new').params.cwd, project, 'agy works in the project folder');
  assert.ok(sessionCalls().some((call) => call.method === 'session/set_mode' && call.params.modeId === 'accept-edits'), 'the composer\'s mode');
  assert.ok(sessionCalls().some((call) => call.method === 'session/set_config_option' && call.params.configId === 'thought_level' && call.params.value === 'low'), 'the composer\'s thinking level');
  // The task is named by agy's own title for its session, not by a prompt of Aegis's.
  await until(() => store.getSession(task.id).title === 'Fake Title From Agy', 'agy\'s own title is adopted');
  const stored = store.getSession(task.id);
  assert.ok(stored.antigravity_session_id, 'the ACP session id is kept for reopening');
  assert.equal(stored.antigravity_permission_mode, 'accept-edits');
  assert.match(store.getSessionHistory(task.id).map((message) => JSON.stringify(message)).join('\n'), /echo: Please TITLE this/);

  // A follow-up from the composer, the same way.
  await send({ type: 'session.continue', payload: { sessionId: task.id, prompt: 'A second message', provider: 'antigravity' } });
  await until(() => prompts().length === 2, 'agy got the follow-up');
  await idle(task.id);
  assert.equal(prompts()[1], 'A second message');
  // A rename by the person stays: agy's later titles do not replace it.
  store.updateSessionTitle(task.id, 'My own name');
  await send({ type: 'session.continue', payload: { sessionId: task.id, prompt: 'TITLE again' } });
  await until(() => prompts().length === 3, 'agy got the third message');
  await idle(task.id);
  assert.equal(store.getSession(task.id).title, 'My own name');

  // A chat without a project: gets the chat's folder instructions just like other providers.
  await send({ type: 'session.start', payload: { title: 'New chat', prompt: 'Just chatting', chat: true, provider: 'antigravity', startId: 'start-2' } });
  await until(() => prompts().length === 4, 'agy got the chat message');
  const chat = antigravityTasks().find((row) => row.id !== task.id);
  await idle(chat.id);
  assert.ok(prompts()[3].includes('Just chatting'), 'chat prompt reached agy');
  assert.equal(chat.is_chat, 1);

  // ── 2. Updated ToS (§6): headless quota probe, background starts, workflows, handoffs and one-shots are permitted. ──
  const usageReport = await invoke('get-antigravity-plan-usage');
  assert.equal(usageReport.source, 'antigravity-cli');
  assert.equal(usageReport.quotasAvailable, true);
  assert.equal(usageReport.groups.length, 2);
  assert.ok(calls().some((call) => call.print?.prompt === '/usage'), 'quota probe invokes agy --print /usage');

  // A background start succeeds.
  const background = await invoke('session-start-background', { title: 'Scheduled', prompt: 'Run the nightly job', cwd: project, provider: 'antigravity' });
  assert.equal(background.ok, true, 'background start succeeds');
  assert.ok(background.sessionId);
  await idle(background.sessionId);
  assert.ok(prompts().some((p) => p.includes('Run the nightly job')));

  // A workflow follow-up succeeds.
  await send({ type: 'session.continue', payload: { sessionId: task.id, prompt: 'The workflow finished; continue.', workflowPrompt: 'follow-up' } });
  await until(() => prompts().some((p) => p.includes('The workflow finished; continue.')), 'workflow follow-up reached agy');
  await idle(task.id);

  // Handoff to and from Antigravity both succeed.
  const other = store.createSession({ title: 'A Bubble task', cwd: project, provider: 'bubble' });
  store.addMessage(other.id, { type: 'user_prompt', prompt: 'Start here' });
  const handoff = await invoke('session-handoff', { sessionId: other.id, targetProvider: 'antigravity' });
  assert.equal(handoff.ok, true, handoff.message);
  const away = await invoke('session-handoff', { sessionId: task.id, targetProvider: 'bubble' });
  assert.equal(away.ok, true, away.message);

  // One-shot prompts work through the unmodified agy harness.
  const { getProviderService } = require(path.join(root, 'dist-electron/electron/libs/provider/service.js'));
  const oneShot = await getProviderService().runOneShot({
    provider: 'antigravity',
    threadId: 'one-shot-x',
    cwd: project,
    prompt: 'Short check',
  });
  assert.match(oneShot.text, /echo: Short check/);

  // Ask Aegis (main bot): every task goes to a bot. Naming Antigravity starts
  // nothing by itself; a bot that runs on Antigravity takes the task, which
  // then runs on agy as a task of that bot.
  {
    const agentSettings = require(path.join(root, 'dist-electron/electron/feishu/agent-settings.js'));
    assert.ok(agentSettings.PROVIDERS.includes('antigravity'), 'antigravity is in shared agent settings');
    const resolved = agentSettings.resolveAgent(
      { provider: 'antigravity', model: 'gemini-4-neon' },
      {
        'cowork.preferredAntigravityPermissionMode': 'auto',
        'cowork.preferredAntigravityThoughtLevels': JSON.stringify({ 'gemini-4-neon': 'high' }),
      },
    );
    assert.equal(resolved.provider, 'antigravity');
    assert.equal(resolved.payload.antigravityPermissionMode, 'auto');
    assert.equal(resolved.payload.antigravityThoughtLevel, 'high');

    const tools = require(path.join(root, 'dist-electron/electron/libs/main-bot/tools.js')).createMainBotTools();
    const startTask = tools.find((tool) => tool.name === 'start_task');
    const work = { title: 'Fix the tests', goal: 'Green tests', prompt: 'Run the tests and fix what fails.', project: 'project' };

    // No bot yet: the task is not started on an agent Aegis picked, Antigravity or another.
    const promptedBefore = prompts().length;
    const sessionsBefore = store.listSessions().length;
    const refused = await startTask.execute({ ...work, agent: 'Antigravity' });
    assert.equal(refused.isError, true, 'start_task without a bot is refused');
    assert.match(String(refused.content), /Every task goes to a bot/);
    assert.equal(store.listSessions().length, sessionsBefore, 'and no task was made');
    assert.equal(prompts().length, promptedBefore, 'nor agy prompted');

    // The person makes a bot on Antigravity (Bots → New bot): it greets them in a conversation of its own.
    const made = await invoke('bot-create', { name: 'Tester', role: 'Tester', instructions: 'Runs the tests and fixes what fails.', provider: 'antigravity' });
    assert.equal(made.ok, true, `a bot can run on Antigravity: ${made.error}`);
    assert.equal(store.getSession(made.bot.sessionId)?.provider, 'antigravity', "the bot's own conversation is on Antigravity");
    await idle(made.bot.sessionId);
    assert.deepEqual(errors(), []);
    assert.equal(prompts().length, promptedBefore + 1, 'its greeting is the one message agy got');

    // Aegis starts work only in a turn the person wrote: with the bot there, but nobody asking, nothing starts.
    const promptedByBot = prompts().length;
    const unasked = await startTask.execute({ ...work, bot: 'Tester' });
    assert.equal(unasked.isError, true, 'start_task outside a turn the person wrote is refused');
    assert.match(String(unasked.content), /Only the person starts work/);
    assert.equal(antigravityTasks().some((row) => row.title === 'Fix the tests'), false);
    assert.equal(prompts().length, promptedByBot, 'agy was not prompted');

    // The person asks Aegis, in Aegis's own conversation.
    const aegis = await invoke('main-bot-open');
    store.addMessage(aegis.id, { type: 'user_prompt', prompt: 'Have Tester fix the tests.' });
    const answer = await startTask.execute({ ...work, bot: 'Tester' });
    assert.notEqual(answer.isError, true, `Ask Aegis start_task to a bot on Antigravity succeeds: ${answer.content}`);
    await until(() => prompts().some((p) => p.includes('Run the tests and fix what fails.')), "the bot's task reached agy");
    const botTask = antigravityTasks().find((row) => row.title === 'Fix the tests');
    assert.ok(botTask, 'Ask Aegis created the task on Antigravity, the agent of the bot');
    assert.notEqual(botTask.id, made.bot.sessionId, "as a task of its own, not in the bot's conversation");
    await idle(botTask.id);
    const given = (await invoke('bots-tasks')).find((entry) => entry.sessionId === botTask.id);
    assert.equal(given?.botId, made.bot.id, 'and it is that bot\'s task');
    // What the task answered is reported to Aegis's own conversation, on Aegis's
    // agent (Bubble here): the report is not another prompt to agy. Bubble is not
    // set up in this harness, so that turn may end with Bubble's own error.
    await until(
      () => store.getSessionHistory(aegis.id).some((message) => message.type === 'user_prompt' && message.workflowPrompt && message.prompt.includes('Fix the tests')),
      "the bot's report reached Aegis's conversation",
    );
    await until(() => ['completed', 'error'].includes(store.getSession(aegis.id)?.status), "Aegis's turn on the report ended");
    assert.equal(store.getSession(aegis.id)?.provider, 'bubble');
    assert.deepEqual(
      events.filter((event) => event.type === 'runner.error' && event.payload.sessionId !== aegis.id),
      [],
      'nothing went wrong in a conversation on Antigravity',
    );
    assert.equal(prompts().length, promptedBefore + 2, "agy was prompted twice: the bot's greeting and its task");
    // Still only the unmodified `agy acp`, for the bot's conversation and its task alike.
    for (const call of calls().filter((entry) => entry.spawn)) assert.deepEqual(call.spawn.args, ['acp']);
    assert.equal(calls().some((call) => call.badArgs), false, 'agy is only ever started as `agy acp`');
  }

  // Run Workflow: Antigravity is declared for implementer/reviewer/advisor roles.
  {
    const wf = require(path.join(root, 'dist-electron/electron/libs/workflow/member-configs.js'));
    const decl = wf.declarationFor('antigravity');
    assert.ok(decl, 'antigravity is declared for workflows');
    assert.deepEqual(wf.rolesFor(decl), ['implementer', 'reviewer', 'advisor']);
    assert.deepEqual(wf.memberSessionPayload(decl, 'reviewer', { antigravity: 'auto' }).payload, { antigravityPermissionMode: 'plan' });
    assert.deepEqual(wf.memberSessionPayload(decl, 'implementer', { antigravity: 'auto' }).payload, { antigravityPermissionMode: 'auto' });
    assert.deepEqual(wf.memberEffortPayload(decl, 'high'), { antigravityThoughtLevel: 'high' });
    const configs = wf.buildMemberConfigs(['antigravity'], 'antigravity', {
      antigravity: [{ id: 'gemini-4-neon', label: 'Gemini 4 Neon' }],
    });
    const member = configs.find((c) => c.name === 'antigravity');
    assert.ok(member && member.supportsEffort && member.models.includes('gemini-4-neon'));
  }
  const before = { prompts: prompts().length };

  // ── 3. The composer still works afterwards. ──
  await send({ type: 'session.continue', payload: { sessionId: task.id, prompt: 'Still here?' } });
  await until(() => prompts().length === before.prompts + 1, 'agy got the next typed message');
  await idle(task.id);
  assert.equal(prompts().at(-1), 'Still here?');

  // ── 3b. Design canvas & comments: prompt text stays verbatim; UI state rides ACP embeddedContext. ──
  {
    const { getDesignRepository } = require(path.join(root, 'dist-electron/electron/design/service.js'));
    const { setDesignFocus, setDesignComposerPrefs } = require(path.join(root, 'dist-electron/electron/design/focus.js'));
    const { buildDesignCommentPrompt } = require(path.join(root, 'dist-electron/shared/design-comment.js'));
    const repo = getDesignRepository();
    const created = repo.create(task.id, 'Calm Notes', 'A calm notes app', 'op-ag-1', undefined, { kind: 'agent', name: 'Antigravity' });
    const updated = repo.update(task.id, {
      documentId: created.id,
      operationId: 'op-ag-2',
      summary: 'Added Home',
      operations: [{ type: 'add', name: 'Home', width: 390, height: 844, html: '<main data-aegis-node-id="hero"><button data-aegis-node-id="cta">Start</button></main>' }],
    }, undefined, { kind: 'agent', name: 'Antigravity' });
    const board = updated.boards[0];
    setDesignFocus(task.id, { documentId: created.id, visibleBoardIds: [board.id], focusedBoardId: board.id });
    setDesignComposerPrefs(task.id, { variants: 2 });

    const countBefore = calls().filter((c) => c.method === 'session/prompt').length;
    await send({
      type: 'session.continue',
      payload: {
        sessionId: task.id,
        prompt: 'Make this calmer',
        designSelection: {
          documentId: created.id,
          boardIds: [board.id],
          nodeId: 'cta',
          label: 'button',
          contentRevision: board.contentRevision,
        },
      },
    });
    await until(() => calls().filter((c) => c.method === 'session/prompt').length === countBefore + 1, 'agy got the canvas message');
    await idle(task.id);
    const canvasBlocks = calls().filter((c) => c.method === 'session/prompt').at(-1).params.prompt;
    assert.deepEqual(canvasBlocks[0], { type: 'text', text: 'Make this calmer' }, 'no <design_context> appended to the typed text');
    assert.equal(canvasBlocks[1]?.type, 'resource', 'canvas state arrives as an ACP embeddedContext resource');
    assert.equal(canvasBlocks[1]?.resource?.mimeType, 'application/json');
    const parsedState = JSON.parse(canvasBlocks[1].resource.text);
    assert.equal(parsedState.openDesign.documentId, created.id);
    assert.equal(parsedState.selection.nodeId, 'cta');
    assert.equal(parsedState.composerChoices.variants, 2);

    // A design comment: effectivePrompt carries imperative instructions for other agents,
    // but Antigravity receives ONLY the user's comment text plus factual JSON resource.
    const comment = repo.comment(task.id, {
      documentId: created.id,
      boardId: board.id,
      contentRevision: board.contentRevision,
      text: 'Make the button full width',
      anchor: { rect: { x: 10, y: 20, width: 100, height: 40 }, nodeId: 'cta' },
      id: 'c-ag-1',
      toAgent: true,
      author: { kind: 'user', name: 'Designer' },
    });
    const effective = buildDesignCommentPrompt({
      text: 'Make the button full width',
      documentId: created.id,
      boardId: board.id,
      boardName: board.name,
      commentId: comment.id,
      contentRevision: board.contentRevision,
      documentRevision: updated.revision,
      anchor: comment.anchor,
    });
    assert.match(effective, /Read this board with design_read/, 'sanity: effectivePrompt contains machine instructions');
    await send({
      type: 'session.continue',
      payload: {
        sessionId: task.id,
        prompt: 'Make the button full width',
        effectivePrompt: effective,
        design: {
          kind: 'design-comment',
          documentId: created.id,
          documentTitle: created.title,
          boardId: board.id,
          boardName: board.name,
          commentId: comment.id,
          messageId: comment.messages[0].id,
        },
      },
    });
    await until(() => calls().filter((c) => c.method === 'session/prompt').length === countBefore + 2, 'agy got the comment turn');
    await idle(task.id);
    const commentBlocks = calls().filter((c) => c.method === 'session/prompt').at(-1).params.prompt;
    assert.deepEqual(commentBlocks[0], { type: 'text', text: 'Make the button full width' }, 'effectivePrompt instructions never replace the typed comment');
    assert.doesNotMatch(JSON.stringify(commentBlocks), /Read this board with design_read/, 'no imperative instructions anywhere in the ACP payload');
    const commentState = JSON.parse(commentBlocks[1].resource.text);
    assert.equal(commentState.comment.commentId, comment.id);
    assert.equal(commentState.comment.boardId, board.id);
    setDesignFocus(task.id, { documentId: created.id, open: false });
    setDesignComposerPrefs(task.id, null);
  }

  // ── 4. agy goes on by itself after a turn: the task runs again, then ends. ──
  // The typed message starts a command that outlives the turn. When it is
  // done agy takes the work up with no prompt from anyone; the handlers set
  // the task running for that turn, store it marked as agy's own, and finish it.
  const statuses = () => events.filter((event) => event.type === 'session.status' && event.payload.sessionId === task.id).map((event) => event.payload.status);
  const seenStatuses = statuses().length;
  const seenErrors = errors().length;
  const storedBefore = store.getSessionHistory(task.id).length;
  await send({ type: 'session.continue', payload: { sessionId: task.id, prompt: 'Start the build in the BACKGROUND' } });
  const turnRows = () => store.getSessionHistory(task.id).slice(storedBefore);
  const resultRows = () => turnRows().filter((message) => message.type === 'result');
  await until(() => resultRows().length === 1, 'the typed turn ended');
  await until(() => turnRows().some((message) => message.type === 'system' && message.subtype === 'init' && message.selfStarted), 'agy took the work up by itself');
  assert.equal(store.getSession(task.id).status, 'running', 'the task runs while agy works by itself');
  assert.equal(resultRows().length, 1, 'and that turn is still open');
  await until(() => resultRows().length === 2, 'the turn agy started ended');
  await idle(task.id);
  assert.equal(store.getSession(task.id).status, 'completed');
  assert.deepEqual(statuses().slice(seenStatuses).filter((status, index, all) => status !== all[index - 1]), ['running', 'completed', 'running', 'completed']);
  assert.equal(prompts().at(-1), 'Start the build in the BACKGROUND', 'nothing but the typed message was sent to agy');
  // What is stored reads as two turns: the typed one, then agy's own, each with its words and its result.
  const rowKinds = turnRows()
    .filter((message) => !(message.type === 'system' && message.subtype === 'token_usage'))
    .map((message) => {
      if (message.type === 'user_prompt' || message.type === 'result') return message.type;
      if (message.type === 'system') return message.selfStarted ? 'init by itself' : message.subtype;
      const block = message.message.content[0];
      return block.type === 'tool_use' ? `call ${block.id.replace(/_\d+$/, '')}` : block.type === 'tool_result' ? `result of ${block.tool_use_id.replace(/_\d+$/, '')}` : block.type;
    });
  assert.deepEqual(rowKinds, [
    'user_prompt',
    'thinking',
    'call call_bg',
    'text',
    'result of call_bg',
    'result',
    'init by itself',
    'thinking',
    'call call_check',
    'result of call_check',
    'text',
    'result',
  ]);
  const buildResult = turnRows().find((message) => message.type === 'assistant' && message.message.content[0].type === 'tool_result' && message.message.content[0].tool_use_id.startsWith('call_bg'));
  assert.equal(buildResult.message.content[0].content, 'built in 63s', 'the command\'s card holds its real output');
  assert.equal(errors().length, seenErrors, 'none of this is an error');

  // ── 5. A message typed while agy works by itself takes that work over. ──
  // agy's words so far are stored and shown above the new message, and from
  // the moment the message is shown the task runs until that message's own
  // result: nothing of the work agy had started marks it finished.
  {
    const from = events.length;
    const rowsBefore = store.getSessionHistory(task.id).length;
    await send({ type: 'session.continue', payload: { sessionId: task.id, prompt: 'Another BACKGROUND build, WAKE_HOLD' } });
    const streamed = (text) => events.slice(from).some((event) =>
      event.type === 'stream.message' && event.payload.message.type === 'stream_event' && String(event.payload.message.event?.delta?.text ?? '').includes(text));
    await until(() => streamed('Checking the artefact'), 'agy is writing by itself');
    assert.equal(store.getSession(task.id).status, 'running');
    await send({ type: 'session.continue', payload: { sessionId: task.id, prompt: 'And then?' } });
    await until(() => prompts().at(-1) === 'And then?', 'agy got the message');
    await idle(task.id);
    const seen = events.slice(from);
    const shownAt = seen.findIndex((event) => event.type === 'stream.user_prompt' && event.payload.prompt === 'And then?');
    const committedAt = seen.findIndex((event) =>
      event.type === 'stream.message' && event.payload.message.type === 'assistant' && event.payload.message.message.content[0].text === 'Checking the artefact. ');
    assert.ok(shownAt > 0 && committedAt > 0, 'both were sent to the window');
    assert.ok(committedAt < shownAt, 'agy\'s words are committed before the new message is shown');
    const after = seen.slice(shownAt).filter((event) => event.type === 'session.status' && event.payload.sessionId === task.id).map((event) => event.payload.status);
    // The task was running already; once the message is shown the only change is its own end.
    assert.deepEqual(after.filter((status, index, all) => status !== all[index - 1]), ['completed'], 'running from the message to its result');
    const stored = store.getSessionHistory(task.id).slice(rowsBefore);
    const lastPrompt = stored.findLastIndex((message) => message.type === 'user_prompt');
    assert.equal(stored.slice(lastPrompt).filter((message) => message.type === 'result').length, 1, 'one result ends it');
    assert.equal(stored.slice(0, lastPrompt).filter((message) => message.type === 'result').length, 1, 'the work agy started reported none of its own');
  }

  // ── 6. A result that replaces an earlier one keeps its place, also after a rewrite. ──
  // A fork or an edited message rewrites a task's stored history; rows added
  // later go below it. A message stored again under its own id is not new.
  {
    const row = store.createSession({ title: 'Order', cwd: project, provider: 'antigravity' });
    const at = Date.now() - 60_000;
    const callResult = (content) => ({ type: 'assistant', uuid: 'result-of-build', createdAt: at + 2, message: { content: [{ type: 'tool_result', tool_use_id: 'build', content, is_error: false }] } });
    store.addMessage(row.id, { type: 'user_prompt', prompt: 'one', createdAt: at });
    store.addMessage(row.id, { type: 'assistant', uuid: 'call-build', createdAt: at + 1, message: { content: [{ type: 'tool_use', id: 'build', name: 'Bash', input: { command: 'npm run build' } }] } });
    store.addMessage(row.id, callResult('npm run build'));
    store.replaceSessionHistory(row.id, store.getSessionHistory(row.id));
    store.addMessage(row.id, { type: 'user_prompt', prompt: 'two', createdAt: at + 10 });
    store.addMessage(row.id, { type: 'assistant', uuid: 'answer-two', createdAt: at + 11, message: { content: [{ type: 'text', text: 'later' }] } });
    // The command reports back: the same id, the same time.
    store.addMessage(row.id, callResult('built in 63s'));
    const order = store.getSessionHistory(row.id).map((message) => message.uuid ?? message.prompt);
    assert.deepEqual(order, ['one', 'call-build', 'result-of-build', 'two', 'answer-two']);
    assert.equal(store.getSessionHistory(row.id)[2].message.content[0].content, 'built in 63s');
    // A new message still goes below everything.
    store.addMessage(row.id, { type: 'assistant', uuid: 'answer-three', createdAt: at + 3, message: { content: [{ type: 'text', text: 'new' }] } });
    assert.equal(store.getSessionHistory(row.id).at(-1).uuid, 'answer-three');
    store.deleteSession(row.id);
  }

  // ── 7. Stop pressed after a message is shown and before it is sent. ──
  // Between showing a message and sending it the handlers await a check of
  // the agent's CLI. A Stop in that moment ends the task's run; the message
  // stays shown and must not be sent after all, on this runner or a new one.
  const cli = require(path.join(root, 'dist-electron/electron/libs/antigravity-cli.js'));
  {
    const sent = prompts().length;
    // Forget the cached check, so this one takes a real moment (it starts the CLI).
    cli.noteAntigravityAuthState('login_required');
    cli.noteAntigravityAuthState('ready');
    tap.onEvent = (event) => {
      if (event.type !== 'stream.user_prompt' || event.payload.prompt !== 'Do not run this') return;
      tap.onEvent = null;
      // On the loop's next turn: the message is shown, its check still awaited.
      setImmediate(() => send({ type: 'session.stop', payload: { sessionId: task.id } }));
    };
    const from = events.length;
    await send({ type: 'session.continue', payload: { sessionId: task.id, prompt: 'Do not run this' } });
    await until(() => store.getSession(task.id).status === 'idle', 'the task is stopped');
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.equal(prompts().length, sent, 'the stopped message never reached agy');
    assert.equal(store.getSession(task.id).status, 'idle');
    const afterStop = events.slice(from).filter((event) => event.type === 'session.status' && event.payload.sessionId === task.id).map((event) => event.payload.status);
    assert.equal(afterStop.at(-1), 'idle', 'and the task does not start running again');
    assert.ok(store.getSessionHistory(task.id).some((message) => message.type === 'user_prompt' && message.prompt === 'Do not run this'), 'the message stays in the conversation');
    // The next message is sent as usual.
    await send({ type: 'session.continue', payload: { sessionId: task.id, prompt: 'This one, please' } });
    await until(() => prompts().length === sent + 1, 'agy got the next message');
    await idle(task.id);
    assert.equal(prompts().at(-1), 'This one, please');
    assert.equal(store.getSession(task.id).status, 'completed');
  }

  // ── 8. The check fails after the message is shown. ──
  // The window is told the task failed (the error alone left it showing the
  // task as running), agy is not prompted, and the next message works.
  {
    const sent = prompts().length;
    const seenErrors = errors().length;
    cli.noteAntigravityAuthState('login_required', 'Authentication required');
    const from = events.length;
    assert.equal(await send({ type: 'session.continue', payload: { sessionId: task.id, prompt: 'While signed out' } }), undefined);
    await until(() => errors().length === seenErrors + 1, 'the reason is given');
    assert.match(errors().at(-1), /sign[- ]?in/i);
    const told = events.slice(from).filter((event) => event.type === 'session.status' && event.payload.sessionId === task.id).map((event) => event.payload.status);
    assert.equal(told.at(-1), 'error', 'the window is told the task failed');
    assert.equal(store.getSession(task.id).status, 'error');
    assert.equal(prompts().length, sent);
    cli.noteAntigravityAuthState('ready');
    await send({ type: 'session.continue', payload: { sessionId: task.id, prompt: 'Signed in again' } });
    await until(() => prompts().length === sent + 1, 'agy got the message after sign-in');
    await idle(task.id);
    assert.equal(store.getSession(task.id).status, 'completed');
  }

  // ── 9. The check fails while agy is at work by itself. ──
  // The message is not sent and the reason is given, but the task is not
  // failed: agy's own turn goes on, and the task's row and the window say
  // the same thing about it throughout (running, until that turn ends).
  {
    const from = events.length;
    await send({ type: 'session.continue', payload: { sessionId: task.id, prompt: 'One more BACKGROUND build, WAKE_HOLD' } });
    const streamed = (text) => events.slice(from).some((event) =>
      event.type === 'stream.message' && event.payload.message.type === 'stream_event' && String(event.payload.message.event?.delta?.text ?? '').includes(text));
    await until(() => streamed('Checking the artefact'), 'agy is writing by itself');
    const sent = prompts().length;
    const seenErrors = errors().length;
    const mark = events.length;
    cli.noteAntigravityAuthState('login_required', 'Authentication required');
    await send({ type: 'session.continue', payload: { sessionId: task.id, prompt: 'While signed out and busy' } });
    await until(() => errors().length === seenErrors + 1, 'the reason is given');
    assert.equal(prompts().length, sent, 'the message was not sent');
    const told = events.slice(mark).filter((event) => event.type === 'session.status' && event.payload.sessionId === task.id).map((event) => event.payload.status);
    assert.equal(told.includes('error'), false, 'the window is not told the task failed');
    assert.equal(store.getSession(task.id).status, 'running', 'and its row says running too');
    // What agy had written was committed before the message was shown; nothing is announced twice.
    const inits = store.getSessionHistory(task.id).filter((message) => message.type === 'system' && message.subtype === 'init' && message.selfStarted).length;
    cli.noteAntigravityAuthState('ready');
    await send({ type: 'session.continue', payload: { sessionId: task.id, prompt: 'Signed in, go on' } });
    await until(() => prompts().at(-1) === 'Signed in, go on', 'agy got the message');
    await idle(task.id);
    assert.equal(store.getSession(task.id).status, 'completed');
    assert.equal(store.getSessionHistory(task.id).filter((message) => message.type === 'system' && message.subtype === 'init' && message.selfStarted).length, inits);
  }

  // ── 10. Stop first, for every agent: a check that fails after a Stop. ──
  // The Stop guard sits in the path every agent's send takes. Claude's cold
  // start is the one with awaits of its own; its check is replaced here by
  // one this test answers, always "not ready", so nothing of Claude is ever
  // started. Stopped while the check is awaited, the task stays idle and no
  // error is reported; not stopped, the same failed check is reported as before.
  {
    const claudeStatus = require(path.join(root, 'dist-electron/electron/libs/claude-runtime-status.js'));
    const realCheck = claudeStatus.getClaudeRuntimeStatusCached;
    const notReady = { kind: 'install_required', ready: false, runtimeInstalled: false, runtimeSource: 'unknown', requiresAnthropicAuth: true, authSatisfied: false, hasApiKey: false, loggedIn: false, authMethod: null, apiProvider: null, cliPath: null, cliVersion: null, requestedModel: null, summary: 'Claude Code is not installed', detail: 'Install Claude Code to continue.', installCommand: null };
    let asked = 0;
    let answer = () => {};
    claudeStatus.getClaudeRuntimeStatusCached = () => {
      asked += 1;
      return new Promise((resolve) => { answer = () => resolve(notReady); });
    };
    try {
      const row = store.createSession({ title: 'A Claude task', cwd: project, provider: 'claude' });
      store.addMessage(row.id, { type: 'user_prompt', prompt: 'Earlier', createdAt: Date.now() - 5000 });
      const seenErrors = errors().length;
      const sending = send({ type: 'session.continue', payload: { sessionId: row.id, prompt: 'Stop this one', provider: 'claude' } });
      await until(() => asked === 1, 'Claude\'s check is awaited');
      assert.equal(store.getSession(row.id).status, 'running');
      await send({ type: 'session.stop', payload: { sessionId: row.id } });
      assert.equal(store.getSession(row.id).status, 'idle');
      answer();
      // The window's event is not awaited by its sender: let the send run to its end.
      await sending;
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(store.getSession(row.id).status, 'idle', 'the failed check does not turn the Stop into an error');
      assert.equal(errors().length, seenErrors, 'and no error is reported for a message the person stopped');
      assert.equal(asked, 1);

      // Not stopped: the failed check is reported, as it always was.
      const again = send({ type: 'session.continue', payload: { sessionId: row.id, prompt: 'And this one', provider: 'claude' } });
      await until(() => asked === 2, 'Claude\'s check is awaited again');
      answer();
      await again;
      await until(() => store.getSession(row.id).status === 'error', 'the failed check is reported');
      assert.equal(errors().length, seenErrors + 1);
      // The Stop of the first message does not reach the second.
      store.deleteSession(row.id);
    } finally {
      claudeStatus.getClaudeRuntimeStatusCached = realCheck;
    }
  }

  // ── 11. Full Access: the composer's mode decides how agy is started, and the task keeps it. ──
  {
    const SKIP = '--dangerously-skip-permissions';
    const fullProject = path.join(tmp, 'full-access-project');
    mkdirSync(fullProject, { recursive: true });
    const spawned = () => calls().filter((call) => call.spawn && call.spawn.cwd === fullProject);
    const asked = (id) => events.filter((event) => event.type === 'permission.request' && event.payload.sessionId === id);
    const promptsOf = (pid) => calls().filter((call) => call.pid === pid && call.method === 'session/prompt').length;
    const errorsBefore = errors().length;

    await send({
      type: 'session.start',
      payload: { title: 'Full access', prompt: 'WRITE the file', cwd: fullProject, provider: 'antigravity', startId: 'start-full', antigravityPermissionMode: 'full-access' },
    });
    const full = await until(() => antigravityTasks().find((row) => row.cwd === fullProject), 'the Full Access task exists');
    await until(() => spawned().length === 1 && promptsOf(spawned()[0].pid) === 1, 'agy got the message');
    await idle(full.id);
    assert.deepEqual(spawned()[0].spawn.args, ['acp', SKIP], 'agy is started with its own option for it');
    assert.equal(asked(full.id).length, 0, 'and asks for nothing');
    assert.equal(store.getSession(full.id).antigravity_permission_mode, 'full-access', 'the task keeps the mode');
    assert.equal(calls().some((call) => call.method === 'session/set_mode' && call.params.modeId === 'full-access'), false, 'which is never sent to agy as a session mode');

    // Stopped and continued by a sender that names no mode: the task's own mode starts agy.
    await send({ type: 'session.stop', payload: { sessionId: full.id } });
    await send({ type: 'session.continue', payload: { sessionId: full.id, prompt: 'WRITE once more' } });
    await until(() => spawned().length === 2 && promptsOf(spawned()[1].pid) === 1, 'the reopened task got the message');
    await idle(full.id);
    assert.deepEqual(spawned()[1].spawn.args, ['acp', SKIP], 'a task reopened in Full Access has the option from the start');
    assert.equal(asked(full.id).length, 0);

    // The composer back on Default: a new agy without the option, which asks before it writes.
    await send({ type: 'session.continue', payload: { sessionId: full.id, prompt: 'WRITE again', antigravityPermissionMode: 'default' } });
    await until(() => asked(full.id).length === 1, 'agy asks again');
    assert.equal(spawned().length, 3);
    assert.deepEqual(spawned()[2].spawn.args, ['acp']);
    assert.equal(promptsOf(spawned()[1].pid), 1, 'the Full Access process got no further prompt');
    assert.equal(store.getSession(full.id).antigravity_permission_mode, 'default');
    await send({ type: 'session.stop', payload: { sessionId: full.id } });
    assert.equal(calls().some((call) => call.badArgs), false);
    assert.equal(errors().length, errorsBefore, 'none of it is reported as an error');
  }

  passed = true;
  console.log('antigravity-human-driven: ok');
} catch (failure) {
  console.error(failure);
} finally {
  try { ipc?.cleanup(); } catch { /* closing */ }
  rmSync(tmp, { recursive: true, force: true });
  // At once: runners and servers keep the process alive.
  process.exit(passed ? 0 : 1);
}
