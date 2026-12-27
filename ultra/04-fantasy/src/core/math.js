// Small math helpers shared by the simulation and the visuals. Nothing here allocates per call.

export const TAU = Math.PI * 2;
export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export const invLerp = (a, b, x) => clamp((x - a) / (b - a), 0, 1);
export const smoothstep = (a, b, x) => {
  const t = invLerp(a, b, x);
  return t * t * (3 - 2 * t);
};
export const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
export const wrapAngle = (a) => {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
};
export const dampAngle = (a, b, k, dt) => a + wrapAngle(b - a) * (1 - Math.exp(-k * dt));

export const easeOutCubic = (t) => 1 - (1 - t) * (1 - t) * (1 - t);
export const easeInCubic = (t) => t * t * t;
export const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const easeOutQuad = (t) => 1 - (1 - t) * (1 - t);
export const easeInQuad = (t) => t * t;
export const easeInOutSine = (t) => -(Math.cos(Math.PI * t) - 1) / 2;
export const easeOutBack = (t, s = 1.70158) => 1 + (s + 1) * Math.pow(t - 1, 3) + s * Math.pow(t - 1, 2);
export const easeInBack = (t, s = 1.70158) => (s + 1) * t * t * t - s * t * t;

// Seeded random numbers (mulberry32).
export function makeRng(seed) {
  let a = seed >>> 0;
  const r = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  r.range = (lo, hi) => lo + (hi - lo) * r();
  r.pick = (arr) => arr[Math.floor(r() * arr.length)];
  r.sign = () => (r() < 0.5 ? -1 : 1);
  return r;
}

function hash1(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}
function hash3(x, y, z) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453123;
  return s - Math.floor(s);
}

// Smooth value noise in [-1, 1].
export function noise1(x) {
  const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
  return lerp(hash1(i), hash1(i + 1), u) * 2 - 1;
}

export function noise3(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), uz = fz * fz * (3 - 2 * fz);
  const a = lerp(hash3(ix, iy, iz), hash3(ix + 1, iy, iz), ux);
  const b = lerp(hash3(ix, iy + 1, iz), hash3(ix + 1, iy + 1, iz), ux);
  const c = lerp(hash3(ix, iy, iz + 1), hash3(ix + 1, iy, iz + 1), ux);
  const d = lerp(hash3(ix, iy + 1, iz + 1), hash3(ix + 1, iy + 1, iz + 1), ux);
  return lerp(lerp(a, b, uy), lerp(c, d, uy), uz) * 2 - 1;
}

export function fbm3(x, y, z, oct = 4) {
  let s = 0, a = 0.5, f = 1;
  for (let i = 0; i < oct; i++) {
    s += a * noise3(x * f, y * f, z * f);
    f *= 2.03;
    a *= 0.5;
  }
  return s;
}

// A damped spring on a scalar. omega is the stiffness in radians per second, zeta the damping ratio.
export class Spring {
  constructor(x = 0, omega = 8, zeta = 1) {
    this.x = x;
    this.v = 0;
    this.omega = omega;
    this.zeta = zeta;
  }
  update(target, dt) {
    const w = this.omega;
    this.v += (-2 * this.zeta * w * this.v - w * w * (this.x - target)) * dt;
    this.x += this.v * dt;
    return this.x;
  }
}

// The same spring on three components at once, kept on plain numbers so it never allocates.
export class Spring3 {
  constructor(omega = 6, zeta = 1) {
    this.x = 0; this.y = 0; this.z = 0;
    this.vx = 0; this.vy = 0; this.vz = 0;
    this.omega = omega;
    this.zeta = zeta;
  }
  set(v) {
    this.x = v.x; this.y = v.y; this.z = v.z;
    this.vx = this.vy = this.vz = 0;
    return this;
  }
  update(t, dt) {
    const w = this.omega, c = 2 * this.zeta * w, k = w * w;
    this.vx += (-c * this.vx - k * (this.x - t.x)) * dt;
    this.vy += (-c * this.vy - k * (this.y - t.y)) * dt;
    this.vz += (-c * this.vz - k * (this.z - t.z)) * dt;
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.z += this.vz * dt;
    return this;
  }
  get(out) {
    return out.set(this.x, this.y, this.z);
  }
}

// Point in polygon (xz pairs, flat array) by ray crossing.
export function pointInPoly(poly, x, z) {
  let inside = false;
  const n = poly.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[i * 2], zi = poly[i * 2 + 1], xj = poly[j * 2], zj = poly[j * 2 + 1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

// Distance from a point to the polygon edge (positive), with the closest point written into out[0], out[1].
export function polyEdgeDist(poly, x, z, out) {
  let best = Infinity;
  const n = poly.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ax = poly[j * 2], az = poly[j * 2 + 1], bx = poly[i * 2], bz = poly[i * 2 + 1];
    const ex = bx - ax, ez = bz - az;
    const l2 = ex * ex + ez * ez || 1e-9;
    let t = ((x - ax) * ex + (z - az) * ez) / l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const px = ax + ex * t, pz = az + ez * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < best) {
      best = d;
      if (out) { out[0] = px; out[1] = pz; }
    }
  }
  return best;
}

// Closest parameter on segment ab to point p (all THREE.Vector3-like).
export function segT(ax, ay, az, bx, by, bz, px, py, pz) {
  const ex = bx - ax, ey = by - ay, ez = bz - az;
  const l2 = ex * ex + ey * ey + ez * ez || 1e-9;
  const t = ((px - ax) * ex + (py - ay) * ey + (pz - az) * ez) / l2;
  return t < 0 ? 0 : t > 1 ? 1 : t;
}
