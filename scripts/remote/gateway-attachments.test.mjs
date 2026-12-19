// Attachments on the phone: a picture of a file attached to a message, and its
// bytes in chunks. The phone names only the session and the attachment; the
// path comes from the Mac's own history and must be one of its attachment copies.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { RemoteGateway } = require("../../dist-electron/electron/remote/gateway.js");
const { RemoteJournal } = require("../../dist-electron/electron/remote/journal.js");
const { ATTACHMENT_CHUNK_BYTES } = require("../../dist-electron/shared/remote/protocol.js");
const { projectMessages } = require("../../dist-electron/shared/remote/projection.js");

// The phone learns of tool pictures from the projected history: their names and ids, nothing else.
{
  const [projected] = projectMessages([
    {
      type: "user",
      uuid: "u",
      message: {
        content: [
          {
            type: "tool_result",
            tool_use_id: "t",
            content: "",
            images: [{ id: "i", path: "/p/x.png", name: "x.png", size: 3, mimeType: "image/png", kind: "image", data: "AAAA" }],
            mediaRefs: [{ sessionId: "s", sha256: "a".repeat(64), mimeType: "image/png", sizeBytes: 5, extra: true }],
          },
        ],
      },
    },
  ]);
  const block = projected.raw.message.content[0];
  assert.deepEqual(block.images, [{ id: "i", path: "/p/x.png", name: "x.png", size: 3, mimeType: "image/png", kind: "image" }]);
  assert.deepEqual(block.mediaRefs, [{ sessionId: "s", sha256: "a".repeat(64), mimeType: "image/png", sizeBytes: 5 }]);
}

const dir = mkdtempSync(join(tmpdir(), "aegis-remote-attachments-"));
const copies = join(dir, "attachments");
mkdirSync(copies);
const bytes = Buffer.alloc(ATTACHMENT_CHUNK_BYTES * 2 + 1234, 7);
for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31) % 251;
const video = join(copies, "clip.mp4");
writeFileSync(video, bytes);
const outside = join(dir, "secret.txt");
writeFileSync(outside, "not an attachment");
const picture = join(copies, "shot.png");
writeFileSync(picture, "png");

const prompt = (id, attachments) => ({ id, role: "user", text: "look", raw: { type: "user_prompt", prompt: "look", attachments } });
const histories = {
  s: [
    prompt("m1", [
      { id: "clip", path: video, name: "clip.mp4", size: bytes.length, mimeType: "video/mp4", kind: "file" },
      { id: "shot", path: picture, name: "shot.png", size: 3, mimeType: "image/png", kind: "image" },
      { id: "leak", path: outside, name: "secret.txt", size: 17, mimeType: "text/plain", kind: "file" },
    ]),
  ],
  hidden: [prompt("m2", [{ id: "other", path: video, name: "clip.mp4", size: bytes.length, mimeType: "video/mp4", kind: "file" }])],
};
// What tools made: a picture one saved outside the attachment copies, and a Computer use screenshot.
const generated = join(dir, "generated.png");
writeFileSync(generated, "generated");
histories.s.push({
  id: "m3",
  role: "tool",
  text: "",
  raw: {
    type: "user",
    message: {
      content: [
        {
          type: "tool_result",
          tool_use_id: "t1",
          content: "",
          images: [
            { id: "gen", path: generated, name: "generated.png", size: 9, mimeType: "image/png", kind: "image" },
            { id: "not-a-picture", path: outside, name: "secret.txt", size: 17, mimeType: "image/png", kind: "image" },
          ],
          mediaRefs: [{ sessionId: "s", sha256: "a".repeat(64), mimeType: "image/png", sizeBytes: 5 }, { sessionId: "s", sha256: "b".repeat(64), mimeType: "image/png", sizeBytes: 5 }],
        },
      ],
    },
  },
});
const frame = join(dir, "frame.png");
writeFileSync(frame, "frame");
let drawn = 0;
const runtime = {
  projects: () => [{ id: "p", name: "P", path: dir }],
  sessions: () => [{ id: "s", projectId: "p", title: "s", provider: "claude", status: "idle", updatedAt: 1, runId: null }],
  history: (id) => histories[id] ?? [],
  start: async () => "x",
  send: async () => true,
  stop: () => {},
  permission: () => true,
  hasPermission: () => true,
  confirm: async () => true,
  attachmentReadable: (path) => path.startsWith(copies + "/"),
  imageReadable: (path) => path.endsWith(".png"),
  computerUseFrame: (sessionId, sha256) => (sessionId === "s" && sha256 === "a".repeat(64) ? { path: frame, mimeType: "image/png" } : null),
  attachmentPreview: async (path) => {
    drawn += 1;
    return path === picture ? Buffer.from("jpeg") : null;
  },
};
const journal = new RemoteJournal(join(dir, "state"), (x) => x, (x) => x);
journal.update((s) => {
  s.config = { enabled: true };
  s.devices = [{ peerId: "phone", name: "test", pairedAt: 1 }];
});
const gateway = new RemoteGateway(journal, runtime);
let sequence = 0;
const ask = (request, peer = "phone") => gateway.dispatch({ id: String(++sequence), ...request }, peer);

// The picture, drawn once and kept.
let reply = await ask({ method: "attachment.preview", sessionId: "s", attachmentId: "shot" });
assert.deepEqual(reply.result, { mimeType: "image/jpeg", data: Buffer.from("jpeg").toString("base64") });
await ask({ method: "attachment.preview", sessionId: "s", attachmentId: "shot" });
assert.equal(drawn, 1);
// A file the Mac cannot draw has none.
assert.deepEqual((await ask({ method: "attachment.preview", sessionId: "s", attachmentId: "clip" })).result, { mimeType: null, data: null });

// The bytes, chunk by chunk.
const read = [];
let offset = 0;
for (;;) {
  const { result } = await ask({ method: "attachment.read", sessionId: "s", attachmentId: "clip", offset });
  assert.equal(result.size, bytes.length);
  assert.equal(result.mimeType, "video/mp4");
  const chunk = Buffer.from(result.data, "base64");
  assert.ok(chunk.length <= ATTACHMENT_CHUNK_BYTES);
  read.push(chunk);
  offset += chunk.length;
  if (result.done) break;
}
assert.equal(read.length, 3);
assert.ok(Buffer.concat(read).equals(bytes));
assert.equal((await ask({ method: "attachment.read", sessionId: "s", attachmentId: "clip", offset: bytes.length + 1 })).error, "FILE_UNAVAILABLE");

// What tools made, by the same requests.
const whole = async (attachmentId) => Buffer.from((await ask({ method: "attachment.read", sessionId: "s", attachmentId, offset: 0 })).result.data, "base64").toString();
assert.equal(await whole("gen"), "generated");
assert.equal(await whole("cu:" + "a".repeat(64)), "frame");
assert.equal((await ask({ method: "attachment.read", sessionId: "s", attachmentId: "not-a-picture", offset: 0 })).error, "FILE_UNAVAILABLE", "a tool result naming a file that is not a picture");
assert.equal((await ask({ method: "attachment.read", sessionId: "s", attachmentId: "cu:" + "b".repeat(64), offset: 0 })).error, "FILE_UNAVAILABLE", "a screenshot the Mac cannot find or check");

// What the phone may not have.
assert.equal((await ask({ method: "attachment.read", sessionId: "s", attachmentId: "leak", offset: 0 })).error, "FILE_UNAVAILABLE", "a path outside the attachment copies");
assert.equal((await ask({ method: "attachment.read", sessionId: "s", attachmentId: "nope", offset: 0 })).error, "FILE_UNAVAILABLE", "an attachment no message names");
assert.equal((await ask({ method: "attachment.read", sessionId: "hidden", attachmentId: "other", offset: 0 })).error, "SCOPE_DENIED", "a session the phone does not list");
assert.equal((await ask({ method: "attachment.preview", sessionId: "s", attachmentId: "shot" }, "attacker")).error, "UNAUTHORIZED");
assert.ok((await ask({ method: "attachment.read", sessionId: "s", attachmentId: "clip", offset: -1 })).error, "a negative offset is refused");

gateway.close();
console.log("gateway-attachments: ok");
