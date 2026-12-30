import type { StyleExamplePair } from "./types";

/** A courtyard arch in flat clay and sand: the style's image block when there is no photo. */
const arch = `<svg viewBox="0 0 400 520" preserveAspectRatio="xMidYMax slice" fill="none"><rect width="400" height="520" fill="color-mix(in oklch, var(--accent) 22%, var(--background))"/><circle cx="292" cy="118" r="44" fill="color-mix(in oklch, var(--accent) 45%, var(--background))"/><path d="M96 520V300a104 104 0 0 1 208 0v220z" fill="var(--accent)"/><path d="M132 520V306a68 68 0 0 1 136 0v214z" fill="color-mix(in oklch, var(--text) 82%, var(--accent))"/><rect y="486" width="400" height="34" fill="color-mix(in oklch, var(--accent) 60%, var(--text))"/></svg>`;

const shared = `
.alba-label{font:500 13px/1.3 var(--font-body);color:var(--muted)}
.alba-pill{display:inline-flex;align-items:center;justify-content:center;border:1px solid var(--line);border-radius:999px;background:var(--surface);font:500 15px/1 var(--font-body)}
.alba-pill.is-on{border-color:transparent;background:var(--accent);color:var(--on-accent)}
.alba-pill.is-off{color:var(--muted);text-decoration:line-through;background:transparent}
.alba-stepper{display:inline-flex;align-items:center;gap:16px;font:500 20px/1 var(--font-display);font-variant-numeric:tabular-nums}
.alba-stepper i{display:grid;place-items:center;width:40px;height:40px;border:1px solid var(--line);border-radius:50%;background:var(--surface)}
.alba-book{border:0;border-radius:999px;background:var(--accent);color:var(--on-accent);font:600 16px/1 var(--font-body)}
.alba-art svg{display:block;width:100%;height:100%}`;

const web = `<style>${shared}
.alba{height:100vh;display:flex;flex-direction:column;background:var(--background);color:var(--text);font:16px/1.6 var(--font-body)}
.alba-nav{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;height:72px;padding:0 48px;font-size:15px}
.alba-nav div{display:flex;gap:28px}
.alba-nav div:last-child{justify-content:flex-end}
.alba-brand{font:500 26px/1 var(--font-display)}
.alba-split{flex:1;display:grid;grid-template-columns:1fr 1fr;gap:56px;padding:0 48px 40px;min-height:0}
.alba-art{position:relative;border-radius:var(--radius);overflow:hidden}
.alba-art span{position:absolute;left:20px;bottom:18px;padding:8px 14px;border-radius:999px;background:var(--surface);font-size:14px}
.alba-form{display:flex;flex-direction:column;gap:22px;padding-top:8px}
.alba h1{margin:0;font:400 56px/1.05 var(--font-display);letter-spacing:-.01em}
.alba-intro{margin:-8px 0 0;max-width:440px;color:var(--muted)}
.alba-dates{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.alba-field{display:flex;flex-direction:column;justify-content:center;height:52px;padding:0 16px;border:1px solid var(--line);border-radius:var(--radius);background:var(--surface);line-height:1.25}
.alba-field.is-focus{border-color:var(--accent);box-shadow:0 0 0 3px color-mix(in oklch, var(--accent) 18%, transparent)}
.alba-row{display:flex;align-items:center;justify-content:space-between}
.alba-pills{display:flex;gap:10px}
.alba-pills .alba-pill{height:44px;padding:0 18px}
.alba-summary{margin-top:auto;display:flex;align-items:center;gap:20px;padding:20px 24px;border-radius:var(--radius);background:var(--surface);box-shadow:var(--shadow)}
.alba-summary b{display:block;font:500 28px/1.1 var(--font-display);font-variant-numeric:tabular-nums}
.alba-summary .alba-book{margin-left:auto;height:52px;padding:0 28px}
</style>
<div class="alba" data-aegis-layer-name="Booking">
  <header class="alba-nav" data-aegis-layer-name="Navigation"><div><a>Rooms</a><a>Table</a><a>Garden</a></div><span class="alba-brand">Casa Alba</span><div><a>Journal</a><a>Find us</a><a>Your stay</a></div></header>
  <div class="alba-split">
    <figure class="alba-art" style="margin:0" data-aegis-layer-name="Image block">${arch}<span>The Courtyard Room · sleeps two</span></figure>
    <main class="alba-form" data-aegis-layer-name="Booking form">
      <h1>Stay a little longer</h1>
      <p class="alba-intro">Four rooms around a lemon tree, ten minutes' walk from the old harbour in Tavira.</p>
      <div class="alba-dates"><div class="alba-field is-focus"><span class="alba-label">Arrive</span>Friday 12 September</div><div class="alba-field"><span class="alba-label">Leave</span>Monday 15 September</div></div>
      <div class="alba-row"><span>Guests</span><span class="alba-stepper"><i><aegis-icon name="minus" size="18"></aegis-icon></i>2<i><aegis-icon name="plus" size="18"></aegis-icon></i></span></div>
      <div class="alba-row"><span>Breakfast</span><div class="alba-pills"><span class="alba-pill">None</span><span class="alba-pill is-on">Continental</span><span class="alba-pill">Full table</span></div></div>
      <div class="alba-summary" data-aegis-layer-name="Summary card"><div><span class="alba-label">3 nights · breakfast for two</span><b>€ 486</b></div><button class="ds-button alba-book">Request to book</button></div>
    </main>
  </div>
</div>`;

const mobile = `<style>${shared}
.alba{height:100vh;display:flex;flex-direction:column;background:var(--background);color:var(--text);font:16px/1.5 var(--font-body)}
.alba-art{position:relative;flex:none;height:250px}
.alba-back{position:absolute;left:16px;top:20px;display:grid;place-items:center;width:44px;height:44px;border-radius:50%;background:var(--surface)}
.alba-sheet{flex:1;display:flex;flex-direction:column;gap:18px;margin-top:-28px;padding:26px 20px 0;border-radius:28px 28px 0 0;background:var(--background);position:relative}
.alba h1{margin:0;font:400 34px/1.05 var(--font-display);letter-spacing:-.01em}
.alba-row{display:flex;align-items:center;justify-content:space-between}
.alba-days{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}
.alba-days .alba-pill{flex-direction:column;gap:5px;height:60px;border-radius:var(--radius)}
.alba-days small{font-size:12px}
.alba-times{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.alba-times .alba-pill{height:48px}
.alba-foot{display:flex;align-items:center;gap:14px;padding:14px 20px 30px;border-top:1px solid var(--line);background:var(--surface)}
.alba-foot b{display:block;font:500 20px/1.2 var(--font-display)}
.alba-foot .alba-book{margin-left:auto;height:52px;padding:0 30px}
</style>
<div class="alba" data-aegis-layer-name="Reserve a table">
  <div class="alba-art" data-aegis-layer-name="Image block">${arch}<span class="alba-back"><aegis-icon name="arrow-left" size="22"></aegis-icon></span></div>
  <main class="alba-sheet" data-aegis-layer-name="Sheet">
    <h1>A table in the garden</h1>
    <div class="alba-row"><span>Guests</span><span class="alba-stepper"><i><aegis-icon name="minus" size="18"></aegis-icon></i>2<i><aegis-icon name="plus" size="18"></aegis-icon></i></span></div>
    <span class="alba-label">Day</span>
    <div class="alba-days" style="margin-top:-8px"><span class="alba-pill"><small>Thu</small>11</span><span class="alba-pill is-on"><small>Fri</small>12</span><span class="alba-pill"><small>Sat</small>13</span><span class="alba-pill"><small>Sun</small>14</span></div>
    <span class="alba-label">Time</span>
    <div class="alba-times" style="margin-top:-8px"><span class="alba-pill">18:30</span><span class="alba-pill is-off">19:00</span><span class="alba-pill is-on">19:30</span><span class="alba-pill">20:00</span><span class="alba-pill">20:30</span><span class="alba-pill is-off">21:00</span></div>
  </main>
  <footer class="alba-foot" data-aegis-layer-name="Action bar"><div><span class="alba-label">Fri 12 Sep · 2 guests</span><b>19:30</b></div><button class="ds-button alba-book">Reserve</button></footer>
</div>`;

export const terracotta: StyleExamplePair = {
  web: { name: "Guesthouse · booking", summary: "A guesthouse booking: a centered serif wordmark, a split with a flat image block on one half and an unhurried form on the other (a focused date field, a stepper, choice pills), and one summary card ending in the clay pill.", width: 1200, height: 760, html: web },
  mobile: { name: "Guesthouse · table", summary: "A table reservation on a phone: the image block on top, a rounded sheet with day and time pills (one selected, two unavailable) and a clay pill pinned at the bottom.", width: 390, height: 844, html: mobile },
};
