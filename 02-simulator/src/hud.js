// The paper layer over the miniature: order bubbles, gauges, floating tips, the shop and the end card.

import { icon } from './icons.js';
import { UPGRADES, WAVES } from './data.js';
import * as L from './layout.js';
import { COOK_TIME } from './sim.js';
import { clamp } from './util.js';
import { figure } from './figure.js';

const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };

export class Hud {
  constructor(game) {
    this.g = game;
    this.root = document.getElementById('hud');
    this.p = [0, 0, 0];
    this.floats = [];
    this.coinsShown = 0;
    this.bannerT = 0;
    this.lastLanterns = -1;
    this.flyers = [];
    this.build();
  }

  build() {
    const R = this.root;
    // title
    this.title = el('div', '', '');
    this.title.id = 'title';
    const word = 'Lantern Broth';
    const letters = [...word].map((ch, i) => ch === ' ' ? '<span>&nbsp;</span>' : `<span style="transform: rotate(${((i * 37) % 9 - 4) * 0.9}deg) translateY(${((i * 53) % 5 - 2)}px)">${ch}</span>`).join('');
    this.title.innerHTML = `<div class="logo"><span class="l1 claytext">${letters}</span><div class="sub">a noodle stall in the rain</div></div>
      <button class="btn go">Open the stall</button><div class="tip">drag &middot; pour &middot; chop &middot; stir</div>`;
    this.goBtn = this.title.querySelector('.go');
    this.titleTip = this.title.querySelector('.tip');
    this.title.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.g.onUserGesture(); this.g.startGame(); });
    R.appendChild(this.title);

    // top bar
    this.top = el('div', '', '');
    this.top.id = 'top';
    this.top.innerHTML = `<div class="pill">${icon('coin')}<span id="coins">0</span></div>
      <div id="clock"><div class="pill"><div class="moon"></div><span class="t">7:00 PM</span></div></div>
      <div class="pill" id="lanterns"></div><div id="sound">${icon('sound')}</div>`;
    R.appendChild(this.top);
    this.coinsEl = this.top.querySelector('#coins');
    this.clockEl = this.top.querySelector('#clock .t');
    this.lanternEl = this.top.querySelector('#lanterns');
    this.soundEl = this.top.querySelector('#sound');
    this.soundEl.innerHTML = icon(this.g.audio.muted ? 'mute' : 'sound');
    this.soundEl.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.g.onUserGesture(); const m = this.g.audio.toggle(); this.soundEl.innerHTML = icon(m ? 'mute' : 'sound'); });
    this.lanternIcons = [];
    for (let i = 0; i < 5; i++) { const s = el('span', '', icon('lantern')); this.lanternEl.appendChild(s); this.lanternIcons.push(s); }

    // bubbles
    this.bubbles = this.g.sim.customers.map(() => {
      const b = el('div', 'bubble', '<div class="g"></div><div class="bar"><i></i></div>');
      R.appendChild(b);
      return { el: b, g: b.querySelector('.g'), bar: b.querySelector('.bar i'), key: '', w: 0, h: 0, cls: '' };
    });
    this.talk = el('div', 'talk', '');
    R.appendChild(this.talk);

    // gauges
    this.rings = [0, 1, 2].map(() => {
      const r = el('div', 'ring', `<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="16" fill="rgba(20,14,30,.6)" stroke="rgba(255,255,255,.15)" stroke-width="5"/>
        <circle class="zone" cx="20" cy="20" r="16" fill="none" stroke="#8bd04e" stroke-opacity=".45" stroke-width="5" stroke-dasharray="0 200" transform="rotate(-90 20 20)"/>
        <circle class="arc" cx="20" cy="20" r="16" fill="none" stroke="#ffe08a" stroke-width="5" stroke-linecap="round" stroke-dasharray="0 200" transform="rotate(-90 20 20)"/>
        <g class="ic" transform="translate(10 10) scale(.625)">${icon('noodles')}</g></svg>`);
      R.appendChild(r);
      return { el: r, arc: r.querySelector('.arc'), zone: r.querySelector('.zone'), state: '' };
    });
    const zlen = 2 * Math.PI * 16;
    this.zlen = zlen;
    for (const r of this.rings) { r.zone.setAttribute('stroke-dasharray', `${zlen * (0.92 / 2.0)} ${zlen}`); r.zone.setAttribute('stroke-dashoffset', `${-zlen * (0.92 / 2.0)}`); }
    this.heats = this.g.sim.pots.map(() => {
      const h = el('div', 'heat', `<i></i><div class="stir">${icon('stir')}</div>`);
      R.appendChild(h);
      return { el: h, bar: h.querySelector('i'), cold: false };
    });
    this.dots = el('div', 'dots', '<b></b><b></b><b></b>');
    R.appendChild(this.dots);
    this.dotEls = [...this.dots.querySelectorAll('b')];

    for (let i = 0; i < 16; i++) { const f = el('div', 'float', ''); R.appendChild(f); this.floats.push({ el: f, t: 0, life: 0, x: 0, y: 0, vy: 0, on: false }); }
    for (let i = 0; i < 14; i++) { const c = el('div', 'flycoin', icon('coin')); R.appendChild(c); this.flyers.push({ el: c, t: 0, x0: 0, y0: 0, on: false, delay: 0 }); }

    this.banner = el('div', '', '<div class="t1 claytext"></div><div class="t2"></div>');
    this.banner.id = 'banner';
    R.appendChild(this.banner);

    this.shop = el('div', 'panel', '');
    this.shop.id = 'shop';
    R.appendChild(this.shop);
    this.end = el('div', 'panel', '');
    this.end.id = 'end';
    R.appendChild(this.end);

    this.hint = el('div', '', icon('hand'));
    this.hint.id = 'hint';
    R.appendChild(this.hint);
    this.hintT = 0; this.hintPath = null;
    this.shopKey = ''; this.endKey = '';
  }

  layout(w, h) {
    this.w = w; this.h = h;
    const u = clamp(Math.min(w * 0.052, h * 0.042), 18, 30);
    document.documentElement.style.setProperty('--u', u.toFixed(1) + 'px');
    this.u = u;
    // the title's start button sits at startAt of the height
    this.goBtn.style.top = (this.g.startAt * 100) + '%';
    this.titleTip.style.top = `calc(${this.g.startAt * 100}% + 46px)`;
  }

  // margins the camera keeps clear for the HUD, in CSS px
  margins() {
    const u = this.u || 22;
    return { top: 52 + u * 2 + 30, bottom: 10, left: 6, right: 6 };
  }

  onEvent(e) {
    const cam = this.g.camera;
    switch (e.type) {
      case 'serve': {
        cam.project(e.x, e.y + 0.45, e.z, this.p);
        const label = e.s === 'perfect' ? 'Perfect!' : e.s === 'good' ? 'Tasty!' : 'Okay';
        this.float(label, e.s === 'perfect' ? 'big' : 'mid', this.p[0], this.p[1] - 10, 1.4);
        this.float('+' + e.b, 'coin', this.p[0], this.p[1] + 18, 1.3);
        break;
      }
      case 'coins': {
        cam.project(e.x, e.y, e.z, this.p);
        const n = Math.min(6, 2 + Math.round(e.b / 3));
        for (let i = 0; i < n; i++) this.fly(this.p[0] + (i - n / 2) * 8, this.p[1], i * 0.06);
        break;
      }
      case 'refuse': cam.project(e.x, e.y + 0.4, e.z, this.p); this.float('Not my order!', 'bad', this.p[0], this.p[1], 1.2); break;
      case 'storm': cam.project(e.x, e.y + 0.4, e.z, this.p); this.float('Walked out!', 'bad', this.p[0], this.p[1], 1.6); break;
      case 'relight': this.float('A lantern relights!', 'big', this.w / 2, this.h * 0.3, 1.8); break;
      case 'drain': cam.project(e.x, e.y + 0.2, e.z, this.p); this.float('Drained!', 'mid', this.p[0], this.p[1], 0.9); break;
      case 'overcook': cam.project(e.x, e.y + 0.2, e.z, this.p); this.float('Getting soft!', 'bad', this.p[0], this.p[1], 1.2); break;
      case 'invalid': cam.project(e.x, e.y + 0.1, e.z, this.p); this.float('Chop more', 'bad', this.p[0], this.p[1], 0.9); break;
      case 'queueLeave': cam.project(e.x, e.y + 0.3, e.z, this.p); this.float('Gave up', 'bad', this.p[0], this.p[1], 1.2); break;
      case 'tea': cam.project(e.x, e.y + 0.4, e.z, this.p); this.float('Ahh, tea', 'mid', this.p[0], this.p[1], 1.2); break;
      case 'waveStart': this.showBanner(e.x); break;
      case 'bell': cam.project(e.x, e.y, e.z, this.p); this.float('Ding!', 'mid', this.p[0], this.p[1], 0.8); break;
    }
  }

  float(text, cls, x, y, life) {
    const f = this.floats.find((q) => !q.on) || this.floats[0];
    f.on = true; f.t = 0; f.life = life; f.x = x; f.y = y;
    f.el.className = 'float ' + cls; f.el.textContent = text; f.el.style.display = 'block';
  }

  fly(x, y, delay) {
    const f = this.flyers.find((q) => !q.on);
    if (!f) return;
    f.on = true; f.t = -delay; f.x0 = x; f.y0 = y;
  }

  showBanner(w) {
    const W = WAVES[w];
    const h = W.clock[0], m = W.clock[1];
    this.banner.querySelector('.t1').textContent = fmtClock(h, m);
    this.banner.querySelector('.t2').textContent = W.name;
    this.bannerT = 2.4;
  }

  tryBuy(id) {
    const ok = this.g.sim.buy(id);
    if (ok) this.shopKey = '';
    return ok;
  }
  pressContinue() { this.g.sim.nextWave(); this.g.onWaveContinue(); }

  // ---------- per frame ----------
  render(dt) {
    const g = this.g, sim = g.sim, cam = g.camera;
    const phase = sim.phase;
    this.title.style.display = phase === 'title' ? 'flex' : 'none';
    this.top.style.display = phase === 'title' ? 'none' : 'flex';

    // coins count up
    if (this.coinsShown !== sim.coins) {
      const d = sim.coins - this.coinsShown;
      this.coinsShown += Math.sign(d) * Math.max(1, Math.round(Math.abs(d) * 0.2));
      if (Math.abs(sim.coins - this.coinsShown) < 1) this.coinsShown = sim.coins;
      this.coinsEl.textContent = this.coinsShown;
    }
    this.clockEl.textContent = fmtClock(sim.clockH, sim.clockM);
    if (this.lastLanterns !== sim.lanterns) {
      for (let i = 0; i < 5; i++) this.lanternIcons[i].innerHTML = icon(i < sim.lanterns ? 'lantern' : 'lanternOff');
      this.lastLanterns = sim.lanterns;
    }

    const playing = phase === 'play' && sim.sub !== 'break';
    // order bubbles
    let talker = null;
    for (let i = 0; i < sim.customers.length; i++) {
      const c = sim.customers[i], B = this.bubbles[i];
      const show = playing && c.present && c.state === 'wait';
      if (c.present && c.talkT > 0 && (!talker || c.talkT > talker.talkT)) talker = c;
      if (!show) { if (B.on) { B.el.style.display = 'none'; B.on = false; } continue; }
      const o = c.order;
      const key = (o.cat ? 'cat' : o.broth) + o.tops.join(',');
      if (B.key !== key) {
        B.key = key;
        const items = o.cat ? ['fishcake'] : [o.broth, ...o.tops];
        B.g.className = 'g' + (items.length === 1 ? ' one' : '');
        B.g.innerHTML = items.map((k) => `<span data-k="${k}">${icon(k)}</span>`).join('');
        B.spans = [...B.g.querySelectorAll('span')];
        B.items = items;
      }
      if (!B.on) { B.el.style.display = 'block'; B.on = true; B.pop = 0; }
      B.pop = Math.min(1, (B.pop || 0) + dt * 5);
      const F = c.fig || (c.fig = figure(c.def));
      const headTop = F.hipSeat + F.headY + F.headR * 1.25 + (c.def.look.hairStyle === 'bun' || c.def.look.hairStyle === 'bowler' ? 0.1 : 0);
      cam.project(c.x, headTop, c.z, this.p);
      const f = clamp(c.patience / c.pmax, 0, 1);
      const s = 0.6 + 0.4 * easeBack(B.pop);
      const shake = c.shake > 0 ? Math.sin(c.shake * 40) * 6 * c.shake : 0;
      const wob = f < 0.3 ? Math.sin(sim.time * 18 + i) * 1.6 : 0;
      B.el.style.transform = `translate(${(this.p[0] + shake).toFixed(1)}px, ${this.p[1].toFixed(1)}px) translate(-50%, -100%) scale(${s.toFixed(3)}) rotate(${wob.toFixed(2)}deg)`;
      B.bar.style.transform = `scaleX(${f.toFixed(3)})`;
      B.bar.style.background = f > 0.55 ? '#6fae3e' : f > 0.28 ? '#f0a53a' : '#e0452c';
      // highlight the customer a held bowl would go to
      const hot = sim.hand.kind && sim.hand.tkind === 'cust' && sim.hand.tref === i;
      const cls = hot ? 'bubble hot' : 'bubble';
      if (B.cls !== cls) { B.el.className = cls; B.cls = cls; }
    }
    // a single line of chatter at a time
    if (talker && playing) {
      cam.project(talker.x, 1.55 + 0.3 * talker.def.look.size, talker.z, this.p);
      if (this.talk.textContent !== talker.talk) this.talk.textContent = talker.talk;
      const left = this.p[0] < this.w / 2;
      const tx = clamp(this.p[0] + (left ? 26 : -26), 8, this.w - 8);
      this.talk.style.display = 'block';
      this.talk.style.transform = `translate(${tx.toFixed(1)}px, ${this.p[1].toFixed(1)}px) translate(${left ? '0' : '-100%'}, -50%)`;
      this.talk.style.opacity = Math.min(1, talker.talkT * 2).toFixed(2);
    } else this.talk.style.display = 'none';

    // basket timers
    for (let i = 0; i < 3; i++) {
      const b = sim.baskets[i], R = this.rings[i];
      const show = playing && b.on && b.portion >= 0 && (b.state === 'cook' || b.state === 'rest' || b.state === 'held');
      if (!show) { if (R.on) { R.el.style.display = 'none'; R.on = false; } continue; }
      if (!R.on) { R.el.style.display = 'block'; R.on = true; }
      cam.project(b.x, b.y + 0.62, b.z, this.p);
      R.el.style.transform = `translate(${this.p[0].toFixed(1)}px, ${this.p[1].toFixed(1)}px)`;
      const d = b.t / COOK_TIME;
      const f = clamp(d / 2.0, 0, 1);
      R.arc.setAttribute('stroke-dasharray', `${(this.zlen * f).toFixed(1)} 200`);
      const st = d >= 1.6 ? 'over' : d >= 0.92 ? 'ready' : 'cook';
      if (R.state !== st) {
        R.state = st;
        R.el.className = 'ring' + (st === 'ready' ? ' ready' : '');
        R.arc.setAttribute('stroke', st === 'over' ? '#e0452c' : st === 'ready' ? '#8bd04e' : '#ffe08a');
      }
    }
    // broth heat
    for (let i = 0; i < sim.pots.length; i++) {
      const p = sim.pots[i], H = this.heats[i];
      if (!playing) { H.el.style.display = 'none'; continue; }
      H.el.style.display = 'block';
      cam.project(p.x, L.WS + 0.02, p.z + p.r + 0.06, this.p);
      H.el.style.transform = `translate(${this.p[0].toFixed(1)}px, ${(this.p[1] + 4).toFixed(1)}px)`;
      H.bar.style.width = `${Math.round(42 * p.heat)}px`;
      const cold = p.heat < 0.45;
      if (cold !== H.cold) { H.cold = cold; H.el.className = 'heat' + (cold ? ' cold' : ''); }
    }
    // chopped scallion pile
    if (playing && sim.board.pile > 0) {
      this.dots.style.display = 'flex';
      cam.project(L.PILE.x, L.WS, L.PILE.z + 0.12, this.p);
      this.dots.style.transform = `translate(${this.p[0].toFixed(1)}px, ${(this.p[1] + 2).toFixed(1)}px)`;
      for (let i = 0; i < 3; i++) this.dotEls[i].className = sim.board.pile > i ? 'on' : '';
    } else this.dots.style.display = 'none';

    // floating texts
    for (const f of this.floats) {
      if (!f.on) continue;
      f.t += dt;
      const k = f.t / f.life;
      if (k >= 1) { f.on = false; f.el.style.display = 'none'; continue; }
      const s = k < 0.15 ? 0.5 + 0.5 * easeBack(k / 0.15) : 1;
      f.el.style.transform = `translate(${f.x.toFixed(1)}px, ${(f.y - 40 * k).toFixed(1)}px) translate(-50%, -50%) scale(${s.toFixed(3)})`;
      f.el.style.opacity = (k > 0.7 ? (1 - k) / 0.3 : 1).toFixed(2);
    }
    // coins fly to the jar
    const jx = 30, jy = 26;
    for (const f of this.flyers) {
      if (!f.on) continue;
      f.t += dt;
      if (f.t < 0) continue;
      const k = f.t / 0.7;
      if (k >= 1) { f.on = false; f.el.style.display = 'none'; this.g.audio.coinTick(); continue; }
      f.el.style.display = 'block';
      const e = k * k;
      const x = f.x0 + (jx - f.x0) * e, y = f.y0 + (jy - f.y0) * e - Math.sin(k * Math.PI) * 60;
      f.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${(1.2 - 0.5 * k).toFixed(2)})`;
    }
    // banner
    if (this.bannerT > 0) { this.bannerT -= dt; this.banner.style.opacity = clamp(this.bannerT * 2, 0, 1).toFixed(2); }
    else this.banner.style.opacity = '0';

    this.renderShop();
    this.renderEnd();
    this.renderHint(dt);
  }

  renderShop() {
    const sim = this.g.sim;
    const show = sim.phase === 'play' && sim.sub === 'break';
    if (!show) { if (this.shop.style.display !== 'none') this.shop.style.display = 'none'; this.shopKey = ''; return; }
    const key = sim.offers.join(',') + '|' + sim.coins + '|' + sim.wave;
    if (key === this.shopKey) return;
    this.shopKey = key;
    const next = WAVES[sim.wave + 1];
    const cards = sim.offers.map((id) => {
      const u = UPGRADES.find((x) => x.id === id);
      const can = sim.coins >= u.cost;
      return `<div class="card${can ? '' : ' no'}" data-id="${id}">${icon(u.icon)}<div class="n">${u.name}</div><div class="d">${u.text}</div><div class="c">${icon('coin')}${u.cost}</div></div>`;
    }).join('');
    this.shop.innerHTML = `<h2>Break time</h2><div class="sub">Spend your tips. Next: ${next ? next.name : ''}</div>
      <div class="wallet">${icon('coin')}${sim.coins}</div><div class="cards">${cards || '<div class="sub">Nothing left to buy!</div>'}</div>
      <button class="btn" id="cont">Back to the counter</button>`;
    this.shop.style.display = 'block';
    for (const c of this.shop.querySelectorAll('.card')) {
      c.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.g.onUserGesture(); if (this.tryBuy(c.dataset.id)) this.g.audio.buy(); else this.g.audio.nope(); });
    }
    this.shop.querySelector('#cont').addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.g.onUserGesture(); this.pressContinue(); });
  }

  renderEnd() {
    const sim = this.g.sim;
    const show = sim.phase === 'over';
    if (!show) { if (this.end.style.display !== 'none') this.end.style.display = 'none'; this.endKey = ''; return; }
    const key = 'end' + sim.result + sim.score();
    if (key === this.endKey) return;
    this.endKey = key;
    const win = sim.result === 'win';
    const st = sim.stars();
    // best night, kept on this device when storage is allowed
    let best = 0;
    try { best = parseInt(localStorage.getItem('lanternbroth.best') || '0', 10) || 0; } catch (e) { best = this.bestMem || 0; }
    const score = sim.score();
    const isBest = score > best;
    if (isBest) { best = score; this.bestMem = score; try { localStorage.setItem('lanternbroth.best', String(score)); } catch (e) { /* storage blocked */ } }
    const stars = [0, 1, 2].map((i) => `<span class="${i < st ? '' : 'off'}">&#9733;</span>`).join('');
    this.end.innerHTML = `<h2>${win ? 'Shutters down!' : 'The lanterns went out'}</h2>
      <div class="sub">${win ? 'You made it through the night.' : 'Too many guests walked out. The stall closes early.'}</div>
      <div class="stars">${stars}</div>
      <div class="stats"><span>Bowls served</span><b>${sim.served}</b><span>Perfect bowls</span><b>${sim.perfect}</b>
      <span>Takings</span><b>${sim.takings}</b><span>Tips</span><b>${sim.tips}</b><span>Walkouts</span><b>${sim.walkouts}</b><span>Night total</span><b>${score}</b><span>${isBest && score > 0 ? 'New best night!' : 'Best night'}</span><b>${best}</b></div>
      <button class="btn" id="again">Another night</button>`;
    this.end.style.display = 'block';
    this.end.querySelector('#again').addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.g.onUserGesture(); this.g.restart(); });
  }

  renderHint(dt) {
    const g = this.g, sim = g.sim;
    const idle = sim.phase === 'play' && sim.sub === 'wave' && !g.bot.on && !g.input.holding() && sim.time - g.input.lastAction > (sim.served === 0 ? 2.2 : 5);
    if (!idle) { this.hint.style.display = 'none'; this.hintPath = null; this.hintT = 0; return; }
    if (!this.hintPath || this.hintT > 1.8) {
      this.hintT = this.hintPath ? 0 : 0.8;
      this.hintPath = g.bot.suggest();
      if (!this.hintPath) { this.hint.style.display = 'none'; return; }
    }
    this.hintT += Math.min(dt, 1 / 30);
    const a = this.hintPath.from, b = this.hintPath.to;
    const k = clamp((this.hintT - 0.3) / 1.0, 0, 1);
    const e = k * k * (3 - 2 * k);
    const pa = g.camera.project(a[0], a[1], a[2], [0, 0, 0]);
    const pb = g.camera.project(b[0], b[1], b[2], [0, 0, 0]);
    const x = pa[0] + (pb[0] - pa[0]) * e, y = pa[1] + (pb[1] - pa[1]) * e;
    const press = this.hintT > 0.2 && this.hintT < 1.4 ? 0.88 : 1;
    this.hint.style.display = 'block';
    this.hint.style.opacity = (this.hintT < 0.2 ? this.hintT * 5 : this.hintT > 1.5 ? Math.max(0, (1.8 - this.hintT) * 3.3) : 0.92).toFixed(2);
    this.hint.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${press})`;
  }
}

function fmtClock(h, m) {
  const pm = h >= 12 && h < 24;
  let hh = h % 12; if (hh === 0) hh = 12;
  return `${hh}:${String(m).padStart(2, '0')} ${pm ? 'PM' : 'AM'}`;
}
function easeBack(t) { const c = 1.7; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); }
