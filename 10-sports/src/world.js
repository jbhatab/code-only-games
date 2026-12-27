// The rooftop, the hoop, the city around it and the people watching. Everything here is
// generated: merged primitive props with vertex colors, procedural shaders for the court
// paint, sky and lit windows, and instanced crowds that react to the game.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { COMMON, SHADOW_FN, uni, propMaterial, propOutline, OUTLINE } from './shaders.js';
import { UNI, INK } from './palette.js';
import { RIM, BOARD, COURT, WALL, ARC_R, ARC_CORNER_X, LANE_W, FT_Z, BALL_R } from './config.js';
import { Rng, hexRgb } from './util.js';
import { NET_ROWS, NET_COLS } from './ball.js';

const rng = new Rng(11);

// ------------------------------------------------------------------ geometry helpers
function colorize(g, hex) {
  const n = g.attributes.position.count;
  const c = new Float32Array(n * 3);
  const [r, gg, b] = hexRgb(hex);
  for (let i = 0; i < n; i++) { c[i * 3] = r; c[i * 3 + 1] = gg; c[i * 3 + 2] = b; }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}
function place(g, x, y, z, ry = 0, rx = 0, rz = 0) {
  const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z);
  g.applyMatrix4(m);
  return g;
}
function clean(g) {
  // keep only what the prop shader reads
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'color') g.deleteAttribute(k);
  return g.index ? g.toNonIndexed() : g;
}
export class Builder {
  constructor() { this.parts = []; }
  box(x, y, z, sx, sy, sz, hex, ry = 0) { this.parts.push(clean(place(colorize(new THREE.BoxGeometry(sx, sy, sz), hex), x, y, z, ry))); return this; }
  cyl(x, y, z, rt, rb, h, hex, seg = 12, ry = 0, rx = 0, rz = 0) { this.parts.push(clean(place(colorize(new THREE.CylinderGeometry(rt, rb, h, seg), hex), x, y, z, ry, rx, rz))); return this; }
  sphere(x, y, z, r, hex, ws = 10, hs = 7, sy = 1) { const g = new THREE.SphereGeometry(r, ws, hs); g.scale(1, sy, 1); this.parts.push(clean(place(colorize(g, hex), x, y, z))); return this; }
  geo(g, hex) { this.parts.push(clean(colorize(g, hex))); return this; }
  build() { const g = mergeGeometries(this.parts, false); this.parts = []; return g; }
}
// smooth normals for an inverted hull outline
export function hullOf(g) {
  const h = new THREE.BufferGeometry();
  h.setAttribute('position', g.attributes.position.clone());
  const m = mergeVertices(h, 1e-3);
  m.computeVertexNormals();
  return m;
}
export function withOutline(group, g, mat, width = 1.4, castLayer = false) {
  const mesh = new THREE.Mesh(g, mat);
  group.add(mesh);
  const o = new THREE.Mesh(hullOf(g), propOutline(width));
  group.add(o);
  if (castLayer) mesh.layers.enable(1);
  return mesh;
}

// ------------------------------------------------------------------ sky
const SKY_VERT = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}
`;
const SKY_FRAG = /* glsl */`
${COMMON}
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float y = d.y;
  vec3 col = mix(c_skyLow, c_skyMid, smoothstep(-0.02, 0.16, y));
  col = mix(col, c_skyTop, smoothstep(0.12, 0.55, y));
  // poster sunburst rays around the sun
  vec3 s = normalize(uSunPos);
  float a = atan(d.x - s.x, d.y - s.y);
  float sd = distance(d, s);
  float rays = step(0.0, sin(a * 14.0 + uTime * 0.05 * (1.0 + uHeat * 4.0)));
  float rayAmt = (0.06 + uHeat * 0.22) * smoothstep(1.2, 0.1, sd) * (1.0 - smoothstep(0.3, 0.9, y));
  col = mix(col, c_glow, rays * rayAmt);
  // glow rings in halftone
  float glow = smoothstep(0.55, 0.0, sd);
  col = mix(col, c_glow, halftone(glow * 0.9, uDot * 1.4, 0.4) * 0.65);
  // the disc, banded like a print
  float disc = 1.0 - smoothstep(0.085, 0.09, sd);
  float band = step(0.5, fract((d.y - s.y) * 60.0)) * smoothstep(0.0, -0.05, d.y - s.y);
  col = mix(col, mix(c_sun, c_glow, band * 0.7), disc);
  // flat clouds
  vec2 cp = vec2(atan(d.x, -d.z) * 3.0, y * 14.0);
  float cn = fbm(cp * vec2(1.0, 2.5) + vec2(uTime * 0.01, 0.0));
  float cl = step(0.6, cn) * smoothstep(0.02, 0.1, y) * (1.0 - smoothstep(0.3, 0.6, y));
  float edge = step(0.6, fbm(cp * vec2(1.0, 2.5) + vec2(uTime * 0.01, 0.04)));
  vec3 cloudC = mix(c_glow, c_skyMid, 0.35);
  col = mix(col, mix(cloudC, c_skyTop * 1.1, edge * 0.0 + (1.0 - edge) * 0.5), cl * 0.85);
  // stars once it is dark
  float night = smoothstep(0.55, 0.95, uLit);
  vec2 sp = floor(d.xz / max(0.2, d.y) * 90.0);
  float st = step(0.996, hash12(sp)) * smoothstep(0.15, 0.4, y) * night;
  col = mix(col, vec3(1.0, 0.95, 0.85), st);
  // below the horizon: haze
  col = mix(col, c_haze, smoothstep(0.0, -0.08, y));
  gl_FragColor = vec4(paper(col), 1.0);
}
`;

// ------------------------------------------------------------------ court floor
const FLOOR_VERT = /* glsl */`
varying vec3 vW;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vW = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
const FLOOR_FRAG = /* glsl */`
${COMMON}
${SHADOW_FN}
uniform vec3 uKey, uArc, uLine, uLogo;
uniform float uClear;
uniform vec3 uClearCol;
varying vec3 vW;
float seg(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h); }
void main() {
  vec2 p = vW.xz;
  float aa = fwidth(p.x) * 1.2 + 0.004;
  bool court = abs(p.x) < ${COURT.maxX.toFixed(2)} && p.y > ${COURT.minZ.toFixed(2)} && p.y < ${COURT.maxZ.toFixed(2)};
  float n = fbm(p * 0.45);
  float grit = vnoise(p * 9.0);
  vec3 col;
  if (court) {
    col = c_court * (0.93 + 0.1 * n);
    // painted blocks: inside the arc, the lane, the sun emblem at the top
    float r = length(p);
    bool inArc = (p.y < 2.6 && abs(p.x) < ${ARC_CORNER_X.toFixed(2)}) || r < ${ARC_R.toFixed(2)};
    if (inArc) col = mix(col, uArc * c_light, 0.78);
    bool lane = abs(p.x) < ${(LANE_W / 2).toFixed(2)} && p.y < ${FT_Z.toFixed(2)};
    if (lane) col = uKey * c_light;
    float sr = length(p - vec2(0.0, 8.6));
    if (sr < 1.15) {
      // the block's sun, painted small and sun faded
      float a = atan(p.x, p.y - 8.6);
      float ray = step(0.2, sin(a * 12.0)) * step(0.72, sr);
      float disc = 1.0 - step(0.55, sr);
      col = mix(col, uLogo * c_light, max(disc, ray) * 0.62);
    }
    // worn paint: concrete shows through in blotches
    float wear = smoothstep(0.68, 0.72, fbm(p * 2.4 + 4.0) + grit * 0.12);
    col = mix(col, c_court * (0.9 + 0.1 * n), wear * 0.5);
    // lines
    float d = 1e3;
    d = min(d, abs(p.y + 1.6));
    d = min(d, abs(abs(p.x) - ${COURT.maxX.toFixed(2)}));
    d = min(d, abs(p.y - ${COURT.maxZ.toFixed(2)}));
    // lane
    d = min(d, seg(vec2(abs(p.x), p.y), vec2(${(LANE_W / 2).toFixed(2)}, -1.6), vec2(${(LANE_W / 2).toFixed(2)}, ${FT_Z.toFixed(2)})));
    d = min(d, seg(p, vec2(-${(LANE_W / 2).toFixed(2)}, ${FT_Z.toFixed(2)}), vec2(${(LANE_W / 2).toFixed(2)}, ${FT_Z.toFixed(2)})));
    // free throw circle (top half)
    float fc = abs(length(p - vec2(0.0, ${FT_Z.toFixed(2)})) - 1.8);
    if (p.y > ${FT_Z.toFixed(2)}) d = min(d, fc);
    // restricted arc
    if (p.y > -0.1) d = min(d, abs(length(p) - 1.25));
    // two point arc with straight corners
    float arcD = abs(r - ${ARC_R.toFixed(2)});
    if (p.y < 2.6) arcD = abs(abs(p.x) - ${ARC_CORNER_X.toFixed(2)});
    d = min(d, arcD);
    // top circle
    d = min(d, abs(sr - 1.8));
    float lw = 0.045;
    float line = 1.0 - smoothstep(lw - aa, lw + aa, d);
    line *= 1.0 - smoothstep(0.66, 0.72, fbm(p * 2.2) + grit * 0.2) * 0.8;
    col = mix(col, uLine * c_light, line);
    // the arc glows when the ball has to be cleared
    float ag = (1.0 - smoothstep(0.0, 0.22, arcD)) * uClear;
    col = mix(col, uClearCol, ag * (0.6 + 0.4 * sin(uTime * 8.0)));
  } else {
    // roof deck: tar paper strips and gravel
    float strip = step(0.94, fract(p.x * 0.5));
    col = mix(c_courtDark * 0.62, c_deep * 0.9, 0.25) * (0.9 + 0.2 * grit) ;
    col = mix(col, c_courtDark * 0.5, strip);
  }
  // cracks
  float ck = abs(fbm(p * 0.9 + 9.0) - 0.5);
  float ckMask = smoothstep(0.45, 0.6, fbm(p * 0.35 + 2.0));
  col *= 1.0 - (1.0 - smoothstep(0.0, 0.007, ck)) * 0.24 * ckMask;
  // light and shadow: lit floor, halftone shadow shapes
  float sh = shadowAt(vW, 0.0015);
  vec3 lit = col * c_light;
  vec3 dark = mix(col * (c_shadow * 1.4 + 0.06), c_shadow, 0.35);
  float cover = 1.0 - sh;
  col = mix(lit, dark, halftone(cover, uDot, 0.785));
  // flood light pool at night
  float pool = smoothstep(14.0, 3.0, length(p - vec2(0.0, 3.5)));
  col *= mix(1.0, 0.55 + 0.6 * pool, uFlood);
  // edge vignette into the dark roof
  gl_FragColor = vec4(paper(col), 1.0);
}
`;

// ------------------------------------------------------------------ city windows
const CITY_VERT = /* glsl */`
attribute vec4 aInfo; // seed, layer, lit bias, sign
varying vec3 vL;
varying vec3 vN;
varying vec3 vS;
varying vec3 vW;
varying vec4 vInfo;
void main() {
  vec3 sc = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
  vS = sc;
  vL = position * sc;
  vN = normal;
  vInfo = aInfo;
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vW = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
const CITY_FRAG = /* glsl */`
${COMMON}
varying vec3 vL;
varying vec3 vN;
varying vec3 vS;
varying vec3 vW;
varying vec4 vInfo;
void main() {
  float layer = vInfo.y;
  vec3 base = mix(c_city, c_cityFar, layer);
  vec3 n = normalize(vN);
  float roof = step(0.5, n.y);
  // west faces catch the sun
  float sunSide = step(0.5, -n.x) * (1.0 - roof);
  vec3 col = base;
  col = mix(col, mix(base, c_rim, 0.35 + 0.2 * (1.0 - layer)), sunSide * (1.0 - uLit * 0.7));
  if (roof < 0.5) {
    vec2 uv = vec2(abs(n.x) > 0.5 ? vL.z : vL.x, vL.y + vS.y * 0.5);
    float fw = 2.2 + layer * 0.8, fh = 3.1;
    vec2 cell = floor(uv / vec2(fw, fh));
    vec2 f = fract(uv / vec2(fw, fh));
    float win = step(0.22, f.x) * step(f.x, 0.78) * step(0.3, f.y) * step(f.y, 0.82);
    float h = hash13(vec3(cell, vInfo.x * 31.0 + n.x * 3.0 + n.z * 7.0));
    float on = step(h, uLit * (0.55 + vInfo.z) + 0.04 * vInfo.z);
    float top = step(uv.y, vS.y - 1.5);
    float flick = step(0.995, hash13(vec3(cell, floor(uTime * 3.0)))) * uHype;
    vec3 wc = mix(c_winOff, c_win, clamp(on + flick, 0.0, 1.0));
    col = mix(col, wc, win * top * (1.0 - layer * 0.35));
    // neon sign band on some buildings
    if (vInfo.w > 0.5 && uv.y > vS.y - 6.0 && uv.y < vS.y - 3.6) {
      float blink = step(0.25, fract(uTime * 0.7 + vInfo.x)) * (0.4 + 0.6 * uLit);
      col = mix(col, vInfo.w > 1.5 ? vec3(0.12, 0.9, 0.85) : vec3(1.0, 0.33, 0.55), blink * (0.5 + 0.5 * uLit));
    }
  } else {
    col *= 0.85;
  }
  // haze with distance
  float dist = length(vW.xz);
  col = mix(col, c_haze, clamp((dist - 30.0) / 160.0, 0.0, 0.85) * (0.4 + layer * 0.6));
  gl_FragColor = vec4(paper(col), 1.0);
}
`;

// ------------------------------------------------------------------ crowd
const CROWD_VERT = /* glsl */`
uniform float uTime;
uniform float uHype;
uniform float uFlash;
attribute vec4 aCrowd;  // seed, shirt hue index, height, mode (0 stand 1 sit)
attribute float part;   // 0 body, 1 left arm, 2 right arm, 3 head, 4 legs
varying vec3 vN;
varying vec3 vW;
varying vec4 vC;
varying float vPart;
varying float vLy;
void main() {
  vec3 p = position;
  vLy = p.y;
  float seed = aCrowd.x;
  float hype = uHype;
  float t = uTime * (5.0 + seed * 3.0) + seed * 20.0;
  float bounce = max(0.0, sin(t)) * (0.05 + 0.22 * hype) * step(aCrowd.w, 0.5);
  // arms go up as the crowd gets loud
  float up = clamp(hype * 1.4 - seed * 0.6, 0.0, 1.0) * (0.6 + 0.4 * sin(t * 0.5));
  if (part > 0.5 && part < 2.5) {
    float side = part < 1.5 ? 1.0 : -1.0;
    vec3 sh = vec3(side * 0.2, 1.38, 0.0);
    vec3 q = p - sh;
    float a = -up * 2.6 * side;
    float c = cos(a), s = sin(a);
    q = vec3(q.x * c - q.y * s, q.x * s + q.y * c, q.z);
    p = sh + q;
  }
  p.y *= aCrowd.z;
  p.y += bounce;
  vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
  vW = wp.xyz;
  vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
  vC = aCrowd;
  vPart = part;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
const CROWD_FRAG = /* glsl */`
${COMMON}
uniform vec3 uShirts[6];
varying vec3 vN;
varying vec3 vW;
varying vec4 vC;
varying float vPart;
varying float vLy;
void main() {
  int hi = int(mod(vC.y, 6.0));
  vec3 shirt = uShirts[0];
  for (int i = 1; i < 6; i++) if (i == hi) shirt = uShirts[i];
  vec3 skin = mix(vec3(0.36, 0.22, 0.15), vec3(0.85, 0.6, 0.45), fract(vC.x * 7.3));
  vec3 pants = mix(vec3(0.16, 0.14, 0.26), vec3(0.25, 0.3, 0.5), step(0.5, fract(vC.x * 13.1)));
  vec3 base = shirt;
  if (vPart > 3.5) base = pants;
  else if (vPart > 2.5) base = vLy > 1.71 && fract(vC.x * 5.7) > 0.35 ? vec3(0.12, 0.09, 0.1) : skin;
  else if (vPart > 0.5 && vLy < 0.98) base = skin;
  vec3 n = normalize(vN);
  vec3 v = normalize(cameraPosition - vW);
  vec3 col = inkShade(base, n, v, 1.0, 0.8);
  // they're mostly backlit silhouettes against the sky
  col = mix(col, c_shadow * 0.9, 0.25);
  // phone camera flashes on big plays
  float fl = step(1.0 - uFlash * 0.08, hash12(vec2(vC.x * 91.0, floor(uTime * 12.0)))) * step(2.5, vPart);
  col = mix(col, vec3(1.0), fl);
  float dist = length(vW.xz);
  col = mix(col, c_haze, clamp((dist - 25.0) / 80.0, 0.0, 0.6));
  gl_FragColor = vec4(paper(col), 1.0);
}
`;

function personGeometry() {
  const parts = [];
  const add = (g, part) => {
    g = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    const n = g.attributes.position.count;
    g.setAttribute('part', new THREE.BufferAttribute(new Float32Array(n).fill(part), 1));
    parts.push(g);
  };
  // torso tapered from the shoulders, hips, two legs, neck and head, arms from the shoulders
  const torso = new THREE.CylinderGeometry(0.2, 0.15, 0.6, 8);
  torso.scale(1, 1, 0.62);
  add(place(torso, 0, 1.13, 0), 0);
  add(place(new THREE.SphereGeometry(0.2, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.45, 0.62), 0, 1.42, 0), 0);
  add(place(new THREE.CylinderGeometry(0.075, 0.06, 0.84, 6), 0.085, 0.42, 0), 4);
  add(place(new THREE.CylinderGeometry(0.075, 0.06, 0.84, 6), -0.085, 0.42, 0), 4);
  add(place(new THREE.CylinderGeometry(0.05, 0.055, 0.12, 6), 0, 1.5, 0), 3);
  add(place(new THREE.SphereGeometry(0.115, 8, 6).scale(0.92, 1.08, 1), 0, 1.64, 0.01), 3);
  add(place(new THREE.CylinderGeometry(0.052, 0.04, 0.64, 5), 0.235, 1.1, 0, 0, 0, 0.1), 1);
  add(place(new THREE.CylinderGeometry(0.052, 0.04, 0.64, 5), -0.235, 1.1, 0, 0, 0, -0.1), 2);
  return mergeGeometries(parts, false);
}

export class World {
  constructor(scene, opts) {
    this.scene = scene;
    this.phone = opts.phone;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.buildSky();
    this.buildCourt();
    this.buildHoop();
    this.buildRoof();
    this.buildCity();
    this.buildCrowd();
  }

  buildSky() {
    const g = new THREE.SphereGeometry(400, 32, 16);
    this.skyMat = new THREE.ShaderMaterial({ uniforms: uni(), vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false });
    this.sky = new THREE.Mesh(g, this.skyMat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    this.group.add(this.sky);
  }

  buildCourt() {
    // the deck runs on past the near parapet, under the broadcast camera
    const g = new THREE.PlaneGeometry(WALL.maxX - WALL.minX + 3.2, WALL.maxZ - WALL.minZ + 1.6 + 9, 1, 1);
    g.rotateX(-Math.PI / 2);
    g.translate(0, 0, (WALL.maxZ + 9 + WALL.minZ - 1.6) / 2);
    const u = uni({
      uKey: { value: new THREE.Color(INK.violet) },
      uArc: { value: new THREE.Color(0xd8663f) },
      uLine: { value: new THREE.Color(INK.paper) },
      uLogo: { value: new THREE.Color(INK.sun) },
      uClear: { value: 0 },
      uClearCol: { value: new THREE.Color(INK.sun) },
    });
    this.floorMat = new THREE.ShaderMaterial({ uniforms: u, vertexShader: FLOOR_VERT, fragmentShader: FLOOR_FRAG, extensions: { derivatives: true } });
    this.floor = new THREE.Mesh(g, this.floorMat);
    this.group.add(this.floor);
  }

  buildHoop() {
    const b = new Builder();
    const ink = INK.night, steel = 0x3b3552, white = INK.paper, orange = 0xff6a1f;
    // pole, arm, padding
    b.cyl(0, 1.75, -1.4, 0.1, 0.11, 3.5, steel, 10);
    b.box(0, 3.35, -0.95, 0.16, 0.16, 0.95, steel);
    b.box(0, 3.05, -0.85, 0.08, 0.3, 0.7, steel);
    b.box(0, 0.85, -1.4, 0.34, 1.6, 0.34, 0x1fa3a3);
    // backboard: frame, glassy face, painted target square
    const bz = BOARD.z - BOARD.thick / 2;
    const by = BOARD.bottom + BOARD.h / 2;
    b.box(0, by, bz, BOARD.w, BOARD.h, BOARD.thick, 0xe9eef2);
    b.box(0, by, bz + 0.03, BOARD.w, 0.05, 0.02, ink);
    b.box(0, BOARD.bottom + 0.025, bz + 0.03, BOARD.w, 0.05, 0.02, ink);
    b.box(0, BOARD.bottom + BOARD.h - 0.025, bz + 0.03, BOARD.w, 0.05, 0.02, ink);
    b.box(BOARD.w / 2 - 0.025, by, bz + 0.03, 0.05, BOARD.h, 0.02, ink);
    b.box(-BOARD.w / 2 + 0.025, by, bz + 0.03, 0.05, BOARD.h, 0.02, ink);
    b.box(0, RIM.y + 0.15, bz + 0.03, 0.59, 0.045, 0.02, orange);
    b.box(0.295 - 0.0225, RIM.y + 0.15 + 0.22, bz + 0.03, 0.045, 0.45, 0.02, orange);
    b.box(-0.295 + 0.0225, RIM.y + 0.15 + 0.22, bz + 0.03, 0.045, 0.45, 0.02, orange);
    b.box(0, RIM.y + 0.15 + 0.45 - 0.0225, bz + 0.03, 0.59, 0.045, 0.02, orange);
    // rim bracket and the rim
    b.box(0, RIM.y - 0.03, (BOARD.z + RIM.z - RIM.r) / 2, 0.18, 0.04, (RIM.z - RIM.r) - BOARD.z, orange);
    const tor = new THREE.TorusGeometry(RIM.r, 0.016, 8, 32);
    tor.rotateX(Math.PI / 2);
    tor.translate(RIM.x, RIM.y, RIM.z);
    b.geo(tor, orange);
    const g = b.build();
    this.hoopMat = propMaterial({ haze: 0 });
    this.hoop = withOutline(this.group, g, this.hoopMat, 1.3, true);
    // net: camera facing ribbons rebuilt each frame
    const cords = NET_ROWS * NET_COLS * 2;
    const ng = new THREE.BufferGeometry();
    this.netPos = new Float32Array(cords * 4 * 3);
    const idx = new Uint16Array(cords * 6);
    for (let i = 0; i < cords; i++) { idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3], i * 6); }
    ng.setAttribute('position', new THREE.BufferAttribute(this.netPos, 3).setUsage(THREE.DynamicDrawUsage));
    ng.setIndex(new THREE.BufferAttribute(idx, 1));
    this.netMat = new THREE.ShaderMaterial({
      uniforms: uni(),
      vertexShader: `void main(){ gl_Position = projectionMatrix * viewMatrix * vec4(position,1.0); }`,
      fragmentShader: `uniform vec3 c_light; void main(){ gl_FragColor = vec4(vec3(0.99,0.96,0.9) * mix(vec3(1.0), c_light, 0.4), 1.0); }`,
      side: THREE.DoubleSide,
    });
    this.net = new THREE.Mesh(ng, this.netMat);
    this.net.frustumCulled = false;
    this.group.add(this.net);
  }

  // rebuild the net ribbons facing the camera
  updateNet(net, cam) {
    const P = net.p, C = net.cons, out = this.netPos;
    const w = 0.0085;
    const cx = cam.position.x, cy = cam.position.y, cz = cam.position.z;
    for (let k = 0; k < net.cordCount; k++) {
      const a = C[k * 2] * 3, b = C[k * 2 + 1] * 3;
      const ax = P[a], ay = P[a + 1], az = P[a + 2], bx = P[b], by = P[b + 1], bz = P[b + 2];
      const dx = bx - ax, dy = by - ay, dz = bz - az;
      const vx = (ax + bx) * 0.5 - cx, vy = (ay + by) * 0.5 - cy, vz = (az + bz) * 0.5 - cz;
      let sx = dy * vz - dz * vy, sy = dz * vx - dx * vz, sz = dx * vy - dy * vx;
      const l = Math.sqrt(sx * sx + sy * sy + sz * sz) || 1;
      sx = sx / l * w; sy = sy / l * w; sz = sz / l * w;
      const o = k * 12;
      out[o] = ax - sx; out[o + 1] = ay - sy; out[o + 2] = az - sz;
      out[o + 3] = ax + sx; out[o + 4] = ay + sy; out[o + 5] = az + sz;
      out[o + 6] = bx - sx; out[o + 7] = by - sy; out[o + 8] = bz - sz;
      out[o + 9] = bx + sx; out[o + 10] = by + sy; out[o + 11] = bz + sz;
    }
    this.net.geometry.attributes.position.needsUpdate = true;
  }

  buildRoof() {
    const b = new Builder();
    const wall = 0x7a4a58, cap = 0xb76e6a, dark = 0x3d2840, metal = 0x6b6f86, teal = INK.teal, cream = INK.paper;
    const x0 = WALL.minX - 0.3, x1 = WALL.maxX + 0.3, z0 = WALL.minZ - 0.3, z1 = WALL.maxZ + 0.8;
    // parapet walls on all sides
    b.box(0, 0.45, z0, x1 - x0, 0.9, 0.3, wall);
    b.box(0, 0.93, z0, x1 - x0 + 0.1, 0.08, 0.4, cap);
    for (const x of [x0, x1]) {
      b.box(x, 0.45, (z0 + z1) / 2, 0.3, 0.9, z1 - z0, wall);
      b.box(x, 0.93, (z0 + z1) / 2, 0.4, 0.08, z1 - z0, cap);
    }
    b.box(0, 0.35, z1, x1 - x0, 0.7, 0.3, wall);
    // fence posts on the sides
    for (const x of [x0, x1]) {
      for (let z = z0; z <= z1 - 2; z += 2.6) b.cyl(x, 2.3, z, 0.04, 0.04, 2.8, metal, 6);
      b.cyl(x, 3.7, (z0 + z1 - 2) / 2, 0.035, 0.035, z1 - z0 - 2, metal, 6, 0, Math.PI / 2);
    }
    // water tower (back left)
    const wx = -6.6, wz = -5.4, wy = 4.2;
    for (const [lx, lz] of [[-0.9, -0.9], [0.9, -0.9], [-0.9, 0.9], [0.9, 0.9]]) b.cyl(wx + lx, wy / 2, wz + lz, 0.07, 0.09, wy, dark, 5);
    b.box(wx, wy, wz, 2.6, 0.12, 2.6, dark);
    b.cyl(wx, wy + 1.5, wz, 1.25, 1.3, 2.9, 0x9a5a3c, 16);
    for (let i = 0; i < 4; i++) b.cyl(wx, wy + 0.4 + i * 0.75, wz, 1.32, 1.32, 0.06, dark, 16);
    b.cyl(wx, wy + 3.35, wz, 0.12, 1.4, 0.8, dark, 16);
    // stair bulkhead (back right) with a door and a light
    const sx = 6.4, sz = -4.6;
    b.box(sx, 1.6, sz, 3.0, 3.2, 2.6, 0x8c4e5e);
    b.box(sx, 3.26, sz, 3.2, 0.14, 2.8, cap);
    b.box(sx - 0.4, 1.1, sz + 1.31, 1.0, 2.1, 0.05, teal);
    b.box(sx + 0.6, 2.5, sz + 1.33, 0.25, 0.18, 0.12, INK.sun);
    // AC units and vents along the right side
    for (let i = 0; i < 3; i++) {
      const az = 1.5 + i * 3.4;
      b.box(9.0, 0.55, az, 1.1, 1.1, 1.6, metal);
      b.cyl(9.0, 1.12, az, 0.42, 0.42, 0.05, dark, 12);
    }
    b.cyl(-8.9, 0.6, 9.4, 0.25, 0.25, 1.2, metal, 8);
    b.cyl(-8.9, 1.25, 9.4, 0.35, 0.2, 0.14, metal, 8);
    // benches and a crate stack by the sideline
    b.box(-8.4, 0.25, 4.0, 0.5, 0.5, 2.4, 0xb06a4a);
    b.box(-8.4, 0.35, 7.5, 0.7, 0.7, 0.7, 0xd9a85a, 0.2);
    b.box(-8.3, 1.05, 7.6, 0.6, 0.7, 0.6, 0xc8843f, -0.15);
    // boombox
    b.box(-7.9, 0.2, 2.0, 0.7, 0.4, 0.22, dark);
    b.cyl(-8.05, 0.2, 2.12, 0.12, 0.12, 0.04, metal, 10, 0, Math.PI / 2);
    b.cyl(-7.75, 0.2, 2.12, 0.12, 0.12, 0.04, metal, 10, 0, Math.PI / 2);
    const g = b.build();
    this.roofMat = propMaterial({ recv: true, haze: 0.4 });
    this.roof = withOutline(this.group, g, this.roofMat, 1.2, false);

    // chain link fences: a pattern shader on two big planes
    const fg = new THREE.PlaneGeometry(z1 - z0 - 2, 2.8);
    const fmat = new THREE.ShaderMaterial({
      uniforms: uni(),
      vertexShader: `varying vec2 vUv; varying vec3 vW; void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `${COMMON}
        varying vec2 vUv; varying vec3 vW;
        void main(){
          vec2 p = vec2(vUv.x * ${(z1 - z0 - 2).toFixed(1)}, vUv.y * 2.8) / 0.11;
          vec2 q = vec2(p.x + p.y, p.x - p.y);
          vec2 f = abs(fract(q * 0.5) - 0.5);
          float wire = 1.0 - smoothstep(0.0, 0.11, min(f.x, f.y));
          if (wire < 0.5) discard;
          gl_FragColor = vec4(mix(c_ink, c_shadow, 0.4), 1.0);
        }`,
      side: THREE.DoubleSide,
    });
    for (const x of [x0, x1]) {
      const m = new THREE.Mesh(fg, fmat);
      m.rotation.y = Math.PI / 2;
      m.position.set(x, 2.3, (z0 + z1 - 2) / 2);
      this.group.add(m);
    }
    // string lights: swags along both fences and one across the back, kept out of the camera's way
    const bulbs = [], runs = [];
    const swag = (ax, ay, az, bx, by, bz, n, sag) => {
      const start = bulbs.length / 3;
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        bulbs.push(ax + (bx - ax) * t, ay + (by - ay) * t - Math.sin(t * Math.PI) * sag, az + (bz - az) * t);
      }
      runs.push([start, n]);
    };
    for (const side of [-1, 1]) {
      const x = side * (Math.abs(x0) - 0.25);
      for (let i = 0; i < 4; i++) swag(x, 3.75, -1.6 + i * 2.9, x, 3.75, -1.6 + (i + 1) * 2.9, 7, 0.45);
    }
    swag(x0, 4.3, -2.3, 0, 5.2, -2.0, 9, 0.5);
    swag(0, 5.2, -2.0, x1, 4.3, -2.3, 9, 0.5);
    this.bulbCount = bulbs.length / 3;
    const bg = new THREE.SphereGeometry(0.085, 6, 4);
    this.bulbMat = new THREE.ShaderMaterial({
      uniforms: uni(),
      vertexShader: `varying float vI; void main(){ vI = float(gl_InstanceID); gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0); }`,
      fragmentShader: `${COMMON} varying float vI; void main(){
        float on = clamp(uLit * 1.6 + uHeat, 0.0, 1.0);
        float chase = step(0.5, fract(vI * 0.13 - uTime * (0.5 + uHeat * 2.0)));
        vec3 c = mix(vec3(0.93, 0.86, 0.72), mix(vec3(1.0, 0.85, 0.45), vec3(1.0, 0.45, 0.3), uHeat * chase), on);
        gl_FragColor = vec4(c, 1.0); }`,
    });
    this.bulbs = new THREE.InstancedMesh(bg, this.bulbMat, this.bulbCount);
    const m = new THREE.Matrix4();
    for (let i = 0; i < this.bulbCount; i++) { m.makeTranslation(bulbs[i * 3], bulbs[i * 3 + 1], bulbs[i * 3 + 2]); this.bulbs.setMatrixAt(i, m); }
    this.group.add(this.bulbs);
    // the wires
    const wires = [];
    for (const [start, n] of runs) {
      for (let k = 0; k < n; k++) {
        const a = (start + k) * 3, c = a + 3;
        wires.push(bulbs[a], bulbs[a + 1] + 0.07, bulbs[a + 2], bulbs[c], bulbs[c + 1] + 0.07, bulbs[c + 2]);
      }
    }
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(wires), 3));
    const wl = new THREE.LineSegments(wg, new THREE.ShaderMaterial({ uniforms: uni(), vertexShader: `void main(){ gl_Position = projectionMatrix * viewMatrix * vec4(position,1.0);} `, fragmentShader: `uniform vec3 c_ink; void main(){ gl_FragColor = vec4(c_ink, 1.0);} ` }));
    this.group.add(wl);
  }

  buildCity() {
    // the street far below, a dark well between the blocks with a grid of street lights
    const sg = new THREE.PlaneGeometry(400, 400);
    sg.rotateX(-Math.PI / 2);
    const street = new THREE.Mesh(sg, new THREE.ShaderMaterial({
      uniforms: uni(),
      vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `${COMMON} varying vec3 vW; void main(){
        vec3 c = mix(c_deep * 0.7, c_cityFar, 0.25);
        vec2 g = abs(fract(vW.xz / 9.0) - 0.5);
        float lamp = step(0.47, max(g.x, g.y)) * step(0.4, hash12(floor(vW.xz / 9.0)));
        c = mix(c, c_win, lamp * clamp(uLit * 1.3, 0.0, 1.0) * 0.7);
        c = mix(c, c_haze, clamp(length(vW.xz) / 160.0, 0.0, 0.8));
        gl_FragColor = vec4(c, 1.0); }`,
    }));
    street.position.y = -16;
    this.group.add(street);
    const box = new THREE.BoxGeometry(1, 1, 1);
    box.translate(0, 0.5, 0);
    const list = [];
    // near neighbours left and right of our roof (their roofs hold crowds)
    list.push({ x: -15.5, z: 3, w: 9, d: 22, h: 2.2, y: -14, layer: 0.0, sign: 0 });
    list.push({ x: 16, z: 1, w: 10, d: 18, h: -2.8, y: -14, layer: 0.0, sign: 0 });
    // behind the hoop: three rings of skyline
    const rings = [
      { r0: 22, r1: 45, n: 22, hMin: 6, hMax: 30, layer: 0.15 },
      { r0: 50, r1: 95, n: 30, hMin: 15, hMax: 60, layer: 0.5 },
      { r0: 110, r1: 190, n: 34, hMin: 25, hMax: 95, layer: 0.85 },
    ];
    for (const R of rings) {
      for (let i = 0; i < R.n; i++) {
        // spread around, denser behind the hoop
        const a = (rng.next() - 0.5) * Math.PI * (R.layer < 0.3 ? 1.5 : 1.9) + Math.PI;
        const r = rng.range(R.r0, R.r1);
        const x = Math.sin(a) * r, z = Math.cos(a) * r;
        if (Math.abs(x) < 20 && z > -14 && z < 30) continue;
        const w = rng.range(7, 16) * (1 + R.layer * 0.6), d = rng.range(7, 16) * (1 + R.layer * 0.6);
        const h = rng.range(R.hMin, R.hMax) * (1 - Math.abs(Math.sin(a - Math.PI)) * 0.3);
        list.push({ x, z, w, d, h, y: -14, layer: R.layer, sign: rng.chance(0.18) ? (rng.chance(0.5) ? 1 : 2) : 0, rot: rng.range(-0.3, 0.3) });
      }
    }
    // a few around the camera side for title orbits and replays
    for (let i = 0; i < 16; i++) {
      const a = (rng.next() - 0.5) * Math.PI * 1.2;
      const r = rng.range(40, 120);
      list.push({ x: Math.sin(a) * r, z: Math.cos(a) * r + 20, w: rng.range(8, 16), d: rng.range(8, 16), h: rng.range(10, 50), y: -14, layer: 0.5, sign: 0, rot: rng.range(-0.3, 0.3) });
    }
    const n = list.length;
    const info = new Float32Array(n * 4);
    this.cityMat = new THREE.ShaderMaterial({ uniforms: uni(), vertexShader: CITY_VERT, fragmentShader: CITY_FRAG });
    const g = box.clone();
    g.setAttribute('aInfo', new THREE.InstancedBufferAttribute(info, 4));
    this.city = new THREE.InstancedMesh(g, this.cityMat, n);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    list.forEach((B, i) => {
      const H = B.h - B.y;
      p.set(B.x, B.y, B.z);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), B.rot || 0);
      s.set(B.w, H, B.d);
      m.compose(p, q, s);
      this.city.setMatrixAt(i, m);
      info[i * 4] = rng.next(); info[i * 4 + 1] = B.layer; info[i * 4 + 2] = rng.range(-0.15, 0.35); info[i * 4 + 3] = B.sign;
    });
    this.city.frustumCulled = false;
    this.group.add(this.city);
    this.cityList = list;
    // rooftop clutter on the skyline: water towers and antennas as one instanced silhouette
    const tb = new Builder();
    tb.cyl(0, 1.6, 0, 1.1, 1.15, 2.2, 0x000000, 8);
    tb.cyl(0, 3.0, 0, 0.1, 1.2, 0.7, 0x000000, 8);
    for (const [lx, lz] of [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]]) tb.cyl(lx, 0.25, lz, 0.06, 0.06, 0.5, 0x000000, 4);
    tb.cyl(2.2, 3.5, 0.5, 0.05, 0.08, 7, 0x000000, 4);
    const tg = tb.build();
    const towers = list.filter((B) => B.layer < 0.9 && B.h > 8 && rng.chance(0.45));
    const tmat = new THREE.ShaderMaterial({
      uniforms: uni(),
      vertexShader: `attribute float aLayer; varying float vL; varying vec3 vW; void main(){ vL = aLayer; vec4 w = modelMatrix * instanceMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `${COMMON} varying float vL; varying vec3 vW; void main(){ vec3 c = mix(c_city, c_cityFar, vL) * 0.92; c = mix(c, c_haze, clamp((length(vW.xz) - 30.0) / 160.0, 0.0, 0.85) * (0.4 + vL * 0.6)); gl_FragColor = vec4(c, 1.0); }`,
    });
    const la = new Float32Array(towers.length);
    tg.setAttribute('aLayer', new THREE.InstancedBufferAttribute(la, 1));
    this.towers = new THREE.InstancedMesh(tg, tmat, towers.length);
    towers.forEach((B, i) => {
      const sc = 1 + B.layer * 1.5;
      m.compose(p.set(B.x + rng.range(-B.w, B.w) * 0.25, B.h, B.z + rng.range(-B.d, B.d) * 0.25), q.identity(), s.set(sc, sc, sc));
      this.towers.setMatrixAt(i, m);
      la[i] = B.layer;
    });
    this.towers.frustumCulled = false;
    this.group.add(this.towers);
  }

  buildCrowd() {
    const pg = personGeometry();
    const spots = [];
    const add = (x, y, z, face, mode = 0) => spots.push({ x, y, z, face, mode });
    const x0 = WALL.minX - 0.3, x1 = WALL.maxX + 0.3;
    // on our roof, outside the side fences (on a ledge walkway)
    for (let z = -2; z < 11; z += 0.62) {
      if (rng.chance(0.82)) add(x0 - 0.7 - rng.range(0, 1.4), 0, z + rng.range(-0.2, 0.2), Math.PI / 2);
      if (rng.chance(0.82)) add(x1 + 0.7 + rng.range(0, 1.4), 0, z + rng.range(-0.2, 0.2), -Math.PI / 2);
    }
    // sitting on the back parapet
    for (let x = -4.5; x < 4.6; x += 0.7) if (Math.abs(x) > 1.2 && rng.chance(0.75)) add(x, 0.5, WALL.minZ - 0.35, 0, 1);
    // on the bulkhead roof
    for (let i = 0; i < 4; i++) add(5.4 + i * 0.6, 3.33, -4.2 + rng.range(-0.3, 0.3), 0.3);
    // neighbouring roofs
    for (let z = -6; z < 12; z += 0.75) {
      if (rng.chance(0.75)) add(-11.4 - rng.range(0, 1.2), 2.2, z, Math.PI / 2);
      if (rng.chance(0.7)) add(11.4 + rng.range(0, 1.2), -2.8, z, -Math.PI / 2);
    }
    const n = spots.length;
    this.crowdCount = n;
    const attr = new Float32Array(n * 4);
    pg.setAttribute('aCrowd', new THREE.InstancedBufferAttribute(attr, 4));
    const shirts = [INK.teal, INK.coral, INK.sun, INK.paper, INK.magenta, INK.orange].map((h) => new THREE.Color(h));
    this.crowdMat = new THREE.ShaderMaterial({ uniforms: uni({ uShirts: { value: shirts } }), vertexShader: CROWD_VERT, fragmentShader: CROWD_FRAG });
    this.crowd = new THREE.InstancedMesh(pg, this.crowdMat, n);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3();
    spots.forEach((S, i) => {
      const toward = Math.atan2(0 - S.x, 4 - S.z);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), toward + rng.range(-0.3, 0.3));
      p.set(S.x, S.y - (S.mode ? 0.42 : 0), S.z);
      m.compose(p, q, s);
      this.crowd.setMatrixAt(i, m);
      attr[i * 4] = rng.next(); attr[i * 4 + 1] = Math.floor(rng.next() * 6); attr[i * 4 + 2] = rng.range(0.88, 1.08); attr[i * 4 + 3] = S.mode;
    });
    this.crowd.frustumCulled = false;
    this.group.add(this.crowd);
  }
}
