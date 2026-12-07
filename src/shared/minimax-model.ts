/**
 * MiniMax Code model ids, in both spellings mcode has used:
 * - up to 0.8.2 the select value `m:<provider>:<model>:v:<variant>` (or
 *   `…:u` for a model without variants), each part URI-encoded;
 * - from 0.8.3 `<provider>/<model>[#<variant>]`: the suffix only on a model
 *   offered in several variants, its plain one spelled `none-thinking`.
 * Sessions, preferences and usage rows written under one mcode must keep
 * working under the other.
 */
export interface MinimaxModelRef {
  providerId: string;
  modelId: string;
  /** Absent when the id names no variant; '' is the plain (non-thinking) one. */
  variant?: string;
}

const PLAIN_VARIANT = 'none-thinking';

function decodePart(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function parseMinimaxModelId(value: string | null | undefined): MinimaxModelRef | null {
  const id = value?.trim() ?? '';
  if (!id) return null;
  if (id.startsWith('m:')) {
    const [, provider, model, kind, variant, ...rest] = id.split(':');
    if (!provider || !model || rest.length > 0) return null;
    if (kind === 'v') return { providerId: decodePart(provider), modelId: decodePart(model), variant: decodePart(variant ?? '') };
    if (kind === 'u' && variant === undefined) return { providerId: decodePart(provider), modelId: decodePart(model) };
    return null;
  }
  const slash = id.indexOf('/');
  if (slash <= 0 || slash === id.length - 1) return null;
  const hash = id.lastIndexOf('#');
  const variant = hash > slash ? id.slice(hash + 1) : undefined;
  const modelId = id.slice(slash + 1, hash > slash ? hash : undefined);
  if (!modelId) return null;
  return {
    providerId: id.slice(0, slash),
    modelId,
    ...(variant === undefined ? {} : { variant: variant === PLAIN_VARIANT ? '' : variant }),
  };
}

/** The model's own name (`MiniMax-M4`): what it is priced and counted under. */
export function minimaxModelName(value: string | null | undefined): string | null {
  return parseMinimaxModelId(value)?.modelId ?? null;
}

/** `provider/model#variant`, however the id is spelled; the id itself when it is neither. */
export function formatMinimaxModelPath(value: string): string {
  const ref = parseMinimaxModelId(value);
  if (!ref) return value;
  return `${ref.providerId}/${ref.modelId}${ref.variant ? `#${ref.variant}` : ''}`;
}

/** A readable name for an id no catalog lists: the model, and its variant if it names one. */
export function formatMinimaxModelName(value: string): string {
  const ref = parseMinimaxModelId(value);
  if (!ref) return value;
  return ref.variant ? `${ref.modelId} · ${ref.variant}` : ref.modelId;
}

/**
 * The id among `offered` that names the same model as `requested`, which may
 * be in the other spelling. Null when none does, or when several could and
 * nothing tells them apart.
 */
export function matchMinimaxModelId(requested: string | null | undefined, offered: Iterable<string>): string | null {
  const wanted = requested?.trim() ?? '';
  if (!wanted) return null;
  const ids = [...offered];
  if (ids.includes(wanted)) return wanted;
  const ref = parseMinimaxModelId(wanted);
  if (!ref) return null;
  const sameModel = ids
    .map((id) => ({ id, ref: parseMinimaxModelId(id) }))
    .filter((entry): entry is { id: string; ref: MinimaxModelRef } =>
      Boolean(entry.ref && entry.ref.providerId === ref.providerId && entry.ref.modelId === ref.modelId));
  if (sameModel.length === 0) return null;
  // A model listed once is that model when either id leaves the variant out:
  // 0.8.3 lists an always-thinking model without its `thinking` suffix. Two
  // ids that each name a variant are the same only if the variants are.
  if (sameModel.length === 1) {
    const only = sameModel[0];
    return ref.variant === undefined || only.ref.variant === undefined || only.ref.variant === ref.variant ? only.id : null;
  }
  if (ref.variant !== undefined) {
    return sameModel.find((entry) => entry.ref.variant === ref.variant)?.id ?? null;
  }
  // A 0.8.3 id without a variant names an always-thinking model, which older
  // mcode lists twice, the plain entry being one it then refuses. An old id
  // without a variant (`…:u`) says nothing of the kind: several is ambiguous.
  if (wanted.startsWith('m:')) return null;
  const named = sameModel.filter((entry) => entry.ref.variant);
  return named.length === 1 ? named[0].id : null;
}
