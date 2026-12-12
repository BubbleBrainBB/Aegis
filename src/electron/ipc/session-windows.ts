import { BrowserWindow, shell, type BrowserWindowConstructorOptions } from 'electron';
import { getSession } from '../libs/session-store';
import { DEV_SERVER_URL, getPreloadPath, getUIPath, ipcMainHandle, isDev } from '../util';
import type { ServerEvent } from '../../shared/types';

/** Secondary windows own ephemeral UI state, while task data stays shared. */
export const sessionWindows = new Map<number, { window: BrowserWindow; rendererState: Record<string, string> }>();

/** A time worth sending: a finite number above zero. A 0, NaN or null in its place is no time. */
function isTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

export function broadcastSessionEvent(primary: BrowserWindow, event: ServerEvent): void {
  // A window first hears of a new task through one of many status events; each
  // one carries the task's number and when the task was made, so none of their
  // senders has to. A window keeps that time for the session, so a sender's value
  // that is no time gives way to the row's, as a missing one does.
  if (event.type === 'session.status' && !event.payload.device && (event.payload.number === undefined || !isTime(event.payload.createdAt))) {
    const row = getSession(event.payload.sessionId);
    const number = event.payload.number === undefined ? row?.task_number : undefined;
    const made = row?.created_at;
    const createdAt = !isTime(event.payload.createdAt) && isTime(made) ? made : undefined;
    if (number || createdAt) {
      event = { ...event, payload: { ...event.payload, ...(number ? { number } : {}), ...(createdAt ? { createdAt } : {}) } };
    }
  }
  const targets = event.type === 'session.open' ? [primary] : [primary, ...[...sessionWindows.values()].map(value => value.window)];
  for (const win of new Set(targets)) {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('server-event', JSON.stringify(event));
  }
}

export function setupSessionWindowsIPC(options: {
  backgroundColor: () => string;
  /** Extra constructor options (glass windows are transparent). */
  windowOptions?: () => Partial<BrowserWindowConstructorOptions>;
  rendererState: () => Record<string, string>;
  onCreate: (win: BrowserWindow, options: Partial<BrowserWindowConstructorOptions>) => void;
}) {
  ipcMainHandle('open-session-window', async (_, sessionId: string) => {
    const task = typeof sessionId === 'string' ? getSession(sessionId) : undefined;
    if (!task || task.hidden_from_threads) throw new Error('This conversation is no longer available.');
    const extraOptions = options.windowOptions?.() ?? {};
    const win = new BrowserWindow({
      width: 1100, height: 800, minWidth: 560, minHeight: 600, show: false,
      title: task.title, titleBarStyle: 'hidden', trafficLightPosition: { x: 15, y: 15 },
      backgroundColor: options.backgroundColor(),
      ...extraOptions,
      webPreferences: { preload: getPreloadPath(), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
    });
    const rendererState = { ...options.rendererState() };
    // Retain appearance and provider preferences, start with fresh navigation.
    for (const key of Object.keys(rendererState)) {
      if (/tabs|browser|board/i.test(key)) delete rendererState[key];
    }
    try {
      const saved = JSON.parse(rendererState['cowork-app-storage'] || '{}');
      const state: Record<string, unknown> = { activeWorkspace: 'chat' };
      for (const key of ['theme', 'themeState', 'uiFontFamily', 'chatCodeFontFamily', 'skinImage', 'skinImageData', 'skinOpacity']) {
        if (saved.state?.[key] !== undefined) state[key] = saved.state[key];
      }
      rendererState['cowork-app-storage'] = JSON.stringify({ ...saved, state });
    } catch { delete rendererState['cowork-app-storage']; }
    sessionWindows.set(win.webContents.id, { window: win, rendererState });
    const webContentsId = win.webContents.id;
    win.once('closed', () => sessionWindows.delete(webContentsId));
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(url)) void shell.openExternal(url);
      return { action: 'deny' };
    });
    win.webContents.on('will-navigate', (event, url) => {
      if (url !== win.webContents.getURL()) {
        event.preventDefault();
        if (/^https?:/i.test(url)) void shell.openExternal(url);
      }
    });
    options.onCreate(win, extraOptions);
    try {
      if (isDev()) {
        const url = new URL(DEV_SERVER_URL);
        url.searchParams.set('sessionWindow', sessionId);
        await win.loadURL(url.toString());
      } else {
        await win.loadFile(getUIPath(), { query: { sessionWindow: sessionId } });
      }
      win.show();
    } catch (error) { win.destroy(); throw error; }
  });
}
