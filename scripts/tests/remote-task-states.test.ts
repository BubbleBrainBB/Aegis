// Task states for paired phones: what the window reports, and what the main
// process keeps of a report.
import assert from 'node:assert/strict';
import { parseTaskStates, sameTaskStates } from '../../src/shared/remote/task-state';
import { taskStatesOf, type TaskStateSources } from '../../src/ui/utils/task-state';
import type { SessionView } from '../../src/ui/types';

const session = (id: string, extra: Partial<SessionView> = {}): SessionView =>
  ({ id, title: id, status: 'idle', messages: [], permissionRequests: [], hydrated: true, updatedAt: 10, createdAt: 1, ...extra }) as SessionView;
const sources = (extra: Partial<TaskStateSources> = {}): TaskStateSources => ({
  organization: { sessions: {} },
  prsBySession: {},
  worktrees: { settledWorktrees: new Set<string>(), settledCheckedAt: 0 },
  workflowSessions: new Set<string>(),
  workflowWaiting: new Set<string>(),
  ...extra,
});

const sessions = Object.fromEntries(
  [
    session('done'),
    session('running', { status: 'running' }),
    session('asked', { permissionRequests: [{ toolUseId: 't', toolName: 'Bash', input: {} }] as SessionView['permissionRequests'] }),
    session('unread'),
    session('finished', { runtimeNotice: 'completed' }),
    session('workflow'),
    session('draft', { isDraft: true }),
    session('member', { hiddenFromThreads: true, status: 'running' }),
  ].map((entry) => [entry.id, entry])
);
const states = taskStatesOf(
  sessions,
  sources({
    organization: { sessions: { unread: { unread: true } } } as TaskStateSources['organization'],
    workflowSessions: new Set(['workflow']),
  })
);
assert.deepEqual(states, {
  done: 'completed',
  running: 'running',
  asked: 'needs-input',
  unread: 'review',
  finished: 'review',
  workflow: 'running',
});

// The main process keeps only states it knows, of ids that can be a task's.
const parsed = parseTaskStates({ ...states, odd: 'paused', number: 3, ['x'.repeat(201)]: 'review' });
assert.deepEqual(Object.fromEntries(parsed), states);
for (const bad of [null, undefined, 'review', 4, ['review']]) assert.equal(parseTaskStates(bad).size, 0);
assert.equal(sameTaskStates(parsed, parseTaskStates(states)), true);
assert.equal(sameTaskStates(parsed, parseTaskStates({ ...states, done: 'review' })), false);
assert.equal(sameTaskStates(parsed, parseTaskStates({ ...states, more: 'review' })), false);
assert.equal(sameTaskStates(new Map(), new Map()), true);

console.log('remote task states: ok');
