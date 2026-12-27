// Small math helpers shared by the simulation and the drawing code.
import * as THREE from 'three';

export const V3 = THREE.Vector3;
export const Q = THREE.Quaternion;

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
export const smoother = (t) => { t = clamp(t, 0, 1); return t * t * t * (t * (t * 6 - 15) + 10); };
export const invLerp = (a, b, v) => clamp((v - a) / (b - a), 0, 1);
export const wrapAngle = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
export const angleLerp = (a, b, t) => a + wrapAngle(b - a) * t;
export const expDecay = (rate, dt) => 1 - Math.exp(-rate * dt);

// Critically damped spring on a scalar: s = {x, v}
export function spring(s, target, freq, dt) {
  const w = freq * Math.PI * 2;
  const f = 1 + 2 * dt * w;
  const oo = w * w;
  const hoo = dt * oo;
  const hhoo = dt * hoo;
  const detInv = 1 / (f + hhoo);
  const detX = f * s.x + dt * s.v + hhoo * target;
  const detV = s.v + hoo * (target - s.x);
  s.x = detX * detInv;
  s.v = detV * detInv;
  return s.x;
}
export const sp = (x = 0) => ({ x, v: 0 });

// Spring on a Vector3 with its own velocity vector
export function springV(pos, vel, target, freq, dt) {
  const w = freq * Math.PI * 2;
  const f = 1 + 2 * dt * w;
  const oo = w * w;
  const hoo = dt * oo;
  const hhoo = dt * hoo;
  const detInv = 1 / (f + hhoo);
  for (const k of ['x', 'y', 'z']) {
    const detX = f * pos[k] + dt * vel[k] + hhoo * target[k];
    const detV = vel[k] + hoo * (target[k] - pos[k]);
    pos[k] = detX * detInv;
    vel[k] = detV * detInv;
  }
}

// Seeded random (mulberry32) so runs can be replayed
export class Rng {
  constructor(seed = 1) { this.s = seed >>> 0; }
  next() {
    let t = (this.s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a, b) { return a + (b - a) * this.next(); }
  pick(arr) { return arr[Math.floor(this.next() * arr.length) % arr.length]; }
  gauss() { let u = 0; for (let i = 0; i < 4; i++) u += this.next(); return (u - 2) * 1.732; }
  chance(p) { return this.next() < p; }
}

export function hexRgb(hex) {
  return [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
}

// hash for shader-like noise on the CPU
export function hash1(n) {
  const s = Math.sin(n * 127.1) * 43758.5453;
  return s - Math.floor(s);
}

export function safeStore() {
  const mem = {};
  return {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return k in mem ? mem[k] : d; } },
    set(k, v) { mem[k] = v; try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage refused */ } },
  };
}

// orthonormal basis helper: returns quaternion that maps rest basis (x0,y0) to (x1,y1)
const _m0 = new THREE.Matrix4(), _m1 = new THREE.Matrix4();
const _a = new V3(), _b = new V3(), _c = new V3();
export function basisQuat(out, y1, xHint) {
  // y1 primary (normalized inside), xHint secondary; returns quaternion of frame [x,y,z]
  _b.copy(y1).normalize();
  _a.copy(xHint).addScaledVector(_b, -_b.dot(xHint));
  if (_a.lengthSq() < 1e-8) { _a.set(1, 0, 0).addScaledVector(_b, -_b.x); if (_a.lengthSq() < 1e-8) _a.set(0, 0, 1).addScaledVector(_b, -_b.z); }
  _a.normalize();
  _c.crossVectors(_a, _b);
  _m1.makeBasis(_a, _b, _c);
  return out.setFromRotationMatrix(_m1);
}
