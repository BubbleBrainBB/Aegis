// Run after transpile:electron and vite build. The real renderer and IPC use
// a disposable profile. Only runner launch, wire transport and OS banners
// are replaced. Never use an installed provider or the user's workspace.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
if (!process.versions.electron) {
  const home = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'attention-'));
  const env = { HOME: home, CODEX_HOME: path.join(home, '.codex'), PATH: process.env.PATH,
    TMPDIR: home, AEGIS_E2E: '1', SCREENSHOTS: process.env.SCREENSHOTS || home };
  const child = require('node:child_process').spawnSync(require('electron'), [__filename], {
    cwd: root, env, stdio: 'inherit', timeout: 120000,
  });
  process.exit(child.status ?? 1);
}
const electron = require('electron');
const { app, BrowserWindow } = electron;
const home = process.env.HOME;
assert(home && home === process.env.TMPDIR && path.basename(home).startsWith('attention-'));
for (const folder of ['userData', 'documents', 'downloads', 'sessionData']) {
  const dir = path.join(home, folder);
  fs.mkdirSync(dir, { recursive: true });
  app.setPath(folder, dir);
}
app.commandLine.appendSwitch('use-mock-keychain');
electron.safeStorage.isEncryptionAvailable = () => false;
app.setAppPath(root);
const output = process.env.SCREENSHOTS;
fs.mkdirSync(output, { recursive: true });
const notices = [];
for (const channel of ['renderer-state:get-all-sync','get-window-glass-sync','get-ui-resume-state-sync','save-ui-resume-state-sync']) {
  electron.ipcMain.on(channel, event => {
    event.returnValue = channel.startsWith('renderer') ? { 'aegis-onboarding-complete': '1', 'cowork.preferredProvider': 'codex' } : null;
  });
}
electron.Notification.isSupported = () => true;
electron.Notification.prototype.show = function () { notices.push(this); };
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const load = name => require(path.join(root, 'dist-electron/electron', name));
let win;
const js = code => win.webContents.executeJavaScript(code, true);
async function wait(label, predicate) {
  for (let i = 0; i < 160; i++) {
    if (await predicate()) return;
    await delay(100);
  }
  throw Error('Timeout: ' + label);
}
const capture = async name => {
  await delay(350);
  const image = await win.webContents.capturePage();
  fs.writeFileSync(path.join(output, name + '.png'), image.toPNG());
};
const find = selector => 'document.querySelector(' + JSON.stringify(selector) + ')';
const visible = selector => wait(selector, () => js('!!' + find(selector) + '?.getClientRects().length'));
const click = selector => js(find(selector) + '.click()');
const fill = async (selector, text) => {
  await js(find(selector) + '.focus()');
  await win.webContents.insertText(text);
};
const focus = sessionId => win.webContents.send('server-event', JSON.stringify({ type: 'app.focusSession', payload: { sessionId } }));
async function test() {
  const loop = load('libs/agent-loop');
  const runs = new Map();
  const dispatches = [];
  loop.runAgentLoop = options => {
    assert.equal(options.session.provider, 'codex');
    runs.set(options.session.id, options);
    // Creating a named bot can prewarm its agent. Its initial prompt
    // then uses the warm handle. A panel reply must never use this path.
    return { abort() {}, send(prompt) { dispatches.push(prompt); return true; } };
  };
  win = new BrowserWindow({ width: 1220, height: 840, show: false,
    webPreferences: { preload: path.join(root, 'dist-electron/electron/preload.cjs'), backgroundThrottling: false } });
  win.webContents.on('console-message', (_, details) => {
    if (details.level === 'error') console.log('Renderer:', details.message?.slice(0, 240));
  });
  load('ipc-handlers').setupIPCHandlers(win);
  electron.ipcMain.removeHandler('get-agent-runtime-directory');
  electron.ipcMain.handle('get-agent-runtime-directory', () => ({
    entries: [{ provider: 'codex', state: 'ready', name: 'Codex' }], readyCount: 1, checkedAt: Date.now(),
  }));
  load('libs/app-preferences').setAppPreferences({ chatsFolder: path.join(home, 'chats') });
  const prefs = load('libs/notifications');
  const sessions = load('libs/session-store');
  const project = path.join(home, 'sample');
  fs.mkdirSync(project);
  const create = title => sessions.createSession({ title, provider: 'codex', cwd: project, projectCwd: project }).id;
  const task = create('Device verification');
  const other = create('Release notes');
  const ui = path.join(root, 'dist-react/index.html');
  const open = async id => {
    await win.loadFile(ui, { query: { sessionWindow: id } });
    await visible('[aria-label="My Tasks"]');
    await delay(650);
    focus(id);
    await delay(550);
  };
  win.show();
  app.focus({ steal: true });
  win.focus();
  await open(task);
  const manager = new (load('libs/provider/codex-app-server-manager').CodexAppServerManager)('/nonexistent');
  manager.initialized = true;
  manager.generation = 1;
  manager.child = { stdin: { writable: true } };
  const adapter = new (load('libs/provider/codex-adapter').CodexAdapter)('/nonexistent', { managerFactory: () => manager });
  loop.ensureProviderService();
  load('libs/provider/service').getProviderService().registerAdapter(adapter);
  const wire = [];
  const feed = data => manager.handleStdoutLine(JSON.stringify({ jsonrpc: '2.0', ...data }));
  manager.writeMessage = msg => {
    if (msg.method?.startsWith('turn/')) wire.push(msg);
    setImmediate(() => feed({ id: msg.id, result: {} }));
  };
  adapter.events.on('event', e => {
    if (e.message) runs.get(e.threadId).onMessage(e.message);
  });
  async function start(id) {
    const threadId = 'thread-' + id;
    const turnId = 'turn-' + id;
    const payload = { sessionId: id, provider: 'codex', prompt: 'Check the sample project and keep working.' };
    await js('window.electron.sendClientEvent(' + JSON.stringify({ type: 'session.continue', payload }) + ')');
    await wait('mock runner', () => runs.has(id));
    sessions.updateCodexSessionId(id, threadId);
    manager.sessions.set(id, { threadId: id, providerThreadId: threadId, generation: 1, cwd: project, status: 'ready' });
    adapter.runtimeManagers.set(id, manager);
    if (id === task) adapter.setupEventForwarding(manager);
    adapter.sessions.set(id, { threadId: id, providerThreadId: threadId, generation: 1 });
    feed({ method: 'turn/started', params: { threadId, turn: { id: turnId, status: 'inProgress' } } });
    await delay(400);
    return (key, text, attrs = {}) => {
      const item = { type: 'agentMessage', phase: 'final_answer', id: key, text, ...attrs };
      for (const method of ['item/started', 'item/completed']) feed({ method, params: { threadId, turnId, item } });
    };
  }
  const emit = await start(task);
  const beforeReply = dispatches.length;
  const message = { delivery: 'async' };
  const question = { delivery: 'async', questions: [{ title: 'Which device should I test?', options: ['Desktop', 'Laptop'] }, { title: 'Any other checks?' }] };
  const composer = '.aegis-chat-composer [contenteditable="true"]';
  await visible(composer);
  await fill(composer, 'Unsent draft');
  emit('progress', 'Please unlock the Desktop?', { phase: 'commentary' });
  emit('ordinary', 'Normal response.');
  await delay(300);
  assert.equal(notices.length, 0);
  assert.equal(await js('!!' + find('[data-codex-attention]')), false);
  assert(win.isFocused(), 'test window must have focus');
  emit('foreground', 'Background checks are still running.', message);
  await visible('[data-codex-message="foreground"]');
  assert.equal(await js('document.activeElement.matches(' + JSON.stringify(composer) + ')'), true);
  assert.equal(notices.length, 0);
  await click('[data-codex-message] button');
  await wait('read', () => !sessions.pendingCodexAttention().size);
  focus(other);
  await delay(650);
  emit('desktop', '请解锁测试设备。我会继续其他检查。', message);
  emit('desktop', '请解锁测试设备。我会继续其他检查。', message);
  emit('choice', 'Which device should I test?\n- Desktop\n- Laptop\n\nAny other checks?', question);
  assert.equal(notices.length, 2);
  await visible('[data-nav-badge]');
  await visible('[data-async-unread]');
  await click('[aria-label="My Tasks"]');
  await delay(500);
  await capture('tasks');
  notices[1].emit('click');
  await visible('[data-codex-question="choice"]');
  await capture('question');
  await click('[data-decision-option="0"]');
  await visible('[data-decision-other]');
  await fill('[data-decision-other]', 'Check reload');
  await click('[data-attention-toggle]');
  await click('[data-attention-toggle]');
  assert.equal(await js(find('[data-decision-other]') + '.value'), 'Check reload');
  await click('[data-decision-next]');
  await wait('one pending', () => sessions.pendingCodexAttention().get(task)?.length === 1);
  await visible('[data-codex-message="desktop"]');
  assert.equal(await js('!!' + find('[data-nav-badge]')), false);
  assert.equal(wire.length, 1);
  assert.match(wire[0].params.input[0].text, /A: Desktop.*A: Check reload/s);
  assert((await js(find(composer) + '.innerText')).includes('Unsent draft'));
  await open(other);
  assert.equal(notices.length, 2);
  notices[0].emit('click');
  const reply = '[data-codex-message="desktop"] textarea';
  await visible(reply);
  await fill(reply, '已经解锁了');
  assert.equal(await js("document.body.innerText.split('请解锁测试设备').length - 1"), 1);
  await capture('message');
  await click('[data-attention-toggle]');
  await wait('collapsed', () => js(find('[data-attention-toggle]') + '.ariaExpanded === "false"'));
  await click('[data-attention-toggle]');
  const approval = runs.get(task).onPermissionRequest('approval-test', 'Bash', { command: 'echo sample' });
  await visible('[data-permission-card]');
  assert.equal(await js(find(reply) + '.getClientRects().length'), 0);
  await capture('approval');
  runs.get(task).onPermissionDismissed('approval-test');
  assert.equal((await approval).behavior, 'deny');
  await visible(reply);
  assert.equal(await js(find(reply) + '.value'), '已经解锁了');
  await js('{' + 'const button=' + find('[data-codex-message="desktop"] button:last-child') + '; button.click(); button.click(); }');
  await wait('read after steer', () => !sessions.pendingCodexAttention().size);
  assert.equal(wire.length, 2);
  assert.equal(wire[1].params.input[0].text, '已经解锁了');
  for (const rpc of wire) {
    assert.equal(rpc.method, 'turn/steer');
    assert.equal(rpc.params.threadId, 'thread-' + task);
    assert.equal(rpc.params.expectedTurnId, 'turn-' + task);
  }
  assert(manager.hasActiveTurn(task));
  assert.equal(dispatches.length, beforeReply, 'neither reply was queued');
  assert.equal(sessions.getSessionHistory(task).filter(m => m.type === 'user_prompt' && m.steer).length, 2);
  console.log('PASS: task, ordinary messages, focus, concurrent items, navigation, draft, reload, two exact steers');
  win.hide();
  await delay(300);
  emit('background', 'Still working.', message);
  emit('background-q', '', question);
  assert.equal(notices.length, 4);
  prefs.setNotificationSettings({ inputRequired: false });
  emit('muted', 'No banner.', message);
  assert.equal(notices.length, 4);
  notices[3].emit('click');
  await visible('[data-codex-question="background-q"]');
  assert(win.isVisible());
  await click('[data-codex-question="background-q"] [data-decision-panel] > div:last-child > button:first-child');
  await wait('skipped', () => sessions.pendingCodexAttention().get(task)?.length === 2);
  assert.equal(wire.length, 2);
  console.log('PASS: background, preference, click to specific question, skip');
  const made = await js('window.electron.bots.create({name:"SampleBot",role:"Developer",instructions:"Check the sample.",provider:"codex",avatarShape:"squircle",avatarColor:"blue"})');
  assert(made.bot);
  await open(made.bot.sessionId);
  const botEmit = await start(made.bot.sessionId);
  const beforeBotReply = dispatches.length;
  botEmit('bot', 'Please unlock the test device. Other checks are running.', message);
  await visible('[data-codex-message="bot"]');
  assert((await js(find('[data-codex-attention]') + '.innerText')).includes('SampleBot'));
  await capture('bot');
  await click('[data-codex-message="bot"] button');
  await wait('bot read', () => !sessions.pendingCodexAttention().has(made.bot.sessionId));
  assert.equal(wire.length, 2);
  botEmit('bot-question', '', { delivery: 'async', questions: [{ title: 'What should I check next?' }] });
  await visible('[data-codex-question="bot-question"] [data-decision-other]');
  await fill('[data-codex-question="bot-question"] [data-decision-other]', 'Reload');
  await click('[data-codex-question="bot-question"] [data-decision-next]');
  await wait('bot answered', () => !sessions.pendingCodexAttention().has(made.bot.sessionId));
  assert.equal(wire.length, 3);
  assert.equal(wire[2].params.threadId, 'thread-' + made.bot.sessionId);
  assert.equal(wire[2].params.expectedTurnId, 'turn-' + made.bot.sessionId);
  assert.equal(dispatches.length, beforeBotReply);
  console.log('PASS: named bot identity, mark read without reply and direct free-text question');
}
app.whenReady().then(test).then(() => app.exit(0)).catch(async error => {
  console.error(error);
  if (win) {
    console.error((await js('document.body.innerText.slice(0,450)')).replaceAll(home, '<tmp>'));
    await capture('failure');
  }
  app.exit(1);
});
