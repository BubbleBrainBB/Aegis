import type { AskUserQuestionInput, StreamMessage } from './types';

/** The app-server item belongs to one native thread and turn. Its id is
 * not a JSON-RPC request id. Keep it separate from the transcript UUID. */
export interface CodexAsyncQuestion {
  sessionId: string;
  threadId: string;
  turnId: string;
  itemId: string;
  delivery: 'async';
  questions: { title: string; options?: string[] | null }[];
  resolution?: 'answered' | 'skipped';
}

export interface CodexQuestionReply {
  sessionId: string;
  messageId: string;
  /** One answer per question, in wire order. null explicitly skips. */
  answers: string[] | null;
}

export function readAsyncQuestion(
  sessionId: string, threadId: string, turnId: string | null, item: Record<string, unknown>
): CodexAsyncQuestion | undefined {
  if (item.delivery !== 'async' || !threadId || !turnId || typeof item.id !== 'string' || !item.id) return;
  if (!Array.isArray(item.questions) || !item.questions.length) return;
  const questions: CodexAsyncQuestion['questions'] = [];
  for (const q of item.questions) {
    if (typeof q?.title !== 'string' || !q.title.trim()) return;
    if (q.options != null && (!Array.isArray(q.options) ||
        !q.options.every((s: unknown) => typeof s === 'string' && s.trim()))) return;
    questions.push({ title: q.title, ...(q.options !== undefined ? { options: q.options } : {}) });
  }
  return { sessionId, threadId, turnId, itemId: item.id, delivery: 'async', questions };
}

export function decisionInput(question: CodexAsyncQuestion): AskUserQuestionInput {
  return { questions: question.questions.map(({ title, options }) => ({
    question: title,
    options: (options ?? []).map(label => ({ label })),
  })) };
}

export function pendingCodexQuestions(messages: readonly StreamMessage[], sessionId: string) {
  const pending: { uuid: string; question: CodexAsyncQuestion }[] = [];
  for (const message of messages) {
    if (message.type !== 'assistant' || message.parentToolUseId || message.streaming) continue;
    const question = message.codexQuestion;
    if (question?.sessionId === sessionId && !question.resolution) pending.push({ uuid: message.uuid, question });
  }
  return pending;
}

export function formatCodexReply(question: CodexAsyncQuestion, answers: string[]): string {
  if (!Array.isArray(answers) || answers.length !== question.questions.length ||
      !answers.every(answer => typeof answer === 'string' && answer.trim())) {
    throw new Error('Answer each question before sending.');
  }
  return question.questions.map(({ title }, i) => `Q: ${title}\nA: ${answers[i].trim()}`).join('\n\n');
}
