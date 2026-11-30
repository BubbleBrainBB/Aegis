import { PROVIDERS } from './provider';
import type { AgentProvider, PermissionRequestPayload } from '../types';

/**
 * Who asks: the requesting agent when the request names one (a delegate's
 * request shows in its parent's composer but comes from the delegate), else
 * the session's own agent.
 */
export function permissionAgentName(
  request: Pick<PermissionRequestPayload, 'provider'>,
  sessionProvider: AgentProvider | undefined
): string {
  const provider = request.provider ?? sessionProvider;
  return PROVIDERS.find((p) => p.id === provider)?.label ?? 'The agent';
}
