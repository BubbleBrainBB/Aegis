// Assistant preview extraction + SQLite persistence & backfill end-to-end.
const assert = require('node:assert/strict');
const Module = require('node:module');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-assistant-preview-'));
const electron = {
  app: { getPath: () => tmp, isPackaged: false, getAppPath: () => path.resolve(__dirname, '../..') },
};
const originalLoad = Module._load;
Module._load = function (name, ...args) {
  return name === 'electron' ? electron : originalLoad.call(this, name, ...args);
};

const root = path.resolve(__dirname, '../../dist-electron');
const sessions = require(path.join(root, 'electron/libs/session-store.js'));
const {
  formatAssistantPreviewText,
  extractAssistantPreviewFromMessage,
  extractLatestAssistantPreview,
  MAX_ASSISTANT_PREVIEW_CHARS,
} = require(path.join(root, 'shared/assistant-preview.js'));

try {
  // --- Markdown stripping & truncation -------------------------------------
  assert.equal(formatAssistantPreviewText(''), null);
  assert.equal(formatAssistantPreviewText('   \n\t  '), null);
  assert.equal(
    formatAssistantPreviewText('## Summary\n\n- Fixed **auth** via `devin auth status` in [docs](https://example.com)\n> All tests pass.'),
    'Summary Fixed auth via devin auth status in docs All tests pass.'
  );
  const longInput = 'a'.repeat(MAX_ASSISTANT_PREVIEW_CHARS + 50);
  assert.equal(formatAssistantPreviewText(longInput).length, MAX_ASSISTANT_PREVIEW_CHARS);

  // --- Message filtering ---------------------------------------------------
  const subagentMsg = {
    type: 'assistant',
    uuid: 'sub-1',
    parentToolUseId: 'tool-1',
    message: { content: [{ type: 'text', text: 'Subagent reply should be ignored' }] },
  };
  assert.equal(extractAssistantPreviewFromMessage(subagentMsg), null);

  const toolOnlyMsg = {
    type: 'assistant',
    uuid: 'tool-only',
    message: { content: [{ type: 'thinking', thinking: 'hmm' }, { type: 'tool_use', id: 't1', name: 'Read', input: {} }] },
  };
  assert.equal(extractAssistantPreviewFromMessage(toolOnlyMsg), null);

  const textMsg = {
    type: 'assistant',
    uuid: 'a-1',
    message: { content: [{ type: 'text', text: '**PR #227** merged cleanly.' }] },
  };
  assert.equal(extractAssistantPreviewFromMessage(textMsg), 'PR #227 merged cleanly.');
  assert.equal(extractLatestAssistantPreview([textMsg, toolOnlyMsg, subagentMsg]), 'PR #227 merged cleanly.');

  // --- SQLite persistence on addMessage & replaceSessionHistory ------------
  sessions.initialize();
  const s = sessions.createSession({ title: 'Preview task', cwd: tmp, provider: 'codex' });
  assert.equal(sessions.getSession(s.id).last_assistant_preview ?? null, null);

  sessions.addMessage(s.id, textMsg);
  assert.equal(sessions.getSession(s.id).last_assistant_preview, 'PR #227 merged cleanly.');

  // Tool-only and subagent messages do not erase the stored preview.
  sessions.addMessage(s.id, toolOnlyMsg);
  sessions.addMessage(s.id, subagentMsg);
  assert.equal(sessions.getSession(s.id).last_assistant_preview, 'PR #227 merged cleanly.');

  // A newer top-level assistant text replaces it.
  const newerMsg = {
    type: 'assistant',
    uuid: 'a-2',
    message: { content: [{ type: 'text', text: 'Verified `npm run typecheck` passes.' }] },
  };
  sessions.addMessage(s.id, newerMsg);
  assert.equal(sessions.getSession(s.id).last_assistant_preview, 'Verified npm run typecheck passes.');

  // Rewriting history (e.g. rewind) recomputes last_assistant_preview.
  sessions.replaceSessionHistory(s.id, [textMsg]);
  assert.equal(sessions.getSession(s.id).last_assistant_preview, 'PR #227 merged cleanly.');

  // Forking copies the preview via replaceSessionHistory.
  const fork = sessions.createSession({ title: 'Forked task', cwd: tmp, provider: 'codex' });
  sessions.copySessionHistory(s.id, fork.id);
  assert.equal(sessions.getSession(fork.id).last_assistant_preview, 'PR #227 merged cleanly.');

  console.log('assistant-preview tests passed');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
