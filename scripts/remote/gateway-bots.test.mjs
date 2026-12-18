// Bots on the phone: the snapshot lists the Mac's bots and the Aegis
// conversation, and every task says which bot looks after it, by the desktop
// sidebar's rule.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { RemoteGateway } = require("../../dist-electron/electron/remote/gateway.js");
const { RemoteJournal } = require("../../dist-electron/electron/remote/journal.js");
const { remoteBotState } = require("../../dist-electron/shared/remote/bots.js");

const session = (id, extra = {}) => ({
  id,
  projectId: "p",
  title: id,
  provider: "claude",
  status: "idle",
  updatedAt: 1,
  runId: null,
  ...extra,
});
const bot = (id, sessionId, extra = {}) => ({
  id,
  sessionId,
  name: id,
  role: "Developer",
  avatarShape: "circle",
  avatarColor: "orange",
  // What only the Mac needs.
  instructions: "Keep the build green.",
  folder: "/Users/me/Aegis/Bots/" + id,
  defaultModel: null,
  defaultEffort: null,
  createdAt: 1,
  updatedAt: 1,
  ...extra,
});

// The rule by itself.
{
  const sessions = ["aegis", "bob", "ivy", "given", "started", "deep", "asked", "free", "free-child", "bob-detached"].map((id) => session(id));
  const state = remoteBotState(sessions, {
    bots: [bot("bob-bot", "bob"), bot("ivy-bot", "ivy"), bot("gone-bot", "not-listed")],
    tasks: [
      { botId: "bob-bot", sessionId: "given" },
      // One bot asked another: it hangs under the bot that does it, though it was started from the other's conversation.
      { botId: "ivy-bot", sessionId: "asked" },
      { botId: "gone-bot", sessionId: "free" },
    ],
    parents: new Map([
      ["started", "bob"],
      ["deep", "started"],
      ["asked", "bob"],
      ["free-child", "free"],
    ]),
    mainBotSessionId: "aegis",
  });
  const owner = Object.fromEntries(state.sessions.map((s) => [s.id, s.botId ?? null]));
  assert.deepEqual(owner, {
    aegis: null,
    bob: null,
    ivy: null,
    given: "bob-bot",
    started: "bob-bot",
    deep: "bob-bot",
    asked: "ivy-bot",
    free: null,
    "free-child": null,
    "bob-detached": null,
  });
  assert.deepEqual(state.bots.map((b) => b.id), ["bob-bot", "ivy-bot"], "a bot without a listed conversation is left out");
  assert.deepEqual(Object.keys(state.bots[0]).sort(), ["avatarColor", "avatarShape", "id", "name", "role", "sessionId"], "instructions and folders stay on the Mac");
  assert.equal(state.mainBotSessionId, "aegis");
  assert.equal("botId" in state.sessions.find((s) => s.id === "free"), false);
  // An unlisted Aegis conversation is not named.
  assert.equal("mainBotSessionId" in remoteBotState([session("a")], { bots: [], tasks: [], parents: new Map(), mainBotSessionId: "aegis" }), false);
  // A loop in the parents ends.
  const loop = remoteBotState([session("x"), session("y")], { bots: [], tasks: [], parents: new Map([["x", "y"], ["y", "x"]]), mainBotSessionId: null });
  assert.deepEqual(loop.bots, []);
}

// Through the gateway.
const listed = [session("aegis"), session("bob"), session("task", { status: "running" }), session("free", { state: "review" })];
let sources;
const runtime = {
  projects: () => [{ id: "p", name: "P", path: "/tmp" }],
  sessions: () => listed,
  history: () => [],
  start: async () => "x",
  send: async () => true,
  stop: () => {},
  permission: () => true,
  hasPermission: () => true,
  confirm: async () => true,
  bots: () => sources,
};
const journal = new RemoteJournal(join(mkdtempSync(join(tmpdir(), "aegis-remote-bots-")), "state"), (x) => x, (x) => x);
journal.update((s) => {
  s.config = { enabled: true };
  s.devices = [{ peerId: "phone", name: "test", pairedAt: 1 }];
});
const gateway = new RemoteGateway(journal, runtime);
let sequence = 0;
const snapshot = async () => (await gateway.dispatch({ id: String(++sequence), method: "snapshot" }, "phone")).result;

// Before bots are set up the snapshot says nothing of them, like an older Mac.
sources = null;
let state = await snapshot();
assert.equal("bots" in state, false);
assert.equal("mainBotSessionId" in state, false);
const before = state.revision;

// A Mac with no bots says so.
sources = { bots: [], tasks: [], parents: new Map(), mainBotSessionId: null };
state = await snapshot();
assert.deepEqual(state.bots, []);
assert.equal("mainBotSessionId" in state, false);
assert.notEqual(state.revision, before, "phones that poll see the change");

sources = { bots: [bot("bob-bot", "bob")], tasks: [], parents: new Map([["task", "bob"]]), mainBotSessionId: "aegis" };
state = await snapshot();
assert.deepEqual(state.bots, [{ id: "bob-bot", sessionId: "bob", name: "bob-bot", role: "Developer", avatarShape: "circle", avatarColor: "orange" }]);
assert.equal(state.mainBotSessionId, "aegis");
const task = state.sessions.find((s) => s.id === "task");
assert.equal(task.botId, "bob-bot");
assert.ok(task.runId, "a bot's running task keeps its run id");
assert.equal("botId" in state.sessions.find((s) => s.id === "free"), false);
assert.deepEqual(state.sessions.map((s) => s.id), ["aegis", "bob", "task", "free"], "the list itself is unchanged");
assert.equal(state.sessions.find((s) => s.id === "free").state, "review", "where a task stands goes with it");
assert.equal("state" in task, false);

// What the Aegis conversation draws: who gave a bot its task, its waits and the tasks whose workflow waits to start.
sources = {
  ...sources,
  tasks: [{ botId: "bob-bot", sessionId: "task", givenBy: "aegis" }],
  waits: [
    { id: "w1", label: "checks on PR 12", kind: "pr", target: "o/r#12", url: "https://example.test", waitsFor: "checks", by: null, expiresAt: null, status: "waiting", createdAt: 1, checkedAt: 2, problem: null, stands: "2 of 3 passed", ended: null, facts: [], readAt: null },
  ],
  workflowCards: ["task", "not-listed"],
};
state = await snapshot();
assert.equal(state.sessions.find((s) => s.id === "task").giver, "Aegis");
assert.deepEqual(state.waits, [{ id: "w1", label: "checks on PR 12", kind: "pr", target: "o/r#12", status: "waiting", stands: "2 of 3 passed", by: null, problem: null, ended: null, facts: [], readAt: null }]);
assert.deepEqual(state.workflowCards, ["task"], "only tasks the phone lists");
// Without the Aegis conversation in the list, its waits and cards stay on the Mac.
sources = { ...sources, mainBotSessionId: null };
state = await snapshot();
assert.equal("waits" in state, false);
assert.equal("workflowCards" in state, false);
sources = { ...sources, mainBotSessionId: "aegis", tasks: [], waits: [], workflowCards: [] };

// Taken out from under the bot: it is nobody's again.
const owned = state.revision;
sources = { ...sources, parents: new Map() };
state = await snapshot();
assert.equal("botId" in state.sessions.find((s) => s.id === "task"), false);
assert.notEqual(state.revision, owned);

gateway.close();
console.log("gateway-bots: ok");
