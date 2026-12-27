import { useEffect, useRef } from 'react';
import type { ProjectFileSuggestion } from '../utils/project-file-mentions';
import { ProviderIcon } from './AgentModelPicker';
import { FileTypeIcon } from './FileTypeIcon';
import { FileText } from './icons';

const groupOf = (item: ProjectFileSuggestion) => (item.agent ? 'Agents' : item.page ? 'Pages' : 'Project Files');

export function ProjectFileMentionMenu({ suggestions, selectedIndex, loading = false, onSelect }: {
  suggestions: ProjectFileSuggestion[];
  selectedIndex: number;
  loading?: boolean;
  onSelect: (suggestion: ProjectFileSuggestion) => void;
}) {
  const selected = useRef<HTMLButtonElement>(null);
  useEffect(() => { selected.current?.scrollIntoView({ block: 'nearest' }); }, [selectedIndex]);
  return (
    <div role="listbox" aria-label="Mention an agent or project file" className="mx-4 mb-3 max-h-[var(--composer-menu-max-height,18rem)] overflow-y-auto rounded-[var(--radius-xl)] border border-[var(--border)] bg-[var(--bg-primary)] p-1.5 shadow-md">
      {suggestions.map((item, index) => {
        const agent = item.agent;
        const active = selectedIndex === index;
        return <div key={item.path}>
          {(index === 0 || groupOf(item) !== groupOf(suggestions[index - 1])) && (
            <div className="px-2.5 py-1 text-[11px] font-medium text-[var(--text-muted)]">{groupOf(item)}</div>
          )}
          <button type="button" role="option" aria-selected={active} ref={active ? selected : undefined}
            onMouseDown={event => event.preventDefault()} onClick={() => onSelect(item)}
            className={'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12px] hover:bg-[var(--bg-tertiary)] ' + (active ? 'bg-[var(--bg-tertiary)]' : '')}>
            <span className="inline-flex size-4 shrink-0 items-center justify-center [&>svg]:size-4">
              {agent ? <ProviderIcon provider={agent.provider} /> : item.page ? <FileText className="text-[var(--text-muted)]" strokeWidth={1.6} /> : <FileTypeIcon name={item.name} />}
            </span>
            <span className="min-w-0 flex-1 truncate" data-mention-page={item.page?.id}>{item.page ? item.page.title : `@${item.relativePath}`}</span>
            {agent && <span className="text-[11px] text-[var(--text-muted)]">{agent.summary}</span>}
          </button>
        </div>;
      })}
      {!suggestions.length && <div className="p-2 text-[12px] text-[var(--text-muted)]">
        <div className="mb-1 font-medium">Project Files</div>
        {loading ? 'Loading project files…' : 'No matching agents, pages or files.'}
      </div>}
    </div>
  );
}
