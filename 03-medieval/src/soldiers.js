// Jointed paper soldiers. Each type is one instanced mesh; every limb is a separate cut piece
// with a pin (pivot), swung in the vertex shader from per soldier animation data.
import * as THREE from 'three';
import { PaperBuilder, paperMaterial, rgb } from './paper.js';
import { T_INF, T_ARCH, T_CAV, T_CREW, PAL, UNIT } from './config.js';
import { M_DEAD, M_GONE, M_ROUT, M_FIGHT, R_FORMED, O_ATTACK } from './sim.js';
import { clamp } from './util.js';

const FIG = 0.5; // figure units to page units
const CAP = [720, 360, 160, 48];
const EDGE = rgb('#f3ead4');

// ---- the cut shapes (side view, facing +x, figure units) --------------------------------------
function circle(cx, cy, r, n = 8) {
  const p = [];
  for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; p.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); }
  return p;
}
function stick(x0, y0, x1, y1, w) {
  const dx = x1 - x0, dy = y1 - y0, l = Math.hypot(dx, dy);
  const nx = (-dy / l) * w / 2, ny = (dx / l) * w / 2;
  return [[x0 + nx, y0 + ny], [x0 - nx, y0 - ny], [x1 - nx, y1 - ny], [x1 + nx, y1 + ny]];
}
function tipAt(x0, y0, x1, y1, len, w) {
  const dx = x1 - x0, dy = y1 - y0, l = Math.hypot(dx, dy);
  const ux = dx / l, uy = dy / l, nx = -uy, ny = ux;
  return [[x1 + nx * w, y1 + ny * w], [x1 - ux * 0.02, y1 - uy * 0.02], [x1 - nx * w, y1 - ny * w], [x1 + ux * len, y1 + uy * len]];
}

const LEG = [[-0.07, 0.47], [0.04, 0.47], [0.03, 0.08], [0.1, 0.04], [0.1, 0.0], [-0.06, 0.0], [-0.07, 0.08]];

// While LITE is set the pieces are cut as single flat faces: the cheap stand in that casts the
// soldiers' shadows (a third of the triangles, no sides, no back).
let LITE = false;
function addPiece(B, pts, t, z, color, meta) {
  B.slab(pts, [0, 0, z], [1, 0, 0], [0, 1, 0], t, color, EDGE, meta, LITE ? { noBack: true, noSides: true } : {});
}

function buildInfantry() {
  const B = new PaperBuilder();
  const hose = rgb('#3e2d22'), hose2 = rgb('#2f2219'), skin = rgb('#e8c59d'), steel = rgb('#8f989c');
  const gold = rgb(PAL.gold), wood = rgb('#7b5634');
  addPiece(B, LEG, 0.05, 0, hose2, { part: 2, pivot: [-0.01, 0.45] });
  addPiece(B, LEG, 0.05, 0.004, hose, { part: 1, pivot: [-0.01, 0.45] });
  addPiece(B, [[-0.14, 0.79], [0.12, 0.79], [0.15, 0.6], [0.19, 0.36], [0.05, 0.33], [-0.06, 0.35], [-0.19, 0.36], [-0.16, 0.6]], 0.065, 0, [1, 1, 1], { part: 0, kind: 1, shade: 1 });
  addPiece(B, [[-0.165, 0.5], [0.16, 0.5], [0.165, 0.455], [-0.17, 0.455]], 0.075, 0, gold, { part: 0, gold: 1 });
  addPiece(B, circle(0.035, 0.865, 0.085, 7), 0.07, 0, skin, { part: 5 });
  addPiece(B, [[-0.15, 0.885], [0.18, 0.885], [0.13, 0.92], [0.1, 0.995], [0.02, 1.03], [-0.07, 1.0], [-0.11, 0.92]], 0.078, 0, steel, { part: 5 });
  // spear arm
  const arm = { part: 3, pivot: [0.0, 0.74] };
  addPiece(B, [[-0.045, 0.785], [0.05, 0.785], [0.14, 0.6], [0.085, 0.56]], 0.085, 0, [1, 1, 1], Object.assign({ kind: 1, shade: 0.78 }, arm));
  addPiece(B, stick(-0.05, 0.3, 0.33, 1.32, 0.03), 0.04, 0.03, wood, arm);
  addPiece(B, tipAt(-0.05, 0.3, 0.33, 1.32, 0.15, 0.035), 0.045, 0.03, gold, Object.assign({ gold: 1 }, arm));
  // shield
  const sh = { part: 4, pivot: [0.02, 0.72] };
  addPiece(B, [[0.04, 0.775], [0.26, 0.775], [0.26, 0.6], [0.21, 0.46], [0.15, 0.405], [0.09, 0.46], [0.04, 0.6]], 0.09, 0.005, gold, Object.assign({ gold: 1 }, sh));
  addPiece(B, [[0.06, 0.755], [0.24, 0.755], [0.24, 0.6], [0.2, 0.475], [0.15, 0.43], [0.1, 0.475], [0.06, 0.6]], 0.105, 0.005, [1, 1, 1], Object.assign({ kind: 1, shade: 0.9 }, sh));
  addPiece(B, [[0.08, 0.69], [0.15, 0.63], [0.22, 0.69], [0.22, 0.645], [0.15, 0.585], [0.08, 0.645]], 0.115, 0.005, gold, Object.assign({ gold: 1 }, sh));
  return B.build();
}

function buildArcher() {
  const B = new PaperBuilder();
  const hose = rgb('#4a3a26'), hose2 = rgb('#382b1c'), skin = rgb('#e8c59d'), leather = rgb('#6b4426');
  const gold = rgb(PAL.gold), wood = rgb('#8a5a32'), string = rgb('#efe6d0');
  addPiece(B, LEG, 0.05, 0, hose2, { part: 2, pivot: [-0.01, 0.45] });
  addPiece(B, LEG, 0.05, 0.004, hose, { part: 1, pivot: [-0.01, 0.45] });
  addPiece(B, [[-0.21, 0.86], [-0.13, 0.885], [-0.06, 0.55], [-0.14, 0.53]], 0.05, -0.005, leather, { part: 0 });
  addPiece(B, [[-0.23, 0.9], [-0.19, 0.95], [-0.15, 0.9], [-0.13, 0.88], [-0.2, 0.86]], 0.05, -0.005, rgb(PAL.vellum), { part: 0 });
  addPiece(B, [[-0.13, 0.78], [0.12, 0.78], [0.14, 0.56], [0.17, 0.38], [-0.16, 0.38], [-0.14, 0.56]], 0.065, 0, [1, 1, 1], { part: 0, kind: 1, shade: 0.95 });
  addPiece(B, [[-0.15, 0.52], [0.15, 0.52], [0.155, 0.48], [-0.155, 0.48]], 0.075, 0, leather, { part: 0 });
  addPiece(B, circle(0.04, 0.865, 0.08, 7), 0.07, 0, skin, { part: 5 });
  addPiece(B, [[-0.13, 0.82], [-0.11, 0.95], [-0.03, 1.0], [0.07, 0.985], [0.13, 0.92], [0.1, 0.9], [0.02, 0.94], [-0.05, 0.84], [-0.08, 0.76]], 0.078, 0, [1, 1, 1], { part: 5, kind: 1, shade: 0.7 });
  const arm = { part: 3, pivot: [0.02, 0.74] };
  addPiece(B, [[0.0, 0.77], [0.05, 0.795], [0.27, 0.73], [0.26, 0.69]], 0.085, 0, [1, 1, 1], Object.assign({ kind: 1, shade: 0.78 }, arm));
  // the bow: a bent stave and its string
  const bow = [];
  for (let i = 0; i <= 6; i++) { const a = -1.2 + (i / 6) * 2.4; bow.push([0.25 + Math.cos(a) * 0.12, 0.71 + Math.sin(a) * 0.32]); }
  for (let i = 6; i >= 0; i--) { const a = -1.2 + (i / 6) * 2.4; bow.push([0.25 + Math.cos(a) * 0.09, 0.71 + Math.sin(a) * 0.3]); }
  addPiece(B, bow, 0.04, 0.03, wood, arm);
  addPiece(B, stick(0.29, 1.0, 0.29, 0.42, 0.012), 0.02, 0.03, string, arm);
  const sarm = { part: 4, pivot: [0.0, 0.74] };
  addPiece(B, [[-0.03, 0.78], [0.03, 0.795], [0.2, 0.735], [0.19, 0.7]], 0.09, -0.002, [1, 1, 1], Object.assign({ kind: 1, shade: 0.7 }, sarm));
  return B.build();
}

function buildKnight() {
  const B = new PaperBuilder();
  const gold = rgb(PAL.gold), steel = rgb('#9aa2a6'), wood = rgb('#7b5634');
  const hoof = rgb('#2a1d14');
  // far legs first (darker), near legs last
  const leg = (x, part, shade) => {
    addPiece(B, [[x - 0.045, 0.66], [x + 0.045, 0.66], [x + 0.04, 0.12], [x + 0.06, 0.02], [x + 0.06, 0.0], [x - 0.05, 0.0], [x - 0.04, 0.12]], 0.05, part === 7 || part === 9 ? -0.01 : 0.01, [1, 1, 1], { part, pivot: [x, 0.64], kind: 2, shade });
  };
  leg(0.33, 7, 0.65); leg(-0.27, 9, 0.65);
  leg(0.26, 6, 0.95); leg(-0.34, 8, 0.95);
  addPiece(B, [[-0.5, 0.86], [-0.56, 0.72], [-0.62, 0.5], [-0.54, 0.54], [-0.47, 0.72]], 0.05, -0.005, [1, 1, 1], { part: 11, pivot: [-0.48, 0.82], kind: 2, shade: 0.55 });
  addPiece(B, [[-0.48, 0.64], [-0.44, 0.8], [-0.2, 0.86], [0.2, 0.86], [0.34, 0.94], [0.43, 1.13], [0.51, 1.2], [0.6, 1.14], [0.69, 1.02], [0.63, 0.97], [0.52, 1.0], [0.47, 0.86], [0.39, 0.66], [0.2, 0.58], [-0.3, 0.58]], 0.07, 0, [1, 1, 1], { part: 0, kind: 2, shade: 1 });
  // the caparison: team cloth with a scalloped hem
  const cap = [[-0.5, 0.82], [-0.2, 0.9], [0.18, 0.9], [0.36, 0.97], [0.45, 0.8], [0.41, 0.5]];
  for (let i = 0; i <= 8; i++) { const x = 0.41 - i * 0.115; cap.push([x, i % 2 ? 0.52 : 0.44]); }
  addPiece(B, cap, 0.085, 0, [1, 1, 1], { part: 0, kind: 1, shade: 1 });
  addPiece(B, [[-0.07, 0.68], [0.0, 0.76], [0.07, 0.68], [0.0, 0.6]], 0.095, 0, gold, { part: 0, gold: 1 });
  // rider
  const rider = { part: 10, pivot: [0, 0.9] };
  addPiece(B, [[-0.12, 1.33], [0.1, 1.33], [0.12, 1.12], [0.1, 0.93], [-0.12, 0.93], [-0.14, 1.12]], 0.075, 0.004, [1, 1, 1], Object.assign({ kind: 1, shade: 0.95 }, rider));
  addPiece(B, [[-0.04, 0.96], [0.09, 0.96], [0.12, 0.72], [0.17, 0.66], [0.05, 0.66], [0.02, 0.82]], 0.09, 0.004, steel, rider);
  addPiece(B, [[-0.075, 1.32], [0.09, 1.32], [0.1, 1.47], [0.0, 1.505], [-0.085, 1.465]], 0.085, 0.004, steel, rider);
  addPiece(B, [[0.03, 1.41], [0.1, 1.41], [0.1, 1.395], [0.03, 1.395]], 0.09, 0.004, rgb('#1a120c'), rider);
  addPiece(B, [[-0.04, 1.49], [0.03, 1.5], [-0.1, 1.66], [-0.2, 1.63], [-0.12, 1.56]], 0.06, 0.004, [1, 1, 1], Object.assign({ kind: 1, shade: 1.15 }, rider));
  addPiece(B, [[0.05, 1.27], [0.21, 1.27], [0.21, 1.12], [0.13, 1.02], [0.05, 1.12]], 0.105, 0.006, [1, 1, 1], Object.assign({ kind: 1, shade: 0.85 }, rider));
  addPiece(B, [[0.07, 1.21], [0.13, 1.16], [0.19, 1.21], [0.19, 1.17], [0.13, 1.12], [0.07, 1.17]], 0.115, 0.006, gold, Object.assign({ gold: 1 }, rider));
  // lance arm
  const arm = { part: 3, pivot: [0.0, 1.25] };
  addPiece(B, [[-0.02, 1.29], [0.05, 1.31], [0.19, 1.19], [0.15, 1.15]], 0.095, 0.004, [1, 1, 1], Object.assign({ kind: 1, shade: 0.75 }, arm));
  addPiece(B, stick(-0.35, 1.08, 1.05, 1.46, 0.035), 0.04, 0.035, wood, arm);
  addPiece(B, tipAt(-0.35, 1.08, 1.05, 1.46, 0.13, 0.03), 0.045, 0.035, gold, Object.assign({ gold: 1 }, arm));
  addPiece(B, [[0.8, 1.42], [0.93, 1.455], [0.76, 1.56]], 0.03, 0.036, [1, 1, 1], Object.assign({ kind: 1, shade: 1.1 }, arm));
  return B.build();
}

function buildCrew() {
  const B = new PaperBuilder();
  const hose = rgb('#4a3a26'), hose2 = rgb('#382b1c'), skin = rgb('#e8c59d'), tunic = rgb('#8a6a46');
  const wood = rgb('#7b5634'), dark = rgb('#4b3220');
  addPiece(B, LEG, 0.05, 0, hose2, { part: 2, pivot: [-0.01, 0.45] });
  addPiece(B, LEG, 0.05, 0.004, hose, { part: 1, pivot: [-0.01, 0.45] });
  addPiece(B, [[-0.14, 0.78], [0.12, 0.78], [0.16, 0.56], [0.18, 0.38], [-0.17, 0.38], [-0.15, 0.56]], 0.065, 0, tunic, { part: 0 });
  addPiece(B, circle(0.035, 0.865, 0.082, 7), 0.07, 0, skin, { part: 5 });
  addPiece(B, [[-0.12, 0.85], [-0.1, 0.95], [-0.02, 0.99], [0.08, 0.97], [0.12, 0.91], [0.0, 0.93], [-0.06, 0.82]], 0.078, 0, [1, 1, 1], { part: 5, kind: 1, shade: 0.8 });
  const arm = { part: 3, pivot: [0.0, 0.74] };
  addPiece(B, [[-0.04, 0.78], [0.05, 0.785], [0.15, 0.62], [0.1, 0.58]], 0.085, 0, tunic, arm);
  addPiece(B, stick(0.12, 0.6, 0.12, 1.02, 0.035), 0.04, 0.03, wood, arm);
  addPiece(B, [[0.04, 1.0], [0.22, 1.0], [0.22, 1.1], [0.04, 1.1]], 0.06, 0.03, dark, arm);
  return B.build();
}

// ---- the shader -------------------------------------------------------------------------------
const VERT_HEAD = /* glsl */`
  attribute float aPart;
  attribute vec2 aPivot;
  attribute vec4 iAnim;
  attribute vec4 iLook;
  uniform float uTime;
  uniform float uKind;
  varying vec4 vLook;
  vec2 rot2(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
  float atkCurve(float u) {
    if (u <= 0.0) return 0.0;
    if (u < 0.45) return 0.55 * smoothstep(0.0, 0.45, u);
    if (u < 0.6) return mix(0.55, -1.15, (u - 0.45) / 0.15);
    return mix(-1.15, 0.0, smoothstep(0.6, 1.0, u));
  }
  float partAngle() {
    float ph = iAnim.x, wa = iAnim.y, at = atkCurve(iAnim.z), aim = iAnim.w;
    float pose = iLook.w;
    float s = sin(ph);
    int p = int(aPart + 0.5);
    float a = 0.0;
    bool rout = pose > 0.5 && pose < 1.5;
    bool cheer = pose > 1.5;
    if (p == 1) a = s * 0.62 * wa;
    else if (p == 2) a = -s * 0.62 * wa;
    else if (p == 3) {
      if (uKind < 0.5) a = at - s * 0.06 * wa;                       // spear
      else if (uKind < 1.5) a = aim * 0.75 - at * 0.25 + s * 0.05 * wa; // bow raised to loose
      else if (uKind < 2.5) a = 0.5 * (1.0 - aim) + at * 0.32;        // lance couched when charging
      else a = at * 1.2 + s * 0.2 * wa;                               // mallet
      if (rout) a = 2.0 + 0.25 * sin(uTime * 9.0 + ph);
      if (cheer) a = 1.25 + 0.5 * sin(uTime * 11.0 + ph * 3.0);
    } else if (p == 4) {
      a = -s * 0.12 * wa;
      if (uKind > 0.5 && uKind < 1.5) a = aim * 0.6;
      if (rout) a = 1.6;
    } else if (p >= 6 && p <= 9) {
      float o = p == 6 ? 0.0 : p == 7 ? 0.7 : p == 8 ? 3.14 : 3.84;
      a = sin(ph + o) * 0.7 * wa + (1.0 - wa) * 0.0;
    } else if (p == 11) {
      a = 0.2 * sin(ph * 0.5 + uTime * 2.0) * (0.4 + wa);
    }
    return a;
  }
  vec3 animate(vec3 pos, float a) {
    vec3 q = pos;
    q.xy = aPivot + rot2(pos.xy - aPivot, a);
    int p = int(aPart + 0.5);
    if (uKind > 1.5 && uKind < 2.5 && (p == 10 || p == 3)) q.y += 0.03 * sin(iAnim.x * 2.0) * iAnim.y;
    return q;
  }
`;

function soldierMaterial(kind, uniforms) {
  const mat = paperMaterial({
    key: 'soldier',
    roughness: 0.8,
    inkW: 0.006,
    inkAmt: 0.7,
    uniforms: Object.assign({ uKind: { value: kind } }, uniforms),
    vertexHead: VERT_HEAD,
    normalBody: `objectNormal.xy = rot2(objectNormal.xy, partAngle());`,
    vertexBody: `transformed = animate(transformed, partAngle()); vLook = iLook;`,
    fragmentHead: /* glsl */`
      uniform vec3 uTeam0; uniform vec3 uTeam1; uniform vec3 uCoat[5]; uniform vec3 uPaperWhite;
      varying vec4 vLook;`,
    colorBody: /* glsl */`
      if (vPaint.x > 0.5 && vPaint.x < 1.5) paperCol = mix(uTeam0, uTeam1, vLook.x) * vPaint.y;
      else if (vPaint.x > 1.5) {
        int ci = int(floor(vLook.y * 4.99));
        vec3 coat = ci == 0 ? uCoat[0] : ci == 1 ? uCoat[1] : ci == 2 ? uCoat[2] : ci == 3 ? uCoat[3] : uCoat[4];
        paperCol = coat * vPaint.y;
      }
      float hit = vLook.z < 1.0 ? vLook.z : 0.0;
      float dead = clamp(vLook.z - 1.0, 0.0, 1.0);
      paperCol = mix(paperCol, uPaperWhite, hit * 0.75);
      // the fallen fade into the page like an old drawing: only their inked lines stay
      float lum = dot(paperCol, vec3(0.3, 0.55, 0.15));
      vec3 faded = mix(vec3(0.80, 0.72, 0.55), vec3(lum) * vec3(0.95, 0.8, 0.6), 0.35);
      paperCol = mix(paperCol, faded, dead * 0.9);
    `,
  });
  return mat;
}

function depthMaterial(kind, uniforms) {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uniforms.uTime;
    sh.uniforms.uKind = { value: kind };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + VERT_HEAD)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n transformed = animate(transformed, partAngle()); vLook = iLook;');
  };
  m.customProgramCacheKey = () => 'soldier-depth';
  return m;
}

// ---- the layer ---------------------------------------------------------------------------------
export class SoldierLayer {
  constructor(scene, sim, world) {
    this.sim = sim;
    this.world = world;
    this.uniforms = {
      uTime: { value: 0 },
      uTeam0: { value: new THREE.Color(PAL.lapis) },
      uTeam1: { value: new THREE.Color(PAL.vermilion) },
      uPaperWhite: { value: new THREE.Color('#fff8e8') },
      uCoat: { value: ['#efe6d2', '#8a5a36', '#3d2f26', '#b8b0a0', '#a5653a'].map((c) => new THREE.Color(c)) },
    };
    const geos = [buildInfantry(), buildArcher(), buildKnight(), buildCrew()];
    LITE = true;
    const lite = [buildInfantry(), buildArcher(), buildKnight(), buildCrew()];
    LITE = false;
    const proxyMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, colorWrite: false });
    this.meshes = [];
    this.shadows = [];
    this.maps = [];
    this.anim = [];
    this.look = [];
    for (let t = 0; t < 4; t++) {
      const geo = geos[t];
      const cap = CAP[t];
      const anim = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
      const look = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
      anim.setUsage(THREE.DynamicDrawUsage); look.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('iAnim', anim);
      geo.setAttribute('iLook', look);
      const mesh = new THREE.InstancedMesh(geo, soldierMaterial(t, this.uniforms), cap);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.count = 0;
      scene.add(mesh);
      // the shadow stand in shares every per soldier buffer and lives only on the shadow layer
      const lg = lite[t];
      lg.setAttribute('iAnim', anim);
      lg.setAttribute('iLook', look);
      const sh = new THREE.InstancedMesh(lg, proxyMat, cap);
      sh.instanceMatrix = mesh.instanceMatrix;
      sh.customDepthMaterial = depthMaterial(t, this.uniforms);
      sh.castShadow = true;
      sh.frustumCulled = false;
      sh.count = 0;
      sh.layers.set(1);
      scene.add(sh);
      this.shadows.push(sh);
      this.meshes.push(mesh);
      this.anim.push(anim);
      this.look.push(look);
      this.maps.push(new Int32Array(cap));
    }
    this.counts = [0, 0, 0, 0];
    this.flip = new Float32Array(1200);
    this.lastN = -1;
    this.lastRegs = null;
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._p = new THREE.Vector3();
    this._s = new THREE.Vector3();
    this.tris = geos.map((g) => g.attributes.position.count / 3);
  }

  remap() {
    const s = this.sim;
    this.counts.fill(0);
    for (let i = 0; i < s.n; i++) {
      const t = s.type[i];
      if (this.counts[t] < CAP[t]) this.maps[t][this.counts[t]++] = i;
      // start facing the right way without a flip
      this.flip[i] = -1;
    }
    for (let t = 0; t < 4; t++) this.meshes[t].count = this.shadows[t].count = this.counts[t];
    this.lastN = s.n;
    this.lastRegs = s.regs;
  }

  update(game, view, time) {
    const s = this.sim, W = this.world;
    if (s.n !== this.lastN || s.regs !== this.lastRegs || s._deployStamp !== this.stamp) { this.stamp = s._deployStamp; this.remap(); }
    this.uniforms.uTime.value = time;
    const camYaw = view.yaw;
    const crx = Math.cos(camYaw), crz = -Math.sin(camYaw);
    const m = this._m, q = this._q, e = this._e, p = this._p, sc = this._s;
    const stand = game.stand;
    const hideAll = game.sub === 'turn' && game.swapped && game.turnT < 0 && false;
    const dtFlip = 1 / 60;
    const turning = game.sub === 'turn';
    const swapped = game.swapped;
    const tT = game.turnT;
    for (let t = 0; t < 4; t++) {
      const map = this.maps[t], n = this.counts[t];
      const mat = this.meshes[t].instanceMatrix.array;
      const A = this.anim[t].array, L = this.look[t].array;
      const u = UNIT[t];
      for (let k = 0; k < n; k++) {
        const i = map[k];
        const mode = s.mode[i];
        const R = s.regs[s.reg[i]];
        // which way the cut out shows: flip through edge on when the facing crosses over
        const fx = s.face[i * 2], fz = s.face[i * 2 + 1];
        const side = fx * crx + fz * crz;
        const want = side >= 0 ? 0 : Math.PI;
        let f = this.flip[i];
        if (f < 0) f = want;
        else if (mode !== M_DEAD && mode !== M_GONE && Math.abs(side) > 0.12) {
          const d = want - f;
          f += Math.sign(d) * Math.min(Math.abs(d), dtFlip * 9.5);
        }
        this.flip[i] = f;
        let fall = 0, lean = 0, scale = FIG * s.size[i], lift = 0;
        const walk = s.walk[i], wa = s.walkAmt[i];
        if (mode === M_DEAD || mode === M_GONE) {
          const dt = s.deadT[i];
          const k2 = clamp(dt / 0.38, 0, 1);
          const ease = k2 * k2;
          fall = -s.fall[i] * 1.5708 * ease;
          lift = Math.sin(k2 * Math.PI) * 0.05;
          if (mode === M_GONE) scale *= Math.max(0, 1 - dt * 2.5);
          // after a while the fallen sink into the paper
          else if (dt > 14) { scale *= Math.max(0, 1 - (dt - 14) / 3); lift -= (dt - 14) * 0.01; }
        } else {
          lean = -0.1 * wa * (mode === M_ROUT ? 1.8 : 1) - (s.atkT[i] > 0.25 && s.atkT[i] < 0.4 ? 0.12 : 0);
          lift = Math.abs(Math.sin(walk)) * 0.02 * wa;
          if (s.cheer[i] > 0) lift += Math.max(0, Math.sin(time * 9 + s.seed[i] * 20)) * 0.12;
        }
        // folding flat into the page between spreads
        if (stand < 1) {
          const delay = (Math.abs(s.x[i]) / 16) * 0.35;
          const st = clamp((stand - delay) / (1 - 0.35 + 1e-3) * 1.0 + (stand >= 1 ? 1 : 0), 0, 1);
          fall = Math.min(fall, -1.5708 * (1 - st));
          if (turning && swapped && tT < 3.0 && stand <= 0) scale = 0;
        }
        const y = W.height(s.x[i], s.z[i]) + s.perch[i] + lift;
        p.set(s.x[i], y, s.z[i]);
        e.set(fall, camYaw + f, lean, 'YXZ');
        q.setFromEuler(e);
        sc.set(scale, scale, scale);
        m.compose(p, q, sc);
        m.toArray(mat, k * 16);
        // animation channels
        const o = k * 4;
        A[o] = walk;
        A[o + 1] = mode === M_DEAD || mode === M_GONE ? 0 : wa;
        A[o + 2] = s.atkT[i] >= 0 ? clamp(s.atkT[i] / 0.55, 0, 1) : 0;
        let aim = 0;
        if (t === T_ARCH) aim = R.fireTarget && R.state === R_FORMED && mode !== M_FIGHT ? (s.fireDelay[i] >= 0 ? 1 : 0.55) : 0;
        else if (t === T_CAV) aim = R.order === O_ATTACK && R.run ? 1 : wa > 0.8 ? 0.6 : 0;
        A[o + 3] = aim;
        L[o] = s.team[i];
        L[o + 1] = s.seed[i];
        const dead = mode === M_DEAD || mode === M_GONE ? 1 + clamp((s.deadT[i] - 0.5) / 3, 0, 1) : 0;
        L[o + 2] = dead > 0 ? dead : clamp(s.flash[i] / 0.22, 0, 1);
        L[o + 3] = mode === M_ROUT ? 1 : s.cheer[i] > 0 ? 2 : 0;
      }
      this.meshes[t].instanceMatrix.needsUpdate = true;
      this.anim[t].needsUpdate = true;
      this.look[t].needsUpdate = true;
    }
  }
}
