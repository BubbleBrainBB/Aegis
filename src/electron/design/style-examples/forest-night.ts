import type { StyleExamplePair } from "./types";

const web = `<style>
.dusk{height:100vh;display:grid;grid-template-columns:200px 1fr 320px;grid-template-rows:1fr 64px;background:var(--background);color:color-mix(in oklch, var(--text) 90%, transparent);font:15px/1.55 var(--font-body)}
.dusk-rail{display:flex;flex-direction:column;gap:18px;padding:36px 28px;color:var(--muted)}
.dusk-brand{margin-bottom:22px;font:500 22px/1 var(--font-display);color:var(--text)}
.dusk-rail .is-current{color:var(--text)}
.dusk-focus{display:flex;flex-direction:column;margin:24px 0;padding:48px;border-radius:var(--radius);background:var(--surface)}
.dusk-label{font:500 12px/1 var(--font-body);letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.dusk-focus h1{margin:18px 0 0;max-width:520px;font:400 52px/1.05 var(--font-display);letter-spacing:-.01em;color:var(--text)}
.dusk-focus p{margin:16px 0 0;color:var(--muted)}
.dusk-chips{display:flex;gap:10px;margin-top:28px}
.dusk-chip{display:inline-flex;align-items:center;height:36px;padding:0 14px;border:1px solid var(--line);border-radius:999px;font-size:14px}
.dusk-chip.is-on{border-color:var(--accent);background:color-mix(in oklch, var(--accent) 16%, transparent)}
.dusk-player{margin-top:auto;display:flex;align-items:center;gap:20px}
.dusk-play{display:grid;place-items:center;flex:none;width:56px;height:56px;border:0;border-radius:50%;background:var(--accent);color:var(--background)}
.dusk-ghost{color:color-mix(in oklch, var(--text) 80%, transparent)}
.dusk-track{flex:1;position:relative;height:4px;border-radius:2px;background:var(--line)}
.dusk-track i{position:absolute;inset:0 62% 0 0;border-radius:2px;background:var(--accent)}
.dusk-track b{position:absolute;left:38%;top:-5px;width:14px;height:14px;margin-left:-7px;border-radius:50%;background:var(--text)}
.dusk-time{font-variant-numeric:tabular-nums;color:var(--muted);font-size:13px}
.dusk-next{display:flex;flex-direction:column;padding:48px 32px 0 36px}
.dusk-row{display:flex;align-items:center;gap:14px;height:56px;margin:0 -12px;padding:0 12px;border-radius:var(--radius-control)}
.dusk-row div{flex:1;min-width:0}
.dusk-row b{display:block;font-weight:500;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dusk-row span{font-size:13px;color:var(--muted)}
.dusk-row.is-current{background:var(--raised)}
.dusk-row.is-current svg{color:var(--accent)}
.dusk-bar{grid-column:1/-1;display:flex;align-items:center;gap:16px;padding:0 28px;border-top:1px solid var(--line);font-size:14px;color:var(--muted)}
.dusk-bar b{font-weight:500;color:var(--text)}
</style>
<div class="dusk" data-aegis-layer-name="Listening room">
  <nav class="dusk-rail" data-aegis-layer-name="Rail"><span class="dusk-brand">Understory</span><a class="is-current">Listen</a><a>Places</a><a>Collections</a><a>Downloads</a><a>Sleep timer</a></nav>
  <main class="dusk-focus" data-aegis-layer-name="Now playing">
    <span class="dusk-label">Now playing</span>
    <h1>Rain on a tin roof, Hoh Valley</h1>
    <p>Recorded at dusk on the Olympic Peninsula · 42 minutes · no voices, no music</p>
    <div class="dusk-chips"><span class="dusk-chip">Loop</span><span class="dusk-chip is-on">Fade out in 30 min</span><span class="dusk-chip">Mix with a wood fire</span></div>
    <div class="dusk-player"><aegis-icon class="dusk-ghost" name="player-skip-back" size="22"></aegis-icon><button class="ds-button dusk-play"><aegis-icon name="player-pause" variant="filled" size="24"></aegis-icon></button><aegis-icon class="dusk-ghost" name="player-skip-forward" size="22"></aegis-icon><span class="dusk-time">16:04</span><div class="dusk-track"><i></i><b></b></div><span class="dusk-time">42:10</span></div>
  </main>
  <aside class="dusk-next" data-aegis-layer-name="Up next">
    <span class="dusk-label" style="margin-bottom:14px">Tonight's walk</span>
    <div class="dusk-row is-current"><div><b>Rain on a tin roof</b><span>Hoh Valley · 42 min</span></div><aegis-icon name="volume" size="18"></aegis-icon></div>
    <div class="dusk-row"><div><b>Creek under cedar</b><span>Sol Duc · 38 min</span></div></div>
    <div class="dusk-row"><div><b>Owls after midnight</b><span>Quinault · 55 min</span></div></div>
    <div class="dusk-row"><div><b>Tide pulling out</b><span>Rialto Beach · 61 min</span></div></div>
    <div class="dusk-row"><div><b>First birds, 5 a.m.</b><span>Lake Crescent · 24 min</span></div></div>
  </aside>
  <footer class="dusk-bar" data-aegis-layer-name="Timer bar"><aegis-icon name="moon" size="18"></aegis-icon><b>Sleep timer</b><span>Fades out at 22:58 · 28 minutes left</span><span style="margin-left:auto">Stop timer</span></footer>
</div>`;

const mobile = `<style>
.dusk{height:100vh;display:flex;flex-direction:column;background:var(--background);color:color-mix(in oklch, var(--text) 90%, transparent);font:16px/1.5 var(--font-body)}
.dusk-label{font:500 12px/1 var(--font-body);letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.dusk-top{padding:30px 24px 0}
.dusk h1{margin:10px 0 0;font:400 32px/1.1 var(--font-display);color:var(--text)}
.dusk-ring{position:relative;align-self:center;width:232px;height:232px;margin-top:26px}
.dusk-ring svg{width:100%;height:100%;transform:rotate(-90deg)}
.dusk-ring div{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px}
.dusk-ring b{font:400 56px/1 var(--font-display);color:var(--text);font-variant-numeric:tabular-nums}
.dusk-ring span{font-size:14px;color:var(--muted)}
.dusk-chips{display:flex;justify-content:center;gap:8px;margin-top:24px}
.dusk-chip{display:inline-flex;align-items:center;height:40px;padding:0 14px;border:1px solid var(--line);border-radius:999px;font-size:15px}
.dusk-chip.is-on{border-color:var(--accent);background:color-mix(in oklch, var(--accent) 16%, transparent)}
.dusk-player{display:flex;justify-content:center;align-items:center;gap:36px;margin-top:22px}
.dusk-play{display:grid;place-items:center;width:64px;height:64px;border:0;border-radius:50%;background:var(--accent);color:var(--background)}
.dusk-sheet{margin-top:auto;padding:20px 24px 4px;border-radius:20px 20px 0 0;background:var(--surface)}
.dusk-row{display:flex;align-items:center;min-height:60px}
.dusk-row div{flex:1}
.dusk-row b{display:block;font-weight:500;color:var(--text)}
.dusk-row span{font-size:14px;color:var(--muted)}
.dusk-row.is-current svg{color:var(--accent)}
.dusk-tabs{display:grid;grid-template-columns:repeat(3,1fr);padding:10px 0 28px;background:var(--surface);border-top:1px solid var(--line);color:var(--muted);text-align:center}
.dusk-tabs .is-current{color:var(--accent)}
</style>
<div class="dusk" data-aegis-layer-name="Wind down">
  <header class="dusk-top"><span class="dusk-label">Tonight</span><h1>Wind down by half past ten</h1></header>
  <div class="dusk-ring" data-aegis-layer-name="Timer"><svg viewBox="0 0 100 100" fill="none" stroke-width="3"><circle cx="50" cy="50" r="46" stroke="var(--line)"/><circle cx="50" cy="50" r="46" stroke="var(--accent)" stroke-linecap="round" stroke-dasharray="289" stroke-dashoffset="110"/></svg><div><b>28:14</b><span>until it fades out</span></div></div>
  <div class="dusk-chips"><span class="dusk-chip">15 min</span><span class="dusk-chip is-on">30 min</span><span class="dusk-chip">45 min</span><span class="dusk-chip">Until morning</span></div>
  <div class="dusk-player"><aegis-icon name="player-skip-back" size="26"></aegis-icon><button class="ds-button dusk-play"><aegis-icon name="player-pause" variant="filled" size="28"></aegis-icon></button><aegis-icon name="player-skip-forward" size="26"></aegis-icon></div>
  <section class="dusk-sheet" data-aegis-layer-name="Up next">
    <span class="dusk-label">Tonight's walk</span>
    <div class="dusk-row is-current" style="margin-top:6px"><div><b>Rain on a tin roof</b><span>Hoh Valley · 42 min</span></div><aegis-icon name="volume" size="20"></aegis-icon></div>
    <div class="dusk-row"><div><b>Creek under cedar</b><span>Sol Duc · 38 min</span></div></div>
  </section>
  <nav class="dusk-tabs" data-aegis-layer-name="Tab bar"><span class="is-current"><aegis-icon name="headphones" size="26"></aegis-icon></span><span><aegis-icon name="map-pin" size="26"></aegis-icon></span><span><aegis-icon name="bookmark" size="26"></aegis-icon></span></nav>
</div>`;

export const forestNight: StyleExamplePair = {
  web: { name: "Field recordings · player", summary: "A listening room: a rail of words, one focal panel with a serif title, option chips and a sage play control, a quiet list beside it and a timer bar along the bottom.", width: 1200, height: 760, html: web },
  mobile: { name: "Field recordings · sleep timer", summary: "The player on a phone: the timer ring fills the top half, duration chips, a 64px sage control and a sheet with the next recordings.", width: 390, height: 844, html: mobile },
};
