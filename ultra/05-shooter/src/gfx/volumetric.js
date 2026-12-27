// Volumetric light: the air of the hall, raymarched at half resolution against the prepass depth.
// Height fog that pools on the deck, a smoke column boiling up off the pit and drifting haze (a small 3D noise made
// here at start up), lit by the pit (through its shadow map, so the boss and the machines throw shafts of shadow), by
// the star through the turning fan (through the shaft map: moving god rays), by the planet window and by every high bay
// lamp. Out: in-scattered light and transmittance, blurred, applied in the composite.

import * as THREE from 'three';
import { U, COMMON, LAMPS } from './shaderlib.js';

const VS = `varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const MARCH = /* glsl */`
${COMMON}
uniform sampler2D tDepth;
uniform mat4 uInvProj, uCamWorld;
uniform vec2 uRes;
uniform float uSteps, uDens, uSmoke, uAmb;
varying vec2 vUv;
float hardPit(vec3 p) {
  vec3 v = p - uPitPos; float d = length(v); vec3 dir = v / max(d, 1e-3);
  if (dir.y < -0.5) return 1.0;
  float den = 1.0 + max(dir.y, -0.8);
  vec2 uv = dir.xz / den * uPitScale * 0.5 + 0.5;
  return step(d / uPitFar - 0.002, texture2D(tPitShadow, uv).r);
}
float hardOrtho(sampler2D t, mat4 M, vec3 p) {
  vec3 c = (M * vec4(p, 1.0)).xyz;
  if (c.x < 0.0 || c.y < 0.0 || c.x > 1.0 || c.y > 1.0) return 1.0;
  return step(c.z - 0.001, texture2D(t, c.xy).r);
}
float hg(float c, float g) { float g2 = g * g; return (1.0 - g2) / (12.566 * pow(1.0 + g2 - 2.0 * g * c, 1.5)); }
void main() {
  vec2 uv = vUv;
  float z = texture2D(tDepth, uv).r;
  vec4 vp = uInvProj * vec4(uv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0); vp /= vp.w;
  vec4 vf = uInvProj * vec4(uv * 2.0 - 1.0, 1.0, 1.0); vf /= vf.w;
  float tMax = min(z >= 1.0 ? 70.0 : length(vp.xyz), 70.0);
  vec3 ro = uCamWorld[3].xyz;
  vec3 rd = normalize((uCamWorld * vec4(normalize(vf.xyz), 0.0)).xyz);
  float jit = ignoise(gl_FragCoord.xy + fract(uTime * 7.0) * 37.0);
  int N = int(uSteps);
  float T = 1.0; vec3 S = vec3(0.0);
  float cF = dot(rd, -uFanDir), cW = dot(rd, -uWinDir);
  // (the forward peak is capped: looking up the shaft into the fan the dust would glare over the blades, which
  // should stand dark against the light)
  float phF = min(hg(cF, 0.55) * 12.566, 2.4), phW = hg(cW, 0.4) * 12.566;
  float prev = 0.0, dsum = 0.0;
  for (int i = 0; i < 48; i++) {
    if (i >= N) break;
    // steps packed toward the eye, where detail is
    float f = (float(i) + jit) / float(N);
    float t = tMax * f * f;
    float dt = t - prev; prev = t;
    vec3 p = ro + rd * t;
    // density: deck fog, a smoke column over the pit, drifting haze
    vec3 q = p * 0.07 + vec3(uTime * 0.02, -uTime * 0.035, uTime * 0.013);
    float n1 = texture(tNoise3, q).r;
    float n2 = texture(tNoise3, p * 0.19 + vec3(0.0, -uTime * 0.09, 0.0)).r;
    float hf = exp(-max(p.y + 1.0, 0.0) * 0.16);
    float pr = length(p.xz);
    float col = smoothstep(7.5, 2.0, pr) * smoothstep(-1.5, 1.0, p.y) * exp(-max(p.y, 0.0) * 0.07);
    // The air is clear except where something fills it: a thin layer pooled on the deck, heat haze and smoke over
    // the slag, and dust that hangs in the shafts of light (so the shafts read hard against dark structure).
    float bank = smoothstep(0.22, 0.86, n1 * 0.75 + n2 * 0.35);
    float fm = fanMask(p) * uFanI;
    float wm = winMask(p) * uWinI;
    // (the window's light fills a slab across half the hall: only a trace of dust there, or it veils every frame)
    float glob = (0.04 + hf * 0.45) * (0.25 + bank * 1.5);
    // (the dust thins toward the fan, so the column just under it stays clear and the blades read as silhouettes)
    float dust = (fm * 1.4 * (0.3 + 0.7 * smoothstep(16.0, 10.0, p.y)) + wm * 0.3) * (0.3 + bank * 1.4);
    float heat = smoothstep(9.0, 3.0, pr) * exp(-max(p.y + 1.0, 0.0) * 0.2) * (0.5 + bank) * 1.0 * uPit;
    float dens = uDens * (glob + dust + heat) + uSmoke * col * smoothstep(0.35, 0.75, n1 * 0.6 + n2 * 0.55) * uPit;
    if (p.y > 16.6) dens *= 0.2;
    // light reaching p
    vec3 L = vec3(0.0);
    {
      vec3 c = clamp(p, vec3(-4.6, -1.4, -4.6), vec3(4.6, 1.5, 4.6));
      vec3 d = c - p; float d2 = dot(d, d);
      L += SLAG_COL * (uPitI * uPit * hardPit(p) / (d2 + 18.0)) * 0.3;
    }
    if (fm > 0.001) L += FAN_COL * 5.5 * fm * hardOrtho(tFanShadow, uFanShadowM, p) * phF;
    if (wm > 0.001) L += WIN_COL * 2.2 * wm * hardOrtho(tWinShadow, uWinShadowM, p) * phW;
    L += uAmb * vec3(0.35, 0.42, 0.55);
    float ext = dens * dt;
    dsum += ext;
    S += T * L * dens * dt;
    T *= exp(-ext);
    if (T < 0.02) break;
  }
  // the roof lamps: the closed form of a point light's glow along the ray (inverse square falloff), with the cone and
  // phase taken at the closest point and the ray's mean density
  // (lamp light needs its own haze: the shared air is too clear now to show the cones)
  float md = max(dsum / max(prev, 1.0), uDens * 0.55);
  vec3 LS = vec3(0.0);
  for (int k = 0; k < ${LAMPS.length}; k++) {
    vec3 lp = uLampP[k] - ro;
    float tc = dot(lp, rd);
    float h = sqrt(max(dot(lp, lp) - tc * tc, 0.0) + 1.0);
    float I = (atan((tMax - tc) / h) - atan(-tc / h)) / h;
    vec3 pc = ro + rd * clamp(tc, 0.0, tMax);
    vec3 dn = normalize(uLampP[k] - pc);
    float cone = smoothstep(0.72, 0.97, dn.y);
    LS += cone * cone * hg(dot(rd, -dn), 0.3) * 12.566 * I;
  }
  S += LAMP_COL * (uLampI * 150.0 * 0.45) * LS * md * sqrt(T);
  gl_FragColor = vec4(S, T);
}`;

const BLUR = /* glsl */`
uniform sampler2D tSrc; uniform sampler2D tDepth; uniform vec2 uTexel; uniform vec2 uDir; uniform mat4 uProj;
varying vec2 vUv;
float lin(float z) { float n = z * 2.0 - 1.0; return uProj[3][2] / (n + uProj[2][2]); }
void main() {
  float z0 = lin(texture2D(tDepth, vUv).r);
  vec4 s = vec4(0.0); float w = 0.0;
  for (int i = -3; i <= 3; i++) {
    vec2 o = vUv + uDir * uTexel * float(i) * 1.5;
    float z = lin(texture2D(tDepth, o).r);
    float k = exp(-float(i * i) * 0.18) * exp(-abs(z - z0) / max(z0 * 0.06, 0.05));
    s += texture2D(tSrc, o) * k; w += k;
  }
  gl_FragColor = s / max(w, 1e-4);
}`;

export class Volumetric {
  constructor(renderer, opts = {}) {
    this.r = renderer;
    this.steps = opts.steps || 22;
    this.scene = new THREE.Scene();
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), null); this.quad.frustumCulled = false; this.scene.add(this.quad);
    this.u = Object.assign({}, U, {
      tDepth: { value: null }, uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() },
      uRes: { value: new THREE.Vector2() }, uSteps: { value: this.steps }, uDens: { value: 0.0022 }, uSmoke: { value: 0.016 }, uAmb: { value: 0.012 },
    });
    this.mMarch = new THREE.ShaderMaterial({ vertexShader: 'varying vec3 vWPos;\n' + VS, fragmentShader: MARCH, uniforms: this.u, depthTest: false, depthWrite: false });
    this.mBlur = new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: BLUR, depthTest: false, depthWrite: false,
      uniforms: { tSrc: { value: null }, tDepth: { value: null }, uTexel: { value: new THREE.Vector2() }, uDir: { value: new THREE.Vector2(1, 0) }, uProj: { value: new THREE.Matrix4() } } });
    this.rtA = null; this.rtB = null;
  }
  setSize(w, h) {
    if (this.rtA) { this.rtA.dispose(); this.rtB.dispose(); }
    const o = { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    this.rtA = new THREE.WebGLRenderTarget(w, h, o);
    this.rtB = new THREE.WebGLRenderTarget(w, h, o);
    this.u.uRes.value.set(w, h);
    this.mBlur.uniforms.uTexel.value.set(1 / w, 1 / h);
  }
  get texture() { return this.rtA.texture; }
  render(depthTex, camera) {
    const r = this.r, u = this.u;
    u.tDepth.value = depthTex;
    u.uInvProj.value.copy(camera.projectionMatrixInverse);
    u.uCamWorld.value.copy(camera.matrixWorld);
    this.quad.material = this.mMarch; r.setRenderTarget(this.rtA); r.render(this.scene, this.cam);
    const b = this.mBlur.uniforms;
    b.tDepth.value = depthTex; b.uProj.value.copy(camera.projectionMatrix);
    b.tSrc.value = this.rtA.texture; b.uDir.value.set(1, 0);
    this.quad.material = this.mBlur; r.setRenderTarget(this.rtB); r.render(this.scene, this.cam);
    b.tSrc.value = this.rtB.texture; b.uDir.value.set(0, 1);
    r.setRenderTarget(this.rtA); r.render(this.scene, this.cam);
  }
}
