// The HTML layer: crisp text, buttons and panels drawn over the WebGL scene.
// It never takes input itself (pointer-events: none); taps go through the game's own input layer.

import { iconSvg } from '../art/icons.js';
import { RELICS } from '../data/relics.js';
import { KEYWORDS, GLASS, BLENDS } from '../data/colors.js';
import { CARDS, cardStats } from '../data/cards.js';
import { ENEMIES } from '../data/enemies.js';
import { eventLayout, shopLayout, rewardLayout, restLayout, deckGrid } from '../sim/game.js';

const CSS = `
.title{z-index:3}
:root{--gilt:#d9b45a;--ink:#24180f;--lead:#1b1a1f;--parch:#f3e7c9}
html,body{margin:0;height:100%;overflow:hidden;background:#0b0a0e;touch-action:none;user-select:none;-webkit-user-select:none;overscroll-behavior:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;position:fixed;inset:0;width:100%}
canvas.gl{position:fixed;left:0;top:0;width:100%;height:100%;display:block;touch-action:none;outline:none}
#hud{position:fixed;inset:0;pointer-events:none;font-family:"Palatino Linotype",Palatino,"Book Antiqua",Georgia,serif;color:var(--parch);overflow:hidden;z-index:2}
#hud *{box-sizing:border-box}
.ab{position:absolute}
.btn{position:absolute;display:flex;flex-direction:column;align-items:center;justify-content:center;border-radius:12px;font-variant:small-caps;letter-spacing:.07em;font-weight:700;font-size:19px;line-height:1.05;color:#fff2d2;text-shadow:0 1px 0 #000,0 0 10px rgba(0,0,0,.7);
 background:linear-gradient(160deg,#4a3420 0%,#2a1c12 45%,#1a110a 100%);border:3px solid #0e0a08;box-shadow:inset 0 0 0 2px #a8823a,inset 0 0 0 4px #2a1c10,inset 0 3px 12px rgba(255,220,150,.22),0 5px 14px rgba(0,0,0,.65);transition:transform .08s,opacity .2s,filter .2s}
.btn.gold{background:radial-gradient(ellipse at 50% 28%,#fff0b0 0%,#f2c048 30%,#d08a14 62%,#7a4606 100%);color:#2a1404;text-shadow:0 1px 0 rgba(255,244,210,.7)}
.btn.main{background:radial-gradient(ellipse at 50% 30%,#3a5ab8 0%,#1d3388 55%,#0c1648 100%)}
.btn.end{background:radial-gradient(ellipse at 50% 25%,#ffd88a 0%,#e09a28 45%,#8a4a08 100%);color:#2a1404;text-shadow:0 1px 0 rgba(255,240,200,.6);font-size:20px}
.btn.end.wait{background:linear-gradient(#3a3440,#201c24);color:#b8b0c0;text-shadow:none;filter:saturate(.3)}
.btn.end.pulse{animation:pulse 1.1s ease-in-out infinite}
@keyframes pulse{0%,100%{box-shadow:inset 0 0 0 2px #a8823a,inset 0 0 0 4px #2a1c10,0 0 0 rgba(255,200,90,0),0 5px 14px rgba(0,0,0,.65)}50%{box-shadow:inset 0 0 0 2px #ffe08a,inset 0 0 0 4px #2a1c10,0 0 26px rgba(255,200,90,.85),0 5px 14px rgba(0,0,0,.65)}}
.btn.icon{border-radius:10px;padding:0;background:linear-gradient(#2c2430,#16121a)}
.btn.option{align-items:flex-start;padding:6px 16px;text-align:left;font-size:19px}
.btn.option .det{font-variant:normal;letter-spacing:0;font-weight:400;font-size:15px;color:#e8dcc0;margin-top:3px;text-shadow:0 1px 0 #000}
.btn.service{font-size:16px}
.btn.off{opacity:.42;filter:grayscale(.6)}
.btn.press{transform:scale(.95)}
.btn .price{font-size:15px;font-variant:normal;letter-spacing:0;color:#ffe9a8;margin-top:2px}
.title{position:absolute;left:0;right:0;text-align:center;font-variant:small-caps;letter-spacing:.12em;font-weight:700;color:#f6dc8c;
 text-shadow:0 2px 0 #2a1a06,0 0 18px rgba(255,190,80,.45),0 0 2px #000}
.big{font-size:44px;letter-spacing:.16em}
.sub{position:absolute;left:0;right:0;text-align:center;font-size:16px;color:#e9dfc8;font-style:italic;text-shadow:0 1px 2px #000}
.panel{position:absolute;padding:12px 16px;border-radius:12px;background:linear-gradient(180deg,rgba(28,22,34,.94),rgba(14,11,18,.96));border:2px solid #0a080c;box-shadow:inset 0 0 0 1px #7a6230,0 6px 20px rgba(0,0,0,.6);font-size:16px;line-height:1.35;color:#efe4cc}
.panel h3{margin:0 0 4px;font-variant:small-caps;letter-spacing:.08em;font-size:19px;color:#f6dc8c}
.panel .kw{margin-top:6px;font-size:14px;color:#cfc3a8}
.panel .kw b{color:#f0d890;font-variant:small-caps;letter-spacing:.05em}
#top{position:absolute;display:flex;align-items:center;gap:12px;font-size:17px;font-weight:700;text-shadow:0 1px 0 #000,0 0 6px rgba(0,0,0,.8)}
.chip{display:flex;align-items:center;gap:5px;padding:3px 9px 3px 5px;border-radius:20px;background:rgba(10,8,14,.62);border:1px solid rgba(217,180,90,.35);height:32px;white-space:nowrap}
.relics{position:absolute;display:flex;gap:4px;flex-wrap:wrap}
.relic{width:30px;height:30px;border-radius:50%;display:flex;align-items:center;justify-content:center;border:2px solid #0e0a08;box-shadow:inset 0 0 0 1px rgba(255,230,160,.55),0 2px 6px rgba(0,0,0,.6)}
.banner{position:absolute;left:0;right:0;text-align:center;font-variant:small-caps;font-weight:700;letter-spacing:.2em;color:#fff0c8;font-size:30px;text-shadow:0 0 22px rgba(255,200,100,.9),0 2px 0 #2a1806;opacity:0;transition:opacity .25s}
.tip{position:absolute;font-size:15px;line-height:1.3}
.price{position:absolute;text-align:center;font-weight:700;font-size:16px;color:#ffe08a;text-shadow:0 1px 0 #000,0 0 6px #000;display:flex;align-items:center;justify-content:center;gap:4px}
.price.no{color:#c88a7a}
.legend{position:absolute;display:flex;flex-wrap:wrap;justify-content:center;gap:4px 12px;font-size:14px;color:#e2d6bc;text-shadow:0 1px 0 #000}
.legend span{display:flex;align-items:center;gap:4px}
.seam{position:absolute;padding:4px 12px;border-radius:16px;font-weight:700;font-size:16px;white-space:nowrap;background:rgba(12,9,16,.82);border:2px solid #000;box-shadow:0 0 14px var(--c),inset 0 0 0 1px var(--c);color:#fff;text-shadow:0 1px 0 #000;transform:translate(-50%,-50%)}
.stats{position:absolute;left:50%;transform:translateX(-50%);width:max-content;max-width:calc(100% - 24px);display:flex;justify-content:center;gap:18px;flex-wrap:wrap;font-size:16px;color:#efe2c4;text-shadow:0 1px 0 #000;background:rgba(10,8,14,.8);padding:10px 20px;border-radius:14px;border:1px solid rgba(217,180,90,.4);box-shadow:0 6px 20px rgba(0,0,0,.6)}
.stats b{color:#ffd970;font-size:22px;display:block;text-align:center}
.stats>div{text-align:center}
.stats.grid{display:grid;grid-template-columns:repeat(3,auto);gap:10px 18px}
.hint{position:absolute;left:50%;transform:translateX(-50%);width:max-content;max-width:calc(100% - 20px);white-space:nowrap;padding:5px 14px;border-radius:18px;background:rgba(12,9,16,.8);border:1px solid rgba(255,214,120,.55);box-shadow:0 0 16px rgba(255,190,80,.25);text-align:center;font-size:16px;color:#fff4d8;font-weight:700;text-shadow:0 1px 0 #000,0 0 12px rgba(0,0,0,.9);font-variant:small-caps;letter-spacing:.06em}
.loading{position:absolute;left:50%;top:60%;width:200px;margin-left:-100px;height:8px;border-radius:4px;background:#1a1620;border:1px solid #5a4a2a;overflow:hidden}
.loading i{display:block;height:100%;background:linear-gradient(90deg,#c8213a,#e8a317,#2a9d4b,#1f4fd1)}
`;

function el(tag, cls, parent) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  (parent || document.body).appendChild(e);
  return e;
}
function setText(e, t) { if (e._t !== t) { e._t = t; e.textContent = t; } }
function setHTML(e, h) { if (e._h !== h) { e._h = h; e.innerHTML = h; } }
function place(e, x, y, w, h) {
  const k = `${x | 0},${y | 0},${w | 0},${h | 0}`;
  if (e._p === k) return;
  e._p = k;
  e.style.left = (x | 0) + 'px'; e.style.top = (y | 0) + 'px';
  if (w !== undefined) e.style.width = (w | 0) + 'px';
  if (h !== undefined) e.style.height = (h | 0) + 'px';
}
function show(e, v) { const d = v ? '' : 'none'; if (e._d !== d) { e._d = d; e.style.display = d; } }

const NODE_NAMES = { fight: ['sword', 'Window', '#e05a5a'], elite: ['mask', 'Elite', '#c06aff'], event: ['question', 'Chapel', '#8ac8ff'], shop: ['bag', 'Cart', '#ffd060'], rest: ['rest', 'Kiln', '#ff9a40'], treasure: ['chest', 'Reliquary', '#ffe08a'], boss: ['rose', 'Rose Eye', '#ff6a8a'] };

export function keywordsIn(text) {
  const out = [];
  for (const k of Object.keys(KEYWORDS)) {
    const re = new RegExp('\\b' + k, 'i');
    if (re.test(text) && !out.includes(k)) out.push(k);
  }
  return out.slice(0, 3);
}

export function relicRoundel(id, size = 30) {
  const r = RELICS[id];
  const c = GLASS[r.color] || GLASS.X;
  return `<div class="relic" style="width:${size}px;height:${size}px;background:radial-gradient(circle at 35% 30%,${c.lit},${c.base} 55%,${c.deep})">${iconSvg(r.icon, '#fff8e0', Math.round(size * 0.62))}</div>`;
}

export class Hud {
  constructor(game) {
    this.G = game;
    const st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);
    this.root = el('div', '', document.body);
    this.root.id = 'hud';
    this.btns = new Map();
    this.top = el('div', '', this.root); this.top.id = 'top';
    this.topRight = el('div', 'ab', this.root);
    this.relicRow = el('div', 'relics', this.root);
    this.title = el('div', 'title', this.root);
    this.sub = el('div', 'sub', this.root);
    this.sub2 = el('div', 'sub', this.root);
    this.panel = el('div', 'panel', this.root);
    this.panel2 = el('div', 'panel', this.root);
    this.banner = el('div', 'banner', this.root);
    this.legend = el('div', 'legend', this.root);
    this.stats = el('div', 'stats', this.root);
    this.seam = el('div', 'seam', this.root);
    this.hint = el('div', 'hint', this.root);
    this.prices = [];
    this.loading = el('div', 'loading', this.root);
    this.loadingBar = el('i', '', this.loading);
    this.bannerUntil = 0;
    this.tipRelic = null;
    for (const e of [this.title, this.sub, this.sub2, this.panel, this.panel2, this.legend, this.stats, this.seam, this.hint]) show(e, false);
  }

  setLoading(f) {
    if (f >= 1) { show(this.loading, false); return; }
    show(this.loading, true);
    this.loadingBar.style.width = Math.round(f * 100) + '%';
  }

  showBanner(text, dur = 1.1) {
    setText(this.banner, text);
    this.bannerUntil = this.G.time + dur;
  }

  price(i) {
    while (this.prices.length <= i) this.prices.push(el('div', 'price', this.root));
    return this.prices[i];
  }

  update(view) {
    const G = this.G, L = G.layout, u = L.u;
    const scr = G.screen;
    const run = G.run;
    // ---------- buttons (all widgets except cards and map nodes, which are drawn in WebGL)
    const ws = G.widgets();
    const seen = new Set();
    const pressed = G.g.mode === 'button' && G.g.widget ? G.g.widget.id : null;
    for (const w of ws) {
      if (w.kind === 'card' || w.kind === 'node') continue;
      seen.add(w.id);
      let b = this.btns.get(w.id);
      if (!b) { b = el('div', 'btn', this.root); this.btns.set(w.id, b); }
      let cls = 'btn' + (w.style ? ' ' + w.style : '') + (w.enabled ? '' : ' off') + (pressed === w.id ? ' press' : '');
      if (w.id === 'end') {
        cls = 'btn end' + (G.enemyPhase || !G.canAct() ? ' wait' : '') + (view.noPlays && G.canAct() ? ' pulse' : '') + (pressed === 'end' ? ' press' : '');
      }
      if (b.className !== cls) b.className = cls;
      place(b, w.x, w.y, w.w, w.h);
      let html;
      if (w.kind === 'relic') {
        const r = RELICS[w.relic];
        html = `${relicRoundel(w.relic, Math.min(w.w, w.h) * 0.62)}<div class="price${run && run.gold < w.price ? ' no' : ''}" style="position:static;margin-top:2px">${w.sold ? 'Sold' : iconSvg('coin', '#ffd060', 15) + w.price}</div>`;
        if (!w.sold && b.className.indexOf('relicbtn') < 0) b.className += ' relicbtn';
        b.style.background = 'none'; b.style.boxShadow = 'none'; b.style.border = 'none';
        b.title = r.name;
      } else if (w.icon && w.style === 'icon') {
        html = iconSvg(w.icon, '#f0dca0', 26);
      } else if (w.style === 'pile') {
        const c = G.combat;
        const n = c ? (w.pile === 'draw' ? c.drawPile.length : c.discard.length) : 0;
        html = `<div style="font-size:13px;opacity:.8">${w.pile === 'draw' ? 'Draw' : 'Used'}</div><div style="font-size:19px">${n}</div>`;
        b.style.background = w.pile === 'draw' ? 'linear-gradient(160deg,#2a3a7a,#141c40)' : 'linear-gradient(160deg,#4a2a3a,#201218)';
      } else {
        html = w.label;
        if (w.icon) html = iconSvg(w.icon, '#ffe0a0', 30) + `<div>${w.label}</div>`;
        if (w.detail) html += `<div class="det">${w.detail}</div>`;
        if (w.price !== undefined && w.style === 'service') html += `<div class="price" style="position:static">${iconSvg('coin', '#ffd060', 15)}${w.price}</div>`;
      }
      setHTML(b, html);
      show(b, true);
    }
    for (const [id, b] of this.btns) if (!seen.has(id)) show(b, false);

    // ---------- top bar
    const inRun = run && scr !== 'title' && scr !== 'over';
    show(this.top, inRun);
    show(this.relicRow, inRun && run.relics.length > 0);
    if (inRun) {
      const c = G.combat;
      const hp = c ? view.disp.php : run.hp;
      const maxHp = c ? c.player.maxHp : run.maxHp;
      const hpCol = hp / maxHp < 0.3 ? '#ff7a6a' : '#ffe4d0';
      const html = `<div class="chip">${iconSvg('heart', '#e83a4a', 22)}<span style="color:${hpCol}">${Math.max(0, Math.round(hp))}/${maxHp}</span></div>` +
        `<div class="chip">${iconSvg('coin', '#ffcf4d', 22)}<span>${run.gold}</span></div>` +
        `<div class="chip">${iconSvg('rose', '#d8c8f0', 20)}<span>${Math.min(10, Math.max(1, run.floor))}/10</span></div>`;
      setHTML(this.top, html);
      let tx = L.top.x + 8, ty = L.top.y + 9;
      if (L.mode === 'wide') { ty = L.top.y + 6; }
      place(this.top, tx, ty);
      const rel = run.relics.map((id) => relicRoundel(id, 28)).join('');
      setHTML(this.relicRow, rel);
      const maxW = L.mode === 'wide' ? L.lancet.x - L.top.x - 16 : L.mode === 'portrait' ? L.inner.w - 130 : 420;
      place(this.relicRow, tx, L.top.y + L.top.h + (L.mode === 'wide' ? -2 : 2), maxW);
      if (L.mode === 'wide') {
        // the window sits in the middle of the top edge; keep the chips to its left
        this.top.style.flexWrap = 'wrap';
        this.top.style.width = Math.max(120, L.lancet.x - L.top.x - 16) + 'px';
        this.top.style.gap = '4px 6px';
      } else { this.top.style.flexWrap = ''; this.top.style.width = ''; this.top.style.gap = ''; }
    }

    // ---------- per-screen text
    let title = '', sub = '', sub2 = '', titleY = 0, big = false, legend = '', statsHtml = '', panelHtml = '', panelRect = null;
    let panel2Html = '', panel2Rect = null, hint = '', hintY = 0;
    const W = L.W, H = L.H;
    if (scr === 'title') {
      title = 'The Glasswright'; big = true;
      titleY = H * (L.mode === 'wide' ? 0.12 : L.mode === 'portrait' ? 0.1 : 0.17);
      sub = 'Mend the cathedral. The glass fights back.';
      sub2 = G.best > 0 ? `Best: ${G.best}` : '';
      if (!view.ready) sub2 = 'Cutting the glass...';
    } else if (scr === 'map') {
      title = 'Choose your path';
      titleY = L.top.y + L.top.h + (L.mode === 'portrait' ? 2 : 0);
      if (L.mode === 'wide') titleY = -100;
      legend = Object.entries(NODE_NAMES).map(([k, v]) => `<span>${iconSvg(v[0], v[2], 18)}${v[1]}</span>`).join('');
    } else if (scr === 'reward' && G.reward) {
      const rl = rewardLayout(L);
      title = G.reward.picked ? '' : 'Choose a pane';
      titleY = rl.titleY - 6;
      sub = `+${G.reward.gold} gold` + (G.reward.relic ? `   \u00b7   Relic: ${RELICS[G.reward.relic].name}` : '');
      this.sub.style.top = (rl.titleY + 30 * u) + 'px';
      if (G.reward.relic) {
        panelHtml = `<h3>${relicRoundel(G.reward.relic, 26).replace('class="relic"', 'class="relic" style="display:inline-flex;vertical-align:middle;margin-right:6px"')}${RELICS[G.reward.relic].name}</h3>${RELICS[G.reward.relic].text}`;
        const pw = Math.min(360, L.inner.w - 24);
        panelRect = [W / 2 - pw / 2, rl.skip.y + rl.skip.h + 12 * u, pw];
        if (L.mode === 'wide') {
          const c2 = rl.cards[2], x = c2.x + c2.w + 16 * u;
          panelRect = [x, c2.y + 10 * u, Math.min(230, W - x - 12 - L.safe.r)];
        }
      }
    } else if (scr === 'shop' && G.shop) {
      const sl = shopLayout(L);
      title = "The Glass Cutter's Cart";
      titleY = sl.titleY - 8;
      G.shop.cards.forEach((it, i) => {
        const r = sl.cards[i];
        const p = this.price(i);
        show(p, !it.sold);
        place(p, r.x, r.y + r.h + 2, r.w, 22);
        p.className = 'price' + (run.gold < it.price ? ' no' : '');
        setHTML(p, iconSvg('coin', '#ffd060', 15) + it.price);
      });
      for (let i = G.shop.cards.length; i < this.prices.length; i++) show(this.prices[i], false);
      const sel = G.shopSel;
      if (sel >= 0) {
        const it = G.shop.cards[sel];
        panelHtml = this.cardTipHtml({ id: it.id, up: false });
        const pw = Math.min(330, L.inner.w - 24);
        panelRect = L.mode === 'portrait' ? [W / 2 - pw / 2, sl.leave.y - 150 * u, pw] : [W - pw - 16, sl.leave.y - 130 * u, pw];
      }
      if (this.tipRelic) {
        panel2Html = `<h3>${RELICS[this.tipRelic].name}</h3>${RELICS[this.tipRelic].text}`;
      }
    } else if (scr === 'event' && G.event) {
      const el2 = eventLayout(L, G.event.def.options.length);
      title = G.event.def.title;
      titleY = el2.textBox.y - (L.mode === 'portrait' ? 6 : 4);
      panelHtml = `<div style="margin-top:22px">${G.event.result ? '<i>' + G.event.result + '</i>' : G.event.def.text}</div>`;
      panelRect = [el2.textBox.x, el2.textBox.y, el2.textBox.w];
      this.title.style.left = el2.textBox.x + 'px';
      this.title.style.right = (W - el2.textBox.x - el2.textBox.w) + 'px';
    } else if (scr === 'rest') {
      const rl = restLayout(L);
      title = 'The Kiln';
      titleY = L.top.y + L.top.h + 34 * u;
      sub = this.G.restDone ? 'The fire settles.' : 'Rest by the fire, or anneal a pane in its heat.';
      this.sub.style.top = (titleY + 40 * u) + 'px';
      void rl;
    } else if (scr === 'treasure' && G.treasure) {
      title = 'A Reliquary';
      titleY = L.top.y + L.top.h + 34 * u;
      if (G.treasure.opened && G.treasure.relic) {
        const r = RELICS[G.treasure.relic];
        panelHtml = `<h3>${relicRoundel(G.treasure.relic, 26).replace('class="relic"', 'class="relic" style="display:inline-flex;vertical-align:middle;margin-right:6px"')}${r.name}</h3>${r.text}<div class="kw">+${G.treasure.gold} gold</div>`;
        const pw = Math.min(340, L.inner.w - 24);
        const rl = restLayout(L);
        panelRect = [W / 2 - pw / 2, rl.a.y + 70 * u, pw];
      }
    } else if (scr === 'over' && G.endInfo) {
      const e = G.endInfo;
      big = true;
      title = e.won ? 'The Cathedral Is Mended' : 'The Light Fades';
      titleY = H * (L.mode === 'wide' ? 0.06 : 0.08);
      sub = e.won ? 'The Rose Eye closes. Morning pours through every window.' : `You fell on floor ${e.floor}.`;
      this.sub.style.top = (titleY + (L.mode === 'wide' ? 54 : 70) * u) + 'px';
      statsHtml = `<div><b>${e.score}</b>score</div><div><b>${e.floor}</b>floor</div><div><b>${e.kills}</b>glass mended</div><div><b>${e.radiances}</b>radiances</div><div><b>${e.blends}</b>blends</div>`;
      statsHtml += `<div><b>${e.isBest ? '\u2605' : e.best}</b>${e.isBest ? 'new best!' : 'best'}</div>`;
    } else if (scr === 'combat' && G.combat) {
      const c = G.combat;
      // tooltip for the held or selected card
      const uid = G.g.mode === 'hand' || G.g.mode === 'drag' ? G.g.uid : G.selected >= 0 ? G.selected : G.g.hover;
      const inst = c.hand.find((h) => h.uid === uid);
      if (inst && (G.g.mode === 'hand' || G.selected >= 0 || (G.g.hover >= 0 && G.g.mode !== 'drag'))) {
        panelHtml = this.cardTipHtml(inst, c);
        const pw = Math.min(300, L.inner.w - 24);
        if (L.mode === 'portrait') panelRect = [W / 2 - pw / 2, L.lancet.y + L.lancet.h + 8, pw];
        else if (L.mode === 'wide') panelRect = [W - pw - 12, L.top.y + 50, Math.min(pw, 230)];
        else panelRect = [W - pw - 24, L.lancet.y + 10, pw];
      }
      // enemy info after a tap
      if (view.enemyTip && G.time - view.enemyTip.t < 2.6) {
        const e = c.enemies[view.enemyTip.idx];
        if (e && e.alive) {
          const info = c.intentInfo(e);
          const st = [];
          for (const k of ['ivy', 'crack', 'dim', 'temper', 'thorns']) if (e[k] > 0) st.push(`${k[0].toUpperCase() + k.slice(1)} ${e[k]}`);
          if (e.iris) st.push(`Shrugs off ${GLASS[e.iris].name}: half damage from it`);
          panel2Html = `<h3>${ENEMIES[e.id].name}</h3>${info ? 'Next: <b>' + info.name + '</b>. ' + describeMove(info) : ''}${st.length ? '<div class="kw">' + st.join(' \u00b7 ') + '</div>' : ''}`;
          const pw = Math.min(290, L.inner.w - 24);
          panel2Rect = [Math.max(8, Math.min(W - pw - 8, view.enemyTip.x - pw / 2)), Math.max(L.top.y + L.top.h, view.enemyTip.y), pw];
        }
      }
      // first fight: show what to do
      const hy = L.lancet.y + L.lancet.h + (L.mode === 'wide' ? 30 : 54) * u;
      if (G.canAct() && G.g.mode !== 'drag' && G.g.mode !== 'hand' && !view.fxPending) {
        if (G.tutorial && !G.hint.dragShown) { hint = 'Drag a pane up into the window'; hintY = hy; }
        else if (G.tutorialFight && c.window.length >= 1 && c.window.length <= 2 && c.turn <= 2) { hint = 'Same color Deepens, new color Blends'; hintY = hy; }
        else if (G.tutorialFight && c.window.length >= 3) { hint = 'Fill every slot for Radiance'; hintY = hy; }
        if (view.noPlays && c.turn <= 3 && c.hand.length > 0 && (G.tutorialFight || G.runs <= 1)) { hint = 'Out of Light: End Turn'; hintY = hy; }
      }
    }
    if (G.overlay && G.overlay.kind === 'deck') {
      const o = G.overlay;
      const list = G.deckList();
      const n = list.length;
      title = o.pile === 'draw' ? `Draw pile (${n})` : o.pile === 'discard' ? `Used panes (${n})` : o.pile ? `Shattered (${n})` : o.purpose === 'upgrade' ? 'Anneal which pane?' : o.purpose === 'remove' ? 'Remove which pane?' : `Your panes (${n})`;
      titleY = L.top.y + L.top.h + 4; big = false;
      sub = ''; sub2 = ''; legend = ''; statsHtml = ''; panelHtml = ''; panel2Html = ''; hint = '';
      if (o.sel >= 0 && list[o.sel]) {
        panelHtml = this.cardTipHtml(list[o.sel], null);
        const pw = Math.min(320, L.inner.w - 24);
        panelRect = [W / 2 - pw / 2, H - L.safe.b - 76 * u - 150, pw];
      }
    }
    if (this.tipRelic && scr !== 'shop') this.tipRelic = null;

    // title
    show(this.title, !!title);
    if (title) {
      setText(this.title, title);
      this.title.className = 'title' + (big ? ' big' : '');
      this.title.style.top = titleY + 'px';
      const wrap = big && L.mode === 'portrait' && title.length > 16;
      const fs = big ? Math.min(52 * u, (W * 0.9) / ((wrap ? title.length / 2 + 2 : title.length) * 0.8)) : Math.min(28 * u, (W * 0.94) / (title.length * 0.62));
      this.title.style.fontSize = Math.max(19, fs) + 'px';
      this.title.style.whiteSpace = wrap ? 'normal' : 'nowrap';
      this.title.style.lineHeight = '1.1';
      if (scr !== 'event') { this.title.style.left = '0px'; this.title.style.right = '0px'; }
    }
    show(this.sub, !!sub);
    if (sub) {
      setText(this.sub, sub);
      if (scr === 'title' || scr === 'over') this.sub.style.top = (this.title.offsetTop + this.title.offsetHeight + 6) + 'px';
      this.sub.style.fontSize = Math.max(14, 17 * Math.min(1.2, u)) + 'px';
    }
    show(this.sub2, !!sub2);
    if (sub2) {
      setText(this.sub2, sub2);
      const y = scr === 'title' ? H * G.startAt() + 44 * u : scr === 'over' ? H * 0.8 - 66 * u : 0;
      this.sub2.style.top = y + 'px';
    }
    show(this.legend, !!legend && L.mode !== 'wide');
    if (legend) { setHTML(this.legend, legend); place(this.legend, 8, L.H - L.safe.b - 52 * Math.min(1, u) + (L.mode === 'portrait' ? 0 : 0), W - 16); }
    show(this.stats, !!statsHtml);
    if (statsHtml) { setHTML(this.stats, statsHtml); this.stats.classList.toggle('grid', W < 520); this.stats.style.top = (H * (L.mode === 'wide' ? 0.42 : 0.47)) + 'px'; }
    show(this.panel, !!panelHtml && !!panelRect);
    if (panelHtml && panelRect) { setHTML(this.panel, panelHtml); place(this.panel, panelRect[0], panelRect[1], panelRect[2]); this.panel.style.height = ''; }
    show(this.panel2, !!panel2Html);
    if (panel2Html) {
      setHTML(this.panel2, panel2Html);
      if (panel2Rect) place(this.panel2, panel2Rect[0], panel2Rect[1], panel2Rect[2]);
      else { const pw = Math.min(300, L.inner.w - 24); place(this.panel2, W / 2 - pw / 2, L.H * 0.12, pw); }
    }
    show(this.hint, !!hint);
    if (hint) { setText(this.hint, hint); this.hint.style.top = hintY + 'px'; this.hint.style.opacity = String(0.65 + 0.35 * Math.sin(G.time * 4)); }
    if (scr !== 'shop') for (const p of this.prices) show(p, false);

    // seam preview while dragging
    const sp = view.seamPreview;
    show(this.seam, !!sp);
    if (sp) {
      setHTML(this.seam, sp.html);
      this.seam.style.setProperty('--c', sp.color);
      place(this.seam, sp.x, sp.y);
    }

    // banner
    const bo = G.time < this.bannerUntil && (scr === 'combat' || scr === 'map') && !G.g.mode ? 1 : 0;
    this.banner.style.opacity = String(bo);
    this.banner.style.top = (L.mode === 'wide' ? L.H * 0.42 : L.H * 0.4) + 'px';
    this.banner.style.fontSize = Math.max(22, 32 * Math.min(1.3, u)) + 'px';
  }

  cardTipHtml(inst, combat) {
    const st = cardStats(inst);
    const col = GLASS[st.color];
    let text = st.text;
    const nums = combat ? combat.displayNumbers(inst, false) : st.n.map((n) => ({ v: n[1], base: n[1] }));
    text = text.replace(/\{(\d)\}/g, (m, i) => `<b>${nums[+i] ? nums[+i].v : '?'}</b>`);
    const kws = keywordsIn(st.text + (st.color !== 'S' ? '' : ''));
    if (!kws.includes('Deepen') && st.color !== 'S' && st.color !== 'X') kws.push('Deepen');
    const kwHtml = kws.slice(0, 3).map((k) => `<div class="kw"><b>${k}</b>: ${KEYWORDS[k]}</div>`).join('');
    const typeName = { attack: 'Attack', skill: 'Skill', power: 'Lasting', status: 'Status' }[st.type];
    return `<h3 style="color:${col.lit}">${st.name}</h3><div style="font-size:14px;opacity:.85;margin:-2px 0 4px">${col.name} \u00b7 ${typeName} \u00b7 costs ${st.cost} Light</div>${text}${kwHtml}`;
  }
}

export function describeMove(info) {
  const m = info.move;
  const parts = [];
  if (info.dmg !== undefined) parts.push(info.hits > 1 ? `attacks for ${info.dmg} x${info.hits}` : `attacks for ${info.dmg}`);
  if (m.ward) parts.push(`gains ${m.ward} Ward`);
  if (m.temper) parts.push(`gains ${m.temper} Temper`);
  if (m.allyTemper) parts.push(`gives allies ${m.allyTemper} Temper`);
  if (m.heal) parts.push(`heals an ally ${m.heal}`);
  if (m.dim) parts.push(`Dims you ${m.dim}`);
  if (m.crack) parts.push(`Cracks you ${m.crack}`);
  if (m.ivy) parts.push(`gives you ${m.ivy} Ivy`);
  if (m.soot) parts.push(`soots your next ${m.soot} seams`);
  if (m.shade) parts.push('eclipses your window: no Radiance');
  if (m.sootCards) parts.push(`adds ${m.sootCards} Soot Panes`);
  if (m.summon) parts.push('calls more glass');
  const s = parts.join(', ');
  return s.charAt(0).toUpperCase() + s.slice(1) + '.';
}

export { NODE_NAMES, BLENDS, CARDS };
