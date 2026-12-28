import { basename, extname, join } from 'node:path';
import { mkdirSync, readdirSync, readFileSync, rmSync, lstatSync, writeFileSync } from 'node:fs';
import { MAX_ATTACHMENT_BYTES } from '../../shared/attachment-policy';
import { ATTACHMENT_CHUNK_BYTES, type RemoteAttachmentChunk, type RemoteAttachmentPreview } from '../../shared/remote/protocol';
import { pictureKey, type PictureAction, type PictureResult, type TaskPicture } from '../../shared/remote/pictures';
import { checkPicture, digest, pictureExtension, privateWrite } from './picture-files';

export interface PictureConnection {
  host: string;
  session: string;
  serverOffsetMs?: number;
  /** Rechecked after every await. A detached client must never repopulate the cache. */
  status(): 'online' | 'offline' | 'denied';
  request(fields: Record<string, unknown>, timeout?: number): Promise<unknown>;
}

const TTL = 7 * 86400_000;
const LIMIT = 128 * 1024 * 1024;
type ImageData = { bytes: Buffer; mime: string; id: string };
const fail = (message: string): never => { throw new Error(message); };

function saveOriginal(folder: string, p: TaskPicture, image: ImageData) {
  const extension = pictureExtension(image.mime);
  const name = basename((p.path || p.name).replace(/\\/g, '/')).replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, '');
  const stem = basename(name, extname(name)).replace(/^\.+/, '').slice(0, 100) || 'Image';
  const ext = extension === '.jpg' && /\.jpeg$/i.test(name) ? '.jpeg' : extension;
  for (let i = 1; i <= 1000; i++) {
    const file = join(folder, stem + (i === 1 ? '' : ' (' + i + ')') + ext);
    try {
      writeFileSync(file, image.bytes, { flag: 'wx', mode: 0o600 });
      return file;
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  }
  return fail('SAVE_FAILED');
}

export class PictureClient {
  private pending = new Map<string, Promise<ImageData>>();
  constructor(private root: string, private downloads: () => string) {}
  clear(host: string, session?: string) {
    if (!/^[a-f0-9]{12}$/.test(host)) return;
    const prefix = host + '-' + (session ? digest(session) + '-' : '');
    for (const key of this.pending.keys()) if (key.startsWith(prefix)) this.pending.delete(key);
    try { for (const file of readdirSync(this.root)) if (file.startsWith(prefix)) rmSync(join(this.root, file), { force: true }); }
    catch { /* No cache yet. */ }
  }
  /** Old reports have no persisted references. Keep the bounded index beside the
   * pictures so reopening one offline does not need a live history request. */
  async catalog(conn: PictureConnection, before: number, device: string): Promise<TaskPicture[]> {
    const key = conn.host + '-' + digest(conn.session) + '-' + digest(String(before)) + '-catalog';
    const file = join(this.root, key);
    let items: unknown;
    if (conn.status() === 'denied') throw new Error('SCOPE_DENIED');
    if (conn.status() === 'offline') {
      const stat = lstatSync(file);
      if (!stat.isFile() || stat.size > 192 * 1024 || Date.now() - stat.mtimeMs > TTL) throw new Error('OFFLINE');
      items = JSON.parse(readFileSync(file, 'utf8'));
    } else {
      const offset = conn.serverOffsetMs ?? 0;
      if (Math.abs(offset) > 5 * 60_000) throw new Error('CLOCK_SKEW');
      // Keep the cache keyed by the controller timestamp, even after reconnect.
      items = await conn.request({ method: 'attachment.catalog', sessionId: conn.session, before: before + offset });
      if (conn.status() === 'denied') throw new Error('SCOPE_DENIED');
      if (Array.isArray(items)) try {
        mkdirSync(this.root, { recursive: true, mode: 0o700 });
        privateWrite(file, Buffer.from(JSON.stringify(items)));
        this.trim();
      } catch { /* Cache optional. */ }
    }
    if (!Array.isArray(items)) throw new Error('FILE_UNAVAILABLE');
    return items.slice(0, 40).filter(p => typeof p?.name === 'string' && (typeof p.path === 'string' || typeof p.attachmentId === 'string'))
      .map(p => ({ ...p, sessionId: 'rh-' + conn.host + '-' + conn.session, device }));
  }
  private trim() {
    const files = readdirSync(this.root).filter(f => /^[a-f0-9]{12}-[a-f0-9]{64}-[a-f0-9]{64}-(thumb|full|catalog)$/.test(f))
      .map(f => ({ path: join(this.root, f), stat: lstatSync(join(this.root, f)) }))
      .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
    let total = 0;
    for (const { path, stat } of files) {
      total += stat.size;
      if (total > LIMIT || Date.now() - stat.mtimeMs > TTL) rmSync(path, { force: true });
    }
  }
  private cached(key: string): ImageData | undefined {
    try {
      const file = join(this.root, key);
      const stat = lstatSync(file);
      if (!stat.isFile() || stat.size > MAX_ATTACHMENT_BYTES + 1024 || Date.now() - stat.mtimeMs > TTL) return;
      const data = readFileSync(file);
      const end = data.indexOf(10);
      if (end < 0 || end > 1024) return;
      const { mime, id, hash } = JSON.parse(data.toString('utf8', 0, end));
      const bytes = data.subarray(end + 1);
      checkPicture(bytes, mime);
      if (hash === digest(bytes)) return { bytes, mime, id };
    } catch { /* A miss or an interrupted write. */ }
    return;
  }
  private cache(key: string, image: ImageData) {
    try {
      mkdirSync(this.root, { recursive: true, mode: 0o700 });
      const header = JSON.stringify({ mime: image.mime, id: image.id, hash: digest(image.bytes) });
      privateWrite(join(this.root, key), Buffer.concat([Buffer.from(header + '\n'), image.bytes]));
      this.trim();
    } catch { /* Lack of space must not stop preview. */ }
  }

  async run(conn: PictureConnection, p: TaskPicture, action: PictureAction): Promise<PictureResult> {
    if (conn.status() === 'denied') return { error: 'SCOPE_DENIED' };
    if (p.sessionId !== 'rh-' + conn.host + '-' + conn.session) return { error: 'SCOPE_DENIED' };
    const key = conn.host + '-' + digest(conn.session) + '-' + digest(pictureKey(p));
    const full = key + '-full';
    const thumb = key + '-thumb';
    const original = action === 'save' || action === 'open' || action === 'import';
    try {
      const cached = this.cached(full) ?? (!original ? this.cached(thumb) : undefined);
      const slot = original ? full : thumb;
      let image = cached;
      if (!image) {
        if (conn.status() !== 'online') return { error: 'OFFLINE' };
        let running = this.pending.get(slot);
        if (!running) {
          running = this.fetch(conn, p, action, key).finally(() => {
            if (this.pending.get(slot) === running) this.pending.delete(slot);
          });
          this.pending.set(slot, running);
        }
        image = await running;
      }
      if (conn.status() === 'denied') return { error: 'SCOPE_DENIED' };
      if (action === 'save') return { saved: saveOriginal(this.downloads(), p, image) };
      return { url: 'data:' + image.mime + ';base64,' + image.bytes.toString('base64'),
        cached: Boolean(cached), attachmentId: image.id };
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      if (code === 'SCOPE_DENIED' || code === 'UNAUTHORIZED' || code === 'FILE_UNAVAILABLE') {
        for (const slot of [thumb, full]) try { rmSync(join(this.root, slot), { force: true }); } catch { /* unavailable */ }
      }
      return { error: /^[A-Z_]+$/.test(code) ? code : action === 'save' ? 'SAVE_FAILED' : 'FILE_UNAVAILABLE' };
    }
  }
  private async fetch(conn: PictureConnection, p: TaskPicture, action: PictureAction, key: string): Promise<ImageData> {
    const request = async (method: string, fields: Record<string, unknown>, timeout?: number) => {
      if (conn.status() !== 'online') fail('DISCONNECTED');
      const result = await conn.request({ method, sessionId: conn.session, ...fields }, timeout);
      if (conn.status() === 'denied') fail('SCOPE_DENIED');
      return result;
    };
    let id = p.attachmentId;
    if (!id) {
      if (!p.path) return fail('INVALID_PATH');
      const answer = await request('attachment.resolve', { path: p.path, messageId: p.messageId,
        approve: action === 'import' }, action === 'import' ? 120000 : undefined) as { attachmentId: string };
      id = answer?.attachmentId;
    }
    if (!id || typeof id !== 'string' || id.length > 160) return fail('FILE_UNAVAILABLE');
    if (action === 'preview') {
      const preview = await request('attachment.preview', { attachmentId: id }) as RemoteAttachmentPreview;
      if (preview?.data && preview.mimeType === 'image/jpeg' && preview.data.length <= ATTACHMENT_CHUNK_BYTES * 4 / 3) {
        const image = { bytes: Buffer.from(preview.data, 'base64'), mime: preview.mimeType, id };
        checkPicture(image.bytes, image.mime);
        if (conn.status() === 'denied') return fail('SCOPE_DENIED');
        this.cache(key + '-thumb', image);
        return image;
      }
    }
    let size = 0, offset = 0, mime = '';
    const chunks: Buffer[] = [];
    do {
      const part = await request('attachment.read', { attachmentId: id, offset }) as RemoteAttachmentChunk;
      if (!Number.isSafeInteger(part?.size) || part.size < 1 || part.size > MAX_ATTACHMENT_BYTES) return fail('ATTACHMENT_TOO_LARGE');
      if (!pictureExtension(part.mimeType) || (offset && (part.size !== size || part.mimeType !== mime))) return fail('INVALID_IMAGE');
      size = part.size;
      mime = part.mimeType;
      if (typeof part.data !== 'string' || part.data.length > ATTACHMENT_CHUNK_BYTES * 4 / 3) return fail('INVALID_IMAGE');
      const chunk = Buffer.from(part.data, 'base64');
      offset += chunk.length;
      if (!chunk.length || offset > size || part.done !== (offset === size) || chunks.length >= 128) return fail('INVALID_IMAGE');
      chunks.push(chunk);
    } while (offset < size);
    const bytes = Buffer.concat(chunks);
    checkPicture(bytes, mime);
    const hash = /^(?:pic:|cu:|deepseek-image:)([a-f0-9]{64})(?:\.|$)/.exec(id)?.[1];
    if (hash && digest(bytes) !== hash) return fail('INVALID_IMAGE');
    const image = { bytes, mime, id };
    if (conn.status() === 'denied') return fail('SCOPE_DENIED');
    this.cache(key + '-full', image);
    return image;
  }
}
