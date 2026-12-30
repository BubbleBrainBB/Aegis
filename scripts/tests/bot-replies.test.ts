import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { scopeReportPage } from '../../src/electron/libs/main-bot/report-images';
import { MainBotStore, type MainBotDb } from '../../src/electron/libs/main-bot/store';
import type { StreamMessage } from '../../src/shared/types';
import { botReplies } from '../../src/ui/utils/bot-replies';
import { deriveTranscriptTimelineItems } from '../../src/ui/utils/transcript-timeline';
import { useAppStore } from '../../src/ui/store/useAppStore';

const a = { sessionId: 'a', botId: 'one', title: 'Same' };
const b = { sessionId: 'b', botId: 'two', title: 'Same' };
const prompt = { type: 'user_prompt', prompt: 'Task report: Same', createdAt: 300 } as const;
const delivery = { ...prompt, workflowPrompt: 'follow-up', reportTasks: [a] } as const;
const answer = (text: string, createdAt = 400) =>
  ({
    type: 'assistant',
    createdAt,
    uuid: text,
    message: { role: 'assistant', content: [{ type: 'text', text }] },
  }) as StreamMessage;
const plan = (messages: StreamMessage[], main = true) =>
  botReplies(messages, deriveTranscriptTimelineItems(messages), main);
const answers = [
  { ...delivery, reportTasks: [a] },
  answer('one'),
  answer('two'),
  { ...delivery, reportTasks: [b] },
  answer('three'),
  { ...prompt, reportTasks: [a] },
  answer('literal'),
  { ...delivery, reportTasks: [a, b] },
  answer('batch'),
  { ...prompt, prompt: 'next' },
  answer('follow up'),
] as StreamMessage[];
const rows = [...plan(answers).rows.values()];
assert.equal(plan(answers).after.size, 5);
assert.deepEqual(
  rows.filter((row) => row.showSources).map((row) => row.sources),
  [[a], [b], [a, b]],
);
assert.ok([...plan(answers, false).rows.values()].every((row) => !row.sources.length));
assert.deepEqual(plan([{ ...delivery, reportTasks: [a] }]).sources, [a]);
assert.deepEqual(plan(answers).sources, []);
const streaming = plan([{ ...delivery, reportTasks: [a] }, { ...answer('stream'), streaming: true } as StreamMessage]);
assert.ok(![...streaming.rows.values()].some((row) => row.showSources));

const ended = plan([
  { ...delivery, reportTasks: [a] },
  answer('initial'),
  { type: 'result', subtype: 'success' } as StreamMessage,
  { type: 'system', subtype: 'init', selfStarted: true } as StreamMessage,
  answer('later'),
]);
assert.deepEqual(
  [...ended.rows.values()].map((row) => row.sources),
  [[a], []],
);
const splitText = answer('first part');
const sameIndex = botReplies(
  [splitText],
  [
    { type: 'message', originalIndex: 0, message: splitText },
    { type: 'message', originalIndex: 0, message: answer('next part') },
  ],
  false,
);
assert.equal(sameIndex.rows.size, 2);
assert.deepEqual([...sameIndex.before.keys()], [0]);

// A working turn owns its header before any text exists. Projection into a
// work group, a streaming snapshot and a final result keep the same opener.
const live = (messages: StreamMessage[], running = true) =>
  botReplies(
    messages,
    deriveTranscriptTimelineItems(messages, {
      activeTurnStartIndex: 0,
      sessionRunning: running,
      liveBotProse: 'message',
    }),
    true,
    running,
  );
const opener: StreamMessage = { ...delivery, reportTasks: [a] };
const tool = {
  type: 'assistant',
  uuid: 'tool',
  message: {
    content: [{ type: 'tool_use', name: 'Read', id: 'r', input: {} }],
  },
} as StreamMessage;
const done = { type: 'result', subtype: 'success' } as StreamMessage;
const snapshot = { ...answer('stream'), streaming: true } as StreamMessage;
for (const parts of [[], [tool], [snapshot], [answer('stream')], [answer('stream'), done]]) {
  const reading = live([opener, ...parts]);
  assert.deepEqual([...reading.after.keys()], [0]);
  assert.equal(reading.after.get(0)?.at, opener.createdAt);
  assert.deepEqual(reading.after.get(0)?.sources, [a]);
  assert.equal(reading.before.size, 0);
  assert.equal(reading.pending, undefined);
}
assert.equal(live([opener, snapshot]).rows.size, 1);
assert.equal(live([opener, { ...snapshot, phase: 'commentary' } as StreamMessage]).rows.size, 0);
assert.equal(live([opener, tool]).work.size, 1);
assert.equal(live([opener, tool], false).after.size, 0);
assert.equal(live([opener, done]).after.size, 0);
assert.equal(live([opener, answer('   ')], false).after.size, 0);
assert.equal(live([opener, snapshot, done, prompt]).after.get(3)?.sources.length, 0);
assert.deepEqual(live([opener, answer('first'), done, { ...opener, reportTasks: [b] }]).after.get(3)?.sources, [b]);
assert.equal(
  deriveTranscriptTimelineItems([opener, snapshot], {
    activeTurnStartIndex: 0,
    sessionRunning: true,
  }).at(-1)?.type,
  'work',
  'regular tasks retain the native trace projection',
);

// Historical lookup never guesses from the currently selected bot or a bare title.
const db = new DatabaseSync(':memory:');
const storage = db as unknown as MainBotDb;
new MainBotStore(storage);
db.exec('CREATE TABLE bot_tasks (session_id TEXT, bot_id TEXT, created_at INTEGER)');
const put = db.prepare(
  'INSERT INTO main_bot_dispatches(task_id,title,report_at,report_read_at,created_at,updated_at) VALUES(?,?,?,?,?,?)',
);
put.run('a', 'Same', 280, 320, 20, 320);
db.prepare('INSERT INTO bot_tasks VALUES(?,?,?)').run('a', 'one', 20);
const legacy = { ...prompt, workflowPrompt: 'follow-up', reportPictures: null } as const;
const recover = (m: StreamMessage) => scopeReportPage(storage, [m])[0].reportTasks;
assert.deepEqual(recover(legacy), [a]);
assert.equal(recover(prompt), undefined);
assert.equal(recover({ ...legacy, createdAt: 360 }), undefined);
const split = scopeReportPage(storage, [answer('tail'), prompt, answer('next')], legacy);
assert.deepEqual(
  [...plan(split).rows.values()].map((row) => row.sources),
  [[a], []],
);
db.exec('UPDATE bot_tasks SET created_at=350');
assert.deepEqual(recover(legacy), [{ ...a, botId: null }]);
db.exec('DROP TABLE bot_tasks');
assert.deepEqual(recover(legacy), [{ ...a, botId: null }]);
put.run('b', 'Same', 285, 320, 20, 320);
assert.equal(recover(legacy), undefined);
assert.deepEqual(recover({ ...legacy, reportTasks: [b] }), [b]);
db.exec("UPDATE main_bot_dispatches SET title='Other' WHERE task_id='b'");
assert.equal(recover({ ...legacy, prompt: 'Task reports: Same · Same' }), undefined);
assert.deepEqual(recover({ ...legacy, prompt: 'Task reports: Other · Same' }), [
  { ...b, title: 'Other', botId: null },
  { ...a, botId: null },
]);
db.close();

// Live and restored deliveries keep the same task list and author seed.
const state = useAppStore.getState();
const sessionId = state.createDraftSession('/project');
const payload = { ...delivery, sessionId, reportTasks: [b] };
state.handleServerEvent({ type: 'stream.user_prompt', payload });
const messages = () => useAppStore.getState().sessions[sessionId].messages;
assert.deepEqual(messages().at(-1)?.reportTasks, [b]);
state.handleServerEvent({
  type: 'session.history',
  payload: { sessionId, status: 'idle', messages: [payload, answer('restored')] },
});
assert.deepEqual([...plan(messages()).rows.values()].at(-1)?.sources, [b]);
console.log('PASS bot reply boundaries, live delivery, history, ambiguity, partial pages');
