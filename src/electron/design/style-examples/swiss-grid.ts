import type { StyleExamplePair } from "./types";

const dep = (line: string, to: string, platform: string, due: string, status: string, late = false) =>
  `<div class="linie-row${late ? " is-late" : ""}"><b>${line}</b><span>${to}</span><span class="linie-mono">${platform}</span><span class="linie-mono">${due}</span><span class="linie-mono linie-status"><i></i>${status}</span></div>`;

const web = `<style>
.linie{height:100vh;display:flex;flex-direction:column;padding:0 48px;background:var(--background);color:var(--text);font:14px/1.45 var(--font-body)}
.linie-mono{font:12px/1.3 var(--font-mono);font-variant-numeric:tabular-nums}
.linie-top{display:flex;align-items:center;gap:32px;height:64px;border-bottom:3px solid var(--text);font-weight:700}
.linie-brand{margin-right:auto;font:800 24px/1 var(--font-display);letter-spacing:-.03em}
.linie-top span{padding:22px 0 19px;font-weight:400}
.linie-top .is-current{font-weight:700;box-shadow:inset 0 -3px 0 var(--text)}
.linie-grid{flex:1;display:grid;grid-template-columns:repeat(12,1fr);column-gap:24px;padding-top:40px}
.linie-next{grid-column:span 4;display:flex;flex-direction:column}
.linie-label{font:12px/1 var(--font-mono);letter-spacing:.06em;text-transform:uppercase}
.linie-figure{display:flex;align-items:baseline;gap:12px;margin:0 0 0 -6px;font:800 200px/normal var(--font-display);letter-spacing:-.05em;font-variant-numeric:tabular-nums}
.linie-figure small{font:700 28px/1 var(--font-display);letter-spacing:-.01em}
.linie-next h1{margin:0 0 6px;font:700 28px/1.1 var(--font-display);letter-spacing:-.02em}
.linie-button{align-self:flex-start;height:44px;margin-top:24px;padding:0 20px;border:0;border-radius:var(--radius-control);background:var(--text);color:var(--background);font:700 14px/1 var(--font-body)}
.linie-alert{margin-top:auto;margin-bottom:40px;padding-top:14px;border-top:3px solid var(--accent);color:var(--accent);font-weight:700}
.linie-alert span{display:block;font-weight:400;color:var(--text)}
.linie-table{grid-column:span 8}
.linie-row,.linie-head{display:grid;grid-template-columns:72px 1fr 88px 72px 112px;align-items:center;column-gap:24px;height:48px;border-bottom:1px solid var(--line)}
.linie-head{height:36px;border-top:3px solid var(--text);border-bottom-color:var(--text);text-transform:uppercase;letter-spacing:.06em}
.linie-row b{font:700 22px/1 var(--font-display);letter-spacing:-.02em}
.linie-row span:nth-child(2){font-size:15px}
.linie-status{display:flex;align-items:center;gap:8px;text-transform:uppercase}
.linie-status i{width:8px;height:8px;background:var(--text)}
.linie-row.is-late .linie-status{color:var(--accent);font-weight:700}
.linie-row.is-late .linie-status i{background:var(--accent)}
</style>
<div class="linie" data-aegis-layer-name="Departures">
  <header class="linie-top" data-aegis-layer-name="Top line"><span class="linie-brand">LINIE</span><span class="is-current">Departures</span><span>Lines</span><span>Tickets</span><span>Alerts</span></header>
  <div class="linie-grid">
    <section class="linie-next" data-aegis-layer-name="Next departure">
      <span class="linie-label">Paradeplatz · next tram</span>
      <div class="linie-figure">03<small>min</small></div>
      <h1>Line 4 to Tiefenbrunnen</h1>
      <span>Platform C · every 7 minutes until 20:00</span>
      <button class="ds-button linie-button">Set an alert</button>
      <div class="linie-alert">Line 11 is running 6 minutes late<span>Signal fault at Bellevue since 08:12.</span></div>
    </section>
    <section class="linie-table" data-aegis-layer-name="Timetable">
      <div class="linie-head linie-mono"><span>Line</span><span>Destination</span><span>Platform</span><span>Due</span><span>Status</span></div>
      ${dep("4", "Tiefenbrunnen", "C", "08:21", "On time")}
      ${dep("13", "Albisgütli", "A", "08:23", "On time")}
      ${dep("11", "Rehalp", "B", "08:24", "+6 min", true)}
      ${dep("8", "Hardturm", "D", "08:26", "On time")}
      ${dep("2", "Schlieren Geissweid", "A", "08:27", "On time")}
      ${dep("4", "Tiefenbrunnen", "C", "08:28", "On time")}
      ${dep("9", "Hirzenbach", "B", "08:31", "On time")}
      ${dep("13", "Frankental", "D", "08:33", "On time")}
      ${dep("6", "Zoo", "A", "08:36", "On time")}
    </section>
  </div>
</div>`;

const stop = (line: string, to: string, due: string, late = "") =>
  `<div class="linie-row${late ? " is-late" : ""}"><b>${line}</b><span>${to}${late ? `<em>${late}</em>` : ""}</span><small>${due}</small></div>`;

const mobile = `<style>
.linie{height:100vh;display:flex;flex-direction:column;background:var(--background);color:var(--text);font:15px/1.4 var(--font-body)}
.linie-label{margin:28px 20px 0;font:12px/1 var(--font-mono);letter-spacing:.06em;text-transform:uppercase}
.linie-figure{display:flex;align-items:baseline;gap:10px;margin:0 20px 0 14px;font:800 148px/normal var(--font-display);letter-spacing:-.05em;font-variant-numeric:tabular-nums}
.linie-figure small{font:700 24px/1 var(--font-display);letter-spacing:-.01em}
.linie h1{margin:0 20px 4px;font:700 24px/1.1 var(--font-display);letter-spacing:-.02em}
.linie-note{margin:0 20px}
.linie-button{height:48px;margin:20px 20px 28px;border:0;border-radius:var(--radius-control);background:var(--text);color:var(--background);font:700 15px/1 var(--font-body)}
.linie-row{display:flex;align-items:center;gap:16px;min-height:56px;margin:0 20px;border-bottom:1px solid var(--line)}
.linie-row:first-of-type{border-top:3px solid var(--text)}
.linie-row b{width:40px;font:700 24px/1 var(--font-display);letter-spacing:-.02em}
.linie-row span{flex:1}
.linie-row em{display:block;font:700 12px/1.3 var(--font-mono);color:var(--accent)}
.linie-row small{font:13px/1 var(--font-mono);font-variant-numeric:tabular-nums}
.linie-tabs{margin-top:auto;display:flex;justify-content:space-between;padding:0 20px 28px;border-top:1px solid var(--line);font-size:13px}
.linie-tabs span{padding:14px 0}
.linie-tabs .is-current{font-weight:700;box-shadow:inset 0 3px 0 var(--text)}
</style>
<div class="linie" data-aegis-layer-name="Departures">
  <span class="linie-label">Paradeplatz · next tram</span>
  <div class="linie-figure">03<small>min</small></div>
  <h1>Line 4 to Tiefenbrunnen</h1>
  <span class="linie-note">Platform C · every 7 minutes</span>
  <button class="ds-button linie-button">Set an alert</button>
  ${stop("13", "Albisgütli", "08:23")}
  ${stop("11", "Rehalp", "08:24", "+6 MIN · SIGNAL FAULT")}
  ${stop("8", "Hardturm", "08:26")}
  ${stop("2", "Schlieren Geissweid", "08:27")}
  ${stop("9", "Hirzenbach", "08:31")}
  <nav class="linie-tabs" data-aegis-layer-name="Bottom bar"><span class="is-current">Departures</span><span>Lines</span><span>Tickets</span><span>Alerts</span></nav>
</div>`;

export const swissGrid: StyleExamplePair = {
  web: { name: "Tram departures · stop", summary: "A tram stop's departures: one top line under a 3px rule, a 200px figure in a 4-column block beside an 8-column timetable, and red only on the late line.", width: 1200, height: 760, html: web },
  mobile: { name: "Tram departures · stop", summary: "The stop on a phone: one huge figure, a full-width black button, a flush-left list under a thick rule and a bottom bar of words.", width: 390, height: 844, html: mobile },
};
