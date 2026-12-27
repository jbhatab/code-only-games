// The one input layer. Mouse, touch and the built in bot all come through down/move/up in CSS pixels.

import * as L from './layout.js';

const TOUCH_LIFT = 46; // px: what a finger carries floats above the fingertip so it stays visible

export class Input {
  constructor(game) {
    this.g = game;
    this.id = null;
    this.x = 0; this.y = 0;
    this.type = 'mouse';
    this.down0 = [0, 0];
    this.w = [0, 0, 0];
    this.s = [0, 0, 0];
    this.hoverPick = null;
    this.lastAction = 0;
    this.enabled = true;
  }

  attach(el) {
    const opt = { passive: false };
    el.addEventListener('pointerdown', (e) => {
      if (this.id !== null) return;
      e.preventDefault();
      try { el.setPointerCapture(e.pointerId); } catch (err) { /* capture is optional */ }
      this.g.onUserGesture();
      this.down(e.clientX, e.clientY, e.pointerId, e.pointerType);
    }, opt);
    el.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.id) { if (this.id === null && e.pointerType === 'mouse') this.hover(e.clientX, e.clientY); return; }
      e.preventDefault();
      this.move(e.clientX, e.clientY, e.pointerId);
    }, opt);
    const end = (e) => { if (e.pointerId !== this.id) return; e.preventDefault(); this.up(e.clientX, e.clientY, e.pointerId); };
    el.addEventListener('pointerup', end, opt);
    el.addEventListener('pointercancel', end, opt);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  lift() { return this.type === 'touch' ? TOUCH_LIFT : 0; }

  planeFor(kind) {
    switch (kind) {
      case 'ladle': return L.POT_LIQUID;
      case 'knife': return L.WS + 0.06;
      case 'bowl': return L.WS + 0.2;
      case 'basket': return L.HOLD_Y + 0.12;
      default: return L.HOLD_Y;
    }
  }

  down(x, y, id = 1, type = 'mouse') {
    if (!this.enabled) return;
    this.id = id; this.type = type || 'mouse'; this.x = x; this.y = y;
    this.down0[0] = x; this.down0[1] = y;
    this.lastAction = this.g.sim.time;
    const sim = this.g.sim;
    const cam = this.g.camera;
    const n = sim.pickables();
    let best = null, bestScore = 1e9;
    const slop = this.type === 'touch' ? 14 : 6;
    for (let i = 0; i < n; i++) {
      const p = sim.picks[i];
      cam.project(p.x, p.y, p.z, this.s);
      const rp = Math.max(cam.pixelRadius(p.x, p.y, p.z, p.r), 24) + slop;
      const d = Math.hypot(this.s[0] - x, this.s[1] - y);
      if (d < rp) {
        const score = d / rp + (p.kind === 'ladle' ? 0.35 : 0);
        if (score < bestScore) { bestScore = score; best = p; }
      }
    }
    if (!best) { this.g.onEmptyTap(x, y); return; }
    const kind = best.kind;
    const py = this.planeFor(kind);
    const lift = kind === 'ladle' || kind === 'knife' ? 0 : this.lift();
    cam.unproject(x, y - lift, py, this.w);
    sim.grab(kind, best.ref, this.w[0], this.w[1], this.w[2]);
    this.update();
  }

  move(x, y, id = 1) {
    if (id !== this.id) return;
    this.x = x; this.y = y;
    this.lastAction = this.g.sim.time;
    this.update();
  }

  up(x, y, id = 1) {
    if (id !== this.id) return;
    this.x = x; this.y = y;
    this.update();
    this.g.sim.release();
    this.id = null;
    this.lastAction = this.g.sim.time;
  }

  hover(x, y) { this.x = x; this.y = y; }

  // Re-aim the held item every tick, so targets that move (sliding bowls) stay accurate.
  update() {
    const sim = this.g.sim;
    const h = sim.hand;
    if (!h.kind || this.id === null) return;
    const cam = this.g.camera;
    const kind = h.kind;
    const lift = kind === 'ladle' || kind === 'knife' ? 0 : this.lift();
    const py = this.planeFor(kind);
    cam.unproject(this.x, this.y - lift, py, this.w);
    // hovered target: nearest in screen space to where the item is drawn
    const n = sim.targets(kind);
    let best = null, bestD = 1e9;
    const ix = this.x, iy = this.y - lift;
    for (let i = 0; i < n; i++) {
      const t = sim.targs[i];
      cam.project(t.x, t.y, t.z, this.s);
      const rp = Math.max(cam.pixelRadius(t.x, t.y, t.z, t.r), 30) + (this.type === 'touch' ? 10 : 4);
      let d = Math.hypot(this.s[0] - ix, this.s[1] - iy);
      if (t.kind === 'cust') {
        // a customer is a tall target: their whole column above the ledge
        const dx = Math.abs(this.s[0] - ix);
        const top = this.s[1] - rp * 1.4, bot = this.s[1] + rp * 0.9;
        d = iy < top ? Math.hypot(dx, top - iy) : iy > bot ? Math.hypot(dx, iy - bot) : dx;
      }
      if (d < rp && d < bestD) { bestD = d; best = t; }
    }
    sim.handTo(this.w[0], this.w[1], this.w[2], best ? best.kind : '', best ? best.ref : -1);
  }

  tick() { if (this.id !== null) this.update(); }

  // where the pointer currently hovers, for the hint hand and cursor
  holding() { return this.id !== null; }
}
