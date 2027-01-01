import { z } from "zod";
import { attachmentExtension, MAX_ZIP_ATTACHMENT_BYTES } from "../attachment-policy";
import type { WorkflowParent, WorkflowRunView } from "../workflow";

export const REMOTE_PROTOCOL = "aegis.remote.v1";
export const environmentSchema = z.enum(["development", "production", "fixture"]);
export type RemoteEnvironment = z.infer<typeof environmentSchema>;
export const environmentLabel = (value: RemoteEnvironment) =>
  ({ development: "Aegis Dev", production: "Aegis", fixture: "Fixture" })[value];
export const providerSchema = z.enum(["claude", "codex", "bubble", "devin", "mimo", "minimax", "antigravity"]);
const id = z.string().min(1).max(160);
const short = z.string().trim().min(1).max(120);
/**
 * Per-task agent settings, mirroring the desktop composer. Values are open
 * strings validated by the host against its own catalog (efforts and model
 * ids come from provider runtimes, never from a list baked into the phone).
 */
export const taskSettingsSchema = z
  .object({
    model: z.string().trim().max(200).optional(),
    /** Sent by older phones; ignored. */
    compatibleProviderId: short.optional(),
    effort: short.optional(),
    fast: z.boolean().optional(),
    permissionMode: short.optional(),
    plan: z.boolean().optional(),
  })
  .strict();
export type RemoteTaskSettings = z.infer<typeof taskSettingsSchema>;
const attachmentIds = z.array(id).max(10).optional();
/**
 * A prefix of a session's committed history, as the phone holds it: `count`
 * messages whose chained hash is `hash` (EMPTY_HISTORY for none).
 */
export const historyTailSchema = z
  .object({ count: z.number().int().nonnegative(), hash: id })
  .strict();
export type HistoryTail = z.infer<typeof historyTailSchema>;
export const EMPTY_HISTORY = "0";
/** Phones that send this in `auth.features` get pushed `event`s instead of `changed` + polls. */
export const EVENTS_FEATURE = "events";
/** The other end is a Mac controlling this one, not a phone. */
export const DESKTOP_FEATURE = "desktop";
/** Upload chunks stay well under the relay's 256 KB message cap. */
export const ATTACHMENT_CHUNK_BYTES = 96 * 1024;
const MAX_ZIP_CHUNKS = Math.ceil(MAX_ZIP_ATTACHMENT_BYTES / ATTACHMENT_CHUNK_BYTES);
/** An attachment's picture for the phone: a JPEG at most this wide or tall. */
export const ATTACHMENT_PREVIEW_PIXELS = 640;
/** What `attachment.preview` answers: a JPEG, or nothing when the Mac cannot draw the file. */
export interface RemoteAttachmentPreview {
  mimeType: string | null;
  data: string | null;
}
/** A design in `designs.list`, newest first. */
export interface RemoteDesignSummary {
  id: string;
  title: string;
  updatedAt: number;
  boardCount: number;
  /** Threads not resolved yet. */
  openComments: number;
  /** The project's name, when the phone lists several. */
  project: string | null;
  /** The board its card shows. */
  coverBoardId: string | null;
}
export interface RemoteDesignMessage {
  id: string;
  /** "You" for the person, else the agent's name. */
  author: string;
  fromAgent: boolean;
  text: string;
  createdAt: number;
}
export interface RemoteDesignComment {
  id: string;
  boardId: string;
  status: "open" | "working" | "resolved";
  messages: RemoteDesignMessage[];
  updatedAt: number;
}
/** What `design.read` answers: the design's pages and boards (no markup), and its comments. */
export interface RemoteDesign {
  id: string;
  title: string;
  updatedAt: number;
  pages: Array<{ id: string; name: string }>;
  boards: Array<{ id: string; name: string; width: number; height: number; pageId: string | null; contentRevision: number }>;
  comments: RemoteDesignComment[];
}
/** A page in `pages.list`: what the list shows, newest change first. */
export interface RemotePageSummary {
  id: string;
  title: string;
  parentId: string | null;
  pinned: boolean;
  /** Who made the last change: an agent's provider id, or null for the person. */
  editedBy: string | null;
  updatedAt: number;
  /** The first lines of its Markdown. */
  opening: string;
}
/** What `page.read` answers: the page and its Markdown from `offset`, in characters. */
export interface RemotePageChunk {
  id: string;
  title: string;
  parentId: string | null;
  editedBy: string | null;
  updatedAt: number;
  /** An agent's change waits for the person on the Mac. */
  reviewing: boolean;
  content: string;
  /** Characters in the whole page, so the phone knows when it has all of it. */
  total: number;
  done: boolean;
}
/** What `attachment.read` answers: one chunk of the file from `offset`, base64. */
export interface RemoteAttachmentChunk {
  data: string;
  size: number;
  mimeType: string;
  done: boolean;
}
/**
 * A phone's answers to a question request, keyed by question text: option
 * labels exactly as listed, plus the "Other" text, as the desktop card sends them.
 */
export const questionAnswersSchema = z
  .record(
    z.string().max(4000),
    z
      .object({
        selected: z.array(z.string().max(1000)).max(50),
        other: z.string().trim().max(4000).optional(),
      })
      .strict(),
  )
  .refine((answers) => Object.keys(answers).length <= 20);
export type RemoteQuestionAnswers = z.infer<typeof questionAnswersSchema>;
export const requestSchema = z.discriminatedUnion("method", [
  z.object({ id, method: z.literal("ping") }).strict(),
  z
    .object({
      id,
      method: z.literal("snapshot"),
      sessionId: id.optional(),
      before: z.number().int().nonnegative().optional(),
      historyRevision: id.optional(),
      /** The snapshot revision the phone already has; an equal one comes back as `unchanged`. */
      knownRevision: id.optional(),
      /** The phone's committed history: a matching prefix comes back as only what follows it. */
      tail: historyTailSchema.optional(),
    })
    .strict(),
  z.object({ id, method: z.literal("command.get"), commandId: id }).strict(),
  /** The app left or returned to the screen; while away the Mac keeps sending pushes. */
  z.object({ id, method: z.literal("presence"), background: z.boolean() }).strict(),
  z.object({ id, method: z.literal("options") }).strict(),
  /** The composer's "/" and "$" menus for a session, or for a new task in a project. */
  z
    .object({
      id,
      method: z.literal("capabilities"),
      provider: providerSchema,
      sessionId: id.optional(),
      projectId: id.optional(),
    })
    .strict(),
  z
    .object({
      id,
      method: z.literal("push.register"),
      deviceToken: z.string().regex(/^[a-f0-9]{64,200}$/),
      // The app's bundle id; the relay decides which topics it serves.
      topic: z.string().regex(/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/).max(155),
      environment: z.enum(["development", "production"]),
    })
    .strict(),
  // Read-only browsing of an authorized project's files.
  z
    .object({ id, method: z.literal("files.list"), projectId: id, path: z.string().max(1024).optional() })
    .strict(),
  z
    .object({ id, method: z.literal("files.search"), projectId: id, query: z.string().trim().min(1).max(200) })
    .strict(),
  z
    .object({ id, method: z.literal("files.read"), projectId: id, path: z.string().min(1).max(1024) })
    .strict(),
  // The Mac's Pages, to read: the list, and one page's Markdown from an offset.
  z.object({ id, method: z.literal("pages.list") }).strict(),
  z.object({ id, method: z.literal("page.read"), pageId: id, offset: z.number().int().nonnegative() }).strict(),
  // A picture or video a page shows, by the path its Markdown names (`<page id>.assets/…`).
  z
    .object({ id, method: z.literal("page.media"), pageId: id, path: z.string().min(1).max(1024), size: z.enum(["thumb", "full"]), offset: z.number().int().nonnegative() })
    .strict(),
  // The Mac's designs in the projects the phone may see: the list, one design with its comments,
  // a board as a picture (a thumbnail in one piece, the full board from an offset), and comments.
  z.object({ id, method: z.literal("designs.list") }).strict(),
  z.object({ id, method: z.literal("design.read"), documentId: id }).strict(),
  z
    .object({ id, method: z.literal("design.image"), documentId: id, boardId: id, size: z.enum(["thumb", "full"]), offset: z.number().int().nonnegative() })
    .strict(),
  z
    .object({
      id,
      method: z.literal("design.comment"),
      documentId: id,
      boardId: id,
      /** Replies to this thread; without it the comment starts a thread on the board. */
      commentId: id.optional(),
      /** The phone's id for the message, so a retry doesn't post it twice. */
      messageId: id,
      text: z.string().trim().min(1).max(4000),
    })
    .strict(),
  z.object({ id, method: z.literal("attachment.catalog"), sessionId: id, before: z.number().positive() }).strict(),
  z.object({ id, method: z.literal("attachment.resolve"), sessionId: id, path: z.string().min(1).max(4096),
    messageId: z.string().min(1).max(512).optional(), approve: z.boolean().optional() }).strict(),
  // A file attached to a message in a session the phone may read: a small picture of it, or its bytes.
  z
    .object({ id, method: z.literal("attachment.preview"), sessionId: id, attachmentId: id })
    .strict(),
  z
    .object({ id, method: z.literal("attachment.read"), sessionId: id, attachmentId: id, offset: z.number().int().nonnegative() })
    .strict(),
  z.object({ id, method: z.literal("attachment.cancel"), uploadId: id }).strict(),
  z
    .object({
      id,
      method: z.literal("attachment.chunk"),
      uploadId: id,
      name: z.string().trim().min(1).max(255),
      index: z.number().int().nonnegative().max(MAX_ZIP_CHUNKS - 1),
      total: z.number().int().positive().max(MAX_ZIP_CHUNKS),
      data: z.string().max(Math.ceil((ATTACHMENT_CHUNK_BYTES * 4) / 3) + 8),
    })
    .strict(),
  z
    .object({
      id,
      method: z.literal("create"),
      commandId: id,
      expiresAt: z.number(),
      projectId: id,
      provider: providerSchema,
      prompt: z.string().trim().max(32000),
      /** What the agent reads in place of the prompt (the prompt with what Aegis adds); the task shows the prompt. A Mac that predates it refuses the whole command. */
      brief: z.string().trim().min(1).max(64000).optional(),
      title: z.string().trim().min(1).max(120).optional(),
      settings: taskSettingsSchema.optional(),
      worktree: z.boolean().optional(),
      attachmentIds,
    })
    .strict(),
  z
    .object({
      id,
      method: z.literal("send"),
      commandId: id,
      expiresAt: z.number(),
      sessionId: id,
      prompt: z.string().trim().max(32000),
      settings: taskSettingsSchema.optional(),
      /** Into the running turn, as the desktop composer does; without it a busy session refuses. */
      steer: z.boolean().optional(),
      attachmentIds,
    })
    .strict(),
  z
    .object({
      id,
      method: z.literal("stop"),
      commandId: id,
      expiresAt: z.number(),
      sessionId: id,
      runId: id,
    })
    .strict(),
  z
    .object({
      id,
      method: z.literal("permission"),
      commandId: id,
      expiresAt: z.number(),
      sessionId: id,
      runId: id,
      requestId: id,
      /** On a plan: allow approves it, deny keeps planning. */
      decision: z.enum(["allow", "deny"]),
      /** Allow the same kind of request for the rest of this session too. */
      scope: z.literal("session").optional(),
      /** A question's answers, sent with allow. Only for permissions that carry `questions`. */
      answers: questionAnswersSchema.optional(),
    })
    .strict(),
  /** Decides on a workflow a listed chat started, as its in-chat board does: start or cancel the plan, answer, stop. */
  z
    .object({
      id,
      method: z.literal("workflow"),
      commandId: id,
      expiresAt: z.number(),
      workflowId: id,
      action: z.discriminatedUnion("type", [
        z.object({ type: z.literal("confirm"), expectedRevision: z.number().int().nonnegative() }).strict(),
        z.object({ type: z.literal("cancel"), expectedRevision: z.number().int().nonnegative() }).strict(),
        z
          .object({
            type: z.literal("answer"),
            expectedRevision: z.number().int().nonnegative(),
            optionId: id.optional(),
            text: z.string().trim().min(1).max(4000).optional(),
          })
          .strict()
          .refine((answer) => Boolean(answer.optionId) !== Boolean(answer.text)),
      ]),
    })
    .strict(),
]).refine(request => request.method !== "attachment.chunk" ||
  (request.index < request.total && (request.total <= 200 || attachmentExtension(request.name) === ".zip")),
).refine(
  // As in the desktop composer, an attachment alone is a valid message.
  (request) => (request.method !== "create" && request.method !== "send") ||
    request.prompt.length > 0 || Boolean(request.attachmentIds?.length),
  { message: "A task needs a prompt or an attachment." },
);
export type RemoteRequest = z.infer<typeof requestSchema>;
export type RemoteMutation = Extract<
  RemoteRequest,
  { commandId: string; expiresAt: number }
>;
export type RemoteProvider = z.infer<typeof providerSchema>;
export interface RemoteProject {
  id: string;
  name: string;
  /** Git repository: the desktop heading says "build" instead of "work on". */
  isRepo?: boolean;
  /**
   * Newer Macs: a conversation's own folder, not a project (the Aegis
   * conversation's, a bot's, a chat with no project). Its sessions are listed
   * like any other; no list offers the folder and nothing new starts there.
   */
  chat?: boolean;
}
/** Secret-free agent catalog from the host; the phone builds pickers from it. */
export interface RemoteAgentOptions {
  claude?: {
    defaultModel: string | null;
    options: string[];
    /** The rows of Claude Code's own model list (names, what aliases resolve to), when it answered. */
    listed?: Array<{ id: string; label?: string; resolvedModel?: string }>;
  };
  codex?: {
    defaultModel: string | null;
    defaultReasoningEffort: string | null;
    options: string[];
    availableModels: Array<{
      name: string;
      label?: string;
      enabled: boolean;
      isDefault: boolean;
      priority?: number | null;
      defaultReasoningEffort?: string | null;
      supportedReasoningLevels?: Array<{ effort: string; description?: string }>;
      supportsFastMode?: boolean;
    }>;
  };
  devin?: {
    defaultModel: string | null;
    availableModels: Array<{ id: string; label: string }>;
    /** Per model id; models whose levels could not be read are absent. */
    thoughtLevels: Record<string, RemoteDevinThoughtLevels>;
  };
  mimo?: {
    defaultModel: string | null;
    /** Reasoning levels are each model's variants; none means no control. */
    availableModels: Array<{ id: string; label: string; reasoningEfforts: string[] }>;
  };
  /** Same shape as Devin: thinking efforts are read per model over ACP. */
  minimax?: {
    defaultModel: string | null;
    availableModels: Array<{ id: string; label: string }>;
    /** Per model id; models whose efforts could not be read are absent. */
    thoughtLevels: Record<string, RemoteDevinThoughtLevels>;
  };
  /**
   * Newer Macs. Models and thinking levels as Devin's; the modes are agy's own,
   * listed as it names them, and Full Access is Aegis's (a launch option of agy).
   */
  antigravity?: {
    defaultModel: string | null;
    availableModels: Array<{ id: string; label: string }>;
    thoughtLevels: Record<string, RemoteDevinThoughtLevels>;
    modes: Array<{ id: string; label: string }>;
    defaultMode: string | null;
    /** This agy can be started with its skip-permissions option. */
    fullAccess: boolean;
  };
  bubble?: {
    defaultModel: string | null;
    options: string[];
    availableModels: Array<{
      name: string;
      label?: string;
      provider?: string | null;
      enabled: boolean;
      isDefault: boolean;
      reasoningLevels?: string[];
      defaultReasoningLevel?: string | null;
    }>;
  };
}
/** Slash commands and skills, as the desktop composer lists them. */
export interface RemoteCapabilities {
  /** `source` "default" is a built-in Aegis knows; others come from the agent. */
  commands: { name: string; description: string; source: "default" | "session" | "acp"; submitOnSelect?: boolean; inputHint?: string }[];
  skills: { name: string; title: string; description?: string; source: "user" | "project" | "plugin" }[];
}
export interface RemoteFileEntry {
  name: string;
  /** Relative to the project root, with forward slashes. */
  path: string;
  kind: "dir" | "file";
}
export interface RemoteFileContent {
  path: string;
  size: number;
  /** Null for binary files. */
  text: string | null;
  truncated: boolean;
}
/** Devin thinking levels for one model; empty when the model has none. */
export interface RemoteDevinThoughtLevels {
  levels: Array<{ id: string; label: string }>;
  defaultLevel: string | null;
}
export interface RemoteAttachment {
  attachmentId: string;
  name: string;
  size: number;
  kind: "file" | "image";
  mimeType: string;
}
/**
 * Where a task stands, as the desktop sidebar and My Tasks say it: it waits on
 * the person, runs, has a result to look at, or is done.
 */
export const REMOTE_TASK_STATES = ["needs-input", "running", "review", "completed"] as const;
export type RemoteTaskState = (typeof REMOTE_TASK_STATES)[number];
export interface RemoteSession {
  id: string;
  projectId: string;
  title: string;
  provider: string;
  status: string;
  updatedAt: number;
  /** Newer devices: when the task was made. Without it the device that lists the task takes `updatedAt` for it. */
  createdAt?: number;
  runId: string | null;
  /** Provider the session was handed off from, when it changed agents. */
  handoffSourceProvider?: string | null;
  /**
   * Newer Macs: the bot (`RemoteState.bots`) that looks after this task, one it
   * was given or one it started itself. Not on a bot's own conversation.
   */
  botId?: string;
  /**
   * Newer Macs: where the task stands, once the desktop has worked it out (it
   * reads pull requests, worktrees and what was read, which only its window
   * knows). A device shows a pending approval and a run from `status` first:
   * this can be a moment behind them.
   */
  state?: RemoteTaskState;
  /** Newer Macs: the task's number on that Mac (`#128`), the handle the person and the bots name it by. */
  number?: number;
  /**
   * Newer Macs: the folders whose files a turn's changes card lists (the task's own and the
   * worktree its agent moved its work into), as the desktop's card does. Without them a
   * device lists every file the turn touched.
   */
  changeRoots?: string[];
  /** Newer Macs: who gave a bot this task, when Aegis or an automation did ("Aegis", the automation's name). */
  giver?: string;
  /** The session's current agent settings, used as follow-up defaults. */
  settings?: RemoteTaskSettings;
  /**
   * Newer Macs: the settings a message to this session may leave out, because
   * the session keeps them, also across a restart of its agent (older Macs put
   * a missing permission mode back on the agent's default). Each is said in
   * `settings` whenever it is set, and `updatedAt` rises when one changes. A
   * sender can then say only what it means to change, and must still say the
   * others: which fields these are depends on the agent.
   */
  keepsSettings?: Array<keyof RemoteTaskSettings>;
  /** Pinned in the desktop sidebar. */
  pinned?: boolean;
}
export interface RemoteMessage {
  /** This turn reports another device. No onward file delegation. */
  foreignPictures?: boolean;
  inlinePictures?: { id: string; name: string }[];
  id: string;
  role: "user" | "assistant" | "tool" | "system";
  text: string;
  streaming?: boolean;
  /** Host timestamp (ms) when known. */
  at?: number;
  /**
   * Size-bounded copy of the desktop stream message. The phone rebuilds the
   * desktop trace from these; `text` stays as a fallback for older hosts.
   */
  raw?: unknown;
}
/** A question the agent asks, as the desktop's question card shows it. */
export interface RemoteQuestion {
  question: string;
  header?: string;
  options: Array<{ label: string; description?: string }>;
  multiSelect?: boolean;
}
export interface RemotePermission {
  requestId: string;
  sessionId: string;
  runId: string;
  toolName: string;
  detail: string;
  /** Allow without anything else. False for questions and plans, so older phones send them to the Mac. */
  canApprove: boolean;
  /** The tool's input, for a desktop that draws its own approval card. Omitted when large. */
  input?: unknown;
  /**
   * The agent is asking. Answered with allow plus `answers`; every question
   * takes its listed options and free "Other" text, as on the desktop.
   */
  questions?: RemoteQuestion[];
  /** A plan to approve (allow) or keep planning on (deny). A truncated plan is approved on the Mac. */
  plan?: { markdown: string; truncated?: boolean };
}
export interface RemoteSnapshot {
  protocol: typeof REMOTE_PROTOCOL;
  hostBootId: string;
  machineName: string;
  environment: RemoteEnvironment;
  serverTime: number;
  projects: RemoteProject[];
  sessions: RemoteSession[];
  permissions: RemotePermission[];
  bots?: RemoteBot[];
  mainBotSessionId?: string;
  waits?: RemoteWait[];
  workflowCards?: string[];
  workflows?: RemoteWorkflow[];
  members?: RemoteSession[];
  sessionId?: string;
  messages?: RemoteMessage[];
  before?: number | null;
  revision: string;
  historyRevision?: string;
  /** Event phones only: committed messages in the session (the live message excluded). */
  historyCount?: number;
  /** Event phones only: `messages` follow the phone's `tail` from this index; keep its own `before`. */
  appendFrom?: number;
  /** Event phones only: the last event sent before this snapshot; later events build on it. */
  seq?: number;
}
/**
 * A workflow a listed chat started, as its in-chat board shows it: the run
 * without its definition or folders. `name` is the planner's short title.
 */
export type RemoteWorkflow = Omit<WorkflowRunView, "spec" | "cwd" | "isolated" | "goal" | "parent"> & {
  name: string | null;
  parent: Pick<WorkflowParent, "sessionId" | "toolUseId" | "provider"> | null;
};
/**
 * A bot on the Mac, as the desktop sidebar lists it. Its conversation is one
 * of `sessions`; its tasks are the sessions that name it in `botId`.
 */
export interface RemoteBot {
  id: string;
  /** The conversation that is the bot. */
  sessionId: string;
  name: string;
  /** Its role in a word or two; empty when it has none. */
  role: string;
  /** Its face, by the desktop's names (src/shared/bots.ts). A device draws its own for a name it does not know. */
  avatarShape: string;
  avatarColor: string;
}
/**
 * Something the Aegis conversation waits for (a time, a pull request, an
 * Actions run), as its lines in that conversation show it.
 */
export interface RemoteWait {
  /** `w12`, as the wait_for call's result names it. */
  id: string;
  label: string;
  kind: "time" | "pr" | "run";
  /** `owner/repo#12`; empty for a time alone. */
  target: string;
  status: "waiting" | "fired" | "delivered" | "cancelled" | "expired";
  /** How what it waits for stood at the last look, in a few words. */
  stands: string | null;
  /** Its deadline, when it has one. */
  by: number | null;
  /** Why it cannot be looked at now. */
  problem: string | null;
  /** How it ended, once it has. */
  ended: { at: number; summary: string } | null;
  /** What Aegis read from GitHub when it ended, line by line, and when. */
  facts: string[];
  readAt: number | null;
}
/** The session list part of a snapshot, as an event carries it. */
/** The Mac's theme accent for each appearance, as `#rrggbb`; the phone uses the one for its own. */
export interface RemoteAccent {
  light: string;
  dark: string;
}
export interface RemoteState {
  projects: RemoteProject[];
  sessions: RemoteSession[];
  permissions: RemotePermission[];
  /**
   * Newer Macs: the bots whose conversation is listed, in the desktop's order;
   * empty when there are none. A Mac that leaves it out does not say who owns a task.
   */
  bots?: RemoteBot[];
  /** Newer Macs: the Aegis conversation (the main bot), when it is listed. */
  mainBotSessionId?: string;
  /** Newer Macs, with the Aegis conversation listed: what it waits for, and waits that ended lately. */
  waits?: RemoteWait[];
  /** Newer Macs: the listed tasks whose workflow waits for the person to start it, which the Aegis conversation shows as cards. */
  workflowCards?: string[];
  /** Newer Macs, once the window has said: the theme's accent. */
  accent?: RemoteAccent;
  /** Newer Macs: workflows the listed chats started, newest first. */
  workflows?: RemoteWorkflow[];
  /**
   * Newer Macs: the workflows' member and planner sessions. Off the task list
   * like on the desktop, but they open from a workflow's steps and take approvals.
   */
  members?: RemoteSession[];
}
/**
 * Pushed to phones with the events feature, at most every 50 ms. `seq` counts
 * up by one per event on a connection; a gap means the phone refreshes.
 */
export interface RemoteEvent {
  type: "event";
  seq: number;
  state?: RemoteState;
  /** The subscribed session's committed history: appended after `appendFrom`, or replaced. */
  history?: {
    sessionId: string;
    messages: RemoteMessage[];
    appendFrom?: number;
    before?: number | null;
    count: number;
    revision: string;
  };
  /** Streamed text not yet committed: `append` to what the phone has, or replace with `text` (null clears). */
  live?: { sessionId: string; append?: string; text?: string | null };
}
/** Addresses on the Mac's own networks where a phone can skip the relay. */
export interface RemoteLan {
  port: number;
  addresses: string[];
}
export interface CommandResult {
  commandId: string;
  state: "accepted" | "completed" | "rejected" | "unknown";
  sessionId?: string;
  error?: string;
}
export const pairingSchema = z
  .object({
    version: z.literal(1),
    environment: environmentSchema,
    relay: z.string().url(),
    room: z.string().regex(/^[a-f0-9]{32}$/),
    routeToken: z.string().min(32).max(128),
    hostPeerId: z.string().min(20).max(160),
    invite: z.string().min(32).max(128).optional(),
    expiresAt: z.number().optional(),
    name: z.string().max(100),
  })
  .strict();
export type Pairing = z.infer<typeof pairingSchema>;
export function parsePairing(value: string): Pairing {
  const raw = value.trim();
  const data = pairingSchema.parse(
    JSON.parse(
      raw.startsWith("{")
        ? raw
        : decodeURIComponent(new URL(raw).hash.slice(1)),
    ),
  );
  const url = new URL(data.relay);
  if (
    url.protocol !== "wss:" &&
    !(
      url.protocol === "ws:" &&
      ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
    )
  )
    throw new Error("Relays must use WSS");
  if (data.invite && (!data.expiresAt || data.expiresAt < Date.now()))
    throw new Error("This pairing link has expired. Create a new one.");
  return data;
}
