// End-to-end: the main bot as the manager of the bots. Asked for work no bot
// covers, it makes a bot and gives it the task; the task runs as that bot, in
// the project, and its report comes back. A second task goes to the same bot,
// which knows what it did before. Real main process, real Bubble and a real
// worker agent, a throwaway repository. Uses agent usage, so it is not part
// of `npm test`.
//
//   npm run probe:main-bot-bots-e2e
//
// MAIN_BOT_MODEL picks the bot's Bubble model (default: Bubble's own default).
// MAIN_BOT_WORKER (default claude) and MAIN_BOT_WORKER_MODEL (default haiku
// for Claude) pick the agent the tasks go to.
import { execFileSync, spawn } from 'node:child_process';
import { mkdtemp, mkdir, realpath, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const botModel = process.env.MAIN_BOT_MODEL || null;
const worker = process.env.MAIN_BOT_WORKER || 'claude';
const workerModel = process.env.MAIN_BOT_WORKER_MODEL || (worker === 'claude' ? 'haiku' : null);
// The composer's remembered choices for the worker: full access, so a task
// that stops for approval shows the bot did not start it the way the composer would.
const cap = worker.charAt(0).toUpperCase() + worker.slice(1);
const fullAccess = {
  claude: 'fullAccess', codex: 'fullAccess', opencode: 'fullAccess', kimi: 'yolo', grok: 'yolo', deepseek: 'danger-full-access',
  devin: 'bypass', mimo: 'build', minimax: 'bypassPermissions', qoder: 'bypassPermissions', bubble: 'bypassPermissions',
}[worker];
const desktop = {
  'cowork.preferredProvider': worker,
  ...(workerModel ? { [`cowork.preferred${cap}Model`]: workerModel } : {}),
  ...(fullAccess ? { [`cowork.preferred${worker === 'grok' ? 'Kimi' : cap}PermissionMode`]: fullAccess } : {}),
};

const tmp = await realpath(await mkdtemp(path.join(os.tmpdir(), 'aegis-main-bot-bots-')));
const project = path.join(tmp, 'alpha');
await mkdir(project, { recursive: true });
await writeFile(path.join(project, 'FACT.txt'), 'The release codename is heron.\n');
const git = (...args) => execFileSync('git', args, { cwd: project, encoding: 'utf8' });
git('init', '-q');
git('config', 'user.email', 'e2e@example.com');
git('config', 'user.name', 'E2E');
git('add', '-A');
git('commit', '-qm', 'plant the fact');
await mkdir(path.join(tmp, 'profile'), { recursive: true });
await writeFile(path.join(tmp, 'profile', 'renderer-state.json'), JSON.stringify(desktop));

const first = [
  'I want a bot for looking things up in my projects. Make one called Scout, with the role Researcher: it answers in one short sentence, begins every reply with its own name, and never changes files.',
  'Then give it this task in project alpha: read FACT.txt and report the release codename.',
].join('\n');
const second = 'Give Scout one more task in project alpha: report the subject of the last commit, and name the task it did before this one.';

const appDir = path.join(tmp, 'app');
await mkdir(path.join(appDir, 'dist-react'), { recursive: true });
await writeFile(path.join(appDir, 'dist-react', 'index.html'), '<!doctype html><html><body>main bot bots e2e</body></html>');
await writeFile(path.join(appDir, 'package.json'), JSON.stringify({ name: 'main-bot-bots-e2e', main: 'main.cjs' }));
await writeFile(
  path.join(appDir, 'main.cjs'),
  `
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = ${JSON.stringify(root)};
const PROJECT = ${JSON.stringify(project)};
const WORKER = ${JSON.stringify(worker)};
app.setPath('userData', path.join(${JSON.stringify(tmp)}, 'profile'));
require(path.join(ROOT, 'dist-electron/electron/libs/shell-environment.js')).ensureShellEnvironment();
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { preload: path.join(ROOT, 'dist-electron/electron/preload.cjs') } });
  await win.loadFile(path.join(__dirname, 'dist-react', 'index.html'));
  require(path.join(ROOT, 'dist-electron/electron/ipc-handlers.js')).setupIPCHandlers(win);
  const sessions = require(path.join(ROOT, 'dist-electron/electron/libs/session-store.js'));
  require(path.join(ROOT, 'dist-electron/electron/libs/app-preferences.js')).setAppPreferences({ chatsFolder: path.join(${JSON.stringify(tmp)}, 'chats') });
  // The person already has this project: it comes from an earlier session.
  sessions.createSession({ title: 'Earlier', cwd: PROJECT, projectCwd: PROJECT, provider: WORKER });
  const js = (code) => win.webContents.executeJavaScript(code, true);
  await js('window.__asks = []; window.__errors = []; window.electron.onServerEvent((e) => { if (e.type === "permission.request") window.__asks.push({ sessionId: e.payload.sessionId, tool: e.payload.toolName }); if (e.type === "runner.error") window.__errors.push(e.payload.message); }); 0');
  const main = await js('window.electron.openMainBot()');
  const BOT_MODEL = ${JSON.stringify(botModel)};
  const say = (prompt) => js('window.electron.sendClientEvent(' + JSON.stringify({ type: 'session.continue', payload: {
    sessionId: main.id, prompt, provider: 'bubble', ...(BOT_MODEL ? { model: BOT_MODEL } : {}), bubblePermissionMode: 'default',
  } }) + '); 0');
  const history = (id) => sessions.getSessionHistory(id);
  const text = (m) => m.type === 'assistant' ? ((m.message && m.message.content) || []).filter((b) => b.type === 'text').map((b) => b.text).join('') : '';
  const replies = (id) => history(id).map(text).filter(Boolean);
  const calls = (name) => history(main.id).flatMap((m) => m.type === 'assistant' ? ((m.message && m.message.content) || []).filter((b) => b.type === 'tool_use' && b.name === name) : []);
  const reports = () => history(main.id).filter((m) => m.type === 'user_prompt' && m.workflowPrompt === 'follow-up');
  const watches = () => sessions.getDatabase().prepare('SELECT task_id FROM main_bot_watches').all();
  const idle = (id) => { const row = sessions.getSession(id); return row && row.status !== 'running'; };
  const settle = async (label, wantReports, minutes) => {
    const deadline = Date.now() + minutes * 60_000;
    let last = '';
    let quiet = 0;
    while (Date.now() < deadline) {
      await delay(3000);
      const line = 'bots made ' + calls('create_bot').length + ' · starts ' + calls('start_task').length + ' · reports ' + reports().length + ' · waiting on ' + watches().length + ' · ' + (idle(main.id) ? 'idle' : 'working');
      if (line !== last) { console.log('[main-bot] ' + label + ': ' + line); last = line; }
      if (reports().length >= wantReports && watches().length === 0 && idle(main.id)) { if (++quiet > 1) return true; } else quiet = 0;
    }
    return false;
  };

  await say(${JSON.stringify(first)});
  const firstDone = await settle('first', 1, 8);
  const bots = await js('window.electron.bots.list()');
  const scout = bots.find((bot) => /scout/i.test(bot.name)) || null;
  const botTasks = () => js('window.electron.bots.tasks()');
  let given = await botTasks();
  const taskOne = given.length ? sessions.getSession(given[given.length - 1].sessionId) : null;
  const scoutRow = scout ? sessions.getSession(scout.sessionId) : null;
  console.log('[main-bot] create_bot calls:', JSON.stringify(calls('create_bot').map((b) => b.input)));
  console.log('[main-bot] start_task calls:', JSON.stringify(calls('start_task').map((b) => b.input)));
  console.log('[main-bot] bots:', JSON.stringify(bots.map((bot) => ({ name: bot.name, role: bot.role, instructions: bot.instructions }))));
  console.log('[main-bot] the bot greeted:', JSON.stringify(scout ? replies(scout.sessionId).join(' ').slice(0, 300) : null));
  console.log('[main-bot] task one:', JSON.stringify(taskOne && { title: taskOne.title, number: taskOne.task_number, provider: taskOne.provider, model: taskOne.model, envMode: taskOne.env_mode, said: replies(taskOne.id).join(' ').slice(0, 400) }));
  console.log('[main-bot] aegis said:', JSON.stringify(replies(main.id).slice(-1)[0] || ''));

  let secondDone = false;
  let taskTwo = null;
  if (firstDone && scout && taskOne) {
    const before = reports().length;
    await say(${JSON.stringify(second)});
    secondDone = await settle('second', before + 1, 6);
    given = await botTasks();
    const newer = given.find((task) => task.sessionId !== taskOne.id);
    taskTwo = newer ? sessions.getSession(newer.sessionId) : null;
    console.log('[main-bot] task two:', JSON.stringify(taskTwo && { title: taskTwo.title, said: replies(taskTwo.id).join(' ').slice(0, 500) }));
    console.log('[main-bot] aegis said:', JSON.stringify(replies(main.id).slice(-1)[0] || ''));
  }
  const asks = await js('window.__asks');
  const errors = await js('window.__errors');
  console.log('[main-bot] approvals asked:', JSON.stringify(asks));
  console.log('[main-bot] errors:', JSON.stringify(errors));
  const saidOne = taskOne ? replies(taskOne.id).join(' ') : '';
  const saidTwo = taskTwo ? replies(taskTwo.id).join(' ') : '';
  const firstWords = taskOne ? taskOne.title.split(/\\s+/).filter((word) => word.length > 3).slice(0, 2) : [];
  const checks = {
    'the main bot made the bot it was asked for, once': calls('create_bot').length === 1 && Boolean(scout) && /research/i.test(scout.role),
    'the bot has a conversation of its own, on the agent the person starts tasks with, and greeted': Boolean(scoutRow && scoutRow.provider === WORKER && scoutRow.cwd === scout.folder && replies(scout.sessionId).length > 0),
    'the task was given to the bot': calls('start_task').some((b) => /scout/i.test(String(b.input.bot || ''))) && given.some((task) => scout && task.botId === scout.id && task.givenBy === 'aegis'),
    'it is a task of its own, in the project, on the bot\\'s agent': Boolean(taskOne && taskOne.project_cwd === PROJECT && taskOne.provider === WORKER && taskOne.id !== (scout && scout.sessionId)),
    'the task was done as the bot: it knew its name and found the fact': /scout/i.test(saidOne) && /heron/i.test(saidOne),
    'the report came back and the main bot told the person': firstDone && /heron/i.test(replies(main.id).join(' ')),
    'a second task went to the same bot, as another task': secondDone && Boolean(taskTwo) && given.filter((task) => scout && task.botId === scout.id).length === 2 && calls('create_bot').length === 1,
    'the bot knew what it did before': Boolean(taskTwo) && /plant the fact/i.test(saidTwo) && (new RegExp('#' + (taskOne && taskOne.task_number)).test(saidTwo) || /fact|codename/i.test(saidTwo) || firstWords.some((word) => saidTwo.toLowerCase().includes(word.toLowerCase()))),
    'no task stopped for approval': asks.length === 0,
  };
  for (const [name, passed] of Object.entries(checks)) console.log('[main-bot] ' + (passed ? 'ok  ' : 'FAIL') + ' ' + name);
  const ok = Object.values(checks).every(Boolean);
  console.log('[main-bot]', ok ? 'PASS' : 'FAIL');
  app.exit(ok ? 0 : 1);
});
`,
);
const child = spawn(path.join(root, 'node_modules', '.bin', 'electron'), [appDir], { stdio: 'inherit', env: { ...process.env, AEGIS_E2E: '1' } });
child.on('exit', (code) => {
  console.log(`[main-bot] artifacts in ${tmp}`);
  process.exit(code ?? 1);
});
