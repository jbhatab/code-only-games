// One input layer for thumbs, the mouse and the built in bot.
// Tap = choose or march, slow drag = form up along the line, quick sweep = charge.
import { T_INF, T_ARCH, T_CAV, T_CREW } from './config.js';
import { R_FORMED } from './sim.js';
import { formLine, moveGroup, charge, attack, bombard } from './orders.js';
import { WALL_X0, WALL_X1 } from './world.js';

export const CARD_TYPES = [-1, T_INF, T_ARCH, T_CAV, T_CREW];
const MAX_STROKE = 256;

export class Input {
  constructor(game, view) {
    this.game = game;
    this.view = view;
    this.sel = { kind: 'all', type: -1, reg: null };
    this.ptrs = new Map();
    this.stroke = new Float32Array(MAX_STROKE * 2);
    this.strokeN = 0;
    this.strokeActive = false;
    this.marks = []; // recent commands for the ink layer: {kind, pts|x.., t}
    this.pinch = null;
    this.w = [0, 0];
    this.lastCmd = -99;
    this.listeners = [];
    this.enabled = true;
    this.hover = null;
  }

  on(fn) { this.listeners.push(fn); }
  fire(type, data) { for (const f of this.listeners) f(type, data); }

  tick() {
    // drop old marks
    const now = this.game.time;
    while (this.marks.length && now - this.marks[0].t > 3) this.marks.shift();
    // a chosen regiment that broke is no longer chosen
    const s = this.sel;
    if (s.kind === 'reg' && (!s.reg || s.reg.state !== R_FORMED || s.reg.alive <= 0)) this.selectAll(false);
  }

  canCommand() {
    const g = this.game;
    return this.enabled && g.phase === 'play' && (g.sub === 'battle' || g.sub === 'intro');
  }

  // ---- selection -----------------------------------------------------------------------------
  selectAll(sound = true) {
    this.sel.kind = 'all'; this.sel.type = -1; this.sel.reg = null;
    this.syncSelected();
    if (sound) this.fire('select', null);
  }

  selectReg(R) {
    this.sel.kind = 'reg'; this.sel.reg = R; this.sel.type = R.type;
    this.syncSelected();
    this.fire('select', R);
  }

  card(k) {
    if (!this.canCommand() && this.game.phase !== 'play') return;
    const type = CARD_TYPES[k];
    if (type === undefined) return;
    if (type < 0) { this.selectAll(); return; }
    const regs = this.game.playerRegs().filter((R) => R.type === type);
    if (!regs.length) { this.fire('deny', type); return; }
    const s = this.sel;
    if (s.kind === 'type' && s.type === type) {
      if (regs.length === 1) { this.selectAll(); return; }
      this.selectReg(regs[0]);
      return;
    }
    if (s.kind === 'reg' && s.type === type) {
      const i = regs.indexOf(s.reg);
      if (i >= 0 && i < regs.length - 1) { this.selectReg(regs[i + 1]); return; }
      this.selectAll();
      return;
    }
    s.kind = 'type'; s.type = type; s.reg = null;
    this.syncSelected();
    this.fire('select', type);
  }

  selected() {
    const regs = this.game.playerRegs();
    const s = this.sel;
    if (s.kind === 'reg') return s.reg && regs.includes(s.reg) ? [s.reg] : [];
    if (s.kind === 'type') return regs.filter((R) => R.type === s.type);
    return regs;
  }

  syncSelected() {
    const chosen = this.selected();
    for (const R of this.game.sim.regs) R.selected = chosen.includes(R) && this.sel.kind !== 'all';
  }

  // ---- pointers ------------------------------------------------------------------------------
  down(id, x, y, t) {
    if (this.ptrs.size >= 1 && !this.ptrs.has(id)) {
      // second finger: pinch and pan instead of a command
      this.ptrs.set(id, { x0: x, y0: y, x, y, t0: t, t });
      const [a, b] = [...this.ptrs.values()];
      this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
      this.strokeActive = false; this.strokeN = 0;
      for (const p of this.ptrs.values()) p.cancelled = true;
      return;
    }
    this.ptrs.set(id, { x0: x, y0: y, x, y, t0: t, t, len: 0, cancelled: false });
    this.strokeN = 0;
    this.strokeActive = false;
    this.addStrokePoint(x, y);
  }

  move(id, x, y, t) {
    const p = this.ptrs.get(id);
    if (!p) {
      this.hoverAt(x, y);
      return;
    }
    if (this.pinch && this.ptrs.size >= 2) {
      p.x = x; p.y = y;
      const [a, b] = [...this.ptrs.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
      this.view.zoomAt(d / this.pinch.d, cx, cy);
      this.view.panBy(cx - this.pinch.cx, cy - this.pinch.cy);
      this.pinch.d = d; this.pinch.cx = cx; this.pinch.cy = cy;
      return;
    }
    if (p.cancelled) return;
    p.len += Math.hypot(x - p.x, y - p.y);
    p.x = x; p.y = y; p.t = t;
    if (Math.hypot(x - p.x0, y - p.y0) > 12 && this.canCommand()) this.strokeActive = true;
    this.addStrokePoint(x, y);
  }

  up(id, x, y, t) {
    const p = this.ptrs.get(id);
    if (!p) return;
    this.ptrs.delete(id);
    if (this.pinch) {
      if (this.ptrs.size < 2) this.pinch = null;
      this.strokeActive = false; this.strokeN = 0;
      return;
    }
    if (p.cancelled) return;
    p.x = x; p.y = y; p.t = t;
    this.addStrokePoint(x, y);
    const dist = Math.hypot(x - p.x0, y - p.y0);
    const dur = Math.max(1, t - p.t0);
    const wasStroke = this.strokeActive;
    this.strokeActive = false;
    if (dist < 16 && dur < 600) { this.tap(x, y); this.strokeN = 0; return; }
    if (!this.canCommand()) { this.strokeN = 0; return; }
    const speed = dist / dur;
    const scale = Math.min(this.view.width, this.view.height) / 390;
    if ((dur < 280 && dist > 34 * scale) || (speed > 2.0 * scale && dist > 50 * scale)) this.sweep(p.x0, p.y0, x, y);
    else if (wasStroke || dist >= 16) this.line(p.x0, p.y0, x, y);
    this.strokeN = 0;
  }

  cancel(id) {
    this.ptrs.delete(id);
    if (this.ptrs.size < 2) this.pinch = null;
    this.strokeActive = false;
    this.strokeN = 0;
  }

  addStrokePoint(x, y) {
    if (this.strokeN >= MAX_STROKE) return;
    const w = this.w;
    if (!this.view.toWorld(x, y, w)) return;
    const n = this.strokeN;
    if (n > 0) {
      const dx = w[0] - this.stroke[(n - 1) * 2], dz = w[1] - this.stroke[(n - 1) * 2 + 1];
      if (dx * dx + dz * dz < 0.01) return;
    }
    this.stroke[n * 2] = w[0]; this.stroke[n * 2 + 1] = w[1];
    this.strokeN++;
    if (this.strokeActive) this.fire('quill');
  }

  hoverAt(x, y) {
    const w = this.w;
    if (!this.view.toWorld(x, y, w)) { this.hover = null; return; }
    this.hover = this.game.sim.regAt(w[0], w[1], undefined, this.pickRadius());
  }

  pickRadius() { return Math.max(0.65, 24 / Math.max(1, this.view.pxPerUnit)); }

  // ---- gestures to orders --------------------------------------------------------------------
  tap(x, y) {
    const w = this.w;
    if (!this.view.toWorld(x, y, w)) return;
    const [wx, wz] = w;
    const g = this.game, sim = g.sim;
    if (g.phase !== 'play') return;
    const r = this.pickRadius();
    const [mine, dm] = sim.nearestReg(wx, wz, 0, r);
    const [foe, df] = sim.nearestReg(wx, wz, 1, r * 1.1);
    const regs = this.canCommand() ? this.selected() : [];
    if (mine && mine.state === R_FORMED && (!foe || dm <= df || !regs.length || regs.includes(mine) && this.sel.kind === 'reg')) {
      if (this.sel.kind === 'reg' && this.sel.reg === mine) this.selectAll();
      else this.selectReg(mine);
      return;
    }
    if (!this.canCommand()) return;
    if (!regs.length) return;
    if (foe) {
      attack(sim, regs, foe);
      this.mark({ kind: 'arrow', x0: centroid(regs)[0], z0: centroid(regs)[1], x1: foe.cx, z1: foe.cz, t: g.time, attack: true });
      this.fire('attack', foe);
      return;
    }
    // the castle wall
    const W = g.world;
    if (W.sections && wx > WALL_X0 - 0.9 && wx < WALL_X1 + 0.9) {
      const s = W.sectionAt(wz);
      if (s && s.alive) {
        const engines = regs.filter((R) => R.type === T_CREW);
        const foot = regs.filter((R) => R.type === T_INF || R.type === T_CAV);
        if (engines.length) bombard(sim, engines, { struct: s, x: (s.x0 + s.x1) / 2, z: (s.z0 + s.z1) / 2 });
        for (const R of foot) sim.orderAttackStruct(R, s);
        this.mark({ kind: 'arrow', x0: centroid(regs)[0], z0: centroid(regs)[1], x1: wx, z1: wz, t: g.time, attack: true });
        this.fire('attack', s);
        return;
      }
    }
    moveGroup(sim, regs, wx, wz);
    this.mark({ kind: 'tap', x: wx, z: wz, t: g.time });
    this.fire('move', null);
  }

  line(x0, y0, x1, y1) {
    const g = this.game;
    const regs = this.selected();
    if (!regs.length) return;
    const a = [0, 0], b = [0, 0];
    if (!this.view.toWorld(x0, y0, a) || !this.view.toWorld(x1, y1, b)) return;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 0.6) { this.tap(x1, y1); return; }
    // engines alone do not form lines: they move to the middle of it
    const pts = Array.from(this.stroke.subarray(0, this.strokeN * 2));
    formLine(g.sim, regs, 0, a[0], a[1], b[0], b[1]);
    this.mark({ kind: 'line', pts, t: g.time });
    this.fire('line', regs.length);
  }

  sweep(x0, y0, x1, y1) {
    const g = this.game;
    const regs = this.selected();
    if (!regs.length) return;
    const a = [0, 0], b = [0, 0];
    if (!this.view.toWorld(x0, y0, a) || !this.view.toWorld(x1, y1, b)) return;
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const targets = charge(g.sim, regs, dx, dz);
    this.mark({ kind: 'arrow', x0: a[0], z0: a[1], x1: a[0] + dx * 1.4, z1: a[1] + dz * 1.4, t: g.time, attack: true, sweep: true });
    this.fire('charge', { regs, targets });
  }

  mark(m) {
    this.marks.push(m);
    this.lastCmd = this.game.time;
    if (this.marks.length > 12) this.marks.shift();
  }

  key(k) {
    if (k >= '1' && k <= '5') { this.card(parseInt(k, 10) - 1); return true; }
    if (k === 'Escape' || k === 'a' || k === 'A') { this.selectAll(); return true; }
    if (k === 'c' || k === 'C') {
      // charge toward the enemy's middle
      const regs = this.selected();
      if (regs.length && this.canCommand()) {
        const c = centroid(regs);
        let ex = 0, ez = 0, n = 0;
        for (const R of this.game.sim.regs) if (R.team === 1 && R.state === R_FORMED) { ex += R.cx * R.alive; ez += R.cz * R.alive; n += R.alive; }
        if (n) {
          const targets = charge(this.game.sim, regs, ex / n - c[0], ez / n - c[1]);
          this.mark({ kind: 'arrow', x0: c[0], z0: c[1], x1: ex / n, z1: ez / n, t: this.game.time, attack: true, sweep: true });
          this.fire('charge', { regs, targets });
        }
      }
      return true;
    }
    return false;
  }
}

function centroid(regs) {
  let x = 0, z = 0, n = 0;
  for (const R of regs) { x += R.cx * R.alive; z += R.cz * R.alive; n += R.alive; }
  return n ? [x / n, z / n] : [0, 0];
}
