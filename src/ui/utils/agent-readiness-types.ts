import type { AgentProvider } from '../types';

// Plain types, so modules compiled outside the renderer can import them
// without pulling in the useAgentReadiness hook and window.electron.
export type AgentReadinessState =
  | 'checking'
  | 'ready'
  | 'needs_login'
  | 'needs_config'
  | 'missing'
  | 'error';

export interface AgentReadinessEntry {
  provider: AgentProvider;
  label: string;
  state: AgentReadinessState;
  summary: string;
  detail: string;
  command?: string | null;
}
