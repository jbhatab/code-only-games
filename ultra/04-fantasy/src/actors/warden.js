// The Old Warden's body: skeleton, procedural posing (springs, two bone IK, look at), the painted skinned
// mesh, and the queries the knight needs to cling to it (a smooth distance field of bone capsules).
import * as THREE from 'three';
import { WARDEN_RIG } from '../gen/warden_rig.js';
import { WARDEN_MESH, WARDEN_LOD } from '../gen/warden_mesh.js';
import { U, worldMaterial, paintGeometry, glowMaterial } from '../render/paint.js';
import { wardenMaterial, wardenDepthMaterial, foliageMaterial } from '../render/materials.js';
import { clamp, lerp, damp, dampAngle, Spring, Spring3, segT, noise1, makeRng } from '../core/math.js';
import { treeGeometry, columnGeometry, rockGeometry, merge, COL, tuftCards, hangCards, bushGeometry, DETAIL } from '../world/geo.js';

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _e = new THREE.Euler();
const UP = new THREE.Vector3(0, 1, 0);
const _E = new THREE.Vector3(), _W = new THREE.Vector3(), _up = new THREE.Vector3();
const _d1 = new THREE.Vector3(), _d2 = new THREE.Vector3();
const _pq = new THREE.Quaternion();

function basisQuat(dir, up, out) {
  const x = _a.copy(dir).normalize();
  const z = _b.copy(x).cross(up);
  if (z.lengthSq() < 1e-8) z.set(0, 0, 1).cross(x);
  z.normalize();
  const y = _v3.copy(z).cross(x).normalize();
  _m.makeBasis(x, y, z);
  return out.setFromRotationMatrix(_m);
}

export class Warden {
  constructor(game) {
    this.game = game;
    this.root = new THREE.Object3D();
    this.root.position.fromArray(WARDEN_RIG.root);
    this.bones = [];
    this.byName = {};
    for (const b of WARDEN_RIG.bones) {
      const head = new THREE.Vector3().fromArray(b.head);
      const tail = new THREE.Vector3().fromArray(b.tail);
      const bone = {
        name: b.name, parent: b.parent ? this.byName[b.parent] : null, head, tail,
        r0: b.r0, r1: b.r1, len: head.distanceTo(tail), restDir: tail.clone().sub(head).normalize(),
        obj: new THREE.Bone(), idx: this.bones.length, climb: WARDEN_RIG.climb.includes(b.name),
        inv: new THREE.Matrix4(), invOk: false, wq: new THREE.Quaternion(), restUp: new THREE.Vector3(0, 1, 0),
        restBasisInv: new THREE.Quaternion(), local: tail.clone().sub(head),
      };
      bone.obj.name = b.name;
      if (bone.parent) {
        bone.obj.position.copy(head).sub(bone.parent.head);
        bone.parent.obj.add(bone.obj);
      } else {
        bone.obj.position.copy(head);
        this.root.add(bone.obj);
      }
      this.bones.push(bone);
      this.byName[b.name] = bone;
    }
    this.B = this.byName;
    // rest up hints so twisting stays steady when we aim bones
    for (const s of ['L', 'R']) {
      const ua = this.B['uarm_' + s], fa = this.B['farm_' + s];
      const S = ua.head, E = ua.tail, W = fa.tail;
      const w = _v.copy(W).sub(S).normalize();
      const e = _v2.copy(E).sub(S);
      const pole = e.sub(w.multiplyScalar(e.dot(w))).normalize();
      ua.restUp.copy(pole);
      fa.restUp.copy(pole);
      ua.restPole = pole.clone();
    }
    for (const b of this.bones) {
      basisQuat(b.restDir, b.restUp, _q);
      b.restBasisInv.copy(_q).invert();
    }
    this.climbIdx = this.bones.filter((b) => b.climb).map((b) => b.idx);
    this.collideIdx = this.bones.filter((b) => !b.name.startsWith('foot') && !b.name.startsWith('shin')).map((b) => b.idx);
    this.caps = new Float32Array(this.bones.length * 8);
    this.prevCaps = new Float32Array(this.bones.length * 8);
    this.glow = new Float32Array(32);
    // a stippled tunnel through the stone between the lens and the knight, so he is never hidden
    this.cut = { a: U.uCutA, b: U.uCutB, r: U.uCutR };
    this.glowTarget = new Float32Array(32);
    this.mountable = [true, true];

    // pose targets written by the brain each tick
    this.tgt = {
      rootPos: this.root.position.clone(), rootYaw: 0,
      lean: 0, roll: 0, twist: 0, crouch: 0,
      look: new THREE.Vector3(0, 0, 0), lookW: 1,
      hands: [0, 1].map(() => ({ pos: new THREE.Vector3(), dir: new THREE.Vector3(0, -0.3, 1), up: new THREE.Vector3(0, 1, 0), curl: 0.3, omega: 2.5, zeta: 1 })),
      poles: [new THREE.Vector3(1, 0.3, -0.6), new THREE.Vector3(-1, 0.3, -0.6)],
      jaw: 0, breathe: 1, shake: 0, shakeBone: -1, walk: 0,
    };
    this.rootSpring = new Spring3(1.4, 1);
    this.rootSpring.set(this.root.position);
    this.yaw = 0;
    this.leanS = new Spring(0, 2.2, 0.8);
    this.rollS = new Spring(0, 2.0, 0.9);
    this.twistS = new Spring(0, 2.0, 0.9);
    this.crouchS = new Spring(0, 2.0, 1);
    this.lookS = new Spring3(2.2, 1);
    this.handS = [new Spring3(2.5, 1), new Spring3(2.5, 1)];
    this.handDir = [new THREE.Vector3(0, -0.3, 1), new THREE.Vector3(0, -0.3, 1)];
    this.curl = [0.3, 0.3];
    this.jawS = new Spring(0, 6, 0.7);
    this.time = 0;
    this.walkPhase = 0;
    this.breath = 0;
    this.seals = WARDEN_RIG.seals.map((s, i) => this._site(s, i));
    this.anchorsDef = WARDEN_RIG.anchors.map((s, i) => this._site(s, i));
    this.eyeGlow = 1;
    this.mouthGlow = 0;
  }

  // a point on the surface of a bone capsule in its local frame
  _site(s, i) {
    const b = this.B[s.bone];
    const d = _v.fromArray(s.dir);
    // on the end cap the site sits where dir points; elsewhere it sits on the side of the capsule
    const perp = s.cap ? d.clone().normalize() : d.clone().sub(b.restDir.clone().multiplyScalar(d.dot(b.restDir))).normalize();
    const r = lerp(b.r0, b.r1, s.t) * (s.horn ? 1.25 : 1.0);
    const local = b.local.clone().multiplyScalar(s.t).addScaledVector(perp, r);
    return {
      i, bone: b, local, nLocal: perp, pos: new THREE.Vector3(), normal: new THREE.Vector3(), horn: !!s.horn,
      hp: 10, maxHp: 10, broken: false, active: false, mesh: null, glow: 0,
    };
  }

  // ---------------------------------------------------------------------------------------------
  build(scene) {
    scene.add(this.root);
    if (WARDEN_MESH) this._buildMesh();
    else this._buildCapsules();
    if (WARDEN_MESH && WARDEN_MESH.props) this._buildProps();
    // eyes and mouth glow
    this.eyeMat = glowMaterial('#ffe9a3', { alpha: 1, intensity: 8 });
    this.eyes = [];
    for (const sx of [-1, 1]) {
      const e = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.eyeMat);
      // (deep in the sockets under the heavy brow)
      e.userData.local = new THREE.Vector3(sx * 2.55, 1.55, 8.9);
      e.renderOrder = 15;
      e.frustumCulled = false;
      scene.add(e);
      this.eyes.push(e);
    }
    this.mouthMat = glowMaterial('#d8ff9a', { alpha: 0, intensity: 6 });
    this.mouth = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.mouthMat);
    this.mouth.frustumCulled = false;
    this.mouth.renderOrder = 15;
    scene.add(this.mouth);
    // seal discs: raised stone plates with burning runes, riding their bones
    this.sealMat = new THREE.ShaderMaterial({
      uniforms: { uTime: U.uTime, uCrack: { value: 0 }, uGlow: { value: 1 }, uNoise: U.uNoise },
      vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform float uTime; uniform float uCrack; uniform float uGlow; uniform sampler2D uNoise;
        varying vec2 vUv;
        void main() {
          vec2 q = (vUv - 0.5) * 2.0;
          float r = length(q);
          float a = atan(q.y, q.x);
          float n = texture(uNoise, vUv * 0.6).r;
          float n2 = texture(uNoise, vUv * 2.3 + 0.37).g;
          // runes cut into the stone: thin grooves that burn from inside, uneven as old carving is
          float w = 0.007 + n2 * 0.007;
          float ring = smoothstep(w * 1.3, 0.0, abs(r - 0.9 - (n - 0.5) * 0.015)) + smoothstep(w, 0.0, abs(r - 0.68 - (n - 0.5) * 0.012));
          float spokes = smoothstep(0.035, 0.0, abs(sin(a * 4.0))) * step(r, 0.68) * step(0.26, r);
          float eye = smoothstep(0.03, 0.0, abs(r - 0.2)) + smoothstep(0.1, 0.0, r) * 0.5;
          float seg = floor((a + 3.1416) / 6.2832 * 24.0);
          float sa = fract((a + 3.1416) / 6.2832 * 24.0);
          float glyph = step(0.35, fract(sin(seg * 91.7) * 437.5)) * step(0.75, r) * step(r, 0.84)
            * (smoothstep(0.04, 0.0, abs(sa - 0.5 - (r - 0.795) * (fract(seg * 0.61) - 0.5) * 6.0)) * step(0.5, fract(seg * 0.37 + r * 3.0))
               + smoothstep(0.008, 0.0, abs(r - 0.795 - (fract(seg * 0.37) - 0.5) * 0.06)) * step(0.15, abs(sa - 0.5)) * step(abs(sa - 0.5), 0.4));
          float crack = step(1.0 - uCrack, fract(sin(floor(a * 3.0 + n * 4.0) * 12.3) * 91.1)) * smoothstep(0.012, 0.0, abs(fract(r * 3.0 + n * 1.7) - 0.5) - 0.004);
          float pulse = 0.7 + 0.3 * sin(uTime * 2.2 + r * 6.0);
          float g = (ring + spokes * 0.7 + eye + glyph * 0.9) * pulse * (0.6 + n * 0.8) + crack * 1.2;
          // a faint ember glow pooled in the carving around the lines
          float pool = smoothstep(1.0, 0.0, r) * 0.04 * (0.5 + n);
          float a2 = (g + pool) * step(r, 1.0) * uGlow;
          vec3 col = mix(vec3(1.0, 0.36, 0.07), vec3(1.0, 0.68, 0.3), clamp(g - 0.8, 0.0, 1.0));
          gl_FragColor = vec4(col * a2 * 1.1, a2);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -6,
      polygonOffsetUnits: -6,
    });
    // a carved drum of stone: bevelled rim, slightly domed face, many sides so it reads round
    const plate = new THREE.LatheGeometry([
      new THREE.Vector2(0.0, 0.62), new THREE.Vector2(2.6, 0.6), new THREE.Vector2(3.0, 0.55), new THREE.Vector2(3.12, 0.42),
      new THREE.Vector2(3.18, 0.2), new THREE.Vector2(3.5, -0.4), new THREE.Vector2(3.85, -1.6),
    ], 48).translate(0, -0.1, 0);
    paintGeometry(plate, new THREE.Color('#9b8e7c'), 0.9, 0.2);
    this.plateMat = worldMaterial({});
    for (const s of this.seals) {
      const g = new THREE.Group();
      const p = new THREE.Mesh(plate, this.plateMat);
      p.position.y = -0.1;
      g.add(p);
      const disc = new THREE.Mesh(new THREE.PlaneGeometry(6.2, 6.2).rotateX(-Math.PI / 2), this.sealMat.clone());
      disc.material.uniforms.uTime = U.uTime;
      disc.material.uniforms.uNoise = U.uNoise;
      disc.position.y = 0.62;
      disc.renderOrder = 16;
      g.add(disc);
      const halo = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), glowMaterial('#ffb347', { alpha: 0.5, intensity: 1.4 }));
      halo.renderOrder = 17;
      halo.frustumCulled = false;
      scene.add(halo);
      s.halo = halo;
      s.disc = disc;
      s.mesh = g;
      g.matrixAutoUpdate = false;
      scene.add(g);
    }
    this.update(0);
  }

  _buildCapsules() {
    const mat = worldMaterial({ shadow: false });
    this.mat = mat;
    for (const b of this.bones) {
      const r = (b.r0 + b.r1) / 2;
      const g = new THREE.CapsuleGeometry(r, Math.max(0.1, b.len), 4, 10);
      paintGeometry(g, new THREE.Color('#a09482'), 0.9, 0.45);
      const m = new THREE.Mesh(g, mat);
      m.position.copy(b.local).multiplyScalar(0.5);
      m.quaternion.setFromUnitVectors(UP, b.restDir);
      b.obj.add(m);
    }
  }

  // Decode one generated body (quantized positions, zigzag index deltas) into a skinned geometry.
  _decode(M) {
    const n = M.count;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (M.pos[i * 3] / 32767) * M.scale[0] + M.offset[0];
      pos[i * 3 + 1] = (M.pos[i * 3 + 1] / 32767) * M.scale[1] + M.offset[1];
      pos[i * 3 + 2] = (M.pos[i * 3 + 2] / 32767) * M.scale[2] + M.offset[2];
    }
    const idx = new Uint32Array(M.idx.length);
    let last = 0;
    for (let i = 0; i < M.idx.length; i++) {
      const z = M.idx[i];
      last += (z & 1) ? -((z + 1) >> 1) : z >> 1;
      idx[i] = last;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aprm', new THREE.BufferAttribute(M.prm, 4, true));
    if (M.cv) g.setAttribute('acv', new THREE.BufferAttribute(M.cv, 1, true));
    else g.setAttribute('acv', new THREE.BufferAttribute(new Uint8Array(n).fill(128), 1, true));
    g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(M.si), 4));
    const sw = new Float32Array(M.sw.length);
    for (let i = 0; i < sw.length; i++) sw[i] = M.sw[i] / 255;
    g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    // the light body carries the full body's normals, so it shades like the pillowed stone
    if (M.nrm) {
      const nr = new Float32Array(n * 3);
      for (let i = 0; i < n * 3; i++) nr[i] = M.nrm[i] / 127;
      g.setAttribute('normal', new THREE.BufferAttribute(nr, 3));
    } else g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }

  _buildMesh() {
    // phones draw the light body; desktops the full one, with the light one casting the shadow
    const lite = this.game && this.game.q && this.game.q.phone && WARDEN_LOD;
    const g = this._decode(lite ? WARDEN_LOD : WARDEN_MESH);
    this.mat = this._skinMaterial();
    const mesh = new THREE.SkinnedMesh(g, this.mat);
    mesh.frustumCulled = false;
    this.root.add(mesh);
    // depth first (desktop), so the stone is shaded once per pixel: the light body sunk a metre inside the
    // full one fills the depth buffer, and every block hidden behind the near surface is never shaded
    let pre = null;
    if (WARDEN_LOD && !lite) {
      // shrunk toward each vertex's own bone, not along its normal: in a crease (an armpit, an elbow)
      // a normal points into the other limb and the light body would poke out through it
      const pg = this._decode(WARDEN_LOD);
      const pp = pg.attributes.position.array, psi = pg.attributes.skinIndex.array;
      const p = new THREE.Vector3(), c = new THREE.Vector3();
      for (let i = 0; i < pp.length / 3; i++) {
        const b = this.bones[psi[i * 4]];
        p.fromArray(pp, i * 3);
        const t = clamp(c.copy(p).sub(b.head).dot(b.restDir) / b.len, 0, 1);
        c.copy(b.head).lerp(b.tail, t);
        const d = p.distanceTo(c);
        // (the face is cut deepest: the sockets go in five metres from the brow's lip, so the head's
        // stand in sinks further, or it would fill them and the sky would show through)
        const deep = b.name === 'head' || b.name === 'jaw';
        p.lerp(c, Math.min(deep ? 4.8 : 2.2, d * (deep ? 0.92 : 0.6)) / Math.max(d, 1e-4));
        p.toArray(pp, i * 3);
      }
      pre = new THREE.SkinnedMesh(pg, wardenDepthMaterial(this.mat));
      pre.frustumCulled = false;
      pre.renderOrder = -5;
      this.root.add(pre);
    }
    let shadow = null;
    if (WARDEN_LOD && !lite) {
      // the light body casts the far shadow; sunk a little inside the full one so its coarser facets never
      // shadow the real surface (false self shadowing reads as shattered glass)
      const sg = this._decode(WARDEN_LOD);
      const sp = sg.attributes.position.array, sn = sg.attributes.normal.array;
      for (let i = 0; i < sp.length; i++) sp[i] -= sn[i] * 0.45;
      shadow = new THREE.SkinnedMesh(sg, this.mat);
      shadow.frustumCulled = false;
      shadow.layers.disableAll();
      this.root.add(shadow);
    }
    // bind with the root at rest so the inverses are the bones' rest frames
    const saved = this.root.position.clone();
    this.root.position.set(0, 0, 0);
    this.root.rotation.set(0, 0, 0);
    this.root.updateMatrixWorld(true);
    const skel = new THREE.Skeleton(this.bones.map((b) => b.obj));
    mesh.bind(skel, new THREE.Matrix4());
    if (pre) pre.bind(skel, new THREE.Matrix4());
    if (shadow) shadow.bind(skel, new THREE.Matrix4());
    this.root.position.copy(saved);
    this.mesh = mesh;
    this.preMesh = pre;
    this.shadowMesh = shadow || mesh;
  }

  // Trees on its shoulders and a ring of broken columns round the seal on its back: they ride the bones
  // and tell the eye how big it is.
  _buildProps() {
    const rng = makeRng(77);
    // (its own dice for the tall grass, so the props drawn from the shared ones keep their shapes)
    const rngT = makeRng(78);
    const byBone = new Map();
    const q = new THREE.Quaternion(), up = new THREE.Vector3();
    const tufts = new Map(), hangs = new Map();
    let ti = 0, hi = 0;
    for (const [kind, bi, x, y, z, nx, ny, nz] of WARDEN_MESH.props) {
      const b = this.bones[bi];
      if (kind === 5) {
        // moss and roots hanging off the ledges (a phone keeps one in four)
        if (DETAIL.lite && (hi++ % 4) !== 0) continue;
        if (!hangs.has(bi)) hangs.set(bi, []);
        hangs.get(bi).push([x - b.head.x, y - b.head.y, z - b.head.z, nx, ny, nz, rng() < 0.35, 2.2 + rng() * rng() * 6]);
        continue;
      }
      if (kind === 3 || kind === 4) {
        // grass and fern in the cracks (a phone keeps one in four)
        if (DETAIL.lite && (ti++ % 4) !== 0) continue;
        if (!tufts.has(bi)) tufts.set(bi, []);
        // (one grass tuft in six has gone to seed and stands twice as tall over the moss)
        const tall = kind === 3 && rngT() < 0.17 ? 1.9 + rngT() * 0.8 : 1;
        tufts.get(bi).push([x - b.head.x, y - b.head.y, z - b.head.z, nx, ny, nz, kind === 3 ? 2 : 3, (kind === 3 ? 0.55 + rng() * 0.45 : 0.7 + rng() * 0.5) * tall]);
        continue;
      }
      let g;
      // (a phone keeps half the bushes)
      if (kind === 6 && DETAIL.lite && (this._bushN = (this._bushN || 0) + 1) % 2 === 0) continue;
      if (kind === 0) g = treeGeometry(rng, 1.15 + rng() * 0.35, rng() < 0.7);
      else if (kind === 1) g = columnGeometry(rng, 3 + rng() * 4.5, 0.85);
      else if (kind === 6) g = bushGeometry(rng, 1.4 + rng() * 0.8);
      else g = rockGeometry(rng, 1.0 + rng() * 0.8, COL.stoneDark);
      up.set(nx, ny, nz).lerp(UP, kind === 1 ? 0.5 : 0.75).normalize();
      q.setFromUnitVectors(UP, up);
      const m = new THREE.Matrix4().compose(new THREE.Vector3(x - b.head.x, y - b.head.y - (kind === 1 ? 0.6 : 0.3), z - b.head.z), q, new THREE.Vector3(1, 1, 1));
      g.applyMatrix4(m);
      if (!byBone.has(bi)) byBone.set(bi, []);
      byBone.get(bi).push(g);
    }
    this.propMat = worldMaterial({ cut: true });
    this.leafMat = foliageMaterial({ wind: 1.6 });
    this.propMeshes = [];
    for (const [bi, list] of byBone) {
      const geo = merge(list);
      const mesh = new THREE.Mesh(geo, this.propMat);
      mesh.frustumCulled = false;
      this.bones[bi].obj.add(mesh);
      this.propMeshes.push(mesh);
      if (geo.userData.leaves) {
        const lm = new THREE.Mesh(geo.userData.leaves, this.leafMat);
        lm.frustumCulled = false;
        lm.userData.foliage = true;
        this.bones[bi].obj.add(lm);
        this.propMeshes.push(lm);
      }
    }
    for (const [bi, sites] of hangs) {
      const hm = new THREE.Mesh(hangCards(rng, sites), this.leafMat);
      hm.frustumCulled = false;
      hm.userData.foliage = true;
      this.bones[bi].obj.add(hm);
      this.propMeshes.push(hm);
    }
    for (const [bi, sites] of tufts) {
      const tm = new THREE.Mesh(tuftCards(rng, sites), this.leafMat);
      tm.frustumCulled = false;
      tm.userData.foliage = true;
      this.bones[bi].obj.add(tm);
      this.propMeshes.push(tm);
    }
  }

  _skinMaterial() {
    return wardenMaterial(this.cut, this.glow);
  }

  // ---------------------------------------------------------------------------------------------
  // Posing. The brain writes this.tgt; we spring toward it and solve the skeleton.
  aim(b, dir, up, parentQ) {
    basisQuat(dir, up, _q);
    b.wq.copy(_q).multiply(b.restBasisInv);
    b.obj.quaternion.copy(parentQ).invert().multiply(b.wq);
  }

  solveArm(side, si) {
    const ua = this.B['uarm_' + side], fa = this.B['farm_' + side], hd = this.B['hand_' + side], fg = this.B['fing_' + side];
    const S = _v.setFromMatrixPosition(ua.obj.matrixWorld);
    const T = this.handS[si].get(_v2);
    const a = ua.len, b = fa.len;
    const D = _a.copy(T).sub(S);
    let d = D.length();
    const dir = D.multiplyScalar(1 / Math.max(d, 1e-4));
    d = clamp(d, Math.abs(a - b) + 0.5, a + b - 0.05);
    const cosA = clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1);
    const sinA = Math.sqrt(1 - cosA * cosA);
    // poles are given in the Warden's own frame: turn them with its body
    const pole = _b.copy(this.tgt.poles[si]).applyAxisAngle(UP, this.yaw);
    pole.sub(_v3.copy(dir).multiplyScalar(pole.dot(dir))).normalize();
    const E = _E.copy(S).addScaledVector(dir, cosA * a).addScaledVector(pole, sinA * a);
    const W = _W.copy(S).addScaledVector(dir, d);
    const pq = this.B['clav_' + side].obj.getWorldQuaternion(_pq);
    const updir = _up.copy(pole);
    this.aim(ua, _d1.copy(E).sub(S), updir, pq);
    this.aim(fa, _d2.copy(W).sub(E), updir, ua.wq);
    // hand: toward the target direction, back of the hand up
    const hd2 = this.handDir[si];
    this.aim(hd, hd2, this.tgt.hands[si].up, fa.wq);
    // fingers curl about the hand's side axis
    _e.set(this.curl[si] * 1.1, 0, 0);
    fg.obj.quaternion.setFromEuler(_e);
  }

  update(dt) {
    this.time += dt;
    const t = this.tgt;
    // root
    this.rootSpring.update(t.rootPos, dt);
    this.rootSpring.get(this.root.position);
    this.yaw = dampAngle(this.yaw, t.rootYaw, 1.2, dt);
    this.root.rotation.set(0, this.yaw, 0);
    // breathing: slow, deep, old
    this.breath += dt * 0.42;
    const br = Math.sin(this.breath * Math.PI * 2) * t.breathe;
    const lean = this.leanS.update(t.lean, dt);
    const roll = this.rollS.update(t.roll, dt);
    const twist = this.twistS.update(t.twist, dt);
    const crouch = this.crouchS.update(t.crouch, dt);
    const B = this.B;
    const sh = t.shake;
    const sx = sh ? noise1(this.time * 7.3) * sh : 0, sy = sh ? noise1(this.time * 6.1 + 40) * sh : 0;
    // walking in the clouds
    if (t.walk > 0) this.walkPhase += dt * 0.55 * t.walk;
    const wk = Math.sin(this.walkPhase * Math.PI * 2) * t.walk;
    B.pelvis.obj.rotation.set(lean * 0.15 - crouch * 0.1, wk * 0.06, roll * 0.4 + wk * 0.04);
    B.spine.obj.rotation.set(lean * 0.4 + br * 0.012 + sx * 0.3, twist * 0.4, roll * 0.3 + sy * 0.2);
    B.chest.obj.rotation.set(lean * 0.45 + br * 0.022 + sx * 0.5, twist * 0.6, roll * 0.3 + sy * 0.4);
    B.chest.obj.scale.setScalar(1 + br * 0.012);
    for (const s of ['L', 'R']) {
      const k = s === 'L' ? 1 : -1;
      B['thigh_' + s].obj.rotation.set(-0.3 * crouch + wk * 0.35 * k, 0, 0);
      B['shin_' + s].obj.rotation.set(0.5 * crouch + Math.max(0, -wk * k) * 0.5, 0, 0);
    }
    this.root.updateMatrixWorld(true);
    // look: neck and head share the turn
    this.lookS.update(t.look, dt);
    this.lookS.get(_v);
    const chestQ = B.chest.obj.getWorldQuaternion(_q2);
    const headPos = _v2.setFromMatrixPosition(B.head.obj.matrixWorld);
    _v.sub(headPos).applyQuaternion(_q.copy(chestQ).invert());
    const yaw = clamp(Math.atan2(_v.x, _v.z), -0.95, 0.95) * t.lookW;
    const pitch = clamp(Math.atan2(-_v.y, Math.hypot(_v.x, _v.z)) - 0.05, -0.7, 0.75) * t.lookW;
    B.neck.obj.rotation.set(pitch * 0.45 + sx * 0.6, yaw * 0.45, sy * 0.3);
    B.head.obj.rotation.set(pitch * 0.55 - this.jawS.x * 0.15 + sx * 0.8, yaw * 0.55, -yaw * 0.12 + sy * 0.5);
    this.jawS.update(t.jaw, dt);
    B.jaw.obj.rotation.set(this.jawS.x * 0.45, 0, 0);
    // shoulders shrug with the hands
    for (let si = 0; si < 2; si++) {
      const h = t.hands[si];
      const hs = this.handS[si];
      hs.omega = h.omega;
      hs.zeta = h.zeta;
      hs.update(h.pos, dt);
      this.handDir[si].lerp(h.dir, 1 - Math.exp(-3 * dt)).normalize();
      this.curl[si] = damp(this.curl[si], h.curl, 4, dt);
      const side = si === 0 ? 'L' : 'R';
      const lift = clamp((hs.y - this.root.position.y - 20) / 30, -0.5, 1);
      B['clav_' + side].obj.rotation.set(0, 0, (si === 0 ? 1 : -1) * lift * 0.22);
    }
    this.root.updateMatrixWorld(true);
    this.solveArm('L', 0);
    this.solveArm('R', 1);
    this.root.updateMatrixWorld(true);
    for (const b of this.bones) b.invOk = false;
    // capsules in world space
    this.prevCaps.set(this.caps);
    for (const b of this.bones) {
      const o = b.idx * 8;
      _v.setFromMatrixPosition(b.obj.matrixWorld);
      _v2.copy(b.local).applyMatrix4(b.obj.matrixWorld);
      this.caps[o] = _v.x; this.caps[o + 1] = _v.y; this.caps[o + 2] = _v.z;
      this.caps[o + 3] = _v2.x; this.caps[o + 4] = _v2.y; this.caps[o + 5] = _v2.z;
      this.caps[o + 6] = b.r0; this.caps[o + 7] = b.r1;
    }
    // glow eases toward its target
    for (let i = 0; i < this.bones.length; i++) this.glow[i] = damp(this.glow[i], this.glowTarget[i], 5, dt);
    for (const s of this.seals) this._placeSite(s);
    for (const s of this.anchorsDef) this._placeSite(s);
  }

  _placeSite(s) {
    s.pos.copy(s.local).applyMatrix4(s.bone.obj.matrixWorld);
    s.normal.copy(s.nLocal).transformDirection(s.bone.obj.matrixWorld);
  }

  // Visual only: seal plates, eyes and mouth follow their bones.
  syncVisuals(camera) {
    for (const s of this.seals) {
      if (!s.mesh) continue;
      s.mesh.visible = !s.broken && s.active !== 'hidden';
      _q.setFromUnitVectors(UP, s.normal);
      _v.copy(s.pos).addScaledVector(s.normal, -0.2);
      s.mesh.matrix.compose(_v, _q, _v2.set(1, 1, 1));
      s.mesh.matrixWorldNeedsUpdate = true;
      const u = s.disc.material.uniforms;
      u.uCrack.value = 1 - s.hp / s.maxHp;
      u.uGlow.value = s.active ? 1.2 + s.glow : 0.35;
      s.halo.visible = s.mesh.visible && s.active;
      s.halo.position.copy(s.pos).addScaledVector(s.normal, 1.2);
      s.halo.quaternion.copy(camera.quaternion);
      const hs = 4.5 + Math.sin(this.time * 3) * 0.4 + s.glow * 4;
      s.halo.scale.set(hs, hs, 1);
    }
    const head = this.B.head.obj.matrixWorld;
    for (const e of this.eyes) {
      e.position.copy(e.userData.local).applyMatrix4(head);
      e.quaternion.copy(camera.quaternion);
      const s = 2.1 * this.eyeGlow;
      e.scale.set(s, s * 0.34, 1);
      e.visible = this.eyeGlow > 0.02;
    }
    this.eyeMat.uniforms.uAlpha.value = Math.min(1, this.eyeGlow);
    this.mouth.position.set(0, -1.5, 8.5).applyMatrix4(this.B.jaw.obj.matrixWorld);
    this.mouth.quaternion.copy(camera.quaternion);
    const ms = 2 + this.mouthGlow * 9;
    this.mouth.scale.set(ms, ms, 1);
    this.mouthMat.uniforms.uAlpha.value = this.mouthGlow;
    this.mouth.visible = this.mouthGlow > 0.01;
  }

  // ---------------------------------------------------------------------------------------------
  // Queries for clinging. Distances are to the surface of the smooth union of the climbable capsules.
  capDist(i, x, y, z) {
    const c = this.caps, o = i * 8;
    const t = segT(c[o], c[o + 1], c[o + 2], c[o + 3], c[o + 4], c[o + 5], x, y, z);
    const px = c[o] + (c[o + 3] - c[o]) * t, py = c[o + 1] + (c[o + 4] - c[o + 1]) * t, pz = c[o + 2] + (c[o + 5] - c[o + 2]) * t;
    return Math.hypot(x - px, y - py, z - pz) - (c[o + 6] + (c[o + 7] - c[o + 6]) * t);
  }

  sdf(x, y, z) {
    let d = 1e9;
    const k = 2.2;
    let best = -1, bd = 1e9;
    for (let j = 0; j < this.climbIdx.length; j++) {
      const i = this.climbIdx[j];
      const di = this.capDist(i, x, y, z);
      if (di < bd) { bd = di; best = i; }
      const h = Math.max(k - Math.abs(d - di), 0) / k;
      d = Math.min(d, di) - h * h * k * 0.25;
    }
    this.nearest = best;
    return d;
  }

  normalAt(p, out) {
    const e = 0.2;
    const x = p.x, y = p.y, z = p.z;
    const a = this.sdf(x + e, y - e, z - e), b = this.sdf(x - e, y - e, z + e);
    const c = this.sdf(x - e, y + e, z - e), d = this.sdf(x + e, y + e, z + e);
    out.set(a - b - c + d, -a - b + c + d, -a + b - c + d);
    if (out.lengthSq() < 1e-10) out.set(0, 1, 0);
    return out.normalize();
  }

  // Pull p onto the climbable surface. Returns the distance it had to travel.
  project(p, n) {
    let moved = 0;
    for (let i = 0; i < 3; i++) {
      const d = this.sdf(p.x, p.y, p.z);
      this.normalAt(p, n);
      p.addScaledVector(n, -d);
      moved += Math.abs(d);
      if (Math.abs(d) < 0.01) break;
    }
    return moved;
  }

  boneInv(b) {
    if (!b.invOk) {
      b.inv.copy(b.obj.matrixWorld).invert();
      b.invOk = true;
    }
    return b.inv;
  }

  toLocal(bi, p, out) {
    return out.copy(p).applyMatrix4(this.boneInv(this.bones[bi]));
  }
  toWorld(bi, local, out) {
    return out.copy(local).applyMatrix4(this.bones[bi].obj.matrixWorld);
  }

  // Velocity of a body point since the last tick (for throwing the knight off).
  pointVelocity(bi, local, dt, out) {
    out.copy(local).applyMatrix4(this.bones[bi].obj.matrixWorld);
    return out;
  }

  // Keep a walker on the ground out of the body. Returns the bone touched or -1.
  pushOut(p, r) {
    let touched = -1;
    for (const i of this.collideIdx) {
      const c = this.caps, o = i * 8;
      const t = segT(c[o], c[o + 1], c[o + 2], c[o + 3], c[o + 4], c[o + 5], p.x, p.y + 0.9, p.z);
      const px = c[o] + (c[o + 3] - c[o]) * t, py = c[o + 1] + (c[o + 4] - c[o + 1]) * t, pz = c[o + 2] + (c[o + 5] - c[o + 2]) * t;
      const rr = c[o + 6] + (c[o + 7] - c[o + 6]) * t + r;
      const dx = p.x - px, dy = p.y + 0.9 - py, dz = p.z - pz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < rr * rr) {
        const h = Math.hypot(dx, dz);
        if (h < 1e-4) continue;
        // only push sideways: the knight's feet stay on the ground
        const need = Math.sqrt(Math.max(0, rr * rr - dy * dy));
        if (h < need) {
          p.x = px + (dx / h) * need;
          p.z = pz + (dz / h) * need;
          touched = i;
        }
      }
    }
    return touched;
  }

  // world position of a named bone's head
  bonePos(name, out) {
    return out.setFromMatrixPosition(this.B[name].obj.matrixWorld);
  }
  headPos(out) {
    return out.set(0, 0, 4).applyMatrix4(this.B.head.obj.matrixWorld);
  }
  mouthPos(out) {
    return out.set(0, -1.5, 8.5).applyMatrix4(this.B.jaw.obj.matrixWorld);
  }
}
