// The world prepass and ground truth ambient occlusion (GTAO).
// The prepass draws the opaque world once with a tiny material into a full resolution view normal buffer and a float
// depth texture. Those feed the AO (half resolution, three slices, cosine weighted horizon search, then a depth aware
// blur), the volumetric lighting and the soft particles.

import * as THREE from 'three';
import { U, COMMON } from './shaderlib.js';

const VS = `in vec3 position; out vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
function pass(fs, uniforms) {
  return new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VS, fragmentShader: 'precision highp float;\nin vec2 vUv; out vec4 o;\n' + fs, uniforms, depthTest: false, depthWrite: false });
}

const PRE_VS = /* glsl */`
uniform mat4 uVmProj; uniform float uUseVm;
varying vec3 vN;
void main() {
  vec3 n = normal;
#ifdef USE_INSTANCING
  n = mat3(instanceMatrix) * n;
#endif
  vN = normalMatrix * n;
  vec4 wp = modelMatrix *
#ifdef USE_INSTANCING
    instanceMatrix *
#endif
    vec4(position, 1.0);
  gl_Position = (uUseVm > 0.5 ? uVmProj : projectionMatrix) * viewMatrix * wp;
}`;
const PRE_FS = /* glsl */`
varying vec3 vN;
void main() {
  vec3 n = vN; float l = length(n);
  n = l > 1e-4 ? n / l : vec3(0.0, 0.0, 1.0);
  if (!gl_FrontFacing) n = -n;
  gl_FragColor = vec4(n * 0.5 + 0.5, 1.0);
}`;

const GTAO = /* glsl */`
#define varying in
#define texture2D texture
${COMMON}
uniform sampler2D tDepth, tNormal;
uniform mat4 uInvProj, uCamWorld;
uniform vec2 uRes;
uniform float uRadius, uProjScale, uPower;
const float PI = 3.14159265;
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
vec3 vpos(vec2 uv, float d) { vec4 p = uInvProj * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0); return p.xyz / p.w; }
vec2 snapUv(vec2 uv) { return (floor(uv * uRes) + 0.5) / uRes; }
vec3 vposAt(vec2 uv) { uv = snapUv(uv); return vpos(uv, texture(tDepth, uv).r); }
void main() {
  vec2 uv = snapUv(vUv);
  float d0 = texture(tDepth, uv).r;
  if (d0 >= 0.99999) { o = vec4(1.0, 1.0, 1.0, 1e4); return; }
  vec3 P = vpos(uv, d0);
  vec3 N = normalize(texture(tNormal, uv).xyz * 2.0 - 1.0);
  // the soft shadows of the pit and the roof, solved here once per half resolution pixel (then denoised by the blur)
  vec3 Pw = (uCamWorld * vec4(P, 1.0)).xyz, Nw = normalize(mat3(uCamWorld) * N);
  float shPit = pitShadow(Pw, Nw), shTop = topShadow(Pw, Nw);
  vec3 V = normalize(-P);
  float rpx = uRadius * uProjScale / max(-P.z, 0.05);
  if (rpx < 1.5) { o = vec4(1.0, shPit, shTop, -P.z); return; }
  rpx = min(rpx, 160.0);
  float n1 = ign(gl_FragCoord.xy), n2 = ign(gl_FragCoord.xy * 1.7 + 23.0);
  float vis = 0.0;
  const int SL = 3; const int ST = 7;
  float R2 = uRadius * uRadius;
  for (int s = 0; s < SL; s++) {
    float phi = (float(s) + n1) / float(SL) * PI;
    vec2 dir = vec2(cos(phi), sin(phi));
    vec3 d3 = vec3(dir, 0.0);
    vec3 od = d3 - dot(d3, V) * V;
    vec3 odn = normalize(od);
    vec3 axis = normalize(cross(d3, V));
    vec3 pN = N - axis * dot(N, axis);
    float pNL = length(pN) + 1e-4;
    float cosN = clamp(dot(pN / pNL, V), -1.0, 1.0);
    float n = sign(dot(pN, odn)) * acos(cosN);
    float hp = -1.0, hm = -1.0;
    for (int k = 0; k < ST; k++) {
      float t = (float(k) + n2) / float(ST);
      t = t * t;
      float px = max(t * rpx, float(k) + 1.0);
      vec2 off = dir * px / uRes;
      vec3 Sp = vposAt(uv + off) - P;
      vec3 Sm = vposAt(uv - off) - P;
      float lp = dot(Sp, Sp), lm = dot(Sm, Sm);
      float wp = clamp(1.0 - lp / R2, 0.0, 1.0), wm = clamp(1.0 - lm / R2, 0.0, 1.0);
      hp = max(hp, mix(-1.0, dot(Sp, V) * inversesqrt(lp + 1e-6), wp));
      hm = max(hm, mix(-1.0, dot(Sm, V) * inversesqrt(lm + 1e-6), wm));
    }
    float h1 = acos(clamp(hp, -1.0, 1.0));
    float h0 = -acos(clamp(hm, -1.0, 1.0));
    h0 = n + max(h0 - n, -PI * 0.5);
    h1 = n + min(h1 - n, PI * 0.5);
    float sn = sin(n);
    float a0 = 0.25 * (-cos(2.0 * h0 - n) + cosN + 2.0 * h0 * sn);
    float a1 = 0.25 * (-cos(2.0 * h1 - n) + cosN + 2.0 * h1 * sn);
    vis += pNL * (a0 + a1);
  }
  vis = clamp(vis / float(SL), 0.0, 1.0);
  vis = pow(vis, uPower);
  o = vec4(vis, shPit, shTop, -P.z);
}`;

const BLUR = /* glsl */`
uniform sampler2D tAO; uniform vec2 uTexel;
void main() {
  vec4 c = texture(tAO, vUv);
  float z = c.a;
  vec3 sum = vec3(0.0); float wsum = 0.0;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    vec4 s = texture(tAO, vUv + vec2(float(x), float(y)) * uTexel);
    float w = exp(-abs(s.a - z) / (0.03 * z + 0.02)) * (1.0 - 0.1 * float(abs(x) + abs(y)));
    sum += s.rgb * w; wsum += w;
  }
  o = vec4(sum / max(wsum, 1e-4), z);
}`;

export class Prepass {
  constructor(renderer, opts) {
    this.r = renderer; this.opts = opts;
    this.mat = new THREE.ShaderMaterial({ vertexShader: PRE_VS, fragmentShader: PRE_FS, side: THREE.FrontSide, uniforms: { uVmProj: opts.vmProj, uUseVm: { value: 0 } } });
    this.rt = null;
  }
  setSize(w, h) {
    if (this.rt) this.rt.dispose();
    const dt = new THREE.DepthTexture(w, h, THREE.FloatType);
    this.rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.UnsignedByteType, depthBuffer: true, depthTexture: dt, generateMipmaps: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.w = w; this.h = h;
  }
  render(scene, camera) {
    const r = this.r;
    r.setRenderTarget(this.rt);
    r.setClearColor(0x8080ff, 1);
    r.clear(true, true, false);
    scene.overrideMaterial = this.mat;
    r.render(scene, camera);
    scene.overrideMaterial = null;
  }
  // add the guns and gloves to the depth (after the AO, which must not see them) so the air in front of them is thin
  renderVm(scene, camera, layer) {
    const r = this.r, m = camera.layers.mask;
    r.setRenderTarget(this.rt);
    camera.layers.set(layer);
    this.mat.uniforms.uUseVm.value = 1;
    scene.overrideMaterial = this.mat;
    r.render(scene, camera);
    scene.overrideMaterial = null;
    this.mat.uniforms.uUseVm.value = 0;
    camera.layers.mask = m;
  }
}

export class SSAO {
  constructor(renderer, opts) {
    this.r = renderer; this.opts = opts;
    this.scene = new THREE.Scene();
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.quad = new THREE.Mesh(g, null); this.quad.frustumCulled = false; this.scene.add(this.quad);
    this.mAO = pass(GTAO, Object.assign({}, U, { uCamWorld: { value: new THREE.Matrix4() }, tDepth: { value: null }, tNormal: { value: null }, uInvProj: { value: new THREE.Matrix4() }, uRes: { value: new THREE.Vector2() }, uRadius: { value: 1.1 }, uProjScale: { value: 500 }, uPower: { value: 1.35 } }));
    this.mBlur = pass(BLUR, { tAO: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this.rtA = null; this.rtB = null;
  }
  setSize(w, h) {
    const hw = Math.max(1, w >> 1), hh = Math.max(1, h >> 1);
    if (this.rtA) { this.rtA.dispose(); this.rtB.dispose(); }
    const o = { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    this.rtA = new THREE.WebGLRenderTarget(hw, hh, o);
    this.rtB = new THREE.WebGLRenderTarget(hw, hh, o);
    this.fw = hw; this.fh = hh;
    this.mAO.uniforms.uRes.value.set(hw, hh);
    this.mBlur.uniforms.uTexel.value.set(1 / hw, 1 / hh);
  }
  get texture() { return this.rtB.texture; }
  render(pre, camera) {
    const r = this.r, u = this.mAO.uniforms;
    u.tDepth.value = pre.rt.depthTexture; u.tNormal.value = pre.rt.texture;
    u.uInvProj.value.copy(camera.projectionMatrixInverse);
    u.uCamWorld.value.copy(camera.matrixWorld);
    u.uProjScale.value = 0.5 * this.fh * camera.projectionMatrix.elements[5];
    this.quad.material = this.mAO; r.setRenderTarget(this.rtA); r.render(this.scene, this.cam);
    this.mBlur.uniforms.tAO.value = this.rtA.texture;
    this.quad.material = this.mBlur; r.setRenderTarget(this.rtB); r.render(this.scene, this.cam);
  }
}
