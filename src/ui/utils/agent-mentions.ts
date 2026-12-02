import { PROVIDERS } from './provider-catalog';
import type { AgentProvider } from '../types';

// Menu choices and manually typed mentions share a canonical provider ID.
// "./codex" remains an unambiguous file reference even in a project with a
// top-level file whose name matches a provider.
export function mentionProvider(name: string): AgentProvider | undefined {
  return PROVIDERS.find((p) => p.id === name.toLowerCase())?.id;
}

export function providerMentionName(provider: AgentProvider): string {
  const label = PROVIDERS.find((p) => p.id === provider)?.label ?? provider;
  return label.split(' ')[0];
}
