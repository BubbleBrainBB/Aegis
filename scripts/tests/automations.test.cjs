// Automations on the compiled main process: one an agent runs in a project,
// one a bot runs as a task of its own, pausing after failed runs in a row,
// and a run cut short by the app closing. Real SQLite and the real scheduler;
// the Electron shell and the session start are stubbed.
const assert = require('node:assert/strict');
const Module = require('node:module');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-automations-'));
const electron = { app: { getPath: () => tmp, isPackaged: false, getAppPath: () => path.resolve(__dirname, '../..') } };
const originalLoad = Module._load;
Module._load = function (name, ...args) {
  return name === 'electron' ? electron : originalLoad.call(this, name, ...args);
};

const root = path.resolve(__dirname, '../../dist-electron');
const sessions = require(path.join(root, 'electron/libs/session-store.js'));
const { AutomationScheduler } = require(path.join(root, 'electron/libs/automation-scheduler.js'));
const { AUTOMATION_FAILURES_BEFORE_PAUSE } = require(path.join(root, 'shared/types.js'));

const DAILY = { kind: 'daily', timeOfDay: '09:00' };

(async () => {
  sessions.initialize();

  // ---- What is kept ----
  assert.throws(() => sessions.saveAutomation({ name: 'No project', prompt: 'Do it.', schedule: DAILY, runtime: { provider: 'codex' } }), /Project folder is required/);
  const byAgent = sessions.saveAutomation({ name: 'Dependency check', projectCwd: tmp, prompt: 'Check dependencies.', schedule: DAILY, runtime: { provider: 'codex', model: 'gpt-5' } });
  assert.equal(byAgent.botId, null);
  assert.equal(byAgent.projectCwd, tmp);
  assert.equal(byAgent.pausedReason, null);
  // A bot runs its kind of work in every project: it names none, even when one is sent.
  const byBot = sessions.saveAutomation({ name: 'Morning check', projectCwd: tmp, prompt: 'In coworker, look at CI.', schedule: DAILY, botId: 'bot-1' });
  assert.equal(byBot.botId, 'bot-1');
  assert.equal(byBot.projectCwd, '');
  assert.ok(byBot.nextRunAt > Date.now() - 1000);
  // Handing one that an agent ran to a bot, and back.
  assert.equal(sessions.saveAutomation({ ...byAgent, botId: 'bot-1' }).botId, 'bot-1');
  assert.equal(sessions.saveAutomation({ ...byAgent, botId: null }).botId, null);

  // ---- A run a bot does ----
  const started = [];
  const assigned = [];
  let botAnswer = () => ({
    options: { provider: 'claude', model: 'haiku', claudeAccessMode: 'default', claudeExecutionMode: 'plan', claudeReasoningEffort: 'low' },
    folder: path.join(tmp, 'Bots', 'release'),
    context: '\n\n<aegis_bot>You do this task as "Release".</aegis_bot>',
    assign: (sessionId) => assigned.push(sessionId),
  });
  let changes = 0;
  const scheduler = new AutomationScheduler(
    async (payload, onCreated) => {
      const session = sessions.createSession({ title: payload.title, cwd: payload.cwd, provider: payload.provider });
      started.push({ payload, id: session.id });
      onCreated?.(session.id);
      return session.id;
    },
    () => void (changes += 1),
    (automation) => botAnswer(automation),
    60 * 60_000,
  );

  const run = await scheduler.runNow(byBot.id);
  assert.equal(run.ok, true);
  const botStart = started.at(-1);
  assert.equal(run.sessionId, botStart.id);
  assert.deepEqual(assigned, [botStart.id]);
  const sent = botStart.payload;
  // A task of its own, named after the automation, in the bot's folder and no project.
  assert.equal(sent.title, 'Morning check');
  assert.equal(sent.cwd, path.join(tmp, 'Bots', 'release'));
  assert.equal(sent.projectCwd, null);
  assert.equal(sent.chat, true);
  assert.equal(sent.hiddenFromThreads, false);
  assert.equal(sent.background, true);
  // On the bot's agent and model, in the mode that does not ask, never plan mode.
  assert.equal(sent.provider, 'claude');
  assert.equal(sent.model, 'haiku');
  assert.equal(sent.claudeReasoningEffort, 'low');
  assert.equal(sent.claudeAccessMode, 'bypassPermissions');
  assert.equal(sent.claudeExecutionMode, 'execute');
  // The person's prompt is what the task shows; its agent also reads who the bot is.
  assert.equal(sent.prompt, 'In coworker, look at CI.');
  assert.equal(sent.effectivePrompt, 'In coworker, look at CI.\n\n<aegis_bot>You do this task as "Release".</aegis_bot>');
  assert.ok(sent.automationRunId);
  // While it goes it is not started again.
  assert.equal(sessions.hasRunningAutomationRun(byBot.id), true);
  assert.deepEqual(await scheduler.runNow(byBot.id), { ok: false, message: 'Automation is already running.' });
  sessions.finishAutomationRun(sent.automationRunId, 'completed');
  let after = sessions.getAutomation(byBot.id);
  assert.deepEqual([after.lastRunStatus, after.lastRunSessionId, after.runCount, after.failureCount, after.enabled], ['completed', botStart.id, 1, 0, true]);

  // ---- One an agent runs goes as before ----
  const agentRun = await scheduler.runNow(byAgent.id);
  assert.equal(agentRun.ok, true);
  const agentSent = started.at(-1).payload;
  assert.match(agentSent.title, /^\[Automation\] Dependency check - /);
  assert.equal(agentSent.cwd, tmp);
  assert.equal(agentSent.projectCwd, tmp);
  assert.equal(agentSent.chat, undefined);
  assert.equal(agentSent.effectivePrompt, undefined);
  assert.equal(agentSent.codexPermissionMode, 'fullAccess');
  assert.equal(agentSent.codexExecutionMode, 'execute');
  assert.equal(agentSent.model, 'gpt-5');
  assert.equal(assigned.length, 1);
  sessions.finishAutomationRun(agentSent.automationRunId, 'completed');

  // ---- Failed runs in a row pause it ----
  botAnswer = () => ({ error: 'The bot that ran this automation no longer exists.' });
  for (let n = 1; n <= AUTOMATION_FAILURES_BEFORE_PAUSE; n += 1) {
    const failed = await scheduler.runNow(byBot.id);
    assert.deepEqual(failed, { ok: false, message: 'The bot that ran this automation no longer exists.' });
    after = sessions.getAutomation(byBot.id);
    assert.equal(after.lastRunStatus, 'failed');
    assert.equal(after.failureCount, n);
    if (n < AUTOMATION_FAILURES_BEFORE_PAUSE) assert.deepEqual([after.enabled, after.pausedReason], [true, null], `still on after ${n}`);
  }
  assert.equal(after.enabled, false);
  assert.equal(after.pausedReason, `Paused after ${AUTOMATION_FAILURES_BEFORE_PAUSE} failed runs`);
  assert.equal(after.nextRunAt, null);
  assert.equal(sessions.listDueAutomations(Date.now() + 365 * 24 * 60 * 60_000).some((automation) => automation.id === byBot.id), false);
  const last = sessions.listAutomationRuns({ automationId: byBot.id, limit: 1 })[0];
  assert.deepEqual([last.status, last.error], ['failed', 'The bot that ran this automation no longer exists.']);
  // Enabled again by the person: the reason goes, and the count starts over.
  after = sessions.setAutomationEnabled(byBot.id, true);
  assert.deepEqual([after.enabled, after.pausedReason], [true, null]);
  assert.ok(after.nextRunAt);
  await scheduler.runNow(byBot.id);
  assert.equal(sessions.getAutomation(byBot.id).enabled, true, 'one more failure does not pause it at once');
  // A good run starts the count again too.
  botAnswer = () => ({ options: { provider: 'kimi' }, folder: tmp, context: '', assign: () => {} });
  await scheduler.runNow(byBot.id);
  assert.equal(started.at(-1).payload.kimiPermissionMode, 'yolo');
  sessions.finishAutomationRun(started.at(-1).payload.automationRunId, 'completed');
  botAnswer = () => ({ error: 'gone' });
  await scheduler.runNow(byBot.id);
  await scheduler.runNow(byBot.id);
  assert.equal(sessions.getAutomation(byBot.id).enabled, true);
  // Paused by the person: no reason is shown, and saving it enabled again clears nothing it should keep.
  after = sessions.setAutomationEnabled(byBot.id, false);
  assert.deepEqual([after.enabled, after.pausedReason], [false, null]);

  // ---- A run cut short by the app closing ----
  const once = sessions.saveAutomation({ name: 'Interrupted', prompt: 'Do it.', schedule: DAILY, botId: 'bot-1' });
  sessions.createAutomationRun(once.id);
  assert.equal(sessions.hasRunningAutomationRun(once.id), true);
  const before = changes;
  // Another scheduler, as after a restart: it closes what was left running, and does not count it.
  const restarted = new AutomationScheduler(async () => null, () => void (changes += 1), () => ({ error: 'gone' }), 60 * 60_000);
  restarted.start();
  restarted.stop();
  assert.equal(sessions.hasRunningAutomationRun(once.id), false);
  assert.ok(changes > before);
  const cut = sessions.listAutomationRuns({ automationId: once.id, limit: 1 })[0];
  assert.deepEqual([cut.status, cut.error], ['failed', 'Aegis was closed while it ran.']);
  assert.deepEqual([sessions.getAutomation(once.id).failureCount, sessions.getAutomation(once.id).enabled], [0, true]);

  // ---- A bot that is gone takes what it ran with it ----
  assert.equal(sessions.deleteAutomationsOfBot('bot-1'), 2);
  assert.deepEqual(sessions.listAutomations().map((automation) => automation.name), ['Dependency check']);
  assert.equal(sessions.deleteAutomationsOfBot('bot-1'), 0);

  console.log('automations: all passed');
  process.exit(0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
