// Draws every machine part (attached or torn off) with one instanced mesh per part model.
// Per instance params: x hit flash, y glow (telegraphs and eyes), z heat, w damage.

import * as THREE from 'three';
import { buildModels } from './models.js';
import { MESH_NAMES, TYPES } from '../sim/enemies.js';
import { U } from './shaderlib.js';
import { KitBuilder } from './kit.js';

const CAP = { shell: 60, cshell: 16, mag: 6, tickLegA: 110, tickLegB: 110, hornetArm: 60, hornetRotor: 60, welderLegA: 30, welderLegB: 30, welderArm: 30, smelterLegA: 24, smelterLegB: 24, lancerLegA: 24, lancerLegB: 24, welderFoot: 30, smelterFoot: 24, lancerFoot: 24, heartShell: 6, heartVent: 6, heartCable: 3, heartStream: 2, socket: 48 };

// The boss's pour: a rope of liquid metal. Finely divided so it can neck and wobble, its surface streams down,
// white hot in the core and cooling to red at the skin where it faces away from the eye.
function streamGeo() {
  const g = new THREE.CylinderGeometry(0.3, 0.22, 1, 20, 48, true);
  g.translate(0, -0.5, 0);
  return g;
}
function streamMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: U.uTime, tNoise3: U.tNoise3 },
    vertexShader: /* glsl */`
      uniform float uTime; uniform highp sampler3D tNoise3;
      varying vec3 vN, vV, vP; varying float vY, vA;
      void main() {
        vec3 p = position;
        float a = atan(p.z, p.x);
        vec4 w0 = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vec4 w1 = modelMatrix * instanceMatrix * vec4(0.0, -1.0, 0.0, 1.0);
        float len = length(w1.xyz - w0.xyz);
        float y = -p.y * len;
        float n = texture(tNoise3, vec3(y * 0.35 - uTime * 2.2, a * 0.16, uTime * 0.3)).r;
        float neck = 1.0 + (n - 0.5) * 0.9 + 0.12 * sin(y * 3.1 - uTime * 14.0);
        p.xz *= neck;
        vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
        vP = wp.xyz; vY = y; vA = a;
        vN = normalize(mat3(modelMatrix * instanceMatrix) * vec3(position.x, 0.0, position.z));
        vV = cameraPosition - wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime; uniform highp sampler3D tNoise3;
      varying vec3 vN, vV, vP; varying float vY, vA;
      void main() {
        float f = abs(dot(normalize(vN), normalize(vV)));
        float n = texture(tNoise3, vec3(vA * 0.3, vY * 0.5 - uTime * 3.0, 0.2)).r;
        float n2 = texture(tNoise3, vec3(vA * 0.8, vY * 1.4 - uTime * 4.5, 0.6)).r;
        float t = clamp(f * 0.9 + (n - 0.5) * 0.5 + (n2 - 0.5) * 0.3, 0.0, 1.0);
        // molten iron: deep orange at the grazing edges, yellow where it is thickest, never white; darker cooling skin
        // tears off in long ribbons that slide down with the flow
        vec3 c = mix(vec3(0.75, 0.07, 0.0), vec3(1.0, 0.3, 0.02), smoothstep(0.1, 0.5, t));
        c = mix(c, vec3(1.0, 0.55, 0.12), smoothstep(0.55, 0.95, t));
        float sk = texture(tNoise3, vec3(vA * 0.9 + 0.4, vY * 0.22 - uTime * 2.6, 1.3)).r;
        float skin = smoothstep(0.58, 0.72, sk) * (1.0 - smoothstep(0.75, 1.0, t) * 0.6);
        float I = (1.6 + pow(t, 2.5) * 9.0) * mix(1.0, 0.22, skin);
        c = mix(c, vec3(0.9, 0.16, 0.02), skin * 0.6);
        gl_FragColor = vec4(c * I, 1.0);
      }`,
  });
}

// stencilled serials and printed labels: on which face of which part (part space: centre, outward normal, the
// label's right, size; a label also names its atlas cell), and which kind
const SERIALS = {
  welderTorso: { kind: 'welder', at: [[[0, 0.093, 0.2887], [0, 0.199, 0.98], [1, 0, 0], 0.19, 0.0475], [[0, -0.155, -0.388], [0, 0, -1], [-1, 0, 0], 0.17, 0.0425],
    [[0.284, 0.05, 0.06], [0.979, -0.203, 0], [0, 0, -1], 0.14, 0.035, 24], [[-0.284, 0.05, 0.06], [-0.979, -0.203, 0], [0, 0, 1], 0.14, 0.035, 25]] },
  smelterHull: { kind: 'smelter', at: [[[0.67, 0.052, 0], [0.991, 0.1356, 0], [0, 0, -1], 0.36, 0.09], [[-0.67, 0.052, 0], [-0.991, 0.1356, 0], [0, 0, 1], 0.36, 0.09]] },
  smelterPlate: { kind: 'smelter', at: [[[0, 0.2201, 0.0237], [0, 0.0696, 0.9976], [1, 0, 0], 0.24, 0.06, 27, 1, 1.1], [[0, -0.2999, 0.06], [0, 0.0696, 0.9976], [1, 0, 0], 0.36, 0.09, 30, 1, 1.1]] },
  lancerBody: { kind: 'lancer', at: [[[0.2438, 0.035, 0.1408], [0.866, 0, 0.5], [0.5, 0, -0.866], 0.17, 0.0425], [[-0.2438, 0.0, 0.1408], [-0.866, 0, 0.5], [0.5, 0, 0.866], 0.17, 0.0425, 24]] },
};

// a planar projection per face (centre c lies on the face's plane): every vertex takes the u, v of the decal it
// faces best, and those on the plane facing its way get the cell (+ 1)
function addSerials(models, atlas) {
  for (const name in SERIALS) {
    const geo = models[name];
    if (!geo) continue;
    const S = SERIALS[name], base = atlas.serial.kinds[S.kind] * 4 + 1;
    const P = geo.attributes.position, N = geo.attributes.normal;
    const out = new Float32Array(P.count * 3), best = new Float32Array(P.count).fill(1e9);
    for (const [c, n, r, w, h, cell, tight, bend] of S.at) {
      const ux = n[1] * r[2] - n[2] * r[1], uy = n[2] * r[0] - n[0] * r[2], uz = n[0] * r[1] - n[1] * r[0];
      // (a label printed on a thin plaque takes only the plaque's face)
      const mu = tight ? 0.03 : 0.12 / w, mv = tight ? 0.03 : 0.12 / h, d0 = tight ? -0.002 : -0.02, d1 = tight ? 0.006 : 0.03;
      for (let i = 0; i < P.count; i++) {
        const nx = N.getX(i), ny = N.getY(i), nz = N.getZ(i), nl = Math.hypot(nx, ny, nz) || 1;
        const dn = (nx * n[0] + ny * n[1] + nz * n[2]) / nl;
        if (dn <= 0.6) continue;
        const dx = P.getX(i) - c[0], dy = P.getY(i) - c[1], dz = P.getZ(i) - c[2];
        const lx = dx * r[0] + dy * r[1] + dz * r[2];
        // (a plaque bent round a curved plate: its face falls back by lx^2 / 2R off centre)
        const d = dx * n[0] + dy * n[1] + dz * n[2] + (bend ? lx * lx / (2 * bend) : 0);
        const u = lx / w + 0.5, v = (dx * ux + dy * uy + dz * uz) / h + 0.5;
        // (every vertex near a label gets its coordinates so a flagged triangle never stretches toward 0, 0; only
        // those on the label's face are flagged; a vertex near two labels takes the one it is deeper inside)
        const score = Math.max(Math.abs(u - 0.5) * w, Math.abs(v - 0.5) * h);
        if (score >= best[i] || score > 0.4 || Math.abs(d) > 0.1) continue;
        best[i] = score;
        out[i * 3] = u; out[i * 3 + 1] = v;
        const on = d > d0 && d < d1 && u > -mu && u < 1 + mu && v > -mv && v < 1 + mv;
        out[i * 3 + 2] = on ? (cell ? 100 + cell : base) : 0;
      }
    }
    geo.setAttribute('aDecal', new THREE.BufferAttribute(out, 3));
  }
}

// a torn mount, +y out of the body, unit radius: a ragged collar of blackened steel whose cut lip still glows
// (molten glow, lit by the instance's glow), cut cables splaying out with copper ends, a snapped hydraulic ram
// and its hose, and a few petals of painted plate peeled back round the lip
// Four kinds, so no two breaks look alike: 0 a ragged collar with cut cables and a snapped ram, 1 a sheared bolted flange
// with snapped studs round a cut splined shaft, 2 a ripped harness (a short collar spilling a bundle of cables and a
// split hose), 3 a burst bearing: a cracked housing round the exposed ball, the weld seam still glowing.
function socketGeo(v = 0) {
  if (v === 1) return socketFlange();
  if (v === 2) return socketHarness();
  if (v === 3) return socketBearing();
  const kb = new KitBuilder();
  const tear = (a) => 0.16 * Math.sin(a * 5 + 0.7) + 0.09 * Math.sin(a * 11 + 2.1) + 0.06 * Math.abs(Math.sin(a * 23));
  const tube = (r0, r1, inward) => {
    const g = new THREE.CylinderGeometry(r1, r0, 0.8, 18, 3, true);
    const P = g.attributes.position;
    for (let i = 0; i < P.count; i++) {
      const y = P.getY(i), a = Math.atan2(P.getZ(i), P.getX(i));
      if (y > 0.39) P.setY(i, 0.22 + tear(a) * 1.4);
      else if (y > 0.1) P.setY(i, y - 0.05 + tear(a) * 0.5);
    }
    g.computeVertexNormals();
    if (inward) {
      const I = g.index;
      for (let i = 0; i < I.count; i += 3) { const t = I.getX(i); I.setX(i, I.getX(i + 2)); I.setX(i + 2, t); }
      const N = g.attributes.normal;
      for (let i = 0; i < N.count; i++) N.setXYZ(i, -N.getX(i), -N.getY(i), -N.getZ(i));
    }
    return g;
  };
  kb.add(tube(1.0, 0.96, false), 2, {}, { cyl: true, ao: 0.8 });
  kb.add(tube(0.9, 0.86, true), 2, {}, { cyl: true, ao: 0.45 });
  // the cut through the wall along the torn lip is what still glows
  const lipG = new THREE.RingGeometry(0.86, 1.0, 36, 1);
  lipG.rotateX(-Math.PI / 2);
  const LP = lipG.attributes.position;
  for (let i = 0; i < LP.count; i++) { const a = Math.atan2(LP.getZ(i), LP.getX(i)); LP.setY(i, 0.22 + tear(a) * 1.4 + 0.005); }
  lipG.computeVertexNormals();
  kb.add(lipG, 7, {}, { ao: 1 });
  // the hole is dark: only the cut glows
  const floor = new THREE.CircleGeometry(0.88, 14); floor.rotateX(-Math.PI / 2);
  kb.add(floor, 4, { p: [0, -0.3, 0] }, { ao: 0.2 });
  // cut cables (two bends each) with bare copper ends
  const cab = [[0.45, 0.2, 0.9, 1.0], [-0.5, 0.35, 0.75, 2.5], [0.1, -0.55, 1.05, 4.1], [-0.3, -0.3, 0.6, 5.3]];
  for (const [x, z, len, a] of cab) {
    const r = 0.1;
    const g1 = new THREE.CylinderGeometry(r, r, len * 0.6, 7); g1.translate(0, len * 0.3, 0);
    const g2 = new THREE.CylinderGeometry(r, r, len * 0.5, 7); g2.translate(0, len * 0.25, 0);
    const tip = new THREE.CylinderGeometry(r * 0.6, r * 0.7, 0.16, 6); tip.translate(0, len * 0.5 + 0.06, 0);
    const lean = 0.35 + 0.25 * Math.sin(a * 3), droop = 1.1 + 0.4 * Math.cos(a * 2);
    const M1 = new THREE.Matrix4().makeRotationY(a).multiply(new THREE.Matrix4().makeRotationZ(-lean));
    M1.setPosition(x, -0.1, z);
    const tipPos = new THREE.Vector3(0, len * 0.6, 0).applyMatrix4(M1);
    const M2 = new THREE.Matrix4().makeRotationY(a).multiply(new THREE.Matrix4().makeRotationZ(-droop));
    M2.setPosition(tipPos.x, tipPos.y, tipPos.z);
    kb.add(g1, 4, { m: M1 }, { cyl: true });
    kb.add(g2, 4, { m: M2 }, { cyl: true });
    kb.add(tip, 5, { m: M2 }, { cyl: true });
  }
  // the snapped hydraulic ram: chrome rod out of a broken barrel, a hose looping off it
  const M = new THREE.Matrix4().makeRotationZ(0.42); M.setPosition(-0.15, 0.0, -0.2);
  const barrel = new THREE.CylinderGeometry(0.24, 0.24, 0.7, 12, 1, false); barrel.translate(0, 0.2, 0);
  const rod = new THREE.CylinderGeometry(0.11, 0.11, 0.9, 10); rod.translate(0, 0.95, 0);
  const lip = new THREE.CylinderGeometry(0.27, 0.27, 0.08, 12); lip.translate(0, 0.55, 0);
  kb.add(barrel, 2, { m: M }, { cyl: true, ao: 0.9 });
  kb.add(lip, 1, { m: M }, { cyl: true });
  kb.add(rod, 1, { m: M }, { cyl: true });
  const hose = new THREE.TorusGeometry(0.32, 0.06, 6, 12, Math.PI * 1.1);
  kb.add(hose, 4, { p: [-0.45, 0.35, -0.25], r: [0.3, 1.2, 0.6] }, { cyl: true });
  // petals of painted skin peeled back round the lip
  for (let k = 0; k < 4; k++) {
    const a = k * 1.7 + 0.4;
    const petal = new THREE.BoxGeometry(0.5, 0.05, 0.42); petal.translate(0.22, 0, 0);
    const Mp = new THREE.Matrix4().makeRotationY(a).multiply(new THREE.Matrix4().makeRotationZ(0.5 + 0.35 * Math.sin(k * 2.3)));
    Mp.setPosition(Math.cos(a) * 0.95, 0.12 + tear(-a) * 1.2, -Math.sin(a) * 0.95);
    kb.add(petal, 0, { m: Mp }, { edge: 0.6 });
  }
  return kb.build();
}

function cable(kb, x, z, len, a, r, lean, droop, tipKid = 5) {
  // a cut cable out of the mount: two bends, a bare end
  const g1 = new THREE.CylinderGeometry(r, r, len * 0.6, 7); g1.translate(0, len * 0.3, 0);
  const g2 = new THREE.CylinderGeometry(r, r, len * 0.5, 7); g2.translate(0, len * 0.25, 0);
  const tip = new THREE.CylinderGeometry(r * 0.6, r * 0.7, 0.16, 6); tip.translate(0, len * 0.5 + 0.06, 0);
  const M1 = new THREE.Matrix4().makeRotationY(a).multiply(new THREE.Matrix4().makeRotationZ(-lean));
  M1.setPosition(x, -0.1, z);
  const tp = new THREE.Vector3(0, len * 0.6, 0).applyMatrix4(M1);
  const M2 = new THREE.Matrix4().makeRotationY(a).multiply(new THREE.Matrix4().makeRotationZ(-droop));
  M2.setPosition(tp.x, tp.y, tp.z);
  kb.add(g1, 4, { m: M1 }, { cyl: true });
  kb.add(g2, 4, { m: M2 }, { cyl: true });
  kb.add(tip, tipKid, { m: M2 }, { cyl: true });
}

function socketFlange() {
  const kb = new KitBuilder();
  // the flange plate, a third of it torn off along a ragged line, bent up where it tore
  const fl = new THREE.CylinderGeometry(1.0, 1.0, 0.16, 28, 1, false, 0.6, Math.PI * 1.45);
  kb.add(fl, 2, { p: [0, 0.0, 0] }, { cyl: true, ao: 0.85 });
  const bent = new THREE.BoxGeometry(0.42, 0.12, 0.5); bent.translate(0.2, 0, 0);
  const Mb = new THREE.Matrix4().makeRotationY(0.25).multiply(new THREE.Matrix4().makeRotationZ(0.75)); Mb.setPosition(0.62, 0.05, 0.42);
  kb.add(bent, 2, { m: Mb }, { edge: 0.7 });
  // snapped studs and two nuts still on
  for (let k = 0; k < 10; k++) {
    const a = k / 10 * Math.PI * 2;
    if (a > 0.0 && a < 0.6) continue;
    const st = new THREE.CylinderGeometry(0.06, 0.06, 0.12 + (k % 3) * 0.08, 6); st.translate(0, 0.1 + (k % 3) * 0.04, 0);
    kb.add(st, 1, { p: [Math.cos(a) * 0.8, 0.0, Math.sin(a) * 0.8] }, { cyl: true });
    if (k % 4 === 1) kb.add(new THREE.CylinderGeometry(0.11, 0.11, 0.09, 6), 2, { p: [Math.cos(a) * 0.8, 0.13, Math.sin(a) * 0.8] }, { cyl: true });
  }
  // the splined shaft, sheared at an angle; the cut face glows
  const sh = new THREE.CylinderGeometry(0.36, 0.36, 0.7, 16, 1); sh.translate(0, 0.3, 0);
  const SP = sh.attributes.position;
  for (let i = 0; i < SP.count; i++) { if (SP.getY(i) > 0.5) SP.setY(i, 0.55 + SP.getX(i) * 0.35); const a = Math.atan2(SP.getZ(i), SP.getX(i)); const r = 0.36 + 0.03 * Math.sign(Math.sin(a * 8)); const l = Math.hypot(SP.getX(i), SP.getZ(i)) || 1; SP.setX(i, SP.getX(i) / l * r); SP.setZ(i, SP.getZ(i) / l * r); }
  sh.computeVertexNormals();
  kb.add(sh, 1, {}, { cyl: true });
  const cut = new THREE.CircleGeometry(0.37, 16); cut.rotateX(-Math.PI / 2);
  const CP = cut.attributes.position; for (let i = 0; i < CP.count; i++) CP.setY(i, 0.555 + CP.getX(i) * 0.35);
  cut.computeVertexNormals();
  kb.add(cut, 7, {}, { ao: 1 });
  cable(kb, -0.55, -0.35, 0.8, 3.6, 0.09, 0.5, 1.3);
  cable(kb, -0.3, 0.6, 0.6, 2.2, 0.08, 0.3, 1.0);
  return kb.build();
}

function socketHarness() {
  const kb = new KitBuilder();
  // a short collar, its rim chewed
  const col = new THREE.CylinderGeometry(0.92, 1.0, 0.36, 22, 2, true); col.translate(0, 0.02, 0);
  const P = col.attributes.position;
  for (let i = 0; i < P.count; i++) { if (P.getY(i) > 0.1) { const a = Math.atan2(P.getZ(i), P.getX(i)); P.setY(i, 0.12 + 0.12 * Math.abs(Math.sin(a * 6 + 1.3)) + 0.05 * Math.sin(a * 17)); } }
  col.computeVertexNormals();
  kb.add(col, 2, {}, { cyl: true, ao: 0.8 });
  const rim = new THREE.TorusGeometry(0.95, 0.04, 5, 24); rim.rotateX(Math.PI / 2); rim.translate(0, 0.2, 0);
  kb.add(rim, 7, {}, { ao: 1 });
  const floor = new THREE.CircleGeometry(0.9, 12); floor.rotateX(-Math.PI / 2);
  kb.add(floor, 4, { p: [0, -0.1, 0] }, { ao: 0.2 });
  // the harness: a spill of thin cables, some sleeved red and yellow, all cut
  const n = 9;
  for (let k = 0; k < n; k++) {
    const a = k / n * Math.PI * 2 + 0.3;
    cable(kb, Math.cos(a) * 0.35, Math.sin(a) * 0.35, 0.7 + 0.5 * ((k * 7) % 5) / 5, a + 1.6, 0.05 + (k % 3) * 0.015, 0.2 + 0.3 * ((k * 3) % 4) / 4, 0.9 + 0.6 * ((k * 5) % 3) / 3);
  }
  // a split hose bent over the rim, and a clamp band left on it
  const hose = new THREE.TorusGeometry(0.42, 0.11, 8, 14, Math.PI * 0.9);
  kb.add(hose, 4, { p: [0.35, 0.25, 0.1], r: [0.2, 0.9, 1.4] }, { cyl: true });
  const band = new THREE.TorusGeometry(0.13, 0.03, 5, 12);
  kb.add(band, 1, { p: [0.62, 0.55, -0.05], r: [1.2, 0.3, 0.2] }, { cyl: true });
  return kb.build();
}

function socketBearing() {
  const kb = new KitBuilder();
  // the bearing housing, cracked open on one side, its outer race showing
  const hs = new THREE.TorusGeometry(0.78, 0.24, 8, 24, Math.PI * 1.6); hs.rotateX(Math.PI / 2); hs.rotateY(0.9);
  kb.add(hs, 2, { p: [0, 0.05, 0] }, { cyl: true, ao: 0.8 });
  const race = new THREE.TorusGeometry(0.6, 0.07, 6, 28); race.rotateX(Math.PI / 2);
  kb.add(race, 1, { p: [0, 0.18, 0] }, { cyl: true });
  // the exposed ball of the joint, a weld seam round it still glowing
  const ball = new THREE.SphereGeometry(0.52, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.62);
  kb.add(ball, 1, { p: [0.05, 0.05, 0] }, { ao: 0.9 });
  const seam = new THREE.TorusGeometry(0.5, 0.035, 5, 28); seam.rotateX(Math.PI / 2);
  kb.add(seam, 7, { p: [0.05, 0.22, 0] }, { ao: 1 });
  // the ball's stub, snapped
  const stub = new THREE.CylinderGeometry(0.2, 0.24, 0.5, 10); stub.translate(0, 0.25, 0);
  kb.add(stub, 2, { p: [0.12, 0.4, 0.05], r: [0.25, 0, -0.35] }, { cyl: true });
  const stc = new THREE.CircleGeometry(0.2, 10); stc.rotateX(-Math.PI / 2); stc.translate(0, 0.5, 0);
  kb.add(stc, 7, { p: [0.12, 0.4, 0.05], r: [0.25, 0, -0.35] }, { ao: 1 });
  // two buckled cover plates and their bolts
  for (const [a, tilt] of [[0.6, 0.9], [3.6, 0.6]]) {
    const pl = new THREE.BoxGeometry(0.5, 0.06, 0.4); pl.translate(0.25, 0, 0);
    const Mp = new THREE.Matrix4().makeRotationY(a).multiply(new THREE.Matrix4().makeRotationZ(tilt)); Mp.setPosition(Math.cos(a) * 0.85, 0.1, -Math.sin(a) * 0.85);
    kb.add(pl, 0, { m: Mp }, { edge: 0.6 });
  }
  cable(kb, -0.6, 0.3, 0.7, 2.8, 0.08, 0.6, 1.2);
  return kb.build();
}

// where a broken group leaves a torn mount: body space position, direction out of the body, scale (x, y, z)
const SOCKETS = {
  welder: { torch: [[-0.47, 0.74, 0.02], [-1, 0.1, 0], [0.1, 0.09, 0.1]], claw: [[0.47, 0.74, 0.02], [1, 0.1, 0], [0.1, 0.09, 0.1]] },
  hornet: { gun: [[0, -0.33, 0.18], [0, -1, 0.15], [0.09, 0.09, 0.09]] },
  smelter: { plate0: [[0.5, 0.05, 1.0], [0.3, 0, 1], [0.26, 0.14, 0.26]], plate1: [[-0.5, 0.05, 1.0], [-0.3, 0, 1], [0.26, 0.14, 0.26]],
    crucible: [[0, 0.55, -0.35], [0, 1, 0], [0.32, 0.12, 0.32]] },
};
// weight shift: roll and pitch per stepping leg, idle sway (radians)
const SWAY = { welder: [0.045, 0.02, 0.008], smelter: [0.022, 0.018, 0.006], lancer: [0.03, 0.02, 0.007] };
// legs: scale, and how far out of the hip the stump shows
const LEG_SOCKET = { tick: [0.08, 0.14], welder: [0.11, 0.12], smelter: [0.16, 0.3], lancer: [0.12, 0.1] };
for (let i = 0; i < 4; i++) {
  const sx = i % 2 ? -1 : 1, sz = i < 2 ? 1 : -1;
  (SOCKETS.hornet['rot' + i] = [[0.42 * sx, 0.1, 0.34 * sz], [0.8 * sx, 0.1, 0.6 * sz], [0.08, 0.08, 0.08]]);
}

export class Machines {
  constructor(view, kitMat) {
    this.view = view; this.kitMat = kitMat;
    this.meshes = {}; this.counts = {};
    this.m = new THREE.Matrix4(); this.p = new THREE.Vector3(); this.q = new THREE.Quaternion(); this.s = new THREE.Vector3();
  }

  build(atlas) {
    const models = buildModels(this.view.ultra);
    this.models = models;
    if (atlas) addSerials(models, atlas);
    for (let v = 0; v < 4; v++) models['socket' + v] = socketGeo(v);
    this.sockets = []; this.sockPool = []; this.broke = new WeakMap();
    const names = [...MESH_NAMES, 'pickCool', 'pickAmmo', 'shell', 'cshell', 'mag', 'socket0', 'socket1', 'socket2', 'socket3', ...Object.keys(models).filter((k) => /Foot$/.test(k))];
    for (const name of names) {
      const geo = models[name];
      if (!geo) { console.warn('missing model', name); continue; }
      const cap = CAP[name] || 40;
      const im = name === 'heartStream' ? new THREE.InstancedMesh(streamGeo(), streamMaterial(), cap) : new THREE.InstancedMesh(geo, this.kitMat, cap);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      const params = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
      params.setUsage(THREE.DynamicDrawUsage);
      im.geometry.setAttribute('iParams', params);
      im.frustumCulled = false; im.count = 0; im.name = name;
      im.userData.params = params; im.userData.cap = cap;
      this.meshes[name] = im;
      this.view.scene.add(im);
    }
    // blob shadows under machines
    const sg = new THREE.PlaneGeometry(1, 1); sg.rotateX(-Math.PI / 2);
    const sm = new THREE.ShaderMaterial({
      vertexShader: /* glsl */`
        attribute float aShade; varying vec2 vUv; varying float vS;
        void main() { vUv = uv; vS = aShade; gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */`
        varying vec2 vUv; varying float vS;
        void main() { float d = length(vUv - 0.5) * 2.0; float a = smoothstep(1.0, 0.2, d) * vS; gl_FragColor = vec4(0.0, 0.0, 0.0, a * 0.65); }`,
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    this.shadows = new THREE.InstancedMesh(sg, sm, 80);
    this.shadowShade = new THREE.InstancedBufferAttribute(new Float32Array(80), 1);
    sg.setAttribute('aShade', this.shadowShade);
    this.shadows.frustumCulled = false; this.shadows.count = 0; this.shadows.renderOrder = 2;
    this.view.scene.add(this.shadows);
  }

  begin() { for (const k in this.meshes) this.counts[k] = 0; this.nShadow = 0; }

  push(name, px, py, pz, qx, qy, qz, qw, sx, sy, sz, f, g, h, d) {
    const im = this.meshes[name];
    if (!im) return;
    const i = this.counts[name];
    if (i >= im.userData.cap) return;
    this.counts[name] = i + 1;
    this.p.set(px, py, pz); this.q.set(qx, qy, qz, qw); this.s.set(sx, sy, sz);
    this.m.compose(this.p, this.q, this.s);
    im.setMatrixAt(i, this.m);
    const a = im.userData.params.array, o = i * 4;
    a[o] = f; a[o + 1] = g; a[o + 2] = h; a[o + 3] = d;
  }

  shadow(x, y, z, r, shade) {
    if (this.nShadow >= 80) return;
    const i = this.nShadow++;
    this.p.set(x, y + 0.03, z); this.q.identity(); this.s.set(r * 2, 1, r * 2);
    this.m.compose(this.p, this.q, this.s);
    this.shadows.setMatrixAt(i, this.m);
    this.shadowShade.array[i] = shade;
  }

  // write all live machines
  draw(game, time) {
    const world = game.world;
    const Q = this._dq || (this._dq = new THREE.Quaternion()), QB = this._qb || (this._qb = new THREE.Quaternion());
    const QP = this._qp || (this._qp = new THREE.Quaternion()), E = this._de || (this._de = new THREE.Euler());
    const PV = this._pv || (this._pv = new THREE.Vector3());
    for (const e of game.enemies.list) {
      const T = e.T;
      const dmg = 1 - Math.max(0, e.hp) / e.maxHp;
      const glow = e.glow || 0;
      // mass (drawn only, the hit shapes stay put): the body never stands quite still, and its weight rolls off a
      // stepping leg onto the planted ones, about the root
      const SW = T.legs && !T.boss && SWAY[e.typeName];
      if (SW) {
        let roll = Math.sin(time * 1.3 + e.id * 1.7) * SW[2], pitch = Math.sin(time * 0.9 + e.id * 2.3) * SW[2] * 0.8;
        const L = T.legs;
        for (let li = 0; li < L.n; li++) {
          const lg = e.legs[li];
          if (!lg || !lg.alive || lg.s < 0) continue;
          const k = Math.sin(Math.min(1, lg.s) * Math.PI);
          roll += Math.sign(L.hips[li][0]) * k * SW[0];
          pitch -= Math.sign(L.hips[li][2]) * k * SW[1];
        }
        QB.set(e.pq[0], e.pq[1], e.pq[2], e.pq[3]);
        Q.setFromEuler(E.set(pitch, 0, roll, 'XYZ'));
        // body space to world: QB * dq * QB^-1
        Q.premultiply(QB).multiply(QP.copy(QB).invert());
        PV.set(e.pp[0], e.pp[1], e.pp[2]);
      }
      for (let i = 0; i < e.n; i++) {
        if (!e.attached[i]) continue;
        const pd = T.parts[i];
        const o3 = i * 3, o4 = i * 4;
        let sx = e.pscl[o3], sy = e.pscl[o3 + 1], sz = e.pscl[o3 + 2];
        if (sy <= 0.0011 && T.boss && pd.mesh === 'heartStream') continue;
        let g = glow;
        if (T.boss) g = pd.group.startsWith('vent') ? 0.6 + 0.4 * Math.sin(time * 6 + i) : e.shielded ? 0.3 : 0.9 + 0.1 * Math.sin(time * 12);
        const heat = T.boss && pd.mesh === 'heartCore' ? 1 : 0;
        // (w: the machine's serial variant in the whole part, its damage in the fraction)
        const w = (e.id % 4) + dmg * 0.8;
        let px = e.pp[o3], py = e.pp[o3 + 1], pz = e.pp[o3 + 2], qx = e.pq[o4], qy = e.pq[o4 + 1], qz = e.pq[o4 + 2], qw = e.pq[o4 + 3];
        if (SW && pd.leg === undefined) {
          this.p.set(px - PV.x, py - PV.y, pz - PV.z).applyQuaternion(Q);
          px = PV.x + this.p.x; py = PV.y + this.p.y; pz = PV.z + this.p.z;
          this.q.set(qx, qy, qz, qw).premultiply(Q);
          qx = this.q.x; qy = this.q.y; qz = this.q.z; qw = this.q.w;
        }
        this.push(pd.mesh, px, py, pz, qx, qy, qz, qw, sx, sy, sz, e.flash[i], g, heat, w);
        if (pd.leg !== undefined && pd.seg === 1 && !T.boss) {
          // a flat foot where the leg meets the ground, turned with the body (radial legs point out), its toe
          // dipping as it lifts
          const name = pd.mesh.slice(0, -4) + 'Foot';
          if (!this.meshes[name]) continue;
          const lg = e.legs[pd.leg], L = T.legs, h = L.hips[pd.leg];
          const yaw = e.yaw + (L.radial ? Math.atan2(h[0], h[2]) : 0);
          const lift = lg && lg.s >= 0 ? Math.sin(Math.min(1, lg.s) * Math.PI) : 0;
          QP.setFromEuler(E.set(lift * 0.35, yaw, 0, 'YXZ'));
          this.push(name, e.pb[o3], e.pb[o3 + 1], e.pb[o3 + 2], QP.x, QP.y, QP.z, QP.w, 1, 1, 1, e.flash[i], g, 0, w);
        }
      }
      if (!T.boss) {
        const gy = world.groundAt(e.x, e.z, e.y + 0.3);
        const hgt = Math.max(0, e.y - gy);
        const shade = T.flyer ? Math.max(0, 1 - hgt / 9) * 0.8 : 1;
        if (shade > 0.02) this.shadow(e.x, gy, e.z, e.r * (T.flyer ? 1.2 : 1.5) + hgt * 0.05, shade);
      }
    }
    this.collectSockets(game);
    this.drawSockets(time);
    // pickups: bob and spin
    for (const p of game.pickups.pool) {
      if (!p.on) continue;
      const a = time * 2.5 + p.id;
      const bob = Math.sin(time * 3 + p.id) * 0.08;
      this.q.setFromAxisAngle(this.p.set(0, 1, 0), a);
      const qx = this.q.x, qy = this.q.y, qz = this.q.z, qw = this.q.w;
      const blink = p.t > 17 ? (Math.sin(p.t * 20) > 0 ? 1 : 0) : 1;
      if (!blink) continue;
      this.push(p.kind === 'cool' ? 'pickCool' : 'pickAmmo', p.x, p.y + bob, p.z, qx, qy, qz, qw, 1.3, 1.3, 1.3, 0, 1.2, 0, 0);
    }
  }

  // torn mounts where a group broke off, gathered every sim tick (the smoke and sparks need them while a scene is
  // staged without frames): position, out direction, the mount's rotation and scale, its age in game time
  collectSockets(game) {
    const time = game.time;
    const list = this.sockets;
    list.length = 0;
    const V = this._sv || (this._sv = new THREE.Vector3()), Y = this._sy || (this._sy = new THREE.Vector3(0, 1, 0)), W = this._sw || (this._sw = new THREE.Vector3());
    const Q = this._sq || (this._sq = new THREE.Quaternion());
    for (const e of game.enemies.list) {
      const T = e.T;
      if (T.boss || !e.alive || list.length >= 48) continue;
      Q.set(e.pq[0], e.pq[1], e.pq[2], e.pq[3]);
      const put = (gr, at, dir, scl) => {
        if (list.length >= 48) return;
        let t0 = this.broke.get(gr);
        if (t0 === undefined) { t0 = time; this.broke.set(gr, t0); }
        V.set(at[0], at[1], at[2]).applyQuaternion(Q);
        W.set(dir[0], dir[1], dir[2]).normalize();
        const k = this.sockPool[list.length] || (this.sockPool[list.length] = { q: new THREE.Quaternion() });
        k.q.setFromUnitVectors(Y, W).premultiply(Q);
        W.applyQuaternion(Q);
        k.x = e.pp[0] + V.x; k.y = e.pp[1] + V.y; k.z = e.pp[2] + V.z; k.nx = W.x; k.ny = W.y; k.nz = W.z;
        k.age = time - t0; k.s = scl[0]; k.sy = scl[1]; k.sz = scl[2]; k.ph = at[0] * 7; k.id = e.id;
        // (the kind of break: from the machine and where on it, so a machine's mounts differ and stay the same)
        k.v = ((e.id * 7 + Math.round(at[0] * 13 + at[1] * 5 + at[2] * 11) * 3) % 4 + 4) % 4;
        list.push(k);
      };
      const S = SOCKETS[e.typeName];
      if (S) for (const g in S) { const gr = e.groups[g]; if (gr && !gr.alive) put(gr, ...S[g]); }
      const ls = LEG_SOCKET[e.typeName];
      if (ls && T.legs) {
        for (let li = 0; li < T.legs.n; li++) {
          const gr = e.groups['leg' + li];
          if (!gr || gr.alive) continue;
          const h = T.legs.hips[li];
          const biped = T.legs.pole === 'fwd';
          const d = biped ? [h[0] * 0.6, -1, 0] : [h[0], 0.2, h[2]], dl = Math.hypot(d[0], d[1], d[2]) || 1;
          put(gr, [h[0] + d[0] / dl * ls[1], h[1] + d[1] / dl * ls[1], h[2] + d[2] / dl * ls[1]], d, [ls[0], ls[0], ls[0]]);
        }
      }
    }
  }

  drawSockets(time) {
    for (const k of this.sockets) {
      const heat = 0.04 + 0.36 * Math.exp(-k.age / 4) + 0.03 * Math.sin(time * 9 + k.ph);
      this.push('socket' + k.v, k.x, k.y, k.z, k.q.x, k.q.y, k.q.z, k.q.w, k.s, k.sy, k.sz, 0, heat, 0, k.id % 4);
    }
  }

  end() {
    for (const k in this.meshes) {
      const im = this.meshes[k], n = this.counts[k];
      im.count = n; im.visible = n > 0;
      if (n > 0) { im.instanceMatrix.needsUpdate = true; im.userData.params.needsUpdate = true; }
    }
    this.shadows.count = this.nShadow; this.shadows.visible = this.nShadow > 0;
    if (this.nShadow) { this.shadows.instanceMatrix.needsUpdate = true; this.shadowShade.needsUpdate = true; }
  }
}
