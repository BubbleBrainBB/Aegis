import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  initial,
  readPreferences,
  parseTemplateStyle,
  builtins,
  selected,
  saveTemplate,
} from '../../src/shared/publishing';
import { publishingImage, validateCards } from '../../src/electron/libs/pages/publishing';

test('per-platform choices, source names and numbering survive a fresh process', () => {
  const base = structuredClone(initial);
  base.enabled.wechat = false;
  base.selected.wechat = 'book';
  base.ratio = '1:1';
  const original = builtins.rednote[0];
  const changed = { ...original.style, size: 21 };
  const one = saveTemplate(base, 'rednote', original, changed);
  const other = saveTemplate(one.preferences, 'rednote', builtins.rednote[1], changed);
  const two = saveTemplate(other.preferences, 'rednote', original, changed);
  assert.equal(one.saved.name, 'Minimal Magazine Copy');
  assert.equal(two.saved.name, 'Minimal Magazine Copy 2');
  assert.equal(other.saved.name, 'Ink Editorial Copy');
  assert.equal(selected(two.preferences, 'rednote').name, 'Minimal Magazine');
  assert.equal(selected(two.preferences, 'wechat').name, 'Book Serif');
  assert.equal(original.style.size, 14);
  const reedit = saveTemplate(two.preferences, 'rednote', two.saved, { ...changed, spacing: 32 });
  assert.equal(reedit.saved.id, two.saved.id);
  assert.equal(reedit.preferences.copies.rednote.length, 3);
  const prefs = structuredClone(reedit.preferences);
  prefs.copies.rednote[1].name = '我的私人模板';
  prefs.selected.rednote = reedit.saved.id;
  const tmp = mkdtempSync(join(tmpdir(), 'publishing-'));
  try {
    const file = join(tmp, 'prefs.json');
    writeFileSync(file, JSON.stringify(prefs));
    const child = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        '-e',
        'const p=require("./src/shared/publishing.ts");process.stdout.write(JSON.stringify(p.readPreferences(require("fs").readFileSync(process.argv[1],"utf8"))))',
        file,
      ],
      { encoding: 'utf8' },
    );
    assert.equal(child.status, 0, child.stderr);
    assert.deepEqual(JSON.parse(child.stdout), prefs);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
test('malformed saved data and invalid styles cannot override a built-in', () => {
  assert.deepEqual(readPreferences('broken'), initial);
  assert.deepEqual(
    readPreferences('{"enabled":[],"selected":{"wechat":"magazine"},"copies":{"wechat":[null,{}]}}'),
    initial,
  );
  for (const invalid of [
    { size: 0 },
    { font: 'fake' },
    { align: 'end' },
    { spacing: 500 },
    { color: 'red; background:url(...)' },
  ]) {
    assert.throws(() => parseTemplateStyle({ ...builtins.wechat[0].style, ...invalid }));
  }
  assert.throws(() => saveTemplate(initial, 'wechat', builtins.rednote[0], builtins.rednote[0].style));
});
test('invalid card exports are rejected before opening a dialog', () => {
  assert.throws(() => validateCards([]));
  assert.throws(() => validateCards([new Uint8Array(35)]));
  assert.throws(() => validateCards(Array(1001).fill(null)));
});
test('remote attachments refuse non-HTTPS, credentials and private addresses', async () => {
  for (const url of [
    'file:///tmp/image',
    'http://example.org/x',
    'https://u:p@example.org/x',
    'https://127.0.0.1/x',
    'https://169.254.169.254/x',
  ]) {
    await assert.rejects(publishingImage(url));
  }
});
