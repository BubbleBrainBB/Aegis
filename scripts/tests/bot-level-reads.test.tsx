// A bot's reasoning level as the forms really hold it, with the hooks mounted
// (React, no DOM): the per-model level reads answer only for the model asked
// about, also after switching agents and back to a cached model (B1); a
// Default whose model could not be resolved is no answer (B2); and a save made
// while a newly picked model's levels load stays what the form shows once they
// arrive (B3).
// Run: npx tsx scripts/tests/bot-level-reads.test.tsx
import assert from 'node:assert/strict';
import type { DevinThoughtLevels } from '../../src/shared/types';

type Read = { model: string | null; levels: Array<{ id: string; label: string }>; defaultLevel: string | null; failed?: boolean };

/** Reads the main process would answer, per agent; a pending read waits for `release`. */
const answers = new Map<string, Read>();
const reads: string[] = [];
const pending = new Map<string, () => void>();
let holdReads = false;
function answer(agent: string, model: string | null): Promise<Read> {
  const key = `${agent}:${model ?? ''}`;
  reads.push(key);
  const result = answers.get(key) ?? { model: model || null, levels: [], defaultLevel: null };
  if (!holdReads) return Promise.resolve(result);
  return new Promise((resolve) => pending.set(key, () => resolve(result)));
}
const noop = () => {};
// Just enough of a document for React to mount components that render nothing.
const fakeDocument: Record<string, unknown> = { nodeType: 9, addEventListener: noop, removeEventListener: noop, activeElement: null, body: null };
fakeDocument.defaultView = { document: fakeDocument, HTMLIFrameElement: class {} };
const globals = globalThis as unknown as Record<string, unknown>;
globals.IS_REACT_ACT_ENVIRONMENT = true;
const catalogs: Record<string, unknown> = {
  getDevinModelConfig: { defaultModel: 'devin-1', options: ['devin-1', 'devin-2'], availableModels: [{ id: 'devin-1', label: 'Devin 1' }, { id: 'devin-2', label: 'Devin 2' }] },
};
const electron: Record<string, unknown> = {
  getDevinThoughtLevels: (model: string | null) => answer('devin', model),
  getMinimaxThinkingEfforts: (model: string | null) => answer('minimax', model),
  getAntigravityThoughtLevels: (model: string | null) => answer('antigravity', model),
};
// Every other bridge call the composer's catalogs make: a catalog given above, else an empty answer.
globals.window = {
  addEventListener: noop,
  removeEventListener: noop,
  setTimeout,
  clearTimeout,
  electron: new Proxy(electron, {
    get: (target, name: string) => target[name] ?? (async () => catalogs[name] ?? (name.endsWith('ModelConfig') ? { defaultModel: null, options: [], availableModels: [] } : {})),
  }),
};
const storage = new Map<string, string>();
globals.localStorage = { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => void storage.set(key, value), removeItem: (key: string) => void storage.delete(key) };

const levels = (model: string | null, ...ids: string[]): Read => ({ model, levels: ids.map((id) => ({ id, label: id })), defaultLevel: null });

async function main() {
  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { useDevinThoughtLevels } = await import('../../src/ui/hooks/useDevinThoughtLevels');
  const { useMinimaxThinkingEfforts } = await import('../../src/ui/hooks/useMinimaxThinkingEfforts');
  const { useAntigravityThoughtLevels } = await import('../../src/ui/hooks/useAntigravityThoughtLevels');
  const { botLevels, settleEffortDraft, shownEffort, useEffortDraft } = await import('../../src/ui/components/bots/BotModelChoices');

  const { useBotModelChoices } = await import('../../src/ui/components/bots/BotModelChoices');
  const containerOf = () => ({ nodeType: 1, tagName: 'DIV', nodeName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: fakeDocument, addEventListener: noop, removeEventListener: noop, textContent: '', firstChild: null, removeChild: noop });
  const mount = () => createRoot(containerOf() as unknown as Element);
  const settle = () => React.act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  const catalog = {} as Parameters<typeof botLevels>[2];

  // --- B1: switch to another agent and back to a cached model: its levels are still its own ---
  const hooks = { devin: useDevinThoughtLevels, minimax: useMinimaxThinkingEfforts, antigravity: useAntigravityThoughtLevels } as const;
  for (const agent of ['devin', 'minimax', 'antigravity'] as const) {
    answers.set(`${agent}:${agent}-1`, levels(`${agent}-1`, 'low', 'high'));
    answers.set(`${agent}:${agent}-2`, levels(`${agent}-2`));
    let seen: DevinThoughtLevels | null = null;
    // The forms ask with the model only while the bot is on that agent, as BotModelChoices does.
    function Probe({ provider, model }: { provider: string; model: string | null }) {
      seen = hooks[agent](provider === agent ? model : null, provider === agent) as DevinThoughtLevels | null;
      return null;
    }
    const root = mount();
    const before = reads.length;
    await React.act(async () => root.render(<Probe provider={agent} model={`${agent}-1`} />));
    await settle();
    assert.deepEqual(seen!.levels.map((level) => level.id), ['low', 'high'], `${agent}: first read`);
    // Over to Claude and back: the cached read for the same model is its answer, not dropped as stale.
    await React.act(async () => root.render(<Probe provider="claude" model={null} />));
    await React.act(async () => root.render(<Probe provider={agent} model={`${agent}-1`} />));
    assert.deepEqual(seen!.levels.map((level) => level.id), ['low', 'high'], `${agent}: back on the same model, its levels on the first render`);
    await settle();
    assert.deepEqual(seen!.levels.map((level) => level.id), ['low', 'high'], `${agent}: and after`);
    assert.equal(reads.slice(before).filter((key) => key === `${agent}:${agent}-1`).length, 1, `${agent}: read once, from the cache after`);
    // Another model, still being read: never the first model's levels in the meantime.
    holdReads = true;
    let duringSwitch: DevinThoughtLevels | null | 'unset' = 'unset';
    function Watch({ model }: { model: string }) {
      const value = hooks[agent](model, true) as DevinThoughtLevels | null;
      if (model === `${agent}-2`) duringSwitch = value;
      return null;
    }
    const other = mount();
    await React.act(async () => other.render(<Watch model={`${agent}-1`} />));
    await React.act(async () => other.render(<Watch model={`${agent}-2`} />));
    assert.equal(duringSwitch, null, `${agent}: the new model's levels are unknown until read`);
    assert.equal(botLevels(agent, `${agent}-2`, catalog, { devin: null, minimax: null, antigravity: null, [agent]: duringSwitch }).effortsKnown, false);
    pending.get(`${agent}:${agent}-2`)?.();
    holdReads = false;
    await settle();
    assert.deepEqual((duringSwitch as DevinThoughtLevels | null)?.levels, [], `${agent}: then its own answer`);
    await React.act(async () => { root.unmount(); other.unmount(); });
    console.log(`ok - B1 ${agent}: a cached model's levels survive a switch away and back; another model's read is never shown early`);
  }

  // --- B1 through the form's own hook: Devin, over to Claude, back to Devin on the same model ---
  {
    answers.set('devin:devin-1', levels('devin-1', 'low', 'high'));
    let choices: { efforts: Array<{ value: string }>; effortsKnown: boolean } | null = null;
    function Choices({ provider, model }: { provider: string; model: string | null }) {
      choices = useBotModelChoices(provider as 'devin', model, 'agent');
      return null;
    }
    const root = mount();
    await React.act(async () => root.render(<Choices provider="devin" model="devin-1" />));
    await settle();
    await settle();
    assert.deepEqual(choices!.efforts.map((choice) => choice.value), ['low', 'high'], 'Devin 1 lists its levels');
    assert.equal(choices!.effortsKnown, true);
    await React.act(async () => root.render(<Choices provider="claude" model={null} />));
    await settle();
    await React.act(async () => root.render(<Choices provider="devin" model="devin-1" />));
    assert.deepEqual(choices!.efforts.map((choice) => choice.value), ['low', 'high'], 'back on Devin 1: its levels at once, from the cache');
    await settle();
    assert.deepEqual(choices!.efforts.map((choice) => choice.value), ['low', 'high'], 'and they stay (the reviewer saw them vanish)');
    assert.equal(choices!.effortsKnown, true);
    await React.act(async () => root.unmount());
    console.log('ok - B1 form: back on the same Devin model after Claude, its levels stay listed');
  }

  // --- B2: a Default the main process could not resolve answers with no model: unknown, a saved level stays ---
  for (const agent of ['devin', 'minimax', 'antigravity'] as const) {
    const unresolved = { model: null, levels: [], defaultLevel: null };
    const reads = { devin: null, minimax: null, antigravity: null, [agent]: unresolved };
    const result = botLevels(agent, null, catalog, reads);
    assert.equal(result.effortsKnown, false, `${agent}: no model resolved is no answer`);
    assert.equal(shownEffort({ effort: 'high', model: null }, result, null), 'high', `${agent}: a saved Default/high is shown and kept`);
    assert.equal(settleEffortDraft({ effort: 'high', model: null }, result, null).effort, 'high');
    // A model that was resolved and read with no levels is an answer.
    const none = botLevels(agent, null, catalog, { ...reads, [agent]: { model: `${agent}-default`, levels: [], defaultLevel: null } });
    assert.equal(none.effortsKnown, true);
  }
  console.log('ok - B2: an unresolved Default keeps the saved level; a resolved model with none clears it');

  // --- B3: save while the new model's levels load, then they arrive: the form stays what was saved ---
  {
    let form: { shown: string | null; setEffort: (effort: string | null, model: string | null) => void } | null = null;
    function Form({ model, known, efforts }: { model: string | null; known: boolean; efforts: string[] }) {
      form = useEffortDraft({ efforts: efforts.map((value) => ({ value, label: value })), effortsKnown: known }, model, { effort: 'high', model: 'A' });
      return null;
    }
    const root = mount();
    await React.act(async () => root.render(<Form model="A" known efforts={['low', 'high']} />));
    assert.equal(form!.shown, 'high', 'A/high as saved');
    // Picks B; its levels are being read: the form shows Default, which is what Save sends.
    await React.act(async () => root.render(<Form model="B" known={false} efforts={[]} />));
    assert.equal(form!.shown, null);
    const submitted = form!.shown;
    // Saved B/null: the page syncs its draft to what was submitted (BotSettingsPage.save).
    await React.act(async () => form!.setEffort(submitted, 'B'));
    // B's levels arrive and take high: the form still shows what was saved, with nothing to save.
    await React.act(async () => root.render(<Form model="B" known efforts={['low', 'high']} />));
    await settle();
    assert.equal(form!.shown, null, 'stays Default, as saved');
    // Without the sync (what the reviewer saw), the held high would have come back over the saved value.
    assert.equal(settleEffortDraft({ effort: 'high', model: 'A' }, { efforts: [{ value: 'high', label: 'high' }], effortsKnown: true }, 'B').effort, 'high');
    await React.act(async () => root.unmount());
    console.log('ok - B3: a save made while the levels load is what the form shows after they arrive');
  }
  console.log('bot-level-reads: ok');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
