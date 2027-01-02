import { ATTACHMENT_MIME_TYPES, attachmentExtension, attachmentLimitError, attachmentSizeLimit, MAX_INLINE_ATTACHMENT_BYTES, ZIP_IPC_CHUNK_BYTES } from '../../shared/attachment-policy';
import { mergeDirectoryReferences, REMOTE_DIRECTORY_ERROR } from '../../shared/directory-references';
import type { AttachmentImportResult } from '../../shared/attachment-policy';

// Some clipboard File objects have a MIME type but no extension. Never
// override an explicit extension (Office documents can also be ZIPs).
function clipboardName(file: File): string {
  if (attachmentExtension(file.name)) return file.name;
  switch (file.type) {
    case 'application/zip':
    case 'application/x-zip-compressed':
      return `${file.name || 'archive'}.zip`;
    case 'image/png': return 'image.png';
    case 'image/jpeg': return 'image.jpg';
    case 'image/webp': return 'image.webp';
    case 'image/gif': return 'image.gif';
    default: return file.name;
  }
}

// Some native drags expose folders only through DataTransfer.items. Extract
// synchronously while the drop event still has access to the drag data store.
export function droppedFiles(data: DataTransfer): File[] {
  const files = Array.from(data.files);
  const items = Array.from(data.items ?? []).filter(item => item.kind === 'file');
  if (items.length > files.length) {
    const fromItems = items.flatMap(item => item.getAsFile() ?? []);
    if (fromItems.length > files.length) return fromItems;
  }
  return files;
}

// Clipboard-only ZIPs have no native path. Await each write before reading more.
async function importZipBlob(file: File, name: string) {
  const key = crypto.randomUUID();
  const total = Math.ceil(file.size / ZIP_IPC_CHUNK_BYTES);
  try {
    for (let index = 0; index < total; index++) {
      const start = index * ZIP_IPC_CHUNK_BYTES;
      const bytes = new Uint8Array(await file.slice(start, start + ZIP_IPC_CHUNK_BYTES).arrayBuffer());
      if (bytes.length !== Math.min(ZIP_IPC_CHUNK_BYTES, file.size - start)) throw new Error(`${name}: incomplete file.`);
      const attachment = await window.electron.appendZipChunk(key, name, index, total, bytes);
      if (attachment) return attachment;
    }
    throw new Error(`${name}: incomplete file.`);
  } catch (error) {
    await window.electron.cancelZipImport(key).catch(() => {});
    throw error;
  }
}

export async function importComposerFiles(files: File[], dropTarget?: 'local' | 'remote'): Promise<AttachmentImportResult> {
  const result: AttachmentImportResult = { attachments: [], errors: [] };
  const paths: string[] = [];
  for (const file of files) {
    try {
      const path = window.electron.getPathForFile(file);
      if (path) { paths.push(path); continue; }
      const name = clipboardName(file);
      if (!ATTACHMENT_MIME_TYPES[attachmentExtension(name)]) throw new Error(`${name}: this file format is not supported.`);
      if (file.size > attachmentSizeLimit(name)) throw new Error(attachmentLimitError(name));
      if (attachmentExtension(name) === '.zip' && file.size > ZIP_IPC_CHUNK_BYTES) {
        result.attachments.push(await importZipBlob(file, name));
        continue;
      }
      if (file.size > MAX_INLINE_ATTACHMENT_BYTES) throw new Error(`${name}: save the video as a file, then attach it using the file picker.`);
      result.attachments.push(await window.electron.createFileAttachment(name, new Uint8Array(await file.arrayBuffer())));
    } catch (error) { result.errors.push(error instanceof Error ? error.message : 'Could not attach this file.'); }
  }
  if (paths.length) {
    const imported = dropTarget
      ? await window.electron.importComposerPaths(paths)
      : await window.electron.importAttachments(paths);
    if (imported.directoryReferences?.length) {
      if (dropTarget === 'local') result.directoryReferences = mergeDirectoryReferences(imported.directoryReferences);
      else result.errors.push(REMOTE_DIRECTORY_ERROR);
    }
    result.attachments.push(...imported.attachments);
    result.errors.push(...imported.errors);
  }
  return result;
}
