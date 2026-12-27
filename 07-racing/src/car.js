// Rally car physics: a rigid body on four raycast wheels with springs,
// dampers, anti roll bars, a slip angle tyre model with a friction circle,
// all wheel drive, a gearbox and a hydraulic handbrake. Plain numbers only,
// no allocation per step. Body frame: x right, y up, z forward.
import { groundAt, groundHeightFast, propInCell, PROP_CELL, BRIDGE_HALF, bridgeMask } from './world.js';
import { track, locate, lerpArr, ROAD_HALF, SHOULDER, STEP } from './track.js';
import { clamp } from './util.js';

const G = 9.81;
export const SUBSTEPS = 4;

export const SPEC = {
  mass: 1230,
  Ix: 1350, Iy: 1450, Iz: 470, // pitch, yaw, roll
  wheelR: 0.32,
  rest: 0.40,
  travel: 0.28,
  k: 33000,
  cBump: 2500,
  cReb: 3300,
  arbF: 9000,
  arbR: 6000,
  power: 240000,
  maxDrive: 14000,
  gears: [12.5, 20.5, 28.5, 37, 46, 56.5],
  brake: 16500,
  frontBias: 0.62,
  driveFront: 0.45,
  steerMax: 0.58,
  cg: 0.48,
};
// wheel mount points relative to the centre of mass
const WX = [-0.8, 0.8, -0.8, 0.8];
const WZ = [1.27, 1.27, -1.22, -1.22];
const WY = 0.14;
// body hull points for contact with the ground and walls
const HX = [-0.88, 0.88, -0.88, 0.88, -0.8, 0.8, -0.8, 0.8];
const HY = [-0.22, -0.22, -0.22, -0.22, 0.75, 0.75, 0.75, 0.75];
const HZ = [2.0, 2.0, -1.95, -1.95, 0.6, 0.6, -1.3, -1.3];

const gq = { h: 0, nx: 0, ny: 1, nz: 0, mu: 1, drag: 0, surf: 0, s: 0, d: 0, idx: 0, road: true, shoulder: false };
const prop = { x: 0, z: 0, r: 0, kind: 0, scale: 1, d: 0, rot: 0, bc: 0 };
const loc = { s: 0, d: 0, idx: 0, t: 0 };

export class Car {
  constructor(id) {
    this.id = id;
    this.reset(0, 0, 0, 0);
    this.input = { steer: 0, throttle: 0, brake: 0, handbrake: 0 };
    // per wheel state exposed for visuals, sound and particles
    this.wComp = new Float32Array(4);
    this.wContact = new Uint8Array(4);
    this.wSlip = new Float32Array(4); // sliding speed m/s
    this.wSpin = new Float32Array(4); // wheel angle
    this.wLoad = new Float32Array(4);
    this.wSurf = new Uint8Array(4);
    this.wPos = new Float32Array(12); // contact points
    this.prevComp = new Float32Array(4);
  }

  reset(px, py, pz, heading) {
    this.px = px; this.py = py; this.pz = pz;
    this.vx = 0; this.vy = 0; this.vz = 0;
    this.wx = 0; this.wy = 0; this.wz = 0;
    // forward of the body is +z; north is -z, so heading 0 needs a half turn
    const a = Math.PI - heading;
    this.qx = 0; this.qy = Math.sin(a / 2); this.qz = 0; this.qw = Math.cos(a / 2);
    this.steerAngle = 0;
    this.gear = 1;
    this.rpm = 0.15;
    this.shiftT = 0;
    this.speed = 0;
    this.airTime = 0;
    this.grounded = 0;
    this.s = 0; this.d = 0; this.idx = 0;
    this.slip = 0; // body slip angle (drift angle)
    this.lastImpact = 0;
    this.impactT = 0;
    this.scrape = 0;
    this.surf = 0;
    this.onRoad = true;
    this.landed = 0;
    this.lastAir = 0;
    this.revLimit = 0;
    this.backfire = 0;
    this.reverse = false;
    this.driftT = 0;
    this.hold = false;
    this.prevBeta = 0;
    this.betaRate = 0;
    this.updateBasis();
  }

  placeOnTrack(s, d) {
    const f = Math.max(0, Math.min(track.N - 1.001, s / STEP));
    const i = f | 0;
    const tx = track.TX[i], tz = track.TZ[i];
    const x = track.X[i] + (track.X[i + 1] - track.X[i]) * (f - i) + (-tz) * d;
    const z = track.Z[i] + (track.Z[i + 1] - track.Z[i]) * (f - i) + tx * d;
    const heading = Math.atan2(tx, -tz);
    this.idx = i;
    groundAt(x, z, i, gq);
    this.reset(x, gq.h + SPEC.wheelR + SPEC.rest - 0.09 + 0.02 - WY + 0.02, z, heading);
    this.idx = i;
    this.s = s; this.d = d;
  }

  updateBasis() {
    const x = this.qx, y = this.qy, z = this.qz, w = this.qw;
    // columns of the rotation matrix. Forward is local +z, so the car's
    // right hand side is local -x: right is the negated first column.
    this.rx = -(1 - 2 * (y * y + z * z)); this.ry = -2 * (x * y + z * w); this.rz = -2 * (x * z - y * w);
    this.ux = 2 * (x * y - z * w); this.uy = 1 - 2 * (x * x + z * z); this.uz = 2 * (y * z + x * w);
    this.fx = 2 * (x * z + y * w); this.fy = 2 * (y * z - x * w); this.fz = 1 - 2 * (x * x + y * y);
  }

  // world inverse inertia applied to a torque vector -> angular accel
  angAccel(tx, ty, tz, out) {
    // to body
    const bx = tx * this.rx + ty * this.ry + tz * this.rz;
    const by = tx * this.ux + ty * this.uy + tz * this.uz;
    const bz = tx * this.fx + ty * this.fy + tz * this.fz;
    const ax = bx / SPEC.Ix, ay = by / SPEC.Iy, az = bz / SPEC.Iz;
    out[0] = ax * this.rx + ay * this.ux + az * this.fx;
    out[1] = ax * this.ry + ay * this.uy + az * this.fy;
    out[2] = ax * this.rz + ay * this.uz + az * this.fz;
  }

  step(dt, assist = 0.55) {
    const n = SUBSTEPS;
    const h = dt / n;
    for (let k = 0; k < n; k++) this.substep(h, assist);
    // track position
    locate(this.px, this.pz, this.idx, loc);
    this.s = loc.s; this.d = loc.d; this.idx = loc.idx;
    this.speed = Math.hypot(this.vx, this.vz);
    if (this.impactT > 0) this.impactT -= dt;
  }

  substep(h, assist) {
    const S = SPEC;
    const m = S.mass;
    this.updateBasis();
    const inp = this.input;
    let Fx = 0, Fy = -m * G, Fz = 0;
    let Tx = 0, Ty = 0, Tz = 0;

    // velocity in body frame
    const vLongB = this.vx * this.fx + this.vy * this.fy + this.vz * this.fz;
    const vLatB = this.vx * this.rx + this.vy * this.ry + this.vz * this.rz;
    const spd = Math.hypot(vLongB, vLatB);
    const beta = spd > 2 ? Math.atan2(vLatB, Math.abs(vLongB)) : 0;
    this.slip = beta;

    // steering: speed sensitive lock plus counter steer assist
    let lock = Math.max(0.12, S.steerMax / (1 + Math.max(0, vLongB) / 8.5));
    // counter steering is never limited by the speed sensitive lock
    if (inp.steer * beta > 0) lock = Math.max(lock, Math.min(0.6, Math.abs(beta) * 1.1));
    let target = inp.steer * lock + (vLongB > 3 ? clamp(beta, -0.7, 0.7) * assist : 0);
    // counter steer never goes past lining the front wheels up with the slide
    if (target * beta > 0) target = clamp(target, -(Math.abs(beta) + 0.1), Math.abs(beta) + 0.1);
    target = clamp(target, -0.62, 0.62);
    // how fast the slide angle is changing, to calm the snap back
    const br = (beta - this.prevBeta) / h;
    this.betaRate += (br - this.betaRate) * Math.min(1, h * 20);
    this.prevBeta = beta;
    const rate = 3.2 * h;
    this.steerAngle += clamp(target - this.steerAngle, -rate, rate);

    // engine and gearbox
    const absV = Math.abs(vLongB);
    if (this.shiftT > 0) this.shiftT -= h;
    const gTop = S.gears[this.gear - 1];
    const gLow = this.gear > 1 ? S.gears[this.gear - 2] : 0;
    this.rpm = clamp(absV / gTop, 0.12, 1.05);
    if (!this.reverse) {
      if (this.rpm > 0.95 && this.gear < 6 && this.shiftT <= 0) { this.gear++; this.shiftT = 0.16; this.backfire = 1; }
      else if (this.gear > 1 && absV < gLow * 0.7 && this.shiftT <= 0) { this.gear--; this.shiftT = 0.1; }
    }
    let drive = 0;
    if (this.reverse) {
      drive = -inp.brake * 5200;
      if (inp.throttle > 0.1 || vLongB < -9) drive = 0;
    } else if (this.shiftT <= 0) {
      const band = this.rpm < 0.3 ? 0.75 + this.rpm : this.rpm > 0.98 ? 0.0 : 1;
      drive = inp.throttle * Math.min(S.maxDrive, S.power / Math.max(absV, 4)) * band;
      this.revLimit = this.rpm > 0.97 && inp.throttle > 0.5 ? 1 : 0;
    }
    // reverse engage: holding brake while nearly stopped
    if (!this.reverse && !this.hold && inp.brake > 0.5 && absV < 1.2 && inp.throttle < 0.1) this.reverse = true;
    if (this.reverse && inp.throttle > 0.1) this.reverse = false;

    let contacts = 0;
    let muAvg = 0, dragAvg = 0;
    const sinS = Math.sin(this.steerAngle), cosS = Math.cos(this.steerAngle);
    for (let i = 0; i < 4; i++) {
      // mount point in world
      const ox = WX[i] * this.rx + WY * this.ux + WZ[i] * this.fx;
      const oy = WX[i] * this.ry + WY * this.uy + WZ[i] * this.fy;
      const oz = WX[i] * this.rz + WY * this.uz + WZ[i] * this.fz;
      const mx = this.px + ox, my = this.py + oy, mz = this.pz + oz;
      groundAt(mx, mz, this.idx, gq);
      const nx = gq.nx, ny = gq.ny, nz = gq.nz;
      const upn = this.ux * nx + this.uy * ny + this.uz * nz;
      let comp = -1;
      if (upn > 0.25) {
        const dist = ((my - gq.h) * ny) / upn; // along the body down axis to the plane
        const len = dist - S.wheelR;
        comp = S.rest - len;
      }
      this.wSurf[i] = gq.surf;
      if (comp <= 0) {
        this.wContact[i] = 0; this.wComp[i] = 0; this.wLoad[i] = 0; this.wSlip[i] = 0;
        this.prevComp[i] = 0;
        // wheel hangs at full droop
        continue;
      }
      contacts++;
      muAvg += gq.mu; dragAvg += gq.drag;
      this.wContact[i] = 1;
      // contact point
      const cx = mx - this.ux * (S.rest - comp + S.wheelR);
      const cy = my - this.uy * (S.rest - comp + S.wheelR);
      const cz = mz - this.uz * (S.rest - comp + S.wheelR);
      this.wPos[i * 3] = cx; this.wPos[i * 3 + 1] = cy; this.wPos[i * 3 + 2] = cz;
      // point velocity at the contact
      const rx = cx - this.px, ry = cy - this.py, rz = cz - this.pz;
      const pvx = this.vx + (this.wy * rz - this.wz * ry);
      const pvy = this.vy + (this.wz * rx - this.wx * rz);
      const pvz = this.vz + (this.wx * ry - this.wy * rx);
      let c = comp;
      let bump = 0;
      if (c > S.travel) { bump = (c - S.travel) * 260000; c = S.travel; }
      const compVel = -(pvx * nx + pvy * ny + pvz * nz) * upn;
      const damp = compVel > 0 ? S.cBump : S.cReb;
      let load = S.k * c + damp * compVel + bump;
      // anti roll bar
      const other = i ^ 1;
      const arb = i < 2 ? S.arbF : S.arbR;
      load += arb * (comp - this.prevComp[other]);
      this.prevComp[i] = comp;
      if (load < 0) load = 0;
      if (load > 60000) load = 60000;
      this.wComp[i] = c;
      this.wLoad[i] = load;
      // suspension force along the body up
      let fx = this.ux * load, fy = this.uy * load, fz = this.uz * load;

      // tyre frame on the ground plane
      let wfx = this.fx, wfy = this.fy, wfz = this.fz;
      if (i < 2) {
        // rotate forward about up by steer (positive steer = right)
        wfx = this.fx * cosS + this.rx * sinS;
        wfy = this.fy * cosS + this.ry * sinS;
        wfz = this.fz * cosS + this.rz * sinS;
      }
      const dn = wfx * nx + wfy * ny + wfz * nz;
      wfx -= nx * dn; wfy -= ny * dn; wfz -= nz * dn;
      const wl = Math.hypot(wfx, wfy, wfz) || 1;
      wfx /= wl; wfy /= wl; wfz /= wl;
      // side = forward x normal points right when y is up and z forward... use n x f
      let sx = ny * wfz - nz * wfy, sy = nz * wfx - nx * wfz, sz = nx * wfy - ny * wfx;
      // make it point to the body right
      if (sx * this.rx + sy * this.ry + sz * this.rz < 0) { sx = -sx; sy = -sy; sz = -sz; }
      const vL = pvx * wfx + pvy * wfy + pvz * wfz;
      const vS = pvx * sx + pvy * sy + pvz * sz;
      const front = i < 2;
      // grip with load sensitivity
      const Fz0 = m * G * 0.25;
      let mu = gq.mu * (1 - 0.07 * (load / Fz0 - 1)) * (front ? 1.0 : 1.05);
      const fMax = mu * load;
      // longitudinal
      let Fl = 0;
      const hb = !front && inp.handbrake > 0.5;
      const share = front ? S.driveFront * 0.5 : (1 - S.driveFront) * 0.5;
      if (!hb) Fl += drive * share * (hb ? 0 : 1);
      // brakes (with ABS)
      const bForce = inp.brake * S.brake * (front ? S.frontBias : 1 - S.frontBias) * 0.5;
      if (!this.reverse && bForce > 0) Fl -= clamp(vL * 3, -1, 1) * Math.min(bForce, fMax * 0.95);
      // rolling drag of the surface
      Fl -= clamp(vL * 2, -1, 1) * gq.drag * load;
      let latCap = fMax;
      if (hb) {
        if (Math.abs(vL) > 0.4) Fl -= Math.sign(vL) * fMax * 0.72;
        else Fl -= vL * load * 0.5;
        latCap = fMax * 0.42;
      }
      // friction circle on the drive force first
      if (Math.abs(Fl) > fMax * 0.9) {
        Fl = Math.sign(Fl) * fMax * 0.9;
      }
      // forgiving friction ellipse: drive force only eats part of the side grip
      const q = fMax > 1 ? Fl / (fMax * 1.25) : 0;
      latCap = Math.min(latCap, fMax * Math.sqrt(Math.max(0.05, 1 - q * q)));
      // lateral: slip angle curve, viscous near standstill
      let Fs;
      const av = Math.abs(vL);
      if (av < 2.5 && Math.abs(vS) < 2.5) {
        Fs = clamp(-vS * load * 1.2, -latCap, latCap);
      } else {
        const alpha = Math.atan2(vS, av);
        const ap = front ? 0.125 : 0.12;
        const x = Math.abs(alpha) / ap;
        const slideK = front ? 0.9 : 0.78;
        const f = x < 1 ? Math.sin(x * 1.5707963) : Math.max(slideK, 1 - (x - 1) * 0.12);
        Fs = -Math.sign(alpha) * f * latCap;
      }
      this.wSlip[i] = Math.abs(vS) + (hb ? Math.abs(vL) * 0.6 : 0) + Math.max(0, Math.abs(drive * share) - fMax * 0.85) * 0.001;
      // apply tyre forces a little above the contact to soften roll over
      fx += wfx * Fl + sx * Fs; fy += wfy * Fl + sy * Fs; fz += wfz * Fl + sz * Fs;
      Fx += fx; Fy += fy; Fz += fz;
      const lift = 0.32;
      const ax = rx + this.ux * lift, ay = ry + this.uy * lift, az = rz + this.uz * lift;
      Tx += ay * fz - az * fy; Ty += az * fx - ax * fz; Tz += ax * fy - ay * fx;
      // wheel spin for visuals
      this.wSpin[i] += (hb ? 0 : vL / S.wheelR) * h;
    }
    for (let i = 0; i < 4; i++) if (!this.wContact[i]) this.wSpin[i] += vLongB / S.wheelR * h * 0.98;
    this.grounded = contacts;
    if (contacts) { this.surfMu = muAvg / contacts; this.surfDrag = dragAvg / contacts; }

    // drift limiter: past about 40 degrees the car is helped back, so big
    // slides are possible but full spins need real abuse
    if (contacts >= 2 && spd > 4) {
      const over = beta - clamp(beta, -0.68, 0.68);
      if (over !== 0) {
        const ty = -over * 26000 - this.wy * 0;
        Tx += this.ux * ty; Ty += this.uy * ty; Tz += this.uz * ty;
      }
    }

    // yaw damping about the car's up axis: calmer at speed, still slides
    // a handbrake pull or a slide held on the throttle switches it mostly off
    if (inp.handbrake > 0.5) this.driftT = 0.9;
    else if (Math.abs(beta) > 0.2 && inp.throttle > 0.6) this.driftT = Math.max(this.driftT, 0.35);
    if (this.driftT > 0) this.driftT -= h;
    if (contacts >= 2) {
      const yr = this.wx * this.ux + this.wy * this.uy + this.wz * this.uz;
      const calm = 1 - Math.min(1, Math.max(0, this.driftT) / 0.3) * 0.85;
      let ty = -yr * (700 + spd * 45) * calm;
      // recovering from a slide: damp the swing so it does not snap the other way
      if (beta * this.betaRate < 0 && spd > 6) ty -= yr * (900 + spd * 70) * Math.min(1, Math.abs(this.betaRate) / 1.5);
      Tx += this.ux * ty; Ty += this.uy * ty; Tz += this.uz * ty;
    }

    // aero drag and a little downforce
    const v2 = this.vx * this.vx + this.vy * this.vy + this.vz * this.vz;
    const v = Math.sqrt(v2);
    Fx -= 0.42 * v * this.vx; Fy -= 0.42 * v * this.vy; Fz -= 0.42 * v * this.vz;
    if (contacts) { const df = 0.55 * v2; Fx -= this.ux * df; Fy -= this.uy * df; Fz -= this.uz * df; }

    // hull contact with the ground (roll overs, nose dives, bottoming out)
    for (let i = 0; i < 8; i++) {
      const ox = HX[i] * this.rx + HY[i] * this.ux + HZ[i] * this.fx;
      const oy = HX[i] * this.ry + HY[i] * this.uy + HZ[i] * this.fy;
      const oz = HX[i] * this.rz + HY[i] * this.uz + HZ[i] * this.fz;
      const wx = this.px + ox, wy = this.py + oy, wz = this.pz + oz;
      const gh = groundHeightFast(wx, wz, this.idx, loc);
      const pen = gh - wy;
      if (pen > 0) {
        const pvx = this.vx + (this.wy * oz - this.wz * oy);
        const pvy = this.vy + (this.wz * ox - this.wx * oz);
        const pvz = this.vz + (this.wx * oy - this.wy * ox);
        const fn = Math.min(pen * 90000 - Math.min(0, pvy) * 9000, 90000);
        const fr = 0.5 * fn;
        const hv = Math.hypot(pvx, pvz) || 1;
        const cfx = -pvx / hv * fr, cfz = -pvz / hv * fr;
        Fx += cfx; Fy += fn; Fz += cfz;
        Tx += oy * cfz - oz * fn; Ty += oz * cfx - ox * cfz; Tz += ox * fn - oy * cfx;
        if (pvy < -3 && this.impactT <= 0) { this.lastImpact = -pvy; this.impactT = 0.25; }
        this.scrape = Math.max(this.scrape, Math.min(1, hv / 15));
      }
    }

    // stability helpers: keep the car the right way up
    if (contacts === 0) {
      // in the air: level out slowly so landings happen on the wheels
      const cxu = -this.uz, czu = this.ux; // up x (0,1,0) = (-uz, 0, ux)
      const k = 9000;
      Tx += cxu * k; Tz += czu * k;
      Tx -= this.wx * 900; Ty -= this.wy * 300; Tz -= this.wz * 900;
      this.airTime += h;
    } else {
      if (this.airTime > 0.25) { this.landed = Math.min(1, this.airTime * 1.2); this.lastAir = this.airTime; }
      this.airTime = 0;
      // anti roll over when badly tilted
      if (this.uy < 0.75) {
        const cxu = -this.uz, czu = this.ux;
        Tx += cxu * 14000; Tz += czu * 14000;
      }
    }

    // integrate
    const ia = 1 / m;
    this.vx += Fx * ia * h; this.vy += Fy * ia * h; this.vz += Fz * ia * h;
    const aa = this._aa || (this._aa = new Float64Array(3));
    this.angAccel(Tx, Ty, Tz, aa);
    this.wx += aa[0] * h; this.wy += aa[1] * h; this.wz += aa[2] * h;
    // gentle angular damping
    const ad = 1 - 0.4 * h;
    this.wx *= ad; this.wy *= ad; this.wz *= ad;
    this.px += this.vx * h; this.py += this.vy * h; this.pz += this.vz * h;
    // quaternion integration
    const qx = this.qx, qy = this.qy, qz = this.qz, qw = this.qw;
    const hw = 0.5 * h;
    this.qx += hw * (this.wx * qw + this.wy * qz - this.wz * qy);
    this.qy += hw * (this.wy * qw + this.wz * qx - this.wx * qz);
    this.qz += hw * (this.wz * qw + this.wx * qy - this.wy * qx);
    this.qw += hw * (-this.wx * qx - this.wy * qy - this.wz * qz);
    const ql = 1 / Math.hypot(this.qx, this.qy, this.qz, this.qw);
    this.qx *= ql; this.qy *= ql; this.qz *= ql; this.qw *= ql;
  }

  // Walls on the bridge and at the switchbacks, trees and rocks off road.
  collideWorld(dt, onHit) {
    locate(this.px, this.pz, this.idx, loc);
    const s = loc.s, d = loc.d;
    let wallL = Infinity, wallR = Infinity;
    if (bridgeMask(s) > 0.02) { wallL = BRIDGE_HALF - 0.3; wallR = BRIDGE_HALF - 0.3; }
    for (const w of track.walls) {
      if (s > w.s0 && s < w.s1) {
        if (w.side > 0) wallR = Math.min(wallR, ROAD_HALF + SHOULDER + 0.4);
        else wallL = Math.min(wallL, ROAD_HALF + SHOULDER + 0.4);
      }
    }
    const f = Math.max(0, Math.min(track.N - 1.001, s / STEP)) | 0;
    const tx = track.TX[f], tz = track.TZ[f];
    const rgx = -tz, rgz = tx;
    if (wallL < 50 || wallR < 50) {
      // check the four corners of the body footprint
      for (let i = 0; i < 4; i++) {
        const ox = HX[i] * this.rx + HZ[i] * this.fx;
        const oz = HX[i] * this.rz + HZ[i] * this.fz;
        const cd = d + ox * rgx + oz * rgz;
        let pen = 0, nx = 0, nz = 0;
        if (cd > wallR) { pen = cd - wallR; nx = -rgx; nz = -rgz; }
        else if (-cd > wallL) { pen = -cd - wallL; nx = rgx; nz = rgz; }
        if (pen > 0) this.applyContact(ox, oz, nx, nz, pen, 0.25, 0.3, onHit, 1);
      }
    }
    // trees and rocks near the car
    if (Math.abs(d) > 7.5) {
      const cx0 = Math.floor((this.px - 4) / PROP_CELL), cx1 = Math.floor((this.px + 4) / PROP_CELL);
      const cz0 = Math.floor((this.pz - 4) / PROP_CELL), cz1 = Math.floor((this.pz + 4) / PROP_CELL);
      for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) {
        if (!propInCell(cx, cz, prop)) continue;
        const dx = this.px - prop.x, dz = this.pz - prop.z;
        const dist = Math.hypot(dx, dz);
        const rr = prop.r + 1.05;
        if (dist < rr && dist > 1e-3) {
          const nx = dx / dist, nz = dz / dist;
          this.applyContact(-nx * 1.05, -nz * 1.05, nx, nz, rr - dist, 0.15, 0.6, onHit, 2);
        }
      }
    }
  }

  applyContact(ox, oz, nx, nz, pen, rest, fric, onHit, kind) {
    // point velocity
    const pvx = this.vx + this.wy * oz;
    const pvz = this.vz - this.wy * ox;
    const vn = pvx * nx + pvz * nz;
    // positional correction
    this.px += nx * pen * 0.8; this.pz += nz * pen * 0.8;
    if (vn < 0) {
      const j = -(1 + rest) * vn;
      // tangential friction
      const tvx = pvx - vn * nx, tvz = pvz - vn * nz;
      this.vx += nx * j; this.vz += nz * j;
      this.vx -= tvx * fric * 0.25; this.vz -= tvz * fric * 0.25;
      // spin from an off centre hit
      const torque = (oz * nx - ox * nz) * j;
      this.wy += torque * 0.3;
      if (-vn > 2 && onHit) onHit(this, -vn, kind);
      this.scrape = Math.max(this.scrape, Math.min(1, Math.hypot(tvx, tvz) / 12));
    }
  }

  // forward heading angle in radians (0 = north, clockwise)
  heading() { return Math.atan2(this.fx, -this.fz); }
}

// Simple car versus car contact: two circles per car in the ground plane.
export function collideCars(cars, onHit) {
  const n = cars.length;
  for (let a = 0; a < n; a++) {
    const A = cars[a];
    for (let b = a + 1; b < n; b++) {
      const B = cars[b];
      const ddx = A.px - B.px, ddz = A.pz - B.pz;
      if (ddx * ddx + ddz * ddz > 36 || Math.abs(A.py - B.py) > 3) continue;
      for (let i = -1; i <= 1; i += 2) for (let j = -1; j <= 1; j += 2) {
        const ax = A.px + A.fx * i * 1.15, az = A.pz + A.fz * i * 1.15;
        const bx = B.px + B.fx * j * 1.15, bz = B.pz + B.fz * j * 1.15;
        const dx = ax - bx, dz = az - bz;
        const dist = Math.hypot(dx, dz);
        const R = 1.9;
        if (dist < R && dist > 1e-4) {
          const nx = dx / dist, nz = dz / dist;
          const pen = R - dist;
          A.px += nx * pen * 0.5; A.pz += nz * pen * 0.5;
          B.px -= nx * pen * 0.5; B.pz -= nz * pen * 0.5;
          const rvx = A.vx - B.vx, rvz = A.vz - B.vz;
          const vn = rvx * nx + rvz * nz;
          if (vn < 0) {
            const jimp = -(1.25) * vn * 0.5;
            A.vx += nx * jimp; A.vz += nz * jimp;
            B.vx -= nx * jimp; B.vz -= nz * jimp;
            // a little yaw from off centre hits
            const ta = (i * 1.15) * (A.fx * nz - A.fz * nx) * jimp * 0.06;
            const tb = (j * 1.15) * (B.fx * nz - B.fz * nx) * jimp * 0.06;
            A.wy -= ta; B.wy += tb;
            if (-vn > 1.5 && onHit) onHit(A, -vn, 3, B);
          }
        }
      }
    }
  }
}
