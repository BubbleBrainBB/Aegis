// No Electron or model. A real manager/adapter, transcript store and question
// handler, with the app-server wire and normal continuation captured.
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const Module = require('node:module');
const fs = require('node:fs');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'aegis-card-'));

// Exercise the actual SQLite schema, including closing and reopening it,
// without loading the Electron ABI build of better-sqlite3.
class DB extends DatabaseSync {
  pragma(sql) { return this.exec('PRAGMA ' + sql); }
  transaction(fn) {
    return (...args) => {
      this.exec('SAVEPOINT test');
      try { return fn(...args); }
      catch (error) { this.exec('ROLLBACK TO test'); throw error; }
      finally { this.exec('RELEASE test'); }
    };
  }
}
const load = Module._load;
Module._load = function(name, ...rest) {
  if (name === 'better-sqlite3') return DB;
  if (name === 'electron') return { app: { getPath: () => root, isPackaged: true } };
  return load.call(this, name, ...rest);
};
const sessions = require('../../dist-electron/electron/libs/session-store');
const { CodexAppServerManager } = require('../../dist-electron/electron/libs/provider/codex-app-server-manager');
const { CodexAdapter } = require('../../dist-electron/electron/libs/provider/codex-adapter');
const { getProviderService } = require('../../dist-electron/electron/libs/provider/service');
const { replyToCodexQuestion } = require('../../dist-electron/electron/ipc/codex-question');
const { pendingCodexQuestions, decisionInput } = require('../../dist-electron/shared/codex-async-questions');
Module._load = load;

async function test() {
  sessions.initialize();
  const { id } = sessions.createSession({ title: 'Question', provider: 'codex', cwd: root });
  const threadId = 'native';
  sessions.updateCodexSessionId(id, threadId);
  const manager = new CodexAppServerManager('/nonexistent-codex');
  manager.initialized = true;
  manager.generation = 1;
  manager.child = { stdin: { writable: true } };
  manager.sessions.set(id, { threadId: id, providerThreadId: threadId, generation: 1, cwd: root, status: 'ready' });
  const adapter = new CodexAdapter('/nonexistent-codex', { managerFactory: () => manager });
  adapter.runtimeManagers.set(id, manager);
  adapter.setupEventForwarding(manager, id);
  adapter.sessions.set(id, { threadId: id, providerThreadId: threadId, generation: 1 });
  getProviderService().registerAdapter(adapter);
  const wire = [], permissions = [], ui = [], starts = [];
  const feed = data => manager.handleStdoutLine(JSON.stringify({ jsonrpc: '2.0', ...data }));
  let respond = () => ({ result: {} });
  manager.writeMessage = msg => {
    wire.push(msg);
    if (msg.method) {
      const reply = respond(msg);
      if (reply) setImmediate(() => feed({ id: msg.id, ...reply }));
    }
  };
  const turn = (turnId, status) => {
    feed({ method: status === 'inProgress' ? 'turn/started' : 'turn/completed',
      params: { threadId, turn: { id: turnId, status } } });
    sessions.updateSessionStatus(id, status === 'inProgress' ? 'running' : 'completed');
  };
  const emit = (item, turnId = 'first') => {
    for (const method of ['item/started', 'item/completed']) feed({ method, params: { threadId, turnId, item } });
  };
  adapter.events.on('event', e => {
    if (e.type === 'permission_request') permissions.push(e);
    if (e.message?.type === 'assistant' && !e.message.streaming) sessions.addMessage(id, e.message);
  });
  const host = {
    blocked: () => false,
    start: async (sessionId, prompt, q) => {
      starts.push(prompt);
      await adapter.sendTurn({ threadId: sessionId, prompt, codexQuestionThreadId: q.threadId });
      return true;
    },
    emit: event => ui.push(event),
  };
  const pending = () => pendingCodexQuestions(sessions.getSessionHistory(id), id);
  const reply = (messageId, answers = ['A, B', '自由输入']) =>
    replyToCodexQuestion({ sessionId: id, messageId, answers }, host);
  const ask = { type: 'agentMessage', phase: 'final_answer', id: 'a', text: 'Choice?\n- A, B\n- C\n\nWhy?',
    delivery: 'async', questions: [{ title: 'Choice?', options: ['A, B', 'C'] }, { title: 'Why?', options: null }] };
  turn('first', 'inProgress');
  emit({ type: 'agentMessage', id: 'plain', phase: 'final_answer', text: 'Question?' });
  emit({ ...ask, id: 'notice', questions: null });
  emit({ ...ask, id: 'malformed', questions: [{ title: ' ' }] });
  emit({ ...ask, id: 'no-delivery', delivery: null });
  assert.equal(pending().length, 0);
  assert(manager.hasActiveTurn(id));
  const notice = sessions.pendingCodexAttention().get(id);
  assert.equal(notice.length, 1);
  assert.equal(notice[0].question.itemId, 'notice');
  assert.equal(notice[0].question.delivery, 'async');
  await reply(notice[0].uuid, null);
  assert.equal(sessions.getStoredMessage(id, notice[0].uuid).codexQuestion.resolution, 'read');
  assert.equal(sessions.pendingCodexAttention().size, 0);
  emit(ask);
  emit(ask); // duplicate notifications must not create a second card
  emit({ ...ask, id: 'b' });
  sessions.close();
  // Simulate an upgrade from a build that saved Question Cards without
  // indexing them. The dismissed notice above must not become unread.
  const legacy = new DB(path.join(root, 'sessions.db'));
  legacy.exec("DROP TABLE codex_attention; DELETE FROM stored_row_passes WHERE name = 'codex-attention'");
  legacy.close();
  sessions.initialize();
  const [a, b] = pending();
  assert.deepEqual(sessions.pendingCodexAttention().get(id).map(item => item.uuid), [a.uuid, b.uuid]);
  sessions.updateCodexSessionId(id, 'replacement');
  assert.equal(sessions.pendingCodexAttention().size, 0, 'never show another native thread’s requests');
  await assert.rejects(reply(a.uuid), /conversation has changed/);
  assert.equal(wire.length, 0);
  sessions.updateCodexSessionId(id, threadId);
  console.log('PASS: migration restores only outstanding items for the owning thread');
  assert.equal(pendingCodexQuestions(sessions.getRenderableMessagesPageFast(id, 100).messages, id).length, 2);
  assert.equal(pending().length, 2);
  assert.deepEqual(a.question, { sessionId: id, threadId, turnId: 'first', itemId: 'a', delivery: 'async', questions: ask.questions });
  assert.deepEqual(decisionInput(a.question).questions[1].options, []);
  const { useAppStore } = require('../../src/ui/store/useAppStore.ts');
  useAppStore.setState({ sessions: { [id]: { id, provider: 'codex', status: 'running', messages: [], streaming: {} } } });
  useAppStore.getState().handleServerEvent({ type: 'session.history',
    payload: { sessionId: id, status: 'running', messages: sessions.getRenderableMessagesPageFast(id, 100).messages } });
  const visible = () => pendingCodexQuestions(useAppStore.getState().sessions[id].messages, id);
  assert.deepEqual(visible(), pending(), 'renderer restores both pending cards');
  const msg = sessions.getStoredMessage(id, a.uuid);
  assert.equal(msg.message.content.at(-1).text, ask.text);
  const { deriveTranscriptTimelineItems } = require('../../src/ui/utils/transcript-timeline.ts');
  const display = (text, displayedQuestionId = a.uuid) => {
    const message = { ...msg, message: { content: [{ type: 'text', text }] } };
    const items = deriveTranscriptTimelineItems([message], { displayedQuestionId });
    assert.equal(message.message.content[0].text, text, 'display must not rewrite history');
    return items.map(item => item.message.message.content[0].text).join('');
  };
  assert.equal(display(ask.text), '');
  assert.equal(display('Choice?\n\nWhy?'), '', 'titles synthesized for an empty body');
  assert.equal(display(ask.text, b.uuid), ask.text, 'another card must not hide this item');
  assert.equal(display(ask.text, null), ask.text, 'history keeps the full text');
  assert.equal(display('Before\n' + ask.text + '\nAfter'), 'Before\n\nAfter');
  for (const text of ['Choice?\n- A, B', 'Choice?\n- A, B\n- Changed', 'Choice?\n- A, B\n- C\n- Extra',
    'Keep this Choice?\n- A, B\n- C', '~~~\n' + ask.text + '\n~~~', 'Why? More detail']) {
    assert.equal(display(text), text);
  }
  assert.equal(pendingCodexQuestions([{ ...msg, parentToolUseId: 'delegate' }], id).length, 0);
  assert.equal(pendingCodexQuestions([msg], 'copy').length, 0);
  assert.equal(permissions.length, 0);
  console.log('PASS: async items, ordinary text, SQLite reload, ownership and consecutive questions');

  await assert.rejects(reply(a.uuid, []));
  host.blocked = () => true;
  await assert.rejects(reply(a.uuid));
  host.blocked = () => false;
  assert.equal(pending().length, 2);
  const sending = reply(a.uuid);
  await assert.rejects(reply(a.uuid), /already/);
  await sending;
  await reply(a.uuid);
  assert.equal(wire.length, 1);
  assert.equal(wire[0].method, 'turn/steer');
  assert.equal(wire[0].params.expectedTurnId, 'first');
  assert.equal(wire[0].params.threadId, threadId);
  assert.equal(wire[0].params.input[0].text, 'Q: Choice?\nA: A, B\n\nQ: Why?\nA: 自由输入');
  assert.equal(ui.filter(e => e.type === 'stream.user_prompt').length, 1);
  for (const event of ui) useAppStore.getState().handleServerEvent(event);
  assert.deepEqual(visible(), pending(), 'live resolution and history agree');
  assert.equal(pending()[0].uuid, b.uuid);
  assert(manager.hasActiveTurn(id));
  console.log('PASS: blocked send retains question, one steer, concurrent and repeated replies');

  turn('first', 'completed');
  turn('other', 'inProgress');
  await assert.rejects(reply(b.uuid), /different turn/);
  assert.equal(wire.length, 1);
  assert.equal(pending().length, 1);
  turn('other', 'completed');
  respond = m => m.method === 'turn/start' ? { result: { turn: { id: 'next' } } } : { result: { data: [] } };
  const start = host.start;
  host.start = async () => false;
  await assert.rejects(reply(b.uuid), /Could not start/);
  assert.equal(ui.filter(e => e.type === 'stream.user_prompt').length, 1, 'no phantom prompt');
  assert.equal(pending()[0].uuid, b.uuid);
  host.start = start;
  await reply(b.uuid);
  assert.equal(ui.filter(e => e.type === 'stream.user_prompt').length, 2);
  assert.equal(ui.filter(e => e.type === 'stream.user_prompt').at(-1).payload.steer, undefined);
  assert.equal(starts.length, 1);
  assert.equal(wire.at(-1).method, 'turn/start');
  assert.equal(wire.at(-1).params.input[0].text, starts[0]);
  assert.equal(pending().length, 0);
  console.log('PASS: unrelated active turn rejected, idle answer starts a new turn');

  turn('next', 'inProgress');
  emit({ ...ask, id: 'c' }, 'next');
  const c = pending()[0];
  respond = () => ({ error: { code: -32600, message: 'rejected' } });
  await assert.rejects(reply(c.uuid), /rejected/);
  assert.equal(starts.length, 1);
  assert.equal(pending().length, 1);
  respond = m => {
    if (m.method === 'turn/steer') {
      turn('next', 'completed');
      return { error: { code: -32600, message: 'no active turn' } };
    }
    return { result: { turn: { id: 'last' } } };
  };
  await reply(c.uuid);
  assert.equal(starts.length, 2);
  assert.equal(wire.at(-1).method, 'turn/start');
  turn('last', 'inProgress');
  emit({ ...ask, id: 'skip' }, 'last');
  respond = () => {
    turn('last', 'interrupted');
    return { error: { code: -32600, message: 'no active turn' } };
  };
  await assert.rejects(reply(pending()[0].uuid), /no active turn/);
  assert.equal(starts.length, 2, 'Stop during a steer must not restart the task');
  const before = wire.length;
  await reply(pending()[0].uuid, null);
  sessions.close();
  sessions.initialize();
  assert.equal(pending().length, 0);
  assert.equal(wire.length, before);
  console.log('PASS: rejection, end during steer, skip and settlement after restart');

  turn('mini', 'inProgress');
  const mini = { type: 'agentMessage', id: 'unlock', phase: 'final_answer', delivery: 'async',
    text: '请解锁测试设备，我会继续其他检查。' };
  emit(mini, 'mini');
  emit(mini, 'mini');
  emit({ type: 'agentMessage', id: 'final', phase: 'final_answer', text: 'Normal reply' }, 'mini');
  sessions.close();
  sessions.initialize();
  const attention = sessions.pendingCodexAttention().get(id);
  assert.equal(attention.length, 1);
  const item = attention[0];
  assert.deepEqual([item.text, item.question.itemId, item.question.turnId], [mini.text, 'unlock', 'mini']);
  const { deriveSidebarSessionState, hasUnreadCodexMessage } = require('../../src/ui/utils/sidebar-view.ts');
  const row = { status: 'running', permissionRequests: [], codexAttention: attention };
  assert.equal(deriveSidebarSessionState(row, {}), 'running');
  assert(hasUnreadCodexMessage(row));
  assert.equal(deriveSidebarSessionState({ ...row, codexAttention: [a] }, {}), 'needs-input');
  const history = sessions.getSessionHistory(id);
  const timeline = deriveTranscriptTimelineItems(history);
  assert.equal(timeline.filter(i => i.type === 'message' && i.message.uuid === item.uuid).length, 1);
  assert(!deriveTranscriptTimelineItems(history, { displayedQuestionId: item.uuid })
    .some(i => i.type === 'message' && i.message.uuid === item.uuid));
  const previous = wire.length;
  respond = () => ({ error: { code: -32600, message: 'retry' } });
  await assert.rejects(reply(item.uuid, ['已经解锁了']), /retry/);
  assert.equal(sessions.pendingCodexAttention().get(id).length, 1);
  respond = () => ({ result: {} });
  const miniSent = reply(item.uuid, ['已经解锁了']);
  await assert.rejects(reply(item.uuid, ['已经解锁了']), /already/);
  await miniSent;
  await reply(item.uuid, ['已经解锁了']);
  assert.equal(wire.length, previous + 2, 'one rejection and one retry');
  assert.equal(wire.at(-1).method, 'turn/steer');
  assert.equal(wire.at(-1).params.expectedTurnId, 'mini');
  assert.equal(wire.at(-1).params.input[0].text, '已经解锁了');
  assert.equal(sessions.pendingCodexAttention().size, 0);
  emit({ ...mini, id: 'ended' }, 'mini');
  const ended = sessions.pendingCodexAttention().get(id)[0];
  respond = () => {
    turn('mini', 'completed');
    return { error: { code: -32600, message: 'no active turn' } };
  };
  await assert.rejects(reply(ended.uuid, ['in flight']), /has ended/);
  await assert.rejects(reply(ended.uuid, ['late']), /has ended/);
  assert.equal(wire.at(-1).method, 'turn/steer');
  assert.equal(sessions.pendingCodexAttention().get(id)[0].uuid, ended.uuid);
  await reply(ended.uuid, null);
  assert.equal(wire.length, previous + 3);
  assert.equal(starts.length, 2);
  console.log('PASS: async message identity, reload, timeline, sidebar, failure, one steer, no idle restart');
  turn('textless', 'inProgress');
  const forward = e => {
    if (e.message) useAppStore.getState().handleServerEvent({ type: 'stream.message', payload: { sessionId: id, message: e.message } });
  };
  adapter.events.on('event', forward);
  emit({ ...ask, id: 'only-questions', text: '' }, 'textless');
  adapter.events.off('event', forward);
  const [textless] = pending();
  assert.deepEqual(visible().at(-1), textless);
  assert.equal(sessions.getStoredMessage(id, textless.uuid).message.content.at(-1).text, 'Choice?\n\nWhy?');
  await reply(textless.uuid, null);
  turn('textless', 'completed');
  console.log('PASS: structured item without prose reaches the live renderer and history');

  feed({ id: 'rpc42', method: 'item/tool/requestUserInput', params: { threadId, turnId: 'last', itemId: 'sync',
    isBlocking: true, questions: [{ id: 'color', header: 'Color', question: 'Pick?', options: [{ label: 'Red' }] }] } });
  assert.equal(permissions.length, 1);
  assert.equal(permissions[0].toolName, 'AskUserQuestion');
  await adapter.respondToRequest(id, permissions[0].requestId,
    { behavior: 'allow', questionAnswers: { 'Pick?': { selected: ['Red'] } } });
  assert.equal(wire.at(-1).id, 'rpc42');
  assert.deepEqual(wire.at(-1).result, { answers: { color: { answers: ['Red'] } } });
  console.log('PASS: formal blocking request and response');

  // Mimic the latest-prompt edit and rollback broadcasts without a session.list.
  // Hydration can contain only the newest page even when the sidebar knows more.
  const current = () => useAppStore.getState().sessions[id];
  const hydrate = payload => useAppStore.getState().handleServerEvent({
    type: 'session.history', payload: { sessionId: id, status: 'running', ...payload },
  });
  const prompt = { type: 'user_prompt', prompt: 'Original prompt', createdAt: Date.now() };
  sessions.addMessage(id, prompt);
  emit({ ...ask, id: 'edit-choice' }, 'edit');
  emit({ ...mini, id: 'edit-notice' }, 'edit');
  emit({ type: 'agentMessage', id: 'tail', text: 'Still checking.' }, 'edit');
  const original = sessions.getSessionHistory(id);
  const outstanding = sessions.pendingCodexAttention().get(id);
  assert.equal(outstanding.length, 2);
  useAppStore.setState({ sessions: { [id]: { ...current(), permissionRequests: [], codexAttention: outstanding } } });
  const page = sessions.getRenderableMessagesPageFast(id, 1);
  assert.equal(page.hasMore, true);
  hydrate(page);
  assert.deepEqual(current().codexAttention, outstanding);
  assert.equal(deriveSidebarSessionState(current(), {}), 'needs-input');
  assert(hasUnreadCodexMessage(current()));
  console.log('PASS: paginated hydration preserves off-page questions and unread messages');

  const edited = [{ ...prompt, prompt: 'Edited prompt' }];
  sessions.replaceSessionHistory(id, edited);
  assert.equal(sessions.pendingCodexAttention().has(id), false);
  hydrate({ messages: edited });
  assert.deepEqual(current().codexAttention, [], 'replacement must clear deleted cards');
  assert.equal(deriveSidebarSessionState(current(), {}), 'running');
  assert(!hasUnreadCodexMessage(current()));
  sessions.replaceSessionHistory(id, original);
  hydrate({ messages: original, codexThreadId: threadId });
  assert.deepEqual(current().codexAttention, sessions.pendingCodexAttention().get(id), 'rollback restores pending items');
  hydrate({ messages: original, codexThreadId: null });
  assert.deepEqual(current().codexAttention, [], 'editing detaches the old thread even if earlier prompts remain');
  hydrate({ messages: original, hasMore: false, codexThreadId: 'replacement' });
  assert.deepEqual(current().codexAttention, [], 'history from a previous thread cannot revive its cards');
  console.log('PASS: complete history replacement, rollback, thread change and sidebar reconciliation');

  // Check the actual cold and warm dispatch acknowledgements with a stubbed
  // resume handshake. A fallback to an unrelated native thread must fail.
  const { ensureProviderService, runAgentLoop } = require('../../dist-electron/electron/libs/agent-loop');
  ensureProviderService();
  const cold = new CodexAppServerManager('/nonexistent');
  cold.generation = 1;
  cold.initialized = true;
  cold.child = { stdin: { writable: true } };
  cold.readGoal = async () => null;
  const sent = [], errors = [];
  cold.createSession = async (local, cwd, native) => {
    const binding = { generation: 1, threadId: local, cwd, providerThreadId: native, status: 'ready' };
    cold.sessions.set(local, binding);
    return binding;
  };
  cold.writeMessage = m => {
    sent.push(m);
    const result = m.method === 'turn/start' ? { turn: { id: 'accepted' } } : { data: [] };
    setImmediate(() => cold.handleStdoutLine(JSON.stringify({ id: m.id, result })));
  };
  getProviderService().registerAdapter(new CodexAdapter('/nonexistent', { managerFactory: () => cold }));
  const launch = (local, native) => runAgentLoop({
    session: { id: local, provider: 'codex', cwd: root }, prompt: 'Q: Color? A: red', resumeSessionId: native,
    codexQuestionThreadId: threadId, onMessage() {}, onError: e => errors.push(e.message),
  });
  const handle = launch('local', threadId);
  assert.equal(await handle.questionAccepted, true);
  const warm = () => handle.send('answer', [], undefined, undefined, undefined, { codexQuestionThreadId: threadId });
  assert.equal(await warm(), false, 'a late warm dispatch cannot steer another turn');
  cold.handleNotification({ method: 'turn/completed', params: { threadId, turn: { id: 'accepted', status: 'completed' } } });
  assert.equal(await warm(), true);
  assert.equal(await launch('other', 'fallback').questionAccepted, false);
  assert.equal(sent.filter(m => m.method === 'turn/start').length, 2);
  assert.equal(sent.filter(m => m.method === 'turn/steer').length, 0);
  assert.equal(errors.length, 2);
  console.log('PASS: cold resume, warm dispatch, mismatched thread and new-turn guard');
}
test().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  sessions.close();
  fs.rmSync(root, { recursive: true, force: true });
});
