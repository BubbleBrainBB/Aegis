import { renderDeliverAssets } from '../deliver-assets';
import { readGeneratedMediaFromToolInput } from '../generated-media';
import type { RemoteMessage } from './protocol';

/** sessionId is always the controlling Mac's namespaced task id. No local path authority. */
export interface TaskPicture {
  sessionId: string;
  device: string;
  name: string;
  path?: string;
  attachmentId?: string;
  messageId?: string;
  /** Explicit reference in an answer, ahead of incidental intermediate frames. */
  referenced?: boolean;
  /** Code mentions yield to links and actual captured frames. */
  mention?: boolean;
}
export type PictureAction = 'preview' | 'import' | 'open' | 'save';
export type PictureResult = { url?: string; saved?: string; error?: string; cached?: boolean; attachmentId?: string };

export function picturePath(value?: string): string | null {
  if (!value || value.length > 4096 || /^(?!file:)[a-z][\w+.-]*:/i.test(value)) return null;
  try {
    const decoded = decodeURIComponent(value.replace(/^file:\/\/(?=\/)/i, '').split(/[?#]/)[0]);
    if (!/\.(png|jpe?g|gif|webp)$/i.test(decoded) || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(decoded)) return null;
    return decoded.replace(/^\.\//, '');
  } catch { return null; }
}

/** A hint to display / seek approval for, never sufficient to grant file access. */
export function pictureLinks(text: string) {
  const links: { path: string; name: string; mention?: boolean }[] = [];
  const rendered = renderDeliverAssets(text, () => false);
  // Match angle-bracket destinations, plain paths with balanced parentheses,
  // and inline path spans. These are lookup hints, never file authorizations.
  for (const match of rendered.matchAll(/!?\[([^\]\n]{0,256})\]\(\s*(?:<([^>\n]+)>|((?:[^\s()]|\([^()\s]*\))+))(?:\s+"[^"\n]*")?\s*\)|`([^`\n]+)`/g)) {
    const path = picturePath(match[2] || match[3] || match[4]);
    if (path) links.push({ path, name: match[1] || path.split('/').pop()!, ...(match[4] ? { mention: true } : {}) });
  }
  return links;
}

export function pictureKey(p: TaskPicture) {
  return JSON.stringify([p.sessionId, p.attachmentId || null, p.messageId || null, p.path || null]);
}

export function remoteSteer(message: RemoteMessage) {
  return message.role === 'user' && (message.raw as { steer?: boolean } | undefined)?.steer === true;
}

/** Read structured media only from the projected tool / prompt fields. */
export function messagePictures(message: RemoteMessage, sessionId: string, device: string): TaskPicture[] {
  if (message.foreignPictures) return [];
  const raw = message.raw as { type?: string; attachments?: unknown; message?: { content?: unknown } } | undefined;
  const result: TaskPicture[] = [];
  const add = (items: unknown) => {
    if (!Array.isArray(items)) return;
    for (const item of items.slice(0, 20)) {
      if (item?.kind !== 'image' || typeof item.id !== 'string' || !item.id || item.id.length > 160) continue;
      result.push({ sessionId, device, attachmentId: item.id, name: typeof item.name === 'string' ? item.name : 'Image',
        ...(typeof item.path === 'string' ? { path: item.path } : {}) });
    }
  };
  if (message.role === 'user') add(raw?.attachments);
  if (message.role === 'tool' && Array.isArray(raw?.message?.content)) {
    for (const block of raw.message.content) {
      if (block?.type !== 'tool_result') continue;
      add(block.images);
      if (Array.isArray(block.mediaRefs)) for (const ref of block.mediaRefs.slice(0, 20)) {
        if (/^[a-f0-9]{64}$/.test(ref?.sha256)) result.push({ sessionId, device, name: 'Screenshot', attachmentId: 'cu:' + ref.sha256 });
      }
    }
  }
  if (message.role === 'assistant') {
    if (Array.isArray(raw?.message?.content)) for (const block of raw.message.content) {
      if (block?.type !== 'tool_use') continue;
      for (const media of readGeneratedMediaFromToolInput(block.input)) {
        if (media.kind !== 'image' || !picturePath(media.path)) continue;
        result.push({ sessionId, device, messageId: message.id, path: media.path, name: media.path.split('/').pop()! });
      }
    }
    for (const link of pictureLinks(message.text)) result.push({ ...link, sessionId, device, messageId: message.id, ...(!link.mention ? { referenced: true } : {}) });
  }
  for (const item of message.inlinePictures ?? []) result.push({ sessionId, device, name: item.name, attachmentId: item.id });
  return result;
}

/** Input is chronological. Collapse equivalent media only inside its own
 * task. Preserve display order after reserving slots for final answers. */
export function uniquePictures(items: TaskPicture[]): TaskPicture[] {
  const pathKey = (p: TaskPicture) => JSON.stringify([p.sessionId, p.path]);
  const attached = new Map<string, TaskPicture | null>();
  for (const item of items) {
    if (!item.attachmentId || !item.path) continue;
    const key = pathKey(item);
    const known = attached.get(key);
    attached.set(key, known === undefined || known?.attachmentId === item.attachmentId ? item : null);
  }
  const distinct = new Map<string, TaskPicture>();
  for (const item of items) {
    const match = !item.attachmentId && item.path ? attached.get(pathKey(item)) : undefined;
    const p = match ? { ...match, name: item.name, referenced: item.referenced } : item;
    const hash = /^(?:cu:|pic:)([a-f0-9]{64})(?:\.[a-z]+)?$/.exec(p.attachmentId ?? '')?.[1];
    const key = hash ? JSON.stringify([p.sessionId, hash]) : pictureKey(p);
    const prior = distinct.get(key);
    // Keep the stronger identity but rank it by its most recent occurrence.
    const keepPrior = prior && ((prior.referenced && !p.referenced) ||
      (!prior.mention && p.mention) || (hash && prior.attachmentId?.startsWith('cu:') && !p.attachmentId?.startsWith('cu:')));
    distinct.delete(key);
    distinct.set(key, keepPrior ? prior : p);
  }
  const chronological = [...distinct.values()];
  if (chronological.length <= 40) return chronological;
  const selected = new Set<TaskPicture>();
  const newest = [...chronological].reverse();
  // First take explicit references, then generated images, then recent frames and finally code mentions.
  // Within each tier deal one slot at a time to each task in a merged report.
  const tier = (p: TaskPicture) => p.referenced ? 0 : p.mention ? 3 : p.messageId ? 1 : 2;
  for (const level of [0, 1, 2, 3]) {
    const groups = new Map<string, TaskPicture[]>();
    for (const p of newest) {
      if (tier(p) !== level) continue;
      if (!groups.has(p.sessionId)) groups.set(p.sessionId, []);
      groups.get(p.sessionId)!.push(p);
    }
    for (let i = 0; groups.size && selected.size < 40; i++) {
      for (const [id, group] of groups) {
        if (i >= group.length) groups.delete(id);
        else selected.add(group[i]);
        if (selected.size === 40) break;
      }
    }
  }
  return chronological.filter(p => selected.has(p));
}
