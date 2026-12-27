// Effects that live in the simulation clock: strike arcs, splashes that bleed and dry into the
// stain map, flying drops, brush flicks, parry rings, the stone wave, the ink lash, the flood and
// the finishing stroke. update() runs every tick; draw() fills the stroke batch and splat sets.

import { Rng, clamp, lerp, easeOut } from '../util.js';

const TRAIL = 11;

class Trail {
  constructor() {
    this.inner = new Float32Array(TRAIL * 2); this.outer = new Float32Array(TRAIL * 2);
    this.n = 0; this.red = 0; this.big = false; this.fade = 0; this.move = null; this.dens = 0.7;
    this.ti = new Float32Array(TRAIL * 2); this.to = new Float32Array(TRAIL * 2);
  }
  push(ix, iy, ox, oy) {
    // newest first
    for (let i = Math.min(this.n, TRAIL - 1); i > 0; i--) {
      this.inner[i * 2] = this.inner[i * 2 - 2]; this.inner[i * 2 + 1] = this.inner[i * 2 - 1];
      this.outer[i * 2] = this.outer[i * 2 - 2]; this.outer[i * 2 + 1] = this.outer[i * 2 - 1];
    }
    this.inner[0] = ix; this.inner[1] = iy; this.outer[0] = ox; this.outer[1] = oy;
    this.n = Math.min(TRAIL, this.n + 1);
  }
}

// Catmull-Rom through n points (x,y pairs) into out, sub points per span; returns the new count.
function smoothPath(src, n, out, sub) {
  let k = 0;
  const max = out.length / 2;
  for (let i = 0; i < n - 1 && k < max - 1; i++) {
    const i0 = Math.max(0, i - 1), i2 = i + 1, i3 = Math.min(n - 1, i + 2);
    const x0 = src[i0 * 2], y0 = src[i0 * 2 + 1], x1 = src[i * 2], y1 = src[i * 2 + 1];
    const x2 = src[i2 * 2], y2 = src[i2 * 2 + 1], x3 = src[i3 * 2], y3 = src[i3 * 2 + 1];
    for (let j = 0; j < sub && k < max - 1; j++) {
      const t = j / sub, t2 = t * t, t3 = t2 * t;
      out[k * 2] = 0.5 * (2 * x1 + (-x0 + x2) * t + (2 * x0 - 5 * x1 + 4 * x2 - x3) * t2 + (-x0 + 3 * x1 - 3 * x2 + x3) * t3);
      out[k * 2 + 1] = 0.5 * (2 * y1 + (-y0 + y2) * t + (2 * y0 - 5 * y1 + 4 * y2 - y3) * t2 + (-y0 + 3 * y1 - 3 * y2 + y3) * t3);
      k++;
    }
  }
  out[k * 2] = src[(n - 1) * 2]; out[k * 2 + 1] = src[(n - 1) * 2 + 1];
  return k + 1;
}
const SM_I = new Float32Array(80), SM_O = new Float32Array(80);

// A strike arc: the outer edge follows the weapon tip, the inner edge is pulled toward it at both
// ends so the swath reads as one crescent of the brush rather than a fan of panels.
export function drawArc(batch, inner, outer, n, o) {
  const m = smoothPath(outer, n, SM_O, 3);
  smoothPath(inner, n, SM_I, 3);
  for (let i = 0; i < m; i++) {
    const t = i / (m - 1);
    // newest end is full width, the tail thins to a point
    const k = Math.min(1, (1 - t) * 1.4) * Math.min(1, t * 6 + 0.35);
    SM_I[i * 2] = SM_O[i * 2] + (SM_I[i * 2] - SM_O[i * 2]) * k;
    SM_I[i * 2 + 1] = SM_O[i * 2 + 1] + (SM_I[i * 2 + 1] - SM_O[i * 2 + 1]) * k;
  }
  batch.swath(SM_I, SM_O, m, o);
}

export class Fx {
  constructor() {
    this.rng = new Rng(555);
    this.reset();
  }

  reset() {
    this.splats = [];
    this.drops = [];
    this.flicks = [];
    this.lashes = [];
    this.commits = [];       // splats waiting to dry into the stain map
    this.strokeCommits = []; // strokes waiting to dry into the stain map
    this.trails = [[new Trail(), new Trail()], [new Trail(), new Trail()]];
    this.shake = 0; this.punch = 0;
    this.flood = 0; this.floodTarget = 0;
    this.finish = null;
    this.freeze = 0;
    this.puddle = null;
    this.waveFx = [];
    this.time = 0;
    this.clearStains = true;
  }

  // ---------------------------------------------------------------- spawning
  splat(x, y, size, red, opts = {}) {
    const r = this.rng;
    this.splats.push({
      x, y, size, rot: opts.rot ?? (opts.kind === 2 || opts.kind === 5 || opts.kind === 4 ? r.range(-0.08, 0.08) + (opts.flip ? Math.PI : 0) : r.range(0, 6.28)), t: 0, life: opts.life || 22, seed: r.next() * 10, red: red ? 1 : 0,
      kind: opts.kind ?? 0, stain: opts.stain ?? true, alpha: opts.alpha ?? 1, stretch: opts.stretch || 1, grow0: opts.grow0 ?? 0.35,
      stainAlpha: opts.stainAlpha ?? 0.75,
    });
    if (this.splats.length > 60) this.retire(this.splats.shift());
  }

  drop(x, y, vx, vy, size, red, floorY) {
    if (this.drops.length > 220) this.drops.shift();
    this.drops.push({ x, y, vx, vy, size, red: red ? 1 : 0, floorY: floorY ?? -0.03 - this.rng.next() * 0.3, t: 0 });
  }

  burst(x, y, dir, n, speed, red, spread = 1.1, up = 0.4) {
    const r = this.rng;
    for (let i = 0; i < n; i++) {
      const a = Math.atan2(up, dir) + r.range(-spread, spread) * 0.6;
      const s = speed * r.range(0.35, 1.2);
      this.drop(x, y, Math.cos(a) * s, Math.sin(a) * s + r.range(0, 1.5), r.range(0.014, 0.04), red);
    }
  }

  flickBurst(x, y, dir, n, len, red, dens = 0.9) {
    const r = this.rng;
    for (let i = 0; i < n; i++) {
      const a = (dir > 0 ? 0 : Math.PI) + r.range(-1.2, 1.2) * (dir > 0 ? 1 : -1);
      this.flicks.push({ x: x + Math.cos(a) * 0.05, y: y + Math.sin(a) * 0.05, a, len: len * r.range(0.4, 1.1), w: r.range(0.012, 0.03), t: 0, life: r.int(9, 15), red: red ? 1 : 0, seed: r.next() * 10, dens });
    }
    if (this.flicks.length > 60) this.flicks.splice(0, this.flicks.length - 60);
  }

  retire(s) {
    if (s.stain && this.commits.length < 400) this.commits.push({ ...s, t: s.life });
  }

  // ---------------------------------------------------------------- events from the match
  onEvent(e, m) {
    const r = this.rng;
    switch (e.type) {
      case 'hit': {
        const big = e.big || e.kind === 'heavy' || e.kind === 'special';
        const red = e.counter;
        this.splat(e.x, e.y, big ? 0.75 : 0.45, red, { life: big ? 26 : 18, stainAlpha: big ? 0.6 : 0.45, rot: (e.dir > 0 ? 0 : Math.PI) + r.range(-0.5, 0.5), stretch: 1.25 });
        this.burst(e.x, e.y, e.dir, big ? 14 : 7, big ? 5.5 : 3.8, red);
        this.flickBurst(e.x, e.y, e.dir, big ? 9 : 6, big ? 0.6 : 0.4, red);
        // spray that lands on the paper behind the one who was hit, thrown along the blow
        for (let i = 0; i < (big ? 4 : 2); i++) {
          this.splat(e.x + e.dir * r.range(0.35, 1.3), e.y + r.range(-0.35, 0.4), r.range(0.05, 0.11), red, { life: 14, kind: 1, stainAlpha: 0.5, stretch: r.range(1.4, 2.6), rot: (e.dir > 0 ? 0 : Math.PI) + r.range(-0.4, 0.4) });
        }
        this.shake = Math.max(this.shake, big ? 0.09 : 0.04) * (e.counter ? 1.5 : 1);
        this.punch = Math.max(this.punch, e.counter ? 0.08 : big ? 0.04 : 0.015);
        if (e.counter) this.splat(e.x, e.y, 1.0, true, { kind: 3, life: 16, stain: false });
        if (big) {
          const tr = this.trails[e.by.side][0];
          tr.hitCommit = true;
        }
        if (e.counter) { this.trails[e.by.side][0].red = 1; this.trails[e.by.side][1].red = 1; }
        break;
      }
      case 'block': {
        this.flickBurst(e.x, e.y, e.dir, 5, 0.3, false, 0.55);
        this.burst(e.x, e.y, e.dir, 5, 2.4, false, 1.4, 0.8);
        this.splat(e.x, e.y, 0.32, false, { kind: 2, life: 10, stain: false, alpha: 0.7, stretch: 1.4 });
        this.shake = Math.max(this.shake, e.big ? 0.035 : 0.018);
        break;
      }
      case 'parry': {
        this.splat(e.x, e.y, 1.1, true, { kind: 3, life: 18, stain: false });
        this.burst(e.x, e.y, -e.dir, 10, 3.5, true, 1.5, 0.9);
        this.flickBurst(e.x, e.y, -e.dir, 6, 0.4, true);
        this.shake = Math.max(this.shake, 0.06);
        this.punch = Math.max(this.punch, 0.07);
        break;
      }
      case 'clash': {
        this.splat(e.x, e.y, 0.8, false, { kind: 3, life: 14, stain: false });
        this.flickBurst(e.x, e.y, 1, 6, 0.4, false); this.flickBurst(e.x, e.y, -1, 6, 0.4, false);
        this.burst(e.x, e.y, 1, 6, 3, false); this.burst(e.x, e.y, -1, 6, 3, false);
        this.shake = Math.max(this.shake, 0.07); this.punch = Math.max(this.punch, 0.05);
        break;
      }
      case 'armor': {
        this.splat(e.x, e.y, 0.45, false, { life: 14 });
        this.flickBurst(e.x, e.y, e.dir, 5, 0.3, false);
        this.shake = Math.max(this.shake, 0.05);
        break;
      }
      case 'land': {
        const p = e.who;
        this.splat(p.body.J.pelvis.x, -0.1, 0.26, false, { kind: 4, life: 20, stretch: 6.5, rot: 0, stainAlpha: 0.18, grow0: 0.5 });
        this.splat(p.body.J.pelvis.x - p.f * 0.3, -0.08, 0.6, false, { kind: 2, life: 10, stretch: 2.6, rot: 0, stainAlpha: 0.3 });
        this.burst(p.body.J.pelvis.x, 0.05, -p.f, 10, 2.5, false, 1.6, 1.2);
        this.shake = Math.max(this.shake, 0.06);
        break;
      }
      case 'throwLand': {
        this.splat(e.x, -0.12, 0.32, false, { kind: 4, life: 24, stretch: 7, rot: 0, stainAlpha: 0.24, grow0: 0.4 });
        this.burst(e.x, 0.1, e.dir, 14, 3.5, false, 1.6, 1.5);
        this.flickBurst(e.x, 0.15, e.dir, 6, 0.5, false);
        this.shake = Math.max(this.shake, 0.1); this.punch = Math.max(this.punch, 0.04);
        break;
      }
      case 'grab': {
        this.flickBurst(e.x, e.y, 1, 3, 0.2, false, 0.5); this.flickBurst(e.x, e.y, -1, 3, 0.2, false, 0.5);
        break;
      }
      case 'tech': {
        const a = e.who, b = e.victim;
        const x = (a.x + b.x) / 2;
        this.splat(x, 1.1, 0.6, false, { kind: 3, life: 12, stain: false });
        this.shake = Math.max(this.shake, 0.04);
        break;
      }
      case 'step': {
        const p = e.who;
        if (p.state === 'dash' || (p.state === 'attack' && p.move && p.move.big)) {
          const J = p.body.J;
          for (const toe of [J.toeN, J.toeF]) {
            if (toe.y < 0.06) this.splat(toe.x - p.f * 0.08, -0.06 - r.next() * 0.25, 0.32, false, { kind: 2, life: 6, alpha: 0.5, stainAlpha: 0.22, stretch: 1.8, rot0: 0 });
          }
        }
        break;
      }
      case 'dash': {
        const p = e.who;
        this.splat(p.x - p.f * e.dir * 0.4, -0.15 - r.next() * 0.2, 0.7, false, { kind: 5, life: 8, alpha: 0.55, stainAlpha: 0.25, stretch: 2.4, flip: p.f * e.dir < 0 });
        break;
      }
      case 'wave': {
        this.waveFx.push({ owner: e.who, t: 0 });
        this.shake = Math.max(this.shake, 0.08);
        break;
      }
      case 'lash': {
        const p = e.who;
        this.lashes.push({ p, t: 0, life: 22, red: p.form === 2 ? 1 : 0, len: p.def.moves.s.reach[1] * p.reachMul });
        break;
      }
      case 'transform': {
        this.puddle = { x: e.x, t: 0 };
        this.floodTarget = 1;
        this.shake = Math.max(this.shake, 0.05);
        break;
      }
      case 'rise': {
        this.burst(e.x, 0.2, 1, 16, 4, false, 3, 3);
        this.burst(e.x, 0.2, -1, 16, 4, false, 3, 3);
        this.shake = Math.max(this.shake, 0.12);
        break;
      }
      case 'finish': {
        const r2 = this.rng;
        // the last stroke: one long red cut that enters at the loser's chest, passes through the hips
        // and runs down to the floor beyond, so it never crosses the winner
        const cx = e.x, cy = e.y;
        const dir = e.f;
        const sx = cx - dir * 0.45, sy = cy + 0.8;
        const ex = cx + dir * 3.5, ey = -0.05;
        const ang = Math.atan2(ey - sy, ex - sx);
        const n = 14;
        const pts = new Float32Array(n * 2), w = new Float32Array(n);
        const nx = -Math.sin(ang), ny = Math.cos(ang);
        for (let i = 0; i < n; i++) {
          const t = i / (n - 1);
          const bow = Math.sin(t * Math.PI) * 0.18 * dir;
          pts[i * 2] = sx + (ex - sx) * t + nx * bow;
          pts[i * 2 + 1] = sy + (ey - sy) * t + ny * bow;
          w[i] = 0.2 * (t < 0.14 ? lerp(0.3, 1, Math.sqrt(t / 0.14)) : t > 0.66 ? lerp(1, 0.05, (t - 0.66) / 0.34) : 1 - (t - 0.14) * 0.15);
        }
        this.finish = { t: 0, pts, w, n, seed: r2.next() * 10, cx, cy, ang, committed: false };
        this.shake = Math.max(this.shake, 0.14);
        this.punch = Math.max(this.punch, 0.12);
        break;
      }
      case 'roundIntro': {
        this.finish = null; this.freeze = 0;
        break;
      }
      default: break;
    }
  }

  // ---------------------------------------------------------------- tick
  update(dt, m) {
    this.time += dt;
    const r = this.rng;
    this.shake *= 0.86; if (this.shake < 0.002) this.shake = 0;
    this.punch *= 0.9; if (this.punch < 0.001) this.punch = 0;
    this.flood += (this.floodTarget - this.flood) * (this.floodTarget > this.flood ? 0.012 : 0.05);
    for (const s of this.splats) s.t++;
    for (let i = this.splats.length - 1; i >= 0; i--) {
      const s = this.splats[i];
      if (s.t >= s.life) { this.retire(s); this.splats.splice(i, 1); }
    }
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      d.t++;
      d.vy -= 11 * dt; d.vx *= 0.995;
      d.x += d.vx * dt; d.y += d.vy * dt;
      if (d.y <= d.floorY && d.vy < 0) {
        // only some drops stay; the floor is seen edge on, so they flatten
        const onFloor = d.floorY < 0.05;
        if (this.commits.length < 400 && (d.size > 0.028 || r.chance(0.35))) {
          if (onFloor) this.commits.push({ x: d.x, y: d.y, size: d.size * 1.7, rot: r.range(-0.1, 0.1), t: 1, life: 1, seed: r.next() * 10, red: d.red, kind: 1, alpha: 1, stretch: 2.4, stainAlpha: 0.5 });
          // a drop that meets the sheet itself: a round spot with a short tail along its flight
          else this.commits.push({ x: d.x, y: d.y, size: d.size * 1.5, rot: Math.atan2(d.vy, d.vx), t: 1, life: 1, seed: r.next() * 10, red: d.red, kind: 1, alpha: 1, stretch: 1.35, stainAlpha: 0.55 });
        }
        this.drops.splice(i, 1);
      } else if (d.t > 160) this.drops.splice(i, 1);
    }
    for (const f of this.flicks) f.t++;
    for (let i = this.flicks.length - 1; i >= 0; i--) if (this.flicks[i].t >= this.flicks[i].life) this.flicks.splice(i, 1);
    for (const l of this.lashes) l.t++;
    for (let i = this.lashes.length - 1; i >= 0; i--) if (this.lashes[i].t >= this.lashes[i].life) this.lashes.splice(i, 1);
    // strike arcs
    if (m) {
      for (const p of m.f) this.updateTrails(p, m);
      // the stone wave leaves a wet drag on the floor
      for (const w of m.waves) {
        if ((w.t & 3) === 0) {
          this.splat(w.x - w.dir * 0.2, -0.1 - r.next() * 0.15, 0.5, false, { kind: 5, life: 10, alpha: 0.6, stainAlpha: 0.3, stretch: 2 });
          this.drop(w.x, 0.3, w.dir * r.range(0.5, 2), r.range(1.5, 3.5), r.range(0.02, 0.05), false);
        }
      }
      if (this.puddle) {
        this.puddle.t++;
        if (this.puddle.t === 60) this.commits.push({ x: this.puddle.x, y: -0.14, size: 0.42, rot: 0, t: 1, life: 1, seed: 3, red: 0, kind: 4, alpha: 1, stretch: 9, stainAlpha: 0.4, grow: 1 });
        if (this.puddle.t > 160) this.puddle = null;
      }
      if (m.phase === 'fight' || m.phase === 'intro') this.freeze = Math.max(0, this.freeze - dt * 2);
    }
    if (this.finish) {
      const fz = this.finish;
      fz.t++;
      this.freeze = Math.min(1, this.freeze + dt * 1.5);
      if (fz.t > 20 && fz.t < 50 && (fz.t & 1)) {
        const u = (fz.t - 20) / 30;
        const i = Math.min(fz.n - 1, Math.floor(u * fz.n));
        const x = fz.pts[i * 2], y = fz.pts[i * 2 + 1];
        if (fz.t % 4 === 1) this.drop(x, y, Math.cos(fz.ang) * r.range(1, 4) * (r.chance(0.5) ? 1 : -0.4), r.range(0.5, 3), r.range(0.025, 0.06), true, y - r.range(0.2, 1.2));
      }
      if (fz.t === 26) this.splat(fz.cx, fz.cy, 1.3, true, { life: 30, stainAlpha: 0.8 });
      if (fz.t === 140 && !fz.committed) {
        fz.committed = true;
        this.strokeCommits.push({ pts: fz.pts, w: fz.w, n: fz.n, seed: fz.seed, red: 1, dens: 0.92 });
      }
    }
  }

  updateTrails(p, m) {
    const tr = this.trails[p.side];
    const J = p.body.J;
    const swinging = p.state === 'attack' && p.move && p.moveT >= p.move.startup - 3 && p.moveT <= p.move.startup + p.move.active + 4;
    const W = p.body.W;
    const weapons = W.kind === 'fans' ? 2 : 1;
    for (let k = 0; k < weapons; k++) {
      const t = tr[k];
      if (swinging && (k === 0 || p.move.off || p.move.both)) {
        if (t.move !== p.move) { t.move = p.move; t.n = 0; t.red = 0; t.hitCommit = false; t.committed = false; }
        const hand = k ? J.hF : J.hN, tip = k ? J.wTip2 : J.wTip;
        const fr = W.kind === 'fans' ? 0.6 : p.move.trail ? p.move.trail[0] : 0.3;
        const ix = lerp(hand.x, tip.x, fr), iy = lerp(hand.y, tip.y, fr);
        let ox = tip.x, oy = tip.y;
        if (W.kind === 'maul') { ox += (tip.x - hand.x) * 0.25; oy += (tip.y - hand.y) * 0.25; }
        if (W.kind === 'brush') { ox += (tip.x - hand.x) * 0.06; oy += (tip.y - hand.y) * 0.06; }
        t.push(ix, iy, ox, oy);
        t.big = !!p.move.big;
        t.fade = 1;
        t.dens = (p.move.kind === 'light' ? 0.62 : 0.85) * (W.kind === 'fans' ? 0.7 : 1);

      } else {
        t.fade *= 0.72;
        if (t.fade < 0.05) { t.n = 0; t.move = null; }
      }
    }
  }

  // ---------------------------------------------------------------- drawing
  draw(front, splats, m, time) {
    // strike arcs
    if (m) {
      for (const p of m.f) {
        const tr = this.trails[p.side];
        for (let k = 0; k < 2; k++) {
          const t = tr[k];
          if (t.n < 3 || t.fade < 0.05) continue;
          if (p.body.W.kind === 'fans') {
            // fans leave a quick flick along the rim rather than a sweep
            const m2 = smoothPath(t.outer, t.n, SM_O, 3);
            const ws = this._fw || (this._fw = new Float32Array(40));
            for (let i = 0; i < m2; i++) { const u = i / (m2 - 1); ws[i] = 0.05 * (1 - u) * Math.min(1, u * 8 + 0.3); }
            front.ribbon(SM_O, m2, ws, { seed: p.side * 2 + k + 0.5, dens: 0.75 * t.fade, red: t.red, dry: 0.45 });
          } else drawArc(front, t.inner, t.outer, t.n, { seed: p.side * 2 + k + 0.5, dens: t.dens * t.fade, red: t.red, dry: t.big ? 0.25 : 0.45 });
        }
      }
      // the stone wave: a rolling crest
      for (const w of m.waves) {
        const n = 9;
        const pts = this._wp || (this._wp = new Float32Array(32));
        const ws = this._ww || (this._ww = new Float32Array(16));
        for (let i = 0; i < n; i++) {
          const t = i / (n - 1);
          const x = w.x - w.dir * (0.9 - t * 1.0);
          const crest = Math.sin(t * Math.PI * 0.9) * 0.55 * (1 - t * 0.3) + 0.05;
          pts[i * 2] = x + w.dir * Math.sin(t * 3 + w.t * 0.3) * 0.03; pts[i * 2 + 1] = crest * (0.8 + 0.2 * Math.sin(w.t * 0.5));
          ws[i] = 0.06 + 0.1 * Math.sin(t * Math.PI);
        }
        front.ribbon(pts, n, ws, { seed: 7 + (w.t & 7) * 0.13, dens: 0.88, dry: 0.4, wet: 0.8 });
        front.line(w.x - w.dir * 1.2, 0.03, w.x + w.dir * 0.1, 0.05, 0.08, 0.05, { seed: 9, dens: 0.5, mode: 2 }, 4);
      }
      // the ink lash
      for (const l of this.lashes) {
        const p = l.p;
        const J = p.body.J;
        const u = Math.min(1, l.t / 5);
        const fade = l.t < 12 ? 1 : 1 - (l.t - 12) / (l.life - 12);
        const x0 = J.wTip.x, y0 = J.wTip.y;
        // the lash reaches out to its full length, or stops where it meets the enemy
        const o = m.f[1 - p.side];
        const reach = Math.abs(o.x - p.x) < l.len ? Math.abs(o.x - p.x) + 0.15 : l.len;
        const x1 = p.x + p.f * reach, y1 = 0.85;
        const n = 10;
        const pts = this._lp || (this._lp = new Float32Array(32));
        const ws = this._lw || (this._lw = new Float32Array(16));
        for (let i = 0; i < n; i++) {
          const t = i / (n - 1);
          pts[i * 2] = lerp(x0, x1, t); pts[i * 2 + 1] = lerp(y0, y1, t) + Math.sin(t * Math.PI) * 0.12 + Math.sin(t * 9 + l.t) * 0.02;
          ws[i] = 0.05 * (1 - t * 0.55) * (0.75 + 0.25 * Math.sin(t * 7 + l.t * 0.4));
        }
        front.ribbon(pts, n, ws, { seed: 4.4, dens: 0.92 * fade, dry: 0.35 + (1 - fade) * 0.5, red: l.red, reveal: u });
      }
    }
    // brush flicks
    for (const f of this.flicks) {
      const u = easeOut(Math.min(1, f.t / 5));
      const fade = f.t < 6 ? 1 : 1 - (f.t - 6) / (f.life - 6);
      const x1 = f.x + Math.cos(f.a) * f.len * u, y1 = f.y + Math.sin(f.a) * f.len * u;
      front.line(f.x, f.y, x1, y1, f.w, f.w * 0.3, { seed: f.seed, dens: f.dens * fade, dry: 0.4 + (1 - fade) * 0.4, red: f.red }, 4);
    }
    // the finishing stroke
    if (this.finish && this.finish.t > 18) {
      const fz = this.finish;
      const u = clamp((fz.t - 20) / 26, 0, 1);
      front.ribbon(fz.pts, fz.n, fz.w, { seed: fz.seed, dens: 0.98, dry: 0.2, red: 1, wet: 0.8, reveal: easeOut(u) * 1.01 });
    }
    // splats and drops
    for (const s of this.splats) {
      const g = s.grow0 + (1 - s.grow0) * easeOut(Math.min(1, s.t / (s.life * 0.6)));
      splats.push(s.x, s.y, s.size, s.rot, g, s.seed, s.red, s.kind, s.stretch, s.alpha);
    }
    for (const d of this.drops) {
      const sp = Math.hypot(d.vx, d.vy);
      const rot = Math.atan2(d.vy, d.vx);
      splats.push(d.x, d.y, d.size, rot, 1, d.x * 3.1, d.red, 1, 1 + Math.min(2.2, sp * 0.18), 1);
    }
    if (this.puddle && m && m.transform) {
      const h = m.transform.h;
      const g = clamp(this.puddle.t / 50, 0, 1) * (this.puddle.t > 100 ? Math.max(0, 1 - (this.puddle.t - 100) / 60) : 1);
      if (g > 0.01) splats.push(h.x, -0.14, 0.46, 0, g, 3, 0, 4, 9, 0.9);
    }
  }
}
