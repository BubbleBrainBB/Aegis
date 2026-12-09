// A bot's model and reasoning level in the New bot dialog and on its settings
// page: which levels a model takes (Default included), when they are known,
// and that the level a form shows is the one it saves, also while a newly
// picked model's levels are still being read.
// Run: npx tsx scripts/tests/bot-model-choices.test.ts
import assert from 'node:assert/strict';
import { botLevels, effortFor, levelMenuChoices, settleEffortDraft, shownEffort, type EffortDraft } from '../../src/ui/components/bots/BotModelChoices';

type Catalog = Parameters<typeof botLevels>[2];
const noReads = { devin: null, minimax: null, antigravity: null };

function catalog(patch: Record<string, unknown> = {}): Catalog {
  return {
    options: {},
    claudeListed: [],
    codexModels: [],
    codexDefaultModel: null,
    grokModels: [],
    grokDefaultModel: null,
    grokLoaded: false,
    bubbleModels: [],
    bubbleDefaultModel: null,
    bubbleLoaded: false,
    mimoModelConfig: { defaultModel: null, options: [], availableModels: [] },
    loadMimoModels: () => {},
    kimiModelConfig: { defaultModel: null, options: [], availableModels: [] },
    devinHasModels: false,
    minimaxHasModels: false,
    antigravityHasModels: false,
    ...patch,
  } as unknown as Catalog;
}
const values = (levels: { efforts: Array<{ value: string }> }) => levels.efforts.map((choice) => choice.value);
/** A per-model read that resolved model `m` (the main process names the model it read). */
const levels = (...ids: string[]) => ({ model: 'm', defaultLevel: null, levels: ids.map((id) => ({ id, label: id })) });

let passed = 0;
function test(name: string, run: () => void) {
  run();
  passed++;
  console.log(`ok - ${name}`);
}

test('R10-04: Default reads the levels of the model the catalog names as the default (Grok, Bubble)', () => {
  const grok = catalog({
    grokLoaded: true,
    grokDefaultModel: 'grok-4.5',
    grokModels: [
      { name: 'grok-4.5', enabled: true, isDefault: true, reasoningEfforts: ['low', 'medium', 'high'] },
      { name: 'grok-5', enabled: true, isDefault: false, reasoningEfforts: ['low', 'medium', 'high', 'xhigh'] },
    ],
  });
  assert.deepEqual(values(botLevels('grok', null, grok, noReads)), ['low', 'medium', 'high'], 'no xhigh for a default that does not take it');
  assert.deepEqual(values(botLevels('grok', 'grok-5', grok, noReads)), ['low', 'medium', 'high', 'xhigh']);
  assert.equal(effortFor(botLevels('grok', null, grok, noReads), 'xhigh'), null, 'a saved xhigh on Default goes');
  const bubble = catalog({
    bubbleLoaded: true,
    bubbleDefaultModel: 'b-default',
    bubbleModels: [{ name: 'b-default', enabled: true, isDefault: true, reasoningLevels: ['low', 'high'] }],
  });
  assert.deepEqual(values(botLevels('bubble', null, bubble, noReads)), ['low', 'high'], 'Default lists its levels, not none');
  assert.equal(botLevels('bubble', null, bubble, noReads).effortsKnown, true);
});

test('R10-05: a catalog or read still loading is not a model without levels', () => {
  // Devin, MiniMax and Antigravity: an empty catalog on first render says nothing; only the model's read does.
  for (const provider of ['devin', 'minimax', 'antigravity'] as const) {
    const loading = botLevels(provider, null, catalog(), noReads);
    assert.equal(loading.effortsKnown, false, `${provider}: not known before its read`);
    assert.equal(effortFor(loading, 'high'), 'high', `${provider}: a saved high stays while it loads`);
    const failed = botLevels(provider, null, catalog(), { ...noReads, [provider]: { ...levels(), failed: true } });
    assert.equal(failed.effortsKnown, false, `${provider}: a failed read is no answer`);
    // B2: a Default the main process could not resolve answers with no model: no answer either.
    const unresolved = botLevels(provider, null, catalog(), { ...noReads, [provider]: { ...levels(), model: null } });
    assert.equal(unresolved.effortsKnown, false, `${provider}: an unresolved Default is no answer`);
    assert.equal(effortFor(unresolved, 'high'), 'high');
    const none = botLevels(provider, 'm', catalog(), { ...noReads, [provider]: levels() });
    assert.equal(none.effortsKnown, true);
    assert.equal(effortFor(none, 'high'), null, `${provider}: a model read with no levels clears it`);
    const some = botLevels(provider, 'm', catalog(), { ...noReads, [provider]: levels('low', 'high') });
    assert.equal(effortFor(some, 'high'), 'high');
  }
  // Catalogs read up front: not known until loaded, with models in it.
  assert.equal(botLevels('grok', null, catalog(), noReads).effortsKnown, false);
  assert.equal(botLevels('bubble', null, catalog({ bubbleLoaded: true }), noReads).effortsKnown, false, 'a catalog that came back empty is no answer');
  assert.equal(botLevels('codex', null, catalog(), noReads).effortsKnown, false);
  assert.equal(botLevels('mimo', null, catalog(), noReads).effortsKnown, false);
  assert.equal(botLevels('kimi', null, catalog(), noReads).effortsKnown, false);
  assert.equal(botLevels('claude', null, catalog(), noReads).effortsKnown, true, "Claude's levels are the same on every model");
});

test('R10-11: a level carried to a newly picked model is Default until that model\'s levels confirm it', () => {
  const loading = { efforts: [], effortsKnown: false };
  const takesHigh = { efforts: [{ value: 'low', label: 'Low' }, { value: 'high', label: 'High' }], effortsKnown: true };
  const takesNone = { efforts: [], effortsKnown: true };
  // Settings page: high was saved for A; the page opens on A while A's levels load.
  let draft: EffortDraft = { effort: 'high', model: 'A' };
  assert.equal(shownEffort(draft, loading, 'A'), 'high', 'kept for its own model while it loads (R10-05)');
  assert.equal(settleEffortDraft(draft, loading, 'A'), draft);
  // The person picks B, whose levels are not read yet: Save would send Default, not A's high.
  assert.equal(shownEffort(draft, loading, 'B'), null);
  assert.equal(settleEffortDraft(draft, loading, 'B'), draft, 'nothing is decided while they load');
  // B takes no levels: the high goes for good.
  const settledNone = settleEffortDraft(draft, takesNone, 'B');
  assert.deepEqual(settledNone, { effort: null, model: 'B' });
  assert.equal(shownEffort(settledNone, takesNone, 'B'), null);
  // B takes high: it is B's now, shown and sent.
  const settledHigh = settleEffortDraft(draft, takesHigh, 'B');
  assert.deepEqual(settledHigh, { effort: 'high', model: 'B' });
  assert.equal(shownEffort(settledHigh, takesHigh, 'B'), 'high');
  // Picked again on B while B loads (the menu lists B's levels only once known): kept, it was picked on B.
  draft = { effort: 'low', model: 'B' };
  assert.equal(shownEffort(draft, loading, 'B'), 'low');
  // New bot dialog: a level picked on Default, then a model picked whose levels load: Default until confirmed.
  draft = { effort: 'xhigh', model: null };
  assert.equal(shownEffort(draft, loading, 'gpt-b'), null);
  assert.equal(shownEffort(draft, takesHigh, null), null, 'a level the model does not take is never shown');
});

test('B4: while a model\'s levels are unknown, the menu offers only the level shown, so none it may not take can be picked', () => {
  const label = (value: string | null) => value ?? 'Default';
  // Grok's catalog has not come back (or could not be read): its generic list is not offered.
  const loading = { ...botLevels('grok', null, catalog(), noReads), effortLabel: label };
  assert.equal(loading.effortsKnown, false);
  assert.ok(loading.efforts.some((choice) => choice.value === 'xhigh'), 'the generic list holds xhigh');
  assert.deepEqual(levelMenuChoices(loading, null), [], 'nothing to pick but Default');
  assert.deepEqual(levelMenuChoices(loading, 'high').map((choice) => choice.value), ['high'], 'a saved level stays visible, alone');
  // Loaded, with the default model that stops at high: those levels only.
  const loaded = {
    ...botLevels('grok', null, catalog({ grokLoaded: true, grokDefaultModel: 'grok-4.5', grokModels: [{ name: 'grok-4.5', enabled: true, isDefault: true, reasoningEfforts: ['low', 'medium', 'high'] }] }), noReads),
    effortLabel: label,
  };
  assert.deepEqual(levelMenuChoices(loaded, null).map((choice) => choice.value), ['low', 'medium', 'high']);
  // The same for an agent read per model, before its read.
  assert.deepEqual(levelMenuChoices({ ...botLevels('devin', 'm', catalog(), noReads), effortLabel: label }, null), []);
});

test('FINAL-01: known only from the target model\'s own record (DeepSeek loading or failed; a saved Codex model the catalog no longer lists)', () => {
  const label = (value: string | null) => value ?? 'Default';
  // DeepSeek before its catalog came back, or after it failed: only the Default row, without levels.
  const deepseekLoading = catalog({ options: { deepseek: [{ key: 'deepseek:default', value: '', label: 'Default' }] } });
  const loading = { ...botLevels('deepseek', null, deepseekLoading, noReads), effortLabel: label };
  assert.equal(loading.effortsKnown, false, 'DeepSeek: not known before its catalog');
  assert.ok(loading.efforts.length > 0, 'the generic list is there');
  assert.deepEqual(levelMenuChoices(loading, null), [], 'but not offered: nothing unverified can be picked and saved');
  assert.deepEqual(levelMenuChoices(loading, 'high').map((choice) => choice.value), ['high'], 'a saved level stays, alone');
  // Loaded: the model's own levels.
  const deepseekLoaded = catalog({ options: { deepseek: [
    { key: 'deepseek:default', value: '', label: 'Default', deepseekReasoningEfforts: ['high', 'max'] },
    { key: 'deepseek:ds-pro', value: 'ds-pro', label: 'Pro', deepseekReasoningEfforts: ['high', 'max'] },
  ] } });
  const loaded = { ...botLevels('deepseek', 'ds-pro', deepseekLoaded, noReads), effortLabel: label };
  assert.equal(loaded.effortsKnown, true);
  assert.deepEqual(levelMenuChoices(loaded, null).map((choice) => choice.value), ['high', 'max']);

  // Codex: Bob saved gpt-old at xhigh; the catalog is non-empty but no longer lists gpt-old.
  const codex = catalog({ codexDefaultModel: 'gpt-new', codexModels: [{ name: 'gpt-new', supportedReasoningLevels: [{ effort: 'low' }, { effort: 'high' }] }] });
  const missing = botLevels('codex', 'gpt-old', codex, noReads);
  assert.equal(missing.effortsKnown, false, 'a model the catalog does not list is unknown, not a model without levels');
  const saved: EffortDraft = { effort: 'xhigh', model: 'gpt-old' };
  assert.equal(shownEffort(saved, missing, 'gpt-old'), 'xhigh', 'opening the page shows the saved level');
  assert.equal(settleEffortDraft(saved, missing, 'gpt-old'), saved, 'and nothing changes it: no pending change to save');
  assert.deepEqual(levelMenuChoices({ ...missing, effortLabel: label }, 'xhigh').map((choice) => choice.value), ['xhigh']);
  // A listed model keeps the normal rules: one it does not take goes.
  const listed = botLevels('codex', 'gpt-new', codex, noReads);
  assert.equal(listed.effortsKnown, true);
  assert.equal(settleEffortDraft({ effort: 'xhigh', model: 'gpt-new' }, listed, 'gpt-new').effort, null);
  // The same rule for the other catalogs read up front: a model not listed is unknown.
  assert.equal(botLevels('mimo', 'gone', catalog({ mimoModelConfig: { defaultModel: 'm1', options: ['m1'], availableModels: [{ id: 'm1', label: 'M1', reasoningEfforts: ['low'] }] } }), noReads).effortsKnown, false);
  assert.equal(botLevels('kimi', 'gone', catalog({ kimiModelConfig: { defaultModel: 'k1', options: ['k1'], availableModels: [{ name: 'k1', capabilities: ['thinking'] }] } }), noReads).effortsKnown, false);
  assert.equal(botLevels('bubble', 'gone', catalog({ bubbleLoaded: true, bubbleModels: [{ name: 'b1', enabled: true, isDefault: true, reasoningLevels: ['low'] }] }), noReads).effortsKnown, false);
});

console.log(`all ${passed} passed`);
