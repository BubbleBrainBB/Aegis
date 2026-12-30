import type { StyleExamplePair } from "./types";

const row = (id: string, subject: string, who: string, status: string, tone: string, priority: string, age: string, selected = false) =>
  `<div class="slate-row${selected ? " is-selected" : ""}"><span class="slate-id">${id}</span><span class="slate-subject">${subject}</span><span>${who}</span><span class="slate-status"><i style="background:var(--${tone})"></i>${status}</span><span>${priority}</span><span class="slate-age">${age}</span></div>`;

const web = `<style>
.slate{height:100vh;display:grid;grid-template-columns:208px 1fr;background:var(--surface);color:var(--text);font:13px/1.45 var(--font-body)}
.slate-side{display:flex;flex-direction:column;gap:2px;padding:12px;background:var(--background);border-right:1px solid var(--line)}
.slate-team{display:flex;align-items:center;gap:8px;height:32px;padding:0 8px;margin-bottom:8px;font-weight:600}
.slate-group{padding:14px 8px 6px;font:500 12px/1 var(--font-body);color:var(--muted)}
.slate-item{display:flex;align-items:center;gap:8px;height:32px;padding:0 8px;border-radius:8px}
.slate-item span{margin-left:auto;color:var(--muted);font-variant-numeric:tabular-nums}
.slate-item.is-current span{color:var(--text)}
.slate-item.is-current{background:color-mix(in oklch, var(--text) 10%, transparent);font-weight:600}
.slate-main{display:grid;grid-template-columns:1fr 304px;grid-template-rows:48px 1fr;min-width:0}
.slate-toolbar{grid-column:1/-1;display:flex;align-items:center;gap:12px;padding:0 20px;border-bottom:1px solid var(--line)}
.slate-toolbar h1{margin:0 auto 0 0;font:600 15px/1 var(--font-display)}
.slate-search{display:flex;align-items:center;gap:8px;width:240px;height:32px;padding:0 10px;border:1px solid var(--line);border-radius:8px;color:var(--muted)}
.slate-button{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--text);font:500 13px/1 var(--font-body)}
.slate-button.is-primary{border-color:transparent;background:var(--accent);color:var(--on-accent)}
.slate-list{display:flex;flex-direction:column;min-width:0}
.slate-filters{display:flex;align-items:center;gap:8px;height:44px;padding:0 20px;color:var(--muted)}
.slate-filter{display:inline-flex;align-items:center;gap:4px;height:26px;padding:0 8px;border:1px solid var(--line);border-radius:6px;color:var(--text)}
.slate-row,.slate-head{display:grid;grid-template-columns:58px minmax(0,1fr) 92px 74px 52px 28px;align-items:center;gap:10px;height:36px;padding:0 20px;border-top:1px solid var(--line);white-space:nowrap}
.slate-head{height:32px;font:500 12px/1 var(--font-body);color:var(--muted)}
.slate-row.is-selected{background:color-mix(in oklch, var(--accent) 8%, transparent)}
.slate-row.is-selected .slate-subject{font-weight:600}
.slate-id{font:12px/1 var(--font-mono);color:var(--muted)}
.slate-subject{overflow:hidden;text-overflow:ellipsis}
.slate-status{display:flex;align-items:center;gap:6px}
.slate-status i{width:6px;height:6px;border-radius:50%}
.slate-age{text-align:right;color:var(--muted);font-variant-numeric:tabular-nums}
.slate-detail{display:flex;flex-direction:column;gap:14px;padding:18px 20px;border-left:1px solid var(--line)}
.slate-detail h2{margin:0;font:600 15px/1.35 var(--font-display)}
.slate-detail p{margin:0;color:var(--muted)}
.slate-props{display:grid;grid-template-columns:88px 1fr;row-gap:10px;padding:14px 0;border-block:1px solid var(--line)}
.slate-props dt{color:var(--muted)}
.slate-props dd{margin:0}
.slate-reply{margin-top:auto;display:flex;flex-direction:column;gap:10px;padding:10px 12px;border:1px solid var(--accent);border-radius:8px;box-shadow:0 0 0 3px color-mix(in oklch, var(--accent) 20%, transparent)}
.slate-reply div{display:flex;justify-content:space-between;align-items:center;color:var(--muted)}
</style>
<div class="slate" data-aegis-layer-name="Support inbox">
  <aside class="slate-side" data-aegis-layer-name="Sidebar">
    <div class="slate-team"><aegis-icon name="inbox" size="16"></aegis-icon>Relay · Northline</div>
    <a class="slate-item"><aegis-icon name="mail" size="16"></aegis-icon>Inbox<span>12</span></a>
    <a class="slate-item"><aegis-icon name="user" size="16"></aegis-icon>Assigned to me<span>4</span></a>
    <a class="slate-item is-current"><aegis-icon name="users" size="16"></aegis-icon>Unassigned<span>12</span></a>
    <a class="slate-item"><aegis-icon name="archive" size="16"></aegis-icon>Solved</a>
    <div class="slate-group">Views</div>
    <a class="slate-item"><aegis-icon name="credit-card" size="16"></aegis-icon>Billing<span>9</span></a>
    <a class="slate-item"><aegis-icon name="bug" size="16"></aegis-icon>Bugs<span>15</span></a>
    <a class="slate-item"><aegis-icon name="rocket" size="16"></aegis-icon>Onboarding<span>3</span></a>
  </aside>
  <main class="slate-main">
    <header class="slate-toolbar" data-aegis-layer-name="Toolbar"><h1>Unassigned</h1><div class="slate-search"><aegis-icon name="search" size="15"></aegis-icon>Search tickets</div><button class="ds-button slate-button is-primary"><aegis-icon name="plus" size="15"></aegis-icon>New ticket</button></header>
    <section class="slate-list" data-aegis-layer-name="Ticket table">
      <div class="slate-filters"><span class="slate-filter">Status: Open<aegis-icon name="chevron-down" size="13"></aegis-icon></span><span class="slate-filter">Priority: Any<aegis-icon name="chevron-down" size="13"></aegis-icon></span><span style="margin-left:auto">12 tickets · newest first</span></div>
      <div class="slate-head"><span>Ticket</span><span>Subject</span><span>Requester</span><span>Status</span><span>Priority</span><span style="text-align:right">Age</span></div>
      ${row("RL-2291", "Invoice shows last year's VAT rate", "Ines Duarte", "Open", "accent", "High", "8m", true)}
      ${row("RL-2290", "Can't invite teammates from a second domain", "Tomas Reyes", "Open", "accent", "Normal", "21m")}
      ${row("RL-2288", "Export to CSV stops at 5,000 rows", "Aiko Mori", "Waiting", "warning", "Normal", "1h")}
      ${row("RL-2287", "Webhook retries arrive out of order", "Dev Patel", "Open", "accent", "High", "2h")}
      ${row("RL-2284", "Change the billing contact for Northline GmbH", "Lena Fischer", "Open", "accent", "Low", "3h")}
      ${row("RL-2281", "SSO login loops back to the sign-in page", "Omar Haddad", "Waiting", "warning", "Urgent", "5h")}
      ${row("RL-2279", "Request: dark mode for the customer portal", "Mia Larsen", "Open", "accent", "Low", "1d")}
      ${row("RL-2276", "Refund for a duplicate seat charge", "Noor Aziz", "Open", "accent", "Normal", "1d")}
      ${row("RL-2274", "API key rotated but the old one still works", "Jonas Berg", "Waiting", "warning", "High", "1d")}
      ${row("RL-2271", "Two-factor codes arrive late by SMS", "Carla Nunes", "Open", "accent", "Normal", "2d")}
      ${row("RL-2268", "Move our workspace to the EU region", "Piotr Zielak", "Waiting", "warning", "Low", "2d")}
      ${row("RL-2265", "Typo in the password reset email", "Hana Sato", "Open", "accent", "Low", "3d")}
    </section>
    <aside class="slate-detail" data-aegis-layer-name="Detail panel">
      <h2>Invoice shows last year's VAT rate</h2>
      <p>Our June invoice still uses 19% for the Lisbon entity. It should be 23% since the address change in March. Can you reissue it?</p>
      <dl class="slate-props"><dt>Requester</dt><dd>Ines Duarte, Marea Studio</dd><dt>Assignee</dt><dd style="color:var(--muted)">Unassigned</dd><dt>Priority</dt><dd>High</dd><dt>First reply</dt><dd>Due in 52 min</dd></dl>
      <div class="slate-reply"><span>Hi Ines, thanks for flagging this. I've corrected the rate and</span><div><span>Reply as Northline Support</span><button class="ds-button slate-button is-primary">Send</button></div></div>
    </aside>
  </main>
</div>`;

const item = (subject: string, meta: string, tone: string, age: string) =>
  `<div class="slate-row"><i style="background:var(--${tone})"></i><div><b>${subject}</b><span>${meta}</span></div><small>${age}</small></div>`;

const mobile = `<style>
.slate{height:100vh;display:flex;flex-direction:column;background:var(--surface);color:var(--text);font:15px/1.4 var(--font-body)}
.slate-bar{display:flex;justify-content:space-between;align-items:center;padding:16px 16px 0;color:var(--accent)}
.slate h1{margin:6px 16px 0;font:600 28px/1.2 var(--font-display)}
.slate-segments{display:grid;grid-template-columns:repeat(3,1fr);gap:2px;margin:14px 16px 6px;padding:2px;border-radius:10px;background:color-mix(in oklch, var(--text) 8%, transparent);font:500 13px/1 var(--font-body);text-align:center}
.slate-segments span{padding:11px 0;border-radius:8px;color:var(--muted)}
.slate-segments .is-current{background:var(--surface);color:var(--text);box-shadow:var(--shadow)}
.slate-group{padding:14px 16px 6px;font:500 12px/1 var(--font-body);color:var(--muted)}
.slate-row{display:flex;align-items:center;gap:12px;min-height:56px;margin-left:16px;padding:8px 16px 8px 0;border-bottom:1px solid var(--line)}
.slate-row i{flex:none;width:8px;height:8px;border-radius:50%}
.slate-row div{flex:1;min-width:0}
.slate-row b{display:block;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.slate-row span,.slate-row small{font-size:13px;color:var(--muted)}
.slate-tabs{margin-top:auto;display:grid;grid-template-columns:repeat(4,1fr);padding:8px 8px 26px;border-top:1px solid var(--line);background:var(--background);font:500 11px/1 var(--font-body);color:var(--muted);text-align:center}
.slate-tabs span{display:flex;flex-direction:column;align-items:center;gap:5px}
.slate-tabs .is-current{color:var(--accent)}
</style>
<div class="slate" data-aegis-layer-name="Ticket list">
  <div class="slate-bar"><aegis-icon name="adjustments-horizontal" size="24"></aegis-icon><aegis-icon name="edit" size="24"></aegis-icon></div>
  <h1>Unassigned</h1>
  <div class="slate-segments" data-aegis-layer-name="Filter"><span class="is-current">Open 7</span><span>Waiting 2</span><span>Solved</span></div>
  <div class="slate-group">Reply due within the hour</div>
  ${item("Invoice shows last year's VAT rate", "Ines Duarte · High", "accent", "8m")}
  ${item("Can't invite from a second domain", "Tomas Reyes · Normal", "accent", "21m")}
  <div class="slate-group">Earlier today</div>
  ${item("Export to CSV stops at 5,000 rows", "Aiko Mori · Waiting on customer", "warning", "1h")}
  ${item("Webhook retries arrive out of order", "Dev Patel · High", "accent", "2h")}
  ${item("Change the billing contact", "Lena Fischer · Low", "accent", "3h")}
  ${item("SSO login loops back to sign-in", "Omar Haddad · Urgent", "danger", "5h")}
  <nav class="slate-tabs" data-aegis-layer-name="Tab bar"><span class="is-current"><aegis-icon name="inbox" size="24"></aegis-icon>Inbox</span><span><aegis-icon name="layout-list" size="24"></aegis-icon>Views</span><span><aegis-icon name="search" size="24"></aegis-icon>Search</span><span><aegis-icon name="user-circle" size="24"></aegis-icon>You</span></nav>
</div>`;

export const quietSlate: StyleExamplePair = {
  web: { name: "Support inbox · tickets", summary: "A support inbox: a 232px sidebar with counts, a 48px toolbar, a filter row, a 36px-row table with a selected row and a detail panel with a focused reply field.", width: 1200, height: 760, html: web },
  mobile: { name: "Support inbox · list", summary: "The inbox on a phone: a large title, a segmented filter, grouped two-line rows with status dots and a four-icon tab bar.", width: 390, height: 844, html: mobile },
};
