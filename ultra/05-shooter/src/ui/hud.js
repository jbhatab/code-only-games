// The DOM HUD: reads the simulation each frame and listens to its events for one-shot feedback.
// Writes to the DOM only when a value changes.

import { WAVES } from '../sim/waves.js';
import { WEAPONS } from '../sim/weapons.js';
import { clamp } from '../core/util.js';

const $ = (id) => document.getElementById(id);

export class Hud {
  constructor(game, view, opts) {
    this.game = game; this.view = view; this.touch = !!opts.touch;
    this.el = {};
    for (const id of ['hud', 'reticle', 'rt-charge', 'hitmark', 'dmgdirs', 'arrows', 'wavelabel', 'remain', 'wavecount', 'bossbar', 'bossfill', 'bossvents', 'bossname',
      'scoreval', 'combo', 'banner', 'bannerT', 'bannerS', 'temp', 'tempfill', 'tempval', 'dashes', 'weapon', 'wname', 'ammo', 'reserve', 'heatfill', 'wstate',
      'wstrip', 'pickupflash', 'vignette', 'title', 'over', 'overT', 'overS', 'overStats', 'overScore', 'howto', 'bestline', 'touch']) this.el[id] = $(id);
    this.cache = {};
    this.bannerT = 0; this.hitT = 0; this.hitKind = ''; this.pickT = 0;
    this.dd = [];
    for (let i = 0; i < 4; i++) { const d = document.createElement('div'); d.className = 'dd'; this.el.dmgdirs.appendChild(d); this.dd.push({ el: d, t: 0, x: 0, z: 0, op: -1, ang: 0 }); }
    this.arrows = [];
    for (let i = 0; i < 6; i++) { const a = document.createElement('div'); a.className = 'ar'; this.el.arrows.appendChild(a); this.arrows.push({ el: a, on: false, cls: '' }); }
    this.vents = [];
    for (let i = 0; i < 4; i++) { const v = document.createElement('i'); this.el.bossvents.appendChild(v); this.vents.push(v); }
    this.dashEls = [...this.el.dashes.querySelectorAll('i')];
    this.wsEls = [...this.el.wstrip.querySelectorAll('.ws')];
    for (const b of this.wsEls) {
      const pick = (e) => { e.preventDefault(); e.stopPropagation(); if (this.game.input.source !== 'bot') this.game.input.select = +b.dataset.w; };
      b.addEventListener('pointerdown', pick);
    }
    game.listeners.push(this);
    // clean: a staged beauty moment shows only the centre dot until the player does anything
    this.clean = false;
    const wake = () => { this.clean = false; };
    for (const ev of ['keydown', 'pointerdown', 'wheel', 'touchstart']) window.addEventListener(ev, wake, { capture: true, passive: true });
    this.overShown = false;
    this.hintT = 0;
  }

  set(key, el, prop, val) {
    if (this.cache[key] === val) return;
    this.cache[key] = val;
    if (prop === 'text') el.textContent = val;
    else if (prop === 'html') el.innerHTML = val;
    else if (prop === 'width') el.style.width = val;
    else if (prop === 'opacity') el.style.opacity = val;
    else if (prop === 'class') el.className = val;
    else if (prop === 'transform') el.style.transform = val;
    else el.style.setProperty(prop, val);
  }

  showTitle() {
    this.el.title.classList.remove('hidden');
    this.el.hud.classList.add('hidden');
    this.el.over.classList.add('hidden');
    this.el.howto.innerHTML = this.touch
      ? 'LEFT THUMB <b>MOVE</b> &middot; RIGHT THUMB <b>AIM</b><br>THE GUN FIRES ITSELF WHEN YOU ARE ON A MACHINE'
      : '<b>WASD</b> MOVE &middot; <b>MOUSE</b> AIM AND FIRE &middot; <b>SPACE</b> JUMP TWICE<br><b>SHIFT</b> DASH &middot; <b>CTRL</b> SLIDE &middot; <b>1 2 3</b> GUNS &middot; <b>R</b> RELOAD OR VENT';
    const b = this.game.best;
    this.el.bestline.textContent = b > 0 ? 'BEST ' + b.toLocaleString('en-US') : 'STOP THE FOUNDRY HEART';
  }

  onStart() {
    this.el.title.classList.add('hidden');
    this.el.over.classList.add('hidden');
    this.el.hud.classList.remove('hidden');
    this.overShown = false;
    this.cache = {};
    this.hintT = 0;
    this.banner('WAVE 1', 'TEAR THE MACHINES APART BEFORE YOU MELT', '', 3.4);
  }

  resize() { this.cache = {}; }

  banner(t, s, cls, dur) {
    const b = this.el.banner;
    this.el.bannerT.textContent = t; this.el.bannerS.textContent = s;
    b.className = cls || '';
    // restart the animation
    void b.offsetWidth;
    this.bannerT = dur || 2.6;
  }

  // events from the simulation (fixed tick)
  tick(dt, game) {
    for (let i = 0; i < game.nev; i++) {
      const e = game.events[i];
      switch (e.type) {
        case 'wave': {
          const W = WAVES[e.a];
          if (W.boss) this.banner(W.title, W.sub, 'boss', 3.2);
          else this.banner(W.title, W.sub, '', 2.8);
          break;
        }
        case 'clear': this.banner('SECTOR COOLED', '+' + (500 * (e.a + 1)) + ' \u00b7 SUIT FLUSHED', '', 2.2); break;
        case 'phase2': this.banner('SHELL BREACHED', 'STRIKE THE CORE', 'boss', 2.4); break;
        case 'hit': if (this.hitKind !== 'kill' || this.hitT <= 0) { this.hitT = 0.12; this.hitKind = ''; } break;
        case 'crit': this.hitT = 0.16; this.hitKind = 'crit'; break;
        case 'killhit': case 'kill': if (!e.ref || !e.ref.T || !e.ref.T.boss || e.type === 'kill') { this.hitT = 0.28; this.hitKind = 'kill'; } break;
        case 'hurt': this.addDmgDir(e.x, e.z); break;
        case 'pickup': this.pickT = 0.5; break;
      }
    }
    this.bannerT -= dt; this.hitT -= dt; this.pickT -= dt;
    for (const d of this.dd) d.t -= dt;
    this.hintT += dt;
  }

  addDmgDir(x, z) {
    let best = this.dd[0];
    for (const d of this.dd) if (d.t < best.t) best = d;
    best.t = 1.1; best.x = x; best.z = z;
  }

  update() {
    const g = this.game, el = this.el, p = g.player, ar = g.arsenal;
    if (this.cache.clean !== this.clean) {
      this.cache.clean = this.clean;
      el.hud.classList.toggle('clean', this.clean);
      if (el.touch) el.touch.classList.toggle('clean', this.clean);
    }
    if (g.phase === 'title') return;
    if (g.phase === 'over') { this.bannerT = 0; this.showOver(); }
    // banner
    this.set('bn', el.banner, 'class', this.bannerT > 0 ? el.banner.className.replace(' hidden', '').replace('hidden', '') : 'hidden');
    if (this.bannerT > 0) el.banner.classList.remove('hidden'); else el.banner.classList.add('hidden');
    this.set('bnop', el.banner, 'opacity', String(clamp(this.bannerT / 0.4, 0, 1)));
    // wave and remaining
    const d = g.director;
    const W = WAVES[Math.max(0, d.wave)];
    const isBoss = W && W.boss;
    this.set('wl', el.wavelabel, 'text', isBoss ? 'FINAL' : 'WAVE ' + (d.wave + 1) + ' / ' + (WAVES.length - 1));
    const rem = d.remaining;
    this.set('rm', el.remain, 'text', String(rem));
    this.set('wc', el.wavecount, 'html', d.state === 'reshape' ? '<span style="color:#ffb347">HALL RESHAPING</span>' : isBoss ? '<span id="remain"></span>' : '<span>' + rem + '</span> MACHINES');
    // boss
    const boss = g.boss;
    if (boss && boss.alive && !boss.intro) {
      el.bossbar.classList.remove('hidden');
      const b = g.bossCtl;
      const vents = b.ventsLeft();
      let frac;
      if (b.phase === 1) frac = 0.5 + 0.5 * vents / 4;
      else frac = 0.5 * clamp(boss.hp / boss.maxHp, 0, 1);
      this.set('bf', el.bossfill, 'width', (frac * 100).toFixed(1) + '%');
      for (let i = 0; i < 4; i++) {
        const alive = boss.groups['vent' + i] && boss.groups['vent' + i].alive;
        this.set('bv' + i, this.vents[i], 'class', alive ? '' : 'dead');
      }
      this.set('bvs', el.bossvents, 'opacity', b.phase === 1 ? '1' : '0');
      this.set('bn2', el.bossname, 'text', b.phase === 1 ? 'THE FOUNDRY HEART \u00b7 BREAK ITS VENTS' : 'THE FOUNDRY HEART \u00b7 CORE EXPOSED');
    } else el.bossbar.classList.add('hidden');
    // score and combo
    this.set('sc', el.scoreval, 'text', g.score.toLocaleString('en-US'));
    this.set('cb', el.combo, 'text', g.combo > 1 ? 'CHAIN \u00d7' + g.combo : '');
    // temperature
    const t = clamp(p.temp, 0, 100);
    this.set('tf', el.tempfill, 'width', t.toFixed(1) + '%');
    this.set('tv', el.tempval, 'text', Math.round(t) + '%');
    this.set('tc', el.temp, 'class', t > 70 ? 'hot' : '');
    this.set('vg', el.vignette, 'opacity', String(clamp((t - 60) / 40, 0, 0.9) + clamp(1 - p.hurtT * 4, 0, 0.3)));
    for (let i = 0; i < this.dashEls.length; i++) this.set('da' + i, this.dashEls[i], 'class', p.dashCharges > i ? '' : 'off');
    // weapon
    const w = WEAPONS[ar.cur], s = ar.st[ar.cur];
    this.set('wn', el.wname, 'text', w.name);
    if (w.key === 'lance') {
      this.set('am', el.ammo, 'text', s.charge > 0 ? Math.round(s.charge * 100) + '%' : 'ARC');
      this.set('rs', el.reserve, 'text', '');
    } else {
      this.set('am', el.ammo, 'text', String(s.ammo));
      this.set('rs', el.reserve, 'text', '/' + s.reserve);
    }
    this.set('hf', el.heatfill, 'width', (s.heat * 100).toFixed(0) + '%');
    let st = '', cold = false;
    if (ar.swapT > 0) st = '';
    else if (s.venting > 0) { st = s.overheated ? 'OVERHEATED \u00b7 VENTING' : 'VENTING'; cold = true; }
    else if (s.overheated) st = 'OVERHEATED';
    else if (s.reloadT > 0 || s.reloadStage > 0) { st = 'RELOADING'; cold = true; }
    else if (w.key !== 'lance' && s.ammo === 0 && s.reserve === 0) st = 'EMPTY \u00b7 SWAP GUN';
    else if (w.key === 'lance' && s.heat > 0.6) st = this.touch ? 'TAP RELOAD TO VENT' : 'R TO VENT';
    else if (w.key !== 'lance' && s.ammo <= Math.ceil(w.mag * 0.2)) st = 'LOW';
    this.set('st', el.wstate, 'text', st);
    this.set('stc', el.wstate, 'class', cold ? 'cold' : '');
    for (let i = 0; i < 3; i++) this.set('ws' + i, this.wsEls[i], 'class', 'ws' + (ar.want === i ? ' on' : ''));
    // reticle
    const assist = g.phase === 'play' && g.assistCandidate(p, 0.03, w.range);
    let spr = 6;
    if (w.key === 'rivet') spr = 5 + s.heat * 14 + Math.min(1, p.speedH / 9) * 4 + (p.grounded ? 0 : 6);
    else if (w.key === 'cannon') spr = 22;
    else spr = 3;
    this.set('spr', el.reticle, '--spr', spr.toFixed(1) + 'px');
    this.set('rc', el.reticle, 'class', (assist ? 'on ' : '') + 'w' + w.key);
    const charge = w.key === 'lance' ? s.charge : 0;
    this.set('chg', el['rt-charge'], '--c', charge.toFixed(3));
    this.set('chgo', el['rt-charge'], 'opacity', charge > 0 ? '1' : '0');
    // hit marker
    this.set('hm', el.hitmark, 'class', this.hitKind);
    this.set('hmo', el.hitmark, 'opacity', this.hitT > 0 ? '1' : '0');
    this.set('hms', el.hitmark, 'transform', this.hitT > 0 ? 'scale(' + (1 + Math.max(0, this.hitT) * (this.hitKind === 'kill' ? 2.5 : 1.5)).toFixed(2) + ')' : 'scale(1)');
    // damage directions: relative to view yaw
    for (let i = 0; i < this.dd.length; i++) {
      const D = this.dd[i];
      const op = D.t > 0 ? clamp(D.t, 0, 1) : 0;
      this.set('ddo' + i, D.el, 'opacity', op.toFixed(2));
      if (op > 0) {
        const ang = Math.atan2(D.x - p.x, D.z - p.z);
        // screen angle: 0 is straight ahead (up on screen)
        const rel = -(ang - (p.yaw + Math.PI));
        this.set('ddt' + i, D.el, 'transform', 'rotate(' + (rel * 180 / Math.PI).toFixed(1) + 'deg)');
      }
    }
    // threat arrows for attackers out of view
    this.updateArrows();
    this.set('pf', el.pickupflash, 'opacity', this.pickT > 0 ? (this.pickT * 2).toFixed(2) : '0');
  }

  updateArrows() {
    const g = this.game, p = g.player, cam = this.view.camera;
    let n = 0;
    const W = this.view.cssW, H = this.view.cssH;
    const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
    for (const e of g.enemies.list) {
      if (n >= this.arrows.length) break;
      if (!e.alive || e.T.boss) continue;
      const threat = (e.typeName === 'lancer' && e.state === 'charge') || (e.state === 'windup') || (e.state === 'lob') || (e.state === 'aim');
      const dx = e.x - p.x, dz = e.z - p.z, dist = Math.hypot(dx, dz);
      const close = dist < 6;
      if (!threat && !close) continue;
      // in view? project with the camera
      const v = this.view.tmpV.set(e.cx, e.cy, e.cz).project(cam);
      const inView = v.z < 1 && Math.abs(v.x) < 0.9 && Math.abs(v.y) < 0.9;
      if (inView) continue;
      const A = this.arrows[n++];
      // angle relative to forward
      const rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw);
      const side = dx * rx + dz * rz, fwd = dx * fx + dz * fz;
      const ang = Math.atan2(side, fwd);
      const cx = W / 2, cy = H * this.view.aimY;
      const R = Math.min(W, H) * 0.32;
      const x = cx + Math.sin(ang) * R, y = cy - Math.cos(ang) * R;
      this.set('arx' + n, A.el, 'transform', 'translate(' + x.toFixed(0) + 'px,' + y.toFixed(0) + 'px) rotate(' + (ang * 180 / Math.PI).toFixed(0) + 'deg)');
      this.set('arc' + n, A.el, 'class', 'ar' + (threat ? '' : ' warn'));
      this.set('aro' + n, A.el, 'opacity', '1');
    }
    for (let i = n; i < this.arrows.length; i++) this.set('aro' + (i + 1), this.arrows[i].el, 'opacity', '0');
  }

  showOver() {
    const g = this.game;
    if (this.overShown) return;
    if (g.overT < (g.result === 'win' ? 2.2 : 1.4)) return;
    this.overShown = true;
    const el = this.el;
    el.hud.classList.add('hidden');
    el.over.classList.remove('hidden');
    el.over.className = g.result === 'win' ? 'win' : 'lose';
    el.overT.textContent = g.result === 'win' ? 'FOUNDRY COLD' : 'MELTDOWN';
    const d = g.director;
    el.overS.textContent = g.result === 'win' ? 'THE HEART IS STILL. THE STATION SLEEPS.' : (WAVES[Math.max(0, d.wave)].boss ? 'THE HEART OUTLASTED YOU' : 'LOST IN WAVE ' + (d.wave + 1) + ' OF ' + (WAVES.length - 1));
    const s = g.stats;
    const acc = s.shots > 0 ? Math.round(100 * s.hits / s.shots) : 0;
    const t = Math.floor(g.playTime);
    const mm = Math.floor(t / 60), ss = String(t % 60).padStart(2, '0');
    el.overStats.innerHTML = '<div><b>' + mm + ':' + ss + '</b>TIME</div><div><b>' + s.kills + '</b>MACHINES</div><div><b>' + s.parts + '</b>PARTS TORN</div><div><b>' + acc + '%</b>ON TARGET</div>';
    const best = g.score >= g.best && g.score > 0;
    el.overScore.textContent = 'SCORE ' + g.score.toLocaleString('en-US') + (best ? '  \u00b7  NEW BEST' : '  \u00b7  BEST ' + g.best.toLocaleString('en-US'));
  }
}
