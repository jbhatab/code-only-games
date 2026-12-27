// The built in player. It reads the world like a player would and drives the same input layer:
// a virtual stick and four buttons. It climbs the stair, fights, reads every telegraph, and climbs.
import * as THREE from 'three';
import { clamp, wrapAngle, makeRng } from '../core/math.js';
import { bodyAxes } from '../actors/hero.js';

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _n = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

const PATH = [
  [-2.6, -30, 128], [-1.2, -26, 118], [0, -22, 107], [0.5, -22, 99], [2.4, -22, 92.5], [5.5, -18, 84], [7.8, -15, 76.8],
];
const PATH2 = [[11, -13, 60], [10.5, -13, 49], [6, -6, 36], [2.5, 0, 24], [0, 0, 16]];

export class Bot {
  constructor(g) {
    this.g = g;
    this.rng = makeRng(42);
    this.reset();
  }

  reset() {
    this.taps = { strike: 0, heavy: 0, roll: 0, hook: 0 };
    this.holdT = { strike: 0, heavy: 0, roll: 0, hook: 0 };
    this.wp = 0;
    this.wp2 = 0;
    this.cool = 0;
    this.dodgeCool = 0;
    this.attackCool = 0;
    this.lastPos = new THREE.Vector3();
    this.stuckT = 0;
    this.hookCool = 0;
    this.mx = 0;
    this.my = 0;
    this.joints = [];
    this.bestSeal = 1e9;
    this.stuckBodyT = 0;
  }

  tap(b) { this.taps[b] = 1; }
  hold(b, s) { this.holdT[b] = s; }

  // world direction to stick values through the camera, as a thumb would
  steer(dx, dz, amt = 1) {
    const yaw = this.g.cam.yaw;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const rx = -Math.cos(yaw), rz = Math.sin(yaw);
    const l = Math.hypot(dx, dz) || 1;
    dx /= l; dz /= l;
    this.mx = (dx * rx + dz * rz) * amt;
    this.my = (dx * fx + dz * fz) * amt;
  }

  moveTo(p, stop = 0.6) {
    const h = this.g.hero;
    const dx = p.x - h.pos.x, dz = p.z - h.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < stop) { this.mx = this.my = 0; return true; }
    this.steer(dx, dz, 1);
    return false;
  }

  update(dt) {
    const g = this.g, h = g.hero, inp = g.input;
    this.mx = 0;
    this.my = 0;
    this.dodgeCool -= dt;
    this.attackCool -= dt;
    this.hookCool -= dt;
    if (g.state === 'play' && h.alive() && h.mode !== 'cine' && h.mode !== 'respawn') {
      if (h.mode !== 'body') { this.bestSeal = 1e9; this.stuckBodyT = 0; }
      if (h.mode === 'body') this.climb(dt);
      else if (g.brain.phase === 0) this.stair(dt);
      else this.fight(dt);
      // unstick: if we have not moved while trying to, wiggle
      const moved = h.pos.distanceTo(this.lastPos);
      this.lastPos.copy(h.pos);
      if (Math.hypot(this.mx, this.my) > 0.5 && moved < 0.01 && h.mode === 'ground' && !h.act) {
        this.stuckT += dt;
        if (this.stuckT > 0.8) { const a = this.rng() * 6.28; this.mx = Math.cos(a); this.my = Math.sin(a); if (this.stuckT > 1.4) this.stuckT = 0; }
      } else this.stuckT = 0;
    }
    inp.bot.mx = this.mx;
    inp.bot.my = this.my;
    for (const b of ['strike', 'heavy', 'roll', 'hook']) {
      let on = false;
      if (this.taps[b] > 0) { on = !inp._prevBot[b]; this.taps[b] = on ? 0 : this.taps[b]; }
      if (this.holdT[b] > 0) { on = true; this.holdT[b] -= dt; }
      inp.botHeld[b] = on;
    }
  }

  // ---------------------------------------------------------------------------------------------
  stair(dt) {
    const g = this.g, h = g.hero;
    if (this.fightFoes(dt)) return;
    // follow the path; across the gap, use the hook
    if (this.wp < PATH.length) {
      _v.fromArray(PATH[this.wp]);
      if (this.moveTo(_v, 1.0)) this.wp++;
      return;
    }
    if (h.plat === g.world.stairB || (h.plat && h.plat.name === 'p1')) {
      // at the broken end: face the ring and throw the hook
      const a = g.world.anchors[0];
      _v.copy(a.pos);
      this.steer(_v.x - h.pos.x, _v.z - h.pos.z, 0.35);
      if (h.hookTarget === a && this.hookCool <= 0) { this.tap('hook'); this.hookCool = 1; }
      return;
    }
    if (this.wp2 < PATH2.length) {
      _v.fromArray(PATH2[this.wp2]);
      if (this.moveTo(_v, 1.2)) this.wp2++;
      return;
    }
  }

  fightFoes(dt) {
    const g = this.g, h = g.hero;
    let best = null, bd = 11;
    for (const f of g.foes.list) {
      if (!f.alive || f.state === 'dead' || Math.abs(f.pos.y - h.pos.y) > 2) continue;
      const d = h.pos.distanceTo(f.pos);
      if (d < bd) { bd = d; best = f; }
    }
    if (!best) return false;
    const f = best;
    const dx = f.pos.x - h.pos.x, dz = f.pos.z - h.pos.z;
    // roll out of a lunge, a little late on purpose sometimes
    if (f.state === 'windup' && f.t > 0.4 && bd < 4.6 && this.dodgeCool <= 0) {
      this.steer(-dz, dx, 1);
      if (this.rng() < 0.5) this.steer(-dx + -dz * 0.5, -dz + dx * 0.5, 1);
      this.tap('roll');
      this.dodgeCool = 0.9;
      return true;
    }
    if (bd > 2.1) { this.steer(dx, dz, 1); return true; }
    if (this.attackCool <= 0 && !h.act) {
      this.steer(dx, dz, 0.3);
      if (f.shell || (h.st > 70 && this.rng() < 0.25)) { this.tap('heavy'); this.attackCool = 0.9; }
      else { this.tap('strike'); this.attackCool = 0.18; }
    } else if (h.act && h.act.name === 'light' && h.act.combo < 2 && h.act.t > 0.25 && !f.shell) {
      this.tap('strike');
    }
    return true;
  }

  // ---------------------------------------------------------------------------------------------
  fight(dt) {
    const g = this.g, h = g.hero, b = g.brain, w = g.warden;
    const atk = b.atk;
    if (this.fightFoes(dt)) return;
    if (h.mode === 'grapple' || h.mode === 'hop') return;
    // 1. survive what is coming
    if (atk && this.avoid(atk, dt)) return;
    for (const s of g.fx.shocks) {
      const d = Math.hypot(h.pos.x - s.pos.x, h.pos.z - s.pos.z);
      const gap = d - s.r;
      if (!s.hit && gap > 0 && gap < 1.6 + s.speed * 0.05 && this.dodgeCool <= 0 && h.st > 15) {
        // roll into the ring so it passes under the roll
        this.steer(s.pos.x - h.pos.x, s.pos.z - h.pos.z, 1);
        this.tap('roll');
        this.dodgeCool = 0.7;
        return;
      }
    }
    // 2. take the opening
    const seal = g.currentSeal();
    const hooks = g.hookables();
    let target = null;
    let bestScore = -1;
    for (const a of hooks) {
      if (a.kind !== 'body') continue;
      if (b.phase === 1 && a.bone.name !== 'farm_L') continue;
      // in the second phase the elbows are the short way up to the back
      const score = a.bone.name.startsWith('uarm') ? 2 : 1;
      if (score > bestScore) { bestScore = score; target = a; }
    }
    if (target && h.st > 30) {
      const d = h.pos.distanceTo(target.pos);
      if (h.hookTarget === target && this.hookCool <= 0) { this.tap('hook'); this.hookCool = 1.2; return; }
      // walk into view of it
      this.steer(target.pos.x - h.pos.x, target.pos.z - h.pos.z, d > 14 ? 1 : 0.4);
      if (d < 7 && b.phase === 1) this.moveTo(target.pos, 0.3);
      return;
    }
    // 3. otherwise keep a watchful distance, roughly in front of the Warden
    this.idleSpot(_v);
    this.moveTo(_v, 1.5);
  }

  idleSpot(out) {
    const g = this.g, b = g.brain, h = g.hero;
    if (b.phase === 3) {
      const c = g.world.center;
      return out.set(0, 0, 2.5).applyMatrix4(c.matrix);
    }
    if (b.phase === 2) {
      // stay on a shard toward the Warden so the slams come close but not on top
      const ang = b.orbitAng;
      return out.set(Math.sin(ang) * 8, 0, Math.cos(ang) * 8);
    }
    return out.set(Math.sin(g.time * 0.2) * 6, 0, -8);
  }

  avoid(atk, dt) {
    const g = this.g, h = g.hero, b = g.brain;
    if (atk.kind === 'slam' && (atk.stage === 'windup' || atk.stage === 'strike')) {
      const T = atk.target;
      const dx = h.pos.x - T.x, dz = h.pos.z - T.z;
      const d = Math.hypot(dx, dz);
      if (d < 9.5) {
        // run out of the circle, toward open stone
        let ax = dx / (d || 1), az = dz / (d || 1);
        if (d < 0.5) { ax = 1; az = 0; }
        _v.set(h.pos.x + ax * 3, h.pos.y + 1, h.pos.z + az * 3);
        if (!g.world.groundAt(_v, 2, 4, _v2)) { const t = ax; ax = -az; az = t; }
        this.steer(ax, az, 1);
        const left = atk.stage === 'strike' ? 0.1 : atk.windup - atk.t;
        if (left < 0.25 && d < 7 && this.dodgeCool <= 0) { this.tap('roll'); this.dodgeCool = 0.8; }
        return true;
      }
      return false;
    }
    if (atk.kind === 'sweep' && atk.stage !== 'recover') {
      const dx = h.pos.x - atk.C.x, dz = h.pos.z - atk.C.z;
      const d = Math.hypot(dx, dz);
      if (Math.abs(d - atk.R) < 6) {
        const out = d > atk.R ? 1 : -1;
        this.steer(dx * out, dz * out, 1);
        if (atk.stage === 'sweep' && this.dodgeCool <= 0) {
          const hs = g.warden.handS[atk.side];
          if (Math.hypot(hs.x - h.pos.x, hs.z - h.pos.z) < 8) { this.tap('roll'); this.dodgeCool = 0.8; }
        }
        return true;
      }
      return false;
    }
    if (atk.kind === 'breath' && atk.stage !== 'recover') {
      // hide behind a pillar from the mouth, or leave the line
      const m = g.warden.mouthPos(_v3);
      const cover = this.findCover(m);
      if (cover) { this.moveTo(cover, 0.4); }
      else {
        const ex = atk.b2.x - atk.a.x, ez = atk.b2.z - atk.a.z;
        const el = Math.hypot(ex, ez) || 1;
        const px = -ez / el, pz = ex / el;
        const side = (h.pos.x - atk.a.x) * px + (h.pos.z - atk.a.z) * pz;
        this.steer(px * Math.sign(side || 1), pz * Math.sign(side || 1), 1);
      }
      if (atk.stage === 'fire' && this.dodgeCool <= 0) {
        const d = Math.hypot(atk.point.x - h.pos.x, atk.point.z - h.pos.z);
        if (d < 3.5) { this.tap('roll'); this.dodgeCool = 0.7; }
      }
      return true;
    }
    if (atk.kind === 'tilt' && atk.stage !== 'back') {
      // run uphill, toward the raised side and the middle
      const c = g.world.center;
      _v.set(-atk.dir * 3, 0, 0).applyMatrix4(c.matrix);
      this.moveTo(_v, 0.5);
      return true;
    }
    return false;
  }

  findCover(mouth) {
    const g = this.g, h = g.hero;
    let best = null, bd = 9;
    for (const pl of g.world.platforms) {
      if (!pl.alive || pl.kind !== 'shard') continue;
      for (const o of pl.obstacles) {
        if (o.h < 2.5) continue;
        _v.set(o.x, 0, o.z).applyMatrix4(pl.matrix);
        const d = Math.hypot(_v.x - h.pos.x, _v.z - h.pos.z);
        if (d > bd) continue;
        // the spot behind the pillar, away from the mouth
        const ax = _v.x - mouth.x, az = _v.z - mouth.z;
        const al = Math.hypot(ax, az) || 1;
        _v2.set(_v.x + (ax / al) * (o.r + 0.9), _v.y, _v.z + (az / al) * (o.r + 0.9));
        if (!g.world.groundAt(_v2.clone().setY(_v.y + 1), 2, 3, _n)) continue;
        bd = d;
        best = best || new THREE.Vector3();
        best.copy(_v2);
      }
    }
    return best;
  }

  // ---------------------------------------------------------------------------------------------
  climb(dt) {
    const g = this.g, h = g.hero, w = g.warden, b = g.brain;
    const seal = g.currentSeal();
    const atk = b.atk;
    const shaking = w.tgt.shake > 0.05 || (atk && atk.kind === 'shake' && atk.stage !== 'down' && atk.stage !== 'lift');
    if (!seal) return;
    const d = h.pos.distanceTo(seal.pos);
    if (shaking) return; // hold on and wait it out
    if (d < 4.0) {
      // at the seal: a charged blow when there is breath to spare, quick stabs otherwise
      if (!h.act || h.act.name === 'grab') {
        if (h.st > 40) { this.tap('heavy'); this.hold('heavy', 0.9); }
        else if (h.st > 10 && (h.stance === 'walk' || h.st > 25)) this.tap('strike');
      }
      return;
    }
    // catch a breath when spent, and keep resting until there is enough for a long reach
    if (h.st < 18) this.resting = true;
    if (this.resting && h.st > 55) this.resting = false;
    if (this.resting && h.stance === 'cling') return;
    // joints on the way to the seal's bone: up the chain to the shared parent, then down.
    // Skip the ones we are already standing on, head for the first one still ahead.
    let goal = seal.pos;
    const cur = w.bones[h.bodyBi];
    const sb = seal.bone;
    if (cur && cur !== sb && d > 9) {
      const up = [];
      for (let p = cur; p; p = p.parent) up.push(p);
      const down = [];
      let lca = null;
      for (let p = sb; p; p = p.parent) { if (up.includes(p)) { lca = p; break; } down.push(p); }
      const joints = this.joints;
      joints.length = 0;
      for (const p of up) { if (p === lca) break; joints.push(p); }
      for (let i = down.length - 1; i >= 0; i--) joints.push(down[i]);
      for (const jb of joints) {
        w.bonePos(jb.name, _v3);
        if (h.pos.distanceTo(_v3) > jb.r0 + 3) { goal = _v3; break; }
      }
    }
    _v.copy(goal).sub(h.pos);
    w.normalAt(h.pos, _n);
    _v.addScaledVector(_n, -_v.dot(_n));
    if (_v.lengthSq() < 1e-4) return;
    _v.normalize();
    // a climber gets on top of a limb and walks it rather than hanging underneath
    if (_n.y < 0.45) {
      _v3.set(0, 1, 0).addScaledVector(_n, -_n.y);
      if (_v3.lengthSq() > 1e-4) _v.addScaledVector(_v3.normalize(), (0.45 - _n.y) * 1.6).normalize();
    }
    // wedged in a crease? work round it sideways, and in the end let go and try again from the ground
    if (d < this.bestSeal - 1) { this.bestSeal = d; this.stuckBodyT = 0; }
    else this.stuckBodyT += dt;
    if (this.stuckBodyT > 4) {
      const side = Math.floor(this.stuckBodyT / 2.5) % 2 ? 1 : -1;
      _v3.crossVectors(_n, _v).multiplyScalar(side);
      _v.lerp(_v3, 0.85).normalize();
      if (this.stuckBodyT > 16 && h.st > 30) { this.tap('roll'); this.stuckBodyT = 0; this.bestSeal = 1e9; return; }
    }
    // solve the stick that moves along _v on this surface
    bodyAxes(g.cam.yaw, _n, _v2, _v3);
    const rr = _v2.dot(_v2), ru = _v2.dot(_v3), uu = _v3.dot(_v3);
    const dr = _v.dot(_v2), du = _v.dot(_v3);
    const det = rr * uu - ru * ru || 1;
    const sa = (dr * uu - du * ru) / det, sb2 = (du * rr - dr * ru) / det;
    const m = Math.max(Math.abs(sa), Math.abs(sb2), 1e-3);
    this.mx = clamp(sa / m, -1, 1);
    this.my = clamp(sb2 / m, -1, 1);
  }
}
