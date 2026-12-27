// The hard surface material system. Every machine, gun, glove, prop and moving arena part is one geometry whose
// vertex colour carries (ambient occlusion, edge convexity, material id). The shader turns the id into paint,
// bare steel, polymer, copper, glass or glow, wears paint off convex edges, packs grime into cavities and adds
// object space scratches. Instances carry (hit flash, glow, heat, damage) so one draw call can show many states.

import * as THREE from 'three';
import { foundryMaterial } from './shaderlib.js';

// id: [r, g, b (sRGB hex), roughness, metalness, emissive, wearable]
export const PAL = [
  [0x2b343e, 0.5, 0.55, 0, 1], // 0 painted steel, blue grey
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
varying vec3 vObjPos;
varying vec3 vObjN;
varying vec4 vInst;
`;
const KIT_VDECL = /* glsl */`
varying vec3 vObjPos;
varying vec3 vObjN;
varying vec4 vInst;
#ifdef USE_INSTANCING
attribute vec4 iParams;
#endif
`;
const KIT_VERT = /* glsl */`
vObjPos = position;
vObjN = normal;
#ifdef USE_INSTANCING
vInst = iParams;
#else
vInst = vec4(0.0);
#endif
`;
const KIT_COLOR = /* glsl */`
float kAO = vColor.r;
float kEdge = vColor.g;
int kId = int(vColor.b * 16.0);
vec4 kP = uPal[kId];
vec4 kP2 = uPal2[kId];
// triplanar grime in object space
vec3 tw = abs(normalize(vObjN)); tw = pow(tw, vec3(4.0)); tw /= (tw.x + tw.y + tw.z);
vec3 op = vObjPos * uGrimeScale;
vec4 g = texture2D(tGrime, op.yz) * tw.x + texture2D(tGrime, op.xz) * tw.y + texture2D(tGrime, op.xy) * tw.z;
float wear = kP2.z * smoothstep(0.58, 0.8, kEdge + (g.y - 0.5) * 0.5 + g.x * 0.3);
vec3 kAlb = mix(kP.rgb, vec3(0.62, 0.64, 0.67), wear);
float cav = smoothstep(0.5, 0.3, kEdge);
kAlb *= 1.0 - cav * 0.45 - g.w * 0.12;
kAlb *= mix(0.92, 1.06, g.z);
kAlb *= mix(0.35, 1.0, kAO);
// damage darkening (instance w) and soot
kAlb *= 1.0 - vInst.w * 0.5 * (0.5 + g.y);
diffuseColor.rgb = kAlb;
float kRough = clamp(kP.a + (g.y - 0.5) * 0.25 - g.x * 0.25 + cav * 0.15 - wear * 0.15, 0.04, 1.0);
float kMetal = mix(kP2.x, 1.0, wear);
`;
const KIT_ROUGH = `float roughnessFactor = kRough;`;
const KIT_METAL = `float metalnessFactor = kMetal;`;
const KIT_EMIS = /* glsl */`
{
  float em = kP2.y;
  vec3 ec = kP.rgb;
  if (kId == 7) em *= 0.35 + vInst.y * 2.2;
  if (kId == 6) em *= 0.6 + vInst.y * 0.6 + uGlow;
  if (kId == 12) { float h = max(uHeat, vInst.z); em = h * h * 7.0; ec = mix(vec3(0.6, 0.05, 0.0), vec3(1.0, 0.55, 0.15), h); ec = mix(ec, vec3(1.0, 0.9, 0.7), h * h * h); }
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
  });
  mat.userData.uniforms = uniforms;
  foundryMaterial(mat, {
    key: 'kit' + (opts.key || ''), uniforms,
    vertDecl: KIT_VDECL, vert: KIT_VERT, fragDecl: KIT_DECL,
    color: '', rough: KIT_ROUGH, metal: KIT_METAL, emissive: KIT_EMIS,
    onShader: (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>\n', '').replace('#include <roughnessmap_fragment>', KIT_ROUGH);
      // color decode goes right after map_fragment
      sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n' + KIT_COLOR);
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
