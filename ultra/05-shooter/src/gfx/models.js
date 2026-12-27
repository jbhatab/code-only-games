// Procedural machine part models. Each part is built from bevelled boxes, chamfered cylinders and lathe profiles
// with material ids (see kit.js). Rigid parts are centred on their hit centre and face +Z; limb segments run from
// the joint at the origin along +Z for their length.

import * as THREE from 'three';
import { KitBuilder, bevelBox, chamferCyl, lathe } from './kit.js';
import { PARTS as BPARTS, GEO as BGEO } from './gen/machines.js';

// The detailed parts made in blender/machines.py (bevels, bolted panels, joints, pistons, camera eyes). They arrive
// as one packed blob, inflated once at load; phones keep the light shapes below.
let blenderParts = null;
// inflate a packed blob of parts (machines.js, hall.js): Int16 positions, Int8 normals, (ao, edge, kit id) bytes
export async function unpackParts(PARTS, GEO) {
  const bin = atob(GEO);
  const z = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) z[i] = bin.charCodeAt(i);
  const buf = await new Response(new Blob([z]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer();
  const out = {};
  for (const name in PARTS) {
    const P = PARTS[name], a = P.at, nv = P.nv;
    const p16 = new Int16Array(buf, a.p, nv * 3), c8 = new Uint8Array(buf, a.c, nv * 3);
    const pos = new Float32Array(nv * 3);
    for (let i = 0; i < nv * 3; i++) pos[i] = p16[i] * P.s;
    const col = new Float32Array(nv * 3);
    for (let i = 0; i < nv; i++) { col[i * 3] = c8[i * 3] / 255; col[i * 3 + 1] = c8[i * 3 + 1] / 255; col[i * 3 + 2] = (c8[i * 3 + 2] + 0.5) / 16; }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(buf, a.n, nv * 3), 3, true));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setIndex(new THREE.BufferAttribute(P.big ? new Uint32Array(buf, a.i, P.ni) : new Uint16Array(buf, a.i, P.ni), 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    out[name] = g;
  }
  return out;
}
export async function loadMachineParts() {
  if (blenderParts || typeof DecompressionStream === 'undefined') return;
  blenderParts = await unpackParts(BPARTS, BGEO);
}

const D2R = Math.PI / 180;
const cylZ = (r, len, seg = 10, c = 0.02, r2) => { const g = chamferCyl(r, len, seg, c, r2); g.rotateX(Math.PI / 2); g.translate(0, 0, len / 2); return g; };
const sphere = (r, ws = 14, hs = 10) => new THREE.SphereGeometry(r, ws, hs);

function limb(kb, len, w, h, id, opts = {}) {
  // a tapered box segment with a joint ball and a hydraulic rod
  kb.add(sphere(w * 0.75, 10, 8), 1, { p: [0, 0, 0] });
  const seg = bevelBox(w, h, len * 0.86, Math.min(w, h) * 0.22);
  kb.add(seg, id, { p: [0, 0, len * 0.5], s: [1, 1, 1] });
  if (opts.rod) kb.add(cylZ(w * 0.18, len * 0.7, 6, 0.01), 1, { p: [0, h * 0.62, len * 0.12] }, { cyl: true });
  if (opts.stripe) kb.add(bevelBox(w * 1.04, h * 1.04, len * 0.08, 0.01), 3, { p: [0, 0, len * 0.72] });
}

export function buildModels(detailed = false) {
  const M = {};
  let kb;

  // ---------------- TICK: a six legged crawler ----------------
  kb = new KitBuilder();
  kb.add(sphere(0.42, 16, 10), 0, { s: [1, 0.58, 1.15] });
  kb.add(bevelBox(0.58, 0.12, 0.7, 0.04), 3, { p: [0, 0.2, -0.05] });
  kb.add(bevelBox(0.3, 0.1, 0.36, 0.03), 2, { p: [0, 0.27, -0.12] });
  kb.add(sphere(0.3, 12, 8), 2, { p: [0, -0.1, -0.08], s: [1.2, 0.6, 1.4] });
  for (const s of [-1, 1]) kb.add(cylZ(0.045, 0.34, 6), 5, { p: [s * 0.16, 0.18, -0.48] }, { cyl: true });
  kb.add(bevelBox(0.5, 0.07, 0.12, 0.02), 7, { p: [0, 0.05, -0.5] });
  M.tickBody = kb.build();
  kb = new KitBuilder();
  kb.add(sphere(0.16, 12, 8), 11, { s: [1, 0.75, 0.7] });
  kb.add(new THREE.TorusGeometry(0.15, 0.03, 6, 14), 7, { p: [0, 0, 0.06] });
  kb.add(sphere(0.06, 8, 6), 7, { p: [0, 0, 0.1] });
  M.tickEye = kb.build();
  kb = new KitBuilder(); limb(kb, 0.55, 0.1, 0.12, 0, { stripe: true }); M.tickLegA = kb.build();
  kb = new KitBuilder();
  kb.add(sphere(0.07, 8, 6), 1);
  kb.add(cylZ(0.06, 0.6, 6, 0.01, 0.02), 2, { p: [0, 0, 0.02] }, { cyl: true });
  kb.add(cylZ(0.022, 0.12, 6, 0.005, 0.004), 1, { p: [0, 0, 0.62] }, { cyl: true });
  M.tickLegB = kb.build();

  // ---------------- HORNET: a ducted four rotor drone ----------------
  kb = new KitBuilder();
  kb.add(lathe([[0.0, -0.32], [0.34, -0.26], [0.48, -0.06], [0.46, 0.1], [0.3, 0.26], [0.0, 0.3]], 10), 0, { s: [1, 1, 1.1] });
  kb.add(bevelBox(0.7, 0.08, 0.5, 0.03), 3, { p: [0, 0.25, -0.05] });
  kb.add(bevelBox(0.16, 0.16, 0.5, 0.04), 2, { p: [0, 0.3, -0.25] });
  kb.add(new THREE.TorusGeometry(0.46, 0.035, 6, 20), 7, { p: [0, -0.04, 0], r: [Math.PI / 2, 0, 0] });
  M.hornetBody = kb.build();
  kb = new KitBuilder();
  kb.add(sphere(0.19, 12, 8), 11, { s: [1, 0.8, 0.6] });
  kb.add(new THREE.TorusGeometry(0.17, 0.035, 6, 14), 2, { p: [0, 0, 0.05] });
  kb.add(sphere(0.08, 8, 6), 7, { p: [0, 0, 0.09] });
  M.hornetEye = kb.build();
  kb = new KitBuilder();
  kb.add(bevelBox(0.12, 0.1, 0.62, 0.03), 2, { p: [0, 0, 0.2] });
  kb.add(bevelBox(0.14, 0.04, 0.3, 0.015), 3, { p: [0, 0.06, 0.12] });
  M.hornetArm = kb.build();
  kb = new KitBuilder();
  kb.add(lathe([[0.36, -0.07], [0.4, -0.07], [0.4, 0.07], [0.36, 0.07]], 20), 0, {}, { cyl: true });
  kb.add(chamferCyl(0.07, 0.12, 10, 0.02), 1, {}, { cyl: true });
  for (let i = 0; i < 3; i++) kb.add(bevelBox(0.62, 0.015, 0.09, 0.005), 1, { r: [0.25, i * Math.PI / 3, 0], order: 'YXZ' });
  M.hornetRotor = kb.build();
  kb = new KitBuilder();
  kb.add(bevelBox(0.2, 0.18, 0.34, 0.05), 2);
  kb.add(cylZ(0.05, 0.3, 8), 1, { p: [0, -0.02, 0.1] }, { cyl: true });
  kb.add(chamferCyl(0.04, 0.04, 8, 0.01), 7, { p: [0, -0.02, 0.41], r: [Math.PI / 2, 0, 0] });
  M.hornetGun = kb.build();

  // ---------------- WELDER: a reverse jointed flanker with a torch arm ----------------
  kb = new KitBuilder();
  kb.add(bevelBox(0.5, 0.26, 0.36, 0.06), 2);
  kb.add(chamferCyl(0.1, 0.56, 10, 0.02), 1, { r: [0, 0, Math.PI / 2] }, { cyl: true });
  M.welderPelvis = kb.build();
  kb = new KitBuilder();
  kb.add(bevelBox(0.72, 0.62, 0.5, 0.1), 0, { p: [0, 0.02, 0] });
  kb.add(bevelBox(0.5, 0.3, 0.18, 0.05), 3, { p: [0, 0.14, 0.22] });
  kb.add(bevelBox(0.36, 0.12, 0.08, 0.02), 7, { p: [0, -0.08, 0.26] });
  kb.add(bevelBox(0.34, 0.46, 0.3, 0.06), 2, { p: [0, 0.0, -0.32] });
  for (const s of [-1, 1]) {
    kb.add(bevelBox(0.24, 0.22, 0.32, 0.05), 0, { p: [s * 0.46, 0.2, 0] });
    kb.add(cylZ(0.04, 0.3, 6), 5, { p: [s * 0.12, 0.26, -0.48] }, { cyl: true });
  }
  M.welderTorso = kb.build();
  kb = new KitBuilder();
  kb.add(bevelBox(0.3, 0.24, 0.36, 0.07), 0);
  kb.add(bevelBox(0.26, 0.07, 0.06, 0.02), 7, { p: [0, 0.02, 0.18] });
  kb.add(bevelBox(0.05, 0.22, 0.05, 0.01), 2, { p: [0.12, 0.2, -0.08] });
  M.welderHead = kb.build();
  kb = new KitBuilder(); limb(kb, 0.62, 0.14, 0.17, 0, { rod: true }); M.welderLegA = kb.build();
  kb = new KitBuilder();
  limb(kb, 0.68, 0.12, 0.14, 2, {});
  kb.add(bevelBox(0.18, 0.08, 0.32, 0.03), 2, { p: [0, -0.02, 0.7] });
  M.welderLegB = kb.build();
  kb = new KitBuilder(); limb(kb, 0.5, 0.11, 0.12, 0, { stripe: true }); M.welderArm = kb.build();
  kb = new KitBuilder();
  limb(kb, 0.42, 0.13, 0.13, 2, {});
  kb.add(cylZ(0.07, 0.18, 10, 0.02, 0.05), 5, { p: [0, 0, 0.42] }, { cyl: true });
  kb.add(cylZ(0.035, 0.08, 8, 0.01), 7, { p: [0, 0, 0.6] }, { cyl: true });
  kb.add(cylZ(0.025, 0.36, 6), 13, { p: [0.08, 0.06, 0.06] }, { cyl: true });
  M.welderTorch = kb.build();
  kb = new KitBuilder();
  limb(kb, 0.42, 0.13, 0.13, 2, {});
  for (let k = 0; k < 3; k++) {
    const a = (k - 1) * 0.5;
    kb.add(bevelBox(0.04, 0.05, 0.22, 0.01), 1, { p: [Math.sin(a) * 0.08, Math.cos(a) * 0.04, 0.52], r: [0.25, a * 0.5, 0] });
  }
  M.welderClaw = kb.build();

  // ---------------- SMELTER: an armoured quadruped carrying a crucible ----------------
  kb = new KitBuilder();
  kb.add(bevelBox(1.6, 1.0, 1.9, 0.18), 0);
  kb.add(bevelBox(1.3, 0.3, 1.5, 0.1), 2, { p: [0, -0.55, 0] });
  kb.add(bevelBox(1.66, 0.14, 0.3, 0.04), 3, { p: [0, 0.38, 0.6] });
  for (const s of [-1, 1]) {
    kb.add(bevelBox(0.18, 0.5, 1.4, 0.05), 2, { p: [s * 0.86, 0, -0.1] });
    for (let k = 0; k < 4; k++) kb.add(bevelBox(0.06, 0.32, 0.1, 0.015), 7, { p: [s * 0.95, 0.02, -0.55 + k * 0.32] });
  }
  kb.add(cylZ(0.12, 0.6, 10), 5, { p: [0.4, 0.3, -1.25] }, { cyl: true });
  kb.add(cylZ(0.12, 0.6, 10), 5, { p: [-0.4, 0.3, -1.25] }, { cyl: true });
  M.smelterHull = kb.build();
  kb = new KitBuilder();
  kb.add(bevelBox(0.34, 0.12, 0.12, 0.03), 7);
  kb.add(bevelBox(0.44, 0.2, 0.08, 0.03), 2, { p: [0, 0, -0.06] });
  M.smelterEye = kb.build();
  kb = new KitBuilder();
  kb.add(bevelBox(0.82, 1.02, 0.18, 0.06), 3);
  kb.add(bevelBox(0.74, 0.12, 0.2, 0.03), 2, { p: [0, 0.3, 0.02] });
  kb.add(bevelBox(0.74, 0.12, 0.2, 0.03), 2, { p: [0, -0.3, 0.02] });
  for (const y of [-0.42, 0.42]) for (const x of [-0.32, 0.32]) kb.add(chamferCyl(0.04, 0.05, 6, 0.01), 1, { p: [x, y, 0.1], r: [Math.PI / 2, 0, 0] });
  M.smelterPlate = kb.build();
  kb = new KitBuilder();
  kb.add(lathe([[0.3, -0.45], [0.55, -0.3], [0.62, 0.1], [0.58, 0.35], [0.5, 0.35], [0.52, 0.08], [0.45, -0.25], [0.0, -0.3]], 18), 2, {}, { cyl: true });
  kb.add(chamferCyl(0.5, 0.05, 18, 0.01), 15, { p: [0, 0.25, 0] }, { cyl: true });
  kb.add(new THREE.TorusGeometry(0.6, 0.05, 6, 18), 1, { p: [0, 0.36, 0], r: [Math.PI / 2, 0, 0] });
  M.smelterCrucible = kb.build();
  kb = new KitBuilder(); limb(kb, 1.05, 0.24, 0.3, 0, { rod: true, stripe: true }); M.smelterLegA = kb.build();
  kb = new KitBuilder();
  limb(kb, 1.3, 0.2, 0.24, 2, {});
  kb.add(chamferCyl(0.26, 0.14, 12, 0.03), 2, { p: [0, 0, 1.3], r: [Math.PI / 2, 0, 0] }, { cyl: true });
  M.smelterLegB = kb.build();

  // ---------------- LANCER: a tall tripod sniper ----------------
  kb = new KitBuilder();
  kb.add(bevelBox(0.62, 0.44, 0.62, 0.1), 0);
  kb.add(chamferCyl(0.36, 0.14, 6, 0.03), 2, { p: [0, -0.26, 0] });
  kb.add(bevelBox(0.3, 0.5, 0.22, 0.04), 2, { p: [0, 0.1, -0.38] });
  for (let i = 0; i < 3; i++) kb.add(bevelBox(0.05, 0.36, 0.05, 0.01), 6, { p: [0, 0.12, -0.5 + i * 0.0], r: [0, 0, 0] });
  M.lancerBody = kb.build();
  kb = new KitBuilder();
  kb.add(bevelBox(0.46, 0.4, 0.6, 0.1), 0, { p: [0, 0, -0.08] });
  kb.add(cylZ(0.12, 1.0, 10, 0.02, 0.09), 2, { p: [0, -0.02, 0.15] }, { cyl: true });
  kb.add(cylZ(0.17, 0.12, 12, 0.03), 1, { p: [0, -0.02, 0.45] }, { cyl: true });
  kb.add(cylZ(0.15, 0.08, 12, 0.02), 1, { p: [0, -0.02, 0.8] }, { cyl: true });
  kb.add(chamferCyl(0.09, 0.03, 12, 0.01), 6, { p: [0, -0.02, 1.16], r: [Math.PI / 2, 0, 0] });
  kb.add(sphere(0.13, 12, 8), 11, { p: [0.14, 0.08, 0.2] });
  kb.add(bevelBox(0.5, 0.06, 0.3, 0.02), 3, { p: [0, 0.22, -0.1] });
  M.lancerHead = kb.build();
  kb = new KitBuilder(); limb(kb, 1.45, 0.11, 0.13, 0, { rod: true, stripe: true }); M.lancerLegA = kb.build();
  kb = new KitBuilder();
  kb.add(sphere(0.08, 8, 6), 1);
  kb.add(cylZ(0.07, 1.55, 8, 0.01, 0.03), 2, {}, { cyl: true });
  kb.add(cylZ(0.03, 0.12, 6), 1, { p: [0, 0, 1.55] }, { cyl: true });
  M.lancerLegB = kb.build();

  // ---------------- THE FOUNDRY HEART ----------------
  kb = new KitBuilder();
  kb.add(new THREE.IcosahedronGeometry(1.25, 2), 15);
  for (let i = 0; i < 6; i++) kb.add(new THREE.TorusGeometry(1.32, 0.07, 6, 28), 2, { r: [i * Math.PI / 6, i * 0.7, 0] });
  M.heartCore = kb.build();
  kb = new KitBuilder();
  kb.add(lathe([[0.0, -0.55], [0.5, -0.35], [0.62, 0.0], [0.55, 0.25], [0.0, 0.3]], 16), 2, {}, { cyl: true });
  kb.add(sphere(0.36, 14, 10), 7, { p: [0, -0.36, 0] });
  kb.add(new THREE.TorusGeometry(0.42, 0.06, 6, 18), 1, { p: [0, -0.3, 0], r: [Math.PI / 2, 0, 0] });
  M.heartEye = kb.build();
  kb = new KitBuilder();
  {
    // a curved armour plate: a quarter of a thick spherical shell, facing +Z
    const g = new THREE.SphereGeometry(1.7, 12, 10, -Math.PI / 4 + Math.PI / 2 - 0.05, Math.PI / 2 - 0.1, Math.PI * 0.18, Math.PI * 0.64);
    g.translate(0, 0, -1.35);
    kb.add(g, 0, {}, { edge: 0.3 });
    const g2 = new THREE.SphereGeometry(1.62, 12, 10, -Math.PI / 4 + Math.PI / 2 - 0.05, Math.PI / 2 - 0.1, Math.PI * 0.18, Math.PI * 0.64);
    g2.translate(0, 0, -1.35); g2.scale(1, 1, 1);
    const idx = g2.index.array; for (let i = 0; i < idx.length; i += 3) { const t = idx[i]; idx[i] = idx[i + 2]; idx[i + 2] = t; }
    kb.add(g2, 2, {}, { ao: 0.4 });
    kb.add(bevelBox(1.4, 0.12, 0.12, 0.03), 3, { p: [0, 0.9, 0.2] });
    kb.add(bevelBox(1.4, 0.12, 0.12, 0.03), 3, { p: [0, -0.9, 0.2] });
  }
  M.heartShell = kb.build();
  kb = new KitBuilder();
  // a vent stack: square chimney with glowing louvres
  kb.add(bevelBox(1.4, 2.6, 1.3, 0.12), 0, { p: [0, 0.7, 0] });
  kb.add(bevelBox(1.55, 0.25, 1.45, 0.06), 3, { p: [0, 2.05, 0] });
  for (let k = 0; k < 5; k++) kb.add(bevelBox(1.0, 0.1, 0.12, 0.02), 7, { p: [0, 0.0 + k * 0.38, 0.62] });
  kb.add(bevelBox(1.1, 0.12, 1.0, 0.03), 15, { p: [0, 2.12, 0] });
  for (const s of [-1, 1]) kb.add(cylZ(0.12, 1.1, 8), 5, { p: [s * 0.55, 0.2, -1.0] }, { cyl: true });
  M.heartVent = kb.build();
  kb = new KitBuilder();
  kb.add(new THREE.TorusGeometry(3.0, 0.32, 10, 48), 0, { r: [Math.PI / 2, 0, 0] });
  kb.add(new THREE.TorusGeometry(3.0, 0.12, 6, 48), 7, { p: [0, -0.3, 0], r: [Math.PI / 2, 0, 0] });
  for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; kb.add(bevelBox(1.6, 0.3, 0.3, 0.05), 2, { p: [Math.sin(a) * 2.2, 0, Math.cos(a) * 2.2], r: [0, a + Math.PI / 2, 0] }); }
  M.heartRing = kb.build();
  kb = new KitBuilder();
  kb.add(lathe([[0.0, 0.9], [0.8, 0.8], [1.5, 0.2], [1.6, -0.4], [1.2, -0.6], [0.0, -0.6]], 16), 0, {}, { cyl: true });
  kb.add(chamferCyl(0.5, 1.2, 12, 0.05), 2, { p: [0, 1.2, 0] }, { cyl: true });
  kb.add(new THREE.TorusGeometry(1.55, 0.08, 6, 24), 3, { p: [0, -0.1, 0], r: [Math.PI / 2, 0, 0] });
  M.heartCap = kb.build();
  kb = new KitBuilder();
  limb(kb, 5.6, 0.5, 0.6, 0, { rod: true, stripe: true });
  M.heartArm = kb.build();
  kb = new KitBuilder();
  kb.add(lathe([[0.25, -0.75], [0.85, -0.55], [1.0, 0.1], [0.95, 0.45], [0.85, 0.45], [0.88, 0.1], [0.75, -0.45], [0.0, -0.55]], 18), 2, {}, { cyl: true });
  kb.add(chamferCyl(0.82, 0.06, 18, 0.01), 15, { p: [0, 0.3, 0] }, { cyl: true });
  kb.add(bevelBox(0.3, 1.2, 0.3, 0.05), 0, { p: [0, 1.0, 0] });
  M.heartLadle = kb.build();
  kb = new KitBuilder();
  kb.add(chamferCyl(0.12, 1, 8, 0.0), 2, { p: [0, 0.5, 0] }, { cyl: true });
  M.heartCable = kb.build();
  kb = new KitBuilder();
  kb.add(chamferCyl(0.3, 1, 10, 0.0, 0.22), 15, { p: [0, -0.5, 0] }, { cyl: true });
  M.heartStream = kb.build();

  // pickups
  kb = new KitBuilder();
  kb.add(chamferCyl(0.16, 0.42, 12, 0.04), 9, {}, { cyl: true });
  kb.add(chamferCyl(0.12, 0.34, 12, 0.02), 6, {}, { cyl: true });
  kb.add(chamferCyl(0.17, 0.06, 12, 0.02), 2, { p: [0, 0.2, 0] }, { cyl: true });
  kb.add(chamferCyl(0.17, 0.06, 12, 0.02), 2, { p: [0, -0.2, 0] }, { cyl: true });
  M.pickCool = kb.build();
  kb = new KitBuilder();
  kb.add(bevelBox(0.4, 0.22, 0.28, 0.04), 0);
  kb.add(bevelBox(0.42, 0.06, 0.3, 0.02), 3, { p: [0, 0.06, 0] });
  for (let i = 0; i < 4; i++) kb.add(cylZ(0.03, 0.1, 6), 7, { p: [-0.12 + i * 0.08, 0.12, -0.05], r: [-Math.PI / 2, 0, 0] }, { cyl: true });
  M.pickAmmo = kb.build();
  kb = new KitBuilder();
  kb.add(chamferCyl(0.011, 0.045, 8, 0.003), 14, {}, { cyl: true });
  kb.add(chamferCyl(0.015, 0.006, 8, 0.002), 14, { p: [0, -0.022, 0] }, { cyl: true });
  M.shell = kb.build();
  kb = new KitBuilder();
  kb.add(chamferCyl(0.021, 0.075, 10, 0.004), 13, {}, { cyl: true });
  kb.add(chamferCyl(0.023, 0.022, 10, 0.003), 14, { p: [0, -0.03, 0] }, { cyl: true });
  M.cshell = kb.build();
  kb = new KitBuilder();
  kb.add(bevelBox(0.05, 0.16, 0.09, 0.01), 0);
  kb.add(bevelBox(0.052, 0.03, 0.092, 0.006), 3, { p: [0, -0.07, 0] });
  M.mag = kb.build();
  // the simple shapes stay on as shadow proxies: the shadow maps never see the bolts, only the eye does
  M.proxy = {};
  if (detailed && blenderParts) for (const k in blenderParts) if (k !== 'heartStream' && M[k]) { M.proxy[k] = M[k]; M[k] = blenderParts[k]; }
  // feet only exist in the detailed set (the light machines end their legs in pads)
  if (detailed && blenderParts) for (const k in blenderParts) if (!M[k] && /Foot$/.test(k)) M[k] = blenderParts[k];
  return M;
}
