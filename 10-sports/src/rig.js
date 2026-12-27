// Turns the Blender generated body arrays into a skinned mesh and the rest data the
// procedural animation needs (joint offsets, limb lengths, rest frames).
import * as THREE from 'three';
import { BODIES, BONE_NAMES, BONE_PARENTS } from './gen/bodies.js';
import { V3, Q } from './util.js';

export const NB = BONE_NAMES.length;
export const BI = {};
BONE_NAMES.forEach((n, i) => { BI[n] = i; });
export const PARENT = BONE_PARENTS;

const geoCache = {};

export class RigInfo {
  constructor(key) {
    const d = BODIES[key];
    this.key = key;
    this.data = d;
    this.height = d.height;
    this.rest = [];
    this.tail = [];
    for (let i = 0; i < NB; i++) {
      this.rest.push(new V3(d.rest[i * 3] / 1e4, d.rest[i * 3 + 1] / 1e4, d.rest[i * 3 + 2] / 1e4));
      this.tail.push(new V3(d.tails[i * 3] / 1e4, d.tails[i * 3 + 1] / 1e4, d.tails[i * 3 + 2] / 1e4));
    }
    // offset of each joint from its parent's joint in rest (parent space == world, rest rotations are identity)
    this.off = this.rest.map((r, i) => (PARENT[i] < 0 ? r.clone() : r.clone().sub(this.rest[PARENT[i]])));
    // rest frame axes for frame based posing: primary = toward tail, secondary = per bone hint
    this.prim = this.rest.map((r, i) => this.tail[i].clone().sub(r).normalize());
    this.sec = [];
    this.restInv = [];
    const m = new THREE.Matrix4();
    for (let i = 0; i < NB; i++) {
      const n = BONE_NAMES[i];
      let hint;
      if (n.startsWith('foot') || n.startsWith('toe')) hint = new V3(0, 1, 0);
      else hint = new V3(0, 0, 1);
      const y = this.prim[i];
      const x = hint.clone().addScaledVector(y, -y.dot(hint)).normalize();
      this.sec.push(x);
      const z = new V3().crossVectors(x, y);
      m.makeBasis(x, y, z);
      this.restInv.push(new Q().setFromRotationMatrix(m).invert());
    }
    const L = (a, b) => this.rest[BI[a]].distanceTo(this.rest[BI[b]]);
    this.thigh = L('thighL', 'shinL');
    this.shin = L('shinL', 'footL');
    this.upper = L('armL', 'foreL');
    this.fore = L('foreL', 'handL');
    this.handLen = this.rest[BI.handL].distanceTo(this.tail[BI.handL]);
    this.pelvisY = this.rest[BI.pelvis].y;
    this.ankleY = this.rest[BI.footL].y;
    // ankle to ball of foot, in rest (forward, up)
    const a = this.rest[BI.footL], t = this.rest[BI.toeL];
    this.footFwd = t.z - a.z;
    this.footUp = a.y - t.y;
    this.footLen = Math.hypot(this.footFwd, this.footUp);
    this.footPitch0 = Math.atan2(this.footUp, this.footFwd);
    this.toeY = t.y;
    this.hipX = this.rest[BI.thighL].x;
    this.shoulderY = this.rest[BI.armL].y;
    this.shoulderX = this.rest[BI.armL].x;
    this.headY = this.rest[BI.head].y;
    this.chestY = this.rest[BI.chest].y;
    this.reach = this.shoulderY + this.upper + this.fore + this.handLen * 0.6;
    // palm centre relative to the wrist in the rest hand frame: along the bone and toward the palm
    this.palmAlong = this.handLen * 0.38;
    this.palmOut = 0.022;
  }

  geometry() {
    if (geoCache[this.key]) return geoCache[this.key];
    const d = this.data;
    const g = new THREE.BufferGeometry();
    const n = d.pos.length / 3;
    const pos = new Float32Array(d.pos.length);
    for (let i = 0; i < pos.length; i++) pos[i] = d.pos[i] / 1e4;
    const nrm = new Float32Array(d.nrm.length);
    for (let i = 0; i < nrm.length; i++) nrm[i] = d.nrm[i] / 127;
    for (let i = 0; i < n; i++) {
      const x = nrm[i * 3], y = nrm[i * 3 + 1], z = nrm[i * 3 + 2];
      const l = Math.hypot(x, y, z) || 1;
      nrm[i * 3] = x / l; nrm[i * 3 + 1] = y / l; nrm[i * 3 + 2] = z / l;
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(d.si), 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(new Uint8Array(d.sw), 4, true));
    g.setAttribute('region', new THREE.BufferAttribute(new Float32Array(d.rg), 1));
    g.setIndex(new THREE.BufferAttribute(n > 65535 ? new Uint32Array(d.idx) : new Uint16Array(d.idx), 1));
    g.computeBoundingSphere();
    g.boundingSphere.radius = 3;
    geoCache[this.key] = g;
    return g;
  }

  makeSkeleton() {
    const bones = [];
    for (let i = 0; i < NB; i++) {
      const b = new THREE.Bone();
      b.name = BONE_NAMES[i];
      b.position.copy(this.off[i]);
      bones.push(b);
      if (PARENT[i] >= 0) bones[PARENT[i]].add(b);
    }
    return bones;
  }
}

// A posed skeleton in world space, written by the animation each tick
export class Pose {
  constructor(rig) {
    this.rig = rig;
    this.q = [];
    this.p = [];
    this.local = new Float32Array(NB * 4);
    for (let i = 0; i < NB; i++) { this.q.push(new Q()); this.p.push(rig.rest[i].clone()); }
    this.root = new V3();
  }
  // world position of joint i from its parent (call in hierarchy order)
  place(i) {
    const par = PARENT[i];
    if (par < 0) return;
    this.p[i].copy(this.rig.off[i]).applyQuaternion(this.q[par]).add(this.p[par]);
  }
  // world rotation of bone i so its rest primary axis points along prim and its secondary toward sec
  frame(i, prim, sec) {
    basis(this.q[i], prim, sec);
    this.q[i].multiply(this.rig.restInv[i]);
  }
  toLocal() {
    const L = this.local;
    for (let i = 0; i < NB; i++) {
      const par = PARENT[i];
      if (par < 0) _q.copy(this.q[i]);
      else _q.copy(this.q[par]).invert().multiply(this.q[i]);
      L[i * 4] = _q.x; L[i * 4 + 1] = _q.y; L[i * 4 + 2] = _q.z; L[i * 4 + 3] = _q.w;
    }
    this.root.copy(this.p[0]);
  }
}
const _q = new Q();
const _bx = new V3(), _by = new V3(), _bz = new V3(), _bm = new THREE.Matrix4();
function basis(out, prim, sec) {
  _by.copy(prim).normalize();
  _bx.copy(sec).addScaledVector(_by, -_by.dot(sec));
  if (_bx.lengthSq() < 1e-9) { _bx.set(1, 0, 0).addScaledVector(_by, -_by.x); }
  _bx.normalize();
  _bz.crossVectors(_bx, _by);
  _bm.makeBasis(_bx, _by, _bz);
  out.setFromRotationMatrix(_bm);
}

// two bone IK: from root a toward target t with lengths l1 l2, bending toward pole. writes mid joint into out
const _d = new V3(), _n = new V3();
export function ik2(a, t, l1, l2, pole, out, endOut) {
  _d.copy(t).sub(a);
  let dist = _d.length();
  const maxR = (l1 + l2) * 0.9995, minR = Math.abs(l1 - l2) + 0.01;
  if (dist < 1e-6) { _d.set(0, -1, 0); dist = minR; }
  _d.divideScalar(dist);
  dist = Math.min(maxR, Math.max(minR, dist));
  const cosA = (l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist);
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  _n.copy(pole).addScaledVector(_d, -_d.dot(pole));
  if (_n.lengthSq() < 1e-9) _n.set(0, 0, 1).addScaledVector(_d, -_d.z);
  _n.normalize();
  out.copy(a).addScaledVector(_d, l1 * cosA).addScaledVector(_n, l1 * sinA);
  if (endOut) endOut.copy(a).addScaledVector(_d, dist);
  return dist;
}
