import { formatCodexReply, type CodexAsyncQuestion, type CodexQuestionReply } from '../../shared/codex-async-questions';
import type { ServerEvent } from '../../shared/types';
import * as sessions from '../libs/session-store';
import { CodexAdapter } from '../libs/provider/codex-adapter';
import { getProviderService } from '../libs/provider/service';

interface ReplyHost {
  blocked(sessionId: string): boolean;
  start(sessionId: string, prompt: string, question: CodexAsyncQuestion): Promise<boolean>;
  emit(event: ServerEvent): void;
}

const submitting = new Set<string>();

// Load the question from its owning transcript, never from renderer-supplied
// thread/turn ids. The same question can be visible in more than one window.
export async function replyToCodexQuestion({ sessionId, messageId, answers }: CodexQuestionReply, host: ReplyHost) {
  if (submitting.has(sessionId)) throw new Error('An answer is already being sent.');
  const message = sessions.getStoredMessage(sessionId, messageId);
  if (message?.type !== 'assistant' || message.parentToolUseId || message.uuid !== messageId ||
      message.codexQuestion?.sessionId !== sessionId) throw new Error('Question not found.');
  const question = message.codexQuestion;
  if (question.resolution) {
    host.emit({ type: 'codex.question.resolved', payload: { sessionId, messageId, resolution: question.resolution } });
    return;
  }
  submitting.add(sessionId);
  try {
    if (answers !== null) {
      const prompt = formatCodexReply(question, answers);
      const checkOwner = () => {
        const row = sessions.getSession(sessionId);
        if (row?.provider !== 'codex' || row.codex_session_id !== question.threadId)
          throw new Error('This conversation has changed. The answer was not sent.');
        if (host.blocked(sessionId)) throw new Error('Wait for the current operation to finish, then try again.');
        return row;
      };
      checkOwner();
      const adapter = getProviderService().getAdapter('codex');
      const createdAt = Date.now();
      const delivery = adapter instanceof CodexAdapter ? await adapter.steerQuestion(question, prompt) : 'ended';
      if (delivery === 'ended') {
        if (!question.questions.length) throw new Error('This turn has ended. Your reply was not sent.');
        // A new turn can start between the RPC and this continuation. Never
        // steer into it, even when the UI still shows the previous turn.
        if (checkOwner().status === 'running' || !await host.start(sessionId, prompt, question))
          throw new Error('Could not start a new turn. Please try again when Codex is idle.');
      }
      const echo = { prompt, createdAt, ...(delivery === 'steered' ? { steer: true } : {}) };
      sessions.updateLastPrompt(sessionId, prompt);
      sessions.addMessage(sessionId, { type: 'user_prompt', ...echo });
      host.emit({ type: 'stream.user_prompt', payload: { sessionId, ...echo } });
    }
    const resolution = answers !== null ? 'answered' : question.questions.length ? 'skipped' : 'read';
    sessions.resolveCodexQuestion(sessionId, messageId, resolution);
    host.emit({ type: 'codex.question.resolved', payload: { sessionId, messageId, resolution } });
  } finally {
    submitting.delete(sessionId);
  }
}
