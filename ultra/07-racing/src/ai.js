// Driving brains. A racing line found by relaxing an elastic band inside the
// road, a speed profile from its curvature and the grip of each surface, and
// a driver that follows both with steering, pedals and the handbrake. The
// rivals and the show off bot use the same driver; the bot writes into the
// same input layer a player uses.
import { track, STEP, ROAD_HALF, lerpArr } from './track.js';
import { SURF_MU } from './world.js';
import { clamp, wrapAngle } from './util.js';

export const line = { off: null, k: null, v: null };

export function buildLine() {
  const N = track.N;
  const off = new Float32Array(N);
  const lim = ROAD_HALF - 1.25;
  const px = new Float64Array(N), pz = new Float64Array(N);
  const pos = () => {
    for (let i = 0; i < N; i++) {
      px[i] = track.X[i] - track.TZ[i] * off[i];
      pz[i] = track.Z[i] + track.TX[i] * off[i];
    }
  };
  for (const span of [24, 14, 8, 4]) {
    for (let it = 0; it < 40; it++) {
      pos();
      for (let i = span; i < N - span; i++) {
        const mx = (px[i - span] + px[i + span]) * 0.5;
        const mz = (pz[i - span] + pz[i + span]) * 0.5;
        // project the midpoint onto this sample's lateral axis
        const t = (mx - track.X[i]) * -track.TZ[i] + (mz - track.Z[i]) * track.TX[i];
        off[i] = clamp(off[i] + (t - off[i]) * 0.6, -lim, lim);
      }
    }
  }
  // start straight: stay in the grid lanes for a while, finish: centre
  for (let i = 0; i < N; i++) {
    const s = i * STEP;
    if (s < 60) off[i] *= s / 60;
    if (s > track.length - 120) off[i] *= Math.max(0, (track.length - s) / 120);
  }
  pos();
  // curvature of the line
  const k = new Float32Array(N);
  for (let i = 3; i < N - 3; i++) {
    const ax = px[i] - px[i - 3], az = pz[i] - pz[i - 3];
    const bx = px[i + 3] - px[i], bz = pz[i + 3] - pz[i];
    const cross = ax * bz - az * bx;
    const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz), lc = Math.hypot(px[i + 3] - px[i - 3], pz[i + 3] - pz[i - 3]);
    k[i] = (2 * cross) / (la * lb * lc + 1e-6);
  }
  // smooth it a little
  const ks = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    let a = 0, n = 0;
    for (let j = -3; j <= 3; j++) { const q = clamp(i + j, 0, N - 1); a += k[q]; n++; }
    ks[i] = a / n;
  }
  // heading of the line (0 = north, clockwise)
  const hd = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const a = Math.max(0, i - 1), b = Math.min(N - 1, i + 1);
    hd[i] = Math.atan2(px[b] - px[a], -(pz[b] - pz[a]));
  }
  line.off = off; line.k = ks; line.h = hd;
  line.v = speedProfile(1.0);
  return line;
}

// Speed the line can take at each sample for a given grip scale.
export function speedProfile(scale) {
  const N = track.N;
  const v = new Float32Array(N);
  const vmax = 56;
  for (let i = 0; i < N; i++) {
    const sa = track.SURFA[i], sb = track.SURFB[i], st = track.SURFT[i];
    const mu = (SURF_MU[sa] + (SURF_MU[sb] - SURF_MU[sa]) * st) * scale;
    const kk = Math.abs(line.k[i]);
    v[i] = Math.min(vmax, Math.sqrt((mu * 9.81 * (0.8 + 0.06 * Math.min(1, mu))) / Math.max(kk, 1e-4)));
  }
  // jumps: arrive fast enough to fly, not so fast the landing is a wreck
  for (const j of track.jumps) {
    for (let s = j.s - j.half * 1.5; s < j.s + j.half; s += STEP) {
      const i = Math.round(s / STEP);
      if (i >= 0 && i < N) v[i] = Math.min(v[i], 36);
    }
  }
  // braking pass from the end backwards
  for (let i = N - 2; i >= 0; i--) {
    const sa = track.SURFA[i];
    const decel = SURF_MU[sa] * scale * 9.81 * 0.74;
    v[i] = Math.min(v[i], Math.sqrt(v[i + 1] * v[i + 1] + 2 * decel * STEP));
  }
  return v;
}

const tmp = { x: 0, z: 0 };

export class Driver {
  constructor(car, skill, profile) {
    this.car = car;
    this.skill = skill; // scales the target speed
    this.profile = profile || line.v;
    this.side = 0; // lateral bias for overtaking
    this.hbT = 0;
    this.stuckT = 0;
    this.rubber = 1;
    this.vCap = -1; // cool down speed after the finish
    this.sideFix = null; // forced line offset after the finish
    this.mistakeT = 0;
    this.wobble = Math.random() * 10;
  }

  linePoint(s, extra) {
    const f = clamp(s / STEP, 0, track.N - 1.001);
    const i = f | 0, t = f - i;
    const o = line.off[i] + (line.off[i + 1] - line.off[i]) * t + extra;
    const lim = ROAD_HALF - 0.9;
    const oc = clamp(o, -lim, lim);
    const tx = track.TX[i], tz = track.TZ[i];
    tmp.x = track.X[i] + (track.X[i + 1] - track.X[i]) * t - tz * oc;
    tmp.z = track.Z[i] + (track.Z[i + 1] - track.Z[i]) * t + tx * oc;
    return tmp;
  }

  // Writes steer, throttle, brake, handbrake into out.
  drive(dt, cars, out, flair = false) {
    const c = this.car;
    const v = c.speed;
    const s = c.s;
    // traffic: find the nearest car ahead in our lane
    let want = 0;
    let draft = 0;
    for (const o of cars) {
      if (o === c) continue;
      const ds = o.s - s;
      if (ds > 2 && ds < 30 && Math.abs(o.d - c.d) < 3.5) draft = Math.max(draft, 1 - ds / 30);
      if (ds > -3 && ds < 22) {
        const dd = o.d - (c.d);
        if (Math.abs(dd) < 2.6) {
          // pass on the side with more road
          const room = o.d > 0 ? -1 : 1;
          want = clamp(o.d + room * 3.1 - lerpArr(line.off, s), -4, 4);
        }
      }
    }
    if (this.sideFix !== null) want = this.sideFix - lerpArr(line.off, s);
    this.side += (want - this.side) * Math.min(1, dt * 1.8 / (1 + v / 25));
    // steering: Stanley controller on the velocity heading, with the line's
    // curvature as feed forward, so it also holds a line while sliding
    const pre = s + v * 0.12;
    const fi = clamp(pre / STEP, 0, track.N - 1.001);
    const ii = fi | 0, tt = fi - ii;
    const kff = line.k[ii] + (line.k[ii + 1] - line.k[ii]) * tt;
    const lh = line.h[ii] + wrapAngle(line.h[ii + 1] - line.h[ii]) * tt;
    const velH = v > 3 ? Math.atan2(c.vx, -c.vz) : Math.atan2(c.fx, -c.fz);
    const herr = wrapAngle(lh - velH);
    const target = clamp(lerpArr(line.off, s) + this.side, -(ROAD_HALF - 0.8), ROAD_HALF - 0.8);
    const e = c.d - target; // positive: we are right of where we want to be
    const deltaVel = Math.atan(2.5 * kff) + herr * 0.9 + Math.atan((-e * 0.9) / (v * 0.35 + 2));
    // wheel angle relative to the body: add the body slip, minus the help the car gives
    const delta = deltaVel + c.slip - c.slip * 0.55;
    const lock = Math.max(0.12, 0.58 / (1 + Math.max(0, v) / 8.5));
    let steer = clamp(delta / lock, -1, 1);
    const alpha = herr;
    // target speed
    const f = clamp((s + v * 0.15) / STEP, 0, track.N - 1);
    let vt = this.profile[f | 0] * this.skill * this.rubber;
    // off the line: carry a little less speed, but a car just ahead gives a tow
    vt *= 1 - 0.04 * Math.min(1, Math.abs(this.side) / 3);
    vt *= 1 + 0.07 * draft;
    // running wide: lift so the tyres bite again
    const wide = Math.abs(c.d) - (ROAD_HALF - 0.6);
    if (wide > 0 && c.d * kff < 0) vt *= 1 - Math.min(0.35, wide * 0.15);
    if (s < 0) vt = 30;
    if (this.vCap >= 0) vt = Math.min(vt, this.vCap);
    const err = vt - v;
    let throttle = clamp(0.55 + err * 0.35, 0, 1);
    let brake = err < -1.2 ? clamp(-err * 0.22, 0, 1) : 0;
    if (brake > 0) throttle = 0;
    // in a slide, keep the power on to hold it
    if (Math.abs(c.slip) > 0.25 && err > -3) throttle = Math.max(throttle, 0.7);
    // handbrake flick for the tight ones
    let hb = 0;
    const kAhead = Math.abs(lerpArr(line.k, s + 6 + v * 0.3));
    if (this.hbT > 0) { this.hbT -= dt; hb = 1; }
    else if (kAhead > (flair ? 1 / 40 : 1 / 30) && v > 11 && Math.abs(alpha) > 0.18 && Math.abs(c.slip) < 0.35) { this.hbT = flair ? 0.32 : 0.22; hb = 1; }
    if (hb) throttle = Math.min(throttle, 0.35);
    // stuck or turned around: back up
    const heading = Math.atan2(c.fx, -c.fz);
    const fIdx = clamp(s / STEP, 0, track.N - 1) | 0;
    const trackHeading = Math.atan2(track.TX[fIdx], -track.TZ[fIdx]);
    const hdgErr = wrapAngle(heading - trackHeading);
    if (v < 2 && (Math.abs(hdgErr) > 1.4)) this.stuckT += dt; else if (v > 4) this.stuckT = Math.max(0, this.stuckT - dt);
    if (this.stuckT > 1.0) {
      throttle = 0; brake = 1; steer = -Math.sign(hdgErr) * 1; hb = 0;
      if (this.stuckT > 3.5) this.stuckT = 0;
    }
    out.steer = steer;
    out.throttle = throttle;
    out.brake = brake;
    out.handbrake = hb;
    return out;
  }
}
