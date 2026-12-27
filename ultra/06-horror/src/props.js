// Furniture: merged per room into one mesh so a whole room of props is one draw call.
// Models come from the Blender build (src/gen/models.js) as quantized arrays with baked occlusion.
import * as THREE from 'three';
import { PROPS, ROOMS } from './layout.js';
import { roomAt, skyAt } from './world.js';
import { U, FRAG_PARS, FRAG_STORM } from './materials.js';
import { MODELS } from './gen/models.js';

export const propGroups = [];
export let propMaterial = null;

// material ids baked per vertex: 0 cloth, 1 wood, 2 dark metal, 3 brass, 4 porcelain, 5 glass, 6 paint, 7 paper, 8 crystal
const MAT_PARAMS = [
  [0.92, 0.0], [0.55, 0.0], [0.45, 0.6], [0.32, 0.9], [0.18, 0.0], [0.05, 0.0], [0.7, 0.0], [0.9, 0.0], [0.08, 0.0],
];

const s2l = (c) => Math.pow(c / 255, 2.2);
// the taps of the basins: a point at the spout and one at the waste, for the rust trails
const TAPS = (() => {
  const out = [];
  for (const pr of PROPS) {
    if (pr.t !== 'basin' || out.length >= 4) continue;
    const a = (pr.r || 0) * Math.PI / 180, bx = -Math.sin(a), bz = -Math.cos(a);
    out.push(new THREE.Vector3(pr.p[0] + bx * 0.2, 0.9, pr.p[1] + bz * 0.2), new THREE.Vector3(pr.p[0] + bx * 0.0, 0.72, pr.p[1] + bz * 0.0));
  }
  while (out.length < 4) out.push(new THREE.Vector3(-99, -99, -99));
  return out;
})();

export function decodeModel(m) {
  // positions: 12 bit steps across the bounds; normals: octahedral int8 pairs; a: baked occlusion;
  // k: palette entry per vertex, l: palette [material, r, g, b] in sRGB; i: index deltas
  const n = m.a.length;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3), mat = new Float32Array(n);
  const cv = new Float32Array(n).fill(0.5);
  if (m.c) for (let i = 0; i < n; i++) cv[i] = m.c[i] / 255;
  const [x0, y0, z0, x1, y1, z1] = m.b;
  const sx = (x1 - x0) / 4095, sy = (y1 - y0) / 4095, sz = (z1 - z0) / 4095;
  const pal = m.l.map(e => [e[0], s2l(e[1]), s2l(e[2]), s2l(e[3])]);
  for (let i = 0; i < n; i++) {
    pos[i * 3] = x0 + m.p[i * 3] * sx;
    pos[i * 3 + 1] = y0 + m.p[i * 3 + 1] * sy;
    pos[i * 3 + 2] = z0 + m.p[i * 3 + 2] * sz;
    let ox = m.n[i * 2] / 127, oy = m.n[i * 2 + 1] / 127, oz = 1 - Math.abs(ox) - Math.abs(oy);
    if (oz < 0) { const tx = ox; ox = (1 - Math.abs(oy)) * Math.sign(tx || 1); oy = (1 - Math.abs(tx)) * Math.sign(oy || 1); }
    const l = Math.hypot(ox, oy, oz) || 1;
    nor[i * 3] = ox / l; nor[i * 3 + 1] = oy / l; nor[i * 3 + 2] = oz / l;
    const e = pal[m.k[i]] || pal[0];
    const ao = Math.pow(m.a[i] / 255, 1.3);
    col[i * 3] = e[1] * ao; col[i * 3 + 1] = e[2] * ao; col[i * 3 + 2] = e[3] * ao;
    mat[i] = e[0];
  }
  const index = new Uint32Array(m.i.length);
  let prev = 0;
  for (let k = 0; k < m.i.length; k++) { prev += m.i[k]; index[k] = prev; }
  let grp = null, gw = null;
  if (m.g) { grp = Float32Array.from(m.g); gw = Float32Array.from(m.w, (v) => v / 255); }
  return { pos, nor, col, mat, cv, index, count: n, grp, gw, bounds: m.b };
}

const decoded = {};
export function getModel(name) {
  if (decoded[name]) return decoded[name];
  const m = MODELS[name];
  if (!m) return null;
  decoded[name] = decodeModel(m);
  return decoded[name];
}

// Placeholder box sizes for anything the model set does not have
const BOX = {
  reception: [6.2, 1.1, 0.8], cubbies: [2.2, 2.2, 0.4], chandelier: [1.2, 1.0, 1.2], chandelierFallen: [1.6, 0.4, 1.6],
  sheetSofa: [2.1, 0.9, 0.95], sheetChair: [0.9, 1.0, 0.9], roundTable: [1.2, 0.78, 1.2], trolley: [1.0, 1.8, 0.6],
  palm: [0.6, 1.6, 0.6], debris: [1.6, 0.5, 1.2], sheetTall: [0.6, 1.85, 0.6], shutterSwitch: [0.15, 0.25, 0.08],
  desk: [1.6, 0.78, 0.8], chair: [0.45, 0.95, 0.45], cabinet: [0.5, 1.3, 0.6], wardrobe: [1.2, 2.1, 0.6], safe: [0.8, 1.1, 0.8],
  bookshelf: [1.2, 2.2, 0.4], rug: [3, 0.01, 2], coats: [1.8, 1.7, 0.7], counter: [2.4, 1.0, 0.7], fireplace: [2.2, 1.3, 0.6],
  piano: [1.5, 1.0, 2.0], switchboard: [2.0, 1.6, 0.6], phone: [0.15, 0.3, 0.15], sideTable: [0.9, 0.8, 0.45], bed: [1.6, 0.9, 2.1],
  nightstand: [0.45, 0.6, 0.45], tub: [1.7, 0.6, 0.8], basin: [0.6, 0.9, 0.5], radiogram: [1.2, 0.9, 0.55], chairFallen: [0.95, 0.45, 0.45],
  cart: [1.2, 0.9, 0.7], sheetsHanging: [3, 2, 0.1], boiler: [2.6, 2.6, 2.6], breaker: [0.9, 1.0, 0.2], chart: [0.5, 0.7, 0.02],
  stove: [1.6, 0.9, 0.9], shelf: [1.8, 2.0, 0.5],
};

function boxModel(name) {
  const s = BOX[name] || [0.5, 0.5, 0.5];
  const g = new THREE.BoxGeometry(s[0], s[1], s[2]);
  g.translate(0, s[1] / 2, 0);
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3).fill(0.5), mat = new Float32Array(n).fill(name.startsWith('sheet') ? 0 : 1);
  return { pos: g.attributes.position.array, nor: g.attributes.normal.array, col, mat, index: g.index.array, count: n };
}

const PROP_VERT_PARS = /* glsl */`
attribute vec2 info;
attribute float pm;
attribute float cv;
varying float vCv;
varying vec3 vWPos;
varying vec3 vWNrm;
varying float vSky;
flat varying int vRoom;
flat varying int vPm;
`;
const PROP_VERT = /* glsl */`
{
  vec4 hwp = modelMatrix * vec4(transformed, 1.0);
  vWPos = hwp.xyz;
  vWNrm = normalize(mat3(modelMatrix) * objectNormal);
  vSky = info.y; vRoom = int(floor(info.x + 0.5)); vPm = int(pm + 0.5); vCv = cv;
}
`;
const PROP_FRAG_PARS = /* glsl */`
uniform vec3 uTaps[4];
flat varying int vPm;
varying float vCv;
float hRough = 0.8; float hMetal = 0.0; float hCloth = 0.0;
`;
const PROP_FRAG = /* glsl */`
{
  vec3 an = abs(vWNrm);
  vec2 dp = an.y > 0.6 ? vWPos.xz : (an.x > an.z ? vWPos.zy : vWPos.xy);
  vec4 d1 = texture2D(uDetail, dp * 1.3);
  vec4 d2 = texture2D(uDetail, dp * 0.21 + 0.3);
  float r = 0.8; float m = 0.0; float k = 1.0;
  if (vPm == 0) {
    float mx = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b)), mn = min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b));
    float velvet = smoothstep(0.25, 0.5, (mx - mn) / max(mx, 0.001));
    vec4 d3 = texture2D(uGrime, dp * 0.55 + vec2(0.13, 0.71));
    vec4 d4 = texture2D(uGrime, dp * 1.6 + vec2(0.41, 0.27));
    vec3 vv = normalize(vViewPosition);
    float facing = abs(dot(normalize(vNormal), vv));
    // linen: yellowed, water marked, spotted with mildew, dirt wicked up from the floor
    float yel = smoothstep(0.35, 0.75, d3.r * 0.7 + d4.g * 0.3);
    vec3 lin = mix(vec3(0.86, 0.84, 0.8), vec3(0.78, 0.68, 0.5), yel);
    float tideV = d3.g * 0.65 + d4.r * 0.35;
    float tide = smoothstep(0.55, 0.6, tideV);
    float tideRim = smoothstep(0.025, 0.0, abs(tideV - 0.575));
    lin = mix(lin, lin * vec3(0.8, 0.7, 0.55), tide * 0.6);
    lin *= 1.0 - tideRim * 0.35;
    vec2 mg = dp * 26.0; vec2 mi = floor(mg); vec2 mf = fract(mg) - 0.5;
    float mh = fract(sin(dot(mi, vec2(127.1, 311.7))) * 43758.5453);
    float mr = 0.08 + 0.3 * fract(mh * 13.7);
    float mil = smoothstep(mr, mr * 0.4, length(mf - (vec2(fract(mh * 7.3), fract(mh * 3.1)) - 0.5) * 0.5)) * step(0.6, mh)
              * smoothstep(0.58, 0.75, d3.b * 0.6 + d4.a * 0.4);
    lin = mix(lin, vec3(0.12, 0.13, 0.1), mil * 0.7);
    float wick = smoothstep(0.45, 0.02, vWPos.y) * (0.6 + 0.4 * d1.g);
    lin = mix(lin, vec3(0.22, 0.19, 0.15), wick * 0.75);
    // velvet: crushed pile that turns pale where it catches the light edge on, moth-eaten and faded at the top
    float crush = d4.b * 0.6 + d3.a * 0.4;
    float sheen = pow(1.0 - facing, 2.0);
    vec3 vel = (0.45 + 0.45 * crush) * mix(vec3(1.0), vec3(1.6, 1.25, 1.1), sheen);
    vel = mix(vel, vec3(0.9, 0.82, 0.75) * (0.7 + 0.3 * crush), smoothstep(0.45, 0.8, d2.g) * 0.3);
    vel *= mix(vec3(1.0), vec3(1.25, 1.1, 1.0), smoothstep(1.5, 3.0, vWPos.y) * 0.5);
    vel *= 1.0 - wick * 0.5;
    diffuseColor.rgb *= mix(lin, vel, velvet);
    k = 1.0;
    r = mix(0.88 - wick * 0.2, 0.97, velvet);
    hCloth = (1.0 - velvet) * (pow(1.0 - abs(d4.r * 2.0 - 1.0), 4.0) * 0.7 + d3.b * 0.3) + velvet * crush * 0.4;
  }
  else if (vPm == 1) { k = 0.7 + 0.5 * texture2D(uDetail, vec2(dp.x * 0.6, dp.y * 0.08)).g; r = 0.45 + 0.3 * d1.b; }
  else if (vPm == 2) { k = 0.75 + 0.4 * d1.b; r = 0.4 + 0.4 * d1.b; m = 0.6; }
  else if (vPm == 3) { k = 0.8 + 0.3 * d1.b; r = 0.28 + 0.35 * d2.a; m = 0.9; }
  else if (vPm == 4) {
    k = 1.0 - 0.25 * smoothstep(0.4, 0.6, d1.a); r = 0.15 + 0.3 * d1.a;
    // old enamel: gone ivory and grey in patches, crazed all over in a fine dark net, dust lying on what faces up,
    // and chipped through to the black iron, each chip ringed with rust
    vec4 e1 = texture2D(uGrime, dp * 0.8 + vec2(0.31, 0.17));
    vec4 e2 = texture2D(uDetail, dp * 3.7 + 0.11);
    diffuseColor.rgb *= mix(vec3(0.92, 0.89, 0.8), vec3(0.74, 0.67, 0.52), smoothstep(0.25, 0.8, e1.r));
    diffuseColor.rgb *= 1.0 - 0.35 * smoothstep(0.4, 0.85, e1.b);
    float craze = smoothstep(0.03, 0.0, abs(e2.g - 0.5)) * smoothstep(0.3, 0.7, e1.g);
    diffuseColor.rgb *= 1.0 - craze * 0.45;
    float up = smoothstep(0.5, 0.95, vWNrm.y);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.36, 0.33, 0.28), up * (0.25 + 0.35 * e1.a));
    r = mix(r, 0.75, up * 0.6 + craze * 0.3);
    float chip = smoothstep(0.8, 0.83, e2.a * 0.7 + e1.g * 0.3);
    float halo = smoothstep(0.72, 0.8, e2.a * 0.7 + e1.g * 0.3) * (1.0 - chip);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.3, 0.14, 0.05), halo * 0.6);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.035, 0.03, 0.028), chip);
    r = mix(r, 0.7, chip + halo * 0.5);
    // under each tap a rust trail runs down the bowl to the waste, orange at its heart and brown at its edge
    for (int i = 0; i < 2; i++) {
      vec3 ta = uTaps[i * 2], tb = uTaps[i * 2 + 1];
      vec3 ab = tb - ta; float tt = clamp(dot(vWPos - ta, ab) / dot(ab, ab), 0.0, 1.0);
      float dd = length(vWPos - (ta + ab * tt));
      float wdt = 0.022 + 0.04 * tt + 0.012 * d2.b;
      float rust = smoothstep(wdt, wdt * 0.2, dd) * (0.7 + 0.3 * d1.b);
      diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.2, 0.08, 0.025), vec3(0.42, 0.17, 0.04), smoothstep(wdt * 0.7, 0.0, dd)), rust);
      r = mix(r, 0.6, rust);
    }
  }
  else if (vPm == 5) { r = 0.05; }
  else if (vPm == 6) { k = 0.85 + 0.2 * d1.b; r = 0.6 + 0.3 * d1.b; }
  else if (vPm == 7) { k = 0.85 + 0.2 * d1.r; r = 0.9; }
  else if (vPm == 8) { r = 0.03; m = 0.0; }
  else if (vPm >= 9) {
    // curvature: > 0.5 a convex edge, < 0.5 a recess
    float edge = smoothstep(0.56, 0.8, vCv), hollow = smoothstep(0.46, 0.2, vCv);
    vec4 g1 = texture2D(uGrime, dp * 0.9 + vec2(0.37, 0.11));
    vec4 g2 = texture2D(uGrime, dp * 3.1 + vec2(0.71, 0.53));
    float chip = smoothstep(0.5, 0.62, g2.r * 0.6 + g1.b * 0.4 + edge * 0.35);
    if (vPm == 9) {
      // painted plaster: distemper gone grey in the hollows, chipped to raw plaster on the arrises, water stained
      diffuseColor.rgb *= 0.92 + 0.16 * g2.g;
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.78, 0.74, 0.66), chip * edge);
      diffuseColor.rgb *= 1.0 - hollow * (0.35 + 0.3 * g1.a);
      float stain = smoothstep(0.55, 0.7, g1.r * 0.7 + d2.r * 0.3);
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.72, 0.62, 0.45), stain * 0.6);
      float mould = smoothstep(0.62, 0.78, g1.g * 0.6 + g2.b * 0.4) * (0.4 + hollow);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.06, 0.07, 0.05), clamp(mould, 0.0, 1.0) * 0.55);
      r = 0.86 - stain * 0.1; k = 1.0;
    } else if (vPm == 10) {
      // varnished wood: worn pale on the arrises, black with old wax and dust in the quirks, grain along the run
      float grain = texture2D(uDetail, vec2(dp.x * 0.5, dp.y * 9.0)).g;
      diffuseColor.rgb *= 0.75 + 0.5 * grain;
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.7, 1.55, 1.35), edge * chip * 0.8);
      diffuseColor.rgb *= 1.0 - hollow * 0.55;
      float bloom = smoothstep(0.6, 0.75, g1.r);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.3, 0.27, 0.22), bloom * 0.35);
      r = mix(0.38, 0.85, max(bloom, edge * chip)) + hollow * 0.1; k = 1.0;
    } else {
      // painted cast iron: the old paint flakes away to rust, worst on the edges and low down
      float low = smoothstep(0.35, 0.05, vWPos.y);
      float rust = smoothstep(0.52, 0.6, g2.r * 0.5 + g1.g * 0.3 + edge * 0.25 + low * 0.25);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.07, 0.03) * (0.7 + 0.6 * g2.b), rust);
      diffuseColor.rgb *= 1.0 - hollow * 0.45;
      r = mix(0.55, 0.9, rust); m = mix(0.0, 0.2, rust); k = 1.0;
    }
  }
  float stain = smoothstep(0.6, 0.75, d2.r * 0.7 + d1.a * 0.3) * 0.35;
  diffuseColor.rgb *= k * (1.0 - stain);
  float up = smoothstep(0.55, 0.95, vWNrm.y);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.32, 0.31, 0.29), up * 0.45 * (0.4 + 0.6 * d2.g) * (vPm == 8 ? 0.3 : 1.0));
  hRough = r; hMetal = m;
}
`;

export function makePropMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1 });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uMoon: U.uMoon, uLightning: U.uLightning, uTime: U.uTime, uStorm: U.uStorm, uGrime: U.uGrime, uWet: U.uWet,
      uWinA: U.uWinA, uWinB: U.uWinB, uWinC: U.uWinC, uRoomWin: U.uRoomWin, uDetail: U.uDetail, uMoonRoom: U.uMoonRoom, uRoomAmb: U.uRoomAmb, uMB: U.uMB, uMBCol: U.uMBCol, uBL: U.uBL, uBC: U.uBC, uBR: U.uBR, uDL: U.uDL, uDC: U.uDC, uDR: U.uDR, uTaps: { value: TAPS },
      uGrimeAmt: { value: 0 }, uWetAmt: { value: 0 }, uPeel: { value: 0 }, uDust: { value: 0 },
    });
    let vs = shader.vertexShader;
    vs = vs.replace('#include <common>', '#include <common>\n' + PROP_VERT_PARS);
    vs = vs.replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n' + PROP_VERT);
    shader.vertexShader = vs;
    let fs = shader.fragmentShader;
    fs = fs.replace('#include <common>', '#include <common>\n' + FRAG_PARS + PROP_FRAG_PARS);
    fs = fs.replace('#include <color_fragment>', '#include <color_fragment>\n' + PROP_FRAG);
    fs = fs.replace('#include <roughnessmap_fragment>', 'float roughnessFactor = hRough;');
    fs = fs.replace('#include <metalnessmap_fragment>', 'float metalnessFactor = hMetal;');
    fs = fs.replace('#include <lights_fragment_maps>', FRAG_STORM + '\n#include <lights_fragment_maps>');
    fs = fs.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
    if (vPm == 0) {
      float hb = hCloth * 0.012;
      vec3 dpx = dFdx(-vViewPosition), dpy = dFdy(-vViewPosition);
      float dhx = dFdx(hb), dhy = dFdy(hb);
      vec3 r1 = cross(dpy, normal), r2 = cross(normal, dpx);
      float det = dot(dpx, r1);
      normal = normalize(abs(det) * normal - sign(det) * (dhx * r1 + dhy * r2));
    }`);
    shader.fragmentShader = fs;
  };
  m.customProgramCacheKey = () => 'hotelprop';
  m.shadowSide = THREE.DoubleSide;
  return m;
}

const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _s = new THREE.Vector3(), _n3 = new THREE.Matrix3();

// Append a model into arrays with a transform.
export function appendModel(acc, model, matrix, room, skyFn) {
  _n3.getNormalMatrix(matrix);
  const base = acc.pos.length / 3;
  const e = matrix.elements, ne = _n3.elements;
  for (let i = 0; i < model.count; i++) {
    const x = model.pos[i * 3], y = model.pos[i * 3 + 1], z = model.pos[i * 3 + 2];
    const wx = e[0] * x + e[4] * y + e[8] * z + e[12];
    const wy = e[1] * x + e[5] * y + e[9] * z + e[13];
    const wz = e[2] * x + e[6] * y + e[10] * z + e[14];
    acc.pos.push(wx, wy, wz);
    const nx = model.nor[i * 3], ny = model.nor[i * 3 + 1], nz = model.nor[i * 3 + 2];
    let ox = ne[0] * nx + ne[3] * ny + ne[6] * nz, oy = ne[1] * nx + ne[4] * ny + ne[7] * nz, oz = ne[2] * nx + ne[5] * ny + ne[8] * nz;
    const l = Math.hypot(ox, oy, oz) || 1;
    acc.nor.push(ox / l, oy / l, oz / l);
    acc.col.push(model.col[i * 3], model.col[i * 3 + 1], model.col[i * 3 + 2]);
    acc.pm.push(model.mat[i]);
    acc.cv.push(model.cv ? model.cv[i] : 0.5);
    acc.info.push(room, skyFn ? skyFn(wx, wz) : 0);
  }
  for (let k = 0; k < model.index.length; k++) acc.index.push(model.index[k] + base);
}

export function accToGeometry(acc) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(acc.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(acc.nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(acc.col, 3));
  g.setAttribute('pm', new THREE.Float32BufferAttribute(acc.pm, 1));
  g.setAttribute('cv', new THREE.Float32BufferAttribute(acc.cv.length ? acc.cv : new Array(acc.pm.length).fill(0.5), 1));
  g.setAttribute('info', new THREE.Float32BufferAttribute(acc.info, 2));
  const big = acc.pos.length / 3 > 65535;
  g.setIndex(big ? new THREE.Uint32BufferAttribute(acc.index, 1) : new THREE.Uint16BufferAttribute(acc.index, 1));
  g.computeBoundingSphere();
  return g;
}

export const newAcc = () => ({ pos: [], nor: [], col: [], pm: [], cv: [], info: [], index: [] });

export function buildProps(roomGroups) {
  propMaterial = makePropMaterial();
  const accs = ROOMS.map(() => newAcc());
  for (const p of PROPS) {
    const model = getModel(p.t) || boxModel(p.t);
    const room = roomAt(p.p[0], p.p[1]);
    if (room < 0) continue;
    const s = p.s || 1;
    _q.setFromAxisAngle(_v.set(0, 1, 0), (p.r || 0) * Math.PI / 180);
    _m4.compose(new THREE.Vector3(p.p[0], p.y || 0, p.p[1]), _q, _s.set(p.sx || s, p.sy || s, s));
    appendModel(accs[room], model, _m4, room, (x, z) => skyAt(x, z, room));
  }
  propGroups.length = 0;
  accs.forEach((acc, k) => {
    if (!acc.pos.length) { propGroups.push(null); return; }
    const mesh = new THREE.Mesh(accToGeometry(acc), propMaterial);
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.name = 'props:' + ROOMS[k].id;
    roomGroups[k].add(mesh);
    propGroups.push(null);
  });
}
