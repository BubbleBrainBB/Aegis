// The whole app on made-up data, for Settings → Providers and what it does to
// the composer. Nothing here reaches a real agent, key or profile: every main
// process call answers from `qa`, and the renderer state lives in this page's
// localStorage, so a reload is a restart of the renderer.
import type { AgentProvider, AgentRuntimeEntry, SessionView } from '../../src/ui/types';

type State = AgentRuntimeEntry['state'];
const query = new URLSearchParams(location.search);
const STATE_KEY = 'qa-renderer-state';
const readState = (): Record<string, string> => JSON.parse(localStorage.getItem(STATE_KEY) ?? 'null') ?? { 'aegis-onboarding-complete': '1' };
if (query.has('fresh')) localStorage.removeItem(STATE_KEY);

const agent = (provider: AgentProvider, title: string, state: State, more: Partial<AgentRuntimeEntry> = {}): AgentRuntimeEntry => ({
  provider, title, state, version: null, summary: state === 'ready' ? `${title} is ready.` : `${title} needs setup.`, detail: null,
  installCommand: null, canAutoInstall: false, loginCommand: null, docsUrl: null, checkedAt: Date.now(), ...more,
});
const npm = (name: string, docsUrl: string) => ({ canAutoInstall: true, installCommand: `npm install -g ${name}`, docsUrl });
const model = (id: string, name: string, more = {}) => ({ id, name, hasApiKey: true, configured: true, enabled: true, isDefault: false, ...more });

const qa = {
  calls: [] as string[],
  /** How long installs and checks take, and what the next one answers. */
  delay: 250,
  installResult: { ok: true } as { ok: boolean; reason?: string; message?: string },
  checkResult: null as Partial<AgentRuntimeEntry> | 'reject' | null,
  directoryFails: false,
  bubbleFails: false,
  bubble: {
    defaultProviderId: 'openai',
    providers: [
      model('openai', 'OpenAI', { isDefault: true }), model('anthropic', 'Anthropic'), model('google', 'Google Gemini'), model('openrouter', 'OpenRouter'),
      model('zhipuai', 'Zhipu AI'), model('zhipuai-coding-plan', 'Zhipu AI Coding Plan'), model('doubao', 'Doubao (Volcengine Ark)'), model('stepfun', 'StepFun Step Plan'),
      model('moonshot-intl', 'Moonshot (International)', { hasApiKey: false }), model('fireworks', 'Fireworks', { enabled: false }),
      model('deepseek', 'DeepSeek', { hasApiKey: false, configured: false, enabled: false }), model('xai', 'xAI', { hasApiKey: false, configured: false, enabled: false }),
    ],
  },
  deepseekKey: '',
  agyPath: null as string | null,
  directory: [
    agent('claude', 'Claude Code', 'ready', npm('@anthropic-ai/claude-code', 'https://docs.anthropic.com/en/docs/claude-code/overview')),
    agent('codex', 'Codex CLI', 'error', { ...npm('@openai/codex', 'https://developers.openai.com/codex/cli/'), summary: 'Codex CLI was found but its app-server check failed.', detail: 'codex app-server --help did not succeed.' }),
    agent('opencode', 'OpenCode', 'not_installed', npm('opencode-ai', 'https://opencode.ai/docs/')),
    agent('kimi', 'Kimi', 'ready'),
    agent('grok', 'Grok', 'login_required', { loginCommand: 'grok login' }),
    agent('pi', 'Pi', 'login_required', { detail: 'Sign in with the Pi CLI or add a provider credential to ~/.pi/agent/auth.json.' }),
    agent('qoder', 'Qoder', 'ready'),
    agent('bubble', 'Bubble', 'ready'),
    agent('deepseek', 'DeepSeek Harness', 'login_required'),
    agent('devin', 'Devin', 'not_installed', { installCommand: 'curl -fsSL https://cli.devin.ai/install.sh | bash', docsUrl: 'https://docs.devin.ai/cli' }),
    agent('mimo', 'MiMo Code', 'not_installed', { detail: 'Install MiMo Code from https://mimo.xiaomi.com/coder, then re-detect.', docsUrl: 'https://mimo.xiaomi.com/coder' }),
    agent('minimax', 'MiniMax Code', 'ready'),
    agent('antigravity', 'Antigravity', 'ready', { version: '1.5.14', docsUrl: 'https://antigravity.google/docs/cli' }),
  ],
  set(provider: AgentProvider, more: Partial<AgentRuntimeEntry>) {
    qa.directory = qa.directory.map((entry) => (entry.provider === provider ? { ...entry, ...more, checkedAt: Date.now() } : entry));
  },
  store: null as unknown as typeof import('../../src/ui/store/useAppStore').useAppStore,
  agents: null as unknown as typeof import('../../src/ui/utils/composer-agents'),
  preferred: () => readState()['cowork.preferredProvider'] ?? null,
  hidden: () => readState()['aegis.composerHiddenAgents'] ?? null,
  storage: readState,
  openProviders() {
    const app = qa.store.getState();
    app.setActiveSettingsTab('providers');
    app.setShowSettings(true);
  },
  openNewTask() {
    qa.store.getState().setShowSettings(false);
    qa.store.setState({ activeWorkspace: 'chat', activeSessionId: null, showNewSession: true });
  },
  openSession(id: string) {
    qa.store.getState().setShowSettings(false);
    qa.store.setState({ showNewSession: false });
    qa.store.getState().setActiveSession(id);
  },
};
export type ProvidersQa = typeof qa;
(window as unknown as { qa: ProvidersQa }).qa = qa;

const wait = () => new Promise((resolve) => setTimeout(resolve, qa.delay));
const models = (...names: string[]) => ({ defaultModel: names[0], options: names, availableModels: names.map((name) => ({ name, id: name, value: name, label: name, enabled: true })), models: [] });
const changeModel = (id: string, more: object) => (qa.bubble = { ...qa.bubble, providers: qa.bubble.providers.map((entry) => (entry.id === id ? { ...entry, ...more } : entry)) });
const deepseekStatus = () => ({ hasApiKey: Boolean(qa.deepseekKey), keySource: qa.deepseekKey ? 'aegis' : null, dshKeyAvailable: false });
const agyStatus = () => ({ ready: true, cliAvailable: true, cliPath: qa.agyPath ?? '/Users/qa/.local/bin/agy', cliVersion: '1.5.14', acpAvailable: true, authState: 'ready', loginCommand: 'agy acp --login', cliPathOverride: qa.agyPath, summary: 'Antigravity ACP is ready.', detail: '', installCommand: '', docsUrl: '', checkedAt: Date.now() });

const answers: Record<string, unknown> = {
  rendererState: {
    getItem: (key: string) => readState()[key] ?? null,
    setItem: (key: string, value: string) => localStorage.setItem(STATE_KEY, JSON.stringify({ ...readState(), [key]: value })),
    removeItem: (key: string) => { const { [key]: _gone, ...rest } = readState(); localStorage.setItem(STATE_KEY, JSON.stringify(rest)); },
  },
  getAgentRuntimeDirectory: async () => {
    if (qa.directoryFails) throw new Error('No directory');
    return { checkedAt: Date.now(), readyCount: 1, entries: qa.directory };
  },
  checkAgentRuntime: async (provider: AgentProvider) => {
    qa.calls.push(`check:${provider}`);
    await wait();
    if (qa.checkResult === 'reject') throw new Error('The check timed out.');
    if (qa.checkResult) qa.set(provider, qa.checkResult);
    else if (provider === 'deepseek') qa.set(provider, { state: qa.deepseekKey ? 'ready' : 'login_required' });
    return { ...qa.directory.find((entry) => entry.provider === provider)!, checkedAt: Date.now() };
  },
  installAgentRuntime: async (provider: AgentProvider) => {
    qa.calls.push(`install:${provider}`);
    await wait();
    if (qa.installResult.ok) qa.set(provider, { state: 'ready' });
    return qa.installResult;
  },
  openExternalUrl: async (url: string) => { qa.calls.push(`open:${url}`); },
  getBubbleProvidersConfig: async () => { if (qa.bubbleFails) throw new Error('Load failed'); return qa.bubble; },
  getBubbleProviderKey: async () => { await wait(); return 'test-stored-key'; },
  setBubbleProviderKey: async (id: string, key: string) => { qa.calls.push(`bubble-key:${id}:${key}`); return changeModel(id, { hasApiKey: true, configured: true, enabled: true }); },
  setBubbleProviderEnabled: async (id: string, enabled: boolean) => changeModel(id, { enabled }),
  setBubbleDefaultProvider: async (id: string) => (qa.bubble = { defaultProviderId: id, providers: qa.bubble.providers.map((entry) => ({ ...entry, isDefault: entry.id === id })) }),
  removeBubbleProvider: async (id: string) => changeModel(id, { hasApiKey: false, configured: false, enabled: false, isDefault: false }),
  getDeepseekKeyStatus: async () => deepseekStatus(),
  getDeepseekApiKey: async () => { await wait(); return qa.deepseekKey; },
  setDeepseekApiKey: async (key: string) => { qa.calls.push(`deepseek-key:${key}`); qa.deepseekKey = key; return deepseekStatus(); },
  clearDeepseekApiKey: async () => { qa.deepseekKey = ''; return deepseekStatus(); },
  getAntigravityRuntimeStatus: async () => agyStatus(),
  setAntigravityCliPath: async (path: string | null) => {
    qa.calls.push(`agy-path:${path}`);
    if (path && !path.startsWith('/opt/')) return { ok: false, message: 'No file exists at this path.' };
    qa.agyPath = path;
    return { ok: true, status: agyStatus() };
  },
  getAntigravityModelConfig: async () => ({ ...models('Gemini 4 Neon', 'Gemini 3.8 Flash'), modes: [{ id: 'default', label: 'Default' }, { id: 'plan', label: 'Plan' }], defaultMode: 'default', authMethods: [], imagePrompts: true, agentVersion: '1.5.14' }),
  getClaudeModelConfig: async () => models('opus', 'sonnet'),
  getCodexModelConfig: async () => models('gpt-large', 'gpt-small'),
  getKimiModelConfig: async () => models('kimi-code', 'kimi-fast'),
  getBubbleModelConfig: async () => models('base', 'other'),
  getUserProfile: async () => ({ displayName: 'Test User', handle: 'test' }),
  getAppPreferences: async () => ({}),
  getSessionOrganization: async () => ({ sessions: {}, sections: [], projectSources: {} }),
  getUiResumeStateSync: () => null,
  platform: 'darwin',
};

// Anything else answers with an empty list, and can be called as an unsubscriber.
const emptyAnswer = () => {
  const unsubscribe = () => {};
  const list = Promise.resolve([]);
  return Object.assign(unsubscribe, { then: list.then.bind(list), catch: list.catch.bind(list), finally: list.finally.bind(list) });
};
const anything = (): unknown => new Proxy(function () {}, { get: (_, key) => (key === 'then' ? undefined : anything()), apply: emptyAnswer });
(window as unknown as { electron: unknown }).electron = new Proxy(answers, { get: (target, key: string) => (key in target ? target[key] : anything()) });

async function start() {
  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { AppearancePreferences } = await import('../../src/ui/components/AppearancePreferences');
  const { App } = await import('../../src/ui/App');
  const { useAppStore } = await import('../../src/ui/store/useAppStore');
  await import('../../src/ui/index.css');
  qa.store = useAppStore;
  qa.agents = await import('../../src/ui/utils/composer-agents');

  createRoot(document.getElementById('root')!).render(React.createElement(AppearancePreferences, null, React.createElement(App)));
  await new Promise((resolve) => setTimeout(resolve, 400));
  const draftId = useAppStore.getState().createDraftSession('/projects/example');
  const { [draftId]: draft } = useAppStore.getState().sessions;
  const now = Date.now();
  const task = (id: string, title: string, provider: AgentProvider, sessionModel: string): SessionView => ({
    ...draft, id, title, provider, model: sessionModel, isDraft: false, status: 'completed', createdAt: now, updatedAt: now,
    messages: [{ type: 'user_prompt', prompt: 'Rename the settings page.', createdAt: now } as unknown as SessionView['messages'][number]],
  });
  useAppStore.setState({
    connected: true, sessionsLoaded: true, sidebarCollapsed: false, sidebarWidth: 250,
    sessions: { claude: task('claude', 'Rename the settings page', 'claude', 'sonnet'), kimi: task('kimi', 'Tidy the release notes', 'kimi', 'kimi-fast') },
  });
  useAppStore.getState().setTheme(query.get('theme') === 'dark' ? 'dark' : 'light');
  if (query.get('view') === 'task') qa.openSession('claude');
  else if (query.get('view') === 'new') qa.openNewTask();
  else qa.openProviders();
  document.documentElement.dataset.qaReady = 'true';
}
void start();

/** Runs every check in this window; the result is read off the page. */
(window as unknown as { runChecks: () => Promise<string[]> }).runChecks = async () => {
  const lines: string[] = [];
  const { runProviderChecks } = await import('./providers-settings.checks');
  try {
    await runProviderChecks(qa, (line) => lines.push(line));
    lines.push('DONE');
  } catch (error) {
    lines.push(`FAIL ${error instanceof Error ? error.message : String(error)}`);
  }
  document.documentElement.dataset.qaResult = lines.join('\n');
  return lines;
};
if (query.has('run')) {
  void (async () => {
    while (!document.documentElement.dataset.qaReady) await new Promise((resolve) => setTimeout(resolve, 50));
    await (window as unknown as { runChecks: () => Promise<string[]> }).runChecks();
  })();
}
