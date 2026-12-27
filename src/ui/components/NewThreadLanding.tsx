import type { ReactNode } from 'react';

export const NEW_TASK_PLACEHOLDER = 'Describe a task, / for skills, @ for context';

/**
 * Landing chrome used both on first app entry (NewSessionView) and on a
 * freshly created draft thread with no messages (ChatPane). The composer itself is
 * passed in as `children` so each surface keeps its own wired composer.
 * A new task has the composer alone, above the middle. A bot's conversation,
 * Aegis's included, is a long chat: it keeps its composer at the bottom. The
 * title bar already shows the bot's face.
 */
export function NewThreadLanding({
  bot = false,
  children,
}: {
  bot?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="aegis-new-thread-landing" data-placement={bot ? 'bottom' : 'center'}>
      <div className="aegis-new-thread-hero">
        {bot ? (
          <h1 className="aegis-new-thread-heading no-drag">What can I help with?</h1>
        ) : null}
      </div>
      <div className="aegis-new-thread-composer-zone">
        <div className="aegis-new-thread-composer no-drag">{children}</div>
      </div>
    </div>
  );
}
