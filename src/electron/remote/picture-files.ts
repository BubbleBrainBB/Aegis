import { createHash, randomUUID } from 'node:crypto';
import { constants, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { open } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { ATTACHMENT_MIME_TYPES, MAX_ATTACHMENT_BYTES } from '../../shared/attachment-policy';

export const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
/** This exact folder is a task's outbox. No ancestors, subdirectories or other task folders. */
export const pictureOutbox = (root: string, session: string) => join(root, digest(session), 'outbox');
/** The outbox is outside the project. Never request a wider sandbox just to
 * share a picture. Other modes can still use the per-file chooser. */
export function offerPictureOutbox(provider: string, access?: string, execution?: string) {
  return execution === 'execute' && (provider === 'claude' || provider === 'codex') && access === 'fullAccess';
}

export function removeTaskPictures(root: string, session: string) {
  // Follow neither a redirected storage root nor a redirected session folder.
  const folder = join(root, digest(session));
  try {
    if (realpathSync(folder) === folder && lstatSync(folder).isDirectory())
      rmSync(folder, { recursive: true, force: true });
  } catch { /* Absent or unavailable; session deletion must still complete. */ }
}

export const pictureExtension = (mime: string) => ({ 'image/jpeg': '.jpg', 'image/png': '.png',
  'image/gif': '.gif', 'image/webp': '.webp' } as Record<string, string>)[mime];

export function checkPicture(bytes: Buffer, mime: string) {
  if (!bytes.length || bytes.length > MAX_ATTACHMENT_BYTES) throw new Error('ATTACHMENT_TOO_LARGE');
  const head = bytes.toString('hex', 0, 8);
  const detected = head === '89504e470d0a1a0a' ? 'image/png'
    : head.startsWith('ffd8ff') ? 'image/jpeg'
    : /^47494638(37|39)61/.test(head) ? 'image/gif'
    : head.startsWith('52494646') && bytes.toString('ascii', 8, 12) === 'WEBP' ? 'image/webp' : null;
  if (!detected || detected !== mime) throw new Error('INVALID_IMAGE');
}

export function privateWrite(path: string, bytes: Buffer) {
  const temp = path + '.' + randomUUID();
  try {
    writeFileSync(temp, bytes, { mode: 0o600, flag: 'wx' });
    renameSync(temp, path);
  } finally { rmSync(temp, { force: true }); }
}

/** Source-owned, immutable copies. Only a matching task history entry can address them. */
export class PictureFiles {
  private choosing = false;
  // Do not retain image bytes or trust a message id across edits. Repeated
  // projections pay one hash over encoded data but avoid decoding and writing.
  private inlineIds = new Map<string, string>();
  constructor(private root: string, private choose: (peer: string, task: string, expected: string) => Promise<string | undefined>) {}

  private dir(session: string) { return join(this.root, digest(session)); }
  private key(message: string, path: string) { return digest(JSON.stringify([message, path])); }
  private put(session: string, bytes: Buffer, mime: string, hash = digest(bytes)) {
    checkPicture(bytes, mime);
    const id = 'pic:' + hash + pictureExtension(mime);
    const file = join(this.dir(session), id.slice(4));
    if (!existsSync(file)) {
      mkdirSync(this.dir(session), { recursive: true, mode: 0o700 });
      privateWrite(file, bytes);
    }
    return id;
  }
  inline(session: string, data: string, mime: string, frames: string[] = []) {
    if (!pictureExtension(mime) || data.length > Math.ceil(MAX_ATTACHMENT_BYTES / 3) * 4) return;
    try {
      const key = JSON.stringify([session, mime, digest(data)]);
      let id = this.inlineIds.get(key);
      if (id && frames.includes(id.slice(4, 68))) return;
      if (!id || !this.lookup(session, id)) {
        const bytes = Buffer.from(data, 'base64');
        const hash = digest(bytes);
        id = 'pic:' + hash + pictureExtension(mime);
        this.inlineIds.set(key, id);
        if (this.inlineIds.size > 512) this.inlineIds.delete(this.inlineIds.keys().next().value!);
        if (frames.includes(hash)) return;
        this.put(session, bytes, mime, hash);
      }
      return { id, name: 'Image' + pictureExtension(mime) };
    } catch { return; }
  }
  registered(session: string, message: string, path: string) {
    const link = join(this.dir(session), this.key(message, path) + '.ref');
    try {
      if (lstatSync(link).isFile() && lstatSync(link).size < 100) return readFileSync(link, 'utf8');
    } catch { /* No approval for this exact message. */ }
    return undefined;
  }
  lookup(session: string, id: string) {
    if (!/^pic:[a-f0-9]{64}\.(jpg|png|webp|gif)$/.test(id)) return;
    const path = join(this.dir(session), id.slice(4));
    try {
      if (realpathSync(path) !== path || !lstatSync(path).isFile() || lstatSync(path).size > MAX_ATTACHMENT_BYTES) return;
      return { id, path, mimeType: ATTACHMENT_MIME_TYPES[extname(path)] };
    } catch { return; }
  }
  async collect(session: string, message: string, path: string, allowed: () => boolean) {
    const outbox = pictureOutbox(this.root, session);
    if (!isAbsolute(path) || dirname(path) !== outbox || resolve(path) !== path || basename(path).startsWith('.')) return;
    return this.snapshot(session, message, path, path, allowed);
  }
  async approve(session: string, message: string, hint: string, cwd: string, peer: string, task: string, allowed: () => boolean) {
    if (this.choosing) throw new Error('IMPORT_BUSY');
    const expanded = hint.startsWith('~/') ? join(homedir(), hint.slice(2)) : hint;
    if (!isAbsolute(expanded) && !isAbsolute(cwd)) throw new Error('INVALID_PATH');
    const expected = resolve(cwd, expanded);
    this.choosing = true;
    try {
      // Only the native picker supplies a path. Do not stat a path supplied in text.
      const selected = await this.choose(peer, task, expected);
      if (!selected) throw new Error('IMPORT_CANCELLED');
      if (!allowed() || !isAbsolute(selected) || basename(selected) !== basename(expected)) throw new Error('SCOPE_DENIED');
      // macOS may return /private/tmp for /tmp (likewise /var). Compare only
      // parents after approval. Never resolve the final path component for opening.
      const parent = realpathSync(dirname(selected));
      if (parent !== realpathSync(dirname(expected))) throw new Error('SCOPE_DENIED');
      return await this.snapshot(session, message, hint, join(parent, basename(selected)), allowed);
    } finally { this.choosing = false; }
  }
  private async snapshot(session: string, message: string, hint: string, selected: string, allowed: () => boolean) {
    const mime = ATTACHMENT_MIME_TYPES[extname(basename(selected)).toLowerCase()];
    if (!pictureExtension(mime) || realpathSync(selected) !== selected) throw new Error('INVALID_IMAGE');
    const file = await open(selected, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await file.stat();
      const current = lstatSync(selected);
      if (realpathSync(selected) !== selected || stat.dev !== current.dev || stat.ino !== current.ino ||
        !stat.isFile() || stat.nlink !== 1) throw new Error('INVALID_IMAGE');
      if (stat.size > MAX_ATTACHMENT_BYTES) throw new Error('ATTACHMENT_TOO_LARGE');
      const bytes = Buffer.alloc(stat.size);
      if ((await file.read(bytes, 0, stat.size, 0)).bytesRead !== stat.size || !allowed()) throw new Error('FILE_UNAVAILABLE');
      const existing = this.registered(session, message, hint);
      if (existing) return existing;
      const id = this.put(session, bytes, mime);
      privateWrite(join(this.dir(session), this.key(message, hint) + '.ref'), Buffer.from(id));
      return id;
    } finally { await file.close(); }
  }
}
