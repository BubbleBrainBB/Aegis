import { useLayoutEffect, useRef, type ReactNode } from 'react';

// Around four rows. Keep the menu below even if a longer list needs scrolling.
const MIN_USABLE_HEIGHT = 128;
const GAP = 8;

// React attaches this ref only to the active row. Resizing can hide it even
// when the selection has not changed. Scroll only the list, never the page.
export function revealSuggestion(row: HTMLButtonElement | null) {
  const list = row?.closest<HTMLElement>('[data-composer-options]');
  if (!row || !list) return;
  // Follow-up editors own their positioning and already reveal @ options.
  if (!list.closest('.aegis-composer-suggestions')) {
    if (row.getAttribute('role') === 'option') row.scrollIntoView({ block: 'nearest' });
    return;
  }
  const observer = new ResizeObserver(() => {
    const option = row.getBoundingClientRect();
    const top = list.getBoundingClientRect().top + list.clientTop;
    const bottom = top + list.clientHeight;
    if (option.top < top) list.scrollTop += Math.floor(option.top - top);
    else if (option.bottom > bottom) list.scrollTop += Math.ceil(option.bottom - bottom);
  });
  observer.observe(list);
  return () => observer.disconnect();
}

export function ComposerSuggestionMenu({ children, adaptive = true, fallbackClassName = '' }: {
  children: ReactNode;
  adaptive?: boolean;
  fallbackClassName?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const menu = ref.current;
    const anchor = menu?.parentElement;
    const landing = anchor?.closest('.aegis-new-thread-landing[data-placement="center"]');
    if (!adaptive || !menu || !anchor || !landing) return;

    const place = () => {
      const bounds = landing.getBoundingClientRect();
      const rect = anchor.getBoundingClientRect();
      const below = Math.min(bounds.bottom, window.innerHeight) - rect.bottom - 2 * GAP;
      const above = rect.top - Math.max(bounds.top, 0) - 2 * GAP;
      const list = menu.querySelector<HTMLElement>('[data-composer-options]');
      if (!list) return;

      // Use the unscrolled content size so a previous height limit cannot
      // change the flip decision. Leave room for the menu's two borders.
      const needed = Math.min(MIN_USABLE_HEIGHT, list.scrollHeight + 2);
      const flip = below < needed && above > below;
      const height = Math.max(0, Math.floor(flip ? above : below) - 2);
      menu.dataset.side = flip ? 'top' : 'bottom';
      menu.style.setProperty('--composer-menu-max-height', `min(18rem, ${height}px)`);
    };

    place();
    const observer = new ResizeObserver(place);
    observer.observe(anchor);
    observer.observe(landing);
    observer.observe(menu);
    landing.addEventListener('scroll', place);
    window.addEventListener('resize', place);
    return () => {
      observer.disconnect();
      landing.removeEventListener('scroll', place);
      window.removeEventListener('resize', place);
      delete menu.dataset.side;
      menu.style.removeProperty('--composer-menu-max-height');
    };
  }, [adaptive]);

  return (
    <div ref={ref} className={`absolute inset-x-0 bottom-full z-40 ${adaptive ? 'aegis-composer-suggestions' : fallbackClassName}`}>
      {children}
    </div>
  );
}
