// Life for the eye round the wreck and in the shallows (no game rule reads it):
// bait fish shoals that wheel through the water and flash silver as they bank,
// small reef fish holding station over the wreck's plates, and crabs picking over
// its top and the sand at its foot. Everything here is a pure function of time and
// the diver's position, so the fixed step simulation is untouched.
import * as THREE from 'three';
import { isPhone } from './gfx.js';
import { creatureMaterial, Herd, fishBody, FISH_WAVE } from './creatures.js';
import { Builder, rgb, mixc } from './mesh.js';
import { W } from './world.js';
import { shelfH } from './field.js';
import { makeRng } from './util.js';
import { HOLES, hullPoint } from './wreck.js';

// a bait fish's mirror flank: when a turn banks it toward the bright surface it
// throws the light back at the lens in a white flash, so a wheeling shoal sparkles
const FLASH = /* glsl */`
  float flank = smoothstep(0.5, 0.8, alb.g) * (1.0 - smoothstep(0.55, 0.95, abs(n.y)));
  float upR = max(R.y, 0.0);
  col += (sunAt(vW.y) * 1.4 + skyAmbient(vW.y, 1.0) * 3.0) * flank * pow(upR, 8.0) * 2.0;
`;

// crab legs step in two alternating sets; aux.x is how far out along the leg, aux.y its phase
const CRAB_LEGS = /* glsl */`
  float lg = aux.x;
  p.y += max(sin(ph + aux.y), 0.0) * 0.06 * lg * amp;
  p.z += cos(ph + aux.y) * 0.035 * lg * amp;
`;

function crabBody() {
  const b = new Builder();
  const shell = rgb('#8c3a20'), shellHi = rgb('#b8603a'), leg = rgb('#a24c30'), tip = rgb('#2a1a14');
  // carapace: wide, flat, a little lumpy, paler at the front edge
  b.blob(0, 0.16, 0, 0.5, 2, (x, y, z) => 1 + 0.05 * Math.sin(x * 9 + z * 5) * Math.sin(z * 7),
    (x, y, z) => (z > 0.18 ? shellHi : y > 0.24 ? mixc(shell, shellHi, 0.3) : shell), 1.0, 0.36, 0.72);
  // eyes on stalks
  for (const sx of [-1, 1]) b.blob(sx * 0.12, 0.3, 0.34, 0.045, 1, null, () => tip);
  // eight walking legs, two jointed segments each, splayed out sideways
  for (const sx of [-1, 1]) {
    for (let k = 0; k < 4; k++) {
      const z0 = 0.2 - k * 0.16;
      const ph = (k % 2 === 0 ? 0 : 3.14) + (sx > 0 ? 3.14 : 0) + k * 0.4;
      const knee = [sx * 0.75, 0.34, z0 - 0.05 - k * 0.04];
      const foot = [sx * 1.05, 0.0, z0 - 0.12 - k * 0.07];
      const root = [sx * 0.42, 0.14, z0];
      const seg = (a, c, w, t0, t1) => {
        const dx = c[0] - a[0], dy = c[1] - a[1], dz = c[2] - a[2];
        const l = Math.hypot(dx, dy, dz);
        const side = [-dz / l * w, 0, dx / l * w];
        b.strip([a, c], [side, side.map((v) => v * 0.7)], (i) => (i === 0 ? leg : (t1 > 0.9 ? tip : leg)), (i) => (i === 0 ? t0 : t1));
        // a second strip turned a quarter round so a leg reads from any side
        b.strip([a, c], [[0, w, 0], [0, w * 0.7, 0]], (i) => (i === 0 ? leg : (t1 > 0.9 ? tip : leg)), (i) => (i === 0 ? t0 : t1));
      };
      const s0 = b.count;
      seg(root, knee, 0.05, 0.2, 0.6);
      seg(knee, foot, 0.035, 0.6, 1.0);
      for (let i = s0; i < b.count; i++) b.a[i * 2 + 1] = ph;
    }
    // a claw held up in front
    const s0 = b.count;
    b.blob(sx * 0.36, 0.22, 0.62, 0.16, 1, null, (x, y, z) => (z > 0.7 ? tip : shellHi), 0.8, 0.6, 1.4);
    for (let i = s0; i < b.count; i++) { b.a[i * 2] = 0.25; b.a[i * 2 + 1] = sx > 0 ? 1.0 : 4.0; }
  }
  return b.build();
}

// points on a mesh, area weighted, with their normals, in world space
export function sampleSurface(geo, matrix, n, rng, accept) {
  const P = geo.attributes.position.array, N = geo.attributes.normal ? geo.attributes.normal.array : null;
  const ix = geo.index ? geo.index.array : null;
  const triCount = ix ? ix.length / 3 : P.length / 9;
  const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), nn = new THREE.Vector3();
  const tris = [], areas = [];
  let total = 0;
  for (let t = 0; t < triCount; t++) {
    const a = ix ? ix[t * 3] : t * 3, b = ix ? ix[t * 3 + 1] : t * 3 + 1, c = ix ? ix[t * 3 + 2] : t * 3 + 2;
    va.fromArray(P, a * 3).applyMatrix4(matrix); vb.fromArray(P, b * 3).applyMatrix4(matrix); vc.fromArray(P, c * 3).applyMatrix4(matrix);
    e1.subVectors(vb, va); e2.subVectors(vc, va); nn.crossVectors(e1, e2);
    const ar = nn.length() * 0.5;
    if (ar < 1e-5) continue;
    nn.normalize();
    // trust the stored normal's side over the winding
    if (N) { e1.fromArray(N, a * 3).transformDirection(matrix); if (e1.dot(nn) < 0) nn.negate(); }
    e2.copy(va).add(vb).add(vc).multiplyScalar(1 / 3);
    if (!accept(nn, e2)) continue;
    tris.push([va.clone(), vb.clone(), vc.clone(), nn.clone()]);
    total += ar; areas.push(total);
  }
  const out = [];
  if (!tris.length) return out;
  for (let i = 0; i < n; i++) {
    const r = rng() * total;
    let lo = 0, hi = areas.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (areas[m] < r) lo = m + 1; else hi = m; }
    const [a, b, c, nrm] = tris[lo];
    let u = rng(), v = rng();
    if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const p = a.clone().addScaledVector(e1.subVectors(b, a), u).addScaledVector(e2.subVectors(c, a), v);
    out.push({ p, n: nrm });
  }
  return out;
}

export const shoals = { herds: {}, list: [], reef: [], crabs: [], holeFish: [] };

export function buildShoals(scene, wreck) {
  const rng = makeRng(2718);
  const ph = isPhone;
  // ---- geometry and materials
  const bait = fishBody({
    rings: [[0.5, 0.016, 0.011], [0.42, 0.048, 0.03], [0.25, 0.074, 0.04], [0.04, 0.078, 0.041], [-0.16, 0.058, 0.03], [-0.3, 0.03, 0.015], [-0.38, 0.02, 0.01]],
    seg: 5,
    back: rgb('#244657'), side: rgb('#d3e0e4'), belly: rgb('#f4f7f4'), stripe: rgb('#a9c3cc'), fin: rgb('#a8bcc2'), eye: rgb('#0d1316'),
    tail: [0.12, 0.16, 0.55], dorsal: [0.1, 0.08, 0.06, 0.12],
  });
  const damsel = fishBody({
    rings: [[0.5, 0.03, 0.02], [0.4, 0.17, 0.05], [0.2, 0.29, 0.07], [0.0, 0.29, 0.07], [-0.2, 0.19, 0.05], [-0.32, 0.07, 0.025], [-0.38, 0.05, 0.015]],
    seg: 6,
    back: rgb('#16357a'), side: rgb('#2d5fc0'), belly: rgb('#b9c8e0'), fin: rgb('#f0c23c'), eye: rgb('#0a0c10'),
    tail: [0.16, 0.2, 0.5], dorsal: [0.22, 0.2, 0.12, 0.44], pect: [0.24, 0.08],
  });
  const wrasse = fishBody({
    rings: [[0.5, 0.02, 0.016], [0.42, 0.07, 0.04], [0.26, 0.11, 0.05], [0.05, 0.12, 0.052], [-0.15, 0.09, 0.04], [-0.3, 0.045, 0.02], [-0.38, 0.03, 0.012]],
    seg: 6,
    back: rgb('#a8461e'), side: rgb('#e07a34'), belly: rgb('#f1d2ab'), stripe: rgb('#f3efe2'), fin: rgb('#d8a050'), eye: rgb('#0a0c10'),
    tail: [0.13, 0.17, 0.55], dorsal: [0.2, 0.1, 0.07, 0.5], pect: [0.25, 0.07],
  });
  // sweepers: small copper fish that shelter inside wrecks and stream in and out of the holes
  const sweeper = fishBody({
    rings: [[0.5, 0.03, 0.02], [0.4, 0.15, 0.05], [0.2, 0.25, 0.06], [0.0, 0.22, 0.055], [-0.18, 0.12, 0.04], [-0.3, 0.05, 0.02], [-0.38, 0.04, 0.012]],
    seg: 6,
    back: rgb('#4f3320'), side: rgb('#b27a44'), belly: rgb('#e4c69c'), fin: rgb('#9c6a3c'), eye: rgb('#0a0c10'),
    tail: [0.14, 0.18, 0.5], dorsal: [0.15, 0.12, 0.08, 0.3], pect: [0.2, 0.07],
  });
  const nB = ph ? [90, 70, 70] : [200, 190, 170, 140];
  const nD = ph ? 10 : 26, nWr = ph ? 6 : 16, nC = ph ? 6 : 14;
  const H = shoals.herds = {
    bait: new Herd(bait, creatureMaterial(FISH_WAVE, { silver: 1.3, rim: 0.25, extra: FLASH }), nB.reduce((a, b) => a + b, 0)),
    damsel: new Herd(damsel, creatureMaterial(FISH_WAVE, { silver: 0.25, rim: 0.2 }), nD),
    wrasse: new Herd(wrasse, creatureMaterial(FISH_WAVE.replace('0.13', '0.1'), { silver: 0.3, rim: 0.2 }), nWr),
    crab: new Herd(crabBody(), creatureMaterial(CRAB_LEGS, { silver: 0.05, rim: 0.1 }), nC),
    sweeper: new Herd(sweeper, creatureMaterial(FISH_WAVE, { silver: 0.45, rim: 0.2 }), HOLES.length * (ph ? 3 : 6)),
  };
  for (const k in H) { H[k].mesh.name = 'life_' + k; scene.add(H[k].mesh); }

  // ---- the shoals: one wheeling round the wreck, the rest over the shallows
  const w = W.wreck;
  const hull = { x: Math.sin(-Math.PI / 2 + w.rot), z: Math.cos(-Math.PI / 2 + w.rot) };
  const homes = [
    { x: w.x, y: w.y + 5.2, z: w.z, R: 10, R2: 5.5, ax: hull, vr: 0.8, w: 0.11 },
    { x: 66, y: -21, z: 40, R: 11, R2: 7, ax: { x: 0.8, z: 0.6 }, vr: 1.6, w: 0.1 },
    { x: 70, y: -18, z: 16, R: 13, R2: 8, ax: { x: 0.3, z: 0.95 }, vr: 1.8, w: -0.085 },
    { x: 92, y: -15, z: 28, R: 12, R2: 9, ax: { x: 0.95, z: -0.3 }, vr: 1.5, w: 0.09 },
  ];
  shoals.list = nB.map((n, i) => {
    const h = homes[i];
    const seeds = new Float32Array(n * 4);
    for (let k = 0; k < n; k++) {
      // a fat ellipsoid, denser at the core
      let x, y, z, r2;
      do { x = rng() * 2 - 1; y = rng() * 2 - 1; z = rng() * 2 - 1; r2 = x * x + y * y + z * z; } while (r2 > 1);
      const s = 0.55 + 0.45 * Math.sqrt(r2);
      seeds[k * 4] = x * s; seeds[k * 4 + 1] = y * s; seeds[k * 4 + 2] = z * s; seeds[k * 4 + 3] = rng();
    }
    return { ...h, n, seeds, a0: rng() * 6.28, ph: rng() * 6.28, ext: [1.1 + n / 190, 0.7 + n / 380, 1.9 + n / 120] };
  });

  // ---- reef fish over the wreck's plates, crabs on its top and the sand round it
  wreck.updateMatrixWorld(true);
  // the outer skin only: its normal points away from the hull's long axis
  const ax = new THREE.Vector3(0, 0, 1).transformDirection(wreck.matrixWorld);
  const o = new THREE.Vector3().setFromMatrixPosition(wreck.matrixWorld), d = new THREE.Vector3();
  const outside = (n, c) => { d.subVectors(c, o); d.addScaledVector(ax, -d.dot(ax)); return n.dot(d) > 0.2 * d.length(); };
  const anchors = sampleSurface(wreck.geometry, wreck.matrixWorld, nD + nWr, rng, (n, c) => n.y > -0.25 && outside(n, c));
  shoals.reef = anchors.map((a, i) => ({
    x: a.p.x + a.n.x * (0.35 + rng() * 0.45), y: a.p.y + a.n.y * (0.35 + rng() * 0.45) + 0.1, z: a.p.z + a.n.z * (0.35 + rng() * 0.45),
    kind: i < nD ? 0 : 1, seed: rng(), r: 0.25 + rng() * 0.4, face: rng() * 6.28,
  }));
  // sweepers for every hole that does not face the sand
  shoals.holeFish = [];
  const T1 = ax.clone();
  for (const [a, z, r] of HOLES) {
    const hp = hullPoint(a, z);
    const P = hp.p.applyMatrix4(wreck.matrixWorld), N = hp.n.transformDirection(wreck.matrixWorld);
    if (N.y < -0.35) continue;
    const T2 = new THREE.Vector3().crossVectors(N, T1).normalize();
    const n = ph ? 3 : 6;
    for (let k = 0; k < n; k++) {
      shoals.holeFish.push({ P: P.clone(), N: N.clone(), T1, T2, r, seed: rng(), ph: k / n + rng() * 0.08, Tc: 9 + rng() * 3 });
    }
  }
  const tops = sampleSurface(wreck.geometry, wreck.matrixWorld, Math.ceil(nC / 2), rng, (n, c) => n.y > 0.75 && outside(n, c));
  shoals.crabs = tops.map((a) => ({ x: a.p.x, y: a.p.y + 0.02, z: a.p.z, seed: rng(), dir: rng() * 6.28, s: 0.13 + rng() * 0.06 }));
  while (shoals.crabs.length < nC) {
    const ang = rng() * 6.28, d = 2.5 + rng() * 4.5;
    const x = w.x + Math.cos(ang) * d * 1.6, z = w.z + Math.sin(ang) * d;
    shoals.crabs.push({ x, y: shelfH(x, z) + 0.02, z, seed: rng(), dir: rng() * 6.28, s: 0.13 + rng() * 0.07, sand: 1 });
  }
  return H;
}

// move a shoal so that at time t its centre passes x, y, z (a cameraman's patience)
shoals.place = (i, x, y, z, t) => {
  const S = shoals.list[i];
  if (!S) return;
  const c = centre(S, t, [0, 0, 0]);
  S.x += x - c[0]; S.y += y - c[1]; S.z += z - c[2];
};

shoals.centreOf = (i, t) => centre(shoals.list[i], t, [0, 0, 0]);

const _c0 = [0, 0, 0], _c1 = [0, 0, 0];
function centre(S, t, out) {
  const a = S.a0 + t * S.w;
  const u = Math.cos(a) * S.R + Math.sin(a * 0.5 + 1.3) * S.R * 0.3, v = Math.sin(a) * S.R2;
  out[0] = S.x + S.ax.x * u - S.ax.z * v;
  out[2] = S.z + S.ax.z * u + S.ax.x * v;
  out[1] = S.y + Math.sin(a * 1.3 + S.ph) * S.vr;
  return out;
}
// one fish's place in its shoal at time t: a wheeling ellipsoid that mills slowly
// within itself and passes a ripple along its length
function fishAt(S, i, t, F, Rt, Up, c, out) {
  const sx = S.seeds[i * 4], sy = S.seeds[i * 4 + 1], sz = S.seeds[i * 4 + 2], sr = S.seeds[i * 4 + 3];
  const e = S.ext;
  const rad = Math.hypot(sx, sz);
  const ang = t * (0.12 + 0.25 * (1 - rad)) * (S.w > 0 ? 1 : -1);
  const ca = Math.cos(ang), sa = Math.sin(ang);
  let lx = (sx * ca - sz * sa) * e[0], lz = (sx * sa + sz * ca) * e[2], ly = sy * e[1];
  lx += Math.sin(lz * 0.9 - t * 1.7 + sr * 0.8) * 0.35;
  ly += Math.sin(lz * 0.6 + t * 1.1 + sr * 2.0) * 0.18;
  out[0] = c[0] + Rt[0] * lx + Up[0] * ly + F[0] * lz;
  out[1] = c[1] + Rt[1] * lx + Up[1] * ly + F[1] * lz;
  out[2] = c[2] + Rt[2] * lx + Up[2] * ly + F[2] * lz;
  return out;
}

const F = [0, 0, 0], Rt = [0, 0, 0], Up = [0, 1, 0], pa = [0, 0, 0], pb = [0, 0, 0];
// how far round the diver a shoal keeps clear
const PART_R = 4.2;
const cf = new THREE.Vector3();
export function drawShoals(cam, far, t, G) {
  const H = shoals.herds;
  if (!H.bait) return;
  const cx = cam.position.x, cy = cam.position.y, cz = cam.position.z;
  cam.getWorldDirection(cf);
  // a fish further than this is less than a pixel or two in the haze: not drawn
  const fishFar = Math.min(far * 0.65, 36), ff2 = fishFar * fishFar;
  const dv = G.p;
  H.bait.begin();
  for (const S of shoals.list) {
    if (Math.hypot(S.x - cx, S.y - cy, S.z - cz) > far + S.R + 8) continue;
    centre(S, t, _c0); centre(S, t + 0.1, _c1);
    // keep the whole shoal off the floor, looking a little ahead on slopes
    const fl = Math.max(shelfH(_c0[0], _c0[2]), shelfH(_c1[0] * 2 - _c0[0], _c1[2] * 2 - _c0[2]));
    const lift = Math.max(0, fl + S.ext[1] + 1.6 - _c0[1]);
    _c0[1] += lift; _c1[1] += lift;
    F[0] = _c1[0] - _c0[0]; F[1] = _c1[1] - _c0[1]; F[2] = _c1[2] - _c0[2];
    const fl2 = Math.hypot(F[0], F[1], F[2]) || 1; F[0] /= fl2; F[1] /= fl2; F[2] /= fl2;
    const rl = Math.hypot(F[2], F[0]) || 1; Rt[0] = F[2] / rl; Rt[1] = 0; Rt[2] = -F[0] / rl;
    for (let i = 0; i < S.n; i++) {
      fishAt(S, i, t, F, Rt, Up, _c0, pa);
      const ex = pa[0] - cx, ey = pa[1] - cy, ez = pa[2] - cz;
      const e2 = ex * ex + ey * ey + ez * ez;
      if (e2 > ff2 || (ex * cf.x + ey * cf.y + ez * cf.z < -1 && e2 > 4)) continue;
      fishAt(S, i, t + 0.08, F, Rt, Up, _c1, pb);
      // the shoal parts round the diver: a clear bubble opens and closes behind
      for (const q of [pa, pb]) {
        const dx = q[0] - dv.x, dy = q[1] - dv.y, dz = q[2] - dv.z;
        const d = Math.hypot(dx, dy * 1.2, dz);
        if (d < PART_R && d > 1e-3) { const k = (PART_R * 0.8 + d * 0.2) / d - 1; q[0] += dx * k; q[1] += dy * k * 0.8; q[2] += dz * k; }
      }
      const fx = pb[0] - pa[0], fy = pb[1] - pa[1], fz = pb[2] - pa[2];
      const sp = Math.hypot(fx, fy, fz) / 0.08;
      // bank into the turn, plus a little roll of its own now and then
      const turn = (fx * F[2] - fz * F[0]) / (Math.hypot(fx, fz) + 1e-4);
      const sr = S.seeds[i * 4 + 3];
      const roll = Math.max(-0.7, Math.min(0.7, turn * 1.6)) + Math.sin(t * (0.9 + sr * 1.5) + sr * 40) * 0.35;
      H.bait.push(pa[0], pa[1], pa[2], 0.26 + sr * 0.07, fx, fy * 0.7, fz, roll, t * (16 + sr * 6) + sr * 30, 0.42 + Math.min(sp, 4) * 0.1, 0, 0);
    }
  }
  H.bait.end();
  const w = W.wreck;
  const nearWreck = Math.hypot(w.x - cx, w.y - cy, w.z - cz) < far + 15;
  H.damsel.begin(); H.wrasse.begin(); H.crab.begin(); H.sweeper.begin();
  if (nearWreck) {
    for (const f of shoals.reef) {
      // hold station in a small loop, now and then dart off and come back
      const s = f.seed, tt = t * (0.5 + s * 0.4) + s * 20;
      const dart = Math.pow(Math.max(0, Math.sin(t * 0.35 + s * 17)), 12);
      const ox = Math.sin(tt) * f.r + Math.cos(f.face) * dart * 1.2, oz = Math.sin(tt * 0.7 + 1.3) * f.r * 0.7 + Math.sin(f.face) * dart * 1.2;
      const oy = Math.sin(tt * 1.3) * 0.12 + dart * 0.3;
      const t2 = t + 0.08, tt2 = t2 * (0.5 + s * 0.4) + s * 20;
      const dart2 = Math.pow(Math.max(0, Math.sin(t2 * 0.35 + s * 17)), 12);
      const ox2 = Math.sin(tt2) * f.r + Math.cos(f.face) * dart2 * 1.2, oz2 = Math.sin(tt2 * 0.7 + 1.3) * f.r * 0.7 + Math.sin(f.face) * dart2 * 1.2;
      let fx = ox2 - ox, fz = oz2 - oz;
      // slow fish keep facing their own way into the surge
      const sp = Math.hypot(fx, fz) / 0.08;
      if (sp < 0.25) { fx = Math.cos(f.face + Math.sin(t * 0.4 + s * 9) * 0.6); fz = Math.sin(f.face + Math.sin(t * 0.4 + s * 9) * 0.6); }
      const herd = f.kind === 0 ? H.damsel : H.wrasse;
      herd.push(f.x + ox, f.y + oy, f.z + oz, f.kind === 0 ? 0.12 + s * 0.04 : 0.17 + s * 0.06, fx, 0, fz, 0, t * (13 + s * 5) + s * 30, 0.45 + Math.min(sp, 3) * 0.3, 0, 0);
    }
    for (const c of shoals.crabs) {
      // a few steps sideways, a pause, a few steps back
      const s = c.seed, tt = t * 0.3 + s * 13;
      const walk = Math.sin(tt) * 0.28 + Math.sin(tt * 2.3) * 0.06;
      const vel = Math.cos(tt) * 0.3 * 0.28;
      const dx = Math.cos(c.dir), dz = Math.sin(c.dir);
      const x = c.x + dx * walk, z = c.z + dz * walk;
      const y = c.sand ? shelfH(x, z) + 0.02 : c.y;
      H.crab.push(x, y, z, c.s, -dz, 0, dx, 0, t * 7 + s * 10, Math.min(1, Math.abs(vel) * 14), 0, 0);
    }
    for (const f of shoals.holeFish) {
      holeFishAt(f, t, pa); holeFishAt(f, t + 0.08, pb);
      let fx = pb[0] - pa[0], fy = pb[1] - pa[1], fz = pb[2] - pa[2];
      const sp = Math.hypot(fx, fy, fz) / 0.08;
      if (sp < 0.05) { fx = f.T1.x; fy = 0; fz = f.T1.z; }
      H.sweeper.push(pa[0], pa[1], pa[2], 0.1 + f.seed * 0.035, fx, fy * 0.8, fz, 0, t * (14 + f.seed * 5) + f.seed * 30, 0.45 + Math.min(sp, 3) * 0.3, 0, 0);
    }
  }
  H.damsel.end(); H.wrasse.end(); H.crab.end(); H.sweeper.end();
}

// a sweeper's place at time t: it shelters inside, then streams out through its hole,
// loops round in the light by the hull and slips back in
function holeFishAt(f, t, out) {
  const u = ((t / f.Tc + f.ph) % 1 + 1) % 1;
  const e = smooth(0.06, 0.3, u) * (1 - smooth(0.62, 0.9, u));
  const depth = -0.9 + 2.2 * e;
  const th = f.seed * 6.28 + t * (0.5 + f.seed * 0.3);
  const lat = 0.08 + 1.2 * smooth(0.45, 1.0, e) + 0.1 * Math.sin(t * 0.7 + f.seed * 20) * (1 - e);
  const c = Math.cos(th) * lat, s = Math.sin(th) * lat;
  out[0] = f.P.x + f.N.x * depth + f.T1.x * c + f.T2.x * s;
  out[1] = f.P.y + f.N.y * depth + f.T1.y * c + f.T2.y * s + Math.sin(t * 1.1 + f.seed * 9) * 0.06;
  out[2] = f.P.z + f.N.z * depth + f.T1.z * c + f.T2.z * s;
  return out;
}
function smooth(a, b, x) { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); }
