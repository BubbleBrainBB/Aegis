import assert from 'node:assert/strict';
import { toPermissionCard, type PermissionCardModel } from '../../src/ui/utils/permission-card';
import { buildQoderCardHints, describeQoderRememberScope } from '../../src/electron/libs/provider/qoder-approval';
import type { PermissionRequestPayload } from '../../src/ui/types';

// One card for every agent: each request fills the same slots (header,
// reason, subject, choices), choices keep one order, and a choice an agent
// can't honor is left out rather than shown.

const card = (input: unknown, agent: string, toolName = 'Bash'): PermissionCardModel =>
  toPermissionCard({ sessionId: 's', toolUseId: 't', toolName, input } as PermissionRequestPayload, agent);
/** A Qoder request as the host relays it: Qoder's own arguments plus display-only hints. */
const qoderCard = (
  toolName: string,
  input: Record<string, unknown>,
  cwd: string,
  options: Parameters<typeof buildQoderCardHints>[3]
): PermissionCardModel => {
  const hints = buildQoderCardHints(toolName, input, cwd, options);
  return toPermissionCard({ sessionId: 's', toolUseId: 't', toolName, input, ...(hints ? { card: hints } : {}) } as PermissionRequestPayload, 'Qoder');
};
const labels = (model: PermissionCardModel) => model.choices.map((choice) => choice.label);

// ── Claude: reason, full command, folder, decline note ───────────────────
const claude = card({
  kind: 'codex-approval', approvalKind: 'command', method: 'claude.canUseTool', question: 'Allow Claude to run this command?',
  title: 'Claude Bash approval', toolName: 'Bash', command: 'npm install -D vitest && npx vitest run', cwd: '/Users/dev/coworker',
  filePath: null, permissionSummary: ['Install vitest and run the UI tests'], canAllowForSession: true,
  rememberScope: 'Only this exact command, in this task', acceptsDeclineMessage: true,
}, 'Claude');
assert.equal(claude.action, 'wants to run a command');
assert.equal(claude.reason, 'Install vitest and run the UI tests', "Claude's description is the reason");
assert.deepEqual(claude.subject, { kind: 'command', command: 'npm install -D vitest && npx vitest run', cwd: '/Users/dev/coworker' }, 'paths stay exactly as sent');
assert.deepEqual(labels(claude), ['Yes, run it', "Yes, and don't ask again", 'No, tell Claude what to do instead…']);
assert.equal(claude.choices[1].description, 'Only this exact command, in this task');
assert.deepEqual(claude.choices[1].result, { behavior: 'allow', scope: 'session' });
assert.equal(claude.choices[2].takesNote, true);
assert.equal(claude.defaultIndex, 0);
assert.equal(claude.declineResult.behavior, 'deny');
assert.equal(claude.stopResult.message, 'The user stopped this turn.');

// Flagged by Claude Code, no "always" rule: opens on No.
const flagged = card({
  kind: 'codex-approval', approvalKind: 'command', method: 'claude.canUseTool', question: 'q', title: 't', toolName: 'Bash',
  command: 'git clean -fdx', canAllowForSession: false, defaultToNo: true, acceptsDeclineMessage: true,
}, 'Claude');
assert.deepEqual(labels(flagged), ['Yes, run it', 'No, tell Claude what to do instead…'], 'no rule, no "don\'t ask again"');
assert.equal(flagged.risky, true);
assert.equal(flagged.defaultIndex, 1, 'a flagged request opens on No');

// ── Codex: reason, session scope, no decline note ────────────────────────
const codex = card({
  kind: 'codex-approval', approvalKind: 'command', method: 'item/commandExecution/requestApproval', question: 'Codex wants to run a command',
  title: 'Codex wants to run a command', toolName: 'commandExecution', reason: 'Needs network access to download browsers',
  command: 'npx playwright install chromium', cwd: '/Users/dev/coworker/apps/web', canAllowForSession: true,
}, 'Codex');
assert.equal(codex.reason, 'Needs network access to download browsers');
assert.deepEqual(labels(codex), ['Yes, run it', "Yes, and don't ask again", 'No']);
assert.equal(codex.choices[1].description, 'For the rest of this session');
assert.equal(codex.choices[2].takesNote, undefined, 'Codex takes no decline note');

const codexFiles = card({
  kind: 'codex-approval', approvalKind: 'file-change', method: 'item/fileChange/requestApproval', question: 'q', title: 't',
  toolName: 'fileChange', files: ['/Users/dev/a.ts', '/Users/dev/b.ts'], canAllowForSession: true,
}, 'Codex');
assert.equal(codexFiles.action, 'wants to change files');
assert.deepEqual(codexFiles.subject, { kind: 'code', text: '/Users/dev/a.ts\n/Users/dev/b.ts' });

// Codex's reason and the access it asks for are both shown; a folder grant
// stays visible next to the files it covers.
const codexGrants = card({
  kind: 'codex-approval', approvalKind: 'command', method: 'item/commandExecution/requestApproval', question: 'q', title: 't',
  toolName: 'commandExecution', reason: 'Fetch the fixtures', command: 'curl -O https://example.com/f.json',
  permissionSummary: ['Network access', 'Write /tmp/fixtures'], canAllowForSession: true,
}, 'Codex');
assert.equal(codexGrants.reason, 'Fetch the fixtures');
assert.deepEqual(codexGrants.grants, ['Network access', 'Write /tmp/fixtures'], 'requested access is not dropped');
const codexRoot = card({
  kind: 'codex-approval', approvalKind: 'file-change', method: 'item/fileChange/requestApproval', question: 'q', title: 't',
  toolName: 'fileChange', files: ['/repo/src/a.ts'], filePath: '/repo', grantRoot: '/repo', canAllowForSession: true,
}, 'Codex');
assert.deepEqual(codexRoot.subject, { kind: 'code', text: '/repo/src/a.ts' });
assert.deepEqual(codexRoot.grants, ['Write access to /repo'], 'a folder grant shows beside the files');
const codexRootOnly = card({
  kind: 'codex-approval', approvalKind: 'file-change', method: 'item/fileChange/requestApproval', question: 'q', title: 't',
  toolName: 'fileChange', filePath: '/repo', grantRoot: '/repo', canAllowForSession: true,
}, 'Codex');
assert.deepEqual(codexRootOnly.subject, { kind: 'code', text: '/repo' });
assert.equal(codexRootOnly.action, 'wants write access to a folder');
assert.deepEqual(codexRootOnly.grants, ['Write access to /repo'], 'a folder grant is always disclosed');
assert.equal(claude.grants, undefined, "Claude's summary is its description, not a grant");

// ── Qoder: built by its adapter in the same shape ────────────────────────
assert.equal(describeQoderRememberScope(undefined), undefined);
assert.equal(
  describeQoderRememberScope([{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'pnpm test:*' }], behavior: 'allow', destination: 'session' }]),
  'Allows Bash(pnpm test:*), in this task'
);
assert.equal(
  describeQoderRememberScope([{ type: 'addRules', rules: [{ toolName: 'Bash' }], behavior: 'allow', destination: 'localSettings' }]),
  "Allows Bash, saved to this project's local Qoder settings",
  'a rule saved to settings says so'
);
assert.equal(
  describeQoderRememberScope([
    { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'a' }], behavior: 'allow', destination: 'session' },
    { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'b' }, { toolName: 'Bash', ruleContent: 'c' }], behavior: 'allow', destination: 'userSettings' },
  ]),
  'Allows Bash(a), in this task; allows Bash(b), Bash(c), saved to your Qoder settings',
  'each update keeps its own destination'
);
assert.equal(
  describeQoderRememberScope([{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }]),
  'Switches Qoder to acceptEdits mode, in this task',
  'a mode change says it changes the mode'
);
assert.equal(
  describeQoderRememberScope([{ type: 'addDirectories', directories: ['/data'], destination: 'localSettings' }]),
  "Adds /data to the folders Qoder may use, saved to this project's local Qoder settings"
);
assert.equal(
  describeQoderRememberScope([{ type: 'addRules', rules: [{ toolName: 'WebFetch' }], behavior: 'deny', destination: 'session' }]),
  'Blocks WebFetch, in this task'
);
assert.equal(
  describeQoderRememberScope([
    { type: 'addRules', rules: [{ toolName: 'Bash' }], behavior: 'allow', destination: 'session' },
    { type: 'removeRules', rules: [{ toolName: 'Bash' }], behavior: 'allow', destination: 'userSettings' },
  ]),
  undefined,
  'an update the card cannot describe exactly means no "don\'t ask again"'
);
assert.equal(describeQoderRememberScope([{ type: 'addRules', rules: [{ toolName: 'Bash' }], behavior: 'allow', destination: 'somewhereNew' }]), undefined);
const qoderPersistent = qoderCard('Bash', { command: 'ls' }, '/tmp', {
  suggestions: [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'ls' }], behavior: 'allow', destination: 'userSettings' }],
});
assert.equal(qoderPersistent.choices[1].description, 'Allows Bash(ls), saved to your Qoder settings', 'a saved rule says where it is saved');
const qoderVague = qoderCard('Bash', { command: 'ls' }, '/tmp', {
  suggestions: [{ type: 'replaceRules', rules: [], behavior: 'allow', destination: 'userSettings' }],
});
assert.deepEqual(labels(qoderVague), ['Yes, run it', 'No, tell Qoder what to do instead…'], 'no describable rule, no "don\'t ask again"');
const qoder = qoderCard('Bash', { command: 'pnpm test -- --filter sidebar' }, '/Users/dev/coworker', {
  suggestions: [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'pnpm test:*' }], behavior: 'allow', destination: 'session' }],
  description: 'Run the sidebar tests',
});
assert.equal(qoder.reason, 'Run the sidebar tests');
assert.deepEqual(qoder.subject, { kind: 'command', command: 'pnpm test -- --filter sidebar', cwd: '/Users/dev/coworker' });
assert.deepEqual(labels(qoder), ['Yes, run it', "Yes, and don't ask again", 'No, tell Qoder what to do instead…']);
assert.equal(qoder.choices[1].description, 'Allows Bash(pnpm test:*), in this task');
assert.deepEqual(qoder.choices[1].result, { behavior: 'allow', scope: 'session' });
const qoderNoRule = qoderCard('Bash', { command: 'ls' }, '/tmp', {});
assert.deepEqual(labels(qoderNoRule), ['Yes, run it', 'No, tell Qoder what to do instead…'], 'nothing to remember, no row');
// Hints are display only: the tool arguments are never rewritten.
const rawArgs = { command: 'ls', run_in_background: true };
buildQoderCardHints('Bash', rawArgs, '/tmp', {});
assert.deepEqual(rawArgs, { command: 'ls', run_in_background: true });
assert.equal(buildQoderCardHints('AskUserQuestion', { questions: [] }, '/tmp', {}), undefined, 'questions go to the question card');
assert.equal(buildQoderCardHints('ExitPlanMode', { plan: '1. Do it' }, '/tmp', {}), undefined, 'plan approvals keep their own card');

// ── ACP agents: fixed order whatever order they send ─────────────────────
const antigravity = card({
  kind: 'acp-permission', provider: 'antigravity', question: 'rm -rf .next && npm run build', title: 'Run command', toolName: 'run_command',
  options: [
    { optionId: 'allow_always', name: 'Always allow', kind: 'allow_always' },
    { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
    { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
  ],
  toolCall: { title: 'Run command', rawInput: { command: 'rm -rf .next && npm run build' } },
}, 'Antigravity');
assert.equal(antigravity.action, 'wants to run a command');
assert.deepEqual(labels(antigravity), ['Yes, run it', "Yes, and don't ask again", 'No'], '1 is always "just this once"');
assert.deepEqual(antigravity.choices.map((c) => c.result.updatedInput?.optionId), ['allow', 'allow_always', 'deny']);
assert.equal(antigravity.choices[1].description, 'Always allow', "the agent's own words for the scope");
assert.deepEqual(antigravity.declineResult.updatedInput, { optionId: 'deny' }, 'Esc answers with the reject option');

// A persistent reject is never Esc's or Stop turn's answer, and lists last.
const rejectAlwaysFirst = card({
  kind: 'acp-permission', provider: 'devin', question: 'rm x', title: 'Run rm', toolName: 'exec',
  options: [
    { optionId: 'reject_always', name: 'Always reject', kind: 'reject_always' },
    { optionId: 'reject_once', name: 'Reject', kind: 'reject_once' },
    { optionId: 'allow_once', name: 'Allow', kind: 'allow_once' },
  ],
  toolCall: { rawInput: { command: 'rm x' } },
}, 'Devin');
assert.deepEqual(rejectAlwaysFirst.declineResult.updatedInput, { optionId: 'reject_once' });
assert.deepEqual(rejectAlwaysFirst.stopResult.updatedInput, { optionId: 'reject_once' });
assert.deepEqual(labels(rejectAlwaysFirst), ['Yes, run it', 'No', "No, and don't ask again"], 'the one-time No comes first');
const onlyRejectAlways = card({
  kind: 'acp-permission', provider: 'devin', question: 'rm x', title: 'Run rm', toolName: 'exec',
  options: [{ optionId: 'allow_once', name: 'Allow', kind: 'allow_once' }, { optionId: 'reject_always', name: 'Always reject', kind: 'reject_always' }],
  toolCall: { rawInput: { command: 'rm x' } },
}, 'Devin');
assert.equal(onlyRejectAlways.declineResult.updatedInput, undefined, 'no one-time reject: the adapter cancels instead');

// An agent that sends no options still gets a card with a way out.
const noOptions = card({ kind: 'acp-permission', provider: 'grok', question: 'Do it?', title: 'Do it?', toolName: 'Tool', options: [] }, 'Grok');
assert.deepEqual(labels(noOptions), ['Dismiss']);
assert.equal(noOptions.choices[0].result.behavior, 'deny');
assert.equal(antigravity.reason, undefined, 'no reason sent, no reason line');

const kimi = card({
  kind: 'acp-permission', provider: 'kimi', question: 'Run shell command', title: 'Run shell command', toolName: 'Shell',
  options: [
    { optionId: 'approved', name: 'Allow', kind: 'allow_once' },
    { optionId: 'approved_session', name: 'Allow for this session', kind: 'allow_always' },
    { optionId: 'rejected', name: 'Reject', kind: 'reject_once' },
  ],
  toolCall: { rawInput: { command: 'npm run db:migrate' } },
}, 'Kimi');
assert.deepEqual(kimi.subject, { kind: 'command', command: 'npm run db:migrate' });
assert.equal(kimi.choices[1].description, 'Allow for this session');

// ── A one-shot grant, with the runtime's reason beside the command
const oneTimeCard = card({
  kind: 'acp-permission', provider: 'deepseek', question: 'Write the proof file', title: '', toolName: 'bash',
  reason: 'escalate sandbox to danger-full-access: Needs to write outside the workspace.',
  options: [
    { optionId: 'allowed-once', name: 'Allow once', kind: 'allow_once' },
    { optionId: 'rejected', name: 'Reject', kind: 'reject_once' },
  ],
  toolCall: { cwd: '/repo', rawInput: { command: 'printf x > /etc/proof', description: 'Write the proof file' } },
}, 'Agent', 'bash');
assert.equal(oneTimeCard.action, 'wants to run a command');
assert.deepEqual(oneTimeCard.subject, { kind: 'command', command: 'printf x > /etc/proof', cwd: '/repo' });
assert.equal(oneTimeCard.reason, 'escalate sandbox to danger-full-access: Needs to write outside the workspace.', 'why it asks is shown beside what it asks for');
assert.deepEqual(labels(oneTimeCard), ['Yes, run it', 'No'], 'no "don\'t ask again": the grant covers one call');
assert.deepEqual(oneTimeCard.choices[0].result, { behavior: 'allow', scope: 'once', updatedInput: { optionId: 'allowed-once' } });
assert.deepEqual(oneTimeCard.declineResult.updatedInput, { optionId: 'rejected' });
assert.equal(card({ kind: 'acp-permission', provider: 'grok', question: 'Do it?', title: 'Do it?', toolName: 'Tool', options: [] }, 'Grok').reason, undefined, 'an agent that gives no reason gets no reason line');

const devin = card({
  kind: 'acp-permission', provider: 'devin', question: 'curl https://example.com', title: 'Run curl', toolName: 'exec',
  options: [
    { optionId: 'allow_once', name: 'Allow', kind: 'allow_once' },
    { optionId: 'allow_session', name: 'Allow curl (session)', kind: 'allow_always' },
    { optionId: 'reject_once', name: 'Reject', kind: 'reject_once' },
  ],
  toolCall: { _meta: { 'cognition.ai/editableCommand': 'curl https://example.com' } },
}, 'Devin');
assert.deepEqual(devin.subject, { kind: 'command', command: 'curl https://example.com' });
assert.equal(devin.choices[1].description, 'Allow curl (session)');

const opencode = card({
  kind: 'acp-permission', provider: 'opencode', question: 'OpenCode wants to bash: git push', title: 'OpenCode wants to bash: git push', toolName: 'Bash',
  options: [
    { optionId: 'once', name: 'Approve once', kind: 'allow_once' },
    { optionId: 'always', name: 'Always allow', kind: 'allow_always', description: 'Save an OpenCode rule that allows matching actions without asking again.' },
    { optionId: 'reject', name: 'Reject', kind: 'reject' },
  ],
  toolCall: { action: 'bash', resources: ['git push origin main'] },
}, 'OpenCode');
assert.deepEqual(opencode.subject, { kind: 'command', command: 'git push origin main' }, 'OpenCode names the command as resources');
assert.equal(opencode.choices[1].description, 'Save an OpenCode rule that allows matching actions without asking again.');
assert.equal(opencode.choices[2].kind, 'reject');

// Grok: only a title, so the subject falls back to text.
const grok = card({
  kind: 'acp-permission', provider: 'grok', question: 'Run shell command: docker compose up -d', title: 'Run shell command: docker compose up -d',
  toolName: 'Run shell command: docker compose up -d',
  options: [{ optionId: 'ok', name: 'Allow', kind: 'allow_once' }, { optionId: 'no', name: 'Reject', kind: 'reject_once' }],
  toolCall: {},
}, 'Grok');
assert.equal(grok.action, 'wants your approval', 'a free-text title is not a tool name');
assert.deepEqual(grok.subject, { kind: 'text', text: 'Run shell command: docker compose up -d' });
assert.deepEqual(labels(grok), ['Yes, allow it', 'No']);

// Bubble: its own request carries the command, and a reject takes feedback.
const bubble = card({
  kind: 'acp-permission', provider: 'bubble', question: 'Run command: make test', title: 'Run command: make test', toolName: 'Bash',
  options: [{ optionId: 'approve', name: 'Approve', kind: 'allow_once' }, { optionId: 'reject', name: 'Reject', kind: 'reject_once' }],
  toolCall: { type: 'bash', command: 'make test' },
}, 'Bubble');
assert.deepEqual(bubble.subject, { kind: 'command', command: 'make test' });
assert.deepEqual(labels(bubble), ['Yes, run it', 'No, tell Bubble what to do instead…']);
assert.deepEqual(bubble.choices[1].result.updatedInput, { optionId: 'reject' });

const trust = card({
  kind: 'acp-permission', provider: 'bubble', toolName: 'ProjectTrust', title: 'Trust Bubble project configuration',
  question: 'Trust the configuration in /p?\nhooks', options: [
    { optionId: 'approve', name: 'Trust configuration', kind: 'allow_once' },
    { optionId: 'reject', name: 'Keep disabled', kind: 'reject_once' },
  ],
}, 'Bubble', 'ProjectTrust');
assert.equal(trust.marker, 'bubble-project-trust');
assert.deepEqual(labels(trust), ['Yes, trust it', 'No, keep it disabled']);

// Kimi's free-form question: the options are answers, in its order.
const kimiQuestion = card({
  kind: 'acp-permission', provider: 'kimi', question: 'Which database?', title: 'Which database?', toolName: 'Question',
  options: [{ optionId: 'Postgres', name: 'Postgres' }, { optionId: 'SQLite', name: 'SQLite', description: 'Local file' }],
}, 'Kimi', 'Question');
assert.equal(kimiQuestion.action, 'is asking');
assert.deepEqual(labels(kimiQuestion), ['Dismiss'], 'Kimi cannot take an answer for this shape, so none is offered');
assert.match((kimiQuestion.subject as { text: string }).text, /Which database\?\n\n• Postgres\n• SQLite — Local file/);
assert.equal(kimiQuestion.choices[0].result.behavior, 'deny');

// ── Computer use, browser, simulator, raw input ──────────────────────────
const computer = card({
  kind: 'computer-use', question: 'Click Save', title: 't', server: null, toolName: 'click', toolTitle: null, app: 'Safari',
  mutating: true, code: null, params: {}, paramLines: [{ label: 'Element', value: 'Save' }], canAllowForSession: true, canAllowUntilRevoked: true,
}, 'Codex', 'click');
assert.equal(computer.action, 'wants to use Safari');
assert.deepEqual(labels(computer), ['Yes, allow it', "Yes, and don't ask again", 'Yes, until I revoke it', 'No']);
assert.deepEqual(computer.choices[2].result, { behavior: 'allow', scope: 'once', computerUseGrant: 'until-revoked' });

const browser = card({ kind: 'browser-navigation', question: 'Allow the agent to open example.com in the session browser?', url: 'https://example.com' }, 'Claude', 'browser_use');
assert.deepEqual(browser.subject, { kind: 'code', text: 'https://example.com' });
assert.equal(browser.reason, 'Allow the agent to open example.com in the session browser?', 'the consent wording stays');
const simulator = card({ kind: 'ios-simulator-device', question: 'It can tap, type and take screenshots.', device: 'iPhone 17 Pro · iOS 26.1' }, 'Claude', 'ios_simulator');
assert.equal(simulator.marker, 'ios-simulator-consent');
assert.equal(simulator.reason, 'It can tap, type and take screenshots.');

const external = card({ kind: 'external-file-access', question: 'Write this external file?', filePath: '/Users/other/a.txt', cwd: '/repo', toolName: 'Write' }, 'Claude', 'Write');
assert.deepEqual(external.subject, { kind: 'code', text: '/Users/other/a.txt' }, "another account's path is not shown as ~");
assert.equal(external.choices.at(-1)?.takesNote, true, "Claude reads the external-file deny message");

const raw = card({ command: 'ls -la' }, 'The agent', 'Bash');
assert.deepEqual(raw.subject, { kind: 'command', command: 'ls -la' });
assert.deepEqual(labels(raw), ['Yes, run it', 'No']);


// ── Review round 2 ───────────────────────────────────────────────────────
const failures: string[] = [];
const check = (name: string, fn: () => void) => { try { fn(); } catch (error) { failures.push(`${name}: ${(error as Error).message.split('\n')[0]}`); } };

check('ACP-DECLINE: a kind decides, not words inside the id', () => {
  const model = card({
    kind: 'acp-permission', provider: 'grok', question: 'q', title: 'Run job', toolName: 'run_command',
    options: [{ optionId: 'allow-rejected-job', name: 'Allow', kind: 'allow_once' }, { optionId: 'no', name: 'Reject', kind: 'reject_once' }],
    toolCall: { rawInput: { command: 'retry-job' } },
  }, 'Grok');
  assert.deepEqual(labels(model), ['Yes, run it', 'No']);
  assert.deepEqual(model.declineResult.updatedInput, { optionId: 'no' });
});

check('CODEX-GRANT-ROOT: a folder grant without files is write access, said so', () => {
  const model = card({
    kind: 'codex-approval', approvalKind: 'file-change', method: 'item/fileChange/requestApproval', question: 'q', title: 't',
    toolName: 'fileChange', filePath: '/repo', grantRoot: '/repo', canAllowForSession: true,
  }, 'Codex');
  assert.equal(model.action, 'wants write access to a folder');
  assert.deepEqual(model.grants, ['Write access to /repo']);
});

check('FILE-OPERATION: Qoder Read is not an edit', () => {
  const model = qoderCard('Read', { file_path: '/etc/hosts' }, '/tmp', {});
  assert.equal(model.action, 'wants to read a file');
  assert.deepEqual(model.subject, { kind: 'code', text: '/etc/hosts' });
});
check('FILE-OPERATION: Claude Delete names the tool', () => {
  const model = card({
    kind: 'codex-approval', approvalKind: 'file-change', method: 'claude.canUseTool', question: 'Allow Claude to use Delete on this file?',
    title: 'Claude Delete approval', toolName: 'Delete', command: null, filePath: '/repo/a.txt', canAllowForSession: false, acceptsDeclineMessage: true,
  }, 'Claude', 'Delete');
  assert.equal(model.action, 'wants to use Delete');
});
check('PAGE-WRITE: a page write is worded, its page the subject, and "don\'t ask again" says what it covers', () => {
  const model = card({
    kind: 'codex-approval', approvalKind: 'tool', method: 'claude.canUseTool', question: 'Aegis Pages spec',
    title: 'Claude mcp__aegis-sessions__page_update approval', toolName: 'mcp__aegis-sessions__page_update', command: null, filePath: null,
    canAllowForSession: true, rememberScope: 'Every change to a page, in this task', acceptsDeclineMessage: true,
  }, 'Claude Code', 'mcp__aegis-sessions__page_update');
  assert.equal(model.action, 'wants to change a page');
  assert.deepEqual(model.subject, { kind: 'text', text: 'Aegis Pages spec' });
  assert.equal(model.choices.find((choice) => choice.kind === 'allow_always')?.description, 'Every change to a page, in this task');
  // An agent whose request is the tool's own arguments.
  const raw = toPermissionCard({ toolUseId: 't', toolName: 'aegis-design__page_create', input: { title: 'Notes' } } as never, 'Antigravity');
  assert.equal(raw.action, 'wants to create a page');
});
check('FILE-OPERATION: Claude Edit stays an edit', () => {
  const model = card({
    kind: 'codex-approval', approvalKind: 'file-change', method: 'claude.canUseTool', question: 'q', title: 't', toolName: 'Edit',
    filePath: '/repo/a.ts', canAllowForSession: true, acceptsDeclineMessage: true,
  }, 'Claude', 'Edit');
  assert.equal(model.action, 'wants to edit a file');
});

check("PROVIDER-PROMPT: Claude Code's own title is kept", () => {
  const model = card({
    kind: 'codex-approval', approvalKind: 'tool', method: 'claude.canUseTool', question: 'Claude wants to fetch https://example.com/docs',
    title: 'Claude WebFetch approval', toolName: 'WebFetch', command: null, filePath: null, canAllowForSession: true, acceptsDeclineMessage: true,
  }, 'Claude', 'WebFetch');
  assert.deepEqual(model.subject, { kind: 'text', text: 'Claude wants to fetch https://example.com/docs' });
});
check('PROVIDER-PROMPT: a generic question adds nothing', () => {
  const model = card({
    kind: 'codex-approval', approvalKind: 'tool', method: 'claude.canUseTool', question: 'Allow Claude to use WebFetch?',
    title: 'Claude WebFetch approval', toolName: 'WebFetch', command: null, filePath: null, canAllowForSession: true,
  }, 'Claude', 'WebFetch');
  assert.equal(model.subject, undefined);
});
check("PROVIDER-PROMPT: Qoder's title and decision reason reach the card", () => {
  const model = qoderCard('WebFetch', { url: 'https://example.com' }, '/tmp', {
    title: 'Fetch https://example.com', decisionReason: 'WebFetch needs approval in this project',
  });
  assert.deepEqual(model.subject, { kind: 'text', text: 'Fetch https://example.com' });
  assert.equal(model.reason, 'WebFetch needs approval in this project');
});

check('KIMI-QUESTION: only Kimi gets the dismiss-only card', () => {
  const model = card({
    kind: 'acp-permission', provider: 'grok', question: 'Question', title: 'Question', toolName: 'Question',
    options: [{ optionId: 'ok', name: 'Allow', kind: 'allow_once' }, { optionId: 'no', name: 'Reject', kind: 'reject_once' }],
  }, 'Grok', 'Question');
  assert.deepEqual(labels(model), ['Yes, allow it', 'No']);
});

check('QODER-LOOKUP: inherited keys are unknown', () => {
  assert.equal(describeQoderRememberScope([{ type: 'addRules', rules: [{ toolName: 'Bash' }], behavior: 'allow', destination: 'constructor' }]), undefined);
  assert.equal(describeQoderRememberScope([{ type: 'addRules', rules: [{ toolName: 'Bash' }], behavior: 'toString', destination: 'session' }]), undefined);
});

check('COMMAND-FIDELITY: the command is shown exactly', () => {
  const model = card({
    kind: 'codex-approval', approvalKind: 'command', method: 'claude.canUseTool', question: 'q', title: 't', toolName: 'Bash',
    command: 'touch name\\ ', canAllowForSession: true,
  }, 'Claude');
  assert.deepEqual(model.subject, { kind: 'command', command: 'touch name\\ ' });
});

check('REMOTE-NOTE: no note field when the answer goes to another Mac', () => {
  const model = toPermissionCard({
    sessionId: 's', toolUseId: 't', toolName: 'Bash', remote: true,
    input: { kind: 'codex-approval', approvalKind: 'command', method: 'claude.canUseTool', question: 'q', title: 't', toolName: 'Bash', command: 'ls', canAllowForSession: true, acceptsDeclineMessage: true },
  } as PermissionRequestPayload, 'Claude');
  assert.deepEqual(labels(model), ['Yes, run it', "Yes, and don't ask again", 'No']);
});

check('REMOTE-ALLOW-ON: a request the other Mac allows only on itself offers no allow', () => {
  // What a Mac Mini sent for Codex's Computer use asking for an app, as a MacBook controlling it received it.
  const computerUse = {
    kind: 'computer-use', question: 'Allow ChatGPT to use Electron?', title: 'Allow ChatGPT to use Electron?', server: 'aegis-computer-use',
    toolName: 'Computer Use', toolTitle: null, app: null, mutating: true, code: null, params: {}, paramLines: [],
    canAllowForSession: false, canAllowUntilRevoked: false,
  };
  const request = { sessionId: 's', toolUseId: 't', toolName: 'Computer Use', remote: true, input: computerUse };
  const held = toPermissionCard({ ...request, allowOn: 'BubbleBrain’s Mac Mini' } as PermissionRequestPayload, 'Codex');
  assert.deepEqual(labels(held), ['No']);
  assert.ok(held.choices.every((choice) => choice.result.behavior === 'deny'), 'nothing on the card allows');
  assert.equal(held.choices[0].primaryLabel, 'Decline');
  assert.equal(held.defaultIndex, 0);
  assert.equal(held.allowOn, 'BubbleBrain’s Mac Mini');
  assert.equal(held.declineResult.behavior, 'deny');
  assert.equal(held.stopResult.behavior, 'deny');
  assert.deepEqual(held.subject, { kind: 'details', text: 'Allow ChatGPT to use Electron?', lines: [] }, 'what is asked still shows');

  // Every allow goes, the persistent ones too; a flagged request keeps its flag.
  const grantable = toPermissionCard({
    ...request, allowOn: 'Mac mini', input: { ...computerUse, canAllowForSession: true, canAllowUntilRevoked: true, app: 'Notes' },
  } as PermissionRequestPayload, 'Codex');
  assert.deepEqual(labels(grantable), ['No']);
  const flaggedThere = toPermissionCard({
    sessionId: 's', toolUseId: 't', toolName: 'Bash', remote: true, allowOn: 'Mac mini',
    input: { kind: 'codex-approval', approvalKind: 'command', method: 'claude.canUseTool', question: 'q', title: 't', toolName: 'Bash', command: 'git clean -fdx', canAllowForSession: true, defaultToNo: true, acceptsDeclineMessage: true },
  } as PermissionRequestPayload, 'Claude');
  assert.deepEqual(labels(flaggedThere), ['No']);
  assert.equal(flaggedThere.defaultIndex, 0);
  assert.equal(flaggedThere.risky, true);
  // An agent that sent no way to decline still gets one.
  const noOptions = toPermissionCard({
    sessionId: 's', toolUseId: 't', toolName: 'Bash', remote: true, allowOn: 'Mac mini',
    input: { kind: 'acp-permission', provider: 'devin', question: 'q', title: 't', toolName: 'Bash', options: [{ optionId: 'once', name: 'Allow', kind: 'allow_once' }] },
  } as PermissionRequestPayload, 'Devin');
  assert.deepEqual(noOptions.choices.map((choice) => [choice.kind, choice.result.behavior]), [['reject', 'deny']]);

  // The same request where the other Mac does take the allow, and on this Mac itself: unchanged.
  const open = toPermissionCard(request as PermissionRequestPayload, 'Codex');
  assert.deepEqual(labels(open), ['Yes, allow it', 'No']);
  assert.equal(open.allowOn, undefined);
  const local = toPermissionCard({ ...request, remote: undefined, allowOn: 'ignored without remote' } as PermissionRequestPayload, 'Codex');
  assert.equal(local.choices[0].result.behavior, 'allow');
  assert.equal(local.allowOn, undefined);
});

check('OPENCODE-DIRECTORY: outside-folder access is not a command', () => {
  const model = card({
    kind: 'acp-permission', provider: 'opencode', question: 'OpenCode wants to external_directory: /outside/**', title: 'OpenCode wants to external_directory: /outside/**', toolName: 'Bash',
    options: [
      { optionId: 'once', name: 'Approve once', kind: 'allow_once' },
      { optionId: 'always', name: 'Always allow', kind: 'allow_always', description: 'Save an OpenCode rule that allows matching actions without asking again.' },
      { optionId: 'reject', name: 'Reject', kind: 'reject' },
    ],
    toolCall: { action: 'external_directory', resources: ['/outside/**'] },
  }, 'OpenCode');
  assert.equal(model.action, 'wants a folder outside the project');
  assert.deepEqual(model.subject, { kind: 'code', text: '/outside/**' });
  assert.deepEqual(labels(model), ['Yes, allow it', "Yes, and don't ask again", 'No']);
});
check('OPENCODE-DIRECTORY: a bash action still shows its command', () => {
  const model = card({
    kind: 'acp-permission', provider: 'opencode', question: 'q', title: 'q', toolName: 'Bash',
    options: [{ optionId: 'once', name: 'Approve once', kind: 'allow_once' }, { optionId: 'reject', name: 'Reject', kind: 'reject' }],
    toolCall: { action: 'bash', resources: ['git status'] },
  }, 'OpenCode');
  assert.deepEqual(model.subject, { kind: 'command', command: 'git status' });
});

check('LIVE-DEVIN: several "always" options keep the agent\'s own words as labels', () => {
  // As Devin 3000.x sent it on 2026-11-30 in accept-edits mode.
  const model = card({
    kind: 'acp-permission', provider: 'devin', question: 'touch created-by-devin.txt', title: 'Ran touch', toolName: 'Bash',
    options: [
      { optionId: 'allow_once', name: 'Allow', kind: 'allow_once' },
      { optionId: 'allow_session', name: 'Yes, allow `touch` commands (this session)', kind: 'allow_always' },
      { optionId: 'allow_always', name: 'Yes, always allow `touch` commands in `project`', kind: 'allow_always' },
      { optionId: 'allow_always_global', name: 'Yes, always allow `touch` commands in all projects', kind: 'allow_always' },
      { optionId: 'switch_bypass', name: 'Yes, switch to bypass mode', kind: 'allow_always' },
      { optionId: 'reject_once', name: 'Reject', kind: 'reject_once' },
    ],
    toolCall: { _meta: { 'cognition.ai/editableCommand': 'touch created-by-devin.txt' } },
  }, 'Devin');
  assert.deepEqual(labels(model), [
    'Yes, run it',
    'Yes, allow `touch` commands (this session)',
    'Yes, always allow `touch` commands in `project`',
    'Yes, always allow `touch` commands in all projects',
    'Yes, switch to bypass mode',
    'No',
  ]);
  assert.equal(model.choices[4].description, undefined, 'no repeated description under its own words');
  assert.deepEqual(model.choices[4].result.updatedInput, { optionId: 'switch_bypass' });
});

if (failures.length) {
  console.error('round 2 failures:\n- ' + failures.join('\n- '));
  process.exit(1);
}
console.log('permission card: ok');
