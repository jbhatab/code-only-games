// The knight: weighty movement, light and heavy strikes, a timed roll, stamina, the lantern hook,
// and clinging to the Warden's moving body.
import * as THREE from 'three';
import { clamp, lerp, damp, dampAngle, wrapAngle, easeOutCubic, easeInOutSine } from '../core/math.js';

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _n = new THREE.Vector3();
const _up = new THREE.Vector3();
const _rt = new THREE.Vector3();
const _g = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

export const RUN = 6.3;
// Stick axes on a climbing surface with normal n: right is the camera's right laid on the surface,
// up is the camera's forward laid on it, with a lean toward the sky so facing a wall climbs it.
const _fh = new THREE.Vector3();
export function bodyAxes(camYaw, n, outR, outU) {
  _fh.set(Math.sin(camYaw), 0, Math.cos(camYaw));
  outU.copy(_fh).addScaledVector(n, -_fh.dot(n));
  outU.x += (0 - n.x * n.y) * 0.45;
  outU.y += (1 - n.y * n.y) * 0.45;
  outU.z += (0 - n.z * n.y) * 0.45;
  if (outU.lengthSq() < 1e-5) outU.set(0, 0, 1).addScaledVector(n, -n.z);
  outU.normalize();
  outR.set(-Math.cos(camYaw), 0, Math.sin(camYaw));
  outR.addScaledVector(n, -outR.dot(n));
  if (outR.lengthSq() < 0.04) outR.crossVectors(outU, n);
  outR.normalize();
  return outR;
}

const ACCEL = 30;
const DECEL = 36;
const GRAV = 27;

// timings for the three light strikes and the heavy
const LIGHT = [
  { dur: 0.44, hit: 0.13, lunge: 1.0, dmg: 1, chain: 0.24 },
  { dur: 0.44, hit: 0.13, lunge: 1.0, dmg: 1, chain: 0.24 },
  { dur: 0.62, hit: 0.21, lunge: 2.2, dmg: 1.6, chain: 99 },
];
const HEAVY = { wind: 0.46, charge: 0.75, swing: 0.16, rec: 0.48, lunge: 2.0, dmg: 3 };
const DODGE = { dur: 0.52, speed: 12.5, i0: 0.02, i1: 0.38, perfect: 0.22 };

export class Hero {
  constructor(game) {
    this.g = game;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.slide = new THREE.Vector3();
    this.yaw = Math.PI;
    this.plat = null;
    this.mode = 'ground';
    this.act = null;
    this.bodyBi = -1;
    this.bodyLocal = new THREE.Vector3();
    this.bodyN = new THREE.Vector3(0, 1, 0);
    this.bodyUp = new THREE.Vector3(0, 1, 0);
    this.stance = 'walk';
    this.grap = { a: null, t: 0, phase: '', start: new THREE.Vector3(), end: new THREE.Vector3(), dur: 0, tip: new THREE.Vector3() };
    this.hop = { plat: null, from: new THREE.Vector3(), local: new THREE.Vector3(), t: 0, dur: 0, h: 0 };
    this.lastSafe = { plat: null, local: new THREE.Vector3() };
    this.hookTarget = null;
    this.moveAmt = 0;
    this.reset(null, new THREE.Vector3(), Math.PI);
  }

  reset(plat, local, yaw) {
    this.hp = this.maxHp = 100;
    this.st = this.stMax = 100;
    this.stDelay = 0;
    this.iframe = 0;
    this.invuln = 0;
    this.act = null;
    this.combo = 0;
    this.queued = null;
    this.queuedT = 0;
    this.mode = 'ground';
    this.vel.set(0, 0, 0);
    this.slide.set(0, 0, 0);
    this.yaw = yaw;
    this.airT = 0;
    this.deadT = 0;
    this.respawnT = 0;
    this.safeT = 0;
    this.bodyBi = -1;
    this.stepPhase = 0;
    this.speed = 0;
    this.landT = 0;
    this.hurtT = 0;
    this.perfectT = 0;
    this.stats = { perfect: 0, hits: 0, falls: 0, strikes: 0 };
    this.plat = plat;
    if (plat) {
      this.pos.copy(local).applyMatrix4(plat.matrix);
      this.lastSafe.plat = plat;
      this.lastSafe.local.copy(local);
    }
  }

  // ---------------------------------------------------------------------------------------------
  alive() { return this.mode !== 'dead'; }
  grounded() { return this.mode === 'ground'; }
  chest(out) {
    if (this.mode === 'body') return out.copy(this.pos).addScaledVector(this.bodyN, 0.4).addScaledVector(this.bodyUp, 0.6);
    return out.set(this.pos.x, this.pos.y + 1.1, this.pos.z);
  }
  groundY() {
    if (this.plat) return this.pos.y;
    return this.pos.y;
  }
  bodyBone() { return this.mode === 'body' ? this.bodyBi : -1; }
  bodySide() {
    if (this.mode !== 'body') return -1;
    const n = this.g.warden.bones[this.bodyBi].name;
    if (n.endsWith('_L')) return 0;
    if (n.endsWith('_R')) return 1;
    return -1;
  }
  facing(out) { return out.set(Math.sin(this.yaw), 0, Math.cos(this.yaw)); }

  spend(n) {
    this.st = Math.max(0, this.st - n);
    this.stDelay = this.st <= 0 ? 1.1 : 0.55;
  }

  // ---------------------------------------------------------------------------------------------
  hurt(dmg, dx, dz, power, src) {
    if (this.mode === 'dead' || this.g.state !== 'play') return 'immune';
    if (this.mode === 'grapple' || this.mode === 'respawn') return 'immune';
    if (this.iframe > 0) {
      if (this.act && this.act.name === 'dodge' && this.act.t < DODGE.perfect + 0.03 && this.perfectT <= 0) {
        this.perfectT = 0.5;
        this.stats.perfect++;
        this.st = Math.min(this.stMax, this.st + 35);
        this.g.onPerfectDodge(src);
        return 'perfect';
      }
      return 'dodge';
    }
    if (this.invuln > 0) return 'immune';
    this.hp -= dmg;
    this.stats.hits++;
    this.hurtT = 0.35;
    this.g.onHeroHurt(dmg, power, src);
    if (this.hp <= 0) {
      this.hp = 0;
      this.die();
      return 'hit';
    }
    const l = Math.hypot(dx, dz) || 1;
    dx /= l; dz /= l;
    if (this.mode === 'body') {
      this.invuln = 0.6;
      return 'hit';
    }
    if (power >= 2) {
      this.act = { name: 'down', t: 0, dur: 1.15 };
      this.vel.set(dx * 8.5, 6.5, dz * 8.5);
      this.mode = 'air';
      this.airT = 0;
      this.knocked = true;
      this.invuln = 1.2;
      this.yaw = Math.atan2(-dx, -dz);
    } else {
      this.act = { name: 'stagger', t: 0, dur: 0.38 };
      this.vel.set(dx * 5, 0, dz * 5);
      this.invuln = 0.45;
    }
    return 'hit';
  }

  die() {
    this.mode = 'dead';
    this.act = null;
    this.deadT = 0;
    this.vel.set(0, 0, 0);
    this.g.onHeroDeath();
  }

  // Thrown or slipped off the Warden (or knocked loose by a breaking seal).
  throwOff(strength = 1) {
    if (this.mode !== 'body') return;
    const n = this.bodyN;
    this.mode = 'air';
    this.airT = 0;
    this.act = { name: 'tumble', t: 0, dur: 0.8 };
    this.vel.set(n.x * 6 * strength + 0.0, 5 + 3 * strength, n.z * 6 * strength);
    this.pos.addScaledVector(n, 0.8);
    this.bodyBi = -1;
    this.g.onHeroFallOff();
  }

  // Put the knight on a platform at a local point (used by cinematics and respawn).
  placeOn(plat, local) {
    this.plat = plat;
    this.mode = 'ground';
    this.pos.copy(local).applyMatrix4(plat.matrix);
    this.vel.set(0, 0, 0);
    this.slide.set(0, 0, 0);
    this.act = null;
    this.bodyBi = -1;
    this.lastSafe.plat = plat;
    this.lastSafe.local.copy(local);
  }

  // ---------------------------------------------------------------------------------------------
  update(dt) {
    const g = this.g, inp = g.input;
    this.iframe = Math.max(0, this.iframe - dt);
    this.invuln = Math.max(0, this.invuln - dt);
    this.hurtT = Math.max(0, this.hurtT - dt);
    this.perfectT = Math.max(0, this.perfectT - dt);
    this.landT = Math.max(0, this.landT - dt);
    if (this.queuedT > 0) { this.queuedT -= dt; if (this.queuedT <= 0) this.queued = null; }
    // buffer presses so a strike pressed a moment early still lands
    if (inp.pressed.strike) { this.queued = 'light'; this.queuedT = 0.3; }
    if (inp.pressed.heavy) { this.queued = 'heavy'; this.queuedT = 0.3; }
    if (inp.pressed.roll) { this.queued = 'roll'; this.queuedT = 0.25; }

    if (this.mode === 'dead') { this.deadT += dt; this.vel.multiplyScalar(0.9); return; }
    if (this.mode === 'respawn') { this.updateRespawn(dt); return; }
    if (this.mode === 'cine') {
      this.vel.set(0, 0, 0);
      if (this.plat && this.plat.alive) g.world.carry(this.pos, this.plat);
      return;
    }

    // stamina
    if (this.stDelay > 0) this.stDelay -= dt;
    else if (this.mode !== 'body') this.st = Math.min(this.stMax, this.st + 34 * dt);

    this.chooseHook();
    if (this.mode !== 'body' && this.mode !== 'grapple' && inp.pressed.hook) this.tryHook();
    else if (inp.hookTarget >= 0 && this.mode !== 'body' && this.mode !== 'grapple') this.tryHook(inp.hookTarget);
    inp.hookTarget = -1;

    switch (this.mode) {
      case 'ground': this.updateGround(dt); break;
      case 'air': this.updateAir(dt); break;
      case 'hop': this.updateHop(dt); break;
      case 'grapple': this.updateGrapple(dt); break;
      case 'body': this.updateBody(dt); break;
    }
    if (this.act) {
      this.act.t += dt;
      if (this.act.t >= this.act.dur && this.act.name !== 'heavy' && this.act.name !== 'bigstab') this.act = null;
    }
  }

  wishDir(out) {
    const inp = this.g.input, yaw = this.g.cam.yaw;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const rx = -Math.cos(yaw), rz = Math.sin(yaw);
    out.set(fx * inp.move.y + rx * inp.move.x, 0, fz * inp.move.y + rz * inp.move.x);
    return out;
  }

  // ---------------------------------------------------------------------------------------------
  updateGround(dt) {
    const g = this.g, w = g.world;
    if (this.plat && this.plat.alive) w.carry(this.pos, this.plat);
    else if (this.plat && !this.plat.alive) { this.fall(); return; }
    const wish = this.wishDir(_v);
    const wl = Math.min(1, wish.length());
    this.moveAmt = wl;
    // actions
    this.startActions(wish, wl);
    const a = this.act;
    let control = 1, speedCap = RUN;
    if (a) {
      if (a.name === 'dodge') control = 0;
      else if (a.name === 'light' || a.name === 'heavy') control = 0;
      else if (a.name === 'stagger' || a.name === 'down' || a.name === 'getup') control = 0;
      else if (a.name === 'land') speedCap = RUN * 0.4;
    }
    if (a && a.name === 'dodge') {
      const k = 1 - a.t / a.dur;
      const sp = DODGE.speed * Math.pow(Math.max(0, k), 1.4);
      this.vel.set(Math.sin(a.yaw) * sp, 0, Math.cos(a.yaw) * sp);
      this.iframe = a.t > DODGE.i0 && a.t < DODGE.i1 ? 0.02 : this.iframe;
    } else if (a && (a.name === 'light' || (a.name === 'heavy' && a.phase === 'swing'))) {
      const L = a.name === 'light' ? LIGHT[a.combo].lunge : HEAVY.lunge;
      const t0 = a.name === 'light' ? a.t : a.st;
      const sp = t0 < 0.2 ? (L / 0.2) * (1 - t0 / 0.2) * 2 : 0;
      this.vel.set(Math.sin(this.yaw) * sp, 0, Math.cos(this.yaw) * sp);
    } else if (control > 0) {
      const tx = wish.x * speedCap, tz = wish.z * speedCap;
      const k = wl > 0.05 ? ACCEL : DECEL;
      const dvx = tx - this.vel.x, dvz = tz - this.vel.z;
      const dl = Math.hypot(dvx, dvz), mx = k * dt;
      if (dl > mx) { this.vel.x += (dvx / dl) * mx; this.vel.z += (dvz / dl) * mx; }
      else { this.vel.x = tx; this.vel.z = tz; }
      if (wl > 0.08) {
        const target = Math.atan2(wish.x, wish.z);
        // a heavy body turns slower at speed
        const sp = Math.hypot(this.vel.x, this.vel.z);
        this.yaw = dampAngle(this.yaw, target, lerp(16, 8.5, sp / RUN), dt);
      }
    } else {
      this.vel.x = damp(this.vel.x, 0, 8, dt);
      this.vel.z = damp(this.vel.z, 0, 8, dt);
    }
    this.vel.y = 0;
    // slope: tilted stones slide you downhill
    if (this.plat && this.plat.up.y < 0.995) {
      const u = this.plat.up;
      const s = Math.sqrt(1 - u.y * u.y);
      this.slide.x += u.x / s * s * 13 * dt;
      this.slide.z += u.z / s * s * 13 * dt;
    }
    this.slide.multiplyScalar(Math.exp(-dt * 1.6));
    this.speed = Math.hypot(this.vel.x, this.vel.z);
    // move
    const nx = this.pos.x + (this.vel.x + this.slide.x) * dt, nz = this.pos.z + (this.vel.z + this.slide.z) * dt;
    _v2.set(nx, this.pos.y, nz);
    w.pushOut(_v2, 0.42);
    const touched = g.warden.pushOut(_v2, 0.45);
    if (touched >= 0 && wl > 0.3 && this.tryMount(touched, _v2, wish)) return;
    const p2 = w.groundAt(_v2, 0.8, 0.95, _v3);
    if (p2) {
      this.pos.set(_v2.x, _v3.y, _v2.z);
      this.plat = p2;
    } else {
      // off an edge: hop across short gaps, stop at ledges while walking, fall when flung
      const flung = (a && (a.name === 'dodge' || a.name === 'stagger' || a.name === 'down')) || this.slide.lengthSq() > 4;
      if (!flung && wl > 0.3 && this.tryHop(wish)) return;
      const stop = !flung || (this.plat && this.plat.edgeStop);
      if (stop) {
        // slide along the edge
        _v2.set(nx, this.pos.y, this.pos.z);
        let p3 = w.groundAt(_v2, 0.8, 0.95, _v3);
        if (!p3) { _v2.set(this.pos.x, this.pos.y, nz); p3 = w.groundAt(_v2, 0.8, 0.95, _v3); }
        if (p3) { this.pos.set(_v2.x, _v3.y, _v2.z); this.plat = p3; }
        this.slide.set(0, 0, 0);
        if (a && a.name === 'dodge') this.vel.set(0, 0, 0);
      } else {
        this.pos.x = nx;
        this.pos.z = nz;
        this.vel.x += this.slide.x;
        this.vel.z += this.slide.z;
        this.slide.set(0, 0, 0);
        this.fall();
        return;
      }
    }
    // footsteps
    if (this.speed > 0.6) {
      const before = this.stepPhase;
      this.stepPhase += (this.speed * dt) / 1.45;
      if (Math.floor(before * 2) !== Math.floor(this.stepPhase * 2)) g.onFootstep(this.pos, this.speed);
    }
    // remember a safe place to come back to
    this.safeT -= dt;
    if (this.safeT <= 0 && this.plat && this.plat.safe && !a) {
      this.safeT = 0.4;
      if (w.edgeDistance(this.plat, this.pos) > 1.8) {
        this.lastSafe.plat = this.plat;
        this.lastSafe.local.copy(this.pos).applyMatrix4(this.plat.inv);
      }
    }
    this.updateAttacks(dt);
  }

  startActions(wish, wl) {
    const a = this.act;
    const q = this.queued;
    if (!q) return;
    const free = !a || a.name === 'land';
    if (q === 'roll') {
      const canCancel = free || (a.name === 'light' && a.t > LIGHT[a.combo].hit + 0.06) || (a.name === 'heavy' && a.phase !== 'swing')
        || (a.name === 'stagger' && a.t > 0.2);
      if (canCancel && this.st >= 1) {
        const yaw = wl > 0.1 ? Math.atan2(wish.x, wish.z) : this.yaw + Math.PI;
        this.act = { name: 'dodge', t: 0, dur: DODGE.dur, yaw };
        if (wl > 0.1) this.yaw = yaw;
        this.spend(18);
        this.queued = null;
        this.g.onDodge(this.pos);
      }
      return;
    }
    if (q === 'light') {
      const chain = a && a.name === 'light' && a.t > LIGHT[a.combo].chain && a.combo < 2;
      if ((free || chain) && this.st >= 1) {
        const c = chain ? a.combo + 1 : 0;
        this.faceAssist(wish, wl);
        this.act = { name: 'light', t: 0, dur: LIGHT[c].dur, combo: c, struck: false };
        this.spend(8);
        this.queued = null;
        this.g.onSwing('light', c);
      }
      return;
    }
    if (q === 'heavy' && free && this.st >= 1) {
      this.faceAssist(wish, wl);
      this.act = { name: 'heavy', t: 0, dur: 99, phase: 'wind', charge: 0, st: 0, struck: false };
      this.spend(20);
      this.queued = null;
      this.g.onSwing('heavyWind', 0);
    }
  }

  // turn toward the stick, or the nearest foe in front if the stick is idle
  faceAssist(wish, wl) {
    let yaw = wl > 0.2 ? Math.atan2(wish.x, wish.z) : this.yaw;
    const f = this.g.foes.nearest(this.pos, 4.5, yaw, 1.4);
    if (f) yaw = Math.atan2(f.pos.x - this.pos.x, f.pos.z - this.pos.z);
    this.yaw = yaw;
  }

  updateAttacks(dt) {
    const a = this.act;
    if (!a) return;
    const g = this.g;
    if (a.name === 'light') {
      const L = LIGHT[a.combo];
      if (!a.struck && a.t >= L.hit) {
        a.struck = true;
        this.stats.strikes++;
        g.heroStrike('light', L.dmg, 2.6, 1.9);
      }
    } else if (a.name === 'heavy') {
      const held = g.input.held.heavy;
      if (a.phase === 'wind') {
        if (a.t >= HEAVY.wind) {
          if (held && a.t < HEAVY.wind + HEAVY.charge && this.st > 0) {
            a.charge = clamp((a.t - HEAVY.wind) / HEAVY.charge, 0, 1);
            this.st = Math.max(0, this.st - 10 * dt);
          } else {
            a.phase = 'swing';
            a.st = 0;
            g.onSwing('heavy', a.charge);
          }
        }
      } else if (a.phase === 'swing') {
        a.st += dt;
        if (!a.struck && a.st >= HEAVY.swing) {
          a.struck = true;
          this.stats.strikes++;
          g.heroStrike('heavy', HEAVY.dmg + a.charge * 1.6, 3.2, 2.5, a.charge);
        }
        if (a.st >= HEAVY.swing + HEAVY.rec) this.act = null;
      }
    }
  }

  tryHop(wish) {
    const w = this.g.world;
    const l = Math.hypot(wish.x, wish.z) || 1;
    for (const d of [2.4, 3.2, 4.0]) {
      _v3.set(this.pos.x + (wish.x / l) * d, this.pos.y + 1.5, this.pos.z + (wish.z / l) * d);
      const p = w.groundAt(_v3, 0.3, 5.5, _g);
      if (p && p !== this.plat) {
        const h = this.hop;
        h.plat = p;
        h.from.copy(this.pos);
        h.local.copy(_g).applyMatrix4(p.inv);
        h.t = 0;
        h.dur = 0.42 + d * 0.03;
        h.h = 1.0 + Math.max(0, _g.y - this.pos.y) * 0.7;
        this.mode = 'hop';
        this.yaw = Math.atan2(wish.x, wish.z);
        this.g.onHop();
        return true;
      }
    }
    return false;
  }

  updateHop(dt) {
    const h = this.hop;
    h.t += dt / h.dur;
    const k = Math.min(1, h.t);
    _v.copy(h.local).applyMatrix4(h.plat.matrix);
    this.pos.lerpVectors(h.from, _v, easeInOutSine(k));
    this.pos.y += h.h * 4 * k * (1 - k);
    if (k >= 1) {
      this.mode = 'ground';
      this.plat = h.plat;
      this.pos.copy(_v);
      this.vel.multiplyScalar(0.6);
      this.landT = 0.12;
      this.g.onLand(this.pos, 0.4);
    }
  }

  fall() {
    this.mode = 'air';
    this.airT = 0;
    this.plat = null;
  }

  updateAir(dt) {
    const g = this.g;
    this.airT += dt;
    this.vel.y -= GRAV * dt;
    // a little steering in the air
    const wish = this.wishDir(_v);
    this.vel.x += wish.x * 6 * dt;
    this.vel.z += wish.z * 6 * dt;
    this.pos.addScaledVector(this.vel, dt);
    if (this.act && (this.act.name === 'down' || this.act.name === 'tumble')) this.act.t = Math.min(this.act.t, 0.2);
    if (this.vel.y <= 0) {
      const p = g.world.groundAt(this.pos, 0.35, -this.vel.y * dt + 0.35, _v3);
      if (p) {
        this.pos.y = _v3.y;
        this.plat = p;
        this.mode = 'ground';
        const hard = this.airT > 0.6 || this.knocked;
        this.vel.y = 0;
        this.vel.x *= 0.3;
        this.vel.z *= 0.3;
        if (this.act && this.act.name === 'down') this.act = { name: 'down', t: 0.3, dur: 1.0 };
        else if (this.act && this.act.name === 'tumble') this.act = { name: 'land', t: 0, dur: 0.35 };
        else if (hard) this.act = { name: 'land', t: 0, dur: 0.25 };
        this.knocked = false;
        g.onLand(this.pos, hard ? 1 : 0.5);
        return;
      }
      // landing on the Warden's back or head when dropping onto it
      if (this.airT > 0.25) {
        const d = g.warden.sdf(this.pos.x, this.pos.y, this.pos.z);
        if (d < 0.6) {
          g.warden.normalAt(this.pos, _n);
          if (_n.y > 0.45) { this.attach(g.warden.nearest, this.pos); return; }
        }
      }
    }
    if (this.pos.y < g.voidY || this.airT > 4) this.startRespawn();
  }

  // ---------------------------------------------------------------------------------------------
  chooseHook() {
    const g = this.g;
    let best = null, bs = Infinity;
    if (this.mode === 'body' || this.mode === 'grapple' || this.mode === 'dead') { this.hookTarget = null; return; }
    const cy = g.cam.yaw;
    const fx = Math.sin(cy), fz = Math.cos(cy);
    const hx = Math.sin(this.yaw), hz = Math.cos(this.yaw);
    for (const a of g.hookables()) {
      const dx = a.pos.x - this.pos.x, dy = a.pos.y - (this.pos.y + 1), dz = a.pos.z - this.pos.z;
      const d = Math.hypot(dx, dy, dz);
      if (d < 3 || d > 32) continue;
      const hl = Math.hypot(dx, dz) || 1;
      const ac = (dx * fx + dz * fz) / hl, ah = (dx * hx + dz * hz) / hl;
      const al = Math.max(ac, ah);
      if (al < 0.35 && d > 9) continue;
      const s = d * (1.6 - al);
      if (s < bs) { bs = s; best = a; }
    }
    this.hookTarget = best;
  }

  tryHook(id = -1) {
    let a = this.hookTarget;
    if (id >= 0) {
      a = this.g.hookables().find((x) => x.uid === id) || a;
    }
    if (!a || this.st < 1) return false;
    if (this.act && (this.act.name === 'down' || this.act.name === 'stagger')) return false;
    const gp = this.grap;
    gp.a = a;
    gp.t = 0;
    gp.phase = 'throw';
    gp.start.copy(this.pos);
    this.mode = 'grapple';
    this.act = null;
    this.plat = null;
    this.spend(10);
    this.yaw = Math.atan2(a.pos.x - this.pos.x, a.pos.z - this.pos.z);
    this.g.onHookThrow(a);
    return true;
  }

  grappleEnd(out) {
    const a = this.grap.a;
    if (a.kind === 'plat') return out.copy(a.landPos);
    return out.copy(a.pos).addScaledVector(a.normal, 0.1);
  }

  updateGrapple(dt) {
    const gp = this.grap, g = this.g;
    gp.t += dt;
    const a = gp.a;
    if (!a || (a.kind === 'body' && !a.active && gp.phase === 'throw')) { this.fall(); return; }
    if (gp.phase === 'throw') {
      const k = Math.min(1, gp.t / 0.2);
      this.chest(_v);
      gp.tip.lerpVectors(_v, a.pos, k);
      this.vel.set(0, 0, 0);
      if (k >= 1) {
        gp.phase = 'pull';
        gp.t = 0;
        gp.start.copy(this.pos);
        const d = gp.start.distanceTo(this.grappleEnd(_v));
        gp.dur = 0.22 + d / 27;
        g.onHookPull(a);
      }
    } else {
      const k = Math.min(1, gp.t / gp.dur);
      const s = k * k * (3 - 2 * k);
      this.grappleEnd(_v);
      const prev = _v2.copy(this.pos);
      this.pos.lerpVectors(gp.start, _v, s);
      this.pos.y += Math.sin(Math.PI * s) * Math.min(4, gp.start.distanceTo(_v) * 0.15);
      this.vel.subVectors(this.pos, prev).divideScalar(Math.max(dt, 1e-4));
      gp.tip.copy(a.pos);
      if (k >= 1) {
        if (a.kind === 'plat') {
          this.pos.copy(a.landPos);
          this.plat = a.plat;
          this.mode = 'ground';
          this.vel.set(0, 0, 0);
          this.act = { name: 'land', t: 0, dur: 0.3 };
          g.onLand(this.pos, 0.8);
        } else {
          this.attach(a.bone.idx, this.pos);
        }
      }
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Clinging to the Warden.
  tryMount(bi, p, wish) {
    const w = this.g.warden;
    if (!w.bones[bi].climb) return false;
    const side = w.bones[bi].name.endsWith('_L') ? 0 : w.bones[bi].name.endsWith('_R') ? 1 : -1;
    if (side >= 0 && !this.g.brain.handResting(side) && this.g.brain.phase !== 3) return false;
    if (this.act && this.act.name !== 'land') return false;
    // step up onto the part in front
    _v.copy(p);
    _v.y += 0.9;
    _v.addScaledVector(wish, 0.6);
    this.attach(bi, _v);
    return this.mode === 'body';
  }

  attach(bi, p) {
    const w = this.g.warden;
    _v.copy(p);
    w.project(_v, _n);
    w.sdf(_v.x, _v.y, _v.z);
    const b = w.nearest >= 0 ? w.nearest : bi;
    this.mode = 'body';
    this.plat = null;
    this.bodyBi = b;
    this.pos.copy(_v);
    this.bodyN.copy(_n);
    w.toLocal(b, this.pos, this.bodyLocal);
    this.vel.set(0, 0, 0);
    this.act = { name: 'grab', t: 0, dur: 0.3 };
    this.knocked = false;
    this.g.onGrab(this.pos);
  }

  updateBody(dt) {
    const g = this.g, w = g.warden, inp = g.input;
    // ride the bone
    const prev = _v3.copy(this.pos);
    w.toWorld(this.bodyBi, this.bodyLocal, this.pos);
    const bodyVel = _g.subVectors(this.pos, prev).divideScalar(Math.max(dt, 1e-4));
    w.normalAt(this.pos, _n);
    this.bodyN.copy(_n);
    this.stance = _n.y > 0.5 ? 'walk' : 'cling';
    // up along the surface
    _up.copy(UP).addScaledVector(_n, -_n.y);
    if (_up.lengthSq() < 1e-4) _up.set(Math.sin(g.cam.yaw), 0, Math.cos(g.cam.yaw));
    _up.normalize();
    _rt.copy(_up).cross(_n).normalize();
    this.bodyUp.copy(this.stance === 'walk' ? UP : _up);
    const shaking = w.tgt.shake > 0.1;
    // actions on the body: stab, leap off
    const a = this.act;
    if (this.queued === 'roll' && (!a || a.name === 'grab' || a.name === 'stab')) {
      this.queued = null;
      // leap away from the body
      this.mode = 'air';
      this.airT = 0;
      this.vel.copy(_n).multiplyScalar(6.5).addScaledVector(UP, 6).addScaledVector(bodyVel, 0.5);
      this.act = { name: 'leap', t: 0, dur: 0.5 };
      this.bodyBi = -1;
      g.onLeap();
      return;
    }
    if (this.queued === 'light' && (!a || (a.name === 'stab' && a.t > 0.3))) {
      this.queued = null;
      if (this.st >= 1) { this.act = { name: 'stab', t: 0, dur: 0.48, struck: false }; this.spend(6); g.onSwing('stab', 0); }
    }
    if (this.queued === 'heavy' && (!a || a.name === 'grab')) {
      this.queued = null;
      if (this.st >= 1) { this.act = { name: 'bigstab', t: 0, dur: 99, phase: 'wind', charge: 0, st: 0, struck: false }; this.spend(14); g.onSwing('heavyWind', 0); }
    }
    if (a && a.name === 'stab' && !a.struck && a.t > 0.22) {
      a.struck = true;
      g.heroStrike('stab', 1, 3.4, 6.3);
    }
    if (a && a.name === 'bigstab') {
      if (a.phase === 'wind') {
        // (a staged shot may hold the blow raised: a.hold)
        if (a.t > 0.5 && !a.hold && (!inp.held.heavy || a.t > 1.15)) { a.phase = 'swing'; a.st = 0; a.charge = clamp((a.t - 0.5) / 0.65, 0, 1); g.onSwing('heavy', a.charge); }
      } else {
        a.st += dt;
        if (!a.struck && a.st > 0.14) { a.struck = true; g.heroStrike('bigstab', 3 + a.charge * 1.5, 3.6, 6.3, a.charge); }
        if (a.st > 0.55) this.act = null;
      }
    }
    // move along the surface
    const busy = a && (a.name === 'stab' || a.name === 'bigstab' || a.name === 'grab');
    let mx = busy ? 0 : inp.move.x, my = busy ? 0 : inp.move.y;
    if (shaking) { mx *= 0.15; my *= 0.15; }
    const moving = Math.hypot(mx, my) > 0.1;
    this.moveAmt = Math.hypot(mx, my);
    if (moving) {
      // the stick moves the knight where it points on screen, laid onto the stone under him
      bodyAxes(g.cam.yaw, _n, _v, _v2);
      const sp = this.stance === 'walk' ? 4.6 : 3.3;
      const dx = (_v.x * mx + _v2.x * my) * sp, dy = (_v.y * mx + _v2.y * my) * sp, dz = (_v.z * mx + _v2.z * my) * sp;
      if (this.stance === 'walk') this.yaw = dampAngle(this.yaw, Math.atan2(dx, dz), 10, dt);
      this.pos.x += dx * dt;
      this.pos.y += dy * dt;
      this.pos.z += dz * dt;
      this.climbPhase = (this.climbPhase || 0) + dt * 2.2;
    }
    const moved = w.project(this.pos, _n);
    this.bodyN.copy(_n);
    w.sdf(this.pos.x, this.pos.y, this.pos.z);
    if (w.nearest >= 0) this.bodyBi = w.nearest;
    w.toLocal(this.bodyBi, this.pos, this.bodyLocal);
    // stamina while clinging
    if (shaking) this.st -= (this.stance === 'cling' ? 15 : 9) * dt;
    else if (this.stance === 'cling') this.st += (moving ? -4.5 : 5) * dt;
    else this.st += (moving ? 14 : 24) * dt;
    this.st = Math.min(this.stMax, this.st);
    this.stDelay = 0.3;
    if (this.st <= 0) {
      this.st = 0;
      this.stDelay = 1.2;
      this.throwOff(shaking ? 1.1 : 0.4);
      return;
    }
    // stepping off onto stone
    if (moving && this.stance === 'walk') {
      const wish = this.wishDir(_v);
      _v2.copy(this.pos).addScaledVector(wish, 0.8);
      const p = g.world.groundAt(_v2, 0.6, 1.4, _v3);
      if (p && wish.x * _n.x + wish.z * _n.z > -0.2) {
        this.mode = 'ground';
        this.plat = p;
        this.pos.copy(_v3);
        this.bodyBi = -1;
        return;
      }
    }
    if (moved > 3) this.throwOff(0.3);
  }

  // ---------------------------------------------------------------------------------------------
  startRespawn() {
    this.mode = 'respawn';
    this.respawnT = 0;
    this.stats.falls++;
    this.g.onVoidFall();
  }

  updateRespawn(dt) {
    this.respawnT += dt;
    if (this.respawnT > 0.7 && !this.respawned) {
      this.respawned = true;
      let pl = this.lastSafe.plat;
      let loc = this.lastSafe.local;
      if (!pl || !pl.alive || (pl.kind === 'shard' && this.g.brain.phase === 3)) {
        pl = this.g.world.center;
        loc = _v.set(0, 0, 3);
      }
      this.placeOn(pl, loc);
      this.mode = 'respawn';
      this.hp -= 12;
      this.invuln = 1.5;
      if (this.hp <= 0) { this.hp = 0; this.respawned = false; this.die(); return; }
    }
    if (this.respawnT > 1.2) {
      this.respawned = false;
      this.mode = 'ground';
      this.act = { name: 'land', t: 0, dur: 0.4 };
    }
  }
}
