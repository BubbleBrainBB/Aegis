import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { AnimatePresence } from 'motion/react';

/** Only animate changes within the same chat, never navigation away from it. */
export function SessionRightPanelPresence({ sessionId, active, children }: {
  sessionId: string | null;
  active: boolean;
  children: (ownerChanged: boolean) => ReactNode;
}) {
  // null is the new-chat pane, which can have its own open browser.
  const owner = active ? sessionId : undefined;
  const previousOwner = useRef(owner);
  const ownerChanged = previousOwner.current !== owner;
  useLayoutEffect(() => {
    previousOwner.current = owner;
  }, [owner]);

  // Pages and other workspaces can retain the chat id. Drop AnimatePresence
  // itself so BrowserPanel detaches its native view in this layout commit.
  if (!active) return null;

  // Replacing the presence boundary immediately unmounts the old session,
  // including any exit already in progress. Restored panels start at full width.
  return (
    <AnimatePresence key={sessionId ?? '__new-session__'} initial={false}>
      {children(ownerChanged)}
    </AnimatePresence>
  );
}
