// The knight's body: a rigid skinned mesh built from primitives, posed by keyed poses and procedural
// gaits, with a verlet cloak, a swinging lantern that lights the world, and a painted sword trail.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { U, paintGeometry, glowMaterial } from '../render/paint.js';
import { knightMaterial, capeMaterial } from '../render/materials.js';
import { KNIGHT_MESH } from '../gen/knight_mesh.js';
import { clamp, lerp, smoothstep, easeInOutCubic, easeOutCubic, easeInCubic, damp } from '../core/math.js';

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _e = new THREE.Euler();
const UP = new THREE.Vector3(0, 1, 0);

const C = {
  steel: new THREE.Color('#9aa3b4'),
  steelDark: new THREE.Color('#5d6474'),
  mail: new THREE.Color('#77808e'),
  cloth: new THREE.Color('#9a2f2c'),
  clothDark: new THREE.Color('#5e2024'),
  leather: new THREE.Color('#7e5436'),
  gold: new THREE.Color('#e0b25a'),
  trousers: new THREE.Color('#4a4048'),
  blade: new THREE.Color('#e4e8ef'),
  glass: new THREE.Color('#ffcf7a'),
};

// bone name, parent, rest position (world, feet at origin)
const BONES = [
  ['hips', null, [0, 0.95, 0]],
  ['spine', 'hips', [0, 1.13, 0]],
  ['chest', 'spine', [0, 1.33, 0]],
  ['neck', 'chest', [0, 1.5, 0]],
  ['head', 'neck', [0, 1.6, 0]],
  ['armL', 'chest', [0.22, 1.42, 0]],
  ['forearmL', 'armL', [0.22, 1.14, 0]],
  ['handL', 'forearmL', [0.22, 0.88, 0]],
  ['armR', 'chest', [-0.22, 1.42, 0]],
  ['forearmR', 'armR', [-0.22, 1.14, 0]],
  ['handR', 'forearmR', [-0.22, 0.88, 0]],
  ['thighL', 'hips', [0.1, 0.93, 0]],
  ['shinL', 'thighL', [0.1, 0.51, 0]],
  ['footL', 'shinL', [0.1, 0.09, 0]],
  ['thighR', 'hips', [-0.1, 0.93, 0]],
  ['shinR', 'thighR', [-0.1, 0.51, 0]],
  ['footR', 'shinR', [-0.1, 0.09, 0]],
  ['sword', 'handR', [-0.22, 0.84, 0.01]],
  ['lantern', 'handL', [0.22, 0.83, 0.02]],
];

// Poses: euler angles per bone. Missing bones stay at rest.
const P = {
  idle: {
    spine: [0.04, 0, 0], chest: [0.03, 0.1, 0], head: [-0.05, -0.1, 0],
    armR: [-0.25, 0, -0.18], forearmR: [-0.55, 0, 0], handR: [0, 0, 0], sword: [0.55, 0, 0.1],
    armL: [-0.75, 0, 0.12], forearmL: [-0.95, 0, 0], thighL: [0.02, 0, 0.03], thighR: [-0.06, 0, -0.04], shinR: [0.1, 0, 0],
  },
  ready: {
    spine: [0.1, -0.15, 0], chest: [0.08, -0.15, 0], head: [-0.1, 0.25, 0],
    armR: [-0.7, 0, -0.35], forearmR: [-0.9, 0, 0], sword: [0.2, 0, 0.3],
    armL: [-0.6, 0, 0.35], forearmL: [-0.9, 0, 0], thighL: [-0.35, 0, 0.08], shinL: [0.35, 0, 0], thighR: [0.25, 0, -0.06], shinR: [0.3, 0, 0],
    hipsY: -0.07,
  },
  // light 1: right to left
  s1a: {
    spine: [0.05, -0.55, 0], chest: [0.05, -0.45, 0.05], head: [-0.05, 0.6, 0],
    armR: [-0.9, 0, -1.35], forearmR: [-0.5, 0, 0], sword: [1.2, 0, 0.6],
    armL: [-0.5, 0, 0.5], forearmL: [-0.8, 0, 0], thighL: [-0.4, 0, 0.1], shinL: [0.4, 0, 0], thighR: [0.3, 0, -0.1], shinR: [0.3, 0, 0], hipsY: -0.08,
  },
  s1b: {
    spine: [0.15, 0.55, 0], chest: [0.12, 0.45, -0.05], head: [-0.1, -0.5, 0],
    armR: [-1.45, 0, 0.55], forearmR: [-0.1, 0, 0], sword: [1.35, 0, -0.5],
    armL: [-0.3, 0, 0.7], forearmL: [-0.6, 0, 0], thighL: [-0.6, 0, 0.1], shinL: [0.25, 0, 0], thighR: [0.4, 0, -0.1], shinR: [0.4, 0, 0], hipsY: -0.12,
  },
  // light 2: left to right backhand
  s2a: {
    spine: [0.1, 0.6, 0], chest: [0.1, 0.4, 0], head: [-0.1, -0.5, 0],
    armR: [-1.2, 0, 0.75], forearmR: [-1.2, 0, 0], sword: [1.0, 0, -0.9],
    armL: [-0.3, 0, 0.7], forearmL: [-0.7, 0, 0], thighL: [-0.5, 0, 0.1], shinL: [0.35, 0, 0], thighR: [0.3, 0, -0.1], shinR: [0.35, 0, 0], hipsY: -0.1,
  },
  s2b: {
    spine: [0.12, -0.6, 0], chest: [0.1, -0.45, 0], head: [-0.1, 0.55, 0],
    armR: [-1.35, 0, -1.25], forearmR: [-0.15, 0, 0], sword: [1.45, 0, 0.4],
    armL: [-0.6, 0, 0.4], forearmL: [-0.9, 0, 0], thighL: [-0.3, 0, 0.1], shinL: [0.3, 0, 0], thighR: [0.5, 0, -0.1], shinR: [0.4, 0, 0], hipsY: -0.12,
  },
  // light 3: overhead cleave with a step
  s3a: {
    spine: [-0.25, -0.1, 0], chest: [-0.25, -0.1, 0], head: [0.15, 0.1, 0],
    armR: [-2.9, 0, -0.2], forearmR: [-0.9, 0, 0], sword: [0.3, 0, 0],
    armL: [-2.5, 0, 0.3], forearmL: [-0.8, 0, 0], thighL: [-0.2, 0, 0.1], shinL: [0.3, 0, 0], thighR: [0.2, 0, -0.1], shinR: [0.2, 0, 0], hipsY: 0.02,
  },
  s3b: {
    spine: [0.45, 0, 0], chest: [0.35, 0, 0], head: [-0.4, 0, 0],
    armR: [-1.0, 0, -0.1], forearmR: [-0.2, 0, 0], sword: [1.4, 0, 0],
    armL: [-0.4, 0, 0.6], forearmL: [-0.6, 0, 0], thighL: [-0.9, 0, 0.1], shinL: [0.5, 0, 0], thighR: [0.6, 0, -0.1], shinR: [0.6, 0, 0], hipsY: -0.2,
  },
  // heavy: sword over the shoulder, then a huge diagonal cleave
  hWind: {
    spine: [-0.15, -0.75, 0], chest: [-0.15, -0.55, 0.1], head: [0.05, 0.85, 0],
    armR: [-2.6, 0, -0.9], forearmR: [-1.6, 0, 0], sword: [0.0, 0, 0.8],
    armL: [-2.2, 0, -0.2], forearmL: [-1.5, 0, 0], thighL: [-0.5, 0, 0.15], shinL: [0.5, 0, 0], thighR: [0.45, 0, -0.15], shinR: [0.45, 0, 0], hipsY: -0.16,
  },
  hHit: {
    spine: [0.55, 0.6, 0], chest: [0.35, 0.45, -0.1], head: [-0.45, -0.5, 0],
    armR: [-0.9, 0, 0.7], forearmR: [-0.1, 0, 0], sword: [1.5, 0, -0.3],
    armL: [-0.7, 0, 0.6], forearmL: [-0.3, 0, 0], thighL: [-1.0, 0, 0.1], shinL: [0.7, 0, 0], thighR: [0.7, 0, -0.1], shinR: [0.6, 0, 0], hipsY: -0.3,
  },
  dodge: {
    spine: [0.9, 0, 0], chest: [0.6, 0, 0], head: [0.5, 0, 0], neck: [0.3, 0, 0],
    armR: [-1.2, 0, -0.3], forearmR: [-1.6, 0, 0], sword: [1.4, 0, 0],
    armL: [-1.2, 0, 0.3], forearmL: [-1.6, 0, 0],
    thighL: [-1.9, 0, 0.1], shinL: [2.2, 0, 0], thighR: [-1.7, 0, -0.1], shinR: [2.2, 0, 0], hipsY: -0.45,
  },
  hurt: {
    spine: [-0.35, 0.2, 0.1], chest: [-0.3, 0, 0], head: [0.4, 0, 0.2],
    armR: [0.4, 0, -0.8], forearmR: [-0.6, 0, 0], sword: [0.5, 0, 0], armL: [0.3, 0, 0.9], forearmL: [-0.5, 0, 0],
    thighL: [-0.3, 0, 0.1], shinL: [0.4, 0, 0], thighR: [0.3, 0, -0.1], shinR: [0.2, 0, 0], hipsY: -0.06,
  },
  down: {
    spine: [-0.2, 0, 0], chest: [-0.1, 0, 0], head: [0.3, 0, 0],
    armR: [-0.3, 0, -1.2], forearmR: [-0.4, 0, 0], armL: [-0.2, 0, 1.3], forearmL: [-0.4, 0, 0],
    thighL: [-1.3, 0, 0.2], shinL: [0.6, 0, 0], thighR: [-1.0, 0, -0.2], shinR: [1.0, 0, 0], hipsY: -0.8,
  },
  climbA: {
    spine: [0.1, 0, 0], chest: [0.05, 0, 0], head: [-0.5, 0, 0],
    armL: [-2.7, 0, 0.35], forearmL: [-0.5, 0, 0], armR: [-2.2, 0, -0.35], forearmR: [-1.4, 0, 0], sword: [1.0, 0, 0],
    thighL: [-1.1, 0, 0.25], shinL: [1.5, 0, 0], thighR: [-0.4, 0, -0.2], shinR: [0.8, 0, 0], hipsY: -0.1,
  },
  climbB: {
    spine: [0.1, 0, 0], chest: [0.05, 0, 0], head: [-0.5, 0, 0],
    armL: [-2.2, 0, 0.35], forearmL: [-1.4, 0, 0], armR: [-2.7, 0, -0.35], forearmR: [-0.5, 0, 0], sword: [1.0, 0, 0],
    thighL: [-0.4, 0, 0.2], shinL: [0.8, 0, 0], thighR: [-1.1, 0, -0.25], shinR: [1.5, 0, 0], hipsY: -0.1,
  },
  stabUp: {
    spine: [-0.2, 0, 0], chest: [-0.25, 0, 0], head: [0.2, 0, 0],
    armR: [-3.0, 0, 0.2], forearmR: [-0.4, 0, 0], sword: [3.05, 0, 0],
    armL: [-2.9, 0, -0.2], forearmL: [-0.4, 0, 0],
    thighL: [-0.7, 0, 0.2], shinL: [1.0, 0, 0], thighR: [-0.5, 0, -0.2], shinR: [0.9, 0, 0], hipsY: -0.05,
  },
  stabDown: {
    spine: [0.6, 0, 0], chest: [0.5, 0, 0], head: [0.4, 0, 0],
    armR: [-1.2, 0, 0.25], forearmR: [-0.2, 0, 0], sword: [3.05, 0, 0],
    armL: [-1.2, 0, -0.25], forearmL: [-0.2, 0, 0],
    thighL: [-1.1, 0, 0.2], shinL: [1.4, 0, 0], thighR: [-0.9, 0, -0.2], shinR: [1.3, 0, 0], hipsY: -0.35,
  },
  hook: {
    spine: [-0.1, 0.3, 0], chest: [-0.15, 0.3, 0], head: [-0.2, -0.3, 0],
    armL: [-1.9, 0, 0.1], forearmL: [-0.1, 0, 0], armR: [-0.4, 0, -0.6], forearmR: [-1.0, 0, 0], sword: [1.0, 0, 0],
    thighL: [-0.7, 0, 0.1], shinL: [1.1, 0, 0], thighR: [-0.2, 0, -0.1], shinR: [0.9, 0, 0],
  },
  fall: {
    spine: [-0.2, 0, 0], chest: [-0.15, 0, 0], head: [0.2, 0, 0],
    armL: [-2.2, 0, 0.9], forearmL: [-0.5, 0, 0], armR: [-2.0, 0, -0.9], forearmR: [-0.6, 0, 0], sword: [0.8, 0, 0],
    thighL: [-0.6, 0, 0.1], shinL: [0.9, 0, 0], thighR: [-0.1, 0, -0.1], shinR: [0.6, 0, 0],
  },
  victory: {
    spine: [-0.15, 0, 0], chest: [-0.2, 0, 0], head: [0.35, 0, 0],
    armR: [-2.95, 0, -0.25], forearmR: [-0.15, 0, 0], sword: [2.2, 0, 0],
    armL: [-1.6, 0, 0.5], forearmL: [-0.6, 0, 0],
    thighL: [-0.15, 0, 0.1], thighR: [0.15, 0, -0.1],
  },
};

const NAMES = BONES.map((b) => b[0]);

function blendPose(out, a, b, k) {
  for (const n of NAMES) {
    const pa = a[n], pb = b[n];
    if (!pa && !pb) continue;
    const o = out[n] || (out[n] = [0, 0, 0]);
    for (let i = 0; i < 3; i++) o[i] = lerp(pa ? pa[i] : 0, pb ? pb[i] : 0, k);
  }
  out.hipsY = lerp(a.hipsY || 0, b.hipsY || 0, k);
}

function addPose(out, a, k) {
  for (const n of NAMES) {
    const pa = a[n];
    if (!pa) continue;
    const o = out[n] || (out[n] = [0, 0, 0]);
    for (let i = 0; i < 3; i++) o[i] += pa[i] * k;
  }
  out.hipsY = (out.hipsY || 0) + (a.hipsY || 0) * k;
}

function clearPose(o) {
  for (const n of NAMES) if (o[n]) o[n][0] = o[n][1] = o[n][2] = 0;
  // (both hip offsets start from zero every frame: the gait adds its sway to them, and a sway left to
  // accumulate walked the body metres away from the knight)
  o.hipsY = 0;
  o.hipsX = 0;
}

function track(out, keys, t) {
  // keys: [time, poseName, ease]
  if (t <= keys[0][0]) { blendPose(out, P[keys[0][1]], P[keys[0][1]], 0); return; }
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i], b = keys[i + 1];
    if (t <= b[0]) {
      let k = (t - a[0]) / (b[0] - a[0]);
      const ease = b[2] || 'io';
      k = ease === 'in' ? easeInCubic(k) : ease === 'out' ? easeOutCubic(k) : easeInOutCubic(k);
      blendPose(out, P[a[1]], P[b[1]], k);
      return;
    }
  }
  const l = keys[keys.length - 1];
  blendPose(out, P[l[1]], P[l[1]], 0);
}

const LIGHT_KEYS = [
  [[0, 'ready'], [0.11, 's1a', 'out'], [0.19, 's1b', 'in'], [0.44, 'ready']],
  [[0, 's1b'], [0.11, 's2a', 'out'], [0.19, 's2b', 'in'], [0.44, 'ready']],
  [[0, 's2b'], [0.17, 's3a', 'out'], [0.27, 's3b', 'in'], [0.62, 'ready']],
];

// material ids for the knight's shader: 0 plate, 1 mail, 2 cloth, 3 leather, 4 gold, 5 blade, 6 dark, 7 glass, 8 dark plate
function matId(c) {
  if (c === C.steel) return 0;
  if (c === C.steelDark) return 8;
  if (c === C.mail) return 1;
  if (c === C.cloth || c === C.clothDark || c === C.trousers) return 2;
  if (c === C.leather) return 3;
  if (c === C.gold) return 4;
  if (c === C.blade) return 5;
  if (c === C.glass) return 7;
  return 6;
}

export class HeroView {
  constructor(scene) {
    this.scene = scene;
    this.root = new THREE.Group();
    scene.add(this.root);
    this.bones = {};
    const restPos = {};
    for (const [n, parent, p] of BONES) {
      const b = new THREE.Bone();
      b.name = n;
      restPos[n] = new THREE.Vector3().fromArray(p);
      if (parent) b.position.copy(restPos[n]).sub(restPos[parent]);
      else b.position.copy(restPos[n]);
      this.bones[n] = b;
      if (parent) this.bones[parent].add(b);
    }
    this.restPos = restPos;
    this.root.add(this.bones.hips);
    this.buildMesh();
    this.buildCape();
    this.lanternGlow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), glowMaterial('#ffc46a', { alpha: 0.85, intensity: 5 }));
    this.lanternGlow.frustumCulled = false;
    this.lanternGlow.renderOrder = 15;
    scene.add(this.lanternGlow);
    this.swordGlow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), glowMaterial('#fff2c8', { alpha: 0.0, intensity: 6 }));
    this.swordGlow.frustumCulled = false;
    this.swordGlow.renderOrder = 15;
    scene.add(this.swordGlow);
    this.pose = {};
    this.tmpPose = {};
    this.pend = { p: new THREE.Vector3(), o: new THREE.Vector3(), init: false };
    this.lastTime = 0;
    this.lean = 0;
    this.leanSide = 0;
    this.trailPts = [];
    this.lanternPos = new THREE.Vector3();
    this.flash = 0;
    this.prevPos = new THREE.Vector3();
  }

  // The plate harness generated in Blender (blender/knight.py), skinned to the same 19 bones.
  buildKnight() {
    const M = KNIGHT_MESH;
    const n = M.count;
    const pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3);
    for (let i = 0; i < n * 3; i++) {
      const k = i % 3;
      pos[i] = (M.pos[i] / 32767) * M.scale[k] + M.offset[k];
      nrm[i] = M.nrm[i] / 127;
    }
    const idx = new Uint32Array(M.idx.length);
    let last = 0;
    for (let i = 0; i < M.idx.length; i++) {
      const z = M.idx[i];
      last += (z & 1) ? -((z + 1) >> 1) : z >> 1;
      idx[i] = last;
    }
    const pal = { 2: C.cloth, 3: C.leather };
    const col = new Float32Array(n * 3), prm = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const m = M.mat[i];
      const c = pal[m] || C.steel;
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
      prm[i * 4] = M.ao[i] / 255; prm[i * 4 + 1] = M.wear[i] / 255; prm[i * 4 + 2] = m; prm[i * 4 + 3] = 0;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    g.setAttribute('acol', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aprm', new THREE.BufferAttribute(prm, 4));
    g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(M.si), 4));
    const sw = new Float32Array(M.sw.length);
    for (let i = 0; i < sw.length; i++) sw[i] = M.sw[i] / 255;
    g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    return g;
  }

  buildMesh() {
    if (KNIGHT_MESH) {
      const geo = this.buildKnight();
      this.mat = knightMaterial();
      const mesh = new THREE.SkinnedMesh(geo, this.mat);
      mesh.frustumCulled = false;
      this.root.add(mesh);
      this.root.updateMatrixWorld(true);
      mesh.bind(new THREE.Skeleton(NAMES.map((n) => this.bones[n])), new THREE.Matrix4());
      this.mesh = mesh;
      return;
    }
    const parts = [];
    const B = NAMES;
    const add = (geo, bone, color, ao = 1, emissive = 0, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
      _e.set(rx, ry, rz);
      _q.setFromEuler(_e);
      _m.compose(_v.set(x, y, z), _q, _v2.set(sx, sy, sz));
      geo.applyMatrix4(_m);
      paintGeometry(geo, color, ao, 0, emissive);
      const mid = matId(color);
      const pa = geo.attributes.aprm;
      for (let i = 0; i < pa.count; i++) { pa.setZ(i, mid); pa.setW(i, mid === 7 ? 0 : 0); }
      for (const k of Object.keys(geo.attributes)) if (!['position', 'normal', 'acol', 'aprm'].includes(k)) geo.deleteAttribute(k);
      if (!geo.index) {
        const idx = [];
        for (let i = 0; i < geo.attributes.position.count; i++) idx.push(i);
        geo.setIndex(idx);
      }
      const n = geo.attributes.position.count;
      const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
      const bi = B.indexOf(bone);
      for (let i = 0; i < n; i++) { si[i * 4] = bi; sw[i * 4] = 1; }
      geo.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
      geo.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
      parts.push(geo);
    };
    const cyl = (rt, rb, h, s = 10) => new THREE.CylinderGeometry(rt, rb, h, s, 1);
    const sph = (r, ws = 12, hs = 8) => new THREE.SphereGeometry(r, ws, hs);
    for (const s of [1, -1]) {
      const L = s > 0 ? 'L' : 'R';
      add(new THREE.BoxGeometry(0.13, 0.12, 0.27), 'foot' + L, C.leather, 0.8, 0, s * 0.1, 0.06, 0.04);
      add(cyl(0.07, 0.062, 0.4), 'shin' + L, C.steel, 1, 0, s * 0.1, 0.3, 0.005);
      add(sph(0.065, 10, 6), 'shin' + L, C.steel, 1, 0, s * 0.1, 0.52, 0.04, 0, 0, 0, 1, 0.9, 0.8);
      add(cyl(0.088, 0.072, 0.42), 'thigh' + L, C.trousers, 0.85, 0, s * 0.1, 0.72, 0);
      add(sph(0.12, 10, 6, ), 'arm' + L, C.steel, 1, 0, s * 0.225, 1.44, 0, 0, 0, 0, 1.15, 0.75, 1.1);
      add(cyl(0.125, 0.118, 0.02, 10), 'arm' + L, C.gold, 1, 0.15, s * 0.225, 1.4, 0, 0, 0, s * 0.25);
      add(cyl(0.058, 0.052, 0.28), 'arm' + L, C.mail, 0.9, 0, s * 0.22, 1.28, 0);
      add(cyl(0.056, 0.047, 0.26), 'forearm' + L, C.steel, 1, 0, s * 0.22, 1.01, 0);
      add(new THREE.BoxGeometry(0.075, 0.1, 0.09), 'hand' + L, C.steelDark, 0.9, 0, s * 0.22, 0.84, 0.0);
    }
    // waist, skirt, tabard
    add(cyl(0.2, 0.26, 0.36, 12), 'hips', C.mail, 0.85, 0, 0, 0.8, 0, 0, 0, 0, 1, 1, 0.8);
    add(new THREE.BoxGeometry(0.22, 0.46, 0.03), 'hips', C.cloth, 0.9, 0, 0, 0.74, 0.19, 0.08, 0, 0);
    add(new THREE.BoxGeometry(0.22, 0.46, 0.03), 'hips', C.cloth, 0.8, 0, 0, 0.74, -0.19, -0.08, 0, 0);
    add(new THREE.BoxGeometry(0.235, 0.025, 0.035), 'hips', C.gold, 1, 0.1, 0, 0.52, 0.215, 0.08, 0, 0);
    add(new THREE.TorusGeometry(0.175, 0.03, 6, 14), 'hips', C.leather, 0.9, 0, 0, 0.97, 0, Math.PI / 2, 0, 0, 1, 1, 0.85);
    add(new THREE.BoxGeometry(0.06, 0.05, 0.02), 'hips', C.gold, 1, 0.2, 0, 0.97, 0.155);
    // torso
    add(cyl(0.165, 0.17, 0.22, 12), 'spine', C.mail, 0.9, 0, 0, 1.08, 0, 0, 0, 0, 1, 1, 0.8);
    add(sph(0.205, 14, 10), 'chest', C.steel, 1, 0, 0, 1.3, 0.0, 0, 0, 0, 1, 1.15, 0.78);
    add(new THREE.BoxGeometry(0.17, 0.3, 0.02), 'chest', C.cloth, 1, 0, 0, 1.21, 0.155, -0.12, 0, 0);
    add(new THREE.BoxGeometry(0.03, 0.18, 0.025), 'chest', C.gold, 1, 0.25, 0, 1.26, 0.168, -0.12, 0, 0);
    add(new THREE.BoxGeometry(0.11, 0.025, 0.025), 'chest', C.gold, 1, 0.25, 0, 1.3, 0.165, -0.12, 0, 0);
    add(new THREE.TorusGeometry(0.1, 0.045, 6, 12), 'chest', C.cloth, 0.9, 0, 0, 1.49, 0, Math.PI / 2, 0, 0);
    // head
    add(cyl(0.055, 0.06, 0.1), 'neck', C.mail, 0.8, 0, 0, 1.55, 0);
    add(sph(0.135, 14, 10), 'head', C.steel, 1, 0, 0, 1.67, -0.005, 0, 0, 0, 1, 1.15, 1.1);
    add(new THREE.BoxGeometry(0.17, 0.028, 0.05), 'head', new THREE.Color('#141018'), 0.5, 0, 0, 1.675, 0.128);
    add(new THREE.BoxGeometry(0.022, 0.3, 0.028), 'head', C.steelDark, 1, 0, 0, 1.64, 0.14, -0.1, 0, 0);
    add(new THREE.BoxGeometry(0.028, 0.07, 0.3), 'head', C.gold, 1, 0.15, 0, 1.83, -0.02, -0.1, 0, 0);
    // plume
    for (let i = 0; i < 5; i++) {
      add(new THREE.BoxGeometry(0.03 - i * 0.003, 0.08 - i * 0.008, 0.1), 'head', C.cloth, 0.9, 0, 0, 1.84 - i * 0.045, -0.17 - i * 0.075, 0.25 + i * 0.25, 0, 0);
    }
    // sword along +z from the grip
    add(cyl(0.017, 0.017, 0.17, 6), 'sword', C.leather, 0.8, 0, -0.22, 0.84, 0.01 + 0.0, Math.PI / 2, 0, 0);
    add(new THREE.BoxGeometry(0.2, 0.028, 0.032), 'sword', C.gold, 1, 0.1, -0.22, 0.84, 0.1);
    add(sph(0.03, 8, 6), 'sword', C.gold, 1, 0.1, -0.22, 0.84, -0.095);
    const blade = new THREE.BoxGeometry(0.052, 0.012, 0.82, 1, 1, 4);
    const bp = blade.attributes.position;
    for (let i = 0; i < bp.count; i++) {
      const z = bp.getZ(i);
      const k = 1 - Math.max(0, z - 0.25) / 0.16;
      if (z > 0.3) bp.setX(i, bp.getX(i) * Math.max(0.05, k));
    }
    add(blade, 'sword', C.blade, 1, 0.08, -0.22, 0.84, 0.52);
    // lantern hanging from its ring
    add(new THREE.TorusGeometry(0.03, 0.007, 4, 10), 'lantern', C.gold, 1, 0.1, 0.22, 0.83, 0.02);
    add(new THREE.ConeGeometry(0.07, 0.06, 6), 'lantern', C.steelDark, 0.9, 0, 0.22, 0.77, 0.02);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.4;
      add(new THREE.BoxGeometry(0.012, 0.17, 0.012), 'lantern', C.steelDark, 0.9, 0, 0.22 + Math.cos(a) * 0.055, 0.66, 0.02 + Math.sin(a) * 0.055);
    }
    add(cyl(0.07, 0.07, 0.02, 6), 'lantern', C.steelDark, 0.9, 0, 0.22, 0.575, 0.02);
    add(new THREE.OctahedronGeometry(0.052, 0), 'lantern', C.glass, 1, 1.2, 0.22, 0.665, 0.02, 0, 0, 0, 1, 1.4, 1);
    const geo = mergeGeometries(parts, false);
    geo.computeBoundingSphere();
    this.mat = knightMaterial();
    const mesh = new THREE.SkinnedMesh(geo, this.mat);
    mesh.frustumCulled = false;
    this.root.add(mesh);
    this.root.updateMatrixWorld(true);
    const bonesArr = NAMES.map((n) => this.bones[n]);
    mesh.bind(new THREE.Skeleton(bonesArr), new THREE.Matrix4());
    this.mesh = mesh;
  }

  // ---------------------------------------------------------------------------------------------
  buildCape() {
    // a heavy wool cloak: 9 x 14 particles with stretch, shear and bend links
    const W = 13, H = 14;
    this.cW = W;
    this.cH = H;
    this.cp = [];
    this.co = [];
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { this.cp.push(new THREE.Vector3()); this.co.push(new THREE.Vector3()); }
    this.cInit = false;
    this.cT = 0;
    // the cloth is drawn as a shell with real thickness: the outer wool, the inner lining, and the sides
    // and hem stitched between them, the hem rolled and thicker, so its edge reads as heavy cloth
    const g = new THREE.BufferGeometry();
    const N = W * H;
    this.capeMid = new Float32Array(N * 3);
    this.capePos = new Float32Array(N * 2 * 3);
    const uv = new Float32Array(N * 2 * 2);
    const side = new Float32Array(N * 2);
    const idx = [];
    for (let L = 0; L < 2; L++) {
      for (let j = 0; j < H; j++) {
        for (let i = 0; i < W; i++) {
          const v = L * N + j * W + i;
          uv[v * 2] = i / (W - 1);
          uv[v * 2 + 1] = j / (H - 1);
          side[v] = L;
          if (i < W - 1 && j < H - 1) {
            const a = v, b = a + 1, c = a + W, d = c + 1;
            if (L === 0) idx.push(a, c, b, b, c, d);
            else idx.push(a, b, c, b, d, c);
          }
        }
      }
    }
    // edges: left and right selvedges, and the hem
    const quad = (o0, o1) => { const a = o0, b = o1, c = N + o0, d = N + o1; idx.push(a, b, c, b, d, c); };
    for (let j = 0; j < H - 1; j++) { quad((j + 1) * W, j * W); quad(j * W + W - 1, (j + 1) * W + W - 1); }
    for (let i = 0; i < W - 1; i++) quad((H - 1) * W + i + 1, (H - 1) * W + i);
    g.setAttribute('position', new THREE.BufferAttribute(this.capePos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('aIn', new THREE.BufferAttribute(side, 1));
    g.setIndex(idx);
    // a ragged hem: each column of the cloth its own length, set once
    this.capeRag = [];
    for (let i = 0; i < W; i++) this.capeRag.push(0.35 + 0.65 * (0.5 + 0.5 * Math.sin(i * 2.7 + 1.1) * Math.cos(i * 1.3)));
    this.capeGeo = g;
    const mat = capeMaterial();
    this.cape = new THREE.Mesh(g, mat);
    this.cape.frustumCulled = false;
    this.scene.add(this.cape);
  }

  capeAnchor(i, out) {
    // across the back of the shoulders, in chest space, wrapping a little round them
    const u = i / (this.cW - 1) - 0.5;
    out.set(u * 0.42, 0.12 - Math.abs(u) * 0.05, -0.16 - (0.25 - u * u) * 0.12);
    return out.applyMatrix4(this.bones.chest.matrixWorld);
  }

  capeRow(j) { return (0.42 + 0.22 * j / (this.cH - 1)) / (this.cW - 1); }

  stepCape(dt, wind) {
    // a frame drawn twice at the same instant must not move the cloth
    if (dt <= 1e-5 && this.cInit) return;
    const W = this.cW, H = this.cH, seg = 1.02 / (H - 1);
    const cp = this.cp, co = this.co;
    this.cT += dt;
    // a teleport (respawn, a staged scene) drops the cloak fresh instead of stretching it across the sky
    if (this.cInit && this.capeAnchor(0, _v).distanceToSquared(cp[0]) > 4) this.cInit = false;
    if (!this.cInit) {
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
        this.capeAnchor(i, _v);
        cp[j * W + i].set(_v.x, _v.y - j * seg, _v.z);
        co[j * W + i].copy(cp[j * W + i]);
      }
      this.cInit = true;
    }
    const steps = Math.min(4, Math.max(1, Math.round(dt * 60)));
    const h = dt / steps;
    const spine = _v3.setFromMatrixPosition(this.bones.spine.matrixWorld);
    const t = this.cT;
    for (let s = 0; s < steps; s++) {
      for (let k = W; k < cp.length; k++) {
        const p = cp[k], o = co[k];
        const j = (k / W) | 0, i = k % W;
        // gusts ripple through the cloth from the shoulders down
        const g = 1 + 0.7 * Math.sin(t * 4.1 - j * 0.55 + i * 0.35) + 0.35 * Math.sin(t * 9.3 + i * 1.1 - j * 0.9);
        // (the rolled hem is heavy: it carries its swing further and the breeze moves it less)
        const hem = j >= H - 2 ? 1 : 0;
        const keep = hem ? 0.975 : 0.96;
        const vx = (p.x - o.x) * keep, vy = (p.y - o.y) * keep, vz = (p.z - o.z) * keep;
        o.copy(p);
        const wk = hem ? 0.55 : 1;
        p.x += vx + wind.x * g * wk * h * h;
        p.y += vy - 9.8 * (1 + hem * 0.5) * h * h + 0.6 * Math.sin(t * 6 + i) * h * h * (j / H);
        p.z += vz + wind.z * g * wk * h * h;
      }
      for (let i = 0; i < W; i++) { this.capeAnchor(i, cp[i]); co[i].copy(cp[i]); }
      for (let it = 0; it < 4; it++) {
        for (let j = 0; j < H; j++) {
          const sw = this.capeRow(j);
          for (let i = 0; i < W; i++) {
            const a = j * W + i;
            if (j > 0) this.constrain(cp[a - W], cp[a], j === H - 1 ? seg * this.capeRag[i] : seg, j - 1 === 0);
            if (i > 0) this.constrain(cp[a - 1], cp[a], sw, j === 0);
            // bend links two apart keep it from folding into a ribbon
            if (i > 1 && it & 1) this.constrain(cp[a - 2], cp[a], sw * 1.9, j === 0, 0.35);
            if (j > 1 && it & 1) this.constrain(cp[a - 2 * W], cp[a], seg * 1.95, j - 2 === 0, 0.35);
          }
        }
        // keep the cloak off the body: push out of a capsule from the shoulders to the knees
        for (let k = W; k < cp.length; k++) {
          const p = cp[k];
          const dx = p.x - spine.x, dz = p.z - spine.z;
          const dy = p.y - spine.y;
          const r = 0.25 - Math.max(0, -dy - 0.3) * 0.12;
          const d = Math.hypot(dx, dz);
          if (dy < 0.55 && dy > -1.0 && d < r && d > 1e-4) { p.x = spine.x + (dx / d) * r; p.z = spine.z + (dz / d) * r; }
        }
      }
    }
    // the mid surface: the particles, then deep vertical folds where the heavy wool gathers
    const mid = this.capeMid;
    for (let k = 0; k < cp.length; k++) { mid[k * 3] = cp[k].x; mid[k * 3 + 1] = cp[k].y; mid[k * 3 + 2] = cp[k].z; }
    const nr = this.capeNormals(mid);
    for (let j = 1; j < H; j++) {
      const amp = 0.07 * (0.2 + 0.8 * j / (H - 1));
      for (let i = 0; i < W; i++) {
        const k = j * W + i;
        const u = i / (W - 1);
        const f = (Math.sin(u * Math.PI * 4 + j * 0.15) + 0.4 * Math.sin(u * Math.PI * 7 + 1.3 - j * 0.1)) * amp * Math.sqrt(Math.sin(u * Math.PI));
        mid[k * 3] += nr[k * 3] * f; mid[k * 3 + 1] += nr[k * 3 + 1] * f; mid[k * 3 + 2] += nr[k * 3 + 2] * f;
      }
    }
    // the shell: outer wool and inner lining either side of the mid surface, the outer away from the body
    const n2 = this.capeNormals(mid);
    const c = (H >> 1) * W + (W >> 1);
    const out = (mid[c * 3] - spine.x) * n2[c * 3] + (mid[c * 3 + 2] - spine.z) * n2[c * 3 + 2] >= 0 ? 1 : -1;
    const arr = this.capePos, NN = W * H;
    for (let j = 0; j < H; j++) {
      // wool a centimetre and a half thick, the rolled hem three
      const th = (0.0075 + 0.008 * smoothstep(H - 2.6, H - 1, j)) * out;
      for (let i = 0; i < W; i++) {
        const k = j * W + i;
        for (let e = 0; e < 3; e++) {
          arr[k * 3 + e] = mid[k * 3 + e] + n2[k * 3 + e] * th;
          arr[(NN + k) * 3 + e] = mid[k * 3 + e] - n2[k * 3 + e] * th;
        }
      }
    }
    const geo = this.capeGeo;
    geo.attributes.position.needsUpdate = true;
    geo.computeVertexNormals();
  }

  // smooth normals of the mid surface (a grid), without a geometry round trip
  capeNormals(P) {
    const W = this.cW, H = this.cH;
    const n = this._cn || (this._cn = new Float32Array(W * H * 3));
    for (let j = 0; j < H; j++) {
      for (let i = 0; i < W; i++) {
        const k = j * W + i;
        const l = j * W + Math.max(0, i - 1), r = j * W + Math.min(W - 1, i + 1);
        const u = Math.max(0, j - 1) * W + i, d = Math.min(H - 1, j + 1) * W + i;
        const ax = P[r * 3] - P[l * 3], ay = P[r * 3 + 1] - P[l * 3 + 1], az = P[r * 3 + 2] - P[l * 3 + 2];
        const bx = P[d * 3] - P[u * 3], by = P[d * 3 + 1] - P[u * 3 + 1], bz = P[d * 3 + 2] - P[u * 3 + 2];
        let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
        const L = Math.hypot(nx, ny, nz) || 1;
        n[k * 3] = nx / L; n[k * 3 + 1] = ny / L; n[k * 3 + 2] = nz / L;
      }
    }
    return n;
  }

  constrain(a, b, len, pinA, k = 1) {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
    if (k < 1 && d < len) return;
    const diff = ((d - len) / d) * k;
    if (pinA) { b.x -= dx * diff; b.y -= dy * diff; b.z -= dz * diff; }
    else {
      a.x += dx * diff * 0.5; a.y += dy * diff * 0.5; a.z += dz * diff * 0.5;
      b.x -= dx * diff * 0.5; b.y -= dy * diff * 0.5; b.z -= dz * diff * 0.5;
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Build this frame's pose from the knight's state.
  computePose(h, time, out) {
    clearPose(out);
    const a = h.act;
    const sp = clamp(h.speed / 6.3, 0, 1);
    const ph = h.stepPhase * Math.PI * 2;
    if (h.mode === 'body') {
      if (a && a.name === 'stab') {
        track(out, [[0, 'climbA'], [0.16, 'stabUp', 'out'], [0.24, 'stabDown', 'in'], [0.48, 'climbA']], a.t);
      } else if (a && a.name === 'bigstab') {
        if (a.phase === 'wind') blendPose(out, P.climbA, P.stabUp, Math.min(1, a.t / 0.4));
        else blendPose(out, P.stabUp, P.stabDown, easeInCubic(Math.min(1, a.st / 0.14)));
      } else if (h.stance === 'walk') {
        this.gait(out, h.moveAmt * 0.6, ph);
      } else {
        const c = (Math.sin((h.climbPhase || 0) * Math.PI) + 1) / 2;
        blendPose(out, P.climbA, P.climbB, h.moveAmt > 0.1 ? c : 0.5);
      }
      return;
    }
    if (h.mode === 'grapple') { blendPose(out, P.hook, P.hook, 0); return; }
    if (h.mode === 'air' || h.mode === 'hop') {
      if (a && a.name === 'down') blendPose(out, P.hurt, P.fall, 0.5);
      else if (a && a.name === 'leap') blendPose(out, P.dodge, P.fall, Math.min(1, a.t * 3));
      else if (h.mode === 'hop') blendPose(out, P.dodge, P.ready, 0.6);
      else blendPose(out, P.fall, P.fall, 0);
      return;
    }
    if (h.mode === 'dead') { blendPose(out, P.down, P.down, 0); return; }
    if ((h.g.state === 'over' && h.g.won) || (h.mode === 'cine' && h.g.brain.phase === 4)) { blendPose(out, P.victory, P.victory, 0); return; }
    if (a) {
      switch (a.name) {
        case 'light': track(out, LIGHT_KEYS[a.combo], a.t); return;
        case 'heavy':
          if (a.phase === 'wind') {
            blendPose(out, P.ready, P.hWind, easeOutCubic(Math.min(1, a.t / 0.42)));
            out.hipsY -= a.charge * 0.05;
          } else {
            const k = a.st < 0.16 ? easeInCubic(a.st / 0.16) : 1;
            blendPose(out, P.hWind, P.hHit, k);
            if (a.st > 0.3) blendPose(out, P.hHit, P.ready, easeInOutCubic(Math.min(1, (a.st - 0.3) / 0.34)));
          }
          return;
        case 'dodge': {
          const k = a.t / a.dur;
          blendPose(out, P.dodge, P.ready, smoothstep(0.65, 1, k));
          if (k < 0.12) blendPose(out, P.ready, P.dodge, k / 0.12);
          return;
        }
        case 'stagger': blendPose(out, P.hurt, P.ready, smoothstep(0.1, 0.38, a.t)); return;
        case 'down': {
          if (a.t < 0.75) blendPose(out, P.down, P.down, 0);
          else blendPose(out, P.down, P.ready, smoothstep(0.75, 1.15, a.t));
          return;
        }
        case 'land': blendPose(out, P.ready, P.idle, a.t / a.dur); out.hipsY -= 0.12 * (1 - a.t / a.dur); return;
      }
    }
    this.gait(out, sp, ph);
  }

  gait(out, sp, ph) {
    const idleK = 1 - sp;
    blendPose(out, P.idle, P.idle, 0);
    const breathe = Math.sin(this.lastTime * 1.7) * 0.02;
    out.chest[0] += breathe * idleK;
    if (sp > 0.01) {
      const s = Math.sin(ph), c = Math.cos(ph);
      const add = (n, x, y = 0, z = 0) => { const o = out[n] || (out[n] = [0, 0, 0]); o[0] += x; o[1] += y; o[2] += z; };
      add('thighL', -s * 0.75 * sp);
      add('thighR', s * 0.75 * sp);
      add('shinL', (Math.max(0, -c) * 0.9 + 0.15) * sp);
      add('shinR', (Math.max(0, c) * 0.9 + 0.15) * sp);
      // the foot rolls through: heel strike, flat, then a push off the toes
      const sl = Math.sin(ph - 0.5), sr = -sl;
      add('footL', (sl * 0.25 + Math.max(0, -Math.sin(ph + 0.6)) * 0.2) * sp);
      add('footR', (sr * 0.25 + Math.max(0, Math.sin(ph + 0.6)) * 0.2) * sp);
      // the weight moves over the planted foot: the pelvis shifts and rolls toward it, swings round with
      // the leg going forward, and the shoulders turn against it
      out.hipsX = (out.hipsX || 0) + c * 0.035 * sp;
      add('hips', 0, -s * 0.13 * sp, c * 0.06 * sp);
      add('spine', 0.14 * sp, s * 0.11 * sp, -c * 0.035 * sp);
      add('chest', 0.06 * sp, s * 0.1 * sp, -c * 0.02 * sp);
      add('head', -0.12 * sp, -s * 0.07 * sp, 0);
      // arms swing late, carried by their own weight; the elbow folds more on the forward swing
      const sa = Math.sin(ph - 0.45);
      add('armR', sa * 0.5 * sp, 0, -0.08 * sp);
      add('forearmR', (-0.25 - Math.max(0, sa) * 0.3) * sp);
      add('armL', -sa * 0.22 * sp);
      // down on the planted leg at each contact, up as the other passes
      out.hipsY += (Math.abs(c) * 0.06 - 0.04) * sp;
    }
  }

  // ---------------------------------------------------------------------------------------------
  sync(h, camera, time) {
    const dt = clamp(time - this.lastTime, 0, 0.05);
    this.lastTime = time;
    const root = this.root;
    // place the body
    if (h.mode === 'body') {
      const n = h.bodyN;
      if (h.stance === 'cling') {
        root.position.copy(h.pos).addScaledVector(n, 0.42);
        // face into the surface, up along it
        _v.copy(n).negate();
        _v2.copy(h.bodyUp);
        _m.lookAt(_v3.set(0, 0, 0), _v, _v2);
        // lookAt points -z at the target: we want +z (our forward) into the wall
        _q.setFromRotationMatrix(_m);
        _q2.setFromAxisAngle(UP, Math.PI);
        root.quaternion.copy(_q).multiply(_q2);
        root.position.addScaledVector(_v2, -0.9);
      } else {
        root.position.copy(h.pos);
        root.quaternion.setFromAxisAngle(UP, h.yaw);
      }
    } else {
      root.position.copy(h.pos);
      root.quaternion.setFromAxisAngle(UP, h.yaw);
    }
    // lean into acceleration
    const vx = (h.pos.x - this.prevPos.x) / Math.max(dt, 1e-3), vz = (h.pos.z - this.prevPos.z) / Math.max(dt, 1e-3);
    this.prevPos.copy(h.pos);
    const fwd = vx * Math.sin(h.yaw) + vz * Math.cos(h.yaw);
    const side = vx * Math.cos(h.yaw) - vz * Math.sin(h.yaw);
    this.lean = damp(this.lean, clamp(fwd * 0.02, -0.1, 0.18), 6, dt);
    this.leanSide = damp(this.leanSide, clamp(side * 0.012, -0.12, 0.12), 6, dt);

    // pose
    const pose = this.pose;
    this.computePose(h, time, pose);
    for (const n of NAMES) {
      const b = this.bones[n];
      const e = pose[n];
      if (e) b.rotation.set(e[0], e[1], e[2]);
      else b.rotation.set(0, 0, 0);
    }
    const hips = this.bones.hips;
    hips.position.set(pose.hipsX || 0, this.restPos.hips.y + (pose.hipsY || 0), 0);
    hips.rotation.x += this.lean;
    hips.rotation.z += this.leanSide;
    // the roll: tuck and tumble forward through the dodge
    if (h.act && h.act.name === 'dodge' && h.mode === 'ground') {
      const k = clamp(h.act.t / h.act.dur, 0, 1);
      const roll = smoothstep(0.05, 0.8, k) * Math.PI * 2;
      hips.rotation.x += roll;
      hips.position.y += Math.sin(roll) * -0.05 - Math.sin(k * Math.PI) * 0.15;
    }
    if (h.mode === 'dead') {
      hips.rotation.x = -1.4;
      hips.position.y = 0.25;
    }
    this.flash = Math.max(0, this.flash - dt * 6);
    this.mat.uniforms.uHit.value = h.hurtT > 0.25 ? 0.6 : this.flash;
    const heavyCharge = h.act && (h.act.name === 'heavy' || h.act.name === 'bigstab') ? (h.act.phase === 'wind' ? (h.act.charge || 0) + Math.min(1, h.act.t / 0.45) * 0.3 : 0.3) : 0;
    this.mat.uniforms.uGlowS.value = heavyCharge;
    root.updateMatrixWorld(true);

    // the lantern swings from the hand on a short chain
    const hand = this.bones.handL;
    const pivot = _v.set(0.22, 0.83, 0.02).sub(this.restPos.handL).applyMatrix4(hand.matrixWorld);
    const pd = this.pend;
    if (!pd.init || pd.p.distanceTo(pivot) > 2) { pd.p.copy(pivot).y -= 0.25; pd.o.copy(pd.p); pd.init = true; }
    const steps = Math.max(1, Math.min(4, Math.round(dt * 60)));
    for (let s = 0; s < steps; s++) {
      const vxp = (pd.p.x - pd.o.x) * 0.95, vyp = (pd.p.y - pd.o.y) * 0.95, vzp = (pd.p.z - pd.o.z) * 0.95;
      pd.o.copy(pd.p);
      pd.p.x += vxp;
      pd.p.y += vyp - 9.8 * (dt / steps) * (dt / steps);
      pd.p.z += vzp;
      _v2.copy(pd.p).sub(pivot).setLength(0.25);
      pd.p.copy(pivot).add(_v2);
    }
    // orient the lantern bone so its -y points along the chain
    _v2.copy(pd.p).sub(pivot).normalize().negate();
    _q.setFromUnitVectors(UP, _v2);
    hand.getWorldQuaternion(_q2);
    this.bones.lantern.quaternion.copy(_q2.invert().multiply(_q));
    this.bones.lantern.updateMatrixWorld(true);
    this.lanternPos.set(0.22, 0.665, 0.02).sub(this.restPos.lantern).applyMatrix4(this.bones.lantern.matrixWorld);
    U.uLantern.value.set(this.lanternPos.x, this.lanternPos.y, this.lanternPos.z, 1.0 + Math.sin(time * 9) * 0.06 + Math.sin(time * 23) * 0.04);
    this.lanternGlow.position.copy(this.lanternPos);
    this.lanternGlow.quaternion.copy(camera.quaternion);
    const gs = 1.2 + Math.sin(time * 7) * 0.05;
    this.lanternGlow.scale.set(gs, gs, 1);
    this.lanternGlow.visible = h.mode !== 'dead';

    // cloak
    // heavy wool: the evening breeze only stirs it; running drags it out behind
    _v.set(Math.sin(time * 0.7) * 1.3 - vx * 2.2, 0, Math.cos(time * 0.5) * 0.9 - vz * 2.2);
    this.stepCape(dt, _v);

    // sword glow on a charged blow
    const sw = this.bones.sword;
    const tip = _v3.set(-0.22, 0.84, 0.88).sub(this.restPos.sword).applyMatrix4(sw.matrixWorld);
    this.swordTip = tip;
    this.swordGlow.position.copy(tip);
    this.swordGlow.quaternion.copy(camera.quaternion);
    const sg = heavyCharge * 1.3;
    this.swordGlow.scale.set(sg + 0.01, sg + 0.01, 1);
    this.swordGlow.material.uniforms.uAlpha.value = heavyCharge > 0 ? 0.9 : 0;
  }

  // sword positions for the trail at earlier moments of the current strike
  swordAt(h, t, outBase, outTip) {
    const a = h.act;
    const saved = a.t, savedSt = a.st;
    if (a.name === 'heavy' || a.name === 'bigstab') a.st = t;
    else a.t = t;
    this.computePose(h, this.lastTime, this.tmpPose);
    a.t = saved;
    a.st = savedSt;
    for (const n of ['chest', 'spine', 'armR', 'forearmR', 'handR', 'sword']) {
      const e = this.tmpPose[n];
      if (e) this.bones[n].rotation.set(e[0], e[1], e[2]);
    }
    this.bones.spine.updateMatrixWorld(true);
    outBase.set(-0.22, 0.84, 0.15).sub(this.restPos.sword).applyMatrix4(this.bones.sword.matrixWorld);
    outTip.set(-0.22, 0.84, 0.95).sub(this.restPos.sword).applyMatrix4(this.bones.sword.matrixWorld);
  }

  updateTrail(h, fx) {
    const a = h.act;
    let t0 = -1, t1 = -1;
    if (a && a.name === 'light') { const L = [0.11, 0.11, 0.17][a.combo]; t0 = L - 0.02; t1 = Math.min(a.t, L + 0.14); }
    else if (a && a.name === 'heavy' && a.phase === 'swing') { t0 = 0; t1 = Math.min(a.st, 0.24); }
    else if (a && a.name === 'stab') { t0 = 0.14; t1 = Math.min(a.t, 0.3); }
    else if (a && a.name === 'bigstab' && a.phase === 'swing') { t0 = 0; t1 = Math.min(a.st, 0.2); }
    if (t1 <= t0 + 0.005) { fx.trail.visible = false; return; }
    const N = fx.trailN;
    const arr = fx.trailPos;
    const b = _v, tp = _v2;
    for (let i = 0; i < N; i++) {
      const t = t0 + ((t1 - t0) * i) / (N - 1);
      this.swordAt(h, t, b, tp);
      arr[i * 6] = b.x; arr[i * 6 + 1] = b.y; arr[i * 6 + 2] = b.z;
      arr[i * 6 + 3] = tp.x; arr[i * 6 + 4] = tp.y; arr[i * 6 + 5] = tp.z;
    }
    // restore the real pose
    for (const n of ['chest', 'spine', 'armR', 'forearmR', 'handR', 'sword']) {
      const e = this.pose[n];
      if (e) this.bones[n].rotation.set(e[0], e[1], e[2]);
    }
    this.bones.hips.rotation.x += 0;
    this.root.updateMatrixWorld(true);
    fx.trail.geometry.attributes.position.needsUpdate = true;
    fx.trail.visible = true;
    const fade = a.name === 'light' ? 1 - smoothstep(0.24, 0.4, a.t) : 1 - smoothstep(0.3, 0.5, a.st || a.t);
    fx.trailMat.uniforms.uAlpha.value = fade * (a.name === 'heavy' || a.name === 'bigstab' ? 1.3 : 1);
  }
}
