// Clay sculpting at load time. Shapes are signed distance fields combined with smooth unions, warped a
// little so nothing is perfectly straight, meshed with surface nets, coloured per primitive and given
// ambient occlusion baked from the same field. The clay shader then adds lumps and fingerprint whorls.

import * as THREE from 'three';
import { noise3 } from './util.js';

// ---------- primitives: each has d(x,y,z) and a bounding box ----------
// optional rotation: rot = [yaw, pitch, roll] applied around the primitive centre

function rotMat(r) {
  if (!r) return null;
  const [y, p, ro] = r;
  const cy = Math.cos(y), sy = Math.sin(y), cp = Math.cos(p), sp = Math.sin(p), cr = Math.cos(ro), sr = Math.sin(ro);
  // R = Ry * Rx * Rz ; we store the inverse (transpose) to bring world points into local space
  const m = [
    cy * cr + sy * sp * sr, -cy * sr + sy * sp * cr, sy * cp,
    cp * sr, cp * cr, -sp,
    -sy * cr + cy * sp * sr, sy * sr + cy * sp * cr, cy * cp,
  ];
  // transpose
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
}

class Prim {
  constructor(cx, cy, cz, ext, rot) {
    this.cx = cx; this.cy = cy; this.cz = cz; this.m = rotMat(rot); this.ext = ext;
  }
  local(x, y, z, o) {
    x -= this.cx; y -= this.cy; z -= this.cz;
    const m = this.m;
    if (m) { o[0] = m[0] * x + m[1] * y + m[2] * z; o[1] = m[3] * x + m[4] * y + m[5] * z; o[2] = m[6] * x + m[7] * y + m[8] * z; }
    else { o[0] = x; o[1] = y; o[2] = z; }
    return o;
  }
  bounds() {
    const h = this.half;
    if (!h) { const e = this.ext; return [this.cx - e, this.cy - e, this.cz - e, this.cx + e, this.cy + e, this.cz + e]; }
    let ex = h[0], ey = h[1], ez = h[2];
    const m = this.m;
    if (m) {
      // world axis i from local axis j is m[j * 3 + i] (m is the inverse rotation)
      ex = Math.abs(m[0]) * h[0] + Math.abs(m[3]) * h[1] + Math.abs(m[6]) * h[2];
      ey = Math.abs(m[1]) * h[0] + Math.abs(m[4]) * h[1] + Math.abs(m[7]) * h[2];
      ez = Math.abs(m[2]) * h[0] + Math.abs(m[5]) * h[1] + Math.abs(m[8]) * h[2];
    }
    return [this.cx - ex, this.cy - ey, this.cz - ez, this.cx + ex, this.cy + ey, this.cz + ez];
  }
}
const L = [0, 0, 0];

export const P = {
  sphere(c, r) { const p = new Prim(c[0], c[1], c[2], r); p.half = [r, r, r]; p.d = (x, y, z) => Math.hypot(x - p.cx, y - p.cy, z - p.cz) - r; return p; },
  ellipsoid(c, rx, ry, rz, rot) {
    const p = new Prim(c[0], c[1], c[2], Math.max(rx, ry, rz), rot);
    p.half = [rx, ry, rz];
    p.d = (x, y, z) => {
      p.local(x, y, z, L);
      const a = L[0] / rx, b = L[1] / ry, cc = L[2] / rz;
      const k0 = Math.hypot(a, b, cc);
      const k1 = Math.hypot(a / rx, b / ry, cc / rz);
      return k1 < 1e-9 ? -Math.min(rx, ry, rz) : k0 * (k0 - 1) / k1;
    };
    return p;
  },
  box(c, hx, hy, hz, r = 0.01, rot) {
    const p = new Prim(c[0], c[1], c[2], Math.hypot(hx, hy, hz), rot);
    p.half = [hx, hy, hz];
    p.d = (x, y, z) => {
      p.local(x, y, z, L);
      const qx = Math.abs(L[0]) - hx + r, qy = Math.abs(L[1]) - hy + r, qz = Math.abs(L[2]) - hz + r;
      const ox = Math.max(qx, 0), oy = Math.max(qy, 0), oz = Math.max(qz, 0);
      return Math.hypot(ox, oy, oz) + Math.min(Math.max(qx, qy, qz), 0) - r;
    };
    return p;
  },
  capsule(a, b, r) {
    const cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2, cz = (a[2] + b[2]) / 2;
    const p = new Prim(cx, cy, cz, Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 2 + r);
    p.half = [Math.abs(b[0] - a[0]) / 2 + r, Math.abs(b[1] - a[1]) / 2 + r, Math.abs(b[2] - a[2]) / 2 + r];
    const bax = b[0] - a[0], bay = b[1] - a[1], baz = b[2] - a[2];
    const bb = bax * bax + bay * bay + baz * baz || 1e-9;
    p.d = (x, y, z) => {
      const pax = x - a[0], pay = y - a[1], paz = z - a[2];
      let h = (pax * bax + pay * bay + paz * baz) / bb; h = h < 0 ? 0 : h > 1 ? 1 : h;
      return Math.hypot(pax - bax * h, pay - bay * h, paz - baz * h) - r;
    };
    return p;
  },
  // cone between a (radius ra) and b (radius rb), rounded
  cone(a, b, ra, rb) {
    const cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2, cz = (a[2] + b[2]) / 2;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const p = new Prim(cx, cy, cz, len / 2 + Math.max(ra, rb));
    { const rm = Math.max(ra, rb); p.half = [Math.abs(b[0] - a[0]) / 2 + rm, Math.abs(b[1] - a[1]) / 2 + rm, Math.abs(b[2] - a[2]) / 2 + rm]; }
    const bax = (b[0] - a[0]) / len, bay = (b[1] - a[1]) / len, baz = (b[2] - a[2]) / len;
    p.d = (x, y, z) => {
      const pax = x - a[0], pay = y - a[1], paz = z - a[2];
      let h = pax * bax + pay * bay + paz * baz;
      const t = h / len;
      const tc = t < 0 ? 0 : t > 1 ? 1 : t;
      const r = ra + (rb - ra) * tc;
      const qx = pax - bax * h, qy = pay - bay * h, qz = paz - baz * h;
      const rad = Math.hypot(qx, qy, qz) - r;
      const cap = Math.max(-h, h - len);
      return cap > 0 ? (rad > 0 ? Math.hypot(rad, cap) : cap) : Math.max(rad, cap);
    };
    return p;
  },
  // vertical cylinder (axis y) with rounded rim
  cyl(c, r, h, round = 0.01, rot) {
    const p = new Prim(c[0], c[1], c[2], Math.hypot(r, h), rot);
    p.half = [r, h, r];
    p.d = (x, y, z) => {
      p.local(x, y, z, L);
      const dx = Math.hypot(L[0], L[2]) - r + round, dy = Math.abs(L[1]) - h + round;
      return Math.min(Math.max(dx, dy), 0) + Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) - round;
    };
    return p;
  },
  // torus in the xz plane (rotate for others)
  torus(c, R, r, rot) {
    const p = new Prim(c[0], c[1], c[2], R + r, rot);
    p.half = [R + r, r, R + r];
    p.d = (x, y, z) => { p.local(x, y, z, L); const q = Math.hypot(L[0], L[2]) - R; return Math.hypot(q, L[1]) - r; };
    return p;
  },
  // a hollow bowl-like shell: sphere shell cut by a plane
  shell(c, R, t, cutY) {
    const p = new Prim(c[0], c[1], c[2], R + t);
    p.d = (x, y, z) => {
      const d = Math.abs(Math.hypot(x - p.cx, y - p.cy, z - p.cz) - R) - t;
      return Math.max(d, y - (p.cy + cutY));
    };
    return p;
  },
  // a minus b (smooth), as one primitive so it can be unioned without carving earlier shapes
  diff(a, b, k = 0.01) {
    const p = new Prim(a.cx, a.cy, a.cz, a.ext); p.bounds = () => a.bounds();
    p.d = (x, y, z) => smax(a.d(x, y, z), -b.d(x, y, z), k);
    return p;
  },
  inter(a, b, k = 0.005) {
    const p = new Prim(a.cx, a.cy, a.cz, a.ext); p.bounds = () => a.bounds();
    p.d = (x, y, z) => smax(a.d(x, y, z), b.d(x, y, z), k);
    return p;
  },
  // custom function with explicit bounds
  fn(f, bounds) { const p = new Prim(0, 0, 0, 1); p.d = f; p.bounds = () => bounds; return p; },
};

function smin(a, b, k) {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}
function smax(a, b, k) { return -smin(-a, -b, k); }

const _c = new THREE.Color();
function hexRGB(hex) { _c.set(hex); _c.convertSRGBToLinear(); return [_c.r, _c.g, _c.b]; }

// ---------- a sculpture: ordered list of add / sub / paint ops ----------
export class Sculpt {
  constructor(opts = {}) {
    this.ops = [];
    this.warp = opts.warp ?? 0.012;       // amplitude of the hand made wobble
    this.warpF = opts.warpF ?? 2.2;       // its frequency
    this.lump = opts.lump ?? 0.004;       // small surface lumps
    this.lumpF = opts.lumpF ?? 9;
    this.seed = opts.seed ?? 1;
    this.mottle = opts.mottle ?? 0.07;
  }
  add(prim, color, k = 0.03) { this.ops.push({ t: 0, p: prim, c: hexRGB(color), k }); return this; }
  sub(prim, k = 0.015) { this.ops.push({ t: 1, p: prim, k }); return this; }
  // color only: everything within prim (d < 0, softened by soft) takes this color
  paint(prim, color, soft = 0.01) { this.ops.push({ t: 2, p: prim, c: hexRGB(color), k: soft }); return this; }
  // intersect (keep only inside prim)
  clip(prim, k = 0.005) { this.ops.push({ t: 3, p: prim, k }); return this; }

  warpPoint(x, y, z, o) {
    const w = this.warp;
    if (w > 0) {
      const f = this.warpF, s = this.seed * 7.31;
      o[0] = x + w * noise3(x * f + s, y * f, z * f);
      o[1] = y + w * noise3(x * f, y * f + s + 11.3, z * f);
      o[2] = z + w * noise3(x * f, y * f, z * f + s + 23.7);
    } else { o[0] = x; o[1] = y; o[2] = z; }
    return o;
  }

  // Each op gets a box it can matter in. Points far from every additive box skip all the work
  // (including the warp noise) and read as plain empty space at distance far.
  prepare(far) {
    this.far = far;
    const w = this.warp * 1.05;
    for (const o of this.ops) {
      const b = o.p.bounds();
      const e = (o.t === 2 ? o.k : o.k) + far;
      o.b = [b[0] - e, b[1] - e, b[2] - e, b[3] + e, b[4] + e, b[5] + e];
      o.bw = [o.b[0] - w, o.b[1] - w, o.b[2] - w, o.b[3] + w, o.b[4] + w, o.b[5] + w];
    }
    this.prepared = true;
  }

  dist(x0, y0, z0) {
    const ops = this.ops;
    if (this.prepared) {
      let any = false;
      for (let i = 0; i < ops.length; i++) {
        const o = ops[i];
        if (o.t !== 0) continue;
        const b = o.bw;
        if (x0 >= b[0] && x0 <= b[3] && y0 >= b[1] && y0 <= b[4] && z0 >= b[2] && z0 <= b[5]) { any = true; break; }
      }
      if (!any) return this.far;
    }
    const q = this.warpPoint(x0, y0, z0, W);
    const x = q[0], y = q[1], z = q[2];
    let d = 1e9;
    const cull = this.prepared;
    for (let i = 0; i < ops.length; i++) {
      const o = ops[i];
      if (cull && o.t !== 3) {
        const b = o.b;
        if (x < b[0] || x > b[3] || y < b[1] || y > b[4] || z < b[2] || z > b[5]) continue;
      }
      if (o.t === 0) d = smin(d, o.p.d(x, y, z), o.k);
      else if (o.t === 1) d = smax(d, -o.p.d(x, y, z), o.k);
      else if (o.t === 3) d = smax(d, o.p.d(x, y, z), o.k);
    }
    if (d > this.far) d = this.far;
    if (this.lump > 0) d += this.lump * noise3(x * this.lumpF + this.seed, y * this.lumpF, z * this.lumpF);
    return d;
  }

  color(x0, y0, z0, out) {
    const q = this.warpPoint(x0, y0, z0, W);
    const x = q[0], y = q[1], z = q[2];
    let best = 1e9, r = 0.8, g = 0.8, b = 0.8;
    // blend the two closest additive primitives softly
    let best2 = 1e9, r2 = r, g2 = g, b2 = b;
    const cull = this.prepared;
    for (const o of this.ops) {
      if (o.t !== 0) continue;
      if (cull) { const bb = o.b; if (x < bb[0] || x > bb[3] || y < bb[1] || y > bb[4] || z < bb[2] || z > bb[5]) continue; }
      const d = o.p.d(x, y, z);
      if (d < best) { best2 = best; r2 = r; g2 = g; b2 = b; best = d; r = o.c[0]; g = o.c[1]; b = o.c[2]; }
      else if (d < best2) { best2 = d; r2 = o.c[0]; g2 = o.c[1]; b2 = o.c[2]; }
    }
    const t = best2 < 1e8 ? Math.max(0, 0.5 - (best2 - best) / 0.02) : 0;
    r += (r2 - r) * t; g += (g2 - g) * t; b += (b2 - b) * t;
    for (const o of this.ops) {
      if (o.t !== 2) continue;
      if (cull) { const bb = o.b; if (x < bb[0] || x > bb[3] || y < bb[1] || y > bb[4] || z < bb[2] || z > bb[5]) continue; }
      const d = o.p.d(x, y, z);
      if (d < o.k) { const k = d <= 0 ? 1 : 1 - d / o.k; r += (o.c[0] - r) * k; g += (o.c[1] - g) * k; b += (o.c[2] - b) * k; }
    }
    const m = 1 + this.mottle * noise3(x * 13 + this.seed, y * 13, z * 13 + 5.1);
    out[0] = r * m; out[1] = g * m; out[2] = b * m;
    return out;
  }

  bounds(pad) {
    let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9;
    for (const o of this.ops) {
      if (o.t !== 0) continue;
      const b = o.p.bounds();
      x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); z0 = Math.min(z0, b[2]);
      x1 = Math.max(x1, b[3]); y1 = Math.max(y1, b[4]); z1 = Math.max(z1, b[5]);
    }
    return [x0 - pad, y0 - pad, z0 - pad, x1 + pad, y1 + pad, z1 + pad];
  }
}
const W = [0, 0, 0];

// ---------- surface nets mesher ----------
// cell: grid spacing. floorY: optional ground plane that darkens AO near contact.
export function meshSculpt(sc, opts = {}) {
  const cell = opts.cell || 0.02;
  const pad = cell * 4 + (sc.warp || 0) * 1.5;
  sc.prepare(Math.max(cell * 3, (opts.aoDist || Math.max(cell * 2.5, 0.03)) * 5.5));
  const bb = opts.bounds || sc.bounds(pad);
  const nx = Math.max(2, Math.ceil((bb[3] - bb[0]) / cell) + 1);
  const ny = Math.max(2, Math.ceil((bb[4] - bb[1]) / cell) + 1);
  const nz = Math.max(2, Math.ceil((bb[5] - bb[2]) / cell) + 1);
  const ox = bb[0], oy = bb[1], oz = bb[2];
  const N = nx * ny * nz;
  const F = new Float32Array(N);
  let i = 0;
  for (let k = 0; k < nz; k++) {
    const z = oz + k * cell;
    for (let j = 0; j < ny; j++) {
      const y = oy + j * cell;
      for (let ii = 0; ii < nx; ii++) {
        let d = sc.dist(ox + ii * cell, y, z);
        if (ii === 0 || jEdge(j, ny) || k === 0 || ii === nx - 1 || k === nz - 1) d = Math.max(d, cell * 0.5);
        F[i++] = d;
      }
    }
  }
  const sx = 1, sy = nx, sz = nx * ny;
  const vidx = new Int32Array(N).fill(-1);
  const pos = [];
  // vertices: one per cell with a sign change, at the mean of edge crossings
  const corner = [0, 0, 0, 0, 0, 0, 0, 0];
  const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const CO = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let ii = 0; ii < nx - 1; ii++) {
    const base = ii + j * sy + k * sz;
    let mask = 0;
    for (let c = 0; c < 8; c++) {
      const v = F[base + CO[c][0] * sx + CO[c][1] * sy + CO[c][2] * sz];
      corner[c] = v; if (v < 0) mask |= 1 << c;
    }
    if (mask === 0 || mask === 255) continue;
    let ax = 0, ay = 0, az = 0, cnt = 0;
    for (const [a, b] of EDGES) {
      const va = corner[a], vb = corner[b];
      if ((va < 0) === (vb < 0)) continue;
      const t = va / (va - vb);
      ax += CO[a][0] + (CO[b][0] - CO[a][0]) * t;
      ay += CO[a][1] + (CO[b][1] - CO[a][1]) * t;
      az += CO[a][2] + (CO[b][2] - CO[a][2]) * t;
      cnt++;
    }
    vidx[base] = pos.length / 3;
    pos.push(ox + (ii + ax / cnt) * cell, oy + (j + ay / cnt) * cell, oz + (k + az / cnt) * cell);
  }
  // faces: one quad per grid edge with a sign change
  const idx = [];
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let ii = 1; ii < nx - 1; ii++) {
    const base = ii + j * sy + k * sz;
    const v0 = F[base];
    const in0 = v0 < 0;
    // x edge
    if ((F[base + sx] < 0) !== in0) {
      const a = vidx[base - sy - sz], b = vidx[base - sz], c = vidx[base], d = vidx[base - sy];
      quad(idx, a, b, c, d, in0);
    }
    if ((F[base + sy] < 0) !== in0) {
      const a = vidx[base - sx - sz], b = vidx[base - sx], c = vidx[base], d = vidx[base - sz];
      quad(idx, a, b, c, d, in0);
    }
    if ((F[base + sz] < 0) !== in0) {
      const a = vidx[base - sx - sy], b = vidx[base - sy], c = vidx[base], d = vidx[base - sx];
      quad(idx, a, b, c, d, in0);
    }
  }
  const nv = pos.length / 3;
  const P3 = new Float32Array(pos);
  const NRM = new Float32Array(nv * 3);
  const COL = new Uint8Array(nv * 3);
  const AO = new Uint8Array(nv);
  const sample = (x, y, z) => trilinear(F, nx, ny, nz, ox, oy, oz, cell, x, y, z);
  const col = [0, 0, 0];
  const aoDist = opts.aoDist || Math.max(cell * 2.5, 0.03);
  const floorY = opts.floorY;
  const extra = opts.occluder;
  for (let v = 0; v < nv; v++) {
    let x = P3[v * 3], y = P3[v * 3 + 1], z = P3[v * 3 + 2];
    const e = cell * 0.5;
    let gx = sample(x + e, y, z) - sample(x - e, y, z);
    let gy = sample(x, y + e, z) - sample(x, y - e, z);
    let gz = sample(x, y, z + e) - sample(x, y, z - e);
    const gl = Math.hypot(gx, gy, gz) || 1;
    gx /= gl; gy /= gl; gz /= gl;
    // snap onto the surface
    const d0 = sample(x, y, z);
    x -= gx * d0; y -= gy * d0; z -= gz * d0;
    P3[v * 3] = x; P3[v * 3 + 1] = y; P3[v * 3 + 2] = z;
    NRM[v * 3] = gx; NRM[v * 3 + 1] = gy; NRM[v * 3 + 2] = gz;
    // ambient occlusion from the field itself (and an optional floor / outside occluder)
    let occ = 0, wsum = 0;
    for (let s = 1; s <= 5; s++) {
      const h = aoDist * s;
      const px = x + gx * h, py = y + gy * h, pz = z + gz * h;
      let d = sample(px, py, pz);
      if (floorY !== undefined) d = Math.min(d, py - floorY);
      if (extra) d = Math.min(d, extra(px, py, pz));
      const w = 1 / (1 << (s - 1));
      occ += w * Math.max(0, h - d) / h; wsum += w;
    }
    const ao = Math.max(0.12, 1 - 1.25 * occ / wsum);
    AO[v] = Math.round(ao * 255);
    sc.color(x, y, z, col);
    COL[v * 3] = Math.min(255, Math.round(Math.sqrt(Math.max(0, col[0])) * 255));
    COL[v * 3 + 1] = Math.min(255, Math.round(Math.sqrt(Math.max(0, col[1])) * 255));
    COL[v * 3 + 2] = Math.min(255, Math.round(Math.sqrt(Math.max(0, col[2])) * 255));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P3, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(NRM, 3));
  g.setAttribute('color', new THREE.BufferAttribute(COL, 3, true));
  g.setAttribute('ao', new THREE.BufferAttribute(AO, 1, true));
  g.setIndex(nv > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}
function jEdge(j, ny) { return j === 0 || j === ny - 1; }

function quad(idx, a, b, c, d, flip) {
  if (a < 0 || b < 0 || c < 0 || d < 0) return;
  if (flip) idx.push(a, b, c, a, c, d); else idx.push(a, c, b, a, d, c);
}

function trilinear(F, nx, ny, nz, ox, oy, oz, cell, x, y, z) {
  let fx = (x - ox) / cell, fy = (y - oy) / cell, fz = (z - oz) / cell;
  if (fx < 0 || fy < 0 || fz < 0 || fx >= nx - 1 || fy >= ny - 1 || fz >= nz - 1) return cell * 3;
  const ix = fx | 0, iy = fy | 0, iz = fz | 0;
  fx -= ix; fy -= iy; fz -= iz;
  const sy = nx, sz = nx * ny;
  const b = ix + iy * sy + iz * sz;
  const c000 = F[b], c100 = F[b + 1], c010 = F[b + sy], c110 = F[b + 1 + sy];
  const c001 = F[b + sz], c101 = F[b + 1 + sz], c011 = F[b + sy + sz], c111 = F[b + 1 + sy + sz];
  const x00 = c000 + (c100 - c000) * fx, x10 = c010 + (c110 - c010) * fx, x01 = c001 + (c101 - c001) * fx, x11 = c011 + (c111 - c011) * fx;
  const y0 = x00 + (x10 - x00) * fy, y1 = x01 + (x11 - x01) * fy;
  return y0 + (y1 - y0) * fz;
}

// ---------- the clay shader ----------
// Lumpy surface tooth and fingerprint whorls are evaluated in object space and turned into a bump.
const CLAY_PARS = `
  varying vec3 vClayPos;
  varying float vAO;
  uniform float uPrint;
  uniform float uPrintScale;
  uniform float uWet;
  float h31(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  vec3 h33(vec3 p) { return vec3(h31(p), h31(p + 17.13), h31(p + 41.7)); }
  float vn(vec3 p) {
    vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  float clayH(vec3 p, out float printMask) {
    float h = vn(p * 26.0) * 0.6 + vn(p * 63.0) * 0.25;
    // one possible fingerprint per cell, drawn as distorted rings around a whorl centre
    vec3 q = p * (3.2 / uPrintScale);
    vec3 cell = floor(q);
    vec3 f = fract(q);
    vec3 c = 0.25 + 0.5 * h33(cell);
    vec3 dv = f - c;
    float d = length(dv.xy * vec2(1.0, 1.35)) + 0.6 * abs(dv.z);
    float has = step(0.45, h31(cell + 3.1));
    float ang = atan(dv.y, dv.x);
    float ridge = sin(d * 115.0 + vn(q * 9.0) * 4.0 + ang * 0.5);
    float fw = fwidth(d * 115.0);
    float fade = 1.0 - smoothstep(0.8, 2.4, fw);
    printMask = has * smoothstep(0.34, 0.12, d) * fade;
    h += ridge * printMask * 0.55 * uPrint;
    // thumb pressed dent under the print
    h -= has * smoothstep(0.36, 0.0, d) * 0.5;
    return h;
  }
  vec3 bumpNormal(vec3 surf_pos, vec3 surf_norm, float hgt, float strength) {
    vec3 vSigmaX = normalize(dFdx(surf_pos));
    vec3 vSigmaY = normalize(dFdy(surf_pos));
    vec3 vN = surf_norm;
    vec3 R1 = cross(vSigmaY, vN);
    vec3 R2 = cross(vN, vSigmaX);
    float fDet = dot(vSigmaX, R1);
    vec2 dH = vec2(dFdx(hgt), dFdy(hgt)) * strength;
    vec3 vGrad = sign(fDet) * (dH.x * R1 + dH.y * R2);
    return normalize(abs(fDet) * vN - vGrad);
  }
`;

export function clayMaterial(opts = {}) {
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: opts.rough ?? 0.62,
    metalness: 0,
    color: opts.color ?? 0xffffff,
    emissive: opts.emissive ?? 0x000000,
    side: opts.side ?? THREE.FrontSide,
    transparent: !!opts.transparent,
    envMapIntensity: opts.env ?? 0.55,
  });
  const uniforms = { uPrint: { value: opts.print ?? 1 }, uPrintScale: { value: opts.printScale ?? 1 }, uWet: { value: opts.wet ?? 0 } };
  m.userData.uniforms = uniforms;
  const bump = (opts.bump ?? 0.06).toFixed(5);
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float ao;
        varying vec3 vClayPos;
        varying float vAO;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vClayPos = position;
        #ifdef USE_INSTANCING
          vClayPos += vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]) * 0.37;
        #endif
        vAO = ao;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        ${CLAY_PARS}`)
      .replace('#include <color_fragment>', `#if defined( USE_COLOR )
          diffuseColor.rgb *= vColor.rgb * vColor.rgb;
        #endif`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        float pm;
        float hh = clayH(vClayPos, pm);
        normal = bumpNormal(-vViewPosition, normal, hh, ${bump});`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor - uWet * 0.35 + 0.08 * (vn(vClayPos * 40.0) - 0.5), 0.08, 1.0);`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        float aoK = vAO;
        reflectedLight.indirectDiffuse *= aoK;
        reflectedLight.indirectSpecular *= aoK;
        reflectedLight.directDiffuse *= mix(0.55, 1.0, aoK);
        reflectedLight.directSpecular *= mix(0.4, 1.0, aoK);
        // clay scatters a little warm light into its shadows
        reflectedLight.indirectDiffuse += diffuseColor.rgb * diffuseColor.rgb * vec3(0.10, 0.05, 0.02) * aoK;`);
  };
  m.customProgramCacheKey = () => 'clay' + bump;
  return m;
}

// merge geometries that share the clay attributes (position, normal, color, ao)
export function mergeClay(list) {
  let nv = 0, ni = 0;
  for (const g of list) { nv += g.attributes.position.count; ni += g.index.count; }
  const P3 = new Float32Array(nv * 3), N3 = new Float32Array(nv * 3), C3 = new Uint8Array(nv * 3), A1 = new Uint8Array(nv);
  const I = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let vo = 0, io = 0;
  for (const g of list) {
    const n = g.attributes.position.count;
    P3.set(g.attributes.position.array, vo * 3);
    N3.set(g.attributes.normal.array, vo * 3);
    C3.set(g.attributes.color.array, vo * 3);
    A1.set(g.attributes.ao.array, vo);
    const ix = g.index.array;
    for (let k = 0; k < ix.length; k++) I[io + k] = ix[k] + vo;
    vo += n; io += ix.length;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P3, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(N3, 3));
  g.setAttribute('color', new THREE.BufferAttribute(C3, 3, true));
  g.setAttribute('ao', new THREE.BufferAttribute(A1, 1, true));
  g.setIndex(new THREE.BufferAttribute(I, 1));
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

// transform a clay geometry in place (position and normal)
export function transformClay(g, m4) {
  g.applyMatrix4(m4);
  return g;
}
