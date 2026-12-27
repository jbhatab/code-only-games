// The shape of the world as one signed field: F(p) > 0 is water, F(p) < 0 is rock.
// A sunlit shelf with a trench cut into it. The trench wall steps inward at ledges,
// narrows to a throat and opens into a great cavern on the hadal floor.

import { clamp, smoothstep, fbm2, fbm3, noise3, noise2 } from './util.js';

export const SURFACE_Y = 0;
export const FLOOR_Y = -372;
export const Z_SCALE = 1.45; // the trench is longer along z

// Depth zones in world units, with the depth in metres shown to the player.
export const ZONES = [
  { id: 0, name: 'Sunlit Shelf', top: 0, bottom: -100 },
  { id: 1, name: 'Twilight Slope', top: -100, bottom: -192 },
  { id: 2, name: 'Midnight Trench', top: -192, bottom: -288 },
  { id: 3, name: 'Hadal Floor', top: -288, bottom: -400 },
];
const DEPTH_KEYS = [[0, 0], [-100, 200], [-192, 1000], [-288, 3000], [-380, 6200], [-420, 7600]];

export function metres(y) {
  if (y >= 0) return 0;
  for (let i = 1; i < DEPTH_KEYS.length; i++) {
    const a = DEPTH_KEYS[i - 1], b = DEPTH_KEYS[i];
    if (y >= b[0]) return a[1] + (b[1] - a[1]) * (a[0] - y) / (a[0] - b[0]);
  }
  return DEPTH_KEYS[DEPTH_KEYS.length - 1][1];
}
export function yForMetres(m) {
  for (let i = 1; i < DEPTH_KEYS.length; i++) {
    const a = DEPTH_KEYS[i - 1], b = DEPTH_KEYS[i];
    if (m <= b[1]) return a[0] + (b[0] - a[0]) * (m - a[1]) / (b[1] - a[1]);
  }
  return -420;
}
export function zoneAt(y) {
  if (y > -100) return 0;
  if (y > -192) return 1;
  if (y > -288) return 2;
  return 3;
}
// Continuous zone coordinate (0..3) used to blend looks and sounds.
export function zoneBlend(y) {
  if (y > -88) return 0;
  if (y > -112) return (-88 - y) / 24;
  if (y > -182) return 1;
  if (y > -202) return 1 + (-182 - y) / 20;
  if (y > -278) return 2;
  if (y > -298) return 2 + (-278 - y) / 20;
  return 3;
}

// Trench axis meanders as it goes down.
export function axisX(y) { return 9 * Math.sin(y * 0.013 + 0.4) - 9 * Math.sin(0.4); }
export function axisZ(y) { return 16 * Math.sin(y * 0.0085 + 1.1) - 16 * Math.sin(1.1); }

const D = (a, b, y) => smoothstep(0, 1, (a - y) / (a - b)); // 0 above a, 1 below b (a > b)

// Wall radius of the trench hole at depth y (in x units; z is stretched by Z_SCALE).
export function wallR(y) {
  let w = 61 + (y + 42) * 0.015;
  w -= 11 * D(-104, -114, y);
  w -= 3 * D(-150, -157, y);
  w -= 11 * D(-191, -201, y);
  w -= 3 * D(-238, -246, y);
  w -= 5 * D(-262, -286, y);
  w += 47 * D(-292, -342, y);
  return w;
}

export const LANTERN = { x: axisX(-360) + 4, y: -350, z: axisZ(-360) - 6 };
// Hydrothermal vents on the cavern floor, ringed around the Lantern.
export const VENTS = [0.5, 1.9, 3.3, 4.4, 5.6].map((a, i) => {
  const r = 34 + (i % 2) * 12;
  return { x: LANTERN.x + Math.cos(a) * r, z: LANTERN.z + Math.sin(a) * r * 1.3, h: 7 + (i % 3) * 2, r: 26 + i * 3, y: 0 };
});

function shelfBase(rho) {
  let h = -33 + (rho - 62) * 0.055;
  h -= 7 * smoothstep(84, 62, rho);
  h += Math.min(Math.max(0, rho - 182) * 0.9, 18);
  return h;
}
export function shelfH(x, z) {
  const ex = x - axisX(-35), ez = (z - axisZ(-35)) / Z_SCALE;
  const rho = Math.sqrt(ex * ex + ez * ez);
  let h = shelfBase(rho);
  h += fbm2(x * 0.019 + 3.1, z * 0.019 - 1.7, 3) * 4.5;
  // a few soft rubble mounds and outcrops
  const n = noise2(x * 0.032 + 11, z * 0.032 - 4);
  h += smoothstep(0.2, 0.9, n) * 3.6;
  return h;
}
export function floorH(x, z) {
  let h = FLOOR_Y + fbm2(x * 0.03 + 7, z * 0.03 + 2, 3) * 4;
  const dx = x - LANTERN.x, dz = z - LANTERN.z;
  h += 15 * Math.exp(-(dx * dx + dz * dz) / 70);
  h += 5 * Math.exp(-(dx * dx + dz * dz) / 600);
  for (let i = 0; i < VENTS.length; i++) {
    const v = VENTS[i];
    const vx = x - v.x, vz = z - v.z;
    h += v.h * Math.exp(-(vx * vx + vz * vz) / v.r);
  }
  return h;
}

function smax(a, b, k) {
  const h = clamp(0.5 + 0.5 * (b - a) / k, 0, 1);
  return a * (1 - h) + b * h + k * h * (1 - h);
}
function smin(a, b, k) {
  const h = clamp(0.5 + 0.5 * (b - a) / k, 0, 1);
  return b * (1 - h) + a * h - k * h * (1 - h);
}

// Base field without fine noise (used for the mesh profile and cheap queries).
export function fieldBase(x, y, z) {
  const ex = x - axisX(y), ez = (z - axisZ(y)) / Z_SCALE;
  const rho = Math.sqrt(ex * ex + ez * ez);
  const fs = y > -75 ? y - shelfH(x, z) : y + 33;
  const fh = wallR(y) - rho;
  const fw = smax(fs, fh, 6);
  const ff = y < -318 ? y - floorH(x, z) : y - FLOOR_Y;
  return smin(fw, ff, 10);
}

// Rock detail amplitude by depth: soft sand on top, craggy walls below.
function rockAmp(y) {
  if (y > -36) return 1.0;
  if (y > -50) return 1.0 + (-36 - y) / 14 * 4.0;
  if (y > -360) return 5.0;
  return 5.0 - (-360 - y) / 12 * 3.6;
}

export function field(x, y, z) {
  const b = fieldBase(x, y, z);
  if (b > 14 || b < -14) return b; // far from the surface: skip the detail
  const a = rockAmp(y);
  const rough = (a - 1) / 4; // 0 on sand, 1 on rock walls
  const n1 = fbm3(x * 0.035, y * 0.06, z * 0.035, 3);
  if (rough <= 0) return b + n1 * 0.9;
  // stratified, ridged rock
  // ridges with rounded crests (a smooth absolute value), so rock reads as weathered stone
  const nr = noise3(x * 0.08 + 5, y * 0.16, z * 0.08 - 3);
  const r = 1 - Math.sqrt(nr * nr + 0.025);
  const strata = Math.sin(y * 0.9 + n1 * 5) * 0.35;
  return b + a * n1 * 0.9 + rough * a * ((r - 0.6) * 0.45 + strata * 0.4);
}

// Cheap version for creatures: base field plus one octave.
export function fieldCheap(x, y, z) {
  const b = fieldBase(x, y, z);
  if (b > 12) return b;
  return b + rockAmp(y) * noise3(x * 0.035, y * 0.06, z * 0.035) * 0.45;
}

// Gradient by central differences into out {x,y,z}; returns the magnitude.
export function gradient(fn, x, y, z, out, e = 0.35) {
  const gx = fn(x + e, y, z) - fn(x - e, y, z);
  const gy = fn(x, y + e, z) - fn(x, y - e, z);
  const gz = fn(x, y, z + e) - fn(x, y, z - e);
  const l = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1e-6;
  out.x = gx / l; out.y = gy / l; out.z = gz / l;
  return l / (2 * e);
}

// Approximate distance to rock (field divided by its slope).
const _g = { x: 0, y: 0, z: 0 };
export function distance(x, y, z, out) {
  const f = field(x, y, z);
  const m = gradient(field, x, y, z, out || _g);
  return f / Math.max(m, 0.3);
}

// March straight down from yStart; returns the surface y (or null).
export function dropTo(x, z, yStart, yEnd, fn = field) {
  let prev = fn(x, yStart, z), py = yStart;
  for (let y = yStart - 1; y >= yEnd; y -= 1) {
    const f = fn(x, y, z);
    if (f < 0 && prev >= 0) {
      let a = y, b = py;
      for (let i = 0; i < 12; i++) {
        const m = (a + b) * 0.5;
        if (fn(x, m, z) < 0) a = m; else b = m;
      }
      return (a + b) * 0.5;
    }
    prev = f; py = y;
  }
  return null;
}

// March outward from the trench axis at depth y and angle th until rock.
export function castToWall(th, y, out) {
  const cx = axisX(y), cz = axisZ(y);
  const dx = Math.cos(th), dz = Math.sin(th) * Z_SCALE;
  let prev = 1, pr = 0;
  for (let r = 2; r < 260; r += 0.75) {
    const f = field(cx + dx * r, y, cz + dz * r);
    if (f < 0 && prev >= 0) {
      let a = pr, b = r;
      for (let i = 0; i < 12; i++) {
        const m = (a + b) * 0.5;
        if (field(cx + dx * m, y, cz + dz * m) < 0) b = m; else a = m;
      }
      out.x = cx + dx * a; out.y = y; out.z = cz + dz * a;
      return true;
    }
    prev = f; pr = r;
  }
  return false;
}
