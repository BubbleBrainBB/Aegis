// Designs on the phone: a design's boards in canvas order with no markup, its
// comments, a board's picture in pieces, and the person's comments from the phone.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { RemoteGateway } = require("../../dist-electron/electron/remote/gateway.js");
const { RemoteJournal } = require("../../dist-electron/electron/remote/journal.js");
const { remoteDesign, remoteComment } = require("../../dist-electron/shared/remote/designs.js");
const { ATTACHMENT_CHUNK_BYTES } = require("../../dist-electron/shared/remote/protocol.js");

const board = (id, x, y, extra = {}) => ({ id, name: id, x, y, width: 400, height: 300, contentRevision: 3, placementRevision: 1, html: "<div>secret markup</div>", ...extra });
const doc = {
  id: "d1",
  title: "Checkout",
  updatedAt: 10,
  revision: 7,
  pages: [{ id: "p1", name: "Page 1" }, { id: "p2", name: "Mobile" }],
  boards: [board("b-low", 0, 500), board("b-right", 500, 0, { pageId: "p2" }), board("b-left", 0, 0, { pageId: "gone" })],
};
const comment = (id, boardId, extra = {}) => ({
  id, boardId, contentRevision: 3, anchor: {}, author: { kind: "user" }, toAgent: false, status: "open", text: "Tighten this", resolved: false,
  messages: [{ id: id + "-m", author: { kind: "user" }, text: "Tighten this", createdAt: 1, toAgent: false }, { id: id + "-r", author: { kind: "agent", name: "Claude" }, text: "Done.", createdAt: 2, toAgent: false }],
  createdAt: 1, updatedAt: 2, ...extra,
});

// The shape the phone gets.
{
  const design = remoteDesign(doc, [comment("c1", "b-left"), comment("c2", "not-a-board")]);
  assert.deepEqual(design.boards.map((b) => b.id), ["b-left", "b-right", "b-low"], "top to bottom, then left to right");
  assert.deepEqual(design.boards.map((b) => b.pageId), ["p1", "p2", "p1"], "a board naming no page, or a gone one, is on the first page");
  assert.equal(JSON.stringify(design).includes("secret markup"), false, "no board markup leaves the Mac");
  assert.deepEqual(design.comments.map((c) => c.id), ["c1"], "comments on boards it lists");
  assert.deepEqual(design.comments[0].messages.map((m) => [m.author, m.fromAgent]), [["You", false], ["Claude", true]]);
  // A comment from before threads: its own text is its one message.
  const legacy = remoteComment({ ...comment("c3", "b-left"), messages: [] });
  assert.deepEqual(legacy.messages.map((m) => m.text), ["Tighten this"]);
}

// Through the gateway.
const png = Buffer.alloc(ATTACHMENT_CHUNK_BYTES + 777);
for (let i = 0; i < png.length; i++) png[i] = i % 253;
const posted = [];
const runtime = {
  projects: () => [],
  sessions: () => [],
  history: () => [],
  start: async () => "x",
  send: async () => true,
  stop: () => {},
  permission: () => true,
  hasPermission: () => true,
  confirm: async () => true,
  designs: () => [{ id: "d1", title: "Checkout", updatedAt: 10, boardCount: 3, openComments: 1, project: null, coverBoardId: "b-left" }],
  design: (id) => (id === "d1" ? remoteDesign(doc, [comment("c1", "b-left")]) : null),
  designImage: async (id, boardId, size) => (id === "d1" && boardId === "b-left" ? { mimeType: size === "full" ? "image/png" : "image/jpeg", bytes: size === "full" ? png : Buffer.from("thumb") } : null),
  designComment: (input) => {
    posted.push(input);
    return remoteComment(comment(input.commentId ?? input.messageId, input.boardId));
  },
};
const journal = new RemoteJournal(join(mkdtempSync(join(tmpdir(), "aegis-remote-designs-")), "state"), (x) => x, (x) => x);
journal.update((s) => {
  s.config = { enabled: true };
  s.devices = [{ peerId: "phone", name: "test", pairedAt: 1 }];
});
const gateway = new RemoteGateway(journal, runtime);
let sequence = 0;
const ask = (request, peer = "phone") => gateway.dispatch({ id: String(++sequence), ...request }, peer);

assert.equal((await ask({ method: "designs.list" })).result[0].coverBoardId, "b-left");
assert.equal((await ask({ method: "design.read", documentId: "d1" })).result.boards.length, 3);
assert.ok((await ask({ method: "design.read", documentId: "d9" })).error, "a design the phone may not see");

const thumb = (await ask({ method: "design.image", documentId: "d1", boardId: "b-left", size: "thumb", offset: 0 })).result;
assert.deepEqual([thumb.mimeType, Buffer.from(thumb.data, "base64").toString(), thumb.done], ["image/jpeg", "thumb", true]);
const pieces = [];
for (let offset = 0; ; ) {
  const r = (await ask({ method: "design.image", documentId: "d1", boardId: "b-left", size: "full", offset })).result;
  const piece = Buffer.from(r.data, "base64");
  pieces.push(piece);
  offset += piece.length;
  if (r.done) break;
}
assert.equal(pieces.length, 2);
assert.ok(Buffer.concat(pieces).equals(png));
assert.ok((await ask({ method: "design.image", documentId: "d1", boardId: "b-x", size: "thumb", offset: 0 })).error);

const reply = (await ask({ method: "design.comment", documentId: "d1", boardId: "b-left", commentId: "c1", messageId: "m-1", text: "  Looks right now  " })).result;
assert.equal(reply.id, "c1");
assert.deepEqual(posted[0], { documentId: "d1", boardId: "b-left", commentId: "c1", messageId: "m-1", text: "Looks right now" });
await ask({ method: "design.comment", documentId: "d1", boardId: "b-left", messageId: "m-2", text: "New thread" });
assert.equal(posted[1].commentId, undefined, "without a thread it starts one");
assert.ok((await ask({ method: "design.comment", documentId: "d1", boardId: "b-left", messageId: "m-3", text: "   " })).error, "an empty comment");
assert.equal((await ask({ method: "designs.list" }, "attacker")).error, "UNAUTHORIZED");

gateway.close();
console.log("gateway-designs: ok");
