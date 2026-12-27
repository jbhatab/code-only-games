// Small shared helpers: math, seeded randomness, springs.

export const TAU = Math.PI * 2;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => t * t * (3 - 2 * t);
export const easeOut = (t) => 1 - (1 - t) * (1 - t);
export const easeIn = (t) => t * t;
export const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t));
export const easeOutBack = (t) => {
  const c = 1.6;
  const u = t - 1;
  return 1 + (c + 1) * u * u * u + c * u * u;
};
export const sign = (v) => (v < 0 ? -1 : 1);
export const wrapAngle = (a) => {
  while (a > Math.PI) a -= TAU;
  while (a < -Math.PI) a += TAU;
  return a;
};

// Deterministic generator (mulberry32) so the simulation replays the same way.
export class Rng {
  constructor(seed = 1) { this.s = seed >>> 0; }
  next() {
    let t = (this.s += 0x6d2b79f5) >>> 0;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a, b) { return a + (b - a) * this.next(); }
  int(a, b) { return Math.floor(this.range(a, b + 1)); }
  chance(p) { return this.next() < p; }
  pick(arr) { return arr[Math.floor(this.next() * arr.length) % arr.length]; }
}

// Second order spring (critically tunable): f = frequency in Hz, z = damping ratio.
export class Spring {
  constructor(v = 0, f = 6, z = 0.7) {
    this.v = v; this.vel = 0; this.target = v;
    this.set(f, z);
  }
  set(f, z) { const w = TAU * f; this.k = w * w; this.c = 2 * z * w; return this; }
  step(dt) {
    // semi implicit Euler, two half steps for stability with stiff springs
    const h = dt * 0.5;
    for (let i = 0; i < 2; i++) {
      const a = this.k * (this.target - this.v) - this.c * this.vel;
      this.vel += a * h;
      this.v += this.vel * h;
    }
    return this.v;
  }
  snap(v) { this.v = v; this.target = v; this.vel = 0; }
}

// 1D value noise for small procedural wobble on the CPU side.
const PERM = new Float32Array(512);
{
  const r = new Rng(9137);
  for (let i = 0; i < 512; i++) PERM[i] = r.next();
}
export function noise1(x) {
  const i = Math.floor(x);
  const f = x - i;
  const a = PERM[i & 511];
  const b = PERM[(i + 1) & 511];
  return a + (b - a) * f * f * (3 - 2 * f);
}

// Safe local storage wrapper: storage can be refused inside a sandboxed frame.
export const store = {
  get(k, d) {
    try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; }
  },
  set(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignored */ }
  },
};
