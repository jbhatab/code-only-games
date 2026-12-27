// A built in cook. It reads the counter like a player, plans the next useful gesture and performs it
// through the same pointer layer a person uses (down, move, up in screen pixels).

import * as L from './layout.js';
import { COOK_TIME } from './sim.js';

const BUY_ORDER = ['basket3', 'ladle', 'bell', 'knife', 'bowl4', 'kettle', 'lid', 'radio'];

export class Bot {
  constructor(game) {
    this.g = game;
    this.on = false;
    this.steps = [];
    this.si = 0;
    this.st = 0;
    this.from = [0, 0];
    this.cur = [0, 0];
    this.s = [0, 0, 0];
    this.wait = 0;
    this.assign = new Map();   // bowl id -> customer idx
    this.busyNote = '';
    this.shopT = 0;
    this.speed = 1;
    this.think = 0;   // extra pause after each gesture, to imitate a slower human when balancing
  }

  setOn(v) {
    this.on = !!v;
    this.steps = []; this.si = 0;
    if (!v && this.g.input.id === 'bot') this.g.input.up(this.cur[0], this.cur[1], 'bot');
  }

  screen(p) {
    const w = typeof p === 'function' ? p() : p;
    this.g.camera.project(w[0], w[1], w[2], this.s);
    return [this.s[0], this.s[1]];
  }

  tick(dt) {
    if (!this.on) return;
    const sim = this.g.sim;
    if (sim.phase === 'title') { this.g.startGame(); return; }
    if (sim.phase === 'over') {
      this.shopT += dt;
      if (this.shopT > 4) { this.shopT = 0; this.g.restart(); }
      return;
    }
    if (sim.sub === 'break') { this.shop(dt); return; }
    this.shopT = 0;
    if (this.si < this.steps.length) { this.run(dt); return; }
    if (this.wait > 0) { this.wait -= dt; return; }
    const plan = this.plan();
    if (plan) { this.steps = plan; this.si = 0; this.st = 0; this.from = this.cur.slice(); }
    else this.wait = 0.1;
  }

  shop(dt) {
    const sim = this.g.sim;
    this.shopT += dt;
    if (this.shopT < 1.2) return;
    if (this.shopT > 1.2 && this.shopT < 99) {
      const want = [];
      if (sim.lanterns <= 3) want.push('lantern');
      want.push(...BUY_ORDER);
      if (sim.lanterns < 5) want.push('lantern');
      for (const id of want) {
        if (sim.offers.includes(id) && this.g.hud.tryBuy(id)) { this.shopT = 0.6; return; }
      }
      this.shopT = 100;
    }
    if (this.shopT > 101) { this.g.hud.pressContinue(); this.shopT = 0; }
  }

  run(dt) {
    const step = this.steps[this.si];
    const inp = this.g.input;
    this.st += dt;
    const k = step.t;
    if (k === 'down') {
      const p = this.screen(step.p); this.cur = p;
      inp.down(p[0], p[1], 'bot', 'mouse');
      this.next();
    } else if (k === 'up') {
      inp.up(this.cur[0], this.cur[1], 'bot');
      this.next();
      this.wait = 0.08 + Math.random() * 0.06 + this.think * (0.5 + Math.random());
    } else if (k === 'move') {
      const p = this.screen(step.p);
      const d = step.dur / this.speed;
      const f = Math.min(1, this.st / d);
      const e = f * f * (3 - 2 * f);
      this.cur = [this.from[0] + (p[0] - this.from[0]) * e, this.from[1] + (p[1] - this.from[1]) * e];
      if (inp.id === 'bot') inp.move(this.cur[0], this.cur[1], 'bot');
      if (f >= 1) this.next();
    } else if (k === 'hold') {
      if (step.p) { const p = this.screen(step.p); this.cur = p; if (inp.id === 'bot') inp.move(p[0], p[1], 'bot'); }
      if ((step.until && step.until()) || this.st > (step.max || 2)) this.next();
    }
  }

  next() { this.si++; this.st = 0; this.from = this.cur.slice(); }

  // ---------- planning ----------
  plan() {
    const sim = this.g.sim;
    const waiting = sim.customers.filter((c) => c.present && (c.state === 'wait' || c.state === 'sitdown' || c.state === 'walk'));
    waiting.sort((a, b) => a.patience / a.pmax - b.patience / b.pmax);
    // forget assignments to bowls or customers that moved on
    for (const [bid, ci] of this.assign) {
      const b = sim.bowls[bid], c = sim.customers[ci];
      if (!b.active || b.where !== 'spot' || !c.present || (c.state !== 'wait' && c.state !== 'sitdown' && c.state !== 'walk') || !this.compatible(b, c.order)) this.assign.delete(bid);
    }
    const assignedC = new Set(this.assign.values());
    // cats just want a fish cake
    for (const c of waiting) {
      if (c.order.cat && c.state === 'wait') return this.drag(L.TRAY_ITEMS.fishcake, 0.06, () => [c.x, 1.45, c.z], 0.32);
    }
    // give each waiting human a bowl
    for (const c of waiting) {
      if (c.order.cat || assignedC.has(c.idx)) continue;
      const free = sim.spotBowl.filter((b) => b && b.where === 'spot' && !this.assign.has(b.id) && this.compatible(b, c.order));
      if (!free.length) break;
      free.sort((a, b) => this.progress(b, c.order) - this.progress(a, c.order));
      this.assign.set(free[0].id, c.idx); assignedC.add(c.idx);
    }
    const bowls = [];
    for (const [bid, ci] of this.assign) bowls.push([sim.bowls[bid], sim.customers[ci]]);
    bowls.sort((a, b) => a[1].patience / a[1].pmax - b[1].patience / b[1].pmax);

    // 1. serve anything finished to a seated customer
    for (const [b, c] of bowls) {
      if (c.state === 'wait' && this.complete(b, c.order)) return this.serve(b, c);
    }
    // 2. noodles that are done go into bowls that need them
    const ready = sim.baskets.filter((k) => k.on && k.portion >= 0 && (k.state === 'cook' || k.state === 'rest') && k.t / COOK_TIME >= 0.95);
    ready.sort((a, b) => b.t - a.t);
    if (ready.length) {
      const need = bowls.find(([b]) => !b.noodles);
      if (need) return this.basketTo(ready[0], need[0]);
      if (ready[0].t / COOK_TIME > 1.9) return this.basketToBucket(ready[0]);
    }
    // a wrong bowl gets dumped
    for (const b of sim.spotBowl) {
      if (b && b.where === 'spot' && (b.mixed || (b.noodles && b.nq < 0.4) || b.fill > 1.06) && !this.assign.has(b.id)) return this.bowlToBucket(b);
    }
    // 3. start noodles for bowls that will need them
    const cooking = sim.baskets.filter((k) => k.on && k.portion >= 0).length;
    const needN = bowls.filter(([b]) => !b.noodles).length;
    const queued = waiting.filter((c) => !assignedC.has(c.idx) && !c.order.cat).length;
    const emptyB = sim.baskets.find((k) => k.on && k.portion < 0 && k.state === 'empty');
    if (emptyB && cooking < needN + Math.min(queued, 1)) return this.nest(emptyB);
    // 4. broth, then toppings, for the most urgent bowl first
    for (const [b, c] of bowls) {
      if (!c.order.cat && (!b.broth || b.fill < 0.8)) {
        const pot = sim.pots.find((p) => p.type === c.order.broth);
        return this.ladle(pot, b);
      }
      for (const k of c.order.tops) {
        if (b.has(k)) continue;
        return this.topping(k, b);
      }
    }
    // 5. keep the pots hot, and chop ahead when idle
    const cold = sim.pots.find((p) => p.heat < 0.6);
    if (cold) return this.stir(cold);
    if (sim.board.pile < 3 && waiting.some((c) => c.order.tops.includes('scallion'))) return this.chop(0, 2);
    return null;
  }

  compatible(b, o) {
    if (b.mixed || b.fill > 1.06) return false;
    if (b.broth && b.broth !== o.broth) return false;
    for (const k in b.top) if (b.has(k) && !o.tops.includes(k)) return false;
    if (b.noodles && b.nq < 0.4) return false;
    return true;
  }
  progress(b, o) { let n = (b.noodles ? 2 : 0) + (b.broth ? 1 : 0); for (const k of o.tops) if (b.has(k)) n++; return n; }
  complete(b, o) {
    if (!b.noodles || !b.broth || b.fill < 0.72) return false;
    for (const k of o.tops) if (!b.has(k)) return false;
    return true;
  }

  // ---------- gestures ----------
  drag(from, fy, to, dur = 0.3) {
    return [
      { t: 'move', p: [from.x, L.WS + fy, from.z], dur: 0.14 },
      { t: 'down', p: [from.x, L.WS + fy, from.z] },
      { t: 'move', p: to, dur },
      { t: 'hold', p: to, max: 0.05 },
      { t: 'up' },
    ];
  }

  nest(bk) {
    const box = L.NOODLE_BOX;
    return this.drag(box, 0.12, [bk.hx, L.BOIL.waterY, bk.hz], 0.34);
  }

  basketTo(bk, bowl) {
    const sx = bk.x, sz = bk.z, sy = bk.y + 0.3;
    const mid = [sx + 0.1, L.HOLD_Y + 0.12, sz + 0.35];
    const shake = [];
    for (let i = 0; i < 4; i++) shake.push({ t: 'move', p: [mid[0] + (i % 2 ? -0.22 : 0.22), mid[1], mid[2]], dur: 0.06 });
    return [
      { t: 'move', p: [sx, sy, sz], dur: 0.14 },
      { t: 'down', p: [sx, sy, sz] },
      { t: 'move', p: mid, dur: 0.18 },
      ...shake,
      { t: 'move', p: () => [bowl.x, bowl.y + 0.1, bowl.z], dur: 0.26 },
      { t: 'hold', p: () => [bowl.x, bowl.y + 0.1, bowl.z], max: 0.06 },
      { t: 'up' },
    ];
  }

  basketToBucket(bk) {
    return [
      { t: 'move', p: [bk.x, bk.y + 0.3, bk.z], dur: 0.14 },
      { t: 'down', p: [bk.x, bk.y + 0.3, bk.z] },
      { t: 'move', p: [L.BUCKET.x, L.WS + 0.15, L.BUCKET.z], dur: 0.3 },
      { t: 'up' },
    ];
  }

  bowlToBucket(b) {
    return [
      { t: 'move', p: [b.x, b.y + 0.08, b.z], dur: 0.14 },
      { t: 'down', p: [b.x, b.y + 0.08, b.z] },
      { t: 'move', p: [L.BUCKET.x, L.WS + 0.15, L.BUCKET.z], dur: 0.3 },
      { t: 'up' },
    ];
  }

  circle(p, turns, dur) {
    const out = [];
    const n = Math.round(turns * 10);
    for (let i = 1; i <= n; i++) {
      const a = (i / 10) * Math.PI * 2;
      out.push({ t: 'move', p: [p.x + Math.cos(a) * 0.2, L.POT_LIQUID, p.z + Math.sin(a) * 0.16], dur: dur / n });
    }
    return out;
  }

  stir(p) {
    const start = [p.x + 0.2, L.POT_LIQUID, p.z];
    return [
      { t: 'move', p: start, dur: 0.14 },
      { t: 'down', p: start },
      ...this.circle(p, 2, 0.9),
      { t: 'up' },
    ];
  }

  ladle(p, b) {
    const start = [p.x + 0.2, L.POT_LIQUID, p.z];
    const steps = [{ t: 'move', p: start, dur: 0.14 }, { t: 'down', p: start }];
    if (p.heat < 0.55) steps.push(...this.circle(p, 1.5, 0.6));
    const tgt = () => [b.x, b.y + 0.1, b.z];
    const sim = this.g.sim;
    steps.push(
      { t: 'move', p: tgt, dur: 0.3 },
      { t: 'hold', p: tgt, until: () => b.fill >= 0.86 || !b.active, max: 1.6 },
      { t: 'up' },
    );
    void sim;
    return steps;
  }

  topping(k, b) {
    const sim = this.g.sim;
    const tgt = () => [b.x, b.y + 0.1, b.z];
    if (k === 'scallion') {
      if (sim.board.pile < 3) return this.chop(0, sim.up.knife ? 2 : 3);
      return this.drag(L.PILE, 0.04, tgt, 0.3);
    }
    if (k === 'pork') {
      if (sim.board.slices < 1) return this.chop(1, 1);
      return this.drag(L.SLICES, 0.04, tgt, 0.3);
    }
    if (k === 'chili') {
      const j = L.TRAY_ITEMS.chili;
      return [
        { t: 'move', p: [j.x, L.WS + 0.1, j.z], dur: 0.14 },
        { t: 'down', p: [j.x, L.WS + 0.1, j.z] },
        { t: 'move', p: tgt, dur: 0.3 },
        { t: 'hold', p: tgt, until: () => b.top.chili > 0.55 || !b.active, max: 1.5 },
        { t: 'up' },
      ];
    }
    return this.drag(L.TRAY_ITEMS[k], 0.06, tgt, 0.3);
  }

  chop(which, n) {
    const sim = this.g.sim;
    const B = sim.board;
    const s = which === 0 ? L.STALK : L.ROLL;
    const z = s.z;
    const steps = [];
    const at = () => {
      const len = which === 0 ? B.stalk : B.roll;
      const x = s.x1 - len * (s.x1 - s.x0) / 2;
      return [x, L.WS + 0.06, z];
    };
    for (let i = 0; i < n; i++) {
      steps.push({ t: 'move', p: at, dur: 0.08 }, { t: 'down', p: at }, { t: 'hold', max: 0.07 }, { t: 'up' });
    }
    return steps;
  }

  serve(b, c) {
    const to = () => [c.x, 1.62, c.z];
    return [
      { t: 'move', p: [b.x, b.y + 0.08, b.z], dur: 0.14 },
      { t: 'down', p: [b.x, b.y + 0.08, b.z] },
      { t: 'move', p: to, dur: 0.34 },
      { t: 'hold', p: to, max: 0.06 },
      { t: 'up' },
    ];
  }

  // A short description of the next useful gesture for the hint hand: [fromWorld, toWorld] or null.
  suggest() {
    const keep = this.assign;
    this.assign = new Map(keep);
    const plan = this.plan();
    this.assign = keep;
    if (!plan) return null;
    const pts = plan.filter((s) => s.t === 'down' || s.t === 'move' || s.t === 'hold').map((s) => (typeof s.p === 'function' ? s.p() : s.p)).filter(Boolean);
    const di = plan.findIndex((s) => s.t === 'down');
    if (di < 0) return null;
    const from = typeof plan[di].p === 'function' ? plan[di].p() : plan[di].p;
    const last = pts[pts.length - 1];
    return { from, to: last };
  }
}
