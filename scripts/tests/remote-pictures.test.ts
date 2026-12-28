// node --import tsx scripts/tests/remote-pictures.test.ts
// Real gateway, projection, report queue and controller. Only the picker and transport are simulated.
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, mkdirSync, readFileSync, writeFileSync, rmSync, symlinkSync, readdirSync, utimesSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { RemoteGateway, type RemoteRuntime } from '../../src/electron/remote/gateway';
import { PictureFiles, digest, pictureOutbox } from '../../src/electron/remote/picture-files';
import { PictureClient, type PictureConnection } from '../../src/electron/remote/picture-client';
import { RemoteHostBridge } from '../../src/electron/remote/host-bridge';
import { projectMessages } from '../../src/shared/remote/projection';
import { messagePictures, pictureLinks, uniquePictures, type TaskPicture } from '../../src/shared/remote/pictures';
import { pictureScopes } from '../../src/ui/utils/picture-scopes';
import { recoverReportSources, reportedTurn, scopeReportPage } from '../../src/electron/libs/main-bot/report-images';
import { MainBotService, type MainBotHost } from '../../src/electron/libs/main-bot/service';
import { MainBotStore, type MainBotDb } from '../../src/electron/libs/main-bot/store';
import type { StreamMessage } from '../../src/shared/types';

async function run(root: string) {
  const task = '22222222-2222-4222-8222-222222222222';
  const host = 'abcdef123456';
  const sessionId = 'rh-' + host + '-' + task;
  const device = 'Test Mac Mini';
  const example = '/Users/tester/Downloads/Aegis-example/sidebar-first/failure.png';
  assert.deepEqual(pictureLinks('[首次失败截图](<' + example + '>)'), [{ name: '首次失败截图', path: example }]);
  assert.equal(pictureLinks('![x](https://example.org/a.png) [no](file:///etc/passwd)').length, 0);
  const downloads = join(root, 'Downloads');
  const outside = join(downloads, 'Aegis-example/sidebar-first');
  mkdirSync(outside, { recursive: true });
  const target = join(outside, 'failure.png');
  const forged = join(outside, 'fake.png');
  const linked = join(outside, 'link.png');
  const bytes = readFileSync('docs/images/aegis-new-chat.png');
  const sha = digest(bytes);
  const tool = resolve('build/icon.png');
  writeFileSync(target, bytes);
  writeFileSync(forged, 'not an image');
  symlinkSync(target, linked);
  const guard = { selected: undefined as string | undefined, asked: 0 };
  const files = new PictureFiles(join(root, 'source'), async () => { guard.asked++; return guard.selected; });
  const outbox = pictureOutbox(join(root, 'source'), task);
  mkdirSync(outbox, { recursive: true });
  const automatic = join(outbox, 'result.png');
  writeFileSync(automatic, bytes);
  assert.equal(await files.collect('other', 'answer', automatic, () => true), undefined);
  assert.equal(await files.collect(task, 'answer', target, () => true), undefined);
  const messages = projectMessages([
    { type: 'user_prompt', prompt: 'Verify sidebar', createdAt: 1 },
    { type: 'user', uuid: 'results', createdAt: 2, message: { content: [{ type: 'tool_result', tool_use_id: 't', content: '',
      images: [{ id: 'shot', name: 'failure.png', kind: 'image', path: tool, mimeType: 'image/png', size: 5630 }],
      mediaRefs: [{ sessionId: task, sha256: sha, mimeType: 'image/png', sizeBytes: bytes.length }] }] } },
    { type: 'assistant', uuid: 'answer', createdAt: 3, message: { content: [{ type: 'text',
      text: `[首次失败截图](<${target}>) ![tool](<${tool}>) [fake](<${forged}>) [link](<${linked}>) [auto](<${automatic}>)` },
      { type: 'image', source: { type: 'base64', data: bytes.toString('base64'), media_type: 'image/png' } }] } },
  ] as unknown as StreamMessage[], (data, mime) => files.inline(task, data, mime));
  assert(!JSON.stringify(messages).includes(bytes.toString('base64').slice(0, 100)));
  let visible = true;
  const runtime = {
    pictures: files,
    projects: () => [{ id: 'p', name: 'Aegis', path: process.cwd() }],
    sessions: () => visible ? [{ id: task, title: 'Check', projectId: 'p', status: 'idle', provider: 'codex', updatedAt: 1 }] : [],
    history: () => messages, imageReadable: (path: string) => path === tool,
    computerUseFrame: (session: string, hash: string) => session === task && hash === sha ? { path: target, mimeType: 'image/png' } : null,
    attachmentPreview: async () => Buffer.from('ffd8ffe0ffd9', 'hex'),
  };
  const journal = { state: { config: { enabled: true }, devices: [{ peerId: 'mbp', name: 'MBP', kind: 'desktop' }] } };
  const gateway = new RemoteGateway(journal as never, runtime as unknown as RemoteRuntime);
  let seq = 0, parts = 0;
  const send = async (request: Record<string, unknown>, peer = 'mbp') => {
    if (request.method === 'attachment.read') parts++;
    const response = await gateway.dispatch({ id: String(++seq), ...request }, peer) as { result?: unknown; error?: string };
    if (response.error) throw new Error(response.error);
    return response.result;
  };
  const cache = join(root, 'cache');
  const client = new PictureClient(cache, () => downloads);
  const bridge = new RemoteHostBridge({ pictures: client, load: () => ({ hosts: [] }), save() {}, listChanged() {} } as never);
  const mock = { name: device, key: host, client: { status: 'connected', state: { sessions: runtime.sessions() }, peek: async () => messages, request: (fields: Record<string, unknown>) => send(fields), close() {} } };
  (bridge as any).hosts.set(host, mock);
  const reply = await bridge.read(sessionId);
  const refs = uniquePictures(reply.flatMap(m => m.pictures ?? []));
  const catalog = await bridge.catalog(sessionId, 3);
  assert(catalog.some(item => item.path === target && item.sessionId === sessionId));
  assert(!(await bridge.catalog(sessionId, 1)).length);
  assert((await bridge.picture(refs.find(p => p.path === automatic)!, 'open')).url);
  const picture = refs.find(p => p.path === target)!;
  assert.equal(picture.name, '首次失败截图');
  assert.equal(picture.messageId, 'answer');
  assert.equal(refs.filter(p => p.path === tool).length, 1);
  assert.equal((await bridge.picture(picture, 'preview')).error, 'NEEDS_APPROVAL');
  assert.equal(guard.asked, 0);
  assert.equal((await bridge.picture({ ...picture, path: example }, 'import')).error, 'SCOPE_DENIED');
  assert.equal(guard.asked, 0);
  assert.equal((await bridge.picture(picture, 'import')).error, 'IMPORT_CANCELLED');
  guard.selected = tool;
  assert.equal((await bridge.picture(picture, 'import')).error, 'SCOPE_DENIED');
  for (const path of [forged, linked]) {
    guard.selected = path;
    assert.equal((await bridge.picture({ ...picture, path }, 'import')).error, 'INVALID_IMAGE');
  }
  const get = (id: string) => ({ method: 'attachment.read', sessionId: task, attachmentId: id, offset: 0 });
  await assert.rejects(send(get('shot'), 'not-paired'), /UNAUTHORIZED/);
  await assert.rejects(send({ ...get('shot'), sessionId: 'not-listed' }), /SCOPE_DENIED/);
  await assert.rejects(send(get(target)), /FILE_UNAVAILABLE/);
  guard.selected = target;
  parts = 0;
  const approved = await bridge.picture(picture, 'import');
  assert.equal(approved.url, 'data:image/png;base64,' + bytes.toString('base64'));
  assert.equal(parts, 3);
  const db = new DatabaseSync(':memory:');
  const store = new MainBotStore(db as unknown as MainBotDb);
  const watch = { taskId: sessionId, title: 'Check', device, at: 2 };
  db.prepare('INSERT INTO main_bot_dispatches(task_id,title,device,report_at,report_read_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?)')
    .run(sessionId, 'Check', device, 3, 5, 1, 3);
  const old = { type: 'user_prompt', workflowPrompt: 'follow-up', prompt: 'Task report: Check', createdAt: 4 } as const;
  const prior = recoverReportSources(db as unknown as MainBotDb, [old, { ...old, createdAt: 9 }, { ...old, workflowPrompt: undefined }]);
  assert.equal(prior[0].reportSources?.[0].sessionId, sessionId);
  assert(!prior[1].reportSources && !prior[2].reportSources);
  assert.deepEqual(prior[1].reportPictures, [], 'expired provenance blocks local namesakes');
  const partial = [{ type: 'assistant', message: { content: '1' } }, { type: 'assistant', message: { content: '2' } },
    { type: 'user_prompt', prompt: 'Local turn' }] as StreamMessage[];
  for (const opener of [old, { ...old, reportPictures: refs }]) {
    const scoped = pictureScopes(scopeReportPage(db as unknown as MainBotDb, partial, opener));
    assert.deepEqual(scoped.get(1), 'reportPictures' in opener ? refs : []);
    assert(!scoped.has(2));
  }
  store.arm(watch);
  const waiting = new MainBotService(store, {
    main: () => ({ id: 'main', busy: true }), tasks: () => [], now: () => 3,
    lastTurn: async (id: string) => reportedTurn(await bridge.read(id)),
  } as unknown as MainBotHost);
  await waiting.onTaskTurnEnded(sessionId, 'completed');
  assert.deepEqual(store.get(sessionId)?.report?.pictures, refs);
  store.arm(watch);
  store.disarm(sessionId);
  const delivered: TaskPicture[] = [];
  const service = new MainBotService(new MainBotStore(db as unknown as MainBotDb), {
    main: () => ({ id: 'main', busy: false }), tasks: () => [], devices: () => [], now: () => 4,
    tellMain: async (_label: string, _text: string, pictures: TaskPicture[]) => { delivered.push(...pictures); return true; },
  } as unknown as MainBotHost, {} as never);
  assert(await service.deliver());
  assert.deepEqual(delivered, refs);
  const scopes = pictureScopes([{ type: 'user_prompt', reportPictures: delivered, workflowPrompt: 'follow-up', prompt: 'Task report: Check' },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'Sidebar failed.' }] } },
    { type: 'user_prompt', prompt: 'New topic' }] as StreamMessage[]);
  assert.deepEqual(scopes.get(1), refs);
  assert(!scopes.has(2));
  for (const p of refs.filter(p => p.attachmentId)) {
    assert((await bridge.picture(p, 'preview')).url?.startsWith('data:image/jpeg'));
    assert.equal((await bridge.picture(p, 'open')).url, 'data:image/png;base64,' + (p.path === tool ? readFileSync(tool) : bytes).toString('base64'));
  }
  assert((await bridge.picture({ ...picture, path: tool }, 'preview')).url, 'old markdown resolves a trusted tool image');
  visible = false;
  await assert.rejects(send(get('shot')), /SCOPE_DENIED/);
  visible = true;
  mock.client.status = 'offline';
  assert.deepEqual(await bridge.catalog(sessionId, 3), catalog, 'old report index available offline');
  rmSync(target);
  for (const name of ['failure.png', 'failure (2).png']) {
    const result = await bridge.picture(picture, 'save');
    assert.equal(result.saved, join(downloads, name));
    assert.deepEqual(readFileSync(result.saved!), bytes);
  }
  assert((await bridge.picture(picture, 'open')).cached);
  const other: PictureConnection = { host: '111111111111', session: task, status: () => 'offline', request: send };
  assert.equal((await client.run(other, { ...picture, sessionId: sessionId.replace(host, other.host) }, 'open')).error, 'OFFLINE');
  assert.equal((await bridge.picture({ ...picture, messageId: 'different' }, 'open')).error, 'OFFLINE');
  for (const file of readdirSync(cache)) utimesSync(join(cache, file), 0, 0);
  assert.equal((await bridge.picture(picture, 'open')).error, 'OFFLINE');
  mock.client.status = 'connected';
  assert.equal((await bridge.picture(picture, 'open')).url, approved.url, 'registered snapshot survives original deletion');
  bridge.remove(host);
  assert.equal(readdirSync(cache).length, 0);
  assert.equal((await bridge.picture(picture, 'open')).error, 'UNPAIRED');
  const invalid: PictureConnection = { ...other, host, status: () => 'online', request: async () => ({ data: 'AA==', mimeType: 'image/png', size: 30_000_000 }) };
  assert.equal((await client.run(invalid, { ...picture, attachmentId: 'x' }, 'open')).error, 'ATTACHMENT_TOO_LARGE');
  const disconnected = { ...invalid, request: async () => { throw new Error('INVALID_REQUEST'); } };
  assert.equal((await client.run(disconnected, picture, 'preview')).error, 'INVALID_REQUEST');
  const missing = { ...invalid, request: async () => { throw new Error('FILE_UNAVAILABLE'); } };
  assert.equal((await client.run(missing, picture, 'open')).error, 'FILE_UNAVAILABLE');
  let allowed = true;
  const revoked: PictureConnection = { ...invalid, status: () => allowed ? 'online' : 'denied',
    request: async fields => { const result = await send(fields); allowed = false; return result; } };
  assert.equal((await client.run(revoked, picture, 'open')).error, 'SCOPE_DENIED');
  assert.equal(readdirSync(cache).length, 0);
  db.close();
  console.log('PASS: source → report → preview → original → offline save, integrity, scope, import, expiry, collisions and unpair', bytes.length, sha);
}
const root = realpathSync(mkdtempSync(join(tmpdir(), 'aegis-pictures-')));
run(root).finally(() => rmSync(root, { force: true, recursive: true }));
