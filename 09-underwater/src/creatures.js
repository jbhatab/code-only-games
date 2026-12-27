// Creature looks: procedural bodies, instanced drawing with shader animation,
// spine skinned eels, drifters and the leviathan.
import * as THREE from 'three';
import { U, GLSL_COMMON, GLSL_FRAG, isPhone } from './gfx.js';
import { Builder, instanced, rgb, mixc } from './mesh.js';
import { eco, leviRadius } from './eco.js';

// --------------------------------------------------------------------------
// Shared creature shading
const CREATURE_VS = (deform) => GLSL_COMMON + /* glsl */`
  attribute vec4 color;
  attribute vec2 aux;
  attribute vec4 iPos;
  attribute vec4 iDir;
  attribute vec4 iAnim;
  varying vec3 vW; varying vec3 vN; varying vec4 vC; varying float vGlow; varying vec2 vAux;
  void main() {
    vec3 p = position; vec3 n = normal;
    float ph = iAnim.x, amp = iAnim.y, glow = iAnim.z, ex = iAnim.w;
    ${deform}
    vec3 f = normalize(iDir.xyz + vec3(0.0, 0.0, 1e-5));
    vec3 up0 = abs(f.y) > 0.97 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
    vec3 bR = normalize(cross(up0, f));
    vec3 bU = cross(f, bR);
    float cr = cos(iDir.w), sr = sin(iDir.w);
    vec3 r2 = bR * cr + bU * sr; vec3 u2 = bU * cr - bR * sr;
    mat3 B = mat3(r2, u2, f);
    vec3 w = iPos.xyz + B * (p * iPos.w);
    vW = w; vN = B * n; vC = color; vGlow = glow; vAux = aux;
    gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
  }`;

const CREATURE_FS = (extra = '') => GLSL_FRAG + /* glsl */`
  uniform float uSilver; uniform float uRim; uniform float uAlpha; uniform vec3 uGlowCol;
  varying vec3 vW; varying vec3 vN; varying vec4 vC; varying float vGlow; varying vec2 vAux;
  void main() {
    vec3 n = normalize(vN);
    vec3 V = normalize(uCamPos - vW);
    // two-sided: always shade the side we can see
    if (dot(n, V) < 0.0) n = -n;
    vec3 alb = vC.rgb;
    vec3 sd = normalize(vec3(0.25, 1.0, 0.15));
    vec3 s = sunAt(vW.y);
    float ndl = dot(n, sd);
    vec3 light = s * (max(ndl, 0.0) * 0.85 + 0.15) + skyAmbient(vW.y, n.y) * 1.2;
    float inCone;
    light += lampAt(vW, n, inCone) * 1.25 + pointLights(vW, n);
    vec3 col = alb * light;
    float fres = pow(1.0 - max(dot(n, V), 0.0), 3.0);
    vec3 R = reflect(-V, n);
    vec3 env = fogColor(R) * (0.6 + max(R.y, 0.0) * 2.5);
    col += env * uSilver * (0.25 + fres) * (0.5 + 0.5 * alb.g);
    col += fogColor(-V) * fres * uRim * 1.4 + s * fres * uRim * 0.4 * max(n.y + 0.3, 0.0) + vec3(0.012, 0.035, 0.05) * fres * uRim;
    col += (vC.a > 0.0 ? alb * uGlowCol : vec3(0.0)) * vC.a * (0.35 + vGlow) * 2.2;
    ${extra}
    // the Lantern's answer lights every creature it passes
    if (uWave.w > 0.0) {
      float wd = length(vW - uWave.xyz) - uWave.w;
      float inside = 1.0 - smoothstep(-25.0, 2.0, wd);
      float front = exp(-abs(wd) * 0.12);
      col += vec3(0.25, 0.85, 1.0) * (fres * 1.2 + 0.03) * (inside * 0.5 + front * 1.2) + alb * uGlowCol * vC.a * (inside * 0.35 + front * 0.9);
    }
    float a = uAlpha < 1.0 ? mix(uAlpha, 1.0, fres) : 1.0;
    gl_FragColor = vec4(finalize(water(col, vW)), a);
  }`;

function creatureMaterial(deform, opt = {}) {
  return new THREE.ShaderMaterial({
    uniforms: { ...U, uSilver: { value: opt.silver || 0 }, uRim: { value: opt.rim || 0.2 }, uAlpha: { value: opt.alpha || 1 }, uGlowCol: { value: new THREE.Vector3(...(opt.glowCol || [1, 1, 1])) } },
    vertexShader: CREATURE_VS(deform),
    fragmentShader: CREATURE_FS(opt.extra || ''),
    side: THREE.DoubleSide,
    transparent: !!opt.transparent,
    depthWrite: !opt.transparent,
    blending: opt.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
}

// A drawable herd: one instanced draw call per species.
class Herd {
  constructor(geo, mat, cap) {
    const { geo: g, attrs } = instanced(geo, cap, [['iPos', 4], ['iDir', 4], ['iAnim', 4]]);
    this.geo = g; this.a = attrs; this.cap = cap; this.n = 0;
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.tris = geo.index.count / 3;
  }
  begin() { this.n = 0; }
  push(x, y, z, s, fx, fy, fz, roll, a0, a1, a2, a3) {
    if (this.n >= this.cap) return;
    const i = this.n++ * 4;
    const P = this.a.iPos.array, D = this.a.iDir.array, A = this.a.iAnim.array;
    P[i] = x; P[i + 1] = y; P[i + 2] = z; P[i + 3] = s;
    D[i] = fx; D[i + 1] = fy; D[i + 2] = fz; D[i + 3] = roll;
    A[i] = a0; A[i + 1] = a1; A[i + 2] = a2; A[i + 3] = a3;
  }
  end() {
    this.geo.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    for (const k of ['iPos', 'iDir', 'iAnim']) {
      const at = this.a[k];
      at.clearUpdateRanges();
      at.addUpdateRange(0, this.n * 4);
      at.needsUpdate = true;
    }
  }
}

// --------------------------------------------------------------------------
// Bodies
function fishBody(o) {
  const b = new Builder();
  const L = 1;
  const rings = o.rings.map(([z, h, w]) => ({ z, rx: w, ry: h, oy: 0 }));
  b.lathe(rings, o.seg || 6, (k, ang) => {
    const s = Math.sin(ang); // +1 top, -1 belly
    let c = s > 0.25 ? mixc(o.side, o.back, (s - 0.25) / 0.75) : mixc(o.side, o.belly, Math.min(1, (0.25 - s) / 0.9));
    if (o.stripe && Math.abs(s - 0.1) < 0.2 && k > 1 && k < rings.length - 2) c = o.stripe;
    if (o.photo && s < -0.55 && k > 1 && k < rings.length - 2) c = o.photo;
    if (k === 1 && o.eye && Math.abs(s - 0.25) < 0.4 && Math.abs(Math.cos(ang)) > 0.6) c = o.eye;
    return c;
  }, (R) => (rings[0].z - R.z) / (rings[0].z - rings[rings.length - 1].z));
  const tz = rings[rings.length - 1].z;
  const aux = (p) => Math.min(1.25, (rings[0].z - p[2]) / (rings[0].z - tz));
  if (o.tail) {
    const t = o.tail;
    b.fin([[0, 0, tz + 0.04], [0, t[0], tz - t[1]], [0, 0, tz - t[1] * t[2]]], o.fin, aux, [1, 0, 0]);
    b.fin([[0, 0, tz + 0.04], [0, 0, tz - t[1] * t[2]], [0, -t[0], tz - t[1]]], o.fin, aux, [1, 0, 0]);
  }
  if (o.dorsal) {
    const d = o.dorsal;
    b.fin([[0, d[1] * 0.6, d[0]], [0, d[1] * 0.6 + d[2], d[0] - d[3] * 0.3], [0, d[1] * 0.6, d[0] - d[3]]], o.fin, aux, [1, 0, 0]);
  }
  if (o.pect) {
    const pz = o.pect[0], ps = o.pect[1];
    for (const sx of [-1, 1]) b.fin([[sx * o.rings[2][2] * 0.9, -0.02, pz], [sx * (o.rings[2][2] + ps), -ps * 0.6, pz - ps * 0.8], [sx * o.rings[2][2] * 0.9, -0.03, pz - ps * 0.6]], o.fin, aux);
  }
  return b.build();
}

const FISH_WAVE = /* glsl */`
  float u = clamp(aux.x, 0.0, 1.3);
  float wv = sin(u * 5.0 - ph) * (0.02 + u * u * 0.13) * amp;
  p.x += wv;
  n.x -= cos(u * 5.0 - ph) * u * 0.6 * amp;
`;

function makeGlint() {
  const geo = fishBody({
    rings: [[0.5, 0.02, 0.015], [0.43, 0.07, 0.04], [0.28, 0.13, 0.06], [0.08, 0.145, 0.065], [-0.14, 0.105, 0.048], [-0.32, 0.045, 0.022], [-0.4, 0.028, 0.013]],
    seg: isPhone ? 5 : 6,
    back: rgb('#2f5164'), side: rgb('#c9d9de'), belly: rgb('#f2f6f2'), stripe: rgb('#e8c35c'), fin: rgb('#9fb8bf'), eye: rgb('#10161a'),
    tail: [0.17, 0.2, 0.55], dorsal: [0.12, 0.14, 0.08, 0.2], pect: [0.25, 0.1],
  });
  const n = eco.glint.reduce((a, s) => a + s.n, 0);
  return new Herd(geo, creatureMaterial(FISH_WAVE, { silver: 1.1, rim: 0.25 }), n);
}
function makeHatchet() {
  const geo = fishBody({
    rings: [[0.5, 0.03, 0.02], [0.42, 0.14, 0.035], [0.26, 0.27, 0.045], [0.05, 0.26, 0.045], [-0.15, 0.15, 0.035], [-0.3, 0.06, 0.02], [-0.38, 0.035, 0.012]],
    seg: isPhone ? 5 : 6,
    back: rgb('#22303e'), side: rgb('#b9c8d4'), belly: rgb('#dfe9f0'), photo: rgb('#7ff2ff', 1), fin: rgb('#8fa6b5'), eye: rgb('#0b1013'),
    tail: [0.14, 0.17, 0.5], dorsal: [0.1, 0.42, 0.06, 0.16],
  });
  const n = eco.hatch.reduce((a, s) => a + s.n, 0);
  return new Herd(geo, creatureMaterial(FISH_WAVE, { silver: 1.0, rim: 0.3, glowCol: [0.6, 1.4, 1.6] }), n);
}
function makeSpear() {
  const geo = fishBody({
    rings: [[0.5, 0.012, 0.012], [0.42, 0.035, 0.03], [0.32, 0.06, 0.045], [0.15, 0.075, 0.055], [-0.05, 0.07, 0.05], [-0.25, 0.05, 0.035], [-0.4, 0.025, 0.016], [-0.44, 0.02, 0.012]],
    seg: 7,
    back: rgb('#3b4d4a'), side: rgb('#8fa3a0'), belly: rgb('#dfe5df'), fin: rgb('#c9b36a'), eye: rgb('#e8e0a0'),
    tail: [0.16, 0.18, 0.5], dorsal: [0.05, 0.12, 0.09, 0.12], pect: [0.24, 0.08],
  });
  return new Herd(geo, creatureMaterial(FISH_WAVE.replace('0.13', '0.09'), { silver: 0.55, rim: 0.2 }), 8);
}

function makePuff() {
  const b = new Builder();
  const body = rgb('#e9c46a'), spot = rgb('#6d4c2a'), belly = rgb('#f4efd8');
  b.blob(0, 0, 0, 0.5, 2, (x, y, z) => 1 + 0.06 * Math.sin(x * 9) * Math.sin(z * 7), (x, y, z) => {
    const s = Math.sin(x * 21) * Math.sin(y * 17) * Math.sin(z * 19);
    return y < -0.15 ? belly : s > 0.35 ? spot : body;
  }, 0.9, 0.85, 1.05);
  // spines, marked with aux = 1 so the shader can push them out when puffed
  for (let k = 0; k < 26; k++) {
    const a = k * 2.4, yy = ((k * 0.618) % 1) * 1.6 - 0.8;
    const r = Math.sqrt(1 - yy * yy);
    const nx = Math.cos(a) * r, ny = yy, nz = Math.sin(a) * r;
    const bx = nx * 0.44, by = ny * 0.4, bz = nz * 0.5;
    const tx = -nz, tz = nx;
    const s = b.count;
    b.vert(bx + tx * 0.04, by, bz + tz * 0.04, nx, ny, nz, body, 1);
    b.vert(bx - tx * 0.04, by, bz - tz * 0.04, nx, ny, nz, body, 1);
    b.vert(bx + nx * 0.18, by + ny * 0.18, bz + nz * 0.18, nx, ny, nz, rgb('#fff1c0'), 2);
    b.tri(s, s + 1, s + 2); b.tri(s, s + 2, s + 1);
  }
  // eyes
  for (const sx of [-1, 1]) b.blob(sx * 0.3, 0.12, 0.3, 0.1, 1, null, () => rgb('#101010'));
  b.fin([[0, 0, -0.45], [0, 0.18, -0.72], [0, -0.18, -0.72]], rgb('#e0b85a'), () => 0, [1, 0, 0]);
  const geo = b.build();
  const deform = /* glsl */`
    float puff = ex;
    p *= 1.0 + puff * 0.55 * step(aux.x, 0.5);
    if (aux.x > 0.5) p += normalize(n) * puff * (0.25 + (aux.x - 1.0) * 0.25);
    p.z += sin(ph) * 0.015;
    if (p.z < -0.4) p.x += sin(ph * 2.0) * 0.06 * (1.0 - puff);
  `;
  return new Herd(geo, creatureMaterial(deform, { rim: 0.2 }), 12);
}

function makeSkate() {
  const b = new Builder();
  const top = rgb('#b9a682'), dots = rgb('#8b7a5c'), under = rgb('#e8e4d6');
  const N = 8;
  // flat diamond disc, built as a lathe squashed flat (aux = |x| for flapping)
  const rings = [];
  for (let k = 0; k <= N; k++) {
    const t = k / N;
    const z = 0.55 - t * 1.0;
    const w = Math.sin(Math.pow(t, 0.8) * Math.PI) * 0.62 + 0.01;
    rings.push({ z, rx: w, ry: 0.06 * Math.sin(t * Math.PI) + 0.01 });
  }
  b.lathe(rings, 8, (k, ang) => {
    const s = Math.sin(ang);
    return s < -0.2 ? under : ((k * 3 + Math.round(ang * 3)) % 5 === 0 ? dots : top);
  }, (R) => 0);
  // fix aux to be |x| for wing flapping
  for (let v = 0; v < b.count; v++) b.a[v * 2] = Math.abs(b.p[v * 3]);
  // tail
  const s = b.count;
  b.strip([[0, 0, -0.45], [0, 0.01, -0.8], [0, 0.02, -1.15]], [[0.03, 0, 0], [0.02, 0, 0], [0.005, 0, 0]], top, () => 0);
  const geo = b.build();
  const deform = /* glsl */`
    float wing = aux.x;
    p.y += sin(ph - wing * 2.5) * wing * amp * 0.45;
    p.y *= 1.0 - ex * 0.5;
  `;
  const extra = /* glsl */`
    col = mix(col, vec3(0.0), 0.0);
  `;
  return new Herd(geo, creatureMaterial(deform, { rim: 0.1, extra }), 8);
}

function makeEel() {
  const b = new Builder();
  const c1 = rgb('#f0e6c8'), c2 = rgb('#3a3a32');
  const rings = [];
  const N = 10;
  for (let k = 0; k <= N; k++) {
    const t = k / N; // 0 head (top) .. 1 bottom
    rings.push({ z: 1 - t, rx: 0.035 + (t < 0.12 ? (0.12 - t) * 0.15 : 0), ry: 0.035 + (t < 0.12 ? (0.12 - t) * 0.12 : 0) });
  }
  b.lathe(rings, 5, (k) => (k % 3 === 1 ? c2 : c1), (R) => R.z, true, false);
  for (const sx of [-1, 1]) b.blob(sx * 0.03, 0.01, 0.97, 0.014, 0, null, () => rgb('#050505'));
  const geo = b.build();
  // template points along +z (up when drawn); aux.x = height fraction
  const deform = /* glsl */`
    float h = clamp(p.z, 0.0, 1.0);
    float e = ex;
    p.z = p.z * e;
    p.x += sin(ph + h * 3.0) * 0.12 * h * e + iAnim.z * h * h * e;
    p.y += cos(ph * 0.7 + h * 2.0) * 0.06 * h * e + iAnim.y * h * h * e;
  `;
  const m = creatureMaterial(deform, { rim: 0.15 });
  const herd = new Herd(geo, m, eco.eels.length);
  return herd;
}

function makeRay() {
  const b = new Builder();
  const top = rgb('#273548'), under = rgb('#d9e4ea'), rim = rgb('#8ff6ff', 1), spot = rgb('#c8f6ff', 0.6);
  // a wide manta: lathe across x (span) as a flat wing
  const N = 14;
  for (let side = -1; side <= 1; side += 2) {
    const s0 = b.count;
    for (let k = 0; k <= N; k++) {
      const t = k / N;
      const x = side * t * 1.25;
      const front = 0.42 - t * t * 0.55 + Math.sin(t * Math.PI) * 0.1;
      const back = -0.2 - t * 0.05 + t * t * 0.22;
      const th = 0.09 * (1 - t) + 0.005;
      const isRim = k >= N - 1;
      b.vert(x, th, front, 0, 1, 0.1, isRim ? rim : top, Math.abs(x));
      b.vert(x, th * 0.8, (front + back) * 0.5, 0, 1, 0, (k % 4 === 2 && k < N - 2) ? spot : top, Math.abs(x));
      b.vert(x, 0, back, 0, 1, -0.2, isRim ? rim : top, Math.abs(x));
      b.vert(x, -th * 0.7, (front + back) * 0.5, 0, -1, 0, under, Math.abs(x));
    }
    for (let k = 0; k < N; k++) {
      const a = s0 + k * 4, c = a + 4;
      const q = (i, j, l, m) => (side > 0 ? b.quad(i, j, l, m) : b.quad(i, m, l, j));
      q(a, c, c + 1, a + 1); q(a + 1, c + 1, c + 2, a + 2);
      q(a + 2, c + 2, c + 3, a + 3); q(a + 3, c + 3, c, a);
    }
  }
  // cephalic fins and tail
  for (const sx of [-1, 1]) b.fin([[sx * 0.12, 0.02, 0.4], [sx * 0.2, 0.0, 0.62], [sx * 0.08, -0.03, 0.42]], top, () => 0.15);
  b.strip([[0, 0, -0.2], [0, 0.02, -0.7], [0, 0.04, -1.3]], [[0.03, 0, 0], [0.02, 0, 0], [0.004, 0, 0]], top, () => 0);
  const geo = b.build();
  const deform = /* glsl */`
    float wing = aux.x;
    float fl = sin(ph - wing * 1.6);
    p.y += fl * wing * wing * 0.55 * amp;
    p.z += cos(ph - wing * 1.6) * wing * 0.05;
  `;
  return new Herd(geo, creatureMaterial(deform, { rim: 0.35, glowCol: [0.6, 1.3, 1.5] }), 6);
}

function makeJelly() {
  const b = new Builder();
  const bell = rgb('#8fd8ff', 0.25), core = rgb('#ffd2f4', 1), rim = rgb('#a8fff6', 1), arm = rgb('#ffb8e8', 0.5);
  // bell: lathe along +z, drawn pointing up (forward = up)
  const rings = [];
  const N = 8;
  for (let k = 0; k <= N; k++) {
    const t = k / N;
    const ang = t * Math.PI * 0.55;
    rings.push({ z: Math.cos(ang) * 0.5, rx: Math.sin(ang) * 0.6 + 0.01, ry: Math.sin(ang) * 0.6 + 0.01 });
  }
  b.lathe(rings, 12, (k) => (k === N ? rim : k < 3 ? mixc(bell, core, 0.3) : bell), (R) => 0.5 - R.z, true, false);
  // inner core glow
  b.blob(0, 0, 0.18, 0.18, 1, null, () => core);
  // oral arms: frilly ribbons hanging down (-z), and trailing tentacles
  for (let a = 0; a < 4; a++) {
    const ang = a * Math.PI / 2 + 0.4;
    const cx = Math.cos(ang) * 0.12, cy = Math.sin(ang) * 0.12;
    const pts = [], hw = [];
    for (let k = 0; k < 6; k++) { pts.push([cx, cy, 0.05 - k * 0.22]); hw.push([Math.cos(ang + 1.57) * 0.07 * (1 - k / 7), Math.sin(ang + 1.57) * 0.07 * (1 - k / 7), 0]); }
    b.strip(pts, hw, arm, (k) => 0.5 + k * 0.25);
  }
  for (let a = 0; a < 10; a++) {
    const ang = a / 10 * Math.PI * 2;
    const cx = Math.cos(ang) * 0.56, cy = Math.sin(ang) * 0.56;
    const pts = [], hw = [];
    for (let k = 0; k < 9; k++) { pts.push([cx * (1 - k * 0.03), cy * (1 - k * 0.03), -0.05 - k * 0.38]); hw.push([0.008, 0.008, 0]); }
    b.strip(pts, hw, rgb('#c8fbff', 0.6), (k) => 0.5 + k * 0.4);
  }
  const geo = b.build();
  const deform = /* glsl */`
    float d = aux.x;
    float pulse = pow(0.5 + 0.5 * sin(ph * 6.2831), 2.0);
    if (d <= 0.5) { float k = d / 0.5; p.xy *= 1.0 - pulse * 0.18 * k; p.z += pulse * 0.08 * k; }
    else { p.x += sin(uTime * 1.3 + d * 1.7 + ph * 3.0) * 0.12 * (d - 0.5); p.y += cos(uTime * 1.1 + d * 1.3) * 0.12 * (d - 0.5); p.xy *= 1.0 - pulse * 0.1; }
  `;
  return new Herd(geo, creatureMaterial(deform, { rim: 0.6, alpha: 0.55, transparent: true, glowCol: [0.8, 1.2, 1.5] }), eco.jellies.length);
}

function makeAngler() {
  const b = new Builder();
  const skin = rgb('#2a2320'), skin2 = rgb('#3b302a'), tooth = rgb('#e9e3d0'), lure = rgb('#ffe9a8', 1), eye = rgb('#9fe7ff', 0.4);
  // big head + body
  const rings = [[0.55, 0.05, 0.05], [0.48, 0.3, 0.32], [0.3, 0.42, 0.42], [0.05, 0.36, 0.36], [-0.25, 0.22, 0.2], [-0.5, 0.1, 0.08], [-0.6, 0.05, 0.04]].map(([z, h, w]) => ({ z, rx: w, ry: h }));
  b.lathe(rings, 10, (k, ang) => (Math.sin(ang) < -0.3 ? skin2 : skin), (R) => 0);
  // lower jaw (aux.y marks jaw = 1): a wide scoop under the head
  const s0 = b.count;
  const jaw = [];
  for (let k = 0; k <= 8; k++) {
    const a = (k / 8 - 0.5) * Math.PI * 0.9;
    const x = Math.sin(a) * 0.36, z = 0.25 + Math.cos(a) * 0.3;
    jaw.push(b.vert(x, -0.28, z, 0, -1, 0.3, skin2, 0, 1));
    jaw.push(b.vert(x * 0.9, -0.1, z * 0.95, 0, 0.5, 0.5, skin2, 0, 1));
    // teeth on the jaw rim
    if (k % 1 === 0 && k < 8) {
      const t = b.count;
      b.vert(x, -0.1, z, 0, 0, 1, tooth, 0, 1); b.vert(x + 0.03, -0.1, z, 0, 0, 1, tooth, 0, 1); b.vert(x + 0.015, 0.06, z + 0.01, 0, 0, 1, tooth, 0, 1);
      b.tri(t, t + 1, t + 2); b.tri(t, t + 2, t + 1);
    }
  }
  for (let k = 0; k < 8; k++) { const a = jaw[k * 2], c = jaw[k * 2 + 2]; b.quad(a, c, c + 1, a + 1); b.quad(a, a + 1, c + 1, c); }
  // upper teeth
  for (let k = 0; k < 9; k++) {
    const a = (k / 8 - 0.5) * Math.PI * 0.85;
    const x = Math.sin(a) * 0.33, z = 0.27 + Math.cos(a) * 0.26;
    const t = b.count;
    b.vert(x, -0.06, z, 0, 0, 1, tooth, 0); b.vert(x + 0.03, -0.06, z, 0, 0, 1, tooth, 0); b.vert(x + 0.015, -0.2, z, 0, 0, 1, tooth, 0);
    b.tri(t, t + 1, t + 2); b.tri(t, t + 2, t + 1);
  }
  // lure stalk and bulb
  const stalk = [[0, 0.38, 0.32], [0, 0.62, 0.42], [0, 0.72, 0.62], [0, 0.64, 0.82]];
  b.strip(stalk, stalk.map(() => [0.012, 0, 0]), skin2, () => 0);
  b.blob(0, 0.6, 0.86, 0.06, 1, null, () => lure);
  for (const sx of [-1, 1]) b.blob(sx * 0.2, 0.18, 0.38, 0.035, 0, null, () => eye);
  // fins
  b.fin([[0, 0.1, -0.5], [0, 0.32, -0.8], [0, -0.3, -0.8]], skin2, () => 0, [1, 0, 0]);
  for (const sx of [-1, 1]) b.fin([[sx * 0.3, -0.1, 0.0], [sx * 0.6, -0.3, -0.2], [sx * 0.3, -0.25, -0.25]], skin2, () => 0);
  const geo = b.build();
  const deform = /* glsl */`
    if (aux.y > 0.5) { float a = ex * 0.9; float zz = p.z - 0.05; float yy = p.y + 0.05; p.y = yy * cos(a) - zz * sin(a) - 0.05; p.z = yy * sin(a) + zz * cos(a) + 0.05; }
    if (p.z < -0.3) p.x += sin(ph) * 0.05 * (-p.z - 0.3);
  `;
  return new Herd(geo, creatureMaterial(deform, { rim: 0.12, glowCol: [1.6, 1.3, 0.8] }), 8);
}

function makeCrawler() {
  const b = new Builder();
  const shell = rgb('#b8b0b8'), dark = rgb('#6f6670');
  const N = 7;
  const rings = [];
  for (let k = 0; k <= N; k++) {
    const t = k / N;
    rings.push({ z: 0.5 - t, rx: Math.sin(Math.max(0.15, t) * Math.PI) * 0.32 + 0.03, ry: Math.sin(Math.max(0.15, t) * Math.PI) * 0.16 + 0.02, oy: 0.05 });
  }
  b.lathe(rings, 8, (k, ang) => (Math.sin(ang) < 0 ? dark : (k % 2 ? shell : mixc(shell, dark, 0.3))), () => 0);
  // legs
  for (let k = 0; k < 7; k++) {
    const z = 0.35 - k * 0.11;
    for (const sx of [-1, 1]) {
      b.strip([[sx * 0.25, 0.0, z], [sx * 0.42, -0.02, z + 0.02], [sx * 0.48, -0.12, z + 0.03]], [[0, 0, 0.015], [0, 0, 0.012], [0, 0, 0.008]], dark, () => 1 + k * 0.3);
    }
  }
  for (const sx of [-1, 1]) b.strip([[sx * 0.05, 0.05, 0.5], [sx * 0.2, 0.08, 0.75], [sx * 0.32, 0.05, 0.95]], [[0.01, 0, 0], [0.008, 0, 0], [0.004, 0, 0]], shell, () => 0);
  const geo = b.build();
  const deform = /* glsl */`
    if (aux.x > 0.5) p.z += sin(ph + aux.x * 3.0) * 0.04;
  `;
  return new Herd(geo, creatureMaterial(deform, { rim: 0.2 }), eco.crawlers.length);
}

// --------------------------------------------------------------------------
// Spine skinned creatures: lancers, leviathan and chain drifters read their
// spines from a float texture, one row per animal.
const SPINE_W = 48;
const ROWS = 16;
const spineData = new Float32Array(SPINE_W * ROWS * 4);
const spineTex = new THREE.DataTexture(spineData, SPINE_W, ROWS, THREE.RGBAFormat, THREE.FloatType);
spineTex.magFilter = THREE.NearestFilter; spineTex.minFilter = THREE.NearestFilter;
spineTex.needsUpdate = true;

const SPINE_VS = (deform) => GLSL_COMMON + /* glsl */`
  uniform sampler2D uSpine;
  attribute vec4 color;
  attribute vec2 aux;
  attribute vec4 iRow; // row, node count, scale, glow
  attribute vec4 iAnim;
  varying vec3 vW; varying vec3 vN; varying vec4 vC; varying float vGlow; varying vec2 vAux;
  vec3 sp(float u) {
    float n = iRow.y;
    float fi = clamp(u, 0.0, 1.0) * (n - 1.0);
    float i0 = floor(fi);
    float t = fi - i0;
    int r = int(iRow.x);
    vec3 a = texelFetch(uSpine, ivec2(int(i0), r), 0).xyz;
    vec3 b = texelFetch(uSpine, ivec2(int(min(i0 + 1.0, n - 1.0)), r), 0).xyz;
    return mix(a, b, t);
  }
  void main() {
    float u = aux.x;
    vec3 p = position; vec3 n = normal;
    float ph = iAnim.x, amp = iAnim.y, glow = iRow.w, ex = iAnim.w;
    ${deform}
    float du = 1.0 / max(iRow.y - 1.0, 1.0);
    vec3 P = sp(u);
    vec3 T = normalize(sp(u - du) - sp(u + du) + vec3(0.0, 1e-5, 0.0));
    vec3 up0 = abs(T.y) > 0.95 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
    vec3 R = normalize(cross(up0, T));
    vec3 Uu = cross(T, R);
    float s = iRow.z;
    vec3 w = P + (R * p.x + Uu * p.y) * s + T * (p.z * s);
    vW = w; vN = normalize(R * n.x + Uu * n.y + T * n.z); vC = color; vGlow = glow; vAux = aux;
    gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
  }`;

class SpineHerd {
  constructor(geo, deform, cap, opt) {
    const { geo: g, attrs } = instanced(geo, cap, [['iRow', 4], ['iAnim', 4]]);
    this.geo = g; this.a = attrs; this.cap = cap; this.n = 0;
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...U, uSpine: { value: spineTex }, uSilver: { value: opt.silver || 0 }, uRim: { value: opt.rim || 0.2 }, uAlpha: { value: opt.alpha || 1 }, uGlowCol: { value: new THREE.Vector3(...(opt.glowCol || [1, 1, 1])) } },
      vertexShader: SPINE_VS(deform), fragmentShader: CREATURE_FS(opt.extra || ''), side: THREE.DoubleSide,
      transparent: !!opt.transparent, depthWrite: !opt.transparent,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.tris = geo.index.count / 3;
  }
  begin() { this.n = 0; }
  push(row, count, scale, glow, a0, a1, a2, a3) {
    if (this.n >= this.cap) return;
    const i = this.n++ * 4;
    const R = this.a.iRow.array, A = this.a.iAnim.array;
    R[i] = row; R[i + 1] = count; R[i + 2] = scale; R[i + 3] = glow;
    A[i] = a0; A[i + 1] = a1; A[i + 2] = a2; A[i + 3] = a3;
  }
  end() {
    this.geo.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    for (const k of ['iRow', 'iAnim']) { const at = this.a[k]; at.clearUpdateRanges(); at.addUpdateRange(0, this.n * 4); at.needsUpdate = true; }
  }
}
function writeSpine(row, nodes, n) {
  for (let k = 0; k < n; k++) {
    const i = (row * SPINE_W + k) * 4;
    spineData[i] = nodes[k * 3]; spineData[i + 1] = nodes[k * 3 + 1]; spineData[i + 2] = nodes[k * 3 + 2]; spineData[i + 3] = 1;
  }
}

// Tube along the spine: rings at u from 0 (head) to 1 (tail); p.xy is the cross-section in units, p.z small offsets.
function spineTube(radius, nRings, seg, colorFn, extras) {
  const b = new Builder();
  for (let k = 0; k <= nRings; k++) {
    const u = k / nRings;
    const r = radius(u);
    for (let s = 0; s <= seg; s++) {
      const a = s / seg * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      b.vert(ca * r[0], sa * r[1], 0, ca, sa, 0, colorFn(u, a, k, s), u, 10 + s / seg);
    }
  }
  const W = seg + 1;
  for (let k = 0; k < nRings; k++) {
    for (let s = 0; s < seg; s++) {
      const a = k * W + s, bb = a + 1, c = a + W, d = c + 1;
      b.tri(a, bb, c); b.tri(bb, d, c);
    }
  }
  if (extras) extras(b);
  return b.build();
}

function makeLancer() {
  const dark = rgb('#121a22'), belly = rgb('#3a4a55'), spot = rgb('#73f0ff', 1), eye = rgb('#ff6a3d', 1);
  const geo = spineTube((u) => {
    const r = u < 0.06 ? 0.12 + u * 2 : u < 0.2 ? 0.24 : 0.24 * Math.pow(1 - (u - 0.2) / 0.8, 0.9) + 0.02;
    return [r * 0.9, r * 1.15];
  }, 26, 7, (u, a, k, s) => {
    if (k === 1 && (s === 1 || s === 6)) return eye;
    if (k > 3 && k % 3 === 0 && (s === 2 || s === 5)) return spot;
    return Math.sin(a) < -0.3 ? belly : dark;
  }, (b) => {
    // dorsal ribbon fin and long jaw
    const pts = [], hw = [];
    for (let k = 3; k <= 24; k++) { const u = k / 26; pts.push([0, 0.2 + 0.08 * Math.sin(u * 9), 0]); hw.push([0, 0.1 * Math.sin(u * Math.PI), 0]); }
    const s0 = b.count;
    for (let k = 0; k < pts.length; k++) {
      const u = (k + 3) / 26;
      b.vert(0, pts[k][1] * (1 - u * 0.6), 0, 1, 0, 0, rgb('#1d3040'), u);
      b.vert(0, pts[k][1] * (1 - u * 0.6) + hw[k][1] + 0.05, 0, 1, 0, 0, rgb('#2f6a80', 0.3), u);
    }
    for (let k = 0; k < pts.length - 1; k++) { const a = s0 + k * 2; b.tri(a, a + 2, a + 1); b.tri(a + 1, a + 2, a + 3); b.tri(a, a + 1, a + 2); b.tri(a + 1, a + 3, a + 2); }
  });
  const deform = /* glsl */`
    p.x += sin(ph - u * 9.0) * 0.06 * u;
  `;
  return new SpineHerd(geo, deform, 9, { rim: 0.3, glowCol: [0.7, 1.4, 1.6] });
}

function makeLevi() {
  const hide = rgb('#2b3b4b'), hide2 = rgb('#34485c'), belly = rgb('#6d7f8c'), pore = rgb('#59f2ff', 1), eye = rgb('#ffe2a0', 1), fin = rgb('#2a3c4a', 0.05);
  const rings = isPhone ? 44 : 64, seg = isPhone ? 14 : 18;
  // the visible body: a rounded snout and a tapering tail, closed at both ends
  const rv = (u) => {
    const r = leviRadius(Math.max(u, 0.07));
    if (u < 0.07) { const t = u / 0.07; return r * Math.sqrt(Math.max(0, 1 - (1 - t) * (1 - t))) * (0.75 + 0.25 * t); }
    if (u > 0.97) return r * Math.max(0, (1 - u) / 0.03);
    return r;
  };
  const geo = spineTube((u) => {
    const r = rv(u);
    return [r * 1.0, r * (u < 0.1 ? 0.82 : 0.95)];
  }, rings, seg, (u, a, k, s) => {
    const sa = Math.sin(a);
    if (sa < -0.35) return mixc(hide, belly, Math.min(1, (-sa - 0.35) * 2.5));
    return (k * 7 + s * 3) % 11 === 0 ? hide2 : hide;
  }, (b) => {
    // pectoral fins  }, (b) => {
    // pectoral fins: long translucent wings, and a tall tail fluke; aux.x is u
    for (const sx of [-1, 1]) {
      const s0 = b.count;
      for (let k = 0; k <= 8; k++) {
        const t = k / 8;
        const u = 0.14 + t * 0.12;
        const r = leviRadius(u);
        b.vert(sx * r * 0.85, -r * 0.3, 0, 0, 1, 0, fin, u, 0);
        b.vert(sx * (r + 9 * Math.sin(Math.PI * (0.15 + t * 0.85)) * (1 - t * 0.4)), -r * 0.4 - 3 * t, 0, 0, 1, 0, mixc(fin, pore, 0.15 * (1 - t)), u + 0.03 * t, 1);
      }
      for (let k = 0; k < 8; k++) { const a = s0 + k * 2; b.tri(a, a + 2, a + 1); b.tri(a + 1, a + 2, a + 3); b.tri(a, a + 1, a + 2); b.tri(a + 1, a + 3, a + 2); }
    }
    {
      const s0 = b.count;
      for (let k = 0; k <= 6; k++) {
        const t = k / 6;
        const u = 0.9 + t * 0.1;
        b.vert(0, -1 - t * 8, 0, 1, 0, 0, fin, u, 0);
        b.vert(0, 1 + t * 9, 0, 1, 0, 0, fin, u, 1);
      }
      for (let k = 0; k < 6; k++) { const a = s0 + k * 2; b.tri(a, a + 2, a + 1); b.tri(a + 1, a + 2, a + 3); b.tri(a, a + 1, a + 2); b.tri(a + 1, a + 3, a + 2); }
    }
    // dorsal ridge plates
    for (let k = 0; k < 18; k++) {
      const u = 0.1 + k * 0.042;
      const r = leviRadius(u);
      const s0 = b.count;
      b.vert(-0.4, r * 0.92, 0, 1, 0, 0, hide2, u, 0); b.vert(0.4, r * 0.92, 0, 1, 0, 0, hide2, u, 0); b.vert(0, r * 0.92 + 1.6 * (1 - u * 0.7), 0, 1, 0, 0, hide2, u + 0.02, 0);
      b.tri(s0, s0 + 1, s0 + 2); b.tri(s0, s0 + 2, s0 + 1);
    }
    // feeding tendrils trailing from the jaw (glowing tips)
    for (let k = 0; k < 7; k++) {
      const a = (k / 6 - 0.5) * 2.0;
      const s0 = b.count;
      for (let j = 0; j <= 6; j++) {
        const u = 0.06 + j * 0.035;
        const x = Math.sin(a) * 2.6, y = -3.0 - j * 0.5;
        b.vert(x - 0.08, y, 0, 0, 0, 1, j > 4 ? pore : belly, u, 2 + j * 0.3);
        b.vert(x + 0.08, y, 0, 0, 0, 1, j > 4 ? pore : belly, u, 2 + j * 0.3);
      }
      for (let j = 0; j < 6; j++) { const q = s0 + j * 2; b.tri(q, q + 2, q + 1); b.tri(q + 1, q + 2, q + 3); }
    }
  });
  const deform = /* glsl */`
    if (aux.y > 0.5 && aux.y < 1.5 && abs(p.x) > 3.0) p.y += sin(ph * 0.7 - u * 4.0) * 2.0 * (abs(p.x) - 3.0) / 8.0;
    if (aux.y >= 2.0 && aux.y < 9.0) { p.x += sin(uTime * 0.8 + aux.y * 3.0) * 0.6 * (aux.y - 2.0); }
  `;
  // photophores drawn per pixel: two rows of pulsing dots along each flank,
  // a mouth line and a pale eye; the pulse travels from head to tail
  const extra = /* glsl */`
    if (vAux.y >= 10.0) {
      float ang = (vAux.y - 10.0) * 6.2831853;
      float sa = sin(ang), ca = cos(ang);
      float u = vAux.x;
      float body = step(0.07, u) * step(u, 0.93);
      float cellU = fract(u * 150.0) - 0.5;
      float row1 = abs(sa + 0.12) * 9.0;
      float row2 = abs(sa - 0.5) * 11.0;
      float d1 = length(vec2(cellU * 1.6, row1));
      float d2 = length(vec2((fract(u * 75.0) - 0.5) * 1.4, row2)) + step(0.8, u) * 9.0 + step(u, 0.12) * 9.0;
      float dots = (1.0 - smoothstep(0.1, 0.26, d1)) + (1.0 - smoothstep(0.08, 0.22, d2)) * 0.8;
      float pulse = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(uTime * 1.7 - u * 26.0), 3.0);
      col += vec3(0.25, 0.85, 1.0) * dots * body * pulse * (0.55 + vGlow * 1.0);
      // mottled, scarred hide
      float mot = texture2D(uNoiseTex, vec2(u * 9.0, (vAux.y - 10.0) * 2.0)).r;
      col *= 0.7 + 0.6 * mot;
      // the mouth: a dark seam around the snout
      float mouth = (1.0 - smoothstep(0.02, 0.05, abs(sa + 0.28))) * (1.0 - smoothstep(0.055, 0.075, u));
      col *= 1.0 - mouth * 0.8;
      // eyes: two pale lamps
      float e = length(vec2((u - 0.045) * 60.0, (sa - 0.22) * 9.0)) + (1.0 - step(0.7, abs(ca))) * 9.0;
      col += vec3(1.0, 0.85, 0.55) * (1.0 - smoothstep(0.4, 0.8, e)) * (1.2 + vGlow * 2.0);
    }
  `;
  return new SpineHerd(geo, deform, 1, { rim: 0.8, glowCol: [0.8, 1.5, 1.8], extra });
}

function makeChain() {
  const body = rgb('#c8f3ff', 0.5), node = rgb('#ffd7f8', 1);
  const geo = spineTube((u) => {
    const bump = Math.abs(Math.sin(u * Math.PI * 25));
    const r = 0.1 + bump * 0.17;
    return [r, r];
  }, 100, 6, (u, a, k) => (k % 4 === 0 ? node : body));
  // glow wave: iAnim.y is the wave position along the chain (0..1, negative = none)
  const extra = /* glsl */`
    float wpos = vGlow;
    if (wpos >= 0.0) { float d = abs(vAux.x - wpos); col += vec3(0.5, 1.4, 1.6) * exp(-d * 18.0) * 2.5; }
  `;
  const deform = /* glsl */`
    p.x += sin(uTime * 0.6 + u * 12.0 + ph) * 0.05;
  `;
  return new SpineHerd(geo, deform, 6, { rim: 0.7, alpha: 0.6, transparent: true, glowCol: [0.8, 1.3, 1.6], extra });
}

// --------------------------------------------------------------------------
export const creatures = { herds: [], spines: [] };
let H = null;

export function buildCreatures(scene) {
  H = {
    glint: makeGlint(), hatch: makeHatchet(), spear: makeSpear(), puff: makePuff(), skate: makeSkate(), eel: makeEel(),
    ray: makeRay(), jelly: makeJelly(), angler: makeAngler(), crawler: makeCrawler(),
    lancer: makeLancer(), levi: makeLevi(), chain: makeChain(),
  };
  for (const k in H) scene.add(H[k].mesh);
  H.jelly.mesh.renderOrder = 3; H.chain.mesh.renderOrder = 3;
  creatures.H = H;
  return H;
}

// Fill every herd for this frame; far or behind-camera animals are skipped.
const cf = new THREE.Vector3();
export function drawCreatures(cam, far, time, G, glow) {
  cam.getWorldDirection(cf);
  const cx = cam.position.x, cy = cam.position.y, cz = cam.position.z;
  const far2 = far * far;
  const vis = (x, y, z, r) => {
    const dx = x - cx, dy = y - cy, dz = z - cz;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 > far2) return false;
    const dot = dx * cf.x + dy * cf.y + dz * cf.z;
    return dot > -r - 2 || d2 < (r + 4) * (r + 4);
  };
  // schools
  H.glint.begin(); H.hatch.begin();
  for (const s of eco.schools) {
    if (Math.hypot(s.cx - cx, s.cy - cy, s.cz - cz) > far + s.r) continue;
    const herd = s.sp === 0 ? H.glint : H.hatch;
    const size = s.sp === 0 ? 0.55 : 0.36;
    for (let i = 0; i < s.n; i++) {
      if (!s.alive[i]) continue;
      const k = i * 3;
      const x = s.p[k], y = s.p[k + 1], z = s.p[k + 2];
      if (!vis(x, y, z, 1)) continue;
      const vx = s.v[k], vy = s.v[k + 1], vz = s.v[k + 2];
      const sp = Math.hypot(vx, vy, vz);
      herd.push(x, y, z, size * (0.85 + (i % 7) * 0.05), vx, vy * 0.6, vz, 0, s.ph[i], 0.6 + Math.min(sp, 10) * 0.1, s.sp === 7 ? 0.5 : 0, 0);
    }
  }
  H.glint.end(); H.hatch.end();
  H.spear.begin();
  for (const o of eco.spears) if (vis(o.x, o.y, o.z, 3)) H.spear.push(o.x, o.y, o.z, 2.6 * o.sz, o.vx, o.vy, o.vz, 0, o.ph, 0.7 + Math.min(speedOf(o), 15) * 0.05, 0, 0);
  H.spear.end();
  H.puff.begin();
  for (const o of eco.puffs) if (vis(o.x, o.y, o.z, 1)) {
    let fx = o.vx, fy = o.vy * 0.5, fz = o.vz;
    if (o.state === 1 && G.p) { fx = G.p.x - o.x; fy = (G.p.y - o.y) * 0.5; fz = G.p.z - o.z; }
    H.puff.push(o.x, o.y, o.z, 0.55, fx, fy, fz, 0, o.ph, 1, 0, o.puff);
  }
  H.puff.end();
  H.skate.begin();
  for (const o of eco.skates) if (vis(o.x, o.y, o.z, 2)) H.skate.push(o.x, o.y + 0.05, o.z, 1.7, Math.sin(o.yaw), o.vy * 0.1, Math.cos(o.yaw), 0, o.flap, o.state === 0 ? 0.08 : 1, 0, o.bury);
  H.skate.end();
  H.eel.begin();
  for (const e of eco.eels) if (e.ext > 0.02 && vis(e.x, e.y, e.z, 1.5)) H.eel.push(e.x, e.y - 0.05, e.z, e.h, 0, 1, 0.001, 0, e.ph, e.lx, e.lz, e.ext);
  H.eel.end();
  H.ray.begin();
  for (const o of eco.rays) if (vis(o.x, o.y, o.z, 5)) {
    H.ray.push(o.x, o.y, o.z, 3.4, o.vx, o.vy * 0.4, o.vz, o.roll + Math.sin(o.flap * 0.3) * 0.08, o.flap, 1, o.state === 1 ? 0.8 : 0.35, 0);
    glow(o.x, o.y + 0.2, o.z, 5, 0.1, 0.5, 0.6, 0.35);
  }
  H.ray.end();
  H.jelly.begin();
  for (const j of eco.jellies) if (vis(j.x, j.y, j.z, 3)) {
    H.jelly.push(j.x, j.y, j.z, 1.35 * j.s, Math.sin(j.tilt) * 0.3, 1, Math.cos(j.tilt) * 0.3, 0, j.ph, 1, j.glow, 0);
    glow(j.x, j.y + 0.1 * j.s, j.z, 3.2 * j.s, 0.6 + j.hue * 0.4, 0.5, 1.0, 0.35 + j.glow * 0.7);
  }
  H.jelly.end();
  H.angler.begin();
  for (const a of eco.anglers) if (vis(a.x, a.y, a.z, 3)) {
    H.angler.push(a.x, a.y, a.z, 1.6, Math.sin(a.yaw), 0, Math.cos(a.yaw), 0, time * 2, 1, 0, a.jaw);
    // the lure blinks a deceptive double pulse
    const bt = (a.blink % 3.2);
    const on = (bt < 0.15 || (bt > 0.4 && bt < 0.55)) ? 1 : 0.18;
    const lx = a.x + Math.sin(a.yaw) * 1.4, lz = a.z + Math.cos(a.yaw) * 1.4;
    glow(lx, a.y + 0.98, lz, 2.4, 1.0, 0.85, 0.5, on);
  }
  H.angler.end();
  H.crawler.begin();
  for (const c of eco.crawlers) if (c.alive && vis(c.x, c.y, c.z, 1)) H.crawler.push(c.x, c.y + 0.12, c.z, c.s, Math.sin(c.yaw), 0, Math.cos(c.yaw), 0, c.ph, 1, 0, 0);
  H.crawler.end();

  // spines
  let row = 0;
  H.lancer.begin();
  for (const l of eco.lancers) {
    if (!vis(l.x, l.y, l.z, 8)) { row++; continue; }
    writeSpine(row, l.nodes, 16);
    H.lancer.push(row, 16, l.sz * 1.0, 0.25 + l.eye * 0.8, l.ph, 1, 0, 0);
    const n = l.nodes;
    // eye glints: visible from far in the dark
    const fx = n[0] - n[3], fy = n[1] - n[4], fz = n[2] - n[5];
    glow(n[0] + fx * 0.2, n[1] + 0.12, n[2] + fz * 0.2, 0.9 + l.eye * 0.8, 1.0, 0.45, 0.25, 0.3 + l.eye * 0.9);
    row++;
  }
  H.lancer.end();
  const L = eco.levi;
  H.levi.begin();
  row = 9;
  if (vis(L.x, L.y, L.z, 100)) {
    writeSpine(row, L.nodes, 44);
    H.levi.push(row, 44, 1, 0.25 + L.eye * 0.6, time, 1, 0, 0);
    const n = L.nodes;
    for (let k = 3; k < 40; k += 4) glow(n[k * 3], n[k * 3 + 1], n[k * 3 + 2], 7, 0.25, 0.8, 1.0, 0.22);
    // its eye
    const fx = n[0] - n[3], fz = n[2] - n[5], fl = Math.hypot(fx, fz) || 1;
    for (const sx of [-1, 1]) glow(n[0] + fx * 0.2 + (fz / fl) * 3.4 * sx, n[1] + 0.9, n[2] + fz * 0.2 - (fx / fl) * 3.4 * sx, 2.2, 1.0, 0.85, 0.55, 0.4 + L.eye * 1.2);
  }
  H.levi.end();
  H.chain.begin();
  row = 10;
  for (const c of eco.chains) {
    if (!vis(c.x, c.y - 8, c.z, 20)) { row++; continue; }
    writeSpine(row, c.nodes, 26);
    H.chain.push(row, 26, 1, c.wave >= 0 ? c.wave / 34 : -1, c.ph, 1, 0, 0);
    for (let k = 0; k < 26; k += 3) {
      const w = c.wave >= 0 ? Math.exp(-Math.abs(k / 25 - c.wave / 34) * 10) : 0;
      glow(c.nodes[k * 3], c.nodes[k * 3 + 1], c.nodes[k * 3 + 2], 1.6 + w * 2, 0.6, 0.85, 1.0, 0.18 + w * 1.2);
    }
    row++;
  }
  H.chain.end();
  spineTex.needsUpdate = true;
}
function speedOf(o) { return Math.hypot(o.vx, o.vy, o.vz); }
