import { useAppStore } from './useAppStore';
import { useDesignStore } from './useDesignStore';
import { usePageStore } from './usePageStore';

type AppView = Pick<ReturnType<typeof useAppStore.getState>, 'sidebarCollapsed' | 'reviewSidebarCollapsed' | 'showSettings' | 'activeWorkspace'>;
type DesignView = Pick<ReturnType<typeof useDesignStore.getState>, 'sectionSidebarOpen'>;
type PagesView = Pick<ReturnType<typeof usePageStore.getState>, 'sidebarOpen'>;

/**
 * Design, Automations and Pages are full pages of their own: the sidebar steps
 * aside for them. In Pages it holds the way to all pages and the latest ones.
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
 * Settings to close. A full-page section starts with it collapsed whatever
 * Home's saved state is. In Design and Automations opening it lasts for that
 * visit only. Pages is moved around in through the sidebar, so there it stays
 * as the person left it, from one visit to the next.
 */
export function sidebarShowsCollapsed(app: AppView, design: DesignView, pages: PagesView = usePageStore.getState()): boolean {
  if (app.showSettings) return false;
  if (app.activeWorkspace === 'prs') return app.reviewSidebarCollapsed;
  if (app.activeWorkspace === 'pages') return !pages.sidebarOpen;
  return inFullPageSection(app) ? !design.sectionSidebarOpen : app.sidebarCollapsed;
}

export function useSidebarCollapsed(): boolean {
  const sectionSidebarOpen = useDesignStore((s) => s.sectionSidebarOpen);
  const sidebarOpen = usePageStore((s) => s.sidebarOpen);
  return useAppStore((app) => sidebarShowsCollapsed(app, { sectionSidebarOpen }, { sidebarOpen }));
}

/** The title-bar button and the shortcut: in a full-page section this leaves the saved state alone. */
export function toggleSidebar(): void {
  const app = useAppStore.getState();
  const design = useDesignStore.getState();
  if (app.showSettings) return;
  if (app.activeWorkspace === 'prs') useAppStore.setState({ reviewSidebarCollapsed: !app.reviewSidebarCollapsed });
  else if (app.activeWorkspace === 'pages') usePageStore.getState().setSidebarOpen(!usePageStore.getState().sidebarOpen);
  else if (inFullPageSection(app)) design.setSectionSidebarOpen(!design.sectionSidebarOpen);
  else app.setSidebarCollapsed(!app.sidebarCollapsed);
}
