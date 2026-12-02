import type { AgentProvider } from '../types';

// Kept free of renderer-only imports (window.electron, storage) so pure
// utilities such as agent mentions and their Node-compiled tests can use it.
export const PROVIDERS: Array<{ id: AgentProvider; label: string }> = [
  { id: 'claude', label: 'Claude Code' },
  { id: 'codex', label: 'Codex' },
  { id: 'opencode', label: 'OpenCode' },
  { id: 'kimi', label: 'Kimi Code' },
  { id: 'grok', label: 'Grok Build' },
  { id: 'pi', label: 'Pi' },
  { id: 'qoder', label: 'Qoder' },
  { id: 'bubble', label: 'Bubble' },
  { id: 'deepseek', label: 'DeepSeek Harness' },
  { id: 'devin', label: 'Devin' },
  { id: 'mimo', label: 'MiMo Code' },
  { id: 'minimax', label: 'MiniMax Code' },
  { id: 'antigravity', label: 'Antigravity' },
];
