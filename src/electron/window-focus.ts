import type { BrowserWindow } from 'electron';

const inFront = new WeakMap<BrowserWindow, boolean>();

/**
 * Whether a window is the one in front, taking the keyboard. This is the
 * window's own state, not a page's: a view inside the window that takes the
 * keyboard (the browser pane) leaves the window in front, while its pages'
 * `document.hasFocus()` goes false.
 */
export function isWindowInFront(win: BrowserWindow): boolean {
  return inFront.get(win) ?? win.isFocused();
}

/** Calls `onChange` each time the window comes to the front or leaves it. */
export function watchWindowFocus(win: BrowserWindow, onChange: () => void): void {
  const set = (focused: boolean) => {
    inFront.set(win, focused);
    onChange();
  };
  win.on('focus', () => set(true));
  win.on('blur', () => set(false));
}
