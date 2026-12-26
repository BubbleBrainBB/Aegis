// Run with tsx. Which agents the composer lists: the stored choice, the agent a
// new task starts on, and the line Settings → Providers draws for each agent.
// Mounts the real composer hook without Electron or any user data.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AgentProvider, AgentRuntimeEntry } from '../../src/ui/types';
import type { AgentSetupFailure } from '../../src/ui/store/useAgentSetupStore';

const noop = () => {};
const doc = { nodeType: 9, addEventListener: noop, removeEventListener: noop, activeElement: null, defaultView: { HTMLIFrameElement: class {} } };
const container = () => ({ nodeType: 1, tagName: 'DIV', ownerDocument: doc, addEventListener: noop, removeEventListener: noop } as unknown as Element);
const globals = globalThis as unknown as Record<string, unknown>;
globals.IS_REACT_ACT_ENVIRONMENT = true;

const HIDDEN = 'aegis.composerHiddenAgents';
const PREFERRED = 'cowork.preferredProvider';
// What someone who used Aegis before this setting has: models and a last agent.
const OLD_SETTINGS = { [PREFERRED]: 'kimi', 'cowork.preferredClaudeModel': 'haiku', 'cowork.preferredCodexModel': 'C' };
let disk: Record<string, string> = { ...OLD_SETTINGS };
const electron: Record<string, unknown> = {
  rendererState: {
    getItem: (key: string) => disk[key] ?? null,
    setItem: (key: string, value: string) => { disk[key] = value; },
    removeItem: (key: string) => { delete disk[key]; },
  },
};
electron.getClaudeModelConfig = async () => ({ defaultModel: 'sonnet', options: ['opus', 'sonnet', 'haiku'] });
const empty = { defaultModel: null, options: [], availableModels: [], models: [] };
globals.window = Object.assign(new EventTarget(), {
  setTimeout, clearTimeout, HTMLIFrameElement: class {},
  matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
  electron: new Proxy(electron, { get: (target, name: string) => target[name] ?? (async () => empty) }),
});

async function run() {
  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { PROVIDERS, announcePreferredProvider } = await import('../../src/ui/utils/provider');
  const agents = await import('../../src/ui/utils/composer-agents');
  const { useComposerAgentSelection } = await import('../../src/ui/hooks/useComposerAgentSelection');
  const { agentRowState } = await import('../../src/ui/components/settings/agent-row-state');
  const { useAgentSetupStore } = await import('../../src/ui/store/useAgentSetupStore');
  const { useAppStore } = await import('../../src/ui/store/useAppStore');
  const ids = PROVIDERS.map((agent) => agent.id);
  const hidden = () => [...agents.loadHiddenAgents()];

  // The stored choice.
  assert.deepEqual(hidden(), [], 'settings from before this choice show every agent');
  assert.deepEqual(disk, OLD_SETTINGS, 'reading writes nothing');
  for (const raw of ['', '{', 'null', '"claude"', '{"claude":true}', '[1,null,"gone-agent"]', JSON.stringify(ids)]) {
    assert.equal(agents.parseHiddenAgents(raw).size, 0, `${raw || 'an empty value'} hides nothing`);
  }
  assert.deepEqual([...agents.parseHiddenAgents('["gone-agent","grok","grok"]')], ['grok'], 'an agent that no longer exists is skipped');
  agents.setAgentShown('codex', false);
  agents.setAgentShown('grok', false);
  assert.deepEqual(JSON.parse(disk[HIDDEN]), ['codex', 'grok'], 'only the hidden ones are stored, so an agent added later shows');
  assert.deepEqual({ ...disk, [HIDDEN]: undefined }, { ...OLD_SETTINGS, [HIDDEN]: undefined }, 'no other setting changes');
  assert.deepEqual(agents.composerMenuAgents(agents.loadHiddenAgents(), 'grok').map((agent) => agent.id), ids.filter((id) => id !== 'codex'), 'a conversation keeps its own agent in the menu');
  for (const id of ids) agents.setAgentShown(id, false);
  assert.deepEqual(ids.filter((id) => !hidden().includes(id)), [ids.at(-1)], 'the last agent shown stays');
  agents.showAllAgents();
  assert.equal(disk[HIDDEN], '[]');

  // The composer of a new task, and of a conversation.
  let current!: ReturnType<typeof useComposerAgentSelection>;
  const saved: unknown[] = [];
  function Probe({ provider, model }: { provider?: AgentProvider; model?: string }) {
    current = useComposerAgentSelection({ selectionKey: provider ? 'conversation' : 'new', provider, model, onSelectionChange: (selection) => saved.push(selection) });
    return null;
  }
  const act = (work: () => unknown) => React.act(async () => { await work(); });
  let root = createRoot(container());
  await act(() => root.render(<Probe />));
  assert.equal(current.provider, 'kimi', 'a new task starts on the last agent used');
  await act(() => agents.setAgentShown('codex', false));
  assert.equal(current.provider, 'kimi', 'hiding another agent moves nothing');
  await act(() => agents.setAgentShown('kimi', false));
  assert.equal(current.provider, 'claude', 'hiding it moves the new task to the first agent shown');
  assert.equal(current.model, 'haiku', 'on that agent’s own model');
  await act(() => agents.setAgentShown('claude', false));
  assert.equal(current.provider, 'opencode', 'and on to the next, past the hidden Codex');
  assert.equal(disk[PREFERRED], 'kimi', 'the last agent used stays saved');
  await act(() => root.unmount());
  root = createRoot(container());
  await act(() => root.render(<Probe />));
  assert.equal(current.provider, 'opencode', 'also after a restart');
  await act(() => agents.setAgentShown('kimi', true));
  assert.equal(current.provider, 'kimi', 'showing it again brings it back');
  await act(() => announcePreferredProvider('claude'));
  assert.equal(current.provider, 'kimi', 'an agent chosen elsewhere is not followed while hidden');
  await act(() => root.unmount());
  disk[PREFERRED] = 'kimi';

  agents.showAllAgents();
  root = createRoot(container());
  await act(() => root.render(<Probe provider="kimi" model="kimi-fast" />));
  saved.length = 0;
  await act(() => { agents.setAgentShown('kimi', false); });
  assert.deepEqual([current.provider, current.model, saved], ['kimi', 'kimi-fast', []], 'a conversation keeps its agent and model');
  await act(() => root.unmount());

  // Tasks not sent yet follow; everything else stays.
  const store = useAppStore.getState();
  const draftId = store.createDraftSession('/projects/example');
  const { [draftId]: draft } = useAppStore.getState().sessions;
  const put = (id: string, provider: AgentProvider, more = {}) => useAppStore.setState((state) => ({
    sessions: { ...state.sessions, [id]: { ...draft, id, provider, model: 'kept', ...more } },
  }));
  put('unsent', 'kimi');
  put('elsewhere', 'grok');
  put('sent', 'kimi', { isDraft: false });
  put('writing', 'kimi', { messages: [{ type: 'user_prompt', prompt: 'Hello' }] });
  store.moveUnsentDraftsOffAgent('kimi');
  const { sessions } = useAppStore.getState();
  assert.equal(sessions.unsent.provider, 'claude', 'a task not sent yet moves with the new task page');
  assert.deepEqual(['elsewhere', 'sent', 'writing'].map((id) => [sessions[id].provider, sessions[id].model]), [['grok', 'kept'], ['kimi', 'kept'], ['kimi', 'kept']]);

  // What a row says and offers.
  const entry = (state: AgentRuntimeEntry['state'], more: Partial<AgentRuntimeEntry> = {}): AgentRuntimeEntry => ({
    provider: 'opencode', title: 'OpenCode', state, version: null, summary: `OpenCode: ${state}`, detail: null,
    installCommand: 'npm install -g opencode-ai', canAutoInstall: true, loginCommand: null, docsUrl: 'https://opencode.ai/docs/', checkedAt: 100, ...more,
  });
  const failed = (step: 'install' | 'check', more: Partial<AgentSetupFailure> = {}): AgentSetupFailure => ({ step, message: 'No answer.', offerCommand: true, at: 200, ...more });
  type Input = Partial<Parameters<typeof agentRowState>[1]>;
  const line = (id: AgentProvider, input: Input) => agentRowState({ id, label: 'OpenCode' }, { directoryFailed: false, ...input });
  const brief = (id: AgentProvider, input: Input) => { const state = line(id, input); return [state.status, state.action?.label ?? null]; };
  assert.deepEqual(brief('opencode', {}), ['Checking…', null]);
  assert.deepEqual(brief('opencode', { directoryFailed: true }), ['Check failed', 'Details']);
  assert.deepEqual(brief('opencode', { entry: entry('ready') }), ['Ready', null]);
  assert.deepEqual(['bubble', 'deepseek', 'antigravity'].map((id) => brief(id as AgentProvider, { entry: entry('ready') })[1]), ['Model providers', 'API key', 'Setup']);
  assert.deepEqual(brief('opencode', { entry: entry('not_installed') }), ['Not installed', 'Install']);
  assert.deepEqual(brief('opencode', { entry: entry('not_installed'), busy: 'install' }), ['Installing…', null], 'an install cannot be started twice');
  assert.deepEqual(brief('opencode', { entry: entry('not_installed', { canAutoInstall: false }) }), ['Not installed', 'Set up']);
  assert.deepEqual(brief('opencode', { entry: entry('login_required') }), ['Not signed in', 'Sign in']);
  assert.deepEqual(brief('deepseek', { entry: entry('login_required') }), ['No API key', 'Add key']);
  const installFailed = line('opencode', { entry: entry('not_installed'), failure: failed('install') });
  assert.deepEqual([installFailed.status, installFailed.error?.retry, installFailed.command], ['Install failed', 'install', 'npm install -g opencode-ai']);
  assert.equal(line('opencode', { entry: entry('not_installed'), failure: failed('install', { offerCommand: false }) }).command, null, 'no npm command without npm');
  const checkFailed = line('opencode', { entry: entry('error', { detail: 'exit 1' }) });
  assert.deepEqual([checkFailed.status, checkFailed.error], ['Check failed', { message: 'OpenCode: error', detail: 'exit 1', retry: 'check' }]);
  assert.equal(line('opencode', { entry: entry('ready'), failure: failed('check') }).status, 'Check failed');
  assert.equal(line('opencode', { entry: entry('ready', { checkedAt: 300 }), failure: failed('check') }).status, 'Ready', 'a later answer replaces a failed check');

  // Installing and checking, outside the page.
  const calls: string[] = [];
  let installAnswer: unknown = { ok: false, reason: 'npm_missing', message: 'No npm.' };
  let checkAnswer: AgentRuntimeEntry | Error = entry('not_installed');
  electron.installAgentRuntime = async (id: string) => { calls.push(`install:${id}`); if (installAnswer instanceof Error) throw installAnswer; return installAnswer; };
  electron.checkAgentRuntime = async (id: string) => { calls.push(`check:${id}`); if (checkAnswer instanceof Error) throw checkAnswer; return checkAnswer; };
  const setup = useAgentSetupStore.getState();
  const failure = () => useAgentSetupStore.getState().failures.opencode;
  const missing = entry('not_installed');
  assert.deepEqual(await Promise.all([setup.install(missing), setup.install(missing)]), [false, true]);
  assert.deepEqual(calls, ['install:opencode'], 'two clicks install once');
  assert.deepEqual([failure()?.message, failure()?.offerCommand], ['No npm.', false]);
  assert.equal(await setup.check('opencode'), false);
  assert.equal(failure()?.message, 'No npm.', 'still missing after a check: the install failure stays the reason');
  installAnswer = { ok: true };
  assert.equal(await setup.install(missing), false);
  assert.equal(failure()?.message, "npm finished, but Aegis can't find OpenCode.");
  checkAnswer = entry('ready');
  assert.equal(await setup.install(missing), true);
  assert.equal(failure(), undefined);
  checkAnswer = new Error('Timed out.');
  assert.equal(await setup.check('opencode'), false);
  assert.deepEqual([failure()?.step, failure()?.message], ['check', 'Timed out.']);
  checkAnswer = entry('ready');
  assert.equal(await setup.check('opencode'), true);
  assert.equal(useAgentSetupStore.getState().busy.opencode, undefined);

  // The choice is about the composer's agent menu: nothing else reads it.
  const readers: string[] = [];
  const visit = (dir: string) => {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, item.name);
      if (item.isDirectory()) visit(file);
      else if (/\.(c?ts|tsx)$/.test(item.name) && /composer-agents'|composer-hidden-agents|composerHiddenAgents/.test(fs.readFileSync(file, 'utf8'))) readers.push(file.split(path.sep).join('/'));
    }
  };
  visit('src');
  assert.deepEqual(readers.sort(), [
    'src/electron/main.ts', 'src/electron/preload.cts', 'src/shared/composer-agents.ts',
    'src/ui/components/ComposerAgentControls.tsx', 'src/ui/components/settings/AgentRuntimeSettings.tsx',
    'src/ui/hooks/useComposerAgentSelection.ts', 'src/ui/store/useAppStore.ts', 'src/ui/utils/composer-agents.ts',
  ], 'bots, automations, mentions and remote devices keep every agent');

  console.log('Composer agents: stored choice, new task, conversations, rows and setup passed.');
  process.exit(0);
}
run().catch((error) => { console.error(error); process.exit(1); });
