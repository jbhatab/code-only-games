// Geometry builders for the ruins: floating islands, stairs, columns, arches, trees and rocks.
// Every builder returns an indexed BufferGeometry carrying the painted attributes (acol, aprm).
import * as THREE from 'three';
import { mergeGeometries, mergeVertices as mergeVerts } from 'three/addons/utils/BufferGeometryUtils.js';
import { noise3, fbm3, makeRng } from '../core/math.js';
import { paintGeometry } from '../render/paint.js';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();

export const COL = {
  stone: new THREE.Color('#bba88e'),
  stoneDark: new THREE.Color('#8f8073'),
  rock: new THREE.Color('#8a7c72'),
  rockDeep: new THREE.Color('#5e5568'),
  moss: new THREE.Color('#6e8b3d'),
  bark: new THREE.Color('#5a4537'),
  blossom: new THREE.Color('#f3cfd8'),
  blossom2: new THREE.Color('#fff0e2'),
  leaf: new THREE.Color('#7f9a48'),
  gold: new THREE.Color('#ffc94a'),
  marble: new THREE.Color('#d8cbb6'),
};

export function xf(geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  _e.set(rx, ry, rz);
  _q.setFromEuler(_e);
  _m.compose(_v.set(x, y, z), _q, _s.set(sx, sy, sz));
  geo.applyMatrix4(_m);
  return geo;
}

export function merge(list) {
  const clean = list.map((g) => {
    if (!g.index) g = indexify(g);
    for (const k of Object.keys(g.attributes)) {
      if (!['position', 'normal', 'acol', 'aprm'].includes(k)) g.deleteAttribute(k);
    }
    return g;
  });
  const out = mergeGeometries(clean, false);
  out.computeBoundingSphere();
  return out;
}

function indexify(g) {
  const n = g.attributes.position.count;
  const idx = new Uint32Array(n);
  for (let i = 0; i < n; i++) idx[i] = i;
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

// Join vertices that share a position so displacement cannot tear faces apart.
export function weld(geo) {
  for (const k of Object.keys(geo.attributes)) if (k !== 'position') geo.deleteAttribute(k);
  const w = mergeVerts(geo.index ? geo : geo, 1e-4);
  geo.setAttribute('position', w.attributes.position);
  geo.setIndex(w.index);
  return geo;
}

// Push vertices along their normals by layered noise, then rebuild the normals.
export function roughen(geo, amp, freq, seed = 0) {
  weld(geo);
  const p = geo.attributes.position;
  geo.computeVertexNormals();
  const n = geo.attributes.normal;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const d = fbm3(x * freq + seed, y * freq, z * freq - seed, 3) * amp;
    p.setXYZ(i, x + n.getX(i) * d, y + n.getY(i) * d, z + n.getZ(i) * d);
  }
  geo.computeVertexNormals();
  return geo;
}

// Per vertex colour and params from a function of position and normal.
export function paintBy(geo, fn) {
  const p = geo.attributes.position, nrm = geo.attributes.normal;
  const n = p.count;
  const c = new Float32Array(n * 3), q = new Float32Array(n * 4);
  const col = new THREE.Color();
  const prm = [1, 0, 0, 0];
  for (let i = 0; i < n; i++) {
    prm[0] = 1; prm[1] = 0; prm[2] = 0; prm[3] = 0;
    fn(p.getX(i), p.getY(i), p.getZ(i), nrm.getX(i), nrm.getY(i), nrm.getZ(i), col, prm);
    c[i * 3] = col.r; c[i * 3 + 1] = col.g; c[i * 3 + 2] = col.b;
    q[i * 4] = prm[0]; q[i * 4 + 1] = prm[1]; q[i * 4 + 2] = prm[2]; q[i * 4 + 3] = prm[3];
  }
  geo.setAttribute('acol', new THREE.BufferAttribute(c, 3));
  geo.setAttribute('aprm', new THREE.BufferAttribute(q, 4));
  return geo;
}

// A floating island: a flat walkable top shaped by poly (flat xz array), cliffs, and a rocky tapering underside.
export function islandGeometry(poly, opts = {}) {
  const rng = makeRng(opts.seed ?? 1);
  const depth = opts.depth ?? 14;
  const n = poly.length / 2;
  let cx = 0, cz = 0;
  for (let i = 0; i < n; i++) { cx += poly[i * 2]; cz += poly[i * 2 + 1]; }
  cx /= n; cz /= n;
  // densify the outline so the cliffs can be rough
  const pts = [];
  for (let i = 0; i < n; i++) {
    const ax = poly[i * 2], az = poly[i * 2 + 1];
    const bx = poly[((i + 1) % n) * 2], bz = poly[((i + 1) % n) * 2 + 1];
    const len = Math.hypot(bx - ax, bz - az);
    const k = Math.max(1, Math.round(len / 2.2));
    for (let j = 0; j < k; j++) pts.push([ax + ((bx - ax) * j) / k, az + ((bz - az) * j) / k]);
  }
  const m = pts.length;
  const rings = [
    { s: 1.0, y: 0.0 },
    { s: 1.0, y: -0.9 },
    { s: 0.96, y: -2.6 },
    { s: 0.84, y: -depth * 0.32 },
    { s: 0.58, y: -depth * 0.62 },
    { s: 0.26, y: -depth * 0.9 },
  ];
  const pos = [];
  const idx = [];
  // top face
  const contour = pts.map((p) => new THREE.Vector2(p[0], p[1]));
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  for (const p of pts) pos.push(p[0], 0, p[1]);
  for (const t of tris) idx.push(t[0], t[2], t[1]);
  // side rings
  const base = pos.length / 3;
  for (let r = 0; r < rings.length; r++) {
    const R = rings[r];
    for (let i = 0; i < m; i++) {
      const p = pts[i];
      const jitter = r === 0 ? 0 : (rng() - 0.5) * (r < 2 ? 0.25 : 1.6);
      const x = cx + (p[0] - cx) * R.s + jitter;
      const z = cz + (p[1] - cz) * R.s + (r === 0 ? 0 : (rng() - 0.5) * (r < 2 ? 0.25 : 1.6));
      pos.push(x, R.y + (r > 1 ? (rng() - 0.5) * 1.2 : 0), z);
    }
  }
  const apex = pos.length / 3;
  pos.push(cx + (rng() - 0.5) * 2, -depth - rng() * 3, cz + (rng() - 0.5) * 2);
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < m; i++) {
      const a = base + r * m + i, b = base + r * m + ((i + 1) % m);
      const c = base + (r + 1) * m + i, d = base + (r + 1) * m + ((i + 1) % m);
      idx.push(a, b, c, b, d, c);
    }
  }
  const last = base + (rings.length - 1) * m;
  for (let i = 0; i < m; i++) idx.push(last + i, last + ((i + 1) % m), apex);
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  // check winding: top normal must face up
  g.computeVertexNormals();
  if (g.attributes.normal.getY(0) < 0) {
    for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
    g.setIndex(idx);
  }
  g = g.toNonIndexed();
  // roughen only the underside so the walkable top stays true
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    if (y < -1.2) {
      const x = p.getX(i), z = p.getZ(i);
      const k = Math.min(1, (-y - 1.2) / 3);
      p.setXYZ(i, x + noise3(x * 0.3, y * 0.3, z * 0.3) * 1.2 * k, y + noise3(z * 0.2, x * 0.2, 4) * 1.5 * k,
        z + noise3(z * 0.3, y * 0.3, x * 0.3 + 9) * 1.2 * k);
    }
  }
  g = mergeVertices(g);
  g.computeVertexNormals();
  const tiles = opts.tiles ?? 0;
  const top = opts.topColor ?? COL.stone;
  paintBy(g, (x, y, z, nx, ny, nz, col, prm) => {
    const v = fbm3(x * 0.15, y * 0.15, z * 0.15, 3);
    if (y > -0.05 && ny > 0.7) {
      col.copy(top).multiplyScalar(0.92 + v * 0.25);
      prm[1] = 0.25 + Math.max(0, v) * 0.6;
      prm[2] = tiles;
      prm[0] = 1;
    } else {
      const t = Math.min(1, -y / depth);
      col.copy(COL.rock).lerp(COL.rockDeep, t * 0.85).multiplyScalar(0.9 + v * 0.3);
      prm[0] = 1 - t * 0.55;
      prm[1] = y > -3 ? 0.75 : 0.2 * (1 - t);
    }
  });
  return g;
}

export function mergeVertices(g, tol = 1e-3) {
  const p = g.attributes.position;
  const map = new Map();
  const remap = new Uint32Array(p.count);
  const uniq = [];
  const k = 1 / tol;
  for (let i = 0; i < p.count; i++) {
    const key = `${Math.round(p.getX(i) * k)},${Math.round(p.getY(i) * k)},${Math.round(p.getZ(i) * k)}`;
    let j = map.get(key);
    if (j === undefined) {
      j = uniq.length / 3;
      map.set(key, j);
      uniq.push(p.getX(i), p.getY(i), p.getZ(i));
    }
    remap[i] = j;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(uniq, 3));
  const idx = g.index ? Array.from(g.index.array, (i) => remap[i]) : Array.from(remap);
  // drop triangles that collapsed
  const clean = [];
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i], b = idx[i + 1], c = idx[i + 2];
    if (a !== b && b !== c && a !== c) clean.push(a, b, c);
  }
  out.setIndex(clean);
  return out;
}

// A flight of steps in a local frame: it starts at z=0, y=0 and climbs to z=len, y=rise.
export function stairGeometry(width, len, rise, opts = {}) {
  const rng = makeRng(opts.seed ?? 3);
  const steps = Math.max(2, Math.round(rise / 0.34));
  const run = len / steps, h = rise / steps;
  const parts = [];
  for (let i = 0; i < steps; i++) {
    let w = width;
    let off = 0;
    if (rng() < 0.22) { const cut = rng() * width * 0.35; w -= cut; off = rng() < 0.5 ? cut / 2 : -cut / 2; }
    const g = new THREE.BoxGeometry(w, h * 1.6, run * 1.04, 1, 1, 1);
    xf(g, off, (i + 1) * h - h * 0.8, (i + 0.5) * run, 0, (rng() - 0.5) * 0.04, 0);
    paintGeometry(g, COL.marble.clone().multiplyScalar(0.86 + rng() * 0.18), 1, 0.15 + rng() * 0.35);
    parts.push(g);
  }
  // the sloped body under the steps
  const slope = Math.atan2(rise, len);
  const L = Math.hypot(len, rise);
  const body = new THREE.BoxGeometry(width * 0.92, 2.2, L, 2, 1, 8);
  roughen(body, 0.25, 0.4, opts.seed ?? 3);
  xf(body, 0, rise / 2 - 1.3, len / 2, -slope, 0, 0);
  paintBy(body, (x, y, z, nx, ny, nz, col, prm) => {
    col.copy(COL.rock).multiplyScalar(0.85 + fbm3(x * 0.2, y * 0.2, z * 0.2) * 0.3);
    prm[0] = 0.7; prm[1] = 0.3;
  });
  parts.push(body);
  // a few hanging rocks under it
  for (let i = 0; i < Math.ceil(len / 7); i++) {
    const t = (i + 0.5) / Math.ceil(len / 7);
    const r = rockGeometry(rng, 1.2 + rng() * 1.3, COL.rockDeep);
    xf(r, (rng() - 0.5) * width * 0.5, rise * t - 3 - rng() * 1.5, len * t, 0, rng() * 6, 0, 1, 1.6, 1);
    parts.push(r);
  }
  return merge(parts);
}

export function rockGeometry(rng, r, color = COL.rock, lift = 0) {
  const g = new THREE.IcosahedronGeometry(r, 1);
  const seed = rng() * 100;
  roughen(g, r * 0.35, 0.9 / r, seed);
  return paintBy(g, (x, y, z, nx, ny, nz, col, prm) => {
    const top = ny > 0.35 - noise3(x * 0.8 + seed, y, z * 0.8) * 0.3;
    col.copy(top && lift ? COL.moss : color).multiplyScalar(0.85 + noise3(x * 0.5 + seed, y * 0.5, z * 0.5) * 0.2 + lift * 0.25);
    prm[0] = 0.55 + lift * 0.3 + (0.45 - lift * 0.3) * Math.max(0, ny);
    prm[1] = top ? 0.8 : 0.1;
  });
}

// A fluted column, broken at a ragged height. Base at y=0.
export function columnGeometry(rng, h, r = 0.75) {
  const parts = [];
  const base = new THREE.BoxGeometry(r * 2.6, 0.5, r * 2.6);
  xf(base, 0, 0.25, 0);
  paintGeometry(base, COL.marble.clone().multiplyScalar(0.85), 0.8, 0.4);
  parts.push(base);
  const shaft = new THREE.CylinderGeometry(r * 0.92, r, h, 12, Math.max(2, Math.round(h / 1.2)), false);
  const p = shaft.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const a = Math.atan2(z, x);
    const flute = 1 - 0.06 * Math.abs(Math.sin(a * 6));
    let yy = y;
    if (y > h / 2 - 0.01) yy = y - (0.3 + Math.abs(noise3(x * 2, z * 2, h)) * 1.4);
    p.setXYZ(i, x * flute, yy, z * flute);
  }
  shaft.computeVertexNormals();
  xf(shaft, 0, h / 2 + 0.5, 0);
  paintBy(shaft, (x, y, z, nx, ny, nz, col, prm) => {
    col.copy(COL.marble).multiplyScalar(0.88 + noise3(x, y * 0.4, z) * 0.12);
    prm[0] = 0.75 + 0.25 * Math.min(1, y / h);
    prm[1] = y < 1.6 ? 0.6 : ny > 0.5 ? 0.9 : 0.12;
  });
  parts.push(shaft);
  return merge(parts);
}

// A broken arch of two pillars and a lintel.
export function archGeometry(rng, span = 6, h = 7) {
  const parts = [];
  const l = columnGeometry(rng, h, 0.7);
  xf(l, -span / 2, 0, 0);
  parts.push(l);
  const r = columnGeometry(rng, h * (0.55 + rng() * 0.3), 0.7);
  xf(r, span / 2, 0, 0);
  parts.push(r);
  const lin = new THREE.BoxGeometry(span * 0.7, 1.1, 1.6, 4, 1, 1);
  roughen(lin, 0.08, 1.2, rng() * 9);
  xf(lin, -span * 0.12, h + 0.9, 0, 0, 0, -0.08);
  paintGeometry(lin, COL.marble.clone().multiplyScalar(0.9), 1, 0.7);
  parts.push(lin);
  return merge(parts);
}

// A twisted blossom tree: a bent trunk, a few boughs and clouds of petals.
export function treeGeometry(rng, size = 1, blossom = true) {
  const parts = [];
  const segs = 5;
  let x = 0, y = 0, z = 0;
  let ang = rng() * 6.28, lean = 0.15 + rng() * 0.25;
  const pts = [];
  for (let i = 0; i <= segs; i++) {
    pts.push(new THREE.Vector3(x, y, z));
    y += 1.0 * size;
    x += Math.cos(ang) * lean * size;
    z += Math.sin(ang) * lean * size;
    ang += (rng() - 0.5) * 1.2;
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  const trunk = new THREE.TubeGeometry(curve, 8, 0.22 * size, 6, false);
  const tp = trunk.attributes.position;
  // taper
  for (let i = 0; i < tp.count; i++) {
    const t = Math.floor(i / 7) / 8;
    const c = curve.getPointAt(Math.min(1, t));
    const k = 1.25 - t * 0.7;
    tp.setXYZ(i, c.x + (tp.getX(i) - c.x) * k, tp.getY(i), c.z + (tp.getZ(i) - c.z) * k);
  }
  trunk.computeVertexNormals();
  paintGeometry(trunk, COL.bark, 0.7, 0.3);
  parts.push(trunk);
  const top = pts[segs];
  const crowns = 4 + Math.floor(rng() * 3);
  for (let i = 0; i < crowns; i++) {
    const r = (0.9 + rng() * 0.8) * size;
    const g = new THREE.IcosahedronGeometry(r, 1);
    roughen(g, r * 0.3, 1.4 / r, rng() * 50);
    const a = rng() * 6.28, d = rng() * 1.4 * size;
    xf(g, top.x + Math.cos(a) * d, top.y - 0.3 * size + rng() * 1.2 * size, top.z + Math.sin(a) * d, 0, 0, 0, 1, 0.72, 1);
    const cc = blossom ? (rng() < 0.5 ? COL.blossom : COL.blossom2) : COL.leaf;
    paintBy(g, (px, py, pz, nx, ny, nz, col, prm) => {
      col.copy(cc).multiplyScalar(0.85 + noise3(px * 2, py * 2, pz * 2) * 0.15);
      prm[0] = 0.6 + 0.4 * Math.max(0, ny);
    });
    parts.push(g);
  }
  return merge(parts);
}

// A grapple anchor: a stone post with a golden ring on top. The ring is drawn separately so it can glow.
export function anchorPostGeometry(h = 3) {
  const post = new THREE.CylinderGeometry(0.35, 0.55, h, 7, 2);
  xf(post, 0, h / 2, 0);
  roughen(post, 0.06, 2, 4);
  paintGeometry(post, COL.stoneDark, 0.8, 0.4);
  return post;
}

export function makeRingGeometry(r = 0.9, t = 0.14) {
  return new THREE.TorusGeometry(r, t, 6, 20);
}
