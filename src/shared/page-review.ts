import { GFM, parser } from '@lezer/markdown';

// Reviewing what an agent changed in a page. The page already holds the
// agent's text; beside it Aegis keeps the text from before (the base). The
// changes to review are the difference between the two, a run of lines at a
// time: accepting one moves the base forward, rejecting one puts the base's
// lines back into the page.

/** Lines `[baseStart, baseEnd)` of the base became lines `[start, end)` of the page. */
export interface PageReviewHunk {
  baseStart: number;
  baseEnd: number;
  start: number;
  end: number;
  removed: string[];
  added: string[];
}

const linesOf = (text: string) => text.split(/\r?\n/);

const markdown = parser.configure(GFM);

// Only a lone ASCII space after prose is cosmetic. In particular, removing
// the space after a backslash can turn it into a Markdown hard break.
// Consult the parser lazily, only when two lines could differ this way.
function proseAtEnd(lines: string[]) {
  let tree: ReturnType<typeof markdown.parse> | undefined;
  const ends: number[] = [];
  return (index: number) => {
    tree ??= markdown.parse(lines.join('\n'));
    while (ends.length <= index) ends.push((ends.at(-1) ?? -1) + 1 + lines[ends.length].length);
    // Walk out of a closing emphasis/link mark, but never out of an
    // unfinished inline span where the space is part of its contents.
    let node = tree.resolve(ends[index], -1);
    while (node.name !== 'Paragraph' && node.to === ends[index] && node.parent) node = node.parent;
    return node.name === 'Paragraph';
  };
}

function reviewEqual(a: string[], b: string[]) {
  const before = proseAtEnd(a);
  const after = proseAtEnd(b);
  return (i: number, j: number) => {
    const x = a[i];
    const y = b[j];
    if (x === y) return true;
    if (Math.abs(x.length - y.length) !== 1) return false;
    const shorter = x.length < y.length ? x : y;
    const longer = x.length < y.length ? y : x;
    return longer === shorter + ' ' && /[^\s\\]$/.test(shorter) && !/^(?: {4}| *\t)/.test(shorter)
      && before(i) && after(j);
  };
}

/** Same equality as the editor, without building an edit script in the store. */
export function hasPageReview(base: string, current: string): boolean {
  if (base === current) return false;
  const a = linesOf(base);
  const b = linesOf(current);
  if (a.length !== b.length) return true;
  const equal = reviewEqual(a, b);
  return a.some((_, i) => !equal(i, i));
}

/** Beyond this many differing lines the middle of two texts counts as one change. */
const MAX_EDIT_DISTANCE = 1500;

/**
 * The runs of lines or graphemes that differ, by Myers' algorithm on
 * what is left once the common start and end are set aside.
 */
function diffRuns(a: string[], b: string[], equal = (i: number, j: number) => a[i] === b[j], limit = MAX_EDIT_DISTANCE) {
  let head = 0;
  while (head < a.length && head < b.length && equal(head, head)) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && equal(a.length - 1 - tail, b.length - 1 - tail)) tail++;
  const n = a.length - head - tail;
  const m = b.length - head - tail;
  if (!n && !m) return [];
  if (!n || !m) return [{ aStart: head, aEnd: head + n, bStart: head, bEnd: head + m }];

  const max = Math.min(n + m, limit);
  const offset = max;
  let v = new Int32Array(2 * max + 2);
  const trace: Int32Array[] = [];
  let found = -1;
  search: for (let d = 0; d <= max; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && equal(head + x, head + y)) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break search;
      }
    }
  }
  // Too different to line up cheaply: the whole middle is one change.
  if (found < 0) return [{ aStart: head, aEnd: head + n, bStart: head, bEnd: head + m }];

  // Walk back from the end, collecting the single-line steps.
  const steps: Array<{ x: number; y: number; insert: boolean }> = [];
  let x = n;
  let y = m;
  for (let d = found; d > 0; d--) {
    const before = trace[d];
    const k = x - y;
    const down = k === -d || (k !== d && before[offset + k - 1] < before[offset + k + 1]);
    const prevK = down ? k + 1 : k - 1;
    const prevX = before[offset + prevK];
    const prevY = prevX - prevK;
    steps.push(down ? { x: prevX, y: prevY, insert: true } : { x: prevX, y: prevY, insert: false });
    x = prevX;
    y = prevY;
  }
  steps.reverse();

  const runs: Array<{ aStart: number; aEnd: number; bStart: number; bEnd: number }> = [];
  for (const step of steps) {
    const last = runs[runs.length - 1];
    const aAt = head + step.x;
    const bAt = head + step.y;
    if (last && last.aEnd === aAt && last.bEnd === bAt) {
      if (step.insert) last.bEnd++;
      else last.aEnd++;
    } else {
      runs.push(step.insert ? { aStart: aAt, aEnd: aAt, bStart: bAt, bEnd: bAt + 1 } : { aStart: aAt, aEnd: aAt + 1, bStart: bAt, bEnd: bAt });
    }
  }
  return runs;
}

/** What is to review in a page: where its text differs from the base. */
export function pageReviewHunks(base: string, current: string): PageReviewHunk[] {
  if (base === current) return [];
  const before = linesOf(base);
  const after = linesOf(current);
  return diffRuns(before, after, reviewEqual(before, after)).map((run) => ({
    baseStart: run.aStart,
    baseEnd: run.aEnd,
    start: run.bStart,
    end: run.bEnd,
    removed: before.slice(run.aStart, run.aEnd),
    added: after.slice(run.bStart, run.bEnd),
  }));
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** Offsets are UTF-16 for CodeMirror, but a change never splits a grapheme.
 * Bound both segmentation and Myers' trace for large pastes and rewrites. */
export function pageInlineChanges(before: string, after: string) {
  if (!before || !after || before.length + after.length > 8192) return null;
  const a = Array.from(graphemes.segment(before));
  const b = Array.from(graphemes.segment(after));
  const runs = diffRuns(a.map((s) => s.segment), b.map((s) => s.segment), undefined, 96);
  return runs.map(({ aStart, aEnd, bStart, bEnd }) => ({
    fromA: a[aStart]?.index ?? before.length,
    toA: a[aEnd]?.index ?? before.length,
    fromB: b[bStart]?.index ?? after.length,
    toB: b[bEnd]?.index ?? after.length,
  }));
}

function spliceLines(text: string, start: number, end: number, lines: readonly string[]): string {
  const all = linesOf(text);
  all.splice(start, end - start, ...lines);
  return all.join(text.includes('\r\n') ? '\r\n' : '\n');
}

/** The base once a change is accepted: it holds the page's lines there. */
export function acceptReviewHunk(base: string, hunk: PageReviewHunk): string {
  return spliceLines(base, hunk.baseStart, hunk.baseEnd, hunk.added);
}

/** The page once a change is rejected: it holds the base's lines there again. */
export function rejectReviewHunk(current: string, hunk: PageReviewHunk): string {
  return spliceLines(current, hunk.start, hunk.end, hunk.removed);
}

/**
 * The base after the person edited a page that is under review. What they
 * changed outside the agent's changes is theirs and nothing to review, so
 * the base takes it too; an edit inside an agent's change stays part of it.
 */
export function rebaseReview(base: string, before: string, after: string): string {
  if (before === after) return base;
  const baseLines = linesOf(base);
  const beforeLines = linesOf(before);
  const afterLines = linesOf(after);

  // Where each line of `before` sits in the base; -1 for a line the agent wrote.
  const inBase = new Array<number>(beforeLines.length).fill(-1);
  let baseAt = 0;
  let beforeAt = 0;
  const pair = (untilBefore: number) => {
    while (beforeAt < untilBefore) inBase[beforeAt++] = baseAt++;
  };
  for (const run of diffRuns(baseLines, beforeLines, reviewEqual(baseLines, beforeLines))) {
    pair(run.bStart);
    baseAt = run.aEnd;
    beforeAt = run.bEnd;
  }
  pair(beforeLines.length);

  const edits = diffRuns(beforeLines, afterLines);
  // Last first, so earlier positions in the base stay valid.
  for (let index = edits.length - 1; index >= 0; index--) {
    const edit = edits[index];
    const written = afterLines.slice(edit.bStart, edit.bEnd);
    if (edit.aStart === edit.aEnd) {
      // Lines added between two lines: the base takes them next to a line it shares.
      const above = edit.aStart > 0 ? inBase[edit.aStart - 1] : -1;
      const below = edit.aStart < beforeLines.length ? inBase[edit.aStart] : -1;
      if (above >= 0) baseLines.splice(above + 1, 0, ...written);
      else if (below >= 0) baseLines.splice(below, 0, ...written);
      else if (!beforeLines.length || (edit.aStart === 0 && !baseLines.length)) baseLines.splice(0, 0, ...written);
      continue;
    }
    const first = inBase[edit.aStart];
    let shared = first >= 0;
    for (let line = edit.aStart + 1; shared && line < edit.aEnd; line++) shared = inBase[line] === first + (line - edit.aStart);
    if (shared) baseLines.splice(first, edit.aEnd - edit.aStart, ...written);
  }
  return baseLines.join(base.includes('\r\n') ? '\r\n' : '\n');
}
