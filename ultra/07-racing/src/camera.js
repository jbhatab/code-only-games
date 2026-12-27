// Chase camera with springs, speed driven field of view, shake from the
// road, the landing thump, and a few framed modes for title, scenes and the
// finish. It updates in fixed ticks; drawing blends the last two ticks.
import * as THREE from 'three';
import { clamp, damp, wrapAngle } from './util.js';
import { groundHeightFast } from './world.js';

const loc = { s: 0, d: 0, idx: 0, t: 0 };

export class ChaseCam {
  constructor() {
    this.mode = 'chase';
    this.yaw = 0;
    this.pos = new THREE.Vector3();
    this.look = new THREE.Vector3();
    this.prevPos = new THREE.Vector3();
    this.prevLook = new THREE.Vector3();
    this.fov = 62; this.prevFov = 62;
    this.roll = 0; this.prevRoll = 0;
    this.shake = 0;
    this.kick = 0;
    this.t = 0;
    this.portrait = false;
    this.first = true;
    this.orbit = 0;
    this.ease = 1; // spring softness for blends between modes
    this.shx = 0; this.shy = 0;
    this.vel = new THREE.Vector3();
  }

  snap() { this.first = true; }
  // A framed photo moment: either a camera that rides along with the car
  // (a, r, h, lh around its nose) or one standing by the road (fixed) that
  // follows it with the lens. The race goes on underneath.
  setShot(shot) { this.shot = shot; this.mode = 'beauty'; this.orbit = 0; this.first = true; }
  setMode(m, blend) {
    if (m === this.mode) return;
    this.mode = m;
    this.orbit = 0;
    if (blend) this.ease = 0.12;
  }

  savePrev() {
    this.prevPos.copy(this.pos); this.prevLook.copy(this.look); this.prevFov = this.fov; this.prevRoll = this.roll;
  }

  update(car, dt, rough) {
    this.t += dt;
    const portrait = this.portrait;
    const spd = car.speed;
    this.ease = Math.min(1, this.ease + dt * 0.6);
    // heading: between the nose and the direction of travel, so slides show
    const noseH = Math.atan2(car.fx, -car.fz);
    const velH = spd > 4 ? Math.atan2(car.vx, -car.vz) : noseH;
    const blend = clamp((spd - 4) / 10, 0, 1) * 0.55;
    const want = noseH + wrapAngle(velH - noseH) * blend;
    if (this.first) this.yaw = want;
    this.yaw += wrapAngle(want - this.yaw) * (1 - Math.exp(-5.5 * dt));
    const sx = Math.sin(this.yaw), sz = -Math.cos(this.yaw);
    const kmh = spd * 3.6;
    const sp = clamp(kmh / 200, 0, 1);
    const dist = (portrait ? 7.9 : 6.2) + sp * 0.9;
    const height = (portrait ? 3.1 : 2.0) - sp * 0.25;
    let tx = car.px - sx * dist, tz = car.pz - sz * dist;
    let ty = car.py + height;
    const ahead = portrait ? 13 : 6;
    let lx = car.px + sx * ahead, lz = car.pz + sz * ahead, ly = car.py + (portrait ? 1.7 : 0.8);
    let fovT = (portrait ? 74 : 58) + sp * (portrait ? 12 : 16);
    let kPos = 9, kY = 5;
    if (this.mode !== 'chase') {
      const m = this.mode;
      this.orbit += dt * (m === 'orbit' ? 0.1 : m === 'finish' ? 0.22 : m === 'title' ? 0.045 : 0);
      let a, r, h, lh;
      const S = m === 'beauty' ? this.shot : null;
      if (S) { a = S.a || 0; r = S.r || 6; h = S.h || 1; lh = S.lh || 0.4; fovT = S.fov || 40; }
      else if (m === 'hero') { a = portrait ? 0.45 : 2.5; r = portrait ? 10.5 : 6.0; h = portrait ? 0.7 : 0.55; lh = portrait ? 1.5 : 0.35; fovT = portrait ? 50 : 34; }
      else if (m === 'title') { a = 2.25 + Math.sin(this.orbit) * 0.35; r = portrait ? 8.6 : 8.4; h = 0.85; lh = 0.55; fovT = portrait ? 58 : 38; }
      else if (m === 'finish') { a = 0.75 + Math.sin(this.orbit * 0.5) * 0.55; r = portrait ? 12 : 11; h = portrait ? 4.4 : 4.2; lh = portrait ? -1.0 : 0.6; fovT = portrait ? 60 : 44; }
      else { a = 2.6 + this.orbit; r = 8.5; h = 1.6; lh = 0.4; fovT = 50; }
      const ang = S && S.wa !== undefined ? S.wa : noseH + a;
      tx = car.px + Math.sin(ang) * r; tz = car.pz - Math.cos(ang) * r;
      ty = car.py + h;
      lx = car.px; lz = car.pz; ly = car.py + lh;
      kPos = m === 'finish' ? 10 : 3; kY = 3;
      if (S) {
        if (S.fixed) { tx = S.fixed.x; ty = S.fixed.y; tz = S.fixed.z; kPos = 60; kY = 60; }
        else { kPos = 45; kY = 10; } // a tracking car: tight, or the lag pulls it into the car at speed
        // frame the car off centre: shift the look point sideways and up
        const vx = lx - tx, vz = lz - tz, vl = Math.hypot(vx, vz) || 1;
        const side = S.side || 0;
        lx += (-vz / vl) * vl * side; lz += (vx / vl) * vl * side;
        ly += (S.up || 0) * vl;
      }
      if (m === 'title' && !portrait) {
        // the title sits in the middle: the car takes the right third, lower down
        const vx = lx - tx, vz = lz - tz, vl = Math.hypot(vx, vz) || 1;
        lx -= (-vz / vl) * r * 0.3; lz -= (vx / vl) * r * 0.3; ly += 0.5;
      }
      if (m === 'finish' && !portrait) {
        // the result card sits on the right: frame the car left of centre
        const vx = lx - tx, vz = lz - tz, vl = Math.hypot(vx, vz) || 1;
        lx += (-vz / vl) * r * 0.3; lz += (vx / vl) * r * 0.3;
      }
    }
    // keep above the ground
    const gh = groundHeightFast(tx, tz, car.idx, loc);
    if (ty < gh + 0.9) ty = gh + 0.9;
    const e = this.ease;
    const k = this.first ? 1 : 1 - Math.exp(-kPos * e * dt);
    const ox = this.pos.x, oy = this.pos.y, oz = this.pos.z;
    this.pos.x += (tx - this.pos.x) * k;
    this.pos.z += (tz - this.pos.z) * k;
    // the vertical spring is softer: the camera floats behind on jumps
    const ky = this.first ? 1 : 1 - Math.exp(-kY * e * dt);
    this.pos.y += (ty - this.pos.y) * ky;
    if (this.pos.y < gh + 0.8) this.pos.y = gh + 0.8;
    const kl = this.first ? 1 : 1 - Math.exp(-14 * Math.max(e, 0.3) * dt);
    this.look.x += (lx - this.look.x) * kl;
    this.look.y += (ly - this.look.y) * kl;
    this.look.z += (lz - this.look.z) * kl;
    this.fov = this.first ? fovT : damp(this.fov, fovT, 3, dt);
    if (this.first) { this.vel.set(0, 0, 0); }
    else this.vel.set((this.pos.x - ox) / dt, (this.pos.y - oy) / dt, (this.pos.z - oz) / dt);
    // shake: rough surfaces, speed, impacts
    this.shake = Math.max(this.shake * Math.exp(-6 * dt), 0);
    this.kick *= Math.exp(-9 * dt);
    const amp = (rough * clamp(kmh / 160, 0, 1) * 0.03 + this.shake * 0.12) * (this.mode === 'chase' ? 1 : this.mode === 'beauty' ? 0 : 0.15);
    const t = this.t;
    this.shx = (Math.sin(t * 37.1) + Math.sin(t * 23.7 + 1.3) * 0.6) * amp;
    this.shy = (Math.sin(t * 41.3 + 0.7) + Math.sin(t * 29.1 + 2.1) * 0.6) * amp - this.kick * 0.2;
    this.roll = this.mode === 'chase' ? clamp(-car.slip * 0.07, -0.06, 0.06) : 0;
    if (this.first) this.savePrev();
    this.first = false;
  }

  apply(camera, alpha) {
    const a = clamp(alpha, 0, 1);
    camera.position.lerpVectors(this.prevPos, this.pos, a);
    camera.position.x += this.shx; camera.position.y += this.shy;
    const lx = this.prevLook.x + (this.look.x - this.prevLook.x) * a;
    const ly = this.prevLook.y + (this.look.y - this.prevLook.y) * a;
    const lz = this.prevLook.z + (this.look.z - this.prevLook.z) * a;
    camera.lookAt(lx + this.shx * 0.5, ly + this.shy * 0.5, lz);
    const roll = this.prevRoll + (this.roll - this.prevRoll) * a;
    if (roll) camera.rotateZ(roll);
    const fov = this.prevFov + (this.fov - this.prevFov) * a;
    if (Math.abs(camera.fov - fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix(); }
    camera.updateMatrixWorld();
  }

  // the camera at a tick blend without shake: for motion vectors
  pose(camera, alpha) {
    camera.position.lerpVectors(this.prevPos, this.pos, alpha);
    const lx = this.prevLook.x + (this.look.x - this.prevLook.x) * alpha;
    const ly = this.prevLook.y + (this.look.y - this.prevLook.y) * alpha;
    const lz = this.prevLook.z + (this.look.z - this.prevLook.z) * alpha;
    camera.lookAt(lx, ly, lz);
    const roll = this.prevRoll + (this.roll - this.prevRoll) * alpha;
    if (roll) camera.rotateZ(roll);
    const fov = this.prevFov + (this.fov - this.prevFov) * alpha;
    if (Math.abs(camera.fov - fov) > 0.001) { camera.fov = fov; camera.updateProjectionMatrix(); }
    camera.updateMatrixWorld();
  }

  impact(v) { this.shake = Math.min(2.5, this.shake + v * 0.12); }
  land(v) { this.kick = Math.min(1.5, this.kick + v); }
}
