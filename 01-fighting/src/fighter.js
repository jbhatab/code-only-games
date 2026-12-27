// One fighter's rules: states, moves, guard, parry window, throws, and which pose the body should chase.

import { Body } from './body.js';
import { POSE_KEYS, FIGHTERS } from './data.js';
import { clamp, lerp, smooth, easeIn, easeOut, easeInOut } from './util.js';

const D = Math.PI / 180;
export const PARRY_WINDOW = 9;   // frames after a guard press in which a strike is parried
const PARRY_REARM = 20;          // a new guard press opens the window only after this many frames
const BUFFER = 8;
const EASE = { io: easeInOut, in: easeIn, out: easeOut, lin: (t) => t };

function sample(curve, t) {
  if (!curve) return 0;
  if (t <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    const a = curve[i - 1], b = curve[i];
    if (t <= b[0]) return lerp(a[1], b[1], smooth((t - a[0]) / (b[0] - a[0])));
  }
  return curve[curve.length - 1][1];
}

export class Fighter {
  constructor(id, side) {
    this.side = side;
    this.setDef(id);
    this.score = 0;
  }

  setDef(id) {
    this.def = FIGHTERS[id];
    this.id = id;
    this.body = new Body(this.def);
    this.pose = {}; this.startPose = {};
    for (const k of POSE_KEYS) { this.pose[k] = this.def.pose[k]; this.startPose[k] = this.def.pose[k]; }
    this.form = 1;
    this.speedMul = 1;
    this.reachMul = 1;
    this.maxHp = this.def.hp;
  }

  resetRound(x, f) {
    this.hp = this.maxHp; this.meter = this.meter == null ? 25 : Math.max(this.meter, 25);
    this.x = x; this.y = 0; this.vx = 0; this.vy = 0; this.f = f;
    this.state = 'idle'; this.t = 0; this.move = null; this.moveT = 0; this.stun = 0;
    this.buf = { light: 0, heavy: 0, special: 0, throw: 0 };
    this.guardPrev = false; this.guardIn = false; this.parryUntil = -1; this.lastOnset = -999;
    this.combo = 0; this.hits = 0; this.contact = false; this.armorUsed = false;
    this.invuln = 0; this.kd = false; this.grabbed = null; this.thrower = null; this.techUntil = -1;
    this.dashDir = 0; this.lastHitBy = null; this.koT = 0; this.winT = 0; this.flash = 0; this.redFlash = 0;
    this.whiffed = false; this.counterHit = false; this.parryFlick = 0;
    this.body.reset(x, f, this.def.pose);
    this.computePose();
  }

  get grounded() { return this.y <= 0.001; }
  get neutral() { return this.state === 'idle' || this.state === 'walk' || this.state === 'guard'; }
  get guarding() { return this.state === 'guard' || this.state === 'block'; }
  get attacking() { return this.state === 'attack'; }
  get inStartup() { return this.state === 'attack' && this.moveT < this.move.startup; }
  get activeNow() {
    if (this.state !== 'attack' || !this.move) return false;
    const m = this.move;
    return this.moveT >= m.startup && this.moveT < m.startup + m.active;
  }
  get throwable() {
    return (this.state === 'idle' || this.state === 'walk' || this.state === 'guard' || this.state === 'dash' ||
      this.state === 'stagger' || (this.state === 'attack' && this.moveT > this.move.startup + this.move.active)) && this.grounded && this.invuln <= 0;
  }

  // ---------------------------------------------------------------- input and rules
  readInput(m, inp) {
    for (const k of ['light', 'heavy', 'special', 'throw']) {
      if (inp[k]) this.buf[k] = BUFFER; else if (this.buf[k] > 0) this.buf[k]--;
    }
    const fwd = inp.mx * this.f;
    const g = !!inp.guard || fwd < -0.35;
    if (g && !this.guardPrev) {
      if (m.tick - this.lastOnset > PARRY_REARM) this.parryUntil = m.tick + PARRY_WINDOW;
      this.lastOnset = m.tick;
    }
    this.guardPrev = g;
    this.guardIn = g;
    this.fwd = fwd;
    this.dashIn = inp.dash ? inp.dash * this.f : 0;
  }

  canParry(m) {
    return m.tick <= this.parryUntil && (this.neutral || this.state === 'block' || this.state === 'parry');
  }

  startMove(m, id) {
    const mv = this.def.moves[id];
    if (!mv) return false;
    if (mv.cost && this.meter < mv.cost) return false;
    if (mv.cost) this.meter -= mv.cost;
    for (const k of POSE_KEYS) this.startPose[k] = this.pose[k];
    this.move = mv; this.moveT = 0; this.state = mv.kind === 'throw' ? 'throw' : 'attack';
    this.hits = 0; this.contact = false; this.armorUsed = false; this.vx = 0; this.grabbed = null;
    this.whiffed = false; this.lastRoot = 0;
    this.buf.light = this.buf.heavy = this.buf.special = this.buf.throw = 0;
    m.emit('start', { who: this, move: mv });
    return true;
  }

  toNeutral() {
    this.state = 'idle'; this.t = 0; this.move = null; this.vx = 0; this.vy = 0;
  }

  tryActions(m) {
    const b = this.buf;
    if (b.throw) return this.startMove(m, 'throw');
    if (b.special && this.meter >= (this.def.moves.s.cost || 0)) return this.startMove(m, 's');
    if (b.heavy) return this.startMove(m, 'h');
    if (b.light) return this.startMove(m, 'l1');
    if (this.dashIn) {
      this.state = 'dash'; this.t = 0; this.dashDir = this.dashIn > 0 ? 1 : -1;
      const d = this.dashDir > 0 ? this.def.dash : this.def.backdash;
      this.dashDist = d[0]; this.dashDur = Math.round(d[1] / this.speedMul);
      if (this.dashDir < 0) this.invuln = 9;
      m.emit('dash', { who: this, dir: this.dashDir });
      return true;
    }
    return false;
  }

  tick(m, opp) {
    const dt = m.dt;
    this.t++;
    if (this.invuln > 0) this.invuln--;
    if (this.flash > 0) this.flash--;
    if (this.redFlash > 0) this.redFlash--;
    const sp = this.speedMul;
    switch (this.state) {
      case 'idle': case 'walk': case 'guard': {
        if (m.canFight && this.tryActions(m)) break;
        if (!m.canFight) { this.state = 'idle'; this.vx = 0; break; }
        if (this.guardIn) {
          this.state = 'guard';
          this.vx = this.fwd < -0.35 ? -this.def.back * this.f * sp : 0;
        } else if (this.fwd > 0.35) {
          this.state = 'walk'; this.vx = this.def.walk * this.f * sp;
        } else { this.state = 'idle'; this.vx = 0; }
        break;
      }
      case 'dash': {
        const T = this.dashDur;
        const u = this.t / T;
        const v = (2 * this.dashDist / (T * dt)) * Math.max(0, 1 - u);
        this.vx = v * this.dashDir * this.f;
        if (this.t >= T) this.toNeutral();
        break;
      }
      case 'attack': {
        const mv = this.move;
        this.moveT += 1;
        const rootD = sample(mv.root, this.moveT);
        this.x += this.f * (rootD - this.lastRoot);
        this.lastRoot = rootD;
        if (mv.air) this.y = sample(mv.air, this.moveT);
        if (mv.invuln) this.invuln = this.moveT >= mv.invuln[0] && this.moveT <= mv.invuln[1] ? 1 : this.invuln;
        // a quick second input turns the first frames of a light cut into another move
        if (mv.id === 'l1' && this.moveT <= 4 && !this.contact) {
          if (this.buf.throw) { this.startMove(m, 'throw'); break; }
          if (this.buf.special && this.meter >= (this.def.moves.s.cost || 0)) { this.startMove(m, 's'); break; }
          if (this.buf.heavy) { this.startMove(m, 'h'); break; }
        }
        // chains and cancels on contact
        if (this.contact && this.moveT >= mv.startup && this.moveT <= mv.startup + mv.active + 10) {
          const c = mv.chain || {};
          if (this.buf.special && c.special && this.meter >= (this.def.moves[c.special].cost || 0)) { this.startMove(m, c.special); break; }
          if (this.buf.heavy && c.heavy) { this.startMove(m, c.heavy); break; }
          if (this.buf.light && c.light) { this.startMove(m, c.light); break; }
        }
        if (this.moveT === mv.startup + mv.active && !this.contact) { this.whiffed = true; m.emit('whiff', { who: this, move: mv }); }
        if (this.moveT >= mv.total) { this.toNeutral(); }
        this.vx = 0;
        break;
      }
      case 'throw': {
        const mv = this.move;
        this.moveT++;
        if (this.grabbed) {
          const v = this.grabbed;
          const tt = this.moveT - this.grabT;
          if (v.state !== 'thrown') { this.grabbed = null; break; }
          // tech: the victim answered with a throw of their own
          if (m.tick <= v.techUntil && v.buf.throw) {
            m.emit('tech', { who: this, victim: v });
            this.state = 'tech'; this.t = 0; v.state = 'tech'; v.t = 0; v.y = 0; v.rotForce = 0;
            this.vx = -this.f * 2.2; v.vx = -v.f * 2.2;
            this.grabbed = null; v.thrower = null;
            break;
          }
          const path = mv.victim;
          const px = sample(path.map((p) => [p[0], p[1]]), tt);
          const py = sample(path.map((p) => [p[0], p[2]]), tt);
          const pr = sample(path.map((p) => [p[0], p[3]]), tt);
          v.x = this.x + this.f * px; v.y = py; v.throwRot = pr * D;
          if (tt === mv.throwLen - 2) {
            m.landThrow(this, v);
          }
          if (tt >= mv.throwLen) {
            m.endThrow(this, v);
            this.grabbed = null; v.thrower = null;
            this.state = 'attack'; this.moveT = mv.startup + mv.active + Math.round(mv.recovery * 0.4);
            this.contact = true;
          }
        } else {
          if (this.moveT === mv.startup) m.tryGrab(this, opp);
          if (!this.grabbed && this.moveT >= mv.total) this.toNeutral();
        }
        this.vx = 0;
        break;
      }
      case 'hit': case 'block': {
        this.stun--;
        this.vx *= 0.86;
        if (this.stun <= 0) { this.toNeutral(); if (this.guardIn) this.state = 'guard'; }
        break;
      }
      case 'stagger': {
        this.stun--; this.vx *= 0.85;
        if (this.stun <= 0) this.toNeutral();
        break;
      }
      case 'parry': {
        this.vx *= 0.8;
        if (this.t > 3 && m.canFight && this.tryActions(m)) break;
        if (this.t >= 14) { this.toNeutral(); if (this.guardIn) this.state = 'guard'; }
        break;
      }
      case 'tech': {
        this.vx *= 0.86;
        if (this.t >= 16) this.toNeutral();
        break;
      }
      case 'fall': {
        this.vy -= 15 * dt;
        this.y += this.vy * dt;
        this.vx *= 0.97;
        if (this.y <= 0 && this.t > 4) {
          this.y = 0; this.vy = 0; this.vx *= 0.3;
          m.emit('land', { who: this });
          if (this.hp <= 0) { this.state = 'ko'; this.t = 0; }
          else { this.state = 'down'; this.t = 0; }
        }
        break;
      }
      case 'thrown': {
        this.vx = 0;
        break;
      }
      case 'down': {
        this.vx *= 0.8;
        if (this.t >= 34) { this.state = 'getup'; this.t = 0; this.invuln = 24; }
        break;
      }
      case 'getup': {
        this.vx = 0;
        if (this.t >= 22) { this.toNeutral(); this.invuln = 4; }
        break;
      }
      case 'ko': { this.vx *= 0.85; this.koT++; break; }
      case 'win': { this.vx = 0; this.winT++; break; }
      case 'transform': { this.vx = 0; break; }
      default: break;
    }
    if (this.state !== 'thrown' && this.state !== 'fall') {
      this.x += this.vx * dt;
      if (this.state !== 'attack' || !this.move.air) this.y = Math.max(0, this.y - 0);
    } else if (this.state === 'fall') {
      this.x += this.vx * dt;
    }
  }

  // ---------------------------------------------------------------- pose selection
  computePose() {
    const P = this.pose, S = this.def.pose;
    let k = 1, z = 0.72;
    for (const key of POSE_KEYS) P[key] = S[key];
    const st = this.state;
    const W = this.def.weapon.kind;
    this.rotFast = false;
    this.stepFast = false;
    if (st === 'walk') {
      P.lean += 5 * D; P.hx += 0.03;
    } else if (st === 'guard' || st === 'block' || st === 'tech') {
      this.guardPose(P);
      if (st === 'block') { P.lean -= 8 * D; P.hx -= 0.05; k = 1.6; }
      if (this.vx * this.f < -0.1) { P.lean -= 3 * D; }
    } else if (st === 'dash') {
      if (this.dashDir > 0) { P.lean += 16 * D; P.hy -= 0.07; P.hx += 0.06; P.aa -= 8 * D; }
      else { P.lean -= 10 * D; P.hy -= 0.05; P.hx -= 0.06; }
      this.stepFast = true;
    } else if (st === 'attack' || st === 'throw') {
      const r = this.keyPose(P);
      k = r.k; z = r.z;
      this.stepFast = true;
    } else if (st === 'hit') {
      const s = Math.min(1, this.stun / 18);
      P.lean -= 16 * D * s; P.head -= 14 * D * s; P.hx -= 0.06 * s;
      P.aa += 30 * D * s; P.ar -= 0.15 * s; P.w += 40 * D * s; P.ba += 40 * D * s; P.hy -= 0.03;
      k = 1.2;
    } else if (st === 'stagger') {
      P.lean = -22 * D; P.bend = -10 * D; P.head = -18 * D; P.hx = -0.1; P.hy = -0.06;
      P.aa = 125 * D; P.ar = 0.92; P.w = 155 * D; P.ba = 150 * D; P.br = 0.85; P.w2 = 170 * D;
      P.fl = S.fl - 0.05; P.fr = S.fr - 0.18;
      k = 0.9; z = 0.5;
    } else if (st === 'parry') {
      if (this.t < 7) {
        P.aa = 18 * D; P.ar = 0.98; P.w = 70 * D; P.lean = S.lean + 6 * D; P.hx = S.hx + 0.04;
        if (W === 'fans') { P.ba = 30 * D; P.br = 0.95; P.w2 = 80 * D; }
        k = 3.2; z = 0.45;
      } else { this.guardPose(P); k = 1.3; }
    } else if (st === 'fall' || st === 'down' || st === 'ko') {
      const lying = st !== 'fall' || this.t > 10;
      P.rot = lying ? 90 * D : 50 * D;
      P.hy = lying ? 0.13 - this.body.hipH : -0.2;
      P.lean = 12 * D; P.bend = 10 * D; P.head = 20 * D;
      P.aa = 170 * D; P.ar = 0.9; P.ba = 150 * D; P.br = 0.9; P.w = 170 * D; P.w2 = 150 * D;
      P.fl = 0.25; P.fr = 0.05; P.hx = 0;
      if (lying) {
        // flat on the paper: arms lie along the body, the weapon drops beside it
        P.aa = -62 * D; P.ar = 0.92; P.ba = -88 * D; P.br = 0.9; P.w = -100 * D; P.w2 = -110 * D;
        P.lean = 4 * D; P.bend = 0;
      }
      if (st === 'ko' && this.koT > 30) { P.head = 26 * D; P.aa = -48 * D; }
      this.rotFast = st === 'fall';
      k = 0.8;
    } else if (st === 'getup') {
      const u = Math.min(1, this.t / 20);
      P.rot = (1 - easeOut(u)) * 90 * D;
      P.hy = lerp(0.13 - this.body.hipH, -0.3, easeOut(Math.min(1, u * 1.6)));
      if (u > 0.6) P.hy = lerp(-0.3, S.hy, (u - 0.6) / 0.4);
      P.lean = lerp(40 * D, S.lean, u);
      this.rotFast = true; k = 1.4;
    } else if (st === 'thrown') {
      P.rot = this.throwRot || 0;
      P.aa = 150 * D + Math.sin(this.t * 0.5) * 0.5; P.ar = 0.95; P.ba = 170 * D; P.br = 0.95;
      P.w = 160 * D; P.lean = -10 * D; P.head = -20 * D; P.fl = 0.3; P.fr = -0.1; P.hy = -0.12;
      this.rotFast = true; k = 1.5;
    } else if (st === 'win') {
      this.winPose(P);
      k = 0.7; z = 0.8;
    } else if (st === 'transform') {
      P.hy = -0.45; P.lean = 50 * D; P.head = 30 * D; P.aa = -90 * D; P.w = -90 * D; P.ar = 0.6;
      k = 0.6;
    }
    this.poseK = k; this.poseZ = z;
  }

  guardPose(P) {
    const W = this.def.weapon.kind, S = this.def.pose;
    P.lean = S.lean - 4 * D; P.hy = S.hy - 0.03; P.hx = S.hx - 0.03; P.head = S.head + 6 * D;
    if (W === 'blade') { P.aa = -5 * D; P.ar = 0.62; P.w = 82 * D; P.ba = -60 * D; P.br = 0.6; }
    else if (W === 'maul') { P.aa = 20 * D; P.ar = 0.66; P.w = 95 * D; }
    else if (W === 'fans') { P.aa = 10 * D; P.ar = 0.7; P.w = 70 * D; P.ba = 5 * D; P.br = 0.72; P.w2 = 85 * D; }
    else { P.aa = -2 * D; P.ar = 0.7; P.w = 78 * D; }
  }

  winPose(P) {
    const W = this.def.weapon.kind, S = this.def.pose;
    const u = Math.min(1, this.winT / 40);
    P.lean = lerp(S.lean, -2 * D, u); P.hy = lerp(S.hy, -0.03, u); P.head = -6 * D;
    P.fl = 0.2; P.fr = -0.2;
    if (W === 'blade') { P.aa = -100 * D; P.ar = 0.92; P.w = -120 * D; P.ba = -95 * D; P.br = 0.8; }
    else if (W === 'maul') { P.aa = -60 * D; P.ar = 0.9; P.w = 92 * D; }
    else if (W === 'fans') { P.aa = 120 * D; P.ar = 0.95; P.w = 95 * D; P.ba = -80 * D; P.br = 0.8; P.w2 = -100 * D; }
    else { P.aa = -70 * D; P.ar = 0.8; P.w = 88 * D; }
  }

  keyPose(P) {
    const mv = this.move;
    const keys = mv.keys;
    const t = this.moveT;
    let prev = this.startPose, prevF = 0;
    let seg = keys[keys.length - 1];
    let u = 1;
    for (let i = 0; i < keys.length; i++) {
      const kk = keys[i];
      if (t <= kk.f) { seg = kk; u = (t - prevF) / Math.max(1, kk.f - prevF); break; }
      prev = kk.pose; prevF = kk.f;
      if (i === keys.length - 1) { seg = kk; u = 1; prev = kk.pose; }
    }
    const e = EASE[seg.e](clamp(u, 0, 1));
    const to = seg.pose;
    for (const key of POSE_KEYS) P[key] = prev[key] + (to[key] - prev[key]) * e;
    // the last key returns to the guard stance
    return { k: seg.k, z: seg.z };
  }

  updateBody(m, opp, freeze) {
    this.computePose();
    const b = this.body;
    if (this.state === 'thrown' || this.state === 'fall' || this.state === 'down' || this.state === 'ko' || this.state === 'getup') { /* keep facing */ }
    b.update(m.dt, {
      x: this.x, y: this.y, pose: this.pose, k: this.poseK, z: this.poseZ,
      air: this.y > 0.02 || this.state === 'thrown', freeze, oppY: opp ? opp.body.J.headC.y : null,
      rotFast: this.rotFast, stepFast: this.stepFast, speed: this.speedMul, wind: m.wind,
    });
  }
}
