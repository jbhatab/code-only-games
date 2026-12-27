// Shader injections shared by every lit surface in the foundry.
// The hall is lit almost entirely by analytic lights evaluated in the standard PBR path:
//   the casting pit and the open channels (molten area lights), slag puddles and pour streams,
//   the turbine shaft (warm light chopped by rotating blades, a gobo), the planet window (cold light through mullions).
// Reflections use a box projected cube map of the hall so wet floors mirror the pit and the windows.

import * as THREE from 'three';

export const U = {
  uTime: { value: 0 },
  uChan: { value: 0 }, // channels open 0..1
  uPit: { value: 1 }, // pit glow strength
  uPud: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, -50, 0, 0)) }, // x y z strength
  uStream: { value: [new THREE.Vector4(0, 0, 0, 0), new THREE.Vector4(0, 0, 0, 0)] }, // x z yTop strength
  uStreamY: { value: [0, 0] },
  uFanRot: { value: 0 },
  uFanPos: { value: new THREE.Vector3(0, 17, 0) },
  uFanDir: { value: new THREE.Vector3(0.28, -1, 0.42).normalize() },
  uFanR: { value: 6.2 },
  uFanI: { value: 1 },
  uWinDir: { value: new THREE.Vector3(0.18, -0.36, 1).normalize() }, // direction light travels (from the window inward)
  uWinI: { value: 1 },
  uBoxMin: { value: new THREE.Vector3(-22, -1.6, -22) },
  uBoxMax: { value: new THREE.Vector3(22, 17, 22) },
  uCubePos: { value: new THREE.Vector3(0, 3, 0) },
  uBossGlow: { value: new THREE.Vector4(0, -50, 0, 0) }, // boss core light
  uFlash: { value: 0 },
};

const COMMON = /* glsl */`
uniform float uTime, uChan, uPit, uFanRot, uFanR, uFanI, uWinI, uFlash;
uniform vec4 uPud[8];
uniform vec4 uStream[2];
uniform float uStreamY[2];
uniform vec3 uFanPos, uFanDir, uWinDir, uBoxMin, uBoxMax, uCubePos;
uniform vec4 uBossGlow;
varying vec3 vWPos;
const vec3 SLAG_COL = vec3(1.0, 0.36, 0.09);
const vec3 FAN_COL = vec3(1.0, 0.86, 0.68);
const vec3 WIN_COL = vec3(0.42, 0.66, 1.0);

float fanMask(vec3 p) {
  // project p up the shaft onto the fan plane, then test blades
  float s = (uFanPos.y - p.y) / max(-uFanDir.y, 0.05);
  vec3 q = p - uFanDir * s;
  vec2 d = q.xz - uFanPos.xz;
  float r = length(d);
  float a = atan(d.y, d.x) - uFanRot;
  float blades = smoothstep(-0.25, 0.25, sin(a * 7.0 + r * 0.35));
  float ring = smoothstep(uFanR, uFanR - 0.5, r) * smoothstep(0.9, 1.4, r);
  float strut = smoothstep(0.08, 0.2, abs(fract((atan(d.y, d.x)) * 0.477 + 0.25) - 0.5));
  return blades * ring * strut;
}
float winMask(vec3 p) {
  // trace back toward the north window plane z = -22 along the light
  float s = (p.z + 22.0) / max(uWinDir.z, 0.05);
  vec3 q = p - uWinDir * s;
  float inX = smoothstep(16.0, 15.4, abs(q.x));
  float inY = smoothstep(6.6, 7.1, q.y) * smoothstep(15.0, 14.4, q.y);
  float mx = smoothstep(0.08, 0.22, abs(fract(q.x / 4.0) - 0.5) * 4.0 - 0.0);
  float my = smoothstep(0.06, 0.2, abs(fract((q.y - 6.8) / 2.7) - 0.5) * 2.0);
  return inX * inY * mx * my;
}
vec3 closestBox(vec3 p, vec3 mn, vec3 mx) { return clamp(p, mn, mx); }
vec3 closestSeg(vec3 p, vec3 a, vec3 b) { vec3 ab = b - a; float t = clamp(dot(p - a, ab) / dot(ab, ab), 0.0, 1.0); return a + ab * t; }
`;

const VERT_DECL = `varying vec3 vWPos;\n`;
const VERT_WPOS = /* glsl */`
#ifdef USE_INSTANCING
  vWPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
#else
  vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
#endif
`;

// custom lights, run inside main() right after the built in lights
const LIGHTS = /* glsl */`
{
  vec3 P = vWPos;
  IncidentLight il; il.visible = true;
  // the casting pit: an area light filling the pit and the heat above it
  {
    vec3 c = closestBox(P, vec3(-4.6, -1.4, -4.6), vec3(4.6, 1.2, 4.6));
    vec3 L = c - P; float d2 = dot(L, L) + 1.5; L *= inversesqrt(max(dot(L, L), 1e-4));
    float flick = 0.9 + 0.1 * sin(uTime * 7.3 + P.x * 0.3) * sin(uTime * 3.1 + P.z * 0.2);
    il.color = SLAG_COL * (70.0 * uPit * flick / (d2 + 5.0));
    il.direction = normalize((viewMatrix * vec4(L, 0.0)).xyz);
    RE_Direct( il, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  }
  // open channels: four line lights
  if (uChan > 0.01) {
    vec3 best = vec3(0.0); float bd = 1e9;
    vec3 cs[4];
    cs[0] = closestSeg(P, vec3(5.0, 0.0, 0.0), vec3(21.5, 0.0, 0.0));
    cs[1] = closestSeg(P, vec3(-5.0, 0.0, 0.0), vec3(-21.5, 0.0, 0.0));
    cs[2] = closestSeg(P, vec3(0.0, 0.0, 5.0), vec3(0.0, 0.0, 21.5));
    cs[3] = closestSeg(P, vec3(0.0, 0.0, -5.0), vec3(0.0, 0.0, -21.5));
    for (int i = 0; i < 4; i++) { vec3 L = cs[i] - P; float d = dot(L, L); if (d < bd) { bd = d; best = L; } }
    vec3 L = best * inversesqrt(max(bd, 1e-4));
    il.color = SLAG_COL * (16.0 * uChan / (bd + 2.5));
    il.direction = normalize((viewMatrix * vec4(L, 0.0)).xyz);
    RE_Direct( il, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  }
  // puddles and pour streams: cheaper, diffuse only
  vec3 pudIrr = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    vec4 pd = uPud[i];
    if (pd.w <= 0.0) continue;
    vec3 L = pd.xyz + vec3(0.0, 0.5, 0.0) - P; float d2 = dot(L, L);
    float ndl = max(dot(normalize((viewMatrix * vec4(L, 0.0)).xyz), geometryNormal), 0.0);
    pudIrr += SLAG_COL * pd.w * 9.0 * ndl / (d2 + 0.6);
  }
  for (int i = 0; i < 2; i++) {
    vec4 st = uStream[i];
    if (st.w <= 0.0) continue;
    vec3 c = closestSeg(P, vec3(st.x, uStreamY[i], st.y), vec3(st.x, st.z, st.y));
    vec3 L = c - P; float d2 = dot(L, L);
    float ndl = max(dot(normalize((viewMatrix * vec4(L, 0.0)).xyz), geometryNormal), 0.0);
    pudIrr += SLAG_COL * st.w * 30.0 * ndl / (d2 + 1.0);
  }
  if (uBossGlow.w > 0.0) {
    vec3 L = uBossGlow.xyz - P; float d2 = dot(L, L);
    float ndl = max(dot(normalize((viewMatrix * vec4(L, 0.0)).xyz), geometryNormal), 0.0);
    pudIrr += vec3(1.0, 0.55, 0.25) * uBossGlow.w * ndl / (d2 + 2.0);
  }
  reflectedLight.directDiffuse += pudIrr * BRDF_Lambert(material.diffuseColor);
  // turbine shaft: warm light chopped by the spinning blades
  {
    float m = fanMask(P) * uFanI;
    if (m > 0.001) {
      il.color = FAN_COL * (2.6 * m);
      il.direction = normalize((viewMatrix * vec4(-uFanDir, 0.0)).xyz);
      RE_Direct( il, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
    }
  }
  // the planet window: cold light through the mullions
  {
    float m = winMask(P) * uWinI;
    if (m > 0.001) {
      il.color = WIN_COL * (1.5 * m);
      il.direction = normalize((viewMatrix * vec4(-uWinDir, 0.0)).xyz);
      RE_Direct( il, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
    }
  }
}
`;

const BOXPROJ = /* glsl */`
vec3 boxProj(vec3 dir, float rough) {
  vec3 P = vWPos;
  vec3 rmax = (uBoxMax - P) / dir;
  vec3 rmin = (uBoxMin - P) / dir;
  vec3 rr = max(rmax, rmin);
  float fa = min(min(rr.x, rr.y), rr.z);
  vec3 hit = P + dir * fa;
  vec3 pd = normalize(hit - uCubePos);
  return normalize(mix(pd, dir, clamp(rough * 1.6, 0.0, 1.0)));
}
`;

let envPatched = null;
function envChunk() {
  if (envPatched) return envPatched;
  const src = THREE.ShaderChunk.envmap_physical_pars_fragment;
  const key = 'reflectVec = transformDirectionByInverseViewMatrix( reflectVec, viewMatrix );';
  if (src.indexOf(key) < 0) { envPatched = src; return src; }
  envPatched = src.replace(key, key + '\n\t\t\treflectVec = boxProj( reflectVec, roughness );');
  return envPatched;
}

// Patch a MeshStandardMaterial so it receives the foundry lights. extra: {frag: code inserted after the lights,
// fragDecl, vertDecl, vert, uniforms, color: code replacing color_fragment, rough, metal, emissive}
export function foundryMaterial(mat, extra = {}) {
  const key = extra.key || 'base';
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U, extra.uniforms || {});
    sh.vertexShader = VERT_DECL + (extra.vertDecl || '') + sh.vertexShader
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n' + VERT_WPOS + (extra.vert || ''));
    let fs = COMMON + BOXPROJ + (extra.fragDecl || '') + sh.fragmentShader;
    fs = fs.replace('#include <envmap_physical_pars_fragment>', envChunk());
    if (extra.color) fs = fs.replace('#include <color_fragment>', '#include <color_fragment>\n' + extra.color);
    if (extra.rough) fs = fs.replace('#include <roughnessmap_fragment>', extra.rough);
    if (extra.metal) fs = fs.replace('#include <metalnessmap_fragment>', extra.metal);
    if (extra.normal) fs = fs.replace('#include <normal_fragment_maps>', extra.normal);
    if (extra.emissive) fs = fs.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + extra.emissive);
    fs = fs.replace('#include <lights_fragment_begin>', '#include <lights_fragment_begin>\n' + LIGHTS);
    // the captured hall is very bright around the slag: use it for reflections, only a little for ambient
    fs = fs.replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>\n#ifdef USE_ENVMAP\n iblIrradiance *= 0.3;\n#endif');
    if (extra.post) fs = fs.replace('#include <opaque_fragment>', extra.post + '\n#include <opaque_fragment>');
    sh.fragmentShader = fs;
    if (extra.onShader) extra.onShader(sh);
  };
  mat.customProgramCacheKey = () => 'foundry-' + key;
  return mat;
}
