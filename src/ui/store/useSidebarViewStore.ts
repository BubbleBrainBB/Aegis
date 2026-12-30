import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { rendererStateStorage } from '../utils/renderer-state-storage';
import {
  DEFAULT_SIDEBAR_VIEW,
  SIDEBAR_ACTIVITY_LABELS,
  SIDEBAR_GROUP_LABELS,
  SIDEBAR_SORT_LABELS,
  SIDEBAR_STATUS_LABELS,
  TASK_PROPERTY_LABELS,
  type SidebarGroupBy,
  type SidebarViewOptions,
  type TaskFilter,
  type TaskProperty,
} from '../utils/sidebar-view';

interface SidebarViewStore extends SidebarViewOptions {
  /** Grouping to return to when the state-view shortcut is pressed again. */
  previousGroupBy: SidebarGroupBy;
  /**
   * Which groups are folded. Kept here so a fold outlives leaving the page. Not persisted.
   */
  collapsedGroups: ReadonlySet<string>;
  toggleGroupCollapsed: (key: string) => void;
  /**
   * Waits the user folded a conversation over (see subSessionWaitMark): only a
   * new one unfolds it again. Not persisted.
   */
  dismissedWaits: ReadonlySet<string>;
  foldSubSessions: (key: string, waits: readonly string[]) => void;
  /** Which state the page lists. Not persisted: a restart starts from everything. */
  taskFilter: TaskFilter;
  /** Like the state filter, temporary. Empty means all owners, null means No Bot. */
  botFilter: (string | null)[];
  toggleBotFilter: (id: string | null) => void;
  setTaskFilter: (filter: TaskFilter) => void;
  /**
   * Ordered list of project filter pills currently open on My Tasks (single-select;
   * `project` holds the active one). Not persisted beyond seeding from `project`.
   */
  projectTabs: string[];
  selectProjectTab: (path: string | null) => void;
  removeProjectTab: (path: string) => void;
  clearProjectTabs: () => void;
  setOption: <K extends keyof SidebarViewOptions>(key: K, value: SidebarViewOptions[K]) => void;
  /**
   * Whether the sidebar's Active section is folded to its heading. Persisted,
   * like the Bots section's fold, and left alone by reset (it is not a My Tasks view option).
   */
  activeSectionCollapsed: boolean;
  toggleActiveSectionCollapsed: () => void;
  /** Whether Active shows every task, not only the newest few. Not persisted: a restart shows the newest again. */
  activeAllShown: boolean;
  toggleActiveAllShown: () => void;
  toggleStateView: () => void;
  reset: () => void;
}

function withToggled(keys: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(keys);
  if (!next.delete(key)) next.add(key);
  return next;
}

function pickValid<T extends string>(value: unknown, labels: Record<T, string>, fallback: T): T {
  return typeof value === 'string' && value in labels ? (value as T) : fallback;
}

export const useSidebarViewStore = create<SidebarViewStore>()(
  persist(
    (set) => ({
      ...DEFAULT_SIDEBAR_VIEW,
      previousGroupBy: 'none',
      collapsedGroups: new Set<string>(),
      toggleGroupCollapsed: (key) =>
        set((state) => ({ collapsedGroups: withToggled(state.collapsedGroups, key) })),
      dismissedWaits: new Set<string>(),
      foldSubSessions: (key, waits) =>
        set((state) => ({
          collapsedGroups: new Set(state.collapsedGroups).add(key),
          dismissedWaits: new Set([...state.dismissedWaits, ...waits]),
        })),
      taskFilter: 'all',
      botFilter: [],
      toggleBotFilter: (id) =>
        set(({ botFilter }) => ({
          botFilter: botFilter.includes(id) ? botFilter.filter((key) => key !== id) : [...botFilter, id],
        })),
      setTaskFilter: (taskFilter) => set({ taskFilter }),
      projectTabs: [],
      selectProjectTab: (path) =>
        set((state) => {
          if (!path) return { project: null, projectTabs: [] };
          const baseTabs =
            state.project && !state.projectTabs.includes(state.project)
              ? [...state.projectTabs, state.project]
              : state.projectTabs;
          const nextTabs = baseTabs.includes(path) ? baseTabs : [...baseTabs, path];
          return { project: path, projectTabs: nextTabs };
        }),
      removeProjectTab: (path) =>
        set((state) => {
          const baseTabs =
            state.project && !state.projectTabs.includes(state.project)
              ? [...state.projectTabs, state.project]
              : state.projectTabs;
          const index = baseTabs.indexOf(path);
          if (index === -1) {
            return state.project === path ? { project: null, projectTabs: baseTabs } : {};
          }
          const nextTabs = baseTabs.filter((item) => item !== path);
          if (state.project !== path) {
            return { projectTabs: nextTabs };
          }
          const fallback = nextTabs.length > 0 ? nextTabs[Math.max(0, index - 1)] : null;
          return { project: fallback, projectTabs: nextTabs };
        }),
      clearProjectTabs: () => set({ project: null, projectTabs: [] }),
      setOption: (key, value) =>
        set((state) => {
          if (key === 'project') {
            const nextProject = value as string | null;
            if (!nextProject) return { project: null, projectTabs: [] };
            const baseTabs =
              state.project && !state.projectTabs.includes(state.project)
                ? [...state.projectTabs, state.project]
                : state.projectTabs;
            const nextTabs = baseTabs.includes(nextProject) ? baseTabs : [...baseTabs, nextProject];
            return { project: nextProject, projectTabs: nextTabs };
          }
          return { [key]: value } as Partial<SidebarViewStore>;
        }),
      activeSectionCollapsed: false,
      toggleActiveSectionCollapsed: () =>
        set((state) => ({ activeSectionCollapsed: !state.activeSectionCollapsed })),
      activeAllShown: false,
      toggleActiveAllShown: () => set((state) => ({ activeAllShown: !state.activeAllShown })),
      toggleStateView: () =>
        set((state) =>
          state.groupBy === 'state'
            ? { groupBy: state.previousGroupBy === 'state' ? 'none' : state.previousGroupBy }
            : { groupBy: 'state', previousGroupBy: state.groupBy }
        ),
      reset: () => set((state) => ({ ...DEFAULT_SIDEBAR_VIEW, project: state.project })),
    }),
    {
      name: 'cowork-sidebar-view',
      storage: createJSONStorage(() => rendererStateStorage),
      version: 3,
      // Version 2 made Group by State the default. Version 3 moved the list to a
      // page with its own state filter, so the old defaults make way for the flat list once.
      migrate: (persisted, version) => {
        const saved = (persisted ?? {}) as Partial<SidebarViewStore>;
        if (version >= 3) return saved;
        return {
          ...saved,
          groupBy: !saved.groupBy || saved.groupBy === 'state' || (version < 2 && saved.groupBy === 'project') ? 'none' as const : saved.groupBy,
          sortBy: !saved.sortBy || saved.sortBy === 'updated' ? 'state' as const : saved.sortBy,
        };
      },
      partialize: ({ layout, status, project, activity, groupBy, subGroupBy, sortBy, showSubSessions, showEmptyGroups, properties, previousGroupBy, activeSectionCollapsed }) => ({
        layout, status, project, activity, groupBy, subGroupBy, sortBy, showSubSessions, showEmptyGroups, properties, previousGroupBy, activeSectionCollapsed,
      }),
      merge: (persisted, current) => {
        const saved = (persisted ?? {}) as Partial<SidebarViewStore> & { showPullRequests?: unknown };
        const properties = Array.isArray(saved.properties)
          ? saved.properties.filter((property): property is TaskProperty => typeof property === 'string' && property in TASK_PROPERTY_LABELS)
          : saved.showPullRequests === false
            ? current.properties.filter((property) => property !== 'pull-requests')
            : current.properties;
        const restoredProject = typeof saved.project === 'string' && saved.project ? saved.project : null;
        return {
          ...current,
          layout: saved.layout === 'board' ? 'board' : 'list',
          status: pickValid(saved.status, SIDEBAR_STATUS_LABELS, current.status),
          project: restoredProject,
          projectTabs: restoredProject ? [restoredProject] : [],
          activity: pickValid(saved.activity, SIDEBAR_ACTIVITY_LABELS, current.activity),
          groupBy: pickValid(saved.groupBy, SIDEBAR_GROUP_LABELS, current.groupBy),
          subGroupBy: pickValid(saved.subGroupBy, SIDEBAR_GROUP_LABELS, current.subGroupBy),
          previousGroupBy: pickValid(saved.previousGroupBy, SIDEBAR_GROUP_LABELS, current.previousGroupBy),
          sortBy: pickValid(saved.sortBy, SIDEBAR_SORT_LABELS, current.sortBy),
          showSubSessions: typeof saved.showSubSessions === 'boolean' ? saved.showSubSessions : current.showSubSessions,
          showEmptyGroups: typeof saved.showEmptyGroups === 'boolean' ? saved.showEmptyGroups : current.showEmptyGroups,
          properties,
          activeSectionCollapsed: typeof saved.activeSectionCollapsed === 'boolean' ? saved.activeSectionCollapsed : current.activeSectionCollapsed,
        };
      },
    }
  )
);

export function useSidebarViewOptions(): SidebarViewOptions {
  const layout = useSidebarViewStore((s) => s.layout);
  const status = useSidebarViewStore((s) => s.status);
  const project = useSidebarViewStore((s) => s.project);
  const activity = useSidebarViewStore((s) => s.activity);
  const groupBy = useSidebarViewStore((s) => s.groupBy);
  const subGroupBy = useSidebarViewStore((s) => s.subGroupBy);
  const sortBy = useSidebarViewStore((s) => s.sortBy);
  const showSubSessions = useSidebarViewStore((s) => s.showSubSessions);
  const showEmptyGroups = useSidebarViewStore((s) => s.showEmptyGroups);
  const properties = useSidebarViewStore((s) => s.properties);
  return { layout, status, project, activity, groupBy, subGroupBy, sortBy, showSubSessions, showEmptyGroups, properties };
}
