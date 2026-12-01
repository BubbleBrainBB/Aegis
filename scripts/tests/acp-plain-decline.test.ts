import assert from 'node:assert/strict';

// A plain decline (Esc, Stop turn, a phone's Deny) answers this request
// only. ACP agents may list a persistent "reject_always" before the one-time
// reject; the adapters must not pick it unless it is named explicitly, and
// cancel the request when no one-time reject exists.

type Resolve = (decision: unknown, options: unknown[]) => string | null;

async function main(): Promise<void> {
  const adapters: Array<[string, { prototype: object }]> = [
    ['devin', (await import('../../src/electron/libs/provider/devin-acp-adapter')).DevinAcpAdapter],
    ['grok', (await import('../../src/electron/libs/provider/grok-acp-adapter')).GrokAcpAdapter],
    ['minimax', (await import('../../src/electron/libs/provider/minimax-acp-adapter')).MinimaxAcpAdapter],
    ['mimo', (await import('../../src/electron/libs/provider/mimo-acp-adapter')).MimoAcpAdapter],
    ['antigravity', (await import('../../src/electron/libs/provider/antigravity-acp-adapter')).AntigravityAcpAdapter],
  ];
  const both = [
    { optionId: 'reject_always', name: 'Always reject', kind: 'reject_always' },
    { optionId: 'allow_once', name: 'Allow', kind: 'allow_once' },
    { optionId: 'reject_once', name: 'Reject', kind: 'reject_once' },
  ];
  const onlyAlways = [
    { optionId: 'allow_once', name: 'Allow', kind: 'allow_once' },
    { optionId: 'reject_always', name: 'Always reject', kind: 'reject_always' },
  ];
  for (const [name, Adapter] of adapters) {
    const resolve = (Adapter.prototype as unknown as { resolveOptionId: Resolve }).resolveOptionId.bind({});
    assert.equal(resolve({ behavior: 'deny' }, both), 'reject_once', `${name}: a plain decline is one-time`);
    assert.equal(resolve({ behavior: 'deny' }, onlyAlways), null, `${name}: no one-time reject, so the request is cancelled`);
    assert.equal(
      resolve({ behavior: 'deny', updatedInput: { optionId: 'reject_always' } }, both),
      'reject_always',
      `${name}: an explicit pick still works`
    );
    assert.equal(resolve({ behavior: 'allow' }, both), 'allow_once', `${name}: allow is unchanged`);
    // A kind decides; words inside an id only matter for untyped options.
    const allowNamedReject = [{ optionId: 'allow-rejected-job', name: 'Allow', kind: 'allow_once' }];
    assert.equal(resolve({ behavior: 'deny' }, allowNamedReject), null, `${name}: an allow option is never a decline`);
    const untyped = [{ optionId: 'approve', name: 'Approve' }, { optionId: 'reject', name: 'Reject' }];
    assert.equal(resolve({ behavior: 'deny' }, untyped), 'reject', `${name}: an untyped reject id still declines`);
  }
  console.log('acp plain decline: ok');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
