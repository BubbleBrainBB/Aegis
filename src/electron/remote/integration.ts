import { app, dialog, nativeImage, safeStorage, type BrowserWindow } from "electron";
import { existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from "fs";
import { basename, join, sep } from "path";
import { createHash } from "crypto";
import * as sessions from "../libs/session-store";
import { canonicalProjectPath } from "../libs/project-paths";
import { ipcMainHandle } from "../util";
import { RemoteGateway, type RemoteRuntime } from "./gateway";
import { RemoteJournal } from "./journal";
import { describeError } from "./log-error";
import { defaultRelay } from "./relay-auth";
import { projectMessages } from "../../shared/remote/projection";
import { guardLegacyLookups } from "../libs/main-bot/report-images";
import { MAIN_BOT_ROLE, stripMainBotHandoffTurns } from "../../shared/main-bot";
import { parseTurnReport } from "../../shared/turn-report";
import { ATTACHMENT_CHUNK_BYTES, taskSettingsSchema, type RemoteAccent, type RemoteAgentOptions, type RemoteDesign, type RemoteDesignComment, type RemoteDesignSummary, type RemoteSession, type RemoteTaskState } from "../../shared/remote/protocol";
import { parseTaskStates, sameTaskStates } from "../../shared/remote/task-state";
import { parseAccent, sameAccent } from "../../shared/remote/accent";
import { MAX_ATTACHMENT_BYTES } from "../../shared/attachment-policy";
import { resolveComputerUseArtifact } from "../libs/codex-computer-use";
import { getPageStore, pageFilesRoot } from "../libs/pages";
import { pageMediaFile } from "./page-media";
import { getDesignRepository, previewDesign } from "../design/service";
import { remoteComment, remoteDesign } from "../../shared/remote/designs";
import type { SessionRow } from "../types";
import type { WorkflowAction, WorkflowActionResult, WorkflowRunView } from "../../shared/workflow";
import type { ClientEvent, ServerEvent } from "../../shared/types";
import { keptSettings, sessionTaskSettings } from "./task-payload";
export { codexLevelHere, remoteTaskPayload, sessionTaskSettings } from "./task-payload";
import { getClaudeModelConfigWithCatalog } from "../libs/claude-settings";
import { getCodexModelConfig } from "../libs/codex-settings";
import { getBubbleModelConfig } from "../libs/bubble-settings";
import { getDevinModelConfig, getDevinThoughtLevels } from "../libs/devin-cli";
import { getMimoModelConfig } from "../libs/mimo-cli";
import { getMinimaxModelConfig, getMinimaxThinkingEfforts } from "../libs/minimax-cli";
import { getAntigravityModelConfig, getAntigravityThoughtLevels } from "../libs/antigravity-cli";
import { createZipUploads, importAttachmentBytes } from "../libs/file-attachments";
import { PictureClient } from "./picture-client";
import { resolveDeepseekAttachmentHome } from "../libs/provider/deepseek-images";
import { checkPicture, digest, PictureFiles } from "./picture-files";
import { attachmentPreview, fittedJpeg } from "./attachment-preview";
import { composerCapabilities } from "./capabilities";
import { isRemoteSessionId, RemoteHostBridge, type SavedHosts } from "./host-bridge";
export { codexReferences } from "./capabilities";

/** Devin's catalog with thinking levels per model (both cached by devin-cli). */
async function devinOptions(): Promise<RemoteAgentOptions["devin"] | null> {
  const config = await getDevinModelConfig();
  if (!config.availableModels.length) return null;
  const thoughtLevels: NonNullable<RemoteAgentOptions["devin"]>["thoughtLevels"] = {};
  // Each uncached model is probed through Devin's ACP session; stop waiting
  // after a few seconds so the phone's pickers still load.
  await Promise.race([
    Promise.all(
      config.availableModels.map(async ({ id }) => {
        const levels = await getDevinThoughtLevels(id);
        thoughtLevels[id] = { levels: levels.levels, defaultLevel: levels.defaultLevel };
      }),
    ),
    new Promise((resolve) => setTimeout(resolve, 8000)),
  ]);
  return { defaultModel: config.defaultModel, availableModels: config.availableModels, thoughtLevels };
}

/** MiMo's catalog; reasoning levels ride on each model (cached by mimo-cli). */
async function mimoOptions(): Promise<RemoteAgentOptions["mimo"] | null> {
  const config = await getMimoModelConfig();
  if (!config.availableModels.length) return null;
  return {
    defaultModel: config.defaultModel,
    availableModels: config.availableModels.map(({ id, label, reasoningEfforts }) => ({ id, label, reasoningEfforts })),
  };
}

/** MiniMax Code's catalog with thinking efforts per model (both cached by minimax-cli). */
async function minimaxOptions(): Promise<RemoteAgentOptions["minimax"] | null> {
  const config = await getMinimaxModelConfig();
  if (!config.availableModels.length) return null;
  const thoughtLevels: NonNullable<RemoteAgentOptions["minimax"]>["thoughtLevels"] = {};
  await Promise.race([
    Promise.all(
      config.availableModels.map(async ({ id }) => {
        const efforts = await getMinimaxThinkingEfforts(id);
        if (efforts.failed) return;
        thoughtLevels[id] = { levels: efforts.levels, defaultLevel: efforts.defaultLevel };
      }),
    ),
    new Promise((resolve) => setTimeout(resolve, 8000)),
  ]);
  return { defaultModel: config.defaultModel, availableModels: config.availableModels, thoughtLevels };
}

/** Antigravity's catalog: its models with their thinking levels, and the modes agy offers (all cached by antigravity-cli). */
async function antigravityOptions(): Promise<RemoteAgentOptions["antigravity"] | null> {
  const config = await getAntigravityModelConfig();
  if (!config.availableModels.length) return null;
  const thoughtLevels: NonNullable<RemoteAgentOptions["antigravity"]>["thoughtLevels"] = {};
  await Promise.race([
    Promise.all(
      config.availableModels.map(async ({ id }) => {
        const levels = await getAntigravityThoughtLevels(id);
        if (levels.failed) return;
        thoughtLevels[id] = { levels: levels.levels, defaultLevel: levels.defaultLevel };
      }),
    ),
    new Promise((resolve) => setTimeout(resolve, 8000)),
  ]);
  return {
    defaultModel: config.defaultModel,
    availableModels: config.availableModels.map(({ id, label }) => ({ id, label })),
    thoughtLevels,
    modes: config.modes.map(({ id, label }) => ({ id, label })),
    defaultMode: config.defaultMode,
    fullAccess: config.fullAccess,
  };
}

async function agentOptions(): Promise<RemoteAgentOptions> {
  const [claude, bubble, devin, mimo, minimax, antigravity] = await Promise.all([
    getClaudeModelConfigWithCatalog().catch(() => null),
    getBubbleModelConfig().catch(() => null),
    devinOptions().catch(() => null),
    mimoOptions().catch(() => null),
    minimaxOptions().catch(() => null),
    antigravityOptions().catch(() => null),
  ]);
  let codex: ReturnType<typeof getCodexModelConfig> | null = null;
  try {
    codex = getCodexModelConfig();
  } catch {
    codex = null;
  }
  return {
    ...(claude ? { claude: { defaultModel: claude.defaultModel, options: claude.options, listed: claude.listed } } : {}),
    ...(codex
      ? {
          codex: {
            defaultModel: codex.defaultModel,
            defaultReasoningEffort: codex.defaultReasoningEffort,
            options: codex.options,
            availableModels: codex.availableModels.map((m) => ({
              name: m.name,
              label: m.label,
              enabled: m.enabled,
              isDefault: m.isDefault,
              defaultReasoningEffort: m.defaultReasoningEffort,
              supportedReasoningLevels: m.supportedReasoningLevels,
              supportsFastMode: m.supportsFastMode,
              priority: m.priority,
            })),
          },
        }
      : {}),
    ...(devin ? { devin } : {}),
    ...(mimo ? { mimo } : {}),
    ...(minimax ? { minimax } : {}),
    ...(antigravity ? { antigravity } : {}),
    ...(bubble
      ? {
          bubble: {
            defaultModel: bubble.defaultModel,
            options: bubble.options,
            availableModels: bubble.availableModels.map((m) => ({
              name: m.name,
              label: m.label,
              provider: m.provider,
              enabled: m.enabled,
              isDefault: m.isDefault,
              reasoningLevels: m.reasoningLevels,
              defaultReasoningLevel: m.defaultReasoningLevel,
            })),
          },
        }
      : {}),
  };
}
let gateway: RemoteGateway | undefined;
/** The workflow service, once it is set up (after the gateway). */
let workflowRemote:
  | { list(): WorkflowRunView[]; act(action: WorkflowAction): Promise<WorkflowActionResult>; ownsHiddenSession(id: string): boolean }
  | undefined;
export function setRemoteWorkflows(service: NonNullable<typeof workflowRemote>) {
  workflowRemote = service;
  // A phone may have read the list before workflows were set up.
  gateway?.listChanged();
}
export function captureRemoteEvent(event: ServerEvent) {
  gateway?.capture(event);
}
/** The session list changed outside session events (archive, unarchive, a bot or whose a task is). */
export function remoteListChanged() {
  gateway?.listChanged();
}
/** Where each task stands, as the window last worked it out. */
let taskStates: ReadonlyMap<string, RemoteTaskState> = new Map();
let accent: RemoteAccent | null = null;

/** Whether `path` is a file in the app's own attachment copies (file-attachments.ts), following links. */
function attachmentCopy(path: string): boolean {
  try {
    const root = realpathSync(join(app.getPath("userData"), "attachments")) + sep;
    const actual = realpathSync(path);
    return actual === path && actual.startsWith(root) && lstatSync(actual).isFile();
  } catch {
    return false;
  }
}

/** Only app-owned copies and verified provider snapshots are tool attachments.
 * An image-looking name in arbitrary tool output grants no file access. */
function savedPicture(path: string, id: string): boolean {
  const match = /^deepseek-image:([0-9a-f]{64})$/.exec(id);
  const extension = /\.(png|jpe?g|webp|gif)$/i.exec(path)?.[1]?.toLowerCase();
  if (!extension) return false;
  try {
    if (match) {
      if (path !== join(resolveDeepseekAttachmentHome(), "previews", match[1] + "." + extension)) return false;
    } else if (!attachmentCopy(path)) return false;
    const stats = lstatSync(path);
    if (realpathSync(path) !== path || !stats.isFile() || stats.size <= 0 || stats.size > MAX_ATTACHMENT_BYTES) return false;
    const bytes = readFileSync(path);
    checkPicture(bytes, "image/" + (extension === "jpg" ? "jpeg" : extension));
    return !match || digest(bytes) === match[1];
  } catch { return false; }
}

export function closeRemoteGateway() {
  gateway?.close();
  hostBridge?.close();
}
let hostBridge: RemoteHostBridge | undefined;
export { isRemoteSessionId };
export const remoteHostSessions = () => hostBridge?.sessions() ?? [];
/** For the main bot: the Macs this one controls, and the same actions the chat UI has on their sessions. */
export const remoteHostOverview = () => hostBridge?.overview() ?? [];
export const remoteHostAgents = (id: string) => hostBridge!.agents(id);
export const createRemoteTask = (id: string, input: Parameters<RemoteHostBridge["createTask"]>[1]) =>
  hostBridge ? hostBridge.createTask(id, input) : Promise.resolve({ error: "This device is no longer connected." });
export const sendToRemoteTask = (id: string, prompt: string) =>
  hostBridge ? hostBridge.sendTo(id, prompt) : Promise.resolve({ error: "This device is no longer connected." });
export const stopRemoteTask = (id: string) =>
  hostBridge ? hostBridge.stopTask(id) : Promise.resolve({ error: "This device is no longer connected." });
export const readRemoteTask = (id: string) => hostBridge!.read(id);
export const handleRemoteHostEvent = (event: ClientEvent) => hostBridge?.handleClientEvent(event) ?? false;
export const loadOlderRemoteHistory = (id: string, cursor: string) => hostBridge!.older(id, cursor);
/** Other Macs this one controls, kept in the keychain-encrypted store beside the gateway's. */
export function setupRemoteHosts(emit: (event: ServerEvent) => void, listChanged: () => void) {
  const file = join(app.getPath("userData"), "remote-hosts.enc");
  const empty: SavedHosts = { hosts: [] };
  hostBridge = new RemoteHostBridge({
    pictures: new PictureClient(join(app.getPath("userData"), "remote-picture-cache"), () => app.getPath("downloads")),
    load: () => {
      if (!existsSync(file) || !safeStorage.isEncryptionAvailable()) return empty;
      try {
        return JSON.parse(safeStorage.decryptString(readFileSync(file)));
      } catch {
        return empty;
      }
    },
    save: (saved) => {
      if (!safeStorage.isEncryptionAvailable()) throw new Error("System keychain is unavailable");
      writeFileSync(file, safeStorage.encryptString(JSON.stringify(saved)), { mode: 0o600 });
    },
    createIdentity: () => (require(join(__dirname, "secure-channel.cjs")) as typeof import("../../shared/remote/secure-channel")).createIdentity(),
    environment: app.isPackaged ? "production" : "development",
    emit,
    listChanged,
  });
  ipcMainHandle("remote-hosts", async (_event, action: string, payload: any) => {
    if (action === "list") return hostBridge!.list();
    if (action === "picture-catalog" && isRemoteSessionId(payload?.sessionId) && Number.isFinite(payload.before)) {
      return hostBridge!.catalog(payload.sessionId, payload.before);
    }
    if (action === "picture") {
      const p = payload?.picture;
      if (!isRemoteSessionId(p?.sessionId) || typeof p.name !== "string" || !["preview", "open", "save", "import"].includes(payload.action)
        || (p.path != null && typeof p.path !== "string") || (p.attachmentId != null && typeof p.attachmentId !== "string")) return { error: "INVALID_REQUEST" };
      return hostBridge!.picture(p, payload.action);
    }
    if (action === "add" && typeof payload?.link === "string") return hostBridge!.add(payload.link);
    if (action === "remove" && typeof payload?.id === "string") return hostBridge!.remove(payload.id);
    if (action === "retry" && typeof payload?.id === "string") return hostBridge!.retry(payload.id);
    if (action === "agents" && typeof payload?.id === "string") return hostBridge!.agents(payload.id);
    if (action === "choose" && typeof payload?.sessionId === "string") {
      const parsed = taskSettingsSchema.safeParse(payload.settings ?? {});
      if (!parsed.success) throw new Error("Invalid task settings");
      // A cleared field arrives as undefined, which the parse drops: put it back.
      const cleared = Object.keys(payload.settings ?? {}).filter((key) => payload.settings[key] === undefined && key in taskSettingsSchema.shape);
      return hostBridge!.choose(payload.sessionId, { ...parsed.data, ...Object.fromEntries(cleared.map((key) => [key, undefined])) });
    }
    throw new Error("Unknown remote host action");
  });
  hostBridge.start();
}
export function setupRemoteIPC(
  window: BrowserWindow,
  actions: Pick<
    RemoteRuntime,
    "start" | "send" | "stop" | "permission" | "hasPermission" | "refuseStart" | "bots"
  > & { hasBackgroundWork(id: string): boolean },
) {
  const file = join(app.getPath("userData"), "remote-companion.enc");
  const projectId = (path: string) =>
    createHash("sha256")
      .update(canonicalProjectPath(path))
      .digest("hex")
      .slice(0, 32);
  const listProjects = () => {
    const listed = sessions.listSessions().filter((s) => s.hidden_from_threads !== 1 && (s.project_cwd || s.cwd));
    // A folder only conversations with no project live in (the Aegis conversation's,
    // a bot's own, a chat's) is no project, as on the desktop (session-store listProjects).
    const projects = new Set(listed.filter((s) => s.is_chat !== 1).map((s) => (s.project_cwd || s.cwd)!));
    return [...new Set(listed.map((s) => (s.project_cwd || s.cwd)!))].map((path) => ({
      id: projectId(path),
      name: basename(path),
      path,
      isRepo: existsSync(join(path, ".git")),
      ...(projects.has(path) ? {} : { chat: true }),
    }));
  };
  // Designs in the projects the phone lists (not a chat's own folder): the list, one design,
  // its boards as pictures, and the person's comments. A design is read and drawn through the
  // chat that made it, which may always read it.
  const designProjects = () =>
    new Map(listProjects().filter((p) => !p.chat).map((p) => [p.path.replace(/[\\/]+$/, ""), p.name]));
  // Every design's summary reads the design: kept half a minute, as a board's picture comes in many requests.
  let designList: { at: number; list: ReturnType<ReturnType<typeof getDesignRepository>["listAll"]> } | null = null;
  const allDesigns = () => {
    if (!designList || Date.now() - designList.at > 30_000) designList = { at: Date.now(), list: getDesignRepository().listAll(1000) };
    return designList.list;
  };
  const designHead = (documentId: string) => {
    const summary = allDesigns().find((d) => d.id === documentId);
    if (!summary || summary.kind === "project" || !summary.project || !designProjects().has(summary.project)) return null;
    return summary;
  };
  const designs = (): RemoteDesignSummary[] => {
    const repo = getDesignRepository();
    const projects = designProjects();
    const several = projects.size > 1;
    designList = null;
    return allDesigns()
      .slice(0, 200)
      .filter((d) => d.kind !== "project" && d.project && projects.has(d.project))
      .map((d) => {
        const doc = repo.read(d.sessionId, d.id);
        const cover = [...doc.boards].sort((a, b) => a.y - b.y || a.x - b.x)[0];
        return {
          id: d.id,
          title: d.title,
          updatedAt: d.updatedAt,
          boardCount: d.boardCount,
          openComments: repo.comments(d.sessionId, d.id).filter((c) => c.status !== "resolved").length,
          project: several ? (projects.get(d.project!) ?? null) : null,
          coverBoardId: cover?.id ?? null,
        };
      });
  };
  const design = (documentId: string): RemoteDesign | null => {
    const head = designHead(documentId);
    if (!head) return null;
    const repo = getDesignRepository();
    return remoteDesign(repo.read(head.sessionId, documentId), repo.comments(head.sessionId, documentId));
  };
  // A drawn board is kept until it changes: the key holds its content revision.
  const drawn = new Map<string, { mimeType: string; bytes: Buffer }>();
  const designImage = async (documentId: string, boardId: string, size: "thumb" | "full") => {
    const head = designHead(documentId);
    if (!head) return null;
    const doc = getDesignRepository().read(head.sessionId, documentId);
    const board = doc.boards.find((b) => b.id === boardId);
    if (!board) return null;
    const key = `${documentId}:${boardId}:${board.contentRevision}:${size}`;
    const known = drawn.get(key);
    if (known) return known;
    const full = size === "full";
    const preview = await previewDesign(head.sessionId, documentId, boardId, doc.revision, undefined, full ? 2400 : 640, full ? 2 : 1, false);
    const png = Buffer.from(preview.dataUrl.split(",")[1] ?? "", "base64");
    let image: { mimeType: string; bytes: Buffer } = { mimeType: "image/png", bytes: png };
    if (!full) {
      // A thumbnail in one message: a JPEG, smaller until it fits.
      const jpeg = fittedJpeg(nativeImage.createFromBuffer(png));
      if (!jpeg) return null;
      image = { mimeType: "image/jpeg", bytes: jpeg };
    }
    drawn.set(key, image);
    if (drawn.size > 48) drawn.delete(drawn.keys().next().value!);
    return image;
  };
  const designComment = (input: { documentId: string; boardId: string; commentId?: string; messageId: string; text: string }): RemoteDesignComment => {
    const head = designHead(input.documentId);
    if (!head) throw new Error("NOT_FOUND");
    const repo = getDesignRepository();
    const author = { kind: "user" as const };
    if (input.commentId)
      return remoteComment(repo.reply(head.sessionId, { documentId: input.documentId, commentId: input.commentId, id: input.messageId, text: input.text, author }));
    const doc = repo.read(head.sessionId, input.documentId);
    const board = doc.boards.find((b) => b.id === input.boardId);
    if (!board) throw new Error("NOT_FOUND");
    return remoteComment(
      repo.comment(head.sessionId, { documentId: input.documentId, boardId: board.id, contentRevision: board.contentRevision, text: input.text, anchor: {}, id: input.messageId, author }),
    );
  };
  const toRemoteSession = (s: SessionRow): RemoteSession => ({
    id: s.id,
    projectId: projectId(s.project_cwd || s.cwd!),
    title: s.title,
    provider: s.provider || "claude",
    status: s.status,
    updatedAt: s.updated_at,
    createdAt: s.created_at,
    runId: null,
    handoffSourceProvider: s.handoff_source_provider,
    pinned: s.pinned === 1,
    settings: sessionTaskSettings(s),
    keepsSettings: keptSettings(s.provider),
    ...(taskStates.has(s.id) ? { state: taskStates.get(s.id) } : {}),
    ...(typeof s.task_number === "number" ? { number: s.task_number } : {}),
    changeRoots: [s.cwd, s.agent_worktree_path].filter((root): root is string => !!root),
  });
  // The window says where each task stands whenever that changes (RemoteTaskStates.tsx).
  ipcMainHandle("remote-task-states", async (_event, value: unknown) => {
    const next = parseTaskStates(value);
    if (sameTaskStates(taskStates, next)) return;
    taskStates = next;
    gateway?.listChanged();
  });
  // And the theme's accent, whenever the theme changes (RemoteAccent.tsx).
  ipcMainHandle("remote-accent", async (_event, value: unknown) => {
    const next = parseAccent(value);
    if (!next || sameAccent(accent, next)) return;
    accent = next;
    gateway?.listChanged();
  });
  const get = () => {
    if (gateway) return gateway;
    if (!safeStorage.isEncryptionAvailable())
      throw new Error("System keychain is unavailable");
    const journal = new RemoteJournal(
      file,
      (value) => safeStorage.encryptString(value).toString("base64"),
      (value) => safeStorage.decryptString(Buffer.from(value, "base64")),
    );
    const pictures = new PictureFiles(join(app.getPath("userData"), "task-pictures"), async (peer, task, expected) => {
      const choice = await dialog.showOpenDialog({
        title: "Share one task image with a paired Mac",
        message: `Share a copy with paired devices for “${task}” (requested by ${peer}). Select only this file:\n${expected}`,
        buttonLabel: "Share this image", properties: ["openFile", "noResolveAliases"],
        filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "gif", "webp"] }],
      });
      return choice.canceled ? undefined : choice.filePaths[0];
    });
    gateway = new RemoteGateway(journal, {
      pictures,
      workingDirectory: id => sessions.getSession(id)?.cwd ?? "",
      ...actions,
      environment: app.isPackaged ? "production" : "development",
      // Phones on this Mac's network connect directly; AEGIS_REMOTE_LAN=0 keeps them on the relay.
      ...(process.env.AEGIS_REMOTE_LAN === "0" ? { lan: false as const } : {}),
      projects: listProjects,
      accent: () => accent,
      designs,
      design,
      designImage,
      designComment,
      pages: () => {
        const store = getPageStore();
        return { pages: store.list(), previews: store.previews() };
      },
      page: (id) => getPageStore().read(id),
      pageMedia: (pageId, path) => pageMediaFile(pageFilesRoot(), pageId, path),
      attachmentReadable: attachmentCopy,
      imageReadable: savedPicture,
      computerUseFrame: (sessionId, sha256) => {
        const frame = resolveComputerUseArtifact(app.getPath("userData"), sessionId, sha256);
        return frame ? { path: frame.path, mimeType: frame.mimeType } : null;
      },
      attachmentPreview,
      options: agentOptions,
      capabilities: (provider, projectPath, sessionId) => {
        // A worktree session's own folder holds its project skills.
        const cwd = (sessionId && sessions.getSession(sessionId)?.cwd) || projectPath;
        return composerCapabilities(provider, cwd, sessionId ? sessions.getSessionHistory(sessionId) : []);
      },
      attach: (name, data) => importAttachmentBytes(name, data),
      zipUploads: createZipUploads(ATTACHMENT_CHUNK_BYTES),
      sessions: () => {
        // The desktop sidebar's list: archived sessions stay off the phone too.
        const organization = sessions.getSessionOrganization().sessions;
        return sessions
          .listSessions()
          .filter(
            (s) =>
              s.hidden_from_threads !== 1 &&
              !!s.cwd &&
              s.session_origin === "aegis" &&
              !organization[s.id]?.archived,
          )
          .map(toRemoteSession);
      },
      memberSession: (id) => {
        if (!workflowRemote?.ownsHiddenSession(id)) return null;
        const row = sessions.getSession(id);
        return row?.cwd ? toRemoteSession(row) : null;
      },
      workflows: () => workflowRemote?.list() ?? null,
      workflowAction: (action) =>
        workflowRemote ? workflowRemote.act(action) : Promise.resolve({ ok: false as const, error: "Workflows aren’t ready on this Mac yet." }),
      quietTurn: (id) => {
        const outcome = parseTurnReport(sessions.getSession(id)?.turn_report)?.outcome;
        return outcome === "nothing_to_do" || (outcome === "in_progress" && actions.hasBackgroundWork(id));
      },
      history: (id) => {
        const row = sessions.getSession(id);
        const raw = sessions.getSessionHistory(id);
        return projectMessages(row?.session_role === MAIN_BOT_ROLE ? guardLegacyLookups(stripMainBotHandoffTurns(raw)) : raw, (data, mime, frames) => pictures.inline(id, data, mime, frames));
      },
      confirm: async (name, peerId) => {
        const result = await dialog.showMessageBox(window, {
          type: "question",
          title: "Connect device",
          message: `Allow “${name}” to use Aegis on this Mac?`,
          detail: `Check that the other device shows this device ID:\n${peerId}\n\nOnce allowed, it can see all your projects and sessions, start and stop tasks, and answer approvals.`,
          buttons: ["Don’t Allow", "Allow"],
          defaultId: 0,
          cancelId: 0,
        });
        return result.response === 1;
      },
    });
    return gateway;
  };
  ipcMainHandle(
    "remote-companion",
    async (_event, action: string, payload: any) => {
      switch (action) {
        case "status":
          return gateway
            ? gateway.describe()
            : {
                status: "disabled",
                enabled: false,
                environment: app.isPackaged ? "production" : "development",
                relay: "",
                defaultRelay: defaultRelay(),
                projects: listProjects().map(({ id, name }) => ({ id, name })),
                devices: [],
              };
        case "configure":
          if (typeof payload?.relay !== "string" || typeof payload?.token !== "string")
            throw new Error("Invalid remote configuration");
          return get().configure(payload.relay, payload.token);
        case "pair": {
          const offer = get().pairing();
          const url =
            (app.isPackaged ? "aegis://pair#" : "aegis-dev://pair#") +
            encodeURIComponent(JSON.stringify(offer));
          const QRCode = require("qrcode");
          return {
            url,
            qr: await QRCode.toDataURL(url, { width: 280, margin: 2 }),
            expiresAt: offer.expiresAt,
          };
        }
        case "revoke":
          if (typeof payload?.peerId !== "string")
            throw new Error("Invalid device");
          return get().revoke(payload.peerId);
        case "disable":
          return get().disable();
        default:
          throw new Error("Unknown remote action");
      }
    },
  );
  if (existsSync(file)) {
    // Opening the key store and starting the connections fail for different
    // reasons; say which, with the error itself (credentials masked).
    let remote: RemoteGateway;
    try {
      remote = get();
    } catch (error) {
      console.warn(`Remote companion disabled: key store could not be opened: ${describeError(error)}`);
      return;
    }
    try {
      remote.connect();
    } catch (error) {
      console.error(`Remote companion could not start: ${describeError(error)}`);
    }
  }
}
