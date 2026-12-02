// Live desktop E2E. Requires logged-in providers. See probe:workflow-mentions in package.json.
// A fresh app profile and disposable Git repo are used for each invocation.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';
const require = createRequire(import.meta.url);
const { _electron } = require('playwright-core');
const root = process.cwd();
const temp = await mkdtemp(path.join(os.tmpdir(), 'workflow-mentions-'));
const repo = path.join(temp, 'arithmetic');
const profile = path.join(temp, 'profile');
const capture = process.env.QA_CAPTURE || path.join(root, 'output/playwright/workflow-mentions');
await Promise.all([mkdir(repo), mkdir(profile), mkdir(capture, { recursive: true })]);
await writeFile(
  path.join(profile, 'renderer-state.json'),
  JSON.stringify({ 'aegis-onboarding-complete': '1', 'cowork.preferredProvider': 'codex' }),
);
const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
git('init', '-q');
const math = path.join(repo, 'math.cjs');
await writeFile(math, 'exports.add = (a, b) => a + b;\n');
git('add', '.');
git('-c', 'user.name=QA', '-c', 'user.email=qa@localhost', 'commit', '-qm', 'init');
const buggy = 'exports.add = (a, b) => a + b;\nexports.multiply = (a, b) => a + b;\n';
await writeFile(math, buggy);
console.log('Test profile and repo:', temp);
const server = await createServer({ server: { port: 0, strictPort: false, hmr: false, watch: { ignored: ['**/*'] } } });
await server.listen();
let reviewer = process.env.WORKFLOW_REVIEWER;
const plannerModel = process.env.WORKFLOW_PLANNER_MODEL || 'gpt-6.2-astra';
const cases = (process.env.WORKFLOW_CASES || 'composer,unconfigured,review,fix,sequence,parallel,proposal,saved,question,ambiguous').split(
  ',',
);
let app, page;
async function openDesktop() {
  app = await _electron.launch({
    executablePath: require('electron'),
    args: [root],
    env: {
      ...process.env,
      DEV_SERVER_URL: server.resolvedUrls.local[0],
      AEGIS_USER_DATA_DIR: profile,
      AEGIS_E2E: '1',
    },
    timeout: 60000,
  });
  page = await app.firstWindow();
  await page.waitForFunction(() => window.electron?.workflows);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1220, 850));
  page.on('console', (m) => {
    if (m.type() === 'error') console.warn('UI:', m.text().slice(0, 2500));
  });
  page.on('pageerror', (e) => console.warn('Renderer:', e.message));
}
try {
  await openDesktop();
  const ready = await page.evaluate(async () =>
    (await window.electron.getAgentRuntimeDirectory()).entries.map((e) => [e.provider, e.state]),
  );
  console.log('Runtime readiness', JSON.stringify(ready));
  reviewer ??= ['DeepSeek', 'Claude', 'MiMo', 'Bubble', 'Kimi', 'Codex'].find((name) =>
    ready.some(([id, state]) => id === name.toLowerCase() && state === 'ready'),
  );
  assert(reviewer, 'No ready reviewer');
  const shot = async (name) => page.screenshot({ path: path.join(capture, name + '.png') });
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  for (const scenario of cases) {
    if (scenario === 'saved') {
      await app.close();
      await openDesktop();
    }
    const prompts = {
      composer: '',
      review: ' 只读审查 math.cjs 里未提交的 multiply 改动，只报告问题，不要修改。',
      fix: ' 审查 math.cjs 的 multiply；有阻塞问题你修，再让它复审。最多修复两轮。',
      sequence: '让 Codex 在 math.cjs 新增并导出 square(a)，返回 a 的平方，然后让 ' + reviewer + ' 审查这次实现。',
      parallel: '让 @Codex 和 @' + reviewer + ' 各自独立、并行审查 math.cjs，分别返回意见，只读。',
      proposal:
        '请找几个 Agent 一起调查 math.cjs 的 API 是否有测试覆盖。分工由你提议。用 Codex 的 ' +
        plannerModel +
        '、high 规划，并把这个 Planner 保存为项目偏好。只读。',
      saved: '找几个 Agent 一起调查 math.cjs 的导出接口，先给可确认的分工方案。只读。',
      question: '比较一下 @Codex 和 @' + reviewer + ' 哪个适合审查代码？只解释区别。',
      ambiguous: '@Codex 和 @' + reviewer + ' 帮我改一下 math.cjs。',
      unavailable: '请让 @DeepSeek 只读审查 math.cjs，不要改文件。',
      unconfigured: '找几个 Agent 一起排查 math.cjs 的性能，先提议分工。',
    };
    assert(scenario in prompts);
    console.log('Start', scenario);
    const before = await page.evaluate(async () => (await window.electron.workflows.list()).map((r) => r.id));
    await page.evaluate(
      async ({ repo, model, scenario }) => {
        const { useAppStore } = await import('/src/ui/store/useAppStore.ts');
        const s = useAppStore.getState();
        s.setProjectCwd(repo);
        if (scenario === 'composer') {
          s.setShowNewSession(true);
          return;
        }
        const id = s.createDraftSession(repo, undefined, {
          provider: 'codex',
          model,
          codexPermissionMode: 'auto',
          envMode: 'local',
        });
        s.setActiveSession(id);
      },
      { repo, model: plannerModel, scenario },
    );
    const editor = page.locator('[contenteditable=true][role=textbox]:visible').last();
    await editor.click();
    if (scenario === 'composer') {
      const menu = page.getByRole('listbox', { name: 'Mention an agent or project file' });
      await page.keyboard.insertText('请@');
      await menu.waitFor();
      assert((await menu.getByRole('option').count()) > 1);
      await shot('new-task-agents-and-files');
      await page.keyboard.insertText('Cod');
      await page.keyboard.press('Tab');
      assert.equal(await editor.locator('[data-agent-provider=codex]').count(), 1);
      await page.keyboard.insertText('参考 @math');
      await menu.getByText('@math.cjs', { exact: true }).click();
      assert.equal(await editor.locator('[data-mention-path="math.cjs"]').count(), 1);
      await page.keyboard.insertText('再讨论 @');
      await menu.waitFor();
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'hidden' });
      assert.deepEqual(
        await page.evaluate(async () => (await window.electron.workflows.list()).map((r) => r.id)),
        before,
      );
      await shot('new-task-selected-references');
      console.log('PASS composer');
      continue;
    }
    if (scenario === 'review' || scenario === 'fix') {
      await page.keyboard.insertText('让 @' + reviewer.slice(0, 3));
      const option = page.getByRole('option').filter({ hasText: '@' + reviewer });
      await option.waitFor();
      await shot('01-agent-picker');
      await option.click();
      assert(await editor.locator('[data-agent-provider]').count());
    }
    await page.keyboard.insertText(prompts[scenario]);
    await page.keyboard.press('Enter');
    const waitUI = page.locator('[data-workflow-board]').last();
    let revised = false,
      confirmed = false,
      runningShot = false,
      run;
    const deadline = Date.now() + 8 * 60000;
    const negative = ['question', 'ambiguous', 'unavailable', 'unconfigured'].includes(scenario);
    let observed = '';
    while (Date.now() < deadline) {
      await sleep(700);
      run = await page.evaluate(
        async (old) => (await window.electron.workflows.list()).find((r) => !old.includes(r.id)),
        before,
      );
      if (!run) {
        const state = await page.evaluate(async () => {
          const s = (await import('/src/ui/store/useAppStore.ts')).useAppStore.getState();
          const a = s.sessions[s.activeSessionId];
          return {
            done: a && !a.isDraft && a.status !== 'running',
            text: (a?.messages || [])
              .filter((m) => m.type === 'assistant')
              .flatMap((m) => m.message.content.filter((b) => b.type === 'text').map((b) => b.text))
              .join(' '),
          };
        });
        if (state.done && state.text && negative) {
          if (scenario === 'unavailable') assert.match(state.text, /不可用|无法|unavailable|未安装/i);
          if (scenario === 'unconfigured') assert.match(state.text, /模型|model/i);
          if (scenario === 'ambiguous') assert.match(state.text, /谁|哪|分工|which|who/i);
          await shot('interaction-' + scenario);
          console.log('PASS', scenario);
          break;
        }
        if (state.done && state.text && !negative) {
          // Session completion and the run-created event travel independently.
          await sleep(1200);
          if (
            !(await page.evaluate(
              async (old) => (await window.electron.workflows.list()).some((r) => !old.includes(r.id)),
              before,
            ))
          )
            throw Error('Chat ended before dispatch: ' + state.text);
        }
        continue;
      }
      assert(!negative, 'Unexpected launch for ' + scenario);
      const status = run.status + ' ' + run.steps.map((s) => s.state).join('/');
      if (observed !== status) {
        console.log(scenario, status);
        observed = status;
      }
      if (run.status === 'awaiting_confirmation') {
        assert(['proposal', 'saved'].includes(scenario), 'direct assignment unexpectedly required confirmation');
        assert(!run.steps.some((s) => s.sessionId), 'worker dispatched before confirmation');
        assert.deepEqual(run.unsupported, [], 'the read-only task and project planner controls are supported');
        if (scenario === 'proposal' && !revised) {
          await waitUI.getByText('Adjust plan', { exact: true }).click();
          await waitUI
            .getByLabel('Requested plan changes')
            .fill('仅调查导出的 multiply 函数，不改文件。将标题设为 Multiply coverage。');
          await shot('v3-adjust-proposal');
          await waitUI.getByText('Update proposal', { exact: true }).click();
          revised = true;
          await page.waitForFunction(
            async (rev) => (await window.electron.workflows.list())[0].revision > rev,
            run.revision,
          );
        } else {
          await shot('v3-' + scenario + '-confirm');
          await waitUI.getByRole('button', { name: 'Start', exact: true }).click();
          confirmed = true;
        }
      } else if (run.status === 'running' && !runningShot && run.steps.some((s) => s.sessionId)) {
        await waitUI.waitFor();
        await shot(scenario + '-running');
        runningShot = true;
      } else if (
        ['succeeded', 'completed_with_gaps', 'failed', 'cancelled', 'needs_input', 'interrupted'].includes(run.status)
      )
        break;
    }
    if (negative) {
      assert(!run && Date.now() < deadline);
      continue;
    }
    assert(
      run && ['succeeded', 'completed_with_gaps'].includes(run.status),
      JSON.stringify(run?.needsInput || run?.error || 'No completed workflow'),
    );
    assert(run.parent?.toolUseId);
    if (['proposal', 'saved'].includes(scenario)) {
      assert(confirmed);
      assert(run.plannerSessionId);
      if (scenario === 'proposal') assert(revised);
    } else assert(!run.plannerSessionId, 'direct assignment invoked a planner');
    if (scenario === 'review') {
      assert.equal(await readFile(math, 'utf8'), buggy);
      assert(run.steps.some((s) => s.verdict === 'changes_requested'));
    }
    if (scenario === 'fix') {
      assert.equal(
        execFileSync(process.execPath, ['-pe', 'require("./math.cjs").multiply(3,4)'], {
          cwd: repo,
          encoding: 'utf8',
        }).trim(),
        '12',
      );
      assert(run.steps.some((s) => s.phase === 'fix' && s.sessionId === run.parent.sessionId));
      assert(run.steps.some((s) => s.verdict === 'approved'));
    }
    if (scenario === 'sequence') {
      assert.equal(
        execFileSync(process.execPath, ['-pe', 'require("./math.cjs").square(3)'], {
          cwd: repo,
          encoding: 'utf8',
        }).trim(),
        '9',
      );
      const impl = run.steps.find((s) => s.phase === 'implement'),
        review = run.steps.find((s) => s.phase === 'review');
      assert(impl?.endedAt && review?.startedAt >= impl.endedAt);
    }
    if (scenario === 'proposal') assert(run.goal.includes('仅调查导出的 multiply'));
    if (scenario === 'saved')
      assert.deepEqual(run.planner, { agent: 'codex', model: plannerModel, reasoningEffort: 'high' });
    if (scenario === 'parallel') {
      const [a, b] = run.steps;
      assert(a.startedAt < b.endedAt && b.startedAt < a.endedAt);
    }
    await page.waitForFunction(
      async (id) => {
        const session = (await import('/src/ui/store/useAppStore.ts')).useAppStore.getState().sessions[id];
        return (
          session?.status !== 'running' &&
          session?.messages.some((m) => m.type === 'user_prompt' && m.prompt.includes('result sent to this chat'))
        );
      },
      run.parent.sessionId,
      { timeout: 120000 },
    );
    const toggle = waitUI.locator('[data-workflow-toggle]');
    if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
    await shot(scenario + '-result');
    await writeFile(
      path.join(capture, scenario + '.json'),
      JSON.stringify(
        {
          id: run.id,
          status: run.status,
          planner: run.planner,
          goal: run.goal,
          members: run.members,
          steps: run.steps,
          acceptance: run.acceptance,
          confirmed,
          revised,
        },
        null,
        2,
      ),
    );
    console.log('PASS', scenario);
  }
} catch (e) {
  if (page) {
    console.error((await page.locator('body').innerText()).slice(-3500));
    await page.screenshot({ path: path.join(capture, 'diagnostic.png') });
  }
  throw e;
} finally {
  if (app) await app.close();
  await server.close();
}
