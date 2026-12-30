import React from 'react';
import { createRoot } from 'react-dom/client';
import '/src/ui/index.css';
import { AppearancePreferences } from '/src/ui/components/AppearancePreferences';
// Real renderer and stores. Only the desktop bridge and test conversations are local fixtures.
import { App } from '/src/ui/App';
import { useAppStore as store } from '/src/ui/store/useAppStore';
import { useBotStore } from '/src/ui/store/useBotStore';
import { useSessionOrganizationStore } from '/src/ui/store/useSessionOrganizationStore';
import { useWindowInFront } from '/src/ui/utils/window-focus';
import { openTask } from '/src/ui/utils/task-state';

localStorage.setItem('aegis-onboarding-complete', '1');
localStorage.setItem('cowork.rightUtilityPanelWidth', '406');
const noop = () => {};
const org = { sessions: { d1: { unread: true } }, sections: [], projectSources: {} };
window.electron = {
  getSessionUserPrompts: async () => [],
  getProjectTree: async () => [],
  getGitChanges: async () => [],
  getGitOverview: async () => ({ error: 'not-a-repo' }),
  ...Object.fromEntries(
    'Kimi Qoder Pi Minimax Antigravity Deepseek Mimo Codex Grok Devin Bubble'
      .split(' ')
      .map((key) => [
        'get' + key + 'ModelConfig',
        async () => ({ defaultModel: null, options: [], availableModels: [] }),
      ]),
  ),
  followUps: { list: async () => [] },
  getOpencodeModelConfig: async () => ({ options: [], availableModels: [] }),
  workflows: { list: async () => [] },
  designMode: { onEvent: () => noop },
  getMainBotSessionId: async () => 'main',
  getClaudeModelConfig: async () => ({ defaultModel: null, options: [] }),
  onServerEvent: () => noop,
  readAttachmentPreview: async () =>
    'data:image/svg+xml,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160"><rect width="160" height="160" fill="#eef3ff"/><circle cx="80" cy="80" r="44" fill="#7976de"/></svg>',
    ),
  setTheme: async () => {},
  sendClientEvent(event) {
    if (event.type !== 'session.continue') return;
    const { sessionId, prompt } = event.payload;
    window.qa.sent = sessionId;
    const { handleServerEvent } = store.getState();
    handleServerEvent({ type: 'stream.user_prompt', payload: { sessionId, prompt, createdAt: Date.now() } });
    const reply = () =>
      handleServerEvent({
        type: 'stream.message',
        payload: { sessionId, message: { ...say('收到，我会再核对一次。'), createdAt: Date.now() } },
      });
    if (location.hash !== '#demo') return reply();
    const status = (status) => handleServerEvent({ type: 'session.status', payload: { sessionId, status } });
    status('running');
    const chunks = ['收到，', '我会', '再核对', '一次。'];
    const token = {};
    window.qa.turns.set(sessionId, token);
    const send = (event) =>
      handleServerEvent({ type: 'stream.message', payload: { sessionId, message: { type: 'stream_event', event } } });
    const active = () =>
      window.qa.turns.get(sessionId) === token && store.getState().sessions[sessionId].status === 'running';
    chunks.forEach((text, index) =>
      setTimeout(
        () => {
          if (active()) send({ type: 'content_block_delta', delta: { type: 'text_delta', text } });
        },
        1600 + index * 260,
      ),
    );
    setTimeout(() => {
      if (!active()) return;
      send({ type: 'content_block_stop' });
      reply();
      status('completed');
    }, 2700);
  },
  onWindowShellState: () => noop,
  getWindowShellState: async () => ({ rounded: false, fullScreen: false, focused: true }),
  getSessionOrganization: async () => org,
  onSessionOrganizationChanged: () => noop,
  changeSessionOrganization: async (change) => ({
    ...org,
    sessions: { [change.sessionId]: { unread: change.unread } },
  }),
  getUserProfile: async () => ({ displayName: 'Bubble', handle: 'bubble' }),
  listSidebarPullRequests: async () => ({}),
  getAgentRuntimeDirectory: async () => ({ entries: [], readyCount: 1, checkedAt: Date.now() }),
  getEnvironmentEditorLaunchers: async () => [],
  getTerminalShellOptions: async () => [],
  saveUiResumeState: noop,
  getUiResumeState: () => null,
};
const id = store.getState().createDraftSession('/projects/coworker');
const base = store.getState().sessions[id];
const now = Date.now();
const task = '公众号与小红书发布模板',
  styles = 'Design Space Styles';
let serial = 0;
const ask = (prompt, extra = {}) => ({
  type: 'user_prompt',
  prompt,
  createdAt: now - 100000 + serial++ * 2500,
  ...extra,
});
const say = (text) => ({
  type: 'assistant',
  uuid: 'a' + serial,
  createdAt: now - 100000 + serial++ * 2500,
  message: { role: 'assistant', content: [{ type: 'text', text }] },
});
const start = (sessionId, title, bot) => [
  {
    ...say(''),
    message: {
      role: 'assistant',
      content: [{ type: 'tool_use', name: 'start_task', id: sessionId, input: { title, bot } }],
    },
  },
  {
    type: 'user',
    message: {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: sessionId, content: JSON.stringify({ sessionId, title, bot }) }],
    },
  },
];
const why = '我想知道的是这些 style 设计风格是怎么来的呢';
const answer =
  '**这 10 套风格是在 Aegis 项目里由 Claude 直接写出来的原创定义。**\n\n10 月 11 日先做了 6 套，25 日扩至 10 套。最近补了 20 个 Web 和移动端示例。';
const result =
  '已将公众号和小红书模板编辑页改成**可自由拖动、缩放的画布**，移除滚动条，支持 Fit，发布预览保留正常阅读滚动。';
const main = [
  ask('让 DiDo 直接改，公众号和小红书的模板编辑页都用画布。'),
  ...start('d1', task, 'DiDo'),
  say('已让 DiDo 直接修改，完成后会附上实测截图和交互验证结果。'),
  ask(why),
  ...start('b1', styles, 'Bob'),
  say('Bob 核对了开发记录。' + answer),
  ask('我是想问这个内置风格是你自己造的吗 还是用了公开的素材'),
  say('风格名称、配色、字体搭配和布局规则都是 Claude 自己设计的。公开素材只用了开源字体和 Tabler Icons 图标。'),
  ask('Task report: ' + task, {
    workflowPrompt: 'follow-up',
    reportTasks: [{ sessionId: 'd1', title: task, botId: 'dido' }],
  }),
  say(result),
];
const thread = [
  ask('这里应该是画布吧，为什么还要滚动？', {
    attachments: [{ id: 'fixture', kind: 'image', name: 'preview.svg', path: '/fixture/preview.svg' }],
  }),
  say('编辑页复用了预览的滚动容器。建议沿用 Design Space 的画布，支持拖动、缩放和 Fit。'),
  ask('公众号和小红书都改成画布，支持拖动、缩放和 Fit。发布预览保留正常滚动。'),
  say(
    result +
      '\n\n- 鼠标直接拖动画板或灰色背景，支持空格拖动。\n- 双指、滚轮平移，捏合时以光标为中心缩放。\n- Fit 适配公众号阅读宽度或完整小红书卡片。\n\n触控板捏合只做了模拟验证。',
  ),
];
const bot = (id, name, avatarShape, avatarColor) => ({
  id,
  sessionId: id,
  name,
  avatarShape,
  avatarColor,
  role: 'Developer',
  provider: 'claude',
});
useBotStore.setState({
  loaded: true,
  bots: [bot('bob', 'Bob', 'squircle', 'blue'), bot('dido', 'DiDo', 'egg', 'purple')],
  tasks: [
    { sessionId: 'd1', botId: 'dido' },
    { sessionId: 'b1', botId: 'bob' },
  ],
});
const session = (id, title, messages, number) => ({
  ...base,
  replyBot: useBotStore
    .getState()
    .bots.find(
      (b) => b.sessionId === id || useBotStore.getState().tasks.some((t) => t.sessionId === id && t.botId === b.id),
    ),
  botConversationId: number ? undefined : id,
  id,
  title,
  isChat: !number,
  isDraft: false,
  hydrated: true,
  historyLoaded: true,
  status: 'completed',
  messages,
  number,
  provider: 'claude',
  createdAt: now,
  updatedAt: now,
  permissionRequests: [],
});
const sessions = {
  main: session('main', 'Aegis', main),
  d1: session('d1', task, thread, 635),
  b1: session('b1', styles, [ask(why), say(answer)], 637),
  dido: session('dido', 'DiDo', [
    ask('捏合缩放也验证了吗？'),
    say('目前只模拟了捏合手势。真机上还需要确认缩放中心是否跟着光标。'),
  ]),
  bob: session('bob', 'Bob', [
    ask(why),
    say(answer),
    ask('那公开素材呢？'),
    say('用到的公开素材是开源字体和 Tabler Icons。配色、布局和组件规则来自项目自己的风格定义。'),
  ]),
  plain: session('plain', '检查发布预览', thread.slice(2), 638),
};
store.setState({
  connected: true,
  sessionsLoaded: true,
  sidebarCollapsed: false,
  sidebarWidth: 244,
  activeSessionId: 'main',
  mainBotSessionId: 'main',
  sessions,
  showNewSession: false,
});
store.getState().setActiveSession('main');
store.getState().setTheme('light');
useWindowInFront.setState(true);
window.qa = {
  bots: useBotStore,
  turns: new Map(),
  store,
  openTask,
  org: useSessionOrganizationStore,
  update(id, status) {
    const current = store.getState().sessions;
    store.setState({
      sessions: {
        ...current,
        [id]: {
          ...current[id],
          status: status === 'waiting' ? 'running' : status,
          permissionRequests:
            status === 'waiting'
              ? [{ id: 'pending', toolName: 'Read', input: { path: 'preview.txt' }, createdAt: Date.now() }]
              : [],
          messages: status === 'running' ? [...sessions[id].messages, ask('请再核对一下')] : sessions[id].messages,
        },
      },
    });
  },
};
createRoot(document.getElementById('root')).render(
  <AppearancePreferences>
    <App />
  </AppearancePreferences>,
);
