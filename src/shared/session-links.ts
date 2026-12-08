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

/**
 * Extract a session id (and optional Markdown label) from a plain
 * `aegis://sessions/<id>` link, angle-bracket link `<aegis://sessions/<id>>`,
 * or Markdown link `[title](aegis://sessions/<id>)` (supporting one level of
 * balanced square brackets in the title, e.g. `[[iOS] Fix crash](...)`).
 */
export function parseSessionReference(value: string): { sessionId: string; label?: string } | null {
  const trimmed = value.trim();
  const direct = parseSessionLink(trimmed);
  if (direct) return { sessionId: direct };
  if (trimmed.startsWith('<') && trimmed.endsWith('>')) {
    const inner = parseSessionLink(trimmed.slice(1, -1).trim());
    if (inner) return { sessionId: inner };
  }
  const markdown = /^\[((?:[^[\]]|\[[^[\]]*\])*)\]\(\s*<?([^)\s>]+)>?\s*\)$/.exec(trimmed);
  if (!markdown) return null;
  const sessionId = parseSessionLink(markdown[2]);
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
