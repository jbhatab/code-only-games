// Small math helpers, a seeded random generator and 2D simplex noise.
// Everything here is allocation free so it can run inside hot loops.

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const saturate = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const wrapAngle = (a) => {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
};
export const damp = (current, target, rate, dt) => current + (target - current) * (1 - Math.exp(-rate * dt));

// Mulberry32: tiny, fast, good enough for procedural placement.
export function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Integer hash to [0,1).
export function hash2(x, y) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// 2D simplex noise with a fixed permutation built from a seed.
const perm = new Uint8Array(512);
const NG = 32;
const gradX = new Float32Array(NG);
const gradY = new Float32Array(NG);
{
  // unit gradients at evenly spread angles, offset so none lines up with the simplex grid
  for (let i = 0; i < NG; i++) {
    const a = ((i + 0.37) / NG) * Math.PI * 2;
    gradX[i] = Math.cos(a); gradY[i] = Math.sin(a);
  }
  const r = rng(1337);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    const t = p[i]; p[i] = p[j]; p[j] = t;
  }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
}
const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;

export function noise2(xin, yin) {
  const s = (xin + yin) * F2;
  const i = Math.floor(xin + s);
  const j = Math.floor(yin + s);
  const t = (i + j) * G2;
  const x0 = xin - (i - t);
  const y0 = yin - (j - t);
  let i1, j1;
  if (x0 > y0) { i1 = 1; j1 = 0; } else { i1 = 0; j1 = 1; }
  const x1 = x0 - i1 + G2;
  const y1 = y0 - j1 + G2;
  const x2 = x0 - 1 + 2 * G2;
  const y2 = y0 - 1 + 2 * G2;
  const ii = i & 255;
  const jj = j & 255;
  let n0 = 0, n1 = 0, n2 = 0;
  let t0 = 0.5 - x0 * x0 - y0 * y0;
  if (t0 > 0) {
    const gi = perm[ii + perm[jj]] % NG;
    t0 *= t0;
    n0 = t0 * t0 * (gradX[gi] * x0 + gradY[gi] * y0);
  }
  let t1 = 0.5 - x1 * x1 - y1 * y1;
  if (t1 > 0) {
    const gi = perm[ii + i1 + perm[jj + j1]] % NG;
    t1 *= t1;
    n1 = t1 * t1 * (gradX[gi] * x1 + gradY[gi] * y1);
  }
  let t2 = 0.5 - x2 * x2 - y2 * y2;
  if (t2 > 0) {
    const gi = perm[ii + 1 + perm[jj + 1]] % NG;
    t2 *= t2;
    n2 = t2 * t2 * (gradX[gi] * x2 + gradY[gi] * y2);
  }
  return 70 * (n0 + n1 + n2); // about -1..1
}

export function fbm2(x, y, oct, lac = 2.03, gain = 0.5) {
  let a = 1, f = 1, s = 0, n = 0;
  for (let o = 0; o < oct; o++) {
    s += a * noise2(x * f, y * f);
    n += a;
    a *= gain;
    f *= lac;
  }
  return s / n;
}

// Ridged noise: sharp crests, used for mountain ridges and rock strata.
export function ridged2(x, y, oct) {
  let a = 1, f = 1, s = 0, n = 0;
  for (let o = 0; o < oct; o++) {
    const v = 1 - Math.abs(noise2(x * f, y * f));
    s += a * v * v;
    n += a;
    a *= 0.5;
    f *= 2.1;
  }
  return s / n;
}

export function safeStorage() {
  const mem = {};
  return {
    get(k) {
      try { const v = window.localStorage.getItem(k); return v; } catch (e) { return mem[k] ?? null; }
    },
    set(k, v) {
      try { window.localStorage.setItem(k, v); } catch (e) { mem[k] = v; }
    },
  };
}
