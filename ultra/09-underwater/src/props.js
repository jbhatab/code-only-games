// Static world dressing: the wreck, kelp, coral, rocks, grass, sponges, vents,
// material nodes and the Lantern. Everything instanced where it repeats.
import * as THREE from 'three';
import { Builder, rgb, mixc } from './mesh.js';
import { litMaterial, SWAY } from './lit.js';
import { rockGeometries, heroRockGeometries, rockMaterial } from './rock.js';
import { buildWreckMesh, debrisGeometries, wreckMaterial } from './wreck.js';
import { buildLanternMesh, buildLanternMotes } from './lantern.js';
import { W } from './world.js';
import { VENTS, LANTERN, field, floorH, dropTo } from './field.js';
import { colorAt } from './terrain.js';
import { makeRng, noise3 } from './util.js';
import { isPhone } from './gfx.js';

const rng = makeRng(31);
const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), nrm = new THREE.Vector3();

function place(mesh, i, x, y, z, rotY, s, sy = s, nx = 0, ny = 1, nz = 0, tilt = 0) {
  // orient up toward the surface normal (partly), then spin about it
  nrm.set(nx * tilt, 1 - (1 - ny) * tilt, nz * tilt).normalize();
  q.setFromUnitVectors(up, nrm);
  const qs = new THREE.Quaternion().setFromAxisAngle(up, rotY);
  q.multiply(qs);
  m4.compose(v.set(x, y, z), q, sc.set(s, sy, s));
  mesh.setMatrixAt(i, m4);
}
function instancedOf(geo, mat, n) {
  const m = new THREE.InstancedMesh(geo, mat, Math.max(1, n));
  m.count = n;
  return m;
}
function finalizeInst(m) {
  m.instanceMatrix.needsUpdate = true;
  if (m.instanceColor) m.instanceColor.needsUpdate = true;
  m.computeBoundingSphere();
  m.computeBoundingBox();
}
// Split a big instanced mesh into spatial chunks so the fog can cull them.
const tmpM = new THREE.Matrix4(), tmpC = new THREE.Color(), tmpP = new THREE.Vector3();
function chunked(m, cell = 44) {
  const buckets = new Map();
  for (let i = 0; i < m.count; i++) {
    m.getMatrixAt(i, tmpM);
    tmpP.setFromMatrixPosition(tmpM);
    const key = Math.floor(tmpP.x / cell) + ',' + Math.floor(tmpP.y / cell) + ',' + Math.floor(tmpP.z / cell);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(i);
  }
  const group = new THREE.Group();
  for (const list of buckets.values()) {
    const c = new THREE.InstancedMesh(m.geometry, m.material, list.length);
    list.forEach((src, j) => {
      m.getMatrixAt(src, tmpM); c.setMatrixAt(j, tmpM);
      if (m.instanceColor) { m.getColorAt(src, tmpC); c.setColorAt(j, tmpC); }
    });
    finalizeInst(c);
    group.add(c);
    props.chunks.push(c);
  }
  m.dispose();
  return group;
}
// Hide chunks the fog has swallowed.
const _bs = new THREE.Sphere();
export function cullProps(cam, far) {
  for (const c of props.chunks) {
    const bs = c.boundingSphere;
    c.visible = cam.distanceTo(bs.center) - bs.radius < far;
  }
  // the big single meshes: past the fog they are only drawing triangles nobody sees
  // (the Lantern's glow sprite carries it from far away)
  for (const m of props.big) {
    if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
    _bs.copy(m.geometry.boundingSphere).applyMatrix4(m.matrixWorld);
    m.visible = cam.distanceTo(_bs.center) - _bs.radius < far + 20;
  }
}

// --------------------------------------------------------------------------
function buildWreck() {
  const mesh = buildWreckMesh();
  const w = W.wreck;
  // half settled into the sand, nose down toward the trench, rolled onto one side
  mesh.position.set(w.x, w.y + 1.3, w.z);
  mesh.rotation.set(0.12, -Math.PI / 2 + w.rot, 0.38, 'YXZ');
  mesh.updateMatrix();
  mesh.matrixAutoUpdate = false;
  return mesh;
}

// The debris field: pieces fallen off the wreck or dropped around it, each resting
// on the sand tilted to the ground, and a skirt of silt piled against the hull.
function buildDebris(add) {
  const w = W.wreck, geos = debrisGeometries(), mat = wreckMaterial(false);
  const r = makeRng(77);
  W.debris = [];
  const g = new THREE.Vector3();
  const spots = [[-5.5, 2.4], [4.2, -6.8], [-8.5, -4.5], [7.5, 5.5], [-3.0, -9.0], [10.5, -1.5], [-11.0, 3.5], [2.5, 9.5], [-6.5, 8.0], [12.5, 6.0], [-13.5, -6.5], [6.0, -11.5]];
  spots.forEach(([dx, dz], i) => {
    const x = w.x + dx, z = w.z + dz;
    const y = dropTo(x, z, w.y + 12, w.y - 20);
    if (y == null) return;
    const e = 0.25;
    const f0 = field(x, y, z);
    g.set(field(x + e, y, z) - f0, field(x, y + e, z) - f0, field(x, y, z + e) - f0).normalize();
    const m = new THREE.Mesh(geos[i % geos.length], mat);
    q.setFromUnitVectors(up, g);
    m.quaternion.copy(q).multiply(new THREE.Quaternion().setFromAxisAngle(up, r() * 6.283));
    m.position.set(x, y - 0.04, z);
    const sc = 1.0 + r() * 0.45;
    m.scale.set(sc, sc, sc);
    m.updateMatrix(); m.matrixAutoUpdate = false;
    add(m);
    props.big.push(m);
    W.debris.push({ x, y, z });
  });
  // the silt skirt: sand banked up against the hull by the current, built on the
  // terrain under it and drawn with the terrain's own material
  props.big.push(add(siltSkirt()));
}
let terrainMat = null;
export function setTerrainMaterial(m) { terrainMat = m; }
function siltSkirt() {
  const w = W.wreck;
  // the hull lies along its local z axis, turned by the wreck's yaw
  const yaw = -Math.PI / 2 + w.rot;
  const ax = Math.sin(yaw), az = Math.cos(yaw);   // along the hull
  const bx = az, bz = -ax;                         // across it
  const cx = w.x, cz = w.z;
  const NA = 56, NR = 9;
  const pos = [], col = [], mat = [], idx = [];
  const tc = [0, 0, 0];
  for (let j = 0; j < NR; j++) {
    const e = 0.75 + j / (NR - 1) * 1.25;   // elliptical radius, 1 at the hull's outline
    for (let i = 0; i < NA; i++) {
      const a = i / NA * Math.PI * 2;
      const u = Math.cos(a) * 5.0 * e, v = Math.sin(a) * 2.2 * e;
      const x = cx + ax * u + bx * v, z = cz + az * u + bz * v;
      const y0 = dropTo(x, z, w.y + 8, w.y - 14);
      const yy = y0 == null ? w.y - 2 : y0;
      // banked highest against the hull, longest on the down current side
      const lee = 0.5 + 0.5 * Math.sin(a + 0.6);
      const hgt = (0.55 + 0.35 * lee) * Math.exp(-Math.pow(Math.max(0, e - 0.95) / (0.32 + 0.25 * lee), 2)) * (0.85 + 0.3 * noise3(x * 0.6, 0, z * 0.6));
      // the outer ring sinks into the sand so the skirt has no edge
      pos.push(x, yy + hgt - 0.02 - (j === NR - 1 ? 0.35 : j === NR - 2 ? 0.08 : 0), z);
      colorAt(x, yy, z, 0, 1, 0, tc);
      col.push(tc[0] * 1.08, tc[1] * 1.08, tc[2] * 1.06);
      mat.push(0.75 + 0.25 * Math.min(1, e - 0.75), 1, 0);
    }
  }
  for (let j = 0; j < NR - 1; j++) for (let i = 0; i < NA; i++) {
    const a = j * NA + i, b = j * NA + (i + 1) % NA, c = (j + 1) * NA + i, d = (j + 1) * NA + (i + 1) % NA;
    idx.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('aMat', new THREE.Float32BufferAttribute(mat, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  // wind the triangles so they face up
  if (geo.attributes.normal.array[1] < 0) {
    for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
    geo.setIndex(idx);
    geo.computeVertexNormals();
  }
  const m = new THREE.Mesh(geo, terrainMat);
  m.name = 'siltSkirt';
  return m;
}

// --------------------------------------------------------------------------
function grassGeo() {
  const b = new Builder();
  const c0 = rgb('#4f6b2e'), c1 = rgb('#93a84a');
  for (let k = 0; k < (isPhone ? 4 : 5); k++) {
    const a = k * 1.9, r = 0.08 * k;
    const x0 = Math.cos(a) * r, z0 = Math.sin(a) * r;
    const pts = [], hw = [];
    for (let s = 0; s <= 3; s++) { const t = s / 3; pts.push([x0 + Math.cos(a) * t * 0.12, t, z0 + Math.sin(a) * t * 0.12]); hw.push([-Math.sin(a) * 0.03 * (1 - t * 0.7), 0, Math.cos(a) * 0.03 * (1 - t * 0.7)]); }
    b.strip(pts, hw, (s) => mixc(c0, c1, s / 3), (s) => s / 3);
  }
  return b.build();
}
function coralGeo(type) {
  const b = new Builder();
  const white = [1, 1, 1, 0];
  if (type === 0) {
    // branching coral: recursive cylinders, tips paler
    const branch = (x, y, z, dx, dy, dz, len, r, depth) => {
      const ex = x + dx * len, ey = y + dy * len, ez = z + dz * len;
      const g = new THREE.CylinderGeometry(r * 0.7, r, len, 5, 1, true);
      const dir = new THREE.Vector3(dx, dy, dz).normalize();
      const qq = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      const mm = new THREE.Matrix4().compose(new THREE.Vector3((x + ex) / 2, (y + ey) / 2, (z + ez) / 2), qq, new THREE.Vector3(1, 1, 1));
      const tip = depth === 0;
      b.geo(g, mm, () => (tip ? [1.25, 1.25, 1.25, 0.05] : white), () => (y + ey) * 0.5);
      if (tip) { b.blob(ex, ey, ez, r * 0.9, 0, null, () => [1.4, 1.4, 1.4, 0.1]); return; }
      const n = 2 + (depth > 1 ? 1 : 0);
      for (let i = 0; i < n; i++) {
        const a = rng() * 6.28, sp = 0.5 + rng() * 0.4;
        const nd = new THREE.Vector3(dx + Math.cos(a) * sp, dy + 0.15, dz + Math.sin(a) * sp).normalize();
        branch(ex, ey, ez, nd.x, nd.y, nd.z, len * 0.75, r * 0.72, depth - 1);
      }
    };
    branch(0, 0, 0, 0, 1, 0, 0.45, 0.09, 3);
  } else if (type === 1) {
    b.blob(0, 0.05, 0, 0.6, 3, (x, y, z) => 1 + 0.06 * Math.sin(x * 18 + Math.sin(z * 11) * 2) * Math.sin(z * 15), (x, y) => (y < 0.05 ? [0.6, 0.6, 0.6, 0] : white), 1, 0.65, 1);
  } else if (type === 2) {
    // sea fan: a flat lattice fan
    const N = 7;
    const s0 = b.count;
    for (let k = 0; k <= N; k++) {
      const a = (k / N - 0.5) * 2.4;
      for (let j = 0; j <= 4; j++) {
        const r = j / 4 * 1.3;
        b.vert(Math.sin(a) * r, Math.cos(a) * r + 0.05, (j % 2) * 0.02, 0, 0, 1, j === 4 ? [1.3, 1.3, 1.3, 0] : white, Math.cos(a) * r);
      }
    }
    for (let k = 0; k < N; k++) for (let j = 0; j < 4; j++) { const a = s0 + k * 5 + j, c = a + 5; b.quad(a, c, c + 1, a + 1); b.quad(a, a + 1, c + 1, c); }
  } else if (type === 3) {
    // tube sponges
    for (let k = 0; k < 4; k++) {
      const a = k * 1.7, r = k ? 0.16 : 0;
      const h = 0.5 + (k % 3) * 0.25;
      b.geo(new THREE.CylinderGeometry(0.1, 0.075, h, 8, 1, true).translate(Math.cos(a) * r, h / 2, Math.sin(a) * r), null, (x, y) => (y > h - 0.06 ? [1.3, 1.2, 1.1, 0] : white), (x, y) => y);
      b.geo(new THREE.CircleGeometry(0.095, 8).rotateX(-Math.PI / 2).translate(Math.cos(a) * r, h - 0.08, Math.sin(a) * r), null, () => [0.3, 0.2, 0.15, 0]);
    }
  } else {
    // soft anemone: a ring of tentacles with glowing tips
    b.geo(new THREE.CylinderGeometry(0.22, 0.28, 0.25, 10).translate(0, 0.12, 0), null, () => [0.8, 0.8, 0.8, 0]);
    for (let k = 0; k < 16; k++) {
      const a = k / 16 * 6.28, r = 0.18 + (k % 2) * 0.05;
      const pts = [], hw = [];
      for (let s = 0; s <= 3; s++) { const t = s / 3; pts.push([Math.cos(a) * (r + t * 0.2), 0.25 + t * 0.35, Math.sin(a) * (r + t * 0.2)]); hw.push([-Math.sin(a) * 0.025, 0, Math.cos(a) * 0.025]); }
      b.strip(pts, hw, (s) => (s === 3 ? [1.4, 1.4, 1.4, 0.35] : white), (s) => 0.25 + s * 0.12);
    }
  }
  return b.build();
}
const CORAL_COLS = [
  ['#e8738a', '#f29e6b', '#c86bd0', '#f2d06b'], // branching
  ['#d9a066', '#a8c070', '#e0b080', '#c88a5a'], // brain
  ['#b04a8a', '#d0505a', '#8a4ac0', '#e07040'], // fan
  ['#e8b040', '#e07a30', '#c8c040', '#d06040'], // tube
  ['#e06090', '#70d0c0', '#f0a0c0', '#a080e0'], // anemone
];

function spongeGeo(type) {
  const b = new Builder();
  if (type === 0) {
    // vase sponge
    const rings = [];
    for (let k = 0; k <= 6; k++) { const t = k / 6; rings.push({ z: t, rx: 0.12 + t * t * 0.35, ry: 0.12 + t * t * 0.35 }); }
    b.lathe(rings, 9, (k) => (k === 6 ? rgb('#f2e6b0') : rgb('#d8b878')), (R) => R.z, false, false);
    const g = b.build();
    g.rotateX(-Math.PI / 2);
    return g;
  }
  if (type === 1) {
    // sea pen: a feathery stalk that glows faintly violet
    b.geo(new THREE.CylinderGeometry(0.03, 0.04, 1.2, 5).translate(0, 0.6, 0), null, () => rgb('#c8a8e8'), (x, y) => y / 1.2);
    for (let k = 0; k < 9; k++) {
      const y = 0.45 + k * 0.08, w = 0.22 * Math.sin((k + 1) / 10 * Math.PI);
      for (const s of [-1, 1]) b.fin([[0, y, 0], [s * w, y + 0.06, 0.01], [s * w * 0.9, y + 0.12, 0.0], [0, y + 0.08, 0]], rgb('#b890ff', 0.5), () => y / 1.2);
    }
    return b.build();
  }
  // crinoid: arms curling out
  for (let k = 0; k < 10; k++) {
    const a = k / 10 * 6.28;
    const pts = [], hw = [];
    for (let s = 0; s <= 5; s++) { const t = s / 5; pts.push([Math.cos(a) * t * 0.5, 0.35 + Math.sin(t * 2.5) * 0.25, Math.sin(a) * t * 0.5]); hw.push([-Math.sin(a) * 0.03, 0, Math.cos(a) * 0.03]); }
    b.strip(pts, hw, rgb('#e8d070'), (s) => 0.3 + s * 0.12);
  }
  b.geo(new THREE.CylinderGeometry(0.02, 0.03, 0.35, 5).translate(0, 0.17, 0), null, () => rgb('#b09050'), () => 0.1);
  return b.build();
}
function glassSpongeGeo() {
  const b = new Builder();
  const rings = [];
  for (let k = 0; k <= 10; k++) { const t = k / 10; rings.push({ z: t * 2.4, rx: 0.18 + Math.sin(t * 2.4) * 0.22 + t * 0.1, ry: 0.18 + Math.sin(t * 2.4) * 0.22 + t * 0.1 }); }
  b.lathe(rings, 10, (k, a) => (((k + Math.round(a * 3)) % 3 === 0) ? rgb('#e8f4f0', 0.25) : rgb('#b8d0cc', 0.05)), (R) => R.z / 2.4, false, false);
  const g = b.build();
  g.rotateX(-Math.PI / 2);
  return g;
}
function tubeWormGeo() {
  const b = new Builder();
  for (let k = 0; k < 5; k++) {
    const a = k * 1.3, r = k ? 0.12 : 0, h = 0.7 + (k % 3) * 0.35;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    b.geo(new THREE.CylinderGeometry(0.045, 0.05, h, 6, 1, true).translate(x, h / 2, z), null, () => rgb('#e8e2d2'), (xx, y) => y / 1.5);
    // red plume
    for (let j = 0; j < 6; j++) {
      const aa = j / 6 * 6.28;
      b.fin([[x, h, z], [x + Math.cos(aa) * 0.12, h + 0.16, z + Math.sin(aa) * 0.12], [x + Math.cos(aa + 0.5) * 0.1, h + 0.2, z + Math.sin(aa + 0.5) * 0.1]], rgb('#e0283a', 0.2), () => (h + 0.1) / 1.5);
    }
  }
  return b.build();
}
function chimneyGeo(h) {
  const b = new Builder();
  const rings = [];
  for (let k = 0; k <= 8; k++) { const t = k / 8; rings.push({ z: t * h, rx: 1.4 - t * 0.9 + Math.sin(t * 9) * 0.12, ry: 1.3 - t * 0.85 + Math.cos(t * 7) * 0.12 }); }
  b.lathe(rings, 10, (k, a) => (k === 8 ? rgb('#ff7a2a', 1) : k === 7 ? rgb('#8a3a1a', 0.3) : (k + Math.round(a * 2)) % 4 === 0 ? rgb('#6a3a22') : rgb('#1e1a18')), () => 0, false, true);
  const g = b.build();
  g.rotateX(-Math.PI / 2);
  return g;
}
// The Lantern: a colossal living light. A pale stalk, a golden heart behind a
// crown of petals, and long glowing tentacles that drift up into the dark.
// aux.x: 0 rigid, else distance along a tentacle or petal; aux.y: its phase.
function nodeGeo(type) {
  const b = new Builder();
  if (type === 'scrap') {
    b.geo(new THREE.BoxGeometry(0.9, 0.08, 0.6).rotateZ(0.3).rotateX(0.2), null, (x, y, z) => (x > 0.2 ? rgb('#f0b13c') : rgb('#c9cdcf')));
    b.geo(new THREE.CylinderGeometry(0.08, 0.08, 0.8, 6).rotateZ(1.2).translate(0.1, 0.15, 0.1), null, () => rgb('#8d969b'));
    b.geo(new THREE.BoxGeometry(0.3, 0.25, 0.25).translate(-0.25, 0.12, -0.1), null, () => rgb('#e6e2d6'));
    b.geo(new THREE.SphereGeometry(0.06, 6, 4).translate(-0.25, 0.28, -0.1), null, () => rgb('#ff6040', 1));
  } else if (type === 'kelp') {
    for (let k = 0; k < 4; k++) b.blob(Math.cos(k * 1.6) * 0.18, 0.18 + (k % 2) * 0.15, Math.sin(k * 1.6) * 0.18, 0.17, 1, null, () => rgb('#d8c450', 0.25), 1, 1.2, 1);
  } else if (type === 'shell') {
    const rings = [];
    for (let k = 0; k <= 9; k++) { const t = k / 9; rings.push({ z: t * 0.8, rx: 0.06 + Math.sin(t * Math.PI * 0.85) * 0.3, ry: 0.06 + Math.sin(t * Math.PI * 0.85) * 0.25 }); }
    b.lathe(rings, 10, (k, a) => (k % 2 ? rgb('#f2b8a0') : rgb('#fff0e0')), () => 0);
    const g = b.build(); g.rotateY(0.6); g.rotateZ(0.3); g.translate(0, 0.15, -0.3);
    return g;
  } else if (type === 'glow') {
    b.blob(0, 0.05, 0, 0.3, 1, null, () => rgb('#1f3c48'), 1, 0.5, 1);
    for (let k = 0; k < 7; k++) b.blob(Math.cos(k * 0.9) * 0.22 * (k % 3) / 2, 0.25 + (k % 3) * 0.12, Math.sin(k * 0.9) * 0.22 * (k % 3) / 2, 0.11 + (k % 2) * 0.04, 1, null, () => rgb('#6ff7ff', 1));
  } else {
    for (let k = 0; k < 3; k++) b.blob(k * 0.3 - 0.3, 0.2, (k % 2) * 0.2, 0.28 - k * 0.04, 1, (x, y, z) => 1 + noise3(x * 5, y * 5, z * 5) * 0.2, () => rgb('#3a3442', 0.0));
    b.blob(0.05, 0.35, 0.05, 0.12, 0, null, () => rgb('#b49cff', 0.8));
  }
  return b.build();
}

// --------------------------------------------------------------------------
export const props = { nodeMeshes: {}, lantern: null, wreck: null, all: [], chunks: [], big: [] };

export function buildProps(scene) {
  const add = (m) => { scene.add(m); props.all.push(m); return m; };
  const addC = (m) => { const g = chunked(m); scene.add(g); props.all.push(g); return g; };
  props.wreck = add(buildWreck());
  props.big.push(props.wreck);
  buildDebris(add);

  // kelp forest: see kelp.js
  // sea grass
  {
    const n = isPhone ? Math.min(W.grass.length, 800) : W.grass.length;
    const mat = litMaterial({ nearFade: 2.5, deform: SWAY.replace(/SWAYAMP/g, '0.25'), rim: 0.3, side: THREE.DoubleSide, extra: 'col += alb * sunAt(vW.y) * 0.3 * vAux.x;' });
    const m = instancedOf(grassGeo(), mat, n);
    for (let i = 0; i < n; i++) { const g = W.grass[i]; place(m, i, g.x, g.y - 0.05, g.z, g.rot, 1, g.h); }
    finalizeInst(m); addC(m);
  }
  // coral by type, tinted per instance
  {
    const col = new THREE.Color();
    for (let type = 0; type < 5; type++) {
      const list = W.reef.filter((c) => c.type === type);
      if (!list.length) continue;
      const deform = type === 4 || type === 2 ? SWAY.replace(/SWAYAMP/g, type === 2 ? '0.15' : '0.5') : '';
      const mat = litMaterial({ nearFade: 2.5, deform, rim: 0.2, side: THREE.DoubleSide, glow: 1, emisCol: [0.6, 1.2, 1.4], extra: '' });
      mat.defines = { USE_COL: 1 };
      const m = instancedOf(coralGeo(type), mat, list.length);
      list.forEach((c, i) => {
        const s = c.s * (type === 1 ? 1.2 : type === 2 ? 1.1 : 1.4);
        place(m, i, c.x, c.y - 0.1, c.z, c.rot, s, s, c.nx, c.ny, c.nz, 0.6);
        const pal = CORAL_COLS[type];
        col.set(pal[Math.floor(c.hue * pal.length) % pal.length]);
        col.r = Math.pow(col.r, 2.2); col.g = Math.pow(col.g, 2.2); col.b = Math.pow(col.b, 2.2);
        m.setColorAt(i, col);
      });
      finalizeInst(m); addC(m);
    }
  }
  // rocks
  {
    const geos = rockGeometries(), mat = rockMaterial();
    geos.forEach((g, k) => {
      const list = W.rocks.filter((r, i) => i % geos.length === k);
      const m = instancedOf(g, mat, list.length);
      list.forEach((r, i) => place(m, i, r.x, r.y - r.s * 0.12, r.z, r.rot, r.s, r.s * 0.95, r.nx, r.ny, r.nz, 0.7));
      finalizeInst(m); addC(m);
    });
    // two hero outcrops, bedded and cracked blocks leaning together, by the wreck and the start
    const hg = heroRockGeometries();
    W.heroRocks = [];
    [[W.wreck.x - 3, W.wreck.z - 11, 3.6, 0.6], [W.wreck.x + 7, W.wreck.z + 11, 3.0, 2.1]].forEach(([x, z, s, rot], k) => {
      const y = dropTo(x, z, W.wreck.y + 25, W.wreck.y - 30);
      if (y == null) return;
      const m = instancedOf(hg[k], mat, 1);
      place(m, 0, x, y - s * 0.12, z, rot, s, s * 0.95, 0, 1, 0, 0.7);
      finalizeInst(m); addC(m);
      W.heroRocks.push({ x, y, z, s, rot, nx: 0, ny: 1, nz: 0, geo: k });
    });
  }
  // twilight and midnight sponges
  for (let type = 0; type < 3; type++) {
    const list = W.sponges.filter((s) => s.type === type);
    if (!list.length) continue;
    const mat = litMaterial({ deform: type ? SWAY.replace(/SWAYAMP/g, '0.2') : '', rim: 0.3, side: THREE.DoubleSide, emisCol: [0.9, 0.8, 1.4] });
    const m = instancedOf(spongeGeo(type), mat, list.length);
    list.forEach((s, i) => place(m, i, s.x, s.y - 0.05, s.z, s.rot, s.s * (type === 0 ? 1.4 : 1.6), s.s * (type === 0 ? 1.4 : 1.8), s.nx, s.ny, s.nz, 0.8));
    finalizeInst(m); addC(m);
  }
  // hadal floor: glass sponges and tube worms, vent chimneys
  {
    const m = instancedOf(glassSpongeGeo(), litMaterial({ rim: 0.6, side: THREE.DoubleSide, emisCol: [0.7, 1.2, 1.3] }), W.glassSponges.length);
    W.glassSponges.forEach((s, i) => place(m, i, s.x, s.y - 0.1, s.z, s.rot, s.s, s.s * 1.3));
    finalizeInst(m); addC(m);
    const t = instancedOf(tubeWormGeo(), litMaterial({ deform: SWAY.replace(/SWAYAMP/g, '0.2'), rim: 0.3, side: THREE.DoubleSide, emisCol: [1.4, 0.4, 0.4] }), W.tubeWorms.length);
    W.tubeWorms.forEach((s, i) => place(t, i, s.x, s.y - 0.05, s.z, s.rot, s.s, s.s));
    finalizeInst(t); addC(t);
    // keep the chimney colours: rebuild with colours copied
    const ch = new Builder();
    for (const vnt of VENTS) {
      const g = chimneyGeo(5 + vnt.h * 0.6);
      g.translate(vnt.x, vnt.y - 0.5, vnt.z);
      const P = g.attributes.position.array, N = g.attributes.normal.array, C = g.attributes.color.array, ix = g.index.array;
      const s0 = ch.count;
      for (let i = 0; i < P.length / 3; i++) ch.vert(P[i * 3], P[i * 3 + 1], P[i * 3 + 2], N[i * 3], N[i * 3 + 1], N[i * 3 + 2], [C[i * 4], C[i * 4 + 1], C[i * 4 + 2], C[i * 4 + 3]]);
      for (let i = 0; i < ix.length; i++) ch.i.push(s0 + ix[i]);
      vnt.topY = vnt.y - 0.5 + 5 + vnt.h * 0.6;
    }
    add(new THREE.Mesh(ch.build(), litMaterial({ rim: 0.1, emisCol: [1.6, 0.8, 0.4] })));
  }
  // material nodes
  for (const type of ['scrap', 'kelp', 'shell', 'glow', 'nodule']) {
    const list = W.nodes.filter((n) => n.type === type);
    const mat = litMaterial({ rim: 0.5, silver: type === 'nodule' ? 0.9 : type === 'scrap' ? 0.3 : 0, emisCol: type === 'glow' ? [0.6, 1.3, 1.4] : [1, 1, 1] });
    const m = add(instancedOf(nodeGeo(type), mat, list.length));
    m.userData.list = list;
    list.forEach((n, i) => place(m, i, n.x, n.y, n.z, n.rot, 1.15, 1.15, n.nx, n.ny, n.nz, 0.8));
    finalizeInst(m);
    props.nodeMeshes[type] = m;
  }
  // the Lantern
  {
    const m = add(buildLanternMesh());
    m.position.set(LANTERN.x, floorH(LANTERN.x, LANTERN.z) - 0.4, LANTERN.z);
    m.frustumCulled = false;
    m.updateMatrixWorld(true);
    props.big.push(m);
    props.lantern = m;
    props.lanternMotes = buildLanternMotes(isPhone ? 140 : 420);
    m.add(props.lanternMotes);
  }
  return props;
}

// Hide collected nodes (scale to zero) when their state changes.
const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
export function syncNodes() {
  for (const type in props.nodeMeshes) {
    const m = props.nodeMeshes[type];
    const list = m.userData.list;
    let dirty = false;
    list.forEach((n, i) => {
      if (n.shown === n.alive) return;
      n.shown = n.alive;
      dirty = true;
      if (n.alive) place(m, i, n.x, n.y, n.z, n.rot, 1.15, 1.15, n.nx, n.ny, n.nz, 0.8);
      else m.setMatrixAt(i, hidden);
    });
    if (dirty) m.instanceMatrix.needsUpdate = true;
  }
}
