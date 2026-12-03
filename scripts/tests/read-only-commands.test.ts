// The allow-list a look-only run's shell commands are held to, and how a
// command is read out of a tool call. Run: npx tsx scripts/tests/read-only-commands.test.ts
import assert from 'node:assert/strict';
import { isReadToolName, readOnlyCommandRefusal, readOnlyToolRefusal, shellCommandOf } from '../../src/shared/read-only-commands';

const allowed = [
  'git status',
  'git log --oneline -20',
  'git -C /repo diff HEAD~1 -- src/a.ts',
  'git --no-pager show abc123',
  'git branch -a',
  'git branch --show-current',
  'git tag -l',
  'git remote -v',
  'git worktree list',
  'gh pr list --state open --json number,title',
  'gh pr view 260 --json statusCheckRollup',
  'gh pr checks 260',
  'gh run list --branch master --limit 5',
  'gh run view 123 --log-failed',
  'gh api repos/o/r/pulls/1',
  'gh auth status',
  'cd /repo && git status',
  'gh pr list | head -5',
  'gh pr list 2>/dev/null',
  'gh pr list 2>&1 | grep -i fail',
  'ls -la src; cat package.json | jq .version',
  'grep -rn ">" src',
  "rg 'a|b' src",
  'find . -name "*.ts" -newer package.json',
  '/usr/bin/git status',
  'echo "done; not a second command"',
];

const refused = [
  'git push',
  'git commit -m x',
  'git checkout main',
  'git branch -D old',
  'git branch new-branch',
  'git tag v1',
  'git tag -d v1',
  'git remote add x y',
  'git diff --output=/tmp/x',
  'git -c core.pager=evil log',
  'git log --ext-diff',
  'git config user.name x',
  'gh pr merge 1',
  'gh pr create',
  'gh pr view 1 --web',
  'gh api -X POST repos/o/r/issues',
  'gh api repos/o/r/issues -f title=x',
  'gh api -iXPOST repos/o/r/issues',
  'gh api --method DELETE repos/o/r',
  'gh run rerun 1',
  'rm -rf /',
  'npm test',
  'git status && rm x',
  'git status; npm publish',
  'git status | sh',
  'git log > out.txt',
  'git log >> out.txt',
  'git log > /dev/sda',
  'echo hi > file',
  'cat $(which git)',
  'cat `which git`',
  'echo "$(rm x)"',
  'GIT_EXTERNAL_DIFF=evil git diff',
  'find . -delete',
  'find . -exec rm {} ;',
  'rg --pre evil x',
  'sort -o out in',
  'sed -i s/a/b/ f',
  'awk "BEGIN{system(\\"x\\")}"',
  'xargs rm',
  'git status &',
  'git status & rm x',
  'git log "unclosed',
  '',
  '   ',
];

let failed = 0;
const check = (name: string, run: () => void) => {
  try {
    run();
    console.log(`ok - ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`not ok - ${name}\n`, error);
  }
};

for (const command of allowed) check(`allows: ${command}`, () => assert.equal(readOnlyCommandRefusal(command), null));
for (const command of refused) check(`refuses: ${JSON.stringify(command)}`, () => assert.notEqual(readOnlyCommandRefusal(command), null));

check('a quoted && is an argument, a bare one is a second command', () => {
  assert.equal(readOnlyCommandRefusal('grep "a && b" file'), null);
  assert.notEqual(readOnlyCommandRefusal('grep a file && touch x'), null);
});
check('not a string is refused', () => {
  assert.notEqual(readOnlyCommandRefusal(undefined), null);
  assert.notEqual(readOnlyCommandRefusal(['git', 'status']), null);
});
check('reads the command of a tool call', () => {
  assert.equal(shellCommandOf({ command: 'git status' }), 'git status');
  assert.equal(shellCommandOf({ cmd: 'gh pr list' }), 'gh pr list');
  // As Antigravity sends it.
  assert.equal(shellCommandOf({ CommandLine: 'git -C /repo log --oneline -1', WaitMsBeforeAsync: 5000 }), 'git -C /repo log --oneline -1');
  assert.equal(shellCommandOf({ command_line: 'ls' }), 'ls');
  assert.equal(shellCommandOf({ command: ['bash', '-lc', 'gh pr list | head'] }), 'gh pr list | head');
  assert.equal(shellCommandOf({ command: ['git', 'log', '--format=%s %h'] }), "git log '--format=%s %h'");
  assert.equal(shellCommandOf({ command: ['bash', 'script.sh'] }), null);
  assert.equal(shellCommandOf({ file_path: '/a' }), null);
  assert.equal(shellCommandOf(null), null);
});
check('an argv with a space in a word stays one word', () => {
  assert.equal(readOnlyCommandRefusal(shellCommandOf({ command: ['git', 'log', '--format=%s; rm x'] })), null);
});

check('a tool call is judged by its command, else by its name', () => {
  assert.equal(readOnlyToolRefusal('Bash', { command: 'gh pr list' }), null);
  assert.notEqual(readOnlyToolRefusal('Bash', { command: 'gh pr merge 1' }), null);
  assert.equal(readOnlyToolRefusal('Bash', { CommandLine: 'git -C /repo log --oneline -1' }), null);
  assert.notEqual(readOnlyToolRefusal('Bash', { CommandLine: 'touch /repo/PWNED.txt' }), null);
  assert.notEqual(readOnlyToolRefusal('Read', { command: 'rm x' }), null);
  assert.equal(readOnlyToolRefusal('Read', { file_path: '/repo/a.ts' }), null);
  assert.equal(readOnlyToolRefusal('mcp__files__read_file', { path: '/a' }), null);
  assert.notEqual(readOnlyToolRefusal('Write', { file_path: '/a', content: 'x' }), null);
  assert.notEqual(readOnlyToolRefusal('Edit', { file_path: '/a' }), null);
  assert.notEqual(readOnlyToolRefusal('WebFetch', { url: 'https://example.com' }), null);
  // An ACP agent's request wraps the call: its arguments are the call's rawInput.
  const acp = (toolName: string, rawInput: unknown) => ({ kind: 'acp-permission', provider: 'antigravity', question: 'x', title: 'x', toolName, options: [], toolCall: { toolCallId: 't', rawInput } });
  assert.equal(readOnlyToolRefusal('Bash', acp('Bash', { CommandLine: 'git -C /repo log --oneline -1', WaitMsBeforeAsync: 5000 })), null);
  assert.equal(readOnlyToolRefusal('Bash', acp('Bash', { command: 'gh pr checks 1' })), null);
  assert.notEqual(readOnlyToolRefusal('Bash', acp('Bash', { CommandLine: 'touch /repo/PWNED.txt' })), null);
  assert.notEqual(readOnlyToolRefusal('Bash', acp('Bash', {})), null);
  assert.notEqual(readOnlyToolRefusal('Edit', acp('Edit', { file_path: '/a' })), null);
  assert.equal(readOnlyToolRefusal('Read', acp('Read', { file_path: '/a' })), null);
  assert.notEqual(readOnlyToolRefusal('Bash', { kind: 'acp-permission', toolName: 'Bash' }), null);
  assert.equal(isReadToolName('Grep'), true);
  assert.equal(isReadToolName('apply_patch'), false);
});

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
console.log('all passed');
