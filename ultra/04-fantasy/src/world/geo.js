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

// phones build the same world with fewer facets in the rock
export const DETAIL = { lite: false };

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
  if (geo.userData.leaves) geo.userData.leaves.applyMatrix4(_m);
  return geo;
}

export function merge(list) {
  const leaves = list.map((g) => g.userData.leaves).filter(Boolean);
  const clean = list.map((g) => {
    if (!g.index) g = indexify(g);
    for (const k of Object.keys(g.attributes)) {
      if (!['position', 'normal', 'acol', 'aprm'].includes(k)) g.deleteAttribute(k);
    }
    return g;
  });
  const out = mergeGeometries(clean, false);
  out.computeBoundingSphere();
  if (leaves.length) {
    out.userData.leaves = leaves.length === 1 ? leaves[0] : mergeGeometries(leaves, false);
    out.userData.leaves.computeBoundingSphere();
  }
  return out;
}

// Leaf cards scattered through canopy spheres. Each card's normal is bent outward from its crown's
// centre, so the lighting reads as a soft volume of foliage; occlusion darkens toward the middle.
// crowns: [[x, y, z, r, cell]] with cell 0 blossom, 1 leaves.
export function leafCards(rng, crowns, density = 1) {
  const pos = [], nrm = [], uv = [], lf = [], idx = [];
  const n = new THREE.Vector3(), o = new THREE.Vector3(), t = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  let v = 0;
  for (const [x, y, z, r, cell] of crowns) {
    // (blossom is massed thicker than leaves, in an outer skin and an inner layer, so from below no
    // single card or the bare limbs inside show through)
    const bl = cell === 0;
    const count = Math.round((10 + r * r * 9) * density * (bl ? (DETAIL.lite ? 1.0 : 1.8) : 1));
    for (let i = 0; i < count; i++) {
      // a point in the crown, mostly near its skin, flattened like a real canopy
      o.set(rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1);
      if (o.lengthSq() > 1 || o.lengthSq() < 1e-4) { i--; continue; }
      o.normalize();
      // (blossom hangs: its crowns sag, fuller under than over)
      if (bl && o.y > 0.2 && rng() < 0.35) o.y = -o.y;
      const d = r * (bl && i % 3 === 0 ? 0.25 + 0.3 * rng() : 0.45 + 0.55 * Math.sqrt(rng()));
      c.set(x + o.x * d, y + o.y * d * 0.72, z + o.z * d);
      // card plane: mostly facing outward, with a random twist
      n.copy(o).add(t.set(rng() - 0.5, rng() - 0.5, rng() - 0.5).multiplyScalar(1.3)).normalize();
      t.set(0, 1, 0).cross(n);
      if (t.lengthSq() < 1e-4) t.set(1, 0, 0);
      t.normalize();
      b.crossVectors(n, t);
      const ang = rng() * Math.PI * 2;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const tx = t.x * ca + b.x * sa, ty = t.y * ca + b.y * sa, tz = t.z * ca + b.z * sa;
      const bx = b.x * ca - t.x * sa, by = b.y * ca - t.y * sa, bz = b.z * ca - t.z * sa;
      const s = r * (0.55 + rng() * 0.35);
      const bent = o.clone().multiplyScalar(0.8).add(n.clone().multiplyScalar(0.2)).normalize();
      const ao = 0.35 + 0.65 * Math.pow(d / r, 1.5) * (0.75 + 0.25 * Math.max(0, o.y));
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      for (const [u, w] of corners) {
        pos.push(c.x + (tx * u + bx * w) * s * 0.5, c.y + (ty * u + by * w) * s * 0.5, c.z + (tz * u + bz * w) * s * 0.5);
        nrm.push(bent.x, bent.y, bent.z);
        uv.push((u + 1) / 2, (w + 1) / 2);
        lf.push(ao, 0.5 + (d / r) * 0.5, cell & 1, cell >> 1);
      }
      idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
      v += 4;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aLeaf', new THREE.Float32BufferAttribute(lf, 4));
  g.setIndex(idx);
  return g;
}

// Tufts of grass and fern growing out of cracks: two or three crossed cards standing on the surface,
// leaning out of it a little. sites: [[x, y, z, nx, ny, nz, cell, size]] (cell 2 grass, 3 fern).
export function tuftCards(rng, sites) {
  const pos = [], nrm = [], uv = [], lf = [], idx = [];
  const up = new THREE.Vector3(), t = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3();
  let v = 0;
  for (const [x, y, z, nx, ny, nz, cell, size] of sites) {
    // plants grow up toward the light, half way between the surface's normal and the sky
    up.set(nx, ny, nz).normalize().lerp(_UP, 0.55).normalize();
    t.set(1, 0, 0).cross(up);
    if (t.lengthSq() < 1e-4) t.set(0, 0, 1);
    t.normalize();
    b.crossVectors(up, t);
    const cards = cell === 3 ? 3 : 2 + (rng() < 0.5 ? 1 : 0);
    const a0 = rng() * Math.PI;
    for (let k = 0; k < cards; k++) {
      const ang = a0 + (k / cards) * Math.PI + (rng() - 0.5) * 0.4;
      d.copy(t).multiplyScalar(Math.cos(ang)).addScaledVector(b, Math.sin(ang));
      const w = size * (0.85 + rng() * 0.4), h = size * (0.8 + rng() * 0.5);
      const lean = (rng() - 0.5) * 0.35;
      const base = [x - up.x * 0.08, y - up.y * 0.08, z - up.z * 0.08];
      const corners = [[-1, 0], [1, 0], [1, 1], [-1, 1]];
      for (const [u, q] of corners) {
        pos.push(base[0] + d.x * u * w * 0.5 + (up.x + d.x * lean) * q * h, base[1] + d.y * u * w * 0.5 + (up.y + d.y * lean) * q * h, base[2] + d.z * u * w * 0.5 + (up.z + d.z * lean) * q * h);
        nrm.push(up.x, up.y, up.z);
        uv.push((u + 1) / 2, q);
        lf.push(0.45 + q * 0.55, q, cell & 1, cell >> 1);
      }
      idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
      v += 4;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aLeaf', new THREE.Float32BufferAttribute(lf, 4));
  g.setIndex(idx);
  return g;
}
const _UP = new THREE.Vector3(0, 1, 0);

// Curtains of moss and roots hanging off ledges: [x, y, z, nx, ny, nz, dark, len] per site. Two crossed
// cards per site, their top at the lip, bowing out from the stone and hanging straight; the atlas's
// hanging strands (cell 3) start at the card's top. Dark ones are roots and dead strands.
export function hangCards(rng, sites) {
  const pos = [], nrm = [], uv = [], lf = [], idx = [];
  const o = new THREE.Vector3(), t = new THREE.Vector3();
  let v = 0;
  for (const [x, y, z, nx, ny, nz, dark, len] of sites) {
    o.set(nx, 0, nz);
    if (o.lengthSq() < 1e-4) o.set(1, 0, 0);
    o.normalize();
    for (let k = 0; k < 2; k++) {
      const a = (k === 0 ? 0 : 0.9 + rng() * 0.5) * (rng() < 0.5 ? -1 : 1);
      // the card's across direction: along the lip, turned a little for the second
      t.set(-o.z, 0, o.x).applyAxisAngle(_UP, a);
      const w = (0.9 + rng() * 1.3) * (k === 0 ? 1 : 0.7);
      const L = len * (k === 0 ? 1 : 0.75);
      const segs = 3;
      for (let s = 0; s <= segs; s++) {
        const q = s / segs;
        // it creeps over the lip, bows out, then hangs plumb
        const out = 0.25 + Math.sin(Math.min(q * 2.2, 1.57)) * 0.35;
        const yy = y + 0.25 - q * L;
        for (const u of [-1, 1]) {
          pos.push(x + o.x * out + t.x * u * w * 0.5 * (1 - q * 0.3), yy, z + o.z * out + t.z * u * w * 0.5 * (1 - q * 0.3));
          nrm.push(o.x * 0.8, 0.45, o.z * 0.8);
          uv.push((u + 1) / 2, 1 - q);
          lf.push(dark ? 0.3 : 0.75 - q * 0.25, q * 1.4, 1, 1);
        }
        if (s < segs) {
          const b = v + s * 2;
          idx.push(b, b + 1, b + 3, b, b + 3, b + 2);
        }
      }
      v += (segs + 1) * 2;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aLeaf', new THREE.Float32BufferAttribute(lf, 4));
  g.setIndex(idx);
  return g;
}

// A bush: a few low crowns of leaves hugging the stone round some short woody stems.
export function bushGeometry(rng, size = 1) {
  const parts = [], crowns = [];
  const n = 3 + Math.floor(rng() * 3);
  for (let i = 0; i < n; i++) {
    const a = rng() * 6.28, d = rng() * 1.1 * size;
    const r = (0.7 + rng() * 0.6) * size;
    const cx = Math.cos(a) * d, cz = Math.sin(a) * d, cy = r * (0.45 + rng() * 0.35);
    crowns.push([cx, cy, cz, r, 1]);
    const stem = new THREE.TubeGeometry(new THREE.LineCurve3(new THREE.Vector3(cx * 0.2, -0.2, cz * 0.2), new THREE.Vector3(cx, cy, cz)), 1, 0.06 * size, 4, false);
    paintGeometry(stem, COL.bark, 0.5, 0.2);
    const sp = stem.attributes.aprm;
    for (let k = 0; k < sp.count; k++) sp.setZ(k, 2);
    parts.push(stem);
  }
  const out = merge(parts);
  out.userData.leaves = leafCards(rng, crowns, 0.8);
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

// A floating island: a flat walkable top shaped by poly (flat xz array), then a torn-off root of bedded rock:
// a near sheer cliff under the lip, layered strata that step in and overhang, vertical jointing, a few
// spurs hanging from the underside. Only the top face is walkable, so the top outline is kept exact.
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
    const k = Math.max(1, Math.round(len / (DETAIL.lite ? 2.8 : 1.9)));
    for (let j = 0; j < k; j++) pts.push([ax + ((bx - ax) * j) / k, az + ((bz - az) * j) / k]);
  }
  const m = pts.length;
  let rad = 0;
  for (const p of pts) rad += Math.hypot(p[0] - cx, p[1] - cz);
  rad /= m;
  // rings from the lip down: a sheer band, then a rounded taper to the root
  const rings = [{ s: 1, y: 0 }, { s: 1, y: -0.3 }];
  const R = Math.max(DETAIL.lite ? 8 : 12, Math.round(depth / (DETAIL.lite ? 1.2 : 0.75)));
  for (let r = 1; r <= R; r++) {
    const t = (r / R) * 0.97;
    // a full belly under the lip, then a quick taper: hanging rock, not a cone
    rings.push({ s: Math.pow(1 - Math.pow(t, 2.3), 0.5), y: -0.3 - t * depth });
  }
  const seed = (opts.seed ?? 1) * 1.37;
  const bandH = 1.9 + rng() * 1.2;
  const pos = [];
  const idx = [];
  // top face
  const contour = pts.map((p) => new THREE.Vector2(p[0], p[1]));
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  for (const p of pts) pos.push(p[0], 0, p[1]);
  for (const t of tris) idx.push(t[0], t[2], t[1]);
  const base = pos.length / 3;
  // the underside is no cone: a few keels of harder rock hang deeper than the rest, the root leans off
  // centre, and rain has cut vertical gullies down the cliffs
  const nLobe = 2 + Math.floor(rng() * 3), lobePh = rng() * 6.283, lean = (rng() - 0.5) * 0.5, leanA = rng() * 6.283;
  const nGul = 7 + Math.floor(rng() * 8), gulPh = rng() * 6.283;
  // how sheltered each cliff vertex is (under a bed's overhang, deep in a gully): darkens it even where
  // only the sky lights it
  const cav = [];
  for (let r = 0; r < rings.length; r++) {
    const R0 = rings[r];
    for (let i = 0; i < m; i++) {
      const p = pts[i];
      let dx = p[0] - cx, dz = p[1] - cz;
      const dl = Math.hypot(dx, dz) || 1;
      dx /= dl; dz /= dl;
      let y = R0.y;
      let d = 0;
      const ang = Math.atan2(dz, dx);
      if (r > 1) {
        const tt = (-R0.y - 0.3) / depth;
        const lobe = 0.5 + 0.75 * Math.pow(0.5 + 0.5 * Math.cos(ang * nLobe + lobePh + noise3(ang, seed, 0.3) * 1.5), 2.0);
        y = -0.3 + (R0.y + 0.3) * (1 + (lobe - 1) * Math.min(1, tt * 1.6));
      }
      if (r > 0) {
        // gullies: narrow runnels down the cliff, fading out under the overhang
        const gk = Math.min(1, (-y) / 2.5) * (1 - Math.min(1, (-y) / (depth * 0.8)));
        const gs = Math.sin(ang * nGul + gulPh + noise3(p[0] * 0.05, y * 0.04, p[1] * 0.05 + seed) * 2.2);
        const gul = Math.pow(Math.max(0, gs), 10) * gk;
        d -= gul * Math.min(1.6, rad * 0.12);
        const k = Math.min(1, -y / 1.2);
        y += noise3(p[0] * 0.21 + seed, p[1] * 0.21, r * 0.37) * 0.12 * k;
        // strata: each bed recedes as it goes down, the next one juts out again under it (a soft return,
        // wider than a ring, so the steps never zigzag into blades)
        const bw = noise3(p[0] * 0.05 + seed, 3.1, p[1] * 0.05) * 1.4;
        const f = (((-y + bw) / bandH) % 1 + 1) % 1;
        const bed = Math.floor((-y + bw) / bandH);
        const jut = noise3(bed * 1.7 + seed, p[0] * 0.08, p[1] * 0.08);
        const rec = f < 0.65 ? (f / 0.65) * (f / 0.65) : 1 - (f - 0.65) / 0.35 * ((f - 0.65) / 0.35) * (3 - 2 * (f - 0.65) / 0.35);
        d -= rec * (0.5 + jut * 0.35) * k;
        cav.push(1 - 0.5 * Math.pow(rec, 3) * k - 0.45 * gul);
        // big lumps, vertical jointing, grain
        d += fbm3(p[0] * 0.07 + seed, y * 0.07, p[1] * 0.07, 3) * Math.min(3.2, rad * 0.22) * k;
        d += fbm3(p[0] * 0.33, y * 0.035 + seed, p[1] * 0.33, 2) * 1.1 * k;
        d += noise3(p[0] * 1.1, y * 0.9, p[1] * 1.1 + seed) * 0.22 * k;
      }
      if (r === 0) cav.push(1);
      const sc = R0.s;
      const lt = Math.max(0, -y - 2) * lean;
      const x = cx + (p[0] - cx) * sc + dx * d * Math.max(sc, 0.25) + Math.cos(leanA) * lt;
      const z = cz + (p[1] - cz) * sc + dz * d * Math.max(sc, 0.25) + Math.sin(leanA) * lt;
      pos.push(x, y, z);
    }
  }
  const apex = pos.length / 3;
  {
    // the root's tip under the last ring
    const lb = base + (rings.length - 1) * m;
    let ax = 0, ay = 1e9, az = 0;
    for (let i = 0; i < m; i++) { ax += pos[(lb + i) * 3]; ay = Math.min(ay, pos[(lb + i) * 3 + 1]); az += pos[(lb + i) * 3 + 2]; }
    pos.push(ax / m + (rng() - 0.5) * 2, ay - 1 - rng() * 2, az / m + (rng() - 0.5) * 2);
  }
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < m; i++) {
      const a = base + r * m + i, b = base + r * m + ((i + 1) % m);
      const c = base + (r + 1) * m + i, d = base + (r + 1) * m + ((i + 1) % m);
      idx.push(a, b, c, b, d, c);
    }
  }
  const last = base + (rings.length - 1) * m;
  for (let i = 0; i < m; i++) idx.push(last + i, last + ((i + 1) % m), apex);
  // the top ring shares the top face's outline: weld them
  for (let i = 0; i < idx.length; i++) if (idx[i] >= base && idx[i] < base + m) idx[i] -= base;
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  // check winding: top normal must face up
  g.computeVertexNormals();
  if (g.attributes.normal.getY(0) < 0) {
    for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
    g.setIndex(idx);
  }
  g.computeVertexNormals();
  const tiles = opts.tiles ?? 0;
  const top = opts.topColor ?? COL.stone;
  const warm = new THREE.Color('#9a8066'), cool = new THREE.Color('#6d6570');
  paintBy(g, (x, y, z, nx, ny, nz, col, prm) => {
    const v = fbm3(x * 0.15, y * 0.15, z * 0.15, 3);
    if (y > -0.05 && ny > 0.7) {
      col.copy(top).multiplyScalar(0.92 + v * 0.25);
      prm[1] = 0.25 + Math.max(0, v) * 0.6;
      prm[2] = tiles;
      prm[0] = 1;
    } else {
      const t = Math.min(1, -y / depth);
      // bedded rock: each bed its own shade, darker and cooler toward the root
      const bed = noise3(Math.floor((-y + noise3(x * 0.05, 3.1, z * 0.05) * 1.4) / bandH) * 1.7 + seed, 0.5, 0.5);
      col.copy(COL.rock).lerp(bed > 0 ? warm : cool, Math.abs(bed) * 1.2).lerp(COL.rockDeep, t * 0.7)
        .multiplyScalar(0.82 + v * 0.3);
      // under the overhangs and toward the root it is dark; ledges and the lip carry moss
      prm[0] = (1 - t * 0.5) * (0.55 + 0.45 * Math.max(0, ny * 0.5 + 0.5));
      const ledge = Math.max(0, ny - 0.25) * 1.6;
      prm[1] = Math.min(1, (y > -1.4 ? 0.85 : 0) + ledge * (1 - t) + Math.max(0, v) * 0.25 * (1 - t));
    }
  });
  {
    // the top face (base verts) and the root's tip keep their light; the rings take their shelter
    const q = g.attributes.aprm.array;
    for (let i = 0; i < cav.length; i++) q[(base + i) * 4] *= cav[i];
  }
  // spurs of rock hanging from the underside
  const parts = [g];
  // roots of the trees above, hanging out of the soil under the lip in tangled strands
  if (opts.roots !== false && !opts.tiles) {
    const rootCol = new THREE.Color('#3a2a1e');
    const rp = [], ri = [];
    for (let i = 0; i < m; i += 1) {
      if (rng() > (DETAIL.lite ? 0.22 : 0.6)) continue;
      const p = pts[i];
      let dx = p[0] - cx, dz = p[1] - cz;
      const dl = Math.hypot(dx, dz) || 1;
      dx /= dl; dz /= dl;
      const cnt = 1 + Math.floor(rng() * 3);
      for (let c = 0; c < cnt; c++) {
        const len = 1.5 + rng() * rng() * Math.min(9, depth * 0.5);
        const w0 = 0.05 + rng() * 0.09;
        const sx = p[0] - dx * (0.15 + rng() * 0.5) + (rng() - 0.5) * 0.8, sz = p[1] - dz * (0.15 + rng() * 0.5) + (rng() - 0.5) * 0.8;
        const y0 = -0.4 - rng() * 1.2;
        const swx = (rng() - 0.5) * 0.6, swz = (rng() - 0.5) * 0.6;
        const segs = 5, b0 = rp.length / 3;
        for (let k = 0; k <= segs; k++) {
          const t = k / segs;
          const w = w0 * (1 - t * 0.85);
          // it bows outward off the cliff, then hangs straight
          const ox = dx * Math.sin(t * 1.6) * 0.5 + swx * t * t, oz = dz * Math.sin(t * 1.6) * 0.5 + swz * t * t;
          const yy = y0 - t * len;
          for (let e = 0; e < 3; e++) {
            const a = (e / 3) * 6.283 + k * 0.7;
            rp.push(sx + ox + Math.cos(a) * w, yy, sz + oz + Math.sin(a) * w);
          }
          if (k < segs) for (let e = 0; e < 3; e++) {
            const a0 = b0 + k * 3 + e, a1 = b0 + k * 3 + ((e + 1) % 3);
            ri.push(a0, a1, a0 + 3, a1, a1 + 3, a0 + 3);
          }
        }
      }
    }
    if (rp.length) {
      const rg = new THREE.BufferGeometry();
      rg.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3));
      rg.setIndex(ri);
      rg.computeVertexNormals();
      paintBy(rg, (x, y, z, nx, ny, nz, col, prm) => {
        col.copy(rootCol).multiplyScalar(0.8 + fbm3(x * 2, y * 0.5, z * 2, 2) * 0.3);
        prm[0] = 0.6; prm[1] = 0; prm[2] = 0;
      });
      parts.push(rg);
    }
  }
  // keels of harder rock hang from the belly at its sides and hang deeper than the root, so the
  // silhouette is a cluster of points, not one cone
  const ns = 3 + Math.floor(rng() * 3);
  for (let i = 0; i < ns; i++) {
    const a = rng() * 6.283, t = 0.25 + rng() * 0.4;
    const sc = Math.pow(1 - Math.pow(t, 1.7), 0.62) * 0.72;
    const big = i < 2;
    const rr = Math.max(0.8, rad * (big ? 0.16 + rng() * 0.1 : 0.08 + rng() * 0.08));
    const sy = big ? 2.4 + rng() * 1.4 : 2.4;
    const sp = rockGeometry(rng, rr, COL.rockDeep);
    xf(sp, cx + Math.cos(a) * rad * sc, -0.3 - t * depth - rr * sy * 0.55, cz + Math.sin(a) * rad * sc, (rng() - 0.5) * 0.25, rng() * 6, (rng() - 0.5) * 0.25, 1, sy, 1);
    parts.push(sp);
  }
  return merge(parts);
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

// A broken block of stone: a ball cut down by a handful of fracture planes into flat faces with worn
// corners, then grained. lift > 0 lets moss grow over its top.
export function rockGeometry(rng, r, color = COL.rock, lift = 0) {
  const g = new THREE.IcosahedronGeometry(r, DETAIL.lite ? 2 : 3);
  const seed = rng() * 100;
  const planes = [];
  // split stone: many fracture planes cut deep, so it reads as a broken block with sharp arrises and flat
  // faces, not a pebble
  // (the extra planes come from the rock's own stream, so the world's layout stays where it was)
  const np = 6 + Math.floor(rng() * 4);
  const own = makeRng(Math.floor(seed * 9973) + 7);
  for (let i = 0; i < np + 4; i++) {
    const R = i < np ? rng : own;
    const u = R() * 2 - 1, a = R() * 6.283, q = Math.sqrt(1 - u * u);
    planes.push([q * Math.cos(a), u, q * Math.sin(a), r * (0.42 + R() * 0.3)]);
  }
  weld(g);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    for (let pass = 0; pass < 2; pass++) {
      for (const [nx, ny, nz, d] of planes) {
        const o = x * nx + y * ny + z * nz - d;
        if (o > 0) { x -= nx * o * 0.97; y -= ny * o * 0.97; z -= nz * o * 0.97; }
      }
    }
    const k = 1 + fbm3(x / r * 1.3 + seed, y / r * 1.3, z / r * 1.3, 3) * 0.05;
    p.setXYZ(i, x * k, y * k, z * k);
  }
  g.computeVertexNormals();
  return paintBy(g, (x, y, z, nx, ny, nz, col, prm) => {
    const top = ny > 0.45 - noise3(x * 0.8 + seed, y, z * 0.8) * 0.35;
    col.copy(top && lift ? COL.moss : color).multiplyScalar(0.82 + noise3(x * 0.5 + seed, y * 0.5, z * 0.5) * 0.25);
    prm[0] = 0.45 + 0.55 * Math.max(0, ny * 0.6 + 0.4);
    prm[1] = top && lift ? 0.85 : top ? 0.35 : 0.05;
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
    // moss climbs from the foot in a ragged tide, thicker on the side away from the sun, and caps the break
    const tide = 1.1 + noise3(x * 1.3, y * 0.4, z * 1.3) * 0.9 + Math.max(0, x) * 0.5;
    prm[1] = ny > 0.5 ? 0.9 : Math.max(0.1, Math.min(0.7, (tide - y) * 0.5 + 0.2));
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
  const ap = trunk.attributes.aprm;
  for (let i = 0; i < ap.count; i++) ap.setZ(i, 2);
  // a few limbs reaching into the crown (the shared dice are drawn exactly as before, so the world's
  // layout does not move; the extra detail rolls its own)
  const top = pts[segs];
  const crowns = [];
  const nC = 4 + Math.floor(rng() * 3);
  let local = null;
  for (let i = 0; i < nC; i++) {
    const r = (0.9 + rng() * 0.8) * size;
    const seed = rng() * 50;
    if (!local) local = makeRng(Math.floor(seed * 1000) + 3);
    const a = rng() * 6.28, d = rng() * 1.4 * size;
    const cx = top.x + Math.cos(a) * d, cy = top.y - 0.3 * size + rng() * 1.2 * size, cz = top.z + Math.sin(a) * d;
    const cell = blossom ? (rng() < 0.5 ? 0 : local() < 0.6 ? 0 : 1) : 1;
    crowns.push([cx, cy, cz, r, cell]);
    const from = pts[segs - 1 - Math.floor(local() * 2)].clone();
    // (a limb rises and arches out into its crown, thick at the trunk)
    const to = new THREE.Vector3(cx, cy - r * 0.3, cz);
    const mid = from.clone().lerp(to, 0.5);
    mid.y += 0.35 * size;
    const ls = DETAIL.lite ? 1 : 3;
    const limb = new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(from, mid, to), ls, 0.1 * size, 4, false);
    const lpos = limb.attributes.position;
    for (let k = 0; k < lpos.count; k++) {
      const ring = Math.floor(k / 5), tt = ring / ls;
      const cc = limb.parameters.path.getPointAt(Math.min(1, tt));
      const kk = 1 - tt * 0.6;
      lpos.setXYZ(k, cc.x + (lpos.getX(k) - cc.x) * kk, cc.y + (lpos.getY(k) - cc.y) * kk, cc.z + (lpos.getZ(k) - cc.z) * kk);
    }
    limb.computeVertexNormals();
    paintGeometry(limb, COL.bark, 0.6, 0.2);
    const lp = limb.attributes.aprm;
    for (let k = 0; k < lp.count; k++) lp.setZ(k, 2);
    parts.push(limb);
  }
  parts.push(trunk);
  const out = merge(parts);
  out.userData.leaves = leafCards(local, crowns);
  return out;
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
