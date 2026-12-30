import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { MainBotWaitView } from '../../src/shared/main-bot';
import { EnvironmentWaitingSection, MainBotWaitLine, shortWaitReason, useMainBotWaitsStore } from '../../src/ui/components/main-bot/MainBotWaits';

const eof = 'Post "https://api.github.com/graphql": EOF';
const interrupted = 'GitHub connection interrupted.';
const retry = interrupted + ' Retrying automatically.';
const wait: MainBotWaitView = {
  id: 'w18', label: 'My Tasks PR #314', kind: 'pr', status: 'waiting',
  target: 'acme/app#314', url: 'https://github.com/acme/app/pull/314', waitsFor: 'checks pass or fail',
  by: null, expiresAt: null, createdAt: 1, checkedAt: 2, readAt: null, ended: null, facts: [],
  problem: eof, stands: '4 of 5 checks running',
};

assert.equal(shortWaitReason(eof, wait), retry);
assert.equal(shortWaitReason('Get "https://api.github.com/repos/acme/app/actions/runs/123": EOF', { ...wait, kind: 'run' }), retry);
assert.equal(shortWaitReason(eof), interrupted);
assert.equal(shortWaitReason(eof, { ...wait, by: 1 }), interrupted);
assert.equal(shortWaitReason(eof, { ...wait, expiresAt: 1 }), interrupted);
assert.equal(shortWaitReason(eof, { ...wait, kind: 'time' }), interrupted);
for (const status of ['cancelled', 'expired', 'fired', 'delivered'] as const) {
  assert.equal(shortWaitReason(eof, { ...wait, status }), interrupted);
}
for (const reason of ['Invalid ref: release/v1.2.3.', 'Missing field: check.name. See https://docs.github.com/actions.', 'Unexpected EOF in config.json']) {
  assert.equal(shortWaitReason(reason), reason);
}
assert.equal(shortWaitReason('Get "https://api.github.com/repos/a/b": HTTP 403'), 'GitHub denied access (HTTP 403).');
assert.equal(shortWaitReason('GitHub CLI is not signed in: run gh auth login'), 'GitHub CLI is signed out');
assert.equal(shortWaitReason('API rate limit exceeded (HTTP 403)'), 'GitHub is limiting requests');
assert.equal(shortWaitReason('GitHub 返回错误', wait), 'Could not check GitHub.');

// Zustand reads the initial snapshot during server rendering. Keep this fixture local to this test.
const initial = useMainBotWaitsStore.getInitialState();
const line = (failure?: string) => renderToStaticMarkup(
  <MainBotWaitLine toolName="wait_for" input={{ label: wait.label, pr: wait.target }}
    failed={!!failure} pending={false} resultText={failure ?? JSON.stringify({ waitId: wait.id })} />
);
const section = () => renderToStaticMarkup(<EnvironmentWaitingSection />);
initial.waits.push(wait);
try {
  for (const html of [line(), section()]) {
    assert.ok(html.includes(retry));
    assert.ok(html.includes('Post &quot;https://api.github.com/graphql&quot;: EOF'));
  }
  const failed = line(`Aegis could not read the pull request from GitHub just now (${eof}). No wait was made.`);
  assert.ok(failed.includes(interrupted));
  assert.doesNotMatch(failed, /Retrying automatically/);
  wait.problem = 'Get "https://user:secret@api.github.com/path?token=secret": HTTP 403. Authorization: Bearer secret';
  for (const html of [line(), section(), line(wait.problem)]) {
    assert.doesNotMatch(html, /secret|Retrying|checks failed/);
    assert.match(html, /HTTP 403/);
  }
  wait.problem = 'Failed: GH_TOKEN=secret, github_pat_secret, "password":"secret", Authorization: token secret';
  for (const html of [line(), section(), line(wait.problem)]) {
    assert.doesNotMatch(html, /secret/);
    assert.match(html, /redacted/);
  }
  wait.problem = null;
  wait.stands = '3 of 5 checks running';
  for (const html of [line(), section()]) {
    assert.match(html, /3 of 5 checks running/);
    assert.doesNotMatch(html, /Retrying|EOF|HTTP 403|wait-problem|--warning/);
  }
} finally {
  initial.waits.pop();
}
console.log('main-bot-wait-ui: ok');
