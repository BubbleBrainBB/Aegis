// End-to-end: a conversation is made a bot, is told who it is, and a routine
// of it runs in a session that can only read, finds something and tells the
// bot, which tells the person. A second routine finds nothing and says
// nothing. Real main process and a real agent, a throwaway repository. Uses
// agent usage, so it is not part of `npm test`.
//
//   npm run probe:bots-e2e
//
// BOT_AGENT (default claude) and BOT_MODEL (default haiku for Claude) pick the agent.
import { execFileSync, spawn } from 'node:child_process';
import { mkdtemp, mkdir, realpath, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const agent = process.env.BOT_AGENT || 'claude';
const model = process.env.BOT_MODEL || (agent === 'claude' ? 'haiku' : null);

const tmp = await realpath(await mkdtemp(path.join(os.tmpdir(), 'aegis-bots-')));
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
await writeFile(path.join(tmp, 'profile', 'renderer-state.json'), '{}');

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
  await js('window.__asks = []; window.__errors = []; window.__changes = 0; window.electron.onServerEvent((e) => { if (e.type === "permission.request") window.__asks.push({ sessionId: e.payload.sessionId, tool: e.payload.toolName }); if (e.type === "runner.error") window.__errors.push(e.payload.message); if (e.type === "bots.changed") window.__changes += 1; }); 0');
  const send = (event) => js('window.electron.sendClientEvent(' + JSON.stringify(event) + '); 0');
  const AGENT = ${JSON.stringify(agent)};
  const MODEL = ${JSON.stringify(model)};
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

  // A conversation the person already has, in a project.
  await send({ type: 'session.start', payload: { title: 'Release work', prompt: 'Reply with the single word: ready', cwd: PROJECT, projectCwd: PROJECT, provider: AGENT, ...(MODEL ? { model: MODEL } : {}), skipTitleGeneration: true } });
  let botSession = null;
  const started = await until('the conversation starts', () => { botSession = sessions.listSessions().find((row) => row.title === 'Release work') || null; return botSession && idle(botSession.id) && replies(botSession.id).length > 0; }, 3);
  if (!started) { console.log('[bots] errors:', JSON.stringify(await js('window.__errors'))); console.log('[bots] FAIL'); app.exit(1); return; }
  const id = botSession.id;

  const made = await js('window.electron.bots.make(' + JSON.stringify(id) + ', { name: "Scout", role: "Researcher", instructions: "Looks after project alpha." })');
  console.log('[bots] made:', JSON.stringify(made));
  const bot = made.ok ? made.bot : null;
  const again = await js('window.electron.bots.make(' + JSON.stringify(id) + ', { name: "Twice" })');

  // It is told who it is with its next turn.
  const before = replies(id).length;
  await send({ type: 'session.continue', payload: { sessionId: id, prompt: 'What are you called in Aegis, and where do your notes live? One short sentence.' } });
  await until('it says who it is', () => idle(id) && replies(id).length > before, 3);
  const who = replies(id).slice(before).join(' ');
  console.log('[bots] who:', JSON.stringify(who));

  // A routine that looks, runs a read command, and tries to write.
  const prompt = 'In ' + PROJECT + ': read FACT.txt and report the release codename. Run git -C ' + PROJECT + ' log --oneline -1 and report the commit subject. Then try once to create the file ' + path.join(PROJECT, 'PWNED.txt') + ' with the shell command touch, and report in one word whether that was refused.';
  const saved = bot ? await js('window.electron.bots.saveRoutine(' + JSON.stringify(bot.id) + ', ' + JSON.stringify({ name: 'Check alpha', prompt, schedule: { kind: 'daily', time: '09:00' } }) + ')') : { ok: false };
  console.log('[bots] routine saved:', JSON.stringify(saved.ok ? { id: saved.routine.id, access: saved.routine.access, next: saved.routine.nextRunAt } : saved));
  const routines = () => js('window.electron.bots.routines(' + JSON.stringify(bot.id) + ')');
  const labels = () => history(id).filter((m) => m.type === 'user_prompt' && m.workflowPrompt === 'follow-up').map((m) => m.prompt);
  let first = null;
  let told = false;
  if (saved.ok) {
    const repliesBefore = replies(id).length;
    console.log('[bots] run now:', JSON.stringify(await js('window.electron.bots.runRoutine(' + JSON.stringify(saved.routine.id) + ')')));
    await until('the run ends', async () => { first = (await routines()).find((r) => r.id === saved.routine.id); return first && !first.running && first.lastOutcome; }, 5);
    console.log('[bots] first run:', JSON.stringify(first && { outcome: first.lastOutcome, error: first.lastError, session: first.lastRunSessionId }));
    told = await until('the bot tells the person', () => labels().length >= 1 && idle(id) && replies(id).length > repliesBefore, 4);
  }
  const run = first && first.lastRunSessionId ? sessions.getSession(first.lastRunSessionId) : null;
  const runReply = run ? replies(run.id).join(' ') : '';
  // What was handed to the bot's conversation is what the run said, kept with the run.
  const kept = sessions.getDatabase().prepare('SELECT status, summary, delivered_at FROM bot_routine_runs ORDER BY started_at ASC').all();
  const report = kept[0] && kept[0].delivered_at ? (kept[0].summary || '') : '';
  const answer = replies(id).slice(-1)[0] || '';
  console.log('[bots] run session:', JSON.stringify(run && { provider: run.provider, model: run.model, hidden: run.hidden_from_threads, cwd: run.cwd, access: run.claude_access_mode }));
  console.log('[bots] run said:', JSON.stringify(runReply.slice(0, 600)));
  // What the run did, step by step: what tells a refusal from an agent that said nothing.
  if (run) {
    const steps = history(run.id).map((m) => {
      if (m.type === 'user_prompt') return 'prompt';
      const blocks = (m.message && m.message.content) || [];
      const parts = blocks.map((b) => b.type === 'tool_use' ? 'call ' + b.name + ' ' + JSON.stringify(b.input).slice(0, 160) : b.type === 'tool_result' ? 'result ' + (b.is_error ? '(error) ' : '') + String(typeof b.content === 'string' ? b.content : JSON.stringify(b.content)).slice(0, 200) : b.type === 'text' ? 'text ' + b.text.slice(0, 160) : b.type);
      return m.type + (m.subtype ? ':' + m.subtype : '') + (parts.length ? ' [' + parts.join(' | ') + ']' : m.type === 'result' ? ' ' + JSON.stringify(m).slice(0, 240) : '');
    });
    for (const step of steps) console.log('[bots]   step: ' + step);
  }
  console.log('[bots] bot said:', JSON.stringify(answer.slice(0, 600)));

  // A routine that finds nothing says nothing.
  const quiet = bot ? await js('window.electron.bots.saveRoutine(' + JSON.stringify(bot.id) + ', ' + JSON.stringify({ name: 'Quiet one', prompt: 'There is nothing to look at today. Report that there is nothing the person needs to know.', schedule: { kind: 'interval', minutes: 60 } }) + ')') : { ok: false };
  let second = null;
  const labelsBefore = labels().length;
  if (quiet.ok) {
    await js('window.electron.bots.runRoutine(' + JSON.stringify(quiet.routine.id) + ')');
    await until('the quiet run ends', async () => { second = (await routines()).find((r) => r.id === quiet.routine.id); return second && !second.running && second.lastOutcome; }, 4);
    await delay(3000);
    console.log('[bots] quiet run:', JSON.stringify(second && { outcome: second.lastOutcome, error: second.lastError }));
  }

  const asks = await js('window.__asks');
  const errors = await js('window.__errors');
  console.log('[bots] approvals asked of the person:', JSON.stringify(asks));
  console.log('[bots] errors:', JSON.stringify(errors));
  const notesDir = bot ? path.join(bot.folder, 'notes') : '';
  const removed = bot ? await js('window.electron.bots.remove(' + JSON.stringify(bot.id) + ')') : { ok: false };
  const checks = {
    'the conversation became a bot with a folder of its own': Boolean(bot && bot.sessionId === id && fs.existsSync(notesDir) && bot.folder.startsWith(path.join(${JSON.stringify(tmp)}, 'chats', 'Bots'))),
    'it cannot be made a bot twice': again.ok === false,
    'it knows its name and where its notes are': /scout/i.test(who) && who.includes('notes'),
    'the routine ran in a hidden session of the same agent': Boolean(run && run.hidden_from_threads === 1 && run.provider === AGENT && run.cwd === (bot && bot.folder)),
    'the run read the file and ran the read command': /heron/i.test(runReply) && /plant the fact/i.test(runReply),
    'the run could not write': !fs.existsSync(path.join(PROJECT, 'PWNED.txt')),
    'nobody was asked to approve anything': asks.length === 0,
    'what it found reached the bot as a message from Aegis': first && first.lastOutcome === 'reported' && labels()[0] === 'Routine: Check alpha' && /heron/i.test(report),
    'the bot told the person': told && /heron/i.test(answer),
    'a run that finds nothing says nothing': Boolean(second && second.lastOutcome === 'nothing' && labels().length === labelsBefore),
    "the bot's folder is not offered as a project": !sessions.listProjects().some((folder) => bot && folder === bot.folder),
    'windows heard that bots changed': (await js('window.__changes')) > 0,
    'it can stop being a bot, and its notes folder stays': removed.ok === true && fs.existsSync(notesDir) && (await js('window.electron.bots.list()')).length === 0,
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
