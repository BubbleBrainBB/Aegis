import { useRef, useState } from 'react';
import { decisionInput, type CodexAsyncQuestion } from '../../shared/codex-async-questions';
import type { PermissionResult } from '../types';
import { DecisionPanel } from './DecisionPanel';

interface Props {
  question: CodexAsyncQuestion;
  messageId: string;
  pendingCount: number;
  hidden?: boolean;
  agentName?: string;
  onStop?: () => void;
}

export function CodexQuestionCard({ question, messageId, pendingCount, hidden = false, agentName = 'Codex', onStop }: Props) {
  const busy = useRef(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const submit = async (result: PermissionResult) => {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setError('');
    try {
      const answers = result.behavior === 'deny' ? null : question.questions.map((_, index) => {
        const answer = result.questionAnswers?.[index];
        return answer?.other || answer?.selected[0] || '';
      });
      await window.electron.replyToCodexQuestion({ sessionId: question.sessionId, messageId, answers });
      // The main process broadcasts resolution to every window. Keep the
      // submission locked until this keyed card unmounts.
    } catch (cause) {
      busy.current = false;
      setSending(false);
      setError(cause instanceof Error ? cause.message : 'Could not send your answer. Please try again.');
    }
  };
  return (
    <div hidden={hidden} data-codex-question={question.itemId} aria-busy={sending}>
      <DecisionPanel input={decisionInput(question)} agentName={agentName} pendingCount={pendingCount}
        asyncQuestion={{ hidden, sending, onStop }} onSubmit={submit} />
      {error && <div role="alert" className="px-3 pt-1 text-xs text-[var(--text-secondary)]">{error}</div>}
    </div>
  );
}
