// End-to-end: a bot runs an automation. The run is a task of the bot's own,
// on the bot's agent, named after the automation, in the bot's folder and no
// project; nobody approves anything, and it changes a file in the project its
// prompt names. The bot's own conversation then knows which automations it
// runs. Real main process and a real agent, a throwaway project. Uses agent
// usage, so it is not part of `npm test`.
//
//   npm run probe:bots-e2e
//
// BOT_AGENT (default claude) and BOT_MODEL (default haiku for Claude) pick the agent.
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, realpath, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const agent = process.env.BOT_AGENT || 'claude';
const model = process.env.BOT_MODEL || (agent === 'claude' ? 'haiku' : null);
const cap = (text) => text.charAt(0).toUpperCase() + text.slice(1);

const tmp = await realpath(await mkdtemp(path.join(os.tmpdir(), 'aegis-bots-')));
const project = path.join(tmp, 'alpha');
await mkdir(project, { recursive: true });
await writeFile(path.join(project, 'FACT.txt'), 'The release codename is heron.\n');
await mkdir(path.join(tmp, 'profile'), { recursive: true });
// A new bot starts with what the composer would start its agent with: the model is named there.
await writeFile(path.join(tmp, 'profile', 'renderer-state.json'), JSON.stringify(model ? { [`cowork.preferred${cap(agent)}Model`]: model } : {}));

const appDir = path.join(tmp, 'app');
await mkdir(path.join(appDir, 'dist-react'), { recursive: true });
await writeFile(path.join(appDir, 'dist-react', 'index.html'), '<!doctype html><html><body>bots e2e</body></html>');
await writeFile(path.join(appDir, 'package.json'), JSON.stringify({ name: 'bots-e2e', main: 'main.cjs' }));
await writeFile(
  path.join(appDir, 'main.cjs'),
  `
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = ${JSON.stringify(root)};
const PROJECT = ${JSON.stringify(project)};
app.setPath('userData', path.join(${JSON.stringify(tmp)}, 'profile'));
require(path.join(ROOT, 'dist-electron/electron/libs/shell-environment.js')).ensureShellEnvironment();
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { preload: path.join(ROOT, 'dist-electron/electron/preload.cjs') } });
  await win.loadFile(path.join(__dirname, 'dist-react', 'index.html'));
  require(path.join(ROOT, 'dist-electron/electron/ipc-handlers.js')).setupIPCHandlers(win);
  const sessions = require(path.join(ROOT, 'dist-electron/electron/libs/session-store.js'));
  require(path.join(ROOT, 'dist-electron/electron/libs/app-preferences.js')).setAppPreferences({ chatsFolder: path.join(${JSON.stringify(tmp)}, 'chats') });
  const js = (code) => win.webContents.executeJavaScript(code, true);
  await js('window.__errors = []; window.__asked = []; window.electron.onServerEvent((e) => { if (e.type === "runner.error") window.__errors.push(e.payload.message); if (e.type === "permission.request") window.__asked.push(e.payload.toolName); }); 0');
  const send = (event) => js('window.electron.sendClientEvent(' + JSON.stringify(event) + '); 0');
  const AGENT = ${JSON.stringify(agent)};
  const history = (id) => sessions.getSessionHistory(id);
  const text = (m) => m.type === 'assistant' ? ((m.message && m.message.content) || []).filter((b) => b.type === 'text').map((b) => b.text).join('') : '';
  const replies = (id) => history(id).map(text).filter(Boolean);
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

  // A project the person works in: the run's prompt names it, and the bot finds where it is.
  sessions.createSession({ title: 'Earlier work', cwd: PROJECT, provider: AGENT });

  const created = await js('window.electron.bots.create(' + JSON.stringify({ name: 'Ada', role: 'Developer', instructions: 'Answer in one short sentence.', provider: AGENT, avatarShape: 'squircle', avatarColor: 'blue' }) + ')');
  console.log('[bots] created:', JSON.stringify(created.ok ? { started: created.started, bot: created.bot } : created));
  if (!created.ok) { console.log('[bots] errors:', JSON.stringify(await js('window.__errors'))); console.log('[bots] FAIL'); app.exit(1); return; }
  const bot = created.bot;
  await until('it greets the person', () => idle(bot.sessionId) && replies(bot.sessionId).length > 0, 3);

  // An automation Ada runs: no project is picked, the prompt says where the work is.
  const PROMPT = 'In alpha, read FACT.txt and write the release codename, in capitals, into a new file CODENAME.txt beside it. Then reply with the codename and your own name.';
  const automation = await js('window.electron.saveAutomation(' + JSON.stringify({ name: 'Codename check', prompt: PROMPT, botId: bot.id, schedule: { kind: 'daily', timeOfDay: '09:00' }, enabled: true }) + ')');
  console.log('[bots] automation:', JSON.stringify({ id: automation.id, botId: automation.botId, projectCwd: automation.projectCwd, nextRunAt: automation.nextRunAt }));
  const started = await js('window.electron.runAutomationNow(' + JSON.stringify(automation.id) + ')');
  console.log('[bots] run:', JSON.stringify(started));
  const runId = started.sessionId || '';
  const duringRun = runId ? sessions.getAutomation(automation.id) : null;
  const runningWhileItGoes = runId ? sessions.hasRunningAutomationRun(automation.id) : false;
  await until('the run ends', () => Boolean(runId) && idle(runId) && sessions.getAutomation(automation.id).lastRunStatus !== null, 5);
  const run = runId ? sessions.getSession(runId) : null;
  const said = runId ? replies(runId).join(' ') : '';
  console.log('[bots] the run said:', JSON.stringify(said.slice(0, 400)));
  const first = runId ? history(runId).find((m) => m.type === 'user_prompt') : null;
  const tasks = await js('window.electron.bots.tasks()');
  const task = tasks.find((entry) => entry.sessionId === runId);
  const after = sessions.getAutomation(automation.id);
  const written = fs.existsSync(path.join(PROJECT, 'CODENAME.txt')) ? fs.readFileSync(path.join(PROJECT, 'CODENAME.txt'), 'utf8') : '';
  console.log('[bots] CODENAME.txt:', JSON.stringify(written));

  // Its own conversation is told which automations it runs, with its next turn.
  const before = replies(bot.sessionId).length;
  await send({ type: 'session.continue', payload: { sessionId: bot.sessionId, prompt: 'Which automations do you run, and when? Name them.' } });
  await until('it says which automations it runs', () => idle(bot.sessionId) && replies(bot.sessionId).length > before, 3);
  const knows = replies(bot.sessionId).slice(before).join(' ');
  console.log('[bots] its own conversation:', JSON.stringify(knows.slice(0, 300)));

  // A bot that is unmade takes what it ran with it.
  const removed = await js('window.electron.bots.remove(' + JSON.stringify(bot.id) + ')');
  const left = (await js('window.electron.getAutomations()')).automations.map((entry) => entry.name);

  const errors = await js('window.__errors');
  const asked = await js('window.__asked');
  console.log('[bots] errors:', JSON.stringify(errors), 'asked:', JSON.stringify(asked));
  const checks = {
    'the automation names its bot and no project': automation.botId === bot.id && automation.projectCwd === '',
    'the run started, and its automation read as running while it went': started.ok === true && Boolean(runId) && runningWhileItGoes && duringRun.lastRunStatus === null,
    'the run is a task named after the automation, listed like any other': Boolean(run && run.title === 'Codename check' && run.hidden_from_threads !== 1),
    'it runs in the bot\\'s folder and belongs to no project': Boolean(run && run.cwd === bot.folder && run.is_chat === 1),
    'it runs on the bot\\'s agent${model ? ' and model' : ''}': Boolean(run && run.provider === AGENT${model ? ` && String(run.model || '').includes(${JSON.stringify(model)})` : ''}),
    'the task shows the prompt the person wrote, not what Aegis added': Boolean(first && first.prompt === PROMPT),
    'the task is the bot\\'s, given by the automation': Boolean(task && task.botId === bot.id && task.givenBy === 'automation' && task.automationName === 'Codename check'),
    'it found the project by its name and changed a file there, with nobody to approve it': /HERON/.test(written) && asked.length === 0,
    'it replied as the bot': /heron/i.test(said) && /ada/i.test(said),
    'the run is recorded on the automation': after.lastRunStatus === 'completed' && after.lastRunSessionId === runId && after.runCount === 1 && after.failureCount === 0 && after.enabled === true,
    'the bot\\'s own conversation knows the automation it runs': /codename check/i.test(knows),
    'unmaking the bot removes the automation it ran': removed.ok === true && left.length === 0,
  };
  for (const [name, passed] of Object.entries(checks)) console.log('[bots] ' + (passed ? 'ok  ' : 'FAIL') + ' ' + name);
  const ok = Object.values(checks).every(Boolean) && errors.length === 0;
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
