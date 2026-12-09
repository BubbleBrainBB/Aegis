import { useRef, useState, type ReactNode } from 'react';
import { CappedScrollbar } from '../CappedScrollbar';

/**
 * The one scroller of the sidebar's lists: Bots, Active and whatever else is
 * listed under the actions move together in it, headings and all, and no list
 * scrolls by itself. The actions above it stay where they are; the edge under
 * them shows only once something has slid beneath.
 */
export function SidebarScrollRegion({ children }: { children: ReactNode }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  return (
    <div className="relative min-h-0 flex-1">
      <div
        aria-hidden="true"
        data-sidebar-scroll-edge={scrolled ? 'visible' : 'hidden'}
        className={`pointer-events-none absolute inset-x-4 top-0 z-10 h-px bg-[var(--border)] transition-opacity duration-150 ${
          scrolled ? 'opacity-100' : 'opacity-0'
        }`}
      />
      <div
        ref={scrollRef}
        onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 0)}
        // Each list keeps its rows clear of the capped scrollbar thumb (right-1, 7px wide)
        // with its own right padding, as Codex leaves a gap there.
        className="sidebar-scrollbar h-full overflow-y-auto overflow-x-hidden pb-2"
        data-sidebar-scroll-region
      >
        {children}
      </div>
      <CappedScrollbar scrollRef={scrollRef} />
    </div>
  );
}
