// Main bot Markdown task links: show live session.title (following renames)
// and the task's number after it, fall back to original link text when
// missing or untitled, and leave other links and conversations untouched.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import { MAIN_BOT_INSTRUCTIONS } from '../../src/shared/main-bot';
import { createSessionLink, createTaskLink, extractSessionLinks, parseSessionLink, parseSessionReference, parseTaskLink, parseTaskReferenceLink } from '../../src/shared/session-links';
import { MarkdownSessionLink } from '../../src/ui/components/main-bot/MainBotTaskChip';
import { MainBotTaskLine } from '../../src/ui/components/main-bot/MainBotTaskLine';
import { useBotStore } from '../../src/ui/store/useBotStore';
import { useAppStore } from '../../src/ui/store/useAppStore';

const MAIN_ID = 'ce3f53aa-7278-4fc6-bdb5-54bd5b868112';
const TASK_488 = 'c8c09875-2a50-4c5f-94ab-ddcc5f93ba43';
const TASK_487 = '3d4498ef-26e8-458a-8eae-ece28fd3165a';
const TASK_UNTITLED = '11111111-1111-4111-8111-111111111111';
const TASK_MISSING = '99999999-9999-4999-8999-999999999999';
// A task on another Mac, by the id this Mac keeps for it: `rh-<host key>-<its id there>`.
const TASK_REMOTE = 'rh-aaaaaaaaaaaa-22222222-2222-4222-8222-222222222222';
const TASK_REMOTE_GONE = 'rh-aaaaaaaaaaaa-99999999-9999-4999-8999-999999999999';
const NUMBER_488 = '<span class="flex-shrink-0 font-normal tabular-nums text-[var(--text-muted)]" data-main-bot-task-number="true">#488</span>';

// In Node SSR (renderToStaticMarkup), React calls useSyncExternalStore's
// getServerSnapshot, which Zustand v5 binds to api.getInitialState(). Route
// server snapshots to getSnapshot so tests exercise the same live store reads
// and subscriptions used in the browser renderer.
type StoreHookCapture = {
  subscribe: (onStoreChange: () => void) => () => void;
  getSnapshot: () => unknown;
};
let capturedHooks: StoreHookCapture[] = [];
const origUseSyncExternalStore = React.useSyncExternalStore;
(React as { useSyncExternalStore: typeof React.useSyncExternalStore }).useSyncExternalStore = ((
  subscribe: (onStoreChange: () => void) => () => void,
  getSnapshot: () => unknown,
  _getServerSnapshot?: () => unknown
) => {
  capturedHooks.push({ subscribe, getSnapshot });
  return origUseSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}) as typeof React.useSyncExternalStore;

const app = useAppStore.getState();
const draftId = app.createDraftSession('/projects/coworker');
const baseSession = useAppStore.getState().sessions[draftId];
const now = Date.now();

useAppStore.setState({
  mainBotSessionId: MAIN_ID,
  activeSessionId: MAIN_ID,
  sessions: {
    [MAIN_ID]: {
      ...baseSession,
      id: MAIN_ID,
      isDraft: false,
      isChat: true,
      title: 'Aegis',
      status: 'idle',
      messages: [],
      permissionRequests: [],
      updatedAt: now,
      createdAt: now - 10_000,
    },
    [TASK_488]: {
      ...baseSession,
      id: TASK_488,
      number: 488,
      isDraft: false,
      title: '评估侧边栏能否移除 Active',
      status: 'completed',
      messages: [],
      permissionRequests: [],
      updatedAt: now,
      createdAt: now - 5_000,
    },
    [TASK_487]: {
      ...baseSession,
      id: TASK_487,
      isDraft: false,
      title: '去掉 Agent 切换时可见的交接摘要',
      status: 'completed',
      messages: [],
      permissionRequests: [],
      updatedAt: now,
      createdAt: now - 6_000,
    },
    [TASK_UNTITLED]: {
      ...baseSession,
      id: TASK_UNTITLED,
      isDraft: false,
      title: '   ',
      status: 'running',
      messages: [],
      permissionRequests: [],
      updatedAt: now,
      createdAt: now - 4_000,
    },
    // A task on another device, which that device numbered 488 too.
    [TASK_REMOTE]: {
      ...baseSession,
      id: TASK_REMOTE,
      number: 488,
      device: { id: 'aaaaaaaaaaaa', name: 'Remote host', online: true },
      isDraft: false,
      title: 'Run the nightly regression',
      status: 'completed',
      messages: [],
      permissionRequests: [],
      updatedAt: now,
      createdAt: now - 3_000,
    },
  },
});

const renderInSession = (chatSessionId: string | null, content: string) =>
  renderToStaticMarkup(
    <ReactMarkdown
      urlTransform={(url) => (parseTaskLink(url) ? url : defaultUrlTransform(url))}
      components={{
        a: ({ href, children }) => {
          const linkedSessionId = href ? parseTaskLink(href) : null;
          if (href && linkedSessionId) {
            return (
              <MarkdownSessionLink href={href} sessionId={linkedSessionId} chatSessionId={chatSessionId}>
                {children}
              </MarkdownSessionLink>
            );
          }
          return (
            <a href={href} className="md-plain-link">
              {children}
            </a>
          );
        },
      }}
    >
      {content}
    </ReactMarkdown>
  );

// A bot send has no separate row, even before ownership loads. The answer's
// Markdown task links below still render and open those same tasks.
{
  const message = (sessionId: string, resultText: string | null = JSON.stringify({ sessionId }), failed = false) =>
    renderToStaticMarkup(
      <MainBotTaskLine toolName="mcp__aegis-sessions__message_task" input={{ task: sessionId }}
        resultText={resultText} failed={failed} pending={resultText === null} />
    );
  assert.equal(message(TASK_488), '');
  useBotStore.setState({
    loaded: true,
    tasks: [TASK_488, TASK_487].map((sessionId, i) => ({
      sessionId, botId: 'bot-' + i, givenBy: 'aegis', createdAt: now,
    })),
  });
  assert.equal(message(TASK_488), '');
  assert.equal(message(TASK_487), '');
  assert.match(message(TASK_488, null), /sending to/);
  assert.match(message(TASK_488, 'Mac is offline.', true), /data-main-bot-message-error="true">Mac is offline\./);
  assert.match(message(TASK_REMOTE), /aria-label="Aegis sent to Run the nightly regression"/);
}

// 1. Screenshot shorthand links in the main bot chat render the live full task title + status icon.
{
  const html1 = renderInSession(
    MAIN_ID,
    `[Hano 的评估](aegis://sessions/${TASK_488})发现，Bots 和 Active 目前没有重复列任务。`
  );
  assert.ok(html1.includes(`data-main-bot-task-link="${TASK_488}"`), html1);
  assert.ok(html1.includes('class="md-app-link md-task-link"'), html1);
  assert.ok(html1.includes('class="md-task-link-icon"'), html1);
  assert.ok(html1.includes('aria-label="Completed"'), html1);
  assert.ok(html1.includes('title="评估侧边栏能否移除 Active #488"'), html1);
  // The title stays whole as the label; the task's number follows it as a detail of its own, inside the link.
  assert.ok(html1.includes(`<span class="md-link-label">评估侧边栏能否移除 Active</span> ${NUMBER_488}</a>`), html1);
  assert.ok(!html1.includes('Hano 的评估'), 'shorthand label is replaced by live session title');

  const html2 = renderInSession(
    MAIN_ID,
    `已让 Hano [接着评估](aegis://sessions/${TASK_488})，看是否保留 New Task。`
  );
  assert.ok(html2.includes('<span class="md-link-label">评估侧边栏能否移除 Active</span>'), html2);
  assert.ok(!html2.includes('接着评估'), html2);

  const html3 = renderInSession(
    MAIN_ID,
    `Hano 汇报已在[交接摘要任务](aegis://sessions/${TASK_487})中修复。`
  );
  assert.ok(html3.includes(`data-main-bot-task-link="${TASK_487}"`), html3);
  // A task without a number is named as before.
  assert.ok(html3.includes('<span class="md-link-label">去掉 Agent 切换时可见的交接摘要</span></a>'), html3);
  assert.ok(html3.includes('title="去掉 Agent 切换时可见的交接摘要"'), html3);
  assert.ok(!html3.includes('data-main-bot-task-number'), html3);
  assert.ok(!html3.includes('交接摘要任务'), html3);

  // A task on another device keeps its title and state, and takes no number here: this device's #488 is another task.
  const remoteHtml = renderInSession(MAIN_ID, `[the nightly run](aegis://sessions/${TASK_REMOTE}) 已完成。`);
  assert.ok(remoteHtml.includes(`data-main-bot-task-link="${TASK_REMOTE}"`), remoteHtml);
  assert.ok(remoteHtml.includes('<span class="md-link-label">Run the nightly regression</span></a>'), remoteHtml);
  assert.ok(!remoteHtml.includes('data-main-bot-task-number'), remoteHtml);
  // Its link keeps its target and carries the state the sidebar shows for it.
  assert.ok(remoteHtml.includes(`href="aegis://sessions/${TASK_REMOTE}"`), remoteHtml);
  assert.ok(remoteHtml.includes('class="md-task-link-icon"'), remoteHtml);
  assert.ok(remoteHtml.includes('aria-label="Completed"'), remoteHtml);
}

// 1b. Which links name a task: a session here, or one on another Mac by the
// id this Mac keeps for it. The public session link stays this Mac's only.
{
  assert.equal(parseTaskLink(`aegis://sessions/${TASK_488}`), TASK_488);
  assert.equal(parseTaskLink(`aegis://sessions/${TASK_REMOTE}`), TASK_REMOTE);
  assert.equal(parseTaskLink(`aegis://sessions/${TASK_REMOTE.toUpperCase().replace('RH-', 'rh-')}`), TASK_REMOTE);
  assert.equal(parseSessionLink(`aegis://sessions/${TASK_REMOTE}`), null, 'not a link another app or read_session can follow');
  for (const bad of [
    'aegis://sessions/rh-aaaaaaaaaaaa-s1',
    'aegis://sessions/rh-aaaaaaaaaaa-22222222-2222-4222-8222-222222222222',
    `aegis://sessions/${TASK_REMOTE}/more`,
    `aegis://sessions/${TASK_REMOTE}?x=1`,
    `aegis://user@sessions/${TASK_REMOTE}`,
    `https://example.com/aegis://sessions/${TASK_REMOTE}`,
    `javascript:aegis://sessions/${TASK_REMOTE}`,
  ]) assert.equal(parseTaskLink(bad), null, bad);
  // The link the bot is given for a task is one this reads back; an id of another shape gets none.
  assert.equal(createTaskLink(TASK_488), `aegis://sessions/${TASK_488}`);
  assert.equal(createTaskLink(TASK_REMOTE), `aegis://sessions/${TASK_REMOTE}`);
  assert.equal(parseTaskLink(createTaskLink(TASK_REMOTE)!), TASK_REMOTE);
  for (const none of ['rh-aaaaaaaaaaaa-s1', 'bot-chat-1', '', `${TASK_REMOTE}/x`, `x${TASK_488}`]) assert.equal(createTaskLink(none), null, none);
  assert.equal(parseTaskReferenceLink(`[[server] Deploy](aegis://sessions/${TASK_REMOTE})`), TASK_REMOTE);
  assert.equal(parseTaskReferenceLink(`<aegis://sessions/${TASK_REMOTE}>`), TASK_REMOTE);
  // What other apps, the composer and read_session go by stays this Mac's sessions only.
  assert.throws(() => createSessionLink(TASK_REMOTE), /Invalid conversation ID/);
  assert.equal(parseSessionReference(`[Deploy](aegis://sessions/${TASK_REMOTE})`), null);
  assert.deepEqual(extractSessionLinks(`see aegis://sessions/${TASK_REMOTE} for it`), []);
  const linksIpc = readFileSync(new URL('../../src/electron/ipc/session-links.ts', import.meta.url), 'utf8');
  assert.ok(!/parseTaskLink|createTaskLink|parseTaskReferenceLink/.test(linksIpc), 'the link another app opens is not read as a task link');
  assert.match(linksIpc, /export function queueSessionLink\(url: string\): boolean \{\n  if \(!parseSessionLink\(url\)\) return false;/);
  assert.match(linksIpc, /export function openSessionLink\(url: string\): boolean \{\n  const sessionId = parseSessionLink\(url\);/);
  // The window never goes to an aegis: address: a link kept for the chat's own click is dropped when anything else follows it.
  const mainProcess = readFileSync(new URL('../../src/electron/main.ts', import.meta.url), 'utf8');
  assert.ok(mainProcess.includes("if (/^aegis:/i.test(url)) { event.preventDefault(); queueSessionLink(url); return; }"), 'will-navigate cancels every aegis: address');
  assert.ok(mainProcess.includes("if (queueSessionLink(url)) return { action: 'deny' };") && mainProcess.includes("return { action: 'deny' };\n  });"), 'no window opens for one');
  const reference = readFileSync(new URL('../../src/electron/libs/session-reference.ts', import.meta.url), 'utf8');
  assert.ok(!/parseTaskLink|parseTaskReferenceLink/.test(reference), 'read_session takes no task on another Mac');
  // The chat's Markdown goes by the same reading, for the link and for keeping its target.
  const markdown = readFileSync(new URL('../../src/ui/render/markdown.tsx', import.meta.url), 'utf8');
  assert.match(markdown, /urlTransform=\{url => parseTaskLink\(url\) \|\|/);
  assert.match(markdown, /const linkedSessionId = href \? parseTaskLink\(href\) : null;/);
  // Without it the target is dropped as unsafe, and the link is one that goes nowhere.
  assert.equal(defaultUrlTransform(`aegis://sessions/${TASK_REMOTE}`), '');
}

// 2. Live session rename notifies MarkdownSessionLink's store subscription and
// updates existing main bot chat links without migrating history.
{
  capturedHooks = [];
  renderInSession(
    MAIN_ID,
    `[Hano 的评估](aegis://sessions/${TASK_488})发现，Bots 和 Active 目前没有重复列任务。`
  );
  const titleHook = capturedHooks.find((hook) => hook.getSnapshot() === '评估侧边栏能否移除 Active');
  assert.ok(titleHook, 'MarkdownSessionLink subscribes to live session title');

  let notifications = 0;
  const unsub = titleHook.subscribe(() => {
    notifications += 1;
  });
  useAppStore.getState().handleServerEvent({
    type: 'session.renamed',
    payload: {
      sessionId: TASK_488,
      title: '侧边栏 Active 精简方案',
      updatedAt: now + 1_000,
    },
  });
  unsub();

  assert.ok(notifications > 0, 'store subscription fires on session.renamed');
  assert.equal(titleHook.getSnapshot(), '侧边栏 Active 精简方案');
  const renamedHtml = renderInSession(
    MAIN_ID,
    `[Hano 的评估](aegis://sessions/${TASK_488})发现，Bots 和 Active 目前没有重复列任务。`
  );
  // A rename changes the title; the number is the task's for good.
  assert.ok(renamedHtml.includes('title="侧边栏 Active 精简方案 #488"'), renamedHtml);
  assert.ok(renamedHtml.includes(`<span class="md-link-label">侧边栏 Active 精简方案</span> ${NUMBER_488}</a>`), renamedHtml);
  assert.ok(!renamedHtml.includes('评估侧边栏能否移除 Active'), renamedHtml);
}

// 3. Missing task or blank session title preserves original link text.
{
  const missingHtml = renderInSession(
    MAIN_ID,
    `参考[已删除的旧任务](aegis://sessions/${TASK_MISSING})。`
  );
  assert.ok(!missingHtml.includes('data-main-bot-task-link'), missingHtml);
  assert.ok(!missingHtml.includes('md-task-link-icon'), missingHtml);
  assert.ok(missingHtml.includes('class="md-app-link"'), missingHtml);
  assert.ok(missingHtml.includes('<span class="md-link-label">已删除的旧任务</span>'), missingHtml);
  assert.ok(!missingHtml.includes('data-main-bot-task-number'), missingHtml);

  const untitledHtml = renderInSession(
    MAIN_ID,
    `正在运行[保留原链接文字](aegis://sessions/${TASK_UNTITLED})。`
  );
  assert.ok(untitledHtml.includes(`data-main-bot-task-link="${TASK_UNTITLED}"`), untitledHtml);
  assert.ok(untitledHtml.includes('class="md-task-link-icon"'), untitledHtml);
  assert.ok(untitledHtml.includes('aria-label="Running"'), untitledHtml);
  assert.ok(untitledHtml.includes('<span class="md-link-label">保留原链接文字</span>'), untitledHtml);
  assert.ok(!untitledHtml.includes('title=""'), untitledHtml);
}

// 4. Non-main-bot conversations and ordinary Markdown links keep their original behavior.
{
  const nonMainHtml = renderInSession(
    TASK_487,
    `查看[Hano 的评估](aegis://sessions/${TASK_488})。`
  );
  assert.ok(!nonMainHtml.includes('data-main-bot-task-link'), nonMainHtml);
  assert.ok(!nonMainHtml.includes('md-task-link-icon'), nonMainHtml);
  assert.ok(nonMainHtml.includes('class="md-app-link"'), nonMainHtml);
  assert.ok(nonMainHtml.includes('<span class="md-link-label">Hano 的评估</span>'), nonMainHtml);
  assert.ok(!nonMainHtml.includes('data-main-bot-task-number'), nonMainHtml);

  const webHtml = renderInSession(
    MAIN_ID,
    '查看 [Aegis 文档](https://example.com/docs) 了解更多。'
  );
  assert.ok(!webHtml.includes('data-main-bot-task-link'), webHtml);
  assert.ok(webHtml.includes('href="https://example.com/docs"'), webHtml);
  assert.ok(webHtml.includes('Aegis 文档'), webHtml);
}

// 5. Link clickability: recognized main-bot task links open beside the chat
// (or full-screen with ⌘/Ctrl), while missing/non-main links call openExternalUrl.
{
  const externalOpened: string[] = [];
  (globalThis as { window?: unknown }).window = {
    electron: {
      openExternalUrl: async (url: string) => {
        externalOpened.push(url);
        return { ok: true };
      },
    },
  };

  const captureAnchor = (props: Parameters<typeof MarkdownSessionLink>[0]) => {
    let element: React.ReactElement<{ href?: string; onClick?: (event: { preventDefault: () => void; metaKey: boolean; ctrlKey: boolean }) => void }> | null = null;
    function Probe() {
      element = MarkdownSessionLink(props) as typeof element;
      return element;
    }
    renderToStaticMarkup(<Probe />);
    assert.ok(element && typeof element.props.onClick === 'function', 'rendered anchor has onClick handler');
    return element;
  };

  // Click on recognized task link opens task beside main bot chat without leaving MAIN_ID.
  useAppStore.setState({
    activeSessionId: MAIN_ID,
    rightUtilityPanelHidden: true,
    activeRightUtilityTab: null,
    rightUtilityTabs: [],
  });
  const taskLink = captureAnchor({
    href: `aegis://sessions/${TASK_488}`,
    sessionId: TASK_488,
    chatSessionId: MAIN_ID,
    children: 'Hano 的评估',
  });
  let prevented = false;
  taskLink.props.onClick!({ preventDefault: () => { prevented = true; }, metaKey: false, ctrlKey: false });
  assert.equal(prevented, true);
  assert.equal(useAppStore.getState().activeSessionId, MAIN_ID);
  assert.equal(useAppStore.getState().rightUtilityPanelHidden, false);
  assert.equal(useAppStore.getState().activeRightUtilityTab, `task:${TASK_488}`);
  assert.ok(useAppStore.getState().rightUtilityTabs.includes(`task:${TASK_488}`));
  assert.deepEqual(externalOpened, []);

  // Cmd+Click on recognized task link opens full task session.
  let metaPrevented = false;
  taskLink.props.onClick!({ preventDefault: () => { metaPrevented = true; }, metaKey: true, ctrlKey: false });
  assert.equal(metaPrevented, true);
  assert.equal(useAppStore.getState().activeSessionId, TASK_488);

  // Missing task link in main bot chat falls back to openExternalUrl.
  useAppStore.setState({ activeSessionId: MAIN_ID, rightUtilityPanelHidden: true, activeRightUtilityTab: null, rightUtilityTabs: [], rightPanelBySessionId: {} });
  const missingLink = captureAnchor({
    href: `aegis://sessions/${TASK_MISSING}`,
    sessionId: TASK_MISSING,
    chatSessionId: MAIN_ID,
    children: '已删除的旧任务',
  });
  let missingPrevented = false;
  missingLink.props.onClick!({ preventDefault: () => { missingPrevented = true; }, metaKey: false, ctrlKey: false });
  assert.equal(missingPrevented, true);
  assert.equal(useAppStore.getState().activeRightUtilityTab, null);
  assert.deepEqual(externalOpened, [`aegis://sessions/${TASK_MISSING}`]);

  // A link to a task on another Mac opens it beside the chat, as its chip does.
  useAppStore.setState({ activeSessionId: MAIN_ID, rightUtilityPanelHidden: true, activeRightUtilityTab: null, rightUtilityTabs: [], rightPanelBySessionId: {} });
  const remoteLink = captureAnchor({
    href: `aegis://sessions/${TASK_REMOTE}`,
    sessionId: TASK_REMOTE,
    chatSessionId: MAIN_ID,
    children: 'Run the nightly regression',
  });
  remoteLink.props.onClick!({ preventDefault: () => {}, metaKey: false, ctrlKey: false });
  assert.equal(useAppStore.getState().activeSessionId, MAIN_ID);
  assert.equal(useAppStore.getState().rightUtilityPanelHidden, false);
  assert.equal(useAppStore.getState().activeRightUtilityTab, `task:${TASK_REMOTE}`);

  // One that is not listed here now (that Mac is away, or the task is gone there) is not handed to the main process, which has no session of that id.
  useAppStore.setState({ activeSessionId: MAIN_ID, rightUtilityPanelHidden: true, activeRightUtilityTab: null, rightUtilityTabs: [], rightPanelBySessionId: {} });
  const goneHtml = renderInSession(MAIN_ID, `[the old run](aegis://sessions/${TASK_REMOTE_GONE}) 已完成。`);
  assert.ok(!goneHtml.includes('data-main-bot-task-link'), goneHtml);
  assert.ok(goneHtml.includes('<span class="md-link-label">the old run</span>'), goneHtml);
  const goneLink = captureAnchor({
    href: `aegis://sessions/${TASK_REMOTE_GONE}`,
    sessionId: TASK_REMOTE_GONE,
    chatSessionId: MAIN_ID,
    children: 'the old run',
  });
  let gonePrevented = false;
  goneLink.props.onClick!({ preventDefault: () => { gonePrevented = true; }, metaKey: false, ctrlKey: false });
  assert.equal(gonePrevented, true);
  assert.equal(useAppStore.getState().activeRightUtilityTab, null);
  assert.equal(useAppStore.getState().activeSessionId, MAIN_ID);
  assert.deepEqual(externalOpened, [`aegis://sessions/${TASK_MISSING}`]);

  // In another conversation it opens as the task itself, as a link to a task here does.
  const remoteElsewhere = captureAnchor({
    href: `aegis://sessions/${TASK_REMOTE}`,
    sessionId: TASK_REMOTE,
    chatSessionId: TASK_487,
    children: 'Run the nightly regression',
  });
  remoteElsewhere.props.onClick!({ preventDefault: () => {}, metaKey: false, ctrlKey: false });
  assert.equal(useAppStore.getState().activeSessionId, TASK_REMOTE);
  assert.deepEqual(externalOpened, [`aegis://sessions/${TASK_MISSING}`]);
  useAppStore.setState({ activeSessionId: MAIN_ID });

  // Non-main-bot chat session link falls back to openExternalUrl.
  const nonMainLink = captureAnchor({
    href: `aegis://sessions/${TASK_488}`,
    sessionId: TASK_488,
    chatSessionId: TASK_487,
    children: 'Hano 的评估',
  });
  let nonMainPrevented = false;
  nonMainLink.props.onClick!({ preventDefault: () => { nonMainPrevented = true; }, metaKey: false, ctrlKey: false });
  assert.equal(nonMainPrevented, true);
  assert.deepEqual(externalOpened, [`aegis://sessions/${TASK_MISSING}`, `aegis://sessions/${TASK_488}`]);
}

// 6. Main bot prompt explicitly requires exact full titles in natural sentences, not shorthand or verb phrases.
{
  assert.match(MAIN_BOT_INSTRUCTIONS, /exact full title/i);
  assert.match(MAIN_BOT_INSTRUCTIONS, /natural sentence/i);
  assert.match(MAIN_BOT_INSTRUCTIONS, /Never use a shorthand, nickname or verb phrase/i);
  assert.match(MAIN_BOT_INSTRUCTIONS, /\[exact title\]\(aegis:\/\/sessions\/<id>\)/);
  // The link is the one a result gives, also for a task on another Mac, and is not made up from an id.
  assert.match(MAIN_BOT_INSTRUCTIONS, /a task on another Mac has one too/);
  assert.match(MAIN_BOT_INSTRUCTIONS, /never make a link up from an id/);
}

console.log('main-bot-task-link: live title, task number, rename sync, clickability, fallbacks and prompt rules ok');
