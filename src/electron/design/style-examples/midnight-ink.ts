import type { StyleExamplePair } from "./types";

const deploy = (tone: string, id: string, title: string, meta: string, selected = false) =>
  `<div class="harbor-row${selected ? " is-selected" : ""}"><i style="background:var(--${tone})"></i><span class="harbor-mono">${id}</span><span class="harbor-clip">${title}</span><span class="harbor-mono harbor-dim">${meta}</span></div>`;

const log = (time: string, level: string, text: string, tone = "muted") =>
  `<div><span class="harbor-dim">${time}</span> <span style="color:var(--${tone})">${level}</span> ${text}</div>`;

const web = `<style>
.harbor{height:100vh;display:grid;grid-template-columns:56px 320px 1fr 348px;grid-template-rows:48px 1fr;background:var(--surface);color:var(--text);font:13px/1.5 var(--font-body)}
.harbor-mono{font:12.5px/1.5 var(--font-mono)}
.harbor-dim{color:var(--muted)}
.harbor-clip{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.harbor-rail{grid-row:1/-1;display:flex;flex-direction:column;align-items:center;gap:6px;padding:12px 0;background:var(--background);border-right:1px solid var(--line);color:var(--muted)}
.harbor-rail span{display:grid;place-items:center;width:36px;height:36px;border-radius:8px}
.harbor-rail .is-current{background:color-mix(in oklch, var(--accent) 14%, transparent);color:var(--text)}
.harbor-top{grid-column:2/-1;display:flex;align-items:center;gap:16px;padding:0 16px;background:var(--background);border-bottom:1px solid var(--line)}
.harbor-top b{font-weight:600}
.harbor-command{display:flex;align-items:center;gap:8px;width:340px;height:32px;margin-left:auto;padding:0 10px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--muted)}
.harbor-key{margin-left:auto;padding:1px 5px;border:1px solid var(--line);border-radius:4px;font:11px/1.4 var(--font-mono);color:var(--muted)}
.harbor-pane{display:flex;flex-direction:column;min-width:0;border-right:1px solid var(--line)}
.harbor-head{display:flex;align-items:center;gap:10px;flex:none;height:40px;padding:0 16px;border-bottom:1px solid var(--line);font-weight:600}
.harbor-label{font:11px/1 var(--font-mono);letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
.harbor-row{display:grid;grid-template-columns:8px 44px 1fr auto;align-items:center;gap:10px;height:32px;padding:0 16px}
.harbor-row i,.harbor-check i{width:8px;height:8px;border-radius:50%}
.harbor-row.is-selected{background:color-mix(in oklch, var(--accent) 14%, transparent)}
.harbor-detail{padding:20px 24px;display:flex;flex-direction:column;gap:18px}
.harbor-detail h1{margin:0;font:600 20px/1.3 var(--font-display)}
.harbor-actions{display:flex;gap:8px}
.harbor-button{display:inline-flex;align-items:center;gap:8px;height:32px;padding:0 12px;border:1px solid var(--line);border-radius:8px;background:var(--raised);color:var(--text);font:500 13px/1 var(--font-body)}
.harbor-button.is-primary{border-color:transparent;background:var(--accent);color:var(--on-accent)}
.harbor-button .harbor-key{margin-left:0;border-color:currentColor;color:inherit}
.harbor-tabs{display:flex;gap:20px;border-bottom:1px solid var(--line);color:var(--muted)}
.harbor-tabs span{padding-bottom:9px}
.harbor-tabs .is-current{color:var(--text);box-shadow:inset 0 -2px 0 var(--accent)}
.harbor-facts{display:grid;grid-template-columns:96px 1fr;row-gap:8px}
.harbor-check{display:flex;align-items:center;gap:10px;height:32px;border-top:1px solid var(--line)}
.harbor-check span:last-child{margin-left:auto}
.harbor-log{flex:1;padding:12px 16px;background:var(--background);font:12px/1.75 var(--font-mono);white-space:nowrap;overflow:hidden}
</style>
<div class="harbor" data-aegis-layer-name="Deploy console">
  <nav class="harbor-rail" data-aegis-layer-name="Icon rail"><span><aegis-icon name="anchor" size="20"></aegis-icon></span><span class="is-current"><aegis-icon name="rocket" size="20"></aegis-icon></span><span><aegis-icon name="activity" size="20"></aegis-icon></span><span><aegis-icon name="database" size="20"></aegis-icon></span><span><aegis-icon name="key" size="20"></aegis-icon></span><span style="margin-top:auto"><aegis-icon name="settings" size="20"></aegis-icon></span></nav>
  <header class="harbor-top" data-aegis-layer-name="Top bar"><span class="harbor-dim">northline /</span><b>api-gateway</b><span class="harbor-dim">/ Deployments</span><div class="harbor-command"><aegis-icon name="search" size="15"></aegis-icon>Search or run a command<span class="harbor-key">⌘K</span></div></header>
  <section class="harbor-pane" data-aegis-layer-name="Deployments">
    <div class="harbor-head">Deployments<span class="harbor-label" style="margin-left:auto">production</span></div>
    ${deploy("warning", "4821", "fix: retry idempotent 502s", "4m", true)}
    ${deploy("success", "4820", "chore: bump otel collector", "1h")}
    ${deploy("success", "4819", "feat: per-tenant rate limits", "3h")}
    ${deploy("danger", "4818", "feat: per-tenant rate limits", "3h")}
    ${deploy("success", "4817", "fix: trim trailing slashes", "6h")}
    ${deploy("success", "4816", "perf: reuse upstream conns", "1d")}
    ${deploy("success", "4815", "docs: cert rotation runbook", "1d")}
    ${deploy("success", "4814", "fix: honor Retry-After", "2d")}
  </section>
  <section class="harbor-pane" data-aegis-layer-name="Deployment detail">
    <div class="harbor-detail">
      <div><span class="harbor-label">Deployment 4821 · canary at 10%</span><h1>fix: retry idempotent 502s</h1></div>
      <div class="harbor-actions"><button class="ds-button harbor-button is-primary">Promote to 100%<span class="harbor-key">⌘↵</span></button><button class="ds-button harbor-button">Roll back<span class="harbor-key">⇧⌘R</span></button></div>
      <div class="harbor-tabs"><span class="is-current">Overview</span><span>Build log</span><span>Environment</span><span>Checks 3</span></div>
      <div class="harbor-facts"><span class="harbor-dim">Commit</span><span class="harbor-mono">9f2c41e · main</span><span class="harbor-dim">Author</span><span>Dev Patel</span><span class="harbor-dim">Built in</span><span class="harbor-mono">1m 42s</span><span class="harbor-dim">Region</span><span class="harbor-mono">fra1, iad1</span></div>
      <div>
        <div class="harbor-check"><i style="background:var(--success)"></i><span>Health checks</span><span class="harbor-mono harbor-dim">12 / 12 passing</span></div>
        <div class="harbor-check"><i style="background:var(--warning)"></i><span>p95 latency</span><span class="harbor-mono" style="color:var(--warning)">412 ms · budget 350 ms</span></div>
        <div class="harbor-check"><i style="background:var(--success)"></i><span>Error rate</span><span class="harbor-mono harbor-dim">0.08%</span></div>
      </div>
    </div>
  </section>
  <section class="harbor-pane" style="border-right:0" data-aegis-layer-name="Runtime log">
    <div class="harbor-head">Runtime log<span class="harbor-label" style="margin-left:auto">live</span></div>
    <div class="harbor-log">
      ${log("14:02:11", "INFO", "canary 4821 receiving 10%")}
      ${log("14:02:14", "INFO", "GET /v2/invoices 200 88ms")}
      ${log("14:02:15", "WARN", "billing 502, retry 1/2", "warning")}
      ${log("14:02:15", "INFO", "retry ok POST /v2/charges")}
      ${log("14:02:19", "INFO", "GET /v2/tenants/41 200 61ms")}
      ${log("14:02:22", "WARN", "p95 412ms, budget 350ms", "warning")}
      ${log("14:02:26", "INFO", "GET /healthz 200 3ms")}
      ${log("14:02:31", "INFO", "PUT /v2/limits/41 204 97ms")}
      ${log("14:02:33", "INFO", "GET /v2/invoices 200 91ms")}
      ${log("14:02:38", "WARN", "billing 502, retry 1/2", "warning")}
      ${log("14:02:38", "INFO", "retry ok GET /v2/usage 200")}
      ${log("14:02:44", "INFO", "GET /healthz 200 2ms")}
    </div>
  </section>
</div>`;

const event = (tone: string, text: string, time: string) =>
  `<div class="harbor-row"><i style="background:var(--${tone})"></i><span>${text}</span><small>${time}</small></div>`;

const mobile = `<style>
.harbor{height:100vh;display:flex;flex-direction:column;background:var(--surface);color:var(--text);font:15px/1.45 var(--font-body)}
.harbor-top{padding:24px 16px 16px;background:var(--background);border-bottom:1px solid var(--line)}
.harbor-top span{font:13px/1 var(--font-mono);color:var(--muted)}
.harbor h1{display:flex;align-items:center;gap:10px;margin:6px 0 0;font:600 24px/1.2 var(--font-display)}
.harbor-state{display:inline-flex;align-items:center;gap:6px;margin-left:auto;font:500 13px/1 var(--font-body);color:var(--warning)}
.harbor-state i,.harbor-row i{width:8px;height:8px;border-radius:50%;flex:none}
.harbor-stats{display:grid;grid-template-columns:repeat(3,1fr);border-bottom:1px solid var(--line)}
.harbor-stats div{padding:14px 16px;border-right:1px solid var(--line)}
.harbor-stats div:last-child{border:0}
.harbor-stats b{display:block;font:500 18px/1.3 var(--font-mono)}
.harbor-label{font:11px/1 var(--font-mono);letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
.harbor-group{padding:18px 16px 8px}
.harbor-row{display:flex;align-items:center;gap:12px;min-height:52px;padding:0 16px;border-top:1px solid var(--line)}
.harbor-row span{flex:1}
.harbor-row small{font:13px/1 var(--font-mono);color:var(--muted)}
.harbor-actions{margin-top:auto;display:grid;grid-template-columns:1fr 1.4fr;gap:10px;padding:12px 16px;border-top:1px solid var(--line);background:var(--background)}
.harbor-button{height:44px;border:1px solid var(--line);border-radius:8px;background:transparent;color:var(--text);font:500 15px/1 var(--font-body)}
.harbor-button.is-primary{border-color:transparent;background:var(--accent);color:var(--on-accent)}
.harbor-tabs{display:grid;grid-template-columns:repeat(4,1fr);padding:10px 0 26px;background:var(--background);color:var(--muted);text-align:center}
.harbor-tabs .is-current{color:var(--accent)}
</style>
<div class="harbor" data-aegis-layer-name="Service status">
  <header class="harbor-top"><span>northline / production</span><h1>api-gateway<span class="harbor-state"><i style="background:var(--warning)"></i>Degraded</span></h1></header>
  <div class="harbor-stats" data-aegis-layer-name="Status summary"><div><span class="harbor-label">p95</span><b style="color:var(--warning)">412 ms</b></div><div><span class="harbor-label">Errors</span><b>0.08%</b></div><div><span class="harbor-label">Deploy</span><b>4821</b></div></div>
  <div class="harbor-group harbor-label">Incident · opened 14:02</div>
  ${event("warning", "p95 latency over the 350 ms budget", "14:02")}
  ${event("warning", "Billing upstream returned 502, retried", "14:02")}
  ${event("success", "Canary 4821 receiving 10% of traffic", "14:01")}
  ${event("success", "Build finished in 1m 42s", "13:59")}
  ${event("muted", "Dev Patel merged 9f2c41e into main", "13:57")}
  ${event("success", "Deployment 4820 promoted to 100%", "13:02")}
  ${event("muted", "Checks passed on 9f2c41e, 3 of 3", "12:58")}
  <div class="harbor-actions" data-aegis-layer-name="Action bar"><button class="ds-button harbor-button">Roll back</button><button class="ds-button harbor-button is-primary">Acknowledge</button></div>
  <nav class="harbor-tabs" data-aegis-layer-name="Tab bar"><span class="is-current"><aegis-icon name="activity" size="24"></aegis-icon></span><span><aegis-icon name="rocket" size="24"></aegis-icon></span><span><aegis-icon name="bell" size="24"></aegis-icon></span><span><aegis-icon name="user-circle" size="24"></aegis-icon></span></nav>
</div>`;

export const midnightInk: StyleExamplePair = {
  web: { name: "Deploy console · canary", summary: "A deploy console: a 56px icon rail, breadcrumbs and a command field, then three panes (32px deployment rows with status dots, the detail with tabs and key chips on its buttons, a mono runtime log).", width: 1200, height: 760, html: web },
  mobile: { name: "Deploy console · incident", summary: "The service on a phone: status in the header, three mono figures, an event list with dots and a sticky bar with one blue and one ghost button.", width: 390, height: 844, html: mobile },
};
