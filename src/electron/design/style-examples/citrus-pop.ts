import type { StyleExamplePair } from "./types";

const stepper = (count: number, compact: boolean) => {
  const plus = `<i class="is-plus"><aegis-icon name="plus" size="16"></aegis-icon></i>`;
  if (!count) return `<span class="zest-stepper">${plus}</span>`;
  // A phone tile is too narrow for the full stepper: the count takes the place of the plus.
  if (compact) return `<span class="zest-stepper"><i class="is-plus">${count}</i></span>`;
  return `<span class="zest-stepper"><i><aegis-icon name="minus" size="16"></aegis-icon></i>${count}${plus}</span>`;
};

const tile = (tint: string, name: string, note: string, price: string, count = 0, badge = "", compact = false) =>
  `<article class="zest-tile" style="background:${tint}">${badge ? `<span class="zest-badge">${badge}</span>` : ""}<h3>${name}</h3><p>${note}</p><div><b>${price}</b>${stepper(count, compact)}</div></article>`;

const WARM = "color-mix(in oklch, var(--accent) 16%, var(--surface))";
const PALE = "color-mix(in oklch, var(--accent) 8%, var(--surface))";
const INK = "color-mix(in oklch, var(--text) 6%, var(--surface))";

const shared = `
.zest-chip{display:inline-flex;align-items:center;flex:none;height:40px;padding:0 18px;border-radius:999px;background:var(--surface);font:500 15px/1 var(--font-body)}
.zest-chip.is-on{background:var(--text);color:var(--background)}
.zest-tile{position:relative;display:flex;flex-direction:column;padding:20px;border-radius:var(--radius)}
.zest-tile h3{margin:0;font:700 21px/1.15 var(--font-display)}
.zest-tile p{margin:6px 0 0;font-size:14px;line-height:1.4;color:var(--muted)}
.zest-tile div{margin-top:auto;display:flex;align-items:center;justify-content:space-between}
.zest-tile b{font:700 26px/1 var(--font-display);font-variant-numeric:tabular-nums}
.zest-stepper{display:inline-flex;align-items:center;gap:10px;font:700 16px/1 var(--font-body);font-variant-numeric:tabular-nums}
.zest-stepper i{display:grid;place-items:center;width:36px;height:36px;border-radius:50%;background:var(--surface);font-style:normal}
.zest-stepper .is-plus{background:var(--text);color:var(--background)}
.zest-badge{align-self:flex-start;margin-bottom:10px;padding:5px 9px;border-radius:999px;background:var(--text);color:var(--background);font:700 11px/1 var(--font-body)}
.zest-pay{display:flex;align-items:center;justify-content:space-between;height:52px;padding:0 22px;border:0;border-radius:999px;background:var(--accent);color:var(--on-accent);font:700 16px/1 var(--font-body);font-variant-numeric:tabular-nums}`;

const web = `<style>${shared}
.zest{height:100vh;display:flex;flex-direction:column;background:var(--background);color:var(--text);font:16px/1.5 var(--font-body)}
.zest-top{display:flex;align-items:center;gap:28px;height:72px;padding:0 40px;font-weight:500}
.zest-brand{margin-right:auto;font:800 28px/1 var(--font-display);letter-spacing:-.03em}
.zest-cart{display:inline-flex;align-items:center;gap:8px;height:40px;padding:0 16px;border-radius:999px;background:var(--text);color:var(--background)}
.zest-body{flex:1;display:grid;grid-template-columns:1fr 340px;gap:32px;padding:8px 40px 32px;min-height:0}
.zest-menu{display:flex;flex-direction:column;min-width:0}
.zest h1{margin:0;font:700 68px/.98 var(--font-display);letter-spacing:-.02em}
.zest-sub{margin:12px 0 0;color:var(--muted)}
.zest-chips{display:flex;gap:8px;margin:24px 0 20px}
.zest-grid{flex:1;display:grid;grid-template-columns:repeat(3,1fr);grid-template-rows:1fr 1fr;gap:20px}
.zest-order{display:flex;flex-direction:column;gap:16px;padding:24px;border-radius:var(--radius);background:var(--surface)}
.zest-order h2{margin:0;font:700 22px/1.2 var(--font-display)}
.zest-line{display:flex;gap:12px;font-weight:500}
.zest-line span:first-child{width:22px;font-weight:700}
.zest-line span:last-child{margin-left:auto;font-variant-numeric:tabular-nums}
.zest-pickup{margin-top:auto;display:flex;gap:10px;padding:14px 16px;border-radius:var(--radius-control);background:${PALE};font-size:14px;line-height:1.4}
.zest-total{display:flex;justify-content:space-between;font:700 22px/1 var(--font-display);font-variant-numeric:tabular-nums}
</style>
<div class="zest" data-aegis-layer-name="Lunch menu">
  <header class="zest-top" data-aegis-layer-name="Top bar"><span class="zest-brand">zest</span><a>Menu</a><a>Bundles</a><a>Stores</a><a>Rewards</a><span class="zest-cart"><aegis-icon name="shopping-bag" size="18"></aegis-icon>3</span></header>
  <div class="zest-body">
    <main class="zest-menu">
      <h1>Lunch, squeezed in.</h1>
      <p class="zest-sub">Order now, pick up at Mission St in 12 minutes.</p>
      <div class="zest-chips" data-aegis-layer-name="Categories"><span class="zest-chip">All</span><span class="zest-chip is-on">Bowls</span><span class="zest-chip">Wraps</span><span class="zest-chip">Juices</span><span class="zest-chip">Sides</span></div>
      <div class="zest-grid" data-aegis-layer-name="Tiles">
        ${tile(WARM, "Blood orange &amp; farro", "Roasted fennel, feta, mint", "$12.50", 1, "Today's special")}
        ${tile(INK, "Miso salmon rice", "Cucumber, edamame, sesame", "$14.00", 1)}
        ${tile(PALE, "Charred corn &amp; lime", "Black beans, avocado, cotija", "$11.50")}
        ${tile(PALE, "Green goddess", "Kale, quinoa, soft egg", "$11.00")}
        ${tile(WARM, "Harissa chicken", "Couscous, yogurt, pickled onion", "$13.50")}
        ${tile(INK, "Peanut noodle crunch", "Cabbage, carrot, chili oil", "$12.00")}
      </div>
    </main>
    <aside class="zest-order" data-aegis-layer-name="Order summary">
      <h2>Your order</h2>
      <div class="zest-line"><span>1</span><span>Blood orange &amp; farro</span><span>$12.50</span></div>
      <div class="zest-line"><span>1</span><span>Miso salmon rice</span><span>$14.00</span></div>
      <div class="zest-line"><span>1</span><span>Ginger lemonade</span><span>$5.00</span></div>
      <div class="zest-pickup"><aegis-icon name="clock" size="18"></aegis-icon><span><b>Ready at 12:42</b><br>Mission St · counter pickup</span></div>
      <div class="zest-total"><span>Total</span><span>$31.50</span></div>
      <button class="ds-button zest-pay"><span>3 items</span><span>Checkout · $31.50</span></button>
    </aside>
  </div>
</div>`;

const mobile = `<style>${shared}
.zest{height:100vh;display:flex;flex-direction:column;background:var(--background);color:var(--text);font:16px/1.45 var(--font-body)}
.zest-top{display:flex;align-items:center;justify-content:space-between;padding:22px 20px 0}
.zest-brand{font:800 26px/1 var(--font-display);letter-spacing:-.03em}
.zest-store{display:inline-flex;align-items:center;gap:6px;height:36px;padding:0 12px;border-radius:999px;background:var(--surface);font:500 14px/1 var(--font-body)}
.zest h1{margin:18px 20px 0;font:700 36px/1 var(--font-display);letter-spacing:-.02em}
.zest-chips{display:flex;gap:8px;margin:18px 0 16px;padding-left:20px;overflow-x:auto;scrollbar-width:none}
.zest-grid{flex:1;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));grid-template-rows:repeat(2,minmax(0,1fr));gap:12px;padding:0 20px;min-height:0}
.zest-grid .zest-tile{padding:16px}
.zest-grid h3{font-size:18px}
.zest-grid b{font-size:22px}
.zest-foot{padding:14px 20px 10px}
.zest-foot .zest-pay{width:100%}
.zest-tabs{display:grid;grid-template-columns:repeat(4,1fr);padding:8px 8px 26px;font:500 11px/1 var(--font-body);color:var(--muted);text-align:center}
.zest-tabs span{display:flex;flex-direction:column;align-items:center;gap:5px}
.zest-tabs .is-current{color:var(--text)}
</style>
<div class="zest" data-aegis-layer-name="Lunch menu">
  <header class="zest-top"><span class="zest-brand">zest</span><span class="zest-store"><aegis-icon name="map-pin" size="16"></aegis-icon>Mission St · 12 min</span></header>
  <h1>Lunch, squeezed in.</h1>
  <div class="zest-chips" data-aegis-layer-name="Categories"><span class="zest-chip">All</span><span class="zest-chip is-on">Bowls</span><span class="zest-chip">Wraps</span><span class="zest-chip">Juices</span><span class="zest-chip">Sides</span></div>
  <div class="zest-grid" data-aegis-layer-name="Tiles">
    ${tile(WARM, "Blood orange &amp; farro", "Fennel, feta, mint", "$12.50", 1, "Today's special", true)}
    ${tile(INK, "Miso salmon rice", "Cucumber, edamame", "$14.00", 1, "", true)}
    ${tile(PALE, "Charred corn &amp; lime", "Black beans, avocado", "$11.50")}
    ${tile(WARM, "Harissa chicken", "Couscous, yogurt", "$13.50")}
  </div>
  <div class="zest-foot"><button class="ds-button zest-pay"><span>3 items</span><span>View order · $31.50</span></button></div>
  <nav class="zest-tabs" data-aegis-layer-name="Tab bar"><span class="is-current"><aegis-icon name="tools-kitchen-2" variant="filled" size="24"></aegis-icon>Menu</span><span><aegis-icon name="gift" size="24"></aegis-icon>Rewards</span><span><aegis-icon name="receipt" size="24"></aegis-icon>Orders</span><span><aegis-icon name="user" size="24"></aegis-icon>You</span></nav>
</div>`;

export const citrusPop: StyleExamplePair = {
  web: { name: "Lunch ordering · menu", summary: "A lunch counter's menu: a loud headline with category chips, a three-column grid of tinted tiles with prices and steppers, and a sticky order summary ending in the orange pill.", width: 1200, height: 760, html: web },
  mobile: { name: "Lunch ordering · menu", summary: "The menu on a phone: tiles two to a row, chips that scroll sideways and a full-width orange bar with count and total above the tab bar.", width: 390, height: 844, html: mobile },
};
