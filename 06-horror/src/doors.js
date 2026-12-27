// Doors: swinging leaves, locks, bars, and the noise they make.
import * as THREE from 'three';
import { doors, doorSide, roomAt } from './world.js';
import { G, emitNoise, say } from './state.js';
import { ROOMS } from './layout.js';
import * as sfx from './audio.js';

const D2R = Math.PI / 180;
const OPEN_ANGLE = 100 * D2R;
const LEAF_H = 2.3;
let leafMesh = null, leaves = [], frontLeaves = [];
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _e = new THREE.Euler();
const Y = new THREE.Vector3(0, 1, 0);

export function resetDoors() {
  for (const d of doors) {
    d.open = d.type === 'arch' ? 1 : 0; d.target = d.open; d.locked = !!d.lock; d.speed = 1; d.hunterBusy = 0;
    d.creakT = 0;
  }
  // a few doors start ajar, which looks better and gives the hunter routes
  for (const id of ['d_office', 'd_writing', 'd_s6', 'd_lounge_g', 'd_kitchen', 'd_s5b']) {
    const d = doors.find(x => x.id === id); if (d) { d.open = d.target = 0.75; }
  }
  const din = doors.find(x => x.id === 'd_dining'); if (din) din.open = din.target = 1;
}

// Panelled leaf: 1 m wide, 2.3 m tall, hinge on local x = 0.
function leafGeometry() {
  const parts = [];
  const slab = new THREE.BoxGeometry(1, LEAF_H, 0.045); slab.translate(0.5, LEAF_H / 2, 0); parts.push(slab);
  const panel = (x, y, w, h) => {
    for (const s of [-1, 1]) {
      const g = new THREE.BoxGeometry(w, h, 0.012); g.translate(x, y, s * 0.028); parts.push(g);
      const f = new THREE.BoxGeometry(w + 0.05, h + 0.05, 0.006); f.translate(x, y, s * 0.0255); parts.push(f);
    }
  };
  panel(0.5, 1.72, 0.66, 0.78);
  panel(0.5, 0.6, 0.66, 0.78);
  const knob = new THREE.SphereGeometry(0.032, 10, 8);
  for (const s of [-1, 1]) { const k = knob.clone(); k.translate(0.89, 1.0, s * 0.065); parts.push(k);
    const st = new THREE.CylinderGeometry(0.01, 0.01, 0.05, 6); st.rotateX(Math.PI / 2); st.translate(0.89, 1.0, s * 0.04); parts.push(st);
    const plate = new THREE.BoxGeometry(0.06, 0.2, 0.008); plate.translate(0.89, 0.97, s * 0.027); parts.push(plate); }
  const g = mergeSimple(parts);
  return g;
}

// Glazed front door leaf
function frontLeafGeometry(w, h) {
  const parts = [];
  const add = (gw, gh, gd, x, y, z) => { const g = new THREE.BoxGeometry(gw, gh, gd); g.translate(x, y, z); parts.push(g); };
  add(0.12, h, 0.07, 0.06, h / 2, 0); add(0.12, h, 0.07, w - 0.06, h / 2, 0);
  add(w, 0.14, 0.07, w / 2, h - 0.07, 0); add(w, 0.9, 0.07, w / 2, 0.45, 0); add(w, 0.08, 0.07, w / 2, 1.9, 0);
  add(0.05, h - 1.1, 0.05, w / 2, 0.9 + (h - 1.1) / 2, 0);
  const handle = new THREE.CylinderGeometry(0.018, 0.018, 0.6, 8); handle.translate(w - 0.2, 1.15, 0.07); parts.push(handle);
  const handle2 = handle.clone(); handle2.translate(0, 0, -0.14); parts.push(handle2);
  return mergeSimple(parts);
}

export function mergeSimple(list) {
  let nv = 0, ni = 0;
  for (const g of list) { nv += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2);
  const index = new Uint32Array(ni);
  let vo = 0, io = 0;
  for (const g of list) {
    const c = g.attributes.position.count;
    pos.set(g.attributes.position.array, vo * 3);
    nor.set(g.attributes.normal.array, vo * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array, vo * 2);
    if (g.index) { const a = g.index.array; for (let k = 0; k < a.length; k++) index[io + k] = a[k] + vo; io += a.length; }
    else { for (let k = 0; k < c; k++) index[io + k] = vo + k; io += c; }
    vo += c;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setIndex(new THREE.BufferAttribute(index, 1));
  return out;
}

function addConstAttrs(g, r, gg, b, room, sky) {
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3), info = new Float32Array(n * 2);
  for (let k = 0; k < n; k++) { col[k * 3] = r; col[k * 3 + 1] = gg; col[k * 3 + 2] = b; info[k * 2] = room; info[k * 2 + 1] = sky; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('info', new THREE.BufferAttribute(info, 2));
}

export function buildDoorMeshes(scene, woodMat, frontMat) {
  const geo = leafGeometry();
  addConstAttrs(geo, 0.62, 0.5, 0.42, -1, 0.15);
  leaves = [];
  for (const d of doors) {
    if (d.type === 'arch' || d.id === 'front') continue;
    const n = d.type === 'double' ? 2 : 1;
    for (let k = 0; k < n; k++) leaves.push({ d, k, n });
  }
  leafMesh = new THREE.InstancedMesh(geo, woodMat, leaves.length);
  leafMesh.castShadow = true; leafMesh.receiveShadow = true;
  leafMesh.frustumCulled = false;
  leafMesh.name = 'doors';
  scene.add(leafMesh);
  const front = doors.find(d => d.id === 'front');
  frontLeaves = [];
  for (let k = 0; k < 2; k++) {
    const g = frontLeafGeometry(front.w / 2, front.h);
    addConstAttrs(g, 0.5, 0.42, 0.36, -1, 0.5);
    const m = new THREE.Mesh(g, frontMat);
    m.castShadow = true; m.receiveShadow = true;
    scene.add(m); frontLeaves.push({ mesh: m, d: front, k });
  }
  updateDoorMeshes(true);
}

let lastHash = -1;
export function updateDoorMeshes(force) {
  if (!leafMesh) return;
  let hash = 0;
  for (const d of doors) hash = (hash * 31 + Math.round(d.open * 500)) | 0;
  if (!force && hash === lastHash) return;
  lastHash = hash;
  leaves.forEach((L, i) => {
    leafTransform(L.d, L.k, L.n, _m);
    leafMesh.setMatrixAt(i, _m);
  });
  leafMesh.instanceMatrix.needsUpdate = true;
  for (const F of frontLeaves) { leafTransform(F.d, F.k, 2, F.mesh.matrix, true); F.mesh.matrixAutoUpdate = false; F.mesh.matrixWorldNeedsUpdate = true; }
}

function leafTransform(d, k, n, out, front) {
  const def = d.def;
  const half = d.w / 2;
  const lw = d.w / n;
  const hinge = n === 2 ? k : (def.hinge || 0);
  const swing = def.swing || 1;
  const a = d.open * OPEN_ANGLE * (n === 2 ? 0.92 : 1);
  let theta, hx, hz;
  if (d.dir === 'x') {
    hx = d.x; hz = hinge === 0 ? d.z - half : d.z + half;
    const tc = hinge === 0 ? -90 * D2R : 90 * D2R;
    theta = hinge === 0 ? tc + swing * a : tc - swing * a;
  } else {
    hz = d.z; hx = hinge === 0 ? d.x - half : d.x + half;
    const tc = hinge === 0 ? 0 : Math.PI;
    theta = hinge === 0 ? tc - swing * a : tc + swing * a;
  }
  _q.setFromAxisAngle(Y, theta);
  _p.set(hx, 0, hz);
  if (front) _s.set(1, 1, 1);
  else _s.set(lw * 0.998, (d.h + 0.015) / LEAF_H, 1);
  out.compose(_p, _q, _s);
}

// ---------------------------------------------------------------- logic
export function updateDoors(dt) {
  for (const d of doors) {
    if (d.type === 'arch') continue;
    if (d.open !== d.target) {
      const step = dt / d.speed;
      if (d.open < d.target) d.open = Math.min(d.target, d.open + step);
      else d.open = Math.max(d.target, d.open - step);
      if (d.open === 0 && d.target === 0) sfx.doorLatch(d.x, 1.0, d.z, d.speed > 1.5 ? 0.4 : 1);
    }
  }
}

export function setDoor(d, open, slow, who) {
  if (d.type === 'arch') return;
  d.target = open ? 1 : 0;
  d.speed = slow ? 2.4 : 0.85;
  const loud = slow ? 3.2 : 8.5;
  if (who !== 'script') emitNoise(d.x, d.z, loud, who === 'hunter' ? 'hunter' : 'player', 'door');
  sfx.doorCreak(d.x, 1.2, d.z, slow ? 0.45 : 1, d.speed, d.type === 'double');
}

// What happens when the player uses a door. Returns a short message or null.
export function useDoor(d, px, pz, slow) {
  if (d.id === 'front') return null;
  if (d.locked) {
    if (d.lock === 'bar') {
      const side = doorSide(d, px, pz);
      if (side === d.bar) {
        d.locked = false; sfx.barLift(d.x, 1.1, d.z);
        emitNoise(d.x, d.z, 6, 'player', 'bar');
        say('You lift the bar.', 2);
        setDoor(d, true, slow, 'player');
        return 'unbar';
      }
      sfx.rattle(d.x, 1.0, d.z); emitNoise(d.x, d.z, 7, 'player', 'rattle');
      say('Barred from the other side.', 2.2);
      return 'barred';
    }
    if (G.keys.has(d.lock)) {
      d.locked = false; sfx.unlock(d.x, 1.0, d.z);
      emitNoise(d.x, d.z, 3.5, 'player', 'keys');
      say('Unlocked.', 1.5);
      return 'unlock';
    }
    sfx.rattle(d.x, 1.0, d.z); emitNoise(d.x, d.z, 7, 'player', 'rattle');
    const names = { suite7: 'It needs the Suite 7 key.', manager: "Locked. The manager's door.", staff: 'Locked. STAFF ONLY.', ballroom: 'The ballroom is locked.' };
    say(names[d.lock] || 'Locked.', 2.4);
    return 'locked';
  }
  setDoor(d, d.target < 0.5, slow, 'player');
  return d.target > 0.5 ? 'open' : 'close';
}

export function doorById(id) { return doors.find(d => d.id === id); }
export function doorLabel(d, px, pz) {
  if (d.locked) {
    if (d.lock === 'bar') return doorSide(d, px, pz) === d.bar ? 'Lift bar' : 'Barred';
    return G.keys.has(d.lock) ? 'Unlock' : 'Locked';
  }
  return d.target > 0.5 ? 'Close' : 'Open';
}
export { ROOMS, roomAt };
