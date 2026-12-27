// The sheet: warm paper with fibres, far mountains in washes with parallax, a red sun, the floor,
// soft contact shadows, and the stain map that keeps every splash of the fight.
// Also the splat shader used both live (wet, bleeding) and when a splat dries into the stain map.

import * as THREE from 'three';
import { GLSL_COMMON, INK, RED, PAPER } from './strokes.js';

export const STAIN_RECT = [-8.5, -2.6, 8.5, 5.9];

const BG_VERT = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy * 2.0, 0.0, 1.0); }
`;

const BG_FRAG = /* glsl */`
${GLSL_COMMON}
uniform sampler2D uStain;
uniform vec4 uStainRect;
uniform vec4 uCam;
uniform vec3 uPaper;
uniform float uStage;
uniform float uTime;
uniform float uFlood;
uniform float uFreeze;
uniform vec4 uShadow;   // x of fighter A, x of fighter B, width A, width B
uniform vec2 uShadowA;  // strength A, strength B
uniform float uFloorY;  // screen fraction for the floor fade (unused in world)
uniform float uSunX;
varying vec2 vUv;

float ridge(float x, float seed, float freq, float sharp) {
  float a = nR(vec2(x * freq, seed));
  float b = nR(vec2(x * freq * 2.9, seed + 0.37));
  float c = nR(vec2(x * freq * 7.3, seed + 0.71));
  float h = a * 0.7 + b * 0.24 + c * 0.06;
  return pow(h, sharp);
}

// one wash layer of mountains: returns ink density
float mountains(vec2 wp, float par, float sc, float base, float amp, float seed, float freq, float sharp, float dens) {
  float lx = uCam.x * par + (wp.x - uCam.x) * sc;
  float h = base + amp * ridge(lx, seed, freq, sharp);
  float ly = wp.y;
  float inside = h - ly;
  float edgeN = (nR(vec2(lx * 3.0, ly * 0.5 + seed)) - 0.5) * 0.12;
  float m = smoothstep(-0.02, 0.06, inside + edgeN);
  // dark ridge tops dissolving into mist below
  float fade = 1.0 - smoothstep(0.0, amp * 0.9 + 0.4, inside);
  float tex = 0.68 + 0.38 * nA(vec2(lx * 0.45, ly * 0.55) + seed) + 0.22 * (nB(vec2(lx * 0.7 + ly * 0.45, ly * 0.035 - lx * 0.02 + seed)) - 0.5);
  float rim = 1.0 + 0.6 * (1.0 - smoothstep(0.0, 0.08, inside + edgeN));
  return m * dens * (0.25 + 0.75 * fade) * tex * rim;
}

// a boulder in ink: a lumpy dome standing on the ground line, shadowed on its right,
// a wet dark rim along the crown, diagonal axe-cut texture and a few moss dots
float rock(vec2 wp, float cx, float par, float hw, float hh, float seed, float dens) {
  vec2 c = vec2(cx + uCam.x * par, -0.02);
  vec2 q = (wp - c) / vec2(hw, hh);
  if (q.y < -0.1 || abs(q.x) > 1.5 || q.y > 1.5) return 0.0;
  float a = atan(q.y, q.x);
  float wob = (nR(vec2(a * 0.25 + seed, seed)) - 0.5) * 0.4 + (nR(vec2(a * 1.1 + seed * 2.0, 0.3)) - 0.5) * 0.12;
  float d = (length(q) - 1.0 - wob) * min(hw, hh);
  float inside = -d;
  float fill = smoothstep(-0.005, 0.02, inside) * smoothstep(-0.06, 0.0, wp.y);
  if (fill <= 0.0) return 0.0;
  float shade = mix(0.22, 0.6, smoothstep(-0.7, 0.9, q.x - q.y * 0.3));
  float tex = 0.6 + 0.6 * nB(vec2(q.x * 0.9 + q.y * 0.6 + seed, q.y * 0.08 - q.x * 0.05));
  float crown = smoothstep(-0.2, 0.6, q.y + q.x * 0.25);
  float rim = 1.0 + 1.7 * (1.0 - smoothstep(0.0, 0.05, inside)) * crown;
  float moss = (1.0 - smoothstep(0.02, 0.045, nA(wp * 2.3 + seed))) * (1.0 - smoothstep(0.0, 0.12, inside)) * crown;
  return clamp(fill * dens * (shade * tex * rim + moss * 0.6), 0.0, 0.95);
}

void main() {
  vec2 wp = uCam.xy + (vUv * 2.0 - 1.0) * uCam.zw;
  vec3 col = uPaper;
  float f1 = nG(wp * 0.5);
  float f2 = nR(wp * 0.06 + 0.3);
  float f3 = nR(wp * 0.7 + 3.1);
  col *= 0.975 + 0.045 * f2 - 0.04 * f1 + 0.015 * f3;
  float D = 0.0;
  float mist = smoothstep(-0.2, 1.6, wp.y);
  if (uStage < 0.5) {
    D += mountains(wp, 0.12, 0.55, 1.2, 1.8, 0.13, 0.11, 1.3, 0.16);
    D += mountains(wp, 0.3, 0.7, 0.35, 1.2, 0.51, 0.16, 1.1, 0.26);
  } else if (uStage < 1.5) {
    D += mountains(wp, 0.1, 0.5, 1.0, 3.6, 0.77, 0.09, 2.2, 0.18);
    D += mountains(wp, 0.25, 0.65, 0.2, 2.2, 0.29, 0.14, 1.8, 0.3);
    // a far waterfall: a pale vertical gap in the far peak
    float wfx = uCam.x * 0.1 + (wp.x - uCam.x) * 0.5;
    float wf = smoothstep(0.08, 0.0, abs(wfx - 1.7 + (nR(vec2(wp.y * 0.3, 0.9)) - 0.5) * 0.1)) * smoothstep(3.2, 1.0, wp.y) * smoothstep(0.3, 1.2, wp.y);
    D *= 1.0 - wf * 0.8;
  } else {
    // the unfinished scroll: one low ridge and a red sun
    D += mountains(wp, 0.15, 0.6, 0.6, 0.9, 0.91, 0.08, 1.2, 0.2);
  }
  D *= mist;
  if (uStage > 0.5 && uStage < 1.5) {
    D = max(D, rock(wp, -4.6, 0.35, 1.7, 1.35, 0.3, 0.55) * (0.55 + 0.45 * smoothstep(0.0, 1.0, wp.y)));
    D = max(D, rock(wp, 5.3, 0.35, 1.2, 0.85, 0.7, 0.5) * (0.55 + 0.45 * smoothstep(0.0, 0.8, wp.y)));
    D = max(D, rock(wp, -9.0, 0.0, 1.5, 1.2, 1.3, 1.15));
    D = max(D, rock(wp, 9.2, 0.0, 1.7, 1.0, 1.9, 1.15));
  }
  // sky wash, darker toward the top on some sheets
  float sky = smoothstep(2.0, 6.0, wp.y);
  D += sky * (uStage > 1.5 ? 0.03 : 0.06) * (0.6 + 0.6 * nA(wp * 0.15));
  // the flood: the rival's second form floods the sky with a wash
  if (uFlood > 0.0) {
    float n = nR(wp * 0.25 + vec2(0.0, uTime * 0.01)) + nA(wp * 0.4) * 0.3;
    float front = mix(8.0, 1.2, uFlood);
    float fl = smoothstep(front - 0.3, front + 0.6, wp.y + n * 1.2);
    float tex = 0.6 + 0.5 * nA(wp * 0.33 + 0.7) + 0.2 * (nR(wp * 1.3) - 0.5);
    float rim = 1.0 + 0.9 * (1.0 - smoothstep(0.0, 0.35, wp.y + n * 1.2 - front));
    float top = 0.55 + 0.45 * smoothstep(1.5, 5.0, wp.y);
    D = max(D, fl * 0.44 * tex * rim * top * uFlood);
  }
  // floor below the ground line
  float below = smoothstep(0.02, -0.06, wp.y);
  float floorWash = below * (0.07 * smoothstep(-1.6, -0.02, wp.y)) * (0.6 + 0.8 * nB(vec2(wp.y * 3.0, wp.x * 0.05)));
  D += floorWash;
  // contact shadows
  vec2 sa = (wp - vec2(uShadow.x, -0.03)) / vec2(uShadow.z, 0.06);
  vec2 sb = (wp - vec2(uShadow.y, -0.03)) / vec2(uShadow.w, 0.06);
  D += (1.0 - smoothstep(0.3, 1.0, length(sa))) * 0.22 * uShadowA.x;
  D += (1.0 - smoothstep(0.3, 1.0, length(sb))) * 0.22 * uShadowA.y;
  col = mix(col, uInk, clamp(D, 0.0, 1.0) * (0.92 + 0.12 * f1));
  // red sun
  if (uStage > 1.5) {
    // on the title sheet the sun rises behind the chosen warrior; in the rival's duel it hangs to the side
    bool ttl = uStage > 2.5;
    vec2 sp = ttl ? vec2((wp.x - uCam.x * 0.85) - uSunX, wp.y - 1.3) : vec2((wp.x - uCam.x * 0.85) - 2.3, wp.y - 2.05);
    float R = ttl ? 0.78 : 0.43;
    float r = length(sp) + (nR(wp * 0.7) - 0.5) * 0.05 + (nR(wp * 3.0) - 0.5) * 0.02;
    float sun = 1.0 - smoothstep(R - 0.03, R + 0.02, r);
    float tex = 0.7 + 0.25 * nA(sp * 1.3 + 0.3) + 0.12 * nR(sp * 2.6) + 0.25 * (1.0 - smoothstep(0.0, 0.05, R - r));
    float hidden = clamp(D * 2.5, 0.0, 1.0);
    col = mix(col, uRed, sun * 0.82 * tex * (1.0 - hidden * 0.7) * (1.0 - uFlood * 0.3));
  }
  // stains
  vec2 su = (wp - uStainRect.xy) / (uStainRect.zw - uStainRect.xy);
  if (su.x > 0.0 && su.x < 1.0 && su.y > 0.0 && su.y < 1.0) {
    vec4 st = texture2D(uStain, su);
    float k = 0.9 + 0.15 * f1;
    col = mix(col, uInk, clamp(st.r * k, 0.0, 0.95));
    col = mix(col, uRed, clamp(st.g * k, 0.0, 0.95) * (1.0 - st.r * 0.5));
  }
  // aged edges of the sheet
  vec2 q = vUv - 0.5;
  float vig = dot(q, q);
  col *= 1.0 - 0.18 * vig * vig * 6.0 - uFreeze * 0.1 * vig;
  col = mix(col, col * vec3(1.0, 0.95, 0.86), uFreeze * 0.5);
  gl_FragColor = vec4(col, 1.0);
}
`;

export function makeBackdrop(noise, stainTex) {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uNoise: { value: noise }, uInk: { value: INK }, uRed: { value: RED }, uDry: { value: 0 },
      uStain: { value: stainTex }, uStainRect: { value: new THREE.Vector4(...STAIN_RECT) },
      uCam: { value: new THREE.Vector4(0, 1, 4, 2) }, uPaper: { value: PAPER },
      uStage: { value: 0 }, uTime: { value: 0 }, uFlood: { value: 0 }, uFreeze: { value: 0 },
      uShadow: { value: new THREE.Vector4(-1, 1, 0.5, 0.5) }, uShadowA: { value: new THREE.Vector2(1, 1) },
      uFloorY: { value: 0 }, uSunX: { value: 0 },
    },
    vertexShader: BG_VERT, fragmentShader: BG_FRAG, depthTest: false, depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return mesh;
}

// ---------------------------------------------------------------- splats
// per instance: aS = (x, y, size, rot), aT = (grow 0..1, seed, red, kind), aU = (stretch, alpha, 0, 0)
// kinds: 0 splash blot, 1 droplet, 2 dry scuff, 3 ring, 4 puddle, 5 long drag
const SPLAT_VERT = /* glsl */`
attribute vec4 aS;
attribute vec4 aT;
attribute vec4 aU;
varying vec2 vL;
varying vec4 vT;
varying vec4 vU;
varying vec2 vW;
void main() {
  vec2 q = position.xy * 2.0;
  vL = q;
  vT = aT; vU = aU;
  float c = cos(aS.w), s = sin(aS.w);
  vec2 sc = vec2(aS.z * aU.x, aS.z);
  vec2 p = vec2(q.x * sc.x, q.y * sc.y);
  p = vec2(p.x * c - p.y * s, p.x * s + p.y * c) * 0.5 + aS.xy;
  vW = p;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 0.0, 1.0);
}
`;

const SPLAT_FRAG = /* glsl */`
${GLSL_COMMON}
uniform float uCommit;
varying vec2 vL;
varying vec4 vT;
varying vec4 vU;
varying vec2 vW;
void main() {
  float grow = vT.x;
  float seed = vT.y;
  float kind = vT.w;
  float r = length(vL);
  float a = atan(vL.y, vL.x);
  float dens = 0.0;
  if (kind < 0.5) {
    // splash: a blot with ragged lobes, spikes and satellite drops
    // thrown along the blow (+x): long spikes forward, a rounder back
    float fwd = smoothstep(-0.4, 0.9, cos(a));
    float lobes = nR(vec2(a * 0.32 + seed, seed * 0.7));
    float spikes = pow(nB(vec2(a * 0.6 + seed * 1.3, 0.3)), 5.0) * (0.25 + 0.9 * fwd);
    float rad = (0.3 + 0.24 * lobes + 0.5 * spikes * smoothstep(0.2, 1.0, grow)) * mix(0.45, 1.0, grow);
    float fine = (nR(vL * 1.7 + seed) - 0.5) * 0.08;
    float inside = rad - r + fine;
    float m = smoothstep(0.0, 0.03, inside);
    float rim = 1.0 + 0.9 * (1.0 - smoothstep(0.0, 0.12, inside));
    float sat = 1.0 - smoothstep(0.02, 0.04, nA(vL * 1.3 + seed * 2.0));
    sat *= smoothstep(rad + 0.04, rad + 0.12, r) * (1.0 - smoothstep(0.7, 0.95, r)) * fwd;
    dens = max(m * rim * (0.75 + 0.35 * nB(vec2(a * 0.8, r * 0.2 + seed))), sat * 0.9);
  } else if (kind < 1.5) {
    // a drop: a round head (+x) with a tapering tail
    vec2 q = vL;
    float tail = smoothstep(0.6, -1.0, q.x);
    float rad = mix(0.62, 0.12, tail) + (nR(vec2(a * 0.2 + seed, seed)) - 0.5) * 0.12;
    float inside = rad - abs(q.y) * 1.0 - max(0.0, q.x - 0.25) * 1.6;
    inside = min(inside, 0.95 - abs(q.x));
    dens = smoothstep(0.0, 0.12, inside) * (1.0 + 0.6 * (1.0 - smoothstep(0.0, 0.25, inside)));
  } else if (kind < 2.5) {
    // dry scuff: broken horizontal streaks
    float u = vL.x * 0.5 + 0.5;
    float st = nB(vec2(vL.y * 0.25 + seed, u * 0.12 + seed));
    float body = (1.0 - smoothstep(0.55, 1.0, abs(vL.y))) * (1.0 - smoothstep(0.7, 1.0, abs(vL.x)));
    dens = body * smoothstep(0.45, 0.7, st) * 0.7;
  } else if (kind < 3.5) {
    // enso ring drawn around its circle as it grows
    float ang = mod(a - seed * 6.283, 6.283) / 6.283;
    float w = 0.09 + 0.07 * (1.0 - ang);
    float rr = 0.78 + (nR(vec2(a * 0.3 + seed, 0.2)) - 0.5) * 0.06;
    float ring = 1.0 - smoothstep(w * 0.6, w, abs(r - rr));
    float st = nB(vec2((r - rr) * 2.0 + seed, ang * 0.5));
    dens = ring * step(ang, grow * 0.92 + 0.05) * (0.6 + 0.5 * st) * smoothstep(0.0, 0.3, st + 0.25 - ang * 0.25);
  } else if (kind < 4.5) {
    // puddle: flat bleeding pool
    vec2 e = vL;
    float rad = (0.7 + 0.25 * nR(vec2(a * 0.25 + seed, 0.4))) * grow;
    float inside = rad - length(e);
    // a flat pool: soft inside, a darker tide line where it stops spreading
    dens = smoothstep(0.0, 0.12, inside) * (0.45 + 0.35 * nR(vW * 0.8 + seed)) * (1.0 + 1.1 * (1.0 - smoothstep(0.0, 0.08, inside)));
  } else {
    // long drag: a dry brush smear
    float u = vL.x * 0.5 + 0.5;
    float st = nB(vec2(vL.y * 0.22 + seed, u * 0.2));
    float w = mix(1.0, 0.3, u);
    float body = 1.0 - smoothstep(w * 0.6, w, abs(vL.y));
    body *= smoothstep(0.0, 0.08, u) * (1.0 - smoothstep(0.85, 1.0, u));
    dens = body * smoothstep(u * 0.6, u * 0.6 + 0.2, st);
  }
  dens *= vU.y;
  if (dens < 0.004) discard;
  float red = vT.z;
  if (uCommit > 0.5) {
    gl_FragColor = vec4(dens * (1.0 - red) * 0.85, dens * red * 0.9, 0.0, 1.0);
  } else {
    dens *= 0.86 + 0.2 * nG(vW * 0.9);
    gl_FragColor = vec4(mix(uInk, uRed, red), clamp(dens, 0.0, 1.0));
  }
}
`;

export class SplatSet {
  constructor(noise, max, commit) {
    this.max = max;
    const g = new THREE.InstancedBufferGeometry();
    const base = new THREE.PlaneGeometry(1, 1);
    g.index = base.index;
    g.setAttribute('position', base.getAttribute('position'));
    this.S = new Float32Array(max * 4); this.T = new Float32Array(max * 4); this.U = new Float32Array(max * 4);
    this.aS = new THREE.InstancedBufferAttribute(this.S, 4).setUsage(THREE.DynamicDrawUsage);
    this.aT = new THREE.InstancedBufferAttribute(this.T, 4).setUsage(THREE.DynamicDrawUsage);
    this.aU = new THREE.InstancedBufferAttribute(this.U, 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aS', this.aS); g.setAttribute('aT', this.aT); g.setAttribute('aU', this.aU);
    g.instanceCount = 0;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.geo = g;
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uNoise: { value: noise }, uInk: { value: INK }, uRed: { value: RED }, uDry: { value: 0 }, uCommit: { value: commit ? 1 : 0 } },
      vertexShader: SPLAT_VERT, fragmentShader: SPLAT_FRAG,
      transparent: true, depthTest: false, depthWrite: false,
      blending: commit ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    this.n = 0;
  }
  begin() { this.n = 0; }
  push(x, y, size, rot, grow, seed, red, kind, stretch = 1, alpha = 1) {
    if (this.n >= this.max) return false;
    const i = this.n++ * 4;
    this.S[i] = x; this.S[i + 1] = y; this.S[i + 2] = size; this.S[i + 3] = rot;
    this.T[i] = grow; this.T[i + 1] = seed; this.T[i + 2] = red; this.T[i + 3] = kind;
    this.U[i] = stretch; this.U[i + 1] = alpha; this.U[i + 2] = 0; this.U[i + 3] = 0;
    return true;
  }
  end() {
    this.geo.instanceCount = this.n;
    for (const a of [this.aS, this.aT, this.aU]) {
      a.clearUpdateRanges(); a.addUpdateRange(0, this.n * 4); a.needsUpdate = true;
    }
  }
}
