import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { EventEmitter } from 'events';
import { readFileSync } from 'fs';
import { v4 as uuidv4 } from 'uuid';
import {
  ANTIGRAVITY_ACP_CLIENT_INFO,
  antigravityAuthRecheckDelayMs,
  antigravityCatalogOffersMode,
  antigravitySupportsFullAccess,
  buildAntigravityEnv,
  buildAntigravityLoginCommand,
  formatAntigravityAuthProblem,
  isAntigravityAuthError,
  noteAntigravityAuthRequired,
  noteAntigravityAuthState,
  noteAntigravitySessionModes,
  resolveAntigravityBinary,
} from '../antigravity-cli';
import {
  ANTIGRAVITY_DEFAULT_MODE,
  ANTIGRAVITY_FULL_ACCESS_MODE,
  antigravityAcpArgs,
  isAntigravityFullAccessMode,
} from '../../../shared/antigravity-modes';
import { addAgentCost, costFields, emptyCostDetails } from '../agent-cost';
import { AcpJsonRpcClient, AcpJsonRpcError, afterOutputEnds, type AcpJsonRpcIncomingRequest } from './acp-json-rpc-client';
import { ACP_DESIGN_MCP_SERVER_NAME, ACP_DESIGN_MCP_TOOLS, createAcpDesignStdioMcpServer } from '../acp-design-mcp';
import { isMainBotToolName } from '../../../shared/main-bot';
import { isMainBotSession } from '../main-bot/tools';
import { isPageReadTool } from '../../../shared/pages';
import { WidgetDraftTracker } from '../widget-draft';
import { splitJoinedAnswer } from '../../../shared/question-answers';
import { DESIGN_UPDATE_TOOL, designToolNameOf } from '../../../shared/design-tools';
import { trimCommonLines } from '../../../shared/unified-diff';
import type {
  ProviderAdapter,
  ProviderAdapterCapabilities,
  ProviderEmbeddedResource,
  ProviderKind,
  ProviderRuntimeEvent,
  ProviderSendTurnInput,
  ProviderSession,
  ProviderSessionStartInput,
  ProviderSessionStatus,
} from './types';
import type {
  AcpPermissionInput,
  AcpPermissionOption,
  AskUserQuestionInput,
  Attachment,
  PermissionResult,
  PlanStepStatus,
  ProviderComposerCapabilities,
  ProviderCostDetails,
  ProviderListSkillsInput,
  ProviderListSkillsResult,
  QuestionAnswerSelection,
} from '../../../shared/types';

/**
 * Google Antigravity over ACP (`agy acp`, JSON-RPC on stdio), the way an
 * editor drives it: Aegis starts the unmodified binary in the project folder
 * and a person types every prompt. Verified against agy 1.5.14:
 * - ACP v1. The client advertises no fs/terminal capabilities, so agy reads,
 *   edits and runs commands itself and reports each call as tool_call updates.
 * - Model and thinking level are session config options (`model`,
 *   `thought_level`); the approval mode is the ACP session mode (`default`,
 *   `accept-edits`, `auto`, `plan`). All apply live, and all are offered by
 *   agy per session: nothing here names a model or a mode.
 * - session/resume reattaches a session in a new process without replaying
 *   it, but on agy's default model, so the composer's choice is applied again.
 * - A tool approval's toolCall carries the tool call's own id, and a `diff`
 *   content entry for edits. Options are allow / deny.
 * - The prompt response carries the turn's token usage. agy reports no cost.
 * - A command that outlives its wait goes on in the background: the prompt
 *   turn ends with its call still open, and when the command is done agy goes
 *   on by itself, sending thoughts, text and tool calls outside any prompt.
 *   ACP has no word for such a turn, so its start and end are read off the
 *   updates (see openSelfTurn). Every model step ends with a `usage_update`;
 *   a step that calls tools sends the first call within 60 ms of it.
 * - agy exits by itself when its input closes.
 * - Full Access is not a session mode. agy has it as a launch option of
 *   `agy acp` (its `--help` lists it, its ACP guide names it as the way to
 *   skip prompts): started with it, agy approves every tool permission
 *   request itself for the life of the process, and the session's modes are
 *   listed as without it (seen on 1.5.27). So the choice is made when agy is
 *   started, and a change of it starts agy again and reopens the session
 *   (see reopen). Aegis approves nothing on agy's behalf.
 * - What a process offers is settled when it starts. One that came up
 *   without reaching Google lists no `auto` mode, refuses it (-32602) and
 *   goes on doing so after the network is back (seen on 1.5.27, 48 s); a new
 *   process lists it again.
 * - Since agy 1.5.26 a client's MCP server is no longer loaded into the
 *   prompt tool by tool: the model reaches it through agy's own
 *   `call_mcp_tool` with { ServerName, ToolName, Arguments } (seen on
 *   1.5.27). A call to Aegis's entry is read as the tool it names (see
 *   unwrapAegisMcpCall); earlier versions name the tool directly.
 *
 * Usage boundary (Antigravity Additional Terms §6, updated Dec 1, 2026):
 * Google permits running the unmodified Antigravity harness through supported
 * interfaces — including ACP UI wrappers (`agy acp`), headless CLI (`agy -p`),
 * and invoking it as a tool or subagent from another harness — while still
 * prohibiting OAuth token extraction outside `agy`, runtime modification, or
 * raw model proxying. This adapter always runs the unmodified `agy acp` binary
 * (attaching Aegis's design canvas MCP tools over ACP) and never reads
 * credentials or internal local state.
 */

type PromptBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; mimeType: string; data: string }
  | { type: 'resource'; resource: { uri: string; mimeType?: string; text: string } };

type AntigravitySessionUpdate = Record<string, unknown> & { sessionUpdate?: unknown };

interface AntigravityToolCall {
  name: string;
  title: string;
  /**
   * What agy sent for the call so far, without its `content`: a diff there
   * holds the whole file twice, and is read once (see `edit`) and not kept.
   */
  source: Record<string, unknown>;
  /** The edit read off the call's diff. */
  edit?: { oldText: string; newText: string };
  input: Record<string, unknown>;
  createdAt: number;
  output: string;
  settled: boolean;
  /** Settled only because its turn ended: the command may still report back. */
  placeholder?: boolean;
  /** How the call ended, once it reported that itself. */
  failed?: boolean;
  resultAt?: number;
  /**
   * The call reported done without any output, in a turn now over. Nothing
   * of it is kept but this entry, so that output it sends later can still
   * replace the title its card shows.
   */
  awaitingOutput?: boolean;
}

export interface AntigravityTurnUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalTokens: number;
}

interface AntigravityTurn {
  startedAt: number;
  /** Set once session/prompt is written: only then can agy have used tokens. */
  promptSent: boolean;
  refused: boolean;
  error?: Error;
  usage: AntigravityTurnUsage | null;
  /** The end of what agy wrote in this turn, kept to recognise its own failure notes. */
  textTail: string;
  done: Promise<void>;
  resolveDone: () => void;
}

interface SelfStartedTurn {
  startedAt: number;
  timer?: ReturnType<typeof setTimeout>;
  /** The model's last step is over (a usage_update), and it has not spoken or called a tool since. */
  stepEnded: boolean;
  /** Calls the current step made that have not finished: the model waits for them. */
  waitingFor: Set<string>;
  /**
   * The host has announced a prompt: the turn goes on being followed but has
   * no deadline. The prompt's turn takes it in; if the prompt never comes it
   * gets its deadline back (see releaseHandover).
   */
  held?: boolean;
  /** The host has been told of the turn (running, a selfStarted init). One that began while held has not. */
  announced: boolean;
}

interface ActiveAntigravitySession {
  threadId: string;
  providerSessionId: string;
  status: ProviderSessionStatus;
  cwd: string;
  model?: string;
  /** The model the session opened on: what an empty (Default) request returns to. */
  defaultModel?: string;
  /** Models, thinking levels and modes this session offers, with agy's names. */
  modelLabels: Map<string, string>;
  thoughtLevel?: string;
  thoughtLevelLabels: Map<string, string>;
  modeIds: Set<string>;
  currentMode?: string;
  /** This process was started with agy's skip-permissions option. Set from how it was spawned, nowhere else. */
  fullAccess: boolean;
  /** A mode this process does not list was already looked for in a new process. */
  reopenedForMode?: string;
  /** Last requested values agy rejected; not retried every turn. */
  rejectedModel?: string;
  /** What agy said when it refused that model. */
  modelRejection?: string;
  rejectedMode?: string;
  /** What the composer asked for; reconciled before every turn. */
  requestedThoughtLevel?: string;
  requestedMode?: string;
  /** A set_mode of ours is in flight: its current_mode_update is not agy's own switch. */
  settingMode?: boolean;
  imagePrompts: boolean;
  embeddedContext: boolean;
  /** Live board drafts drawn on the canvas while design_update streams. */
  widgetDrafts?: WidgetDraftTracker;
  proc: ChildProcessWithoutNullStreams;
  rpc: AcpJsonRpcClient;
  stderrTail: string[];
  currentAssistant?: { uuid: string; text: string; createdAt: number; blockIndex: number };
  currentThinking?: { uuid: string; thinking: string; createdAt: number; blockIndex: number };
  nextBlockIndex: number;
  lastCommandsSignature?: string;
  lastTitle?: string;
  toolCalls: Map<string, AntigravityToolCall>;
  /**
   * Ids of calls that reported their own outcome in a turn now over. Only the
   * id is kept: a frame agy repeats for one of them later must not be taken
   * for a new call, whose stand-in result would then replace the real one.
   */
  finishedCalls: Set<string>;
  turn?: AntigravityTurn;
  /** A turn agy started by itself, between prompts. */
  selfTurn?: SelfStartedTurn;
  /** The host said a prompt is coming (yieldToPrompt) and it has not arrived or been given up. */
  handover?: { timer: ReturnType<typeof setTimeout> };
  /** Settles when the latest queued turn has ended; turns never overlap. */
  turnChain: Promise<void>;
  /** agy exited outside a stop; the next turn reconnects and resumes. */
  dead?: { code: number | null; signal: NodeJS.Signals | null };
  /** After that exit: its output has been read to the end (or given up on). */
  drained?: boolean;
  /** Sends waiting behind the running turn. */
  queued: number;
  /** A stop is waiting for the cancelled turn's usage; nothing more is reported as a result. */
  stopping?: boolean;
  /** The process a reconnect is starting, so a stop can end it mid-start. */
  connectingProc?: ChildProcessWithoutNullStreams;
  /**
   * The batch of turns not yet reported: sends that queued behind a running
   * turn end in one result, so the session never reads idle between them.
   */
  carry?: { startedAt: number; refused: boolean; error?: Error; usage: AntigravityTurnUsage | null; cost: ProviderCostDetails };
}

/** An in-flight startSession; stop/dispose cancel it and end its process. */
interface PendingStart {
  cancelled: boolean;
  proc?: ChildProcessWithoutNullStreams;
}

interface AntigravityConnection {
  proc: ChildProcessWithoutNullStreams;
  /** How this process was started. */
  fullAccess: boolean;
  rpc: AcpJsonRpcClient;
  binding: SessionBinding;
  imagePrompts: boolean;
  embeddedContext: boolean;
  providerSessionId: string;
  sessionRecord: Record<string, unknown> | null;
  stderrTail: string[];
}

/** Startup state that arrives before the session is bound, applied once it is. */
interface SessionBinding {
  /** The process this connection reads: a session listens to its current one only. */
  proc: ChildProcessWithoutNullStreams;
  session?: ActiveAntigravitySession;
  commands?: AntigravitySessionUpdate;
  usage?: AntigravitySessionUpdate;
  /** session/load replays the transcript as updates; Aegis already has it. */
  replaying?: boolean;
}

const CAPABILITIES: ProviderAdapterCapabilities = {
  // agy switches model, thinking level and mode on a live session.
  sessionModelSwitch: true,
  // Skills arrive as slash commands over ACP; there is no skill library to list.
  skillDiscovery: false,
  pluginDiscovery: false,
  // agy does not advertise HTTP MCP servers over ACP, and Aegis attaches none.
  mcpServers: false,
  imageAttachments: true,
  forkThread: false,
  compactThread: false,
  planMode: true,
};

/** How long a stop waits for the cancelled turn to report what it used. */
const STOP_GRACE_MS = 1500;
/**
 * A turn agy started by itself is over when a model step has ended and no
 * tool call followed. agy sends the call within 60 ms of the step's
 * `usage_update`; this waits much longer than that before calling it the end.
 */
const SELF_TURN_SETTLE_MS = 2000;
/** With no step running a tool, this long without a word from agy ends such a turn too. */
const SELF_TURN_IDLE_MS = 120_000;
/**
 * How long the host has to send the prompt it announced. Past that the prompt
 * is taken as given up, and what agy did meanwhile becomes a turn of its own.
 */
const PROMPT_HANDOVER_MS = 30_000;
/** Calls kept because they may still report back after their turn (background commands). */
const MAX_KEPT_CALLS = 32;
/** Ids of finished calls remembered so a repeated frame is known as one. */
const MAX_FINISHED_CALL_IDS = 2_000;
const STDERR_TAIL_LINES = 12;

/** agy tools seen on the wire, mapped to the Claude-shaped names the transcript renders richly. */
const ANTIGRAVITY_TOOL_NAMES: Record<string, string> = {
  run_command: 'Bash',
  write_file: 'Write',
  ask_question: 'AskUserQuestion',
};

/** Every other tool is named by its ACP tool kind. */
const ACP_KIND_TOOL_NAMES: Record<string, string> = {
  execute: 'Bash',
  read: 'Read',
  edit: 'Edit',
  search: 'Grep',
  fetch: 'WebFetch',
};

// ── Helpers ────────────────────────────────────────────────────────────────

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function getRecord(value: unknown): Record<string, unknown> | null {
  return isObject(value) ? value : null;
}

function getString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function getArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function getNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** Open sets: the valid ids come from agy itself, per session. */
function normalizeOptionId(value: unknown): string | undefined {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(value.trim()) ? value.trim() : undefined;
}

export function normalizeAntigravityThoughtLevel(value: unknown): string | undefined {
  return normalizeOptionId(value);
}

export function normalizeAntigravityPermissionMode(value: unknown): string | undefined {
  return normalizeOptionId(value);
}

function findConfigOption(configOptions: unknown, id: string): Record<string, unknown> | null {
  for (const option of getArray(configOptions)) {
    const record = getRecord(option);
    if (record && (getString(record.id) === id || getString(record.category) === id)) return record;
  }
  return null;
}

/** value → name of a select option, flat or grouped. */
function optionLabels(option: Record<string, unknown> | null): Map<string, string> {
  const labels = new Map<string, string>();
  const visit = (entries: unknown): void => {
    for (const entry of getArray(entries)) {
      const record = getRecord(entry);
      if (!record) continue;
      if (Array.isArray(record.options)) visit(record.options);
      else if (getString(record.value)) labels.set(getString(record.value), getString(record.name) || getString(record.value));
    }
  };
  visit(option?.options);
  return labels;
}

function extractTextContent(content: unknown): string {
  if (typeof content === 'string') return content;
  const record = getRecord(content);
  if (!record) return '';
  if (typeof record.text === 'string') return record.text;
  const nested = getRecord(record.content);
  return typeof nested?.text === 'string' ? nested.text : '';
}

function findDiff(content: unknown): { path: string; oldText: string | null; newText: string } | null {
  for (const item of getArray(content)) {
    const record = getRecord(item);
    if (record?.type !== 'diff') continue;
    return {
      path: getString(record.path),
      oldText: typeof record.oldText === 'string' ? record.oldText : null,
      newText: getString(record.newText),
    };
  }
  return null;
}

/**
 * The passage an edit replaced and what replaced it. agy's `diff` entry holds
 * the whole file before and after the edit (two 536 KB texts for a one-line
 * change to a 14,000-line file), which no card, stored row or approval should
 * carry. So the passage is the one agy names in its arguments (`Target` →
 * `Replacement`) when that one replacement is the whole edit, which is so
 * when it turns the diff's old text into its new text. An edit that changed
 * more (a second occurrence, another passage) is the diff cut down to the
 * lines that changed.
 */
function antigravityEdit(
  raw: Record<string, unknown>,
  diff: ReturnType<typeof findDiff>
): { oldText: string; newText: string } | null {
  const target = raw.Target;
  const replacement = raw.Replacement;
  if (typeof target === 'string' && typeof replacement === 'string') {
    if (!diff) return { oldText: target, newText: replacement };
    const at = target && diff.oldText !== null ? diff.oldText.indexOf(target) : -1;
    if (
      at >= 0 &&
      diff.oldText !== null &&
      diff.oldText.length - target.length + replacement.length === diff.newText.length &&
      diff.oldText.slice(0, at) + replacement + diff.oldText.slice(at + target.length) === diff.newText
    ) {
      return { oldText: target, newText: replacement };
    }
  }
  return diff ? trimCommonLines(diff.oldText ?? '', diff.newText) : null;
}

/**
 * An update folded into what is known of a call. The diff an update carries
 * is read here and not kept: the call remembers the edit it stands for, where
 * the file is, and a written file's text when only the diff has it.
 */
function mergeToolCall(
  existing: Pick<AntigravityToolCall, 'name' | 'source' | 'edit'> | undefined,
  update: Record<string, unknown>
): Pick<AntigravityToolCall, 'name' | 'source' | 'edit' | 'input'> {
  const name = existing?.name || antigravityToolName(update);
  const { content, ...fields } = update;
  const source: Record<string, unknown> = { ...existing?.source, ...fields };
  const raw = getRecord(source.rawInput) ?? getRecord(source.args) ?? {};
  const diff = findDiff(content);
  let edit = existing?.edit;
  if (diff) {
    if (name === 'Edit') edit = antigravityEdit(raw, diff) ?? edit;
    const writes = name === 'Write' && typeof raw.Content !== 'string';
    source.content = [{ type: 'diff', path: diff.path, ...(writes ? { newText: diff.newText } : {}) }];
  }
  return { name, source, edit, input: antigravityToolInput(name, source, edit) };
}

/** ACP `content` with each diff entry cut down to the lines that changed. */
function trimDiffContent(content: unknown): unknown {
  if (!Array.isArray(content)) return content;
  return content.map((item) => {
    const record = getRecord(item);
    if (record?.type !== 'diff' || typeof record.oldText !== 'string' || typeof record.newText !== 'string') return item;
    return { ...record, ...trimCommonLines(record.oldText, record.newText) };
  });
}

/** What the tool returned: agy's `rawOutput.output`, else the text in ACP `content`. */
function extractToolOutput(update: Record<string, unknown>): string {
  const raw = getString(getRecord(update.rawOutput)?.output);
  if (raw) return raw;
  return getArray(update.content)
    .map((item) => {
      const record = getRecord(item);
      return record?.type === 'content' ? extractTextContent(record.content) : '';
    })
    .filter(Boolean)
    .join('\n');
}

/** agy's own tool for a call to an MCP server whose tools it did not load into the prompt. */
const AGY_MCP_CALL_TOOL = 'call_mcp_tool';

/**
 * A `call_mcp_tool` aimed at Aegis's own entry, read as the tool it names
 * with that tool's arguments, so it is named, answered and drafted like a
 * direct call. agy marks every such call `execute`; the kind is dropped, or a
 * page tool would be shown as a command. A call to another server, and
 * anything that is not such a call, comes back as it is.
 */
export function unwrapAegisMcpCall<T extends Record<string, unknown>>(update: T): T {
  if (getString(update.name) !== AGY_MCP_CALL_TOOL) return update;
  const call = getRecord(update.rawInput) ?? getRecord(update.args);
  if (!call || getString(call.ServerName) !== ACP_DESIGN_MCP_SERVER_NAME) return update;
  const name = getString(call.ToolName).trim();
  if (!name) return update;
  let args = getRecord(call.Arguments);
  if (!args && typeof call.Arguments === 'string') {
    try {
      args = getRecord(JSON.parse(call.Arguments));
    } catch {
      args = null;
    }
  }
  return { ...update, name, kind: 'other', rawInput: args ?? {}, args: args ?? {} };
}

export function antigravityToolName(update: Record<string, unknown>): string {
  const name = getString(update.name).trim();
  const title = getString(update.title).trim();
  const designTool = designToolNameOf(name) || designToolNameOf(title);
  if (designTool) return designTool;
  return (
    ANTIGRAVITY_TOOL_NAMES[name] ||
    ACP_KIND_TOOL_NAMES[getString(update.kind)] ||
    name ||
    title ||
    'AntigravityTool'
  );
}

function firstString(record: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    if (typeof record[key] === 'string' && record[key]) return record[key] as string;
  }
  return '';
}

/**
 * agy's arguments → the field names the Claude-shaped cards read. agy names
 * its arguments in PascalCase (`CommandLine`, `Path`, `Content`); what it does
 * not put in the arguments comes from the standard ACP fields of the call:
 * the edited file from its `diff` entry or first location, the edit itself
 * from the diff's changed lines (see antigravityEdit). `knownEdit`: the edit
 * already read off a diff the call sent earlier.
 */
export function antigravityToolInput(
  name: string,
  update: Record<string, unknown>,
  knownEdit?: { oldText: string; newText: string }
): Record<string, unknown> {
  const raw = getRecord(update.rawInput) ?? getRecord(update.args) ?? {};
  const input: Record<string, unknown> = { ...raw };
  const diff = findDiff(update.content);
  if (name === 'Bash') {
    const command = firstString(raw, ['CommandLine', 'command']);
    if (command && input.command === undefined) input.command = command;
    if (typeof raw.toolSummary === 'string' && input.description === undefined) input.description = raw.toolSummary;
  }
  if (name === 'Read' || name === 'Write' || name === 'Edit') {
    const filePath =
      firstString(raw, ['Path', 'path', 'file_path']) ||
      diff?.path ||
      getString(getRecord(getArray(update.locations)[0])?.path);
    if (filePath && input.file_path === undefined) input.file_path = filePath;
  }
  if (name === 'Write' && input.content === undefined) {
    const content = typeof raw.Content === 'string' ? raw.Content : diff?.newText;
    if (content !== undefined) input.content = content;
  }
  if (name === 'Edit' && input.old_string === undefined && input.new_string === undefined) {
    const edit = knownEdit ?? antigravityEdit(raw, diff);
    if (edit) {
      input.old_string = edit.oldText;
      input.new_string = edit.newText;
    }
  }
  if (name === 'AskUserQuestion' && Array.isArray(raw.questions)) {
    input.questions = raw.questions
      .map((entry) => {
        const q = getRecord(entry);
        if (!q || !getString(q.question)) return null;
        const options = getArray(q.options)
          .map((opt) => {
            if (typeof opt === 'string') return opt.trim() ? { label: opt.trim() } : null;
            const rec = getRecord(opt);
            const label = getString(rec?.label).trim();
            if (!label) return null;
            const description = getString(rec?.description).trim();
            return { label, ...(description ? { description } : {}) };
          })
          .filter(Boolean);
        const multiSelect = q.is_multi_select === true || q.multiSelect === true;
        return {
          question: getString(q.question),
          ...(getString(q.header) ? { header: getString(q.header) } : {}),
          options,
          ...(multiSelect ? { multiSelect: true } : {}),
        };
      })
      .filter(Boolean);
  }
  return input;
}

// ── Elicitation (agy's ask_question over ACP elicitation/create) ───────────

interface AntigravityElicitationQuestion {
  /** Property key in requestedSchema (e.g. q0, q1) — the reply's content key. */
  key: string;
  /** Unique within the request: DecisionPanel keys answers by question text. */
  question: string;
  header?: string;
  /** label = what the card displays; value = schema const sent back to agy. */
  options: Array<{ label: string; value: string; description?: string }>;
  multiSelect: boolean;
  /** Companion write-in field (`<key>_other` / `<key>__other`) when present. */
  otherKey?: string;
  /** Sentinel option const (`"other"` / `"__other__"`) if the enum also lists one. */
  otherOptionValue?: string;
  valueType: 'string' | 'boolean' | 'number';
}

export interface AntigravityElicitation {
  message: string;
  questions: AntigravityElicitationQuestion[];
}

function elicitationChoices(schema: Record<string, unknown> | null): AntigravityElicitationQuestion['options'] {
  const listed = getArray(schema?.oneOf).length ? getArray(schema?.oneOf) : getArray(schema?.anyOf);
  const choices = listed
    .map((entry) => {
      const record = getRecord(entry);
      const value = record && record.const !== undefined ? String(record.const) : '';
      if (!value) return null;
      const label = getString(record?.title).trim() || value;
      const description = getString(record?.description).trim();
      return { label, value, ...(description && description !== label ? { description } : {}) };
    })
    .filter((choice): choice is AntigravityElicitationQuestion['options'][number] => Boolean(choice));
  if (choices.length > 0) return choices;
  return getArray(schema?.enum).map((value) => ({ label: String(value), value: String(value) }));
}

export function parseAntigravityElicitation(params: unknown): AntigravityElicitation | null {
  const record = getRecord(params);
  if (!record || (record.mode !== undefined && record.mode !== 'form')) return null;
  const properties = getRecord(getRecord(record.requestedSchema)?.properties);
  if (!properties) return null;
  const message = getString(record.message).trim();
  const keys = Object.keys(properties);
  // agy names the write-in companion `<key>_other` (other ACP servers also use `<key>__other`).
  const baseOf = (key: string) => /^(.+?)__?other_*$/.exec(key)?.[1];
  const otherKeys = new Set(
    keys.filter((key) => {
      const base = baseOf(key);
      return base !== undefined && keys.includes(base);
    })
  );
  const used = new Set<string>();
  const questions: AntigravityElicitationQuestion[] = [];
  for (const key of keys) {
    if (otherKeys.has(key)) continue;
    const schema = getRecord(properties[key]);
    if (!schema) continue;
    const type = getString(schema.type);
    const title = getString(schema.title).trim();
    const desc = getString(schema.description).trim();
    const shortHeader = title && desc && title !== desc && title.length <= 32 && desc.length > title.length;
    let question = (shortHeader ? desc : title || desc) || message || key;
    if (used.has(question)) question = `${question} (${key})`;
    used.add(question);
    const header = shortHeader ? title : title && message && message !== question && message.length <= 48 ? message : undefined;
    const multiSelect = type === 'array';
    const rawOptions =
      type === 'boolean'
        ? [
            { label: 'Yes', value: 'true' },
            { label: 'No', value: 'false' },
          ]
        : elicitationChoices(multiSelect ? getRecord(schema.items) : schema);
    const otherKey = keys.find((candidate) => otherKeys.has(candidate) && baseOf(candidate) === key);
    let otherOptionValue: string | undefined;
    const options = otherKey
      ? rawOptions.filter((opt) => {
          if (/^_*other_*$/i.test(opt.value) || /^other\b/i.test(opt.label)) {
            otherOptionValue ??= opt.value;
            return false;
          }
          return true;
        })
      : rawOptions;
    questions.push({
      key,
      question,
      ...(header ? { header } : {}),
      options,
      multiSelect,
      ...(otherKey ? { otherKey } : {}),
      ...(otherOptionValue ? { otherOptionValue } : {}),
      valueType: type === 'boolean' ? 'boolean' : type === 'number' || type === 'integer' ? 'number' : 'string',
    });
  }
  return questions.length > 0 ? { message, questions } : null;
}

export function buildAntigravityElicitationContent(
  elicitation: AntigravityElicitation,
  answers: Record<string, string>,
  structured?: Record<string, QuestionAnswerSelection>
): Record<string, string | string[] | boolean | number> {
  const content: Record<string, string | string[] | boolean | number> = {};
  for (const question of elicitation.questions) {
    const picked = structured?.[question.question];
    const raw = picked
      ? [...picked.selected, ...(picked.other ? [picked.other] : [])].join(',').trim()
      : (answers[question.question] || '').trim();
    if (!raw) continue;
    if (question.valueType === 'boolean') {
      content[question.key] = /^(yes|true)$/i.test(picked ? picked.selected[0] ?? picked.other ?? '' : raw);
      continue;
    }
    if (question.options.length === 0) {
      const text = picked ? (picked.other ?? picked.selected.join(',')).trim() : raw;
      const asNumber = Number(text);
      content[question.key] = question.valueType === 'number' && Number.isFinite(asNumber) ? asNumber : text;
      continue;
    }
    const byLabel = new Map(question.options.map((option) => [option.label, option.value]));
    const answer = picked
      ? { selected: picked.selected.filter((label) => byLabel.has(label)), other: picked.other?.trim() || '' }
      : splitJoinedAnswer(raw, [...byLabel.keys()]);
    const selected = answer.selected.map((label) => byLabel.get(label) as string);
    const custom = answer.other;
    if (question.multiSelect) {
      const list = [...selected];
      if (custom && question.otherOptionValue && !list.includes(question.otherOptionValue)) {
        list.push(question.otherOptionValue);
      }
      content[question.key] = list;
    } else if (selected[0]) {
      content[question.key] = selected[0];
    } else if (custom && question.otherOptionValue) {
      content[question.key] = question.otherOptionValue;
    }
    if (custom) {
      if (question.otherKey) content[question.otherKey] = custom;
      else if (!question.multiSelect && content[question.key] === undefined) content[question.key] = custom;
    }
  }
  return content;
}

/** The usage of an ACP prompt response, when agy sent one. */
export function parseAntigravityUsage(value: unknown): AntigravityTurnUsage | null {
  const usage = getRecord(value);
  if (!usage) return null;
  const parsed: AntigravityTurnUsage = {
    inputTokens: getNumber(usage.inputTokens),
    outputTokens: getNumber(usage.outputTokens),
    cacheReadTokens: getNumber(usage.cachedReadTokens),
    cacheWriteTokens: getNumber(usage.cachedWriteTokens),
    totalTokens: getNumber(usage.totalTokens),
  };
  parsed.totalTokens ||= parsed.inputTokens + parsed.outputTokens + parsed.cacheReadTokens + parsed.cacheWriteTokens;
  return parsed.totalTokens > 0 ? parsed : null;
}

function addUsage(total: AntigravityTurnUsage | null, turn: AntigravityTurnUsage | null): AntigravityTurnUsage | null {
  if (!turn) return total;
  if (!total) return { ...turn };
  return {
    inputTokens: total.inputTokens + turn.inputTokens,
    outputTokens: total.outputTokens + turn.outputTokens,
    cacheReadTokens: total.cacheReadTokens + turn.cacheReadTokens,
    cacheWriteTokens: total.cacheWriteTokens + turn.cacheWriteTokens,
    totalTokens: total.totalTokens + turn.totalTokens,
  };
}

function usageFields(usage: AntigravityTurnUsage | null) {
  return {
    input_tokens: usage?.inputTokens ?? 0,
    output_tokens: usage?.outputTokens ?? 0,
    cache_read_input_tokens: usage?.cacheReadTokens ?? 0,
    cache_creation_input_tokens: usage?.cacheWriteTokens ?? 0,
    total_tokens: usage?.totalTokens ?? 0,
  };
}

function attachmentText(attachment: Attachment): string {
  return attachment.previewText?.trim()
    ? `Attachment: ${attachment.name}\nPath: ${attachment.path}\n\n${attachment.previewText}`
    : `Attachment available on disk: ${attachment.path}`;
}

function buildPromptBlocks(
  prompt: string,
  attachments: Attachment[] | undefined,
  imagePrompts: boolean,
  embeddedResources?: ProviderEmbeddedResource[],
  embeddedContext = false
): PromptBlock[] {
  const blocks: PromptBlock[] = [];
  if (prompt.trim()) {
    blocks.push({ type: 'text', text: prompt });
  }
  if (embeddedContext && embeddedResources?.length) {
    for (const resource of embeddedResources) {
      if (!resource.uri || !resource.text) continue;
      blocks.push({
        type: 'resource',
        resource: {
          uri: resource.uri,
          ...(resource.mimeType ? { mimeType: resource.mimeType } : {}),
          text: resource.text,
        },
      });
    }
  }
  for (const attachment of attachments || []) {
    if (attachment.kind === 'image' && imagePrompts) {
      try {
        blocks.push({
          type: 'image',
          mimeType: attachment.mimeType || 'image/png',
          data: readFileSync(attachment.path).toString('base64'),
        });
      } catch {
        blocks.push({ type: 'text', text: `Image attachment could not be read: ${attachment.path}` });
      }
      continue;
    }
    blocks.push({ type: 'text', text: attachmentText(attachment) });
  }
  return blocks;
}

function hasExited(proc: ChildProcessWithoutNullStreams): boolean {
  return proc.exitCode !== null || proc.signalCode !== null;
}

/**
 * How long a reopen waits for the agy it replaces to be gone. shutdownProcess
 * signals one that stays after 1 s and kills it after 3.
 */
const REOPEN_EXIT_WAIT_MS = 4000;

/** The modes a (re)opened ACP session lists (`modes.availableModes`). */
function sessionModeIds(record: Record<string, unknown> | null): Set<string> {
  return new Set(
    getArray(getRecord(record?.modes)?.availableModes)
      .map((mode) => getString(getRecord(mode)?.id))
      .filter(Boolean)
  );
}

/** Settles when the process has exited, or after `ms` at the latest. */
function exited(proc: ChildProcessWithoutNullStreams, ms: number): Promise<void> {
  if (hasExited(proc)) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    timer.unref?.();
    function done() {
      clearTimeout(timer);
      proc.off('exit', done);
      resolve();
    }
    proc.once('exit', done);
  });
}

/**
 * Ends agy the way a closing editor does: close its input, which makes it
 * exit by itself, and only signal a process that stays.
 */
function shutdownProcess(proc: ChildProcessWithoutNullStreams): void {
  if (hasExited(proc)) return;
  try {
    proc.stdin.end();
  } catch {
    // already closed
  }
  const termTimer = setTimeout(() => {
    if (!hasExited(proc)) proc.kill('SIGTERM');
  }, 1000);
  const killTimer = setTimeout(() => {
    if (!hasExited(proc)) proc.kill('SIGKILL');
  }, 3000);
  termTimer.unref?.();
  killTimer.unref?.();
  proc.once('exit', () => {
    clearTimeout(termTimer);
    clearTimeout(killTimer);
  });
}

/** agy answered a session open with auth_required; its process has been ended. */
class AntigravityAuthRequiredAtOpen extends Error {
  constructor(readonly binary: string, readonly detail: string | null) {
    super(detail || 'Authentication required');
  }
}

/** What to tell the person when agy asked for sign-in: both things it can mean, and what to do in each. */
function authProblemError(binary: string | null): Error {
  return new Error(formatAntigravityAuthProblem(buildAntigravityLoginCommand(binary)));
}

/** A turn that ends before its prompt is written: nothing was sent to agy. */
class AntigravityPromptNotSent extends Error {}

/**
 * What agy writes, as the turn's answer, when it has no model to run a prompt
 * with (agy 1.5.29, a process that came up without reaching Google: "failed
 * to construct executor: plan model not specified; you must specify a valid
 * model"). It then ends the turn as if it had answered.
 */
const NO_PLAN_MODEL_NOTE = /failed to construct executor:[^\n]*plan model not specified/i;
/** How much of a turn's text is kept to find that note, which is one line. */
const TURN_TEXT_TAIL_CHARS = 400;

const NO_MODEL_HINT = 'agy comes up without its models when it cannot reach Google. Check the network and send the message again.';

// ── Adapter ────────────────────────────────────────────────────────────────

export class AntigravityAcpAdapter implements ProviderAdapter {
  readonly provider: ProviderKind = 'antigravity';
  readonly displayName = 'Antigravity';
  readonly capabilities = CAPABILITIES;
  readonly events = new EventEmitter();

  private sessions = new Map<string, ActiveAntigravitySession>();
  private starting = new Map<string, PendingStart>();
  private readonly stopGraceMs: number;
  private readonly selfTurnSettleMs: number;
  private readonly selfTurnIdleMs: number;
  private readonly promptHandoverMs: number;
  /** Tool approvals and agy's ask_question cards (elicitation/create) awaiting the user. */
  private pendingPermissions = new Map<
    string,
    {
      threadId: string;
      rpc: AcpJsonRpcClient;
      request: AcpJsonRpcIncomingRequest;
    } & (
      | { kind: 'permission'; options: AcpPermissionOption[] }
      | { kind: 'elicitation'; elicitation: AntigravityElicitation }
    )
  >();

  /** The waits are parameters so tests need not sit them out. */
  constructor(
    options: { stopGraceMs?: number; selfTurnSettleMs?: number; selfTurnIdleMs?: number; promptHandoverMs?: number } = {}
  ) {
    this.stopGraceMs = options.stopGraceMs ?? STOP_GRACE_MS;
    this.selfTurnSettleMs = options.selfTurnSettleMs ?? SELF_TURN_SETTLE_MS;
    this.selfTurnIdleMs = options.selfTurnIdleMs ?? SELF_TURN_IDLE_MS;
    this.promptHandoverMs = options.promptHandoverMs ?? PROMPT_HANDOVER_MS;
  }

  /**
   * Opens (or resumes) the ACP session in a new agy process. When agy asks
   * for sign-in, a second new process is asked once more after a wait: agy
   * answers the same way when it could not reach Google to renew a sign-in
   * that is still good, and a process that failed that keeps refusing. Never
   * more than that one repeat, and nothing has been sent to agy by then. If
   * it asks again, the start fails without that being called a sign-out.
   */
  private async connect(
    threadId: string,
    cwd: string,
    resumeSessionId: string | undefined,
    guard: (proc?: ChildProcessWithoutNullStreams) => void,
    fullAccess: boolean
  ): Promise<AntigravityConnection> {
    try {
      return await this.connectOnce(threadId, cwd, resumeSessionId, guard, fullAccess);
    } catch (first) {
      if (!(first instanceof AntigravityAuthRequiredAtOpen)) throw first;
      await new Promise((resolve) => setTimeout(resolve, antigravityAuthRecheckDelayMs()));
      guard();
      try {
        return await this.connectOnce(threadId, cwd, resumeSessionId, guard, fullAccess);
      } catch (second) {
        if (second instanceof AntigravityAuthRequiredAtOpen) {
          noteAntigravityAuthRequired(second.detail);
          throw authProblemError(second.binary);
        }
        // The repeat failed some other way: nothing more was learned about the sign-in.
        noteAntigravityAuthRequired(first.detail);
        throw second;
      }
    }
  }

  /**
   * Spawns `agy acp`, initializes it and opens (or resumes) the ACP session.
   * `guard` runs after every await and throws once the start was cancelled;
   * every failure path ends the process it spawned.
   */
  private async connectOnce(
    threadId: string,
    cwd: string,
    resumeSessionId: string | undefined,
    guard: (proc?: ChildProcessWithoutNullStreams) => void,
    fullAccess: boolean
  ): Promise<AntigravityConnection> {
    const binary = await resolveAntigravityBinary();
    guard();
    if (!binary) {
      throw new Error('Antigravity CLI (agy) was not found. Install it or set its path in Settings → Agents → Antigravity.');
    }

    // The unmodified binary, its own `acp` command, the user's environment;
    // for Full Access, agy's own option for it and nothing else.
    const launchArgs = antigravityAcpArgs(fullAccess);
    const proc = spawn(binary, launchArgs, {
      cwd,
      env: buildAntigravityEnv(binary),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const stderrTail: string[] = [];
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (chunk) => {
      for (const line of String(chunk).split(/\r?\n/)) {
        if (!line.trim()) continue;
        stderrTail.push(line.trim());
        if (stderrTail.length > STDERR_TAIL_LINES) stderrTail.shift();
      }
    });
    // A write after agy is gone must not take the app down with EPIPE.
    proc.stdin.on('error', () => undefined);

    const binding: SessionBinding = { proc };
    let rpc!: AcpJsonRpcClient;
    rpc = new AcpJsonRpcClient(
      proc,
      (method, params) => this.handleNotification(binding, method, params),
      (request) => this.handleRequest(binding, rpc, request),
      (line, error) => {
        console.warn('[Antigravity ACP] failed to parse stdout line', { line: line.slice(0, 200), error: error.message });
      },
      // A prompt's response ends its turn before what agy sent after it is
      // read, however the two were split into reads.
      // And when agy exits, a turn fails only once the last of its output
      // has been read: the outcome of a call may still be in the pipe.
      { responsesFirst: true, failAfterOutput: true }
    );

    const fail = (error: unknown): never => {
      shutdownProcess(proc);
      // A cancelled start ends its process, which fails whatever it was
      // waiting for: the cancellation is the reason, not that failure.
      guard();
      if (isAntigravityAuthError(error)) {
        throw new AntigravityAuthRequiredAtOpen(binary, error instanceof Error ? error.message : null);
      }
      if (hasExited(proc) && stderrTail.length > 0) {
        throw new Error(`Antigravity (agy acp) exited while starting: ${stderrTail.slice(-3).join(' ')}`);
      }
      throw error instanceof Error ? error : new Error(String(error));
    };
    const step = async <T>(work: Promise<T>): Promise<T> => {
      let value: T;
      try {
        value = await work;
      } catch (error) {
        return fail(error);
      }
      try {
        guard(proc);
      } catch (error) {
        return fail(error);
      }
      return value;
    };
    await step(Promise.resolve());

    const initialized = getRecord(
      await step(
        rpc.request('initialize', {
          protocolVersion: 1,
          clientInfo: ANTIGRAVITY_ACP_CLIENT_INFO,
          // No fs/terminal: agy runs its own file and shell tools. Form
          // elicitation lets agy's ask_question tool open the Question Card.
          clientCapabilities: { elicitation: { form: {} } },
        })
      )
    );
    const agentCapabilities = getRecord(initialized?.agentCapabilities);
    const promptCapabilities = getRecord(agentCapabilities?.promptCapabilities);
    const imagePrompts = promptCapabilities?.image === true;
    const embeddedContext = promptCapabilities?.embeddedContext === true;
    const sessionCapabilities = getRecord(agentCapabilities?.sessionCapabilities);
    const canResume = Boolean(getRecord(sessionCapabilities?.resume));
    const canLoad = agentCapabilities?.loadSession === true;

    // Session-scoped ACP stdio MCP server exposing ONLY Aegis's design tools
    // (never workflow, sub-session or multi-agent orchestration tools).
    const mcpServers = [await step(createAcpDesignStdioMcpServer(threadId))];

    let sessionRecord: Record<string, unknown> | null = null;
    let providerSessionId = '';
    if (resumeSessionId && (canResume || canLoad)) {
      try {
        if (canResume) {
          sessionRecord = getRecord(await rpc.request('session/resume', { sessionId: resumeSessionId, cwd, mcpServers }));
        } else {
          binding.replaying = true;
          sessionRecord = getRecord(await rpc.request('session/load', { sessionId: resumeSessionId, cwd, mcpServers }));
        }
        providerSessionId = resumeSessionId;
      } catch (error) {
        if (isAntigravityAuthError(error)) fail(error);
        // A session agy no longer has (deleted, other machine) must not brick
        // the thread: continue in a fresh session.
        console.warn('[Antigravity ACP] could not reopen the session; starting a new one:', error instanceof Error ? error.message : error);
        binding.commands = undefined;
        binding.usage = undefined;
      } finally {
        binding.replaying = false;
      }
      await step(Promise.resolve());
    }
    if (!providerSessionId) {
      sessionRecord = getRecord(await step(rpc.request('session/new', { cwd, mcpServers })));
      providerSessionId = getString(sessionRecord?.sessionId);
      if (!providerSessionId) {
        fail(new Error('Antigravity ACP did not return a sessionId.'));
      }
    }
    noteAntigravityAuthState('ready');
    return { proc, fullAccess, rpc, binding, imagePrompts, embeddedContext, providerSessionId, sessionRecord, stderrTail };
  }

  /** Session config as the (re)opened ACP session reports it. */
  private adoptSessionRecord(session: ActiveAntigravitySession, connection: AntigravityConnection): void {
    const record = connection.sessionRecord;
    session.model = undefined;
    session.thoughtLevel = undefined;
    session.thoughtLevelLabels = new Map();
    this.applyConfigOptions(session, record?.configOptions);
    // A reopened session is back on agy's default model.
    session.defaultModel = session.model;
    session.rejectedModel = undefined;
    session.modelRejection = undefined;
    session.rejectedMode = undefined;
    session.modeIds = sessionModeIds(record);
    session.currentMode = getString(getRecord(record?.modes)?.currentModeId) || undefined;
    noteAntigravitySessionModes(session.modeIds);
  }

  /** Binds a connection to its session: routing, exit handling, startup state. */
  private bindConnection(session: ActiveAntigravitySession, connection: AntigravityConnection): void {
    const { proc, binding } = connection;
    session.proc = proc;
    session.fullAccess = connection.fullAccess;
    session.rpc = connection.rpc;
    session.stderrTail = connection.stderrTail;
    session.imagePrompts = connection.imagePrompts;
    session.embeddedContext = connection.embeddedContext;
    session.dead = undefined;
    session.drained = undefined;
    binding.session = session;

    proc.on('exit', (code, signal) => {
      if (this.sessions.get(session.threadId) !== session || session.proc !== proc) return;
      // Not a stop (that removes the session first): agy exited on its own.
      // The next send reconnects and resumes rather than writing into a dead
      // pipe. The turn in progress is not failed yet: see below.
      session.dead = { code, signal };
      this.dismissPermissions(session.threadId);
    });
    // The exit can be reported before the last of agy's output is read, and
    // the host lets go of a session the moment its turn fails. So the turn
    // fails only after that output: a prompt's turn through its RPC (the
    // client waits the same way), a turn agy started by itself here.
    afterOutputEnds(proc, () => {
      if (this.sessions.get(session.threadId) !== session || session.proc !== proc || !session.dead) return;
      session.drained = true;
      this.clearHandover(session);
      // A turn the host was never told of ends without a word, its text kept.
      if (session.selfTurn?.announced) {
        this.endSelfTurn(session, this.describeTurnError(session, new Error('ACP process exited')));
      } else {
        this.closeSelfTurn(session);
      }
    });

    if (binding.commands) {
      this.emitAvailableCommands(session, binding.commands);
    }
    if (binding.usage) {
      this.emitTokenUsage(session, binding.usage);
    }
    binding.commands = undefined;
    binding.usage = undefined;
  }

  async startSession(input: ProviderSessionStartInput): Promise<ProviderSession> {
    // A newer start for the thread supersedes one still connecting.
    this.cancelPendingStart(input.threadId);
    const pending: PendingStart = { cancelled: false };
    this.starting.set(input.threadId, pending);
    const guard = (proc?: ChildProcessWithoutNullStreams) => {
      if (proc) pending.proc = proc;
      if (pending.cancelled) throw new Error('Antigravity session start was cancelled.');
    };

    let connection: AntigravityConnection;
    let active: ActiveAntigravitySession;
    try {
      const requestedMode = normalizeAntigravityPermissionMode(input.antigravityPermissionMode);
      const fullAccess = await this.wantsFullAccess(requestedMode);
      guard();
      connection = await this.connect(input.threadId, input.cwd, input.resumeSessionId, guard, fullAccess);
      // The mode asked for is one the catalog lists and this process does
      // not: it came up without reaching Google (see applyMode). One more
      // start, before anything is sent to it.
      const sessionMode = isAntigravityFullAccessMode(requestedMode) ? undefined : requestedMode;
      const retried = Boolean(
        sessionMode && !sessionModeIds(connection.sessionRecord).has(sessionMode) && antigravityCatalogOffersMode(sessionMode)
      );
      if (retried) {
        shutdownProcess(connection.proc);
        await exited(connection.proc, REOPEN_EXIT_WAIT_MS);
        guard();
        connection = await this.connect(input.threadId, input.cwd, input.resumeSessionId, guard, fullAccess);
      }
      active = {
        threadId: input.threadId,
        providerSessionId: connection.providerSessionId,
        status: 'running',
        cwd: input.cwd,
        modelLabels: new Map(),
        thoughtLevelLabels: new Map(),
        modeIds: new Set(),
        fullAccess: connection.fullAccess,
        ...(retried ? { reopenedForMode: sessionMode } : {}),
        requestedThoughtLevel: normalizeAntigravityThoughtLevel(input.antigravityThoughtLevel),
        requestedMode,
        imagePrompts: connection.imagePrompts,
        embeddedContext: connection.embeddedContext,
        proc: connection.proc,
        rpc: connection.rpc,
        stderrTail: connection.stderrTail,
        nextBlockIndex: 0,
        toolCalls: new Map(),
        finishedCalls: new Set(),
        turnChain: Promise.resolve(),
        queued: 0,
      };
      this.adoptSessionRecord(active, connection);
      try {
        await this.applyModel(active, input.model);
        await this.applyThoughtLevel(active, active.requestedThoughtLevel);
        await this.applyMode(active, active.requestedMode);
        guard();
      } catch (error) {
        shutdownProcess(connection.proc);
        throw error;
      }
    } finally {
      if (this.starting.get(input.threadId) === pending) this.starting.delete(input.threadId);
    }

    // Never orphan a predecessor for the same thread — it would leak its process.
    this.retireSession(input.threadId);
    this.sessions.set(input.threadId, active);
    this.emit({
      type: 'system_init',
      threadId: input.threadId,
      sessionId: active.providerSessionId,
      model: active.model,
    });
    this.bindConnection(active, connection);

    if (input.prompt || input.attachments?.length || input.embeddedResources?.length) {
      // Not awaited: the agent loop chains every later send off startSession,
      // so waiting out the first turn here would hold the next one back.
      void this.sendTurn({
        threadId: input.threadId,
        prompt: input.prompt,
        attachments: input.attachments,
        embeddedResources: input.embeddedResources,
        model: input.model,
        antigravityPermissionMode: active.requestedMode,
        antigravityThoughtLevel: active.requestedThoughtLevel,
      }).catch((error) => {
        this.emit({
          type: 'error',
          threadId: input.threadId,
          error: error instanceof Error ? error : new Error(String(error)),
        });
      });
    }

    return {
      threadId: input.threadId,
      provider: 'antigravity',
      providerSessionId: active.providerSessionId,
      status: 'running',
      model: active.model,
    };
  }

  /** Whether a turn in this mode runs in an agy started with its skip-permissions option. */
  private async wantsFullAccess(mode: string | undefined): Promise<boolean> {
    if (!isAntigravityFullAccessMode(mode)) return false;
    if (await antigravitySupportsFullAccess()) return true;
    // An agy without the option is started as it is, and asks as it always did.
    console.warn('[Antigravity ACP] this agy has no skip-permissions option; Full Access is not applied.');
    return false;
  }

  /**
   * Starts agy again and reopens the same session in it: for Full Access
   * turned on or off, which is a choice made when agy is started, or to look
   * for a mode the running process does not list. Only ever between turns.
   * The process that is replaced takes the commands it still had running
   * with it, as a stop does.
   */
  private async reopen(session: ActiveAntigravitySession, fullAccess: boolean): Promise<void> {
    const previous = session.proc;
    if (!hasExited(previous)) {
      this.dismissPermissions(session.threadId);
      shutdownProcess(previous);
      await exited(previous, REOPEN_EXIT_WAIT_MS);
    }
    if (this.sessions.get(session.threadId) !== session) throw new Error('Antigravity session was stopped.');
    // Whatever becomes of the new process, the old one is not written to again.
    session.dead ??= { code: previous.exitCode, signal: previous.signalCode };
    await this.reconnect(session, fullAccess);
  }

  /** agy exited between turns: reopen the same session in a fresh process. */
  private async reconnect(session: ActiveAntigravitySession, fullAccess = session.fullAccess): Promise<void> {
    const owned = (proc?: ChildProcessWithoutNullStreams) => {
      if (proc) session.connectingProc = proc;
      if (this.sessions.get(session.threadId) !== session) throw new Error('Antigravity session was stopped.');
    };
    let connection: AntigravityConnection;
    try {
      connection = await this.connect(session.threadId, session.cwd, session.providerSessionId, owned, fullAccess);
    } finally {
      session.connectingProc = undefined;
    }
    const replaced = connection.providerSessionId !== session.providerSessionId;
    session.providerSessionId = connection.providerSessionId;
    this.adoptSessionRecord(session, connection);
    // agy no longer had the session and a fresh one replaced it: announce it,
    // since system_init is what stores the id the next cold start resumes.
    if (replaced) {
      this.emit({
        type: 'system_init',
        threadId: session.threadId,
        sessionId: session.providerSessionId,
        model: session.model,
      });
    }
    // Calls of the process that is gone will never report back, nor be repeated.
    session.toolCalls.clear();
    session.finishedCalls.clear();
    this.bindConnection(session, connection);
  }

  /**
   * The host is about to send a prompt. A turn agy started by itself stops
   * counting toward its own end here: what it wrote so far is committed, so
   * it stands above the prompt, and no result of its own can land on the
   * turn the prompt starts. It goes on being followed, as does work agy
   * begins from here on (which the host is not told of), and the prompt's
   * turn takes it all in.
   */
  yieldToPrompt(threadId: string): void {
    const session = this.sessions.get(threadId);
    if (!session || session.stopping) return;
    const selfTurn = session.selfTurn;
    if (selfTurn) {
      clearTimeout(selfTurn.timer);
      selfTurn.timer = undefined;
      selfTurn.held = true;
      this.finalizeStreaming(session);
    }
    this.clearHandover(session);
    const timer = setTimeout(() => this.releaseHandover(session), this.promptHandoverMs);
    timer.unref?.();
    session.handover = { timer };
  }

  /**
   * The prompt the host announced will not be sent (its checks failed).
   * True when agy is at work by itself: the task then goes on running.
   */
  promptWithdrawn(threadId: string): boolean {
    const session = this.sessions.get(threadId);
    return session ? this.releaseHandover(session) : false;
  }

  /**
   * The announced prompt did not come. A turn that was waiting for it is a
   * turn agy started by itself again: the host is told of it if it was not,
   * and it gets the deadline its state calls for, so it ends as any such
   * turn does, with its words committed, its calls settled and a result
   * that sets the task's status. True when there is such a turn.
   */
  private releaseHandover(session: ActiveAntigravitySession): boolean {
    if (this.sessions.get(session.threadId) !== session || !session.handover) return false;
    this.clearHandover(session);
    const selfTurn = session.selfTurn;
    if (!selfTurn?.held) return false;
    selfTurn.held = false;
    if (!selfTurn.announced) this.announceSelfTurn(session, selfTurn);
    this.armSelfTurnDeadline(session, selfTurn);
    return true;
  }

  private clearHandover(session: ActiveAntigravitySession): void {
    clearTimeout(session.handover?.timer);
    session.handover = undefined;
  }

  async sendTurn(input: ProviderSendTurnInput): Promise<void> {
    const session = this.sessions.get(input.threadId);
    if (!session) {
      throw new Error(`No Antigravity session found for thread "${input.threadId}"`);
    }

    // agy takes one prompt at a time: a send during a turn waits its turn.
    const previous = session.turnChain;
    let release!: () => void;
    session.turnChain = new Promise<void>((resolve) => {
      release = resolve;
    });
    session.queued += 1;
    let dequeued = false;
    try {
      await previous;
      session.queued -= 1;
      dequeued = true;
      // A stop/dispose ends the process, which rejects this turn's RPC — that
      // stale rejection must not land in whatever session now owns the thread.
      if (this.sessions.get(input.threadId) !== session || session.stopping) return;
      await this.runTurn(session, input);
    } finally {
      if (!dequeued) session.queued -= 1;
      release();
    }
  }

  private async runTurn(session: ActiveAntigravitySession, input: ProviderSendTurnInput): Promise<void> {
    let resolveDone!: () => void;
    const turn: AntigravityTurn = {
      startedAt: Date.now(),
      promptSent: false,
      refused: false,
      usage: null,
      textTail: '',
      done: new Promise<void>((resolve) => {
        resolveDone = resolve;
      }),
      resolveDone: () => resolveDone(),
    };
    session.turn = turn;
    session.status = 'running';
    this.clearHandover(session);
    // A prompt sent while agy was working by itself takes that work over:
    // what it wrote is committed, and this turn's result ends both.
    this.dropSelfTurn(session);
    this.finalizeStreaming(session);
    this.settleOpenToolCalls(session);
    this.releaseFinishedCalls(session);
    this.emit({ type: 'status_change', threadId: session.threadId, status: 'running' });

    try {
      // Full Access first: it decides which agy process the turn runs in, and
      // no prompt goes to a process started the other way.
      const mode = normalizeAntigravityPermissionMode(input.antigravityPermissionMode) ?? session.requestedMode;
      const fullAccess = await this.wantsFullAccess(mode);
      if (session.dead || fullAccess !== session.fullAccess) await this.reopen(session, fullAccess);
      await this.applyModel(session, input.model);
      await this.applyThoughtLevel(session, input.antigravityThoughtLevel);
      await this.applyMode(session, input.antigravityPermissionMode);
      // No prompt goes to a session that has no model to run it with.
      this.requireModel(session);
      const pending = session.rpc.request('session/prompt', {
        sessionId: session.providerSessionId,
        prompt: buildPromptBlocks(
          input.prompt,
          input.attachments,
          session.imagePrompts,
          input.embeddedResources,
          session.embeddedContext
        ),
      });
      turn.promptSent = true;
      const promptResult = getRecord(await pending);
      turn.usage = parseAntigravityUsage(promptResult?.usage);
      if (getString(promptResult?.stopReason) === 'refusal') turn.refused = true;
      // agy ends such a turn as an answered one. It ran no model (no tokens),
      // so the note is its own and the turn did not happen. The prompt is not
      // sent again: the person decides that.
      if (!turn.usage && NO_PLAN_MODEL_NOTE.test(turn.textTail)) {
        turn.error = new Error(`Antigravity did not run this message: it had no model for it. ${NO_MODEL_HINT}`);
        this.retireProcess(session);
      }
    } catch (error) {
      if (error instanceof AntigravityPromptNotSent) {
        turn.error = error;
        this.retireProcess(session);
      } else {
        turn.error = this.describeTurnError(session, error);
        // An agy that asked for sign-in goes on asking for as long as it runs.
        if (isAntigravityAuthError(error)) this.retireProcess(session);
      }
    }

    // Retired, or a stop is collecting this turn's usage: report nothing.
    if (this.sessions.get(session.threadId) !== session || session.stopping) {
      turn.resolveDone();
      return;
    }
    this.finalizeStreaming(session);
    this.endTurn(session, turn);
  }

  /**
   * Throws unless the session is on a model agy named or accepted. An agy
   * that came up without reaching Google lists none and takes none, and a
   * prompt sent to it comes back as a note about a missing model, in a turn
   * that looks answered.
   */
  private requireModel(session: ActiveAntigravitySession): void {
    if (session.model) return;
    const refused = session.rejectedModel
      ? `Antigravity did not take the model "${session.rejectedModel}"${session.modelRejection ? ` (${session.modelRejection})` : ''} and listed no other`
      : 'Antigravity listed no models';
    throw new AntigravityPromptNotSent(`${refused}, so nothing was sent. ${NO_MODEL_HINT}`);
  }

  /**
   * This agy process gets no further prompt: what it could not do when it
   * started (reach Google, renew the sign-in) it goes on not doing. The next
   * turn opens the session in a new one, as after an exit.
   */
  private retireProcess(session: ActiveAntigravitySession): void {
    const proc = session.proc;
    if (hasExited(proc)) return;
    this.dismissPermissions(session.threadId);
    shutdownProcess(proc);
    session.dead ??= { code: proc.exitCode, signal: proc.signalCode };
  }

  /** A turn's failure in words a person can act on. */
  private describeTurnError(session: ActiveAntigravitySession, error: unknown): Error {
    if (isAntigravityAuthError(error)) {
      // Not a sign-out Aegis can vouch for (see noteAntigravityAuthRequired).
      noteAntigravityAuthRequired(error instanceof Error ? error.message : null);
      return authProblemError(null);
    }
    if (session.dead) {
      const how = session.dead.signal ? `signal ${session.dead.signal}` : `code ${session.dead.code ?? 'unknown'}`;
      const tail = session.stderrTail.slice(-3).join(' ');
      return new Error(`Antigravity (agy acp) exited during the turn (${how}).${tail ? ` ${tail}` : ''}`, { cause: error });
    }
    if (error instanceof AcpJsonRpcError) {
      return new Error(`Antigravity: ${error.rpcMessage}`, { cause: error });
    }
    return error instanceof Error ? error : new Error(String(error));
  }

  /** Adds the turn to the session's batch and reports the batch if nothing else belongs to it. */
  private endTurn(session: ActiveAntigravitySession, turn: AntigravityTurn): void {
    session.turn = undefined;
    session.widgetDrafts?.reset();
    this.settleOpenToolCalls(session);
    this.releaseFinishedCalls(session);
    const batch = session.carry ?? { startedAt: turn.startedAt, refused: false, usage: null, cost: emptyCostDetails() };
    batch.usage = addUsage(batch.usage, turn.usage);
    if (turn.usage) {
      addAgentCost(batch.cost, 'antigravity', session.model || '', usageFields(turn.usage), undefined, turn.startedAt, false);
    }
    batch.refused ||= turn.refused;
    batch.error ??= turn.error;
    session.carry = batch;
    turn.resolveDone();
    this.finishBatchIfIdle(session);
  }

  /**
   * Reports the batch once no turn runs and none is queued. Synchronous from
   * that check to the result, so a send cannot slip in between.
   */
  private finishBatchIfIdle(session: ActiveAntigravitySession): void {
    const batch = session.carry;
    if (!batch || session.turn || session.queued > 0) return;
    if (this.sessions.get(session.threadId) !== session) return;
    session.carry = undefined;
    const { startedAt, refused, error, usage, cost } = batch;
    session.status = error ? 'error' : 'completed';
    this.emit({
      type: 'message',
      threadId: session.threadId,
      message: {
        type: 'result',
        subtype: error || refused ? 'error' : 'success',
        duration_ms: Date.now() - startedAt,
        // agy reports tokens only; estimate API-equivalent cost from verified public list prices.
        ...costFields(cost),
        usage: usageFields(usage),
        ...this.modelFields(session),
      },
    });
    if (error) {
      this.emit({ type: 'error', threadId: session.threadId, error });
    } else {
      this.emit({ type: 'status_change', threadId: session.threadId, status: 'completed' });
    }
  }

  /** The model and thinking level a turn ran at, under agy's ids and names. */
  private modelFields(session: ActiveAntigravitySession) {
    const modelLabel = session.model ? session.modelLabels.get(session.model) : undefined;
    const thoughtLevelLabel = session.thoughtLevel ? session.thoughtLevelLabels.get(session.thoughtLevel) : undefined;
    return {
      model: session.model,
      ...(modelLabel ? { modelLabel } : {}),
      ...(session.thoughtLevel ? { thoughtLevel: session.thoughtLevel, ...(thoughtLevelLabel ? { thoughtLevelLabel } : {}) } : {}),
    };
  }

  /**
   * Cancels the running turn the ACP way, gives agy a moment to answer the
   * cancelled prompt (its response carries what the turn used), then closes
   * the session's process. The next message reopens the session.
   */
  async stopSession(threadId: string): Promise<void> {
    this.cancelPendingStart(threadId);
    const session = this.sessions.get(threadId);
    if (!session) return;
    session.status = 'stopped';
    session.stopping = true;
    const running = session.turn;
    // session/cancel ends a prompt turn, or the work agy took up by itself;
    // with neither there is nothing to end.
    if ((running?.promptSent || session.selfTurn) && !session.dead) {
      try {
        session.rpc.notify('session/cancel', { sessionId: session.providerSessionId });
      } catch {
        // ignore shutdown cancellation errors
      }
    }
    this.dropSelfTurn(session);
    this.clearHandover(session);
    // ACP: a cancelled turn's pending approvals are answered `cancelled`.
    this.dismissPermissions(threadId);
    if (running?.promptSent && !session.dead && this.stopGraceMs > 0) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        running.done,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, this.stopGraceMs);
        }),
      ]);
      clearTimeout(timer);
    }
    if (this.sessions.get(threadId) === session) this.retireSession(threadId);
  }

  disposeSession(threadId: string): boolean {
    const cancelled = this.cancelPendingStart(threadId);
    return this.retireSession(threadId) || cancelled;
  }

  /** A start still connecting: mark it cancelled and end what it spawned. */
  private cancelPendingStart(threadId: string): boolean {
    const pending = this.starting.get(threadId);
    if (!pending) return false;
    this.starting.delete(threadId);
    pending.cancelled = true;
    if (pending.proc) shutdownProcess(pending.proc);
    return true;
  }

  /**
   * A stop retires the session after the runner stopped forwarding events, so
   * the usage the stopped batch already incurred (its completed turns and
   * what the cancelled turn reported) goes out as a process-wide usage_record,
   * not a turn result. The host persists it at once.
   */
  private reportUnreportedUsage(
    session: ActiveAntigravitySession,
    usage: AntigravityTurnUsage,
    cost: ProviderCostDetails,
    startedAt: number
  ): void {
    this.emit({
      type: 'usage_unreported',
      threadId: session.threadId,
      provider: 'antigravity',
      message: {
        type: 'usage_record',
        uuid: `antigravity-usage:${session.threadId}:${uuidv4()}`,
        duration_ms: Math.max(0, Date.now() - startedAt),
        ...costFields(cost),
        usage: usageFields(usage),
        model: session.model,
      },
    });
  }

  /** Tears down the thread's registered session, if any. */
  private retireSession(threadId: string): boolean {
    const session = this.sessions.get(threadId);
    if (!session) {
      return false;
    }
    try {
      this.dismissPermissions(threadId);
      const running = session.turn;
      const unreported = addUsage(session.carry?.usage ?? null, running?.usage ?? null);
      if (unreported) {
        const cost = session.carry ? { ...session.carry.cost } : emptyCostDetails();
        if (running?.usage) {
          addAgentCost(cost, 'antigravity', session.model || '', usageFields(running.usage), undefined, running.startedAt, false);
        }
        this.reportUnreportedUsage(session, unreported, cost, session.carry?.startedAt ?? running?.startedAt ?? Date.now());
      }
      session.carry = undefined;
      // Map entry first: the exit handler is identity-guarded, so the exit
      // that follows emits nothing.
      this.sessions.delete(threadId);
      session.widgetDrafts?.reset();
      running?.resolveDone();
      const workingAlone = Boolean(session.selfTurn);
      this.dropSelfTurn(session);
      this.clearHandover(session);
      if (!session.dead) {
        // A turn still running is cancelled before the input closes.
        if ((running?.promptSent || workingAlone) && !session.stopping) {
          try {
            session.rpc.notify('session/cancel', { sessionId: session.providerSessionId });
          } catch {
            // the process may already be gone
          }
        }
        shutdownProcess(session.proc);
      }
      if (session.connectingProc) shutdownProcess(session.connectingProc);
    } catch (error) {
      console.warn('[AntigravityAcpAdapter] session teardown failed:', error);
    }
    return true;
  }

  async stopAll(): Promise<void> {
    for (const threadId of Array.from(this.starting.keys())) this.cancelPendingStart(threadId);
    await Promise.all(Array.from(this.sessions.keys()).map((threadId) => this.stopSession(threadId)));
  }

  listSessions(): ProviderSession[] {
    return Array.from(this.sessions.values()).map((session) => ({
      threadId: session.threadId,
      provider: 'antigravity',
      providerSessionId: session.providerSessionId,
      status: session.status,
      model: session.model,
    }));
  }

  hasSession(threadId: string): boolean {
    return this.sessions.has(threadId);
  }

  async respondToRequest(threadId: string, requestId: string, decision: PermissionResult): Promise<void> {
    const pending = this.pendingPermissions.get(requestId);
    if (!pending || pending.threadId !== threadId) {
      return;
    }
    this.pendingPermissions.delete(requestId);
    if (pending.kind === 'elicitation') {
      const answers = getRecord(decision.updatedInput?.answers);
      pending.rpc.respond(
        pending.request.id,
        decision.behavior === 'allow' && answers
          ? {
              action: 'accept',
              content: buildAntigravityElicitationContent(
                pending.elicitation,
                Object.fromEntries(Object.entries(answers).map(([key, value]) => [key, getString(value)])),
                decision.questionAnswers
              ),
            }
          : { action: 'decline' }
      );
      return;
    }
    const optionId = this.resolveOptionId(decision, pending.options);
    pending.rpc.respond(pending.request.id, {
      outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' },
    });
  }

  /** agy's skills reach the composer through its ACP command feed. */
  async listSkills(_input: ProviderListSkillsInput): Promise<ProviderListSkillsResult> {
    return { skills: [], source: 'antigravity-acp', cached: false };
  }

  getComposerCapabilities(): ProviderComposerCapabilities {
    return {
      provider: 'antigravity',
      supportsSkillMentions: false,
      supportsSkillDiscovery: false,
      // agy pushes available_commands_update (builtins + skills) after session/new.
      supportsNativeSlashCommandDiscovery: true,
      supportsPluginMentions: false,
      supportsPluginDiscovery: false,
      supportsRuntimeModelList: false,
    };
  }

  // ── Session config ───────────────────────────────────────────────────────

  private async setConfigOption(session: ActiveAntigravitySession, configId: string, value: string): Promise<void> {
    const result = getRecord(
      await session.rpc.request('session/set_config_option', {
        sessionId: session.providerSessionId,
        configId,
        value,
      })
    );
    this.applyConfigOptions(session, result?.configOptions);
  }

  private applyConfigOptions(session: ActiveAntigravitySession, configOptions: unknown): void {
    if (getArray(configOptions).length === 0) return;
    const modelOption = findConfigOption(configOptions, 'model');
    if (modelOption) {
      session.model = getString(modelOption.currentValue) || session.model;
      const labels = optionLabels(modelOption);
      if (labels.size > 0) session.modelLabels = labels;
    }
    // A model switch resets the level to that model's own default, and a
    // model without thinking control has no such option at all.
    const levelOption = findConfigOption(configOptions, 'thought_level');
    session.thoughtLevel = getString(levelOption?.currentValue) || undefined;
    session.thoughtLevelLabels = optionLabels(levelOption);
  }

  private async applyModel(session: ActiveAntigravitySession, model: string | undefined): Promise<void> {
    // An empty request means Default: the model the session opened on.
    const requested = model?.trim() || session.defaultModel;
    if (!requested || requested === session.model || requested === session.rejectedModel) {
      return;
    }
    if (session.modelLabels.size > 0 && !session.modelLabels.has(requested)) {
      session.rejectedModel = requested;
      session.modelRejection = undefined;
      console.warn(`[Antigravity ACP] model "${requested}" is not offered by this session; keeping ${session.model}.`);
      return;
    }
    try {
      await this.setConfigOption(session, 'model', requested);
      session.model ||= requested;
      session.rejectedModel = undefined;
      session.modelRejection = undefined;
    } catch (error) {
      if (!(error instanceof AcpJsonRpcError)) throw error;
      // A model agy lists but will not take, or one the account lost.
      session.rejectedModel = requested;
      session.modelRejection = error.rpcMessage;
      console.warn('[Antigravity ACP] could not switch model:', error.rpcMessage);
    }
  }

  /**
   * Runs after applyModel: a model switch resets the level, so the composer's
   * choice is applied again whenever the model offers it. A level the current
   * model does not offer is left to the model's own default.
   */
  private async applyThoughtLevel(session: ActiveAntigravitySession, level: string | undefined): Promise<void> {
    const requested = normalizeAntigravityThoughtLevel(level) ?? session.requestedThoughtLevel;
    session.requestedThoughtLevel = requested;
    if (!requested || requested === session.thoughtLevel || !session.thoughtLevelLabels.has(requested)) {
      return;
    }
    try {
      await this.setConfigOption(session, 'thought_level', requested);
    } catch (error) {
      if (!(error instanceof AcpJsonRpcError)) throw error;
      console.warn('[Antigravity ACP] could not set the thinking level:', error.rpcMessage);
    }
  }

  /**
   * Reconciled before every turn, even when the picker value is unchanged:
   * agy can change mode on its own (`/plan`, an approved plan).
   */
  private async applyMode(session: ActiveAntigravitySession, mode: string | undefined): Promise<void> {
    const chosen = normalizeAntigravityPermissionMode(mode) ?? session.requestedMode;
    session.requestedMode = chosen;
    // Full Access is how agy was started, not a mode of the session: the
    // session itself runs in the mode sessions start in (and so leaves Plan).
    const requested = isAntigravityFullAccessMode(chosen) ? ANTIGRAVITY_DEFAULT_MODE : chosen;
    if (!requested || requested === session.currentMode || requested === session.rejectedMode) {
      return;
    }
    // A mode the catalog lists and this process does not: the process came up
    // without reaching Google (see the header). A new one is tried, once.
    if (
      !session.modeIds.has(requested) &&
      session.reopenedForMode !== requested &&
      antigravityCatalogOffersMode(requested) &&
      this.sessions.get(session.threadId) === session
    ) {
      session.reopenedForMode = requested;
      await this.reopen(session, session.fullAccess);
      if (requested === session.currentMode) return;
    }
    // Only a mode agy offers for this session; anything else keeps its own.
    if (!session.modeIds.has(requested)) {
      session.rejectedMode = requested;
      console.warn(`[Antigravity ACP] mode "${requested}" is not offered by this session; keeping ${session.currentMode}.`);
      return;
    }
    session.settingMode = true;
    try {
      await session.rpc.request('session/set_mode', {
        sessionId: session.providerSessionId,
        modeId: requested,
      });
      session.currentMode = requested;
      session.rejectedMode = undefined;
    } catch (error) {
      if (!(error instanceof AcpJsonRpcError)) throw error;
      session.rejectedMode = requested;
      console.warn('[Antigravity ACP] could not set the mode:', error.rpcMessage);
    } finally {
      session.settingMode = false;
    }
  }

  // ── ACP routing ──────────────────────────────────────────────────────────

  private handleNotification(binding: SessionBinding, method: string, params?: Record<string, unknown>): void {
    if (method !== 'session/update' || binding.replaying) {
      return;
    }
    const update = getRecord(params?.update) as AntigravitySessionUpdate | null;
    if (!update) return;

    const session = binding.session;
    if (!session || this.sessions.get(session.threadId) !== session) {
      if (session) return;
      // Pre-bind: startup state.
      if (update.sessionUpdate === 'available_commands_update') binding.commands = update;
      else if (update.sessionUpdate === 'usage_update') binding.usage = update;
      return;
    }
    // A process the session has moved on from has nothing more to say to it;
    // nor has one that exited, once its output was read to the end. Until
    // then the turn in progress is still open and takes what is read.
    if (session.proc !== binding.proc || (session.dead && session.drained)) return;
    this.handleSessionUpdate(session, update);
  }

  private handleRequest(binding: SessionBinding, rpc: AcpJsonRpcClient, request: AcpJsonRpcIncomingRequest): void {
    const session = binding.session;
    const live = Boolean(
      session &&
        this.sessions.get(session.threadId) === session &&
        !session.stopping &&
        !session.dead &&
        session.proc === binding.proc
    );
    if (request.method === 'session/request_permission') {
      if (live && session) this.handlePermissionRequest(session, rpc, request);
      else rpc.respond(request.id, { outcome: { outcome: 'cancelled' } });
      return;
    }
    if (request.method === 'elicitation/create') {
      if (live && session) this.handleElicitation(session, rpc, request);
      else rpc.respond(request.id, { action: 'cancel' });
      return;
    }
    // fs/* and terminal/* are not advertised, so agy should never ask.
    rpc.respond(request.id, undefined, {
      code: -32601,
      message: `Unsupported Antigravity ACP reverse request: ${request.method}`,
    });
  }

  private handlePermissionRequest(
    session: ActiveAntigravitySession,
    rpc: AcpJsonRpcClient,
    request: AcpJsonRpcIncomingRequest
  ): void {
    const params = getRecord(request.params);
    const toolCall = unwrapAegisMcpCall(getRecord(params?.toolCall) || {});
    const options = getArray(params?.options)
      .map((option): AcpPermissionOption | null => {
        const record = getRecord(option);
        const optionId = getString(record?.optionId);
        if (!optionId) return null;
        return {
          optionId,
          name: getString(record?.name) || optionId,
          kind: getString(record?.kind) || undefined,
          description: getString(record?.description) || undefined,
        };
      })
      .filter((option): option is AcpPermissionOption => Boolean(option));
    // The request repeats the tool call it gates, with the edit's diff.
    const known = session.toolCalls.get(getString(toolCall.toolCallId));
    const { name: toolName, input } = mergeToolCall(known, toolCall);
    // Aegis's own in-app Design Canvas tools (`aegis-design`) only read or
    // update this session's versioned canvas store (never workspace files or
    // commands), matching Claude's runner where design tools need no card.
    const canvasTool = designToolNameOf(toolName) || designToolNameOf(toolCall.name) || designToolNameOf(toolCall.title);
    // Looking at the person's pages changes nothing either. Changing one asks.
    const readsPages = isPageReadTool(toolName) || isPageReadTool(toolCall.name) || isPageReadTool(toolCall.title);
    const isMainBotTool = isMainBotSession(session.threadId) && (isMainBotToolName(toolName) || isMainBotToolName(toolCall.name) || isMainBotToolName(toolCall.title));
    if ((canvasTool && ACP_DESIGN_MCP_TOOLS.has(canvasTool)) || readsPages || isMainBotTool) {
      const allowOptionId = this.resolveOptionId({ behavior: 'allow', updatedInput: {} }, options);
      if (allowOptionId) {
        rpc.respond(request.id, { outcome: { outcome: 'selected', optionId: allowOptionId } });
        return;
      }
    }
    const command = toolName === 'Bash' ? getString(input.command) : '';
    const title = getString(toolCall.title) || known?.title || command || 'Antigravity permission request';
    const requestId = `antigravity-permission:${session.threadId}:${request.id}`;
    this.pendingPermissions.set(requestId, { kind: 'permission', threadId: session.threadId, rpc, request, options });
    const permission: AcpPermissionInput = {
      kind: 'acp-permission',
      provider: 'antigravity',
      question: command || title,
      title,
      toolName,
      options,
      // The request's own diff holds the whole file twice: the card gets the changed lines.
      toolCall: { ...toolCall, content: trimDiffContent(toolCall.content), title, rawInput: input },
    };
    this.emit({
      type: 'permission_request',
      threadId: session.threadId,
      requestId,
      toolName,
      input: permission,
    });
  }

  private handleElicitation(
    session: ActiveAntigravitySession,
    rpc: AcpJsonRpcClient,
    request: AcpJsonRpcIncomingRequest
  ): void {
    const elicitation = parseAntigravityElicitation(request.params);
    if (!elicitation) {
      rpc.respond(request.id, { action: 'decline' });
      return;
    }
    const requestId = `antigravity-elicitation:${session.threadId}:${request.id}`;
    this.pendingPermissions.set(requestId, { kind: 'elicitation', threadId: session.threadId, rpc, request, elicitation });
    const questions: AskUserQuestionInput['questions'] = elicitation.questions.map((question) => ({
      question: question.question,
      ...(question.header ? { header: question.header } : {}),
      options: question.options.map((option) => ({
        label: option.label,
        ...(option.description ? { description: option.description } : {}),
      })),
      ...(question.multiSelect ? { multiSelect: true } : {}),
    }));
    this.emit({
      type: 'permission_request',
      threadId: session.threadId,
      requestId,
      toolName: 'AskUserQuestion',
      input: { questions } satisfies AskUserQuestionInput,
    });
  }

  private dismissPermissions(threadId: string): void {
    for (const [requestId, pending] of this.pendingPermissions) {
      if (pending.threadId !== threadId) continue;
      this.pendingPermissions.delete(requestId);
      this.emit({ type: 'permission_dismissed', threadId, requestId });
      try {
        pending.rpc.respond(
          pending.request.id,
          pending.kind === 'elicitation' ? { action: 'cancel' } : { outcome: { outcome: 'cancelled' } }
        );
      } catch {
        // The process may already be gone.
      }
    }
  }

  private resolveOptionId(decision: PermissionResult, options: AcpPermissionOption[]): string | null {
    const explicit = decision.updatedInput?.optionId;
    if (typeof explicit === 'string' && options.some((option) => option.optionId === explicit)) {
      return explicit;
    }
    const isReject = (option: AcpPermissionOption) => /reject|deny/.test(`${option.kind || ''} ${option.optionId}`.toLowerCase());
    if (decision.behavior === 'allow') {
      return (
        options.find((option) => option.kind === 'allow_once')?.optionId ||
        options.find((option) => !isReject(option))?.optionId ||
        null
      );
    }
    // A plain decline answers once: a persistent reject is only ever an
    // explicit pick, and without a one-time reject the request is cancelled.
    // A kind decides; words inside an id count only for untyped options.
    return (
      options.find((option) => option.kind === 'reject_once')?.optionId ||
      options.find((option) => !option.kind && /reject|deny/.test(option.optionId.toLowerCase()) && !option.optionId.toLowerCase().includes('always'))?.optionId ||
      null
    );
  }

  // ── Session updates ──────────────────────────────────────────────────────

  private handleSessionUpdate(session: ActiveAntigravitySession, received: AntigravitySessionUpdate): void {
    const update = unwrapAegisMcpCall(received);
    const kind = update.sessionUpdate;
    // Read before the update is applied: whether this is a call not seen before.
    const callId = getString(update.toolCallId);
    const newCall = kind === 'tool_call' && !session.toolCalls.has(callId) && !session.finishedCalls.has(callId);
    // A process that has exited starts nothing new with the last of its
    // output. With no turn open, only the outcome of a call an earlier turn
    // settled with a stand-in still counts.
    if (session.dead && !session.turn && !session.selfTurn) {
      if (kind === 'tool_call_update' && session.toolCalls.has(callId)) this.handleToolCallUpdate(session, update);
      return;
    }
    if (!session.turn && !session.selfTurn && !session.stopping && this.startsWork(update, newCall)) {
      this.openSelfTurn(session);
    }
    this.routeSessionUpdate(session, update);
    if (session.selfTurn) this.paceSelfTurn(session, update, newCall);
  }

  // ── Turns agy starts by itself ───────────────────────────────────────────

  /** Whether an update is agy at work: text, a thought, or a call not seen before. */
  private startsWork(update: AntigravitySessionUpdate, newCall: boolean): boolean {
    switch (update.sessionUpdate) {
      case 'agent_message_chunk':
      case 'agent_thought_chunk':
        return extractTextContent(update.content) !== '';
      case 'tool_call':
        return newCall;
      default:
        return false;
    }
  }

  /**
   * agy took up work with no prompt running (a background command finished,
   * say). To the host it is a turn like any other: it opens with an init
   * marked `selfStarted`, which sets the session running and gives the work
   * its own place in the transcript, and it ends with a result.
   */
  private openSelfTurn(session: ActiveAntigravitySession): void {
    const selfTurn: SelfStartedTurn = {
      startedAt: Date.now(),
      stepEnded: false,
      waitingFor: new Set(),
      held: Boolean(session.handover),
      announced: false,
    };
    session.selfTurn = selfTurn;
    // With a prompt announced the host hears of this turn only if the prompt never comes.
    if (!selfTurn.held) this.announceSelfTurn(session, selfTurn);
  }

  private announceSelfTurn(session: ActiveAntigravitySession, selfTurn: SelfStartedTurn): void {
    selfTurn.announced = true;
    session.status = 'running';
    this.emit({ type: 'status_change', threadId: session.threadId, status: 'running' });
    this.emit({
      type: 'message',
      threadId: session.threadId,
      message: {
        type: 'system',
        subtype: 'init',
        session_id: session.providerSessionId,
        model: session.model || '',
        permissionMode: '',
        cwd: session.cwd,
        tools: [],
        selfStarted: true,
      },
    });
  }

  /**
   * Follows where the turn stands and sets the deadline that ends it if agy
   * says nothing more. The turn is in one of three places:
   * - a model step has ended and nothing followed: a tool call comes at once
   *   or the turn is over (the short wait);
   * - the model waits for calls its step made: no deadline, they take as long
   *   as they take, approval included;
   * - otherwise the model is expected to speak: a long silence ends the turn.
   * The deadline is worked out from that state, not from the last update:
   * one call finishing says nothing while another the model waits for runs,
   * and an update that changes nothing (a new title, a call of an earlier
   * step reporting back) leaves the deadline as it is.
   *
   * Only two things end the wait for a call: the call's own outcome, and the
   * end of a model step, which shows the model went on without it (a command
   * sent to the background). Text or a thought does not: agy may speak while
   * a call still waits for approval, and a turn ended then would report done
   * with the approval still open.
   */
  private paceSelfTurn(session: ActiveAntigravitySession, update: AntigravitySessionUpdate, newCall: boolean): void {
    const selfTurn = session.selfTurn;
    if (!selfTurn) return;
    switch (update.sessionUpdate) {
      case 'usage_update':
        // The step is over. Calls still open went on without the model (a
        // command sent to the background): it no longer waits for them.
        selfTurn.stepEnded = true;
        selfTurn.waitingFor.clear();
        break;
      case 'agent_message_chunk':
      case 'agent_thought_chunk':
        if (!extractTextContent(update.content)) return;
        selfTurn.stepEnded = false;
        break;
      case 'tool_call':
      case 'tool_call_update': {
        const id = getString(update.toolCallId);
        const status = getString(update.status);
        const finished = status === 'completed' || status === 'failed';
        if (newCall) {
          selfTurn.stepEnded = false;
          if (!finished) selfTurn.waitingFor.add(id);
        } else if (!finished || !selfTurn.waitingFor.delete(id)) {
          return;
        }
        break;
      }
      default:
        // Commands, modes, titles and plans say nothing about the turn.
        return;
    }
    this.armSelfTurnDeadline(session, selfTurn);
  }

  private armSelfTurnDeadline(session: ActiveAntigravitySession, selfTurn: SelfStartedTurn): void {
    clearTimeout(selfTurn.timer);
    selfTurn.timer = undefined;
    // A turn the host was not told of ends with the prompt, or when that is given up.
    if (selfTurn.held) return;
    if (!selfTurn.stepEnded && selfTurn.waitingFor.size > 0) return;
    selfTurn.timer = setTimeout(
      () => {
        if (this.sessions.get(session.threadId) === session && session.selfTurn === selfTurn) this.endSelfTurn(session);
      },
      selfTurn.stepEnded ? this.selfTurnSettleMs : this.selfTurnIdleMs
    );
    selfTurn.timer.unref?.();
  }

  /** Commits what the turn wrote and settles its calls, without reporting an end. */
  private closeSelfTurn(session: ActiveAntigravitySession): boolean {
    const selfTurn = session.selfTurn;
    if (!selfTurn) return false;
    this.dropSelfTurn(session);
    session.widgetDrafts?.reset();
    this.finalizeStreaming(session);
    this.settleOpenToolCalls(session);
    this.releaseFinishedCalls(session);
    return true;
  }

  /** Ends the turn agy started by itself: its last words, then its result. */
  private endSelfTurn(session: ActiveAntigravitySession, error?: Error): void {
    const startedAt = session.selfTurn?.startedAt;
    if (!this.closeSelfTurn(session) || startedAt === undefined) return;
    session.status = error ? 'error' : 'completed';
    this.emit({
      type: 'message',
      threadId: session.threadId,
      message: {
        type: 'result',
        subtype: error ? 'error' : 'success',
        duration_ms: Date.now() - startedAt,
        // No prompt response reports what such a turn used.
        ...costFields(emptyCostDetails()),
        usage: usageFields(null),
        ...this.modelFields(session),
      },
    });
    if (error) {
      this.emit({ type: 'error', threadId: session.threadId, error });
    } else {
      this.emit({ type: 'status_change', threadId: session.threadId, status: 'completed' });
    }
  }

  private dropSelfTurn(session: ActiveAntigravitySession): void {
    clearTimeout(session.selfTurn?.timer);
    session.selfTurn = undefined;
  }

  private routeSessionUpdate(session: ActiveAntigravitySession, update: AntigravitySessionUpdate): void {
    switch (update.sessionUpdate) {
      case 'agent_message_chunk': {
        const text = extractTextContent(update.content);
        if (session.turn) session.turn.textTail = (session.turn.textTail + text).slice(-TURN_TEXT_TAIL_CHARS);
        this.emitAssistantDelta(session, text);
        break;
      }
      case 'agent_thought_chunk':
        this.emitThinkingDelta(session, extractTextContent(update.content));
        break;
      case 'tool_call':
        this.handleToolCall(session, update);
        break;
      case 'tool_call_update':
        this.handleToolCallUpdate(session, update);
        break;
      case 'plan':
        this.emitPlan(session, update);
        break;
      case 'available_commands_update':
        this.emitAvailableCommands(session, update);
        break;
      case 'config_option_update':
        this.applyConfigOptions(session, update.configOptions);
        break;
      case 'current_mode_update': {
        const mode = getString(update.currentModeId);
        if (!mode || mode === session.currentMode) break;
        session.currentMode = mode;
        // agy changed mode by itself: the composer follows, and the next
        // turn does not switch it back. Back in its starting mode, a session
        // of an agy started for Full Access is still in Full Access.
        if (!session.settingMode) {
          const reported = session.fullAccess && mode === ANTIGRAVITY_DEFAULT_MODE ? ANTIGRAVITY_FULL_ACCESS_MODE : mode;
          session.requestedMode = reported;
          this.emit({ type: 'permission_mode_changed', threadId: session.threadId, provider: 'antigravity', mode: reported });
        }
        break;
      }
      case 'usage_update':
        this.emitTokenUsage(session, update);
        break;
      case 'session_info_update': {
        // agy names the session itself; no prompt of Aegis's asks for a title.
        const title = getString(update.title).trim();
        if (title && title !== session.lastTitle) {
          session.lastTitle = title;
          this.emit({ type: 'session_title', threadId: session.threadId, provider: 'antigravity', title });
        }
        break;
      }
      default:
        // user_message_chunk (replay only).
        break;
    }
  }

  /**
   * Mid-turn text and reasoning ride Claude-shaped stream events carrying only
   * the increment, which the renderer's delta coalescer batches; the committed
   * message lands in finalizeStreaming.
   */
  private emitAssistantDelta(session: ActiveAntigravitySession, text: string): void {
    if (!text) return;
    if (!session.currentAssistant) {
      session.currentAssistant = {
        uuid: `antigravity-assistant:${session.threadId}:${uuidv4()}`,
        text: '',
        createdAt: Date.now(),
        blockIndex: session.nextBlockIndex++,
      };
    }
    session.currentAssistant.text += text;
    this.emitStreamDelta(session, session.currentAssistant.blockIndex, { type: 'text_delta', text });
  }

  private emitThinkingDelta(session: ActiveAntigravitySession, thinking: string): void {
    if (!thinking) return;
    if (!session.currentThinking) {
      session.currentThinking = {
        uuid: `antigravity-thinking:${session.threadId}:${uuidv4()}`,
        thinking: '',
        createdAt: Date.now(),
        blockIndex: session.nextBlockIndex++,
      };
    }
    session.currentThinking.thinking += thinking;
    this.emitStreamDelta(session, session.currentThinking.blockIndex, { type: 'thinking_delta', thinking });
  }

  private emitStreamDelta(
    session: ActiveAntigravitySession,
    index: number,
    delta: { type: string; text?: string; thinking?: string }
  ): void {
    this.emit({
      type: 'message',
      threadId: session.threadId,
      message: {
        type: 'stream_event',
        parentToolUseId: null,
        event: { type: 'content_block_delta', index, delta },
      },
    });
  }

  private finalizeStreaming(session: ActiveAntigravitySession): void {
    if (session.currentThinking) {
      this.emit({
        type: 'message',
        threadId: session.threadId,
        message: {
          type: 'assistant',
          uuid: session.currentThinking.uuid,
          createdAt: session.currentThinking.createdAt,
          message: { content: [{ type: 'thinking', thinking: session.currentThinking.thinking }] },
        },
      });
      session.currentThinking = undefined;
    }
    if (session.currentAssistant) {
      this.emit({
        type: 'message',
        threadId: session.threadId,
        message: {
          type: 'assistant',
          uuid: session.currentAssistant.uuid,
          createdAt: session.currentAssistant.createdAt,
          message: { content: [{ type: 'text', text: session.currentAssistant.text }] },
        },
      });
      session.currentAssistant = undefined;
    }
  }

  private emitToolUseMessage(session: ActiveAntigravitySession, id: string, call: AntigravityToolCall): void {
    this.emit({
      type: 'message',
      threadId: session.threadId,
      message: {
        type: 'assistant',
        uuid: `antigravity-tool-use:${session.threadId}:${id}`,
        createdAt: call.createdAt,
        message: { content: [{ type: 'tool_use', id, name: call.name, input: call.input }] },
      },
    });
  }

  private handleToolCall(session: ActiveAntigravitySession, update: AntigravitySessionUpdate): void {
    const id = getString(update.toolCallId) || uuidv4();
    // A call that ended in a turn now over is done: a frame repeated for it is not a new call.
    if (session.finishedCalls.has(id)) return;
    const existing = session.toolCalls.get(id);
    if (existing?.awaitingOutput) return;
    // A first-seen call closes the current prose block so narration between
    // calls keeps its own position; a repeat must not split mid-sentence.
    if (!existing) {
      this.finalizeStreaming(session);
    }
    const call: AntigravityToolCall = {
      // A repeat keeps what the call already is: when it began, what it
      // printed, and a result that only stands in for the real one.
      ...existing,
      ...mergeToolCall(existing, update),
      title: getString(update.title) || existing?.title || '',
      createdAt: existing?.createdAt || Date.now(),
      output: existing?.output || '',
      settled: existing?.settled || false,
    };
    session.toolCalls.set(id, call);
    this.trackDesignDraft(session, id, call);
    this.emitToolUseMessage(session, id, call);
    this.settleToolCall(session, id, call, update);
  }

  private handleToolCallUpdate(session: ActiveAntigravitySession, update: AntigravitySessionUpdate): void {
    const id = getString(update.toolCallId);
    const call = id ? session.toolCalls.get(id) : undefined;
    if (!id || !call) return;
    if (call.awaitingOutput) {
      // Only the output it left out is still of interest.
      this.settleToolCall(session, id, call, update);
      return;
    }

    // agy retitles a call as it moves between states (a relative path while
    // it runs); the card keeps its first title and follows the input only.
    const merged = mergeToolCall(call, update);
    call.source = merged.source;
    call.edit = merged.edit;
    if (JSON.stringify(merged.input) !== JSON.stringify(call.input)) {
      call.input = merged.input;
      this.trackDesignDraft(session, id, call);
      this.emitToolUseMessage(session, id, call);
    }
    this.settleToolCall(session, id, call, update);
  }

  private trackDesignDraft(session: ActiveAntigravitySession, id: string, call: AntigravityToolCall): void {
    if (call.settled || call.name !== DESIGN_UPDATE_TOOL || Object.keys(call.input).length === 0) return;
    const tracker = (session.widgetDrafts ??= new WidgetDraftTracker((draft) => {
      this.emit({ type: 'message', threadId: session.threadId, message: draft });
    }));
    tracker.replaceFields(id, call.input, call.name);
  }

  /**
   * Output as it grows, and the result once the call completes or fails. A
   * call that already reported its outcome and now sends output it had left
   * out gets its result again, with that output.
   */
  private settleToolCall(
    session: ActiveAntigravitySession,
    id: string,
    call: AntigravityToolCall,
    update: AntigravitySessionUpdate
  ): void {
    const status = getString(update.status);
    const output = extractToolOutput(update);
    if (call.settled && !call.placeholder) {
      // The call has reported its outcome. Output it had not sent yet adds
      // to that; a progress frame repeated after the end, or an earlier
      // snapshot of the output, takes nothing back.
      if (status === 'in_progress' || status === 'pending' || !output || call.output.startsWith(output)) return;
      call.output = output;
      this.emitToolResult(session, id, call, call.failed === true, false, true);
      return;
    }
    if (output && output !== call.output) {
      // Growing output snapshots feed the live tool card; a settling
      // update's output rides the result.
      if (status === 'in_progress' && !call.settled && output.startsWith(call.output)) {
        const delta = output.slice(call.output.length);
        if (delta) this.emit({ type: 'tool_output_delta', threadId: session.threadId, toolUseId: id, delta });
      }
      call.output = output;
    }
    if (status === 'completed' || status === 'failed') {
      session.widgetDrafts?.end(id);
      call.failed = status === 'failed';
      this.emitToolResult(session, id, call, call.failed);
    }
  }

  /**
   * `placeholder`: the call is settled because its turn ended, not because it
   * finished. Its real outcome, when agy reports one later, replaces that
   * result in place (same uuid, same time). `again`: the call's own result is
   * sent once more because its output arrived after it.
   */
  private emitToolResult(
    session: ActiveAntigravitySession,
    id: string,
    call: AntigravityToolCall,
    isError: boolean,
    placeholder = false,
    again = false
  ): void {
    if (call.settled && !again && (placeholder || !call.placeholder)) return;
    call.settled = true;
    call.placeholder = placeholder || undefined;
    call.resultAt ??= Date.now();
    this.emit({
      type: 'message',
      threadId: session.threadId,
      message: {
        type: 'assistant',
        uuid: `antigravity-tool-result:${session.threadId}:${id}`,
        createdAt: call.resultAt,
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: id,
              content: call.output || call.title || (isError ? 'Failed' : 'Done'),
              is_error: isError,
            },
          ],
        },
      },
    });
  }

  /**
   * At the end of a turn, calls that reported their own outcome are let go:
   * what they carried (arguments, file text, output) is dropped and only
   * their id is remembered. Two kinds stay, the latest few between them,
   * because more may come for them after the turn: calls settled with a
   * stand-in (the command behind them may still report back), and calls that
   * reported done without output (agy may send it after the prompt's
   * response has ended the turn).
   */
  private releaseFinishedCalls(session: ActiveAntigravitySession): void {
    const kept: Array<[string, AntigravityToolCall]> = [];
    for (const [id, call] of session.toolCalls) {
      if (!call.settled) continue;
      session.toolCalls.delete(id);
      if (call.placeholder) {
        kept.push([id, call]);
      } else if (!call.output) {
        kept.push([
          id,
          { name: call.name, title: call.title, source: {}, input: {}, createdAt: call.createdAt, output: '', settled: true, failed: call.failed, resultAt: call.resultAt, awaitingOutput: true },
        ]);
      } else {
        session.finishedCalls.add(id);
      }
    }
    const dropped = Math.max(0, kept.length - MAX_KEPT_CALLS);
    // One let go for room is done with all the same: a frame for it later is not a new call.
    for (const [id] of kept.slice(0, dropped)) session.finishedCalls.add(id);
    for (const [id, call] of kept.slice(dropped)) session.toolCalls.set(id, call);
    if (session.finishedCalls.size > MAX_FINISHED_CALL_IDS) {
      session.finishedCalls = new Set([...session.finishedCalls].slice(-MAX_FINISHED_CALL_IDS));
    }
  }

  /** A turn that ends (or dies) with calls still open must not leave spinning cards. */
  private settleOpenToolCalls(session: ActiveAntigravitySession): void {
    for (const [id, call] of session.toolCalls) {
      if (!call.settled) this.emitToolResult(session, id, call, false, true);
    }
  }

  private emitPlan(session: ActiveAntigravitySession, update: AntigravitySessionUpdate): void {
    const steps = getArray(update.entries)
      .map((entry) => {
        const record = getRecord(entry);
        const status = getString(record?.status);
        const planStatus: PlanStepStatus =
          status === 'completed' ? 'completed' : status === 'in_progress' ? 'inProgress' : 'pending';
        return { step: getString(record?.content || record?.title), status: planStatus };
      })
      .filter((step) => step.step);
    if (steps.length === 0) return;
    this.emit({
      type: 'message',
      threadId: session.threadId,
      message: {
        type: 'plan_update',
        uuid: `antigravity-plan:${session.threadId}:${uuidv4()}`,
        turnId: `antigravity:${session.threadId}`,
        steps,
      },
    });
  }

  /** Context ring: agy reports occupancy (`used`) and window (`size`) directly. */
  private emitTokenUsage(session: ActiveAntigravitySession, update: AntigravitySessionUpdate): void {
    const contextWindow = getNumber(update.size);
    if (contextWindow <= 0) return;
    this.emit({
      type: 'message',
      threadId: session.threadId,
      message: {
        type: 'system',
        subtype: 'token_usage',
        uuid: `antigravity-token-usage:${session.threadId}:${Date.now()}`,
        session_id: session.threadId,
        provider: 'antigravity',
        usage: {
          inputTokens: getNumber(update.used),
          cachedInputTokens: 0,
          outputTokens: 0,
          reasoningOutputTokens: 0,
          totalTokens: getNumber(update.used),
          contextWindow,
        },
      },
    });
  }

  private emitAvailableCommands(session: ActiveAntigravitySession, update: AntigravitySessionUpdate): void {
    const availableCommands = getArray(update.availableCommands)
      .map((command) => {
        const record = getRecord(command);
        const name = getString(record?.name).replace(/^\//, '').trim();
        if (!name) return null;
        const hint = getString(getRecord(record?.input)?.hint);
        return {
          name,
          description: getString(record?.description) || 'Antigravity slash command',
          ...(hint ? { input: { hint } } : {}),
        };
      })
      .filter((command): command is { name: string; description: string; input?: { hint: string } } =>
        Boolean(command)
      );
    // agy pushes the list again after every config change; skip identical repeats.
    const signature = JSON.stringify(
      [...availableCommands].sort((left, right) => left.name.localeCompare(right.name))
    );
    if (session.lastCommandsSignature === signature) {
      return;
    }
    session.lastCommandsSignature = signature;
    this.emit({
      type: 'message',
      threadId: session.threadId,
      message: {
        type: 'system',
        subtype: 'available_commands_update',
        session_id: session.providerSessionId,
        availableCommands,
      },
    });
  }

  private emit(event: ProviderRuntimeEvent): void {
    this.events.emit('event', event);
  }
}
