import { useEffect, useRef } from 'react';
import { useAppStore } from '../store/useAppStore';

/**
 * Tells the main process the theme's accent for light and dark whenever the
 * theme changes, so a paired phone draws its highlights (the person's own
 * messages, links) in the same color. Draws nothing.
 */
export function RemoteAccent() {
  const light = useAppStore((state) => state.themeState.chromeThemes.light.accent);
  const dark = useAppStore((state) => state.themeState.chromeThemes.dark.accent);
  const sent = useRef('');
  useEffect(() => {
    const report = window.electron?.remoteAccent;
    if (typeof report !== 'function') return;
    const next = `${light} ${dark}`;
    if (next === sent.current) return;
    sent.current = next;
    void report({ light, dark }).catch(() => {
      // Say it again on the next change.
      sent.current = '';
    });
  }, [light, dark]);
  return null;
}
