// The camera sells the scale: it keeps the knight low in frame and looks up at the Warden, widens when
// a blow is coming, clings close on the body, and shakes with slow heavy trauma.
import * as THREE from 'three';
import { clamp, lerp, damp, dampAngle, wrapAngle, noise1, Spring3 } from '../core/math.js';

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _n = new THREE.Vector3();
const _t = new THREE.Vector3();
const _c = new THREE.Vector3();
const _best = new THREE.Vector3();
// on the body: where else the lens may go when stone blocks the wanted view.
// [turn round the surface normal, lift toward the normal]
const CANDS = [[0, 0], [0, 0.35], [0.6, 0], [-0.6, 0], [0.6, 0.35], [-0.6, 0.35], [1.2, 0.2], [-1.2, 0.2], [0, 0.7], [1.9, 0.3], [-1.9, 0.3], [0, 0.95]];

// how far a ray from p along d runs before it meets the Warden's stone
function clearLen(w, world, p, d, max) {
  for (let s = 1.0; s < max; s += 0.8) {
    const x = p.x + d.x * s, y = p.y + d.y * s, z = p.z + d.z * s;
    if (w.sdf(x, y, z) < 1.1) return s;
    if (s > 2.5 && world.solidAt(x, y, z, 1)) return s;
  }
  return max;
}

export class CamRig {
  constructor(camera) {
    this.camera = camera;
    this.yaw = Math.PI;
    this.pitch = -0.12;
    this.dist = 7;
    this.fov = 58;
    this.userT = 9;
    this.trauma = 0;
    this.slowTrauma = 0;
    this.time = 0;
    this.pos = new THREE.Vector3();
    this.target = new THREE.Vector3();
    this.posS = new Spring3(7, 1);
    this.tgtS = new Spring3(6, 1);
    this.interest = new THREE.Vector3();
    this.interestW = 0;
    this.cine = null;
    this.aspect = 16 / 9;
    this.snap = true;
    this.mode = 'ground';
    this.bodyBlend = 0;
  }

  shake(a, slow = false) {
    if (slow) this.slowTrauma = Math.min(1.2, this.slowTrauma + a);
    else this.trauma = Math.min(1, this.trauma + a);
  }

  // Cinematic shots: fn(t, pos, target) fills pos and target; returns fov.
  play(dur, fn) {
    this.cine = { t: 0, dur, fn };
  }

  update(dt, g) {
    this.time += dt;
    const inp = g.input, hero = g.hero;
    const portrait = this.aspect < 0.9;
    // look input
    if (Math.abs(inp.look.x) + Math.abs(inp.look.y) > 1e-5) {
      this.yaw -= inp.look.x;
      this.pitch = clamp(this.pitch - inp.look.y, -0.75, 0.6);
      this.userT = 0;
    } else this.userT += dt;
    this.trauma = Math.max(0, this.trauma - dt * 1.6);
    this.slowTrauma = Math.max(0, this.slowTrauma - dt * 0.7);

    // a staged shot (a store screenshot moment) holds only until the player moves or looks
    // (with the bot playing, it holds a moment and then hands over to the play camera)
    if (this.cine && this.cine.staged && (inp.botOn ? this.cine.t > 1.5 : this.userT === 0 || Math.abs(inp.move.x) + Math.abs(inp.move.y) > 0.05)) {
      this.posS.get(this.pos);
      this.yaw = Math.atan2(this.tgtS.x - this.pos.x, this.tgtS.z - this.pos.z);
      this.cine = null;
    }
    if (this.cine) {
      const c = this.cine;
      c.t += dt;
      const fov = c.fn(Math.min(1, c.t / c.dur), _v, _v2, c.t);
      this.posS.update(_v, dt);
      this.tgtS.update(_v2, dt);
      if (c.t < dt * 1.5 || c.snap) { this.posS.set(_v); this.tgtS.set(_v2); }
      this.fov = damp(this.fov, fov || 55, 3, dt);
      if (c.t >= c.dur) {
        this.cine = null;
        // hand back control looking the way the shot ended
        this.posS.get(this.pos);
        this.tgtS.get(this.target);
        this.yaw = Math.atan2(this.target.x - this.pos.x, this.target.z - this.pos.z);
      }
      this.apply();
      return;
    }

    const onBody = hero.mode === 'body';
    this.bodyBlend = damp(this.bodyBlend, onBody ? 1 : 0, 3, dt);
    const pivot = _t.copy(hero.pos);
    pivot.y += onBody ? 0.9 : 1.55;
    if (hero.mode === 'body') pivot.addScaledVector(hero.bodyN, 0.5);

    // what deserves the frame: the Warden's head, or the blow it is preparing
    const w = g.warden;
    const boss = g.brain.phase >= 1 && g.brain.phase <= 4;
    let iw = 0;
    if (boss) {
      if (g.focus && g.focus.w > 0) { this.interest.lerp(g.focus.p, 1 - Math.exp(-dt * 3)); iw = g.focus.w; }
      else { w.headPos(_v); this.interest.lerp(_v, 1 - Math.exp(-dt * 2)); iw = 0.55; }
    } else if (g.pathHint) {
      this.interest.lerp(g.pathHint, 1 - Math.exp(-dt * 2));
      iw = 0.25;
    }
    this.interestW = damp(this.interestW, iw, 2, dt);

    let dist, fov, wantYaw, wantPitch;
    if (onBody) {
      // out from the stone, back from where the knight is heading, and up: the slope of the body runs
      // away toward the seal and the drop to the clouds shows beside it
      const n = hero.bodyN;
      const seal = g.currentSeal();
      const f = _v2;
      if (seal) f.copy(seal.pos).sub(hero.pos);
      else f.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
      f.addScaledVector(n, -f.dot(n));
      if (f.lengthSq() < 1e-4) f.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
      f.normalize();
      const D = _v.copy(n).multiplyScalar(1.0).addScaledVector(f, -0.75);
      D.y += 0.55;
      D.normalize();
      wantYaw = Math.atan2(-D.x, -D.z);
      wantPitch = clamp(Math.asin(clamp(-D.y, -1, 1)), -0.95, 0.35);
      dist = portrait ? 11.5 : 10.5;
      fov = portrait ? 78 : 64;
    } else {
      const toI = _v.copy(this.interest).sub(pivot);
      const flat = Math.hypot(toI.x, toI.z);
      wantYaw = Math.atan2(toI.x, toI.z) + (boss ? 0.16 : 0);
      // look up toward the giant, but never so far the knight leaves the frame
      wantPitch = clamp(Math.atan2(toI.y, Math.max(flat, 1)) * 0.55 - 0.05, -0.35, 0.42);
      dist = boss ? 9.5 + (g.focus ? g.focus.w * 2.5 : 0) : 7.2;
      fov = boss ? 62 + this.interestW * 6 : 56;
      if (portrait) { dist *= 1.35; fov += 16; }
    }
    // the camera steers itself unless the player has just moved it
    const auto = clamp((this.userT - 1.2) / 1.5, 0, 1) * (onBody ? 1.1 : this.interestW > 0.05 ? 0.8 : 0.4);
    if (auto > 0) {
      this.yaw = dampAngle(this.yaw, wantYaw, 1.6 * auto, dt);
      this.pitch = damp(this.pitch, wantPitch, 1.4 * auto, dt);
    }
    // when moving, ease the camera behind the direction of travel
    if (!onBody && hero.speed > 2 && this.userT > 0.6 && this.interestW < 0.2) {
      this.yaw = dampAngle(this.yaw, hero.yaw, 0.6, dt);
    }
    this.dist = damp(this.dist, dist, 2, dt);
    this.fov = damp(this.fov, fov, 2, dt);
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const dir = _n.set(Math.sin(this.yaw) * cp, sp, Math.cos(this.yaw) * cp);
    const camPos = _v.copy(pivot).addScaledVector(dir, -this.dist);
    let tgt;
    if (onBody) {
      // never with stone between the lens and the knight: if the wanted view is blocked, swing round
      // the surface or lift off it until the line is clear, and let the steering follow
      const n = hero.bodyN;
      let bestScore = -1e9, bestL = 0, bestI = 0;
      for (let i = 0; i < CANDS.length; i++) {
        const ang = CANDS[i][0], lift = CANDS[i][1];
        _c.copy(dir).negate();
        if (ang) _c.applyAxisAngle(n, ang);
        if (lift) _c.lerp(n, lift).normalize();
        const L = clearLen(w, g.world, pivot, _c, this.dist);
        const score = L - Math.abs(ang) * 1.6 - lift * 3.5;
        if (score > bestScore) { bestScore = score; bestL = L; bestI = i; _best.copy(_c); }
        if (i === 0 && L >= this.dist) break;
      }
      // never inside the stone: come in close when nothing better is clear (the cut window shows him)
      camPos.copy(pivot).addScaledVector(_best, bestL >= 6.6 ? bestL - 0.6 : Math.max(2.4, bestL - 0.6));
      if (bestI > 0) {
        this.yaw = dampAngle(this.yaw, Math.atan2(-_best.x, -_best.z), 2.5, dt);
        this.pitch = damp(this.pitch, clamp(Math.asin(clamp(-_best.y, -1, 1)), -1.2, 1.2), 2.5, dt);
      }
      tgt = _v2.copy(pivot).addScaledVector(_best, -4);
      tgt.y -= 0.4;
    } else {
      camPos.y += 0.6;
      // keep out of the Warden's body
      const sd = w.sdf(camPos.x, camPos.y, camPos.z);
      if (sd < 2.5) {
        w.normalAt(camPos, _v2);
        camPos.addScaledVector(_v2, 2.5 - sd);
      }
      // and above the stone the knight stands on
      if (camPos.y < hero.pos.y + 0.5) camPos.y = hero.pos.y + 0.5;
      // never inside another island: come in along the line until the lens is in open air
      _c.copy(camPos).sub(pivot);
      const L = _c.length();
      _c.multiplyScalar(1 / Math.max(L, 1e-4));
      for (let s = 2.0; s < L; s += 0.9) {
        if (g.world.solidAt(pivot.x + _c.x * s, pivot.y + _c.y * s, pivot.z + _c.z * s, 0.6)) {
          camPos.copy(pivot).addScaledVector(_c, Math.max(2.0, s - 0.8));
          camPos.y += 0.6;
          break;
        }
      }
      tgt = _v2.copy(pivot).addScaledVector(dir, 4);
    }
    // tilt the frame toward the interest so the knight sits low and the giant fills the top
    if (!onBody && this.interestW > 0) {
      tgt.y += this.interestW * (portrait ? 3.4 : 2.2);
    }
    if (this.snap) { this.posS.set(camPos); this.tgtS.set(tgt); this.snap = false; }
    this.posS.omega = onBody ? 5 : 8;
    this.posS.update(camPos, dt);
    this.tgtS.update(tgt, dt);
    this.apply();
  }

  apply() {
    const cam = this.camera;
    this.posS.get(this.pos);
    this.tgtS.get(this.target);
    cam.position.copy(this.pos);
    // trauma: quick jitter for hits, slow heavy sway for giant footfalls
    const t = this.time;
    const q = this.trauma * this.trauma, s = this.slowTrauma * this.slowTrauma;
    _v.copy(this.target);
    _v.x += (noise1(t * 22) * 0.35 * q + noise1(t * 3.1 + 10) * 1.1 * s);
    _v.y += (noise1(t * 25 + 5) * 0.35 * q + noise1(t * 2.7 + 20) * 1.3 * s);
    _v.z += noise1(t * 19 + 9) * 0.3 * q;
    cam.position.y += noise1(t * 2.3 + 40) * 0.5 * s;
    cam.lookAt(_v);
    cam.rotateZ(noise1(t * 4 + 70) * 0.03 * s + noise1(t * 30) * 0.01 * q);
    if (Math.abs(cam.fov - this.fov) > 0.01) {
      cam.fov = this.fov;
      cam.updateProjectionMatrix();
    }
  }
}
