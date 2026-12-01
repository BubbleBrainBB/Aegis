import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

// The permission card every agent shares, driven with real key presses
// (CDP). Number keys and arrows only select, and focus follows the selection
// on the rows; a focused button keeps its own Enter (Tab to Stop turn, No or
// Show all and Enter does that, never the selected Yes); keys and clicks in
// the card's first moments are ignored; Esc declines from anywhere, the note
// field included. An ACP agent's options keep one order, a flagged request
// opens on a neutral Decline, and a command clamps to exactly six lines,
// measured again when the pane narrows.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const qaRoot = path.join(root, '.aegis-design-qa');
await mkdir(qaRoot, { recursive: true });
const tmp = await mkdtemp(path.join(qaRoot, 'permission-card-'));
const harness = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { PermissionCard } from '/src/ui/components/PermissionCard';
import { toPermissionCard } from '/src/ui/utils/permission-card';
import { permissionAgentName } from '/src/ui/utils/permission-agent';
import '/src/ui/index.css';
const longCommand = Array.from({ length: 14 }, (_, i) => 'echo line ' + (i + 1)).join('\\n');
const requests = {
  claude: { toolName: 'Bash', agent: 'Claude', input: {
    kind: 'codex-approval', approvalKind: 'command', method: 'claude.canUseTool', question: 'q', title: 't', toolName: 'Bash',
    command: 'npm install -D vitest @vitest/ui jsdom && npx vitest run src/ui --reporter=dot', cwd: '/Users/dev/coworker',
    permissionSummary: ['Install vitest and run the UI tests'], canAllowForSession: true,
    rememberScope: 'Only this exact command, in this task', acceptsDeclineMessage: true } },
  flagged: { toolName: 'Bash', agent: 'Claude', input: {
    kind: 'codex-approval', approvalKind: 'command', method: 'claude.canUseTool', question: 'q', title: 't', toolName: 'Bash',
    command: 'git clean -fdx', canAllowForSession: false, defaultToNo: true, acceptsDeclineMessage: true } },
  acp: { toolName: 'run_command', agent: 'Antigravity', input: {
    kind: 'acp-permission', provider: 'antigravity', question: 'npm run build', title: 'Run command', toolName: 'run_command',
    options: [
      { optionId: 'allow_always', name: 'Always allow', kind: 'allow_always' },
      { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
      { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
    ], toolCall: { rawInput: { command: 'npm run build' } } } },
  trust: { toolName: 'ProjectTrust', agent: 'Bubble', input: {
    kind: 'acp-permission', provider: 'bubble', toolName: 'ProjectTrust', title: 'Trust Bubble project configuration',
    question: 'Trust the configuration in /p?\\nBash(npm test)\\nMCP server: docs', options: [
      { optionId: 'approve', name: 'Trust configuration', kind: 'allow_once' },
      { optionId: 'reject', name: 'Keep disabled', kind: 'reject_once' },
    ] } },
  long: { toolName: 'Bash', agent: 'Codex', input: {
    kind: 'codex-approval', approvalKind: 'command', method: 'item/commandExecution/requestApproval', question: 'q', title: 't',
    toolName: 'Bash', command: longCommand, canAllowForSession: false } },
  files: { toolName: 'fileChange', agent: 'Codex', input: {
    kind: 'codex-approval', approvalKind: 'file-change', method: 'item/fileChange/requestApproval', question: 'q', title: 't',
    toolName: 'fileChange', files: Array.from({ length: 30 }, (_, i) => '/repo/src/file-' + i + '.ts'), canAllowForSession: true } },
  six: { toolName: 'Bash', agent: 'Codex', input: {
    kind: 'codex-approval', approvalKind: 'command', method: 'item/commandExecution/requestApproval', question: 'q', title: 't',
    toolName: 'Bash', command: Array.from({ length: 6 }, (_, i) => 'echo ' + (i + 1)).join('\\n'), canAllowForSession: false } },
  wrapping: { toolName: 'Bash', agent: 'Codex', input: {
    kind: 'codex-approval', approvalKind: 'command', method: 'item/commandExecution/requestApproval', question: 'q', title: 't',
    toolName: 'Bash', command: Array.from({ length: 5 }, (_, i) => 'echo ' + String(i).repeat(60)).join('\\n'), canAllowForSession: false } },
};
const reactRoot = createRoot(document.getElementById('root'));
window.qa = {
  submitted: [], stops: 0,
  mount(name, pendingCount = 1) {
    const r = requests[name];
    const model = toPermissionCard({ sessionId: 's', toolUseId: name, toolName: r.toolName, input: r.input }, r.agent);
    window.qa.submitted = [];
    window.qa.stops = 0;
    reactRoot.render(<PermissionCard key={name + Math.random()} model={model} pendingCount={pendingCount}
      onSubmit={(result) => window.qa.submitted.push(result)} onStop={() => { window.qa.stops += 1; }} />);
  },
};
window.qa.agentName = permissionAgentName;
window.qa.ready = true;
`;
const main = String.raw`
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');
app.setPath('userData', path.join(__dirname, 'profile'));
const delay = ms => new Promise(r => setTimeout(r, ms));
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 760, height: 900, show: false, webPreferences: { backgroundThrottling: false } });
  const errors = [];
  win.webContents.on('console-message', event => { if (event.level === 'error') errors.push(event.message); });
  const js = code => win.webContents.executeJavaScript(code, true);
  try {
    await win.loadURL(process.env.QA_URL);
    for (let i = 0; i < 100 && !(await js('!!window.qa?.ready')); i++) await delay(100);
    // Real key presses: Tab moves focus and Enter activates a focused button.
    const cdp = win.webContents.debugger;
    cdp.attach('1.3');
    const KEYS = { Tab: 9, Enter: 13, Escape: 27, ArrowDown: 40, ArrowUp: 38, '1': 49, '2': 50, '3': 51 };
    const press = async (key) => {
      const base = { key, code: /^\d$/.test(key) ? 'Digit' + key : key, windowsVirtualKeyCode: KEYS[key], nativeVirtualKeyCode: KEYS[key] };
      const text = key === 'Enter' ? '\r' : /^\d$/.test(key) ? key : undefined;
      await cdp.sendCommand('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...base, ...(text ? { text, unmodifiedText: text } : {}) });
      await cdp.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
      await delay(70);
    };
    const type = async (text) => { await cdp.sendCommand('Input.insertText', { text }); await delay(60); };
    const mount = async (name, count) => { await js('window.qa.mount(' + JSON.stringify(name) + ', ' + (count || 1) + ')'); await delay(120); };
    const settle = () => delay(450); // past the card's input guard
    const card = 'document.querySelector("[data-permission-card]")';
    const text = () => js(card + '.innerText');
    const checked = async () => js('[...document.querySelectorAll("[data-permission-choice]")].map((el) => el.getAttribute("aria-checked"))');
    const focused = () => js('(() => { const el = document.activeElement; if (!el) return null; if (el.hasAttribute("data-permission-choice")) return "row" + el.getAttribute("data-permission-choice"); if (el.hasAttribute("data-permission-stop")) return "stop"; if (el.hasAttribute("data-permission-primary")) return "primary"; if (el.hasAttribute("data-permission-note")) return "note"; if (el.hasAttribute("data-permission-card")) return "card"; return el.textContent.trim(); })()');
    const primary = () => js('document.querySelector("[data-permission-primary]").textContent.replace("↵", "").trim()');
    const submitted = () => js('window.qa.submitted');

    // ── Claude: header, reason, the exact command and folder ──
    await mount('claude', 3);
    const body = await text();
    assert.match(body, /Claude wants to run a command/);
    assert.match(body, /Install vitest and run the UI tests/);
    assert.equal(await js('document.querySelector("[data-permission-command]").textContent'), '$ npm install -D vitest @vitest/ui jsdom && npx vitest run src/ui --reporter=dot', 'the whole command is shown');
    assert.equal(await js('document.querySelector("[data-permission-cwd]").textContent'), '/Users/dev/coworker', 'the folder exactly as sent');
    assert.match(body, /1\/3/, 'queued requests show as 1/N');
    assert.equal(await focused(), 'card', 'the card takes focus');

    // The first moments: keys and clicks meant for the composer do nothing.
    await press('2');
    await press('Enter');
    await js('document.querySelector("[data-permission-primary]").click()');
    await js("document.querySelector('[data-permission-choice=\"0\"]').click()");
    assert.deepEqual(await checked(), ['true', 'false', 'false'], 'a key in the first moments selects nothing');
    assert.deepEqual(await submitted(), [], 'nothing runs in the first moments');

    // Number keys and arrows select; nothing runs until Enter.
    await settle();
    await press('2');
    assert.deepEqual(await checked(), ['false', 'true', 'false'], 'a number key selects');
    assert.equal(await primary(), 'Always allow', 'the primary button follows the selection');
    assert.deepEqual(await submitted(), [], 'selecting runs nothing');
    await press('ArrowUp');
    assert.equal(await primary(), 'Run');

    // Tab onto the rows: focus and selection move together.
    await press('Tab');
    assert.equal(await focused(), 'row0');
    await press('ArrowDown');
    assert.equal(await focused(), 'row1', 'an arrow moves focus with the selection');
    assert.deepEqual(await checked(), ['false', 'true', 'false']);
    await press('Tab');
    assert.equal(await focused(), 'row2');
    assert.deepEqual(await checked(), ['false', 'false', 'true'], 'tabbing onto a row selects it');

    // Tab to Stop turn while a row is selected: Enter stops, it runs no row.
    await press('Tab');
    assert.equal(await focused(), 'stop');
    await press('Enter');
    assert.deepEqual(await submitted(), [{ behavior: 'deny', message: 'The user stopped this turn.' }], 'Enter on Stop turn stops');
    assert.equal(await js('window.qa.stops'), 1);

    // The note row: Enter opens its field, the text goes back with Enter …
    await mount('claude');
    await settle();
    await press('3');
    assert.equal(await focused(), 'note', 'the note row opens its field');
    await type('Use pnpm add -D instead');
    assert.equal(await primary(), 'Decline');
    await press('Enter');
    assert.deepEqual(await submitted(), [{ behavior: 'deny', message: 'Use pnpm add -D instead' }]);
    // … and with Esc too: Esc declines from the note field.
    await mount('claude');
    await settle();
    await press('3');
    await type('Not now');
    await press('Escape');
    assert.deepEqual(await submitted(), [{ behavior: 'deny', message: 'Not now' }], 'Esc in the note field declines with the note');

    // Esc declines; one click on a Yes row runs it.
    await mount('claude');
    await settle();
    await press('Escape');
    assert.equal((await submitted())[0].behavior, 'deny');
    await mount('claude');
    await settle();
    await js("document.querySelector('[data-permission-choice=\"0\"]').click()");
    await delay(60);
    assert.deepEqual(await submitted(), [{ behavior: 'allow', scope: 'once' }]);

    // ── Flagged: opens on No with a neutral Decline, no "don't ask again" ──
    await mount('flagged');
    assert.deepEqual(await checked(), ['false', 'true']);
    assert.equal(await primary(), 'Decline');
    assert.match(await js('document.querySelector("[data-permission-primary]").getAttribute("style")'), /var\(--text-primary\)/, 'neutral, not the accent');
    assert.match(await text(), /Claude flagged this request/);
    await settle();
    await press('Enter');
    assert.equal((await submitted())[0].behavior, 'deny', 'Enter on a flagged request declines');

    // ── ACP: fixed order; Tab to No while Yes is selected and Enter declines ──
    await mount('acp');
    const rows = await js('[...document.querySelectorAll("[data-permission-choice]")].map((el) => el.innerText.replace(/^\\d\\s*/, "").split("\\n")[0].trim())');
    assert.deepEqual(rows, ['Yes, run it', "Yes, and don't ask again", 'No']);
    assert.match(await text(), /Antigravity wants to run a command/);
    await settle();
    await press('Tab');
    await press('Tab');
    await press('Tab');
    assert.equal(await focused(), 'row2');
    await press('Enter');
    assert.deepEqual(await submitted(), [{ behavior: 'deny', message: 'User declined tool execution.', updatedInput: { optionId: 'deny' } }], 'Enter runs the focused No');
    await mount('acp');
    await settle();
    await press('Enter');
    assert.deepEqual(await submitted(), [{ behavior: 'allow', scope: 'once', updatedInput: { optionId: 'allow' } }]);

    // ── Bubble project trust: the configuration is shown in full ──
    await mount('trust');
    const trust = await js('document.querySelector("[data-bubble-project-trust]")?.innerText || ""');
    assert.ok(trust.includes('Bash(npm test)') && trust.includes('MCP server: docs'), 'trust details: ' + trust);
    assert.match(await text(), /Yes, trust it/);

    // ── Commands clamp to exactly six lines ──
    await mount('six');
    assert.doesNotMatch(await text(), /Show all/, 'six lines fit without Show all');
    const lineHeight = await js('parseFloat(getComputedStyle(document.querySelector("[data-permission-command]")).lineHeight)');
    await mount('long');
    assert.match(await text(), /Show all 14 lines/);
    const clamped = await js('document.querySelector("[data-permission-command]").clientHeight');
    assert.ok(Math.abs(clamped - (6 * lineHeight + 16)) <= 1, 'clamped to six lines plus padding, got ' + clamped);
    // Tab to Show all and Enter expands it; nothing is submitted.
    await settle();
    await press('Tab');
    assert.match(await focused(), /^Show all/);
    await press('Enter');
    assert.ok(await js('document.querySelector("[data-permission-command]").clientHeight') > clamped, 'Show all expands');
    assert.deepEqual(await submitted(), [], 'Enter on Show all runs nothing');

    // A narrower pane wraps a five-line command past six: Show all appears.
    await mount('wrapping');
    assert.doesNotMatch(await text(), /Show all/, 'five short-enough lines fit');
    await js('document.getElementById("root").style.width = "380px"');
    await delay(200);
    assert.match(await text(), /Show all/, 'measured again after the width changed');
    await js('document.getElementById("root").style.width = ""');

    // ── Review round 2: focus ──
    // A card in one pane never takes focus from another pane's composer.
    await js('document.getElementById("other").focus()');
    await mount('claude');
    assert.equal(await js('document.activeElement.id'), 'other', 'focus stays in the other pane');
    await settle();
    await press('Enter');
    assert.deepEqual(await submitted(), [], 'Enter in another pane approves nothing');
    await js('document.activeElement.blur()');
    await mount('claude');
    assert.equal(await focused(), 'card', 'with nothing else focused (its composer just went), the card takes focus');

    // Enter while reading a scrolled subject runs nothing.
    await mount('files');
    await settle();
    await press('Tab');
    const onSubject = await js('document.activeElement?.getAttribute("data-permission-subject")');
    assert.equal(onSubject, 'code', 'an overflowing subject is keyboard-focusable (Chromium)');
    await press('Enter');
    assert.deepEqual(await submitted(), [], 'Enter on the focused subject runs nothing');

    // A real mouse press in the first moments moves neither focus nor the selection.
    await mount('flagged');
    const rect = await js('(() => { const r = document.querySelectorAll("[data-permission-choice]")[0].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()');
    for (const type of ['mousePressed', 'mouseReleased']) {
      await cdp.sendCommand('Input.dispatchMouseEvent', { type, x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    }
    await delay(60);
    assert.deepEqual(await checked(), ['false', 'true'], 'the flagged card still rests on No');
    await settle();
    await press('Enter');
    assert.equal((await submitted())[0]?.behavior, 'deny', 'Enter after an early press still declines');

    // ── Review round 3 ──
    // A press that starts in the first moments and ends after them is still ignored.
    await mount('flagged');
    const early = await js('(() => { const r = document.querySelectorAll("[data-permission-choice]")[0].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()');
    await cdp.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', x: early.x, y: early.y, button: 'left', clickCount: 1 });
    await settle();
    await cdp.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', x: early.x, y: early.y, button: 'left', clickCount: 1 });
    await delay(60);
    assert.deepEqual(await submitted(), [], 'a press begun in the first moments does not click when released later');
    await press('Enter');
    assert.equal((await submitted())[0]?.behavior, 'deny', 'the flagged card still declines on Enter');
    // A later, ordinary click still works.
    await mount('claude');
    await settle();
    for (const type of ['mousePressed', 'mouseReleased']) {
      const r = await js('(() => { const r = document.querySelectorAll("[data-permission-choice]")[0].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()');
      await cdp.sendCommand('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 });
    }
    await delay(60);
    assert.deepEqual(await submitted(), [{ behavior: 'allow', scope: 'once' }], 'a real click after the guard runs its row');

    // Keep Enter down as the next queued request replaces the first.
    await mount('claude', 2);
    await settle();
    const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
    const enterDown = { type: 'keyDown', ...enter, text: '\r' };
    await cdp.sendCommand('Input.dispatchKeyEvent', enterDown);
    assert.deepEqual(await submitted(), [{ behavior: 'allow', scope: 'once' }]);

    await mount('acp');
    await settle();
    assert.equal(await focused(), 'card');
    await cdp.sendCommand('Input.dispatchKeyEvent', { ...enterDown, autoRepeat: true });
    assert.deepEqual(await submitted(), [], 'holding Enter cannot approve the next request');
    await js('document.querySelector("[data-permission-primary]").focus()');
    await cdp.sendCommand('Input.dispatchKeyEvent', { ...enterDown, autoRepeat: true });
    await cdp.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', ...enter });
    assert.deepEqual(await submitted(), [], 'holding Enter cannot activate the focused approval button');
    await press('Enter');
    assert.deepEqual(await submitted(), [{ behavior: 'allow', scope: 'once', updatedInput: { optionId: 'allow' } }],
      'a fresh Enter approves the second request once');

    // A delegated agent's request names that agent, not the parent session's.
    assert.equal(await js('window.qa.agentName({ provider: "bubble" }, "claude")'), 'Bubble');
    assert.equal(await js('window.qa.agentName({}, "claude")'), 'Claude Code');
    assert.equal(await js('window.qa.agentName({}, undefined)'), 'The agent');

    assert.deepEqual(errors, []);
    console.log('Permission card: real keys, focus follows selection, focused buttons keep Enter, input guard, note + Esc, Stop turn, flagged, ACP order, trust, six-line clamp and resize');
    app.exit(0);
  } catch (e) {
    console.error(e);
    console.error(await js('document.body.innerText').catch(() => ''));
    app.exit(1);
  }
});
`;
let server;
try {
  await writeFile(path.join(tmp, 'index.html'), '<!doctype html><html><body style="margin:0;padding:24px"><textarea id="other" aria-label="Other pane composer"></textarea><div id="root"></div><script type="module" src="./harness.tsx"></script></body></html>');
  await writeFile(path.join(tmp, 'harness.tsx'), harness);
  await writeFile(path.join(tmp, 'main.cjs'), main);
  server = await createServer({ root, configFile: path.join(root, 'vite.config.ts'), server: { host: '127.0.0.1', port: 0, strictPort: false } });
  await server.listen();
  const url = new URL(path.relative(root, tmp) + '/index.html', server.resolvedUrls.local[0]).href;
  await new Promise((resolve, reject) => {
    const env = { ...process.env, QA_URL: url };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(path.join(root, 'node_modules/.bin/electron'), [path.join(tmp, 'main.cjs')], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; let err = '';
    child.stdout.on('data', c => { out += c; process.stdout.write(c); });
    child.stderr.on('data', c => { err += c; process.stderr.write(c); });
    const timeout = setTimeout(() => { child.kill(); reject(new Error('Timed out\n' + out + '\n' + err)); }, 120000);
    child.on('error', reject);
    child.on('exit', code => { clearTimeout(timeout); if (code === 0) resolve(); else reject(new Error(out + '\n' + err)); });
  });
  console.log('permission card Electron regression passed');
} finally {
  await server?.close();
  await rm(tmp, { recursive: true, force: true });
}
