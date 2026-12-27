// The Warden's mind: when it rises, what it reaches for, how it shows intent before every blow,
// and how each broken seal changes the battlefield.
import * as THREE from 'three';
import { clamp, lerp, smoothstep, easeInOutCubic, easeInCubic, easeOutCubic, makeRng, wrapAngle, noise1 } from '../core/math.js';

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _m = new THREE.Matrix4();
const ONE = new THREE.Vector3(1, 1, 1);

export const P1_ROOT = new THREE.Vector3(0, -16, -44);
export const P3_ROOT = new THREE.Vector3(0, -11, -45);
const ORBIT_R = 47;

export class WardenBrain {
  constructor(game, body) {
    this.g = game;
    this.w = body;
    this.rng = makeRng(1234);
    this.reset();
  }

  reset() {
    this.phase = 0; // 0 dormant, 1 grasp, 2 shattered court, 3 crown, 4 at rest
    this.state = 'dormant';
    this.t = 0;
    this.cool = 2;
    this.atk = null;
    this.onBodyT = 0;
    this.shakeCool = 3;
    this.orbitAng = Math.PI;
    this.storm = 0;
    this.stormTarget = 0;
    this.bloom = 0;
    this.slamCount = 0;
    this.lastSide = 1;
    this.flinch = 0;
    this.held = null;
    this.holdPos = new THREE.Vector3(0, 12, -17);
    this.holdTilt = new THREE.Vector2();
    this.holdTiltS = new THREE.Vector2();
    this.events = [];
    const w = this.w;
    for (const s of w.seals) { s.hp = s.maxHp; s.broken = false; s.active = false; s.glow = 0; }
    for (const a of w.anchorsDef) a.active = false;
    w.glowTarget.fill(0);
    w.glow.fill(0);
    const t = w.tgt;
    t.rootPos.set(P1_ROOT.x, -96, P1_ROOT.z);
    t.rootYaw = 0;
    t.lean = 0.3;
    t.roll = 0;
    t.twist = 0;
    t.crouch = 0;
    t.jaw = 0;
    t.shake = 0;
    t.walk = 0;
    t.lookW = 1;
    t.look.set(0, -40, 0);
    t.poles[0].set(1, 0.5, -0.5);
    t.poles[1].set(-1, 0.5, -0.5);
    this.setHandsDown(true);
    w.rootSpring.set(t.rootPos);
    w.root.position.copy(t.rootPos);
    w.yaw = 0;
    w.eyeGlow = 0;
    w.mouthGlow = 0;
    for (let i = 0; i < 2; i++) w.handS[i].set(t.hands[i].pos);
    w.lookS.set(t.look);
    w.update(0.016);
  }

  // hands hanging low beside the body, in root space
  setHandsDown(snap) {
    const t = this.w.tgt;
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? 1 : -1;
      this.rootToWorld(_v.set(s * 22, 2, 17), t.hands[i].pos);
      t.hands[i].dir.set(s * 0.1, -0.8, 0.5).normalize();
      t.hands[i].up.set(0, 1, 0);
      t.hands[i].curl = 0.6;
      t.hands[i].omega = 1.8;
      t.hands[i].zeta = 1;
    }
  }

  rootToWorld(local, out) {
    const t = this.w.tgt;
    const c = Math.cos(t.rootYaw), s = Math.sin(t.rootYaw);
    return out.set(t.rootPos.x + local.x * c + local.z * s, t.rootPos.y + local.y, t.rootPos.z - local.x * s + local.z * c);
  }

  gripPos(i, out) {
    const s = i === 0 ? 1 : -1;
    return out.set(s * 13.5, 4.4, -25.5);
  }

  setGrip(i) {
    const h = this.w.tgt.hands[i];
    const s = i === 0 ? 1 : -1;
    this.gripPos(i, h.pos);
    h.dir.set(s * 0.12, -0.42, 1).normalize();
    h.up.set(0, 1, 0);
    h.curl = 0.55;
    h.omega = 2.2;
    h.zeta = 1;
  }

  event(name, data) {
    this.g.onWardenEvent(name, data);
  }

  setState(s) {
    this.state = s;
    this.t = 0;
  }

  // ---------------------------------------------------------------------------------------------
  update(dt) {
    const g = this.g, w = this.w, t = w.tgt;
    this.t += dt;
    const hero = g.hero;
    this.storm += (this.stormTarget - this.storm) * Math.min(1, dt * 0.5);
    w.glowTarget.fill(0);
    t.shake = Math.max(0, t.shake - dt * 0.6);
    this.flinch = Math.max(0, this.flinch - dt * 2.5);
    for (const s of w.seals) s.glow = Math.max(0, s.glow - dt * 2);
    for (const a of w.anchorsDef) a.active = false;
    t.lookW = 1;
    // eyes follow the hero unless something else holds its gaze
    if (this.phase >= 1 && this.phase < 4) {
      hero.chest(_v);
      t.look.lerp(_v, 1 - Math.exp(-dt * 2));
    }
    const onBody = hero.mode === 'body';
    if (onBody) this.onBodyT += dt; else this.onBodyT = 0;

    switch (this.state) {
      case 'dormant': this.dormant(dt); break;
      case 'rise': this.rise(dt); break;
      case 'p1': this.fight(dt, 1); break;
      case 't12': this.trans12(dt); break;
      case 'p2': this.fight(dt, 2); break;
      case 't23': this.trans23(dt); break;
      case 'p3': this.fight(dt, 3); break;
      case 'finale': this.finale(dt); break;
    }
    if (this.flinch > 0) {
      t.shake = Math.max(t.shake, this.flinch * 0.08);
    }
    // the held centre stone follows the brain, the hands follow the stone
    if (this.held) this.updateHeld(dt);
    w.update(dt);
    w.eyeGlow += ((this.phase >= 4 ? 0 : this.phase === 0 ? (this.state === 'title' ? 0.8 : 0) : 1) + (this.atk ? 0.4 : 0) - w.eyeGlow) * Math.min(1, dt * 3);
    w.tgt.breathe = this.phase >= 4 ? 0.5 : 1;
  }

  dormant(dt) {
    const t = this.w.tgt;
    t.rootPos.set(P1_ROOT.x, -96, P1_ROOT.z);
  }

  startRise() {
    this.setState('rise');
    this.phase = 0;
    this.event('rise');
  }

  rise(dt) {
    const w = this.w, t = w.tgt;
    const T = this.t;
    // the body climbs out of the cloud sea, head bowed, then looks up at the knight
    const k = easeInOutCubic(clamp(T / 7, 0, 1));
    t.rootPos.set(P1_ROOT.x, lerp(-96, P1_ROOT.y, k), P1_ROOT.z);
    w.rootSpring.omega = 2.5;
    t.lean = lerp(0.5, 0.0, k);
    t.look.set(0, lerp(-50, 0, k), 30);
    this.setHandsDown(false);
    if (T > 4.2) {
      // hands come up over the rim
      for (let i = 0; i < 2; i++) {
        const h = t.hands[i];
        const s = i === 0 ? 1 : -1;
        const up = smoothstep(4.2, 5.4, T);
        const down = smoothstep(5.6, 6.2, T);
        this.gripPos(i, _v);
        h.pos.set(lerp(s * 22, _v.x, up), lerp(-6, 22, up) - down * (22 - _v.y), lerp(-28, _v.z, up));
        h.omega = T > 5.6 ? 6 : 2.4;
        h.dir.set(s * 0.12, -0.42, 1).normalize();
        h.curl = 0.55;
      }
      if (T > 6.05 && !this.gripped) {
        this.gripped = true;
        this.event('grip');
      }
    }
    if (T > 2 && !this.roared && T > 6.6) {
      this.roared = true;
      t.jaw = 1;
      this.event('roar');
    }
    if (T > 8.2) t.jaw = 0;
    if (T > 9) {
      w.rootSpring.omega = 1.4;
      this.phase = 1;
      this.setState('p1');
      this.cool = 1.5;
      this.w.seals[0].active = true;
      this.event('phase', 1);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // The fight loop for every phase: rest pose, then attacks; clinging knights get shaken.
  fight(dt, ph) {
    const g = this.g, w = this.w, t = w.tgt, hero = g.hero;
    this.basePose(dt, ph);
    const onBody = hero.mode === 'body';
    if (this.atk) {
      const done = this.atk.update(dt);
      if (done) {
        this.atk = null;
        this.cool = ph === 1 ? 1.4 + this.rng() * 0.8 : ph === 2 ? 1.1 + this.rng() * 0.8 : 1.0 + this.rng() * 0.7;
      }
    } else if (onBody) {
      this.shakeCool -= dt;
      if (this.shakeCool <= 0) {
        this.atk = new Shake(this, ph);
        this.shakeCool = (ph === 1 ? 7.5 : ph === 2 ? 6.2 : 5.2) + this.rng() * 1.8;
      }
    } else {
      this.cool -= dt;
      if (this.cool <= 0 && hero.alive()) this.atk = this.pickAttack(ph);
    }
    // anchors open when a hand is at rest
    this.updateAnchors(ph);
  }

  basePose(dt, ph) {
    const w = this.w, t = w.tgt, hero = this.g.hero;
    if (ph === 1) {
      t.rootPos.copy(P1_ROOT);
      t.rootYaw = 0;
      t.walk = 0;
    } else if (ph === 2) {
      // wade around the court to keep the knight within reach
      hero.chest(_v);
      const target = Math.atan2(_v.x, _v.z);
      const d = wrapAngle(target - this.orbitAng);
      const busy = (this.atk && this.atk.rooted) || hero.mode === 'body';
      const sp = busy ? 0 : clamp(d, -0.1, 0.1);
      this.orbitAng += sp * dt;
      const bob = Math.sin(w.walkPhase * Math.PI * 4) * 0.5 * Math.abs(sp) * 10;
      t.rootPos.set(Math.sin(this.orbitAng) * ORBIT_R, -13 + bob, Math.cos(this.orbitAng) * ORBIT_R);
      t.rootYaw = this.orbitAng + Math.PI;
      t.walk = Math.abs(sp) / 0.1;
      if (t.walk > 0.2 && this.rng() < dt * 6) this.event('wade', this.rootToWorld(_v2.set((this.rng() - 0.5) * 30, 2, (this.rng() - 0.3) * 20), _v3));
    } else if (ph === 3) {
      t.rootPos.copy(P3_ROOT);
      t.rootYaw = 0;
      t.walk = 0;
    }
  }

  updateAnchors(ph) {
    const w = this.w;
    const a = w.anchorsDef;
    if (ph === 1) {
      // wrists while the hands rest on the court
      for (let i = 0; i < 2; i++) if (this.handResting(i)) a[i].active = true;
    } else if (ph === 2) {
      for (let i = 0; i < 2; i++) if (this.handResting(i)) { a[i].active = true; a[i + 2].active = true; }
    } else if (ph === 3) {
      if (this.atk && this.atk.hornsOpen) { a[4].active = true; a[5].active = true; }
    }
  }

  handResting(i) {
    if (this.phase === 1 && !this.atk) return true;
    if (this.atk && this.atk.restingHand === i) return true;
    if (this.atk && this.atk.kind === 'shake' && this.atk.side === i) return true;
    return false;
  }

  pickAttack(ph) {
    const hero = this.g.hero;
    hero.chest(_v);
    const r = this.rng();
    if (ph === 1) {
      if (_v.z < -6 && r < 0.3) return new Sweep(this, _v.x > 0 ? 0 : 1);
      // the seal hand slams more often so a patient knight gets a way up
      let side = this.rng() < 0.62 ? 0 : 1;
      if (Math.abs(_v.x) > 12) side = _v.x > 0 ? 0 : 1;
      if (this.slamCount === 0) side = 0;
      return new Slam(this, side, 1);
    }
    if (ph === 2) {
      if (r < 0.34) return new Breath(this, 2);
      const local = this.worldToRoot(_v, _v2);
      return new Slam(this, local.x > 0 ? 0 : 1, 2);
    }
    if (ph === 3) {
      const n = this.p3count = (this.p3count || 0) + 1;
      if (n % 3 === 0) return new Lean(this);
      return r < 0.5 ? new Tilt(this) : new Breath(this, 3);
    }
    return null;
  }

  worldToRoot(p, out) {
    const t = this.w.tgt;
    const dx = p.x - t.rootPos.x, dz = p.z - t.rootPos.z;
    const c = Math.cos(t.rootYaw), s = Math.sin(t.rootYaw);
    return out.set(dx * c - dz * s, p.y - t.rootPos.y, dx * s + dz * c);
  }

  // Drop an attack midway: its telegraph and beam go with it.
  cancelAtk() {
    const a = this.atk;
    if (a) {
      if (a.decal) this.g.fx.freeDecal(a.decal);
      if (a.kind === 'breath') this.g.fx.setBeam(null, null, 0, 0);
    }
    this.atk = null;
  }

  // ---------------------------------------------------------------------------------------------
  // The knight struck a seal.
  sealHit(seal, dmg) {
    if (seal.broken) return;
    seal.hp -= dmg;
    seal.glow = 1;
    this.flinch = Math.min(1.5, this.flinch + 0.5 + dmg * 0.15);
    this.w.tgt.jaw = 0.6;
    if (seal.hp <= 0) {
      seal.hp = 0;
      seal.broken = true;
      seal.active = false;
      this.cancelAtk();
      this.event('sealBroken', seal.i);
      if (seal.i === 0) this.setState('t12');
      else if (seal.i === 1) this.setState('t23');
      else this.setState('finale');
    }
  }

  trans12(dt) {
    const w = this.w, t = w.tgt, T = this.t;
    t.rootPos.copy(P1_ROOT);
    if (T < 0.1) this.g.hero.throwOff(0.6);
    if (T < 2.4) {
      // rear up, both hands high, roar
      const k = easeOutCubic(clamp(T / 2.0, 0, 1));
      t.lean = lerp(0, -0.35, k);
      t.jaw = T > 0.4 ? 1 : 0.3;
      for (let i = 0; i < 2; i++) {
        const s = i === 0 ? 1 : -1;
        t.hands[i].pos.set(s * 9, 34, -30);
        t.hands[i].omega = 2.2;
        t.hands[i].dir.set(s * -0.2, 0.3, 1).normalize();
        t.hands[i].curl = 1;
      }
      w.glowTarget.fill(1.2);
      t.look.set(0, 60, 10);
      if (T > 0.4 && !this._roar12) { this._roar12 = true; this.event('roar'); }
    } else if (T < 3.0) {
      t.lean = 0.4;
      t.jaw = 0.5;
      for (let i = 0; i < 2; i++) {
        const s = i === 0 ? 1 : -1;
        t.hands[i].pos.set(s * 5, 4.5, -11);
        t.hands[i].omega = 12;
        t.hands[i].zeta = 0.7;
        t.hands[i].dir.set(s * -0.2, -0.8, 0.6).normalize();
      }
      w.glowTarget.fill(1.6);
      if (T > 2.72 && !this._smash12) {
        this._smash12 = true;
        this.g.world.setMode('broken');
        this.event('shatter', _v.set(0, 0, -8));
      }
    } else if (T < 6.5) {
      // pull back and rise taller to wade among the shards
      const k = easeInOutCubic(clamp((T - 3.0) / 3.2, 0, 1));
      t.lean = lerp(0.3, 0.0, k);
      t.jaw = 0;
      this.orbitAng = Math.PI;
      t.rootPos.set(0, lerp(-16, -13, k), lerp(-44, -ORBIT_R, k));
      for (let i = 0; i < 2; i++) t.hands[i].omega = 1.6;
      if (T > 3.6) this.setHandsDown(false);
    } else {
      this.phase = 2;
      this.setState('p2');
      this.cool = 1.2;
      this.w.seals[1].active = true;
      this._roar12 = this._smash12 = false;
      this.event('phase', 2);
    }
  }

  trans23(dt) {
    const g = this.g, w = this.w, t = w.tgt, T = this.t;
    if (T < 0.1) g.hero.throwOff(0.8);
    this.stormTarget = 1;
    const center = g.world.center;
    if (T < 2.2) {
      // stagger and roar at the sky
      t.lean = -0.3;
      t.jaw = 1;
      t.look.set(t.rootPos.x * 0.5, 80, t.rootPos.z * 0.5);
      w.glowTarget.fill(1.4);
      this.setHandsDown(false);
      if (!this._roar23) { this._roar23 = true; this.event('roar'); }
    } else if (T < 5.5) {
      // walk round to face the centre stone and take it in both hands
      const k = easeInOutCubic(clamp((T - 2.2) / 3.0, 0, 1));
      const a = lerp(this.orbitAng, Math.PI, k);
      t.rootPos.set(Math.sin(a) * lerp(ORBIT_R, -P3_ROOT.z, k), lerp(-13, P3_ROOT.y, k), Math.cos(a) * lerp(ORBIT_R, -P3_ROOT.z, k));
      t.rootYaw = a + Math.PI;
      t.walk = 1 - k;
      t.lean = lerp(-0.2, 0.35, k);
      t.jaw = 0;
      g.world.sinkT = clamp((T - 2.6) / 6, 0, 1);
      if (T > 2.6 && !this._lift23) {
        this._lift23 = true;
        this.event('gatherKnight');
      }
      // hands reach for the stone where it floats
      if (!this.held) {
        this.held = { plat: center };
        center.held = true;
        this.holdPos.copy(center.pos);
        this.holdTilt.set(0, 0);
      }
    } else if (T < 9) {
      const k = easeInOutCubic(clamp((T - 5.5) / 3.3, 0, 1));
      t.rootPos.copy(P3_ROOT);
      t.rootYaw = 0;
      t.walk = 0;
      t.lean = lerp(0.35, 0.05, k);
      g.world.sinkT = clamp((T - 2.6) / 6, 0, 1);
      this.holdPos.set(0, lerp(-1.2, 12, k), lerp(0, -17, k));
      if (T > 6 && !this._roar23b) { this._roar23b = true; this.event('lift'); }
    } else {
      g.world.sinkT = 1;
      this.phase = 3;
      this.setState('p3');
      this.cool = 1.5;
      this.p3count = 0;
      this.w.seals[2].active = true;
      this.event('phase', 3);
    }
  }

  updateHeld(dt) {
    const w = this.w, t = w.tgt;
    const h = this.held;
    const p = h.plat;
    // breathing bob and the tilt the brain asks for
    const bob = Math.sin(this.g.time * 0.8) * 0.25;
    this.holdTiltS.x += (this.holdTilt.x - this.holdTiltS.x) * Math.min(1, dt * 2.2);
    this.holdTiltS.y += (this.holdTilt.y - this.holdTiltS.y) * Math.min(1, dt * 2.2);
    p.pos.lerp(_v.copy(this.holdPos).setY(this.holdPos.y + bob), Math.min(1, dt * 2.5));
    _e.set(this.holdTiltS.x, 0, this.holdTiltS.y);
    p.quat.setFromEuler(_e);
    p.updateMatrix();
    // hands grip the sides of the stone
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? 1 : -1;
      _v.set(s * 11.5, -3.2, -1.5).applyMatrix4(p.matrix);
      t.hands[i].pos.copy(_v);
      t.hands[i].omega = 5;
      t.hands[i].zeta = 1;
      t.hands[i].dir.set(-s * 0.85, 0.15, 0.5).applyQuaternion(p.quat).normalize();
      t.hands[i].up.set(s * 0.3, 1, 0).applyQuaternion(p.quat).normalize();
      t.hands[i].curl = 0.9;
    }
    t.poles[0].set(1, -0.4, -0.3);
    t.poles[1].set(-1, -0.4, -0.3);
  }

  finale(dt) {
    const g = this.g, w = this.w, t = w.tgt, T = this.t;
    if (T < 0.1) g.hero.throwOff(0.3);
    this.phase = 4;
    this.stormTarget = 0;
    this.bloom = clamp((T - 2) / 4, 0, 1);
    t.jaw = T < 2 ? 1 : 0;
    t.shake = T < 2 ? 0.25 : 0;
    w.glowTarget.fill(T < 2.5 ? 2 : 0);
    if (!this._finaleRoar) { this._finaleRoar = true; this.event('lastRoar'); }
    // lower the stone gently, then sink into the clouds with its head bowed
    if (this.held) {
      this.holdPos.set(0, lerp(12, 4, smoothstep(2, 6, T)), lerp(-17, -8, smoothstep(2, 6, T)));
      this.holdTilt.set(0, 0);
      if (T > 6.2) {
        this.held.plat.held = false;
        this.held.plat.broken.pos.copy(this.held.plat.pos);
        this.held.plat.broken.quat.copy(this.held.plat.quat);
        this.held.plat.bob = 0;
        this.held = null;
        this.g.world.arrangeT = 1;
        this.setHandsDown(false);
      }
    }
    const k = smoothstep(5, 14, T);
    t.rootPos.set(P3_ROOT.x, lerp(P3_ROOT.y, -70, k), P3_ROOT.z - k * 8);
    t.lean = lerp(0.1, 0.6, smoothstep(3, 10, T));
    t.look.set(0, -20, -10);
    t.lookW = 0.6;
    if (T > 7.5 && !this._done) {
      this._done = true;
      this.event('rest');
    }
  }
}

// =================================================================================================
// Attacks. Each shows intent first (raised limbs, burning cracks, runes on the ground), then strikes.

class Slam {
  constructor(brain, side, ph) {
    this.b = brain;
    this.kind = 'slam';
    this.side = side;
    this.ph = ph;
    this.stage = 'windup';
    this.t = 0;
    this.rooted = true;
    this.restingHand = -1;
    const g = brain.g;
    // aim where the knight is heading
    g.hero.chest(_v);
    _v.addScaledVector(g.hero.vel, 0.45);
    this.target = new THREE.Vector3(_v.x, 0, _v.z);
    // clamp into reach of that shoulder
    const sh = brain.w.bonePos('uarm_' + (side === 0 ? 'L' : 'R'), _v2);
    const dx = this.target.x - sh.x, dz = this.target.z - sh.z;
    const d = Math.hypot(dx, dz);
    if (d > 31) { this.target.x = sh.x + (dx / d) * 31; this.target.z = sh.z + (dz / d) * 31; }
    if (d < 9) { this.target.x = sh.x + (dx / d) * 9; this.target.z = sh.z + (dz / d) * 9; }
    const plat = g.world.groundAt(_v.set(this.target.x, 30, this.target.z), 0, 60, _v3);
    this.plat = plat;
    this.target.y = plat ? _v3.y : -2;
    this.dirH = new THREE.Vector3(this.target.x - sh.x, 0, this.target.z - sh.z).normalize();
    this.windup = ph === 1 ? 1.75 : ph === 2 ? 1.55 : 1.4;
    this.decal = g.fx.decal(0, this.target, 7.2, '#ffb347');
    brain.slamCount++;
    brain.event('slamTell', this);
  }

  update(dt) {
    const B = this.b, w = B.w, t = w.tgt, g = B.g;
    this.t += dt;
    const h = t.hands[this.side];
    const s = this.side === 0 ? 1 : -1;
    const bones = this.side === 0 ? ['uarm_L', 'farm_L', 'hand_L', 'fing_L'] : ['uarm_R', 'farm_R', 'hand_R', 'fing_R'];
    if (this.stage === 'windup') {
      const k = clamp(this.t / this.windup, 0, 1);
      _v.copy(this.target).addScaledVector(this.dirH, -9);
      _v.y = this.target.y + 27;
      h.pos.copy(_v);
      h.omega = 2.3;
      h.zeta = 1;
      h.dir.set(this.dirH.x, 0.35, this.dirH.z).normalize();
      h.curl = 1.0;
      t.lean = -0.12;
      t.roll = -s * 0.1;
      t.twist = s * 0.08;
      t.look.copy(this.target);
      for (const n of bones) w.glowTarget[w.B[n].idx] = 0.4 + k * 1.2;
      this.decal.mat.uniforms.uFill.value = k;
      this.decal.mat.uniforms.uColor.value.set(k > 0.82 ? '#ff7a3d' : '#ffb347');
      if (this.t >= this.windup) { this.stage = 'strike'; this.t = 0; B.event('slamSwing', this); }
    } else if (this.stage === 'strike') {
      this.impactWrist(h.pos);
      h.omega = 13;
      h.zeta = 0.72;
      h.dir.set(this.dirH.x, -0.3, this.dirH.z).normalize();
      h.curl = 0.25;
      t.lean = 0.18;
      t.roll = s * 0.08;
      t.twist = -s * 0.05;
      for (const n of bones) w.glowTarget[w.B[n].idx] = 1.6;
      this.decal.mat.uniforms.uFill.value = 1;
      const hp = w.handS[this.side];
      const dist = Math.hypot(hp.x - h.pos.x, hp.y - h.pos.y, hp.z - h.pos.z);
      if (dist < 1.6 || this.t > 0.42) {
        hp.vx = hp.vy = hp.vz = 0;
        this.stage = 'rest';
        this.t = 0;
        g.fx.freeDecal(this.decal);
        if (this.plat && this.plat.kind === 'shard' && B.phase === 2) {
          this.plat.bob = -1.6;
          this.plat.tilt = new THREE.Quaternion().setFromAxisAngle(_v.set(this.dirH.z, 0, -this.dirH.x), 0.07);
        }
        B.event('slamImpact', this);
      }
    } else if (this.stage === 'rest') {
      this.restingHand = this.side;
      this.impactWrist(h.pos);
      h.omega = 3;
      h.zeta = 1;
      h.curl = 0.45 + Math.sin(this.t * 2) * 0.05;
      t.lean = 0.12;
      t.roll = s * 0.05;
      if (this.plat && this.plat.bob < 0) this.plat.bob = Math.min(0, this.plat.bob + dt * 1.2);
      // a knight on this arm keeps it pinned a little longer, but not forever
      const onThis = g.hero.mode === 'body' && g.hero.bodySide() === this.side;
      const restFor = this.ph === 1 ? 3.6 : 4.2;
      if (onThis && this.t > 1.8) {
        B.atk = new Shake(B, this.ph, this.side, true);
        if (this.plat) { this.plat.bob = 0; this.plat.tilt = null; }
        return false;
      }
      if (this.t > restFor) { this.stage = 'recover'; this.t = 0; if (this.plat) { this.plat.bob = 0; this.plat.tilt = null; } }
    } else {
      this.restingHand = -1;
      if (this.ph === 1) B.setGrip(this.side);
      else B.setHandsDown(false);
      h.omega = 2;
      t.lean = 0;
      t.roll = 0;
      t.twist = 0;
      if (this.t > 1.3) return true;
    }
    return false;
  }

  impactWrist(out) {
    out.copy(this.target).addScaledVector(this.dirH, -4.4);
    out.y = this.target.y + 3.9;
    return out;
  }
}

class Sweep {
  constructor(brain, side) {
    this.b = brain;
    this.kind = 'sweep';
    this.side = side;
    this.stage = 'windup';
    this.t = 0;
    this.rooted = true;
    this.restingHand = -1;
    const g = brain.g;
    const s = side === 0 ? 1 : -1;
    this.C = new THREE.Vector3(s * 4, 0, -38);
    g.hero.chest(_v);
    this.R = clamp(Math.hypot(_v.x - this.C.x, _v.z - this.C.z), 15, 27);
    // world angle measured as atan2(dz, dx)
    this.a0 = s > 0 ? 0.25 : Math.PI - 0.25;
    this.a1 = s > 0 ? Math.PI - 0.55 : 0.55;
    this.decal = g.fx.decal(2, this.C, this.R + 4.2, '#ffb347');
    const u = this.decal.mat.uniforms;
    u.uInner.value = (this.R - 4.2) / (this.R + 4.2);
    // the decal plane maps world angle a to -a
    const d0 = -this.a0, d1 = -this.a1;
    u.uArc0.value = Math.min(d0, d1);
    u.uArc1.value = Math.max(d0, d1);
    this.flip = d0 > d1;
    this.hit = false;
    brain.event('sweepTell', this);
  }

  armPoint(a, out) {
    return out.set(this.C.x + Math.cos(a) * this.R, 3.4, this.C.z + Math.sin(a) * this.R);
  }

  update(dt) {
    const B = this.b, w = B.w, t = w.tgt, g = B.g;
    this.t += dt;
    const h = t.hands[this.side];
    const s = this.side === 0 ? 1 : -1;
    const bones = this.side === 0 ? ['uarm_L', 'farm_L', 'hand_L', 'fing_L'] : ['uarm_R', 'farm_R', 'hand_R', 'fing_R'];
    const u = this.decal.mat.uniforms;
    if (this.stage === 'windup') {
      const k = clamp(this.t / 1.35, 0, 1);
      this.armPoint(this.a0, h.pos);
      h.pos.y = 8;
      h.omega = 2.8;
      h.dir.set(Math.cos(this.a0 + s * 1.57), -0.2, Math.sin(this.a0 + s * 1.57)).normalize();
      h.up.set(-Math.cos(this.a0), 0.2, -Math.sin(this.a0)).normalize();
      h.curl = 0.3;
      t.twist = s * 0.18;
      t.roll = -s * 0.12;
      t.look.copy(g.hero.pos);
      for (const n of bones) w.glowTarget[w.B[n].idx] = 0.4 + k * 1.2;
      u.uFill.value = 0;
      u.uColor.value.set(k > 0.8 ? '#ff7a3d' : '#ffb347');
      if (this.t > 1.35) { this.stage = 'sweep'; this.t = 0; B.event('sweepGo', this); }
    } else if (this.stage === 'sweep') {
      const k = easeInOutCubic(clamp(this.t / 0.95, 0, 1));
      const a = lerp(this.a0, this.a1, k);
      this.armPoint(a, h.pos);
      h.omega = 11;
      h.zeta = 0.85;
      h.dir.set(Math.cos(a - s * 1.2), -0.15, Math.sin(a - s * 1.2)).normalize();
      h.up.set(-Math.cos(a), 0.3, -Math.sin(a)).normalize();
      t.twist = -s * 0.2 * k;
      u.uFill.value = this.flip ? 1 - k : k;
      for (const n of bones) w.glowTarget[w.B[n].idx] = 1.5;
      // contact: the hand and fingers sweep the court
      if (!this.hit && this.t > 0.1) {
        const hs = w.handS[this.side];
        const hero = g.hero;
        if (hero.grounded()) {
          hero.chest(_v);
          const dx = _v.x - hs.x, dz = _v.z - hs.z;
          const d = Math.hypot(dx, dz);
          if (d < 6.2 && Math.abs(_v.y - hs.y) < 6) {
            const dir = _v2.set(-Math.sin(a) * s, 0, Math.cos(a) * s);
            const r = hero.hurt(22, dir.x, dir.z, 2, 'sweep');
            if (r !== 'immune') this.hit = true;
          }
        }
      }
      if (this.t > 1.0) { this.stage = 'recover'; this.t = 0; g.fx.freeDecal(this.decal); }
    } else {
      B.setGrip(this.side);
      t.twist = 0;
      t.roll = 0;
      if (this.t > 1.2) return true;
    }
    return false;
  }
}

class Breath {
  constructor(brain, ph) {
    this.b = brain;
    this.kind = 'breath';
    this.ph = ph;
    this.stage = 'windup';
    this.t = 0;
    this.rooted = true;
    this.restingHand = -1;
    const g = brain.g;
    g.hero.chest(_v);
    const mouth = brain.w.mouthPos(_v2);
    // sweep across the knight, perpendicular to the Warden's gaze
    const fx = _v.x - mouth.x, fz = _v.z - mouth.z;
    const fl = Math.hypot(fx, fz) || 1;
    const px = -fz / fl, pz = fx / fl;
    const half = ph === 3 ? 13 : 15;
    const dir = brain.rng() < 0.5 ? 1 : -1;
    const ground = g.hero.groundY();
    this.a = new THREE.Vector3(_v.x - px * half * dir, ground, _v.z - pz * half * dir);
    this.b2 = new THREE.Vector3(_v.x + px * half * dir, ground, _v.z + pz * half * dir);
    this.point = new THREE.Vector3().copy(this.a);
    this.decal = g.fx.decal(3, _v3.copy(this.a).lerp(this.b2, 0.5), 1, '#c8ff7a');
    const m = this.decal.mesh;
    m.scale.set(half * 2, 1, 3.4);
    m.rotation.set(0, -Math.atan2(this.b2.z - this.a.z, this.b2.x - this.a.x), 0);
    if (ph === 3) m.position.y = ground + 0.15;
    this.tick = 0;
    this.dur = ph === 3 ? 2.0 : 2.3;
    brain.event('breathTell', this);
  }

  update(dt) {
    const B = this.b, w = B.w, t = w.tgt, g = B.g;
    this.t += dt;
    const u = this.decal.mat.uniforms;
    if (this.stage === 'windup') {
      const k = clamp(this.t / 2.0, 0, 1);
      t.lean = -0.12 * k;
      t.jaw = 0.35 + k * 0.4;
      t.look.copy(this.a).lerp(this.b2, 0.5);
      w.mouthGlow = k * 1.2;
      w.glowTarget[w.B.head.idx] = k * 1.5;
      w.glowTarget[w.B.jaw.idx] = k * 1.5;
      w.glowTarget[w.B.neck.idx] = k;
      u.uFill.value = k;
      if (B.rng() < 0.6) {
        const m = w.mouthPos(_v);
        _v2.set((B.rng() - 0.5) * 14, (B.rng() - 0.5) * 10, (B.rng() - 0.5) * 14);
        g.fx.glow.spawn(g.time, m.x + _v2.x, m.y + _v2.y, m.z + _v2.z, -_v2.x * 1.6, -_v2.y * 1.6, -_v2.z * 1.6, 0.6, 0.6, 0.1, 0.8, 1, 0.55, 0.9, 3, 0.5, 0);
      }
      if (this.t > 2.0) { this.stage = 'fire'; this.t = 0; B.event('breathGo', this); }
    } else if (this.stage === 'fire') {
      const k = easeInOutCubic(clamp(this.t / this.dur, 0, 1));
      this.point.copy(this.a).lerp(this.b2, k);
      t.jaw = 0.9;
      t.lean = 0.05;
      t.look.copy(this.point);
      w.mouthGlow = 1.4;
      w.glowTarget[w.B.head.idx] = 1.6;
      w.glowTarget[w.B.jaw.idx] = 1.6;
      const m = w.mouthPos(_v);
      g.fx.setBeam(m, this.point, 1.6, Math.min(1, this.t * 6) * (1 - smoothstep(this.dur - 0.2, this.dur, this.t)), 0);
      u.uFill.value = k;
      // spores burst where it touches
      if (B.rng() < 0.9) g.fx.glowBurst(this.point, 2, { color: [0.75, 1, 0.5], speed: 5, size: 0.6, life: 0.8 });
      if (B.rng() < 0.5) g.fx.puff(this.point, 1, { color: [0.85, 0.9, 0.7], speed: 3, size: 1.4, life: 1.2 });
      // damage along the beam, unless a pillar shields the knight
      this.tick -= dt;
      const hero = g.hero;
      if (this.tick <= 0 && hero.alive() && hero.mode !== 'body') {
        hero.chest(_v2);
        const d = distToSeg(_v2, m, this.point);
        if (d < 2.3 && !g.world.blocked(m, _v2)) {
          _v3.copy(_v2).sub(this.point).setY(0).normalize();
          const r = hero.hurt(11, _v3.x, _v3.z, 1, 'breath');
          if (r === 'hit') this.tick = 0.4;
        }
      }
      if (this.t > this.dur) { this.stage = 'recover'; this.t = 0; g.fx.setBeam(m, this.point, 1, 0); g.fx.freeDecal(this.decal); }
    } else {
      t.jaw = 0;
      t.lean = 0;
      w.mouthGlow = Math.max(0, w.mouthGlow - dt * 2);
      if (this.t > 1.0) return true;
    }
    return false;
  }
}

class Shake {
  constructor(brain, ph, side = -1, lift = false) {
    this.b = brain;
    this.kind = 'shake';
    this.ph = ph;
    this.side = side >= 0 ? side : brain.g.hero.bodySide();
    this.lift = lift && ph !== 3;
    this.stage = this.lift ? 'lift' : 'tell';
    this.t = 0;
    this.rooted = true;
    this.restingHand = -1;
    this.liftPos = new THREE.Vector3();
    const h = brain.w.tgt.hands[Math.max(0, this.side)];
    this.base = new THREE.Vector3().copy(h.pos);
    brain.event('shakeTell', this);
  }

  update(dt) {
    const B = this.b, w = B.w, t = w.tgt, g = B.g;
    this.t += dt;
    const hero = g.hero;
    const side = this.side;
    const h = side >= 0 ? t.hands[side] : null;
    if (this.stage === 'lift') {
      // raise the arm with the knight on it: it wants a look at the pest
      const k = easeInOutCubic(clamp(this.t / 2.6, 0, 1));
      if (h) {
        const s = side === 0 ? 1 : -1;
        h.pos.set(lerp(this.base.x, s * 15, k), lerp(this.base.y, 17, k), lerp(this.base.z, -22, k));
        h.omega = 1.7;
        h.dir.set(-s * 0.4, 0.2, 1).normalize();
        h.curl = 0.8;
      }
      t.look.copy(hero.pos);
      if (this.t > 2.8) { this.stage = 'tell'; this.t = 0; B.event('shakeTell', this); }
      if (hero.mode !== 'body') { this.stage = 'down'; this.t = 0; }
    } else if (this.stage === 'tell') {
      // it tenses: a low growl, the cracks under the knight burn, a tremor
      t.shake = 0.03 + this.t * 0.03;
      const bi = hero.bodyBone();
      if (bi >= 0) w.glowTarget[bi] = 1.4;
      if (this.t > 0.95) { this.stage = 'shake'; this.t = 0; B.event('shakeGo', this); }
      if (hero.mode !== 'body') { this.stage = 'down'; this.t = 0; }
    } else if (this.stage === 'shake') {
      t.shake = 0.16;
      if (h) {
        const s = Math.sin(this.t * 19) * 2.2, c = Math.cos(this.t * 15) * 1.6;
        if (!this.anchorH) this.anchorH = h.pos.clone();
        h.pos.set(this.anchorH.x + s, this.anchorH.y + c, this.anchorH.z + s * 0.5);
        h.omega = 9;
      }
      const bi = hero.bodyBone();
      if (bi >= 0) w.glowTarget[bi] = 1.6;
      if (this.t > 1.7) { this.stage = 'down'; this.t = 0; this.anchorH = null; }
    } else {
      t.shake = 0;
      if (h) {
        h.omega = 2;
        if (this.ph === 1) {
          if (hero.mode === 'body' && hero.bodySide() === side) {
            // set the arm back down on the court and wait
            h.pos.copy(this.base);
          } else B.setGrip(side);
        } else if (this.ph === 2 && hero.mode !== 'body') B.setHandsDown(false);
        else if (this.ph === 2) h.pos.copy(this.base);
      }
      if (this.t > 1.4) return true;
    }
    return false;
  }
}

class Tilt {
  constructor(brain) {
    this.b = brain;
    this.kind = 'tilt';
    this.stage = 'tell';
    this.t = 0;
    this.rooted = true;
    this.restingHand = -1;
    const hero = brain.g.hero;
    const c = brain.g.world.center;
    _v.copy(hero.pos).applyMatrix4(c.inv);
    // tip the stone so the knight slides off the near edge
    this.dir = _v.x > 0 ? 1 : -1;
    this.pitch = (brain.rng() - 0.5) * 0.12;
    brain.event('tiltTell', this);
  }
  update(dt) {
    const B = this.b, t = B.w.tgt;
    this.t += dt;
    if (this.stage === 'tell') {
      B.holdTilt.set(Math.sin(this.t * 22) * 0.012, -this.dir * 0.05 * (this.t / 1.1));
      t.roll = this.dir * 0.08;
      t.shake = 0.03;
      const side = this.dir > 0 ? 1 : 0;
      B.w.glowTarget[B.w.B[side === 0 ? 'farm_L' : 'farm_R'].idx] = 1.4;
      if (this.t > 1.1) { this.stage = 'tip'; this.t = 0; B.event('tiltGo', this); }
    } else if (this.stage === 'tip') {
      B.holdTilt.set(this.pitch, -this.dir * 0.34);
      t.roll = this.dir * 0.16;
      if (this.t > 2.6) { this.stage = 'back'; this.t = 0; }
    } else {
      B.holdTilt.set(0, 0);
      t.roll = 0;
      if (this.t > 1.2) return true;
    }
    return false;
  }
}

class Lean {
  constructor(brain) {
    this.b = brain;
    this.kind = 'lean';
    this.stage = 'in';
    this.t = 0;
    this.rooted = true;
    this.restingHand = -1;
    this.hornsOpen = false;
    brain.event('leanTell', this);
  }
  update(dt) {
    const B = this.b, w = B.w, t = w.tgt, g = B.g;
    this.t += dt;
    if (this.stage === 'in') {
      // it bends close to study the knight: the horns come within reach
      t.lean = 0.42;
      t.look.copy(g.hero.pos);
      B.holdPos.set(0, 9, -13);
      this.hornsOpen = this.t > 1.2;
      w.glowTarget[w.B.head.idx] = 0.5;
      if (this.t > 5.6 || (g.hero.mode === 'body' && this.t > 1.5)) { this.stage = 'out'; this.t = 0; }
    } else {
      this.hornsOpen = false;
      t.lean = 0.05;
      B.holdPos.set(0, 12, -17);
      if (this.t > 1.5) return true;
    }
    return false;
  }
}

function distToSeg(p, a, b) {
  const ex = b.x - a.x, ey = b.y - a.y, ez = b.z - a.z;
  const l2 = ex * ex + ey * ey + ez * ez || 1;
  let t = ((p.x - a.x) * ex + (p.y - a.y) * ey + (p.z - a.z) * ez) / l2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(p.x - a.x - ex * t, p.y - a.y - ey * t, p.z - a.z - ez * t);
}
