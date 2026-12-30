// Port of fumi-core/src/xhs_deck.rs. Keep the block boundaries, inline dialect
// and sentence breaks consumed by Fumi's own layout. Never interpolate raw HTML.
export type Block =
  | { kind: 'heading'; level: number; html: string }
  | { kind: 'paragraph'; sentences: string[] }
  | { kind: 'figure'; src: string; caption: string; lead?: string }
  | { kind: 'quote' | 'table'; html: string }
  | { kind: 'list'; ordered: boolean; items: string[] }
  | { kind: 'code'; text: string }
  | { kind: 'pageBreak' };

const escape = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const plain = (s: string) =>
  s
    .replace(/<[^>]*>/g, '')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&amp;', '&');
const cjk = /[⺀-⿿぀-ヿ㐀-䶿一-鿿豈-﫿]/;
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
function joinLines(lines: string[]) {
  return lines
    .map((s) => s.trim())
    .filter(Boolean)
    .reduce((a, b) => a + (a && !cjk.test(a.slice(-1)) && !cjk.test(b[0]) ? ' ' : '') + b, '');
}
function inline(s: string) {
  const code: string[] = [];
  return escape(
    s
      .replace(/\0/g, '')
      .replace(/`([^`]*)`/g, (_, v) => '\0' + (code.push(v) - 1) + '\0')
      .replace(/\\([\\`*_{}\[\]()#+\-.!~=|<>])/g, '$1'),
  )
    .replace(/\*\*(\S(?:.*?\S)?)\*\*|__(\S(?:.*?\S)?)__/g, (_, a, b) => '<b>' + (a ?? b) + '</b>')
    .replace(/(?<![\p{L}\p{N}_*])\*(\S(?:.*?\S)?)\*(?!\*)/gu, '<i>$1</i>')
    .replace(/~~(\S(?:.*?\S)?)~~/g, '<s>$1</s>')
    .replace(/==(\S(?:.*?\S)?)==/g, '<mark>$1</mark>')
    .replace(/&lt;u&gt;(.*?)&lt;\/u&gt;/g, '<u>$1</u>')
    .replace(/&lt;br\s*\/?&gt;/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '<span class="link">$1</span>')
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]+)\]\]/g, '$1')
    .replace(/&lt;\/?[A-Za-z][^&]*?&gt;/g, '')
    .replace(/\0(\d+)\0/g, (_, i) => '<code>' + escape(code[Number(i)]) + '</code>')
    .trim();
}

function sentences(s: string) {
  const chars = Array.from(graphemes.segment(s), (x) => x.segment),
    parts: string[] = [];
  let bold = false,
    italic = false,
    code = false,
    depth = 0,
    i = 0,
    current = '';
  function take() {
    const ch = chars[i++];
    current += ch;
    if (ch === '`') code = !code;
    else if (!code) {
      if (ch === '*') {
        if (chars[i] === '*') {
          current += chars[i++];
          bold = !bold;
        } else italic = !italic;
      } else if (ch === '[') depth++;
      else if (ch === ']') depth = Math.max(depth - 1, 0);
    }
    return ch;
  }
  while (i < chars.length) {
    const ch = take();
    const stop = !code && '。！？!?；…'.includes(ch);
    if (stop) while (i < chars.length && '”’」』）)】"\'*_~=。…'.includes(chars[i])) take();
    if (
      !bold &&
      !italic &&
      !code &&
      !depth &&
      (stop || (ch === '，' && Array.from(graphemes.segment(plain(inline(current)))).length > 90))
    ) {
      parts.push(current);
      current = '';
    }
  }
  return [...parts, current]
    .map((s) => s.trim())
    .filter(Boolean)
    .map(inline);
}

const list = /^\s*([-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/;
const separator = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
export function deckFor(markdown: string, resolve: (src: string) => string | undefined) {
  const blocks: Block[] = [];
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ kind: 'paragraph', sentences: sentences(joinLines(paragraph)) });
    paragraph = [];
  };
  for (let n = 0; n < lines.length; ) {
    const raw = lines[n++],
      s = raw.trim(),
      head = s.match(/^(#{1,6})\s+(.*?)[ \t#]*$/);
    const image = s.match(/^!\[([^\]]*)\]\(<?(.*?)>?(?:[ \t]+"[^"]*")?\)$/);
    if (!s || /^<!--.*-->$/.test(s)) {
      flush();
      continue;
    }
    if (/^(```|~~~)/.test(s)) {
      flush();
      const code: string[] = [];
      while (n < lines.length && !lines[n].trim().startsWith(s.slice(0, 3))) code.push(lines[n++]);
      n++;
      blocks.push({ kind: 'code', text: code.join('\n') });
      continue;
    }
    if (head) {
      flush();
      blocks.push({ kind: 'heading', level: head[1].length, html: inline(head[2]) });
      continue;
    }
    if (/^ {0,3}([-*_])(?:[ \t]*\1){2,}\s*$/.test(raw)) {
      flush();
      blocks.push({ kind: 'pageBreak' });
      continue;
    }
    if (image) {
      flush();
      const src = resolve(image[2].trim());
      if (!src) continue;
      const last = blocks.at(-1);
      let lead: string | undefined;
      if (last?.kind === 'paragraph') {
        const text = plain(last.sentences.at(-1) ?? '');
        if (/[:：]$/.test(text) || (last.sentences.length === 1 && Array.from(graphemes.segment(text)).length <= 40))
          lead = last.sentences.pop();
        if (!last.sentences.length) blocks.pop();
      }
      blocks.push({ kind: 'figure', src, caption: escape(image[1].trim()), lead });
      continue;
    }
    if (s.startsWith('>')) {
      flush();
      const quote: string[] = [];
      n--;
      while (n < lines.length && lines[n].trim().startsWith('>')) {
        const text = lines[n++].trim().slice(1).trimStart();
        if (!quote.length && text.startsWith('[!')) {
          const label = text.replace(/^\[![^\]]*\][+-]?\s*/, '');
          if (label) quote.push('**' + label + '**');
        } else quote.push(text);
      }
      blocks.push({ kind: 'quote', html: inline(joinLines(quote)) });
      continue;
    }
    if (list.test(raw)) {
      flush();
      const items: string[] = [];
      n--;
      while (n < lines.length) {
        const m = lines[n].match(list);
        if (m) items.push(m[2]);
        else if (/^\s+\S/.test(lines[n])) items[items.length - 1] = joinLines([items.at(-1)!, lines[n]]);
        else break;
        n++;
      }
      blocks.push({ kind: 'list', ordered: /^\d/.test(s), items: items.map(inline) });
      continue;
    }
    if (s.includes('|') && separator.test(lines[n] ?? '')) {
      flush();
      n++;
      const cells = (row: string, tag: string) =>
        row
          .trim()
          .replace(/^\||\|$/g, '')
          .split('|')
          .map((v) => '<' + tag + '>' + inline(v.trim()) + '</' + tag + '>')
          .join('');
      let html = '<table><thead><tr>' + cells(s, 'th') + '</tr></thead><tbody>';
      while (n < lines.length && lines[n].includes('|')) html += '<tr>' + cells(lines[n++], 'td') + '</tr>';
      blocks.push({ kind: 'table', html: html + '</tbody></table>' });
      continue;
    }
    paragraph.push(raw);
  }
  flush();
  if (blocks[0]?.kind === 'heading' && blocks[0].level === 1) blocks.shift();
  return blocks;
}
