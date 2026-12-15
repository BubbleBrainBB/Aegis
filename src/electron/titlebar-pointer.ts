import type { BrowserWindow, Point, Rectangle } from 'electron';

export type TitlebarPointerEvent =
  | { type: 'move'; x: number; y: number }
  | { type: 'leave' };

export const TITLEBAR_POINTER_CHANNEL = 'window-titlebar-pointer';
export const TITLEBAR_POINTER_WATCH_CHANNEL = 'window-titlebar-pointer-watch';

// Win32 window messages for `-webkit-app-region: drag` (`HTCAPTION`), where
// Chromium does not forward mouse movement to Blink as DOM pointer events.
export const WM_NCMOUSEMOVE = 0x00a0;
export const WM_NCLBUTTONDOWN = 0x00a1;
export const WM_NCLBUTTONDBLCLK = 0x00a3;
export const WM_NCRBUTTONDOWN = 0x00a4;
export const WM_MOUSEMOVE = 0x0200;
export const WM_NCMOUSELEAVE = 0x02a2;
export const HTCAPTION = 2;

// Upper bound of the centered main-bot title bar height (68px wide, 102px narrow,
// plus safety headroom) used by the Windows leave watchdog.
const CAPTION_WATCH_MAX_Y = 140;
const CAPTION_WATCH_INTERVAL_MS = 100;
const MOVE_LEAVE_THROTTLE_MS = 120;

export type ScreenPointApi = {
  screenToDipPoint: (point: Point) => Point;
  getCursorScreenPoint: () => Point;
};

/** Decode Win32 WPARAM hit-test code (signed 32-bit, e.g. HTCAPTION = 2). */
export function parseWin32HitTest(wParam: Buffer): number {
  if (!wParam || wParam.length < 4) return 0;
  return wParam.readInt32LE(0);
}

/** Decode Win32 LPARAM signed 16-bit screen coordinates (GET_X_LPARAM / GET_Y_LPARAM). */
export function parseWin32LParamPoint(lParam: Buffer): Point | null {
  if (!lParam || lParam.length < 4) return null;
  return { x: lParam.readInt16LE(0), y: lParam.readInt16LE(2) };
}

/** Convert a Win32 physical screen point into renderer CSS viewport coordinates. */
export function screenPointToClient(
  physicalPoint: Point,
  toDip: (point: Point) => Point,
  contentBounds: Rectangle,
  zoomFactor = 1
): Point | null {
  const dip = toDip(physicalPoint);
  const scale = Number.isFinite(zoomFactor) && zoomFactor > 0 ? zoomFactor : 1;
  const x = (dip.x - contentBounds.x) / scale;
  const y = (dip.y - contentBounds.y) / scale;
  if (x < 0 || y < 0 || x > contentBounds.width / scale || y > contentBounds.height / scale) {
    return null;
  }
  return { x, y };
}

const defaultWatchedWebContents = new Set<number>();

export function setTitlebarPointerWatching(
  webContentsId: number,
  watching: boolean,
  watched: Set<number> = defaultWatchedWebContents
): void {
  if (watching) watched.add(webContentsId);
  else watched.delete(webContentsId);
}

/**
 * Forward title-bar pointer motion over `-webkit-app-region: drag` (`HTCAPTION`)
 * on Windows without disabling native window drag or double-click maximize, and
 * notify the renderer on move/resize/blur across platforms so hover resets cleanly.
 */
export function registerTitlebarPointer(
  win: BrowserWindow,
  options: {
    screenApi: ScreenPointApi;
    platform?: NodeJS.Platform;
    watched?: Set<number>;
    watchIntervalMs?: number;
  }
): void {
  const platform = options.platform ?? process.platform;
  const watched = options.watched ?? defaultWatchedWebContents;
  const watchIntervalMs = options.watchIntervalMs ?? CAPTION_WATCH_INTERVAL_MS;
  const webContentsId = win.webContents.id;

  let captionActive = false;
  let watchTimer: ReturnType<typeof setInterval> | null = null;
  let moveThrottleTimer: ReturnType<typeof setTimeout> | null = null;

  const isWatching = () => !win.isDestroyed() && !win.webContents.isDestroyed() && watched.has(webContentsId);

  const stopWatch = () => {
    if (watchTimer !== null) {
      clearInterval(watchTimer);
      watchTimer = null;
    }
  };

  const stopMoveThrottle = () => {
    if (moveThrottleTimer !== null) {
      clearTimeout(moveThrottleTimer);
      moveThrottleTimer = null;
    }
  };

  const send = (payload: TitlebarPointerEvent) => {
    if (!isWatching()) {
      captionActive = false;
      stopWatch();
      return;
    }
    win.webContents.send(TITLEBAR_POINTER_CHANNEL, payload);
  };

  const sendLeave = () => {
    const wasActive = captionActive;
    captionActive = false;
    stopWatch();
    if (wasActive || isWatching()) {
      send({ type: 'leave' });
    }
  };

  const sendThrottledLeave = () => {
    if (!captionActive && !isWatching()) return;
    if (moveThrottleTimer !== null) return;
    sendLeave();
    moveThrottleTimer = setTimeout(() => {
      moveThrottleTimer = null;
    }, MOVE_LEAVE_THROTTLE_MS);
  };

  const ensureWatch = () => {
    if (watchTimer !== null) return;
    watchTimer = setInterval(() => {
      if (!captionActive || !isWatching() || !win.isVisible()) {
        sendLeave();
        return;
      }
      const pt = options.screenApi.getCursorScreenPoint();
      const bounds = win.getContentBounds();
      const zoom = win.webContents.getZoomFactor();
      const scale = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
      const clientX = (pt.x - bounds.x) / scale;
      const clientY = (pt.y - bounds.y) / scale;
      if (
        clientX < 0 ||
        clientY < 0 ||
        clientX > bounds.width / scale ||
        clientY > CAPTION_WATCH_MAX_Y
      ) {
        sendLeave();
      }
    }, watchIntervalMs);
  };

  // Reset hover on native drag/zoom/resize/blur across platforms (macOS performWindowDragWithEvent
  // and native zoom do not always dispatch DOM pointercancel).
  win.on('will-move', sendLeave);
  win.on('move', sendThrottledLeave);
  win.on('will-resize', sendLeave);
  win.on('resize', sendThrottledLeave);
  win.on('maximize', sendLeave);
  win.on('unmaximize', sendLeave);
  win.on('enter-full-screen', sendLeave);
  win.on('leave-full-screen', sendLeave);
  win.on('blur', sendLeave);

  win.webContents.on('did-navigate', () => {
    watched.delete(webContentsId);
    captionActive = false;
    stopWatch();
  });

  win.once('closed', () => {
    watched.delete(webContentsId);
    captionActive = false;
    stopWatch();
    stopMoveThrottle();
  });

  if (platform === 'win32' && typeof win.hookWindowMessage === 'function') {
    win.hookWindowMessage(WM_NCMOUSEMOVE, (wParam, lParam) => {
      if (!isWatching()) {
        captionActive = false;
        stopWatch();
        return;
      }
      if (parseWin32HitTest(wParam) !== HTCAPTION) {
        if (captionActive) sendLeave();
        return;
      }
      const physical = parseWin32LParamPoint(lParam);
      if (!physical) return;
      const client = screenPointToClient(
        physical,
        (point) => options.screenApi.screenToDipPoint(point),
        win.getContentBounds(),
        win.webContents.getZoomFactor()
      );
      if (!client) {
        if (captionActive) sendLeave();
        return;
      }
      captionActive = true;
      send({ type: 'move', x: client.x, y: client.y });
      ensureWatch();
    });

    // Cursor re-entered client area (`HTCLIENT`): hand tracking back to DOM pointer events
    // without forcing a premature leave when entering a `no-drag` control inside the title bar.
    win.hookWindowMessage(WM_MOUSEMOVE, () => {
      if (captionActive) {
        captionActive = false;
        stopWatch();
      }
    });

    const leaveOnCaptionInteraction = () => {
      if (captionActive) sendLeave();
    };
    win.hookWindowMessage(WM_NCMOUSELEAVE, leaveOnCaptionInteraction);
    win.hookWindowMessage(WM_NCLBUTTONDOWN, leaveOnCaptionInteraction);
    win.hookWindowMessage(WM_NCLBUTTONDBLCLK, leaveOnCaptionInteraction);
    win.hookWindowMessage(WM_NCRBUTTONDOWN, leaveOnCaptionInteraction);
  }
}
