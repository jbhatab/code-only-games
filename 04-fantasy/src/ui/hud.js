// HTML and SVG overlays: the title, vitals, the Warden's seals, markers that float over the world,
// short contextual hints, and the end screen. DOM writes only happen when a value changes.
import * as THREE from 'three';

const _v = new THREE.Vector3();

const SEAL_SVG = '<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="15" fill="none" stroke="currentColor" stroke-width="2.4"/><circle cx="20" cy="20" r="9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-dasharray="3 2.5"/><circle cx="20" cy="20" r="3.4" fill="currentColor"/><path d="M20 2 V8 M20 32 V38 M2 20 H8 M32 20 H38" stroke="currentColor" stroke-width="2"/></svg>';
const LANTERN_SVG = '<svg viewBox="0 0 40 56"><path d="M20 3 a5 5 0 1 1 0.01 0" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M10 14 L30 14 L26 9 L14 9 Z" fill="currentColor"/><path d="M12 15 L12 44 M28 15 L28 44 M20 15 L20 44" stroke="currentColor" stroke-width="1.8"/><path d="M9 45 H31" stroke="currentColor" stroke-width="3"/><ellipse cx="20" cy="30" rx="6" ry="9" fill="#ffd27a" opacity="0.95"/></svg>';

export class Hud {
  constructor(ui, game) {
    this.ui = ui;
    this.g = game;
    this.cache = {};
    ui.insertAdjacentHTML('beforeend', `
      <div id="hud" class="hide">
        <div id="vitals">
          <div class="bar hp"><i></i><b></b></div>
          <div class="bar st"><i></i><b></b></div>
        </div>
        <div id="boss" class="hide">
          <div class="bname">The Old Warden</div>
          <div class="seals">${[0, 1, 2].map((i) => `<span class="seal" id="seal${i}">${SEAL_SVG}</span>`).join('')}</div>
          <div class="sbar"><i></i></div>
        </div>
        <div id="hint" class="hide"><span class="key"></span><span class="txt"></span></div>
        <div id="hookMark" class="hide"><div class="ring"></div></div>
        <div id="sealMark" class="hide"><div class="dia"></div></div>
        <div id="toast" class="hide"><div class="num"></div><div class="ttl"></div></div>
        <div id="perfect" class="hide">Perfect</div>
      </div>
      <div id="title">
        <div class="tveil"></div>
        <div class="tbox">
          <div class="tlantern">${LANTERN_SVG}</div>
          <h1>Mossbound</h1>
          <div class="tsub">The Old Warden</div>
          <div class="tline">Climb the broken stair. Break the three seals.</div>
        </div>
        <div class="tbegin"><span class="pulse"></span><span class="tb">Tap to begin</span></div>
        <div class="tctl">
          <span class="desk">WASD move &middot; Mouse look &middot; Click strike &middot; Right click heavy &middot; Space roll &middot; E hook</span>
          <span class="tch">Left thumb moves &middot; Right thumb looks &middot; Buttons strike, roll and hook</span>
        </div>
        <div class="tbest"></div>
      </div>
      <div id="end" class="hide">
        <div class="ebox">
          <div class="etitle"></div>
          <div class="esub"></div>
          <div class="estats"></div>
          <div class="ebtn" id="again">Climb again</div>
        </div>
      </div>`);
    this.el = {
      hud: ui.querySelector('#hud'),
      hp: ui.querySelector('.bar.hp i'),
      hpLag: ui.querySelector('.bar.hp b'),
      st: ui.querySelector('.bar.st i'),
      stBar: ui.querySelector('.bar.st'),
      boss: ui.querySelector('#boss'),
      sbar: ui.querySelector('#boss .sbar i'),
      seals: [0, 1, 2].map((i) => ui.querySelector('#seal' + i)),
      hint: ui.querySelector('#hint'),
      hintKey: ui.querySelector('#hint .key'),
      hintTxt: ui.querySelector('#hint .txt'),
      hook: ui.querySelector('#hookMark'),
      seal: ui.querySelector('#sealMark'),
      toast: ui.querySelector('#toast'),
      toastNum: ui.querySelector('#toast .num'),
      toastTtl: ui.querySelector('#toast .ttl'),
      perfect: ui.querySelector('#perfect'),
      title: ui.querySelector('#title'),
      best: ui.querySelector('.tbest'),
      begin: ui.querySelector('.tb'),
      end: ui.querySelector('#end'),
      etitle: ui.querySelector('.etitle'),
      esub: ui.querySelector('.esub'),
      estats: ui.querySelector('.estats'),
      again: ui.querySelector('#again'),
    };
    this.hpLag = 1;
    this.toastT = 0;
    this.perfectT = 0;
    this.hintT = 0;
    // tapping the hook marker throws the hook at it
    this.el.hook.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.hookUid !== undefined) this.g.input.hookTarget = this.hookUid;
    });
  }

  set(key, el, prop, val) {
    if (this.cache[key] === val) return;
    this.cache[key] = val;
    if (prop === 'text') el.textContent = val;
    else if (prop === 'class') el.className = val;
    else if (prop === 'hide') el.classList.toggle('hide', val);
    else if (prop === 'edgeClass') el.classList.toggle('edge', val);
    else el.style[prop] = val;
  }

  showTitle(on, best) {
    this.el.title.classList.toggle('hide', !on);
    this.el.title.classList.toggle('gone', !on);
    if (on) this.el.best.textContent = best > 0 ? `Best ${best}` : '';
  }

  showEnd(won, stats, best, isNew) {
    const e = this.el;
    e.end.classList.remove('hide');
    e.end.style.opacity = '0';
    this.cache.endo = '0';
    e.end.classList.toggle('won', won);
    e.etitle.textContent = won ? 'The Warden Sleeps' : 'The Lantern Gutters';
    e.esub.textContent = won ? 'Moss blooms where the seals were broken.' : 'The stair waits for another climb.';
    const m = Math.floor(stats.time / 60), s = Math.floor(stats.time % 60);
    e.estats.innerHTML = `
      <div><b>${stats.seals}/3</b><span>Seals</span></div>
      <div><b>${m}:${String(s).padStart(2, '0')}</b><span>Time</span></div>
      <div><b>${stats.perfect}</b><span>Perfect rolls</span></div>
      <div class="big"><b>${stats.score}</b><span>${isNew ? 'New best' : 'Best ' + best}</span></div>`;
  }

  hideEnd() {
    this.el.end.classList.add('hide');
  }

  toast(num, title) {
    this.el.toastNum.textContent = num;
    this.el.toastTtl.textContent = title;
    this.toastT = 3.4;
  }

  perfect() {
    this.perfectT = 1;
  }

  hint(key, text, dur = 3) {
    const touch = this.g.input.touchMode;
    this.set('hk', this.el.hintKey, 'text', touch ? '' : key);
    this.set('hkh', this.el.hintKey, 'hide', touch || !key);
    this.set('ht', this.el.hintTxt, 'text', text);
    this.hintT = dur;
    this.hintDur = dur;
  }

  // world position to screen pixels; returns false when behind the camera
  project(p, cam, out) {
    _v.copy(p).project(cam);
    out.x = (_v.x * 0.5 + 0.5) * window.innerWidth;
    out.y = (-_v.y * 0.5 + 0.5) * window.innerHeight;
    out.z = _v.z;
    return _v.z < 1;
  }

  update(dt, cam) {
    const g = this.g, h = g.hero, e = this.el;
    const play = g.state === 'play';
    this.set('hudh', e.hud, 'hide', !play);
    if (this.cache.playing !== play) { this.cache.playing = play; document.body.classList.toggle('playing', play); }
    if (g.state === 'over') this.set('endo', e.end, 'opacity', Math.min(1, g.overT / 0.9).toFixed(2));
    if (!play) {
      this.set('hookh', e.hook, 'hide', true);
      this.set('sealh', e.seal, 'hide', true);
    }
    const hp = Math.max(0, h.hp / h.maxHp);
    this.hpLag = Math.max(hp, this.hpLag - dt * 0.35);
    this.set('hp', e.hp, 'transform', `scaleX(${hp.toFixed(3)})`);
    this.set('hpl', e.hpLag, 'transform', `scaleX(${this.hpLag.toFixed(3)})`);
    this.set('st', e.st, 'transform', `scaleX(${(h.st / h.stMax).toFixed(3)})`);
    this.set('stlow', e.stBar, 'class', 'bar st' + (h.st < 25 ? ' low' : ''));
    // the Warden's seals
    const boss = g.brain.phase >= 1 && g.brain.phase <= 3 && play;
    this.set('bossh', e.boss, 'hide', !boss);
    if (boss) {
      const w = g.warden;
      for (let i = 0; i < 3; i++) {
        const s = w.seals[i];
        this.set('seal' + i, e.seals[i], 'class', 'seal' + (s.broken ? ' broken' : s.active ? ' live' : ''));
      }
      const cur = w.seals.find((s) => s.active && !s.broken);
      this.set('sb', e.sbar, 'transform', `scaleX(${cur ? (cur.hp / cur.maxHp).toFixed(3) : 0})`);
    }
    // hook marker
    const ht = h.hookTarget;
    if (play && ht && this.project(ht.pos, cam, _m)) {
      this.set('hookh', e.hook, 'hide', false);
      this.set('hookt', e.hook, 'transform', `translate(${_m.x.toFixed(1)}px, ${_m.y.toFixed(1)}px)`);
      this.hookUid = ht.uid;
    } else {
      this.set('hookh', e.hook, 'hide', true);
      this.hookUid = undefined;
    }
    // seal marker: where to go
    const s = play ? g.currentSeal() : null;
    if (s) {
      const on = this.project(s.pos, cam, _m);
      const W = window.innerWidth, H = window.innerHeight;
      let x = _m.x, y = _m.y, edge = false;
      if (!on) { x = W - x; y = H - y; }
      const m = 34;
      if (!on || x < m || x > W - m || y < m + 60 || y > H - m) {
        edge = true;
        const cx = W / 2, cy = H / 2;
        const dx = x - cx, dy = y - cy;
        const k = Math.min((W / 2 - m) / Math.max(1, Math.abs(dx)), (H / 2 - m - 40) / Math.max(1, Math.abs(dy)));
        x = cx + dx * k;
        y = cy + dy * k;
      }
      const near = h.mode === 'body' && h.pos.distanceTo(s.pos) < 4;
      this.set('sealh', e.seal, 'hide', near);
      this.set('sealt', e.seal, 'transform', `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`);
      this.set('sealc', e.seal, 'edgeClass', edge);
    } else this.set('sealh', e.seal, 'hide', true);
    // fades follow game time, so a paused or stepped game shows them where they really are
    this.set('toasth', e.toast, 'hide', this.toastT <= 0);
    if (this.toastT > 0) {
      const k = 1 - this.toastT / 3.4;
      const a = Math.min(1, k / 0.12) * Math.min(1, (1 - k) / 0.25);
      this.set('toasto', e.toast, 'opacity', a.toFixed(2));
      this.set('toasts', e.toastTtl, 'letterSpacing', (0.14 + k * 0.08).toFixed(3) + 'em');
    }
    this.set('perfh', e.perfect, 'hide', this.perfectT <= 0);
    if (this.perfectT > 0) {
      const k = 1 - this.perfectT;
      this.set('perfo', e.perfect, 'opacity', (Math.min(1, k / 0.12) * Math.min(1, this.perfectT / 0.4)).toFixed(2));
      this.set('perft', e.perfect, 'transform', `translateY(${(-k * 14).toFixed(1)}px) scale(${(1 + Math.max(0, 0.15 - k) * 3).toFixed(3)})`);
    }
    this.set('hinth', e.hint, 'hide', this.hintT <= 0 || !play);
    if (this.hintT > 0) this.set('hinto', e.hint, 'opacity', Math.min(1, this.hintT / 0.4, (this.hintDur - this.hintT) / 0.25 + 0.2).toFixed(2));
  }

  // timers run on game time
  tick(dt) {
    if (this.toastT > 0) this.toastT -= dt;
    if (this.perfectT > 0) this.perfectT -= dt;
    if (this.hintT > 0) this.hintT -= dt;
  }
}

const _m = { x: 0, y: 0, z: 0 };
