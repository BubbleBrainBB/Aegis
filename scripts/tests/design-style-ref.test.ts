import assert from "node:assert/strict";
import { designStyleTags, sameDesignStyle, sanitizeDesignStyleRef } from "../../src/shared/design-style-ref";
import { useComposerQueueStore } from "../../src/ui/store/useComposerQueueStore";

// The renderer's snapshot is validated before it is used or stored.
assert.equal(sanitizeDesignStyleRef(undefined), undefined);
assert.equal(sanitizeDesignStyleRef("warm-paper"), undefined);
assert.equal(sanitizeDesignStyleRef({}), undefined, "no id says nothing");
assert.equal(sanitizeDesignStyleRef({ id: "bad id" }), undefined);
assert.deepEqual(sanitizeDesignStyleRef({ id: null, name: "ignored" }), { id: null }, "sent with no style");
assert.deepEqual(sanitizeDesignStyleRef({ id: "warm-paper", name: " Warm\n<Paper> ", extra: 1 }), { id: "warm-paper", name: "Warm Paper" });
assert.deepEqual(sanitizeDesignStyleRef({ id: "warm-paper", name: 3 }), { id: "warm-paper" });

const warm = { id: "warm-paper", name: "Warm Paper" };
const lavender = { id: "lavender-haze", name: "Lavender Haze" };
const none = { id: null };
assert(sameDesignStyle(warm, { id: "warm-paper" }));
assert(!sameDesignStyle(warm, lavender));
assert(!sameDesignStyle(warm, none));
assert(sameDesignStyle(none, { id: null }));
assert(!sameDesignStyle(none, undefined), "none is a record; no record is not");
assert(sameDesignStyle(undefined, undefined));

// A style shows on the first message sent with it and where it changes; the same one in a row shows once.
const user = (designStyle?: typeof warm | typeof none, extra: Record<string, unknown> = {}) => ({ type: "user_prompt", ...(designStyle ? { designStyle } : {}), ...extra });
const answer = { type: "assistant" };
const tags = (messages: Parameters<typeof designStyleTags>[0]) => [...designStyleTags(messages)].map(([i, label]) => `${i}:${label}`).join(" ");
assert.equal(tags([user(warm), answer, user(warm), answer, user(warm)]), "0:Warm Paper");
assert.equal(tags([user(warm), answer, user(lavender), user(lavender), user(warm)]), "0:Warm Paper 2:Lavender Haze 4:Warm Paper");
// Cleared: "No style" once, on the first message after one that had a style.
assert.equal(tags([user(warm), user(none), user(none), user(lavender)]), "0:Warm Paper 1:No style 3:Lavender Haze");
// A conversation that never had a style says nothing about having none.
assert.equal(tags([user(none), answer, user(none)]), "");
assert.equal(tags([user(none), user(warm)]), "1:Warm Paper");
// Messages from before styles were recorded are left alone, and not guessed from their neighbours.
assert.equal(tags([user(), answer, user(), user(warm), user(), user(warm), user(none)]), "3:Warm Paper 6:No style");
assert.equal(tags([user(), user()]), "");
// Only the user's own bubbles carry it: a comment sent from a thread or a workflow prompt neither shows nor counts.
assert.equal(tags([user(warm), user(lavender, { design: { kind: "design-comment" } }), user(lavender, { workflowPrompt: "event" }), user(warm), user(lavender)]), "0:Warm Paper 4:Lavender Haze");
// A style with no name on record falls back to its id; the record is never rewritten.
const history = [user({ id: "warm-paper" }), user(lavender)];
const before = JSON.stringify(history);
assert.equal(tags(history), "0:warm-paper 1:Lavender Haze");
assert.equal(JSON.stringify(history), before);

// Queued messages batch into one turn only while they share a style: each goes out with the one it was queued with.
const queue = useComposerQueueStore.getState();
const item = (id: string, designStyle?: typeof warm | typeof none) => ({ id, displayPrompt: id, effectivePrompt: id, attachments: [], references: {}, ...(designStyle ? { designStyle } : {}) });
for (const queued of [item("a", warm), item("b", warm), item("c", lavender), item("d", none), item("e", none), item("f"), item("g", warm)]) queue.enqueue("s", queued);
const batch = () => {
  const items = useComposerQueueStore.getState().takeNextBatch("s");
  return `${items.map((i) => i.id).join(",")}:${items[0]?.designStyle ? items[0].designStyle.id ?? "none" : "-"}`;
};
assert.equal(batch(), "a,b:warm-paper");
assert.equal(batch(), "c:lavender-haze");
assert.equal(batch(), "d,e:none");
assert.equal(batch(), "f:-");
assert.equal(batch(), "g:warm-paper");
assert.equal(batch(), ":-");

console.log("Design style record: sanitize, compare, bubble tags (first, switch, clear, unrecorded history) and queue batching passed.");
