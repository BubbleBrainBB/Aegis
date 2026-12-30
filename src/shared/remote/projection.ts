import { mainBotReportTitles } from "../main-bot";
import type { StreamMessage } from "../types";
import type { WorkflowRunView } from "../workflow";
import type { RemoteMessage, RemoteWorkflow } from "./protocol";
import { markNarrationFromSignatures, narrationText } from "../narration-block";
import { CODEX_THREAD_RESET_NOTICE, normalizeLegacyCodexReset } from "../codex-thread-reset";

// The phone rebuilds the desktop trace (turns, work groups, stage summaries)
// from the same stream messages the desktop renders, so it ships a bounded
// copy of each message rather than a text-only projection.
const TEXT_LIMIT = 64000;
const VALUE_LIMIT = 8000;
const ARRAY_LIMIT = 200;
const MESSAGE_BYTES = 192 * 1024;
const DROPPED_KEYS = new Set(["signature", "encrypted_content", "directoryReferences", "reportPictures", "remotePictures", "reportSources", "reportTasks"]);
/** Pictures a tool result names: the phone shows them and asks the Mac for each by id. */
const MEDIA_LIMIT = 20;
const pick = (value: unknown, keys: string[]) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    const field = record[key];
    if (typeof field === "string" ? field.length <= 4096 : typeof field === "number") out[key] = field;
  }
  return out;
};
const MEDIA_KEYS: Record<string, string[]> = {
  // Saved files (the Mac checks each is a picture before handing it over).
  images: ["id", "path", "name", "size", "mimeType", "kind"],
  // Computer use screenshots, filed by hash in the session's folder.
  mediaRefs: ["sessionId", "sha256", "mimeType", "sizeBytes"],
};

function trim(text: string, limit: number) {
  return text.length > limit ? text.slice(0, limit) + "\n…" : text;
}

function sanitize(value: unknown, key = "", depth = 0): unknown {
  if (typeof value === "string") return trim(value, key === "text" || key === "prompt" ? TEXT_LIMIT : VALUE_LIMIT);
  if (!value || typeof value !== "object") return value;
  if (depth > 12) return undefined;
  if (Array.isArray(value))
    return value.slice(0, ARRAY_LIMIT).map((item) => sanitize(item, key, depth + 1));
  const record = value as Record<string, unknown>;
  // Inline images (base64) are replaced by a marker; the phone can't page them.
  if (record.type === "image") return { type: "text", text: "[image]" };
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(record)) {
    if (DROPPED_KEYS.has(k)) continue;
    if (k in MEDIA_KEYS) {
      if (Array.isArray(v)) out[k] = v.slice(0, MEDIA_LIMIT).map((item) => pick(item, MEDIA_KEYS[k])).filter(Boolean);
      continue;
    }
    const next = sanitize(v, k, depth + 1);
    if (next !== undefined) out[k] = next;
  }
  return out;
}

function plainText(message: StreamMessage): string {
  if (message.type === "user_prompt") return message.prompt;
  if (message.type === "system" && message.subtype === "codex_thread_reset") return CODEX_THREAD_RESET_NOTICE;
  if (message.type !== "assistant" && message.type !== "user") return "";
  const content = message.message.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block) => (block.type === "text" && typeof block.text === "string" ? block.text : narrationText(block) ?? ""))
    .filter(Boolean)
    .join("\n\n");
}

const roleOf = (message: StreamMessage): RemoteMessage["role"] =>
  message.type === "user_prompt"
    ? "user"
    : message.type === "assistant"
      ? "assistant"
      : message.type === "user"
        ? "tool"
        : "system";

export function projectMessages(messages: StreamMessage[], inline?: (data: string, mime: string, frames: string[]) => { id: string; name: string } | undefined): RemoteMessage[] {
  const result: RemoteMessage[] = [];
  let foreignPictures = false;
  for (let index = 0; index < messages.length; index++) {
    const message = normalizeLegacyCodexReset(messages[index], messages[index - 1]);
    // Token deltas and provider bootstrap carry nothing the transcript shows.
    if (message.type === "stream_event") continue;
    if (message.type === "mcp_status" || message.type === "turn_started") continue;
    if (
      message.type === "system" &&
      ["init", "available_commands_update", "token_usage"].includes(message.subtype)
    )
      continue;
    if (message.type === "user_prompt" && !message.steer) {
      // No second-hop file delegation: do not let a translated answer on this
      // host offer import of a namesake. Treat pre-marker reports conservatively.
      foreignPictures = message.reportPictures != null || Boolean(message.reportSources?.length) ||
        (message.reportPictures === undefined && message.workflowPrompt === "follow-up" && !!mainBotReportTitles(message.prompt));
    }
    const id =
      ("uuid" in message && message.uuid) ||
      `${message.type}:${message.createdAt ?? 0}:${index}`;
    const at = typeof message.createdAt === "number" ? message.createdAt : undefined;
    // Signatures are dropped below, and with them what tells narration (an
    // answer Claude returned as a thinking block) from reasoning: say it outright.
    const marked = message.type === "assistant" ? { ...message, message: markNarrationFromSignatures(message.message) } : message;
    let raw = sanitize(marked) as StreamMessage;
    if (JSON.stringify(raw).length > MESSAGE_BYTES)
      raw = sanitize(JSON.parse(JSON.stringify(raw, (k, v) => (typeof v === "string" ? trim(v, 1000) : v)))) as StreamMessage;
    const inlinePictures: NonNullable<RemoteMessage['inlinePictures']> = [];
    if (!foreignPictures && inline && (message.type === 'assistant' || message.type === 'user') && Array.isArray(message.message.content)) {
      const projected = (raw as { message?: { content?: unknown[] } }).message?.content;
      for (const [index, record] of message.message.content.slice(0, ARRAY_LIMIT).entries()) {
        const block = record as { type: string; content?: unknown };
        const nested = block.type === 'tool_result' && Array.isArray(block.content);
        const blocks = nested ? block.content as unknown[] : [block];
        for (const item of blocks.slice(0, ARRAY_LIMIT)) {
          if (inlinePictures.length >= MEDIA_LIMIT) break;
          if (!item || typeof item !== 'object' || !('type' in item) || item.type !== 'image') continue;
          const source = ('source' in item ? item.source : item) as Record<string, unknown> | null;
          if (typeof source?.data !== 'string') continue;
          const mime = source.media_type ?? source.mimeType;
          if (typeof mime !== 'string') continue;
          const refs = (block as { mediaRefs?: {sha256?: string}[] }).mediaRefs;
          const frames = nested && Array.isArray(refs)
            ? refs.slice(0, MEDIA_LIMIT).flatMap(ref => ref?.sha256 ? [ref.sha256] : []) : [];
          const picture = inline(source.data, mime, frames);
          if (!picture || frames.includes(picture.id.slice(4, 68))) continue;
          if (inlinePictures.some(p => p.id === picture.id)) continue;
          inlinePictures.push(picture);
          // Tool-only messages are folded into their call in the desktop trace.
          const result = projected?.[index] as { images?: unknown[] } | undefined;
          if (nested && result && (!result.images || Array.isArray(result.images))) {
            (result.images ??= []).push({ ...picture, kind: 'image', path: '', mimeType: mime });
          }
        }
      }
    }
    result.push({
      ...(foreignPictures ? { foreignPictures: true } : {}),
      ...(inlinePictures.length ? { inlinePictures } : {}),
      id,
      role: roleOf(message),
      text: trim(plainText(message), TEXT_LIMIT),
      at,
      raw,
    });
  }
  return result;
}

const nullableTrim = (text: string | null, limit: number) => (text === null ? null : trim(text, limit));

/** A workflow run for the phone's board: no definition, folders or request text, long text bounded. */
export function projectWorkflow(view: WorkflowRunView): RemoteWorkflow {
  const { spec, cwd: _cwd, isolated: _isolated, goal: _goal, parent, ...run } = view;
  return {
    ...run,
    name: spec?.name ?? null,
    parent: parent ? { sessionId: parent.sessionId, toolUseId: parent.toolUseId, provider: parent.provider } : null,
    description: nullableTrim(run.description, 2000),
    steps: run.steps.map((step) => ({ ...step, summary: nullableTrim(step.summary, 2000) })),
    needsInput: run.needsInput && { ...run.needsInput, detail: nullableTrim(run.needsInput.detail, VALUE_LIMIT) },
    error: nullableTrim(run.error, VALUE_LIMIT),
  };
}
