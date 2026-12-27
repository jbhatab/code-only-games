// Surface materials: three's standard PBR material, patched with storm light through each room's
// windows (solved per pixel), lightning bounce, world space water stains, peeling paper, dust and wet floors.
import * as THREE from 'three';
import { ROOMS } from './layout.js';
import { windows, GW, GH } from './world.js';
import { PUDDLES } from './layout.js';
import { bakeTextures } from './textures.js';

export const M = { surface: {}, tex: null };

export const U = {
  uMoon: { value: 0.03 },
  uLightning: { value: 0 },
  uTime: { value: 0 },
  uStorm: { value: new THREE.Color(0.62, 0.72, 0.95) },
  uGrime: { value: null },
  uWet: { value: null },
  uDetail: { value: null },
  uWinA: { value: [] }, uWinB: { value: [] }, uWinC: { value: [] },
  uRoomWin: { value: [] },
  uPower: { value: 0 },
};

function windowUniforms() {
  const A = [], B = [], C = [], RW = [];
  for (let k = 0; k < ROOMS.length; k++) {
    const start = A.length;
    let cnt = 0;
    for (const w of windows) {
      if (w.room !== k || cnt >= 4) continue;
      cnt++;
      A.push(new THREE.Vector4(w.axis, w.plane, w.from, w.to));
      const panes = Math.max(1, Math.round(w.width / 0.55));
      B.push(new THREE.Vector4(w.sill, w.top, w.inward, panes));
      let L;
      if (w.wall === 'n') L = new THREE.Vector3(0.28, 1.0, -0.95);
      else if (w.wall === 's') L = new THREE.Vector3(-0.3, 1.0, 0.95);
      else if (w.wall === 'w') L = new THREE.Vector3(-0.95, 1.0, 0.25);
      else L = new THREE.Vector3(0.95, 1.0, -0.25);
      L.normalize();
      const strength = (w.frosted ? 0.35 : 1) * (w.wall === 's' ? 1.0 : 0.7);
      C.push(new THREE.Vector4(L.x, L.y, L.z, strength));
    }
    RW.push(new THREE.Vector2(start, cnt));
  }
  while (A.length < 28) { A.push(new THREE.Vector4()); B.push(new THREE.Vector4(0, 0, 1, 1)); C.push(new THREE.Vector4(0, 1, 0, 0)); }
  U.uWinA.value = A; U.uWinB.value = B; U.uWinC.value = C; U.uRoomWin.value = RW;
}

function wetTexture() {
  const W = GW, H = GH; // 0.25 m per texel
  const data = new Uint8Array(W * H * 4);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = (i + 0.5) * 0.25, z = (j + 0.5) * 0.25;
    let w = 0;
    for (const [px, pz, r] of PUDDLES) {
      const d = Math.hypot(x - px, z - pz);
      if (d < r * 1.3) w = Math.max(w, Math.min(1, (1 - d / (r * 1.3)) * 1.6));
    }
    data[(j * W + i) * 4] = Math.round(w * 255);
    data[(j * W + i) * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

const VERT_PARS = /* glsl */`
attribute vec2 info;
varying vec3 vWPos;
varying vec3 vWNrm;
varying float vSky;
flat varying int vRoom;
uniform vec2 uUvScale;
`;
const VERT_MAIN = /* glsl */`
{
  vec4 hwp = vec4(transformed, 1.0);
  vec3 hwn = objectNormal;
  #ifdef USE_INSTANCING
    hwp = instanceMatrix * hwp;
    hwn = mat3(instanceMatrix) * hwn;
  #endif
  hwp = modelMatrix * hwp;
  vWPos = hwp.xyz;
  vWNrm = normalize(mat3(modelMatrix) * hwn);
  vSky = info.y;
  vRoom = int(floor(info.x + 0.5));
}
`;
const UV_VERT = /* glsl */`
vec2 huv = uv * uUvScale;
#ifdef USE_MAP
  vMapUv = huv;
#endif
#ifdef USE_NORMALMAP
  vNormalMapUv = huv;
#endif
`;

export const FRAG_PARS = /* glsl */`
varying vec3 vWPos;
varying vec3 vWNrm;
varying float vSky;
flat varying int vRoom;
uniform float uMoon, uLightning, uTime, uGrimeAmt, uWetAmt, uPeel, uDust;
uniform vec3 uStorm;
uniform sampler2D uGrime;
uniform sampler2D uWet;
uniform vec4 uWinA[28];
uniform vec4 uWinB[28];
uniform vec4 uWinC[28];
uniform vec2 uRoomWin[20];
float hTexRough = 1.0;
float hWet = 0.0;
float hPeel = 0.0;
`;

const FRAG_GRIME = /* glsl */`
#ifdef USE_MAP
  hTexRough = sampledDiffuseColor.a;
  diffuseColor.a = opacity;
#endif
{
  vec3 an = abs(vWNrm);
  vec2 gp = an.y > 0.6 ? vWPos.xz : (an.x > an.z ? vWPos.zy : vWPos.xy);
  vec4 g1 = texture2D(uGrime, gp * 0.083);
  vec4 g2 = texture2D(uGrime, gp * 0.29 + vec2(0.37, 0.71));
  float isWall = 1.0 - step(0.6, an.y);
  float ceilF = step(0.6, -vWNrm.y);
  float sf = g1.r * 0.65 + g2.g * 0.35;
  float leak = isWall * (smoothstep(1.8, 4.0, vWPos.y) * 0.2 + smoothstep(0.8, 0.0, vWPos.y) * 0.14) + ceilF * 0.02;
  float st = sf + leak;
  float stain = smoothstep(0.56, 0.62, st);
  float rim = smoothstep(0.03, 0.0, abs(st - 0.59));
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.6, 0.47, 0.32), stain * uGrimeAmt);
  diffuseColor.rgb *= 1.0 - rim * 0.4 * uGrimeAmt;
  float drip = isWall * smoothstep(0.6, 0.85, texture2D(uGrime, vec2(gp.x * 0.7, gp.y * 0.04)).a) * smoothstep(0.2, 2.2, vWPos.y);
  diffuseColor.rgb *= 1.0 - drip * 0.38 * uGrimeAmt;
  // wallpaper lets go at the seams and up near the cornice, where the damp gets in
  float along = an.x > an.z ? vWPos.z : vWPos.x;
  float seamD = abs(fract(along / 0.53 + 0.5) - 0.5) * 0.53;
  float seamNear = smoothstep(0.12, 0.0, seamD);
  float peelN = g2.b * 0.6 + g1.b * 0.4 + smoothstep(1.9, 3.4, vWPos.y) * 0.13 + seamNear * 0.07 * smoothstep(1.2, 2.6, vWPos.y) - 0.03;
  hPeel = uPeel * isWall * smoothstep(0.695, 0.705, peelN);
  float peelEdge = uPeel * isWall * smoothstep(0.025, 0.0, abs(peelN - 0.7));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.25, 0.23, 0.19) * (0.6 + 0.4 * g1.g), hPeel);
  diffuseColor.rgb *= 1.0 - peelEdge * 0.7;
  float mold = smoothstep(0.68, 0.84, g2.r) * (isWall * (smoothstep(0.45, 0.0, vWPos.y) + smoothstep(2.4, 3.4, vWPos.y)) + ceilF * 0.6);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03, 0.035, 0.025), clamp(mold, 0.0, 1.0) * 0.65 * uGrimeAmt);
  float up = smoothstep(0.6, 0.95, vWNrm.y);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.30, 0.29, 0.27), up * uDust * (0.3 + 0.7 * g1.g));
  #ifdef HOTEL_FLOOR
    float w = texture2D(uWet, vWPos.xz / vec2(63.0, 35.0)).r;
    hWet = clamp(smoothstep(0.1, 0.5, w + (g2.r - 0.5) * 0.5) * uWetAmt, 0.0, 1.0);
    diffuseColor.rgb *= 1.0 - hWet * 0.5;
  #endif
}
`;

const FRAG_ROUGH = /* glsl */`
float roughnessFactor = roughness * hTexRough;
roughnessFactor = mix(roughnessFactor, 0.04, hWet);
roughnessFactor = mix(roughnessFactor, 0.95, hPeel);
`;

const FRAG_NORMAL = /* glsl */`
#ifdef USE_NORMALMAP
  float hCav = texture2D(normalMap, vNormalMapUv).a;
  diffuseColor.rgb *= mix(1.0, hCav, 0.85);
#endif
normal = normalize(mix(normal, normalize(vNormal), hWet * 0.92 + hPeel * 0.4));
`;

export const FRAG_STORM = /* glsl */`
{
  if (vRoom >= 0) {
    vec2 rw = uRoomWin[vRoom];
    int s0 = int(rw.x + 0.5); int cnt = int(rw.y + 0.5);
    for (int i = 0; i < 4; i++) {
      if (i >= cnt) break;
      int k = s0 + i;
      vec4 A = uWinA[k]; vec4 B = uWinB[k]; vec4 C = uWinC[k];
      vec3 Lw = C.xyz;
      bool xPlane = A.x < 1.0;
      float pc = xPlane ? vWPos.x : vWPos.z;
      float lc = xPlane ? Lw.x : Lw.z;
      float t = (A.y - pc) / lc;
      if (t <= 0.0) continue;
      vec3 hit = vWPos + Lw * t;
      float along = xPlane ? hit.z : hit.x;
      float soft = 0.02 + t * 0.012;
      float inX = smoothstep(A.z - soft, A.z + soft, along) * smoothstep(A.w + soft, A.w - soft, along);
      float inY = smoothstep(B.x - soft, B.x + soft, hit.y) * smoothstep(B.y + soft, B.y - soft, hit.y);
      float pw = (A.w - A.z) / B.w;
      float fx = fract((along - A.z) / pw);
      float bars = smoothstep(0.0, 0.05 + t * 0.01, min(fx, 1.0 - fx) * pw);
      float fy = fract((hit.y - B.x) / 0.62);
      bars *= smoothstep(0.0, 0.03 + t * 0.008, min(fy, 1.0 - fy) * 0.62);
      float rain = 0.7 + 0.3 * texture2D(uGrime, vec2(along * 0.6, hit.y * 0.2 + uTime * 0.07)).a;
      float wpatch = inX * inY * bars * rain * C.w;
      if (wpatch < 0.001) continue;
      IncidentLight wl;
      wl.direction = normalize((viewMatrix * vec4(Lw, 0.0)).xyz);
      wl.color = uStorm * wpatch * (uMoon + uLightning * 9.0) / (1.0 + t * 0.08);
      wl.visible = true;
      RE_Direct(wl, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
    }
  }
  #if defined( RE_IndirectDiffuse )
    irradiance += uStorm * vSky * (uMoon * 0.22 + uLightning * 2.4);
  #endif
}
`;

function patch(shader, opts) {
  Object.assign(shader.uniforms, {
    uMoon: U.uMoon, uLightning: U.uLightning, uTime: U.uTime, uStorm: U.uStorm,
    uGrime: U.uGrime, uWet: U.uWet, uWinA: U.uWinA, uWinB: U.uWinB, uWinC: U.uWinC, uRoomWin: U.uRoomWin,
    uUvScale: { value: new THREE.Vector2(opts.scale[0], opts.scale[1]) },
    uGrimeAmt: { value: opts.grime }, uWetAmt: { value: opts.wet }, uPeel: { value: opts.peel }, uDust: { value: opts.dust },
  });
  let vs = shader.vertexShader;
  vs = vs.replace('#include <common>', '#include <common>\n' + VERT_PARS);
  vs = vs.replace('#include <uv_vertex>', UV_VERT);
  vs = vs.replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n' + VERT_MAIN);
  shader.vertexShader = vs;
  let fs = shader.fragmentShader;
  if (opts.floor) fs = '#define HOTEL_FLOOR\n' + fs;
  fs = fs.replace('#include <common>', '#include <common>\n' + FRAG_PARS);
  fs = fs.replace('#include <map_fragment>', '#include <map_fragment>\n' + FRAG_GRIME);
  fs = fs.replace('#include <roughnessmap_fragment>', FRAG_ROUGH);
  fs = fs.replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + FRAG_NORMAL);
  fs = fs.replace('#include <lights_fragment_maps>', FRAG_STORM + '\n#include <lights_fragment_maps>');
  shader.fragmentShader = fs;
}

function surf(tex, opts) {
  const o = Object.assign({ scale: [1, 1], rough: 1, metal: 0, grime: 0.7, dust: 0.25, peel: 0, wet: 0, floor: false, normalScale: 1, color: 0xffffff }, opts);
  const m = new THREE.MeshStandardMaterial({
    map: tex ? tex.map : null, normalMap: tex ? tex.normal : null, roughness: o.rough, metalness: o.metal,
    vertexColors: true, color: o.color,
  });
  if (tex) m.normalScale.set(o.normalScale, o.normalScale);
  m.onBeforeCompile = (shader) => patch(shader, o);
  m.customProgramCacheKey = () => 'hotel' + (o.floor ? 'F' : '') + (tex ? 'T' : '');
  return m;
}

export function makeMaterials(renderer, phone) {
  windowUniforms();
  const T = bakeTextures(renderer, phone);
  M.tex = T;
  U.uGrime.value = T.grime;
  U.uWet.value = wetTexture();
  U.uDetail.value = T.detail;
  M.cookie = T.cookie;
  const S = M.surface;
  S.floor_marble = surf(T.marble, { scale: [1 / 1.2, 1 / 1.2], rough: 1, grime: 0.35, dust: 0.3, wet: 1, floor: true });
  S.floor_wood = surf(T.wood, { scale: [1 / 1.6, 1 / 1.6], rough: 1, grime: 0.4, dust: 0.35, wet: 1, floor: true });
  S.floor_parquet = surf(T.parquet, { scale: [1 / 1.4, 1 / 1.4], rough: 1, grime: 0.4, dust: 0.3, wet: 1, floor: true });
  S.floor_carpet = surf(T.carpet, { scale: [1 / 2.2, 1 / 2.2], rough: 1, grime: 0.6, dust: 0.25, wet: 0.85, floor: true, normalScale: 0.6 });
  S.floor_tile = surf(T.tile, { scale: [1 / 0.9, 1 / 0.9], rough: 1, grime: 0.6, dust: 0.25, wet: 1, floor: true });
  S.floor_concrete = surf(T.concrete, { scale: [1 / 3, 1 / 3], rough: 1, grime: 0.8, dust: 0.3, wet: 1, floor: true });
  S.runner = surf(T.runner, { scale: [1, 1], rough: 1, grime: 0.5, dust: 0.2, wet: 0.9, floor: true, normalScale: 0.6 });
  S.ceiling = surf(T.ceiling, { scale: [1 / 3, 1 / 3], rough: 1, grime: 0.75, dust: 0, peel: 0 });
  S.wall_damask = surf(T.damask, { scale: [1, 1], rough: 1, grime: 0.9, peel: 1, dust: 0 });
  S.wall_stripe = surf(T.stripe, { scale: [1, 1], rough: 1, grime: 0.9, peel: 1, dust: 0 });
  S.wall_panel = surf(T.panel, { scale: [1 / 1.2, 1 / 1.2], rough: 1, grime: 0.5, dust: 0 });
  S.wall_wains = surf(T.wains, { scale: [1 / 0.9, 1], rough: 1, grime: 0.5, dust: 0 });
  S.wall_tilelow = surf(T.tilelow, { scale: [1 / 0.6, 1 / 0.6], rough: 1, grime: 0.7, dust: 0 });
  S.wall_tile = surf(T.paint, { scale: [1 / 2, 1 / 2], rough: 1, grime: 1.0, dust: 0 });
  S.wall_plaster = surf(T.plaster, { scale: [1 / 2, 1 / 2], rough: 1, grime: 1.0, dust: 0 });
  S.wall_brick = surf(T.brick, { scale: [1 / 1.2, 1 / 1.2], rough: 1, grime: 0.6, dust: 0 });
  S.trim = surf(T.woodfine, { scale: [1 / 0.8, 1 / 0.8], rough: 1, grime: 0.5, dust: 0.4 });
  S.default = surf(null, { color: 0x888888 });
  M.doorWood = surf(T.woodfine, { scale: [1, 1], rough: 1, grime: 0.6, dust: 0.3 });
  M.doorFront = surf(T.frontdoor, { scale: [1, 1], rough: 1, grime: 0.5, dust: 0.2 });
  M.patch = patch;
}

export function updateMaterialUniforms(camera) {
  // nothing per camera yet: uniforms are shared objects set by the director
}
