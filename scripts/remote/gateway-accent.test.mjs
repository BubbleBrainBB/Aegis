// The theme's accent on the phone: the window reports it, the gateway sends it
// with the session list, and a report that is not two colors is ignored.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { RemoteGateway } = require("../../dist-electron/electron/remote/gateway.js");
const { RemoteJournal } = require("../../dist-electron/electron/remote/journal.js");
const { parseAccent, sameAccent } = require("../../dist-electron/shared/remote/accent.js");

// What the window may say.
assert.deepEqual(parseAccent({ light: "#2563EB", dark: "#3b82f6" }), { light: "#2563eb", dark: "#3b82f6" });
for (const bad of [null, "#fff", [], { light: "#2563eb" }, { light: "blue", dark: "#3b82f6" }, { light: "#fff", dark: "#000" }, { light: "#2563eb", dark: "#3b82f6; x" }]) {
  assert.equal(parseAccent(bad), null, JSON.stringify(bad));
}
assert.equal(sameAccent({ light: "#111111", dark: "#222222" }, { light: "#111111", dark: "#222222" }), true);
assert.equal(sameAccent(null, { light: "#111111", dark: "#222222" }), false);

let accent = null;
const runtime = {
  projects: () => [{ id: "p", name: "P", path: "/tmp" }],
  sessions: () => [{ id: "s", projectId: "p", title: "s", provider: "claude", status: "idle", updatedAt: 1, runId: null }],
  history: () => [],
  start: async () => "x",
  send: async () => true,
  stop: () => {},
  permission: () => true,
  hasPermission: () => true,
  confirm: async () => true,
  accent: () => accent,
};
const journal = new RemoteJournal(join(mkdtempSync(join(tmpdir(), "aegis-remote-accent-")), "state"), (x) => x, (x) => x);
journal.update((s) => {
  s.config = { enabled: true };
  s.devices = [{ peerId: "phone", name: "test", pairedAt: 1 }];
});
const gateway = new RemoteGateway(journal, runtime);
let sequence = 0;
const snapshot = async () => (await gateway.dispatch({ id: String(++sequence), method: "snapshot" }, "phone")).result;

// Before the window has said, the phone keeps its own.
let state = await snapshot();
assert.equal("accent" in state, false);
const before = state.revision;

accent = { light: "#cc7d5e", dark: "#cc7d5e" };
state = await snapshot();
assert.deepEqual(state.accent, { light: "#cc7d5e", dark: "#cc7d5e" });
assert.notEqual(state.revision, before, "phones that poll see the change");

gateway.close();
console.log("gateway-accent: ok");
