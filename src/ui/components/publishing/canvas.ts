import type { PublishingWrite } from '../../../shared/publishing';
import type { useLayout } from './Preview';

// Only the library thumbnail is rasterized. The editor rebuilds every page
// from the frozen Markdown, image bytes and editable template tokens.
async function thumbnail(layout: ReturnType<typeof useLayout>, index: number) {
  const node = layout.paper ?? layout.cards[index]?.node;
  if (!node) return;
  const width = layout.paper ? 375 : 300;
  const height = layout.paper ? 500 : parseInt(node.style.height, 10);
  const clone = node.cloneNode(true) as HTMLElement;
  const first = clone.querySelector<HTMLElement>('#article > :first-child');
  if (first) {
    first.style.setProperty('padding-top', '0', 'important');
    first.style.setProperty('background', 'transparent', 'important');
  }
  const xml = new XMLSerializer().serializeToString(clone);
  const size = 'width="' + width + '" height="' + height + '"';
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" ' + size + '><foreignObject ' + size + '>' +
    xml + '</foreignObject></svg>';
  const image = new Image();
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(image, 0, 0);
  return canvas.toDataURL('image/jpeg', 0.86);
}

export async function saveCanvas(input: PublishingWrite, layout: ReturnType<typeof useLayout>) {
  const cover = await thumbnail(layout, input.index).catch(() => undefined);
  await window.electron.design.savePublishing({ ...input, cover });
}
