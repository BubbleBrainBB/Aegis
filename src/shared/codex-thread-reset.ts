import type { StreamMessage } from './types';

export const CODEX_THREAD_RESET_NOTICE =
  'Codex couldn’t restore the previous thread. Your chat history is saved here, but the new thread started without it.';

// Older hosts saved this exact notice as unphased assistant text after init.
// Recognize it before remote sync drops init, without rewriting stored history.
export function normalizeLegacyCodexReset(message: StreamMessage, previous?: StreamMessage): StreamMessage {
  if (
    message.type !== 'assistant' || message.phase || message.streaming || message.parentToolUseId || message.codexQuestion ||
    previous?.type !== 'system' || previous.subtype !== 'init'
  ) return message;
  const blocks = message.message.content;
  if (!Array.isArray(blocks) || blocks.length !== 1 || blocks[0]?.type !== 'text') return message;
  const reset = /^Could not restore the previous Codex thread \((.+)\)\. Continuing in a new thread without prior context\.$/s.exec(blocks[0].text);
  if (!reset) return message;
  return {
    type: 'system', subtype: 'codex_thread_reset', uuid: message.uuid,
    session_id: previous.session_id, createdAt: message.createdAt, reason: reset[1],
  };
}
