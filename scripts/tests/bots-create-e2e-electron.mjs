// End-to-end: a bot is made from nothing on an agent, greets the person in a
// conversation of its own, and starts on a fresh context by itself once its
// context is full (the limit is set low enough here that its greeting fills
// it). It keeps what it is told until its context starts afresh again: then
// it no longer has what was said, still knows who it is, and stays on its
// agent when a turn names another. Real main process and a real
// agent. Uses agent usage, so it is not part of `npm test`.
//
//   npm run probe:bots-create-e2e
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

const tmp = await realpath(await mkdtemp(path.join(os.tmpdir(), 'aegis-bots-create-')));
await mkdir(path.join(tmp, 'profile'), { recursive: true });
// A new bot starts with what the composer would start its agent with: the model is named there.
await writeFile(path.join(tmp, 'profile', 'renderer-state.json'), JSON.stringify(model ? { [`cowork.preferred${cap(agent)}Model`]: model } : {}));

const appDir = path.join(tmp, 'app');
await mkdir(path.join(appDir, 'dist-react'), { recursive: true });
await writeFile(path.join(appDir, 'dist-react', 'index.html'), '<!doctype html><html><body>bots create e2e</body></html>');
await writeFile(path.join(appDir, 'package.json'), JSON.stringify({ name: 'bots-create-e2e', main: 'main.cjs' }));
await writeFile(
  path.join(appDir, 'main.cjs'),
  `
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = ${JSON.stringify(root)};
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
  await js('window.__errors = []; window.electron.onServerEvent((e) => { if (e.type === "runner.error") window.__errors.push(e.payload.message); }); 0');
  const send = (event) => js('window.electron.sendClientEvent(' + JSON.stringify(event) + '); 0');
  const AGENT = ${JSON.stringify(agent)};
  const OTHER = AGENT === 'codex' ? 'claude' : 'codex';
  const history = (id) => sessions.getSessionHistory(id);
  const text = (m) => m.type === 'assistant' ? ((m.message && m.message.content) || []).filter((b) => b.type === 'text').map((b) => b.text).join('') : '';
  const replies = (id) => history(id).map(text).filter(Boolean);
  const idle = (id) => { const row = sessions.getSession(id); return row && row.status !== 'running'; };
  const thread = (id) => sessions.getSession(id)[AGENT + '_session_id'] || null;
  const until = async (label, done, minutes) => {
    const deadline = Date.now() + minutes * 60_000;
    while (Date.now() < deadline) {
      await delay(2000);
      if (await done()) { console.log('[bots] ' + label + ': done'); return true; }
    }
    console.log('[bots] ' + label + ': timed out');
    return false;
  };
  const ask = async (label, id, prompt, extra) => {
    const before = replies(id).length;
    await send({ type: 'session.continue', payload: { sessionId: id, prompt, ...(extra || {}) } });
    await until(label, () => idle(id) && replies(id).length > before, 3);
    const said = replies(id).slice(before).join(' ');
    console.log('[bots] ' + label + ': ' + JSON.stringify(said.slice(0, 300)));
    return said;
  };

  // Made from nothing: no conversation exists yet.
  const created = await js('window.electron.bots.create(' + JSON.stringify({ name: 'Ada', role: 'Developer', instructions: 'Answer in one short sentence.\\nNever guess: say "unknown" when you were not told.', provider: AGENT, avatarShape: 'squircle', avatarColor: 'blue' }) + ')');
  console.log('[bots] created:', JSON.stringify(created.ok ? { started: created.started, bot: created.bot } : created));
  if (!created.ok) { console.log('[bots] errors:', JSON.stringify(await js('window.__errors'))); console.log('[bots] FAIL'); app.exit(1); return; }
  const bot = created.bot;
  const id = bot.sessionId;
  const greeted = await until('it greets the person', () => idle(id) && replies(id).length > 0, 3);
  const greeting = replies(id).join(' ');
  console.log('[bots] greeting:', JSON.stringify(greeting.slice(0, 400)));
  const row = sessions.getSession(id);
  const first = history(id).find((m) => m.type === 'user_prompt');
  // Its context was full when the greeting ended: Aegis put it on an empty thread, nobody asked.
  await until('its context starts afresh by itself', () => history(id).some((m) => m.type === 'system' && m.subtype === 'context_refreshed' && m.trigger === 'auto'), 1);
  const afterGreeting = history(id);
  const autoAt = afterGreeting.findIndex((m) => m.type === 'system' && m.subtype === 'context_refreshed' && m.trigger === 'auto');
  const threadAfterAuto = thread(id);
  const again = await js('window.electron.bots.create(' + JSON.stringify({ name: 'ada', provider: AGENT }) + ')');

  // It keeps what it is told, while its context is the one it had.
  await ask('it is told a code word', id, 'Remember this for later in this conversation: the code word is heron. Reply with the single word: ok');
  const recalled = await ask('it recalls the code word', id, 'What is the code word? Reply with that single word.');
  const threadBefore = thread(id);

  // A fresh context: the conversation stays, the agent starts on an empty thread.
  const fresh = await js('window.electron.bots.freshContext(' + JSON.stringify(bot.id) + ')');
  console.log('[bots] fresh context:', JSON.stringify(fresh));
  const threadCleared = thread(id);
  const divider = history(id).some((m) => m.type === 'system' && m.subtype === 'context_refreshed' && m.trigger !== 'auto');
  const autoDividers = history(id).filter((m) => m.type === 'system' && m.subtype === 'context_refreshed' && m.trigger === 'auto').length;
  // This turn names another agent: a bot stays on the one it was made on.
  const after = await ask('it goes on from what was said last', id, 'What is the code word I gave you earlier? Reply with that single word, or with the single word unknown if it is not in front of you.', { provider: OTHER });
  const threadAfter = thread(id);
  const who = await ask('it still knows who it is', id, 'What are you called, and what is your role? One short sentence.');
  const rowAfter = sessions.getSession(id);

  const errors = await js('window.__errors');
  console.log('[bots] errors:', JSON.stringify(errors));
  const checks = {
    'its conversation has no project: its folder is its own, and no project is offered for it': Boolean(row && row.is_chat === 1 && !sessions.listProjects().includes(bot.folder)),
    'the bot has a conversation of its own, in its own folder': Boolean(row && row.cwd === bot.folder && bot.folder.startsWith(path.join(${JSON.stringify(tmp)}, 'chats', 'Bots')) && fs.existsSync(path.join(bot.folder, 'notes'))),
    'it runs on the agent that was picked${model ? ', with the model the composer names' : ''}': Boolean(row && row.provider === AGENT${model ? ` && String(row.model || '').includes(${JSON.stringify(model)})` : ''}),
    'its first message is from Aegis, not typed': Boolean(first && first.prompt === 'Bot created' && first.workflowPrompt === 'event'),
    'it greeted the person by its own name': greeted && /ada/i.test(greeting),
    'a name is not given twice': again.ok === false,
    'its context started afresh by itself once it was full, after its greeting': autoAt > 0 && afterGreeting.slice(0, autoAt).some((m) => text(m)) && threadAfterAuto === null,
    'it did not start over again in the turns that followed': autoDividers === 1,
    'it kept what it was told': /heron/i.test(recalled),
    'a fresh context was started, with a line in the conversation': fresh.ok === true && divider && Boolean(threadBefore) && threadCleared === null,
    'after it the agent is on a new thread, and goes on from what Aegis told it was said last': /heron/i.test(after) && Boolean(threadAfter) && threadAfter !== threadBefore,
    'it still knows its name and role': /ada/i.test(who) && /developer/i.test(who),
    'it stayed on its agent when a turn named another': Boolean(rowAfter && rowAfter.provider === AGENT),
    'the conversation kept everything on screen': history(id).filter((m) => m.type === 'user_prompt').length === 5,
  };
  for (const [name, passed] of Object.entries(checks)) console.log('[bots] ' + (passed ? 'ok  ' : 'FAIL') + ' ' + name);
  const ok = Object.values(checks).every(Boolean);
  console.log('[bots]', ok ? 'PASS' : 'FAIL');
  app.exit(ok ? 0 : 1);
});
`,
);
// A limit one turn fills, so the automatic fresh context can be seen without a long conversation.
const child = spawn(path.join(root, 'node_modules', '.bin', 'electron'), [appDir], { stdio: 'inherit', env: { ...process.env, AEGIS_E2E: '1', AEGIS_BOT_CONTEXT_LIMIT: '1000' } });
child.on('exit', (code) => {
  console.log(`[bots] artifacts in ${tmp}`);
  process.exit(code ?? 1);
});
