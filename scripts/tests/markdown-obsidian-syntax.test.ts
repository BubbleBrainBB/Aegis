import assert from 'node:assert/strict';
import { EditorSelection, EditorState } from '@codemirror/state';
import {
  mapMediaSourceRanges,
  mediaSourceIsActive,
  wasMediaSourceRevealed,
} from '../../src/ui/components/markdown-media-interaction';
import {
  findNoteInTree,
  headingSlug,
  isLocalMarkdownLink,
  noteLinkCandidates,
  parseCalloutHeader,
  parseTableAlignments,
  parseWikiLink,
  renderTableCellText,
  splitTableRow,
} from '../../src/ui/components/markdown-obsidian-syntax';

// Wiki links: alias, heading, and label offsets for hiding brackets.
assert.deepEqual(parseWikiLink('[[Note]]', 10), { target: 'Note', heading: '', label: 'Note', labelFrom: 12, labelTo: 16 });
assert.deepEqual(parseWikiLink('[[Note#Intro|see intro]]', 0), { target: 'Note', heading: 'Intro', label: 'see intro', labelFrom: 13, labelTo: 22 });
assert.equal(parseWikiLink('[[#Local]]', 0)?.target, '');
assert.equal(parseWikiLink('[not wiki]', 0), null);

// Callouts.
assert.deepEqual(parseCalloutHeader('> [!Warning]- Be careful'), { type: 'warning', markerFrom: 2, markerTo: 14, title: 'Be careful' });
assert.deepEqual(parseCalloutHeader('> [!tip]'), { type: 'tip', markerFrom: 2, markerTo: 8, title: '' });
assert.equal(parseCalloutHeader('> plain quote'), null);

// Tables: escaped pipes stay in the cell, offsets point at cell text.
assert.deepEqual(splitTableRow('| a | b \\| c |', 100), [{ text: 'a', from: 102 }, { text: 'b \\| c', from: 106 }]);
assert.deepEqual(splitTableRow('a | b', 0).map(cell => cell.text), ['a', 'b']);
assert.deepEqual(parseTableAlignments('| :--- | :-: | --: | --- |'), ['left', 'center', 'right', null]);
assert.equal(renderTableCellText('**bold** `code` [link](x.md) [[Note|alias]] ==hi== a \\| b'), 'bold code link alias hi a | b');

// Link resolution.
assert.equal(isLocalMarkdownLink('./guide.md'), true);
assert.equal(isLocalMarkdownLink('#heading'), false);
assert.equal(isLocalMarkdownLink('https://example.com'), false);
assert.equal(isLocalMarkdownLink('mailto:a@b.c'), false);
assert.deepEqual(noteLinkCandidates('/proj', '/proj/docs/a.md', 'Other', 'wiki'), ['/proj/docs/Other.md', '/proj/Other.md']);
assert.deepEqual(noteLinkCandidates('/proj', 'docs/a.md', '../guide%20one.md', 'markdown'), ['/proj/guide one.md']);
assert.deepEqual(noteLinkCandidates('/proj', '/proj/docs/a.md', '/notes/x', 'wiki'), ['/proj/notes/x.md']);
const tree = { name: 'proj', path: '/proj', kind: 'dir' as const, children: [
  { name: 'notes', path: '/proj/notes', kind: 'dir' as const, children: [{ name: 'Other Note.md', path: '/proj/notes/Other Note.md', kind: 'file' as const }] },
] };
assert.equal(findNoteInTree(tree, ['/proj/docs/other note.md'], 'other note', 'wiki'), '/proj/notes/Other Note.md', 'bare wiki names match anywhere, case-insensitively');
assert.equal(findNoteInTree(tree, ['/proj/docs/missing.md'], 'missing', 'wiki'), null);
assert.equal(findNoteInTree(tree, ['/proj/docs/Other Note.md'], 'Other Note.md', 'markdown'), null, 'Markdown links do not search the vault');
assert.equal(headingSlug('Section Two!'), 'section-two');
assert.equal(headingSlug('中文 标题'), '中文-标题');

// Media source selection: collapsed media ignores non-empty drag selections,
// while an already-revealed media source stays open when selecting all or part
// of its Markdown link (e.g. to copy/cut/replace it).
{
  const doc = '![](https://example.com/logo.png)\n\nNext paragraph.';
  const imgFrom = 0;
  const imgTo = doc.indexOf('\n');
  const caretInside = EditorState.create({ doc, selection: EditorSelection.cursor(imgFrom + 1) });
  assert.equal(mediaSourceIsActive(caretInside, imgFrom, imgTo, false), true, 'empty caret reveals collapsed media');

  const fullLinkSelected = EditorState.create({ doc, selection: EditorSelection.range(imgFrom, imgTo) });
  assert.equal(mediaSourceIsActive(fullLinkSelected, imgFrom, imgTo, false), false, 'drag selection does not expand collapsed media');
  assert.equal(mediaSourceIsActive(fullLinkSelected, imgFrom, imgTo, true), true, 'selecting full revealed image link keeps source visible');

  const urlOnlySelected = EditorState.create({ doc, selection: EditorSelection.range(imgFrom + 4, imgTo - 1) });
  assert.equal(mediaSourceIsActive(urlOnlySelected, imgFrom, imgTo, true), true, 'selecting part of revealed image link keeps source visible');

  const caretOutside = EditorState.create({ doc, selection: EditorSelection.cursor(imgTo + 2) });
  assert.equal(mediaSourceIsActive(caretOutside, imgFrom, imgTo, true), false, 'moving caret outside collapses revealed media');

  assert.equal(wasMediaSourceRevealed([{ from: 0, to: 12 }], 0, 12), true);
  assert.equal(wasMediaSourceRevealed([{ from: 0, to: 12 }], 12, 24), false, 'adjacent sibling media does not inherit revealed state');

  const tr = caretInside.update({ changes: { from: 0, to: 0, insert: 'Hi\n' } });
  assert.deepEqual(mapMediaSourceRanges([{ from: imgFrom, to: imgTo }], tr.changes), [{ from: 0, to: imgTo + 3 }]);
}

console.log('markdown-obsidian-syntax: wiki links, callouts, tables, link resolution and media source selection passed');
