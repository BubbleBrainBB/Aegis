// What Settings → Providers must do, checked on the page from
// providers-settings.browser.tsx in the window it is shown in. The same checks
// run at every window size: the layout changes, the behaviour does not.
import type { ProvidersQa } from './providers-settings.browser';

type Log = (line: string) => void;
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function runProviderChecks(qa: ProvidersQa, log: Log): Promise<void> {
  const ok = (value: unknown, label: string) => {
    if (!value) throw new Error(label);
    log(`PASS ${label}`);
  };
  const same = (actual: unknown, expected: unknown, label: string) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${label}: ${JSON.stringify(actual)} is not ${JSON.stringify(expected)}`);
    log(`PASS ${label}`);
  };
  const until = async (test: () => unknown, label: string) => {
    for (let i = 0; i < 160; i++) {
      if (test()) return;
      await delay(25);
    }
    throw new Error(`Timed out: ${label}`);
  };
  const one = <T extends HTMLElement = HTMLElement>(selector: string, inside: ParentNode = document) => inside.querySelector<T>(selector);
  const press = async (element: HTMLElement | null | undefined, label: string) => {
    if (!element) throw new Error(`Not on the page: ${label}`);
    element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }));
    element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    element.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerType: 'mouse' }));
    element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
    element.click();
    await delay(40);
  };
  const row = (id: string) => one(`[data-agent="${id}"]`)!;
  const box = (id: string) => one('[role=checkbox]', row(id))!;
  const button = (label: string, inside: ParentNode = document) =>
    [...inside.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.trim() === label);
  const act = (id: string) => one<HTMLButtonElement>('.agent-connection button', row(id));
  const status = (id: string) => one('.agent-status', row(id))!.textContent;
  const isOpen = (id: string) => row(id).classList.contains('is-open');
  const checked = () => [...document.querySelectorAll('.agent-pick[aria-checked="true"]')].map((item) => item.closest<HTMLElement>('[data-agent]')!.dataset.agent);
  const type = async (input: HTMLInputElement | null, value: string) => {
    if (!input) throw new Error('No input to type in');
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await delay(30);
  };
  const pane = () => one('.aegis-settings-panel')!;
  const providers = async () => {
    qa.openProviders();
    await until(() => document.querySelectorAll('[data-agent]').length === 13, 'the Providers table');
    await delay(60);
  };
  const fits = (label: string) => ok(pane().scrollWidth <= pane().clientWidth, `${label}: nothing is wider than the page`);
  const shows = async (id: string, label: string) => {
    const seen = () => {
      const item = row(id).getBoundingClientRect(), view = pane().getBoundingClientRect(), head = one('.agents-head')!.getBoundingClientRect();
      return item.top >= head.bottom - 1 && (item.bottom <= view.bottom + 1 || item.top <= head.bottom + 12);
    };
    await until(seen, label);
    ok(seen(), label);
  };
  const picker = () => one<HTMLButtonElement>('[data-composer-control="model"]');
  const LABELS: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', kimi: 'Kimi Code', grok: 'Grok Build', pi: 'Pi', qoder: 'Qoder', bubble: 'Bubble', deepseek: 'DeepSeek Harness', devin: 'Devin', mimo: 'MiMo Code', minimax: 'MiniMax Code', antigravity: 'Antigravity' };
  /** The agents the composer's menu lists, read from the open menu. */
  const menuAgents = async () => {
    await until(picker, 'the composer');
    await press(picker(), 'the agent menu');
    await until(() => one('[role=menu]'), 'the open agent menu');
    await delay(60);
    const names = [...document.querySelectorAll('[role=menu] [role=menuitem]')].map((item) => item.querySelector('.font-medium')?.textContent);
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await until(() => !one('[role=menu]'), 'the closed agent menu');
    return Object.keys(LABELS).filter((id) => names.includes(LABELS[id]));
  };
  const pickedAgent = () => picker()?.title.split(' / ')[0].split(' — ')[0];

  // Everything shows until someone chooses.
  await providers();
  await until(() => status('claude') === 'Ready', 'the directory');
  same(checked().length, 13, 'every agent shows by default');
  same(qa.hidden(), null, 'nothing is stored until a choice is made');
  ok(!button('Show all'), 'Show all is only there when something is hidden');
  fits('the list');
  same(['codex', 'opencode', 'grok', 'pi', 'bubble', 'deepseek', 'devin', 'antigravity'].map((id) => [status(id), act(id)?.textContent]),
    [['Check failed', 'Details'], ['Not installed', 'Install'], ['Not signed in', 'Sign in'], ['Not signed in', 'Sign in'], ['Ready', 'Model providers'], ['No API key', 'Add key'], ['Not installed', 'Set up'], ['Ready', 'Setup']],
    'each row says its real state and offers its next step');
  ok(!act('claude') && !act('kimi'), 'a ready agent without settings has no button');

  // The composer follows the checkboxes; the connection does not.
  await press(box('codex'), 'Codex');
  await press(box('grok'), 'Grok');
  same(JSON.parse(qa.hidden()!), ['codex', 'grok'], 'the hidden agents are stored');
  same([status('codex'), act('codex')?.textContent, status('grok')], ['Check failed', 'Details', 'Not signed in'], 'hiding an agent leaves its connection');
  same(qa.calls, [], 'hiding an agent asks nothing of the main process');
  qa.openNewTask();
  const listed = await menuAgents();
  ok(!listed.includes('codex') && !listed.includes('grok') && listed.length === 11, 'the new task menu lists the checked agents');
  await providers();
  await press(button('Show all'), 'Show all');
  same([checked().length, qa.hidden()], [13, '[]'], 'Show all checks every agent');
  qa.openNewTask();
  same((await menuAgents()).length, 13, 'Show all brings every agent back to the menu');

  // Hiding the agent in use.
  same(pickedAgent(), 'Claude Code', 'a new task starts on the last agent used');
  await providers();
  await press(box('claude'), 'Claude Code');
  qa.openNewTask();
  await until(() => pickedAgent() === 'Codex', 'a new task moves to the first agent shown');
  ok(!(await menuAgents()).includes('claude'), 'the hidden agent is not offered for a new task');
  same(qa.preferred(), null, 'moving does not replace the last agent used');
  qa.openSession('claude');
  await until(() => picker()?.title === 'Claude Code / sonnet' || picker()?.title.startsWith('Claude Code / '), 'the conversation keeps its hidden agent');
  same(qa.store.getState().sessions.claude.model, 'sonnet', 'the conversation keeps its model');
  ok((await menuAgents()).includes('claude'), 'the conversation still offers its own agent, so its model can change');
  await providers();
  await press(box('claude'), 'Claude Code');
  qa.openNewTask();
  await until(() => pickedAgent() === 'Claude Code', 'showing it again brings the last agent used back');

  // One agent always stays.
  await providers();
  for (const id of checked().slice(1)) await press(box(id!), id!);
  same(checked(), ['claude'], 'all but one can be hidden');
  same(box('claude').getAttribute('aria-disabled'), 'true', 'the last one says it stays');
  await press(box('claude'), 'the last agent');
  same(checked(), ['claude'], 'the last one cannot be hidden');
  await press(button('Show all'), 'Show all');

  // Install: what goes wrong stays in the row until it works.
  qa.installResult = { ok: false, reason: 'permission_denied', message: 'npm could not write to its global folder. Run the install command in your terminal instead.' };
  await press(act('opencode'), 'Install');
  same([status('opencode'), act('opencode'), isOpen('opencode')], ['Installing…', null, false], 'installing hides the button and opens nothing');
  await until(() => status('opencode') === 'Install failed', 'the failed install');
  await until(() => isOpen('opencode'), 'a failure opens its row');
  ok(row('opencode').textContent!.includes('npm could not write') && one('.agent-command', row('opencode'))?.textContent === 'npm install -g opencode-ai', 'the row gives the reason and the command');
  fits('a failed install');
  const height = row('opencode').offsetHeight;
  await press(button('Install again', row('opencode')), 'Install again');
  ok(button('Installing…', row('opencode'))?.getAttribute('aria-disabled') === 'true' && one('.agent-command', row('opencode')) && row('opencode').offsetHeight === height, 'a retry leaves the row as it is');
  await until(() => button('Install again', row('opencode')), 'the second failure');
  qa.installResult = { ok: false, reason: 'npm_missing', message: "Node.js isn't installed, so npm can't run." };
  await press(button('Install again', row('opencode')), 'Install again');
  await until(() => row('opencode').textContent!.includes("Node.js isn't installed"), 'the missing Node.js');
  ok(!one('.agent-command', row('opencode')), 'without npm there is no npm command to run');
  // Left and opened again, the page still knows.
  qa.openNewTask();
  await until(() => !one('.agents-table') && picker(), 'the new task page');
  await providers();
  same(status('opencode'), 'Install failed', 'the failure is still there after leaving the page');
  await press(act('opencode'), 'Details');
  qa.installResult = { ok: true };
  await press(button('Install again', row('opencode')), 'Install again');
  await until(() => status('opencode') === 'Ready' && !isOpen('opencode'), 'an install that works closes the row');
  same(checked().length, 13, 'installing changes no checkbox');

  // Checks: a failure elsewhere does not take over the row in use.
  await press(act('codex'), 'Details');
  ok(row('codex').textContent!.includes('app-server check failed') && !button('Install again', row('codex')), 'a failed check gives its reason and offers no install');
  qa.checkResult = 'reject';
  await press(button('Check again', row('codex')), 'Check again');
  await press(act('grok'), 'Sign in');
  same(one('.agent-command', row('grok'))?.textContent, 'grok login', 'signing in gives the command');
  await until(() => status('codex') === 'Check failed', 'the failed check');
  ok(isOpen('grok') && !isOpen('codex'), 'a failure leaves the row in use open');
  qa.checkResult = { state: 'ready' };
  await press(button('Check again', row('grok')), 'Check again');
  await until(() => status('grok') === 'Ready' && !isOpen('grok'), 'a check that finds the sign-in closes the row');
  await press(act('codex'), 'Details');
  await press(button('Check again', row('codex')), 'Check again');
  await until(() => status('codex') === 'Ready', 'a retried check that works');
  qa.checkResult = null;
  await press(act('devin'), 'Set up');
  ok(one('.agent-command', row('devin'))?.textContent?.includes('cli.devin.ai/install.sh') && button('Check again', row('devin')), 'an agent npm cannot install gives its own installer');
  await press(one('.agent-guide', row('devin')), 'Setup guide');
  ok(qa.calls.includes('open:https://docs.devin.ai/cli'), 'the setup guide opens');
  await press(act('mimo'), 'Set up');
  ok(!isOpen('devin') && row('mimo').textContent!.includes('Install MiMo Code from'), 'one row is open at a time');

  // DeepSeek's key.
  await press(act('deepseek'), 'Add key');
  const deepseekInput = () => one<HTMLInputElement>('input[aria-label="DeepSeek API key for DeepSeek Harness"]');
  ok(button('Save', row('deepseek'))!.disabled, 'an empty key cannot be saved');
  await type(deepseekInput(), 'test-harness-key');
  await delay(qa.delay + 60);
  same(deepseekInput()!.value, 'test-harness-key', 'the stored key does not replace what was typed');
  await press(button('Save', row('deepseek')), 'Save');
  await until(() => status('deepseek') === 'Ready' && !isOpen('deepseek'), 'saving the key connects DeepSeek');
  await press(act('deepseek'), 'API key');
  await until(() => deepseekInput()?.value === 'test-harness-key', 'the stored key');
  ok(deepseekInput()!.type === 'password' && button('Save', row('deepseek'))!.disabled, 'a stored key is masked and has nothing to save');
  await press(button('Remove saved key', row('deepseek')), 'Remove saved key');
  await until(() => status('deepseek') === 'No API key', 'the removed key');
  same(checked().length, 13, 'keys change no checkbox');

  // Bubble's model providers.
  await press(act('bubble'), 'Model providers');
  await until(() => one('[data-settings-id="Bubble:OpenAI"]'), 'the model providers');
  await shows('bubble', 'an opened row scrolls into view');
  fits('the model providers');
  const modelRows = () => document.querySelectorAll('.agent-model').length;
  same(modelRows(), 6, 'the list starts with six');
  await press(button('Show 3 more'), 'Show 3 more');
  same(modelRows(), 9, 'the rest unfold');
  await press(one('.agent-fold.is-off'), 'turned off');
  same(modelRows(), 10, 'the ones turned off unfold');
  await press(one('[aria-label="Bubble: OpenAI"]'), 'OpenAI');
  const openAiKey = () => one<HTMLInputElement>('input[aria-label="OpenAI API key for Bubble"]');
  await until(() => openAiKey()?.value === 'test-stored-key', 'the stored OpenAI key');
  await press(one('[aria-label="Show OpenAI API key for Bubble"]'), 'Show key');
  same(openAiKey()!.type, 'text', 'the key can be revealed');
  fits('a key editor');
  await press(button('Cancel'), 'Cancel');
  ok(!qa.calls.some((call) => call.startsWith('bubble-key')), 'Cancel saves nothing');
  const inView = (label: string) => {
    const menu = one('[role=menu]')!.getBoundingClientRect();
    ok(menu.top >= 0 && menu.left >= 0 && menu.bottom <= innerHeight + 1 && menu.right <= innerWidth + 1, label);
  };
  // A provider without a logo of its own has its first letter before the name.
  const menuItem = (label: string) => [...document.querySelectorAll<HTMLElement>('[role=menuitem]')].find((item) => item.textContent?.endsWith(label));
  const last = [...document.querySelectorAll<HTMLElement>('.agent-more')].at(-1)!;
  last.scrollIntoView({ block: 'end' });
  await press(last, 'the last menu');
  await until(() => menuItem('Remove provider'), 'the last row’s menu');
  await delay(60);
  inView('the last row’s menu stays inside the window');
  document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await until(() => !one('[role=menu]'), 'the closed menu');
  await press(one('[aria-label="Default Bubble provider"]'), 'Default');
  await until(() => menuItem('Anthropic'), 'the default menu');
  await delay(60);
  inView('the default menu stays inside the window');
  await press(menuItem('Anthropic'), 'Anthropic');
  await until(() => qa.bubble.defaultProviderId === 'anthropic', 'the new default');
  await until(() => !one<HTMLButtonElement>('.agent-add-provider')!.disabled, 'the saved default');
  await press(one('.agent-add-provider'), 'Add provider');
  await until(() => menuItem('xAI'), 'the providers to add');
  await delay(60);
  inView('the add menu stays inside the window');
  await press(menuItem('xAI'), 'xAI');
  await type(one<HTMLInputElement>('input[aria-label="xAI API key for Bubble"]'), 'test-new-key');
  await press(button('Save', row('bubble')), 'Save');
  await until(() => qa.calls.includes('bubble-key:xai:test-new-key'), 'the added provider');

  // Antigravity, the last row.
  await press(act('antigravity'), 'Setup');
  await until(() => row('antigravity').textContent!.includes('Gemini 4 Neon'), 'what agy offers');
  await shows('antigravity', 'the last row opens in full view');
  fits('Antigravity');
  const path = () => one<HTMLInputElement>('#antigravity-cli-path');
  ok(row('antigravity').textContent!.includes('agy 1.5.14') && button('Save', row('antigravity'))!.disabled, 'an unchanged path has nothing to save');
  await type(path(), '/nope/agy');
  await press(button('Save', row('antigravity')), 'Save');
  await until(() => one('[role=alert]', row('antigravity'))?.textContent === 'No file exists at this path.', 'the refused path');
  await type(path(), '/opt/google/agy');
  await press(button('Save', row('antigravity')), 'Save');
  await until(() => button('Detect', row('antigravity')), 'the saved path');
  await press(button('Detect', row('antigravity')), 'Detect');
  await until(() => qa.agyPath === null && path()?.value === '', 'the detected path');
  await press(button('How Aegis uses Antigravity', row('antigravity')), 'the usage notes');
  ok(document.querySelectorAll('[data-testid=antigravity-usage-notes] li').length >= 5, 'the usage notes are there');
  await press(act('antigravity'), 'Setup');

  // A load that fails can be retried.
  qa.bubbleFails = true;
  await press(act('bubble'), 'Model providers');
  await until(() => button('Retry'), 'the failed load');
  qa.bubbleFails = false;
  await press(button('Retry'), 'Retry');
  await until(() => one('[data-settings-id="Bubble:OpenAI"]'), 'the retried load');
  await press(act('bubble'), 'Model providers');
  pane().scrollTop = 0;
}
