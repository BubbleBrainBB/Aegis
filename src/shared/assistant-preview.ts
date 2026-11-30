import type { StreamMessage } from './types';

export const MAX_ASSISTANT_PREVIEW_CHARS = 300;

/**
 * Strip lightweight Markdown syntax and collapse whitespace into a single
 * compact plain-text preview suitable for 2-line sidebar clamping.
 */
export function formatAssistantPreviewText(raw: string): string | null {
  if (!raw) return null;
  let text = raw
    // Drop fenced code delimiters while keeping inner text readable.
    .replace(/^[ \t]*```[^\n]*$/gm, '')
    // Markdown images ![alt](url) -> alt
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    // Markdown links [label](url) -> label
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    // Inline code backticks
    .replace(/`([^`]+)`/g, '$1')
    // ATX headings, blockquotes, and unordered list markers at line start
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
    .replace(/^[ \t]*>[ \t]?/gm, '')
    .replace(/^[ \t]*[-*+][ \t]+/gm, '')
    // Bold, italic, strikethrough emphasis wrappers
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=$|[\s).,!?;:])/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();

  if (!text) return null;
  if (text.length > MAX_ASSISTANT_PREVIEW_CHARS) {
    const chars = Array.from(text);
    if (chars.length > MAX_ASSISTANT_PREVIEW_CHARS) {
      text = chars.slice(0, MAX_ASSISTANT_PREVIEW_CHARS).join('').trimEnd();
    }
  }
  return text || null;
}

/**
 * Extract plain-text preview from a single top-level assistant message.
 * Subagent (Task) messages and tool-only/thinking-only turns return null so
 * they never clobber the main conversation's latest visible reply.
 */
export function extractAssistantPreviewFromMessage(message: StreamMessage): string | null {
  if (message.type !== 'assistant' || message.parentToolUseId) return null;
  const content = message.message?.content;
  if (typeof content === 'string') {
    return formatAssistantPreviewText(content);
  }
  if (!Array.isArray(content)) return null;

  const parts: string[] = [];
  for (const block of content) {
    if (block && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') {
      const trimmed = block.text.trim();
      if (trimmed) parts.push(trimmed);
    }
  }
  if (parts.length === 0) return null;
  return formatAssistantPreviewText(parts.join(' '));
}

/** Walk messages from newest to oldest and return the latest top-level assistant text preview. */
export function extractLatestAssistantPreview(messages: readonly StreamMessage[]): string | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const preview = extractAssistantPreviewFromMessage(messages[i]);
    if (preview) return preview;
  }
  return null;
}
