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
  varying vec3 vO; varying vec3 vON;
  void main() {
    vec3 p = position; vec3 n = normal;
    float ph = iAnim.x, amp = iAnim.y, glow = iAnim.z, ex = iAnim.w;
    ${deform}
    vO = p; vON = n;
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

const CREATURE_FS = (extra = '', skinHgt = '', skinAlb = '') => GLSL_FRAG + /* glsl */`
  uniform float uSilver; uniform float uRim; uniform float uAlpha; uniform vec3 uGlowCol;
  uniform vec4 uSkin; uniform vec4 uSss; uniform float uWet;
  varying vec3 vW; varying vec3 vN; varying vec4 vC; varying float vGlow; varying vec2 vAux;
  varying vec3 vO; varying vec3 vON;
#ifdef SKIN
  // a set of pale healed rakes (teeth dragged across the skin), one set in a few cells
  float rakes(vec2 uv, float dens) {
    vec2 c = floor(uv), f = fract(uv) - 0.5;
    float r = hash12(c * 1.37 + 3.1);
    if (r > dens) return 0.0;
    float a = r / max(dens, 1e-3) * 40.0;
    vec2 d = vec2(cos(a), sin(a));
    float al = dot(f, d), ac = dot(f, vec2(-d.y, d.x)) + sin(al * 9.0 + r * 50.0) * 0.012;
    float nL = 2.0 + floor(fract(r * 91.7) * 3.0);
    float t = ac * 11.0 + nL * 0.5;
    float line = (1.0 - smoothstep(0.025, 0.075, abs(fract(t) - 0.5))) * step(0.0, t) * step(t, nL);
    return line * (1.0 - smoothstep(0.12, 0.36, abs(al) + fract(t * 0.37 + r) * 0.08));
  }
  // round bite scars, a little paler in the middle with a darker rim
  float bites(vec2 uv, float dens) {
    vec2 c = floor(uv), f = fract(uv) - 0.5;
    float r = hash12(c * 2.71 + 7.3);
    if (r > dens * 0.25) return 0.0;
    vec2 o = vec2(fract(r * 37.1), fract(r * 71.3)) * 0.4 - 0.2;
    float d = length((f - o) * vec2(1.0, 1.35));
    return 1.0 - smoothstep(0.07, 0.12, d);
  }
#endif
  void main() {
    SHADOW_OUT
    vec3 n = normalize(vN);
    vec3 V = normalize(uCamPos - vW);
    // two-sided: always shade the side we can see
    if (dot(n, V) < 0.0) n = -n;
    vec3 alb = vC.rgb;
    vec3 sd = normalize(vec3(0.25, 1.0, 0.15));
    vec3 s = sunAt(vW.y);
    float ndl = dot(n, sd);
    float shd = sunShadow(vW, n);
    vec3 light = s * (max(ndl, 0.0) * 0.85 * shd + 0.15 * (0.4 + 0.6 * shd)) + skyAmbient(vW.y, n.y) * 1.2;
    float inCone;
    light += lampAt(vW, n, inCone) * 1.25 + pointLights(vW, n);
    float fres = pow(1.0 - max(dot(n, V), 0.0), 3.0);
#ifdef SKIN
    // living skin: folds ringing the body, fine wrinkles and pores, mottling, healed
    // scars, a wet sheen, and light that bleeds through the flesh. uSkin: x texture
    // scale per body unit, y fold depth, z scar density, w relief in metres
    vec3 on = normalize(vON);
    vec3 aw = abs(on); aw = aw * aw; aw /= dot(aw, vec3(1.0));
    vec3 q = vO * uSkin.x;
    vec4 k1 = texture2D(uRockTex, q.zy) * aw.x + texture2D(uRockTex, q.xz) * aw.y + texture2D(uRockTex, q.xy) * aw.z;
    vec4 k2 = texture2D(uRockTex, q.zy * 3.7 + 0.37) * aw.x + texture2D(uRockTex, q.xz * 3.7 + 0.37) * aw.y + texture2D(uRockTex, q.xy * 3.7 + 0.37) * aw.z;
    vec4 mz = texture2D(uNoiseTex, q.zy * 0.09) * aw.x + texture2D(uNoiseTex, q.xz * 0.09) * aw.y + texture2D(uNoiseTex, q.xy * 0.09) * aw.z;
    vec2 su = vec2(q.z, q.y) * aw.x + vec2(q.z, q.x) * aw.y + vec2(q.x, q.y) * aw.z;
    // folds: an irregular net of creases (ridged noise), stretched to run round the
    // body, deeper where the skin bunches
    vec2 fu = su * vec2(0.22, 0.6);
    float fn1 = texture2D(uNoiseTex, fu).r, fn2 = texture2D(uNoiseTex, fu * 2.3 + 0.41).g;
    float fs = min(abs(fn1 - 0.5) * 2.0 + 0.15, abs(fn2 - 0.5) * 2.6 + 0.35);
    float foldM = smoothstep(0.3, 0.7, mz.b + 0.15) * uSkin.y;
    float sc = max(rakes(su * 0.16, uSkin.z), bites(su * 1.1 + 3.7, uSkin.z) * 0.3);
    float hgt = sqrt(clamp(fs, 0.0, 1.0)) * foldM + k1.b * 0.5 - k1.a * 0.45 + (k2.b * 0.16 - k2.a * 0.1) * (1.0 - smoothstep(0.05, 0.2, length(fwidth(q)) * 3.7)) + sc * 0.2;
    ${skinHgt}
    // the relief fades out where it would shimmer (far away or small on screen)
    float rel = 1.0 - smoothstep(0.06, 0.3, length(fwidth(q)));
    vec3 dpx = dFdx(vW), dpy = dFdy(vW);
    float dhx = dFdx(hgt), dhy = dFdy(hgt);
    vec3 r1 = cross(dpy, n), r2 = cross(n, dpx);
    float det = dot(dpx, r1);
    vec3 nb = normalize(abs(det) * n - sign(det) * (dhx * r1 + dhy * r2) * uSkin.w * rel);
    float crease = (1.0 - smoothstep(0.0, 0.25, fs)) * foldM;
    alb *= (0.75 + 0.5 * mz.a) * (1.0 - crease * 0.4) * (0.86 + 0.28 * k1.b) * (1.0 - k1.a * 0.25);
    alb = mix(alb, max(alb * 1.6, vec3(0.2, 0.19, 0.19)) * (0.85 + 0.3 * k2.b), sc * 0.6);
    ${skinAlb}
    // mucus: wetter in patches and in the creases
    float wet = clamp(smoothstep(0.35, 0.7, mz.g) * 0.7 + crease * 0.4, 0.0, 1.0);
    float rough = mix(0.55, mix(0.55, 0.16, uWet), wet) + sc * 0.15;
    vec3 col = shadeAllS(vW, nb, V, alb, rough, 0.0, 0.85 + 0.15 * (1.0 - crease), 0.6, shd);
    // flesh: light wraps past the terminator and comes through thin edges, reddened
    vec3 Ll = normalize(uLampPos.xyz - vW);
    float icx;
    vec3 lampE = lampAt(vW, Ll, icx);
    float wrapL = max(0.0, (dot(nb, Ll) + 0.6) / 1.6) - max(0.0, dot(nb, Ll));
    float wrapS = max(0.0, (dot(nb, SUN_DIR) + 0.6) / 1.6) - max(0.0, dot(nb, SUN_DIR));
    float thin = 0.3 + fres * 0.7;
    float backL = pow(max(dot(V, -Ll), 0.0), 4.0), backS = pow(max(dot(V, -SUN_DIR), 0.0), 4.0);
    col += alb * uSss.rgb * (lampE * (wrapL + backL * thin) + s * shd * (wrapS * 0.6 + backS * thin * 0.5) + pointLights(vW, -nb) * 0.25 * thin) * uSss.w;
#else
    vec3 col = alb * light;
#endif
    vec3 R = reflect(-V, n);
    vec3 env = fogColor(R) * (0.6 + max(R.y, 0.0) * 2.5);
    col += env * uSilver * (0.25 + fres) * (0.5 + 0.5 * alb.g);
    col += fogColor(-V) * fres * uRim * 1.4 + s * fres * uRim * 0.4 * max(n.y + 0.3, 0.0) + vec3(0.012, 0.035, 0.05) * fres * uRim;
    col += (vC.a > 0.0 ? alb * uGlowCol : vec3(0.0)) * vC.a * (0.35 + max(vGlow, 0.0)) * 2.2;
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

function skinUniforms(opt) {
  return {
    uSkin: { value: new THREE.Vector4(...(opt.skin || [1, 0, 0, 0])) },
    uSss: { value: new THREE.Vector4(...(opt.sss || [1.0, 0.35, 0.25, 0.6])) },
    uWet: { value: opt.wet ?? 1 },
  };
}
function creatureMaterial(deform, opt = {}) {
  return new THREE.ShaderMaterial({
    defines: opt.skin ? { SKIN: 1 } : {},
    uniforms: { ...U, ...skinUniforms(opt), uSilver: { value: opt.silver || 0 }, uRim: { value: opt.rim || 0.2 }, uAlpha: { value: opt.alpha || 1 }, uGlowCol: { value: new THREE.Vector3(...(opt.glowCol || [1, 1, 1])) } },
    vertexShader: CREATURE_VS(deform),
    fragmentShader: CREATURE_FS(opt.extra || '', opt.skinHgt || '', opt.skinAlb || ''),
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
    // aux2 marks a pectoral fin (3 at its root, 4 at its tip) so the swim wave can row it
    const w0 = o.rings[2][2] * 0.9;
    for (const sx of [-1, 1]) b.fin([[sx * w0, -0.02, pz], [sx * (o.rings[2][2] + ps), -ps * 0.6, pz - ps * 0.8], [sx * w0, -0.03, pz - ps * 0.6]], o.fin, aux, undefined, (p) => 3 + Math.min(1, (Math.abs(p[0]) - w0) / (ps + o.rings[2][2] * 0.1)));
  }
  return b.build();
}

const FISH_WAVE = /* glsl */`
  float u = clamp(aux.x, 0.0, 1.3);
  float wv = sin(u * 5.0 - ph) * (0.02 + u * u * 0.13) * amp;
  // the tail fin yaws on past the body's wave, a beat behind it: the stroke that drives the fish
  wv += sin(u * 5.0 - ph - 0.9) * max(u - 1.0, 0.0) * 1.1 * amp;
  p.x += wv;
  n.x -= cos(u * 5.0 - ph) * u * 0.6 * amp;
  // the pectoral fins row, a little out of step with each other
  float rch = (aux.y - 3.0) * step(2.5, aux.y) * step(aux.y, 4.5);
  p.y += rch * sin(ph * 0.85 + sign(p.x) * 0.7) * 0.05;
  p.z += rch * cos(ph * 0.85 + sign(p.x) * 0.7) * 0.025;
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
  return new Herd(geo, creatureMaterial(deform, { rim: 0.2, skin: [9.0, 0.15, 0.08, 0.0015] }), 12);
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
  return new Herd(geo, creatureMaterial(deform, { rim: 0.1, extra, skin: [8.0, 0.12, 0.15, 0.002], sss: [1.0, 0.45, 0.35, 0.5] }), 8);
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
  return new Herd(geo, creatureMaterial(deform, { rim: 0.35, glowCol: [0.6, 1.3, 1.5], skin: [3.5, 0.2, 0.25, 0.006], sss: [1.0, 0.4, 0.32, 0.5] }), 6);
}

// The lantern jelly: a thick clear bell that is nearly invisible face on and lit at
// its rim, with radial canals, a ring canal and four horseshoe gonads inside, a
// scalloped margin, frilly oral arms and a fringe of fine tentacles. The bell
// bends what is behind it (the last frame's image, offset by its normal).
const JELLY_VS = (deform) => GLSL_COMMON + /* glsl */`
  attribute vec4 color;
  attribute vec2 aux;
  attribute vec4 iPos;
  attribute vec4 iDir;
  attribute vec4 iAnim;
  varying vec3 vW; varying vec3 vN; varying vec4 vC; varying float vGlow; varying vec2 vAux; varying vec3 vO;
  void main() {
    vec3 p = position; vec3 n = normal;
    float ph = iAnim.x, amp = iAnim.y, glow = iAnim.z, ex = iAnim.w;
    ${deform}
    vec3 f = normalize(iDir.xyz + vec3(0.0, 0.0, 1e-5));
    vec3 up0 = abs(f.y) > 0.97 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
    vec3 bR = normalize(cross(up0, f));
    vec3 bU = cross(f, bR);
    mat3 B = mat3(bR, bU, f);
    vec3 w = iPos.xyz + B * (p * iPos.w);
    vW = w; vN = B * n; vC = color; vGlow = glow; vAux = aux; vO = p;
    gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
  }`;

const JELLY_FS = GLSL_FRAG + /* glsl */`
  uniform vec3 uGlowCol;
  uniform sampler2D uPrevTex; uniform float uPrevOn; uniform vec2 uScreen;
  varying vec3 vW; varying vec3 vN; varying vec4 vC; varying float vGlow; varying vec2 vAux; varying vec3 vO;
  void main() {
    SHADOW_OUT
    float part = floor(vAux.y + 0.5);
    vec3 n = normalize(vN);
    vec3 V = normalize(uCamPos - vW);
    float facing = dot(n, V);
    bool front = facing > 0.0;
    if (!front) { n = -n; facing = -facing; }
    float fres = pow(1.0 - facing, 2.5);
    // light reaching the animal; looking toward the sun through it lights it up
    vec3 sun = sunAt(vW.y) * causticLight(vW, n, 0.6);
    float fwd = pow(max(dot(-V, SUN_DIR), 0.0), 5.0);
    float inCone; vec3 lamp = lampAt(vW, n, inCone);
    vec3 Lin = skyAmbient(vW.y, n.y) + sun * (0.2 + 2.4 * fwd) + lamp * 1.6 + pointLights(vW, n);
    vec3 tint = vC.rgb;
    float ang = atan(vO.y, vO.x);
    float rr = length(vO.xy);
    vec3 add = vec3(0.0); float alpha = 0.0, refrA = 0.0;
    if (part < 1.5) {
      float t = clamp(vAux.x / 0.5, 0.0, 1.0);
      // eight radial canals and the ring canal round the margin
      float fc = fract(ang / 6.2831853 * 8.0 + 0.0625);
      float dc = min(fc, 1.0 - fc) * rr * 0.785;
      // (the angle wraps at the back: keep its derivative from blowing up there)
      float wdc = min(fwidth(dc), 0.01);
      float canal = (1.0 - smoothstep(0.004, 0.01 + wdc, dc)) * smoothstep(0.12, 0.3, t);
      float ringc = exp(-pow((t - 0.92) / 0.01, 2.0));
      float margin = smoothstep(0.9, 1.0, t);
      // the jelly flesh scatters a little light; more where it is thick (the apex)
      float haze = 0.02 + 0.035 * (1.0 - t);
      float str = canal * 0.25 + ringc * 0.2 + margin * 0.12;
      add = Lin * tint * (haze + fres * 0.42 + str * 0.45);
      // a wet skin: sharp reflections of the window above and the sun
      float F = 0.02 + 0.98 * pow(1.0 - facing, 5.0);
      add += envSpec(reflect(-V, n), 0.06, vW.y) * F * 0.45;
      add += brdf(SUN_DIR, sunAt(vW.y), n, V, vec3(0.0), vec3(0.02), 0.1, 0.0) * 0.6;
      // its own light runs along the canals and the margin when it is disturbed
      add += uGlowCol * vGlow * (canal * 0.5 + ringc * 1.2 + margin * 0.35 + fres * 0.08);
      // the outer bell, seen face on, bends the scene behind it
      if (part < 0.5 && front && uPrevOn > 0.5) refrA = 0.42 * (1.0 - fres * 0.6);
      alpha = 0.03 + fres * 0.08;
    } else if (part < 2.5) {
      // gonads: pale violet, folded, the most solid thing in the animal
      float g = 0.5 + 0.5 * sin(vAux.x * 160.0);
      add = Lin * vec3(0.6, 0.38, 0.68) * (0.3 + 0.35 * g + fres * 0.5) + uGlowCol * vGlow * 0.4;
      alpha = 0.4 + fres * 0.25;
    } else if (part < 3.5) {
      // oral arms: frilly curtains, milky at their folded edges
      float edge = smoothstep(0.6, 1.0, abs(vC.a * 2.0 - 1.0));
      add = Lin * tint * (0.04 + fres * 0.45 + edge * 0.18) + uGlowCol * vGlow * (0.05 + edge * 0.1);
      alpha = 0.05 + fres * 0.2 + edge * 0.1;
    } else {
      // tentacles and the stalk: fine threads
      add = Lin * tint * (0.12 + fres * 0.3) + uGlowCol * vGlow * 0.14;
      alpha = 0.15;
    }
    // the Lantern's answer lights every creature it passes
    if (uWave.w > 0.0) {
      float wd = length(vW - uWave.xyz) - uWave.w;
      float inside = 1.0 - smoothstep(-25.0, 2.0, wd);
      float front2 = exp(-abs(wd) * 0.12);
      add += vec3(0.25, 0.85, 1.0) * (fres * 0.8 + 0.03) * (inside * 0.5 + front2 * 1.2);
    }
    // through the water between it and us
    float dist = length(vW - uCamPos);
    vec3 T = exp(-dist * uExt);
    float Ts = dot(T, vec3(0.2, 0.5, 0.3));
    vec3 col = add * T;
    float a = alpha * Ts;
    if (refrA > 0.0) {
      vec3 nv = (viewMatrix * vec4(n, 0.0)).xyz;
      vec2 suv = gl_FragCoord.xy / uScreen;
      vec2 off = -nv.xy * (0.012 + 0.05 * fres) * clamp(4.0 / dist, 0.15, 1.0);
      vec3 bg = texture2D(uPrevTex, clamp(suv + off, vec2(0.001), vec2(0.999))).rgb;
      float ra = refrA * Ts;
      col += bg * vec3(0.95, 0.98, 1.0) * ra;
      a += ra;
    }
    // premultiplied: the background is kept by (1 - a)
    gl_FragColor = vec4(finalize(col), clamp(a, 0.0, 1.0));
  }`;

function makeJelly() {
  const P = [], Nn = [], C = [], A = [], I = [];
  const v = (x, y, z, nx, ny, nz, c, a0, a1) => {
    P.push(x, y, z);
    const l = Math.hypot(nx, ny, nz) || 1;
    Nn.push(nx / l, ny / l, nz / l); C.push(c[0], c[1], c[2], c[3]); A.push(a0, a1);
    return P.length / 3 - 1;
  };
  const lo = isPhone;
  const SEG = lo ? 18 : 30, RINGS = lo ? 8 : 13;
  const bellC = [0.78, 0.92, 1.0, 0], armC = [0.95, 0.85, 0.95, 0], tenC = [0.85, 0.95, 1.0, 0];
  // bell profile: apex at +z, margin curling in slightly
  const prof = (t, th) => {
    const ang = t * Math.PI * 0.56;
    let r = Math.sin(ang) * 0.62, z = Math.cos(ang) * 0.42;
    if (t > 0.86) { const c = (t - 0.86) / 0.14; r -= c * c * 0.05; z -= c * 0.02; }
    return [r, z];
  };
  for (let side = 0; side < (lo ? 1 : 2); side++) {
    const base = P.length / 3;
    for (let k = 0; k <= RINGS; k++) {
      const t = k / RINGS;
      const [r0, z0] = prof(t);
      const [r1, z1] = prof(Math.min(1, t + 0.01)), [r2, z2] = prof(Math.max(0, t - 0.01));
      let tr = r1 - r2, tz = z1 - z2;
      const tl = Math.hypot(tr, tz) || 1; tr /= tl; tz /= tl;
      // outward normal of the profile (r, z)
      let nr = tz, nz = -tr;
      if (k === 0) { nr = 0; nz = 1; }
      const th = side ? 0.13 * Math.pow(1 - t, 1.5) + 0.006 : 0;
      for (let s = 0; s <= SEG; s++) {
        const a = s / SEG * Math.PI * 2;
        // scalloped margin: sixteen lappets
        const lap = 1 - 0.05 * Math.pow(t, 6) * Math.abs(Math.sin(a * 8));
        const r = Math.max(0.001, (r0 - nr * th) * lap), z = z0 - nz * th;
        const sg = side ? -1 : 1;
        v(Math.cos(a) * r, Math.sin(a) * r, z, Math.cos(a) * nr * sg, Math.sin(a) * nr * sg, nz * sg, bellC, t * 0.5, side);
      }
    }
    for (let k = 0; k < RINGS; k++) for (let s = 0; s < SEG; s++) {
      const i0 = base + k * (SEG + 1) + s, i1 = i0 + 1, i2 = i0 + SEG + 1, i3 = i2 + 1;
      if (side) I.push(i0, i1, i2, i1, i3, i2); else I.push(i0, i2, i1, i1, i2, i3);
    }
  }
  // tube along a path: pts [[x,y,z]], radius per point, part id, colour
  const tube = (pts, rad, sides, part, c, auxFn) => {
    const base = P.length / 3;
    for (let k = 0; k < pts.length; k++) {
      const p0 = pts[Math.max(0, k - 1)], p1 = pts[Math.min(pts.length - 1, k + 1)];
      let tx = p1[0] - p0[0], ty = p1[1] - p0[1], tz = p1[2] - p0[2];
      const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
      // a frame: any vector not parallel to the tangent
      let ux = 0, uy = 0, uz = 1;
      if (Math.abs(tz) > 0.9) { ux = 1; uz = 0; }
      let bx = ty * uz - tz * uy, by = tz * ux - tx * uz, bz = tx * uy - ty * ux;
      const bl = Math.hypot(bx, by, bz) || 1; bx /= bl; by /= bl; bz /= bl;
      const cx = by * tz - bz * ty, cy = bz * tx - bx * tz, cz = bx * ty - by * tx;
      const R = typeof rad === 'function' ? rad(k) : rad;
      for (let s = 0; s <= sides; s++) {
        const a = s / sides * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
        const nx = bx * ca + cx * sa, ny = by * ca + cy * sa, nz = bz * ca + cz * sa;
        v(pts[k][0] + nx * R, pts[k][1] + ny * R, pts[k][2] + nz * R, nx, ny, nz, c, auxFn(k), part);
      }
    }
    for (let k = 0; k < pts.length - 1; k++) for (let s = 0; s < sides; s++) {
      const i0 = base + k * (sides + 1) + s, i1 = i0 + 1, i2 = i0 + sides + 1, i3 = i2 + 1;
      I.push(i0, i2, i1, i1, i2, i3);
    }
  };
  // four horseshoe gonads round the stomach, opening inward
  for (let g = 0; g < 4; g++) {
    const ga = g * Math.PI / 2 + Math.PI / 4;
    const cx = Math.cos(ga) * 0.17, cy = Math.sin(ga) * 0.17;
    const pts = [];
    const NS = lo ? 8 : 14;
    for (let k = 0; k <= NS; k++) {
      const u = ga + Math.PI + (0.22 + k / NS * 0.56 - 0.5) * Math.PI * 2 + Math.PI;
      pts.push([cx + Math.cos(u) * 0.085, cy + Math.sin(u) * 0.085, 0.25 + Math.sin(k * 1.3) * 0.008]);
    }
    tube(pts, (k) => 0.024 * Math.sin((k + 0.5) / (NS + 1) * Math.PI) + 0.008, lo ? 4 : 6, 2, [0.6, 0.45, 0.7, 0], (k) => k / NS * 0.3);
  }
  // the stalk down to the arms
  tube([[0, 0, 0.27], [0, 0, 0.16], [0, 0, 0.06]], 0.045, 8, 4, tenC, () => 0.5);
  // oral arms: four folded frilly curtains hanging from the stalk
  const NA = lo ? 12 : 22;
  for (let arm = 0; arm < 4; arm++) {
    const aa = arm * Math.PI / 2;
    const dx = Math.cos(aa), dy = Math.sin(aa);
    const px = -dy, py = dx;
    const base = P.length / 3;
    for (let k = 0; k <= NA; k++) {
      const t = k / NA;
      const z = 0.08 - t * 1.15;
      const sx = dx * (0.04 + t * 0.06), sy = dy * (0.04 + t * 0.06);
      const w = 0.11 * (1 - t * 0.75);
      for (let e = 0; e < 3; e++) {
        // across: edge, spine, edge; the spine sits deeper, the curtain folds in a V
        const side = e - 1;
        const out = side === 0 ? 0 : w;
        const ruff = side === 0 ? 0 : 0.035 * (1 - t * 0.5) * Math.sin(t * 40 + arm * 2 + side * 1.4);
        const x = sx + px * side * out * 0.8 + dx * (out * 0.6 + ruff);
        const y = sy + py * side * out * 0.8 + dy * (out * 0.6 + ruff);
        v(x, y, z + (side === 0 ? 0 : Math.sin(t * 33 + side) * 0.015), dx, dy, 0.1, [armC[0], armC[1], armC[2], e / 2], 0.5 + t * 1.2, 3);
      }
    }
    for (let k = 0; k < NA; k++) for (let e = 0; e < 2; e++) {
      const i0 = base + k * 3 + e, i1 = i0 + 1, i2 = i0 + 3, i3 = i2 + 1;
      I.push(i0, i2, i1, i1, i2, i3);
    }
  }
  // the fringe: fine tentacles from the margin, flat ribbons
  const NT = lo ? 12 : 28, NK = lo ? 7 : 12;
  for (let tt = 0; tt < NT; tt++) {
    const a = (tt + 0.5) / NT * Math.PI * 2;
    const [r0, z0] = prof(0.97);
    const len = 1.6 + ((tt * 7) % 5) * 0.25;
    const base = P.length / 3;
    for (let k = 0; k <= NK; k++) {
      const t = k / NK;
      const r = r0 * (1 - t * 0.12);
      const x = Math.cos(a) * r, y = Math.sin(a) * r, z = z0 - t * len;
      const w = 0.006 * (1 - t * 0.7);
      v(x - Math.sin(a) * w, y + Math.cos(a) * w, z, Math.cos(a), Math.sin(a), 0, tenC, 0.5 + t * len, 4);
      v(x + Math.sin(a) * w, y - Math.cos(a) * w, z, Math.cos(a), Math.sin(a), 0, tenC, 0.5 + t * len, 4);
    }
    for (let k = 0; k < NK; k++) { const i0 = base + k * 2; I.push(i0, i0 + 2, i0 + 1, i0 + 1, i0 + 2, i0 + 3); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(Nn, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(C, 4));
  geo.setAttribute('aux', new THREE.Float32BufferAttribute(A, 2));
  geo.setIndex(I);
  const deform = /* glsl */`
    float d = aux.x;
    float pulse = pow(0.5 + 0.5 * sin(ph * 6.2831), 2.0);
    if (d <= 0.5) { float k = d / 0.5; float kk = k * k; p.xy *= 1.0 - pulse * 0.2 * kk; p.z += pulse * 0.07 * kk - pulse * 0.03; }
    else {
      float h = d - 0.5;
      p.x += sin(uTime * 1.3 + h * 1.9 + ph * 3.0) * 0.1 * h; p.y += cos(uTime * 1.1 + h * 1.4) * 0.1 * h;
      p.xy *= 1.0 - pulse * 0.12;
      p.z += pulse * 0.05;
    }
  `;
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U, uGlowCol: { value: new THREE.Vector3(0.45, 1.1, 1.3) } },
    vertexShader: JELLY_VS(deform), fragmentShader: JELLY_FS,
    side: THREE.DoubleSide, transparent: true, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  });
  return new Herd(geo, mat, eco.jellies.length);
}

function makeAngler() {
  const b = new Builder();
  const skin = rgb('#120e0d'), skin2 = rgb('#1c1613'), tooth = rgb('#e9e3d0'), lure = rgb('#ffe9a8', 1), eye = rgb('#9fe7ff', 0.4);
  // big head + body
  // the profile, smoothed (Catmull-Rom) into many rings so the round body has no facets
  const prof = [[0.55, 0.05, 0.05], [0.48, 0.3, 0.32], [0.3, 0.42, 0.42], [0.05, 0.36, 0.36], [-0.25, 0.22, 0.2], [-0.5, 0.1, 0.08], [-0.6, 0.05, 0.04]];
  const rings = [];
  const sub = isPhone ? 2 : 3;
  for (let i = 0; i < prof.length - 1; i++) {
    const p0 = prof[Math.max(0, i - 1)], p1 = prof[i], p2 = prof[i + 1], p3 = prof[Math.min(prof.length - 1, i + 2)];
    for (let j = 0; j < sub; j++) {
      const t = j / sub, t2 = t * t, t3 = t2 * t;
      const cr = (k) => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3);
      rings.push({ z: cr(0), rx: Math.max(0.02, cr(2)), ry: Math.max(0.02, cr(1)) });
    }
  }
  rings.push({ z: -0.6, rx: 0.04, ry: 0.05 });
  const l0 = b.count;
  b.lathe(rings, isPhone ? 14 : 22, (k, ang) => (Math.sin(ang) < -0.3 ? skin2 : skin), (R) => 0);
  // a soft lumpy body: low bumps pushed out along the normals (the seam column moves with its twin)
  for (let v = l0; v < b.count; v++) {
    const x = b.p[v * 3], y = b.p[v * 3 + 1], z = b.p[v * 3 + 2];
    const k = 1 + 0.045 * Math.sin(x * 13 + z * 5) * Math.sin(y * 11 - z * 7) + 0.025 * Math.sin(x * 29 + y * 23 + z * 17);
    if (z > -0.45 && z < 0.5) { b.p[v * 3] = x * k; b.p[v * 3 + 1] = y * k; }
  }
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
  return new Herd(geo, creatureMaterial(deform, { rim: 0.12, glowCol: [1.6, 1.3, 0.8], skin: [7.0, 0.5, 0.3, 0.008], sss: [1.0, 0.3, 0.22, 0.7], wet: 0.25 }), 8);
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
  uniform float uLen;
  varying vec3 vW; varying vec3 vN; varying vec4 vC; varying float vGlow; varying vec2 vAux;
  varying vec3 vO; varying vec3 vON;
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
    // skin coordinates in metres: across the body, and along it by arc length
    vO = vec3(p.x * s, p.y * s, u * uLen + p.z * s); vON = n;
    gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
  }`;

class SpineHerd {
  constructor(geo, deform, cap, opt) {
    const { geo: g, attrs } = instanced(geo, cap, [['iRow', 4], ['iAnim', 4]]);
    this.geo = g; this.a = attrs; this.cap = cap; this.n = 0;
    const mat = new THREE.ShaderMaterial({
      defines: opt.skin ? { SKIN: 1 } : {},
      uniforms: { ...U, ...skinUniforms(opt), uLen: { value: opt.len || 1 }, uSpine: { value: spineTex }, uSilver: { value: opt.silver || 0 }, uRim: { value: opt.rim || 0.2 }, uAlpha: { value: opt.alpha || 1 }, uGlowCol: { value: new THREE.Vector3(...(opt.glowCol || [1, 1, 1])) } },
      vertexShader: SPINE_VS(deform), fragmentShader: CREATURE_FS(opt.extra || '', opt.skinHgt || '', opt.skinAlb || ''), side: THREE.DoubleSide,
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
function spineTube(radius, nRings, seg, colorFn, extras, uMap) {
  const b = new Builder();
  for (let k = 0; k <= nRings; k++) {
    const u = uMap ? uMap(k / nRings) : k / nRings;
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
  return new SpineHerd(geo, deform, 9, { rim: 0.3, glowCol: [0.7, 1.4, 1.6], len: 5, skin: [6.0, 0.35, 0.25, 0.004], sss: [1.0, 0.4, 0.3, 0.4] });
}

// five gill slits on each side behind the head: deep curved grooves with a raised
// flap behind each, dark inside with a glint of red gill
const LEVI_GILLS = /* glsl */`
    float gS = 0.0;
    if (vAux.y >= 10.0 && vAux.y < 11.0) {
      float gA = (vAux.y - 10.0) * 6.2831853;
      float gsa = sin(gA);
      float gz = vO.z - 0.35 * gsa * gsa;
      float gk = (gz - 7.4) / 0.95;
      float gd = abs(fract(gk) - 0.5) * 0.95;
      float gin = step(0.0, gk) * step(gk, 5.0) * smoothstep(-0.7, -0.5, gsa) * smoothstep(0.45, 0.3, gsa) * step(0.5, abs(cos(gA)));
      gS = (1.0 - smoothstep(0.025, 0.07, gd)) * gin;
      float flap = smoothstep(0.07, 0.12, gd) * (1.0 - smoothstep(0.12, 0.3, gd)) * step(0.5, fract(gk)) * gin;
      hgt += -gS * 2.2 + flap * 0.6;
    }
`;
const LEVI_GILLS_ALB = /* glsl */`
    alb = mix(alb, vec3(0.05, 0.012, 0.012), gS * 0.85);
`;

function makeLevi() {
  const hide = rgb('#2b3b4b'), hide2 = rgb('#34485c'), belly = rgb('#6d7f8c'), pore = rgb('#59f2ff', 1), eye = rgb('#ffe2a0', 1), fin = rgb('#2a3c4a', 0.05);
  const rings = isPhone ? 44 : 72, seg = isPhone ? 14 : 30;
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
    // ---- the head, built for the lamp: jaw, teeth, eyes in lidded sockets, barnacles ----
    const rxy = (u) => { const r = rv(u); return [r, r * (u < 0.1 ? 0.82 : 0.95)]; };
    let seed = 1234567;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const mouthSa = (u) => -0.34 + 0.12 * Math.min(1, u / 0.075);
    // the jaw: under the mouth line the head steps in and hangs lower, so the lower jaw
    // reads as its own bone tucked under the upper lip
    const nTube = (rings + 1) * (seg + 1);
    for (let v = 0; v < nTube; v++) {
      const u = b.a[v * 2], a = (b.a[v * 2 + 1] - 10) * Math.PI * 2;
      if (u > 0.095) continue;
      const fade = 1 - Math.min(1, Math.max(0, (u - 0.07) / 0.025));
      if (Math.sin(a) < mouthSa(u)) {
        b.p[v * 3] *= 1 - 0.075 * fade;
        b.p[v * 3 + 1] = b.p[v * 3 + 1] * (1 - 0.075 * fade) - 0.3 * fade;
      }
    }
    const ivory = rgb('#b3aa92'), chalk = rgb('#c4c0b4'), chalk2 = rgb('#a8a296'), pit = rgb('#221e1a');
    // teeth hanging from the upper lip past the lower jaw, longest toward the front
    for (const side of [1, -1]) {
      const nT = isPhone ? 9 : 16;
      for (let k = 0; k < nT; k++) {
        const u = 0.008 + (k / (nT - 1)) * 0.064 + (rnd() - 0.5) * 0.002;
        const m = mouthSa(u), a = side > 0 ? Math.asin(m) : Math.PI - Math.asin(m);
        const [rx, ry] = rxy(u);
        const ox = Math.cos(a), oy = Math.sin(a);
        const px = ox * rx * 0.985, py = oy * ry * 0.985;
        if (rnd() < 0.22) continue;   // a few lost
        const len = (0.5 - 0.28 * k / nT) * (0.45 + 0.7 * rnd()), w = 0.045 + 0.035 * rnd();
        const s0 = b.count;
        b.vert(px - oy * 0.0 + 0, py, -w, ox, oy, 0, ivory, u, 41);
        b.vert(px, py, w, ox, oy, 0, ivory, u, 41);
        b.vert(px - ox * w, py - oy * w, 0, ox, oy, 0, ivory, u, 41);
        b.vert(px + ox * len * (0.1 + 0.3 * rnd()), py - len, (rnd() - 0.5) * 0.16, ox, -0.3, 0, ivory, u, 41);
        b.tri(s0, s0 + 1, s0 + 3); b.tri(s0 + 1, s0 + 2, s0 + 3); b.tri(s0 + 2, s0, s0 + 3);
      }
    }
    // the eyes: a wet globe set in a thick lidded socket, a metre across
    const uE = 0.05, saE = 0.2, rE = 0.6;
    for (const side of [1, -1]) {
      const a = side > 0 ? Math.asin(saE) : Math.PI - Math.asin(saE);
      const [rx, ry] = rxy(uE);
      const sx = Math.cos(a) * rx, sy = Math.sin(a) * ry;
      let nx = Math.cos(a) / rx, ny = Math.sin(a) / ry; const nl = Math.hypot(nx, ny); nx /= nl; ny /= nl;
      const cx = sx + nx * rE * 0.15, cy = sy + ny * rE * 0.15;
      const U0 = 18, V0 = 12, s0 = b.count;
      for (let j = 0; j <= V0; j++) {
        const th = j / V0 * Math.PI;
        for (let i = 0; i <= U0; i++) {
          const ph = i / U0 * Math.PI * 2;
          // sphere axis along the outward normal: e1 round the body, e2 along it
          const ca = Math.cos(th), sa = Math.sin(th);
          const dx = nx * ca + (-ny) * sa * Math.cos(ph), dy = ny * ca + nx * sa * Math.cos(ph), dz = sa * Math.sin(ph);
          b.vert(cx + dx * rE, cy + dy * rE, dz * rE, dx, dy, dz, rgb('#101418'), uE, 40);
        }
      }
      for (let j = 0; j < V0; j++) for (let i = 0; i < U0; i++) {
        const q = s0 + j * (U0 + 1) + i;
        b.tri(q, q + U0 + 1, q + 1); b.tri(q + 1, q + U0 + 1, q + U0 + 2);
      }
      // the lids: a thick torus of hide round the globe, heavier above
      const T0 = 26, R0 = 9, t0 = b.count, auxA = 10 + (((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2);
      for (let j = 0; j <= T0; j++) {
        const ph = j / T0 * Math.PI * 2;
        const c1 = Math.cos(ph), s1 = Math.sin(ph);
        const heavy = 1 + 0.35 * Math.max(0, c1 * Math.sign(ny + 1e-3));
        for (let i = 0; i <= R0; i++) {
          const ps = i / R0 * Math.PI * 2;
          const rr = 0.2 * heavy;
          // ring centre round the eye, tube cross-section in (radial, normal)
          const radX = (-ny) * c1, radY = nx * c1, radZ = s1;
          const ox2 = radX * Math.cos(ps) + nx * Math.sin(ps), oy2 = radY * Math.cos(ps) + ny * Math.sin(ps), oz2 = radZ * Math.cos(ps);
          const Rr = rE * 0.98 + 0.06;
          b.vert(sx + nx * 0.02 + radX * Rr + ox2 * rr, sy + ny * 0.02 + radY * Rr + oy2 * rr, radZ * Rr + oz2 * rr, ox2, oy2, oz2, hide, uE, auxA);
        }
      }
      for (let j = 0; j < T0; j++) for (let i = 0; i < R0; i++) {
        const q = t0 + j * (R0 + 1) + i;
        b.tri(q, q + R0 + 1, q + 1); b.tri(q + 1, q + R0 + 1, q + R0 + 2);
      }
    }
    // barnacles in clusters over the head and back, as on an old whale
    const nC = isPhone ? 8 : 16;
    for (let c = 0; c < nC; c++) {
      const uc = 0.006 + rnd() * 0.16;
      let sac = -0.1 + rnd() * 1.1;
      if (Math.abs(uc - uE) < 0.025 && Math.abs(sac - saE) < 0.35) sac = 0.9;
      const sideC = rnd() < 0.5 ? 1 : -1;
      const nB = 10 + Math.floor(rnd() * (isPhone ? 8 : 22));
      const spread = 0.18 + rnd() * 0.32;
      for (let k = 0; k < nB; k++) {
        const g1 = (rnd() + rnd() - 1) * spread, g2 = (rnd() + rnd() - 1) * spread;
        const u = Math.max(0.004, uc + g1 / 92);
        const [rx, ry] = rxy(u);
        const a0 = sideC > 0 ? Math.asin(Math.min(0.99, sac)) : Math.PI - Math.asin(Math.min(0.99, sac));
        const a = a0 + g2 / Math.max(rx, 1);
        const px = Math.cos(a) * rx, py = Math.sin(a) * ry;
        let nx = Math.cos(a) / rx, ny = Math.sin(a) / ry; const nl = Math.hypot(nx, ny); nx /= nl; ny /= nl;
        const rb = 0.04 + rnd() * rnd() * 0.11, h = rb * (0.45 + rnd() * 0.4);
        const col = rnd() < 0.5 ? chalk : chalk2;
        const s0 = b.count, N = 6;
        for (let i = 0; i < N; i++) {
          const ph = i / N * Math.PI * 2 + rnd() * 0.3;
          const e1 = Math.cos(ph), e2 = Math.sin(ph);
          // base ring sunk into the skin, top ring narrower and ragged
          b.vert(px - nx * 0.03 + (-ny) * e1 * rb, py - ny * 0.03 + nx * e1 * rb, e2 * rb, (-ny) * e1 + nx * 0.5, nx * e1 + ny * 0.5, e2, col, u, 42);
          const tr = rb * (0.45 + rnd() * 0.12), th = h * (0.85 + rnd() * 0.3);
          b.vert(px + nx * th + (-ny) * e1 * tr, py + ny * th + nx * e1 * tr, e2 * tr, (-ny) * e1 * 0.5 + nx, nx * e1 * 0.5 + ny, e2 * 0.5, col, u, 42);
        }
        const ci = b.vert(px + nx * h * 0.5, py + ny * h * 0.5, 0, nx, ny, 0, pit, u, 42);
        for (let i = 0; i < N; i++) {
          const a0 = s0 + i * 2, a1 = s0 + ((i + 1) % N) * 2;
          b.tri(a0, a1, a0 + 1); b.tri(a1, a1 + 1, a0 + 1);
          b.tri(a0 + 1, a1 + 1, ci);
        }
      }
    }
  }, (t) => Math.pow(t, 1.35));   // rings packed toward the head, where the camera meets it
  const deform = /* glsl */`
    if (aux.y > 0.5 && aux.y < 1.5 && abs(p.x) > 3.0) p.y += sin(ph * 0.7 - u * 4.0) * 2.0 * (abs(p.x) - 3.0) / 8.0;
    if (aux.y >= 2.0 && aux.y < 9.0) { p.x += sin(uTime * 0.8 + aux.y * 3.0) * 0.6 * (aux.y - 2.0); }
  `;
  // photophores drawn per pixel: two rows of pulsing dots along each flank,
  // a mouth line and a pale eye; the pulse travels from head to tail
  const extra = /* glsl */`
    if (vAux.y >= 10.0 && vAux.y < 11.0) {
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
      col += vec3(0.25, 0.85, 1.0) * dots * body * pulse * (0.9 + vGlow * 1.6);
      // (folds, wrinkles, scars, wet sheen and flesh are the shared skin path)
      vec3 Ld = normalize(uLampPos.xyz - vW);
      float inC;
      vec3 li = lampAt(vW, n, inC);
      vec3 Hh = normalize(Ld + V);
      // the mouth: a dark seam around the snout
      float mLine = -0.34 + 0.12 * min(1.0, u / 0.075);
      float mouth = (1.0 - smoothstep(0.015, 0.05, abs(sa - mLine + 0.02))) * (1.0 - smoothstep(0.07, 0.085, u));
      col *= 1.0 - mouth * 0.9;
    } else if (vAux.y > 39.5 && vAux.y < 40.5) {
      // the eye: a gold iris with fine radial fibres and a dark limbal ring, a wide
      // pupil that throws the lamp straight back (a tapetum, as in deep sea eyes), and a
      // clear wet cornea with a sharp catchlight and the water mirrored in it
      vec3 on2 = normalize(vON);
      vec3 ax = normalize(vec3(sign(vO.x) * 0.96, 0.24, 0.0));
      vec3 e1 = vec3(0.0, 0.0, 1.0), e2 = normalize(cross(e1, ax));
      float ct = dot(on2, ax);
      float tx = dot(on2, e1), ty = dot(on2, e2);
      float rr = length(vec2(tx, ty)) * step(0.0, ct);
      float th = atan(ty, tx);
      float fib = 0.75 + 0.25 * sin(th * 46.0 + sin(th * 7.0) * 2.0) * sin(th * 23.0 + 1.3);
      vec3 irisC = mix(vec3(0.42, 0.13, 0.025), vec3(0.85, 0.45, 0.12), smoothstep(0.62, 0.22, rr)) * fib;
      irisC *= 1.0 - smoothstep(0.66, 0.8, rr) * 0.9;
      float iris = step(0.0, ct) * (1.0 - smoothstep(0.8, 0.84, rr));
      float pupil = 1.0 - smoothstep(0.2, 0.235, length(vec2(tx * 0.6, ty * 1.3)));
      vec3 eAlb = mix(vec3(0.012, 0.012, 0.014), irisC, iris);
      eAlb = mix(eAlb, vec3(0.004), pupil * iris);
      vec3 Le = normalize(uLampPos.xyz - vW);
      float icE;
      vec3 lampE = lampAt(vW, Le, icE);
      vec3 diffE = eAlb * (lampE * max(dot(n, Le), 0.0) + skyAmbient(vW.y, n.y) + pointLights(vW, n));
      vec3 Re = reflect(-V, n);
      float Fe = 0.02 + 0.98 * pow(1.0 - max(dot(n, V), 0.0), 5.0);
      vec3 specE = lampE * (pow(max(dot(Re, Le), 0.0), 1500.0) * 60.0 + pow(max(dot(Re, Le), 0.0), 120.0) * 0.12);
      vec3 envE = (fogColor(Re) * 0.35 + sunAt(vW.y) * smoothstep(0.6, 0.95, Re.y) * 0.3) * Fe;
      float tap = pow(max(dot(V, Le), 0.0), 16.0);
      vec3 shine = vec3(1.0, 0.55, 0.22) * pupil * iris * (lampE * tap * 0.05 + 0.002 + vGlow * 0.01);
      col = diffE + specE + envE + shine;
    } else if (vAux.y > 40.5 && vAux.y < 41.5) {
      // teeth: ivory, wet, translucent at the tips
      col += alb * vec3(0.5, 0.35, 0.25) * fres * 0.4;
    } else if (vAux.y <= 1.0) {
      // fins: radiating rays of cartilage, thinner and paler toward the trailing edge
      float ray = 0.5 + 0.5 * sin(vAux.x * 900.0);
      col *= (0.75 + 0.25 * ray) * (1.0 - 0.45 * vAux.y) * 0.7;
    }
  `;
  return new SpineHerd(geo, deform, 1, { rim: 0.5, glowCol: [0.8, 1.5, 1.8], extra, len: 92, skin: [0.75, 1.0, 0.55, 0.045], sss: [1.0, 0.32, 0.24, 0.5], wet: 0.45, skinHgt: LEVI_GILLS, skinAlb: LEVI_GILLS_ALB });
}

function makeChain() {
  const body = rgb('#c8f3ff', 0.12), node = rgb('#ffd7f8', 1);
  const geo = spineTube((u) => {
    const bump = Math.abs(Math.sin(u * Math.PI * 25));
    const r = 0.1 + bump * 0.17;
    return [r, r];
  }, 100, 6, (u, a, k) => (k % 4 === 0 ? node : body));
  // glow wave: iAnim.y is the wave position along the chain (0..1, negative = none)
  const extra = /* glsl */`
    float wpos = vGlow;
    if (wpos >= 0.0) { float d = abs(vAux.x - wpos); col += vec3(0.5, 1.4, 1.6) * exp(-d * 18.0) * 2.5; }
    // jelly flesh: clear in the middle, the light caught at its edges, and a faint glow of its own
    col *= mix(0.22, 1.0, fres);
    col += vec3(0.1, 0.42, 1.0) * (0.015 + fres * 0.22) * smoothstep(-80.0, -180.0, vW.y);
  `;
  const deform = /* glsl */`
    p.x += sin(uTime * 0.6 + u * 12.0 + ph) * 0.05;
  `;
  return new SpineHerd(geo, deform, 6, { rim: 0.7, alpha: 0.2, transparent: true, glowCol: [0.8, 1.3, 1.6], extra });
}

// --------------------------------------------------------------------------
export const creatures = { herds: [], spines: [] };
export { creatureMaterial, Herd, fishBody, FISH_WAVE };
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
    glow(j.x, j.y + 0.1 * j.s, j.z, 3.2 * j.s, 0.3, 0.8, 1.0, j.glow * 0.45);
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
    for (let k = 3; k < 40; k += 4) glow(n[k * 3], n[k * 3 + 1], n[k * 3 + 2], 5, 0.25, 0.8, 1.0, 0.1);
    // its eye
    const fx = n[0] - n[3], fz = n[2] - n[5], fl = Math.hypot(fx, fz) || 1;
    for (const sx of [-1, 1]) glow(n[0] + fx * 0.2 + (fz / fl) * 3.4 * sx, n[1] + 0.9, n[2] + fz * 0.2 - (fx / fl) * 3.4 * sx, 0.35, 1.0, 0.75, 0.4, 0.12 + L.eye * 0.4);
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
      glow(c.nodes[k * 3], c.nodes[k * 3 + 1], c.nodes[k * 3 + 2], 1.0 + w * 2, 0.6, 0.85, 1.0, 0.08 + w * 1.2);
    }
    row++;
  }
  H.chain.end();
  spineTex.needsUpdate = true;
}
function speedOf(o) { return Math.hypot(o.vx, o.vy, o.vz); }
