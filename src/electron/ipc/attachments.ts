import { dialog, ipcMain, type BrowserWindow } from 'electron';
import { ATTACHMENT_MIME_TYPES, ZIP_IPC_CHUNK_BYTES } from '../../shared/attachment-policy';
import { createZipUploads, clipboardFilePaths, getComposerFolderSummary, importAttachmentBytes, importAttachmentPaths, readComposerDocumentThumbnail } from '../libs/file-attachments';
import { ipcMainHandle, ipcMainOn } from '../util';

export function setupAttachmentIPC(mainWindow: BrowserWindow): void {
  ipcMainHandle('import-composer-paths', (_event, paths: string[]) => importAttachmentPaths(paths, true));
  ipcMainHandle('get-composer-folder-summary', (_event, ref) => getComposerFolderSummary(ref));
  ipcMainHandle('read-composer-document-thumbnail', (_event, id: string, name: string) => readComposerDocumentThumbnail(id, name));
  ipcMainHandle('import-attachments', (_event, paths: string[]) => importAttachmentPaths(paths));
  ipcMainHandle('create-file-attachment', (_event, name: string, data: Uint8Array) => importAttachmentBytes(name, data));
  const uploads = createZipUploads(ZIP_IPC_CHUNK_BYTES);
  const watching = new WeakSet<Electron.WebContents>();
  ipcMainHandle('composer-zip-chunk', (event, key: string, name: string, index: number, total: number, bytes: Uint8Array) => {
    const sender = event.sender;
    const owner = String(sender.id);
    if (!watching.has(sender)) {
      watching.add(sender);
      sender.once('destroyed', () => uploads.clear(owner));
      sender.on('render-process-gone', () => uploads.clear(owner));
      sender.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
        if (isMainFrame && !isSameDocument) uploads.clear(owner);
      });
    }
    return uploads.receive(owner, key, name, index, total, bytes);
  });
  ipcMainHandle('composer-zip-cancel', (event, key: string) => uploads.cancel(String(event.sender.id), key));
  ipcMain.removeAllListeners('clipboard-file-paths');
  ipcMainOn('clipboard-file-paths', (event) => { event.returnValue = clipboardFilePaths(); });
  ipcMainHandle('choose-attachments', async () => {
    const selected = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Supported files', extensions: Object.keys(ATTACHMENT_MIME_TYPES).map(ext => ext.slice(1)) }],
    });
    return selected.canceled ? { attachments: [], errors: [] } : importAttachmentPaths(selected.filePaths);
  });
}
