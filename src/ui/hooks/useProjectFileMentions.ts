import { useEffect, useMemo, useState } from 'react';
import { useAgentReadiness } from './useAgentReadiness';
import { providerMentionName } from '../utils/agent-mentions';
import { useAppStore } from '../store/useAppStore';
import { ensurePagesLoaded, usePageStore } from '../store/usePageStore';
import type { ProjectTreeNode } from '../types';
import {
  filterProjectFileSuggestions,
  flattenProjectTreeFiles,
  getProjectFileMentionState,
  type ProjectFileSuggestion,
} from '../utils/project-file-mentions';

export function useProjectFileMentions({
  cwd,
  prompt,
  cursorIndex,
  allowAgents = true,
}: {
  cwd?: string | null;
  prompt: string;
  cursorIndex: number;
  allowAgents?: boolean;
}) {
  const { projectTree, projectTreeCwd, setProjectTree } = useAppStore();
  const [localTree, setLocalTree] = useState<ProjectTreeNode | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);

  useEffect(() => {
    const current = cwd?.trim() || '';
    if (!current) {
      setLocalTree(null);
      setLoading(false);
      return;
    }

    if (projectTreeCwd === current && projectTree) {
      setLocalTree(projectTree);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    window.electron
      .getProjectTree(current)
      .then((tree) => {
        if (cancelled) return;
        setLocalTree(tree);
        // The Files panel may be temporarily rooted on an external folder
        // (Grok session images, citation paths). Overwriting that cache
        // blanks the rail with "No files found".
        const cacheCwd = useAppStore.getState().projectTreeCwd;
        if (!cacheCwd || cacheCwd === current) {
          setProjectTree(current, tree);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [cwd, projectTree, projectTreeCwd, setProjectTree]);

  const files = useMemo(
    () => flattenProjectTreeFiles(localTree, cwd?.trim() || ''),
    [cwd, localTree]
  );

  const mention = useMemo(
    () => getProjectFileMentionState(prompt, cursorIndex),
    [cursorIndex, prompt]
  );

  // The person's pages can be mentioned from any folder, and from none.
  const pageList = usePageStore((state) => state.pages);
  const mentioning = mention !== null;
  useEffect(() => {
    if (mentioning) ensurePagesLoaded();
  }, [mentioning]);

  const { entries } = useAgentReadiness(undefined, Boolean(cwd && mention && allowAgents));
  const suggestions = useMemo<ProjectFileSuggestion[]>(() => {
    if (!mention) return [];
    const query = mention.query.toLowerCase();
    const pages = pageList
      .filter((page) => page.title.toLowerCase().includes(query))
      .sort((a, b) => Number(b.title.toLowerCase().startsWith(query)) - Number(a.title.toLowerCase().startsWith(query)) || b.updatedAt - a.updatedAt)
      .slice(0, query ? 5 : 3)
      .map((page) => ({ path: 'page:' + page.id, relativePath: page.title, name: page.title, page: { id: page.id, title: page.title } }));
    const agents = !allowAgents || !cwd ? [] : entries
      .filter(entry => entry.provider !== 'antigravity' && entry.provider.startsWith(query))
      .sort((a, b) => Number(b.state === 'ready') - Number(a.state === 'ready'))
      .map(agent => ({ path: 'agent:' + agent.provider, relativePath: providerMentionName(agent.provider), name: agent.label, agent }));
    return [...agents, ...pages, ...filterProjectFileSuggestions(files, mention.query)];
  }, [allowAgents, cwd, entries, files, mention, pageList]);

  useEffect(() => {
    setSelectedIndex(0);
    setDismissed(null);
  }, [mention?.query]);

  useEffect(() => {
    if (selectedIndex < suggestions.length) {
      return;
    }

    setSelectedIndex(0);
  }, [selectedIndex, suggestions.length]);

  return {
    loading,
    mention,
    hasMentionQuery: mention !== null && dismissed !== prompt,
    dismiss: () => setDismissed(prompt),
    suggestions,
    selectedIndex,
    setSelectedIndex,
    moveSelection: (direction: 1 | -1) => {
      if (suggestions.length === 0) {
        return;
      }

      setSelectedIndex((current) => {
        const next = current + direction;
        if (next < 0) {
          return suggestions.length - 1;
        }
        if (next >= suggestions.length) {
          return 0;
        }
        return next;
      });
    },
    getCurrentSuggestion: (): ProjectFileSuggestion | null => suggestions[selectedIndex] || null,
  };
}
