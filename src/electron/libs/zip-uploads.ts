import { randomUUID } from 'node:crypto';
import { mkdir, open, rename, rm, type FileHandle } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { attachmentExtension, MAX_ZIP_ATTACHMENT_BYTES } from '../../shared/attachment-policy';
import type { Attachment } from '../../shared/types';

interface Upload {
  owner: string;
  name: string;
  total: number;
  id: string;
  dir: string;
  next: number;
  bytes: number;
  file?: FileHandle;
  timer?: NodeJS.Timeout;
  writing: boolean;
}

/** One acknowledged write at a time. Nothing is published until the last chunk. */
export class ZipUploads {
  private pending = new Map<string, Upload>();

  constructor(
    private filesRoot: () => string,
    private chunkBytes: number,
    private idleMs = 10 * 60 * 1000,
  ) {}

  count(owner: string): number {
    return [...this.pending.values()].filter(u => u.owner === owner).length;
  }

  private async discard(upload: Upload) {
    await upload.file?.close().catch(() => {});
    await rm(upload.dir, { recursive: true, force: true });
  }

  async cancel(owner: string, key: string) {
    const upload = this.pending.get(key);
    if (upload?.owner !== owner) return;
    this.pending.delete(key);
    clearTimeout(upload.timer);
    // An in-flight write checks ownership again before publishing.
    if (!upload.writing) await this.discard(upload);
  }

  clear(owner?: string) {
    for (const [key, upload] of this.pending) {
      if (owner === undefined || upload.owner === owner) void this.cancel(upload.owner, key).catch(() => {});
    }
  }

  async receive(owner: string, key: string, name: string, index: number, total: number, data: Uint8Array): Promise<Attachment | undefined> {
    if (typeof key !== 'string' || !key || key.length > 160 || typeof name !== 'string' ||
        basename(name) !== name || name.includes('\0') || attachmentExtension(name) !== '.zip' ||
        !Number.isSafeInteger(index) || !Number.isSafeInteger(total) || index < 0 || index >= total ||
        !(data instanceof Uint8Array) || !data.length || data.length > this.chunkBytes ||
        (index < total - 1 && data.length !== this.chunkBytes)) {
      await this.cancel(owner, key);
      throw new Error('INVALID_REQUEST');
    }
    if (total > Math.ceil(MAX_ZIP_ATTACHMENT_BYTES / this.chunkBytes) ||
        index * this.chunkBytes + data.length > MAX_ZIP_ATTACHMENT_BYTES) {
      await this.cancel(owner, key);
      throw new Error('ATTACHMENT_TOO_LARGE');
    }
    let upload = this.pending.get(key);
    if (!upload) {
      if (index !== 0) throw new Error('UPLOAD_EXPIRED');
      if (this.count(owner) >= 4) throw new Error('TOO_MANY_UPLOADS');
      const id = randomUUID();
      upload = { owner, name, total, id, dir: join(this.filesRoot(), id), next: 0, bytes: 0, writing: false };
      this.pending.set(key, upload);
    }
    if (upload.owner !== owner || upload.name !== name || upload.total !== total || upload.next !== index || upload.writing) {
      await this.cancel(owner, key);
      throw new Error('UPLOAD_OUT_OF_ORDER');
    }

    clearTimeout(upload.timer);
    upload.writing = true;
    const temporary = join(upload.dir, '.partial');
    try {
      if (!upload.file) {
        await mkdir(upload.dir, { recursive: true });
        upload.file = await open(temporary, 'wx', 0o600);
      }
      await upload.file.writeFile(data);
      upload.bytes += data.length;
      upload.next++;
      if (this.pending.get(key) !== upload) throw new Error('UPLOAD_EXPIRED');
      if (upload.next < total) {
        upload.writing = false;
        upload.timer = setTimeout(() => void this.cancel(owner, key).catch(() => {}), this.idleMs);
        upload.timer.unref();
        return;
      }
      await upload.file.close();
      const path = join(upload.dir, name);
      await rename(temporary, path);
      if (this.pending.get(key) !== upload) throw new Error('UPLOAD_EXPIRED');
      this.pending.delete(key);
      return { id: upload.id, path, name, size: upload.bytes, mimeType: 'application/zip', kind: 'file' };
    } catch (error) {
      if (this.pending.get(key) === upload) this.pending.delete(key);
      await this.discard(upload);
      throw error;
    }
  }
}
