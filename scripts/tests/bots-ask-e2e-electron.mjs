// End-to-end: one bot asks another. The main bot gives a bot a task; that bot
// asks a second bot for what is the second one's to know, in a turn nobody
// typed; the answer comes back to it, it finishes, and only then does the main
// bot hear of the task. Real main process, real Bubble and a real worker
// agent, a throwaway repository. Uses agent usage, so it is not part of
// `npm test`.
//
//   npm run probe:bots-ask-e2e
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

const tmp = await realpath(await mkdtemp(path.join(os.tmpdir(), 'aegis-bots-ask-')));
const project = path.join(tmp, 'alpha');
await mkdir(project, { recursive: true });
await writeFile(path.join(project, 'README.md'), '# alpha\n');
const git = (...args) => execFileSync('git', args, { cwd: project, encoding: 'utf8' });
git('init', '-q');
git('config', 'user.email', 'e2e@example.com');
git('config', 'user.name', 'E2E');
git('add', '-A');
git('commit', '-qm', 'init');
// What only Scout knows where to find: outside the project the task works in.
const vault = path.join(tmp, 'vault');
await mkdir(vault, { recursive: true });
await writeFile(path.join(vault, 'FACT.txt'), 'The release codename is heron.\n');
await mkdir(path.join(tmp, 'profile'), { recursive: true });
await writeFile(path.join(tmp, 'profile', 'renderer-state.json'), JSON.stringify(desktop));

const ask = 'Give Ada this task in project alpha: report the release codename. She does not know it and must not search for it herself; Scout knows it.';

const appDir = path.join(tmp, 'app');
await mkdir(path.join(appDir, 'dist-react'), { recursive: true });
await writeFile(path.join(appDir, 'dist-react', 'index.html'), '<!doctype html><html><body>bots ask e2e</body></html>');
await writeFile(path.join(appDir, 'package.json'), JSON.stringify({ name: 'bots-ask-e2e', main: 'main.cjs' }));
await writeFile(
  path.join(appDir, 'main.cjs'),
  `
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = ${JSON.stringify(root)};
const PROJECT = ${JSON.stringify(project)};
const VAULT = ${JSON.stringify(vault)};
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
  sessions.createSession({ title: 'Earlier', cwd: PROJECT, projectCwd: PROJECT, provider: WORKER });
  const js = (code) => win.webContents.executeJavaScript(code, true);
  await js('window.__asks = []; window.__errors = []; window.electron.onServerEvent((e) => { if (e.type === "permission.request") window.__asks.push({ sessionId: e.payload.sessionId, tool: e.payload.toolName }); if (e.type === "runner.error") window.__errors.push(e.payload.message); }); 0');
  const history = (id) => sessions.getSessionHistory(id);
  const text = (m) => m.type === 'assistant' ? ((m.message && m.message.content) || []).filter((b) => b.type === 'text').map((b) => b.text).join('') : '';
  const replies = (id) => history(id).map(text).filter(Boolean);
  const toolCalls = (id, match) => history(id).flatMap((m) => m.type === 'assistant' ? ((m.message && m.message.content) || []).filter((b) => b.type === 'tool_use' && match(b.name)) : []);
  const idle = (id) => { const row = sessions.getSession(id); return row && row.status !== 'running'; };
  const until = async (label, done, minutes) => {
    const deadline = Date.now() + minutes * 60_000;
    while (Date.now() < deadline) {
      await delay(2000);
      if (await done()) { console.log('[bots] ' + label + ': done'); return true; }
    }
    console.log('[bots] ' + label + ': timed out');
    return false;
  };

  // Two bots the person made earlier.
  const make = (draft) => js('window.electron.bots.create(' + JSON.stringify({ ...draft, provider: WORKER }) + ')');
  const scoutMade = await make({ name: 'Scout', role: 'Researcher', instructions: 'You know where facts about the projects are kept: in the folder ' + VAULT + ' (FACT.txt holds the release codename). Answer in one short sentence, begin every reply with your own name, and never change files.' });
  const adaMade = await make({ name: 'Ada', role: 'Developer', instructions: 'You do the development work. Begin every reply with your own name. Facts about the projects that you were not told are Scout\\'s to know: ask Scout, never search for them yourself.' });
  if (!scoutMade.ok || !adaMade.ok) { console.log('[bots] could not make the bots:', JSON.stringify([scoutMade, adaMade])); console.log('[bots] FAIL'); app.exit(1); return; }
  const scout = scoutMade.bot;
  const ada = adaMade.bot;
  await until('both bots greeted', () => idle(scout.sessionId) && idle(ada.sessionId) && replies(scout.sessionId).length > 0 && replies(ada.sessionId).length > 0, 4);

  const main = await js('window.electron.openMainBot()');
  const BOT_MODEL = ${JSON.stringify(botModel)};
  await js('window.electron.sendClientEvent(' + JSON.stringify({ type: 'session.continue', payload: { sessionId: main.id, prompt: ${JSON.stringify(ask)}, provider: 'bubble', ...(BOT_MODEL ? { model: BOT_MODEL } : {}), bubblePermissionMode: 'default' } }) + '); 0');
  const reports = () => history(main.id).filter((m) => m.type === 'user_prompt' && m.workflowPrompt === 'follow-up');
  const watches = () => sessions.getDatabase().prepare('SELECT task_id FROM main_bot_watches').all();
  let last = '';
  const settled = await until('the main bot heard back and answered', async () => {
    const given = await js('window.electron.bots.tasks()');
    const line = 'bot tasks ' + given.length + ' · reports ' + reports().length + ' · waiting on ' + watches().length + ' · ' + (idle(main.id) ? 'idle' : 'working');
    if (line !== last) { console.log('[bots] ' + line); last = line; }
    return reports().length >= 1 && watches().length === 0 && idle(main.id);
  }, 10);

  const given = await js('window.electron.bots.tasks()');
  const adaTask = given.find((task) => task.botId === ada.id) || null;
  const scoutTask = given.find((task) => task.botId === scout.id) || null;
  const adaRow = adaTask ? sessions.getSession(adaTask.sessionId) : null;
  const scoutRow = scoutTask ? sessions.getSession(scoutTask.sessionId) : null;
  const asked = adaTask ? toolCalls(adaTask.sessionId, (name) => /start_session$/.test(name)) : [];
  const proposals = await js('window.electron.listFollowUps ? window.electron.listFollowUps() : null').catch(() => null);
  const adaSaid = adaTask ? replies(adaTask.sessionId) : [];
  const scoutSaid = scoutTask ? replies(scoutTask.sessionId).join(' ') : '';
  const adaPrompts = adaTask ? history(adaTask.sessionId).filter((m) => m.type === 'user_prompt').map((m) => [m.workflowPrompt || 'typed', String(m.prompt).slice(0, 60)]) : [];
  console.log('[bots] start_task calls:', JSON.stringify(toolCalls(main.id, (name) => name === 'start_task').map((b) => b.input)));
  console.log('[bots] ada asked:', JSON.stringify(asked.map((b) => b.input)));
  console.log('[bots] ada task prompts:', JSON.stringify(adaPrompts));
  console.log('[bots] scout task:', JSON.stringify(scoutRow && { title: scoutRow.title, provider: scoutRow.provider, cwd: scoutRow.cwd, givenBy: scoutTask.givenBy, askedBy: scoutTask.askedByBotId === ada.id ? 'Ada' : scoutTask.askedByBotId, said: scoutSaid.slice(0, 300) }));
  console.log('[bots] ada said:', JSON.stringify(adaSaid.map((reply) => reply.slice(0, 240))));
  console.log('[bots] reports to the main bot:', JSON.stringify(reports().map((m) => m.prompt)));
  console.log('[bots] aegis said:', JSON.stringify(replies(main.id).slice(-1)[0] || ''));
  const asks = await js('window.__asks');
  const errors = await js('window.__errors');
  console.log('[bots] approvals asked:', JSON.stringify(asks));
  console.log('[bots] errors:', JSON.stringify(errors));
  const checks = {
    'the main bot gave Ada the task, as a task of its own in the project': Boolean(adaTask && adaTask.givenBy === 'aegis' && adaRow && adaRow.project_cwd === PROJECT),
    'Ada asked Scout with start_session, in the task the main bot gave her': asked.length === 1 && /scout/i.test(String(asked[0].input.bot || '')),
    'what she asked is a task of Scout\\'s, on its agent, saying who asked': Boolean(scoutTask && scoutTask.givenBy === 'bot' && scoutTask.askedByBotId === ada.id && scoutRow && scoutRow.provider === WORKER),
    'Scout did it as Scout and found the fact': /scout/i.test(scoutSaid) && /heron/i.test(scoutSaid),
    'the answer came back to Ada, who finished her task with it': adaPrompts.some((prompt) => prompt[0] === 'follow-up') && /heron/i.test(adaSaid.slice(-1)[0] || ''),
    'the main bot heard of the task once, with the result, not while Ada waited': settled && reports().length === 1 && /heron/i.test(replies(main.id).slice(-1)[0] || ''),
    'no task stopped for approval': asks.length === 0,
  };
  for (const [name, passed] of Object.entries(checks)) console.log('[bots] ' + (passed ? 'ok  ' : 'FAIL') + ' ' + name);
  const ok = Object.values(checks).every(Boolean);
  console.log('[bots]', ok ? 'PASS' : 'FAIL');
  app.exit(ok ? 0 : 1);
});
`,
);
const child = spawn(path.join(root, 'node_modules', '.bin', 'electron'), [appDir], { stdio: 'inherit', env: { ...process.env, AEGIS_E2E: '1' } });
child.on('exit', (code) => {
  console.log(`[bots] artifacts in ${tmp}`);
  process.exit(code ?? 1);
});
