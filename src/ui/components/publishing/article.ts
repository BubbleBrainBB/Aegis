import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkRehype from 'remark-rehype';
import rehypeRaw from 'rehype-raw';
import type { RootContent } from 'hast';
import { builtins, type PublishingSource, type Template } from '../../../shared/publishing';
import { parseMarkdownDocument } from '../../utils/markdown-frontmatter';
import classic from './fumi/black-red.json';
import folio from './fumi/folio.json';
import blueprint from './fumi/blueprint.json';
import songti from './fumi/songti-supplement.json';
import motion from './fumi/motion-journal.json';
import celadon from './fumi/celadon.json';
import zine from './fumi/zine.json';
import { renderArticle } from './fumi/wechat-render.js';

export interface Article {
  pageId?: string;
  images?: PublishingSource['images'];
  title: string;
  content: string;
  files: { cwd: string; filePath: string } | null;
  date?: number;
}

export interface Prepared {
  source: PublishingSource;
  title: string;
  previewTitle: string;
  markdown: string;
  author: { name: string; handle: string };
  image: (src: string) => HTMLImageElement | undefined;
  content: HTMLElement;
  text: string;
  missing: string[];
  videos: number;
}

const processor = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkRehype, { allowDangerousHtml: true })
  .use(rehypeRaw);

export function element(tag: string, style = '', text?: string) {
  const el = document.createElement(tag);
  el.style.cssText = style;
  if (text !== undefined) el.textContent = text;
  return el;
}

// Rebuild a small subset of Markdown HTML. Never insert the author's HTML,
// CSS, event attributes or arbitrary URLs into the application or clipboard.
const allowed = new Set(
  'p br h1 h2 h3 h4 h5 h6 blockquote pre code strong em b i s u del a ul ol li hr img table thead tbody tr th td sub sup mark div span figure figcaption details summary'.split(
    ' ',
  ),
);
function append(parent: HTMLElement, node: RootContent, images: Map<string, HTMLImageElement[]>) {
  if (node.type === 'text') {
    parent.append(node.value);
    return;
  }
  if (node.type !== 'element') return;
  const tag = node.tagName,
    props = node.properties;
  if (['script', 'style', 'iframe', 'object', 'svg', 'template', 'noscript'].includes(tag)) return;
  if (tag === 'input') {
    if (props.type === 'checkbox') parent.append(props.checked ? '☑ ' : '☐ ');
    return;
  }
  const el = allowed.has(tag) ? element(tag === 'details' ? 'div' : tag) : parent;
  if (tag === 'a' && typeof props.href === 'string' && /^(https?:\/\/|mailto:)/i.test(props.href))
    el.setAttribute('href', props.href);
  if (tag === 'ol' && typeof props.start === 'number') el.setAttribute('start', String(props.start));
  if (el instanceof HTMLImageElement) {
    el.alt = String(props.alt ?? '');
    const src = String(props.src ?? '').trim();
    if (!images.has(src)) images.set(src, []);
    images.get(src)!.push(el);
  }
  if (el !== parent) parent.append(el);
  for (const child of node.children) append(el, child, images);
}

async function imageData(src: string, files: Article['files']) {
  if (/^https:\/\//i.test(src)) return window.electron.pages.publishingImage(src);
  if (/^data:image\/(?:gif|png|jpe?g|webp|avif);base64,/i.test(src)) return src;
  if (!files || !src || /^(?:[a-z]+:|\/)/i.test(src)) throw new Error('Missing attachment');
  const result = await window.electron.readMarkdownImageAsset(files.cwd, files.filePath, src);
  if (!result.ok || !result.dataUrl) throw new Error(result.message);
  return result.dataUrl;
}

function plainText(content: HTMLElement) {
  const copy = content.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('img').forEach((im) => im.remove());
  copy.querySelectorAll('br,hr').forEach((el) => el.replaceWith('\n'));
  copy.querySelectorAll('p,div,blockquote,h1,h2,h3,h4,h5,h6,li,tr,pre').forEach((el) => el.append('\n'));
  copy.querySelectorAll('th,td').forEach((el) => el.append('\t'));
  return copy.textContent!.replace(/\n{3,}/g, '\n\n').trim();
}

export async function prepare(article: Article, signal: AbortSignal): Promise<Prepared> {
  const parsed = parseMarkdownDocument(article.content);
  const md = separateEmbeds(parsed.frontmatter?.parseError ? article.content : parsed.body);
  const tree = processor.runSync(processor.parse(md));
  const content = element('section'),
    images = new Map<string, HTMLImageElement[]>();
  for (const child of tree.children) append(content, child, images);
  const first = content.firstElementChild;
  if (first?.tagName === 'H1' && first.textContent?.trim() === article.title.trim() && !first.querySelector('img'))
    first.remove();
  const missing: string[] = [];
  const queue = Array.from(images);
  const frozen = article.images && new Map(article.images);
  let bytes = 0,
    videos = 0;
  async function load() {
    for (let entry = queue.shift(); entry; entry = queue.shift()) {
      signal.throwIfAborted();
      const [src, els] = entry;
      if (/\.(mp4|mov|webm|m4v)(?:[?#]|$)/i.test(src)) {
        videos += els.length;
        for (const el of els) {
          const label = element('em', '', el.alt || 'Video');
          if (/^https:\/\//i.test(src)) {
            const link = element('a');
            link.setAttribute('href', src);
            link.append(label);
            el.replaceWith(link);
          } else el.replaceWith(label);
        }
        continue;
      }
      try {
        // Never follow links or read current files when reopening a saved canvas.
        const url = frozen ? frozen.get(src) ?? '' : await imageData(src, article.files);
        if (!/^data:image\/(?:gif|png|jpe?g|webp|avif);base64,[A-Za-z0-9+/=\s]+$/i.test(url))
          throw new Error('Invalid image');
        const im = new Image();
        im.src = url;
        await im.decode();
        if (!im.naturalWidth || !im.naturalHeight) throw new Error('Invalid dimensions');
        bytes += url.length * els.length;
        for (const el of els) {
          el.src = url;
          el.width = im.naturalWidth;
          el.height = im.naturalHeight;
        }
      } catch {
        missing.push(src);
        for (const el of els) el.replaceWith(element('span', 'color:#aa2020', el.alt || 'Image unavailable'));
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(queue.length, 4) }, load));
  if (bytes > 160 * 1024 * 1024) throw new Error('Images exceed 120 MB. Reduce the image sizes and retry.');
  signal.throwIfAborted();
  const field = (key: string) => parsed.frontmatter?.fields.find((f) => f.key === key)?.value.trim() || '';
  const handle = field('handle');
  const assets = new Map<string, HTMLImageElement>();
  for (const [src, els] of images) {
    if (!els[0].getAttribute('src')) continue;
    assets.set(src, els[0]);
    try {
      assets.set(decodeURI(src), els[0]);
    } catch {
      /* retain the literal URL */
    }
  }
  return {
    source: {
      title: article.title,
      content: article.content,
      images: Array.from(images.keys()).flatMap((src): [string, string][] => {
        const img = assets.get(src);
        return img ? [[src, img.src]] : [];
      }),
    },
    title: article.title,
    previewTitle: field('title') || article.title,
    markdown: md,
    author: {
      name: field('author') || article.title,
      handle: handle && !handle.startsWith('@') ? '@' + handle : handle,
    },
    image(src) {
      try {
        return assets.get(src) ?? assets.get(decodeURI(src));
      } catch {
        return assets.get(src);
      }
    },
    content,
    text: [article.title, plainText(content)].filter(Boolean).join('\n\n'),
    missing,
    videos,
  };
}

// Match fumi-publish/src/wechat.rs. A standalone image stays a separate figure
// even when the preceding or following line has no blank line.
function separateEmbeds(md: string) {
  const lines: string[] = [];
  let fence = '',
    after = false;
  for (let line of md.split('\n')) {
    const trimmed = line.trim();
    if (after && trimmed) lines.push('');
    after = false;
    if (fence) {
      if (trimmed.startsWith(fence)) fence = '';
    } else if (/^(```|~~~)/.test(trimmed)) fence = trimmed.slice(0, 3);
    else {
      line = line.trimStart().startsWith('![[')
        ? trimmed.replace(/^!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]\s*$/, '![](<$1>)')
        : line;
      if (/^!\[[^\]]*\]\(.*\)\s*$/.test(line)) {
        if (lines.at(-1)?.trim()) lines.push('');
        after = true;
      }
    }
    lines.push(line);
  }
  return lines.join('\n');
}

export const serif = "'Songti SC',STSong,'Noto Serif CJK SC',serif";
const themes = {
  'black-red': classic,
  book: folio,
  blueprint,
  'songti-supplement': songti,
  'motion-journal': motion,
  celadon,
  zine,
};

function articleTheme(t: Template) {
  const preset = builtins.wechat.find((b) => b.id === t.base);
  if (!preset) throw Error('Unknown WeChat theme.');
  const original = themes[t.base as keyof typeof themes];
  const styles: Record<string, string> = { ...original.styles };
  const style = t.style,
    base = preset.style;
  for (const [key, value] of Object.entries(styles)) {
    let css = value;
    if (style.color !== base.color) {
      css = css.replace(new RegExp(base.color, 'gi'), style.color);
      if (key === 'strong') css += 'color:' + style.color + ';';
    }
    if (style.size !== base.size)
      css = css.replace(
        /font-size:(\d+(?:\.\d+)?)px/g,
        (_, size) => 'font-size:' + Math.max(9, +size + style.size - base.size) + 'px',
      );
    if (style.font !== base.font && !/code|pre/i.test(key)) css += 'font-family:' + serif + ';';
    if (style.spacing !== base.spacing && ['paragraph', 'list', 'quote', 'figure'].includes(key))
      css += 'margin-block:' + style.spacing + 'px;';
    if (style.align !== base.align && /^h[1-6]$/.test(key)) css += 'text-align:' + style.align + ';';
    styles[key] = css;
  }
  return { ...original, styles };
}

export function wechat(article: Prepared, template: Template) {
  const missing = new Set<string>();
  const { html, title } = renderArticle(
    article.markdown,
    { inputPath: '/_aegis_body_.md', theme: template.base === 'book' ? 'folio' : template.base },
    articleTheme(template),
    (src) => {
      const img = article.image(src);
      if (!img) missing.add(src);
      return img?.src ?? '';
    },
  );
  // Only the bundled renderer creates markup (markdown-it html:false). Use an
  // inert template before attaching it, and disallow navigation or external media.
  const fragment = document.createElement('template');
  fragment.innerHTML = html;
  const root = fragment.content.firstElementChild as HTMLElement;
  if (!root || root.tagName !== 'SECTION') throw Error('Invalid article layout.');
  root.querySelectorAll('script,style,object,iframe,embed,link,base,form,foreignObject').forEach((el) => el.remove());
  for (const el of root.querySelectorAll('*')) {
    for (const { name, value } of Array.from(el.attributes)) {
      if (
        /^on|^(?:srcset|xlink:href|srcdoc)$/i.test(name) ||
        (name === 'href' && !/^(https?:\/\/|mailto:|#)/i.test(value)) ||
        (name === 'src' && !/^data:image\/(?:png|jpe?g|gif|webp|avif);base64,/i.test(value))
      )
        el.removeAttribute(name);
    }
  }
  for (const img of root.querySelectorAll('img:not([src])'))
    img.replaceWith(element('span', 'color:#aa2020', img.getAttribute('alt') || 'Image unavailable'));
  if (missing.size && !article.missing.length) throw Error('Image unavailable. Check the attachment path.');
  // The title is a separate field in WeChat. Only the article goes on the
  // rich clipboard. Match Fumi's 375px column and preview-only padding reset.
  const column = element(
    'div',
    'font:16px -apple-system,BlinkMacSystemFont,sans-serif;color:#000;padding:22px 0 48px;letter-spacing:normal;text-align:left;',
  );

  const head = element('div', 'position:relative;margin:0 20px;padding-bottom:18px;');
  head.id = 'head';
  const heading = element(
    'h1',
    'position:relative;margin:0;font-size:20px;line-height:1.45;font-weight:600;color:#1D1D1F;letter-spacing:.2px;',
    title === '_aegis_body_' ? article.previewTitle : title,
  );
  const body = element('div');
  body.id = 'article';
  body.append(root);
  head.append(heading);
  column.append(head, body);
  return column;
}
