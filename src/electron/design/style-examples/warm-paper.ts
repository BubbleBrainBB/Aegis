import type { StyleExamplePair } from "./types";

const web = `<style>
.paper{height:100vh;display:flex;flex-direction:column;background:var(--background);color:var(--text);font:15px/1.5 var(--font-body)}
.paper-nav{display:flex;align-items:baseline;gap:32px;padding:26px 64px 18px;border-bottom:1px solid var(--line)}
.paper-brand{margin-right:auto;font:500 22px/1 var(--font-display)}
.paper-nav a{color:var(--muted)}
.paper-nav a.is-current{color:var(--text);text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:7px}
.paper-page{flex:1;display:grid;grid-template-columns:680px 240px;gap:72px;padding:52px 64px 0}
.paper-meta{font:13px/1.4 var(--font-body);color:var(--muted)}
.paper h1{margin:12px 0 0;font:400 60px/1.04 var(--font-display);letter-spacing:-.015em}
.paper-stand{margin:20px 0 0;font:italic 400 22px/1.4 var(--font-display);color:var(--muted)}
.paper-body{margin:26px 0 0;font:17px/1.6 var(--font-body)}
.paper-mark{border-bottom:2px solid var(--accent)}
.paper-actions{display:flex;align-items:center;gap:22px;margin-top:32px}
.paper-pill{height:44px;padding:0 22px;border:0;border-radius:999px;background:var(--text);color:var(--background);font:500 15px/1 var(--font-body)}
.paper-link{color:var(--accent);text-decoration:underline;text-underline-offset:3px}
.paper-margin{display:flex;flex-direction:column;gap:30px;padding-top:6px;font:13px/1.5 var(--font-body);color:var(--muted)}
.paper-label{display:block;margin-bottom:10px;font:600 12px/1 var(--font-body);letter-spacing:.06em;text-transform:uppercase;color:var(--text)}
.paper-progress{height:2px;margin-bottom:8px;background:var(--line)}
.paper-progress i{display:block;width:36%;height:100%;background:var(--text)}
.paper-note{display:flex;flex-direction:column;gap:6px;padding:12px 0;border-top:1px solid var(--line)}
.paper-note em{font:italic 400 16px/1.4 var(--font-display);color:var(--text)}
</style>
<div class="paper" data-aegis-layer-name="Essay page">
  <nav class="paper-nav" data-aegis-layer-name="Navigation"><span class="paper-brand">Marginalia</span><a>Library</a><a class="is-current">Reading</a><a>Notes</a><a>Shelves</a></nav>
  <div class="paper-page">
    <article data-aegis-layer-name="Reading column">
      <span class="paper-meta">Essay · 14 minutes · saved from Tideline Review</span>
      <h1>The long way round to a short sentence</h1>
      <p class="paper-stand">On drafting by hand, and why the second page is always better than the first.</p>
      <p class="paper-body">Most first drafts are a search for the subject. You write three paragraphs to find the one that matters, and <span class="paper-mark">the craft is in admitting which two to cut</span>. A notebook makes that easier than a screen does: the crossed-out line stays on the page, and you can see how far you have come.</p>
      <p class="paper-body">So the advice is plain. Write the long version first, by hand, and leave it overnight.</p>
      <div class="paper-actions"><button class="ds-button paper-pill">Continue reading</button><a class="paper-link">Add a note</a></div>
    </article>
    <aside class="paper-margin" data-aegis-layer-name="Margin column">
      <div><span class="paper-label">Progress</span><div class="paper-progress"><i></i></div>Page 5 of 14 · 9 minutes left</div>
      <div><span class="paper-label">Your notes</span>
        <div class="paper-note"><em>“The craft is in admitting which two to cut.”</em><span>Highlighted today, 09:12</span></div>
        <div class="paper-note"><em>“Leave it overnight.”</em><span>Try this with the March letter.</span></div>
      </div>
      <div><span class="paper-label">Filed under</span>Writing, Habits</div>
    </aside>
  </div>
</div>`;

const mobile = `<style>
.paper{height:100vh;display:flex;flex-direction:column;background:var(--background);color:var(--text);font:17px/1.5 var(--font-body)}
.paper-top{padding:28px 24px 0}
.paper-meta{font:13px/1.4 var(--font-body);color:var(--muted)}
.paper h1{margin:6px 0 0;font:400 34px/1.1 var(--font-display);letter-spacing:-.01em}
.paper-now{margin:24px 24px 0;padding:20px 0;border-block:1px solid var(--line);display:flex;flex-direction:column;gap:10px}
.paper-now h2{margin:0;font:500 22px/1.2 var(--font-display)}
.paper-progress{height:2px;background:var(--line)}
.paper-progress i{display:block;width:36%;height:100%;background:var(--text)}
.paper-label{margin:28px 24px 0;font:600 12px/1 var(--font-body);letter-spacing:.06em;text-transform:uppercase}
.paper-row{display:flex;align-items:center;gap:16px;min-height:72px;margin:0 24px;padding:12px 0;border-bottom:1px solid var(--line)}
.paper-row b{display:block;font:500 19px/1.25 var(--font-display)}
.paper-row div{flex:1}
.paper-foot{margin-top:auto;padding:16px 24px 14px}
.paper-pill{width:100%;height:52px;border:0;border-radius:999px;background:var(--text);color:var(--background);font:500 16px/1 var(--font-body)}
.paper-tabs{display:flex;justify-content:space-between;padding:16px 28px 30px;border-top:1px solid var(--line);font:15px/1 var(--font-body);color:var(--muted)}
.paper-tabs .is-current{color:var(--text);text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:7px}
</style>
<div class="paper" data-aegis-layer-name="Reading list">
  <header class="paper-top"><span class="paper-meta">Sunday, 28 June</span><h1>Reading now</h1></header>
  <section class="paper-now" data-aegis-layer-name="Current essay"><h2>The long way round to a short sentence</h2><span class="paper-meta">Essay · page 5 of 14 · 9 minutes left</span><div class="paper-progress"><i></i></div></section>
  <div class="paper-label">Up next</div>
  <div class="paper-row"><div><b>A field guide to quiet streets</b><span class="paper-meta">Mara Ellison · chapter 3</span></div><span class="paper-meta">22 min</span></div>
  <div class="paper-row"><div><b>Letters from a slow kitchen</b><span class="paper-meta">Newsletter · Tuesday</span></div><span class="paper-meta">6 min</span></div>
  <div class="paper-row"><div><b>Why the tide tables still matter</b><span class="paper-meta">Tideline Review · saved in May</span></div><span class="paper-meta">11 min</span></div>
  <div class="paper-row"><div><b>Notes on a borrowed typewriter</b><span class="paper-meta">Tess Okonjo · essay</span></div><span class="paper-meta">17 min</span></div>
  <div class="paper-foot"><button class="ds-button paper-pill">Continue reading</button></div>
  <nav class="paper-tabs" data-aegis-layer-name="Tab bar"><span>Library</span><span class="is-current">Reading</span><span>Notes</span><span>Shelves</span></nav>
</div>`;

export const warmPaper: StyleExamplePair = {
  web: { name: "Reading app · essay", summary: "A reading app's essay page: text links for navigation, a 680px reading column and a margin column of notes.", width: 1200, height: 760, html: web },
  mobile: { name: "Reading app · list", summary: "The same app on a phone: the current essay, a hairline list, an ink pill and a tab bar of words.", width: 390, height: 844, html: mobile },
};
