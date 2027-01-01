import type { DirectoryReference, DirectorySummary } from '../../shared/directory-references';
import { app, clipboard, nativeImage } from 'electron';
import { createHash, randomUUID } from 'crypto';
import { basename, isAbsolute, join } from 'path';
import { fileURLToPath } from 'url';
import { execFileSync } from 'child_process';
import { constants, promises as fs } from 'fs';
import { ATTACHMENT_MIME_TYPES, attachmentExtension, attachmentLimitError, attachmentSizeLimit, MAX_INLINE_ATTACHMENT_BYTES, supportsDocumentThumbnail } from '../../shared/attachment-policy';
import type { AttachmentImportResult } from '../../shared/attachment-policy';
import type { Attachment } from '../../shared/types';
import { ZipUploads } from './zip-uploads';

export function createZipUploads(chunkBytes: number) {
  return new ZipUploads(() => join(app.getPath('userData'), 'attachments', 'files'), chunkBytes);
}

function validateFile(name: string, size: number): string {
  const mimeType = ATTACHMENT_MIME_TYPES[attachmentExtension(name)];
  if (!mimeType) throw new Error(`${name}: this file format is not supported.`);
  const max = attachmentSizeLimit(name);
  if (size > max) throw new Error(attachmentLimitError(name));
  if (size === 0) throw new Error(`${name}: this file is empty.`);
  return mimeType;
}
function metadata(id: string, path: string, name: string, size: number, mimeType: string): Attachment {
  return { id, path, name, size, mimeType, kind: mimeType.startsWith('image/') ? 'image' : 'file' };
}
function directoryReference(real: string, stat: { dev: number; ino: number }): DirectoryReference {
  const id = createHash('sha256').update(JSON.stringify([real, stat.dev, stat.ino])).digest('hex');
  return { id: 'folder:' + id, name: basename(real) || real, path: real, origin: 'local' };
}

/** Recheck the actual target on dispatch, including retries and queued turns. */
export async function validateDirectoryReferences(refs: DirectoryReference[]): Promise<void> {
  if (!Array.isArray(refs)) throw new Error('Invalid folder references.');
  for (const ref of refs) {
    if (ref?.origin !== 'local' || typeof ref.path !== 'string' || !isAbsolute(ref.path)) {
      throw new Error('Invalid local folder reference.');
    }
    try {
      const real = await fs.realpath(ref.path);
      const stat = await fs.stat(real);
      if (!stat.isDirectory() || real !== ref.path || directoryReference(real, stat).id !== ref.id) {
        throw new Error('Folder changed');
      }
      await fs.access(real, constants.R_OK | constants.X_OK);
    } catch {
      throw new Error(`${basename(ref.path)}: folder changed or is inaccessible. Check access and drag it in again.`);
    }
  }
}

// Only invoked when the folder tooltip opens. Never descend into subfolders
// or send names to the renderer. Bound the work even on very large drops.
export async function getComposerFolderSummary(ref: DirectoryReference): Promise<DirectorySummary | null> {
  try {
    await validateDirectoryReferences([ref]);
    const summary = { files: 0, folders: 0, truncated: false };
    const dir = await fs.opendir(ref.path);
    for await (const entry of dir) {
      if (entry.name === '.DS_Store' || entry.name === 'Thumbs.db') continue;
      if (summary.files + summary.folders >= 1000) {
        summary.truncated = true;
        break;
      }
      if (entry.isDirectory()) summary.folders++;
      else summary.files++;
    }
    return summary;
  } catch {
    return null;
  }
}

/** Thumbnail only an imported snapshot, never an arbitrary renderer-supplied path. */
export async function readComposerDocumentThumbnail(id: string, name: string): Promise<string | null> {
  if (typeof id !== 'string' || !/^[a-f0-9-]{36,64}$/i.test(id)
    || typeof name !== 'string' || basename(name) !== name || !supportsDocumentThumbnail(name)) return null;
  try {
    const root = await fs.realpath(join(app.getPath('userData'), 'attachments', 'files'));
    const file = join(root, id, name);
    if (await fs.realpath(file) !== file) return null;
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > attachmentSizeLimit(name)) return null;
    const thumbnail = await nativeImage.createThumbnailFromPath(file, { width: 240, height: 240 });
    return thumbnail.isEmpty() ? null : thumbnail.toDataURL();
  } catch {
    // Quick Look may be unavailable or lack a generator for this file type.
    return null;
  }
}

export async function importAttachmentPaths(paths: string[], allowDirectories = false): Promise<AttachmentImportResult> {
  const result: AttachmentImportResult = { attachments: [], errors: [] };
  if (!Array.isArray(paths) || paths.length > 32) throw new Error('Attach up to 32 files at a time.');
  for (const source of new Set(paths)) {
    try {
      if (typeof source !== 'string') throw new Error('Invalid file path.');
      const real = await fs.realpath(source);
      const stat = await fs.stat(real);
      if (allowDirectories && stat.isDirectory()) {
        await fs.access(real, constants.R_OK | constants.X_OK);
        (result.directoryReferences ??= []).push(directoryReference(real, stat));
        continue;
      }
      if (!stat.isFile()) throw new Error(`${basename(source)}: select a file, not a folder.`);
      const name = basename(real);
      const mimeType = validateFile(name, stat.size);
      const id = createHash('sha256').update(`${real}\0${stat.size}\0${stat.mtimeMs}`).digest('hex');
      const dir = join(app.getPath('userData'), 'attachments', 'files', id);
      const target = join(dir, name);
      await fs.mkdir(dir, { recursive: true });
      // Reattaching the same file reuses its snapshot and deduplicates in the composer.
      try {
        await fs.access(target);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        const temporary = join(dir, `.import-${randomUUID()}`);
        try {
          await fs.copyFile(real, temporary, constants.COPYFILE_EXCL);
          if (mimeType === 'application/zip') {
            const copied = await fs.stat(temporary);
            validateFile(name, copied.size);
            if (copied.size !== stat.size) throw new Error(`${name}: file changed during import. Please try again.`);
          }
          // Publish only complete snapshots, including concurrent imports of the same file.
          await fs.rename(temporary, target);
        } finally {
          await fs.rm(temporary, { force: true });
        }
      }
      result.attachments.push(metadata(id, target, name, stat.size, mimeType));
    } catch (error) {
      result.errors.push(error instanceof Error ? error.message : 'Could not attach this file.');
    }
  }
  return result;
}
export async function importAttachmentBytes(name: string, data: Uint8Array): Promise<Attachment> {
  if (typeof name !== 'string' || !data || !(data instanceof Uint8Array)) throw new Error('Invalid attachment.');
  const safeName = basename(name);
  const mimeType = validateFile(safeName, data.byteLength);
  if (mimeType !== 'application/zip' && data.byteLength > MAX_INLINE_ATTACHMENT_BYTES) throw new Error('Save this video as a file, then attach it using the file picker.');
  const id = randomUUID();
  const dir = join(app.getPath('userData'), 'attachments', 'files', id);
  await fs.mkdir(dir, { recursive: true });
  const target = join(dir, safeName);
  try {
    await fs.writeFile(target, data);
  } catch (error) {
    await fs.rm(dir, { recursive: true, force: true });
    throw error;
  }
  return metadata(id, target, safeName, data.byteLength, mimeType);
}

export function clipboardFilePaths(): string[] {
  const formats = clipboard.availableFormats();
  const paths = new Set<string>();
  for (const format of ['public.file-url', 'text/uri-list']) {
    if (!formats.includes(format)) continue;
    const value = clipboard.readBuffer(format).toString('utf8');
    for (const line of value.split(/[\r\n\0]+/)) {
      if (!line.startsWith('file://')) continue;
      try { paths.add(fileURLToPath(line)); } catch { /* ignore non-local URLs */ }
    }
  }
  if (process.platform === 'darwin' && formats.includes('NSFilenamesPboardType')) {
    try {
      const buffer = clipboard.readBuffer('NSFilenamesPboardType');
      if (buffer.length > 0 && buffer.length < 1024 * 1024) {
        const parsed: unknown = JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '--', '-'], { input: buffer, timeout: 1000 }).toString());
        if (Array.isArray(parsed)) for (const path of parsed) if (typeof path === 'string') paths.add(path);
      }
    } catch { /* file URLs above may still be available */ }
  }
  return Array.from(paths);
}
