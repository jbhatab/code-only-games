// Brush strokes: ribbons built on the CPU each frame into one dynamic buffer, drawn with a
// shader that paints ragged edges, bristle streaks, dry brush gaps, wet rims and paper absorption.

import * as THREE from 'three';

export const INK = new THREE.Color(0x17130f);
export const RED = new THREE.Color(0xbe3a22);
export const PAPER = new THREE.Color(0xeee4cf);

export const GLSL_COMMON = /* glsl */`
uniform sampler2D uNoise;
uniform vec3 uInk;
uniform vec3 uRed;
uniform float uDry;      // global dryness (finishing freeze)
float nR(vec2 p) { return texture2D(uNoise, p).r; }
float nG(vec2 p) { return texture2D(uNoise, p).g; }
float nB(vec2 p) { return texture2D(uNoise, p).b; }
float nA(vec2 p) { return texture2D(uNoise, p).a; }
`;

const VERT = /* glsl */`
attribute vec2 aUv;
attribute vec4 aP;
attribute vec4 aQ;
uniform float uPar;
uniform float uCamX;
varying vec2 vUv;
varying vec4 vP;
varying vec4 vQ;
varying vec2 vW;
void main() {
  vec3 p = position;
  p.x += uCamX * uPar;
  vW = position.xy;
  vUv = aUv; vP = aP; vQ = aQ;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

const FRAG = /* glsl */`
${GLSL_COMMON}
uniform float uOpacity;
uniform float uCommit;
varying vec2 vUv;
varying vec4 vP;   // seed, dryness, density, red
varying vec4 vQ;   // length, reveal, wet, mode (0 stroke, 1 swath, 2 wash)
varying vec2 vW;
void main() {
  float s = vUv.x;
  float v = vUv.y;
  float L = max(vQ.x, 0.001);
  float t = clamp(s / L, 0.0, 1.0);
  if (t > vQ.y) discard;
  float seed = vP.x;
  float mode = vQ.w;
  // ragged edge: slow wobble plus fine tooth
  float e1 = nR(vec2(s * 0.45 + seed, seed * 0.37));
  float e2 = nR(vec2(s * 2.3 + seed * 1.7, v * 0.07 + seed));
  float edge = 1.0 - abs(v) + (e1 - 0.5) * 0.32 + (e2 - 0.5) * 0.22;
  float soft = mode > 1.5 ? 0.45 : 0.07;
  float body = smoothstep(0.0, soft, edge);
  // bristle streaks along the stroke
  // the bristles wander a little across the stroke, so streaks never run as ruled lines
  float vv = v + (nR(vec2(s * 0.13 + seed, 0.71)) - 0.5) * 0.35;
  float br = nB(vec2(vv * 0.16 + seed, s * 0.03 + seed * 0.5));
  float dens = vP.z * (0.74 + 0.36 * br);
  // dry brush: gaps grow toward the end of the stroke and with speed, in patches
  float dry = clamp(vP.y + uDry * 0.3, 0.0, 1.0);
  float dryT = dry * (0.35 + 0.9 * t) * (0.55 + 0.9 * nR(vec2(s * 0.27 + seed, 1.37)));
  float gap = nB(vec2(vv * 0.23 + seed * 2.1, s * 0.11 + 0.5));
  dens *= smoothstep(dryT - 0.08, dryT + 0.1, gap);
  // wet rim: ink pools at the edges
  dens *= 1.0 + vQ.z * 0.6 * (1.0 - smoothstep(0.0, 0.35, edge));
  // ink load: heavier at the start of a stroke
  dens *= 1.08 - 0.18 * t;
  if (mode > 0.5 && mode < 1.5) {
    // swath (a strike's arc): dense on the leading outer edge, thin inside, fades at the tail
    float o = v * 0.5 + 0.5;
    dens *= 0.25 + 0.85 * pow(o, 1.6);
    dens *= 1.0 - smoothstep(0.35, 1.0, t);
  }
  if (mode > 1.5) {
    // wash: soft bleeding body with blotches
    float bl = nA(vW * 0.35 + seed);
    dens *= 0.7 + 0.5 * bl;
  }
  // the paper takes the ink unevenly
  float pf = nG(vW * 0.9);
  dens *= 0.84 + 0.22 * pf;
  float a = clamp(body * dens, 0.0, 1.0) * uOpacity;
  if (a < 0.004) discard;
  if (uCommit > 0.5) { gl_FragColor = vec4(a * (1.0 - vP.w), a * vP.w, 0.0, 1.0); return; }
  vec3 col = mix(uInk, uRed, vP.w);
  gl_FragColor = vec4(col, a);
}
`;

export function makeStrokeMaterial(noise, par = 0, commit = false) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uNoise: { value: noise }, uInk: { value: INK }, uRed: { value: RED }, uDry: { value: 0 },
      uOpacity: { value: 1 }, uPar: { value: par }, uCamX: { value: 0 }, uCommit: { value: commit ? 1 : 0 },
    },
    vertexShader: VERT, fragmentShader: FRAG,
    transparent: true, depthTest: false, depthWrite: false,
    blending: commit ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
}

// A growable list of ribbons in one geometry.
export class StrokeBatch {
  constructor(maxVerts, material, dynamic = true) {
    this.max = maxVerts;
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(maxVerts * 3);
    this.uv = new Float32Array(maxVerts * 2);
    this.p = new Float32Array(maxVerts * 4);
    this.q = new Float32Array(maxVerts * 4);
    this.idx = new Uint16Array(maxVerts * 3);
    const usage = dynamic ? THREE.DynamicDrawUsage : THREE.StaticDrawUsage;
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(usage);
    this.aUv = new THREE.BufferAttribute(this.uv, 2).setUsage(usage);
    this.aP = new THREE.BufferAttribute(this.p, 4).setUsage(usage);
    this.aQ = new THREE.BufferAttribute(this.q, 4).setUsage(usage);
    this.aIdx = new THREE.BufferAttribute(this.idx, 1).setUsage(usage);
    g.setAttribute('position', this.aPos);
    g.setAttribute('aUv', this.aUv);
    g.setAttribute('aP', this.aP);
    g.setAttribute('aQ', this.aQ);
    g.setIndex(this.aIdx);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.geo = g;
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.vc = 0; this.ic = 0;
    this.z = 0;
  }

  begin() { this.vc = 0; this.ic = 0; }

  vert(x, y, s, v, seed, dry, dens, red, len, reveal, wet, mode) {
    const i = this.vc++;
    const p3 = i * 3, p2 = i * 2, p4 = i * 4;
    this.pos[p3] = x; this.pos[p3 + 1] = y; this.pos[p3 + 2] = this.z;
    this.uv[p2] = s; this.uv[p2 + 1] = v;
    this.p[p4] = seed; this.p[p4 + 1] = dry; this.p[p4 + 2] = dens; this.p[p4 + 3] = red;
    this.q[p4] = len; this.q[p4 + 1] = reveal; this.q[p4 + 2] = wet; this.q[p4 + 3] = mode;
    return i;
  }

  // pts: flat [x0,y0,x1,y1,...], n points, w: widths per point (half widths), o: options
  ribbon(pts, n, w, o) {
    if (n < 2) return;
    if (this.vc + n * 2 + 4 > this.max || this.ic + n * 6 > this.idx.length) return;
    const seed = o.seed || 0, dry = o.dry || 0, dens = o.dens ?? 0.9, red = o.red || 0, wet = o.wet ?? 0.4, mode = o.mode || 0;
    const reveal = o.reveal ?? 1.01;
    // total length
    let len = 0;
    for (let i = 1; i < n; i++) len += Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]);
    if (len < 1e-4) return;
    let s = 0;
    const base = this.vc;
    for (let i = 0; i < n; i++) {
      const i0 = Math.max(0, i - 1), i1 = Math.min(n - 1, i + 1);
      let tx = pts[i1 * 2] - pts[i0 * 2], ty = pts[i1 * 2 + 1] - pts[i0 * 2 + 1];
      const tl = Math.hypot(tx, ty) || 1;
      tx /= tl; ty /= tl;
      if (i > 0) s += Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]);
      const ww = typeof w === 'number' ? w : w[i];
      const nx = -ty * ww, ny = tx * ww;
      const x = pts[i * 2], y = pts[i * 2 + 1];
      this.vert(x + nx, y + ny, s, 1, seed, dry, dens, red, len, reveal, wet, mode);
      this.vert(x - nx, y - ny, s, -1, seed, dry, dens, red, len, reveal, wet, mode);
    }
    for (let i = 0; i < n - 1; i++) {
      const a = base + i * 2;
      this.idx[this.ic++] = a; this.idx[this.ic++] = a + 1; this.idx[this.ic++] = a + 2;
      this.idx[this.ic++] = a + 1; this.idx[this.ic++] = a + 3; this.idx[this.ic++] = a + 2;
    }
  }

  // A swath between two point lists (inner and outer edge), for strike arcs.
  swath(inner, outer, n, o) {
    if (n < 2) return;
    if (this.vc + n * 2 > this.max || this.ic + n * 6 > this.idx.length) return;
    const seed = o.seed || 0, dry = o.dry || 0, dens = o.dens ?? 0.9, red = o.red || 0;
    let len = 0;
    for (let i = 1; i < n; i++) len += Math.hypot(outer[i * 2] - outer[i * 2 - 2], outer[i * 2 + 1] - outer[i * 2 - 1]);
    if (len < 0.02) return;
    let s = 0;
    const base = this.vc;
    for (let i = 0; i < n; i++) {
      if (i > 0) s += Math.hypot(outer[i * 2] - outer[i * 2 - 2], outer[i * 2 + 1] - outer[i * 2 - 1]);
      this.vert(outer[i * 2], outer[i * 2 + 1], s, 1, seed, dry, dens, red, len, 1.01, 0.5, 1);
      this.vert(inner[i * 2], inner[i * 2 + 1], s, -1, seed, dry, dens, red, len, 1.01, 0.5, 1);
    }
    for (let i = 0; i < n - 1; i++) {
      const a = base + i * 2;
      this.idx[this.ic++] = a; this.idx[this.ic++] = a + 1; this.idx[this.ic++] = a + 2;
      this.idx[this.ic++] = a + 1; this.idx[this.ic++] = a + 3; this.idx[this.ic++] = a + 2;
    }
  }

  // convenience: a stroke between two points with a pressure profile
  line(x0, y0, x1, y1, w0, w1, o, segs = 6) {
    const pts = this._lp || (this._lp = new Float32Array(64));
    const ws = this._lw || (this._lw = new Float32Array(32));
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      pts[i * 2] = x0 + (x1 - x0) * t; pts[i * 2 + 1] = y0 + (y1 - y0) * t;
      const taper = Math.sin(Math.min(1, t * 1.15 + 0.08) * Math.PI) ** 0.5;
      ws[i] = (w0 + (w1 - w0) * t) * (0.35 + 0.65 * taper);
    }
    this.ribbon(pts, segs + 1, ws, o);
  }

  end() {
    const g = this.geo;
    g.setDrawRange(0, this.ic);
    for (const a of [this.aPos, this.aUv, this.aP, this.aQ]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.vc * a.itemSize);
      a.needsUpdate = true;
    }
    this.aIdx.clearUpdateRanges();
    this.aIdx.addUpdateRange(0, this.ic);
    this.aIdx.needsUpdate = true;
  }
}
