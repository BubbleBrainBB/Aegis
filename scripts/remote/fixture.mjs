// Deterministic transport/UI fixture. No provider calls or user project data.
import { createRequire } from "node:module";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { crc32, deflateSync } from "node:zlib";
import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";
import { createRelay } from "../../services/relay/server.mjs";
import { workflowFixture } from "./fixture-workflows.mjs";
const require = createRequire(import.meta.url);
const {
  RemoteGateway,
} = require("../../dist-electron/electron/remote/gateway.js");
const {
  buildProviderSlashCommands,
} = require("../../dist-electron/ui/utils/claude-slash.js");
const {
  RemoteJournal,
} = require("../../dist-electron/electron/remote/journal.js");
const { pageMediaFile } = require("../../dist-electron/electron/remote/page-media.js");
const root = mkdtempSync(join(tmpdir(), "aegis-ios-fixture-"));
const token = randomBytes(32).toString("hex");
const fixturePort = Number(process.env.AEGIS_FIXTURE_PORT || 8788);
const offerPath = process.env.AEGIS_FIXTURE_OFFER || "/tmp/aegis-ios-pairing.txt";
const relay = createRelay({ port: fixturePort, registrationToken: token });
await relay.listen();
const minute = 60000;
const sessions = [
  {
    id: "design",
    projectId: "project",
    title: "Fix login redirect",
    provider: "codex",
    status: "running",
    updatedAt: Date.now(),
    runId: null,
  },
  {
    id: "stream",
    projectId: "project",
    title: "Refactor stream batching",
    provider: "codex",
    handoffSourceProvider: "claude",
    pinned: true,
    status: "idle",
    updatedAt: Date.now() - 6 * minute,
    runId: null,
  },
  {
    id: "tests",
    projectId: "project",
    title: "Add sync protocol tests",
    provider: "claude",
    status: "running",
    updatedAt: Date.now() - 50 * minute,
    runId: null,
  },
  {
    id: "long",
    projectId: "project",
    title: "Long history paging",
    provider: "claude",
    status: "idle",
    updatedAt: Date.now() - 2 * 60 * minute,
    runId: null,
  },
  {
    id: "video",
    projectId: "site",
    title: "Stream large videos past the cap",
    provider: "codex",
    status: "error",
    updatedAt: Date.now() - 26 * 60 * minute,
    runId: null,
  },
  {
    id: "deps",
    projectId: "site",
    title: "Update the docs site dependencies",
    provider: "claude",
    status: "running",
    updatedAt: Date.now() - 3 * 60 * minute,
    runId: null,
  },
  {
    id: "notes",
    projectId: "site",
    title: "Write this week’s release notes",
    provider: "bubble",
    status: "running",
    updatedAt: Date.now() - 4 * 24 * 60 * minute,
    runId: null,
  },
  // The Aegis conversation and a bot's own, as the desktop sidebar lists them.
  {
    id: "aegis",
    projectId: "aegis",
    title: "Aegis",
    provider: "bubble",
    status: "idle",
    updatedAt: Date.now() - 2 * minute,
    runId: null,
  },
  {
    id: "bob",
    projectId: "project",
    title: "Bob",
    provider: "claude",
    status: "idle",
    updatedAt: Date.now() - 20 * minute,
    runId: null,
  },
];
// Where the desktop says each idle task stands (a running one is read from its status).
const fixtureStates = { stream: "review", long: "completed", video: "needs-input", aegis: "completed", bob: "completed" };
for (const session of sessions) if (fixtureStates[session.id]) session.state = fixtureStates[session.id];
const patch = [
  "diff --git a/src/auth/redirect.ts b/src/auth/redirect.ts",
  "--- a/src/auth/redirect.ts",
  "+++ b/src/auth/redirect.ts",
  "@@ -38,8 +38,11 @@ export function resolveReturnTo(req: Request) {",
  " export function resolveReturnTo(req: Request) {",
  "-  const session = refreshSession(req);",
  "-  const target = req.cookies.returnTo;",
  "+  // Read before the refresh clears cookies.",
  "+  const target = sanitizeReturnTo(req.cookies.returnTo);",
  "+  const session = refreshSession(req);",
  "   if (!session) {",
  '     return "/login";',
  "   }",
  '-  return target ?? "/";',
  "+  return target;",
  " }",
  "diff --git a/src/auth/redirect.test.ts b/src/auth/redirect.test.ts",
  "--- a/src/auth/redirect.test.ts",
  "+++ b/src/auth/redirect.test.ts",
  "@@ -12,0 +13,4 @@",
  '+it("keeps same-site paths", () => {',
  '+  expect(sanitizeReturnTo("/billing")).toBe("/billing");',
  '+  expect(sanitizeReturnTo("//evil.test")).toBe("/");',
  "+});",
].join("\n");
const t0 = Date.now() - 9 * minute;
const history = {
  design: [
    {
      id: "u1",
      role: "user",
      at: t0,
      text: "After signing in, people always land on the home page. Keep the page they came from, and add a test for it.",
    },
    { id: "a0", role: "assistant", at: t0 + 4000, text: "I’ll trace where the redirect target gets lost, fix it, then cover it with a test." },
    { id: "t1", role: "tool", kind: "tool_use", name: "Read", at: t0 + 6000, text: 'Read\n{\n  "file_path": "/fixture/aegis/src/auth/redirect.ts"\n}' },
    { id: "r1", role: "tool", kind: "tool_result", at: t0 + 7000, text: "export function resolveReturnTo(req: Request) { … }" },
    { id: "t2", role: "tool", kind: "tool_use", name: "Grep", at: t0 + 9000, text: 'Grep\n{\n  "pattern": "returnTo"\n}' },
    { id: "r2", role: "tool", kind: "tool_result", at: t0 + 10000, text: "6 files" },
    { id: "t3", role: "tool", kind: "tool_use", name: "Edit", at: t0 + 40000, text: 'Edit\n{\n  "file_path": "/fixture/aegis/src/auth/redirect.ts"\n}' },
    { id: "r3", role: "tool", kind: "tool_result", at: t0 + 41000, text: "Updated" },
    { id: "c1", role: "tool", kind: "changes", at: t0 + 60000, text: patch },
    {
      id: "a1",
      role: "assistant",
      at: t0 + 64000,
      text: "### Login now returns you to where you were\n\nThe target was read after the session refresh cleared the cookie. It’s now read first and checked by `sanitizeReturnTo`, which only accepts same-site paths.\n\n- Refresh no longer drops the target\n- External and protocol-relative URLs fall back to `/`\n\nI’d like to run the auth tests to confirm.",
    },
  ],
  // Ends on a long answer in Chinese with English terms, to judge how dense answers read.
  stream: [
    { id: "u2", role: "user", text: "Batch stream deltas per animation frame instead of per token." },
    { id: "a2", role: "assistant", text: "Done. Deltas are coalesced per frame and flushed on turn end, so the last token is never held back." },
    { id: "u2b", role: "user", text: "把这周的发布说明写一下，重点写手机端的变化。" },
    { id: "a2b", role: "assistant", text: "发布说明已经写进 `RELEASE_NOTES.md`，这周一共合了 14 个 PR，手机端的变化最多。\n\n### 手机端\n\n任务列表改成了整页，像 Codex 那样点进任务、按返回回到列表，不再从左边滑出侧栏。iPhone Duo 外屏上，返回和「•••」按钮放进了右侧竖栏，滚动条也贴到了屏幕最右边。\n\n- Aegis 对话里提到的任务会带上状态和编号，点一下就能打开\n- 机器人的任务挂在各自名下，和桌面侧栏的规则一样\n- 新建任务可以选 Antigravity 了\n\n### 桌面端\n\n修了两个和远程连接有关的问题：断线后重连不再丢掉正在跑的任务；配对码过期时会直接提示，而不是一直转圈。\n\n要不要我再按 PR 列一份更细的清单，方便你对一下？" },
  ],
  tests: [
    { id: "u3", role: "user", text: "Check that a repeated command never starts two tasks." },
    { id: "a3", role: "assistant", text: "Verified. Replaying the same command ID runs it once; reusing the ID with a different payload is rejected." },
  ],
  video: [
    { id: "u4", role: "user", text: "Stream videos over 200 MB instead of failing the preview." },
  ],
  // Several history pages, numbered so paging and scroll position can be checked by eye.
  long: Array.from({ length: 260 }, (_, i) =>
    i % 2
      ? { id: `long-${i}`, role: "assistant", at: t0 - (260 - i) * 1000, text: `Reply #${i}.` + " Some longer text so rows differ in height.".repeat(i % 5) }
      : { id: `long-${i}`, role: "user", at: t0 - (260 - i) * 1000, text: `Message #${i}` },
  ),
  notes: [{ id: "a5", role: "assistant", text: "Release notes drafted in RELEASE_NOTES.md." }],
  deps: [
    { id: "u6", role: "user", text: "Update the docs site dependencies and make sure the build still passes." },
    { id: "a6", role: "assistant", text: "Astro has a new major version. Everything else is a minor bump." },
  ],
};
let gateway;
// Chats that started workflows, and the sessions those workflows run.
const workflows = workflowFixture((event) => gateway.capture(event));
sessions.push(...workflows.sessions);
Object.assign(history, workflows.history);
// A finished turn in the desktop's own stream messages, so the phone draws its
// working trace from them: reasoning, files explored, an edit, a command that
// fails and one that passes.
{
  const at = Date.now() - 40 * minute;
  let n = 0;
  const assistant = (content, offset) => ({
    id: `trace-${++n}`, role: "assistant", text: content[0].type === "text" ? content[0].text : "", at: at + offset,
    raw: { type: "assistant", uuid: `trace-${n}`, createdAt: at + offset, message: { content } },
  });
  const call = (id, name, input, offset) => assistant([{ type: "tool_use", id, name, input }], offset);
  const result = (id, content, offset, isError = false) => ({
    id: `trace-${++n}`, role: "tool", text: "", at: at + offset,
    raw: { type: "user", uuid: `trace-${n}`, createdAt: at + offset, message: { content: [{ type: "tool_result", tool_use_id: id, content, is_error: isError }] } },
  });
  const ask = "The session list is slow with many tasks. Find out why and fix it.";
  sessions.push({ id: "trace", projectId: "project", title: "Trim the session list query", provider: "claude", status: "idle", updatedAt: at + 95000, runId: null, state: "review" });
  history.trace = [
    { id: "trace-ask", role: "user", text: ask, at, raw: { type: "user_prompt", uuid: "trace-ask", prompt: ask, createdAt: at } },
    assistant([{ type: "thinking", thinking: "The list reads every column of every row. The sidebar only needs a few of them, so the query can name them." }], 2000),
    call("tr-read1", "Read", { file_path: "/fixture/coworker/src/store/sessions.ts" }, 5000),
    result("tr-read1", "export function listSessions() { return db.prepare('SELECT * FROM sessions').all(); }", 6000),
    call("tr-grep", "Grep", { pattern: "listSessions\\(" }, 8000),
    result("tr-grep", "src/store/sessions.ts\nsrc/ui/sidebar.ts\nsrc/remote/list.ts", 9000),
    call("tr-read2", "Read", { file_path: "/fixture/coworker/src/ui/sidebar.ts" }, 11000),
    result("tr-read2", "const rows = listSessions();", 12000),
    assistant([{ type: "text", text: "The query selects every column, including each task's whole history blob. I'll name the columns the list needs." }], 15000),
    call("tr-edit", "Edit", { file_path: "/fixture/coworker/src/store/sessions.ts", old_string: "SELECT * FROM sessions", new_string: "SELECT id, title, status, updated_at FROM sessions" }, 20000),
    result("tr-edit", "The file /fixture/coworker/src/store/sessions.ts has been updated.", 21000),
    call("tr-test1", "Bash", { command: "npm test -- sessions" }, 30000),
    result("tr-test1", "FAIL src/store/sessions.test.ts\n  expected row.cwd to be defined\nExit code 1", 52000, true),
    call("tr-edit2", "Edit", { file_path: "/fixture/coworker/src/store/sessions.ts", old_string: "updated_at FROM", new_string: "updated_at, cwd FROM" }, 60000),
    result("tr-edit2", "The file /fixture/coworker/src/store/sessions.ts has been updated.", 61000),
    call("tr-test2", "Bash", { command: "npm test -- sessions" }, 70000),
    result("tr-test2", "PASS src/store/sessions.test.ts\nTests: 14 passed", 88000),
    assistant([{ type: "text", text: "The list now reads five columns instead of the whole row. The first run failed because a test reads `cwd`, so I kept that column; the suite passes." }], 95000),
  ];
  // The same kind of turn caught while it runs: the phone folds the settled steps
  // and says what the agent is doing now.
  const liveAsk = "Add an index for the list query and check the migration.";
  const liveAt = Date.now() - 70000;
  const later = (message, offset) => ({ ...message, at: liveAt + offset, raw: { ...message.raw, createdAt: liveAt + offset } });
  sessions.push({ id: "trace-live", projectId: "project", title: "Index the session list", provider: "claude", status: "running", updatedAt: Date.now() - 5000, runId: null });
  history["trace-live"] = [
    { id: "live-ask", role: "user", text: liveAsk, at: liveAt, raw: { type: "user_prompt", uuid: "live-ask", prompt: liveAsk, createdAt: liveAt } },
    later(call("lv-read", "Read", { file_path: "/fixture/coworker/src/store/schema.ts" }, 0), 3000),
    later(result("lv-read", "CREATE TABLE sessions (id TEXT PRIMARY KEY, updated_at INTEGER)", 0), 4000),
    later(call("lv-grep", "Grep", { pattern: "CREATE INDEX" }, 0), 6000),
    later(result("lv-grep", "No matches", 0), 7000),
    later(assistant([{ type: "text", text: "There is no index on `updated_at`, which the list sorts by. I'll add one in a migration." }], 0), 10000),
    later(call("lv-edit", "Edit", { file_path: "/fixture/coworker/src/store/schema.ts", old_string: "updated_at INTEGER)", new_string: "updated_at INTEGER);\nCREATE INDEX sessions_updated ON sessions (updated_at)" }, 0), 15000),
    later(result("lv-edit", "The file /fixture/coworker/src/store/schema.ts has been updated.", 0), 16000),
    later(call("lv-test", "Bash", { command: "npm run migrate -- --check" }, 0), 20000),
  ];
  // The Aegis conversation in the main bot's own tool calls: a task it started and one it
  // wrote to, a wait, a lookup that draws nothing, a report and a wait coming back.
  const day = 24 * 60 * minute;
  const then = Date.now() - day - 3 * 60 * minute;
  const at2 = (message, when) => ({ ...message, at: when, raw: { ...message.raw, createdAt: when } });
  const told = (id, text, when) => ({ id, role: "user", text, at: when, raw: { type: "user_prompt", uuid: id, prompt: text, workflowPrompt: "follow-up", createdAt: when } });
  const asked = "Fix the login redirect, ask Bob to cover it with tests, and tell me when the checks on PR 12 are through.";
  history.aegis = [
    { id: "ae-ask", role: "user", text: asked, at: then, raw: { type: "user_prompt", uuid: "ae-ask", prompt: asked, createdAt: then } },
    at2(call("ae-start", "mcp__aegis-main__start_task", { title: "Fix login redirect", project: "coworker", prompt: "After signing in, people always land on the home page. Keep the page they came from." }, 0), then + 2000),
    at2(result("ae-start", JSON.stringify({ id: "#128", sessionId: "design", title: "Fix login redirect", agent: "Codex", project: "coworker" }), 0), then + 3000),
    at2(call("ae-msg", "mcp__aegis-main__message_task", { task: "#131", message: "Cover the redirect with a test once it lands." }, 0), then + 4000),
    at2(result("ae-msg", JSON.stringify({ id: "#131", sessionId: "tests", title: "Add sync protocol tests", bot: "Bob" }), 0), then + 5000),
    at2(call("ae-wait", "mcp__aegis-main__wait_for", { label: "checks on PR 12", pr: "acme/coworker#12" }, 0), then + 6000),
    at2(result("ae-wait", JSON.stringify({ waitId: "w1", label: "checks on PR 12" }), 0), then + 7000),
    at2(call("ae-list", "mcp__aegis-main__list_tasks", {}, 0), then + 7500),
    at2(result("ae-list", "[]", 0), then + 7600),
    at2(assistant([{ type: "text", text: "Started [Fix login redirect](aegis://sessions/design) on Codex and asked Bob for the tests. I'll tell you when the checks on PR 12 are through." }], 0), then + 9000),
    told("ae-report", "Task report: Fix login redirect", then + day),
    at2(assistant([{ type: "text", text: "The redirect fix is ready for you to review: it reads the target before the session refresh clears it." }], 0), then + day + 2000),
    told("ae-over", "Waits over: checks on PR 12", then + day + 20 * minute),
    at2(assistant([{ type: "text", text: "The checks on PR 12 passed." }], 0), then + day + 20 * minute + 2000),
  ];
  for (const [id, number] of [["design", 128], ["tests", 131], ["deps", 132], ["stream", 127]]) {
    const listed = sessions.find((entry) => entry.id === id);
    if (listed) listed.number = number;
  }
}
// Waiting requests by toolUseId: a command approval, a question and a plan, and a workflow member's command.
const pending = new Set(["check", "ask", "plan", "pick", "wf-approve"]);
// One bot with a task it was given and one it started itself. Made once: a poll that
// finds nothing changed must get the same list.
const fixtureBots = {
  bots: [{ id: "bot-bob", sessionId: "bob", name: "Bob", role: "Developer", avatarShape: "squircle", avatarColor: "blue" }],
  tasks: [{ botId: "bot-bob", sessionId: "tests", givenBy: "aegis" }],
  parents: new Map([["deps", "bob"]]),
  mainBotSessionId: "aegis",
  waits: [
    {
      id: "w1", label: "checks on PR 12", kind: "pr", target: "acme/coworker#12", url: null, waitsFor: "checks pass or fail", by: null, expiresAt: null,
      status: "delivered", createdAt: Date.now() - 26 * 60 * minute, checkedAt: Date.now() - 3 * 60 * minute, problem: null, stands: null,
      ended: { at: Date.now() - 3 * 60 * minute, summary: "checks passed" }, facts: ["3 of 3 checks passed", "No review requested changes"], readAt: Date.now() - 3 * 60 * minute,
    },
  ],
  // The plan the "Rate-limit the public API" task prepared waits to be started.
  workflowCards: ["wf-plan"],
};
// Files attached to messages, as the desktop keeps its copies: a picture, a PDF and,
// where ffmpeg is installed, a short video. The phone shows their pictures and opens them.
const attachmentDir = join(root, "attachments");
mkdirSync(attachmentDir);
function png(width, height, pixel) {
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y);
      rows.set([r, g, b], y * (width * 3 + 1) + 1 + x * 3);
    }
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length);
    head.write(type, 4);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])));
    return Buffer.concat([head, data, tail]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}
function attachmentFile(name, data, mimeType) {
  const dir = join(attachmentDir, name);
  mkdirSync(dir);
  const path = join(dir, name);
  writeFileSync(path, data);
  return { id: `att-${name}`, path, name, size: data.length, mimeType, kind: mimeType.startsWith("image/") ? "image" : "file" };
}
const mediaAttachments = [
  // A sign-in screen: a card on a soft gradient.
  attachmentFile("signin.png", png(780, 520, (x, y) => {
    const card = x > 190 && x < 590 && y > 90 && y < 430;
    const button = card && x > 230 && x < 550 && y > 340 && y < 390;
    if (button) return [79, 70, 229];
    if (card) return y < 140 ? [245, 245, 250] : [255, 255, 255];
    return [230 - (y >> 4), 232 - (x >> 5), 245];
  }), "image/png"),
  attachmentFile("checklist.pdf", Buffer.from(`%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 420 300]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 92>>stream
BT /F1 22 Tf 40 230 Td (Release checklist) Tj /F1 14 Tf 0 -40 Td (1. Sign in returns you) Tj ET
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>
%%EOF
`), "application/pdf"),
  // Long enough to come in several chunks at once.
  attachmentFile("build.log", Buffer.from(Array.from({ length: 12000 }, (_, i) => `line ${String(i + 1).padStart(5, "0")} of the build log\n`).join("")), "text/plain"),
];
try {
  const clip = join(root, "clip.mp4");
  // Twenty seconds, with its index at the end as ffmpeg writes it: the phone plays it while it comes.
  execFileSync("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", "testsrc=duration=20:size=1280x720:rate=30", "-b:v", "3M", "-pix_fmt", "yuv420p", clip]);
  mediaAttachments.splice(1, 0, attachmentFile("walkthrough.mp4", readFileSync(clip), "video/mp4"));
} catch {
  // No ffmpeg: the picture and the PDF are enough.
}
{
  const at = Date.now() - 30 * minute;
  const ask = "Here is the sign-in screen and a walkthrough. Does the button read well, and is anything off?";
  const reply = "The button reads well: it is the one strong color on the card. The heading sits close to the card's top edge; give it 8 more points. The walkthrough shows the field losing focus after the first tap.";
  sessions.push({ id: "media", projectId: "project", title: "Review the sign-in screenshots", provider: "claude", status: "idle", updatedAt: at + 60000, runId: null, state: "review" });
  // A picture a tool saved outside the attachment copies, as an agent's image tools do.
  const rendered = join(root, "rendered.png");
  writeFileSync(rendered, png(480, 320, (x, y) => (Math.hypot(x - 240, y - 160) < 110 ? [79, 70, 229] : [245, 243, 255])));
  const look = { type: "tool_use", id: "media-look", name: "Read", input: { file_path: "/fixture/aegis/design/signin-fixed.png" } };
  const seen = { type: "tool_result", tool_use_id: "media-look", content: "Read image (480×320)", images: [{ id: "tool-rendered", path: rendered, name: "signin-fixed.png", size: 0, mimeType: "image/png", kind: "image" }] };
  history.media = [
    { id: "media-ask", role: "user", text: ask, at, raw: { type: "user_prompt", uuid: "media-ask", prompt: ask, attachments: mediaAttachments, createdAt: at } },
    { id: "media-look", role: "assistant", text: "", at: at + 20000, raw: { type: "assistant", uuid: "media-look", createdAt: at + 20000, message: { content: [look] } } },
    { id: "media-seen", role: "tool", text: "", at: at + 22000, raw: { type: "user", uuid: "media-seen", createdAt: at + 22000, message: { content: [seen] } } },
    { id: "media-reply", role: "assistant", text: reply, at: at + 60000, raw: { type: "assistant", uuid: "media-reply", createdAt: at + 60000, message: { content: [{ type: "text", text: reply }] } } },
  ];
  // One tall phone screenshot on its own, sent from the phone: drawn whole in the chat.
  const phone = attachmentFile("photo.png", png(390, 844, (x, y) => {
    if (y < 90) return [246, 246, 250];
    if (x > 20 && x < 370 && y % 44 > 14 && y % 44 < 26 && x < 60 + ((y * 13) % 300)) return [60, 60, 67];
    return [255, 255, 255];
  }), "image/png");
  const again = "Here is how it looks on the phone now.";
  history.media.push(
    { id: "media-phone", role: "user", text: again, at: at + 90000, raw: { type: "user_prompt", uuid: "media-phone", prompt: again, attachments: [phone], createdAt: at + 90000 } },
  );
}
// The Mac's Pages: one pinned, one with a page under it, one an agent changed that waits for review.
const pageAt = (hoursAgo) => Date.now() - hoursAgo * 3600_000;
const fixturePages = [
  {
    id: "pg-release", title: "Week 51 release notes", parentId: null, pinned: true, revision: 4, editedBy: null, reviewing: false, createdAt: pageAt(50), updatedAt: pageAt(2),
    content: "# Week 51 release notes\n\nFourteen pull requests merged this week; most of them for the phone.\n\n## Phone\n\n- The task list is a full page; Back goes to it, as in Codex.\n- Answers are 16 pt with more room between lines.\n- Attached pictures and videos open on the phone; videos play while they load.\n\n## Desktop\n\nThe theme’s accent now reaches the phone through `remote-accent`.\n",
  },
  {
    id: "pg-duo", title: "iPhone Duo layout rules", parentId: null, pinned: false, revision: 9, editedBy: "claude", reviewing: true, createdAt: pageAt(120), updatedAt: pageAt(5),
    content: "# iPhone Duo layout rules\n\nOne layout tree for every pose; the strip on the outer display holds the toolbar and the tabs.\n\n![The strip beside the page](<pg-duo.assets/strip shot.png>)\n\n1. Never offset a view whose toolbar items sit in the strip.\n2. Scroll bars run at the screen’s edge, past the strip.\n3. The fold is a band, not a line: nothing interactive crosses it.\n\nOpening the phone, recorded on the Mac:\n\n<video src=\"pg-duo.assets/opening.mp4\" controls></video>\n",
  },
  {
    id: "pg-strip", title: "What goes in the strip", parentId: "pg-duo", pinned: false, revision: 2, editedBy: null, reviewing: false, createdAt: pageAt(100), updatedAt: pageAt(26),
    content: "# What goes in the strip\n\nAt the top, the page’s own buttons: back, new task, more. At the bottom, the tabs: Home, Pages, Design, More.\n",
  },
  {
    id: "pg-relay", title: "Relay costs", parentId: null, pinned: false, revision: 3, editedBy: null, reviewing: false, createdAt: pageAt(300), updatedAt: pageAt(220),
    content: "# Relay costs\n\n| Item | Per month |\n| --- | --- |\n| Fly machine | $5.70 |\n| Bandwidth | $2.10 |\n| Push | $0 |\n",
  },
];
// A page's own pictures and videos, in its media folder as the Pages editor keeps them.
const pagesRoot = join(root, "pages");
mkdirSync(join(pagesRoot, "pg-duo.assets"), { recursive: true });
writeFileSync(join(pagesRoot, "pg-duo.assets", "strip shot.png"), png(932, 620, (x, y) => {
  if (x > 760) return y > 470 && y < 600 && x > 790 && x < 900 ? [204, 125, 94] : [236, 236, 240];
  if (y < 70) return [250, 250, 252];
  return y % 60 < 18 && x > 40 && x < 40 + ((y * 7) % 600) ? [200, 200, 208] : [255, 255, 255];
}));
if (existsSync(join(root, "clip.mp4"))) copyFileSync(join(root, "clip.mp4"), join(pagesRoot, "pg-duo.assets", "opening.mp4"));
// The Mac's designs: boards drawn as pictures, and comment threads the phone can add to.
function boardPicture(width, height, accent, rows) {
  return png(width, height, (x, y) => {
    if (x > width - 70) return x > width - 56 && x < width - 14 && (y - 30) % 60 < 40 && y > 30 && y < 30 + 60 * 3 ? [236, 236, 240] : [248, 248, 250];
    if (y < 70) return x > 24 && x < 24 + width * 0.3 && y > 26 && y < 48 ? [20, 20, 22] : [255, 255, 255];
    const row = Math.floor((y - 70) / 44);
    if (row < rows && (y - 70) % 44 > 10 && (y - 70) % 44 < 34) {
      if (x > 24 && x < 44) return accent;
      if (x > 56 && x < 56 + (width - 170) * (0.45 + ((row * 37) % 40) / 100)) return [205, 205, 212];
    }
    return [255, 255, 255];
  });
}
const designNow = Date.now();
const fixtureDesign = {
  id: "des-duo",
  title: "Aegis iOS · iPhone Duo",
  updatedAt: designNow - 3600_000,
  pages: [{ id: "page-1", name: "Outer display" }, { id: "page-2", name: "Inner display" }],
  boards: [
    { id: "b-home", name: "Home tab", width: 466, height: 678, pageId: "page-1", contentRevision: 3, picture: boardPicture(466, 678, [178, 74, 6], 9) },
    { id: "b-pages", name: "Pages tab", width: 466, height: 678, pageId: "page-1", contentRevision: 2, picture: boardPicture(466, 678, [79, 70, 229], 6) },
    { id: "b-wide", name: "Open, sidebar docked", width: 951, height: 669, pageId: "page-2", contentRevision: 1, picture: boardPicture(951, 669, [19, 120, 74], 8) },
  ],
};
const designComments = [
  {
    id: "dc-1", boardId: "b-home", status: "open", updatedAt: designNow - 2 * 3600_000,
    messages: [
      { id: "dm-1", author: "You", fromAgent: false, text: "The tabs should sit at the bottom of the strip, under the page's own buttons.", createdAt: designNow - 3 * 3600_000 },
      { id: "dm-2", author: "Claude", fromAgent: true, text: "Moved them down; the back button stays at the top.", createdAt: designNow - 2 * 3600_000 },
    ],
  },
];
// A picture of an attachment, as the Mac's Quick Look would draw one: a video's frame,
// a PDF's page, a picture made smaller. (qlmanage itself can hang without a window server.)
function fixturePreview(path) {
  const out = join(mkdtempSync(join(root, "preview-")), "t.jpg");
  try {
    if (path.endsWith(".mp4"))
      execFileSync("ffmpeg", ["-loglevel", "error", "-ss", "1", "-i", path, "-frames:v", "1", "-vf", "scale=640:-2", out], { timeout: 5000 });
    else execFileSync("sips", ["-Z", "640", "-s", "format", "jpeg", path, "--out", out], { stdio: "ignore", timeout: 5000 });
    return readFileSync(out);
  } catch {
    return null;
  }
}
const runtime = {
  // "development" lets the Aegis Dev simulator build pair with it.
  environment: process.env.AEGIS_FIXTURE_ENVIRONMENT || "fixture",
  // The direct listener on loopback: the simulator and tests reach it like a phone on the Mac's Wi-Fi.
  lan: { host: "127.0.0.1" },
  projects: () => [
    { id: "project", name: "coworker", path: "/fixture/coworker", isRepo: true },
    { id: "site", name: "aegis-site", path: "/fixture/aegis-site", isRepo: false },
    // The Aegis conversation's own folder, which the Mac lists like a project.
    { id: "aegis", name: "main-bot", path: "/fixture/main-bot", isRepo: false, chat: true },
  ],
  // Catalog shaped like the host's: no endpoints or keys.
  options: async () => ({
    claude: { defaultModel: null, options: ["opus", "sonnet", "haiku"], compatible: [{ id: "moonshot", model: "kimi-k2" }] },
    codex: {
      defaultModel: "gpt-5-codex",
      defaultReasoningEffort: "medium",
      options: ["gpt-5-codex", "gpt-5"],
      availableModels: [
        { name: "gpt-5-codex", label: "GPT-5 Codex", enabled: true, isDefault: true, defaultReasoningEffort: "medium", supportedReasoningLevels: [{ effort: "low" }, { effort: "medium" }, { effort: "high" }, { effort: "xhigh" }], supportsFastMode: true },
        { name: "gpt-5", label: "GPT-5", enabled: true, isDefault: false, defaultReasoningEffort: "medium", supportedReasoningLevels: [{ effort: "minimal" }, { effort: "low" }, { effort: "medium" }, { effort: "high" }] },
      ],
    },
    // agy's own modes, as its ACP session lists them, and Full Access as a launch option.
    antigravity: {
      defaultModel: "gemini-3-pro",
      availableModels: [{ id: "gemini-3-pro", label: "Gemini 3 Pro" }, { id: "gemini-3-flash", label: "Gemini 3 Flash" }],
      thoughtLevels: { "gemini-3-pro": { levels: [{ id: "low", label: "Low" }, { id: "high", label: "High" }], defaultLevel: "high" } },
      modes: [{ id: "default", label: "Default" }, { id: "accept-edits", label: "Accept edits" }, { id: "auto", label: "Auto" }, { id: "plan", label: "Plan" }],
      defaultMode: "default",
      fullAccess: true,
    },
    // Enough Bubble models for the phone's model sheet to switch to its searchable list.
    bubble: {
      defaultModel: "deepseek-v4-flash",
      options: [],
      availableModels: [
        { name: "deepseek-v4-flash", label: "DeepSeek V4 Flash", enabled: true, isDefault: true, reasoningLevels: ["low", "high", "max"], defaultReasoningLevel: "high" },
        ...["DeepSeek V4 Pro", "Kimi K2", "GLM-4.6", "Qwen3 Coder", "MiniMax-M2", "Doubao Seed Code", "Grok Code Fast"].map((label) => ({
          name: label.toLowerCase().replace(/[^a-z0-9.]+/g, "-"),
          label,
          enabled: true,
          isDefault: false,
        })),
      ],
    },
  }),
  // The desktop's built-in commands, plus a few made-up skills (no files read).
  capabilities: async (provider) => ({
    commands: buildProviderSlashCommands(provider)
      .filter((c) => !["goal", "rewind"].includes(c.name))
      .map(({ name, description, source, submitOnSelect, inputHint }) => ({ name, description, source, submitOnSelect, inputHint })),
    skills: ["claude", "codex", "bubble"].includes(provider)
      ? [
          { name: "release-notes", title: "Release Notes", description: "Draft release notes from merged changes", source: "project" },
          { name: "frontend-design", title: "Frontend Design", description: "Distinctive, production-grade interfaces", source: "user" },
          { name: "github", title: "GitHub", description: "Pull requests, issues and reviews", source: "plugin" },
        ]
      : [],
  }),
  attach: async (name, data) => ({
    id: crypto.randomUUID(),
    path: join(root, name),
    name,
    size: data.byteLength,
    mimeType: /\.(png|jpe?g|gif|webp)$/i.test(name) ? "image/png" : "application/octet-stream",
    kind: /\.(png|jpe?g|gif|webp)$/i.test(name) ? "image" : "file",
  }),
  sessions: () => sessions,
  bots: () => fixtureBots,
  // A theme other than the phone's own indigo, so the phone shows it follows the Mac.
  accent: () => ({ light: "#cc7d5e", dark: "#cc7d5e" }),
  attachmentReadable: (path) => path.startsWith(attachmentDir + "/"),
  imageReadable: (path) => path.startsWith(root + "/") && path.endsWith(".png"),
  designs: () => [{
    id: fixtureDesign.id, title: fixtureDesign.title, updatedAt: fixtureDesign.updatedAt, boardCount: fixtureDesign.boards.length,
    openComments: designComments.filter((c) => c.status !== "resolved").length, project: null, coverBoardId: "b-home",
  }],
  design: (id) => id === fixtureDesign.id ? {
    id: fixtureDesign.id, title: fixtureDesign.title, updatedAt: fixtureDesign.updatedAt, pages: fixtureDesign.pages,
    boards: fixtureDesign.boards.map(({ picture, ...board }) => board), comments: designComments,
  } : null,
  designImage: async (id, boardId) => {
    const board = id === fixtureDesign.id && fixtureDesign.boards.find((b) => b.id === boardId);
    return board ? { mimeType: "image/png", bytes: board.picture } : null;
  },
  designComment: ({ boardId, commentId, messageId, text }) => {
    const message = { id: messageId, author: "You", fromAgent: false, text, createdAt: Date.now() };
    let thread = designComments.find((c) => c.id === commentId);
    if (!thread) designComments.push((thread = { id: messageId, boardId, status: "open", updatedAt: Date.now(), messages: [] }));
    if (!thread.messages.some((m) => m.id === messageId)) thread.messages.push(message);
    thread.updatedAt = Date.now();
    return thread;
  },
  pages: () => ({
    pages: fixturePages.map(({ content, ...info }) => info),
    previews: fixturePages.map((p) => ({ id: p.id, opening: p.content.slice(0, 1200) })),
  }),
  page: (id) => {
    const page = fixturePages.find((p) => p.id === id);
    return page ? { ...page, review: page.reviewing ? { content: "", by: page.editedBy } : null } : null;
  },
  attachmentPreview: async (path) => fixturePreview(path),
  pageMedia: (pageId, path) => pageMediaFile(pagesRoot, pageId, path),
  history: (id) => history[id] || [],
  workflows: () => workflows.views(),
  memberSession: workflows.memberSession,
  workflowAction: workflows.act,
  confirm: async () => true,
  hasPermission: (_id, toolUseId) => pending.has(toolUseId),
  start: async (project, provider, prompt, extras) => {
    console.log("fixture start", provider, JSON.stringify({ settings: extras?.settings, worktree: extras?.worktree, attachments: extras?.attachments?.map((a) => a.name) }));
    const id = crypto.randomUUID();
    sessions.unshift({
      id,
      projectId: project.id,
      title: prompt.slice(0, 30),
      provider,
      status: "running",
      updatedAt: Date.now(),
      runId: null,
    });
    history[id] = [{ id: crypto.randomUUID(), role: "user", text: prompt }];
    gateway.capture({
      type: "stream.user_prompt",
      payload: { sessionId: id, prompt },
    });
    setTimeout(() => {
      history[id].push({
        id: crypto.randomUUID(),
        role: "assistant",
        text: "This reply comes from the isolated test host. The task was received once.",
      });
      sessions.find((s) => s.id === id).status = "idle";
      gateway.capture({
        type: "session.status",
        payload: { sessionId: id, status: "idle" },
      });
    }, 800);
    return id;
  },
  send: async (id, prompt, extras) => {
    console.log("fixture send", JSON.stringify({ settings: extras?.settings, attachments: extras?.attachments?.map((a) => a.name) }));
    // Streams the reply in a few deltas, then commits it, like a provider turn.
    const session = sessions.find((s) => s.id === id);
    const reply = "Got the follow-up. The test session is updated.";
    const chunks = reply.match(/.{1,12}/g);
    history[id].push({ id: crypto.randomUUID(), role: "user", text: prompt });
    session.status = "running";
    gateway.capture({ type: "stream.user_prompt", payload: { sessionId: id, prompt } });
    gateway.capture({ type: "session.status", payload: { sessionId: id, status: "running" } });
    chunks.forEach((text, i) =>
      setTimeout(() => {
        gateway.capture({
          type: "stream.message",
          payload: { sessionId: id, message: { type: "stream_event", event: { delta: { type: "text_delta", text } } } },
        });
      }, 100 + i * 80),
    );
    setTimeout(() => {
      history[id].push({ id: crypto.randomUUID(), role: "assistant", text: reply });
      session.status = "idle";
      gateway.capture({ type: "stream.message", payload: { sessionId: id, message: { type: "assistant" } } });
      gateway.capture({ type: "session.status", payload: { sessionId: id, status: "idle" } });
    }, 200 + chunks.length * 80);
    return true;
  },
  stop: (id) => {
    sessions.find((s) => s.id === id).status = "idle";
    gateway.capture({
      type: "session.status",
      payload: { sessionId: id, status: "idle" },
    });
  },
  // Prints what the desktop would receive, so a phone's answer can be checked.
  permission: (request, decision, resolution) => {
    console.log("fixture permission", request.toolName, JSON.stringify(resolution ?? { behavior: decision }));
    pending.delete(request.toolUseId);
    gateway.capture({
      type: "permission.dismissed",
      payload: { sessionId: request.sessionId, toolUseId: request.toolUseId },
    });
    return true;
  },
};
gateway = new RemoteGateway(
  new RemoteJournal(
    join(root, "journal"),
    (x) => x,
    (x) => x,
  ),
  runtime,
);
await gateway.configure(`ws://127.0.0.1:${fixturePort}`, token);
await new Promise((r) => setTimeout(r, 400));
gateway.capture({
  type: "stream.user_prompt",
  payload: { sessionId: "design", prompt: "test" },
});
gateway.capture({
  type: "permission.request",
  payload: {
    sessionId: "design",
    toolUseId: "check",
    toolName: "Bash",
    input: { command: "npm run test -- src/auth/redirect.test.ts", cwd: "/fixture/coworker" },
  },
});
gateway.capture({ type: "stream.user_prompt", payload: { sessionId: workflows.permission.sessionId, prompt: "test" } });
gateway.capture({ type: "permission.request", payload: workflows.permission });
// A question (one single-choice, one multi-select) for the Bubble task and a plan
// for the Claude task, shaped like the desktop's AskUserQuestion and ExitPlanMode requests.
for (const sessionId of ["tests", "notes", "deps"])
  gateway.capture({ type: "stream.user_prompt", payload: { sessionId, prompt: "test" } });
gateway.capture({
  type: "permission.request",
  payload: {
    sessionId: "notes",
    toolUseId: "ask",
    toolName: "AskUserQuestion",
    input: {
      questions: [
        {
          header: "Scope",
          question: "Which changes should the notes cover?",
          options: [
            { label: "User-facing only", description: "Features and fixes people will notice" },
            { label: "Everything merged", description: "Include refactors and tooling" },
          ],
        },
        {
          header: "Checks",
          question: "Where should the notes go?",
          multiSelect: true,
          options: [{ label: "RELEASE_NOTES.md" }, { label: "GitHub release" }, { label: "Changelog page" }],
        },
      ],
    },
  },
});
gateway.capture({
  type: "stream.message",
  payload: {
    sessionId: "tests",
    message: {
      type: "assistant",
      uuid: "plan-call",
      message: {
        content: [
          {
            type: "tool_use",
            id: "plan-call",
            name: "ExitPlanMode",
            input: {
              plan: [
                "## Replay tests for remote commands",
                "",
                "1. Add a test that sends the same `create` command twice and checks one task starts.",
                "2. Cover `send` and `permission` the same way, including a **changed payload** under a reused ID.",
                "3. Run `npm run verify:remote` and fix anything it finds.",
                "",
                "Only test files change; the gateway stays as it is.",
              ].join("\n"),
            },
          },
        ],
      },
    },
  },
});
gateway.capture({
  type: "permission.request",
  payload: {
    sessionId: "tests",
    toolUseId: "plan",
    toolName: "ExitPlanMode",
    input: {
      questions: [
        {
          header: "Plan approval",
          question: "Approve this plan and let Claude start implementing it?",
          options: [
            { label: "Approve and execute", description: "Exit plan mode and continue with implementation." },
            { label: "Stay in plan mode", description: "Keep planning without executing tools yet." },
          ],
        },
      ],
    },
  },
});
gateway.capture({
  type: "permission.request",
  payload: {
    sessionId: "deps",
    toolUseId: "pick",
    toolName: "AskUserQuestion",
    input: {
      questions: [
        {
          question: "Should I include the Astro major upgrade?",
          options: [
            { label: "Yes, upgrade Astro", description: "Follow the migration guide; may touch layouts" },
            { label: "No, minor bumps only", description: "Leave Astro on the current major" },
          ],
        },
      ],
    },
  },
});
// `kill -USR2 <pid>` ends the turns still waiting on a question, as when a turn stops on the Mac.
process.on("SIGUSR2", () => {
  for (const id of ["ask", "pick"]) {
    if (!pending.delete(id)) continue;
    const sessionId = id === "ask" ? "notes" : "deps";
    sessions.find((s) => s.id === sessionId).status = "idle";
    gateway.capture({ type: "session.status", payload: { sessionId, status: "idle" } });
    console.log("fixture turn ended", sessionId);
  }
});
const publish = () => {
  const offer = gateway.pairing();
  writeFileSync(
    offerPath,
    "aegis://pair#" + encodeURIComponent(JSON.stringify(offer)),
    { mode: 0o600 },
  );
};
publish();
const timer = setInterval(() => {
  if (["waiting", "connected"].includes(gateway.status)) publish();
}, 90000);
console.log(
  `Isolated UI fixture ready; pairing offer: ${offerPath}`,
);
process.on("SIGTERM", () => {
  clearInterval(timer);
  gateway.close();
  void relay.close().then(() => process.exit(0));
});
