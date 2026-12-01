import { memo, useMemo } from 'react';
import { DecisionPanel } from './DecisionPanel';
import { PermissionCard } from './PermissionCard';
import { useAppStore } from '../store/useAppStore';
import { permissionAgentName } from '../utils/permission-agent';
import { toPermissionCard } from '../utils/permission-card';
import type { AskUserQuestionInput, PermissionRequestPayload, PermissionResult } from '../types';

interface ComposerPendingPermissionPanelProps {
  request: PermissionRequestPayload;
  pendingCount: number;
  onSubmit: (toolUseId: string, result: PermissionResult) => void;
  /** Stop turn: ends the session's turn after the request is declined. */
  onStop?: () => void;
}

/**
 * What takes the composer's place while an agent waits on the user: its
 * questions on the question card, every other request on the one
 * permission card all agents share (see utils/permission-card.ts).
 */
export const ComposerPendingPermissionPanel = memo(function ComposerPendingPermissionPanel({
  request,
  pendingCount,
  onSubmit,
  onStop,
}: ComposerPendingPermissionPanelProps) {
  const provider = useAppStore((s) => s.sessions[request.sessionId]?.provider);
  const agentName = permissionAgentName(request, provider);
  const model = useMemo(
    () => (isAskUserQuestionInput(request.input) ? null : toPermissionCard(request, agentName)),
    [request, agentName]
  );

  if (!model) {
    return (
      <DecisionPanel
        key={request.toolUseId}
        input={request.input as AskUserQuestionInput}
        agentName={agentName}
        pendingCount={pendingCount}
        onSubmit={(result) => onSubmit(request.toolUseId, result)}
      />
    );
  }

  return (
    <PermissionCard
      key={request.toolUseId}
      model={model}
      pendingCount={pendingCount}
      onSubmit={(result) => onSubmit(request.toolUseId, result)}
      onStop={onStop}
    />
  );
});

function isAskUserQuestionInput(input: unknown): input is AskUserQuestionInput {
  return (
    typeof input === 'object' &&
    input !== null &&
    'questions' in input &&
    Array.isArray((input as { questions?: unknown }).questions)
  );
}
