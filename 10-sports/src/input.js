// Human controls, written into the same Input object the bot uses.
// Touch: left half is a floating run pad, right half is a gesture pad
//   (hold and release to shoot or jump, swipe sideways to cross, down to step back, up to burst).
// Keyboard: WASD or arrows to move, Space or J to shoot/jump (hold, release at the top),
//   Q / E cross left / right, K cross toward your run (steal on defense), L step back, Shift burst.
// Mouse: left button shoots like Space.

export class Controls {
  constructor(el) {
    this.el = el;
    this.keys = new Set();
    this.touchMove = null;  // {id, ax, ay, x, y}
    this.touchAct = null;   // {id, x0, y0, t0, x, y, mode: 'pending'|'hold'|'swipe'}
    this.mouseShoot = false;
    this.pending = [];      // events to apply on the next tick
    this.enabled = true;
    let coarse = false;
    try { coarse = (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || navigator.maxTouchPoints > 0; } catch (e) { coarse = false; }
    this.isTouch = coarse;
    this.lastTouchT = -1e9;
    this.vis = { moveA: null, moveP: null, act: null, actHold: false, swipe: null, swipeT: 0 };
    this.onFirstGesture = null;
    this.uiHit = null;      // function(x, y) -> true when a UI element took the tap
    this.now = 0;
    const opt = { passive: false };
    el.addEventListener('pointerdown', (e) => this.down(e), opt);
    el.addEventListener('pointermove', (e) => this.move(e), opt);
    el.addEventListener('pointerup', (e) => this.up(e), opt);
    el.addEventListener('pointercancel', (e) => this.up(e), opt);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => this.key(e, true));
    window.addEventListener('keyup', (e) => this.key(e, false));
    window.addEventListener('blur', () => { this.keys.clear(); this.mouseShoot = false; this.touchMove = null; this.touchAct = null; });
  }

  gesture() { if (this.onFirstGesture) this.onFirstGesture(); }

  key(e, down) {
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
    if (down) {
      this.gesture();
      if (!this.keys.has(k)) {
        if (k === 'q') this.pending.push({ cross: -1 });
        if (k === 'e') this.pending.push({ cross: 1 });
        if (k === 'k') this.pending.push({ crossRun: true });
        if (k === 'l') this.pending.push({ stepback: true });
        if (k === 'Shift') this.pending.push({ burst: true });
      }
      this.keys.add(k);
    } else this.keys.delete(k);
  }

  down(e) {
    e.preventDefault();
    this.gesture();
    const r = this.el.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    if (this.uiHit && this.uiHit(x, y, e)) return;
    try { this.el.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    // a mouse on a touch-first device (or a phone emulator) uses the same zones as a thumb
    if (e.pointerType === 'mouse' && !this.isTouch) {
      if (e.button === 0) this.mouseShoot = true;
      if (e.button === 2) this.pending.push({ crossRun: true });
      return;
    }
    if (e.pointerType !== 'mouse') this.isTouch = true;
    this.lastTouchT = this.now;
    if (x < r.width * 0.5) {
      this.touchMove = { id: e.pointerId, ax: x, ay: y, x, y };
    } else {
      this.touchAct = { id: e.pointerId, x0: x, y0: y, t0: this.now, x, y, mode: 'pending' };
    }
  }

  move(e) {
    const r = this.el.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const m = this.touchMove;
    if (m && m.id === e.pointerId) {
      e.preventDefault();
      m.x = x; m.y = y;
      // the anchor floats so the thumb never runs off the pad
      const R = this.padR();
      const dx = x - m.ax, dy = y - m.ay, d = Math.hypot(dx, dy);
      if (d > R * 1.25) { m.ax = x - dx / d * R * 1.25; m.ay = y - dy / d * R * 1.25; }
    }
    const a = this.touchAct;
    if (a && a.id === e.pointerId) {
      e.preventDefault();
      a.x = x; a.y = y;
      if (a.mode === 'pending' || a.mode === 'hold') {
        const dx = x - a.x0, dy = y - a.y0;
        const d = Math.hypot(dx, dy);
        const fast = this.now - a.t0 < 0.3;
        if (d > this.swipeR() && (a.mode === 'pending' || fast)) {
          if (a.mode === 'hold') this.pending.push({ cancelHold: true });
          a.mode = 'swipe';
          if (Math.abs(dx) > Math.abs(dy) * 0.9) this.pending.push({ cross: dx > 0 ? 1 : -1, swipe: true });
          else if (dy > 0) this.pending.push({ stepback: true, swipe: true });
          else this.pending.push({ burst: true, swipe: true });
          this.vis.swipe = { dx, dy };
          this.vis.swipeT = this.now;
        }
      }
    }
  }

  up(e) {
    const m = this.touchMove;
    if (m && m.id === e.pointerId) this.touchMove = null;
    const a = this.touchAct;
    if (a && a.id === e.pointerId) {
      if (a.mode === 'pending') this.pending.push({ tap: true });
      this.touchAct = null;
    }
    if (e.pointerType === 'mouse' && e.button === 0) this.mouseShoot = false;
    if (e.pointerType === 'mouse' && this.isTouch && this.touchMove && this.touchMove.id === e.pointerId) this.touchMove = null;
  }

  padR() { return Math.max(44, Math.min(70, Math.min(window.innerWidth, window.innerHeight) * 0.11)); }
  swipeR() { return Math.max(26, Math.min(window.innerWidth, window.innerHeight) * 0.055); }

  // called each sim tick: write into an Input
  apply(inp, dt, game, me) {
    this.now += dt;
    if (!this.enabled) { inp.mx = 0; inp.mz = 0; if (inp.shoot) { inp.shoot = false; inp.shootUp = true; } this.pending.length = 0; return; }
    let mx = 0, mz = 0;
    const K = this.keys;
    if (K.has('a') || K.has('ArrowLeft')) mx -= 1;
    if (K.has('d') || K.has('ArrowRight')) mx += 1;
    if (K.has('w') || K.has('ArrowUp')) mz -= 1;
    if (K.has('s') || K.has('ArrowDown')) mz += 1;
    if (this.touchMove) {
      const m = this.touchMove, R = this.padR();
      mx = (m.x - m.ax) / R; mz = (m.y - m.ay) / R;
      const l = Math.hypot(mx, mz);
      if (l < 0.12) { mx = 0; mz = 0; } else if (l > 1) { mx /= l; mz /= l; }
    }
    const l = Math.hypot(mx, mz);
    if (l > 1) { mx /= l; mz /= l; }
    inp.mx = mx; inp.mz = mz;
    // the touch hold becomes a press shortly after the finger lands (so a swipe can't fire a shot)
    const a = this.touchAct;
    if (a && a.mode === 'pending' && this.now - a.t0 > 0.075) a.mode = 'hold';
    const held = K.has(' ') || K.has('j') || this.mouseShoot || (a && a.mode === 'hold');
    if (held && !inp.shoot) { inp.shoot = true; inp.shootDown = true; }
    if (!held && inp.shoot && !inp.auto) { inp.shoot = false; inp.shootUp = true; }
    // a tapped shot lets go on its own a touch early: a good shot, never a pure one
    if (inp.auto) {
      this.autoT = (this.autoT || 0) + 1;
      if (held || (this.autoT > 8 && me && me.state !== 'shoot')) { inp.auto = false; if (!held && inp.shoot) { inp.shoot = false; inp.shootUp = true; } }
    }
    for (const ev of this.pending) {
      if (ev.cancelHold && inp.shoot) { inp.shoot = false; inp.shootUp = true; }
      if (ev.cross) inp.cross = ev.cross;
      if (ev.crossRun) {
        if (me && game && game.ball.holder !== me) inp.steal = true;
        else inp.cross = mx !== 0 ? Math.sign(mx) : (me ? (me.animator.dr.side > 0 ? 1 : -1) * Math.sign(Math.cos(me.facing) || 1) * -1 : 1);
      }
      if (ev.stepback) inp.stepback = true;
      if (ev.burst) inp.burst = true;
      // on defense any swipe is a steal
      if (ev.swipe && me && game && game.ball.holder && game.ball.holder !== me) { inp.steal = true; inp.cross = 0; inp.stepback = false; inp.burst = false; }
      if (ev.tap && me && game && game.ball.holder && game.ball.holder !== me && !inp.shoot) { inp.shoot = true; inp.shootDown = true; this._tapRelease = 2; }
      if (ev.tap && me && game && game.ball.holder === me && !inp.shoot) { inp.shoot = true; inp.shootDown = true; inp.auto = true; this.autoT = 0; }
    }
    // a quick tap on defense is a short jump
    if (this._tapRelease > 0 && !a) { this._tapRelease--; if (this._tapRelease === 0 && inp.shoot && !held) { inp.shoot = false; inp.shootUp = true; } }
    this.pending.length = 0;
    // for drawing
    this.vis.moveA = this.touchMove ? [this.touchMove.ax, this.touchMove.ay] : null;
    this.vis.moveP = this.touchMove ? [this.touchMove.x, this.touchMove.y] : null;
    this.vis.act = this.touchAct ? [this.touchAct.x0, this.touchAct.y0, this.touchAct.x, this.touchAct.y] : null;
    this.vis.actHold = !!(a && a.mode === 'hold');
  }
}
