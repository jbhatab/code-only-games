// The playing surface: the curved pages, folded paper hills, woods, the river and the castle wall.
import { FIELD } from './config.js';
import { clamp } from './util.js';

export const WALL_X0 = 6.55, WALL_X1 = 7.45, WALL_TOP = 1.45;

// Hills are stacks of cut paper layers. hillK runs from 0 at the outer rim to 1 on the spine;
// each layer's edge is a contour of it, wobbled so no two hills share a shape.
export const HILL_LAYERS = [0.04, 0.37, 0.7];

function hillWobble(H, u, th) {
  return 1 + 0.08 * Math.sin(th * 3 + H.seed) + 0.05 * Math.sin(th * 5 + H.seed * 2.3) + 0.06 * Math.sin(u * 1.6 + H.seed * 0.7);
}

export function hillK(H, x, z) {
  const dx = x - H.x, dz = z - H.z;
  const u = dx * H.c + dz * H.s;
  const v = -dx * H.s + dz * H.c;
  const L = H.len * 0.5;
  const du = Math.max(0, Math.abs(u) - L);
  const d = Math.hypot(du, v);
  if (d > H.hw * 1.3) return 0;
  const th = Math.atan2(v, du * (u < 0 ? -1 : 1) + (du === 0 ? 0 : 0));
  return 1 - d / (H.hw * hillWobble(H, clamp(u, -L, L), du === 0 ? (v >= 0 ? Math.PI / 2 : -Math.PI / 2) : th));
}

export function hillStep(k) {
  let s = 0;
  for (let i = 0; i < HILL_LAYERS.length; i++) {
    const b = HILL_LAYERS[i];
    const t = clamp((k - b + 0.035) / 0.07, 0, 1);
    s += t * t * (3 - 2 * t);
  }
  return s / HILL_LAYERS.length;
}

// The outline of one layer as a closed list of [x, z] points.
export function hillContour(H, b, n = 64) {
  const L = H.len * 0.5;
  const pts = [];
  // walk round the capsule: angle about the spine end, sides straight
  const perim = 2 * H.len + 2 * Math.PI * H.hw;
  for (let i = 0; i < n; i++) {
    let t = (i / n) * perim;
    let u, th;
    if (t < H.len) { u = -L + t; th = Math.PI / 2; } else if ((t -= H.len) < Math.PI * H.hw) { u = L; th = Math.PI / 2 - t / H.hw; } else if ((t -= Math.PI * H.hw) < H.len) { u = L - t; th = -Math.PI / 2; } else { t -= H.len; u = -L; th = -Math.PI / 2 - t / H.hw; }
    const r = (1 - b) * H.hw * hillWobble(H, u, th);
    const lu = u + Math.cos(th) * r, lv = Math.sin(th) * r;
    pts.push([H.x + lu * H.c - lv * H.s, H.z + lu * H.s + lv * H.c]);
  }
  return pts;
}

export class World {
  constructor() {
    this.hills = [];     // {x, z, len, hw, h, ang, c, s}
    this.forests = [];   // {x, z, r}
    this.river = null;   // {halfW, bridges:[{z0,z1}], fords:[{z0,z1}]}
    this.sections = null; // castle wall sections, ordered by z
    this.keep = null;    // {x0, x1, z0, z1}
    this.capture = null; // {x, z, r}
    this.towers = [];    // watchtowers {x, z, r, h}
    this.rise = 1;       // how far the pop ups stand (0 flat, 1 up)
  }

  clear() {
    this.hills.length = 0;
    this.forests.length = 0;
    this.towers.length = 0;
    this.river = null;
    this.sections = null;
    this.keep = null;
    this.capture = null;
  }

  addHill(x, z, len, hw, h, ang) {
    this.hills.push({ x, z, len, hw, h, ang, c: Math.cos(ang), s: Math.sin(ang), seed: this.hills.length * 1.9 + x * 0.3 });
  }

  // The page bows up away from the spine and dips into the gutter.
  pageHeight(x) {
    const ax = Math.abs(x);
    return 0.16 * (1 - ax / 16) - 0.42 * Math.exp(-(x * x) / 1.1);
  }

  hillHeight(x, z) {
    let best = 0;
    const r = this.rise;
    if (r <= 0) return 0;
    for (let i = 0; i < this.hills.length; i++) {
      const H = this.hills[i];
      const k = hillK(H, x, z);
      if (k > 0) {
        const hh = H.h * hillStep(k);
        if (hh > best) best = hh;
      }
    }
    return best * r;
  }

  // The deck of the bridge over the river in the gutter.
  bridgeY(x) {
    const k = clamp(1 - (x / 1.9) * (x / 1.9), 0, 1);
    return 0.04 + 0.26 * Math.sqrt(k);
  }

  height(x, z) {
    let h = this.pageHeight(x) + this.hillHeight(x, z);
    const R = this.river;
    if (R && Math.abs(x) < 1.9) {
      for (let i = 0; i < R.bridges.length; i++) {
        const b = R.bridges[i];
        if (z > b.z0 && z < b.z1) h = Math.max(h, this.bridgeY(x) * this.rise + this.pageHeight(x) * (1 - this.rise));
      }
    }
    return h;
  }

  inForest(x, z) {
    for (let i = 0; i < this.forests.length; i++) {
      const f = this.forests[i];
      const dx = x - f.x, dz = z - f.z;
      if (dx * dx + dz * dz < f.r * f.r) return true;
    }
    return false;
  }

  inRiver(x, z) {
    const R = this.river;
    if (!R) return false;
    if (Math.abs(x) > R.halfW) return false;
    for (let i = 0; i < R.bridges.length; i++) {
      const b = R.bridges[i];
      if (z > b.z0 && z < b.z1) return false;
    }
    return true;
  }

  // Multiplier on walking speed at a point.
  speedAt(x, z) {
    let s = 1;
    if (this.river && Math.abs(x) < this.river.halfW) {
      let onBridge = false, ford = false;
      for (const b of this.river.bridges) if (z > b.z0 && z < b.z1) onBridge = true;
      for (const f of this.river.fords) if (z > f.z0 && z < f.z1) ford = true;
      if (!onBridge) s *= ford ? 0.75 : 0.45;
    }
    if (this.forests.length && this.inForest(x, z)) s *= 0.72;
    // Climbing a fold is slower.
    if (this.hills.length && this.hillHeight(x, z) > 0.2) s *= 0.85;
    return s;
  }

  sectionAt(z) {
    const S = this.sections;
    if (!S) return null;
    for (let i = 0; i < S.length; i++) {
      if (z >= S[i].z0 && z < S[i].z1) return S[i];
    }
    return null;
  }

  // Can a soldier of this team stand at x (in the wall band) for this z?
  wallBlocks(z, team) {
    const s = this.sectionAt(z);
    if (!s) return false;
    if (s.postern && team === 1) {
      // posterns open for the defenders only
      if (z > s.postern[0] && z < s.postern[1]) return false;
    }
    return s.alive;
  }

  // Push a point out of solid things. Returns the corrected x and z through out[].
  resolve(x, z, r, team, out) {
    if (this.sections) {
      const x0 = WALL_X0 - r, x1 = WALL_X1 + r;
      if (x > x0 && x < x1) {
        const s = this.sectionAt(z);
        if (s && this.wallBlocks(z, team)) {
          const wx0 = s.x0 - r, wx1 = s.x1 + r;
          if (x > wx0 && x < wx1) {
            x = x - wx0 < wx1 - x ? wx0 : wx1;
          }
        } else if (s) {
          // In an opening: keep off the jambs of the neighbouring solid sections.
          const idx = this.sections.indexOf(s);
          const prev = this.sections[idx - 1], next = this.sections[idx + 1];
          let lo = s.z0, hi = s.z1;
          if (s.postern && team === 1 && s.alive) { lo = s.postern[0]; hi = s.postern[1]; }
          else {
            if (!prev || !prev.alive) lo = -99;
            if (!next || !next.alive) hi = 99;
          }
          if (z < lo + r) z = lo + r;
          if (z > hi - r) z = hi - r;
        }
      }
    }
    if (this.keep) {
      const k = this.keep;
      if (x > k.x0 - r && x < k.x1 + r && z > k.z0 - r && z < k.z1 + r) {
        const dl = x - (k.x0 - r), dr = k.x1 + r - x, dt = z - (k.z0 - r), db = k.z1 + r - z;
        const m = Math.min(dl, dr, dt, db);
        if (m === dl) x = k.x0 - r; else if (m === dr) x = k.x1 + r; else if (m === dt) z = k.z0 - r; else z = k.z1 + r;
      }
    }
    for (let i = 0; i < this.towers.length; i++) {
      const t = this.towers[i];
      const dx = x - t.x, dz = z - t.z, rr = t.r + r;
      const d2 = dx * dx + dz * dz;
      if (d2 < rr * rr && d2 > 1e-6) {
        const d = Math.sqrt(d2);
        x = t.x + (dx / d) * rr;
        z = t.z + (dz / d) * rr;
      }
    }
    out[0] = clamp(x, FIELD.minX - 1.2, FIELD.maxX + 1.2);
    out[1] = clamp(z, FIELD.minZ, FIELD.maxZ);
  }

  // Openings in the castle wall a regiment of this team can use, as z centres.
  openings(team) {
    const res = [];
    if (!this.sections) return res;
    for (const s of this.sections) {
      if (!s.alive) res.push((s.z0 + s.z1) / 2);
      else if (s.postern && team === 1) res.push((s.postern[0] + s.postern[1]) / 2);
    }
    return res;
  }

  // Waypoints from a to b that respect the castle wall.
  route(ax, az, bx, bz, team, out) {
    out.length = 0;
    if (!this.sections) { out.push(bx, bz); return out; }
    const sideA = ax > WALL_X0 - 0.2 ? (ax > WALL_X1 + 0.2 ? 1 : 0) : -1;
    const sideB = bx > (WALL_X0 + WALL_X1) / 2 ? 1 : -1;
    if (sideA === 0 || sideA === sideB) {
      // already on the right side (or inside an opening)
      out.push(bx, bz);
      return out;
    }
    const opens = this.openings(team);
    if (!opens.length) {
      // No way through: stop before the wall.
      const stopX = sideA < 0 ? WALL_X0 - 0.7 : WALL_X1 + 0.7;
      out.push(stopX, clamp(bz, FIELD.minZ, FIELD.maxZ));
      return out;
    }
    let best = opens[0], bd = 1e9;
    for (const oz of opens) {
      const d = Math.abs(oz - az) + Math.abs(oz - bz);
      if (d < bd) { bd = d; best = oz; }
    }
    const nearX = sideA < 0 ? WALL_X0 - 0.9 : WALL_X1 + 0.9;
    const farX = sideA < 0 ? WALL_X1 + 0.9 : WALL_X0 - 0.9;
    out.push(nearX, best, farX, best, bx, bz);
    return out;
  }

  crossesWall(ax, bx) {
    if (!this.sections) return false;
    const mid = (WALL_X0 + WALL_X1) / 2;
    return (ax - mid) * (bx - mid) < 0;
  }
}
