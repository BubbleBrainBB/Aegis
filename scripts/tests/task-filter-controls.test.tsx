// Lightweight verification for My Tasks 2b filter controls: pure-icon title-bar
// Filter + Display triggers, conditional active filter bar, in-place chip triggers,
// inline `+`, `matched / total` group ratios, top-only filter controls,
// zero-match empty state, and `F` / `Shift+F` keyboard shortcut classification.
import assert from 'node:assert/strict';
import Module from 'node:module';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Tooltip } from '@base-ui-components/react/tooltip';
import type { BotInfo } from '../../src/shared/bots';
import type { FollowUpProposalView } from '../../src/shared/follow-up';
import type { SessionView } from '../../src/ui/types';
import { DEFAULT_SIDEBAR_VIEW } from '../../src/ui/utils/sidebar-view';

// Outside the bundler, static media/CSS imports resolve to their path.
const extensions = (Module as unknown as { _extensions: Record<string, (module: { exports: unknown }, filename: string) => void> })._extensions;
for (const extension of ['.svg', '.png', '.jpg', '.webp', '.css']) {
  extensions[extension] = (module, filename) => {
    module.exports = filename;
  };
}

async function main() {
  const memory = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    value: {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => void memory.set(key, value),
      removeItem: (key: string) => void memory.delete(key),
    },
    configurable: true,
  });
  Object.defineProperty(globalThis, 'window', {
    value: {
      addEventListener: () => {},
      removeEventListener: () => {},
      matchMedia: () => ({
        matches: false,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
      }),
      electron: {
        getSessionOrganization: async () => ({ sessions: {}, sections: [], projectSources: {} }),
        onSessionOrganizationChanged: () => () => {},
        listSidebarPullRequests: async () => ({}),
        onSessionPullRequestsChanged: () => () => {},
      },
    },
    configurable: true,
  });

  const {
    classifyTaskFilterShortcut,
    clearTaskFilters,
    TaskActiveFilterBar,
    TaskFilterTrigger,
  } = await import('../../src/ui/components/TaskFilterControls');
  const { TaskDisplayTriggerContent } = await import('../../src/ui/components/TaskDisplayMenu');
  const { computeTasksFilterModel, TaskGroupCount, TasksView } = await import('../../src/ui/components/TasksView');
  const { useSidebarViewStore } = await import('../../src/ui/store/useSidebarViewStore');

  // --- 1. Keyboard shortcut classification (F / Shift+F) --------------------
  const key = (overrides: Partial<Parameters<typeof classifyTaskFilterShortcut>[0]> = {}) => ({
    key: 'f',
    code: 'KeyF',
    shiftKey: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    isComposing: false,
    ...overrides,
  });
  const idleCtx = { isEditableTarget: false, hasModalDialog: false };

  assert.equal(classifyTaskFilterShortcut(key(), idleCtx), 'open', 'unmodified F opens filter');
  assert.equal(classifyTaskFilterShortcut(key({ key: 'F', shiftKey: true }), idleCtx), 'clear', 'Shift+F clears all filters');
  assert.equal(classifyTaskFilterShortcut(key({ metaKey: true }), idleCtx), null, 'Cmd+F is left to find-in-conversation');
  assert.equal(classifyTaskFilterShortcut(key({ ctrlKey: true }), idleCtx), null, 'Ctrl+F is ignored');
  assert.equal(classifyTaskFilterShortcut(key({ altKey: true }), idleCtx), null, 'Option+F is ignored');
  assert.equal(classifyTaskFilterShortcut(key({ isComposing: true }), idleCtx), null, 'IME composition is ignored');
  assert.equal(classifyTaskFilterShortcut(key(), { isEditableTarget: true, hasModalDialog: false }), null, 'typing in inputs is ignored');
  assert.equal(classifyTaskFilterShortcut(key(), { isEditableTarget: false, hasModalDialog: true }), null, 'modal dialogs suppress shortcut');
  assert.equal(classifyTaskFilterShortcut(key({ key: 'g', code: 'KeyG' }), idleCtx), null, 'other keys are ignored');

  // --- 2. Canonical 9-task dataset matching Round 2 2b design ---------------
  const now = Date.now();
  const makeSession = (
    id: string,
    title: string,
    project: string,
    extra: Partial<SessionView> = {}
  ): [string, SessionView] => [
    id,
    {
      id,
      title,
      status: 'completed',
      permissionRequests: [],
      messages: [],
      hydrated: true,
      cwd: `/projects/${project}`,
      projectCwd: `/projects/${project}`,
      updatedAt: now,
      createdAt: now,
      provider: 'claude',
      ...extra,
    } as SessionView,
  ];

  const sessions = Object.fromEntries([
    makeSession('t1', '确认 My Tasks 筛选栏交互定稿方案', 'coworker', {
      permissionRequests: [{ toolUseId: 'tu1', toolName: 'Bash', input: {} } as unknown as SessionView['permissionRequests'][number]],
    }),
    makeSession('t2', '侧边栏与悬浮卡片的 Worktree 标识设计', 'coworker', { status: 'running' }),
    makeSession('t3', 'Usage 弹窗套餐名称样式对比', 'coworker', { runtimeNotice: 'completed' }),
    makeSession('t4', '推文反馈整理', 'writing-notes', { runtimeNotice: 'completed' }),
    makeSession('t5', 'Aegis Bot 对话页默认隐藏 Environment 卡片', 'coworker', { runtimeNotice: 'completed' }),
    makeSession('t6', 'Aegis 正式发版准备', 'coworker', { runtimeNotice: 'completed', pinned: true }),
    makeSession('t7', 'Aegis 发版更新与工作树改动盘点', 'coworker', { runtimeNotice: 'completed' }),
    makeSession('t8', 'Aegis Bot 工作中与完成状态提示核查', 'coworker', { runtimeNotice: 'completed' }),
    makeSession('t9', 'CloudFlare AI Insight Daily 项目现状', 'cloudflare-ai-insight'),
  ]);
  const organization = { sessions: {}, sections: [], projectSources: {} };
  const sources = {
    organization,
    prsBySession: {},
    worktrees: { settledWorktrees: new Set<string>(), settledCheckedAt: 0 },
    workflowSessions: new Set<string>(),
    workflowWaiting: new Set<string>(),
  };

  const runModel = (
    viewPatch: Partial<typeof DEFAULT_SIDEBAR_VIEW>,
    taskFilter: 'all' | 'needs-input' | 'running' | 'review' | 'completed'
  ) =>
    computeTasksFilterModel({
      sessions,
      mainBotSessionId: null,
      organization,
      subSessionParentMap: new Map(),
      prsBySession: {},
      sources,
      view: { ...DEFAULT_SIDEBAR_VIEW, ...viewPatch },
      taskFilter,
      now,
    });

  // Unfiltered grouped by state: 9 total, 6 in review, empty ratios map.
  const unfiltered = runModel({ groupBy: 'state' }, 'all');
  assert.equal(unfiltered.listed, 9);
  assert.equal(unfiltered.unfilteredGroupTotals.size, 0);
  assert.deepEqual(unfiltered.stateCounts, { 'needs-input': 1, running: 1, review: 6, completed: 1 });

  // Single state filter (Ready for review): 6 / 6.
  const single = runModel({ groupBy: 'state' }, 'review');
  assert.equal(single.listed, 6);
  assert.equal(single.groups.length, 1);
  assert.equal(single.groups[0].tasks.length, 6);
  assert.equal(single.unfilteredGroupTotals.get('state:review'), 6);

  // Combined filters (Ready for review + coworker): 5 / 6, stateCounts scoped to coworker.
  const both = runModel({ groupBy: 'state', project: '/projects/coworker' }, 'review');
  assert.equal(both.listed, 5);
  assert.equal(both.groups.length, 1);
  assert.equal(both.groups[0].tasks.length, 5);
  assert.equal(both.unfilteredGroupTotals.get('state:review'), 6);
  assert.deepEqual(both.stateCounts, { 'needs-input': 1, running: 1, review: 5, completed: 0 });

  // Zero-match combination (Running + aegis-ios): 0 listed.
  const empty = runModel({ groupBy: 'state', project: '/projects/aegis-ios' }, 'running');
  assert.equal(empty.listed, 0);

  // --- 2b. Classification bar behavior when Display groupBy === 'none' ------
  // Unfiltered + No grouping stays flat (no group bar).
  const flatUnfiltered = runModel({ groupBy: 'none' }, 'all');
  assert.equal(flatUnfiltered.effectiveGroupBy, 'none');

  // Single state filter + No grouping yields one collapsible State group bar.
  const flatSingleState = runModel({ groupBy: 'none' }, 'needs-input');
  assert.equal(flatSingleState.effectiveGroupBy, 'state');
  assert.equal(flatSingleState.groups.length, 1);
  assert.equal(flatSingleState.groups[0].key, 'state:needs-input');
  assert.equal(flatSingleState.groups[0].label, 'Needs input');
  assert.equal(flatSingleState.groups[0].tasks.length, 1);

  // Single project filter + No grouping yields one collapsible Project group bar
  // including pinned tasks inside that project so count and fold stay accurate.
  const flatSingleProject = runModel({ groupBy: 'none', project: '/projects/coworker' }, 'all');
  assert.equal(flatSingleProject.effectiveGroupBy, 'project');
  assert.equal(flatSingleProject.pinnedSessions.length, 0);
  assert.equal(flatSingleProject.groups.length, 1);
  assert.equal(flatSingleProject.groups[0].key, '/projects/coworker');
  assert.equal(flatSingleProject.groups[0].label, 'coworker');
  assert.equal(flatSingleProject.groups[0].tasks.length, 7);

  // Combined state + project with No grouping yields one State group bar with ratio.
  const flatCombined = runModel({ groupBy: 'none', project: '/projects/coworker' }, 'review');
  assert.equal(flatCombined.effectiveGroupBy, 'state');
  assert.equal(flatCombined.groups.length, 1);
  assert.equal(flatCombined.groups[0].tasks.length, 5);
  assert.equal(flatCombined.unfilteredGroupTotals.get('state:review'), 6);

  // Existing Display grouping (e.g. groupBy: 'state') is kept without duplicate groups.
  const explicitStateGrouped = runModel({ groupBy: 'state', project: '/projects/coworker' }, 'all');
  assert.equal(explicitStateGrouped.effectiveGroupBy, 'state');
  assert.equal(explicitStateGrouped.groups.length, 3);
  assert.equal(empty.groups.length, 0);

  // --- 3. Default TasksView SSR renders pure-icon triggers & no filter bar --
  const defaultPageHtml = renderToStaticMarkup(createElement(Tooltip.Provider, null, createElement(TasksView)));
  assert.ok(defaultPageHtml.includes('data-task-filter-trigger'), 'pure-icon Filter trigger renders in title bar');
  assert.ok(defaultPageHtml.includes('aria-label="Filter tasks"'), 'Filter trigger exposes accessible label');
  assert.ok(defaultPageHtml.includes('title="Filter · F"'), 'Filter trigger exposes shortcut tooltip');
  assert.ok(defaultPageHtml.includes('aria-label="Display options"'), 'Display trigger exposes default accessible label');
  assert.ok(!defaultPageHtml.includes('data-display-customized-dot'), 'default Display options show no customized dot');
  assert.ok(!defaultPageHtml.includes('data-task-filter-bar'), 'default state renders no persistent filter bar');
  assert.ok(!defaultPageHtml.includes('data-task-hidden-footer'), 'default state renders no hidden-by-filter footer');

  // --- 4. Pure-icon Filter & Display trigger states -------------------------
  const activeTriggerHtml = renderToStaticMarkup(
    createElement(TaskFilterTrigger, {
      open: false,
      onOpenChange: () => {},
      stateCounts: both.stateCounts,
      allStateCount: both.allStateCount,
      activeFilterCount: 2,
    })
  );
  assert.ok(activeTriggerHtml.includes('aria-label="Filter tasks (2 active)"'), 'Filter trigger announces active count');
  assert.ok(activeTriggerHtml.includes('title="Filter · F (Shift+F to clear)"'), 'Filter trigger tooltip hints Shift+F');
  assert.ok(!activeTriggerHtml.includes('>Filter<'), '2b Filter trigger stays pure-icon without visible label');

  const displayDefaultHtml = renderToStaticMarkup(createElement(TaskDisplayTriggerContent, { changed: false }));
  const displayCustomHtml = renderToStaticMarkup(createElement(TaskDisplayTriggerContent, { changed: true }));
  assert.ok(!displayDefaultHtml.includes('data-display-customized-dot'), 'untouched Display has no dot');
  assert.ok(displayCustomHtml.includes('data-display-customized-dot'), 'customized Display shows corner dot');

  // --- 5. Conditional Active Filter Bar & Segmented Chips -------------------
  const noBarHtml = renderToStaticMarkup(
    createElement(TaskActiveFilterBar, {
      taskFilter: 'all',
      project: null,
      inlineAddOpen: false,
      onInlineAddOpenChange: () => {},
      stateCounts: unfiltered.stateCounts,
      allStateCount: unfiltered.allStateCount,
      onClearAll: () => {},
    })
  );
  assert.equal(noBarHtml, '', 'no active filter bar when unfiltered');

  const oneFilterBarHtml = renderToStaticMarkup(
    createElement(TaskActiveFilterBar, {
      taskFilter: 'review',
      project: null,
      inlineAddOpen: false,
      onInlineAddOpenChange: () => {},
      stateCounts: single.stateCounts,
      allStateCount: single.allStateCount,
      onClearAll: () => {},
    })
  );
  assert.ok(oneFilterBarHtml.includes('data-task-filter-bar'), 'mounts conditional bar');
  assert.ok(oneFilterBarHtml.includes('data-active-filter="state"'), 'State segmented chip renders');
  assert.ok(oneFilterBarHtml.includes('data-filter-edit="state"'), 'State chip supports in-place editing');
  assert.ok(oneFilterBarHtml.includes('data-filter-remove="state"'), 'State chip has single remove button');
  assert.ok(oneFilterBarHtml.includes('data-task-filter-add'), 'inline + renders when 1 of 2 dimensions is active');
  assert.ok(oneFilterBarHtml.includes('data-task-filter-clear'), 'Clear all button renders');
  assert.ok(!oneFilterBarHtml.includes('⇧F') && !oneFilterBarHtml.includes('<kbd'), 'Clear all omits keyboard shortcut keycap');
  assert.ok(!oneFilterBarHtml.includes('Shift+F'), 'Clear all tooltip omits shortcut hint');

  const twoFilterBarHtml = renderToStaticMarkup(
    createElement(TaskActiveFilterBar, {
      taskFilter: 'review',
      project: '/projects/coworker',
      projectTabs: ['/projects/CloudFlare-AI-Insight-Daily', '/projects/coworker'],
      inlineAddOpen: false,
      onInlineAddOpenChange: () => {},
      stateCounts: both.stateCounts,
      allStateCount: both.allStateCount,
      onClearAll: () => {},
    })
  );
  assert.ok(twoFilterBarHtml.includes('data-active-filter="state"'), 'State chip present');
  assert.ok(twoFilterBarHtml.includes('data-active-filter="project"'), 'Active project chip present');
  assert.ok(twoFilterBarHtml.includes('data-filter-project-tab="/projects/CloudFlare-AI-Insight-Daily"'), 'Prior project tab stays in place');
  assert.ok(twoFilterBarHtml.includes('data-selected="false"'), 'Prior project tab renders unselected');
  assert.ok(twoFilterBarHtml.includes('data-filter-project-tab="/projects/coworker"'), 'Appended project tab renders on the right');
  assert.ok(twoFilterBarHtml.includes('data-selected="true"'), 'Active project tab renders selected');
  assert.ok(
    twoFilterBarHtml.indexOf('/projects/CloudFlare-AI-Insight-Daily') < twoFilterBarHtml.indexOf('/projects/coworker'),
    'Project tabs preserve original insertion order'
  );
  assert.ok(twoFilterBarHtml.includes('aria-label="State: Ready for review"'), 'State chip keeps accessible name');
  assert.ok(twoFilterBarHtml.includes('aria-label="Project: coworker"'), 'Project chip keeps accessible name');
  assert.ok(!twoFilterBarHtml.includes('>State<'), 'State chip omits redundant visible State prefix');
  assert.ok(!twoFilterBarHtml.includes('>Project<'), 'Project chip omits redundant visible Project prefix');
  assert.ok(twoFilterBarHtml.includes('data-task-filter-add'), 'inline + stays right after the pills so more projects can be added');

  // --- 5b. Store project-tab single-select switching & removal --------------
  useSidebarViewStore.getState().clearProjectTabs();
  useSidebarViewStore.getState().selectProjectTab('/projects/CloudFlare-AI-Insight-Daily');
  assert.deepEqual(useSidebarViewStore.getState().projectTabs, ['/projects/CloudFlare-AI-Insight-Daily']);
  assert.equal(useSidebarViewStore.getState().project, '/projects/CloudFlare-AI-Insight-Daily');

  // Adding B keeps A in place and activates B on the right.
  useSidebarViewStore.getState().selectProjectTab('/projects/coworker');
  assert.deepEqual(useSidebarViewStore.getState().projectTabs, ['/projects/CloudFlare-AI-Insight-Daily', '/projects/coworker']);
  assert.equal(useSidebarViewStore.getState().project, '/projects/coworker');

  // Re-selecting A activates A without duplicating or reordering tabs.
  useSidebarViewStore.getState().selectProjectTab('/projects/CloudFlare-AI-Insight-Daily');
  assert.deepEqual(useSidebarViewStore.getState().projectTabs, ['/projects/CloudFlare-AI-Insight-Daily', '/projects/coworker']);
  assert.equal(useSidebarViewStore.getState().project, '/projects/CloudFlare-AI-Insight-Daily');

  // Removing inactive B keeps A selected; removing last A clears project.
  useSidebarViewStore.getState().removeProjectTab('/projects/coworker');
  assert.deepEqual(useSidebarViewStore.getState().projectTabs, ['/projects/CloudFlare-AI-Insight-Daily']);
  assert.equal(useSidebarViewStore.getState().project, '/projects/CloudFlare-AI-Insight-Daily');

  // Removing active tab when another remains switches cleanly to neighbor.
  useSidebarViewStore.getState().selectProjectTab('/projects/coworker');
  useSidebarViewStore.getState().removeProjectTab('/projects/coworker');
  assert.deepEqual(useSidebarViewStore.getState().projectTabs, ['/projects/CloudFlare-AI-Insight-Daily']);
  assert.equal(useSidebarViewStore.getState().project, '/projects/CloudFlare-AI-Insight-Daily');

  useSidebarViewStore.getState().removeProjectTab('/projects/CloudFlare-AI-Insight-Daily');
  assert.deepEqual(useSidebarViewStore.getState().projectTabs, []);
  assert.equal(useSidebarViewStore.getState().project, null);

  // --- 6. Group count ratio component ---------------------------------------
  const plainCountHtml = renderToStaticMarkup(createElement(TaskGroupCount, { count: 6 }));
  const ratioCountHtml = renderToStaticMarkup(createElement(TaskGroupCount, { count: 5, total: 6 }));
  assert.ok(!plainCountHtml.includes('data-group-count-ratio'), 'plain count has no ratio wrapper');
  assert.ok(ratioCountHtml.includes('data-group-count-ratio') && ratioCountHtml.includes('>5<') && ratioCountHtml.includes(' / 6'), 'filtered count renders 5 / 6');

  // --- 7. Clear filters leaves Display options intact -----------------------
  useSidebarViewStore.setState({ layout: 'board', groupBy: 'state', showEmptyGroups: true, taskFilter: 'running', project: '/projects/aegis-ios' });
  clearTaskFilters();
  const afterClear = useSidebarViewStore.getState();
  assert.equal(afterClear.taskFilter, 'all', 'clearTaskFilters resets state filter');
  assert.equal(afterClear.project, null, 'clearTaskFilters resets project filter');
  assert.equal(afterClear.layout, 'board', 'clearTaskFilters preserves layout');
  assert.equal(afterClear.groupBy, 'state', 'clearTaskFilters preserves grouping');
  assert.equal(afterClear.showEmptyGroups, true, 'clearTaskFilters preserves showEmptyGroups');

  // --- 8. No divider under the title bar, in the list or on the board -------
  // Server rendering reads a store's initial state; have it read the live one.
  const useSyncExternalStore = React.useSyncExternalStore;
  (React as { useSyncExternalStore: typeof React.useSyncExternalStore }).useSyncExternalStore = (subscribe, getSnapshot) =>
    useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  for (const layout of ['list', 'board'] as const) {
    useSidebarViewStore.setState({ layout });
    const html = renderToStaticMarkup(createElement(Tooltip.Provider, null, createElement(TasksView)));
    assert.ok(html.includes(layout === 'board' ? 'data-task-board' : 'data-task-list'), `${layout} layout renders`);
    assert.match(html, /<h1[^>]*data-titlebar-seamless/, `${layout} layout marks its title bar seamless`);
  }

  // --- 9. Display > Agent uses the task's bot in List only ------------------
  const { useAppStore } = await import('../../src/ui/store/useAppStore');
  const { useBotStore } = await import('../../src/ui/store/useBotStore');
  const { useFollowUpStore } = await import('../../src/ui/store/useFollowUpStore');
  const local = '11111111-0000-0000-0000-000000000000';
  const remote = `rh-aaaaaaaaaaaa-${local}`;
  const otherMac = `rh-bbbbbbbbbbbb-${local}`;
  const shortRemote = 'rh-aaaaaaaaaaaa-b1';
  const conflictingMac = `rh-cccccccccccc-${local}`;
  const ids = [
    local, remote, otherMac, shortRemote, conflictingMac,
    'started', 'nested', 'delegated', 'child', 'detached', 'plain', 'invalid', 'handoff',
  ];
  useAppStore.setState({
    sessions: Object.fromEntries(ids.map((id) => makeSession(id, id, 'coworker', {
      provider: 'codex', model: 'test-model',
      device: id.startsWith('rh-') ? { id: id === conflictingMac ? 'aaaaaaaaaaaa' : id.slice(3, 15), name: 'Mini', online: true } : undefined,
      handoffSourceProvider: id === 'handoff' ? 'claude' : undefined,
    }))),
  });
  const bots = [
    { id: 'd', sessionId: 'd-chat', name: 'DiDo', avatarShape: 'cat', avatarColor: 'indigo' },
    { id: 'b', sessionId: 'b-chat', name: 'Bob', avatarShape: 'egg', avatarColor: 'teal' },
    { id: 'x', sessionId: 'x-chat', name: 'Invalid', avatarShape: 'circle', avatarColor: 'unavailable' },
  ] as BotInfo[];
  const tasks = [
    [local, 'b'], [remote, 'd'], [shortRemote, 'b'], [conflictingMac, 'd'], ['delegated', 'd'], ['invalid', 'x'],
  ].map(([sessionId, botId]) => ({ sessionId, botId, givenBy: 'aegis' as const, createdAt: now }));
  useBotStore.setState({ loaded: true, bots, tasks });
  const links = [
    ['nested', 'started'], ['started', 'b-chat'], ['delegated', 'b-chat'],
    ['child', 'delegated'], ['detached', 'b-chat'], [otherMac, 'b-chat'],
  ];
  useFollowUpStore.setState({
    loaded: true,
    proposals: Object.fromEntries(links.map(([childSessionId, parentSessionId]) => [childSessionId, {
      childSessionId, parentSessionId,
      detachedAt: childSessionId === 'detached' ? now : null, botId: childSessionId === 'delegated' ? 'd' : null,
    } as FollowUpProposalView])),
  });
  useSidebarViewStore.setState(DEFAULT_SIDEBAR_VIEW);
  const renderTasks = () => {
    const html = renderToStaticMarkup(createElement(TasksView));
    assert.doesNotMatch(html, /data-task-hidden-(?:footer|clear)|hidden by filters|Clear filters/, 'filter controls stay at the top');
    return html;
  };
  const rows = (html: string) => Object.fromEntries(html.split(/(?=<div[^>]*data-session-id=")/).slice(1)
    .map((row) => [row.match(/data-session-id="([^"]+)"/)![1], row]));
  const list = rows(renderTasks());
  assert.match(list[local], /aria-label="Bob · Codex"/);
  assert.match(list[remote], /aria-label="DiDo · Codex"/);
  assert.match(list[remote], /data-bot-avatar="circle:indigo"[^>]*width:16px;height:16px/);
  assert.match(list.started, /data-task-bot="b"/);
  assert.match(list.nested, /data-task-bot="b"/);
  assert.match(list.delegated, /data-task-bot="d"/);
  assert.match(list[shortRemote], /aria-label="Bob · Codex"/, 'the host bridge also accepts non-UUID session ids');
  for (const id of ['plain', 'invalid', 'child', 'detached', otherMac, conflictingMac]) {
    assert.match(list[id], /data-task-provider[^>]*><img/);
    assert.doesNotMatch(list[id], /data-task-bot/);
  }
  assert.match(list.handoff, /Handoff: Claude Code to Codex/);
  useBotStore.setState({ tasks: tasks.map((task) => task.sessionId === 'delegated' ? { ...task, botId: 'b' } : task) });
  assert.match(rows(renderTasks()).delegated, /data-task-bot="b"/, 'current assignment wins over the original delegation');
  useBotStore.setState({ bots: bots.slice(1), tasks: tasks.filter((task) => task.botId !== 'd') });
  const afterRemoval = rows(renderTasks());
  for (const id of ['delegated', 'child', remote]) {
    assert.match(afterRemoval[id], /data-task-provider[^>]*><img/, 'deleted recipient never becomes the requester');
  }
  useSidebarViewStore.setState({ layout: 'board' });
  const board = renderTasks();
  assert.match(board, /data-task-board/);
  assert.match(board, /data-task-provider/);
  assert.doesNotMatch(board, /data-task-bot/);
  useSidebarViewStore.setState({ layout: 'list', properties: ['date'] });
  assert.doesNotMatch(renderTasks(), /data-task-provider|data-task-bot|Handoff:/);

  // Ownership is independent of the Agent property and of the provider.
  const rowIds = (html: string) => [...html.matchAll(/data-session-id="([^"]+)"/g)].map((match) => match[1]).sort();
  const toggle = useSidebarViewStore.getState().toggleBotFilter;
  useSidebarViewStore.setState({ groupBy: 'bot', subGroupBy: 'state' });
  toggle(null);
  const deleted = rowIds(renderTasks());
  assert.ok(deleted.includes('delegated') && deleted.includes(remote), 'deleted recipient goes to No Bot');
  clearTaskFilters();
  useBotStore.setState({ bots, tasks });
  const ownerList = renderTasks();
  assert.deepEqual(rowIds(ownerList), [...ids].sort(), 'each task once, including detached tasks');
  assert.match(ownerList, /data-task-group="bot:b"[\s\S]*aria-label="About Bob"/);
  assert.match(ownerList, /aria-label="New task for DiDo"/);
  assert.match(ownerList, /data-task-subgroup="bot:d\/state:completed"/);
  assert.match(ownerList, /data-sub-sessions-of="started"/);
  assert.doesNotMatch(ownerList, /data-task-provider/);
  toggle('d');
  assert.deepEqual(rowIds(renderTasks()), [remote, 'delegated'].sort());
  toggle('b');
  assert.deepEqual(rowIds(renderTasks()), [remote, shortRemote, local, 'delegated', 'started', 'nested'].sort());
  toggle('d');
  toggle(null);
  assert.deepEqual(rowIds(renderTasks()), ids.filter((id) => ![remote, 'delegated', 'invalid'].includes(id)).sort());
  clearTaskFilters();
  assert.deepEqual(useSidebarViewStore.getState().botFilter, []);

  // Same provider, including a pinned task and a delegation from one owner to another.
  useAppStore.setState({ sessions: { ...sessions, 'b-chat': makeSession('b-chat', 'Bob', 'coworker')[1] } });
  useBotStore.setState({ bots: bots.slice(0, 2), tasks: ['t1','t2','t3','t4','t6'].map((sessionId, i) => ({
    sessionId, botId: i < 2 ? 'b' : 'd', givenBy: 'person' as const, createdAt: now,
  })) });
  useFollowUpStore.setState({ proposals: { link: {
    childSessionId: 't3', parentSessionId: 't2', detachedAt: null, botId: 'd',
  } as FollowUpProposalView } });
  for (const layout of ['list', 'board'] as const) {
    useSidebarViewStore.setState({ layout, showSubSessions: false });
    const html = renderTasks();
    assert.deepEqual(rowIds(html), Object.keys(sessions).sort(), 'delegation survives hiding sub-sessions, own chat excluded');
    assert.match(html, /data-task-subgroup="bot:d\/state:review"/);
    assert.ok(html.indexOf('data-session-id="t6"') < html.indexOf('data-session-id="t3"'), 'pin leads its own group');
    if (layout === 'board') assert.equal((html.match(/data-task-column=/g) ?? []).length, 3);
    toggle('d');
    toggle('b');
    useSidebarViewStore.getState().selectProjectTab('/projects/coworker');
    useSidebarViewStore.getState().setTaskFilter('review');
    assert.deepEqual(rowIds(renderTasks()), ['t3', 't6'], 'owner union intersected with project and state');
    toggle('d');
    assert.match(renderTasks(), /data-task-empty-filtered/);
    clearTaskFilters();
  }

  // --- 10. List filters that match nothing leave one line -------------------
  const { useSessionOrganizationStore } = await import('../../src/ui/store/useSessionOrganizationStore');
  useBotStore.setState({ loaded: true, bots: [], tasks: [] });
  useFollowUpStore.setState({ loaded: true, proposals: {} });
  useAppStore.setState({
    sessions: Object.fromEntries([
      makeSession('busy', 'Running in coworker', 'coworker', { status: 'running' }),
      makeSession('quiet', 'Finished in the daily', 'CloudFlare-AI-Insight-Daily', { runtimeNotice: 'completed' }),
      makeSession('filed', 'Archived in the daily', 'CloudFlare-AI-Insight-Daily', { runtimeNotice: 'completed' }),
    ]),
  });
  useSessionOrganizationStore.setState({
    sessions: { filed: { archived: true } },
    sections: [{ id: 'later', name: 'Later' }],
    projectSources: {},
  } as unknown as ReturnType<typeof useSessionOrganizationStore.getState>);
  const plainView = { ...DEFAULT_SIDEBAR_VIEW, taskFilter: 'all' as const, project: null, projectTabs: [] };
  const noMatch = { taskFilter: 'running' as const, project: '/projects/CloudFlare-AI-Insight-Daily' };
  const archivedEntry = />Archived<\/button>/;
  const emptyLine = /<div[^>]*data-task-empty-filtered[^>]*><p[^>]*>No tasks match these filters\.<\/p><\/div>/;
  for (const display of [
    { groupBy: 'none' as const },
    { groupBy: 'state' as const, showEmptyGroups: true },
    { groupBy: 'project' as const, showEmptyGroups: true },
  ]) {
    const label = `list grouped by ${display.groupBy}`;
    useSidebarViewStore.setState({ ...plainView, ...display, ...noMatch });
    const html = renderTasks();
    assert.match(html, emptyLine, `${label}: the empty state is the one line`);
    assert.doesNotMatch(html, /data-task-empty-clear|Clear filters|without changing Display options/, `${label}: no Clear filters button or caption`);
    assert.doesNotMatch(html, archivedEntry, `${label}: no Archived entry under the line`);
    assert.doesNotMatch(html, /data-task-group=|data-session-id=|>Later<|No tasks yet/, `${label}: no group or section headings over nothing`);
  }
  // Still one line in the archived list, which keeps its way back.
  useSidebarViewStore.setState({ ...plainView, ...noMatch, status: 'archived' });
  assert.match(renderTasks(), emptyLine);
  assert.match(renderTasks(), />Back to active tasks<\/button>/);
  // Filters with matches, and no filters at all, keep the Archived entry.
  useSidebarViewStore.setState({ ...plainView, taskFilter: 'running' });
  const matched = renderTasks();
  assert.match(matched, /data-session-id="busy"/);
  assert.match(matched, archivedEntry, 'a filtered list with rows keeps the Archived entry');
  assert.match(matched, /data-filter-remove="state"[\s\S]*data-task-filter-clear/);
  assert.doesNotMatch(matched, /data-task-empty-filtered/);
  useSidebarViewStore.setState({ ...plainView, groupBy: 'project' });
  const unfilteredList = renderTasks();
  assert.match(unfilteredList, archivedEntry, 'the unfiltered list keeps the Archived entry');
  assert.match(unfilteredList, />Later<[\s\S]*No tasks yet/, 'and its empty sections');
  // The board is the same one line, with or without empty columns asked for.
  for (const display of [
    { groupBy: 'none' as const },
    { groupBy: 'state' as const, showEmptyGroups: true },
    { groupBy: 'project' as const, subGroupBy: 'state' as const, showEmptyGroups: true },
  ]) {
    const label = `board grouped by ${display.groupBy}`;
    useSidebarViewStore.setState({ ...plainView, layout: 'board', ...display, ...noMatch });
    const html = renderTasks();
    assert.match(html, emptyLine, `${label}: the empty state is the one line`);
    assert.doesNotMatch(html, /data-task-empty-clear|Clear filters|without changing Display options/, `${label}: no Clear filters button or caption`);
    assert.doesNotMatch(html, archivedEntry, `${label}: no Archived entry under the line`);
    assert.doesNotMatch(html, /data-task-board|data-task-column=|data-task-subgroup=|data-session-id=/, `${label}: no columns over nothing`);
    assert.match(html, /data-filter-remove="state"[\s\S]*data-filter-remove="project"[\s\S]*data-task-filter-add[\s\S]*data-task-filter-clear/, `${label}: chips, + and Clear all stay`);
  }
  useSidebarViewStore.setState({ ...plainView, layout: 'board', ...noMatch, status: 'archived' });
  assert.match(renderTasks(), emptyLine);
  assert.match(renderTasks(), />Back to active tasks<\/button>/, 'the archived board keeps its way back');
  // A board with matches, and one with no filters, are boards as before.
  useSidebarViewStore.setState({ ...plainView, layout: 'board', taskFilter: 'running' });
  const matchedBoard = renderTasks();
  assert.match(matchedBoard, /data-task-board/);
  assert.match(matchedBoard, /data-task-column="state:running"[\s\S]*data-session-id="busy"/);
  assert.doesNotMatch(matchedBoard, /data-task-empty-filtered/);
  useSidebarViewStore.setState({ ...plainView, layout: 'board', showEmptyGroups: true });
  const plainBoard = renderTasks();
  assert.equal((plainBoard.match(/data-task-column=/g) ?? []).length, 4, 'an unfiltered board with empty columns shows all four states');
  assert.match(plainBoard, /data-session-id="busy"[\s\S]*data-session-id="quiet"/);
  assert.doesNotMatch(plainBoard, /data-task-empty-filtered|data-session-id="filed"/);
  useSidebarViewStore.setState(plainView);

  console.log('PASS: My Tasks filter controls, shortcuts, ratios, empty recovery, Display, bot ownership and grouping');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
