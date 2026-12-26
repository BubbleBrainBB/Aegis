import { BOT_COMPOSER_MODEL_PREFIX } from '../shared/bots';
import { COMPOSER_HIDDEN_AGENTS_EVENT, COMPOSER_HIDDEN_AGENTS_KEY } from '../shared/composer-agents';
import { setupSessionWindowsIPC, sessionWindows } from './ipc/session-windows';
import { app, autoUpdater as nativeUpdater, BrowserWindow, Menu, dialog, screen, shell, ipcMain, nativeTheme, powerMonitor, safeStorage, session } from 'electron';
import { queueSessionLink } from './ipc/session-links';
import {
  applyWindowMaterial,
  glassSupported,
  glassWindowOptions,
  isGlassWindow,
  isWindowFullScreen,
  registerGlassWindow,
  savedAppearanceWantsGlass,
  setThemedMaterial,
  watchFullScreen,
} from './window-glass';
import { isWindowInFront, watchWindowFocus } from './window-focus';
import {
  registerTitlebarPointer,
  setTitlebarPointerWatching,
  TITLEBAR_POINTER_WATCH_CHANNEL,
} from './titlebar-pointer';
import * as fs from 'fs';
import * as path from 'path';
import { setupIPCHandlers, cleanup } from './ipc-handlers';
import { registerBrowserIpc, disposeBrowserIpc, runBrowserShortcut } from './browser-ipc';
import { disposeIosSimulatorIpc } from './ios-simulator-ipc';
import { registerDesignModeIpc } from './design-mode-ipc';
import { applyUserDataOverride } from './libs/user-data-override';
import { startupMark } from './libs/startup-trace';
import { beginStartup, noteFirstWindowLoaded, whenStartupSettled } from './libs/startup-gate';
import { browserManager } from './browserManager';
import { setPageBackgrounds } from './browser/page-view';
import {
  assertTrustedIpcSender,
  isDev,
  getPreloadPath,
  getUIPath,
  DEV_SERVER_URL,
  ipcMainHandle,
  ipcMainOn,
} from './util';
import { startShellEnvironment, type ShellEnvironmentCache } from './libs/shell-environment';
import { preloadClaudeAgentSdk } from './libs/runner';
import { listRunningSessions } from './libs/session-store';
import { buildUpdateDetail, createAppUpdater, releasePageUrl } from './libs/app-updater';
import { guardWidgetFrameNavigation, installWidgetProtocol, registerWidgetIpc, registerWidgetSchemePrivileged } from './widget-protocol';
import { guardSandboxFrameNavigation, guardSandboxFrameRequests } from './libs/frame-navigation-guard';
import { BROWSER_SESSION_PARTITION } from '../shared/browser-types';

startupMark('main module loaded');

// Generative-UI widgets load from aegis-widget:// (see widget-protocol.ts);
// a privileged scheme has to be declared before the app is ready.
registerWidgetSchemePrivileged();
app.on('web-contents-created', (_event, contents) => {
  guardWidgetFrameNavigation(contents);
  // App windows only: the browser pane shows real sites, whose own frames navigate.
  if (contents.session !== session.fromPartition(BROWSER_SESSION_PARTITION)) guardSandboxFrameNavigation(contents);
});

// close 确认用：数据库未初始化等异常一律按 0 处理，绝不阻塞关窗
function countRunningSessionsSafe(): number {
  try {
    return listRunningSessions().length;
  } catch {
    return 0;
  }
}

// 禁用 macOS 窗口恢复提示（避免强制退出后弹出 "reopen windows" 对话框卡住启动）
if (process.platform === 'darwin') {
  try {
    const savedStatePath = path.join(
      app.getPath('home'),
      'Library',
      'Saved Application State',
      'com.github.electron.savedState'
    );
    if (fs.existsSync(savedStatePath)) {
      fs.rmSync(savedStatePath, { recursive: true, force: true });
    }
  } catch {
    // ignore
  }
}

function configureUserDataPath(): void {
  // Explicit isolation for tests and fresh-user simulation. macOS resolves
  // appData through system APIs that ignore $HOME, so an env override is the
  // only reliable way to point a launch at a sandboxed data directory. A
  // folder that cannot be used ends the launch here, before anything reads a
  // profile: see libs/user-data-override.ts.
  const overridden = applyUserDataOverride(process.env.AEGIS_USER_DATA_DIR, {
    setUserData: (dir) => app.setPath('userData', dir),
    quit: (code) => {
      process.exit(code);
      // Not reached: this early, process.exit ends the process on the spot.
      // Once the app is running Electron lets it finish its turn first, and
      // nothing of the app may run on the default profile, so should that
      // ever be the case here too, the process is ended from outside.
      process.kill(process.pid, 'SIGKILL');
    },
  });
  if (overridden) return;

  if (!isDev()) {
    return;
  }

  const devUserDataPath = path.join(app.getPath('appData'), 'Aegis Dev');
  app.setPath('userData', devUserDataPath);
}

configureUserDataPath();

let mainWindow: BrowserWindow | null = null;
// Queue cold-start links until the renderer requests its initial session list.
app.on('open-url', (event, url) => {
  if (queueSessionLink(url)) {
    event.preventDefault();
    if (app.isReady()) showMainWindow();
  }
});
for (const arg of process.argv) queueSessionLink(arg);
if (app.isPackaged && !process.env.AEGIS_USER_DATA_DIR) {
  if (!app.requestSingleInstanceLock()) app.quit();
  app.on('second-instance', (_event, argv) => {
    for (const arg of argv) queueSessionLink(arg);
    showMainWindow();
  });
  app.setAsDefaultProtocolClient('aegis');
}
let devFileWatcher: fs.FSWatcher | null = null;
let updateCheckStarted = false;
let latestUiResumeState: import('../shared/types').UiResumeState | null = null;
let isQuitting = false;
let allowCloseAfterProjectEditorFlush = false;
let projectEditorCloseFlushInProgress = false;

// Mirror the current unsaved editor content in the main process so close/quit
// can write it synchronously without depending on late renderer IPC.
type PendingProjectEditorDraft = {
  cwd: string;
  filePath: string;
  content: string;
};
let pendingProjectEditorDraft: PendingProjectEditorDraft | null = null;
const EDITABLE_PROJECT_EDITOR_EXTENSIONS = new Set(['.txt', '.md', '.mdx']);
let handledTerminationSignal = false;

function setPendingProjectEditorDraft(draft: PendingProjectEditorDraft | null): void {
  pendingProjectEditorDraft =
    draft && typeof draft.filePath === 'string' && draft.filePath.length > 0
      ? { cwd: draft.cwd || '', filePath: draft.filePath, content: draft.content ?? '' }
      : null;
}

// Synchronous close/quit fallback. Only writes existing editable text files
// inside the current project root.
function flushPendingProjectEditorDraftSync(suppliedDraft?: PendingProjectEditorDraft | null): void {
  const draft = suppliedDraft === undefined ? pendingProjectEditorDraft : suppliedDraft;
  if (!draft) return;
  if (suppliedDraft === undefined) pendingProjectEditorDraft = null;
  try {
    const root = path.resolve(draft.cwd || '.');
    const resolved = path.resolve(root, draft.filePath || '');
    const ext = path.extname(resolved).toLowerCase();
    if (!EDITABLE_PROJECT_EDITOR_EXTENSIONS.has(ext)) {
      return;
    }
    const rel = path.relative(root, resolved);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      return;
    }
    const stat = fs.existsSync(resolved) ? fs.statSync(resolved) : null;
    if (!stat?.isFile()) {
      return;
    }
    const tempPath = path.join(
      path.dirname(resolved),
      `.${path.basename(resolved)}.${process.pid}.${Date.now()}.${Math.random()
        .toString(36)
        .slice(2)}.tmp`
    );
    try {
      fs.writeFileSync(tempPath, draft.content ?? '', { encoding: 'utf8', mode: stat.mode });
      fs.renameSync(tempPath, resolved);
    } finally {
      try {
        if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
      } catch {
        // ignore cleanup failures
      }
    }
  } catch (error) {
    console.warn('[ProjectEditor] Failed to flush pending draft synchronously:', error);
  }
}

function flushPendingProjectEditorDraftForTermination(signal: NodeJS.Signals): void {
  if (handledTerminationSignal) return;
  handledTerminationSignal = true;
  isQuitting = true;
  logDevLifecycle('process.signal', { signal });
  flushPendingProjectEditorDraftSync();
  if (mainWindow && !mainWindow.isDestroyed()) {
    saveWindowState(mainWindow);
  }
  if (latestUiResumeState) {
    saveUiResumeState(latestUiResumeState);
  }
  try {
    devFileWatcher?.close();
  } catch {
    // ignore cleanup failures during termination
  }
  devFileWatcher = null;
  disposeBrowserIpc();
  disposeIosSimulatorIpc();
  cleanup();
  process.exit(0);
}

process.once('SIGINT', flushPendingProjectEditorDraftForTermination);
process.once('SIGTERM', flushPendingProjectEditorDraftForTermination);

// A check is one small request to GitHub: often enough that a release shows
// up in the rail soon after it is out, without anyone asking for a check.
const UPDATE_CHECK_INTERVAL_MS = 10 * 60 * 1000;
const RELEASES_URL = 'https://github.com/BubbleBrainBB/Aegis/releases';
const PROJECT_EDITOR_FLUSH_REQUEST_CHANNEL = 'project-editor-flush-request';
const PROJECT_EDITOR_FLUSH_RESPONSE_CHANNEL = 'project-editor-flush-response';

type ProjectEditorFlushResponse = {
  requestId?: string;
  ok?: boolean;
  message?: string;
};

function requestProjectEditorFlush(
  win: BrowserWindow,
  timeoutMs = 5000
): Promise<{ ok: boolean; message?: string }> {
  if (win.isDestroyed() || win.webContents.isDestroyed()) {
    return Promise.resolve({ ok: true });
  }

  const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: { ok: boolean; message?: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      ipcMain.removeListener(PROJECT_EDITOR_FLUSH_RESPONSE_CHANNEL, handleResponse);
      resolve(result);
    };
    const handleResponse = (event: Electron.IpcMainEvent, response: ProjectEditorFlushResponse) => {
      try {
        assertTrustedIpcSender(event);
      } catch {
        return;
      }
      if (event.sender !== win.webContents) return;
      if (!response || response.requestId !== requestId) return;
      finish({
        ok: response.ok !== false,
        message: response.message,
      });
    };
    const timeoutId = setTimeout(() => {
      finish({ ok: false, message: 'Timed out while saving the project editor before closing.' });
    }, timeoutMs);

    ipcMain.on(PROJECT_EDITOR_FLUSH_RESPONSE_CHANNEL, handleResponse);

    try {
      win.webContents.send(PROJECT_EDITOR_FLUSH_REQUEST_CHANNEL, { requestId });
    } catch (error) {
      finish({
        ok: false,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });
}

// The renderer reports each variant's page background once it has applied a
// theme, so new and resized windows paint the theme color instead of a
// generic one before the UI draws.
const themedBackgrounds: Partial<Record<'light' | 'dark', string>> = {};

function getMainWindowBackgroundColor(): string {
  const variant = nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
  return themedBackgrounds[variant] ?? (variant === 'dark' ? '#111214' : '#ffffff');
}


function getWindowShellState(win: BrowserWindow): { rounded: boolean; fullScreen: boolean; focused: boolean } {
  const fullScreen = isWindowFullScreen(win);
  return {
    rounded: process.platform === 'darwin' && !win.isMaximized() && !fullScreen,
    fullScreen,
    focused: isWindowInFront(win),
  };
}

function emitWindowShellState(win: BrowserWindow): void {
  // A window loses the front as it closes, when its page may already be gone.
  if (win.isDestroyed() || win.webContents.isDestroyed()) {
    return;
  }

  win.webContents.send('window-shell-state', getWindowShellState(win));
}

function registerWindowShellState(win: BrowserWindow): void {
  const emit = () => emitWindowShellState(win);

  win.on('maximize', emit);
  win.on('unmaximize', emit);
  watchWindowFocus(win, emit);
  // Glass windows paint solid from the moment fullscreen starts; see watchFullScreen.
  watchFullScreen(win, () => {
    applyWindowMaterial(win, getMainWindowBackgroundColor());
    emit();
  });
  win.webContents.on('did-finish-load', emit);
  registerTitlebarPointer(win, { screenApi: screen });
}

function logDevLifecycle(event: string, details?: unknown): void {
  if (!isDev()) {
    return;
  }

  if (details === undefined) {
    console.log(`[Dev Lifecycle] ${event}`);
    return;
  }

  console.log(`[Dev Lifecycle] ${event}`, details);
}

function shouldAutoOpenDevTools(): boolean {
  return process.env.AEGIS_OPEN_DEVTOOLS === '1';
}

// 窗口状态持久化
interface WindowState {
  x?: number;
  y?: number;
  width: number;
  height: number;
  isMaximized?: boolean;
}

function getWindowStateFile(): string {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function getUiResumeStateFile(): string {
  return path.join(app.getPath('userData'), 'ui-resume-state.json');
}

function loadUiResumeState(): import('../shared/types').UiResumeState | null {
  try {
    const file = getUiResumeStateFile();
    if (!fs.existsSync(file)) {
      return null;
    }
    return JSON.parse(fs.readFileSync(file, 'utf-8')) as import('../shared/types').UiResumeState;
  } catch {
    return null;
  }
}

function saveUiResumeState(state: import('../shared/types').UiResumeState): void {
  latestUiResumeState = state;
  try {
    fs.writeFileSync(getUiResumeStateFile(), JSON.stringify(state));
  } catch {
    // ignore
  }
}

function clearUiResumeState(): void {
  latestUiResumeState = null;
  try {
    const file = getUiResumeStateFile();
    if (fs.existsSync(file)) {
      fs.unlinkSync(file);
    }
  } catch {
    // ignore
  }
}

// Renderer key-value state persisted in userData instead of localStorage.
// localStorage is scoped to the page origin, which flips between the dev
// server (http://127.0.0.1:<port>) and the dist-react fallback (file://), so
// anything kept there — onboarding flag, draft sessions — silently "resets"
// whenever the origin changes. This store is origin-independent.
let rendererStateCache: Record<string, string> | null = null;
let rendererStateWriteTimer: NodeJS.Timeout | null = null;

function getRendererStateFile(): string {
  return path.join(app.getPath('userData'), 'renderer-state.json');
}

function loadRendererState(): Record<string, string> {
  if (rendererStateCache) {
    return rendererStateCache;
  }
  try {
    const file = getRendererStateFile();
    rendererStateCache = fs.existsSync(file)
      ? (JSON.parse(fs.readFileSync(file, 'utf-8')) as Record<string, string>)
      : {};
  } catch {
    rendererStateCache = {};
  }
  return rendererStateCache;
}

function flushRendererState(): void {
  if (rendererStateWriteTimer) {
    clearTimeout(rendererStateWriteTimer);
    rendererStateWriteTimer = null;
  }
  if (!rendererStateCache) {
    return;
  }
  try {
    const file = getRendererStateFile();
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(rendererStateCache));
    fs.renameSync(tmp, file);
  } catch {
    // ignore — next write retries
  }
}

function scheduleRendererStateWrite(): void {
  if (rendererStateWriteTimer) {
    return;
  }
  rendererStateWriteTimer = setTimeout(() => {
    rendererStateWriteTimer = null;
    flushRendererState();
  }, 150);
}

function loadWindowState(): WindowState {
  try {
    const windowStateFile = getWindowStateFile();
    if (fs.existsSync(windowStateFile)) {
      return JSON.parse(fs.readFileSync(windowStateFile, 'utf-8'));
    }
  } catch {
    // 忽略错误，使用默认值
  }
  return { width: 1200, height: 800 };
}

function saveWindowState(win: BrowserWindow): void {
  try {
    const windowStateFile = getWindowStateFile();
    const state: WindowState = win.isMaximized()
      ? { ...loadWindowState(), isMaximized: true }
      : { ...win.getBounds(), isMaximized: false };
    fs.writeFileSync(windowStateFile, JSON.stringify(state));
  } catch {
    // 忽略保存错误
  }
}

async function waitForUiFile(filePath: string, timeoutMs = 15000): Promise<void> {
  const startedAt = Date.now();
  while (!fs.existsSync(filePath)) {
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error(`UI file not found after ${timeoutMs}ms: ${filePath}`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}

async function waitForDevServer(url: string, timeoutMs = 15000): Promise<boolean> {
  const startedAt = Date.now();

  while (Date.now() - startedAt <= timeoutMs) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 1500);

    try {
      const response = await fetch(url, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      if (response.ok) {
        clearTimeout(timeout);
        return true;
      }
    } catch {
      // keep waiting
    } finally {
      clearTimeout(timeout);
    }

    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  return false;
}

async function loadDistFallbackUi(win: BrowserWindow): Promise<void> {
  try {
    const uiPath = getUIPath();
    await waitForUiFile(uiPath);
    if (win.isDestroyed()) {
      return;
    }
    await win.loadFile(uiPath);
    startDevFileReloadWatcher(win);
  } catch (fallbackError) {
    console.error('[Dev] Failed to load dist-react fallback UI:', fallbackError);
  }
}

async function loadDevUi(win: BrowserWindow): Promise<void> {
  const devServerReady = await waitForDevServer(DEV_SERVER_URL, 10000);

  if (!devServerReady) {
    console.warn('[Dev] Vite dev server not reachable in time, falling back to dist-react');
    await loadDistFallbackUi(win);
    return;
  }

  try {
    if (win.isDestroyed()) {
      return;
    }
    await win.loadURL(DEV_SERVER_URL);
  } catch (error) {
    console.warn('[Dev] Failed to load Vite dev server, falling back to dist-react:', error);
    await loadDistFallbackUi(win);
  }
}

function startDevFileReloadWatcher(win: BrowserWindow): void {
  if (devFileWatcher) {
    return;
  }

  const distDir = path.join(app.getAppPath(), 'dist-react');
  if (!fs.existsSync(distDir)) {
    return;
  }

  let reloadTimer: NodeJS.Timeout | null = null;

  try {
    devFileWatcher = fs.watch(distDir, { recursive: true }, () => {
      if (reloadTimer) {
        clearTimeout(reloadTimer);
      }
      reloadTimer = setTimeout(() => {
        if (!win.isDestroyed()) {
          win.webContents.reloadIgnoringCache();
        }
      }, 150);
    });
  } catch (error) {
    console.warn('[Dev] Failed to watch dist-react for reload:', error);
  }
}

function createWindow(): void {
  const windowState = loadWindowState();
  const glassOptions = glassWindowOptions(savedAppearanceWantsGlass(loadRendererState()));

  mainWindow = new BrowserWindow({
    x: windowState.x,
    y: windowState.y,
    width: windowState.width,
    height: windowState.height,
    minWidth: 560,
    minHeight: 600,
    title: 'Aegis',
    titleBarStyle: 'hidden',
    trafficLightPosition: { x: 15, y: 15 },
    ...(process.platform === 'darwin' ? { roundedCorners: true } : {}),
    backgroundColor: getMainWindowBackgroundColor(),
    // Transparent only when the saved theme is glass (see window-glass.ts).
    ...glassOptions,
    webPreferences: {
      preload: getPreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Keep debounce timers running in the background so editor autosave
      // still fires when the user switches away and immediately quits.
      backgroundThrottling: false,
    },
  });

  // 恢复最大化状态
  if (windowState.isMaximized) {
    mainWindow.maximize();
  }

  // Links from the renderer (target=_blank / window.open) must never spawn a
  // bare Electron popup — hand them to the system default browser instead.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (queueSessionLink(url)) return { action: 'deny' };
    if (/^https?:/i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    // An aegis: address is never a page to go to. A link to a session here opens it; any other, such as
    // the link of a task on another Mac that a chat keeps for its own click, is dropped.
    if (/^aegis:/i.test(url)) { event.preventDefault(); queueSessionLink(url); return; }
    // Keep the SPA shell in place; dragged/中键 links go to the system browser.
    if (/^https?:/i.test(url) && !(isDev() && url.startsWith(DEV_SERVER_URL))) {
      event.preventDefault();
      void shell.openExternal(url);
    }
  });

  if (isDev()) {
    const webContents = mainWindow.webContents;
    webContents.on('preload-error', (_event, preloadPath, error) => {
      console.error('[Dev] Preload error:', preloadPath, error);
    });
    webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === -3) {
        return;
      }
      console.error('[Dev] Renderer load failed:', {
        errorCode,
        errorDescription,
        validatedURL,
      });
      if (!mainWindow || mainWindow.isDestroyed()) {
        return;
      }
      void loadDistFallbackUi(mainWindow);
    });
    webContents.on('render-process-gone', (_event, details) => {
      console.error('[Dev] Renderer process gone:', details);
    });
    webContents.on('unresponsive', () => {
      logDevLifecycle('webContents.unresponsive');
    });
    webContents.on('responsive', () => {
      logDevLifecycle('webContents.responsive');
    });
  }

  // 加载页面
  if (isDev()) {
    void loadDevUi(mainWindow);
    if (shouldAutoOpenDevTools()) {
      mainWindow.webContents.openDevTools();
    }
  } else {
    mainWindow.loadFile(getUIPath());
  }
  startupMark('main window created, ui load started');
  mainWindow.webContents.once('did-finish-load', () => {
    startupMark('ui did-finish-load');
    noteFirstWindowLoaded();
  });

  // 设置 IPC 处理器
  // After the load starts, in the same synchronous turn: the renderer process
  // starts and parses the page while the session store opens, and no message
  // from it is handled before every handler below is registered. The preload
  // reads renderer state only when the page first asks for it.
  setupIPCHandlers(mainWindow);
  startupMark('ipc handlers set up');
  registerBrowserIpc(mainWindow);
  registerDesignModeIpc(mainWindow);
  registerWindowShellState(mainWindow);
  registerGlassWindow(mainWindow, glassOptions);

  // 后台预热 Claude 运行时状态缓存，避免首次发消息时等待 1-5 秒
  import('./libs/claude-runtime-status.js').then((m) => m.prefetchClaudeRuntimeStatus());

  // 保存窗口状态
  mainWindow.on('close', (event) => {
    const win = mainWindow;
    logDevLifecycle('mainWindow.close', {
      isQuitting,
      visible: mainWindow?.isVisible() ?? false,
      destroyed: mainWindow?.isDestroyed() ?? false,
    });
    if (!win) {
      return;
    }

    saveWindowState(win);
    if (latestUiResumeState) {
      saveUiResumeState(latestUiResumeState);
    }

    if (allowCloseAfterProjectEditorFlush) {
      allowCloseAfterProjectEditorFlush = false;
      return;
    }

    // Write the mirrored draft before the async renderer flush. The second
    // allowed close must not flush again because the mirror may be stale after
    // the renderer has already saved newer content.
    flushPendingProjectEditorDraftSync();

    event.preventDefault();
    if (projectEditorCloseFlushInProgress) {
      return;
    }

    projectEditorCloseFlushInProgress = true;
    void (async () => {
      const flushResult = await requestProjectEditorFlush(win);
      projectEditorCloseFlushInProgress = false;

      if (!flushResult.ok) {
        console.warn('[ProjectEditor] Failed to flush before close:', flushResult.message);
      }

      if (win.isDestroyed()) {
        return;
      }

      saveWindowState(win);
      if (latestUiResumeState) {
        saveUiResumeState(latestUiResumeState);
      }

      if (process.platform === 'darwin' && !isQuitting) {
        win.hide();
        return;
      }

      // Windows/Linux 上关窗即退出（window-all-closed → app.quit），会杀掉所有
      // 后台 runner——决策点 11：首版仅 macOS 支持"关窗照跑"，非 macOS 在有
      // 任务运行时弹确认，避免静默丢工作。
      if (process.platform !== 'darwin' && !isQuitting) {
        const runningCount = countRunningSessionsSafe();
        if (runningCount > 0) {
          const choice = await dialog.showMessageBox(win, {
            type: 'warning',
            buttons: ['Quit anyway', 'Keep running'],
            defaultId: 1,
            cancelId: 1,
            message: `${runningCount} agent run${runningCount > 1 ? 's are' : ' is'} still in progress.`,
            detail: 'Closing the window quits Aegis on this platform and stops all running agents.',
          });
          if (choice.response === 1) {
            return;
          }
        }
      }

      allowCloseAfterProjectEditorFlush = true;
      win.close();
    })();
  });

  mainWindow.on('closed', () => {
    logDevLifecycle('mainWindow.closed');
    mainWindow = null;
  });
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }

  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }

  if (!mainWindow.isVisible()) {
    mainWindow.show();
  }

  mainWindow.focus();
}

const appUpdater = createAppUpdater({
  // Reading electron-updater's autoUpdater creates it, and loading the module
  // takes about 80 ms: both wait until an update check runs.
  updater: () => (require('electron-updater') as typeof import('electron-updater')).autoUpdater,
  nativeUpdater: () => nativeUpdater,
  platform: process.platform,
  isPackaged: app.isPackaged,
  canInstallInApp: () => !process.env.PORTABLE_EXECUTABLE_FILE,
  showMessageBox: options => dialog.showMessageBox(options),
  openReleasesPage: version => void shell.openExternal(releasePageUrl(RELEASES_URL, version)),
  // Session windows show the rail too, and outlive a closed main window on
  // Windows and Linux.
  broadcast: status => {
    const event: import('../shared/types').ServerEvent = { type: 'app.update', payload: status };
    const targets = [mainWindow, ...[...sessionWindows.values()].map(entry => entry.window)];
    for (const win of new Set(targets)) {
      if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send('server-event', JSON.stringify(event));
      }
    }
  },
  setQuitting: quitting => {
    isQuitting = quitting;
  },
  updateDetail: buildUpdateDetail,
});

function scheduleAutomaticUpdateCheck(): void {
  if (!app.isPackaged || updateCheckStarted) {
    return;
  }

  updateCheckStarted = true;
  const check = () => appUpdater.check({ manual: false });
  setTimeout(check, 8000);
  setInterval(check, UPDATE_CHECK_INTERVAL_MS);
  // The interval does not count time asleep, so a Mac that slept through a
  // release would still wait out the rest of it. Check on wake and when the
  // app comes back to the front, unless a check just ran.
  const recheck = () => appUpdater.check({ manual: false, unlessCheckedWithinMs: UPDATE_CHECK_INTERVAL_MS });
  powerMonitor.on('resume', recheck);
  app.on('browser-window-focus', recheck);
}

function setupMenu(): void {
  const isMac = process.platform === 'darwin';
  const role = (
    value: Electron.MenuItemConstructorOptions['role']
  ): Electron.MenuItemConstructorOptions => ({ role: value });
  const separator = (): Electron.MenuItemConstructorOptions => ({ type: 'separator' });
  const template: Electron.MenuItemConstructorOptions[] = [];

  if (isMac) {
    const appSubmenu: Electron.MenuItemConstructorOptions[] = [
      role('about'),
      {
        label: 'Check for Updates...',
        click: () => appUpdater.check({ manual: true }),
      },
      separator(),
      role('services'),
      separator(),
      role('hide'),
      role('hideOthers'),
      role('unhide'),
      separator(),
      role('quit'),
    ];
    template.push({
      label: app.name,
      submenu: appSubmenu,
    });
  }

  const editSubmenu: Electron.MenuItemConstructorOptions[] = [
    role('undo'),
    role('redo'),
    separator(),
    role('cut'),
    role('copy'),
    role('paste'),
  ];
  if (isMac) {
    editSubmenu.push(role('pasteAndMatchStyle'), role('delete'), role('selectAll'));
  } else {
    editSubmenu.push(role('delete'), role('selectAll'));
  }

  template.push({
    label: 'Edit',
    submenu: editSubmenu,
  });

  // Reload and Zoom act on the in-app browser's page while its panel chrome
  // (address bar, find bar) has focus; a focused page claims these keys
  // itself (before-input-event). Otherwise they act on the app window.
  const browserOr = (
    action: 'reload' | 'hard-reload' | 'zoom-in' | 'zoom-out' | 'zoom-reset',
    appAction: (contents: Electron.WebContents) => void
  ) => (_item: Electron.MenuItem, window: Electron.BaseWindow | undefined) => {
    const target = browserManager.menuTarget();
    if (target && mainWindow && !mainWindow.isDestroyed()) {
      void runBrowserShortcut(mainWindow, target, action).catch(() => {});
      return;
    }
    const contents = window instanceof BrowserWindow ? window.webContents : mainWindow?.webContents;
    if (contents && !contents.isDestroyed()) appAction(contents);
  };
  const appZoom = (delta: number) => (contents: Electron.WebContents) =>
    contents.setZoomLevel(delta === 0 ? 0 : contents.getZoomLevel() + delta);
  const viewSubmenu: Electron.MenuItemConstructorOptions[] = [
    { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: browserOr('reload', (contents) => contents.reload()) },
    {
      label: 'Force Reload',
      accelerator: 'Shift+CmdOrCtrl+R',
      click: browserOr('hard-reload', (contents) => contents.reloadIgnoringCache()),
    },
    role('toggleDevTools'),
    separator(),
    { label: 'Actual Size', accelerator: 'CmdOrCtrl+0', click: browserOr('zoom-reset', appZoom(0)) },
    { label: 'Zoom In', accelerator: 'CmdOrCtrl+Plus', click: browserOr('zoom-in', appZoom(0.5)) },
    // ⌘= without Shift on US layouts.
    {
      label: 'Zoom In',
      accelerator: 'CmdOrCtrl+=',
      visible: false,
      acceleratorWorksWhenHidden: true,
      click: browserOr('zoom-in', appZoom(0.5)),
    },
    { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: browserOr('zoom-out', appZoom(-0.5)) },
    separator(),
    role('togglefullscreen'),
  ];

  template.push({
    label: 'View',
    submenu: viewSubmenu,
  });

  const windowSubmenu: Electron.MenuItemConstructorOptions[] = [
    role('minimize'),
    role('zoom'),
  ];
  if (isMac) {
    windowSubmenu.push(separator(), role('front'), role('window'));
  } else {
    // App tab closing is dispatched by the configurable renderer keymap.
    windowSubmenu.push({ ...role('close'), accelerator: '' });
  }

  template.push({
    label: 'Window',
    submenu: windowSubmenu,
  });

  if (!isMac) {
    const helpSubmenu: Electron.MenuItemConstructorOptions[] = [
      {
        label: 'Check for Updates...',
        click: () => appUpdater.check({ manual: true }),
      },
    ];
    template.push({
      label: 'Help',
      submenu: helpSubmenu,
    });
  }

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

// 应用启动
/**
 * Where the shell environment of the last launch is kept, for
 * startShellEnvironment. It holds API keys, so it exists only where the
 * system keychain can encrypt it, and only in the packaged app: a development
 * or test build has no stable identity for the keychain, and asks the shell
 * every time as before. AEGIS_SHELL_ENV_CACHE=1 turns it on for trying it out.
 */
function shellEnvironmentCache(): ShellEnvironmentCache | null {
  if (!app.isPackaged && process.env.AEGIS_SHELL_ENV_CACHE !== '1') return null;
  try {
    if (!safeStorage.isEncryptionAvailable()) return null;
  } catch {
    return null;
  }
  return {
    file: path.join(app.getPath('userData'), 'shell-environment.enc'),
    encrypt: (text) => safeStorage.encryptString(text),
    decrypt: (data) => safeStorage.decryptString(data),
  };
}

app.whenReady().then(() => {
  startupMark('app ready');
  beginStartup();
  // 修复打包后的环境变量问题（macOS/Linux GUI 应用无法继承 shell 的环境变量）。
  // 细节见 src/electron/libs/shell-environment.ts：使用 interactive + login shell 抓 env
  // （让 .zshrc / .bashrc 里 nvm、volta、fnm 等 CLI 管理器生效），失败时用基于磁盘存在性的
  // 常见路径兜底（含 nvm/fnm/asdf 各自的 node bin 目录）。
  // First thing once the app is ready, before anything here starts a process:
  // nothing above this line reads the environment, and the keychain that
  // encrypts the cached answer can only be used from now on.
  startShellEnvironment({ cache: shellEnvironmentCache() });

  // 生产环境设置 CSP；开发环境不限制（Vite HMR 需要 WebSocket 和 eval）
  installWidgetProtocol();
  registerWidgetIpc();
  guardSandboxFrameRequests(session.defaultSession);
  if (!isDev()) {
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      // The widget shell carries its own, stricter policy.
      if (details.url.startsWith('aegis-widget:')) {
        callback({ responseHeaders: details.responseHeaders });
        return;
      }
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [
            // http://127.0.0.1:* covers the per-project local preview servers
            // (markdown images and videos, file preview videos, PDF preview
            // iframes); requests are still gated by each server's per-instance
            // random token. Without media-src, videos fell back to
            // default-src 'self' and never loaded in packaged builds.
            "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data: blob: http://127.0.0.1:*; media-src 'self' https: data: blob: http://127.0.0.1:*; font-src 'self' data:; frame-src 'self' blob: data: http://127.0.0.1:* aegis-widget:; object-src 'self' blob: data:; connect-src 'self'",
          ],
        },
      });
    });
  }

  latestUiResumeState = loadUiResumeState();
  // Warm the Claude Agent SDK module import so the first session's first
  // message doesn't pay it (P0b of the streaming/cold-start optimization).
  // After the window has loaded: the import competes with the first page load
  // for the main thread, and a session started earlier loads it itself.
  void whenStartupSettled().then(() => preloadClaudeAgentSdk());
  setupMenu();
  appUpdater.setup();
  ipcMainHandle('check-for-updates', async () => {
    appUpdater.check({ manual: true });
    return { ok: true };
  });
  ipcMainHandle('get-update-status', async () => {
    return appUpdater.status();
  });
  ipcMainHandle('download-update', async () => {
    appUpdater.download();
    return { ok: true };
  });
  ipcMainHandle('install-update', async () => {
    appUpdater.install();
    return { ok: true };
  });
  ipcMainHandle('get-ui-resume-state', async event => {
    return sessionWindows.has(event.sender.id) ? null : latestUiResumeState;
  });
  ipcMainOn('get-ui-resume-state-sync', (event) => {
    event.returnValue = sessionWindows.has(event.sender.id) ? null : latestUiResumeState;
  });
  ipcMainHandle('save-ui-resume-state', async (_event, state: import('../shared/types').UiResumeState) => {
    if (!sessionWindows.has(_event.sender.id)) saveUiResumeState(state);
    return { ok: true };
  });
  ipcMainOn('save-ui-resume-state-sync', (event, state: import('../shared/types').UiResumeState) => {
    if (!sessionWindows.has(event.sender.id)) saveUiResumeState(state);
    event.returnValue = { ok: true };
  });
  ipcMainOn('save-ui-resume-state-async', (event, state: import('../shared/types').UiResumeState) => {
    if (!sessionWindows.has(event.sender.id)) saveUiResumeState(state);
  });
  // Origin-independent renderer state. The preload snapshots the full map
  // synchronously at page load (mirrors how localStorage hydrates), then
  // forwards writes here.
  ipcMainOn('renderer-state:get-all-sync', (event) => {
    event.returnValue = sessionWindows.get(event.sender.id)?.rendererState ?? loadRendererState();
  });
  ipcMainOn('renderer-state:set', (_event, key: string, value: string) => {
    if (typeof key !== 'string' || typeof value !== 'string') return;
    const secondary = sessionWindows.get(_event.sender.id);
    const sharedChannel = key.startsWith(BOT_COMPOSER_MODEL_PREFIX) ? 'bot-composer-model'
      : key === COMPOSER_HIDDEN_AGENTS_KEY ? COMPOSER_HIDDEN_AGENTS_EVENT : null;
    if (sharedChannel) {
      // Only these belong to every window, a detached one too: a bot's model
      // and the agents the composer lists.
      for (const entry of sessionWindows.values()) entry.rendererState[key] = value;
      for (const win of [mainWindow, ...Array.from(sessionWindows.values(), (entry) => entry.window)]) {
        if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
          win.webContents.send(sharedChannel, key, value);
        }
      }
    } else if (secondary) {
      secondary.rendererState[key] = value;
      return;
    }
    loadRendererState()[key] = value;
    scheduleRendererStateWrite();
  });
  ipcMainOn('renderer-state:remove', (_event, key: string) => {
    if (typeof key !== 'string') return;
    const secondary = sessionWindows.get(_event.sender.id);
    if (secondary) { delete secondary.rendererState[key]; return; }
    delete loadRendererState()[key];
    scheduleRendererStateWrite();
  });
  // Keep the pending editor draft mirrored in the main process. Normal edits
  // use async IPC; blur/unload paths use sync IPC before the renderer freezes.
  ipcMainOn('project-editor-draft-update', (_event, draft: PendingProjectEditorDraft | null) => {
    if (!sessionWindows.has(_event.sender.id)) setPendingProjectEditorDraft(draft);
  });
  ipcMainOn('project-editor-draft-update-sync', (event, draft: PendingProjectEditorDraft | null) => {
    if (!sessionWindows.has(event.sender.id)) setPendingProjectEditorDraft(draft);
    event.returnValue = { ok: true };
  });
  // Called from beforeunload/pagehide to synchronously finish the file write
  // without depending on close/before-quit ordering or in-flight async IPC.
  ipcMainOn('write-project-text-file-sync', (event, draft: PendingProjectEditorDraft | null) => {
    if (sessionWindows.has(event.sender.id)) flushPendingProjectEditorDraftSync(draft);
    else { setPendingProjectEditorDraft(draft); flushPendingProjectEditorDraftSync(); }
    event.returnValue = { ok: true };
  });
  ipcMainHandle('get-app-version', async () => {
    return app.getVersion();
  });
  ipcMainHandle('get-window-shell-state', async event => {
    const win = BrowserWindow.fromWebContents(event.sender);
    return win ? getWindowShellState(win) : { rounded: process.platform === 'darwin', fullScreen: false, focused: true };
  });
  ipcMainOn(TITLEBAR_POINTER_WATCH_CHANNEL, (event, watching: unknown) => {
    setTitlebarPointerWatching(event.sender.id, watching === true);
  });
  ipcMainHandle('set-theme', async (_event, theme: 'light' | 'dark' | 'system', look?: { variant?: unknown; background?: unknown; material?: unknown }) => {
    nativeTheme.themeSource = theme;
    const background = typeof look?.background === 'string' && /^#[0-9a-f]{6}$/i.test(look.background) ? look.background : null;
    if (look?.variant === 'light' || look?.variant === 'dark') {
      if (background) themedBackgrounds[look.variant] = background;
      setThemedMaterial(look.variant, look.material === 'glass' ? 'glass' : 'solid');
    }
    setPageBackgrounds(themedBackgrounds);
    for (const win of [mainWindow, ...[...sessionWindows.values()].map(entry => entry.window)]) {
      if (win) applyWindowMaterial(win, getMainWindowBackgroundColor());
    }
    browserManager.applyThemeBackground();
    return { ok: true };
  });
  // Whether this window can show glass now, or only after it is reopened.
  ipcMainOn('get-window-glass-sync', event => {
    const win = BrowserWindow.fromWebContents(event.sender);
    event.returnValue = { supported: glassSupported(), active: Boolean(win && isGlassWindow(win)) };
  });
  setupSessionWindowsIPC({
    backgroundColor: getMainWindowBackgroundColor,
    windowOptions: () => glassWindowOptions(savedAppearanceWantsGlass(loadRendererState())),
    rendererState: loadRendererState,
    onCreate: (win, options) => {
      registerWindowShellState(win);
      registerGlassWindow(win, options);
      applyWindowMaterial(win, getMainWindowBackgroundColor());
      let closing = false;
      let flushed = false;
      win.on('close', event => {
        if (flushed) return;
        event.preventDefault();
        if (closing) return;
        closing = true;
        void requestProjectEditorFlush(win).then(result => {
          closing = false;
          if (win.isDestroyed()) return;
          if (!result.ok) { void dialog.showMessageBox(win, { type: 'error', message: 'Could not save editor changes', detail: result.message || 'Try closing the window again.' }); return; }
          flushed = true;
          win.close();
        });
      });
    },
  });
  createWindow();
  scheduleAutomaticUpdateCheck();

  app.on('activate', () => {
    logDevLifecycle('app.activate');
    showMainWindow();
  });
});

// 窗口全部关闭时退出（macOS 除外）
app.on('window-all-closed', () => {
  logDevLifecycle('app.window-all-closed', { platform: process.platform });
  if (process.platform !== 'darwin' || isQuitting) {
    app.quit();
  }
});

// 应用退出前清理
app.on('before-quit', () => {
  logDevLifecycle('app.before-quit');
  isQuitting = true;
  // Persist unsaved editor content before cleanup tears down shared resources.
  flushPendingProjectEditorDraftSync();
  if (mainWindow && !mainWindow.isDestroyed()) {
    saveWindowState(mainWindow);
  }
  if (latestUiResumeState) {
    saveUiResumeState(latestUiResumeState);
  }
  flushRendererState();
  devFileWatcher?.close();
  devFileWatcher = null;
  disposeBrowserIpc();
  disposeIosSimulatorIpc();
  cleanup();
});

app.on('will-quit', () => {
  logDevLifecycle('app.will-quit');
  // Last fallback for quit paths that bypass before-quit.
  flushPendingProjectEditorDraftSync();
  flushRendererState();
});

app.on('child-process-gone', (_event, details) => {
  console.error('[Dev] Child process gone:', details);
});

app.on('quit', (_event, exitCode) => {
  logDevLifecycle('app.quit', { exitCode });
});

process.on('uncaughtException', (error) => {
  console.error('[Dev Lifecycle] uncaughtException', error);
});

process.on('unhandledRejection', (reason) => {
  console.error('[Dev Lifecycle] unhandledRejection', reason);
});
