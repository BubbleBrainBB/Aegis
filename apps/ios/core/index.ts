// JavaScriptCore entry for the Swift app (AegisKit/Core). Every function takes and
// returns JSON strings; failures come back as {"error": "..."} instead of throwing.
import type { RemoteAgentOptions, RemoteMessage, RemoteWorkflow } from "../../../src/shared/remote/protocol";
import { catalogFor } from "./agents";
import { composerMenu } from "./composer";
import { describeRequest, parsePatch, requestSummary } from "./patch";
import { renderSession } from "./session";
import { buildTranscript, type Transcript } from "./transcript";

const guard =
  <T>(fn: (input: T) => unknown) =>
  (json: string): string => {
    try {
      return JSON.stringify(fn(JSON.parse(json) as T));
    } catch (error) {
      return JSON.stringify({ error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) });
    }
  };

/**
 * catalogFor() with its closures evaluated for every model, so Swift gets plain data.
 * `extraModels` are models sessions already use (a concrete id like claude-opus-5-5
 * the list may not carry); they get options and a label but stay out of the picker list.
 */
function catalog({ provider, options, extraModels = [] }: { provider: string; options?: RemoteAgentOptions; extraModels?: string[] }) {
  const c = catalogFor(provider, options);
  // `chip` is set only where the composer chip does not show the label; "" shows nothing.
  const perModel: Record<string, { efforts: { value: string; label: string; chip?: string }[]; defaultEffort: string | null; fast: boolean }> = {};
  const listed = new Set([c.defaultModel, ...c.models.map((m) => m.value)]);
  const labels: Record<string, string> = {};
  for (const model of extraModels) if (model && !listed.has(model)) labels[model] = c.labelFor?.(model) ?? model;
  const values = new Set([...listed, ...Object.keys(labels)]);
  for (const value of values) {
    perModel[value] = {
      efforts: c.effortsFor(value).map((e) => {
        const label = c.effortLabel(e, value);
        const chip = c.effortChip ? c.effortChip(e, value) ?? "" : label;
        return chip === label ? { value: e, label } : { value: e, label, chip };
      }),
      defaultEffort: c.defaultEffortFor(value),
      fast: c.fastFor(value),
    };
  }
  return {
    provider: c.provider,
    models: c.models.map((m) => ({
      value: m.value,
      label: m.label,
      description: m.description ?? null,
    })),
    defaultModel: c.defaultModel,
    perModel,
    labels,
    permissionModes: c.permissionModes.map((p) => ({ mode: p.mode, label: p.label, tone: p.tone ?? null })),
    defaultPermission: c.defaultPermission,
    supportsPlan: c.supportsPlan,
  };
}

const STALE_HISTORY = "STALE_HISTORY";
/**
 * The last committed history Swift sent, keyed by its version, and its transcript.
 * While a reply streams only `live` changes, so neither crosses the bridge again
 * nor gets rebuilt.
 */
let history: { key: string; messages: RemoteMessage[]; running?: boolean; transcript?: Transcript } | undefined;

interface RenderInput {
  /** Identifies `messages`; without it, `messages` are rendered as they are. */
  key?: string;
  /** Omitted when Swift already sent the history for `key`. */
  messages?: RemoteMessage[];
  /** Streamed text not yet committed. */
  live?: string | null;
  running: boolean;
  status: string;
  /** The Mac's workflows, for the boards of start_workflow calls. */
  workflows?: RemoteWorkflow[];
  /** Pending approvals per session id. */
  approvals?: Record<string, number>;
  /** "main" for the Aegis conversation, "bot" for a bot's own. */
  role?: "main" | "bot" | null;
  /** Tasks whose workflow waits to be started (the Aegis conversation's cards). */
  cards?: string[];
  /** The folders whose files a turn's changes card lists; none lists every file. */
  roots?: string[] | null;
}

function render(input: RenderInput) {
  const context = { workflows: input.workflows ?? [], approvals: input.approvals ?? {} };
  if (input.key === undefined) return renderSession(input.messages ?? [], input.running, input.status, undefined, context, input.role ?? null, input.cards ?? [], input.roots ?? null);
  if (input.messages) history = { key: input.key, messages: input.messages };
  if (!history || history.key !== input.key) return { error: STALE_HISTORY };
  if (!history.transcript || history.running !== input.running) {
    history.transcript = buildTranscript(history.messages, input.running);
    history.running = input.running;
  }
  const live = input.live ?? "";
  const messages: RemoteMessage[] = live
    ? [...history.messages, { id: "live", role: "assistant", text: live, streaming: true }]
    : history.messages;
  return renderSession(messages, input.running, input.status, { ...history.transcript, partialText: live }, context, input.role ?? null, input.cards ?? [], input.roots ?? null);
}
const api = {
  renderSession: guard(render),
  catalog: guard(catalog),
  composerMenu: guard(composerMenu),
  parsePatch: guard((input: { patch: string }) => parsePatch(input.patch)),
  describeRequest: guard((input: { detail: string }) => ({
    ...describeRequest(input.detail),
    summary: requestSummary(input.detail),
  })),
};

(globalThis as unknown as { AegisCore: typeof api }).AegisCore = api;
