import assert from 'node:assert/strict';

// Replay bridge events through the real session reducer. Include pauses where
// providers finish a text block before committing the corresponding message.
export async function checkReplyTiming(page, output, mark = console.log) {
  const expectOnScreen = async (locator) =>
    assert.ok(
      await locator.evaluate((el) => {
        const viewport = el.closest('[data-chat-scroll-container]').getBoundingClientRect();
        const r = el.getBoundingClientRect();
        return r.top >= viewport.top && r.bottom <= viewport.bottom;
      }),
      'Working on screen',
    );
  const wait = (ms = 120) => page.waitForTimeout(ms);
  const screenshot = async (label) => {
    mark(label);
    if (output) await page.screenshot({ path: output + '/' + label + '.png' });
  };
  const click = async (selector) => {
    await page.locator(selector).first().click();
    await wait(400);
  };
  const event = (sessionId, type, data) =>
    page.evaluate(
      ([sessionId, type, data]) =>
        window.qa.store.getState().handleServerEvent({ type, payload: { sessionId, ...data } }),
      [sessionId, type, data],
    );
  const status = (id, status) => event(id, 'session.status', { status });
  const message = (id, message) => event(id, 'stream.message', { message });
  const delta = (id, text) =>
    message(id, {
      type: 'stream_event',
      event: text
        ? { type: 'content_block_delta', delta: { type: 'text_delta', text } }
        : { type: 'content_block_stop' },
    });
  const result = (id) => message(id, { type: 'result', subtype: 'success' });
  const start = async (id, report = false, prompt = '内置风格的配色是怎么来的？') => {
    if (id === 'd1' || report) await status(id, 'running');
    await event(
      id,
      'stream.user_prompt',
      report
        ? {
            prompt: 'Task report: Design Space Styles',
            workflowPrompt: 'follow-up',
            reportTasks: [{ sessionId: 'b1', title: 'Design Space Styles', botId: 'bob' }],
            createdAt: Date.now(),
          }
        : { prompt, createdAt: Date.now() },
    );
    if (id !== 'd1' && !report) await status(id, 'running');
    await wait(400);
  };
  async function turn(id, name, label, mode = 'delta', root = 'body') {
    const pane = page.locator(root);
    const headers = pane.locator('[data-reply-author]:visible');
    const count = await headers.count();
    if (label === 'panel')
      await page.evaluate(() => {
        const bots = window.qa.bots;
        window.qa.savedBots = bots.getState();
        bots.setState({ loaded: false, tasks: [] });
      });
    const questions = {
      panel: '模板画布的缩放中心在哪里？',
      full: '发布预览也会跟着缩放吗？',
      direct: '这些风格里有哪些公开素材？',
    };
    await start(id, mode === 'report', questions[label]);
    const header = headers.last();
    await header.waitFor();
    assert.equal(await headers.count(), count + 1, label + ' before first character');
    assert.equal(await header.getAttribute('data-reply-author'), name);
    const time = await header.locator('time').getAttribute('datetime');
    assert.ok(time);
    assert.equal((await header.locator('[data-bot-avatar]').boundingBox()).width, 20);
    const idle = pane.locator('.trace-text > .workstream-activity-label:visible');
    const tools = pane.locator('.turn-status-line:visible');
    assert.equal(await idle.count(), 1, label + ' initial Working');
    const chunks = {
      main: ['配色', '来自项目', '自己定义的', '风格规则。'],
      panel: ['画布', '会跟随', '光标位置', '进行缩放。'],
      full: ['不会，', '发布预览', '仍然按阅读宽度', '正常滚动。'],
      report: ['我核对了', '最初的提交，', '首批定义里', '有六套风格。'],
      direct: ['公开素材', '包括开源字体', '和 Tabler', ' Icons 图标。'],
    }[label];
    const pos = await header.evaluate((h, first) => {
      const parent = h.closest('.message-container');
      const q = window.qa;
      q.h = h;
      q.bad = [];
      q.read = () => {
        const a = h.getBoundingClientRect(),
          b = parent.getBoundingClientRect();
        const name = h.querySelector('span.truncate').getBoundingClientRect();
        const range = document.createRange();
        const walker = document.createTreeWalker(parent, NodeFilter.SHOW_TEXT);
        const body = [];
        while (walker.nextNode()) {
          const n = walker.currentNode;
          if (!n.data.startsWith(first) || !(h.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
          range.selectNodeContents(n);
          const rect = range.getBoundingClientRect();
          if (rect.width) body.push([rect.x - name.x, rect.y - a.y]);
        }
        return { x: a.x - b.x, y: a.y - b.y, name: name.x, top: a.top, body };
      };
      q.observer = new MutationObserver(() => {
        if (!h.isConnected || !h.querySelector('[data-bot-avatar]') || !h.querySelector('time'))
          q.bad.push('signature removed');
      });
      q.observer.observe(parent, { childList: true, subtree: true });
      // Catch one-frame gaps and motion between the explicit assertions.
      let firstLine;
      q.samples = 0;
      const sample = () => {
        const { body, top } = q.read();
        if (body.length || firstLine) {
          firstLine ??= { top, offset: body[0][1] };
          if (
            body.length !== 1 ||
            body[0][0] !== 0 ||
            body[0][1] !== firstLine.offset ||
            Math.abs(top - firstLine.top) > 1
          )
            q.bad.push({ top, body });
          q.samples++;
        }
        q.raf = requestAnimationFrame(sample);
      };
      sample();
      return q.read();
    }, chunks[0]);
    assert.ok(Math.abs((await idle.boundingBox()).x - pos.name) < 1, 'Working aligned under name');
    console.log(label, 'initial', pos);
    await expectOnScreen(idle);
    if (label === 'panel') await page.evaluate(() => window.qa.bots.setState(window.qa.savedBots));
    await screenshot(label + '-before');
    if (output) await wait(1150);
    if (mode === 'tool') {
      await message(id, {
        type: 'assistant',
        uuid: 'tool-' + label,
        message: {
          role: 'assistant',
          content: [{ type: 'tool_use', name: 'Read', id: 'read', input: { file_path: 'styles.ts' } }],
        },
      });
      await wait(400);
      assert.equal(await idle.count(), 0);
      assert.equal(await tools.count(), 1);
      await screenshot(label + '-tool');
      if (output) await wait(900);
      await message(id, {
        type: 'user',
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'read', content: 'OK' }] },
      });
      await wait();
    }
    let text = '';
    const snapshot = (streaming) =>
      message(id, {
        type: 'assistant',
        uuid: 'answer-' + label,
        streaming,
        ...(label === 'full' ? { phase: 'final_answer' } : {}),
        createdAt: Date.now() + 65000,
        message: { role: 'assistant', content: [{ type: 'text', text }] },
      });
    const positions = [];
    const check = async (phase) => {
      await wait();
      const current = await header.evaluate((h) => ({ same: h === window.qa.h, ...window.qa.read() }));
      console.log(label, phase, JSON.stringify(current));
      assert.equal(current.same, true);
      assert.equal(await headers.count(), count + 1);
      assert.equal(await header.locator('time').getAttribute('datetime'), time);
      assert.equal((await idle.count()) + (await tools.count()), 0, 'no competing indicator during prose');
      assert.equal(await header.getAttribute('data-reply-author'), name);
      assert.equal(current.body.length, 1, label + ' visible body count');
      positions.push(current);
    };
    for (const [i, chunk] of chunks.entries()) {
      text += chunk;
      if (mode === 'snapshot') await snapshot(true);
      else await delta(id, chunk);
      await check('chunk' + i);
      if (!i) await screenshot(label + '-streaming');
      if (output) await wait(215);
    }
    if (mode !== 'snapshot') {
      await delta(id);
      await check('block-stop');
    }
    await snapshot(false);
    await screenshot(label + '-commit');
    await check('commit');
    await result(id);
    await status(id, 'completed');
    await wait(350);
    await screenshot(label + '-after');
    await check('done');
    assert.equal((await idle.count()) + (await tools.count()), 0);
    const bad = await page.evaluate(() => {
      cancelAnimationFrame(window.qa.raf);
      window.qa.observer.disconnect();
      return window.qa.bad;
    });
    console.log(label, 'sampled frames with text', await page.evaluate(() => window.qa.samples));
    assert.deepEqual(bad, []);
    for (const p of positions) {
      assert.ok(Math.abs(p.top - positions[0].top) <= 1, 'viewport stability through commit');
      if (mode !== 'tool') assert.ok(Math.abs(p.top - pos.top) <= 1, 'Working replaced in place');
      assert.equal(p.x, pos.x);
      assert.equal(p.y, pos.y);
      assert.equal(p.body[0][0], 0);
      assert.equal(p.body[0][1], positions[0].body[0][1]);
    }
    if (output) await wait(800);
    if (mode === 'report') assert.match(await pane.locator('[data-report-task=b1]').innerText(), /#637/);
  }
  await turn('main', 'Aegis', 'main');
  await click('[data-report-task=d1]');
  await turn('d1', 'DiDo', 'panel', 'snapshot', '[data-task-tab=d1]');
  await turn('main', 'Bob', 'report', 'report', '.message-container:has([data-report-task=d1])');
  await click('[data-task-tab-open]');
  await turn('d1', 'DiDo', 'full');
  await click('[data-bot-row=bob]');
  await turn('bob', 'Bob', 'direct', 'tool');
  mark('end-dialogs');
  const headers = page.locator('[data-reply-author]:visible');
  const n = await headers.count();
  for (const end of ['stopping', 'error', 'completed']) {
    await start('bob');
    assert.equal(await headers.count(), n + 1);
    if (end === 'completed') await result('bob');
    await status('bob', end);
    await wait();
    assert.equal(await headers.count(), n, end);
    assert.equal(await page.locator('.trace-text > .workstream-activity-label:visible').count(), 0);
    await status('bob', 'idle');
  }
  await page.evaluate(() => window.qa.openTask('plain'));
  await wait(350);
  await start('plain');
  await delta('plain', '普通任务');
  await wait();
  assert.equal(await headers.count(), 0);
  await status('plain', 'idle');
  mark('timing PASS');
}
