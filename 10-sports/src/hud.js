// The screen layer: scoreboard, heat meters, shot clock, the release ring, touch pads,
// title and end screens. Plain DOM and SVG, styled in index.html.
import * as THREE from 'three';
import { ATHLETES, LADDER, RIM, WIN_SCORE } from './config.js';
import { drawLogo } from './type.js';
import { clamp } from './util.js';

const $ = (sel, root = document) => root.querySelector(sel);
const _v = new THREE.Vector3();

function hex(c) { return '#' + c.toString(16).padStart(6, '0'); }

// little SVG silhouettes so the ladder shows three different bodies
function silhouette(key) {
  const s = { flicker: [0.86, 0.9, 'puff'], mason: [1.0, 1.35, 'bald'], wire: [1.08, 0.82, 'flat'], ace: [1, 1, 'fade'] }[key];
  const [h, w, hair] = s;
  const cx = 50, top = 100 - 86 * h;
  const sh = 15 * w, hip = 10 * w;
  const head = hair === 'puff' ? `<circle cx="${cx}" cy="${top + 7}" r="9.5"/>` : hair === 'flat' ? `<rect x="${cx - 6.5}" y="${top - 4}" width="13" height="10" rx="2"/>` : '';
  return `<svg viewBox="0 0 100 104" class="sil"><g fill="currentColor">${head}
    <ellipse cx="${cx}" cy="${top + 10}" rx="6.5" ry="8"/>
    <path d="M${cx - sh} ${top + 22} Q${cx} ${top + 17} ${cx + sh} ${top + 22} L${cx + sh + 4 * w} ${top + 52 * h} L${cx + sh - 1} ${top + 53 * h} L${cx + hip} ${top + 46 * h} L${cx + hip + 2} ${top + 60 * h} L${cx + 4} ${100} L${cx + 1} 100 L${cx} ${top + 64 * h} L${cx - 1} 100 L${cx - 4} 100 L${cx - hip - 2} ${top + 60 * h} L${cx - hip} ${top + 46 * h} L${cx - sh + 1} ${top + 53 * h} L${cx - sh - 4 * w} ${top + 52 * h} Z"/></g></svg>`;
}

export class Hud {
  constructor(root, game, controls, store, audio) {
    this.root = root;
    this.game = game;
    this.controls = controls;
    this.store = store;
    this.audio = audio;
    this.mode = 'title';
    this.unlocked = store.get('ltb_unlocked', 1);
    this.record = store.get('ltb_record', { w: 0, l: 0 });
    this.sel = Math.min(this.unlocked, LADDER.length) - 1;
    this.meter = { on: false, p: 0, result: null, resultT: 0, a: null };
    this.hintUses = store.get('ltb_hints', 0);
    this.bannerT = 0;
    this.build();
  }

  build() {
    const r = this.root;
    r.innerHTML = `
      <div id="board" class="board hidden">
        <div class="team t0"><div class="nm">YOU</div><div class="sc">0</div><div class="heat"><i></i></div><div class="pos">&#9679;</div></div>
        <div class="mid"><div class="to">TO 11</div><div class="clock">14</div></div>
        <div class="team t1"><div class="nm">FLICKER</div><div class="sc">0</div><div class="heat"><i></i></div><div class="pos">&#9679;</div></div>
      </div>
      <div id="banner" class="banner"></div>
      <div id="replay" class="replaytag hidden"><b></b>REPLAY</div>
      <div id="meter" class="meter hidden"><svg viewBox="0 0 100 100">
        <circle class="bg" cx="50" cy="50" r="38"/>
        <circle class="win" cx="50" cy="50" r="38"/>
        <circle class="fill" cx="50" cy="50" r="38"/>
        <circle class="ink" cx="50" cy="50" r="44"/>
      </svg><div class="mword"></div></div>
      <div id="pads" class="pads hidden">
        <div class="pad move"><div class="ring"></div><div class="knob"></div><div class="lbl">RUN</div></div>
        <div class="pad act"><div class="ring"></div><div class="ball"></div><div class="lbl">HOLD</div>
          <div class="arr l">&#9664;</div><div class="arr r">&#9654;</div><div class="arr d">&#9660;</div><div class="arr u">&#9650;</div></div>
        <div class="live-move"></div><div class="live-knob"></div><div class="live-act"></div>
      </div>
      <div id="intro" class="intro hidden"><div class="vs">VS</div><div class="who"></div><div class="blurb"></div></div>
      <div id="title" class="screen title">
        <div class="tag">ROOFTOP ONE ON ONE</div>
        <canvas class="logo"></canvas>
        <div class="tagline">Last light. First to eleven.</div>
        <div class="ladder"></div>
        <button class="play">PLAY</button>
        <div class="how"></div>
        <div class="foot"><span class="rec"></span><button class="snd">SOUND ON</button></div>
      </div>
      <div id="end" class="screen end hidden">
        <div class="res"></div>
        <div class="fin"></div>
        <div class="st"></div>
        <div class="btns"><button class="again">RUN IT BACK</button><button class="next">NEXT</button><button class="totitle">LADDER</button></div>
      </div>`;
    this.el = {
      board: $('#board', r), banner: $('#banner', r), replay: $('#replay', r), meter: $('#meter', r), pads: $('#pads', r),
      intro: $('#intro', r), title: $('#title', r), end: $('#end', r),
    };
    const t = this.el.title;
    $('.play', t).addEventListener('click', (e) => { e.stopPropagation(); this.audio.unlock(); this.audio.ui(); this.onStart && this.onStart(this.selectedOpp()); });
    t.addEventListener('click', (e) => {
      if (e.target.closest('.card') || e.target.closest('.snd')) return;
      this.audio.unlock(); this.audio.ui();
      this.onStart && this.onStart(this.selectedOpp());
    });
    $('.snd', t).addEventListener('click', (e) => { e.stopPropagation(); this.audio.unlock(); this.audio.toggle(); $('.snd', t).textContent = this.audio.muted ? 'SOUND OFF' : 'SOUND ON'; });
    const en = this.el.end;
    $('.again', en).addEventListener('click', () => { this.audio.ui(); this.onStart && this.onStart(this.game.athletes[1].key); });
    $('.next', en).addEventListener('click', () => {
      this.audio.ui();
      const i = LADDER.indexOf(this.game.athletes[1].key);
      const nk = LADDER[Math.min(LADDER.length - 1, i + 1)];
      this.sel = LADDER.indexOf(nk);
      this.onStart && this.onStart(nk);
    });
    $('.totitle', en).addEventListener('click', () => { this.audio.ui(); this.onTitle && this.onTitle(); });
    window.addEventListener('keydown', (e) => {
      if (this.mode === 'title' && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); this.audio.unlock(); this.onStart && this.onStart(this.selectedOpp()); }
      else if (this.mode === 'end' && this.endT > 1.2 && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); $('.again', en).click(); }
      else if (this.mode === 'title' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { this.sel = clamp(this.sel + (e.key === 'ArrowLeft' ? -1 : 1), 0, this.unlocked - 1); this.renderLadder(); }
      else if (this.mode === 'play' && this.game.replay && e.key) { this.game.replay.skip = true; }
    });
    this.el.replay.addEventListener('click', () => { if (this.game.replay) this.game.replay.skip = true; });
    this.renderLadder();
    this.renderHow();
  }

  ready() { this.drawLogo(); }

  drawLogo() {
    const c = $('.logo', this.el.title);
    const short = this.H < 480;
    const w = Math.min(this.W * (short ? 0.6 : 0.9), 620), h = Math.min(this.H * (short ? 0.3 : (this.W > this.H ? 0.3 : 0.24)), w * 0.5);
    drawLogo(c, w, h);
  }

  renderLadder() {
    const L = $('.ladder', this.el.title);
    L.innerHTML = LADDER.map((k, i) => {
      const d = ATHLETES[k];
      const locked = i >= this.unlocked;
      const beat = i < this.unlocked - 1;
      return `<div class="card ${i === this.sel ? 'sel' : ''} ${locked ? 'locked' : ''}" data-i="${i}" style="--c:${hex(d.colors.jersey)};--c2:${hex(d.colors.jersey2)}">
        <div class="no">${i + 1}</div>${silhouette(k)}<div class="nm">${locked ? 'LOCKED' : d.name}</div><div class="bl">${locked ? 'Beat ' + ATHLETES[LADDER[i - 1]].name : d.blurb}</div>${beat ? '<div class="beat">BEAT</div>' : ''}</div>`;
    }).join('');
    L.querySelectorAll('.card').forEach((c) => c.addEventListener('click', (e) => {
      e.stopPropagation();
      const i = +c.dataset.i;
      if (i < this.unlocked) { this.sel = i; this.audio.unlock(); this.audio.ui(); this.renderLadder(); }
    }));
    const rec = $('.rec', this.el.title);
    rec.textContent = `RECORD ${this.record.w}-${this.record.l}`;
  }

  renderHow() {
    const how = $('.how', this.el.title);
    const touch = this.controls.isTouch || (window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    how.innerHTML = touch
      ? '<b>LEFT THUMB</b> run &nbsp; <b>RIGHT THUMB</b> hold, release at the top to shoot &middot; swipe to cross or step back'
      : '<b>WASD</b> run &nbsp; <b>SPACE</b> hold, release at the top &nbsp; <b>Q E</b> cross &nbsp; <b>L</b> step back &nbsp; <b>SHIFT</b> burst &nbsp; <b>K</b> steal';
  }

  selectedOpp() { return LADDER[this.sel]; }

  show(mode) {
    this.mode = mode;
    const E = this.el;
    E.title.classList.toggle('hidden', mode !== 'title');
    E.end.classList.toggle('hidden', mode !== 'end');
    E.board.classList.toggle('hidden', mode !== 'play');
    if (mode !== 'play' || !this.game.replay) E.replay.classList.add('hidden');
    E.pads.classList.toggle('hidden', mode !== 'play');
    if (mode === 'title') { this.renderLadder(); this.renderHow(); this.drawLogo(); }
    if (mode === 'play') {
      const o = this.game.athletes[1];
      $('.t1 .nm', E.board).textContent = o.def.name;
      E.board.style.setProperty('--c0', hex(this.game.athletes[0].def.colors.jersey));
      E.board.style.setProperty('--c1', hex(o.def.colors.jersey));
      E.board.style.setProperty('--k1', hex(o.def.colors.jersey2));
    }
    this.controls.enabled = mode === 'play';
  }

  resize(W, H) {
    this.W = W; this.H = H;
    this.boardBottom = 0;
    this.root.classList.toggle('portrait', H > W * 1.1);
    this.root.classList.toggle('short', H < 480);
    if (this.mode === 'title') this.drawLogo();
  }

  hit() { return false; }

  banner(text, cls, dur = 1.6) {
    const b = this.el.banner;
    b.textContent = text;
    b.className = 'banner on ' + (cls || '');
    this.bannerT = dur;
  }

  onEvent(type, d) {
    const g = this.game;
    if (g.attract) return;
    switch (type) {
      case 'intro': {
        const I = this.el.intro;
        $('.who', I).textContent = d.opp.def.name;
        $('.blurb', I).textContent = d.opp.def.blurb || '';
        I.style.setProperty('--c', hex(d.opp.def.colors.jersey));
        I.classList.remove('hidden');
        this.introT = 2.3;
        break;
      }
      case 'score':
        if (d.total[d.a.id] === WIN_SCORE - 1 && d.total[1 - d.a.id] < WIN_SCORE - 1) this.banner(d.a.id === 0 ? 'GAME POINT' : 'THEIR GAME POINT', d.a.id === 0 ? 'hot' : 'cold', 2);
        this.pulse(d.a.id);
        break;
      case 'heated': this.banner(d.a.id === 0 ? 'YOU ARE HEATED' : d.a.def.name + ' IS HEATED', d.a.id === 0 ? 'hot' : 'cold', 2.2); break;
      case 'cool': if (d.id === 0) this.banner('COOLED OFF', 'cold', 1.2); break;
      case 'change': if (d.a.id === 0 && g.needClear) this.banner('CLEAR IT PAST THE ARC', 'hot', 1.8); break;
      case 'cleared': if (d.a.id === 0) this.banner('CLEARED', '', 0.8); break;
      case 'shot':
        if (d.a.id === 0 || g.botOn) { this.meter.result = d.rating; this.meter.resultT = 0.9; }
        break;
      case 'replay': this.el.replay.classList.remove('hidden'); break;
      case 'replayEnd': this.el.replay.classList.add('hidden'); break;
      case 'over': {
        this.endT = 0;
        const win = d.win;
        if (win) {
          const i = LADDER.indexOf(d.opp);
          this.unlocked = Math.max(this.unlocked, Math.min(LADDER.length, i + 2));
          this.store.set('ltb_unlocked', this.unlocked);
          this.record.w++;
        } else this.record.l++;
        this.store.set('ltb_record', this.record);
        this.pendingEnd = 2.6;
        break;
      }
      default: break;
    }
  }

  pulse(i) {
    const t = this.el.board.querySelector('.t' + i);
    t.classList.remove('pulse');
    void t.offsetWidth;
    t.classList.add('pulse');
  }

  showEnd() {
    const g = this.game, E = this.el.end, r = g.result;
    if (!r) return;
    this.show('end');
    const o = g.athletes[1];
    $('.res', E).textContent = r.win ? 'BLOCK LIT' : 'LIGHTS OUT';
    $('.res', E).className = 'res ' + (r.win ? 'win' : 'loss');
    $('.fin', E).innerHTML = `<span>YOU ${r.score[0]}</span><em>${r.win ? 'beat' : 'lost to'}</em><span>${o.def.name} ${r.score[1]}</span>`;
    const s = g.player.stats;
    $('.st', E).innerHTML = `<div><b>${s.fgm}/${s.fga}</b>shots</div><div><b>${s.dunks}</b>dunks</div><div><b>${s.pure}</b>pure</div><div><b>${s.ankles}</b>ankles</div><div><b>${s.blocks}</b>blocks</div><div><b>${s.steals}</b>steals</div>`;
    const i = LADDER.indexOf(o.key);
    const nb = $('.next', E);
    const hasNext = r.win && i < LADDER.length - 1;
    nb.style.display = hasNext ? '' : 'none';
    if (hasNext) nb.textContent = 'NEXT: ' + ATHLETES[LADDER[i + 1]].name;
    if (r.win && i === LADDER.length - 1) $('.res', E).textContent = 'CITY LIT';
    if (r.win) this.sel = Math.min(this.unlocked - 1, i + 1);
  }

  tick(dt) {
    if (this.bannerT > 0) { this.bannerT -= dt; if (this.bannerT <= 0) this.el.banner.className = 'banner'; }
    if (this.introT > 0) { this.introT -= dt; if (this.introT <= 0) this.el.intro.classList.add('hidden'); }
    if (this.pendingEnd > 0) { this.pendingEnd -= dt; if (this.pendingEnd <= 0) this.showEnd(); }
    if (this.mode === 'end') this.endT = (this.endT || 0) + dt;
    if (this.meter.resultT > 0) this.meter.resultT -= dt;
  }

  render(cam, W, H) {
    const g = this.game, E = this.el;
    if (this.mode !== 'play') { E.meter.classList.add('hidden'); return; }
    // scoreboard
    const b = E.board;
    // look the pieces up once; this runs every frame
    const C = this._c || (this._c = {
      sc: b.querySelectorAll('.sc'), hb: b.querySelectorAll('.heat i'), t: [b.querySelector('.t0'), b.querySelector('.t1')],
      clock: b.querySelector('.clock'), mword: E.meter.querySelector('.mword'),
      lm: E.pads.querySelector('.live-move'), lk: E.pads.querySelector('.live-knob'), la: E.pads.querySelector('.live-act'), lbl: E.pads.querySelector('.act .lbl'),
    });
    const sc = C.sc;
    if (sc[0].textContent !== String(g.score[0])) sc[0].textContent = g.score[0];
    if (sc[1].textContent !== String(g.score[1])) sc[1].textContent = g.score[1];
    const hb = C.hb;
    for (let i = 0; i < 2; i++) {
      const a = g.athletes[i];
      const wpc = a.heated > 0 ? 100 : Math.round(a.heat * 100);
      if (this['_hw' + i] !== wpc) { this['_hw' + i] = wpc; hb[i].style.width = wpc + '%'; }
      C.t[i].classList.toggle('heated', a.heated > 0);
      C.t[i].classList.toggle('ball', g.offense === a && (g.live || g.phase === 'check'));
    }
    const ck = Math.max(0, Math.ceil(g.shotClock));
    const cl = C.clock;
    if (cl.textContent !== String(ck)) cl.textContent = ck;
    cl.classList.toggle('low', ck <= 4 && g.live);
    // release ring
    const me = g.botOn ? g.athletes[0] : g.athletes[0];
    const s = me.shot;
    const M = E.meter;
    let show = false;
    if (me.state === 'shoot' && s && !g.replay) {
      show = true;
      const T = me.shotTimes();
      // full circle = 1.25x the time to the top, the window sits at 80%
      const toApex = s.takeoff >= 0 ? s.apex : T.takeoff + 0.27;
      const p = s.released ? (s.rel / (toApex * 1.25)) : s.t / (toApex * 1.25);
      M.style.setProperty('--p', clamp(p, 0, 1).toFixed(3));
      const win = 0.05 * (me.heated > 0 ? 1.6 : 1) / (toApex * 1.25);
      M.style.setProperty('--w', win.toFixed(3));
    }
    if (this.meter.resultT > 0 && this.meter.result) show = true;
    if (show) {
      if (!this.boardBottom) { const r = E.board.getBoundingClientRect(); if (r.height > 0) this.boardBottom = r.bottom + 40; }
      _v.set(me.pos.x, me.y + me.rig.headY + 0.55, me.pos.z).project(cam);
      // never over the scoreboard
      const x = (_v.x * 0.5 + 0.5) * W, y = Math.max((-_v.y * 0.5 + 0.5) * H, this.boardBottom || 0);
      M.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      M.classList.remove('hidden');
      const res = this.meter.resultT > 0 ? this.meter.result : '';
      M.dataset.r = res;
      const word = { pure: 'PURE', good: 'GOOD', early: 'EARLY', late: 'LATE', layup: '' }[res] || '';
      const mw = C.mword;
      if (mw.textContent !== word) mw.textContent = word;
    } else M.classList.add('hidden');
    // touch pads
    const P = E.pads;
    const touch = this.controls.isTouch;
    P.classList.toggle('touch', touch);
    if (touch) {
      const v = this.controls.vis;
      const lm = C.lm, lk = C.lk, la = C.la;
      if (v.moveA) {
        const R = this.controls.padR();
        lm.style.cssText = `display:block;width:${R * 2}px;height:${R * 2}px;transform:translate(${v.moveA[0] - R}px,${v.moveA[1] - R}px)`;
        lk.style.cssText = `display:block;transform:translate(${v.moveP[0] - 22}px,${v.moveP[1] - 22}px)`;
      } else { lm.style.display = 'none'; lk.style.display = 'none'; }
      if (v.act) la.style.cssText = `display:block;transform:translate(${v.act[0] - 46}px,${v.act[1] - 46}px)`;
      else la.style.display = 'none';
      la.classList.toggle('hold', v.actHold);
      P.classList.toggle('moving', !!v.moveA);
      P.classList.toggle('acting', !!v.act);
      const off = g.ball.holder === g.athletes[0];
      const lbl = off ? (Math.hypot(me.pos.x - RIM.x, me.pos.z - RIM.z) < 2.8 ? 'DUNK' : 'SHOOT') : 'BLOCK';
      if (lbl !== this._lbl) { this._lbl = lbl; C.lbl.textContent = lbl; }
      P.classList.toggle('def', !off);
    }
    E.board.classList.toggle('dim', !!g.replay);
    if (!!g.replay !== this._rep) { this._rep = !!g.replay; E.replay.classList.toggle('hidden', !g.replay); }
  }
}
