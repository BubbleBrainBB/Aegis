/**
 * New Task's composer sits mid-page and a conversation's at the bottom. When a
 * start replaces one with the other, the new one slides from where the old was.
 */
let left: { top: number; at: number } | null = null;

/** Call while the starting composer is still on screen. */
export function leaveComposerAt(surface: HTMLElement | null) {
  left = surface ? { top: surface.getBoundingClientRect().top, at: performance.now() } : null;
}

/** Ref for the conversation's composer. */
export function enterComposer(composer: HTMLElement | null) {
  if (!composer || !left) return;
  const { top, at } = left;
  left = null;
  if (performance.now() - at > 500 || document.documentElement.dataset.reduceMotion === 'true') return;
  // Its container is placed in the page later in this same commit.
  queueMicrotask(() => {
    const surface = composer.querySelector('.aegis-composer-surface');
    if (!surface) return;
    const offset = top - surface.getBoundingClientRect().top;
    composer.animate(
      [{ transform: `translateY(${offset}px)` }, { transform: 'none' }],
      { duration: 200, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
  });
}
