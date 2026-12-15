import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  HTCAPTION,
  parseWin32HitTest,
  parseWin32LParamPoint,
  registerTitlebarPointer,
  screenPointToClient,
  setTitlebarPointerWatching,
  TITLEBAR_POINTER_CHANNEL,
  WM_MOUSEMOVE,
  WM_NCLBUTTONDBLCLK,
  WM_NCLBUTTONDOWN,
  WM_NCMOUSELEAVE,
  WM_NCMOUSEMOVE,
  WM_NCRBUTTONDOWN,
  type TitlebarPointerEvent,
} from '../../src/electron/titlebar-pointer';

function packInt32(value: number): Buffer {
  const buf = Buffer.alloc(8);
  buf.writeInt32LE(value, 0);
  return buf;
}

function packPoint(x: number, y: number): Buffer {
  const buf = Buffer.alloc(8);
  buf.writeInt16LE(x, 0);
  buf.writeInt16LE(y, 2);
  return buf;
}

// 1. Win32 WPARAM / LPARAM decoding (including negative multi-monitor coords)
assert.equal(parseWin32HitTest(packInt32(HTCAPTION)), HTCAPTION);
assert.equal(parseWin32HitTest(packInt32(-2)), -2);
assert.deepEqual(parseWin32LParamPoint(packPoint(1920, 42)), { x: 1920, y: 42 });
assert.deepEqual(parseWin32LParamPoint(packPoint(-320, -18)), { x: -320, y: -18 });
assert.equal(parseWin32LParamPoint(Buffer.alloc(2)), null);

// 2. Physical -> DIP -> CSS viewport conversion across DPI & zoom
const scaled = screenPointToClient(
  { x: 900, y: 180 },
  (p) => ({ x: p.x / 1.5, y: p.y / 1.5 }), // 150% Windows DPI -> DIP (600, 120)
  { x: 100, y: 100, width: 1000, height: 700 },
  1.25 // 125% page zoom
);
assert.deepEqual(scaled, { x: 400, y: 16 });
assert.equal(
  screenPointToClient({ x: 10, y: 10 }, (p) => p, { x: 100, y: 100, width: 800, height: 600 }, 1),
  null,
  'points outside window content bounds return null'
);

// 3. Full Win32 hook lifecycle & watchdog
function createMockWindow(id: number) {
  const winEmitter = new EventEmitter();
  const wcEmitter = new EventEmitter();
  const hooks = new Map<number, (wParam: Buffer, lParam: Buffer) => void>();
  const sent: TitlebarPointerEvent[] = [];
  let destroyed = false;
  let visible = true;
  let contentBounds = { x: 100, y: 50, width: 800, height: 600 };
  let zoomFactor = 1;

  const win = Object.assign(winEmitter, {
    isDestroyed: () => destroyed,
    isVisible: () => visible,
    getContentBounds: () => contentBounds,
    hookWindowMessage: (msg: number, cb: (wParam: Buffer, lParam: Buffer) => void) => {
      hooks.set(msg, cb);
    },
    webContents: Object.assign(wcEmitter, {
      id,
      isDestroyed: () => destroyed,
      getZoomFactor: () => zoomFactor,
      send: (channel: string, payload: TitlebarPointerEvent) => {
        assert.equal(channel, TITLEBAR_POINTER_CHANNEL);
        sent.push(payload);
      },
    }),
  });

  return {
    win: win as unknown as import('electron').BrowserWindow,
    hooks,
    sent,
    setBounds: (next: typeof contentBounds) => { contentBounds = next; },
    setZoom: (z: number) => { zoomFactor = z; },
    setVisible: (v: boolean) => { visible = v; },
    close: () => {
      winEmitter.emit('closed');
      destroyed = true;
    },
  };
}

async function main() {
const watched = new Set<number>();
let cursorDip = { x: 500, y: 80 };
const mockWin = createMockWindow(42);
registerTitlebarPointer(mockWin.win, {
  platform: 'win32',
  watched,
  watchIntervalMs: 25,
  screenApi: {
    screenToDipPoint: (p) => ({ x: p.x / 1.5, y: p.y / 1.5 }),
    getCursorScreenPoint: () => cursorDip,
  },
});

// Idle when renderer is not watching
mockWin.hooks.get(WM_NCMOUSEMOVE)!(packInt32(HTCAPTION), packPoint(750, 120));
assert.equal(mockWin.sent.length, 0, 'no IPC sent when MainBotTitle is not watching');

// Enable watching -> WM_NCMOUSEMOVE over HTCAPTION forwards scaled client coordinates
setTitlebarPointerWatching(42, true, watched);
mockWin.hooks.get(WM_NCMOUSEMOVE)!(packInt32(HTCAPTION), packPoint(750, 120)); // DIP (500, 80) -> client (400, 30)
assert.deepEqual(mockWin.sent.at(-1), { type: 'move', x: 400, y: 30 });

// Non-HTCAPTION hit-test (e.g. HTTOP = 12) resets active caption hover
mockWin.hooks.get(WM_NCMOUSEMOVE)!(packInt32(12), packPoint(750, 75));
assert.deepEqual(mockWin.sent.at(-1), { type: 'leave' });

// WM_MOUSEMOVE hands back to DOM without sending premature leave
mockWin.sent.length = 0;
mockWin.hooks.get(WM_NCMOUSEMOVE)!(packInt32(HTCAPTION), packPoint(750, 120));
assert.deepEqual(mockWin.sent, [{ type: 'move', x: 400, y: 30 }]);
mockWin.hooks.get(WM_MOUSEMOVE)!(packInt32(0), packPoint(0, 0));
assert.equal(mockWin.sent.length, 1, 'WM_MOUSEMOVE does not emit spurious leave');

// Native drag start / double-click / context menu / NC leave all emit leave
for (const msg of [WM_NCLBUTTONDOWN, WM_NCLBUTTONDBLCLK, WM_NCRBUTTONDOWN, WM_NCMOUSELEAVE]) {
  mockWin.sent.length = 0;
  mockWin.hooks.get(WM_NCMOUSEMOVE)!(packInt32(HTCAPTION), packPoint(750, 120));
  mockWin.hooks.get(msg)!(packInt32(HTCAPTION), packPoint(750, 120));
  assert.deepEqual(mockWin.sent.at(-1), { type: 'leave' }, `message 0x${msg.toString(16)} emits leave`);
}

// Watchdog detects cursor sweeping off the top of the window without WM_NCMOUSELEAVE
mockWin.sent.length = 0;
cursorDip = { x: 500, y: 80 };
mockWin.hooks.get(WM_NCMOUSEMOVE)!(packInt32(HTCAPTION), packPoint(750, 120));
await new Promise((r) => setTimeout(r, 40));
assert.equal(mockWin.sent.length, 1, 'cursor stationary inside title bar stays active');
cursorDip = { x: 500, y: 20 }; // above bounds.y (50) -> clientY < 0
await new Promise((r) => setTimeout(r, 60));
assert.deepEqual(mockWin.sent.at(-1), { type: 'leave' }, 'watchdog emits leave when cursor leaves window');

// Window lifecycle reset on macOS too (will-move, move, resize, maximize, blur)
const macWatched = new Set<number>([7]);
const macWin = createMockWindow(7);
registerTitlebarPointer(macWin.win, {
  platform: 'darwin',
  watched: macWatched,
  screenApi: {
    screenToDipPoint: (p) => p,
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
  },
});
assert.equal(macWin.hooks.size, 0, 'macOS does not install Win32 hooks');
macWin.win.emit('will-move');
macWin.win.emit('maximize');
macWin.win.emit('blur');
assert.deepEqual(macWin.sent, [{ type: 'leave' }, { type: 'leave' }, { type: 'leave' }]);

// Clean up timers on close
mockWin.close();
macWin.close();
assert.equal(watched.has(42), false, 'closed window cleared from watched set');
assert.equal(macWatched.has(7), false, 'closed macOS window cleared from watched set');

console.log('PASS: Win32 WM_NCMOUSEMOVE decoding, DPI/zoom scaling, drag/dblclick/watchdog leave, and macOS lifecycle resets');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
