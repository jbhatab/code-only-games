// Procedural body: a 2D skeleton driven by springs toward authored poses,
// with two bone IK, planted feet that step on their own, heel lift, hip drop
// when the stance widens, and verlet cloth (robe, sash, hair, cloak).

import { Spring, clamp, lerp, noise1 } from './util.js';
import { POSE_KEYS } from './data.js';

const ANKLE = 0.075; // ankle height above the ground when the foot is flat

function v() { return { x: 0, y: 0 }; }

// Two bone IK in a plane. Writes the middle joint into out. bend = +1 puts the joint on the
// counter clockwise side of the root to target direction.
function ik2(sx, sy, tx, ty, a, b, bend, out, end) {
  let dx = tx - sx, dy = ty - sy;
  let d = Math.hypot(dx, dy);
  const maxD = (a + b) * 0.9995;
  const minD = Math.abs(a - b) + 1e-4;
  if (d > maxD) { dx *= maxD / d; dy *= maxD / d; d = maxD; }
  if (d < minD) { const s = minD / Math.max(d, 1e-5); dx *= s; dy *= s; d = minD; }
  const ca = clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1);
  const ang = Math.atan2(dy, dx) + bend * Math.acos(ca);
  out.x = sx + Math.cos(ang) * a;
  out.y = sy + Math.sin(ang) * a;
  end.x = sx + dx; end.y = sy + dy;
}

// A verlet chain hanging from an anchor.
class Chain {
  constructor(n, seg, opts = {}) {
    this.n = n; this.seg = seg;
    this.x = new Float32Array(n); this.y = new Float32Array(n);
    this.px = new Float32Array(n); this.py = new Float32Array(n);
    this.g = opts.g ?? 9.0; this.damp = opts.damp ?? 0.97;
    this.shape = opts.shape ?? 0; // pull toward rest shape
    this.restX = new Float32Array(n); this.restY = new Float32Array(n); // local rest offsets from the anchor
    this.collide = opts.collide ?? false;
    this.wind = opts.wind ?? 1;
  }
  reset(ax, ay, f) {
    for (let i = 0; i < this.n; i++) {
      const x = ax + this.restX[i] * f, y = Math.max(0.02, ay + this.restY[i]);
      this.x[i] = this.px[i] = x; this.y[i] = this.py[i] = y;
    }
  }
}

export class Body {
  constructor(def) {
    this.def = def;
    const B = (this.B = def.body);
    this.W = def.weapon;
    this.legLen = B.thigh + B.shin;
    this.armLen = B.upper + B.fore;
    this.hipH = ANKLE + this.legLen * 0.995;
    const fq = 5.2 / Math.sqrt(def.rhythm);
    this.fq = fq;
    this.hipX = new Spring(0, fq * 0.9, 0.78);
    this.hipY = new Spring(this.hipH, fq * 1.1, 0.7);
    this.lean = new Spring(0, fq * 0.8, 0.62);
    this.bend = new Spring(0, fq * 0.9, 0.7);
    this.head = new Spring(0, fq * 1.1, 0.6);
    this.aa = new Spring(0, fq * 1.4, 0.7);
    this.ar = new Spring(0.7, fq * 1.4, 0.7);
    this.ba = new Spring(0, fq * 1.2, 0.7);
    this.br = new Spring(0.7, fq * 1.2, 0.7);
    this.w = new Spring(0, fq * 1.4, 0.6);
    this.w2 = new Spring(0, fq * 1.2, 0.6);
    this.rot = new Spring(0, fq * 0.9, 0.8);
    this.limbs = [this.aa, this.ar, this.ba, this.br, this.w, this.w2];
    this.feet = [0, 1].map(() => ({ x: 0, y: ANKLE, swing: false, t: 0, dur: 0.2, x0: 0, x1: 0, lift: 0.1, heel: 0, landed: 0 }));
    this.f = 1; this.rootX = 0; this.rootY = 0; this.prevRootX = 0; this.rootVX = 0;
    this.prevHipVX = 0;
    this.time = 0;
    this.stepEvents = 0; // count of foot landings this tick (for sound and scuffs)
    this.flip = 0; // >0 while turning around (render squash)
    this.dissolve = 0; // 0 solid, 1 melted (rival transform, defeat)
    this.drip = 0;
    // joints, world space
    const names = ['pelvis', 'mid', 'neck', 'headC', 'chin', 'top', 'sN', 'sF', 'eN', 'eF', 'hN', 'hF', 'hipN', 'hipF', 'kN', 'kF', 'aN', 'aF', 'toeN', 'toeF', 'heelN', 'heelF', 'wBase', 'wTip', 'wBase2', 'wTip2', 'wGrip', 'eye'];
    this.J = {}; this.L = {}; this.P = {};
    for (const n of names) { this.J[n] = v(); this.L[n] = v(); this.P[n] = v(); }
    this.names = names;
    this.speed = {}; for (const n of names) this.speed[n] = 0;
    this.chains = [];
    this.buildCloth();
  }

  buildCloth() {
    const B = this.B, R = B.robe;
    const robeF = new Chain(R.levels + 1, R.seg, { g: 9, damp: 0.955, shape: 0.07, collide: true });
    const robeB = new Chain(R.levels + 1, R.seg, { g: 9, damp: 0.955, shape: 0.07, collide: true });
    for (let i = 0; i <= R.levels; i++) {
      robeF.restX[i] = 0.025 * i; robeF.restY[i] = -R.seg * i;
      robeB.restX[i] = -0.04 * i; robeB.restY[i] = -R.seg * i;
    }
    this.robeF = robeF; this.robeB = robeB;
    this.chains.push(robeF, robeB);
    this.tails = [];
    if (B.sash[0] > 0) {
      for (let k = 0; k < 2; k++) {
        const len = B.sash[k];
        const n = 8;
        const c = new Chain(n, len / (n - 1), { g: 5.5, damp: 0.965, shape: 0.0, collide: false, wind: 1.6 });
        for (let i = 0; i < n; i++) { c.restX[i] = -i * c.seg * 0.7; c.restY[i] = -i * c.seg * 0.7; }
        c.kind = 'sash'; c.idx = k; c.w0 = 0.04; c.w1 = 0.02;
        this.chains.push(c); this.tails.push(c);
      }
    }
    if (B.band) {
      for (let k = 0; k < 2; k++) {
        const n = 6, len = k ? 0.36 : 0.46;
        const c = new Chain(n, len / (n - 1), { g: 4.5, damp: 0.965, wind: 2 });
        for (let i = 0; i < n; i++) { c.restX[i] = -i * c.seg; c.restY[i] = -i * c.seg * 0.3; }
        c.kind = 'band'; c.idx = k; c.w0 = 0.022; c.w1 = 0.012;
        this.chains.push(c); this.tails.push(c);
      }
    }
    if (B.hair === 'tail') {
      const n = 9, len = 0.56;
      const c = new Chain(n, len / (n - 1), { g: 9, damp: 0.93, shape: 0.02, wind: 1.2 });
      for (let i = 0; i < n; i++) { c.restX[i] = -i * c.seg * 0.4; c.restY[i] = -i * c.seg * 0.9; }
      c.kind = 'hair'; c.idx = 0; c.w0 = 0.034; c.w1 = 0.006;
      this.chains.push(c); this.tails.push(c);
      for (let k = 0; k < 2; k++) {
        const n2 = 6, l2 = 0.42;
        const s = new Chain(n2, l2 / (n2 - 1), { g: 5, damp: 0.965, wind: 1.8 });
        for (let i = 0; i < n2; i++) { s.restX[i] = -i * s.seg * 0.6; s.restY[i] = -i * s.seg * 0.8; }
        s.kind = 'sleeve'; s.idx = k; s.w0 = 0.026; s.w1 = 0.01;
        this.chains.push(s); this.tails.push(s);
      }
    }
    if (B.cloak) {
      for (let k = 0; k < 3; k++) {
        const n = 7, len = 0.95 - k * 0.12;
        const c = new Chain(n, len / (n - 1), { g: 7.5, damp: 0.955, shape: 0.02, collide: true, wind: 1.3 });
        for (let i = 0; i < n; i++) { c.restX[i] = -0.06 * i; c.restY[i] = -i * c.seg; }
        c.kind = 'cloak'; c.idx = k; c.w0 = 0.07 - k * 0.012; c.w1 = 0.012;
        this.chains.push(c); this.tails.push(c);
      }
    }
  }

  // Place the body standing at x, facing f, all springs settled on the stance pose.
  reset(x, f, pose) {
    this.f = f; this.rootX = x; this.prevRootX = x; this.rootY = 0; this.rootVX = 0;
    this.hipX.snap(x + f * pose.hx); this.hipY.snap(this.hipH + pose.hy);
    this.lean.snap(pose.lean); this.bend.snap(pose.bend); this.head.snap(pose.head);
    this.aa.snap(pose.aa); this.ar.snap(pose.ar); this.ba.snap(pose.ba); this.br.snap(pose.br);
    this.w.snap(pose.w); this.w2.snap(pose.w2); this.rot.snap(pose.rot);
    this.feet[0].x = x + f * pose.fl; this.feet[1].x = x + f * pose.fr;
    for (const ft of this.feet) { ft.swing = false; ft.y = ANKLE; ft.heel = 0; }
    this.flip = 0; this.dissolve = 0;
    this.solve(pose, true);
    this.solve(pose, true);
    for (const n of this.names) { this.P[n].x = this.J[n].x; this.P[n].y = this.J[n].y; this.speed[n] = 0; }
    this.resetCloth();
  }

  resetCloth() {
    for (const c of this.chains) {
      const a = this.anchorOf(c);
      c.reset(a.x, a.y, this.f);
    }
  }

  // Mirror the body when the fighter turns around: planted feet keep their world spots.
  turn(newF) {
    if (newF === this.f) return;
    this.f = newF;
    // swap lead and rear feet so each keeps its world position
    const a = this.feet[0], b = this.feet[1];
    this.feet[0] = b; this.feet[1] = a;
    this.flip = 1;
  }

  impulse(dir, mag, up = 0) {
    // dir: +1 pushes the body toward its back (being hit from the front)
    this.hipX.vel -= this.f * dir * mag * 1.6;
    this.hipY.vel += up * mag;
    this.lean.vel -= dir * mag * 9;
    this.bend.vel -= dir * mag * 6;
    this.head.vel -= dir * mag * 16;
    this.aa.vel += mag * 10 * (Math.random() - 0.3);
    this.ba.vel += mag * 12 * (Math.random() - 0.5);
    this.w.vel += mag * 14 * (Math.random() - 0.5);
  }

  anchorOf(c) {
    const J = this.J, f = this.f, B = this.B;
    const o = this._anc || (this._anc = v());
    if (c === this.robeF) { o.x = J.pelvis.x + f * B.robe.front * 0.9; o.y = J.pelvis.y + 0.02; }
    else if (c === this.robeB) { o.x = J.pelvis.x + f * B.robe.back * 0.9; o.y = J.pelvis.y + 0.02; }
    else if (c.kind === 'sash') { o.x = J.pelvis.x - f * B.r.hip * (0.35 + c.idx * 0.15); o.y = J.pelvis.y + 0.055 - c.idx * 0.02; }
    else if (c.kind === 'band') { o.x = J.headC.x - f * B.headR * 0.9; o.y = J.headC.y + B.headR * 0.35; }
    else if (c.kind === 'hair') { o.x = J.top.x - f * 0.04; o.y = J.top.y - 0.01; }
    else if (c.kind === 'sleeve') { const e = c.idx ? J.eF : J.eN; const h = c.idx ? J.hF : J.hN; o.x = lerp(e.x, h.x, 0.55); o.y = lerp(e.y, h.y, 0.55) - 0.02; }
    else if (c.kind === 'cloak') {
      const s = c.idx === 0 ? J.sF : c.idx === 1 ? J.neck : J.sN;
      o.x = s.x - f * (0.06 + c.idx * 0.02); o.y = s.y + 0.02;
    }
    return o;
  }

  // ctx: { x, y, f, pose, k, z, air, freeze, oppX, oppY, dt }
  update(dt, ctx) {
    this.time += dt;
    const pose = ctx.pose;
    this.stepEvents = 0;
    if (this.flip > 0) this.flip = Math.max(0, this.flip - dt * 7);
    const rootDX = ctx.x - this.rootX;
    this.prevRootX = this.rootX;
    this.rootX = ctx.x; this.rootY = ctx.y;
    this.rootVX = lerp(this.rootVX, rootDX / dt, 0.3);
    if (ctx.freeze) { this.storeSpeeds(dt, true); return; }

    const f = this.f;
    const fq = this.fq * (ctx.speed || 1);
    const k = ctx.k || 1, z = ctx.z || 0.7;
    // targets
    const breath = Math.sin(this.time * 2.2 * (1 / this.def.rhythm)) * 0.008;
    this.hipX.target = ctx.x + f * pose.hx;
    this.hipY.target = ctx.y + this.hipH + pose.hy + breath;
    const hipVX = this.hipX.vel;
    const acc = (hipVX - this.prevHipVX) / dt;
    this.prevHipVX = hipVX;
    this.lean.target = pose.lean - clamp(acc * f, -40, 40) * 0.006;
    this.bend.target = pose.bend;
    // the head keeps looking at the enemy
    const look = ctx.oppY != null ? clamp((ctx.oppY - this.J.headC.y) * 0.25, -0.25, 0.25) : 0;
    this.head.target = pose.head - look * 0.5;
    this.aa.target = pose.aa; this.ar.target = pose.ar;
    this.ba.target = pose.ba; this.br.target = pose.br;
    this.w.target = pose.w; this.w2.target = pose.w2;
    this.rot.target = pose.rot;

    this.hipX.set(fq * 0.9 * Math.min(k, 1.8), 0.8);
    this.hipY.set(fq * 1.1 * Math.min(k, 1.8), 0.72);
    for (const s of this.limbs) s.set(fq * 1.35 * k, z);
    this.w.set(fq * 1.35 * k, z * 0.9);
    this.lean.set(fq * 0.85 * Math.min(k, 2.2), 0.6);
    this.rot.set(fq * (ctx.rotFast ? 2.2 : 0.9), 0.85);

    this.hipX.step(dt); this.hipY.step(dt);
    this.lean.step(dt); this.bend.step(dt); this.head.step(dt);
    for (const s of this.limbs) s.step(dt);
    this.rot.step(dt);

    // feet
    const grounded = ctx.y < 0.02 && Math.abs(this.rot.v) < 0.15 && !ctx.air;
    this.updateFeet(dt, pose, grounded, ctx);
    this.solve(pose, false, grounded);
    this.storeSpeeds(dt, false);
    this.updateCloth(dt, ctx);
  }

  updateFeet(dt, pose, grounded, ctx) {
    const f = this.f;
    const feet = this.feet;
    if (!grounded) {
      for (const ft of feet) { ft.swing = false; ft.heel = 0; }
      this.freeFeet = true;
      return;
    }
    if (this.freeFeet) {
      // landing: plant both feet where they are
      this.freeFeet = false;
      for (const ft of feet) { ft.x = this._lastAnkleX?.[feet.indexOf(ft)] ?? ft.x; ft.y = ANKLE; }
      this.hipY.vel -= 0.8;
      this.stepEvents += 2;
    }
    const want = [ctx.x + f * pose.fl, ctx.x + f * pose.fr];
    let swinging = -1;
    for (let i = 0; i < 2; i++) {
      const ft = feet[i];
      if (!ft.swing) continue;
      swinging = i;
      ft.t += dt / ft.dur;
      // keep chasing a moving target a little
      ft.x1 = lerp(ft.x1, want[i] + this.rootVX * ft.dur * 0.25 * (1 - ft.t), 0.25);
      const t = clamp(ft.t, 0, 1);
      const e = t * t * (3 - 2 * t);
      ft.x = lerp(ft.x0, ft.x1, e);
      ft.y = ANKLE + ft.lift * Math.sin(Math.PI * Math.min(1, t * 1.1));
      if (ft.t >= 1) {
        ft.swing = false; ft.x = ft.x1; ft.y = ANKLE;
        this.hipY.vel -= 0.35 + ft.lift * 3;
        this.stepEvents++;
        ft.landed = 1;
      }
    }
    if (swinging < 0) {
      let best = -1, bestErr = 0;
      for (let i = 0; i < 2; i++) {
        const err = Math.abs(want[i] - feet[i].x);
        if (err > bestErr) { bestErr = err; best = i; }
      }
      const thr = ctx.stepThr || 0.11;
      if (best >= 0 && bestErr > thr) {
        const ft = feet[best];
        ft.swing = true; ft.t = 0; ft.x0 = ft.x;
        const speedUp = ctx.stepFast ? 0.55 : 1;
        ft.dur = clamp(0.1 + bestErr * 0.2, 0.1, 0.3) * Math.sqrt(this.def.rhythm) * speedUp;
        ft.x1 = want[best] + this.rootVX * ft.dur * 0.5;
        ft.lift = clamp(0.035 + bestErr * 0.12, 0.035, 0.14) * (ctx.stepFast ? 0.7 : 1);
      }
    }
    // keep the feet from crossing too far
    const lx0 = (feet[0].x - ctx.x) * f, lx1 = (feet[1].x - ctx.x) * f;
    if (lx0 < lx1 - 0.05 && !feet[0].swing && !feet[1].swing) {
      // lead foot behind the rear one: step it forward
      const ft = feet[0];
      ft.swing = true; ft.t = 0; ft.x0 = ft.x; ft.x1 = want[0]; ft.dur = 0.16; ft.lift = 0.06;
    }
  }

  // Build every joint from the springs. grounded: feet are planted and constrain the hips.
  solve(pose, snap, grounded = true) {
    const B = this.B, W = this.W, f = this.f;
    const L = this.L;
    const rx = this.rootX;
    // pelvis in local space
    let px = (this.hipX.v - rx) * f;
    let py = this.hipY.v;
    const feet = this.feet;
    const legL = this.legLen;
    const rot = this.rot.v;
    // local ankle targets
    const ank = this._ank || (this._ank = [v(), v()]);
    if (grounded && Math.abs(rot) < 0.15) {
      for (let i = 0; i < 2; i++) {
        const ft = feet[i];
        ank[i].x = (ft.x - rx) * f; ank[i].y = ft.y;
        ft.heel = 0;
      }
      // hip height limited by reach of each planted leg; heel rises first
      for (let i = 0; i < 2; i++) {
        const ft = feet[i];
        const hx = px + (i === 0 ? 0.02 : -0.03);
        let dx = ank[i].x - hx;
        let dy = py - ank[i].y;
        let d = Math.hypot(dx, dy);
        const lim = legL * 0.985;
        if (d > lim && !ft.swing) {
          const extra = Math.min(0.055, d - lim);
          ank[i].y += extra; ft.heel = extra / 0.055;
          dy = py - ank[i].y; d = Math.hypot(dx, dy);
        }
        if (d > lim) {
          if (Math.abs(dx) < lim * 0.97) {
            py = ank[i].y + Math.sqrt(lim * lim - dx * dx);
          } else {
            // too far: drag the foot
            const nx = hx + Math.sign(dx) * lim * 0.97;
            const drag = nx - ank[i].x;
            ank[i].x = nx;
            if (!ft.swing) ft.x += drag * f;
            py = ank[i].y + Math.sqrt(Math.max(0, lim * lim - (lim * 0.97) ** 2));
          }
        }
      }
      if (py < this.hipY.v) { this.hipY.v = py; if (this.hipY.vel > 0) this.hipY.vel *= 0.5; }
    } else {
      // free feet (air, lying, thrown): legs follow the pose relative to the hips, in body space
      const air = this.rootY;
      for (let i = 0; i < 2; i++) {
        const fx = i === 0 ? pose.fl : pose.fr;
        ank[i].x = px + fx * 0.85 + (i === 0 ? 0.05 : -0.05);
        ank[i].y = py - legL * (air > 0.05 ? 0.78 : 0.94) + (i === 0 ? 0.04 : 0);
      }
    }
    this._lastAnkleX = [rx + f * ank[0].x, rx + f * ank[1].x];
    const P = L.pelvis; P.x = px; P.y = py;
    const lean = this.lean.v, bend = this.bend.v;
    const sp = B.spine;
    L.mid.x = px + Math.sin(lean) * sp * 0.48; L.mid.y = py + Math.cos(lean) * sp * 0.48;
    const ub = lean + bend;
    L.neck.x = L.mid.x + Math.sin(ub) * sp * 0.52; L.neck.y = L.mid.y + Math.cos(ub) * sp * 0.52;
    // the head stays nearly level while the spine leans, eyes on the enemy
    const ha = ub * 0.4 + this.head.v;
    const hd = B.neck + B.headR;
    L.headC.x = L.neck.x + Math.sin(ha) * hd; L.headC.y = L.neck.y + Math.cos(ha) * hd;
    // chin: face direction, forward and slightly down
    const fa = ha + 1.85;
    L.chin.x = L.headC.x + Math.sin(fa) * B.headR * 0.75; L.chin.y = L.headC.y + Math.cos(fa) * B.headR * 0.75;
    L.top.x = L.headC.x + Math.sin(ha - 0.6) * B.headR * 1.05; L.top.y = L.headC.y + Math.cos(ha - 0.6) * B.headR * 1.05;
    const ea = ha + 1.3;
    L.eye.x = L.headC.x + Math.sin(ea) * B.headR * 0.55; L.eye.y = L.headC.y + Math.cos(ea) * B.headR * 0.55;
    // shoulders
    const cs = Math.cos(ub), sn = Math.sin(ub);
    const shY = -B.r.chest * 0.45;
    L.sN.x = L.neck.x + 0.03 * cs + shY * sn; L.sN.y = L.neck.y - 0.03 * sn + shY * cs;
    L.sF.x = L.neck.x - 0.06 * cs + shY * sn; L.sF.y = L.neck.y + 0.06 * sn + shY * cs;
    // hips
    L.hipN.x = px + 0.02; L.hipN.y = py - 0.02;
    L.hipF.x = px - 0.03; L.hipF.y = py - 0.02;
    // legs: knees bend forward
    ik2(L.hipN.x, L.hipN.y, ank[0].x, ank[0].y, B.thigh, B.shin, 1, L.kN, L.aN);
    ik2(L.hipF.x, L.hipF.y, ank[1].x, ank[1].y, B.thigh, B.shin, 1, L.kF, L.aF);
    // feet: flat on the ground, heel lifts around the toe
    for (let i = 0; i < 2; i++) {
      const a = i === 0 ? L.aN : L.aF;
      const toe = i === 0 ? L.toeN : L.toeF;
      const heel = i === 0 ? L.heelN : L.heelF;
      const ft = feet[i];
      let ang = 0;
      if (ft.swing) ang = -0.35 * Math.sin(Math.PI * ft.t);
      else ang = -ft.heel * 0.6;
      if (!grounded) ang = -0.7;
      const fl = B.foot * (i === 1 ? 0.88 : 1);
      toe.x = a.x + Math.cos(ang) * fl * 0.78; toe.y = Math.max(grounded ? 0.025 : -9, a.y - 0.05 + Math.sin(ang) * fl * 0.78);
      heel.x = a.x - Math.cos(ang) * fl * 0.22; heel.y = a.y - 0.05 - Math.sin(ang) * fl * 0.22;
    }
    // weapon hand
    const aLen = this.armLen;
    const aa = this.aa.v, ar = clamp(this.ar.v, 0.3, 1.0);
    const hx = L.sN.x + Math.cos(aa) * ar * aLen, hy = L.sN.y + Math.sin(aa) * ar * aLen;
    ik2(L.sN.x, L.sN.y, hx, hy, B.upper, B.fore, -1, L.eN, L.hN);
    const wa = this.w.v;
    const wc = Math.cos(wa), ws = Math.sin(wa);
    L.wGrip.x = L.hN.x; L.wGrip.y = L.hN.y;
    L.wTip.x = L.hN.x + wc * W.len; L.wTip.y = L.hN.y + ws * W.len;
    L.wBase.x = L.hN.x - wc * W.back; L.wBase.y = L.hN.y - ws * W.back;
    // off hand
    if (W.grip2 > 0) {
      const tx = L.hN.x - wc * W.grip2, ty = L.hN.y - ws * W.grip2;
      ik2(L.sF.x, L.sF.y, tx, ty, B.upper, B.fore, -1, L.eF, L.hF);
    } else {
      const ba = this.ba.v, br = clamp(this.br.v, 0.3, 1.0);
      const tx = L.sF.x + Math.cos(ba) * br * aLen, ty = L.sF.y + Math.sin(ba) * br * aLen;
      ik2(L.sF.x, L.sF.y, tx, ty, B.upper, B.fore, -1, L.eF, L.hF);
    }
    if (W.kind === 'fans') {
      const w2 = this.w2.v;
      L.wBase2.x = L.hF.x - Math.cos(w2) * W.back; L.wBase2.y = L.hF.y - Math.sin(w2) * W.back;
      L.wTip2.x = L.hF.x + Math.cos(w2) * W.len; L.wTip2.y = L.hF.y + Math.sin(w2) * W.len;
    }
    // whole body rotation around the pelvis (falls and throws)
    if (Math.abs(rot) > 1e-3) {
      const c = Math.cos(rot), s = Math.sin(rot);
      for (const n of this.names) {
        if (n === 'pelvis') continue;
        const p = L[n];
        const dx = p.x - px, dy = p.y - py;
        p.x = px + dx * c - dy * s; p.y = py + dx * s + dy * c;
      }
    }
    // keep everything above the ground
    // (the weapon may dig into the floor; only the body lifts itself)
    let minY = 1e9;
    for (const n of this.names) if (n.charCodeAt(0) !== 119 && L[n].y < minY) minY = L[n].y;
    const floor = 0.03;
    if (minY < floor && (!grounded || Math.abs(rot) > 0.15)) {
      const up = floor - minY;
      for (const n of this.names) L[n].y += up;
      this.hipY.v += up;
      if (this.hipY.vel < 0) this.hipY.vel *= 0.3;
    }
    // to world
    for (const n of this.names) {
      const l = L[n], j = this.J[n];
      j.x = rx + f * l.x; j.y = l.y;
    }
    if (snap) for (const n of this.names) { this.P[n].x = this.J[n].x; this.P[n].y = this.J[n].y; }
  }

  storeSpeeds(dt, frozen) {
    for (const n of this.names) {
      const j = this.J[n], p = this.P[n];
      const s = frozen ? this.speed[n] : Math.hypot(j.x - p.x, j.y - p.y) / dt;
      this.speed[n] = lerp(this.speed[n], s, 0.5);
      p.x = j.x; p.y = j.y;
    }
  }

  updateCloth(dt, ctx) {
    const f = this.f, J = this.J, B = this.B;
    const g = dt * dt;
    const t = this.time;
    const wind = (noise1(t * 0.7) - 0.45) * 1.5 + (ctx.wind || 0);
    // leg capsules for collisions
    const caps = this._caps || (this._caps = [
      [J.hipN, J.kN, B.r.thigh[0] + 0.02], [J.kN, J.aN, B.r.shin[0] + 0.015],
      [J.hipF, J.kF, B.r.thigh[0] + 0.02], [J.kF, J.aF, B.r.shin[0] + 0.015],
    ]);
    for (const c of this.chains) {
      const a = this.anchorOf(c);
      const n = c.n;
      c.x[0] = a.x; c.y[0] = a.y; c.px[0] = a.x; c.py[0] = a.y;
      const wx = wind * c.wind * 2.2;
      for (let i = 1; i < n; i++) {
        const vx = (c.x[i] - c.px[i]) * c.damp, vy = (c.y[i] - c.py[i]) * c.damp;
        c.px[i] = c.x[i]; c.py[i] = c.y[i];
        c.x[i] += vx + wx * g * (i / n);
        c.y[i] += vy - c.g * g;
      }
      for (let it = 0; it < 3; it++) {
        for (let i = 1; i < n; i++) {
          const dx = c.x[i] - c.x[i - 1], dy = c.y[i] - c.y[i - 1];
          const d = Math.hypot(dx, dy) || 1e-5;
          const diff = (d - c.seg) / d;
          if (i === 1) { c.x[i] -= dx * diff; c.y[i] -= dy * diff; }
          else { c.x[i] -= dx * diff * 0.5; c.y[i] -= dy * diff * 0.5; c.x[i - 1] += dx * diff * 0.5; c.y[i - 1] += dy * diff * 0.5; }
        }
        if (c.shape > 0) {
          // pull toward the rest shape, rotated with the torso lean a little
          const lean = this.lean.v * 0.35;
          const cs = Math.cos(lean), sn = Math.sin(lean);
          for (let i = 1; i < n; i++) {
            const rxl = c.restX[i] * cs + c.restY[i] * sn;
            const ryl = -c.restX[i] * sn + c.restY[i] * cs;
            const tx = a.x + rxl * f, ty = a.y + ryl;
            c.x[i] += (tx - c.x[i]) * c.shape;
            c.y[i] += (ty - c.y[i]) * c.shape;
          }
        }
        if (c.collide) {
          for (let i = 1; i < n; i++) {
            for (const [p, q, r] of caps) {
              const qx = q.x - p.x, qy = q.y - p.y;
              const l2 = qx * qx + qy * qy || 1e-5;
              const tt = clamp(((c.x[i] - p.x) * qx + (c.y[i] - p.y) * qy) / l2, 0, 1);
              const cx = p.x + qx * tt, cy = p.y + qy * tt;
              const dx = c.x[i] - cx, dy = c.y[i] - cy;
              const d = Math.hypot(dx, dy);
              if (d < r && d > 1e-5) { const push = (r - d) / d; c.x[i] += dx * push; c.y[i] += dy * push; }
            }
          }
        }
        for (let i = 1; i < n; i++) if (c.y[i] < 0.02) { c.y[i] = 0.02; c.px[i] = lerp(c.px[i], c.x[i], 0.3); }
      }
    }
  }
}

export { ANKLE };
