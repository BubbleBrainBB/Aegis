// Tool approvals through the real Aegis adapter and the bundled
// Harness runtime (0.2.2 `approval/request`), against a local Messages API
// mock. A sandbox escalation must open one permission card and run only on
// its allow, once; a refusal, a stop, a runtime that withdraws the ask, a
// session without a card to answer on, and a subagent all end without a grant.
import assert from 'node:assert/strict';
import http from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { writeMessagesStream, systemText, toolNames, toolResults } = require('../fixtures/deepseek-messages-mock.cjs');
const root = resolve('.');
const profile = join(root, 'dev-fixtures/deepseek-harness');
const temp = realpathSync(mkdtempSync(join(tmpdir(), 'aegis-dsh-approvals-')));
const cwd = join(temp, 'workspace'); mkdirSync(cwd);
const second = join(temp, 'second-project'); mkdirSync(second);
// workspace-write also lets a command write the platform's temporary areas,
// so "outside the sandbox" has to be somewhere else: an ignored build folder.
mkdirSync(join(root, 'dist-electron'), { recursive: true });
const outside = realpathSync(mkdtempSync(join(root, 'dist-electron', '.dsh-approvals-outside-')));
process.env.AEGIS_DSH_PROFILE_DIR = profile;
process.env.AEGIS_DSH_ATTACHMENT_HOME = join(temp, 'attachments');
const { DeepseekSdkAdapter } = require('../../dist-electron/electron/libs/provider/deepseek-sdk-adapter.js');
const { toPermissionCard } = await import('../../src/ui/utils/permission-card.ts');

// Each scenario queues the responses for its model requests, in order, or
// answers by what the request holds (a subagent's requests interleave).
let script = [];
const requestBodies = [];
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', () => {
    const body = JSON.parse(Buffer.concat(chunks).toString());
    requestBodies.push(body);
    const next = (typeof script === 'function' ? script(body) : script.shift()) ?? { text: 'unexpected extra request' };
    void writeMessagesStream(res, { model: body.model, ...next });
  });
});
await new Promise((ready) => server.listen(0, '127.0.0.1', ready));

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
async function waitFor(read, label, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await sleep(25);
  }
}

const adapters = new Set();
function makeAdapter({ roots = '' } = {}) {
  const adapter = new DeepseekSdkAdapter(); adapters.add(adapter);
  // Replace only environment assembly (credentials, MCP, the user database).
  // The launch, the approval handler, the SDK, the runtime and its sandbox
  // are the real ones.
  adapter.spawnHarness = async (thread, workspace, model, permission, preset, effort, resume, approvals) => {
    const harness = await adapter.launchHarness(thread, {
      dshBin: join(profile, 'runtime-bin.mjs'), profile: 'sdk', patches: [join(profile, 'cordis.yml')], processCwd: profile,
      cwd: workspace, provider: 'deepseek-official', model, reasoningEffort: effort, requestTimeoutMs: 30_000,
      env: { ...process.env, HOME: join(temp, 'home'), USERPROFILE: join(temp, 'home'), DSH_HOME: join(temp, 'home/.dsh'),
        DSH_CWD: workspace, DSH_PERMISSION_MODE: permission, DSH_SESSION_ROOT: join(temp, 'sessions'),
        AEGIS_DSH_PROJECT_ROOTS: roots, AEGIS_DSH_AGENT_PRESET: preset, AEGIS_DSH_RESUME_SESSION_ID: resume || '',
        DEEPSEEK_API_KEY: 'local-approvals-test', DEEPSEEK_BASE_URL: `http://127.0.0.1:${server.address().port}`,
        ELECTRON_RUN_AS_NODE: '1' },
    }, approvals === true);
    return { harness, disposeRuntimeConfig() {} };
  };
  adapter.observed = [];
  adapter.events.on('event', (event) => adapter.observed.push(event));
  // The raw wire, for the runtime's own audit trail of each ask.
  adapter.wire = [];
  const handleNotification = adapter.handleNotification.bind(adapter);
  adapter.handleNotification = (active, notification) => {
    adapter.wire.push(notification);
    return handleNotification(active, notification);
  };
  return adapter;
}
const cards = (adapter) => adapter.observed.filter((event) => event.type === 'permission_request');
const dismissed = (adapter) => adapter.observed.filter((event) => event.type === 'permission_dismissed').map((event) => event.requestId);
const results = (adapter) => adapter.observed.filter((event) => event.message?.type === 'result').map((event) => event.message.subtype);
const blocks = (adapter, type) => adapter.observed.flatMap((event) => (
  event.message?.type === 'assistant' ? (event.message.message?.content ?? []).filter((block) => block.type === type) : []
));
const audit = (adapter, type) => adapter.wire
  .filter((notification) => notification.method === 'session.event' && notification.params.event?.type === type)
  .map((notification) => ({ sessionId: notification.params.sessionId, ...notification.params.event.data }));
function turnSettled(adapter, threadId, timeoutMs = 60_000) {
  return new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error(`turn of ${threadId} did not settle in ${timeoutMs} ms`)), timeoutMs);
    const onEvent = (event) => {
      if (event.threadId !== threadId || event.type !== 'status_change') return;
      if (event.status !== 'completed' && event.status !== 'error') return;
      clearTimeout(timer); adapter.events.off('event', onEvent); done(event.status);
    };
    adapter.events.on('event', onEvent);
  });
}
const escalated = (id, file, extra = {}) => ({
  id, name: 'bash',
  input: {
    command: `printf ESCALATED > ${JSON.stringify(file)}`,
    description: `Write ${id}`,
    sandbox_permissions: 'danger-full-access',
    justification: `Needs to write ${id} outside the workspace.`,
    ...extra,
  },
});
const ALLOW = { behavior: 'allow', scope: 'once', updatedInput: { optionId: 'allowed-once' } };
const REJECT = { behavior: 'deny', message: 'User declined tool execution.', updatedInput: { optionId: 'rejected' } };

try {
  // ── 1. A denied command, its escalation, one card, allow once ─────────────
  const allowedFile = join(outside, 'allowed.txt');
  script = [
    { toolCalls: [{ id: 'call-plain', name: 'bash', input: { command: `printf PLAIN > ${JSON.stringify(join(outside, 'plain.txt'))}`, description: 'Write plain' } }] },
    { toolCalls: [escalated('call-allow', allowedFile)] },
    { text: 'Wrote it.' },
  ];
  const main = makeAdapter();
  let settled = turnSettled(main, 'main');
  const session = await main.startSession({
    threadId: 'main', cwd, model: 'deepseek-flash', deepseekPermissionMode: 'workspace-write',
    prompt: '/compact is plain text for the model here.',
  });
  const card = await waitFor(() => cards(main)[0], 'the first approval card');
  // The sandbox is real here: the plain attempt was refused before any ask.
  assert.equal(existsSync(join(outside, 'plain.txt')), false, 'the sandbox must confine a plain command');
  assert.match(toolResults(requestBodies.at(-1)).at(-1).text, /sandbox: file access denied under workspace-write/);
  // The policy reaches the model as runtime context, after the history.
  assert.match(JSON.stringify(requestBodies[0]), /Approval prompts are enabled in this session/);
  assert(JSON.stringify(requestBodies[0].messages).includes('/compact is plain text for the model here.'),
    'a prompt that starts with a slash still reaches the model as a prompt');

  assert.equal(card.threadId, 'main');
  assert.equal(card.toolName, 'bash');
  assert.equal(card.input.kind, 'acp-permission');
  assert.equal(card.input.provider, 'deepseek');
  assert.deepEqual(card.input.options.map((option) => [option.optionId, option.kind]),
    [['allowed-once', 'allow_once'], ['rejected', 'reject_once']], 'the wire grants once only, so the card offers once only');
  assert.match(card.input.reason, /escalate sandbox to danger-full-access: Needs to write call-allow outside the workspace\./);
  assert.equal(card.input.toolCall.rawInput.command, `printf ESCALATED > ${JSON.stringify(allowedFile)}`);
  assert.equal(card.input.toolCall.sessionId, session.providerSessionId, 'a root ask names the root session');
  assert.equal(card.input.toolCall.parentToolUseId, undefined);
  // The card belongs to the tool call already in the transcript.
  const allowCall = blocks(main, 'tool_use').find((block) => block.input?.justification?.includes('call-allow'));
  assert(allowCall, 'the escalated call is in the transcript before its card');
  assert.equal(card.input.toolCall.toolCallId, allowCall.id);
  // What the person reads: the command, why, and two choices.
  const view = toPermissionCard({ sessionId: 'main', toolUseId: card.requestId, toolName: card.toolName, input: card.input }, 'Agent');
  assert.equal(view.action, 'wants to run a command');
  assert.deepEqual(view.subject, { kind: 'command', command: card.input.toolCall.rawInput.command, cwd });
  assert.equal(view.reason, card.input.reason);
  assert.deepEqual(view.choices.map((choice) => choice.kind), ['allow_once', 'reject']);
  assert.deepEqual(view.choices[0].result, ALLOW);
  assert.equal(view.declineResult.updatedInput.optionId, 'rejected');

  // Nothing runs while the card is open.
  await sleep(600);
  assert.equal(existsSync(allowedFile), false, 'an unanswered ask must not run');
  assert.deepEqual(results(main), [], 'the turn waits on the card');
  assert.equal(cards(main).length, 1);
  const [asked] = audit(main, 'approval/asked');
  assert.equal(asked.toolName, 'bash');
  assert.equal(asked.callId, 'call-allow', 'the ask names the exact tool call');
  assert.equal(asked.sessionId, session.providerSessionId);
  assert.deepEqual(audit(main, 'approval/decided'), []);

  await main.respondToRequest('main', card.requestId, ALLOW);
  assert.equal(await settled, 'completed');
  assert.equal(readFileSync(allowedFile, 'utf8'), 'ESCALATED', 'an allowed call runs with the wider access');
  assert.deepEqual(audit(main, 'approval/decided').map((entry) => [entry.id, entry.outcome]), [[asked.id, 'allowed-once']]);
  const allowResult = blocks(main, 'tool_result').find((block) => block.tool_use_id === allowCall.id);
  assert.equal(allowResult.is_error, false);
  assert.deepEqual(dismissed(main), [], 'an answered card is not dismissed a second time');

  // ── 2. The grant covered that call only: the same ask again, refused ──────
  const rejectedFile = join(outside, 'rejected.txt');
  script = [{ toolCalls: [escalated('call-reject', rejectedFile)] }, { text: 'Understood.' }];
  let turn = main.sendTurn({ threadId: 'main', prompt: 'Once more.' });
  const secondCard = await waitFor(() => cards(main)[1], 'the second approval card');
  assert.notEqual(secondCard.requestId, card.requestId);
  await main.respondToRequest('main', card.requestId, ALLOW);
  await sleep(300);
  assert.equal(existsSync(rejectedFile), false, 'an answer to an old card must not grant a new ask');
  await main.respondToRequest('main', secondCard.requestId, REJECT);
  await turn;
  assert.equal(existsSync(rejectedFile), false, 'a refused call must not run');
  assert.equal(audit(main, 'approval/decided').at(-1).outcome, 'rejected');
  const rejectCall = blocks(main, 'tool_use').find((block) => block.input?.justification?.includes('call-reject'));
  const rejectResult = blocks(main, 'tool_result').find((block) => block.tool_use_id === rejectCall.id);
  assert.equal(rejectResult.is_error, true);
  assert.match(rejectResult.content, /the user rejected escalating this command/);
  assert.deepEqual(results(main), ['success', 'success'], 'a refused call is not a failed turn');

  // ── 3. A file tool's ask shows its path; an allow naming the reject option is a refusal
  const fsFile = join(outside, 'fs.txt');
  script = [{
    toolCalls: [{
      id: 'call-fs', name: 'write',
      input: { file_path: fsFile, content: 'FS', sandbox_permissions: 'danger-full-access', justification: 'Needs call-fs outside the workspace.' },
    }],
  }, { text: 'Stopped.' }];
  turn = main.sendTurn({ threadId: 'main', prompt: 'Write the file.' });
  const fsCard = await waitFor(() => cards(main)[2], 'the file tool approval card');
  assert.equal(fsCard.toolName, 'write');
  const fsView = toPermissionCard({ sessionId: 'main', toolUseId: fsCard.requestId, toolName: fsCard.toolName, input: fsCard.input }, 'Agent');
  assert.equal(fsView.action, 'wants to edit a file');
  assert.deepEqual(fsView.subject, { kind: 'code', text: fsFile });
  await main.respondToRequest('main', fsCard.requestId, { behavior: 'allow', updatedInput: { optionId: 'rejected' } });
  await turn;
  assert.equal(existsSync(fsFile), false);
  assert.equal(audit(main, 'approval/decided').at(-1).outcome, 'rejected');

  // ── 4. Requests Aegis cannot place get no card and no grant ───────────────
  const live = main.sessions.get('main');
  const before = cards(main).length;
  assert.deepEqual(
    await main.handleRuntimeRequest('main', live.harness, 'approval/request', { sessionId: 'session-of-another-thread', toolName: 'bash', callId: 'x' }),
    { outcome: 'rejected' }, 'a session outside this thread is refused');
  assert.deepEqual(
    await main.handleRuntimeRequest('main', live.harness, 'approval/request', { sessionId: session.providerSessionId }),
    { outcome: 'rejected' }, 'a request without a tool is refused');
  assert.deepEqual(
    await main.handleRuntimeRequest('main', {}, 'approval/request', { sessionId: session.providerSessionId, toolName: 'bash' }),
    { outcome: 'cancelled' }, 'a request from a replaced runtime is cancelled');
  await assert.rejects(main.handleRuntimeRequest('main', live.harness, 'user-question/ask', {}), /does not answer/);
  assert.equal(cards(main).length, before);
  await main.stopSession('main'); adapters.delete(main);

  // ── 5. Stop with a card open, then resume ─────────────────────────────────
  const stoppedFile = join(outside, 'stopped.txt');
  script = [{ toolCalls: [escalated('call-stop', stoppedFile)] }];
  const stopping = makeAdapter();
  const stopSession = await stopping.startSession({
    threadId: 'stop', cwd, model: 'deepseek-flash', deepseekPermissionMode: 'workspace-write', prompt: 'Write it.',
  });
  const stopCard = await waitFor(() => cards(stopping)[0], 'the card to stop on');
  await stopping.stopSession('stop'); adapters.delete(stopping);
  assert.deepEqual(dismissed(stopping), [stopCard.requestId], 'a stop drops the open card');
  await stopping.respondToRequest('stop', stopCard.requestId, ALLOW);
  await sleep(500);
  assert.equal(existsSync(stoppedFile), false, 'a stopped ask must not run, even if answered afterwards');
  assert.deepEqual(results(stopping), [], 'a stop is silent');

  const resumedFile = join(outside, 'resumed.txt');
  script = [{ text: 'RESUMED_OK' }];
  const resumed = makeAdapter();
  settled = turnSettled(resumed, 'stop');
  await resumed.startSession({
    threadId: 'stop', cwd, model: 'deepseek-flash', deepseekPermissionMode: 'workspace-write',
    prompt: 'Continue.', resumeSessionId: stopSession.providerSessionId,
  });
  assert.equal(await settled, 'completed', 'the session resumes after a stop on an open card');
  assert.equal(blocks(resumed, 'text').at(-1).text, 'RESUMED_OK');
  assert.deepEqual(cards(resumed), [], 'the interrupted ask is not asked again on resume');
  const resumedHistory = JSON.stringify(requestBodies.at(-1).messages);
  assert(resumedHistory.includes('call-stop') && resumedHistory.includes('Continue.'), 'the resumed request keeps the interrupted call and the new prompt');
  assert(toolResults(requestBodies.at(-1)).some((result) => result.toolUseId === 'call-stop'), 'the interrupted call is closed with a result');
  assert.equal(existsSync(stoppedFile), false);
  // A resumed session asks like any other.
  script = [{ toolCalls: [escalated('call-resumed', resumedFile)] }, { text: 'Wrote it.' }];
  turn = resumed.sendTurn({ threadId: 'stop', prompt: 'Now write it.' });
  const resumedCard = await waitFor(() => cards(resumed)[0], 'a card after resume');
  assert.equal(existsSync(resumedFile), false);
  await resumed.respondToRequest('stop', resumedCard.requestId, ALLOW);
  await turn;
  assert.equal(readFileSync(resumedFile, 'utf8'), 'ESCALATED');
  await resumed.stopSession('stop'); adapters.delete(resumed);

  // ── 6. No card to answer on (a one-shot): every ask is refused ────────────
  const oneShotFile = join(outside, 'one-shot.txt');
  script = [{ toolCalls: [escalated('call-one-shot', oneShotFile)] }, { text: 'ONE_SHOT_DONE' }];
  const oneShot = makeAdapter();
  const firstOneShotRequest = requestBodies.length;
  const answer = await oneShot.runOneShot({ threadId: 'one-shot', cwd, model: 'deepseek-flash', prompt: 'Write it.' });
  adapters.delete(oneShot);
  assert.equal(answer.text, 'ONE_SHOT_DONE');
  assert.deepEqual(cards(oneShot), []);
  assert.equal(existsSync(oneShotFile), false, 'without a card nothing is granted');
  assert.match(JSON.stringify(requestBodies[firstOneShotRequest]), /Approval prompts are disabled in this session/);
  assert.match(toolResults(requestBodies.at(-1)).at(-1).text, /the user rejected escalating this command|rejected/);

  // ── 7. Full access and extra project folders keep their boundaries ────────
  const fullFile = join(outside, 'full-access.txt');
  script = [{ toolCalls: [{ id: 'call-full', name: 'bash', input: { command: `printf FULL > ${JSON.stringify(fullFile)}`, description: 'Write full' } }] }, { text: 'Done.' }];
  const full = makeAdapter();
  settled = turnSettled(full, 'full');
  await full.startSession({ threadId: 'full', cwd, model: 'deepseek-flash', deepseekPermissionMode: 'danger-full-access', prompt: 'Write it.' });
  assert.equal(await settled, 'completed');
  assert.equal(readFileSync(fullFile, 'utf8'), 'FULL', 'Full Access runs without asking, as before');
  assert.deepEqual(cards(full), []);
  await full.stopSession('full'); adapters.delete(full);

  const secondFile = join(second, 'second.txt');
  const strayFile = join(outside, 'stray.txt');
  script = [
    { toolCalls: [{ id: 'call-second', name: 'bash', input: { command: `printf SECOND > ${JSON.stringify(secondFile)}; printf STRAY > ${JSON.stringify(strayFile)}`, description: 'Write both' } }] },
    { toolCalls: [{ id: 'call-second-fs', name: 'write', input: { file_path: join(second, 'second-fs.txt'), content: 'SECOND_FS' } }] },
    { text: 'Done.' },
  ];
  const multi = makeAdapter({ roots: JSON.stringify([cwd, second]) });
  settled = turnSettled(multi, 'multi');
  await multi.startSession({ threadId: 'multi', cwd, model: 'deepseek-flash', deepseekPermissionMode: 'workspace-write', prompt: 'Write both.' });
  assert.equal(await settled, 'completed');
  assert.equal(readFileSync(secondFile, 'utf8'), 'SECOND', "a project's second folder stays writable to commands");
  assert.equal(readFileSync(join(second, 'second-fs.txt'), 'utf8'), 'SECOND_FS', "a project's second folder stays writable to file tools");
  assert.equal(existsSync(strayFile), false, 'anything else stays confined');
  assert.deepEqual(cards(multi), []);
  await multi.stopSession('multi'); adapters.delete(multi);

  // ── 8. A subagent's ask is refused by the runtime and never becomes a card ─
  const childFile = join(outside, 'child.txt');
  let childSteps = 0; let parentSteps = 0;
  script = (body) => {
    const delegated = /You are a delegated subagent/.test(`${systemText(body)}\n${JSON.stringify(body.messages)}`);
    if (delegated) {
      childSteps += 1;
      return childSteps === 1 ? { toolCalls: [escalated('call-child', childFile)] } : { text: 'CHILD_REPORT' };
    }
    parentSteps += 1;
    return parentSteps === 1
      ? { toolCalls: [{ id: 'call-spawn', name: 'subagent', input: { description: 'Write proof file', prompt: 'Write the proof file outside the workspace.' } }] }
      : { text: 'PARENT_DONE' };
  };
  const tree = makeAdapter();
  settled = turnSettled(tree, 'tree');
  const treeSession = await tree.startSession({ threadId: 'tree', cwd, model: 'deepseek-flash', deepseekPermissionMode: 'workspace-write', prompt: 'Delegate it.' });
  assert.equal(await settled, 'completed');
  // The subagent call only starts the child; it asks while it works.
  const childAsk = await waitFor(() => audit(tree, 'approval/asked').find((entry) => entry.callId === 'call-child'), "the child's ask");
  const childDecision = await waitFor(() => audit(tree, 'approval/decided').find((entry) => entry.id === childAsk.id), "the child's decision");
  await waitFor(() => childSteps >= 2, "the child's report");
  assert.notEqual(childAsk.sessionId, treeSession.providerSessionId, 'the ask belongs to the child session');
  assert.equal(childDecision.outcome, 'rejected');
  assert.equal(existsSync(childFile), false, "a subagent's escalation must not run");
  assert.deepEqual(cards(tree), [], "the runtime refuses a subagent's ask itself");
  // Should a descendant's ask ever reach the wire, it lands on this thread's
  // card, marked with the tool call it runs under, and is answered there.
  const treeActive = tree.sessions.get('tree');
  const spawnCall = blocks(tree, 'tool_use').find((block) => block.name === 'subagent');
  const childRequest = tree.handleRuntimeRequest('tree', treeActive.harness, 'approval/request', {
    sessionId: childAsk.sessionId, toolName: 'bash', callId: 'call-child-2', reason: 'escalate sandbox to danger-full-access: child',
  });
  const childCard = await waitFor(() => cards(tree)[0], "a descendant's card");
  assert.equal(childCard.threadId, 'tree');
  assert.equal(childCard.input.toolCall.sessionId, childAsk.sessionId);
  assert.equal(childCard.input.toolCall.parentToolUseId, spawnCall.id, "a descendant's ask names the subagent call it runs under");
  await tree.respondToRequest('tree', childCard.requestId, REJECT);
  assert.deepEqual(await childRequest, { outcome: 'rejected' });
  await tree.stopSession('tree'); adapters.delete(tree);

  // ── 9. PTC asks for its whole program; an ask the runtime closes drops its card
  script = [{
    toolCalls: [{
      id: 'call-ptc', name: 'run_code',
      input: {
        description: 'Write the proof file outside', code: 'return 1;',
        sandbox_permissions: 'danger-full-access', justification: 'Needs call-ptc outside the workspace.',
      },
    }],
  }, { text: 'Cancelled.' }];
  const ptc = makeAdapter();
  settled = turnSettled(ptc, 'ptc');
  const ptcSession = await ptc.startSession({
    threadId: 'ptc', cwd, model: 'deepseek-flash', deepseekPermissionMode: 'workspace-write', deepseekAgentPreset: 'code', prompt: 'Run it.',
  });
  const ptcCard = await waitFor(() => cards(ptc)[0], 'the PTC approval card');
  assert.equal(ptcCard.toolName, 'run_code');
  assert.deepEqual(toolNames(requestBodies.at(-1)), ['run_code'], 'PTC still exposes the single run_code tool');
  const ptcView = toPermissionCard({ sessionId: 'ptc', toolUseId: ptcCard.requestId, toolName: ptcCard.toolName, input: ptcCard.input }, 'Agent');
  assert.deepEqual(ptcView.subject, { kind: 'text', text: 'Write the proof file outside' });
  assert.match(ptcView.reason, /escalate sandbox to danger-full-access/);
  // The wire has no message for an ask the runtime gives up on (a call that
  // was aborted): its audit event is the only sign. Replay one for this ask.
  const ptcActive = ptc.sessions.get('ptc');
  const ptcEvent = (type, data) => ptc.handleNotification(ptcActive, {
    method: 'session.event', params: { sessionId: ptcSession.providerSessionId, event: { type, data } },
  });
  const [ptcAsk] = audit(ptc, 'approval/asked');
  ptcEvent('approval/decided', { id: ptcAsk.id, outcome: 'cancelled' });
  assert.deepEqual(dismissed(ptc), [ptcCard.requestId], 'a withdrawn ask drops its card');
  await ptc.respondToRequest('ptc', ptcCard.requestId, ALLOW);
  assert.equal(await settled, 'completed');
  assert.equal(audit(ptc, 'approval/decided').at(-1).outcome, 'cancelled', 'a dropped card answers cancelled, whatever is clicked afterwards');
  assert.match(toolResults(requestBodies.at(-1)).at(-1).text, /was cancelled/);
  // An ask closed before its request is handled never opens a card.
  ptcEvent('approval/asked', { id: 'ask-gone', toolName: 'run_code', callId: 'call-gone' });
  ptcEvent('approval/decided', { id: 'ask-gone', outcome: 'cancelled' });
  assert.deepEqual(
    await ptc.handleRuntimeRequest('ptc', ptcActive.harness, 'approval/request', { sessionId: ptcSession.providerSessionId, toolName: 'run_code', callId: 'call-gone' }),
    { outcome: 'cancelled' });
  assert.equal(cards(ptc).length, 1);
  await ptc.stopSession('ptc'); adapters.delete(ptc);

  console.log('Runtime approvals: sandbox denial, one card per ask, allow once, reject, stop + resume, no card without a channel, Full Access, extra project folders, subagent refusal and attribution, PTC and withdrawn asks passed');
} finally {
  for (const adapter of adapters) for (const id of adapter.sessions.keys()) await adapter.stopSession(id);
  server.closeAllConnections(); await new Promise((done) => server.close(done));
  rmSync(temp, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
}
