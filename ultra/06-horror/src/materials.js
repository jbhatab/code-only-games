// Surface materials: three's standard PBR material, patched with storm light through each room's
// windows (solved per pixel), lightning bounce, world space water stains, peeling paper, dust and wet floors.
import * as THREE from 'three';
import { HOLES } from './decay.js';
import { ROOMS, DOORS, PROPS } from './layout.js';
import { windows, doors, GW, GH, kind, idx, roomAt } from './world.js';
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
  uRoomAmb: { value: [] },
  uMB: { value: new THREE.Vector4(0, -50, 0, 0) },
  // coloured light sources the shaders sum by hand (diffuse only): the red velvet curtains throwing back the
  // moonlight that reaches them, and the candles left burning on the tables (x, y, z, room) and (r, g, b, kind)
  uBL: { value: [] }, uBC: { value: [] }, uBR: { value: Array.from({ length: 32 }, () => new THREE.Vector2()) },
  // open doorways into a lit room: each sends a soft cold light into the darker room (centre and receiving room),
  // (normal x, normal z, strength, 0); filled every frame for the doors near you
  uDL: { value: Array.from({ length: 12 }, () => new THREE.Vector4(0, -99, 0, -9)) },
  uDC: { value: Array.from({ length: 12 }, () => new THREE.Vector4()) },
  uDR: { value: Array.from({ length: 32 }, () => new THREE.Vector2()) },
  uMBCol: { value: new THREE.Vector3() },
  uPower: { value: 0 },
  uMoonRoom: { value: -1 },
  // the holes in the ceilings (x, z, radius, room)
  uHoles: { value: HOLES.slice(0, 24).map(h => new THREE.Vector4(h.x, h.z, h.r, h.k)).concat(Array.from({ length: Math.max(0, 24 - HOLES.length) }, () => new THREE.Vector4(-99, -99, 0.01, -1))) },
  uHoleN: { value: Math.min(24, HOLES.length) },
  // the chandeliers (x, z, ceiling height, size): a century of candles and gas smoked the ceiling over each
  uChand: { value: PROPS.filter(p => p.t === 'chandelier').slice(0, 4).map(p => new THREE.Vector4(p.p[0], p.p[1], 0, p.s || 1))
    .concat(Array.from({ length: 4 }, () => new THREE.Vector4(-99, -99, 0, 0))).slice(0, 4) },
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
      // the same numbers for the volumetric pass, plus the room's rectangle
      const r = ROOMS[k];
      w.uA = A[A.length - 1]; w.uB = B[B.length - 1]; w.uC = C[C.length - 1];
      w.uR = new THREE.Vector4(r.r[0], r.r[1], r.r[2], r.r[3]);
      w.L = L;
    }
    RW.push(new THREE.Vector2(start, cnt));
  }
  while (A.length < 28) { A.push(new THREE.Vector4()); B.push(new THREE.Vector4(0, 0, 1, 1)); C.push(new THREE.Vector4(0, 1, 0, 0)); }
  U.uWinA.value = A; U.uWinB.value = B; U.uWinC.value = C; U.uRoomWin.value = RW;
  roomAmbient();
  colourSources();
}

// the tables whose candles are still burning: somebody lights them every night, as if for a dance
export const LIT_CANDLES = [];

// the coloured sources sorted by room, each room's run found from uBR, so a pixel only ever looks at its own
const CANDLE_BASE = [];
function colourSources() {
  const src = [];
  LIT_CANDLES.length = 0;
  PROPS.filter(p => p.t === 'roundTable' && !p.s && [14, 15].includes(roomAt(p.p[0], p.p[1])))
    .filter((p, i) => i % 4 !== 2).forEach(p => LIT_CANDLES.push([p.p[0] + 0.15, 1.1, p.p[1] + 0.1, roomAt(p.p[0], p.p[1])]));
  // the curtains, a pair to each window taken as one broad red source between them
  const cur = [];
  for (const p of PROPS) {
    if (p.t !== 'curtain') continue;
    const [x, z] = p.p;
    // the side of the curtain that faces into its room
    const k0 = roomAt(x, z + 0.45), k1 = roomAt(x, z - 0.45);
    const k = k0 >= 0 ? k0 : k1;
    if (k < 0) continue;
    cur.push({ x, z: z + (k0 >= 0 ? 0.3 : -0.3), k, big: p.sy > 1.5, used: false });
  }
  for (const c of cur) {
    if (c.used) continue;
    c.used = true;
    const mate = cur.find(o => !o.used && o.k === c.k && Math.abs(o.z - c.z) < 0.2 && Math.abs(o.x - c.x) < 3.2);
    let x = c.x, n = 1;
    if (mate) { mate.used = true; x = (c.x + mate.x) / 2; n = 2; }
    const sz = (c.big ? 1.6 : 1.2) * (n === 2 ? 1.15 : 1);
    src.push([c.k, new THREE.Vector4(x, c.big ? 1.6 : 1.2, c.z, c.k), new THREE.Vector4(0.42 * n * 0.62, 0.03 * n * 0.62, 0.036 * n * 0.62, sz)]);
  }
  for (const [x, y, z, k] of LIT_CANDLES) src.push([k, new THREE.Vector4(x, y, z, k), new THREE.Vector4(0.2, 0.078, 0.022, -1)]);
  src.sort((a, b) => a[0] - b[0]);
  const L = [], C = [];
  CANDLE_BASE.length = 0;
  for (const r of U.uBR.value) r.set(0, 0);
  for (const [k, l, c] of src) {
    if (L.length >= 24) break;
    const R = U.uBR.value[k];
    if (R.y === 0) R.x = L.length;
    if (R.y >= 8) continue;
    R.y++;
    if (c.w < 0) CANDLE_BASE.push([L.length, c.x, c.y, c.z, l.x, l.z]);
    L.push(l); C.push(c);
  }
  while (L.length < 24) { L.push(new THREE.Vector4(0, -99, 0, -9)); C.push(new THREE.Vector4(0, 0, 0, 0)); }
  U.uBL.value = L; U.uBC.value = C;
}

// the candle flames flicker: worked out once a frame here rather than in every pixel
export function flickerCandles(t) {
  const C = U.uBC.value;
  for (const [i, r, g, b, x, z] of CANDLE_BASE) {
    const f = 0.86 + 0.09 * Math.sin(t * 11 + x * 7) + 0.05 * Math.sin(t * 23 + z * 3);
    C[i].set(r * f, g * f, b * f, -1);
  }
}

// one light probe per room: the moonlight that comes in through its windows lands on the floor and bounces round the
// whole room, so each room gets a fill in proportion to its window area over its surface area, a little stronger on
// the side facing the windows and on what faces down to the lit floor; rooms with no window of their own get what
// spills in through their doorways; nothing is ever black, only deep blue grey
function roomAmbient() {
  const amb = ROOMS.map((r, k) => {
    const w = r.r[2] - r.r[0], d = r.r[3] - r.r[1], h = r.h;
    const surf = 2 * w * d + 2 * h * (w + d);
    let a = 0, dx = 0, dz = 0;
    for (const win of windows) {
      if (win.room !== k) continue;
      const area = (win.top - win.sill) * win.width * (win.frosted ? 0.35 : 1) * (win.wall === 's' ? 1 : 0.7);
      a += area; dx -= win.L.x * area; dz -= win.L.z * area;
    }
    return { a: a / surf, own: a / surf, dx, dz };
  });
  for (let it = 0; it < 3; it++) {
    const nx = amb.map((o) => o.a);
    for (const d of doors) {
      const [p, q] = d.rooms;
      if (p < 0 || q < 0) continue;
      nx[p] = Math.max(nx[p], amb[q].a * 0.5); nx[q] = Math.max(nx[q], amb[p].a * 0.5);
    }
    nx.forEach((v, k) => { amb[k].a = v; });
  }
  U.uRoomAmb.value = amb.map((o) => {
    const l = Math.hypot(o.dx, o.dz);
    // w: how much of the room's fill comes through its own windows (the rest spills in through its doorways)
    return new THREE.Vector4(Math.min(0.11, 1.5 * o.a) + 0.03, l ? o.dx / l : 0, l ? o.dz / l : 0, o.a > 0 ? Math.min(1, o.own / o.a) : 0);
  });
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
    // how close the nearest wall is (within a metre): grit and dust pile up against them
    let best = 9;
    for (let dj = -4; dj <= 4; dj++) for (let di = -4; di <= 4; di++) {
      const ii = i + di, jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= W || jj >= H) continue;
      const k = kind[idx(ii, jj)];
      if (k === 0 || k === 3) best = Math.min(best, Math.hypot(di, dj) * 0.25);
    }
    data[(j * W + i) * 4 + 1] = Math.round(Math.max(0, 1 - best / 1.0) * 255);
    data[(j * W + i) * 4 + 3] = 255;
  }
  // where people walked for eighty years: worn paths between every pair of doors of a room
  for (let k = 0; k < ROOMS.length; k++) {
    const [x0, z0, x1, z1] = ROOMS[k].r;
    const pts = [];
    for (const d of DOORS) {
      const [dx, dz] = d.at;
      if (dx < x0 - 0.6 || dx > x1 + 0.6 || dz < z0 - 0.6 || dz > z1 + 0.6) continue;
      pts.push([Math.min(x1 - 0.4, Math.max(x0 + 0.4, dx)), Math.min(z1 - 0.4, Math.max(z0 + 0.4, dz))]);
    }
    if (pts.length === 1) pts.push([(x0 + x1) / 2, (z0 + z1) / 2]);
    const segs = [];
    for (let a = 0; a < pts.length; a++) for (let b = a + 1; b < pts.length; b++) segs.push([pts[a], pts[b]]);
    const i0 = Math.floor(x0 / 0.25), i1 = Math.ceil(x1 / 0.25), j0 = Math.floor(z0 / 0.25), j1 = Math.ceil(z1 / 0.25);
    for (let j = Math.max(0, j0); j < Math.min(H, j1); j++) for (let i = Math.max(0, i0); i < Math.min(W, i1); i++) {
      const x = (i + 0.5) * 0.25, z = (j + 0.5) * 0.25;
      let wv = 0;
      for (const [[ax, az], [bx, bz]] of segs) {
        // the path bows a little, as people cut corners
        const ex = bx - ax, ez = bz - az, L2 = ex * ex + ez * ez || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / L2));
        const bow = Math.sin(t * Math.PI) * 0.35;
        const px = ax + ex * t - ez / Math.sqrt(L2) * bow, pz = az + ez * t + ex / Math.sqrt(L2) * bow;
        const dd = Math.hypot(x - px, z - pz);
        wv = Math.max(wv, Math.exp(-dd * dd / (2 * 0.42 * 0.42)) * (0.6 + 0.4 * Math.sin(t * Math.PI)));
      }
      data[(j * W + i) * 4 + 2] = Math.max(data[(j * W + i) * 4 + 2], Math.round(wv * 255));
    }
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
#ifdef USE_MAP
  vMapUv = uv * uUvScale;
#endif
#ifdef USE_NORMALMAP
  vNormalMapUv = uv * uUvScale;
#endif
`;

export const FRAG_PARS = /* glsl */`
varying vec3 vWPos;
varying vec3 vWNrm;
varying float vSky;
flat varying int vRoom;
uniform float uMoon, uLightning, uTime, uGrimeAmt, uWetAmt, uPeel, uDust, uTile, uBlister, uCarpet, uPaint, uWTile, uBoards;
uniform vec3 uStorm;
uniform sampler2D uGrime;
uniform sampler2D uDetail;
uniform sampler2D uWet;
uniform vec4 uWinA[28];
uniform vec4 uWinB[28];
uniform vec4 uWinC[28];
uniform vec2 uRoomWin[20];
uniform vec4 uRoomAmb[20];
uniform vec4 uMB; uniform vec3 uMBCol;
uniform vec4 uBL[24]; uniform vec4 uBC[24]; uniform vec2 uBR[32]; uniform vec4 uDL[12]; uniform vec4 uDC[12]; uniform vec2 uDR[32];
uniform float uMoonRoom;
uniform vec4 uHoles[24];
uniform vec4 uChand[4];
uniform int uHoleN;
float hTexRough = 1.0;
float hWet = 0.0;
float hPeel = 0.0;
float hB = 0.0;
// a tilt of the normal in world space, for edges that are worked out exactly rather than by differencing hB
vec3 hN = vec3(0.0);
`;

const FRAG_GRIME = /* glsl */`
#ifdef USE_MAP
  hTexRough = sampledDiffuseColor.a;
  diffuseColor.a = opacity;
#endif
{
  vec3 base0 = diffuseColor.rgb;
  vec3 an = abs(vWNrm);
  vec2 gp = an.y > 0.6 ? vWPos.xz : (an.x > an.z ? vWPos.zy : vWPos.xy);
  vec4 g1 = texture2D(uGrime, gp * 0.083);
  vec4 g2 = texture2D(uGrime, gp * 0.29 + vec2(0.37, 0.71));
  vec4 g0 = texture2D(uGrime, gp * 0.031 + vec2(0.61, 0.13));
  float isWall = 1.0 - step(0.6, an.y);
  float ceilF = step(0.6, -vWNrm.y);
  // the A channel is drawn out in streaks for water running down walls; flat surfaces take round noise instead
  g0.a = mix(g0.a, g0.b * 0.85 + g1.r * 0.15, 1.0 - isWall);
  g1.a = mix(g1.a, g1.g, 1.0 - isWall);
  // how far gone this part of the hotel is: big zones, worst high up where the roof leaks and low where water stands
  float dmg = smoothstep(0.38, 0.72, g0.a * 0.75 + g1.r * 0.35 + isWall * smoothstep(2.2, 4.5, vWPos.y) * 0.18);
  float sf = g1.r * 0.65 + g2.g * 0.35;
  float leak = isWall * (smoothstep(1.8, 4.0, vWPos.y) * 0.2 + smoothstep(0.8, 0.0, vWPos.y) * 0.14) + ceilF * 0.02;
  float st = sf + leak + dmg * 0.08;
  float stain = smoothstep(0.56, 0.62, st) * (1.0 - ceilF * 0.9);
  float rim = smoothstep(0.03, 0.0, abs(st - 0.59)) * (1.0 - ceilF);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.6, 0.47, 0.32), stain * uGrimeAmt);
  diffuseColor.rgb *= 1.0 - rim * 0.45 * uGrimeAmt;
  // water run down from the cornice: long streaks with a tide line at the bottom
  float runX = texture2D(uGrime, vec2(gp.x * 0.7, gp.y * 0.04)).a;
  float runLen = max(uPaint, uWTile) > 0.5 ? 0.35 + 2.0 * g0.b : 1.2 + 2.6 * g0.b;
  float drip = isWall * smoothstep(0.58, 0.82, runX) * smoothstep(runLen - 0.4, runLen + 0.6, vWPos.y) * (0.5 + dmg);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.55, 0.45, 0.34), clamp(drip, 0.0, 1.0) * 0.55 * uGrimeAmt);
  float runFoot = isWall * smoothstep(0.58, 0.82, runX) * smoothstep(0.07, 0.0, abs(vWPos.y - runLen + 0.25)) * (0.5 + dmg);
  float runFoot2 = isWall * smoothstep(0.62, 0.86, runX) * smoothstep(0.05, 0.0, abs(vWPos.y - runLen - 0.2)) * (0.5 + dmg);
  diffuseColor.rgb *= 1.0 - clamp(runFoot + runFoot2 * 0.7, 0.0, 1.0) * 0.4 * uGrimeAmt;
  // rising damp: a dark band along the skirting with a salt tide line on top
  float dampH = 0.35 + 0.5 * g1.g;
  float damp = isWall * smoothstep(dampH + 0.05, dampH - 0.15, vWPos.y);
  float salt = isWall * smoothstep(0.035, 0.0, abs(vWPos.y - dampH)) * (0.4 + 0.6 * g2.r);
  diffuseColor.rgb *= 1.0 - damp * 0.35 * uGrimeAmt;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.4, 0.34), salt * 0.35 * uGrimeAmt);
  // paint and paper blister over damp: small domes, darker in their shadowed side, some burst
  float blb = texture2D(uGrime, gp * 5.7 + 0.17).b * 0.7 + texture2D(uGrime, gp * 1.9 + 0.6).g * 0.3;
  float blist = smoothstep(0.6, 0.74, blb) * clamp(dmg * 1.1 + smoothstep(dampH + 0.4, dampH, vWPos.y) * 0.8, 0.0, 1.0) * uBlister;
  float burst = smoothstep(0.72, 0.74, blb) * step(0.5, blist);
  hB += blist * 1.6 - burst * 2.2;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.18, 0.14), burst * 0.6);
  // painted walls: the gloss coat lets go first in small flakes, then the cream undercoat under it, down to the plaster
  if (uPaint > 0.5 && isWall > 0.5) {
    vec4 pa = texture2D(uGrime, gp * 3.3 + 0.41), pb = texture2D(uGrime, gp * 0.9 + 0.13);
    vec4 pd = texture2D(uDetail, gp * 0.37 + 0.2);
    float zone = clamp(dmg * 0.9 + smoothstep(2.0, 3.2, vWPos.y) * 0.25 + smoothstep(dampH + 0.5, dampH, vWPos.y) * 0.4, 0.0, 1.0);
    float pf = pa.b * 0.55 + pb.g * 0.3 + pd.b * 0.15 + zone * 0.18 - 0.012;
    float top = smoothstep(0.69, 0.695, pf);
    float under2 = smoothstep(0.75, 0.755, pf + pd.a * 0.04);
    float lip = smoothstep(0.675, 0.69, pf) * (1.0 - top);
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.12 + 0.02, lip * 0.5);
    vec3 pk = clamp(diffuseColor.rgb / max(base0, vec3(0.002)), 0.0, 1.3);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.46, 0.43, 0.34) * (0.8 + 0.3 * pb.r) * pk, top);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.27, 0.255, 0.22) * (0.75 + 0.35 * pa.g) * pk, under2);
    hB += (1.0 - top) * 0.9 + (1.0 - under2) * 0.5 + lip * 0.8;
    hPeel = max(hPeel, top * 0.6);
  }
  float corner0 = 0.0;
  #if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
    corner0 = isWall * smoothstep(0.92, 0.6, vColor.r);
  #endif
  // tiled walls, in the world: each tile its own glaze, the grout black with damp, some crazed, some cracked through,
  // a few fallen away to the mortar bed with its trowel ridges
  if (uWTile > 0.5 && isWall > 0.5) {
    float alongT = an.x > an.z ? vWPos.z : vWPos.x;
    vec2 tq = vec2(alongT / 0.15, vWPos.y / 0.075);
    float row = floor(tq.y); tq.x += mod(row, 2.0) * 0.5;
    vec2 ti = floor(tq), tf = fract(tq);
    float th = fract(sin(dot(ti + vec2(an.x * 17.0, 3.0), vec2(12.9898, 78.233))) * 43758.5453);
    float ed = min(min(tf.x, 1.0 - tf.x) * 0.15, min(tf.y, 1.0 - tf.y) * 0.075);
    float grout = smoothstep(0.0028, 0.0012, ed);
    vec4 tg = texture2D(uGrime, gp * 2.1 + 0.6);
    vec3 glaze = vec3(0.55, 0.54, 0.48) * (0.82 + 0.2 * fract(th * 7.31)) * (0.86 + 0.2 * tg.g);
    glaze = mix(glaze, glaze * vec3(0.92, 0.88, 0.78), smoothstep(0.4, 0.9, tg.r) * 0.6);
    float gdirt = clamp(0.2 + 0.55 * tg.b + damp * 0.6 + dmg * 0.3, 0.0, 1.0);
    vec3 gcol = mix(vec3(0.27, 0.26, 0.22), vec3(0.07, 0.065, 0.05), gdirt);
    // dirt creeps out of the grout onto the tile edges
    glaze *= 1.0 - smoothstep(0.012, 0.0, ed) * 0.3 * gdirt;
    vec4 tdt = texture2D(uDetail, gp * 0.9 + 0.3);
    glaze *= 1.0 - smoothstep(0.55, 0.62, tdt.a) * 0.35 * step(0.6, th);
    // a crack straight across a tile, one side a shade off the other
    float ca = th * 31.0;
    vec2 cn = vec2(cos(ca), sin(ca));
    float cl = dot((tf - 0.5) * vec2(0.15, 0.075), cn) - (fract(th * 13.7) - 0.5) * 0.03;
    float crack = step(0.88, fract(th * 3.7)) * smoothstep(0.0012, 0.0002, abs(cl));
    glaze *= 1.0 - step(0.88, fract(th * 3.7)) * step(0.0, cl) * 0.08;
    vec3 tcol = mix(glaze, vec3(0.04, 0.035, 0.03), crack * 0.85);
    // gone: the mortar bed, grey and ridged where the trowel combed it
    float lostT = step(fract(th * 5.3), 0.01 + damp * 0.06 + dmg * 0.03);
    vec3 bed = vec3(0.3, 0.285, 0.25) * (0.75 + 0.3 * tg.g) * (0.82 + 0.18 * sin(vWPos.y * 260.0 + tg.r * 6.0));
    bed *= 1.0 - smoothstep(0.25, 0.0, 1.0 - tf.y) * 0.6 - smoothstep(0.12, 0.0, tf.x) * 0.3;
    tcol = mix(tcol, bed, lostT);
    // the leaks, the damp and the stains drawn so far stay on the glaze, a little lighter (they sit on a gloss)
    vec3 gk = clamp(diffuseColor.rgb / max(base0, vec3(0.002)), 0.0, 1.3);
    gcol *= mix(vec3(1.0), gk, 0.9);
    tcol *= mix(vec3(1.0), gk, 0.75);
    // rust from the pipes behind the wall bleeds through the grout and runs down the glaze in brown streaks
    float rustR = smoothstep(0.62, 0.8, texture2D(uGrime, vec2(alongT * 1.9, vWPos.y * 0.05) + 0.3).a) * smoothstep(1.4, 0.4, vWPos.y) * (0.4 + damp);
    tcol = mix(tcol, tcol * vec3(0.62, 0.44, 0.27), clamp(rustR, 0.0, 1.0) * 0.6);
    // black mould grows in the grout near the floor and up the corners
    float gm = clamp(damp * 1.2 + corner0 * 1.5, 0.0, 1.0) * smoothstep(0.35, 0.7, tg.a + 0.2);
    gcol = mix(gcol, vec3(0.012, 0.016, 0.01), gm * 0.9);
    diffuseColor.rgb = mix(tcol, gcol, grout * (1.0 - lostT));
    // no two tiles were set quite flat: each one is tipped a little, so the light breaks across the wall tile by tile
    float tiltX = (fract(th * 9.13) - 0.5), tiltY = (fract(th * 4.71) - 0.5);
    hB += (1.0 - grout) * (1.0 - lostT) * (2.0 + ((tf.x - 0.5) * tiltX * 3.0 + (tf.y - 0.5) * tiltY * 1.5) * (1.0 - lostT)) - lostT * 1.5 - crack * 1.0;
    // the glaze is worn off the arrises: the tile edges are dull, so they catch light without pinpoint glints
    hPeel = max(hPeel, max(max(grout, lostT), smoothstep(0.006, 0.0, ed) * 0.55));
    // and the arrises are rounded: from the grout each tile's face rolls over in a few millimetres, so a light
    // along the wall picks out a bright line on every edge that faces it and leaves the far edges dark. Worked out
    // exactly, and widened to a pixel and a bit with distance (and weakened to match) so it never shimmers
    {
      float bw = max(0.004, length(fwidth(vWPos)) * 1.3), bk = 0.004 / bw;
      vec3 alongD = an.x > an.z ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
      float g0 = 0.0016;
      float ta = smoothstep(bw, 0.0, max((1.0 - tf.x) * 0.15 - g0, 0.0)) - smoothstep(bw, 0.0, max(tf.x * 0.15 - g0, 0.0));
      float tv = smoothstep(bw, 0.0, max((1.0 - tf.y) * 0.075 - g0, 0.0)) - smoothstep(bw, 0.0, max(tf.y * 0.075 - g0, 0.0));
      hN += (alongD * ta + vec3(0.0, 1.0, 0.0) * tv) * 0.9 * bk * (1.0 - lostT) * (1.0 - grout);
    }
  }
  // the wallpaper lets go: whole strips from the top where it is worst, patches at the seams elsewhere
  float along = an.x > an.z ? vWPos.z : vWPos.x;
  float stripI = floor(along / 0.53);
  float sh = fract(sin(stripI * 91.7 + floor(vWPos.y * 0.0) + an.x * 13.0) * 43758.5);
  float stripTop = 1.6 + sh * 2.2 + (g2.b - 0.5) * 0.5;
  float strip = step(sh, dmg * dmg * 0.4) * smoothstep(stripTop - 0.03, stripTop + 0.03, vWPos.y);
  float seamD = abs(fract(along / 0.53 + 0.5) - 0.5) * 0.53;
  float seamNear = smoothstep(0.12, 0.0, seamD);
  // torn edges: a fine ragged noise on top of the patch shape so no edge is a smooth curve
  vec4 g3 = texture2D(uGrime, gp * 1.37 + vec2(0.21, 0.53));
  float peelN = g2.b * 0.6 + g1.b * 0.4 + smoothstep(1.9, 3.4, vWPos.y) * 0.13 + seamNear * 0.07 * smoothstep(1.2, 2.6, vWPos.y) - 0.03
              + (g3.r - 0.5) * 0.07 + (g3.b - 0.5) * 0.03;
  float thr = 0.81 - 0.13 * dmg;
  float e = peelN - thr;
  float patchP = smoothstep(-0.003, 0.003, e);
  // scraps of the paper still stuck inside the bare areas, torn to their own ragged shapes
  float scrapN = texture2D(uGrime, gp * 2.9 + 0.33).g * 0.7 + g3.b * 0.3;
  float scrap = smoothstep(0.655, 0.665, scrapN);
  hPeel = uPeel * isWall * max(patchP, strip) * (1.0 - scrap);
  // the paper's white backing shows where the torn edge curls away, and the curl throws a shadow onto the plaster
  float backing = uPeel * isWall * (smoothstep(-0.012, -0.004, e) * (1.0 - patchP) + smoothstep(0.645, 0.655, scrapN) * (1.0 - scrap) * max(patchP, strip)) * (0.5 + 0.5 * g3.g);
  float curlSh = uPeel * isWall * (smoothstep(0.035, 0.0, e) * patchP);
  float stripEdge = uPeel * isWall * step(sh, dmg * dmg * 0.4) * smoothstep(0.05, 0.0, abs(vWPos.y - stripTop));
  // under the paper: buff skim plaster gone grey with damp, brown paste in smears, scraps of an older paper; where it
  // is worst the plaster itself has come away to the lath, with the broken plaster's thickness round the hole
  vec4 dtw = texture2D(uDetail, gp * 0.43 + 0.11);
  vec4 gm = texture2D(uGrime, gp * 2.31 + 0.71), gn = texture2D(uGrime, gp * 0.61 + 0.29);
  vec3 under = vec3(0.19, 0.178, 0.15) * (0.8 + 0.25 * gm.g + 0.25 * gn.b);
  // brown paste smears, damp running down in grey streaks, the plaster darker the higher the leak
  under = mix(under, vec3(0.12, 0.085, 0.045), smoothstep(0.55, 0.7, gm.r * 0.45 + gn.r * 0.55 + (g3.a - 0.5) * 0.2) * 0.8);
  float streak = texture2D(uGrime, vec2(along * 2.7, vWPos.y * 0.16) + 0.4).a;
  under *= 1.0 - smoothstep(0.5, 0.75, streak) * 0.45 * (0.4 + dmg);
  under = mix(under, vec3(0.2, 0.215, 0.16) * (0.75 + 0.3 * g2.a), smoothstep(0.62, 0.66, g1.a) * 0.8);
  under *= 1.0 - smoothstep(0.52, 0.64, dtw.a) * 0.45;
  under *= 1.0 - smoothstep(1.6, 3.5, vWPos.y) * dmg * 0.3;
  float deep = e - 0.05 - 0.04 * (1.0 - dmg) + (dtw.b - 0.5) * 0.03;
  float lathZ = uPeel * isWall * smoothstep(0.0, 0.004, deep) * step(1.2, vWPos.y);
  float lrow = fract(vWPos.y / 0.046 + g3.r * 0.15);
  float lathS = smoothstep(0.0, 0.08, lrow) * smoothstep(0.82, 0.74, lrow);
  vec3 lathC = mix(vec3(0.012, 0.01, 0.008), vec3(0.15, 0.115, 0.08) * (0.7 + 0.5 * dtw.g), lathS);
  lathC = mix(lathC, vec3(0.3, 0.28, 0.24), smoothstep(0.7, 0.78, g2.b) * (1.0 - lathS) * 0.8);
  float brk = uPeel * isWall * smoothstep(-0.006, 0.0, deep) * (1.0 - lathZ) * step(1.2, vWPos.y);
  under = mix(under, vec3(0.34, 0.32, 0.28), brk * 0.7);
  under = mix(under, lathC, lathZ);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.4, 0.36, 0.27) * (0.8 + 0.3 * g3.g), backing * 0.55);
  diffuseColor.rgb = mix(diffuseColor.rgb, under, hPeel);
  diffuseColor.rgb *= 1.0 - curlSh * 0.55 - stripEdge * 0.6;
  // the paper stands proud of the plaster and lifts where it tears; the plaster round the lath stands proud of that
  hB += uPeel * isWall * ((1.0 - hPeel) * (0.5 + 0.8 * smoothstep(-0.03, 0.0, e)) - lathZ * 2.5 * (1.0 - lathS * 0.5));
  // mould: black and green blooms in the corners, near the ceiling and where water stands
  float moldZ = isWall * (smoothstep(0.5, 0.0, vWPos.y) + smoothstep(2.3, 3.6, vWPos.y)) + ceilF * 0.15 + dmg * 0.35 * (1.0 - ceilF * 0.7);
  float corner = 0.0;
  #if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
    corner = isWall * smoothstep(0.92, 0.6, vColor.r) * max(uBlister, uWTile);
  #endif
  moldZ += corner * 2.2;
  float mold = smoothstep(0.66, 0.86, g2.r * 0.7 + g1.a * 0.3 + moldZ * 0.18) * clamp(moldZ, 0.0, 1.0);
  float moldSpk = smoothstep(0.66, 0.72, texture2D(uGrime, gp * 4.3 + 0.9).r) * smoothstep(0.4, 0.8, g2.r * 0.7 + moldZ * 0.25) * clamp(moldZ, 0.0, 1.0);
  mold = max(mold, moldSpk * 0.8);
  diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.03, 0.035, 0.025), vec3(0.08, 0.1, 0.06), g2.a), clamp(mold, 0.0, 1.0) * 0.75 * uGrimeAmt);
  // ceilings: rings where water has stood above and dried again, and the plaster fallen through to the lath
  if (ceilF > 0.5) {
    // the nearest hole (the mesh is cut there; the torn rim, the lath and the dark above are the hole piece)
    float hd = 99.0;
    for (int i = 0; i < 24; i++) {
      if (i >= uHoleN) break;
      vec4 Hh = uHoles[i];
      if (abs(Hh.w - float(vRoom)) > 0.5) continue;
      hd = min(hd, length(vWPos.xz - Hh.xy) / Hh.z);
    }
    // water that came through: a brown bloom round each hole, its edge drawn in tide lines where it dried and wet again
    float hr = hd + (g2.b - 0.5) * 0.9 + (g3.g - 0.5) * 0.25;
    float bloomH = smoothstep(3.4, 1.2, hr);
    float tideH = smoothstep(0.05, 0.0, abs(hr - 2.0)) * 0.8 + smoothstep(0.04, 0.0, abs(hr - 2.55)) * 0.6 + smoothstep(0.035, 0.0, abs(hr - 3.15)) * 0.45;
    // and stains from leaks elsewhere: soft inside, ringed at the edge
    float wv = g0.a * 0.8 + g1.r * 0.2;
    // leaks come where the roof has failed, so the stains gather in a few places instead of spotting the whole ceiling
    float leakZ = smoothstep(0.42, 0.62, texture2D(uGrime, vWPos.xz * 0.045 + vec2(0.71, 0.29)).g);
    float stC = smoothstep(0.6, 0.74, wv) * leakZ;
    float tideC = (smoothstep(0.007, 0.0, abs(wv - 0.61)) + smoothstep(0.006, 0.0, abs(wv - 0.645)) * 0.7 + smoothstep(0.005, 0.0, abs(wv - 0.68)) * 0.5) * leakZ;
    float bloomA = max(bloomH, stC);
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.74, 0.6, 0.42), bloomA * 0.6 * uGrimeAmt);
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.5, 0.38, 0.24), clamp(tideH + tideC * stC, 0.0, 1.0) * 0.55 * uGrimeAmt);
    // the plaster nearest the hole is sodden, grey and blooming with mould
    float near = smoothstep(1.9, 1.15, hd + (g3.r - 0.5) * 0.4);
    diffuseColor.rgb *= 1.0 - near * 0.45;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.06, 0.045), smoothstep(0.55, 0.75, g3.b + near * 0.3) * near * 0.7);
    // where it has been wet the distemper crazes into small plates and some of them have dropped: the plaster shows
    // through, and each gap has a thin shadow on the side its curled plate still hangs over
    vec2 fp = vWPos.xz * 0.62;
    vec4 dt = texture2D(uDetail, fp);
    float wetZ = clamp(bloomA * 1.3 + near, 0.0, 1.0);
    float craze = smoothstep(0.5, 0.62, dt.a) * wetZ;
    diffuseColor.rgb *= 1.0 - craze * 0.35;
    float fq = texture2D(uGrime, vWPos.xz * 0.71 + 0.3).b * 0.7 + dt.b * 0.3;
    float fqs = texture2D(uGrime, (vWPos.xz + vec2(0.012, 0.008)) * 0.71 + 0.3).b * 0.7 + dt.b * 0.3;
    float th = 0.7 - wetZ * 0.12;
    float flake = smoothstep(th, th + 0.006, fq) * step(0.05, wetZ);
    float lip = smoothstep(th, th + 0.006, fqs) * (1.0 - flake) * step(0.05, wetZ);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.36, 0.33, 0.28) * (0.75 + 0.35 * g1.g), flake * 0.85);
    diffuseColor.rgb *= 1.0 - lip * 0.45;
    hPeel = max(hPeel, flake * 0.6 + near * 0.3);
    // nobody has painted it in forty years: the distemper has gone a dirty yellow grey, darker toward the walls
    // where the dust and the cobwebs gather, and the smoke of the candles and the gas has laid a brown black bloom
    // over every chandelier, thickest in a ring round the rose
    float aged = 0.52 + 0.16 * g1.g + 0.08 * g3.b;
    diffuseColor.rgb *= aged * vec3(0.98, 0.92, 0.8);
    for (int i = 0; i < 4; i++) {
      vec4 Ch = uChand[i];
      if (Ch.w <= 0.0) continue;
      float dc = length(vWPos.xz - Ch.xy) / Ch.w + (g2.g - 0.5) * 0.35;
      float soot = smoothstep(2.6, 0.9, dc) * 0.55 + smoothstep(0.35, 0.0, abs(dc - 1.05)) * 0.3;
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.38, 0.33, 0.28), clamp(soot, 0.0, 1.0));
    }
    // hairline cracks run across the plaster from the corners and between the joists
    vec2 ckp = vWPos.xz * 0.9;
    float ck = abs(texture2D(uGrime, ckp * 0.37 + 0.11).g - 0.5) + (texture2D(uGrime, ckp * 1.9).b - 0.5) * 0.04;
    float crk = smoothstep(0.012, 0.0, ck) * smoothstep(0.35, 0.65, g2.r) * clamp(1.0 - fwidth(vWPos.x) * 25.0, 0.0, 1.0);
    diffuseColor.rgb *= 1.0 - crk * 0.55;
    hB -= crk * 1.2;
  }
  float up = smoothstep(0.6, 0.95, vWNrm.y);
  #ifdef HOTEL_FLOOR
    vec4 wt = texture2D(uWet, vWPos.xz / vec2(63.0, 35.0));
    float w = wt.r;
    float path = wt.b * (0.75 + 0.5 * g2.g);
    vec4 gw = texture2D(uGrime, vWPos.xz * 0.47 + 0.19);
    if (uCarpet > 0.5) {
      // the pile: a fine woven texture in the world so it never repeats with the pattern, crushed flat on the paths
      vec4 fib = texture2D(uDetail, vWPos.xz * 1.9);
      float lum = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
      // faded: the dye gone toward a dusty grey brown in big soft areas, most of all where the windows' light falls
      float fade = clamp(smoothstep(0.35, 0.75, g1.g * 0.6 + gw.r * 0.4) * 0.55 + vSky * 0.6, 0.0, 0.85);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(lum) * vec3(1.08, 0.98, 0.86) + 0.02, fade);
      // worn paths: the pile crushed and greyed, the pattern nearly gone, the dirt of the soles ground into the middle
      float wear = smoothstep(0.25, 0.85, path + (gw.g - 0.5) * 0.35);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.17, 0.135) * (0.8 + 0.4 * fib.r), wear * 0.75);
      diffuseColor.rgb *= 1.0 - smoothstep(0.6, 1.0, path) * 0.25;
      diffuseColor.rgb *= 0.86 + 0.24 * fib.r;
      // damp: dark blooms soaked into the pile with a pale salt line where they dried
      float dampC = gw.b * 0.6 + g2.r * 0.4 + w * 0.5;
      float dmp = smoothstep(0.6, 0.66, dampC);
      float dline = smoothstep(0.008, 0.0, abs(dampC - 0.6)) * (1.0 - dmp) * smoothstep(0.55, 0.7, gw.a);
      diffuseColor.rgb *= 1.0 - dmp * 0.42;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.3, 0.27, 0.22), dline * 0.3);
      hB += (fib.r - 0.5) * 1.4 * (1.0 - wear * 0.7) + fib.b * 0.6 * (1.0 - wear);
    }
    // dust lies over everything hard, broken where feet have scuffed it along the paths
    float film = uDust * (0.6 + 0.7 * gw.r * g1.g) * (1.0 - smoothstep(0.3, 0.9, path) * 0.6);
    film = clamp(film * up, 0.0, 0.85);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.25, 0.24, 0.22) * (0.85 + 0.3 * gw.g), film);
    hPeel = max(hPeel, film * 0.7);
  #else
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.30, 0.29, 0.27), up * uDust * (0.3 + 0.7 * g1.g));
  #endif
  #ifdef HOTEL_FLOOR
    // tiles: each laid a little different, a few cracked and lifted, a few gone to the mortar bed
    float lost = 0.0;
    if (uTile > 0.0) {
      vec2 tid = floor(vWPos.xz / uTile);
      vec2 tf = fract(vWPos.xz / uTile);
      float th = fract(sin(dot(tid, vec2(12.9898, 78.233))) * 43758.5453);
      diffuseColor.rgb *= 0.8 + 0.32 * fract(th * 7.13);
      float te = min(min(tf.x, 1.0 - tf.x), min(tf.y, 1.0 - tf.y));
      float lifted = step(0.92, th) * step(th, 0.965) * smoothstep(0.1, 0.0, te);
      diffuseColor.rgb *= 1.0 - lifted * 0.5;
      lost = step(0.965, th) * step(0.3, g2.g + dmg * 0.4);
      // black dirt packed into the joints, and a grey bloom of grime creeping out onto each tile's edge
      float jt = te * uTile;
      diffuseColor.rgb *= 1.0 - smoothstep(0.0035, 0.0008, jt) * 0.75 - smoothstep(0.03, 0.0, jt) * 0.18 * (0.5 + gw.g);
      hB += ((tf.x - 0.5) * (fract(th * 9.13) - 0.5) + (tf.y - 0.5) * (fract(th * 4.71) - 0.5)) * uTile * 9.0 * (1.0 - lost) + lifted * 2.0;
      // each tile's arris is rounded over a few millimetres, so the light runs along the edges that face it
      {
        float bw = max(0.004, length(fwidth(vWPos.xz)) * 1.3), bk = 0.004 / bw;
        vec2 eL = max(tf * uTile - 0.0012, 0.0), eR = max((1.0 - tf) * uTile - 0.0012, 0.0);
        vec2 tt = vec2(smoothstep(bw, 0.0, eR.x) - smoothstep(bw, 0.0, eL.x), smoothstep(bw, 0.0, eR.y) - smoothstep(bw, 0.0, eL.y));
        hN.xz += tt * 0.9 * bk * (1.0 - lost);
      }
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.13, 0.12, 0.1) * (0.7 + 0.5 * g2.b), lost);
    }
    // boards: every board's edges are eased, a few millimetres rounded over each side of the gap, so a light low
    // across the floor lays a fine bright line along the edge of each board that faces it. The board edges come from
    // the texture's own layout (its across-board coordinate), carried into the world through the surface gradient
    #ifdef USE_MAP
    if (uBoards > 0.5) {
      vec3 dpx = dFdx(vWPos), dpy = dFdy(vWPos);
      vec3 nS = cross(dpx, dpy);
      vec3 r1 = cross(dpy, nS), r2 = cross(nS, dpx);
      float det = dot(dpx, r1);
      vec3 gU = (dFdx(vMapUv.x) * r1 + dFdy(vMapUv.x) * r2) / det;
      float gl = length(gU) * uBoards;
      if (gl > 1e-4) {
        float lx = fract(vMapUv.x * uBoards);
        float wB = 1.0 / gl;
        float bw = max(0.005, length(fwidth(vWPos.xz)) * 1.3), bk = 0.005 / bw;
        float eL = max(lx * wB - 0.0045, 0.0), eR = max((1.0 - lx) * wB - 0.0045, 0.0);
        float tb = smoothstep(bw, 0.0, eR) - smoothstep(bw, 0.0, eL);
        hN += normalize(gU) * tb * 0.8 * bk;
      }
    }
    #endif
    // hard floors that eighty years of feet and furniture went over: scratches through the varnish or the polish,
    // short and at every angle, thickest along the paths, pale where they cut the finish; dull scuffed patches
    if (uCarpet < 0.5) {
      vec2 sc = vWPos.xz * 3.4; vec2 sci = floor(sc); vec2 scf = fract(sc) - 0.5;
      float sh = fract(sin(dot(sci, vec2(41.3, 289.1))) * 43758.5453);
      float sa = sh * 6.2832; vec2 sd = vec2(cos(sa), sin(sa));
      float sAl = dot(scf, sd), sAc = dot(scf, vec2(-sd.y, sd.x)) - (fract(sh * 3.3) - 0.5) * 0.4;
      float sFade = clamp(1.0 - fwidth(vWPos.x * 3.4) * 4.0, 0.0, 1.0);
      float scr = smoothstep(0.016, 0.0, abs(sAc)) * smoothstep(0.48, 0.15, abs(sAl)) * step(1.0 - (0.35 + path * 0.5), fract(sh * 7.7)) * sFade;
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.35 + 0.03, scr * 0.55);
      float scuff = smoothstep(0.55, 0.8, gw.a * 0.6 + g2.g * 0.4) * (0.3 + path * 0.9);
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.82, 0.8, 0.78) + 0.012, clamp(scuff, 0.0, 1.0) * 0.6);
      hPeel = max(hPeel, clamp(scr * 0.8 + scuff * 0.5, 0.0, 1.0));
      // water damage: where it stood the finish has gone grey and the grain raised, ringed with a dark tide line,
      // and the boards have cupped and buckled so the floor waves under the light
      float wdv = gw.b * 0.55 + g2.r * 0.3 + w * 0.55 + dmg * 0.25;
      float wd = smoothstep(0.56, 0.68, wdv);
      float wdl = smoothstep(0.012, 0.0, abs(wdv - 0.565));
      if (uTile < 0.01) {
        diffuseColor.rgb = mix(diffuseColor.rgb, dot(diffuseColor.rgb, vec3(0.33)) * vec3(0.78, 0.8, 0.84) + 0.012, wd * 0.75);
        diffuseColor.rgb *= 1.0 - wdl * 0.45;
        hB += wd * (sin(vWPos.x * 7.0 + g2.g * 3.0) * sin(vWPos.z * 5.5 + g2.b * 3.0) * 4.0 + (texture2D(uGrime, vWPos.xz * vec2(9.0, 1.3)).g - 0.5) * 3.0);
        hPeel = max(hPeel, wd * 0.8);
      } else {
        // on stone the water etched the polish into dull rings
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.92 + 0.025, wdl * 0.6 + wd * 0.2);
        hPeel = max(hPeel, wdl * 0.7 + wd * 0.35);
      }
    }
    // grit, plaster dust and dead leaves drift against the walls
    float edgeDirt = smoothstep(0.05, 0.85, wt.g) * (0.55 + 0.45 * g2.g) + dmg * 0.2;
    // and soft grey dust piled in a drift along the foot of every wall and thickest in the corners, with dust balls
    float drift = smoothstep(0.45, 0.97, wt.g + (gw.r - 0.5) * 0.25) * (0.55 + 0.6 * g2.g) * (1.0 - uCarpet * 0.5);
    float bunny = smoothstep(0.7, 0.76, texture2D(uGrime, vWPos.xz * 5.3 + 0.27).r) * smoothstep(0.3, 0.8, wt.g);
    float driftA = clamp(drift * 0.85 + bunny * 0.7, 0.0, 0.9);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.29, 0.28, 0.255) * (0.85 + 0.3 * gw.g), driftA);
    hB += drift * 2.5 + bunny * 3.0;
    hPeel = max(hPeel, driftA);
    float speck = smoothstep(0.62, 0.7, texture2D(uGrime, vWPos.xz * 7.13).b * 0.65 + texture2D(uGrime, vWPos.xz * 2.31 + 0.4).g * 0.35) * clamp(edgeDirt * 1.3 + 0.08, 0.0, 1.0);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.11, 0.1, 0.085) * (0.7 + 0.5 * g1.b), clamp(edgeDirt, 0.0, 1.0) * 0.7);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.3, 0.28, 0.24), speck * 0.6);
    // plaster dust spread out from under each hole in the ceiling, thick near the heap and thinning to a dusting
    float hd = 99.0;
    for (int i = 0; i < 24; i++) {
      if (i >= uHoleN) break;
      vec4 Hh = uHoles[i];
      if (abs(Hh.w - float(vRoom)) > 0.5) continue;
      hd = min(hd, length(vWPos.xz - Hh.xy) / Hh.z);
    }
    float pd = smoothstep(3.2, 0.9, hd + (g2.b - 0.5) * 1.2 + (texture2D(uGrime, vWPos.xz * 1.3).b - 0.5) * 1.1);
    float pspeck = smoothstep(0.64, 0.7, texture2D(uGrime, vWPos.xz * 10.7 + 0.5).g * 0.6 + texture2D(uGrime, vWPos.xz * 3.3 + 0.1).b * 0.4) * smoothstep(4.5, 1.2, hd);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.34, 0.325, 0.29) * (0.85 + 0.25 * g1.b), clamp(pd * 0.95 + pspeck * 0.6, 0.0, 1.0));
    // a puddle's edge is ragged: it creeps along the grain and the joints and leaves dry islands inside it
    float wEdge = (texture2D(uGrime, vWPos.xz * 2.7 + 0.13).g - 0.5) * 0.5 + (texture2D(uGrime, vWPos.xz * 7.9).b - 0.5) * 0.22;
    hWet = clamp(smoothstep(0.18, 0.42, w + (g2.r - 0.5) * 0.5 + wEdge) * uWetAmt, 0.0, 1.0) * (1.0 - lost) * (1.0 - pd);
    hPeel = max(hPeel, clamp(edgeDirt * 0.6 + lost + pd, 0.0, 1.0));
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
// bump from hB (millimetres): paper thickness, curled edges, blisters, the broken plaster round the lath
{
  vec3 vp = -vViewPosition;
  vec3 dpx = dFdx(vp), dpy = dFdy(vp);
  // water fills the pile and the cracks: a wet patch is flat; and fine relief fades with distance before it can shimmer
  hB *= (1.0 - hWet * 0.9) * clamp(1.6 - length(vp) * 0.12, 0.25, 1.0);
  float hx = dFdx(hB), hy = dFdy(hB);
  vec3 r1 = cross(dpy, normal), r2 = cross(normal, dpx);
  float det = dot(dpx, r1);
  vec3 grad = sign(det) * (hx * r1 + hy * r2) * 0.0012;
  normal = normalize(abs(det) * normal - grad);
  // exact edges (tile and board arrises): a world-space tilt; water standing in the joints flattens them too
  normal = normalize(normal + (viewMatrix * vec4(hN, 0.0)).xyz * (1.0 - hWet * 0.85));
}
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
      if (inX * inY < 0.001) continue;
      float pw = (A.w - A.z) / B.w;
      float fx = fract((along - A.z) / pw);
      float bars = smoothstep(0.0, 0.05 + t * 0.01, min(fx, 1.0 - fx) * pw);
      float fy = fract((hit.y - B.x) / 0.62);
      bars *= smoothstep(0.0, 0.03 + t * 0.008, min(fy, 1.0 - fy) * 0.62);
      float rain = 0.7 + 0.3 * texture2D(uGrime, vec2(along * 0.6, hit.y * 0.2 + uTime * 0.07)).a;
      float wpatch = inX * inY * bars * rain * C.w;
      if (wpatch < 0.001) continue;
      #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
        if (float(vRoom) == uMoonRoom) wpatch *= getShadow(directionalShadowMap[0], directionalLightShadows[0].shadowMapSize, 1.0, directionalLightShadows[0].shadowBias, directionalLightShadows[0].shadowRadius, vDirectionalShadowCoord[0]);
      #endif
      IncidentLight wl;
      wl.direction = normalize((viewMatrix * vec4(Lw, 0.0)).xyz);
      wl.color = vec3(0.86, 0.93, 1.08) * uStorm * wpatch * (uMoon + uLightning * 9.0) / (1.0 + t * 0.08);
      wl.visible = true;
      // the light through a window is the whole bright pane, not a point: its highlight on glaze or polish is a
      // broad soft sheen, never a pin of light
      float rgh0 = material.roughness;
      material.roughness = max(rgh0, 0.42);
      RE_Direct(wl, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
      material.roughness = rgh0;
    }
  }
  #if defined( RE_IndirectDiffuse )
    {
      vec3 nwS = inverseTransformDirection(geometryNormal, viewMatrix);
      float ceilS = 1.0 - 0.6 * max(0.0, -nwS.y);
      irradiance += uStorm * ((vSky * 0.14 + 0.014) * uMoon + (vSky * 1.3 + 0.06) * uLightning) * ceilS;
    }
    if (vRoom >= 0) {
      vec4 ra = uRoomAmb[vRoom];
      vec3 nwF = inverseTransformDirection(geometryNormal, viewMatrix);
      // the fill falls off away from the windows: bright by them, the far side of a big room deep in shadow
      float wnear = 1.0;
      {
        vec2 rwN = uRoomWin[vRoom];
        int s0N = int(rwN.x + 0.5); int cntN = int(rwN.y + 0.5);
        if (cntN > 0) {
          float acc = 0.0;
          for (int i = 0; i < 4; i++) {
            if (i >= cntN) break;
            vec4 A = uWinA[s0N + i]; vec4 B = uWinB[s0N + i];
            bool xPl = A.x < 1.0;
            float al = clamp(xPl ? vWPos.z : vWPos.x, A.z, A.w);
            float yy = clamp(vWPos.y, B.x, B.y);
            vec3 c = xPl ? vec3(A.y, yy, al) : vec3(al, yy, A.y);
            vec3 dv = vWPos - c;
            acc += 1.0 / (1.0 + dot(dv, dv) * 0.1);
          }
          wnear = mix(1.0, clamp(0.22 + acc * 0.85, 0.22, 1.5), ra.w);
        }
      }
      // what faces the windows takes the most; a ceiling sees only the dim floor and is the darkest big surface
      float wdir = 0.55 + 0.08 * max(0.0, -nwF.y) + 0.45 * max(0.0, dot(nwF.xz, ra.yz)) - 0.25 * max(0.0, nwF.y) - 0.2 * max(0.0, -nwF.y);
      irradiance += vec3(0.8, 0.9, 1.12) * uStorm * ra.x * wdir * wnear * (uMoon + uLightning * 5.0);
      // the moonlit patches on the floor throw a broad cold light back up onto the walls and the ceiling: a big soft
      // source, so it lights but leaves no highlight of its own
      vec3 mbD = uMB.xyz - vWPos; float mbL = length(mbD);
      float mbA = 1.0 / max(mbL * mbL, 0.01) * pow(clamp(1.0 - pow(mbL / 16.0, 4.0), 0.0, 1.0), 2.0);
      irradiance += uMBCol * max(dot(nwF, mbD / mbL) * 0.8 + 0.2, 0.0) * mbA;
      // the open doorways into lit rooms: the moonlight in there comes through the opening as a soft cold source,
      // pooling on the floor in front of it and lighting the wall across from it
      vec2 drr = uDR[vRoom];
      int d0 = int(drr.x + 0.5), dn = int(drr.y + 0.5);
      for (int i = 0; i < 6; i++) {
        if (i >= dn) break;
        vec4 Ld = uDL[d0 + i];
        vec4 Dc = uDC[d0 + i];
        // the light comes from the lit room behind the opening, and the frame cuts it: the ray to it must pass
        // through the doorway, so it lays the shape of the door across the floor and up the wall opposite
        vec3 Sd = vec3(Ld.x - Dc.x * 1.6, 1.7, Ld.z - Dc.y * 1.6);
        vec3 dd = Sd - vWPos; float l2 = max(dot(dd, dd), 0.09);
        vec3 ldir = dd * inversesqrt(l2);
        float emit = max(-(ldir.x * Dc.x + ldir.z * Dc.y), 0.0);
        float pN = (vWPos.x - Ld.x) * Dc.x + (vWPos.z - Ld.z) * Dc.y;
        float sN = -1.6;
        float tq = pN / max(pN - sN, 1e-3);
        vec3 hq = vWPos + dd * tq;
        float alq = abs(Dc.x != 0.0 ? hq.z - Ld.z : hq.x - Ld.x);
        float inside = smoothstep(Dc.w + 0.12, Dc.w - 0.12, alq) * smoothstep(Ld.y + 0.1, Ld.y - 0.15, hq.y) * step(0.0, pN);
        irradiance += vec3(0.8, 0.9, 1.12) * uStorm * (uMoon + uLightning * 5.0) * Dc.z * max(dot(nwF, ldir), 0.0) * emit * inside / l2;
      }
      // colour in the bounce: red off the velvet curtains onto the walls and the floor beside them, warm candlelight
      // on the tablecloths, the cold moon everywhere else
      vec2 brr = uBR[vRoom];
      int b0 = int(brr.x + 0.5), bn = int(brr.y + 0.5);
      for (int i = 0; i < 8; i++) {
        if (i >= bn) break;
        vec4 Lb = uBL[b0 + i];
        vec4 Cb = uBC[b0 + i];
        vec3 dB = Lb.xyz - vWPos; float l2 = max(dot(dB, dB), 0.0004);
        if (Cb.w < 0.0 && l2 > 30.0) continue;
        float cosB = dot(nwF, dB * inversesqrt(l2));
        if (Cb.w > 0.0) {
          // the velvet faces into the room: walls and floor beside it take its red, the ceiling far less
          irradiance += Cb.rgb * uStorm * (uMoon + uLightning * 5.0) * wnear * max(cosB * 0.7 + 0.3, 0.0) * (1.0 - 0.7 * max(0.0, -nwF.y)) / (1.0 + l2 / (Cb.w * Cb.w));
        } else {
          // the table top hides the flame from everything under it
          float shB = 1.0;
          if (dB.y > 0.33) {
            float tt = (dB.y - 0.33) / dB.y;
            shB = smoothstep(0.72, 0.95, length(vWPos.xz + dB.xz * tt - (Lb.xz - vec2(0.15, 0.1))));
          }
          irradiance += Cb.rgb * shB * max(cosB, 0.0) / l2;
        }
      }
    }
  #endif
}
`;

function patch(shader, opts) {
  Object.assign(shader.uniforms, {
    uMoon: U.uMoon, uLightning: U.uLightning, uTime: U.uTime, uStorm: U.uStorm,
    uGrime: U.uGrime, uWet: U.uWet, uWinA: U.uWinA, uWinB: U.uWinB, uWinC: U.uWinC, uRoomWin: U.uRoomWin, uMoonRoom: U.uMoonRoom, uRoomAmb: U.uRoomAmb, uMB: U.uMB, uMBCol: U.uMBCol, uBL: U.uBL, uBC: U.uBC, uBR: U.uBR, uDL: U.uDL, uDC: U.uDC, uDR: U.uDR,
    uHoles: U.uHoles, uHoleN: U.uHoleN, uDetail: U.uDetail, uChand: U.uChand,
    uUvScale: { value: new THREE.Vector2(opts.scale[0], opts.scale[1]) },
    uGrimeAmt: { value: opts.grime }, uWetAmt: { value: opts.wet }, uPeel: { value: opts.peel }, uDust: { value: opts.dust }, uTile: { value: opts.tile || 0 }, uBlister: { value: opts.blister || 0 }, uCarpet: { value: opts.carpet || 0 }, uPaint: { value: opts.paint || 0 }, uWTile: { value: opts.wtile || 0 }, uBoards: { value: opts.boards || 0 },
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
  S.floor_marble = surf(T.marble, { scale: [1 / 1.2, 1 / 1.2], rough: 1, grime: 0.35, dust: 0.55, wet: 1, floor: true, tile: 0.6 });
  S.floor_wood = surf(T.wood, { scale: [1 / 1.6, 1 / 1.6], rough: 1, grime: 0.4, dust: 0.35, wet: 1, floor: true, boards: 12 });
  S.floor_parquet = surf(T.parquet, { scale: [1 / 1.4, 1 / 1.4], rough: 1, grime: 0.4, dust: 0.3, wet: 1, floor: true });
  S.floor_carpet = surf(T.carpet, { scale: [1 / 2.2, 1 / 2.2], rough: 1, grime: 0.6, dust: 0.2, wet: 0.85, floor: true, normalScale: 0.6, carpet: 1 });
  S.floor_tile = surf(T.tile, { scale: [1 / 0.9, 1 / 0.9], rough: 1, grime: 0.6, dust: 0.25, wet: 1, floor: true, tile: 0.15 });
  S.floor_concrete = surf(T.concrete, { scale: [1 / 3, 1 / 3], rough: 1, grime: 0.8, dust: 0.3, wet: 1, floor: true });
  S.runner = surf(T.runner, { scale: [1, 1], rough: 1, grime: 0.5, dust: 0.2, wet: 0.9, floor: true, normalScale: 0.6, carpet: 1 });
  S.ceiling = surf(T.ceiling, { scale: [1 / 3, 1 / 3], rough: 1, grime: 0.75, dust: 0, peel: 1, blister: 0.6 });
  S.wall_damask = surf(T.damask, { scale: [1, 1], rough: 1, grime: 0.9, peel: 1, dust: 0, blister: 1 });
  S.wall_stripe = surf(T.stripe, { scale: [1, 1], rough: 1, grime: 0.9, peel: 1, dust: 0, blister: 1 });
  S.wall_panel = surf(T.panel, { scale: [1 / 1.2, 1 / 1.2], rough: 1, grime: 0.5, dust: 0, blister: 1 });
  S.wall_wains = surf(T.wains, { scale: [1 / 0.9, 1], rough: 1, grime: 0.5, dust: 0, blister: 1 });
  S.wall_tilelow = surf(T.tilelow, { scale: [1 / 0.6, 1 / 0.6], rough: 1, grime: 0.7, dust: 0, wtile: 1, normalScale: 0.0001 });
  S.wall_tile = surf(T.paint, { scale: [1 / 2, 1 / 2], rough: 1, grime: 1.0, dust: 0, blister: 1, paint: 1 });
  S.wall_plaster = surf(T.plaster, { scale: [1 / 2, 1 / 2], rough: 1, grime: 1.0, dust: 0, blister: 1, paint: 1 });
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
