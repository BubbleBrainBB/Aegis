import { builtins, type Ratio, type Template } from '../../../shared/publishing';
import { element, serif, type Prepared } from './article';
import { layoutCards } from './fumi/cards.js';
import cardCss from './fumi/cards.css?raw';
import { deckFor } from './deck';

export interface Card {
  label: string;
  node: HTMLElement;
}

const families = { magazine: 'memo', ink: 'grid', post: 'post', postDark: 'postDark' };

// Isolate Fumi's stylesheet and its measuring DOM from the desktop theme.
// Only fields changed in Design Space override an original declaration.
function stylesheet(template: Template) {
  const original = builtins.rednote.find((x) => x.base === template.base);
  if (!original) throw Error('Unknown card template.');
  const base = original.style,
    s = template.style;
  let css =
    cardCss +
    '\n.card{font-size:16px;line-height:normal;letter-spacing:normal;text-align:left;font-weight:normal;-webkit-font-smoothing:antialiased}';
  if (s.font !== base.font) css += '.card{font-family:' + serif + '}';
  if (s.size !== base.size) css += '.card .body p,.card .body li,.card blockquote.inline{font-size:' + s.size + 'px}';
  if (s.spacing !== base.spacing) css += '.card .body,.card.centered .body{gap:' + s.spacing + 'px}';
  if (s.align !== base.align) css += '.card .body{text-align:' + s.align + '}';
  if (s.color !== base.color)
    css =
      css.replace(new RegExp(base.color, 'ig'), s.color) + '.card .chapter h2,.card h3,.card b{color:' + s.color + '}';
  return css;
}

export function makeCards(article: Prepared, theme: Template, ratio: Ratio): Card[] {
  const host = element('div', 'position:fixed;left:-10000px;top:0;visibility:hidden;pointer-events:none');
  const root = host.attachShadow({ mode: 'open' });
  const style = element('style', '', stylesheet(theme));
  const measure = element('div');
  measure.id = 'measure';
  root.append(style, measure);
  const images = new Map<string, { w: number; h: number }>();
  const blocks = deckFor(article.markdown, (src) => {
    const img = article.image(src);
    if (!img) {
      if (!article.missing.length && !/\.(mp4|mov|webm|m4v)(?:[?#]|$)/i.test(src))
        throw Error('Image unavailable. Check the attachment path.');
      return;
    }
    images.set(img.src, { w: img.width, h: img.height });
    return img.src;
  });
  const template = families[theme.base as keyof typeof families];
  document.body.append(host);
  try {
    const html = layoutCards(
      {
        deck: { blocks },
        template,
        ratio,
        pageNumbers: true,
        author: article.author,
        endCard: { on: false, line: '' },
      },
      root,
      images,
    );
    if (!html.length && !article.missing.length) throw Error('Add body text or an image to create cards.');
    return html.map((markup, i) => {
      const node = element('div', 'width:300px;height:' + (ratio === '1:1' ? 300 : 400) + 'px');
      node.innerHTML = markup;
      node.prepend(style.cloneNode(true));
      const label =
        node.querySelector('.chapter h2,.runhead,h3')?.textContent ||
        (node.querySelector('blockquote') ? 'Quote' : 'Page ' + (i + 1));
      return { node, label };
    });
  } finally {
    host.remove();
  }
}

// The preview DOM is the export source. All image data and styles are
// inline, so the SVG has no network, file or system stylesheet dependency.
export async function renderCard(card: Card): Promise<Uint8Array> {
  const height = parseInt(card.node.style.height, 10);
  const xml = new XMLSerializer().serializeToString(card.node);
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="' +
    height * 3.6 +
    '" viewBox="0 0 300 ' +
    height +
    '"><foreignObject width="300" height="' +
    height +
    '">' +
    xml +
    '</foreignObject></svg>';
  const image = new Image();
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = height * 3.6;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Unable to render card.');
  ctx.drawImage(image, 0, 0);
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((data) => (data ? resolve(data) : reject(new Error('PNG encoding failed.'))), 'image/png'),
  );
  return new Uint8Array(await blob.arrayBuffer());
}
