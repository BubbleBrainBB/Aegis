// My Tasks rows name a task as the sidebar does: its number in muted text
// after the title, in every state group, and only for a task that has one
// here. The title gives way first, so the number is never the part cut off.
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
  const { useFollowUpStore } = await import('../../src/ui/store/useFollowUpStore');

  const session = (id: string, extra: Partial<SessionView> = {}): SessionView =>
    ({ id, title: id, status: 'idle', permissionRequests: [], messages: [], hydrated: true, updatedAt: 1, createdAt: 1, cwd: '/projects/app', ...extra }) as SessionView;
  const longTitle = 'A very long title '.repeat(20).trim();
  useAppStore.setState({
    activeWorkspace: 'tasks',
    sessions: {
      running: session('running', { number: 128, status: 'running', title: longTitle, updatedAt: 90 }),
      runningPlain: session('runningPlain', { status: 'running', title: 'Running without a number', updatedAt: 80 }),
      failed: session('failed', { number: 131, runtimeNotice: 'error', title: 'Failed', updatedAt: 70 }),
      review: session('review', { number: 129, runtimeNotice: 'completed', title: 'To review', updatedAt: 60 }),
      naming: session('naming', { number: 130, runtimeNotice: 'completed', titlePending: true, updatedAt: 50 }),
      // Numbered on the Mac that runs it: that number is not this Mac's to show.
      remote: session('remote', { number: 128, runtimeNotice: 'completed', title: 'On another Mac', updatedAt: 40, device: { id: 'mini', name: 'Mac mini', online: true } }),
      done: session('done', { number: 7, title: 'Done', updatedAt: 30 }),
      donePlain: session('donePlain', { title: 'Done without a number', updatedAt: 20 }),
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

    // After the title (or its placeholder), before anything else in the row.
    assert.match(rows.running, /marquee-title-inner">A very long title[^<]*<\/span><\/span><span data-task-row-number/);
    assert.match(rows.naming, /data-title-loading[^>]*><\/span><span data-task-row-number[^>]*>#130</);
    // The title can shrink and cuts itself off; the number cannot.
    assert.match(rows.running, /class="marquee-title-outer min-w-0 /);
    assert.match(rows.running, /<span data-task-row-number="true" class="[^"]*\bshrink-0\b[^"]*text-\[var\(--text-muted\)\]/);
    // A plain label: a click on it is a click on the row.
    assert.doesNotMatch(rows.running, /<(button|a)[^>]*data-task-row-number/);
    // State, agent and date are where they were.
    assert.match(rows.running, /data-task-row-number[^>]*>#128<\/span>.*data-task-provider.*data-task-date/s);
    assert.match(rows.runningPlain, /marquee-title-inner">Running without a number<\/span><\/span><\/span>/);
  }

  console.log('my tasks row number tests passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
