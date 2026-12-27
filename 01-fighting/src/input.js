// The input layer. Keyboard, mouse and touch gestures all become the same small frame:
// { mx: -1..1 screen direction, guard, light, heavy, special, throw, dash: -1|0|1 }.
// The demo bot writes into this same layer through setVirtual().

export class Input {
  constructor(el, opts) {
    this.el = el;
    this.opts = opts; // { facing(): +1|-1, onUi(x, y, type): bool (true if the UI took it), active(): bool }
    this.keys = new Set();
    this.q = { light: 0, heavy: 0, special: 0, throw: 0 };
    this.dashQ = 0;
    this.lastTap = { left: -1e9, right: -1e9 };
    this.touchL = null; // the stance thumb
    this.touchR = null; // the brush thumb
    this.virtual = null;
    this.frameOut = { mx: 0, guard: false, light: false, heavy: false, special: false, throw: false, dash: 0 };
    this.trails = []; // brush trails drawn by the HUD
    this.rings = [];
    this.used = { tap: 0, swipeF: 0, swipeU: 0, swipeB: 0, hold: 0, drag: 0 };
    this.lastKind = 'none';
    this.bind();
  }

  bind() {
    const kd = (e) => {
      if (e.repeat) { if (this.isGameKey(e.code)) e.preventDefault(); return; }
      const c = e.code;
      if (this.isGameKey(c)) e.preventDefault();
      this.lastKind = 'keys';
      if (this.opts.onKey && this.opts.onKey(c)) return;
      this.keys.add(c);
      const now = performance.now();
      if (c === 'KeyJ' || c === 'KeyZ') this.q.light++;
      if (c === 'KeyK' || c === 'KeyX') this.q.heavy++;
      if (c === 'KeyL' || c === 'KeyC') this.q.special++;
      if (c === 'KeyI' || c === 'KeyV' || c === 'KeyU') this.q.throw++;
      if (c === 'ArrowLeft' || c === 'KeyA') { if (now - this.lastTap.left < 230) this.dashQ = -1; this.lastTap.left = now; }
      if (c === 'ArrowRight' || c === 'KeyD') { if (now - this.lastTap.right < 230) this.dashQ = 1; this.lastTap.right = now; }
      if (c === 'ShiftLeft' || c === 'ShiftRight') this.dashQ = this.axisKeys() || (this.opts.facing ? this.opts.facing() : 1);
    };
    const ku = (e) => { this.keys.delete(e.code); };
    window.addEventListener('keydown', kd, { passive: false });
    window.addEventListener('keyup', ku);
    window.addEventListener('blur', () => { this.keys.clear(); this.touchL = this.touchR = null; });

    const el = this.el;
    const pd = (e) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      this.lastKind = e.pointerType === 'mouse' ? 'mouse' : 'touch';
      if (this.opts.onUi && this.opts.onUi(x, y, 'down', e)) return;
      if (!this.opts.active()) return;
      try { el.setPointerCapture(e.pointerId); } catch (err) { /* ignored */ }
      if (e.pointerType === 'mouse') {
        if (e.button === 2) this.q.heavy++; else if (e.button === 1) this.q.special++; else this.q.light++;
        this.rings.push({ x, y, t: 0, big: e.button === 2 });
        return;
      }
      const w = r.width;
      const t = { id: e.pointerId, x0: x, y0: y, x, y, t0: performance.now(), done: false, ax: x, lastX: x, lastT: performance.now(), pts: [x, y] };
      if (x < w * 0.5) {
        if (this.touchL) return;
        this.touchL = t; this.used.hold++;
        this.rings.push({ x, y, t: 0, guard: true });
      } else {
        if (this.touchR) return;
        this.touchR = t;
        this.rings.push({ x, y, t: 0 });
        this.trails.push(t.trail = { pts: [x, y], t: 0, live: true });
      }
    };
    const pm = (e) => {
      const r = el.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      if (this.opts.onUi && this.opts.onUi(x, y, 'move', e)) return;
      const now = performance.now();
      if (this.touchL && e.pointerId === this.touchL.id) {
        const t = this.touchL;
        t.x = x; t.y = y;
        const dx = x - t.ax;
        // flick: a quick burst of travel becomes a dash
        const vx = (x - t.lastX) / Math.max(1, now - t.lastT);
        if (Math.abs(vx) > 1.25 && !t.flicked && Math.abs(x - t.x0) > 30) {
          this.dashQ = Math.sign(vx); t.flicked = true;
        }
        t.lastX = x; t.lastT = now;
        if (Math.abs(dx) > 62) t.ax = x - Math.sign(dx) * 62;
        if (Math.abs(x - t.x0) > 16) this.used.drag++;
      }
      if (this.touchR && e.pointerId === this.touchR.id) {
        const t = this.touchR;
        t.x = x; t.y = y;
        if (t.trail) { t.trail.pts.push(x, y); if (t.trail.pts.length > 80) t.trail.pts.splice(0, 2); }
        if (!t.done) {
          const dx = x - t.x0, dy = y - t.y0;
          if (Math.hypot(dx, dy) > 28) {
            t.done = true;
            const f = this.opts.facing ? this.opts.facing() : 1;
            if (-dy > Math.abs(dx) * 0.9) { this.q.special++; this.used.swipeU++; }
            else if (dx * f < -Math.abs(dy) * 0.6) { this.q.throw++; this.used.swipeB++; }
            else { this.q.heavy++; this.used.swipeF++; }
          }
        }
      }
    };
    const pu = (e) => {
      const r = el.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      if (this.opts.onUi && this.opts.onUi(x, y, 'up', e)) { /* still release thumbs below */ }
      if (this.touchL && e.pointerId === this.touchL.id) this.touchL = null;
      if (this.touchR && e.pointerId === this.touchR.id) {
        const t = this.touchR;
        if (!t.done) { this.q.light++; this.used.tap++; }
        if (t.trail) t.trail.live = false;
        this.touchR = null;
      }
    };
    el.addEventListener('pointerdown', pd, { passive: false });
    el.addEventListener('pointermove', pm, { passive: false });
    el.addEventListener('pointerup', pu);
    el.addEventListener('pointercancel', pu);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    // no scrolling, zooming or selecting while playing
    for (const ev of ['touchstart', 'touchmove', 'gesturestart', 'dblclick']) {
      el.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
    }
  }

  isGameKey(c) {
    return /^(Arrow|Key[ADSJKLIZXCVU]|Space|Shift)/.test(c);
  }

  axisKeys() {
    const k = this.keys;
    let mx = 0;
    if (k.has('ArrowLeft') || k.has('KeyA')) mx -= 1;
    if (k.has('ArrowRight') || k.has('KeyD')) mx += 1;
    return mx;
  }

  setVirtual(out) { this.virtual = out; }

  // One input frame per simulation tick.
  frame() {
    const o = this.frameOut;
    if (this.virtual) {
      const v = this.virtual;
      o.mx = v.mx; o.guard = v.guard; o.light = v.light; o.heavy = v.heavy; o.special = v.special; o.throw = v.throw; o.dash = v.dash;
      return o;
    }
    let mx = this.axisKeys();
    let guard = this.keys.has('ArrowDown') || this.keys.has('KeyS');
    const tl = this.touchL;
    if (tl) {
      const dx = tl.x - tl.ax;
      if (Math.abs(tl.x - tl.x0) > 16 || Math.abs(dx) > 16) {
        mx = Math.sign(dx) || mx;
        const f = this.opts.facing ? this.opts.facing() : 1;
        guard = mx * f < 0;
      } else guard = true;
    }
    o.mx = mx; o.guard = guard;
    o.light = this.q.light > 0; if (o.light) this.q.light--;
    o.heavy = this.q.heavy > 0; if (o.heavy) this.q.heavy--;
    o.special = this.q.special > 0; if (o.special) this.q.special--;
    o.throw = this.q.throw > 0; if (o.throw) this.q.throw--;
    o.dash = this.dashQ; this.dashQ = 0;
    return o;
  }

  clear() {
    this.q.light = this.q.heavy = this.q.special = this.q.throw = 0; this.dashQ = 0;
  }

  // HUD effects age with real time
  age(dt) {
    for (const r of this.rings) r.t += dt;
    while (this.rings.length && this.rings[0].t > 0.5) this.rings.shift();
    for (const t of this.trails) if (!t.live) t.t += dt;
    while (this.trails.length && this.trails[0].t > 0.45) this.trails.shift();
  }
}
