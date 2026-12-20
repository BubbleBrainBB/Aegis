import { create } from 'zustand';

/** Wait for the shell before acknowledging replies in a restored window. */
export const useWindowInFront = create<boolean>(() => false);

/** On the page's root while its window is not the one in front. */
export const WINDOW_INACTIVE_ATTRIBUTE = 'data-window-inactive';

/**
 * Marks the page with whether its window is in front, for styles that keep
 * still behind another window (the bots' faces). A page that was never told
 * counts as in front.
 */
export function markWindowInFront(
  focused: boolean | undefined,
  root: Pick<Element, 'toggleAttribute'> = document.documentElement
): void {
  root.toggleAttribute(WINDOW_INACTIVE_ATTRIBUTE, focused === false);
}

/**
 * Keeps the mark in step with the window that hosts the page. It goes by the
 * window, not by `document.hasFocus()`: the browser pane is a view of its own
 * inside the window, and the keyboard going there takes the focus from this
 * page while the window stays in front. Returns what stops it.
 */
export function followWindowFocus(): () => void {
  let awaitingInitial = true;
  const update = (focused: boolean | undefined) => {
    awaitingInitial = false;
    markWindowInFront(focused);
    useWindowInFront.setState(focused !== false);
  };
  const stop = window.electron.onWindowShellState((state) => update(state.focused));
  void window.electron
    .getWindowShellState()
    .then((state) => { if (awaitingInitial) update(state.focused); })
    .catch(() => { if (awaitingInitial) update(undefined); });
  return () => {
    awaitingInitial = false;
    stop();
  };
}
