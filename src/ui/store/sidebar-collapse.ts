import { useAppStore } from './useAppStore';
import { useDesignStore } from './useDesignStore';

type AppView = Pick<ReturnType<typeof useAppStore.getState>, 'sidebarCollapsed' | 'reviewSidebarCollapsed' | 'showSettings' | 'activeWorkspace'>;
type DesignView = Pick<ReturnType<typeof useDesignStore.getState>, 'sectionSidebarOpen'>;

/**
 * Design, Automations and Pages are full pages of their own: the sidebar steps
 * aside for them. In Pages it holds the page tree, one click away.
 */
export function isFullPageSection(workspace: AppView['activeWorkspace']): boolean {
  return workspace === 'design' || workspace === 'automations' || workspace === 'pages';
}

function inFullPageSection(app: AppView): boolean {
  return isFullPageSection(app.activeWorkspace);
}

/**
 * Whether the sidebar shows collapsed. Settings keeps it open, as Codex does:
 * its nav lives there, so the toggle goes away and the saved state waits for
 * Settings to close. A full-page section (Design, Automations) starts with it
 * collapsed whatever the saved state is, and opening it there lasts for that
 * visit only.
 */
export function sidebarShowsCollapsed(app: AppView, design: DesignView): boolean {
  if (app.showSettings) return false;
  if (app.activeWorkspace === 'prs') return app.reviewSidebarCollapsed;
  return inFullPageSection(app) ? !design.sectionSidebarOpen : app.sidebarCollapsed;
}

export function useSidebarCollapsed(): boolean {
  const sectionSidebarOpen = useDesignStore((s) => s.sectionSidebarOpen);
  return useAppStore((app) => sidebarShowsCollapsed(app, { sectionSidebarOpen }));
}

/** The title-bar button and the shortcut: in a full-page section this leaves the saved state alone. */
export function toggleSidebar(): void {
  const app = useAppStore.getState();
  const design = useDesignStore.getState();
  if (app.showSettings) return;
  if (app.activeWorkspace === 'prs') useAppStore.setState({ reviewSidebarCollapsed: !app.reviewSidebarCollapsed });
  else if (inFullPageSection(app)) design.setSectionSidebarOpen(!design.sectionSidebarOpen);
  else app.setSidebarCollapsed(!app.sidebarCollapsed);
}
