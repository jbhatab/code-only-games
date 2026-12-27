// Procedural full body motion. Every tick the athlete's gameplay state (position, velocity,
// facing, action and its timers) becomes a pose:
//   feet: a gait that plants each foot, swings it on an arc to a predicted landing spot and
//         rolls the heel up over the ball of the foot when the leg runs out of reach (toe off);
//   pelvis and spine: springs for crouch, lean, bank and twist so any move flows into any other;
//   arms: two bone IK onto hand targets; when a hand holds the ball the target is the ball's
//         surface, so the hands really hold it, and the dribble is a real bounce between hand and floor.
import * as THREE from 'three';
import { V3, Q, clamp, lerp, smooth, sp, spring, springV, wrapAngle } from './util.js';
import { BI, Pose, ik2 } from './rig.js';
import { BALL_R, RIM, G } from './config.js';

const UP = new V3(0, 1, 0);
const _e = new THREE.Euler();
const _qa = new Q(), _qb = new Q();
const _v1 = new V3(), _v2 = new V3(), _v3 = new V3(), _v4 = new V3(), _v5 = new V3(), _v6 = new V3();
const _knee = new V3(), _ank = new V3(), _elb = new V3(), _wr = new V3();
const _fwd = new V3(), _left = new V3();

function makeFoot(side) {
  return {
    side, ball: new V3(), yaw: 0, planted: true, s: 1, dur: 0.2, from: new V3(), to: new V3(), fromYaw: 0, toYaw: 0,
    lift: 0.08, heel: sp(0), plantT: 0, airPitch: 0,
  };
}
function makeHand(side) {
  return { side, pos: new V3(), vel: new V3(), fd: new V3(0, -1, 0), pn: new V3(-side, 0, 0), w: sp(0), init: false };
}

export class Animator {
  constructor(rig, ath) {
    this.rig = rig;
    this.a = ath;
    this.pose = new Pose(rig);
    this.crouch = sp(0.05);
    this.leanF = sp(0.05);
    this.leanS = sp(0);
    this.twist = sp(0);
    this.chestPitch = sp(0);
    this.headYaw = sp(0);
    this.headPitch = sp(0);
    this.bob = sp(0);
    this.hipYaw = sp(0);
    this.feet = [makeFoot(1), makeFoot(-1)];
    this.hands = [makeHand(1), makeHand(-1)]; // [left, right]
    this.nextFoot = 0;
    this.sinceStep = 0;
    this.gait = 0;
    this.lastVel = new V3();
    this.acc = new V3();
    this.wasAir = false;
    this.dr = { t: 0, T: 0.46, down: 0.2, side: -1, next: -1, from: new V3(), floor: new V3(), cross: 0, active: false, bounced: false, between: false };
    this.ballPos = new V3();       // where the animation holds the ball this tick
    this.ballVel = new V3();
    this.ballHeld = false;
    this.spinAxis = new V3(1, 0, 0);
    this.spinRate = 0;
    this.events = [];
    this.placeFeet();
  }

  // stand the feet under the athlete right now (spawn, teleport)
  placeFeet() {
    const a = this.a;
    const yaw = a.facing;
    _fwd.set(Math.sin(yaw), 0, Math.cos(yaw));
    _left.set(Math.cos(yaw), 0, -Math.sin(yaw));
    for (const f of this.feet) {
      f.ball.copy(a.pos).setY(0).addScaledVector(_left, f.side * (this.rig.hipX + 0.04)).addScaledVector(_fwd, this.rig.footFwd);
      f.ball.y = this.rig.toeY;
      f.yaw = yaw; f.planted = true; f.s = 1; f.heel.x = 0; f.heel.v = 0;
    }
    for (const h of this.hands) h.init = false;
    this.crouch.x = 0.05; this.crouch.v = 0;
  }

  // body local to world direction
  dir(out, x, y, z, yaw) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    return out.set(x * c + z * s, y, -x * s + z * c);
  }

  update(dt, game) {
    const a = this.a, rig = this.rig, P = this.pose;
    this.events.length = 0;
    const yaw = a.facing;
    _fwd.set(Math.sin(yaw), 0, Math.cos(yaw));
    _left.set(Math.cos(yaw), 0, -Math.sin(yaw));
    const vel = a.vel;
    const speed = Math.hypot(vel.x, vel.z);
    // acceleration (smoothed) for leaning
    _v1.copy(vel).sub(this.lastVel).divideScalar(dt);
    this.acc.lerp(_v1, 0.15);
    this.lastVel.copy(vel);
    const fwdAcc = this.acc.dot(_fwd), latAcc = this.acc.dot(_left);
    const fwdVel = vel.x * _fwd.x + vel.z * _fwd.z;
    const latVel = vel.x * _left.x + vel.z * _left.z;

    // ------------------------------------------------ body springs
    const st = a.anim;
    let crouchT = st.crouch;
    let leanT = st.lean + clamp(fwdVel * 0.035 + fwdAcc * 0.012, -0.2, 0.35);
    let bankT = clamp(-latAcc * 0.014 - latVel * 0.02, -0.3, 0.3) + st.bank;
    if (a.air) bankT *= 0.3;
    spring(this.crouch, crouchT, st.crouchHz || 3.2, dt);
    spring(this.leanF, leanT, 2.6, dt);
    spring(this.leanS, bankT, 2.4, dt);
    spring(this.twist, st.twist, st.twistHz || 3.0, dt);
    spring(this.chestPitch, st.chestPitch, 3.0, dt);
    spring(this.hipYaw, st.hipYaw, 2.5, dt);

    // landing absorbs
    if (this.wasAir && !a.air) {
      this.crouch.v += Math.min(2.2, Math.abs(a.landVy) * 0.34);
      for (const f of this.feet) {
        f.planted = true; f.s = 1; f.ball.y = rig.toeY;
        f.heel.x = Math.max(0, f.heel.x);
      }
      this.events.push('land');
    }
    this.wasAir = a.air;

    // ------------------------------------------------ feet
    this.updateFeet(dt, speed, yaw, vel);

    // ------------------------------------------------ pelvis
    const crouch = Math.max(-0.05, this.crouch.x);
    let bobT = 0;
    for (const f of this.feet) if (!f.planted) bobT = Math.max(bobT, Math.sin(Math.PI * f.s));
    bobT = (bobT - 0.4) * Math.min(1, speed / 5) * 0.05;
    spring(this.bob, a.air ? 0 : bobT, 4, dt);
    const pel = P.p[0];
    // the pelvis sits back over the heels when crouching
    pel.set(a.pos.x, 0, a.pos.z).addScaledVector(_fwd, -crouch * 0.35 + this.leanF.x * 0.05);
    pel.y = rig.pelvisY - crouch + this.bob.x + a.y;
    // keep the hips over the planted feet when standing (weight shift)
    if (!a.air) {
      _v1.copy(this.feet[0].ball).add(this.feet[1].ball).multiplyScalar(0.5).addScaledVector(_fwd, -rig.footFwd);
      const k = speed < 1.5 ? 0.35 : 0.1;
      pel.x = lerp(pel.x, _v1.x, k); pel.z = lerp(pel.z, _v1.z, k);
    }
    // limit: pelvis can never be higher than the legs allow when both feet are planted
    if (!a.air) {
      const legMax = (rig.thigh + rig.shin) * 0.985;
      for (const f of this.feet) {
        if (!f.planted) continue;
        const hx = pel.x + _left.x * f.side * rig.hipX, hz = pel.z + _left.z * f.side * rig.hipX;
        const dx = hx - f.ball.x, dz = hz - f.ball.z;
        const horiz = Math.max(0, Math.hypot(dx, dz) - rig.footFwd * 0.6);
        const maxY = rig.toeY + Math.sqrt(Math.max(0.01, (legMax + rig.footLen * 0.9) ** 2 - horiz * horiz)) - 0.02;
        if (pel.y > maxY + a.y) pel.y = maxY + a.y;
      }
    }

    // hips sway over the stance foot
    let sway = 0;
    for (const f of this.feet) if (!f.planted) sway += f.side * Math.sin(Math.PI * f.s) * 0.06 * Math.min(1, speed / 3);
    const pelYaw = yaw + this.hipYaw.x + this.twist.x * 0.25;
    _e.set(this.leanF.x * 0.45 + crouch * 0.9 + st.pelvisPitch, pelYaw, this.leanS.x * 0.5 + sway, 'YXZ');
    P.q[0].setFromEuler(_e);

    // spine and chest carry the rest of the lean and twist
    _e.set(this.leanF.x * 0.35 + crouch * 0.3, yaw + this.hipYaw.x * 0.5 + this.twist.x * 0.55, this.leanS.x * 0.3 - sway * 0.5, 'YXZ');
    P.q[1].setFromEuler(_e);
    P.place(1);
    _e.set(this.leanF.x * 0.3 + this.chestPitch.x - crouch * 0.4, yaw + this.twist.x, this.leanS.x * 0.15 + st.chestRoll, 'YXZ');
    P.q[2].setFromEuler(_e);
    P.place(2);

    // head looks at the target
    P.place(3);
    _v1.copy(st.look).sub(P.p[3]);
    let hy = Math.atan2(_v1.x, _v1.z) - (yaw + this.twist.x);
    hy = clamp(wrapAngle(hy), -1.1, 1.1);
    let hp = -Math.atan2(_v1.y, Math.hypot(_v1.x, _v1.z));
    hp = clamp(hp, -0.7, 0.6);
    spring(this.headYaw, hy, 3.5, dt);
    spring(this.headPitch, hp, 3.5, dt);
    const chestPitchTotal = this.leanF.x * 0.3 + this.chestPitch.x - crouch * 0.4;
    _e.set((this.headPitch.x - chestPitchTotal) * 0.5 + chestPitchTotal, yaw + this.twist.x + this.headYaw.x * 0.45, this.leanS.x * 0.1, 'YXZ');
    P.q[3].setFromEuler(_e);
    P.place(4);
    _e.set(this.headPitch.x, yaw + this.twist.x + this.headYaw.x, 0, 'YXZ');
    P.q[4].setFromEuler(_e);

    // ------------------------------------------------ legs
    this.solveLegs();

    // ------------------------------------------------ ball and arms
    this.updateBall(dt, game);
    this.solveArms(dt, game);
    P.toLocal();
  }

  // ------------------------------------------------------------------ gait
  idealFoot(out, f, yaw, vel, ahead) {
    const a = this.a, rig = this.rig, st = a.anim;
    const w = rig.hipX + st.stanceW;
    const z = rig.footFwd + (f.side === st.leadSide ? st.stagger : -st.stagger * 0.3);
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const lx = f.side * w, lz = z;
    out.set(a.pos.x + lx * c + lz * s + vel.x * ahead, rig.toeY, a.pos.z - lx * s + lz * c + vel.z * ahead);
    return out;
  }

  updateFeet(dt, speed, yaw, vel) {
    const a = this.a, rig = this.rig, st = a.anim;
    const feet = this.feet;
    this.sinceStep += dt;
    if (a.air) {
      // legs tuck and dangle from the hips
      const P = this.pose;
      const air = st.airLegs;
      for (const f of feet) {
        f.planted = false;
        const knee = f.side === st.leadSide ? air.lead : air.trail;
        _v1.set(0, 0, 0);
        const c = Math.cos(yaw), s = Math.sin(yaw);
        const lx = f.side * (rig.hipX + 0.03), lz = rig.footFwd + knee * 0.12 - 0.04;
        const drop = (rig.thigh + rig.shin) * (0.98 - knee * 0.32);
        const tx = P.p[0].x + lx * c + lz * s, tz = P.p[0].z - lx * s + lz * c;
        const ty = Math.max(rig.toeY, P.p[0].y - drop - rig.footUp);
        const k = 1 - Math.exp(-dt * 22);
        f.ball.x += (tx - f.ball.x) * k; f.ball.y += (ty - f.ball.y) * k; f.ball.z += (tz - f.ball.z) * k;
        f.yaw = yaw + f.side * 0.12;
        spring(f.heel, 0.75 - knee * 0.2, 4, dt);
        f.s = 1;
      }
      return;
    }
    if (st.legMode === 'fall') {
      // tangled up: feet slide out, no stepping
      for (const f of feet) { f.planted = true; spring(f.heel, 0, 3, dt); }
      return;
    }
    // swing feet
    let swinging = 0;
    for (const f of feet) {
      if (f.planted) { spring(f.heel, 0, 5, dt); continue; }
      swinging++;
      f.s += dt / f.dur;
      // keep aiming at a fresh landing spot early in the swing
      if (f.s < 0.65) {
        this.idealFoot(_v2, f, yaw, vel, f.dur * (1 - f.s) + st.stepLead);
        f.to.lerp(_v2, 0.25);
        f.toYaw = yaw + f.side * st.toeOut;
      }
      if (f.s >= 1) {
        f.s = 1; f.planted = true; f.plantT = 0;
        f.ball.copy(f.to); f.yaw = f.toYaw;
        this.events.push(speed > 3.5 ? 'stepHard' : 'step');
        continue;
      }
      const e = smooth(f.s);
      f.ball.lerpVectors(f.from, f.to, e);
      f.ball.y = rig.toeY + Math.sin(Math.PI * f.s) * f.lift;
      f.yaw = f.fromYaw + wrapAngle(f.toYaw - f.fromYaw) * e;
      // heel: pushes off high at the start, toes come up before the strike
      f.heel.x = lerp(0.85, -0.18, smooth(f.s * 1.2));
    }
    for (const f of feet) if (f.planted) f.plantT += dt;
    // decide on a new step
    const moving = speed > 0.35;
    const period = clamp(0.30 - speed * 0.022, 0.14, 0.3) * st.cadence;
    const canOverlap = speed > 4.2;
    let need = -1, worst = 0;
    for (let i = 0; i < 2; i++) {
      const f = feet[i];
      if (!f.planted) continue;
      this.idealFoot(_v2, f, yaw, vel, 0);
      const err = Math.hypot(_v2.x - f.ball.x, _v2.z - f.ball.z) + Math.abs(wrapAngle(f.yaw - yaw - f.side * st.toeOut)) * 0.18;
      if (err > worst) { worst = err; need = i; }
    }
    const other = (i) => feet[1 - i];
    let go = -1;
    if (moving) {
      // alternate feet at a speed based cadence
      const i = this.nextFoot;
      if (feet[i].planted && this.sinceStep >= period && (other(i).planted || (canOverlap && other(i).s > 0.55))) go = i;
      else if (feet[i].planted && this.sinceStep >= period * 0.5 && swinging === 0 && worst > 0.25) go = need;
    } else if (worst > st.fidget && swinging === 0 && this.sinceStep > 0.12) {
      go = need;
    }
    if (go >= 0) {
      const f = feet[go];
      // lateral moves: the foot on the side of travel leads
      if (moving && swinging === 0) {
        const lat = vel.x * Math.cos(yaw) - vel.z * Math.sin(yaw);
        const fw = vel.x * Math.sin(yaw) + vel.z * Math.cos(yaw);
        if (Math.abs(lat) > Math.abs(fw) * 1.2 && this.sinceStep > period * 1.6) {
          const lead = lat > 0 ? 0 : 1;
          if (feet[lead].planted && go !== lead) { /* first step goes with the lead foot */ }
          if (feet[lead].planted) this.nextFoot = lead;
        }
      }
      const g = (moving && feet[this.nextFoot].planted) ? this.nextFoot : go;
      const ff = feet[g];
      ff.planted = false; ff.s = 0;
      ff.dur = clamp(0.27 - speed * 0.017, 0.15, 0.3) * st.cadence * (canOverlap ? 1.25 : 1);
      ff.from.copy(ff.ball);
      ff.fromYaw = ff.yaw;
      this.idealFoot(ff.to, ff, yaw, vel, ff.dur + st.stepLead);
      ff.toYaw = yaw + ff.side * st.toeOut;
      ff.lift = 0.05 + Math.min(speed, 7) * 0.022 + st.liftAdd;
      // never cross the feet when sliding sideways
      const o = other(g);
      _v3.copy(ff.to).sub(o.ball);
      const sideDist = _v3.x * Math.cos(yaw) - _v3.z * Math.sin(yaw);
      const minSep = 0.16;
      if (sideDist * ff.side < minSep) {
        const fix = (minSep - sideDist * ff.side) * ff.side;
        ff.to.x += Math.cos(yaw) * fix; ff.to.z += -Math.sin(yaw) * fix;
      }
      this.nextFoot = 1 - g;
      this.sinceStep = 0;
    }
  }

  // ankle position from ball of foot, yaw and heel pitch
  ankleFrom(out, f, pitch) {
    const rig = this.rig;
    const c = Math.cos(pitch), s = Math.sin(pitch);
    const fwdC = -rig.footFwd * c + rig.footUp * s;
    const upC = rig.footFwd * s + rig.footUp * c;
    out.set(f.ball.x + Math.sin(f.yaw) * fwdC, f.ball.y + upC, f.ball.z + Math.cos(f.yaw) * fwdC);
    return out;
  }

  solveLegs() {
    const P = this.pose, rig = this.rig, a = this.a, st = a.anim;
    const L = rig.thigh + rig.shin;
    for (const f of this.feet) {
      const left = f.side > 0;
      const iT = left ? BI.thighL : BI.thighR, iS = left ? BI.shinL : BI.shinR, iF = left ? BI.footL : BI.footR, iO = left ? BI.toeL : BI.toeR;
      P.place(iT);
      const hip = P.p[iT];
      let pitch = Math.max(f.heel.x, -0.3);
      this.ankleFrom(_ank, f, pitch);
      // toe off: roll the heel up over the ball of the foot until the leg can reach
      if (hip.distanceTo(_ank) > L * 0.992) {
        let lo = pitch, hi = 1.4;
        for (let k = 0; k < 10; k++) {
          const mid = (lo + hi) * 0.5;
          this.ankleFrom(_ank, f, mid);
          if (hip.distanceTo(_ank) > L * 0.992) lo = mid; else hi = mid;
        }
        pitch = hi;
        if (f.planted) f.heel.x = Math.max(f.heel.x, pitch * 0.6);
        this.ankleFrom(_ank, f, pitch);
        // still too far (jumping off): the foot lets go of the ground
        const d = hip.distanceTo(_ank);
        if (d > L * 0.995) {
          _v1.copy(_ank).sub(hip).setLength(L * 0.995);
          _ank.copy(hip).add(_v1);
        }
      }
      // knee points over the toes, a little outward
      const fy = f.yaw;
      _v2.set(Math.sin(fy), st.kneeUp, Math.cos(fy)).addScaledVector(_left, f.side * st.kneeOut);
      ik2(hip, _ank, rig.thigh, rig.shin, _v2, _knee, _v3);
      P.frame(iT, _v1.copy(_knee).sub(hip), _v2);
      P.place(iS);
      P.frame(iS, _v1.copy(_v3).sub(_knee), _v2);
      P.place(iF);
      // foot: from the actual ankle to the ball point, up rotated by pitch
      _v4.copy(f.ball);
      const ank = P.p[iF];
      _v1.copy(_v4).sub(ank);
      if (_v1.lengthSq() < 1e-6) _v1.set(Math.sin(fy), -0.3, Math.cos(fy));
      _v5.set(Math.sin(fy), 0, Math.cos(fy));
      _v6.copy(UP).addScaledVector(_v5, -Math.sin(pitch) * 0.8);
      P.frame(iF, _v1, _v6);
      P.place(iO);
      // toe stays flat on the floor while planted, follows the sole in the air
      const toePitch = f.planted ? 0 : Math.max(0, pitch - 0.1) * 0.7;
      _v1.set(Math.sin(fy) * Math.cos(toePitch), -Math.sin(toePitch), Math.cos(fy) * Math.cos(toePitch));
      P.frame(iO, _v1, UP);
    }
  }

  // ------------------------------------------------------------------ the ball in the hands
  handRest(out, side, yaw, h, fwd) {
    // a point in front of the hip on one side (side +1 left, -1 right)
    const rig = this.rig, P = this.pose;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const lx = side * (rig.hipX + 0.2), lz = fwd;
    out.set(P.p[0].x + lx * c + lz * s, h, P.p[0].z - lx * s + lz * c);
    return out;
  }

  updateBall(dt, game) {
    const a = this.a, st = a.anim, rig = this.rig, P = this.pose;
    this.ballHeld = false;
    if (!a.hasBall) { this.dr.active = false; return; }
    const yaw = a.facing;
    const mode = st.ballMode;
    const prev = _v5.copy(this.ballPos);
    if (mode === 'dribble') {
      this.ballHeld = true;
      this.dribble(dt, yaw);
    } else {
      this.dr.active = false;
      // carry points come from the action, in body space, blended in a timed way by the action
      const c = st.carry;
      this.dir(_v1, c.x, 0, c.z, yaw);
      _v1.x += a.pos.x; _v1.z += a.pos.z;
      _v1.y = c.y + a.y + (P.p[0].y - rig.pelvisY - a.y) * c.followCrouch;
      if (st.carryWorld) _v1.copy(st.carryWorld);
      const k = st.carryHz >= 100 ? 1 : 1 - Math.exp(-dt * st.carryHz);
      if (st.carrySnap) { this.ballPos.copy(_v1); st.carrySnap = false; }
      else this.ballPos.lerp(_v1, k);
      this.ballHeld = true;
    }
    this.ballVel.copy(this.ballPos).sub(prev).divideScalar(dt);
  }

  startDribble(side) {
    const d = this.dr;
    d.side = side; d.next = side; d.t = 0; d.active = false;
  }

  crossover(between) {
    const d = this.dr;
    d.cross = 1;
    d.between = !!between;
    // if the ball is already on its way up, send it across to the other hand now
    if (d.active && d.bounced) { d.next = -d.side; d.cross = 2; }
  }

  dribble(dt, yaw) {
    const a = this.a, rig = this.rig, d = this.dr, st = a.anim, P = this.pose;
    const speed = Math.hypot(a.vel.x, a.vel.z);
    const topY = rig.pelvisY - this.crouch.x * 0.9 - 0.02 + st.dribbleH;
    if (!d.active) {
      // start a cycle from wherever the ball is
      d.active = true;
      d.t = 0;
      d.from.copy(this.ballPos);
      d.bounced = false;
      this.planCycle(yaw, speed, topY);
    }
    d.t += dt;
    const g = G * 1.15;
    if (d.t < d.down) {
      const tau = d.t, T = d.down;
      const y0 = d.from.y;
      const v0 = (y0 - BALL_R - 0.5 * g * T * T) / T;
      const u = tau / T;
      this.ballPos.set(lerp(d.from.x, d.floor.x, u), y0 - v0 * tau - 0.5 * g * tau * tau, lerp(d.from.z, d.floor.z, u));
    } else {
      if (!d.bounced) {
        d.bounced = true;
        this.events.push('dribble');
        if (d.cross === 1) { d.next = -d.side; d.cross = 2; }
      }
      const tau = d.t - d.down, T = d.T - d.down;
      // catch point: under the dribble hand of the next side
      this.catchPoint(_v1, d.next, yaw, topY, speed);
      const v1 = (_v1.y - BALL_R + 0.5 * g * T * T) / T;
      const u = clamp(tau / T, 0, 1);
      const eu = d.cross === 2 ? smooth(u) : u;
      this.ballPos.set(lerp(d.floor.x, _v1.x, eu), BALL_R + v1 * tau - 0.5 * g * tau * tau, lerp(d.floor.z, _v1.z, eu));
      if (d.t >= d.T) {
        // caught: the hand pushes it down again
        if (d.cross === 2) { d.cross = 0; d.between = false; this.events.push('crossed'); }
        d.side = d.next;
        d.t = 0;
        d.from.copy(this.ballPos);
        d.bounced = false;
        this.planCycle(yaw, speed, topY);
      }
    }
    // ball spin from its travel (backspin on the dribble)
    this.spinRate = 18;
  }

  catchPoint(out, side, yaw, topY, speed) {
    const a = this.a;
    this.handRest(out, side, yaw, topY, 0.24 + Math.min(speed, 6) * 0.035);
    out.x += a.vel.x * 0.02; out.z += a.vel.z * 0.02;
    return out;
  }

  planCycle(yaw, speed, topY) {
    const d = this.dr, a = this.a, rig = this.rig;
    const run = Math.min(speed / 6, 1);
    const crossing = d.cross === 1;
    d.T = crossing ? 0.34 : lerp(0.5, 0.36, run) * a.anim.dribbleRate;
    d.down = d.T * 0.44;
    const ahead = d.down * 1.0;
    let lx, lz;
    if (crossing) {
      lx = d.between ? 0 : d.side * 0.04;
      lz = d.between ? -0.02 : 0.32 + run * 0.15;
      d.next = -d.side;
      d.cross = 2;
    } else {
      lx = d.side * (rig.hipX + 0.22);
      lz = 0.34 + run * 0.32;
      d.next = d.side;
    }
    const c = Math.cos(yaw), s = Math.sin(yaw);
    d.floor.set(a.pos.x + lx * c + lz * s + a.vel.x * ahead, BALL_R, a.pos.z - lx * s + lz * c + a.vel.z * ahead);
    // the pound: lower and quicker when protecting
    if (a.anim.pound) { d.T *= 0.8; d.down = d.T * 0.44; }
  }

  // ------------------------------------------------------------------ arms
  // hand target for holding the ball: palm on the ball surface along dir n (from ball centre)
  palmOnBall(h, c, n, up) {
    h.tPos.copy(n).multiplyScalar(BALL_R + 0.017).add(c);
    h.tPn.copy(n).negate();
    // fingers run along the ball toward 'up', perpendicular to n
    h.tFd.copy(up).addScaledVector(n, -n.dot(up));
    if (h.tFd.lengthSq() < 1e-6) h.tFd.set(0, 1, 0).addScaledVector(n, -n.y);
    h.tFd.normalize();
  }

  solveArms(dt, game) {
    const a = this.a, st = a.anim, rig = this.rig, P = this.pose;
    const yaw = a.facing + this.twist.x;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    _fwd.set(s, 0, c);
    _left.set(c, 0, -s);
    for (const h of this.hands) {
      if (!h.tPos) { h.tPos = new V3(); h.tPn = new V3(); h.tFd = new V3(); h.fPos = new V3(); h.fPn = new V3(); h.fFd = new V3(); }
    }
    const [hl, hr] = this.hands;
    // 1. free poses (what the arms do with no ball)
    for (const h of this.hands) this.freeArm(h, st.armMode, yaw, dt, game);
    // 2. ball contact
    let wL = 0, wR = 0;
    if (a.hasBall && this.ballHeld) {
      const b = this.ballPos;
      const mode = st.ballMode;
      if (mode === 'dribble') {
        const d = this.dr;
        const side = d.t < d.down ? d.side : d.next;
        const h = side > 0 ? hl : hr;
        // contact near the top of the cycle, hovering above the catch point otherwise
        const T = d.T;
        let w;
        if (d.t < d.down) w = 1 - smooth((d.t - 0.03) / 0.09);
        else w = smooth((d.t - (T - 0.08)) / 0.07);
        if (!d.active) w = 1;
        _v2.copy(_fwd).multiplyScalar(0.25).addScaledVector(_left, side * 0.25).add(UP).normalize();
        this.palmOnBall(h, b, _v2, _fwd);
        // hover: where the palm will meet the ball at the top
        this.catchPoint(_v3, side, a.facing, rig.pelvisY - this.crouch.x * 0.9 - 0.02 + st.dribbleH, Math.hypot(a.vel.x, a.vel.z));
        _v3.addScaledVector(_v2, BALL_R + 0.017);
        _v3.y += 0.03 * (1 - w);
        h.tPos.lerpVectors(_v3, h.tPos, w);
        if (side > 0) wL = 1; else wR = 1;
        // the off hand guards (arm bar) toward the defender
        const off = side > 0 ? hr : hl;
        off.guard = true;
      } else if (mode === 'one') {
        // one hand carry (layup, tomahawk): palm under or behind the ball
        const h = st.hand > 0 ? hl : hr;
        _v2.copy(st.palmDir);
        this.palmOnBall(h, b, _v2, st.fingerUp);
        if (st.hand > 0) wL = 1; else wR = 1;
        if (st.guide) {
          const g = st.hand > 0 ? hr : hl;
          this.dir(_v2, -st.hand * 0.9, 0.1, 0.3, yaw).normalize();
          this.palmOnBall(g, b, _v2, UP);
          if (st.hand > 0) wR = st.guide; else wL = st.guide;
        }
      } else if (mode === 'shoot') {
        // shooting hand under and behind the ball, guide hand on its side
        const sh = st.hand;
        const h = sh > 0 ? hl : hr, g = sh > 0 ? hr : hl;
        this.dir(_v2, sh * 0.15, -0.55, -0.82, yaw).normalize();
        this.dir(_v3, 0, 0.4, 1, yaw);
        this.palmOnBall(h, b, _v2, _v3);
        this.dir(_v2, -sh * 1, 0.1, -0.05, yaw).normalize();
        this.palmOnBall(g, b, _v2, UP);
        if (sh > 0) { wL = 1; wR = st.guide; } else { wR = 1; wL = st.guide; }
      } else {
        // two hands on the sides of the ball
        this.dir(_v2, 1, 0.05, -0.25, yaw).normalize();
        this.dir(_v3, 0, 0.3, 1, yaw);
        this.palmOnBall(hl, b, _v2, _v3);
        this.dir(_v2, -1, 0.05, -0.25, yaw).normalize();
        this.palmOnBall(hr, b, _v2, _v3);
        wL = 1; wR = 1;
      }
    }
    // contact weights ease in/out (reaching for the ball), but are exact once on it
    spring(hl.w, wL, wL > hl.w.x ? 7 : 4, dt);
    spring(hr.w, wR, wR > hr.w.x ? 7 : 4, dt);
    // 3. solve
    for (const h of this.hands) {
      const left = h.side > 0;
      const w = clamp(h.w.x, 0, 1);
      const ww = w > 0.97 ? 1 : w;
      _v1.lerpVectors(h.fPos, h.tPos, ww);
      _v2.lerpVectors(h.fPn, h.tPn, ww).normalize();
      _v3.lerpVectors(h.fFd, h.tFd, ww).normalize();
      // free hands are smoothed by a spring, held hands snap to the ball
      if (!h.init) { h.pos.copy(_v1); h.vel.set(0, 0, 0); h.init = true; }
      if (ww >= 1) { h.pos.copy(_v1); h.vel.set(0, 0, 0); }
      else springV(h.pos, h.vel, _v1, st.armHz * (1 + ww * 3), dt);
      h.guard = false;
      this.solveArm(left, h.pos, _v2, _v3, h);
    }
  }

  freeArm(h, mode, yaw, dt, game) {
    const a = this.a, rig = this.rig, P = this.pose, st = a.anim;
    const side = h.side;
    const shY = P.p[0].y + (rig.shoulderY - rig.pelvisY);
    const hipY = P.p[0].y;
    const speed = Math.hypot(a.vel.x, a.vel.z);
    // swing opposite to the leg on the same side
    const foot = this.feet[side > 0 ? 0 : 1];
    const ofoot = this.feet[side > 0 ? 1 : 0];
    let swing = 0;
    _v1.copy(foot.ball).sub(ofoot.ball);
    swing = -(_v1.x * Math.sin(yaw) + _v1.z * Math.cos(yaw));
    swing = clamp(swing * 0.8, -0.45, 0.45) * Math.min(1, speed / 2.5);
    let lx = side * (rig.shoulderX + 0.07), ly = hipY - 0.05 - rig.pelvisY * 0.02, lz = 0.06 + swing;
    let px = 0, py = -1, pz = 0.25; // finger dir
    let nx = -side, ny = 0, nz = 0;  // palm normal
    if (speed > 3) { ly += 0.12 + Math.abs(swing) * 0.15; lz += 0.08; py = -0.3; pz = 1; nx = -side; }
    let reachBall = false;
    switch (mode) {
      case 'defense': {
        // wide and active: lead hand low toward the ball, other hand up
        const lead = side === st.leadSide;
        lx = side * (rig.shoulderX + (lead ? 0.38 : 0.3));
        ly = lead ? hipY + 0.05 : shY + 0.12;
        lz = lead ? 0.42 : 0.18;
        px = side * 0.3; py = lead ? -0.2 : 0.8; pz = 0.6; nx = 0; ny = 0; nz = 1;
        break;
      }
      case 'contest': {
        lx = side * (rig.shoulderX * 0.6); ly = shY + rig.upper + rig.fore * 0.9; lz = 0.25;
        px = 0; py = 1; pz = 0.2; nx = 0; ny = 0.1; nz = 1;
        break;
      }
      case 'block': {
        // reach for the ball if it's near, else straight up
        lx = side * 0.12; ly = shY + rig.upper + rig.fore + 0.05; lz = 0.2;
        px = 0; py = 1; pz = 0.3; nx = 0; ny = 0; nz = 1;
        if (game && game.ball && side === st.leadSide) reachBall = true;
        break;
      }
      case 'steal': {
        const lead = side === st.leadSide;
        if (lead) { reachBall = true; lx = side * 0.2; ly = hipY - 0.15; lz = 0.6; px = 0; py = -0.4; pz = 1; nx = 0; ny = -0.4; nz = 0.6; }
        else { lx = side * 0.4; ly = shY - 0.1; lz = -0.2; px = side; py = 0; pz = -0.2; nx = 0; ny = 0; nz = -1; }
        break;
      }
      case 'rebound': {
        lx = side * 0.16; ly = shY + rig.upper + rig.fore; lz = 0.25;
        px = 0; py = 1; pz = 0.2; nx = -side; ny = 0; nz = 0.4;
        reachBall = true;
        break;
      }
      case 'hang': {
        // hands on the front of the rim
        const rimSide = side * 0.12;
        this.dir(_v1, rimSide, 0, 0, a.facing);
        h.fPos.set(RIM.x + _v1.x - _fwd.x * RIM.r * 0.9, RIM.y + 0.035, RIM.z + _v1.z - _fwd.z * RIM.r * 0.9);
        this.dir(h.fFd, 0, 0.2, 1, a.facing).normalize();
        h.fPn.set(0, -1, 0);
        return;
      }
      case 'celebrate': {
        const t = a.stateT;
        const pump = Math.sin(t * 9) * 0.06;
        lx = side * (rig.shoulderX + 0.18); ly = shY + rig.upper + rig.fore * 0.7 + pump; lz = 0.12;
        px = side * 0.25; py = 1; pz = 0; nx = 0; ny = 0; nz = 1;
        break;
      }
      case 'flex': {
        lx = side * (rig.shoulderX + 0.3); ly = shY + 0.12; lz = 0.05;
        px = 0; py = 1; pz = 0; nx = -side; ny = 0; nz = 0.3;
        break;
      }
      case 'sad': {
        lx = side * (rig.hipX + 0.12); ly = hipY + 0.12; lz = 0.08;
        px = -side * 0.2; py = -0.6; pz = 0.6; nx = -side; ny = 0; nz = 0;
        break;
      }
      case 'fall': {
        const t = a.stateT;
        lx = side * (rig.shoulderX + 0.45); ly = shY + 0.1 * Math.sin(t * 14 + side); lz = side > 0 ? 0.3 : -0.2;
        px = side; py = 0.3; pz = 0.2; nx = 0; ny = -1; nz = 0;
        break;
      }
      case 'pass': {
        lx = side * 0.16; ly = shY - 0.2; lz = 0.55;
        px = 0; py = -0.3; pz = 1; nx = -side; ny = 0; nz = 0.2;
        break;
      }
      case 'follow': {
        // jump shot follow through: shooting arm up and through, wrist snapped
        const sh = st.hand === side;
        if (sh) { lx = side * 0.1; ly = shY + rig.upper + rig.fore * 0.85; lz = 0.38; px = 0; py = -0.6; pz = 0.8; nx = 0; ny = -0.8; nz = 0.2; }
        else { lx = side * 0.32; ly = shY + 0.28; lz = 0.25; px = 0; py = 1; pz = 0.2; nx = -side; ny = 0; nz = 0; }
        break;
      }
      case 'layupFollow': {
        const sh = st.hand === side;
        if (sh) { lx = side * 0.05; ly = shY + rig.upper + rig.fore + 0.02; lz = 0.3; px = 0; py = 1; pz = 0.3; nx = 0; ny = 0.2; nz = 1; }
        else { lx = side * 0.35; ly = shY - 0.05; lz = 0.2; px = side * 0.3; py = -0.4; pz = 0.6; nx = -side; ny = 0; nz = 0; }
        break;
      }
      case 'wind': {
        // jump arms: swing back on the load, up on the takeoff
        const up = st.windUp;
        lx = side * (rig.shoulderX + 0.1); ly = lerp(hipY - 0.1, shY + 0.4, up); lz = lerp(-0.35, 0.35, up);
        px = 0; py = lerp(-1, 1, up); pz = 0.2; nx = -side; ny = 0; nz = 0;
        break;
      }
      default: break;
    }
    if (h.guard) {
      // arm bar between ball and defender
      lx = side * (rig.shoulderX + 0.2); ly = shY - 0.25; lz = 0.38;
      px = side * 0.2; py = 0.6; pz = 0.6; nx = 0; ny = 0; nz = 1;
    }
    this.dir(h.fPos, lx, 0, lz, yaw);
    h.fPos.x += P.p[0].x; h.fPos.z += P.p[0].z; h.fPos.y = ly;
    this.dir(h.fFd, px, py, pz, yaw).normalize();
    this.dir(h.fPn, nx, ny, nz, yaw).normalize();
    if (reachBall && game && game.ball) {
      const b = game.ball.pos;
      const sh = P.p[side > 0 ? BI.armL : BI.armR];
      const reach = rig.upper + rig.fore + rig.handLen * 0.6;
      _v1.copy(b).sub(sh);
      const d = _v1.length();
      if (d < reach + 0.6) {
        const k = clamp((reach + 0.6 - d) / 0.5, 0, 1);
        _v1.setLength(Math.min(d, reach * 0.98)).add(sh);
        h.fPos.lerp(_v1, k);
        _v2.copy(b).sub(sh).normalize();
        h.fFd.lerp(_v2, k).normalize();
        h.fPn.lerp(_v2, k).normalize();
      }
    }
  }

  solveArm(left, palm, pn, fd, h) {
    const P = this.pose, rig = this.rig, a = this.a, st = a.anim;
    const iC = left ? BI.clavL : BI.clavR, iA = left ? BI.armL : BI.armR, iF = left ? BI.foreL : BI.foreR, iH = left ? BI.handL : BI.handR;
    const side = left ? 1 : -1;
    P.place(iC);
    // clavicle shrugs toward high or forward hands
    const chestQ = P.q[BI.chest];
    _v1.set(side, 0, 0).applyQuaternion(chestQ);
    const rel = palm.y - P.p[iC].y;
    const up = clamp(rel / 0.6, -0.2, 1) * 0.42;
    _v2.set(0, 0, 1).applyQuaternion(chestQ);
    _v3.copy(palm).sub(P.p[iC]);
    const fw = clamp(_v3.dot(_v2) / 0.6, -0.4, 1) * 0.22;
    _v4.copy(_v1).addScaledVector(UP, up).addScaledVector(_v2, fw);
    P.frame(iC, _v4, _v2);
    P.place(iA);
    // thumb direction from palm normal and finger direction
    _v5.crossVectors(pn, fd).multiplyScalar(side);
    // wrist = palm centre back along the fingers and off the palm surface
    _wr.copy(palm).addScaledVector(fd, -rig.palmAlong).addScaledVector(pn, -0.016);
    // elbow pole: out, back and down by default; under the ball when shooting
    const sh = P.p[iA];
    if (st.elbowMode === 'under' && h && h.w.x > 0.5) this.dir(_v6, side * 0.25, -0.9, 0.35, a.facing);
    else if (st.elbowMode === 'out') this.dir(_v6, side * 1, -0.2, -0.2, a.facing);
    else this.dir(_v6, side * 0.55, -0.45, -0.55, a.facing);
    ik2(sh, _wr, rig.upper, rig.fore, _v6, _elb, _v3);
    // upper arm secondary: the direction the forearm bends toward
    _v1.copy(_elb).sub(sh);
    _v2.copy(_v3).sub(_elb);
    _v4.copy(_v2).addScaledVector(_v1, -_v1.dot(_v2) / Math.max(1e-6, _v1.lengthSq()));
    if (_v4.lengthSq() < 1e-5) _v4.copy(_v6).negate();
    _v4.normalize().addScaledVector(_v5, 0.15);
    P.frame(iA, _v1, _v4);
    P.place(iF);
    P.frame(iF, _v2, _v5);
    P.place(iH);
    P.frame(iH, fd, _v5);
  }

  // palm centre of a hand in world (for blocks and steals)
  palm(out, side) {
    const P = this.pose;
    const i = side > 0 ? BI.handL : BI.handR;
    out.copy(this.rig.prim[i]).applyQuaternion(P.q[i]).multiplyScalar(this.rig.palmAlong).add(P.p[i]);
    return out;
  }
}
