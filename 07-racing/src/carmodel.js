// The rally hatchback, built from code: a lofted lower body with flared
// arches, a lofted greenhouse split into paint and glass, bolt-on parts,
// and lathed wheels. Origin is the centre of mass; +z is forward.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { atmo, patchMaterial } from './atmo.js';
import { canvasTexture } from './textures.js';
import { clamp, smoothstep } from './util.js';

const ZF = 2.06, ZR = -2.02;
const AXF = 1.27, AXR = -1.22;
const WHEEL_Y = -0.17; // wheel centre at rest, body coords
const ARCH_R = 0.43;

// ---- profile functions --------------------------------------------------------
function halfWidth(z) {
  let w = 0.86;
  // flared arches
  w += 0.055 * Math.exp(-((z - AXF) ** 2) / 0.18) + 0.06 * Math.exp(-((z - AXR) ** 2) / 0.2);
  // rounded nose and tail in plan view
  const rf = 0.42, rr = 0.34;
  if (z > ZF - rf) { const q = (z - (ZF - rf)) / rf; w -= 0.2 * q * q * q; }
  if (z < ZR + rr) { const q = ((ZR + rr) - z) / rr; w -= 0.12 * q * q * q; }
  return w;
}
function bottomY(z) {
  let y = -0.29;
  if (z > 1.75) y += (z - 1.75) * 0.25;
  if (z < -1.7) y += (-1.7 - z) * 0.35;
  // wheel arches cut into the body side
  for (const ax of [AXF, AXR]) {
    const dz = z - ax;
    if (Math.abs(dz) < ARCH_R) y = Math.max(y, WHEEL_Y + Math.sqrt(ARCH_R * ARCH_R - dz * dz) - 0.02);
  }
  return y;
}
function topY(z) {
  // the bonnet falls from the cowl to the nose, the beltline wedges up a
  // touch toward the back, the tail rounds off over the rear bumper
  if (z > 0.9) {
    const t = (z - 0.9) / (ZF - 0.9);
    return 0.43 - 0.09 * t - 0.13 * t * t * t * t;
  }
  if (z > -1.6) return 0.43 + (0.9 - z) * 0.008;
  const t = (-1.6 - z) / (-1.6 - ZR);
  return 0.45 - 0.1 * t * t;
}
// the greenhouse top line: windscreen, roof, steep hatch
const CAB_F = 0.92, CAB_R = -1.78;
function roofY(z) {
  const belt = topY(z);
  if (z > CAB_F || z < CAB_R) return belt;
  if (z > 0.2) { const t = (z - 0.2) / (CAB_F - 0.2); return 0.94 + (belt - 0.94) * (t * 0.8 + t * t * 0.2); }
  if (z > -1.12) return 0.94 - (0.2 - z) * 0.012;
  const t = (-1.12 - z) / (-1.12 - CAB_R);
  return 0.924 + (belt - 0.924) * (t * 0.75 + t * t * 0.25);
}

// superellipse ring point
function se(t, n) {
  const c = Math.cos(t), s = Math.sin(t);
  return [Math.sign(c) * Math.pow(Math.abs(c), 2 / n), Math.sign(s) * Math.pow(Math.abs(s), 2 / n)];
}

function loftStations(z0, z1, count, bias) {
  const out = [];
  for (let i = 0; i <= count; i++) {
    let t = i / count;
    if (bias) t = 0.5 - 0.5 * Math.cos(t * Math.PI); // denser at the ends
    out.push(z0 + (z1 - z0) * t);
  }
  return out;
}

// Lower body: a loft of rounded box sections from tail to nose.
function buildLower(res) {
  const M = res.ring, zs = loftStations(ZR, ZF, res.st, true);
  const pos = [], idx = [];
  for (const z of zs) {
    const w = halfWidth(z), yb = bottomY(z), yt = topY(z);
    const yc = (yb + yt) / 2, hh = (yt - yb) / 2;
    for (let j = 0; j < M; j++) {
      const t = (j / M) * Math.PI * 2 - Math.PI / 2;
      const upper = Math.sin(t) > 0;
      const [ex, ey] = se(t, upper ? 4.2 : 6);
      // tumblehome: the upper half pulls in a touch
      const x = ex * w * (upper ? 1 - 0.06 * ey * ey : 1);
      // crown on the bonnet
      const y = yc + ey * hh + (upper ? 0.025 * (1 - ex * ex) * (z > 0.9 ? 1 : 0.5) : 0);
      pos.push(x, y, z);
    }
  }
  for (let i = 0; i < zs.length - 1; i++) {
    for (let j = 0; j < M; j++) {
      const a = i * M + j, b = i * M + ((j + 1) % M), cc = (i + 1) * M + j, d = (i + 1) * M + ((j + 1) % M);
      idx.push(a, b, cc, b, d, cc);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  // end caps (bumper faces)
  const caps = [];
  for (const end of [0, zs.length - 1]) {
    const z = zs[end];
    const cp = [], ci = [];
    const yb = bottomY(z), yt = topY(z);
    cp.push(0, (yb + yt) / 2, z + (end ? 0.012 : -0.012));
    for (let j = 0; j < M; j++) cp.push(pos[(end * M + j) * 3], pos[(end * M + j) * 3 + 1], pos[(end * M + j) * 3 + 2]);
    for (let j = 0; j < M; j++) {
      const a = 1 + j, b = 1 + ((j + 1) % M);
      if (end) ci.push(0, a, b); else ci.push(0, b, a);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(cp, 3));
    g.setIndex(ci);
    g.computeVertexNormals();
    caps.push(g.toNonIndexed());
  }
  return [geo.toNonIndexed(), ...caps];
}

// Greenhouse: one loft; the shader cuts the windows out of it.
function buildCabin(res) {
  const M = res.cring, zs = loftStations(CAB_R, CAB_F, res.cst, true);
  const pos = [], idx = [];
  for (const z of zs) {
    const belt = topY(z) - 0.09, roof = roofY(z);
    const hb = 0.77 * halfWidth(z) / 0.88;
    for (let j = 0; j <= M; j++) {
      const t = (j / M) * Math.PI; // 0 = right belt, pi/2 = roof centre, pi = left belt
      const [ex, ey] = se(t, 3.6);
      const wHere = hb * (1 - 0.2 * ey * ey);
      pos.push(-ex * wHere, belt + ey * Math.max(0.001, roof - belt), z);
    }
  }
  const R = M + 1;
  for (let i = 0; i < zs.length - 1; i++) {
    for (let j = 0; j < M; j++) {
      const a = i * R + j, b = a + 1, c = a + R, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g.toNonIndexed();
}

function colorGeo(g, hex) {
  if (g.index) g = g.toNonIndexed();
  const c = new THREE.Color(hex);
  const n = g.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'color') g.deleteAttribute(k);
  return g;
}
function part(geo, hex, x, y, z, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz));
  m.setPosition(x, y, z);
  geo.applyMatrix4(m);
  return colorGeo(geo, hex);
}

// Lathed wheel: tyre, rim with spokes and a brake disc. Axis along x.
export function buildWheelGeo(hi) {
  const parts = [];
  const seg = hi ? 28 : 12;
  const prof = [];
  const R = 0.32, W = 0.11;
  const tp = [[0.205, -W], [0.25, -W - 0.005], [0.295, -W + 0.005], [R - 0.01, -W + 0.03], [R, -W + 0.06], [R + 0.002, 0], [R, W - 0.06], [R - 0.01, W - 0.03], [0.295, W - 0.005], [0.25, W + 0.005], [0.205, W]];
  for (const [r, y] of tp) prof.push(new THREE.Vector2(r, y));
  const tyre = new THREE.LatheGeometry(prof, seg);
  tyre.rotateZ(Math.PI / 2);
  parts.push(colorGeo(tyre, '#16161a'));
  // tread blocks
  if (hi) {
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      for (const off of [-0.055, 0.055]) {
        const b = new THREE.BoxGeometry(0.045, 0.016, 0.05);
        const m = new THREE.Matrix4().makeRotationX(a + (off > 0 ? 0.13 : 0));
        m.multiply(new THREE.Matrix4().makeTranslation(off, R - 0.002, 0));
        b.applyMatrix4(m);
        parts.push(colorGeo(b, '#1d1d22'));
      }
    }
  }
  // rim: dish and spokes
  const dish = new THREE.CylinderGeometry(0.205, 0.205, 0.16, seg, 1, true);
  dish.rotateZ(Math.PI / 2);
  parts.push(colorGeo(dish, '#bdb8ad'));
  const face = new THREE.CircleGeometry(0.2, seg);
  face.rotateY(Math.PI / 2);
  face.translate(0.075, 0, 0);
  parts.push(colorGeo(face, '#e9e5da'));
  const spokes = hi ? 6 : 4;
  for (let k = 0; k < spokes; k++) {
    const b = new THREE.BoxGeometry(0.03, 0.17, 0.05);
    b.translate(0.085, 0.1, 0);
    b.rotateX((k / spokes) * Math.PI * 2);
    parts.push(colorGeo(b, '#b9b4a8'));
  }
  const hub = new THREE.CylinderGeometry(0.045, 0.05, 0.05, 10);
  hub.rotateZ(Math.PI / 2); hub.translate(0.09, 0, 0);
  parts.push(colorGeo(hub, '#3a3a3c'));
  return mergeGeometries(parts);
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


const MAT = { PAINT: 0, TRIM: 1, GLASS: 2, HEAD: 3, TAIL: 4, POD: 5, CABIN: 6 };

function tag(g, m, hex) {
  if (hex) g = colorGeo(g, hex);
  else g = colorStrip(g);
  const n = g.attributes.position.count;
  g.setAttribute('aMat', new THREE.BufferAttribute(new Float32Array(n).fill(m), 1));
  return g;
}
function colorStrip(g, hex) {
  if (g.index) g = g.toNonIndexed();
  if (!g.attributes.color) return colorGeo(g, hex || '#ffffff');
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'color') g.deleteAttribute(k);
  return g;
}

// Builds one merged body: paint, cabin, trim and lamps in one mesh, told
// apart by the aMat attribute. hi: your car, else a rival's lighter mesh.
export function buildCarGeometry(liv, hi) {
  const Lraw = LIVERIES[liv % LIVERIES.length];
  const res = hi ? { ring: 36, st: 60, cring: 22, cst: 34 } : { ring: 20, st: 28, cring: 12, cst: 14 };
  const parts = [];
  for (const g of buildLower(res)) parts.push(tag(g, MAT.PAINT));
  parts.push(tag(buildCabin(res), MAT.CABIN));
  const T = (g, hex, x, y, z, rx = 0, ry = 0, rz = 0) => parts.push(tag(part(g, hex, x, y, z, rx, ry, rz), MAT.TRIM));
  // grille, splitter, diffuser, skirts, mirrors, wing, mud flaps, light pod
  T(new THREE.BoxGeometry(0.7, 0.12, 0.04), '#0b0b0d', 0, 0.02, ZF - 0.005);
  T(new THREE.BoxGeometry(1.4, 0.05, 0.26), '#101012', 0, -0.24, ZF - 0.12);
  T(new THREE.BoxGeometry(1.24, 0.07, 0.14), '#141416', 0, -0.17, ZR + 0.05);
  for (const sx of [-1, 1]) {
    T(new THREE.BoxGeometry(0.07, 0.09, 1.52), '#111114', sx * 0.86, -0.24, 0.02);
    T(new THREE.BoxGeometry(0.06, 0.1, 0.16), '#141416', sx * 0.79, 0.53, 0.76, 0, sx * 0.25, 0);
    T(new THREE.BoxGeometry(0.03, 0.09, 0.34), '#141416', sx * 0.64, 0.925, -1.17, -0.1);
    T(new THREE.BoxGeometry(0.24, 0.15, 0.012), '#1a1a1f', sx * 0.7, -0.34, AXF - 0.45);
    T(new THREE.BoxGeometry(0.26, 0.17, 0.014), Lraw.accent, sx * 0.71, -0.33, AXR - 0.45);
  }
  // black tail garnish joining the lamps
  T(new THREE.BoxGeometry(1.36, 0.19, 0.02), '#0c0c0e', 0, 0.245, ZR + 0.0);
  // rear bumper insert, rally plate and a red tow hook
  T(new THREE.BoxGeometry(1.46, 0.11, 0.05), '#121214', 0, -0.06, ZR + 0.02);
  T(new THREE.BoxGeometry(0.07, 0.06, 0.1), '#ff3a1a', -0.52, -0.2, ZR - 0.02);
  T(new THREE.CylinderGeometry(0.05, 0.05, 0.2, 12), '#4a4a4a', 0.44, -0.19, ZR + 0.03, Math.PI / 2);
  T(new THREE.CylinderGeometry(0.036, 0.036, 0.21, 12), '#050505', 0.44, -0.19, ZR + 0.03, Math.PI / 2);
  // rear wing at the top of the hatch
  parts.push(tag(part(new THREE.BoxGeometry(1.32, 0.04, 0.38), Lraw.base, 0, 0.955, -1.18, -0.12), MAT.PAINT));
  // roof vent and aerial
  T(new THREE.BoxGeometry(0.34, 0.05, 0.3), '#151518', 0, 0.96, -0.35);
  // bonnet light pod
  T(new THREE.BoxGeometry(0.7, 0.08, 0.1), '#111', 0, 0.36, ZF - 0.2);
  // lamps
  const lamp = (g, kind, hex, x, y, z, ry = 0) => {
    const m = new THREE.Matrix4().makeRotationY(ry); m.setPosition(x, y, z); g.applyMatrix4(m);
    parts.push(tag(colorGeo(g, hex), kind));
  };
  for (const sx of [-1, 1]) {
    lamp(new THREE.PlaneGeometry(0.27, 0.1), MAT.HEAD, '#fff6e0', sx * 0.43, 0.12, ZF + 0.006);
    lamp(new THREE.PlaneGeometry(0.34, 0.14), MAT.TAIL, '#ff1a10', sx * 0.47, 0.245, ZR - 0.014, Math.PI);
    for (const k of [0, 1]) lamp(new THREE.CircleGeometry(0.06, 14), MAT.POD, '#fff2c8', sx * (0.1 + k * 0.2), 0.36, ZF - 0.144);
  }
  const body = mergeGeometries(parts);
  return { body, num: Lraw.num, liv: Lraw };
}

// ---- materials -----------------------------------------------------------------------
// One clear coat body material per car. The livery and the windows are drawn
// in the shader from the body's own coordinates, so their edges stay crisp.
export function makeBodyMaterial(envMaps, liv) {
  const L = LIVERIES[(liv || 0) % LIVERIES.length];
  const mat = new THREE.MeshPhysicalMaterial({
    vertexColors: true, metalness: 0.2, roughness: 0.3, clearcoat: 1.0, clearcoatRoughness: 0.03,
    envMap: envMaps[0], envMapIntensity: 1.25,
  });
  const col = (h) => ({ value: new THREE.Color(h) });
  const u = {
    uHead: { value: 0 }, uBrake: { value: 0 }, uPod: { value: 0 },
    uDirt: { value: new THREE.Vector4(0.5, 0.4, 0.3, 0) },
    uSnowCar: { value: 0 },
    uLivBase: col(L.base), uLivAccent: col(L.accent), uLivStripe: col(L.stripe), uLivTrim: col(L.trim), uLivLower: col(L.lower),
  };
  mat.userData.u = u;
  addEnvBlend(mat, envMaps, (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aMat;\nvarying float vMat;\nvarying vec3 vLocal;\nvarying vec3 vLocalN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMat = aMat;\nvLocal = position;\nvLocalN = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying float vMat;
varying vec3 vLocal;
varying vec3 vLocalN;
uniform float uHead, uBrake, uPod, uSnowCar, uWet, uHeadOn;
uniform vec4 uDirt;
uniform vec3 uLivBase, uLivAccent, uLivStripe, uLivTrim, uLivLower;
uniform sampler2D uNoise;
float matRough = 0.3;
float matCoat = 1.0;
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
// distance to the edge of the nearest window, negative inside
float windowDist(vec3 p, vec3 n) {
  float k = 0.035;
  float d = 1.0;
  float ax = abs(p.x);
  // side windows: from the A pillar back to the C pillar, B pillar between
  if (abs(n.x) > 0.45) {
    float h = clamp((p.y - 0.45) / 0.5, 0.0, 1.0);
    float zf = 0.80 - h * 0.62;
    float zb = -1.34 + h * 0.5;
    float d1 = smax4(p.z - zf, zb - p.z, 0.52 - p.y, p.y - 0.88, k);
    float bp = abs(p.z + 0.36) - 0.05;
    d = max(d1, -bp);
  }
  // windscreen
  if (n.z > 0.25 && p.z > 0.1) {
    float w = 0.62 - (p.y - 0.5) * 0.22;
    d = min(d, smax4(ax - w, 0.53 - p.y, p.y - 0.9, -1.0, k));
  }
  // rear glass
  if (n.z < -0.2 && p.z < -1.1) {
    float w = 0.57 - (p.y - 0.5) * 0.2;
    d = min(d, smax4(ax - w, 0.58 - p.y, p.y - 0.88, -1.0, k));
  }
  return d;
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  float m = vMat;
  vec3 p = vLocal;
  vec3 nn = normalize(vLocalN);
  if (m < 0.5 || m > 5.5) {
    diffuseColor.rgb = livery(p, nn);
    matRough = 0.32; matCoat = 1.0; matMetal = 0.45;
    if (m > 5.5) {
      float wd = windowDist(p, nn);
      float aa = fwidth(wd) + 0.002;
      float glass = 1.0 - smoothstep(-aa, aa, wd);
      float rubber = (1.0 - smoothstep(0.018 - aa, 0.018 + aa, wd)) * (1.0 - glass);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012), rubber);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.006, 0.008, 0.011), glass);
      matRough = mix(matRough, 0.04, glass);
      matRough = mix(matRough, 0.6, rubber);
      matMetal = mix(matMetal, 0.0, max(glass, rubber));
      matCoat = mix(matCoat, 0.0, rubber);
      m = glass > 0.5 ? 2.0 : 0.0;
    }
  } else if (m < 1.5) { matRough = 0.6; matCoat = 0.0; matMetal = 0.1; }
  else {
    matRough = 0.2; matCoat = 1.0; matMetal = 0.0;
    float on = m < 3.5 ? 0.3 + uHead * 9.0 : m < 4.5 ? 0.12 + uHead * 1.0 + uBrake * 2.4 : 0.15 + uPod * 10.0;
    matGlow = diffuseColor.rgb * on;
    diffuseColor.rgb *= 0.3;
  }
  // dirt builds up from the sills and wheel arches
  float n = texture2D(uNoise, p.xz * 0.9 + p.y * 0.3).g;
  float n2 = texture2D(uNoise, p.zy * 2.7).b;
  float low = 1.0 - smoothstep(-0.3, 0.2 + uDirt.w * 0.4, p.y + (n - 0.5) * 0.35);
  float dirt = clamp(uDirt.w * (low * 1.3 + 0.18 * n2), 0.0, 0.92) * step(m, 1.5);
  diffuseColor.rgb = mix(diffuseColor.rgb, uDirt.rgb, dirt);
  matRough = mix(matRough, 0.85, dirt);
  matCoat *= 1.0 - dirt;
  // snow packs onto flat upward surfaces
  float snow = uSnowCar * smoothstep(0.55, 0.9, nn.y) * smoothstep(0.35, 0.65, n + 0.2) * step(m, 2.5);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.9, 0.93, 0.98), snow);
  matRough = mix(matRough, 0.7, snow);
  // rain beads keep it glossy
  matRough = mix(matRough, matRough * 0.6, uWet);
}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = matRough;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = matMetal;')
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.clearcoat *= matCoat;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
totalEmissiveRadiance += matGlow;
// at night a cool moonlit rim keeps the body's outline readable
{
  float rimF = pow(1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0), 3.0);
  totalEmissiveRadiance += rimF * uHeadOn * vec3(0.09, 0.11, 0.19);
}`);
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

// Patch: sample envMap and envMap2, mix by the time of day.
export function addEnvBlend(mat, envMaps, extra) {
  const env2 = { value: envMaps[1] };
  mat.userData.env2 = env2;
  mat.userData.envMaps = envMaps;
  patchMaterial(mat, (shader) => {
    shader.uniforms.envMap2 = env2;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <envmap_physical_pars_fragment>',
      '#ifdef USE_ENVMAP\nuniform samplerCube envMap2;\nuniform float uEnvMix;\nvec4 envLod2(vec3 d, float m) { return mix(textureLod(envMap, d, m), textureLod(envMap2, d, m), uEnvMix); }\n#endif\n' +
        THREE.ShaderChunk.envmap_physical_pars_fragment.replaceAll('textureLod( envMap,', 'envLod2(')
    );
    if (extra) extra(shader);
  });
}
export function updateEnvBlend(mats) {
  for (const m of mats) {
    const maps = m.userData.envMaps;
    if (!maps) continue;
    if (m.envMap !== maps[atmo.envA]) m.envMap = maps[atmo.envA];
    m.userData.env2.value = maps[atmo.envB];
  }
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
    const g = new THREE.PlaneGeometry(0.4, 0.4);
    g.rotateY(sx * Math.PI / 2);
    g.translate(sx * 0.872, 0.03, -0.3);
    parts.push(g);
  }
  return mergeGeometries(parts);
}
