import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/**
 * Drives MinimaxAcpAdapter end to end against a scripted stand-in for
 * `mcode acp` that reproduces the wire behavior observed on mcode 0.6.12:
 * - each tool_call is followed by empty tool_call_updates while its input
 *   streams, then one update with rawInput and one with rawOutput;
 * - a tool approval names its own `perm_…` id, not the tool call's;
 * - a thinking-only model advertises a plain variant it then rejects;
 * - prompt results carry no usage; tokens live in the session's messages.jsonl;
 * - steering is the `mcode/session/steer` extension;
 * - questions and plan reviews are form elicitations with `<key>__other` fields.
 * With FAKE_MCODE_V08=1 it behaves as observed on mcode 0.8.4 instead:
 * - models are `<provider>/<model>[#<variant>]`, listed with their efforts in
 *   the session's `models`; the old `m:…` spelling is still taken as input;
 * - prompt results carry `usage` and `_meta["minimax-code/turn"]`;
 * - the session's title follows the first reply as a session_info_update;
 * - a `task` call runs a subagent session, listed in
 *   `mcode/session/delegation_update` and read with
 *   `mcode/session/delegation/transcript`;
 * - a replaced model is announced as a chunk of the answer;
 * - session/fork returns a new session.
 */

const dir = mkdtempSync(path.join(tmpdir(), 'minimax-acp-test-'));
const dataDir = path.join(dir, 'data');
const logPath = path.join(dir, 'calls.jsonl');
const fakeAgentPath = path.join(dir, 'mcode');

/** mcode 0.8.3+ ids for the same models, and one that older mcode did not have. */
const NEW_M4 = 'minimax/MiniMax-M4';
const NEW_FLASH = 'minimax/MiniMax-M3.1-Flash';
const NEW_M3 = 'minimax/MiniMax-M3#none-thinking';
const NEW_M3_THINKING = 'minimax/MiniMax-M3#thinking';
const FLASH = 'm:minimax:MiniMax-M3.1-Flash:v:thinking';
const FLASH_PLAIN = 'm:minimax:MiniMax-M3.1-Flash:v:';
const M3 = 'm:minimax:MiniMax-M3:v:';
/** The catalog default, without booting a probe through the fake agent. */
const withDefault = { readDefaultModel: async () => FLASH };

writeFileSync(
  fakeAgentPath,
  `#!/usr/bin/env node
const { appendFileSync, mkdirSync } = require('node:fs');
const path = require('node:path');
const LOG = ${JSON.stringify(logPath)};
const DATA = ${JSON.stringify(dataDir)};
const FAIL_RESUME = process.env.FAKE_MCODE_FAIL_RESUME === '1';
// mcode restores a resumed session's saved model (observed on 0.6.12).
const RESUME_MODEL = process.env.FAKE_MCODE_RESUME_MODEL;
const SLOW_INIT = process.env.FAKE_MCODE_SLOW_INIT === '1';
const NEW_SESSION_ID = process.env.FAKE_MCODE_NEW_SESSION_ID || 'mvs_fresh';
const FAIL_INIT = process.env.FAKE_MCODE_FAIL_INIT === '1';
// Set by an ENDSOON turn: a steer then waits until the turn is over and is rejected.
let slowSteer = false;
let buffer = '';
const pending = new Map();
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n');
const update = (sessionId, payload) => send({ method: 'session/update', params: { sessionId, update: payload } });
const log = (entry) => appendFileSync(LOG, JSON.stringify(entry) + '\\n');
// Flash always thinks (efforts, no plain variant); M3 has no effort select.
const EFFORTS = { ${JSON.stringify(FLASH)}: ['default', 'low', 'high', 'max'] };
const state = { model: ${JSON.stringify(FLASH)}, effort: 'max', permission: 'bypassPermissions', mode: 'default' };
let steerTurn = null;
const config = () => [
  { id: 'permissionMode', category: '_permission', type: 'select', currentValue: state.permission, options: ['default', 'auto', 'bypassPermissions'].map((value) => ({ value, name: value })) },
  { id: 'model', category: 'model', type: 'select', currentValue: state.model, options: [${JSON.stringify(FLASH_PLAIN)}, ${JSON.stringify(FLASH)}, ${JSON.stringify(M3)}].map((value) => ({ value, name: value.split(':')[2] })) },
  ...(EFFORTS[state.model] ? [{ id: 'thinkingEffort', category: 'thought_level', type: 'select', currentValue: state.effort, options: EFFORTS[state.model].map((value) => ({ value, name: value.toUpperCase() })) }] : []),
];
const modes = () => ({ currentModeId: state.mode, availableModes: [{ id: 'default', name: 'Default' }, { id: 'plan', name: 'Plan' }] });
const commands = (sessionId) => update(sessionId, { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'compact', description: 'Shorten the active conversation', input: { hint: '[instructions]' } }] });
const ask = (method, params) => new Promise((resolve) => {
  const id = 'perm-req-' + (pending.size + 1);
  pending.set(id, resolve);
  send({ id, method, params });
});
// mcode keeps the turn's assistant messages (with usage) in messages.jsonl.
// Every request but the last of a call is a tool-use step, as mcode logs them.
function recordUsage(sessionId, usages, lastStopReason = 'stop') {
  const sessionDir = path.join(DATA, 'v2', 'sessions', '2026', '10', '20', '06-21-49-369-session_' + Buffer.from(sessionId).toString('base64url'));
  mkdirSync(sessionDir, { recursive: true });
  usages.forEach((usage, index) => {
    const stopReason = index === usages.length - 1 ? lastStopReason : 'toolUse';
    appendFileSync(path.join(sessionDir, 'messages.jsonl'), JSON.stringify({ message_id: 'm' + Math.random(), message: { role: 'assistant', provider: 'minimax', model: 'MiniMax-M3.1-Flash', timestamp: Date.now(), stopReason, usage } }) + '\\n');
  });
}
function toolCall(sid, id, name, kind, rawInput, rawOutput) {
  update(sid, { sessionUpdate: 'tool_call', toolCallId: id, title: name, name, kind });
  update(sid, { sessionUpdate: 'tool_call_update', toolCallId: id });
  update(sid, { sessionUpdate: 'tool_call_update', toolCallId: id });
  update(sid, { sessionUpdate: 'tool_call_update', toolCallId: id, status: 'in_progress', rawInput });
  update(sid, { sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed', rawInput, rawOutput: { content: [{ type: 'text', text: rawOutput }] }, content: [{ type: 'content', content: { type: 'text', text: 'PREVIEW, NOT OUTPUT' } }] });
}

// ── mcode 0.8.4 ──────────────────────────────────────────────────────────
const V08 = process.env.FAKE_MCODE_V08 === '1';
const V08_EFFORTS = ['default', 'low', 'medium', 'high', 'xhigh', 'max'];
const V08_MODELS = [
  { id: ${JSON.stringify(NEW_M4)}, name: 'M4', model: 'MiniMax-M4', variant: 'thinking', efforts: V08_EFFORTS, mode: 'forced_on' },
  { id: ${JSON.stringify(NEW_FLASH)}, name: 'M3.1-Flash', model: 'MiniMax-M3.1-Flash', variant: 'thinking', efforts: V08_EFFORTS, mode: 'forced_on' },
  { id: ${JSON.stringify(NEW_M3)}, name: 'M3', model: 'MiniMax-M3', variant: '', efforts: [], mode: 'switchable' },
  { id: ${JSON.stringify(NEW_M3_THINKING)}, name: 'M3 · thinking', model: 'MiniMax-M3', variant: 'thinking', efforts: [], mode: 'switchable' },
];
// The old spelling is still taken as input; a thinking-only model's plain variant never was.
const V08_LEGACY = { ${JSON.stringify(M3)}: ${JSON.stringify(NEW_M3)}, 'm:minimax:MiniMax-M3:v:thinking': ${JSON.stringify(NEW_M3_THINKING)}, ${JSON.stringify(FLASH)}: ${JSON.stringify(NEW_FLASH)} };
// The person's own model is M4, last used at xhigh.
const v08 = { model: ${JSON.stringify(NEW_M4)}, effort: 'xhigh', permission: 'bypassPermissions', mode: 'default' };
const v08Entry = () => V08_MODELS.find((entry) => entry.id === v08.model);
const v08Models = () => ({
  currentModelId: v08.model,
  availableModels: V08_MODELS.map((entry) => ({
    modelId: entry.id,
    name: entry.name,
    _meta: { 'minimax-code/model': { providerId: 'minimax', modelId: entry.model, variant: entry.variant, thinking: { mode: entry.mode, ...(entry.efforts.length ? { defaultEffort: 'default', effortOptions: entry.efforts } : {}) } } },
  })),
});
const v08Config = () => [
  { id: 'permissionMode', category: '_permission', type: 'select', currentValue: v08.permission, options: ['default', 'auto', 'bypassPermissions'].map((value) => ({ value, name: value })) },
  { id: 'model', category: 'model', type: 'select', currentValue: v08.model, options: V08_MODELS.map((entry) => ({ value: entry.id, name: entry.name })) },
  ...(v08Entry().efforts.length ? [{ id: 'thinkingEffort', category: 'thought_level', type: 'select', currentValue: v08.effort, options: V08_EFFORTS.map((value) => ({ value, name: value })) }] : []),
];
const v08Session = () => ({ modes: { currentModeId: v08.mode, availableModes: [{ id: 'default', name: 'Default' }, { id: 'plan', name: 'Plan' }] }, models: v08Models(), configOptions: v08Config() });
const v08Result = (usage, model = 'MiniMax-M3.1-Flash', incomplete = false) => ({
  stopReason: 'end_turn',
  ...(usage ? { usage: { totalTokens: usage.input + usage.output + (usage.cacheRead || 0), inputTokens: usage.input, outputTokens: usage.output, ...(usage.cacheRead ? { cachedReadTokens: usage.cacheRead } : {}) } } : {}),
  _meta: { 'minimax-code/turn': { turnId: 'turn-v08', model: { providerId: 'minimax', modelId: model, variant: 'thinking' }, durationMs: 5, usageIncomplete: incomplete } },
});
const transcripts = {};
const delegation = (sid, members) => send({ method: 'mcode/session/delegation_update', params: { sessionId: sid, snapshot: { schemaVersion: 1, rootSessionId: sid, members } } });
async function handleV08(id, method, params) {
  if (method === 'initialize') {
    send({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, promptCapabilities: { image: true }, sessionCapabilities: { list: {}, fork: {}, resume: {}, close: {} } }, agentInfo: { name: 'minimax-code', version: '0.8.4' }, _meta: { 'minimax-code/extensions': { version: 1, methods: ['mcode/session/steer', 'mcode/session/delegation/get', 'mcode/session/delegation/transcript'], notifications: ['mcode/session/delegation_update'] } } } });
  } else if (method === 'session/new') {
    commands(NEW_SESSION_ID);
    send({ id, result: { sessionId: NEW_SESSION_ID, ...v08Session() } });
  } else if (method === 'session/resume') {
    send({ id, result: v08Session() });
  } else if (method === 'session/fork') {
    send({ id, result: { sessionId: 'mvs_fork_of_' + params.sessionId, ...v08Session() } });
  } else if (method === 'session/set_config_option' && params.configId === 'model') {
    const next = V08_MODELS.find((entry) => entry.id === params.value)?.id || V08_LEGACY[params.value];
    if (!next) {
      send({ id, error: { code: -32602, message: 'Invalid params: Model selection is not advertised.' } });
      return true;
    }
    v08.model = next;
    v08.effort = next === ${JSON.stringify(NEW_M4)} ? 'xhigh' : 'default';
    send({ id, result: { configOptions: v08Config() } });
  } else if (method === 'session/set_config_option') {
    if (params.configId === 'thinkingEffort') v08.effort = params.value;
    if (params.configId === 'permissionMode') v08.permission = params.value;
    send({ id, result: { configOptions: v08Config() } });
  } else if (method === 'mcode/session/delegation/transcript') {
    send({ id, result: { targetSessionId: params.targetSessionId, updates: transcripts[params.targetSessionId] || [], hasMore: false } });
  } else if (method === 'session/prompt' && String(params.prompt?.[0]?.text).startsWith('DELEGATE')) {
    const sid = params.sessionId;
    const child = 'mvs_child_' + sid;
    const rawInput = { description: 'List files', prompt: 'List the files here.', agent_name: 'explore' };
    const member = { sessionId: child, parentSessionId: sid, agentName: 'explore', task: 'List files', status: 'running', createdAtMs: Date.now(), updatedAtMs: Date.now() };
    update(sid, { sessionUpdate: 'tool_call', toolCallId: 'call_task', title: 'task', name: 'task', kind: 'other' });
    update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 'call_task', status: 'in_progress', rawInput });
    transcripts[child] = [
      { sessionUpdate: 'user_message_chunk', messageId: 'u1', content: { type: 'text', text: 'List the files here.' } },
      { sessionUpdate: 'agent_thought_chunk', messageId: 'a1', content: { type: 'text', text: 'Glob first.' } },
      { sessionUpdate: 'agent_message_chunk', messageId: 'a1', content: { type: 'text', text: 'Looking.' } },
      { sessionUpdate: 'tool_call', toolCallId: 'call_glob', title: 'glob', name: 'glob', kind: 'other', status: 'completed', rawInput: { pattern: '*' }, rawOutput: { content: [{ type: 'text', text: 'a.txt' }] } },
    ];
    delegation(sid, [member]);
    // mcode resends the list unchanged.
    delegation(sid, [member]);
    await new Promise((resolve) => setTimeout(resolve, 250));
    transcripts[child].push({ sessionUpdate: 'agent_message_chunk', messageId: 'a2', content: { type: 'text', text: 'One file.' } });
    recordUsage(child, [{ input: 300, output: 30, cacheRead: 0, cacheWrite: 0, totalTokens: 330, cost: { total: 0 } }]);
    delegation(sid, [{ ...member, status: 'completed' }]);
    update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 'call_task', status: 'completed', rawInput, rawOutput: { content: [{ type: 'text', text: 'One file.' }], details: { sub_session_id: child } } });
    update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'It found one file.' } });
    recordUsage(sid, [{ input: 100, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 110, cost: { total: 0 } }]);
    send({ id, result: v08Result({ input: 100, output: 10 }) });
  } else if (method === 'session/prompt' && String(params.prompt?.[0]?.text).startsWith('REPLACED')) {
    const sid = params.sessionId;
    update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Model replacement: requested minimax/MiniMax-M4, served by minimax/MiniMax-M3.1-Flash (fallback: capacity).' } });
    update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Answer.' } });
    recordUsage(sid, [{ input: 20, output: 2, cacheRead: 0, cacheWrite: 0, totalTokens: 22, cost: { total: 0 } }]);
    send({ id, result: v08Result({ input: 20, output: 2 }) });
  } else if (method === 'session/prompt' && String(params.prompt?.[0]?.text).startsWith('PLANLATE')) {
    // 0.8.4 asks for the review first and sends the plan right after; here no plan_removed follows.
    const sid = params.sessionId;
    const review = ask('elicitation/create', {
      mode: 'form',
      sessionId: sid,
      message: 'Review implementation plan',
      requestedSchema: { type: 'object', properties: { 'plan-review': { type: 'string', title: 'Approve this plan and start implementation?', oneOf: [{ const: 'approve', title: 'Approve' }] }, 'plan-review__other': { type: 'string', title: 'Approve this plan and start implementation? — Other' } } },
    });
    update(sid, { sessionUpdate: 'plan_update', plan: { type: 'markdown', planId: 'plan-late', content: '# Late plan' } });
    log({ method: 'elicitation_response', params: await review });
    recordUsage(sid, [{ input: 5, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 6, cost: { total: 0 } }]);
    send({ id, result: v08Result({ input: 5, output: 1 }) });
  } else if (method === 'session/prompt' && String(params.prompt?.[0]?.text).startsWith('ASKPLAIN')) {
    const sid = params.sessionId;
    const reply = await ask('elicitation/create', { mode: 'form', sessionId: sid, message: '', requestedSchema: { type: 'object', properties: { pick: { type: 'string', title: 'Pick one', oneOf: [{ const: 'a', title: 'A' }] } } } });
    log({ method: 'elicitation_response', params: reply });
    recordUsage(sid, [{ input: 5, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 6, cost: { total: 0 } }]);
    send({ id, result: v08Result({ input: 5, output: 1 }) });
  } else if (method === 'session/prompt' && String(params.prompt?.[0]?.text).startsWith('NOLOG')) {
    // The response reports the turn; its log line never lands.
    send({ id, result: v08Result({ input: 1000, output: 100, cacheRead: 5000 }) });
  } else if (method === 'session/prompt' && String(params.prompt?.[0]?.text).startsWith('TRAIL')) {
    // The log holds the turn's first request only when the response is read.
    recordUsage(params.sessionId, [{ input: 600, output: 60, cacheRead: 0, cacheWrite: 0, totalTokens: 660, cost: { total: 0 } }], 'toolUse');
    send({ id, result: v08Result({ input: 1000, output: 100 }) });
  } else if (method === 'session/prompt' && String(params.prompt?.[0]?.text).startsWith('INCOMPLETE')) {
    // mcode marks its own figures incomplete: the log is the source.
    recordUsage(params.sessionId, [{ input: 70, output: 7, cacheRead: 0, cacheWrite: 0, totalTokens: 77, cost: { total: 0 } }]);
    send({ id, result: v08Result({ input: 1, output: 1 }, 'MiniMax-M3.1-Flash', true) });
  } else if (method === 'session/prompt') {
    const sid = params.sessionId;
    // A member from an earlier run of this session, listed again with every turn.
    if (sid === 'mvs_with_history') delegation(sid, [{ sessionId: 'mvs_old_child', parentSessionId: sid, agentName: 'explore', task: 'Earlier work', status: 'completed', createdAtMs: 1000, updatedAtMs: 2000 }]);
    update(sid, { sessionUpdate: 'session_info_update', updatedAt: new Date().toISOString() });
    update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'OK' } });
    recordUsage(sid, [{ input: 21727, output: 3, cacheRead: 0, cacheWrite: 0, totalTokens: 21730, cost: { total: 0 } }]);
    send({ id, result: v08Result({ input: 21727, output: 3 }) });
    // The title follows the response.
    setTimeout(() => update(sid, { sessionUpdate: 'session_info_update', title: 'Reply with exactly OK', updatedAt: new Date().toISOString() }), 60);
  } else {
    return false;
  }
  return true;
}

async function handle(message) {
  if (message.id !== undefined && !message.method) {
    const resolve = pending.get(message.id);
    pending.delete(message.id);
    resolve?.(message.result);
    return;
  }
  const { id, method, params } = message;
  log({ method, params });
  if (V08 && (await handleV08(id, method, params))) return;
  if (method === 'initialize') {
    if (SLOW_INIT) await new Promise((resolve) => setTimeout(resolve, 1500));
    if (FAIL_INIT) {
      send({ id, error: { code: -32000, message: 'Run \`mcode login\` and try again.' } });
      return;
    }
    send({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, promptCapabilities: { image: true }, sessionCapabilities: { resume: {}, close: {} } }, agentInfo: { name: 'minimax-code', version: '0.6.12' } } });
  } else if (method === 'session/new') {
    commands(NEW_SESSION_ID);
    send({ id, result: { sessionId: NEW_SESSION_ID, modes: modes(), configOptions: config() } });
  } else if (method === 'session/resume') {
    if (FAIL_RESUME) {
      send({ id, error: { code: -32002, message: 'Session not found' } });
      return;
    }
    if (RESUME_MODEL) state.model = RESUME_MODEL;
    commands(params.sessionId);
    update(params.sessionId, { sessionUpdate: 'usage_update', used: 4321, size: 512000 });
    send({ id, result: { modes: modes(), configOptions: config() } });
  } else if (method === 'session/set_mode') {
    state.mode = params.modeId;
    send({ id, result: { _meta: { 'minimax-code/transition': 'next_prompt' } } });
  } else if (method === 'session/set_config_option') {
    if (params.configId === 'model') {
      if (![${JSON.stringify(FLASH_PLAIN)}, ${JSON.stringify(FLASH)}, ${JSON.stringify(M3)}].includes(params.value)) {
        send({ id, error: { code: -32602, message: 'Invalid params: Model selection is not advertised.' } });
        return;
      }
      if (params.value === ${JSON.stringify(FLASH_PLAIN)}) {
        send({ id, error: { code: -32603, message: 'Internal error', data: { details: 'Invalid model reasoning' } } });
        return;
      }
      state.model = params.value;
      state.effort = EFFORTS[params.value] ? 'default' : undefined;
    } else if (params.configId === 'thinkingEffort') {
      state.effort = params.value;
    } else if (params.configId === 'permissionMode') {
      state.permission = params.value;
    }
    send({ id, result: { configOptions: config() } });
  } else if (method === 'mcode/session/steer' && slowSteer) {
    slowSteer = false;
    await new Promise((resolve) => setTimeout(resolve, 400));
    send({ id, error: { code: -32602, message: 'The active ACP prompt Turn changed before steering was admitted.' } });
  } else if (method === 'mcode/session/steer') {
    if (!steerTurn) {
      send({ id, error: { code: -32602, message: 'Steering requires an admitted, active ACP prompt Turn for this Session.' } });
      return;
    }
    send({ id, result: { turnId: 'turn-1', mode: 'steered' } });
    steerTurn();
  } else if (method === 'session/prompt' && String(params.prompt?.[0]?.text).startsWith('PAUSE')) {
    // Long enough for a follow-up send to queue behind this turn.
    await new Promise((resolve) => setTimeout(resolve, 400));
    recordUsage(params.sessionId, [{ input: 100, output: 1, totalTokens: 101, cost: { total: 0 } }]);
    send({ id, result: { stopReason: 'end_turn' } });
  } else if (method === 'session/prompt' && String(params.prompt?.[0]?.text).startsWith('EXIT')) {
    recordUsage(params.sessionId, [{ input: 5, output: 1, totalTokens: 6, cost: { total: 0 } }]);
    send({ id, result: { stopReason: 'end_turn' } });
    // mcode dies between turns (crash, update, OOM).
    setTimeout(() => process.exit(0), 50);
  } else if (method === 'session/prompt' && String(params.prompt?.[0]?.text).startsWith('HANG')) {
    // One request done and logged, then the turn runs until stopped.
    recordUsage(params.sessionId, [{ input: 70, output: 7, totalTokens: 77, cost: { total: 0 } }], 'toolUse');
  } else if (method === 'session/prompt' && String(params.prompt?.[0]?.text).startsWith('FAILSLOW')) {
    await new Promise((resolve) => setTimeout(resolve, 300));
    recordUsage(params.sessionId, [{ input: 40, output: 4, totalTokens: 44, cost: { total: 0 } }]);
    send({ id, error: { code: -32603, message: 'Internal error', data: { details: 'model call failed' } } });
  } else if (method === 'session/prompt' && String(params.prompt?.[0]?.text).startsWith('LATEONLY')) {
    // The turn's only request is logged after the response.
    send({ id, result: { stopReason: 'end_turn' } });
    setTimeout(() => recordUsage(params.sessionId, [{ input: 2000, output: 20, totalTokens: 2020, cost: { total: 0 } }]), 300);
  } else if (method === 'session/prompt' && String(params.prompt?.[0]?.text).startsWith('ENDSOON')) {
    slowSteer = true;
    await new Promise((resolve) => setTimeout(resolve, 200));
    recordUsage(params.sessionId, [{ input: 50, output: 1, totalTokens: 51, cost: { total: 0 } }]);
    send({ id, result: { stopReason: 'end_turn' } });
  } else if (method === 'session/prompt' && String(params.prompt?.[0]?.text).startsWith('LATE')) {
    // The final request's log line lands after the prompt response.
    recordUsage(params.sessionId, [{ input: 1000, output: 10, totalTokens: 1010, cost: { total: 0 } }], 'toolUse');
    send({ id, result: { stopReason: 'end_turn' } });
    setTimeout(() => recordUsage(params.sessionId, [{ input: 2000, output: 20, totalTokens: 2020, cost: { total: 0 } }]), 300);
  } else if (method === 'session/prompt' && String(params.prompt?.[0]?.text).startsWith('SLOW')) {
    await new Promise((resolve) => { steerTurn = resolve; });
    steerTurn = null;
    update(params.sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Steered.' } });
    recordUsage(params.sessionId, [{ input: 10, output: 2, cacheRead: 0, cacheWrite: 0, totalTokens: 12, cost: { total: 0 } }]);
    send({ id, result: { stopReason: 'end_turn' } });
  } else if (method === 'session/prompt' && String(params.prompt?.[0]?.text).startsWith('ASK')) {
    const reply = await ask('elicitation/create', {
      mode: 'form',
      sessionId: params.sessionId,
      message: 'MiniMax Code needs your input',
      requestedSchema: {
        type: 'object',
        properties: {
          lang: { type: 'string', title: 'Which language?', oneOf: [{ const: 'opt-ts', title: 'TypeScript', description: 'Typed' }, { const: 'opt-py', title: 'Python' }] },
          lang__other: { type: 'string', title: 'Which language? — Other' },
          tools: { type: 'array', title: 'Which tools?', items: { anyOf: [{ const: 'opt-a', title: 'Lint' }, { const: 'opt-b', title: 'Test' }] } },
        },
      },
    });
    log({ method: 'elicitation_response', params: reply });
    send({ id, result: { stopReason: 'end_turn' } });
  } else if (method === 'session/prompt' && String(params.prompt?.[0]?.text).startsWith('PLAN')) {
    update(params.sessionId, { sessionUpdate: 'plan_update', plan: { type: 'markdown', planId: 'plan-1', content: '# Plan\\n\\n1. Do it' } });
    const reply = await ask('elicitation/create', {
      mode: 'form',
      sessionId: params.sessionId,
      message: 'Review the plan',
      requestedSchema: { type: 'object', properties: { decision: { type: 'string', title: 'Start implementing?', oneOf: [{ const: 'approve', title: 'Approve' }, { const: 'revise', title: 'Keep planning' }] } } },
    });
    log({ method: 'elicitation_response', params: reply });
    update(params.sessionId, { sessionUpdate: 'plan_removed', planId: 'plan-1' });
    send({ id, result: { stopReason: 'end_turn' } });
  } else if (method === 'session/prompt') {
    const sid = params.sessionId;
    update(sid, { sessionUpdate: 'session_info_update', updatedAt: new Date().toISOString() });
    update(sid, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'thinking' } });
    update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Writing it.' } });
    toolCall(sid, 'call_write', 'write', 'edit', { path: '/w/hello.txt', content: 'hi\\n' }, 'Successfully wrote 3 bytes');
    toolCall(sid, 'call_edit', 'edit', 'edit', { path: '/w/hello.txt', edits: [{ oldText: 'hi', newText: 'hello' }] }, 'Applied 1 edit');
    update(sid, { sessionUpdate: 'tool_call', toolCallId: 'call_bash', title: 'bash', name: 'bash', kind: 'execute' });
    update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 'call_bash' });
    update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 'call_bash', status: 'in_progress', rawInput: { command: 'rm -f hello.txt', description: 'Remove hello.txt' } });
    const decision = await ask('session/request_permission', {
      sessionId: sid,
      toolCall: { toolCallId: 'perm_abc', title: 'Remove hello.txt', name: 'bash', kind: 'execute', status: 'pending', rawInput: { command: 'rm -f hello.txt', description: 'Remove hello.txt' } },
      options: [
        { optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' },
        { optionId: 'allow-always', name: 'Always allow', kind: 'allow_always' },
        { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
      ],
    });
    log({ method: 'permission_response', params: decision });
    update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 'call_bash', status: 'completed', rawInput: { command: 'rm -f hello.txt' }, rawOutput: { content: [{ type: 'text', text: 'removed' }] } });
    update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: ' Done.' } });
    recordUsage(sid, [
      { input: 16428, output: 65, cacheRead: 256, cacheWrite: 0, totalTokens: 16749, cost: { total: 0 } },
      { input: 134, output: 42, cacheRead: 16640, cacheWrite: 10, totalTokens: 16826, cost: { total: 0 } },
    ]);
    update(sid, { sessionUpdate: 'usage_update', used: 16863, size: 512000, cost: { amount: 0, currency: 'USD' } });
    send({ id, result: { stopReason: 'end_turn' } });
  } else if (method === 'session/close') {
    send({ id, result: {} });
  } else {
    send({ id, error: { code: -32601, message: 'unknown ' + method } });
  }
}

process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf('\\n')) >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (line) void handle(JSON.parse(line));
  }
});
`
);
chmodSync(fakeAgentPath, 0o755);
process.env.MINIMAX_CLI_PATH = fakeAgentPath;
process.env.MINIMAX_DATA_DIR = dataDir;
mkdirSync(dataDir, { recursive: true });

type Event = { type: string; [key: string]: unknown };
type Block = Record<string, unknown>;

function readCalls(): Array<{ method: string; params: Record<string, unknown> }> {
  try {
    return readFileSync(logPath, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
  } catch {
    return [];
  }
}

function resetCalls(): void {
  writeFileSync(logPath, '');
}

function withTimeout<T>(promise: Promise<T>, label: string, ms = 10_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

function contentBlocks(events: Event[], type: string): Block[] {
  return events
    .filter((event) => event.type === 'message')
    .flatMap((event) => (((event.message as { message?: { content?: Block[] } }).message?.content) || []))
    .filter((block) => block.type === type);
}

function messagesOf(events: Event[]): Array<Record<string, unknown>> {
  return events.filter((event) => event.type === 'message').map((event) => event.message as Record<string, unknown>);
}

async function main(): Promise<void> {
  const adapterModule = await import('../../src/electron/libs/provider/minimax-acp-adapter');
  const cli = await import('../../src/electron/libs/minimax-cli');
  const questionAnswers = await import('../../src/shared/question-answers');
  const { MinimaxAcpAdapter } = adapterModule;

  // ── Pure helpers ───────────────────────────────────────────────────────────
  {
    assert.deepEqual(
      adapterModule.minimaxToolInput('Edit', { path: '/a.ts', edits: [{ oldText: 'x', newText: 'y' }] }),
      { path: '/a.ts', file_path: '/a.ts', edits: [{ oldText: 'x', newText: 'y' }], old_string: 'x', new_string: 'y' }
    );
    const twoEdits = adapterModule.minimaxToolInput('Edit', { path: '/a.ts', edits: [{ oldText: 'a', newText: 'b' }, { oldText: 'c', newText: 'd' }] });
    assert.equal(twoEdits.old_string, undefined, 'a multi-replacement edit keeps edits[] (the diff card reads it)');
    assert.equal(adapterModule.minimaxToolName({ name: 'todowrite' }), 'TodoWrite');
    assert.equal(adapterModule.minimaxToolName({ name: 'some_mcp_tool', kind: 'other' }), 'some_mcp_tool');
    assert.equal(adapterModule.minimaxToolName({ kind: 'execute' }), 'Bash');

    const usage = adapterModule.sumMinimaxTurnUsage(
      [
        JSON.stringify({ message: { role: 'assistant', timestamp: 100, usage: { input: 1, output: 1, totalTokens: 2 } } }),
        JSON.stringify({ message: { role: 'user', timestamp: 300 } }),
        JSON.stringify({ message: { role: 'assistant', timestamp: 300, provider: 'minimax', model: 'MiniMax-M3', usage: { input: 10, output: 5, cacheRead: 20, cacheWrite: 1, totalTokens: 36, cost: { total: 0.25 } } } }),
        JSON.stringify({ message: { role: 'assistant', timestamp: 400, provider: 'minimax', model: 'MiniMax-M3', usage: { input: 1000, output: 100, cacheRead: 0, cacheWrite: 0, totalTokens: 1100, cost: { total: 0 } } } }),
        JSON.stringify({ message: { role: 'assistant', timestamp: 500, provider: 'my-relay', model: 'MiniMax-M3', usage: { input: 1000, output: 100, totalTokens: 1100, cost: { total: 0 } } } }),
        'not json',
      ].join('\n'),
      200
    );
    assert.deepEqual(
      { ...usage, cost: undefined },
      { inputTokens: 2010, outputTokens: 205, cacheReadTokens: 20, cacheWriteTokens: 1, totalTokens: 2236, cost: undefined, model: 'MiniMax-M3', settled: true },
      'only messages of this turn count'
    );
    assert.equal(usage?.cost.reportedUsd, 0.25, 'a positive mcode cost is kept as reported');
    assert.ok(Math.abs((usage?.cost.estimatedUsd ?? 0) - (1000 * 0.3 + 100 * 1.2) / 1e6) < 1e-12, 'a zero cost is estimated at list price');
    assert.equal(usage?.cost.unpricedCount, 1, 'a custom provider is never priced as MiniMax');
    assert.equal(adapterModule.sumMinimaxTurnUsage('', 0), null);

    assert.deepEqual(cli.parseMinimaxThinkingEfforts([{ id: 'thinkingEffort', category: 'thought_level', currentValue: 'max', options: [{ value: 'low', name: 'Low' }, { value: 'max', name: 'Max' }] }]), {
      levels: [{ id: 'low', label: 'Low' }, { id: 'max', label: 'Max' }],
      defaultLevel: 'max',
    });
    assert.deepEqual(cli.parseMinimaxThinkingEfforts([{ id: 'model', options: [] }]), { levels: [], defaultLevel: null });

    // Option labels may contain commas: shown as mcode sends them.
    const commaQuestion = adapterModule.parseMinimaxElicitation({
      mode: 'form',
      message: 'MiniMax Code needs your input',
      requestedSchema: {
        type: 'object',
        properties: {
          pick: { type: 'array', title: 'Pick', items: { anyOf: [{ const: 'ab', title: 'A, B' }, { const: 'c', title: 'C' }] } },
          pick__other: { type: 'string', title: 'Pick — Other' },
        },
      },
    });
    assert.ok(commaQuestion);
    const labels = commaQuestion.questions[0].options.map((option) => option.label);
    assert.deepEqual(labels, ['A, B', 'C'], 'labels keep their commas');
    // The card's structured answers: exact labels and the Other text, apart.
    assert.deepEqual(
      adapterModule.buildMinimaxElicitationContent(
        commaQuestion,
        { Pick: 'A, B,C,also, this' },
        { Pick: { selected: ['A, B', 'C'], other: 'also, this' } }
      ),
      { pick: ['ab', 'c'], pick__other: 'also, this' }
    );
    // Callers with only the comma-joined string (phone, Feishu): whole labels
    // are matched first, so a comma inside one does not split it.
    assert.deepEqual(
      adapterModule.buildMinimaxElicitationContent(commaQuestion, { Pick: 'A, B,C,also, this' }),
      { pick: ['ab', 'c'], pick__other: 'also, this' }
    );
    assert.deepEqual(questionAnswers.splitJoinedAnswer('C,A, B', ['A, B', 'C']), { selected: ['C', 'A, B'], other: '' });
    assert.deepEqual(questionAnswers.splitJoinedAnswer('A, Bx', ['A, B', 'C']), { selected: [], other: 'A, Bx' }, 'a label must end at a comma');
    assert.deepEqual(questionAnswers.splitJoinedAnswer('', ['A, B']), { selected: [], other: '' });
  }

  // ── New session + one turn ────────────────────────────────────────────────
  const adapter = new MinimaxAcpAdapter(withDefault);
  const events: Event[] = [];
  let answer: (event: Event) => void = () => {};
  adapter.events.on('event', (event: Event) => {
    events.push(event);
    if (event.type === 'permission_request') answer(event);
  });

  {
    resetCalls();
    const session = await adapter.startSession({
      threadId: 't1',
      cwd: dir,
      prompt: '',
      model: M3,
      minimaxPermissionMode: 'default',
    } as never);
    assert.equal(session.providerSessionId, 'mvs_fresh');
    assert.equal(session.model, M3, 'start applies the requested model via set_config_option');

    const calls = readCalls();
    assert.deepEqual(
      calls.map((call) => [call.method, call.params.configId ?? call.params.modeId ?? '']),
      [['initialize', ''], ['session/new', ''], ['session/set_config_option', 'model'], ['session/set_config_option', 'permissionMode']],
      'already in the default mode: no set_mode; M3 has no effort select'
    );
    assert.deepEqual(
      calls[0].params.clientCapabilities,
      { elicitation: { form: {} }, plan: {}, _meta: { 'minimax-code/extensions': true } },
      "no fs/terminal; forms for questions; plan markdown; mcode's extension notifications"
    );
    assert.equal((calls[0].params.clientInfo as { name: string }).name, 'aegis');
    assert.notEqual((calls[0].params.clientInfo as { version: string }).version, '0.0.32', "the client version is the app's, not a constant");
    const mcpServers = calls[1].params.mcpServers as Array<{ type: string; name: string }>;
    assert.equal(mcpServers[0]?.name, 'aegis-sessions', 'chat sessions get the Aegis session MCP server');
    assert.equal(mcpServers[0]?.type, 'http');
    assert.equal(
      events.filter((event) => event.type === 'message' && (event.message as { subtype?: string }).subtype === 'available_commands_update').length,
      1,
      'startup command list is emitted once, after binding'
    );

    events.length = 0;
    resetCalls();
    answer = (event) => void adapter.respondToRequest('t1', event.requestId as string, { behavior: 'allow', updatedInput: {} });
    await withTimeout(adapter.sendTurn({ threadId: 't1', prompt: 'go', model: M3, minimaxPermissionMode: 'default' } as never), 'turn with a permission request');

    assert.deepEqual(readCalls().map((call) => call.method), ['session/prompt', 'permission_response'], 'unchanged config is not re-sent');
    assert.deepEqual(readCalls()[1].params, { outcome: { outcome: 'selected', optionId: 'allow-once' } });

    const toolUses = contentBlocks(events, 'tool_use');
    const lastInput = (id: string) => toolUses.filter((block) => block.id === id).at(-1)?.input as Record<string, unknown>;
    assert.equal(toolUses.filter((block) => block.id === 'call_write').length, 2, 'empty input-streaming updates are dropped; the rawInput update re-emits once');
    assert.equal(toolUses.find((block) => block.id === 'call_write')?.name, 'Write');
    assert.equal(lastInput('call_write').file_path, '/w/hello.txt');
    assert.equal(lastInput('call_edit').old_string, 'hi');
    assert.equal(lastInput('call_edit').new_string, 'hello');
    assert.equal(toolUses.find((block) => block.id === 'call_bash')?.name, 'Bash');

    const results = contentBlocks(events, 'tool_result');
    assert.deepEqual(
      results.map((block) => [block.tool_use_id, block.content]),
      [['call_write', 'Successfully wrote 3 bytes'], ['call_edit', 'Applied 1 edit'], ['call_bash', 'removed']],
      'results come from rawOutput, not the content preview'
    );

    const permission = events.find((event) => event.type === 'permission_request');
    const permissionInput = permission?.input as { provider: string; title: string; question: string; toolName: string; toolCall: { rawInput: { command: string } } };
    assert.equal(permissionInput.provider, 'minimax');
    assert.equal(permissionInput.toolName, 'Bash', 'the perm_ request is self-contained: its name, not a tool-call lookup');
    assert.equal(permissionInput.question, 'rm -f hello.txt');
    assert.equal(permissionInput.title, 'Remove hello.txt');

    const messages = messagesOf(events);
    const context = messages.find((message) => message.subtype === 'token_usage') as { provider: string; usage: { totalTokens: number; contextWindow: number } } | undefined;
    assert.equal(context?.provider, 'minimax');
    assert.equal(context?.usage.totalTokens, 16863);
    assert.equal(context?.usage.contextWindow, 512000);

    const texts = contentBlocks(events, 'text').map((block) => block.text);
    assert.deepEqual(texts, ['Writing it.', ' Done.'], 'a tool call closes the narration block');
    assert.deepEqual(contentBlocks(events, 'thinking').map((block) => block.thinking), ['thinking']);

    const result = messages.find((message) => message.type === 'result') as
      | { subtype: string; total_cost_usd: number; costSource: string; usage: Record<string, number> }
      | undefined;
    assert.equal(result?.subtype, 'success');
    assert.deepEqual(
      result?.usage,
      { input_tokens: 16562, output_tokens: 107, cache_read_input_tokens: 16896, cache_creation_input_tokens: 10, total_tokens: 33575 },
      'per-turn usage sums every assistant message in messages.jsonl'
    );
    const flashUsd = (16428 * 0.15 + 256 * 0.015 + 65 * 0.6 + (134 + 10) * 0.15 + 16640 * 0.015 + 42 * 0.6) / 1e6;
    assert.ok(Math.abs((result?.total_cost_usd ?? 0) - flashUsd) < 1e-12, 'each request is priced at MiniMax-M3.1-Flash list rates');
    assert.equal(result?.costSource, 'estimated', "mcode's zero cost is replaced by an estimate");
  }

  // ── Live config: effort per model, a rejected model, plan mode ───────────
  {
    resetCalls();
    answer = (event) => void adapter.respondToRequest('t1', event.requestId as string, { behavior: 'deny' });
    await withTimeout(
      adapter.sendTurn({ threadId: 't1', prompt: 'go', model: FLASH, minimaxThinkingEffort: 'high', minimaxPermissionMode: 'auto' } as never),
      'turn after a model/effort/permission switch'
    );
    const calls = readCalls();
    assert.deepEqual(
      calls.slice(0, 4).map((call) => [call.method, call.params.configId, call.params.value]),
      [
        ['session/set_config_option', 'model', FLASH],
        ['session/set_config_option', 'thinkingEffort', 'high'],
        ['session/set_config_option', 'permissionMode', 'auto'],
        ['session/prompt', undefined, undefined],
      ],
      'effort applies after the model switch reset it'
    );
    assert.deepEqual(calls.find((call) => call.method === 'permission_response')?.params, { outcome: { outcome: 'selected', optionId: 'deny' } });

    resetCalls();
    const warn = console.warn;
    console.warn = () => {};
    try {
      for (let i = 0; i < 2; i += 1) {
        await withTimeout(
          adapter.sendTurn({ threadId: 't1', prompt: 'go', model: FLASH_PLAIN, minimaxThinkingEffort: 'high', minimaxPermissionMode: 'plan' } as never),
          'turn with a rejected model'
        );
      }
    } finally {
      console.warn = warn;
    }
    const rejected = readCalls().filter((call) => call.method === 'session/set_config_option' && call.params.configId === 'model');
    assert.equal(rejected.length, 1, 'an advertised-but-rejected model is tried once, not every turn');
    const modeCalls = readCalls().filter((call) => call.method === 'session/set_mode');
    assert.deepEqual(modeCalls.map((call) => call.params.modeId), ['plan'], 'plan is the session mode, set once');
    assert.equal(
      readCalls().filter((call) => call.method === 'session/set_config_option' && call.params.configId === 'permissionMode').length,
      0,
      'plan keeps the permission mode in force'
    );
  }

  // ── Steer ─────────────────────────────────────────────────────────────────
  {
    events.length = 0;
    resetCalls();
    const first = adapter.sendTurn({ threadId: 't1', prompt: 'SLOW start', minimaxPermissionMode: 'default' } as never);
    // Wait until the prompt is on the wire, then steer.
    await withTimeout(
      (async () => {
        while (!readCalls().some((call) => call.method === 'session/prompt')) await new Promise((resolve) => setTimeout(resolve, 20));
      })(),
      'slow prompt dispatch'
    );
    const second = adapter.sendTurn({ threadId: 't1', prompt: 'also do this' } as never);
    await withTimeout(Promise.all([first, second]), 'steered turn');
    const steer = readCalls().find((call) => call.method === 'mcode/session/steer');
    assert.equal(steer?.params.text, 'also do this');
    assert.equal(steer?.params.sessionId, 'mvs_fresh');
    assert.equal(readCalls().filter((call) => call.method === 'session/prompt').length, 1, 'a steer is not a second prompt');
    assert.equal(messagesOf(events).filter((message) => message.type === 'result').length, 1, 'one result for the steered turn');
  }

  // ── Questions and plan review ─────────────────────────────────────────────
  {
    events.length = 0;
    resetCalls();
    answer = (event) => {
      assert.equal(event.toolName, 'AskUserQuestion');
      const input = event.input as { questions: Array<{ question: string; options: Array<{ label: string; description?: string }>; multiSelect?: boolean }> };
      assert.deepEqual(input.questions.map((question) => question.question), ['Which language?', 'Which tools?'], 'the __other field is folded into its question');
      assert.deepEqual(input.questions[0].options, [{ label: 'TypeScript', description: 'Typed' }, { label: 'Python' }]);
      assert.equal(input.questions[1].multiSelect, true);
      void adapter.respondToRequest('t1', event.requestId as string, {
        behavior: 'allow',
        // The joined string disagrees on purpose: the structured answer must win.
        updatedInput: { answers: { 'Which language?': 'Rust, maybe', 'Which tools?': 'Lint' } },
        questionAnswers: { 'Which language?': { selected: [], other: 'Rust, maybe' }, 'Which tools?': { selected: ['Lint', 'Test'] } },
      });
    };
    await withTimeout(adapter.sendTurn({ threadId: 't1', prompt: 'ASK me' } as never), 'question turn');
    assert.deepEqual(readCalls().find((call) => call.method === 'elicitation_response')?.params, {
      action: 'accept',
      content: { lang__other: 'Rust, maybe', tools: ['opt-a', 'opt-b'] },
    }, 'labels map back to option ids; free text goes to the __other field');

    resetCalls();
    events.length = 0;
    answer = (event) => {
      // The plan is in the transcript before the approval is asked.
      const plans = messagesOf(events).filter((message) => message.type === 'proposed_plan');
      assert.deepEqual(plans.map((plan) => plan.planMarkdown), ['# Plan\n\n1. Do it'], 'the plan card precedes its review');
      assert.equal(event.toolName, 'AskUserQuestion', 'the review is a question card under the plan');
      assert.equal((event.input as { questions: Array<{ header?: string }> }).questions[0].header, 'Review the plan', "mcode's own review message heads the card");
      void adapter.respondToRequest('t1', event.requestId as string, { behavior: 'allow', updatedInput: { answers: { 'Start implementing?': 'Approve' } } });
    };
    const askedAt = Date.now();
    await withTimeout(adapter.sendTurn({ threadId: 't1', prompt: 'PLAN it' } as never), 'plan review turn');
    assert.deepEqual(readCalls().find((call) => call.method === 'elicitation_response')?.params, { action: 'accept', content: { decision: 'approve' } });
    // mcode 0.8.4 strands the approved plan's follow-up turn when the answer
    // beats the end of the turn that asked: an instant answer is held back.
    assert.ok(Date.now() - askedAt >= 1000, 'an instant answer to a plan review waits for the asking turn to end');
  }

  // ── A send queued behind a turn keeps one result for the batch ───────────
  {
    events.length = 0;
    resetCalls();
    answer = (event) => void adapter.respondToRequest('t1', event.requestId as string, { behavior: 'allow', updatedInput: {} });
    const image = path.join(dir, 'shot.png');
    writeFileSync(image, Buffer.from('89504e470d0a1a0a', 'hex'));
    const first = adapter.sendTurn({ threadId: 't1', prompt: 'PAUSE first' } as never);
    await withTimeout(
      (async () => {
        while (!readCalls().some((call) => call.method === 'session/prompt')) await new Promise((resolve) => setTimeout(resolve, 20));
      })(),
      'paused prompt dispatch'
    );
    // Images cannot be steered: this one queues as the next turn.
    const second = adapter.sendTurn({ threadId: 't1', prompt: 'look', attachments: [{ kind: 'image', path: image, mimeType: 'image/png', name: 'shot.png' }] } as never);
    await withTimeout(Promise.all([first, second]), 'queued turn');
    assert.equal(readCalls().filter((call) => call.method === 'mcode/session/steer').length, 0);
    assert.equal(readCalls().filter((call) => call.method === 'session/prompt').length, 2);
    const results = messagesOf(events).filter((message) => message.type === 'result') as Array<{ usage: { input_tokens: number } }>;
    assert.equal(results.length, 1, 'no result while the queued turn still runs; one for the batch');
    assert.equal(results[0].usage.input_tokens, 100 + 16428 + 134, 'the batch result covers both turns');
  }

  // ── A final usage line written after the prompt response still counts ────
  {
    events.length = 0;
    await withTimeout(adapter.sendTurn({ threadId: 't1', prompt: 'LATE write' } as never), 'late usage turn');
    const result = messagesOf(events).find((message) => message.type === 'result') as { usage: { input_tokens: number } } | undefined;
    assert.equal(result?.usage.input_tokens, 3000, 'the request logged after the response is included once');
  }

  // ── mcode exiting between turns: the next send reconnects and resumes ────
  {
    events.length = 0;
    await withTimeout(adapter.sendTurn({ threadId: 't1', prompt: 'EXIT afterwards' } as never), 'turn before the exit');
    await new Promise((resolve) => setTimeout(resolve, 300));
    resetCalls();
    answer = (event) => void adapter.respondToRequest('t1', event.requestId as string, { behavior: 'allow', updatedInput: {} });
    await withTimeout(adapter.sendTurn({ threadId: 't1', prompt: 'go again' } as never), 'turn after mcode exited');
    const calls = readCalls();
    assert.deepEqual(calls.slice(0, 2).map((call) => call.method), ['initialize', 'session/resume'], 'a fresh process resumes the session');
    assert.equal(calls[1].params.sessionId, 'mvs_fresh');
    assert.ok(calls.some((call) => call.method === 'session/prompt'), 'the turn runs in the new process');
    const result = messagesOf(events).filter((message) => message.type === 'result').at(-1) as { subtype: string } | undefined;
    assert.equal(result?.subtype, 'success');
  }

  // ── …and when mcode no longer has the session, the replacement is announced ─
  {
    await withTimeout(adapter.sendTurn({ threadId: 't1', prompt: 'EXIT again' } as never), 'turn before the second exit');
    await new Promise((resolve) => setTimeout(resolve, 300));
    events.length = 0;
    resetCalls();
    process.env.FAKE_MCODE_FAIL_RESUME = '1';
    process.env.FAKE_MCODE_NEW_SESSION_ID = 'mvs_replacement';
    const warn = console.warn;
    console.warn = () => {};
    try {
      await withTimeout(adapter.sendTurn({ threadId: 't1', prompt: 'go once more' } as never), 'turn after an unresumable exit');
    } finally {
      console.warn = warn;
      delete process.env.FAKE_MCODE_FAIL_RESUME;
      delete process.env.FAKE_MCODE_NEW_SESSION_ID;
    }
    assert.deepEqual(readCalls().slice(0, 3).map((call) => call.method), ['initialize', 'session/resume', 'session/new']);
    const inits = events.filter((event) => event.type === 'system_init');
    assert.deepEqual(inits.map((event) => event.sessionId), ['mvs_replacement'], 'the new id is announced so the thread stores it for the next cold start');
    assert.equal(readCalls().find((call) => call.method === 'session/prompt')?.params.sessionId, 'mvs_replacement');
    assert.equal(adapter.listSessions().find((session) => session.threadId === 't1')?.providerSessionId, 'mvs_replacement');
  }

  // ── A queued turn whose only usage line lands late still counts ──────────
  {
    events.length = 0;
    resetCalls();
    const image = path.join(dir, 'late.png');
    writeFileSync(image, Buffer.from('89504e470d0a1a0a', 'hex'));
    const first = adapter.sendTurn({ threadId: 't1', prompt: 'PAUSE first' } as never);
    await withTimeout(
      (async () => {
        while (!readCalls().some((call) => call.method === 'session/prompt')) await new Promise((resolve) => setTimeout(resolve, 20));
      })(),
      'paused prompt dispatch'
    );
    const second = adapter.sendTurn({ threadId: 't1', prompt: 'LATEONLY look', attachments: [{ kind: 'image', path: image, mimeType: 'image/png', name: 'late.png' }] } as never);
    await withTimeout(Promise.all([first, second]), 'queued late-only turn');
    const results = messagesOf(events).filter((message) => message.type === 'result') as Array<{ usage: { input_tokens: number } }>;
    assert.equal(results.length, 1);
    assert.equal(results[0].usage.input_tokens, 100 + 2000, "each turn waits for its own final record, not a predecessor's");
  }

  // ── A steer still awaiting mcode when the turn ends holds the result ─────
  {
    events.length = 0;
    resetCalls();
    answer = (event) => void adapter.respondToRequest('t1', event.requestId as string, { behavior: 'allow', updatedInput: {} });
    const first = adapter.sendTurn({ threadId: 't1', prompt: 'ENDSOON' } as never);
    await withTimeout(
      (async () => {
        while (!readCalls().some((call) => call.method === 'session/prompt')) await new Promise((resolve) => setTimeout(resolve, 20));
      })(),
      'endsoon prompt dispatch'
    );
    // mcode rejects this steer only after the turn has ended: it runs as the next turn.
    const steered = adapter.sendTurn({ threadId: 't1', prompt: 'more' } as never);
    await withTimeout(Promise.all([first, steered]), 'rejected steer turn');
    assert.equal(readCalls().filter((call) => call.method === 'mcode/session/steer').length, 1);
    assert.equal(readCalls().filter((call) => call.method === 'session/prompt').length, 2, 'the rejected steer ran as a turn');
    const results = messagesOf(events).filter((message) => message.type === 'result') as Array<{ usage: { input_tokens: number } }>;
    assert.equal(results.length, 1, 'no result while the steer could still become a turn');
    assert.equal(results[0].usage.input_tokens, 50 + 16428 + 134);
  }

  await adapter.stopAll();

  // ── Stopping a batch still reports the usage it already incurred ──────────
  {
    resetCalls();
    const stopping = new MinimaxAcpAdapter(withDefault);
    const stoppingEvents: Event[] = [];
    stopping.events.on('event', (event: Event) => {
      stoppingEvents.push(event);
      if (event.type === 'permission_request') void stopping.respondToRequest('t7', event.requestId as string, { behavior: 'allow', updatedInput: {} });
    });
    await stopping.startSession({ threadId: 't7', cwd: dir, prompt: '' } as never);
    const image = path.join(dir, 'hang.png');
    writeFileSync(image, Buffer.from('89504e470d0a1a0a', 'hex'));
    const first = stopping.sendTurn({ threadId: 't7', prompt: 'PAUSE first' } as never);
    await withTimeout(
      (async () => {
        while (!readCalls().some((call) => call.method === 'session/prompt')) await new Promise((resolve) => setTimeout(resolve, 20));
      })(),
      'paused prompt dispatch'
    );
    const second = stopping.sendTurn({ threadId: 't7', prompt: 'HANG here', attachments: [{ kind: 'image', path: image, mimeType: 'image/png', name: 'hang.png' }] } as never);
    await withTimeout(
      (async () => {
        while (readCalls().filter((call) => call.method === 'session/prompt').length < 2) await new Promise((resolve) => setTimeout(resolve, 20));
      })(),
      'hanging turn dispatch'
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    await stopping.stopSession('t7');
    await withTimeout(Promise.all([first, second]), 'stopped batch settles');
    assert.equal(messagesOf(stoppingEvents).filter((message) => message.type === 'result').length, 0, 'a stopped batch emits no turn result');
    // The runner's forwarder is gone by then: the usage goes out process-wide, at once.
    const unreported = stoppingEvents.filter((event) => event.type === 'usage_unreported') as Array<{
      threadId: string;
      message: { type: string; costSource: string; usage: { input_tokens: number } };
    }>;
    assert.equal(unreported.length, 1, 'reported once, at the stop');
    assert.equal(unreported[0].threadId, 't7');
    assert.equal(unreported[0].message.type, 'usage_record', 'an accounting record, not a turn result');
    assert.equal(unreported[0].message.usage.input_tokens, 100 + 70, "the completed turn and the stopped turn's logged request");
    assert.equal(unreported[0].message.costSource, 'estimated');

    // Nothing of it rides on later results.
    await stopping.startSession({ threadId: 't7', cwd: dir, prompt: '', resumeSessionId: 'mvs_fresh' } as never);
    stoppingEvents.length = 0;
    await withTimeout(stopping.sendTurn({ threadId: 't7', prompt: 'go on' } as never), 'turn after the stop');
    const result = messagesOf(stoppingEvents).find((message) => message.type === 'result') as { usage: { input_tokens: number } } | undefined;
    assert.equal(result?.usage.input_tokens, 16428 + 134, 'not counted again');
    assert.equal(stoppingEvents.filter((event) => event.type === 'usage_unreported').length, 0);
    await stopping.stopAll();
  }

  // ── Stopping a turn whose usage is still being read, then resuming at once ─
  {
    resetCalls();
    const finalizing = new MinimaxAcpAdapter(withDefault);
    const finalizingEvents: Event[] = [];
    finalizing.events.on('event', (event: Event) => {
      finalizingEvents.push(event);
      if (event.type === 'permission_request') void finalizing.respondToRequest('t9', event.requestId as string, { behavior: 'allow', updatedInput: {} });
    });
    await finalizing.startSession({ threadId: 't9', cwd: dir, prompt: '' } as never);
    // LATE answers at once but logs its final request only 300ms later:
    // the turn has ended and is polling for that record when the stop lands.
    const late = finalizing.sendTurn({ threadId: 't9', prompt: 'LATE write' } as never);
    await withTimeout(
      (async () => {
        while (!readCalls().some((call) => call.method === 'session/prompt')) await new Promise((resolve) => setTimeout(resolve, 20));
      })(),
      'late prompt dispatch'
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    await finalizing.stopSession('t9');
    let unreported = finalizingEvents.filter((event) => event.type === 'usage_unreported') as Array<{ message: { usage: { input_tokens: number } } }>;
    assert.equal(unreported.length, 1, 'the stop accounts for the finalizing turn at once');
    assert.equal(unreported[0].message.usage.input_tokens, 1000, 'what that turn had logged when stopped');
    // The same session resumes right away and logs its own usage while the
    // stopped turn's read would still have been polling.
    await finalizing.startSession({ threadId: 't9', cwd: dir, prompt: '', resumeSessionId: 'mvs_fresh' } as never);
    await withTimeout(late, 'stopped turn settles');
    await withTimeout(finalizing.sendTurn({ threadId: 't9', prompt: 'go on' } as never), 'turn after resuming');
    await new Promise((resolve) => setTimeout(resolve, 1300));
    unreported = finalizingEvents.filter((event) => event.type === 'usage_unreported') as typeof unreported;
    assert.equal(unreported.length, 1, "the stopped turn's read reports nothing more, and never the successor's records");
    const results = messagesOf(finalizingEvents).filter((message) => message.type === 'result') as Array<{ usage: { input_tokens: number } }>;
    assert.deepEqual(results.map((result) => result.usage.input_tokens), [16428 + 134], 'the successor counts only its own usage');
    await finalizing.stopAll();
  }

  // ── An error in a batch: one error result, usage of every turn ────────────
  {
    resetCalls();
    const erring = new MinimaxAcpAdapter(withDefault);
    const erringEvents: Event[] = [];
    erring.events.on('event', (event: Event) => {
      erringEvents.push(event);
      if (event.type === 'permission_request') void erring.respondToRequest('t8', event.requestId as string, { behavior: 'allow', updatedInput: {} });
    });
    await erring.startSession({ threadId: 't8', cwd: dir, prompt: '' } as never);
    const image = path.join(dir, 'err.png');
    writeFileSync(image, Buffer.from('89504e470d0a1a0a', 'hex'));
    const first = erring.sendTurn({ threadId: 't8', prompt: 'FAILSLOW first' } as never);
    await withTimeout(
      (async () => {
        while (!readCalls().some((call) => call.method === 'session/prompt')) await new Promise((resolve) => setTimeout(resolve, 20));
      })(),
      'failing prompt dispatch'
    );
    const second = erring.sendTurn({ threadId: 't8', prompt: 'look', attachments: [{ kind: 'image', path: image, mimeType: 'image/png', name: 'err.png' }] } as never);
    await withTimeout(Promise.all([first, second]), 'batch with an error');
    const results = messagesOf(erringEvents).filter((message) => message.type === 'result') as Array<{ subtype: string; usage: { input_tokens: number } }>;
    assert.equal(results.length, 1, 'one result for the batch');
    assert.equal(results[0].subtype, 'error', 'the earlier error is kept');
    assert.equal(results[0].usage.input_tokens, 40 + 16428 + 134);
    assert.equal(erringEvents.filter((event) => event.type === 'error').length, 1, 'the error is raised once, with the result');
    await erring.stopAll();
  }

  // ── A turn that fails before its prompt goes out counts no usage ──────────
  {
    resetCalls();
    const failing = new MinimaxAcpAdapter(withDefault);
    const failingEvents: Event[] = [];
    failing.events.on('event', (event: Event) => failingEvents.push(event));
    await failing.startSession({ threadId: 't5', cwd: dir, prompt: '' } as never);
    await withTimeout(failing.sendTurn({ threadId: 't5', prompt: 'EXIT afterwards' } as never), 'turn before the exit');
    await new Promise((resolve) => setTimeout(resolve, 300));
    failingEvents.length = 0;
    process.env.FAKE_MCODE_FAIL_INIT = '1';
    const warn = console.warn;
    console.warn = () => {};
    try {
      await withTimeout(failing.sendTurn({ threadId: 't5', prompt: 'go' } as never), 'turn whose reconnect fails');
    } finally {
      console.warn = warn;
      delete process.env.FAKE_MCODE_FAIL_INIT;
    }
    const result = messagesOf(failingEvents).find((message) => message.type === 'result') as
      | { subtype: string; total_cost_usd: number; usage: { input_tokens: number; total_tokens: number } }
      | undefined;
    assert.equal(result?.subtype, 'error');
    assert.equal(result?.usage.total_tokens, 0, "the session's earlier history is not billed to the failed turn");
    assert.equal(result?.total_cost_usd, 0);
    await failing.stopAll();
  }

  // ── Stopping while a reconnect is still starting kills it ─────────────────
  {
    resetCalls();
    const reconnecting = new MinimaxAcpAdapter(withDefault);
    await reconnecting.startSession({ threadId: 't6', cwd: dir, prompt: '' } as never);
    await withTimeout(reconnecting.sendTurn({ threadId: 't6', prompt: 'EXIT afterwards' } as never), 'turn before the exit');
    await new Promise((resolve) => setTimeout(resolve, 300));
    resetCalls();
    process.env.FAKE_MCODE_SLOW_INIT = '1';
    try {
      const pending = reconnecting.sendTurn({ threadId: 't6', prompt: 'go' } as never);
      await new Promise((resolve) => setTimeout(resolve, 300));
      await reconnecting.stopSession('t6');
      await withTimeout(pending, 'send whose reconnect was stopped', 1000);
      await new Promise((resolve) => setTimeout(resolve, 1600));
      assert.deepEqual(readCalls().map((call) => call.method), ['initialize'], 'the reconnecting process was killed before it resumed');
      assert.equal(reconnecting.hasSession('t6'), false);
    } finally {
      delete process.env.FAKE_MCODE_SLOW_INIT;
    }
  }

  // ── The shared ACP client fails requests to an exited process at once ─────
  {
    const { AcpJsonRpcClient } = await import('../../src/electron/libs/provider/acp-json-rpc-client');
    const { spawn } = await import('node:child_process');
    const proc = spawn(process.execPath, ['-e', 'process.exit(0)'], { stdio: ['pipe', 'pipe', 'pipe'] });
    const client = new AcpJsonRpcClient(proc, () => {}, () => {}, () => {});
    await new Promise((resolve) => proc.once('exit', resolve));
    await assert.rejects(withTimeout(client.request('initialize', {}), 'request to an exited process', 1000), /exited/);
  }

  // ── Stopping a session while it is still starting ─────────────────────────
  {
    resetCalls();
    process.env.FAKE_MCODE_SLOW_INIT = '1';
    try {
      const starting = new MinimaxAcpAdapter(withDefault);
      const start = starting.startSession({ threadId: 't4', cwd: dir, prompt: 'should never run' } as never);
      await new Promise((resolve) => setTimeout(resolve, 300));
      await starting.stopSession('t4');
      await assert.rejects(start, /cancelled|exited/, 'a stopped start fails instead of registering');
      await new Promise((resolve) => setTimeout(resolve, 1600));
      assert.equal(starting.hasSession('t4'), false);
      assert.deepEqual(readCalls().map((call) => call.method), ['initialize'], 'no session is created and no prompt sent');
    } finally {
      delete process.env.FAKE_MCODE_SLOW_INIT;
    }
  }

  // ── Default: an empty model request returns to the session's default ─────
  {
    resetCalls();
    let catalogReads = 0;
    const fresh = new MinimaxAcpAdapter({
      readDefaultModel: async () => {
        catalogReads += 1;
        return FLASH;
      },
    });
    const results: Array<{ model?: string }> = [];
    fresh.events.on('event', (event: Event) => {
      const message = event.type === 'message' ? (event.message as { type?: string; model?: string }) : undefined;
      if (message?.type === 'result') results.push(message);
    });
    const modelSwitches = () =>
      readCalls()
        .filter((call) => call.method === 'session/set_config_option' && call.params.configId === 'model')
        .map((call) => call.params.value);
    await fresh.startSession({ threadId: 't10', cwd: dir, prompt: '', model: M3 } as never);
    await withTimeout(fresh.sendTurn({ threadId: 't10', prompt: 'LATE on M3', model: M3 } as never), 'turn on the explicit model');
    resetCalls();
    await withTimeout(fresh.sendTurn({ threadId: 't10', prompt: 'LATE on Default', model: undefined } as never), 'turn back on Default');
    assert.deepEqual(modelSwitches(), [FLASH], 'Default switches back to the model session/new reported');
    assert.equal(results.at(-1)?.model, FLASH, 'the turn runs on the default model');
    resetCalls();
    await withTimeout(fresh.sendTurn({ threadId: 't10', prompt: 'LATE again', model: '' } as never), 'second turn on Default');
    assert.deepEqual(modelSwitches(), [], 'already on the default: no switch');
    assert.equal(catalogReads, 0, 'a fresh session knows its default without the catalog');
    await fresh.stopAll();

    // A resumed session comes back on its saved model; Default reads the catalog once.
    resetCalls();
    process.env.FAKE_MCODE_RESUME_MODEL = M3;
    const resumed = new MinimaxAcpAdapter({
      readDefaultModel: async () => {
        catalogReads += 1;
        return FLASH;
      },
    });
    try {
      const session = await resumed.startSession({ threadId: 't11', cwd: dir, prompt: '', resumeSessionId: 'mvs_old' } as never);
      assert.equal(session.model, FLASH, 'the resumed Default session leaves the saved model');
      assert.deepEqual(modelSwitches(), [FLASH]);
      await withTimeout(resumed.sendTurn({ threadId: 't11', prompt: 'LATE resumed', model: undefined } as never), 'turn on Default');
      assert.equal(catalogReads, 1, 'the catalog default is read once per session');
    } finally {
      delete process.env.FAKE_MCODE_RESUME_MODEL;
      await resumed.stopAll();
    }
  }

  // ── Resume (no replay) and a resume that fails ────────────────────────────
  {
    resetCalls();
    events.length = 0;
    const resumed = new MinimaxAcpAdapter(withDefault);
    const resumedEvents: Event[] = [];
    resumed.events.on('event', (event: Event) => resumedEvents.push(event));
    const session = await resumed.startSession({ threadId: 't2', cwd: dir, prompt: '', resumeSessionId: 'mvs_old' } as never);
    assert.equal(session.providerSessionId, 'mvs_old');
    assert.deepEqual(readCalls().map((call) => call.method), ['initialize', 'session/resume']);
    const usage = messagesOf(resumedEvents).find((message) => message.subtype === 'token_usage') as { usage: { totalTokens: number } } | undefined;
    assert.equal(usage?.usage.totalTokens, 4321, 'context usage reported before binding is applied once bound');
    await resumed.stopAll();

    resetCalls();
    process.env.FAKE_MCODE_FAIL_RESUME = '1';
    const warn = console.warn;
    console.warn = () => {};
    try {
      const fallback = new MinimaxAcpAdapter(withDefault);
      const fresh = await fallback.startSession({ threadId: 't3', cwd: dir, prompt: '', resumeSessionId: 'mvs_gone' } as never);
      assert.equal(fresh.providerSessionId, 'mvs_fresh', 'a session mcode no longer has continues in a fresh one');
      await fallback.stopAll();
    } finally {
      console.warn = warn;
      delete process.env.FAKE_MCODE_FAIL_RESUME;
    }
  }

  // ── Model catalog probe ───────────────────────────────────────────────────
  {
    const catalog = await cli.getMinimaxModelConfig();
    assert.deepEqual(catalog.options, [FLASH, M3], 'advertised values mcode rejects are left out of the picker');
    assert.equal(catalog.defaultModel, FLASH);
    const efforts = await cli.getMinimaxThinkingEfforts(FLASH);
    assert.deepEqual(efforts.levels.map((level) => level.id), ['default', 'low', 'high', 'max']);
    assert.deepEqual((await cli.getMinimaxThinkingEfforts(M3)).levels, [], 'M3 has no effort control');
    assert.equal((await cli.getMinimaxThinkingEfforts(M3)).failed, undefined);
    const warn = console.warn;
    console.warn = () => {};
    try {
      assert.equal((await cli.getMinimaxThinkingEfforts('m:minimax:Unknown:v:')).failed, true, 'a failed read is marked, not reported as "no efforts"');
    } finally {
      console.warn = warn;
    }
  }

  // ── Model ids in both spellings ───────────────────────────────────────────
  {
    const models = await import('../../src/shared/minimax-model');
    assert.deepEqual(models.parseMinimaxModelId(FLASH), { providerId: 'minimax', modelId: 'MiniMax-M3.1-Flash', variant: 'thinking' });
    assert.deepEqual(models.parseMinimaxModelId(M3), { providerId: 'minimax', modelId: 'MiniMax-M3', variant: '' });
    assert.deepEqual(models.parseMinimaxModelId('m:my%20relay:gpt-x:u'), { providerId: 'my relay', modelId: 'gpt-x' });
    assert.deepEqual(models.parseMinimaxModelId(NEW_M4), { providerId: 'minimax', modelId: 'MiniMax-M4' });
    assert.deepEqual(models.parseMinimaxModelId(NEW_M3), { providerId: 'minimax', modelId: 'MiniMax-M3', variant: '' });
    assert.deepEqual(models.parseMinimaxModelId(NEW_M3_THINKING), { providerId: 'minimax', modelId: 'MiniMax-M3', variant: 'thinking' });
    assert.deepEqual(
      models.parseMinimaxModelId('openrouter/anthropic/claude-x#high'),
      { providerId: 'openrouter', modelId: 'anthropic/claude-x', variant: 'high' },
      "a custom provider's model id may hold a slash of its own"
    );
    assert.equal(models.parseMinimaxModelId('MiniMax-M4'), null, 'a bare name is neither spelling');
    assert.equal(models.parseMinimaxModelId('m:broken'), null);

    const offered = [NEW_M4, NEW_FLASH, NEW_M3, NEW_M3_THINKING];
    assert.equal(models.matchMinimaxModelId(M3, offered), NEW_M3);
    assert.equal(models.matchMinimaxModelId('m:minimax:MiniMax-M3:v:thinking', offered), NEW_M3_THINKING);
    assert.equal(models.matchMinimaxModelId(FLASH, offered), NEW_FLASH, 'an always-thinking model is listed once, without its variant');
    assert.equal(models.matchMinimaxModelId(NEW_M4, offered), NEW_M4);
    assert.equal(models.matchMinimaxModelId('m:minimax:Gone:v:', offered), null);
    assert.equal(models.matchMinimaxModelId('', offered), null);
    // …and the other way, should mcode be put back to an older version.
    const older = [FLASH_PLAIN, FLASH, M3, 'm:minimax:MiniMax-M3:v:thinking'];
    assert.equal(models.matchMinimaxModelId(NEW_M3, older), M3);
    assert.equal(models.matchMinimaxModelId(NEW_M3_THINKING, older), 'm:minimax:MiniMax-M3:v:thinking');
    assert.equal(models.matchMinimaxModelId(NEW_FLASH, older), FLASH, 'the entry mcode accepts, not the plain one it refuses');
    // A list that holds one variant of a model (saved choices) does not stand for the other.
    assert.equal(models.matchMinimaxModelId(NEW_M3, [NEW_M3_THINKING]), null, 'two named variants are the same only if they are');
    assert.equal(models.matchMinimaxModelId(M3, [NEW_M3_THINKING]), null);
    assert.equal(models.matchMinimaxModelId(NEW_FLASH, [FLASH]), FLASH);
    assert.equal(models.matchMinimaxModelId('m:minimax:MiniMax-M3:u', offered), null, 'an old id without a variant does not pick one of several');

    assert.equal(models.minimaxModelName(NEW_M3_THINKING), 'MiniMax-M3');
    assert.equal(models.minimaxModelName(FLASH), 'MiniMax-M3.1-Flash');
    assert.equal(models.formatMinimaxModelPath(FLASH), 'minimax/MiniMax-M3.1-Flash#thinking');
    assert.equal(models.formatMinimaxModelPath(M3), 'minimax/MiniMax-M3');
    assert.equal(models.formatMinimaxModelName(NEW_M3_THINKING), 'MiniMax-M3 · thinking');
    assert.equal(models.formatMinimaxModelName('something else'), 'something else');

    // The composer names a model by its catalog entry, whichever way its id is spelled.
    const picker = await import('../../src/ui/hooks/useMinimaxModelConfig');
    const listed = { defaultModel: NEW_M4, options: [NEW_FLASH, NEW_M3_THINKING], availableModels: [{ id: NEW_FLASH, label: 'M3.1-Flash' }, { id: NEW_M3_THINKING, label: 'M3 · thinking' }] };
    assert.equal(picker.formatMinimaxModelLabel(FLASH, listed), 'M3.1-Flash', "a session from before the update shows the catalog's name");
    assert.equal(picker.formatMinimaxModelLabel(NEW_M3_THINKING, listed), 'M3 · thinking');
    assert.equal(picker.formatMinimaxModelLabel(M3, listed), 'MiniMax-M3', 'a variant the catalog does not list is not given another variant’s name');
    assert.equal(picker.formatMinimaxModelLabel('minimax/MiniMax-M9#x'), 'MiniMax-M9 · x');

    // Usage is priced and counted under the model's own name, in either spelling.
    const cost = await import('../../src/electron/libs/agent-cost');
    const tokens = { input_tokens: 100_000, output_tokens: 10_000, cache_read_input_tokens: 200_000 };
    const m4Usd = (100_000 * 0.8 + 200_000 * 0.05 + 10_000 * 3.1) / 1e6;
    const m3Usd = (100_000 * 0.3 + 200_000 * 0.06 + 10_000 * 1.2) / 1e6;
    assert.ok(Math.abs((cost.estimateAgentApiCost('minimax', NEW_M4, tokens) ?? 0) - m4Usd) < 1e-12, 'MiniMax-M4 at its list price');
    assert.ok(Math.abs((cost.estimateAgentApiCost('minimax', 'MiniMax-M4', tokens) ?? 0) - m4Usd) < 1e-12);
    assert.ok(Math.abs((cost.estimateAgentApiCost('minimax', NEW_M3_THINKING, tokens) ?? 0) - m3Usd) < 1e-12);
    assert.ok(Math.abs((cost.estimateAgentApiCost('minimax', M3, tokens) ?? 0) - m3Usd) < 1e-12);

    assert.equal(cli.isMinimaxVersionAtLeast('0.8.4', '0.7.8'), true);
    assert.equal(cli.isMinimaxVersionAtLeast('0.7.8', '0.7.8'), true);
    assert.equal(cli.isMinimaxVersionAtLeast('0.10.0', '0.9.9'), true, 'numbers, not text');
    assert.equal(cli.isMinimaxVersionAtLeast('0.6.12', '0.7.8'), false);
    assert.equal(cli.isMinimaxVersionAtLeast(null, '0.7.8'), false, 'an unknown version is not assumed new enough');

    assert.equal(adapterModule.parseMinimaxPromptUsage({ stopReason: 'end_turn' }), null, 'an older mcode reports no usage');
    assert.equal(
      adapterModule.parseMinimaxPromptUsage({ usage: { inputTokens: 1, outputTokens: 1 }, _meta: { 'minimax-code/turn': { usageIncomplete: true } } }),
      null,
      'figures mcode calls incomplete are not taken'
    );
    assert.deepEqual(
      adapterModule.parseMinimaxPromptUsage({
        usage: { totalTokens: 44356, inputTokens: 22088, outputTokens: 252, cachedReadTokens: 22016 },
        _meta: { 'minimax-code/turn': { model: { providerId: 'minimax', modelId: 'MiniMax-M3.1-Flash', variant: 'thinking' }, usageIncomplete: false } },
      }),
      { inputTokens: 22088, outputTokens: 252, cacheReadTokens: 22016, cacheWriteTokens: 0, totalTokens: 44356, model: 'MiniMax-M3.1-Flash', providerId: 'minimax' }
    );
    assert.equal(adapterModule.minimaxToolInput('Task', { description: 'd', agent_name: 'explore' }).subagent_type, 'explore', 'the trace names the subagent');

    // The response's figures against the log's.
    const line = (input: number, output: number) =>
      JSON.stringify({ message: { role: 'assistant', provider: 'minimax', model: 'MiniMax-M3.1-Flash', timestamp: 1, stopReason: 'stop', usage: { input, output, totalTokens: input + output, cost: { total: 0 } } } });
    const logged = adapterModule.sumMinimaxTurnUsage([line(600, 60), line(500, 50)].join('\n'), 0);
    const report = (inputTokens: number, outputTokens: number) =>
      ({ inputTokens, outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: inputTokens + outputTokens, model: 'MiniMax-M3.1-Flash', providerId: 'minimax' });
    assert.equal(adapterModule.resolveMinimaxTurnUsage(null, logged), logged, 'no report: the log');
    assert.equal(adapterModule.resolveMinimaxTurnUsage(report(1100, 110), logged), logged, 'the same tokens: the log, priced request by request');
    assert.equal(
      adapterModule.resolveMinimaxTurnUsage(report(600, 60), logged),
      logged,
      'a request mcode made without counting it to the turn was still spent'
    );
    const ahead = adapterModule.resolveMinimaxTurnUsage(report(2000, 200), logged);
    assert.deepEqual([ahead?.inputTokens, ahead?.outputTokens, ahead?.cost.estimatedCount], [2000, 200, 3], 'a trailing log: the reported tokens, the rest priced as one request');
    const custom = adapterModule.resolveMinimaxTurnUsage({ ...report(10, 1), providerId: 'my-relay' }, null);
    assert.deepEqual([custom?.inputTokens, custom?.cost.unpricedCount], [10, 1], "a custom provider's model is never priced as MiniMax's");
  }

  // ── mcode 0.8.4: the catalog comes with the session ───────────────────────
  process.env.FAKE_MCODE_V08 = '1';
  cli.invalidateMinimaxCatalog();
  const until = async (ready: () => boolean, label: string): Promise<void> => {
    const deadline = Date.now() + 5000;
    while (!ready()) {
      if (Date.now() > deadline) throw new Error(`${label} did not happen`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  {
    resetCalls();
    const catalog = await cli.getMinimaxModelConfig();
    assert.deepEqual(catalog.options, [NEW_M4, NEW_FLASH, NEW_M3, NEW_M3_THINKING]);
    assert.equal(catalog.defaultModel, NEW_M4);
    assert.deepEqual(catalog.availableModels.map((model) => model.label), ['M4', 'M3.1-Flash', 'M3', 'M3 · thinking']);
    const m4 = await cli.getMinimaxThinkingEfforts(NEW_M4);
    assert.deepEqual(m4.levels, ['default', 'low', 'medium', 'high', 'xhigh', 'max'].map((id) => ({ id, label: id.charAt(0).toUpperCase() + id.slice(1) })));
    assert.equal(m4.defaultLevel, 'xhigh', "the account's own model defaults to the effort last used on it");
    assert.equal((await cli.getMinimaxThinkingEfforts(null)).model, NEW_M4);
    assert.equal((await cli.getMinimaxThinkingEfforts(NEW_FLASH)).defaultLevel, 'default', "another model defaults to its preset");
    assert.deepEqual((await cli.getMinimaxThinkingEfforts(NEW_M3_THINKING)).levels, [], 'M3 has no effort control');
    assert.equal((await cli.getMinimaxThinkingEfforts(FLASH)).model, NEW_FLASH, 'an id from before the update reads as the same model');
    assert.deepEqual(readCalls().map((call) => call.method), ['initialize', 'session/new'], 'no model is tried: the catalog says it all');
  }

  // ── mcode 0.8.4: a session ────────────────────────────────────────────────
  {
    const v08 = new MinimaxAcpAdapter({ readDefaultModel: async () => NEW_M4 });
    const seen: Event[] = [];
    let reply: (event: Event) => void = () => {};
    v08.events.on('event', (event: Event) => {
      seen.push(event);
      if (event.type === 'permission_request') reply(event);
    });
    type Result = { subtype: string; model: string; total_cost_usd: number; costSource: string; costDetails: { estimatedCount: number }; usage: Record<string, number> };
    const resultOf = () => messagesOf(seen).find((message) => message.type === 'result') as Result | undefined;
    const turn = async (threadId: string, prompt: string, model: string): Promise<Result> => {
      seen.length = 0;
      await withTimeout(v08.sendTurn({ threadId, prompt, model, minimaxPermissionMode: 'default' } as never), `0.8.4 turn ${prompt}`, 15_000);
      const result = resultOf();
      assert.ok(result, `${prompt} reports a result`);
      return result;
    };
    const flashUsd = (input: number, output: number, cacheRead = 0) => (input * 0.15 + cacheRead * 0.015 + output * 0.6) / 1e6;

    resetCalls();
    const session = await v08.startSession({ threadId: 'v1', cwd: dir, prompt: '', model: M3, minimaxPermissionMode: 'default' } as never);
    assert.equal(session.model, NEW_M3, 'a model saved under the old spelling is the same model under the new');
    assert.equal(
      readCalls().find((call) => call.method === 'session/set_config_option' && call.params.configId === 'model')?.params.value,
      NEW_M3,
      'and is asked for by the id this mcode offers'
    );

    // Usage from the prompt response; the title a moment after it.
    resetCalls();
    seen.length = 0;
    await withTimeout(
      v08.sendTurn({ threadId: 'v1', prompt: 'hi', model: FLASH, minimaxThinkingEffort: 'low', minimaxPermissionMode: 'default' } as never),
      '0.8.4 first turn'
    );
    assert.deepEqual(
      readCalls().filter((call) => call.method === 'session/set_config_option').map((call) => [call.params.configId, call.params.value]),
      [['model', NEW_FLASH], ['thinkingEffort', 'low']]
    );
    const first = resultOf();
    assert.deepEqual(first?.usage, { input_tokens: 21727, output_tokens: 3, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, total_tokens: 21730 });
    assert.ok(Math.abs((first?.total_cost_usd ?? 0) - flashUsd(21727, 3)) < 1e-12);
    assert.equal(first?.model, NEW_FLASH);
    await until(() => seen.some((event) => event.type === 'session_title'), 'the session title');
    assert.deepEqual(
      seen.filter((event) => event.type === 'session_title').map((event) => [event.provider, event.title]),
      [['minimax', 'Reply with exactly OK']],
      'mcode names the session after its first reply'
    );

    // The response reports the turn; the log never does.
    const noLog = await turn('v1', 'NOLOG', FLASH);
    assert.deepEqual(noLog.usage, { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 5000, cache_creation_input_tokens: 0, total_tokens: 6100 });
    assert.ok(Math.abs(noLog.total_cost_usd - flashUsd(1000, 100, 5000)) < 1e-12, 'priced as one request when the log has none');
    assert.equal(noLog.costSource, 'estimated');

    // The log trails the response: its request keeps its price, the rest is priced as one.
    const trailing = await turn('v1', 'TRAIL', FLASH);
    assert.deepEqual(trailing.usage, { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, total_tokens: 1100 });
    assert.ok(Math.abs(trailing.total_cost_usd - flashUsd(1000, 100)) < 1e-12);
    assert.equal(trailing.costDetails.estimatedCount, 2);

    // Figures mcode calls incomplete: the log is the source, as on an older mcode.
    const incomplete = await turn('v1', 'INCOMPLETE', FLASH);
    assert.deepEqual(incomplete.usage, { input_tokens: 70, output_tokens: 7, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, total_tokens: 77 });

    // A subagent: its transcript under the Task card, its usage in the turn's.
    resetCalls();
    const delegated = await turn('v1', 'DELEGATE', FLASH);
    const nestedOf = () => messagesOf(seen).filter((message) => message.parentToolUseId === 'call_task');
    const nestedBlocks = () => nestedOf().flatMap((message) => ((message.message as { content?: Block[] })?.content || []));
    await until(() => nestedBlocks().some((block) => block.text === 'One file.'), "the subagent's last message");
    const latest = new Map<string, Record<string, unknown>>();
    for (const message of nestedOf()) latest.set(message.uuid as string, message);
    const ordered = [...latest.values()].sort((left, right) => (left.createdAt as number) - (right.createdAt as number));
    assert.deepEqual(
      ordered.flatMap((message) => ((message.message as { content: Block[] }).content)).map((block) => [block.type, block.thinking ?? block.text ?? block.name ?? block.content]),
      [['thinking', 'Glob first.'], ['text', 'Looking.'], ['tool_use', 'Glob'], ['tool_result', 'a.txt'], ['text', 'One file.']],
      "the subagent's own steps, in order, without the task it was given"
    );
    assert.equal(nestedBlocks().find((block) => block.type === 'tool_use')?.id, 'mvs_child_mvs_fresh:call_glob', "a subagent's call ids are kept apart from the session's");
    assert.equal(new Set(nestedOf().map((message) => message.uuid)).size, nestedOf().length, 'nothing is shown twice');
    assert.equal(
      (contentBlocks(seen, 'tool_use').filter((block) => block.id === 'call_task').at(-1)?.input as { subagent_type?: string }).subagent_type,
      'explore'
    );
    assert.deepEqual(
      delegated.usage,
      { input_tokens: 400, output_tokens: 40, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, total_tokens: 440 },
      'what the subagent spent is in its own session, and counts'
    );
    assert.ok(Math.abs(delegated.total_cost_usd - flashUsd(400, 40)) < 1e-12);
    const reads = readCalls().filter((call) => call.method === 'mcode/session/delegation/transcript');
    assert.ok(reads.length >= 2 && reads.length <= 4, `the transcript is read when it starts and when it ends, not on every list (${reads.length})`);
    assert.deepEqual(reads[0].params, { sessionId: 'mvs_fresh', targetSessionId: 'mvs_child_mvs_fresh', limit: 100 });
    const next = await turn('v1', 'hi', FLASH);
    assert.equal(next.usage.input_tokens, 21727, "a subagent's usage is counted once");

    // A replaced model: a note of its own, and the usage under the model that answered.
    const replaced = await turn('v1', 'REPLACED', NEW_M4);
    assert.deepEqual(
      contentBlocks(seen, 'text').map((block) => block.text),
      ['Model replacement: requested minimax/MiniMax-M4, served by minimax/MiniMax-M3.1-Flash (fallback: capacity).', 'Answer.'],
      'the notice does not run into the answer'
    );
    assert.equal(replaced.model, 'minimax/MiniMax-M3.1-Flash');
    assert.ok(Math.abs(replaced.total_cost_usd - flashUsd(20, 2)) < 1e-12);
    assert.equal((await turn('v1', 'hi', FLASH)).model, NEW_FLASH, 'the next turn is the session model again');

    // 0.8.4 asks for a plan's review before it sends the plan: still a plan
    // review (held like one), and the plan marks no later question as one.
    resetCalls();
    const asked: Array<{ header?: string }> = [];
    reply = (event) => {
      const question = (event.input as { questions: Array<{ question: string; header?: string; options: Array<{ label: string }> }> }).questions[0];
      asked.push({ header: question.header });
      void v08.respondToRequest('v1', event.requestId as string, { behavior: 'allow', updatedInput: { answers: { [question.question]: question.options[0].label } } });
    };
    let startedAt = Date.now();
    await turn('v1', 'PLANLATE', FLASH);
    assert.ok(Date.now() - startedAt >= 1000, 'a review that comes before its plan is still held back');
    assert.deepEqual(readCalls().find((call) => call.method === 'elicitation_response')?.params, { action: 'accept', content: { 'plan-review': 'approve' } });
    assert.deepEqual(messagesOf(seen).filter((message) => message.type === 'proposed_plan').map((plan) => plan.planMarkdown), ['# Late plan']);
    startedAt = Date.now();
    await turn('v1', 'ASKPLAIN', FLASH);
    assert.equal(asked.at(-1)?.header, undefined, "a later question is not headed as the earlier plan's approval");
    assert.ok(Date.now() - startedAt < 1000, 'nor held back like one');
    reply = () => {};

    // Fork: a new session, made by a process of its own.
    resetCalls();
    assert.equal(v08.capabilities.forkThread, true);
    assert.equal(await v08.forkThread({ cwd: dir, providerThreadId: 'mvs_fresh' }), 'mvs_fork_of_mvs_fresh');
    assert.deepEqual(
      readCalls().map((call) => [call.method, call.params.sessionId ?? '']),
      [['initialize', ''], ['session/fork', 'mvs_fresh'], ['session/close', 'mvs_fork_of_mvs_fresh']]
    );
    await v08.stopSession('v1');

    // A resumed session lists the subagents of its earlier turns: already counted.
    const oldChildDir = path.join(dataDir, 'v2', 'sessions', '2026', '10', '20', `06-21-49-369-session_${Buffer.from('mvs_old_child').toString('base64url')}`);
    mkdirSync(oldChildDir, { recursive: true });
    writeFileSync(
      path.join(oldChildDir, 'messages.jsonl'),
      `${JSON.stringify({ message: { role: 'assistant', provider: 'minimax', model: 'MiniMax-M3.1-Flash', timestamp: 1500, stopReason: 'stop', usage: { input: 9999, output: 99, totalTokens: 10098, cost: { total: 0 } } } })}\n`
    );
    await v08.startSession({ threadId: 'v2', cwd: dir, prompt: '', resumeSessionId: 'mvs_with_history', minimaxPermissionMode: 'default' } as never);
    const resumed = await turn('v2', 'hi', NEW_FLASH);
    assert.equal(resumed.usage.input_tokens, 21727, "an earlier turn's subagent is not counted again");
    assert.equal(messagesOf(seen).some((message) => message.parentToolUseId), false);
    await v08.stopSession('v2');
  }
  delete process.env.FAKE_MCODE_V08;

  console.log('minimax-acp-adapter: ok');
}

// Best effort: a fake agent may still be writing into the folder as the run
// ends (ENOTEMPTY on CI). The system cleans its temp folder; a passed run stays passed.
function cleanup(): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // left for the OS
  }
}

main()
  .then(() => {
    cleanup();
    process.exit(0);
  })
  .catch((error) => {
    console.error(error);
    cleanup();
    process.exit(1);
  });
