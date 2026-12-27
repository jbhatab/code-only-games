// Time of day and weather along the route, the sky, the sun, the fog, and
// the reflection maps the glossy car uses. Everything keys off the leading
// player's distance along the road, so a place always looks the same.
import * as THREE from 'three';
import { clamp, lerp, smoothstep } from './util.js';

const C = (hex) => new THREE.Color(hex); // sRGB hex -> linear working colour

// Keyframes by distance along the road. sun/sunI: the sun while it is up;
// below the horizon the key light becomes the moon (moon, moonI) high in the
// north east. exp: exposure for the camera at this place.
const KEYS = [
  { s: 0, elev: 9, az: 286, zen: '#3767ae', hor: '#f3b98a', sun: '#ffc690', sunI: 3.6, moon: '#9fb4e8', moonI: 0, fog: '#d4b096', dens: 0.00016, cloud: 0.2, rain: 0, snow: 0, wet: 0, storm: 0, dust: 1, exp: 1.45, head: 0, high: 0.55 },
  { s: 2100, elev: 4.5, az: 284, zen: '#2f57a2', hor: '#f4a46c', sun: '#ffa865', sunI: 3.3, moon: '#9fb4e8', moonI: 0, fog: '#c2a594', dens: 0.00024, cloud: 0.32, rain: 0, snow: 0, wet: 0, storm: 0, dust: 0.7, exp: 1.64, head: 0, high: 0.65 },
  // the canyon: a clear deep blue slot of sky over the walls, the low sun lighting only their tops
  { s: 2600, elev: 3.5, az: 283, zen: '#5379b6', hor: '#d6a98a', sun: '#ffa262', sunI: 3.3, moon: '#9fb4e8', moonI: 0, fog: '#a9a7b0', dens: 0.0003, cloud: 0.14, rain: 0, snow: 0, wet: 0, storm: 0, dust: 0.45, exp: 2.3, head: 0, high: 0.3 },
  { s: 3250, elev: 1.6, az: 282, zen: '#4e6ca6', hor: '#d39a80', sun: '#ff9054', sunI: 2.9, moon: '#9fb4e8', moonI: 0.08, fog: '#a09aa4', dens: 0.0004, cloud: 0.25, rain: 0, snow: 0, wet: 0.05, storm: 0, dust: 0.25, exp: 2.4, head: 0.1, high: 0.4 },
  { s: 3500, elev: 0.9, az: 282, zen: '#3a5590', hor: '#d08a76', sun: '#ff8048', sunI: 2.6, moon: '#9fb4e8', moonI: 0.15, fog: '#8e8c9c', dens: 0.0005, cloud: 0.4, rain: 0, snow: 0, wet: 0.1, storm: 0, dust: 0.2, exp: 2.45, head: 0.2, high: 0.5 },
  { s: 4300, elev: -3, az: 280, zen: '#36445f', hor: '#7c7a90', sun: '#8a8fb5', sunI: 0.0, moon: '#a9b6d6', moonI: 0.55, fog: '#5d6579', dens: 0.0014, cloud: 0.95, rain: 1, snow: 0, wet: 1, storm: 0.25, dust: 0, exp: 2.90, head: 0.8, high: 0.0 },
  { s: 5300, elev: -4.5, az: 278, zen: '#1d2846', hor: '#5d6a8c', sun: '#8098cc', sunI: 0.0, moon: '#a6b6dc', moonI: 0.55, fog: '#4d5772', dens: 0.0012, cloud: 0.5, rain: 0.45, snow: 0, wet: 0.9, storm: 0.1, dust: 0, exp: 3.33, head: 1, high: 0.0 },
  { s: 6200, elev: -6.5, az: 278, zen: '#222f58', hor: '#7a6c98', sun: '#8098cc', sunI: 0.0, moon: '#a8b8e6', moonI: 0.5, fog: '#3e4a6c', dens: 0.0011, cloud: 0.6, rain: 0.15, snow: 0.35, wet: 0.5, storm: 0.2, dust: 0, exp: 3.77, head: 1, high: 0.0 },
  { s: 7300, elev: -14, az: 278, zen: '#1c2846', hor: '#3a4866', sun: '#6c7fb0', sunI: 0.0, moon: '#9fb2e6', moonI: 0.24, fog: '#2a3552', dens: 0.0018, cloud: 1, rain: 0, snow: 1, wet: 0.2, storm: 1, dust: 0, exp: 3.6, head: 1, high: 0.0 },
  { s: 9200, elev: -14, az: 278, zen: '#1c2846', hor: '#3a4866', sun: '#6c7fb0', sunI: 0.0, moon: '#9fb2e6', moonI: 0.24, fog: '#2a3552', dens: 0.002, cloud: 1, rain: 0, snow: 1, wet: 0.2, storm: 1, dust: 0, exp: 3.6, head: 1, high: 0.0 },
];
for (const k of KEYS) {
  for (const f of ['zen', 'hor', 'sun', 'fog', 'moon']) k[f + 'C'] = C(k[f]);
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
    uHigh: { value: 0 },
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
    uMist: { value: 0 },
    uMistBase: { value: 0 },
    uHeadPos: { value: new THREE.Vector3() },
    uHeadDir: { value: new THREE.Vector3(0, 0, -1) },
    uHeadOn: { value: 0 },
    uCamPos: { value: new THREE.Vector3() },
    uWind: { value: 0 },
    uDust: { value: 0 },
    uEnvMix: { value: 0 },
    uSkyI: { value: 1.6 },
    uKeyDir: { value: new THREE.Vector3(0, 1, 0) },
    uKeyCol: { value: new THREE.Color() },
  },
  s: 0,
  rain: 0, snow: 0, wet: 0, storm: 0, dust: 0, head: 0, exposure: 1, sunElev: 0, night: 0,
  fogColor: new THREE.Color(), fogDensity: 0.0003,
  sunI: 1,
  // the key light: the sun, or the moon after dark
  lightDir: new THREE.Vector3(0, 1, 0), lightColor: new THREE.Color(1, 1, 1), lightI: 1,
  moonDir: new THREE.Vector3(0.45, 0.62, -0.64).normalize(),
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
uniform float uMist;
uniform float uMistBase;
#endif`;
THREE.ShaderChunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
float fogDist = length(vFogView);
vec3 fogW = uFogViewToWorld * (vFogView / max(fogDist, 0.001));
#ifdef FOG_EXP2
float fy0 = clamp(uFogCamY - uFogBase, -80.0, 4000.0);
float fb = fogW.y * fogDist * uFogFall;
float fh = exp(-uFogFall * fy0) * ((abs(fb) > 0.001) ? (1.0 - exp(-fb)) / fb : 1.0);
// ground mist: a thin layer lying a little below the road, deepest in the hollows
float my0 = clamp(uFogCamY - uMistBase, -12.0, 400.0);
float mb = fogW.y * fogDist * 0.32;
float mh = exp(-0.32 * my0) * ((abs(mb) > 0.001) ? (1.0 - exp(-mb)) / mb : 1.0);
float fogFactor = 1.0 - exp(-fogDensity * fogDist * clamp(fh, 0.0, 3.0) - uMist * fogDist * clamp(mh, 0.0, 5.0));
#else
float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
#endif
float fsun = pow(max(dot(fogW, uFogSunDir), 0.0), 5.0);
vec3 fcol = fogColor + uFogSunColor * fsun;
gl_FragColor.rgb = mix(gl_FragColor.rgb, fcol, fogFactor);
#ifdef FOG_EXP2
// aerial perspective: distant ridges sink into a cooler veil whatever their height, layer behind layer
float aer = (1.0 - exp(-fogDensity * max(fogDist - 600.0, 0.0) * 0.7)) * (1.0 - fsun * 0.6);
gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor * vec3(0.74, 0.88, 1.2) + uFogSunColor * fsun * 0.5, aer);
#endif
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
uniform vec3 uSunDir, uSunColor, uZenith, uHorizon, uKeyDir, uKeyCol, uMoonDir;
uniform vec3 fogColorSky;
uniform float uCloud, uHigh, uStars, uFlash, uTime, uSunVis, uStorm, uSkyI, uMoonI;
uniform sampler2D uNoise;
varying vec3 vDir;
float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float hg(float c, float g) { float g2 = g * g; return (1.0 - g2) / (12.566 * pow(1.0 + g2 - 2.0 * g * c, 1.5)); }
float cloudD(vec2 uv) {
  return texture2D(uNoise, uv * 0.45).r * 0.52 + texture2D(uNoise, uv * 1.31 + 0.37).g * 0.3
       + texture2D(uNoise, uv * 3.7 + 0.11).b * 0.12 + texture2D(uNoise, uv * 9.3 + 0.71).a * 0.06;
}
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  float hz = clamp(h, 0.0, 1.0);
  // sky gradient, with the bright band of many times scattered light at the horizon
  float t = pow(1.0 - hz, 3.2);
  vec3 col = mix(uZenith, uHorizon, t);
  col *= 1.0 + 0.3 * exp(-hz * 14.0);
  col = mix(col, fogColorSky, smoothstep(0.1, -0.03, h));
  // the sun: a forward scattering glow, a wide warm halo and the disc
  float cs = dot(d, uSunDir);
  col += uSunColor * (hg(cs, 0.8) * 0.5 + hg(cs, 0.35) * 0.35) * uSunVis * (0.35 + 0.65 * t);
  col += uSunColor * smoothstep(0.99955, 0.99978, cs) * 40.0 * uSunVis;
  // the moon, with a faint ring of light round it in the haze
  float cm = dot(d, uMoonDir);
  float moonDisc = smoothstep(0.99925, 0.99945, cm);
  if (moonDisc > 0.0) {
    vec3 mx = normalize(cross(uMoonDir, vec3(0.0, 1.0, 0.0)));
    vec3 my = cross(mx, uMoonDir);
    vec2 mp = vec2(dot(d, mx), dot(d, my)) * 30.0;
    float mar = texture2D(uNoise, mp * 0.9 + 0.3).r;
    moonDisc *= 0.75 + 0.5 * smoothstep(0.35, 0.65, mar);
  }
  col += vec3(0.82, 0.86, 0.95) * moonDisc * 7.0 * uMoonI;
  col += vec3(0.45, 0.55, 0.85) * (hg(cm, 0.9) * 0.12 + hg(cm, 0.5) * 0.05) * uMoonI;
  // stars
  if (uStars > 0.01 && h > 0.0) {
    vec3 q = floor(d * 520.0);
    float st = hash(q);
    float tw = 0.6 + 0.4 * sin(uTime * 3.0 + st * 60.0);
    col += vec3(0.8, 0.85, 1.0) * step(0.9978, st) * tw * uStars * (0.4 + 0.6 * hz) * 2.0;
  }
  // high streaks of altocumulus and cirrus: thin, so the low sun lights their undersides
  // gold toward the sun and pink across the rest of the sky
  if (uHigh > 0.01 && h > -0.02) {
    vec2 uv2 = d.xz / (h + 0.06) * 0.07 + vec2(uTime * 0.0012, 0.0);
    uv2 = mat2(0.9, -0.44, 0.44, 0.9) * uv2;
    float n2 = texture2D(uNoise, uv2 * vec2(0.22, 0.9)).r * 0.55 + texture2D(uNoise, uv2 * vec2(0.8, 2.6) + 0.31).g * 0.3
             + texture2D(uNoise, uv2 * vec2(2.4, 6.5) + 0.77).b * 0.15;
    float cov2 = smoothstep(0.42, 0.72, n2) * smoothstep(-0.02, 0.12, h) * uHigh;
    float csp = max(cs, 0.0);
    vec3 hc = uSunColor * (0.9 + 3.0 * pow(csp, 6.0)) + uHorizon * 0.45;
    // thicker cores catch less light underneath
    hc *= 1.15 - 0.45 * smoothstep(0.6, 0.95, n2);
    col = mix(col, hc, cov2 * 0.9);
  }
  // a cloud deck seen from below: thick parts dark, thin edges bright with
  // light coming through, silver rims toward the sun or moon
  if (h > -0.02) {
    vec2 uv = d.xz / (h + 0.12) * 0.22;
    vec2 wind = vec2(uTime * 0.0025, uTime * 0.0012);
    uv += wind;
    float n = cloudD(uv);
    float cov = smoothstep(1.02 - uCloud * 0.75, 1.25 - uCloud * 0.6, n);
    float thick = smoothstep(0.45, 0.9, n);
    // density a little toward the light: lit faces are where it thins
    vec2 tl = normalize(uKeyDir.xz + 1e-4) * 0.05;
    float nl = cloudD(uv + tl);
    float lit = clamp(0.55 + (n - nl) * 3.0, 0.0, 1.0);
    vec3 amb = mix(uZenith, uHorizon, 0.55) * (1.0 - thick * 0.55);
    float ck = dot(d, uKeyDir);
    float trans = exp(-thick * 2.5);
    vec3 direct = uKeyCol * (0.05 + 0.55 * hg(ck, 0.6) * (0.4 + trans) + 0.04 * lit) * (0.35 + 0.65 * lit);
    vec3 cc = amb * (1.0 - uStorm * 0.25) + direct * (1.0 - uStorm * 0.45);
    // a cloud layer under the setting sun glows warm at its base
    cc += uSunColor * uSunVis * 0.25 * pow(max(cs, 0.0), 2.0) * (1.0 - thick);
    cc += uFlash * vec3(0.55, 0.6, 0.8) * (0.4 + thick);
    float fade = smoothstep(-0.02, 0.16, h);
    col = mix(col, cc, cov * fade);
  }
  col += uFlash * vec3(0.12, 0.14, 0.2);
  gl_FragColor = vec4(col * uSkyI, 1.0);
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
      uHigh: atmo.u.uHigh,
      uStars: atmo.u.uStars,
      uFlash: atmo.u.uFlash,
      uTime: atmo.u.uTime,
      uSunVis: { value: 1 },
      uStorm: { value: 0 },
      uSkyI: atmo.u.uSkyI,
      uKeyDir: { value: atmo.lightDir },
      uKeyCol: { value: new THREE.Color() },
      uMoonDir: { value: atmo.moonDir },
      uMoonI: { value: 0 },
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
  for (const f of ['elev', 'sunI', 'moonI', 'dens', 'cloud', 'high', 'rain', 'snow', 'wet', 'storm', 'dust', 'exp', 'head']) out[f] = lerp(A[f], B[f], t);
  // azimuth: shortest way round
  let da = B.az - A.az;
  if (da > 180) da -= 360; if (da < -180) da += 360;
  out.az = A.az + da * t;
  for (const f of ['zen', 'hor', 'sun', 'fog', 'moon']) {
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
  atmo.u.uHigh.value = st.high;
  atmo.u.uStars.value = smoothstep(-2, -9, st.elev) * (1 - st.storm * 0.7);
  atmo.u.uTime.value = time;
  atmo.rain = st.rain; atmo.snow = st.snow; atmo.wet = st.wet; atmo.storm = st.storm; atmo.dust = st.dust;
  atmo.head = st.head;
  atmo.u.uWet.value = st.wet;
  atmo.u.uSnow.value = st.snow;
  atmo.u.uDust.value = st.dust;
  atmo.u.uWind.value = 0.3 + st.storm * 0.9 + st.rain * 0.3;
  atmo.exposure = st.exp;
  // mist in the night forest's hollows
  atmo.u.uMist.value = 0.018 * smoothstep(4150, 4550, s) * (1 - smoothstep(5650, 5950, s));
  atmo.fogColor.copy(st.fog);
  atmo.fogDensity = st.dens;
  atmo.sunI = st.sunI;
  // key light: the sun fades as it sets, the moon takes over
  const sunUp = smoothstep(-1.0, 2.5, st.elev);
  const sunPart = st.sunI * sunUp;
  const moonPart = st.moonI * (1 - sunUp);
  atmo.lightI = sunPart + moonPart;
  const wm = moonPart / Math.max(1e-4, sunPart + moonPart);
  atmo.lightColor.copy(st.sun).lerp(st.moon, wm);
  atmo.lightDir.copy(sd);
  if (atmo.lightDir.y < 0.03) atmo.lightDir.y = 0.03;
  atmo.lightDir.normalize().lerp(atmo.moonDir, wm).normalize();
  // the sun fades into the haze as it sets; below the horizon it is moonlight
  const vis = smoothstep(-1.5, 2.5, st.elev);
  atmo.u.uFogSunColor.value.copy(st.sun).multiplyScalar(0.55 * vis * (1 - st.cloud * 0.5));
  atmo.u.uFogSunDir.value.copy(sd);
  if (sky) {
    sky.material.uniforms.fogColorSky.value.copy(st.fog).lerp(st.hor, 0.35);
    sky.material.uniforms.uSunVis.value = vis * (1 - st.cloud * 0.6);
    sky.material.uniforms.uStorm.value = st.storm;
    sky.material.uniforms.uKeyCol.value.copy(atmo.lightColor).multiplyScalar(atmo.lightI);
    atmo.u.uKeyCol.value.copy(sky.material.uniforms.uKeyCol.value);
    atmo.u.uKeyDir.value.copy(atmo.lightDir);
    sky.material.uniforms.uMoonI.value = smoothstep(1, -3, st.elev) * (1 - st.cloud * 0.55);
  }
  if (camera) {
    atmo.u.uFogViewToWorld.value.setFromMatrix4(camera.matrixWorld);
    atmo.u.uFogCamY.value = camera.position.y;
    atmo.u.uCamPos.value.copy(camera.position);
  }
  atmo.u.uFlash.value = atmo.flash;
  void v3;
  return atmo;
}
