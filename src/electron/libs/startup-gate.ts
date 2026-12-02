// Lets non-urgent main-process work wait until the first window has loaded.
//
// At launch the page asks every agent for its model list. Pi and Bubble answer
// by importing their SDK, about half a second of main-thread module loading
// that used to land exactly while the page waited for its session list and
// other first replies. Their model-list reads wait here instead.
//
// The gate only closes when the app calls beginStartup() (main.ts, once the
// app is ready); code run any other way (tests, harnesses) never waits.
const SETTLE_DELAY_MS = 500;
// If the window never finishes loading (a load error), open anyway.
const SETTLE_DEADLINE_MS = 10_000;

let gate: Promise<void> | null = null;
let open: (() => void) | null = null;

export function beginStartup(): void {
  if (gate) return;
  gate = new Promise<void>((resolve) => { open = resolve; });
  setTimeout(settleStartup, SETTLE_DEADLINE_MS).unref?.();
}

/** Called when the first window finished loading. */
export function noteFirstWindowLoaded(): void {
  setTimeout(settleStartup, SETTLE_DELAY_MS).unref?.();
}

function settleStartup(): void {
  open?.();
  open = null;
}

export function whenStartupSettled(): Promise<void> {
  return gate ?? Promise.resolve();
}
