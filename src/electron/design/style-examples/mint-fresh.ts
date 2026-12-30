import type { StyleExamplePair } from "./types";

const TINT = "color-mix(in oklch, var(--accent) 10%, var(--surface))";

const share = (name: string, note: string, spent: string, pct: number, warn = "") =>
  `<div class="tally-row"><div><b>${name}</b><span>${warn ? `<em>${warn}</em>` : note}</span></div><strong>${spent}</strong><i><u style="width:${pct}%${warn ? ";background:var(--warning)" : ""}"></u></i></div>`;

const DAYS = [38, 52, 30, 71, 44, 96, 58, 33, 62, 47, 80, 41, 55, 68, 36, 49, 74, 42];
const chart = DAYS.map((h, i) => `<i${i === DAYS.length - 1 ? ' class="is-today"' : ""} style="height:${h}%"></i>`).join("");

const web = `<style>
.tally{height:100vh;display:flex;flex-direction:column;background:var(--background);color:var(--text);font:15px/1.5 var(--font-body)}
.tally-top{display:flex;align-items:center;gap:28px;height:64px;padding:0 40px;border-bottom:1px solid var(--line);background:var(--surface)}
.tally-brand{font:700 20px/1 var(--font-display);color:var(--accent)}
.tally-top a{align-self:stretch;display:flex;align-items:center;color:var(--muted);font-weight:500}
.tally-top a.is-current{color:var(--accent);box-shadow:inset 0 -2px 0 var(--accent)}
.tally-month{margin-left:auto;display:inline-flex;align-items:center;gap:8px;font-weight:500}
.tally-band{display:flex;align-items:flex-end;gap:12px;padding:32px 40px}
.tally-label{font:500 13px/1.3 var(--font-body);color:var(--muted)}
.tally-figure{display:block;margin:6px 0 10px;font:600 56px/1 var(--font-display);letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.tally-band em{font-style:normal;font-weight:600;color:var(--accent)}
.tally-button{height:44px;padding:0 18px;border:1px solid var(--line);border-radius:var(--radius-control);background:var(--surface);color:var(--text);font:600 15px/1 var(--font-body)}
.tally-button.is-primary{border-color:transparent;background:var(--accent);color:var(--on-accent)}
.tally-cols{flex:1;display:grid;grid-template-columns:1.25fr 1fr;gap:24px;padding:0 40px 32px;min-height:0}
.tally-card{display:flex;flex-direction:column;padding:20px 24px;border:1px solid var(--line);border-radius:var(--radius);background:var(--surface);box-shadow:var(--shadow)}
.tally-card h2{margin:0 0 6px;font:600 20px/1.3 var(--font-display)}
.tally-row{display:grid;grid-template-columns:1fr auto;align-items:center;row-gap:8px;padding:11px 0;border-top:1px solid var(--line)}
.tally-row b{display:block;font-weight:500}
.tally-row span{font-size:13px;color:var(--muted)}
.tally-row em{font-style:normal;font-weight:600;color:color-mix(in oklch, var(--warning) 78%, var(--text))}
.tally-row strong{font:600 15px/1 var(--font-body);font-variant-numeric:tabular-nums}
.tally-row i{grid-column:1/-1;height:6px;border-radius:3px;background:${TINT}}
.tally-row u{display:block;height:100%;border-radius:3px;background:var(--accent)}
.tally-chart{flex:1;display:flex;align-items:flex-end;gap:8px;margin-top:16px;padding-bottom:10px;border-bottom:1px solid var(--line)}
.tally-chart i{flex:1;border-radius:4px 4px 0 0;background:color-mix(in oklch, var(--accent) 28%, var(--surface))}
.tally-chart .is-today{background:var(--accent)}
.tally-axis{display:flex;justify-content:space-between;margin-top:8px;font-size:13px;color:var(--muted);font-variant-numeric:tabular-nums}
</style>
<div class="tally" data-aegis-layer-name="Budget overview">
  <header class="tally-top" data-aegis-layer-name="Top bar"><span class="tally-brand">Tally</span><a class="is-current">Overview</a><a>Spending</a><a>Bills</a><a>Goals</a><span class="tally-month"><aegis-icon name="chevron-left" size="18"></aegis-icon>June 2026<aegis-icon name="chevron-right" size="18"></aegis-icon></span></header>
  <section class="tally-band" data-aegis-layer-name="Summary band">
    <div style="margin-right:auto"><span class="tally-label">Left to spend in June</span><strong class="tally-figure">$1,284.60</strong><span>of a $3,200 budget · 12 days to go · <em>on track</em></span></div>
    <button class="ds-button tally-button">Move money</button><button class="ds-button tally-button is-primary">Add an expense</button>
  </section>
  <div class="tally-cols">
    <section class="tally-card" data-aegis-layer-name="Breakdown">
      <h2>Where it went</h2>
      ${share("Rent and utilities", "Paid on 1 June", "$1,150.00", 100)}
      ${share("Groceries", "$193.80 left of $680", "$486.20", 72)}
      ${share("Eating out", "", "$212.80", 100, "Over by $32.80")}
      ${share("Transport", "$63.60 left of $160", "$96.40", 60)}
      ${share("Subscriptions", "4 renewals this month", "$58.00", 48)}
    </section>
    <section class="tally-card" data-aegis-layer-name="Daily spend">
      <h2>Daily spend</h2>
      <span class="tally-label">$63 a day on average · $41.90 so far today</span>
      <div class="tally-chart">${chart}</div>
      <div class="tally-axis"><span>1 Jun</span><span>6 Jun</span><span>12 Jun</span><span>Today</span></div>
    </section>
  </div>
</div>`;

const tx = (name: string, note: string, amount: string, positive = false) =>
  `<div class="tally-row"><div><b>${name}</b><span>${note}</span></div><strong${positive ? ' style="color:var(--accent)"' : ""}>${amount}</strong></div>`;

const mobile = `<style>
.tally{height:100vh;display:flex;flex-direction:column;background:var(--background);color:var(--text);font:16px/1.45 var(--font-body)}
.tally-top{padding:26px 20px 0}
.tally h1{margin:0;font:600 28px/1.2 var(--font-display)}
.tally-period{display:flex;gap:22px;margin-top:12px;border-bottom:1px solid var(--line);font-weight:500;color:var(--muted)}
.tally-period span{padding-bottom:10px}
.tally-period .is-current{color:var(--accent);box-shadow:inset 0 -2px 0 var(--accent)}
.tally-label{font:500 13px/1.3 var(--font-body);color:var(--muted)}
.tally-figure{display:block;margin:4px 0 6px;font:600 40px/1.1 var(--font-display);letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.tally-hero{padding:22px 20px 20px}
.tally-hero em{font-style:normal;font-weight:600;color:var(--accent)}
.tally-button{width:100%;height:48px;margin-top:16px;border:0;border-radius:var(--radius-control);background:var(--accent);color:var(--on-accent);font:600 16px/1 var(--font-body)}
.tally-list{flex:1;margin:0 12px;padding:6px 16px 0;border:1px solid var(--line);border-bottom:0;border-radius:var(--radius) var(--radius) 0 0;background:var(--surface)}
.tally-group{padding:14px 0 4px}
.tally-row{display:flex;align-items:center;gap:12px;min-height:60px;border-bottom:1px solid var(--line)}
.tally-row div{flex:1}
.tally-row b{display:block;font-weight:500}
.tally-row span{font-size:14px;color:var(--muted)}
.tally-row strong{font:600 16px/1 var(--font-body);font-variant-numeric:tabular-nums}
.tally-tabs{display:grid;grid-template-columns:repeat(4,1fr);padding:8px 8px 26px;border-top:1px solid var(--line);background:var(--surface);font:500 11px/1 var(--font-body);color:var(--muted);text-align:center}
.tally-tabs span{display:flex;flex-direction:column;align-items:center;gap:5px}
.tally-tabs .is-current{color:var(--accent)}
</style>
<div class="tally" data-aegis-layer-name="Month">
  <header class="tally-top"><h1>June</h1><div class="tally-period" data-aegis-layer-name="Period switch"><span>Week</span><span class="is-current">Month</span><span>Year</span></div></header>
  <section class="tally-hero" data-aegis-layer-name="Figure"><span class="tally-label">Left to spend</span><strong class="tally-figure">$1,284.60</strong><span>of $3,200 · 12 days to go · <em>on track</em></span><button class="ds-button tally-button">Add an expense</button></section>
  <section class="tally-list" data-aegis-layer-name="Transactions">
    <div class="tally-group tally-label">Today</div>
    ${tx("Corner Market", "Groceries", "−$23.40")}
    ${tx("Metro day pass", "Transport", "−$2.90")}
    ${tx("Osteria Lucca", "Eating out · over budget", "−$15.60")}
    <div class="tally-group tally-label">Yesterday</div>
    ${tx("Salary, Northline", "Income", "+$2,650.00", true)}
    ${tx("Brightwell Energy", "Rent and utilities", "−$84.10")}
  </section>
  <nav class="tally-tabs" data-aegis-layer-name="Tab bar"><span class="is-current"><aegis-icon name="home" size="24"></aegis-icon>Overview</span><span><aegis-icon name="chart-bar" size="24"></aegis-icon>Spending</span><span><aegis-icon name="receipt" size="24"></aegis-icon>Bills</span><span><aegis-icon name="target" size="24"></aegis-icon>Goals</span></nav>
</div>`;

export const mintFresh: StyleExamplePair = {
  web: { name: "Household budget · month", summary: "A household budget: a top bar with section tabs, a summary band with one 56px figure and its context, then breakdown rows with share bars (one in the warning token) beside a single chart in tints of teal.", width: 1200, height: 760, html: web },
  mobile: { name: "Household budget · month", summary: "The month on a phone: a period switch, the figure first with a full-width teal button, a grouped transaction list with amounts at the right and a labelled tab bar.", width: 390, height: 844, html: mobile },
};
