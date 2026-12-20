// The in-text live preview block: an agent may embed one widget in its reply
// between <aegis-widget …> and </aegis-widget>, and the chat draws it in place.
//
// A reply that only talks about the tag (in a code span, a table cell or a
// fenced block) is not a preview: the tag counts only where Markdown would
// treat it as markup, never inside code.

const OPEN_TAG_SOURCE = '<aegis-widget\\b([^>]*)>';
export const LIVE_WIDGET_CLOSE_TAG = '</aegis-widget>';

export interface LiveWidgetOpenTag {
  /** Where the tag starts and where the widget's HTML starts. */
  index: number;
  end: number;
  /** The tag's raw attribute text (`title="…"`). */
  attributes: string;
}

const FENCE_LINE = /^[ \t>]*(`{3,}|~{3,})(.*)$/;

/**
 * The stretches of `text` from `from` on that Markdown shows as code: fenced
 * blocks (an open fence runs to the end) and inline code spans. A span left
 * open counts to the end of its line, so a tag does not flash as a preview
 * while its closing backtick is still on the way.
 */
function markdownCodeRanges(text: string, from: number): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  let fence: { start: number; char: string; length: number } | null = null;
  for (let lineStart = from; lineStart < text.length; ) {
    const newline = text.indexOf('\n', lineStart);
    const lineEnd = newline < 0 ? text.length : newline;
    const line = text.slice(lineStart, lineEnd);
    const fenceMatch = FENCE_LINE.exec(line);
    if (fence) {
      if (fenceMatch && fenceMatch[1][0] === fence.char && fenceMatch[1].length >= fence.length && !fenceMatch[2].trim()) {
        ranges.push([fence.start, lineEnd]);
        fence = null;
      }
    } else if (fenceMatch && !(fenceMatch[1][0] === '`' && fenceMatch[2].includes('`'))) {
      fence = { start: lineStart, char: fenceMatch[1][0], length: fenceMatch[1].length };
    } else {
      for (let at = line.indexOf('`'); at >= 0; ) {
        let runEnd = at;
        while (line[runEnd] === '`') runEnd += 1;
        const run = runEnd - at;
        // The span closes at the next run of exactly as many backticks.
        let close = -1;
        for (let next = line.indexOf('`', runEnd); next >= 0; ) {
          let nextEnd = next;
          while (line[nextEnd] === '`') nextEnd += 1;
          if (nextEnd - next === run) {
            close = nextEnd;
            break;
          }
          next = line.indexOf('`', nextEnd);
        }
        if (close < 0) {
          ranges.push([lineStart + at, lineEnd]);
          break;
        }
        ranges.push([lineStart + at, lineStart + close]);
        at = line.indexOf('`', close);
      }
    }
    lineStart = lineEnd + 1;
  }
  if (fence) ranges.push([fence.start, text.length]);
  return ranges;
}

/** The next live preview tag at or after `from` that is markup, not code. */
export function findLiveWidgetOpenTag(text: string, from = 0): LiveWidgetOpenTag | null {
  const pattern = new RegExp(OPEN_TAG_SOURCE, 'gi');
  pattern.lastIndex = from;
  let ranges: Array<[number, number]> | null = null;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    ranges ??= markdownCodeRanges(text, from);
    const index = match.index;
    if (!ranges.some(([start, end]) => index >= start && index < end)) {
      return { index, end: index + match[0].length, attributes: match[1] || '' };
    }
  }
  return null;
}

/** Whether `text` holds a finished live preview block (opened as markup and closed). */
export function hasLiveWidgetBlock(text: string): boolean {
  const open = findLiveWidgetOpenTag(text);
  return Boolean(open) && text.indexOf(LIVE_WIDGET_CLOSE_TAG, open!.end) >= 0;
}
