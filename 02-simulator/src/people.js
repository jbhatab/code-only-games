// The regulars. Heads and bodies are sculpted per character; limbs, hands, eyes, brows and mouths are
// shared instanced meshes so the whole crowd costs a handful of draw calls. Arms and legs are posed with
// two bone inverse kinematics every frame; faces change with mood.

import * as THREE from 'three';
import { Sculpt, P, meshSculpt, clayMaterial } from './clay.js';
import { figure } from './figure.js';
import * as L from './layout.js';
import { clamp, lerp, damp, TAU } from './util.js';
import { pause } from './props.js';

const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpS = new THREE.Vector3(), tmpP = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3();

function sqrtColor(hex) { const c = new THREE.Color(hex); return new THREE.Color(Math.sqrt(c.r), Math.sqrt(c.g), Math.sqrt(c.b)); }
function shade(hex, k) { const c = new THREE.Color(hex); c.offsetHSL(0, 0, k); return '#' + c.getHexString(); }

// ---------- heads ----------
function buildHead(def, F) {
  const lk = def.look;
  const r = F.headR;
  const s = new Sculpt({ warp: r * 0.035, warpF: 9, lump: r * 0.008, lumpF: 22, seed: def.id.length * 7 + 3, mottle: 0.05 });
  const skin = lk.skin, hair = lk.hair;
  const hs = lk.head || [1, 1, 1];
  if (def.cat) return buildCatHead(def, F);
  s.add(P.ellipsoid([0, 0, 0], r * hs[0], r * hs[1], r * hs[2]), skin, r * 0.1);
  s.add(P.sphere([0, -r * 0.32, r * 0.22], r * 0.66), skin, r * 0.35); // cheeks and jaw
  for (const sx of [-1, 1]) s.add(P.sphere([sx * r * 0.96 * hs[0], -r * 0.05, -r * 0.02], r * 0.19), shade(skin, -0.03), r * 0.08);
  // nose
  const nz = r * hs[2];
  switch (lk.nose) {
    case 'round': s.add(P.sphere([0, -r * 0.14, nz * 0.98], r * 0.17), shade(skin, -0.02), r * 0.08); break;
    case 'button': s.add(P.sphere([0, -r * 0.12, nz * 0.97], r * 0.1), shade(skin, 0.0), r * 0.06); break;
    case 'long': s.add(P.capsule([0, r * 0.02, nz * 0.92], [0, -r * 0.2, nz * 1.12], r * 0.085), shade(skin, -0.02), r * 0.06); break;
    case 'wide': s.add(P.ellipsoid([0, -r * 0.15, nz * 0.97], r * 0.2, r * 0.11, r * 0.12), shade(skin, -0.03), r * 0.07); break;
    case 'big': s.add(P.sphere([0, -r * 0.14, nz * 0.98], r * 0.21), shade(skin, -0.04), r * 0.08); break;
    default: s.add(P.sphere([0, -r * 0.12, nz * 0.97], r * 0.08), skin, r * 0.05);
  }
  // eye sockets the bead eyes sit in
  for (const sx of [-1, 1]) s.sub(P.sphere(eyePos(F, lk, sx), r * 0.11), r * 0.05);
  // blush
  for (const sx of [-1, 1]) s.paint(P.sphere([sx * r * 0.5, -r * 0.28, r * 0.8], r * 0.13), '#ec9a86', r * 0.08);
  if (lk.freckles) for (let i = 0; i < 6; i++) s.paint(P.sphere([(i < 3 ? -1 : 1) * r * (0.36 + (i % 3) * 0.1), -r * (0.16 + (i % 2) * 0.06), r * 0.9], r * 0.022), '#a0603a', r * 0.01);
  if (lk.eyes === 'tired') for (const sx of [-1, 1]) s.paint(P.ellipsoid([sx * r * 0.36, -r * 0.08, r * 0.86], r * 0.14, r * 0.05, r * 0.1), shade(skin, -0.12), r * 0.04);
  const style = lk.hairStyle;
  if (style === 'cap') {
    for (const sx of [-1, 1]) s.add(P.sphere([sx * r * 0.82, -r * 0.08, -r * 0.3], r * 0.34), hair, r * 0.1);
    s.add(P.ellipsoid([0, r * 0.5, -r * 0.04], r * 1.04, r * 0.5, r * 1.06), lk.cap, r * 0.06);
    s.add(P.ellipsoid([0, r * 0.42, r * 0.78], r * 0.62, r * 0.07, r * 0.46, [0, 0.2, 0]), shade(lk.cap, -0.05), r * 0.04);
    s.add(P.sphere([0, r * 0.98, -r * 0.04], r * 0.07), shade(lk.cap, -0.08), r * 0.03);
  } else if (style === 'hood') {
    s.add(P.diff(P.ellipsoid([0, r * 0.08, -r * 0.12], r * 1.25, r * 1.2, r * 1.2), P.ellipsoid([0, -r * 0.08, r * 0.62], r * 0.86, r * 0.92, r * 0.95), r * 0.08), lk.hood, r * 0.05);
    s.add(P.ellipsoid([0, r * 0.52, r * 0.6], r * 0.62, r * 0.24, r * 0.3), hair, r * 0.06);
    s.add(P.torus([0, -r * 0.05, r * 0.6], r * 0.86, r * 0.07, [0, Math.PI / 2 - 0.05, 0]), shade(lk.hood, -0.06), r * 0.03);
  } else if (style === 'bun') {
    s.add(P.diff(P.ellipsoid([0, r * 0.22, -r * 0.08], r * 1.06 * hs[0], r * 0.88, r * 1.06), P.ellipsoid([0, -r * 0.25, r * 0.7], r * 0.95, r * 0.75, r * 0.65), r * 0.08), hair, r * 0.05);
    s.add(P.sphere([0, r * 0.96, -r * 0.36], r * 0.36), hair, r * 0.1);
    s.add(P.capsule([-r * 0.42, r * 1.08, -r * 0.38], [r * 0.42, r * 0.9, -r * 0.34], r * 0.035), '#c8402c', r * 0.01);
    s.paint(P.torus([0, r * 0.96, -r * 0.36], r * 0.24, r * 0.03, [0, 0.4, 0]), shade(hair, -0.08), r * 0.03);
  } else if (style === 'helmet') {
    s.add(P.diff(P.diff(P.ellipsoid([0, r * 0.22, -r * 0.06], r * 1.2, r * 1.08, r * 1.22), P.ellipsoid([0, -r * 0.22, r * 0.66], r * 0.9, r * 0.82, r * 0.8), r * 0.06), P.box([0, -r * 1.05, 0], r * 2, r * 0.6, r * 2, 0), r * 0.05), lk.helmet, r * 0.04);
    s.paint(P.box([0, r * 0.4, 0], r * 0.16, r * 1.4, r * 1.6, 0.0), '#f2f2ee', r * 0.03);
    for (const sx of [-1, 1]) s.paint(P.ellipsoid([sx * r * 0.5, r * 0.75, r * 0.5], r * 0.16, r * 0.07, r * 0.4), '#2b3d55', r * 0.03);
  } else if (style === 'messy') {
    s.add(P.diff(P.ellipsoid([0, r * 0.34, -r * 0.1], r * 1.05, r * 0.8, r * 1.05), P.ellipsoid([0, -r * 0.3, r * 0.72], r * 1.0, r * 0.82, r * 0.6), r * 0.08), hair, r * 0.06);
    const tufts = [[0.3, 0.95, 0.3, 0.3], [-0.35, 0.9, 0.2, -0.4], [0.05, 1.0, -0.2, 0.1], [0.55, 0.65, 0.5, 0.9], [-0.6, 0.6, 0.45, -0.9], [0.1, 0.8, 0.62, 0.2]];
    for (const [x, y, z, a] of tufts) s.add(P.cone([x * r * 0.7, y * r * 0.7, z * r * 0.7], [x * r * 1.1 + Math.sin(a) * r * 0.2, y * r * 1.15, z * r * 1.05], r * 0.18, r * 0.03), hair, r * 0.08);
  } else if (style === 'spiky') {
    s.add(P.diff(P.ellipsoid([0, r * 0.34, -r * 0.08], r * 1.02, r * 0.75, r * 1.04), P.ellipsoid([0, -r * 0.32, r * 0.72], r * 1.0, r * 0.8, r * 0.6), r * 0.08), hair, r * 0.05);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * TAU, ry = 0.75 + 0.25 * Math.cos(i * 2.1);
      const dx = Math.cos(a) * 0.55, dz = Math.sin(a) * 0.55 - 0.05;
      s.add(P.cone([dx * r, r * 0.55, dz * r], [dx * r * 1.6, r * (0.9 + ry * 0.55), dz * r * 1.6], r * 0.2, r * 0.02), hair, r * 0.06);
    }
    s.add(P.sphere([r * 0.16, -r * 0.08, r * 1.02], r * 0.035), '#e8e8f0', r * 0.01);
  } else if (style === 'beanie') {
    s.add(P.diff(P.ellipsoid([0, r * 0.34, -r * 0.03], r * 1.07 * hs[0], r * 0.78, r * 1.08), P.box([0, -r * 0.5, 0], r * 2, r * 0.6, r * 2, 0), r * 0.03), lk.beanie, r * 0.05);
    s.add(P.torus([0, r * 0.12, -r * 0.03], r * 1.02 * hs[0], r * 0.11), shade(lk.beanie, -0.05), r * 0.04);
    s.add(P.sphere([0, r * 1.12, -r * 0.05], r * 0.2), '#e9e1d2', r * 0.05);
    for (let i = -3; i <= 3; i++) s.paint(P.box([i * r * 0.26, r * 0.5, 0], r * 0.035, r * 0.6, r * 1.2, 0.001), shade(lk.beanie, -0.07), r * 0.03);
  } else if (style === 'twinbuns') {
    s.add(P.diff(P.ellipsoid([0, r * 0.26, -r * 0.08], r * 1.07, r * 0.88, r * 1.07), P.ellipsoid([0, -r * 0.3, r * 0.72], r * 1.0, r * 0.78, r * 0.6), r * 0.08), hair, r * 0.05);
    s.add(P.ellipsoid([0, r * 0.5, r * 0.66], r * 0.75, r * 0.2, r * 0.3), hair, r * 0.06);
    for (const sx of [-1, 1]) s.add(P.sphere([sx * r * 0.66, r * 0.76, -r * 0.12], r * 0.3), hair, r * 0.06);
  } else if (style === 'bowler') {
    s.add(P.diff(P.ellipsoid([0, r * 0.3, -r * 0.04], r * 1.02 * hs[0], r * 0.7, r * 1.04), P.ellipsoid([0, -r * 0.3, r * 0.72], r * 1.0, r * 0.85, r * 0.6), r * 0.08), hair, r * 0.05);
    s.add(P.ellipsoid([0, r * 0.86, -r * 0.02], r * 0.82, r * 0.52, r * 0.84), lk.bowler, r * 0.03);
    s.add(P.cyl([0, r * 0.6, -r * 0.02], r * 1.12, r * 0.035, r * 0.03), shade(lk.bowler, -0.03), r * 0.04);
    s.paint(P.cyl([0, r * 0.72, 0], r * 0.9, r * 0.05, 0.001), '#8a2c2c', r * 0.02);
  }
  if (lk.mustache) for (const sx of [-1, 1]) s.add(P.ellipsoid([sx * r * 0.15, -r * 0.33, r * 0.9 * hs[2]], r * 0.2, r * 0.075, r * 0.1, [sx * 0.2, 0, sx * -0.35]), hair, r * 0.05);
  if (lk.beard) {
    s.add(P.ellipsoid([0, -r * 0.48, r * 0.45], r * 0.82, r * 0.55, r * 0.6), hair, r * 0.12);
    s.sub(P.ellipsoid([0, -r * 0.4, r * 1.02], r * 0.22, r * 0.1, r * 0.2), r * 0.04);
    for (const sx of [-1, 1]) s.add(P.ellipsoid([sx * r * 0.17, -r * 0.3, r * 0.92], r * 0.2, r * 0.08, r * 0.1, [0, 0, sx * -0.3]), shade(hair, -0.04), r * 0.04);
  }
  if (lk.glasses) {
    for (const sx of [-1, 1]) { const e = eyePos(F, lk, sx); s.add(P.torus([e[0], e[1], e[2] + r * 0.05], r * 0.16, r * 0.025, [0, Math.PI / 2, 0]), '#8a6a2a', r * 0.01); }
    s.add(P.capsule([-r * 0.12, r * 0.06, r * 1.0], [r * 0.12, r * 0.06, r * 1.0], r * 0.022), '#8a6a2a', r * 0.01);
  }
  if (lk.headphones) {
    s.add(P.diff(P.torus([0, r * 0.05, -r * 0.05], r * 1.12, r * 0.065, [0, Math.PI / 2, 0]), P.box([0, -r * 0.6, 0], r * 2, r * 0.6, r * 2, 0), r * 0.02), shade(lk.headphones, -0.1), r * 0.03);
    for (const sx of [-1, 1]) s.add(P.cyl([sx * r * 1.05, -r * 0.05, -r * 0.02], r * 0.24, r * 0.08, r * 0.05, [0, 0, Math.PI / 2]), lk.headphones, r * 0.04);
  }
  return meshSculpt(s, { cell: r * 0.1, aoDist: r * 0.12 });
}

function buildCatHead(def, F) {
  const r = F.headR;
  const s = new Sculpt({ warp: r * 0.03, warpF: 9, lump: r * 0.006, seed: 99 });
  const fur = def.look.skin;
  s.add(P.ellipsoid([0, 0, 0], r * 1.15, r * 0.92, r), fur, r * 0.1);
  for (const sx of [-1, 1]) {
    s.add(P.cone([sx * r * 0.55, r * 0.55, -r * 0.05], [sx * r * 0.8, r * 1.22, -r * 0.1], r * 0.32, r * 0.04), fur, r * 0.1);
    s.paint(P.cone([sx * r * 0.56, r * 0.62, r * 0.1], [sx * r * 0.76, r * 1.1, r * 0.05], r * 0.18, r * 0.02), '#f2a6a0', r * 0.04);
  }
  s.add(P.ellipsoid([0, -r * 0.3, r * 0.7], r * 0.5, r * 0.32, r * 0.36), '#fff3e0', r * 0.1);
  s.add(P.sphere([0, -r * 0.14, r * 0.98], r * 0.09), '#e07a8a', r * 0.03);
  for (let i = -1; i <= 1; i++) s.paint(P.box([i * r * 0.22, r * 0.62, r * 0.6], r * 0.05, r * 0.3, r * 0.5, 0.001, [0, 0, i * 0.2]), '#c87a3a', r * 0.03);
  for (const sx of [-1, 1]) s.sub(P.sphere(eyePos(F, def.look, sx), r * 0.12), r * 0.05);
  return meshSculpt(s, { cell: r * 0.1, aoDist: r * 0.12 });
}

function eyePos(F, lk, sx) {
  const r = F.headR;
  const hs = (lk && lk.head) || [1, 1, 1];
  if (F.cat) return [sx * r * 0.42, r * 0.08, r * 0.86];
  const big = lk && lk.eyes === 'big';
  return [sx * r * (big ? 0.38 : 0.35) * hs[0], r * (big ? 0.0 : 0.04), r * 0.9 * hs[2]];
}

// ---------- torsos ----------
function buildTorso(def, F) {
  const lk = def.look, s0 = F.s;
  const sc = new Sculpt({ warp: 0.012 * s0, warpF: 5, lump: 0.003, lumpF: 14, seed: def.id.length * 13 + 1, mottle: 0.06 });
  if (def.cat) {
    sc.add(P.ellipsoid([0, 0.08, -0.02], 0.16, 0.12, 0.2), lk.skin, 0.03);
    sc.add(P.ellipsoid([0, 0.17, 0.05], 0.12, 0.1, 0.1), lk.skin, 0.06);
    sc.add(P.ellipsoid([0, 0.13, 0.13], 0.08, 0.07, 0.04), '#fff3e0', 0.05);
    for (const sx of [-1, 1]) sc.add(P.ellipsoid([sx * 0.07, 0.02, 0.14], 0.045, 0.03, 0.06), '#fff3e0', 0.02);
    sc.add(P.capsule([0.1, 0.03, -0.18], [0.22, 0.12, -0.05], 0.035), lk.skin, 0.03);
    sc.add(P.capsule([0.22, 0.12, -0.05], [0.2, 0.24, 0.06], 0.033), '#c87a3a', 0.02);
    for (let i = 0; i < 4; i++) sc.paint(P.box([0, 0.1, -0.15 + i * 0.07], 0.2, 0.2, 0.012, 0.001, [0.3, 0, 0]), '#c87a3a', 0.02);
    return meshSculpt(sc, { cell: 0.015, aoDist: 0.02 });
  }
  const th = F.torsoH, w = 0.2 * s0 + 0.02;
  const out = lk.outfit;
  sc.add(P.cone([0, 0.06, -0.01], [0, th - 0.05, 0], w * 1.05, w * 0.82), out, 0.06);
  sc.add(P.ellipsoid([0, 0.1, 0.02], w * 1.1, 0.16 * s0, w * 0.95), out, 0.08);
  sc.add(P.cyl([0, th - 0.01, 0], 0.07 * s0 + 0.01, 0.04, 0.02), lk.skin, 0.03);
  const id = def.id;
  const front = w * 0.88;
  if (id === 'mori') {
    sc.paint(P.cone([0, th - 0.02, front], [0, th * 0.45, front], 0.09, 0.0), '#d9d4c7', 0.01);
    for (let i = 0; i < 3; i++) sc.add(P.sphere([0.06, th * (0.32 + i * 0.12), front * 1.06], 0.014), '#e9d6a8', 0.005);
  } else if (id === 'pip') {
    for (let i = 0; i < 3; i++) sc.add(P.capsule([-0.03, th * (0.25 + i * 0.2), front * 1.05], [0.03, th * (0.25 + i * 0.2), front * 1.05], 0.012), '#7a4a22', 0.006);
    sc.paint(P.box([0, th * 0.5, front], 0.008, th * 0.5, 0.05, 0.001), shade(out, -0.12), 0.006);
  } else if (id === 'dash') {
    sc.paint(P.box([0, th * 0.45, 0], w * 1.4, 0.025, w * 1.4, 0.001), '#e8e070', 0.008);
    sc.add(P.capsule([-w * 0.9, th * 0.9, front * 0.95], [w * 0.8, th * 0.05, front * 1.0], 0.03), '#2a1d18', 0.015);
  } else if (id === 'sora') {
    sc.add(P.box([0, th * 0.5, front * 1.02], 0.025, th * 0.38, 0.012, 0.01, [0, 0, 0.12]), lk.tie, 0.01);
    sc.add(P.box([0.01, th * 0.86, front * 0.98], 0.04, 0.03, 0.02, 0.012, [0, 0, 0.1]), lk.tie, 0.01);
    for (const sx of [-1, 1]) sc.add(P.ellipsoid([sx * 0.06, th - 0.03, front * 0.75], 0.06, 0.03, 0.04, [0, 0, sx * 0.5]), '#f2efe6', 0.01);
  } else if (id === 'kiko') {
    sc.paint(P.box([0, th * 0.5, front], 0.012, th * 0.5, 0.06, 0.001), '#e0457b', 0.006);
    sc.add(P.sphere([-0.08, th * 0.7, front * 1.02], 0.02), '#f2c14e', 0.006);
    sc.add(P.sphere([-0.04, th * 0.62, front * 1.04], 0.016), '#6fd0e0', 0.006);
    sc.add(P.ellipsoid([0, th - 0.02, -w * 0.6], w * 0.8, 0.06, w * 0.4), shade(out, 0.05), 0.04);
  } else if (id === 'bruno') {
    for (let i = -3; i <= 3; i++) sc.paint(P.box([i * 0.07, th * 0.5, 0], 0.012, th, w * 1.5, 0.001), shade(out, -0.12), 0.005);
    for (let i = 0; i < 5; i++) sc.paint(P.box([0, i * 0.11, 0], w * 1.5, 0.012, w * 1.5, 0.001), shade(out, -0.1), 0.005);
    for (const sx of [-1, 1]) sc.add(P.box([sx * 0.1, th * 0.5, front * 1.02], 0.02, th * 0.5, 0.012, 0.01), '#3a2a22', 0.008);
  } else if (id === 'lulu') {
    sc.paint(P.box([0, th * 0.3, 0], w * 1.4, 0.02, w * 1.4, 0.001), '#f6f0e0', 0.008);
    sc.add(P.ellipsoid([0, th - 0.02, front * 0.6], 0.09, 0.025, 0.05), '#f6f0e0', 0.02);
  } else if (id === 'vale') {
    for (const sx of [-1, 1]) sc.add(P.box([sx * 0.05, th * 0.68, front * 0.98], 0.035, th * 0.28, 0.012, 0.01, [0, 0, sx * 0.35]), shade(out, -0.06), 0.01);
    sc.paint(P.cone([0, th - 0.02, front], [0, th * 0.5, front], 0.07, 0.0), '#e9e4d8', 0.008);
  } else if (id === 'ume') {
    for (let i = 0; i < 4; i++) sc.add(P.sphere([0.0, th * (0.2 + i * 0.16), front * 1.04], 0.013), '#efe2c8', 0.005);
  }
  if (lk.scarf) sc.add(P.torus([0, th - 0.02, 0], 0.11 * s0 + 0.02, 0.045, [0, 0, 0]), lk.scarf, 0.03);
  return meshSculpt(sc, { cell: 0.026, aoDist: 0.03 });
}

// ---------- shared instanced parts ----------
function clayAttrs(g, c = 255, a = 255) {
  const n = g.attributes.position.count;
  g.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(n * 3).fill(c), 3, true));
  g.setAttribute('ao', new THREE.BufferAttribute(new Uint8Array(n).fill(a), 1, true));
  return g;
}
function limbGeo() { return clayAttrs(new THREE.CapsuleGeometry(0.5, 1, 2, 8)); }
function handGeo() {
  const s = new Sculpt({ warp: 0.03, warpF: 3, lump: 0.008, seed: 7 });
  s.add(P.ellipsoid([0, 0, 0], 1.0, 0.8, 1.15), '#ffffff', 0.05);
  s.add(P.ellipsoid([0.75, 0.1, 0.3], 0.35, 0.3, 0.45, [0, 0, 0.5]), '#ffffff', 0.25);
  return meshSculpt(s, { cell: 0.26, aoDist: 0.2 });
}
function footGeo() {
  const s = new Sculpt({ warp: 0.03, warpF: 3, lump: 0.008, seed: 9 });
  s.add(P.ellipsoid([0, 0, 0.25], 0.8, 0.55, 1.2), '#ffffff', 0.05);
  return meshSculpt(s, { cell: 0.28, aoDist: 0.2 });
}
function umbrellaGeo() {
  // a paper umbrella: a scalloped dome with eight ribs, and a stick down to the hand
  const seg = 48, rings = 7;
  const pos = [], col = [], ao = [], idx = [];
  for (let k = 0; k <= rings; k++) {
    const t = k / rings;
    const th = t * 1.18;
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const rib = Math.abs(Math.cos(a * 4));
      const rr = Math.sin(th) * 0.52 * (1 - 0.07 * (1 - rib) * t * t);
      const y = (Math.cos(th) - 1) * 0.3 + 0.13 - 0.035 * (1 - rib) * t;
      pos.push(Math.cos(a) * rr, y, Math.sin(a) * rr);
      const c = rib > 0.97 ? 200 : 255;
      col.push(c, c, c);
      ao.push(Math.round(255 * (0.75 + 0.25 * t)));
    }
  }
  for (let k = 0; k < rings; k++) for (let i = 0; i < seg; i++) {
    const a = k * (seg + 1) + i, b = a + seg + 1;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  // the stick
  const base = pos.length / 3;
  const sides = 6, y0 = 0.14, y1 = -0.66, r = 0.012;
  for (let k = 0; k < 2; k++) for (let i = 0; i <= sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    pos.push(Math.cos(a) * r, k ? y1 : y0, Math.sin(a) * r);
    col.push(110, 80, 60); ao.push(255);
  }
  for (let i = 0; i < sides; i++) { const a = base + i, b = base + sides + 1 + i; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(col), 3, true));
  g.setAttribute('ao', new THREE.BufferAttribute(new Uint8Array(ao), 1, true));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
function eyeGeo() { return new THREE.SphereGeometry(1, 14, 10); }
function chopGeo() {
  const g = new THREE.CylinderGeometry(0.004, 0.0065, 1, 6);
  g.translate(0, 0.5, 0);
  return g;
}
function smileGeo() {
  const g = new THREE.TorusGeometry(1, 0.28, 6, 14, Math.PI * 0.9);
  g.rotateZ(Math.PI + Math.PI * 0.05);
  return g;
}

export class People {
  constructor(view) {
    this.view = view;
    this.sim = view.sim;
    this.items = [];
  }

  async build(mat) {
    const sim = this.sim;
    const scene = this.view.scene;
    this.mat = mat;
    for (const c of sim.customers) {
      const F = figure(c.def);
      const head = new THREE.Mesh(buildHead(c.def, F), mat);
      await pause();
      const torso = new THREE.Mesh(buildTorso(c.def, F), mat);
      await pause();
      head.castShadow = torso.castShadow = true;
      const root = new THREE.Group();
      const neck = new THREE.Group();
      neck.position.y = F.neck;
      head.position.y = F.headY - F.neck;
      neck.add(head);
      root.add(torso); root.add(neck);
      root.visible = false;
      scene.add(root);
      const it = {
        c, F, root, neck, head, torso,
        a: { blink: 0, blinkT: 1 + Math.random() * 3, yaw: 0, pitch: 0, roll: 0, bounce: 0, bv: 0, lean: 0, cross: 0, eyes: 1, mouth: 0, mouthOpen: 0, brow: 0, umbrella: 0, tap: 0, sway: Math.random() * 6, lookT: 0, look: 0, handR: new THREE.Vector3(), handL: new THREE.Vector3(), init: false, hipY: 0 },
        skin: sqrtColor(c.def.look.skin), out: sqrtColor(c.def.cat ? c.def.look.skin : c.def.look.outfit),
        pants: sqrtColor(c.def.cat ? c.def.look.skin : shade(c.def.look.outfit, -0.22)), shoe: sqrtColor('#2a1d18'),
        brow: new THREE.Color(c.def.cat ? '#8a4a1a' : shade(c.def.look.hair === '#eeeae2' || c.def.look.hair === '#b9b4ae' ? '#9a948a' : c.def.look.hair, -0.08)),
        umb: sqrtColor(['#c8402c', '#2e3f7a', '#f2c23a', '#5c8a3a', '#e0457b', '#6f8fc9', '#efe2c8', '#8a3d2c', '#3a8a8a', '#d98a22'][c.idx % 10]),
      };
      this.items.push(it);
    }
    const n = this.items.length;
    const inst = (geo, m, count) => { const im = new THREE.InstancedMesh(geo, m, count); im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); im.frustumCulled = false; for (let i = 0; i < count; i++) im.setMatrixAt(i, ZERO); im.castShadow = true; scene.add(im); return im; };
    this.limbs = inst(limbGeo(), mat, n * 8);
    this.hands = inst(handGeo(), mat, n * 2);
    this.feet = inst(footGeo(), mat, n * 2);
    const umbMat = clayMaterial({ rough: 0.35, print: 0.4, side: THREE.DoubleSide });
    this.umbrellas = inst(umbrellaGeo(), umbMat, n);
    const white = new THREE.Color(1, 1, 1);
    for (let i = 0; i < n * 8; i++) this.limbs.setColorAt(i, white);
    for (let i = 0; i < n * 2; i++) { this.hands.setColorAt(i, white); this.feet.setColorAt(i, white); }
    for (let i = 0; i < n; i++) this.umbrellas.setColorAt(i, white);
    const eyeMat = new THREE.MeshStandardMaterial({ color: 0x15100e, roughness: 0.12, metalness: 0, envMapIntensity: 1.2 });
    this.eyes = inst(eyeGeo(), eyeMat, n * 2);
    this.eyes.castShadow = false;
    const glintMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.glints = inst(new THREE.SphereGeometry(1, 6, 4), glintMat, n * 2);
    this.glints.castShadow = false;
    const darkMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 });
    this.brows = inst(new THREE.CapsuleGeometry(0.5, 1, 3, 6), darkMat, n * 2);
    this.brows.castShadow = false;
    for (let i = 0; i < n * 2; i++) this.brows.setColorAt(i, white);
    const mouthMat = new THREE.MeshStandardMaterial({ color: 0x5a1e18, roughness: 0.4 });
    this.smiles = inst(smileGeo(), mouthMat, n);
    this.opens = inst(new THREE.SphereGeometry(1, 12, 8), new THREE.MeshStandardMaterial({ color: 0x3a0e0c, roughness: 0.5 }), n);
    this.lines = inst(new THREE.CapsuleGeometry(0.5, 1, 3, 6), mouthMat, n);
    for (const im of [this.smiles, this.opens, this.lines]) im.castShadow = false;
    this.chops = inst(chopGeo(), new THREE.MeshStandardMaterial({ color: 0xd9b88a, roughness: 0.5 }), n * 2);
    this.chops.castShadow = false;
    this.cups = inst(this.view.cupGeo || new THREE.SphereGeometry(0.05), mat, n);
  }

  // advance springs and timers at the fixed tick
  tick(dt) {
    const sim = this.sim;
    const hand = sim.hand;
    for (const it of this.items) {
      const c = it.c, a = it.a;
      if (!c.present) { a.init = false; continue; }
      a.blinkT -= dt;
      if (a.blinkT <= 0) { a.blink = 0.14; a.blinkT = 1.5 + Math.random() * 3.5; }
      a.blink = Math.max(0, a.blink - dt);
      // spring bounce for reactions
      const target = c.cheer > 0 ? Math.abs(Math.sin(c.cheer * 9)) * 0.07 * c.cheer : 0;
      a.bv += ((target - a.bounce) * 260 - a.bv * 14) * dt;
      a.bounce += a.bv * dt;
      // where to look
      let ly = 0, lp = -0.25;
      a.lookT -= dt;
      if (a.lookT <= 0) { a.look = Math.random() < 0.5 ? 0 : (Math.random() - 0.5) * 1.4; a.lookT = 1.2 + Math.random() * 2.5; }
      if (c.state === 'wait') {
        if (hand.kind) {
          const dx = hand.x - c.x, dz = hand.z - c.z, dy = hand.y - (c.fig ? c.fig.hipSeat + c.fig.headY : 1.7);
          // they follow the cook's hand, but keep their faces toward the player
          ly = Math.atan2(dx, dz); lp = Math.max(this.view.portrait ? -0.05 : -0.2, Math.atan2(dy, Math.hypot(dx, dz)) * 0.6);
        } else { ly = a.look * 0.6; lp = this.view.portrait ? 0.32 : 0.12; }
      } else if (c.state === 'eat') {
        const ph = c.bitePhase;
        lp = ph < 0.35 ? -0.3 : ph < 0.75 ? -0.05 : 0.15;
        ly = 0;
      } else if (c.state === 'queue' || c.state === 'walk' || c.state === 'leave') {
        ly = a.look * 0.5; lp = -0.05;
      }
      a.yaw = damp(a.yaw, clamp(ly, -0.9, 0.9), 6, dt);
      a.pitch = damp(a.pitch, clamp(lp, -0.7, 0.4), 6, dt);
      const f = c.pmax ? clamp(c.patience / c.pmax, 0, 1) : 1;
      const angry = c.state === 'wait' && f < 0.28;
      a.cross = damp(a.cross, angry ? 1 : 0, 4, dt);
      a.sway += dt * (c.state === 'wait' ? 1 + (1 - f) * 3 : 1);
      a.tap += dt * 9;
      // expression: 1 smile, 0 neutral, -1 frown; mouthOpen for slurps and surprise
      let m = 0.4;
      if (c.state === 'wait') m = f > 0.55 ? 0.5 : f > 0.3 ? 0 : -1;
      if (c.state === 'eat') m = 1;
      if (c.reactT > 0) m = c.react === 'angry' || c.react === 'meh' ? (c.react === 'angry' ? -1 : 0) : 1;
      if (c.state === 'leave' && c.react === 'angry') m = -1;
      a.mouth = damp(a.mouth, m, 8, dt);
      const open = (c.state === 'eat' && c.bitePhase > 0.7 && c.bitePhase < 0.95) ? 1 : (c.react === 'love' && c.reactT > 1.6 ? 0.6 : 0);
      a.mouthOpen = damp(a.mouthOpen, open, 14, dt);
      a.brow = damp(a.brow, angry || (c.react === 'angry' && c.reactT > 0) ? 1 : f < 0.55 && c.state === 'wait' ? 0.45 : c.react === 'love' && c.reactT > 0 ? -0.6 : 0, 6, dt);
      const happyEyes = (c.react === 'love' && c.reactT > 0.5) || (c.state === 'eat' && c.bitePhase > 0.78);
      a.eyes = damp(a.eyes, happyEyes ? 0.18 : c.def.look.eyes === 'sleepy' || c.def.look.eyes === 'tired' ? 0.55 : 1, 10, dt);
      const wantUmb = (c.state === 'walk' && c.path.length > 1) || c.state === 'queue' || (c.state === 'leave' && c.seat < 0);
      a.umbrella = damp(a.umbrella, wantUmb ? 1 : 0, 7, dt);
      if (!a.init) { a.init = true; a.umbrella = wantUmb ? 1 : 0; }
    }
  }

  sync(dt = 1 / 60) {
    const sim = this.sim;
    this.dt = dt;
    let slot = 0;
    this.nChop = 0; this.nUmb = 0; this.nCup = 0;
    for (let ii = 0; ii < this.items.length; ii++) {
      const it = this.items[ii], c = it.c, a = it.a, F = it.F;
      it.root.visible = c.present;
      if (!c.present) continue;
      const i = slot++;
      const seated = c.state === 'sitdown' || c.state === 'wait' || c.state === 'eat' || (c.state === 'leave' && c.seat >= 0);
      const sitK = c.state === 'sitdown' ? c.sit : c.state === 'leave' ? c.sit : seated ? 1 : 0;
      const walkBob = Math.abs(Math.sin(c.walk)) * 0.045 * clamp(c.speed, 0, 1);
      const hipY = lerp(F.hipStand + walkBob, F.hipSeat, sitK) + a.bounce;
      const root = it.root;
      const breathe = Math.sin(a.sway * 1.7) * 0.006;
      root.position.set(c.x, hipY + breathe, c.z);
      root.rotation.set(0, c.face, 0);
      const lean = c.state === 'eat' ? (c.bitePhase < 0.4 ? 0.22 : 0.08) : c.state === 'wait' ? 0.05 + Math.sin(a.sway) * 0.03 : 0;
      it.torso.rotation.x = lean;
      it.neck.position.set(0, F.neck * Math.cos(lean), F.neck * Math.sin(lean));
      const shakeNo = c.shake > 0 ? Math.sin(c.shake * 30) * 0.4 * c.shake : 0;
      it.neck.rotation.set(-a.pitch + lean * 0.3, a.yaw + shakeNo, Math.sin(a.sway * 0.8) * 0.06 + (a.cross > 0.5 ? 0.12 : 0), 'YXZ');
      root.updateMatrixWorld(true);
      this.face(i, it);
      this.limbsFor(i, it, seated, sitK);
    }
    this.limbs.count = slot * 8;
    for (const im of [this.hands, this.feet, this.eyes, this.glints, this.brows]) im.count = slot * 2;
    for (const im of [this.smiles, this.opens, this.lines]) im.count = slot;
    this.chops.count = this.nChop; this.umbrellas.count = this.nUmb; this.cups.count = this.nCup;
    for (const im of [this.limbs, this.hands, this.feet, this.eyes, this.glints, this.brows, this.smiles, this.opens, this.lines, this.chops, this.umbrellas, this.cups]) {
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    }
    void sim;
  }

  hide(i) {
    for (let k = 0; k < 8; k++) this.limbs.setMatrixAt(i * 8 + k, ZERO);
    for (let k = 0; k < 2; k++) {
      this.hands.setMatrixAt(i * 2 + k, ZERO); this.feet.setMatrixAt(i * 2 + k, ZERO); this.eyes.setMatrixAt(i * 2 + k, ZERO);
      this.glints.setMatrixAt(i * 2 + k, ZERO); this.brows.setMatrixAt(i * 2 + k, ZERO); this.chops.setMatrixAt(i * 2 + k, ZERO);
    }
    this.smiles.setMatrixAt(i, ZERO); this.opens.setMatrixAt(i, ZERO); this.lines.setMatrixAt(i, ZERO); this.umbrellas.setMatrixAt(i, ZERO); this.cups.setMatrixAt(i, ZERO);
  }

  face(i, it) {
    const a = it.a, F = it.F, lk = it.c.def.look;
    const hm = it.head.matrixWorld;
    const r = F.headR;
    const big = lk.eyes === 'big' || F.cat;
    const er = r * (big ? 0.105 : 0.085);
    const blink = a.blink > 0 ? 0.12 : 1;
    const ey = er * Math.min(a.eyes, blink) * (F.cat ? 1.25 : 1.1);
    for (let k = 0; k < 2; k++) {
      const sx = k ? 1 : -1;
      const p = eyePos(F, lk, sx);
      tmpP.set(p[0], p[1] + (a.eyes < 0.3 ? r * 0.03 : 0), p[2] - er * 0.25).applyMatrix4(hm);
      tmpQ.setFromRotationMatrix(hm);
      tmpS.set(er, ey, er * 0.7);
      tmpM.compose(tmpP, tmpQ, tmpS);
      this.eyes.setMatrixAt(i * 2 + k, tmpM);
      // tiny catch lights make the beads look alive
      tmpP.set(p[0] - er * 0.3, p[1] + ey * 0.35, p[2] + er * 0.42).applyMatrix4(hm);
      tmpS.setScalar(ey > er * 0.4 ? er * 0.28 : 0);
      tmpM.compose(tmpP, tmpQ, tmpS);
      this.glints.setMatrixAt(i * 2 + k, tmpM);
      // brows tilt with mood
      const tilt = a.brow * 0.5 * -sx;
      const by = p[1] + r * (0.2 + (a.brow < 0 ? 0.04 : 0)) - a.brow * r * 0.03;
      tmpP.set(p[0] + sx * r * 0.02, by, p[2] + r * 0.04).applyMatrix4(hm);
      const bq = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2 + tilt));
      tmpQ.setFromRotationMatrix(hm).multiply(bq);
      const thick = lk.brows === 'bushy' ? 1.6 : lk.brows === 'thin' ? 0.8 : 1.1;
      tmpS.set(r * 0.045 * thick, r * 0.12, r * 0.045 * thick);
      tmpM.compose(tmpP, tmpQ, tmpS);
      this.brows.setMatrixAt(i * 2 + k, F.cat ? ZERO : tmpM);
      this.brows.setColorAt(i * 2 + k, it.brow);
    }
    // mouth
    const mz = F.cat ? r * 0.94 : r * 0.92;
    const my = F.cat ? -r * 0.3 : -r * 0.4;
    tmpQ.setFromRotationMatrix(hm);
    const open = a.mouthOpen;
    if (open > 0.2) {
      tmpP.set(0, my, mz).applyMatrix4(hm);
      tmpS.set(r * 0.09, r * 0.11 * open, r * 0.06);
      tmpM.compose(tmpP, tmpQ, tmpS);
      this.opens.setMatrixAt(i, tmpM); this.smiles.setMatrixAt(i, ZERO); this.lines.setMatrixAt(i, ZERO);
    } else if (Math.abs(a.mouth) > 0.25) {
      const frown = a.mouth < 0;
      tmpP.set(0, my + (frown ? -r * 0.07 : r * 0.04), mz).applyMatrix4(hm);
      const q2 = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, frown ? Math.PI : 0));
      tmpQ.multiply(q2);
      const w = r * (0.1 + 0.05 * Math.abs(a.mouth));
      tmpS.set(w, w * (0.55 + 0.45 * Math.abs(a.mouth)), w * 0.6);
      tmpM.compose(tmpP, tmpQ, tmpS);
      this.smiles.setMatrixAt(i, tmpM); this.opens.setMatrixAt(i, ZERO); this.lines.setMatrixAt(i, ZERO);
    } else {
      tmpP.set(0, my, mz).applyMatrix4(hm);
      const q2 = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2));
      tmpQ.multiply(q2);
      tmpS.set(r * 0.035, r * 0.12, r * 0.035);
      tmpM.compose(tmpP, tmpQ, tmpS);
      this.lines.setMatrixAt(i, tmpM); this.opens.setMatrixAt(i, ZERO); this.smiles.setMatrixAt(i, ZERO);
    }
  }

  limbsFor(i, it, seated, sitK) {
    const c = it.c, a = it.a, F = it.F, s = F.s;
    const root = it.root.matrixWorld;
    const sim = this.sim;
    if (F.cat) {
      for (let k = 0; k < 8; k++) this.limbs.setMatrixAt(i * 8 + k, ZERO);
      for (let k = 0; k < 2; k++) { this.hands.setMatrixAt(i * 2 + k, ZERO); this.feet.setMatrixAt(i * 2 + k, ZERO); }
      return;
    }
    // shoulders in world
    const shL = v1.set(-F.shoulderX, F.shoulderY, 0.0).applyMatrix4(it.torso.matrixWorld);
    const shR = v2.set(F.shoulderX, F.shoulderY, 0.0).applyMatrix4(it.torso.matrixWorld);
    const tL = v3, tR = v4;
    const fwd = new THREE.Vector3(Math.sin(c.face), 0, Math.cos(c.face));
    const right = new THREE.Vector3(Math.cos(c.face), 0, -Math.sin(c.face));
    const f = c.pmax ? clamp(c.patience / c.pmax, 0, 1) : 1;
    let chopsOn = false, cupOn = false;
    const ledgeZ = L.LEDGE_Z + 0.12;
    if (seated && c.state === 'eat') {
      tR.set(c.chop[0] + 0.03, c.chop[1] + 0.14, c.chop[2] - 0.1);
      const b = c.bowl;
      if (b) tL.set(b.x - 0.2, b.y + 0.12, b.z - 0.05); else tL.set(c.x - 0.18, L.LEDGE_Y + 0.05, ledgeZ);
      chopsOn = !!b;
    } else if (seated) {
      // hands rest on the ledge; fidget by tapping when impatient; cross arms when cross
      const tap = f < 0.55 ? Math.max(0, Math.sin(a.tap * (f < 0.3 ? 1.6 : 1))) * 0.04 : 0;
      tL.set(c.x - 0.16 * s, L.LEDGE_Y + 0.04, ledgeZ);
      tR.set(c.x + 0.16 * s, L.LEDGE_Y + 0.04 + tap, ledgeZ);
      if (c.state === 'sitdown') { tL.y += (1 - c.sit) * -0.2; tR.y += (1 - c.sit) * -0.2; }
      if (a.cross > 0.01) {
        const cy = F.hipSeat + F.torsoH * 0.55, cz = c.z + 0.2;
        tL.lerp(v1.clone().set(c.x + 0.1, cy, cz), a.cross);
        tR.lerp(new THREE.Vector3(c.x - 0.1, cy + 0.03, cz + 0.02), a.cross);
      }
      if (c.react === 'love' && c.reactT > 1.2) { tL.set(c.x - 0.3, F.hipSeat + F.torsoH + 0.25, c.z + 0.1); tR.set(c.x + 0.3, F.hipSeat + F.torsoH + 0.25, c.z + 0.1); }
      if (c.tea && c.state === 'wait') { cupOn = true; tR.set(c.x + 0.2, L.LEDGE_Y + 0.07, L.LEDGE_Z + 0.06); }
    } else {
      // walking or queueing: arms swing; the right hand holds the umbrella up
      const sw = Math.sin(c.walk) * 0.12 * clamp(c.speed, 0, 1);
      const base = it.root.position;
      tL.copy(base).addScaledVector(right, -0.24 * s).addScaledVector(fwd, sw).setY(base.y + F.torsoH * 0.12);
      tR.copy(base).addScaledVector(right, 0.22 * s).addScaledVector(fwd, -sw).setY(base.y + F.torsoH * 0.12);
      if (a.umbrella > 0.05) tR.lerp(new THREE.Vector3().copy(base).addScaledVector(right, 0.1).addScaledVector(fwd, 0.14).setY(base.y + F.torsoH + 0.02), a.umbrella);
    }
    // smooth the hands so poses blend
    if (!a.handInit || a.handR.distanceToSquared(tR) > 0.5 || a.handL.distanceToSquared(tL) > 0.5) { a.handR.copy(tR); a.handL.copy(tL); a.handInit = true; }
    const hk = 1 - Math.exp(-this.dt * 18);
    a.handR.lerp(tR, hk); a.handL.lerp(tL, hk);
    const pole = new THREE.Vector3(0, -1, -0.3);
    this.arm(i, 0, shL, a.handL, F.upper, F.fore, pole.clone().addScaledVector(right, -0.6), it, s);
    this.arm(i, 1, shR, a.handR, F.upper, F.fore, pole.clone().addScaledVector(right, 0.6), it, s);
    // legs: dangling from the stool, or walking
    for (let k = 0; k < 2; k++) {
      const sx = k ? 1 : -1;
      const hip = new THREE.Vector3(sx * 0.1 * s, 0.03, 0).applyMatrix4(root);
      let foot;
      if (seated) {
        const kick = c.def.id === 'pip' ? Math.sin(a.sway * 4 + k * 3) * 0.06 : 0;
        foot = hip.clone().addScaledVector(fwd, 0.22 + kick).setY(hip.y - F.thigh - F.shin * 0.7 + Math.abs(kick) * 0.5).addScaledVector(right, sx * 0.03);
      } else {
        const ph = c.walk + k * Math.PI;
        const st = clamp(c.speed, 0, 1);
        foot = hip.clone().addScaledVector(fwd, Math.sin(ph) * 0.13 * st).addScaledVector(right, sx * 0.02);
        foot.y = Math.max(0.05, Math.cos(ph) * 0.05 * st + 0.05);
      }
      const kneePole = fwd.clone().multiplyScalar(1).add(new THREE.Vector3(0, 0.2, 0));
      const knee = ik(hip, foot, F.thigh, F.shin, kneePole);
      this.seg(this.limbs, i * 8 + 4 + k * 2, hip, knee, 0.068 * s + 0.01, it.pants);
      this.seg(this.limbs, i * 8 + 5 + k * 2, knee, foot, 0.06 * s + 0.01, it.pants);
      tmpQ.setFromAxisAngle(UP, c.face);
      tmpS.setScalar(0.075 * s + 0.01);
      tmpM.compose(foot.clone().setY(foot.y - 0.02), tmpQ, tmpS);
      this.feet.setMatrixAt(i * 2 + k, tmpM);
      this.feet.setColorAt(i * 2 + k, it.shoe);
    }
    // chopsticks: from the right hand to the tip the rules move
    if (chopsOn) {
      const tip = new THREE.Vector3(c.chop[0], c.chop[1], c.chop[2]);
      for (let k = 0; k < 2; k++) {
        const h = a.handR.clone().add(new THREE.Vector3(k ? 0.012 : -0.012, 0.0, 0));
        const t2 = tip.clone().add(new THREE.Vector3(k ? 0.006 : -0.006, 0, 0));
        const d = t2.clone().sub(h);
        const len = d.length();
        tmpQ.setFromUnitVectors(UP, d.normalize());
        tmpS.set(1, len + 0.04, 1);
        tmpM.compose(h.addScaledVector(d, -0.04), tmpQ, tmpS);
        this.chops.setMatrixAt(this.nChop++, tmpM);
      }
    }
    // umbrella above the head while out in the rain
    if (a.umbrella > 0.03) {
      const top = new THREE.Vector3().copy(a.handR).add(new THREE.Vector3(0, 0.62, 0)).addScaledVector(right, -0.05);
      tmpQ.setFromEuler(new THREE.Euler(-0.15, c.face, 0.12));
      tmpS.setScalar(a.umbrella * (0.95 + 0.1 * s));
      tmpM.compose(top, tmpQ, tmpS);
      this.umbrellas.setMatrixAt(this.nUmb, tmpM);
      this.umbrellas.setColorAt(this.nUmb++, it.umb);
    }
    if (cupOn) {
      tmpQ.identity(); tmpS.setScalar(1);
      tmpM.compose(new THREE.Vector3(c.x + 0.2, L.LEDGE_Y + 0.005, L.LEDGE_Z + 0.08), tmpQ, tmpS);
      this.cups.setMatrixAt(this.nCup++, tmpM);
    }
    void sim; void sitK;
  }

  arm(i, k, sh, hand, a, b, pole, it, s) {
    const elbow = ik(sh, hand, a, b, pole);
    const end = this._end || (this._end = new THREE.Vector3());
    // the hand sits where the chain actually reaches
    const d = hand.clone().sub(elbow);
    const dl = d.length();
    end.copy(elbow).addScaledVector(d, dl > 1e-5 ? Math.min(1, b / dl) : 0);
    this.seg(this.limbs, i * 8 + k * 2, sh, elbow, 0.06 * s + 0.012, it.out);
    this.seg(this.limbs, i * 8 + k * 2 + 1, elbow, end, 0.055 * s + 0.01, it.out);
    tmpQ.setFromUnitVectors(UP, d.normalize());
    tmpS.setScalar(0.06 * s + 0.012);
    tmpM.compose(end, tmpQ, tmpS);
    this.hands.setMatrixAt(i * 2 + k, tmpM);
    this.hands.setColorAt(i * 2 + k, it.skin);
  }

  seg(im, idx, a, b, r, col) {
    const d = tmpP.copy(b).sub(a);
    const len = d.length();
    tmpQ.setFromUnitVectors(UP, len > 1e-6 ? d.multiplyScalar(1 / len) : UP);
    tmpS.set(r * 2, len + r * 1.6, r * 2);
    const mid = a.clone().add(b).multiplyScalar(0.5);
    tmpM.compose(mid, tmpQ, tmpS);
    im.setMatrixAt(idx, tmpM);
    im.setColorAt(idx, col);
  }
}

// two bone IK: returns the elbow/knee
function ik(s, t, a, b, pole) {
  const d = t.clone().sub(s);
  let len = d.length();
  const maxL = a + b - 1e-3;
  len = clamp(len, Math.abs(a - b) + 1e-3, maxL);
  const dir = d.normalize();
  const cosA = clamp((a * a + len * len - b * b) / (2 * a * len), -1, 1);
  const sinA = Math.sqrt(1 - cosA * cosA);
  const perp = pole.clone().addScaledVector(dir, -pole.dot(dir));
  if (perp.lengthSq() < 1e-8) perp.set(0, -1, 0);
  perp.normalize();
  return s.clone().addScaledVector(dir, a * cosA).addScaledVector(perp, a * sinA);
}
