import type { ToolStatus } from '../../src/ui/types';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createBatchWorkstreamModel } from '../../src/ui/utils/workstream';
import { normalizeToolResultBlock } from '../../src/ui/utils/message-content';
import { deriveTranscriptTimelineItems } from '../../src/ui/utils/transcript-timeline';
import { projectMessages } from '../../src/shared/remote/projection';
import { getTurnActivity } from '../../src/ui/utils/live-trace';
import { getWorkstreamDeniedActionIds, getWorkstreamIssues, summarizeWorkstreamEntries } from '../../src/ui/utils/workstream-stages';
import type { StreamMessage, ContentBlock } from '../../src/shared/types';
const require = createRequire(import.meta.url);
const { CodexAppServerManager } = require('../../dist-electron/electron/libs/provider/codex-app-server-manager');
const { CodexAdapter } = require('../../dist-electron/electron/libs/provider/codex-adapter');
const manager = new CodexAppServerManager('/nonexistent-trace-test');
manager.generation = 1;
manager.sessions.set('trace-test', { threadId: 'trace-test', providerThreadId: 'native', generation: 1, cwd: '/tmp', status: 'ready' });
const adapter = new CodexAdapter('/nonexistent-trace-test', { managerFactory: () => manager });
adapter.runtimeManagers.set('trace-test', manager);
adapter.setupEventForwarding(manager, 'trace-test');
const messages: StreamMessage[] = [];
adapter.events.on('event', (event: any) => { if (event.type === 'message') messages.push(event.message); });
const notify = (method: string, item: Record<string, unknown>) => manager.handleNotification({ method, params: { threadId: 'native', item } });
for (const [id, status, exitCode] of [['ok', 'completed', 0], ['failed', 'completed', 2], ['stopped', 'interrupted', null], ['denied', 'declined', null]] as const) {
  notify('item/started', { id, type: 'commandExecution', command: 'npm test', startedAtMs: 1000, status: 'inProgress' });
  notify('item/completed', { id, type: 'commandExecution', command: 'npm test', completedAtMs: 4500, durationMs: 3500, status, exitCode,
    aggregatedOutput: `actual stdout ${id}`, background: id === 'ok',
    ...(id === 'denied' ? { automaticApprovalReviews: [{ id: 'review-1', status: 'denied', reason: 'Outside selected directory' }] } : {}),
  });
}
// Exercise the actual adapter -> JSON transcript -> normalizer -> workstream path.
const saved: StreamMessage[] = JSON.parse(JSON.stringify(messages));
const uses = saved.filter((m): m is StreamMessage & { type: 'assistant' } => m.type === 'assistant');
const results = new Map<string, Extract<ContentBlock, { type: 'tool_result' }>>();
const statuses = new Map<string, ToolStatus>();
for (const message of saved) {
  if (message.type !== 'user') continue;
  for (const block of message.message.content) {
    const result = normalizeToolResultBlock(block);
    if (result) { results.set(result.tool_use_id, result); statuses.set(result.tool_use_id, result.is_error ? 'error' : 'success'); }
  }
}
const model = createBatchWorkstreamModel({ messages: uses, toolResultsMap: results, toolStatusMap: statuses, isSessionRunning: false });
const stages = summarizeWorkstreamEntries(model.entries);
assert.equal(stages.length, 4, 'each command retains an independent disclosure');
const ok = stages[0].commands[0];
assert.equal(ok.output, 'actual stdout ok', 'native aggregatedOutput must not disappear into Done');
assert.equal(ok.execution?.durationMs, 3500);
assert.equal(ok.execution?.startedAt, 1000);
assert.equal(ok.execution?.completedAt, 4500);
assert.equal(ok.execution?.exitCode, 0);
assert.match(stages[0].title, /^Finished background command/);
assert.equal(stages[1].status, 'error', 'nonzero exit code is an error even if native lifecycle says completed');
assert.equal(stages[2].status, 'interrupted', 'interrupted native result never becomes success');
assert.match(stages[2].title, /^Stopped/);
assert.match(stages[3].title, /^Denied/);
assert.deepEqual(model.entries.flatMap(getWorkstreamDeniedActionIds), ['review-1']);
console.log('workstream execution: native events, persisted metadata, independent commands, interruption and denial passed');

messages.length = 0;
const command = "/bin/zsh -lc 'cat src/a.ts && rg needle && ls lib'";
const actions = [
  { type: 'read', path: 'src/a.ts', command: 'cat src/a.ts' },
  { type: 'search', query: 'needle', command: 'rg needle' },
  { type: 'listFiles', path: 'lib', command: 'ls lib' },
];
const call = (id: string, fields = {}) => ({ id, type: 'commandExecution', command, ...fields });
const review = (reviewId: string, status: string, targetItemId?: string) => manager.handleNotification({
  method: 'item/autoApprovalReview/completed',
  params: { threadId: 'native', reviewId, targetItemId, review: { status, rationale: 'Policy review' } },
});
function replay(live: boolean) {
  const transcript: StreamMessage[] = JSON.parse(JSON.stringify(messages));
  const timeline = deriveTranscriptTimelineItems([
    { type: 'user_prompt', prompt: 'Inspect files' }, ...transcript,
    ...(!live ? [{ type: 'assistant' as const, uuid: 'answer', message: { content: [{ type: 'text' as const, text: 'Done' }] } }] : []),
  ], { sessionRunning: live, activeTurnStartIndex: 0 });
  const work = timeline.filter(item => item.type === 'work');
  assert.equal(work.length, 1);
  assert.equal(work[0].active, live);
  if (!live) assert.equal(work[0].canCollapse, true);
  const toolResultsMap = new Map<string, Extract<ContentBlock, { type: 'tool_result' }>>();
  const toolStatusMap = new Map<string, ToolStatus>();
  for (const message of transcript) {
    if (message.type !== 'assistant' && message.type !== 'user') continue;
    for (const block of message.message.content) {
      if (block.type === 'tool_use') toolStatusMap.set(block.id, 'pending');
      const result = normalizeToolResultBlock(block);
      if (!result) continue;
      toolResultsMap.set(result.tool_use_id, result);
      toolStatusMap.set(result.tool_use_id, result.is_error ? 'error' : 'success');
    }
  }
  return createBatchWorkstreamModel({ messages: work[0].group.messages, toolStatusMap, toolResultsMap, isSessionRunning: live });
}
notify('item/started', call('multi', { commandActions: actions }));
const running = replay(true);
assert.equal(getTurnActivity(running.entries).label, 'Reading a.ts · Searching for needle · Listing lib');
assert.equal(summarizeWorkstreamEntries(running.entries)[0].title, getTurnActivity(running.entries).label);
notify('item/completed', call('multi', { exitCode: 3, aggregatedOutput: 'one result', commandActions: [] }));
review('slow', 'timedOut', 'late');
notify('item/completed', call('late', { status: 'declined', automaticApprovalReviews: [{ reviewId: 'slow', status: 'timedOut' }] }));
review('slow', 'timedOut', 'late');
notify('item/started', call('retry'));
notify('item/completed', call('retry', { commandActions: [{ type: 'search', query: 'native' }], exitCode: 0 }));
review('permit', 'approved', 'retry');
review('previous', 'denied', 'retry');
review('orphan', 'denied');
notify('item/completed', call('timed', { status: 'timedOut' }));
notify('item/completed', call('cancelled', { status: 'interrupted', exitCode: 130 }));
notify('item/completed', call('second-failure', { status: 'failed' }));
for (const live of [true, false]) {
  const trace = replay(live);
  const rows = summarizeWorkstreamEntries(trace.entries);
  const multi = rows[0];
  assert.equal(multi.title.includes('needle'), true);
  assert.equal(multi.commands.length, 1);
  assert.equal(multi.commands[0].command, command);
  assert.equal(multi.commands[0].output, 'one result');
  assert.equal(multi.commands[0].execution?.exitCode, 3);
  assert.equal(multi.commands[0].execution?.commandActions?.length, 3);
  assert.equal(rows[1].commands[0].execution?.approvalReviews?.[0].reason, 'Policy review');
  assert.match(rows[1].title, /^Timed out/);
  assert.equal(rows[2].title, 'Searched for native');
  assert.deepEqual(getWorkstreamIssues(trace.entries).map(({ kind, entryId }) => [kind, entryId]), [
    ['failed', 'multi'], ['timedOut', 'late'], ['denied', 'retry'], ['denied', 'review:orphan'],
    ['timedOut', 'timed'], ['failed', 'second-failure'],
  ]);
}
console.log('workstream execution: streaming, timeline replay, shared actions, review routing and issue targets passed');

// A context break must never become a progress note, even when replaying
// a transcript written before Codex resets had their own system message.
{
  const init: StreamMessage = {
    type: 'system', subtype: 'init', session_id: 'p2', model: 'gpt-test', cwd: '/tmp', permissionMode: '', tools: [],
  };
  const reason = 'thread/resume: thread p1 already has an active writer';
  const legacy: StreamMessage = {
    type: 'assistant', uuid: 'notice', message: { content: [{
      type: 'text', text: `Could not restore the previous Codex thread (${reason}). Continuing in a new thread without prior context.`,
    }] },
  };
  const reset: StreamMessage = {
    type: 'system', subtype: 'codex_thread_reset', session_id: 't1', uuid: 'notice', reason: 'thread/resume: thread not found',
  };
  for (const notice of [reset, legacy]) {
    // Sync omits init, the only record distinguishing a legacy reset from prose.
    const projected = projectMessages([init, notice]);
    assert.equal(projected.length, 1);
    assert.equal(projected[0].role, 'system');
    assert.equal(projected[0].id, notice.uuid);
    assert.equal((projected[0].raw as StreamMessage & { subtype: string }).subtype, 'codex_thread_reset');
    assert.match(projected[0].text, /new thread.*without/i);
    for (const live of [true, false]) {
      const transcript: StreamMessage[] = [
        { type: 'user_prompt', prompt: 'Continue' }, init, notice,
        { type: 'assistant', uuid: 'progress', streaming: live, phase: 'commentary', message: { content: [{ type: 'text', text: 'Checking' }] } },
      ];
      if (!live) transcript.push({ type: 'assistant', uuid: 'final', phase: 'final_answer', message: { content: [{ type: 'text', text: 'Done' }] } });
      const timeline = deriveTranscriptTimelineItems(JSON.parse(JSON.stringify(transcript)), { sessionRunning: live, activeTurnStartIndex: 0 });
      const warning = timeline.filter(item => item.type === 'message' && item.message.type === 'system' && item.message.subtype === 'codex_thread_reset');
      assert.equal(warning.length, 1);
      assert.equal(timeline.some(item => item.type === 'work' && item.group.messages.some(m => m.uuid === 'notice')), false);
      const work = timeline.find(item => item.type === 'work');
      assert.ok(work && timeline.indexOf(warning[0]) < timeline.indexOf(work));
      assert.equal(work.defaultExpanded, live);
    }
  }
  const quoted = deriveTranscriptTimelineItems([init, { ...legacy, phase: 'final_answer' }]);
  assert.ok(quoted.some(item => item.type === 'message' && item.message.type === 'assistant'), 'never convert the agent’s own answer');
  assert.equal(projectMessages([legacy])[0].role, 'assistant', 'require the preceding init');
  assert.equal(projectMessages([init, { ...legacy, phase: 'final_answer' }])[0].role, 'assistant');
}

// Exercise the actual permission response path, with no process or transport.
async function checkPermissionResponses() {
  messages.length = 0;
  const decisions: string[] = [];
  manager.writeMessage = (frame: { result: { decision: string } }) => decisions.push(frame.result.decision);
  for (const [id, behavior, availableDecisions] of [
    ['manual', 'deny', ['accept', 'decline']],
    ['cancel', 'deny', ['accept', 'cancel']],
    ['allowed', 'allow', ['accept', 'decline']],
  ] as const) {
    manager.pendingApprovals.set(id, {
      threadId: 'trace-test', jsonRpcId: id, method: 'item/commandExecution/requestApproval',
      params: { itemId: 'manual-command', availableDecisions },
    });
    await manager.respondToApproval(id, { behavior }, 'trace-test');
  }
  assert.deepEqual(decisions, ['decline', 'cancel', 'accept']);
  assert.deepEqual(getWorkstreamIssues(replay(true).entries).map(issue => issue.entryId), ['review:manual']);
  notify('item/completed', call('manual-command', { status: 'declined' }));
  assert.deepEqual(getWorkstreamIssues(replay(false).entries), [{ kind: 'denied', id: 'manual', entryId: 'manual-command' }]);
  console.log('workstream execution: explicit decline, cancel, allow and subsequent declined tool passed');
}
void checkPermissionResponses().catch(error => { console.error(error); process.exitCode = 1; });
