// Shared GLSL and material factories. The look: flat screen print inks, a hard
// terminator with halftone dots in the transition, rim light from the low sun, ink outlines.
import * as THREE from 'three';
import { UNI } from './palette.js';

export const COMMON = /* glsl */`
uniform float uTime;
uniform vec2 uRes;
uniform float uDot;
uniform vec3 uLightDir;
uniform float uHeat;
uniform float uLit;
uniform float uFlood;
uniform float uHype;
uniform float uFlash;
uniform float uReplay;
uniform vec3 uSunPos;
uniform vec3 c_skyTop, c_skyMid, c_skyLow, c_sun, c_glow, c_light, c_shadow, c_deep, c_rim, c_ink, c_haze, c_city, c_cityFar, c_win, c_winOff, c_court, c_courtDark;

float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float hash13(vec3 p3) { p3 = fract(p3 * .1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  float a = hash12(i), b = hash12(i + vec2(1., 0.)), c = hash12(i + vec2(0., 1.)), d = hash12(i + vec2(1., 1.));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }

// screen space halftone: 1 where an ink dot covers this pixel. cover 0..1
float halftone(float cover, float cell, float ang) {
  vec2 p = gl_FragCoord.xy / cell;
  float c = cos(ang), s = sin(ang);
  p = mat2(c, -s, s, c) * p;
  vec2 f = fract(p) - 0.5;
  float d = length(f);
  float r = sqrt(clamp(cover, 0.0, 1.0)) * 0.75;
  float aa = 0.7 / cell;
  return 1.0 - smoothstep(r - aa, r + aa, d);
}

// paper grain so flat fills feel printed
vec3 paper(vec3 c) {
  float g = hash12(floor(gl_FragCoord.xy * 0.5));
  return c * (0.965 + 0.05 * g);
}

// three tone print shading
vec3 inkShade(vec3 base, vec3 n, vec3 v, float sh, float rimAmt) {
  float l = dot(n, uLightDir);
  float lit = smoothstep(-0.02, 0.28, l) * sh;
  vec3 litC = base * c_light * 1.02;
  vec3 darkC = mix(base * (c_shadow * 1.5 + 0.08), c_shadow, 0.3);
  vec3 deepC = mix(darkC, c_deep, 0.35);
  float cover = 1.0 - lit;
  float dt = halftone(cover, uDot, 0.785);
  vec3 c = mix(litC, darkC, dt);
  // the deepest folds get a second, denser screen
  float deep = smoothstep(-0.25, -0.65, l) * (1.0 - lit);
  c = mix(c, deepC, halftone(deep * 0.8, uDot * 0.75, 0.26));
  // low sun rim
  float ndv = max(dot(n, v), 0.0);
  float fres = pow(1.0 - ndv, 2.5);
  float back = clamp(dot(-v, uLightDir) * 0.6 + 0.55, 0.0, 1.0);
  float rim = step(0.48, fres * back * (0.6 + 0.6 * max(l + 0.3, 0.0))) * rimAmt;
  c = mix(c, c_rim * 1.05, rim * 0.9);
  return c;
}
`;

export const SHADOW_FN = /* glsl */`
uniform sampler2D uShadowMap;
uniform mat4 uShadowMat;
uniform float uShadowOn;
float shadowAt(vec3 wp, float bias) {
  if (uShadowOn < 0.5) return 1.0;
  vec4 sc = uShadowMat * vec4(wp, 1.0);
  vec3 s = sc.xyz / sc.w;
  if (s.x < 0.0 || s.x > 1.0 || s.y < 0.0 || s.y > 1.0 || s.z > 1.0) return 1.0;
  float t = 1.0 / 1024.0;
  float r = 0.0;
  r += step(s.z - bias, texture2D(uShadowMap, s.xy + vec2(-t, -t)).r);
  r += step(s.z - bias, texture2D(uShadowMap, s.xy + vec2(t, -t)).r);
  r += step(s.z - bias, texture2D(uShadowMap, s.xy + vec2(-t, t)).r);
  r += step(s.z - bias, texture2D(uShadowMap, s.xy + vec2(t, t)).r);
  return r * 0.25;
}
`;

export function uni(extra = {}) {
  return Object.assign({}, UNI, extra);
}

// ------------------------------------------------------------------ athletes
const BODY_VERT = /* glsl */`
#include <common>
#include <skinning_pars_vertex>
attribute float region;
varying vec3 vN;
varying vec3 vW;
varying vec3 vRest;
varying float vReg;
void main() {
  #include <skinbase_vertex>
  #include <beginnormal_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  vec4 wp = modelMatrix * vec4(transformed, 1.0);
  vW = wp.xyz;
  vN = normalize(mat3(modelMatrix) * objectNormal);
  vRest = position;
  vReg = region;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const BODY_FRAG = /* glsl */`
${COMMON}
uniform vec3 uSkin, uJersey, uJersey2, uShorts, uTrim, uShoe, uShoe2, uSock, uHair;
uniform vec4 uP0; // pelvisY, shoulderY, shoulderX, neckY
uniform vec4 uP1; // headY, h, hair style, band
uniform vec4 uP2; // kneeY, hemY, sockTop, hipX
uniform vec4 uP3; // eyeY, eyeX, headZ, number
uniform vec4 uP4; // elbow rest x,y  wrist rest x,y (left side)
uniform float uGlow;
varying vec3 vN;
varying vec3 vW;
varying vec3 vRest;
varying float vReg;

float segBox(vec2 p, vec2 a, vec2 b, float w) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - w;
}
// chunky seven segment digit, unit box 0..1 x 0..1.6
float digit(vec2 p, int n) {
  float d = 1e5;
  float w = 0.13;
  // segments a b c d e f g
  bool a = n != 1 && n != 4;
  bool b = n != 5 && n != 6;
  bool c = n != 2;
  bool dd = n != 1 && n != 4 && n != 7;
  bool e = n == 0 || n == 2 || n == 6 || n == 8;
  bool f = n != 1 && n != 2 && n != 3 && n != 7;
  bool g = n != 0 && n != 1 && n != 7;
  if (a) d = min(d, segBox(p, vec2(0.0, 1.6), vec2(1.0, 1.6), w));
  if (b) d = min(d, segBox(p, vec2(1.0, 1.6), vec2(1.0, 0.8), w));
  if (c) d = min(d, segBox(p, vec2(1.0, 0.8), vec2(1.0, 0.0), w));
  if (dd) d = min(d, segBox(p, vec2(0.0, 0.0), vec2(1.0, 0.0), w));
  if (e) d = min(d, segBox(p, vec2(0.0, 0.8), vec2(0.0, 0.0), w));
  if (f) d = min(d, segBox(p, vec2(0.0, 1.6), vec2(0.0, 0.8), w));
  if (g) d = min(d, segBox(p, vec2(0.0, 0.8), vec2(1.0, 0.8), w));
  return d;
}
float number(vec2 p, float num) {
  int n = int(num + 0.5);
  if (n < 10) return digit(p + vec2(0.5, 0.8), n);
  float d1 = digit(p + vec2(1.15, 0.8), n / 10);
  float d2 = digit(p + vec2(-0.15, 0.8), n - (n / 10) * 10);
  return min(d1, d2);
}

void main() {
  vec3 p = vRest;
  float h = uP1.y;
  float headY = uP1.x;
  float reg = vReg;
  vec3 base = uSkin;
  float ax = abs(p.x);
  if (reg < 0.5) {
    // skin parts: arms, hands, neck, head
    if (p.y > headY + 0.01 * h) {
      float st = uP1.z;
      float capY = headY + 0.165 * h - 0.25 * max(-p.z, 0.0);
      bool hairCap = (st < 0.5 || st > 2.5) && p.y > capY && p.z < 0.07 * h;
      if (st > 0.5 && st < 1.5 && p.y > headY + 0.14 * h && p.z < 0.06 * h) hairCap = true;
      if (hairCap) base = uHair;
      if (uP1.w > 0.5 && p.y > headY + 0.145 * h - 0.12 * max(-p.z, 0.0) && p.y < headY + 0.178 * h - 0.12 * max(-p.z, 0.0)) base = uTrim;
      if (st > 1.5 && st < 2.5 && p.y < headY + 0.072 * h && p.z > 0.025 * h) base = uHair; // beard
      // face
      if (p.z > uP3.z * 0.55) {
        vec2 e = vec2(ax - uP3.y, p.y - uP3.x);
        float eye = length(e / vec2(0.0115, 0.0068) / h);
        if (eye < 1.0) base = c_ink;
        vec2 bq = vec2(ax - uP3.y - 0.002, p.y - uP3.x - 0.02 * h + (ax - uP3.y) * 0.25);
        if (abs(bq.y) < 0.0045 * h && abs(bq.x) < 0.017 * h) base = mix(uHair, c_ink, 0.5);
      }
    } else if (p.y > uP2.y - 0.3) {
      // wristbands live on the forearm near the wrist
      vec2 el = uP4.xy, wr = uP4.zw;
      vec2 q = vec2(ax, p.y);
      vec2 ew = wr - el;
      float t = dot(q - el, ew) / dot(ew, ew);
      if (uP1.w > 0.5 && t > 0.70 && t < 0.86) base = uTrim;
    }
  } else if (reg < 1.5) {
    // torso: tank top jersey over shorts
    float shY = uP0.y, shX = uP0.z, pelY = uP0.x;
    base = uJersey;
    vec2 ah = vec2((ax - shX) / (0.075 * h), (p.y - shY - 0.02 * h) / (0.16 * h));
    float arm = length(ah);
    vec2 nk = p.z > 0.0 ? vec2(p.x / (0.072 * h), (p.y - shY - 0.055 * h) / (0.13 * h)) : vec2(p.x / (0.07 * h), (p.y - shY - 0.03 * h) / (0.05 * h));
    float neck = length(nk);
    if (arm < 1.0 || neck < 1.0 || p.y > shY + 0.04 * h) base = uSkin;
    else if (arm < 1.16 || neck < 1.14) base = uJersey2;
    // number, front small and back large
    float nd = 1.0;
    if (p.z > 0.04) nd = number(vec2(p.x, p.y - (shY - 0.16 * h)) / (0.05 * h), uP3.w);
    else if (p.z < -0.04) nd = number(vec2(-p.x, p.y - (shY - 0.19 * h)) / (0.075 * h), uP3.w);
    if (base == uJersey && nd < 0.0) base = uJersey2;
    if (p.y < pelY + 0.0 * h) base = uShorts;
    if (p.y < pelY + 0.0 * h && p.y > pelY - 0.03 * h) base = uTrim;
    if (p.y < pelY - 0.03 * h) base = uShorts;
  } else if (reg < 2.5) {
    // legs: shorts, bare knee and shin, socks
    float hipX = uP2.w;
    if (p.y > uP2.y) {
      base = uShorts;
      float a = atan(p.z, ax - hipX);
      if (abs(a) < 0.42 && p.y > uP2.y + 0.02) base = uTrim;
      if (p.y < uP2.y + 0.022) base = uTrim;
    } else if (p.y < uP2.z) {
      base = uSock;
      if (p.y > uP2.z - 0.03 * h && p.y < uP2.z - 0.015 * h) base = uTrim;
    }
  } else if (reg < 3.5) {
    base = uShoe;
    float sideX = abs(ax - uP2.w - 0.014);
    if (p.y < 0.033) base = vec3(0.97, 0.93, 0.85);
    else if (p.y > 0.048 && p.y < 0.078 && sideX > 0.03 && p.z > -0.03) base = uShoe2;
  } else {
    base = uHair;
  }
  vec3 n = normalize(vN);
  vec3 v = normalize(cameraPosition - vW);
  vec3 col = inkShade(base, n, v, 1.0, 1.0);
  // heated: hot rim and a lick of flame color from below
  float hg = uGlow;
  if (hg > 0.0) {
    float f = pow(1.0 - max(dot(n, v), 0.0), 2.0);
    float flick = 0.5 + 0.5 * sin(uTime * 13.0 + vW.y * 9.0);
    col = mix(col, mix(vec3(1.0, 0.82, 0.3), vec3(1.0, 0.35, 0.2), flick), step(0.5, f) * hg * 0.85);
  }
  gl_FragColor = vec4(paper(col), 1.0);
}
`;

export function bodyMaterial(paint) {
  const u = uni({
    uSkin: { value: new THREE.Color() }, uJersey: { value: new THREE.Color() }, uJersey2: { value: new THREE.Color() },
    uShorts: { value: new THREE.Color() }, uTrim: { value: new THREE.Color() }, uShoe: { value: new THREE.Color() },
    uShoe2: { value: new THREE.Color() }, uSock: { value: new THREE.Color() }, uHair: { value: new THREE.Color() },
    uP0: { value: new THREE.Vector4() }, uP1: { value: new THREE.Vector4() }, uP2: { value: new THREE.Vector4() },
    uP3: { value: new THREE.Vector4() }, uP4: { value: new THREE.Vector4() }, uGlow: { value: 0 },
  });
  const m = new THREE.ShaderMaterial({ uniforms: u, vertexShader: BODY_VERT, fragmentShader: BODY_FRAG });
  return m;
}

// ------------------------------------------------------------------ outlines (inverted hull)
const OUTLINE_VERT = /* glsl */`
#include <common>
#include <skinning_pars_vertex>
uniform float uPx;
uniform float uWidth;
uniform vec2 uMis;
void main() {
  #include <skinbase_vertex>
  #include <beginnormal_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  vec4 wp = modelMatrix * vec4(transformed, 1.0);
  vec3 wn = normalize(mat3(modelMatrix) * objectNormal);
  float dist = length(cameraPosition - wp.xyz);
  wp.xyz += wn * uWidth * uPx * dist;
  gl_Position = projectionMatrix * viewMatrix * wp;
  gl_Position.xy += uMis * gl_Position.w;
}
`;
const OUTLINE_FRAG = /* glsl */`
uniform vec3 c_ink;
uniform float uHeat;
uniform float uGlowO;
void main() {
  vec3 c = mix(c_ink, vec3(1.0, 0.45, 0.15), uGlowO);
  gl_FragColor = vec4(c, 1.0);
}
`;
export const OUTLINE = { px: { value: 0.002 }, mis: { value: new THREE.Vector2(0, 0) } };
export function outlineMaterial(width = 2.2) {
  return new THREE.ShaderMaterial({
    uniforms: uni({ uPx: OUTLINE.px, uWidth: { value: width }, uMis: OUTLINE.mis, uGlowO: { value: 0 } }),
    vertexShader: OUTLINE_VERT, fragmentShader: OUTLINE_FRAG, side: THREE.BackSide,
  });
}

// ------------------------------------------------------------------ generic props (vertex colored, toon)
const PROP_VERT = /* glsl */`
attribute vec3 color;
varying vec3 vC;
varying vec3 vN;
varying vec3 vW;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  #ifdef USE_INSTANCING
  wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
  #else
  vN = normalize(mat3(modelMatrix) * normal);
  #endif
  vW = wp.xyz;
  vC = color;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
const PROP_FRAG = /* glsl */`
${COMMON}
${SHADOW_FN}
uniform float uRecv;
uniform float uHazeAmt;
varying vec3 vC;
varying vec3 vN;
varying vec3 vW;
void main() {
  vec3 n = normalize(vN);
  vec3 v = normalize(cameraPosition - vW);
  float sh = uRecv > 0.5 ? shadowAt(vW + n * 0.03, 0.003) : 1.0;
  vec3 base = vC;
  // vertex colors below 0.02 in red mean 'use the ink'
  vec3 col = inkShade(base, n, v, sh, 0.6);
  float hz = clamp((length(vW.xz) - 14.0) / 40.0, 0.0, 1.0) * uHazeAmt;
  col = mix(col, c_haze, hz * 0.6);
  gl_FragColor = vec4(paper(col), 1.0);
}
`;
export function propMaterial(opts = {}) {
  return new THREE.ShaderMaterial({
    uniforms: uni({ uRecv: { value: opts.recv ? 1 : 0 }, uHazeAmt: { value: opts.haze ?? 1 } }),
    vertexShader: PROP_VERT, fragmentShader: PROP_FRAG, side: opts.side ?? THREE.FrontSide,
  });
}

// outline for static props: no skinning, instancing aware
const POUT_VERT = /* glsl */`
uniform float uPx;
uniform float uWidth;
uniform vec2 uMis;
void main() {
  #ifdef USE_INSTANCING
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vec3 wn = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
  #else
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vec3 wn = normalize(mat3(modelMatrix) * normal);
  #endif
  float dist = length(cameraPosition - wp.xyz);
  wp.xyz += wn * uWidth * uPx * dist;
  gl_Position = projectionMatrix * viewMatrix * wp;
  gl_Position.xy += uMis * gl_Position.w;
}
`;
export function propOutline(width = 1.6) {
  return new THREE.ShaderMaterial({
    uniforms: uni({ uPx: OUTLINE.px, uWidth: { value: width }, uMis: OUTLINE.mis, uGlowO: { value: 0 } }),
    vertexShader: POUT_VERT, fragmentShader: OUTLINE_FRAG, side: THREE.BackSide,
  });
}
