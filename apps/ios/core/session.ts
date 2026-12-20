// Render model for the SwiftUI session view. Mirrors what the React phone UI
// drew (SessionView + Trace) from the same desktop
// helpers, flattened into JSON so Swift only lays it out.
import type { RemoteMessage } from "../../../src/shared/remote/protocol";
import type { StreamMessage } from "../../../src/ui/types";
import { getMessageContentBlocks } from "../../../src/ui/utils/message-content";
import type { TimelineWorkGroup } from "../../../src/ui/utils/transcript-timeline";
import {
  createBatchWorkstreamModel,
  getDelegateAgentFromBlock,
  getToolResultOutputContent,
  type WorkstreamEntry,
} from "../../../src/ui/utils/workstream";
import {
  formatWorkstreamStageSummary,
  getWorkstreamFailureCount,
  getWorkstreamIssues,
  getWorkstreamStageActivityKind,
  summarizeWorkstreamEntries,
  type WorkstreamStage,
} from "../../../src/ui/utils/workstream-stages";
import type { ChangeRecord } from "../../../src/ui/utils/change-records";
import { getLiveTraceRows, getTurnActivity } from "../../../src/ui/utils/live-trace";
import { isMainBotQuietWork } from "../../../src/ui/utils/follow-up-entries";
import { conversationTimeLabel, timeStarts } from "../../../src/ui/utils/conversation-days";
import { isDeliveredResultLabel } from "../../../src/shared/follow-up";
import { BOT_CREATED_LABEL } from "../../../src/shared/bots";
import { CODEX_THREAD_RESET_NOTICE } from "../../../src/shared/codex-thread-reset";
import { parseSessionReference } from "../../../src/shared/session-links";
import {
  MAIN_BOT_TASK_STATUS_LABELS,
  isMainBotTaskActionToolName,
  mainBotStatusOf,
  mainBotToolKind,
  mainBotWaitTitles,
  mainBotWorkflowCalledOff,
  parseMainBotTaskResult,
  parseMainBotWaitResult,
} from "../../../src/shared/main-bot";
import { buildTurnChangeContext, type TurnChangeRoots, type TurnChangeSummary } from "../../../src/ui/utils/turn-change-records";
import { buildTranscript, type Transcript } from "./transcript";
import { isStartWorkflowToolName, WORKFLOW_REPORT_SUFFIX } from "../../../src/shared/workflow";
import { splitWorkflowResult } from "../../../src/ui/utils/workflow-result";
import { NO_WORKFLOWS, workflowBoard, type WorkflowBoard, type WorkflowContext } from "./workflow";

export interface Lane {
  id: string;
  provider: string | null;
  label: string;
  status: "running" | "finished" | "failed" | "interrupted";
  /** The desktop's line meta: agent type, tool count and duration ("Explore · 12 tools · 1m 5s"). */
  meta: string;
}
export interface Stage {
  id: string;
  kind: "row" | "subagents";
  icon: string;
  status: string;
  title: string;
  active: boolean;
  expandable: boolean;
  defaultOpen: boolean;
  addedLines: number;
  removedLines: number;
  /** How long a settled step took ("12s", "1m 5s"); empty under a second or while it runs. */
  elapsed: string;
  /** What went wrong, in the desktop's words: "Denied", "Timed out", "exit 1", "2 failed"; else empty. */
  issue: string;
  /** Something in the step failed: its icon is red. */
  failed: boolean;
  /** Edit stages: the change record diff per file (hunks, sometimes with headers). */
  files: { id: string; name: string; path: string; addedLines: number; removedLines: number; diff: string | null }[];
  commands: { id: string; text: string; isError: boolean }[];
  /** Pictures the step's tools made or looked at, and Computer use screenshots; the Mac hands them over by id. */
  images: { id: string; name: string; image: boolean; size?: number; mimeType?: string }[];
  genericText: string;
  /** One lane, or a board of parallel subagents. */
  lanes: Lane[];
  board: { title: string; meta: string } | null;
}
export type WorkGroup =
  | { kind: "note"; id: string; markdown: string; streaming: boolean }
  | { kind: "workflow"; id: string; board: WorkflowBoard }
  | { kind: "thinking"; id: string; label: string; active: boolean; text: string; interrupted: boolean }
  /** Steps a running turn has folded away; its line says what they came to. */
  | { kind: "fold"; id: string; summary: string }
  /** Something the Aegis conversation did with a task or a wait: a chip or a line of its own, not a subagent lane. */
  | ({ kind: "botAction"; id: string } & BotAction)
  | { kind: "compaction"; id: string; inProgress: boolean; label: string }
  | {
      kind: "stages";
      id: string;
      showHeader: boolean;
      headerLabel: string;
      headerIcon: string | null;
      headerActive: boolean;
      failed: number;
      defaultOpen: boolean;
      thinking: boolean;
      stages: Stage[];
    };
/**
 * A task the main bot started, wrote to, stopped, marked or let a workflow of
 * start, or a wait it set or called off, as the desktop words it
 * (MainBotTaskLine, MainBotWaitLine). The phone reads the task's live title
 * and state from its own list by `sessionId`, and a wait's by `waitId`.
 */
export interface BotAction {
  action: "start" | "message" | "stop" | "status" | "workflow" | "wait" | "unwait";
  phase: "pending" | "failed" | "done";
  /** The words before the name: "Stopped", "Marked", "Waiting for", "sent to". */
  verb: string;
  /** The task's title or the wait's label, as the call or its result names it. */
  name: string;
  sessionId: string | null;
  /** The task's short reference (#128), when the call or its result gives one. */
  number: string | null;
  agent: string | null;
  /** The bot that does the task, by name. */
  bot: string | null;
  device: string | null;
  /** A fact after the name: "Ready for review", "already merged". */
  meta: string;
  /** Why it failed, for the person. */
  reason: string | null;
  waitId: string | null;
  waitKind: "time" | "pr" | "run" | null;
  /** stop, play, review, done, cancel, warning, check: the line's icon when it is not a wait's. */
  icon: string;
}
export interface WorkBlock {
  /** "Worked for 1m 12s" / "3 previous messages"; null when the block can't collapse. */
  label: string | null;
  stoppedLabel: string | null;
  defaultExpanded: boolean;
  groups: WorkGroup[];
  /** Workflow boards a collapsed turn keeps outside its trace, as the desktop does. */
  pinned: WorkflowBoard[];
  working: boolean;
  /**
   * A running turn, as the desktop folds it: the agent's latest note, what waits
   * on the person and its workflows, with the steps between them as fold lines.
   * Null once the turn has settled.
   */
  folded: WorkGroup[] | null;
  /** The one thing a running turn is doing now ("Thinking…", a step's label); null when settled. */
  status: { label: string; waiting: boolean } | null;
  /** What the Aegis conversation did with tasks and waits in a turn that folds: kept in view under it. */
  actions: WorkGroup[];
}
export type SessionItem =
  | { kind: "user"; id: string; prompt: string; attachments: { id: string; name: string; image: boolean; size?: number; mimeType?: string }[] }
  | { kind: "answer"; id: string; markdown: string; streaming: boolean; result: string | null }
  /** A workflow step, follow-up or runtime warning. */
  | { kind: "notice"; id: string; text: string; style: "center" | "chip" | "warning" }
  /** Waits of the Aegis conversation that ended and brought it back: one line each. */
  | { kind: "waitOver"; id: string; labels: string[] }
  /** The day and time the rows below were written, in the Aegis and bot conversations. */
  | { kind: "day"; id: string; label: string; first: boolean }
  /** A workflow one of the Aegis conversation's tasks prepared, waiting for the person to start it. */
  | { kind: "workflowCard"; id: string; taskId: string; board: WorkflowBoard }
  /** The task a workflow or parent chat handed this session, folded to one line. */
  | { kind: "brief"; id: string; title: string; markdown: string }
  | { kind: "plan"; id: string; markdown: string }
  | { kind: "changes"; id: string; files: { path: string; additions: number; deletions: number; diff: string | null }[] }
  | { kind: "work"; id: string; work: WorkBlock }
  | { kind: "activity"; id: string; steps: { id: string; detail: string }[] }
  | { kind: "working"; id: string; label: string };
export interface SessionModel {
  structured: boolean;
  items: SessionItem[];
  lastAnswerText: string | null;
}

export function formatElapsed(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return seconds === 0 ? `${minutes}m` : `${minutes}m ${seconds}s`;
}

const capitalize = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const tail = (text: string, limit = 4000) => (text.length > limit ? "…" + text.slice(-limit) : text);

const textOf = (message: StreamMessage) =>
  message.type === "user_prompt"
    ? message.prompt
    : getMessageContentBlocks(message)
        .map((b) => (b.type === "text" && typeof b.text === "string" ? b.text : ""))
        .filter(Boolean)
        .join("\n\n");

const isPendingEntry = (e: WorkstreamEntry) =>
  e.type === "compaction"
    ? e.state === "inProgress"
    : e.type === "thinking"
      ? e.state === "active"
      : e.type === "approval"
        ? e.state === "waiting"
        : "status" in e && e.status === "pending";

function entryOutput(entry: WorkstreamEntry): string {
  if (!("block" in entry)) return entry.detail || "";
  const result = "result" in entry && entry.result ? getToolResultOutputContent(entry.result) : "";
  return [entry.detail, result].filter(Boolean).join("\n\n");
}

type TaskEntry = Extract<WorkstreamEntry, { type: "task" }>;

function taskDescription(entry: TaskEntry) {
  if (entry.subagent?.description) return entry.subagent.description;
  const input = (entry.block.input ?? {}) as Record<string, unknown>;
  for (const key of ["description", "prompt", "message", "task"])
    if (typeof input[key] === "string" && (input[key] as string).trim()) return (input[key] as string).trim();
  return entry.summary;
}

function lane(entry: TaskEntry): Lane {
  return {
    id: entry.id,
    provider: getDelegateAgentFromBlock(entry.block) ?? null,
    label: taskDescription(entry),
    meta: [
      entry.subagent?.agentType,
      entry.subagent && entry.subagent.toolCount > 0 && `${entry.subagent.toolCount} ${entry.subagent.toolCount === 1 ? "tool" : "tools"}`,
      typeof entry.subagent?.durationMs === "number" && formatElapsed(entry.subagent.durationMs),
    ]
      .filter(Boolean)
      .join(" · "),
    status:
      entry.status === "pending"
        ? "running"
        : entry.status === "error"
          ? "failed"
          : entry.status === "interrupted"
            ? "interrupted"
            : "finished",
  };
}

/** The desktop's WorkstreamElapsed for a step that has settled. */
function stageElapsed(stage: WorkstreamStage): string {
  const execution = stage.commands[0]?.execution;
  const duration =
    execution?.durationMs ??
    (execution?.startedAt != null && execution?.completedAt != null ? execution.completedAt - execution.startedAt : undefined);
  if (duration == null || !Number.isFinite(duration) || duration < 1000) return "";
  const seconds = Math.floor(duration / 1000);
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${minutes}m${seconds % 60 ? ` ${seconds % 60}s` : ""}` : `${seconds}s`;
}

/** What the desktop's StageRow says in a step's meta when something went wrong. */
function stageIssue(stage: WorkstreamStage): { issue: string; failed: boolean } {
  const issues = getWorkstreamIssues(stage.entries);
  const failures = getWorkstreamFailureCount(stage.entries);
  const exitCode = stage.commands.length === 1 ? stage.commands[0].execution?.exitCode : null;
  const issue = issues.some((entry) => entry.kind === "denied")
    ? "Denied"
    : issues.some((entry) => entry.kind === "timedOut")
      ? "Timed out"
      : exitCode != null && exitCode !== 0 && failures > 0
        ? `exit ${exitCode}`
        : failures > 0
          ? `${failures} failed`
          : "";
  return { issue, failed: issues.length > 0 };
}

function stageModel(stage: WorkstreamStage): Stage {
  const icon = getWorkstreamStageActivityKind(stage);
  const base = {
    elapsed: stageElapsed(stage),
    ...stageIssue(stage),
    id: stage.id,
    icon,
    status: stage.status,
    title: stage.title,
    active: stage.status === "pending" || stage.status === "waiting",
    defaultOpen: stage.defaultExpanded,
    addedLines: stage.addedLines,
    removedLines: stage.removedLines,
  };
  const tasks = stage.entries.filter((e): e is TaskEntry => e.type === "task");
  if (stage.kind === "task" && tasks.length) {
    const running = tasks.filter((e) => e.status === "pending").length;
    const failed = tasks.filter((e) => e.status === "error").length;
    const stopped = tasks.filter((e) => e.status === "interrupted").length;
    const done = tasks.length - running - failed - stopped;
    const meta = [
      done && `${done} done`,
      running && `${running} running`,
      failed && `${failed} failed`,
      stopped && `${stopped} stopped`,
    ].filter(Boolean);
    return {
      ...base,
      kind: "subagents",
      expandable: false,
      files: [],
      commands: [],
      images: [],
      genericText: "",
      lanes: tasks.map(lane),
      board: tasks.length > 1 ? { title: `${tasks.length} subagents in parallel`, meta: meta.join(" · ") } : null,
    };
  }
  const generic = stage.files.length === 0 && stage.commands.length === 0;
  const genericText = generic ? tail(stage.entries.map(entryOutput).filter(Boolean).join("\n\n")) : "";
  const images = stageImages(stage);
  return {
    ...base,
    kind: "row",
    expandable: stage.files.length > 0 || stage.commands.length > 0 || !!genericText || images.length > 0,
    files: stage.files.map((f) => ({
      id: f.id,
      name: f.fileName,
      path: f.filePath,
      addedLines: f.addedLines,
      removedLines: f.removedLines,
      diff: f.record?.diffContent ?? null,
    })),
    commands: stage.commands.map((c) => ({
      id: c.id,
      text: "$ " + c.command + (c.output ? "\n" + tail(c.output) : ""),
      isError: c.status === "error",
    })),
    images,
    genericText,
    lanes: [],
    board: null,
  };
}

/** A step's pictures, once each: what its tools saved, then Computer use screenshots ("cu:" and their hash). */
function stageImages(stage: WorkstreamStage): Stage["images"] {
  const seen = new Set<string>();
  const images: Stage["images"] = [];
  for (const entry of stage.entries) {
    if (entry.type !== "tool") continue;
    for (const image of entry.result?.images ?? []) {
      if (seen.has(image.id)) continue;
      seen.add(image.id);
      images.push({ id: image.id, name: image.name, image: true, size: image.size, mimeType: image.mimeType });
    }
    for (const ref of entry.result?.mediaRefs ?? []) {
      const id = "cu:" + ref.sha256;
      if (seen.has(id)) continue;
      seen.add(id);
      images.push({ id, name: ref.mimeType.includes("png") ? "Screenshot.png" : "Screenshot.jpg", image: true, size: ref.sizeBytes, mimeType: ref.mimeType });
    }
  }
  return images;
}

const inputField = (input: unknown, name: string): string => {
  const value = input && typeof input === "object" ? (input as Record<string, unknown>)[name] : null;
  return typeof value === "string" ? value.trim() : "";
};
const isBotActionEntry = (entry: WorkstreamEntry): entry is TaskEntry => entry.type === "task" && isMainBotTaskActionToolName(entry.toolName);

/** The desktop's wording of one main-bot task or wait call (MainBotTaskLine.tsx, MainBotWaits.tsx). */
function botAction(entry: TaskEntry): WorkGroup {
  const action = mainBotToolKind(entry.toolName) ?? "start";
  const resultText = entry.result ? getToolResultOutputContent(entry.result) : null;
  const failed = entry.status === "error" || entry.result?.is_error === true;
  const pending = !entry.result && entry.status !== "error";
  const phase = pending ? "pending" : failed ? "failed" : "done";
  const input = entry.block.input;
  const base = { kind: "botAction" as const, id: entry.id, action, phase, sessionId: null, number: null, agent: null, bot: null, device: null, meta: "", reason: failed ? resultText : null, waitId: null, waitKind: null } satisfies Partial<WorkGroup>;
  if (action === "wait" || action === "unwait") {
    const result = failed ? {} : parseMainBotWaitResult(resultText);
    const name = result.label || inputField(input, "label") || inputField(input, "wait") || "something";
    const waitKind = inputField(input, "pr") ? "pr" : inputField(input, "run") ? "run" : "time";
    if (action === "unwait")
      return { ...base, name, waitKind, verb: pending ? "Calling off the wait for" : failed ? "Could not call off the wait for" : "Called off the wait for", icon: "cancel" };
    if (pending) return { ...base, name, waitKind, verb: "Setting a wait for", icon: "clock" };
    if (failed) return { ...base, name, waitKind, verb: "Could not wait for", icon: "warning" };
    // What was asked for had already happened: nothing waits.
    if (!result.waitId) return { ...base, name, waitKind, verb: "No wait needed for", meta: result.already ? `already ${result.already}` : "", icon: "check" };
    return { ...base, name, waitKind, waitId: result.waitId, verb: "Waiting for", icon: "clock" };
  }
  const result = failed ? {} : parseMainBotTaskResult(resultText);
  const raw = inputField(input, "task");
  const linked = raw ? parseSessionReference(raw) : null;
  const numbered = /^#?(\d{1,9})$/.exec(raw);
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw) ? raw.toLowerCase() : null;
  const task = {
    ...base,
    sessionId: result.sessionId || linked?.sessionId || uuid || null,
    number: result.id && /^#\d+$/.test(result.id) ? result.id : numbered ? `#${numbered[1]}` : null,
    name: result.title || inputField(input, "title") || linked?.label || (numbered ? `#${numbered[1]}` : uuid || linked ? "" : raw) || "a task",
    agent: result.agent ?? null,
    bot: result.bot ?? null,
    device: result.device ?? null,
  };
  if (action === "start") return { ...task, verb: pending ? "Starting" : failed ? "Task not started" : "", icon: failed ? "warning" : "play" };
  if (action === "message") return { ...task, verb: pending ? "sending to" : failed ? "could not send to" : "sent to", icon: "message" };
  if (action === "status") {
    const status = mainBotStatusOf(input);
    return { ...task, verb: pending ? "Marking" : failed ? "Could not mark" : "Marked", meta: failed || !status ? "" : MAIN_BOT_TASK_STATUS_LABELS[status], icon: status === "review" ? "review" : "done" };
  }
  if (action === "workflow") {
    const calledOff = mainBotWorkflowCalledOff(input);
    return {
      ...task,
      verb: calledOff
        ? pending ? "Calling off the workflow of" : failed ? "Could not call off the workflow of" : "Called off the workflow of"
        : pending ? "Starting the workflow of" : failed ? "Could not start the workflow of" : "Started the workflow of",
      icon: calledOff ? "stop" : "play",
    };
  }
  return { ...task, verb: pending ? "Stopping" : failed ? "Could not stop" : "Stopped", icon: "stop" };
}

type Records = Map<string, ChangeRecord[]>;

function stagesGroup(entries: WorkstreamEntry[], isLatestRunning: boolean, records: Records): WorkGroup {
  // Same inputs as the desktop AssistantWorkstream: edit stages take their
  // files and line counts from the turn's change records.
  const stages = summarizeWorkstreamEntries(entries, { changeRecordsByToolUseId: records });
  const activeStage = [...stages]
    .reverse()
    .find((s) => s.status === "pending" || s.status === "waiting" || s.entries.some((e) => "status" in e && e.status === "pending"));
  const thinking = isLatestRunning && !activeStage;
  const headerStage = activeStage || stages[0];
  return {
    kind: "stages",
    id: entries[0].id,
    showHeader: stages.length > 1,
    headerLabel: thinking ? "Thinking" : activeStage?.title || capitalize(formatWorkstreamStageSummary(stages)),
    headerIcon: !thinking && headerStage ? getWorkstreamStageActivityKind(headerStage) : null,
    headerActive: thinking || !!activeStage,
    failed: entries.filter((e) => "status" in e && e.status === "error").length,
    defaultOpen: stages.some((s) => s.defaultExpanded),
    thinking,
    stages: stages.map(stageModel),
  };
}

type TaskEntryLike = Extract<WorkstreamEntry, { type: "task" }>;
const isWorkflowCall = (entry: WorkstreamEntry): entry is TaskEntryLike => entry.type === "task" && isStartWorkflowToolName(entry.toolName);

function boardFor(entry: TaskEntryLike, context: WorkflowContext): WorkflowBoard {
  const resultText = entry.result ? getToolResultOutputContent(entry.result) : null;
  return workflowBoard(entry.block.id, resultText, entry.status === "error" || entry.result?.is_error === true, context);
}

function workBlock(group: TimelineWorkGroup, active: boolean, running: boolean, transcript: Transcript, defaultExpanded: boolean, allowCollapse: boolean, records: Records, context: WorkflowContext, mainBot = false): WorkBlock | null {
  const live = running && active;
  const model = createBatchWorkstreamModel({
    messages: group.messages,
    toolStatusMap: transcript.toolStatusMap,
    toolResultsMap: transcript.toolResultsMap,
    isSessionRunning: live,
    startedAt: live ? transcript.activeTurnStartedAt : undefined,
    durationMs: group.durationMs,
    subagentMessagesByParent: transcript.subagentMessagesByParent,
    liveTrace: live ? { partialText: transcript.partialText } : undefined,
  });
  if (!model.entries.length) return null;
  const interrupted = model.entries.some(
    (e) => (e.type === "tool" || e.type === "task" || e.type === "memory") && e.status === "interrupted",
  );
  const stopped = !live && interrupted;
  const compactionOnly = model.entries.length === 1 && model.entries[0].type === "compaction";
  const canCollapse = allowCollapse && !live && !stopped && !compactionOnly;
  const count = model.messageCount ?? model.entries.length;
  const finite = typeof model.durationMs === "number" && Number.isFinite(model.durationMs);

  // Same grouping as Trace.tsx: prose, thinking and compaction break runs of tool entries.
  const runningModel = model.state === "running" && !model.retrying;
  const build = (entries: WorkstreamEntry[], latest: boolean): { groups: WorkGroup[]; endsInRun: boolean } => {
  type Raw = { single: WorkstreamEntry } | { run: WorkstreamEntry[] };
  const raw: Raw[] = [];
  let buffer: WorkstreamEntry[] = [];
  const flush = () => {
    if (buffer.length) raw.push({ run: buffer });
    buffer = [];
  };
  for (const entry of entries) {
    // A workflow board is its own block in the trace, like the desktop's.
    if (entry.type === "compaction" || entry.type === "note" || entry.type === "thinking" || isWorkflowCall(entry) || isBotActionEntry(entry)) {
      flush();
      raw.push({ single: entry });
    } else buffer.push(entry);
  }
  flush();
  const groups: WorkGroup[] = [];
  raw.forEach((g, i) => {
    if ("run" in g) {
      // Only the latest run of tools in a live turn shows the "Thinking" state.
      groups.push(stagesGroup(g.run, latest && runningModel && i === raw.length - 1, records));
      return;
    }
    const entry = g.single;
    const acts: boolean = isBotActionEntry(entry);
    if (acts) {
      // A turn that folds keeps them in view under it instead.
      if (!canCollapse) groups.push(botAction(entry as TaskEntry));
    } else if (isWorkflowCall(entry)) {
      // A collapsed turn draws it outside the trace instead.
      if (!canCollapse) groups.push({ kind: "workflow", id: entry.id, board: boardFor(entry, context) });
    } else if (entry.type === "compaction") {
      groups.push({
        kind: "compaction",
        id: entry.id,
        inProgress: entry.state === "inProgress",
        label: entry.state === "inProgress" ? "Compacting context…" : "Context compacted",
      });
    } else if (entry.type === "note") {
      // A workflow result block closing a note is for the engine, not the reader.
      const text = splitWorkflowResult(entry.detail || entry.summary).body;
      if (text.trim()) groups.push({ kind: "note", id: entry.id, markdown: text, streaming: entry.state === "streaming" });
    } else if (entry.type === "thinking") {
      const activeThinking = entry.state === "active";
      groups.push({
        kind: "thinking",
        id: entry.id,
        label: activeThinking ? "Thinking" : "Reasoning",
        active: activeThinking,
        text: entry.detail || entry.summary,
        interrupted: entry.state === "interrupted",
      });
    }
  });
  const last = raw[raw.length - 1];
  return { groups, endsInRun: !!last && "run" in last };
  };
  const actions = model.entries.filter(isBotActionEntry).map(botAction);
  // The Aegis conversation draws no trace for a finished turn that only looked things up
  // and handed tasks out (isMainBotQuietWork): its chips and lines say what it did.
  if (mainBot && !live && !stopped && isMainBotQuietWork(group.messages, transcript.toolResultsMap)) {
    if (!actions.length) return null;
    return { label: null, stoppedLabel: null, defaultExpanded: true, groups: actions, pinned: [], working: false, folded: null, status: null, actions: [] };
  }
  const whole = build(model.entries, true);
  // A running turn folds as on the desktop (utils/live-trace.ts): what is not shown collapses into fold lines.
  let folded: WorkGroup[] | null = null;
  if (live && !stopped && !compactionOnly) {
    const rows: WorkGroup[] = [];
    let shown: WorkstreamEntry[] = [];
    const flushShown = () => {
      if (shown.length) rows.push(...build(shown, false).groups);
      shown = [];
    };
    for (const row of getLiveTraceRows(model.entries, records).rows) {
      if (row.type === "liveFold") {
        flushShown();
        rows.push({ kind: "fold", id: row.id, summary: row.summary });
      } else shown.push(row);
    }
    flushShown();
    folded = rows;
  }
  const activity = folded && runningModel ? getTurnActivity(model.entries) : null;
  return {
    label: canCollapse ? (finite ? `Worked for ${formatElapsed(model.durationMs!)}` : `${count} previous message${count === 1 ? "" : "s"}`) : null,
    stoppedLabel: stopped ? (model.durationMs != null ? `You stopped after ${formatElapsed(model.durationMs)}` : "You stopped") : null,
    defaultExpanded: !canCollapse || defaultExpanded,
    groups: whole.groups,
    pinned: canCollapse ? model.entries.filter(isWorkflowCall).map((entry) => boardFor(entry, context)) : [],
    working: runningModel && !whole.endsInRun && !model.entries.some(isPendingEntry),
    folded,
    status: activity ? { label: activity.label, waiting: activity.kind === "waiting" } : null,
    actions: canCollapse ? actions : [],
  };
}

/**
 * Same placement as the desktop ChatPane: each completed turn with changed
 * files gets its card after the last timeline item of that turn. The running
 * turn's card waits until the turn ends.
 */
function turnCardsByTimelineIndex(transcript: Transcript, turns: TurnChangeSummary[], running: boolean) {
  const map = new Map<number, TurnChangeSummary>();
  const lastMessageIndex = transcript.messages.length - 1;
  for (const turn of turns) {
    if (turn.totalFiles === 0) continue;
    if (running && turn.lastMessageIndex >= lastMessageIndex) continue;
    let lastIdx = -1;
    for (let i = 0; i < transcript.items.length; i += 1) {
      const item = transcript.items[i];
      const lastOrig = item.type === "work" ? item.group.originalIndices[item.group.originalIndices.length - 1] : item.originalIndex;
      if (lastOrig <= turn.lastMessageIndex) lastIdx = i;
      else break;
    }
    if (lastIdx >= 0) map.set(lastIdx, turn);
  }
  return map;
}

/**
 * A prompt Aegis sent rather than the user, drawn as the desktop MessageCard
 * draws it. The run's closing report has no row: its board says how it ended.
 */
function promptRow(id: string, text: string, kind: string): SessionItem | null {
  if (kind === "event") return text.endsWith(WORKFLOW_REPORT_SUFFIX) || text === BOT_CREATED_LABEL ? null : { kind: "notice", id, text, style: "center" };
  if (kind === "task") return { kind: "brief", id, title: "Task from workflow", markdown: text };
  if (kind === "sub-session") return { kind: "brief", id, title: "Task from the parent chat", markdown: text };
  // A result Aegis delivered to the conversation that handed the work out: the card
  // that sent it shows how it stands, and the answer says what came back.
  if (kind === "follow-up" && isDeliveredResultLabel(text)) return null;
  const waits = kind === "follow-up" ? mainBotWaitTitles(text) : null;
  if (waits) return { kind: "waitOver", id, labels: waits };
  // Follow-up results and tasks: a chip naming what the reply answers.
  const match = /^(?:Follow-up|Sub-session) (?:results?|task): ([\s\S]*)$/.exec(text);
  return { kind: "notice", id, text: match ? match[1] : text, style: "chip" };
}

/** `transcript` may be a cached buildTranscript() of the same messages and `running`. */
export function renderSession(
  messages: RemoteMessage[],
  running: boolean,
  status: string,
  transcript: Transcript = buildTranscript(messages, running),
  context: WorkflowContext = NO_WORKFLOWS,
  /** The Aegis conversation ("main") or a bot's own ("bot"): they run on for days and draw their own rows. */
  role: "main" | "bot" | null = null,
  /** Tasks whose workflow waits to be started; the Aegis conversation shows a card for each under its last answer. */
  cards: string[] = [],
  /** The task's folder and its agent's worktree: as on the desktop, a turn's card lists only their files. */
  roots: TurnChangeRoots = null,
): SessionModel {
  const items: SessionItem[] = [];
  const used = new Set<string>();
  const unique = (id: string) => {
    let candidate = id;
    for (let n = 2; used.has(candidate); n++) candidate = `${id}#${n}`;
    used.add(candidate);
    return candidate;
  };
  const working = { kind: "working" as const, id: "working", label: status === "stopping" ? "Stopping…" : "Working" };

  if (transcript.structured) {
    const changeContext = buildTurnChangeContext(transcript.messages, roots);
    const records = changeContext.changeRecordsByToolUseId;
    const cards = turnCardsByTimelineIndex(transcript, changeContext.turns, running);
    const pushCard = (index: number) => {
      const turn = cards.get(index);
      if (!turn) return;
      const first = transcript.messages[turn.firstMessageIndex] as { uuid?: string } | undefined;
      items.push({
        kind: "changes",
        id: unique("changes:" + (first?.uuid ?? turn.turnIndex)),
        files: turn.records.map((r) => ({ path: r.filePath, additions: r.addedLines, deletions: r.removedLines, diff: r.diffContent })),
      });
    };
    // Where each timeline item's rows start in `items`, and when it was written: the
    // day dividers go above the first thing drawn on each day and after a quiet hour.
    const drawn: { at: number | undefined; index: number }[] = [];
    transcript.items.forEach((item, timelineIndex) => {
      // The desktop's per-turn changes card follows the turn's last item.
      if (timelineIndex > 0) pushCard(timelineIndex - 1);
      const before = items.length;
      const written = item.type === "work" ? (item.group.messages[0] as { createdAt?: number } | undefined)?.createdAt : (item.message as { createdAt?: number }).createdAt;
      drawn.push({ at: written, index: before });
      if (item.type === "work") {
        const work = workBlock(item.group, item.active, running, transcript, item.defaultExpanded, item.canCollapse !== false, records, context, role === "main");
        // Ids from the first message survive "load earlier", unlike the index-based group id.
        const first = item.group.messages[0] as { uuid?: string } | undefined;
        if (work) items.push({ kind: "work", id: unique("work:" + (first?.uuid ?? item.group.id)), work });
        return;
      }
      const m = item.message;
      const id = unique(("uuid" in m && typeof m.uuid === "string" ? m.uuid : `${m.type}:${item.originalIndex}`) + ":" + m.type);
      if (m.type === "user_prompt" && m.workflowPrompt) {
        const row = promptRow(id, m.prompt, m.workflowPrompt);
        if (row) items.push(row);
      } else if (m.type === "user_prompt") {
        items.push({
          kind: "user",
          id,
          prompt: m.prompt,
          attachments: (m.attachments ?? []).map((a) => ({
            id: a.id,
            name: a.name,
            image: a.kind === "image",
            ...(typeof a.size === "number" ? { size: a.size } : {}),
            ...(typeof a.mimeType === "string" ? { mimeType: a.mimeType } : {}),
          })),
        });
      } else if (m.type === "system" && m.subtype === "codex_thread_reset") {
        items.push({ kind: "notice", id, text: CODEX_THREAD_RESET_NOTICE, style: "warning" });
      } else if (m.type === "proposed_plan") {
        items.push({ kind: "plan", id, markdown: m.planMarkdown });
      } else if (m.type === "assistant") {
        const { body, result } = splitWorkflowResult(textOf(m));
        if (body.trim() || result) items.push({ kind: "answer", id, markdown: body, streaming: m.streaming === true, result });
      }
    });
    pushCard(transcript.items.length - 1);
    if (role) {
      // Only what drew a row names a day (a hidden report or a quiet turn does not).
      const starts = timeStarts(drawn.map((entry, i) => ((drawn[i + 1]?.index ?? items.length) > entry.index ? entry.at : undefined)));
      const now = Date.now();
      [...starts.entries()]
        .sort((a, b) => b[0] - a[0])
        .forEach(([i, at], order, all) => {
          items.splice(drawn[i].index, 0, { kind: "day", id: unique(`day:${at}`), label: conversationTimeLabel(at, now), first: order === all.length - 1 });
        });
    }
    const lastItem = transcript.items[transcript.items.length - 1];
    const liveWork = lastItem?.type === "work" && lastItem.active;
    if (running && transcript.partialText && !liveWork)
      items.push({ kind: "answer", id: "partial", markdown: transcript.partialText, streaming: true, result: null });
    else if (running && !liveWork) items.push(working);
  } else {
    // Hosts without stream-message sync: text rows, tool rows folded into steps.
    let activity: Extract<SessionItem, { kind: "activity" }> | undefined;
    for (const m of messages) {
      if (m.role === "tool") {
        if (!activity) {
          activity = { kind: "activity", id: unique(m.id), steps: [] };
          items.push(activity);
        }
        activity.steps.push({ id: m.id, detail: m.text });
        continue;
      }
      activity = undefined;
      if (m.role === "user") items.push({ kind: "user", id: unique(m.id), prompt: m.text, attachments: [] });
      else if (m.role === "assistant") items.push({ kind: "answer", id: unique(m.id), markdown: m.text, streaming: m.streaming === true, result: null });
    }
    if (running) items.push(working);
  }

  if (role === "main" && !running) {
    for (const taskId of cards) {
      for (const run of context.workflows) {
        if (run.parent?.sessionId !== taskId || run.status !== "awaiting_confirmation") continue;
        items.push({
          kind: "workflowCard",
          id: unique("card:" + run.id),
          taskId,
          board: workflowBoard(run.parent.toolUseId ?? run.id, JSON.stringify({ workflowId: run.id }), false, context),
        });
      }
    }
  }

  const lastAnswer = [...transcript.messages].reverse().find((m) => m.type === "assistant" && textOf(m).trim());
  const lastAnswerText = lastAnswer ? splitWorkflowResult(textOf(lastAnswer)).body : [...messages].reverse().find((m) => m.role === "assistant")?.text;
  return { structured: transcript.structured, items, lastAnswerText: lastAnswerText ?? null };
}
