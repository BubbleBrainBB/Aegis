import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { get } from 'node:https';
import { lookup } from 'node:dns/promises';
import ipaddr from 'ipaddr.js';

// Fetch only public HTTPS raster images. Pin the checked address to the
// request, including on redirects, without sending Electron session cookies.
export async function publishingImage(
  raw: string,
  redirects = 3,
  signal = AbortSignal.timeout(15000),
): Promise<string> {
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.port || url.username || url.password || !url.hostname.includes('.'))
    throw new Error('Expected public HTTPS image.');
  const { address } = await lookup(url.hostname, { family: 4 });
  if (ipaddr.parse(address).range() !== 'unicast') throw new Error('Private image host.');
  const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
    get(
      url,
      {
        agent: false,
        signal,
        family: 4,
        lookup: (_host, _opts, done) => done(null, address, 4),
        headers: { Accept: 'image/png,image/jpeg,image/webp,image/gif' },
      },
      resolve,
    ).on('error', reject);
  });
  const status = response.statusCode ?? 0;
  const type = response.headers['content-type']?.split(';')[0].trim().toLowerCase();
  if (status !== 200 || !type || !/^image\/(png|jpeg|webp|gif|avif)$/.test(type)) {
    response.destroy();
    if (redirects && status >= 300 && status < 400 && response.headers.location)
      return publishingImage(new URL(response.headers.location, url).href, redirects - 1, signal);
    throw new Error('Unavailable image (' + status + ').');
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response) {
    size += chunk.length;
    if (size > 20 * 1024 * 1024) throw new Error('Image exceeds 20 MB.');
    chunks.push(chunk);
  }
  return 'data:' + type + ';base64,' + Buffer.concat(chunks).toString('base64');
}

export function validateCards(cards: Uint8Array[]) {
  if (!Array.isArray(cards) || !cards.length || cards.length > 1000)
    throw new Error('Export 1 to 1000 cards at a time.');
  let bytes = 0;
  for (const card of cards) {
    if (
      !(card instanceof Uint8Array) ||
      card.byteLength < 33 ||
      !Buffer.from(card.subarray(0, 8)).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    )
      throw new Error('Expected PNG.');
    const data = new DataView(card.buffer, card.byteOffset, card.byteLength);
    if (data.getUint32(16) !== 1080 || ![1080, 1440].includes(data.getUint32(20)))
      throw new Error('Unexpected card dimensions.');
    bytes += card.byteLength;
    if (bytes > 256 * 1024 * 1024) throw new Error('Export exceeds 256 MB.');
  }
}

// Always use a new folder. Never replace an earlier export or a user file.
export async function writeCards(parent: string, title: string, cards: Uint8Array[]) {
  validateCards(cards);
  const name =
    Array.from(
      title
        .replace(/[\\/:*?"<>|\p{Cc}]/gu, ' ')
        .trim()
        .replace(/^\.+/, ''),
    )
      .slice(0, 48)
      .join('') || 'RedNote';
  const folder = await fs.mkdtemp(join(parent, name + '-'));
  try {
    const digits = Math.max(2, String(cards.length).length);
    for (const [i, card] of cards.entries()) {
      await fs.writeFile(join(folder, String(i + 1).padStart(digits, '0') + '.png'), card, { flag: 'wx' });
    }
    return folder;
  } catch (error) {
    await fs.rm(folder, { recursive: true, force: true });
    throw error;
  }
}
