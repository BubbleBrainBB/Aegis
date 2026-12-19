// Pages on the phone: the list, pinned first then newest, and a page's Markdown
// in pieces that put it back together exactly, emoji at a seam included.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { RemoteGateway } = require("../../dist-electron/electron/remote/gateway.js");
const { RemoteJournal } = require("../../dist-electron/electron/remote/journal.js");
const { PAGE_CHUNK_CHARS } = require("../../dist-electron/shared/remote/pages.js");

const info = (id, extra = {}) => ({ id, title: id, parentId: null, pinned: false, revision: 1, editedBy: null, reviewing: false, createdAt: 1, updatedAt: 1, ...extra });
// A long page whose first chunk would end in the middle of an emoji.
const long = "a".repeat(PAGE_CHUNK_CHARS - 1) + "😀" + "b".repeat(PAGE_CHUNK_CHARS) + "# end";
const docs = {
  notes: { ...info("notes", { updatedAt: 5 }), content: "# Notes\n\nShort.", review: null },
  long: { ...info("long", { updatedAt: 9, editedBy: "claude" }), content: long, review: null },
  pinned: { ...info("pinned", { pinned: true, updatedAt: 2 }), content: "pinned", review: null },
};
let pages = { pages: Object.values(docs).map(({ content, review, ...i }) => i), previews: [{ id: "notes", opening: "# Notes\n\nShort." }] };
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
  pages: () => pages,
  page: (id) => docs[id] ?? null,
};
const journal = new RemoteJournal(join(mkdtempSync(join(tmpdir(), "aegis-remote-pages-")), "state"), (x) => x, (x) => x);
journal.update((s) => {
  s.config = { enabled: true };
  s.devices = [{ peerId: "phone", name: "test", pairedAt: 1 }];
});
const gateway = new RemoteGateway(journal, runtime);
let sequence = 0;
const ask = (request, peer = "phone") => gateway.dispatch({ id: String(++sequence), ...request }, peer);

const list = (await ask({ method: "pages.list" })).result;
assert.deepEqual(list.map((p) => p.id), ["pinned", "long", "notes"]);
assert.equal(list.find((p) => p.id === "notes").opening, "# Notes\n\nShort.");
assert.equal(list.find((p) => p.id === "long").editedBy, "claude");
assert.equal("content" in list[0], false, "the list carries no page text");

// A whole page, piece by piece.
let text = "";
let offset = 0;
let pieces = 0;
for (;;) {
  const chunk = (await ask({ method: "page.read", pageId: "long", offset })).result;
  assert.equal(chunk.total, long.length);
  assert.ok(JSON.stringify(chunk).length < 200 * 1024, "one piece fits a relay message");
  text += chunk.content;
  offset += chunk.content.length;
  pieces += 1;
  if (chunk.done) break;
}
assert.equal(text, long);
assert.equal(pieces, 3);
assert.equal((await ask({ method: "page.read", pageId: "notes", offset: 0 })).result.content, "# Notes\n\nShort.");

assert.ok((await ask({ method: "page.read", pageId: "gone", offset: 0 })).error, "a page the Mac doesn't have");
assert.equal((await ask({ method: "pages.list" }, "attacker")).error, "UNAUTHORIZED");
pages = null;
assert.ok((await ask({ method: "pages.list" })).error, "a Mac without Pages says so");

gateway.close();
console.log("gateway-pages: ok");
