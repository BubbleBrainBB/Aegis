#!/usr/bin/env node
// Fake `codex app-server` for verify-codex-app-server.mjs. Speaks newline-
// delimited JSON-RPC on stdio. Behavior switches via FAKE_CODEX_MODE:
//   normal            — handshake + threads + turns; turn/interrupt emits
//                       turn/completed(status=interrupted)
//   silent            — never answers anything (initialize timeout fixture)
//   crash-after-turn  — accepts turn/start, then exits mid-turn
//   crash-on-turn     — exits on turn/start WITHOUT responding (pending-
//                       rejection fixture)
//   fail-initialize   — rejects initialize after a short delay
//   sqlite-migration-race — simulates a fresh shared SQLite store that rejects
//                       overlapping first initializers
//   hang-thread-start — answers initialize, never answers thread/start or
//                       thread/resume
//   hang-thread-start-stubborn — like hang-thread-start, also ignores SIGTERM
//                       and stdin close until SIGKILLed
//   hang-second-thread-start — answers the 1st thread/start, hangs the 2nd
//   crash-on-resume   — exits immediately on thread/resume without answering
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import * as readline from 'node:readline';

const mode = process.env.FAKE_CODEX_MODE || 'normal';
if (mode === 'hang-thread-start-stubborn') {
  process.on('SIGTERM', () => {});
  setInterval(() => {}, 60_000);
}
// How this process was launched, for tests of the spawn argv/environment.
if (process.env.FAKE_CODEX_LAUNCH_RECORD) {
  writeFileSync(process.env.FAKE_CODEX_LAUNCH_RECORD, JSON.stringify({
    argv: process.argv.slice(2),
    cwd: process.cwd(),
    caller: process.env.AEGIS_SESSION_MCP_CALLER ?? null,
    browserCaller: process.env.AEGIS_BROWSER_USE_CALLER ?? null,
    hasSessionToken: Object.prototype.hasOwnProperty.call(process.env, 'AEGIS_SESSION_MCP_TOKEN'),
    hasBrowserToken: Object.prototype.hasOwnProperty.call(process.env, 'AEGIS_BROWSER_USE_TOKEN'),
  }));
}
const migrationDir = process.env.FAKE_CODEX_MIGRATION_DIR || '';
let ownsMigration = false;
let migrationConflict = false;

if (mode === 'sqlite-migration-race') {
  mkdirSync(migrationDir, { recursive: true });
  const readyPath = join(migrationDir, 'ready');
  if (!existsSync(readyPath)) {
    try {
      const fd = openSync(join(migrationDir, 'migration.lock'), 'wx');
      closeSync(fd);
      ownsMigration = true;
    } catch {
      migrationConflict = true;
      writeFileSync(join(migrationDir, `conflict-${process.pid}`), 'overlap');
    }
  }
}

if (mode === 'silent') {
  // Swallow stdin forever.
  readline.createInterface({ input: process.stdin }).on('line', () => {});
} else {
  const rl = readline.createInterface({ input: process.stdin });
  const write = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
  const respond = (id, result) => write({ jsonrpc: '2.0', id, result });
  const notify = (method, params) => write({ jsonrpc: '2.0', method, params });

  let threadCounter = 0;
  let turnCounter = 0;
  const activeTurnByThread = new Map();

  rl.on('line', (line) => {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (!msg || msg.id === undefined || !msg.method) return;

    switch (msg.method) {
      case 'initialize':
        if (mode === 'fail-initialize') {
          setTimeout(() => {
            write({
              jsonrpc: '2.0',
              id: msg.id,
              error: { code: -32000, message: 'fake initialize failure' },
            });
          }, 100);
          return;
        }
        if (mode === 'sqlite-migration-race' && migrationConflict) {
          write({
            jsonrpc: '2.0',
            id: msg.id,
            error: { code: -32000, message: 'failed to initialize sqlite state runtime' },
          });
          return;
        }
        if (mode === 'sqlite-migration-race' && ownsMigration) {
          setTimeout(() => {
            writeFileSync(join(migrationDir, 'ready'), 'initialized');
            rmSync(join(migrationDir, 'migration.lock'), { force: true });
            respond(msg.id, { userAgent: 'fake-codex', codexHome: '/tmp/fake-codex-home' });
          }, 100);
          return;
        }
        respond(msg.id, { userAgent: 'fake-codex', codexHome: '/tmp/fake-codex-home' });
        return;
      case 'thread/start': {
        if (mode === 'hang-thread-start' || mode === 'hang-thread-start-stubborn') {
          return;
        }
        if (mode === 'hang-second-thread-start' && threadCounter >= 1) {
          return;
        }
        threadCounter += 1;
        const threadId = `fake-thread-${process.pid}-${threadCounter}`;
        respond(msg.id, {
          thread: { id: threadId, model: 'fake-model' },
          model: 'fake-model',
          cwd: msg.params?.cwd || '/tmp',
        });
        return;
      }
      case 'thread/resume': {
        if (mode === 'crash-on-resume') {
          process.exit(1);
        }
        if (mode === 'hang-thread-start' || mode === 'hang-thread-start-stubborn') {
          return;
        }
        respond(msg.id, {
          thread: { id: msg.params?.threadId, model: 'fake-model' },
          model: 'fake-model',
          cwd: msg.params?.cwd || '/tmp',
        });
        return;
      }
      case 'plugin/install':
      case 'plugin/uninstall':
        respond(msg.id, {});
        return;
      case 'mcpServerStatus/list':
        respond(msg.id, { data: [], nextCursor: null });
        return;
      case 'model/list':
        respond(msg.id, {
          items: [
            {
              id: 'fake-model',
              model: 'fake-model',
              displayName: 'Fake Model',
              hidden: false,
              serviceTiers: [
                { id: 'standard', name: 'Standard', description: '' },
                { id: 'priority', name: 'Priority', description: 'fast' },
              ],
              defaultServiceTier: 'standard',
              supportedReasoningEfforts: [],
              defaultReasoningEffort: 'medium',
            },
          ],
          nextCursor: null,
        });
        return;
      case 'turn/start': {
        if (mode === 'crash-on-turn') {
          // Die without answering — the client's pending RPC must be rejected
          // by its crash handling, not by the request timeout.
          process.exit(1);
        }
        turnCounter += 1;
        const turnId = `fake-turn-${turnCounter}`;
        const threadId = msg.params?.threadId;
        activeTurnByThread.set(threadId, turnId);
        respond(msg.id, { turn: { id: turnId, status: 'inProgress' } });
        notify('turn/started', { threadId, turn: { id: turnId } });
        if (mode === 'crash-after-turn') {
          setTimeout(() => process.exit(1), 30);
        }
        return;
      }
      case 'turn/interrupt': {
        const threadId = msg.params?.threadId;
        const turnId = msg.params?.turnId;
        respond(msg.id, {});
        setTimeout(() => {
          notify('turn/completed', {
            threadId,
            turn: { id: turnId, status: 'interrupted', error: null },
          });
        }, 20);
        return;
      }
      default:
        write({
          jsonrpc: '2.0',
          id: msg.id,
          error: { code: -32601, message: `fake: unsupported ${msg.method}` },
        });
    }
  });
}

// Keep the process alive until stdin closes (unless simulating a wedged child).
if (mode !== 'hang-thread-start-stubborn') {
  process.stdin.on('close', () => process.exit(0));
}
