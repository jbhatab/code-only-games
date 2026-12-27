// Things in the air and ink on the page: arrows, stones, particles, command strokes and the
// shield badges that float over each regiment.
import * as THREE from 'three';
import { PaperBuilder, paperMaterial, rgb } from './paper.js';
import { paintParticles, paintBadges } from './paint.js';
import { PAL, MAX_ARROWS, T_CREW } from './config.js';
import { R_FORMED, R_ROUT, R_BROKEN, R_GONE } from './sim.js';
import { clamp } from './util.js';

const EDGE = rgb('#efe4c8');

// ---- arrows and stones --------------------------------------------------------------------------
function arrowGeo() {
  const B = new PaperBuilder();
  const shaft = rgb('#7b5634'), head = rgb(PAL.gold), fl = rgb('#f1e6cc');
  B.slab([[-0.17, -0.009], [0.17, -0.009], [0.17, 0.009], [-0.17, 0.009]], [0, 0, 0], [1, 0, 0], [0, 1, 0], 0.018, shaft, shaft, {});
  for (const plane of [[0, 1, 0], [0, 0, 1]]) {
    B.slab([[0.16, -0.032], [0.25, 0], [0.16, 0.032]], [0, 0, 0], [1, 0, 0], plane, 0.008, head, EDGE, { gold: 1 });
    B.slab([[-0.17, 0], [-0.09, 0], [-0.12, 0.045], [-0.2, 0.045]], [0, 0, 0], [1, 0, 0], plane, 0.006, fl, EDGE, {});
    B.slab([[-0.17, 0], [-0.2, -0.045], [-0.12, -0.045], [-0.09, 0]], [0, 0, 0], [1, 0, 0], plane, 0.006, fl, EDGE, {});
  }
  return B.build();
}

export class Missiles {
  constructor(scene, sim, world) {
    this.sim = sim; this.world = world;
    const mat = paperMaterial({ key: 'arrow', roughness: 0.7, inkW: 0.004, inkAmt: 0.5 });
    this.arrows = new THREE.InstancedMesh(arrowGeo(), mat, MAX_ARROWS);
    this.arrows.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.arrows.frustumCulled = false;
    this.arrows.castShadow = true;
    this.arrows.count = 0;
    scene.add(this.arrows);
    const rock = new THREE.IcosahedronGeometry(0.2, 0);
    this.stones = new THREE.InstancedMesh(rock, new THREE.MeshStandardMaterial({ color: '#8d8578', roughness: 0.9, flatShading: true }), 12);
    this.stones.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.stones.frustumCulled = false;
    this.stones.castShadow = true;
    this.stones.count = 0;
    scene.add(this.stones);
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._p = new THREE.Vector3();
    this._d = new THREE.Vector3(); this._s = new THREE.Vector3(1, 1, 1); this._x = new THREE.Vector3(1, 0, 0);
  }

  update(time, fx) {
    const A = this.sim.arrows, m = this._m, q = this._q, p = this._p, d = this._d, s = this._s;
    const arr = this.arrows.instanceMatrix.array;
    let n = 0;
    for (let a = 0; a < MAX_ARROWS; a++) {
      const st = A.state[a];
      if (st === 0) continue;
      const dur = A.dur[a];
      let k = st === 2 ? 1 : clamp((time - A.t0[a]) / dur, 0, 1);
      const x = A.x0[a] + (A.x1[a] - A.x0[a]) * k;
      const z = A.z0[a] + (A.z1[a] - A.z0[a]) * k;
      const h = A.h[a];
      let y = A.y0[a] + (A.y1[a] - A.y0[a]) * k + 4 * h * k * (1 - k);
      d.set(A.x1[a] - A.x0[a], (A.y1[a] - A.y0[a]) + 4 * h * (1 - 2 * k), A.z1[a] - A.z0[a]).normalize();
      if (st === 2) {
        // stuck in the page, tail up, sinking slowly as it fades
        const t = A.stuckT[a];
        y += 0.12 - Math.min(0.12, t * 0.02);
        s.setScalar(t > 4 ? Math.max(0.01, 1 - (t - 4)) : 1);
      } else s.setScalar(1);
      q.setFromUnitVectors(this._x, d);
      p.set(x, y, z);
      m.compose(p, q, s);
      m.toArray(arr, n * 16);
      n++;
    }
    this.arrows.count = n;
    this.arrows.instanceMatrix.needsUpdate = true;
    // stones
    const sarr = this.stones.instanceMatrix.array;
    let ns = 0;
    for (const S of this.sim.stones) {
      if (!S.active) continue;
      const k = clamp((time - S.t0) / S.dur, 0, 1);
      const x = S.x0 + (S.x1 - S.x0) * k, z = S.z0 + (S.z1 - S.z0) * k;
      const y = S.y0 + (S.y1 - S.y0) * k + 4 * S.h * k * (1 - k);
      p.set(x, y, z);
      q.setFromAxisAngle(this._x, time * 7);
      s.setScalar(1);
      m.compose(p, q, s);
      m.toArray(sarr, ns * 16);
      ns++;
      if (fx && Math.random() < 0.5) fx.spawn(0, x, y, z, 0, 0.3, 0, 0.7, 0.1, 0.45, 0, 0.75, 0.7, 0.62, 0.35, time);
    }
    this.stones.count = ns;
    this.stones.instanceMatrix.needsUpdate = true;
  }
}

// ---- particles -------------------------------------------------------------------------------------
const PART_VERT = /* glsl */`
  attribute vec4 a0; // x y z birth
  attribute vec4 a1; // vx vy vz life
  attribute vec4 a2; // size0 size1 rot kind(+16 flat)
  attribute vec4 a3; // r g b a
  uniform float uTime;
  uniform vec3 uRight; uniform vec3 uUp;
  varying vec2 vUv; varying vec4 vCol; varying float vT;
  void main() {
    float age = uTime - a0.w;
    float t = age / a1.w;
    float kind = mod(a2.w, 16.0);
    bool onGround = a2.w >= 15.5;
    if (t < 0.0 || t > 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    float grav = (kind > 2.5 && kind < 3.5) || (kind > 5.5 && kind < 6.5) ? -5.0 : (kind < 0.5 || kind > 3.5 && kind < 4.5 ? 0.35 : 0.0);
    vec3 p = a0.xyz + a1.xyz * age + vec3(0.0, 0.5 * grav * age * age, 0.0);
    if (grav < 0.0) p.y = max(p.y, a0.y - 0.3);
    float size = mix(a2.x, a2.y, sqrt(t));
    float ang = a2.z + (kind > 2.5 && kind < 3.5 ? age * 9.0 : 0.0);
    vec2 c = position.xy;
    vec2 rc = vec2(c.x * cos(ang) - c.y * sin(ang), c.x * sin(ang) + c.y * cos(ang)) * size;
    vec3 wp = onGround ? p + vec3(rc.x, 0.0, rc.y) : p + uRight * rc.x + uUp * rc.y;
    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
    float cell = kind;
    vUv = (vec2(mod(cell, 4.0), 1.0 - floor(cell / 4.0)) + position.xy + 0.5) * vec2(0.25, 0.5);
    vCol = a3; vT = t;
  }
`;
const PART_FRAG = /* glsl */`
  uniform sampler2D uTex;
  varying vec2 vUv; varying vec4 vCol; varying float vT;
  void main() {
    float a = texture2D(uTex, vUv).a;
    float fade = smoothstep(0.0, 0.08, vT) * (1.0 - smoothstep(0.6, 1.0, vT));
    float alpha = a * vCol.a * fade;
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(vCol.rgb, alpha);
    #include <colorspace_fragment>
  }
`;

class ParticleSet {
  constructor(scene, tex, cap, blending, uniforms, order) {
    this.cap = cap;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.arrs = [];
    for (const name of ['a0', 'a1', 'a2', 'a3']) {
      const arr = new Float32Array(cap * 4);
      const attr = new THREE.InstancedBufferAttribute(arr, 4);
      attr.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, attr);
      this.arrs.push(attr);
    }
    // everything starts dead
    for (let i = 0; i < cap; i++) { this.arrs[0].array[i * 4 + 3] = -999; this.arrs[1].array[i * 4 + 3] = 1; }
    g.instanceCount = cap;
    const mat = new THREE.ShaderMaterial({
      vertexShader: PART_VERT, fragmentShader: PART_FRAG,
      uniforms: Object.assign({ uTex: { value: tex } }, uniforms),
      transparent: true, depthWrite: false, blending,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
    scene.add(this.mesh);
    this.next = 0;
    this.dirty = false;
  }

  spawn(kind, x, y, z, vx, vy, vz, life, s0, s1, rot, r, g, b, a, birth, flat = false) {
    const i = this.next;
    this.next = (this.next + 1) % this.cap;
    const o = i * 4;
    const A0 = this.arrs[0].array, A1 = this.arrs[1].array, A2 = this.arrs[2].array, A3 = this.arrs[3].array;
    A0[o] = x; A0[o + 1] = y; A0[o + 2] = z; A0[o + 3] = birth;
    A1[o] = vx; A1[o + 1] = vy; A1[o + 2] = vz; A1[o + 3] = life;
    A2[o] = s0; A2[o + 1] = s1; A2[o + 2] = rot; A2[o + 3] = kind + (flat ? 16 : 0);
    A3[o] = r; A3[o + 1] = g; A3[o + 2] = b; A3[o + 3] = a;
    this.dirty = true;
  }

  flush() {
    if (!this.dirty) return;
    for (const a of this.arrs) a.needsUpdate = true;
    this.dirty = false;
  }
}

export class Particles {
  constructor(scene) {
    const tex = new THREE.CanvasTexture(paintParticles());
    this.uniforms = { uTime: { value: 0 }, uRight: { value: new THREE.Vector3(1, 0, 0) }, uUp: { value: new THREE.Vector3(0, 1, 0) } };
    this.soft = new ParticleSet(scene, tex, 1400, THREE.NormalBlending, this.uniforms, 5);
    this.glow = new ParticleSet(scene, tex, 320, THREE.AdditiveBlending, this.uniforms, 6);
  }

  spawn(kind, x, y, z, vx, vy, vz, life, s0, s1, rot, r, g, b, a, birth, flat = false) {
    this.soft.spawn(kind, x, y, z, vx, vy, vz, life, s0, s1, rot, r, g, b, a, birth, flat);
  }
  spark(x, y, z, vx, vy, vz, life, s0, s1, r, g, b, a, birth) {
    this.glow.spawn(2, x, y, z, vx, vy, vz, life, s0, s1, Math.random() * 3, r, g, b, a, birth);
  }

  update(time, camera) {
    this.uniforms.uTime.value = time;
    const e = camera.matrixWorld.elements;
    this.uniforms.uRight.value.set(e[0], e[1], e[2]);
    this.uniforms.uUp.value.set(e[4], e[5], e[6]);
    this.soft.flush();
    this.glow.flush();
  }
}

// ---- ink on the page ---------------------------------------------------------------------------------
const INK_VERT = /* glsl */`
  attribute vec4 aInk;  // u along, v across (-1..1), dash frequency, unused
  attribute vec4 aCol;
  varying vec4 vInk; varying vec4 vCol;
  void main() {
    vInk = aInk; vCol = aCol;
    gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
  }
`;
const INK_FRAG = /* glsl */`
  varying vec4 vInk; varying vec4 vCol;
  float h1(float x) { return fract(sin(x * 127.1) * 43758.5453); }
  void main() {
    float v = abs(vInk.y);
    float rough = (h1(floor(vInk.x * 14.0)) - 0.5) * 0.25;
    float edge = 1.0 - smoothstep(0.55 + rough, 1.0 + rough * 0.5, v);
    float dash = vInk.z > 0.0 ? step(fract(vInk.x * vInk.z), 0.58) : 1.0;
    float a = vCol.a * edge * dash;
    if (a < 0.01) discard;
    gl_FragColor = vec4(vCol.rgb, a);
    #include <colorspace_fragment>
  }
`;

export class InkLayer {
  constructor(scene, world) {
    this.world = world;
    const cap = 12000;
    this.cap = cap;
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(cap * 3);
    this.ink = new Float32Array(cap * 4);
    this.col = new Float32Array(cap * 4);
    this.idx = new Uint16Array(cap * 1.5);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aInk', new THREE.BufferAttribute(this.ink, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aCol', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(new THREE.BufferAttribute(this.idx, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo = g;
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      vertexShader: INK_VERT, fragmentShader: INK_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    scene.add(this.mesh);
    this.nv = 0; this.ni = 0;
    this.c = [0, 0, 0, 0];
  }

  begin() { this.nv = 0; this.ni = 0; if (!this.colors) this.colors = new Map(); }

  color(hex, a) {
    // parsed once per colour, then reused every frame
    let c = this.colors.get(hex);
    if (!c) { c = new THREE.Color(hex); this.colors.set(hex, c); }
    this.c[0] = c.r; this.c[1] = c.g; this.c[2] = c.b; this.c[3] = a;
    return this;
  }

  // a polyline of x,z pairs; w is the half width in page units
  line(pts, n, w, dash = 0, lift = 0.035, taper = true) {
    if (n < 2 || this.nv + n * 2 > this.cap - 8) return;
    const W = this.world;
    let u = 0;
    const base = this.nv;
    for (let i = 0; i < n; i++) {
      const x = pts[i * 2], z = pts[i * 2 + 1];
      const ia = Math.max(0, i - 1), ib = Math.min(n - 1, i + 1);
      let dx = pts[ib * 2] - pts[ia * 2], dz = pts[ib * 2 + 1] - pts[ia * 2 + 1];
      const l = Math.hypot(dx, dz) || 1;
      dx /= l; dz /= l;
      if (i > 0) u += Math.hypot(x - pts[(i - 1) * 2], z - pts[(i - 1) * 2 + 1]);
      // a quill line swells in the middle and thins at its ends
      const t = i / (n - 1);
      const ww = taper ? w * (0.45 + 0.55 * Math.sin(Math.PI * Math.min(1, t * 1.15))) : w;
      const nx = -dz * ww, nz = dx * ww;
      for (let s = -1; s <= 1; s += 2) {
        const px = x + nx * s, pz = z + nz * s;
        const k = this.nv++;
        this.pos[k * 3] = px; this.pos[k * 3 + 1] = W.height(px, pz) + lift; this.pos[k * 3 + 2] = pz;
        this.ink[k * 4] = u; this.ink[k * 4 + 1] = s; this.ink[k * 4 + 2] = dash; this.ink[k * 4 + 3] = 0;
        this.col.set(this.c, k * 4);
      }
      if (i > 0) {
        const a = base + (i - 1) * 2, b = a + 1, c = a + 2, d = a + 3;
        this.idx[this.ni++] = a; this.idx[this.ni++] = c; this.idx[this.ni++] = b;
        this.idx[this.ni++] = b; this.idx[this.ni++] = c; this.idx[this.ni++] = d;
      }
    }
  }

  // a filled triangle arrowhead at (x,z) pointing along (dx,dz)
  head(x, z, dx, dz, s, lift = 0.04) {
    if (this.nv + 3 > this.cap) return;
    const l = Math.hypot(dx, dz) || 1;
    dx /= l; dz /= l;
    const W = this.world;
    const P = [[x + dx * s, z + dz * s], [x - dx * s * 0.6 - dz * s * 0.75, z - dz * s * 0.6 + dx * s * 0.75], [x - dx * s * 0.6 + dz * s * 0.75, z - dz * s * 0.6 - dx * s * 0.75]];
    const base = this.nv;
    for (const [px, pz] of P) {
      const k = this.nv++;
      this.pos[k * 3] = px; this.pos[k * 3 + 1] = W.height(px, pz) + lift; this.pos[k * 3 + 2] = pz;
      this.ink[k * 4] = 0; this.ink[k * 4 + 1] = 0; this.ink[k * 4 + 2] = 0;
      this.col.set(this.c, k * 4);
    }
    this.idx[this.ni++] = base; this.idx[this.ni++] = base + 2; this.idx[this.ni++] = base + 1;
  }

  ring(x, z, r, w, frac = 1, dash = 0, start = 0) {
    const n = Math.max(8, Math.ceil(40 * frac));
    const pts = this.tmp || (this.tmp = new Float32Array(400));
    for (let i = 0; i <= n; i++) {
      const a = start + (i / n) * frac * Math.PI * 2;
      pts[i * 2] = x + Math.cos(a) * r; pts[i * 2 + 1] = z + Math.sin(a) * r;
    }
    this.line(pts, n + 1, w, dash, 0.04, false);
  }

  end() {
    this.geo.setDrawRange(0, this.ni);
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aInk.needsUpdate = true;
    this.geo.attributes.aCol.needsUpdate = true;
    this.geo.index.needsUpdate = true;
    this.mesh.visible = this.ni > 0;
  }
}

// ---- badges --------------------------------------------------------------------------------------------
const BADGE_VERT = /* glsl */`
  attribute vec4 b0; // x y z size
  attribute vec4 b1; // cell, morale, flags (1 selected, 2 routing), pulse
  uniform vec3 uRight; uniform vec3 uUp;
  varying vec2 vUv; varying vec4 vB; varying vec2 vQ;
  void main() {
    vec3 wp = b0.xyz + (uRight * position.x + uUp * position.y) * b0.w;
    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
    float cell = b1.x;
    vQ = position.xy * 2.3;
    vec2 q = position.xy * 1.44 + 0.5;
    vUv = (vec2(mod(cell, 4.0), 1.0 - floor(cell / 4.0)) + q) * vec2(0.25, 0.5);
    vB = b1;
  }
`;
const BADGE_FRAG = /* glsl */`
  uniform sampler2D uTex;
  uniform float uTime;
  varying vec2 vUv; varying vec4 vB; varying vec2 vQ;
  void main() {
    float r = length(vQ);
    float ang = atan(vQ.x, vQ.y);
    float frac = (ang / 6.2831853) + 0.5;
    bool sel = mod(vB.z, 2.0) > 0.5;
    bool rout = mod(floor(vB.z / 2.0), 2.0) > 0.5;
    bool dim = vB.z > 3.5;
    vec4 col = vec4(0.0);
    // morale ring: gold when steady, red when wavering
    float ringW = 0.11;
    float ring = smoothstep(0.86, 0.86 + 0.03, r) * (1.0 - smoothstep(0.86 + ringW - 0.03, 0.86 + ringW, r));
    float on = step(1.0 - vB.y, frac);
    vec3 good = vec3(0.98, 0.78, 0.25), bad = vec3(0.86, 0.12, 0.06);
    vec3 rc = mix(bad, good, smoothstep(0.25, 0.65, vB.y));
    // the morale ring only shows once a regiment wavers
    ring *= smoothstep(0.92, 0.8, vB.y);
    float back = ring * 0.85;
    col = mix(col, vec4(0.17, 0.12, 0.08, 0.9), back);
    col = mix(col, vec4(rc, 1.0), ring * on);
    // the shield emblem
    vec2 uv = vUv;
    if (abs(vQ.x) < 0.8 && abs(vQ.y) < 0.8) {
      vec4 t = texture2D(uTex, uv);
      vec3 tc = t.rgb;
      if (rout) { float l = dot(tc, vec3(0.3, 0.55, 0.15)); tc = mix(tc, vec3(l * 1.2), 0.75); }
      col = mix(col, vec4(tc, 1.0), t.a);
    }
    // a soft gold glow when chosen
    if (sel) {
      // chosen: a bright pulsing gold halo outside the shield
      float pulse = 0.6 + 0.4 * sin(uTime * 7.0);
      float halo = smoothstep(0.78, 0.9, r) * (1.0 - smoothstep(1.02, 1.12, r));
      col = mix(col, vec4(1.0, 0.86, 0.35, 1.0), halo * pulse * (1.0 - col.a * 0.5));
      col.a = max(col.a, halo * pulse);
    }
    if (dim) { col.rgb = mix(col.rgb, vec3(dot(col.rgb, vec3(0.3, 0.55, 0.15))), 0.45); col.a *= 0.6; }
    if (col.a < 0.02) discard;
    gl_FragColor = col;
    #include <colorspace_fragment>
  }
`;

export class Badges {
  constructor(scene) {
    const tex = new THREE.CanvasTexture(paintBadges());
    tex.colorSpace = THREE.SRGBColorSpace;
    const cap = 48;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.b0 = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.b1 = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('b0', this.b0);
    g.setAttribute('b1', this.b1);
    g.instanceCount = 0;
    this.uniforms = { uTex: { value: tex }, uTime: { value: 0 }, uRight: { value: new THREE.Vector3() }, uUp: { value: new THREE.Vector3() } };
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      vertexShader: BADGE_VERT, fragmentShader: BADGE_FRAG, uniforms: this.uniforms,
      transparent: true, depthTest: false, depthWrite: false,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
    scene.add(this.mesh);
    this.geo = g;
    this.cap = cap;
  }

  update(sim, world, view, time, game) {
    const e = view.camera.matrixWorld.elements;
    this.uniforms.uRight.value.set(e[0], e[1], e[2]);
    this.uniforms.uUp.value.set(e[4], e[5], e[6]);
    this.uniforms.uTime.value = time;
    const px = view.width < 600 || view.height < 500 ? 34 : 43;
    const size = px / Math.max(1, view.pxPerUnit) * (1 / Math.max(0.6, Math.sqrt(view.zoom)));
    const b0 = this.b0.array, b1 = this.b1.array;
    let n = 0;
    const show = game.sub !== 'turn' && game.phase !== 'title';
    // when only some of ours are chosen, the others step back (dimmer, smaller)
    let mine = 0, chosen = 0;
    for (const R of sim.regs) if (R.team === 0 && R.alive > 0 && R.state === R_FORMED) { mine++; if (R.selected) chosen++; }
    const subset = chosen > 0 && chosen < mine;
    if (show) {
      for (const R of sim.regs) {
        if (n >= this.cap) break;
        if (R.state === R_GONE || R.alive <= 0 || R.state === R_BROKEN) continue;
        if (R.garrison && R.alive < 3) continue;
        const y = world.height(R.cx, R.cz) + R.perch + (R.type === 2 ? 1.25 : 0.95);
        const dim = subset && R.team === 0 && !R.selected;
        b0[n * 4] = R.cx; b0[n * 4 + 1] = y; b0[n * 4 + 2] = R.cz; b0[n * 4 + 3] = size * (R.garrison ? 0.8 : dim ? 0.82 : 1);
        b1[n * 4] = R.team * 4 + R.type;
        b1[n * 4 + 1] = clamp(R.morale / 100, 0, 1);
        b1[n * 4 + 2] = (R.selected ? 1 : 0) + (R.state === R_ROUT ? 2 : 0) + (dim ? 4 : 0);
        b1[n * 4 + 3] = 0;
        n++;
      }
    }
    this.geo.instanceCount = n;
    this.b0.needsUpdate = true;
    this.b1.needsUpdate = true;
  }
}
