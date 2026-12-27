// The physically based look shared by every surface: one set of light uniforms (a low gold sun, an image
// based sky, cascaded sun shadows, the knight's lantern as a real point light), and the GLSL that turns a
// surface description (albedo, metalness, roughness, normal, occlusion) into radiance. Units are relative
// radiance; the post chain applies exposure and a filmic curve.
import * as THREE from 'three';
import { NOISE } from './glsl.js';

export const MAX_SPH = 14;

// sun: toward the light. Golden hour: four degrees up, in front of the Warden and off his right hand, so
// it lights his face and chest gold at a raking angle (every carved edge throws a long shadow), leaves the
// sides turned away in the sky's blue, and lays long shadows back across the court.
const SUN = new THREE.Vector3(-0.82, 0.07, 0.5).normalize();

export const U = {
  uTime: { value: 0 },
  uStorm: { value: 0 },
  uSunDir: { value: SUN.clone() },
  uSunCol: { value: new THREE.Color(1, 0.8, 0.55) },
  uSkyTint: { value: new THREE.Color(1, 1, 1) },
  uEnv: { value: null },
  uEnvMax: { value: 8 },
  uEnvI: { value: 1 },
  uSh0: { value: null },
  uSh1: { value: null },
  uShM0: { value: new THREE.Matrix4() },
  uShM1: { value: new THREE.Matrix4() },
  uShInfo: { value: new THREE.Vector4(1 / 2048, 1 / 4096, 0.01, 0.06) },
  uShOn: { value: 0 },
  uShDZ: { value: new THREE.Vector2(1 / 600, 1 / 900) },
  uLantern: { value: new THREE.Vector4(0, -999, 0, 0) },
  uLanternCol: { value: new THREE.Color(1.0, 0.55, 0.22) },
  uSph: { value: Array.from({ length: MAX_SPH }, () => new THREE.Vector4(0, -999, 0, 0.01)) },
  uSkyLUT: { value: null },
  uNoise: { value: null },
  uStoneA: { value: null }, uStoneN: { value: null },
  uMossA: { value: null }, uMossN: { value: null },
  uMetalA: { value: null }, uMetalN: { value: null },
  uClothA: { value: null }, uClothN: { value: null },
  uBarkA: { value: null }, uBarkN: { value: null },
  uAtlas: { value: null },
  uCutA: { value: new THREE.Vector3() },
  uCutB: { value: new THREE.Vector3() },
  uCutR: { value: 0 },
  uFlashL: { value: 0 },
  uDepth: { value: null },
  uRes: { value: new THREE.Vector2(1, 1) },
  uNearFar: { value: new THREE.Vector2(0.3, 2400) },
  uFog: { value: new THREE.Vector4(0.0005, 0.006, 24, -46) },
};

export const PARS = /* glsl */ `
#define M_PI 3.14159265
uniform float uTime;
uniform float uStorm;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform vec3 uSkyTint;
uniform samplerCube uEnv;
uniform float uEnvMax;
uniform float uEnvI;
uniform highp sampler2DShadow uSh0;
uniform highp sampler2DShadow uSh1;
uniform mat4 uShM0;
uniform mat4 uShM1;
uniform vec4 uShInfo;
uniform float uShOn;
uniform vec2 uShDZ;
uniform vec4 uLantern;
uniform vec3 uLanternCol;
uniform vec4 uSph[${MAX_SPH}];
uniform sampler2D uSkyLUT;
uniform sampler2D uNoise;
uniform sampler2D uStoneA; uniform sampler2D uStoneN;
uniform sampler2D uMossA; uniform sampler2D uMossN;
uniform sampler2D uMetalA; uniform sampler2D uMetalN;
uniform sampler2D uClothA; uniform sampler2D uClothN;
uniform sampler2D uBarkA; uniform sampler2D uBarkN;
uniform sampler2D uAtlas;
uniform vec3 uCutA;
uniform vec3 uCutB;
uniform float uCutR;
uniform float uFlashL;
uniform vec4 uFog;
${NOISE}
float sat(float x) { return clamp(x, 0.0, 1.0); }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
`;

// ------------------------------------------------------------------------------------------------
// Sky radiance from the precomputed scattering table, and the height fog that shares its colours.
export const ATMO = /* glsl */ `
vec3 skyLUT(vec3 d) {
  float e = asin(clamp(d.y, -1.0, 1.0));
  float v = 0.5 + 0.5 * sign(e) * sqrt(abs(e) / 1.5708);
  vec2 hs = normalize(uSunDir.xz + 1e-5);
  vec2 hd = normalize(d.xz + 1e-5);
  float cz = clamp(dot(hs, hd), -1.0, 1.0);
  float u = acos(cz) / M_PI;
  vec3 c = texture(uSkyLUT, vec2(u, v)).rgb * 4.0;
  // away from a low sun the haze at the horizon is the cool grey blue of the earth's shadow, not gold
  float away = smoothstep(0.35, -0.6, cz) * (1.0 - smoothstep(0.0, 0.35, d.y));
  c = mix(c, vec3(luma(c)) * vec3(0.78, 0.86, 1.08), away * 0.65);
  // where the warm band meets the blue the two must not mix to olive: the band runs peach and rose, the
  // horizon toward the sun orange
  float band = (1.0 - smoothstep(0.06, 0.42, d.y)) * (1.0 - away);
  c *= mix(vec3(1.0), vec3(1.1, 0.92, 0.9), band * (0.55 + 0.45 * smoothstep(-0.2, 0.8, cz)));
  return c;
}
float hgPhase(float c, float g) { float g2 = g * g; return (1.0 - g2) / (4.0 * M_PI * pow(1.0 + g2 - 2.0 * g * c, 1.5)); }
// colour of the haze looking along d: the sky near the horizon plus sunlight scattered forward
vec3 hazeColor(vec3 d) {
  vec3 h = normalize(vec3(d.x, max(d.y, 0.0) * 0.35 + 0.04, d.z));
  vec3 c = skyLUT(h) * 0.85;
  float cs = dot(d, uSunDir);
  // the low sun's glow through the haze: a hot core and a wide warm skirt
  // (away from the sun the air is lit by the blue dome: only a little of the sun's warmth reaches round)
  c += uSunCol * (hgPhase(cs, 0.72) * 0.6 + hgPhase(cs, 0.35) * 0.3 + 0.006);
  c = mix(c, vec3(0.34, 0.31, 0.42) * luma(c) * 1.4, uStorm * 0.75);
  return c * uSkyTint;
}
// optical depth of exponential height fog along a ray (uFog: base density, cloud density, falloff, cloud top)
float fogDepth(vec3 ro, vec3 rd, float t) {
  float H = uFog.z;
  float k = uFog.y * H;
  float a = exp(-(ro.y - uFog.w) / H);
  float dy = rd.y * t;
  float b = abs(dy) > 0.01 ? (1.0 - exp(-dy / H)) / (dy / H) : 1.0 - dy / (2.0 * H);
  return uFog.x * t * (1.0 + uStorm * 1.5) + k / H * a * b * t;
}
vec3 applyFog(vec3 col, vec3 wp) {
  vec3 d = wp - cameraPosition;
  float t = length(d);
  vec3 rd = d / max(t, 1e-4);
  float tr = exp(-fogDepth(cameraPosition, rd, t));
  return col * tr + hazeColor(rd) * (1.0 - tr);
}
`;

// ------------------------------------------------------------------------------------------------
// Shading: GGX specular with energy compensation, Lambert diffuse, image based light from a prefiltered
// copy of the sky, soft cascaded sun shadows, the lantern, and sky occlusion from the Warden's bulk.
export const LIGHT = /* glsl */ `
struct Surf { vec3 albedo; float metal; float rough; float ao; vec3 N; vec3 emit; float sss; float spec; float sheen; };

float D_GGX(float NoH, float a) { float a2 = a * a; float d = NoH * NoH * (a2 - 1.0) + 1.0; return a2 / (M_PI * d * d); }
float V_SmithGGX(float NoV, float NoL, float a) {
  float a2 = a * a;
  float gv = NoL * sqrt(NoV * NoV * (1.0 - a2) + a2);
  float gl = NoV * sqrt(NoL * NoL * (1.0 - a2) + a2);
  return 0.5 / max(gv + gl, 1e-5);
}
vec3 F_Schlick(vec3 f0, float VoH) { float f = pow(1.0 - VoH, 5.0); return f0 + (1.0 - f0) * f; }
vec2 envBRDF(float NoV, float r) {
  const vec4 c0 = vec4(-1.0, -0.0275, -0.572, 0.022);
  const vec4 c1 = vec4(1.0, 0.0425, 1.04, -0.04);
  vec4 rr = r * c0 + c1;
  float a004 = min(rr.x * rr.x, exp2(-9.28 * NoV)) * rr.x + rr.y;
  return vec2(-1.04, 1.04) * a004 + rr.zw;
}
// set by a shader whose surface stands on the court: below the horizon its reflections see the court's
// stone, not the bright sea of cloud the sky map holds there
float gGround = 0.0;
vec3 envRad(vec3 dir, float rough) {
  float r = clamp(rough, 0.0, 1.0);
  vec3 e = textureLod(uEnv, dir, uEnvMax * r * (2.0 - r)).rgb * uEnvI;
  if (gGround > 0.0) {
    vec3 flo = vec3(0.16, 0.14, 0.12) * (uSunCol * max(uSunDir.y, 0.0) * 0.35 + textureLod(uEnv, vec3(0.0, 1.0, 0.0), uEnvMax).rgb * uEnvI) * 0.45;
    e = mix(e, flo, gGround * smoothstep(0.02, -0.12 - r * 0.3, dir.y));
  }
  return e;
}
// the fill in the shade is the open sky's: blue. The bright sea below bounces warm light up, but less than
// the prefiltered map suggests (the giant and the court shade most of it)
vec3 envIrr(vec3 n) {
  vec3 e = textureLod(uEnv, n, uEnvMax).rgb * uEnvI;
  float down = smoothstep(0.2, -0.7, n.y);
  e *= mix(vec3(0.82, 0.92, 1.12), vec3(0.8, 0.74, 0.66), down);
  return e * (1.0 - down * 0.35);
}

vec2 vogel(int i, int n, float phi) {
  float r = sqrt((float(i) + 0.5) / float(n));
  float th = float(i) * 2.39996323 + phi;
  return vec2(cos(th), sin(th)) * r;
}
float shadowCascade(highp sampler2DShadow sm, vec3 c, float texel, float rad, int n, float phi) {
  float s = 0.0;
  for (int i = 0; i < 12; i++) {
    if (i >= n) break;
    s += texture(sm, vec3(c.xy + vogel(i, n, phi) * texel * rad, c.z));
  }
  return s / float(n);
}
// soft sun shadow; wp world position, n geometric normal. Cascade 1 holds the Warden and the world,
// cascade 0 the knight and what is near him; a point takes the darker of the two.
float sunShadow(vec3 wp, vec3 n) {
  if (uShOn < 0.5) return 1.0;
  float phi = ign(gl_FragCoord.xy) * 6.2832;
  float ndl = dot(n, uSunDir);
  float slope = min(sqrt(max(1.0 - ndl * ndl, 0.0)) / max(abs(ndl), 0.05), 6.0);
  vec3 c1 = (uShM1 * vec4(wp + n * uShInfo.w * 1.5, 1.0)).xyz;
  float s1 = 1.0;
  bool in1 = all(greaterThan(c1, vec3(0.0))) && all(lessThan(c1, vec3(1.0)));
  if (in1) s1 = shadowCascade(uSh1, c1 - vec3(0.0, 0.0, uShDZ.y * uShInfo.w * (1.0 + slope)), uShInfo.y, 1.7, 8, phi);
  if (uShOn < 1.5) return s1;
  vec3 c0 = (uShM0 * vec4(wp + n * uShInfo.z * 1.5, 1.0)).xyz;
  vec2 e = abs(c0.xy - 0.5);
  float edge = max(e.x, e.y);
  if (edge < 0.5 && c0.z > 0.0 && c0.z < 1.0) {
    float s0 = shadowCascade(uSh0, c0 - vec3(0.0, 0.0, uShDZ.x * uShInfo.z * (1.0 + slope)), uShInfo.x, 2.0, 12, phi);
    return min(s1, mix(s0, 1.0, smoothstep(0.42, 0.5, edge)));
  }
  return s1;
}
// how much of the sky the Warden's bulk hides from p (analytic sphere occlusion)
float sphOcc(vec3 p, vec3 nor, vec4 s) {
  vec3 di = s.xyz - p;
  float l = length(di);
  if (l > s.w * 6.0) return 1.0;
  float nl = dot(nor, di / l);
  float h = l / s.w;
  float h2 = h * h;
  float k2 = 1.0 - h2 * nl * nl;
  float res = max(0.0, nl) / h2;
  if (k2 > 0.001 && h2 > 1.0) {
    res = nl * acos(clamp(-nl * sqrt((h2 - 1.0) / max(1.0 - nl * nl, 1e-4)), -1.0, 1.0)) - sqrt(k2 * (h2 - 1.0));
    res = res / h2 + atan(sqrt(k2 / (h2 - 1.0)));
    res /= M_PI;
  }
  return 1.0 - clamp(res, 0.0, 1.0);
}
float bulkOcc(vec3 p, vec3 n) {
  float o = 1.0;
  for (int i = 0; i < ${MAX_SPH - 1}; i++) o *= sphOcc(p, n, uSph[i]);
  return o;
}
vec3 lanternLight(vec3 wp, vec3 N, vec3 V, Surf s, vec3 f0, float a) {
  vec3 Lv = uLantern.xyz - wp;
  float d2 = dot(Lv, Lv);
  vec3 L = Lv * inversesqrt(max(d2, 1e-4));
  float win = sat(1.0 - d2 / 64.0);
  float I = uLantern.w * win * win / (d2 + 0.04);
  float NoL = dot(N, L);
  float wrap = sat((NoL + s.sss) / (1.0 + s.sss));
  vec3 H = normalize(L + V);
  float NoV = max(dot(N, V), 1e-3), NoH = sat(dot(N, H));
  vec3 F = F_Schlick(f0, sat(dot(V, H)));
  vec3 spec = D_GGX(NoH, a) * V_SmithGGX(NoV, max(NoL, 0.0), a) * F * max(NoL, 0.0);
  return (s.albedo * (1.0 - s.metal) / M_PI * wrap + spec * s.spec) * uLanternCol * I;
}
// full shading. shadow is the sun's visibility, skyOcc the large scale sky occlusion
vec3 shade(Surf s, vec3 wp, vec3 V, float shadow, float skyOcc) {
  vec3 N = s.N;
  float a = max(s.rough * s.rough, 0.002);
  vec3 f0 = mix(vec3(0.04), s.albedo, s.metal);
  vec3 dif = s.albedo * (1.0 - s.metal);
  float NoV = max(dot(N, V), 1e-3);
  // sun
  vec3 L = uSunDir;
  float NoL = dot(N, L);
  vec3 H = normalize(L + V);
  float NoH = sat(dot(N, H));
  vec3 F = F_Schlick(f0, sat(dot(V, H)));
  vec2 dfg = envBRDF(NoV, s.rough);
  vec3 Ess = f0 * dfg.x + dfg.y;
  vec3 comp = 1.0 + f0 * (1.0 / max(dfg.x + dfg.y, 1e-3) - 1.0);
  // (under the storm the low sun shines in beneath the deck: the light is hard and gold against a dark sky)
  vec3 sunC = uSunCol * shadow * (1.0 + uStorm * 0.2);
  float wrapL = sat((NoL + s.sss) / (1.0 + s.sss));
  vec3 col = dif / M_PI * wrapL * sunC;
  col += D_GGX(NoH, a) * V_SmithGGX(NoV, max(NoL, 0.0), a) * F * comp * max(NoL, 0.0) * sunC * s.spec;
  // light through thin things (cloth, leaves, moss tips) when the sun is behind them
  if (s.sss > 0.0) {
    float back = pow(sat(dot(-V, L)), 4.0) * sat(-NoL + 0.6);
    col += s.albedo * sunC * back * s.sss * 0.6;
  }
  // cloth sheen
  if (s.sheen > 0.0) col += s.albedo * pow(1.0 - NoV, 4.0) * sat(NoL * 0.5 + 0.5) * sunC * s.sheen * 0.4;
  // rim: with the sun low behind a form, dust, fuzz and grazing gloss light its silhouette
  float rimF = pow(1.0 - NoV, 5.0) * pow(sat(dot(-V, L) * 0.6 + 0.4), 2.0) * sat(NoL + 0.35);
  // (a cut out card has no silhouette of its own: seen edge on or from beneath it must not flare white;
  // foliage marks itself with a negative sheen)
  col += mix(vec3(0.5), s.albedo * 2.2, 0.5) * sunC * rimF * (0.35 + s.sss * 0.8) * (s.sheen < 0.0 ? 0.12 : 1.0);
  // image based light
  float occ = s.ao * skyOcc;
  vec3 irr = envIrr(N);
  col += dif * irr * occ;
  // lightning: a cold flash from the torn deck above
  if (uFlashL > 0.0) col += dif * vec3(0.55, 0.6, 0.78) * uFlashL * 3.0 * sat(N.y * 0.6 + 0.4) * occ;
  vec3 R = reflect(-V, N);
  R = normalize(mix(R, N, a * a));
  float specOcc = sat(pow(NoV + occ, exp2(-16.0 * a - 1.0)) - 1.0 + occ);
  float horizon = sat(1.0 + 1.3 * dot(R, N));
  col += envRad(R, s.rough) * Ess * comp * specOcc * horizon * horizon * s.spec;
  col += lanternLight(wp, N, V, s, f0, a);
  col += s.emit;
  return col;
}
// geometric specular anti aliasing: widen roughness where the normal changes fast across a pixel
float aaRough(float r, vec3 n) {
  vec3 dx = dFdx(n), dy = dFdy(n);
  float v = max(dot(dx, dx), dot(dy, dy));
  return sqrt(clamp(r * r + min(v * 0.5, 0.2), 0.0, 1.0));
}
`;

// ------------------------------------------------------------------------------------------------
// Triplanar sampling of the generated surface sets. Returns colour, height, roughness and mask in A,
// and a blended normal (around n) in N. p in metres, sc tiles per metre.
export const TRIPLANAR = /* glsl */ `
vec3 triW(vec3 n) { vec3 w = pow(abs(n), vec3(4.0)); return w / (w.x + w.y + w.z); }
void triSample(sampler2D tA, sampler2D tN, vec3 p, vec3 n, float sc, out vec4 A, out vec3 Nn) {
  vec3 w = triW(n);
  vec3 sg = sign(n + 1e-5);
  vec2 ux = vec2(p.z * sg.x, p.y) * sc;
  vec2 uy = vec2(p.x * sg.y, p.z) * sc + 0.37;
  vec2 uz = vec2(-p.x * sg.z, p.y) * sc + 0.71;
  A = texture(tA, ux) * w.x + texture(tA, uy) * w.y + texture(tA, uz) * w.z;
  vec3 tx = vec3(texture(tN, ux).xy * 2.0 - 1.0, 0.0);
  vec3 ty = vec3(texture(tN, uy).xy * 2.0 - 1.0, 0.0);
  vec3 tz = vec3(texture(tN, uz).xy * 2.0 - 1.0, 0.0);
  tx.z = sqrt(sat(1.0 - dot(tx.xy, tx.xy)));
  ty.z = sqrt(sat(1.0 - dot(ty.xy, ty.xy)));
  tz.z = sqrt(sat(1.0 - dot(tz.xy, tz.xy)));
  tx.x *= sg.x; ty.x *= sg.y; tz.x *= -sg.z;
  tx = vec3(tx.xy + n.zy, abs(tx.z) * n.x);
  ty = vec3(ty.xy + n.xz, abs(ty.z) * n.y);
  tz = vec3(tz.xy + n.xy, abs(tz.z) * n.z);
  Nn = normalize(tx.zyx * w.x + ty.xzy * w.y + tz.xyz * w.z);
}
// the same, also returning cavity and occlusion (N textures' z and w)
void triSampleCA(sampler2D tA, sampler2D tN, vec3 p, vec3 n, float sc, out vec4 A, out vec3 Nn, out vec2 CA) {
  vec3 w = triW(n);
  vec3 sg = sign(n + 1e-5);
  vec2 ux = vec2(p.z * sg.x, p.y) * sc;
  vec2 uy = vec2(p.x * sg.y, p.z) * sc + 0.37;
  vec2 uz = vec2(-p.x * sg.z, p.y) * sc + 0.71;
  A = texture(tA, ux) * w.x + texture(tA, uy) * w.y + texture(tA, uz) * w.z;
  vec4 nx = texture(tN, ux), ny = texture(tN, uy), nz = texture(tN, uz);
  CA = nx.zw * w.x + ny.zw * w.y + nz.zw * w.z;
  vec3 tx = vec3(nx.xy * 2.0 - 1.0, 0.0);
  vec3 ty = vec3(ny.xy * 2.0 - 1.0, 0.0);
  vec3 tz = vec3(nz.xy * 2.0 - 1.0, 0.0);
  tx.z = sqrt(sat(1.0 - dot(tx.xy, tx.xy)));
  ty.z = sqrt(sat(1.0 - dot(ty.xy, ty.xy)));
  tz.z = sqrt(sat(1.0 - dot(tz.xy, tz.xy)));
  tx.x *= sg.x; ty.x *= sg.y; tz.x *= -sg.z;
  tx = vec3(tx.xy + n.zy, abs(tx.z) * n.x);
  ty = vec3(ty.xy + n.xz, abs(ty.z) * n.y);
  tz = vec3(tz.xy + n.xy, abs(tz.z) * n.z);
  Nn = normalize(tx.zyx * w.x + ty.xzy * w.y + tz.xyz * w.z);
}
// blend two normals that were both perturbed from the same base n
vec3 mixN(vec3 n, vec3 a, vec3 b, float kb) { return normalize(a + (b - n) * kb); }
`;

// a stippled cut through anything between the lens and the knight, so he is never hidden
export const CUT = /* glsl */ `
float cutK = 0.0;
void cutAway(vec3 wp, float soft) {
  if (uCutR <= 0.0) return;
  vec3 ab = uCutB - uCutA;
  float t = clamp(dot(wp - uCutA, ab) / max(dot(ab, ab), 1e-4), 0.0, 1.0);
  float dd = length(wp - (uCutA + ab * t));
  float rr = uCutR * (1.0 - smoothstep(0.78, 1.0, t)) * soft;
  float k = 1.0 - smoothstep(rr * 0.45, rr, dd);
#ifdef A2C
  // with multisampling the cut fades through sample coverage: a soft see-through window, not a screen door
  cutK = k;
  if (k > 0.97) discard;
#else
  if (k > ign(gl_FragCoord.xy)) discard;
#endif
}
float cutAlpha(float a) {
#ifdef A2C
  float o = a * (1.0 - cutK);
  return clamp(o + (ign(gl_FragCoord.xy) - 0.5) * 0.2 * step(0.001, cutK + (1.0 - a)), 0.0, 1.0);
#else
  return 1.0;
#endif
}
`;

export const COMMON = PARS + ATMO + LIGHT + TRIPLANAR + CUT;

// The sun's colour reaching the giant at this altitude: sunlight through the air along the low sun's path.
export function sunColorFor(dir, storm = 0) {
  const el = Math.max(0.02, Math.asin(dir.y));
  // air mass (Kasten and Young) with a mild boost for the haze of the cloud sea
  const z = Math.PI / 2 - el;
  const am = 1 / (Math.cos(z) + 0.50572 * Math.pow(96.07995 - (z * 180) / Math.PI, -1.6364));
  // sea level Rayleigh optical depths at 680, 550 and 440 nm, thinned for 2.6 km of altitude
  const tauR = [0.036, 0.097, 0.24].map((x) => x * 0.72);
  const tauM = 0.14;
  const c = tauR.map((t) => Math.exp(-(t + tauM) * am));
  // (the sun is set a little brighter than the air alone gives at four degrees: the key must hold its own
  // against the open sky)
  const k = 18.0 * (1 - storm * 0.6);
  return new THREE.Color(c[0] * k, c[1] * k, c[2] * k);
}

export function setSun(dir) {
  U.uSunDir.value.copy(dir).normalize();
  U.uSunCol.value.copy(sunColorFor(U.uSunDir.value));
}
setSun(SUN);

// Attach per vertex params used by the old painted builders: albedo in "acol", (ao, moss, flag, emissive) in "aprm".
export function paintGeometry(geo, color, ao = 1, moss = 0, emissive = 0) {
  const n = geo.attributes.position.count;
  const c = new Float32Array(n * 3), p = new Float32Array(n * 4);
  const col = color instanceof THREE.Color ? color : new THREE.Color(color);
  for (let i = 0; i < n; i++) {
    c[i * 3] = col.r; c[i * 3 + 1] = col.g; c[i * 3 + 2] = col.b;
    p[i * 4] = ao; p[i * 4 + 1] = moss; p[i * 4 + 2] = 0; p[i * 4 + 3] = emissive;
  }
  geo.setAttribute('acol', new THREE.BufferAttribute(c, 3));
  geo.setAttribute('aprm', new THREE.BufferAttribute(p, 4));
  return geo;
}

// Soft additive glow for sprites: drawn in the transparent pass, faded behind the scene's depth.
export function glowMaterial(color, opts = {}) {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uAlpha: { value: opts.alpha ?? 1 }, uI: { value: opts.intensity ?? 1 }, uDepth: U.uDepth, uRes: U.uRes, uNearFar: U.uNearFar },
    vertexShader: /* glsl */ `
      varying vec2 vUv; varying float vZ;
      void main() { vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vZ = -mv.z; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uAlpha; uniform float uI; uniform sampler2D uDepth; uniform vec2 uRes; uniform vec2 uNearFar;
      varying vec2 vUv; varying float vZ;
      float linZ(float d) { float n = uNearFar.x, f = uNearFar.y; return n * f / (f - d * (f - n)); }
      void main() {
        float d = length(vUv - 0.5) * 2.0;
        float a = pow(max(1.0 - d, 0.0), 2.4) * uAlpha;
        float sz = linZ(texture(uDepth, gl_FragCoord.xy / uRes).r);
        a *= clamp((sz - vZ) / 1.5 + 0.5, 0.0, 1.0);
        gl_FragColor = vec4(uColor * a * uI, a);
      }`,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    userData: { fx: true },
  });
}

// Layer for the transparent pass, drawn after fog and clouds over the composed frame.
export const LAYER_FX = 1;
export function toFX(obj) { obj.layers.set(LAYER_FX); obj.traverse((o) => o.layers.set(LAYER_FX)); return obj; }
