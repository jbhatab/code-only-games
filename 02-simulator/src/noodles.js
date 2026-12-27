// Noodles are verlet strands. Each portion lives inside a container (the hand, a basket or a bowl) and is
// simulated in that container's local frame, so lifting a basket swings the strands and dumping them into a
// bowl lets them fall and fold. Raw noodles are stiff curls; bending stiffness melts away as they cook.

import { hash3 } from './util.js';

export const STRANDS = 18;
export const PTS = 12;
export const PORTIONS = 16;
const SEG = 0.042;          // rest length between points
const G = 26;               // gravity in world units per second squared
const NR = 0.016;           // strand radius used for collisions

export class Noodles {
  constructor() {
    const n = PORTIONS * STRANDS * PTS;
    this.p = new Float32Array(n * 3);
    this.o = new Float32Array(n * 3);
    this.bend = new Float32Array(n);      // rest distance from point i to i+2
    this.bend3 = new Float32Array(n);     // rest distance from point i to i+3
    this.state = new Int8Array(PORTIONS * STRANDS);   // 0 normal, 1 pinned, 2 slurping, 3 eaten
    this.slurp = new Float32Array(PORTIONS * STRANDS); // 0..1 progress of slurp, shrinks rest length
    this.portions = [];
    for (let i = 0; i < PORTIONS; i++) {
      this.portions.push({ id: i, active: false, c: null, cook: 0, stiff: 1, sleep: 0, rigid: true, pin: [0, 0, 0], wet: 0, t: 0 });
    }
    this.time = 0;
  }

  alloc() {
    for (const q of this.portions) if (!q.active) { q.active = true; q.cook = 0; q.stiff = 1; q.sleep = 0; q.rigid = true; q.wet = 0; return q.id; }
    return -1;
  }
  free(id) {
    if (id < 0) return;
    const q = this.portions[id]; q.active = false; q.c = null;
  }

  // Build a raw nest: a puck of crimped strands wound in rings.
  makeNest(id, seed) {
    const q = this.portions[id];
    for (let s = 0; s < STRANDS; s++) {
      const si = id * STRANDS + s;
      this.state[si] = 0; this.slurp[si] = 0;
      const ring = 0.035 + 0.085 * hash3(seed, s, 1);
      const a0 = hash3(seed, s, 2) * Math.PI * 2;
      const lay = 0.02 + 0.07 * hash3(seed, s, 3);
      const dir = hash3(seed, s, 4) < 0.5 ? 1 : -1;
      const span = (PTS - 1) * SEG / Math.max(ring, 0.05) * 0.95;
      for (let k = 0; k < PTS; k++) {
        const a = a0 + dir * span * (k / (PTS - 1));
        const crimp = Math.sin(k * 2.6 + s) * 0.012;
        const r = ring + crimp;
        const i3 = (si * PTS + k) * 3;
        this.p[i3] = Math.cos(a) * r;
        this.p[i3 + 1] = lay + Math.sin(k * 1.7 + s * 0.8) * 0.008;
        this.p[i3 + 2] = Math.sin(a) * r;
        this.o[i3] = this.p[i3]; this.o[i3 + 1] = this.p[i3 + 1]; this.o[i3 + 2] = this.p[i3 + 2];
      }
    }
    this._restFromCurrent(id);
    q.rigid = true; q.cook = 0; q.stiff = 1;
  }

  _restFromCurrent(id) {
    const p = this.p;
    for (let s = 0; s < STRANDS; s++) {
      const base = (id * STRANDS + s) * PTS;
      for (let k = 0; k < PTS; k++) {
        const i = base + k;
        if (k + 2 < PTS) this.bend[i] = dist(p, i, i + 2); else this.bend[i] = 0;
        if (k + 3 < PTS) this.bend3[i] = dist(p, i, i + 3); else this.bend3[i] = 0;
      }
    }
  }

  // Move a portion to a new container, keeping world positions; vx..vz is an initial velocity.
  transfer(id, from, to, vx = 0, vy = 0, vz = 0) {
    const q = this.portions[id];
    const dx = from.x - to.x, dy = from.y - to.y, dz = from.z - to.z;
    const base = id * STRANDS * PTS * 3, end = base + STRANDS * PTS * 3;
    const ddt = 1 / 60;
    for (let i = base; i < end; i += 3) {
      this.p[i] += dx; this.p[i + 1] += dy; this.p[i + 2] += dz;
      this.o[i] = this.p[i] - vx * ddt; this.o[i + 1] = this.p[i + 1] - vy * ddt; this.o[i + 2] = this.p[i + 2] - vz * ddt;
    }
    q.c = to; q.sleep = 0;
  }

  wake(id) { if (id >= 0) this.portions[id].sleep = 0; }

  // Strands left (not eaten) in a portion.
  remaining(id) {
    let n = 0;
    for (let s = 0; s < STRANDS; s++) if (this.state[id * STRANDS + s] < 2) n++;
    return n;
  }

  // Chopsticks grab a few strands: pin their top point to world position w (converted to local).
  pinSome(id, count) {
    let n = 0;
    for (let s = 0; s < STRANDS && n < count; s++) {
      const si = id * STRANDS + s;
      if (this.state[si] === 0) { this.state[si] = 1; n++; }
    }
    this.portions[id].sleep = 0;
    return n;
  }
  setPin(id, wx, wy, wz) {
    const q = this.portions[id]; const c = q.c;
    q.pin[0] = wx - c.x; q.pin[1] = wy - c.y; q.pin[2] = wz - c.z;
  }
  slurpPinned(id) {
    for (let s = 0; s < STRANDS; s++) { const si = id * STRANDS + s; if (this.state[si] === 1) this.state[si] = 2; }
  }

  tick(dt) {
    this.time += dt;
    for (const q of this.portions) {
      if (!q.active || !q.c) continue;
      if (q.rigid) continue;
      const c = q.c;
      const moving = Math.abs(c.ax) + Math.abs(c.ay) + Math.abs(c.az) > 0.5;
      if (moving || c.hot || c.stir) q.sleep = 0;
      if (q.sleep > 90) continue;
      this._step(q, dt);
    }
  }

  _step(q, dt) {
    const p = this.p, o = this.o, c = q.c;
    const id = q.id;
    const dt2 = dt * dt;
    // pseudo gravity in the container frame
    let gx = -c.ax, gy = -G - c.ay, gz = -c.az;
    const gl = Math.hypot(gx, gy, gz);
    if (gl > 90) { const k = 90 / gl; gx *= k; gy *= k; gz *= k; }
    const liquid = c.liquidY;
    const hot = c.hot ? 1 : 0;
    const t = this.time;
    let energy = 0;
    const base = id * STRANDS;
    for (let s = 0; s < STRANDS; s++) {
      const si = base + s;
      const st = this.state[si];
      if (st === 3) continue;
      for (let k = 0; k < PTS; k++) {
        const i = (si * PTS + k) * 3;
        const x = p[i], y = p[i + 1], z = p[i + 2];
        let vx = x - o[i], vy = y - o[i + 1], vz = z - o[i + 2];
        let ax = gx, ay = gy, az = gz;
        let damp = 0.985;
        if (y < liquid) {
          damp = 0.9;
          ax *= 0.12; ay *= 0.12; az *= 0.12;
          ay += 1.2; // gentle buoyancy keeps strands floating through the liquid
          if (hot) {
            // rolling boil currents
            const ph = t * 2.3 + s * 1.7 + k * 0.4;
            ax += Math.sin(ph) * 7 - x * 30;
            az += Math.cos(ph * 1.13) * 7 - z * 30;
            ay += Math.sin(ph * 0.7 + k) * 6;
          }
          if (c.stir) { ax += -z * c.stir * 40; az += x * c.stir * 40; }
        }
        vx *= damp; vy *= damp; vz *= damp;
        o[i] = x; o[i + 1] = y; o[i + 2] = z;
        p[i] = x + vx + ax * dt2; p[i + 1] = y + vy + ay * dt2; p[i + 2] = z + vz + az * dt2;
        energy += vx * vx + vy * vy + vz * vz;
      }
    }
    const stiff = q.stiff;
    for (let it = 0; it < 3; it++) {
      for (let s = 0; s < STRANDS; s++) {
        const si = base + s;
        const st = this.state[si];
        if (st === 3) continue;
        const b = si * PTS;
        const shrink = st === 2 ? Math.max(0, 1 - this.slurp[si]) : 1;
        const L = SEG * shrink;
        if (st >= 1) {
          const i = b * 3;
          p[i] = q.pin[0]; p[i + 1] = q.pin[1]; p[i + 2] = q.pin[2];
        }
        for (let k = 0; k < PTS - 1; k++) {
          solve(p, b + k, b + k + 1, L, st >= 1 && k === 0 ? 0 : 0.5);
        }
        if (stiff > 0.02 && st === 0) {
          for (let k = 0; k < PTS - 2; k++) solveSoft(p, b + k, b + k + 2, this.bend[b + k], stiff * 0.5);
          if (stiff > 0.3) for (let k = 0; k < PTS - 3; k++) solveSoft(p, b + k, b + k + 3, this.bend3[b + k], stiff * 0.4);
        }
        this._collide(c, b);
      }
    }
    // slurp progress
    for (let s = 0; s < STRANDS; s++) {
      const si = base + s;
      if (this.state[si] === 2) {
        this.slurp[si] += dt * 2.4;
        if (this.slurp[si] >= 1) this.state[si] = 3;
      }
    }
    if (energy < 1e-6 * STRANDS * PTS && !c.hot) q.sleep++; else q.sleep = 0;
  }

  _collide(c, b) {
    const p = this.p;
    if (c.type === 'bowl') {
      const R = c.R, cy = c.R, rim = c.h;
      for (let k = 0; k < PTS; k++) {
        const i = (b + k) * 3;
        let x = p[i], y = p[i + 1], z = p[i + 2];
        if (y < rim + 0.03) {
          const dx = x, dy = y - cy, dz = z;
          const d = Math.hypot(dx, dy, dz);
          const lim = R - NR;
          if (d > lim) { const k2 = lim / d; x = dx * k2; y = cy + dy * k2; z = dz * k2; }
        } else {
          // above the rim: keep strands over the bowl so they drape on the edge, not fly off
          const hr = Math.hypot(x, z), lim = c.rimR;
          if (hr > lim) { const k2 = lim / hr; x *= k2; z *= k2; }
        }
        if (y < NR) y = NR;
        p[i] = x; p[i + 1] = y; p[i + 2] = z;
      }
    } else if (c.type === 'basket') {
      const r = c.r - NR;
      for (let k = 0; k < PTS; k++) {
        const i = (b + k) * 3;
        let x = p[i], y = p[i + 1], z = p[i + 2];
        const hr = Math.hypot(x, z);
        if (hr > r) { const k2 = r / hr; x *= k2; z *= k2; }
        if (y < NR) y = NR;
        if (y > c.h + 0.06) y = c.h + 0.06;
        p[i] = x; p[i + 1] = y; p[i + 2] = z;
      }
    } else if (c.type === 'free') {
      // falling between containers: only a floor
      for (let k = 0; k < PTS; k++) { const i = (b + k) * 3; if (p[i + 1] < NR) p[i + 1] = NR; }
    }
  }
}

function dist(p, a, b) {
  const i = a * 3, j = b * 3;
  return Math.hypot(p[i] - p[j], p[i + 1] - p[j + 1], p[i + 2] - p[j + 2]);
}

function solve(p, a, b, L, wa) {
  const i = a * 3, j = b * 3;
  const dx = p[j] - p[i], dy = p[j + 1] - p[i + 1], dz = p[j + 2] - p[i + 2];
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
  const diff = (d - L) / d;
  const wb = 1 - wa;
  p[i] += dx * diff * wa; p[i + 1] += dy * diff * wa; p[i + 2] += dz * diff * wa;
  p[j] -= dx * diff * wb; p[j + 1] -= dy * diff * wb; p[j + 2] -= dz * diff * wb;
}

function solveSoft(p, a, b, L, k) {
  const i = a * 3, j = b * 3;
  const dx = p[j] - p[i], dy = p[j + 1] - p[i + 1], dz = p[j + 2] - p[i + 2];
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
  const diff = (d - L) / d * k;
  p[i] += dx * diff; p[i + 1] += dy * diff; p[i + 2] += dz * diff;
  p[j] -= dx * diff; p[j + 1] -= dy * diff; p[j + 2] -= dz * diff;
}
