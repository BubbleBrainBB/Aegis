/** Public links address Aegis session IDs, never provider-specific IDs. */
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createSessionLink(sessionId: string): string {
  if (!SESSION_ID.test(sessionId)) throw new Error('Invalid conversation ID.');
  return `aegis://sessions/${sessionId}`;
}

export function parseSessionLink(value: string): string | null {
  // Match the entire value so credentials, query strings, paths and malformed
  // URLs cannot be interpreted as an existing session.
  const match = /^aegis:\/\/sessions\/([^/?#]+)$/i.exec(value);
  return match && SESSION_ID.test(match[1]) ? match[1].toLowerCase() : null;
}

/** A session on another Mac, by the id this Mac keeps for it: `rh-<host key>-<its id there>`. */
const REMOTE_SESSION_ID = /^rh-[0-9a-f]{12}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isRemoteSessionId(sessionId: string): boolean {
  return REMOTE_SESSION_ID.test(sessionId);
}

/**
 * The task an `aegis://sessions/<id>` link names in a chat's Markdown, where
 * tasks on other Macs are listed too: a session here, or one on another Mac by
 * the id this Mac keeps for it. That id means nothing outside this window, so
 * parseSessionLink, which public links, the composer and read_session go by,
 * does not take it.
 */
export function parseTaskLink(value: string): string | null {
  const local = parseSessionLink(value);
  if (local) return local;
  const match = /^aegis:\/\/sessions\/([^/?#]+)$/i.exec(value);
  return match && REMOTE_SESSION_ID.test(match[1]) ? match[1].toLowerCase() : null;
}

/**
 * The link the main bot is given for a task, to write in its reply: one
 * parseTaskLink reads back. Null for an id no link can name.
 */
export function createTaskLink(sessionId: string): string | null {
  return SESSION_ID.test(sessionId) || REMOTE_SESSION_ID.test(sessionId) ? `aegis://sessions/${sessionId}` : null;
}

/**
 * Extract a session id (and optional Markdown label) from a plain
 * `aegis://sessions/<id>` link, angle-bracket link `<aegis://sessions/<id>>`,
 * or Markdown link `[title](aegis://sessions/<id>)` (supporting one level of
 * balanced square brackets in the title, e.g. `[[iOS] Fix crash](...)`).
 */
export function parseSessionReference(value: string): { sessionId: string; label?: string } | null {
  return referenceOf(value, parseSessionLink);
}

function referenceOf(value: string, parseLink: (link: string) => string | null): { sessionId: string; label?: string } | null {
  const trimmed = value.trim();
  const direct = parseLink(trimmed);
  if (direct) return { sessionId: direct };
  if (trimmed.startsWith('<') && trimmed.endsWith('>')) {
    const inner = parseLink(trimmed.slice(1, -1).trim());
    if (inner) return { sessionId: inner };
  }
  const markdown = /^\[((?:[^[\]]|\[[^[\]]*\])*)\]\(\s*<?([^)\s>]+)>?\s*\)$/.exec(trimmed);
  if (!markdown) return null;
  const sessionId = parseLink(markdown[2]);
  if (!sessionId) return null;
  const label = markdown[1].trim();
  return label ? { sessionId, label } : { sessionId };
}

/**
 * Extract a session id from a plain `aegis://sessions/<id>` link, angle-bracket
 * link `<aegis://sessions/<id>>`, or Markdown link `[title](aegis://sessions/<id>)`.
 */
export function parseSessionReferenceLink(value: string): string | null {
  return parseSessionReference(value)?.sessionId ?? null;
}

/**
 * The same three forms, for a task the main bot names back to its tools: also
 * one on another Mac, by the link its result gave (see parseTaskLink).
 */
export function parseTaskReference(value: string): { sessionId: string; label?: string } | null {
  return referenceOf(value, parseTaskLink);
}

export function parseTaskReferenceLink(value: string): string | null {
  return parseTaskReference(value)?.sessionId ?? null;
}

export function extractSessionLinks(text: string) {
  const result: Array<{ sessionId: string; raw: string; start: number; end: number }> = [];
  for (const match of text.matchAll(/(?<![\w/:])aegis:\/\/sessions\/[^\s<>"'`\[\]()，。！？；、]+/gi)) {
    const raw = match[0].replace(/[.,;!]+$/, '');
    const sessionId = parseSessionLink(raw);
    if (sessionId) result.push({ sessionId, raw, start: match.index!, end: match.index! + raw.length });
  }
  return result;
}

/** Runtimes that receive Aegis's read_session tool. */
export function supportsSessionReferences(provider: string): boolean {
  return ['claude', 'codex', 'bubble', 'pi', 'qoder', 'opencode', 'deepseek', 'grok', 'devin', 'mimo', 'minimax'].includes(provider);
}

/** Keep composer and main-process capability checks identical. */
export function getSessionReferenceCapabilityError(prompt: string, provider: string, currentSessionId?: string): string | null {
  if (!extractSessionLinks(prompt).some(link => link.sessionId !== currentSessionId)) return null;
  if (supportsSessionReferences(provider)) return null;
  return 'Conversation references are not available with this agent runtime. Remove the reference or select another agent.';
}
