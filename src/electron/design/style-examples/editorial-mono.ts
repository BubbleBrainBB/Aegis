import type { StyleExamplePair } from "./types";

const entry = (no: string, title: string, stand: string, by: string, page: string) =>
  `<div class="ledger-row"><span class="ledger-mono">${no}</span><h3>${title}</h3><p>${stand}</p><span class="ledger-mono">${by}</span><span class="ledger-mono" style="text-align:right">${page}</span></div>`;

const web = `<style>
.ledger{height:100vh;display:flex;flex-direction:column;padding:0 48px;background:var(--background);color:var(--text);font:15px/1.55 var(--font-body)}
.ledger-mono{font:12px/1.4 var(--font-mono);letter-spacing:.08em;text-transform:uppercase}
.ledger-mast{display:flex;align-items:center;gap:28px;height:68px;border-bottom:2px solid var(--text)}
.ledger-brand{font:400 30px/1 var(--font-display)}
.ledger-mast nav{display:flex;gap:24px;margin-left:auto}
.ledger-mast .is-current{background:var(--text);color:var(--background);padding:4px 6px}
.ledger-button{height:36px;padding:0 14px;border:1px solid var(--text);border-radius:0;background:var(--text);color:var(--background)}
.ledger-lead{display:grid;grid-template-columns:3fr 1fr;border-bottom:1px solid var(--text)}
.ledger h1{margin:0;padding:36px 32px 40px 0;font:400 108px/.94 var(--font-display);letter-spacing:-.02em}
.ledger-facts{display:flex;flex-direction:column;gap:14px;padding:40px 0 0 24px;border-left:1px solid var(--line)}
.ledger-facts b{display:block;font:400 28px/1.1 var(--font-display);letter-spacing:0;text-transform:none}
.ledger-facts a{margin-top:auto;padding-bottom:24px;font:15px/1 var(--font-body);text-decoration:underline;text-underline-offset:4px}
.ledger-row,.ledger-head{display:grid;grid-template-columns:56px 3.2fr 4fr 1.6fr 64px;align-items:center;column-gap:24px;height:56px;border-bottom:1px solid var(--line)}
.ledger-head{height:36px;color:var(--muted)}
.ledger-row h3{margin:0;font:400 28px/1.1 var(--font-display);white-space:nowrap}
.ledger-row p{margin:0;font-size:14px;line-height:1.4;color:var(--muted)}
</style>
<div class="ledger" data-aegis-layer-name="Issue index">
  <header class="ledger-mast" data-aegis-layer-name="Masthead"><span class="ledger-brand">The Ledger</span><span class="ledger-mono">Issue 31 — Winter 2026</span><nav class="ledger-mono"><span class="is-current">Index</span><span>Essays</span><span>Interviews</span><span>Archive</span></nav><button class="ds-button ledger-button ledger-mono">Subscribe</button></header>
  <section class="ledger-lead">
    <h1>Work that takes <i>longer</i> than it should</h1>
    <div class="ledger-facts ledger-mono"><span>In this issue<b>9 pieces</b></span><span>Length<b>212 pages</b></span><span>Printed in<b>Porto</b></span><a>Read the editor's letter →</a></div>
  </section>
  <section data-aegis-layer-name="Index">
    <div class="ledger-head ledger-mono"><span>No.</span><span>Title</span><span>About</span><span>By</span><span style="text-align:right">Page</span></div>
    ${entry("01", "The cabinetmaker's ledger", "Forty years of jobs, priced by hand in one notebook.", "K. Okafor", "P. 014")}
    ${entry("02", "A bridge, slowly", "Why the Arrábida crossing took eleven winters.", "M. Teixeira", "P. 038")}
    ${entry("03", "Proof", "A baker on the hours nobody sees.", "S. Lindqvist", "P. 067")}
    ${entry("04", "Second drafts of a city", "Lisbon's street names, revised since 1755.", "R. Amaral", "P. 091")}
    ${entry("05", "The long exposure", "Interview with a photographer who shoots once a year.", "J. Whitcombe", "P. 120")}
  </section>
</div>`;

const item = (no: string, title: string, by: string, page: string) =>
  `<div class="ledger-row"><span class="ledger-mono">${no}</span><div><h3>${title}</h3><span class="ledger-mono">${by}</span></div><span class="ledger-mono">${page}</span></div>`;

const mobile = `<style>
.ledger{height:100vh;display:flex;flex-direction:column;background:var(--background);color:var(--text);font:16px/1.5 var(--font-body)}
.ledger-mono{font:11px/1.4 var(--font-mono);letter-spacing:.08em;text-transform:uppercase}
.ledger-mast{display:flex;align-items:baseline;justify-content:space-between;margin:0 20px;padding:24px 0 12px;border-bottom:2px solid var(--text)}
.ledger-brand{font:400 26px/1 var(--font-display)}
.ledger h1{margin:22px 20px 0;font:400 52px/.96 var(--font-display);letter-spacing:-.015em}
.ledger-facts{margin:14px 20px 20px;color:var(--muted)}
.ledger-row{display:flex;align-items:center;gap:16px;min-height:72px;margin:0 20px;border-top:1px solid var(--line)}
.ledger-row div{flex:1}
.ledger-row h3{margin:0 0 4px;font:400 24px/1.1 var(--font-display)}
.ledger-row div .ledger-mono{color:var(--muted)}
.ledger-read{margin-top:auto;display:flex;justify-content:space-between;align-items:center;height:56px;padding:0 20px;border:0;border-radius:0;background:var(--text);color:var(--background)}
.ledger-tabs{display:grid;grid-template-columns:repeat(4,1fr);padding:14px 12px 30px;text-align:center}
.ledger-tabs span{padding:6px 0}
.ledger-tabs .is-current{background:var(--text);color:var(--background)}
</style>
<div class="ledger" data-aegis-layer-name="Issue index">
  <header class="ledger-mast"><span class="ledger-brand">The Ledger</span><span class="ledger-mono">No. 31 — Winter 2026</span></header>
  <h1>Work that takes <i>longer</i> than it should</h1>
  <div class="ledger-facts ledger-mono">9 pieces · 212 pages · printed in Porto</div>
  ${item("01", "The cabinetmaker's ledger", "K. Okafor", "014")}
  ${item("02", "A bridge, slowly", "M. Teixeira", "038")}
  ${item("03", "Proof", "S. Lindqvist", "067")}
  ${item("04", "Second drafts of a city", "R. Amaral", "091")}
  ${item("05", "The slow press", "I. Haugen", "118")}
  ${item("06", "Letters to a typesetter", "D. Quist", "146")}
  <button class="ds-button ledger-read ledger-mono" data-aegis-layer-name="Primary action"><span>Read issue 31</span><span>→</span></button>
  <nav class="ledger-tabs ledger-mono" data-aegis-layer-name="Bottom bar"><span class="is-current">Index</span><span>Saved</span><span>Archive</span><span>Account</span></nav>
</div>`;

export const editorialMono: StyleExamplePair = {
  web: { name: "Quarterly journal · index", summary: "A journal's issue index: a masthead line in mono, a 108px serif headline beside a facts column, and numbered rows on a visible grid of rules. No color.", width: 1200, height: 760, html: web },
  mobile: { name: "Quarterly journal · index", summary: "The index on a phone: numbered entries between rules, a square black bar for the action and a bottom bar of mono words.", width: 390, height: 844, html: mobile },
};
