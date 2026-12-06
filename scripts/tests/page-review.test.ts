// Reviewing an agent's changes to a page: which lines differ from the text
// before, accepting and rejecting one change, and keeping the person's own
// edits out of what is to review.
// Run: npx tsx scripts/tests/page-review.test.ts
import assert from 'node:assert/strict';
import { acceptReviewHunk, pageReviewHunks, rebaseReview, rejectReviewHunk } from '../../src/shared/page-review';

const text = (...lines: string[]) => lines.join('\n');
const shape = (base: string, current: string) => pageReviewHunks(base, current).map((h) => [h.removed.join('|'), h.added.join('|')]);

/** Applying every hunk to the base must give the page: the hunks are a whole account of the difference. */
function assertAccounts(base: string, current: string) {
  let rebuilt = base;
  for (const hunk of [...pageReviewHunks(base, current)].reverse()) rebuilt = acceptReviewHunk(rebuilt, hunk);
  assert.equal(rebuilt, current);
  let undone = current;
  for (const hunk of [...pageReviewHunks(base, current)].reverse()) undone = rejectReviewHunk(undone, hunk);
  assert.equal(undone, base);
}

const tests: Array<[string, () => void]> = [
  ['nothing differs, nothing to review', () => {
    assert.deepEqual(pageReviewHunks('a\nb', 'a\nb'), []);
    assert.deepEqual(pageReviewHunks('', ''), []);
  }],
  ['a replaced line, added lines and removed lines are each one change', () => {
    const base = text('# Plan', '', 'Old sentence.', '', '- one', '- two', '', 'End.');
    const page = text('# Plan', '', 'New sentence.', '', '- one', '- two', '- three', '', 'End.', '', 'Appendix');
    assert.deepEqual(shape(base, page), [['Old sentence.', 'New sentence.'], ['', '- three'], ['', '|Appendix']]);
    const hunks = pageReviewHunks(base, page);
    assert.deepEqual([hunks[0].baseStart, hunks[0].baseEnd, hunks[0].start, hunks[0].end], [2, 3, 2, 3]);
    assert.deepEqual([hunks[1].baseStart, hunks[1].baseEnd, hunks[1].start, hunks[1].end], [6, 6, 6, 7]);
    assertAccounts(base, page);
    assert.deepEqual(shape(page, base), [['New sentence.', 'Old sentence.'], ['- three', ''], ['|Appendix', '']]);
  }],
  ['a block replaced by a longer one stays one change', () => {
    const base = text('Intro', '', 'Sessions can only read.', '', 'Outro');
    const page = text('Intro', '', '| Entry | Access |', '| --- | --- |', '| Side chat | Edits |', '', 'Outro');
    const hunks = pageReviewHunks(base, page);
    assert.equal(hunks.length, 1);
    assert.deepEqual(hunks[0].removed, ['Sessions can only read.']);
    assert.deepEqual(hunks[0].added, ['| Entry | Access |', '| --- | --- |', '| Side chat | Edits |']);
    assertAccounts(base, page);
  }],
  ['an empty page filled, and a page emptied', () => {
    assert.deepEqual(shape('', 'a\nb'), [['', 'a|b']]);
    assert.deepEqual(shape('a\nb', ''), [['a|b', '']]);
    assertAccounts('', 'a\nb');
    assertAccounts('a\nb', '');
  }],
  ['any two texts are accounted for in full', () => {
    // A fixed pseudo-random walk over small edits: the hunks must always rebuild both sides.
    let seed = 7;
    const next = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    for (let round = 0; round < 300; round++) {
      const lines = Array.from({ length: next(12) }, () => `line ${next(6)}`);
      const edited = [...lines];
      for (let edit = next(5); edit > 0; edit--) {
        const at = next(edited.length + 1);
        const kind = next(3);
        if (kind === 0) edited.splice(at, 0, `new ${next(4)}`);
        else if (kind === 1 && edited.length) edited.splice(Math.min(at, edited.length - 1), 1);
        else if (edited.length) edited[Math.min(at, edited.length - 1)] = `changed ${next(4)}`;
      }
      assertAccounts(lines.join('\n'), edited.join('\n'));
    }
  }],
  ['texts too different to line up are one change, still accounted for', () => {
    const base = Array.from({ length: 2000 }, (_, i) => `a${i}`).join('\n');
    const page = Array.from({ length: 2000 }, (_, i) => `b${i}`).join('\n');
    assert.equal(pageReviewHunks(base, page).length, 1);
    assertAccounts(base, page);
    assertAccounts(`start\n${base}\nend`, `start\n${page}\nend`);
  }],
  ['accepting one change leaves the others to review; rejecting one takes its lines out', () => {
    const base = text('A', 'B', 'C', 'D');
    const page = text('A', 'B2', 'C', 'D', 'E');
    const [first, second] = pageReviewHunks(base, page);
    const accepted = acceptReviewHunk(base, first);
    assert.equal(accepted, text('A', 'B2', 'C', 'D'));
    assert.deepEqual(shape(accepted, page), [['', 'E']]);
    const rejected = rejectReviewHunk(page, second);
    assert.equal(rejected, text('A', 'B2', 'C', 'D'));
    assert.deepEqual(shape(base, rejected), [['B', 'B2']]);
    // Both accepted: nothing left.
    assert.deepEqual(pageReviewHunks(acceptReviewHunk(accepted, pageReviewHunks(accepted, page)[0]), page), []);
  }],
  ['what the person types outside the agent\'s change is not to review', () => {
    const base = text('Intro', '', 'Old.', '', 'Outro');
    const agent = text('Intro', '', 'New from the agent.', '', 'Outro');
    // Edits a line the agent left alone, and adds one at the end.
    const typed = text('Intro, edited by me', '', 'New from the agent.', '', 'Outro', 'My last line');
    const rebased = rebaseReview(base, agent, typed);
    assert.equal(rebased, text('Intro, edited by me', '', 'Old.', '', 'Outro', 'My last line'));
    assert.deepEqual(shape(rebased, typed), [['Old.', 'New from the agent.']], 'only the agent\'s change is left to review');
    // Removing an untouched line is theirs too.
    assert.equal(rebaseReview(base, agent, text('Intro', '', 'New from the agent.', '')), text('Intro', '', 'Old.', ''));
  }],
  ['what the person types inside the agent\'s change stays part of it', () => {
    const base = text('Intro', '', 'Old.', '', 'Outro');
    const agent = text('Intro', '', 'New from the agent.', 'Second new line.', '', 'Outro');
    const typed = text('Intro', '', 'New from the agent, fixed by me.', 'Second new line.', '', 'Outro');
    assert.equal(rebaseReview(base, agent, typed), base);
    assert.deepEqual(shape(base, typed), [['Old.', 'New from the agent, fixed by me.|Second new line.']]);
    // A line added in the middle of the agent's lines.
    const inside = text('Intro', '', 'New from the agent.', 'Mine, in between.', 'Second new line.', '', 'Outro');
    assert.equal(rebaseReview(base, agent, inside), base);
  }],
  ['a line the person adds right above or below the agent\'s change is theirs', () => {
    const base = text('A', 'old', 'Z');
    const agent = text('A', 'new 1', 'new 2', 'Z');
    assert.equal(rebaseReview(base, agent, text('A', 'mine', 'new 1', 'new 2', 'Z')), text('A', 'mine', 'old', 'Z'));
    assert.equal(rebaseReview(base, agent, text('A', 'new 1', 'new 2', 'mine', 'Z')), text('A', 'old', 'mine', 'Z'));
    for (const typed of [text('A', 'mine', 'new 1', 'new 2', 'Z'), text('A', 'new 1', 'new 2', 'mine', 'Z')]) {
      assert.deepEqual(shape(rebaseReview(base, agent, typed), typed), [['old', 'new 1|new 2']]);
    }
  }],
  ['rejecting every change by hand ends the review', () => {
    const base = text('A', 'B', 'C');
    const agent = text('A', 'B2', 'C', 'D');
    let page = agent;
    let rebased = base;
    for (let left = pageReviewHunks(rebased, page); left.length; left = pageReviewHunks(rebased, page)) {
      const next = rejectReviewHunk(page, left[0]);
      rebased = rebaseReview(rebased, page, next);
      page = next;
    }
    assert.equal(page, base);
    assert.equal(rebased, base);
  }],
  ['an edit that changes nothing leaves the base alone', () => {
    assert.equal(rebaseReview('a\nb', 'a\nc', 'a\nc'), 'a\nb');
  }],
];

let failed = 0;
for (const [name, run] of tests) {
  try {
    run();
    console.log(`ok - ${name}`);
  } catch (error) {
    failed++;
    console.error(`not ok - ${name}\n`, error);
  }
}
if (failed) {
  console.error(`${failed} of ${tests.length} failed`);
  process.exit(1);
}
console.log(`all ${tests.length} passed`);
