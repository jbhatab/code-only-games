// The rally hatchback: body and wheels modelled and baked in Blender
// (blender/car.py), livery, shut lines, windows, the cabin behind the glass,
// lamps, dirt and snow drawn here. Origin is the centre of mass; +z is forward.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CAR_MESHES, CAR_DATA } from './gen/car.js';
import { atmo, patchMaterial } from './atmo.js';
import { canvasTexture } from './textures.js';
import { clamp, smoothstep } from './util.js';

const ZF = 2.06, ZR = -2.02;
const AXF = 1.27, AXR = -1.22;
const WHEEL_Y = -0.17; // wheel centre at rest, body coords
const ARCH_R = 0.43;

// ---- meshes modelled and baked in Blender (blender/car.py) -----------------------------------
// body_hi for your car, body_lo for the rivals, body_shadow for the shadow pass,
// wheel_hi and wheel_lo. Each vertex carries a material id, baked occlusion and curvature.
const carGeo = {};
async function inflate(b64) {
  const s = atob(b64);
  const bin = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bin[i] = s.charCodeAt(i);
  const stream = new Blob([bin]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
export async function loadCarMeshes() {
  const m = await inflate(CAR_DATA);
  let off = 0;
  const take = (bytes) => { const b = m.slice(off, off + bytes); off += bytes; return b.buffer; };
  for (const meta of CAR_MESHES) {
    const nv = meta.verts, nt = meta.tris;
    const q = new Uint16Array(take(nv * 6));
    const n8 = new Int8Array(take(nv * 3));
    const c8 = new Uint8Array(take(nv * 3));
    const ex = new Uint8Array(take(nv * 3));
    const idx = meta.idx32 ? new Uint32Array(take(nt * 12)) : new Uint16Array(take(nt * 6));
    const pos = new Float32Array(nv * 3), col = new Float32Array(nv * 3);
    const mat = new Uint8Array(nv), surf = new Uint8Array(nv * 2);
    for (let i = 0; i < nv; i++) {
      for (let k = 0; k < 3; k++) {
        pos[i * 3 + k] = meta.lo[k] + (q[i * 3 + k] / 65535) * meta.span[k];
        col[i * 3 + k] = Math.pow(c8[i * 3 + k] / 255, 2.2);
      }
      mat[i] = ex[i * 3]; surf[i * 2] = ex[i * 3 + 1]; surf[i * 2 + 1] = ex[i * 3 + 2];
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(n8, 3, true));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aMat', new THREE.BufferAttribute(mat, 1));
    g.setAttribute('aSurf', new THREE.BufferAttribute(surf, 2, true));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    carGeo[meta.name] = g;
  }
}

// Wheel geometry, axis along x, the face outward at +x. Each InstancedMesh gets its own copy
// so it can carry its own per wheel spin (the caliper undoes it and stays put).
export function buildWheelGeo(hi, instances) {
  const g = (hi ? carGeo.wheel_hi : carGeo.wheel_lo).clone();
  if (instances) g.setAttribute('aSpin', new THREE.InstancedBufferAttribute(new Float32Array(instances), 1));
  return g;
}

const LIVERIES = [
  { base: '#1b3263', accent: '#ff6a1f', stripe: '#f1ede3', trim: '#0e1424', lower: '#111216', num: 7 },
  { base: '#c8cbd1', accent: '#d42a2a', stripe: '#1a1c22', trim: '#1a1c22', lower: '#15171c', num: 3 },
  { base: '#b3121f', accent: '#f4f1ea', stripe: '#111216', trim: '#111216', lower: '#121318', num: 11 },
  { base: '#1f6b4a', accent: '#e9e3d0', stripe: '#d6a21a', trim: '#e9e3d0', lower: '#14161a', num: 24 },
  { base: '#f2b21a', accent: '#121316', stripe: '#121316', trim: '#e44b18', lower: '#121316', num: 5 },
  { base: '#5b2d82', accent: '#2fd0c4', stripe: '#f0f0f0', trim: '#2fd0c4', lower: '#15141a', num: 9 },
];
export function liveryCount() { return LIVERIES.length; }


// Builds one car: the body mesh is shared, the livery lives in the material.
export function buildCarGeometry(liv, hi) {
  const Lraw = LIVERIES[liv % LIVERIES.length];
  return { body: hi ? carGeo.body_hi : carGeo.body_lo, shadow: carGeo.body_shadow, num: Lraw.num, liv: Lraw };
}

// Baked occlusion from the vertices: all of the sky light, a little of the direct light.
const AO_FRAGMENT = `{
  float ao = vSurf.x;
  reflectedLight.indirectDiffuse *= ao;
  // reflections dim only in real cavities: an open panel near the ground still mirrors the ground
  reflectedLight.indirectSpecular *= clamp(ao * 1.5 - 0.15, 0.0, 1.0);
  reflectedLight.directDiffuse *= mix(1.0, ao, 0.3);
  reflectedLight.directSpecular *= mix(1.0, ao, 0.3);
}`;

// ---- materials -----------------------------------------------------------------------
// One clear coat body material per car. The livery and the windows are drawn
// in the shader from the body's own coordinates, so their edges stay crisp.
export function makeBodyMaterial(envTex, liv, carEnv) {
  const L = LIVERIES[(liv || 0) % LIVERIES.length];
  const mat = new THREE.MeshPhysicalMaterial({
    vertexColors: true, metalness: 0.2, roughness: 0.3, clearcoat: 1.0, clearcoatRoughness: 0.015,
    envMap: envTex, envMapIntensity: 1.0,
    side: THREE.DoubleSide,
  });
  const col = (h) => ({ value: new THREE.Color(h) });
  const u = {
    uHead: { value: 0 }, uBrake: { value: 0 }, uPod: { value: 0 },
    uDirt: { value: new THREE.Vector4(0.5, 0.4, 0.3, 0) },
    uSnowCar: { value: 0 }, uMud: { value: 0 },
    uCarEnv: { value: carEnv }, uCarEnvOn: { value: carEnv ? 1 : 0 },
    uLivBase: col(L.base), uLivAccent: col(L.accent), uLivStripe: col(L.stripe), uLivTrim: col(L.trim), uLivLower: col(L.lower),
  };
  mat.userData.u = u;
  patchMaterial(mat, (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aMat;\nattribute vec2 aSurf;\nvarying vec2 vSurf;\nvarying float vMat;\nvarying vec3 vLocal;\nvarying vec3 vLocalN;\nvarying vec3 vViewL;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurf = aSurf;\nvMat = aMat;\nvLocal = position;\nvLocalN = normal;\nvViewL = position - (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying float vMat;
varying vec2 vSurf;
varying vec3 vLocal;
varying vec3 vLocalN;
varying vec3 vViewL;
uniform float uHead, uBrake, uPod, uSnowCar, uWet, uHeadOn, uMud;
uniform vec4 uDirt;
uniform vec3 uLivBase, uLivAccent, uLivStripe, uLivTrim, uLivLower;
uniform samplerCube uCarEnv;
uniform float uCarEnvOn;
uniform sampler2D uNoise;
float matRough = 0.3;
float matCoat = 1.0;
float glassG = 0.0; // this pixel is window glass
float matMetal = 0.2;
vec3 matGlow = vec3(0.0);
// soft max for rounded window corners
float smax4(float a, float b, float c, float d, float k) {
  return k * log(exp(a / k) + exp(b / k) + exp(c / k) + exp(d / k));
}
vec3 livery(vec3 p, vec3 n) {
  vec3 c = uLivBase;
  float ax = abs(p.x);
  float side = smoothstep(0.62, 0.72, ax) * (1.0 - smoothstep(0.6, 0.9, n.y));
  float aa = fwidth(p.y) * 1.5 + 0.001;
  // a flash rising from the front bumper to the rear quarter
  float ln = p.y - (-0.06 + (p.z + 2.1) * 0.075) + 0.02 * sin(p.z * 2.2);
  float band = smoothstep(-0.1 - aa, -0.1 + aa, ln) * (1.0 - smoothstep(0.04 - aa, 0.04 + aa, ln));
  c = mix(c, uLivAccent, band * side);
  float pin = smoothstep(0.06 - aa, 0.06 + aa, ln) * (1.0 - smoothstep(0.09 - aa, 0.09 + aa, ln));
  c = mix(c, uLivTrim, pin * side);
  // twin stripes over bonnet, roof and hatch
  float aw = fwidth(p.x) * 1.5 + 0.001;
  float st = (1.0 - smoothstep(0.065 - aw, 0.065 + aw, abs(ax - 0.17))) * smoothstep(0.35, 0.6, n.y);
  c = mix(c, uLivStripe, st);
  // dark sills
  c = mix(c, uLivLower, 1.0 - smoothstep(-0.19 - aa, -0.19 + aa, p.y));
  return c;
}
// Shut lines between the panels: doors, bonnet, tailgate, handles and the fuel filler.
float line1(float v, float c, float w, float aa) { return 1.0 - smoothstep(w - aa, w + aa, abs(v - c)); }
float panelGap(vec3 p, vec3 n) {
  float g = 0.0, w = 0.0032;
  float az = fwidth(p.z) * 0.7 + 0.0004, ay = fwidth(p.y) * 0.7 + 0.0004, ax = fwidth(p.x) * 0.7 + 0.0004;
  float ax2 = abs(p.x);
  if (abs(n.x) > 0.4) {
    float inDoor = step(-0.2, p.y) * step(p.y, 0.47);
    // front door: from the A pillar back to the B pillar; rear door to the arch
    g = max(g, line1(p.z, 0.84 - (p.y - 0.1) * 0.12, w, az) * inDoor);
    g = max(g, line1(p.z, -0.36, w, az) * inDoor);
    float rr = length(vec2(p.z - ${AXR.toFixed(2)}, p.y - ${WHEEL_Y.toFixed(2)}));
    g = max(g, line1(p.z, -0.98 + (p.y - 0.1) * 0.25, w, az) * inDoor * step(0.0, p.y));
    g = max(g, line1(rr, 0.56, w, max(az, ay)) * step(p.y, 0.0) * step(p.z, -0.6) * step(-0.98, p.z));
    g = max(g, line1(p.y, -0.19, w, ay) * step(-0.98, p.z) * step(p.z, 0.84));
    // handles
    float hz = min(abs(p.z - 0.22), abs(p.z + 0.62));
    g = max(g, (1.0 - smoothstep(0.06 - az, 0.06 + az, hz)) * line1(p.y, 0.33, 0.012, ay) * 0.8);
    // fuel filler on the right rear quarter
    if (p.x < 0.0) g = max(g, line1(length(vec2(p.z + 1.42, p.y - 0.3)), 0.055, w, max(az, ay)));
  }
  if (n.y > 0.25) {
    // bonnet shut lines: across the cowl and back along each wing
    g = max(g, line1(p.z, 0.95, w, az) * step(ax2, 0.68));
    g = max(g, line1(ax2, 0.68, w, ax) * step(0.95, p.z) * step(p.z, ${(ZF - 0.08).toFixed(2)}));
  }
  if (n.z < -0.25) {
    // the tailgate opening
    g = max(g, line1(ax2, 0.6, w, ax) * step(-0.12, p.y));
    g = max(g, line1(p.y, -0.12, w, ay) * step(ax2, 0.6));
  }
  return g;
}
// What you see through the glass, traced in the car's own space: the cabin shell, a dashboard,
// bucket seats, a roll cage, the wheel, and two crew in helmets. A handful of planes and spheres.
float hitEllipsoid(vec3 o, vec3 d, vec3 c, vec3 r, out vec3 nrm) {
  vec3 oc = (o - c) / r, dd = d / r;
  float a = dot(dd, dd), b = dot(oc, dd), k = dot(oc, oc) - 1.0;
  float h = b * b - a * k;
  if (h < 0.0) return 1e5;
  float t = (-b - sqrt(h)) / a;
  nrm = normalize((oc + dd * t) / r);
  return t > 0.0 ? t : 1e5;
}
vec3 cabin(vec3 o, vec3 d) {
  vec3 bmin = vec3(-0.74, -0.14, -1.72), bmax = vec3(0.74, 0.87, 0.92);
  vec3 tb = (mix(bmin, bmax, step(0.0, d)) - o) / d;
  float t = min(min(tb.x, tb.y), tb.z);
  vec3 h = o + d * t;
  vec3 c = t == tb.y ? (d.y < 0.0 ? vec3(0.03) : vec3(0.1, 0.1, 0.095)) : vec3(0.045);
  float lit = 0.35 + 0.65 * smoothstep(-0.1, 0.9, h.y);
  // dashboard
  float tq = (0.4 - o.y) / d.y;
  if (tq > 0.0 && tq < t) { vec3 q = o + d * tq; if (q.z > 0.5) { t = tq; c = vec3(0.022); lit = 0.6; } }
  // seat backs and headrests, with a coloured centre panel
  tq = (-0.32 - o.z) / d.z;
  if (tq > 0.0 && tq < t) {
    vec3 q = o + d * tq;
    float sx = abs(abs(q.x) - 0.36);
    if ((sx < 0.21 && q.y > -0.05 && q.y < 0.56) || (sx < 0.11 && q.y > 0.56 && q.y < 0.76)) {
      t = tq; c = mix(vec3(0.03), vec3(0.05, 0.05, 0.055), step(sx, 0.06) * step(q.y, 0.5)); lit = 0.4 + 0.6 * smoothstep(0.0, 0.7, q.y);
    }
  }
  // roll cage: the main hoop behind the seats and bars along the doors
  tq = (-0.6 - o.z) / d.z;
  if (tq > 0.0 && tq < t) {
    vec3 q = o + d * tq;
    if ((abs(abs(q.x) - 0.64) < 0.025 && q.y < 0.83) || (abs(q.y - 0.81) < 0.025 && abs(q.x) < 0.66)) { t = tq; c = vec3(0.32); lit = 0.8; }
  }
  for (int i = 0; i < 2; i++) {
    float sx = i == 0 ? 0.62 : -0.62;
    tq = (sx - o.x) / d.x;
    if (tq > 0.0 && tq < t) { vec3 q = o + d * tq; if (abs(q.y - 0.36 + q.z * 0.05) < 0.022 && q.z > -1.3 && q.z < 0.7) { t = tq; c = vec3(0.32); lit = 0.8; } }
  }
  // steering wheel on the left, where a rally driver sits
  tq = (0.4 - o.z) / d.z;
  if (tq > 0.0 && tq < t) { vec3 q = o + d * tq; if (abs(length(vec2(q.x - 0.36, q.y - 0.44)) - 0.16) < 0.02) { t = tq; c = vec3(0.02); lit = 0.7; } }
  // the crew: shoulders in race suits, helmets with a stripe
  vec3 nrm;
  for (int i = 0; i < 2; i++) {
    float sx = i == 0 ? 0.36 : -0.36;
    float te = hitEllipsoid(o, d, vec3(sx, 0.36, -0.12), vec3(0.22, 0.2, 0.14), nrm);
    if (te < t) { t = te; c = i == 0 ? uLivBase * 0.35 + 0.02 : vec3(0.05); lit = 0.45 + 0.55 * max(nrm.y, 0.0); }
    te = hitEllipsoid(o, d, vec3(sx, 0.64, -0.08), vec3(0.12, 0.13, 0.14), nrm);
    if (te < t) {
      t = te; vec3 hp = o + d * te;
      c = mix(vec3(0.3), uLivAccent * 0.5, step(abs(hp.x - sx), 0.02) * step(0.0, nrm.y));
      // a smoked visor on the front of the helmet
      float vis = smoothstep(0.45, 0.65, nrm.z) * (1.0 - smoothstep(0.2, 0.4, abs(nrm.y + 0.05)));
      c = mix(c, vec3(0.01), vis);
      // light falls in from the roof glass and the windscreen
      lit = 0.12 + 0.88 * clamp(dot(nrm, vec3(0.25, 0.85, 0.46)), 0.0, 1.0);
    }
  }
  return c * lit;
}
// distance to the edge of the nearest window, negative inside (the outlines blender/car.py cuts)
float windowDist(vec3 p, vec3 n) {
  float k = 0.035;
  float d = 1.0;
  float ax = abs(p.x);
  // side windows: from the A pillar back to the C pillar, B pillar between
  if (abs(n.x) > 0.45) {
    float h = clamp((p.y - 0.45) / 0.5, 0.0, 1.0);
    float zf = 0.80 - h * 0.62;
    float zb = -1.34 + h * 0.5;
    float d1 = smax4(p.z - zf, zb - p.z, 0.52 - p.y, p.y - 0.85, k);
    float bp = abs(p.z + 0.36) - 0.05;
    d = max(d1, -bp);
  }
  // windscreen
  if (n.z > 0.25 && p.z > 0.1) {
    float w = 0.62 - (p.y - 0.5) * 0.22;
    d = min(d, smax4(ax - w, 0.53 - p.y, p.y - 0.865, -1.0, k));
  }
  // rear glass
  if (n.z < -0.2 && p.z < -1.1) {
    float w = 0.57 - (p.y - 0.5) * 0.2;
    d = min(d, smax4(ax - w, 0.58 - p.y, p.y - 0.85, -1.0, k));
  }
  return d;
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  float m = vMat;
  vec3 p = vLocal;
  vec3 nn = normalize(vLocalN);
  vec3 vc = diffuseColor.rgb; // the part's own colour, from Blender
  float dirtOK = 1.0, snowOK = 1.0, glassMask = 0.0;
  if (m < 0.5 || (m > 5.5 && m < 6.5) || (m > 10.5 && m < 11.5)) {
    diffuseColor.rgb = livery(p, nn);
    matRough = 0.32; matCoat = 1.0; matMetal = 0.45;
    if (m < 0.5) {
      float gap = panelGap(p, nn);
      diffuseColor.rgb *= 1.0 - 0.8 * gap;
      matCoat *= 1.0 - gap; matRough = mix(matRough, 0.7, gap);
    }
    if (m > 5.5 && m < 6.5 && abs(nn.x) > 0.4) {
      // the B pillar between the side windows is satin black trim
      float aa = fwidth(p.z) + 0.001;
      float bp = (1.0 - smoothstep(0.06 - aa, 0.06 + aa, abs(p.z + 0.36))) * step(0.47, p.y);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012), bp);
      matRough = mix(matRough, 0.45, bp); matMetal = mix(matMetal, 0.0, bp); matCoat = mix(matCoat, 0.3, bp);
    }
  } else if (m < 1.5) { matRough = 0.55; matCoat = 0.0; matMetal = 0.05; }
  else if (m < 2.5) { matRough = 0.85; matCoat = 0.0; matMetal = 0.0; }
  else if (m < 5.5) {
    matRough = 0.2; matCoat = 1.0; matMetal = 0.0; dirtOK = 0.0;
    float on = m < 3.5 ? 0.3 + uHead * 9.0 : m < 4.5 ? 0.12 + uHead * 1.0 + uBrake * 2.4 : 0.15 + uPod * 10.0;
    float pat = 1.0;
    if (m > 3.5 && m < 4.5) {
      // LED bars behind the red lens
      float bars = smoothstep(0.25, 0.45, abs(fract((p.y - 0.22) * 50.0) - 0.5));
      pat = 0.4 + 0.8 * bars;
    }
    matGlow = diffuseColor.rgb * on * pat;
    diffuseColor.rgb *= 0.3;
  } else if (m < 7.5) {
    // chrome: reflector bowls, mirror glass, rims; the headlamp bowls light up with the lamps
    matMetal = 1.0; matRough = 0.07; matCoat = 0.0; dirtOK = 0.3;
    float hl = step(1.95, p.z) * (1.0 - step(0.07, abs(p.y - 0.148)));
    matGlow = vc * uHead * 2.2 * hl;
  } else if (m < 8.5) { matMetal = 1.0; matRough = 0.32; matCoat = 0.0; }
  else if (m < 9.5) {
    // a diamond mesh grille: thin dark wires over a black hole, averaged out where a cell is under a pixel
    vec2 g = vec2(p.x + p.y, p.x - p.y) * 70.0;
    vec2 dl = abs(fract(g + 0.5) - 0.5);
    vec2 fw = fwidth(g);
    float wire = 1.0 - smoothstep(0.08, 0.08 + max(fw.x, fw.y), min(dl.x, dl.y));
    float far = smoothstep(0.25, 0.6, max(fw.x, fw.y));
    wire = mix(wire, 0.3, far);
    diffuseColor.rgb = mix(vec3(0.002), vec3(0.05), wire);
    matMetal = 0.7 * wire; matRough = 0.35; matCoat = 0.0; snowOK = 0.0;
  } else if (m < 10.5) { diffuseColor.rgb = uLivAccent * 0.85; matRough = 0.6; matCoat = 0.0; matMetal = 0.0; }
  else if (m > 12.5) {
    // glass set into the frame: tinted, the cabin and crew seen through it, a black frit band round its edge
    float wd = windowDist(p, nn);
    float frit = smoothstep(-0.034, -0.022, wd);
    // the cabin sees the sky only through its windows: it sits in the roof's shade
    vec3 inside = mix(vec3(0.006, 0.008, 0.011), cabin(p, normalize(vViewL)) * 0.4, 0.85);
    diffuseColor.rgb = mix(inside, vec3(0.006), frit);
    matRough = 0.03; matCoat = 1.0; matMetal = 0.0;
    glassMask = 1.0; glassG = 1.0;
  }
  else { matMetal = 0.85; matRough = 0.25; matCoat = 0.0; dirtOK = 0.2; }
  // ---- where you have been: dust, mud or packed snow, and the paint chipped by stones ----
  vec2 dpp = abs(nn.y) > 0.6 ? p.xz : (abs(nn.x) > abs(nn.z) ? p.zy : p.xy);
  float n = texture2D(uNoise, dpp * 0.9 + 0.13).g;
  float n2 = texture2D(uNoise, dpp * 2.7).b;
  float nf = texture2D(uNoise, dpp * 7.0 + 0.37).r;
  float D = uDirt.w;
  // caked low on the body
  float low = 1.0 - smoothstep(-0.3, 0.1 + D * 0.45, p.y + (n - 0.5) * 0.3);
  // thrown up behind each wheel in a fan, streaked toward the back
  float spray = 0.0;
  for (int i = 0; i < 2; i++) {
    float ax = i == 0 ? ${AXF.toFixed(2)} : ${AXR.toFixed(2)};
    float dz = ax - p.z;
    float fan = smoothstep(0.2, 0.45, dz) * (1.0 - smoothstep(0.6 + D * 0.5, 1.3 + D * 0.5, dz));
    float up = 1.0 - smoothstep(0.0, 0.22 + 0.3 * D, p.y - ${WHEEL_Y.toFixed(2)} - 0.05 - dz * 0.12);
    spray = max(spray, fan * up);
  }
  float streak = texture2D(uNoise, vec2(p.z * 0.5, p.y * 8.0) + 0.21).g;
  spray *= 0.5 + streak;
  // the tail collects dust in the car's wake: tailgate, rear glass, rear bumper
  float tail = smoothstep(-0.3, -0.75, nn.z) * smoothstep(-1.55, -1.95, p.z);
  float tops = smoothstep(0.6, 0.9, nn.y) * 0.22;
  float dirt = D * (low * 1.2 + spray * 1.1 + tail * (0.8 + 0.4 * n) + tops * n);
  // crevices hold more, the sharp edges are wiped cleaner by the air
  dirt *= mix(1.2, 0.7, smoothstep(0.45, 0.75, vSurf.y));
  // a clear edge to each zone: the paint between them stays clean and keeps its gloss
  dirt = clamp((dirt - 0.07) * 1.3, 0.0, 0.95) * mix(dirtOK, tail * 0.85, glassMask);
  // wet mud flicks off the tyres in spots
  float spots = smoothstep(0.66, 0.72, nf) * clamp(low + spray, 0.0, 1.0) * uMud * min(D * 2.0, 1.0);
  dirt = max(dirt, spots * dirtOK);
  // dry dust is paler and greyer than the ground it came from (it would read pink under a red light)
  vec3 dc = uDirt.rgb * (0.8 + 0.35 * n2);
  dc = mix(vec3(dot(dc, vec3(0.3, 0.59, 0.11))), dc, 0.7);
  dc = mix(dc, dc * 0.5, uMud);
  diffuseColor.rgb = mix(diffuseColor.rgb, dc, dirt);
  matRough = mix(matRough, mix(0.95, 0.42, uMud), dirt);
  // a film of dust dulls the coat; only a caked layer kills it
  matCoat *= 1.0 - 0.9 * smoothstep(0.45, 0.9, dirt);
  matMetal *= 1.0 - dirt;
  // stone chips in the paint: along the sharp edges and low on the nose
  if (m < 0.5 || (m > 10.5 && m < 11.5)) {
    float edge = smoothstep(0.6, 0.8, vSurf.y);
    float front = smoothstep(1.3, 1.95, p.z) * (1.0 - smoothstep(0.05, 0.3, p.y));
    float cn = texture2D(uNoise, dpp * 23.0 + 0.71).r;
    float chip = smoothstep(0.8, 0.84, cn) * clamp(edge + front, 0.0, 1.0);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.36, 0.36, 0.35), chip);
    matCoat *= 1.0 - chip; matRough = mix(matRough, 0.65, chip); matMetal = mix(matMetal, 0.0, chip);
  }
  // snow falls on the flat tops and packs into the arches, along the sills and behind the wheels
  float archS = 0.0;
  for (int i = 0; i < 2; i++) {
    float ax = i == 0 ? ${AXF.toFixed(2)} : ${AXR.toFixed(2)};
    float rr = length(vec2(p.z - ax, p.y - ${WHEEL_Y.toFixed(2)}));
    archS = max(archS, (1.0 - smoothstep(0.42, 0.56, rr)) * step(0.45, abs(p.x)) * step(${WHEEL_Y.toFixed(2)}, p.y));
  }
  float packed = uSnowCar * clamp(archS * (0.7 + 0.8 * n) + (low * 0.8 + spray * 0.9) * smoothstep(0.35, 0.6, n2 + 0.25), 0.0, 1.0);
  float snow = uSnowCar * smoothstep(0.55, 0.9, nn.y) * smoothstep(0.35, 0.65, n + 0.2) * snowOK;
  snow = max(snow, packed * step(m, 1.5) + packed * step(7.5, m) * step(m, 11.5) * (1.0 - glassMask));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.9, 0.96), snow);
  matRough = mix(matRough, 0.7, snow);
  matCoat *= 1.0 - snow;
  // rain beads keep it glossy
  matRough = mix(matRough, matRough * 0.6, uWet);
}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = matRough;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = matMetal;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
if (matCoat > 0.5 && matMetal > 0.3) {
  // metallic flakes under the clear coat: they glint up close and blend into a soft sheen further away
  vec3 fp = vLocal * 420.0;
  vec3 cell = floor(fp);
  vec3 h = fract(sin(vec3(dot(cell, vec3(127.1, 311.7, 74.7)), dot(cell, vec3(269.5, 183.3, 246.1)), dot(cell, vec3(113.5, 271.9, 124.6)))) * 43758.5453) * 2.0 - 1.0;
  float fw = length(fwidth(fp));
  float vis = 1.0 - smoothstep(0.6, 2.5, fw);
  normal = normalize(normal + h * 0.32 * vis);
  roughnessFactor = mix(roughnessFactor + 0.08, roughnessFactor, vis);
  // the colour deepens toward the edges, as metallic paint does
  float ndv = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
  diffuseColor.rgb *= mix(0.62, 1.12, ndv);
}`)
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.clearcoat *= matCoat;\nmaterial.clearcoatF0 = vec3(0.05);')
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
#if defined( RE_IndirectSpecular )
if (uCarEnvOn > 0.5) {
  // the live cube from the car: a sharp mirror in the clear coat and the glass, softer in the base coat
  vec3 rB = inverseTransformDirection(reflect(-geometryViewDir, geometryNormal), viewMatrix);
  vec3 dyn = textureLod(uCarEnv, rB, material.roughness * 9.0).rgb;
  radiance = mix(radiance, dyn, 1.0 - smoothstep(0.12, 0.5, material.roughness));
  #ifdef USE_CLEARCOAT
  vec3 rC = inverseTransformDirection(reflect(-geometryViewDir, geometryClearcoatNormal), viewMatrix);
  clearcoatRadiance = textureLod(uCarEnv, rC, material.clearcoatRoughness * 9.0).rgb;
  // toward grazing the lacquer mirrors the sky and the land as brightly as a photo of a polished car shows
  float gz = 1.0 - clamp(dot(geometryClearcoatNormal, geometryViewDir), 0.0, 1.0);
  // (lifting the middle angles only: at the very edge Fresnel is near a mirror already, and more turns it white)
  clearcoatRadiance *= 1.0 + 2.0 * gz * gz * (1.0 - smoothstep(0.75, 0.95, gz));
  // a window looking down sees the car's own door and the shadow under it, which the cube (drawn without
  // this car) does not hold: it would mirror lamp light off the ground as a glow inside the cabin
  clearcoatRadiance *= 1.0 - glassG * 0.8 * (1.0 - smoothstep(-0.3, 0.12, rC.y));
  #endif
}
#endif`)
      .replace('#include <aomap_fragment>', AO_FRAGMENT)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
totalEmissiveRadiance += matGlow;
// at night a cool moonlit rim keeps the body's outline readable
{
  float rimF = pow(1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0), 3.0);
  totalEmissiveRadiance += rimF * uHeadOn * vec3(0.02, 0.025, 0.045);
}`)
      .replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.a = 0.0; // cars move with the camera: no motion blur');
  });
  return mat;
}

// Wheels: a knobbly tyre, gold spokes, a polished lip, the disc and a caliper that stays put.
export function makeWheelMaterial(envTex) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.35, side: THREE.DoubleSide, envMap: envTex });
  const u = { uDust: { value: new THREE.Vector4(0.6, 0.5, 0.4, 0) } };
  mat.userData.u = u;
  patchMaterial(mat, (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aMat;\nattribute vec2 aSurf;\nattribute float aSpin;\nvarying float vMat;\nvarying vec2 vSurf;\nvarying vec3 vWP;')
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
// the caliper does not turn with the wheel: undo this wheel's spin about its axle
float cs = aMat > 10.5 && aMat < 11.5 ? 1.0 : 0.0;
mat2 unspin = mat2(cos(-aSpin * cs), sin(-aSpin * cs), -sin(-aSpin * cs), cos(-aSpin * cs));
objectNormal.yz = unspin * objectNormal.yz;`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.yz = unspin * transformed.yz;\nvMat = aMat;\nvSurf = aSurf;\nvWP = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vMat;\nvarying vec2 vSurf;\nvarying vec3 vWP;\nuniform vec4 uDust;\nfloat wRough = 0.5, wMetal = 0.0;')
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  float m = vMat;
  if (m < 2.5) { wRough = 0.88; wMetal = 0.0;
    float r = length(vWP.yz), ax = abs(vWP.x);
    float th = atan(vWP.y, vWP.z);
    vec3 rub = diffuseColor.rgb;
    // the tread: worn knob tops are a lighter, scuffed grey; on the plain far tyre a block pattern stands in
    float crown = smoothstep(0.29, 0.305, r) * (1.0 - smoothstep(0.122, 0.126, ax));
    float top = smoothstep(0.3205, 0.3225, r);
    float plain = (1.0 - smoothstep(0.0015, 0.003, abs(r - 0.32))) * (1.0 - top);
    vec2 tq = vec2(th / 6.2832 * 30.0, vWP.x / 0.048 + 2.0);
    tq.x += step(0.5, fract(tq.y * 0.5)) * 0.5;
    vec2 tf = abs(fract(tq) - 0.5);
    float blk = (1.0 - smoothstep(0.3, 0.38, tf.x)) * (1.0 - smoothstep(0.32, 0.4, tf.y));
    blk = mix(blk, 0.55, smoothstep(0.15, 0.4, length(fwidth(tq))));
    float wear = max(top, plain * blk);
    rub = mix(rub, vec3(0.075, 0.072, 0.07), wear * crown);
    rub = mix(rub, rub * 0.45, plain * (1.0 - blk) * crown);
    // a lighter scrubbed band where the shoulder meets the road in corners
    rub = mix(rub, vec3(0.06, 0.058, 0.056), crown * smoothstep(0.08, 0.105, ax) * (1.0 - smoothstep(0.112, 0.12, ax)) * 0.7);
    // raised lettering on the sidewall: two names round each side, catching the light
    float side = smoothstep(0.105, 0.11, ax) * (1.0 - crown);
    float lr = (r - 0.262) / 0.02;
    float aw = th / 6.2832 * 72.0;
    float word = mod(floor(aw), 36.0);
    float inWord = step(1.0, word) * step(word, 9.0) * step(0.0, lr) * step(lr, 1.0);
    vec2 lc = vec2(fract(aw) * 4.0, lr * 5.0);
    float li = floor(aw) + floor(aw / 36.0) * 7.0;
    float bits = fract(sin(li * 12.9898 + 4.1) * 43758.5453) * 32768.0;
    float bi = min(floor(lc.x), 2.0) + 3.0 * clamp(floor(lc.y), 0.0, 4.0);
    float bit = mod(floor(bits / exp2(bi)), 2.0);
    float glyph = step(lc.x, 3.0) * bit;
    glyph = mix(glyph, 0.35, smoothstep(0.3, 0.8, length(fwidth(lc))));
    rub = mix(rub, vec3(0.32, 0.32, 0.31), glyph * inWord * side);
    wRough = mix(0.88, 0.62, side * (1.0 - glyph * inWord));
    diffuseColor.rgb = rub;
    // dust settles in the tread and on the sidewall
    float dust = uDust.w * (0.35 + 0.65 * smoothstep(0.3, 0.7, vSurf.y)) * (0.6 + 0.4 * smoothstep(0.24, 0.3, r)) * (1.0 - 0.5 * wear * crown);
    diffuseColor.rgb = mix(diffuseColor.rgb, uDust.rgb * 0.5, clamp(dust, 0.0, 0.7));
  }
  else if (m < 8.5 && m > 7.5) { float lum = dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1)); wMetal = 1.0; wRough = lum > 0.5 ? 0.14 : 0.42; }
  else if (m < 10.5 && m > 9.5) { wMetal = 0.75; wRough = 0.26; }
  else if (m < 11.5 && m > 10.5) { wMetal = 0.0; wRough = 0.32; }
  else { wMetal = 0.6; wRough = 0.5; }
}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = wRough;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = wMetal;')
      .replace('#include <aomap_fragment>', AO_FRAGMENT)
      .replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.a = 0.4; // a wheel: the post blurs it round its axle');
  });
  return mat;
}

// The door number roundels: alpha tested so they stay opaque and keep the mask.
export function makeDecalMaterial(tex) {
  const mat = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.5, roughness: 0.25, polygonOffset: true, polygonOffsetFactor: -2 });
  patchMaterial(mat, (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.a = 0.0;');
  });
  return mat;
}

// The ghost of your best run: a pale see-through shell.
export function makeGhostMaterial() {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uFade: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec3 vN; varying vec3 vV;
      #include <common>
      #include <fog_pars_vertex>
      void main() {
        vN = normalize(normalMatrix * normal);
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vV = normalize(-mvPosition.xyz);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform float uFade;
      varying vec3 vN; varying vec3 vV;
      #include <common>
      #include <fog_pars_fragment>
      void main() {
        float f = pow(1.0 - abs(dot(normalize(vN), vV)), 2.0);
        vec3 c = vec3(0.55, 0.85, 1.0) * (0.12 + f * 1.4) * uFade;
        gl_FragColor = vec4(c, 1.0);
        #include <fog_fragment>
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: true,
  });
  return patchMaterial(mat);
}

// The racing number roundel for the doors, as a decal texture.
export function numberTexture(num, liv) {
  return canvasTexture(128, 128, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#f4f1ea';
    g.beginPath(); g.arc(w / 2, h / 2, 58, 0, Math.PI * 2); g.fill();
    g.strokeStyle = liv.trim; g.lineWidth = 6; g.stroke();
    g.fillStyle = '#111';
    g.font = 'italic 900 78px "Avenir Next Condensed", "Arial Narrow", Impact, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(String(num), w / 2, h / 2 + 4);
  });
}

export function numberDecalGeo() {
  const parts = [];
  for (const sx of [-1, 1]) {
    const g = new THREE.PlaneGeometry(0.34, 0.34);
    g.rotateY(sx * Math.PI / 2);
    g.translate(sx * 0.853, -0.03, -0.3);
    parts.push(g);
  }
  return mergeGeometries(parts);
}
