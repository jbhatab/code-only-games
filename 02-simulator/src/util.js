// Small math helpers shared by the simulation and the view.

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => t * t * (3 - 2 * t);
export const smoothstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const damp = (a, b, lambda, dt) => b + (a - b) * Math.exp(-lambda * dt);
export const TAU = Math.PI * 2;

// Deterministic random numbers so runs and staged scenes repeat.
export function rng(seed) {
  let a = seed >>> 0;
  const f = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  f.range = (a0, b0) => a0 + (b0 - a0) * f();
  f.int = (n) => Math.floor(f() * n);
  f.pick = (arr) => arr[Math.floor(f() * arr.length)];
  f.seed = (s) => { a = s >>> 0; };
  return f;
}

// Integer hash to [0,1).
export function hash3(x, y, z) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(z | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// Smooth value noise in [-1,1].
export function noise3(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const a = hash3(xi, yi, zi), b = hash3(xi + 1, yi, zi), c = hash3(xi, yi + 1, zi), d = hash3(xi + 1, yi + 1, zi);
  const e = hash3(xi, yi, zi + 1), f = hash3(xi + 1, yi, zi + 1), g = hash3(xi, yi + 1, zi + 1), h = hash3(xi + 1, yi + 1, zi + 1);
  const x1 = a + (b - a) * u, x2 = c + (d - c) * u, x3 = e + (f - e) * u, x4 = g + (h - g) * u;
  const y1 = x1 + (x2 - x1) * v, y2 = x3 + (x4 - x3) * v;
  return (y1 + (y2 - y1) * w) * 2 - 1;
}

export function fbm3(x, y, z, oct = 3) {
  let s = 0, a = 0.5, f = 1;
  for (let i = 0; i < oct; i++) { s += a * noise3(x * f, y * f, z * f); f *= 2.03; a *= 0.5; }
  return s;
}

// A fixed size ring of event records, reused so nothing allocates during play.
export class EventRing {
  constructor(n = 256) {
    this.items = [];
    for (let i = 0; i < n; i++) this.items.push({ type: '', x: 0, y: 0, z: 0, a: 0, b: 0, s: '', ref: null });
    this.head = 0; this.count = 0; this.n = n;
  }
  push(type, x = 0, y = 0, z = 0, a = 0, b = 0, s = '', ref = null) {
    const e = this.items[(this.head + this.count) % this.n];
    if (this.count < this.n) this.count++; else this.head = (this.head + 1) % this.n;
    e.type = type; e.x = x; e.y = y; e.z = z; e.a = a; e.b = b; e.s = s; e.ref = ref;
    return e;
  }
  // visit and clear
  drain(fn) {
    while (this.count > 0) { const e = this.items[this.head]; this.head = (this.head + 1) % this.n; this.count--; fn(e); }
  }
}
