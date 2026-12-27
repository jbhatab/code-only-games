// The thing in the hotel: the Blender creature (src/gen/creature.js, built by blender/build_creature.py) as a skinned
// mesh on a 48 bone skeleton. The pose is made here every tick from what the hunter is doing: a long stooped walk,
// listening head tilts, fingers that never stop moving, the reach when it has you. The shading knows what every
// vertex is (wet wool, soaked linen, dead skin, nails, teeth, the one eye) and lets light through thin flesh and cloth.
import * as THREE from 'three';
import { H } from './hunter.js';
import { P } from './player.js';
import { G, clamp, angDiff } from './state.js';
import { roomAt, skyAt } from './world.js';
import { CREATURE } from './gen/creature.js';
import { U as MU, FRAG_STORM } from './materials.js';

export const CU = {
  uTime: { value: 0 }, uStride: { value: 0 }, uPhase: { value: 0 }, uGlint: { value: 0 },
  uJoint: { value: [] }, uJDir: { value: [] }, uTip: { value: [] },
};
// the joints in the rest pose (where the skin creases) and the finger tips (where the nails end), from the skeleton
{
  const bn = CREATURE.hi.bones, at = {}, J = [], D = [], T = [];
  bn.forEach((b) => { at[b[0]] = b; });
  const add = (head, dir, r) => { J.push(new THREE.Vector4(head[0], head[1], head[2], r)); D.push(new THREE.Vector4(dir[0], dir[1], dir[2], 0)); };
  const dirOf = (b) => { const d = [b[5] - b[2], b[6] - b[3], b[7] - b[4]], l = Math.hypot(...d) || 1; return d.map((v) => v / l); };
  for (const b of bn) {
    const n = b[0];
    if (/^f\d[123]\./.test(n) || /^th2\./.test(n)) add([b[2], b[3], b[4]], dirOf(b), 0.0095);
    else if (/^hand\./.test(n)) add([b[2], b[3], b[4]], dirOf(b), 0.024);
    else if (/^fore\./.test(n)) add([b[2], b[3], b[4]], dirOf(at['upper.' + n.slice(-1)]), 0.04);
    if (/^f\d3\./.test(n) || /^th2\./.test(n)) T.push(new THREE.Vector3(b[5], b[6], b[7]));
  }
  while (J.length < 32) { J.push(new THREE.Vector4(0, -9, 0, 0.001)); D.push(new THREE.Vector4(0, 1, 0, 0)); }
  while (T.length < 10) T.push(new THREE.Vector3(0, -9, 0));
  CU.uJoint.value = J.slice(0, 32); CU.uJDir.value = D.slice(0, 32); CU.uTip.value = T.slice(0, 10);
}

// ---------------------------------------------------------------- decode
function decode(e) {
  const n = e.p.length / 3;
  const [x0, y0, z0, x1, y1, z1] = e.b;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3), cao = new Float32Array(n * 3);
  const sx = (x1 - x0) / 16383, sy = (y1 - y0) / 16383, sz = (z1 - z0) / 16383;
  const lin = new Float32Array(256);
  for (let i = 0; i < 256; i++) { const c = i / 255; lin[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  for (let i = 0; i < n; i++) {
    pos[i * 3] = x0 + e.p[i * 3] * sx; pos[i * 3 + 1] = y0 + e.p[i * 3 + 1] * sy; pos[i * 3 + 2] = z0 + e.p[i * 3 + 2] * sz;
    let x = e.n[i * 2] / 2047, y = e.n[i * 2 + 1] / 2047;
    let z = 1 - Math.abs(x) - Math.abs(y);
    if (z < 0) { const ox = x; x = (1 - Math.abs(y)) * (ox >= 0 ? 1 : -1); y = (1 - Math.abs(ox)) * (y >= 0 ? 1 : -1); }
    const l = Math.hypot(x, y, z) || 1;
    nor[i * 3] = x / l; nor[i * 3 + 1] = y / l; nor[i * 3 + 2] = z / l;
    col[i * 3] = lin[e.c[i * 3]]; col[i * 3 + 1] = lin[e.c[i * 3 + 1]]; col[i * 3 + 2] = lin[e.c[i * 3 + 2]];
    cao[i * 3] = e.a[i] / 255; cao[i * 3 + 1] = e.t[i] / 255; cao[i * 3 + 2] = e.m[i];
  }
  const idx = new Uint32Array(e.i.length);
  let prev = 0;
  for (let i = 0; i < e.i.length; i++) { prev += e.i[i]; idx[i] = prev; }
  const si = new Uint16Array(e.j), sw = new Float32Array(e.w.length);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += e.w[i * 4 + k];
    for (let k = 0; k < 4; k++) sw[i * 4 + k] = e.w[i * 4 + k] / (s || 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('cao', new THREE.BufferAttribute(cao, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  g.boundingSphere.radius += 0.9;
  return g;
}

// ---------------------------------------------------------------- shading
const VERT_PARS = /* glsl */`
attribute vec3 cao;
varying vec3 vCao;
varying vec3 vRest;
varying vec3 vCW;
uniform float uTime, uStride, uPhase;
`;
// the coat's skirt and the shroud's hem swing a little after the body
const VERT_SWAY = /* glsl */`
{
  float hem = cao.z < 0.5 ? smoothstep(1.05, 0.45, position.y) : (cao.z > 3.5 && cao.z < 4.5 ? smoothstep(1.62, 1.45, position.y) * 0.4 : 0.0);
  float a = uTime * 1.9 + position.y * 5.0 + position.x * 7.0;
  transformed.x += (sin(a) * 0.008 + sin(uPhase * 2.0 + position.z * 9.0) * 0.012 * uStride) * hem;
  transformed.z += (sin(a * 0.8 + 1.3) * 0.01 - uStride * 0.05) * hem;
}
`;

const FRAG_PARS = /* glsl */`
varying vec3 vCao;
varying vec3 vRest;
varying vec3 vCW;
uniform float uMoon, uLightning, uTime, uCRoom, uCSky, uGlint;
uniform vec3 uStorm;
uniform sampler2D uGrime;
uniform vec4 uWinA[28];
uniform vec4 uWinB[28];
uniform vec4 uWinC[28];
uniform vec2 uRoomWin[20];
uniform vec4 uRoomAmb[20];
uniform vec4 uMB; uniform vec3 uMBCol;
uniform vec4 uBL[24]; uniform vec4 uBC[24]; uniform vec2 uBR[32]; uniform vec4 uDL[12]; uniform vec4 uDC[12]; uniform vec2 uDR[32];
uniform float uMoonRoom;
uniform vec4 uJoint[32];
uniform vec4 uJDir[32];
uniform vec3 uTip[10];
float cWrap = 0.0, cTrans = 0.0, cSoak = 0.0;
vec3 cTransCol = vec3(0.0), cWrapCol = vec3(1.0);
float hh3(vec3 p){ p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float vn3(vec3 p){
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hh3(i), hh3(i + vec3(1,0,0)), f.x), mix(hh3(i + vec3(0,1,0)), hh3(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hh3(i + vec3(0,0,1)), hh3(i + vec3(1,0,1)), f.x), mix(hh3(i + vec3(0,1,1)), hh3(i + vec3(1,1,1)), f.x), f.y), f.z);
}
`;

const FRAG_LIGHT_PARS = /* glsl */`
void RE_Direct_Creature(const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
  RE_Direct_Physical(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
  float nl = dot(geometryNormal, directLight.direction);
  // light creeping round soft cloth and skin
  float wrap = max(0.0, (nl + cWrap) / (1.0 + cWrap)) - max(0.0, nl);
  reflectedLight.directDiffuse += directLight.color * wrap * BRDF_Lambert(material.diffuseColor) * cWrapCol;
  // through thin flesh and cloth when the light is behind it
  float back = max(0.0, -nl);
  float vdl = pow(clamp(dot(geometryViewDir, -directLight.direction), 0.0, 1.0), 3.0);
  reflectedLight.directDiffuse += directLight.color * cTransCol * cTrans * (back * 0.35 + vdl * 0.9) * RECIPROCAL_PI;
  // light that went into thin flesh from the front comes back out at its edges, reddened
  float rim = 1.0 - abs(dot(geometryNormal, geometryViewDir));
  reflectedLight.directDiffuse += directLight.color * cTransCol * cTrans * rim * rim * max(0.0, dot(geometryViewDir, directLight.direction)) * 0.25 * RECIPROCAL_PI;
}
#undef RE_Direct
#define RE_Direct RE_Direct_Creature
`;

// per material: colour detail, roughness, wrap, how much light passes, small surface relief
const FRAG_MAT = /* glsl */`
float cRough = 0.6; float cMetal = 0.0; float cBump = 0.0; float cFold = 0.0;
{
  int mid = int(vCao.z + 0.5);
  vec3 rp = vRest;
  vec3 HC = vec3(0.0, 1.95, 0.36);
  if (mid == 0 || mid == 1 || mid == 6) {           // wet wool
    float fz = vn3(rp * 420.0) * 0.6 + vn3(rp * 160.0) * 0.4;
    // a twill weave, drawn only as fine as the screen can hold it
    float twP = (rp.x + rp.z + rp.y * 0.7) / 0.004;
    float twA = clamp(1.0 - fwidth(twP) * 0.6, 0.0, 1.0);
    float tw = (abs(fract(twP) - 0.5) * 2.0) * twA;
    cBump = fz * 0.5 + tw * 0.8;
    // heavy folds that hang straight down from the shoulders and the hips, deeper toward the sodden hem
    float hang = smoothstep(1.4, 0.5, rp.y);
    cFold = (vn3(rp * vec3(22.0, 3.0, 22.0)) * 0.7 + vn3(rp * vec3(60.0, 9.0, 60.0)) * 0.3) * (0.7 + 0.8 * hang);
    float wet = clamp(smoothstep(1.2, 0.45, rp.y) * 0.7 + 0.3 * vn3(rp * 6.0) + 0.25, 0.0, 1.0);
    // water runs down it in a few thin rivulets; the hem hangs heavy, sodden and fraying
    float rv = vn3(vec3(rp.x * 52.0, rp.y * 2.2 - uTime * 0.05, rp.z * 52.0));
    float riv = smoothstep(0.035, 0.0, abs(rv - 0.62)) * smoothstep(0.4, 0.7, vn3(rp * vec3(9.0, 1.5, 9.0)));
    float hemC = smoothstep(0.75, 0.48, rp.y);
    float fray = vn3(vec3(atan(rp.x, rp.z) * 30.0, rp.y * 4.0, 0.0));
    diffuseColor.rgb *= 0.85 + 0.3 * fz;
    diffuseColor.rgb *= 0.92 + 0.12 * tw;
    diffuseColor.rgb *= 1.0 - wet * 0.42;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03, 0.028, 0.024), hemC * 0.55);
    // worn thin and shiny where it rubbed: the elbows, the shoulders, the front edges
    float elbow = smoothstep(0.09, 0.02, length(vec3(abs(rp.x), rp.y, rp.z) - vec3(0.29, 1.21, 0.2)));
    float shoulder = smoothstep(0.1, 0.0, length(vec2(abs(rp.x) - 0.2, rp.y - 1.69)));
    float edge = smoothstep(0.05, 0.0, abs(rp.x)) * step(0.0, rp.z) * smoothstep(1.4, 0.9, rp.y);
    float worn = clamp((elbow + shoulder + edge * 0.7) * (0.5 + 0.7 * vn3(rp * 40.0)), 0.0, 1.0);
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.35, 1.3, 1.2) + 0.002, worn * 0.6);
    // salt tide marks where it dried and soaked again, pale and wavy; mud thrown up the skirt
    float tn = vn3(rp * vec3(4.5, 2.5, 4.5)) * 0.8 + vn3(rp * 19.0) * 0.2;
    float tide = (smoothstep(0.006, 0.0, abs(tn - 0.56)) + smoothstep(0.004, 0.0, abs(tn - 0.6)) * 0.6) * smoothstep(0.55, 0.72, vn3(rp * 2.2 + 3.0));
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.075, 0.072, 0.064), clamp(tide, 0.0, 1.0) * 0.4 * (1.0 - hemC));
    float mud = smoothstep(1.0, 0.55, rp.y) * smoothstep(0.55, 0.75, vn3(rp * 14.0 + 7.0));
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.06, 0.045, 0.03), mud * 0.7);
    cBump += riv * 0.8 + hemC * fray * 0.8 - worn * tw * 0.6;
    cRough = mix(0.92, 0.72, wet); cRough = mix(cRough, 0.62, worn); cRough = mix(cRough, 0.32, riv); cWrap = 0.25; cTrans = 0.0;
    // the sleeves are their own cloth: worked in the arm's own frame (along it and round it), so nothing streaks
    // down them like a grain. A plain weave, rings of creases bunched in the crook of the elbow and slack folds at
    // the wrist, a spiral drag down the upper arm, and the stains of the water: dark soaked patches with pale salt
    // tide lines, mud thrown up the forearm, the cuff sodden and fraying
    {
      float sg = rp.x >= 0.0 ? 1.0 : -1.0;
      vec3 Sh = vec3(0.22 * sg, 1.71, 0.13), El = vec3(0.29 * sg, 1.21, 0.2), Wr = vec3(0.3 * sg, 0.72, 0.25);
      vec3 a1 = El - Sh, a2 = Wr - El;
      float t1 = clamp(dot(rp - Sh, a1) / dot(a1, a1), 0.0, 1.0), t2 = clamp(dot(rp - El, a2) / dot(a2, a2), 0.0, 1.0);
      vec3 q1 = rp - Sh - a1 * t1, q2 = rp - El - a2 * t2;
      float d1 = length(q1), d2 = length(q2);
      float slv = smoothstep(0.095, 0.075, min(d1, d2)) * smoothstep(0.15, 0.19, abs(rp.x)) * float(mid == 0);
      if (slv > 0.0) {
        bool up = d1 < d2;
        float tA = up ? t1 * 0.5 : 0.5 + t2 * 0.5;
        vec3 qq = up ? q1 : q2;
        float ang = atan(qq.z, qq.x * sg);
        float lenA = up ? t1 * length(a1) : length(a1) + t2 * length(a2);
        float arc = ang * 0.05;
        // a plain weave, both ways, faded before the screen cannot hold it
        float wP = lenA / 0.0024, aP = arc / 0.0024;
        float wF = clamp(1.0 - max(fwidth(wP), fwidth(aP)) * 0.7, 0.0, 1.0);
        float weave = (0.5 + 0.5 * sin(wP * 6.2832) * sin(aP * 6.2832)) * wF + 0.5 * (1.0 - wF);
        float slub = smoothstep(0.7, 0.85, vn3(vec3(lenA * 40.0, arc * 400.0, sg))) * wF;
        // creases: rings bunched on the inside of the elbow, each a sharp fold line with a soft slope behind it
        float inside = smoothstep(-0.2, 0.9, sin(ang + 1.2));
        float elbowW = exp(-pow((tA - 0.5) / 0.09, 2.0));
        float rp1 = lenA * 62.0 + vn3(vec3(arc * 30.0, lenA * 6.0, sg)) * 3.0;
        float ringC = pow(abs(sin(rp1)), 0.35) * elbowW * (0.35 + 0.65 * inside);
        // the drag of the cloth twisting down the upper arm, and slack folds round the wrist
        float spiral = smoothstep(0.55, 0.95, sin(lenA * 16.0 + ang * 2.0 + vn3(vec3(lenA * 3.0, arc * 8.0, sg)) * 2.5)) * smoothstep(0.55, 0.15, tA);
        float wristW = exp(-pow((tA - 0.9) / 0.07, 2.0));
        float slack = pow(abs(sin(lenA * 38.0 + ang * 1.3 + vn3(vec3(arc * 20.0, lenA * 9.0, 1.0)) * 4.0)), 0.5) * wristW;
        float sFold = ringC * 1.2 + spiral * 0.6 + slack * 0.8 + vn3(vec3(lenA * 9.0, arc * 22.0, sg * 2.0)) * 0.35;
        cFold = mix(cFold, sFold, slv);
        cBump = mix(cBump, weave * 0.45 + slub * 0.7 + fz * 0.3, slv);
        // the water: soaked dark patches ringed with pale salt, mud up the forearm, the cuff black with wet
        float sn = vn3(vec3(lenA * 5.0, arc * 9.0, sg * 3.0)) * 0.75 + vn3(vec3(lenA * 17.0, arc * 30.0, sg)) * 0.25;
        float soak = smoothstep(0.5, 0.62, sn);
        float salt = smoothstep(0.78, 0.92, vn3(vec3(lenA * 90.0, arc * 200.0, sg * 7.0))) * smoothstep(0.5, 0.35, sn) * 0.35;
        float mudA = smoothstep(0.62, 0.8, vn3(vec3(lenA * 26.0, arc * 50.0, sg * 5.0))) * smoothstep(0.45, 0.85, tA);
        float cuffW = smoothstep(0.86, 0.98, tA);
        vec3 sc = diffuseColor.rgb / max(1.0 - wet * 0.42, 0.3);
        sc *= (0.94 + 0.07 * weave - slub * 0.08) * (1.0 - soak * 0.4) * (1.0 - cuffW * 0.4);
        sc = mix(sc, vec3(0.085, 0.08, 0.07), clamp(salt, 0.0, 1.0) * 0.5 * (1.0 - soak));
        sc = mix(sc, vec3(0.05, 0.038, 0.026), mudA * 0.7);
        // worn shiny along the crease ridges and the point of the elbow
        float shine = ringC * smoothstep(0.6, 1.0, pow(abs(sin(rp1)), 0.35)) * 0.6;
        sc *= 1.0 + shine * 0.35;
        diffuseColor.rgb = mix(diffuseColor.rgb, sc, slv);
        cRough = mix(cRough, mix(0.9, 0.55, max(soak, cuffW)) - shine * 0.15, slv);
      }
    }
    diffuseColor.rgb *= 0.72;
    // the fuzz of the wool catches light at the edges where it is still dry
    vec3 Vv0 = normalize(vViewPosition);
    float fuzz = pow(1.0 - clamp(abs(dot(normalize(vNormal), Vv0)), 0.0, 1.0), 3.0) * (1.0 - wet * 0.7);
    diffuseColor.rgb *= 1.0 + fuzz * 0.25;
    // threads and tatters: the bottom edge is eaten away in a ragged line that changes all round, and a few tears
    if (rp.y < 0.44 + 0.13 * fray * fray + 0.05 * vn3(rp * vec3(90.0, 1.0, 90.0))) discard;
    float tear = vn3(vec3(rp.x * 7.0, rp.y * 1.2, rp.z * 7.0) + 11.0);
    if (mid == 0 && rp.y < 1.15 && smoothstep(0.012, 0.0, abs(tear - 0.71) * (1.0 + 4.0 * abs(vn3(rp * 30.0) - 0.5))) * step(0.6, vn3(rp * vec3(3.0, 0.8, 3.0) + 5.0)) > 0.5) discard;
  } else if (mid == 2) {                             // dead skin, stretched over bone
    float trous = smoothstep(0.03, 0.018, dot(diffuseColor.rgb, vec3(0.333)));
    diffuseColor.rgb *= mix(vec3(0.92, 0.9, 0.82), vec3(1.0), trous);
    float wr = vn3(rp * vec3(900.0, 120.0, 900.0));
    // the finest relief only where a pixel can hold it (closer than that it sparkles)
    float pAA = clamp(1.2 - length(fwidth(rp * 1400.0)) * 1.5, 0.0, 1.0);
    float pore = mix(0.5, vn3(rp * 1400.0), pAA);
    cBump = mix(0.5, wr, clamp(1.2 - length(fwidth(rp * 900.0)) * 1.5, 0.0, 1.0)) * 0.6 + pore * 0.25 + vn3(rp * 70.0) * 0.5;
    // veins: dark, a little raised, thickest on the backs of the hands and the forearms
    float limb = smoothstep(0.2, 0.26, abs(rp.x)) * smoothstep(1.35, 1.1, rp.y);
    float vn = vn3(rp * vec3(38.0, 14.0, 38.0));
    float vein = smoothstep(0.035 + 0.02 * limb, 0.0, abs(vn - 0.5)) * (0.45 + 0.45 * limb);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.1, 0.12, 0.17), vein * 0.55);
    cBump += vein * 1.6;
    // mottled like a body left in water: grey-violet livor in blotches, grime ground into the legs and knuckles
    float mot = vn3(rp * 9.0) * 0.6 + vn3(rp * 23.0) * 0.4;
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.6, 0.55, 0.66), smoothstep(0.42, 0.68, mot) * 0.8);
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.78, 0.74, 0.58), smoothstep(0.55, 0.8, vn3(rp * 17.0 + 3.0)) * 0.6);
    diffuseColor.rgb *= 0.78;
    float legs = smoothstep(0.75, 0.2, rp.y);
    float grime = legs * (0.45 + 0.55 * vn3(rp * vec3(30.0, 6.0, 30.0)));
    // every joint of the hands and the elbows: fine creases across it, filth worked into them, the skin round the
    // knuckle darker and loose; tendons stand out on the backs of the hands from the wrist to each knuckle
    float crease = 0.0, knuck = 0.0;
    float cn = (vn3(rp * 160.0) - 0.5) * 1.6;
    for (int i = 0; i < 32; i++) {
      vec4 J = uJoint[i];
      vec3 q = rp - J.xyz;
      if (dot(q, q) > J.w * J.w * 4.0) continue;
      vec3 Dj = uJDir[i].xyz;
      float a = dot(q, Dj) / J.w;
      float r = length(q - Dj * a * J.w) / J.w;
      float wave = a * 7.0 + cn + r * 1.5;
      float lines = abs(fract(wave) - 0.5) * 2.0;
      // fine lines across the joint, faded before they are finer than the screen can draw (they would sparkle)
      float wAA = clamp(1.4 - fwidth(wave) * 2.2, 0.0, 1.0);
      float c = smoothstep(0.28, 0.0, lines) * smoothstep(1.3, 0.2, abs(a)) * smoothstep(1.7, 1.0, r) * wAA;
      crease = max(crease, c);
      knuck = max(knuck, smoothstep(1.4, 0.0, abs(a)) * smoothstep(1.9, 0.8, r));
    }
    float hand = smoothstep(0.85, 0.7, rp.y) * smoothstep(0.24, 0.27, abs(rp.x));
    float tend = 0.0;
    for (int i = 0; i < 10; i++) {
      vec3 tip = uTip[i];
      if (tip.y < -1.0 || abs(tip.x - rp.x) > 0.08) continue;
      vec3 w0 = vec3(tip.x > 0.0 ? 0.3 : -0.3, 0.71, 0.25);
      vec3 k1 = mix(w0, tip, 0.42);
      vec3 ab = k1 - w0; float tt = clamp(dot(rp - w0, ab) / dot(ab, ab), 0.0, 1.0);
      tend = max(tend, smoothstep(0.0045, 0.001, length(rp - w0 - ab * tt)) * smoothstep(0.0, 0.25, tt) * smoothstep(1.0, 0.7, tt));
    }
    cBump += tend * 2.2 * hand - crease * 2.4 + knuck * 0.6;
    // long in the water: the hands drained of colour toward a grey yellow, the finger pads and the backs of the
    // fingers puckered in fine wrinkles that run along them
    float hl = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
    diffuseColor.rgb = mix(diffuseColor.rgb, hl * vec3(0.8, 0.84, 0.82), hand * 0.82) * (1.0 - hand * 0.14);
    // the grey skin of the hands has dried and split like old paint: a net of fine cracks, each plate lifting a
    // little paler at its edges, filth in the splits
    if (hand > 0.01) {
      vec3 cp = rp * 300.0;
      float aa = clamp(1.6 - length(fwidth(cp)) * 1.4, 0.0, 1.0);
      vec3 ci = floor(cp), cf = fract(cp);
      float f1 = 9.0, f2 = 9.0;
      for (int k = 0; k < 8; k++) {
        vec3 o = vec3(float(k & 1), float((k >> 1) & 1), float((k >> 2) & 1));
        vec3 cc = ci + step(0.5, cf) - 1.0 + o;
        vec3 jt = vec3(hh3(cc), hh3(cc + 17.3), hh3(cc + 41.1));
        float dd = length(cp - (cc + jt));
        if (dd < f1) { f2 = f1; f1 = dd; } else if (dd < f2) f2 = dd;
      }
      float edge = f2 - f1;
      float lw = max(0.08, fwidth(edge) * 1.5);
      float crk = smoothstep(lw, lw * 0.25, edge) * (0.08 / lw) * hand * smoothstep(0.35, 0.6, vn3(rp * 60.0) + knuck * 0.4) * aa;
      float lift = smoothstep(0.25, 0.08, edge) * hand * (1.0 - crk) * aa;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.045, 0.04), crk * 0.6);
      diffuseColor.rgb *= 1.0 + lift * 0.1;
      cBump -= crk * 1.4;
    }
    float tipW = 9.0;
    for (int i = 0; i < 10; i++) tipW = min(tipW, length(rp - uTip[i]));
    float pruneZ = smoothstep(0.09, 0.02, tipW) * hand;
    float pw = vn3(rp * vec3(260.0, 40.0, 260.0)) * 6.0;
    float prune = abs(fract(pw) - 0.5) * 2.0;
    pruneZ *= clamp(1.4 - fwidth(pw) * 2.2, 0.0, 1.0);
    cBump -= smoothstep(0.35, 0.0, prune) * 1.6 * pruneZ;
    diffuseColor.rgb *= 1.0 - smoothstep(0.3, 0.0, prune) * 0.25 * pruneZ;
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.66, 0.56, 0.52), knuck * 0.55);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.04, 0.032), crease * 0.75);
    // the finger ends are black with filth, the palms and the edges of the hands grey with it
    float tipD = 9.0;
    for (int i = 0; i < 10; i++) tipD = min(tipD, length(rp - uTip[i]));
    grime += smoothstep(0.05, 0.012, tipD) * (0.6 + 0.4 * vn3(rp * 140.0)) + hand * smoothstep(0.5, 0.8, vn3(rp * 45.0)) * 0.5;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.07, 0.06, 0.05), clamp(grime, 0.0, 1.0) * 0.62);
    // dead but not dry: an oily sheen, slicker where it is dirty
    cRough = 0.38 + 0.2 * pore + crease * 0.2 - grime * 0.08; cWrap = 0.55;
    cWrapCol = vec3(0.86, 0.74, 0.68);
    cRough = mix(cRough, 0.88, trous); cWrap = mix(cWrap, 0.45, trous); cWrapCol = mix(cWrapCol, vec3(1.0), trous);
    cBump = mix(cBump, vn3(rp * 420.0) * 0.5, trous);
    cTrans = clamp(1.0 - vCao.y * 3.0, 0.0, 1.0) * 0.28; cTransCol = vec3(0.3, 0.13, 0.08);
    // the hands are dry and split, not oily: a dull sheen, and none of the fine relief that would glitter
    cRough = mix(cRough, 0.66 + 0.1 * pore, hand);
    cBump = mix(cBump, cBump * 0.55, hand);
    // the fingers are thin enough for light to pass: they glow a dull red at their edges and through the webs
    float thin = clamp(1.0 - vCao.y * 4.0, 0.0, 1.0) * hand;
    cTrans = mix(cTrans, 0.5, thin); cTransCol = mix(cTransCol, vec3(0.34, 0.14, 0.09), thin);
    cWrap = mix(cWrap, 0.7, thin); cWrapCol = mix(cWrapCol, vec3(0.92, 0.66, 0.56), thin);
  } else if (mid == 3) {                             // nails: thick, ridged, yellow-brown, black with dirt underneath, broken
    float tipD = 9.0, tipK = 0.0;
    for (int i = 0; i < 10; i++) { float d = length(rp - uTip[i]); if (d < tipD) { tipD = d; tipK = float(i); } }
    float ridge = vn3(rp * vec3(3000.0, 200.0, 3000.0));
    cBump = ridge * 1.2;
    diffuseColor.rgb *= 0.75 + 0.35 * ridge;
    // packed black underneath where the nail leaves the finger, the grown out part horn yellow and grey, streaked
    float under = smoothstep(0.003, 0.008, tipD) * smoothstep(0.016, 0.01, tipD);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03, 0.022, 0.016), under * 0.85);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.22, 0.17, 0.09), smoothstep(0.6, 0.8, vn3(rp * 260.0)) * 0.5);
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.55, 0.5, 0.42), smoothstep(0.014, 0.03, tipD) * 0.6);
    cRough = 0.34 + 0.3 * under;
    // the free edges are chipped and split, never a clean curve
    float far = tipD - 0.01;
    if (far > 0.0 && vn3(rp * 700.0 + tipK * 7.0) < far * 22.0 - 0.06) discard;
  } else if (mid == 4) {                             // the linen, soaked at the face
    cSoak = clamp(smoothstep(0.2, 0.09, length((rp - HC) * vec3(1.0, 0.8, 1.0))) + 0.4 * smoothstep(0.55, 0.85, vn3(rp * 12.0)), 0.0, 1.0);
    // a plain linen weave, warp and weft, faded out before it is too fine to hold
    float wFade = clamp(1.0 - fwidth(rp.y * 2600.0) * 0.35, 0.0, 1.0);
    float weave = (sin(rp.x * 2600.0 + vn3(rp * 300.0) * 3.0) * sin(rp.y * 2600.0) * 0.5 + 0.5) * wFade + 0.5 * (1.0 - wFade);
    float slub = smoothstep(0.62, 0.8, vn3(rp * vec3(900.0, 60.0, 900.0))) * wFade;
    cBump = weave * 0.35 + slub * 0.6 + vn3(rp * 240.0) * 0.4 + vn3(rp * 60.0) * 0.6;
    diffuseColor.rgb *= 0.88 + 0.14 * weave - slub * 0.08;
    // white once: gone a yellow grey with age and the sea, mottled where the mildew has had it
    diffuseColor.rgb *= vec3(0.7, 0.68, 0.62) * (0.82 + 0.3 * vn3(rp * 14.0));
    diffuseColor.rgb *= 1.0 - smoothstep(0.66, 0.74, vn3(rp * 160.0 + 7.0)) * 0.55 * smoothstep(0.4, 0.7, vn3(rp * 9.0));
    // soaked, it clings and goes thin: the skull shows through as shadow, the other socket, the nose, the cheek
    vec3 eyeR = vec3(0.034, 1.957, 0.452);
    float sock = smoothstep(0.032, 0.012, length((rp - eyeR) * vec3(1.0, 1.3, 1.0)));
    float nose = smoothstep(0.016, 0.006, length((rp - vec3(0.0, 1.905, 0.47)) * vec3(1.0, 0.7, 1.0)));
    float cheek = smoothstep(0.05, 0.02, length((rp - vec3(0.0, 1.89, 0.455)) * vec3(0.5, 1.6, 1.0)) - 0.03);
    diffuseColor.rgb *= 1.0 - (sock * 0.62 + nose * 0.55) * cSoak;
    diffuseColor.rgb *= 1.0 - cheek * 0.18 * cSoak;
    // what came out of the mouth and the eye has seeped into the cloth and wicked down it: rust brown, darker at the
    // edge where it dried, and the sea's tide lines higher up
    vec3 mq = rp - vec3(0.0, 1.835, 0.44);
    float mr = length(mq * vec3(1.0, mq.y < 0.0 ? 0.42 : 1.1, 1.0)) + (vn3(rp * 70.0) - 0.5) * 0.03;
    float blood = smoothstep(0.065, 0.035, mr);
    float bEdge = smoothstep(0.005, 0.0, abs(mr - 0.062)) * 0.7;
    float er = length((rp - vec3(-0.034, 1.957, 0.452)) * vec3(1.0, 0.5, 1.0)) + (vn3(rp * 90.0) - 0.5) * 0.02;
    float tear = smoothstep(0.05, 0.02, er) * step(rp.y, 1.965);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.11, 0.06, 0.045) * (0.7 + 0.5 * vn3(rp * 40.0)), clamp(blood * 0.8 + tear * 0.5, 0.0, 1.0));
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.06, 0.035, 0.03), bEdge * (1.0 - blood * 0.5));
    float tide = smoothstep(0.004, 0.0, abs(fract(rp.y * 9.0 + vn3(rp * 18.0) * 0.6) - 0.5) - 0.0) * smoothstep(0.35, 0.65, vn3(rp * 6.0));
    diffuseColor.rgb *= 1.0 - tide * 0.3;
    diffuseColor.rgb *= 1.0 - cSoak * 0.35;
    // wet cloth clings to the skull: small sharp creases, never soft folds. They pull in toward the mouth where the
    // cloth is sucked into it, run in tight rings round the sockets, drag down off the cheekbones and gather under
    // the jaw where the twine ties it; between them a fine broken crumple everywhere it is soaked
    {
      float face = smoothstep(1.74, 1.8, rp.y) * smoothstep(0.28, 0.4, rp.z);
      vec2 m2 = vec2(mq.x, mq.y * 0.8);
      float mR = length(m2), mA = atan(m2.y, m2.x);
      float radial = 1.0 - pow(abs(sin(mA * 6.0 + vn3(rp * 40.0) * 3.0 + mR * 30.0)), 0.6);
      radial *= smoothstep(0.03, 0.045, mR) * exp(-max(0.0, mR - 0.04) / 0.035);
      vec3 eq = rp - eyeR; vec3 eq2 = rp - vec3(-0.034, 1.957, 0.452);
      float eR = min(length(eq.xy * vec2(1.0, 1.3)), length(eq2.xy * vec2(1.0, 1.3)));
      float ring = (1.0 - pow(abs(sin(eR * 260.0 + vn3(rp * 90.0) * 2.0)), 0.5)) * smoothstep(0.016, 0.026, eR) * smoothstep(0.06, 0.03, eR);
      float drag = (1.0 - pow(abs(sin(rp.x * 90.0 + rp.y * 28.0 * sign(rp.x) + vn3(rp * vec3(30.0, 60.0, 30.0)) * 4.0)), 0.5)) * smoothstep(1.95, 1.88, rp.y) * smoothstep(0.02, 0.05, abs(rp.x));
      float jA = atan(rp.z - 0.36, rp.x);
      float gather = (1.0 - pow(abs(sin(jA * 9.0 + vn3(rp * vec3(25.0, 8.0, 25.0)) * 3.0)), 0.45)) * smoothstep(1.84, 1.78, rp.y) * smoothstep(1.7, 1.76, rp.y);
      float crumple = pow(1.0 - abs(vn3(rp * 70.0) * 2.0 - 1.0), 4.0);
      float creases = radial * 1.0 + ring * 0.5 + drag * 0.35 * (1.0 - radial) + gather * 0.8 + crumple * 0.35 * cSoak;
      creases *= face + gather * (1.0 - face);
      cFold = -creases * 0.11;
      // the valleys of the creases hold the wet and the dirt
      diffuseColor.rgb *= 1.0 - creases * 0.18;
      // round the mouth it is soaked through: dark, glossy, the cloth gone thin against the teeth
      float mouthWet = smoothstep(0.13, 0.04, mR + (vn3(rp * 50.0) - 0.5) * 0.03) * face;
      diffuseColor.rgb *= 1.0 - mouthWet * 0.68;
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.72, 0.62, 0.52), mouthWet * 0.7);
      cSoak = max(cSoak, mouthWet);
    }
    // the hem that hangs over the collar is sodden and filthy: grey-brown, darker toward the ragged edge
    float hem = smoothstep(1.79, 1.69, rp.y) * (0.75 + 0.25 * vn3(rp * 30.0));
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.36, 0.31, 0.24), hem);
    cRough = mix(0.86, 0.56, cSoak) + 0.1 * vn3(rp * 50.0) - blood * 0.08; cWrap = 0.4;
    cTrans = mix(0.26, 0.1, cSoak) * (1.0 - hem * 0.7) * (1.0 - sock); cTransCol = vec3(0.5, 0.46, 0.4);
    cWrapCol = mix(vec3(1.0), vec3(0.75, 0.7, 0.66), cSoak);
    cRough = mix(cRough, 0.93, hem);
  } else if (mid == 5) {                             // brass buttons, dull
    cMetal = 0.85; cRough = 0.42;
  } else if (mid == 7) {                             // the mouth, wet: dark meat, almost black in the pit
    float pit = smoothstep(0.0, -0.03, rp.z - 0.44);
    diffuseColor.rgb = mix(diffuseColor.rgb * vec3(0.22, 0.1, 0.09), vec3(0.025, 0.008, 0.007), 0.6 + pit * 0.4);
    cRough = 0.22 + 0.2 * vn3(rp * 200.0); cBump = vn3(rp * 500.0) + vn3(rp * 90.0) * 0.6; cWrap = 0.4;
    cTrans = 0.05; cTransCol = vec3(0.3, 0.05, 0.03);
  } else if (mid == 10) {                            // twine
    cRough = 0.92; cBump = sin(dot(rp, vec3(900.0, 2400.0, 900.0))) * 0.5 + 0.5; cWrap = 0.4;
  } else if (mid == 8) {                             // teeth: brown at the root, yellow, chipped
    diffuseColor.rgb *= mix(vec3(0.42, 0.3, 0.2), vec3(0.86, 0.78, 0.6), smoothstep(0.3, 0.8, vn3(rp * 300.0) * 0.5 + 0.5 * vCao.x));
    cRough = 0.38; cTrans = 0.18; cTransCol = vec3(0.6, 0.5, 0.35);
  } else if (mid == 9) {                             // the eye: milky, wet
    vec3 ec = vec3(-0.034, 1.957, 0.452);
    float r = length((rp - ec).xy);
    diffuseColor.rgb = mix(vec3(0.42, 0.42, 0.38), vec3(0.62, 0.6, 0.52), smoothstep(0.004, 0.0065, r));
    diffuseColor.rgb *= 1.0 - smoothstep(0.009, 0.012, r) * 0.4;
    cRough = 0.06; cWrap = 0.3;
  }
}
`;

const FRAG_BUMP = /* glsl */`
{
  // relief from the procedural height, by screen derivatives (no texture)
  float hb = cBump * 0.0007 + cFold * 0.006;
  vec3 dpx = dFdx(-vViewPosition), dpy = dFdy(-vViewPosition);
  float dhx = dFdx(hb), dhy = dFdy(hb);
  vec3 r1 = cross(dpy, normal), r2 = cross(normal, dpx);
  float det = dot(dpx, r1);
  vec3 grad = sign(det) * (dhx * r1 + dhy * r2);
  normal = normalize(abs(det) * normal - grad);
}
`;

function patch(shader, depthOnly, own) {
  Object.assign(shader.uniforms, CU, own || {}, {
    uMoon: MU.uMoon, uLightning: MU.uLightning, uStorm: MU.uStorm, uGrime: MU.uGrime,
    uWinA: MU.uWinA, uWinB: MU.uWinB, uWinC: MU.uWinC, uRoomWin: MU.uRoomWin, uMoonRoom: MU.uMoonRoom, uRoomAmb: MU.uRoomAmb, uMB: MU.uMB, uMBCol: MU.uMBCol, uBL: MU.uBL, uBC: MU.uBC, uBR: MU.uBR, uDL: MU.uDL, uDC: MU.uDC, uDR: MU.uDR,
  });
  let vs = shader.vertexShader;
  vs = vs.replace('#include <common>', '#include <common>\n' + VERT_PARS);
  vs = vs.replace('#include <skinning_vertex>', '#include <skinning_vertex>\n' + VERT_SWAY +
    (depthOnly ? '' : 'vCao = cao; vRest = position; vCW = (modelMatrix * vec4(transformed, 1.0)).xyz;'));
  shader.vertexShader = vs;
  if (depthOnly) return;
  let fs = shader.fragmentShader;
  fs = fs.replace('#include <common>', '#include <common>\n' + FRAG_PARS);
  fs = fs.replace('#include <lights_physical_pars_fragment>', '#include <lights_physical_pars_fragment>\n' + FRAG_LIGHT_PARS);
  fs = fs.replace('#include <color_fragment>', '#include <color_fragment>\n' + FRAG_MAT);
  fs = fs.replace('#include <roughnessmap_fragment>', 'float roughnessFactor = cRough;');
  fs = fs.replace('#include <metalnessmap_fragment>', 'float metalnessFactor = cMetal;');
  fs = fs.replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + FRAG_BUMP);
  const storm = FRAG_STORM.replaceAll('vWPos', 'vCW').replaceAll('vRoom', 'int(uCRoom)').replaceAll('vSky', 'uCSky')
    .replace('if (float(int(uCRoom)) == uMoonRoom)', 'if (uCRoom == uMoonRoom)')
    // the room's sky light comes from its windows, not from all round: the side of the figure turned to the windows
    // takes it, the far side stays dark
    .replace('irradiance += uStorm * ((uCSky * 0.14 + 0.014) * uMoon + (uCSky * 1.3 + 0.06) * uLightning) * ceilS;',
      `{ vec4 ra0 = uCRoom >= 0.0 ? uRoomAmb[int(uCRoom)] : vec4(0.0); vec3 nw0 = inverseTransformDirection(geometryNormal, viewMatrix);
         float side = max(0.0, dot(nw0.xz, ra0.yz)); float lit = 0.12 + 1.1 * side * side;
         irradiance += uStorm * ((uCSky * 0.14 * lit + 0.01) * uMoon + (uCSky * 1.3 * lit + 0.04) * uLightning); }`);
  fs = fs.replace('#include <lights_fragment_maps>', storm + '\n#include <lights_fragment_maps>');
  fs = fs.replace('#include <aomap_fragment>', `#include <aomap_fragment>
  float cAO = gl_FrontFacing ? vCao.x : vCao.x * 0.3;     // the inside of the coat and shroud
  reflectedLight.indirectDiffuse *= cAO; reflectedLight.indirectSpecular *= cAO;
  reflectedLight.directDiffuse *= mix(0.55, 1.0, cAO); reflectedLight.directSpecular *= mix(0.4, 1.0, cAO);
  if (int(vCao.z + 0.5) == 0) reflectedLight.directSpecular *= 0.45;   // wool shines only where it is soaked
  // the window's light rims the figure from behind: a cold edge round the head, the shoulders and the arms
  {
    vec3 Vv = normalize(vViewPosition);
    vec4 raR = uCRoom >= 0.0 ? uRoomAmb[int(uCRoom)] : vec4(0.0);
    vec3 nwR = inverseTransformDirection(normal, viewMatrix);
    float rim = pow(1.0 - clamp(dot(normal, Vv), 0.0, 1.0), 3.5) * (0.6 + 0.4 * normal.y) * smoothstep(0.0, 0.7, dot(nwR.xz, raR.yz));
    reflectedLight.directDiffuse += uStorm * rim * uCSky * (uMoon * 3.0 + uLightning * 1.5) * diffuseColor.rgb * 2.0;
    reflectedLight.directSpecular += uStorm * rim * uCSky * (uMoon * 1.0 + uLightning * 0.6) * 0.25 * (1.0 - cRough);
  }
  // the eye throws the torch back
  if (int(vCao.z + 0.5) == 9) totalEmissiveRadiance += vec3(1.0, 0.92, 0.75) * uGlint * pow(max(dot(normal, normalize(vViewPosition)), 0.0), 24.0) * 0.6;`);
  shader.fragmentShader = fs;
}

// ---------------------------------------------------------------- one creature: geometry, skeleton, material
let GEO = null, DEPTH = null, DIST = null;

// every creature has its own material (same program) so it can be lit by the room it stands in
function bodyMaterial() {
  const own = { uCRoom: { value: -1 }, uCSky: { value: 0 } };
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => patch(sh, false, own);
  m.customProgramCacheKey = () => 'creature';
  m.userData.own = own;
  return m;
}

function materials() {
  if (DEPTH) return;
  DEPTH = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  DEPTH.onBeforeCompile = (sh) => patch(sh, true);
  DEPTH.customProgramCacheKey = () => 'creaturedepth';
  DIST = new THREE.MeshDistanceMaterial();
  DIST.onBeforeCompile = (sh) => patch(sh, true);
  DIST.customProgramCacheKey = () => 'creaturedist';
}

export function makeCreature(tier) {
  if (!GEO) GEO = { hi: decode(CREATURE.hi), lo: decode(CREATURE.lo) };
  materials();
  const geo = tier === 'phone' ? GEO.lo : GEO.hi;
  const mesh = new THREE.SkinnedMesh(geo, bodyMaterial());
  const bones = [], by = {};
  for (const [name, parent, hx, hy, hz] of CREATURE.hi.bones) {
    const b = new THREE.Bone();
    b.name = name;
    b.userData.head = new THREE.Vector3(hx, hy, hz);
    bones.push(b); by[name] = b;
  }
  CREATURE.hi.bones.forEach(([name, parent], i) => {
    const b = bones[i];
    if (parent < 0) { b.position.copy(b.userData.head); mesh.add(b); }
    else { const p = bones[parent]; b.position.copy(b.userData.head).sub(p.userData.head); p.add(b); }
    b.userData.rest = b.position.clone();
  });
  mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones));
  mesh.customDepthMaterial = DEPTH;
  mesh.customDistanceMaterial = DIST;
  mesh.castShadow = true; mesh.receiveShadow = true;
  mesh.frustumCulled = true;
  mesh.userData.by = by;
  mesh.userData.lod = tier === 'phone' ? { hi: GEO.lo, lo: GEO.lo } : { hi: GEO.hi, lo: GEO.lo };
  return mesh;
}

// ---------------------------------------------------------------- posing
const E = new THREE.Euler();
function rot(b, x, y, z, order) { E.set(x, y, z, order || 'YXZ'); b.quaternion.setFromEuler(E); }

// a pose is a small set of numbers; poseBones turns it into joint rotations
export function newPose() {
  return { phase: 0, stride: 0, lean: 0.06, sway: 0, yaw: 0, roll: 0, pitch: 0, reach: 0, waltz: 0, t: 0, twitch: 0, curl: 0.25, breathe: 0, crouch: 0, grab: 0, shift: 0, hunch: 0 };
}

export function poseBones(mesh, p) {
  const B = mesh.userData.by;
  const s = Math.sin(p.phase), c = Math.cos(p.phase), st = p.stride, t = p.t;
  // hips: bob, roll and twist with the walk
  B.hips.position.copy(B.hips.userData.rest);
  B.hips.position.y -= Math.abs(c) * 0.035 * st + p.crouch * 0.12;
  // standing, it hangs its weight on one leg and then the other: the hip drops over the bent knee
  const still = 1 - Math.min(1, st), sh = p.shift * still;
  B.hips.position.x += sh * 0.035;
  rot(B.hips, 0, s * 0.09 * st, s * 0.035 * st + p.sway * 0.5 - sh * 0.07);
  // the spine stoops more when it hunts, breathes when it stands
  const br = Math.sin(t * 1.25) * 0.02 * (1 - Math.min(1, st));
  const lean = p.lean + p.reach * 0.22;
  const hu = p.hunch;
  rot(B.spine1, lean * 0.3 + br * 0.5, -s * 0.05 * st, p.sway * 0.4 + sh * 0.05);
  rot(B.spine2, lean * 0.45 + br + hu * 0.12, -s * 0.03 * st + hu * 0.06, p.sway * 0.3 + sh * 0.04);
  rot(B.chest, lean * 0.35 - br * 0.5 + hu * 0.2, hu * 0.05, -hu * 0.09);
  // the head: thrust forward off the stoop with the face tipped up and over to one side, listening; the jerk when it clicks
  rot(B.neck, p.pitch * 0.4 - lean * 0.2 + hu * 0.3 + p.reach * 0.1, p.yaw * 0.45, p.roll * 0.35 + hu * 0.12);
  // reaching for you it lifts its face to you over the stoop
  rot(B.head, p.pitch * 0.6 - lean * 0.45 - hu * 0.55 - p.reach * (1 - (p.grab || 0)) * 0.45, p.yaw * 0.55, p.roll * 0.65 + hu * 0.22);
  for (const side of [1, -1]) {
    const S = side > 0 ? 'L' : 'R';
    const ph = side > 0 ? 0 : Math.PI;
    const ls = Math.sin(p.phase + ph), lc = Math.cos(p.phase + ph);
    // legs: long slow strides, the knee lifting high on the swing
    const swing = -ls * 0.42 * st;
    const free = Math.max(0, side * sh);
    const knee = 0.12 * st + Math.max(0, lc) * 0.75 * st + p.crouch * 0.9 + free * 0.32;
    rot(B['thigh.' + S], swing - lean * 0.3 - p.crouch * 0.6 - free * 0.14, 0, side * (0.02 + hu * 0.03));
    rot(B['shin.' + S], knee, 0, 0);
    rot(B['foot.' + S], -(swing - lean * 0.3) * 0.6 - knee * 0.55 + Math.max(0, -lc) * 0.3 * st, 0, 0);
    // arms: hang heavy and swing a little; when it reaches they come up at you, fingers open
    const armSwing = ls * 0.2 * st;
    const idle = Math.sin(t * 0.7 + side) * 0.04 * (1 - st);
    const reach = p.reach;
    const wal = p.waltz;
    const g = p.grab || 0;
    const lerp = (a, b) => a + (b - a) * g;
    rot(B['clav.' + S], lerp(-reach * 0.25 - hu * 0.22, -0.35), 0, side * lerp(0.05 + reach * 0.1 + hu * (side > 0 ? 0.16 : 0.07), 0.25));
    rot(B['upper.' + S], lerp(armSwing + idle - reach * 0.95 - wal * 0.5 - lean * 0.3 - hu * 0.12, p.gu ?? -0.2), lerp(side * reach * 0.12, side * (p.gy ?? 0)),
      lerp(side * (0.06 + 0.05 * Math.sin(t * 0.6 + side) + wal * (side > 0 ? 0.6 : 0.2)), side * (p.gz ?? 0.9)));
    rot(B['fore.' + S], lerp(-0.12 - 0.15 * st - reach * 0.35 - wal * (side > 0 ? 0.9 : 1.4) - hu * (side > 0 ? 0.2 : 0.38), p.gf ?? -2.0), lerp(-side * hu * 0.35, -side * (p.gfy ?? 0.0)), 0);
    rot(B['hand.' + S], lerp(reach * 0.4 + Math.sin(t * 1.7 + side * 2) * 0.05, p.gh ?? -0.7), side * 0.1, lerp(side * -0.1 * reach, -side * 0.3));
    // the fingers never stop: each one curls on its own, jerking when it clicks
    for (let k = 0; k < 4; k++) {
      const own = 0.5 + 0.5 * Math.sin(t * (0.9 + k * 0.37) + k * 1.9 + side * 0.7);
      const burst = Math.pow(Math.max(0, Math.sin(t * 0.83 + side * 1.7 + k * 0.21)), 40) + Math.pow(Math.max(0, Math.sin(t * 2.3 + k * 1.3 + side)), 60) * 0.6;
      const cu = clamp(p.curl + own * 0.3 + p.twitch * 0.4 * Math.sin(k * 3.1 + t * 20.0) + burst * 0.7 - reach * 0.25, -0.2, 1.3);
      const spread = (k - 1.5) * (0.06 + reach * 0.12);
      // every joint its own: the first opens when it reaches, the middle and end ones stay hooked, each finger
      // bent a different amount and each joint twitching on its own time
      const j2 = 0.5 + 0.5 * Math.sin(t * (1.3 + k * 0.29) + k * 2.7 + side * 1.1);
      const j3 = 0.5 + 0.5 * Math.sin(t * (1.7 + k * 0.41) + k * 0.9 - side * 0.6);
      // a hooked claw when it has you: the first joints a little bent, the middle ones hard, the ends uneven, the
      // little finger curled tightest and the first finger nearly straight, pointing
      const own2 = [0.55, 0.85, 1.0, 1.2][k], own3 = [0.5, 0.95, 0.7, 1.1][k];
      const c1 = cu * 0.55 - reach * 0.2 * (1 - g) + g * (0.22 + 0.12 * k + 0.1 * j2);
      const c2 = 0.15 + cu * 0.55 + j2 * 0.25 + reach * (0.12 + 0.1 * k) * (1 - g) + g * (0.55 + 0.1 * j3) * own2;
      const c3 = 0.1 + cu * 0.35 + j3 * 0.3 + reach * 0.15 * ((k + 1) % 3) * (1 - g) + g * (0.35 + 0.2 * j2) * own3;
      rot(B['f' + k + '1.' + S], spread, 0, -side * c1);
      if (B['f' + k + '2.' + S]) rot(B['f' + k + '2.' + S], 0, 0, -side * c2);
      if (B['f' + k + '3.' + S]) rot(B['f' + k + '3.' + S], 0, 0, -side * c3);
    }
    rot(B['th1.' + S], 0, 0, -side * (0.2 + p.curl * 0.3));
    rot(B['th2.' + S], 0, 0, -side * (0.1 + p.curl * 0.4));
  }
}

// the room's window light reaches the body through the same code the walls use
export function placeLight(mesh, room) {
  const own = mesh.material.userData.own;
  own.uCRoom.value = room;
  own.uCSky.value = room >= 0 ? Math.min(1, skyAt(mesh.position.x, mesh.position.z, room)) : 0;
}

// ---------------------------------------------------------------- the hunter
export const HP = newPose();
let roll = 0, pitch = 0, yawH = 0;

export function buildHunterMesh(scene, tier) {
  const mesh = makeCreature(tier);
  mesh.name = 'hunter';
  scene.add(mesh);
  return mesh;
}

export function updateHunterMesh(mesh, visibleSet, camera) {
  mesh.position.set(H.x, 0, H.z);
  mesh.rotation.y = H.yaw + Math.PI;
  const room = roomAt(H.x, H.z);
  mesh.visible = visibleSet.has(room) && G.phase !== 'title';
  if (!mesh.visible) return;
  // the far creature uses the light mesh (cheaper in both shadow maps)
  const d = camera ? Math.hypot(camera.position.x - H.x, camera.position.z - H.z) : 0;
  const L = mesh.userData.lod;
  const want = d > 9 ? L.lo : L.hi;
  if (mesh.geometry !== want) mesh.geometry = want;
  placeLight(mesh, room);
  poseBones(mesh, HP);
}

// the body's motion runs with the simulation, every tick
export function animateHunter(dt) {
  const t = G.time;
  CU.uTime.value = t;
  HP.t = t;
  HP.phase = H.phase;
  CU.uPhase.value = H.phase;
  const stride = clamp(H.vel / 1.3, 0, 1.5);
  HP.stride += (stride - HP.stride) * Math.min(1, dt * 8);
  CU.uStride.value = HP.stride;
  const leanTo = H.state === 'caught' ? 0.45 : H.rush && H.vel > 0.5 ? 0.4 : 0.34 + 0.04 * stride;
  HP.hunch += ((H.state === 'caught' ? 0.4 : 1.0) - HP.hunch) * Math.min(1, dt * 2);
  HP.shift = Math.sin(t * 0.41) * 0.85 + Math.sin(t * 0.17 + 1.3) * 0.25;
  HP.crouch = H.state === "found" || H.state === "caught" ? 0.04 : 0.1;
  HP.lean += (leanTo - HP.lean) * Math.min(1, dt * (H.state === 'caught' ? 2.5 : 4));
  const listening = H.state === 'still' || H.state === 'search' || H.state === 'turn';
  let wantYaw = clamp(angDiff(H.yaw, H.headTarget || H.yaw), -1.0, 1.0);
  // the head ticks over in small jerks now and then, as if something in the neck catches
  const tick = Math.sign(Math.sin(t * 0.53)) * Math.pow(Math.max(0, Math.sin(t * 3.7) * Math.sin(t * 0.91)), 8) * 0.25;
  let wantRoll = (listening ? 0.35 * Math.sin(t * 0.37) + 0.2 * Math.sin(t * 1.1) : 0.08 * Math.sin(t * 2.0)) + tick;
  // blind: it lifts its face to listen
  let wantPitch = listening ? -0.25 + 0.12 * Math.sin(t * 0.5) : -0.05;
  if (H.state === 'found' || H.state === 'caught') {
    wantYaw = clamp(angDiff(H.yaw, Math.atan2(-(P.camX - H.x), -(P.camZ - H.z))), -1.0, 1.0);
    // bent down to you, the face tips up to yours
    wantRoll = H.state === 'caught' ? 0.32 : 0.42; wantPitch = H.state === 'caught' ? -0.35 : -0.5;
  }
  if (H.state === 'waltz') { wantRoll = 0.4 * Math.sin(t * 1.4); wantPitch = 0.2; }
  const jerk = H.twitch > 0.6 ? 1 : Math.min(1, dt * 3);
  yawH += (wantYaw - yawH) * jerk;
  roll += (wantRoll + (H.twitch > 0.6 ? 0.5 * Math.sign(Math.sin(t * 13.0)) : 0) - roll) * jerk;
  pitch += (wantPitch - pitch) * Math.min(1, dt * 3);
  HP.yaw = yawH; HP.roll = roll; HP.pitch = pitch;
  HP.twitch = H.twitch;
  // it reaches when it has seen you, and (in the film's last shot) when it walks into the torch close enough to touch
  const near = H.reachNear && Math.hypot(P.x - H.x, P.z - H.z) < H.reachNear;
  const reach = H.state === 'found' || H.state === 'caught' || near ? 1 : 0;
  HP.reach += (reach - HP.reach) * Math.min(1, dt * (reach ? 6 : 2));
  // when it has you the arms open wide round your head and the face comes down to yours
  HP.grab += ((H.state === 'caught' ? 1 : 0) - HP.grab) * Math.min(1, dt * 5);
  HP.waltz += ((H.state === 'waltz' ? 1 : 0) - HP.waltz) * Math.min(1, dt * 2);
  HP.sway = H.state === 'waltz' ? 0.12 * Math.sin(t * 1.4) : 0.025 * Math.sin(t * 0.6) * (1 - Math.min(1, stride));
  HP.curl = listening ? 0.35 : 0.2;
}
