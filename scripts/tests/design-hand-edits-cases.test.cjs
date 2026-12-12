// Hand edits and agent writes, case by case, through the real repository on a
// SQLite file (plain Node, no Electron): what an agent may save over a board
// the user changed by hand, and what it may not.
//
//   npm run transpile:electron && node scripts/tests/design-hand-edits-cases.test.cjs
//
// Prints one block per case (what should happen, what did) and fails if any is wrong.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-hand-edit-cases-'));
const load = Module._load;
Module._load = function (name, ...args) {
  return name === 'electron' ? { app: { getPath: () => tmp }, BrowserWindow: { getAllWindows: () => [] } } : load.call(this, name, ...args);
};
const dist = path.resolve(__dirname, '../../dist-electron');
const L = require(path.join(dist, 'shared/design-layers.js'));
const H = require(path.join(dist, 'shared/design-hand-edits.js'));
const { DesignRepository } = require(path.join(dist, 'electron/design/repository.js'));

const flat = (nodes) => nodes.flatMap((l) => [l, ...flat(l.children)]);
const layers = (html) => flat(L.readDesignLayers(html));
const find = (html, by) => layers(html).find(typeof by === 'string' ? (l) => l.text === by && !l.children.length : by);
const texts = (html) => layers(html).filter((l) => !l.children.length).map((l) => l.text);
const styleOf = (html, id) => Object.fromEntries(H.readDeclarations(layers(html).find((l) => l.id === id)?.styles.cssText ?? ''));
const parentOf = (html, id) => layers(html).find((l) => l.children.some((c) => c.id === id));
const AGENT = { kind: 'agent', name: 'Agent' };
const USER = { kind: 'user' };

let seq = 0;
/** A store with one board the agent wrote. `user` and `agent` save whole boards as each would; `read` is the agent being given the board's HTML. */
function store(name, html) {
  const repo = new DesignRepository(path.join(tmp, `${name}.db`));
  const session = 's';
  const d = repo.create(session, name, '', `op-${++seq}`);
  repo.update(session, { documentId: d.id, operationId: `op-${++seq}`, operations: [{ type: 'add', name: 'A', html }] }, undefined, AGENT);
  const doc = () => repo.read(session, d.id);
  const board = (i = 0) => doc().boards[i];
  const s = {
    repo, session, id: d.id, board, doc, last: '',
    update(author, operations, summary) {
      return repo.update(session, { documentId: d.id, operationId: `op-${++seq}`, ...(summary ? { summary } : {}), operations }, undefined, author);
    },
    user: (html, i = 0) => s.update(USER, [{ type: 'content', boardId: board(i).id, expectedRevision: board(i).contentRevision, html }]),
    /** An agent's update: 'saved', or the refusal's code (the whole message is in `last`). */
    try(operations, summary) {
      try { s.update(AGENT, operations, summary); s.last = ''; return 'saved'; } catch (e) { s.last = String(e.message); return s.last.split(':')[0]; }
    },
    agent: (html, opts = {}) =>
      s.try([{ type: 'content', boardId: board(opts.board ?? 0).id, expectedRevision: opts.revision ?? board(opts.board ?? 0).contentRevision, html, ...(opts.overwrite ? { overwriteHandEdits: true } : {}) }], opts.summary),
    patch: (find, replace, i = 0) => s.try([{ type: 'patch', boardId: board(i).id, expectedRevision: board(i).contentRevision, find, replace }]),
    read: (i = 0) => (repo.noteShown(session, [board(i)]), board(i).html),
    duplicate: (i = 0) => s.update(USER, [{ type: 'duplicate', boardId: board(i).id, expectedRevision: board(i).contentRevision }]),
    /** Forgets the record, as on a board last saved before records were kept. */
    legacy() {
      repo.db.exec("UPDATE design_revisions SET snapshot = json_remove(snapshot, '$.boards[0].handEdits', '$.boards[1].handEdits')");
      return s;
    },
  };
  return s;
}
/** Unchanged by a refused write: same HTML, same revisions. */
const frozen = (s, i = 0) => {
  const before = JSON.stringify([s.board(i).html, s.board(i).contentRevision, s.doc().revision]);
  return () => JSON.stringify([s.board(i).html, s.board(i).contentRevision, s.doc().revision]) === before;
};

const BUTTONS = '<main><h1>Title</h1><div class="actions"><button>Buy</button><button>Cancel</button></div><p>Body</p></main>';

const cases = {
  // --- The approved rules -----------------------------------------------------
  'G1 old content under the new revision number is not enough: the agent must have read the board': () => {
    const s = store('g1', BUTTONS);
    const v10 = s.board().html;
    s.user(L.editDesignLayer(v10, find(v10, (l) => l.tag === 'div').id, { type: 'remove' }));
    const same = frozen(s);
    // It knows the number (the design context tells it), not the content: its own markup, and its markup with ids.
    const a = s.agent(BUTTONS.replace('Title', 'New title'));
    const b = s.agent(v10.replace('Title', 'New title'));
    return {
      expect: 'both refused as HAND_EDITS_UNREAD, the message says what was changed and to read the board; nothing saved',
      actual: `${a} / ${b} · untouched ${same()} · message: ${s.last.slice(0, 150)}…`,
      ok: a === 'HAND_EDITS_UNREAD' && b === 'HAND_EDITS_UNREAD' && same() && /deleted by hand/.test(s.last) && /design_read/.test(s.last),
    };
  },
  'G2 a small change goes in as a patch on the board as it is, read or not': () => {
    const s = store('g2', BUTTONS);
    s.user(L.editDesignLayer(s.board().html, find(s.board().html, (l) => l.tag === 'div').id, { type: 'remove' }));
    const record = JSON.stringify(s.board().handEdits);
    const outcome = s.patch('>Title<', '>New title<');
    return {
      expect: 'saved; the buttons stay deleted; the record is unchanged',
      actual: `${outcome} · leaf texts ${JSON.stringify(texts(s.board().html))} · record unchanged ${JSON.stringify(s.board().handEdits) === record}`,
      ok: outcome === 'saved' && texts(s.board().html).join() === 'New title,Body' && JSON.stringify(s.board().handEdits) === record,
    };
  },
  'G3 read, then the user edits again: the old number conflicts, the new number alone is unread, a new read goes through': () => {
    const s = store('g3', BUTTONS);
    s.user(L.editDesignLayer(s.board().html, find(s.board().html, 'Cancel').id, { type: 'remove' }));
    const v11 = s.read();
    const at = s.board().contentRevision;
    s.user(L.replaceDesignLayerStyle(s.board().html, find(s.board().html, 'Body').id, 'color: red !important'));
    const same = frozen(s);
    const stale = s.agent(v11.replace('Title', 'T2'), { revision: at });
    const numberOnly = s.agent(v11.replace('Title', 'T2'));
    const untouched = same();
    const fresh = s.agent(s.read().replace('Title', 'T2'));
    return {
      expect: 'REVISION_CONFLICT, then HAND_EDITS_UNREAD, nothing saved by either; after reading again: saved with both hand edits',
      actual: `${stale} / ${numberOnly} · untouched ${untouched} · after reading ${fresh}: ${JSON.stringify(texts(s.board().html))} color ${styleOf(s.board().html, find(s.board().html, 'Body').id).color}`,
      ok: stale === 'REVISION_CONFLICT' && numberOnly === 'HAND_EDITS_UNREAD' && untouched && fresh === 'saved' && texts(s.board().html).join() === 'T2,Buy,Body' && /red/.test(s.board().html),
    };
  },
  'G4 having read the board, a write that still undoes hand edits is refused with the list': () => {
    const s = store('g4', BUTTONS);
    const v10 = s.board().html;
    s.user(L.editDesignLayer(v10, find(v10, (l) => l.tag === 'div').id, { type: 'remove' }));
    const pasted = L.pasteDesignLayers(s.board().html, '<span class="tag">New</span>', { parentId: find(s.board().html, (l) => l.tag === 'main').id, index: 0 });
    s.user(pasted.html);
    s.user(L.replaceDesignLayerStyle(s.board().html, find(s.board().html, 'Body').id, 'color: red !important'));
    const v13 = s.read();
    const same = frozen(s);
    // Back from its earlier markup (with ids): the deleted buttons return and the pasted layer is missing.
    const back = s.agent(v10.replace('Title', 'T2'));
    const backMsg = s.last;
    // Without ids: no layer can be told.
    const nameless = s.agent('<main><span class="tag">New</span><h1>T2</h1><p>Body</p></main>');
    const namelessMsg = s.last;
    // As read, with only the title changed: nothing undone.
    const fine = (same(), s.agent(v13.replace('Title', 'T2')));
    return {
      expect: 'HAND_EDITS_OVERWRITE naming the deleted layer that is back and the hand-made one that is missing; the id-less write names the unnamed layer; nothing saved by either; the write made on what was read is saved',
      actual: `${back}: ${backMsg.slice(22, 260)}… · ${nameless}: ${namelessMsg.slice(22, 200)}… · as read ${fine}: ${JSON.stringify(texts(s.board().html))}`,
      ok: back === 'HAND_EDITS_OVERWRITE' && /deleted by hand, back in this write/.test(backMsg) && /span "New": made by hand/.test(backMsg) && /overwriteHandEdits: true/.test(backMsg) &&
        nameless === 'HAND_EDITS_OVERWRITE' && /does not name the layer|names no layers/.test(namelessMsg) && fine === 'saved' && texts(s.board().html).join() === 'New,T2,Body',
    };
  },
  'G5 the same write declared as what the user asked for: saved, said in the history, and undone in one step': () => {
    const s = store('g5', BUTTONS);
    const v10 = s.board().html;
    s.user(L.editDesignLayer(v10, find(v10, (l) => l.tag === 'div').id, { type: 'remove' }));
    s.user(L.replaceDesignLayerStyle(s.board().html, find(s.board().html, 'Body').id, 'color: red !important'));
    const hand = s.board();
    s.read();
    const refused = s.agent(v10.replace('Title', 'T2'), { summary: 'Brought the buttons back' });
    const declared = s.agent(v10.replace('Title', 'T2'), { summary: 'Brought the buttons back', overwrite: true });
    const top = s.repo.history(s.session, s.id)[0];
    const after = s.board();
    // Undo, as the canvas does it: the board back to the version before.
    s.repo.restore(s.session, s.id, top.revision - 1, s.doc().revision, `op-${++seq}`, [after.id], USER, { summary: 'Undo · Brought the buttons back' });
    const undone = s.board();
    return {
      expect: 'refused, then saved with the flag; the color set by hand is still kept (its layer was named); the version says "1 hand edit not kept"; the deletion is off the record; undo brings back the board and its record',
      actual: `${refused} → ${declared} · ${JSON.stringify(texts(after.html))} color ${styleOf(after.html, find(after.html, 'Body').id).color} · version "${top.summary}" by ${top.author.kind} · record after ${JSON.stringify(after.handEdits)} · undone ${JSON.stringify(texts(undone.html))}, record back ${JSON.stringify(undone.handEdits) === JSON.stringify(hand.handEdits)}`,
      ok: refused === 'HAND_EDITS_OVERWRITE' && declared === 'saved' && texts(after.html).join() === 'T2,Buy,Cancel,Body' && /red !important/.test(after.html) &&
        top.summary === 'Brought the buttons back · 1 hand edit not kept' && !after.handEdits.removed && !!after.handEdits.layers &&
        undone.html === hand.html && JSON.stringify(undone.handEdits) === JSON.stringify(hand.handEdits),
    };
  },
  'G6 a refusal saves nothing of the update, and leaves no trace of it': () => {
    const s = store('g6', BUTTONS);
    s.update(AGENT, [{ type: 'add', name: 'B', html: '<main><h2>Other</h2></main>' }]);
    s.user(L.editDesignLayer(s.board(0).html, find(s.board(0).html, 'Cancel').id, { type: 'remove' }), 0);
    s.read(1);
    const before = JSON.stringify(s.doc().boards.map((b) => [b.html, b.contentRevision]));
    const revision = s.doc().revision;
    // One update: a patch on B (fine by itself), then a whole-board write of A it has not read.
    const outcome = s.try([
      { type: 'patch', boardId: s.board(1).id, expectedRevision: s.board(1).contentRevision, find: '>Other<', replace: '>Changed<' },
      { type: 'content', boardId: s.board(0).id, expectedRevision: s.board(0).contentRevision, html: BUTTONS },
    ]);
    const untouched = JSON.stringify(s.doc().boards.map((b) => [b.html, b.contentRevision])) === before && s.doc().revision === revision;
    // B's patch was rolled back, so the agent's reading of B still holds for B as it is.
    const later = s.agent(s.board(1).html.replace('Other', 'Changed'), { board: 1 });
    return {
      expect: 'HAND_EDITS_UNREAD; neither board changed, no new version; nothing reported for it',
      actual: `${outcome} · both boards untouched ${untouched} · outcomes kept for it ${s.repo.handEditOutcome(s.session, `op-${seq - 1}`).length} · B afterwards ${later}`,
      ok: outcome === 'HAND_EDITS_UNREAD' && untouched && later === 'saved',
    };
  },
  'G7 nothing is matched by place: a write that names no layers keeps no hand edit, on any layer': () => {
    const s = store('g7', BUTTONS);
    s.user(L.editDesignLayer(s.board().html, find(s.board().html, 'Buy').id, { type: 'hidden', value: true }));
    s.read();
    const same = frozen(s);
    const swapped = '<main><h1>Title</h1><div class="actions"><button>Go back</button><button>Buy</button></div><p>Body</p></main>';
    const refused = s.agent(swapped);
    const untouched = same();
    const declared = s.agent(swapped, { overwrite: true });
    const hidden = layers(s.board().html).filter((l) => l.hidden).map((l) => l.text);
    return {
      expect: 'refused; with the flag it is saved exactly as sent: no button hidden, least of all the wrong one, and the record is empty',
      actual: `${refused} · untouched ${untouched} → ${declared} · hidden ${JSON.stringify(hidden)} · record ${JSON.stringify(s.board().handEdits)}`,
      ok: refused === 'HAND_EDITS_OVERWRITE' && untouched && declared === 'saved' && hidden.length === 0 && JSON.stringify(s.board().handEdits) === '{"layers":{}}',
    };
  },

  // --- The four structural items left open by the reviews ---------------------
  'HE-01 ungroup (with words between the layers), then the agent continues': () => {
    const AUTH = '<main><h1>Title</h1><div class="g"><span>B</span> plus <span>C</span></div></main>';
    const s = store('he01', AUTH);
    const v1 = s.board().html;
    s.user(L.ungroupDesignLayer(v1, find(v1, (l) => l.tag === 'div').id).html);
    const hand = s.board().html;
    const unread = s.agent(AUTH.replace('Title', 'New title'));
    const read = s.read();
    const regrouped = s.agent(v1.replace('Title', 'New title'));
    const msg = s.last;
    const untouched = s.board().html === hand;
    const asRead = s.agent(read.replace('Title', 'New title'));
    return {
      expect: 'old markup: HAND_EDITS_UNREAD. Read, then the old container back: HAND_EDITS_OVERWRITE. Nothing saved by either. On the board as read: saved, "plus" and both layers where the user left them',
      actual: `${unread} · ${regrouped} (${/deleted by hand, back/.test(msg) ? 'names the container' : msg.slice(0, 80)}) · untouched ${untouched} · ${asRead}: ${/<h1[^>]*>New title<\/h1><span[^>]*>B<\/span> plus <span[^>]*>C<\/span>/.test(s.board().html)}`,
      ok: unread === 'HAND_EDITS_UNREAD' && regrouped === 'HAND_EDITS_OVERWRITE' && /deleted by hand, back/.test(msg) && untouched && asRead === 'saved' &&
        /<h1[^>]*>New title<\/h1><span[^>]*>B<\/span> plus <span[^>]*>C<\/span>/.test(s.board().html),
    };
  },
  'HE-02 a button hidden or deleted by hand, then the buttons swapped by a write without ids': () => {
    const AUTH = '<main><button id="buy">Buy</button><button id="cancel">Cancel</button></main>';
    const SWAPPED = '<main><button id="cancel">Cancel</button><button id="buy">Buy</button></main>';
    const run = (name, edit, renamed) => {
      const s = store(name, AUTH);
      s.user(edit(s.board().html));
      const hand = s.board().html;
      const unread = s.agent(renamed ?? SWAPPED);
      s.read();
      const read = s.agent(renamed ?? SWAPPED);
      return `${unread}/${read}, untouched ${s.board().html === hand}`;
    };
    const hidden = run('he02a', (h) => L.editDesignLayer(h, find(h, 'Buy').id, { type: 'hidden', value: true }));
    const deleted = run('he02b', (h) => L.editDesignLayer(h, find(h, 'Buy').id, { type: 'remove' }));
    const renamed = run('he02c', (h) => L.editDesignLayer(h, find(h, 'Buy').id, { type: 'hidden', value: true }), SWAPPED.replace('Cancel', 'Go back'));
    const want = 'HAND_EDITS_UNREAD/HAND_EDITS_OVERWRITE, untouched true';
    return {
      expect: 'never applied to the other button: refused unread, refused after reading (the write names no layers), nothing saved',
      actual: `hidden ${hidden} · deleted ${deleted} · hidden, swapped and renamed ${renamed}`,
      ok: hidden === want && deleted === want && renamed === want,
    };
  },
  'HE-04 group by hand, then delete a layer in it, the whole group, or a group inside the group': () => {
    const AUTH = '<main><h1>Title</h1><p>B</p><p>C</p></main>';
    const run = (name, ...edits) => {
      const s = store(name, AUTH);
      const v1 = s.board().html;
      for (const edit of edits) s.user(edit(s.board().html));
      const hand = s.board().html;
      const unread = s.agent(AUTH.replace('Title', 'New title'));
      s.read();
      const back = s.agent(v1.replace('Title', 'New title'));
      return { removed: (s.board().handEdits.removed ?? []).flatMap((id) => find(v1, (l) => l.id === id)?.text ?? []), outcome: `${unread}/${back}`, untouched: s.board().html === hand };
    };
    const group = (h) => L.groupDesignLayers(h, [find(h, 'B').id, find(h, 'C').id]).html;
    const groupOf = (h, text) => parentOf(h, find(h, text).id).id;
    const one = run('he04a', group, (h) => L.editDesignLayer(h, find(h, 'B').id, { type: 'remove' }));
    const all = run('he04b', group, (h) => L.editDesignLayer(h, groupOf(h, 'B'), { type: 'remove' }));
    const inner = run('he04c', group, (h) => L.groupDesignLayers(h, [find(h, 'B').id]).html, (h) => L.editDesignLayer(h, groupOf(h, 'B'), { type: 'remove' }));
    const refused = (r) => r.outcome === 'HAND_EDITS_UNREAD/HAND_EDITS_OVERWRITE' && r.untouched;
    return {
      expect: 'the board’s own layers that went are on record (B; B and C; B), and no write brings them back unnoticed',
      actual: `one layer ${JSON.stringify(one)} · whole group ${JSON.stringify(all)} · inner group ${JSON.stringify(inner)}`,
      ok: one.removed.join() === 'B' && all.removed.join() === 'B,C' && inner.removed.join() === 'B' && refused(one) && refused(all) && refused(inner),
    };
  },
  'HE-05 delete a container, duplicate another: the copy gets ids of its own, never the deleted ones': () => {
    const AUTH = '<main><div><span>A</span></div><div><span>B</span></div></main>';
    const s = store('he05', AUTH);
    const v1 = s.board().html;
    const [first, last] = layers(v1).filter((l) => l.tag === 'div').map((l) => l.id);
    s.user(L.editDesignLayer(v1, last, { type: 'remove' }));
    s.user(L.editDesignLayer(s.board().html, first, { type: 'duplicate' }));
    const hand = s.board().html;
    const copyIds = layers(hand).filter((l) => !layers(v1).some((o) => o.id === l.id)).map((l) => l.id);
    const reused = copyIds.includes(last) || !copyIds.every((id) => /^aegis-layer-h[a-z0-9]{8}$/.test(id));
    const unread = s.agent(AUTH);
    const untouched = s.board().html === hand;
    // Having read it, the agent rewords the copy: its ids mean the layers that are there now.
    const reworded = s.agent(s.read().replace(/(>A<\/span><\/div>[^]*)>A</, '$1>Copy<'));
    return {
      expect: 'old markup refused, nothing mixed in; after reading, the copy reads "Copy" and B stays gone',
      actual: `ids reused ${reused} (${copyIds.length} new ids) · ${unread}, untouched ${untouched} · ${reworded}: ${JSON.stringify(texts(s.board().html))}`,
      ok: !reused && copyIds.length === 2 && unread === 'HAND_EDITS_UNREAD' && untouched && reworded === 'saved' && texts(s.board().html).join() === 'A,Copy',
    };
  },

  // --- Earlier fixes, on the store ---------------------------------------------
  'HE-03 a rolled-back batch does not count as having read the board': () => {
    const s = store('he03', '<main><h1>Title</h1><p>Body</p></main>');
    s.update(AGENT, [{ type: 'add', name: 'B', html: '<main><p>Other</p></main>' }]);
    s.read(0);
    const failed = s.try([
      { type: 'content', boardId: s.board(0).id, expectedRevision: s.board(0).contentRevision, html: s.board(0).html.replace('Title', 'T2') },
      { type: 'content', boardId: s.board(1).id, expectedRevision: 99, html: '<main></main>' },
    ]);
    s.user(L.replaceDesignLayerStyle(s.board().html, find(s.board().html, 'Body').id, 'color: red !important'));
    const outcome = s.agent('<main><header>New</header><h1>Title</h1><p>Body</p></main>');
    return {
      expect: 'the later rewrite is refused as unread and the hand edit is still there',
      actual: `batch ${failed} · rewrite ${outcome} · hand edit on the board ${/color: red/.test(s.board().html)}`,
      ok: failed === 'REVISION_CONFLICT' && outcome === 'HAND_EDITS_UNREAD' && /color: red/.test(s.board().html),
    };
  },
  'HE-06 a layer the user grouped, moved out of the group by the agent': () => {
    const AUTH = '<main><p>B</p><p>C</p><footer><span>F</span></footer></main>';
    const s = store('he06', AUTH);
    const v1 = s.board().html;
    const [b, footer] = [find(v1, 'B').id, find(v1, (l) => l.tag === 'footer').id];
    s.user(L.groupDesignLayers(v1, [b, find(v1, 'C').id]).html);
    const moved = L.moveDesignLayer(s.read(), b, footer, 1);
    const refused = s.agent(moved);
    const msg = s.last;
    const declared = s.agent(moved, { overwrite: true });
    const group = parentOf(s.board().html, find(s.board().html, 'C').id);
    return {
      expect: 'refused naming the move; with the flag: B in the footer, C still in the hand-made group',
      actual: `${refused} (${/moved by hand/.test(msg)}) → ${declared} · B in ${parentOf(s.board().html, b)?.tag} · C in ${group?.tag} ${JSON.stringify(group?.styles.cssText)}`,
      ok: refused === 'HAND_EDITS_OVERWRITE' && /moved by hand/.test(msg) && declared === 'saved' && parentOf(s.board().html, b)?.tag === 'footer' && /display: contents/.test(group?.styles.cssText ?? ''),
    };
  },
  'HE-07 old board: words typed back to an earlier text, then 119 versions that never touched the board': () => {
    const s = store('he07', '<main><h1>Title</h1><p>Hello</p></main>');
    s.try([{ type: 'content', boardId: s.board().id, expectedRevision: s.board().contentRevision, html: s.board().html.replace('Hello', 'World') }]);
    const world = s.board().html;
    s.user(L.editDesignLayer(world, find(world, 'World').id, { type: 'text', value: 'Hello' }));
    for (let i = 1; i <= 119; i++) s.update(AGENT, [{ type: 'title', title: `Design ${i}`, expectedRevision: s.doc().revision }]);
    s.legacy();
    const unread = s.agent(world.replace('Title', 'New title'));
    s.read();
    const outcome = s.agent(world.replace('Title', 'New title'));
    return {
      expect: 'the record is worked out from history: unread refused; after reading, the old text in the write is old markup and "Hello" stays',
      actual: `${unread} → ${outcome} · leaf texts ${JSON.stringify(texts(s.board().html))}`,
      ok: unread === 'HAND_EDITS_UNREAD' && outcome === 'saved' && texts(s.board().html).join() === 'New title,Hello',
    };
  },
  'HE-07b old board: an undo in its history is not taken for hand edits': () => {
    const s = store('he07b', '<main><h1>Title</h1><p>Body</p></main>');
    const first = s.doc();
    s.try([{ type: 'content', boardId: s.board().id, expectedRevision: s.board().contentRevision, html: s.board().html.replace('Body', 'Agent body') }]);
    s.repo.restore(s.session, s.id, first.revision, s.doc().revision, `op-${++seq}`, [s.board().id], USER, { summary: 'Undo · Changed text' });
    s.legacy();
    const record = s.repo.handEditsOf(s.id, s.board());
    return { expect: 'no hand edits on record', actual: JSON.stringify(record), ok: record.length === 0 };
  },
  'HE-08 a copied board (old board, then copy of the copy) knows what its original held before': () => {
    const s = store('he08', '<main><h1>Title</h1><p style="padding: 8px">First</p></main>');
    const first = s.board().html;
    const p = find(first, 'First').id;
    s.try([{ type: 'content', boardId: s.board().id, expectedRevision: s.board().contentRevision, html: L.replaceDesignLayerStyle(first.replace('First', 'Second'), p, '') }]);
    s.user(L.replaceDesignLayerStyle(L.editDesignLayer(s.board().html, p, { type: 'text', value: 'Hand' }), p, 'padding-left: 22px !important'));
    s.legacy();
    s.duplicate(0);
    s.duplicate(1);
    const out = [0, 1, 2].map((i) => {
      s.read(i);
      const outcome = s.agent(first.replace('Title', 'T2'), { board: i });
      return `${outcome} ${JSON.stringify(texts(s.board(i).html))} ${styleOf(s.board(i).html, p)['padding-left']}`;
    });
    return {
      expect: 'all three keep "Hand" and padding-left: 22px !important over the first version’s text and padding',
      actual: out.join(' · '),
      ok: out.every((o) => o === 'saved ["T2","Hand"] 22px !important'),
    };
  },
  'HE-09 a value from many versions back is still old markup': () => {
    const s = store('he09', '<main><h1>T0</h1><p>First</p></main>');
    const first = s.board().html;
    s.try([{ type: 'content', boardId: s.board().id, expectedRevision: s.board().contentRevision, html: first.replace('First', 'Second') }]);
    s.user(L.editDesignLayer(s.board().html, find(s.board().html, 'Second').id, { type: 'text', value: 'Hand' }));
    s.read();
    const steps = [];
    for (let i = 1; i <= 14; i++) steps.push(s.agent(s.board().html.replace(/T\d+/, `T${i}`)));
    const outcome = s.agent(first.replace('T0', 'T99'));
    return {
      expect: 'the agent’s own writes keep it "read"; "Hand" stays after 14 more versions',
      actual: `${new Set(steps).size === 1 ? steps[0] : steps.join()} ×14 → ${outcome} · leaf texts ${JSON.stringify(texts(s.board().html))}`,
      ok: steps.every((x) => x === 'saved') && outcome === 'saved' && texts(s.board().html).join() === 'T99,Hand',
    };
  },
  'HE-11 own words beside a nested layer, kept write after write from re-indented old markup': () => {
    const s = store('he11', '<main><h1>Title</h1><p>Hello <b>Bob</b></p></main>');
    const first = s.board().html;
    const p = find(first, (l) => l.tag === 'p').id;
    s.user(L.editDesignLayer(first, p, { type: 'own-text', value: 'Manual' }));
    s.read();
    const stale = (title) => first.replace('Title', title).replace('Hello <b', '\n    Hello\n    <b');
    const a = s.agent(stale('T1'));
    const one = find(s.board().html, (l) => l.id === p).ownText;
    const b = s.agent(stale('T2'));
    return {
      expect: '"Manual" after the first write and after the second',
      actual: `${a}: ${JSON.stringify(one)} · ${b}: ${JSON.stringify(find(s.board().html, (l) => l.id === p).ownText)} · record ${JSON.stringify(s.board().handEdits)}`,
      ok: a === 'saved' && b === 'saved' && one === 'Manual' && find(s.board().html, (l) => l.id === p).ownText === 'Manual',
    };
  },

  // --- Third review: ids, hand-made layers and the read mark --------------------
  'RR-02 a new layer without an id is never numbered onto a layer the user deleted (or onto an id only a comment has: RR-01)': () => {
    const s = store('rr02', '<main><button>Buy</button><button>Cancel</button><p>Body</p></main>');
    const v1 = s.board().html;
    const buy = find(v1, 'Buy').id;
    s.user(L.editDesignLayer(v1, buy, { type: 'remove' }));
    const added = s.agent(s.read().replace('</main>', '<footer>F</footer></main>'));
    const footer = find(s.board().html, 'F').id;
    const record = JSON.stringify(s.board().handEdits.removed);
    const back = s.agent(v1.replace('</main>', '<footer>F</footer></main>'));
    // The same through a patch that adds a layer.
    const patched = s.patch('<footer', '<nav>N</nav><footer');
    // And an id that is only in a comment: the hidden button is not found on another one.
    const t = store('rr01', '<main><button>Buy</button><button>Cancel</button></main>');
    const tb = find(t.board().html, 'Buy').id;
    t.user(L.editDesignLayer(t.board().html, tb, { type: 'hidden', value: true }));
    t.read();
    const comment = t.agent(`<main><!-- data-aegis-node-id="${tb}" --><button>Cancel</button><button>Buy</button></main>`);
    return {
      expect: 'the new layers get ids of their own, the deletion stays on record, the old button written back is refused; the comment names nothing: refused, Buy still the hidden one',
      actual: `add ${added}: footer ${footer} vs deleted ${buy}, removed ${record} · old button back ${back} · patch ${patched}: nav ${find(s.board().html, 'N').id}, removed ${JSON.stringify(s.board().handEdits.removed)} · comment ${comment}, hidden ${JSON.stringify(layers(t.board().html).filter((l) => l.hidden).map((l) => l.text))}`,
      ok: added === 'saved' && footer !== buy && record === JSON.stringify([buy]) && back === 'HAND_EDITS_OVERWRITE' && patched === 'saved' && find(s.board().html, 'N').id !== buy &&
        JSON.stringify(s.board().handEdits.removed) === JSON.stringify([buy]) && comment === 'HAND_EDITS_OVERWRITE' && layers(t.board().html).filter((l) => l.hidden).map((l) => l.text).join() === 'Buy',
    };
  },
  'RR-03 a board layer the agent moved into a hand-made group is the board’s own when the group is deleted': () => {
    const s = store('rr03', '<main><p>A</p><p>B</p><p>C</p></main>');
    const v1 = s.board().html;
    const [a, b, c] = ['A', 'B', 'C'].map((t) => find(v1, t).id);
    const g = L.groupDesignLayers(v1, [a, b]);
    s.user(g.html);
    const moved = s.agent(L.moveDesignLayer(s.read(), c, g.nodeId, 2));
    s.user(L.editDesignLayer(s.board().html, g.nodeId, { type: 'remove' }));
    const removed = (s.board().handEdits.removed ?? []).flatMap((id) => find(v1, (l) => l.id === id)?.text ?? []);
    const main = find(v1, (l) => l.tag === 'main').id;
    const back = s.agent((s.read(), `<main data-aegis-node-id="${main}"><p data-aegis-node-id="${c}">C</p></main>`));
    return {
      expect: 'A, B and C are on record as deleted; C written back is refused',
      actual: `agent move ${moved} · removed ${JSON.stringify(removed)} · C back ${back}`,
      ok: moved === 'saved' && removed.join() === 'A,B,C' && back === 'HAND_EDITS_OVERWRITE',
    };
  },
  'RR-04 a copy whose layers took deleted ids does not stop a write made on the board as read': () => {
    const s = store('rr04', '<main><div><span>A</span></div><p>X</p><p>Y</p></main>');
    const v1 = s.board().html;
    s.user(L.editDesignLayer(v1, find(v1, 'X').id, { type: 'remove' }));
    s.user(L.editDesignLayer(s.board().html, find(s.board().html, 'Y').id, { type: 'remove' }));
    s.user(L.editDesignLayer(s.board().html, find(s.board().html, (l) => l.tag === 'div').id, { type: 'duplicate' }));
    const r = s.agent(s.read().replace(/(>A<\/span><\/div>[^]*)>A</, '$1>Copy<'));
    // The deleted layers themselves, written back from the first version, are still seen as back.
    const back = s.agent(v1);
    return {
      expect: 'saved, the copy reworded; the first version (X and Y back, the copy gone) is refused',
      actual: `${r} ${JSON.stringify(texts(s.board().html))} · first version ${back}`,
      ok: r === 'saved' && texts(s.board().html).join() === 'A,Copy' && back === 'HAND_EDITS_OVERWRITE',
    };
  },
  'RR-05 a layer moved by hand into a container; the container replaced by a new unnamed one does not pass as the same place': () => {
    const s = store('rr05', '<main><p>A</p><section><p>S</p></section></main>');
    const v1 = s.board().html;
    const [a, sec] = [find(v1, 'A').id, find(v1, (l) => l.tag === 'section').id];
    s.user(L.moveDesignLayer(v1, a, sec, 0));
    const read = s.read();
    const replaced = read.replace(new RegExp(`<section data-aegis-node-id="${sec}">`), '<footer>').replace('</section>', '</footer>');
    const r = s.agent(replaced);
    return {
      expect: 'refused: the layer is no longer in the container the user put it in',
      actual: `${r} ${s.last.slice(22, 150)}`,
      ok: r === 'HAND_EDITS_OVERWRITE' && /moved by hand/.test(s.last),
    };
  },
  'RR-06 a reorder given up on purpose is the agent’s afterwards': () => {
    const s = store('rr06', '<main><p>A</p><p>B</p><p>C</p></main>');
    const v1 = s.board().html;
    const [a, m] = [find(v1, 'A').id, find(v1, (l) => l.tag === 'main').id];
    s.user(L.moveDesignLayer(v1, a, m, 1));
    s.read();
    const refused = s.agent(v1);
    const declared = s.agent(v1, { overwrite: true });
    const record = JSON.stringify(s.board().handEdits);
    const later = s.agent(L.moveDesignLayer(s.board().html, a, m, 2));
    return {
      expect: 'refused, saved when declared, nothing left on record, and a later reorder by the agent is saved',
      actual: `${refused} → ${declared} · record ${record} · later ${later} ${JSON.stringify(texts(s.board().html))}`,
      ok: refused === 'HAND_EDITS_OVERWRITE' && declared === 'saved' && record === '{"layers":{}}' && later === 'saved' && texts(s.board().html).join() === 'B,C,A',
    };
  },
  'RR-07 words typed by hand and sent back as nothing are put back': () => {
    const s = store('rr07', '<main><h1>T</h1><p>Hello</p></main>');
    const p = find(s.board().html, 'Hello').id;
    s.user(L.editDesignLayer(s.board().html, p, { type: 'text', value: 'Hand' }));
    const r = s.agent(s.read().replace('>Hand<', '><').replace('>T<', '>T2<'));
    // Replaced by a layer instead: the words cannot be put back, so the write is refused.
    const icon = s.agent(s.board().html.replace('>Hand<', '><i>*</i><'));
    return {
      expect: 'saved with "Hand" still there; replacing the words with a layer is refused',
      actual: `${r} ${JSON.stringify(texts(s.board().html))} · with a layer instead ${icon}`,
      ok: r === 'saved' && texts(s.board().html).join() === 'T2,Hand' && icon === 'HAND_EDITS_OVERWRITE',
    };
  },
  'RR-10 the agent’s own logic and props writes do not make the board unread': () => {
    const s = store('rr10', '<main><h1>T</h1><p>Body</p></main>');
    s.user(L.replaceDesignLayerStyle(s.board().html, find(s.board().html, 'Body').id, 'color: red !important'));
    const read = s.read();
    const props = s.try([{ type: 'props', boardId: s.board().id, expectedRevision: s.board().contentRevision, props: { title: { type: 'string', default: 'x' } } }]);
    const after = s.agent(s.board().html.replace('>T<', '>T2<'));
    // One update: logic, then the whole board against the revision the logic write makes.
    const at = s.board().contentRevision;
    const batch = s.try([
      { type: 'logic', boardId: s.board().id, expectedRevision: at, js: 'class Board extends AegisBoard {}' },
      { type: 'content', boardId: s.board().id, expectedRevision: at + 1, html: s.board().html.replace('>T2<', '>T3<') },
    ]);
    // A user's save in between still makes it unread.
    s.user(L.replaceDesignLayerStyle(s.board().html, find(s.board().html, 'Body').id, 'color: blue !important'));
    const stale = s.agent(read);
    return {
      expect: 'props, then content: saved; logic and content in one update: saved; after the user saves again: unread',
      actual: `${props} → ${after} · batch ${batch} ${JSON.stringify(texts(s.board().html))} · after a hand edit ${stale}`,
      ok: props === 'saved' && after === 'saved' && batch === 'saved' && texts(s.board().html).join() === 'T3,Body' && stale === 'HAND_EDITS_UNREAD',
    };
  },

  // --- Layer identity: ids are never handed to another layer ---------------------
  'RR-11 delete two layers, copy a card of the same tag, restyle the copy; the agent reads, then writes its earlier markup': () => {
    const CARDS = '<main><div class="card"><div class="price">$9</div></div><div class="hint">Hint 1</div><div class="hint">Hint 2</div></main>';
    const red = (h) => layers(h).filter((l) => !l.children.length).map((l) => `${l.text}${/color: red/.test(l.styles.cssText) ? '(red)' : ''}`);
    const s = store('rr11', CARDS);
    const v1 = s.board().html;
    s.user(L.editDesignLayer(v1, find(v1, 'Hint 1').id, { type: 'remove' }));
    s.user(L.editDesignLayer(s.board().html, find(s.board().html, 'Hint 2').id, { type: 'remove' }));
    s.user(L.editDesignLayer(s.board().html, find(s.board().html, (l) => l.tag === 'div' && l.children.length).id, { type: 'duplicate' }));
    s.user(L.replaceDesignLayerStyle(s.board().html, layers(s.board().html).filter((l) => l.text === '$9' && !l.children.length)[1].id, 'color: red !important'));
    const hand = s.board().html;
    const read = s.read();
    const earlier = s.agent(v1.replace('<main', '<main style="display: grid"'));
    const msg = s.last;
    const untouched = s.board().html === hand;
    const current = s.agent(read.replace('<main', '<main style="display: grid"'));
    return {
      expect: 'the earlier markup is refused (hints back, the copy missing), nothing saved; the same change on the board as read is saved with the copy and its color',
      actual: `earlier ${earlier} (hints named ${(msg.match(/deleted by hand, back/g) ?? []).length}, copy missing ${(msg.match(/made by hand/g) ?? []).length}) · untouched ${untouched} · current ${current} ${JSON.stringify(red(s.board().html))}`,
      ok: earlier === 'HAND_EDITS_OVERWRITE' && (msg.match(/deleted by hand, back/g) ?? []).length === 2 && (msg.match(/made by hand/g) ?? []).length === 2 && untouched &&
        current === 'saved' && red(s.board().html).join() === '$9,$9(red)',
    };
  },
  'RR-11b a board from before: a copy that wears deleted layers’ numbers is not mistaken for them, either way': () => {
    const CARDS = '<main><div class="card"><div class="price">$9</div></div><div class="hint">Hint 1</div><div class="hint">Hint 2</div></main>';
    const red = (h) => layers(h).filter((l) => !l.children.length).map((l) => `${l.text}${/color: red/.test(l.styles.cssText) ? '(red)' : ''}`);
    const s = store('rr11b', CARDS);
    const v1 = s.board().html;
    const [h1, h2] = [find(v1, 'Hint 1').id, find(v1, 'Hint 2').id];
    s.user(L.editDesignLayer(v1, h1, { type: 'remove' }));
    s.user(L.editDesignLayer(s.board().html, h2, { type: 'remove' }));
    // As the canvas used to save a copy: numbered with the lowest free numbers, here the two just deleted.
    const copied = L.editDesignLayer(s.board().html, find(s.board().html, (l) => l.tag === 'div' && l.children.length).id, { type: 'duplicate' });
    const fresh = layers(copied).filter((l) => !layers(v1).some((o) => o.id === l.id)).map((l) => l.id);
    s.user(copied.replace(fresh[0], h1).replace(fresh[1], h2));
    s.user(L.replaceDesignLayerStyle(s.board().html, h2, 'color: red !important'));
    const hand = s.board().html;
    const read = s.read();
    const earlier = s.agent(v1.replace('<main', '<main style="display: grid"'));
    const msg = s.last;
    const untouched = s.board().html === hand;
    const current = s.agent(read.replace('<main', '<main style="display: grid"').replace(' style="color: red !important"', ''));
    return {
      expect: 'the earlier markup is refused as not tellable apart, nothing saved and no color on an old hint; the board as read goes on, the copy keeps its color',
      actual: `earlier ${earlier} (${(msg.match(/cannot be told apart/g) ?? []).length} layers) · untouched ${untouched} · current ${current} ${JSON.stringify(red(s.board().html))}`,
      ok: earlier === 'HAND_EDITS_OVERWRITE' && (msg.match(/cannot be told apart/g) ?? []).length === 2 && untouched && current === 'saved' && red(s.board().html).join() === '$9,$9(red)',
    };
  },
  'RR-12 a comment whose layer lost its id stays without one: no later layer takes its place': () => {
    const s = store('rr12', '<main><button>Buy</button><p>Body</p></main>');
    const v1 = s.board().html;
    const buy = find(v1, 'Buy').id;
    s.repo.comment(s.session, { documentId: s.id, boardId: s.board().id, contentRevision: s.board().contentRevision, text: 'Make this bigger', anchor: { nodeId: buy }, author: USER, id: 'c1', toAgent: false });
    s.user(L.replaceDesignLayerStyle(v1, find(v1, 'Body').id, 'color: red !important'));
    const dropped = s.agent(s.read().replace(` data-aegis-node-id="${buy}"`, '').replace('Buy', 'Buy now'));
    const patched = s.patch('</main>', '<footer>F</footer></main>');
    const added = s.agent(s.board().html.replace('</main>', '<nav>N</nav></main>'));
    const at = find(s.board().html, (l) => l.id === buy);
    // With the id kept, as an agent working on what it read does, the comment stays on its button.
    const t = store('rr12b', '<main><button>Buy</button><p>Body</p></main>');
    const tb = find(t.board().html, 'Buy').id;
    t.repo.comment(t.session, { documentId: t.id, boardId: t.board().id, contentRevision: t.board().contentRevision, text: 'Make this bigger', anchor: { nodeId: tb }, author: USER, id: 'c1', toAgent: false });
    t.user(L.replaceDesignLayerStyle(t.board().html, find(t.board().html, 'Body').id, 'color: red !important'));
    t.agent(t.read().replace('Buy', 'Buy now').replace('</main>', '<footer>F</footer></main>'));
    return {
      expect: 'the footer and the nav get numbers of their own; the comment’s id is on no layer. With the id kept, the comment is still on the button',
      actual: `${dropped}/${patched}/${added} · footer ${find(s.board().html, 'F').id}, nav ${find(s.board().html, 'N').id}, commented id ${buy} is ${at ? `on <${at.tag}>` : 'on nothing'} · id kept: on <${find(t.board().html, (l) => l.id === tb)?.tag}> "${find(t.board().html, (l) => l.id === tb)?.text}"`,
      ok: dropped === 'saved' && patched === 'saved' && added === 'saved' && !at && find(t.board().html, (l) => l.id === tb)?.text === 'Buy now',
    };
  },
  'ID-1 layers made on the canvas (insert, duplicate, paste, group, wrap) get ids no layer ever had; existing ids stay through delete and undo': () => {
    const s = store('id1', '<main><h1>Title</h1><p>A</p><p>B</p></main>');
    const v1 = s.board().html;
    const before = new Set(layers(v1).map((l) => l.id));
    const main = find(v1, (l) => l.tag === 'main').id;
    const [a, b] = [find(v1, 'A').id, find(v1, 'B').id];
    const steps = {
      insert: (h) => L.insertDesignLayer(h, main, 0, { tag: 'p', text: 'Inserted' }).html,
      wrap: (h) => L.wrapInAutoLayout(h, find(h, 'Title').id, { kind: 'row' }).html,
      duplicate: (h) => L.editDesignLayer(h, a, { type: 'duplicate' }),
      'duplicate several': (h) => L.duplicateDesignLayers(h, [b]).html,
      paste: (h) => L.pasteDesignLayers(h, '<span>Pasted</span>', { parentId: main, index: 0 }).html,
      group: (h) => L.groupDesignLayers(h, [a, b]).html,
    };
    const made = {};
    for (const [name, step] of Object.entries(steps)) {
      const was = new Set(layers(s.board().html).map((l) => l.id));
      s.user(step(s.board().html));
      made[name] = layers(s.board().html).filter((l) => !was.has(l.id)).map((l) => l.id);
    }
    const allNew = Object.values(made).flat();
    const kept = [...before].every((id) => layers(s.board().html).some((l) => l.id === id));
    // Delete a layer and undo: it is back under the id it had.
    const beforeDelete = s.doc();
    s.user(L.editDesignLayer(s.board().html, a, { type: 'remove' }));
    s.repo.restore(s.session, s.id, beforeDelete.revision, s.doc().revision, `op-${++seq}`, [s.board().id], USER, { summary: 'Undo · Deleted layer' });
    const back = find(s.board().html, (l) => l.id === a)?.text;
    // The agent, having read, adds a layer without an id: it gets a number no layer of the board or its record has.
    const added = s.agent(s.read().replace('</main>', '<footer>F</footer></main>'));
    const footer = find(s.board().html, 'F').id;
    return {
      expect: 'every canvas-made layer has an id of the never-reused kind; the board’s own ids are unchanged; undo restores the layer under its id; the agent’s new layer takes no id in use',
      actual: `${Object.entries(made).map(([k, v]) => `${k} ${v.length}`).join(', ')} · all of the kind ${allNew.every((id) => /^aegis-layer-h[a-z0-9]{8}$/.test(id))}, distinct ${new Set(allNew).size === allNew.length} · own ids kept ${kept} · after undo "${back}" · agent ${added}: footer ${footer}`,
      ok: allNew.length >= 6 && allNew.every((id) => /^aegis-layer-h[a-z0-9]{8}$/.test(id)) && new Set(allNew).size === allNew.length && kept && back === 'A' && added === 'saved' && /^aegis-layer-\d+$/.test(footer) && !before.has(footer),
    };
  },
  'ID-2 a board with no hand edits on record is numbered as it always was': () => {
    const AUTH = '<main><h1>Title</h1><p>A</p></main>';
    const s = store('id2', AUTH);
    const ids = (h) => layers(h).map((l) => l.id).join();
    const first = ids(s.board().html);
    const again = s.agent(AUTH.replace('Title', 'T2'));
    const same = ids(s.board().html) === first;
    const more = s.agent('<main><h1>T2</h1><p>A</p><p>New</p></main>');
    return {
      expect: 'the same markup again keeps its numbers; one more layer takes the next number; no record is made',
      actual: `${again}, numbers kept ${same} · ${more}: ${ids(s.board().html)} · record ${JSON.stringify(s.board().handEdits)}`,
      ok: again === 'saved' && same && more === 'saved' && ids(s.board().html) === 'aegis-layer-1,aegis-layer-2,aegis-layer-3,aegis-layer-4' && JSON.stringify(s.board().handEdits) === '{"layers":{}}',
    };
  },

  // --- Comments on a board nobody edited by hand: the agent's markup comes without ids ----
  'CM-1 the same tree again with the commented layer changed: the comment stays on it (also when the board’s numbers are not in order)': () => {
    const AUTH = '<main><h1>Title</h1><button>Buy</button><p>Body</p></main>';
    const run = (name, prepare) => {
      const s = store(name, AUTH);
      prepare?.(s);
      const buy = find(s.board().html, 'Buy').id;
      comment(s, buy);
      const markup = s.board().html.replace(/ data-aegis-node-id="[^"]*"/g, '').replace('Buy', 'Buy now, bigger');
      const r = s.agent(markup);
      return `${r}: comment on "${find(s.board().html, (l) => l.id === buy)?.text}"`;
    };
    const plain = run('cm1a');
    // A layer added earlier by a patch: its number is out of document order.
    const patched = run('cm1b', (s) => s.patch('<h1', '<nav>N</nav><h1'));
    return {
      expect: 'the comment is still on the button, now reading "Buy now, bigger", both times',
      actual: `${plain} · numbers out of order ${patched}`,
      ok: plain === 'saved: comment on "Buy now, bigger"' && patched === 'saved: comment on "Buy now, bigger"',
    };
  },
  'CM-2 a layer added before it, a layer removed, two buttons swapped: the comment goes with its button': () => {
    const AUTH = '<main><h1>Title</h1><button>Buy</button><button>Cancel</button><p>Body</p></main>';
    const run = (name, markup) => {
      const s = store(name, AUTH);
      const buy = find(s.board().html, 'Buy').id;
      comment(s, buy);
      const r = s.agent(markup);
      const at = find(s.board().html, (l) => l.id === buy);
      return `${r}: comment on <${at?.tag}> "${at?.text}"`;
    };
    const added = run('cm2a', '<main><header>New</header><h1>Title</h1><button>Buy</button><button>Cancel</button><p>Body</p></main>');
    const removed = run('cm2b', '<main><button>Buy</button><button>Cancel</button><p>Body</p></main>');
    const swapped = run('cm2c', '<main><h1>Title</h1><button>Cancel</button><button>Buy</button><p>Body</p></main>');
    const want = 'saved: comment on <button> "Buy"';
    return { expect: 'on the Buy button all three times', actual: `added before ${added} · removed before ${removed} · swapped ${swapped}`, ok: added === want && removed === want && swapped === want };
  },
  'CM-3 the tree changed and the commented layer cannot be told: the comment is on nothing, and stays so': () => {
    const AUTH = '<main><h1>Title</h1><button>Buy</button><button>Buy</button><p>Body</p></main>';
    const s = store('cm3', AUTH);
    const buy = layers(s.board().html).filter((l) => l.text === 'Buy')[1].id;
    comment(s, buy);
    // Two buttons that read the same, and a layer added before them: which one the comment was on cannot be told.
    const twins = s.agent('<main><header>New</header><h1>Title</h1><button>Buy</button><button>Buy</button><p>Body</p></main>');
    const afterTwins = find(s.board().html, (l) => l.id === buy);
    // Reworded and moved at once.
    const t = store('cm3b', '<main><h1>Title</h1><button>Buy</button><p>Body</p></main>');
    const tb = find(t.board().html, 'Buy').id;
    comment(t, tb);
    const reworded = t.agent('<main><header>New</header><h1>Title</h1><p>Body</p><button>Purchase</button></main>');
    const afterReworded = find(t.board().html, (l) => l.id === tb);
    // Whatever comes later does not take the id either: a patch, another id-less rewrite with more layers.
    const patch = t.patch('</main>', '<footer>F</footer></main>');
    const more = t.agent('<main><header>New</header><h1>Title</h1><p>Body</p><button>Purchase</button><footer>F</footer><aside>A</aside><nav>N</nav></main>');
    const later = find(t.board().html, (l) => l.id === tb);
    return {
      expect: 'not guessed: the comment’s id is on no layer, after the write and after later ones',
      actual: `identical twins ${twins}: ${afterTwins ? `on <${afterTwins.tag}>` : 'on nothing'} · reworded and moved ${reworded}: ${afterReworded ? `on <${afterReworded.tag}>` : 'on nothing'} · later ${patch}/${more}: ${later ? `on <${later.tag}> "${later.text}"` : 'on nothing'}`,
      ok: twins === 'saved' && !afterTwins && reworded === 'saved' && !afterReworded && patch === 'saved' && more === 'saved' && !later,
    };
  },
  'CM-4 a board with hand edits and a comment: the comment goes with its layer, and the hand edits are judged as before': () => {
    const s = store('cm4', '<main><h1>Title</h1><button>Buy</button><p>Body</p></main>');
    const v1 = s.board().html;
    const buy = find(v1, 'Buy').id;
    comment(s, buy);
    s.user(L.replaceDesignLayerStyle(v1, find(v1, 'Body').id, 'color: red !important'));
    // The agent, having read, leaves the button's id out and adds a layer before it.
    const read = s.read();
    const r = s.agent(read.replace(` data-aegis-node-id="${buy}"`, '').replace('<h1', '<header>New</header><h1'));
    const at = find(s.board().html, (l) => l.id === buy);
    // Without ids at all it is still refused: a layer is the hand-edited one only by name.
    const nameless = s.agent('<main><h1>Title</h1><button>Buy</button><p>Body</p></main>');
    return {
      expect: 'saved, the comment on the Buy button and the hand-set color kept; the id-less write is refused',
      actual: `${r}: comment on <${at?.tag}> "${at?.text}", color ${/color: red !important/.test(s.board().html)} · id-less ${nameless}`,
      ok: r === 'saved' && at?.text === 'Buy' && /color: red !important/.test(s.board().html) && nameless === 'HAND_EDITS_OVERWRITE',
    };
  },

  // --- Sixth review: layers told apart by more than their words; repeated ids; deletions --------
  'RR-13 two buttons swapped and the commented one reworded, without ids: the comment is not put on the other button': () => {
    const AUTH = '<main><h1>Title</h1><button>Buy</button><button>Cancel</button></main>';
    const run = (name, markup, keepMain) => {
      const s = store(name, AUTH);
      const buy = find(s.board().html, 'Buy').id;
      comment(s, buy);
      const main = find(s.board().html, (l) => l.tag === 'main').id;
      const r = s.agent(keepMain ? markup.replace('<main>', `<main data-aegis-node-id="${main}">`) : markup);
      const at = find(s.board().html, (l) => l.id === buy);
      return `${r}: ${at ? `on <${at.tag}> "${at.text}"` : 'on nothing'}`;
    };
    const swapped = run('rr13a', '<main><h1>Title</h1><button>Cancel</button><button>Buy now</button></main>');
    const partly = run('rr13b', '<main><h1>Title</h1><button>Cancel</button><button>Buy now</button></main>', true);
    // Only reworded, in its place: still the same button.
    const reworded = run('rr13c', '<main><h1>Title</h1><button>Buy now</button><button>Cancel</button></main>');
    return {
      expect: 'never on Cancel: on nothing when swapped and reworded (with or without the parent’s id); on "Buy now" when only reworded in place',
      actual: `swapped ${swapped} · parent named ${partly} · in place ${reworded}`,
      ok: swapped === 'saved: on nothing' && partly === 'saved: on nothing' && reworded === 'saved: on <button> "Buy now"',
    };
  },
  'RR-14 a commented layer with nothing that tells it apart (an empty input, an image) does not pass to another one': () => {
    const s = store('rr14', '<main><section><input></section><footer>F</footer></main>');
    const v1 = s.board().html;
    const input = find(v1, (l) => l.tag === 'input').id;
    comment(s, input);
    s.user(L.replaceDesignLayerStyle(v1, find(v1, 'F').id, 'color: red !important'));
    const r = s.agent(s.read().replace(/<section[^>]*>.*<\/section>/, '<nav><input></nav>'));
    const onInput = find(s.board().html, (l) => l.id === input);
    // Two images told apart only by what they show.
    const t = store('rr14b', '<main><h1>Title</h1><img alt="Beach"><img alt="Hotel"></main>');
    const beach = find(t.board().html, (l) => l.tag === 'img').id;
    comment(t, beach);
    const img = t.agent('<main><header>New</header><h1>Title</h1><img alt="Hotel"><img alt="Beach"></main>');
    const onImg = find(t.board().html, (l) => l.id === beach);
    return {
      expect: 'the input’s comment is on nothing; the image’s comment follows the Beach image',
      actual: `input ${r}: ${onInput ? `on <${onInput.tag}>` : 'on nothing'} · image ${img}: ${onImg ? `on ${/alt="(\w+)"/.exec(t.board().html.match(new RegExp(`<img[^>]*${beach}[^>]*>`))?.[0] ?? '')?.[1]}` : 'on nothing'}`,
      ok: r === 'saved' && !onInput && img === 'saved' && new RegExp(`<img alt="Beach" data-aegis-node-id="${beach}"`).test(t.board().html),
    };
  },
  'RR-15 the agent copies a layer’s markup, id and all, to make a new one: the original keeps its id, comment and hand edits': () => {
    const run = (name, how) => {
      const s = store(name, '<main><h1>Title</h1><button>Buy</button></main>');
      const v1 = s.board().html;
      const buy = find(v1, 'Buy').id;
      comment(s, buy);
      s.user(L.replaceDesignLayerStyle(v1, buy, 'color: red !important'));
      const read = s.read();
      const button = read.match(/<button[^>]*>Buy<\/button>/)[0];
      const copy = button.replace('>Buy<', '>Cancel<').replace(' style="color: red !important"', '');
      const r = how === 'content' ? s.agent(read.replace(button, copy + button)) : s.patch(button, copy + button);
      const buttons = layers(s.board().html).filter((l) => l.tag === 'button').map((l) => `${l.text}${/red/.test(l.styles.cssText) ? '(red)' : ''}${l.id === buy ? '[id]' : ''}`);
      return `${r} ${JSON.stringify(buttons)} record ${JSON.stringify(Object.keys(s.board().handEdits.layers))}`;
    };
    const content = run('rr15a', 'content');
    const patch = run('rr15b', 'patch');
    return {
      expect: 'both ways: Cancel is new and plain, Buy keeps its id (so its comment) and its red; the record still has Buy',
      actual: `content ${content} · patch ${patch}`,
      ok: /^saved \["Cancel","Buy\(red\)\[id\]"\] record \["aegis-layer-3"\]$/.test(content) && /^saved \["Cancel","Buy\(red\)\[id\]"\] record \["aegis-layer-3"\]$/.test(patch),
    };
  },
  'RR-16 a board from before: a copied image on a deleted image’s number is not taken for it': () => {
    const s = store('rr16', '<main><h1>Title</h1><img alt="Beach"><img alt="Hotel"></main>');
    const v1 = s.board().html;
    const [beach, hotel] = layers(v1).filter((l) => l.tag === 'img').map((l) => l.id);
    s.user(L.editDesignLayer(v1, hotel, { type: 'remove' }));
    // As the canvas used to save a copy: on the lowest free number, here the deleted image's.
    const dup = L.editDesignLayer(s.board().html, beach, { type: 'duplicate' });
    const fresh = layers(dup).find((l) => !layers(v1).some((o) => o.id === l.id)).id;
    s.user(dup.replace(fresh, hotel));
    s.user(L.replaceDesignLayerStyle(s.board().html, hotel, 'width: 300px !important'));
    const hand = s.board().html;
    s.read();
    const r = s.agent(v1.replace('Title', 'T2'));
    const msg = s.last;
    const untouched = s.board().html === hand;
    const current = s.agent(s.read().replace('Title', 'T2'));
    return {
      expect: 'the earlier markup is refused (cannot be told apart), nothing saved, no width on a Hotel image; the board as read goes on',
      actual: `${r} (${/cannot be told apart/.test(msg)}) · untouched ${untouched} · current ${current} ${JSON.stringify(s.board().html.match(/<img[^>]*>/g).map((m) => `${/alt="(\w+)"/.exec(m)[1]}${/width/.test(m) ? '(300px)' : ''}`))}`,
      ok: r === 'HAND_EDITS_OVERWRITE' && /cannot be told apart/.test(msg) && untouched && current === 'saved' && /alt="Beach"[^>]*>\s*<img[^>]*alt="Beach"[^>]*width: 300px/.test(s.board().html.replace(/ data-aegis-node-id="[^"]*"/g, '')),
    };
  },
  'RR-18 a layer made by hand, written by the agent, then deleted by the user: earlier markup does not bring it back': () => {
    const s = store('rr18', '<main><h1>Title</h1><p>Body</p></main>');
    const v1 = s.board().html;
    const ins = L.insertDesignLayer(v1, find(v1, (l) => l.tag === 'main').id, 2, { tag: 'p', text: 'Placeholder' });
    s.user(ins.html);
    const filled = s.agent(s.read().replace('Placeholder', 'Free trial for 14 days'));
    const withCopy = s.board().html;
    s.user(L.editDesignLayer(withCopy, ins.nodeId, { type: 'remove' }));
    const record = JSON.stringify(s.board().handEdits.removed);
    s.read();
    const back = s.agent(withCopy.replace('Title', 'T2'));
    const current = s.agent(s.read().replace('Title', 'T3'));
    return {
      expect: 'the deletion is on record; markup from before it is refused; the board as read goes on without the line',
      actual: `${filled} · removed ${record} · earlier markup ${back} · current ${current} ${JSON.stringify(texts(s.board().html))}`,
      ok: filled === 'saved' && record === JSON.stringify([ins.nodeId]) && back === 'HAND_EDITS_OVERWRITE' && current === 'saved' && texts(s.board().html).join() === 'T3,Body',
    };
  },
};

/** A comment by the user on one layer. */
function comment(s, nodeId) {
  s.repo.comment(s.session, { documentId: s.id, boardId: s.board().id, contentRevision: s.board().contentRevision, text: 'Make this bigger', anchor: { nodeId }, author: USER, id: `c${++seq}`, toAgent: false });
}

let failed = 0;
const only = process.argv[2];
for (const [name, run] of Object.entries(cases)) {
  if (only && !name.startsWith(only)) continue;
  let r;
  try { r = run(); } catch (e) { r = { expect: '(runs)', actual: `threw ${e.stack.split('\n').slice(0, 3).join(' | ')}`, ok: false }; }
  if (!r.ok) failed++;
  console.log(`${r.ok ? 'OK  ' : 'FAIL'} ${name}\n     expected: ${r.expect}\n     actual:   ${r.actual}`);
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `design hand edits (cases): ${failed} of ${Object.keys(cases).length} wrong` : `design hand edits (cases): all ${Object.keys(cases).length} ok`);
process.exitCode = failed ? 1 : 0;
