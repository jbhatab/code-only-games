// Footprints in the dust: one instanced set of small decals lying on the floors. Shoe prints of whoever last came
// through, walking from door to door, and the long bare prints of the thing that lives here, wandering. Each decal
// only darkens what is under it (black at a low alpha), so it reads right under any light: the dust is pressed down
// or lifted where a foot came down.
import * as THREE from 'three';
import { ROOMS, DOORS } from './layout.js';
import { kind, propBlock, ci, idx, inGrid } from './world.js';

const HARD = { marble: 1, parquet: 1, wood: 1, tile: 1, concrete: 1 };

const VS = /* glsl */`
attribute vec4 aPrint;          // kind (0 shoe, 1 bare), strength, mirror (left or right), seed
varying vec2 vUv; varying vec4 vP;
void main() {
  vUv = uv; vP = aPrint;
  if (aPrint.z < 0.0) vUv.x = 1.0 - vUv.x;
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}`;

const FS = /* glsl */`
varying vec2 vUv; varying vec4 vP;
float hh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float nn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(hh(i), hh(i+vec2(1,0)), f.x), mix(hh(i+vec2(0,1)), hh(i+vec2(1,1)), f.x), f.y); }
float ell(vec2 p, vec2 c, vec2 r){ vec2 q = (p - c) / r; return 1.0 - smoothstep(0.45, 1.0, length(q)); }
void main() {
  vec2 p = vUv;
  float a = 0.0;
  if (vP.x < 0.5) {
    // a shoe: the sole and the heel, a waist between, worn tread across the sole
    float sole = ell(p, vec2(0.52, 0.66), vec2(0.42, 0.31));
    float waist = ell(p, vec2(0.46, 0.4), vec2(0.27, 0.2));
    float heel = ell(p, vec2(0.48, 0.15), vec2(0.36, 0.14));
    a = max(max(sole, waist * 0.6), heel);
    float tread = 0.55 + 0.45 * smoothstep(0.3, 0.7, fract(p.y * 13.0 + nn(p * 5.0 + vP.w) * 1.2)) * nn(p * vec2(3.0, 20.0) + vP.w);
    a *= tread;
  } else {
    // bare and too long: a narrow heel, a long sole, five toes reaching well past it
    float sole = ell(p, vec2(0.5, 0.48), vec2(0.3, 0.3));
    float heel = ell(p, vec2(0.5, 0.13), vec2(0.27, 0.12));
    a = max(sole * 0.85, heel);
    for (int i = 0; i < 5; i++) {
      float fi = float(i);
      vec2 tc = vec2(0.22 + fi * 0.14, 0.86 - abs(fi - 1.3) * 0.035);
      a = max(a, ell(p, tc, vec2(0.065, 0.08 + 0.02 * step(fi, 1.5))));
    }
  }
  // the dust does not give a clean edge: it breaks up, more so on the older prints
  a *= smoothstep(0.3, 0.75, nn(p * 9.0 + vP.w * 13.0) * 0.6 + nn(p * 23.0 + vP.w) * 0.4 + vP.y * 0.3);
  gl_FragColor = vec4(0.0, 0.0, 0.0, min(0.6, a * vP.y * 1.1));
}`;

function walkable(x, z) {
  const i = ci(x), j = ci(z);
  if (!inGrid(i, j)) return false;
  const k = kind[idx(i, j)];
  return k !== 0 && k !== 3 && !propBlock[idx(i, j)];
}

export function buildPrints(scene, tier) {
  let seed = 7;
  const R = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const out = [];   // [x, z, yaw, kind, strength, side, length, width]
  for (let k = 0; k < ROOMS.length; k++) {
    const room = ROOMS[k];
    if (!HARD[room.floor]) continue;
    const [x0, z0, x1, z1] = room.r;
    const pts = [];
    for (const d of DOORS) {
      const [dx, dz] = d.at;
      if (dx < x0 - 0.6 || dx > x1 + 0.6 || dz < z0 - 0.6 || dz > z1 + 0.6) continue;
      pts.push([Math.min(x1 - 0.4, Math.max(x0 + 0.4, dx)), Math.min(z1 - 0.4, Math.max(z0 + 0.4, dz))]);
    }
    // one person's track between two of the doors (the long way round if there is only one door)
    if (pts.length >= 2) {
      const a = pts[Math.floor(R() * pts.length)];
      let b = pts[Math.floor(R() * pts.length)];
      if (a === b) b = pts[(pts.indexOf(a) + 1) % pts.length];
      track(out, a, b, 0, 0.72, R, 0.3);
    }
    // and the thing's: a wandering line across the room, with a stop where it stood and turned
    if (R() < 0.75) {
      const a = [x0 + 0.6 + R() * (x1 - x0 - 1.2), z0 + 0.6 + R() * (z1 - z0 - 1.2)];
      const b = [x0 + 0.6 + R() * (x1 - x0 - 1.2), z0 + 0.6 + R() * (z1 - z0 - 1.2)];
      track(out, a, b, 1, 0.8, R, 0.9);
    }
  }
  const max = tier === 'phone' ? 260 : 900;
  const list = out.filter((p) => walkable(p[0], p[1])).slice(0, max);
  const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const attr = new Float32Array(list.length * 4);
  const mat = new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length));
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), v = new THREE.Vector3();
  list.forEach((p, i) => {
    e.set(0, p[2], 0); q.setFromEuler(e);
    m.compose(v.set(p[0], 0.004, p[1]), q, s.set(p[7], 1, p[6]));
    mesh.setMatrixAt(i, m);
    attr.set([p[3], p[4], p[5], R() * 10], i * 4);
  });
  geo.setAttribute('aPrint', new THREE.InstancedBufferAttribute(attr, 4));
  mesh.count = list.length;
  mesh.frustumCulled = false; mesh.renderOrder = 1; mesh.name = 'prints';
  scene.add(mesh);
  return mesh;
}

// footfalls along a bowed line from a to b
function track(out, a, b, kindId, strength, R, bowAmt) {
  const ex = b[0] - a[0], ez = b[1] - a[1], L = Math.hypot(ex, ez);
  if (L < 1.2) return;
  const nx = -ez / L, nz = ex / L;
  const bow = (R() - 0.5) * 2 * bowAmt;
  const stride = kindId ? 0.62 : 0.36;
  let side = 1;
  for (let t = 0.02; t < 0.98; t += stride / L) {
    const bw = Math.sin(t * Math.PI) * bow;
    const t2 = t + 0.01;
    const px = a[0] + ex * t + nx * bw, pz = a[1] + ez * t + nz * bw;
    const qx = a[0] + ex * t2 + nx * Math.sin(t2 * Math.PI) * bow, qz = a[1] + ez * t2 + nz * Math.sin(t2 * Math.PI) * bow;
    const dx = qx - px, dz = qz - pz, dl = Math.hypot(dx, dz) || 1;
    // each foot a little to its own side and toed out
    const off = side * (kindId ? 0.1 : 0.085);
    const yaw = Math.atan2(dx, dz) + side * (kindId ? 0.05 : 0.12) + (R() - 0.5) * 0.08;
    const len = kindId ? 0.34 : 0.29, wid = kindId ? 0.13 : 0.11;
    out.push([px - dz / dl * off, pz + dx / dl * off, yaw, kindId, strength * (0.55 + 0.45 * R()), side, len, wid]);
    side = -side;
  }
}
