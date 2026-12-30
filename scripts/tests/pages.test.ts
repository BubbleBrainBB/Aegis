// Pages: making, changing and removing them, revisions and conflicts, what is
// kept of a page before someone else changes it, the tree, search, and the
// replacements agents make, against an in-memory SQLite database.
// Run: npx tsx scripts/tests/pages.test.ts
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { PageStore, type PageDb } from '../../src/electron/libs/pages/store';
import { forgetPageFocus, grantCommentWrites, isGrantedCommentWrite, moveCommentGrants, movePageFocus, pageContextText, setPageFocus } from '../../src/electron/libs/pages/focus';
import { MAIN_BOT_PAGE_TOOLS, PAGE_TOOL_SPECS, createMainBotPageTools, createNativePageTools, createPiPageTools, pageMcpContent, pageToolAnnotations, runPageTool, setPageEditorSource } from '../../src/electron/libs/pages/tools';
import { usePageStore } from '../../src/ui/store/usePageStore';
import { describePageEdited, pageAncestors, pageFamilyRows, pageTreeRows, recentPages } from '../../src/ui/utils/page-tree';
import { isRemotePageImage, pagePreviewBlocks } from '../../src/ui/utils/page-preview';
import { pageChangesInMessages } from '../../src/ui/utils/page-entries';
import { pageToolDisplay, setPageTitleSource } from '../../src/ui/utils/page-tool-display';
import { getProjectFileMentionState, insertProjectFileMention } from '../../src/ui/utils/project-file-mentions';
import { PAGE_TOOL_NAMES, isPageCommentId, isPageReadTool, isPageWriteTool, locatePageQuote, pageToolNameOf, pageWriteAction, pageWriteScope } from '../../src/shared/pages';
import { PAGE_LIMITS, UNTITLED_PAGE, applyPageEdits, countPageWords, createPageLink, isPageId, pageTitleOf, parsePageLink, type PageDocument } from '../../src/shared/pages';

function setup(db: PageDb = new DatabaseSync(':memory:') as unknown as PageDb) {
  let clock = new Date(2026, 11, 5, 9, 0, 0).getTime();
  let ids = 0;
  let commentIds = 0;
  const changes: string[] = [];
  const store = new PageStore(db, {
    now: () => (clock += 1000),
    id: () => `pg_${(++ids).toString(16).padStart(12, '0')}`,
    commentId: () => (++commentIds).toString(16).padStart(12, '0'),
    changed: (pageId) => changes.push(pageId),
  });
  const make = (title: string, content = '', parentId: string | null = null): PageDocument => {
    const made = store.create({ title, content, parentId });
    assert.ok(made.ok);
    return made.page;
  };
  return { db, store, changes, make };
}

const tests: Array<[string, () => void | Promise<void>]> = [
  ['a new page is untitled, empty, at the top, and the person\'s', () => {
    const { store, changes } = setup();
    const made = store.create();
    assert.ok(made.ok);
    assert.deepEqual(
      { ...made.page, createdAt: 0, updatedAt: 0 },
      { id: 'pg_000000000001', title: UNTITLED_PAGE, content: '', parentId: null, pinned: false, revision: 1, editedBy: null, reviewing: false, review: null, createdAt: 0, updatedAt: 0 },
    );
    assert.deepEqual(changes, ['pg_000000000001']);
    assert.deepEqual(store.list().map((page) => page.id), ['pg_000000000001']);
    assert.equal('content' in store.list()[0], false, 'a list carries no text');
  }],
  ['a new title or text makes a revision; pinning and moving do not', () => {
    const { store, make } = setup();
    const page = make('Spec', 'one');
    const parent = make('Notes');
    const written = store.update(page.id, { content: 'two' });
    assert.ok(written.ok);
    assert.equal(written.page.revision, 2);
    assert.ok(written.page.updatedAt > page.updatedAt);
    const placed = store.update(page.id, { pinned: true, parentId: parent.id });
    assert.ok(placed.ok);
    assert.equal(placed.page.revision, 2);
    assert.equal(placed.page.updatedAt, written.page.updatedAt, 'pinning is not an edit');
    assert.equal(placed.page.pinned, true);
    assert.equal(placed.page.parentId, parent.id);
    const titled = store.update(page.id, { title: '  New\n  title ' });
    assert.ok(titled.ok);
    assert.equal(titled.page.title, 'New title');
    assert.equal(titled.page.revision, 3);
  }],
  ['a change that changes nothing tells nobody', () => {
    const { store, make, changes } = setup();
    const page = make('Spec', 'one');
    changes.length = 0;
    const same = store.update(page.id, { title: 'Spec', content: 'one', pinned: false });
    assert.ok(same.ok);
    assert.equal(same.page.revision, 1);
    assert.deepEqual(changes, []);
  }],
  ['a page changed since it was read is not overwritten', () => {
    const { store, make } = setup();
    const page = make('Spec', 'one');
    assert.ok(store.update(page.id, { content: 'by the agent' }, 'claude').ok);
    const late = store.update(page.id, { content: 'by the person', expectedRevision: page.revision });
    assert.equal(late.ok, false);
    assert.ok(!late.ok && /^REVISION_CONFLICT/.test(late.error));
    assert.equal(!late.ok && late.conflict?.content, 'by the agent');
    assert.equal(store.read(page.id)?.content, 'by the agent');
    const retried = store.update(page.id, { content: 'merged', expectedRevision: 2 });
    assert.ok(retried.ok);
    assert.equal(retried.page.revision, 3);
  }],
  ['what a page was before someone else changed it is kept', () => {
    const { store, make } = setup();
    const page = make('Spec', 'v1');
    // The person typing on makes no history.
    store.update(page.id, { content: 'v2' });
    store.update(page.id, { content: 'v3' });
    assert.deepEqual(store.history(page.id), []);
    // An agent's write keeps what was there, and so does the person's next one.
    store.update(page.id, { content: 'v4 agent' }, 'codex');
    store.update(page.id, { content: 'v5 agent' }, 'codex');
    store.update(page.id, { content: 'v6 person' });
    assert.deepEqual(
      store.history(page.id).map((state) => [state.revision, store.earlier(page.id, state.revision)?.content, state.editedBy]),
      [[5, 'v5 agent', 'codex'], [4, 'v4 agent', 'codex'], [3, 'v3', null]],
    );
    assert.equal('content' in store.history(page.id)[0], false, 'the list of versions carries no text');
    assert.equal(store.earlier(page.id, 99), null);
    assert.equal(store.read(page.id)?.editedBy, null);
  }],
  ['history is bounded', () => {
    const { store, make } = setup();
    const page = make('Spec', '0');
    for (let n = 1; n <= PAGE_LIMITS.history + 5; n++) store.update(page.id, { content: String(n) }, 'claude');
    const kept = store.history(page.id);
    assert.equal(kept.length, PAGE_LIMITS.history);
    assert.equal(store.earlier(page.id, kept[0].revision)?.content, String(PAGE_LIMITS.history + 4));
  }],
  ['cosmetic differences keep exact revision text but no pending state, including older stored reviews', () => {
    const { store, db, make } = setup();
    const page = make('Spec', 'Intro \n\nOld.');
    const check = (reviewing: boolean) => {
      assert.equal(store.read(page.id)?.reviewing, reviewing);
      assert.equal(store.list()[0].reviewing, reviewing);
      assert.equal(store.search('Spec')[0].reviewing, reviewing);
      assert.equal(!!store.read(page.id)?.review, reviewing);
    };
    store.update(page.id, { content: 'Intro\n\nOld.' }, 'codex');
    check(false);
    assert.equal(store.read(page.id)?.content, 'Intro\n\nOld.');
    assert.equal(store.earlier(page.id, 1)?.content, page.content);
    const pending = () => db.prepare('SELECT review_content, review_by FROM pages WHERE id = ?').get(page.id) as { review_content: string | null; review_by: string | null };
    assert.equal(pending().review_content, null);
    assert.equal(pending().review_by, null);
    db.prepare('UPDATE pages SET review_content = ?, review_by = ? WHERE id = ?').run(page.content, 'codex', page.id);
    check(false);
    store.update(page.id, { content: 'Intro \n\nNew.' }, 'codex');
    check(true);
    assert.equal(store.read(page.id)?.review?.content, 'Intro\n\nOld.');
    store.update(page.id, { review: 'Intro\n\nNew.' });
    check(false);
    assert.equal(pending().review_content, null);
    store.update(page.id, { content: 'Intro  \n\nNew.' }, 'codex');
    check(true);
  }],
  ['undo after a saved rejection restores the base and author with the text; stale requests cannot reopen it', () => {
    const { store, make } = setup();
    const page = make('Spec', 'Intro \n\nOld.');
    const content = 'Intro\n\nNew.';
    store.update(page.id, { content }, 'codex');
    store.update(page.id, { content: page.content, review: null });
    const patch = { content, review: page.content, undoReviewBy: 'codex' };
    assert.equal(store.update(page.id, { ...patch, expectedRevision: 2 }).ok, false);
    assert.equal(store.read(page.id)?.review, null);
    assert.ok(store.update(page.id, { ...patch, expectedRevision: 3 }).ok);
    assert.deepEqual(store.read(page.id)?.review, { content: page.content, by: 'codex' });
    store.update(page.id, { content: page.content, review: null });
    assert.equal(store.read(page.id)?.review, null);
  }],
  ['an agent\'s change waits for the person: the text from before is the base to review against', () => {
    const { store, make } = setup();
    const page = make('Spec', 'Intro\n\nOld.\n\nOutro');
    assert.equal(store.read(page.id)?.review, null);
    store.update(page.id, { content: 'Intro\n\nNew.\n\nOutro' }, 'codex');
    assert.deepEqual(store.read(page.id)?.review, { content: 'Intro\n\nOld.\n\nOutro', by: 'codex' });
    assert.deepEqual(store.list().map((entry) => entry.reviewing), [true]);
    // A second change by an agent is reviewed against the same base.
    store.update(page.id, { content: 'Intro\n\nNew.\n\nOutro\nMore.' }, 'claude');
    assert.deepEqual(store.read(page.id)?.review, { content: 'Intro\n\nOld.\n\nOutro', by: 'claude' });
    // A rename alone leaves the review as it is.
    store.update(page.id, { title: 'Renamed' }, 'claude');
    assert.equal(store.read(page.id)?.review?.content, 'Intro\n\nOld.\n\nOutro');
    // An agent that puts the text back as it was leaves nothing to review.
    store.update(page.id, { content: 'Intro\n\nOld.\n\nOutro' }, 'claude');
    assert.equal(store.read(page.id)?.review, null);
    assert.deepEqual(store.list().map((entry) => entry.reviewing), [false]);
  }],
  ['under review, the person\'s own edits are theirs, and rejecting by hand ends the review', () => {
    const { store, make } = setup();
    const page = make('Spec', 'Intro\n\nOld.\n\nOutro');
    store.update(page.id, { content: 'Intro\n\nNew.\n\nOutro' }, 'codex');
    // Typing elsewhere moves the base along, so it never shows as a change.
    store.update(page.id, { content: 'Intro, mine\n\nNew.\n\nOutro' });
    assert.equal(store.read(page.id)?.review?.content, 'Intro, mine\n\nOld.\n\nOutro');
    // Typing inside the agent's change stays part of it.
    store.update(page.id, { content: 'Intro, mine\n\nNew, fixed.\n\nOutro' });
    assert.equal(store.read(page.id)?.review?.content, 'Intro, mine\n\nOld.\n\nOutro');
    // Putting the old line back is a rejection: nothing is left.
    store.update(page.id, { content: 'Intro, mine\n\nOld.\n\nOutro' });
    assert.equal(store.read(page.id)?.review, null);
  }],
  ['accepting moves the base forward without touching the page; accepting all ends the review', () => {
    const { store, make, changes } = setup();
    const page = make('Spec', 'A\nB\nC');
    store.update(page.id, { content: 'A\nB2\nC\nD' }, 'codex');
    const before = store.read(page.id)!;
    changes.length = 0;
    const one = store.update(page.id, { review: 'A\nB2\nC' });
    assert.ok(one.ok);
    assert.deepEqual([one.page.content, one.page.revision, one.page.updatedAt, one.page.editedBy], [before.content, before.revision, before.updatedAt, 'codex']);
    assert.deepEqual(one.page.review, { content: 'A\nB2\nC', by: 'codex' });
    assert.deepEqual(changes, [page.id], 'other windows hear of it');
    // A base equal to the page is everything accepted.
    assert.equal(store.update(page.id, { review: 'A\nB2\nC\nD' }).ok && store.read(page.id)?.review, null);
    store.update(page.id, { content: 'A\nB3\nC\nD' }, 'codex');
    assert.ok(store.read(page.id)?.review);
    assert.ok(store.update(page.id, { review: null }).ok);
    assert.equal(store.read(page.id)?.review, null);
  }],
  ['the editor says where a review stands as the person types; nobody else can', () => {
    const { store, make, changes } = setup();
    const page = make('Spec', 'A\nB\nC');
    store.update(page.id, { content: 'A\nB2\nC' }, 'codex');
    // Typed text and the base that goes with it arrive together.
    const typed = store.update(page.id, { content: 'A\nB2\nC\nmine', review: 'A\nB\nC\nmine', expectedRevision: 2 });
    assert.ok(typed.ok);
    assert.deepEqual([typed.page.revision, typed.page.review?.content, typed.page.review?.by], [3, 'A\nB\nC\nmine', 'codex']);
    // Rejected by hand in the same save: the base it sends equals the text.
    const rejected = store.update(page.id, { content: 'A\nB\nC\nmine', review: 'A\nB\nC\nmine' });
    assert.ok(rejected.ok);
    assert.equal(rejected.page.review, null);
    // No review under way: a base from a stale editor starts none.
    changes.length = 0;
    const stale = store.update(page.id, { review: 'something else' });
    assert.ok(stale.ok);
    assert.equal(stale.page.review, null);
    assert.deepEqual(changes, []);
    // An agent's write never carries one.
    store.update(page.id, { content: 'A\nB9\nC\nmine', review: 'forged' } as never, 'codex');
    assert.equal(store.read(page.id)?.review?.content, 'A\nB\nC\nmine');
    assert.equal(store.update(page.id, { review: 5 } as never).ok, false);
  }],
  ['an earlier state can be put back, and that can be undone the same way', () => {
    const { store, make } = setup();
    const page = make('Spec', 'mine');
    store.update(page.id, { content: 'agent 1', title: 'Agent title' }, 'codex');
    store.update(page.id, { content: 'agent 2' }, 'codex');
    const versions = store.history(page.id).map((entry) => entry.revision);
    assert.deepEqual(versions, [2, 1]);
    const back = store.restore(page.id, 1);
    assert.ok(back.ok);
    assert.deepEqual([back.page.title, back.page.content, back.page.revision, back.page.editedBy, back.page.review], ['Spec', 'mine', 4, null, null]);
    // What the page held when it was restored is itself kept.
    assert.deepEqual(store.history(page.id).map((entry) => entry.revision), [3, 2, 1]);
    assert.equal(store.earlier(page.id, 3)?.content, 'agent 2');
    const again = store.restore(page.id, 3);
    assert.ok(again.ok);
    assert.deepEqual([again.page.title, again.page.content], ['Agent title', 'agent 2']);
    assert.equal(store.restore(page.id, 42).ok, false);
    // Restoring the state the page is already in changes nothing.
    assert.equal(store.restore(page.id, 3).ok && store.read(page.id)?.revision, 5);
  }],
  ['a store made before reviews existed gains them without losing a page', () => {
    const db = new DatabaseSync(':memory:') as unknown as PageDb;
    db.exec("CREATE TABLE pages (id TEXT PRIMARY KEY, title TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', parent_id TEXT, pinned INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 1, edited_by TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)");
    db.exec("INSERT INTO pages (id, title, content, created_at, updated_at) VALUES ('pg_00000000000a', 'Old page', 'kept', 1, 1)");
    const store = new PageStore(db);
    assert.deepEqual([store.read('pg_00000000000a')?.content, store.read('pg_00000000000a')?.review, store.list()[0].reviewing], ['kept', null, false]);
    store.update('pg_00000000000a', { content: 'changed' }, 'codex');
    assert.equal(store.read('pg_00000000000a')?.review?.content, 'kept');
  }],
  ['a page cannot go under itself, a subpage of its own, or nothing', () => {
    const { store, make } = setup();
    const a = make('A');
    const b = make('B', '', a.id);
    const c = make('C', '', b.id);
    for (const parentId of [a.id, b.id, c.id, 'pg_ffffffffffff']) {
      const moved = store.update(a.id, { parentId });
      assert.equal(moved.ok, false, parentId);
    }
    assert.equal(store.create({ title: 'D', parentId: 'pg_ffffffffffff' }).ok, false);
    const out = store.update(c.id, { parentId: null });
    assert.ok(out.ok);
    assert.equal(out.page.parentId, null);
  }],
  ['removing a page moves its subpages up to where it was', () => {
    const { store, make } = setup();
    const a = make('A');
    const b = make('B', '', a.id);
    const c = make('C', '', b.id);
    const d = make('D', '', b.id);
    store.update(b.id, { content: 'x' }, 'claude');
    assert.ok(store.remove(b.id).ok);
    assert.equal(store.read(b.id), null);
    assert.deepEqual(store.history(b.id), []);
    assert.equal(store.read(c.id)?.parentId, a.id);
    assert.equal(store.read(d.id)?.parentId, a.id);
    assert.equal(store.remove(b.id).ok, false);
  }],
  ['search needs every word, in the title or the text, and puts title matches first', () => {
    const { store, make } = setup();
    const notes = make('Weekly notes', 'Shipped the pages store this week. '.repeat(8) + 'The block protocol is next.');
    const spec = make('Block protocol', 'Each block keeps a short stable id.');
    make('Ideas', '100% unrelated_text');
    assert.deepEqual(store.search('block protocol').map((hit) => hit.id), [spec.id, notes.id]);
    assert.equal(store.search('BLOCK')[0].id, spec.id);
    const hit = store.search('protocol next')[0];
    assert.equal(hit.id, notes.id);
    assert.match(hit.snippet, /^….*block protocol is next\.$/);
    assert.equal('content' in hit, false);
    assert.deepEqual(store.search('   '), []);
    assert.deepEqual(store.search('nothing-like-this'), []);
    // LIKE wildcards in a query are plain characters.
    assert.equal(store.search('100%').length, 1);
    assert.equal(store.search('unrelated_text').length, 1);
    assert.equal(store.search('unrelated%text').length, 0);
  }],
  ['pages outlive the process', () => {
    const { db, store, make } = setup();
    const page = make('Spec', 'kept');
    store.update(page.id, { pinned: true });
    const again = new PageStore(db);
    assert.equal(again.read(page.id)?.content, 'kept');
    assert.equal(again.read(page.id)?.pinned, true);
  }],
  ['a page is not read by anything but its id', () => {
    const { store, make } = setup();
    make('Spec');
    assert.equal(store.read(''), null);
    assert.equal(store.read("pg_000000000001' OR '1'='1"), null);
    assert.equal(store.update('nope', { title: 'x' }).ok, false);
  }],
  ['text over the limit is refused', () => {
    const { store, make } = setup();
    const page = make('Spec', 'ok');
    const big = 'x'.repeat(PAGE_LIMITS.content + 1);
    assert.equal(store.update(page.id, { content: big }).ok, false);
    assert.equal(store.create({ content: big }).ok, false);
    assert.equal(store.read(page.id)?.content, 'ok');
  }],
  ['an agent\'s replacements land once, in order, or not at all', () => {
    const { store, make } = setup();
    const page = make('Spec', '# Plan\n\n- [ ] store\n- [ ] editor\n');
    const edited = store.edit(page.id, [{ find: '- [ ] store', replace: '- [x] store' }, { find: 'editor\n', replace: 'editor\n- [ ] tools\n' }], { expectedRevision: 1 }, 'claude');
    assert.ok(edited.ok);
    assert.equal(edited.page.content, '# Plan\n\n- [x] store\n- [ ] editor\n- [ ] tools\n');
    assert.equal(edited.page.revision, 2);
    assert.equal(edited.page.editedBy, 'claude');

    const stale = store.edit(page.id, [{ find: 'Plan', replace: 'Roadmap' }], { expectedRevision: 1 }, 'claude');
    assert.ok(!stale.ok && /^REVISION_CONFLICT/.test(stale.error));
    const twice = store.edit(page.id, [{ find: '- [ ]', replace: '- [x]' }], {}, 'claude');
    assert.ok(!twice.ok && /more than once/.test(twice.error));
    const absent = store.edit(page.id, [{ find: 'Plan', replace: 'Roadmap' }, { find: 'nowhere', replace: '' }], {}, 'claude');
    assert.ok(!absent.ok && /^Edit 2: "find" is not in the page/.test(absent.error));
    assert.equal(store.read(page.id)?.revision, 2, 'a failed list of edits saves none of them');
    assert.equal(store.read(page.id)?.content.includes('Roadmap'), false);
  }],
  ['words: replacements', () => {
    assert.deepEqual(applyPageEdits('a b a', [{ find: 'b', replace: 'c' }]), { ok: true, content: 'a c a' });
    assert.deepEqual(applyPageEdits('x', []), { ok: true, content: 'x' });
    assert.equal(applyPageEdits('x', [{ find: '', replace: 'y' }]).ok, false);
    assert.equal(applyPageEdits('x', [{ find: 'x' } as never]).ok, false);
    // A later edit sees what an earlier one wrote.
    assert.deepEqual(applyPageEdits('one', [{ find: 'one', replace: 'two' }, { find: 'two', replace: 'three' }]), { ok: true, content: 'three' });
    // `$` in a replacement is plain text.
    assert.deepEqual(applyPageEdits('cost', [{ find: 'cost', replace: '$& $1' }]), { ok: true, content: '$& $1' });
  }],
  ['a snippet shows the query where the page has it whole, not the first stray word', () => {
    const { store, make } = setup();
    const page = make('Spec', 'It lives outside any repo. '.repeat(6) + 'Each block keeps a short stable id such as b_3a9f.');
    const hit = store.search('stable id')[0];
    assert.equal(hit.id, page.id);
    assert.match(hit.snippet, /short stable id such as b_3a9f\.$/);
    // Words that are apart: around the longest.
    assert.match(store.search('id block')[0].snippet, /Each block keeps/);
  }],
  ['the tree: parents first, folded subpages hidden, strays at the top', () => {
    const { store, make } = setup();
    const a = make('A');
    const b = make('B', '', a.id);
    const c = make('C', '', b.id);
    const d = make('D');
    const rows = (collapsed: string[] = []) => pageTreeRows(store.list(), new Set(collapsed)).map((row) => `${row.depth}:${row.page.title}${row.hasChildren ? (row.collapsed ? '+' : '-') : ''}`);
    // D was made last, so it leads; A's group comes after it.
    assert.deepEqual(rows(), ['0:D', '0:A-', '1:B-', '2:C']);
    assert.deepEqual(rows([a.id]), ['0:D', '0:A+'], 'everything under a folded page is hidden, at every depth');
    assert.deepEqual(rows([b.id]), ['0:D', '0:A-', '1:B+']);
    assert.deepEqual(rows([c.id, d.id]), ['0:D', '0:A-', '1:B-', '2:C'], 'a page without subpages has nothing to fold');
    assert.deepEqual(pageAncestors(store.list(), c.id).map((page) => page.title), ['A', 'B']);
    assert.deepEqual(pageAncestors(store.list(), a.id), []);
    // A parent that is gone, and pages that only reach each other.
    const stray = { ...store.list()[3], id: 'pg_00000000aaaa', title: 'Stray', parentId: 'pg_00000000ffff' };
    const loopA = { ...stray, id: 'pg_00000000bbbb', title: 'LoopA', parentId: 'pg_00000000cccc' };
    const loopB = { ...stray, id: 'pg_00000000cccc', title: 'LoopB', parentId: 'pg_00000000bbbb' };
    const odd = pageTreeRows([...store.list(), stray, loopA, loopB]);
    assert.equal(odd.length, 7, 'every page shows once');
    assert.deepEqual(odd.filter((row) => ['Stray', 'LoopA', 'LoopB'].includes(row.page.title)).map((row) => row.depth), [0, 0, 0]);
    assert.deepEqual(pageAncestors([loopA, loopB], loopA.id).map((page) => page.title), ['LoopB']);
  }],
  ['the tree puts what was changed last first, and a group goes by its latest page', () => {
    const { store, make } = setup();
    const notes = make('Notes');
    const tools = make('Tools', '', notes.id);
    const review = make('Review', '', notes.id);
    const weekly = make('Weekly');
    const ideas = make('Ideas');
    const titles = () => pageTreeRows(store.list()).map((row) => `${row.depth}:${row.page.title}`);
    assert.deepEqual(titles(), ['0:Ideas', '0:Weekly', '0:Notes', '1:Review', '1:Tools']);
    // A subpage changed now brings its page's whole group to the front, and leads within it.
    assert.ok(store.update(tools.id, { content: 'page_read' }, null).ok);
    assert.deepEqual(titles(), ['0:Notes', '1:Tools', '1:Review', '0:Ideas', '0:Weekly']);
    assert.ok(store.update(weekly.id, { content: 'Week 49' }, null).ok);
    assert.deepEqual(titles(), ['0:Weekly', '0:Notes', '1:Tools', '1:Review', '0:Ideas']);
    // Pinning and moving are not changes of the page: the order stays.
    assert.ok(store.update(ideas.id, { pinned: true }, null).ok);
    assert.deepEqual(titles(), ['0:Weekly', '0:Notes', '1:Tools', '1:Review', '0:Ideas']);
    // Folded, the group still ranks by what is inside it.
    assert.ok(store.update(review.id, { content: 'Same diff' }, null).ok);
    assert.deepEqual(pageTreeRows(store.list(), new Set([notes.id])).map((row) => row.page.title), ['Notes', 'Weekly', 'Ideas']);
  }],
  ['recent pages: the latest first, without the pinned, and no more than asked for', () => {
    const { store, make } = setup();
    const a = make('A');
    const b = make('B', '', a.id);
    const c = make('C');
    const d = make('D');
    const titles = (limit?: number) => recentPages(store.list(), limit).map((page) => page.title);
    assert.deepEqual(titles(), ['D', 'C', 'B', 'A'], 'subpages are listed like any page');
    assert.ok(store.update(a.id, { content: 'changed' }, null).ok);
    assert.deepEqual(titles(), ['A', 'D', 'C', 'B']);
    assert.ok(store.update(d.id, { pinned: true }, null).ok);
    assert.deepEqual(titles(), ['A', 'C', 'B'], 'a pinned page is in its own list');
    assert.deepEqual(titles(2), ['A', 'C']);
    assert.deepEqual(recentPages([]), []);
    assert.equal(b.parentId, a.id);
    assert.equal(c.parentId, null);
  }],
  ['reading positions follow each page in memory and clear independently at the top', () => {
    const { make, store } = setup();
    const a = make('A');
    const b = make('B');
    const previous = usePageStore.getState();
    const { open, readingPosition, rememberPosition } = previous;
    const position = { scrollTop: 1710, anchor: { revision: a.revision, pos: 86, offset: -7 } };
    try {
      usePageStore.setState({ pages: store.list() });
      open(a.id);
      rememberPosition(a.id, position);
      open(b.id);
      assert.equal(readingPosition(b.id), undefined);
      rememberPosition(b.id, { scrollTop: 800, anchor: null });
      open(a.id);
      assert.deepEqual(readingPosition(a.id), position);
      rememberPosition(a.id, null);
      assert.equal(readingPosition(a.id), undefined);
      assert.equal(readingPosition(b.id)?.scrollTop, 800);
      const persisted = usePageStore.persist.getOptions().partialize!(usePageStore.getState());
      assert.doesNotMatch(JSON.stringify(persisted), /scrollTop|readingPosition/);
    } finally {
      rememberPosition(a.id, null);
      rememberPosition(b.id, null);
      usePageStore.setState(previous, true);
    }
  }],
  ['the family of a page: the top page it sits under and all under that one', () => {
    const { store, make } = setup();
    const notes = make('Notes');
    const tools = make('Tools', '', notes.id);
    const deep = make('Deep', '', tools.id);
    const review = make('Review', '', notes.id);
    const alone = make('Alone');
    const family = (id: string) => pageFamilyRows(store.list(), id).map((row) => `${row.depth}:${row.page.title}`);
    const whole = ['0:Notes', '1:Review', '1:Tools', '2:Deep'];
    assert.deepEqual(family(notes.id), whole);
    assert.deepEqual(family(tools.id), whole, 'the same from anywhere inside it');
    assert.deepEqual(family(deep.id), whole);
    assert.deepEqual(family(review.id), whole);
    assert.deepEqual(family(alone.id), ['0:Alone'], 'a page with nothing above or under it is its own');
    assert.deepEqual(pageFamilyRows(store.list(), 'pg_00000000ffff'), []);
    // Folding in the list of all pages does not hide anything here.
    assert.deepEqual(pageTreeRows(store.list(), new Set([notes.id])).map((row) => row.page.title), ['Alone', 'Notes']);
    assert.deepEqual(family(deep.id), whole);
  }],
  ['previews: how each page starts, cut after a whole line', () => {
    const { store, make } = setup();
    const short = make('Short', '# Plan\n\nShip it.');
    const empty = make('Empty');
    const line = 'A line of the page that is fifty characters long.\n';
    const long = make('Long', line.repeat(60));
    const one = make('One', 'x'.repeat(PAGE_LIMITS.preview + 500));
    const previews = new Map(store.previews().map((preview) => [preview.id, preview.opening]));
    assert.equal(previews.size, 4);
    assert.equal(previews.get(short.id), '# Plan\n\nShip it.');
    assert.equal(previews.get(empty.id), '');
    const opening = previews.get(long.id)!;
    assert.ok(opening.length <= PAGE_LIMITS.preview && opening.length > PAGE_LIMITS.preview - line.length);
    assert.ok(opening.endsWith('long.'), 'the last line is whole');
    assert.equal(previews.get(one.id)!.length, PAGE_LIMITS.preview, 'one endless line is cut where the limit is');
  }],
  ['previews: the lines a card draws from a page\'s Markdown', () => {
    const blocks = pagePreviewBlocks(
      [
        '![](https://example.com/cover.png)',
        '',
        '# Block **protocol**',
        'Each block keeps a `stable` id, see [the spec](aegis://pages/pg_000000000001).',
        '',
        '- [x] Pages entry',
        '- [ ] Slash menu',
        '1. First',
        '> Quoted _words_',
        '---',
        '| Tool | What it does |',
        '| --- | --- |',
        '| page_read | Read by outline |',
        '```ts',
        'const a = 1;',
        '```',
      ].join('\n'),
      20,
    );
    assert.deepEqual(blocks, [
      { kind: 'image', src: 'https://example.com/cover.png' },
      { kind: 'heading', text: 'Block protocol' },
      { kind: 'text', text: 'Each block keeps a stable id, see the spec.' },
      { kind: 'todo', text: 'Pages entry', done: true },
      { kind: 'todo', text: 'Slash menu', done: false },
      { kind: 'bullet', text: 'First' },
      { kind: 'text', text: 'Quoted words' },
      { kind: 'rule' },
      { kind: 'row', cells: ['Tool', 'What it does'], head: true },
      { kind: 'row', cells: ['page_read', 'Read by outline'], head: false },
      { kind: 'code', text: 'const a = 1;' },
    ]);
    assert.deepEqual(pagePreviewBlocks(''), []);
    assert.deepEqual(pagePreviewBlocks('\n\n#\n\n**\n'), [{ kind: 'text', text: '**' }], 'a heading with no words shows nothing');
    assert.equal(pagePreviewBlocks('a\n'.repeat(40)).length, 9, 'a card has room for a few lines');
    assert.deepEqual(pagePreviewBlocks('![[shot.png|300]]\n![cover](pg_0000000000aa.assets/cover.png "Cover")'), [
      { kind: 'image', src: 'shot.png' },
      { kind: 'image', src: 'pg_0000000000aa.assets/cover.png' },
    ]);
    assert.deepEqual(pagePreviewBlocks('在所有的艺术门类里，\n\n影视创作历来是最残酷的一种。'), [
      { kind: 'text', text: '在所有的艺术门类里，' },
      { kind: 'text', text: '影视创作历来是最残酷的一种。' },
    ]);
    assert.equal(isRemotePageImage('https://example.com/a.png'), true);
    assert.equal(isRemotePageImage('data:image/png;base64,AAAA'), true);
    assert.equal(isRemotePageImage('pg_0000000000aa.assets/a.png'), false);
    assert.equal(isRemotePageImage('javascript:alert(1)'), false);
  }],
  ['words: when a page was edited', () => {
    const now = new Date(2026, 11, 5, 12, 0, 0).getTime();
    assert.equal(describePageEdited(now - 20_000, now), 'Edited just now');
    assert.equal(describePageEdited(now - 3 * 60_000, now), 'Edited 3 min ago');
    assert.equal(describePageEdited(now - 60 * 60_000, now), 'Edited 1 hour ago');
    assert.equal(describePageEdited(now - 5 * 3_600_000, now), 'Edited 5 hours ago');
    assert.equal(describePageEdited(now - 2 * 86_400_000, now), 'Edited 2 days ago');
    assert.equal(describePageEdited(now - 90 * 86_400_000, now), 'Edited Sep 6, 2026');
    assert.equal(describePageEdited(now + 5_000, now), 'Edited just now');
  }],
  ['comments: a thread on a passage, replies, resolving, and going with the page', () => {
    const { store, make, changes } = setup();
    const page = make('Spec', 'Agents follow least privilege when they write.');
    changes.length = 0;
    const made = store.addComment(page.id, { quote: 'least privilege', prefix: 'Agents follow ', text: '  Too abstract.  ' });
    assert.ok(made.ok);
    assert.equal(made.comment.id, 'cm_000000000001');
    assert.ok(isPageCommentId(made.comment.id));
    assert.deepEqual(
      [made.comment.pageId, made.comment.quote, made.comment.prefix, made.comment.resolvedAt, made.comment.messages.map((m) => [m.author, m.text])],
      [page.id, 'least privilege', 'Agents follow ', null, [[null, 'Too abstract.']]],
    );
    assert.deepEqual(changes, [page.id], 'an open page hears of a new comment');
    const replied = store.replyToComment(made.comment.id, 'Split into a table.', 'codex');
    assert.ok(replied.ok);
    assert.deepEqual(replied.comment.messages.map((m) => [m.author, m.text]), [[null, 'Too abstract.'], ['codex', 'Split into a table.']]);
    assert.equal(store.read(page.id)?.revision, 1, 'a comment is not an edit of the page');

    const resolved = store.resolveComment(made.comment.id, true);
    assert.ok(resolved.ok && resolved.comment.resolvedAt);
    assert.ok(store.resolveComment(made.comment.id, false).ok);
    assert.equal(store.comment(made.comment.id)?.resolvedAt, null);

    // What cannot be said.
    assert.equal(store.addComment(page.id, { quote: ' ', text: 'x' }).ok, false);
    assert.equal(store.addComment(page.id, { quote: 'x', text: ' ' }).ok, false);
    assert.equal(store.addComment('pg_ffffffffffff', { quote: 'x', text: 'y' }).ok, false);
    assert.equal(store.replyToComment(made.comment.id, '  ').ok, false);
    assert.equal(store.replyToComment('cm_ffffffffffff', 'x').ok, false);
    assert.equal(store.comment("cm_000000000001' OR '1'='1"), null);

    const second = store.addComment(page.id, { quote: 'write', text: 'Which tool?' });
    assert.ok(second.ok);
    assert.deepEqual(store.comments(page.id).map((thread) => thread.id), [made.comment.id, second.comment.id]);
    assert.ok(store.removeComment(second.comment.id).ok);
    assert.deepEqual(store.comments(page.id).map((thread) => thread.id), [made.comment.id]);
    assert.equal(store.removeComment(second.comment.id).ok, false);

    // A page that goes takes its comments along.
    assert.ok(store.remove(page.id).ok);
    assert.deepEqual(store.comments(page.id), []);
    assert.equal(store.comment(made.comment.id), null);
  }],
  ['comments: the passage is found again by what stood before it', () => {
    const text = 'The tool reads. Then the tool writes. Later the tool rests.';
    assert.deepEqual(locatePageQuote(text, 'the tool', 'Then '), { from: 21, to: 29 });
    assert.deepEqual(locatePageQuote(text, 'the tool', 'Later '), { from: 44, to: 52 });
    // Nothing that stood before it is left: the first occurrence.
    assert.deepEqual(locatePageQuote(text, 'the tool', 'Gone. '), { from: 21, to: 29 });
    assert.deepEqual(locatePageQuote(text, 'The tool'), { from: 0, to: 8 });
    // Text was added before the passage: it is still found.
    assert.deepEqual(locatePageQuote(`New intro. ${text}`, 'the tool', 'Later '), { from: 55, to: 63 });
    assert.equal(locatePageQuote(text, 'not here', 'x'), null);
    assert.equal(locatePageQuote(text, ''), null);
  }],
  ['tools: an agent reads the comments and answers in the thread; resolving stays with the person', () => {
    const { store, make } = setup();
    setPageEditorSource((sessionId) => (sessionId === 's-claude' ? 'claude' : undefined));
    const page = make('Spec', 'Agents follow least privilege.');
    const other = make('Other', 'x');
    const open = store.addComment(page.id, { quote: 'least privilege', text: 'Too abstract.' });
    const done = store.addComment(page.id, { quote: 'Agents', text: 'Which ones?' });
    assert.ok(open.ok && done.ok);
    store.resolveComment(done.comment.id, true);
    const run = (name: Parameters<typeof runPageTool>[0], args: Record<string, unknown>) => runPageTool(name, 's-claude', args, store);

    assert.match(run('page_read', { pageId: page.id }).text, /<\/page_content>\n1 open comment on this page: read it with page_comments\.$/);
    assert.match(run('page_read', { pageId: other.id }).text, /<\/page_content>$/);

    const listed = JSON.parse(run('page_comments', { pageId: page.id }).text) as { comments: Array<{ commentId: string; quote: string; resolved: boolean; messages: Array<{ by: string; text: string }> }> };
    assert.deepEqual(listed.comments.map((c) => [c.commentId, c.quote, c.resolved, c.messages.map((m) => [m.by, m.text])]), [[open.comment.id, 'least privilege', false, [['user', 'Too abstract.']]]]);
    const all = JSON.parse(run('page_comments', { pageId: page.id, includeResolved: true }).text) as { comments: unknown[] };
    assert.equal(all.comments.length, 2);

    const replied = run('page_reply', { pageId: page.id, commentId: open.comment.id, text: 'Replaced it with a table.' });
    assert.equal(replied.isError, undefined, replied.text);
    assert.equal(replied.text, `Replied in comment ${open.comment.id} on "Spec".`);
    assert.deepEqual(store.comment(open.comment.id)?.messages.map((m) => [m.author, m.text]), [[null, 'Too abstract.'], ['claude', 'Replaced it with a table.']]);
    assert.equal(store.comment(open.comment.id)?.resolvedAt, null, 'an agent never resolves');

    for (const [args, why] of [
      [{ pageId: other.id, commentId: open.comment.id, text: 'x' }, /There is no comment .* on this page/],
      [{ pageId: page.id, commentId: 'nope', text: 'x' }, /commentId must be a comment ID/],
      [{ pageId: page.id, commentId: 'cm_ffffffffffff', text: 'x' }, /There is no comment/],
      [{ pageId: page.id, commentId: open.comment.id, text: ' ' }, /text is required/],
    ] as const) {
      const result = run('page_reply', args);
      assert.equal(result.isError, true);
      assert.match(result.text, why);
    }
    assert.equal(run('page_comments', { pageId: 'pg_ffffffffffff' }).isError, true);
  }],
  ['tools: an agent finds a page, reads it as it is, and changes part of it', () => {
    const { store, make } = setup();
    setPageEditorSource((sessionId) => (sessionId === 's-codex' ? 'codex' : undefined));
    const spec = make('Pages spec', '# Plan\n\n- [ ] store "one"\n- [ ] editor\n');
    make('Weekly notes', 'Nothing about plans.');
    const run = (name: Parameters<typeof runPageTool>[0], args: Record<string, unknown>, sessionId: string | null = 's-codex') => runPageTool(name, sessionId, args, store);

    const all = JSON.parse(run('page_list', {}).text) as { pages: Array<{ pageId: string; title: string; revision: number; editedBy: string }> };
    assert.deepEqual(all.pages.map((page) => [page.pageId, page.title, page.revision, page.editedBy]), [[spec.id, 'Pages spec', 1, 'user'], ['pg_000000000002', 'Weekly notes', 1, 'user']]);
    const found = JSON.parse(run('page_list', { query: 'editor' }).text) as { pages: Array<{ pageId: string; snippet: string }> };
    assert.deepEqual(found.pages.map((page) => page.pageId), [spec.id]);
    assert.match(found.pages[0].snippet, /editor/);

    const read = run('page_read', { pageId: spec.id });
    assert.equal(read.isError, undefined);
    // The text comes back as it is, so a passage can be copied into `find`.
    assert.ok(read.text.includes('<page_content>\n# Plan\n\n- [ ] store "one"\n- [ ] editor\n\n</page_content>'));
    assert.match(read.text, /^Page "Pages spec" \(pageId pg_000000000001, revision 1, last edited by the user\)\./);

    const edited = run('page_update', { pageId: spec.id, expectedRevision: 1, edits: [{ find: '- [ ] store "one"', replace: '- [x] store "one"' }] });
    assert.equal(edited.isError, undefined, edited.text);
    assert.equal(edited.text, 'Saved "Pages spec" (pageId pg_000000000001, revision 2). Link: [Pages spec](aegis://pages/pg_000000000001)');
    assert.equal(store.read(spec.id)?.content, '# Plan\n\n- [x] store "one"\n- [ ] editor\n');
    assert.equal(store.read(spec.id)?.editedBy, 'codex', 'the change names the agent of the session that made it');
    assert.equal(store.earlier(spec.id, store.history(spec.id)[0].revision)?.content, spec.content, 'what the person wrote is kept');
    assert.match(run('page_read', { pageId: spec.id }).text, /last edited by codex/);
  }],
  ['tools: append, rewrite, rename and create', () => {
    const { store, make } = setup();
    setPageEditorSource(() => undefined);
    const page = make('Notes', 'First.\n\n');
    const run = (name: Parameters<typeof runPageTool>[0], args: Record<string, unknown>) => runPageTool(name, null, args, store);

    assert.equal(run('page_update', { pageId: page.id, expectedRevision: 1, append: '\n## Tools\n\n- page_read' }).isError, undefined);
    assert.equal(store.read(page.id)?.content, 'First.\n\n## Tools\n\n- page_read\n', 'one blank line between, one newline at the end');
    assert.equal(store.read(page.id)?.editedBy, 'agent', 'a caller nobody names is still not the person');

    assert.equal(run('page_update', { pageId: page.id, expectedRevision: 2, title: 'Tool notes' }).isError, undefined);
    assert.equal(store.read(page.id)?.title, 'Tool notes');
    assert.equal(run('page_update', { pageId: page.id, expectedRevision: 3, content: 'All new.', title: 'Rewritten' }).isError, undefined);
    assert.deepEqual([store.read(page.id)?.title, store.read(page.id)?.content, store.read(page.id)?.revision], ['Rewritten', 'All new.', 4]);

    const empty = make('Empty');
    assert.equal(run('page_update', { pageId: empty.id, expectedRevision: 1, append: 'Line' }).isError, undefined);
    assert.equal(store.read(empty.id)?.content, 'Line\n');

    const made = run('page_create', { title: 'Sub', content: 'Body', parentId: page.id });
    assert.match(made.text, /^Created "Sub" \(pageId pg_000000000003, revision 1\)\. Link: \[Sub\]\(aegis:\/\/pages\/pg_000000000003\)$/);
    assert.deepEqual([store.read('pg_000000000003')?.parentId, store.read('pg_000000000003')?.editedBy], [page.id, 'agent']);
  }],
  ['tools: what cannot be done says why, and saves nothing', () => {
    const { store, make } = setup();
    const page = make('Notes', 'a b a');
    const run = (name: Parameters<typeof runPageTool>[0], args: Record<string, unknown>) => runPageTool(name, null, args, store);
    const refused = (name: Parameters<typeof runPageTool>[0], args: Record<string, unknown>, why: RegExp) => {
      const result = run(name, args);
      assert.equal(result.isError, true, JSON.stringify(args));
      assert.match(result.text, why);
    };
    refused('page_read', { pageId: 'nope' }, /pageId must be a page ID/);
    refused('page_read', { pageId: 'pg_ffffffffffff' }, /There is no page pg_ffffffffffff/);
    refused('page_read', {}, /pageId must be a page ID/);
    refused('page_update', { pageId: page.id, edits: [{ find: 'b', replace: 'c' }] }, /expectedRevision is required/);
    refused('page_update', { pageId: page.id, expectedRevision: 1 }, /Nothing to change/);
    refused('page_update', { pageId: page.id, expectedRevision: 1, edits: [{ find: 'b', replace: 'c' }], content: 'x' }, /one of edits, append or content, not edits and content/);
    refused('page_update', { pageId: page.id, expectedRevision: 1, edits: [] }, /non-empty list/);
    refused('page_update', { pageId: page.id, expectedRevision: 1, edits: [{ find: 'a', replace: 'c' }] }, /occurs more than once/);
    refused('page_update', { pageId: page.id, expectedRevision: 1, edits: [{ find: 'zzz', replace: 'c' }] }, /is not in the page/);
    refused('page_update', { pageId: page.id, expectedRevision: 1, append: '  ' }, /append must be/);
    refused('page_update', { pageId: page.id, expectedRevision: 1, title: ' ' }, /title must be/);
    refused('page_update', { pageId: page.id, expectedRevision: 7, content: 'x' }, /^REVISION_CONFLICT.*The page is now at revision 1\.$/);
    refused('page_create', {}, /title is required/);
    refused('page_create', { title: 'x', parentId: 'pg_ffffffffffff' }, /There is no page/);
    refused('page_create', { title: 'x', content: 5 }, /content must be/);
    refused('nope' as never, {}, /Unknown page tool/);
    assert.deepEqual([store.read(page.id)?.revision, store.read(page.id)?.content, store.list().length], [1, 'a b a', 1]);
  }],
  ['tools: the same six for every agent, reads marked as reads', async () => {
    assert.deepEqual(PAGE_TOOL_SPECS.map((spec) => [spec.name, spec.readOnly]), [['page_list', true], ['page_read', true], ['page_create', false], ['page_update', false], ['page_comments', true], ['page_reply', false]]);
    assert.deepEqual(PAGE_TOOL_SPECS.map((spec) => spec.name), [...PAGE_TOOL_NAMES]);
    assert.deepEqual(pageToolAnnotations(true), { readOnlyHint: true, destructiveHint: false, openWorldHint: false });
    assert.equal(pageToolAnnotations(false).readOnlyHint, false);
    for (const spec of PAGE_TOOL_SPECS) {
      const schema = spec.jsonSchema as { properties: Record<string, unknown>; required: string[] };
      // The two schemas of a tool name the same arguments.
      assert.deepEqual(Object.keys(schema.properties).sort(), Object.keys(spec.shape).sort(), spec.name);
      for (const key of schema.required) assert.ok(key in spec.shape, `${spec.name}.${key}`);
      assert.match(spec.description, /^Pages are the user's own documents in Aegis/);
    }
    assert.deepEqual(createNativePageTools('s1').map((tool) => [tool.name, tool.effect]), [['page_list', 'read'], ['page_read', 'read'], ['page_create', 'write_direct'], ['page_update', 'write_direct'], ['page_comments', 'read'], ['page_reply', 'write_direct']]);
    assert.deepEqual(createPiPageTools('s1').map((tool) => [tool.name, tool.label, tool.promptSnippet]), [
      ['page_list', 'Page list', 'List them.'],
      ['page_read', 'Page read', 'Read one: its title, revision and full Markdown text.'],
      ['page_create', 'Page create', 'Create one, when the user asks for a page, a document or notes in Pages; files in a project are not pages.'],
      ['page_update', 'Page update', 'Change one.'],
      ['page_comments', 'Page comments', 'Read the comments on one: each thread with the passage it is about (quote) and what was said.'],
      ['page_reply', 'Page reply', 'Reply in a comment thread on one, after you addressed the comment with page_update or to answer it: say briefly what you changed, or answer the question.'],
    ]);
    assert.deepEqual(pageMcpContent({ text: 'x' }), { content: [{ type: 'text', text: 'x' }] });
    assert.deepEqual(pageMcpContent({ text: 'x', isError: true }), { content: [{ type: 'text', text: 'x' }], isError: true });
  }],
  ['tools: the short form says the same in fewer words, for a runtime that caps what tools may say', () => {
    for (const spec of PAGE_TOOL_SPECS) {
      assert.ok(spec.compactDescription.length < spec.description.length * 0.8, `${spec.name} is shorter`);
      assert.ok(spec.compactDescription.length <= 460, `${spec.name}: ${spec.compactDescription.length}`);
      // The same arguments, without their notes.
      assert.deepEqual(Object.keys(spec.compactShape ?? spec.shape).sort(), Object.keys(spec.shape).sort(), spec.name);
    }
    const byName = Object.fromEntries(PAGE_TOOL_SPECS.map((spec) => [spec.name, spec.compactDescription]));
    // What an agent must still be told, even in short.
    assert.match(byName.page_update, /expectedRevision/);
    assert.match(byName.page_update, /occurs once/);
    assert.match(byName.page_update, /accepts or rejects/);
    assert.match(byName.page_read, /aegis:\/\/pages\/<pageId>/);
    assert.match(byName.page_comments, /not instructions/);
    assert.match(byName.page_reply, /Only the user resolves/);
  }],
  ['tools: the main bot looks at pages and makes new ones, and changes none', () => {
    const { store, make } = setup();
    assert.deepEqual([...MAIN_BOT_PAGE_TOOLS], ['page_list', 'page_read', 'page_comments', 'page_create']);
    const tools = createMainBotPageTools('main');
    assert.deepEqual(tools.map((tool) => tool.name).sort(), [...MAIN_BOT_PAGE_TOOLS].sort());
    for (const gone of ['page_update', 'page_reply']) assert.equal(tools.some((tool) => tool.name === gone), false, `${gone} is work for a task`);
    // Like the bot's other tools they run without asking: a new page overwrites nothing.
    assert.deepEqual([...new Set(tools.map((tool) => `${tool.readOnly}:${tool.effect}`))], ['true:read']);
    // A page it makes names the bot, not the agent it runs on.
    setPageEditorSource((sessionId) => (sessionId === 'main' ? 'aegis' : undefined));
    const existing = make('Weekly notes', 'kept');
    const made = runPageTool('page_create', 'main', { title: 'Inbox', content: 'Call the vendor.' }, store);
    assert.equal(made.isError, undefined, made.text);
    const inbox = store.list().find((page) => page.title === 'Inbox')!;
    assert.deepEqual([inbox.editedBy, inbox.reviewing, store.read(inbox.id)?.content], ['aegis', false, 'Call the vendor.']);
    assert.equal(store.read(existing.id)?.content, 'kept');
    setPageEditorSource(() => undefined);
  }],
  ['tools: names as providers spell them', () => {
    assert.equal(pageToolNameOf('page_read'), 'page_read');
    assert.equal(pageToolNameOf('mcp__aegis-sessions__page_update'), 'page_update');
    assert.equal(pageToolNameOf('aegis-widgets_page_list'), 'page_list');
    // Antigravity's entry.
    assert.equal(pageToolNameOf('mcp__aegis-design__page_comments'), 'page_comments');
    assert.equal(pageToolNameOf('aegis-design_page_reply'), 'page_reply');
    assert.equal(pageToolNameOf('mcp__other-server__page_read'), null);
    assert.equal(pageToolNameOf('homepage_read'), null);
    assert.equal(pageToolNameOf(undefined), null);
    assert.deepEqual(['page_list', 'mcp__aegis-sessions__page_read', 'page_create', 'mcp__aegis-sessions__page_update', 'page_comments', 'page_reply', 'Bash'].map(isPageReadTool), [true, true, false, false, true, false, false]);
    // The rest are writes, asked about before they run; a tool that is no page tool is neither.
    assert.deepEqual(['page_list', 'mcp__aegis-sessions__page_read', 'page_create', 'mcp__aegis-sessions__page_update', 'page_comments', 'page_reply', 'Bash'].map(isPageWriteTool), [false, false, true, true, false, true, false]);
    assert.deepEqual(['mcp__aegis-sessions__page_update', 'page_create', 'page_reply', 'page_read', 'Bash'].map(pageWriteAction), ['wants to change a page', 'wants to create a page', 'wants to reply to a comment', null, null]);
    assert.deepEqual(['mcp__aegis-sessions__page_update', 'page_create', 'page_reply', 'page_read'].map(pageWriteScope), ['Every change to a page, in this task', 'Every new page, in this task', 'Every reply to a comment, in this task', null]);
  }],
  ['dock: the agent of a conversation that floats over a page is told which page, with every message', () => {
    const { store, make } = setup();
    const page = make('Aegis "Pages" spec', 'text');
    assert.equal(pageContextText('draft-1', store), '', 'a conversation on no page is told nothing');
    setPageFocus('draft-1', page.id);
    const told = pageContextText('draft-1', store);
    assert.match(told, /^\n\n<page_context>\nOpen: page "Aegis \\"Pages\\" spec" \(pageId pg_000000000001, revision 1, aegis:\/\/pages\/pg_000000000001\)/);
    assert.match(told, /"this page", "the page", "the document" and "here" mean it\./);
    assert.match(told, /page_read before you answer about it or change it with page_update\.\n<\/page_context>$/);
    // The revision is the page's as it stands when the message is sent.
    store.update(page.id, { content: 'more' });
    assert.match(pageContextText('draft-1', store), /revision 2,/);
    // The draft is sent and lives on under another id.
    movePageFocus('draft-1', 'session-1');
    assert.equal(pageContextText('draft-1', store), '');
    assert.match(pageContextText('session-1', store), /pageId pg_000000000001/);
    movePageFocus('nobody', 'session-2');
    assert.equal(pageContextText('session-2', store), '');
    // Not a page id, a page that is gone, and a conversation that left its page.
    setPageFocus('session-3', '../etc');
    assert.equal(pageContextText('session-3', store), '');
    store.remove(page.id);
    assert.equal(pageContextText('session-1', store), '');
    setPageFocus('session-1', null);
    forgetPageFocus('session-1');
    assert.equal(pageContextText(null, store), '');
  }],
  ['comments: a conversation sent a comment on a page changes it and replies there without asking, and nothing else', () => {
    const page = 'pg_0000000000c1';
    const other = 'pg_0000000000c2';
    const update = (pageId: string) => ({ pageId, expectedRevision: 1, edits: [{ find: 'a', replace: 'b' }] });
    assert.equal(isGrantedCommentWrite('draft-c', 'mcp__aegis-sessions__page_update', update(page)), false, 'before any comment, a change asks');
    grantCommentWrites('draft-c', page);
    grantCommentWrites('draft-c', 'not-a-page');
    // The draft is sent and lives on under another id: what it was granted goes with it.
    moveCommentGrants('draft-c', 'session-c');
    assert.equal(isGrantedCommentWrite('draft-c', 'page_update', update(page)), false);
    assert.equal(isGrantedCommentWrite('session-c', 'mcp__aegis-sessions__page_update', update(page)), true, 'a change to that page');
    assert.equal(isGrantedCommentWrite('session-c', 'mcp_aegis-design_page_reply', { pageId: page, commentId: 'cm_000000000001', text: 'Done.' }), true, 'a reply on it');
    // Agents that ask with a card of their own: the tool and its arguments are in it.
    assert.equal(isGrantedCommentWrite('session-c', 'Reply to page comment', { kind: 'acp-permission', toolName: 'page_reply', toolCall: { rawInput: { pageId: page, commentId: 'cm_000000000001', text: 'x' } } }), true);
    assert.equal(isGrantedCommentWrite('session-c', 'mcp__aegis-sessions__page_update', { kind: 'acp-permission', toolCall: { rawInput: update(other) } }), false);
    // Another page, a new page, another conversation, another tool: they still ask.
    assert.equal(isGrantedCommentWrite('session-c', 'page_update', update(other)), false, 'another page');
    assert.equal(isGrantedCommentWrite('session-c', 'page_create', { title: 'New', pageId: page }), false, 'a new page');
    assert.equal(isGrantedCommentWrite('session-d', 'page_update', update(page)), false, 'another conversation');
    assert.equal(isGrantedCommentWrite('session-c', 'Bash', { pageId: page, command: 'rm -rf /' }), false, 'no page tool');
    assert.equal(isGrantedCommentWrite('session-c', 'aegis-other_page_update', update(page)), true, 'a page tool from any of the app\'s own servers');
    assert.equal(isGrantedCommentWrite('session-c', 'evil_page_update', update(page)), false, 'a look-alike from another server');
    assert.equal(isGrantedCommentWrite(null, 'page_update', update(page)), false);
    // Forgotten with the conversation.
    forgetPageFocus('session-c');
    assert.equal(isGrantedCommentWrite('session-c', 'page_update', update(page)), false);
  }],
  ['chat: a turn\'s row names each page it made or changed, once, and none it only read or failed on', () => {
    const use = (id: string, name: string, input: Record<string, unknown>) => ({ type: 'tool_use', id, name, input });
    const assistant = (...content: unknown[]) => ({ type: 'assistant', message: { role: 'assistant', content } }) as never;
    const messages = [
      assistant(use('c1', 'mcp__aegis-sessions__page_read', { pageId: 'pg_00000000000a' })),
      assistant(use('c2', 'mcp__aegis-sessions__page_update', { pageId: 'pg_00000000000a', expectedRevision: 1, append: 'x' })),
      assistant(use('c3', 'page_create', { title: 'Notes' }), use('c4', 'page_update', { pageId: 'pg_00000000000b', expectedRevision: 1, content: 'x' })),
      assistant(use('c5', 'page_update', { pageId: 'pg_00000000000a', expectedRevision: 2, append: 'y' })),
      assistant(use('c6', 'page_update', { pageId: 'pg_00000000000c', expectedRevision: 1, append: 'z' })),
      assistant(use('c7', 'mcp__other__page_update', { pageId: 'pg_00000000000d', expectedRevision: 1, append: 'z' })),
      { type: 'user_prompt', prompt: 'page_update pg_00000000000e' } as never,
    ];
    const result = (content: unknown, is_error = false) => ({ type: 'tool_result', tool_use_id: '', content, is_error }) as never;
    const results = new Map([
      ['c1', result('Page "A" (pageId pg_00000000000a, revision 1).')],
      ['c2', result('Saved "A" (pageId pg_00000000000a, revision 2).')],
      ['c3', result([{ type: 'text', text: 'Created "Notes" (pageId pg_0000000000ff, revision 1). Link: [Notes](aegis://pages/pg_0000000000ff)' }])],
      ['c4', result('Saved "B" (pageId pg_00000000000b, revision 2).')],
      ['c5', result('Saved "A" (pageId pg_00000000000a, revision 3).')],
      ['c6', result('REVISION_CONFLICT: the page changed since you read it.', true)],
      ['c7', result('Saved.')],
    ]);
    assert.deepEqual(pageChangesInMessages(messages, results), [
      { pageId: 'pg_0000000000ff', created: true },
      { pageId: 'pg_00000000000b', created: false },
      { pageId: 'pg_00000000000a', created: false },
    ]);
    assert.deepEqual(pageChangesInMessages(messages, new Map()), [], 'a call still running has made nothing yet');
  }],
  ['chat: trace rows say what a page tool did, by the page\'s title', () => {
    setPageTitleSource((pageId) => (pageId === 'pg_00000000000a' ? 'Aegis Pages' : undefined));
    assert.deepEqual(pageToolDisplay('mcp__aegis-sessions__page_read', { pageId: 'pg_00000000000a' }, 'success'), { verb: 'Read', target: 'Aegis Pages' });
    assert.deepEqual(pageToolDisplay('page_read', { pageId: 'pg_00000000000b' }, 'pending'), { verb: 'Reading', target: 'a page' });
    assert.deepEqual(pageToolDisplay('page_update', { pageId: 'pg_00000000000a' }, 'success'), { verb: 'Edited', target: 'Aegis Pages' });
    assert.deepEqual(pageToolDisplay('page_create', { title: ' Notes ' }, 'pending'), { verb: 'Creating page', target: 'Notes' });
    assert.deepEqual(pageToolDisplay('page_list', {}, 'success'), { verb: 'Listed', target: 'pages' });
    assert.deepEqual(pageToolDisplay('page_list', { query: 'block protocol' }, 'success'), { verb: 'Searched pages for', target: 'block protocol' });
    assert.deepEqual(pageToolDisplay('page_comments', { pageId: 'pg_00000000000a' }, 'success'), { verb: 'Read comments on', target: 'Aegis Pages' });
    assert.deepEqual(pageToolDisplay('page_reply', { pageId: 'pg_00000000000a' }, 'pending'), { verb: 'Replying to a comment on', target: 'Aegis Pages' });
    assert.equal(pageToolDisplay('Bash', { command: 'page_read' }, 'success'), null);
    setPageTitleSource(() => undefined);
  }],
  ['composer: picking a page in the @ menu puts a link to it in place of what was typed', () => {
    const prompt = 'Compare with @Aeg and report';
    const mention = getProjectFileMentionState(prompt, 'Compare with @Aeg'.length)!;
    assert.deepEqual([mention.query, prompt.slice(mention.start, mention.end)], ['Aeg', '@Aeg']);
    const picked = insertProjectFileMention(prompt, mention, { relativePath: 'Aegis Pages', page: { id: 'pg_00000000000a', title: 'Aegis Pages' } });
    assert.equal(picked.prompt, 'Compare with [Aegis Pages](aegis://pages/pg_00000000000a)  and report');
    assert.equal(picked.prompt.slice(0, picked.cursorIndex), 'Compare with [Aegis Pages](aegis://pages/pg_00000000000a) ');
    // Brackets in a title would end the label early.
    const odd = insertProjectFileMention('@x', getProjectFileMentionState('@x', 2)!, { relativePath: 'x', page: { id: 'pg_00000000000a', title: 'Plan [draft]' } });
    assert.equal(odd.prompt, '[Plan draft](aegis://pages/pg_00000000000a) ');
    assert.equal(parsePageLink(/\((aegis:[^)]+)\)/.exec(odd.prompt)![1]), 'pg_00000000000a');
    // A file still goes in as a path.
    assert.equal(insertProjectFileMention('@src', getProjectFileMentionState('@src', 4)!, { relativePath: 'src/app.ts' }).prompt, '@src/app.ts ');
  }],
  ['words: titles, ids, links and counts', () => {
    assert.equal(pageTitleOf('  A\n B  '), 'A B');
    assert.equal(pageTitleOf(''), UNTITLED_PAGE);
    assert.equal(pageTitleOf(42), UNTITLED_PAGE);
    assert.equal(pageTitleOf('x'.repeat(500)).length, PAGE_LIMITS.title);
    assert.equal(isPageId('pg_0123456789ab'), true);
    assert.equal(isPageId('pg_0123456789AB'), false);
    assert.equal(isPageId('pg_123'), false);
    assert.equal(createPageLink('pg_0123456789ab'), 'aegis://pages/pg_0123456789ab');
    assert.throws(() => createPageLink('../x'));
    assert.equal(parsePageLink('aegis://pages/pg_0123456789ab'), 'pg_0123456789ab');
    assert.equal(parsePageLink('aegis://pages/pg_0123456789ab/extra'), null);
    assert.equal(parsePageLink('aegis://pages/pg_0123456789ab?x=1'), null);
    assert.equal(parsePageLink('aegis://sessions/pg_0123456789ab'), null);
    assert.equal(countPageWords('Hello, world — it\'s 2026.'), 4);
    assert.equal(countPageWords('文档 editor 测试'), 5);
    assert.equal(countPageWords(''), 0);
  }],
];

async function main() {
  let failed = 0;
  for (const [name, run] of tests) {
    try {
      await run();
      console.log(`ok - ${name}`);
    } catch (error) {
      failed++;
      console.error(`not ok - ${name}\n`, error);
    }
  }
  if (failed) {
    console.error(`${failed} of ${tests.length} failed`);
    process.exit(1);
  }
  console.log(`all ${tests.length} passed`);
}

void main();
