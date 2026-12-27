import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { CappedScrollbar } from '../CappedScrollbar';

/** The hairline that shows where a list goes on beneath what stands above or below it. */
export const SIDEBAR_EDGE_CLASS =
  'pointer-events-none absolute inset-x-4 z-10 h-px bg-[var(--border)] transition-opacity duration-150 motion-reduce:transition-none';

/**
 * How tall the lists in `scroller` are, by their own rows: its children and
 * its bottom padding, whatever height the scroller itself was given.
 */
export function sidebarListsHeight(scroller: HTMLElement): number {
  let height = Number.parseFloat(getComputedStyle(scroller).paddingBottom) || 0;
  for (const child of Array.from(scroller.children)) height += child.getBoundingClientRect().height;
  return Math.ceil(height);
}

/**
 * The sidebar's lists under the actions. The main bot and the Bots scroll
 * together in the one scroller here, headings and all; the actions above stay
 * where they are, and the edge under them shows only once something has slid
 * beneath. `drawer` (Active) stands under the scroller, at the bottom of the
 * panel, and scrolls by itself: the scroller takes all the room the drawer
 * leaves, and its lower edge shows while rows go on beneath the drawer.
 *
 * The drawer may grow to half of this region, or over all the room the lists
 * above do not need. For that the region is a size container (the drawer
 * measures itself in `cqh`) and says how tall those lists are in
 * `--sidebar-lists-height`.
 */
export function SidebarScrollRegion({ children, drawer }: { children: ReactNode; drawer?: ReactNode }) {
  const regionRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const [moreBelow, setMoreBelow] = useState(false);

  useLayoutEffect(() => {
    const region = regionRef.current;
    const scroller = scrollRef.current;
    if (!region || !scroller) return;
    // The edges follow the scroll position; the lists' own height changes only with their rows.
    const markEdges = () => {
      setScrolled(scroller.scrollTop > 0);
      setMoreBelow(scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop > 1);
    };
    let listsHeight = -1;
    const measure = () => {
      // Hidden with its panel (a review takes the sidebar), nothing has a height: keep what was measured,
      // or the drawer would be laid out against no lists at all when the panel comes back.
      if (scroller.getClientRects().length === 0) return;
      const height = sidebarListsHeight(scroller);
      if (height !== listsHeight) {
        listsHeight = height;
        region.style.setProperty('--sidebar-lists-height', `${height}px`);
      }
      markEdges();
    };
    measure();
    scroller.addEventListener('scroll', markEdges, { passive: true });
    // Rows come and go with the tree under the scroller: measured as it changes, before the frame is drawn.
    const mutationObserver = new MutationObserver(() => {
      observeAll();
      measure();
    });
    // What moves the end of the lists without touching the tree (the drawer taking and giving back room, a
    // row reflowing) is seen by its size. Measuring there resizes the scroller that is being observed, which
    // the browser reports as a ResizeObserver loop: the measure waits for the next frame instead.
    let frame = 0;
    const resizeObserver = new ResizeObserver(() => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    });
    const observeAll = () => {
      resizeObserver.observe(scroller);
      Array.from(scroller.children).forEach((child) => resizeObserver.observe(child));
    };
    observeAll();
    mutationObserver.observe(scroller, { childList: true, subtree: true });
    return () => {
      scroller.removeEventListener('scroll', markEdges);
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      mutationObserver.disconnect();
    };
  }, []);

  return (
    <div ref={regionRef} className="flex min-h-0 flex-1 flex-col [container-type:size]" data-sidebar-lists>
      <div className="group/lists relative min-h-0 flex-1">
        <div
          aria-hidden="true"
          data-sidebar-scroll-edge={scrolled ? 'visible' : 'hidden'}
          className={`${SIDEBAR_EDGE_CLASS} top-0 ${scrolled ? 'opacity-100' : 'opacity-0'}`}
        />
        <div
          ref={scrollRef}
          // Each list keeps its rows clear of the capped scrollbar thumb (right-1, 7px wide)
          // with its own right padding, as Codex leaves a gap there.
          className="sidebar-scrollbar h-full overflow-y-auto overflow-x-hidden pb-2"
          data-sidebar-scroll-region
        >
          {children}
        </div>
        <CappedScrollbar scrollRef={scrollRef} />
        {/* Only a drawer below makes an end worth marking: with none, the lists run to the panel's own end. */}
        <div
          aria-hidden="true"
          data-sidebar-scroll-end-edge={moreBelow ? 'visible' : 'hidden'}
          className={`${SIDEBAR_EDGE_CLASS} bottom-0 group-last/lists:hidden ${moreBelow ? 'opacity-100' : 'opacity-0'}`}
        />
      </div>
      {drawer}
    </div>
  );
}
