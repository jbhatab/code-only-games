// The hard surface material system. Every machine, gun, glove, prop and moving arena part is one geometry whose
// vertex colour carries (ambient occlusion, edge convexity, material id). The shader turns the id into paint,
// bare steel, polymer, copper, glass or glow, wears paint off convex edges, packs grime into cavities and adds
// object space scratches. Instances carry (hit flash, glow, heat, damage) so one draw call can show many states.

import * as THREE from 'three';
import { foundryMaterial } from './shaderlib.js';

// id: [r, g, b (sRGB hex), roughness, metalness, emissive, wearable]
export const PAL = [
  [0x5a6672, 0.5, 0.55, 0, 1], // 0 painted steel, blue grey
  [0x9aa0a7, 0.3, 1.0, 0, 0], // 1 bare steel
  [0x26292e, 0.42, 0.9, 0, 0], // 2 blackened steel
  [0xc99418, 0.5, 0.25, 0, 1], // 3 hazard paint
  [0x141618, 0.72, 0.0, 0, 0], // 4 black polymer
  [0xb06a32, 0.32, 1.0, 0, 0], // 5 copper
  [0x3fa9ff, 0.4, 0.0, 4, 0], // 6 cold glow
  [0xff5a1f, 0.4, 0.0, 5, 0], // 7 molten glow (machine eyes, scaled by instance glow)
  [0x6b6a66, 0.85, 0.0, 0, 0], // 8 concrete
  [0xc4bfb2, 0.48, 0.1, 0, 1], // 9 suit plate, off white
  [0x34363a, 0.86, 0.0, 0, 0], // 10 suit fabric
  [0x07090c, 0.06, 0.6, 0, 0], // 11 glass lens
  [0x5c6066, 0.36, 1.0, 0, 0], // 12 heat steel (glows with heat)
  [0x7a1a10, 0.55, 0.2, 0, 1], // 13 red warning paint
  [0x9c7c3c, 0.35, 1.0, 0, 0], // 14 brass
  [0xffc890, 0.5, 0.0, 4.5, 0], // 15 white hot
];

export function idColor(id, ao = 1, edge = 0.5) { return [ao, edge, (id + 0.5) / 16]; }

const KIT_DECL = /* glsl */`
uniform vec4 uPal[16];
uniform vec4 uPal2[16];
uniform sampler2D tGrime;
uniform float uHeat;
uniform float uGlow;
uniform float uGrimeScale;
uniform float uDetail;
uniform float uOpScale;
uniform float uCurvK;
uniform float uMach;
varying vec3 vObjPos;
varying vec3 vObjN;
varying vec4 vInst;
uniform sampler2D tSign;
uniform vec4 uStRect;
varying vec2 vDecal;
flat varying float vDecalC;
`;
const KIT_VDECL = /* glsl */`
varying vec3 vObjPos;
varying vec3 vObjN;
varying vec4 vInst;
varying vec2 vDecal;
flat varying float vDecalC;
#ifdef USE_INSTANCING
attribute vec4 iParams;
attribute vec3 aDecal;
#endif
`;
const KIT_VERT = /* glsl */`
vObjPos = position;
vObjN = normal;
#ifdef USE_INSTANCING
vInst = iParams;
vDecal = aDecal.xy; vDecalC = aDecal.z;
#else
vInst = vec4(0.0);
vDecal = vec2(0.0); vDecalC = 0.0;
#endif
`;
const KIT_COLOR = /* glsl */`
float kAO = vColor.r;
float kEdge = vColor.g;
int kId = int(vColor.b * 16.0);
vec4 kP = uPal[kId];
vec4 kP2 = uPal2[kId];
// triplanar grime in object space
vec3 tw = abs(vObjN) * inversesqrt(max(dot(vObjN, vObjN), 1e-8)); tw = tw * tw; tw = tw * tw; tw /= max(tw.x + tw.y + tw.z, 1e-6);
vec3 op = vObjPos * uGrimeScale;
vec4 g = texture2D(tGrime, op.yz) * tw.x + texture2D(tGrime, op.xz) * tw.y + texture2D(tGrime, op.xy) * tw.z;
float wear = kP2.z * smoothstep(0.58, 0.8, kEdge + (g.y - 0.5) * 0.5 + g.x * 0.3);
vec3 kAlb = mix(kP.rgb, vec3(0.62, 0.64, 0.67), wear);
float cav = smoothstep(0.5, 0.3, kEdge);
kAlb *= 1.0 - cav * 0.45 - g.w * 0.12;
kAlb *= mix(0.92, 1.06, g.z);
kAlb *= mix(0.35, 1.0, kAO);
// damage darkening (instance w) and soot
kAlb *= 1.0 - fract(vInst.w) * 0.5 * (0.5 + g.y);
diffuseColor.rgb = kAlb;
float kRough = clamp(kP.a + (g.y - 0.5) * 0.25 - g.x * 0.25 + cav * 0.15 - wear * 0.15, 0.04, 1.0);
float kMetal = mix(kP2.x, 1.0, wear);
`;
// Close up detail for the guns and gloves (they fill a third of the screen): machined and brushed metal, chipped
// paint with scratches, stippled polymer, woven fabric, tempering colours on hot steel, oily grime in the cavities,
// all from the shared 3D noise in object space (meters), faded out as a pixel grows past the feature size. The height
// it builds bends the normal by surface gradients (screen space bump), so it costs no textures and no tangents.
const KIT_DETAIL = /* glsl */`
float kH = 0.0;
#ifdef KIT_VM
vec4 vmT = texture(tVmMap, vVmUv);
if (uVmMapOn > 0.5) { kEdge = vmT.a; kAO = texture(tVmAO, vVmUv).r; }
// soft fabric has no machined edges: keep only a hint of its creases
if (kId == 10) { kEdge = mix(0.5, kEdge, 0.35); kAO = mix(1.0, kAO, 0.7); }
#else
{
  // the stored convexity marks bevel strips and thin edges; add how fast the smooth normal turns across the pixel
  // (1 / radius), signed so rounded edges wear and inner creases collect grime
  vec3 dpx = dFdx(vObjPos), dpy = dFdy(vObjPos);
  float curv = (dot(dFdx(vObjN), dpx) + dot(dFdy(vObjN), dpy)) / max(dot(dpx, dpx) + dot(dpy, dpy), 1e-10);
  kEdge = clamp(kEdge + 0.5 * clamp(curv * uCurvK, -1.0, 1.0), 0.0, 1.0);
}
#endif
{
  // detail is sized for the guns (op in meters); the machines and the hall are drawn as if ten times bigger
  vec3 op = vObjPos * uOpScale;
  float px = length(fwidth(op));
  float fadeF = 1.0 - smoothstep(0.0025, 0.009, px), fadeM = 1.0 - smoothstep(0.01, 0.03, px);
  float m1 = texture(tNoise3, op * 5.0 + 0.3).r;
  float m2 = texture(tNoise3, op * 21.0 + 0.7).r;
  float m3 = texture(tNoise3, op * 83.0 + 0.1).r;
  float m4 = texture(tNoise3, op * 330.0).r;
  bool isMetal = kId == 1 || kId == 2 || kId == 12 || kId == 5 || kId == 14;
  bool isPaint = kId == 0 || kId == 3 || kId == 13 || kId == 9;
  // long machining streaks along the barrel axis, finer across
  float br = texture(tNoise3, vec3(op.x * 700.0, op.y * 700.0, op.z * 5.0)).r;
  // (1.4 mm streaks: gone before a pixel covers half of one, or they sparkle as salt noise)
  // (a feature must cover two pixels or it sparkles as salt noise: the streaks are 0.2 mm, the grain 0.45 mm)
  float fadeB = 1.0 - smoothstep(0.00006, 0.00012, px);
  float fadeG = 1.0 - smoothstep(0.00012, 0.00026, px);
  br = mix(0.5, br, fadeB);
  // scratches: thin ridges of a stretched noise, only in patches
  // scratches: long thin lines mostly along the barrel (holstering, handling), in patches
  float sc = texture(tNoise3, vec3(op.x * 240.0 + op.z * 21.0, op.y * 240.0 - op.z * 9.0, op.z * 2.2)).r;
  // (antialiased: a line thinner than a pixel widens and dims instead of breaking into dots)
  float scw = 0.03 + fwidth(sc);
  float scratch = (1.0 - smoothstep(0.0, scw, abs(sc - 0.5))) * (0.03 / scw) * smoothstep(0.62, 0.8, m1) * fadeF * uDetail;
  // worn edges: some edges rubbed to bare metal, most only nicked
  float convex = clamp((kEdge - 0.5) * 2.0, 0.0, 1.0);
  float ew = smoothstep(0.32, 0.72, convex + (m2 - 0.5) * 0.42 + (m1 - 0.5) * 0.36 + (m3 - 0.5) * 0.08 * fadeM) * smoothstep(0.05, 0.2, convex);
  float chip = (isPaint ? 1.0 : 0.0) * max(ew, scratch * 0.9);
  vec3 bare = vec3(0.56, 0.57, 0.58) * (0.85 + 0.3 * br * fadeF);
  // close up the palette needs real world values: paint and polymer are dielectrics, gunmetal is a darkened metal
  vec3 base = kP.rgb;
  float metal = kP2.x;
  if (isPaint) { base *= 1.5; metal = 0.0; }
  // the machines' yellow is a working industrial yellow, less orange than the hall's hazard stripes
  if (uMach > 0.5 && kId == 3) base = vec3(0.6, 0.45, 0.07);
  // off white enamel is never paper white: handled, it greys and yellows in broad patches
  if (kId == 9) base *= 0.7 * mix(0.84, 1.0, m1) * mix(vec3(1.0, 0.97, 0.9), vec3(1.0), m2);
  if (kId == 2) { base = vec3(0.16, 0.165, 0.17); metal = 1.0; }
  if (kId == 12) { base = vec3(0.34, 0.33, 0.32); }
#ifdef KIT_LANCE
  // the lance's shell is hard anodised aluminium dyed a deep blue grey: a metal, so it takes the hall's light as
  // reflections, satin rather than gloss; handling wears its edges and scratches through to bright alloy
  if (kId == 9) { base = vec3(0.07, 0.08, 0.1) * mix(0.9, 1.1, m1); metal = 1.0; }
#endif
  if (kId == 4) base = vec3(0.034, 0.035, 0.037);
  if (kId == 10) base = vec3(0.07, 0.064, 0.045);
  vec3 alb = base * mix(0.86, 1.1, m2) * mix(0.94, 1.04, m3);
  float rough = kP.a + (m2 - 0.5) * 0.18;
  if (isMetal) {
    rough = kP.a * mix(0.75, 1.25, br * fadeF + (1.0 - fadeF) * 0.5) + (m1 - 0.5) * 0.12 - ew * 0.12;
    alb *= mix(0.9, 1.08, br * fadeF);
    // edges polished bright by handling
#ifdef KIT_VM
    alb = mix(alb, bare, ew * (kId == 2 ? 0.7 : 0.35));
#else
    // seen from metres away a polished edge is a hairline: keep it a hint, not a white outline
    alb = mix(alb, bare, ew * (kId == 2 ? 0.28 : 0.18));
#endif
  }
#ifndef KIT_VM
  if (vDecalC > 0.5 && vDecal.x > 0.0 && vDecal.x < 1.0 && vDecal.y > 0.0 && vDecal.y < 1.0) {
    // a stencilled serial: which of the four numbers is the machine's own (instance w carries it); cells past 100
    // are printed labels, one fixed cell each, in their own colours
    bool lab = vDecalC > 99.5;
    float ci = lab ? vDecalC - 100.0 : vDecalC - 1.0 + mod(floor(vInst.w), 4.0);
    vec2 cc = vec2(mod(ci, 8.0), floor(ci / 8.0));
    vec2 suv = vec2(uStRect.x + (cc.x + vDecal.x) * uStRect.z, uStRect.y - (cc.y + 1.0 - vDecal.y) * uStRect.w);
    vec4 st = texture(tSign, suv);
    float sa = st.a;
    sa *= smoothstep(0.3, 0.5, m1 * 0.55 + m2 * 0.3 + m3 * 0.15 + (lab ? 0.3 : 0.12)) * (1.0 - chip);
    vec3 sc = lab ? st.rgb * 0.85 : dot(alb, vec3(0.3, 0.5, 0.2)) > 0.22 ? vec3(0.03, 0.03, 0.03) : vec3(0.72, 0.71, 0.66);
    alb = mix(alb, sc, sa);
    rough = mix(rough, 0.7, sa);
    metal = mix(metal, 0.0, sa);
  }
#endif
#ifndef KIT_VM
  {
    // seen from metres away the machines need large scale weathering: faded and patchy paint, rust and grime run
    // down the faces, dusty patches; bare metal goes dull in places
    vec3 P = vObjPos;
    // (one noise feature is about 0.15 texture units: these are 1.5 m, 0.4 m and 0.2 m by 2 m)
    float mac = texture(tNoise3, P * 0.1 + 0.17).r;
    float mac2 = texture(tNoise3, P * 0.38 + 0.51).r;
    float streak = texture(tNoise3, vec3(P.x * 0.8, P.y * 0.075, P.z * 0.8) + 0.33).r;
    float dirt = smoothstep(0.5, 0.8, mac * 0.6 + mac2 * 0.4);
    if (isPaint) {
      alb *= mix(0.86, 1.08, mac) * mix(0.93, 1.04, mac2);
      // runs only down vertical faces
      float run = smoothstep(0.58, 0.76, streak) * (0.35 + 0.65 * mac2) * (1.0 - abs(vObjN.y) * inversesqrt(max(dot(vObjN, vObjN), 1e-8)));
      alb = mix(alb, vec3(0.075, 0.045, 0.028), run * 0.5);
      rough = mix(rough, 0.85, run * 0.5);
      rough = mix(rough, 0.9, dirt * 0.3);
    }
    // big bare metal seen from afar is dull and evenly tarnished: blotchy roughness reads as camouflage
    if (isMetal) { alb *= mix(0.8, 1.05, mac); rough = clamp(max(rough, 0.42) + (mac2 - 0.5) * 0.08 + dirt * 0.15, 0.0, 1.0); }
    if (kId == 2) {
      // blackened steel near the heat carries a scale of brown oxide in broad patches: less mirror, more iron
      float ox = smoothstep(0.3, 0.75, mac * 0.7 + mac2 * 0.3);
      alb = mix(alb, vec3(0.2, 0.13, 0.09), ox * 0.75);
      metal = mix(metal, 0.45, ox);
      rough = mix(rough, 0.68, ox);
    }
    // whatever faces down is sooted by the rising smoke
    float down = smoothstep(-0.4, -0.85, vObjN.y * inversesqrt(max(dot(vObjN, vObjN), 1e-8)));
    alb *= mix(1.0, 0.7, down);
    rough = mix(rough, 0.78, down * 0.7);
    if (uMach > 0.5) {
      // a working machine: paint faded and smeared with oily soot in broad patches, foundry dust settled on
      // whatever faces up (in the world, whichever way the part is turned)
      float upF = dot(normalize(vNormal), normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz));
      float g1 = texture(tNoise3, P * 1.3 + 0.41).r, g2 = texture(tNoise3, P * 4.1 + 0.77).r;
      float st2 = texture(tNoise3, vec3(P.x * 7.0, P.y * 0.9, P.z * 7.0) + 0.21).r;
      float vert = 1.0 - abs(vObjN.y) * inversesqrt(max(dot(vObjN, vObjN), 1e-8));
      // oil and soot run down from seams and bolts in thin streaks, pool in the recesses, smear in a few patches
      float runs = smoothstep(0.62, 0.8, st2) * vert * smoothstep(0.35, 0.6, g1);
      float dust = smoothstep(0.3, 0.9, upF) * smoothstep(0.3, 0.6, g1 * 0.6 + g2 * 0.4);
      float grime = smoothstep(0.62, 0.86, g1 * 0.6 + g2 * 0.4) * 0.7 + (1.0 - kAO) * 0.5 + runs * 0.65;
      if (isPaint) {
        alb = mix(alb, vec3(dot(alb, vec3(0.3, 0.55, 0.15))), 0.18);
        alb = mix(alb, vec3(0.05, 0.042, 0.035), grime * 0.5);
        rough = mix(rough, 0.82, grime * 0.6);
        // chipped paint: scattered flakes (2 to 3 cm) knocked off down to dark primer and steel, thickest in a few
        // battered patches, faded out before a flake gets smaller than a pixel
        // (chips gather on edges and corners; ragged outlines from a finer noise; a dark primer rim round bare steel)
        float cn = texture(tNoise3, P * 6.0 + 0.13).r + (texture(tNoise3, P * 23.0 + 0.37).r - 0.5) * 0.22;
        float cm = texture(tNoise3, P * 0.9 + 0.61).r;
        float cth = 0.88 - 0.13 * kEdge - 0.06 * smoothstep(0.5, 0.75, cm);
        float aa = 1.0 - smoothstep(0.004, 0.012, length(fwidth(P)));
        float rim = smoothstep(cth - 0.03, cth, cn) * aa, fl = smoothstep(cth, cth + 0.02, cn) * aa;
        alb = mix(alb, vec3(0.06, 0.055, 0.05), rim);
        alb = mix(alb, vec3(0.32, 0.31, 0.29), fl);
        metal = mix(metal, 0.85, fl); rough = mix(rough, 0.42, fl);
      }
      alb = mix(alb, vec3(0.15, 0.135, 0.12), dust * 0.55);
      rough = mix(rough, 0.92, dust * 0.7);
      metal = mix(metal, 0.0, dust * 0.7);
    }
  }
#endif
  if (kId == 12) {
    // tempering colours where the barrel has been hot: straw, bronze, purple, blue
    float tc = clamp(m1 * 1.3 - 0.15 + (m2 - 0.5) * 0.2, 0.0, 1.0);
    vec3 tcol = mix(vec3(0.62, 0.52, 0.3), vec3(0.55, 0.3, 0.16), smoothstep(0.2, 0.45, tc));
    tcol = mix(tcol, vec3(0.32, 0.16, 0.38), smoothstep(0.45, 0.65, tc));
    tcol = mix(tcol, vec3(0.16, 0.24, 0.5), smoothstep(0.65, 0.9, tc));
    alb = mix(alb, tcol, 0.55);
  }
#ifdef KIT_LANCE
  if (kId == 9) {
    rough = 0.34 + (m2 - 0.5) * 0.12 + (m3 - 0.5) * 0.05;
    chip *= 0.8;
    bare = vec3(0.8, 0.81, 0.83) * (0.9 + 0.15 * br);
  }
  if ((kId == 2 || kId == 1) && vObjPos.z < -0.4) {
    // the barrel's end has been hot many times: straw to blue temper bands toward the muzzle
    float tz = smoothstep(-0.4, -0.72, vObjPos.z) + (m1 - 0.5) * 0.3;
    vec3 tcol = mix(vec3(0.5, 0.42, 0.24), vec3(0.42, 0.24, 0.3), smoothstep(0.35, 0.65, tz));
    tcol = mix(tcol, vec3(0.16, 0.22, 0.45), smoothstep(0.65, 0.95, tz));
    alb = mix(alb, tcol * 0.6, 0.45 * smoothstep(0.0, 0.3, tz));
  }
#endif
  if (isPaint) {
    alb = mix(alb, bare, chip);
    rough = mix(rough, 0.32, chip);
    metal = mix(metal, 1.0, chip);
    kH -= chip * 0.00012;
  }
  if (kId == 4) {
    // stippled polymer
    // (1.8 mm bumps, laid on as long as a pixel covers less than half of one)
    float st = smoothstep(0.4, 0.7, m3);
    kH += st * 0.00009 * (1.0 - smoothstep(0.0004, 0.0009, px)) * uDetail;
    rough = 0.62 + st * 0.2 + (m2 - 0.5) * 0.1;
  }
  if (kId == 10) {
    // woven fabric: two crossing thread sets
    vec3 q = op * 900.0;
    float wv = 0.5 + 0.25 * (sin(q.x + q.y * 0.3) * sin(q.z - q.y * 0.3) + sin((q.x + q.z) * 0.5));
    kH += wv * 0.00012 * fadeF * uDetail;
    rough = 0.9;
    alb *= mix(0.8, 1.05, wv * fadeF + (1.0 - fadeF) * 0.5);
  }
  // cavities: oily dark grime, rougher; fingerprints and smudges as low frequency roughness on smooth parts
  float cv = smoothstep(0.2, 0.7, clamp((0.5 - kEdge) * 2.0, 0.0, 1.0)) * (0.6 + 0.4 * m2);
  alb = mix(alb, vec3(0.035, 0.03, 0.026), cv * 0.55);
  rough = mix(rough, 0.82, cv * 0.6);
  rough += smoothstep(0.55, 0.8, texture(tNoise3, op * 13.0 + 3.1).r) * 0.12 * uDetail;
  alb *= mix(0.3, 1.0, kAO);
  // micro surface: fine pits and grain everywhere
  kH += ((m4 - 0.5) * 0.000015 * fadeG + (m3 - 0.5) * 0.00004 * fadeM) * uDetail + scratch * -0.00003;
  diffuseColor.rgb = alb * (1.0 - fract(vInst.w) * 0.5);
  kRough = clamp(rough, 0.08, 1.0);
  kMetal = clamp(metal, 0.0, 1.0);
}
`;
const KIT_BUMP = /* glsl */`
#ifdef KIT_VM
#ifdef KIT_LANCE
// (the lance's shell is metal and its bake is noisy on the receiver's bevels: its real bevels carry the edges)
if (uVmMapOn > 0.5 && kId != 10 && kId != 9 && kId != 2) {
#else
if (uVmMapOn > 0.5 && kId != 10) {
#endif
  // the baked normal rounds every hard edge; elsewhere the mesh normal is exact, so only take it where it bends
  vec3 bn = normalize(normalMatrix * normalize(vmT.rgb * 2.0 - 1.0));
  float dv = 1.0 - dot(bn, normal);
  normal = normalize(mix(normal, bn, smoothstep(0.008, 0.05, dv)));
}
#endif
{
  // surface gradient bump (Mikkelsen): bend the shading normal by the slope of kH across the pixel
  vec3 sp = -vViewPosition;
  vec3 dpx = dFdx(sp), dpy = dFdy(sp);
  float dhx = dFdx(kH), dhy = dFdy(kH);
  vec3 r1 = cross(dpy, normal), r2 = cross(normal, dpx);
  float det = dot(dpx, r1);
  vec3 grad = sign(det) * (dhx * r1 + dhy * r2);
  normal = normalize(abs(det) * normal - grad);
}
`;
const KIT_ROUGH = `float roughnessFactor = kRough;`;
const KIT_METAL = `float metalnessFactor = kMetal;`;
const KIT_EMIS = /* glsl */`
{
  float em = kP2.y;
  vec3 ec = kP.rgb;
  if (kId == 7) em *= 0.35 + vInst.y * 2.2;
  if (kId == 6) em *= 0.6 + vInst.y * 0.6 + uGlow;
  if (kId == 15) {
    // white hot melt churns: brighter upwellings, cooler orange between, a dark skin cracking over it
    float c1 = texture(tNoise3, vObjPos * 0.22 + vec3(0.0, uTime * 0.05, uTime * 0.02)).r;
    float c2 = texture(tNoise3, vObjPos * 0.55 - vec3(uTime * 0.03, 0.0, uTime * 0.025)).r;
    float v = c1 * 0.65 + c2 * 0.35;
    ec = mix(vec3(1.0, 0.26, 0.03), vec3(1.0, 0.66, 0.3), smoothstep(0.38, 0.72, v));
    em *= mix(0.4, 1.35, smoothstep(0.3, 0.75, v)) * mix(0.3, 1.0, smoothstep(0.02, 0.08, abs(c2 - 0.5)));
  }
#ifdef KIT_LANCE
  if ((kId == 2 || kId == 1) && vObjPos.z < -0.24) {
    // after firing the rails and the muzzle block glow, hottest at the coils' far end and the muzzle
    float hz = smoothstep(-0.24, -0.62, vObjPos.z) * 0.8 + smoothstep(-0.66, -0.71, vObjPos.z) * 0.2;
    float h = uHeat * hz;
    em = h * h * 6.0; ec = mix(vec3(0.6, 0.05, 0.0), vec3(1.0, 0.5, 0.12), h); ec = mix(ec, vec3(1.0, 0.85, 0.6), h * h * h);
  }
#endif
  if (kId == 12) { float h = max(uHeat, vInst.z); em = h * h * 5.0; ec = mix(vec3(0.6, 0.05, 0.0), vec3(1.0, 0.45, 0.1), h); ec = mix(ec, vec3(1.0, 0.85, 0.6), h * h * h * h); }
  totalEmissiveRadiance += ec * em * mix(1.0, kAO, 0.5);
  // hit flash: a white hot bloom on the struck part
  totalEmissiveRadiance += vec3(1.0, 0.6, 0.3) * vInst.x * 1.4;
}
`;

function palUniforms() {
  const a = [], b = [];
  const c = new THREE.Color();
  for (const p of PAL) {
    c.setHex(p[0]).convertSRGBToLinear();
    a.push(new THREE.Vector4(c.r, c.g, c.b, p[1]));
    b.push(new THREE.Vector4(p[2], p[3], p[4], 0));
  }
  return { uPal: { value: a }, uPal2: { value: b } };
}

export function kitMaterial(textures, opts = {}) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, side: opts.side || THREE.FrontSide });
  const pu = palUniforms();
  const uniforms = Object.assign(pu, {
    tGrime: { value: textures.grime }, uHeat: opts.heatUniform || { value: 0 }, uGlow: opts.glowUniform || { value: 0 }, uGrimeScale: { value: opts.grimeScale || 1.3 },
    uDetail: { value: opts.detailAmp === undefined ? 1 : opts.detailAmp }, uOpScale: { value: opts.opScale || 1 }, uCurvK: { value: opts.curvK || 0.04 }, uMach: { value: opts.mach ? 1 : 0 },
    tSign: { value: null }, uStRect: { value: new THREE.Vector4() },
  });
  if (opts.noAO) uniforms.uAOOn = { value: 0 };
  let fragDecl = KIT_DECL, vertDecl = KIT_VDECL, vert = KIT_VERT;
  if (opts.detail && opts.detail.tVmMap) {
    Object.assign(uniforms, opts.detail);
    mat.defines = opts.lance ? { KIT_VM: '', KIT_LANCE: '' } : { KIT_VM: '' };
    fragDecl += 'uniform sampler2D tVmMap;\nuniform sampler2D tVmAO;\nuniform float uVmMapOn;\nuniform mat3 normalMatrix;\nvarying vec2 vVmUv;\n';
    vertDecl += 'attribute vec2 aVmUv;\nvarying vec2 vVmUv;\n';
    vert += 'vVmUv = aVmUv;\n';
  }
  mat.userData.uniforms = uniforms;
  foundryMaterial(mat, {
    key: 'kit' + (opts.key || ''), uniforms,
    vertDecl, vert, fragDecl,
    color: '', rough: KIT_ROUGH, metal: KIT_METAL, emissive: KIT_EMIS,
    onShader: (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>\n', '').replace('#include <roughnessmap_fragment>', KIT_ROUGH);
      // color decode goes right after map_fragment
      sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n' + KIT_COLOR + (opts.detail ? KIT_DETAIL : ''));
      if (opts.detail) sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + KIT_BUMP);
      // machines take more of the hall's bounce light than the hall itself (they stand in it, lit from all sides)
      if (opts.ambient) sh.fragmentShader = sh.fragmentShader.replace('iblIrradiance *= 0.35;', 'iblIrradiance *= ' + opts.ambient.toFixed(2) + ';');
      if (opts.onShader) opts.onShader(sh);
    },
  });
  return mat;
}

// ---------- geometry builder ----------
// Accumulates primitives with an id and transform into one BufferGeometry with (AO, edge, id) colours.
const _m = new THREE.Matrix4(), _n = new THREE.Matrix3(), _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3();

export class KitBuilder {
  constructor() { this.pos = []; this.nor = []; this.col = []; this.idx = []; this.vcount = 0; }

  // add any BufferGeometry with id, optional transform {p:[x,y,z], r:[x,y,z], s:[x,y,z]} and AO
  add(geo, id, tr = {}, opts = {}) {
    const g = geo.index ? geo : geo;
    const P = g.attributes.position, N = g.attributes.normal;
    if (!N) g.computeVertexNormals();
    const NN = g.attributes.normal;
    _e.set(...(tr.r || [0, 0, 0]), tr.order || 'XYZ');
    _q.setFromEuler(_e);
    _s.set(...(tr.s || [1, 1, 1]));
    _m.compose(_v.set(...(tr.p || [0, 0, 0])), _q, _s);
    if (tr.m) _m.premultiply(tr.m);
    _n.getNormalMatrix(_m);
    const base = this.vcount;
    const ao = opts.ao === undefined ? 1 : opts.ao;
    const edgeK = opts.edge === undefined ? 1 : opts.edge;
    const aoFn = opts.aoFn;
    for (let i = 0; i < P.count; i++) {
      _v.fromBufferAttribute(P, i).applyMatrix4(_m);
      this.pos.push(_v.x, _v.y, _v.z);
      const px = _v.x, py = _v.y, pz = _v.z;
      _v.fromBufferAttribute(NN, i);
      // edge proxy: how far the normal leans off the primitive's main axes (bevels and rounds read as convex)
      const ax = Math.abs(_v.x), ay = Math.abs(_v.y), az = Math.abs(_v.z);
      const edge = opts.cyl ? 0.5 + (1 - Math.max(ay, Math.sqrt(ax * ax + az * az))) * 0.9 * edgeK
        : opts.edgeConst !== undefined ? opts.edgeConst : 0.5 + (1 - Math.max(ax, ay, az)) * 0.9 * edgeK;
      _v.applyMatrix3(_n).normalize();
      this.nor.push(_v.x, _v.y, _v.z);
      const a = aoFn ? aoFn(px, py, pz, _v.x, _v.y, _v.z) : ao;
      this.col.push(a, Math.min(1, edge), (id + 0.5) / 16);
    }
    if (g.index) { for (let i = 0; i < g.index.count; i++) this.idx.push(base + g.index.getX(i)); }
    else { for (let i = 0; i < P.count; i++) this.idx.push(base + i); }
    this.vcount += P.count;
    return this;
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.vcount > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}

// a box with chamfered edges (8 corner bevel): good highlights at a low triangle count
export function bevelBox(w, h, d, b = 0.04) {
  b = Math.min(b, w * 0.45, h * 0.45, d * 0.45);
  const x = w / 2, y = h / 2, z = d / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-x + b, -y); shape.lineTo(x - b, -y); shape.lineTo(x, -y + b); shape.lineTo(x, y - b);
  shape.lineTo(x - b, y); shape.lineTo(-x + b, y); shape.lineTo(-x, y - b); shape.lineTo(-x, -y + b); shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, { depth: d - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: 0, bevelSegments: 1, curveSegments: 1 });
  g.translate(0, 0, -(d - 2 * b) / 2);
  return g.toNonIndexed ? flatNormals(g) : g;
}

export function flatNormals(g) {
  const ng = g.index ? g.toNonIndexed() : g;
  ng.computeVertexNormals();
  return ng;
}

// cylinder along Y with chamfered caps
export function chamferCyl(r, h, seg = 16, c = 0.03, r2) {
  const rt = r2 === undefined ? r : r2;
  c = Math.min(c, h * 0.3, r * 0.3);
  const pts = [
    new THREE.Vector2(0, -h / 2), new THREE.Vector2(r - c, -h / 2), new THREE.Vector2(r, -h / 2 + c),
    new THREE.Vector2(rt, h / 2 - c), new THREE.Vector2(rt - c, h / 2), new THREE.Vector2(0, h / 2),
  ];
  const g = new THREE.LatheGeometry(pts, seg);
  return flatCaps(g);
}
function flatCaps(g) { const n = g.toNonIndexed(); n.computeVertexNormals(); return n; }

export function lathe(points, seg = 16) {
  const g = new THREE.LatheGeometry(points.map((p) => new THREE.Vector2(p[0], p[1])), seg);
  g.computeVertexNormals();
  return g;
}
