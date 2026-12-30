// The list reserves a local-number column before every title. Missing and
// remote numbers leave it empty without moving the title or the metadata.
import assert from 'node:assert/strict';
import Module from 'node:module';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SessionView } from '../../src/ui/types';

// The rows' hover card pulls in provider logos; outside the bundler an asset is just its path.
const extensions = (Module as unknown as { _extensions: Record<string, (module: { exports: unknown }, filename: string) => void> })._extensions;
for (const extension of ['.svg', '.png', '.jpg', '.webp', '.css']) {
  extensions[extension] = (module, filename) => {
    module.exports = filename;
  };
}

// A static render reads a store's initial state; these rows are read from the live one.
const useSyncExternalStore = React.useSyncExternalStore;
(React as { useSyncExternalStore: typeof React.useSyncExternalStore }).useSyncExternalStore = ((
  subscribe: (onStoreChange: () => void) => () => void,
  getSnapshot: () => unknown
) => useSyncExternalStore(subscribe, getSnapshot, getSnapshot)) as typeof React.useSyncExternalStore;

async function main() {
  // The persisted stores read localStorage when the preload bridge is missing.
  const memory = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    value: {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => void memory.set(key, value),
      removeItem: (key: string) => void memory.delete(key),
    },
    configurable: true,
  });

  const { TasksView } = await import('../../src/ui/components/TasksView');
  const { useAppStore } = await import('../../src/ui/store/useAppStore');
  const { useSidebarViewStore } = await import('../../src/ui/store/useSidebarViewStore');
  const { useSidebarPullRequestStore } = await import('../../src/ui/store/useSidebarPullRequests');
  const { useFollowUpStore } = await import('../../src/ui/store/useFollowUpStore');

  const session = (id: string, extra: Partial<SessionView> = {}): SessionView =>
    ({ id, title: id, status: 'idle', permissionRequests: [], messages: [], hydrated: true, updatedAt: 1, createdAt: 1, cwd: '/projects/app', ...extra }) as SessionView;
  const project = 'long-project-name-'.repeat(8);
  const longTitle = 'A very long title '.repeat(20).trim();
  useAppStore.setState({
    activeWorkspace: 'tasks',
    sessions: {
      running: session('running', { number: 128, status: 'running', title: longTitle, projectCwd: '/projects/' + project, updatedAt: 90 }),
      runningPlain: session('runningPlain', { status: 'running', title: 'Running without a number', updatedAt: 80 }),
      failed: session('failed', { number: 131, runtimeNotice: 'error', title: 'Failed', updatedAt: 70 }),
      review: session('review', { number: 129, runtimeNotice: 'completed', title: 'To review', updatedAt: 60 }),
      naming: session('naming', { number: 130, runtimeNotice: 'completed', titlePending: true, updatedAt: 50 }),
      // Numbered on the Mac that runs it: that number is not this Mac's to show.
      remote: session('remote', { number: 128, runtimeNotice: 'completed', title: 'On another Mac', updatedAt: 40, device: { id: 'mini', name: 'Mac mini', online: true } }),
      done: session('done', { number: 7, title: 'Done', updatedAt: 30 }),
      donePlain: session('donePlain', { title: 'Done without a number', isChat: true, updatedAt: 20 }),
      // Not a number at all.
      zero: session('zero', { number: 0, title: 'Zero', updatedAt: 10 }),
    },
  });
  useFollowUpStore.setState({ loaded: true });

  const rowsOf = (html: string) =>
    Object.fromEntries(
      html
        .split(/(?=<div[^>]*data-session-id=")/)
        .slice(1)
        .map((row) => [row.match(/data-session-id="([^"]+)"/)![1], row])
    );
  const numberOf = (row: string) => row.match(/data-task-row-number[^>]*>([^<]*)</)?.[1] ?? null;
  const expected: Record<string, string | null> = {
    running: '#128', runningPlain: null, failed: '#131', review: '#129', naming: '#130', remote: null, done: '#7', donePlain: null, zero: null,
  };

  // --- the list, once flat and once per state group --------------------------
  for (const groupBy of ['none', 'state'] as const) {
    useSidebarViewStore.getState().setOption('groupBy', groupBy);
    const html = renderToStaticMarkup(createElement(TasksView));
    const rows = rowsOf(html);
    assert.deepEqual(Object.keys(rows).sort(), Object.keys(expected).sort(), `${groupBy}: every task has a row`);
    for (const [id, number] of Object.entries(expected)) {
      assert.equal(numberOf(rows[id]), number, `${groupBy}: ${id}`);
    }
    if (groupBy === 'state') {
      // Each group's own rows carry their own numbers.
      const groups = Object.fromEntries(
        html.split(/(?=<section[^>]*data-task-group=")/).slice(1).map((group) => [
          group.match(/data-task-group="([^"]+)"/)![1],
          [...group.matchAll(/data-task-row-number[^>]*>([^<]*)</g)].map((match) => match[1]).sort(),
        ])
      );
      assert.deepEqual(groups, {
        'state:needs-input': ['#131'],
        'state:running': ['#128'],
        'state:review': ['#129', '#130'],
        'state:completed': ['#7'],
      });
    }

    for (const [id, row] of Object.entries(rows)) {
      assert.match(row, /data-task-number-slot[^>]*>.*(?:marquee-title-outer|data-title-loading)/s, id);
      if (!expected[id]) assert.match(row, /data-task-number-slot[^>]*><\/span>/, id);
    }
    assert.match(rows.running, /data-task-row-number[^>]*>#128<.*marquee-title-inner">A very long title.*data-task-project.*data-task-provider.*data-task-date/s);
    assert.match(rows.naming, /data-task-row-number[^>]*>#130<.*data-title-loading/s);
    assert.doesNotMatch(rows.running, /<(button|a)[^>]*data-task-row-number/);
    assert.ok(rows.running.includes(project), 'the project root wins over the worktree folder');
    assert.doesNotMatch(rows.donePlain, /data-task-project/);
    assert.match(rows.failed, /data-task-attention[^>]*>Stopped with an error/);
  }

  const render = () => renderToStaticMarkup(createElement(TasksView));
  const { properties } = useSidebarViewStore.getState();
  useSidebarPullRequestStore.setState({ bySession: { running: [1, 2, 3].map(number => ({
    number, title: longTitle, state: 'open' as const, url: 'https://github.com/example/app/pull/' + number,
  })) } });
  useSidebarViewStore.setState({ properties: properties.filter(p => p !== 'project' && p !== 'summary') });
  const withoutProject = render();
  assert.doesNotMatch(withoutProject, /data-task-project[ =>]|data-task-attention/);
  assert.match(rowsOf(withoutProject).running, /data-pull-request-count="3"/);
  useSidebarViewStore.setState({ properties, subGroupBy: 'project' });
  assert.doesNotMatch(render(), /data-task-project[ =>]/, 'project subgroup already names the project');
  useSidebarViewStore.setState({ groupBy: 'none' });
  assert.match(rowsOf(render()).running, /data-task-project/, 'inactive subgroup cannot hide a flat list field');
  useSidebarViewStore.setState({ groupBy: 'project', subGroupBy: 'none' });
  assert.doesNotMatch(render(), /data-task-project[ =>]/, 'project group already names the project');
  useSidebarViewStore.setState({ groupBy: 'state', project: '/projects/app' });
  assert.doesNotMatch(render(), /data-task-project[ =>]/, 'scoped list already names the project');
  useSidebarViewStore.setState({ layout: 'board', project: null });
  const board = render();
  assert.match(board, /data-task-board/);
  assert.match(rowsOf(board).running, /<button[^>]*data-task-project/);
  assert.doesNotMatch(board, /data-task-number-slot|data-task-row-number/);

  console.log('my tasks row number tests passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
