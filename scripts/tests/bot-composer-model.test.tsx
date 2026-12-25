// Run with tsx. Mount the real composer hook without Electron or any user data.
import assert from 'node:assert/strict';
import type { AgentProvider, SessionView } from '../../src/ui/types';
import { applySessionAgentSelection } from '../../src/ui/utils/session-model';
import { resolveBotComposerModel } from '../../src/ui/utils/bot-composer-model';
import { resolveContinueModel } from '../../src/electron/libs/continue-model';
import { useComposerQueueOwner, useComposerQueueStore } from '../../src/ui/store/useComposerQueueStore';
import { codexTurn, startQoder, queueCompletion } from './bot-model-providers.cjs';

const noop = () => {};
const doc = { nodeType: 9, addEventListener: noop, removeEventListener: noop, activeElement: null,
  defaultView: { HTMLIFrameElement: class {} } };
const container = () => ({ nodeType: 1, tagName: 'DIV', ownerDocument: doc, addEventListener: noop, removeEventListener: noop } as unknown as Element);
const globals = globalThis as unknown as Record<string, unknown>;
globals.IS_REACT_ACT_ENVIRONMENT = true;
let disk: Record<string, string> = {
  'cowork.preferredCodexModel': 'C',
  'cowork.preferredClaudeModel': 'haiku',
  'cowork.preferredBubbleModel': 'other',
  'cowork.preferredGrokModel': 'grok-legacy',
};
const rendererState = {
  getItem: (key: string) => disk[key] ?? null,
  setItem: (key: string, value: string) => { disk[key] = value; },
  removeItem: (key: string) => { delete disk[key]; },
};
const empty = { defaultModel: null, options: [], availableModels: [], models: [] };
const catalogs: Record<string, unknown> = {
  getCodexModelConfig: { defaultModel: 'A', options: ['A', 'B', 'C'], availableModels: ['A', 'B', 'C'].map(name => ({
    name, label: name, enabled: true, supportsFastMode: true, supportedReasoningLevels: [{ effort: 'high' }],
  })) },
  getClaudeModelConfig: { defaultModel: 'sonnet', options: ['opus', 'sonnet', 'haiku'] },
  getBubbleModelConfig: { defaultModel: 'base', options: ['base', 'other'] },
  getGrokModelConfig: { defaultModel: 'grok-4.5', options: ['grok-4.5', 'grok-4.6'] },
};
globals.window = Object.assign(new EventTarget(), {
  setTimeout, clearTimeout, HTMLIFrameElement: class {},
  electron: new Proxy({ rendererState }, {
    get: (target, name: string) => name === 'rendererState' ? target.rendererState : async () => catalogs[name] ?? empty,
  }),
});

async function run() {
  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { useComposerAgentSelection } = await import('../../src/ui/hooks/useComposerAgentSelection');
  let root = createRoot(container());
  const sessions = new Map<string, SessionView>();
  let current!: ReturnType<typeof useComposerAgentSelection>;
  const paints: Array<string | null> = [];

  function Probe({ id, provider, owner }: { id: string; provider: AgentProvider; owner?: string }) {
    const session = sessions.get(id) ?? { id, provider } as SessionView;
    const [, redraw] = React.useReducer(n => n + 1, 0);
    current = useComposerAgentSelection({
      selectionKey: id, provider, botModelOwner: owner, model: session.model ?? null,
      codexReasoningEffort: session.codexReasoningEffort ?? null,
      codexFastMode: session.codexFastMode ?? null,
      onSelectionChange: selection => {
        sessions.set(id, applySessionAgentSelection(session, selection));
        redraw();
      },
    });
    useComposerQueueOwner(id, owner, current.provider, current.continueSelection);
    React.useLayoutEffect(() => { paints.push(current.model); });
    return null;
  }
  async function open(id: string, provider: AgentProvider = 'codex', owner: string | undefined = id) {
    paints.length = 0;
    await React.act(async () => root.render(<Probe id={id} provider={provider} owner={owner || undefined} />));
  }
  async function pick(value: string) {
    const option = current.modelOptions.find(item => item.value === value);
    assert.ok(option, 'missing picker option ' + value);
    await React.act(async () => current.selectModel(option));
  }
  const emptyRow = { model: null, codex_reasoning_effort: null, codex_fast_mode: null };
  function expectModel(model: string, previous?: string) {
    assert.equal(current.model, model);
    assert.equal(current.modelValueByProvider[current.provider], model);
    assert.equal(current.continueSelection.model, model);
    // session.continue uses the payload ahead of the row, even after a restart.
    assert.equal(resolveContinueModel(current.provider, current.continueSelection, { ...emptyRow, model: previous ?? null }).nextModel, model);
    if (current.provider === 'codex') assert.equal(current.selectedModelLabel, model);
  }
  async function restart() {
    await React.act(async () => root.unmount());
    sessions.clear();
    disk = JSON.parse(JSON.stringify(disk));
    root = createRoot(container());
  }

  // A is still the stored turn. A model change on an idle Codex thread
  // starts a new runner, whose turn/start must use the resolved B settings.
  const row = { model: 'A', codex_reasoning_effort: 'ultra', codex_fast_mode: 1 };
  const oldSession = (id: string) => ({ id, provider: 'codex', model: 'A',
    codexReasoningEffort: 'ultra', codexFastMode: true } as SessionView);
  const modelA = { name: 'A', label: 'A', enabled: true, supportsFastMode: true,
    supportedReasoningLevels: [{ effort: 'ultra' }], defaultReasoningEffort: 'ultra' };
  const modelB = { ...modelA, name: 'B', label: 'B', defaultReasoningEffort: 'high',
    supportedReasoningLevels: [{ effort: 'high' }] };
  const originalCatalog = catalogs.getCodexModelConfig;
  const originalPreferences = { ...disk };
  catalogs.getCodexModelConfig = { defaultModel: 'A', availableModels: [modelA, modelB] };
  disk['cowork.preferredCodexFastModeByModel'] = JSON.stringify({ B: true });
  sessions.set('restore', oldSession('restore'));
  await open('restore');
  await pick('B');
  assert.equal(current.codexFastMode, true);
  await React.act(async () => current.selectAgentConfiguration({ provider: 'codex', codexFastMode: false }));
  const expected = ['B', 'high', null];
  const turn = () => codexTurn(resolveContinueModel('codex', current.continueSelection, row));
  async function checkRestored(stage: string) {
    assert.deepEqual([current.selectedModelLabel, current.codexReasoningEffort, current.codexFastMode],
      ['B', 'high', false], 'Codex controls on ' + stage);
    assert.deepEqual(await turn(), expected, 'Codex turn/start on ' + stage);
  }
  await checkRestored('unsent');
  // Another composer preferring Fast on B must not undo the unsent choice.
  disk['cowork.preferredCodexFastModeByModel'] = JSON.stringify({ B: true });
  await restart();
  sessions.set('restore', oldSession('restore'));
  await open('restore');
  await checkRestored('cold');
  await open('other');
  await open('restore');
  await checkRestored('revisit');
  await React.act(async () => { window.dispatchEvent(new Event('focus')); });
  await checkRestored('focus');

  assert.deepEqual(await codexTurn(resolveContinueModel('codex', {}, row)), ['A', 'ultra', 'priority'],
    'an ordinary continuation without overrides still inherits its row');
  disk['cowork.preferredCodexFastModeByModel'] = JSON.stringify({ B: false });
  // The picker is disabled while running. A catalog refresh CAN still
  // remove A while a follow-up waits for that turn to complete.
  sessions.set('queue', { ...oldSession('queue'), status: 'running' });
  disk['cowork.botComposerModel.queue.codex'] = 'A'; // legacy string preference
  await open('queue');
  assert.deepEqual(await turn(), ['A', 'ultra', 'priority']);
  const complete = queueCompletion('queue');
  useComposerQueueStore.getState().enqueue('queue', {
    id: 'm', displayPrompt: 'next', effectivePrompt: 'next', references: {}, attachments: [],
  });
  catalogs.getCodexModelConfig = { defaultModel: 'B', availableModels: [modelB] };
  await React.act(async () => { window.dispatchEvent(new Event('codex-model-config-updated')); });
  const foreground = await turn();
  await open('other');
  const payload = complete();
  const background = await codexTurn(resolveContinueModel('codex', payload, row));
  assert.equal(payload.codexFastMode, false);
  assert.deepEqual(foreground, expected, 'catalog fallback while mounted');
  assert.deepEqual(background, foreground, 'ownerless queue must send the same Codex settings');
  assert.equal(disk['cowork.botComposerModel.queue.codex'], 'A');

  // A replacement model without a default level must not inherit Ultra.
  catalogs.getCodexModelConfig = { defaultModel: 'B', availableModels: [
    modelA, { ...modelB, defaultReasoningEffort: null, supportedReasoningLevels: [] },
  ] };
  await React.act(async () => { window.dispatchEvent(new Event('focus')); });
  sessions.set('native', oldSession('native'));
  await open('native');
  await pick('B');
  assert.deepEqual(await turn(), ['B', undefined, null], 'native B effort, not the old A effort');


  // No isDefault: a real SDK adapter start refreshes the process catalog
  // using that thread's current model. Only the SDK transport is simulated.
  const qModels = [{ value: 'qa', displayName: 'QA' }, { value: 'qb', displayName: 'QB' }];
  catalogs.getQoderModelConfig = (await startQoder('seed', 'qa', qModels)).catalog;
  await restart();
  await open('primary', 'qoder');
  expectModel('qa');
  await open('second', 'qoder');
  await pick('qb');
  const qoderModel = () => resolveContinueModel('qoder', current.continueSelection, emptyRow).nextModel;
  const second = await startQoder('second', qoderModel(), qModels);
  assert.equal(second.sent, 'qb');
  catalogs.getQoderModelConfig = second.catalog;
  await restart(); // remount renderer, keep the adapter alive
  await open('primary', 'qoder');
  const primary = await startQoder('primary', qoderModel(), qModels);
  assert.deepEqual([current.selectedModelLabel, primary.sent], ['QA', 'qa']);
  assert.equal(current.modelOptions.find(item => !item.value)?.description, 'Use QA');
  await open('regular-qoder', 'qoder', '');
  assert.equal(current.modelOptions.find(item => !item.value)?.description, 'Use QB');
  catalogs.getQoderModelConfig = (await startQoder('explicit', 'qa', [
    qModels[0], { ...qModels[1], isDefault: true },
  ])).catalog;
  await React.act(async () => { window.dispatchEvent(new Event('qoder-model-config-updated')); });
  await open('primary', 'qoder');
  expectModel('qb');
  catalogs.getQoderModelConfig = { models: qModels.map(model => ({ ...model, isEnabled: false })) };
  await React.act(async () => { window.dispatchEvent(new Event('qoder-model-config-updated')); });
  await open('second', 'qoder');
  assert.equal(qoderModel(), undefined);
  console.log('ok - Codex resume/turn, queue flush, Qoder adapter catalog and query options');
  catalogs.getCodexModelConfig = originalCatalog;
  await restart();
  disk = originalPreferences;

  await open('main');
  expectModel('A');
  await open('bob');
  await pick('B');
  expectModel('B');
  await open('main');
  assert.equal(paints[0], 'A');
  expectModel('A');
  assert.equal(disk['cowork.preferredCodexModel'], 'C');
  assert.equal(disk['cowork.preferredGrokModel'], 'grok-legacy');
  // No model yet, no manual pick: changing effort must not import C.
  await React.act(async () => current.selectAgentConfiguration({ provider: 'codex', codexReasoningEffort: 'high', codexFastMode: true }));
  expectModel('A');
  assert.equal(sessions.get('main')?.model, 'A');
  await pick('C');
  await open('bob');
  expectModel('B');
  await open('di');
  expectModel('A');
  await open('task', 'codex', '');
  expectModel('C');
  await pick('B');
  assert.equal(disk['cowork.preferredCodexModel'], 'B');
  await open('main');
  expectModel('C');
  await open('di');
  expectModel('A');

  await restart();
  sessions.set('main', { id: 'main', provider: 'codex', model: 'A' } as SessionView);
  await open('main');
  assert.equal(paints[0], 'C');
  expectModel('C', 'A');
  // Catalog refreshes may hide a model temporarily. Never import the task's B.
  const fullCatalog = catalogs.getCodexModelConfig;
  catalogs.getCodexModelConfig = { defaultModel: 'A', options: ['A', 'B'] };
  await React.act(async () => { window.dispatchEvent(new Event('codex-model-config-updated')); });
  expectModel('A');
  catalogs.getCodexModelConfig = fullCatalog;
  await React.act(async () => { window.dispatchEvent(new Event('codex-model-config-updated')); });
  expectModel('C');
  await open('bob');
  expectModel('B');
  await open('fresh-task', 'codex', '');
  expectModel('B');
  sessions.set('existing', { id: 'existing', provider: 'codex', model: 'C' } as SessionView);
  await open('existing');
  expectModel('C');
  await pick('A');
  await restart();
  await open('existing');
  expectModel('A', 'C');

  // Same owner on another agent, same agent on another owner.
  await open('main', 'claude');
  expectModel('sonnet');
  await pick('opus');
  await open('bob', 'claude');
  expectModel('sonnet');
  assert.equal(disk['cowork.preferredClaudeModel'], 'haiku');
  await open('main', 'claude');
  expectModel('opus');
  await pick('');
  await restart();
  sessions.set('main', { id: 'main', provider: 'claude', model: 'opus' } as SessionView);
  await open('main', 'claude');
  expectModel('sonnet', 'opus');
  // A renderer's cached preference may also change via another window.
  const key = 'cowork.botComposerModel.main.claude';
  await React.act(async () => {
    disk[key] = 'opus';
    window.dispatchEvent(new Event('bot-composer-model'));
  });
  expectModel('opus');
  await open('main', 'codex');
  expectModel('C');
  await open('zero', 'opencode');
  assert.equal(current.continueSelection.model, '', 'agent default must not revive the prior row');
  assert.equal(resolveContinueModel(current.provider, current.continueSelection, { ...emptyRow, model: 'retired' }).nextModel, undefined);
  await open('main', 'bubble');
  expectModel('base');
  await pick('other');
  await open('bob', 'bubble');
  expectModel('base');
  // An ordinary task may repair a stale Grok preference. A bot must leave it alone.
  const taskGrokModel = disk['cowork.preferredGrokModel'];
  await open('main', 'grok');
  expectModel('grok-4.5');
  await pick('grok-4.6');
  assert.equal(disk['cowork.preferredGrokModel'], taskGrokModel);
  await React.act(async () => root.unmount());

  const list = (...ids: string[]) => ids.map(value => ({ value }));
  assert.equal(resolveBotComposerModel('codex', 'B', [], null), 'B');
  assert.equal(resolveBotComposerModel('codex', 'gone', list('A', 'C'), 'C'), 'C');
  assert.equal(resolveBotComposerModel('codex', 'gone', list('A', 'C'), 'gone'), 'A');
  assert.equal(resolveBotComposerModel('claude', 'claude-opus-4-8', list('opus'), null), 'opus');
  assert.equal(resolveBotComposerModel('grok', 'gpt-foreign', [], null), null);
  assert.equal(resolveBotComposerModel('minimax', 'm:p:m:u', list('p/m'), null), 'p/m');
  assert.equal(resolveBotComposerModel('qoder', 'Label', list('id'), null, [{ value: 'id', displayName: 'Label' }]), 'id');
  console.log('ok - bot picker isolation, ordinary preferences, unsent restore, request models and catalog fallback');
}

run().catch(error => { console.error(error); process.exitCode = 1; });
