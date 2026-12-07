// Where comment cards stand in the margin of a page: beside their passages,
// clear of each other, the open one exactly at its passage.
// Run: npx tsx scripts/tests/page-comment-layout.test.ts
import assert from 'node:assert/strict';
import { stackCommentCards } from '../../src/ui/components/pages/page-comment-layout';

const card = (id: string, want: number, height = 80) => ({ id, want, height });

const tests: Array<[string, () => void]> = [
  ['cards far apart stand at their passages', () => {
    assert.deepEqual(stackCommentCards([card('a', 100), card('b', 400), card('c', 900)], null), { a: 100, b: 400, c: 900 });
    assert.deepEqual(stackCommentCards([], null), {});
    // Whatever order they are given in.
    assert.deepEqual(stackCommentCards([card('c', 900), card('a', 100)], null), { a: 100, c: 900 });
  }],
  ['with none open, a card too close to the one above moves down', () => {
    assert.deepEqual(stackCommentCards([card('a', 100), card('b', 120), card('c', 130)], null), { a: 100, b: 188, c: 276 });
    // A tall card pushes further.
    assert.deepEqual(stackCommentCards([card('a', 100, 200), card('b', 150)], null), { a: 100, b: 308 });
    // One far enough below stays where its passage is.
    assert.deepEqual(stackCommentCards([card('a', 100), card('b', 120), card('c', 500)], null), { a: 100, b: 188, c: 500 });
  }],
  ['the open card is at its passage: the ones above move up, the ones below down', () => {
    assert.deepEqual(stackCommentCards([card('a', 300), card('b', 320), card('c', 330)], 'b'), { a: 232, b: 320, c: 408 });
    assert.deepEqual(stackCommentCards([card('a', 300), card('b', 320), card('c', 330)], 'c'), { a: 154, b: 242, c: 330 });
    assert.deepEqual(stackCommentCards([card('a', 300), card('b', 320), card('c', 330)], 'a'), { a: 300, b: 388, c: 476 });
    // Cards that were clear of it stay.
    assert.deepEqual(stackCommentCards([card('a', 100), card('b', 600), card('c', 1000)], 'b'), { a: 100, b: 600, c: 1000 });
    // An id no card has: as with none open.
    assert.deepEqual(stackCommentCards([card('a', 100), card('b', 120)], 'gone'), { a: 100, b: 188 });
  }],
  ['no card goes above the top of the page', () => {
    assert.deepEqual(stackCommentCards([card('a', 2)], null), { a: 12 });
    // The open one gives way when the cards above it have no room.
    assert.deepEqual(stackCommentCards([card('a', 20), card('b', 30), card('c', 40)], 'c'), { a: 12, b: 100, c: 188 });
  }],
  ['its own gap and top', () => {
    assert.deepEqual(stackCommentCards([card('a', 0), card('b', 10)], null, 20, 0), { a: 0, b: 100 });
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
