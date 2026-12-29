import type { StyleExamplePair } from "./types";

const TINT = "color-mix(in oklch, var(--accent) 6%, var(--surface))";
const TINT_STRONG = "color-mix(in oklch, var(--accent) 10%, var(--surface))";

const shared = `
.lumen-panel{display:flex;flex-direction:column;gap:16px;padding:24px;border-radius:var(--radius);background:var(--surface);box-shadow:var(--shadow)}
.lumen-panel h2{margin:0;font:600 18px/1.3 var(--font-display)}
.lumen-label{font:500 12.5px/1.3 var(--font-body);color:var(--muted)}
.lumen-choice{display:flex;align-items:center;justify-content:center;gap:8px;border-radius:var(--radius-control);background:${TINT};font-weight:500}
.lumen-choice.is-on{background:var(--accent);color:var(--on-accent)}
.lumen-field{display:flex;align-items:center;padding:0 14px;border-radius:var(--radius-control);background:${TINT};color:var(--muted)}
.lumen-button{border:0;border-radius:var(--radius-control);background:var(--accent);color:var(--on-accent);font:600 15px/1 var(--font-body)}
.lumen-button.is-soft{background:${TINT_STRONG};color:var(--text)}`;

const web = `<style>${shared}
.lumen{height:100vh;display:flex;flex-direction:column;padding:0 40px 32px;background:var(--background);color:var(--text);font:15px/1.6 var(--font-body)}
.lumen-top{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;height:76px}
.lumen-brand{font:700 20px/1 var(--font-display)}
.lumen-switch{display:flex;gap:2px;padding:3px;border-radius:14px;background:${TINT_STRONG};font-weight:500}
.lumen-switch span{padding:6px 18px;border-radius:11px;color:var(--muted)}
.lumen-switch .is-current{background:var(--surface);color:var(--text)}
.lumen-me{justify-self:end;display:grid;place-items:center;width:36px;height:36px;border-radius:50%;background:var(--accent);color:var(--on-accent);font:600 13px/1 var(--font-body)}
.lumen h1{margin:20px 0 4px;font:600 36px/1.15 var(--font-display);letter-spacing:-.01em}
.lumen-sub{margin:0 0 24px;color:var(--muted)}
.lumen-grid{flex:1;display:grid;grid-template-columns:2fr 1fr 1fr;gap:24px;min-height:0}
.lumen-question{margin:0;font:600 24px/1.25 var(--font-display)}
.lumen-choices{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}
.lumen-choices .lumen-choice{height:44px}
.lumen-grid .lumen-field{height:44px}
.lumen-actions{margin-top:auto;display:flex;justify-content:flex-end;gap:10px}
.lumen-actions .lumen-button{height:44px;padding:0 20px}
.lumen-item{display:flex;gap:12px;align-items:flex-start}
.lumen-item strong{flex:none;width:44px;font-weight:600;font-variant-numeric:tabular-nums}
.lumen-item b{display:block;font-weight:500}
.lumen-item span{font-size:13px;color:var(--muted)}
.lumen-item.is-done{color:var(--muted)}
.lumen-ring{position:relative;align-self:center;width:132px;height:132px;margin:6px 0}
.lumen-ring svg{width:100%;height:100%;transform:rotate(-90deg)}
.lumen-ring b{position:absolute;inset:0;display:grid;place-items:center;font:600 30px/1 var(--font-display)}
.lumen-days{display:grid;grid-template-columns:repeat(7,1fr);gap:6px;text-align:center;font-size:12px;color:var(--muted)}
.lumen-days i{display:block;height:8px;margin-bottom:6px;border-radius:4px;background:${TINT_STRONG}}
.lumen-days .is-done i{background:var(--accent)}
</style>
<div class="lumen" data-aegis-layer-name="Today">
  <header class="lumen-top" data-aegis-layer-name="Top bar"><span class="lumen-brand">Lumen</span><div class="lumen-switch"><span class="is-current">Today</span><span>Week</span><span>Journal</span></div><span class="lumen-me">PN</span></header>
  <h1>Good afternoon, Priya</h1>
  <p class="lumen-sub">Two things left today. Take them one at a time.</p>
  <div class="lumen-grid">
    <section class="lumen-panel" data-aegis-layer-name="Check-in panel">
      <span class="lumen-label">Afternoon check-in · 2 of 3</span>
      <p class="lumen-question">How is your energy right now?</p>
      <div class="lumen-choices"><span class="lumen-choice">Drained</span><span class="lumen-choice">Low</span><span class="lumen-choice is-on"><aegis-icon name="check" size="16"></aegis-icon>Steady</span><span class="lumen-choice">Bright</span></div>
      <span class="lumen-label">What is behind that? (optional)</span>
      <div class="lumen-field">Slept seven hours, walked at lunch</div>
      <div class="lumen-actions"><button class="ds-button lumen-button is-soft">Skip for now</button><button class="ds-button lumen-button">Save check-in</button></div>
    </section>
    <section class="lumen-panel" data-aegis-layer-name="Today panel">
      <h2>Today</h2>
      <div class="lumen-item is-done"><strong>10:00</strong><div><b>Breathing, 6 minutes</b><span>Done</span></div></div>
      <div class="lumen-item"><strong>15:30</strong><div><b>Session with Dr. Amara Osei</b><span>Video · 50 minutes</span></div></div>
      <div class="lumen-item"><strong>21:30</strong><div><b>Wind-down reminder</b><span>Screens off, lights low</span></div></div>
    </section>
    <section class="lumen-panel" data-aegis-layer-name="Week panel">
      <h2>This week</h2>
      <div class="lumen-ring"><svg viewBox="0 0 100 100" fill="none" stroke-width="9"><circle cx="50" cy="50" r="44" stroke="${TINT_STRONG}"/><circle cx="50" cy="50" r="44" stroke="var(--accent)" stroke-linecap="round" stroke-dasharray="276" stroke-dashoffset="118"/></svg><b>4 / 7</b></div>
      <span class="lumen-label" style="text-align:center">Check-ins so far. Your steadiest week since May.</span>
      <div class="lumen-days"><span class="is-done"><i></i>M</span><span class="is-done"><i></i>T</span><span><i></i>W</span><span class="is-done"><i></i>T</span><span class="is-done"><i></i>F</span><span><i></i>S</span><span><i></i>S</span></div>
    </section>
  </div>
</div>`;

const mobile = `<style>${shared}
.lumen{height:100vh;display:flex;flex-direction:column;gap:16px;padding:28px 16px 0;background:var(--background);color:var(--text);font:16px/1.5 var(--font-body)}
.lumen h1{margin:0 4px;font:600 28px/1.15 var(--font-display);letter-spacing:-.01em}
.lumen-sub{margin:-10px 4px 0;color:var(--muted)}
.lumen-panel{padding:20px}
.lumen-question{margin:0;font:600 22px/1.25 var(--font-display)}
.lumen-choices{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.lumen-choices .lumen-choice,.lumen .lumen-field,.lumen-panel .lumen-button{height:52px}
.lumen-next{flex-direction:row;align-items:center;gap:14px}
.lumen-next strong{font:600 18px/1 var(--font-display);font-variant-numeric:tabular-nums}
.lumen-next b{display:block;font-weight:500}
.lumen-tabs{margin:auto 0 22px;display:grid;grid-template-columns:repeat(4,1fr);padding:12px 8px;border-radius:24px;background:var(--surface);box-shadow:var(--shadow);color:var(--muted);text-align:center}
.lumen-tabs .is-current{color:var(--accent)}
</style>
<div class="lumen" data-aegis-layer-name="Check-in">
  <h1>Good afternoon, Priya</h1>
  <p class="lumen-sub">Two things left today.</p>
  <section class="lumen-panel" data-aegis-layer-name="Check-in panel">
    <span class="lumen-label">Afternoon check-in · 2 of 3</span>
    <p class="lumen-question">How is your energy right now?</p>
    <div class="lumen-choices"><span class="lumen-choice">Drained</span><span class="lumen-choice">Low</span><span class="lumen-choice is-on"><aegis-icon name="check" size="18"></aegis-icon>Steady</span><span class="lumen-choice">Bright</span></div>
    <div class="lumen-field">What is behind that? (optional)</div>
    <button class="ds-button lumen-button">Save check-in</button>
  </section>
  <section class="lumen-panel lumen-next" data-aegis-layer-name="Next up"><strong>15:30</strong><div><b>Session with Dr. Amara Osei</b><span class="lumen-label">Video · 50 minutes</span></div></section>
  <section class="lumen-panel lumen-next" data-aegis-layer-name="Tonight"><strong>21:45</strong><div><b>Wind-down, ten minutes</b><span class="lumen-label">Breathing · lights low</span></div></section>
  <nav class="lumen-tabs" data-aegis-layer-name="Floating tab bar"><span class="is-current"><aegis-icon name="sun" size="24"></aegis-icon></span><span><aegis-icon name="calendar" size="24"></aegis-icon></span><span><aegis-icon name="notebook" size="24"></aegis-icon></span><span><aegis-icon name="user" size="24"></aegis-icon></span></nav>
</div>`;

export const lavenderHaze: StyleExamplePair = {
  web: { name: "Wellbeing planner · today", summary: "A wellbeing planner's day: a centered view switch, three floating panels (the check-in leads at double width), choice chips with one selected and a violet action at the panel's bottom right.", width: 1200, height: 760, html: web },
  mobile: { name: "Wellbeing planner · check-in", summary: "The check-in on a phone: one question per panel, 52px choice chips two to a row, a full-width violet button and a floating tab bar.", width: 390, height: 844, html: mobile },
};
