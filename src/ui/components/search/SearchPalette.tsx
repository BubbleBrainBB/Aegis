import { Fragment, useEffect, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import { Boxes, Clock, FolderOpen, GitPullRequest, Home, ListChecks, MessageSquare, Search, Settings, SquarePen } from '../icons';
import {
  CommandDialog,
  CommandEmpty,
  CommandFooter,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from '../ui/command';
import {
  formatAge,
  markQueryWords,
  searchPalette,
  threadHitLabel,
  type PaletteAction,
  type PaletteProject,
  type PaletteThread,
} from './palette-ranking';

type Icon = ComponentType<{ className?: string }>;

const ACTION_ICON: Partial<Record<string, Icon>> = {
  'new-thread': SquarePen,
  'open-project': FolderOpen,
  'switch-chat': Home,
  'switch-tasks': ListChecks,
  'switch-automations': Clock,
  'switch-prs': GitPullRequest,
  'switch-skills': Boxes,
  settings: Settings,
};

export interface SearchPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actions: readonly PaletteAction[];
  projects: readonly PaletteProject[];
  threads: readonly PaletteThread[];
  onPickAction: (actionId: string) => void;
  /** Receives the project's working directory. */
  onPickProject: (cwd: string) => void;
  onPickThread: (threadId: string) => void;
}

export function Marked({ text, query }: { text: string; query: string }) {
  const spans = useMemo(() => markQueryWords(text, query), [text, query]);
  return (
    <>
      {spans.map((span, index) =>
        span.marked ? (
          <mark key={index} className="rounded-[3px] bg-amber-200/80 px-[1px] text-current dark:bg-amber-300/25">
            {span.text}
          </mark>
        ) : (
          <Fragment key={index}>{span.text}</Fragment>
        )
      )}
    </>
  );
}

export function ResultRow(props: {
  value: string;
  icon?: Icon;
  onSelect: () => void;
  title: ReactNode;
  detail?: ReactNode;
  aside?: ReactNode;
}) {
  const Glyph = props.icon;
  return (
    <CommandItem value={props.value} onSelect={props.onSelect}>
      {Glyph ? (
        <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[var(--text-muted)]">
          <Glyph className="h-[15px] w-[15px]" />
        </span>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="truncate text-[13px] text-[var(--text-primary)]">{props.title}</div>
        {props.detail ? <div className="mt-0.5 truncate text-[13px] text-[var(--text-muted)]/80">{props.detail}</div> : null}
      </div>
      {props.aside}
    </CommandItem>
  );
}

const asideText = 'shrink-0 text-right text-[13px] text-[var(--text-muted)]/75';

export function SearchPalette(props: SearchPaletteProps) {
  const { open, onOpenChange } = props;
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  const results = useMemo(
    () =>
      open
        ? searchPalette({ actions: props.actions, projects: props.projects, threads: props.threads }, query)
        : { actions: [], projects: [], threads: [] },
    [open, props.actions, props.projects, props.threads, query]
  );

  // Close first: the callbacks move focus and switch views.
  const closeThen = (run: () => void) => () => {
    onOpenChange(false);
    run();
  };

  // Codex-style order: recent sessions lead, then actions and projects.
  const sections: PaletteSection[] = [
    {
      key: 'threads',
      heading: query ? 'Sessions' : 'Recent sessions',
      rows: results.threads.map((hit) => {
        const label = threadHitLabel(hit);
        return (
          <ResultRow
            key={hit.thread.id}
            value={`thread:${hit.thread.id}`}
            icon={MessageSquare}
            onSelect={closeThen(() => props.onPickThread(hit.thread.id))}
            title={
              <span className="flex items-baseline gap-3">
                <span className="min-w-0 flex-1 truncate">
                  {hit.source === 'number' ? <span className="mr-2 tabular-nums text-[var(--text-muted)]">#{hit.thread.number}</span> : null}
                  <Marked text={hit.thread.title || 'Untitled thread'} query={query} />
                </span>
                <span className={`w-20 truncate ${asideText}`}>{hit.thread.projectName}</span>
                <span className={`w-10 ${asideText}`}>{formatAge(hit.thread.updatedAt)}</span>
              </span>
            }
            detail={
              hit.excerpt || label ? (
                <span className="flex items-start gap-3">
                  {hit.excerpt ? (
                    <span className="min-w-0 flex-1 truncate leading-5 text-[var(--text-secondary)]/80">
                      <Marked text={hit.excerpt} query={query} />
                    </span>
                  ) : null}
                  {label ? <span className="shrink-0 text-[var(--text-muted)]/70">{label}</span> : null}
                </span>
              ) : null
            }
          />
        );
      }),
    },
    {
      key: 'actions',
      heading: 'Actions',
      rows: results.actions.map((action) => (
        <ResultRow
          key={action.id}
          value={`action:${action.id}`}
          icon={ACTION_ICON[action.id]}
          onSelect={closeThen(() => props.onPickAction(action.id))}
          title={action.label}
          aside={action.shortcut ? <CommandShortcut>{action.shortcut}</CommandShortcut> : null}
        />
      )),
    },
    {
      key: 'projects',
      heading: 'Projects',
      rows: results.projects.map((project) => (
        <ResultRow
          key={project.id}
          value={`project:${project.id}`}
          icon={FolderOpen}
          onSelect={closeThen(() => props.onPickProject(project.id))}
          title={<Marked text={project.name} query={query} />}
          detail={project.cwd}
          aside={
            <span className={asideText}>
              {project.sessionCount} {project.sessionCount === 1 ? 'thread' : 'threads'}
            </span>
          }
        />
      )),
    },
  ];

  return (
    <PaletteDialog
      open={open}
      onOpenChange={onOpenChange}
      label="Search"
      placeholder="Search sessions, projects and actions"
      query={query}
      onQueryChange={setQuery}
      sections={sections}
      emptyMessage="No matches."
    />
  );
}

type PaletteSection = { key: string; heading: string; rows: ReactNode[] };

export function PaletteDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  label: string;
  placeholder: string;
  query: string;
  onQueryChange: (query: string) => void;
  sections: PaletteSection[];
  emptyMessage: string;
}) {
  const { open, onOpenChange, label, placeholder, emptyMessage } = props;
  const sections = props.sections.filter((section) => section.rows.length > 0);
  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} label={label} description={placeholder}>
      <CommandInput
        value={props.query}
        onValueChange={props.onQueryChange}
        placeholder={placeholder}
        onKeyDown={(event) => {
          // Candidate navigation and confirmation belong to the input method.
          if (event.nativeEvent.isComposing || event.keyCode === 229) event.stopPropagation();
        }}
        startAddon={<Search className="h-4 w-4" />}
      />
      <CommandList>
        {sections.length === 0 ? (
          <CommandEmpty>
            <div className="flex flex-col items-center justify-center gap-2 py-6 text-center">
              <Search className="h-4 w-4 opacity-60" />
              <span>{emptyMessage}</span>
            </div>
          </CommandEmpty>
        ) : null}
        {sections.map((section, index) => (
          <Fragment key={section.key}>
            {index > 0 ? <CommandSeparator /> : null}
            <CommandGroup heading={section.heading}>{section.rows}</CommandGroup>
          </Fragment>
        ))}
      </CommandList>
      <CommandFooter>
        <span>↑↓ Move · ↵ Open</span>
        <span>esc Close</span>
      </CommandFooter>
    </CommandDialog>
  );
}
