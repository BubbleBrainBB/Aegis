// Whether a window is the one in front, from the window itself to the page:
// the main process watches the window's own focus and blur (a view inside it
// taking the keyboard, as the browser pane does, is neither), carries it on
// the window shell state, and the page marks its root so the bots' faces keep
// still behind another window. The page's own `document.hasFocus()` plays no
// part: it goes false when the keyboard moves into the browser pane, while the
// window stays in front.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import type { BrowserWindow } from 'electron';
import { isWindowInFront, watchWindowFocus } from '../../src/electron/window-focus';
import { WINDOW_INACTIVE_ATTRIBUTE, followWindowFocus, markWindowInFront, useWindowInFront } from '../../src/ui/utils/window-focus';

async function main() {
  // --- the main process ---------------------------------------------------------
  const fakeWindow = (focused: boolean) => Object.assign(new EventEmitter(), { isFocused: () => focused }) as unknown as BrowserWindow;
  const win = fakeWindow(true);
  assert.equal(isWindowInFront(win), true, 'before any event: what the window says');
  assert.equal(isWindowInFront(fakeWindow(false)), false);
  const seen: boolean[] = [];
  watchWindowFocus(win, () => seen.push(isWindowInFront(win)));
  assert.deepEqual(seen, [], 'nothing is reported until it changes');
  win.emit('blur');
  assert.deepEqual(seen, [false], 'another window came to the front');
  assert.equal(isWindowInFront(win), false);
  win.emit('focus');
  assert.deepEqual(seen, [false, true], 'and this one came back');
  // Events of the pages and views inside the window are not the window's: nothing is reported for them.
  for (const event of ['show', 'resize', 'move', 'page-title-updated']) win.emit(event);
  assert.deepEqual(seen, [false, true]);
  // Each window keeps its own.
  const other = fakeWindow(true);
  watchWindowFocus(other, () => {});
  other.emit('blur');
  assert.equal(isWindowInFront(other), false);
  assert.equal(isWindowInFront(win), true);
  // The state travels on the window shell state, and focus and blur push it.
  const mainSource = readFileSync(new URL('../../src/electron/main.ts', import.meta.url), 'utf8');
  assert.match(mainSource, /focused: isWindowInFront\(win\),/, 'the shell state carries it');
  assert.match(mainSource, /watchWindowFocus\(win, emit\);/, 'and it is sent when it changes');

  // --- the page -------------------------------------------------------------------
  const attributes = new Set<string>();
  const root = { toggleAttribute: (name: string, on?: boolean) => { if (on) attributes.add(name); else attributes.delete(name); return Boolean(on); } };
  markWindowInFront(false, root);
  assert.deepEqual([...attributes], [WINDOW_INACTIVE_ATTRIBUTE]);
  markWindowInFront(true, root);
  assert.deepEqual([...attributes], []);
  markWindowInFront(false, root);
  markWindowInFront(undefined, root);
  assert.deepEqual([...attributes], [], 'a page that is not told counts as in front');

  // It follows what the window sends, from the first reading on, and never asks the page for its focus.
  const listeners = new Set<(state: { rounded: boolean; fullScreen: boolean; focused?: boolean }) => void>();
  let hasFocusAsked = 0;
  const globals = globalThis as unknown as { window?: unknown; document?: unknown };
  globals.document = { documentElement: root, hasFocus: () => { hasFocusAsked += 1; return false; } };
  globals.window = {
    electron: {
      onWindowShellState: (listener: (state: { rounded: boolean; fullScreen: boolean; focused?: boolean }) => void) => { listeners.add(listener); return () => listeners.delete(listener); },
      getWindowShellState: async () => ({ rounded: true, fullScreen: false, focused: false }),
    },
  };
  const push = (focused: boolean | undefined) => { for (const listener of listeners) listener({ rounded: true, fullScreen: false, focused }); };
  const stop = followWindowFocus();
  assert.equal(useWindowInFront.getState(), false, 'do not acknowledge a reply before the initial focus state');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual([...attributes], [WINDOW_INACTIVE_ATTRIBUTE], 'opened behind another window: marked from the first reading');
  push(true);
  assert.equal(useWindowInFront.getState(), true);
  assert.deepEqual([...attributes], []);
  push(false);
  assert.equal(useWindowInFront.getState(), false);
  assert.deepEqual([...attributes], [WINDOW_INACTIVE_ATTRIBUTE]);
  push(true);
  assert.deepEqual([...attributes], [], 'back in front, the mark goes');
  assert.equal(hasFocusAsked, 0, 'the page\'s own focus is never read');
  stop();
  assert.equal(listeners.size, 0);
  push(false);
  assert.deepEqual([...attributes], [], 'stopped: later changes are not followed');
  const stopAgain = followWindowFocus();
  push(true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(useWindowInFront.getState(), true, 'the initial response must not override a newer focus event');
  stopAgain();
  // A main process that cannot answer leaves the page as in front.
  (globals.window as { electron: { getWindowShellState: () => Promise<never> } }).electron.getWindowShellState = async () => { throw new Error('no window'); };
  followWindowFocus()();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual([...attributes], []);

  // The faces keep still by that mark and by nothing of the page's own, and the app follows the window.
  const css = readFileSync(new URL('../../src/ui/components/bots/bot-face.css', import.meta.url), 'utf8');
  assert.match(css, /:root\[data-window-inactive\] \.bot-head-working,/);
  assert.match(css, /:root\[data-window-inactive\] \.bot-head-working > i,/);
  const sidebarBots = readFileSync(new URL('../../src/ui/components/sidebar/SidebarBots.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(sidebarBots, /hasFocus|addEventListener\('(focus|blur)'/, 'the Bots list does not go by the page\'s focus');
  const app = readFileSync(new URL('../../src/ui/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /const stopFollowingFocus = followWindowFocus\(\);/);

  console.log('window focus: ok');
}

void main();
