// The remote companion logs why it could not start: the real error (type,
// code, message, where it was thrown) and never a credential.
// Run: npx tsx scripts/tests/remote-log-error.test.ts
import assert from 'node:assert/strict';
import { describeError } from '../../src/electron/remote/log-error';

// The packaged-build failure this was added for reads as itself, with its frames.
const notConstructor = new TypeError('wrapper_default.Server is not a constructor');
notConstructor.stack = [
  'TypeError: wrapper_default.Server is not a constructor',
  '    at RemoteGateway.startLan (/Applications/Aegis.app/Contents/Resources/app.asar/dist-electron/bundle/main.cjs:1:2345)',
  '    at RemoteGateway.connect (/Applications/Aegis.app/Contents/Resources/app.asar/dist-electron/bundle/main.cjs:1:2000)',
  '    at setupRemoteIPC (/Applications/Aegis.app/Contents/Resources/app.asar/dist-electron/bundle/main.cjs:1:900)',
  '    at more (/x.cjs:1:1)',
].join('\n');
const described = describeError(notConstructor);
assert.match(described, /^TypeError: wrapper_default\.Server is not a constructor \(at RemoteGateway\.startLan /);
assert.match(described, /<- at setupRemoteIPC /);
assert.doesNotMatch(described, /at more/, 'at most three frames');

// System errors keep their code.
const busy = Object.assign(new Error('listen EADDRINUSE: address already in use 0.0.0.0:51234'), { code: 'EADDRINUSE' });
assert.match(describeError(busy), /^Error \[EADDRINUSE\]: listen EADDRINUSE: address already in use 0\.0\.0\.0:51234/);

// A broken key store: JSON.parse quotes the decrypted text it read, so none of it is logged.
let parseError: unknown;
try {
  JSON.parse('{"identity":"c2VjcmV0LWtleS1tYXRlcmlhbA');
} catch (error) {
  parseError = error;
}
const parsed = describeError(parseError);
assert.match(parsed, /^SyntaxError: invalid JSON/);
assert.doesNotMatch(parsed, /identity|c2VjcmV0/);
// The stack starts with that message too: decrypted lines that look like frames stay out.
let multiline: unknown;
try {
  JSON.parse('{"note":\n  at sample-secret\n    at another-secret (x:1:1)\n');
} catch (error) {
  multiline = error;
}
const multilineDescribed = describeError(multiline);
assert.match(multilineDescribed, /^SyntaxError: invalid JSON \(at JSON\.parse /);
assert.doesNotMatch(multilineDescribed, /secret/);
// A stack that does not start with the message gives no frames rather than guessing.
const rewritten = new Error('second');
rewritten.stack = 'Error: first\n  at leaked-line\n    at frame (x.js:1:1)';
assert.equal(describeError(rewritten), 'Error: second');
// Nor does one whose message was cut to a prefix after the stack was made.
const shortened = new Error('prefix');
shortened.stack = 'Error: prefix-rest\n  at leaked-line\n    at frame (x.js:1:1)';
assert.equal(describeError(shortened), 'Error: prefix');

// Token-like runs in a message are masked; ordinary words and paths are not.
const token = '9f3a7c1e5b2d8f4a6c0e3b9d7f1a5c2e';
const withToken = describeError(new Error(`relay refused token ${token} for /Users/someone/Library/Application`));
assert.doesNotMatch(withToken, new RegExp(token));
assert.match(withToken, /relay refused token \[redacted\] for \/Users\/someone\/Library\/Application/);

// Long messages are cut; thrown non-errors say only their type.
assert.ok(describeError(new Error('x'.repeat(1000))).length < 600);
assert.equal(describeError('the secret itself'), 'non-Error value (string)');

console.log('remote log error: ok');
