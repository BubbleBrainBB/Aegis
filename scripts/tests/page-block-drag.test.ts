// Moving blocks of a page: what counts as one block, and what the text is
// after a block was put between two others.
// Run: npx tsx scripts/tests/page-block-drag.test.ts
import assert from 'node:assert/strict';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { EditorState } from '@codemirror/state';
import { movePageBlock, pageBlocks, pageGaps, type PageDrop } from '../../src/ui/components/pages/page-block-drag-extension';

const stateOf = (doc: string) => EditorState.create({ doc, extensions: [markdown({ base: markdownLanguage })] });
const blocksOf = (doc: string) => {
  const state = stateOf(doc);
  return pageBlocks(state).map((block) => state.sliceDoc(block.from, block.to));
};
/**
 * The text after block `index` was let go in space `gap`, with `|` where the
 * caret is; null when nothing moves. Without a place named, that is right
 * above the block under the space, and for the last space right under the
 * last block: the places between blocks.
 */
const moved = (doc: string, index: number, gap: number, where?: PageDrop['where']): string | null => {
  const state = stateOf(doc);
  const blocks = pageBlocks(state);
  const move = movePageBlock(state, blocks, index, { gap, where: where ?? (gap < blocks.length ? 'above' : 'under') });
  if (!move) return null;
  const next = state.update({ changes: move.changes }).state.doc.toString();
  return `${next.slice(0, move.caret)}|${next.slice(move.caret)}`;
};

const tests: Array<[string, () => void]> = [
  ['blocks: what Markdown has at its top level, a list as a whole', () => {
    const doc = [
      '# Title',
      '',
      'A paragraph',
      'on two lines.',
      '',
      '- one',
      '  - nested',
      '- two',
      '',
      '1. first',
      '2. second',
      '',
      '```ts',
      'const a = 1;',
      '',
      'const b = 2;',
      '```',
      '',
      '> quoted',
      '> more',
      '',
      '| A | B |',
      '| - | - |',
      '| 1 | 2 |',
      '',
      '---',
      '',
      '![](cover.png)',
      '',
    ].join('\n');
    assert.deepEqual(blocksOf(doc), [
      '# Title',
      'A paragraph\non two lines.',
      '- one\n  - nested\n- two',
      '1. first\n2. second',
      '```ts\nconst a = 1;\n\nconst b = 2;\n```',
      '> quoted\n> more',
      '| A | B |\n| - | - |\n| 1 | 2 |',
      '---',
      '![](cover.png)',
    ]);
    assert.deepEqual(blocksOf(''), []);
    assert.deepEqual(blocksOf('\n\n\n'), []);
    assert.deepEqual(blocksOf('only'), ['only']);
    // A loose list, with blank lines between its items, is still one.
    assert.deepEqual(blocksOf('- a\n\n- b\n\n- c\n\nafter'), ['- a\n\n- b\n\n- c', 'after']);
    // Blocks that follow each other without a blank line are each their own.
    assert.deepEqual(blocksOf('# Title\ntext\n```\ncode\n```'), ['# Title', 'text', '```\ncode\n```']);
  }],
  ['blocks: front matter at the top is left out', () => {
    assert.deepEqual(blocksOf('---\ntitle: Plan\ntags: [a]\n---\n\n# Plan\n\ntext'), ['# Plan', 'text']);
    // A rule further down is a block like any other.
    assert.deepEqual(blocksOf('text\n\n---\n\nmore'), ['text', '---', 'more']);
  }],
  ['moving: down, up, to the top and to the end', () => {
    const doc = 'one\n\ntwo\n\nthree\n\nfour\n';
    assert.equal(moved(doc, 0, 2), 'two\n\n|one\n\nthree\n\nfour\n');
    assert.equal(moved(doc, 0, 4), 'two\n\nthree\n\nfour\n\n|one\n', 'under the last block, the line break that ended the text still ends it');
    assert.equal(moved(doc, 3, 0), '|four\n\none\n\ntwo\n\nthree\n');
    assert.equal(moved(doc, 2, 1), 'one\n\n|three\n\ntwo\n\nfour\n');
    assert.equal(moved(doc, 1, 3), 'one\n\nthree\n\n|two\n\nfour\n');
    assert.equal(moved(doc, 1, 4), 'one\n\nthree\n\nfour\n\n|two\n');
  }],
  ['moving: the gaps right above and under a block are where it is', () => {
    const doc = 'one\n\ntwo\n\nthree';
    assert.equal(moved(doc, 1, 1), null);
    assert.equal(moved(doc, 1, 2), null);
    assert.equal(moved(doc, 0, 0), null);
    assert.equal(moved(doc, 2, 3), null);
    assert.equal(moved('alone', 0, 0), null);
    assert.equal(moved('alone', 0, 1), null);
    assert.equal(moved(doc, 5, 0), null);
    assert.equal(moved(doc, 0, 9), null);
  }],
  ['moving: whole blocks, whatever is in them', () => {
    const doc = 'intro\n\n- one\n  - nested\n- two\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n\noutro';
    assert.equal(moved(doc, 1, 3), 'intro\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n\n|- one\n  - nested\n- two\n\noutro', 'the list goes as one, its nested item with it');
    assert.equal(moved(doc, 2, 0), '|```ts\nconst a = 1;\n\nconst b = 2;\n```\n\nintro\n\n- one\n  - nested\n- two\n\noutro', 'the code block goes as one, the blank line in it too');
    // What moved is the same blocks in another order.
    const state = stateOf(doc);
    const after = stateOf(moved(doc, 3, 1)!.replace('|', ''));
    assert.deepEqual(
      pageBlocks(after).map((block) => after.sliceDoc(block.from, block.to)),
      ['intro', 'outro', '- one\n  - nested\n- two', '```ts\nconst a = 1;\n\nconst b = 2;\n```'],
    );
    assert.equal(pageBlocks(state).length, 4);
  }],
  ['moving: a blank line is made where blocks would run into each other', () => {
    // A heading right over its text, and a code block right under a paragraph.
    const doc = '# Title\ntext\n```\ncode\n```\n\nlast';
    // Text put under another paragraph must not become part of it.
    assert.equal(moved(doc, 3, 2), '# Title\ntext\n\n|last\n\n```\ncode\n```', 'the paragraph above had only a line break under it');
    assert.deepEqual(blocksOf(moved(doc, 3, 2)!.replace('|', '')), ['# Title', 'text', 'last', '```\ncode\n```']);
    // Taking out what stood between two blocks leaves a blank line between them.
    assert.equal(moved(doc, 1, 4), '# Title\n\n```\ncode\n```\n\nlast\n\n|text');
    assert.deepEqual(blocksOf(moved(doc, 1, 4)!.replace('|', '')), ['# Title', '```\ncode\n```', 'last', 'text']);
    // Where there were more blank lines, the wider space is the one that stays.
    assert.equal(moved('a\n\n\n\nb\n\nc\n\nd', 1, 4), 'a\n\n\n\nc\n\nd\n\n|b');
  }],
  ['spaces: blank lines over each block and under the last', () => {
    const sizes = (doc: string) => {
      const state = stateOf(doc);
      return pageGaps(state, pageBlocks(state)).sizes;
    };
    assert.deepEqual(sizes('a\n\nb'), [0, 1, 0]);
    assert.deepEqual(sizes('\n\na\n\n\n\nb\n'), [2, 3, 1], 'a line break at the end is an empty last line');
    assert.deepEqual(sizes('# t\ntext'), [0, 0, 0]);
    assert.deepEqual(sizes('---\ntitle: x\n---\n\n\na'), [2, 0], 'counted from under the front matter');
    assert.deepEqual(sizes(''), [0]);
  }],
  ['let go on a blank line: the block takes that line, the blank lines stay', () => {
    // Down through the blank lines under it, line by line.
    const down = 'A\n\nX\n\n\n\n\nB';
    assert.equal(moved(down, 1, 2, 0), 'A\n\n\n|X\n\n\n\nB', 'one line down');
    assert.equal(moved(down, 1, 2, 2), 'A\n\n\n\n\n|X\n\nB', 'three lines down: exactly on the line let go on');
    assert.equal(moved(down, 1, 2, 3), 'A\n\n\n\n\n|X\n\nB', 'the last blank line stays between it and the block under it');
    assert.equal(moved(down, 1, 2, 'above'), 'A\n\n\n\n\n|X\n\nB');
    // And up through the ones over it.
    const up = 'A\n\n\n\n\nX\n\nB';
    assert.equal(moved(up, 1, 1, 2), 'A\n\n\n|X\n\n\n\nB');
    assert.equal(moved(up, 1, 1, 1), 'A\n\n|X\n\n\n\n\nB');
    assert.equal(moved(up, 1, 1, 0), 'A\n\n|X\n\n\n\n\nB', 'the first blank line stays between it and the block over it');
    assert.equal(moved(up, 1, 1, 'under'), 'A\n\n|X\n\n\n\n\nB');
    // Nothing but blank lines changed place: the text has as many lines as before.
    for (const result of [moved(down, 1, 2, 0), moved(down, 1, 2, 2), moved(up, 1, 1, 2), moved(up, 1, 1, 1)]) {
      assert.equal(result!.replace('|', '').split('\n').length, down.split('\n').length);
    }
    assert.equal(moved(up, 1, 1, 3), 'A\n\n\n\n|X\n\n\nB', 'onto the line right over it: one line up');
    // Where it is, it stays: the single blank lines beside it are what keeps it apart.
    assert.equal(moved('A\n\nX\n\nB', 1, 1, 0), null);
    assert.equal(moved('A\n\nX\n\nB', 1, 2, 0), null);
    assert.equal(moved('A\n\nX\n\nB', 1, 1, 'under'), null);
    assert.equal(moved('A\n\nX\n\nB', 1, 2, 'above'), null);
  }],
  ['let go on a blank line elsewhere: it lands there, and where it was closes', () => {
    const doc = 'A\n\nX\n\nB\n\n\n\n\nC';
    assert.equal(moved(doc, 1, 3, 1), 'A\n\nB\n\n|X\n\n\nC', 'on the second of four blank lines: one over it, two under');
    assert.equal(moved(doc, 1, 3, 2), 'A\n\nB\n\n\n|X\n\nC');
    assert.equal(moved(doc, 1, 3, 0), 'A\n\nB\n\n|X\n\n\nC', 'never right against the block over it');
    assert.equal(moved(doc, 1, 3, 3), 'A\n\nB\n\n\n|X\n\nC', 'nor against the one under it');
    assert.equal(moved(doc, 1, 3, 'under'), 'A\n\nB\n\n|X\n\n\n\nC', 'right under B, the other blank lines stay under it');
    assert.equal(moved(doc, 1, 3, 'above'), 'A\n\nB\n\n\n\n|X\n\nC', 'right above C, the other blank lines stay over it');
    // Blank lines after the last block are places like any other.
    const tail = 'A\n\nX\n\nB\n\n\n\n';
    assert.equal(moved(tail, 1, 3, 2), 'A\n\nB\n\n\n|X\n', 'on the third line under B');
    assert.equal(moved(tail, 1, 3, 0), 'A\n\nB\n\n|X\n\n', 'the line it took is no longer blank: two are left under it');
    assert.equal(moved(tail, 1, 3, 'under'), 'A\n\nB\n\n|X\n\n\n\n');
    // And blank lines before the first.
    assert.equal(moved('\n\n\nA\n\nX', 1, 0, 0), '|X\n\n\nA', 'on the very first line');
    assert.equal(moved('\n\n\nA\n\nX', 1, 0, 1), '\n|X\n\nA');
    // The block comes out of a wide space: what stays is as wide as the wider side was.
    assert.equal(moved('A\n\n\n\nX\n\nB\n\nC', 1, 4, 'under'), 'A\n\n\n\nB\n\nC\n\n|X');
  }],
];

let failed = 0;
for (const [name, run] of tests) {
  try {
    run();
    console.log(`ok - ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`not ok - ${name}\n`, error);
  }
}
console.log(failed ? `${failed} of ${tests.length} failed` : `all ${tests.length} passed`);
if (failed) process.exit(1);
