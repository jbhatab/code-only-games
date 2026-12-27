// Boneless ink bodies. Each fighter is one quad whose shader evaluates a signed distance field of
// round cones placed on the skeleton, grouped in depth (far limbs, body, robe, near arm), so it
// paints the figure the way a sumi painter would: far limbs in a pale wash, the body in dense
// ink with bristle streaks and wet rims, the robe as a bleeding wash, and a thin reserved paper
// line around the near arm. Weapons and cloth tails are drawn as brush strokes.

import * as THREE from 'three';
import { GLSL_COMMON, INK, RED, PAPER } from './strokes.js';
import { clamp, lerp } from '../util.js';

const MAXC = 32;

const VERT = /* glsl */`
varying vec2 vW;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xy;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const FRAG = /* glsl */`
${GLSL_COMMON}
#define MAXC ${MAXC}
#define MAXP 16
uniform vec4 uCap[MAXC];
uniform vec4 uRad[MAXC];
uniform int uCount;
uniform vec2 uPoly[MAXP];
uniform int uPolyN;
uniform vec4 uRobe;     // waist y, robe length, density at the waist, density at the hem
uniform float uPx;
uniform float uSeed;
uniform float uTime;
uniform vec4 uEye;
uniform float uFlash;
uniform float uRedFlash;
uniform float uDissolve;
uniform float uFeetY;
uniform float uTone;
uniform float uWet;
uniform vec3 uPaper;
varying vec2 vW;

float smin(float a, float b, float k) { float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }

float sdPoly(vec2 p) {
  if (uPolyN < 3) return 1e3;
  float d = dot(p - uPoly[0], p - uPoly[0]);
  float s = 1.0;
  int j = uPolyN - 1;
  for (int i = 0; i < MAXP; i++) {
    if (i >= uPolyN) break;
    vec2 vi = uPoly[i];
    vec2 vj = uPoly[j];
    vec2 e = vj - vi;
    vec2 w = p - vi;
    vec2 b = w - e * clamp(dot(w, e) / max(dot(e, e), 1e-6), 0.0, 1.0);
    d = min(d, dot(b, b));
    bool c1 = p.y >= vi.y;
    bool c2 = p.y < vj.y;
    bool c3 = e.x * w.y > e.y * w.x;
    if ((c1 && c2 && c3) || (!c1 && !c2 && !c3)) s = -s;
    j = i;
  }
  return s * sqrt(d);
}

void main() {
  vec2 p = vW;
  float d0 = 1e3, d1 = 1e3, d3 = 1e3;
  float n0 = 1e3, n1 = 1e3, n3 = 1e3;
  vec2 s0 = vec2(0.0), s1 = vec2(0.0), s3 = vec2(0.0);
  float A0 = 0.0, W0 = 1e-4, A1 = 0.0, W1 = 1e-4, A3 = 0.0, W3 = 1e-4;
  float R0 = 0.0, R1 = 0.0, R3 = 0.0;
  for (int i = 0; i < MAXC; i++) {
    if (i >= uCount) break;
    vec4 c = uCap[i];
    vec4 r = uRad[i];
    vec2 pa = p - c.xy;
    vec2 ba = c.zw - c.xy;
    float bb = max(dot(ba, ba), 1e-6);
    float h = clamp(dot(pa, ba) / bb, 0.0, 1.0);
    float d = length(pa - ba * h) - mix(r.x, r.y, h);
    float il = inversesqrt(bb);
    vec2 st = vec2(h / il, (pa.x * ba.y - pa.y * ba.x) * il);
    float dens = floor(r.w) / 20.0;
    float dry = fract(r.w);
    float wgt = exp(-max(d, 0.0) * 45.0);
    if (r.z < 0.5) { if (d < n0) { n0 = d; s0 = st; } d0 = smin(d0, d, 0.035); A0 += wgt * dens; W0 += wgt; R0 += wgt * dry; }
    else if (r.z < 1.5) { if (d < n1) { n1 = d; s1 = st; } d1 = smin(d1, d, 0.05); A1 += wgt * dens; W1 += wgt; R1 += wgt * dry; }
    else { if (d < n3) { n3 = d; s3 = st; } d3 = smin(d3, d, 0.03); A3 += wgt * dens; W3 += wgt; R3 += wgt * dry; }
  }
  float d2 = sdPoly(p);
  // living edges: a slow crawl plus fine tooth
  float en = nR(p * 0.8 + vec2(uSeed, uTime * 0.035)) - 0.5;
  float ef = nR(p * 3.7 + vec2(uSeed * 3.1, 0.0)) - 0.5;
  // a struck body shudders: its edge breaks up for a few frames
  float disp = (en * 0.028 + ef * 0.013) * (1.0 + uFlash * 1.6);
  float aa = uPx * 1.25;
  float bl = nA(p * 1.1 + uSeed);
  float e0 = d0 + disp, e1 = d1 + disp, e3 = d3 + disp * 0.8;
  float e2 = d2 + disp * 1.6 + (bl - 0.5) * 0.035;
  float c0 = 1.0 - smoothstep(-aa, aa, e0);
  float c1 = 1.0 - smoothstep(-aa, aa, e1);
  float c2 = 1.0 - smoothstep(-aa * 1.8, aa * 1.8, e2);
  float c3 = 1.0 - smoothstep(-aa, aa, e3);
  if (c0 + c1 + c2 + c3 < 0.002) discard;
  float wash = 0.82 + 0.32 * nA(p * 2.1 + uSeed * 1.7);
  // far limbs: pale wash with a pooled rim
  float b0 = nB(vec2(s0.y * 4.5 + uSeed, s0.x * 0.35));
  float D0 = (A0 / W0) * (0.8 + 0.35 * b0) * wash;
  D0 = mix(D0, D0 * 1.7, 1.0 - smoothstep(0.0, 0.03, -e0));
  // body: washes that thicken at the edges, bristle streaks along each limb
  float b1 = nB(vec2(s1.y * 3.6 + uSeed * 1.3, s1.x * 0.3));
  float base1 = A1 / W1;
  float D1 = base1 * (0.88 + 0.2 * b1) * wash;
  float rim1 = 1.0 - smoothstep(0.0, 0.03, -e1);
  D1 = mix(D1, max(D1, 0.86), rim1 * 0.75);
  // robe: a wash that lightens toward the hem, with long folds and a wet rim
  float lv = clamp((uRobe.x - p.y) / max(uRobe.y, 0.1), 0.0, 1.0);
  float fold = nB(vec2(p.x * 1.6 + uSeed, p.y * 0.12));
  float D2 = mix(uRobe.z, uRobe.w, lv) * (0.72 + 0.45 * fold) * (0.75 + 0.45 * bl) * uWet;
  float rim2 = 1.0 - smoothstep(0.0, 0.045, -e2);
  D2 = mix(D2, max(D2, 0.72), rim2 * 0.8);
  // near arm
  float b3 = nB(vec2(s3.y * 5.0 + uSeed * 0.7, s3.x * 0.35));
  float D3 = (A3 / W3) * (0.82 + 0.28 * b3) * wash;
  D3 = mix(D3, max(D3, 0.88), (1.0 - smoothstep(0.0, 0.025, -e3)) * 0.7);
  // dry brush on fast limbs: gaps open from the edges inward
  float dry1 = R1 / W1, dry3 = R3 / W3, dry0 = R0 / W0;
  float g1 = nB(vec2(s1.y * 8.0 + 3.1, s1.x * 1.1));
  float g3 = nB(vec2(s3.y * 9.0 + 1.7, s3.x * 1.2));
  float g0 = nB(vec2(s0.y * 8.0 + 5.3, s0.x * 1.1));
  D1 *= mix(1.0, smoothstep(0.3, 0.55, g1 - e1 * 5.0), clamp(dry1, 0.0, 1.0));
  D3 *= mix(1.0, smoothstep(0.3, 0.55, g3 - e3 * 5.0), clamp(dry3, 0.0, 1.0));
  D0 *= mix(1.0, smoothstep(0.3, 0.55, g0 - e0 * 5.0), clamp(dry0, 0.0, 1.0));
  // compose back to front
  float D = c0 * D0;
  D = mix(D, D1, c1);
  D = mix(D, D2, c2);
  // a broken hairline of bare paper keeps the near arm apart from the body
  float halo = (1.0 - smoothstep(-aa, aa, e3 - 0.0075)) * (1.0 - c3);
  halo *= smoothstep(0.45, 0.7, nB(vec2(s3.x * 2.5 + uSeed, 0.3)));
  D *= 1.0 - halo * 0.7;
  D = mix(D, D3, c3);
  // eye: a slit of bare paper, red on the rival's second form
  vec2 ed = (p - uEye.xy) / vec2(uEye.z * 1.9, uEye.z);
  float eye = (1.0 - smoothstep(0.6, 1.0, length(ed))) * c1 * (1.0 - c3);
  // a red flash (open to a counter) bleeds in from the edges of the figure
  float edgeAll = min(min(e0, e1), min(e2, e3));
  float redRim = 1.0 - smoothstep(0.0, 0.07, -edgeAll);
  float redAmt = uRedFlash * mix(0.22, 1.0, redRim);
  if (uEye.w > 0.5) { redAmt = max(redAmt, eye); D = max(D, eye); }
  else D *= 1.0 - eye * 0.9;
  // paper absorbs unevenly
  D *= 0.86 + 0.2 * nG(p * 0.9);
  D *= 1.0 - uFlash * 0.15;
  // melting into the paper
  if (uDissolve > 0.0) {
    float hgt = p.y - uFeetY;
    float n = nR(p * 1.4 + vec2(uSeed, 0.0));
    float thr = uDissolve * 2.6 - (1.0 - clamp(hgt / 2.0, 0.0, 1.0)) * 0.9;
    D *= 1.0 - smoothstep(n - 0.15, n + 0.15, thr);
  }
  D = clamp(D, 0.0, 1.0) * uTone;
  // the figure keeps its paper: what lies behind is held back, as a painter reserves the figure
  float cov = max(max(c0, c1), max(c2, c3));
  if (uDissolve > 0.0) cov *= 1.0 - smoothstep(0.2, 0.7, uDissolve);
  float occ = cov * 0.88 * uTone;
  float a = D + (1.0 - D) * occ;
  if (a < 0.004) discard;
  vec3 ink = mix(uInk, uRed, clamp(redAmt, 0.0, 1.0));
  vec3 col = (ink * D + uPaper * (1.0 - D) * occ) / a;
  gl_FragColor = vec4(col, a);
}
`;

export function makeBodyMaterial(noise) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uNoise: { value: noise }, uInk: { value: INK }, uRed: { value: RED }, uDry: { value: 0 },
      uCap: { value: new Float32Array(MAXC * 4) }, uRad: { value: new Float32Array(MAXC * 4) },
      uPoly: { value: new Float32Array(32) }, uPolyN: { value: 0 }, uRobe: { value: new THREE.Vector4(1, 0.5, 0.5, 0.3) },
      uCount: { value: 0 }, uPx: { value: 0.01 }, uSeed: { value: 0 }, uTime: { value: 0 },
      uEye: { value: new THREE.Vector4() }, uFlash: { value: 0 }, uRedFlash: { value: 0 },
      uDissolve: { value: 0 }, uFeetY: { value: 0 }, uTone: { value: 1 }, uWet: { value: 1 }, uPaper: { value: PAPER },
    },
    vertexShader: VERT, fragmentShader: FRAG,
    transparent: true, depthTest: false, depthWrite: false,
  });
}

const QUAD = new THREE.PlaneGeometry(1, 1);

export class InkBody {
  constructor(noise, seed) {
    this.mat = makeBodyMaterial(noise);
    this.mat.uniforms.uSeed.value = seed;
    this.mesh = new THREE.Mesh(QUAD, this.mat);
    this.mesh.frustumCulled = false;
    this.cap = this.mat.uniforms.uCap.value;
    this.rad = this.mat.uniforms.uRad.value;
    this.n = 0;
    this.minX = 0; this.maxX = 0; this.minY = 0; this.maxY = 0;
    this.sq = 1; this.pivot = 0;
  }

  add(a, b, ra, rb, group, dens, dry = 0) {
    if (this.n >= MAXC) return;
    const i = this.n++ * 4;
    const s = this.sq, pv = this.pivot;
    const ax = pv + (a.x - pv) * s, bx = pv + (b.x - pv) * s;
    this.cap[i] = ax; this.cap[i + 1] = a.y; this.cap[i + 2] = bx; this.cap[i + 3] = b.y;
    this.rad[i] = ra; this.rad[i + 1] = rb; this.rad[i + 2] = group;
    this.rad[i + 3] = Math.round(clamp(dens, 0, 1) * 20) + Math.min(0.99, Math.max(0, dry));
    const r = Math.max(ra, rb) + 0.07;
    this.grow(ax - r, a.y - r); this.grow(ax + r, a.y + r); this.grow(bx - r, b.y - r); this.grow(bx + r, b.y + r);
  }

  grow(x, y) {
    if (x < this.minX) this.minX = x; if (x > this.maxX) this.maxX = x;
    if (y < this.minY) this.minY = y; if (y > this.maxY) this.maxY = y;
  }

  // Pack the skeleton of fighter p into the shader.
  update(p, o) {
    const b = p.body, J = b.J, B = b.B;
    const R = B.r;
    this.n = 0;
    this.minX = this.minY = 1e9; this.maxX = this.maxY = -1e9;
    this.sq = 1 - b.flip * 0.85;
    this.pivot = J.pelvis.x;
    // dry brush only on a striking fighter's fast limbs; a body thrown by a hit keeps its ink
    const striking = p.state === 'attack' || p.state === 'dash' || p.state === 'throw';
    const dry = (n) => (striking ? clamp((b.speed[n] - 4) / 7, 0, 0.75) : 0);
    const f = b.f;
    const tmpA = this._ta || (this._ta = { x: 0, y: 0 });
    const tmpB = this._tb || (this._tb = { x: 0, y: 0 });
    const heavy = B.hair === 'hat' ? 0.06 : 0;
    // far limbs: a pale wash
    this.add(J.sF, J.eF, R.upper[0] * 0.95, R.upper[1] * 0.95, 0, 0.42, dry('eF'));
    this.add(J.eF, J.hF, R.fore[0] * 0.95, R.fore[1] * 0.95, 0, 0.46, dry('hF'));
    this.add(J.hF, J.hF, R.hand, R.hand, 0, 0.62, 0);
    this.add(J.hipF, J.kF, R.thigh[0], R.thigh[1], 0, 0.4, dry('kF'));
    this.add(J.kF, J.aF, R.shin[0], R.shin[1], 0, 0.46, dry('aF'));
    this.add(J.heelF, J.toeF, R.foot[0], R.foot[1], 0, 0.62, 0);
    // body
    this.add(J.pelvis, J.mid, R.hip, R.waist, 1, 0.7 + heavy, 0);
    tmpA.x = lerp(J.mid.x, J.neck.x, 0.72); tmpA.y = lerp(J.mid.y, J.neck.y, 0.72);
    this.add(J.mid, tmpA, R.waist, R.chest, 1, 0.72 + heavy, dry('neck') * 0.5);
    this.add(tmpA, J.neck, R.chest * 0.9, R.neck, 1, 0.8 + heavy, 0);
    this.add(J.neck, J.headC, R.neck, R.neck * 0.9, 1, 0.75, 0);
    this.add(J.headC, J.headC, B.headR, B.headR, 1, 0.95, 0);
    this.add(J.headC, J.chin, B.headR * 0.72, B.headR * 0.42, 1, 0.9, 0);
    this.add(J.hipN, J.kN, R.thigh[0], R.thigh[1], 1, 0.74, dry('kN'));
    this.add(J.kN, J.aN, R.shin[0], R.shin[1], 1, 0.88, dry('aN'));
    this.add(J.heelN, J.toeN, R.foot[0], R.foot[1], 1, 0.95, 0);
    // head pieces
    const hx = J.headC.x, hy = J.headC.y;
    // the head's own up: from the neck through the head
    const ux = (hx - J.neck.x), uy = (hy - J.neck.y);
    const ul = Math.hypot(ux, uy) || 1;
    const nx = ux / ul, ny = uy / ul;
    if (B.hair === 'knot') {
      tmpA.x = hx + nx * B.headR * 1.05 - f * 0.03; tmpA.y = hy + ny * B.headR * 1.05;
      this.add(tmpA, tmpA, 0.04, 0.04, 1, 0.95, 0);
    } else if (B.hair === 'hat') {
      // a wide conical hat: a flat brim thick at the middle and a low crown
      const px = ny, py = -nx;
      const cx = hx + nx * 0.075, cy = hy + ny * 0.075;
      tmpA.x = cx; tmpA.y = cy;
      tmpB.x = cx - px * 0.36 - nx * 0.05; tmpB.y = cy - py * 0.36 - ny * 0.05;
      this.add(tmpA, tmpB, 0.05, 0.012, 1, 0.92, 0);
      tmpB.x = cx + px * 0.36 - nx * 0.05; tmpB.y = cy + py * 0.36 - ny * 0.05;
      this.add(tmpA, tmpB, 0.05, 0.012, 1, 0.92, 0);
      tmpB.x = cx + nx * 0.2; tmpB.y = cy + ny * 0.2;
      this.add(tmpA, tmpB, 0.16, 0.018, 1, 0.92, 0);
    } else if (B.hair === 'tail') {
      tmpA.x = hx + nx * B.headR * 0.9 - f * 0.05; tmpA.y = hy + ny * B.headR * 0.9;
      this.add(tmpA, tmpA, 0.042, 0.042, 1, 0.95, 0);
    } else if (B.hair === 'hood') {
      tmpA.x = hx - f * 0.1 + nx * 0.05; tmpA.y = hy + ny * 0.05;
      this.add(J.headC, tmpA, B.headR * 1.22, B.headR * 0.9, 1, 0.9, 0);
      tmpB.x = hx - f * 0.15; tmpB.y = hy - 0.24;
      this.add(tmpA, tmpB, B.headR * 0.85, B.headR * 0.55, 1, 0.82, 0);
    }
    // near arm on top
    this.add(J.sN, J.eN, R.upper[0], R.upper[1], 3, 0.72, dry('eN'));
    this.add(J.eN, J.hN, R.fore[0], R.fore[1], 3, 0.82, dry('hN'));
    this.add(J.hN, J.hN, R.hand, R.hand, 3, 0.95, 0);
    // robe: a polygon from the front hem chain and the back hem chain
    const rf = b.robeF, rb = b.robeB, lv = B.robe.levels;
    const poly = this.mat.uniforms.uPoly.value;
    let k = 0;
    const s = this.sq, pv = this.pivot;
    const put = (x, y) => { if (k < 16) { const xx = pv + (x - pv) * s; poly[k * 2] = xx; poly[k * 2 + 1] = y; k++; this.grow(xx - 0.12, y - 0.12); this.grow(xx + 0.12, y + 0.12); } };
    for (let i = 0; i <= lv; i++) put(rf.x[i], rf.y[i]);
    // a slightly rounded hem
    put((rf.x[lv] * 0.5 + rb.x[lv] * 0.5), Math.min(rf.y[lv], rb.y[lv]) - 0.02);
    for (let i = lv; i >= 0; i--) put(rb.x[i], rb.y[i]);
    this.mat.uniforms.uPolyN.value = k;
    const robeTop = J.pelvis.y + 0.04;
    const robeLen = Math.max(0.2, robeTop - Math.min(rf.y[lv], rb.y[lv]));
    this.mat.uniforms.uRobe.value.set(robeTop, robeLen, B.hair === 'hood' ? 0.74 : 0.66, B.hair === 'hood' ? 0.48 : 0.38);

    const u = this.mat.uniforms;
    u.uCount.value = this.n;
    u.uPx.value = o.px;
    u.uTime.value = o.time;
    u.uEye.value.set(this.pivot + (J.eye.x - this.pivot) * this.sq, J.eye.y, B.headR * 0.13, p.form === 2 ? 1 : 0);
    u.uFlash.value = p.flash > 0 ? p.flash / 6 : 0;
    u.uRedFlash.value = p.redFlash > 0 ? Math.min(1, p.redFlash / 10) : 0;
    u.uDissolve.value = b.dissolve;
    u.uFeetY.value = 0;
    u.uTone.value = o.tone ?? 1;
    u.uWet.value = p.form === 2 ? 1.25 : 1;
    const w = this.maxX - this.minX, h = this.maxY - this.minY;
    this.mesh.position.set((this.minX + this.maxX) / 2, (this.minY + this.maxY) / 2, 0);
    this.mesh.scale.set(Math.max(0.01, w), Math.max(0.01, h), 1);
  }
}

// ---------------------------------------------------------------- weapons and cloth as strokes
const tmpPts = new Float32Array(64);
const tmpW = new Float32Array(32);
const tmpIn = new Float32Array(64);
const tmpOut = new Float32Array(64);
const accP = new Float32Array(40);
const accW = new Float32Array(20);

function chainStroke(batch, c, w0, w1, o) {
  const n = c.n;
  for (let i = 0; i < n; i++) {
    tmpPts[i * 2] = c.x[i]; tmpPts[i * 2 + 1] = c.y[i];
    const t = i / (n - 1);
    tmpW[i] = lerp(w0, w1, t) * (i === 0 ? 0.7 : 1);
  }
  batch.ribbon(tmpPts, n, tmpW, o);
}

export function drawFighterStrokes(p, back, front, o) {
  const b = p.body, J = b.J, B = b.B, W = b.W;
  const f = b.f;
  const sq = 1 - b.flip * 0.85, pv = J.pelvis.x;
  const X = (x) => pv + (x - pv) * sq;
  const seed = p.side * 3.7 + 1.3;
  const red = o.isPlayer ? 1 : 0;
  const tone = o.tone ?? 1;
  const diss = 1 - b.dissolve;
  if (diss <= 0.02) return;
  const dens = 0.92 * tone * diss;
  // cloth tails
  for (const c of b.tails) {
    if (c.kind === 'sash') chainStroke(front, c, c.w0, c.w1, { seed: seed + c.idx, dens: (red ? 0.95 : 0.85) * tone * diss, red, dry: 0.15, wet: 0.5 });
    else if (c.kind === 'band') chainStroke(back, c, c.w0, c.w1, { seed: seed + 2 + c.idx, dens: (red ? 0.95 : 0.8) * tone * diss, red, dry: 0.2 });
    else if (c.kind === 'hair') chainStroke(back, c, c.w0, c.w1, { seed: seed + 5, dens: dens, dry: 0.45, wet: 0.2 });
    else if (c.kind === 'sleeve') chainStroke(c.idx ? back : front, c, c.w0, c.w1, { seed: seed + 6 + c.idx, dens: (red ? 0.9 : 0.55) * tone * diss, red: red, dry: 0.3 });
    else if (c.kind === 'cloak' && c.idx !== 1) chainStroke(back, c, c.w0, c.w1, { seed: seed + 8 + c.idx, dens: 0.62 * tone * diss, dry: 0.55, wet: 0.7 });
  }
  // calligraphic accents: the line of the back, the front edge of the robe, the shin
  {
    const R = B.r;
    let dx = J.neck.x - J.pelvis.x, dy = J.neck.y - J.pelvis.y;
    const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
    const bx = -f * dy, by = f * dx;
    const sd = clamp((b.speed.neck - 2) / 5, 0, 1);
    const ax = lerp(J.mid.x, J.neck.x, 0.72), ay = lerp(J.mid.y, J.neck.y, 0.72);
    accP[0] = X(J.neck.x + bx * R.neck * 1.2 + dx * 0.02); accP[1] = J.neck.y + by * R.neck * 1.2 + dy * 0.02;
    accP[2] = X(ax + bx * R.chest * 0.98); accP[3] = ay + by * R.chest * 0.98;
    accP[4] = X(J.mid.x + bx * R.waist * 1.02); accP[5] = J.mid.y + by * R.waist * 1.02;
    accP[6] = X(J.pelvis.x + bx * R.hip * 0.95); accP[7] = J.pelvis.y + by * R.hip * 0.95;
    accW[0] = 0.006; accW[1] = 0.017; accW[2] = 0.014; accW[3] = 0.005;
    front.ribbon(accP, 4, accW, { seed: seed + 40, dens: 0.88 * tone * diss, dry: 0.3 + sd * 0.4, wet: 0.3 });
    // robe front edge
    const rf = b.robeF, rb2 = b.robeB, lv = B.robe.levels;
    for (let i = 0; i <= lv; i++) { accP[i * 2] = X(rf.x[i] + f * 0.006); accP[i * 2 + 1] = rf.y[i]; accW[i] = lerp(0.006, 0.013, Math.sin((i / lv) * Math.PI * 0.9)); }
    front.ribbon(accP, lv + 1, accW, { seed: seed + 41, dens: 0.72 * tone * diss, dry: 0.45, wet: 0.2 });
    // hem
    front.line(X(rf.x[lv]), rf.y[lv], X(rb2.x[lv]), rb2.y[lv], 0.01, 0.005, { seed: seed + 43, dens: 0.55 * tone * diss, dry: 0.6 }, 4);
    // shin
    front.line(X(J.kN.x + f * R.shin[0] * 0.85), J.kN.y, X(J.aN.x + f * R.shin[1] * 0.9), J.aN.y + 0.02, 0.012, 0.005, { seed: seed + 42, dens: 0.85 * tone * diss, dry: 0.35 }, 4);
  }
  // sash band across the waist
  if (B.sash[0] > 0) {
    const px = J.pelvis.x, py = J.pelvis.y;
    const rr = B.r.hip * 1.02;
    front.line(X(px - f * rr), py + 0.05, X(px + f * rr), py + 0.075, 0.034, 0.03, { seed: seed + 9, dens: (red ? 0.96 : 0.9) * tone * diss, red, dry: 0.1 }, 4);
  }
  if (B.band) {
    const hx = J.headC.x, hy = J.headC.y, r = B.headR;
    front.line(X(hx - f * r * 0.95), hy + r * 0.28, X(hx + f * r * 0.85), hy + r * 0.42, 0.02, 0.016, { seed: seed + 10, dens: (red ? 0.96 : 0.85) * tone * diss, red, dry: 0.1 }, 4);
  }
  // weapons
  const spd = clamp((b.speed.wTip - 4) / 10, 0, 1);
  drawWeapon(front, W, J.hN, J.wTip, J.wBase, X, seed, dens, spd, p, true);
  if (W.kind === 'fans') drawWeapon(back, W, J.hF, J.wTip2, J.wBase2, X, seed + 4, dens * 0.6, clamp((b.speed.wTip2 - 4) / 10, 0, 1), p, false);
}

function drawWeapon(batch, W, hand, tip, base, X, seed, dens, spd, p, near) {
  const hx = X(hand.x), hy = hand.y, tx = X(tip.x), ty = tip.y, bx = X(base.x), by = base.y;
  let dx = tx - hx, dy = ty - hy;
  const L = Math.hypot(dx, dy) || 1;
  dx /= L; dy /= L;
  const nx = -dy, ny = dx;
  const dry = 0.1 + spd * 0.6;
  if (W.kind === 'blade') {
    batch.line(bx, by, hx, hy, 0.022, 0.024, { seed: seed + 11, dens, dry: 0.2 }, 3);
    batch.line(hx + dx * 0.02 - nx * 0.065, hy + dy * 0.02 - ny * 0.065, hx + dx * 0.02 + nx * 0.065, hy + dy * 0.02 + ny * 0.065, 0.016, 0.016, { seed: seed + 12, dens }, 3);
    // the blade: slight curve, tapering to a point
    const n = 9;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const bend = Math.sin(t * Math.PI) * 0.018;
      tmpPts[i * 2] = hx + dx * (0.04 + t * (L - 0.04)) + nx * bend;
      tmpPts[i * 2 + 1] = hy + dy * (0.04 + t * (L - 0.04)) + ny * bend;
      tmpW[i] = t < 0.8 ? lerp(0.022, 0.017, t / 0.8) : lerp(0.017, 0.002, (t - 0.8) / 0.2);
    }
    batch.ribbon(tmpPts, n, tmpW, { seed: seed + 13, dens: dens * 1.02, dry: dry * 0.6, wet: 0.2 });
    // a pale wash along the edge reads as steel
    for (let i = 0; i < n; i++) { tmpPts[i * 2] += nx * 0.022; tmpPts[i * 2 + 1] += ny * 0.022; tmpW[i] = 0.03 * (1 - (i / (n - 1)) * 0.7); }
    batch.ribbon(tmpPts, n, tmpW, { seed: seed + 14, dens: dens * 0.16, mode: 2 });
  } else if (W.kind === 'maul') {
    batch.line(bx, by, tx, ty, 0.026, 0.028, { seed: seed + 11, dens, dry: 0.35 }, 6);
    // the inkstone head
    const cx = tx + dx * 0.06, cy = ty + dy * 0.06;
    batch.line(cx - nx * 0.17, cy - ny * 0.17, cx + nx * 0.17, cy + ny * 0.17, 0.12, 0.11, { seed: seed + 12, dens: dens * 1.05, dry: 0.15 + spd * 0.3, wet: 0.9 }, 5);
    batch.line(cx - nx * 0.2 + dx * 0.02, cy - ny * 0.2 + dy * 0.02, cx + nx * 0.2 + dx * 0.02, cy + ny * 0.2 + dy * 0.02, 0.15, 0.15, { seed: seed + 15, dens: dens * 0.2, mode: 2 }, 4);
  } else if (W.kind === 'fans') {
    const ang = Math.atan2(dy, dx);
    const span = 0.62;
    const R = W.len;
    const k = 7;
    for (let i = 0; i < k; i++) {
      const a = ang - span / 2 + (span * i) / (k - 1);
      batch.line(hx, hy, hx + Math.cos(a) * R, hy + Math.sin(a) * R, 0.0055, 0.004, { seed: seed + 20 + i, dens: dens * 0.9, dry: 0.1 }, 3);
    }
    const m = 8;
    for (let i = 0; i < m; i++) {
      const a = ang - span / 2 + (span * i) / (m - 1);
      tmpIn[i * 2] = hx + Math.cos(a) * R * 0.42; tmpIn[i * 2 + 1] = hy + Math.sin(a) * R * 0.42;
      tmpOut[i * 2] = hx + Math.cos(a) * R; tmpOut[i * 2 + 1] = hy + Math.sin(a) * R;
    }
    // folding paper of the fan: a wash between the ribs
    for (let i = 0; i < m; i++) {
      tmpPts[i * 2] = (tmpIn[i * 2] + tmpOut[i * 2]) / 2; tmpPts[i * 2 + 1] = (tmpIn[i * 2 + 1] + tmpOut[i * 2 + 1]) / 2;
      tmpW[i] = R * 0.29;
    }
    batch.ribbon(tmpPts, m, tmpW, { seed: seed + 30, dens: dens * (p.side === 0 ? 0.5 : 0.42), red: p.side === 0 && near ? 0.0 : 0, mode: 2, wet: 0.9 });
    for (let i = 0; i < m; i++) { tmpPts[i * 2] = tmpOut[i * 2]; tmpPts[i * 2 + 1] = tmpOut[i * 2 + 1]; tmpW[i] = 0.011; }
    batch.ribbon(tmpPts, m, tmpW, { seed: seed + 31, dens: dens, dry: dry * 0.5 });
  } else if (W.kind === 'brush') {
    const shaftEnd = 0.68;
    batch.line(bx, by, hx + dx * L * shaftEnd, hy + dy * L * shaftEnd, 0.019, 0.021, { seed: seed + 11, dens, dry: 0.25 }, 8);
    const fx = hx + dx * L * shaftEnd, fy = hy + dy * L * shaftEnd;
    batch.line(fx - dx * 0.03, fy - dy * 0.03, fx + dx * 0.05, fy + dy * 0.05, 0.032, 0.034, { seed: seed + 12, dens }, 2);
    // bristle head, wet and dripping, red on the second form
    const n = 8;
    const hl = L * (1 - shaftEnd) + 0.06;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const sway = Math.sin(t * 2.4) * 0.03 * spd;
      tmpPts[i * 2] = fx + dx * (0.05 + t * hl) + nx * sway;
      tmpPts[i * 2 + 1] = fy + dy * (0.05 + t * hl) + ny * sway;
      tmpW[i] = t < 0.3 ? lerp(0.04, 0.062, t / 0.3) : lerp(0.062, 0.003, (t - 0.3) / 0.7);
    }
    batch.ribbon(tmpPts, n, tmpW, { seed: seed + 13, dens: dens * 1.05, dry: 0.3 + dry * 0.4, wet: 0.8, red: p.form === 2 ? 1 : 0 });
  }
}
