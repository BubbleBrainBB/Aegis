import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

async function main() {
  // Provide an in-memory localStorage before importing the persisted store.
  const memoryStorage = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    value: {
      getItem: (key: string) => memoryStorage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        memoryStorage.set(key, value);
      },
      removeItem: (key: string) => {
        memoryStorage.delete(key);
      },
    },
    configurable: true,
  });

  const { sanitizeCollapsedBotIds, useBotStore } = await import('../../src/ui/store/useBotStore');

  // Sanitization keeps only unique non-empty strings in order.
  assert.deepEqual(sanitizeCollapsedBotIds(undefined), []);
  assert.deepEqual(sanitizeCollapsedBotIds(null), []);
  assert.deepEqual(sanitizeCollapsedBotIds(['b1', '', 'b2', 'b1', 7, null]), ['b1', 'b2']);

  // Defaults: Bots section and every bot's tasks start expanded.
  assert.deepEqual(useBotStore.getState().collapsedBotIds, []);
  assert.equal(useBotStore.getState().sidebarSectionCollapsed, false);

  // Toggle and set per-bot collapse state.
  useBotStore.getState().toggleBotCollapsed('b1');
  assert.deepEqual(useBotStore.getState().collapsedBotIds, ['b1']);
  useBotStore.getState().setBotCollapsed('b1', true);
  assert.deepEqual(useBotStore.getState().collapsedBotIds, ['b1']);
  useBotStore.getState().setBotCollapsed('b2', true);
  assert.deepEqual(useBotStore.getState().collapsedBotIds, ['b1', 'b2']);
  useBotStore.getState().toggleBotCollapsed('b1');
  assert.deepEqual(useBotStore.getState().collapsedBotIds, ['b2']);
  useBotStore.getState().setBotCollapsed('b2', false);
  assert.deepEqual(useBotStore.getState().collapsedBotIds, []);

  // Toggle and set section-level collapse state.
  useBotStore.getState().toggleSidebarSectionCollapsed();
  assert.equal(useBotStore.getState().sidebarSectionCollapsed, true);
  useBotStore.getState().setSidebarSectionCollapsed(true);
  assert.equal(useBotStore.getState().sidebarSectionCollapsed, true);
  useBotStore.getState().setSidebarSectionCollapsed(false);
  assert.equal(useBotStore.getState().sidebarSectionCollapsed, false);

  // Persisted payload is stored under aegis-bots with only collapse preferences.
  useBotStore.getState().setBotCollapsed('b1', true);
  useBotStore.getState().setBotCollapsed('b-removed', true);
  useBotStore.getState().setSidebarSectionCollapsed(true);
  const persistedRaw = memoryStorage.get('aegis-bots');
  assert.ok(persistedRaw, 'collapse state should be persisted');
  const persisted = JSON.parse(persistedRaw) as { state: Record<string, unknown>; version: number };
  assert.equal(persisted.version, 1);
  assert.deepEqual(persisted.state, {
    collapsedBotIds: ['b1', 'b-removed'],
    sidebarSectionCollapsed: true,
  });

  // Rehydration restores valid state and drops invalid entries.
  useBotStore.setState({ collapsedBotIds: [], sidebarSectionCollapsed: false });
  memoryStorage.set(
    'aegis-bots',
    JSON.stringify({
      version: 1,
      state: {
        collapsedBotIds: ['b1', 'b1', '', 42, 'b-removed'],
        sidebarSectionCollapsed: true,
      },
    }),
  );
  await useBotStore.persist.rehydrate();
  assert.deepEqual(useBotStore.getState().collapsedBotIds, ['b1', 'b-removed']);
  assert.equal(useBotStore.getState().sidebarSectionCollapsed, true);

  // Refresh prunes removed bot ids while keeping existing collapsed bots, and create expands the section.
  const fakeBot = {
    id: 'b1',
    sessionId: 's1',
    name: 'Release',
    role: 'Releases',
    instructions: '',
    avatarShape: 'circle' as const,
    avatarColor: 'orange' as const,
    folder: '/bots/release',
    createdAt: 1,
    updatedAt: 1,
  };
  const createdBot = {
    ...fakeBot,
    id: 'b2',
    sessionId: 's2',
    name: 'Docs',
  };
  let listed = [fakeBot];
  Object.defineProperty(globalThis, 'window', {
    value: {
      electron: {
        bots: {
          list: async () => listed,
          tasks: async () => [],
          notes: async () => [],
          create: async () => {
            listed = [fakeBot, createdBot];
            return { ok: true as const, bot: createdBot, started: true };
          },
        },
      },
    },
    configurable: true,
  });

  await useBotStore.getState().refresh();
  assert.deepEqual(useBotStore.getState().collapsedBotIds, ['b1'], 'removed bot ids are pruned on refresh');
  assert.equal(useBotStore.getState().sidebarSectionCollapsed, true, 'refresh preserves section collapse state');

  const createResult = await useBotStore.getState().create({ name: 'Docs', provider: 'claude' });
  assert.equal(createResult.ok, true);
  assert.equal(useBotStore.getState().sidebarSectionCollapsed, false, 'creating a bot expands the Bots section');
  assert.deepEqual(useBotStore.getState().collapsedBotIds, ['b1'], 'existing per-bot collapse state is preserved');

  // SidebarBots keeps rows minimal: no trailing age text and no count/status text beside collapse icons.
  const sidebarBotsSource = readFileSync(new URL('../../src/ui/components/sidebar/SidebarBots.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(sidebarBotsSource, /\bformatAge\b|data-task-age|data-bot-tasks-count|data-bots-section-summary/);

  console.log('bot sidebar collapse: ok');
}

void main();
