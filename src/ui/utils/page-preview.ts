/** One line of a page as its card shows it: a small picture of how the page starts. */
export type PagePreviewBlock =
  | { kind: 'image'; src: string }
  | { kind: 'heading'; text: string }
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'todo'; text: string; done: boolean }
  | { kind: 'bullet'; text: string }
  | { kind: 'row'; cells: string[]; head: boolean }
  | { kind: 'rule' };

/** Enough lines to fill a card; the rest would be cut off anyway. */
const PREVIEW_BLOCKS = 9;

/** Markdown written inside a line, as the words it shows. */
function plain(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/!?\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2')
    .replace(/<[^>]+>/g, '')
    .replace(/(\*\*|__|~~|==)(.+?)\1/g, '$2')
    .replace(/(^|[^\\\w*])\*([^*\s][^*]*)\*/g, '$1$2')
    .replace(/(^|[^\\\w_])_([^_\s][^_]*)_(?!\w)/g, '$1$2')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * How a page starts, as the lines its card draws: the first picture, headings,
 * paragraphs, lists and table rows from the top of its Markdown. Blank lines
 * and marks that show nothing by themselves (code fences, the line under a
 * table's heading) are left out.
 */
export function pagePreviewBlocks(opening: string, limit = PREVIEW_BLOCKS): PagePreviewBlock[] {
  const blocks: PagePreviewBlock[] = [];
  let fenced = false;
  let inTable = false;
  for (const raw of opening.replace(/\r\n?/g, '\n').split('\n')) {
    if (blocks.length >= limit) break;
    const line = raw.trim();
    if (/^(```|~~~)/.test(line)) {
      fenced = !fenced;
      inTable = false;
      continue;
    }
    if (fenced) {
      if (line) blocks.push({ kind: 'code', text: raw.trimEnd() });
      continue;
    }
    if (!line) {
      inTable = false;
      continue;
    }
    const image = /^!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+["'(][^)]*)?\)$/.exec(line) ?? /^!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]$/.exec(line);
    if (image) {
      blocks.push({ kind: 'image', src: image[1] });
      inTable = false;
      continue;
    }
    if (line.startsWith('|')) {
      // The line of dashes under a table's heading.
      if (/^\|?[\s:|-]+$/.test(line) && line.includes('-')) continue;
      const cells = line.replace(/^\||\|$/g, '').split('|').map(plain);
      blocks.push({ kind: 'row', cells, head: !inTable });
      inTable = true;
      continue;
    }
    inTable = false;
    if (/^([-*_])(?:\s*\1){2,}$/.test(line)) {
      blocks.push({ kind: 'rule' });
      continue;
    }
    const heading = /^#{1,6}(?:\s+(.*?))?(?:\s+#+)?$/.exec(line);
    const todo = /^(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+(.*)$/.exec(line);
    const bullet = /^(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    const quote = /^>+\s?(.*)$/.exec(line);
    const block: PagePreviewBlock = heading
      ? { kind: 'heading', text: plain(heading[1] ?? '') }
      : todo
        ? { kind: 'todo', text: plain(todo[2]), done: todo[1] !== ' ' }
        : bullet
          ? { kind: 'bullet', text: plain(bullet[1]) }
          : { kind: 'text', text: plain(quote ? quote[1] : line) };
    // A line that was only marks, such as an empty heading, shows nothing.
    if ('text' in block && !block.text) continue;
    blocks.push(block);
  }
  return blocks;
}

/** Whether a picture's address loads as it is; anything else is a file kept with the page. */
export function isRemotePageImage(src: string): boolean {
  return /^(https?:|data:image\/|blob:)/i.test(src);
}
