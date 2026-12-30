import assert from 'node:assert/strict';

// Replay the two set_task_status calls through the renderer only. Exercise
// providers that send deltas separately and those updating an assistant UUID.
export async function checkMarkedOrder(page) {
  for (const mode of ['bottom', 'away', 'away-immediate', 'snapshot']) {
    const away = mode.startsWith('away');
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('[data-reply-author=Aegis]').first().waitFor();
    await page.evaluate((mode) => {
      const q = window.qa;
      const { sessions, handleServerEvent } = q.store.getState();
      const targets = [
        [359, '任选文件做一处小修改'],
        [348, '开发 HTML 版贪吃蛇'],
      ];
      const tasks = Object.fromEntries(
        targets.map(([number, title]) => {
          const id = 'fixture-' + number;
          return [id, { ...sessions.plain, id, number, title, messages: [] }];
        }),
      );
      q.store.setState({ sessions: { ...sessions, ...tasks, main: { ...sessions.main, provider: 'antigravity' } } });
      const emit = (type, payload) => handleServerEvent({ type, payload: { sessionId: 'main', ...payload } });
      const msg = (message) => emit('stream.message', { message });
      const assistant = (uuid, block, streaming = false) =>
        msg({ type: 'assistant', uuid, streaming, message: { content: [block] } });
      let text = '';
      const snapshot = (streaming) => assistant('answer', { type: 'text', text }, streaming);
      q.marked = {
        begin() {
          emit('session.status', { status: 'running' });
          emit('stream.user_prompt', { prompt: '把剩下两个任务标记为完成吧' });
        },
        call(n) {
          assistant('use' + n, {
            type: 'tool_use',
            name: 'set_task_status',
            id: 't' + n,
            input: { task: String(n), status: 'completed' },
          });
        },
        finish(n) {
          assistant('result' + n, {
            type: 'tool_result',
            tool_use_id: 't' + n,
            content: JSON.stringify({ sessionId: 'fixture-' + n, status: 'completed' }),
          });
        },
        chunk(part) {
          text += part;
          if (mode === 'snapshot') snapshot(true);
          else
            msg({
              type: 'stream_event',
              event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: part } },
            });
        },
        commit() {
          snapshot(false);
        },
        result() {
          msg({ type: 'result', subtype: 'success', duration_ms: 3000 });
        },
        done() {
          emit('session.status', { status: 'completed' });
        },
      };
    }, mode);
    const step = async (name, value) => {
      await page.evaluate(([name, value]) => window.qa.marked[name](value), [name, value]);
      await page.waitForTimeout(100);
    };
    await step('begin');
    await page.locator('.trace-text > .workstream-activity-label:visible').first().waitFor();
    const header = page.locator('[data-reply-author=Aegis]').last();
    await header.waitFor();
    const start = await header.evaluate((h, mode) => {
      const q = window.qa;
      const scroll = h.closest('[data-chat-scroll-container]');
      scroll.scrollTop = scroll.scrollHeight;
      if (mode.startsWith('away')) scroll.scrollTop -= 170;
      q.marked.scroll = scroll;
      q.marked.header = h;
      const top = scroll.scrollTop;
      // Deliver the first tool in the same frame, before the browser can
      // notify React of the upward scroll.
      if (mode === 'away-immediate') q.marked.call(359);
      return top;
    }, mode);
    await page.waitForTimeout(120);
    if (away) {
      assert.ok(
        await page.evaluate(() => {
          const s = window.qa.marked.scroll;
          return s.scrollHeight - s.clientHeight - s.scrollTop >= 160;
        }),
        'the reader is outside the bottom-follow threshold',
      );
    }
    for (const n of [359, 348]) {
      if (n !== 359 || mode !== 'away-immediate') await step('call', n);
      assert.equal(await page.locator('.turn-status-line:visible').count(), 1);
      await step('finish', n);
    }
    await page.evaluate(() => {
      const q = window.qa.marked;
      const { scroll, header } = q;
      q.errors = [];
      let rows;
      q.inspect = () => {
        const after = (a, b) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING;
        const body = [...scroll.querySelectorAll('.markdown-content')].find(
          (el) => after(header, el) && el.textContent.startsWith('已将'),
        );
        if (!rows && !body) return;
        const current = [...scroll.querySelectorAll('[data-main-bot-task-line=status]')];
        rows ??= current;
        if (
          !body ||
          !header.isConnected ||
          !after(header, body) ||
          current.length !== 2 ||
          !current.every(
            (el, i) =>
              el === rows[i] &&
              el.textContent.includes(i ? '#348' : '#359') &&
              el.textContent.includes('Marked') &&
              el.textContent.includes('Completed') &&
              el.getBoundingClientRect().height > 0,
          ) ||
          !after(body, rows[0]) ||
          !after(rows[0], rows[1]) ||
          body.getBoundingClientRect().bottom > rows[0].getBoundingClientRect().top
        ) {
          if (!q.errors.length)
            q.errors.push({
              header: header.isConnected,
              answer: body?.textContent,
              rows: current.map((el, i) => ({
                text: el.textContent,
                stable: el === rows[i],
                below: !!body && !!after(body, el),
              })),
            });
          return;
        }
        return {
          top: scroll.scrollTop,
          gap: scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop,
          body: body.getBoundingClientRect().top,
          row: rows[0].getBoundingClientRect().top,
          offset: rows[0].getBoundingClientRect().top - body.getBoundingClientRect().top,
        };
      };
      const frame = () => {
        q.inspect();
        q.raf = requestAnimationFrame(frame);
      };
      frame();
    });
    const read = async () => {
      const { pos, errors } = await page.evaluate(() => ({
        pos: window.qa.marked.inspect(),
        errors: window.qa.marked.errors,
      }));
      assert.deepEqual(errors, [], mode);
      assert.ok(pos, 'visible answer and receipts');
      if (away) assert.equal(pos.top, start);
      else assert.ok(Math.abs(pos.gap) <= 1);
      return pos;
    };
    await step('chunk', '已将');
    const first = await read();
    await step('chunk', '两个任务标记为已完成。');
    await read();
    await step('chunk', '\n\n任务列表也已更新。');
    const grown = await read();
    assert.ok(grown.offset > first.offset + 10, 'receipts follow the growing answer');
    for (const name of ['commit', 'result', 'done']) {
      await step(name);
      const pos = await read();
      assert.ok(
        Math.abs(pos.body - grown.body) <= 1 && Math.abs(pos.row - grown.row) <= 1,
        mode + ' ' + name + ' moved the reply',
      );
    }
    await page.evaluate(() => cancelAnimationFrame(window.qa.marked.raf));
    if (mode === 'bottom') {
      for (const number of [359, 348]) {
        await page
          .locator('[data-main-bot-task-line=status] button')
          .filter({ hasText: '#' + number })
          .click();
        await page.locator('[data-task-tab=fixture-' + number + ']:visible').waitFor();
      }
    }
    console.log('Marked order PASS', mode, { first, grown });
  }
}
