// The style a conversation's design composer is on: saved per conversation
// across restarts, recorded on each message as it was sent, the same for the
// turn's context and tools (a queued message keeps its own), cleared for
// good when the user clears it, and one coherent guide when a design's
// boards load another system than the one asked for.
const { app } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-design-style-choice-'));
app.setPath('userData', path.join(temp, 'profile'));
app.on('window-all-closed', () => {});
const dist = path.join(__dirname, '../../dist-electron');
const project = path.join(temp, 'project');
fs.mkdirSync(project, { recursive: true });

/** The design modules as a fresh process has them: nothing in memory, the same database. */
function start() {
  for (const key of Object.keys(require.cache)) if (key.startsWith(path.join(dist, 'electron', 'design'))) delete require.cache[key];
  const styles = require(`${dist}/electron/design/styles.js`);
  styles.setDesignProjectRoot(() => project);
  return {
    ...styles,
    ...require(`${dist}/electron/design/focus.js`),
    ...require(`${dist}/electron/design/system-guide.js`),
    ...require(`${dist}/electron/design/service.js`),
  };
}

app.whenReady().then(async () => {
  let code = 0;
  let m = start();
  const restart = () => {
    m.getDesignRepository().close();
    m = start();
  };
  const styleLine = (sessionId, selection) => m.designContextText(sessionId, selection).split('\n').find((l) => l.startsWith('Style guide:')) ?? null;
  const page = (title, extra = '') => `<main style="padding:48px;${extra}"><h1>${title}</h1></main>`;
  try {
    const warm = m.builtinDesignStyles().find((s) => s.id === 'warm-paper');
    const lavender = m.builtinDesignStyles().find((s) => s.id === 'lavender-haze');
    assert(warm && lavender);

    // Nothing picked, no design: no record, no context, and an ordinary message stays unrecorded.
    assert.deepEqual(m.designComposerState('a'), { variants: 1 });
    assert.equal(m.beginDesignTurn('a', undefined), undefined);
    assert.equal(m.designContextText('a'), '');

    // First pick: the composer shows it, the message records it, the agent is told, and it holds for the next message.
    m.setDesignComposerPrefs('a', { styleId: 'warm-paper', variants: 2 });
    assert.deepEqual(m.designComposerState('a'), { styleId: 'warm-paper', styleName: 'Warm Paper', variants: 2 });
    for (let i = 0; i < 2; i++) {
      assert.deepEqual(m.beginDesignTurn('a', { id: 'warm-paper', name: 'Warm Paper' }), { id: 'warm-paper', name: 'Warm Paper' });
      assert.equal(styleLine('a'), 'Style guide: "Warm Paper". Read it with design_guide before drawing.');
    }
    assert.deepEqual(JSON.parse(m.designEmbeddedResource('a').text).composerChoices, { style: 'Warm Paper', variants: 2 });
    // A message from elsewhere (no snapshot) goes by the saved choice.
    assert.deepEqual(m.beginDesignTurn('a', undefined), { id: 'warm-paper', name: 'Warm Paper' });
    // A style that no longer exists is recorded as none rather than by a name nobody can look up.
    assert.deepEqual(m.beginDesignTurn('a', { id: 'gone-style', name: 'Gone' }), { id: null });
    assert.equal(styleLine('a'), null);

    // The design it draws loads that style, with one board.
    m.beginDesignTurn('a', { id: 'warm-paper' });
    const repo = () => m.getDesignRepository();
    let atlas = repo().create('a', 'Atlas', '', 'c1', undefined, undefined, { system: m.effectiveDesignStyle('a')?.id ?? null });
    assert.equal(atlas.system, 'warm-paper');
    atlas = repo().update('a', { documentId: atlas.id, operationId: 'u1', operations: [{ type: 'add', name: 'Home', width: 1200, height: 760, html: page('Notes that think along with you.') }] });
    const home = atlas.boards[0];

    // Restart: the choice is still there, and so is the written guide for follow-ups.
    restart();
    assert.deepEqual(m.getDesignComposerPrefs('a'), { styleId: 'warm-paper', variants: 2 });
    assert.deepEqual(m.designComposerState('a', atlas.id), { styleId: 'warm-paper', styleName: 'Warm Paper', variants: 2 });
    assert.equal(m.getDesignTurnStyle('a'), undefined, 'no turn survives a restart');
    let guide = m.designGuideStyle('a', atlas.id);
    assert.equal(guide.name, 'Warm Paper');
    assert.match(guide.text, /^# Warm Paper\n[\s\S]*\n## Layout\n[\s\S]*\n## Components and states\n[\s\S]*\n## Loaded on every board: Warm Paper\n/);
    assert.deepEqual(m.beginDesignTurn('a', undefined), { id: 'warm-paper', name: 'Warm Paper' });
    assert.equal(styleLine('a'), 'Style guide: "Warm Paper". Read it with design_guide before drawing.');

    // Queued behind a turn: the composer has moved on to Lavender Haze, the queued message still goes as Warm Paper,
    // for its record, its context and what the tools hand out.
    m.setDesignComposerPrefs('a', { styleId: 'lavender-haze', variants: 2 });
    assert.equal(m.designComposerState('a', atlas.id).styleName, 'Lavender Haze');
    assert.deepEqual(m.beginDesignTurn('a', { id: 'warm-paper', name: 'Warm Paper' }), { id: 'warm-paper', name: 'Warm Paper' });
    assert.equal(styleLine('a'), 'Style guide: "Warm Paper". Read it with design_guide before drawing.');
    assert.equal(m.designGuideStyle('a', atlas.id).name, 'Warm Paper');
    assert.equal(m.effectiveDesignStyle('a').id, 'warm-paper', 'a design created in this turn would load Warm Paper');
    assert.equal(m.designComposerState('a', atlas.id).styleName, 'Lavender Haze', 'the composer keeps what the user picked meanwhile');

    // Switched: the next message goes as Lavender Haze. The design keeps loading Warm Paper and its board is untouched,
    // and the agent gets one guide, not two side by side.
    assert.deepEqual(m.beginDesignTurn('a', { id: 'lavender-haze', name: 'Lavender Haze' }), { id: 'lavender-haze', name: 'Lavender Haze' });
    assert.equal(styleLine('a'), 'Style guide: "Lavender Haze". Read it with design_guide before drawing.', 'no design is open: nothing is said about what one loads');
    m.setDesignFocus('a', { documentId: atlas.id });
    assert.equal(styleLine('a'), 'Style guide: "Lavender Haze" (this design\'s boards load "Warm Paper"). Read it with design_guide before drawing.');
    guide = m.designGuideStyle('a', atlas.id);
    assert.equal(guide.name, 'Lavender Haze');
    assert.match(guide.text, /^# Lavender Haze\n/);
    assert.match(guide.text, /\n## This design's boards load Warm Paper, not Lavender Haze\nIts 1 board /);
    assert.match(guide.text, /- Leave the boards already drawn as they are, unless the user asks to restyle them\./);
    assert.match(guide.text, new RegExp(`design_update with \\{type: "system", system: "lavender-haze", expectedRevision: ${atlas.revision}\\}`));
    assert(guide.text.includes(`--background:${lavender.palette.background};`), "Lavender Haze's token rule, for a board's own style");
    assert.match(guide.text, /Lavender Haze's own screens/);
    assert.doesNotMatch(guide.text, /# Warm Paper\n|## Loaded on every board|Warm Paper's own screens/, "none of Warm Paper's guide, tokens or stylesheet");
    assert(!guide.text.includes(`--background:${warm.palette.background};`) && !guide.text.includes(`--background: ${warm.palette.background};`));
    // Its reference pages follow the style asked for, and say how they read as that style here.
    const example = m.designResources('a', atlas.id, 'template', 'example-web');
    assert.match(example, /^# Lavender Haze example: [\s\S]*This design's boards load Warm Paper: begin the board's own <style> with Lavender Haze's token rule/);
    // A board drawn that way gets Lavender Haze's fonts registered, in a design that loads Warm Paper.
    const lavenderFont = lavender.fonts.map((f) => f.family).find((f) => !warm.fonts.some((w) => w.family === f));
    if (lavenderFont) {
      const second = repo().update('a', { documentId: atlas.id, operationId: 'u2', operations: [{ type: 'add', name: 'Pricing', width: 1200, height: 760, html: page('Pricing', `font-family:'${lavenderFont}'`) }] });
      assert(m.packForDesign(second).fonts.includes(lavenderFont), `${lavenderFont} is registered for the board that names it`);
    }
    const after = repo().read('a', atlas.id);
    assert.equal(after.system, 'warm-paper', 'switching the style for new work leaves the design as it loads');
    const sameHome = after.boards.find((b) => b.id === home.id);
    assert.equal(sameHome.html, home.html);
    assert.equal(sameHome.contentRevision, home.contentRevision);
    // A design with no boards yet has nothing to protect: it is switched before the first one.
    const empty = repo().create('a', 'Empty', '', 'c2', undefined, undefined, { system: 'warm-paper' });
    assert.match(m.designGuideStyle('a', empty.id).text, new RegExp(`\\n## This design still loads Warm Paper\\nIt has no boards yet[\\s\\S]*switch it to Lavender Haze: design_update with \\{type: "system", system: "lavender-haze", expectedRevision: ${empty.revision}\\}`));

    // Cleared: saved as the user's choice. Nothing comes back, not the design's own style, not after a restart.
    m.setDesignComposerPrefs('a', { styleId: null, variants: 2 });
    assert.deepEqual(m.getDesignComposerPrefs('a'), { noStyle: true, variants: 2 });
    assert.deepEqual(m.designComposerState('a', atlas.id), { noStyle: true, variants: 2 });
    assert.deepEqual(m.beginDesignTurn('a', { id: null }), { id: null });
    assert.equal(styleLine('a'), null);
    assert.doesNotMatch(m.designContextText('a'), /Warm Paper|Lavender Haze/);
    assert.equal(m.effectiveDesignStyle('a', atlas.id), null);
    restart();
    assert.deepEqual(m.designComposerState('a', atlas.id), { noStyle: true, variants: 2 });
    assert.deepEqual(m.beginDesignTurn('a', undefined), { id: null }, 'a message from elsewhere is recorded as sent with no style');
    assert.equal(styleLine('a'), null);
    // What the boards load is still a fact design_guide reports; it is not named as the style to follow.
    guide = m.designGuideStyle('a', atlas.id);
    assert.match(guide.text, /^## Loaded on every board: Warm Paper\n/);

    // Another conversation on the same design has made no choice: the design's own style stands in, as inherited.
    // Its picks are its own; each conversation keeps its choice.
    assert.deepEqual(m.designComposerState('b', atlas.id), { styleId: 'warm-paper', styleName: 'Warm Paper', inherited: true, variants: 1 });
    assert.deepEqual(m.getDesignComposerPrefs('b'), {}, 'inheriting saves nothing');
    repo().join('b', atlas.id);
    assert.deepEqual(m.beginDesignTurn('b', undefined), { id: 'warm-paper', name: 'Warm Paper' });
    m.setDesignFocus('b', { documentId: atlas.id });
    assert.equal(styleLine('b'), 'Style guide: "Warm Paper". Read it with design_guide before drawing.');
    assert.match(m.designGuideStyle('b', atlas.id).text, /^# Warm Paper\n[\s\S]*\n## Layout\n/, 'the written guide is there without anyone picking again');
    // Variations alone are not a style pick: the style keeps following the design.
    m.setDesignComposerPrefs('b', { variants: 3 });
    assert.deepEqual(m.designComposerState('b', atlas.id), { styleId: 'warm-paper', styleName: 'Warm Paper', inherited: true, variants: 3 });
    m.setDesignComposerPrefs('c', { styleId: 'mint-fresh' });
    assert.equal(m.designComposerState('c', atlas.id).styleName, 'Mint Fresh');
    assert.equal(m.designComposerState('c', atlas.id).inherited, undefined);
    assert.deepEqual(m.designComposerState('a', atlas.id), { noStyle: true, variants: 2 });
    assert.equal(m.designComposerState('b', atlas.id).styleId, 'warm-paper');
    // The design moves to another system as a whole: the conversation that inherits follows, the others keep theirs.
    const moved = repo().read('b', atlas.id);
    repo().update('b', { documentId: atlas.id, operationId: 'sys', operations: [{ type: 'system', system: 'lavender-haze', expectedRevision: moved.revision }] });
    assert.deepEqual(m.designComposerState('b', atlas.id), { styleId: 'lavender-haze', styleName: 'Lavender Haze', inherited: true, variants: 3 });
    assert.deepEqual(m.designComposerState('a', atlas.id), { noStyle: true, variants: 2 });
    assert.equal(m.designComposerState('c', atlas.id).styleId, 'mint-fresh');
    restart();
    assert.deepEqual(m.designComposerState('b', atlas.id), { styleId: 'lavender-haze', styleName: 'Lavender Haze', inherited: true, variants: 3 });
    assert.equal(m.designComposerState('c', atlas.id).styleId, 'mint-fresh');
    assert.deepEqual(m.designComposerState('a', atlas.id), { noStyle: true, variants: 2 });
    // A design that loads nothing by choice gives nothing to inherit.
    const bare = repo().create('d', 'Bare', '', 'c3', undefined, undefined, { system: 'none' });
    assert.deepEqual(m.designComposerState('d', bare.id), { variants: 1 });

    // A draft's choice follows it when it becomes a conversation, and a deleted conversation's choice goes.
    m.setDesignComposerPrefs('draft-1', { styleId: 'terracotta', variants: 3 });
    m.beginDesignTurn('draft-1', { id: 'terracotta' });
    m.moveSessionDesigns('draft-1', 'real-1');
    assert.deepEqual(m.getDesignComposerPrefs('real-1'), { styleId: 'terracotta', variants: 3 });
    assert.deepEqual(m.getDesignComposerPrefs('draft-1'), {});
    assert.equal(m.effectiveDesignStyle('real-1').id, 'terracotta', 'the turn the draft started with moves too');
    restart();
    assert.deepEqual(m.getDesignComposerPrefs('real-1'), { styleId: 'terracotta', variants: 3 });
    assert.deepEqual(m.getDesignComposerPrefs('draft-1'), {});
    m.deleteSessionDesigns('real-1');
    assert.deepEqual(m.getDesignComposerPrefs('real-1'), {});
    restart();
    assert.deepEqual(m.getDesignComposerPrefs('real-1'), {});

    console.log('Design style choice: first pick, repeat, restart, queued turn, switch (one guide, boards kept), clear for good, inheritance, isolation, draft and delete passed.');
  } catch (error) {
    console.error(error);
    code = 1;
  } finally {
    try {
      m.getDesignRepository().close();
    } catch {}
    fs.rmSync(temp, { recursive: true, force: true });
    app.exit(code);
  }
});
