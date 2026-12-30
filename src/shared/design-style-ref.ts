/**
 * The style guide a design message was sent with. `id: null` says it was
 * sent with none (the user cleared it, or nothing applied); a message with
 * no ref at all was sent before styles were recorded, and says nothing.
 */
export interface DesignStyleRef {
  id: string | null;
  /** The style's name when the message was sent. */
  name?: string;
}

const ID = /^[\w.-]{1,120}$/;

/** Validates a renderer-supplied style ref before it is used or stored with a message. */
export function sanitizeDesignStyleRef(value: unknown): DesignStyleRef | undefined {
  if (!value || typeof value !== "object") return undefined;
  const v = value as Record<string, unknown>;
  if (v.id === null) return { id: null };
  if (typeof v.id !== "string" || !ID.test(v.id)) return undefined;
  const name = typeof v.name === "string" ? v.name.replace(/[\u0000-\u001f<>\s]+/g, " ").trim().slice(0, 80) : "";
  return { id: v.id, ...(name ? { name } : {}) };
}

/** Two refs name the same style (queued messages batch only within one). */
export function sameDesignStyle(a?: DesignStyleRef, b?: DesignStyleRef): boolean {
  if (!a || !b) return a === b;
  return a.id === b.id;
}

export const NO_STYLE_LABEL = "No style";

interface StyledPrompt {
  type: string;
  designStyle?: DesignStyleRef;
  workflowPrompt?: unknown;
  design?: unknown;
}

/**
 * Which of a conversation's messages show their style, by index: the first
 * sent with one, and each where it changed. A message sent with none after
 * one that had a style shows "No style"; the same style in a row shows once.
 * Messages without a record are skipped, never guessed.
 */
export function designStyleTags(messages: readonly StyledPrompt[]): Map<number, string> {
  const tags = new Map<number, string>();
  let last: string | null = null;
  messages.forEach((message, index) => {
    // Only the user's own bubbles carry the tag.
    if (message.type !== "user_prompt" || message.workflowPrompt || message.design) return;
    const ref = message.designStyle;
    if (!ref) return;
    if (ref.id === last) return;
    last = ref.id;
    tags.set(index, ref.id === null ? NO_STYLE_LABEL : ref.name || ref.id);
  });
  return tags;
}
