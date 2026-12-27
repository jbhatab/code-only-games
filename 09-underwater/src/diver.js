// The diver: a hard suit built from lathed parts, posed procedurally each frame.
import * as THREE from 'three';
import { Builder, rgb, mixc } from './mesh.js';
import { litMaterial } from './lit.js';

const SUIT = rgb('#ff8a3d'), SUIT2 = rgb('#d9662a'), DARK = rgb('#25292d'), STEEL = rgb('#aab4b9'), GLASS = rgb('#0c2a31', 0.08);
const GLOVE = rgb('#3d4650');
const LENS = rgb('#fff3cf', 1), SCAN = rgb('#7ff6ff', 1), FIN = rgb('#ffd23f'), STRIPE = rgb('#f2f2ea');

function rot(geo, rx, ry, rz, tx = 0, ty = 0, tz = 0) {
  const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz));
  m.setPosition(tx, ty, tz);
  geo.applyMatrix4(m);
  return geo;
}
// a limb segment: lathe along -y from the joint, length L
function limb(L, r0, r1, colFn) {
  const b = new Builder();
  const rings = [];
  const N = 6;
  for (let k = 0; k <= N; k++) {
    const t = k / N;
    const r = r0 + (r1 - r0) * t;
    const bulge = Math.sin(t * Math.PI) * 0.012;
    rings.push({ z: -t * L, rx: r + bulge, ry: r + bulge });
  }
  b.lathe(rings, 8, (k) => colFn(k / N), () => 0);
  b.blob(0, 0, 0, r0 * 1.08, 1, null, () => DARK);
  const g = b.build();
  return rot(g, -Math.PI / 2, 0, 0); // z axis to -y
}

export function buildDiver() {
  const root = new THREE.Group();
  const lean = new THREE.Group(); root.add(lean);
  const body = new THREE.Group(); body.position.y = -0.35; lean.add(body);
  const matBody = litMaterial({ rim: 0.25, glow: 1 });
  const matLimb = litMaterial({ rim: 0.25, glow: 1 });

  // torso, pack, helmet merged
  const b = new Builder();
  const torso = [[0.78, 0.13, 0.11], [0.72, 0.24, 0.18], [0.5, 0.27, 0.2], [0.25, 0.25, 0.19], [0.06, 0.21, 0.16], [-0.04, 0.15, 0.12]];
  b.lathe(torso.map(([z, rx, ry]) => ({ z, rx, ry })), 12, (k, a) => {
    if (k === 3 && Math.sin(a) > -0.2) return STRIPE;
    if (k === 4) return DARK;
    return Math.cos(a) > 0.2 ? SUIT : SUIT2;
  }, () => 0);
  const tg = rot(b.build(), -Math.PI / 2, 0, 0); // z to +y
  // recolour from the source geometry
  const parts = new Builder();
  const addGeo = (g, col) => parts.geo(g, null, col);
  {
    const P = tg.attributes.position.array, C = tg.attributes.color.array;
    // copy with its own colours
    const s = parts.count;
    const N = tg.attributes.normal.array;
    for (let i = 0; i < P.length / 3; i++) parts.vert(P[i * 3], P[i * 3 + 1], P[i * 3 + 2], N[i * 3], N[i * 3 + 1], N[i * 3 + 2], [C[i * 4], C[i * 4 + 1], C[i * 4 + 2], C[i * 4 + 3]]);
    const ix = tg.index.array;
    for (let i = 0; i < ix.length; i += 3) parts.tri(s + ix[i], s + ix[i + 1], s + ix[i + 2]);
  }
  // twin tanks on the back
  for (const sx of [-1, 1]) {
    addGeo(rot(new THREE.CapsuleGeometry(0.085, 0.42, 4, 10), 0, 0, 0, sx * 0.1, 0.42, -0.25), (x, y, z) => (y > 0.66 || y < 0.17 ? SUIT : STEEL));
    addGeo(rot(new THREE.CylinderGeometry(0.035, 0.05, 0.08, 8), 0, 0, 0, sx * 0.1, 0.1, -0.27), () => DARK);
  }
  // neck ring and helmet
  addGeo(rot(new THREE.TorusGeometry(0.15, 0.035, 6, 16), Math.PI / 2, 0, 0, 0, 0.8, 0), () => STEEL);
  addGeo(rot(new THREE.SphereGeometry(0.235, 18, 14), 0, 0, 0, 0, 1.0, 0.0), (x, y, z, nx, ny, nz) => {
    // visor: the front window
    if (nz > 0.25 && ny > -0.45 && ny < 0.55) return GLASS;
    if (nz > 0.1 && ny > -0.55 && ny < 0.65) return STEEL;
    return SUIT;
  });
  // side lights and the head lamp
  addGeo(rot(new THREE.CylinderGeometry(0.05, 0.06, 0.12, 10), Math.PI / 2, 0, 0, 0, 1.25, 0.08), () => DARK);
  addGeo(rot(new THREE.CircleGeometry(0.045, 10), 0, 0, 0, 0, 1.25, 0.141), () => LENS);
  for (const sx of [-1, 1]) addGeo(rot(new THREE.SphereGeometry(0.035, 8, 6), 0, 0, 0, sx * 0.2, 1.05, 0.12), () => rgb('#ffd89a', 0.6));
  const bodyGeo = parts.build();
  const bodyMesh = new THREE.Mesh(bodyGeo, matBody);
  body.add(bodyMesh);

  // limbs
  const mk = (geo) => new THREE.Mesh(geo, matLimb);
  const arm = (sx) => {
    const sh = new THREE.Group(); sh.position.set(sx * 0.31, 0.66, 0); body.add(sh);
    const up = mk(limb(0.3, 0.075, 0.065, (t) => (t > 0.85 ? DARK : SUIT))); sh.add(up);
    const el = new THREE.Group(); el.position.y = -0.3; sh.add(el);
    const fb = new Builder();
    fb.geo(limb(0.28, 0.065, 0.06, (t) => (t > 0.8 ? DARK : SUIT)), null, (x, y, z) => (y < -0.24 ? DARK : SUIT));
    fb.blob(0, -0.32, 0.01, 0.062, 1, null, () => GLOVE, 0.9, 1.25, 0.75);
    if (sx > 0) {
      // the scanner in the right hand
      fb.geo(new THREE.BoxGeometry(0.07, 0.16, 0.07).translate(0, -0.42, 0.05), null, () => STEEL);
      fb.geo(new THREE.CylinderGeometry(0.028, 0.02, 0.05, 8).translate(0, -0.52, 0.05), null, () => SCAN);
    }
    const fa = mk(fb.build()); el.add(fa);
    return { sh, el };
  };
  const leg = (sx) => {
    const hip = new THREE.Group(); hip.position.set(sx * 0.12, 0.0, 0); body.add(hip);
    const th = mk(limb(0.42, 0.095, 0.08, (t) => (t > 0.9 ? DARK : SUIT))); hip.add(th);
    const kn = new THREE.Group(); kn.position.y = -0.42; hip.add(kn);
    const sb = new Builder();
    sb.geo(limb(0.4, 0.08, 0.065, (t) => (t > 0.85 ? DARK : SUIT)), null, (x, y) => (y < -0.33 ? DARK : SUIT));
    // boot, toes pointed down the line of the leg
    sb.blob(0, -0.47, 0.03, 0.075, 1, null, () => DARK, 0.95, 1.5, 0.75);
    // fin blade continuing the leg, with a dark tip
    const fin = new Builder();
    fin.fin([[0, -0.5, 0.05], [-0.1, -0.54, 0.04], [-0.17, -0.98, -0.02], [0.17, -0.98, -0.02], [0.1, -0.54, 0.04]], (p) => (p[1] < -0.86 ? DARK : FIN), () => 1, [0, 0, 1]);
    sb.geo(fin.build(), null, (x, y, z) => (y < -0.86 ? DARK : FIN), () => 1);
    const sh = mk(sb.build()); kn.add(sh);
    return { hip, kn };
  };
  const armL = arm(-1), armR = arm(1), legL = leg(-1), legR = leg(1);
  root.userData = { lean, body, armL, armR, legL, legR, matBody, matLimb };
  return root;
}

// Pose from the player's state. t is game time.
export function poseDiver(root, p, t, dt) {
  const u = root.userData;
  const swim = Math.min(1, p.speed / 4.5);
  root.position.set(p.x, p.y, p.z);
  root.rotation.set(0, p.bodyYaw + Math.PI, 0, 'YXZ');
  // lean: upright when treading water, flat when swimming, plus dive pitch
  const lean = 0.3 + swim * 1.2 - p.bodyPitch * (0.4 + swim * 0.6);
  u.lean.rotation.set(lean, 0, p.roll * swim * 0.8 + Math.sin(t * 0.7) * 0.04, 'XYZ');
  u.lean.position.y = Math.sin(t * 1.3) * 0.04 * (1 - swim);
  const k = p.kick;
  const amp = 0.14 + swim * 0.16;
  // flutter kick: thighs opposite, shins lag behind
  // the legs ride a little below the body line so the fins never rise over the back
  u.legL.hip.rotation.x = Math.sin(k) * amp - 0.16 * swim;
  u.legR.hip.rotation.x = Math.sin(k + Math.PI) * amp - 0.16 * swim;
  // knees bend a little, the shin trailing the thigh's stroke
  u.legL.kn.rotation.x = 0.08 + Math.max(0, Math.sin(k - 0.9)) * amp * 0.7;
  u.legR.kn.rotation.x = 0.08 + Math.max(0, Math.sin(k + Math.PI - 0.9)) * amp * 0.7;
  u.legL.hip.rotation.z = -0.06; u.legR.hip.rotation.z = 0.06;
  // arms: sculling when slow, tucked back when fast
  const scull = Math.sin(t * 2.2) * 0.35 * (1 - swim);
  const tuck = swim;
  // swimming, the arms lie back along the sides like a real diver's
  const ax = -0.3 * (1 - tuck) + 0.2 * tuck, az = 0.28 - tuck * 0.14, ae = -0.45 * (1 - tuck) - 0.12 * tuck;
  u.armL.sh.rotation.set(ax + scull * 0.4 - p.reachT * 1.9, 0, -az + scull * 0.3, 'XYZ');
  u.armL.el.rotation.set(ae - p.reachT * 0.2, 0, 0);
  const scan = p.scanArm;
  u.armR.sh.rotation.set((ax - scull * 0.4) * (1 - scan) + scan * -1.55, 0, (az - scull * 0.3) * (1 - scan) + scan * 0.1, 'XYZ');
  u.armR.el.rotation.set(ae * (1 - scan) - scan * 0.1, 0, 0);
  // hurt jolt
  if (p.hurtT > 0) { root.position.x += (Math.random() - 0.5) * p.hurtT * 0.1; root.position.y += (Math.random() - 0.5) * p.hurtT * 0.1; }
  u.matBody.uniforms.uGlowK.value = p.lampOn ? 1.2 : 0.15;
}

// World position of the scanner tip and the head lamp (for beams).
const tmp = new THREE.Vector3();
export function scannerTip(root, out) {
  const u = root.userData;
  out.set(0, -0.54, 0.05);
  u.armR.el.localToWorld(out);
  return out;
}
export function lampPoint(root, out) {
  const u = root.userData;
  out.set(0, 1.25 - 0.35, 0.16);
  u.lean.localToWorld(out);
  return out;
}
