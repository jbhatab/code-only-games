// Every prop on the stall, sculpted from signed distance primitives at load time.

import * as THREE from 'three';
import { Sculpt, P, meshSculpt } from './clay.js';
import * as L from './layout.js';
import { rng } from './util.js';

const WOOD = '#9a6440', WOOD2 = '#b07a4f', WOOD3 = '#87553a', DARKW = '#4a2f22', CREAM = '#efe2c8';
const INDIGO = '#2e3f7a', METAL = '#9aa3b5', METAL2 = '#6c7486', COPPER = '#b8683a', IRON = '#3d3c44';

// yield to the browser between heavy pieces so the loading bar moves
export const pause = () => new Promise((r) => setTimeout(r, 0));

// ---------------- static stall pieces (built in world space, merged later) ----------------
export function counterTop() {
  const C = L.COUNTER;
  const s = new Sculpt({ warp: 0.012, warpF: 1.3, lump: 0.003, seed: 3 });
  const cx = (C.x0 + C.x1) / 2, cz = (C.z0 + C.z1) / 2, hx = (C.x1 - C.x0) / 2 + 0.04, hz = (C.z1 - C.z0) / 2 + 0.03;
  s.add(P.box([cx, L.WS - 0.06, cz], hx, 0.06, hz, 0.04), '#a8764c', 0.02);
  // plank seams and colour variation
  const n = 7;
  for (let i = 0; i < n; i++) {
    const z0 = C.z0 + (i / n) * (C.z1 - C.z0);
    const col = i % 3 === 0 ? '#ad7a50' : i % 3 === 1 ? '#9c6a44' : '#a8744b';
    s.paint(P.box([cx, L.WS - 0.04, z0 + (C.z1 - C.z0) / n / 2], hx + 0.05, 0.08, (C.z1 - C.z0) / n / 2 - 0.006, 0.001), col, 0.004);
  }
  // worn darker patch where the bowls live
  s.paint(P.ellipsoid([0, L.WS, L.BOWL_Z], 1.2, 0.05, 0.3), '#946240', 0.12);
  return meshSculpt(s, { cell: 0.075, floorY: -10 });
}

export function counterBody() {
  const C = L.COUNTER;
  const s = new Sculpt({ warp: 0.015, warpF: 1.1, lump: 0.004, seed: 5 });
  // cook side cabinet front (bottom of screen)
  s.add(P.box([0, (L.WS - 0.12) / 2, C.z1 - 0.06], (C.x1 - C.x0) / 2 - 0.02, (L.WS - 0.12) / 2, 0.05, 0.03), WOOD3);
  for (let i = -6; i <= 6; i++) s.paint(P.box([i * 0.3, 0.45, C.z1 + 0.0], 0.006, 0.5, 0.06, 0.001), DARKW, 0.006);
  // riser between work surface and the customers' ledge
  s.add(P.box([0, (L.WS + L.LEDGE_Y) / 2 - 0.02, C.z0 - 0.02], (C.x1 - C.x0) / 2 + 0.02, (L.LEDGE_Y - L.WS) / 2 + 0.02, 0.04, 0.02), WOOD3);
  // ledge
  s.add(P.box([0, L.LEDGE_Y - 0.04, L.LEDGE_Z - 0.02], (C.x1 - C.x0) / 2 + 0.12, 0.045, 0.28, 0.03), '#7e4c30');
  s.paint(P.box([0, L.LEDGE_Y, L.LEDGE_Z + 0.2], 2.2, 0.02, 0.03, 0.001), '#6a3d26', 0.01);
  // customer side front panel: hides the stools and legs
  s.add(P.box([0, (L.LEDGE_Y - 0.1) / 2, L.LEDGE_Z - 0.26], (C.x1 - C.x0) / 2 + 0.1, (L.LEDGE_Y - 0.1) / 2, 0.04, 0.03), '#6e4a6a');
  for (let i = -7; i <= 7; i++) s.paint(P.box([i * 0.28, 0.6, L.LEDGE_Z - 0.3], 0.008, 0.7, 0.05, 0.001), '#4e3550', 0.006);
  // side walls of the cook area
  for (const sx of [-1, 1]) s.add(P.box([sx * (C.x1 + 0.02), L.WS * 0.5, (C.z0 + C.z1) / 2], 0.04, L.WS * 0.5 - 0.02, (C.z1 - C.z0) / 2, 0.03), WOOD3);
  return meshSculpt(s, { cell: 0.08, floorY: 0 });
}

export function postsAndRoof() {
  const s = new Sculpt({ warp: 0.02, warpF: 1.4, lump: 0.004, seed: 9 });
  const px = 2.16;
  const zs = [-1.62, -0.36];
  for (const x of [-px, px]) for (const z of zs) s.add(P.box([x, 1.42, z], 0.055, 1.42, 0.055, 0.03), DARKW, 0.01);
  // cross beams
  s.add(P.box([0, 2.56, -1.62], px + 0.08, 0.06, 0.06, 0.03), DARKW);
  for (const x of [-px, px]) s.add(P.box([x, 2.62, -0.99], 0.06, 0.06, 0.7, 0.03), DARKW);
  return meshSculpt(s, { cell: 0.06, floorY: 0 });
}

// the roof, its front beam and the sign: hidden on tall phone screens where it would cover the regulars
export function roof() {
  const s = new Sculpt({ warp: 0.02, warpF: 1.4, lump: 0.004, seed: 10 });
  const px = 2.16;
  s.add(P.box([0, 2.66, -0.36], px + 0.08, 0.06, 0.06, 0.03), DARKW);
  // roof: slanted slab with rows of clay tiles
  const roof = P.box([0, 2.84, -1.0], px + 0.34, 0.05, 0.98, 0.04, [0, -0.17, 0]);
  s.add(roof, '#8a3d2c', 0.02);
  for (let r = 0; r < 6; r++) {
    const z = -0.1 - r * 0.32;
    const y = 2.92 - (z + 1.0) * 0.17 - 0.0;
    s.add(P.cyl([0, y, z], 0.07, px + 0.3, 0.06, [0, 0, Math.PI / 2]), r % 2 ? '#9a4632' : '#a8503a', 0.03);
  }
  // sign board on the roof edge
  s.add(P.box([0, 3.18, -0.18], 0.62, 0.2, 0.04, 0.03), '#2a1d18', 0.02);
  s.add(P.box([0, 3.18, -0.15], 0.56, 0.155, 0.02, 0.02), CREAM, 0.005);
  // painted bowl and steam logo
  s.paint(P.ellipsoid([0, 3.13, -0.12], 0.2, 0.07, 0.05), '#c8402c', 0.006);
  s.paint(P.box([0, 3.17, -0.12], 0.22, 0.012, 0.05, 0.001), '#c8402c', 0.004);
  for (const x of [-0.08, 0, 0.08]) s.paint(P.capsule([x, 3.22, -0.12], [x + 0.02, 3.3, -0.12], 0.012), '#6a3d26', 0.004);
  return meshSculpt(s, { cell: 0.06, floorY: 0 });
}

export function stools() {
  const s = new Sculpt({ warp: 0.01, warpF: 2, lump: 0.003, seed: 13 });
  for (const x of L.SEATS_X) {
    s.add(P.cyl([x, 0.83, L.SEAT_Z - 0.04], 0.21, 0.045, 0.035), '#c8402c', 0.02);
    s.add(P.cyl([x, 0.42, L.SEAT_Z - 0.04], 0.05, 0.4, 0.02), DARKW, 0.04);
    s.add(P.cyl([x, 0.03, L.SEAT_Z - 0.04], 0.16, 0.03, 0.02), DARKW, 0.04);
  }
  return meshSculpt(s, { cell: 0.055, floorY: 0 });
}

export function boilPot() {
  const B = L.BOIL;
  const s = new Sculpt({ warp: 0.012, warpF: 2.2, lump: 0.003, seed: 17 });
  const h = 0.36, y = L.WS + h / 2 + 0.03;
  s.add(P.cyl([B.x, y, B.z], B.r, h / 2, 0.04), METAL, 0.01);
  s.sub(P.cyl([B.x, y + 0.04, B.z], B.r - 0.058, h / 2, 0.03), 0.01);
  s.add(P.torus([B.x, L.WS + h + 0.03, B.z], B.r - 0.02, 0.035), '#b3bccd', 0.02);
  for (const sx of [-1, 1]) s.add(P.torus([B.x + sx * (B.r + 0.06), L.WS + h - 0.04, B.z], 0.07, 0.022, [0, 0, Math.PI / 2]), METAL2, 0.02);
  s.paint(P.cyl([B.x, L.WS + 0.09, B.z], B.r + 0.1, 0.05, 0.01), METAL2, 0.02);
  // dents
  s.sub(P.sphere([B.x + B.r * 0.95, y + 0.05, B.z + 0.25], 0.08), 0.04);
  // burner ring under it
  s.add(P.cyl([B.x, L.WS + 0.02, B.z], B.r * 0.85, 0.025, 0.015), IRON, 0.02);
  return meshSculpt(s, { cell: 0.034, floorY: L.WS });
}

export function brothPot(p, i) {
  const s = new Sculpt({ warp: 0.01, warpF: 2.5, lump: 0.003, seed: 21 + i });
  const h = 0.36, y = L.WS + h / 2 + 0.03;
  const col = p.type === 'gold' ? COPPER : IRON;
  s.add(P.cyl([p.x, y, p.z], p.r, h / 2, 0.04), col, 0.01);
  s.sub(P.cyl([p.x, y + 0.04, p.z], p.r - 0.058, h / 2, 0.03), 0.01);
  s.add(P.torus([p.x, L.WS + h + 0.03, p.z], p.r - 0.03, 0.034), p.type === 'gold' ? '#d08a52' : '#55545e', 0.02);
  for (const sx of [-1, 1]) s.add(P.capsule([p.x + sx * (p.r - 0.02), L.WS + h - 0.05, p.z], [p.x + sx * (p.r + 0.1), L.WS + h - 0.03, p.z], 0.026), DARKW, 0.02);
  s.add(P.cyl([p.x, L.WS + 0.02, p.z], p.r * 0.85, 0.025, 0.015), IRON, 0.02);
  // a band
  s.paint(P.cyl([p.x, L.WS + 0.25, p.z], p.r + 0.1, 0.02, 0.005), p.type === 'gold' ? '#8c4a26' : '#28272e', 0.01);
  return meshSculpt(s, { cell: 0.032, floorY: L.WS });
}

export function noodleBox() {
  const B = L.NOODLE_BOX;
  const s = new Sculpt({ warp: 0.01, warpF: 2, lump: 0.003, seed: 31 });
  const y = L.WS + 0.07;
  s.add(P.box([B.x, y, B.z], B.w / 2, 0.07, B.d / 2, 0.025), '#c9a36a', 0.01);
  s.sub(P.box([B.x, y + 0.05, B.z], B.w / 2 - 0.035, 0.07, B.d / 2 - 0.035, 0.02), 0.01);
  s.paint(P.box([B.x, y, B.z + B.d / 2], B.w / 2 + 0.02, 0.012, 0.02, 0.001), '#8a6a3a', 0.008);
  // raw nests waiting in the box
  const r = rng(4);
  const spots = [[-0.2, -0.08], [0.0, -0.09], [0.2, -0.07], [-0.19, 0.09], [0.01, 0.08], [0.2, 0.1]];
  for (const [dx, dz] of spots) {
    const cx = B.x + dx, cz = B.z + dz, cy = y + 0.03;
    for (let k = 0; k < 4; k++) {
      const R = 0.035 + k * 0.016;
      s.add(P.torus([cx, cy + k * 0.004 + r() * 0.005, cz], R, 0.011, [r() * 3, (r() - 0.5) * 0.3, (r() - 0.5) * 0.3]), '#f1dc98', 0.006);
    }
  }
  return meshSculpt(s, { cell: 0.019, floorY: L.WS });
}

export function bucket() {
  const b = L.BUCKET;
  const s = new Sculpt({ warp: 0.008, warpF: 2.5, lump: 0.002, seed: 37 });
  s.add(P.cone([b.x, L.WS, b.z], [b.x, L.WS + 0.2, b.z], b.r * 0.82, b.r), '#7a8a96', 0.01);
  s.sub(P.cone([b.x, L.WS + 0.03, b.z], [b.x, L.WS + 0.25, b.z], b.r * 0.82 - 0.042, b.r - 0.042), 0.01);
  s.add(P.torus([b.x, L.WS + 0.2, b.z], b.r - 0.01, 0.018), '#5a6a76', 0.01);
  s.paint(P.cyl([b.x, L.WS + 0.07, b.z], b.r + 0.05, 0.012, 0.005), '#4a5a66', 0.008);
  // slop inside
  s.add(P.cyl([b.x, L.WS + 0.09, b.z], b.r * 0.75, 0.012, 0.01), '#8a7a50', 0.01);
  return meshSculpt(s, { cell: 0.026, floorY: L.WS });
}

export function board() {
  const B = L.BOARD;
  const s = new Sculpt({ warp: 0.008, warpF: 2.2, lump: 0.002, seed: 41 });
  s.add(P.box([B.x, L.WS + 0.025, B.z], B.w / 2, 0.025, B.d / 2, 0.02), '#e2c08e', 0.01);
  s.paint(P.ellipsoid([B.x - 0.05, L.WS + 0.05, B.z - 0.02], 0.28, 0.02, 0.14), '#d5ae7a', 0.08);
  for (let i = 0; i < 9; i++) s.paint(P.box([B.x - 0.3 + i * 0.075, L.WS + 0.05, B.z + (i % 3 - 1) * 0.06], 0.035, 0.01, 0.0025, 0.001, [0.25 + i * 0.1, 0, 0]), '#b98e5c', 0.003);
  return meshSculpt(s, { cell: 0.022, floorY: L.WS });
}

export function tray() {
  const T = L.TRAY;
  const s = new Sculpt({ warp: 0.008, warpF: 2.2, lump: 0.002, seed: 43 });
  const y = L.WS + 0.03;
  s.add(P.box([T.x, y, T.z], T.w / 2, 0.03, T.d / 2, 0.02), '#a8322a', 0.01);
  s.sub(P.box([T.x - T.w / 4 + 0.005, y + 0.03, T.z - T.d / 4 + 0.005], T.w / 4 - 0.03, 0.03, T.d / 4 - 0.03, 0.015), 0.006);
  s.sub(P.box([T.x + T.w / 4 - 0.005, y + 0.03, T.z - T.d / 4 + 0.005], T.w / 4 - 0.03, 0.03, T.d / 4 - 0.03, 0.015), 0.006);
  s.sub(P.box([T.x - T.w / 4 + 0.005, y + 0.03, T.z + T.d / 4 - 0.005], T.w / 4 - 0.03, 0.03, T.d / 4 - 0.03, 0.015), 0.006);
  s.sub(P.box([T.x + T.w / 4 - 0.005, y + 0.03, T.z + T.d / 4 - 0.005], T.w / 4 - 0.03, 0.03, T.d / 4 - 0.03, 0.015), 0.006);
  // eggs
  const e = L.TRAY_ITEMS.egg;
  for (const [dx, dz, a] of [[-0.07, -0.03, 0.3], [0.06, -0.04, -0.4], [0.0, 0.06, 1.1]]) {
    s.add(P.ellipsoid([e.x + dx, y + 0.01, e.z + dz], 0.065, 0.045, 0.048, [a, 0, 0]), '#fbf3e3', 0.01);
    s.paint(P.sphere([e.x + dx, y + 0.055, e.z + dz], 0.034), '#f39a1e', 0.006);
  }
  // fish cake stack
  const f = L.TRAY_ITEMS.fishcake;
  for (let k = 0; k < 4; k++) {
    const cx = f.x - 0.06 + k * 0.04, cz = f.z;
    s.add(P.cyl([cx, y + 0.045, cz], 0.07, 0.012, 0.008, [0, 0, -0.9]), '#fbf6ee', 0.004);
    s.paint(P.torus([cx, y + 0.045, cz], 0.035, 0.008, [0, 0, -0.9 + Math.PI / 2]), '#ef7f9b', 0.004);
  }
  // nori stack
  const n = L.TRAY_ITEMS.nori;
  s.add(P.box([n.x, y + 0.02, n.z], 0.11, 0.016, 0.085, 0.006), '#263a2c', 0.004);
  for (let k = 0; k < 3; k++) s.paint(P.box([n.x, y + 0.006 + k * 0.011, n.z], 0.13, 0.0015, 0.1, 0.001), '#3d5a46', 0.003);
  return meshSculpt(s, { cell: 0.022, floorY: L.WS });
}

export function clutter() {
  // condiment jars, chopstick cup, coin tin, a tiny potted plant: the stall is lived in
  const s = new Sculpt({ warp: 0.006, warpF: 3, lump: 0.002, seed: 47 });
  const C = L.COUNTER;
  const y = L.LEDGE_Y;
  // on the ledge between seats
  const gaps = [-2.08, -0.72, 0.72, 2.08];
  gaps.forEach((x, i) => {
    const z = L.LEDGE_Z + 0.08;
    if (i % 2 === 0) {
      s.add(P.cyl([x, y + 0.08, z], 0.05, 0.08, 0.02), '#c8402c', 0.01);
      s.add(P.cyl([x, y + 0.17, z], 0.035, 0.015, 0.008), '#2a1d18', 0.01);
      s.add(P.cyl([x + 0.1, y + 0.065, z - 0.02], 0.04, 0.065, 0.015), '#e9e1d2', 0.01);
      s.add(P.cyl([x + 0.1, y + 0.14, z - 0.02], 0.028, 0.012, 0.006), '#3a4f8a', 0.01);
    } else {
      s.add(P.cyl([x, y + 0.1, z], 0.06, 0.1, 0.02), '#3a4f8a', 0.01);
      s.sub(P.cyl([x, y + 0.2, z], 0.045, 0.05, 0.01), 0.01);
      for (let k = 0; k < 7; k++) s.add(P.capsule([x - 0.03 + (k % 4) * 0.018, y + 0.12, z - 0.02 + (k >> 2) * 0.03], [x - 0.04 + (k % 4) * 0.022, y + 0.33, z - 0.03 + (k >> 2) * 0.034], 0.007), '#d9b88a', 0.002);
    }
  });
  // coin tin and a tiny plant near the cook's corner
  s.add(P.cyl([C.x1 - 0.15, L.WS + 0.05, C.z0 + 0.12], 0.09, 0.05, 0.02), '#d9a02a', 0.01);
  s.sub(P.cyl([C.x1 - 0.15, L.WS + 0.1, C.z0 + 0.12], 0.075, 0.03, 0.01), 0.01);
  for (let k = 0; k < 5; k++) s.add(P.cyl([C.x1 - 0.17 + (k % 3) * 0.025, L.WS + 0.075 + k * 0.004, C.z0 + 0.11 + (k >> 1) * 0.02], 0.022, 0.005, 0.004), '#f2c14e', 0.002);
  s.add(P.cone([C.x0 + 0.17, L.WS, C.z0 + 0.14], [C.x0 + 0.17, L.WS + 0.12, C.z0 + 0.14], 0.065, 0.08), '#b8683a', 0.01);
  for (let k = 0; k < 5; k++) {
    const a = k / 5 * Math.PI * 2;
    s.add(P.ellipsoid([C.x0 + 0.17 + Math.cos(a) * 0.05, L.WS + 0.17, C.z0 + 0.14 + Math.sin(a) * 0.05], 0.05, 0.022, 0.03, [a, 0.4, 0]), '#5c8a3a', 0.02);
  }
  return meshSculpt(s, { cell: 0.02, floorY: L.WS });
}

// ---------------- dynamic pieces (built around the origin) ----------------
export function bowlGeo() {
  const R = 0.2823, t = 0.021;
  const s = new Sculpt({ warp: 0.006, warpF: 4, lump: 0.0015, seed: 51 });
  s.add(P.shell([0, R, 0], R + t, t, L.BOWL_H - R), '#ece4d4', 0.004);
  s.add(P.torus([0, L.BOWL_H, 0], L.BOWL_R + 0.003, 0.014), INDIGO, 0.008);
  s.add(P.cyl([0, -0.03, 0], 0.11, 0.03, 0.012), '#d9ccb4', 0.02);
  s.paint(P.fn((x, y, z) => Math.max(y - 0.16, 0.12 - y, 0.282 - Math.hypot(x, y - R, z)), [-0.4, -0.1, -0.4, 0.4, 0.3, 0.4]), INDIGO, 0.014);
  s.paint(P.fn((x, y, z) => Math.max(Math.abs(y - 0.07) - 0.012, 0.29 - Math.hypot(x, y - R, z)), [-0.4, -0.1, -0.4, 0.4, 0.3, 0.4]), '#7a8cc0', 0.012);
  return meshSculpt(s, { cell: 0.0175, floorY: -0.06 });
}

export function basketGeo() {
  const r = L.BASKET_R, h = L.BASKET_H;
  const s = new Sculpt({ warp: 0.004, warpF: 5, lump: 0.0015, seed: 53 });
  s.add(P.cone([0, 0.01, 0], [0, h, 0], r * 0.82, r), '#dcbf86', 0.005);
  s.sub(P.cone([0, 0.025, 0], [0, h + 0.02, 0], r * 0.82 - 0.024, r - 0.024), 0.004);
  // woven bamboo: upright slats with dark gaps, and binding rings
  s.paint(P.fn((x, y, z) => {
    const a = Math.atan2(z, x) * 14 / Math.PI;
    const g = Math.abs(a - Math.round(a)) - 0.16;
    return Math.max(g * 0.03, y - h + 0.03, 0.03 - y);
  }, [-0.3, -0.1, -0.3, 0.3, 0.5, 0.3]), '#7a5630', 0.004);
  for (let i = 0; i < 4; i++) s.paint(P.torus([0, 0.05 + i * 0.075, 0], r * (0.85 + 0.15 * i / 4), 0.007), '#9a7240', 0.004);
  s.add(P.torus([0, h, 0], r - 0.004, 0.012), '#8a6a3a', 0.006);
  // long handle going up and back toward the cook
  s.add(P.capsule([0, h - 0.02, r - 0.01], [0, h + 0.34, r + 0.22], 0.018), DARKW, 0.01);
  return meshSculpt(s, { cell: 0.016, floorY: -1 });
}

export function ladleGeo() {
  const s = new Sculpt({ warp: 0.004, warpF: 5, lump: 0.0015, seed: 57 });
  s.add(P.shell([0, 0.07, 0], 0.09, 0.009, 0.0), '#b9bcc4', 0.004);
  s.add(P.capsule([0.07, 0.07, 0], [0.32, 0.5, 0.12], 0.016), '#8a5a3b', 0.01);
  s.add(P.capsule([0.25, 0.38, 0.09], [0.34, 0.54, 0.125], 0.024), '#6a3d26', 0.01);
  return meshSculpt(s, { cell: 0.0125, floorY: -1 });
}

export function knifeGeo() {
  const s = new Sculpt({ warp: 0.002, warpF: 6, lump: 0.001, seed: 59 });
  s.add(P.box([0, 0.06, 0], 0.008, 0.06, 0.13, 0.004), '#dfe3ea', 0.003);
  s.paint(P.box([0, 0.005, 0], 0.02, 0.012, 0.14, 0.001), '#ffffff', 0.004);
  s.add(P.capsule([0, 0.1, 0.13], [0, 0.11, 0.27], 0.022), '#4a2f22', 0.01);
  return meshSculpt(s, { cell: 0.01, floorY: -1 });
}

export function jugGeo() {
  const s = new Sculpt({ warp: 0.004, warpF: 5, lump: 0.0015, seed: 61 });
  s.add(P.ellipsoid([0, 0.07, 0], 0.06, 0.07, 0.06), '#e9e1d2', 0.01);
  s.add(P.cone([0, 0.11, 0], [0, 0.17, 0], 0.035, 0.028), '#e9e1d2', 0.02);
  s.add(P.capsule([0.02, 0.15, 0], [0.07, 0.17, 0], 0.012), '#e9e1d2', 0.02);
  s.paint(P.cyl([0, 0.06, 0], 0.08, 0.035, 0.01), '#d8401f', 0.01);
  s.add(P.torus([-0.065, 0.09, 0], 0.03, 0.009, [0, 0, Math.PI / 2]), '#e9e1d2', 0.01);
  return meshSculpt(s, { cell: 0.01, floorY: -0.001 });
}

export function kettleGeo() {
  const s = new Sculpt({ warp: 0.005, warpF: 4, lump: 0.002, seed: 63 });
  s.add(P.ellipsoid([0, 0.1, 0], 0.13, 0.1, 0.13), '#4d6b55', 0.01);
  s.add(P.capsule([0.1, 0.1, 0], [0.2, 0.18, 0], 0.02), '#4d6b55', 0.03);
  s.add(P.torus([0, 0.22, 0], 0.08, 0.012, [0, 0, Math.PI / 2]), DARKW, 0.01);
  s.add(P.cyl([0, 0.19, 0], 0.05, 0.015, 0.01), '#3a5242', 0.01);
  // a cup beside it
  s.add(P.cone([0.24, 0.0, 0.1], [0.24, 0.08, 0.1], 0.035, 0.045), '#d9cbb3', 0.01);
  s.sub(P.cyl([0.24, 0.08, 0.1], 0.035, 0.03, 0.01), 0.005);
  return meshSculpt(s, { cell: 0.011, floorY: 0 });
}

export function cupGeo() {
  const s = new Sculpt({ warp: 0.003, warpF: 5, lump: 0.001, seed: 65 });
  s.add(P.cone([0, 0.0, 0], [0, 0.09, 0], 0.04, 0.05), '#d9cbb3', 0.01);
  s.sub(P.cyl([0, 0.09, 0], 0.04, 0.03, 0.01), 0.005);
  s.add(P.cyl([0, 0.065, 0], 0.038, 0.004, 0.003), '#7fae5a', 0.004);
  return meshSculpt(s, { cell: 0.012, floorY: 0 });
}

// toppings, built around the origin lying flat
export function eggGeo() {
  const s = new Sculpt({ warp: 0.003, warpF: 6, lump: 0.001, seed: 71 });
  s.add(P.ellipsoid([0, 0, 0], 0.058, 0.042, 0.044), '#fbf3e3', 0.004);
  s.clip(P.box([0, -0.05, 0], 0.1, 0.05, 0.1, 0.0), 0.006);
  s.paint(P.ellipsoid([0, 0, 0], 0.032, 0.03, 0.03), '#f39a1e', 0.006);
  s.paint(P.ellipsoid([0, 0, 0], 0.02, 0.03, 0.02), '#f7b23a', 0.008);
  return meshSculpt(s, { cell: 0.008, floorY: -1 });
}
export function porkGeo() {
  const s = new Sculpt({ warp: 0.004, warpF: 6, lump: 0.002, seed: 73 });
  s.add(P.cyl([0, 0, 0], 0.062, 0.011, 0.008), '#d8a07a', 0.004);
  s.paint(P.fn((x, y, z) => 0.048 - Math.hypot(x, z), [-0.1, -0.1, -0.1, 0.1, 0.1, 0.1]), '#8c4d2c', 0.006);
  s.paint(P.fn((x, y, z) => { const r = Math.hypot(x, z), a = Math.atan2(z, x); return Math.abs(r - 0.012 - (a + Math.PI) * 0.0045) - 0.0035; }, [-0.1, -0.1, -0.1, 0.1, 0.1, 0.1]), '#f2d2b6', 0.004);
  return meshSculpt(s, { cell: 0.0075, floorY: -1 });
}
export function fishcakeGeo() {
  const s = new Sculpt({ warp: 0.003, warpF: 6, lump: 0.001, seed: 75 });
  s.add(P.fn((x, y, z) => {
    const a = Math.atan2(z, x);
    const r = 0.055 + 0.005 * Math.sin(a * 12);
    return Math.max(Math.hypot(x, z) - r, Math.abs(y) - 0.01);
  }, [-0.08, -0.03, -0.08, 0.08, 0.03, 0.08]), '#fbf6ee', 0.002);
  s.paint(P.fn((x, y, z) => { const r = Math.hypot(x, z), a = Math.atan2(z, x); return Math.abs(((r - (a + Math.PI) * 0.0055) % 0.02 + 0.02) % 0.02 - 0.01) - 0.003 + (r > 0.042 ? 1 : 0); }, [-0.1, -0.1, -0.1, 0.1, 0.1, 0.1]), '#ef7f9b', 0.003);
  return meshSculpt(s, { cell: 0.0072, floorY: -1 });
}
export function noriGeo() {
  const s = new Sculpt({ warp: 0.004, warpF: 6, lump: 0.0008, seed: 77 });
  s.add(P.box([0, 0, 0], 0.075, 0.1, 0.006, 0.003), '#22352a', 0.002);
  for (let i = 0; i < 4; i++) s.paint(P.box([0, -0.07 + i * 0.045, 0], 0.08, 0.004, 0.02, 0.001), '#3a5a44', 0.004);
  return meshSculpt(s, { cell: 0.008, floorY: -1 });
}
export function ringGeo() {
  // one slice of scallion
  const s = new Sculpt({ warp: 0, lump: 0, seed: 79 });
  s.add(P.torus([0, 0, 0], 0.011, 0.0055), '#7fbf4a', 0.002);
  s.paint(P.sphere([0, 0.004, 0], 0.008), '#c8ec8a', 0.004);
  return meshSculpt(s, { cell: 0.0048, floorY: -1 });
}
export function stalkPieceGeo(root) {
  const s = new Sculpt({ warp: 0.002, warpF: 8, lump: 0.0006, seed: 81 });
  s.add(P.cyl([0, 0, 0], 0.024, 0.021, 0.004, [0, 0, Math.PI / 2]), root ? '#e8efd0' : '#6fae3e', 0.002);
  if (!root) s.paint(P.box([0, 0.02, 0], 0.03, 0.006, 0.006, 0.001), '#8fcf5a', 0.006);
  return meshSculpt(s, { cell: 0.012, floorY: -1 });
}
export function rollPieceGeo() {
  const s = new Sculpt({ warp: 0.002, warpF: 8, lump: 0.001, seed: 83 });
  s.add(P.cyl([0, 0, 0], 0.075, 0.021, 0.006, [0, 0, Math.PI / 2]), '#8c4d2c', 0.002);
  s.paint(P.fn((x, y, z) => Math.max(Math.hypot(y, z) - 0.06, Math.abs(x) - 0.016), [-0.1, -0.1, -0.1, 0.1, 0.1, 0.1]), '#d8a07a', 0.004);
  return meshSculpt(s, { cell: 0.013, floorY: -1 });
}
export function nestGeo() {
  const s = new Sculpt({ warp: 0.004, warpF: 8, lump: 0.001, seed: 85 });
  const r = rng(9);
  for (let k = 0; k < 5; k++) s.add(P.torus([0, k * 0.006, 0], 0.03 + k * 0.016, 0.011, [r() * 3, (r() - 0.5) * 0.3, (r() - 0.5) * 0.3]), '#f1dc98', 0.006);
  return meshSculpt(s, { cell: 0.012, floorY: -1 });
}
export function coinGeo() {
  const s = new Sculpt({ warp: 0, lump: 0, seed: 87 });
  s.add(P.cyl([0, 0, 0], 0.03, 0.006, 0.004), '#f2c14e', 0.002);
  s.sub(P.box([0, 0.01, 0], 0.008, 0.01, 0.008, 0.002), 0.002);
  return meshSculpt(s, { cell: 0.004, floorY: -1 });
}

export function lanternGeo() {
  const s = new Sculpt({ warp: 0.004, warpF: 6, lump: 0.0015, seed: 89 });
  s.add(P.ellipsoid([0, 0, 0], 0.13, 0.16, 0.13), '#e8603a', 0.01);
  for (let i = -3; i <= 3; i++) s.paint(P.torus([0, i * 0.04, 0], Math.sqrt(Math.max(0, 1 - (i * 0.04 / 0.16) ** 2)) * 0.13, 0.006), '#b8401e', 0.004);
  s.add(P.cyl([0, 0.16, 0], 0.06, 0.02, 0.008), '#2a1d18', 0.01);
  s.add(P.cyl([0, -0.16, 0], 0.06, 0.02, 0.008), '#2a1d18', 0.01);
  s.add(P.capsule([0, 0.18, 0], [0, 0.34, 0], 0.006), '#2a1d18', 0.004);
  return meshSculpt(s, { cell: 0.012, floorY: -1 });
}

export function toThree(g, mat, opts = {}) {
  const m = new THREE.Mesh(g, mat);
  m.castShadow = !!opts.cast; m.receiveShadow = opts.receive !== false;
  return m;
}

// the cook's own hand and sleeve, reaching in from the bottom of the screen; palm down, fingers toward -z
export function cookHandGeo() {
  const s = new Sculpt({ warp: 0.003, warpF: 7, lump: 0.0012, seed: 91 });
  const skin = '#e7b68c';
  s.add(P.ellipsoid([0, 0, 0.0], 0.05, 0.022, 0.055), skin, 0.01);
  for (let i = 0; i < 4; i++) {
    const x = -0.033 + i * 0.022, len = i === 0 || i === 3 ? 0.045 : 0.055;
    s.add(P.capsule([x, -0.004, -0.04], [x, -0.02, -0.04 - len * 0.6], 0.0105), skin, 0.008);
    s.add(P.capsule([x, -0.02, -0.04 - len * 0.6], [x, -0.045, -0.04 - len * 0.85], 0.0095), skin, 0.006);
  }
  s.add(P.capsule([0.045, -0.006, 0.01], [0.06, -0.03, -0.035], 0.012), skin, 0.01);
  // wrist, sleeve cuff and a bit of forearm toward the camera
  s.add(P.capsule([0, 0.004, 0.04], [0, 0.07, 0.2], 0.03), skin, 0.02);
  s.add(P.cyl([0, 0.075, 0.2], 0.05, 0.03, 0.02, [0, -0.35, 0]), '#4a62b0', 0.012);
  s.add(P.capsule([0, 0.08, 0.21], [0, 0.17, 0.42], 0.055), '#4a62b0', 0.02);
  s.paint(P.cyl([0, 0.075, 0.2], 0.06, 0.008, 0.002, [0, -0.35, 0]), '#f1e4c8', 0.006);
  return meshSculpt(s, { cell: 0.008, floorY: -1 });
}
