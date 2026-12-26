/**
 * The agents a person took out of the composer's agent menu, as a JSON array
 * of provider ids. What is hidden is stored rather than what is shown, so
 * every agent shows until someone hides it, including one a later version
 * adds. Every window reads and changes the same list.
 */
export const COMPOSER_HIDDEN_AGENTS_KEY = 'aegis.composerHiddenAgents';
/** The IPC channel and the DOM event that say the list changed. */
export const COMPOSER_HIDDEN_AGENTS_EVENT = 'composer-hidden-agents';
