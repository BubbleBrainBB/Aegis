// Optional browser-only interaction smoke test. No Electron, account or model.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const bundle = await build({
  stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import { createRoot } from 'react-dom/client';
    import { CodexQuestionCard } from './src/ui/components/CodexQuestionCard';
    import { DecisionPanel } from './src/ui/components/DecisionPanel';
    const root = createRoot(document.querySelector('#root'));
    const question = { sessionId:'s', threadId:'native', turnId:'turn', itemId:'item', delivery:'async',
      questions:[{title:'Pick',options:['A, B','C']},{title:'Pick',options:null}] };
    window.calls = [];
    window.electron = { replyToCodexQuestion: async reply => {
      window.calls.push(reply);
      if (window.calls.length === 1) throw new Error('Try again');
    }};
    window.show = (id, hidden=false) => root.render(<CodexQuestionCard key={id} question={question} messageId={id}
      pendingCount={2} hidden={hidden} onStop={()=>window.stopped=true}/>);
    window.formal = () => root.render(<DecisionPanel input={{questions:[{question:'Color?',options:[{label:'Red'}]}]}}
      onSubmit={answer=>window.formalResult=answer}/>);
  ` },
  define: { 'process.env.NODE_ENV': '"production"' },
  jsx: 'automatic', write: false, bundle: true, platform: 'browser',
});
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome', headless: true });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on('pageerror', error => errors.push(error));
  await page.setContent('<div id="root"></div><textarea id="composer"></textarea>');
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.fill('#composer', 'Unsent draft');
  await page.evaluate(() => window.show('one'));
  await page.waitForSelector('[data-decision-panel]');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'composer');
  await page.focus('[data-decision-panel]');
  await page.keyboard.press('1');
  await page.fill('[data-decision-other]', '测试文本');
  await page.evaluate(() => window.show('one', true));
  await page.waitForSelector('[data-decision-panel]', { state: 'hidden' });
  await page.evaluate(() => window.show('one'));
  await page.waitForSelector('[data-decision-other]:focus');
  assert.equal(await page.inputValue('[data-decision-other]'), '测试文本');
  await page.getByRole('button', { name: 'Stop turn' }).press('Enter');
  assert.equal(await page.evaluate(() => window.stopped && !window.calls.length), true);
  await page.click('[data-decision-next]');
  await page.waitForSelector('[role=alert]');
  assert.equal(await page.inputValue('[data-decision-other]'), '测试文本');
  await page.evaluate(() => {
    const send = document.querySelector('[data-decision-next]');
    send.click();
    send.click();
  });
  const calls = await page.evaluate(() => window.calls);
  assert.equal(calls.length, 2, 'failed attempt plus a single retry');
  assert.deepEqual(calls[1], { sessionId: 's', messageId: 'one', answers: ['A, B', '测试文本'] });
  await page.evaluate(() => window.show('two'));
  await page.getByText('Skip', { exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.calls.at(-1)), { sessionId: 's', messageId: 'two', answers: null });
  await page.evaluate(() => window.show('three'));
  await page.click('[data-decision-other-toggle]');
  await page.fill('[data-decision-other]', 'A different option');
  await page.press('[data-decision-other]', 'Enter');
  await page.fill('[data-decision-other]', '解释');
  await page.press('[data-decision-other]', 'Enter');
  assert.deepEqual(await page.evaluate(() => window.calls.at(-1).answers), ['A different option', '解释']);
  assert.equal(await page.inputValue('#composer'), 'Unsent draft');
  await page.evaluate(() => window.formal());
  await page.getByText('Red', { exact: true }).click();
  await page.click('[data-decision-next]');
  assert.deepEqual(await page.evaluate(() => window.formalResult.questionAnswers), { 'Color?': { selected: ['Red'] } });
  assert.deepEqual(errors, []);
  console.log('PASS: async focus, same-title questions, free input, failure/retry, duplicate click, skip, formal answer');
} finally {
  await browser.close();
}
