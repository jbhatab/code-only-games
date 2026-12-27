// Time of day and weather along the route, the sky, the sun, the fog, and
// the reflection maps the glossy car uses. Everything keys off the leading
// player's distance along the road, so a place always looks the same.
import * as THREE from 'three';
import { clamp, lerp, smoothstep } from './util.js';

const C = (hex) => new THREE.Color(hex); // sRGB hex -> linear working colour

// Keyframes by distance along the road.
const KEYS = [
  { s: 0, elev: 9, az: 286, zen: '#2d5fa3', hor: '#f2b27c', sun: '#ffc68a', sunI: 3.4, fog: '#d9a982', dens: 0.00026, hemiS: '#9fb4cf', hemiG: '#b8834f', hemiI: 0.95, cloud: 0.18, rain: 0, snow: 0, wet: 0, storm: 0, dust: 1, exp: 1.0, head: 0 },
  { s: 2100, elev: 4.5, az: 284, zen: '#2a4c8a', hor: '#f39a5e', sun: '#ffa05a', sunI: 3.0, fog: '#d8936c', dens: 0.0003, hemiS: '#8ea2c4', hemiG: '#a5603c', hemiI: 0.85, cloud: 0.32, rain: 0, snow: 0, wet: 0, storm: 0, dust: 0.7, exp: 1.05, head: 0 },
  { s: 3500, elev: 0.8, az: 282, zen: '#283a6c', hor: '#e8785c', sun: '#ff7a44', sunI: 2.2, fog: '#b97a78', dens: 0.0005, hemiS: '#7f86b0', hemiG: '#7a4a3a', hemiI: 0.75, cloud: 0.55, rain: 0, snow: 0, wet: 0.1, storm: 0, dust: 0.2, exp: 1.15, head: 0.2 },
  { s: 4300, elev: -3, az: 280, zen: '#1b2848', hor: '#6c5c7e', sun: '#a383b0', sunI: 0.55, fog: '#4f5670', dens: 0.0016, hemiS: '#6a789c', hemiG: '#4a4434', hemiI: 0.86, cloud: 0.9, rain: 1, snow: 0, wet: 1, storm: 0.25, dust: 0, exp: 1.45, head: 0.8 },
  { s: 5300, elev: -4.5, az: 278, zen: '#18243f', hor: '#4a5676', sun: '#8a96c4', sunI: 0.42, fog: '#3e4760', dens: 0.0014, hemiS: '#566488', hemiG: '#3a3a34', hemiI: 0.8, cloud: 0.8, rain: 0.65, snow: 0, wet: 0.9, storm: 0.1, dust: 0, exp: 1.6, head: 1 },
  { s: 6200, elev: -6.5, az: 60, zen: '#14203e', hor: '#3a4c74', sun: '#8098cc', sunI: 0.34, fog: '#2c3752', dens: 0.0012, hemiS: '#46567e', hemiG: '#22242a', hemiI: 0.72, cloud: 0.65, rain: 0.15, snow: 0.35, wet: 0.5, storm: 0.2, dust: 0, exp: 1.75, head: 1 },
  { s: 7300, elev: 25, az: 60, zen: '#070b18', hor: '#1a2236', sun: '#6c7fb0', sunI: 0.2, fog: '#161c2c', dens: 0.0022, hemiS: '#34406a', hemiG: '#283040', hemiI: 0.78, cloud: 1, rain: 0, snow: 1, wet: 0.2, storm: 1, dust: 0, exp: 1.9, head: 1 },
  { s: 9200, elev: 25, az: 60, zen: '#070b18', hor: '#1a2236', sun: '#6c7fb0', sunI: 0.2, fog: '#161c2c', dens: 0.0024, hemiS: '#34406a', hemiG: '#283040', hemiI: 0.78, cloud: 1, rain: 0, snow: 1, wet: 0.2, storm: 1, dust: 0, exp: 1.9, head: 1 },
];
for (const k of KEYS) {
  for (const f of ['zen', 'hor', 'sun', 'fog', 'hemiS', 'hemiG']) k[f + 'C'] = C(k[f]);
}

export const atmo = {
  // shared uniforms: every patched material reads these objects
  u: {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunColor: { value: new THREE.Color() },
    uZenith: { value: new THREE.Color() },
    uHorizon: { value: new THREE.Color() },
    uCloud: { value: 0 },
    uStars: { value: 0 },
    uFlash: { value: 0 },
    uWet: { value: 0 },
    uSnow: { value: 0 },
    uSnowLine: { value: 430 },
    uNoise: { value: null },
    uFogViewToWorld: { value: new THREE.Matrix3() },
    uFogSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uFogSunColor: { value: new THREE.Color() },
    uFogCamY: { value: 0 },
    uFogFall: { value: 0.0045 },
    uFogBase: { value: 0 },
    uHeadPos: { value: new THREE.Vector3() },
    uHeadDir: { value: new THREE.Vector3(0, 0, -1) },
    uHeadOn: { value: 0 },
    uCamPos: { value: new THREE.Vector3() },
    uWind: { value: 0 },
    uDust: { value: 0 },
    uEnvMix: { value: 0 },
  },
  s: 0,
  rain: 0, snow: 0, wet: 0, storm: 0, dust: 0, head: 0, exposure: 1, sunElev: 0, night: 0,
  fogColor: new THREE.Color(), fogDensity: 0.0003,
  hemiSky: new THREE.Color(), hemiGround: new THREE.Color(), hemiI: 1,
  sunI: 1,
  envA: 0, envB: 0, envT: 0,
  flash: 0,
  keys: KEYS,
};

// ---- global fog: exponential, thicker low down, warmer toward the sun -----
THREE.ShaderChunk.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
varying float vFogDepth;
varying vec3 vFogView;
#endif`;
THREE.ShaderChunk.fog_vertex = /* glsl */ `
#ifdef USE_FOG
vFogDepth = - mvPosition.z;
vFogView = mvPosition.xyz;
#endif`;
THREE.ShaderChunk.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
uniform vec3 fogColor;
varying float vFogDepth;
varying vec3 vFogView;
#ifdef FOG_EXP2
uniform float fogDensity;
#else
uniform float fogNear;
uniform float fogFar;
#endif
uniform mat3 uFogViewToWorld;
uniform vec3 uFogSunDir;
uniform vec3 uFogSunColor;
uniform float uFogCamY;
uniform float uFogFall;
uniform float uFogBase;
#endif`;
THREE.ShaderChunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
float fogDist = length(vFogView);
vec3 fogW = uFogViewToWorld * (vFogView / max(fogDist, 0.001));
#ifdef FOG_EXP2
float fy0 = clamp(uFogCamY - uFogBase, -80.0, 4000.0);
float fb = fogW.y * fogDist * uFogFall;
float fh = exp(-uFogFall * fy0) * ((abs(fb) > 0.001) ? (1.0 - exp(-fb)) / fb : 1.0);
float fogFactor = 1.0 - exp(-fogDensity * fogDist * clamp(fh, 0.0, 3.0));
#else
float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
#endif
float fsun = pow(max(dot(fogW, uFogSunDir), 0.0), 5.0);
vec3 fcol = fogColor + uFogSunColor * fsun;
gl_FragColor.rgb = mix(gl_FragColor.rgb, fcol, fogFactor);
#endif`;

// Adds the shared uniforms to a built in material. extra(shader) may edit it.
export function patchMaterial(mat, extra) {
  // shader materials that use fog need the fog uniforms themselves
  if (mat.isShaderMaterial && mat.fog) {
    for (const k in THREE.UniformsLib.fog) if (!mat.uniforms[k]) mat.uniforms[k] = { value: THREE.UniformsLib.fog[k].value };
  }
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    for (const k in atmo.u) shader.uniforms[k] = atmo.u[k];
    if (prev) prev(shader, renderer);
    if (extra) extra(shader);
  };
  // make sure different patches never share a compiled program by accident
  const key = (mat.customProgramCacheKey ? mat.customProgramCacheKey() : '') + (extra ? extra.toString().length + ':' + hashStr(extra.toString()) : 'p');
  mat.customProgramCacheKey = () => key;
  return mat;
}
function hashStr(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  return h;
}

// ---- the sky dome -------------------------------------------------------------
export const skyVert = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;
export const skyFrag = /* glsl */ `
uniform vec3 uSunDir, uSunColor, uZenith, uHorizon;
uniform vec3 fogColorSky;
uniform float uCloud, uStars, uFlash, uTime, uSunVis, uStorm;
uniform sampler2D uNoise;
varying vec3 vDir;
float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  float sd = max(dot(d, uSunDir), 0.0);
  // gradient: zenith to horizon, horizon matches the fog so the land melts in
  float t = pow(1.0 - clamp(h, 0.0, 1.0), 4.0);
  vec3 col = mix(uZenith, uHorizon, t);
  col = mix(col, fogColorSky, smoothstep(0.12, -0.02, h));
  // sun glow and disc
  col += uSunColor * (pow(sd, 5.0) * 0.22 + pow(sd, 48.0) * 0.55) * (0.4 + 0.6 * uSunVis);
  col += uSunColor * smoothstep(0.99955, 0.99975, sd) * 26.0 * uSunVis;
  // stars
  if (uStars > 0.01 && h > 0.0) {
    vec3 q = floor(d * 420.0);
    float st = hash(q);
    float tw = 0.6 + 0.4 * sin(uTime * 3.0 + st * 60.0);
    col += vec3(0.8, 0.85, 1.0) * step(0.9975, st) * tw * uStars * (1.0 - uCloud * 0.85) * 2.0;
  }
  // clouds on a high layer
  if (h > -0.02) {
    vec2 uv = d.xz / (h + 0.12) * 0.22;
    uv += vec2(uTime * 0.0025, uTime * 0.0012);
    float n = texture2D(uNoise, uv * 0.45).r * 0.55 + texture2D(uNoise, uv * 1.3 + 0.37).g * 0.3 + texture2D(uNoise, uv * 3.7 + 0.11).b * 0.15;
    float cov = smoothstep(1.02 - uCloud * 0.75, 1.25 - uCloud * 0.6, n);
    float thick = smoothstep(0.45, 0.85, n);
    vec3 base = mix(uHorizon * 0.55 + uZenith * 0.25, uZenith * 0.5, 0.3 + 0.4 * uStorm);
    vec3 lit = uSunColor * (0.35 + 1.6 * pow(sd, 3.0)) * (1.0 - thick * 0.55) * (0.25 + 0.75 * uSunVis);
    vec3 cc = base * (1.0 - thick * 0.45) + lit * (0.4 + 0.6 * (1.0 - uStorm));
    cc += uFlash * vec3(0.55, 0.6, 0.8) * (0.4 + thick);
    float fade = smoothstep(-0.02, 0.18, h);
    col = mix(col, cc, cov * fade);
  }
  col += uFlash * vec3(0.12, 0.14, 0.2);
  gl_FragColor = vec4(col, 1.0);
}`;

export function makeSky(noiseTex) {
  const geo = new THREE.SphereGeometry(1, 48, 24);
  const mat = new THREE.ShaderMaterial({
    vertexShader: skyVert,
    fragmentShader: skyFrag,
    uniforms: {
      uSunDir: atmo.u.uSunDir,
      uSunColor: atmo.u.uSunColor,
      uZenith: atmo.u.uZenith,
      uHorizon: atmo.u.uHorizon,
      fogColorSky: { value: new THREE.Color() },
      uCloud: atmo.u.uCloud,
      uStars: atmo.u.uStars,
      uFlash: atmo.u.uFlash,
      uTime: atmo.u.uTime,
      uSunVis: { value: 1 },
      uStorm: { value: 0 },
      uNoise: { value: noiseTex },
    },
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    fog: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.scale.setScalar(5000);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return mesh;
}

// Sample the keyframes at distance s into a plain state object.
const tmpA = new THREE.Color(), tmpB = new THREE.Color();
export function sampleKeys(s, out) {
  let i = 0;
  while (i < KEYS.length - 2 && s > KEYS[i + 1].s) i++;
  const A = KEYS[i], B = KEYS[i + 1];
  const t0 = clamp((s - A.s) / (B.s - A.s), 0, 1);
  const t = t0 * t0 * (3 - 2 * t0);
  out.i = i; out.t = t;
  for (const f of ['elev', 'sunI', 'dens', 'hemiI', 'cloud', 'rain', 'snow', 'wet', 'storm', 'dust', 'exp', 'head']) out[f] = lerp(A[f], B[f], t);
  // azimuth: shortest way round
  let da = B.az - A.az;
  if (da > 180) da -= 360; if (da < -180) da += 360;
  out.az = A.az + da * t;
  for (const f of ['zen', 'hor', 'sun', 'fog', 'hemiS', 'hemiG']) {
    out[f] = out[f] || new THREE.Color();
    out[f].copy(A[f + 'C']).lerp(B[f + 'C'], t);
  }
  return out;
}

const st = {};
const v3 = new THREE.Vector3();
// Update all shared state for the leading distance s.
export function updateAtmo(s, time, camera, sky) {
  sampleKeys(s, st);
  atmo.s = s;
  const el = (st.elev * Math.PI) / 180, az = (st.az * Math.PI) / 180;
  // direction toward the sun (0 az = north = -z, clockwise)
  const sd = atmo.u.uSunDir.value.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
  atmo.sunElev = st.elev;
  atmo.night = smoothstep(0, -8, st.elev);
  atmo.u.uSunColor.value.copy(st.sun);
  atmo.u.uZenith.value.copy(st.zen);
  atmo.u.uHorizon.value.copy(st.hor);
  atmo.u.uCloud.value = st.cloud;
  atmo.u.uStars.value = smoothstep(-2, -9, st.elev) * (1 - st.storm * 0.7);
  atmo.u.uTime.value = time;
  atmo.rain = st.rain; atmo.snow = st.snow; atmo.wet = st.wet; atmo.storm = st.storm; atmo.dust = st.dust;
  atmo.head = st.head;
  atmo.u.uWet.value = st.wet;
  atmo.u.uSnow.value = st.snow;
  atmo.u.uDust.value = st.dust;
  atmo.u.uWind.value = 0.3 + st.storm * 0.9 + st.rain * 0.3;
  atmo.exposure = st.exp;
  atmo.fogColor.copy(st.fog);
  atmo.fogDensity = st.dens;
  atmo.hemiSky.copy(st.hemiS); atmo.hemiGround.copy(st.hemiG); atmo.hemiI = st.hemiI;
  atmo.sunI = st.sunI;
  // the sun fades into the haze as it sets; below the horizon it is moonlight
  const vis = smoothstep(-1.5, 2.5, st.elev);
  atmo.u.uFogSunColor.value.copy(st.sun).multiplyScalar(0.55 * vis * (1 - st.cloud * 0.5));
  atmo.u.uFogSunDir.value.copy(sd);
  if (sky) {
    sky.material.uniforms.fogColorSky.value.copy(st.fog).lerp(st.hor, 0.35);
    sky.material.uniforms.uSunVis.value = vis * (1 - st.cloud * 0.6);
    sky.material.uniforms.uStorm.value = st.storm;
  }
  atmo.envA = st.i; atmo.envB = Math.min(KEYS.length - 1, st.i + 1); atmo.envT = st.t;
  atmo.u.uEnvMix.value = st.t;
  if (camera) {
    atmo.u.uFogViewToWorld.value.setFromMatrix4(camera.matrixWorld);
    atmo.u.uFogCamY.value = camera.position.y;
    atmo.u.uCamPos.value.copy(camera.position);
  }
  atmo.u.uFlash.value = atmo.flash;
  void v3;
  return atmo;
}

// Pre-render one reflection map per keyframe, so the car's clear coat can
// blend between them as the light changes.
export function buildEnvMaps(renderer, noiseTex) {
  const pm = new THREE.PMREMGenerator(renderer);
  const scene = new THREE.Scene();
  const sky = makeSky(noiseTex);
  sky.scale.setScalar(50);
  scene.add(sky);
  // a ground disc and a ring of far ridges give the clear coat a horizon line
  const groundMat = new THREE.MeshBasicMaterial({ color: 0x000000 });
  const ground = new THREE.Mesh(new THREE.CircleGeometry(48, 48), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -1.2;
  scene.add(ground);
  const N = 120, rp = [], ri = [];
  for (let k = 0; k <= N; k++) {
    const a = (k / N) * Math.PI * 2;
    const h = 1.2 + 2.6 * Math.abs(Math.sin(a * 3.0 + 0.6)) * (0.5 + 0.5 * Math.sin(a * 7.0 + 1.1)) + 0.9 * Math.abs(Math.sin(a * 17.0));
    const x = Math.sin(a) * 44, z = Math.cos(a) * 44;
    rp.push(x, -1.2, z, x, h, z);
    if (k < N) { const b = k * 2; ri.push(b, b + 2, b + 1, b + 1, b + 2, b + 3); }
  }
  const ridgeGeo = new THREE.BufferGeometry();
  ridgeGeo.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3));
  ridgeGeo.setIndex(ri);
  const ridgeMat = new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.DoubleSide });
  const ridge = new THREE.Mesh(ridgeGeo, ridgeMat);
  scene.add(ridge);
  const maps = [];
  for (const k of KEYS) {
    updateAtmo(k.s + 1, 0, null, sky);
    groundMat.color.copy(atmo.hemiGround).multiplyScalar(0.35 + atmo.hemiI * 0.25).lerp(atmo.fogColor, 0.15);
    ridgeMat.color.copy(atmo.fogColor).multiplyScalar(0.55).lerp(atmo.hemiGround, 0.3);
    const rt = pm.fromScene(scene, 0.0, 0.1, 100, { size: 128 });
    maps.push(rt.texture);
  }
  pm.dispose();
  sky.geometry.dispose();
  sky.material.dispose();
  ground.geometry.dispose(); groundMat.dispose();
  ridgeGeo.dispose(); ridgeMat.dispose();
  return maps;
}
