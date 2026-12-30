export type Platform = 'wechat' | 'rednote';
export type Ratio = '3:4' | '1:1';

export interface TemplateStyle {
  font: 'sans' | 'serif';
  size: number;
  color: string;
  align: 'left' | 'center';
  spacing: number;
}

export function parseTemplateStyle(value: unknown): TemplateStyle {
  const { font, size, color, align, spacing } = (value ?? {}) as TemplateStyle;
  if (
    (font !== 'sans' && font !== 'serif') ||
    !Number.isInteger(size) ||
    size < 12 ||
    size > 24 ||
    typeof color !== 'string' ||
    !/^#[0-9a-f]{6}$/i.test(color) ||
    (align !== 'left' && align !== 'center') ||
    !Number.isInteger(spacing) ||
    spacing < 8 ||
    spacing > 32
  )
    throw new Error('Expected sans/serif, 12–24 px, #RRGGBB, left/center and 8–32 px spacing.');
  return { font, size, color, align, spacing };
}

export interface TemplateTurn {
  instruction: string;
  reply: string;
  style: TemplateStyle;
}

export interface TemplateRequest {
  id: string;
  platform: Platform;
  provider: 'claude' | 'codex';
  model: string;
  effort?: string;
  fast?: boolean;
  style: TemplateStyle;
  history: TemplateTurn[];
  instruction: string;
}

export interface Template {
  id: string;
  name: string;
  base:
    | 'black-red'
    | 'book'
    | 'blueprint'
    | 'songti-supplement'
    | 'motion-journal'
    | 'celadon'
    | 'zine'
    | 'magazine'
    | 'ink'
    | 'post'
    | 'postDark';
  style: TemplateStyle;
}

export const platforms: Platform[] = ['wechat', 'rednote'];
export const platformName = { wechat: 'WeChat Official Account', rednote: 'RedNote' };
// The editor starts at the actual body size and rhythm of each Fumi preset.
// Existing copies retain their stored values, IDs and display names.
function preset(
  base: Template['base'],
  name: string,
  size: number,
  color: string,
  spacing: number,
  align: TemplateStyle['align'] = 'left',
): Template {
  return { id: base, base, name, style: { font: 'sans', size, color, align, spacing } };
}

export const builtins: Record<Platform, Template[]> = {
  wechat: [
    preset('black-red', 'Black & Red', 14, '#8f1d22', 16),
    preset('book', 'Book Serif', 15, '#a86b1f', 18, 'center'),
    preset('blueprint', 'Blueprint', 15, '#2455d6', 16),
    preset('songti-supplement', 'Songti', 15, '#bd3038', 18),
    preset('motion-journal', 'Motion', 15, '#435924', 18),
    preset('celadon', 'Celadon', 15, '#3e7c72', 18),
    preset('zine', 'Zine', 15, '#ff4fa0', 16),
  ],
  rednote: [
    preset('magazine', 'Minimal Magazine', 14, '#ffd84d', 14),
    preset('ink', 'Ink Editorial', 14, '#2f6bff', 14),
    preset('post', 'Post', 15, '#0f1419', 14),
    preset('postDark', 'Post Dark', 15, '#ffffff', 14),
  ],
};

export interface Preferences {
  enabled: Record<Platform, boolean>;
  selected: Record<Platform, string>;
  copies: Record<Platform, Template[]>;
  ratio: Ratio;
}
export const initial: Preferences = {
  enabled: { wechat: true, rednote: true },
  selected: { wechat: 'black-red', rednote: 'magazine' },
  copies: { wechat: [], rednote: [] },
  ratio: '3:4',
};
export function templates(p: Preferences, k: Platform) {
  return [...builtins[k], ...p.copies[k]];
}
export function selected(p: Preferences, k: Platform) {
  return templates(p, k).find((t) => t.id === p.selected[k]) ?? builtins[k][0];
}

export function readPreferences(raw: string | null): Preferences {
  const p = structuredClone(initial);
  if (!raw) return p;
  let data: Partial<Preferences>;
  try {
    data = JSON.parse(raw) ?? {};
  } catch {
    return p;
  }
  if (data.ratio === '1:1') p.ratio = data.ratio;
  for (const k of platforms) {
    if (data.enabled?.[k] === false) p.enabled[k] = false;
    const items = data.copies?.[k];
    if (Array.isArray(items))
      for (const t of items) {
        if (
          !t ||
          typeof t.id !== 'string' ||
          !t.id.startsWith('copy-') ||
          typeof t.name !== 'string' ||
          !t.name.trim() ||
          !builtins[k].some((b) => b.id === t.base) ||
          p.copies[k].some((c) => c.id === t.id)
        )
          continue;
        try {
          p.copies[k].push({ id: t.id, name: t.name, base: t.base, style: parseTemplateStyle(t.style) });
        } catch {
          /* keep the other templates */
        }
      }
    const id = data.selected?.[k];
    if (id && templates(p, k).some((t) => t.id === id)) p.selected[k] = id;
  }
  return p;
}

export function saveTemplate(p: Preferences, k: Platform, template: Template, style: TemplateStyle) {
  const list = [...p.copies[k]];
  const index = list.findIndex((t) => t.id === template.id);
  let saved = { ...template, style: parseTemplateStyle(style) };
  if (index === -1) {
    if (!builtins[k].some((t) => t.id === template.id)) throw new Error('Template no longer available.');
    const base = template.name + ' Copy';
    let name = base,
      n = 1;
    while (list.some((t) => t.name === name)) name = base + ' ' + ++n;
    saved = { ...saved, id: 'copy-' + crypto.randomUUID(), name };
    list.push(saved);
  } else list[index] = saved;
  return { saved, preferences: { ...p, copies: { ...p.copies, [k]: list } } };
}

// The frozen Pages input for a publishing canvas. No filesystem access is
// needed to open it, even if the Page or its attachments have since changed.
export interface PublishingSource {
  title: string;
  content: string;
  images: [string, string][];
}

export interface PublishingCanvas {
  pageId: string;
  platform: Platform;
  template: Template;
  ratio: Ratio;
  index: number;
}

export interface PublishingWrite extends PublishingCanvas {
  source: PublishingSource;
  cover?: string;
  expected?: { documentId: string; revision: number };
}
