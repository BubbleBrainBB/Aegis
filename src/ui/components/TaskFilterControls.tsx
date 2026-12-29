import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Popover } from '@base-ui-components/react/popover';
import { Check, ChevronDown, Filter, Folder, Plus, Search, X } from './icons';
import { useBotStore } from '../store/useBotStore';
import { TaskOwnerMark } from './TaskBotAvatar';
import { useAppStore } from '../store/useAppStore';
import { useSidebarViewStore } from '../store/useSidebarViewStore';
import {
  getProjectLabel,
  listWorkspaceProjects,
  SIDEBAR_STATE_LABELS,
  SIDEBAR_STATE_ORDER,
  TASK_FILTERS,
  type SidebarSessionState,
  type TaskFilter,
} from '../utils/sidebar-view';
import { addProject, filterTasksByProject, removeTaskProjectFilter } from '../utils/project-actions';
import { TaskStateIcon } from './TaskStatusMenu';
import { ProjectChoice, ProjectFilterPanel, RECENT_PROJECTS } from './TaskProjectFilter';

export type TaskStateCounts = Record<SidebarSessionState, number>;

export type TaskFilterShortcutAction = 'open' | 'clear' | null;

/**
 * Classifies an unmodified `F` / `Shift+F` keypress for My Tasks filtering.
 * Returns null when typing in an editable element, during IME composition,
 * when modifier keys (Cmd/Ctrl/Alt) are held, or when a modal dialog is open.
 */
export function classifyTaskFilterShortcut(
  event: Pick<KeyboardEvent, 'key' | 'code' | 'shiftKey' | 'metaKey' | 'ctrlKey' | 'altKey' | 'isComposing'>,
  context: { isEditableTarget: boolean; hasModalDialog: boolean }
): TaskFilterShortcutAction {
  if (event.isComposing || event.key === 'Process') return null;
  if (event.metaKey || event.ctrlKey || event.altKey) return null;
  if (context.isEditableTarget || context.hasModalDialog) return null;
  const isF = event.code === 'KeyF' || event.key === 'f' || event.key === 'F';
  if (!isF) return null;
  return event.shiftKey ? 'clear' : 'open';
}

export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as HTMLElement).tagName !== 'string') return false;
  const el = target as HTMLElement;
  const tag = el.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  if (el.isContentEditable) return true;
  return Boolean(el.closest?.('[contenteditable="true"], [contenteditable=""]'));
}

export function clearTaskFilters() {
  useSidebarViewStore.setState({ taskFilter: 'all', botFilter: [] });
  filterTasksByProject(null);
}

/**
 * Unified Filter popover content: top search bar matching states, bots and
 * projects, quick-pick State pills with live counts, and the full Project list
 * (preserving `+ Add project`, recent-5 fold, keyboard navigation, and hover
 * management actions).
 */
const MORE_PROJECTS = Symbol('more-projects');
type UnifiedChoice =
  | { kind: 'bot'; id: string | null }
  | { kind: 'state'; id: SidebarSessionState }
  | { kind: 'project'; path: string | null }
  | { kind: 'more' };

function choiceKey(choice: UnifiedChoice): string {
  if (choice.kind === 'bot') return choice.id === null ? 'no-bot' : `bot:${choice.id}`;
  if (choice.kind === 'state') return `state:${choice.id}`;
  if (choice.kind === 'more') return '__more__';
  return `project:${choice.path ?? ''}`;
}

function UnifiedFilterPopoverContent({
  inputRef,
  stateCounts,
  allStateCount,
  onClose,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  stateCounts: TaskStateCounts;
  allStateCount: number;
  onClose: () => void;
}) {
  const bots = useBotStore((state) => state.bots);
  const botFilter = useSidebarViewStore((state) => state.botFilter);
  const toggleBotFilter = useSidebarViewStore((state) => state.toggleBotFilter);
  const taskFilter = useSidebarViewStore((state) => state.taskFilter);
  const setTaskFilter = useSidebarViewStore((state) => state.setTaskFilter);
  const project = useSidebarViewStore((state) => state.project);
  const sessions = useAppStore((state) => state.sessions);
  const projectCwd = useAppStore((state) => state.projectCwd);

  const [query, setQuery] = useState('');
  const [heldKey, setHeldKey] = useState<string | undefined>(undefined);
  const [expanded, setExpanded] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const reveal = useRef(false);

  const projects = useMemo(
    () => listWorkspaceProjects(Object.values(sessions), project ?? projectCwd),
    [sessions, project, projectCwd]
  );

  const needle = query.trim().toLowerCase();
  const matchedStates = needle
    ? SIDEBAR_STATE_ORDER.filter((id) => SIDEBAR_STATE_LABELS[id].toLowerCase().includes(needle))
    : SIDEBAR_STATE_ORDER;
  const matchedBots = useMemo(() => [...bots.slice().sort((a, b) => a.name.localeCompare(b.name)), null]
    .filter((bot) => (bot?.name ?? 'No Bot').toLowerCase().includes(needle)), [bots, needle]);
  const matchedProjects = needle
    ? projects.filter((path) => getProjectLabel(path).toLowerCase().includes(needle))
    : projects;

  const recentProjects = projects.filter((path, index) => index < RECENT_PROJECTS || path === project);
  const foldedCount = projects.length - recentProjects.length;
  const shouldFold = !needle && !expanded && foldedCount > 1;
  const projectEntries: Array<string | null | typeof MORE_PROJECTS> = needle
    ? matchedProjects
    : shouldFold
      ? [null, ...recentProjects, MORE_PROJECTS]
      : [null, ...projects];

  const keyboardChoices: UnifiedChoice[] = useMemo(() => {
    const list: UnifiedChoice[] = [];
    if (needle) {
      for (const id of matchedStates) list.push({ kind: 'state', id });
    }
    for (const bot of matchedBots) list.push({ kind: 'bot', id: bot?.id ?? null });
    for (const entry of projectEntries) {
      if (entry === MORE_PROJECTS) list.push({ kind: 'more' });
      else list.push({ kind: 'project', path: entry });
    }
    return list;
  }, [needle, matchedStates, matchedBots, projectEntries]);

  const highlight = Math.max(
    heldKey === undefined ? (needle || bots.length ? 0 : matchedBots.length) : keyboardChoices.findIndex((entry) => choiceKey(entry) === heldKey),
    0
  );
  const highlightedKey = keyboardChoices[highlight] ? choiceKey(keyboardChoices[highlight]) : undefined;

  const pickChoice = (choice: UnifiedChoice) => {
    if (choice.kind === 'bot') {
      toggleBotFilter(choice.id);
      return;
    }
    if (choice.kind === 'more') {
      const firstHidden = projects.find((path) => !recentProjects.includes(path));
      setHeldKey(firstHidden ? `project:${firstHidden}` : undefined);
      setExpanded(true);
      return;
    }
    if (choice.kind === 'state') {
      setTaskFilter(choice.id);
      onClose();
      return;
    }
    filterTasksByProject(choice.path);
    onClose();
  };

  useEffect(() => {
    if (!reveal.current) return;
    reveal.current = false;
    listRef.current?.querySelector('[data-highlighted]')?.scrollIntoView({ block: 'nearest' });
  }, [highlight, expanded]);

  return (
    <>
      <div className="flex h-9 flex-shrink-0 items-center gap-2 border-b border-[var(--border)] pl-3 pr-1.5 text-[var(--text-muted)]">
        <Search className="h-3.5 w-3.5 flex-shrink-0" />
        <input
          ref={inputRef}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setHeldKey(undefined);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && keyboardChoices.length) {
              event.preventDefault();
              const step = event.key === 'ArrowDown' ? 1 : -1;
              reveal.current = true;
              const next = keyboardChoices[(highlight + step + keyboardChoices.length) % keyboardChoices.length];
              setHeldKey(choiceKey(next));
            } else if (event.key === 'Enter' && keyboardChoices.length) {
              event.preventDefault();
              reveal.current = true;
              pickChoice(keyboardChoices[highlight]);
            }
          }}
          placeholder="Filter state, bot or project…"
          aria-label="Filter state, bot or project"
          className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
        />
        {!needle ? (
          <kbd
            aria-hidden="true"
            className="rounded border border-[var(--border)] bg-[var(--bg-primary)] px-1 font-mono text-[10.5px] leading-[16px] text-[var(--text-muted)]"
          >
            F
          </kbd>
        ) : null}
        <button
          type="button"
          onClick={() => {
            onClose();
            void addProject();
          }}
          className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]"
          aria-label="Add project…"
          title="Add project…"
          data-project-add
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>

      {!needle ? (
        <div className="border-b border-[var(--border)] px-3 py-2.5" data-filter-state-section>
          <div className="mb-2 flex items-center justify-between text-[12px] text-[var(--text-muted)]">
            <span>State</span>
            <span className="tabular-nums">{allStateCount}</span>
          </div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by state">
            {TASK_FILTERS.map((entry) => {
              const active = taskFilter === entry.id;
              const count = entry.id === 'all' ? allStateCount : stateCounts[entry.id];
              return (
                <button
                  key={entry.id}
                  type="button"
                  aria-pressed={active}
                  data-filter-state-option={entry.id}
                  onClick={() => {
                    setTaskFilter(entry.id);
                    onClose();
                  }}
                  className={`inline-flex h-[26px] items-center gap-1.5 rounded-full border px-2.5 text-[12px] transition-colors duration-150 ${
                    active
                      ? 'border-transparent bg-[var(--sidebar-item-active)] font-medium text-[var(--text-primary)]'
                      : 'border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {entry.id !== 'all' ? <TaskStateIcon state={entry.id} failed={false} /> : null}
                  <span>{entry.label}</span>
                  {entry.id !== 'all' ? (
                    <span className="text-[11px] tabular-nums text-[var(--text-muted)]">{count}</span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      <div
        ref={listRef}
        className="sidebar-scrollbar flex max-h-[320px] flex-col gap-px overflow-y-auto p-1.5"
        role="listbox"
        aria-multiselectable="true"
        aria-label="Filter options"
      >
        {needle && matchedStates.length > 0 ? (
          <div className="mb-1 flex flex-col gap-px">
            <div className="px-2 py-1 text-[11.5px] font-medium text-[var(--text-muted)]">State</div>
            {matchedStates.map((id) => {
              const key = `state:${id}`;
              const highlighted = highlightedKey === key;
              const selected = taskFilter === id;
              return (
                <div
                  key={key}
                  role="option"
                  aria-selected={selected}
                  data-filter-state-option={id}
                  data-highlighted={highlighted ? '' : undefined}
                  onMouseEnter={() => setHeldKey(key)}
                  onClick={() => pickChoice({ kind: 'state', id })}
                  className={`flex h-7 flex-shrink-0 cursor-pointer items-center gap-2 rounded-md px-2 text-[13px] text-[var(--text-primary)] ${
                    highlighted ? 'bg-[var(--sidebar-item-hover)]' : ''
                  }`}
                >
                  <TaskStateIcon state={id} failed={false} />
                  <span className="min-w-0 flex-1 truncate">{SIDEBAR_STATE_LABELS[id]}</span>
                  <span className="text-[12px] tabular-nums text-[var(--text-muted)]">{stateCounts[id]}</span>
                  {selected ? <Check className="h-3.5 w-3.5 flex-shrink-0" /> : null}
                </div>
              );
            })}
          </div>
        ) : null}

        {matchedBots.length > 0 && (
          <div role="group" aria-label="Filter by bot" className="mb-1 flex shrink-0 flex-col gap-px">
            <div className="px-2 py-1 text-[11.5px] font-medium text-[var(--text-muted)]">Bot</div>
            {matchedBots.map((bot) => {
              const id = bot?.id ?? null;
              const choice = { kind: 'bot' as const, id };
              const key = choiceKey(choice);
              const selected = botFilter.includes(id);
              const highlighted = highlightedKey === key;
              return (
                <div
                  key={key}
                  role="option"
                  aria-selected={selected}
                  data-filter-bot-option={id ?? ''}
                  data-highlighted={highlighted ? '' : undefined}
                  onMouseEnter={() => setHeldKey(key)}
                  onClick={() => pickChoice(choice)}
                  className={`flex h-7 cursor-pointer items-center gap-2 rounded-md px-2 text-[13px] text-[var(--text-primary)] ${highlighted ? 'bg-[var(--sidebar-item-hover)]' : ''}`}
                >
                  <TaskOwnerMark bot={bot} />
                  <span className="min-w-0 flex-1 truncate" title={bot?.name}>{bot?.name ?? 'No Bot'}</span>
                  <span className={`flex size-3.5 shrink-0 items-center justify-center rounded border ${selected ? 'border-transparent bg-[var(--text-primary)] text-[var(--bg-primary)]' : 'border-[var(--border)]'}`}>
                    {selected && <Check className="size-3" />}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {projectEntries.length > 0 ? (
          <>
            <div className="px-2 py-1 text-[11.5px] font-medium text-[var(--text-muted)]">Project</div>
            {projectEntries.map((entry) =>
              entry === MORE_PROJECTS ? (
                <div
                  key="__more__"
                  role="option"
                  aria-selected={false}
                  data-project-more
                  data-highlighted={highlightedKey === '__more__' ? '' : undefined}
                  onMouseEnter={() => setHeldKey('__more__')}
                  onClick={() => pickChoice({ kind: 'more' })}
                  className={`flex h-7 flex-shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 text-[13px] text-[var(--text-muted)] ${
                    highlightedKey === '__more__' ? 'bg-[var(--sidebar-item-hover)]' : ''
                  }`}
                >
                  <span>{foldedCount} more</span>
                  <ChevronDown className="h-3.5 w-3.5" />
                </div>
              ) : (
                <ProjectChoice
                  key={entry ?? '__all__'}
                  path={entry}
                  selected={entry === project}
                  highlighted={highlightedKey === `project:${entry ?? ''}`}
                  onHover={() => setHeldKey(`project:${entry ?? ''}`)}
                  onPick={() => pickChoice({ kind: 'project', path: entry })}
                  onLeave={onClose}
                  showFolderIcon
                />
              )
            )}
          </>
        ) : null}

        {needle && matchedStates.length === 0 && matchedBots.length === 0 && matchedProjects.length === 0 ? (
          <div className="px-2 py-1.5 text-[13px] text-[var(--text-muted)]">No matching states, bots or projects</div>
        ) : null}
      </div>
    </>
  );
}

/**
 * Pure-icon Filter trigger button placed in My Tasks' title bar alongside Display
 * options (2b). Stays visually calm when the active filter strip is visible below.
 */
export function TaskFilterTrigger({
  open,
  onOpenChange,
  stateCounts,
  allStateCount,
  activeFilterCount,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  stateCounts: TaskStateCounts;
  allStateCount: number;
  activeFilterCount: number;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const ariaLabel = activeFilterCount > 0 ? `Filter tasks (${activeFilterCount} active)` : 'Filter tasks';
  const tooltip = activeFilterCount > 0 ? 'Filter · F (Shift+F to clear)' : 'Filter · F';

  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger
        className="no-drag select-none inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--border)] bg-transparent text-[var(--text-secondary)] transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)] active:scale-95 data-[popup-open]:bg-[var(--sidebar-item-active)] data-[popup-open]:text-[var(--text-primary)]"
        aria-label={ariaLabel}
        title={tooltip}
        data-task-filter-trigger
      >
        <Filter className="h-[15px] w-[15px]" strokeWidth={1.5} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={6} collisionPadding={8} className="z-[9998]">
          <Popover.Popup
            aria-label="Filter tasks"
            initialFocus={inputRef}
            className="popover-surface flex max-h-[var(--available-height)] w-[316px] max-w-[calc(100vw-16px)] flex-col text-left"
            data-task-filter-menu
            data-task-project-menu
          >
            {open ? (
              <UnifiedFilterPopoverContent
                inputRef={inputRef}
                stateCounts={stateCounts}
                allStateCount={allStateCount}
                onClose={() => onOpenChange(false)}
              />
            ) : null}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/**
 * In-place State picker anchored directly under the active State pill.
 */
function InPlaceStateChip({
  state,
  stateCounts,
  allStateCount,
  onChangeState,
  onRemove,
}: {
  state: SidebarSessionState;
  stateCounts: TaskStateCounts;
  allStateCount: number;
  onChangeState: (next: TaskFilter) => void;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div
      className="inline-flex h-[26px] max-w-full flex-shrink-0 items-center rounded-full bg-[var(--sidebar-item-active)] text-[12px]"
      data-active-filter="state"
    >
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger
          className="no-drag inline-flex h-full min-w-0 items-center gap-1.5 rounded-full pl-2 pr-1.5 text-[var(--text-primary)] transition-colors duration-150 hover:bg-[color-mix(in_srgb,var(--text-primary)_4%,transparent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/40 data-[popup-open]:bg-[var(--accent-light)] data-[popup-open]:text-[var(--accent)]"
          aria-label={`State: ${SIDEBAR_STATE_LABELS[state]}`}
          title="Change state filter"
          data-filter-edit="state"
        >
          <TaskStateIcon state={state} failed={false} />
          <span className="truncate whitespace-nowrap font-medium">{SIDEBAR_STATE_LABELS[state]}</span>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner side="bottom" align="start" sideOffset={6} collisionPadding={8} className="z-[9998]">
            <Popover.Popup
              aria-label="Change state filter"
              className="popover-surface flex w-[236px] flex-col text-left"
              data-task-state-picker
            >
              <div className="flex h-8 items-center justify-between border-b border-[var(--border)] px-3 text-[12px] text-[var(--text-muted)]">
                <span>State</span>
                <span className="tabular-nums">{allStateCount}</span>
              </div>
              <div className="flex flex-col gap-px p-1.5" role="listbox" aria-label="Task states">
                {TASK_FILTERS.map((entry) => {
                  const selected = entry.id === state;
                  const count = entry.id === 'all' ? allStateCount : stateCounts[entry.id];
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      data-state-picker-option={entry.id}
                      onClick={() => {
                        onChangeState(entry.id);
                        setOpen(false);
                      }}
                      className={`flex h-7 items-center gap-2 rounded-md px-2 text-left text-[13px] text-[var(--text-primary)] transition-colors duration-150 hover:bg-[var(--sidebar-item-hover)] ${
                        selected ? 'bg-[var(--sidebar-item-hover)] font-medium' : ''
                      }`}
                    >
                      {entry.id !== 'all' ? (
                        <TaskStateIcon state={entry.id} failed={false} />
                      ) : (
                        <span className="w-4 flex-shrink-0" aria-hidden="true" />
                      )}
                      <span className="min-w-0 flex-1 truncate">{entry.id === 'all' ? 'All states' : entry.label}</span>
                      <span className="text-[12px] tabular-nums text-[var(--text-muted)]">{count}</span>
                      {selected ? <Check className="h-3.5 w-3.5 flex-shrink-0" /> : null}
                    </button>
                  );
                })}
              </div>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      <button
        type="button"
        onClick={onRemove}
        className="no-drag mr-0.5 inline-flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors duration-150 hover:bg-[color-mix(in_srgb,var(--text-primary)_8%,transparent)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/40"
        aria-label="Remove state filter"
        title="Remove state filter"
        data-filter-remove="state"
      >
        <X className="h-3 w-3" />
      </button>
    </div>
  );
}

/**
 * Project filter pill inside the conditional filter row.
 * - Selected pill: soft-fill rounded pill; clicking opens the in-place Project picker.
 * - Unselected pill: borderless ghost pill kept in original order; clicking switches
 *   directly back to that project without opening a menu.
 */
function InPlaceProjectChip({
  project,
  selected,
  onSelect,
  onRemove,
}: {
  project: string;
  selected: boolean;
  onSelect: () => void;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const label = getProjectLabel(project);

  useEffect(() => {
    if (!selected && open) setOpen(false);
  }, [selected, open]);

  return (
    <div
      className={`group inline-flex h-[26px] max-w-full flex-shrink-0 items-center rounded-full text-[12px] transition-colors duration-150 ${
        selected
          ? 'bg-[var(--sidebar-item-active)]'
          : 'bg-transparent hover:bg-[var(--sidebar-item-hover)]'
      }`}
      data-active-filter={selected ? 'project' : undefined}
      data-filter-project-tab={project}
      data-selected={selected ? 'true' : 'false'}
    >
      {selected ? (
        <Popover.Root open={open} onOpenChange={setOpen}>
          <Popover.Trigger
            className="no-drag inline-flex h-full min-w-0 max-w-[240px] items-center gap-1.5 rounded-full pl-2 pr-1.5 text-[var(--text-primary)] transition-colors duration-150 hover:bg-[color-mix(in_srgb,var(--text-primary)_4%,transparent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/40 data-[popup-open]:bg-[var(--accent-light)] data-[popup-open]:text-[var(--accent)]"
            aria-label={`Project: ${label}`}
            aria-pressed={true}
            title={project}
            data-filter-edit="project"
            data-task-project-filter
          >
            <Folder className="h-3 w-3 flex-shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
            <span className="min-w-0 truncate font-medium">{label}</span>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Positioner side="bottom" align="start" sideOffset={6} collisionPadding={8} className="z-[9998]">
              <Popover.Popup
                aria-label="Projects"
                initialFocus={inputRef}
                className="popover-surface flex w-[300px] flex-col text-left"
                data-task-project-menu
              >
                {open ? <ProjectFilterPanel inputRef={inputRef} onClose={() => setOpen(false)} /> : null}
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      ) : (
        <button
          type="button"
          onClick={onSelect}
          className="no-drag inline-flex h-full min-w-0 max-w-[240px] items-center gap-1.5 rounded-full pl-2 pr-1.5 text-[var(--text-secondary)] transition-colors duration-150 group-hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/40"
          aria-label={`Project: ${label}`}
          aria-pressed={false}
          title={`Switch to ${label}`}
          data-filter-switch="project"
        >
          <Folder className="h-3 w-3 flex-shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
          <span className="min-w-0 truncate font-normal">{label}</span>
        </button>
      )}
      <button
        type="button"
        onClick={onRemove}
        className="no-drag mr-0.5 inline-flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors duration-150 hover:bg-[color-mix(in_srgb,var(--text-primary)_8%,transparent)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/40"
        aria-label={`Remove project filter: ${label}`}
        title={`Remove ${label}`}
        data-filter-remove="project"
      >
        <X className="h-3 w-3" />
      </button>
    </div>
  );
}

/**
 * Conditional active filter row mounted ONLY while at least one filter (State
 * or Project) is active. Uses borderless soft-fill rounded pills (Linear style)
 * directly on the sheet surface, with single-select project tabs that preserve
 * order, in-place editing, an independent `+` button following the pills, and
 * `Clear all`.
 */
export function TaskActiveFilterBar({
  taskFilter: taskFilterProp,
  project: projectProp,
  projectTabs: projectTabsProp,
  inlineAddOpen,
  onInlineAddOpenChange,
  stateCounts,
  allStateCount,
  onClearAll,
}: {
  taskFilter?: TaskFilter;
  project?: string | null;
  projectTabs?: string[];
  inlineAddOpen: boolean;
  onInlineAddOpenChange: (open: boolean) => void;
  stateCounts: TaskStateCounts;
  allStateCount: number;
  onClearAll: () => void;
}) {
  const bots = useBotStore((state) => state.bots);
  const botFilter = useSidebarViewStore((state) => state.botFilter);
  const toggleBotFilter = useSidebarViewStore((state) => state.toggleBotFilter);
  const storeTaskFilter = useSidebarViewStore((state) => state.taskFilter);
  const setTaskFilter = useSidebarViewStore((state) => state.setTaskFilter);
  const storeProject = useSidebarViewStore((state) => state.project);
  const storeProjectTabs = useSidebarViewStore((state) => state.projectTabs);
  const taskFilter = taskFilterProp ?? storeTaskFilter;
  const project = projectProp !== undefined ? projectProp : storeProject;
  const rawProjectTabs = projectTabsProp !== undefined ? projectTabsProp : storeProjectTabs;
  const effectiveProjectTabs =
    project && !rawProjectTabs.includes(project) ? [...rawProjectTabs, project] : rawProjectTabs;
  const inlineInputRef = useRef<HTMLInputElement>(null);

  const hasState = taskFilter !== 'all';
  if (!hasState && !botFilter.length && effectiveProjectTabs.length === 0 && !inlineAddOpen) return null;

  return (
    <div
      className="flex min-h-9 flex-shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1.5 px-3 pt-2 pb-1"
      data-task-filter-bar
    >
      <div className="sidebar-scrollbar flex max-h-28 min-w-0 flex-1 flex-wrap items-center gap-1.5 overflow-y-auto">
        {hasState ? (
          <InPlaceStateChip
            state={taskFilter}
            stateCounts={stateCounts}
            allStateCount={allStateCount}
            onChangeState={setTaskFilter}
            onRemove={() => setTaskFilter('all')}
          />
        ) : null}

        {botFilter.map((id) => {
          const bot = bots.find((item) => item.id === id);
          const name = id === null ? 'No Bot' : bot?.name ?? 'Unavailable bot';
          return (
            <button
              type="button"
              key={choiceKey({ kind: 'bot', id })}
              data-filter-bot-chip={id ?? ''}
              aria-label={`Remove bot filter: ${name}`}
              title={name}
              onClick={() => toggleBotFilter(id)}
              className="inline-flex h-[26px] max-w-full items-center gap-1.5 rounded-full border border-[var(--border)] px-2 text-[12px] text-[var(--text-primary)] hover:bg-[var(--sidebar-item-hover)]"
            >
              <TaskOwnerMark bot={bot} />
              <span className="truncate">{name}</span>
              <X className="size-3 shrink-0 text-[var(--text-muted)]" />
            </button>
          );
        })}
        {effectiveProjectTabs.map((tabPath) => (
          <InPlaceProjectChip
            key={tabPath}
            project={tabPath}
            selected={tabPath === project}
            onSelect={() => filterTasksByProject(tabPath)}
            onRemove={() => removeTaskProjectFilter(tabPath)}
          />
        ))}

        <Popover.Root open={inlineAddOpen} onOpenChange={onInlineAddOpenChange}>
          <Popover.Trigger
            className="no-drag inline-flex h-[26px] w-[26px] flex-shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors duration-150 hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/40 data-[popup-open]:bg-[var(--sidebar-item-active)] data-[popup-open]:text-[var(--text-primary)]"
            aria-label="Add filter"
            title="Add filter · F"
            data-task-filter-add
          >
            <Plus className="h-3.5 w-3.5" />
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Positioner side="bottom" align="start" sideOffset={6} collisionPadding={8} className="z-[9998]">
              <Popover.Popup
                aria-label="Add filter"
                initialFocus={inlineInputRef}
                className="popover-surface flex max-h-[var(--available-height)] w-[316px] max-w-[calc(100vw-16px)] flex-col text-left"
                data-task-filter-menu
                data-task-project-menu
              >
                {inlineAddOpen ? (
                  <UnifiedFilterPopoverContent
                    inputRef={inlineInputRef}
                    stateCounts={stateCounts}
                    allStateCount={allStateCount}
                    onClose={() => onInlineAddOpenChange(false)}
                  />
                ) : null}
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      </div>

      <button
        type="button"
        onClick={onClearAll}
        className="no-drag inline-flex h-[26px] flex-shrink-0 items-center rounded-full px-2 text-[12px] font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/40"
        title="Clear all filters"
        data-task-filter-clear
      >
        Clear all
      </button>
    </div>
  );
}
